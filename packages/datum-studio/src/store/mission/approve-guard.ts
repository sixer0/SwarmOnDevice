/**
 * Swarm 1.3.7 row 54: the approval guard (B1; SEC R-01, R-02; reconciliation RC-1) and the claims-person check
 * (spec B1 3.3). Pure functions over a `MissionReader`: no writes, no store wiring. Row 92 wires them into
 * `MissionStore.approve`, `recordDecision` and `create`; row 105 writes the `provenance = 'chat'` rule P reads.
 *
 * Wiring contract (row 92), inside `approve`:
 *   1. status check (STATUS_TRANSITION)
 *   2. `approvalPreRefusal(q, mission, opts)`        R0 APPROVE_BY_SUBAGENT, R1 APPROVAL_REQUEST_OPEN
 *   3. MISSION_EMPTY, DECISION_REQUIRED, DECISION_UNKNOWN, AUTONOMOUS_MODE_OFF, APPROVAL_NEEDS_USER_DECISION (1.3.6)
 *   4. `approvalRefusal(q, mission, decision, opts)` S, P, R2, R2b, H (1.3.9), R4, R5, R3
 *   5. the UPDATE, event and snapshot
 * and `assertNoPersonClaim(q, mission, d)` before `insertDecision` in `recordDecision` and in the decisions loop of
 * `create` (never in the private sink: `answerDecision`'s default text names its own, still open, request).
 *
 * Security stance (SEC F-0): every `_meta` value the host passes in `opts` may be forged by a same-user process. The
 * guard therefore uses `opts` only to refuse more (`callerParent` set => R0); `opts.attested` and `opts.autonomousMode`
 * never lift a rule here. Every fact it judges (who recorded the decision, its provenance, when it was recorded, which
 * requests exist and in what order) is read from the store, ordered by `mission_event.seq`, never by time.
 *
 * Definitions (RC-1):
 * - Draft epoch start `E` = the newest `mission_event.seq` of this mission with verb `status` and `to_status = 'draft'`
 *   (written by every B3 reopen). No such event (never reopened) = no `E`: every request counts and rule S is off.
 * - Approval request = a request of this mission with `topic IS NULL`, a context that is not a carrier
 *   (`APPROVAL_EXCLUDED_MARKS`, or the bare mark the host treats as a malformed carrier), and a request event with
 *   `seq > E`. A request without a request event (not written by the store since C57) counts while there is no `E`
 *   and also after one: counting it only makes R1/R3/R4 refuse more and keeps R2 strict.
 * - Approve option = an option id matching `APPROVE_OPTION_RE`.
 *
 * Order note: RC-1's table lists R3 before R4/R5, while its fixture check and spec B1 12.1 step 10b expect a controller
 * self-approval after the person was asked to get `person-asked`. R4 and R5 apply only to `by: controller` and R3 refuses
 * the same calls either way, so the guard checks R4, R5 before R3: the refused set is identical, and a controller gets
 * the reason that names the fix (only the person's answer approves).
 */
import { StoreError } from "../errors.ts"
import { nativeProjectDir, readBackfillRecordLoose } from "../project-file-read.ts"
import type { MissionReader } from "./mission-store.ts"
import { APPROVAL_EXCLUDED_MARKS, APPROVE_OPTION_RE } from "./plan-rules.ts"
import type { MissionDecision, MissionWriteOptions } from "./types.ts"

// Single source: plan-rules.ts (row 29 pins them to DOC_REV_ISSUE_MARK / LABELS_CHECK_MARK). Re-exported, not redefined.
export { APPROVAL_EXCLUDED_MARKS, APPROVE_OPTION_RE }

/**
 * 1.3.9 row 130 (RC-B, register F6 / 4.2): the host card. The approval request Swarm opens after the person's yes
 * (row 131 `MissionStore.openBackfillApproval`) carries this context text exactly, and its request event carries
 * `BACKFILL_HOST_MARK` in `detail` (merged beside `request` and `blockingRows`). Only store code writes event details,
 * so the mark is the proof; the context prefix is the second check (a card is a host card only when both hold).
 * Row 70 refuses a caller context that starts with this text (SCHEMA_INVALID, reason `reserved`).
 * The text starts with no `APPROVAL_EXCLUDED_MARKS` entry, so the host card is an approval request (121 code points).
 * Production readers: rows 70 and 131 (mission-store.ts), which import it from here.
 */
