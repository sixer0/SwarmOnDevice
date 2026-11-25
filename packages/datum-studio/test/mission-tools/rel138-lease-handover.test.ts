// Swarm 1.3.8 row 92b (H138-12, spec MC 2.6-2.7; RC-8): the two handovers of a Swarm-held mission at store level —
// stale (automatic, strictly after 6 h) and the person's attested handover-accept on the card.
// Real SqliteStudioStore over a temp folder with a controllable clock; synthetic session refs only.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync } from "node:fs"
import os from "node:os"
import { join } from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { MissionRowInput, MissionWriteOptions, NewDecisionRequest, NewMission, SessionLink } from "../../src/store/mission/index.ts"
import { APPROVE_OPTION_RE, MISSION_HANDOVER_MARK, MISSION_LEASE_STALE_MS } from "../../src/store/mission/plan-rules.ts"
import { isApprovalRequestContext } from "../../src/store/mission/approve-guard.ts"
import { readMissionHolder } from "../../src/store/mission/lease.ts"

const BASE = join(os.tmpdir(), "rel138-lease-handover")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(join(BASE, "run-"))
let now = 1_900_000_000_000
const clock = () => now

const HOLDER = "ses_0123456789abSYN138HOLDER01"
const CHILD = "ses_0123456789abSYN138CHILD001"
const OTHER = "ses_0123456789abSYN138OTHER001"
const THIRD = "ses_0123456789abSYN138THIRD001"
const swarm = (ref: string, role?: SessionLink["role"]): SessionLink => ({ client: "swarm", ref, ...(role ? { role } : {}) })
const proven = (ref: string, parent?: string): MissionWriteOptions => ({ session: swarm(ref), callerProven: true, ...(parent ? { callerParent: parent } : {}) })
const card: MissionWriteOptions = { attested: true, callerProven: false }

const row = (id: string): MissionRowInput => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const mission = (id: string): NewMission => ({ id, title: "H138-12 handover", type: "feature-release", owner: "master-controller", project: { dir: join(RUN, "project") }, rows: [row("1")] })
const finding = (id: string) => ({ id, severity: "low", title: "seen", sourceRow: "1", ownerRow: "1", status: "open" }) as never
const handoverReq = (id: string, session: string): NewDecisionRequest => ({
  id,
  question: "Hand this mission over to the asking session?",
  context: `${MISSION_HANDOVER_MARK}session=${session}`,
  options: [
    { id: "handover-accept", label: "Hand it over", consequence: "the asking session holds the mission" },
    { id: "decline", label: "Keep it", consequence: "nothing changes" },
  ],
})

let store: SqliteStudioStore
const M = () => store.missions
const tx = <T>(fn: (t: Parameters<Parameters<SqliteStudioStore["transaction"]>[0]>[0]) => T) => store.transaction(async (t) => fn(t))
const outcome = async (p: Promise<unknown>): Promise<{ code: string; message: string; details: Record<string, any>; value?: any }> => {
  try {
    return { code: "ok", message: "", details: {}, value: await p }
  } catch (e) {
    const x = e as { code?: string; message: string; details?: Record<string, any> }
    return { code: x.code ?? "throw", message: x.message, details: x.details ?? {} }
  }
}
const holderOf = async (m: string) => (await tx((t) => readMissionHolder(t, m)))!
const handoverEvents = (m: string) =>
  tx((t) => t.all<{ detail: string }>("SELECT detail FROM mission_event WHERE mission_id = ? AND verb = 'session' ORDER BY seq", [m]).map((e) => JSON.parse(e.detail)).filter((d) => d.action === "handover"))
const linked = (m: string, ref: string) => tx((t) => t.get("SELECT 1 AS x FROM mission_session WHERE mission_id = ? AND session_ref = ?", [m, ref]) !== undefined)

let n = 0
const held = async (): Promise<string> => {
  const id = `2026-11-25_lease-h${++n}`
  await tx((t) => M().create(t, mission(id), { session: swarm(HOLDER, "controller") }))
  now += 1000
  return id
}

beforeAll(async () => {
  store = new SqliteStudioStore()
  await store.open(join(RUN, "store"), { release: "1.3.8", log: () => {}, agentClock: clock })
}, 30_000)
afterAll(async () => {
  await store.close()
})

