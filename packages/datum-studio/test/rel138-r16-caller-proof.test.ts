// 1.3.8 row 90 (H138-11 R-16, DS side; spec SEC 5.4-5.5, names N-13, N-14, N-20..N-23; RC-2; MC contract C-1, C-2, C-4):
// the host verifies `studio/callerProof` {v, iat, mac}, an HMAC-SHA256 with the per-launch caller key over the canonical
// list of the call's identity-bearing `_meta`, the tool name and the time. Only a valid proof from agent `swarm` sets
// `callerProven: true`; every other MCP call gets an explicit `false`. `userQuote` and the autonomous mark are read only
// on a proven call. Negatives first: forged, wrong key, moved to another session or tool, stale, replayed, missing.
// No port: the tool table, the mission tools on a temp store, and createHostMcpServer over InMemoryTransport.
// The HTTP endpoint negative lives in rel138-r16-caller-proof-endpoint.test.ts (binds a port).
import { useStudioEnv } from "./ported/_env"
import { afterAll, describe, expect, test } from "bun:test"
import { createHmac, randomBytes } from "node:crypto"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js"
import { loadConfig } from "../vendor/scripts/studio/mcp/config"
import { BASE as API_BASE, memNodeFs, ROOT, SECRET } from "./ported/mcp/mcp-harness"
import { createHostMcpServer } from "../src/mcp-host/mcp-server.ts"
import { autonomousModeOf, missionTools, writeOptions } from "../src/mcp-host/mission/mission-tools.ts"
import { HostConfigError, startStudioHostServer } from "../src/mcp-host/start.ts"
import {
  CALLER_PROOF_MAX_SKEW_MS,
  CALLER_PROOF_META,
  CALLER_PROOF_REASONS,
  callerProofCanonical,
  sessionForCall,
  USER_QUOTE_META,
  type CallerProofReason,
  type HostToolExtension,
  type HostToolSession,
} from "../src/mcp-host/tool-table.ts"
import { SqliteStudioStore } from "../src/store/index.ts"
import { chatQuoteSha256, verifyChatQuote } from "../src/store/mission/decision-sync.ts"
import { signCallerMeta, TEST_CALLER_KEY } from "./_rel138-caller-proof.ts"

useStudioEnv()

/** = OC test/mcp/rel138-r16-caller-proof.test.ts REL138_R16_VECTOR (row 89), copied exactly (pin). */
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
  bare: {
    toolName: "studio_mission_get",
    canonical: '["swarm-caller-proof",1,1764000000000,"studio_mission_get",null,null,false,null,null]',
    mac: "bfb6e7123d006428c6bb578d761d6f3df7885387a32beca78d9bcbe0d82d565d",
  },
} as const

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const TOOL = "studio_mission_answer_decision"
const NOW = 1_800_000_000_000
const KEY = TEST_CALLER_KEY
const SWARM: HostToolSession = { sessionId: "mcp-r16-swarm", agentId: "swarm", fileRoot: "/private/tmp/claude-501/r16", callerSession: "ses_r16initroot" }
const CLAUDE: HostToolSession = { ...SWARM, sessionId: "mcp-r16-claude", agentId: "claude" }
const QUOTE = "yes, approve the plan"
const quote = (messageID = "msg_r16quote01", time = NOW - 5_000) => ({ [USER_QUOTE_META]: { messageID, time, sha256: chatQuoteSha256(QUOTE) } })
const META: S = { "studio/callerSession": "ses_r16callroot", "studio/autonomous": true, ...quote() }

/** The host's verdict on one call, with the reasons it reported. */
function verdict(base: HostToolSession, meta: unknown, opts: { tool?: string; key?: Buffer | null; now?: number } = {}) {
  const reasons: CallerProofReason[] = []
  const s = sessionForCall(base, meta, { toolName: opts.tool ?? TOOL, ...(opts.key === null ? {} : { callerKey: opts.key ?? KEY }), now: opts.now ?? NOW, onInvalid: (r) => reasons.push(r) })
  return { s, reasons }
}
const signed = (meta: S, opts: { tool?: string; key?: Buffer; iat?: number } = {}) => signCallerMeta(meta, opts.tool ?? TOOL, opts.key ?? KEY, opts.iat ?? NOW)
const expectUnproven = (s: HostToolSession) => {
  expect(s.callerProven).toBe(false)
  expect(s.userQuote).toBeUndefined()
  expect(s.autonomousMode).toBeUndefined()
  expect(autonomousModeOf(s)).toBe(false)
}

