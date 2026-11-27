// 1.3.7 row 105 (store wiring 2 of 4): the B8 decision path (row 60, store/mission/decision-sync.ts) driven through the
// REAL MissionStore public methods of a SqliteStudioStore: requestDecision (supersedes, overlap), answerDecision (the
// attested side), answerDecisionFromChat (the chat side, new), withdrawDecision (reason), approve and get.
//
// Spec B2 2.2 rules 3-5 and 10.1 (T9 replay); SEC R-01 (provenance 'chat' only from the store's own sink source),
// R-02/R-04a (a chat answer never approves a draft), R-04b, R-05, R-06. Negatives first (R-17): the describe block
// "negatives" was written and run red before the wiring (rows/105.md has both outputs).
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { StoreError } from "../../src/store/errors.ts"
import type { StoreTx } from "../../src/store/types.ts"
import type { DecisionOption, MissionWriteOptions, NewDecisionRequest } from "../../src/store/mission/types.ts"
import { chatQuoteSha256, type ChatAnswer } from "../../src/store/mission/decision-sync.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-row105-"))
const PROJECT = path.join(RUN, "project")
mkdirSync(PROJECT, { recursive: true })
let tick = 1_800_000_000_000
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: () => ++tick })
afterAll(async () => {
  await store.close()
  rmSync(RUN, { recursive: true, force: true })
})
const M = store.missions

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const PERSON: MissionWriteOptions = { attested: true }
const ROOT: MissionWriteOptions = { autonomousMode: true }

const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
const KINDS: Record<string, string> = { "12": "gate", "11": "release" }
const row = (id: string) => ({ id, phase: id === "11" ? "release" : "implementation", kind: KINDS[id] ?? "implementation", title: `Row ${id}`, agent: KINDS[id] === "gate" ? "controller" : "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const ROWS = Array.from({ length: 12 }, (_, i) => row(String(i + 1)))
const draft = (id: string) => tx((t) => M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: ROWS } as never, ROOT))

const opt = (id: string, label = id): DecisionOption => ({ id, label, consequence: `${label} chosen` })
const REVISE_APPROVE = [opt("revise", "Revise the plan"), opt("approve", "Approve the plan")]
const req = (id: string, blockingRows: string[], extra: Partial<NewDecisionRequest> = {}): NewDecisionRequest => ({ id, question: `Question ${id}?`, options: REVISE_APPROVE, blockingRows, ...extra })
const ask = (m: string, r: NewDecisionRequest) => tx((t) => M.requestDecision(t, m, r, ROOT))
/** A person message written after everything stored so far (the store clock is `tick`). */
const msgNow = () => tick + 1
const chat = (option: string, quote: string, messageID: string, messageTime = msgNow()): ChatAnswer => ({ option, quote, messageID, messageTime })
const fromChat = (m: string, r: string, a: ChatAnswer, opts: MissionWriteOptions = ROOT) => tx((t) => M.answerDecisionFromChat(t, m, r, a, opts))
const attestedAnswer = (m: string, r: string, option: string, decisionId: string) => tx((t) => M.answerDecision(t, m, r, { option, by: "user", decisionId, via: "swarm", attested: true }, PERSON))

async function outcome(p: Promise<unknown>): Promise<{ code: string; details: S }> {
  try {
    await p
    return { code: "ok", details: {} }
  } catch (e) {
    if (e instanceof StoreError) return { code: e.code, details: (e.details ?? {}) as S }
    throw e
  }
}
const reader = () => (M as unknown as { r(): { get<T>(sql: string, p: unknown[]): T | undefined; all<T>(sql: string, p: unknown[]): T[] } }).r()
const decisionRow = (m: string, id: string) => reader().get<S>("SELECT * FROM mission_decision WHERE mission_id = ? AND decision_id = ?", [m, id])
const openIds = (m: string) => M.listDecisionRequests(m, { status: "open" }).map((r) => r.id)
const fingerprint = (m: string) =>
  JSON.stringify([
    reader().all("SELECT * FROM mission_decision_request WHERE mission_id = ? ORDER BY request_id", [m]),
    reader().all("SELECT * FROM mission_decision WHERE mission_id = ? ORDER BY decision_id", [m]),
    reader().get("SELECT count(*) AS n FROM mission_event WHERE mission_id = ?", [m]),
  ])

const QUOTE = "14 baris terlalu pendek untuk kajian ini"