export const BACKFILL_APPROVAL_CONTEXT = "Dibuka oleh Swarm setelah jawaban ya untuk migrasi data (backfill); hanya jawaban Anda di kartu ini yang menyetujui misi."
/** The event detail of the host card's request event (production writer: row 131, mission-store.ts). */
export const BACKFILL_HOST_MARK = { action: "request", host: "backfill" } as const
/**
 * 1.3.9 row 109g (07 ISSUE 6): the APPROVAL_NEEDS_USER_DECISION message for a controller approval of a backfill
 * mission. One text for the approve guard (rule `backfill` below) and the store's own backfill refusals (row 70).
 */
export const BACKFILL_NEEDS_USER_TEXT = "the data migration (backfill) mission is approved only by the person on the mission card"

/**
 * Spec B1 3.3: a request id named in a decision text. The store's request id is `^D-[0-9]{1,5}$` (validate.ts
 * REQUEST_ID), so the pattern takes the same digits (spec text had `[1-9][0-9]{0,4}`, which would miss `D-07`).
 * Not global: callers build their own global copy, so no `lastIndex` state is shared.
 */
const CLAIM_REQUEST_RE = /\bD-[0-9]{1,5}\b/

/** RC-1 `reason` values this guard adds to APPROVAL_NEEDS_USER_DECISION. */
type ApprovalNeedsUserReason = "person-asked" | "unattested" | "extension" | "stale-decision" | "backfill"
/** RC-1 R2b `reason` on APPROVAL_ANSWER_NOT_APPROVE. */
const NOT_AN_APPROVAL_REQUEST = "not-an-approval-request"
/** 1.3.9 RC-C (2) / C-12 `reason` on APPROVAL_ANSWER_NOT_APPROVE (store/errors.ts detail union, row 58). */
const NOT_HOST_CARD = "not-host-card"

/** One request of the mission, with the event seqs the epoch rule needs. */
interface ApprovalRequestFact {
  request: string
  status: string
  option: string | null
  answerDecision: string | null
  /** seq of the request event; null when the store holds none */
  openSeq: number | null
  /** seq of the answer event; null for an open or withdrawn request, or when the store holds none */
  answerSeq: number | null
  timeClosed: number | null
  /** RC-1: topic NULL, not a carrier, opened in the current draft epoch */
  approval: boolean
  /** 1.3.9 RC-B: an approval request whose request event carries BACKFILL_HOST_MARK and whose context is the host text */
  host: boolean
}

interface RequestDbRow {
  request_id: string
  context: string | null
  topic: string | null
  status: string
  answer_option: string | null
  answer_decision_id: string | null
  time_closed: number | null
  open_seq: number | null
  answer_seq: number | null
  host_marked: number | null
}

interface DecisionDbRow {
  by: string
  autonomous: number | null
  provenance: string | null
  seq: number | null
}

const err = (code: ConstructorParameters<typeof StoreError>[0], message: string, details: Record<string, unknown>): StoreError => new StoreError(code, message, details)
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))

/** True when a request context makes it a possible approval request (not a `doc_rev_issue` / `labels_verified` carrier). */
export function isApprovalRequestContext(context: string | null | undefined): boolean {
  if (typeof context !== "string") return true
  for (const mark of APPROVAL_EXCLUDED_MARKS) {
    if (context.startsWith(mark) || context === mark.trimEnd()) return false
  }
  return true
}

/**
 * 1.3.9 (MC B5): exported for the store's refusal paths (row 70); a pure read that only refuses more.
 * 1.3.8 row 80b (RC-12; MIG 5.2, 12.1): true when the backfill record of the mission's own project folder names this
 * mission in a `yes`, as the current answer or in its history (a later `no` does not lift it). The record is read from
 * the folder stored on the mission, never from a caller value, so a record of another folder never matches. The check
 * only refuses more, so it reads just `answer`, `mission` and `history[]` (row 80's full shape check would only make it
 * refuse less); an absent, unreadable or non-JSON record, or a mission without a folder, names nothing.
 * Production reader: row 70, mission-store.ts.
 */
export function isBackfillMission(q: MissionReader, mission: string): boolean {
  const dir = q.get<{ project_dir: string | null }>("SELECT project_dir FROM mission WHERE id = ?", [mission])?.project_dir
  if (typeof dir !== "string" || dir === "") return false
  // Row 109g (07 ISSUE 5): the one loose backfill.json reader of the leaf module (no-link read, capped; a link, a
  // non-file, an oversize or non-JSON file is null and names nothing).
  const raw = readBackfillRecordLoose(nativeProjectDir(dir))
  const names = (e: unknown): boolean => e !== null && typeof e === "object" && (e as Record<string, unknown>).answer === "yes" && (e as Record<string, unknown>).mission === mission
  if (names(raw)) return true
  const history = raw !== null && typeof raw === "object" ? (raw as Record<string, unknown>).history : undefined
  return Array.isArray(history) && history.some(names)
}

