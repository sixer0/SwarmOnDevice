// Swarm 1.3.7 group G row G-14c (U16; collection delta 4.1, 4.2; register G rev 2 #49 DATA_COLLECTION_NOT_STORED,
// DATA_RAW_IN_MARKDOWN, constants #49 RAW_TABLE_ROWS_WARN = 20, #50 RAW_TABLE_READ_MAX_BYTES = 1 MiB; decision C103).
//
// A row marked `project-database:collect` in a project with a database closes only when this row imported or upserted
// something since its latest move to running; a Markdown output full of table rows with nothing in the database adds a
// reply line and never refuses; unmarked rows, gate rows, pre-1.3.7 rows and projects without a database are untouched.
//
// Named negatives (written first and shown failing before the check, see implementation/g_14c_collection_check.md):
//   g14c_collect_without_input_refused, g14c_collect_foreign_input_refused, g14c_collect_stale_input_refused,
//   g14c_collect_unreadable_db_refused, g14c_raw_table_never_refuses.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import { StoreError } from "../../src/store/errors.ts"
import { applyMigrations } from "../../src/store/migrations/index.ts"
import { MissionStore, pinBuiltinMissionTypes } from "../../src/store/mission/index.ts"
import {
  evidenceTargetOf,
  rowDataCollection,
  type DataCollectionVerdict,
  type DataEvidenceReader,
  type DataRowInputs,
  type EvidenceTarget,
} from "../../src/store/mission/output-gate.ts"
import { parseRowOutput } from "../../src/store/mission/output-target.ts"
// G-V5 V5-B (G4-4): RAW_TABLE_READ_MAX_BYTES now lives only in constants.ts; raw-table.ts imports it from there.
import { RAW_TABLE_READ_MAX_BYTES, RAW_TABLE_ROWS_WARN } from "../../src/data-store/constants.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { resolveDataPath } from "../../src/data-store/data-path.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import { ProjectDataEvidence } from "../../src/data-store/data-evidence.ts"
import { ProjectDataCollection } from "../../src/data-store/data-collection.ts"
import { markdownFileTableRows, markdownTableRows } from "../../src/data-store/raw-table.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { StoreTx } from "../../src/store/types.ts"
import type { MissionWriteOptions, RowPatch } from "../../src/store/mission/types.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-g14c-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
const M = "2026-11-24_g14c-collect"
const OTHER = "2026-11-24_g14c-other"
let tick = 1_900_000_000_000
const clock = () => (tick += 1000)
const iso = (ms: number) => new Date(ms).toISOString()
const HASH = "3f9a0c1b2d4e5f60" + "7".repeat(48)
const COLLECT = ["project-database:collect"]
const NOTE = `docs/${M}/02_research/vendors.md`

let seq = 0
function openStore(): { db: SqliteDb; project: string; root: string } {
  const root = path.join(BASE, `s${++seq}`)
  const project = path.join(root, "project")
  mkdirSync(project, { recursive: true })
  const db = openSqlite(path.join(root, "datum-studio.sqlite"))
  applyMigrations(db, { release: "1.3.7", now: clock })
  pinBuiltinMissionTypes(db, clock(), () => {})
  db.exec("PRAGMA foreign_keys = OFF")
  for (const id of [M, OTHER]) db.run("INSERT INTO mission (id, title, type_id, type_version, owner, project_dir, time_created, time_updated) VALUES (?, 't', 'feature-release', 1, 'master-controller', ?, 1, 1)", [id, project])
  return { db, project, root }
}

function addRow(db: SqliteDb, rowId: string, opts: { plan?: boolean; kind?: string; resources?: string[] } = {}) {
  db.run(
    "INSERT INTO mission_row (mission_id, row_id, phase_id, kind, title, agent, model_tier, size, output, verification, note, resources, ord, time_created, time_updated) VALUES (?, ?, 'implementation', ?, 't', 'data-collector', 'thinker', 'S', 'o', 'v', '', ?, 1, 1, 1)",
    [M, rowId, opts.kind ?? "implementation", JSON.stringify(opts.resources ?? [])],
  )
  db.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, to_status, detail, time_created) VALUES (?, ?, 'controller', 'row-add', 'pending', ?, ?)", [M, rowId, opts.plan === false ? null : JSON.stringify({ plan: 1 }), clock()])
}

