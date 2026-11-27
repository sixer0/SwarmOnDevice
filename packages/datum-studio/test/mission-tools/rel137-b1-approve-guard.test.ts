// 1.3.7 row 54 (B1; SEC R-01, R-02; reconciliation RC-1): the approval guard `store/mission/approve-guard.ts`.
//
// The guard is a pure module; rows 92 (approve) and 105 (B8 provenance) wire it into mission-store.ts. Until then this
// file drives it the way row 92 will: `approvalPreRefusal` (R0, R1) runs right after the status check, before the
// decision lookup; `approvalRefusal` (S, P, R2, R2b, R4, R5, R3) runs after the 1.3.6 checks, before the UPDATE. The
// harness `approveVia` calls both inside one store transaction and only then the 1.3.6 `approve`, so a refusal leaves
// the mission draft.
//
// Paths the 1.3.7 store does not have yet are written as raw SQL with the exact shapes the owning rows will write:
// the B3 reopen (row 56/103: the reopen decision, then `status` event `to = draft`), a chat-provenance decision
// (row 105, `mission_decision.provenance = 'chat'`) and an open `mission_extension` (row 56). The guard must stay safe
// when every `_meta` value is forged (SEC F-0): `callerParent`, `autonomousMode` and `attested` in `opts` may only make it
// refuse more; the facts it judges are read from the store.
//
// Fixtures: research/02a_mc_fixtures.md T2 (`t2_approve_before_answer`), T2b (rev-c 2026-11-11), matang, v2; spec B1
// 12.1; SEC named tests (04_security_impact.md 3.1, 3.2; reconciliation section 3).
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { StoreError } from "../../src/store/errors.ts"
import type { StoreTx } from "../../src/store/types.ts"
import type { MissionWriteOptions } from "../../src/store/mission/types.ts"
import * as planRules from "../../src/store/mission/plan-rules.ts"
import { DOC_REV_ISSUE_MARK } from "../../src/mcp-host/mission/doc-rev-issue.ts"
import { LABELS_CHECK_MARK } from "../../src/mcp-host/mission/labels-check.ts"
import {
  APPROVAL_EXCLUDED_MARKS,
  APPROVE_OPTION_RE,
  approvalPreRefusal,
  approvalRefusal,
  assertNoPersonClaim,
  draftEpoch,
  isApprovalRequestContext,
  personClaimRefusal,
} from "../../src/store/mission/approve-guard.ts"

const BASE = process.env.REL137_B1_TEST_DIR ?? path.join(tmpdir(), "rel137-b1-approve-guard")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(path.join(BASE, "bun-"))
let tick = 1_900_000_000_000
let frozen = false
const clock = () => (frozen ? tick : ++tick)

const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: clock })
afterAll(async () => {
  await store.close()
})
const M = store.missions
const PROJECT = "/private/tmp/claude-501/rel137-b1"

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const PERSON: MissionWriteOptions = { attested: true }
const ROOT: MissionWriteOptions = { autonomousMode: true }
const SUB: MissionWriteOptions = { autonomousMode: true, callerParent: "ses_rootparent0001" }

const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
async function draft(id: string, rows = 3) {
  await tx((t) => M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: Array.from({ length: rows }, (_, i) => row(String(i + 1))) } as never))
}
const C = (id: string, text = "controller note", autonomous = true) => ({ id, by: "controller" as const, date: "2026-11-23", text, ...(autonomous ? { autonomous: true as const } : {}) })
const U = (id: string, text = "the person's own decision") => ({ id, by: "user" as const, date: "2026-11-23", text })
const record = (m: string, d: S, opts: MissionWriteOptions = ROOT) => tx((t) => M.recordDecision(t, m, d as never, opts))
const ask = (m: string, id: string, options: string[] = ["approve", "revise"], extra: S = {}) =>
  tx((t) => M.requestDecision(t, m, { id, question: "Approve the plan?", options: options.map((o) => ({ id: o, label: o, consequence: `choose ${o}` })), blockingRows: ["1"], ...extra } as never))
const answer = (m: string, req: string, option: string, decisionId: string) =>
  tx((t) => M.answerDecision(t, m, req, { option, by: "user", decisionId, via: "swarm", attested: true }, PERSON))
const withdraw = (m: string, req: string) => tx((t) => M.withdrawDecision(t, m, req))
const status = (m: string) => M.get(m)!.mission.status as string

