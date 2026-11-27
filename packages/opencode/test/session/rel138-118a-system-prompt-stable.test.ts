// 1.3.8 row 118a (H138-03 C5, proposal P1): the system prompt is byte-identical between person messages of one session.
//
// research/03_c5_prompt_cache.md section 3.4 item a: the frozen system parts are rebuilt on every person message
// (prompt.ts systemKey uses lastUser.id). A prompt cache serves only bytes it has seen, so any producer that is not
// byte-stable (instruction.system(), memory.prompt, sys.skills, sys.environment, delegationBlocks) breaks the whole
// prefix. This test turns that unmeasured claim into a guard.
//
// Harness: the real `SessionPrompt.loop` with a capturing fake LLM service (no HTTP, no port). The fake records the
// `StreamInput` the loop hands to `LLM.stream`; the test then runs the real `LLMRequestPrep.prepare` on it, so the
// compared string is the exact system message a provider would receive (agent/provider prompt + <gsp_workflow> +
// frozen parts + user.system, joined as request.ts does). Facts that change during a session (the date rolling over,
// an MCP server connecting) are applied between turns: they belong in the turn-facts part, not in the system prompt.
// The last turn injects a real change (an AGENTS.md edit) and the test asserts the system string then differs, so the
// guard is shown to fail on a change. Synthetic data only; no provider is called.
//
// Run targeted: cd packages/opencode && bun test test/session/rel138-118a-system-prompt-stable.test.ts
import { afterAll, describe, expect, setSystemTime } from "bun:test"
import path from "node:path"
import { Database } from "@opencode-ai/core/database/database"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { FSUtil } from "@opencode-ai/core/fs-util"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import { ModelV2 } from "@opencode-ai/core/model"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { Ripgrep } from "@opencode-ai/core/ripgrep"
import { SessionProjector } from "@opencode-ai/core/session/projector"
import { LLMEvent } from "@opencode-ai/llm"
import { Effect, Layer, Stream } from "effect"
import { BackgroundJob } from "@/background/job"
import { Config } from "@/config/config"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { EventV2Bridge } from "@/event-v2-bridge"
import { LSP } from "@/lsp/lsp"
import { Provider as ProviderSvc } from "@/provider/provider"
import { Session } from "@/session/session"
import { ToolRegistry } from "@/tool/registry"
import { Truncate } from "@/tool/truncate"
import { Agent as AgentSvc } from "../../src/agent/agent"
import { Command } from "../../src/command"
import { Env } from "../../src/env"
import { Format } from "../../src/format"
import { Git } from "../../src/git"
import { Image } from "../../src/image/image"
import { MCP } from "../../src/mcp"
import { Permission } from "../../src/permission"
import { Plugin } from "../../src/plugin"
import { Question } from "../../src/question"
import { SessionCompaction } from "../../src/session/compaction"
import { Instruction } from "../../src/session/instruction"
import { LLM } from "../../src/session/llm"
import { LLMRequestPrep } from "../../src/session/llm/request"
import { MessageV2 } from "../../src/session/message-v2"
import { SessionProcessor } from "../../src/session/processor"
import { SessionPrompt } from "../../src/session/prompt"
import { SessionRevert } from "../../src/session/revert"
import { SessionRunState } from "../../src/session/run-state"
import { MessageID, PartID, SessionID } from "../../src/session/schema"
import { SessionStatus } from "../../src/session/status"
import { SessionSummary } from "../../src/session/summary"
import { SystemPrompt } from "../../src/session/system"
import { Todo } from "../../src/session/todo"
import { Skill } from "../../src/skill"
import { Snapshot } from "../../src/snapshot"
import { TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

// ---------------------------------------------------------------- capturing fake LLM (no network)

const captured: LLM.StreamInput[] = []
const fakeLLM = Layer.succeed(
  LLM.Service,
  LLM.Service.of({
    stream: (input) => {
      captured.push(input)
      return Stream.make(
        LLMEvent.stepStart({ index: 0 }),
        LLMEvent.textStart({ id: "text-1" }),
        LLMEvent.textDelta({ id: "text-1", text: "ok" }),
        LLMEvent.textEnd({ id: "text-1" }),
        LLMEvent.stepFinish({ index: 0, reason: "stop" }),
        LLMEvent.finish({ reason: "stop" }),
      )
    },
  }),
)

const MCP_MARK = "ROW118A-MCP-INSTRUCTION-FIXTURE"
const mcpState: {
  status: Record<string, MCP.Status>
  instructions: { name: string; instructions: string; tools: string[] }[]
} = { status: {}, instructions: [] }

const summary = Layer.succeed(
  SessionSummary.Service,
  SessionSummary.Service.of({
    summarize: () => Effect.void,
    diff: () => Effect.succeed([]),
    computeDiff: () => Effect.succeed([]),
  }),
)

const mcp = Layer.succeed(
  MCP.Service,
  MCP.Service.of({
    status: () => Effect.sync(() => ({ ...mcpState.status })),
    clients: () => Effect.succeed({}),
    instructions: () => Effect.sync(() => [...mcpState.instructions]),
    tools: () => Effect.succeed({}),
    prompts: () => Effect.succeed({}),
    resources: () => Effect.succeed({}),
    resourceTemplates: () => Effect.succeed({}),
    add: () => Effect.succeed({ status: { status: "disabled" as const } }),
    connect: () => Effect.void,
    disconnect: () => Effect.void,
    getPrompt: () => Effect.succeed(undefined),
    readResource: () => Effect.succeed(undefined),
    startAuth: () => Effect.die("unexpected MCP auth in row 118a tests"),
    authenticate: () => Effect.die("unexpected MCP auth in row 118a tests"),
    finishAuth: () => Effect.die("unexpected MCP auth in row 118a tests"),
    removeAuth: () => Effect.void,
    supportsOAuth: () => Effect.succeed(false),
    hasStoredTokens: () => Effect.succeed(false),
    getAuthStatus: () => Effect.succeed("not_authenticated" as const),
  }),
)

const lsp = Layer.succeed(
  LSP.Service,
  LSP.Service.of({
    init: () => Effect.void,
    status: () => Effect.succeed([]),
    hasClients: () => Effect.succeed(false),
    touchFile: () => Effect.void,
    diagnostics: () => Effect.succeed({}),
    hover: () => Effect.succeed(undefined),
    definition: () => Effect.succeed([]),
    references: () => Effect.succeed([]),
    implementation: () => Effect.succeed([]),
    documentSymbol: () => Effect.succeed([]),
    workspaceSymbol: () => Effect.succeed([]),
    prepareCallHierarchy: () => Effect.succeed([]),
    incomingCalls: () => Effect.succeed([]),
    outgoingCalls: () => Effect.succeed([]),
  }),
)

const root = LayerNode.group([
  SessionPrompt.node,
  Session.node,
  SessionProjector.node,
  MessageV2.node,
  Snapshot.node,
  LLM.node,
  Env.node,
  AgentSvc.node,
  Command.node,
  Permission.node,
  Plugin.node,
  Config.node,
  ProviderSvc.node,
  LSP.node,
  MCP.node,
  FSUtil.node,
  BackgroundJob.node,
  SessionStatus.node,
  SessionRunState.node,
  Database.node,
  EventV2Bridge.node,
  Question.node,
  Todo.node,
  ToolRegistry.node,
  Skill.node,
  Git.node,
  Ripgrep.node,
  Format.node,
  Truncate.node,
  SessionProcessor.node,
  Image.node,
  SessionCompaction.node,
  SessionRevert.node,
  Instruction.node,
  SystemPrompt.node,
  CrossSpawnSpawner.node,
  RuntimeFlags.node,
])

const it = testEffect(
  LayerNode.compile(root, [
    [SessionSummary.node, summary],
    [LSP.node, lsp],
    [MCP.node, mcp],
    [LLM.node, fakeLLM],
    [RuntimeFlags.node, RuntimeFlags.layer({ experimentalEventSystem: true })],
  ] as const),
)

// An openai-compatible provider like the bundled gsp-ai-tail. The base URL is never contacted: LLM is the fake above.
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
          modalities: { input: ["text"], output: ["text"] },
          limit: { context: 100000, output: 10000 },
          cost: { input: 0, output: 0 },
          options: {},
        },
      },
      options: { apiKey: "test-key", baseURL: "http://127.0.0.1:9/v1" },
    },
  },
}

