// 1.3.8 row 130b (security re-review L-3, C17 follow-up 1, decision C41): the chat-quote proof took its message time
// from `info.time.created`, which the message view builds from the upserted `data` json. Any write that re-dates `data`
// (F-1, the /sync/replay in-batch re-date L-1, or a future upsert door) moved the proof time past a decision request.
// The proof now takes a direct message's time from the stored `time_created` column, which no upsert changes, and a
// user message with no stored row gives no proof.
//
// Run targeted: cd packages/opencode && bun test test/session/rel138-130b-l3-quote-stored-time.test.ts
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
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
import { ToolRegistry } from "@/tool/registry"
import { Truncate } from "@/tool/truncate"
import { ModelV2 } from "@opencode-ai/core/model"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { testEffect } from "../lib/effect"
import { eq } from "drizzle-orm"
import { MessageTable } from "@opencode-ai/core/session/sql"
import { AppRuntime } from "@/effect/app-runtime"
import { Database } from "@opencode-ai/core/database/database"
import { DesktopNonce } from "@/server/desktop-nonce"
import { SessionTools } from "@/session/tools"
import { Server } from "@/server/server"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"
import { testProviderConfig } from "../lib/test-provider"

const NONCE = "rel138-130b-l3-nonce-0123456789abcdefghij"
const HEADER = "x-swarm-desktop-nonce"
const PERSON = "Ya, lanjutkan dengan opsi revisi bab tiga."
const QUOTE = "lanjutkan dengan opsi revisi"

