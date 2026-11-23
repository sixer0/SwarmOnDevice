/**
 * 1.3.7 row 107 (B8 tool surface; spec B2 2.3, 2.4, 4.3; SEC R-01, R-04..R-07, R-13): the two C57 decision tools,
 * split out of mission-tools.ts (REC A-4). `missionTools` spreads `decisionTools(ctx)` at the slots the two tools held,
 * so the list order (MISSION_TOOL_NAMES) and `studio_mission_place` last are unchanged.
 *
 * - studio_mission_request_decision: the 1.3.6 checks (placement groups, label check, issue-letter request) in the same
 *   order, then the store's `requestDecision` (row 105: `supersedes` withdraws the named open requests in the same
 *   write; a plain request overlapping an open one is DECISION_REQUEST_OVERLAP). An issue-letter request sent with its
 *   context line raises the mission's target letter in the same write (row 93 `setTargetForRequest`). The B10 shorthand
 *   `request: {docRevIssue: {letter, document?}}` is built by Studio (`fileDocRevAsk`): no agent text enters it.
 * - studio_mission_answer_decision: the card / controller answer as in 1.3.6 (the call's `via` reaches the issue-letter
 *   guard), a withdraw with an optional one-line reason, and the person's chat answer linked by the root agent:
 *   `{by: user, via: chat, quote}`. The quote is proven by the host meta `studio/userQuote` (tool-table, agent swarm
 *   only, per call) before any write (`verifyChatQuote`: subagent, quote-not-verified, quote-mismatch); the message id
 *   and time come from that meta, never from arguments. The store then refuses person-only requests, approvals in a
 *   draft, approve answers on gate/release/publish blockers, words older than the request, an ambiguous short quote
 *   and a reused quote, and stores the answer as an unattested `U<n>` with provenance chat (R-01): it never approves,
 *   never changes an issue letter (DOC_REV_PERSON_ONLY) and never answers a label check.
 */
import type { NodeFs } from "../../../vendor/scripts/studio/mcp/safety"
import type { MissionStore, StoreTx } from "../../store/index.ts"
import { verifyChatQuote } from "../../store/mission/decision-sync.ts"
import type { MissionDoc, MissionWriteOptions, NewDecisionRequest } from "../../store/mission/types.ts"
import type { HostToolExtension, HostToolSession } from "../tool-table.ts"
import { docRevAskText, docRevIssueText, fileDocRevAsk, setTargetForRequest, checkDocRevIssueRequest, withDocRevIssue, type DocRevAsk } from "./doc-rev-issue.ts"
import { checkLabelsRequest, labelsCheckText, withLabelsCheck } from "./labels-check.ts"
import type { MissionHostStore, MissionToolOptions } from "./mission-tools.ts"
import type { MISSION_TOOL_NAMES } from "./schemas.ts"
import { MissionToolError } from "./tool-result.ts"

type Args = Record<string, unknown>
type Run = (a: Args, s: HostToolSession) => Promise<{ text: string; data: Record<string, unknown> }>
type Issue = { pointer: string; keyword: string; message: string }

/** What missionTools hands over (its closures over the store, the write queue and the session rules). */
export interface DecisionToolsContext {
  store: MissionHostStore
  M: MissionStore
  opts: MissionToolOptions
  nfs: NodeFs
  now: () => number
  tool: (name: (typeof MISSION_TOOL_NAMES)[number], title: string, description: string, readOnly: boolean, run: Run) => HostToolExtension
  write: <T>(dry: boolean, fn: (tx: StoreTx) => T) => Promise<T>
  dry: (a: Args) => boolean
  dryNote: (a: Args) => string
  refuseUnattested: (name: string, s: HostToolSession, mission: string, request?: string, message?: string) => void
  requireMission: (id: string) => { mission: MissionDoc }
  writeOptions: (a: Args, s: HostToolSession) => MissionWriteOptions
  /** 1.2.8 row 45 (01d §4): issues of a project-placement request against the mission's folder. */
  placementIssues: (request: NewDecisionRequest, projectDir: string) => Issue[]
}

const REQUEST_TOOL = "studio_mission_request_decision"
const ANSWER_TOOL = "studio_mission_answer_decision"
const ANSWER_FIELDS = ["option", "by", "decisionId", "date", "text"] as const

const str = (a: Args, k: string) => (typeof a[k] === "string" ? (a[k] as string) : undefined)
const schemaInvalid = (tool: string, message: string, details: Record<string, unknown>): never => {
  throw new MissionToolError("SCHEMA_INVALID", message, { def: `${tool} input`, ...details })
}

