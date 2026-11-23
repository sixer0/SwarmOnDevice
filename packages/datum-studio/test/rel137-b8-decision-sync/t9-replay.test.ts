// Swarm 1.3.7 row 60 (spec B2 2.2-2.3 and 10.1; REC RC-1, RC-12; SEC R-04, R-05, R-06): the B8 store module
// `store/mission/decision-sync.ts` replayed against the T9 fixture `t9_open_requests_vs_chat` (research/02a) plus the
// named negatives. Real SqliteStudioStore over a temp folder. The module is not wired into MissionStore yet (row 105),
// so this file builds the DecisionSyncKernel from the store's private methods. The one place where the double goes
// beyond the 1.3.6 store is `insertDecision(..., "chat")`: it stands in for row 105's change (the sink accepts an
// unattested by: user decision only from source "chat" and writes `provenance = 'chat'`).
// Owed to later rows (not testable from this module): `b8_chat_answer_forged_meta_from_claude_agent_ignored` and
// `b8_userQuote_not_carried_from_initialize` (row 107, tool-table session parsing) and
// `b8_chat_decision_cannot_approve_after_reopen` (rule P in approve-guard.ts, rows 54/92, reopen rows 56/106).
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { isStoreError, type StoreError } from "../../src/store/errors.ts"
import type { StoreTx } from "../../src/store/types.ts"
import type { DecisionOption, MissionRowInput, NewDecisionRequest, NewMission } from "../../src/store/mission/index.ts"
import {
  CHAT_QUOTE_MAX_CHARS,
  CHAT_QUOTE_SHORT_CHARS,
  answerFromChat,
  answerRequest,
  chatQuoteSha256,
  normaliseQuote,
  openRequest,
  overlapOf,
  verifyChatQuote,
  withdrawRequest,
  type ChatAnswer,
  type DecisionSyncKernel,
} from "../../src/store/mission/decision-sync.ts"

const RUN = mkdtempSync(path.join(tmpdir(), "rel137-b8-t9-"))
let tick = 1_800_000_000_000
const store = new SqliteStudioStore()
const M = () => store.missions

// 02a times are local UTC+7 on 2026-11-21.
const at = (hms: string): number => {
  const [h, m, s] = hms.split(":").map(Number)
  return Date.UTC(2026, 10, 21, h! - 7, m!, s!)
}
/** Next transaction's store clock lands on `ms` (+ a few ms for the open-time reads). */
const clockAt = (ms: number) => {
  tick = ms - 1
}

