/**
 * Swarm 1.3.7 group G row G-12c: threat R-G14 (an abbreviation added without a valid decision) end to end through the
 * registered host tools (delta abbreviation 2 and 7; register 2.1 #1-3, 3.1 #11; owner U14 (3), U15 PD-1).
 *
 * Every decision is recorded the way an agent records it: `studio_mission_record_decision` through the host tool table
 * with an unattested Swarm session (agentId "swarm"), so `by: controller` is the only `by` it can write. The abbreviation
 * is then sent with `studio_data_concept` through the same table, exactly as the MCP server routes a tools/call.
 *
 * Crafted inputs (refused `DATA_ABBREVIATION_DECISION` with `details.reason`, nothing written):
 *   missing id (`unknown`), a decision of another mission of the same project (`unknown`), a superseded decision
 *   (`superseded`), a decision whose text does not name the abbreviation (`not_named`, also as a part of a longer token),
 *   a mixed call (one valid, one not named) refused as a whole, a malformed id (`SCHEMA_INVALID` before the store),
 *   and an agent trying to record the decision as the person (`SESSION_NOT_ATTESTED`).
 * Accepted (U15 PD-1): an agent-recorded decision (`by: controller`) naming the abbreviation, and the correcting decision
 * that supersedes a refused one; the stored row keeps the decision id, `decision_by` and `decision_autonomous`, and the
 * glossary names the decision as an agent's ("agen").
 *
 * bun only (the host layer imports the vendored MCP kit). Fixtures live in the OS temp folder only.
 * Run: bun test test/rel137-g-12c/abbreviation-decisions.test.ts
 */
import { afterAll, describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import { queryClient } from "../../src/data-store/query-client.ts"
import { dataHostExtension, dropDataOnPlace, type DataExtensionStore } from "../../src/mcp-host/data/extension.ts"
import { missionTools } from "../../src/mcp-host/mission/mission-tools.ts"
import type { HostToolExtension, HostToolSession } from "../../src/mcp-host/tool-table.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { StoreTx } from "../../src/store/types.ts"

const BASE = realpathSync(mkdtempSync(path.join(tmpdir(), "rel137-g12c-abbr-")))
const ROOT = path.join(BASE, "root")
const PROJ = path.join(ROOT, "proj")
mkdirSync(path.join(PROJ, "docs", "00_register"), { recursive: true })
writeFileSync(
  path.join(PROJ, "docs", "00_register", "sources.md"),
  ["# Register", "roots: sources", "", "## Sources", "", "| id | path | sha256 | bytes | digest | mission | date |", "|---|---|---|---|---|---|---|", ""].join("\n"),
)
const DB_FILE = path.join(PROJ, "docs", "00_register", "data", "project.sqlite")
const GLOSSARY = path.join(PROJ, "docs", "00_register", "glossary.md")
const M = "2026-11-24_g12c-abbr" // the call's mission
const OTHER = "2026-11-24_g12c-other" // another mission of the same project
const DATE = "2026-11-24"

const store = new SqliteStudioStore()
await store.open(path.join(BASE, "store"), { release: "1.3.7", log: () => {}, agentClock: () => Date.now() })
const host = new DataStoreHost()
const log = () => {}
afterAll(async () => {
  await host.settled()
  host.closeAll()
  await store.close()
  rmSync(BASE, { recursive: true, force: true })
})
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))

const dataStore: DataExtensionStore = {
  missions: store.missions,
  transaction: (fn) => store.transaction(fn),
  getDocument: (id) => store.getDocument(id),
  getRevision: async () => null as never,
}
const data = dataHostExtension(dataStore, { host, query: queryClient(null), log, release: "1.3.7-test" })
const mission = dropDataOnPlace(missionTools(store as never, { log, dataStore: host } as never), host, log)
const table = new Map<string, HostToolExtension>([...mission, ...data].map((e) => [e.name, e]))
/** An agent's session: Swarm's built-in agent id, not attested (the person never typed anything here). */
const agent: HostToolSession = { sessionId: "mcp-g12c", agentId: "swarm", fileRoot: ROOT }

