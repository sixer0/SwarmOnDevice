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
 * document exists and the request's mission has authority over it (1.3.7 row 93, `docRevAuthority`: owner, linked
 * through mission_document, or a child of the owner; re-checked at apply time); X is the document's current letter; Y = nextIssueLetter(X)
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
import type { DecisionRequest, MissionStore, MissionWriteOptions, NewDecisionRequest } from "../../store/mission/index.ts"
import type { MissionReader } from "../../store/mission/mission-store.ts"
import { issuedRevisionOf } from "../../store/mission/output-gate.ts"
import { docRevAuthority, missionAncestors, type DocRevAuthority } from "../../store/mission/doc-authority.ts"
import { DOC_REV_ISSUE_MARK, LINE_FORM, docRevIssueContext, docRevIssueOf } from "../../store/mission/doc-rev-line.ts"
import { revIssueRequests, setTargetRev, TARGET_REV_RE } from "../../store/mission/rev-target.ts"
import { MissionToolError, type MissionLog } from "./tool-result.ts"
import type { StudioCaller } from "@/lib/studio/contract/auth"

/**
 * 1.3.7 row 93 (B10, SB2 4.2-4.3, RC-15, SEC R-13): the carrier parser lives in the store (doc-rev-line.ts, row 83) and
 * the authority rule in doc-authority.ts (row 55); both are re-exported here under the 1.3.5 names, so the rv4 test
 * seams stay valid and the store never imports mcp-host.
 */
export { DOC_REV_ISSUE_MARK, docRevIssueContext, docRevIssueOf, docRevAuthority }
export type { DocRevAuthority }

/**
 * The person's caller and the user decision id form, equal to the ones of the 1.3.3 row 61 raise module (pinned equal
 * by test/v135-doc-rev/rv4-doc-rev-issue-unit.test.ts). Copied, not imported: the row 62 pin keeps the raise module
 * imported by its own sign-off handler only.
 */
const PERSON_CALLER: StudioCaller = { kind: "INTERNAL_AGENT", requester: "user:mission-control", canWriteClassK: false }
const USER_DECISION_ID_RE = /^U[1-9][0-9]{0,3}$/
/** @internal test seam */
export const DOC_REV_PERSON = { caller: PERSON_CALLER, decisionId: USER_DECISION_ID_RE } as const

const APPROVE = "approve"
const DECLINE = "decline"
const SOURCE = "datum-studio-host.mission.doc-rev-issue"
const DOC_REV_NOT_ISSUED = "DOC_REV_NOT_ISSUED"
const DOC_REV_LETTER_EXHAUSTED = "DOC_REV_LETTER_EXHAUSTED"
/** 1.3.7 B8: the `via` of a chat answer (spec B2 2.2). A chat answer never changes the letter (SEC R-01). */
const VIA_CHAT = "chat"
/** Refusal text when the mission has no authority over the document (SB2 4.2; the 1.3.6 words kept as the head). */
const notOfMission = (documentId: string) => `document ${documentId} does not belong to this mission: it is not owned by, linked to, or the parent's document of this mission`

