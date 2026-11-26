// 1.3.9 row 136 (CONSENT T2, section 5 and 8; 04a R1; reconciliation C-16): the turn-facts ask line tells the agent to
// ask in its reply and end the turn, `backfillAsking` reports from the producer's memory whether the root session's
// last historical-data status was `ask` (read by the question tool, row 73), and `isBackfillAskLine` is the one
// ASK_HEAD + ASK_BODY check the newest-ask-line anchor uses (row 72).
import { beforeEach, describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { MissionFacts } from "../../src/session/mission-facts"

const run = <A>(effect: Effect.Effect<A>) => Effect.runPromise(effect)

/** CONSENT T2, written out in full so a drift in any word is caught. */
const T2_ASK_14 =
  "Historical data: 14 files in this project hold raw data (37 tables, about 2140 rows) that is not in the project " +
  "database. Before any mission work, ask the person once, in your reply and in plain words, whether to move all of it " +
  'into the database, and end your turn. Record their reply with studio_data_backfill {action: "answer", quote: their ' +
  "exact words}; never answer for them. A yes only drafts the mission; the person approves it on the card."

type Reply = MissionFacts.StudioCallResult
const ok = (data: Record<string, unknown>): Reply => ({ ok: true, data: { ok: true, ...data } })
const askReply = ok({ state: "ask", scan: { files: 14, tables: 37, rows: 2140, truncated: false } })
const pendingReply = ok({ state: "pending", mission: { id: "2026-11-26_backfill_vendor_study", status: "draft" } })

const stub = (replies: Reply[]): MissionFacts.RevAskCall => () =>
  Effect.succeed(replies.length > 1 ? replies.shift()! : replies[0]!)

beforeEach(() => MissionFacts.backfillReset())

describe("rel139 row 136: T2 ask line", () => {
  test("the ask line equals CONSENT T2", () => {
    expect(MissionFacts.backfillLine(askReply.ok ? askReply.data : {})).toBe(T2_ASK_14)
  })

  test("the producer states the T2 line on the first turn", async () => {
    const line = await run(MissionFacts.backfillFact({ sessionID: "ses_t2", seen: undefined, call: stub([askReply]) }))
    expect(line).toBe(T2_ASK_14)
  })
})

describe("rel139 row 136: isBackfillAskLine", () => {
  test("true for a line holding ASK_HEAD at the start and ASK_BODY", () => {
    expect(MissionFacts.isBackfillAskLine(T2_ASK_14)).toBe(true)
    expect(MissionFacts.isBackfillAskLine("Historical data: 3 files in this project hold raw data (")).toBe(true)
  })

  test("false for pending, unknown, gone, off-shape and non-string values", () => {
    expect(
      MissionFacts.isBackfillAskLine(
        "Historical data: migration mission 2026-11-26_backfill_vendor_study is draft. Before other mission work, continue it.",
      ),
    ).toBe(false)
    expect(MissionFacts.isBackfillAskLine(MissionFacts.BACKFILL_UNKNOWN_LINE)).toBe(false)
    expect(MissionFacts.isBackfillAskLine("Historical data: nothing to ask now.")).toBe(false)
    // ASK_BODY without ASK_HEAD at the start (a quoted or planted line inside other text)
    expect(MissionFacts.isBackfillAskLine(`x ${T2_ASK_14}`)).toBe(false)
    expect(MissionFacts.isBackfillAskLine("Historical data: ")).toBe(false)
    expect(MissionFacts.isBackfillAskLine(null)).toBe(false)
    expect(MissionFacts.isBackfillAskLine(undefined)).toBe(false)
    expect(MissionFacts.isBackfillAskLine(42)).toBe(false)
  })
})

describe("rel139 row 136: backfillAsking (from memory, no call)", () => {
  test("false for a session the producer has not seen", () => {
    expect(MissionFacts.backfillAsking("ses_none")).toBe(false)
  })

  test("true after an ask status, false for another session", async () => {
    await run(MissionFacts.backfillFact({ sessionID: "ses_ask", seen: undefined, call: stub([askReply]) }))
    expect(MissionFacts.backfillAsking("ses_ask")).toBe(true)
    expect(MissionFacts.backfillAsking("ses_other")).toBe(false)
  })

  test("false once the status moves to pending, and once it settles", async () => {
    const call = stub([askReply, pendingReply, ok({ state: "answered" })])
    await run(MissionFacts.backfillFact({ sessionID: "ses_move", seen: undefined, call }))
    expect(MissionFacts.backfillAsking("ses_move")).toBe(true)
    await run(MissionFacts.backfillFact({ sessionID: "ses_move", seen: T2_ASK_14, call }))
    expect(MissionFacts.backfillAsking("ses_move")).toBe(false)
    await run(MissionFacts.backfillFact({ sessionID: "ses_move", seen: undefined, call }))
    expect(MissionFacts.backfillAsking("ses_move")).toBe(false)
  })

  test("a failed read keeps the last status: still asking", async () => {
    const call = stub([askReply, { ok: false, reason: "timeout" }])
    await run(MissionFacts.backfillFact({ sessionID: "ses_fail", seen: undefined, call }))
    await run(MissionFacts.backfillFact({ sessionID: "ses_fail", seen: T2_ASK_14, call }))
    expect(MissionFacts.backfillAsking("ses_fail")).toBe(true)
  })

  test("false for unknown, and false after backfillReset", async () => {
    await run(MissionFacts.backfillFact({ sessionID: "ses_unk", seen: undefined, call: stub([ok({ state: "unknown" })]) }))
    expect(MissionFacts.backfillAsking("ses_unk")).toBe(false)
    await run(MissionFacts.backfillFact({ sessionID: "ses_r", seen: undefined, call: stub([askReply]) }))
    MissionFacts.backfillReset()
    expect(MissionFacts.backfillAsking("ses_r")).toBe(false)
  })

  test("reading does not call Studio or change the memory", async () => {
    let calls = 0
    const call: MissionFacts.RevAskCall = () => {
      calls++
      return Effect.succeed(askReply)
    }
    await run(MissionFacts.backfillFact({ sessionID: "ses_ro", seen: undefined, call }))
    for (let i = 0; i < 3; i++) expect(MissionFacts.backfillAsking("ses_ro")).toBe(true)
    expect(calls).toBe(1)
  })
})