export function decisionTools(ctx: DecisionToolsContext): [HostToolExtension, HostToolExtension] {
  return [
    ctx.tool(
      REQUEST_TOOL,
      "Request a decision",
      "C57 (a): open a decision request {id D-<n>, question, context? (one line), options 2-8 {id, label, consequence}, recommended?, blockingRows?, supersedes?}. Blocking rows cannot go running while it is open (DECISION_PENDING). A request that blocks a row an open request blocks must name it in supersedes (withdrawn in the same call), else DECISION_REQUEST_OVERLAP. Issue letter: send request {docRevIssue: {letter, document?}} alone.",
      false,
      async (a, s) => {
        const mission = a.mission as string
        const req = a.request as Args
        if (req.docRevIssue !== undefined) return askDocRev(ctx, a, s, mission, req)
        const issues = ctx.placementIssues(req as unknown as NewDecisionRequest, ctx.requireMission(mission).mission.project.dir)
        if (issues.length > 0) throw new MissionToolError("SCHEMA_INVALID", "the placement groups do not match the mission's folder", { def: `${REQUEST_TOOL} input`, issues })
        // 1.3.3 row 62 (ST-9, U20): a label-check request the person could not answer is refused here (labels-check.ts).
        const labels = await checkLabelsRequest({ store: ctx.store }, mission, req as never)
        if (labels.issues.length > 0) throw new MissionToolError("SCHEMA_INVALID", "the label-check request cannot be answered as sent", { def: `${REQUEST_TOOL} input`, issues: labels.issues })
        // 1.3.5 row RV-4 (spec 04 §1.6.3, U17): an issue-letter request is checked here (doc-rev-issue.ts).
        await checkDocRevIssueRequest({ store: ctx.store }, mission, req as never)
        const r = await ctx.write(ctx.dry(a), (tx) => {
          const request = ctx.M.requestDecision(tx, mission, req as never, ctx.writeOptions(a, s))
          // Row 93 (SB2 4.4, R-13): an issue-letter request sent with its context line raises the target in this write.
          return { request, targetRev: setTargetForRequest(tx, mission, req) }
        })
        const superseded = Array.isArray(req.supersedes) ? (req.supersedes as string[]) : []
        const withdrew = superseded.length > 0 ? `; withdrew ${superseded.join(", ")} (superseded)` : ""
        const target = r.targetRev !== undefined ? `; target Rev ${r.targetRev}` : ""
        return {
          text: `decision request ${r.request.id} open: ${r.request.question} (blocks ${(r.request.blockingRows ?? []).join(", ") || "-"})${withdrew}${target}${ctx.dryNote(a)}${labels.note}`,
          data: { request: r.request, ...(superseded.length > 0 ? { superseded } : {}), ...(r.targetRev !== undefined ? { targetRev: r.targetRev } : {}), dryRun: ctx.dry(a) },
        }
      },
    ),
    ctx.tool(
      ANSWER_TOOL,
      "Answer a decision request",
      "C57 (a): answer an open request once {request, option, by user|controller, decisionId U<n>|C<n>, date?, text?}: records the decision and releases the blocking rows. A person's chat answer: by user, via chat, quote (their exact words), no decisionId; stored unattested, it never approves. withdraw: true (reason?) withdraws it instead.",
      false,
      async (a, s) => {
        const mission = a.mission as string
        const request = a.request as string
        if (a.withdraw === true) return withdraw(ctx, a, s, mission, request)
        if (a.reason !== undefined) schemaInvalid(ANSWER_TOOL, "reason goes with withdraw: true only", { fields: ["reason"] })
        if (a.via === "chat") return answerFromChat(ctx, a, s, mission, request)
        if (a.quote !== undefined) schemaInvalid(ANSWER_TOOL, "quote goes with via: chat only (a person's chat answer)", { fields: ["quote"] })
        const missing = ["option", "by", "decisionId"].filter((k) => a[k] === undefined)
        if (missing.length > 0) schemaInvalid(ANSWER_TOOL, "an answer needs option, by and decisionId", { missing })
        // 1.2.9 row 50 (AC-C01 case a): an unattested by: user answer is refused (1.2.8 recorded it with the N8-462 label).
        if (a.by === "user") ctx.refuseUnattested(ANSWER_TOOL, s, mission, request)
        // 1.2.8 row 45b (SR8-05, N8-461): provenance from the session, never from the arguments.
        const answer = { ...pick(a, ANSWER_FIELDS), via: s.agentId, attested: s.attested === true } as never
        // 1.3.3 row 62 (ST-9, U20): a label check is answered by the person only; the user's approval raises labels_verified.
        // 1.3.5 row RV-4 (U17): an issue-letter request is answered by the person only; the approval writes the next letter.
        // 1.3.7 row 107 (row 93 request): the call's `via` reaches the issue-letter guard (a chat answer never changes it).
        const call = { mission, request, by: a.by, via: a.via, session: s, dryRun: ctx.dry(a) }
        const o = ctx.writeOptions(a, s)
        const r = await withDocRevIssue({ store: ctx.store, log: ctx.opts.log }, call, () =>
          withLabelsCheck({ store: ctx.store, log: ctx.opts.log, now: ctx.now }, call, () => ctx.write(ctx.dry(a), (tx) => ctx.M.answerDecision(tx, mission, request, answer, o))),
        )
        return { text: `decision request ${request} answered ${String(a.option)} -> ${r.decision.id}; released ${r.released.join(", ") || "-"}${ctx.dryNote(a)}${labelsCheckText(r.labelsCheck)}${docRevIssueText(r.docRevIssue)}`, data: { ...r, dryRun: ctx.dry(a) } }
      },
    ),
  ]
}