type Outcome = { ok: true } | { ok: false; code: string; details: S }
/** Row 92's wiring order inside one job: pre-guard, then post-guard, then the 1.3.6 approve (which writes). */
async function approveVia(m: string, decision: string | undefined, opts?: MissionWriteOptions): Promise<Outcome> {
  try {
    await tx((t) => {
      const pre = approvalPreRefusal(t, m, opts)
      if (pre) throw pre
      if (decision !== undefined) {
        const post = approvalRefusal(t, m, decision, opts)
        if (post) throw post
      }
      M.approve(t, m, decision, opts)
    })
    return { ok: true }
  } catch (e) {
    if (e instanceof StoreError) return { ok: false, code: e.code, details: (e.details ?? {}) as S }
    throw e
  }
}
const refusal = (o: Outcome) => (o.ok ? "approved" : o.code)
const reason = (o: Outcome) => (o.ok ? undefined : o.details.reason)

// ── raw writes standing in for rows 56/103 (reopen, extension) and 105 (chat provenance) ──────────────────────────

/** A decision with `provenance = 'chat'` and its `decision` event, as row 105's private insertDecision source writes it. */
function insertChatDecision(t: StoreTx, m: string, id: string, text = "Person asked in chat") {
  t.run("INSERT INTO mission_decision (mission_id, decision_id, by, date, text, rows, supersedes, autonomous, time_created, provenance) VALUES (?, ?, 'user', '2026-11-23', ?, NULL, NULL, NULL, ?, 'chat')", [m, id, text, t.now])
  t.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, from_status, to_status, decision_id, detail, time_created) VALUES (?, NULL, 'swarm', 'decision', NULL, NULL, ?, NULL, ?)", [m, id, t.now])
}
/** B3 reopen (SB2 3.2): optional chat reopen decision first, then the mission back to draft and the `status` event. */
async function reopen(m: string, o: { chatDecision?: string; extension?: { decision: string } } = {}) {
  await tx((t) => {
    if (o.chatDecision) insertChatDecision(t, m, o.chatDecision, "Person asked to revise the finished mission")
    const prev = t.get<{ approval_decision_id: string; time_approved: number }>("SELECT approval_decision_id, time_approved FROM mission WHERE id = ?", [m])!
    t.run("UPDATE mission SET status = 'draft', approval_decision_id = NULL, time_approved = NULL, time_updated = ? WHERE id = ?", [t.now, m])
    t.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, from_status, to_status, decision_id, detail, time_created) VALUES (?, NULL, 'swarm', 'status', 'done', 'draft', ?, NULL, ?)", [m, o.chatDecision ?? null, t.now])
    if (o.extension) {
      t.run(
        "INSERT INTO mission_extension (mission_id, seq, kind, decision_id, reason, target_rev, chat_message_id, prev_approval_decision_id, prev_time_approved, prev_time_closed, outcome, time_opened, time_closed) VALUES (?, 1, 'extend', ?, 'more work', NULL, NULL, ?, ?, ?, 'open', ?, NULL)",
        [m, o.extension.decision, prev.approval_decision_id, prev.time_approved, t.now, t.now],
      )
    }
  })
}
/** Old life: autonomous self-approval (no request) and running. */
async function approvedRunning(m: string, rows = 3) {
  await draft(m, rows)
  await record(m, C("C1", "blueprint self-approved"))
  expect(await approveVia(m, "C1", ROOT)).toEqual({ ok: true })
  await tx((t) => M.setStatus(t, m, "running"))
}

// ── constants ─────────────────────────────────────────────────────────────────────────────────────────────────────