const AGENTS_V1 = "# Project rules\n\nROW118A-RULE-ONE: answer in short sentences.\n"
const AGENTS_V2 = "# Project rules\n\nROW118A-RULE-ONE: answer in short sentences.\nROW118A-RULE-TWO: injected.\n"

/** First differing byte and a short window around it, for the report. */
function firstDiff(a: string, b: string) {
  const end = Math.min(a.length, b.length)
  let offset = -1
  for (let index = 0; index < end; index++)
    if (a[index] !== b[index]) {
      offset = index
      break
    }
  if (offset === -1 && a.length !== b.length) offset = end
  if (offset === -1) return "IDENTICAL"
  return `DIFFERS at byte ${offset} (lengths ${a.length}/${b.length}) before=${JSON.stringify(a.slice(Math.max(0, offset - 40), offset + 60))} after=${JSON.stringify(b.slice(Math.max(0, offset - 40), offset + 60))}`
}

const report: string[] = []
afterAll(() => {
  setSystemTime()
  console.log(["", "ROW 118a SYSTEM PROMPT STABILITY REPORT", ...report, ""].join("\n"))
})

describe("row 118a: the system prompt stays byte-identical between person messages", () => {
  it.instance(
    "same session, no config change: identical across turns, date rollover and MCP connect; differs after an AGENTS.md edit",
    () =>
      Effect.gen(function* () {
        captured.length = 0
        mcpState.status = {}
        mcpState.instructions = []
        setSystemTime(new Date("2026-11-24T23:50:00"))

        const dir = (yield* TestInstance).directory
        const fs = yield* FSUtil.Service
        yield* fs.writeWithDirs(
          path.join(dir, "swarm.json"),
          JSON.stringify({ $schema: "https://opencode.ai/config.json", ...providerCfg }),
        )
        yield* fs.writeWithDirs(path.join(dir, "AGENTS.md"), AGENTS_V1)

        const sessions = yield* Session.Service
        const prompt = yield* SessionPrompt.Service
        const providers = yield* ProviderSvc.Service
        const plugin = yield* Plugin.Service
        const flags = yield* RuntimeFlags.Service
        const chat = yield* sessions.create({
          title: "row 118a",
          permission: [{ permission: "*", pattern: "*", action: "allow" }],
        })
        const sessionID = chat.id as SessionID

        // One person message, one loop. Returns the exact system message(s) request.ts would send for its request.
        const turn = (text: string) =>
          Effect.gen(function* () {
            const msg = yield* sessions.updateMessage({
              id: MessageID.ascending(),
              role: "user",
              sessionID,
              agent: "build",
              model: { providerID: ProviderV2.ID.make("test"), modelID: ModelV2.ID.make("test-model") },
              time: { created: Date.now() },
            })
            yield* sessions.updatePart({ id: PartID.ascending(), messageID: msg.id, sessionID, type: "text", text })
            const before = captured.length
            yield* prompt.loop({ sessionID })
            // The main request of this turn: the build agent, not a small (title) call.
            const input = captured.slice(before).find((item) => !item.small && item.agent.name === "build")
            expect(input).toBeDefined()
            expect(input!.user.id).toBe(msg.id)
            const prepared = yield* LLMRequestPrep.prepare({
              ...input!,
              provider: yield* providers.getProvider(input!.model.providerID),
              auth: undefined,
              plugin,
              flags,
              isWorkflow: false,
            })
            const systemMessages = prepared.messages.flatMap((m) =>
              m.role === "system" ? [typeof m.content === "string" ? m.content : JSON.stringify(m.content)] : [],
            )
            return { userID: msg.id, system: prepared.system.join("\u0000"), systemMessages, parts: input!.system }
          })

        const t1 = yield* turn("Start of the synthetic session.")
        const t2 = yield* turn("Text-only follow-up 2.")
        // Facts that change during a session belong in the turn-facts part, never in the system prompt.
        setSystemTime(new Date("2026-11-25T00:05:00"))
        mcpState.instructions = [{ name: "row118a-server", instructions: MCP_MARK, tools: [] }]
        mcpState.status = { "row118a-server": { status: "connected" }, "swarm-web": { status: "connected" } }
        const t3 = yield* turn("Text-only follow-up 3, after midnight and an MCP connect.")
        // Injected change: a producer (instruction.system()) now returns different bytes.
        yield* fs.writeWithDirs(path.join(dir, "AGENTS.md"), AGENTS_V2)
        const t4 = yield* turn("Text-only follow-up 4, after an AGENTS.md edit.")

        const turns = [t1, t2, t3, t4]
        // Each person message gets its own frozen key, so the system really is rebuilt (not one cached object reused).
        expect(new Set(turns.map((t) => t.userID)).size).toBe(4)
        expect(t1.system.length).toBeGreaterThan(0)
        expect(t1.system).toContain("ROW118A-RULE-ONE")
        expect(t1.systemMessages.length).toBeGreaterThan(0)

        report.push(`T1 -> T2 (no change) | ${t1.system.length} B | ${firstDiff(t1.system, t2.system)}`)
        report.push(`T2 -> T3 (date rollover, MCP connect) | ${firstDiff(t2.system, t3.system)}`)
        report.push(`T3 -> T4 (AGENTS.md edit, injected) | ${firstDiff(t3.system, t4.system)}`)

        // Byte-stable across person messages with no config change.
        expect(t2.system).toBe(t1.system)
        expect(t2.systemMessages).toEqual(t1.systemMessages)
        expect(t2.parts).toEqual(t1.parts)
        // Byte-stable across the facts that moved to turn-facts.
        expect(t3.system).toBe(t2.system)
        expect(t3.systemMessages).toEqual(t2.systemMessages)
        for (const t of turns) {
          expect(t.system).not.toContain(MCP_MARK)
          expect(t.system).not.toContain("Today's date:")
          expect(t.system).not.toContain("Context: ")
        }
        // The guard fails on a change: the edited rule reaches the system prompt at the next person message.
        expect(t4.system).not.toBe(t3.system)
        expect(t4.system).toContain("ROW118A-RULE-TWO")
        expect(t3.system).not.toContain("ROW118A-RULE-TWO")
      }),
    15_000,
  )
})
