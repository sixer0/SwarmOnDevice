/**
 * Swarm 1.3.5 row RV-4 (spec 04 §1.6.3, owner decision U17, C55): the person path of the issue letter.
 *
 * An agent may only PROPOSE the next issue letter, and only when the current letter has been issued. Agent writes that
 * change `meta.rev` are refused DOC_REV_PERSON_ONLY at the single revision insert (store-bridge/doc-rev.ts). The
 * letter changes when the person approves a decision request, by the mechanism of the 1.3.3 row 62 label check:
 *
 *   doc_rev_issue document=<document id> from=<X> to=<Y> [revision=<n>]
 *
 * is the request's one-line `context` (the `topic` column accepts two values under a CHECK constraint, migration 0008,
 * so the line is topic and naming at once), options `approve`, `decline`. `docRevIssueOf` is the single reader of the
 * carrier. `revision=` is optional (the refusal text of §1.6.1 names the line without it); when present it must name
 * the newest issued revision of letter X.
 *
 * Request time (`checkDocRevIssueRequest`, called by studio_mission_request_decision beside the labels check): the
 * document exists and belongs to the request's mission; X is the document's current letter; Y = nextIssueLetter(X)
 * (DOC_REV_LETTER_EXHAUSTED when there is none, SCHEMA_INVALID when Y is another letter); letter X is issued
 * (`issuedRevisionOf`, store/mission/output-gate.ts: a Final revision of letter X with release PASS, NOTA: not FAIL),
 * else DOC_REV_NOT_ISSUED.
 *
 * Answer (`withDocRevIssue`, wraps the store call of studio_mission_answer_decision; composes with the label
 * check wrapper, each returns early for a request that is not its own): an answer `by: controller`, or from a request that is not
 * attested, is refused DOC_REV_PERSON_ONLY before anything is stored. After the answer is stored the handler reads
 * request and decision back from the store and acts on that record, never on the call's arguments: the stored decision
 * must be `by: user` from an attested Mission Control request (U<n>). On `approve` it re-checks the current letter and
 * "issued" (a later write may have changed them; then nothing is written and the reply says why) and writes ONE
 * revision through the document's structure path (`setMeta {rev: Y}`) as PERSON_CALLER, outside any agent write
 * scope: `created_by user:mission-control`, change "Huruf terbit X -> Y (keputusan U<n>)". `decline` writes nothing.
 *
 * Not reachable from a tool input: no tool schema names the writer, and it takes its decision id from the stored answer.
 */
import { formatRevisionLabel, nextIssueLetter } from "@/lib/studio/contract/revision-label"
import { agentWriteScope } from "../../store-bridge/labels-verified.ts"
import { DOC_REV_PERSON_ONLY } from "../../store-bridge/doc-rev.ts"
import type { StoreTx } from "../../store/index.ts"
import type { DecisionRequest, MissionStore } from "../../store/mission/index.ts"
import { issuedRevisionOf } from "../../store/mission/output-gate.ts"
import { MissionToolError, type MissionLog } from "./tool-result.ts"
import type { StudioCaller } from "@/lib/studio/contract/auth"

/**
 * The person's caller and the user decision id form, equal to the ones of the 1.3.3 row 61 raise module (pinned equal
 * by test/v135-doc-rev/rv4-doc-rev-issue-unit.test.ts). Copied, not imported: the row 62 pin keeps the raise module
 * imported by its own sign-off handler only.
 */
const PERSON_CALLER: StudioCaller = { kind: "INTERNAL_AGENT", requester: "user:mission-control", canWriteClassK: false }
const USER_DECISION_ID_RE = /^U[1-9][0-9]{0,3}$/
/** @internal test seam */
export const DOC_REV_PERSON = { caller: PERSON_CALLER, decisionId: USER_DECISION_ID_RE } as const

/** First word of the context line of an issue-letter request. */
/** @internal test seam */
export const DOC_REV_ISSUE_MARK = "doc_rev_issue"
const APPROVE = "approve"
const DECLINE = "decline"
const SOURCE = "datum-studio-host.mission.doc-rev-issue"
const DOC_REV_NOT_ISSUED = "DOC_REV_NOT_ISSUED"
const DOC_REV_LETTER_EXHAUSTED = "DOC_REV_LETTER_EXHAUSTED"

interface DocRevIssueNaming {
  documentId: string
  from: string
  to: string
  /** The issued revision of letter `from` the request names (optional). */
  revisionNo?: number
}

