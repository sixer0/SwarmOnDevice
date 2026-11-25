// Swarm 1.3.8 row 76.1 (H138-06, spec masterplan/01_specs_data.md D-1, G-1 T-1 and G-4 T-3): behaviour capture of the
// project-database reader chain ProjectDataEvidence -> ProjectDataCollection -> ProjectDataAnalysis.
//
// The three questions of the done gate (`facts`, `rowInputs`, `rowCheckRuns`) are asked over a matrix of database states
// (absent, linked folder, foreign application_id, each table missing in turn, records own / foreign / stale / check
// runs), of reader classes and of failure seams (open throws, a read throws at a named statement, close throws). Every
// answer and every log call (level, source, `why`, context keys and values, error kind) is compared with a JSON fixture
// captured on the base b14aa8750a BEFORE the refactor (`CAPTURE_READER_FIXTURE=1` rewrites it). The fixture must stay
// unchanged through rows 76.1 and 76.2: an answer or a log line that moves is an output change, not a refactor.
import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import type { DataEvidenceRef } from "../../src/store/mission/output-target.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { resolveDataPath } from "../../src/data-store/data-path.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import { ProjectDataEvidence } from "../../src/data-store/data-evidence.ts"
import { ProjectDataCollection } from "../../src/data-store/data-collection.ts"
import { ProjectDataAnalysis } from "../../src/data-store/data-analysis.ts"

const FIXTURE = path.join(import.meta.dir, "__fixtures__", "reader-equivalence.json")
const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel138-reader-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))

const M = "2026-11-25_reader-eq"
const OTHER = "2026-11-25_reader-other"
const T0 = 1_900_000_000_000
const iso = (ms: number) => new Date(ms).toISOString()
const HASH = "3f9a0c1b2d4e5f60" + "7".repeat(48)
const HASH2 = "aa9a0c1b2d4e5f60" + "7".repeat(48)
const DOC = "d".repeat(25)
const DOC2 = "e".repeat(25)

type Build = (project: string, root: string) => void

/** A project folder, optionally with a migrated data file holding a fixed set of records. */
let seq = 0
function project(build?: Build): string {
  const root = path.join(BASE, `p${++seq}`)
  const dir = path.join(root, "project")
  mkdirSync(dir, { recursive: true })
  build?.(dir, root)
  return dir
}

function migrated(dir: string, root: string, fill?: (db: SqliteDb) => void): void {
  const p = resolveDataPath(dir, root)
  const r = openDataFile(p, { create: true })
  if ("missing" in r) throw new Error("fixture: data file not created")
  try {
    applySystemMigrations(r.db, { release: "1.3.7", now: () => T0 - 100_000 })
    r.db.exec("PRAGMA foreign_keys = OFF")
    fill?.(r.db)
  } finally {
    r.db.close()
  }
}

function records(db: SqliteDb): void {
  const imp = (id: string, m: string, row: string, at: number) =>
    db.run("INSERT INTO meta_import (id, source, dataset, file_sha256, rows, mission, mission_row, created_at) VALUES (?, 'SRC-1', 'ds', ?, 3, ?, ?, ?)", [id, HASH, m, row, iso(at)])
  const ups = (id: string, m: string, row: string, at: number) =>
    db.run("INSERT INTO meta_upsert (id, entity, inserted, mission, mission_row, created_at) VALUES (?, 'vendor', 2, ?, ?, ?)", [id, m, row, iso(at)])
  const run = (id: string, kind: string, q: string | null, view: string | null, sha: string, m: string, row: string, at: number) =>
    db.run("INSERT INTO meta_query_run (id, kind, query_id, view, sql_sha256, result_sha256, row_count, mission, mission_row, ran_at) VALUES (?, ?, ?, ?, ?, ?, 4, ?, ?, ?)", [id, kind, q, view, HASH, sha, m, row, iso(at)])
  const chk = (doc: string, rev: number, mis: number, ref: number, m: string, row: string, at: number) =>
    db.run(
      "INSERT INTO meta_check_run (document_id, revision_no, data_value_mismatch, data_hash_stale, data_ref_unknown, glossary_term_unknown, glossary_meaning_differs, glossary_block_stale, glossary_synonym_used, mission, mission_row, ran_at) VALUES (?, ?, ?, 1, ?, 1, 0, 0, 0, ?, ?, ?)",
      [doc, rev, mis, ref, m, row, iso(at)],
    )
  imp("I-000001", M, "1", T0 + 5000)
  imp("I-000002", OTHER, "1", T0 + 5000)
  imp("I-000003", M, "1", T0 - 5000)
  ups("U-000001", M, "1", T0 + 6000)
  ups("U-000002", M, "2", T0 + 6000)
  run("R-000001", "query", "Q-0001", null, HASH, M, "1", T0 + 7000)
  run("R-000002", "query", "Q-0001", null, HASH, OTHER, "1", T0 + 8000)
  run("R-000003", "query", "Q-0002", null, HASH2, M, "1", T0 - 7000)
  run("R-000004", "check", "Q-0003", null, HASH, M, "1", T0 + 9000)
  run("R-000005", "query", null, "v_price", HASH, M, "1", T0 + 9500)
  run("R-000006", "query", null, "v_other", HASH2, OTHER, "1", T0 + 9500)
  chk(DOC, 1, 2, 0, M, "1", T0 + 1000)
  chk(DOC, 2, 0, 0, M, "1", T0 + 2000)
  chk(DOC2, 3, 0, 4, M, "1", T0 + 3000)
  chk(DOC2, 4, 9, 9, OTHER, "1", T0 + 3000)
}

