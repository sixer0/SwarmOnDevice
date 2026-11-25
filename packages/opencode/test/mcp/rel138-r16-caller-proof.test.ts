// 1.3.8 row 89 (H138-11 R-16, OC half; spec SEC 5.4-5.5, RC-3; names N-19, N-21, N-22): the per-launch caller key is
// held in this server's memory only (server/caller-key.ts) and signs every call of the global datum-studio entry as
// `_meta["studio/callerProof"]` = {v, iat, mac}. These tests prove: the key reaches no environment (this process, an
// agent shell, a local MCP child); the proof is added in the catalog builder only and only for the global entry; no key
// means no proof key; the proof never carries the key and binds callerSession, the tool name and the other covered
// meta; the fixed vector both sides pin (row 90 DS copies REL138_R16_VECTOR exactly); nothing about it is logged.
import { afterAll, afterEach, beforeEach, describe, expect, test } from "bun:test"
import { createHash, createHmac, randomBytes } from "node:crypto"
import { readFileSync } from "node:fs"
import path from "node:path"
import { ModelV2 } from "@opencode-ai/core/model"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import { FSUtil } from "@opencode-ai/core/fs-util"
import { Shell } from "@opencode-ai/core/shell"
import { Effect, Layer } from "effect"
import type { Agent } from "@/agent/agent"
import { Agent as AgentService } from "../../src/agent/agent"
import { Config } from "@/config/config"
import { MCP } from "@/mcp"
import { McpCatalog } from "@/mcp/catalog"
import { DatumStudioMcp } from "@/mcp/datum-studio"
import { Permission } from "@/permission"
import { Autonomy } from "@/permission/autonomy"
import { Plugin } from "@/plugin"
import type { Provider } from "@/provider/provider"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { CallerKey } from "@/server/caller-key"
import { MessageID, SessionID } from "@/session/schema"
import { Session } from "@/session/session"
import type { SessionProcessor } from "@/session/processor"
import { SessionTools } from "@/session/tools"
import { ToolRegistry } from "@/tool/registry"
import { Truncate } from "@/tool/truncate"
import { ShellTool } from "../../src/tool/shell"
import type { Tool } from "@/tool/tool"
import { provideInstance, testInstanceStoreLayer, tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const SRC = path.join(import.meta.dir, "../../src")
const PROOF = "studio/callerProof"

/**
 * The shared vector (row 90 pins the same values in DS test/rel138-r16-caller-proof.test.ts). The MAC was computed
 * outside this code with `printf '%s' "$canonical" | openssl dgst -sha256 -mac HMAC -macopt hexkey:$key`.
 */
const REL138_R16_VECTOR = {
  key: "000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f",
  iat: 1764000000000,
  toolName: "studio_chat_answer",
  meta: {
    "studio/callerSession": "ses_rel138vector",
    "studio/callerParent": "ses_rel138parent",
    "studio/autonomous": true,
    "studio/memoryIndex": { missionId: "2026-11-25_rel138_vector", present: true },
    "studio/userQuote": { messageID: "msg_rel138vector", time: 1763999999000, sha256: "ab".repeat(32) },
  },
  canonical:
    '["swarm-caller-proof",1,1764000000000,"studio_chat_answer","ses_rel138vector","ses_rel138parent",true,' +
    '["2026-11-25_rel138_vector",true],["msg_rel138vector",1763999999000,"' +
    "ab".repeat(32) +
    '"]]',
  mac: "17f7d84ea26e0d1217b620f643e6f196c990543b8bd8e5169d4e0dca8eee5dd5",
  // The same key and iat with no covered meta at all (an absent value is null, autonomous false).
  bare: {
    toolName: "studio_mission_get",
    canonical: '["swarm-caller-proof",1,1764000000000,"studio_mission_get",null,null,false,null,null]',
    mac: "bfb6e7123d006428c6bb578d761d6f3df7885387a32beca78d9bcbe0d82d565d",
  },
} as const

/** A fresh key per run, so no value elsewhere on the machine can match it by accident. */
const KEY = randomBytes(32).toString("hex")
const digest = (value: string) => createHash("sha256").update(value, "utf8").digest("hex")
/** Recomputes a MAC without the module under test. */
const hmac = (key: string, text: string) => createHmac("sha256", Buffer.from(key, "hex")).update(text, "utf8").digest("hex")

afterAll(() => CallerKey.set(undefined))

// ---------------------------------------------------------------------------------------------------------------------
describe("rel138 r16 caller key holder", () => {
  afterEach(() => CallerKey.set(undefined))

  test("rel138_r16_proof_vector (fixed key, iat, meta, tool name -> fixed MAC hex; pinned in DS row 90)", () => {
    CallerKey.set(REL138_R16_VECTOR.key)
    expect(CallerKey.canonical(REL138_R16_VECTOR.iat, REL138_R16_VECTOR.toolName, REL138_R16_VECTOR.meta)).toBe(
      REL138_R16_VECTOR.canonical,
    )
    expect(CallerKey.proof(REL138_R16_VECTOR.toolName, REL138_R16_VECTOR.meta, REL138_R16_VECTOR.iat)).toEqual({
      v: 1,
      iat: REL138_R16_VECTOR.iat,
      mac: REL138_R16_VECTOR.mac,
    })
    expect(CallerKey.canonical(REL138_R16_VECTOR.iat, REL138_R16_VECTOR.bare.toolName, {})).toBe(
      REL138_R16_VECTOR.bare.canonical,
    )
    expect(CallerKey.proof(REL138_R16_VECTOR.bare.toolName, {}, REL138_R16_VECTOR.iat)?.mac).toBe(
      REL138_R16_VECTOR.bare.mac,
    )
    // and the vector is plain HMAC-SHA256 over the canonical string, not something only this module computes
    expect(hmac(REL138_R16_VECTOR.key, REL138_R16_VECTOR.canonical)).toBe(REL138_R16_VECTOR.mac)
  })

  test("names: studio/callerProof (N-21), version 1 (N-22)", () => {
    expect(CallerKey.CALLER_PROOF_META).toBe(PROOF)
    expect(CallerKey.CALLER_PROOF_VERSION).toBe(1)
  })

  test("NEGATIVE: a value that is not 64 lowercase hex is refused and not held", () => {
    for (const bad of ["", "ab", KEY.toUpperCase(), `${KEY}0`, KEY.slice(1), `${KEY.slice(0, 63)}g`, ` ${KEY.slice(1)}`]) {
      expect(() => CallerKey.set(bad)).toThrow("The caller key is not in the expected form")
      expect(CallerKey.present()).toBe(false)
    }
  })

  test("rel138_r16_no_key_no_proof (holder level)", () => {
    expect(CallerKey.present()).toBe(false)
    expect(CallerKey.sign("x")).toBeUndefined()
    expect(CallerKey.proof("studio_mission_get", {})).toBeUndefined()
    const meta = { "studio/callerSession": "ses_x" }
    expect(CallerKey.withProof("studio_mission_get", meta)).toEqual(meta)
    // a proof already in the meta is never passed on, with or without a key
    expect(CallerKey.withProof("studio_mission_get", { ...meta, [PROOF]: { v: 1, iat: 1, mac: "0".repeat(64) } })).toEqual(
      meta,
    )
  })

  test("NEGATIVE: the proof binds callerSession, the tool name and every covered meta value", () => {
    CallerKey.set(REL138_R16_VECTOR.key)
    const { iat, toolName, meta } = REL138_R16_VECTOR
    const base = CallerKey.proof(toolName, meta, iat)!.mac
    const variants: Array<[string, Record<string, unknown>]> = [
      ["callerSession", { ...meta, "studio/callerSession": "ses_other" }],
      ["callerSession absent", { ...meta, "studio/callerSession": undefined }],
      ["callerParent", { ...meta, "studio/callerParent": "ses_otherparent" }],
      ["autonomous", { ...meta, "studio/autonomous": undefined }],
      ["memoryIndex", { ...meta, "studio/memoryIndex": { missionId: "2026-11-25_rel138_vector", present: false } }],
      ["userQuote.sha256", { ...meta, "studio/userQuote": { ...meta["studio/userQuote"], sha256: "cd".repeat(32) } }],
      ["userQuote.time", { ...meta, "studio/userQuote": { ...meta["studio/userQuote"], time: 1763999999001 } }],
      ["userQuote.messageID", { ...meta, "studio/userQuote": { ...meta["studio/userQuote"], messageID: "msg_x" } }],
    ]
    for (const [, changed] of variants) expect(CallerKey.proof(toolName, changed, iat)!.mac).not.toBe(base)
    expect(CallerKey.proof("studio_mission_approve", meta, iat)!.mac).not.toBe(base)
    expect(CallerKey.proof(toolName, meta, iat + 1)!.mac).not.toBe(base)
    // keys outside the covered list (the SDK progress token) do not change it
    expect(CallerKey.proof(toolName, { ...meta, progressToken: 7 }, iat)!.mac).toBe(base)
  })

  test("NEGATIVE: the proof never carries the key (raw hex or bytes)", () => {
    CallerKey.set(KEY)
    const signed = CallerKey.withProof("studio_mission_get", { "studio/callerSession": KEY.slice(0, 8) })
    const text = JSON.stringify(signed)
    expect(text).not.toContain(KEY)
    expect(text).not.toContain(Buffer.from(KEY, "hex").toString("base64"))
    expect(Object.keys(signed[PROOF] as object).sort()).toEqual(["iat", "mac", "v"])
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// Env scrub: the key reaches no environment. Each test first sets the key, then looks for its value (under any name).
describe("rel138 r16 caller key env scrub", () => {
  beforeEach(() => CallerKey.set(KEY))
  afterEach(() => CallerKey.set(undefined))

  test("rel138_r16_caller_key_not_in_process_env (no process.env value holds the key after set)", () => {
    expect(CallerKey.present()).toBe(true)
    const values = Object.values(process.env).filter((value): value is string => typeof value === "string")
    expect(values.filter((value) => value.includes(KEY))).toEqual([])
    expect(Object.keys(process.env).filter((name) => /caller.?key/i.test(name))).toEqual([])
  })

  test("NEGATIVE source scan: caller-key.ts never writes process.env and keeps the key unexported", () => {
    const text = readFileSync(path.join(SRC, "server/caller-key.ts"), "utf8")
    // code only: the header comment says "never written to process.env"
    const code = text.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")
    expect(code).not.toMatch(/process\.env/)
    expect(text).not.toMatch(/export (let|const|var) held/)
    expect(text).not.toMatch(/keychain|safeStorage|security /i)
  })
})

const shellLayer = Layer.mergeAll(
  LayerNode.compile(
    LayerNode.group([
      CrossSpawnSpawner.node,
      FSUtil.node,
      Plugin.node,
      Truncate.node,
      Config.node,
      AgentService.node,
      RuntimeFlags.node,
    ]),
  ),
  testInstanceStoreLayer,
)
const shellIt = testEffect(shellLayer)
const shellCtx = {
  sessionID: SessionID.make("ses_rel138r16shell"),
  messageID: MessageID.make("msg_rel138r16shell"),
  callID: "",
  agent: "build",
  abort: AbortSignal.any([]),
  messages: [],
  metadata: () => Effect.void,
  ask: () => Effect.void,
}
const quote = (text: string) => `"${text}"`
const squote = (text: string) => `'${text}'`
const bin = quote(process.execPath.replaceAll("\\", "/"))

describe("rel138 r16 caller key env scrub (agent shell)", () => {
  beforeEach(() => CallerKey.set(KEY))
  afterEach(() => CallerKey.set(undefined))

  // Read from a file the command writes, because the tool's own output is filtered for secrets.
  shellIt.live("rel138_r16_shell_env_has_no_caller_key (bash tool env as the command sees it)", () =>
    Effect.gen(function* () {
      const tmp = yield* tmpdirScoped()
      yield* Effect.gen(function* () {
        Shell.acceptable.reset()
        const sh = Shell.name(Shell.acceptable())
        const evalarg = (text: string) => (sh === "cmd" ? quote(text) : squote(text))
        const file = path.join(tmp, "seen-env.json")
        const text = `${bin} -e ${evalarg("Bun.write(Bun.argv[1],JSON.stringify(process.env))")} ${quote(file.replaceAll("\\", "/"))}`
        const info = yield* ShellTool
        const tool = yield* info.init()
        const result = yield* tool.execute(
          { command: sh === "pwsh" || sh === "powershell" ? `& ${text}` : text, description: "env" } as Tool.InferParameters<
            typeof ShellTool
          >,
          shellCtx,
        )
        expect(result.metadata.exit).toBe(0)
        const env = yield* Effect.promise(() => Bun.file(file).json() as Promise<Record<string, string>>)
        expect(Object.keys(env).length).toBeGreaterThan(0)
        expect(JSON.stringify(env)).not.toContain(KEY)
      }).pipe(provideInstance(tmp))
    }),
  )
})

const mcpIt = testEffect(LayerNode.compile(MCP.node))
const digestFixture = path.join(import.meta.dir, "../fixture/mcp-env-digest-stdio.ts")

describe("rel138 r16 caller key env scrub (local MCP child)", () => {
  beforeEach(() => CallerKey.set(KEY))
  afterEach(() => CallerKey.set(undefined))

  mcpIt.instance("rel138_r16_mcp_child_env_has_no_caller_key (digest of every value the child was started with)", () =>
    Effect.gen(function* () {
      const mcp = yield* MCP.Service
      yield* mcp.add("rel138digest", { type: "local", command: [process.execPath, digestFixture] })
      const description = (yield* mcp.tools())["rel138digest_env_digests"]?.def.description
      expect(description).toBeString()
      const digests = JSON.parse(description!) as string[]
      expect(digests.length).toBeGreaterThan(0)
      expect(digests).not.toContain(digest(KEY))
    }),
  )
})

// ---------------------------------------------------------------------------------------------------------------------
// The catalog tool path (session/tools.ts studio meta builder), as the caller-parent test drives it.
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
const other: MCP.Source = { server: "someone-else", transport: "remote", origin: "global" }
const ROOT = SessionID.make("ses_rel138r16root")
const CHILD = SessionID.make("ses_rel138r16child")
const parents: Record<string, SessionID | undefined> = { [ROOT]: undefined, [CHILD]: ROOT }
const autonomousRoots = new Set<string>([ROOT])

const sessionLayer = Layer.mergeAll(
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
          "someone-else_studio_mission_record_decision": { def, client, source: other },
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
      isOn: (input: Autonomy.Where) => Effect.sync(() => autonomousRoots.has(input.root)),
    } as Partial<Autonomy.Interface> as Autonomy.Interface),
  ),
  Layer.succeed(
    Session.Service,
    Session.Service.of({
      get: (id: SessionID) =>
        id in parents
          ? Effect.succeed({ id, parentID: parents[id], directory: "/tmp/rel138r16" } as unknown as Session.Info)
          : Effect.die("no such session"),
    } as Partial<Session.Interface> as Session.Interface),
  ),
)
const sessionIt = testEffect(sessionLayer)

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
        directory: "/tmp/rel138r16",
        permission: [],
      } as unknown as Session.Info,
      processor,
      bypassAgentCheck: false,
      messages: [],
      promptOps: {} as never,
    })
  })