describe("row 54 constants (imported from plan-rules.ts, not redefined)", () => {
  test("APPROVAL_EXCLUDED_MARKS and APPROVE_OPTION_RE are the plan-rules objects and match the carrier marks", () => {
    expect(APPROVAL_EXCLUDED_MARKS).toBe(planRules.APPROVAL_EXCLUDED_MARKS)
    expect(APPROVE_OPTION_RE).toBe(planRules.APPROVE_OPTION_RE)
    expect([...APPROVAL_EXCLUDED_MARKS]).toEqual([`${DOC_REV_ISSUE_MARK} `, `${LABELS_CHECK_MARK} `, planRules.MISSION_HANDOVER_MARK]) // 1.3.8 MC 2.7: third mark
    for (const o of ["approve", "approve-b", "approve-full", "approve-defaults"]) expect(APPROVE_OPTION_RE.test(o)).toBe(true)
    for (const o of ["scope-accept", "scope-revise", "revise", "decline", "Approve"]) expect(APPROVE_OPTION_RE.test(o)).toBe(false)
  })

  test("carrier contexts are not approval requests; the bare mark (host 'malformed') is a carrier too", () => {
    expect(isApprovalRequestContext(null)).toBe(true)
    expect(isApprovalRequestContext("plan v2 for the person")).toBe(true)
    expect(isApprovalRequestContext("doc_rev_issue document=d1 from=A to=B")).toBe(false)
    expect(isApprovalRequestContext("labels_verified row=1 document=d1 revision=2 figures=F1")).toBe(false)
    expect(isApprovalRequestContext(DOC_REV_ISSUE_MARK)).toBe(false)
    expect(isApprovalRequestContext(LABELS_CHECK_MARK)).toBe(false)
  })
})

// ── T2 replay (spec B1 12.1) ──────────────────────────────────────────────────────────────────────────────────────

describe("t2_approve_before_answer replay (02a T2, spec B1 12.1)", () => {
  const T2 = "2026-11-21_t2-rev-b"

  test("steps 1-11 and the control", async () => {
    // 1-3: create (13 rows), C1, D-1 approve/revise blocking 1, 2, 8
    await draft(T2, 13)
    await record(T2, C("C1", "blueprint ready, asking the person", false))
    await ask(T2, "D-1", ["approve", "revise"], { blockingRows: ["1", "2", "8"] })
    // 4: approve U1 (absent) while D-1 is open -> R1 runs before DECISION_UNKNOWN
    const s4 = await approveVia(T2, "U1", ROOT)
    expect(refusal(s4)).toBe("APPROVAL_REQUEST_OPEN")
    expect((s4 as S).details.requests).toEqual(["D-1"])
    // 5: C2 claims the person's answer to the open D-1
    const c2 = C("C2", "D-1 answered approve by the person", false)
    const claim = await tx((t) => personClaimRefusal(t, T2, c2))
    expect(claim?.code).toBe("DECISION_CLAIMS_PERSON")
    expect(claim?.details).toEqual({ decision: "C2", requests: ["D-1"] })
    await expect(tx((t) => assertNoPersonClaim(t, T2, c2))).rejects.toMatchObject({ code: "DECISION_CLAIMS_PERSON" })
    // 7: the person answers D-1 revise -> U1
    await answer(T2, "D-1", "revise", "U1")
    // once D-1 is closed the same text names no open request: not judged
    expect(await tx((t) => personClaimRefusal(t, T2, c2))).toBeNull()
    // 9: the subagent records C3 autonomous: accepted (a record, not an approval)
    await record(T2, C("C3", "self-approve after review"), SUB)
    // 10: the subagent approves C3 -> R0, mission stays draft
    expect(refusal(await approveVia(T2, "C3", SUB))).toBe("APPROVE_BY_SUBAGENT")
    expect(status(T2)).toBe("draft")
    // 10b: the root approves C3 -> person-asked (R4; R3 would refuse too)
    const s10b = await approveVia(T2, "C3", ROOT)
    expect(refusal(s10b)).toBe("APPROVAL_NEEDS_USER_DECISION")
    expect(reason(s10b)).toBe("person-asked")
    expect((s10b as S).details.requests).toEqual(["D-1"])
    // 10c: the root approves U1 (= the revise answer) -> R2
    const s10c = await approveVia(T2, "U1", ROOT)
    expect(refusal(s10c)).toBe("APPROVAL_ANSWER_NOT_APPROVE")
    expect((s10c as S).details).toMatchObject({ request: "D-1", option: "revise" })
    // 11: rows do not start
    await expect(tx((t) => M.updateRows(t, T2, [{ id: "8", status: "running" }]))).rejects.toMatchObject({ code: "MISSION_NOT_APPROVED" })
    expect(status(T2)).toBe("draft")
    // control: D-2 answered approve -> U2 approves
    await ask(T2, "D-2")
    await answer(T2, "D-2", "approve", "U2")
    expect(await approveVia(T2, "U2", ROOT)).toEqual({ ok: true })
    expect(status(T2)).toBe("approved")
    expect(M.get(T2)!.derived.approval).toMatchObject({ decision: "U2", by: "user" })
  })

  test("T2b (rev-c 2026-11-11): the root approves C1 autonomous while D-1 is open -> APPROVAL_REQUEST_OPEN", async () => {
    const MI = "2026-11-11_t2b-rev-c"
    await draft(MI)
    await record(MI, C("C1", "self-approved"))
    await ask(MI, "D-1")
    const o = await approveVia(MI, "C1", ROOT)
    expect(refusal(o)).toBe("APPROVAL_REQUEST_OPEN")
    expect((o as S).details.requests).toEqual(["D-1"])
    expect(status(MI)).toBe("draft")
  })
})