describe("rel138 r16 negatives: an unproven call never carries userQuote or autonomous", () => {
  test("rel138_r16_forged_swarm_session_without_proof_userquote_ignored (CHAT_ANSWER_REFUSED quote-not-verified)", () => {
    const { s, reasons } = verdict(SWARM, META)
    expectUnproven(s)
    expect(reasons).toEqual(["missing"])
    expect(() => verifyChatQuote(s, QUOTE)).toThrow(expect.objectContaining({ code: "CHAT_ANSWER_REFUSED", details: expect.objectContaining({ reason: "quote-not-verified" }) }))
  })

  test("rel138_r16_forged_autonomous_without_proof_not_autonomous (writeOptions carries autonomousMode false)", () => {
    const { s } = verdict(SWARM, { "studio/autonomous": true })
    expectUnproven(s)
    expect(writeOptions({}, s).autonomousMode).toBe(false)
    // defence in depth: a session that claims the mark without a proof is still not autonomous
    expect(autonomousModeOf({ ...SWARM, autonomousMode: true })).toBe(false)
    expect(autonomousModeOf({ ...SWARM, autonomousMode: true, callerProven: false })).toBe(false)
  })

  test("rel138_r16_wrong_key_mismatch", () => {
    const { s, reasons } = verdict(SWARM, signed(META, { key: randomBytes(32) }))
    expectUnproven(s)
    expect(reasons).toEqual(["mismatch"])
  })

  test("rel138_r16_proof_bound_to_meta: change userQuote.sha256, callerSession (C-2), callerParent, autonomous or memoryIndex -> mismatch", () => {
    const good: S = signed({ ...META, "studio/callerParent": "ses_r16parent", "studio/memoryIndex": { missionId: "2026-11-25_r16", present: true } })
    const tampered: S[] = [
      { ...good, [USER_QUOTE_META]: { ...good[USER_QUOTE_META], sha256: "cd".repeat(32) } },
      { ...good, [USER_QUOTE_META]: { ...good[USER_QUOTE_META], messageID: "msg_r16other" } },
      { ...good, "studio/callerSession": "ses_r16holder" },
      { ...good, "studio/callerParent": "ses_r16otherparent" },
      { ...good, "studio/autonomous": false },
      { ...good, "studio/memoryIndex": { missionId: "2026-11-25_r16", present: false } },
    ]
    const { [USER_QUOTE_META]: _q, ...withoutQuote } = good
    tampered.push(withoutQuote, { ...good, "studio/callerSession": undefined })
    for (const meta of tampered) {
      const { s, reasons } = verdict(SWARM, meta)
      expectUnproven(s)
      expect(reasons).toEqual(["mismatch"])
    }
    expect(verdict(SWARM, good).s.callerProven).toBe(true)
  })

  test("rel138_r16_proof_bound_to_tool_name", () => {
    const { s, reasons } = verdict(SWARM, signed(META, { tool: "studio_mission_get" }), { tool: TOOL })
    expectUnproven(s)
    expect(reasons).toEqual(["mismatch"])
  })

  test("rel138_r16_stale_iat_unproven (past and future beyond 120 s; the edge itself passes)", () => {
    expect(CALLER_PROOF_MAX_SKEW_MS).toBe(120_000)
    for (const iat of [NOW - CALLER_PROOF_MAX_SKEW_MS - 1, NOW + CALLER_PROOF_MAX_SKEW_MS + 1, NOW - 3_600_000]) {
      const { s, reasons } = verdict(SWARM, signed(META, { iat }))
      expectUnproven(s)
      expect(reasons).toEqual(["stale"])
    }
    for (const iat of [NOW - CALLER_PROOF_MAX_SKEW_MS, NOW + CALLER_PROOF_MAX_SKEW_MS]) expect(verdict(SWARM, signed(META, { iat })).s.callerProven).toBe(true)
  })

  test("rel138_r16_replayed_proof_after_skew_unproven (the same signed meta sent again later)", () => {
    const meta = signed(META)
    expect(verdict(SWARM, meta).s.callerProven).toBe(true)
    const late = verdict(SWARM, meta, { now: NOW + CALLER_PROOF_MAX_SKEW_MS + 1 })
    expectUnproven(late.s)
    expect(late.reasons).toEqual(["stale"])
  })

  test("rel138_r16_malformed_proof_unproven", () => {
    const good = signed(META)[CALLER_PROOF_META] as S
    const bad: unknown[] = [
      "proof",
      null,
      [good],
      { ...good, v: 2 },
      { ...good, iat: String(good.iat) },
      { ...good, iat: 1.5 },
      { ...good, mac: good.mac.toUpperCase() },
      { ...good, mac: good.mac.slice(2) },
      { v: 1, iat: good.iat },
    ]
    for (const p of bad) {
      const { s, reasons } = verdict(SWARM, { ...META, [CALLER_PROOF_META]: p })
      expectUnproven(s)
      expect(reasons).toEqual(["malformed"])
    }
    // a covered meta value of the wrong type
    for (const extra of [{ "studio/callerSession": 7 }, { "studio/autonomous": "true" }, { [USER_QUOTE_META]: "msg" }]) {
      const meta = signed({ ...META, ...extra })
      expect(verdict(SWARM, meta).reasons).toEqual(["malformed"])
    }
  })

  test("rel138_r16_missing_proof_unproven; no meta at all is unproven too", () => {
    for (const meta of [META, {}, undefined, null, "x"]) {
      const { s, reasons } = verdict(SWARM, meta)
      expectUnproven(s)
      expect(reasons).toEqual(["missing"])
    }
  })

  test("rel138_r16_claude_agent_with_proof_ignored / rel138_r16_claude_agent_caller_proven_false (C-4, RC-2; no log)", () => {
    const { s, reasons } = verdict(CLAUDE, signed(META))
    expect(s.callerProven).toBe(false)
    expect(s.userQuote).toBeUndefined()
    expect(autonomousModeOf(s)).toBe(false)
    expect(reasons).toEqual([])
  })

  test("rel138_r16_no_key_caller_proven_false (RC-2: host without a key, explicit false, no log)", () => {
    for (const key of [null, Buffer.alloc(0)]) {
      const { s, reasons } = verdict(SWARM, signed(META), { key })
      expectUnproven(s)
      expect(reasons).toEqual([])
    }
    // no check object at all (an in-process caller of sessionForCall): never proven
    expectUnproven(sessionForCall(SWARM, signed(META)))
  })

  test("rel138_r16_proof_not_carried_from_initialize_or_earlier_call", () => {
    const init: HostToolSession = { ...SWARM, callerProven: true, autonomousMode: true, userQuote: { messageID: "msg_r16init", time: NOW - 1, sha256: "ab".repeat(32) } }
    const { s } = verdict(init, {})
    expectUnproven(s)
    const first = verdict(SWARM, signed(META)).s
    expect(first.callerProven).toBe(true)
    const next = verdict(first, { "studio/autonomous": true })
    expectUnproven(next.s)
  })
})

