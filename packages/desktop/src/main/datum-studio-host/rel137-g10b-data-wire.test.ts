// 1.3.7 row G-10b (register rev 2 section 6, S306): studio_mission_get's optional `data` summary (G-10a, S305) crosses
// the desktop wire. Present -> the six counts pass through; `{unavailable: true}` passes through; absent stays absent;
// a malformed summary reads as unavailable. No new tool enters the Mission Control allow-list.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync } from "node:fs"
import { join } from "node:path"
import { createMissionControlClient, MISSION_CONTROL_TOOLS, type FetchLike } from "./mission-client"

const SCRATCH = "/private/tmp/claude-501/rel137-g10b"
mkdirSync(SCRATCH, { recursive: true })
const dir = mkdtempSync(join(SCRATCH, "wire-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const TOKEN = "f".repeat(64)
const URL_OK = "http://127.0.0.1:47999/mcp"
const MISSION = "2026-11-24_data-wire"

function fakeHost(getReply: Record<string, unknown>) {
  const names: string[] = []
  const fetch: FetchLike = async (_url, init) => {
    const body = JSON.parse(init.body ?? "{}") as Record<string, unknown>
    if (body.method === "initialize") {
      const msg = { jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2025-06-18", serverInfo: { name: "fake" }, capabilities: {} } }
      return new Response(JSON.stringify(msg), { status: 200, headers: { "content-type": "application/json", "mcp-session-id": "s1" } })
    }
    if (body.method === "notifications/initialized") return new Response(null, { status: 202 })
    const params = body.params as { name: string }
    names.push(params.name)
    const msg = { jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: "x" }], structuredContent: getReply } }
    return new Response(JSON.stringify(msg), { status: 200, headers: { "content-type": "application/json" } })
  }
  return { fetch, names }
}

const base = { ok: true, mission: { id: MISSION }, derived: {}, requests: [], messages: [], deliverables: [] }
const get = async (extra: Record<string, unknown>) => {
  const host = fakeHost({ ...base, ...extra })
  const r = await createMissionControlClient({ url: URL_OK, token: TOKEN, callerCwd: join(dir, "mc"), fetch: host.fetch }).get({ mission: MISSION })
  if (!r.ok) throw new Error(`get failed: ${r.code}`)
  return { data: r.data, names: host.names }
}

describe("G-10b: MissionGetWire.data", () => {
  const summary = { sources: 3, entities: 2, rows: 1200, concepts: 14, openConflicts: 1, unmappedColumns: 4 }

  test("the host's data summary passes through unchanged", async () => {
    const { data, names } = await get({ data: summary })
    expect(data.data).toEqual(summary)
    expect(names).toEqual(["studio_mission_get"])
  })

  test("extra host keys inside data do not cross the wire", async () => {
    const { data } = await get({ data: { ...summary, path: "/Users/x/proj/docs/00_register/data/project.sqlite" } })
    expect(data.data).toEqual(summary)
  })

  test("data {unavailable: true} passes through", async () => {
    const { data } = await get({ data: { unavailable: true } })
    expect(data.data).toEqual({ unavailable: true })
  })

  test("absent data stays absent (no key)", async () => {
    const { data } = await get({})
    expect("data" in data).toBe(false)
  })

  test("a malformed summary reads as unavailable, never as numbers it did not send", async () => {
    for (const junk of [{ sources: "3" }, { ...summary, rows: -1 }, { ...summary, concepts: Number.NaN }, [1, 2], "x", 7]) {
      const { data } = await get({ data: junk })
      expect(data.data).toEqual({ unavailable: true })
    }
  })

  test("null data stays absent", async () => {
    const { data } = await get({ data: null })
    expect("data" in data).toBe(false)
  })

  test("no new tool in the Mission Control allow-list", () => {
    expect([...MISSION_CONTROL_TOOLS]).toEqual([
      "studio_mission_list",
      "studio_mission_get",
      "studio_mission_answer_decision",
      "studio_mission_update_row",
      "studio_mission_place",
    ])
    expect(MISSION_CONTROL_TOOLS.some((t) => t.startsWith("studio_data"))).toBe(false)
  })
})