const KINDS: Record<string, string> = { "40": "release", "39": "gate" }
const row = (id: string): MissionRowInput => ({ id, phase: id === "40" ? "release" : "implementation", kind: (KINDS[id] ?? "implementation") as MissionRowInput["kind"], title: `Row ${id}`, agent: KINDS[id] === "gate" ? "controller" : "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const ROWS = Array.from({ length: 40 }, (_, i) => row(String(i + 1)))
const mission = (id: string): NewMission => ({ id, title: `T9 ${id}`, type: "feature-release", owner: "master-controller", project: { dir: path.join(RUN, "project") }, rows: ROWS })

const MATANG = "2026-11-21_kajian-sa-gsp-matang"
const CHAT = "2026-11-21_kajian-sa-gsp-matang-chat"
const V2 = "2026-11-21_kajian-sa-gsp-matang-v2"
const CARRIER = "2026-11-21_t9-carrier"
const EXT = "2026-11-21_t9-extension-draft"

const opt = (id: string, label = id): DecisionOption => ({ id, label, consequence: `${label} chosen` })
const REVISE_APPROVE = [opt("revise", "Revise the plan"), opt("approve", "Approve the plan")]
const req = (id: string, blockingRows: string[], extra: Partial<NewDecisionRequest> = {}): NewDecisionRequest => ({ id, question: `Question ${id}?`, options: REVISE_APPROVE, blockingRows, ...extra })

/** Kernel double over MissionStore privates (row 105 binds the real one). */
const sourceSeen: Array<string | undefined> = []
function kernel(): DecisionSyncKernel {
  const ms = M() as unknown as Record<string, (...a: unknown[]) => unknown> & { host: { outputGate?(): boolean } }
  return {
    openMission: (q, id) => ms.openMission!.call(ms, q, id) as ReturnType<DecisionSyncKernel["openMission"]>,
    getDecisionRequest: (mission, id, q) => M().getDecisionRequest(mission, id, q),
    requestBlocks: (q, mission) => ms.requestBlocks!.call(ms, q, mission) as Map<string, string[]>,
    graph: (q, mission) => ms.graph!.call(ms, q, mission) as ReturnType<DecisionSyncKernel["graph"]>,
    insertDecision: (tx, mission, d, actor, opts, source) => {
      sourceSeen.push(source)
      if (source !== "chat") return void ms.insertDecision!.call(ms, tx, mission, d, actor, opts)
      // Row 105 stand-in: mission_decision rows are immutable (DECISION_IMMUTABLE), so provenance goes into the INSERT.
      if (d.by !== "user") throw new Error("chat source is for by: user decisions only")
      tx.run("INSERT INTO mission_decision (mission_id, decision_id, by, date, text, rows, supersedes, autonomous, time_created, provenance) VALUES (?, ?, 'user', ?, ?, ?, NULL, NULL, ?, 'chat')", [mission, d.id, d.date, d.text, d.rows ? JSON.stringify(d.rows) : null, tx.now])
      ms.event!.call(ms, tx, { mission, verb: "decision", actor, decision: d.id })
    },
    event: (tx, e) => ms.event!.call(ms, tx, e) as void,
    afterWrite: (tx, mission, opts) => ms.afterWrite!.call(ms, tx, mission, opts) as void,
    actorOf: (opts) => ms.actorOf!.call(ms, opts) as string,
    outputGateRequestCheck: () => {
      if (ms.host.outputGate?.() === true) throw new Error("the output gate is off in this test store")
    },
  }
}

const K = () => kernel()
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))

async function refusal(p: Promise<unknown>): Promise<StoreError> {
  try {
    await p
  } catch (e) {
    if (isStoreError(e)) return e
    throw e
  }
  throw new Error("expected a StoreError")
}

const openIds = (m: string) => M().listDecisionRequests(m, { status: "open" }).map((r) => r.id)
const requestRow = (m: string, id: string) => store.missions["r"]().get<Record<string, unknown>>("SELECT * FROM mission_decision_request WHERE mission_id = ? AND request_id = ?", [m, id])!
const decisionRow = (m: string, id: string) => store.missions["r"]().get<Record<string, unknown>>("SELECT * FROM mission_decision WHERE mission_id = ? AND decision_id = ?", [m, id])
const events = (m: string) => store.missions["r"]().all<{ verb: string; detail: string | null; decision_id: string | null }>("SELECT verb, detail, decision_id FROM mission_event WHERE mission_id = ? ORDER BY seq", [m])
const fingerprint = (m: string) => {
  const r = store.missions["r"]()
  return JSON.stringify([
    r.all("SELECT * FROM mission_decision_request WHERE mission_id = ? ORDER BY request_id", [m]),
    r.all("SELECT * FROM mission_decision WHERE mission_id = ? ORDER BY decision_id", [m]),
    r.get("SELECT count(*) AS n FROM mission_event WHERE mission_id = ?", [m]),
  ])
}

// The person's 07:43:52 message (348 chars in the fixture; text redacted there, so a stand-in here).
const MSG_0743 = "Menurut saya 14 baris terlalu pendek untuk kajian ini, tolong revisi rencananya supaya bab analisis dipecah dan ada baris verifikasi."
const QUOTE_40 = "14 baris terlalu pendek untuk kajian ini"
const chatAnswer = (option: string, quote: string, messageID: string, messageTime: number): ChatAnswer => ({ option, quote, messageID, messageTime })

beforeAll(async () => {
  mkdirSync(path.join(RUN, "project"), { recursive: true })
  await store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: () => ++tick })
  clockAt(at("07:39:54"))
  await tx((t) => {
    for (const id of [MATANG, CHAT, V2, CARRIER, EXT]) M().create(t, mission(id), { attested: true })
  })
})
afterAll(async () => {
  await store.close()
  rmSync(RUN, { recursive: true, force: true })
})

