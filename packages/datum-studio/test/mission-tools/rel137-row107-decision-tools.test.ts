// 1.3.7 row 107 (B8 tool surface, spec B2 2.3-2.4 and 4.3; SEC R-01, R-04..R-07, R-09, R-10; MCP writer 3 of 6):
// studio_mission_request_decision and studio_mission_answer_decision as they live in decision-tools.ts, driven through
// the TOOL surface (missionTools().call) with the host session built by tool-table `sessionForCall` from the call's
// `_meta`, exactly as mcp-server.ts builds it. No server, no port.
//
// Negatives first (R-17): forged `_meta` cannot attest or verify a quote, a userQuote never rides along from the
// initialize session, a chat answer cannot approve a draft or change a revision letter, a short quote binds only to the
// recommended or named option, one quote answers one request, gate/release/publish blockers refuse chat approvals.
// Then the T9 replay (02a, matang + v2) through the tools, ending with one open request, and T11 through the
// `request.docRevIssue` shorthand.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { StoreTx } from "../../src/store/types.ts"
import { chatQuoteSha256 } from "../../src/store/mission/decision-sync.ts"
import { missionTools } from "../../src/mcp-host/mission/mission-tools.ts"
import { MISSION_TOOL_NAMES } from "../../src/mcp-host/mission/schemas.ts"
import { sessionForCall, USER_QUOTE_META, type HostToolSession } from "../../src/mcp-host/tool-table.ts"
import { provenSession } from "../_rel138-caller-proof.ts"
import { closeStores, openStore, PASS, row as seedRow, seedDocument, seedOutput, seedRecord, U1, type Tx } from "../mc5-row-close-gate/_seed.ts"
import { newId } from "../../src/store/index.ts"

/** A `document` mission approved by U1 with row 1 running (as _seed `mission`, with a checkable output: row 100 PV-09). */
async function seedMission(s: SqliteStudioStore, id: string): Promise<void> {
  const doc = { id, title: `Mission ${id}`, type: "document", owner: "master-controller", project: { dir: PROJECT }, rows: [seedRow("1", { output: `docs/${id}/05_draft/kajian.md` })], decisions: [U1] }
  await s.transaction(async (t) => void s.missions.create(t, doc as never, { attested: true }))
  await s.transaction(async (t) => void s.missions.approve(t, id, "U1"))
  await s.transaction(async (t) => void s.missions.updateRows(t, id, [{ id: "1", status: "running" as const }]))
}

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-row107-"))
const PROJECT = path.join(RUN, "project")
mkdirSync(PROJECT, { recursive: true })
let tick = Date.parse("2026-11-21T07:39:00Z")
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: () => ++tick })
afterAll(async () => {
  await store.close()
  await closeStores()
  rmSync(RUN, { recursive: true, force: true })
})
const M = store.missions

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const tools = missionTools(store, { log: () => {} })
const tool = (name: string) => tools.find((t) => t.name === name)!
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))

/** The MCP session of the Swarm root as initialize opened it (not attested: no Mission Control key). */
const BASE: HostToolSession = { sessionId: "mcp-107-root", agentId: "swarm", fileRoot: PROJECT, callerSession: "ses_0123456789abROOT0107aaaaaa" }
/** A Swarm root call: the session of one tools/call, from its `_meta` (sessionForCall, as mcp-server.ts does). */
// 1.3.8 row 90 (R-16): userQuote and the autonomous mark are read only on a proven call; Swarm's calls are signed here.
const swarm = (meta: S = {}) => provenSession(BASE, { "studio/autonomous": true, ...meta })
/** The Mission Control panel in the Swarm app (initialize carried the per-launch key). */
const MC: HostToolSession = { sessionId: "mcp-107-mc", agentId: "mission-control", fileRoot: PROJECT, attested: true }
/** The `_meta` Swarm's OC side attaches when the quote is found in the person's message (row 109b, chatQuoteMeta). */
const quoteMeta = (messageID: string, time: number, quote: string) => ({ [USER_QUOTE_META]: { messageID, time, sha256: chatQuoteSha256(quote) } })