const withRecords: Build = (d, r) => migrated(d, r, records)
const dropping =
  (table: string): Build =>
  (d, r) =>
    migrated(d, r, (db) => {
      records(db)
      db.exec(`DROP TABLE "${table}"`)
    })

const STATES: Record<string, Build | undefined | "relative"> = {
  relative: "relative",
  absent: undefined,
  "empty-db": (d, r) => migrated(d, r),
  records: withRecords,
  "linked-data-folder": (d) => {
    const other = project(withRecords)
    mkdirSync(path.join(d, "docs", "00_register"), { recursive: true })
    symlinkSync(path.join(other, "docs", "00_register", "data"), path.join(d, "docs", "00_register", "data"))
  },
  "foreign-app-id": (d) => {
    const folder = path.join(d, "docs", "00_register", "data")
    mkdirSync(folder, { recursive: true })
    const db = openSqlite(path.join(folder, "project.sqlite"))
    db.exec("PRAGMA application_id = 1234; CREATE TABLE meta_import (id TEXT)")
    db.close()
  },
  "no-meta_import": dropping("meta_import"),
  "no-meta_upsert": dropping("meta_upsert"),
  "no-meta_query_run": dropping("meta_query_run"),
  "no-meta_check_run": dropping("meta_check_run"),
}

const REFS: Record<string, DataEvidenceRef> = {
  "import-own": { kind: "import", id: "I-000001" },
  "import-foreign": { kind: "import", id: "I-000002" },
  "import-stale": { kind: "import", id: "I-000003" },
  "import-none": { kind: "import", id: "I-000099" },
  "upsert-own": { kind: "upsert", id: "U-000001" },
  "upsert-other-row": { kind: "upsert", id: "U-000002" },
  "query-mixed": { kind: "query", queryId: "Q-0001", hash: HASH.slice(0, 16) },
  "query-wrong-hash": { kind: "query", queryId: "Q-0001", hash: HASH2.slice(0, 16) },
  "query-stale": { kind: "query", queryId: "Q-0002", hash: HASH2.slice(0, 16) },
  "view-own": { kind: "view", view: "v_price", hash: HASH.slice(0, 16) },
  "view-foreign": { kind: "view", view: "v_other", hash: HASH2.slice(0, 16) },
}

type Seam = "real" | "open-throws" | "close-throws" | `read-throws:${string}`
const SEAMS: Seam[] = ["real", "open-throws", "close-throws", "read-throws:application_id", "read-throws:sqlite_master", "read-throws:meta_import", "read-throws:meta_upsert", "read-throws:meta_check_run"]

/** The default opener (read-only store driver) wrapped by a failure seam. */
function opener(seam: Seam): (file: string) => SqliteDb {
  return (file) => {
    if (seam === "open-throws") throw new Error("seam: open refused")
    const db = openSqlite(file, { readonly: true })
    if (seam === "real") return db
    const match = seam.startsWith("read-throws:") ? seam.slice("read-throws:".length) : null
    // A table name throws at its read, never at its existence check (which goes through sqlite_master).
    const guard = (sql: string) => {
      if (match === null || !sql.includes(match)) return
      if (match !== "sqlite_master" && sql.includes("sqlite_master")) return
      throw new Error(`seam: read refused at ${match}`)
    }
    return new Proxy(db, {
      get(target, prop, recv) {
        if (prop === "get" || prop === "all")
          return (sql: string, params?: unknown) => {
            guard(sql)
            return (target as unknown as Record<string, (s: string, p?: unknown) => unknown>)[prop as string]!.call(target, sql, params)
          }
        if (prop === "close" && seam === "close-throws")
          return () => {
            target.close()
            throw new Error("seam: close refused")
          }
        const v = Reflect.get(target, prop, recv)
        return typeof v === "function" ? v.bind(target) : v
      },
    }) as SqliteDb
  }
}

type LogLine = { level: string; source: string; err: string | null; context: Record<string, unknown> }

function capture(dir: string, seam: Seam) {
  const logs: LogLine[] = []
  const log = (level: string, source: string, err: unknown, context: Record<string, unknown>) => {
    const file = context.file
    const ctx: Record<string, unknown> = {}
    for (const k of Object.keys(context).sort()) ctx[k] = k === "file" ? (typeof file === "string" && file === path.join(dir, "docs", "00_register", "data", "project.sqlite") ? "<data-file>" : file) : context[k]
    logs.push({ level, source, err: err === null ? null : err instanceof Error ? `Error:${err.message.startsWith("seam:") ? err.message : "sqlite"}` : typeof err, context: ctx })
  }
  return { logs, opts: { log, openDb: opener(seam) } }
}