describe("normaliseQuote and the quote proof (spec B2 2.3)", () => {
  test("NFC, whitespace runs to one space, trimmed, case kept", () => {
    expect(normaliseQuote("  Ok \n\tRevise  ")).toBe("Ok Revise")
    expect(normaliseQuote("Café")).toBe("Café")
    expect(chatQuoteSha256(" a  b ")).toBe(chatQuoteSha256("a b"))
    expect(chatQuoteSha256("a b")).toMatch(/^[0-9a-f]{64}$/)
    expect(CHAT_QUOTE_SHORT_CHARS).toBe(12)
    expect(CHAT_QUOTE_MAX_CHARS).toBe(500)
  })

  const meta = { messageID: "msg_0743", time: at("07:43:52"), sha256: chatQuoteSha256(QUOTE_40) }
  test("verified quote returns the message id and time from the meta, never from arguments", () => {
    expect(verifyChatQuote({ userQuote: meta }, `  ${QUOTE_40} `)).toEqual({ messageID: "msg_0743", messageTime: at("07:43:52") })
  })
  test("T9 negatives: paraphrase / child session / no meta", () => {
    const reason = (f: () => unknown) => {
      try {
        f()
      } catch (e) {
        if (isStoreError(e, "CHAT_ANSWER_REFUSED")) return e.details?.reason
        throw e
      }
      return "accepted"
    }
    expect(reason(() => verifyChatQuote({ userQuote: meta }, "empat belas baris kurang panjang"))).toBe("quote-mismatch")
    expect(reason(() => verifyChatQuote({ userQuote: meta, callerParent: "ses_root" }, QUOTE_40))).toBe("subagent")
    expect(reason(() => verifyChatQuote({}, QUOTE_40))).toBe("quote-not-verified")
  })
})