type S = Record<string, any>
async function call(name: string, args: Record<string, unknown>, session: HostToolSession = agent): Promise<S & { _text: string; _isError: boolean }> {
  const r: CallToolResult = await table.get(name)!.call(args, session)
  const text = (r.content as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n")
  return { ...(r.structuredContent as S), _text: text, _isError: r.isError === true }
}

const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
for (const id of [M, OTHER]) {
  await tx((t) => {
    store.missions.create(t, { id, title: `G-12c ${id}`, type: "feature-release", owner: "master-controller", project: { dir: PROJ }, rows: [row("1")], decisions: [{ id: "U1", by: "user", date: DATE, text: "approve the plan" }] } as never, { attested: true })
    store.missions.approve(t, id, "U1")
    store.missions.updateRows(t, id, [{ id: "1", status: "running" }])
  })
}

/** An agent records a decision through the registered tool (by: controller, unattested session). */
async function agentDecision(missionId: string, id: string, text: string, extra: Record<string, unknown> = {}) {
  const r = await call("studio_mission_record_decision", { mission: missionId, decision: { id, by: "controller", date: DATE, text, ...extra } })
  expect(r._isError).toBe(false)
  return r
}

const DESC = "Tingkat Komponen Dalam Negeri sesuai aturan pengadaan pemerintah."
const tkdn = (decision: string) => ({ abbreviation: "tkdn", expansion: "domestic component level", description: DESC, decision })
const lkpp = (decision: string) => ({ abbreviation: "lkpp", expansion: "procurement agency", description: "Lembaga Kebijakan Pengadaan Barang/Jasa Pemerintah.", decision })
const TKDN_CODE = { id: "vendor.tkdn_code", term: "kode tkdn", type: "text", description: "Nomor sertifikat komponen dalam negeri milik vendor." }
const concept = (abbreviations: unknown[]) => call("studio_data_concept", { mission: M, row: "1", abbreviations })

function stored(): Array<Record<string, unknown>> {
  const db = new Database(DB_FILE, { readonly: true })
  try {
    return db.query('SELECT "abbreviation", "decision_id", "decision_by", "decision_autonomous", "mission", "mission_row" FROM "meta_abbreviation" ORDER BY "abbreviation"').all() as Array<Record<string, unknown>>
  } finally {
    db.close()
  }
}
function expectDecisionRefusal(r: S, reason: string, decision: string, abbreviation = "tkdn") {
  expect(r._isError).toBe(true)
  expect(r.code).toBe("DATA_ABBREVIATION_DECISION")
  expect(r.error.details).toMatchObject({ reason, abbreviation, decision, mission: M })
}

describe("G-12c R-G14 setup", () => {
  test("the project database is created through studio_data_open; the decisions are recorded by an agent", async () => {
    const open = await call("studio_data_open", { mission: M, row: "1", create: true })
    expect(open.ok).toBe(true)
    // C1: valid, names tkdn and lkpp. C2: does not name tkdn. C3 superseded by C4 (both name tkdn). C5: tkdn only inside
    // longer tokens. C6 lives in the other mission of the same project and names tkdn.
    await agentDecision(M, "C1", "Use tkdn and lkpp as project abbreviations for the procurement columns.")
    await agentDecision(M, "C2", "Use short forms for the vendor comparison columns.")
    await agentDecision(M, "C3", "Use tkdn for the local content level.")
    await agentDecision(M, "C4", "Corrected: tkdn stands for the domestic component level.", { supersedes: ["C3"] })
    await agentDecision(M, "C5", "Column supplier_tkdn and tkdn2 stay as they are.")
    await agentDecision(OTHER, "C6", "Use tkdn as a project abbreviation.")
    expect(stored()).toEqual([])
    // Before any abbreviation is accepted, a name built on tkdn is refused (the guard the decision unlocks).
    expect((await call("studio_data_concept", { mission: M, row: "1", register: [TKDN_CODE] })).code).toBe("DATA_NAME_ABBREVIATION")
  })
})

describe("G-12c R-G14 crafted decisions refused end to end (studio_data_concept)", () => {
  test("missing: a decision id recorded nowhere -> unknown", async () => {
    expectDecisionRefusal(await concept([tkdn("C99")]), "unknown", "C99")
  })

  test("other mission: the id exists only in another mission of the same project -> unknown", async () => {
    expect(store.missions.get(OTHER)!.mission.decisions!.map((d: { id: string }) => d.id)).toContain("C6")
    expect(store.missions.get(OTHER)!.mission.project?.dir).toBe(PROJ)
    expectDecisionRefusal(await concept([tkdn("C6")]), "unknown", "C6")
  })

  test("superseded: C3 is superseded by C4 -> superseded, naming C4", async () => {
    const r = await concept([tkdn("C3")])
    expectDecisionRefusal(r, "superseded", "C3")
    expect(r.error.details.supersededBy).toEqual(["C4"])
  })

  test("not naming: C2 does not name tkdn; C5 names it only inside supplier_tkdn and tkdn2 -> not_named", async () => {
    expectDecisionRefusal(await concept([tkdn("C2")]), "not_named", "C2")
    expectDecisionRefusal(await concept([tkdn("C5")]), "not_named", "C5")
  })

  test("a mixed call (lkpp named by C1, tkdn not named by C2) is refused as a whole: nothing written", async () => {
    const r = await concept([lkpp("C1"), tkdn("C2")])
    expectDecisionRefusal(r, "not_named", "C2")
    expect(stored()).toEqual([])
  })

  test("a malformed decision id never reaches the store: SCHEMA_INVALID", async () => {
    for (const bad of ["D-1", "C1; DROP TABLE meta_abbreviation", "U0", ""]) {
      const r = await concept([tkdn(bad)])
      expect(r._isError).toBe(true)
      expect(r.code).toBe("SCHEMA_INVALID")
    }
    expect(stored()).toEqual([])
  })

  test("an agent cannot record the decision as the person: by user from an unattested session -> SESSION_NOT_ATTESTED", async () => {
    const r = await call("studio_mission_record_decision", { mission: M, decision: { id: "U2", by: "user", date: DATE, text: "Use tkdn." } })
    expect(r._isError).toBe(true)
    expect(r.code).toBe("SESSION_NOT_ATTESTED")
    expect(store.missions.get(M)!.mission.decisions!.map((d: { id: string }) => d.id)).not.toContain("U2")
    expect(stored()).toEqual([])
  })
})

describe("G-12c R-G14 agent-recorded decision accepted (U15 PD-1)", () => {
  test("C1 (by controller, recorded by the agent) adds tkdn and lkpp; the row keeps the decision and who decided", async () => {
    const r = await concept([tkdn("C1"), lkpp("C1")])
    expect(r._isError).toBe(false)
    expect(r.ok).toBe(true)
    expect(r.abbreviations).toEqual({ added: ["tkdn", "lkpp"], unchanged: [] })
    expect(stored()).toEqual([
      { abbreviation: "lkpp", decision_id: "C1", decision_by: "controller", decision_autonomous: 0, mission: M, mission_row: "1" },
      { abbreviation: "tkdn", decision_id: "C1", decision_by: "controller", decision_autonomous: 0, mission: M, mission_row: "1" },
    ])
    const glossary = readFileSync(GLOSSARY, "utf8")
    expect(glossary).toContain("Singkatan")
    expect(glossary).toMatch(/\| tkdn \| domestic component level \|[^\n]*C1[^\n]*agen/)
  })

  test("the correcting decision C4 counts where the superseded C3 did not (same expansion: unchanged, nothing rewritten)", async () => {
    const r = await concept([tkdn("C4")])
    expect(r._isError).toBe(false)
    expect(r.abbreviations).toEqual({ added: [], unchanged: ["tkdn"] })
    expect(stored().find((x) => x.abbreviation === "tkdn")?.decision_id).toBe("C1")
  })

  test("an accepted abbreviation is usable in a name of the same project", async () => {
    const r = await call("studio_data_concept", { mission: M, row: "1", register: [TKDN_CODE] })
    expect(r._isError).toBe(false)
    expect(r.registered.added).toEqual(["vendor.tkdn_code"])
  })
})