const LINE_RE = /^doc_rev_issue document=([A-Za-z0-9_-]{1,64}) from=([A-Z]{1,2}) to=([A-Z]{1,2})(?: revision=([1-9][0-9]{0,8}))?$/
const LINE_FORM = "the line must be: doc_rev_issue document=<document id> from=<current letter> to=<next letter> revision=<issued revision> (revision optional)"

/** The context line of an issue-letter request. */
/** @internal test seam */
export function docRevIssueContext(n: DocRevIssueNaming): string {
  return `${DOC_REV_ISSUE_MARK} document=${n.documentId} from=${n.from} to=${n.to}${n.revisionNo !== undefined ? ` revision=${n.revisionNo}` : ""}`
}

/** null = not an issue-letter request. Otherwise the naming, or `malformed` when the line carries the mark only. */
/** @internal test seam */
export function docRevIssueOf(req: { context?: unknown }): { naming?: DocRevIssueNaming; malformed?: string } | null {
  const line = typeof req?.context === "string" ? req.context : ""
  if (line !== DOC_REV_ISSUE_MARK && !line.startsWith(`${DOC_REV_ISSUE_MARK} `)) return null
  const m = LINE_RE.exec(line)
  if (!m) return { malformed: LINE_FORM }
  return { naming: { documentId: m[1]!, from: m[2]!, to: m[3]!, ...(m[4] !== undefined ? { revisionNo: Number(m[4]) } : {}) } }
}

/** What the handler needs to know about a document, read from the store. */
interface DocRevFacts {
  missionFolder: string | null
  /** `doc_rev` of the current revision. */
  letter: string
  currentRevisionNo: number
  /** Newest issued revision of the current letter (spec 04 §1.6.2), or null. */
  issued: { revisionNo: number } | null
}

/** @internal test seam */
export interface DocRevIssueStore {
  readonly missions: MissionStore
  transaction<T>(fn: (tx: StoreTx) => Promise<T>, opts?: { timeoutMs?: number; correlationId?: string }): Promise<T>
}

interface DocRevWriteInput {
  documentId: string
  from: string
  to: string
  /** The current revision the person's revision builds on. */
  baseRevisionNo: number
  /** U<n> of the stored answer. */
  decisionId: string
  mission: string
}

/** @internal test seam */
export type DocRevWriter = (input: DocRevWriteInput) => Promise<{ revisionNo: number }>

/** @internal test seam */
export interface DocRevIssueDeps {
  store: DocRevIssueStore
  log: MissionLog
  /** Default: one structure revision `setMeta {rev}` as the person (`writeIssueLetter`). */
  write?: DocRevWriter
}

/** Reads the facts of one document through the store (null = unknown document). */
function readFacts(store: DocRevIssueStore, documentId: string): Promise<DocRevFacts | null> {
  return store.transaction(async (tx) => {
    const doc = tx.get<{ current_revision_no: number; mission_folder: string | null }>("SELECT current_revision_no, mission_folder FROM document WHERE id = ?", [documentId])
    if (!doc) return null
    const currentRevisionNo = Number(doc.current_revision_no)
    const rev = tx.get<{ doc_rev: string }>("SELECT doc_rev FROM revision WHERE document_id = ? AND revision_no = ?", [documentId, currentRevisionNo])
    if (!rev) return null
    const letter = String(rev.doc_rev)
    return { missionFolder: doc.mission_folder ?? null, letter, currentRevisionNo, issued: issuedRevisionOf(tx, documentId, letter) }
  })
}

type Issue = { pointer: string; keyword: string; message: string }
const invalid = (issues: Issue[]): never => {
  throw new MissionToolError("SCHEMA_INVALID", "the issue-letter request cannot be answered as sent", { def: "studio_mission_request_decision input", issues })
}
const issue = (message: string, pointer = "/request/context"): Issue => ({ pointer, keyword: DOC_REV_ISSUE_MARK, message })

/**
 * Request-time check of studio_mission_request_decision (spec 04 §1.6.3). Throws a MissionToolError for an issue-letter
 * request that cannot be answered; any other request: no store read, no effect.
 */