describe("T9 chat link (matang, 07:39:55 -> 07:43:52)", () => {
  test("D-1 opens; negatives leave the store unchanged; the 40-char quote answers it as U1 via chat", async () => {
    clockAt(at("07:39:55"))
    await tx((t) => openRequest(K(), t, CHAT, req("D-1", ["1", "2"], { recommended: "approve" }), {}))
    // D-2 (row 3, no overlap) is open before the person writes, so only R-06 can stop one message answering both.
    clockAt(at("07:40:30"))
    await tx((t) => openRequest(K(), t, CHAT, req("D-2", ["3"]), {}))
    const before = fingerprint(CHAT)

    // quote-before-request: the meta's message is older than the request.
    clockAt(at("07:43:53"))
    let e = await refusal(tx((t) => answerFromChat(K(), t, CHAT, "D-1", chatAnswer("revise", QUOTE_40, "msg_0739", at("07:39:00")), {})))
    expect([e.code, e.details?.reason]).toEqual(["CHAT_ANSWER_REFUSED", "quote-before-request"])
    // subagent caller at the store as well (defence in depth beside verifyChatQuote).
    e = await refusal(tx((t) => answerFromChat(K(), t, CHAT, "D-1", chatAnswer("revise", QUOTE_40, "msg_0743", at("07:43:52")), { callerParent: "ses_root" })))
    expect([e.code, e.details?.reason]).toEqual(["CHAT_ANSWER_REFUSED", "subagent"])
    // b8_chat_answer_short_quote_nonrecommended_refused (SEC R-05): "ok" is shorter than 12 chars and names no option.
    e = await refusal(tx((t) => answerFromChat(K(), t, CHAT, "D-1", chatAnswer("revise", "ok", "msg_0743", at("07:43:52")), {})))
    expect([e.code, e.details?.reason]).toEqual(["CHAT_ANSWER_REFUSED", "quote-ambiguous"])
    expect(fingerprint(CHAT)).toBe(before)

    const out = await tx((t) => answerFromChat(K(), t, CHAT, "D-1", chatAnswer("revise", QUOTE_40, "msg_0743", at("07:43:52")), {}))
    expect(out.decision.id).toBe("U1")
    expect(out.decision.by).toBe("user")
    expect(out.decision.text).toBe(`Person in chat (message msg_0743): "${QUOTE_40}" -> Revise the plan (D-1)`)
    const r = requestRow(CHAT, "D-1")
    expect(r.status).toBe("answered")
    expect(r.answered_via).toBe("chat")
    expect(r.answered_attested).toBe(0)
    expect(r.answered_by).toBe("user")
    expect(r.chat_message_id).toBe("msg_0743")
    expect(r.chat_quote_sha256).toBe(chatQuoteSha256(QUOTE_40))
    const ev = events(CHAT).at(-1)!
    expect(JSON.parse(ev.detail!)).toEqual({ request: "D-1", action: "answer", option: "revise", via: "chat", attested: false, message: "msg_0743" })
  })

  test("b8_chat_decision_has_provenance_chat (SEC R-01): the module asks the sink for source chat", () => {
    expect(sourceSeen.at(-1)).toBe("chat")
    expect(decisionRow(CHAT, "U1")!.provenance).toBe("chat")
  })

  test("b8_chat_answer_same_quote_two_requests_refused (SEC R-06, RC-12): one quote answers one request", async () => {
    const before = fingerprint(CHAT)
    clockAt(at("07:44:20"))
    const e = await refusal(tx((t) => answerFromChat(K(), t, CHAT, "D-2", chatAnswer("revise", `  ${QUOTE_40}\n`, "msg_0743", at("07:43:52")), {})))
    expect([e.code, e.details?.reason, e.details?.request]).toEqual(["CHAT_ANSWER_REFUSED", "quote-reused", "D-2"])
    expect(fingerprint(CHAT)).toBe(before)
    // A different message answering D-2 is not a reuse; the next free U id is U2.
    const out = await tx((t) => answerFromChat(K(), t, CHAT, "D-2", chatAnswer("revise", "tolong revisi rencananya", "msg_0744", at("07:44:15")), {}))
    expect(out.decision.id).toBe("U2")
  })

  test("a closed or unknown request is refused before any chat rule", async () => {
    let e = await refusal(tx((t) => answerFromChat(K(), t, CHAT, "D-1", chatAnswer("revise", QUOTE_40, "msg_0743", at("07:43:52")), {})))
    expect(e.code).toBe("DECISION_REQUEST_CLOSED")
    e = await refusal(tx((t) => answerFromChat(K(), t, CHAT, "D-9", chatAnswer("revise", QUOTE_40, "msg_0743", at("07:43:52")), {})))
    expect(e.code).toBe("DECISION_REQUEST_UNKNOWN")
  })
})

