/**
 * 1.3.7 B8 (row 60; spec B2 2.1-2.3, REC RC-1 and RC-12, SEC R-04/R-05/R-06): two-way sync of decision requests and
 * chat, as one store module. Pure over a narrow kernel: MissionStore hands its private reads and its one decision sink
 * in through `DecisionSyncKernel` (row 105 binds `MissionStore.syncKernel()` and turns requestDecision / answerDecision
 * / withdrawDecision into one-line delegations; row 107 calls `verifyChatQuote` and `answerFromChat` from
 * decision-tools.ts). Nothing here reads the clock, the environment or tool arguments beyond what is passed in.
 *
 * What it adds to the 1.3.6 bodies (mission-store.ts requestDecision / answerDecision / withdrawDecision):
 * - `supersedes` on a new request withdraws the named open requests in the same write (`superseded_by`), and a plain
 *   request that shares a blocking row with an open plain request is refused DECISION_REQUEST_OVERLAP;
 * - a withdraw may carry a one-line reason;
 * - `answerFromChat` stores the person's verified chat words as an unattested `U<n>` decision (provenance chat via the
 *   sink's `source: "chat"`), refusing CHAT_ANSWER_REFUSED for person-only requests, approvals in any draft (extension
 *   drafts included), approve answers on gate/release/publish blockers, words older than the request, short quotes
 *   that bind to no option, and a quote already used to answer another request of the mission.
 */
import { StoreError, type GATE_UNDECIDED_REASONS } from "../errors.ts"
import { sha256Hex } from "../ids.ts"
import type { SqlParam } from "../driver-types.ts"
import type { Row, StoreTx } from "../types.ts"
import { isHostCardRequest } from "./approve-guard.ts"
import { readyRows, type DepEdge, type GraphRow } from "./derive.ts"
import { APPROVAL_EXCLUDED_MARKS, APPROVE_OPTION_RE, SCOPE_ACCEPT_OPTION } from "./plan-rules.ts"
import type { DecisionAnswer, DecisionRequest, MissionDecision, MissionWriteOptions, NewDecisionRequest, RowKind } from "./types.ts"
import { assertDecisionAnswer, assertDecisionRequest } from "./validate.ts"

// ── constants (spec B2 2.3; the OC copies live in OC mcp/catalog.ts, row 109b pins both) ─────────────────────────

/** A quote shorter than this is not a quote (OC never sends meta for it). */
export const CHAT_QUOTE_MIN_CHARS = 2
/** Below this many characters a quote must be the whole message (OC) and binds only to a named or recommended option (SEC R-05). */
export const CHAT_QUOTE_SHORT_CHARS = 12
export const CHAT_QUOTE_MAX_CHARS = 500
/** Row kinds that are a person's sign-off: an approve answer on a request blocking one is never taken from chat (SEC R-04b). */
const CHAT_GATE_KINDS = ["gate", "release", "publish"] as const satisfies readonly RowKind[]
/** `chat_message_id` and the host meta `messageID` (spec B2 2.3, DS host side). */
const CHAT_MESSAGE_ID_RE = /^[A-Za-z0-9_]{1,128}$/

const REQUEST_ID_RE = /^D-[0-9]{1,5}$/
const CHAT_OPTION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/
const SHA256_RE = /^[0-9a-f]{64}$/
const CTRL = /[\u0000-\u001f\u007f]/
const REASON_MAX = 300
const DECISION_TEXT_MAX = 8000

// ── kernel ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** Read side the module needs; MissionStore's MissionReader and StoreTx both satisfy it. */
interface SyncReader {
  get<T = Row>(sql: string, params?: readonly SqlParam[]): T | undefined
  all<T = Row>(sql: string, params?: readonly SqlParam[]): T[]
}

/** The mission columns the module reads (a structural subset of mission-store.ts MissionDbRow). */
interface SyncMissionRow {
  id: string
  status: string
}