describe("lease_stale_handover", () => {
  test("refused at exactly +6 h; at +6 h +1 ms a proven root writes, becomes controller, one handover event; the old holder and its child are refused", async () => {
    const m = await held()
    const seen = (await holderOf(m)).seenAt
    now = seen + MISSION_LEASE_STALE_MS
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-1"), proven(OTHER))))).details.reason).toBe("other-root-session")
    now = seen + MISSION_LEASE_STALE_MS + 1
    const r = await outcome(
      tx((t) => {
        M().recordFinding(t, m, finding("F-1"), proven(OTHER))
        return M().leaseNoticesOf(t)
      }),
    )
    expect(r.code).toBe("ok")
    const h = await holderOf(m)
    expect({ session: h.session, role: h.role }).toEqual({ session: OTHER, role: "controller" })
    const ev = { action: "handover", via: "stale", from: HOLDER, to: OTHER, idleMs: MISSION_LEASE_STALE_MS + 1 }
    expect(await handoverEvents(m)).toEqual([ev])
    expect(r.value).toEqual([{ mission: m, ...ev }])
    now += 1000
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-2"), proven(HOLDER))))).details).toMatchObject({ reason: "other-root-session", holder: { session: OTHER } })
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-2"), proven(CHILD, HOLDER))))).code).toBe("MISSION_HELD")
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-2"), proven(OTHER))))).code).toBe("ok")
  })

  test("a stale holder's subagent root (has callerParent) does not take over; a refused write rolls the handover back", async () => {
    const m = await held()
    now = (await holderOf(m)).seenAt + MISSION_LEASE_STALE_MS + 1
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-1"), proven(THIRD, OTHER))))).details.reason).toBe("other-root-session")
    // the handover happens before the write; a write that then fails takes the handover with it
    expect((await outcome(tx((t) => M().recordFinding(t, m, { ...(finding("F-1") as object), sourceRow: "99" } as never, proven(OTHER))))).code).toBe("ROW_UNKNOWN")
    expect((await holderOf(m)).session).toBe(HOLDER)
    expect(await handoverEvents(m)).toEqual([])
  })
})

describe("lease_card_handover_attested", () => {
  test("the refused root opens one request (not linked); the person's attested handover-accept hands over", async () => {
    const m = await held()
    const opened = await outcome(tx((t) => M().requestDecision(t, m, handoverReq("D-1", OTHER), proven(OTHER))))
    expect(opened.code).toBe("ok")
    expect(await linked(m, OTHER)).toBe(false)
    // lease_one_open_handover_request: a second request is refused with details.request
    const second = await outcome(tx((t) => M().requestDecision(t, m, handoverReq("D-2", OTHER), proven(OTHER))))
    expect({ code: second.code, reason: second.details.reason, request: second.details.request }).toEqual({ code: "MISSION_HELD", reason: "other-root-session", request: "D-1" })
    // a request naming another session is not the caller's own: refused as a write by another root
    expect((await outcome(tx((t) => M().requestDecision(t, m, handoverReq("D-3", THIRD), proven(OTHER))))).code).toBe("MISSION_HELD")
    now += 1000
    const ans = await outcome(
      tx((t) => {
        const out = M().answerDecision(t, m, "D-1", { option: "handover-accept", by: "user", decisionId: "U1" }, card)
        return { out, notes: M().leaseNoticesOf(t) }
      }),
    )
    expect(ans.code).toBe("ok")
    const h = await holderOf(m)
    expect({ session: h.session, role: h.role }).toEqual({ session: OTHER, role: "controller" })
    const ev = { action: "handover", via: "card", from: HOLDER, to: OTHER, request: "D-1" }
    expect(await handoverEvents(m)).toEqual([ev])
    expect(ans.value.notes).toEqual([{ mission: m, ...ev }])
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-1"), proven(HOLDER))))).code).toBe("MISSION_HELD")
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-1"), proven(OTHER))))).code).toBe("ok")
  })

  test("decline closes the request and changes nothing; the holder may withdraw a request", async () => {
    const m = await held()
    await tx((t) => M().requestDecision(t, m, handoverReq("D-1", OTHER), proven(OTHER)))
    await tx((t) => M().answerDecision(t, m, "D-1", { option: "decline", by: "user", decisionId: "U1" }, card))
    expect((await holderOf(m)).session).toBe(HOLDER)
    expect(await handoverEvents(m)).toEqual([])
    await tx((t) => M().requestDecision(t, m, handoverReq("D-2", OTHER), proven(OTHER)))
    expect((await outcome(tx((t) => M().withdrawDecision(t, m, "D-2", proven(HOLDER), "not now")))).code).toBe("ok")
  })

  test("request shape: options exactly handover-accept and decline, no rows; the holder does not ask for its own mission", async () => {
    const m = await held()
    const bad = { ...handoverReq("D-1", OTHER), options: [{ id: "handover-accept", label: "Yes", consequence: "x" }, { id: "approve", label: "Ok", consequence: "x" }] }
    expect((await outcome(tx((t) => M().requestDecision(t, m, bad, proven(OTHER))))).code).toBe("SCHEMA_INVALID")
    expect((await outcome(tx((t) => M().requestDecision(t, m, { ...handoverReq("D-1", OTHER), blockingRows: ["1"] }, proven(OTHER))))).code).toBe("SCHEMA_INVALID")
    expect((await outcome(tx((t) => M().requestDecision(t, m, handoverReq("D-1", HOLDER), proven(HOLDER))))).code).toBe("SCHEMA_INVALID")
  })
})