/** B10 shorthand (spec B2 4.3; row 93 `fileDocRevAsk`): Studio files or reuses the request and raises the target in one write. */
async function askDocRev(ctx: DecisionToolsContext, a: Args, s: HostToolSession, mission: string, req: Args) {
  const extra = Object.keys(req).filter((k) => k !== "docRevIssue")
  if (extra.length > 0)
    schemaInvalid(REQUEST_TOOL, "request.docRevIssue is sent alone: Studio builds the issue-letter request (no agent text enters it)", {
      issues: extra.map((k) => ({ pointer: `/request/${k}`, keyword: "docRevIssue", message: "not allowed beside docRevIssue" })),
    })
  ctx.requireMission(mission)
  const r = await ctx.write(ctx.dry(a), (tx) => fileDocRevAsk(tx, ctx.M, mission, req.docRevIssue as DocRevAsk, ctx.writeOptions(a, s)))
  return { text: `${docRevAskText(r)}${ctx.dryNote(a)}`, data: { docRevIssue: r, ...(r.request ? { request: r.request } : {}), dryRun: ctx.dry(a) } }
}

/** Withdraw (spec B2 2.2 rule 2): no answer fields; an optional one-line reason goes into the event. */
async function withdraw(ctx: DecisionToolsContext, a: Args, s: HostToolSession, mission: string, request: string) {
  const extra = [...ANSWER_FIELDS, "via", "quote"].filter((k) => a[k] !== undefined)
  if (extra.length > 0) schemaInvalid(ANSWER_TOOL, "withdraw takes no answer fields", { fields: extra })
  const reason = str(a, "reason")
  const o = ctx.writeOptions(a, s)
  const r = await ctx.write(ctx.dry(a), (tx) => ctx.M.withdrawDecision(tx, mission, request, o, reason))
  return { text: `decision request ${r.id} withdrawn${reason !== undefined ? `: ${reason}` : ""}${ctx.dryNote(a)}`, data: { request: r, released: [], dryRun: ctx.dry(a) } }
}

/**
 * The person's chat answer linked by the root agent (spec B2 2.3, DS tool side). Checked before any write, in the spec
 * order: shape, then the host proof (subagent, quote-not-verified, quote-mismatch), then the issue-letter and label
 * guards, then the store rules. Nothing here attests: the session's `attested` is not consulted and not recorded.
 */
async function answerFromChat(ctx: DecisionToolsContext, a: Args, s: HostToolSession, mission: string, request: string) {
  const bad = [...(a.decisionId !== undefined ? ["decisionId"] : []), ...(a.text !== undefined ? ["text"] : []), ...(a.by !== "user" ? ["by"] : [])]
  if (bad.length > 0) schemaInvalid(ANSWER_TOOL, "a chat answer is by: user with the person's quote; Studio numbers the decision and writes its text", { fields: bad })
  const missing = ["option", "quote"].filter((k) => a[k] === undefined)
  if (missing.length > 0) schemaInvalid(ANSWER_TOOL, "a chat answer needs option and quote", { missing })
  const quote = a.quote as string
  const proof = provenQuote(ctx, s, mission, request, quote)
  const call = { mission, request, by: "user", via: "chat", session: s, dryRun: ctx.dry(a) }
  const o = ctx.writeOptions(a, s)
  const chat = { option: a.option as string, quote, messageID: proof.messageID, messageTime: proof.messageTime, ...(str(a, "date") ? { date: str(a, "date") } : {}) }
  const r = await withDocRevIssue({ store: ctx.store, log: ctx.opts.log }, call, () =>
    withLabelsCheck({ store: ctx.store, log: ctx.opts.log, now: ctx.now }, call, () => ctx.write(ctx.dry(a), (tx) => ctx.M.answerDecisionFromChat(tx, mission, request, chat, o))),
  )
  return {
    text: `decision request ${request} answered ${chat.option} from chat -> ${r.decision.id} (unattested: the person's words in message ${proof.messageID}; it never approves); released ${r.released.join(", ") || "-"}${ctx.dryNote(a)}${labelsCheckText(r.labelsCheck)}${docRevIssueText(r.docRevIssue)}`,
    data: { ...r, dryRun: ctx.dry(a) },
  }
}

/** `verifyChatQuote` with a warn line on refusal (ids and the reason only; never the quote or the message text). */
function provenQuote(ctx: DecisionToolsContext, s: HostToolSession, mission: string, request: string, quote: string) {
  try {
    return verifyChatQuote(s, quote)
  } catch (e) {
    ctx.opts.log("warn", `datum-studio-host.mission.${ANSWER_TOOL}`, "CHAT_ANSWER_REFUSED", { mission, request, agent: s.agentId, reason: (e as { details?: { reason?: unknown } }).details?.reason })
    throw e
  }
}

function pick(o: Args, keys: readonly string[]): Args {
  return Object.fromEntries(Object.entries(o).filter(([k]) => keys.includes(k)))
}
