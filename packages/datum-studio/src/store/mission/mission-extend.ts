/**
 * 1.3.7 row 56: B3 mission revision and extension (spec B2 3.1-3.3, REC RC-8, SEC ruling e, R-05, R-07, R-10).
 *
 * A done mission is reopened under the same id (so its documents, docKeys and mission folder stay its own) to
 * **draft**, never straight to running: the extended plan then needs the person's approval again (spec B1 / RC-1).
 * The prior approval and close times move into `mission_extension.prev_*`; abandoning the extension restores them.
 *
 * Pure store module: every write takes the caller's `tx` (one BEGIN IMMEDIATE job), and the mission store's private
 * helpers come in through `ExtendKernel`, so this file needs no change in mission-store.ts. Wiring: row 103
 * (`setStatus` to draft / abandon / close), row 106 (MCP set_status `extend` + `quote`, `_meta` userQuote and file
 * root), row 105 (`insertDecision` source -> `provenance = 'chat'`).
 *
 * Person proof (who may reopen), checked before anything is written, in this order:
 *  1. `opts.callerParent` set (a subagent)                          -> EXTEND_NEEDS_USER_DECISION `subagent`
 *  2. `opts.attested === true` (Mission Control, the person's own UI) -> proof `attested`
 *  3. no `quote` or no host-read `userQuote` meta                    -> `no-person-proof`
 *  4. sha256(normalised quote) differs from the meta's sha256         -> `quote-mismatch`
 *  5. normalised quote shorter than REOPEN_QUOTE_MIN_CHARS (R-05)      -> `quote-too-short`
 *  6. the quoted message's time (meta, original time on replay, R-07)
 *     is not after `mission.time_closed`                              -> `quote-before-close`
 *  7. chat proof only (R-10): the calling session is linked to the mission (`mission_session`) or the session's
 *     file root contains `mission.project_dir`                         -> else `not-linked`
 * The meta values are host-set (never tool arguments); this module trusts them as given.
 */
import { posix } from "node:path"
import { StoreError } from "../errors.ts"
import { sha256Hex } from "../ids.ts"
import type { StoreTx } from "../types.ts"
import { normaliseQuote } from "./decision-sync.ts"
import type { MissionReader } from "./mission-store.ts"
import { projectDirScope, storeProjectDir } from "./mission-store.ts"
import { EXTEND_KINDS, type ExtendKind, type FindingSeverity, type MissionDecision, type MissionExtensionRecord, type MissionWriteOptions, type OpenItemOwner, type SessionLink } from "./types.ts"

export type { ExtendKind } from "./types.ts"

/** The only status a mission is reopened from (MISSION_TRANSITIONS stays unchanged: done has no ordinary exit). */
const MISSION_EXTEND_FROM = ["done"] as const
/** SEC R-05 / RC-8: a reopen quote has at least this many characters after normalising (= OC CHAT_QUOTE_SHORT_CHARS). */
/** @internal test seam */
export const REOPEN_QUOTE_MIN_CHARS = 12
/** = OC CHAT_QUOTE_MAX_CHARS and the MCP schema bound of `quote`. */
const REOPEN_QUOTE_MAX_CHARS = 500
const EXTEND_REASON_MAX = 1000
const EXTEND_FINDINGS_MAX = 40
const TARGET_REV_RE = /^[B-Z]$/

export interface ExtendArgs {
  kind: ExtendKind
  /** 1-1000 characters */
  reason: string
  /** one letter B-Z; sets `mission.target_rev` (B10 close guard) */
  targetRev?: string
  /** heal only: the finding ids the heal addresses (must exist in this mission) */
  findings?: string[]
}

/** Host-read `_meta["studio/userQuote"]` (spec B2 2.3): the quoted person message, its original time and the quote hash. */
export interface UserQuoteMeta {
  messageID: string
  time: number
  sha256: string
}

/** What the MCP layer hands over besides `opts` (row 106): the quote argument and the host-read session facts. */
export interface ReopenContext {
  /** the tool argument: the person's exact chat words */
  quote?: string
  userQuote?: UserQuoteMeta
  /** the calling session's file root (absolute, native form) */
  fileRoot?: string
  /** home folder for the broad-folder rule of projectDirScope; tests pass one, absent = os.homedir() */
  home?: string
}

type PersonProof = { kind: "attested" } | { kind: "chat"; quote: string; messageID: string; messageTime: number }

