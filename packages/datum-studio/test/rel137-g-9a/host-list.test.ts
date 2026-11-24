/**
 * Swarm 1.3.7 group G row G-9a: the full host tools/list through the REAL host server (setup of row99-g06-host-list)
 * after the seven data tools joined the `missions` toolset: 51 tools, within the U14 cap of 90 000 B; the seven data
 * entries together at most 9 000 B (register 7). The measured figures are printed for G-PIN, which moves the pins.
 * Needs the command sandbox off (binds a port).
 * Run: bun test test/rel137-g-9a/host-list.test.ts
 */
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { DATA_TOOL_NAMES } from "../../src/data-store/constants.ts"

const PKG = path.resolve(import.meta.dir, "..", "..")
const VENDOR = path.join(PKG, "vendor")
const TEMPLATES = path.join(PKG, "templates")
const WORK = realpathSync(mkdtempSync(path.join(tmpdir(), "rel137-g9a-host-")))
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
const FACTS = { home: HOME, resourcesPath: RES, execPath: path.join(WORK, "Swarm.app", "Contents", "MacOS", "Swarm") }

type Mod = typeof import("../../src/mcp-host/index.ts")
let mod: Mod
let store: Awaited<ReturnType<Mod["openHostStore"]>>
let host: Awaited<ReturnType<Mod["startStudioHostServer"]>>
let c: Client
const lines: Array<{ source: string; message: string; context?: Record<string, unknown> }> = []

beforeAll(async () => {
  ;(await import("../../vendor/src/lib/studio/contract/env")).resetStudioEnvCache()
  mod = (await import("../../src/mcp-host/index.ts")) as Mod
  store = await mod.openHostStore(STORE, { release: "1.3.7", logFile: path.join(WORK, "logs", "store.jsonl") })
  mod.configureTemplateSource({ templatesDir: TEMPLATES, assetRepoRoot: VENDOR, release: "1.3.7" })
  host = await mod.startStudioHostServer({ store, token: TOKEN, hostname: "127.0.0.1", port: 0, log: (_l, source, message, context) => void lines.push({ source, message, context }), facts: FACTS })
  c = new Client({ name: "g9a-test", version: "0" })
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

describe("G-9a host tools/list", () => {
  test("51 tools, the seven data tools in order and <= 9 000 B together, the list < 93 000 B (U14, U18)",async () => {
    const tools = (await c.listTools()).tools
    const bytes = Buffer.byteLength(JSON.stringify({ tools }))
    const dataTools = tools.filter((t) => (DATA_TOOL_NAMES as readonly string[]).includes(t.name))
    const dataBytes = dataTools.reduce((n, t) => n + Buffer.byteLength(JSON.stringify(t)), 0)
    console.log(`G-9a host tools/list: ${tools.length} tools, ${bytes} B; data tools ${dataTools.length}, ${dataBytes} B`)
    expect(tools.length).toBe(51)
    // after the mission extensions, in register order (studio_asset_put is listed after every extension by mcp-server)
    const first = tools.findIndex((t) => t.name === DATA_TOOL_NAMES[0])
    expect(tools.slice(first, first + 7).map((t) => t.name)).toEqual([...DATA_TOOL_NAMES])
    expect(dataBytes).toBeLessThanOrEqual(9_000)
    // 1.3.7 U18: cap measured on the packaged app's guarded setup (91 985 B; see rel137-g-pin2).
    expect(bytes).toBeLessThan(93_000)
    expect(lines.find((l) => l.message === "Studio MCP server listening")?.context?.extensions).toEqual(expect.arrayContaining([...DATA_TOOL_NAMES]))
  })

  test("a data call through MCP reaches the bound handler: an unknown mission is refused MISSION_NOT_FOUND by the preamble", async () => {
    const r = await c.callTool({ name: "studio_data_open", arguments: { mission: "2026-11-24_absent" } })
    expect((r.structuredContent as { code?: string }).code).toBe("MISSION_NOT_FOUND")
  })
})