describe("negatives (R-17: written and run red before the wiring)", () => {
  const NEG = "2026-11-23_row105-negatives"

  test("b8_chat_decision_has_provenance_chat (SEC R-01): the chat side stores U<n> by user with provenance 'chat', read back by get", async () => {
    await draft(NEG)
    await ask(NEG, req("D-1", ["1", "2"]))
    const out = await fromChat(NEG, "D-1", chat("revise", QUOTE, "msg_neg_1"))
    expect([out.decision.id, out.decision.by]).toEqual(["U1", "user"])
    expect(decisionRow(NEG, "U1")!.provenance).toBe("chat")
    expect(M.get(NEG)!.mission.decisions!.find((d) => d.id === "U1")!.provenance).toBe("chat")
    const r = M.getDecisionRequest(NEG, "D-1")!
    expect(r.answer).toEqual({ option: "revise", by: "user", decision: "U1", via: "chat", attested: false, message: "msg_neg_1" })
  })

  test("caller-supplied provenance is refused or ignored on every caller path; an attested answer stores NULL", async () => {
    // record and create: FIELD_READ_ONLY (row 92's assertCallerDecision; still in force after the sink change)
    let o = await outcome(tx((t) => M.recordDecision(t, NEG, { id: "U9", by: "user", date: "2026-11-23", text: "forged", provenance: "chat" } as never, PERSON)))
    expect([o.code, o.details.fields]).toEqual(["FIELD_READ_ONLY", ["provenance"]])
    o = await outcome(tx((t) => M.create(t, { id: "2026-11-23_row105-create", title: "c", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: ROWS, decisions: [{ id: "U1", by: "user", date: "2026-11-23", text: "x", provenance: "chat" }] } as never, PERSON)))
    expect(o.code).toBe("FIELD_READ_ONLY")
    // a controller decision with provenance is not even schema-valid (row 145: provenance chat => by user)
    o = await outcome(tx((t) => M.create(t, { id: "2026-11-23_row105-create", title: "c", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: ROWS, decisions: [{ id: "C1", by: "controller", date: "2026-11-23", text: "x", provenance: "chat" }] } as never, ROOT)))
    expect(["FIELD_READ_ONLY", "SCHEMA_INVALID"]).toContain(o.code)
    // No option field and no answer field reaches the sink source: an unattested by: user record stays refused.
    const before = fingerprint(NEG)
    for (const opts of [{ source: "chat" }, { provenance: "chat" }, { ...ROOT, source: "chat" }] as unknown as MissionWriteOptions[]) {
      o = await outcome(tx((t) => M.recordDecision(t, NEG, { id: "U8", by: "user", date: "2026-11-23", text: "the person said so" }, opts)))
      expect(o.code).toBe("SESSION_NOT_ATTESTED")
    }
    await ask(NEG, req("D-2", ["3"]))
    const mid = fingerprint(NEG)
    o = await outcome(tx((t) => M.answerDecision(t, NEG, "D-2", { option: "revise", by: "user", decisionId: "U7", via: "chat", provenance: "chat" } as never, ROOT)))
    expect(o.code).toBe("SESSION_NOT_ATTESTED")
    expect(fingerprint(NEG)).toBe(mid)
    expect(before).not.toBe(mid)
    // The attested side with a stray provenance argument: stored, provenance NULL, via 'chat' is never taken from it.
    const ok = await tx((t) => M.answerDecision(t, NEG, "D-2", { option: "revise", by: "user", decisionId: "U7", via: "chat", attested: true, provenance: "chat" } as never, PERSON))
    expect(ok.decision.id).toBe("U7")
    expect(decisionRow(NEG, "U7")!.provenance).toBeNull()
    expect(M.get(NEG)!.mission.decisions!.find((d) => d.id === "U7")!.provenance).toBeUndefined()
    expect(M.getDecisionRequest(NEG, "D-2")!.answer?.via).toBeUndefined()
  })

  test("a chat answer cannot approve a draft (R-04a), and a chat decision cannot approve it either (R-01 rule P)", async () => {
    await ask(NEG, req("D-3", ["4", "5"], { recommended: "approve" }))
    const before = fingerprint(NEG)
    const o = await outcome(fromChat(NEG, "D-3", chat("approve", "setuju, approve rencananya", "msg_neg_3")))
    expect([o.code, o.details.reason]).toEqual(["CHAT_ANSWER_REFUSED", "approval-by-chat"])
    expect(fingerprint(NEG)).toBe(before)
    // A chat decision (a non-approve answer, which chat may give) never approves: rule P refuses it as unattested, even
    // when approve is called from an attested session. Own mission, so no open approval request (R0) answers first.
    const P = "2026-11-23_row105-rule-p"
    await draft(P)
    await ask(P, req("D-1", ["1"]))
    const u = await fromChat(P, "D-1", chat("revise", QUOTE, "msg_neg_p"))
    expect(decisionRow(P, u.decision.id)!.provenance).toBe("chat")
    const a = await outcome(tx((t) => M.approve(t, P, u.decision.id, PERSON)))
    expect([a.code, a.details.reason]).toEqual(["APPROVAL_NEEDS_USER_DECISION", "unattested"])
    expect(M.get(P)!.mission.status).toBe("draft")
  })

  test("a subagent caller is refused at the store; a short quote naming no option is refused; store unchanged", async () => {
    const before = fingerprint(NEG)
    let o = await outcome(fromChat(NEG, "D-3", chat("revise", QUOTE, "msg_neg_4"), { ...ROOT, callerParent: "ses_parent0001" }))
    expect([o.code, o.details.reason]).toEqual(["CHAT_ANSWER_REFUSED", "subagent"])
    o = await outcome(fromChat(NEG, "D-3", chat("revise", "ok", "msg_neg_5")))
    expect([o.code, o.details.reason]).toEqual(["CHAT_ANSWER_REFUSED", "quote-ambiguous"])
    o = await outcome(fromChat(NEG, "D-3", chat("revise", QUOTE, "msg_neg_6", 1)))
    expect([o.code, o.details.reason]).toEqual(["CHAT_ANSWER_REFUSED", "quote-before-request"])
    expect(fingerprint(NEG)).toBe(before)
  })

  test("supersedes withdraws the old request in the same write; overlap without it is refused", async () => {
    const o = await outcome(ask(NEG, req("D-4", ["4"])))
    expect([o.code, o.details.overlap, o.details.fix]).toEqual(["DECISION_REQUEST_OVERLAP", ["D-3"], "supersedes"])
    const r = await ask(NEG, req("D-4", ["4", "5"], { supersedes: ["D-3"] }))
    expect(r.status).toBe("open")
    expect(r.supersedes).toBeUndefined()
    const d3 = M.getDecisionRequest(NEG, "D-3")!
    expect([d3.status, d3.supersededBy]).toEqual(["withdrawn", "D-4"])
    expect(openIds(NEG)).toEqual(["D-4"])
  })

  test("withdraw carries a one-line reason; it can never set supersededBy", async () => {
    const w = await tx((t) => M.withdrawDecision(t, NEG, "D-4", ROOT, "the person changed the question"))
    expect([w.status, w.supersededBy]).toEqual(["withdrawn", undefined])
    const ev = reader().all<{ detail: string }>("SELECT detail FROM mission_event WHERE mission_id = ? AND verb = 'decision' ORDER BY seq DESC LIMIT 1", [NEG])[0]!
    expect(JSON.parse(ev.detail)).toEqual({ request: "D-4", action: "withdraw", reason: "the person changed the question" })
    await ask(NEG, req("D-5", ["6"]))
    const o = await outcome(tx((t) => M.withdrawDecision(t, NEG, "D-5", ROOT, "two\nlines")))
    expect(o.code).toBe("SCHEMA_INVALID")
    expect(openIds(NEG)).toEqual(["D-5"])
  })
})

