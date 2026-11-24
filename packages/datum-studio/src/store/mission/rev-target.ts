/**
 * 1.3.7 row 83 (B10, spec B sync-revision 4.4, SB2-7; SEC R-13; reconciliation register 1.2 reasons): the target
 * revision letter of a mission and its close guard.
 *
 * `mission.target_rev` (migration 0012) is the issue letter the person asked for (Rev B, Rev C). It is written by
 * `setTargetRev` when an issue-letter request is filed or reused (row 93 / 107, the `docRevIssue` shorthand) and by
 * the B3 reopen (`extend.targetRev`, mission-extend.ts). A mission with a target closes `done` only when that letter is
 * issued (Final, release PASS: `issuedRevisionOf`) or the person declined the newest issue-letter request; otherwise
 * `DOC_REV_TARGET_OPEN` with `details.reason`:
 *
 * | # | Condition                                                                    | Result               |
 * | 0 | target null                                                                  | pass                 |
 * | 1 | no well-formed `doc_rev_issue` request in the mission                        | refuse `no-request`  |
 * | 2 | D = document of the newest such request; `issuedRevisionOf(D, target)`       | pass (issued)        |
 * | 3 | the newest request answered `decline` by the user, attested                  | pass (declined)      |
 * | 4 | the newest request is open                                                   | refuse `request-open`|
 * | 5 | otherwise (approved but not issued, approved a lower step, withdrawn)        | refuse `not-issued`  |
 *
 * Order in setStatus done (row 103 wires it): STATUS_TRANSITION -> MISSION_ROWS_OPEN -> DOC_REV_TARGET_OPEN ->
 * MEMORY_INDEX_MISSING. Cancel is never guarded. Pure store module: reads through the reader it is given; the only
 * write is `setTargetRev`'s one UPDATE inside the caller's tx (events and snapshot are the caller's write job).
 */
import { StoreError } from "../errors.ts"
import type { StoreTx } from "../types.ts"
import { docRevIssueOf, type DocRevIssueNaming } from "./doc-rev-line.ts"
import type { MissionReader } from "./mission-store.ts"
import { issuedRevisionOf } from "./output-gate.ts"

/** A target letter: one letter B-Z (A is the first issue letter and never a target; column CHECK is GLOB '[A-Z]'). */
export const TARGET_REV_RE = /^[B-Z]$/

type RevTargetReason = "no-request" | "request-open" | "not-issued"

/** The newest well-formed issue-letter request of a mission, as the close guard reads it. */
interface RevIssueRequestFact {
  id: string
  status: "open" | "answered" | "withdrawn"
  naming: DocRevIssueNaming
  option: string | null
  by: "user" | "controller" | null
  attested: boolean
  timeCreated: number
}

interface RequestRow {
  request_id: string
  context: string | null
  status: "open" | "answered" | "withdrawn"
  answer_option: string | null
  answered_by: "user" | "controller" | null
  answered_attested: number | null
  time_created: number
}

/**
 * The mission's issue-letter requests, newest first (time_created, then the request number). Requests whose context
 * carries the mark but not a valid line are skipped: the request-time check refuses them, so they name no document.
 */
export function revIssueRequests(q: MissionReader, mission: string): RevIssueRequestFact[] {
  const rows = q.all<RequestRow>(
    `SELECT request_id, context, status, answer_option, answered_by, answered_attested, time_created
       FROM mission_decision_request
      WHERE mission_id = ? AND context LIKE 'doc\\_rev\\_issue%' ESCAPE '\\'
      ORDER BY time_created DESC, CAST(substr(request_id, 3) AS INTEGER) DESC`,
    [mission],
  )
  const out: RevIssueRequestFact[] = []
  for (const r of rows) {
    const naming = docRevIssueOf({ context: r.context })?.naming
    if (!naming) continue
    out.push({
      id: String(r.request_id),
      status: r.status,
      naming,
      option: r.answer_option ?? null,
      by: r.answered_by ?? null,
      attested: Number(r.answered_attested ?? 0) === 1,
      timeCreated: Number(r.time_created),
    })
  }
  return out
}

