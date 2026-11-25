// Swarm 1.3.8 row 76.2 (H138-06, spec masterplan/01_specs_data.md S-1..S-5, G-1 T-1 store level, G-3 T-2, G-5).
//
// T-1 (store level): the done gate's verdict through the real mission store (`closeRefusal`, the `closeChecks` result
// that becomes the reply, and `updateRows` to done for the reply lines) over a matrix of readers (none, G-14b-only,
// full, throwing openDb, answers-unavailable double), database states (absent, foreign application_id, each table
// missing, records stale / fresh / of another mission), markers (none, collect, analyse, check, all three) and outputs
// (Markdown with 25 table rows, two query tokens of one query with different hashes, a view token, an import token,
// nothing checkable). Captured into __fixtures__/done-store.json on the tree BEFORE row 76.2 touched the store
// (`CAPTURE_DONE_FIXTURE=1` rewrites it); it must stay unchanged after 76.2.
// T-2: an openDb spy counts the file opens of one done of the all-markers row with one query token; after 76.2 each
// distinct question opens the file at most once (base count measured before 76.2: 4 opens for 3 distinct questions).
import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import { StoreError } from "../../src/store/errors.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { MissionStore } from "../../src/store/mission/mission-store.ts"
import type { DataEvidenceReader } from "../../src/store/mission/output-gate.ts"
import type { MissionWriteOptions, RowPatch } from "../../src/store/mission/types.ts"
import type { StoreTx } from "../../src/store/types.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { resolveDataPath } from "../../src/data-store/data-path.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import { ProjectDataEvidence } from "../../src/data-store/data-evidence.ts"
import { ProjectDataAnalysis } from "../../src/data-store/data-analysis.ts"

const FIXTURE = path.join(import.meta.dir, "__fixtures__", "done-store.json")
const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel138-done-"))
const store = new SqliteStudioStore()
afterAll(async () => {
  await store.close()
  rmSync(BASE, { recursive: true, force: true })
})

// One fixed clock a minute in the past: rows move to running at T0, output files written now are newer than T0.
const T0 = Math.floor(Date.now() / 1000) * 1000 - 60_000
const ready = store
  .open(path.join(BASE, "store"), { release: "1.3.7", log: () => {}, agentClock: () => T0 })
  .then(() =>
    // The checked document of every check run, on revision 1, so a clean check can pass.
    store.transaction(async (t) => {
      t.run("INSERT INTO template (id, slug, origin, name, kind, latest_version_no, created_by, time_created, time_updated) VALUES ('tpl762', 'r762-nota', 'builtin', 'Nota', 'DOCUMENT', 1, 'swarm', 1, 1)")
      t.run(
        "INSERT INTO document (id, doc_number, doc_number_safe, number_source, title, type_code, classification, tier, template_id, current_revision_no, created_by, time_created, time_updated) VALUES (?, '001/GSP/KT/XI/2026', '001-GSP-KT-XI-2026', 'AGENT', 'Kajian', 'KT', 'TERBATAS', 'NOTA', 'tpl762', 1, 'swarm', 1, 1)",
        [DOC],
      )
    }),
  )
const iso = (ms: number) => new Date(ms).toISOString()
const HASH = "3f9a0c1b2d4e5f60" + "7".repeat(48)
const HASH2 = "aa9a0c1b2d4e5f60" + "7".repeat(48)
const DOC = "d".repeat(25)
const OTHER = "2026-11-25_done-other"
const ROOT: MissionWriteOptions = { autonomousMode: true }
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))

let current: DataEvidenceReader | null | undefined = undefined
const missions = new MissionStore({
  reader: () => {
    throw new Error("read through the job only")
  },
  log: () => {},
  now: () => T0,
  // "none" hands undefined (as captured); the host type says null, both mean "no reader" to the gate.
  dataEvidence: () => current as DataEvidenceReader | null,
})

const MARKERS: Record<string, string[]> = {
  none: [],
  collect: ["project-database:collect"],
  analyse: ["project-database:analyse"],
  check: ["project-database:check"],
  all: ["project-database:collect", "project-database:analyse", "project-database:check"],
}
const OUTPUTS: Record<string, (m: string, row: string) => string> = {
  md25: (m, row) => `docs/${m}/02_research/r${row}.md`,
  query: () => `data:Q-0001#${HASH.slice(0, 16)}`,
  // Two tokens of one query with different hashes: the memo key must keep them apart (spec 2.6 risk 1).
  query2: () => `data:Q-0001#${HASH.slice(0, 16)} data:Q-0001#${HASH2.slice(0, 16)}`,
  view: () => `data:v_price#${HASH.slice(0, 16)}`,
  import: (_m, row) => `data:import:I-${row.padStart(6, "0")}`,
  none: () => "see the note",
}
const table = (n: number) => `| a | b |\n|---|---|\n${Array.from({ length: n }, (_, i) => `| ${i} | x |`).join("\n")}\n`