/** What the handler needs to know about a document, read from the store. */
interface DocRevFacts {
  missionFolder: string | null
  /** Why the asking mission may propose the letter (SB2 4.2), or null. */
  authority: DocRevAuthority | null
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

/** The facts of one document as `mission` sees it, read inside the caller's tx (null = unknown document). */
function factsOf(tx: MissionReader, mission: string, documentId: string): DocRevFacts | null {
  const doc = tx.get<{ current_revision_no: number; mission_folder: string | null }>("SELECT current_revision_no, mission_folder FROM document WHERE id = ?", [documentId])
  if (!doc) return null
  const currentRevisionNo = Number(doc.current_revision_no)
  const rev = tx.get<{ doc_rev: string }>("SELECT doc_rev FROM revision WHERE document_id = ? AND revision_no = ?", [documentId, currentRevisionNo])
  if (!rev) return null
  const letter = String(rev.doc_rev)
  return { missionFolder: doc.mission_folder ?? null, authority: docRevAuthority(tx, mission, documentId), letter, currentRevisionNo, issued: issuedRevisionOf(tx, documentId, letter) }
}

/** Reads the facts of one document through the store, as `mission` sees it (null = unknown document). */
function readFacts(store: DocRevIssueStore, mission: string, documentId: string): Promise<DocRevFacts | null> {
  return store.transaction(async (tx) => factsOf(tx, mission, documentId))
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
  const facts = await readFacts(deps.store, mission, n.documentId)
  if (!facts) return invalid([issue(`document ${n.documentId} is not in the store`)])
  // 1.3.7 row 93 (SB2 4.2): owner, linked or child of the owner may propose; any other mission is refused.
  if (facts.authority === null) return invalid([issue(notOfMission(n.documentId))])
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
  /** 1.3.7 B8: `chat` for a chat-linked answer (the call's `via`); such an answer never changes the letter (SEC R-01). */
  via?: unknown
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
  if (own && open.status === "open" && (call.by !== "user" || call.session.attested !== true || call.via === VIA_CHAT)) {
    deps.log("warn", SOURCE, DOC_REV_PERSON_ONLY, { mission: call.mission, request: call.request, agent: call.session.agentId, by: call.by === "user" ? "user" : "controller", ...(call.via === VIA_CHAT ? { via: VIA_CHAT } : {}) })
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
  // 1.3.7 SEC R-01: a stored chat answer (answered_via = chat) is never the person's approval of the letter.
  if (record?.by !== "user" || stored.answer.by !== "user" || stored.answer.attested !== true || stored.answer.via === VIA_CHAT || !USER_DECISION_ID_RE.test(decision)) return { outcome: "not-by-user", decision }
  if (stored.answer.option !== APPROVE) return { outcome: "declined", decision }
  const n = check.naming
  if (!n) return { outcome: "malformed", decision }
  const base = { decision, documentId: n.documentId, from: n.from, to: n.to }
  try {
    // Re-checked on the stored state: a write between request and answer may have changed the letter or the outputs.
    const facts = await readFacts(deps.store, mission, n.documentId)
    if (!facts) return { outcome: "document-unknown", ...base }
    // 1.3.7 row 93 (SB2 4.2): re-checked at apply time on the stored state (a link may have gone since the request).
    if (facts.authority === null) return { outcome: "document-not-of-mission", ...base }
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

// ── 1.3.7 row 93 (B10, SB2 4.3; SEC R-13): the `docRevIssue` shorthand ─────────────────────────────────────────────
//
// `request.docRevIssue {letter, document?}` of studio_mission_request_decision (OC files it host-side when the person
// asks for Rev B/C, row 110; the agent may send it too). The request is built from a fixed template (no agent or
// person text enters it), filed through the normal store path, and the mission's target letter is raised in the SAME
// tx, only when a request was filed or reused (R-13: `setTargetRev` itself refuses without an open request, row 83).
// A `filed: false` outcome is a successful call that writes nothing. The letter itself still changes only through
// `withDocRevIssue` on an attested person answer.

/** The shorthand as the tool input carries it. */
export interface DocRevAsk {
  letter: string
  document?: string
}

/** Why nothing was filed (a successful call; nothing written, no target). */
type DocRevAskReason = "no-document" | "document-ambiguous" | "already-at-letter" | typeof DOC_REV_NOT_ISSUED

/** The read-only plan of one ask (`expandDocRevAsk`). */
type DocRevAskPlan =
  | { kind: "skip"; letter: string; reason: DocRevAskReason; candidates?: string[]; documentId?: string; from?: string }
  | { kind: "reuse"; letter: string; requestId: string; documentId: string; from: string; to: string }
  | { kind: "build"; letter: string; request: NewDecisionRequest; documentId: string; from: string; to: string }

/** The reply of one ask (`fileDocRevAsk`). */
interface DocRevAskResult {
  filed: boolean
  reused?: true
  reason?: DocRevAskReason
  candidates?: string[]
  /** The filed or reused request. */
  request?: DecisionRequest
  documentId?: string
  from?: string
  to?: string
  /** The asked letter. */
  letter: string
  /** The mission's stored target after the call (filed or reused only). */
  targetRev?: string
}

const DOC_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const askInvalid = (pointer: string, message: string): never => {
  throw new MissionToolError("SCHEMA_INVALID", "the issue-letter request cannot be filed as sent", { def: "studio_mission_request_decision input", issues: [{ pointer, keyword: DOC_REV_ISSUE_MARK, message }] })
}

/** Live documents this mission has authority over (owner, linked, ancestors' own), work reports excluded, in a stable order. */
function candidateDocuments(tx: MissionReader, mission: string): string[] {
  const live = "d.archived = 0 AND (d.contract_kind IS NULL OR d.contract_kind <> 'agentWorkReport')"
  const out = new Set<string>()
  for (const r of tx.all<{ id: string }>(`SELECT d.id FROM document d WHERE d.mission_folder = ? AND ${live} ORDER BY d.time_created, d.id`, [mission])) out.add(r.id)
  for (const r of tx.all<{ id: string }>(`SELECT DISTINCT d.id FROM mission_document l JOIN document d ON d.id = l.document_id WHERE l.mission_id = ? AND ${live} ORDER BY d.id`, [mission])) out.add(r.id)
  for (const a of missionAncestors(tx, mission)) for (const r of tx.all<{ id: string }>(`SELECT d.id FROM document d WHERE d.mission_folder = ? AND ${live} ORDER BY d.time_created, d.id`, [a])) out.add(r.id)
  return [...out]
}

/** The next free `D-<n>` of the mission. */
function nextRequestId(tx: MissionReader, mission: string): string {
  const max = tx.get<{ n: number | null }>("SELECT MAX(CAST(substr(request_id, 3) AS INTEGER)) AS n FROM mission_decision_request WHERE mission_id = ?", [mission])?.n
  return `D-${Number(max ?? 0) + 1}`
}

/**
 * The read-only plan of an ask (SB2 4.3 steps Candidates, Letters, Issued, Reuse, Build). Throws SCHEMA_INVALID for a
 * malformed ask or a named document without authority, DOC_REV_LETTER_EXHAUSTED when the current letter has no next one.
 * @internal test seam
 */
export function expandDocRevAsk(tx: MissionReader, mission: string, ask: DocRevAsk): DocRevAskPlan {
  const letter = ask?.letter
  if (typeof letter !== "string" || !TARGET_REV_RE.test(letter)) return askInvalid("/request/docRevIssue/letter", "letter is one capital letter B-Z")
  let documentId: string
  if (ask.document !== undefined) {
    if (typeof ask.document !== "string" || !DOC_ID_RE.test(ask.document)) return askInvalid("/request/docRevIssue/document", "document is a document id")
    documentId = ask.document
  } else {
    const candidates = candidateDocuments(tx, mission)
    if (candidates.length === 0) return { kind: "skip", letter, reason: "no-document" }
    // R-13: an ambiguous ask files nothing and sets no target; the candidates go back so the agent can name one.
    if (candidates.length > 1) return { kind: "skip", letter, reason: "document-ambiguous", candidates }
    documentId = candidates[0]!
  }
  const facts = factsOf(tx, mission, documentId)
  if (!facts) return askInvalid("/request/docRevIssue/document", `document ${documentId} is not in the store`)
  if (facts.authority === null) return askInvalid("/request/docRevIssue/document", notOfMission(documentId))
  const from = facts.letter
  if (from.length === 1 && letter <= from) return { kind: "skip", letter, reason: "already-at-letter", documentId, from }
  const to = nextIssueLetter(from)
  if (to === null) throw new MissionToolError(DOC_REV_LETTER_EXHAUSTED, `letter ${from} has no next issue letter; nothing was requested`, { field: "meta.rev", documentId, from })
  if (!facts.issued) return { kind: "skip", letter, reason: DOC_REV_NOT_ISSUED, documentId, from }
  const open = revIssueRequests(tx, mission).find((r) => r.status === "open" && r.naming.documentId === documentId && r.naming.to === to)
  if (open) return { kind: "reuse", letter, requestId: open.id, documentId, from, to }
  const number = tx.get<{ doc_number: string | null }>("SELECT doc_number FROM document WHERE id = ?", [documentId])?.doc_number
  const name = typeof number === "string" && number.trim() !== "" ? number : documentId
  const request: NewDecisionRequest = {
    id: nextRequestId(tx, mission),
    question: `Naikkan huruf terbit dokumen ${name} dari Rev ${from} ke Rev ${to}?`,
    context: docRevIssueContext({ documentId, from, to, revisionNo: facts.issued.revisionNo }),
    options: [
      { id: APPROVE, label: `Setujui Rev ${to}`, consequence: `huruf terbit dokumen menjadi ${to}; revisi berikutnya berlabel Rev ${to}` },
      { id: DECLINE, label: `Tetap Rev ${from}`, consequence: `huruf terbit tetap ${from}; tidak ada yang ditulis` },
    ],
  }
  return { kind: "build", letter, request, documentId, from, to }
}

/**
 * Files (or reuses) the issue-letter request of an ask and raises the mission's target letter, inside the caller's
 * write tx. `filed: false` outcomes write nothing (R-13). The request is opened through `missions.requestDecision`, so
 * every store rule of an ordinary request applies (open mission, id, output gate).
 */
export function fileDocRevAsk(
  tx: StoreTx,
  missions: Pick<MissionStore, "requestDecision" | "getDecisionRequest">,
  mission: string,
  ask: DocRevAsk,
  opts?: MissionWriteOptions,
): DocRevAskResult {
  const plan = expandDocRevAsk(tx, mission, ask)
  if (plan.kind === "skip") {
    const { kind: _k, ...rest } = plan
    return { filed: false, ...rest }
  }
  const request = plan.kind === "build" ? missions.requestDecision(tx, mission, plan.request, opts) : missions.getDecisionRequest(mission, plan.requestId, tx)!
  // Only now, with the request open in this tx (row 83 D83-1, file_requests line 51).
  const targetRev = setTargetRev(tx, mission, plan.letter)
  return { filed: true, ...(plan.kind === "reuse" ? { reused: true as const } : {}), request, documentId: plan.documentId, from: plan.from, to: plan.to, letter: plan.letter, targetRev }
}

/**
 * For an issue-letter request sent with its context line (not the shorthand): raise the target to the request's `to`
 * letter in the same tx, after `requestDecision`. Any other request: nothing, undefined.
 */
export function setTargetForRequest(tx: StoreTx, mission: string, req: { context?: unknown }): string | undefined {
  const to = docRevIssueOf(req ?? {})?.naming?.to
  if (to === undefined || !TARGET_REV_RE.test(to)) return undefined
  return setTargetRev(tx, mission, to)
}

const ASK_REASON_TEXT: Record<DocRevAskReason, string> = {
  "no-document": "this mission has no document it owns, links, or inherits from its parent",
  "document-ambiguous": "several documents qualify; send request.docRevIssue {letter, document} with one of the candidates",
  "already-at-letter": "the document is already at that letter or later",
  DOC_REV_NOT_ISSUED: "the current letter is not issued yet (no Final revision with release PASS): render and verify it first",
}

/** The reply text of an ask (ids, letters and codes only). */
export function docRevAskText(r: DocRevAskResult): string {
  const head = `Revision letter ${r.letter} asked: `
  if (!r.filed) return `${head}not filed: ${r.reason}; ${ASK_REASON_TEXT[r.reason!]}${r.candidates ? ` (candidates: ${r.candidates.join(", ")})` : ""}`
  const step = `(document ${r.documentId}, ${r.from} -> ${r.to})`
  const what = r.reused ? `already open as ${r.request?.id} ${step}` : `opened ${r.request?.id} ${step}`
  const ahead = r.to !== undefined && r.letter > r.to ? `; Rev ${r.letter} needs ${r.to} issued first` : ""
  return `${head}${what}; the person answers it on the card; target Rev ${r.targetRev}${ahead}`
}