describe("lease_card_answer_from_chat_refused / lease_card_answer_by_controller_refused", () => {
  test("a chat answer and a controller answer are SESSION_NOT_ATTESTED; nothing is handed over", async () => {
    const m = await held()
    await tx((t) => M().requestDecision(t, m, handoverReq("D-1", OTHER), proven(OTHER)))
    now += 1000
    const chat = await outcome(tx((t) => M().answerDecisionFromChat(t, m, "D-1", { option: "handover-accept", quote: "yes hand it over to the other one", messageID: "msg_1", messageTime: now }, proven(HOLDER))))
    expect(chat.code).toBe("SESSION_NOT_ATTESTED")
    expect(chat.message).toBe("SESSION_NOT_ATTESTED: a mission handover is answered only in Mission Control (the card or the panel), not from chat words")
    const ctrl = await outcome(tx((t) => M().answerDecision(t, m, "D-1", { option: "handover-accept", by: "controller", decisionId: "C1" }, proven(HOLDER))))
    expect(ctrl.code).toBe("SESSION_NOT_ATTESTED")
    // attested, but not by: user
    expect((await outcome(tx((t) => M().answerDecision(t, m, "D-1", { option: "handover-accept", by: "controller", decisionId: "C2" }, card)))).code).toBe("SESSION_NOT_ATTESTED")
    // the asking root cannot answer its own request: it is not the holder
    expect((await outcome(tx((t) => M().answerDecision(t, m, "D-1", { option: "handover-accept", by: "user", decisionId: "U1" }, proven(OTHER))))).code).toBe("MISSION_HELD")
    expect((await holderOf(m)).session).toBe(HOLDER)
    expect(await handoverEvents(m)).toEqual([])
  })
})

describe("lease_handover_not_approval / lease_handover_answer_never_approves (RC-8)", () => {
  test("the mark is a carrier mark; handover-accept is not an approve option; its decision never approves the plan", async () => {
    expect(isApprovalRequestContext(`${MISSION_HANDOVER_MARK}session=${OTHER}`)).toBe(false)
    expect(APPROVE_OPTION_RE.test("handover-accept")).toBe(false)
    const m = await held()
    await tx((t) => M().requestDecision(t, m, handoverReq("D-1", OTHER), proven(OTHER)))
    await tx((t) => M().answerDecision(t, m, "D-1", { option: "handover-accept", by: "user", decisionId: "U1" }, card))
    const r = await outcome(tx((t) => M().approve(t, m, "U1", proven(OTHER))))
    expect(r.code).toBe("APPROVAL_ANSWER_NOT_APPROVE")
    expect((await tx((t) => t.get<{ status: string }>("SELECT status FROM mission WHERE id = ?", [m])))!.status).toBe("draft")
  })
})