interface SyncEventInput {
  mission: string
  verb: string
  actor?: string
  row?: string
  from?: string | null
  to?: string | null
  decision?: string | null
  detail?: unknown
}

/**
 * Narrow view of MissionStore internals (spec B2 2.2), bound by row 105 as `MissionStore.syncKernel()` (@internal).
 * `insertDecision(..., "chat")` is the only path to an unattested `by: user` decision: the sink accepts it for source
 * chat and writes `mission_decision.provenance = 'chat'` (SEC R-01); no MissionWriteOptions field or tool argument can
 * set `source`.
 */
export interface DecisionSyncKernel {
  openMission(q: SyncReader, id: string): SyncMissionRow
  getDecisionRequest(mission: string, id: string, q?: SyncReader): DecisionRequest | null
  requestBlocks(q: SyncReader, mission: string): Map<string, string[]>
  graph(q: SyncReader, mission: string): { rows: Array<GraphRow & { phase: string }>; deps: DepEdge[] }
  insertDecision(tx: StoreTx, mission: string, d: MissionDecision, actor: string, opts: MissionWriteOptions | undefined, source?: "default" | "chat"): void
  event(tx: StoreTx, e: SyncEventInput): void
  afterWrite(tx: StoreTx, mission: string, opts: MissionWriteOptions | undefined): void
  actorOf(opts: MissionWriteOptions | undefined): string
  /** The row 70 output-gate check of a new request (mission-store.ts requestDecision body, unchanged). */
  outputGateRequestCheck(tx: StoreTx, m: SyncMissionRow, req: NewDecisionRequest): void
}

// ── chat quote (spec B2 2.3) ────────────────────────────────────────────────────────────────────────────────────

/** NFC, every whitespace run to one space, trimmed; case kept. OC `chatQuoteMeta` uses a copy (pin test, row 109b). */
export function normaliseQuote(s: string): string {
  return s.normalize("NFC").replace(/\s+/gu, " ").trim()
}

/** @internal test seam */
export function chatQuoteSha256(quote: string): string {
  return sha256Hex(normaliseQuote(quote))
}

/** The host-verified quote meta (`_meta["studio/userQuote"]`, read by the tool table from agent `swarm` only). */
export interface UserQuoteMeta {
  messageID: string
  time: number
  sha256: string
}

/** The person's verified chat words as the store takes them. `messageID` and `messageTime` come from the meta, never from arguments. */
export interface ChatAnswer {
  option: string
  /** verbatim person words, 1-500 characters after normalisation */
  quote: string
  messageID: string
  /** ms epoch of the person's message */
  messageTime: number
  date?: string
}

function refuse(reason: string, request?: string, extra: Record<string, unknown> = {}): never {
  throw new StoreError("CHAT_ANSWER_REFUSED", `chat answer refused: ${reason}`, { reason, ...(request ? { request } : {}), ...extra })
}

function schemaInvalid(at: string, path: string, message: string): never {
  throw new StoreError("SCHEMA_INVALID", `${at} is malformed`, { at, issues: [{ path, keyword: "c57", message }] })
}

/**
 * Tool-side proof (decision-tools.ts answer handler, row 107), in the spec order: a subagent caller, no verified
 * meta, a quote whose normalised hash differs from the meta. Returns the message id and time to pass to
 * `answerFromChat`.
 */
export function verifyChatQuote(session: { callerParent?: string; userQuote?: UserQuoteMeta }, quote: string): { messageID: string; messageTime: number } {
  if (session.callerParent !== undefined) refuse("subagent")
  const m = session.userQuote
  if (!m || typeof m.messageID !== "string" || !CHAT_MESSAGE_ID_RE.test(m.messageID) || !Number.isInteger(m.time) || m.time <= 0 || typeof m.sha256 !== "string" || !SHA256_RE.test(m.sha256)) refuse("quote-not-verified")
  if (typeof quote !== "string" || chatQuoteSha256(quote) !== m!.sha256) refuse("quote-mismatch")
  return { messageID: m!.messageID, messageTime: m!.time }
}