export async function checkDocRevIssueRequest(deps: Pick<DocRevIssueDeps, "store">, mission: string, req: { context?: unknown; options?: unknown }): Promise<void> {
  const check = docRevIssueOf(req ?? {})
  if (!check) return
  const issues: Issue[] = []
  if (!check.naming) issues.push(issue(check.malformed ?? LINE_FORM))
  const ids = (Array.isArray(req.options) ? req.options : []).map((o) => (o as { id?: unknown } | null)?.id).join(",")
  if (ids !== `${APPROVE},${DECLINE}`) issues.push(issue("an issue-letter request has exactly the options approve, decline", "/request/options"))
  if (issues.length > 0 || !check.naming) return invalid(issues)
  const n = check.naming
  const facts = await readFacts(deps.store, n.documentId)
  if (!facts) return invalid([issue(`document ${n.documentId} is not in the store`)])
  if (facts.missionFolder !== mission) return invalid([issue(`document ${n.documentId} does not belong to this mission`)])
  if (n.from !== facts.letter) return invalid([issue(`from=${n.from} is not the current letter of document ${n.documentId} (current: ${facts.letter})`)])
  const next = nextIssueLetter(n.from)
  if (next === null) throw new MissionToolError(DOC_REV_LETTER_EXHAUSTED, `letter ${n.from} has no next issue letter; nothing was requested`, { field: "meta.rev", documentId: n.documentId, from: n.from })
  if (n.to !== next) return invalid([issue(`to=${n.to} is not the next letter after ${n.from} (next: ${next})`)])
  if (!facts.issued)
    throw new MissionToolError(DOC_REV_NOT_ISSUED, `letter ${n.from} of this document has not been issued yet: render and verify a revision of letter ${n.from} first; its release status must be PASS`, { field: "meta.rev", documentId: n.documentId, from: n.from })
  if (n.revisionNo !== undefined && n.revisionNo !== facts.issued.revisionNo) return invalid([issue(`revision=${n.revisionNo} is not the newest issued revision of letter ${n.from} (issued: ${facts.issued.revisionNo})`)])
}

type DocRevIssueOutcome = "written" | "declined" | "not-by-user" | "malformed" | "document-unknown" | "document-not-of-mission" | "letter-changed" | "not-issued" | "write-failed"

/** @internal test seam */
export interface DocRevIssueResult {
  outcome: DocRevIssueOutcome
  decision?: string
  documentId?: string
  from?: string
  to?: string
  /** The revision this call wrote (written only). */
  revisionNo?: number
  /** `Rev <to>.<NNN>` of that revision (written only). */
  label?: string
  /** Current letter when it differs from the request (letter-changed). */
  current?: string
  /** Error code of a failed write. */
  code?: string
}

interface DocRevIssueCall {
  mission: string
  request: string
  by: unknown
  session: { agentId: string; attested?: boolean }
  dryRun: boolean
}

/**
 * Wraps the store call that answers a decision request. `answer` is called at most once. For a request that is not
 * an issue-letter request the result of `answer` is returned unchanged.
 */
export async function withDocRevIssue<T extends { request: DecisionRequest }>(deps: DocRevIssueDeps, call: DocRevIssueCall, answer: () => Promise<T>): Promise<T & { docRevIssue?: DocRevIssueResult }> {
  const open = deps.store.missions.getDecisionRequest(call.mission, call.request)
  const own = open !== null && docRevIssueOf(open) !== null
  if (own && open.status === "open" && (call.by !== "user" || call.session.attested !== true)) {
    deps.log("warn", SOURCE, DOC_REV_PERSON_ONLY, { mission: call.mission, request: call.request, agent: call.session.agentId, by: call.by === "user" ? "user" : "controller" })
    throw new MissionToolError(DOC_REV_PERSON_ONLY, "the issue letter of a document is changed by the person only, in Mission Control in the Swarm app; nothing was stored", { field: "meta.rev", pointer: "/by", mission: call.mission, request: call.request })
  }
  const out = await answer()
  if (!own || call.dryRun) return out
  const docRevIssue = await applyStoredAnswer(deps, call.mission, call.request)
  return docRevIssue ? { ...out, docRevIssue } : out
}