interface Fixture {
  imports?: { id: string; mission: string; row: string; at: number }[]
  upserts?: { id: string; mission: string; row: string; at: number }[]
  runs?: { id: string; mission: string; row: string; at: number }[]
}

/** `<project>/docs/00_register/data/project.sqlite` through G-1a/G-1b, with meta records. */
function dataFile(project: string, root: string, f: Fixture = {}): string {
  const p = resolveDataPath(project, root)
  const r = openDataFile(p, { create: true })
  if ("missing" in r) throw new Error("fixture: data file not created")
  const db = r.db
  try {
    applySystemMigrations(db, { release: "1.3.7", now: clock })
    db.exec("PRAGMA foreign_keys = OFF")
    for (const x of f.imports ?? []) db.run("INSERT INTO meta_import (id, source, dataset, file_sha256, rows, mission, mission_row, created_at) VALUES (?, 'SRC-1', 'ds', ?, 3, ?, ?, ?)", [x.id, HASH, x.mission, x.row, iso(x.at)])
    for (const x of f.upserts ?? []) db.run("INSERT INTO meta_upsert (id, entity, inserted, mission, mission_row, created_at) VALUES (?, 'vendor', 2, ?, ?, ?)", [x.id, x.mission, x.row, iso(x.at)])
    for (const x of f.runs ?? [])
      db.run("INSERT INTO meta_query_run (id, query_id, view, sql_sha256, result_sha256, row_count, mission, mission_row, ran_at) VALUES (?, 'Q-0001', NULL, ?, ?, 4, ?, ?, ?)", [x.id, HASH, HASH, x.mission, x.row, iso(x.at)])
  } finally {
    db.close()
  }
  return p.file
}

/** A Markdown note with `n` pipe-table body rows. */
function table(n: number): string {
  return ["# Vendors", "", "| vendor | price |", "| --- | ---: |", ...Array.from({ length: n }, (_, i) => `| V${i} | ${i} |`), "", "Narrative line."].join("\n")
}

function writeNote(project: string, rel: string, text: string) {
  mkdirSync(path.dirname(path.join(project, rel)), { recursive: true })
  writeFileSync(path.join(project, rel), text)
}

const reader = new ProjectDataCollection()
const targets = (output: string) =>
  parseRowOutput(output, M, "1")
    .map(evidenceTargetOf)
    .filter((t): t is EvidenceTarget => t !== null)
const judge = (db: SqliteDb, project: string | null, rowId: string, startAt: number, output: string, opts: { resources?: string[]; kind?: string; data?: DataEvidenceReader | null } = {}): DataCollectionVerdict =>
  rowDataCollection(db, { id: M, projectDir: project }, { id: rowId, kind: opts.kind ?? "implementation", resources: JSON.stringify(opts.resources ?? []) }, startAt, targets(output), opts.data === undefined ? reader : opts.data)
const refused = (v: DataCollectionVerdict) => (v.ok ? null : { code: v.error.code, details: v.error.details })
const rawLine = (row: string, rel: string, n: number) =>
  `DATA_RAW_IN_MARKDOWN: row ${row} output ${rel} holds ${n} table rows and nothing went into the project database; import the data (studio_data_import) and keep the note to narrative and log lines`

// ── raw-table counter ────────────────────────────────────────────────────────────────────────────────────────────