// ── request kinds ───────────────────────────────────────────────────────────────────────────────────────────────

/** A carrier request (issue letter, label check): its context starts with one of the RC-1 excluded marks. */
function isCarrierRequest(r: Pick<NewDecisionRequest, "context">): boolean {
  return typeof r.context === "string" && APPROVAL_EXCLUDED_MARKS.some((mark) => r.context!.startsWith(mark))
}

/** A plain request: no topic and not a carrier. Only plain requests count for, and are refused by, the overlap rule. */
function isPlainRequest(r: Pick<NewDecisionRequest, "context" | "topic">): boolean {
  return !r.topic && !isCarrierRequest(r)
}

/** Open plain requests whose blocking rows intersect `blockingRows` (ids in the given order). */
/** @internal test seam */
export function overlapOf(open: readonly DecisionRequest[], blockingRows: readonly string[]): string[] {
  const want = new Set(blockingRows)
  return open.filter((r) => r.status === "open" && isPlainRequest(r) && (r.blockingRows ?? []).some((x) => want.has(x))).map((r) => r.id)
}

function openRequests(k: DecisionSyncKernel, q: SyncReader, mission: string): DecisionRequest[] {
  return q
    .all<{ request_id: string }>("SELECT request_id FROM mission_decision_request WHERE mission_id = ? AND status = 'open' ORDER BY time_created, request_id", [mission])
    .map((r) => k.getDecisionRequest(mission, r.request_id, q)!)
}

// ── 1.3.9 row 132 (MC B3 / C-09, RC-F): the host card is the person's ─────────────────────────────────────────────

/**
 * Throws SESSION_NOT_ATTESTED (reason `backfill`) when `req` is the host card Swarm opened (row 131) and `person` is
 * false. Row 109g (07 ISSUE 3): "is this the host card" is the approve guard's one rule, `isHostCardRequest` (store
 * mark, host context prefix, topic NULL, current draft period). Every caller passes an open request, and no request is
 * open at a reopen (done/abandon withdraw all), so the draft-period and topic parts never change the outcome here.
 * Callers pass `person` as: answer = attested and `by: user`; withdraw or supersede = attested; chat = false. Any other
 * request is untouched (1.3.8 rules, MC 13).
 */
export function refuseHostCardUnlessPerson(q: SyncReader, mission: string, req: Pick<DecisionRequest, "id" | "context"> | null | undefined, person: boolean): void {
  if (person || !req) return
  if (isHostCardRequest(q, mission, req)) throw new StoreError("SESSION_NOT_ATTESTED", "the approval card Swarm opened for the data migration (backfill) is answered, withdrawn or replaced only by the person in Mission Control, not by an agent or from chat words", { mission, request: req.id, reason: "backfill" })
}

// ── FX-8 (C77 F-4): one open scope request per mission ──────────────────────────────────────────────────────────

/**
 * A scope request is recognised by its option ids, narrowly: it offers `SCOPE_ACCEPT_OPTION` (the shipped
 * enterprise-mission skill section 1 asks the S0 scope question with options `scope-accept` and `scope-revise`; no
 * other shipped text uses that id). Topic and context are not read: a scope request has neither.
 * @internal test seam
 */
export function isScopeRequest(r: Pick<NewDecisionRequest, "options">): boolean {
  return Array.isArray(r.options) && r.options.some((o) => o?.id === SCOPE_ACCEPT_OPTION)
}

// ── FX-8 (C77 F-2): a gate row closes only on the person's answer ───────────────────────────────────────────────

type GateUndecidedReason = (typeof GATE_UNDECIDED_REASONS)[number]