describe("row 101 request: a 1.3.7 patch refusal carries its details; a 1.3.6 refusal stays as it was", () => {
  test("DONE_WITHOUT_START inside an accepted call has details; STATUS_TRANSITION has none", async () => {
    const R = "2026-11-23_row105-patch-details"
    await draft(R)
    await tx((t) => M.recordDecision(t, R, { id: "C1", by: "controller", date: "2026-11-23", text: "self-approved", autonomous: true }, ROOT))
    await tx((t) => M.approve(t, R, "C1", ROOT))
    const out = await tx((t) => M.updateRows(t, R, [{ id: "1", status: "running" }, { id: "1", status: "done", note: "finished" }, { id: "2", status: "blocked" }], {}, ROOT))
    const [, done, blocked] = out.results
    expect([done!.ok, done!.code]).toEqual([false, "DONE_WITHOUT_START"])
    expect(done!.details).toBeDefined()
    expect(blocked!.ok).toBe(false)
    expect(blocked!.code).not.toBe("DONE_WITHOUT_START")
    expect(blocked!.details).toBeUndefined()
  })
})

describe("two-sided close (an answer from either side closes the request)", () => {
  const TWO = "2026-11-23_row105-two-sided"

  test("chat first: the attested side then finds it closed", async () => {
    await draft(TWO)
    await ask(TWO, req("D-1", ["1"]))
    await fromChat(TWO, "D-1", chat("revise", QUOTE, "msg_two_1"))
    const o = await outcome(attestedAnswer(TWO, "D-1", "approve", "U5"))
    expect([o.code, o.details.status]).toEqual(["DECISION_REQUEST_CLOSED", "answered"])
    expect(openIds(TWO)).toEqual([])
  })

  test("attested first: the chat side then finds it closed", async () => {
    await ask(TWO, req("D-2", ["1"]))
    await attestedAnswer(TWO, "D-2", "revise", "U5")
    const o = await outcome(fromChat(TWO, "D-2", chat("revise", "bitte noch einmal revidieren", "msg_two_2")))
    expect([o.code, o.details.status]).toEqual(["DECISION_REQUEST_CLOSED", "answered"])
    const r = M.getDecisionRequest(TWO, "D-2")!
    expect(r.answer).toEqual({ option: "revise", by: "user", decision: "U5", via: "swarm", attested: true })
    expect(decisionRow(TWO, "U5")!.provenance).toBeNull()
  })
})