/** RC-1 `E`: seq of the newest `status` event to draft of this mission, or null when it was never reopened. */
/** @internal test seam */
export function draftEpoch(q: MissionReader, mission: string): number | null {
  return num(q.get<{ e: number | null }>("SELECT max(seq) AS e FROM mission_event WHERE mission_id = ? AND verb = 'status' AND to_status = 'draft'", [mission])?.e)
}

/**
 * Every request of the mission with its request/answer event seqs and whether it is an approval request under `E`.
 * Event `detail` is store-written JSON; `json_valid` keeps a damaged row from aborting the read.
 */
function approvalRequestFacts(q: MissionReader, mission: string, epoch: number | null = draftEpoch(q, mission)): ApprovalRequestFact[] {
  const rows = q.all<RequestDbRow>(
    `SELECT r.request_id, r.context, r.topic, r.status, r.answer_option, r.answer_decision_id, r.time_closed,
       (SELECT min(e.seq) FROM mission_event e WHERE e.mission_id = r.mission_id AND e.verb = 'decision' AND e.decision_id IS NULL
          AND CASE WHEN json_valid(e.detail) THEN json_extract(e.detail, '$.action') = 'request' AND json_extract(e.detail, '$.request') = r.request_id ELSE 0 END) AS open_seq,
       (SELECT max(e.seq) FROM mission_event e WHERE e.mission_id = r.mission_id AND e.verb = 'decision'
          AND CASE WHEN json_valid(e.detail) THEN json_extract(e.detail, '$.action') = 'answer' AND json_extract(e.detail, '$.request') = r.request_id ELSE 0 END) AS answer_seq,
       EXISTS (SELECT 1 FROM mission_event e WHERE e.mission_id = r.mission_id AND e.verb = 'decision' AND e.decision_id IS NULL
          AND CASE WHEN json_valid(e.detail) THEN json_extract(e.detail, '$.action') = ? AND json_extract(e.detail, '$.host') = ? AND json_extract(e.detail, '$.request') = r.request_id ELSE 0 END) AS host_marked
     FROM mission_decision_request r WHERE r.mission_id = ?`,
    [BACKFILL_HOST_MARK.action, BACKFILL_HOST_MARK.host, mission],
  )
  const facts = rows.map((r): ApprovalRequestFact => {
    const openSeq = num(r.open_seq)
    const inEpoch = epoch === null || openSeq === null || openSeq > epoch
    const approval = (r.topic === null || r.topic === undefined) && isApprovalRequestContext(r.context) && inEpoch
    return {
      request: r.request_id,
      status: r.status,
      option: r.answer_option,
      answerDecision: r.answer_decision_id,
      openSeq,
      answerSeq: num(r.answer_seq),
      timeClosed: num(r.time_closed),
      approval,
      host: approval && Number(r.host_marked) === 1 && typeof r.context === "string" && r.context.startsWith(BACKFILL_APPROVAL_CONTEXT),
    }
  })
  return facts.sort((a, b) => (a.openSeq ?? Number.MAX_SAFE_INTEGER) - (b.openSeq ?? Number.MAX_SAFE_INTEGER) || a.request.localeCompare(b.request))
}

/**
 * 1.3.9 (MC B4/B5, register `openApprovalRequestIds`): the open approval requests of the current draft period, oldest
 * first; the same facts R1 judges. The store puts them in `details.requests` of the backfill refusals.
 * Production reader: row 70, mission-store.ts.
 */
export function openApprovalRequestIds(q: MissionReader, mission: string): string[] {
  return approvalRequestFacts(q, mission).filter((r) => r.approval && r.status === "open").map((r) => r.request)
}

/**
 * 1.3.9 RC-C / C-05 step 3: the latest host card of the current draft period (by request event seq), or null. Row 131
 * reads it for the repeat-yes outcome (`open` while open, `answered` once answered or withdrawn); H below for approve.
 * Production reader: row 131, mission-store.ts.
 */