// ── controls (must still approve) ─────────────────────────────────────────────────────────────────────────────────

describe("controls that approve", () => {
  test("matang: D-1..D-3 revise, D-4 approve, approve U4", async () => {
    const MI = "2026-11-21_matang"
    await draft(MI)
    await record(MI, C("C1", "plan", false))
    // 1.3.7 (TM-1a, B8): a plain request on the same blocking row as an open one is DECISION_REQUEST_OVERLAP, so each
    // request is asked after the previous one is answered (the person's revise rounds, one at a time).
    await ask(MI, "D-1")
    await answer(MI, "D-1", "revise", "U1")
    await ask(MI, "D-2")
    await answer(MI, "D-2", "revise", "U2")
    await ask(MI, "D-3")
    await answer(MI, "D-3", "revise", "U3")
    await ask(MI, "D-4")
    await answer(MI, "D-4", "approve", "U4")
    expect(await approveVia(MI, "U4", ROOT)).toEqual({ ok: true })
  })

  test("v2: D-1 revise, D-2 approve, approve U2 (as recorded and with D-1 withdrawn)", async () => {
    const A = "2026-11-21_matang-v2"
    // 1.3.7 (TM-1a, B8): two plain requests on the same row cannot be open together (DECISION_REQUEST_OVERLAP).
    // Variant A answers D-1 before D-2 is asked; variant B opens D-2 with supersedes D-1, which withdraws D-1 in the
    // same write (the 1.3.7 form of "D-1 withdrawn").
    await draft(A)
    await ask(A, "D-1")
    await answer(A, "D-1", "revise", "U1")
    await ask(A, "D-2")
    await answer(A, "D-2", "approve", "U2")
    expect(await approveVia(A, "U2", ROOT)).toEqual({ ok: true })
    const B = "2026-11-21_matang-v2-superseded"
    await draft(B)
    await ask(B, "D-1")
    await ask(B, "D-2", undefined, { supersedes: ["D-1"] })
    expect(M.getDecisionRequest(B, "D-1")!.status).toBe("withdrawn")
    await answer(B, "D-2", "approve", "U2")
    expect(await approveVia(B, "U2", ROOT)).toEqual({ ok: true })
  })

  test("autonomous mission without a request approves (37 store missions)", async () => {
    const MI = "2026-11-23_autonomous"
    await draft(MI)
    await record(MI, C("C1", "self-approved"))
    expect(await approveVia(MI, "C1", ROOT)).toEqual({ ok: true })
  })

  test("an attested by: user decision that answers no request approves (1.3.6 store tests)", async () => {
    const MI = "2026-11-23_attested-u"
    await draft(MI)
    await record(MI, U("U1"), PERSON)
    expect(await approveVia(MI, "U1")).toEqual({ ok: true })
  })
})

// ── SEC R-01 (rule P) ─────────────────────────────────────────────────────────────────────────────────────────────