export interface CarriedFinding {
  id: string
  severity: FindingSeverity
  title: string
  status: "open" | "deferred"
}
interface CarriedOpenItem {
  id: string
  text: string
  owner: OpenItemOwner
}
interface Carried {
  findings: CarriedFinding[]
  openItems: CarriedOpenItem[]
}

export interface ReopenResult {
  id: string
  from: "done"
  to: "draft"
  extension: number
  decision: string
  proof: PersonProof["kind"]
  carried: Carried
  targetRev?: string
  snapshotId: string
}

/** The mission store's private helpers, passed in by the wiring row (103); tests build one over a real store. */
export interface ExtendKernel {
  actorOf(opts: MissionWriteOptions | undefined): string
  event(tx: StoreTx, e: { mission: string; verb: string; actor?: string; row?: string; from?: string | null; to?: string | null; decision?: string | null; detail?: unknown }): void
  /** the one decision sink; `source: "chat"` stores `provenance = 'chat'` (row 105), `"attested"` stores NULL */
  insertDecision(tx: StoreTx, mission: string, d: MissionDecision, actor: string, source: "attested" | "chat"): void
  writeSnapshot(tx: StoreTx, mission: string, reason: "status"): string
  upsertSession(tx: StoreTx, mission: string, link: SessionLink, actor: string): void
  /** releases locks and withdraws open requests of a mission that closes */
  closeLeftovers(tx: StoreTx, mission: string, actor: string): void
}

interface MissionFacts {
  id: string
  status: string
  project_dir: string
  approval_decision_id: string | null
  time_approved: number | null
  time_closed: number | null
  target_rev: string | null
}

interface ExtensionDbRow {
  seq: number
  kind: ExtendKind
  decision_id: string
  reason: string
  target_rev: string | null
  chat_message_id: string | null
  prev_approval_decision_id: string
  prev_time_approved: number
  prev_time_closed: number
  outcome: "open" | "closed" | "abandoned"
  time_opened: number
  time_closed: number | null
}

function err(code: ConstructorParameters<typeof StoreError>[0], message: string, details?: Record<string, unknown>): StoreError {
  return new StoreError(code, message, details)
}

function refuse(reason: string, mission: string, message: string): StoreError {
  return err("EXTEND_NEEDS_USER_DECISION", message, { reason, mission })
}

/** Spec B2 2.3 normalisation is the one `normaliseQuote` of decision-sync.ts; the old name stays as an alias (IP-2). */
/** @internal test seam */
export { normaliseQuote as normaliseReopenQuote }

const iso = (ms: number | null | undefined): string | undefined => (ms === null || ms === undefined ? undefined : new Date(Number(ms)).toISOString())

function missionFacts(q: MissionReader, id: string): MissionFacts {
  const m = q.get<MissionFacts>("SELECT id, status, project_dir, approval_decision_id, time_approved, time_closed, target_rev FROM mission WHERE id = ?", [id])
  if (!m) throw err("MISSION_NOT_FOUND", "unknown mission", { mission: id })
  return m
}

function assertExtendArgs(mission: string, a: ExtendArgs): void {
  const bad = (pointer: string, message: string) => err("SCHEMA_INVALID", `extend: ${message}`, { mission, pointer })
  if (!a || typeof a !== "object") throw bad("/extend", "an object {kind, reason, targetRev?, findings?} is required")
  if (!(EXTEND_KINDS as readonly string[]).includes(a.kind)) throw bad("/extend/kind", `kind is one of ${EXTEND_KINDS.join(", ")}`)
  if (typeof a.reason !== "string" || a.reason.trim().length === 0 || a.reason.length > EXTEND_REASON_MAX) throw bad("/extend/reason", `reason is 1-${EXTEND_REASON_MAX} characters`)
  if (a.targetRev !== undefined && (typeof a.targetRev !== "string" || !TARGET_REV_RE.test(a.targetRev))) throw bad("/extend/targetRev", "targetRev is one letter B-Z")
  if (a.findings !== undefined) {
    if (a.kind !== "heal") throw bad("/extend/findings", "findings are named only with kind heal")
    if (!Array.isArray(a.findings) || a.findings.length === 0 || a.findings.length > EXTEND_FINDINGS_MAX || a.findings.some((f) => typeof f !== "string" || f.length === 0)) {
      throw bad("/extend/findings", `findings is a list of 1-${EXTEND_FINDINGS_MAX} finding ids`)
    }
  }
}

