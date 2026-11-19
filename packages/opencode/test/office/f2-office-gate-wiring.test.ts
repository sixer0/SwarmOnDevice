// 1.3.5 row F-2 (decision C21; requests 1-5 of row 32b): the Office gate wired end to end.
//  1. session/tools.ts passes the session to ToolRegistry.tools: an Office session gets exactly the 8 Office tools and
//     no MCP tool (SEC-7, SEC-8 a, T-SEC-07 U-side); an ordinary session gets no Office tool (SEC-12, TH-15).
//  2. mcp/index.ts passes the server key to McpCatalog.defs: an `office_*` key is refused in every session (SEC-8 b,
//     PD-8, TH-14).
//  3. processor.ts doom_loop: in an Office session a repeated identical call ends the turn with an error, never a
//     permission prompt nobody can answer (H-8, SEC-22, AC-PERM-5).
//  4. office/pending.ts: an `office_excel_read` result may carry `data.hidden` (boolean) (SEC-5 a, C15, D-34-2).
//
// Run targeted: cd packages/opencode && bun test test/office/f2-office-gate-wiring.test.ts

import { afterEach, describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import { Database } from "@opencode-ai/core/database/database"
import { ModelV2 } from "@opencode-ai/core/model"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { SessionProjector } from "@opencode-ai/core/session/projector"
import { SessionV1 } from "@opencode-ai/core/v1/session"
import { LLMEvent } from "@opencode-ai/llm"
import { Effect, Fiber, Layer, Option, Stream } from "effect"
import { Agent } from "../../src/agent/agent"
import { Config } from "../../src/config/config"
import { RuntimeFlags } from "../../src/effect/runtime-flags"
import { EventV2Bridge } from "../../src/event-v2-bridge"
import { MCP } from "../../src/mcp"
import { OFFICE_ACTION_IDS, OFFICE_SESSION_RULESET } from "../../src/office/contract"
import { OfficePending } from "../../src/office/pending"
import { Permission } from "../../src/permission"
import { Plugin } from "../../src/plugin"
import { Provider } from "../../src/provider/provider"
import { LLM } from "../../src/session/llm"
import { SessionProcessor } from "../../src/session/processor"
import { MessageID, PartID, SessionID } from "../../src/session/schema"
import { Session } from "../../src/session/session"
import { SessionStatus } from "../../src/session/status"
import { SessionSummary } from "../../src/session/summary"
import { SessionTools } from "../../src/session/tools"
import { ToolRegistry } from "../../src/tool/registry"
import { Truncate } from "../../src/tool/truncate"
import { disposeAllInstances, provideTmpdirInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

afterEach(async () => {
  await disposeAllInstances()
})

const RULESET = () => OFFICE_SESSION_RULESET.map((rule) => ({ ...rule }))
const ORIGIN = { "swarm.origin": "office-addin", "swarm.office.host": "Word" }
const stdio = path.join(import.meta.dir, "../fixture/mcp-lifecycle-stdio.ts")
const local = () => ({ type: "local" as const, command: [process.execPath, stdio] })
const SRC = path.join(import.meta.dir, "../../src")

const stubModel = {
  providerID: ProviderV2.ID.make("test"),
  api: { id: "test-model" },
} as Provider.Model

// ---------------------------------------------------------------------------------------------------------------------
// 1. SessionTools.resolve with the real registry and a real stdio MCP server
// ---------------------------------------------------------------------------------------------------------------------

const itTools = testEffect(
  LayerNode.compile(
    LayerNode.group([
      ToolRegistry.node,
      Agent.node,
      Session.node,
      SessionProjector.node,
      OfficePending.node,
      EventV2Bridge.node,
      MCP.node,
      Plugin.node,
      Permission.node,
      Truncate.node,
      Config.node,
      RuntimeFlags.node,
    ]),
    [[RuntimeFlags.node, RuntimeFlags.layer()]],
  ),
)

const resolveFor = (session: Session.Info) =>
  Effect.gen(function* () {
    const agent = yield* Agent.Service.use((agents) => agents.defaultInfo())
    const tools = yield* SessionTools.resolve({
      agent,
      model: stubModel,
      session,
      processor: {
        message: { id: MessageID.ascending() } as SessionV1.Assistant,
        updateToolCall: () => Effect.succeed(undefined),
        completeToolCall: () => Effect.void,
      },
      bypassAgentCheck: false,
      messages: [],
      promptOps: {} as never,
    })
    return Object.keys(tools)
  })

const office = (keys: string[]) => keys.filter((key) => key.toLowerCase().startsWith("office_"))

describe("F-2 item 1: session/tools.ts passes the session to the registry gate", () => {
  itTools.instance(
    "an Office session gets exactly the 8 Office tools and no MCP tool (SEC-7, SEC-8 a)",
    () =>
      Effect.gen(function* () {
        const sessions = yield* Session.Service
        const created = yield* sessions.create({ metadata: ORIGIN, permission: RULESET() })
        // the MCP server is connected and offers its tool to the instance
        expect(Object.keys(yield* MCP.Service.use((mcp) => mcp.tools()))).toContain("plain_current_directory")
        const keys = yield* resolveFor(created)
        expect(keys.toSorted()).toEqual([...OFFICE_ACTION_IDS].toSorted())
      }),
    { config: { mcp: { plain: local() } } },
  )

  itTools.instance(
    "an ordinary session keeps its MCP tool and gets no Office tool (SEC-12, TH-15)",
    () =>
      Effect.gen(function* () {
        const sessions = yield* Session.Service
        const ordinary = yield* sessions.create({})
        const keys = yield* resolveFor(ordinary)
        expect(keys).toContain("plain_current_directory")
        expect(keys).toContain("read")
        expect(office(keys)).toEqual([])
        // Office metadata alone (no Office ruleset) and a child of an Office session: still none
        const metaOnly = yield* sessions.create({ metadata: ORIGIN })
        expect(office(yield* resolveFor(metaOnly))).toEqual([])
        const parent = yield* sessions.create({ metadata: ORIGIN, permission: RULESET() })
        const child = yield* sessions.create({ metadata: ORIGIN, permission: RULESET(), parentID: parent.id })
        expect(office(yield* resolveFor(child))).toEqual([])
      }),
    { config: { mcp: { plain: local() } } },
  )

  test("source: the MCP resource tools and the MCP tool loop are skipped for a gated session (SEC-8 a explicit)", () => {
    const text = readFileSync(path.join(SRC, "session/tools.ts"), "utf8")
    expect(text).toMatch(/registry\.tools\(\{[^}]*\bsession: input\.session\b/)
    expect(text).toMatch(/hasMcpResourceServer\s*=\s*\n?\s*!officeSession\s*&&/)
    expect(text).toMatch(/for \(const \[key, entry\] of Object\.entries\(officeSession \? \{\} : yield\* mcp\.tools\(\)\)\)/)
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// 2. mcp/index.ts passes the server key, so the catalog refuses office_* keys in every session
// ---------------------------------------------------------------------------------------------------------------------

const itMcp = testEffect(LayerNode.compile(LayerNode.group([MCP.node, Config.node])))

describe("F-2 item 2: office_* MCP keys are refused at the live catalog (SEC-8 b, PD-8, TH-14)", () => {
  itMcp.instance(
    "servers keyed office / Office_x offer no tool; an ordinary server still does",
    () =>
      Effect.gen(function* () {
        const mcp = yield* MCP.Service
        const status = yield* mcp.status()
        expect(status.plain).toEqual({ status: "connected" })
        const keys = Object.keys(yield* mcp.tools())
        expect(keys).toContain("plain_current_directory")
        expect(office(keys)).toEqual([])
      }),
    { config: { mcp: { office: local(), Office_x: local(), plain: local() } } },
  )

  itMcp.instance(
    "a server added at runtime under an office key offers no tool either",
    () =>
      Effect.gen(function* () {
        const mcp = yield* MCP.Service
        yield* mcp.add("office", local())
        expect(office(Object.keys(yield* mcp.tools()))).toEqual([])
      }),
  )

  test("source: every McpCatalog.defs call in mcp/index.ts passes the server key", () => {
    const text = readFileSync(path.join(SRC, "mcp/index.ts"), "utf8")
    const calls = [...text.matchAll(/McpCatalog\.defs\(([^)]*)\)/g)].map((match) => match[1])
    expect(calls.length).toBe(3)
    for (const args of calls) expect(args.split(",").length, args).toBe(3)
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// 3. processor doom_loop in an Office session: an error, never a prompt (H-8)
// ---------------------------------------------------------------------------------------------------------------------

const REPEATED = { tool: "office_word_read", input: { from: 0 } } as const
const ref = { providerID: ProviderV2.ID.make("test"), modelID: ModelV2.ID.make("test-model") }
const providerCfg = {
  provider: {
    test: {
      name: "Test",
      id: "test",
      env: [],
      npm: "@ai-sdk/openai-compatible",
      models: {
        "test-model": {
          id: "test-model",
          name: "Test Model",
          attachment: false,
          reasoning: false,
          temperature: false,
          tool_call: true,
          release_date: "2025-01-01",
          limit: { context: 100000, output: 10000 },
          cost: { input: 0, output: 0 },
          options: {},
        },
      },
      options: { apiKey: "test-key", baseURL: "http://localhost:1/v1" },
    },
  },
}

const repeatLLM = Layer.succeed(
  LLM.Service,
  LLM.Service.of({
    stream: () =>
      Stream.make(
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.toolInputStart({ id: "call-new", name: REPEATED.tool }),
        LLMEvent.toolInputEnd({ id: "call-new", name: REPEATED.tool }),
        LLMEvent.toolCall({ id: "call-new", name: REPEATED.tool, input: REPEATED.input }),
        LLMEvent.stepFinish({ index: 0, reason: "tool-calls" }),
        LLMEvent.finish({ reason: "tool-calls" }),
      ),
  }),
)
const summary = Layer.succeed(
  SessionSummary.Service,
  SessionSummary.Service.of({
    summarize: () => Effect.void,
    diff: () => Effect.succeed([]),
    computeDiff: () => Effect.succeed([]),
  }),
)
const itProc = testEffect(
  LayerNode.compile(
    LayerNode.group([
      SessionProcessor.node,
      Session.node,
      SessionProjector.node,
      Provider.node,
      Database.node,
      EventV2Bridge.node,
      SessionStatus.node,
      CrossSpawnSpawner.node,
      Permission.node,
      Agent.node,
    ]),
    [
      [SessionSummary.node, summary],
      [RuntimeFlags.node, RuntimeFlags.layer({ experimentalEventSystem: true })],
      [LLM.node, repeatLLM],
    ],
  ),
)

/** A person's prompt, then five finished identical calls (DOOM_LOOP_THRESHOLD), then the assistant message to run. */
const seed = Effect.fn("test.seed")(function* (sessionID: SessionID, dir: string) {
  const session = yield* Session.Service
  const userMsg = yield* session.updateMessage({
    id: MessageID.ascending(),
    role: "user",
    sessionID,
    agent: "build",
    model: ref,
    time: { created: Date.now() },
  })
  yield* session.updatePart({ id: PartID.ascending(), messageID: userMsg.id, sessionID, type: "text", text: "read it" })
  const assistant = (parentID: MessageID): SessionV1.Assistant => ({
    id: MessageID.ascending(),
    role: "assistant",
    sessionID,
    mode: "build",
    agent: "build",
    path: { cwd: dir, root: dir },
    cost: 0,
    tokens: { total: 0, input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    modelID: ref.modelID,
    providerID: ref.providerID,
    parentID,
    time: { created: Date.now() },
  })
  for (let index = 0; index < SessionProcessor.DOOM_LOOP_THRESHOLD; index++) {
    const step = yield* session.updateMessage({ ...assistant(userMsg.id), finish: "tool-calls" })
    yield* session.updatePart({
      id: PartID.ascending(),
      messageID: step.id,
      sessionID,
      type: "tool",
      tool: REPEATED.tool,
      callID: `call-${index}`,
      state: {
        status: "completed",
        input: REPEATED.input,
        output: "same",
        title: "",
        metadata: {},
        time: { start: 0, end: 1 },
      },
    })
  }
  const current = yield* session.updateMessage(assistant(userMsg.id))
  return { userMsg, current }
})

const HANG_BOUND = "20 seconds"

const runRepeat = (
  dir: string,
  metadata: Record<string, unknown> | undefined,
  permission: Session.Info["permission"],
  // Row BK-C1 (review 47 T2): an ordinary session's ask waits for a person, so that run is stopped as soon as the ask
  // shows instead of waiting out the bound.
  stopWhenAsked = false,
) =>
  Effect.gen(function* () {
    const session = yield* Session.Service
    const processors = yield* SessionProcessor.Service
    const provider = yield* Provider.Service
    const permissions = yield* Permission.Service
    const chat = yield* session.create({ metadata, permission })
    const { userMsg, current } = yield* seed(chat.id, dir)
    const model = yield* provider.getModel(ref.providerID, ref.modelID)
    const handle = yield* processors.create({ assistantMessage: current, sessionID: chat.id, model })
    const agent = yield* Agent.Service.use((agents) => agents.get("build"))
    let done = false
    const run = yield* handle
      .process({
        user: {
          id: userMsg.id,
          sessionID: chat.id,
          role: "user",
          time: userMsg.time,
          agent: "build",
          model: { providerID: ref.providerID, modelID: ref.modelID },
        } satisfies SessionV1.User,
        sessionID: chat.id,
        model,
        agent,
        system: [],
        messages: [{ role: "user", content: "read it" }],
        tools: {},
      })
      // A hang (an unanswerable prompt) shows as None. Row BK-C1 (review 47 T2): the bound is 20 s, far above the normal
      // run time even on a loaded machine (it was 4 s), and the test timeout is 30 s.
      .pipe(
        Effect.timeoutOption(HANG_BOUND),
        Effect.ensuring(Effect.sync(() => (done = true))),
        Effect.forkChild,
      )
    // Watch the permission list while the turn runs: a timed-out ask is withdrawn, so reading it afterwards sees nothing.
    const asked = new Set<string>()
    let stopped = false
    while (!done) {
      for (const request of yield* permissions.list()) asked.add(request.permission)
      if (stopWhenAsked && asked.has("doom_loop")) {
        yield* Fiber.interrupt(run)
        stopped = true
        break
      }
      yield* Effect.sleep("20 millis")
    }
    const result = stopped ? Option.none<SessionProcessor.Result>() : yield* Fiber.join(run)
    const pending = [...asked]
    return { result, pending, message: handle.message }
  })

describe("F-2 item 3: doom_loop in an Office session never raises a prompt (H-8, SEC-22, AC-PERM-5)", () => {
  itProc.live(
    "five identical calls then a sixth: the turn stops with an error, no pending permission request, no hang",
    () =>
      provideTmpdirInstance(
        (dir) =>
          Effect.gen(function* () {
            const { result, pending, message } = yield* runRepeat(dir, ORIGIN, RULESET())
            expect(Option.isSome(result)).toBe(true)
            expect(Option.getOrUndefined(result)).toBe("stop")
            expect(pending).not.toContain("doom_loop")
            // halt() set the message error and published session.error, which the pane renders (office.error.generic)
            expect(message.error).toBeDefined()
          }),
        { config: providerCfg },
      ),
    30_000,
  )

  itProc.live(
    "an ordinary session still asks the person (unchanged behaviour)",
    () =>
      provideTmpdirInstance(
        (dir) =>
          Effect.gen(function* () {
            const { result, pending } = yield* runRepeat(dir, undefined, undefined, true)
            expect(Option.isNone(result)).toBe(true)
            expect(pending).toContain("doom_loop")
          }),
        { config: providerCfg },
      ),
    30_000,
  )
})

// ---------------------------------------------------------------------------------------------------------------------
// 4. pending.ts accepts data.hidden on office_excel_read
// ---------------------------------------------------------------------------------------------------------------------

describe("F-2 item 4: office_excel_read results may carry data.hidden (SEC-5 a, C15)", () => {
  const read = (data: Record<string, unknown>, action: "office_excel_read" | "office_word_read" = "office_excel_read") =>
    OfficePending.checkResult(
      { ok: true, action, requestID: "ofa_x", callID: "call-1", location: "Hidden!A1:B2", data },
      action,
    )

  test("hidden: true and hidden: false are accepted on an Excel read", () => {
    expect(read({ cells: [], hidden: true }).ok).toBe(true)
    expect(read({ cells: [], nextAddress: "A3:B4", hidden: false }).ok).toBe(true)
  })

  test("a non-boolean hidden, or hidden on another action, is refused", () => {
    expect(read({ cells: [], hidden: "yes" })).toEqual({ ok: false, status: 400, field: "data" })
    expect(read({ cells: [], hidden: 1 })).toEqual({ ok: false, status: 400, field: "data" })
    expect(read({ paragraphs: [], hidden: true }, "office_word_read")).toEqual({ ok: false, status: 400, field: "data" })
  })
})