export function latestBackfillHostCard(q: MissionReader, mission: string): Pick<ApprovalRequestFact, "request" | "status" | "option" | "answerDecision"> | null {
  const host = approvalRequestFacts(q, mission).filter((r) => r.host).at(-1)
  return host ? { request: host.request, status: host.status, option: host.option, answerDecision: host.answerDecision } : null
}

/**
 * 1.3.9 row 109g (07 ISSUE 3): the one "is this the host card" rule, for callers outside this module (decision-sync.ts
 * `refuseHostCardUnlessPerson`, RC-F). It is the `host` fact rule H and `latestBackfillHostCard` judge: topic NULL, not a
 * carrier, opened in the current draft period, the store-written BACKFILL_HOST_MARK on its request event, and a context
 * that starts with BACKFILL_APPROVAL_CONTEXT. The prefix test on `req.context` (the stored context the caller read) only
 * skips the query for a request that cannot be the host card. Production reader: decision-sync.ts.
 */
export function isHostCardRequest(q: MissionReader, mission: string, req: { id: string; context?: string | null }): boolean {
  if (typeof req.context !== "string" || !req.context.startsWith(BACKFILL_APPROVAL_CONTEXT)) return false
  return approvalRequestFacts(q, mission).some((r) => r.request === req.id && r.host)
}

/**
 * R0 and R1, run straight after the status check and before the decision lookup (spec B1 3.2: a subagent gets R0, and an
 * approve while the person has not answered gets R1, not DECISION_UNKNOWN). Trusted code (`opts` undefined) skips R0 only.
 */
export function approvalPreRefusal(q: MissionReader, mission: string, opts?: MissionWriteOptions): StoreError | null {
  // R0: any callerParent value refuses; the host sets it only for a Swarm child session (forged values refuse more).
  if (opts?.callerParent != null) return err("APPROVE_BY_SUBAGENT", "a subagent never approves a mission", { mission })
  // R1: an approval request of the current draft epoch is still open.
  const open = openApprovalRequestIds(q, mission)
  if (open.length > 0) return err("APPROVAL_REQUEST_OPEN", "the person has not answered the approval request yet", { mission, requests: open })
  return null
}

/**
 * S, P, R2, R2b, R4, R5, R3 for `decision`, run after the 1.3.6 checks. Reads the decision from the store (who, provenance,
 * event seq) instead of trusting a caller copy. An unknown decision gives DECISION_UNKNOWN, as approve does.
 */
