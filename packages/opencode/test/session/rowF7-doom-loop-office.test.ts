// 1.3.5 row F-7 (finding F46-1; SEC-22, T-SEC-22, AC-PERM-5): every Office tool output carries a fresh envelope `n`
// and the per-call `requestID` / `callID` echoes, so identical Office calls never compared equal and the doom_loop
// guard never fired for them. The comparison now ignores those per-call values for Office tools only.
//
// 1.3.5 row BK-C1 (05c F7-1 / C31, U18 O-1 safe version): the processor's doom_loop ask runs while the SDK already
// runs `execute`, so the sixth identical Office call still reached the pane. The Office tool now counts the same
// streak itself and refuses that call with OFFICE_ACTION_LIMIT before anything is published.
//
// Run targeted: cd packages/opencode && bun test test/session/rowF7-doom-loop-office.test.ts
import { SessionV1 } from "@opencode-ai/core/v1/session"
import { afterEach, describe, expect, test } from "bun:test"
import path from "node:path"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { ModelV2 } from "@opencode-ai/core/model"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { SessionProjector } from "@opencode-ai/core/session/projector"
import { OfficeActionEvent } from "@opencode-ai/schema/office-action-event"
import { Effect, Exit, Fiber } from "effect"
import { SessionStatusEvent } from "@opencode-ai/schema/session-status-event"
import { Agent } from "../../src/agent/agent"
import { Config } from "../../src/config/config"
import { InstanceState } from "../../src/effect/instance-state"
import { RuntimeFlags } from "../../src/effect/runtime-flags"
import { EventV2Bridge } from "../../src/event-v2-bridge"
import { OFFICE_SESSION_RULESET } from "../../src/office/contract"
import { OfficePending } from "../../src/office/pending"
import { MessageID, PartID, type SessionID } from "../../src/session/schema"
import { Session } from "../../src/session/session"
import { SessionProcessor } from "../../src/session/processor"
import { OfficeTool } from "../../src/tool/office"
import { ToolRegistry } from "../../src/tool/registry"
import type * as Tool from "../../src/tool/tool"
import { TestConfig } from "../fixture/config"
import { disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const outline = (index: number, data: Record<string, unknown> = { paragraphs: 3 }) =>
  OfficeTool.toOutput(
    { ok: true, action: "office_read_outline", data, requestID: `ofa_${index}`, callID: `call_${index}` },
    "word",
  ).output
const refused = (index: number, code: "OFFICE_ACTION_LIMIT" | "OFFICE_PANE_UNAVAILABLE" = "OFFICE_ACTION_LIMIT") =>
  OfficeTool.toOutput({ ok: false, action: "office_read_outline", code, callID: `call_${index}` }, "word").output

const part = (index: number, tool: string, output: string, input: Record<string, unknown> = {}) =>
  ({
    id: `prt_${index}`,
    type: "tool",
    tool,
    callID: `call_${index}`,
    messageID: `msg_${index}`,
    sessionID: "ses",
    state: { status: "completed", input, output, title: "", metadata: {}, time: { start: 0, end: 1 } },
  }) as unknown as SessionV1.ToolPart
const step = (index: number, tool: SessionV1.ToolPart) =>
  ({ info: { id: `msg_${index}`, role: "assistant" }, parts: [tool] }) as unknown as SessionV1.WithParts
const steps = (outputs: string[], tool = "office_read_outline") =>
  outputs.map((output, index) => step(index, part(index, tool, output)))

describe("identicalCalls with Office envelopes (F46-1)", () => {
  test("precondition: two identical Office results differ as text (fresh n, requestID, callID)", () => {
    expect(outline(0)).not.toBe(outline(1))
  })

  test("identical Office calls with identical results count as a loop", () => {
    const run = steps([0, 1, 2, 3, 4].map((index) => outline(index)))
    expect(SessionProcessor.identicalCalls(run).count).toBe(SessionProcessor.DOOM_LOOP_THRESHOLD)
  })

  test("identical Office refusals count as a loop", () => {
    const run = steps([0, 1, 2].map((index) => refused(index)))
    expect(SessionProcessor.identicalCalls(run).count).toBe(3)
  })

  test("an Office result that changes is still polling, not a loop", () => {
    const run = steps([outline(0), outline(1), outline(2, { paragraphs: 4 })])
    expect(SessionProcessor.identicalCalls(run).count).toBe(1)
  })

  test("a different refusal code breaks the streak", () => {
    const run = steps([refused(0), refused(1), refused(2, "OFFICE_PANE_UNAVAILABLE")])
    expect(SessionProcessor.identicalCalls(run).count).toBe(1)
  })

  test("a different Office input breaks the streak", () => {
    const run = [
      step(0, part(0, "office_word_read", outline(0), { scope: "body" })),
      step(1, part(1, "office_word_read", outline(1), { scope: "selection" })),
    ]
    expect(SessionProcessor.identicalCalls(run).count).toBe(1)
  })

  test("other tools are compared on their exact output, envelope-shaped text included", () => {
    const run = steps([outline(0), outline(1), outline(2)], "bash")
    expect(SessionProcessor.identicalCalls(run).count).toBe(1)
    expect(SessionProcessor.identicalCalls(steps(["FAIL", "FAIL", "FAIL"], "bash")).count).toBe(3)
  })
})

describe("the Office tool's own count matches identicalCalls (BK-C1 parity)", () => {
  test("OFFICE_REPEAT_LIMIT is the doom_loop threshold", () => {
    expect(OfficeTool.OFFICE_REPEAT_LIMIT).toBe(SessionProcessor.DOOM_LOOP_THRESHOLD)
  })

  // A small deterministic generator: tools, inputs, outputs, statuses, person prompts and skipped call ids drawn from
  // short alphabets, so streaks, breaks and resets all happen often.
  const random = (seed: number) => () => {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    return seed / 0x7fffffff
  }
  const pick = <T>(next: () => number, items: readonly T[]) => items[Math.floor(next() * items.length)]!
  const generated = (seed: number) => {
    const next = random(seed)
    const messages: SessionV1.WithParts[] = []
    let index = 0
    let last: { tool: string; output: 0 | 1 | 2 | 3; input: Record<string, unknown> } | undefined
    const length = 1 + Math.floor(next() * 14)
    for (let m = 0; m < length; m++) {
      const roll = next()
      if (roll < 0.08) {
        messages.push({
          info: { id: `msg_u${m}`, role: "user" },
          parts: [{ type: "text", text: "go", synthetic: next() < 0.5 }],
        } as unknown as SessionV1.WithParts)
        continue
      }
      const parts: SessionV1.ToolPart[] = []
      const count = 1 + Math.floor(next() * 2)
      for (let p = 0; p < count; p++) {
        index++
        // Mostly repeat the previous call, so streaks of every length up to the window occur.
        if (!last || next() < 0.3)
          last = {
            tool: pick(next, ["office_read_outline", "office_word_read", "bash"] as const),
            output: pick(next, [0, 1, 2, 3] as const),
            input: pick(next, [{}, { from: 0, to: 1 }]),
          }
        const { tool, input } = last
        const output = [() => outline(index), () => refused(index), () => "FAIL", () => outline(index, { paragraphs: 9 })][last.output]!()
        const status = pick(next, ["completed", "completed", "completed", "completed", "error", "running"] as const)
        parts.push({
          ...part(index, tool, output, input),
          state:
            status === "completed"
              ? { status, input, output, title: "", metadata: {}, time: { start: 0, end: 1 } }
              : status === "error"
                ? { status, input, error: output, time: { start: 0, end: 1 } }
                : { status, input, time: { start: 0 } },
        } as unknown as SessionV1.ToolPart)
      }
      messages.push({ info: { id: `msg_${m}`, role: "assistant" }, parts } as unknown as SessionV1.WithParts)
    }
    return { messages, skip: next() < 0.3 ? `call_${Math.max(1, index)}` : undefined }
  }

  test("2 000 generated sequences give the same count, tool and input", () => {
    let streaks = 0
    let longest = 0
    for (let seed = 1; seed <= 2000; seed++) {
      const { messages, skip } = generated(seed)
      const expected = SessionProcessor.identicalCalls(messages, skip)
      const actual = OfficeTool.repeatedCalls(messages, skip)
      const { part: _part, ...summary } = expected as typeof expected & { part?: unknown }
      expect({ seed, ...(actual as Record<string, unknown>) }).toEqual({ seed, ...summary })
      if (expected.count >= 2) streaks++
      longest = Math.max(longest, expected.count)
    }
    // The generator has to produce real streaks, or the parity says little.
    expect(streaks).toBeGreaterThan(300)
    expect(longest).toBeGreaterThanOrEqual(SessionProcessor.DOOM_LOOP_THRESHOLD)
  })
})

const configLayer = TestConfig.layer({
  directories: () => InstanceState.directory.pipe(Effect.map((dir) => [path.join(dir, ".opencode")])),
})
const it = testEffect(
  LayerNode.compile(
    LayerNode.group([
      ToolRegistry.node,
      Agent.node,
      Session.node,
      SessionProjector.node,
      OfficePending.node,
      EventV2Bridge.node,
    ]),
    [
      [Config.node, configLayer],
      [RuntimeFlags.node, RuntimeFlags.layer()],
    ],
  ),
)

afterEach(async () => {
  await disposeAllInstances()
})

describe("the sixth identical Office call is refused before the pane (BK-C1, F7-1)", () => {
  type Requested = (typeof OfficeActionEvent.Requested.Type)["data"]
  const model = { providerID: ProviderV2.ID.make("openai"), modelID: ModelV2.ID.make("gpt-4") }
  const ARGS = { from: 0, to: 1 }
  // The processor's threshold, so the base run (no Office-side count yet) fails on behaviour, not on a missing name.
  const LIMIT = SessionProcessor.DOOM_LOOP_THRESHOLD

  /** One Word session and a pane that answers every request with the same data. */
  const setup = Effect.gen(function* () {
    const all = yield* ToolRegistry.Service.use((registry) => registry.all())
    const read = all.find((tool) => tool.id === "office_word_read")!
    const sessions = yield* Session.Service
    const word = yield* sessions.create({
      metadata: { "swarm.origin": "office-addin", "swarm.office.host": "Word" },
      permission: OFFICE_SESSION_RULESET.map((rule) => ({ ...rule })),
    })
    const events = yield* EventV2Bridge.Service
    const pending = yield* OfficePending.Service
    const requested: Requested[] = []
    const off = yield* events.listen((event) => {
      if (event.type !== OfficeActionEvent.Requested.type) return Effect.void
      const data = event.data as Requested
      requested.push(data)
      return pending
        .resolve({
          sessionID: data.sessionID,
          requestID: data.requestID,
          result: { ok: true, action: data.action, requestID: data.requestID, callID: data.callID, data: { paragraphs: ["a"] } },
        })
        .pipe(Effect.ignore, Effect.forkDetach, Effect.asVoid)
    })
    yield* Effect.addFinalizer(() => off)
    let calls = 0
    const ctx = (callID = `call_${++calls}`): Tool.Context => ({
      sessionID: word.id,
      messageID: MessageID.ascending(),
      agent: "build",
      abort: new AbortController().signal,
      callID,
      messages: [],
      metadata: () => Effect.void,
      ask: () => Effect.die("an Office tool must never ask"),
    })
    const prompt = (synthetic = false) =>
      Effect.gen(function* () {
        const message = yield* sessions.updateMessage({
          id: MessageID.ascending(),
          role: "user",
          sessionID: word.id,
          agent: "build",
          model,
          time: { created: Date.now() },
        })
        yield* sessions.updatePart({
          id: PartID.ascending(),
          messageID: message.id,
          sessionID: word.id,
          type: "text",
          text: "read it",
          ...(synthetic ? { synthetic: true } : {}),
        })
      })
    /** Runs the tool, then stores the call as the processor would: one finished tool part on its own step message. */
    const call = (args: Record<string, unknown> = ARGS) =>
      Effect.gen(function* () {
        const context = ctx()
        const out = yield* read.execute(args, context)
        const message = yield* sessions.updateMessage({
          id: MessageID.ascending(),
          role: "assistant",
          sessionID: word.id,
          mode: "build",
          agent: "build",
          path: { cwd: "/", root: "/" },
          cost: 0,
          tokens: { output: 0, input: 0, reasoning: 0, cache: { read: 0, write: 0 } },
          modelID: model.modelID,
          providerID: model.providerID,
          time: { created: Date.now() },
          parentID: MessageID.ascending(),
          finish: "tool-calls",
        })
        yield* sessions.updatePart({
          id: PartID.ascending(),
          messageID: message.id,
          sessionID: word.id,
          type: "tool",
          tool: "office_word_read",
          callID: context.callID!,
          state: { status: "completed", input: args, output: out.output, title: "", metadata: {}, time: { start: 0, end: 1 } },
        })
        return out
      })
    return { requested, prompt, call }
  })

  it.instance("five identical calls reach the pane; the sixth returns OFFICE_ACTION_LIMIT and publishes nothing", () =>
    Effect.gen(function* () {
      const { requested, prompt, call } = yield* setup
      yield* prompt()
      for (let i = 0; i < LIMIT; i++) expect((yield* call()).metadata.ok).toBe(true)
      expect(requested).toHaveLength(LIMIT)
      const sixth = yield* call()
      expect(sixth.metadata.ok).toBe(false)
      expect(sixth.metadata.code).toBe("OFFICE_ACTION_LIMIT")
      expect(sixth.output.startsWith("Not done: OFFICE_ACTION_LIMIT — ")).toBe(true)
      expect(requested).toHaveLength(LIMIT)
    }),
  )

  it.instance("a different input, or a new prompt from the person, starts a new count", () =>
    Effect.gen(function* () {
      const { requested, prompt, call } = yield* setup
      yield* prompt()
      for (let i = 0; i < LIMIT; i++) yield* call()
      expect((yield* call({ from: 1, to: 2 })).metadata.ok).toBe(true)
      for (let i = 0; i < LIMIT; i++) expect((yield* call()).metadata.ok).toBe(true)
      // A synthetic user text (a continuation) does not reset the streak; the person's own prompt does.
      yield* prompt(true)
      expect((yield* call()).metadata.code).toBe("OFFICE_ACTION_LIMIT")
      yield* prompt()
      expect((yield* call()).metadata.ok).toBe(true)
      expect(requested).toHaveLength(LIMIT * 2 + 2)
    }),
  )
})

describe("session.idle closes the session's open Office actions (BK-C1, review 47 N9)", () => {
  type Requested = (typeof OfficeActionEvent.Requested.Type)["data"]
  type Cancelled = (typeof OfficeActionEvent.Cancelled.Type)["data"]

  it.instance("an action still open when the run goes idle is cancelled (aborted) and its caller ends", () =>
    Effect.gen(function* () {
      const all = yield* ToolRegistry.Service.use((registry) => registry.all())
      const read = all.find((tool) => tool.id === "office_word_read")!
      const word = yield* Session.Service.use((sessions) =>
        sessions.create({
          metadata: { "swarm.origin": "office-addin", "swarm.office.host": "Word" },
          permission: OFFICE_SESSION_RULESET.map((rule) => ({ ...rule })),
        }),
      )
      const events = yield* EventV2Bridge.Service
      const requested: Requested[] = []
      const cancelled: Cancelled[] = []
      const off = yield* events.listen((event) =>
        Effect.sync(() => {
          if (event.type === OfficeActionEvent.Requested.type) requested.push(event.data as Requested)
          if (event.type === OfficeActionEvent.Cancelled.type) cancelled.push(event.data as Cancelled)
        }),
      )
      yield* Effect.addFinalizer(() => off)
      // A pane that never answers: without the wiring the call would wait for its 30 s deadline.
      const call = yield* read
        .execute(
          { from: 0, to: 1 },
          {
            sessionID: word.id,
            messageID: MessageID.ascending(),
            agent: "build",
            abort: new AbortController().signal,
            callID: "call_idle",
            messages: [],
            metadata: () => Effect.void,
            ask: () => Effect.die("an Office tool must never ask"),
          },
        )
        .pipe(Effect.forkChild)
      while (requested.length === 0) yield* Effect.sleep("5 millis")
      yield* events.publish(SessionStatusEvent.Idle, { sessionID: word.id })
      const exit = yield* Fiber.await(call).pipe(Effect.timeout("3 seconds"))
      expect(Exit.hasInterrupts(exit)).toBe(true)
      expect(cancelled).toEqual([{ sessionID: word.id, requestID: requested[0]!.requestID, reason: "aborted" }])
    }),
  )
})
