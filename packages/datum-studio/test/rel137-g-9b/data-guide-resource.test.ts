/**
 * Swarm 1.3.7 group G row G-9b: `studio://guide/data` on the REAL host server. Listed and readable while
 * `studio_data_open` is active (toolset `missions`, C83 CD-1); not listed, and not readable, on a host whose toolsets
 * leave the data tools out. Same harness as rows 178 and G-9a. Needs the command sandbox off (binds a port).
 * Run: bun test test/rel137-g-9b/data-guide-resource.test.ts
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
const WORK = realpathSync(mkdtempSync(path.join(tmpdir(), "rel137-g9b-host-")))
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
const URI = "studio://guide/data"

type Mod = typeof import("../../src/mcp-host/index.ts")
type Host = Awaited<ReturnType<Mod["startStudioHostServer"]>>
let mod: Mod
let store: Awaited<ReturnType<Mod["openHostStore"]>>
const hosts: Host[] = []
const clients: Client[] = []

async function connect(toolsets?: Array<"documents" | "query" | "write" | "templates" | "reports" | "missions">): Promise<Client> {
  const host = await mod.startStudioHostServer({ store, token: TOKEN, hostname: "127.0.0.1", port: 0, log: () => undefined, facts: FACTS, ...(toolsets ? { toolsets } : {}) })
  hosts.push(host)
  const c = new Client({ name: "g9b-test", version: "0" })
  await c.connect(
    new StreamableHTTPClientTransport(new URL(host.url), {
      requestInit: { headers: { authorization: `Bearer ${TOKEN}`, "x-studio-agent": "claude", "x-studio-caller-cwd": encodeURIComponent(PROJECT) } },
    }),
  )
  clients.push(c)
  return c
}

beforeAll(async () => {
  ;(await import("../../vendor/src/lib/studio/contract/env")).resetStudioEnvCache()
  mod = (await import("../../src/mcp-host/index.ts")) as Mod
  store = await mod.openHostStore(STORE, { release: "1.3.7", logFile: path.join(WORK, "logs", "store.jsonl") })
  mod.configureTemplateSource({ templatesDir: TEMPLATES, assetRepoRoot: VENDOR, release: "1.3.7" })
})

afterAll(async () => {
  for (const c of clients) await c.close().catch(() => undefined)
  for (const h of hosts) await h.close()
  mod?.configureTemplateSource(null)
  if (store) await mod.closeHostStore(store)
})

describe("G-9b: studio://guide/data on the host", () => {
  test("default toolsets: studio_data_open is listed, the guide is listed and its text is dataGuideText()", async () => {
    const c = await connect()
    const tools = (await c.listTools()).tools.map((t) => t.name)
    expect(tools).toContain("studio_data_open")
    const listed = (await c.listResources()).resources
    const entry = listed.find((r) => r.uri === URI)
    expect(entry).toBeDefined()
    expect(entry?.name).toBe("guide-data")
    expect(entry?.mimeType).toBe("text/markdown")
    // the mission guide stays listed beside it
    expect(listed.map((r) => r.uri)).toContain("studio://skema/mission")
    const read = (await c.readResource({ uri: URI })).contents[0] as { uri: string; text: string }
    const g = await import("../../src/mcp-host/data/data-guide.ts")
    expect(read.text).toBe(g.dataGuideText())
    expect(Buffer.byteLength(read.text, "utf8")).toBeLessThanOrEqual(g.DATA_GUIDE_MAX_BYTES)
    console.log(`[g-9b] host: ${tools.length} tools, ${listed.length} resources, guide ${Buffer.byteLength(read.text, "utf8")} B`)
  })

  test("toolsets without missions: no data tools, the guide is neither listed nor readable", async () => {
    const c = await connect(["documents"])
    const tools = (await c.listTools()).tools.map((t) => t.name)
    expect(tools.some((n) => n.startsWith("studio_data_"))).toBe(false)
    const uris = (await c.listResources()).resources.map((r) => r.uri)
    expect(uris).not.toContain(URI)
    let refused = false
    try {
      const r = await c.readResource({ uri: URI })
      refused = !(r.contents as Array<{ text?: string }>).some((x) => typeof x.text === "string" && x.text.includes("studio://guide/data"))
    } catch {
      refused = true
    }
    expect(refused).toBe(true)
  })
})