describe("rel138 r16 a valid proof", () => {
  test("rel138_r16_valid_proof_sets_caller_proven (userQuote and autonomous read as in 1.3.7)", () => {
    const { s, reasons } = verdict(SWARM, signed(META))
    expect(reasons).toEqual([])
    expect(s.callerProven).toBe(true)
    expect(s.callerSession).toBe("ses_r16callroot")
    expect(s.autonomousMode).toBe(true)
    expect(autonomousModeOf(s)).toBe(true)
    expect(writeOptions({}, s).autonomousMode).toBe(true)
    expect(verifyChatQuote(s, QUOTE)).toEqual({ messageID: "msg_r16quote01", messageTime: NOW - 5_000 })
  })

  test("rel138_r16_proof_vector (pin, same vector as OC row 89)", () => {
    const v = REL138_R16_VECTOR
    expect(callerProofCanonical(v.iat, v.toolName, v.meta)).toBe(v.canonical)
    expect(callerProofCanonical(v.iat, v.bare.toolName, {})).toBe(v.bare.canonical)
    const key = Buffer.from(v.key, "hex")
    expect(createHmac("sha256", key).update(v.canonical, "utf8").digest("hex")).toBe(v.mac)
    expect(createHmac("sha256", key).update(v.bare.canonical, "utf8").digest("hex")).toBe(v.bare.mac)
    // and the host accepts exactly that proof
    const at = (meta: S, tool: string, mac: string) => sessionForCall({ ...SWARM, sessionId: "mcp-r16-vector" }, { ...meta, [CALLER_PROOF_META]: { v: 1, iat: v.iat, mac } }, { toolName: tool, callerKey: key, now: v.iat })
    expect(at(v.meta, v.toolName, v.mac).callerProven).toBe(true)
    expect(at({}, v.bare.toolName, v.bare.mac).callerProven).toBe(true)
    expect(at(v.meta, v.toolName, v.bare.mac).callerProven).toBe(false)
    // OC's test holds the same vector values
    const oc = readFileSync(path.resolve(import.meta.dir, "../../opencode/test/mcp/rel138-r16-caller-proof.test.ts"), "utf8")
    for (const value of [v.key, String(v.iat), v.mac, v.bare.mac, v.bare.canonical]) expect(oc).toContain(value)
  })

  test("rel138_r16_caller_proof_meta_equal_oc (pin, like CALLER_PARENT_META)", () => {
    const oc = readFileSync(path.resolve(import.meta.dir, "../../opencode/src/server/caller-key.ts"), "utf8")
    expect(oc.match(/export const CALLER_PROOF_META = "([^"]+)"/)?.[1]).toBe(CALLER_PROOF_META)
    expect(oc.match(/export const CALLER_PROOF_VERSION = (\d+)/)?.[1]).toBe("1")
    expect(CALLER_PROOF_REASONS).toEqual(["missing", "malformed", "stale", "mismatch"])
  })
})