/** Acts on the answered request as the store holds it. */
async function applyStoredAnswer(deps: DocRevIssueDeps, mission: string, request: string): Promise<DocRevIssueResult | undefined> {
  const M = deps.store.missions
  const stored = M.getDecisionRequest(mission, request)
  const check = stored ? docRevIssueOf(stored) : null
  if (!stored || !check || stored.status !== "answered" || !stored.answer) return undefined
  const decision = stored.answer.decision
  const record = M.get(mission)?.mission.decisions?.find((d) => d.id === decision)
  if (record?.by !== "user" || stored.answer.by !== "user" || stored.answer.attested !== true || !USER_DECISION_ID_RE.test(decision)) return { outcome: "not-by-user", decision }
  if (stored.answer.option !== APPROVE) return { outcome: "declined", decision }
  const n = check.naming
  if (!n) return { outcome: "malformed", decision }
  const base = { decision, documentId: n.documentId, from: n.from, to: n.to }
  try {
    // Re-checked on the stored state: a write between request and answer may have changed the letter or the outputs.
    const facts = await readFacts(deps.store, n.documentId)
    if (!facts) return { outcome: "document-unknown", ...base }
    if (facts.missionFolder !== mission) return { outcome: "document-not-of-mission", ...base }
    if (facts.letter !== n.from || nextIssueLetter(n.from) !== n.to) return { outcome: "letter-changed", ...base, current: facts.letter }
    if (!facts.issued) return { outcome: "not-issued", ...base }
    const done = await (deps.write ?? writeIssueLetter)({ documentId: n.documentId, from: n.from, to: n.to, baseRevisionNo: facts.currentRevisionNo, decisionId: decision, mission })
    const label = formatRevisionLabel(n.to, done.revisionNo)
    deps.log("info", SOURCE, "issue letter changed from a user decision", { mission, request, decision, documentId: n.documentId, from: n.from, to: n.to, revisionNo: done.revisionNo })
    return { outcome: "written", ...base, revisionNo: done.revisionNo, label }
  } catch (e) {
    // The answer is stored; the letter is not. Persisted so the team finds it; the person is told in the reply.
    const code = typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : "INTERNAL_ERROR"
    deps.log("error", SOURCE, "issue letter not written after a user decision", { mission, request, decision, documentId: n.documentId, code, error: e instanceof Error ? e.message : String(e), stack_trace: e instanceof Error ? (e.stack ?? "") : "" })
    return { outcome: "write-failed", ...base, code }
  }
}

/**
 * The production writer: one structure revision `setMeta {rev: to}` as the person (the document's own structure-patch
 * path, so history, the completeness gate and the meta mirror apply). Refused inside an agent write scope.
 */
async function writeIssueLetter(input: DocRevWriteInput): Promise<{ revisionNo: number }> {
  if (agentWriteScope()) throw new MissionToolError(DOC_REV_PERSON_ONLY, "the issue letter is not changed from an agent tool call", { field: "meta.rev" })
  const { patchStructure } = await import("@/lib/studio/services/revisions")
  const r = await patchStructure(PERSON_CALLER, input.documentId, {
    op: "setMeta",
    baseRevisionNo: input.baseRevisionNo,
    meta: { rev: input.to },
    change: {
      what: `Huruf terbit ${input.from} -> ${input.to} (keputusan ${input.decisionId})`,
      why: `Keputusan ${input.decisionId} oleh pengguna pada misi ${input.mission}`,
      impact: `huruf terbit dokumen menjadi ${input.to}; isi dokumen tidak berubah`,
    },
  })
  return { revisionNo: Number(r.revision.revisionNo) }
}

const OUTCOME_TEXT: Record<Exclude<DocRevIssueOutcome, "written">, string> = {
  declined: "not approved, the letter stays as it is",
  "not-by-user": "the stored answer is not a decision by the user, nothing written",
  malformed: "the request line names no document and letters, nothing written",
  "document-unknown": "the request names a document the store does not have, nothing written",
  "document-not-of-mission": "the named document does not belong to this mission, nothing written",
  "letter-changed": "the document's letter changed since the request, nothing written; ask again with the current letter",
  "not-issued": "the current letter is no longer issued (no Final revision with release PASS), nothing written",
  "write-failed": "the letter could not be written; the decision is stored, the letter is unchanged",
}

/** The reply line of studio_mission_answer_decision (empty for a request that is not an issue-letter request). */
export function docRevIssueText(r: DocRevIssueResult | undefined): string {
  if (!r) return ""
  const head = `\n${DOC_REV_ISSUE_MARK} (${r.decision ?? "-"}): `
  if (r.outcome === "written") return `${head}issue letter ${r.from} -> ${r.to} of document ${r.documentId} written as revision ${r.revisionNo} (${r.label})`
  return `${head}${OUTCOME_TEXT[r.outcome]}${r.current ? ` (current letter ${r.current})` : ""}${r.code ? ` (${r.code})` : ""}`
}
