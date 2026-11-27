/**
 * 1.3.7 row 55 (RC-15, SEC R-12, spec B sync-revision 4.2): which Studio documents a mission may name as its own.
 *
 * The B2 done gate (output-gate.ts `rowOutputEvidence`) accepts a Studio document as a row's proof of work only when
 * this mission has authority over it; row 93 imports `docRevAuthority` for the `doc_rev_issue` request and re-exports
 * it from mcp-host/mission/doc-rev-issue.ts. It lives in the store because the store never imports mcp-host (SB1 2.1).
 *
 * | Authority | Rule |
 * | owner     | `document.mission_folder = mission` (an extended mission is still the owner) |
 * | linked    | a `mission_document` row (0007) for (mission, document) |
 * | parent    | walking `mission.parent_id` from `mission` (at most DOC_AUTHORITY_PARENT_STEPS steps, cycle-safe) reaches a
 *               mission that owns the document |
 *
 * Authority flows from a parent to its child mission, never back up. Reads only; synchronous over the reader it is given
 * (a store tx or the committed reader).
 */
import type { MissionReader } from "./mission-store.ts"

export type DocRevAuthority = "owner" | "linked" | "parent"

/** At most this many `parent_id` steps are walked (SB2 4.2). */
/** @internal test seam */
export const DOC_AUTHORITY_PARENT_STEPS = 8

/** The ancestors of `mission` in walk order (nearest first), at most DOC_AUTHORITY_PARENT_STEPS, stopping on a cycle. */
export function missionAncestors(q: MissionReader, mission: string): string[] {
  const seen = new Set<string>([mission])
  const out: string[] = []
  let cur = mission
  for (let i = 0; i < DOC_AUTHORITY_PARENT_STEPS; i++) {
    const next = q.get<{ parent_id: string | null }>("SELECT parent_id FROM mission WHERE id = ?", [cur])?.parent_id
    if (typeof next !== "string" || next === "" || seen.has(next)) break
    seen.add(next)
    out.push(next)
    cur = next
  }
  return out
}

/** Why `mission` may name `documentId` as its own (owner, linked, parent), or null. */
export function docRevAuthority(q: MissionReader, mission: string, documentId: string): DocRevAuthority | null {
  const doc = q.get<{ mission_folder: string | null }>("SELECT mission_folder FROM document WHERE id = ?", [documentId])
  if (!doc) return null
  if (doc.mission_folder === mission) return "owner"
  if (q.get("SELECT 1 AS x FROM mission_document WHERE mission_id = ? AND document_id = ? LIMIT 1", [mission, documentId])) return "linked"
  if (typeof doc.mission_folder === "string" && missionAncestors(q, mission).includes(doc.mission_folder)) return "parent"
  return null
}

/**
 * A docKey (`row-<R>-<name>`) as this mission sees it (SB1 4.3 step 4), in this order: a document of this mission's
 * folder, a document linked to this mission through `mission_document`, a document of the nearest ancestor mission.
 * Archived documents are not resolved. null = no such document under any authority.
 */
export function resolveMissionDocKey(q: MissionReader, mission: string, docKey: string): { documentId: string; authority: DocRevAuthority } | null {
  const own = q.get<{ id: string }>("SELECT id FROM document WHERE mission_folder = ? AND mission_doc_key = ? AND archived = 0", [mission, docKey])
  if (own) return { documentId: own.id, authority: "owner" }
  const linked = q.get<{ id: string }>(
    `SELECT d.id FROM mission_document l JOIN document d ON d.id = l.document_id
      WHERE l.mission_id = ? AND d.mission_doc_key = ? AND d.archived = 0
      ORDER BY l.time_linked DESC, d.id LIMIT 1`,
    [mission, docKey],
  )
  if (linked) return { documentId: linked.id, authority: "linked" }
  for (const a of missionAncestors(q, mission)) {
    const p = q.get<{ id: string }>("SELECT id FROM document WHERE mission_folder = ? AND mission_doc_key = ? AND archived = 0", [a, docKey])
    if (p) return { documentId: p.id, authority: "parent" }
  }
  return null
}