/**
 * The decision requests that name `rowId` in `blockingRows`, read for the gate done check. A gate row may go done only
 * when one of them is answered by the person (`answered_by = 'user'`: the card from an attested Mission Control
 * session, or a verified chat quote per B8, the only two paths that store a `by: user` answer), whatever the option
 * id, and none of them is still open (the person's newest word is pending). A controller or subagent answer never
 * counts, and neither does an answer given before the mission's latest approval: the plan-approval request lists
 * every row in blockingRows, and approving the plan is not passing its gates (row 120 walk, D-4 then row 17).
 * Returns null when the row may close, else the refusal reason and the request ids involved.
 */
export function gateUndecided(q: SyncReader, mission: string, rowId: string): { reason: GateUndecidedReason; requests: string[] } | null {
  const approvedSeq = Number(q.get<{ s: number | null }>("SELECT max(seq) AS s FROM mission_event WHERE mission_id = ? AND verb IN ('approve', 'status') AND to_status = 'approved'", [mission])?.s ?? 0)
  const named = q
    .all<{ request_id: string; status: string; answered_by: string | null; blocking_rows: string | null; answer_seq: number | null }>(
      `SELECT r.request_id, r.status, r.answered_by, r.blocking_rows,
         (SELECT max(e.seq) FROM mission_event e WHERE e.mission_id = r.mission_id AND e.verb = 'decision'
            AND CASE WHEN json_valid(e.detail) THEN json_extract(e.detail, '$.action') = 'answer' AND json_extract(e.detail, '$.request') = r.request_id ELSE 0 END) AS answer_seq
       FROM mission_decision_request r WHERE r.mission_id = ? AND r.status IN ('open', 'answered') ORDER BY r.time_created, r.request_id`,
      [mission],
    )
    .filter((r) => {
      try {
        const rows = JSON.parse(r.blocking_rows ?? "[]") as unknown
        return Array.isArray(rows) && rows.includes(rowId)
      } catch {
        return false
      }
    })
  const open = named.filter((r) => r.status === "open").map((r) => r.request_id)
  if (open.length > 0) return { reason: "request-open", requests: open }
  if (named.some((r) => r.status === "answered" && r.answered_by === "user" && Number(r.answer_seq ?? 0) > approvedSeq)) return null
  if (named.length > 0) return { reason: "not-answered-by-person", requests: named.map((r) => r.request_id) }
  return { reason: "no-request", requests: [] }
}

function released(k: DecisionSyncKernel, tx: StoreTx, mission: string, rows: readonly string[]): string[] {
  const g = k.graph(tx, mission)
  const ready = new Set(readyRows(g.rows, g.deps, new Set(k.requestBlocks(tx, mission).keys())))
  return rows.filter((r) => ready.has(r))
}

// ── open ────────────────────────────────────────────────────────────────────────────────────────────────────────