type Fill = (db: SqliteDb, m: string, rows: string[]) => void
function records(at: number, owner: (m: string) => string): Fill {
  return (db, m, rows) => {
    const who = owner(m)
    for (const row of rows) {
      db.run("INSERT INTO meta_import (id, source, dataset, file_sha256, rows, mission, mission_row, created_at) VALUES (?, 'SRC-1', 'ds', ?, 3, ?, ?, ?)", [`I-${row.padStart(6, "0")}`, HASH, who, row, iso(at)])
      db.run("INSERT INTO meta_upsert (id, entity, inserted, mission, mission_row, created_at) VALUES (?, 'vendor', 2, ?, ?, ?)", [`U-${row.padStart(6, "0")}`, who, row, iso(at)])
      db.run("INSERT INTO meta_query_run (id, kind, query_id, view, sql_sha256, result_sha256, row_count, mission, mission_row, ran_at) VALUES (?, 'query', 'Q-0001', NULL, ?, ?, 4, ?, ?, ?)", [`R-${row.padStart(6, "0")}`, HASH, HASH, who, row, iso(at)])
      db.run("INSERT INTO meta_query_run (id, kind, query_id, view, sql_sha256, result_sha256, row_count, mission, mission_row, ran_at) VALUES (?, 'query', NULL, 'v_price', ?, ?, 4, ?, ?, ?)", [`R-${(100 + Number(row)).toString().padStart(6, "0")}`, HASH, HASH, who, row, iso(at)])
      db.run(
        "INSERT INTO meta_check_run (document_id, revision_no, data_value_mismatch, data_hash_stale, data_ref_unknown, glossary_term_unknown, glossary_meaning_differs, glossary_block_stale, glossary_synonym_used, mission, mission_row, ran_at) VALUES (?, 1, 0, 0, 0, 0, 0, 0, 0, ?, ?, ?)",
        [DOC, who, row, iso(at)],
      )
    }
  }
}
const fresh = records(T0 + 1000, (m) => m)
const dropping =
  (table: string): Fill =>
  (db, m, rows) => {
    fresh(db, m, rows)
    db.exec(`DROP TABLE "${table}"`)
  }

const STATES: Record<string, Fill | "absent" | "foreign-app-id"> = {
  absent: "absent",
  "foreign-app-id": "foreign-app-id",
  "no-meta_import": dropping("meta_import"),
  "no-meta_upsert": dropping("meta_upsert"),
  "no-meta_query_run": dropping("meta_query_run"),
  "no-meta_check_run": dropping("meta_check_run"),
  stale: records(T0 - 5000, (m) => m),
  fresh,
  "foreign-mission": records(T0 + 1000, () => OTHER),
}

function dataFile(project: string, root: string, state: (typeof STATES)[string], m: string, rows: string[]): void {
  if (state === "absent") return
  if (state === "foreign-app-id") {
    const folder = path.join(project, "docs", "00_register", "data")
    mkdirSync(folder, { recursive: true })
    const db = openSqlite(path.join(folder, "project.sqlite"))
    db.exec("PRAGMA application_id = 1234; CREATE TABLE meta_import (id TEXT)")
    db.close()
    return
  }
  const p = resolveDataPath(project, root)
  const r = openDataFile(p, { create: true })
  if ("missing" in r) throw new Error("fixture: data file not created")
  try {
    applySystemMigrations(r.db, { release: "1.3.7", now: () => T0 - 100_000 })
    r.db.exec("PRAGMA foreign_keys = OFF")
    state(r.db, m, rows)
  } finally {
    r.db.close()
  }
}

type Spy = { opens: number }
const unavailableDouble: DataEvidenceReader = {
  facts: () => ({ state: "unavailable" }),
  hasDatabase: () => true,
  rowInputs: () => ({ state: "unavailable" }),
  rawTableRows: () => null,
  rowCheckRuns: () => ({ state: "unavailable" }),
}
function countingReader(spy: Spy): ProjectDataAnalysis {
  return new ProjectDataAnalysis({
    log: () => {},
    openDb: (file: string) => {
      spy.opens++
      return openSqlite(file, { readonly: true })
    },
  })
}
const READERS: Record<string, () => DataEvidenceReader | null | undefined> = {
  none: () => undefined,
  "g14b-only": () => new ProjectDataEvidence({ log: () => {} }),
  full: () => new ProjectDataAnalysis({ log: () => {} }),
  "open-throws": () =>
    new ProjectDataAnalysis({
      log: () => {},
      openDb: () => {
        throw new Error("seam: open refused")
      },
    }),
  unavailable: () => unavailableDouble,
}