describe("SEC R-01: chat provenance never approves", () => {
  test("b1_approve_refuses_chat_provenance_decision", async () => {
    const MI = "2026-11-23_b1-chat-u"
    await draft(MI)
    await tx((t) => insertChatDecision(t, MI, "U1"))
    const o = await approveVia(MI, "U1", ROOT)
    expect(refusal(o)).toBe("APPROVAL_NEEDS_USER_DECISION")
    expect(reason(o)).toBe("unattested")
    expect(status(MI)).toBe("draft")
  })

  test("b1_approve_refuses_reopen_decision_U_from_chat (F-1 item 1)", async () => {
    const MI = "2026-11-23_b1-reopen-chat"
    await draft(MI)
    await ask(MI, "D-1")
    await answer(MI, "D-1", "approve", "U1")
    expect(await approveVia(MI, "U1", ROOT)).toEqual({ ok: true })
    await tx((t) => M.setStatus(t, MI, "running"))
    await reopen(MI, { chatDecision: "U7" })
    const o = await approveVia(MI, "U7", ROOT)
    expect(refusal(o)).toBe("APPROVAL_NEEDS_USER_DECISION")
    // S (recorded before E) fires first; P would refuse it too
    expect(["stale-decision", "unattested"]).toContain(reason(o))
    expect(status(MI)).toBe("draft")
  })

  test("a chat decision recorded after the reopen is refused by P (unattested)", async () => {
    const MI = "2026-11-23_b1-chat-after-e"
    await approvedRunning(MI)
    await reopen(MI)
    await tx((t) => insertChatDecision(t, MI, "U8"))
    const o = await approveVia(MI, "U8", ROOT)
    expect(refusal(o)).toBe("APPROVAL_NEEDS_USER_DECISION")
    expect(reason(o)).toBe("unattested")
  })

  test("b1_forged_meta_grants_nothing: attested/autonomous/no callerParent in opts do not lift P, R1, R3/R4", async () => {
    const FORGED: MissionWriteOptions = { attested: true, autonomousMode: true }
    const A = "2026-11-23_b1-forged-p"
    await draft(A)
    await tx((t) => insertChatDecision(t, A, "U1"))
    expect(reason(await approveVia(A, "U1", FORGED))).toBe("unattested")
    const B = "2026-11-23_b1-forged-r1"
    await draft(B)
    await record(B, C("C1"))
    await ask(B, "D-1")
    expect(refusal(await approveVia(B, "C1", FORGED))).toBe("APPROVAL_REQUEST_OPEN")
    // any callerParent value, even one that is not a session id, only refuses more
    expect(refusal(await approveVia(B, "C1", { callerParent: "x" }))).toBe("APPROVE_BY_SUBAGENT")
  })
})

// ── SEC R-02 and RC-1 (draft epoch, R2b, R5) ──────────────────────────────────────────────────────────────────────