describe("G-14c Markdown table-row counter (data-store/raw-table.ts)", () => {
  test("register constants", () => {
    expect(RAW_TABLE_ROWS_WARN).toBe(20)
    expect(RAW_TABLE_READ_MAX_BYTES).toBe(1_048_576)
  })

  test("GFM pipe-table body rows; header and delimiter not counted; tables add up", () => {
    expect(markdownTableRows(table(3))).toBe(3)
    expect(markdownTableRows(`${table(2)}\n\n${table(4)}`)).toBe(6)
    expect(markdownTableRows("a | b\n--|--\n1 | 2\n3 | 4\n")).toBe(2)
    expect(markdownTableRows("| a |\n| :-: |\n| x |\n")).toBe(1)
  })

  test("not tables: fenced code, mismatched delimiter, thematic break, prose with pipes", () => {
    expect(markdownTableRows("```\n" + table(30) + "\n```")).toBe(0)
    expect(markdownTableRows("~~~md\n" + table(30) + "\n~~~\nafter")).toBe(0)
    expect(markdownTableRows("| a | b | c |\n| --- | --- |\n| 1 | 2 | 3 |")).toBe(0)
    expect(markdownTableRows("a | b\n---\n1 | 2")).toBe(0)
    expect(markdownTableRows("choose a | b, then c | d\nmore prose | here")).toBe(0)
  })

  test("a table ends at a blank line or a line without a pipe", () => {
    expect(markdownTableRows("| a | b |\n|---|---|\n| 1 | 2 |\nplain\n| 3 | 4 |")).toBe(1)
  })

  test("file reader: plain relative path under the project, regular file, no link, first MiB only", () => {
    const dir = path.join(BASE, "raw")
    mkdirSync(path.join(dir, "docs"), { recursive: true })
    writeFileSync(path.join(dir, "docs", "a.md"), table(25))
    expect(markdownFileTableRows(dir, "docs/a.md")).toBe(25)
    for (const bad of ["../raw/docs/a.md", "/docs/a.md", "docs//a.md", "docs/./a.md", "docs\\a.md", "docs/missing.md", "docs"]) expect(markdownFileTableRows(dir, bad)).toBeNull()
    expect(markdownFileTableRows("relative", "docs/a.md")).toBeNull()
    symlinkSync(path.join(dir, "docs", "a.md"), path.join(dir, "docs", "link.md"))
    expect(markdownFileTableRows(dir, "docs/link.md")).toBeNull()
    symlinkSync(path.join(dir, "docs"), path.join(dir, "linked"))
    expect(markdownFileTableRows(dir, "linked/a.md")).toBeNull()
    // 30 rows, the last 10 after the first MiB: only the first 20 are read.
    const head = table(20)
    writeFileSync(path.join(dir, "docs", "big.md"), head + "\n" + " ".repeat(RAW_TABLE_READ_MAX_BYTES - head.length) + "\n| a | b |\n|---|---|\n" + "| 1 | 2 |\n".repeat(10))
    expect(markdownFileTableRows(dir, "docs/big.md")).toBe(20)
  })
})

// ── named negatives ──────────────────────────────────────────────────────────────────────────────────────────────

describe("G-14c named negatives (a collection row that stored nothing does not close)", () => {
  test("g14c_collect_without_input_refused: marked row, database present, no import or upsert of the row", () => {
    const { db, project, root } = openStore()
    addRow(db, "1", { resources: COLLECT })
    const startAt = clock()
    dataFile(project, root, { runs: [{ id: "R-000001", mission: M, row: "1", at: startAt + 1000 }] })
    const r = refused(judge(db, project, "1", startAt, NOTE, { resources: COLLECT }))
    expect(r).toEqual({ code: "DATA_COLLECTION_NOT_STORED", details: { mission: M, row: "1", startedAt: startAt, imports: 0, upserts: 0 } })
    const v = judge(db, project, "1", startAt, "", { resources: COLLECT })
    expect(v.ok).toBe(false)
    if (!v.ok) expect(v.error.message).toContain("studio_data_import")
  })

  test("g14c_collect_foreign_input_refused: imports and upserts of another mission or row do not count", () => {
    const { db, project, root } = openStore()
    addRow(db, "1", { resources: COLLECT })
    const startAt = clock()
    dataFile(project, root, {
      imports: [{ id: "I-000001", mission: OTHER, row: "1", at: startAt + 1000 }],
      upserts: [{ id: "U-000001", mission: M, row: "2", at: startAt + 1000 }],
    })
    // Naming another row's token in the output does not help either (the database decides, not the output).
    expect(refused(judge(db, project, "1", startAt, "data:import:I-000001", { resources: COLLECT }))).toMatchObject({ code: "DATA_COLLECTION_NOT_STORED" })
  })

  test("g14c_collect_stale_input_refused: this row's import from before its latest move to running", () => {
    const { db, project, root } = openStore()
    addRow(db, "1", { resources: COLLECT })
    const startAt = clock()
    dataFile(project, root, { imports: [{ id: "I-000001", mission: M, row: "1", at: startAt - 1 }] })
    expect(refused(judge(db, project, "1", startAt, NOTE, { resources: COLLECT }))).toMatchObject({ code: "DATA_COLLECTION_NOT_STORED", details: { imports: 0, upserts: 0 } })
  })

  test("g14c_collect_unreadable_db_refused: a foreign or broken database file, or a reader error, refuses (fail closed)", () => {
    const { db, project } = openStore()
    addRow(db, "1", { resources: COLLECT })
    const startAt = clock()
    const dir = path.join(project, "docs", "00_register", "data")
    mkdirSync(dir, { recursive: true })
    const foreign = openSqlite(path.join(dir, "project.sqlite"))
    foreign.exec("CREATE TABLE meta_import (id TEXT, mission TEXT, mission_row TEXT, created_at TEXT)")
    foreign.run("INSERT INTO meta_import VALUES ('I-000001', ?, '1', ?)", [M, iso(startAt + 1000)])
    foreign.close()
    const expected = { code: "DATA_COLLECTION_NOT_STORED" as const, details: { mission: M, row: "1", startedAt: startAt, cause: "data-unavailable" } }
    expect(refused(judge(db, project, "1", startAt, NOTE, { resources: COLLECT }))).toEqual(expected)
    const throwing = new ProjectDataCollection({
      openDb: () => {
        throw new Error("disk I/O error")
      },
    })
    expect(refused(judge(db, project, "1", startAt, NOTE, { resources: COLLECT, data: throwing }))).toEqual(expected)
    const answersUnavailable: DataEvidenceReader = { facts: () => ({ state: "unavailable" }), hasDatabase: () => true, rowInputs: () => ({ state: "unavailable" }) }
    expect(refused(judge(db, project, "1", startAt, NOTE, { resources: COLLECT, data: answersUnavailable }))).toEqual(expected)
  })

  test("g14c_raw_table_never_refuses: 20+ table rows in a Markdown output add a line; the row still closes", () => {
    const { db, project, root } = openStore()
    addRow(db, "1")
    const startAt = clock()
    dataFile(project, root)
    writeNote(project, NOTE, table(25))
    const v = judge(db, project, "1", startAt, NOTE)
    expect(v).toEqual({ ok: true, lines: [rawLine("1", NOTE, 25)] })
  })
})

