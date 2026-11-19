/**
 * Swarm 1.3.5 row RV-4 (spec 04 §1.6.1, owner decision U17, C55): the issue letter of a document (`meta.rev`, stored
 * per revision as `revision.doc_rev`) is changed by the person only.
 *
 * Same choke point as row 61's labels guard: `insertRevision` (documents.ts), the one revision insert of all five
 * writers (ingest create x2, submit pipeline, revisions/v2 commit with structure `setMeta`, v1 patch), calls
 * `refuseAgentChangedDocRev` right after the labels guard. It is active inside the AGENT WRITE SCOPE
 * only (labels-verified.ts: opened by the LocalStudioApi router around every document tool request). Outside the scope
 * (the person path of mcp-host/mission/doc-rev-issue.ts, store tooling) nothing is checked.
 *
 * Rule, inside the scope:
 * - a revision with a parent keeps the parent's `doc_rev` (read in the same transaction; a parent that cannot be read
 *   counts as a change: fail closed);
 * - a first revision starts at `A`, or at the `doc.revision` value (P3-22) of the pinned template version's resolved
 *   params when that value is set;
 * - anything else is refused with DOC_REV_PERSON_ONLY: the transaction rolls back (nothing stored) and the refusal is
 *   recorded on the scope so the router answers 422 with the code instead of a generic 500.
 *
 * Nothing here imports vendor code (store-bridge rule).
 */
import { StoreError } from "../store/index.ts"
import type { StudioTx } from "./db.ts"
import { agentWriteScope } from "./labels-verified.ts"

export const DOC_REV_PERSON_ONLY = "DOC_REV_PERSON_ONLY"
const DOC_REV_FIELD = "meta.rev"
/** The default issue letter of a new document (P3-22 default). */
const FIRST_LETTER = "A"

/** Register 14.2: details `{field: "meta.rev", from, to, documentId}`. `from` is null for a first revision. */
export interface DocRevRefusal {
  field: typeof DOC_REV_FIELD
  from: string | null
  to: string
  documentId: string
}

/** The fixed refusal text (spec 04 §1.6.1; plain words, no call-shaped text). */
export const DOC_REV_PERSON_ONLY_MESSAGE =
  "the issue letter of a document is changed by the person only; nothing was stored. Keep meta.rev as it is. When the current letter has been issued, ask the person with studio_mission_request_decision and the line doc_rev_issue document=<id> from=<letter> to=<next letter>."

interface RevisionLetterInput {
  documentId: string
  parentRevisionNo: number | null
  templateVersionId: string
  docRev: string
}

/** `doc.revision` of a template version's resolved params, when it is a non-empty string. */
function templateLetter(tx: StudioTx, templateVersionId: string): string | null {
  const row = tx.get<{ resolved_params: unknown }>("SELECT resolved_params FROM template_version WHERE id = ?", [templateVersionId])
  if (!row) return null
  try {
    const params = typeof row.resolved_params === "string" ? JSON.parse(row.resolved_params) : row.resolved_params
    const v = params !== null && typeof params === "object" ? (params as Record<string, unknown>)["doc.revision"] : undefined
    return typeof v === "string" && v !== "" ? v : null
  } catch {
    return null
  }
}

/**
 * Pure part of the rule: the letter the revision must carry, or the set of letters a first revision may carry.
 * Returns null when `docRev` is allowed, else the `from` value of the refusal.
 */
/** @internal test seam */
export function docRevChange(docRev: string, parent: { known: boolean; letter: string | null } | null, firstAllowed: readonly string[]): { from: string | null } | null {
  if (parent === null) return firstAllowed.includes(docRev) ? null : { from: null }
  if (!parent.known) return { from: null }
  return parent.letter === docRev ? null : { from: parent.letter }
}

/**
 * Called by `insertRevision` before the INSERT (after the labels guard). Outside an agent write scope it does nothing.
 */
export function refuseAgentChangedDocRev(tx: StudioTx, r: RevisionLetterInput): void {
  const scope = agentWriteScope()
  if (!scope) return
  let parent: { known: boolean; letter: string | null } | null = null
  if (r.parentRevisionNo !== null) {
    const row = tx.get<{ doc_rev: unknown }>("SELECT doc_rev FROM revision WHERE document_id = ? AND revision_no = ?", [r.documentId, r.parentRevisionNo])
    parent = row && typeof row.doc_rev === "string" ? { known: true, letter: row.doc_rev } : { known: false, letter: null }
  }
  const tpl = parent === null ? templateLetter(tx, r.templateVersionId) : null
  const changed = docRevChange(r.docRev, parent, tpl !== null && tpl !== FIRST_LETTER ? [FIRST_LETTER, tpl] : [FIRST_LETTER])
  if (!changed) return
  const refusal: DocRevRefusal = { field: DOC_REV_FIELD, from: changed.from, to: r.docRev, documentId: r.documentId }
  scope.refusal ??= refusal
  // The router answers from the scope record, not from this error.
  throw new StoreError(DOC_REV_PERSON_ONLY,"the issue letter of a document is changed by the person only", { ...refusal })
}