describe("T9 replacement chain (matang, 07:39:55 -> 08:36:33)", () => {
  test("07:46:02 D-2 on the same rows without supersedes is DECISION_REQUEST_OVERLAP naming D-1", async () => {
    clockAt(at("07:39:55"))
    await tx((t) => openRequest(K(), t, MATANG, req("D-1", ["1", "2"]), {}))
    clockAt(at("07:46:02"))
    const e = await refusal(tx((t) => openRequest(K(), t, MATANG, req("D-2", ["1", "2"]), {})))
    expect(e.code).toBe("DECISION_REQUEST_OVERLAP")
    expect(e.details).toEqual({ mission: MATANG, request: "D-2", overlap: ["D-1"], fix: "supersedes" })
    expect(openIds(MATANG)).toEqual(["D-1"])
  })

  test("D-2 with supersedes [D-1]: D-1 withdrawn in the same write, superseded_by D-2, event reason superseded", async () => {
    clockAt(at("07:46:02"))
    const out = await tx((t) => openRequest(K(), t, MATANG, req("D-2", ["1", "2"], { supersedes: ["D-1"] }), {}))
    expect(out.superseded).toEqual(["D-1"])
    expect(out.request.status).toBe("open")
    expect(openIds(MATANG)).toEqual(["D-2"])
    const d1 = requestRow(MATANG, "D-1")
    expect([d1.status, d1.superseded_by]).toEqual(["withdrawn", "D-2"])
    const details = events(MATANG).map((e) => (e.detail ? JSON.parse(e.detail) : null)).filter(Boolean)
    expect(details).toContainEqual({ request: "D-1", action: "withdraw", reason: "superseded", by: "D-2" })
    expect(details.at(-1)).toEqual({ request: "D-2", action: "request", blockingRows: ["1", "2"], supersedes: ["D-1"] })
  })

  test("supersedes naming an unknown or closed request is refused with a pointer", async () => {
    let e = await refusal(tx((t) => openRequest(K(), t, MATANG, req("D-3", ["1", "2"], { supersedes: ["D-2", "D-77"] }), {})))
    expect([e.code, e.details?.pointer]).toEqual(["DECISION_REQUEST_UNKNOWN", "/request/supersedes/1"])
    e = await refusal(tx((t) => openRequest(K(), t, MATANG, req("D-3", ["1", "2"], { supersedes: ["D-1"] }), {})))
    expect([e.code, e.details?.pointer]).toEqual(["DECISION_REQUEST_CLOSED", "/request/supersedes/0"])
    e = await refusal(tx((t) => openRequest(K(), t, MATANG, req("D-3", ["1"], { supersedes: ["D-2", "D-2"] }), {})))
    expect(e.code).toBe("SCHEMA_INVALID")
    expect(openIds(MATANG)).toEqual(["D-2"])
  })

  test("07:53:02 D-3 (rows 1,2,25,26,27,36) supersedes D-2; 08:00:28 D-4 supersedes D-3: exactly one open request", async () => {
    clockAt(at("07:53:02"))
    await tx((t) => openRequest(K(), t, MATANG, req("D-3", ["1", "2", "25", "26", "27", "36"], { supersedes: ["D-2"] }), {}))
    expect(openIds(MATANG)).toEqual(["D-3"])
    clockAt(at("08:00:28"))
    await tx((t) => openRequest(K(), t, MATANG, req("D-4", ["1", "2", "25", "26", "27", "36"], { supersedes: ["D-3"] }), {}))
    // The AC point of T9: one open request, not four.
    expect(openIds(MATANG)).toEqual(["D-4"])
    expect(["D-1", "D-2", "D-3"].map((id) => requestRow(MATANG, id).superseded_by)).toEqual(["D-2", "D-3", "D-4"])
  })

  test("SEC R-04a approval-by-chat: an approve option answered from chat on a draft mission is refused", async () => {
    const before = fingerprint(MATANG)
    clockAt(at("08:01:00"))
    const e = await refusal(tx((t) => answerFromChat(K(), t, MATANG, "D-4", chatAnswer("approve", "setuju, approve rencananya", "msg_0800", at("08:00:50")), {})))
    expect([e.code, e.details?.reason]).toEqual(["CHAT_ANSWER_REFUSED", "approval-by-chat"])
    expect(fingerprint(MATANG)).toBe(before)
  })

  test("08:01:26 attested answer D-4 approve closes it (zero open) and approve under it passes", async () => {
    clockAt(at("08:01:26"))
    const out = await tx((t) => answerRequest(K(), t, MATANG, "D-4", { option: "approve", by: "user", decisionId: "U1", via: "swarm", attested: true }, { attested: true }))
    expect(out.request.status).toBe("answered")
    expect(out.released).toEqual(["1", "2", "25", "26", "27", "36"])
    expect(openIds(MATANG)).toEqual([])
    expect(requestRow(MATANG, "D-4").answered_via).toBe("swarm")
    expect(decisionRow(MATANG, "U1")!.provenance).toBeNull()
    clockAt(at("08:03:10"))
    await tx((t) => M().approve(t, MATANG, "U1", { attested: true }))
    await tx((t) => M().setStatus(t, MATANG, "running", {}, { attested: true }))
  })

  test("08:24:05 D-5 (rows 9,10, three options) on a running mission: a verified chat answer approve-b is accepted", async () => {
    clockAt(at("08:24:05"))
    await tx((t) => openRequest(K(), t, MATANG, req("D-5", ["9", "10"], { options: [opt("approve-a", "Option A"), opt("approve-b", "Option B"), opt("revise")], recommended: "approve-a" }), {}))
    clockAt(at("08:36:33"))
    const out = await tx((t) => answerFromChat(K(), t, MATANG, "D-5", chatAnswer("approve-b", "pilih opsi B saja yang lebih aman", "msg_0835", at("08:35:06")), {}))
    expect(out.decision.id).toBe("U2")
    expect(requestRow(MATANG, "D-5").answered_via).toBe("chat")
    expect(openIds(MATANG)).toEqual([])
  })

  test("SEC R-05: a short quote binds to the recommended option or to an option it names", async () => {
    clockAt(at("08:40:00"))
    await tx((t) => openRequest(K(), t, MATANG, req("D-6", ["11"], { options: [opt("approve-a", "Option A"), opt("approve-b", "Option B")], recommended: "approve-a" }), {}))
    clockAt(at("08:41:00"))
    // b8_chat_answer_short_quote_nonrecommended_refused
    const e = await refusal(tx((t) => answerFromChat(K(), t, MATANG, "D-6", chatAnswer("approve-b", "ok", "msg_0840", at("08:40:30")), {})))
    expect([e.code, e.details?.reason]).toEqual(["CHAT_ANSWER_REFUSED", "quote-ambiguous"])
    // "B saja" is short and contains neither the id "approve-b" nor the label "Option B": refused too.
    const e2 = await refusal(tx((t) => answerFromChat(K(), t, MATANG, "D-6", chatAnswer("approve-b", "B saja", "msg_0840", at("08:40:30")), {})))
    expect(e2.details?.reason).toBe("quote-ambiguous")
    // "option b" contains the label "Option B" (case-insensitive) -> binds to approve-b.
    const out = await tx((t) => answerFromChat(K(), t, MATANG, "D-6", chatAnswer("approve-b", "option b", "msg_0841", at("08:40:40")), {}))
    expect(out.request.answer?.option).toBe("approve-b")
    // "ok" binds to the recommended option.
    clockAt(at("08:42:00"))
    await tx((t) => openRequest(K(), t, MATANG, req("D-7", ["12"], { options: [opt("approve-a", "Option A"), opt("approve-b", "Option B")], recommended: "approve-a" }), {}))
    clockAt(at("08:43:00"))
    const ok = await tx((t) => answerFromChat(K(), t, MATANG, "D-7", chatAnswer("approve-a", "ok", "msg_0842", at("08:42:30")), {}))
    expect(ok.request.answer?.option).toBe("approve-a")
  })

  test("b8_chat_answer_gate_row_approve_refused (SEC R-04b): approve from chat on a request blocking a gate/release/publish row", async () => {
    clockAt(at("08:50:00"))
    await tx((t) => openRequest(K(), t, MATANG, req("D-8", ["39", "40"]), {}))
    const before = fingerprint(MATANG)
    clockAt(at("08:51:00"))
    const e = await refusal(tx((t) => answerFromChat(K(), t, MATANG, "D-8", chatAnswer("approve", "approve, lanjut rilis", "msg_0850", at("08:50:30")), {})))
    expect([e.code, e.details?.reason]).toEqual(["CHAT_ANSWER_REFUSED", "gate-by-chat"])
    expect(fingerprint(MATANG)).toBe(before)
    // A non-approve answer on the same request stays allowed (the safe direction).
    const out = await tx((t) => answerFromChat(K(), t, MATANG, "D-8", chatAnswer("revise", "revisi dulu sebelum rilis", "msg_0851", at("08:50:40")), {}))
    expect(out.request.answer?.option).toBe("revise")
  })
})