/** studio_mission_request_decision (spec B2 2.2 rule 1). */
export function openRequest(
  k: DecisionSyncKernel,
  tx: StoreTx,
  mission: string,
  input: NewDecisionRequest,
  opts?: MissionWriteOptions,
  /** 1.3.9 row 131 (RC-B): the host mark merged into the request event detail; only `openBackfillApproval` passes it. */
  hostMark?: { readonly host: "backfill" },
): { request: DecisionRequest; superseded: string[] } {
  const actor = k.actorOf(opts)
  // validate.ts checks `supersedes` (shape 1-8 unique D-<n>, not itself; IP-2); existence and status are checked below.
  assertDecisionRequest(input)
  const { supersedes, ...req } = input
  const m = k.openMission(tx, mission)
  const known = new Set(k.graph(tx, mission).rows.map((r) => r.id))
  for (const r of req.blockingRows ?? []) if (!known.has(r)) throw new StoreError("ROW_UNKNOWN", "unknown row", { mission, row: r })
  if (tx.get("SELECT 1 FROM mission_decision_request WHERE mission_id = ? AND request_id = ?", [mission, req.id])) throw new StoreError("DECISION_REQUEST_ID_TAKEN", "decision request id exists", { mission, request: req.id })
  k.outputGateRequestCheck(tx, m, req)
  const open = openRequests(k, tx, mission)
  ;(supersedes ?? []).forEach((id, i) => {
    const pointer = `/request/supersedes/${i}`
    const r = k.getDecisionRequest(mission, id, tx)
    if (!r) throw new StoreError("DECISION_REQUEST_UNKNOWN", "superseded request is unknown", { mission, request: id, pointer })
    if (r.status !== "open") throw new StoreError("DECISION_REQUEST_CLOSED", `superseded request is ${r.status}`, { mission, request: id, status: r.status, pointer })
    refuseHostCardUnlessPerson(tx, mission, r, opts?.attested === true) // row 132 (MC B3)
  })
  if (isPlainRequest(req)) {
    const gone = new Set(supersedes ?? [])
    const overlap = overlapOf(
      open.filter((r) => !gone.has(r.id)),
      req.blockingRows ?? [],
    )
    if (overlap.length > 0) throw new StoreError("DECISION_REQUEST_OVERLAP", "an open request blocks the same rows", { mission, request: req.id, overlap, fix: "supersedes" })
  }
  // FX-8 (C77 F-4): the scope question is asked once; a revised scope supersedes the open one (skill section 1).
  if (isScopeRequest(req)) {
    const gone = new Set(supersedes ?? [])
    const scopeOpen = open.filter((r) => !gone.has(r.id) && isScopeRequest(r)).map((r) => r.id)
    if (scopeOpen.length > 0)
      throw new StoreError("SCOPE_OPEN", `a scope request is already open (${scopeOpen.join(", ")}): send the revised scope with supersedes: [${scopeOpen.join(", ")}]`, {
        mission,
        request: req.id,
        open: scopeOpen,
        fix: "supersedes",
      })
  }
  tx.run(
    "INSERT INTO mission_decision_request (mission_id, request_id, question, context, options, recommended, blocking_rows, status, requested_by, time_created, topic, proposal) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)",
    [mission, req.id, req.question, req.context ?? null, JSON.stringify(req.options), req.recommended ?? null, JSON.stringify(req.blockingRows ?? []), actor, tx.now, req.topic ?? null, req.proposal ? JSON.stringify(req.proposal) : null],
  )
  for (const id of supersedes ?? []) withdrawRequest(k, tx, mission, id, opts, { reason: "superseded", supersededBy: req.id })
  k.event(tx, { mission, verb: "decision", actor, detail: { request: req.id, action: "request", ...(hostMark ? { host: hostMark.host } : {}), blockingRows: req.blockingRows ?? [], ...(supersedes ? { supersedes } : {}) } })
  k.afterWrite(tx, mission, opts)
  return { request: k.getDecisionRequest(mission, req.id, tx)!, superseded: supersedes ?? [] }
}

// ── withdraw ────────────────────────────────────────────────────────────────────────────────────────────────────

/** Withdraw an open request (spec B2 2.2 rule 2); `supersededBy` is set only by `openRequest`. */
export function withdrawRequest(
  k: DecisionSyncKernel,
  tx: StoreTx,
  mission: string,
  requestId: string,
  opts?: MissionWriteOptions,
  why?: { reason?: string; supersededBy?: string },
): DecisionRequest {
  const actor = k.actorOf(opts)
  const reason = why?.reason
  if (reason !== undefined && (typeof reason !== "string" || reason.length < 1 || reason.length > REASON_MAX || CTRL.test(reason))) schemaInvalid("withdraw", "/reason", `one line, 1-${REASON_MAX} characters`)
  if (why?.supersededBy !== undefined && !REQUEST_ID_RE.test(why.supersededBy)) schemaInvalid("withdraw", "/supersededBy", "must match ^D-[0-9]{1,5}$")
  k.openMission(tx, mission)
  const req = k.getDecisionRequest(mission, requestId, tx)
  if (!req) throw new StoreError("DECISION_REQUEST_UNKNOWN", "unknown decision request", { mission, request: requestId })
  if (req.status !== "open") throw new StoreError("DECISION_REQUEST_CLOSED", `decision request is ${req.status}`, { mission, request: requestId, status: req.status })
  // One UPDATE: the 0003 trigger refuses any later UPDATE of a closed request.
  tx.run("UPDATE mission_decision_request SET status = 'withdrawn', time_closed = ?, superseded_by = ? WHERE mission_id = ? AND request_id = ?", [tx.now, why?.supersededBy ?? null, mission, requestId])
  k.event(tx, { mission, verb: "decision", actor, detail: { request: requestId, action: "withdraw", ...(reason !== undefined ? { reason } : {}), ...(why?.supersededBy ? { by: why.supersededBy } : {}) } })
  k.afterWrite(tx, mission, opts)
  return k.getDecisionRequest(mission, requestId, tx)!
}