type Msgs = Parameters<typeof SessionTools.chatQuoteProof>[0]
const app = () => Server.Default().app
const post = (url: string, directory: string, body: unknown, headers: Record<string, string> = {}) =>
  app().request(url, {
    method: "POST",
    headers: { "x-opencode-directory": directory, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  })
const stored = async (directory: string, sessionID: string) =>
  (await (await app().request(`/session/${sessionID}/message`, { headers: { "x-opencode-directory": directory } })).json()) as Msgs
const db = <A>(f: (db: Database.Interface["db"]) => Effect.Effect<A>) =>
  AppRuntime.runPromise(Effect.gen(function* () { return yield* f((yield* Database.Service).db) }))
const timeCreated = (id: string) =>
  db((d) =>
    d.select({ t: MessageTable.time_created }).from(MessageTable).where(eq(MessageTable.id, id as never)).get().pipe(Effect.orDie),
  ).then((r) => r!.t)
// Re-date the upserted json only, as any upsert door would (the column stays: CORE session/projector.ts onConflict sets data).
const redateData = (id: string, created: number) =>
  db((d) =>
    Effect.gen(function* () {
      const r = yield* d.select({ data: MessageTable.data }).from(MessageTable).where(eq(MessageTable.id, id as never)).get().pipe(Effect.orDie)
      const data = { ...(r!.data as unknown as Record<string, any>), time: { created } }
      yield* d.update(MessageTable).set({ data: data as never }).where(eq(MessageTable.id, id as never)).run().pipe(Effect.orDie)
    }),
  )
const config = { config: { ...testProviderConfig("http://127.0.0.1:9/v1"), model: "test/test-model" } }

beforeEach(() => DesktopNonce.set(NONCE))
afterEach(async () => {
  DesktopNonce.set(undefined)
  await disposeAllInstances()
  await resetDatabase()
})

// 1.3.9 row 109o (107R R4): the two stored-time behaviour tests (`rel138_l3_proof_time_from_time_created_after_data_redate`,
// `rel138_l3_no_stored_row_no_proof`) moved to the production-path block below. They used to call the test-only wrapper
// `storedQuoteProof`, which production no longer called; they now run resolve -> chatQuoteMeta with the server database.
describe("rel138 130b L-3: the quote proof time is the stored time_created column (in-memory app.request, no port)", () => {
  test("chatQuoteProof with a stored-time map takes the map's time; without the id in the map there is no proof", () => {
    const msg = {
      info: { id: "msg_l3pure", sessionID: "ses_l3", role: "user", time: { created: 9_999 } },
      parts: [{ id: "prt_l3", sessionID: "ses_l3", messageID: "msg_l3pure", type: "text", text: PERSON, metadata: { swarmPersonTyped: true } }],
    }
    const msgs = [msg] as unknown as Msgs
    expect(SessionTools.chatQuoteProof(msgs, QUOTE)).toMatchObject({ time: 9_999 })
    expect(SessionTools.chatQuoteProof(msgs, QUOTE, new Map([["msg_l3pure", 1_000]]))).toMatchObject({ time: 1_000 })
    expect(SessionTools.chatQuoteProof(msgs, QUOTE, new Map())).toBeUndefined()
  })

  test("the tool meta builder reads the stored column when the database is there (source pin)", () => {
    const src = readFileSync(path.join(import.meta.dir, "../../src/session/tools.ts"), "utf8")
    const meta = src.slice(src.indexOf("const chatQuoteMeta"), src.indexOf("const missionIndexed"))
    // 1.3.9 row 109f (107 ISSUE 15): chatQuoteMeta now reads the stored-time map once for every scoped tool, so the pin
    // names that read instead of the wrapper (removed in row 109o).
    expect(meta.includes("storedTimes(input.session.id, messages)")).toBe(true)
    expect(meta.includes("chatQuoteProof(messages, quote, times)")).toBe(true)
    expect(src.includes("MessageTable.time_created")).toBe(true)
  })
})

// ---------- the production path: SessionTools.resolve -> chatQuoteMeta with the real database ----------
// The same tool-layer stubs as rel137-b8-chat-quote.test.ts, except that Database.Service is the server's own in-memory
// database (as prompt.ts now provides it to resolve) and there is NO view-time seam. Session.messages returns the API
// view, whose `info.time.created` was re-dated in `data`; the meta must carry the stored `time_created`.
type Params = { name: string; arguments?: Record<string, unknown>; _meta?: Record<string, unknown> }
const seen: Params[] = []
const views: Record<string, Msgs> = {}
const client = {
  callTool: async (params: Params) => {
    seen.push(params)
    return { content: [{ type: "text", text: "ok" }] }
  },
} as unknown as MCP.McpTool["client"]
const mk = (name: string) => ({ name, description: name, inputSchema: { type: "object" as const, properties: {} } })
const source: MCP.Source = { server: DatumStudioMcp.DATUM_STUDIO_MCP, transport: "remote", origin: "global" }
const ANSWER = "datum-studio_studio_mission_answer_decision"
const stubs = Layer.mergeAll(
  Layer.succeed(Plugin.Service, Plugin.Service.of({ init: () => Effect.void, list: () => Effect.succeed([]), trigger: (_n, _i, o) => Effect.succeed(o) } satisfies Plugin.Interface)),
  Layer.succeed(
    Permission.Service,
    Permission.Service.of({ ask: () => Effect.void, reply: () => Effect.succeed(undefined), grant: () => Effect.void, list: () => Effect.succeed([]) } satisfies Permission.Interface),
  ),
  Layer.succeed(
    MCP.Service,
    MCP.Service.of({
      tools: () => Effect.succeed({ [ANSWER]: { def: mk("studio_mission_answer_decision"), client, source } }),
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
  Layer.succeed(ToolRegistry.Service, ToolRegistry.Service.of({ ids: () => Effect.succeed([]), all: () => Effect.succeed([]), named: () => Effect.die("unused"), tools: () => Effect.succeed([]) })),
  Layer.succeed(Autonomy.Service, Autonomy.Service.of({ isOn: () => Effect.succeed(false) } as Partial<Autonomy.Interface> as Autonomy.Interface)),
  Layer.succeed(
    Session.Service,
    Session.Service.of({
      get: (id: SessionID) => Effect.succeed({ id, directory: "/tmp/rel138l3" } as unknown as Session.Info),
      messages: (input: { sessionID: SessionID }) => Effect.succeed((views[input.sessionID] ?? []) as never),
    } as Partial<Session.Interface> as Session.Interface),
  ),
)
const serverDatabase = Layer.effect(Database.Service, Effect.promise(() => AppRuntime.runPromise(Database.Service)))
const withDb = testEffect(Layer.merge(stubs, serverDatabase))
const noDb = testEffect(stubs)
const agent: Agent.Info = { name: "build", mode: "primary", options: {}, permission: [{ permission: "*", pattern: "*", action: "allow" }] }
const resolve = (sessionID: SessionID) =>
  SessionTools.resolve({
    agent,
    model: { providerID: ProviderV2.ID.make("test"), api: { id: "test-model" } } as Provider.Model,
    session: { id: sessionID, directory: "/tmp/rel138l3", permission: [] } as unknown as Session.Info,
    processor: {
      message: { id: MessageID.ascending(), sessionID, role: "assistant", parentID: MessageID.ascending(), agent: "build", mode: "build", path: { cwd: "/tmp", root: "/tmp" }, cost: 0, tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } }, modelID: ModelV2.ID.make("test-model"), providerID: ProviderV2.ID.make("test"), time: { created: 1 } },
      updateToolCall: () => Effect.succeed(undefined),
      completeToolCall: () => Effect.void,
    } as unknown as Pick<SessionProcessor.Handle, "message" | "updateToolCall" | "completeToolCall">,
    bypassAgentCheck: false,
    messages: [],
    promptOps: {} as never,
  })
const answer = (tools: Record<string, { execute?: (...a: any[]) => any }>) =>
  Effect.promise(async () => {
    await tools[ANSWER]!.execute!(
      { mission: "m", request: "D-2", option: "revise", by: "user", via: "chat", quote: QUOTE },
      { toolCallId: `call-${seen.length}`, abortSignal: new AbortController().signal, messages: [] },
    )
    return seen.at(-1)!
  })
// A typed message stored through the prompt route, then its `data` time moved an hour on; returns the session and t0.
const redatedSession = async () => {
  const tmp = await tmpdir(config)
  const s = (await (await post("/session", tmp.path, {})).json()) as { id: string }
  expect((await post(`/session/${s.id}/message`, tmp.path, { agent: "build", noReply: true, parts: [{ type: "text", text: PERSON }] }, { [HEADER]: NONCE })).status).toBe(200)
  const msg = (await stored(tmp.path, s.id))[0]!
  const t0 = await timeCreated(msg.info.id)
  await redateData(msg.info.id, t0 + 3_600_000)
  views[s.id] = await stored(tmp.path, s.id)
  expect(views[s.id]![0]!.info.time.created).toBe(t0 + 3_600_000)
  return { sessionID: SessionID.make(s.id), messageID: msg.info.id, t0, tmp }
}
// 1.3.9 row 109o (107R R4): the proof chatQuoteMeta sends for `messages` as session `sessionID`'s view (production path).
const metaProof = (sessionID: string, messages: Msgs) =>
  Effect.gen(function* () {
    views[sessionID] = messages
    const sent = yield* answer(yield* resolve(SessionID.make(sessionID)))
    expect(sent.name).toBe("studio_mission_answer_decision")
    return sent._meta?.[McpCatalog.USER_QUOTE_META] as { messageID: string; time: number } | undefined
  })

describe("rel138 130b L-3: the tool meta on the production path", () => {
  withDb.instance("rel138_l3_proof_time_from_time_created_after_data_redate: a re-dated data json does not move the proof time", () =>
    Effect.gen(function* () {
      const r = yield* Effect.promise(redatedSession)
      const requestCreated = r.t0 + 1_000 // a decision request opened after the person spoke
      const view = views[r.sessionID]!
      expect(view[0]!.info.time.created).toBe(r.t0 + 3_600_000) // the API view follows data (the old proof source)
      expect(yield* Effect.promise(() => timeCreated(r.messageID))).toBe(r.t0)
      const p = yield* metaProof(r.sessionID, view)
      expect(p).toMatchObject({ messageID: r.messageID, time: r.t0 })
      // DS (decision-sync.ts) refuses quote-before-request when messageTime <= request.created.
      expect(p!.time <= requestCreated).toBe(true)
      yield* Effect.promise(() => r.tmp[Symbol.asyncDispose]())
    }),
  )

  withDb.instance("rel138_l3_no_stored_row_no_proof: a user message the store does not hold, or holds in another session, gives no proof", () =>
    Effect.gen(function* () {
      const { tmp, a, b, view } = yield* Effect.promise(async () => {
        const tmp = await tmpdir(config)
        const a = (await (await post("/session", tmp.path, {})).json()) as { id: string }
        const b = (await (await post("/session", tmp.path, {})).json()) as { id: string }
        expect((await post(`/session/${a.id}/message`, tmp.path, { agent: "build", noReply: true, parts: [{ type: "text", text: PERSON }] }, { [HEADER]: NONCE })).status).toBe(200)
        return { tmp, a, b, view: await stored(tmp.path, a.id) }
      })
      expect(yield* metaProof(a.id, view)).toMatchObject({ messageID: view[0]!.info.id })
      // Session b holds no such row.
      expect(yield* metaProof(b.id, view)).toBeUndefined()
      // An id that was never stored.
      const ghost = [{ ...view[0]!, info: { ...view[0]!.info, id: "msg_zzzzzzzzzzzzl3ghost00001" } }] as unknown as Msgs
      expect(yield* metaProof(a.id, ghost)).toBeUndefined()
      yield* Effect.promise(() => tmp[Symbol.asyncDispose]())
    }),
  )

  withDb.instance("rel138_l3_production_meta_uses_time_created: resolve with the server database sends the stored time", () =>
    Effect.gen(function* () {
      const r = yield* Effect.promise(redatedSession)
      const sent = yield* answer(yield* resolve(r.sessionID))
      expect(sent._meta?.[McpCatalog.USER_QUOTE_META]).toMatchObject({ messageID: r.messageID, time: r.t0 })
      yield* Effect.promise(() => r.tmp[Symbol.asyncDispose]())
    }),
  )

  noDb.instance("rel138_l3_no_database_fails_closed: without the database and without the test seam no proof is sent", () =>
    Effect.gen(function* () {
      const sessionID = SessionID.make("ses_rel138l3nodb")
      views[sessionID] = [
        {
          info: { id: "msg_l3nodb", sessionID, role: "user", time: { created: 5_000 } },
          parts: [{ id: "prt_l3nodb", sessionID, messageID: "msg_l3nodb", type: "text", text: PERSON, metadata: { swarmPersonTyped: true } }],
        },
      ] as unknown as Msgs
      // The same messages give a proof by the view time when a test opts in, so only the missing database withholds it.
      expect(SessionTools.chatQuoteProof(views[sessionID]!, QUOTE)).toMatchObject({ time: 5_000 })
      const sent = yield* answer(yield* resolve(sessionID))
      expect(sent.name).toBe("studio_mission_answer_decision")
      expect(sent._meta?.[McpCatalog.USER_QUOTE_META]).toBeUndefined()
    }),
  )

  test("prompt.ts provides the database to SessionTools.resolve (source pin)", () => {
    const src = readFileSync(path.join(import.meta.dir, "../../src/session/prompt.ts"), "utf8")
    const pipe = src.slice(src.indexOf("yield* SessionTools.resolve({"), src.indexOf("resolved instanceof MCP.ToolsUnavailableError"))
    expect(pipe.includes("Effect.provideService(Database.Service, database)")).toBe(true)
  })
})
