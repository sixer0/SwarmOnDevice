// 1.3.5 row 19 (T-02, AC-T02-1..4, register 10.1): a multi-row mission whose rows all fall into one phase because the
// phase was defaulted gets a PHASES_COLLAPSED warning (not an error) on studio_mission_create, dryRun and real.
// 1. unit: phaseCollapse on every builtin mission type (AC-T02-4) and its negatives (AC-T02-2);
// 2. host: the warning reaches the reply through the REAL host server, text line and data.warnings (AC-T02-1, AC-T02-2);
//    data.defaulted is unchanged (AC-T02-3).
// Port 0 on 127.0.0.1: the host part needs the command sandbox off, like row 16 and row 169.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { BUILTIN_MISSION_TYPES } from "../../src/store/mission/builtin-types.ts"
import * as RD from "../../src/mcp-host/mission/row-defaults.ts"

type S = Record<string, any>
const { fillMissionDefaults } = RD
// Read through the module object so the file loads at base (no named import of a symbol that does not exist yet).
const phaseCollapse = (RD as S).phaseCollapse as ((args: S, filled: S, lookup: RD.MissionTypeLookup) => S | undefined) | undefined
const lookup: RD.MissionTypeLookup = {
  type: (id) => BUILTIN_MISSION_TYPES.find((t) => t.id === id) ?? null,
  typeOfMission: () => null,
}
const ordered = (id: string) => [...BUILTIN_MISSION_TYPES.find((t) => t.id === id)!.phases].sort((a, b) => a.order - b.order)
const collapseOf = (mission: S): S | undefined => {
  const args = { mission: structuredClone(mission) }
  const filled = fillMissionDefaults("studio_mission_create", args, lookup)
  expect(typeof phaseCollapse).toBe("function")
  return phaseCollapse!(args, filled, lookup)
}
const titles = (...t: string[]) => t.map((title) => ({ title }))

describe("row 19: phaseCollapse (unit)", () => {
  test("AC-T02-4: every builtin type, three minimal rows -> PHASES_COLLAPSED in its first phase", () => {
    expect(BUILTIN_MISSION_TYPES.length).toBeGreaterThan(0)
    for (const type of BUILTIN_MISSION_TYPES) {
      const phases = ordered(type.id)
      expect(phases.length).toBeGreaterThanOrEqual(2)
      const w = collapseOf({ id: "2026-11-18_u", title: "U", type: type.id, rows: titles("a", "b", "c") })
      expect(w).toEqual({ code: "PHASES_COLLAPSED", phase: phases[0].id, rows: ["1", "2", "3"], phases: phases.map((p) => p.id) })
    }
  })

  test("AC-T02-4: every builtin type, rows spread over two phases -> no warning", () => {
    for (const type of BUILTIN_MISSION_TYPES) {
      const [p1, p2] = ordered(type.id)
      expect(collapseOf({ id: "2026-11-18_u", title: "U", type: type.id, rows: [{ title: "a" }, { title: "b", phase: p2.id, kind: p2.kinds[0] }, { title: "c", phase: p1.id }] })).toBeUndefined()
    }
  })

  test("AC-T02-2: one-row mission, all phases sent explicitly, all rows dropped but one -> no warning", () => {
    expect(collapseOf({ id: "2026-11-18_u", title: "U", type: "document", rows: titles("only") })).toBeUndefined()
    expect(collapseOf({ id: "2026-11-18_u", title: "U", type: "document", rows: ["a", "b", "c"].map((title) => ({ title, phase: "draft" })) })).toBeUndefined()
    expect(collapseOf({ id: "2026-11-18_u", title: "U", type: "document", rows: [{ title: "a" }, { title: "b", status: "dropped" }] })).toBeUndefined()
    // unknown type: nothing to judge (the store refuses it)
    expect(collapseOf({ id: "2026-11-18_u", title: "U", type: "no-such-type", rows: titles("a", "b") })).toBeUndefined()
  })

  test("a sent kind that defaults every row into one later phase still warns, naming that phase", () => {
    const w = collapseOf({ id: "2026-11-18_u", title: "U", type: "document", rows: ["a", "b"].map((title) => ({ title, kind: "draft" })) })
    expect(w).toMatchObject({ code: "PHASES_COLLAPSED", phase: "draft", rows: ["1", "2"] })
    // F-3 (review 30 N8, decision C10): the text line names the later phase with the variant parenthesis, not "the first phase".
    const args = { mission: { type: "document" } }
    const out = RD.withPhaseCollapseNamed({ text: "created", data: {} as S }, w as Parameters<typeof RD.withPhaseCollapseNamed>[1], args)
    expect(out.text).toBe(
      'created\nwarning PHASES_COLLAPSED: all 2 rows fell into phase "draft" (the first phase of type "document" that allows the kind sent); send phase and kind per row (phases: brief > draft > review > publish). dryRun shows this before anything is stored.',
    )
    expect(out.data.warnings).toEqual([w])
  })

  test("only studio_mission_create is judged", () => {
    const args = { mission: "2026-11-18_x", rows: [{ id: "4", add: { title: "a" } }, { id: "5", add: { title: "b" } }] }
    const filled = fillMissionDefaults("studio_mission_update_row", args, { ...lookup, typeOfMission: () => BUILTIN_MISSION_TYPES.find((t) => t.id === "document")! })
    expect(typeof phaseCollapse).toBe("function")
    expect(phaseCollapse!(args, filled, lookup)).toBeUndefined()
  })
})