// ── answer (Mission Control panel, card, controller): 1.3.6 behaviour unchanged ─────────────────────────────────

const VIA_RE = /^[A-Za-z0-9_.-]{1,40}$/

export function answerRequest(
  k: DecisionSyncKernel,
  tx: StoreTx,
  mission: string,
  requestId: string,
  answer: DecisionAnswer,
  opts?: MissionWriteOptions,
): { request: DecisionRequest; decision: MissionDecision; released: string[] } {
  const actor = k.actorOf(opts)
  assertDecisionAnswer(answer)
  k.openMission(tx, mission)
  const req = k.getDecisionRequest(mission, requestId, tx)
  if (!req) throw new StoreError("DECISION_REQUEST_UNKNOWN", "unknown decision request", { mission, request: requestId })
  if (req.status !== "open") throw new StoreError("DECISION_REQUEST_CLOSED", `decision request is ${req.status}`, { mission, request: requestId, status: req.status })
  const option = req.options.find((o) => o.id === answer.option)
  if (!option) throw new StoreError("OPTION_UNKNOWN", "answer names an option that is not offered", { mission, request: requestId, option: answer.option, options: req.options.map((o) => o.id) })
  const decision: MissionDecision = {
    id: answer.decisionId,
    by: answer.by,
    date: answer.date ?? new Date(tx.now).toISOString().slice(0, 10),
    text: answer.text ?? `${req.question} -> ${option.label} (${req.id})`.slice(0, DECISION_TEXT_MAX),
    ...(req.blockingRows && req.blockingRows.length > 0 ? { rows: req.blockingRows } : {}),
  }
  const via = typeof answer.via === "string" && VIA_RE.test(answer.via) && answer.via !== "chat" ? answer.via : null
  const attested = via === null ? null : answer.attested === true ? 1 : 0
  k.insertDecision(tx, mission, decision, actor, { attested: opts?.attested === true })
  tx.run("UPDATE mission_decision_request SET status = 'answered', answer_option = ?, answered_by = ?, answer_decision_id = ?, time_closed = ?, answered_via = ?, answered_attested = ? WHERE mission_id = ? AND request_id = ?", [
    option.id,
    answer.by,
    decision.id,
    tx.now,
    via,
    attested,
    mission,
    requestId,
  ])
  k.event(tx, { mission, verb: "decision", actor, decision: decision.id, detail: { request: requestId, action: "answer", option: option.id, ...(via !== null ? { via, attested: attested === 1 } : {}) } })
  k.afterWrite(tx, mission, opts)
  return { request: k.getDecisionRequest(mission, requestId, tx)!, decision, released: released(k, tx, mission, req.blockingRows ?? []) }
}

// ── answer from chat (spec B2 2.2 rule 3; RC-1; SEC R-04, R-05, R-06) ───────────────────────────────────────────

