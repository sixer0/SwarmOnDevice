// 1.3.9 row 73 (CONSENT B5, O-11 option b; A5.1-A5.4; reconciliation C-25): while the root session's historical-data
// question is open (`MissionFacts.backfillAsking(root)`), the question tool asks nothing and sends the agent back to the
// chat with BACKFILL_ASK_OUTPUT, in autonomous mode and outside it. Otherwise it behaves as in 1.3.8 (A5.3, the
// existing question.test.ts and autonomy-adversarial.test.ts stay unchanged).
import { afterEach, describe, expect } from "bun:test"
import { rmSync } from "node:fs"
import path from "node:path"
import { Global } from "@opencode-ai/core/global"
import { SessionProjector } from "@opencode-ai/core/session/projector"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { Effect } from "effect"
import { BACKFILL_ASK_OUTPUT, CLOSED_OUTPUT, QuestionTool } from "../../src/tool/question"
import { Question } from "../../src/question"
import { SessionID, MessageID } from "../../src/session/schema"
import { Agent } from "../../src/agent/agent"
import { Truncate } from "@/tool/truncate"
import { testEffect } from "../lib/effect"
import { EventV2Bridge } from "../../src/event-v2-bridge"
import { Autonomy } from "../../src/permission/autonomy"
import { Session } from "../../src/session/session"
import { MissionFacts } from "../../src/session/mission-facts"

/** CONSENT B5.2, written out in full so a drift in any word is caught. */
const B5_TEXT =
  "The historical-data question is still open, and only the person can answer it. This question was not shown in a " +
  "question box. Ask it in your reply, in plain words, and end your turn. When the person replies, record their answer " +
  'with studio_data_backfill {action: "answer", answer, quote}, where quote is their exact words. Do not choose for them.'

const ctx = {
  sessionID: SessionID.make("ses_test-session"),
  messageID: MessageID.make("msg_test-message"),
  callID: "test-call",
  agent: "test-agent",
  abort: AbortSignal.any([]),
  messages: [],
  metadata: () => Effect.void,
  ask: () => Effect.void,
}

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([
      Question.node,
      EventV2Bridge.node,
      Truncate.node,
      Agent.node,
      Session.node,
      SessionProjector.node,
      Autonomy.node,
    ]),
  ),
)

const prompt = [{ question: "Move the old data in?", header: "Data", options: [{ label: "Yes", description: "" }] }]

afterEach(() => {
  MissionFacts.backfillReset()
  rmSync(path.join(Global.Path.state, "autonomy"), { recursive: true, force: true })
})

type Reply = MissionFacts.StudioCallResult
const ok = (data: Record<string, unknown>): Reply => ({ ok: true, data: { ok: true, ...data } })
const askReply = ok({ state: "ask", scan: { files: 3, tables: 4, rows: 50, truncated: false } })
const answeredReply = ok({ state: "answered", answer: "yes" })

/** Fills the producer's memory for a root session the way a person message does. */
const remember = (sessionID: string, reply: Reply) =>
  Effect.promise(() =>
    Effect.runPromise(MissionFacts.backfillFact({ sessionID, seen: undefined, call: () => Effect.succeed(reply) })),
  )

/** Runs the tool and counts what it put to the Question service and the audit. */
const runTool = Effect.fn("Rel139QuestionBackfill.runTool")(function* (sessionID: SessionID, root: SessionID) {
  const question = yield* Question.Service
  const events = yield* EventV2Bridge.Service
  const autonomy = yield* Autonomy.Service
  const tool = yield* (yield* QuestionTool).init()
  const seen: string[] = []
  const off = yield* events.listen((event) => {
    if (event.type === Question.Event.Asked.type || event.type === Question.Event.Rejected.type) seen.push(event.type)
    return Effect.void
  })
  yield* Effect.addFinalizer(() => off)
  const result = yield* tool.execute({ questions: prompt }, { ...ctx, sessionID }).pipe(Effect.timeout("4 seconds"))
  const lines = (yield* autonomy.readAudit(root)).lines.filter(
    (line) => line.type === "decision" && line.permission === "question",
  )
  return { result, seen, listed: yield* question.list(), lines }
})

const expectSentBack = (out: Effect.Success<ReturnType<typeof runTool>>) => {
  expect(out.result.output).toBe(B5_TEXT)
  expect(out.result.output).not.toContain("Choose what you would recommend")
  expect(out.result.metadata.answers).toEqual([])
  // Question.ask was not called: nothing asked, nothing rejected, nothing listed, no skipped question recorded.
  expect(out.seen).toEqual([])
  expect(out.listed).toEqual([])
  expect(out.lines).toHaveLength(0)
}

describe("rel139 row 73: the question tool while the historical-data question is open", () => {
  it.instance("BACKFILL_ASK_OUTPUT is the CONSENT B5.2 text", () =>
    Effect.sync(() => {
      expect(BACKFILL_ASK_OUTPUT).toBe(B5_TEXT)
    }),
  )

  it.instance("A5.1: autonomous on and backfillAsking true -> sent back to chat, nothing asked or recorded", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const autonomy = yield* Autonomy.Service
      const root = yield* sessions.create({})
      yield* autonomy.setMode({ scope: "session", root: root.id, on: true })
      yield* remember(root.id, askReply)
      expect(MissionFacts.backfillAsking(root.id)).toBe(true)
      expectSentBack(yield* runTool(root.id, root.id))
    }),
  )

  it.instance("A5.2: autonomous off and backfillAsking true -> the same", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const root = yield* sessions.create({})
      yield* remember(root.id, askReply)
      expectSentBack(yield* runTool(root.id, root.id))
    }),
  )

  it.instance("A5.4: a subagent and a grandchild under a root with ask get the same output", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const autonomy = yield* Autonomy.Service
      const root = yield* sessions.create({})
      const child = yield* sessions.create({ parentID: root.id })
      const grandchild = yield* sessions.create({ parentID: child.id })
      yield* autonomy.setMode({ scope: "session", root: root.id, on: true })
      yield* remember(root.id, askReply)
      expectSentBack(yield* runTool(child.id, root.id))
      expectSentBack(yield* runTool(grandchild.id, root.id))
    }),
  )

  it.instance("A5.3: answered, or ask on another root only -> closed as in 1.3.8", () =>
    Effect.gen(function* () {
      const sessions = yield* Session.Service
      const autonomy = yield* Autonomy.Service
      const root = yield* sessions.create({})
      const other = yield* sessions.create({})
      yield* autonomy.setMode({ scope: "session", root: root.id, on: true })
      yield* remember(other.id, askReply)
      yield* remember(root.id, answeredReply)
      expect(MissionFacts.backfillAsking(root.id)).toBe(false)
      const out = yield* runTool(root.id, root.id)
      expect(out.result.output).toBe(CLOSED_OUTPUT)
      expect(out.lines).toHaveLength(1)
    }),
  )
})