function runMatrix(): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [state, build] of Object.entries(STATES)) {
    const dir = build === "relative" ? "relative/project" : project(build)
    for (const seam of SEAMS) {
      const key = `${state}|${seam}`
      const cell: Record<string, unknown> = {}
      for (const [name, Cls] of [
        ["evidence", ProjectDataEvidence],
        ["collection", ProjectDataCollection],
        ["analysis", ProjectDataAnalysis],
      ] as const) {
        const { logs, opts } = capture(dir, seam)
        const r = new Cls(opts) as ProjectDataAnalysis
        const answers: Record<string, unknown> = { hasDatabase: r.hasDatabase(dir) }
        for (const [refName, ref] of Object.entries(REFS)) answers[`facts:${refName}`] = r.facts(dir, ref, M, "1")
        if (typeof r.rowInputs === "function") {
          answers["rowInputs:since-T0"] = r.rowInputs(dir, M, "1", T0)
          answers["rowInputs:since-0"] = r.rowInputs(dir, M, "1", 0)
          answers["rowInputs:since-NaN"] = r.rowInputs(dir, M, "1", Number.NaN)
          answers["rowInputs:other-row"] = r.rowInputs(dir, M, "2", T0)
          answers["rawTableRows:missing"] = r.rawTableRows(dir, "docs/none.md")
        }
        if (typeof r.rowCheckRuns === "function") {
          answers["rowCheckRuns:own"] = r.rowCheckRuns(dir, M, "1")
          answers["rowCheckRuns:other"] = r.rowCheckRuns(dir, OTHER, "1")
        }
        cell[name] = { answers, logs }
      }
      out[key] = cell
    }
  }
  return out
}

/** The fixture stores each distinct class result once: `cells[state|seam][class]` indexes `values`. */
type Fixture = { cells: Record<string, Record<string, number>>; values: unknown[] }

function pack(matrix: Record<string, Record<string, unknown>>): Fixture {
  const values: unknown[] = []
  const index = new Map<string, number>()
  const cells: Fixture["cells"] = {}
  for (const [key, cell] of Object.entries(matrix)) {
    cells[key] = {}
    for (const [cls, v] of Object.entries(cell)) {
      const text = JSON.stringify(v)
      if (!index.has(text)) index.set(text, values.push(v) - 1)
      cells[key]![cls] = index.get(text)!
    }
  }
  return { cells, values }
}

function unpack(f: Fixture): Record<string, Record<string, unknown>> {
  return Object.fromEntries(Object.entries(f.cells).map(([k, c]) => [k, Object.fromEntries(Object.entries(c).map(([cls, i]) => [cls, f.values[i]]))]))
}

describe("rel138 76.1 reader behaviour capture (T-1 reader matrix, T-3 logging)", () => {
  test("every answer and log line of the three reader classes matches the base capture", () => {
    const actual = JSON.parse(JSON.stringify(runMatrix())) as Record<string, Record<string, unknown>>
    if (process.env.CAPTURE_READER_FIXTURE === "1") {
      mkdirSync(path.dirname(FIXTURE), { recursive: true })
      const f = pack(actual)
      writeFileSync(FIXTURE, `{"cells":${JSON.stringify(f.cells)},\n"values":[\n${f.values.map((v) => JSON.stringify(v)).join(",\n")}\n]}\n`)
    }
    expect(existsSync(FIXTURE)).toBe(true)
    const expected = unpack(JSON.parse(readFileSync(FIXTURE, "utf8")) as Fixture)
    // Cell by cell and class by class, so a failure names where the output moved.
    expect(Object.keys(actual).sort()).toEqual(Object.keys(expected).sort())
    for (const k of Object.keys(expected))
      for (const cls of ["evidence", "collection", "analysis"]) expect({ cell: k, cls, value: actual[k]![cls] }).toEqual({ cell: k, cls, value: expected[k]![cls] })
  })

  test("the capture is not vacuous: it holds records, every failure word and all three log sources", () => {
    const text = readFileSync(FIXTURE, "utf8")
    for (const w of ['"why":"open"', '"why":"application_id"', '"why":"no-table"', '"why":"read"', '"state":"records"', '"state":"no-database"', '"state":"unavailable"'])
      expect(text).toContain(w)
    for (const s of ["ProjectDataEvidence.facts", "ProjectDataCollection.rowInputs", "ProjectDataAnalysis.rowCheckRuns"]) expect(text).toContain(`"source":"${s}"`)
    // rowInputs: a count that throws before a later table check logs "read", not "no-table" (spec R-3).
    const m = unpack(JSON.parse(text) as Fixture) as Record<string, { analysis: { logs: LogLine[] } }>
    const order = m["no-meta_upsert|read-throws:meta_import"]!.analysis.logs.filter((l) => l.source === "ProjectDataCollection.rowInputs")
    expect(order.length).toBeGreaterThan(0)
    expect(order.every((l) => l.context.why === "read")).toBe(true)
    // close errors are swallowed: the close-throws cell answers as the real cell and logs nothing more.
    expect(m["records|close-throws"]).toEqual(m["records|real"])
  })
})