const refusal = (m: { id: string }, target: string, reason: RevTargetReason, message: string, req?: RevIssueRequestFact): StoreError =>
  new StoreError("DOC_REV_TARGET_OPEN", message, {
    mission: m.id,
    target,
    ...(req ? { document: req.naming.documentId, letter: req.naming.to, request: req.id } : {}),
    reason,
  })

/**
 * Close guard (SB2 4.4). null = the mission may close done. Reads only. `m.target_rev` is the mission's column as the
 * caller read it inside the same tx.
 */
export function revTargetRefusal(q: MissionReader, m: { id: string; target_rev: string | null }): StoreError | null {
  const target = m.target_rev
  if (target === null || target === undefined || target === "") return null
  const newest = revIssueRequests(q, m.id)[0]
  if (!newest) return refusal(m, target, "no-request", `the mission targets Rev ${target} but no issue-letter request was filed; nothing was closed`)
  if (issuedRevisionOf(q, newest.naming.documentId, target) !== null) return null
  if (newest.status === "answered" && newest.option === "decline" && newest.by === "user" && newest.attested) return null
  if (newest.status === "open")
    return refusal(m, target, "request-open", `the issue-letter request ${newest.id} (Rev ${newest.naming.from} -> ${newest.naming.to}) is still open; closing would withdraw it unseen; nothing was closed`, newest)
  return refusal(m, target, "not-issued", `Rev ${target} of document ${newest.naming.documentId} is not issued yet (no Final revision of letter ${target} with release PASS); nothing was closed`, newest)
}

/** Convenience: the guard for a mission by id (reads `target_rev`); null also when the mission does not exist. */
/** @internal test seam */
export function revTargetRefusalOf(q: MissionReader, mission: string): StoreError | null {
  const m = q.get<{ id: string; target_rev: string | null }>("SELECT id, target_rev FROM mission WHERE id = ?", [mission])
  return m ? revTargetRefusal(q, m) : null
}

/**
 * Raise the mission's target letter to `letter` (target_rev = max(current, letter), alphabet order) and return the
 * stored target. SEC R-13: only with an open, well-formed issue-letter request in this mission (the one just filed or
 * reused in the same tx); a detected ask that filed nothing (document-ambiguous, already-at-letter, not issued) must
 * not set a target, so this refuses instead of blocking the close with a target nobody can clear.
 */
export function setTargetRev(tx: StoreTx, mission: string, letter: string): string {
  if (typeof letter !== "string" || !TARGET_REV_RE.test(letter)) {
    throw new StoreError("SCHEMA_INVALID", "the target letter is one letter B-Z", { mission, pointer: "/request/docRevIssue/letter", letter: String(letter) })
  }
  const m = tx.get<{ status: string; target_rev: string | null }>("SELECT status, target_rev FROM mission WHERE id = ?", [mission])
  if (!m) throw new StoreError("MISSION_NOT_FOUND", `mission ${mission} does not exist`, { mission })
  if (m.status === "done" || m.status === "cancelled") throw new StoreError("MISSION_CLOSED", `mission ${mission} is ${m.status}; nothing was stored`, { mission, status: m.status })
  if (!revIssueRequests(tx, mission).some((r) => r.status === "open")) {
    throw new StoreError("SCHEMA_INVALID", "a target letter is set only with a filed or reused issue-letter request (SEC R-13); nothing was stored", { mission, pointer: "/request/docRevIssue", reason: "no-request" })
  }
  const next = m.target_rev !== null && m.target_rev >= letter ? m.target_rev : letter
  if (next !== m.target_rev) tx.run("UPDATE mission SET target_rev = ? WHERE id = ?", [next, mission])
  return next
}