/** Steps 1-6 of the person proof (see the file comment). Throws EXTEND_NEEDS_USER_DECISION; writes nothing. */
function personProof(m: Pick<MissionFacts, "id" | "time_closed">, ctx: ReopenContext, opts: MissionWriteOptions | undefined): PersonProof {
  if (opts?.callerParent !== undefined) throw refuse("subagent", m.id, "only the person reopens a closed mission; a subagent cannot")
  if (opts?.attested === true) return { kind: "attested" }
  const meta = ctx.userQuote
  if (typeof ctx.quote !== "string" || ctx.quote.length === 0 || !meta) throw refuse("no-person-proof", m.id, "no verified chat words of the person ask for this reopen")
  if (ctx.quote.length > REOPEN_QUOTE_MAX_CHARS) throw err("SCHEMA_INVALID", `quote is 1-${REOPEN_QUOTE_MAX_CHARS} characters`, { mission: m.id, pointer: "/quote" })
  const quote = normaliseQuote(ctx.quote)
  if (sha256Hex(quote) !== meta.sha256) throw refuse("quote-mismatch", m.id, "the quote is not the verified chat text")
  // SEC R-05: a bare "ok" or "ya" never reopens; code points, so a non-Latin quote is not undercounted.
  if ([...quote].length < REOPEN_QUOTE_MIN_CHARS) throw refuse("quote-too-short", m.id, `a reopen quote needs at least ${REOPEN_QUOTE_MIN_CHARS} characters of the person's words`)
  if (!(Number(meta.time) > Number(m.time_closed))) throw refuse("quote-before-close", m.id, "the quoted message was written before the mission closed")
  return { kind: "chat", quote, messageID: meta.messageID, messageTime: Number(meta.time) }
}

/** SEC R-10: the calling session is linked to the mission, or its file root contains the mission's project folder. */
function sessionLinked(q: MissionReader, m: Pick<MissionFacts, "id" | "project_dir">, ctx: ReopenContext, opts: MissionWriteOptions | undefined): boolean {
  const s = opts?.session
  if (s && q.get("SELECT 1 FROM mission_session WHERE mission_id = ? AND client = ? AND session_ref = ?", [m.id, s.client, s.ref])) return true
  if (typeof ctx.fileRoot !== "string" || ctx.fileRoot.length === 0) return false
  const root = storeProjectDir(ctx.fileRoot)
  if (!root.startsWith("/")) return false
  const scope = projectDirScope(root, ctx.home)
  const dir = m.project_dir
  if (dir === scope.exact) return true
  // Same rule as the list query: a stored dir with '.' or '..' segments never matches by prefix, and a broad root
  // ('/', home, a direct child of home, fewer than 4 segments) has no prefix at all (S186-01).
  if (dir.split("/").some((seg) => seg === "." || seg === "..")) return false
  return scope.prefix !== null && posix.normalize(dir) === dir && dir.startsWith(scope.prefix)
}

function nextUserDecision(q: MissionReader, mission: string): string {
  let max = 0
  for (const r of q.all<{ decision_id: string }>("SELECT decision_id FROM mission_decision WHERE mission_id = ? AND decision_id GLOB 'U[1-9]*'", [mission])) {
    const n = /^U([1-9][0-9]*)$/.exec(r.decision_id)
    if (n) max = Math.max(max, Number(n[1]))
  }
  return `U${max + 1}`
}

function openExtension(q: MissionReader, mission: string): ExtensionDbRow | undefined {
  return q.get<ExtensionDbRow>("SELECT * FROM mission_extension WHERE mission_id = ? AND outcome = 'open'", [mission])
}

/**
 * Reopen a done mission to draft (spec B2 3.2, order inside the caller's tx). Refusals write nothing: every check runs
 * before the first write. Steps: (1) the mission is done; (2) UPDATE to draft, clearing approval and close times;
 * (3) the person's U<n> decision (inserted after the status change: a done mission takes no decision, 0003 trigger);
 * (4) the `mission_extension` row with the prior times; (5) the status event done -> draft (its seq is the RC-1 draft
 * epoch E, so the reopen decision itself is stale for approval); (6) a status snapshot; (7) the calling session link.
 */
