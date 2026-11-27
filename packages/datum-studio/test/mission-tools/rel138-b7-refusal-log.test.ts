// 1.3.8 row 60 (H138-02 B7, register N-12, spec MC 1.5): every mission refusal is logged at warn, message
// `mission write refused`, logger `datum-studio-host.mission.<tool>`, fields {mission, code, row?, agent} only: never the
// message text, details, arguments or quote. No server, no port: store on a temp folder, tools called through missionTools().
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { missionTools } from "../../src/mcp-host/mission/mission-tools.ts"
import { errorResult, MissionToolError } from "../../src/mcp-host/mission/tool-result.ts"

const BASE = process.env.REL138_B7_LOG_DIR ?? path.join(tmpdir(), "rel138-b7-refusal-log")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(path.join(BASE, "bun-"))
let tick = 1_800_000_000_000
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.8", log: () => {}, agentClock: () => ++tick })
afterAll(async () => {
  await store.close()
})
const M = store.missions

type S = Record<string, any>
type Line = { level: string; source: string; message: string; context?: Record<string, unknown> }
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const U1 = { id: "U1", by: "user", date: "2026-11-25", text: "User approves the blueprint" }
const SECRET_NOTE = "secret-note-text-xyz"

async function approvedMission(id: string) {
  await store.transaction(async (t) => M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir: "/private/tmp/claude-501/rel138b7" }, rows: [row("1"), row("2"), row("3")], decisions: [U1] } as never, { attested: true }))
  await store.transaction(async (t) => M.approve(t, id, "U1"))
}
function harness() {
  const lines: Line[] = []
  const tools = missionTools(store, { log: (level, source, message, context) => lines.push({ level, source, message, context }) })
  const call = (name: string, args: S) => tools.find((t) => t.name === name)!.call(args, { sessionId: "mcp-b7", agentId: "swarm", fileRoot: "/private/tmp/claude-501/rel138b7" } as never)
  const refusals = () => lines.filter((l) => l.message === "mission write refused")
  return { lines, call, refusals }
}
const noSecrets = (lines: Line[]) => {
  const all = JSON.stringify(lines)
  expect(all).not.toContain(SECRET_NOTE)
  expect(all).not.toContain("is not allowed")
}

describe("row 60 B7: refusals are logged by code only (N-12)", () => {
  test("a refused update_row call logs its code at warn with {mission, code, agent}", async () => {
    const MI = "2026-11-25_b7-log-call"
    await approvedMission(MI)
    const h = harness()
    const res = await h.call("studio_mission_update_row", { mission: MI, rows: [{ id: "2", status: "done", note: SECRET_NOTE }] })
    const code = (res.structuredContent as S).code
    expect(res.isError).toBe(true)
    expect(typeof code).toBe("string")
    const r = h.refusals()
    console.log(`[row60] refused call lines: ${JSON.stringify(r)}`)
    expect(r).toEqual([{ level: "warn", source: "datum-studio-host.mission.studio_mission_update_row", message: "mission write refused", context: { mission: MI, code, agent: "swarm" } }])
    noSecrets(h.lines)
  })

  test("a refused patch inside an accepted update_row logs one line per refused patch with its row", async () => {
    const MI = "2026-11-25_b7-log-patch"
    await approvedMission(MI)
    const h = harness()
    const res = await h.call("studio_mission_update_row", { mission: MI, rows: [{ id: "1", note: "fine" }, { id: "2", status: "done", note: SECRET_NOTE }, { id: "3", status: "running" }] })
    const out = res.structuredContent as S
    expect(out.ok).toBe(true)
    const bad = out.results.filter((x: S) => !x.ok)
    expect(bad.map((x: S) => x.id)).toEqual(["2"])
    const r = h.refusals()
    expect(r).toEqual([{ level: "warn", source: "datum-studio-host.mission.studio_mission_update_row", message: "mission write refused", context: { mission: MI, code: bad[0].code, row: "2", agent: "swarm" } }])
    noSecrets(h.lines)
  })

  test("a refused dry run is logged like a real one (no dryRun field)", async () => {
    const MI = "2026-11-25_b7-log-dry"
    await approvedMission(MI)
    const h = harness()
    const res = await h.call("studio_mission_update_row", { mission: MI, dryRun: true, rows: [{ id: "2", status: "done" }] })
    expect(res.isError).toBe(true)
    const r = h.refusals()
    expect(r.length).toBe(1)
    expect(Object.keys(r[0].context ?? {}).sort()).toEqual(["agent", "code", "mission"])
  })

  test("a tool-layer refusal (unknown mission) on another tool is logged too", async () => {
    const h = harness()
    const res = await h.call("studio_mission_set_status", { mission: "2026-11-25_b7-nope", status: "running" })
    const code = (res.structuredContent as S).code
    expect(res.isError).toBe(true)
    expect(h.refusals()).toEqual([{ level: "warn", source: "datum-studio-host.mission.studio_mission_set_status", message: "mission write refused", context: { mission: "2026-11-25_b7-nope", code, agent: "swarm" } }])
  })

  test("errorResult: unsafe field values become ?, INTERNAL_ERROR keeps its error line and no refusal line", () => {
    const lines: Line[] = []
    const log = (level: Line["level"], source: string, message: string, context?: Record<string, unknown>) => lines.push({ level, source, message, context })
    errorResult("studio_mission_update_row", new MissionToolError("SCHEMA_INVALID", `bad ${SECRET_NOTE}`, { quote: SECRET_NOTE }), log as never, { mission: "has space\nnewline", agent: "swarm", extra: SECRET_NOTE }, { note: SECRET_NOTE })
    expect(lines).toEqual([{ level: "warn", source: "datum-studio-host.mission.studio_mission_update_row", message: "mission write refused", context: { mission: "?", code: "SCHEMA_INVALID", agent: "swarm" } }])
    lines.length = 0
    errorResult("studio_mission_update_row", new Error("boom"), log as never, { mission: "m1", agent: "swarm" })
    expect(lines.map((l) => [l.level, l.message])).toEqual([["error", "boom"]])
    noSecrets(lines)
  })
})