function assertChatAnswer(a: ChatAnswer): string {
  if (typeof a?.option !== "string" || !CHAT_OPTION_ID_RE.test(a.option)) schemaInvalid("chat answer", "/option", "must be an option id")
  const quote = typeof a?.quote === "string" ? normaliseQuote(a.quote) : ""
  if (quote.length < 1 || quote.length > CHAT_QUOTE_MAX_CHARS || CTRL.test(quote)) schemaInvalid("chat answer", "/quote", `1-${CHAT_QUOTE_MAX_CHARS} characters after normalisation`)
  if (typeof a.messageID !== "string" || !CHAT_MESSAGE_ID_RE.test(a.messageID)) schemaInvalid("chat answer", "/messageID", "1-128 characters [A-Za-z0-9_]")
  if (!Number.isInteger(a.messageTime) || a.messageTime <= 0) schemaInvalid("chat answer", "/messageTime", "positive integer (ms)")
  return quote
}

/** Next free `U<n>` of the mission (max + 1; the same rule as Swarm's `nextUserDecision`). */
function nextUserDecisionId(q: SyncReader, mission: string): string {
  let max = 0
  for (const r of q.all<{ decision_id: string }>("SELECT decision_id FROM mission_decision WHERE mission_id = ? AND decision_id GLOB 'U[1-9]*'", [mission])) {
    const n = Number(r.decision_id.slice(1))
    if (Number.isInteger(n) && n > max) max = n
  }
  return `U${max + 1}`
}

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/**
 * 1.3.7 row 123-D (C67 SEC-3): does a short quote name this option? The id counts only as a whole token (an id may hold
 * `-` and `_`, so those join a token: "b" is not named by "approve-b"); the label only as whole words, any run of
 * spaces between them. Case-insensitive. A substring is never enough ("ya" does not name `a`, "ok" does not name `o`).
 */
function quoteNamesOption(quote: string, option: { id: string; label: string }): boolean {
  const q = normaliseQuote(quote)
  const id = new RegExp(`(?<![\\p{L}\\p{N}_-])${escapeRe(option.id)}(?![\\p{L}\\p{N}_-])`, "iu")
  if (id.test(q)) return true
  const words = normaliseQuote(option.label).split(" ").filter((w) => w !== "")
  if (words.length === 0) return false
  return new RegExp(`(?<![\\p{L}\\p{N}])${words.map(escapeRe).join("\\s+")}(?![\\p{L}\\p{N}])`, "iu").test(q)
}

/**
 * SEC R-05: a quote shorter than CHAT_QUOTE_SHORT_CHARS binds only to the recommended option or to an option it names.
 * 1.3.7 row 123-D (C67 SEC-3): "names" is `quoteNamesOption` (whole token or label words, not a substring). With the
 * request's `options` given: a quote that names exactly one option binds that option only (not the recommended one);
 * a quote that names two or more binds nothing (ambiguous); a quote that names none binds the recommended option.
 * @internal test seam
 */
export function shortQuoteBinds(quote: string, option: { id: string; label: string }, recommended: string | undefined, options?: ReadonlyArray<{ id: string; label: string }>): boolean {
  const q = normaliseQuote(quote)
  if (q.length >= CHAT_QUOTE_SHORT_CHARS) return true
  const named = (options ?? [option]).filter((o) => quoteNamesOption(q, o)).map((o) => o.id)
  if (options !== undefined && named.length > 1) return false
  if (named.length === 1) return named[0] === option.id
  return recommended !== undefined && option.id === recommended
}