export function reopen(k: ExtendKernel, tx: StoreTx, mission: string, args: ExtendArgs, ctx: ReopenContext = {}, opts?: MissionWriteOptions): ReopenResult {
  const actor = k.actorOf(opts)
  if (opts?.callerParent !== undefined) throw refuse("subagent", mission, "only the person reopens a closed mission; a subagent cannot")
  const m = missionFacts(tx, mission)
  if (!(MISSION_EXTEND_FROM as readonly string[]).includes(m.status)) {
    throw err("STATUS_TRANSITION", `mission ${m.status} -> draft is not allowed; only a done mission is reopened`, { from: m.status, to: "draft", allowed: [], via: "extend" })
  }
  assertExtendArgs(mission, args)
  const proof = personProof(m, ctx, opts)
  // SEC R-10, checked before step (7) links the calling session, so an attempt can never link itself. An attested
  // Mission Control call is the person acting in their own UI and is not bound to an agent session (row 56 decision).
  if (proof.kind === "chat" && !sessionLinked(tx, m, ctx, opts)) throw refuse("not-linked", mission, "the calling session is not linked to this mission and its folder does not contain the mission's project folder")
  for (const f of args.findings ?? []) {
    if (!tx.get("SELECT 1 FROM mission_finding WHERE mission_id = ? AND finding_id = ?", [mission, f])) throw err("SCHEMA_INVALID", "extend: findings names an unknown finding", { mission, pointer: "/extend/findings", finding: f })
  }
  // A done mission always carries its approval and close times (0003 CHECK); a store that breaks it is a fault.
  if (m.approval_decision_id === null || m.time_approved === null || m.time_closed === null) throw err("STATUS_TRANSITION", "the done mission has no approval or close time to keep", { from: m.status, to: "draft", allowed: [], via: "extend" })

  const seq = Number(tx.get<{ n: number }>("SELECT coalesce(max(seq), 0) + 1 AS n FROM mission_extension WHERE mission_id = ?", [mission])!.n)
  const targetRev = args.targetRev ?? null
  tx.run("UPDATE mission SET status = 'draft', time_closed = NULL, time_approved = NULL, approval_decision_id = NULL, target_rev = coalesce(?, target_rev), time_updated = ? WHERE id = ?", [targetRev, tx.now, mission])

  const decision = nextUserDecision(tx, mission)
  const words = proof.kind === "chat" ? proof.quote : args.reason
  k.insertDecision(
    tx,
    mission,
    { id: decision, by: "user", date: new Date(tx.now).toISOString().slice(0, 10), text: `Person asked to ${args.kind} the mission: "${words}"`.slice(0, 8000) },
    actor,
    proof.kind === "chat" ? "chat" : "attested",
  )
  tx.run(
    "INSERT INTO mission_extension (mission_id, seq, kind, decision_id, reason, target_rev, chat_message_id, prev_approval_decision_id, prev_time_approved, prev_time_closed, outcome, time_opened, time_closed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'open', ?, NULL)",
    [mission, seq, args.kind, decision, args.reason, targetRev, proof.kind === "chat" ? proof.messageID : null, m.approval_decision_id, m.time_approved, m.time_closed, tx.now],
  )
  k.event(tx, {
    mission,
    verb: "status",
    actor,
    from: "done",
    to: "draft",
    decision,
    detail: { extend: seq, kind: args.kind, reason: args.reason, proof: proof.kind, ...(proof.kind === "chat" ? { message: proof.messageID } : {}), ...(targetRev ? { targetRev } : {}), ...(args.findings ? { findings: args.findings } : {}) },
  })
  const snapshotId = k.writeSnapshot(tx, mission, "status")
  if (opts?.session) k.upsertSession(tx, mission, opts.session, actor)
  const target = tx.get<{ target_rev: string | null }>("SELECT target_rev FROM mission WHERE id = ?", [mission])!.target_rev
  return { id: mission, from: "done", to: "draft", extension: seq, decision, proof: proof.kind, carried: carriedOf(tx, mission), ...(target ? { targetRev: target } : {}), snapshotId }
}

/**
 * Close the mission's open extension (none open = no-op, returns null). `closed`: the caller is closing the mission
 * done from running (row 103 calls it in the same tx, before its UPDATE). `abandoned`: use `abandon` instead, which
 * also restores the prior times.
 */
export function closeExtension(tx: StoreTx, mission: string, outcome: "closed" | "abandoned"): number | null {
  const open = openExtension(tx, mission)
  if (!open) return null
  tx.run("UPDATE mission_extension SET outcome = ?, time_closed = ? WHERE mission_id = ? AND seq = ?", [outcome, tx.now, mission, open.seq])
  return Number(open.seq)
}

