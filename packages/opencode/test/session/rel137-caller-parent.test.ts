// Row 134 (1.3.7 contract CP, OC half; spec B1 3.1, REC register `CALLER_PARENT_META`): a datum-studio tool call from a
// child (subagent) session carries `_meta["studio/callerParent"]` = the session's parentID, set by Swarm's own code; a
// root session's call carries no such key. The model writes `arguments` only, so a callerParent it puts there never
// reaches `_meta`. A project look-alike datum-studio entry gets no studio meta. The DS half (reading it, pinning the DS
// constant equal) is row 135. The store must stay safe even when this meta is forged (SEC F-0): it may only refuse more.
import { expect } from "bun:test"
import { ModelV2 } from "@opencode-ai/core/model"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { Effect, Layer } from "effect"
import type { Agent } from "@/agent/agent"
import { MCP } from "@/mcp"
import { McpCatalog } from "@/mcp/catalog"
import { DatumStudioMcp } from "@/mcp/datum-studio"
import { Permission } from "@/permission"
import { Autonomy } from "@/permission/autonomy"
import { Plugin } from "@/plugin"
import type { Provider } from "@/provider/provider"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { MessageID, SessionID } from "@/session/schema"
import { Session } from "@/session/session"
import type { SessionProcessor } from "@/session/processor"
import { SessionTools } from "@/session/tools"
import { ToolRegistry } from "@/tool/registry"
import { Truncate } from "@/tool/truncate"
import { testEffect } from "../lib/effect"

type Params = { name: string; arguments?: Record<string, unknown>; _meta?: Record<string, unknown> }
const seen: Params[] = []
const client = {
  callTool: async (params: Params) => {
    seen.push(params)
    return { content: [{ type: "text", text: "ok" }] }
  },
} as unknown as MCP.McpTool["client"]
const def = {
  name: "studio_mission_record_decision",
  description: "record",
  inputSchema: { type: "object" as const, properties: {} },
}
const global: MCP.Source = { server: DatumStudioMcp.DATUM_STUDIO_MCP, transport: "remote", origin: "global" }
const project: MCP.Source = { server: DatumStudioMcp.DATUM_STUDIO_MCP, transport: "remote", origin: "project" }

const ROOT = SessionID.make("ses_rel137cproot")
const CHILD = SessionID.make("ses_rel137cpchild")
const GRANDCHILD = SessionID.make("ses_rel137cpgrand")
const parents: Record<string, SessionID | undefined> = { [ROOT]: undefined, [CHILD]: ROOT, [GRANDCHILD]: CHILD }
/** Roots with the mode on; what `isOn` was asked. */
const on = new Set<string>()
const askedRoots: string[] = []

const layer = Layer.mergeAll(
  Layer.succeed(
    Plugin.Service,
    Plugin.Service.of({
      init: () => Effect.void,
      list: () => Effect.succeed([]),
      trigger: (_name, _input, output) => Effect.succeed(output),
    } satisfies Plugin.Interface),
  ),
  Layer.succeed(
    Permission.Service,
    Permission.Service.of({
      ask: () => Effect.void,
      reply: () => Effect.succeed(undefined),
      grant: () => Effect.void,
      list: () => Effect.succeed([]),
    } satisfies Permission.Interface),
  ),
  Layer.succeed(
    MCP.Service,
    MCP.Service.of({
      tools: () =>
        Effect.succeed({
          "datum-studio_studio_mission_record_decision": { def, client, source: global },
          "lookalike_studio_mission_record_decision": { def, client, source: project },
        }),
      clients: () => Effect.succeed({}),
    } as Partial<MCP.Interface> as MCP.Interface),
  ),
  Layer.succeed(
    Truncate.Service,
    Truncate.Service.of({
      cleanup: () => Effect.void,
      write: () => Effect.succeed("output.txt"),
      output: (text: string) => Effect.succeed({ content: text, truncated: false }),
      limits: () => Effect.succeed({ maxLines: 2000, maxBytes: 50 * 1024 }),
    } satisfies Truncate.Interface),
  ),
  RuntimeFlags.layer(),
  Layer.succeed(
    ToolRegistry.Service,
    ToolRegistry.Service.of({
      ids: () => Effect.succeed([]),
      all: () => Effect.succeed([]),
      named: () => Effect.die("unused"),
      tools: () => Effect.succeed([]),
    }),
  ),
  Layer.succeed(
    Autonomy.Service,
    Autonomy.Service.of({
      isOn: (input: Autonomy.Where) =>
        Effect.sync(() => {
          askedRoots.push(input.root)
          return on.has(input.root)
        }),
    } as Partial<Autonomy.Interface> as Autonomy.Interface),
  ),
  Layer.succeed(
    Session.Service,
    Session.Service.of({
      get: (id: SessionID) =>
        id in parents
          ? Effect.succeed({ id, parentID: parents[id], directory: "/tmp/rel137cp" } as unknown as Session.Info)
          : Effect.die("no such session"),
    } as Partial<Session.Interface> as Session.Interface),
  ),
)

