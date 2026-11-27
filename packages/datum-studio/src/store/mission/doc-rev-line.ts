/**
 * 1.3.7 row 83 (B10, spec B sync-revision 4.4): the carrier line of an issue-letter request, in the store.
 *
 *   doc_rev_issue document=<document id> from=<X> to=<Y> [revision=<n>]
 *
 * is the one-line `context` of a `doc_rev_issue` decision request (1.3.5 row RV-4, spec 04 §1.6.3). The close guard
 * (rev-target.ts) reads it, and the store never imports mcp-host (SB1 2.1), so the parser lives here. Behaviour is
 * byte-for-byte that of mcp-host/mission/doc-rev-issue.ts (1.3.5); row 93 makes doc-rev-issue.ts re-export these
 * names (its `@internal test seam` exports stay valid, rv4 tests unchanged). Until then the parity test
 * test/rel137-b10-rev-letter/rev-target.test.ts pins the two copies equal. Pure: no store, no I/O.
 */

/** First word of the context line of an issue-letter request. */
export const DOC_REV_ISSUE_MARK = "doc_rev_issue"

export interface DocRevIssueNaming {
  documentId: string
  from: string
  to: string
  /** The issued revision of letter `from` the request names (optional). */
  revisionNo?: number
}

export const LINE_RE = /^doc_rev_issue document=([A-Za-z0-9_-]{1,64}) from=([A-Z]{1,2}) to=([A-Z]{1,2})(?: revision=([1-9][0-9]{0,8}))?$/
export const LINE_FORM = "the line must be: doc_rev_issue document=<document id> from=<current letter> to=<next letter> revision=<issued revision> (revision optional)"

/** The context line of an issue-letter request. */
export function docRevIssueContext(n: DocRevIssueNaming): string {
  return `${DOC_REV_ISSUE_MARK} document=${n.documentId} from=${n.from} to=${n.to}${n.revisionNo !== undefined ? ` revision=${n.revisionNo}` : ""}`
}

/** null = not an issue-letter request. Otherwise the naming, or `malformed` when the line carries the mark only. */
export function docRevIssueOf(req: { context?: unknown }): { naming?: DocRevIssueNaming; malformed?: string } | null {
  const line = typeof req?.context === "string" ? req.context : ""
  if (line !== DOC_REV_ISSUE_MARK && !line.startsWith(`${DOC_REV_ISSUE_MARK} `)) return null
  const m = LINE_RE.exec(line)
  if (!m) return { malformed: LINE_FORM }
  return { naming: { documentId: m[1]!, from: m[2]!, to: m[3]!, ...(m[4] !== undefined ? { revisionNo: Number(m[4]) } : {}) } }
}