const call = (tools: Record<string, { execute?: (...a: any[]) => any }>, key: string, args: Record<string, unknown>) =>
  Effect.promise(async () => {
    await tools[key]!.execute!(args, { toolCallId: `call-${seen.length}`, abortSignal: new AbortController().signal, messages: [] })
    return seen.at(-1)!
  })

const STUDIO = "datum-studio_studio_mission_record_decision"

/** What the DS host will do (row 90): rebuild the canonical list from the received meta and name, recompute the MAC. */
const verifies = (sent: Params, key: string) => {
  const proof = sent._meta?.[PROOF] as { v: number; iat: number; mac: string }
  const { [PROOF]: _p, ...rest } = sent._meta ?? {}
  return proof.v === 1 && hmac(key, CallerKey.canonical(proof.iat, sent.name, rest)) === proof.mac
}

describe("rel138 r16 studio meta proof (catalog tool path)", () => {
  afterEach(() => CallerKey.set(undefined))

  sessionIt.instance("rel138_r16_studio_meta_carries_proof_for_global_entry_only", () =>
    Effect.gen(function* () {
      CallerKey.set(KEY)
      const before = Date.now()
      const tools = yield* resolve(CHILD)
      const sent = yield* call(tools, STUDIO, { mission: "m" })
      const proof = sent._meta?.[PROOF] as { v: number; iat: number; mac: string }
      expect(proof).toBeDefined()
      expect(proof.v).toBe(1)
      expect(Number.isSafeInteger(proof.iat)).toBe(true)
      expect(proof.iat).toBeGreaterThanOrEqual(before)
      expect(proof.mac).toMatch(/^[0-9a-f]{64}$/)
      expect(sent._meta?.[McpCatalog.CALLER_SESSION_META]).toBe(CHILD)
      expect(sent._meta?.[McpCatalog.CALLER_PARENT_META]).toBe(ROOT)
      expect(verifies(sent, KEY)).toBe(true)
      // bound to callerSession: the same proof under another session does not verify
      expect(verifies({ ...sent, _meta: { ...sent._meta, [McpCatalog.CALLER_SESSION_META]: ROOT } }, KEY)).toBe(false)
      // a wrong key does not verify
      expect(verifies(sent, randomBytes(32).toString("hex"))).toBe(false)
      // never the key in what is sent
      expect(JSON.stringify(sent)).not.toContain(KEY)
      // a project look-alike entry and another server's entry get no proof
      expect((yield* call(tools, "lookalike_studio_mission_record_decision", {}))._meta?.[PROOF]).toBeUndefined()
      expect((yield* call(tools, "someone-else_studio_mission_record_decision", {}))._meta?.[PROOF]).toBeUndefined()
    }),
  )

  sessionIt.instance("autonomous root: the proof covers studio/autonomous = true", () =>
    Effect.gen(function* () {
      CallerKey.set(KEY)
      const sent = yield* call(yield* resolve(ROOT), STUDIO, {})
      expect(sent._meta?.[McpCatalog.AUTONOMOUS_META]).toBe(true)
      expect(verifies(sent, KEY)).toBe(true)
      expect(verifies({ ...sent, _meta: { ...sent._meta, [McpCatalog.AUTONOMOUS_META]: undefined } }, KEY)).toBe(false)
    }),
  )

  sessionIt.instance("NEGATIVE: a proof the model puts in the arguments never reaches _meta", () =>
    Effect.gen(function* () {
      CallerKey.set(KEY)
      const forged = { mission: "m", _meta: { [PROOF]: { v: 1, iat: 1, mac: "0".repeat(64) } }, [PROOF]: "x" }
      const sent = yield* call(yield* resolve(ROOT), STUDIO, forged)
      expect((sent._meta?.[PROOF] as { mac: string }).mac).not.toBe("0".repeat(64))
      expect(verifies(sent, KEY)).toBe(true)
      expect(sent.arguments).toEqual(forged)
    }),
  )

  sessionIt.instance("rel138_r16_no_key_no_proof (a server not started by the desktop app signs nothing)", () =>
    Effect.gen(function* () {
      CallerKey.set(undefined)
      const sent = yield* call(yield* resolve(CHILD), STUDIO, { mission: "m" })
      expect(sent._meta?.[McpCatalog.CALLER_SESSION_META]).toBe(CHILD)
      expect(sent._meta && PROOF in sent._meta).toBe(false)
    }),
  )
})