// ---- host: the row16 fixture -------------------------------------------------------------------------------------
const PKG = path.resolve(import.meta.dir, "..", "..")
const VENDOR = path.join(PKG, "vendor")
const TEMPLATES = path.join(PKG, "templates")
const BASE = process.env.ROW19_TEST_DIR ?? path.join(process.env.TMPDIR ?? os.tmpdir(), "row19-tests")
mkdirSync(BASE, { recursive: true })
const WORK = realpathSync(mkdtempSync(path.join(BASE, "row19-")))
const STORE = path.join(WORK, "datum-studio")
const LOG = path.join(WORK, "logs", "store.jsonl")
const HOME = path.join(WORK, "home")
const RES = path.join(WORK, "Swarm.app", "Contents", "Resources")
const PROJECT = path.join(HOME, "project-a")
for (const d of [HOME, RES, PROJECT]) mkdirSync(d, { recursive: true })

process.env.STUDIO_WORKSPACE_ROOT = STORE
process.env.STUDIO_ASSETS_ROOT = path.join(VENDOR, "src", "lib", "studio", "assets")
process.env.STUDIO_VENDOR_ROOT = VENDOR
delete process.env.STUDIO_MCP_FILE_ROOTS
delete process.env.INTERNAL_API_SECRET

const TOKEN = "d".repeat(16) + "0123456789abcdef".repeat(3)
const FACTS = { home: HOME, resourcesPath: RES, execPath: path.join(WORK, "Swarm.app", "Contents", "MacOS", "Swarm") }

type Mod = typeof import("../../src/mcp-host/index.ts")
let mod: Mod
let store: Awaited<ReturnType<Mod["openHostStore"]>>
let host: Awaited<ReturnType<Mod["startStudioHostServer"]>>
let swarm: Client

async function call(name: string, args: S): Promise<S & { text: string; isError: boolean }> {
  const r = await swarm.callTool({ name, arguments: args })
  return { ...(r.structuredContent as S), text: (r.content as Array<{ text: string }>)[0]?.text ?? "", isError: r.isError === true }
}

beforeAll(async () => {
  mod = (await import("../../src/mcp-host/index.ts")) as Mod
  const log = () => undefined
  store = await mod.openHostStore(STORE, { release: "1.3.5", logFile: LOG, missionGuard: true })
  mod.configureTemplateSource({ templatesDir: TEMPLATES, assetRepoRoot: VENDOR, release: "1.3.5" })
  host = await mod.startStudioHostServer({ store, token: TOKEN, hostname: "127.0.0.1", port: 0, log, facts: FACTS, extensions: mod.missionHostExtension(store, { log, exporter: null }) })
  swarm = new Client({ name: "row19-swarm", version: "1.0.0" })
  await swarm.connect(new StreamableHTTPClientTransport(new URL(host.url), { requestInit: { headers: { authorization: `Bearer ${TOKEN}`, "x-studio-agent": "swarm", "x-studio-caller-cwd": encodeURIComponent(PROJECT) } } }))
})

afterAll(async () => {
  await swarm?.close().catch(() => undefined)
  await host?.close()
  mod?.configureTemplateSource(null)
  if (store) await mod.closeHostStore(store)
})

const LINE =
  'warning PHASES_COLLAPSED: all 3 rows fell into phase "brief" (the first phase of type "document"); send phase and kind per row (phases: brief > draft > review > publish). dryRun shows this before anything is stored.'
const warningLines = (text: string) => text.split("\n").filter((l) => l.startsWith("warning PHASES_COLLAPSED"))

describe("row 19: PHASES_COLLAPSED through the host", () => {
  const ID = "2026-11-18_row19-doc"
  const minimal = { id: ID, title: "Row 19 document", type: "document", rows: titles("a", "b", "c") }

  test("AC-T02-1: dryRun and real create of a three-row minimal document mission warn, isError false", async () => {
    for (const dryRun of [true, false]) {
      const r = await call("studio_mission_create", { ...(dryRun ? { dryRun } : {}), mission: minimal })
      expect(r.isError).toBe(false)
      expect(r.warnings).toEqual([{ code: "PHASES_COLLAPSED", phase: "brief", rows: ["1", "2", "3"], phases: ["brief", "draft", "review", "publish"] }])
      expect(warningLines(r.text)).toEqual([LINE])
    }
  })

  test("AC-T02-3: data.defaulted is unchanged by the warning", async () => {
    const r = await call("studio_mission_create", { dryRun: true, mission: { ...minimal, id: `${ID}-def` } })
    expect(r.defaulted).toEqual({ mission: ["owner"], rows: ["1", "2", "3"].map((row) => ({ row, fields: ["id", "phase", "kind", "agent", "model", "deps", "size", "status", "output", "verification"] })) })
    expect(r.text.split("\n").find((l) => l.startsWith("defaults filled"))).toBeDefined()
  })

  test("AC-T02-2: no warning for a one-row mission, spread phases, or every row sending phase draft", async () => {
    const cases: S[] = [
      { ...minimal, id: `${ID}-one`, rows: titles("only") },
      { ...minimal, id: `${ID}-spread`, rows: [{ title: "a" }, { title: "b", phase: "draft", kind: "draft" }, { title: "c", phase: "review", kind: "review" }] },
      { ...minimal, id: `${ID}-draft`, rows: ["a", "b", "c"].map((title) => ({ title, phase: "draft" })) },
    ]
    for (const mission of cases) {
      const r = await call("studio_mission_create", { dryRun: true, mission })
      expect(r.isError).toBe(false)
      expect(r.warnings).toBeUndefined()
      expect(warningLines(r.text)).toEqual([])
    }
  })
})
