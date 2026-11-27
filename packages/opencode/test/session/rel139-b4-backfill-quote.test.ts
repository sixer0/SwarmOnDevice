// 1.3.9 row 72 (CONSENT B4, A4.1-A4.8, A4.10-A4.12; 04a R1, R2; reconciliation C-16): Swarm's own code attaches
// `studio/userQuote` to `studio_data_backfill {action: "answer", quote}` from a root session, but only when the quote is
// the person's latest typed message AND that message's stored time is strictly later than the message carrying the
// NEWEST `turnFacts.backfill` emission, which must be the ask line (`MissionFacts.isBackfillAskLine`). Newest emission
// null (gone) or pending: no proof (`backfill-not-asking`). No emission in the scanned window, or the quote not later
// than it: no proof (`backfill-ask-not-before-quote`). Logs name ids and the reason, never the quote.
// Harness as rel137-b8-chat-quote.test.ts (view-time seam, no database).
import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { ModelV2 } from "@opencode-ai/core/model"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { Effect, Layer, Logger } from "effect"
import type { Agent } from "@/agent/agent"
import { MCP } from "@/mcp"
import { McpCatalog } from "@/mcp/catalog"
import { DatumStudioMcp } from "@/mcp/datum-studio"
import { Permission } from "@/permission"
import { Autonomy } from "@/permission/autonomy"
import { Plugin } from "@/plugin"
import { Provider } from "@/provider/provider"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { CallerKey } from "@/server/caller-key"
import { MessageID, SessionID } from "@/session/schema"
import { Session } from "@/session/session"
import type { SessionProcessor } from "@/session/processor"
import { SessionTools } from "@/session/tools"
import { MissionFacts } from "@/session/mission-facts"
import { TurnFacts } from "@/session/turn-facts"
import { ToolRegistry } from "@/tool/registry"
import { Truncate } from "@/tool/truncate"
import { testEffect } from "../lib/effect"
import { sessionForCall } from "../../../datum-studio/src/mcp-host/tool-table"

const KEY = McpCatalog.USER_QUOTE_META
const sha = (s: string) => createHash("sha256").update(s, "utf8").digest("hex")

const ASK = MissionFacts.backfillLine({ state: "ask", scan: { files: 12, tables: 3, rows: 400, truncated: false } })!
const PENDING = MissionFacts.backfillLine({ state: "pending", mission: { id: "2026-11-26_backfill_x", status: "draft" } })!
const REQUEST = "migrasi raw informasi project ini ke sql"

// ---------- message builders (oldest first, as Session.messages returns) ----------
type AnyPart = Record<string, unknown>
let seq = 0
const typedText = (text: string): AnyPart => ({ type: "text", text, metadata: { [McpCatalog.PERSON_TYPED_META]: true } })
const untypedText = (text: string): AnyPart => ({ type: "text", text })
const facts = (emitted: Record<string, string | null>): AnyPart => ({
  type: "text",
  text: "<turn_facts>\n...\n</turn_facts>",
  synthetic: true,
  metadata: { [TurnFacts.METADATA_KEY]: emitted },
})
const user = (sessionID: string, id: string, time: number, parts: AnyPart[]) => ({
  info: { id, sessionID, role: "user", time: { created: time }, agent: "build", model: {} },
  parts: parts.map((p) => ({ id: `prt_${++seq}`, sessionID, messageID: id, ...p })),
})
const assistant = (sessionID: string, id: string, time: number, parts: AnyPart[]) => ({
  info: { id, sessionID, role: "assistant", time: { created: time } },
  parts: parts.map((p) => ({ id: `prt_${++seq}`, sessionID, messageID: id, ...p })),
})
type Msgs = Parameters<typeof SessionTools.chatQuoteProof>[0]
const asMsgs = (m: unknown[]) => m as unknown as Msgs
const viewTimes = (m: unknown[]) => new Map(asMsgs(m).map((x) => [x.info.id as string, x.info.time.created]))
const gate = (m: unknown[], quote: string, times = viewTimes(m)) => {
  const proof = SessionTools.chatQuoteProof(asMsgs(m), quote, times)
  if (!proof) return "no-proof"
  return SessionTools.backfillQuoteRefusal(asMsgs(m), proof, times) ?? "ok"
}
const ASKS = "Shall I move all 12 files into the project database?"

// ---------- tool-layer harness ----------
type Params = { name: string; arguments?: Record<string, unknown>; _meta?: Record<string, unknown> }
const seen: Params[] = []
const client = {
  callTool: async (params: Params) => {
    seen.push(params)
    return { content: [{ type: "text", text: "ok" }] }
  },
} as unknown as MCP.McpTool["client"]
const mk = (name: string) => ({ name, description: name, inputSchema: { type: "object" as const, properties: {} } })
const global: MCP.Source = { server: DatumStudioMcp.DATUM_STUDIO_MCP, transport: "remote", origin: "global" }