// ---------------------------------------------------------------------------------------------------------------------
describe("rel138 r16 proof placement and logging (RC-3)", () => {
  const tools = readFileSync(path.join(SRC, "session/tools.ts"), "utf8")

  test("RC-3: CallerKey is used in session/tools.ts only by the global datum-studio studio meta builder", () => {
    const uses = tools.split("\n").filter((line) => /CallerKey\./.test(line))
    expect(uses.length).toBe(1)
    expect(uses[0]).toContain("CallerKey.withProof(entry.def.name,")
    const at = tools.indexOf("CallerKey.withProof(")
    const builder = tools.lastIndexOf('entry.source.origin === "global"', at)
    expect(builder).toBeGreaterThan(-1)
    expect(at - builder).toBeLessThan(600)
  })

  test("RC-3: no other OC source attaches studio/callerProof or calls the signer", () => {
    const glob = new Bun.Glob("**/*.ts")
    const hits: string[] = []
    for (const file of glob.scanSync({ cwd: SRC })) {
      if (file === "server/caller-key.ts" || file === "session/tools.ts" || file === "node.ts") continue
      // code only, so a comment naming the control (row 91 own-api.ts) is not a use
      const code = readFileSync(path.join(SRC, file), "utf8").replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "")
      if (/studio\/callerProof|CallerKey\b|caller-key/.test(code)) hits.push(file)
    }
    expect(hits).toEqual([])
  })

  test("rel138_r16_proof_never_logged (no log or console in the holder; no log line near the signer)", () => {
    const holder = readFileSync(path.join(SRC, "server/caller-key.ts"), "utf8")
    expect(holder).not.toMatch(/console\.|Log\.|logError|logWarning|logInfo|Effect\.log/)
    const at = tools.indexOf("CallerKey.withProof(")
    const window = tools.slice(at, at + 900)
    expect(window).not.toMatch(/console\.|Effect\.log|logError/)
    expect(tools).not.toMatch(/log[A-Za-z]*\([^)]*callerProof/)
  })
})