export function approvalRefusal(q: MissionReader, mission: string, decision: string, opts?: MissionWriteOptions): StoreError | null {
  void opts // judged only in approvalPreRefusal; never used here to lift a rule (SEC F-0)
  const d = q.get<DecisionDbRow>(
    `SELECT d.by, d.autonomous, d.provenance,
       (SELECT min(e.seq) FROM mission_event e WHERE e.mission_id = d.mission_id AND e.verb = 'decision' AND e.decision_id = d.decision_id) AS seq
     FROM mission_decision d WHERE d.mission_id = ? AND d.decision_id = ?`,
    [mission, decision],
  )
  if (!d) return err("DECISION_UNKNOWN", "decision is not recorded in this mission", { mission, decision })
  const epoch = draftEpoch(q, mission)
  const facts = approvalRequestFacts(q, mission, epoch)
  const needsUser = (reason: ApprovalNeedsUserReason, message: string, extra: Record<string, unknown> = {}) =>
    err("APPROVAL_NEEDS_USER_DECISION", message, { mission, decision, by: d.by, reason, ...extra })

  // S: after a reopen only a decision recorded in the new draft period counts (event seq, not time). A decision without
  // its event cannot be placed after E, so it is stale too.
  const seq = num(d.seq)
  if (epoch !== null && (seq === null || seq <= epoch)) return needsUser("stale-decision", "the decision was recorded before the mission was reopened; the person approves the new plan")

  // P (SEC R-01): a by: user decision stored from chat words is unattested and never approves.
  if (d.by === "user" && d.provenance === "chat") return needsUser("unattested", "a decision recorded from chat is not attested; only the person's answer in Mission Control approves")

  // R2 / R2b: the request(s) this decision answers.
  const answered = facts.filter((r) => r.answerDecision === decision)
  for (const r of answered) {
    if (r.approval && !APPROVE_OPTION_RE.test(r.option ?? "")) {
      return err("APPROVAL_ANSWER_NOT_APPROVE", "the person's answer to the approval request is not approve", { mission, decision, request: r.request, option: r.option })
    }
  }
  for (const r of answered) {
    if (!r.approval) {
      return err("APPROVAL_ANSWER_NOT_APPROVE", "the decision answers a request that is not a mission approval request", { mission, decision, request: r.request, option: r.option, reason: NOT_AN_APPROVAL_REQUEST })
    }
  }

  // H (1.3.9 RC-C (2), reconciliation C-12): once Swarm's host card exists in this draft period, only the answer
  // decision of the latest host card approves; any other decision (an agent-worded card's answer, a controller
  // decision, an earlier host card's answer) is refused. `facts` is ordered by request event seq, so the last host fact
  // is the latest card. The trigger is the store-written mark alone, not the record file: a rewritten backfill.json
  // cannot lift it (only refuses more). No host card (the `not-opened` fallback): the 1.3.8 rules below apply.
  const host = facts.filter((r) => r.host).at(-1)
  if (host && host.answerDecision !== decision) {
    return err("APPROVAL_ANSWER_NOT_APPROVE", "only the person's answer on the approval card Swarm opened approves this data migration (backfill) mission", {
      mission,
      decision,
      request: host.request,
      option: host.option,
      reason: NOT_HOST_CARD,
    })
  }

  const approvals = facts.filter((r) => r.approval)
  if (d.by === "controller") {
    // 1.3.8 row 80b (RC-12, U28 Q4): the backfill mission is approved by the person on the card only, also in
    // autonomous mode. Checked first so the reason names the cause even after the person was asked. 1.3.9 (MC B5):
    // `requests` names the open approval requests of the draft period (empty here, because R1 refuses first).
    if (isBackfillMission(q, mission)) return needsUser("backfill", BACKFILL_NEEDS_USER_TEXT, { requests: approvals.filter((r) => r.status === "open").map((r) => r.request) })
    // R4: the person was asked in this draft period; self-approval is closed.
    if (approvals.length > 0) return needsUser("person-asked", "the person was already asked; only their answer approves", { requests: approvals.map((r) => r.request) })
    // R5: an extension draft (open mission_extension) needs the person's approval.
    const ext = q.get<{ seq: number }>("SELECT seq FROM mission_extension WHERE mission_id = ? AND outcome = 'open'", [mission])
    if (ext) return needsUser("extension", "an extended mission is approved only by the person", { extension: num(ext.seq) })
  }

  // R3: the person's latest word (the most recently answered approval request, by answer event seq) must be approve.
  const latest = approvals
    .filter((r) => r.status === "answered")
    .sort((a, b) => (a.answerSeq ?? -1) - (b.answerSeq ?? -1) || (a.timeClosed ?? -1) - (b.timeClosed ?? -1) || a.request.localeCompare(b.request))
    .at(-1)
  if (latest && !APPROVE_OPTION_RE.test(latest.option ?? "") && latest.answerDecision !== decision) {
    return err("APPROVAL_ANSWER_NOT_APPROVE", "the person's latest answer is not approve", { mission, decision, request: latest.request, option: latest.option, latest: true })
  }
  return null
}

/**
 * Spec B1 3.3: a controller decision whose text names an open request of this mission (`D-<n>`) reports a person's answer
 * that does not exist yet: DECISION_CLAIMS_PERSON. A free-text claim without a request id is not judged (SEC 3.1: the
 * heuristic is narrow by design; R4 is the control).
 * @internal test seam
 */
export function personClaimRefusal(q: MissionReader, mission: string, d: Pick<MissionDecision, "id" | "by" | "text">): StoreError | null {
  if (d?.by !== "controller" || typeof d.text !== "string") return null
  const named = [...new Set([...d.text.matchAll(new RegExp(CLAIM_REQUEST_RE.source, "g"))].map((m) => m[0]))]
  if (named.length === 0) return null
  const open = new Set(q.all<{ request_id: string }>("SELECT request_id FROM mission_decision_request WHERE mission_id = ? AND status = 'open'", [mission]).map((r) => r.request_id))
  const requests = named.filter((id) => open.has(id))
  if (requests.length === 0) return null
  return err("DECISION_CLAIMS_PERSON", "a controller decision cannot report a person's answer to an open request", { decision: d.id, requests })
}

/** Throwing form of `personClaimRefusal` for `recordDecision` and `create` (row 92). */
export function assertNoPersonClaim(q: MissionReader, mission: string, d: Pick<MissionDecision, "id" | "by" | "text">): void {
  const e = personClaimRefusal(q, mission, d)
  if (e) throw e
}