// ── closes, exemptions, threshold ────────────────────────────────────────────────────────────────────────────────

describe("G-14c marked rows close with input; exemptions unchanged", () => {
  test("an import or an upsert of this row since its start closes it, with or without a token in the output", () => {
    const { db, project, root } = openStore()
    addRow(db, "1", { resources: COLLECT })
    addRow(db, "2", { resources: COLLECT })
    const startAt = clock()
    dataFile(project, root, {
      imports: [{ id: "I-000001", mission: M, row: "1", at: startAt }],
      upserts: [{ id: "U-000001", mission: M, row: "2", at: startAt + 5000 }],
    })
    writeNote(project, NOTE, table(40))
    expect(judge(db, project, "1", startAt, NOTE, { resources: COLLECT })).toEqual({ ok: true, lines: [] })
    expect(judge(db, project, "2", startAt, "data:upsert:U-000001", { resources: COLLECT })).toEqual({ ok: true, lines: [] })
  })

  test("no database, no project folder, pre-1.3.7 row and gate row: never refused, no line, reader not asked for inputs", () => {
    const { db, project, root } = openStore()
    addRow(db, "1", { resources: COLLECT })
    addRow(db, "2", { resources: COLLECT, plan: false })
    addRow(db, "3", { resources: COLLECT, kind: "gate" })
    const startAt = clock()
    writeNote(project, NOTE, table(40))
    let asked = 0
    const spy: DataEvidenceReader = {
      facts: () => ({ state: "unavailable" }),
      hasDatabase: (d) => reader.hasDatabase(d),
      rowInputs: (...a): DataRowInputs => (asked++, reader.rowInputs(...a)),
      rawTableRows: (...a) => (asked++, reader.rawTableRows(...a)),
    }
    expect(judge(db, project, "1", startAt, NOTE, { resources: COLLECT, data: spy })).toEqual({ ok: true, lines: [] })
    expect(judge(db, null, "1", startAt, NOTE, { resources: COLLECT, data: spy })).toEqual({ ok: true, lines: [] })
    dataFile(project, root)
    expect(judge(db, project, "2", startAt, NOTE, { resources: COLLECT, data: spy })).toEqual({ ok: true, lines: [] })
    expect(judge(db, project, "3", startAt, NOTE, { resources: COLLECT, kind: "gate", data: spy })).toEqual({ ok: true, lines: [] })
    expect(asked).toBe(0)
  })

  test("unmarked rows: never refused; without a Markdown output the database is not read at all", () => {
    const { db, project, root } = openStore()
    addRow(db, "1", { resources: ["lock:vendors", "project-database:analyse"] })
    const startAt = clock()
    dataFile(project, root)
    let asked = 0
    const spy: DataEvidenceReader = { facts: () => ({ state: "unavailable" }), hasDatabase: () => true, rowInputs: () => (asked++, { state: "unavailable" }), rawTableRows: () => (asked++, null) }
    expect(judge(db, project, "1", startAt, `docs/${M}/02_research/vendors.csv row-1-memo`, { resources: ["lock:vendors", "project-database:analyse"], data: spy })).toEqual({ ok: true, lines: [] })
    expect(asked).toBe(0)
    // A Markdown output with few rows: read, no line, no refusal.
    writeNote(project, NOTE, table(3))
    expect(judge(db, project, "1", startAt, NOTE)).toEqual({ ok: true, lines: [] })
  })

  test("threshold: 19 rows no line, 20 rows the line; rows of several Markdown outputs add up into one line", () => {
    const { db, project, root } = openStore()
    addRow(db, "1")
    const startAt = clock()
    dataFile(project, root)
    writeNote(project, NOTE, table(RAW_TABLE_ROWS_WARN - 1))
    expect(judge(db, project, "1", startAt, NOTE)).toEqual({ ok: true, lines: [] })
    writeNote(project, NOTE, table(RAW_TABLE_ROWS_WARN))
    expect(judge(db, project, "1", startAt, NOTE)).toEqual({ ok: true, lines: [rawLine("1", NOTE, 20)] })
    const second = `docs/${M}/02_research/prices.MD`
    writeNote(project, NOTE, table(12))
    writeNote(project, second, table(9))
    expect(judge(db, project, "1", startAt, `${NOTE} ${second}`)).toEqual({ ok: true, lines: [rawLine("1", `${NOTE}, ${second}`, 21)] })
  })

  test("no line when the row put something into the database (import, upsert or query run) or the project has none", () => {
    const { db, project, root } = openStore()
    addRow(db, "1")
    const startAt = clock()
    writeNote(project, NOTE, table(30))
    expect(judge(db, project, "1", startAt, NOTE)).toEqual({ ok: true, lines: [] })
    dataFile(project, root, { runs: [{ id: "R-000001", mission: M, row: "1", at: startAt + 1 }] })
    expect(judge(db, project, "1", startAt, NOTE)).toEqual({ ok: true, lines: [] })
  })

  test("a G-14b-only reader (no rowInputs) leaves the rule off; no reader at all likewise", () => {
    const { db, project, root } = openStore()
    addRow(db, "1", { resources: COLLECT })
    const startAt = clock()
    dataFile(project, root)
    writeNote(project, NOTE, table(30))
    expect(judge(db, project, "1", startAt, NOTE, { resources: COLLECT, data: new ProjectDataEvidence() })).toEqual({ ok: true, lines: [] })
    expect(judge(db, project, "1", startAt, NOTE, { resources: COLLECT, data: null })).toEqual({ ok: true, lines: [] })
  })
})