describe("T9 v2 (09:46:45 / 09:52:22)", () => {
  test("D-1, then D-2 supersedes D-1, attested approve on D-2: D-1 withdrawn, approve passes", async () => {
    clockAt(at("09:46:45"))
    await tx((t) => openRequest(K(), t, V2, req("D-1", ["1", "2"]), {}))
    clockAt(at("09:52:22"))
    await tx((t) => openRequest(K(), t, V2, req("D-2", ["1", "2"], { supersedes: ["D-1"] }), {}))
    clockAt(at("09:52:37"))
    await tx((t) => answerRequest(K(), t, V2, "D-2", { option: "approve", by: "user", decisionId: "U1", via: "swarm", attested: true }, { attested: true }))
    expect(requestRow(V2, "D-1").status).toBe("withdrawn")
    clockAt(at("09:53:00"))
    const r = await tx((t) => M().approve(t, V2, "U1", { attested: true }))
    expect(r.status).toBe("approved")
  })
})

describe("carriers, topics and withdraw", () => {
  const LABELS = "labels_verified document=doc000000000000000000 pids=f1"
  test("a label-check request and a plain request on the same rows open together (no overlap either way)", async () => {
    clockAt(at("10:00:00"))
    await tx((t) => openRequest(K(), t, CARRIER, req("D-1", ["1", "2"]), {}))
    await tx((t) => openRequest(K(), t, CARRIER, req("D-2", ["1", "2"], { context: LABELS, options: [opt("approve"), opt("decline")] }), {}))
    await tx((t) => openRequest(K(), t, CARRIER, req("D-3", ["5"], { context: LABELS, options: [opt("approve"), opt("decline")] }), {}))
    await tx((t) => openRequest(K(), t, CARRIER, req("D-4", ["5"]), {}))
    expect(openIds(CARRIER)).toEqual(["D-1", "D-2", "D-3", "D-4"])
  })

  test("person-only-request: a carrier or topic request is never answered from chat", async () => {
    clockAt(at("10:05:00"))
    const e = await refusal(tx((t) => answerFromChat(K(), t, CARRIER, "D-2", chatAnswer("decline", "tidak, jangan diubah dulu", "msg_1001", at("10:01:00")), {})))
    expect([e.code, e.details?.reason]).toEqual(["CHAT_ANSWER_REFUSED", "person-only-request"])
  })

  test("withdraw with a reason stores the reason in the event; reason is one line of 1-300 chars", async () => {
    clockAt(at("10:10:00"))
    const e = await refusal(tx((t) => withdrawRequest(K(), t, CARRIER, "D-4", {}, { reason: "two\nlines" })))
    expect(e.code).toBe("SCHEMA_INVALID")
    const out = await tx((t) => withdrawRequest(K(), t, CARRIER, "D-4", {}, { reason: "the person changed the question in chat" }))
    expect(out.status).toBe("withdrawn")
    const last = events(CARRIER).at(-1)!
    expect(JSON.parse(last.detail!)).toEqual({ request: "D-4", action: "withdraw", reason: "the person changed the question in chat" })
  })

  test("overlapOf counts only open plain requests that share a row", () => {
    const open = M().listDecisionRequests(CARRIER, { status: "open" })
    expect(overlapOf(open, ["2", "9"])).toEqual(["D-1"])
    expect(overlapOf(open, ["5"])).toEqual([])
  })
})