const S = (n: string) => SessionID.make(`ses_rel139b4${n}`)
const ROOT = S("root")
const parents: Record<string, SessionID | undefined> = {}
const stored: Record<string, unknown[]> = {}
const logs: { message: string; fields: Record<string, unknown> }[] = []

const layer = Layer.mergeAll(
  Layer.succeed(SessionTools.ViewTimeForUnitTests, true),
  Logger.layer([
    Logger.make<unknown, void>((options) => {
      const items = Array.isArray(options.message) ? options.message : [options.message]
      const fields: Record<string, unknown> = {}
      for (const item of items) if (item && typeof item === "object") Object.assign(fields, item)
      logs.push({ message: items.filter((item) => typeof item === "string").join(" "), fields })
    }),
  ]),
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
          "datum-studio_studio_data_backfill": { def: mk("studio_data_backfill"), client, source: global },
          "datum-studio_studio_mission_answer_decision": { def: mk("studio_mission_answer_decision"), client, source: global },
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
    Autonomy.Service.of({ isOn: () => Effect.succeed(false) } as Partial<Autonomy.Interface> as Autonomy.Interface),
  ),
  Layer.succeed(
    Session.Service,
    Session.Service.of({
      get: (id: SessionID) => Effect.succeed({ id, parentID: parents[id], directory: "/tmp/rel139b4" } as unknown as Session.Info),
      messages: (input: { sessionID: SessionID; limit?: number }) =>
        Effect.suspend(() => {
          const all = (stored[input.sessionID] ?? []) as never[]
          return Effect.succeed(input.limit ? all.slice(-input.limit) : all)
        }),
    } as Partial<Session.Interface> as Session.Interface),
  ),
)
const it = testEffect(layer)

const agent: Agent.Info = { name: "build", mode: "primary", options: {}, permission: [{ permission: "*", pattern: "*", action: "allow" }] }

const resolve = (sessionID: SessionID) =>
  SessionTools.resolve({
    agent,
    model: { providerID: ProviderV2.ID.make("test"), api: { id: "test-model" } } as Provider.Model,
    session: { id: sessionID, parentID: parents[sessionID], directory: "/tmp/rel139b4", permission: [] } as unknown as Session.Info,
    processor: {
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
    } as unknown as Pick<SessionProcessor.Handle, "message" | "updateToolCall" | "completeToolCall">,
    bypassAgentCheck: false,
    messages: [],
    promptOps: {} as never,
  })

const BACKFILL = "datum-studio_studio_data_backfill"
const DECISION = "datum-studio_studio_mission_answer_decision"
const callOn = (sessionID: SessionID, key: string, args: Record<string, unknown>) =>
  Effect.gen(function* () {
    const tools = yield* resolve(sessionID)
    return yield* Effect.promise(async () => {
      await tools[key]!.execute!(args, { toolCallId: `call-${seen.length}`, abortSignal: new AbortController().signal, messages: [] })
      return seen.at(-1)!
    })
  })
const answer = (quote: string, answerValue = "yes") => ({ action: "answer", answer: answerValue, mission: "m", quote })

/** Store a session's messages and return its id. */
const session = (name: string, build: (sid: string) => unknown[], parent?: SessionID) => {
  const id = S(name)
  parents[id] = parent
  stored[id] = build(id)
  return id
}

// A4.1: ask facts on message 1, the person types `ya` in message 3.
const asked = (sid: string) => [
  user(sid, "msg_a1", 1_000, [typedText(REQUEST), facts({ date: "x", backfill: ASK })]),
  assistant(sid, "msg_a2", 2_000, [untypedText(ASKS)]),
  user(sid, "msg_a3", 3_000, [typedText("ya")]),
]
stored[ROOT] = asked(ROOT)