/** An extension draft (draft with an open extension) whose rows are all done or dropped: `set_status done` abandons it. */
/** @internal test seam */
export function abandonable(q: MissionReader, mission: string): boolean {
  const m = q.get<{ status: string }>("SELECT status FROM mission WHERE id = ?", [mission])
  if (!m || m.status !== "draft" || !openExtension(q, mission)) return false
  return Number(q.get<{ n: number }>("SELECT count(*) AS n FROM mission_row WHERE mission_id = ? AND status NOT IN ('done','dropped')", [mission])!.n) === 0
}

/**
 * Abandon an extension draft (spec B2 3.1 "Abandon an extension"): back to done with the approval decision, approval
 * time and close time restored from `prev_*`, the extension closed `abandoned`. Any other draft -> STATUS_TRANSITION.
 * `target_rev` set by the reopen is left as it is (row 103 / B10 close guard decide; no prior value is stored).
 */
export function abandon(k: ExtendKernel, tx: StoreTx, mission: string, args: { note?: string } = {}, opts?: MissionWriteOptions): { id: string; from: "draft"; to: "done"; extension: number; snapshotId: string } {
  const actor = k.actorOf(opts)
  const m = missionFacts(tx, mission)
  if (!abandonable(tx, mission)) {
    const open = m.status === "draft" ? tx.all<{ row_id: string }>("SELECT row_id FROM mission_row WHERE mission_id = ? AND status NOT IN ('done','dropped') ORDER BY ord", [mission]).map((r) => r.row_id) : []
    throw err("STATUS_TRANSITION", `mission ${m.status} -> done is not allowed${m.status === "draft" ? " (only an extension draft whose rows are all done or dropped is abandoned)" : ""}`, { from: m.status, to: "done", allowed: m.status === "draft" ? ["approved", "cancelled"] : [], ...(open.length > 0 ? { rows: open } : {}) })
  }
  const ext = openExtension(tx, mission)!
  tx.run("UPDATE mission SET status = 'done', approval_decision_id = ?, time_approved = ?, time_closed = ?, time_updated = ? WHERE id = ?", [ext.prev_approval_decision_id, ext.prev_time_approved, ext.prev_time_closed, tx.now, mission])
  closeExtension(tx, mission, "abandoned")
  k.event(tx, { mission, verb: "status", actor, from: "draft", to: "done", detail: { extend: Number(ext.seq), outcome: "abandoned", ...(args.note ? { note: args.note } : {}) } })
  k.closeLeftovers(tx, mission, actor)
  const snapshotId = k.writeSnapshot(tx, mission, "status")
  if (opts?.session) k.upsertSession(tx, mission, opts.session, actor)
  return { id: mission, from: "draft", to: "done", extension: Number(ext.seq), snapshotId }
}

/** Every extension of the mission, oldest first (the `prev_*` restore columns stay host-only). */
export function extensionsOf(q: MissionReader, mission: string): MissionExtensionRecord[] {
  return q.all<ExtensionDbRow>("SELECT * FROM mission_extension WHERE mission_id = ? ORDER BY seq", [mission]).map((e) => ({
    seq: Number(e.seq),
    kind: e.kind,
    decision: e.decision_id,
    reason: e.reason,
    ...(e.target_rev ? { targetRev: e.target_rev } : {}),
    ...(e.chat_message_id ? { message: e.chat_message_id } : {}),
    outcome: e.outcome,
    openedAt: iso(e.time_opened)!,
    ...(e.time_closed !== null ? { closedAt: iso(e.time_closed)! } : {}),
  }))
}

/** What a reopen carries: open or deferred findings and open B4 items (same mission, so nothing is copied). */
export function carriedOf(q: MissionReader, mission: string): Carried {
  const findings = q
    .all<{ finding_id: string; severity: FindingSeverity; title: string; status: "open" | "deferred" }>("SELECT finding_id, severity, title, status FROM mission_finding WHERE mission_id = ? AND status IN ('open','deferred') ORDER BY time_created, finding_id", [mission])
    .map((f) => ({ id: f.finding_id, severity: f.severity, title: f.title, status: f.status }))
  const openItems = q
    .all<{ item_id: string; text: string; owner_party: OpenItemOwner }>("SELECT item_id, text, owner_party FROM mission_open_item WHERE mission_id = ? AND status = 'open' ORDER BY time_created, item_id", [mission])
    .map((i) => ({ id: i.item_id, text: i.text, owner: i.owner_party }))
  return { findings, openItems }
}