describe("SEC R-04a in an extension draft", () => {
  test("b3_extension_draft_chat_approve_refused: approve from chat is refused while an extension is open", async () => {
    clockAt(at("11:00:00"))
    // Extension draft state as row 56's reopen leaves it (draft mission with an open mission_extension row).
    await tx((t) => {
      M().recordDecision(t, EXT, { id: "C1", by: "controller", date: "2026-11-21", text: "reopen for revision" })
      t.run(
        "INSERT INTO mission_extension (mission_id, seq, kind, decision_id, reason, prev_approval_decision_id, prev_time_approved, prev_time_closed, time_opened) VALUES (?, 1, 'revise', 'C1', 'revise chapter 3', 'U1', ?, ?, ?)",
        [EXT, at("10:00:00"), at("10:30:00"), t.now],
      )
    })
    clockAt(at("11:01:00"))
    await tx((t) => openRequest(K(), t, EXT, req("D-1", ["1"]), {}))
    clockAt(at("11:02:00"))
    const e = await refusal(tx((t) => answerFromChat(K(), t, EXT, "D-1", chatAnswer("approve", "approve the extended plan", "msg_1101", at("11:01:30")), {})))
    expect([e.code, e.details?.reason]).toEqual(["CHAT_ANSWER_REFUSED", "approval-by-chat"])
  })
})