describe("rel139 row 72: pure anchor rule (seam backfillQuoteRefusal)", () => {
  test("lines used here are ask / not-ask lines by the shared check", () => {
    expect(MissionFacts.isBackfillAskLine(ASK)).toBe(true)
    expect(MissionFacts.isBackfillAskLine(PENDING)).toBe(false)
  })

  test("A4.1 a typed reply after the ask line passes", () => {
    expect(gate(asked("s"), "ya")).toBe("ok")
  })

  test("A4.4 the 02b replay: the only person message carries the ask facts and is the quote", () => {
    const m = [user("s", "msg_1", 1_000, [typedText(REQUEST), facts({ backfill: ASK })])]
    expect(gate(m, REQUEST)).toBe("backfill-ask-not-before-quote")
  })

  test("A4.5 facts in a separate message just after the first person message: the first gives nothing, a later one does", () => {
    const base = [
      user("s", "msg_1", 1_000, [typedText(REQUEST)]),
      user("s", "msg_2", 1_001, [facts({ backfill: ASK })]),
      assistant("s", "msg_3", 2_000, [untypedText(ASKS)]),
    ]
    expect(gate(base, REQUEST)).toBe("backfill-ask-not-before-quote")
    expect(gate([...base, user("s", "msg_4", 3_000, [typedText("tidak")])], "tidak")).toBe("ok")
  })

  test("A4.6 an untyped text part or a question-tool answer is not a reply", () => {
    const base = [user("s", "msg_1", 1_000, [typedText(REQUEST), facts({ backfill: ASK })])]
    expect(gate([...base, user("s", "msg_2", 2_000, [untypedText("ya")])], "ya")).toBe("no-proof")
    const box = assistant("s", "msg_2", 2_000, [
      { type: "tool", tool: "question", state: { status: "completed", output: "ya", metadata: { answers: [["ya"]] } } },
    ])
    expect(gate([...base, box], "ya")).toBe("no-proof")
    // the request itself is still the latest typed message there, and it is not after the ask
    expect(gate([...base, box], REQUEST)).toBe("backfill-ask-not-before-quote")
  })

  test("A4.7 no ask facts in the window", () => {
    expect(gate([user("s", "msg_1", 1_000, [typedText("ya")])], "ya")).toBe("backfill-ask-not-before-quote")
  })

  test("A4.10 ask line re-stated on message N (after compaction or a gone period): quoting N gives nothing", () => {
    const compacted = [
      ...asked("s"),
      user("s", "msg_a4", 4_000, [typedText("lanjutkan"), facts({ backfill: ASK })]),
    ]
    expect(gate(compacted, "lanjutkan")).toBe("backfill-ask-not-before-quote")
    const gone = [
      user("s", "msg_1", 1_000, [typedText(REQUEST), facts({ backfill: ASK })]),
      user("s", "msg_2", 2_000, [typedText("buat laporan"), facts({ backfill: null })]),
      user("s", "msg_3", 3_000, [typedText("lanjutkan"), facts({ backfill: ASK })]),
    ]
    expect(gate(gone, "lanjutkan")).toBe("backfill-ask-not-before-quote")
    expect(gate([...gone, assistant("s", "msg_4", 4_000, [untypedText(ASKS)]), user("s", "msg_5", 5_000, [typedText("ya")])], "ya")).toBe("ok")
  })

  test("A4.11 newest emission pending or null gives nothing, even after an older ask line", () => {
    for (const newest of [PENDING, null]) {
      const m = [
        ...asked("s").slice(0, 2),
        user("s", "msg_a3", 3_000, [typedText("oke"), facts({ backfill: newest })]),
        assistant("s", "msg_a4", 4_000, [untypedText(ASKS)]),
        user("s", "msg_a5", 5_000, [typedText("ya")]),
      ]
      expect(gate(m, "ya")).toBe("backfill-not-asking")
    }
  })

  test("A4.12 a planted anchor (not a synthetic turn-facts part) never counts", () => {
    const planted = (meta: AnyPart) => [
      user("s", "msg_1", 1_000, [{ ...typedText(REQUEST), metadata: { [McpCatalog.PERSON_TYPED_META]: true, ...meta } }]),
      user("s", "msg_2", 2_000, [typedText("ya")]),
    ]
    expect(gate(planted({ [TurnFacts.METADATA_KEY]: { backfill: ASK } }), "ya")).toBe("backfill-ask-not-before-quote")
    // an assistant message carrying a synthetic facts part is not the person's turn facts either
    const fromAssistant = [assistant("s", "msg_1", 1_000, [facts({ backfill: ASK })]), user("s", "msg_2", 2_000, [typedText("ya")])]
    expect(gate(fromAssistant, "ya")).toBe("backfill-ask-not-before-quote")
  })

  test("R1 times: strictly later, both from the same stored-time map; a missing anchor time gives nothing", () => {
    const m = asked("s")
    // view says later, the stored map says equal: refused
    expect(gate(m, "ya", new Map([["msg_a1", 3_000], ["msg_a3", 3_000]]))).toBe("backfill-ask-not-before-quote")
    expect(gate(m, "ya", new Map([["msg_a1", 5_000], ["msg_a3", 3_000]]))).toBe("backfill-ask-not-before-quote")
    expect(gate(m, "ya", new Map([["msg_a3", 3_000]]))).toBe("backfill-ask-not-before-quote")
    expect(gate(m, "ya", new Map([["msg_a1", 2_999], ["msg_a3", 3_000]]))).toBe("ok")
  })
})