const call = async (name: string, args: S, s: HostToolSession = swarm()) => {
  const r = (await tool(name).call(args, s)) as { structuredContent: S; content: Array<{ text: string }>; isError?: boolean }
  return { sc: r.structuredContent, text: r.content[0]!.text, isError: r.isError === true }
}
const opt = (id: string, label = id) => ({ id, label, consequence: `${label} chosen` })
const REVISE_APPROVE = [opt("revise", "Revise the plan"), opt("approve", "Approve the plan")]
const request = (m: string, req: S, s?: HostToolSession) => call("studio_mission_request_decision", { mission: m, request: req }, s)
const ask = (m: string, id: string, blockingRows: string[], extra: S = {}, s?: HostToolSession) => request(m, { id, question: `Question ${id}?`, options: REVISE_APPROVE, blockingRows, ...extra }, s)
const answer = (m: string, args: S, s?: HostToolSession) => call("studio_mission_answer_decision", { mission: m, ...args }, s)
/** The person's chat words, linked by the root agent: via chat, quote, verified meta of a message written now. */
const chatAnswer = (m: string, req: string, option: string, quote: string, messageID: string, extra: S = {}, time = tick + 1) =>
  answer(m, { request: req, option, by: "user", via: "chat", quote, ...extra }, swarm(quoteMeta(messageID, time, quote)))
const cardAnswer = (m: string, req: string, option: string, decisionId: string) => answer(m, { request: req, option, by: "user", decisionId }, MC)