let seq = 0
/** One mission per database state; one row per marker x output; every row moved to running at T0. */
async function missionFor(stateName: string): Promise<{ m: string; project: string; root: string; rows: { id: string; key: string }[] }> {
  await ready
  const m = `2026-11-25_done-${String(++seq).padStart(3, "0")}`
  const root = path.join(BASE, `p${seq}`)
  const project = path.join(root, "project")
  mkdirSync(project, { recursive: true })
  const rows: { id: string; key: string; output: string; resources: string[] }[] = []
  for (const [mk, res] of Object.entries(MARKERS))
    for (const [ok, out] of Object.entries(OUTPUTS)) {
      const id = String(rows.length + 1)
      rows.push({ id, key: `${mk}|${ok}`, output: out(m, id), resources: res })
    }
  const full = rows.map((r) => ({ id: r.id, phase: "implementation", kind: "implementation", title: "Work", agent: "data-analyst", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", verification: "v", output: r.output, resources: r.resources }))
  await tx((t) => missions.create(t, { id: m, title: "Done", type: "feature-release", owner: "master-controller", project: { dir: project }, rows: full } as never, ROOT))
  await tx((t) => missions.recordDecision(t, m, { id: "C1", by: "controller", date: "2026-11-25", text: "self-approved", autonomous: true } as never, ROOT))
  await tx((t) => missions.approve(t, m, "C1", ROOT))
  await tx((t) => missions.updateRows(t, m, rows.map((r) => ({ id: r.id, status: "running" }) as RowPatch), {}, ROOT))
  for (const r of rows) {
    if (!r.key.endsWith("|md25")) continue
    const file = path.join(project, r.output)
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, table(25))
  }
  dataFile(project, root, STATES[stateName]!, m, rows.map((r) => r.id))
  return { m, project, root, rows }
}

type Close = { closed?: string[]; unproven?: boolean; lines?: string[] }
function verdict(fn: () => unknown): unknown {
  try {
    const v = fn()
    return { ok: true, value: v ?? null }
  } catch (e) {
    if (e instanceof StoreError) return { ok: false, code: e.code, message: e.message, details: e.details ?? null }
    throw e
  }
}
const closeChecks = (t: StoreTx, m: string, row: string) => {
  const s = missions as unknown as { closeChecks(tx: StoreTx, m: unknown, row: string): Close; missionRow(tx: StoreTx, id: string): unknown }
  return s.closeChecks(t, s.missionRow(t, m), row)
}

/** Run-dependent values (paths, mission id, clock) and the row id become placeholders so equal verdicts pack once. */
function normalise(v: unknown, m: string, project: string, row: string): unknown {
  if (typeof v === "string")
    return v
      .split(project)
      .join("<project>")
      .split(m)
      .join("<mission>")
      .replace(new RegExp(`\\brow ${row}\\b`, "g"), "row <row>")
      .replace(new RegExp(`\\br${row}\\.md\\b`, "g"), "r<row>.md")
      .replace(new RegExp(`\\b([IU])-${row.padStart(6, "0")}\\b`, "g"), "$1-<row>")
  if (typeof v === "number") return Math.abs(v - T0) < 1e7 ? `<T0${v - T0 >= 0 ? "+" : ""}${v - T0}>` : v
  if (Array.isArray(v)) return v.map((x) => normalise(x, m, project, row))
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, k === "row" && x === row ? "<row>" : k === "id" && x === row ? "<row>" : normalise(x, m, project, row)]))
  return v
}

async function runMatrix(): Promise<Record<string, unknown>> {
  const out: Record<string, unknown> = {}
  for (const state of Object.keys(STATES)) {
    const { m, project, rows } = await missionFor(state)
    for (const [readerName, make] of Object.entries(READERS)) {
      current = make()
      for (const r of rows) {
        const cell = await tx((t) => ({ refusal: missions.closeRefusal(m, r.id, t), close: verdict(() => closeChecks(t, m, r.id)) }))
        out[`${state}|${readerName}|${r.key}`] = normalise(cell, m, project, r.id)
      }
    }
    // Reply lines through the real write path, with the store's own reader class.
    current = READERS.full!()
    for (const r of rows) {
      const res = await tx((t) => verdict(() => missions.updateRows(t, m, [{ id: r.id, status: "done", note: "n" } as RowPatch], {}, ROOT).results[0]))
      out[`${state}|update_row|${r.key}`] = normalise(res, m, project, r.id)
    }
  }
  current = undefined
  return out
}