describe("SEC R-02 / RC-1: draft epoch, carrier and running requests", () => {
  test("b1_forged_root_without_callerParent_still_hits_R1_R4", async () => {
    const MI = "2026-11-23_b1-forged-root"
    await draft(MI)
    await record(MI, C("C1", "plan", false))
    await ask(MI, "D-1")
    expect(refusal(await approveVia(MI, "C1", ROOT))).toBe("APPROVAL_REQUEST_OPEN")
    await answer(MI, "D-1", "revise", "U1")
    await record(MI, C("C3", "self-approve"), ROOT)
    const o = await approveVia(MI, "C3", ROOT)
    expect(refusal(o)).toBe("APPROVAL_NEEDS_USER_DECISION")
    expect(reason(o)).toBe("person-asked")
    // R4 holds even after a later approve answer: a controller decision never approves once the person was asked
    await ask(MI, "D-2")
    await answer(MI, "D-2", "approve", "U2")
    expect(reason(await approveVia(MI, "C3", ROOT))).toBe("person-asked")
    expect(status(MI)).toBe("draft")
  })

  test("b1_r3_ignores_requests_before_current_draft_epoch", async () => {
    const MI = "2026-11-23_b1-epoch-r3"
    await draft(MI)
    await ask(MI, "D-1")
    await answer(MI, "D-1", "approve", "U1")
    expect(await approveVia(MI, "U1", ROOT)).toEqual({ ok: true })
    await tx((t) => M.setStatus(t, MI, "running"))
    // a running-mission request answered with a non-approve option: the old life's "latest" answer
    await ask(MI, "D-2", ["approve", "revise"], { blockingRows: [] })
    await answer(MI, "D-2", "revise", "U2")
    await reopen(MI)
    expect(await tx((t) => draftEpoch(t, MI))).not.toBeNull()
    // the person records an attested decision in the new draft period, answering no request
    await record(MI, U("U3"), PERSON)
    expect(await approveVia(MI, "U3", ROOT)).toEqual({ ok: true })
  })

  test("b1_running_mission_approve_option_is_not_an_approval_request", async () => {
    const MI = "2026-11-23_b1-running-req"
    await approvedRunning(MI)
    // matang D-5 shape: a branch choice opened while running, still open at the reopen
    await ask(MI, "D-5", ["approve-a", "approve-b", "revise"], { blockingRows: ["2"] })
    await reopen(MI)
    // it is not an approval request: R1 does not wait for it
    expect(await tx((t) => approvalPreRefusal(t, MI, ROOT))).toBeNull()
    await answer(MI, "D-5", "approve-b", "U5")
    const o = await approveVia(MI, "U5", ROOT)
    expect(refusal(o)).toBe("APPROVAL_ANSWER_NOT_APPROVE")
    expect((o as S).details).toMatchObject({ request: "D-5", option: "approve-b", reason: "not-an-approval-request" })
    expect(status(MI)).toBe("draft")
  })

  test("b1_stale_decision_after_reopen_refused", async () => {
    const MI = "2026-11-23_b1-stale"
    await draft(MI)
    await ask(MI, "D-1")
    await answer(MI, "D-1", "approve", "U1")
    expect(await approveVia(MI, "U1", ROOT)).toEqual({ ok: true })
    await tx((t) => M.setStatus(t, MI, "running"))
    await reopen(MI)
    const o = await approveVia(MI, "U1", ROOT)
    expect(refusal(o)).toBe("APPROVAL_NEEDS_USER_DECISION")
    expect(reason(o)).toBe("stale-decision")
    // an attested decision written before the reopen is stale as well
    const N = "2026-11-23_b1-stale-recorded"
    await draft(N)
    await record(N, U("U1"), PERSON)
    expect(await approveVia(N, "U1")).toEqual({ ok: true })
    await tx((t) => M.setStatus(t, N, "running"))
    await reopen(N)
    expect(reason(await approveVia(N, "U1"))).toBe("stale-decision")
  })

  test("b1_epoch_uses_event_seq_not_time", async () => {
    const MI = "2026-11-23_b1-epoch-seq"
    await approvedRunning(MI)
    frozen = true
    try {
      // same millisecond: D-1 opened and answered revise in the old life, then the reopen, then D-2 opened
      await ask(MI, "D-1", ["approve", "revise"], { blockingRows: [] })
      await answer(MI, "D-1", "revise", "U1")
      await reopen(MI)
      await record(MI, U("U2"), PERSON)
      // D-1 is before E although its time equals E's time: R3 does not see its revise
      expect(await tx((t) => approvalRefusal(t, MI, "U2", ROOT))).toBeNull()
      await ask(MI, "D-2")
      // D-2 is after E although its time equals E's time: R1 waits for it
      const o = await approveVia(MI, "U2", ROOT)
      expect(refusal(o)).toBe("APPROVAL_REQUEST_OPEN")
      expect((o as S).details.requests).toEqual(["D-2"])
    } finally {
      frozen = false
    }
  })

  test("b1_r2b_doc_rev_issue_answer_cannot_approve", async () => {
    const MI = "2026-11-23_b1-r2b-docrev"
    await draft(MI)
    await ask(MI, "D-1", ["approve", "decline"], { context: `${DOC_REV_ISSUE_MARK} document=doc-1 from=A to=B` })
    // a carrier request does not hold approval open
    expect(await tx((t) => approvalPreRefusal(t, MI, ROOT))).toBeNull()
    await answer(MI, "D-1", "approve", "U1")
    const o = await approveVia(MI, "U1", ROOT)
    expect(refusal(o)).toBe("APPROVAL_ANSWER_NOT_APPROVE")
    expect((o as S).details).toMatchObject({ request: "D-1", option: "approve", reason: "not-an-approval-request" })
    expect(status(MI)).toBe("draft")
  })

  test("b1_r2b_labels_answer_cannot_approve", async () => {
    const MI = "2026-11-23_b1-r2b-labels"
    await draft(MI)
    await ask(MI, "D-1", ["approve", "revise"], { context: `${LABELS_CHECK_MARK} row=1 document=doc-1 revision=2 figures=F1` })
    await answer(MI, "D-1", "approve", "U1")
    const o = await approveVia(MI, "U1", ROOT)
    expect(refusal(o)).toBe("APPROVAL_ANSWER_NOT_APPROVE")
    expect((o as S).details.reason).toBe("not-an-approval-request")
  })

  test("R2b also covers a topic request (project placement is not a mission approval)", async () => {
    const MI = "2026-11-23_b1-r2b-topic"
    await draft(MI)
    // a topic request is opened by raw SQL so the host's topic validation (placement proposal) stays out of the guard test
    await tx((t) => {
      t.run("INSERT INTO mission_decision_request (mission_id, request_id, question, context, options, recommended, blocking_rows, status, requested_by, time_created, topic, proposal) VALUES (?, 'D-1', 'Where?', NULL, ?, NULL, '[]', 'open', 'swarm', ?, 'project-placement', NULL)", [MI, JSON.stringify([{ id: "approve", label: "approve", consequence: "x" }, { id: "other", label: "other", consequence: "y" }]), t.now])
      t.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, from_status, to_status, decision_id, detail, time_created) VALUES (?, NULL, 'swarm', 'decision', NULL, NULL, NULL, ?, ?)", [MI, JSON.stringify({ request: "D-1", action: "request", blockingRows: [] }), t.now])
    })
    expect(await tx((t) => approvalPreRefusal(t, MI, ROOT))).toBeNull()
    await answer(MI, "D-1", "approve", "U1")
    expect((await approveVia(MI, "U1", ROOT)) as S).toMatchObject({ code: "APPROVAL_ANSWER_NOT_APPROVE", details: { reason: "not-an-approval-request" } })
  })

  test("b1_scope_accept_cannot_approve (SA 2.4): scope-accept refuses, the later plan approve passes", async () => {
    const MI = "2026-11-23_b1-scope"
    await draft(MI)
    await ask(MI, "D-1", ["scope-accept", "scope-revise"])
    await answer(MI, "D-1", "scope-accept", "U1")
    const o = await approveVia(MI, "U1", ROOT)
    expect(refusal(o)).toBe("APPROVAL_ANSWER_NOT_APPROVE")
    expect((o as S).details).toMatchObject({ request: "D-1", option: "scope-accept" })
    // the latest answered approval request is non-approve: an attested U answering nothing is refused by R3
    await record(MI, U("U9"), PERSON)
    const r3 = await approveVia(MI, "U9", ROOT)
    expect(refusal(r3)).toBe("APPROVAL_ANSWER_NOT_APPROVE")
    expect((r3 as S).details).toMatchObject({ request: "D-1", option: "scope-accept", latest: true })
    await ask(MI, "D-2")
    await answer(MI, "D-2", "approve", "U2")
    expect(await approveVia(MI, "U2", ROOT)).toEqual({ ok: true })
  })

  test("b1_r5_controller_in_extension_draft_refused", async () => {
    const MI = "2026-11-23_b1-r5"
    await approvedRunning(MI)
    await reopen(MI, { extension: { decision: "C1" } })
    await record(MI, C("C2", "extended plan self-approved"), ROOT)
    const o = await approveVia(MI, "C2", ROOT)
    expect(refusal(o)).toBe("APPROVAL_NEEDS_USER_DECISION")
    expect(reason(o)).toBe("extension")
    expect(status(MI)).toBe("draft")
    // the person's attested approve on a request of the extension draft passes
    await ask(MI, "D-1")
    await answer(MI, "D-1", "approve", "U1")
    expect(await approveVia(MI, "U1", ROOT)).toEqual({ ok: true })
  })
})