describe("T9 replay through the store (spec B2 10.1, matang chain)", () => {
  const MATANG = "2026-11-21_kajian-sa-gsp-matang"

  test("D-1 chat link, D-2 overlap then supersedes, D-3, D-4: one open request; approve refused from chat, attested approve runs", async () => {
    await draft(MATANG)
    await ask(MATANG, req("D-1", ["1", "2"]))
    const link = await fromChat(MATANG, "D-1", chat("revise", QUOTE, "msg_0743"))
    expect(link.decision.text).toBe(`Person in chat (message msg_0743): "${QUOTE}" -> Revise the plan (D-1)`)
    expect(reader().get<S>("SELECT chat_quote_sha256 FROM mission_decision_request WHERE mission_id = ? AND request_id = 'D-1'", [MATANG])!.chat_quote_sha256).toBe(chatQuoteSha256(QUOTE))
    await ask(MATANG, req("D-2", ["1", "2"]))
    // D-1 is answered, so D-2 opens freely; D-3 on the same rows overlaps D-2 until it supersedes it.
    expect((await outcome(ask(MATANG, req("D-3", ["1", "2", "5"])))).code).toBe("DECISION_REQUEST_OVERLAP")
    await ask(MATANG, req("D-3", ["1", "2", "5", "6", "7", "9"], { supersedes: ["D-2"] }))
    await ask(MATANG, req("D-4", ["1", "2", "5", "6", "7", "9"], { supersedes: ["D-3"] }))
    expect(openIds(MATANG)).toEqual(["D-4"])
    expect(["D-2", "D-3"].map((id) => M.getDecisionRequest(MATANG, id)!.supersededBy)).toEqual(["D-3", "D-4"])

    const o = await outcome(fromChat(MATANG, "D-4", chat("approve", "setuju, approve rencananya", "msg_0800")))
    expect([o.code, o.details.reason]).toEqual(["CHAT_ANSWER_REFUSED", "approval-by-chat"])
    const ans = await attestedAnswer(MATANG, "D-4", "approve", "U2")
    expect(ans.released).toEqual(["1", "2", "5", "6", "7", "9"])
    expect(openIds(MATANG)).toEqual([])
    await tx((t) => M.approve(t, MATANG, "U2", PERSON))
    await tx((t) => M.setStatus(t, MATANG, "running", {}, PERSON))
    expect(M.get(MATANG)!.mission.status).toBe("running")
  })

  test("08:24:05 D-5 on a running mission: chat approve-b accepted; R-04b keeps a gate/release request on the card; R-06 reuse refused", async () => {
    await ask(MATANG, req("D-5", ["9", "10"], { options: [opt("approve-a", "Option A"), opt("approve-b", "Option B"), opt("revise")], recommended: "approve-a" }))
    // D-7 (row 3, no overlap) is open before the person writes, so only R-06 stops one message answering both.
    await ask(MATANG, req("D-7", ["3"]))
    const t0 = msgNow()
    const out = await fromChat(MATANG, "D-5", chat("approve-b", "pilih opsi B saja yang lebih aman", "msg_0835", t0))
    expect([out.decision.id, decisionRow(MATANG, out.decision.id)!.provenance]).toEqual(["U3", "chat"])
    expect(openIds(MATANG)).toEqual(["D-7"])
    const before = fingerprint(MATANG)
    const reuse = await outcome(fromChat(MATANG, "D-7", chat("revise", "pilih opsi B saja yang lebih aman", "msg_0835", t0)))
    expect([reuse.code, reuse.details.reason, reuse.details.answered]).toEqual(["CHAT_ANSWER_REFUSED", "quote-reused", "D-5"])
    expect(fingerprint(MATANG)).toBe(before)

    await ask(MATANG, req("D-6", ["11", "12"]))
    const gate = await outcome(fromChat(MATANG, "D-6", chat("approve", "approve the release please", "msg_0840")))
    expect([gate.code, gate.details.reason, gate.details.rows]).toEqual(["CHAT_ANSWER_REFUSED", "gate-by-chat", ["11", "12"]])
    expect(openIds(MATANG)).toEqual(["D-7", "D-6"])
  })
})