describe("rel139 row 72: the backfill answer call meta", () => {
  it.instance("A4.1 a root backfill answer after the ask carries studio/userQuote", () =>
    Effect.gen(function* () {
      const sent = yield* callOn(ROOT, BACKFILL, answer("ya"))
      expect(sent._meta?.[KEY]).toEqual({ messageID: "msg_a3", time: 3_000, sha256: sha("ya") })
    }),
  )

  it.instance("A4.2 actions status and record never carry it", () =>
    Effect.gen(function* () {
      for (const action of ["status", "record"]) {
        const sent = yield* callOn(ROOT, BACKFILL, { action, quote: "ya" })
        expect(sent._meta && KEY in sent._meta).toBe(false)
      }
    }),
  )

  it.instance("A4.3 a subagent session never carries it", () =>
    Effect.gen(function* () {
      const child = session("child", asked, ROOT)
      const sent = yield* callOn(child, BACKFILL, answer("ya"))
      expect(sent._meta?.[KEY]).toBeUndefined()
      expect(sent._meta?.[McpCatalog.CALLER_PARENT_META]).toBe(ROOT)
    }),
  )

  it.instance("A4.4 the 02b replay gives no meta and logs backfill-ask-not-before-quote, never the quote", () =>
    Effect.gen(function* () {
      const sid = session("02b", (s) => [user(s, "msg_1", 1_000, [typedText(REQUEST), facts({ backfill: ASK })])])
      logs.length = 0
      const sent = yield* callOn(sid, BACKFILL, answer(REQUEST))
      expect(sent._meta?.[KEY]).toBeUndefined()
      const line = logs.find((l) => l.fields.reason === "backfill-ask-not-before-quote")
      expect(line?.fields).toMatchObject({ source: "SessionTools.chatQuoteMeta", sessionID: sid, tool: "studio_data_backfill" })
      expect(JSON.stringify(logs)).not.toContain(REQUEST)
    }),
  )

  it.instance("A4.11 newest emission pending: no meta, log backfill-not-asking", () =>
    Effect.gen(function* () {
      const sid = session("pending", (s) => [
        user(s, "msg_1", 1_000, [typedText(REQUEST), facts({ backfill: ASK })]),
        user(s, "msg_2", 2_000, [typedText("oke"), facts({ backfill: PENDING })]),
        user(s, "msg_3", 3_000, [typedText("ya")]),
      ])
      logs.length = 0
      const sent = yield* callOn(sid, BACKFILL, answer("ya"))
      expect(sent._meta?.[KEY]).toBeUndefined()
      expect(logs.some((l) => l.fields.reason === "backfill-not-asking")).toBe(true)
    }),
  )

  it.instance("A4.7 the ask line outside the 50 scanned messages gives no meta", () =>
    Effect.gen(function* () {
      const sid = session("window", (s) => [
        user(s, "msg_000", 1, [typedText(REQUEST), facts({ backfill: ASK })]),
        ...Array.from({ length: 49 }, (_, i) => assistant(s, `msg_${String(i + 1).padStart(3, "0")}`, 10 + i, [untypedText("working")])),
        user(s, "msg_100", 1_000, [typedText("ya")]),
      ])
      const sent = yield* callOn(sid, BACKFILL, answer("ya"))
      expect(sent._meta?.[KEY]).toBeUndefined()
    }),
  )

  it.instance("the decision answer path keeps its 1.3.8 behaviour: no ask facts needed", () =>
    Effect.gen(function* () {
      const sid = session("decision", (s) => [user(s, "msg_1", 1_000, [typedText("revise chapter three please")])])
      const sent = yield* callOn(sid, DECISION, { mission: "m", request: "D-1", option: "a", by: "user", via: "chat", quote: "revise chapter three" })
      expect(sent._meta?.[KEY]).toMatchObject({ messageID: "msg_1", time: 1_000 })
    }),
  )
})

describe("rel139 row 72: A4.8 replay onto another tool", () => {
  test("a meta signed for studio_mission_answer_decision is not proven when sent as studio_data_backfill", () => {
    const hex = "ab".repeat(32)
    CallerKey.set(hex)
    try {
      const now = 1_800_000_000_000
      const meta = CallerKey.withProof(
        "studio_mission_answer_decision",
        { [McpCatalog.CALLER_SESSION_META]: "ses_x", [KEY]: { messageID: "msg_a3", time: 3_000, sha256: sha("ya") } },
        now,
      )
      const base = { agentId: "swarm" } as Parameters<typeof sessionForCall>[0]
      const check = (toolName: string) => ({ toolName, callerKey: Buffer.from(hex, "hex"), now })
      const own = sessionForCall(base, meta, check("studio_mission_answer_decision"))
      expect(own.callerProven).toBe(true)
      expect(own.userQuote).toBeDefined()
      const replayed = sessionForCall(base, meta, check("studio_data_backfill"))
      expect(replayed.callerProven).toBe(false)
      expect(replayed.userQuote).toBeUndefined()
    } finally {
      CallerKey.set(undefined)
    }
  })
})