/** Each distinct verdict is stored once: `cells[key]` indexes `values` (as the 76.1 reader fixture). */
type Fixture = { cells: Record<string, number>; values: unknown[] }
function pack(matrix: Record<string, unknown>): Fixture {
  const values: unknown[] = []
  const index = new Map<string, number>()
  const cells: Record<string, number> = {}
  for (const [key, v] of Object.entries(matrix)) {
    const text = JSON.stringify(v)
    if (!index.has(text)) index.set(text, values.push(v) - 1)
    cells[key] = index.get(text)!
  }
  return { cells, values }
}
const unpack = (f: Fixture): Record<string, unknown> => Object.fromEntries(Object.entries(f.cells).map(([k, i]) => [k, f.values[i]]))

describe("rel138 76.2 done gate behaviour capture through the mission store (T-1 store level, G-5)", () => {
  test("every closeRefusal code, closeChecks verdict and update_row reply matches the pre-76.2 capture", async () => {
    const actual = await runMatrix()
    if (process.env.CAPTURE_DONE_FIXTURE === "1") {
      mkdirSync(path.dirname(FIXTURE), { recursive: true })
      const f = pack(actual)
      writeFileSync(FIXTURE, `{"cells":${JSON.stringify(f.cells)},\n"values":[\n${f.values.map((v) => JSON.stringify(v)).join(",\n")}\n]}\n`)
    }
    expect(existsSync(FIXTURE)).toBe(true)
    const expected = unpack(JSON.parse(readFileSync(FIXTURE, "utf8")) as Fixture)
    expect(Object.keys(actual).sort()).toEqual(Object.keys(expected).sort())
    for (const k of Object.keys(expected)) expect({ cell: k, value: actual[k] }).toEqual({ cell: k, value: expected[k] })
  }, 120_000)

  test("the capture is not vacuous: every data refusal code, a pass and the raw-table line appear", () => {
    const text = readFileSync(FIXTURE, "utf8")
    for (const w of ["DATA_COLLECTION_NOT_STORED", "ANALYSIS_WITHOUT_QUERY", "DATA_CHECK_NOT_CLEAN", "OUTPUT_MISSING", "DATA_RAW_IN_MARKDOWN", "data-unavailable", '"refusal":null'])
      expect(text).toContain(w)
    const f = unpack(JSON.parse(text) as Fixture) as Record<string, { refusal?: string | null }>
    // G-5: a G-14b-only reader leaves collection off; the full reader refuses the same marked row.
    expect(f["fresh|g14b-only|collect|none"]!.refusal).not.toBe("DATA_COLLECTION_NOT_STORED")
    expect(f["no-meta_import|full|collect|none"]!.refusal).toBe("DATA_COLLECTION_NOT_STORED")
    expect(f["fresh|g14b-only|check|none"]!.refusal).not.toBe("DATA_CHECK_NOT_CLEAN")
    // A fresh all-markers row closes; the same query with a second, unknown hash does not (memo key keeps the hash).
    expect(f["fresh|full|all|query"]!.refusal).toBeNull()
    expect(f["fresh|full|all|query2"]!.refusal).toBe("OUTPUT_MISSING")
  })
})

describe("rel138 76.2 file opens per done (T-2, G-3)", () => {
  test("one done of the all-markers row with one query token opens the file at most once per distinct question", async () => {
    await ready
    const m = `2026-11-25_done-open-${++seq}`
    const root = path.join(BASE, `p${seq}`)
    const project = path.join(root, "project")
    mkdirSync(project, { recursive: true })
    const row = { id: "1", phase: "implementation", kind: "implementation", title: "Work", agent: "data-analyst", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", verification: "v", output: `data:Q-0001#${HASH.slice(0, 16)}`, resources: MARKERS.all }
    await tx((t) => missions.create(t, { id: m, title: "Opens", type: "feature-release", owner: "master-controller", project: { dir: project }, rows: [row] } as never, ROOT))
    await tx((t) => missions.recordDecision(t, m, { id: "C1", by: "controller", date: "2026-11-25", text: "self-approved", autonomous: true } as never, ROOT))
    await tx((t) => missions.approve(t, m, "C1", ROOT))
    await tx((t) => missions.updateRows(t, m, [{ id: "1", status: "running" } as RowPatch], {}, ROOT))
    // Records that leave every rule asking its question: no import (collection refuses last), a query run (analysis
    // asks facts and rowInputs), check runs (check asks rowCheckRuns). The refusal itself does not matter here.
    dataFile(project, root, records(T0 + 1000, (x) => x), m, ["1"])
    const spy: Spy = { opens: 0 }
    current = countingReader(spy)
    await tx((t) => verdict(() => closeChecks(t, m, "1")))
    current = undefined
    // Distinct questions of this done: facts(query token), rowInputs(since start), rowCheckRuns. Base (pre-76.2, measured): 4 opens, facts twice.
    expect(spy.opens).toBeGreaterThan(0)
    expect(spy.opens).toBeLessThanOrEqual(3)
  })
})