export function answerFromChat(
  k: DecisionSyncKernel,
  tx: StoreTx,
  mission: string,
  requestId: string,
  a: ChatAnswer,
  opts?: MissionWriteOptions,
): { request: DecisionRequest; decision: MissionDecision; released: string[] } {
  const actor = k.actorOf(opts)
  const quote = assertChatAnswer(a)
  const m = k.openMission(tx, mission)
  const req = k.getDecisionRequest(mission, requestId, tx)
  if (!req) throw new StoreError("DECISION_REQUEST_UNKNOWN", "unknown decision request", { mission, request: requestId })
  if (req.status !== "open") throw new StoreError("DECISION_REQUEST_CLOSED", `decision request is ${req.status}`, { mission, request: requestId, status: req.status })
  // Defence in depth beside verifyChatQuote: the host's caller-parent fact reaches the store through opts.
  if (opts?.callerParent !== undefined) refuse("subagent", requestId)
  if (!isPlainRequest(req)) refuse("person-only-request", requestId)
  if (APPROVE_OPTION_RE.test(a.option)) {
    // SEC R-04a (SB2-3, RC-1): no approval from chat while the mission is draft, extension drafts included.
    if (m.status === "draft") refuse("approval-by-chat", requestId)
    // SEC R-04b: a request blocking a gate, release or publish row is the person's sign-off; it stays on the card.
    const blocking = req.blockingRows ?? []
    if (blocking.length > 0) {
      const kinds = tx.all<{ row_id: string; kind: string }>(`SELECT row_id, kind FROM mission_row WHERE mission_id = ? AND row_id IN (${blocking.map(() => "?").join(", ")})`, [mission, ...blocking])
      const gates = kinds.filter((r) => (CHAT_GATE_KINDS as readonly string[]).includes(r.kind)).map((r) => r.row_id)
      if (gates.length > 0) refuse("gate-by-chat", requestId, { rows: gates })
    }
  }
  const created = tx.get<{ time_created: number }>("SELECT time_created FROM mission_decision_request WHERE mission_id = ? AND request_id = ?", [mission, requestId])!.time_created
  if (a.messageTime <= Number(created)) refuse("quote-before-request", requestId)
  const option = req.options.find((o) => o.id === a.option)
  if (!option) throw new StoreError("OPTION_UNKNOWN", "answer names an option that is not offered", { mission, request: requestId, option: a.option, options: req.options.map((o) => o.id) })
  // SEC R-05: "ok" proves only that the person typed "ok"; it binds to the recommended option or to an option it names.
  if (!shortQuoteBinds(quote, option, req.recommended, req.options)) refuse("quote-ambiguous", requestId)
  // SEC R-06 (RC-12): one (message, quote) answers at most one request of the mission.
  const quoteSha = sha256Hex(quote)
  const reused = tx.get<{ request_id: string }>("SELECT request_id FROM mission_decision_request WHERE mission_id = ? AND chat_message_id = ? AND chat_quote_sha256 = ?", [mission, a.messageID, quoteSha])
  if (reused) refuse("quote-reused", requestId, { answered: reused.request_id })
  const decision: MissionDecision = {
    id: nextUserDecisionId(tx, mission),
    by: "user",
    date: a.date ?? new Date(tx.now).toISOString().slice(0, 10),
    text: `Person in chat (message ${a.messageID}): "${quote}" -> ${option.label} (${req.id})`.slice(0, DECISION_TEXT_MAX),
    ...(req.blockingRows && req.blockingRows.length > 0 ? { rows: req.blockingRows } : {}),
  }
  k.insertDecision(tx, mission, decision, actor, opts, "chat")
  // One UPDATE closes the request with the chat link and the quote hash (0003 closed-request trigger; RC-12).
  tx.run(
    "UPDATE mission_decision_request SET status = 'answered', answer_option = ?, answered_by = 'user', answer_decision_id = ?, time_closed = ?, answered_via = 'chat', answered_attested = 0, chat_message_id = ?, chat_quote_sha256 = ? WHERE mission_id = ? AND request_id = ?",
    [option.id, decision.id, tx.now, a.messageID, quoteSha, mission, requestId],
  )
  k.event(tx, { mission, verb: "decision", actor, decision: decision.id, detail: { request: requestId, action: "answer", option: option.id, via: "chat", attested: false, message: a.messageID } })
  k.afterWrite(tx, mission, opts)
  return { request: k.getDecisionRequest(mission, requestId, tx)!, decision, released: released(k, tx, mission, req.blockingRows ?? []) }
}