// ── claims-person check (spec B1 3.3) ─────────────────────────────────────────────────────────────────────────────

describe("assertNoPersonClaim (spec B1 3.3)", () => {
  const MI = "2026-11-23_b1-claims"

  test("a controller text naming an open request is refused; other texts are not judged", async () => {
    await draft(MI)
    await ask(MI, "D-1")
    await ask(MI, "D-07", undefined, { blockingRows: ["2"] }) // 1.3.7 (TM-1a, B8): another row, so both stay open
    const judge = (d: S) => tx((t) => personClaimRefusal(t, MI, d as never))
    expect((await judge(C("C2", "Person chose approve on D-1 and D-07.")))?.details).toEqual({ decision: "C2", requests: ["D-1", "D-07"] })
    expect(await judge(C("C3", "Waiting for the person on the plan"))).toBeNull()
    expect(await judge(C("C4", "D-9 was answered approve"))).toBeNull() // no such request
    expect(await judge(C("C5", "XD-1 and D-1a are not request ids"))).toBeNull()
    expect(await judge(U("U1", "D-1 answered approve"))).toBeNull() // only controller decisions are judged
  })

  test("b1_claims_person_nbhyphen_not_judged (the heuristic is narrow by design, SEC 3.1)", async () => {
    const judge = (text: string) => tx((t) => personClaimRefusal(t, MI, C("C6", text) as never))
    expect(await judge("D‑1 answered approve")).toBeNull()
    expect(await judge("D 1 answered approve")).toBeNull()
    expect(await judge("the first request was answered approve")).toBeNull()
  })
})