describe("rel138 r16 through the mission tools (temp store)", () => {
  const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel138-r16-"))
  const PROJECT = path.join(RUN, "project")
  mkdirSync(PROJECT, { recursive: true })
  let tick = NOW
  const store = new SqliteStudioStore()
  const ready = store.open(path.join(RUN, "store"), { release: "1.3.8", log: () => {}, agentClock: () => ++tick })
  afterAll(async () => {
    await store.close()
    rmSync(RUN, { recursive: true, force: true })
  })
  const tools = missionTools(store, { log: () => {} })
  const tool = (name: string) => tools.find((t) => t.name === name)! as S
  const base: HostToolSession = { ...SWARM, fileRoot: PROJECT }
  const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
  const draft = (id: string) => store.transaction(async (t) => void store.missions.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1")] } as never))
  const record = async (id: string, s: HostToolSession) => (await tool("studio_mission_record_decision").call({ mission: id, decision: { id: "C1", by: "controller", autonomous: true, date: "2026-11-25", text: "blueprint self-approved" } }, s)) as S

  test("forged autonomous without a proof: record_decision refused AUTONOMOUS_MODE_OFF, nothing written", async () => {
    await ready
    const id = "2026-11-25_r16-forged"
    await draft(id)
    const s = sessionForCall(base, { "studio/autonomous": true }, { toolName: "studio_mission_record_decision", callerKey: KEY })
    const r = await record(id, s)
    expect(r.isError).toBe(true)
    expect(r.structuredContent.code).toBe("AUTONOMOUS_MODE_OFF")
    expect(store.missions.get(id)!.mission.decisions ?? []).toEqual([])
  })

  test("the same call with a valid proof records the self-approval", async () => {
    await ready
    const id = "2026-11-25_r16-proven"
    await draft(id)
    const tool = "studio_mission_record_decision"
    const s = sessionForCall(base, signCallerMeta({ "studio/autonomous": true }, tool), { toolName: tool, callerKey: KEY })
    const r = await record(id, s)
    expect(r.isError).not.toBe(true)
    expect(store.missions.get(id)!.mission.decisions?.[0]?.autonomous).toBe(true)
  })
})

describe("rel138 r16 through createHostMcpServer (InMemoryTransport)", () => {
  /** A probe tool that reports what the host made of the call (no store). */
  const probe: HostToolExtension = {
    name: "studio_r16_probe",
    title: "r16 probe",
    description: "test",
    inputSchema: { type: "object", properties: {} },
    toolsets: ["write"],
    call: async (_args, s) => {
      let quoteCheck = "verified"
      try {
        verifyChatQuote(s, QUOTE)
      } catch (e) {
        quoteCheck = String((e as { details?: { reason?: string } }).details?.reason)
      }
      return { content: [{ type: "text", text: "ok" }], structuredContent: { callerProven: s.callerProven, autonomous: autonomousModeOf(s), quoteCheck } }
    },
  }
  async function connect(agentId: string, callerKey?: Buffer) {
    const logs: string[] = []
    const config = loadConfig({ INTERNAL_API_SECRET: SECRET, STUDIO_BASE_URL: API_BASE, STUDIO_MCP_FILE_ROOTS: ROOT, STUDIO_AGENT_ID: agentId }, ROOT)
    const fetchImpl = (async () => new Response("{}", { status: 500 })) as never
    const server = createHostMcpServer({ config, fetchImpl, session: { sessionId: `mcp-r16-${agentId}`, agentId, fileRoot: ROOT }, extensions: [probe], repoRoot: path.resolve(import.meta.dir, "..", "vendor"), log: (l) => logs.push(l), nfs: memNodeFs().nfs, ...(callerKey ? { callerKey } : {}) })
    const [ct, st] = InMemoryTransport.createLinkedPair()
    await server.connect(st)
    const client = new Client({ name: "r16", version: "1.0.0" })
    await client.connect(ct)
    const call = async (meta?: S) => ((await client.callTool({ name: probe.name, arguments: {}, ...(meta ? { _meta: meta } : {}) })) as S).structuredContent as S
    return { call, logs, close: () => client.close() }
  }
  const now = () => Date.now()

  test("rel138_r16_e2e_shell_style_swarm_session_cannot_answer_chat (in-process): x-studio-agent swarm, valid-shape userQuote, no proof", async () => {
    const c = await connect("swarm", KEY)
    expect(await c.call(META)).toEqual({ callerProven: false, autonomous: false, quoteCheck: "quote-not-verified" })
    expect(await c.call(signCallerMeta(META, probe.name, KEY, now()))).toEqual({ callerProven: true, autonomous: true, quoteCheck: "verified" })
    // the proof is bound to the tool name the host received
    expect((await c.call(signCallerMeta(META, "studio_mission_get", KEY, now()))).callerProven).toBe(false)
    await c.close()
  })

  test("a host without a key and a claude session are never proven (RC-2)", async () => {
    const noKey = await connect("swarm")
    expect(await noKey.call(signCallerMeta(META, probe.name, KEY, now()))).toEqual({ callerProven: false, autonomous: false, quoteCheck: "quote-not-verified" })
    expect(noKey.logs.join("\n")).not.toContain("CALLER_PROOF_INVALID")
    await noKey.close()
    const claude = await connect("claude", KEY)
    expect((await claude.call(signCallerMeta(META, probe.name, KEY, now()))).callerProven).toBe(false)
    await claude.close()
  })

  test("rel138_r16_caller_proof_invalid_logged_without_secret (once per reason per session)", async () => {
    const c = await connect("swarm", KEY)
    const wrong = signCallerMeta(META, probe.name, randomBytes(32), now())
    await c.call(META)
    await c.call(META)
    await c.call(wrong)
    await c.call(wrong)
    const lines = c.logs.filter((l) => l.includes("CALLER_PROOF_INVALID")).map((l) => JSON.parse(l) as S)
    expect(lines.map((l) => l.reason)).toEqual(["missing", "mismatch"])
    for (const l of lines) {
      expect(l).toMatchObject({ level: "warn", event: "CALLER_PROOF_INVALID", tool: probe.name, sessionId: "mcp-r16-swarm" })
    }
    const all = c.logs.join("\n")
    for (const secret of [KEY.toString("hex"), (wrong[CALLER_PROOF_META] as S).mac, chatQuoteSha256(QUOTE), "ses_r16callroot", "swarm-caller-proof"]) expect(all).not.toContain(secret)
    await c.close()
  })
})

describe("rel138 r16 host start", () => {
  const TOKEN = "a".repeat(64)
  const MC = "b".repeat(64)
  const start = (callerKey: string) => startStudioHostServer({ store: { close: async () => {} }, token: TOKEN, missionControlKey: MC, callerKey, hostname: "127.0.0.1", port: 0, log: () => {} })

  test("rel138_r16_host_rejects_caller_key_equal_token_or_mc_key (and a malformed key)", async () => {
    for (const bad of [TOKEN, MC, TOKEN.toUpperCase(), "c".repeat(63), "C".repeat(64), "z".repeat(64)]) {
      const e = await start(bad).catch((x: unknown) => x)
      expect(e).toBeInstanceOf(HostConfigError)
      expect(String((e as Error).message)).toContain("callerKey")
      expect(String((e as Error).message)).not.toContain(bad)
    }
    // a well-formed distinct key passes the key check (and fails later on the test store, not on the key)
    const e = await start("c".repeat(64)).catch((x: unknown) => x)
    expect(String((e as Error).message)).not.toContain("callerKey")
  })
})