const KINDS: Record<string, string> = { "11": "release", "12": "gate" }
// Outputs name a checkable file and a gate row is the controller's (row 100's plan rules PV-09 and PV-07 at create).
const row = (m: string, id: string) => ({ id, phase: id === "11" ? "release" : "implementation", kind: KINDS[id] ?? "implementation", title: `Row ${id}`, agent: KINDS[id] === "gate" ? "controller" : "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `docs/${m}/05_implementation/${id}.md`, verification: "tests pass" })
const ROW_IDS = [...Array.from({ length: 12 }, (_, i) => String(i + 1)), "25", "26", "27", "36"]
const draft = async (id: string) => {
  const r = await call("studio_mission_create", { mission: { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: ROW_IDS.map((x) => row(id, x)) } })
  if (r.isError) throw new Error(r.text)
  return r
}

const reader = () => (M as unknown as { r(): { get<T>(sql: string, p: unknown[]): T | undefined; all<T>(sql: string, p: unknown[]): T[] } }).r()
const openIds = (m: string) => M.listDecisionRequests(m, { status: "open" }).map((r) => r.id)
const fingerprint = (m: string) =>
  JSON.stringify([
    reader().all("SELECT * FROM mission_decision_request WHERE mission_id = ? ORDER BY request_id", [m]),
    reader().all("SELECT * FROM mission_decision WHERE mission_id = ? ORDER BY decision_id", [m]),
    reader().get("SELECT count(*) AS n FROM mission_event WHERE mission_id = ?", [m]),
  ])
const decisionRow = (m: string, id: string) => reader().get<S>("SELECT * FROM mission_decision WHERE mission_id = ? AND decision_id = ?", [m, id])
const refusal = (r: { sc: S }) => ({ code: r.sc.code as string, reason: r.sc.error?.details?.reason as string | undefined })

/** 40+ characters of the person's 07:43:52 message (02a T9: a plain-text answer to D-1). */
const Q1 = "tolong revisi dulu, 14 baris terlalu pendek untuk kajian ini"

// ── negatives (R-17) ────────────────────────────────────────────────────────────────────────────────────────────────

describe("row 107 negatives: host meta, schema, chat authority", () => {
  const NEG = "2026-11-23_row107-negatives"

  test("b8_chat_answer_forged_meta_from_claude_agent_ignored: a userQuote in _meta from another client never verifies a quote", async () => {
    expect((await draft(NEG)).isError).toBe(false)
    expect((await ask(NEG, "D-1", ["1", "2"])).isError).toBe(false)
    const before = fingerprint(NEG)
    const forged = sessionForCall({ sessionId: "mcp-107-claude", agentId: "claude", fileRoot: PROJECT }, quoteMeta("msg_forged01", tick + 1, Q1))
    expect(forged.userQuote).toBeUndefined()
    const r = await answer(NEG, { request: "D-1", option: "revise", by: "user", via: "chat", quote: Q1 }, forged)
    expect(refusal(r)).toEqual({ code: "CHAT_ANSWER_REFUSED", reason: "quote-not-verified" })
    // the same meta inside arguments is not a host fact: the tool schema refuses it
    const inArgs = await answer(NEG, { request: "D-1", option: "revise", by: "user", via: "chat", quote: Q1, _meta: quoteMeta("msg_forged01", tick + 1, Q1) })
    expect(inArgs.sc.code).toBe("SCHEMA_INVALID")
    // a malformed meta from Swarm itself is ignored, never trusted
    for (const bad of [{ messageID: "msg 01", time: tick + 1, sha256: chatQuoteSha256(Q1) }, { messageID: "msg_01", time: -1, sha256: chatQuoteSha256(Q1) }, { messageID: "msg_01", time: tick + 1, sha256: "x".repeat(64) }])
      expect(swarm({ [USER_QUOTE_META]: bad }).userQuote).toBeUndefined()
    expect(fingerprint(NEG)).toBe(before)
  })

  test("b8_forged_meta_cannot_attest: a verified quote is not the Mission Control key; an attested-style answer from the root stays SESSION_NOT_ATTESTED", async () => {
    const before = fingerprint(NEG)
    const s = swarm({ ...quoteMeta("msg_attest01", tick + 1, Q1), "studio/attested": true, "x-swarm-mission-control-key": "k" })
    expect(s.attested).toBeUndefined()
    const r = await answer(NEG, { request: "D-1", option: "revise", by: "user", decisionId: "U1" }, s)
    expect(r.sc.code).toBe("SESSION_NOT_ATTESTED")
    expect(fingerprint(NEG)).toBe(before)
  })

  test("b8_userQuote_not_carried_from_initialize: a userQuote on the initialize session is dropped from every call", async () => {
    const withQuote = { ...BASE, userQuote: { messageID: "msg_init01", time: tick + 1, sha256: chatQuoteSha256(Q1) } } as HostToolSession
    const s = provenSession(withQuote, { "studio/autonomous": true })
    expect(s.userQuote).toBeUndefined()
    const before = fingerprint(NEG)
    const r = await answer(NEG, { request: "D-1", option: "revise", by: "user", via: "chat", quote: Q1 }, s)
    expect(refusal(r)).toEqual({ code: "CHAT_ANSWER_REFUSED", reason: "quote-not-verified" })
    expect(fingerprint(NEG)).toBe(before)
    // per call: the next call's own meta is read, the previous call's is not kept
    const first = provenSession(BASE, quoteMeta("msg_call01", tick + 1, Q1))
    expect(first.userQuote?.messageID).toBe("msg_call01")
    expect(sessionForCall(first, {}).userQuote).toBeUndefined()
  })

  test("chat answer: subagent, mismatch, before-request, no meta; each refused before any write", async () => {
    const before = fingerprint(NEG)
    const child = swarm({ ...quoteMeta("msg_child01", tick + 1, Q1), "studio/callerParent": "ses_0123456789abROOT0107aaaaaa" })
    expect(refusal(await answer(NEG, { request: "D-1", option: "revise", by: "user", via: "chat", quote: Q1 }, child))).toEqual({ code: "CHAT_ANSWER_REFUSED", reason: "subagent" })
    expect(refusal(await answer(NEG, { request: "D-1", option: "revise", by: "user", via: "chat", quote: "please revise, the rows are too short" }, swarm(quoteMeta("msg_para01", tick + 1, Q1))))).toEqual({ code: "CHAT_ANSWER_REFUSED", reason: "quote-mismatch" })
    expect(refusal(await chatAnswer(NEG, "D-1", "revise", Q1, "msg_old01", {}, Date.parse("2026-11-21T07:00:00Z")))).toEqual({ code: "CHAT_ANSWER_REFUSED", reason: "quote-before-request" })
    expect(refusal(await answer(NEG, { request: "D-1", option: "revise", by: "user", via: "chat", quote: Q1 }))).toEqual({ code: "CHAT_ANSWER_REFUSED", reason: "quote-not-verified" })
    // dryRun of an accepted chat answer stores nothing
    const dry = await chatAnswer(NEG, "D-1", "revise", Q1, "msg_dry01", { dryRun: true })
    expect(dry.isError).toBe(false)
    expect(dry.text).toContain("dryRun")
    expect(fingerprint(NEG)).toBe(before)
  })

  test("schema: via chat takes no decisionId or text and needs by user and a quote; reason only with withdraw; quote only with via chat", async () => {
    const before = fingerprint(NEG)
    const s = swarm(quoteMeta("msg_schema01", tick + 1, Q1))
    const cases: Array<[S, string[]]> = [
      [{ option: "revise", by: "user", via: "chat", quote: Q1, decisionId: "U1" }, ["decisionId"]],
      [{ option: "revise", by: "user", via: "chat", quote: Q1, text: "the person said revise" }, ["text"]],
      [{ option: "revise", by: "controller", via: "chat", quote: Q1 }, ["by"]],
      [{ option: "revise", by: "user", via: "chat" }, ["quote"]],
      [{ withdraw: true, via: "chat", quote: Q1 }, ["via", "quote"]],
      [{ option: "revise", by: "controller", decisionId: "C1", reason: "replaced" }, ["reason"]],
      [{ option: "revise", by: "controller", decisionId: "C1", quote: Q1 }, ["quote"]],
    ]
    for (const [args, fields] of cases) {
      const r = await answer(NEG, { request: "D-1", ...args }, s)
      expect(r.sc.code).toBe("SCHEMA_INVALID")
      expect(JSON.stringify(r.sc.error.details)).toContain(fields[0]!)
    }
    for (const bad of [{ via: "swarm" }, { quote: "" }, { quote: "x".repeat(501) }, { withdraw: true, reason: "x".repeat(301) }]) {
      expect((await answer(NEG, { request: "D-1", option: "revise", by: "user", ...bad }, s)).sc.code).toBe("SCHEMA_INVALID")
    }
    expect(fingerprint(NEG)).toBe(before)
  })

  test("b8_chat_answer_cannot_approve_draft (SEC R-04a): a verified quote naming approve on a draft mission is refused", async () => {
    const before = fingerprint(NEG)
    const q = "approve the plan, it is good as it is now"
    expect(refusal(await chatAnswer(NEG, "D-1", "approve", q, "msg_appr01"))).toEqual({ code: "CHAT_ANSWER_REFUSED", reason: "approval-by-chat" })
    expect(fingerprint(NEG)).toBe(before)
  })

  test("request schema: supersedes and docRevIssue shapes are checked at the tool", async () => {
    for (const bad of [{ supersedes: [] }, { supersedes: ["X-1"] }, { supersedes: ["D-1", "D-1"] }, { supersedes: Array.from({ length: 9 }, (_, i) => `D-${i + 1}`) }]) {
      const r = await ask(NEG, "D-9", ["3"], bad)
      expect(r.sc.code).toBe("SCHEMA_INVALID")
    }
    for (const bad of [{ letter: "A" }, { letter: "b" }, { letter: "B", document: "../x" }, { letter: "B", extra: 1 }, {}]) {
      expect((await request(NEG, { docRevIssue: bad })).sc.code).toBe("SCHEMA_INVALID")
    }
    // the shorthand carries no agent text: any other request field beside it is refused
    const mixed = await request(NEG, { docRevIssue: { letter: "B" }, question: "Rev B?" })
    expect(mixed.sc.code).toBe("SCHEMA_INVALID")
    expect(JSON.stringify(mixed.sc.error.details)).toContain("question")
    expect(openIds(NEG)).toEqual(["D-1"])
  })
})

// ── T9 replay through the tools (02a T9; spec B2 10.1) ──────────────────────────────────────────────────────────────

describe("row 107 T9 replay (matang, v2) through studio_mission_* tools", () => {
  const MATANG = "2026-11-21_kajian-sa-gsp-matang"
  const V2 = "2026-11-21_kajian-sa-gsp-matang-v2"

  test("matang: chat link, overlap, supersedes chain, no chat approval, card approval, branch choice from chat, gate, short quote, reuse; ends with one open request", async () => {
    expect((await draft(MATANG)).isError).toBe(false)
    // 07:39:55 D-1 rows [1,2]
    expect((await ask(MATANG, "D-1", ["1", "2"])).isError).toBe(false)
    // 07:43:52 the person answers D-1 in chat; the root links it (verbatim quote, verified meta)
    const u1 = await chatAnswer(MATANG, "D-1", "revise", Q1, "msg_0743520001")
    expect(u1.isError).toBe(false)
    expect(u1.sc.decision).toMatchObject({ id: "U1", by: "user" })
    expect(u1.text).toContain("answered revise from chat -> U1")
    expect(u1.sc.request).toMatchObject({ status: "answered", answer: { option: "revise", via: "chat", attested: false, message: "msg_0743520001" } })
    expect(decisionRow(MATANG, "U1")).toMatchObject({ by: "user", provenance: "chat" })
    expect(String(decisionRow(MATANG, "U1")!.text)).toContain(`"${Q1}" -> Revise the plan (D-1)`)
    // 07:46:02 D-2 rows [1,2]
    expect((await ask(MATANG, "D-2", ["1", "2"])).isError).toBe(false)
    // 07:53:02 D-3 rows [1,2,25,26,27,36] without supersedes: refused with the overlap and the hint
    const overlap = await ask(MATANG, "D-3", ["1", "2", "25", "26", "27", "36"])
    expect(overlap.sc).toMatchObject({ code: "DECISION_REQUEST_OVERLAP", error: { details: { overlap: ["D-2"], fix: "supersedes" } } })
    expect(overlap.sc.next).toContain("supersedes")
    // with supersedes: D-2 withdrawn in the same call
    const d3 = await ask(MATANG, "D-3", ["1", "2", "25", "26", "27", "36"], { supersedes: ["D-2"] })
    expect(d3.isError).toBe(false)
    expect(d3.text).toContain("withdrew D-2 (superseded)")
    expect(d3.sc.superseded).toEqual(["D-2"])
    // 08:00:28 D-4 supersedes D-3 -> exactly one open request (the T9 AC point)
    expect((await ask(MATANG, "D-4", ["1", "2", "25", "26", "27", "36"], { supersedes: ["D-3"] })).isError).toBe(false)
    expect(openIds(MATANG)).toEqual(["D-4"])
    expect(M.getDecisionRequest(MATANG, "D-2")).toMatchObject({ status: "withdrawn", supersededBy: "D-3" })
    expect(M.getDecisionRequest(MATANG, "D-3")).toMatchObject({ status: "withdrawn", supersededBy: "D-4" })
    // superseding a closed or unknown request
    expect((await ask(MATANG, "D-9", ["3"], { supersedes: ["D-2"] })).sc).toMatchObject({ code: "DECISION_REQUEST_CLOSED", error: { details: { pointer: "/request/supersedes/0" } } })
    expect((await ask(MATANG, "D-9", ["3"], { supersedes: ["D-77"] })).sc.code).toBe("DECISION_REQUEST_UNKNOWN")
    // the chat cannot approve D-4 (mission draft)
    const before = fingerprint(MATANG)
    expect(refusal(await chatAnswer(MATANG, "D-4", "approve", "ok approve the plan as it stands", "msg_0800590001"))).toEqual({ code: "CHAT_ANSWER_REFUSED", reason: "approval-by-chat" })
    expect(fingerprint(MATANG)).toBe(before)
    // 08:01:26 the person approves on the card; the root approves under it and starts the mission
    const u2 = await cardAnswer(MATANG, "D-4", "approve", "U2")
    expect(u2.isError).toBe(false)
    expect(openIds(MATANG)).toEqual([])
    expect((await call("studio_mission_approve", { mission: MATANG, decision: "U2" })).isError).toBe(false)
    expect((await call("studio_mission_set_status", { mission: MATANG, to: "running" })).isError).toBe(false)
    // 08:24:05 D-5 rows [9,10], 3 options; the person's chat choice approve-b is a branch choice, accepted from chat
    expect((await ask(MATANG, "D-5", ["9", "10"], { options: [opt("approve-a", "Option A"), opt("approve-b", "Option B"), opt("approve-c", "Option C")] })).isError).toBe(false)
    const Q5 = "pilih opsi B saja, yang paling aman"
    const u3 = await chatAnswer(MATANG, "D-5", "approve-b", Q5, "msg_0836330001")
    expect(u3.isError).toBe(false)
    expect(u3.sc.decision.id).toBe("U3")
    expect(decisionRow(MATANG, "U3")!.provenance).toBe("chat")
    // a chat decision never approves (R-01): approve with U3 is refused unattested
    // (the mission is running already; the store's rule P is row 54's, asserted in row 105)
    // D-6 blocks the release row 11 and the gate row 12: an approve answer from chat is refused (R-04b)
    expect((await ask(MATANG, "D-6", ["11", "12"])).isError).toBe(false)
    const gate = await chatAnswer(MATANG, "D-6", "approve", "approve the release now please", "msg_0900000001")
    expect(gate.sc).toMatchObject({ code: "CHAT_ANSWER_REFUSED", error: { details: { reason: "gate-by-chat", rows: ["11", "12"] } } })
    // D-7 rows [3], recommended keep: a short "ok" binds only to keep or a named option (R-05)
    expect((await ask(MATANG, "D-7", ["3"], { options: [opt("revise", "Revise"), opt("keep", "Keep")], recommended: "keep" })).isError).toBe(false)
    expect(refusal(await chatAnswer(MATANG, "D-7", "revise", "ok", "msg_0901000001"))).toEqual({ code: "CHAT_ANSWER_REFUSED", reason: "quote-ambiguous" })
    // one quote answers one request (R-06): D-5's message and words cannot answer D-7
    const reused = await chatAnswer(MATANG, "D-7", "keep", Q5, "msg_0836330001")
    expect(reused.sc).toMatchObject({ code: "CHAT_ANSWER_REFUSED", error: { details: { reason: "quote-reused", answered: "D-5" } } })
    // the person changed the question: withdraw D-7 with a reason (one line, in the event)
    const w = await answer(MATANG, { request: "D-7", withdraw: true, reason: "the person asked a different question" })
    expect(w.isError).toBe(false)
    expect(w.text).toContain("withdrawn: the person asked a different question")
    const ev = M.listEvents(MATANG).filter((e) => (e.detail as S | undefined)?.request === "D-7" && (e.detail as S).action === "withdraw")
    expect(ev.map((e) => (e.detail as S).reason)).toEqual(["the person asked a different question"])
    // the end state: one open request (D-6, the person's sign-off on the card)
    expect(openIds(MATANG)).toEqual(["D-6"])
  })

  test("v2: D-2 supersedes D-1, the card approves D-2, approve under U2 passes (B1 negative control)", async () => {
    expect((await draft(V2)).isError).toBe(false)
    expect((await ask(V2, "D-1", ["1", "2"])).isError).toBe(false)
    expect((await ask(V2, "D-2", ["1", "2"], { supersedes: ["D-1"] })).isError).toBe(false)
    expect(M.getDecisionRequest(V2, "D-1")).toMatchObject({ status: "withdrawn", supersededBy: "D-2" })
    expect((await cardAnswer(V2, "D-2", "approve", "U1")).isError).toBe(false)
    expect((await call("studio_mission_approve", { mission: V2, decision: "U1" })).isError).toBe(false)
    expect(openIds(V2)).toEqual([])
  })

  test("tool order and descriptions: the decision tools keep their slots, place stays last, descriptions within the 450 cap", () => {
    expect(tools.map((t) => t.name)).toEqual([...MISSION_TOOL_NAMES])
    for (const n of ["studio_mission_request_decision", "studio_mission_answer_decision"]) expect(tool(n).description.length).toBeLessThanOrEqual(450)
    expect(tool("studio_mission_request_decision").description).toContain("supersedes")
    expect(tool("studio_mission_request_decision").description).toContain("docRevIssue")
    expect(tool("studio_mission_answer_decision").description).toContain("via chat")
  })
})

// ── T11 through the docRevIssue shorthand (02a T11; spec B2 4.3) ───────────────────────────────────────────────────

describe("row 107 T11 replay through request.docRevIssue", () => {
  const MATANG = "2026-11-21_kajian-sa-gsp-matang"
  const REV_B = "2026-11-21_kajian-sa-gsp-matang-rev-b"
  const REV_C = "2026-11-21_kajian-sa-gsp-matang-rev-c"

  function appendRevision(t: Tx, documentId: string, letter: string, issued: boolean): number {
    const cur = Number(t.get<{ n: number }>("SELECT current_revision_no AS n FROM document WHERE id = ?", [documentId])!.n)
    const v = String(t.get<{ v: string }>("SELECT template_version_id AS v FROM revision WHERE document_id = ? AND revision_no = ?", [documentId, cur])!.v)
    const id = newId()
    t.run(
      `INSERT INTO revision (id, document_id, revision_no, parent_revision_no, template_version_id, snapshot, snapshot_sha256, input_sha256, doc_rev, change_what, change_why, change_impact, release_status, created_by, time_created)
       VALUES (?, ?, ?, ?, ?, '{}', ?, ?, ?, 'w', 'y', 'i', ?, 'swarm', ?)`,
      [id, documentId, cur + 1, cur, v, "d".repeat(64), "e".repeat(64), letter, issued ? "PASS" : "PENDING", Date.now() + cur],
    )
    t.run("UPDATE document SET current_revision_no = ? WHERE id = ?", [cur + 1, documentId])
    if (issued) seedRecord(t, seedOutput(t, "/nonexistent", { documentId, revisionId: id }, { format: "PDF", file: false }), { revisionId: id }, PASS)
    return cur + 1
  }

  test("rev-b files Rev B by the shorthand (parent authority), a replay reuses it, chat and controller answers never change the letter; a context-line request sets the target", async () => {
    const s11 = await openStore("rel137-row107-t11", false)
    const t11 = missionTools(s11, { log: () => {} })
    const c11 = async (name: string, args: S, s: HostToolSession = swarm()) => {
      const r = (await t11.find((t) => t.name === name)!.call(args, s)) as { structuredContent: S; content: Array<{ text: string }>; isError?: boolean }
      return { sc: r.structuredContent, text: r.content[0]!.text, isError: r.isError === true }
    }
    const letterOf = (documentId: string) =>
      s11.transaction(async (t) => t.get<{ l: string }>("SELECT r.doc_rev AS l FROM document d JOIN revision r ON r.document_id = d.id AND r.revision_no = d.current_revision_no WHERE d.id = ?", [documentId])!.l)
    const targetOf = (m: string) => s11.transaction(async (t) => t.get<{ r: string | null }>("SELECT target_rev AS r FROM mission WHERE id = ?", [m])!.r)
    const createdOf = (m: string, r: string) => s11.transaction(async (t) => Number(t.get<{ c: number }>("SELECT time_created AS c FROM mission_decision_request WHERE mission_id = ? AND request_id = ?", [m, r])!.c))

    await seedMission(s11, MATANG)
    const d058 = await s11.transaction(async (t) => {
      const d = seedDocument(t, { mission: MATANG, docKey: "row-1-kajian-sa-gsp", revs: 1, revisionNo: 103 })
      appendRevision(t, d.documentId, "A", true)
      return d.documentId
    })
    // row 1's declared output, written after the row started (the _seed clock runs in 2027, so the mtime is set past it)
    const out = path.join(PROJECT, "docs", MATANG, "05_draft", "kajian.md")
    mkdirSync(path.dirname(out), { recursive: true })
    writeFileSync(out, "kajian\n")
    utimesSync(out, 1_900_000_000, 1_900_000_000)
    await s11.transaction(async (t) => void s11.missions.updateRows(t, MATANG, [{ id: "1", status: "done" as const, note: "kajian rendered and verified at Rev A" }]))
    await s11.transaction(async (t) => void s11.missions.setStatus(t, MATANG, "done"))
    for (const m of [REV_B, REV_C]) {
      await seedMission(s11, m)
      await s11.transaction(async (t) => void t.run("UPDATE mission SET parent_id = ? WHERE id = ?", [MATANG, m]))
    }

    // dryRun files nothing and sets no target
    const dry = await c11("studio_mission_request_decision", { mission: REV_B, request: { docRevIssue: { letter: "B" } }, dryRun: true })
    expect(dry.isError).toBe(false)
    expect(await targetOf(REV_B)).toBeNull()
    // "naikkan ke Rev B": one call, request A -> B filed, target B, in one write
    const filed = await c11("studio_mission_request_decision", { mission: REV_B, request: { docRevIssue: { letter: "B" } } })
    expect(filed.isError).toBe(false)
    expect(filed.sc.docRevIssue).toMatchObject({ filed: true, documentId: d058, from: "A", to: "B", targetRev: "B" })
    const req = filed.sc.docRevIssue.request.id as string
    expect(filed.text).toStartWith(`Revision letter B asked: opened ${req} (document ${d058}, A -> B)`)
    expect(await targetOf(REV_B)).toBe("B")
    // a replayed message reuses the open request
    const again = await c11("studio_mission_request_decision", { mission: REV_B, request: { docRevIssue: { letter: "B", document: d058 } } })
    expect(again.sc.docRevIssue).toMatchObject({ filed: true, reused: true, request: { id: req } })
    // A is never an asked letter (the tool schema: B-Z)
    expect((await c11("studio_mission_request_decision", { mission: REV_B, request: { docRevIssue: { letter: "A" } } })).sc.code).toBe("SCHEMA_INVALID")

    // a chat answer never changes the letter (SEC R-01, via passed to withDocRevIssue), nor does the controller
    const q = "ya naikkan ke Rev B sekarang juga"
    const t0 = (await createdOf(REV_B, req)) + 1
    const chat = await c11("studio_mission_answer_decision", { mission: REV_B, request: req, option: "approve", by: "user", via: "chat", quote: q }, swarm(quoteMeta("msg_1308110001", t0, q)))
    expect(chat.sc.code).toBe("DOC_REV_PERSON_ONLY")
    const ctrl = await c11("studio_mission_answer_decision", { mission: REV_B, request: req, option: "approve", by: "controller", decisionId: "C9" })
    expect(ctrl.sc.code).toBe("DOC_REV_PERSON_ONLY")
    // even an attested session's chat-shaped answer is refused (the call's via, not only the session)
    const attestedChat = await c11("studio_mission_answer_decision", { mission: REV_B, request: req, option: "approve", by: "user", via: "chat", quote: q }, { ...MC, userQuote: { messageID: "msg_1308110002", time: t0, sha256: chatQuoteSha256(q) } })
    expect(attestedChat.sc.code).toBe("DOC_REV_PERSON_ONLY")
    expect(await letterOf(d058)).toBe("A")
    expect(s11.missions.getDecisionRequest(REV_B, req)!.status).toBe("open")

    // rev-c sends the context line itself: the target follows the request's `to` in the same write
    const ctx = filed.sc.docRevIssue.request.context as string
    const line = await c11("studio_mission_request_decision", { mission: REV_C, request: { id: "D-1", question: "Rev B?", context: ctx, options: [opt("approve", "Setujui Rev B"), opt("decline", "Tetap Rev A")] } })
    expect(line.isError).toBe(false)
    expect(line.text).toContain("target Rev B")
    expect(await targetOf(REV_C)).toBe("B")
  })
})