// ── through the mission store ────────────────────────────────────────────────────────────────────────────────────

describe("G-14c through the mission store (closeChecks -> checkDataCollection)", () => {
  const RUN = path.join(BASE, "wired")
  const PROJECT = path.join(RUN, "project")
  mkdirSync(PROJECT, { recursive: true })
  const store = new SqliteStudioStore()
  const ready = store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: () => Date.now() })
  afterAll(async () => {
    await store.close()
  })
  const ROOT: MissionWriteOptions = { autonomousMode: true }
  const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
  // The mission store as the Studio store builds it, with the G-14c reader (file request: studio-store.ts wiring).
  const collection = new ProjectDataCollection()
  const missions = new MissionStore({
    reader: () => {
      throw new Error("read through the job only")
    },
    log: () => {},
    dataEvidence: () => collection,
  })
  const status = (m: string) => tx((t) => missions.get(m, t)!.mission.rows[0]!.status)

  async function outcome(p: Promise<unknown>): Promise<{ code: string; details: Record<string, unknown> }> {
    try {
      await p
      return { code: "ok", details: {} }
    } catch (e) {
      if (e instanceof StoreError) return { code: e.code, details: (e.details ?? {}) as Record<string, unknown> }
      throw e
    }
  }

  async function mission(id: string, rows: Array<{ id: string; output: string; resources?: string[] }>) {
    await ready
    const full = rows.map((r) => ({ phase: "implementation", kind: "implementation", title: "Collect vendors", agent: "data-collector", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", verification: "data stored", ...r }))
    await tx((t) => missions.create(t, { id, title: "Wired", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: full } as never, ROOT))
    await tx((t) => missions.recordDecision(t, id, { id: "C1", by: "controller", date: "2026-11-24", text: "self-approved", autonomous: true } as never, ROOT))
    await tx((t) => missions.approve(t, id, "C1", ROOT))
    return (patches: RowPatch[]) => tx((t) => missions.updateRows(t, id, patches, {}, ROOT))
  }

  test("a marked row is refused DATA_COLLECTION_NOT_STORED until this row imported; then it closes", async () => {
    const m = "2026-11-24_g14c-wired"
    const note = `docs/${m}/02_research/vendors.md`
    const patch = await mission(m, [{ id: "1", output: note, resources: COLLECT }])
    await patch([{ id: "1", status: "running" }])
    const startAt = Date.now()
    dataFile(PROJECT, RUN, { imports: [{ id: "I-000001", mission: "2026-11-24_g14c-someone-else", row: "1", at: startAt + 1000 }] })
    writeNote(PROJECT, note, "data-log: import data:import:I-000001 src_vendor_list | 3 rows | sources SRC-1 | x/1\n")
    expect(await outcome(patch([{ id: "1", status: "done", note: "imported" }]))).toMatchObject({ code: "DATA_COLLECTION_NOT_STORED", details: { mission: m, row: "1", imports: 0, upserts: 0 } })
    expect(await status(m)).toBe("running")
    rmSync(path.join(PROJECT, "docs", "00_register", "data"), { recursive: true })
    dataFile(PROJECT, RUN, { imports: [{ id: "I-000002", mission: m, row: "1", at: startAt + 1000 }] })
    const r = await patch([{ id: "1", status: "done", note: "imported" }])
    expect(r.results[0]).toMatchObject({ ok: true })
    expect(await status(m)).toBe("done")
    rmSync(path.join(PROJECT, "docs", "00_register", "data"), { recursive: true })
  })

  test("an unmarked row with a 25-row Markdown table closes, and the done reply carries the line", async () => {
    const m = "2026-11-24_g14c-wired-raw"
    const note = `docs/${m}/02_research/vendors.md`
    const patch = await mission(m, [{ id: "1", output: note }])
    await patch([{ id: "1", status: "running" }])
    dataFile(PROJECT, RUN)
    writeNote(PROJECT, note, table(25))
    const r = await patch([{ id: "1", status: "done", note: "collected" }])
    expect(r.results[0]).toMatchObject({ ok: true })
    expect(JSON.stringify(r.results[0])).toContain(rawLine("1", note, 25))
    expect(await status(m)).toBe("done")
    rmSync(path.join(PROJECT, "docs", "00_register", "data"), { recursive: true })
  })

  // 1.3.7 G-14d (C106 ISSUE-1, file request G-14c -> studio-store.ts, done): the Studio store now wires ONE reader
  // (data-store/data-analysis.ts ProjectDataAnalysis, a ProjectDataCollection), so the rule that was off here until
  // the wiring request is live: the expectation flips from "closes" to DATA_COLLECTION_NOT_STORED.
  test("the Studio store's own reader refuses a marked row that stored nothing (rule live since the G-14d wiring)", async () => {
    await ready
    const M2 = store.missions
    const m = "2026-11-24_g14c-studio"
    const note = `docs/${m}/02_research/vendors.md`
    const row = { id: "1", phase: "implementation", kind: "implementation", title: "Collect", agent: "data-collector", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: note, verification: "v", resources: COLLECT }
    await tx((t) => M2.create(t, { id: m, title: "Studio", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row] } as never, ROOT))
    await tx((t) => M2.recordDecision(t, m, { id: "C1", by: "controller", date: "2026-11-24", text: "self-approved", autonomous: true } as never, ROOT))
    await tx((t) => M2.approve(t, m, "C1", ROOT))
    const patch = (patches: RowPatch[]) => tx((t) => M2.updateRows(t, m, patches, {}, ROOT))
    await patch([{ id: "1", status: "running" }])
    dataFile(PROJECT, RUN)
    writeNote(PROJECT, note, "narrative\n")
    expect(await outcome(patch([{ id: "1", status: "done", note: "n" }]))).toMatchObject({ code: "DATA_COLLECTION_NOT_STORED", details: { mission: m, row: "1", imports: 0, upserts: 0 } })
    rmSync(path.join(PROJECT, "docs", "00_register", "data"), { recursive: true })
  })
})
