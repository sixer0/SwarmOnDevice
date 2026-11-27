/**
 * Swarm 1.3.7 row G-PIN2 (U18): the host tools/list on the PACKAGED APP's setup, measured and pinned.
 * Built exactly as DT src/main/datum-studio-host/host-runner.ts does: the store is opened with `missionGuard: true`
 * (I-2, row 119b), default toolsets and extensions, `missionControlKey` and a stub `queryBroker`.
 * The unguarded setups of the other host-list pins measure 87 433 B; the guard text on the create-path wrappers adds
 * 4 552 B, so production lists 91 985 B. The cap of those pins is 93 000 B.
 * Needs the command sandbox off (binds a port).
 * Run: bun test test/rel137-g-pin2/guarded-host-list.test.ts
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"

const PKG = path.resolve(import.meta.dir, "..", "..")
const VENDOR = path.join(PKG, "vendor")
const TEMPLATES = path.join(PKG, "templates")
const WORK = realpathSync(mkdtempSync(path.join(tmpdir(), "rel137-gpin2-host-")))
const STORE = path.join(WORK, "datum-studio")
const HOME = path.join(WORK, "home")
const RES = path.join(WORK, "Swarm.app", "Contents", "Resources")
const PROJECT = path.join(HOME, "project-a")
for (const d of [HOME, RES, PROJECT]) mkdirSync(d, { recursive: true })

process.env.STUDIO_WORKSPACE_ROOT = STORE
process.env.STUDIO_ASSETS_ROOT = path.join(VENDOR, "src", "lib", "studio", "assets")
process.env.STUDIO_VENDOR_ROOT = VENDOR
delete process.env.STUDIO_MCP_FILE_ROOTS
delete process.env.INTERNAL_API_SECRET

const TOKEN = "e".repeat(16) + "0123456789abcdef".repeat(3)
const MISSION_CONTROL_KEY = "a1".repeat(32) // 64 hex, distinct from the token
const FACTS = { home: HOME, resourcesPath: RES, execPath: path.join(WORK, "Swarm.app", "Contents", "MacOS", "Swarm") }

// measured through the real host with the options above (G-PIN controller follow-up, re-measured by G-PIN2)
// 1.3.8 row 79b (row 123b): + studio_data_backfill, 91 985 -> 93 519 B; cap 93 000 -> 94 790 = 93 000 + 1 534 + 256 (masterplan/03_size_budget.md)
// 1.3.9 row 98 (D7, pin_debt row 134): 93 519 -> 93 595 B (+76: quote schema 26 B listed + T7 50 B); cap unchanged. Port-bind: controller confirms.
const GUARDED_BASE_BYTES = 93_595
const GUARDED_TOOL_COUNT = 52
const CAP_BYTES = 94_790

type Mod = typeof import("../../src/mcp-host/index.ts")
let mod: Mod
let store: Awaited<ReturnType<Mod["openHostStore"]>>
let host: Awaited<ReturnType<Mod["startStudioHostServer"]>>
let c: Client

beforeAll(async () => {
  ;(await import("../../vendor/src/lib/studio/contract/env")).resetStudioEnvCache()
  mod = (await import("../../src/mcp-host/index.ts")) as Mod
  store = await mod.openHostStore(STORE, { release: "1.3.7", logFile: path.join(WORK, "logs", "store.jsonl"), missionGuard: true })
  mod.configureTemplateSource({ templatesDir: TEMPLATES, assetRepoRoot: VENDOR, release: "1.3.7" })
  host = await mod.startStudioHostServer({
    store,
    token: TOKEN,
    hostname: "127.0.0.1",
    port: 0,
    missionControlKey: MISSION_CONTROL_KEY,
    queryBroker: { run: async (request) => ({ id: request.id, ok: false, code: "DATA_QUERY_UNAVAILABLE", message: "stub broker", details: { reason: "no-broker" } }) as never },
    log: () => undefined,
    facts: FACTS,
  })
  c = new Client({ name: "g-pin2-test", version: "0" })
  await c.connect(
    new StreamableHTTPClientTransport(new URL(host.url), {
      requestInit: { headers: { authorization: `Bearer ${TOKEN}`, "x-studio-agent": "claude", "x-studio-caller-cwd": encodeURIComponent(PROJECT) } },
    }),
  )
})

afterAll(async () => {
  await c?.close().catch(() => undefined)
  await host?.close()
  mod?.configureTemplateSource(null)
  if (store) await mod.closeHostStore(store)
})

describe("G-PIN2 guarded host tools/list (the packaged app's setup)", () => {
  test("52 tools; the serialised list is pinned at the measured base and within the 94 790 B cap (U18)", async () => {
    const tools = (await c.listTools()).tools
    const bytes = Buffer.byteLength(JSON.stringify({ tools }))
    console.log(`G-PIN2 guarded host tools/list: ${tools.length} tools, ${bytes} B`)
    expect(tools.length).toBe(GUARDED_TOOL_COUNT)
    expect(bytes).toBe(GUARDED_BASE_BYTES)
    // 1.3.7 U18: cap measured on the packaged app's guarded setup
    expect(bytes).toBeLessThanOrEqual(CAP_BYTES)
  })
})