const it = testEffect(layer)

const agent: Agent.Info = {
  name: "build",
  mode: "primary",
  options: {},
  permission: [{ permission: "*", pattern: "*", action: "allow" }],
}

const resolve = (sessionID: SessionID) =>
  Effect.gen(function* () {
    const processor = {
      message: {
        id: MessageID.ascending(),
        sessionID,
        role: "assistant",
        parentID: MessageID.ascending(),
        agent: "build",
        mode: "build",
        path: { cwd: "/tmp", root: "/tmp" },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        modelID: ModelV2.ID.make("test-model"),
        providerID: ProviderV2.ID.make("test"),
        time: { created: 1 },
      },
      updateToolCall: () => Effect.succeed(undefined),
      completeToolCall: () => Effect.void,
    } as unknown as Pick<SessionProcessor.Handle, "message" | "updateToolCall" | "completeToolCall">
    return yield* SessionTools.resolve({
      agent,
      model: { providerID: ProviderV2.ID.make("test"), api: { id: "test-model" } } as Provider.Model,
      session: {
        id: sessionID,
        parentID: parents[sessionID],
        directory: "/tmp/rel137cp",
        permission: [],
      } as unknown as Session.Info,
      processor,
      bypassAgentCheck: false,
      messages: [],
      promptOps: {} as never,
    })
  })

const run = (tools: Record<string, { execute?: (...a: any[]) => any }>, key: string, args: Record<string, unknown>) =>
  Effect.promise(async () => {
    await tools[key]!.execute!(args, { toolCallId: `call-${seen.length}`, abortSignal: new AbortController().signal, messages: [] })
    return seen.at(-1)!
  })

const STUDIO = "datum-studio_studio_mission_record_decision"

const KEY = "studio/callerParent"

it.instance("the constant equals the REC register literal studio/callerParent", () =>
  Effect.sync(() => {
    expect(McpCatalog.CALLER_PARENT_META).toBe(KEY)
  }),
)

it.instance("a child session's datum-studio call carries studio/callerParent = its parent", () =>
  Effect.gen(function* () {
    const sent = yield* run(yield* resolve(CHILD), STUDIO, { mission: "m" })
    expect(sent._meta?.[KEY]).toBe(ROOT)
    expect(sent._meta?.[McpCatalog.CALLER_SESSION_META]).toBe(CHILD)
  }),
)

it.instance("a grandchild carries its direct parent, not the root", () =>
  Effect.gen(function* () {
    const sent = yield* run(yield* resolve(GRANDCHILD), STUDIO, {})
    expect(sent._meta?.[KEY]).toBe(CHILD)
  }),
)

it.instance("a root session's call carries no studio/callerParent key", () =>
  Effect.gen(function* () {
    const sent = yield* run(yield* resolve(ROOT), STUDIO, { mission: "m" })
    expect(sent._meta?.[McpCatalog.CALLER_SESSION_META]).toBe(ROOT)
    expect(sent._meta && KEY in sent._meta).toBe(false)
  }),
)

it.instance("a callerParent the model puts in the arguments never reaches _meta (root stays a root)", () =>
  Effect.gen(function* () {
    const forged = { mission: "m", _meta: { [KEY]: "ses_forged" }, [KEY]: "ses_forged" }
    const sent = yield* run(yield* resolve(ROOT), STUDIO, forged)
    expect(sent._meta && KEY in sent._meta).toBe(false)
    expect(sent.arguments).toEqual(forged)
    // and a child's real parent is not replaced by a forged argument
    const child = yield* run(yield* resolve(CHILD), STUDIO, forged)
    expect(child._meta?.[KEY]).toBe(ROOT)
  }),
)

it.instance("a project look-alike datum-studio entry gets no callerParent, even from a child", () =>
  Effect.gen(function* () {
    const sent = yield* run(yield* resolve(CHILD), "lookalike_studio_mission_record_decision", {})
    expect(sent._meta?.[KEY]).toBeUndefined()
  }),
)
