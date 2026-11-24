/**
 * Swarm 1.3.7 group G row G-3a: `studio_data_import` for CSV, Markdown tables and JSON (spec G 3.2 lines 124-137;
 * register rev 2 sections 2.1, 3.1 rows 4-6, 3.2, 4, 5 rows 19 and 21; delta collection rule 3.3 and 4.3).
 *
 * Verification (blueprint rev 3b): R-G3 and R-G4 negatives red then green; acceptance 3 (same file twice is a no-op,
 * a changed file adds an import and marks old rows obsolete, no row count ever decreases) with one `meta_import` row,
 * token `data:import:I-NNNNNN` and `data-log:` line per import; `DATA_SOURCE_UNKNOWN`.
 *
 * Runs under bun (`bun test`) and Node (`node --experimental-strip-types`). Fixtures live in the OS temp folder only.
 */
import { spawnSync } from "node:child_process"
import { closeSync, mkdirSync, mkdtempSync, openSync, ftruncateSync, realpathSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import type { MissionPathDeps } from "../../src/data-store/data-path.ts"
import { importData, importLogLine, planColumns, rawTableName, sourceSlug, type ImportDeps } from "../../src/data-store/import-core.ts"
import { lexicalImportPath } from "../../src/data-store/import-file.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import { IMPORT_CELL_MAX_BYTES, IMPORT_COLUMNS_MAX, IMPORT_FILE_MAX_BYTES, IMPORT_ROWS_MAX } from "../../src/data-store/constants.ts"
import type { DataImportInput } from "../../src/data-store/types.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect } = T

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `g3a-${isBun ? "bun" : "node"}-`)))
const M = "2026-11-24_g3a"
const ROW = "S1-3"
const AT = "2026-11-24T10:00:00.000Z"
let n = 0

interface Fx {
  root: string
  proj: string
  deps: MissionPathDeps
  host: DataStoreHost
  logs: { level: string; context: Record<string, unknown> }[]
  imp: (i: Partial<DataImportInput> & { path: string }, extra?: Partial<ImportDeps>) => ReturnType<typeof importData>
  q: <R = Record<string, unknown>>(sql: string, p?: (string | number)[]) => R[]
  write: (rel: string, body: string | Uint8Array) => string
}

/** A session root with a project folder, its migrated database and two registered sources. */
async function fixture(o: { db?: boolean } = {}): Promise<Fx> {
  const root = join(BASE, `s${++n}`)
  const proj = join(root, "proj")
  mkdirSync(proj, { recursive: true })
  const deps: MissionPathDeps = { projectDirOf: (m) => (m === M ? proj : undefined), fileRoot: root }
  const host = new DataStoreHost()
  if (o.db !== false) {
    host.openMission(M, deps, { create: true })
    // the runner opens its own transaction (what studio_data_open with create does, G-1c)
    host.readMission(M, deps, (db) => applySystemMigrations(db, { release: "1.3.7-test", now: () => 1_764_000_000_000 }))
    await host.writeMission(M, deps, (db) => {
      for (const [id, line, status] of [
        ["SRC-013", 3, "active"],
        ["SRC-021", 4, "active"],
        ["SRC-099", 5, "obsolete"],
      ] as const) {
        db.run(`INSERT INTO "meta_source" ("id", "path", "sha256", "register_line", "status", "mission", "mission_row", "created_at", "updated_at") VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`, [
          id,
          `sources/${id}.csv`,
          "b".repeat(64),
          line,
          status,
          M,
          AT,
          AT,
        ])
      }
    })
  }
  const logs: Fx["logs"] = []
  const imp: Fx["imp"] = (i, extra = {}) =>
    importData({ mission: M, row: ROW, source: "SRC-013", dataset: "vendor_list", ...i } as DataImportInput, {
      host,
      paths: deps,
      now: () => new Date(AT),
      log: (level, _s, _e, context) => logs.push({ level, context }),
      ...extra,
    })
  const q: Fx["q"] = (sql, p = []) => host.readMission(M, deps, (db) => db.all(sql, p)) as never
  const write = (rel: string, body: string | Uint8Array) => {
    const f = join(proj, rel)
    mkdirSync(join(f, ".."), { recursive: true })
    writeFileSync(f, body)
    return f
  }
  return { root, proj, deps, host, logs, imp, q, write }
}

async function codeOf(fn: () => unknown): Promise<string | undefined> {
  try {
    await fn()
  } catch (e) {
    return (e as { code?: string }).code
  }
  return undefined
}
async function errorOf(fn: () => unknown): Promise<{ code?: string; details?: Record<string, unknown>; message?: string }> {
  try {
    await fn()
  } catch (e) {
    return e as never
  }
  return {}
}

const count = (fx: Fx, table: string, where = "1") => fx.q<{ n: number }>(`SELECT count(*) AS n FROM "${table}" WHERE ${where}`)[0]!.n
const tableNames = (fx: Fx) => fx.q<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name GLOB 'src_*'`).map((r) => r.name)

const CSV1 = "Vendor Name,Price (Rp),City\nPT Alfa,1000,Jakarta\nPT Beta,2000,Bandung\n"
const CSV2 = "Vendor Name,Price (Rp),City\nPT Alfa,1100,Jakarta\nPT Beta,2000,Bandung\nPT Gamma,3000,Surabaya\n"

// ---------------------------------------------------------------------------------------------------------------
describe("G-3a R-G3 path traversal (negatives)", () => {
  test("R-G3 absolute path outside the session root -> PATH_OUTSIDE_ROOT", async () => {
    const fx = await fixture()
    const outside = join(BASE, `outside-${n}.csv`)
    writeFileSync(outside, CSV1)
    expect(await codeOf(() => fx.imp({ path: outside }))).toBe("PATH_OUTSIDE_ROOT")
    expect(tableNames(fx)).toEqual([])
    fx.host.closeAll()
  })

  test("R-G3 relative ../ escape from the project folder past the root -> PATH_OUTSIDE_ROOT", async () => {
    const fx = await fixture()
    writeFileSync(join(BASE, `esc-${n}.csv`), CSV1)
    expect(await codeOf(() => fx.imp({ path: `../../esc-${n}.csv` }))).toBe("PATH_OUTSIDE_ROOT")
    fx.host.closeAll()
  })

  test("R-G3 symbolic link inside the root pointing outside -> PATH_OUTSIDE_ROOT", async () => {
    const fx = await fixture()
    const target = join(BASE, `secret-${n}.csv`)
    writeFileSync(target, CSV1)
    symlinkSync(target, join(fx.proj, "link.csv"))
    expect(await codeOf(() => fx.imp({ path: "link.csv" }))).toBe("PATH_OUTSIDE_ROOT")
    expect(tableNames(fx)).toEqual([])
    fx.host.closeAll()
  })

  test("R-G3 symbolic link to a file inside the root is refused too (no links) -> PATH_OUTSIDE_ROOT reason link", async () => {
    const fx = await fixture()
    fx.write("real.csv", CSV1)
    symlinkSync(join(fx.proj, "real.csv"), join(fx.proj, "alias.csv"))
    const e = await errorOf(() => fx.imp({ path: "alias.csv" }))
    expect(e.code).toBe("PATH_OUTSIDE_ROOT")
    expect(e.details?.reason).toBe("link")
    fx.host.closeAll()
  })

  test("R-G3 a folder link on the way to an outside folder -> PATH_OUTSIDE_ROOT", async () => {
    const fx = await fixture()
    const dir = join(BASE, `outdir-${n}`)
    mkdirSync(dir)
    writeFileSync(join(dir, "x.csv"), CSV1)
    symlinkSync(dir, join(fx.proj, "data"))
    expect(await codeOf(() => fx.imp({ path: "data/x.csv" }))).toBe("PATH_OUTSIDE_ROOT")
    fx.host.closeAll()
  })

  test("R-G3 a dangling link -> PATH_OUTSIDE_ROOT reason link", async () => {
    const fx = await fixture()
    symlinkSync(join(BASE, "does-not-exist.csv"), join(fx.proj, "dangling.csv"))
    const e = await errorOf(() => fx.imp({ path: "dangling.csv" }))
    expect(e.code).toBe("PATH_OUTSIDE_ROOT")
    expect(e.details?.reason).toBe("link")
    fx.host.closeAll()
  })

  test("R-G3 NUL byte in the path -> PATH_OUTSIDE_ROOT reason lexical", async () => {
    const fx = await fixture()
    fx.write("a.csv", CSV1)
    const e = await errorOf(() => fx.imp({ path: "a.csv\u0000.md" }))
    expect(e.code).toBe("PATH_OUTSIDE_ROOT")
    expect(e.details?.reason).toBe("lexical")
    fx.host.closeAll()
  })

  test("R-G3 a folder given as the import path -> DATA_IMPORT_FORMAT reason not-a-file", async () => {
    const fx = await fixture()
    mkdirSync(join(fx.proj, "folder.csv"))
    const e = await errorOf(() => fx.imp({ path: "folder.csv" }))
    expect(e.code).toBe("DATA_IMPORT_FORMAT")
    expect(e.details?.reason).toBe("not-a-file")
    fx.host.closeAll()
  })

  test("R-G3 a FIFO is never opened for reading -> DATA_IMPORT_FORMAT reason not-a-file", async () => {
    const fx = await fixture()
    const fifo = join(fx.proj, "pipe.csv")
    const r = spawnSync("mkfifo", [fifo])
    if (r.status !== 0) return // no mkfifo on this platform
    const e = await errorOf(() => fx.imp({ path: "pipe.csv" }))
    expect(e.code).toBe("DATA_IMPORT_FORMAT")
    expect(e.details?.reason).toBe("not-a-file")
    fx.host.closeAll()
  })

  test("a missing file -> NOT_FOUND; nothing written", async () => {
    const fx = await fixture()
    expect(await codeOf(() => fx.imp({ path: "nope.csv" }))).toBe("NOT_FOUND")
    expect(count(fx, "meta_import")).toBe(0)
    fx.host.closeAll()
  })
})

// ---------------------------------------------------------------------------------------------------------------
describe("G-3a R-G4 hostile files (negatives)", () => {
  test("R-G4 file above 50 MiB is refused from its size before a byte is read -> DATA_IMPORT_TOO_LARGE", async () => {
    const fx = await fixture()
    const f = join(fx.proj, "huge.csv")
    const fd = openSync(f, "w")
    ftruncateSync(fd, IMPORT_FILE_MAX_BYTES + 1) // sparse
    closeSync(fd)
    const e = await errorOf(() => fx.imp({ path: "huge.csv" }))
    expect(e.code).toBe("DATA_IMPORT_TOO_LARGE")
    expect(e.details?.limit).toBe("file")
    fx.host.closeAll()
  })

  test("R-G4 more than 200 000 rows -> DATA_IMPORT_TOO_LARGE; nothing written", async () => {
    const fx = await fixture()
    fx.write("rows.csv", "id\n" + "1\n".repeat(IMPORT_ROWS_MAX + 1))
    const e = await errorOf(() => fx.imp({ path: "rows.csv" }))
    expect(e.code).toBe("DATA_IMPORT_TOO_LARGE")
    expect(e.details?.limit).toBe("rows")
    expect(tableNames(fx)).toEqual([])
    expect(count(fx, "meta_import")).toBe(0)
    fx.host.closeAll()
  }, 30_000)

  test("R-G4 exactly 200 000 rows is accepted", async () => {
    const fx = await fixture()
    fx.write("rows.csv", "id\n" + "1\n".repeat(IMPORT_ROWS_MAX))
    const r = await fx.imp({ path: "rows.csv" })
    expect(r.rows).toBe(IMPORT_ROWS_MAX)
    expect(count(fx, "src_src013_vendor_list")).toBe(IMPORT_ROWS_MAX)
    fx.host.closeAll()
  }, 60_000) // 200 000 inserts; under a loaded host this passed 5 s once

  test("R-G4 more than 200 columns (wide CSV) -> DATA_IMPORT_TOO_LARGE", async () => {
    const fx = await fixture()
    const header = Array.from({ length: IMPORT_COLUMNS_MAX + 1 }, (_, i) => `c${i}`).join(",")
    fx.write("wide.csv", `${header}\n${"x,".repeat(IMPORT_COLUMNS_MAX)}x\n`)
    const e = await errorOf(() => fx.imp({ path: "wide.csv" }))
    expect(e.code).toBe("DATA_IMPORT_TOO_LARGE")
    expect(e.details?.limit).toBe("columns")
    fx.host.closeAll()
  })

  test("R-G4 more than 200 columns in a Markdown table and in JSON keys -> DATA_IMPORT_TOO_LARGE", async () => {
    const fx = await fixture()
    const w = IMPORT_COLUMNS_MAX + 1
    fx.write("wide.md", `| ${Array.from({ length: w }, (_, i) => `c${i}`).join(" | ")} |\n|${" --- |".repeat(w)}\n| ${Array(w).fill("x").join(" | ")} |\n`)
    expect(await codeOf(() => fx.imp({ path: "wide.md" }))).toBe("DATA_IMPORT_TOO_LARGE")
    const obj = Object.fromEntries(Array.from({ length: w }, (_, i) => [`k${i}`, i]))
    fx.write("wide.json", JSON.stringify([obj]))
    expect(await codeOf(() => fx.imp({ path: "wide.json", dataset: "vendor_json" }))).toBe("DATA_IMPORT_TOO_LARGE")
    fx.host.closeAll()
  })

  test("R-G4 a cell above 32 KiB (CSV, Markdown, JSON) -> DATA_IMPORT_TOO_LARGE limit cell", async () => {
    const fx = await fixture()
    const big = "é".repeat(IMPORT_CELL_MAX_BYTES / 2 + 1) // 2 bytes each in UTF-8
    fx.write("cell.csv", `a,b\n1,"${big}"\n`)
    const e = await errorOf(() => fx.imp({ path: "cell.csv" }))
    expect(e.code).toBe("DATA_IMPORT_TOO_LARGE")
    expect(e.details?.limit).toBe("cell")
    fx.write("cell.md", `| a | b |\n|---|---|\n| 1 | ${big} |\n`)
    expect(await codeOf(() => fx.imp({ path: "cell.md" }))).toBe("DATA_IMPORT_TOO_LARGE")
    fx.write("cell.json", JSON.stringify([{ a: 1, b: { deep: [big] } }]))
    expect(await codeOf(() => fx.imp({ path: "cell.json" }))).toBe("DATA_IMPORT_TOO_LARGE")
    fx.write("label.csv", `${"h".repeat(IMPORT_CELL_MAX_BYTES + 1)}\n1\n`)
    expect(await codeOf(() => fx.imp({ path: "label.csv" }))).toBe("DATA_IMPORT_TOO_LARGE")
    fx.host.closeAll()
  })

  test("R-G4 deeply nested JSON (1 000 000 levels) is refused, the process survives -> DATA_IMPORT_FORMAT", async () => {
    const fx = await fixture()
    const depth = 1_000_000
    fx.write("deep.json", "[".repeat(depth) + "]".repeat(depth))
    expect(await codeOf(() => fx.imp({ path: "deep.json" }))).toBe("DATA_IMPORT_FORMAT")
    fx.write("deep2.json", `[{"a": ${"[".repeat(depth)}${"]".repeat(depth)}}]`)
    expect(await codeOf(() => fx.imp({ path: "deep2.json", dataset: "deep_json" }))).toBe("DATA_IMPORT_FORMAT")
    fx.host.closeAll()
  })

  test("R-G4 binary bytes, invalid UTF-8 and an unclosed quote -> DATA_IMPORT_FORMAT", async () => {
    const fx = await fixture()
    fx.write("bin.csv", new Uint8Array([0x61, 0x2c, 0x62, 0x0a, 0x00, 0x01, 0x02, 0x0a]))
    expect((await errorOf(() => fx.imp({ path: "bin.csv" }))).details?.reason).toBe("binary")
    fx.write("latin.csv", new Uint8Array([0x61, 0x0a, 0x63, 0x61, 0x66, 0xe9, 0x0a]))
    expect((await errorOf(() => fx.imp({ path: "latin.csv" }))).details?.reason).toBe("encoding")
    fx.write("quote.csv", 'a,b\n1,"never closed\n2,3\n')
    expect((await errorOf(() => fx.imp({ path: "quote.csv" }))).details?.reason).toBe("csv-quote")
    expect(tableNames(fx)).toEqual([])
    fx.host.closeAll()
  })

  test("R-G4 a row wider than its header is refused, never shifted -> DATA_IMPORT_FORMAT row-too-wide", async () => {
    const fx = await fixture()
    fx.write("ragged.csv", "a,b\n1,2,3\n")
    expect((await errorOf(() => fx.imp({ path: "ragged.csv" }))).details?.reason).toBe("row-too-wide")
    fx.write("trailing.csv", "a,b\n1,2,\n")
    expect((await fx.imp({ path: "trailing.csv" })).rows).toBe(1)
    fx.host.closeAll()
  })

  test("R-G1 hostile header text is only slugged; JSON __proto__ stays data", async () => {
    const fx = await fixture()
    fx.write("evil.csv", `"x"" ); DROP TABLE meta_source; --",rowid,status\n1,2,3\n`)
    const r = await fx.imp({ path: "evil.csv" })
    expect(r.columns.map((c) => c.name)).toEqual(["x_drop_table_meta_source", "rowid_2", "status_2"])
    expect(count(fx, "meta_source")).toBe(3)
    fx.write("proto.json", '[{"__proto__": {"polluted": "yes"}, "constructor": "c"}]')
    const j = await fx.imp({ path: "proto.json", dataset: "proto_json" })
    expect(j.columns.map((c) => c.sourceLabel)).toEqual(["__proto__.polluted", "constructor"])
    expect(({} as Record<string, unknown>).polluted).toBe(undefined)
    fx.host.closeAll()
  })
})

// ---------------------------------------------------------------------------------------------------------------
describe("G-3a acceptance 3 and evidence", () => {
  test("first import: src_ table, meta_dataset, meta_column labels, one meta_import row, token and data-log line", async () => {
    const fx = await fixture()
    fx.write("in/vendors.csv", CSV1)
    const r = await fx.imp({ path: "in/vendors.csv" })
    expect(r.table).toBe("src_src013_vendor_list")
    expect(r.importId).toBe("I-000001")
    expect(r.evidence).toBe("data:import:I-000001")
    expect(r.dataLog).toBe(`data-log: import data:import:I-000001 src_src013_vendor_list | 2 rows, 3 columns | sources SRC-013 | ${M}/${ROW}`)
    expect(r.unchanged).toBe(false)
    expect(r.columns).toEqual([
      { name: "vendor_name", sourceLabel: "Vendor Name" },
      { name: "price_rp", sourceLabel: "Price (Rp)" },
      { name: "city", sourceLabel: "City" },
    ])
    expect(r.sentence).toContain("SRC-013")
    const imps = fx.q(`SELECT * FROM meta_import`)
    expect(imps.length).toBe(1)
    // sheet / json_pointer: C113 (G-5b) records where an import's rows sit; NULL for CSV.
    // header_row / table_index: C116 (G-FIX1) adds them to the reuse key; CSV records its header row, no table index.
    expect(imps[0]).toEqual({ id: "I-000001", source: "SRC-013", dataset: "vendor_list", file_sha256: imps[0]!.file_sha256, rows: 2, sheet: null, json_pointer: null, header_row: 1, table_index: null, mission: M, mission_row: ROW, created_at: AT })
    expect(fx.q(`SELECT name, source, table_name, format, path, status FROM meta_dataset`)).toEqual([
      { name: "vendor_list", source: "SRC-013", table_name: "src_src013_vendor_list", format: "csv", path: "in/vendors.csv", status: "active" },
    ])
    expect(fx.q(`SELECT column_name, source_label, position FROM meta_column ORDER BY position`)).toEqual([
      { column_name: "vendor_name", source_label: "Vendor Name", position: 1 },
      { column_name: "price_rp", source_label: "Price (Rp)", position: 2 },
      { column_name: "city", source_label: "City", position: 3 },
    ])
    expect(fx.q(`SELECT source_row, import_id, status, vendor_name, price_rp, city FROM src_src013_vendor_list ORDER BY source_row`)).toEqual([
      { source_row: 2, import_id: "I-000001", status: "active", vendor_name: "PT Alfa", price_rp: "1000", city: "Jakarta" },
      { source_row: 3, import_id: "I-000001", status: "active", vendor_name: "PT Beta", price_rp: "2000", city: "Bandung" },
    ])
    fx.host.closeAll()
  })

  test("acceptance 3: same file twice is a no-op; a changed file adds an import and marks old rows obsolete; no count decreases", async () => {
    const fx = await fixture()
    fx.write("v.csv", CSV1)
    const a = await fx.imp({ path: "v.csv" })
    const before = count(fx, "src_src013_vendor_list")
    const again = await fx.imp({ path: "v.csv" })
    expect(again.unchanged).toBe(true)
    // G-3b (C104 supersedes 3a-13): an unchanged re-import writes no data rows but records its own meta_import row
    // (0 rows, this mission and row) and returns its own token; the reply names the import holding the rows.
    expect(again.importId).toBe("I-000002")
    expect(again.evidence).toBe("data:import:I-000002")
    expect(again.dataLog).toContain(`reuses ${a.importId}, unchanged, 2 rows`)
    expect(count(fx, "meta_import")).toBe(2)
    expect(count(fx, "src_src013_vendor_list")).toBe(before)

    fx.write("v.csv", CSV2)
    const b = await fx.imp({ path: "v.csv" })
    expect(b.importId).toBe("I-000003")
    expect(b.obsoleted).toBe(2)
    expect(count(fx, "meta_import")).toBe(3)
    expect(count(fx, "src_src013_vendor_list")).toBe(5)
    expect(count(fx, "src_src013_vendor_list", `status = 'obsolete' AND import_id = 'I-000001'`)).toBe(2)
    expect(count(fx, "src_src013_vendor_list", `status = 'active' AND import_id = 'I-000003'`)).toBe(3)
    expect(count(fx, "src_src013_vendor_list")).toBeGreaterThanOrEqual(before)

    // back to the first bytes: not the newest import, so it is a new import again (rows only ever added)
    fx.write("v.csv", CSV1)
    const c = await fx.imp({ path: "v.csv" })
    expect(c.importId).toBe("I-000004")
    expect(count(fx, "src_src013_vendor_list")).toBe(7)
    fx.host.closeAll()
  })

  test("R-G8: DELETE on a src_ table is refused by its trigger", async () => {
    const fx = await fixture()
    fx.write("v.csv", CSV1)
    await fx.imp({ path: "v.csv" })
    const code = await codeOf(() => fx.host.writeMission(M, fx.deps, (db) => db.run(`DELETE FROM "src_src013_vendor_list"`)))
    expect(code).not.toBe(undefined)
    expect(count(fx, "src_src013_vendor_list")).toBe(2)
    fx.host.closeAll()
  })

  test("a re-import with a new header widens the table; old columns stay; repeated labels keep their columns", async () => {
    const fx = await fixture()
    fx.write("v.csv", "Name,Name,City\na,b,c\n")
    const a = await fx.imp({ path: "v.csv" })
    expect(a.columns.map((c) => c.name)).toEqual(["name", "name_2", "city"])
    fx.write("v.csv", "City,Name,Phone,Name\nc2,a2,p2,b2\n")
    const b = await fx.imp({ path: "v.csv" })
    expect(b.columns.map((c) => c.name)).toEqual(["city", "name", "phone", "name_2"])
    expect(fx.q(`SELECT name, name_2, city, phone FROM src_src013_vendor_list WHERE import_id = 'I-000002'`)).toEqual([{ name: "a2", name_2: "b2", city: "c2", phone: "p2" }])
    expect(fx.q(`SELECT column_name, position FROM meta_column ORDER BY position`).map((r) => r.column_name)).toEqual(["name", "name_2", "city", "phone"])
    fx.host.closeAll()
  })

  test("DATA_SOURCE_UNKNOWN: unknown id, obsolete source, bad id pattern; nothing written", async () => {
    const fx = await fixture()
    fx.write("v.csv", CSV1)
    const e = await errorOf(() => fx.imp({ path: "v.csv", source: "SRC-404" }))
    expect(e.code).toBe("DATA_SOURCE_UNKNOWN")
    expect(e.message).toContain("sources.md")
    expect((await errorOf(() => fx.imp({ path: "v.csv", source: "SRC-099" }))).details?.reason).toBe("obsolete")
    expect((await errorOf(() => fx.imp({ path: "v.csv", source: "x'; DROP" }))).details?.reason).toBe("pattern")
    expect(tableNames(fx)).toEqual([])
    expect(count(fx, "meta_import")).toBe(0)
    expect(fx.logs.filter((l) => l.level === "warn").every((l) => l.context.code === "DATA_SOURCE_UNKNOWN")).toBe(true)
    fx.host.closeAll()
  })

  test("dataset name rule and owner: DATA_NAME_INVALID, DATA_NAME_ABBREVIATION, DATA_NAME_TAKEN", async () => {
    const fx = await fixture()
    fx.write("v.csv", CSV1)
    expect(await codeOf(() => fx.imp({ path: "v.csv", dataset: "Vendor-List" }))).toBe("DATA_NAME_INVALID")
    expect(await codeOf(() => fx.imp({ path: "v.csv", dataset: "select" }))).toBe("DATA_NAME_INVALID")
    expect(await codeOf(() => fx.imp({ path: "v.csv", dataset: "vndr_list" }))).toBe("DATA_NAME_ABBREVIATION")
    await fx.imp({ path: "v.csv" })
    expect(await codeOf(() => fx.imp({ path: "v.csv", source: "SRC-021" }))).toBe("DATA_NAME_TAKEN")
    expect((await fx.imp({ path: "v.csv", source: "SRC-021", dataset: "vendor_catalog" })).table).toBe("src_src021_vendor_catalog")
    fx.host.closeAll()
  })

  test("DATA_DB_MISSING without a project database; MISSION_NOT_FOUND for an unknown mission", async () => {
    const fx = await fixture({ db: false })
    fx.write("v.csv", CSV1)
    expect(await codeOf(() => fx.imp({ path: "v.csv" }))).toBe("DATA_DB_MISSING")
    expect(await codeOf(() => fx.imp({ path: "v.csv", mission: "nope" }))).toBe("MISSION_NOT_FOUND")
    fx.host.closeAll()
  })

  test("R-G11: log lines and the data-log line carry ids and counts, never cell values or header text", async () => {
    const fx = await fixture()
    fx.write("v.csv", "Secret Header\nTOP-SECRET-VALUE\n")
    const r = await fx.imp({ path: "v.csv" })
    expect(r.dataLog).not.toContain("TOP-SECRET-VALUE")
    expect(r.dataLog).not.toContain("Secret Header")
    const logged = JSON.stringify(fx.logs)
    expect(logged).not.toContain("TOP-SECRET-VALUE")
    expect(logged).not.toContain("Secret Header")
    expect(fx.logs.some((l) => l.context.importId === "I-000001" && l.context.rows === 1)).toBe(true)
    fx.host.closeAll()
  })
})

// ---------------------------------------------------------------------------------------------------------------
describe("G-3a readers", () => {
  test("CSV: BOM stripped, semicolon sniffed, CRLF, quoted delimiter, line break and doubled quote; source_row = start line", async () => {
    const fx = await fixture()
    fx.write("semi.csv", '﻿Name;Note\r\n"A;1";"two\r\nlines"\r\n"B";"say ""hi"""\r\n')
    const r = await fx.imp({ path: "semi.csv" })
    expect(r.columns.map((c) => c.sourceLabel)).toEqual(["Name", "Note"])
    expect(fx.q(`SELECT source_row, name, note FROM src_src013_vendor_list ORDER BY source_row`)).toEqual([
      { source_row: 2, name: "A;1", note: "two\r\nlines" },
      { source_row: 4, name: "B", note: 'say "hi"' },
    ])
    fx.host.closeAll()
  })

  test("CSV: tab delimiter, blank lines skipped, short rows padded with NULL, headerRow 2, windows-1252", async () => {
    const fx = await fixture()
    fx.write("t.tsv", "Daftar vendor 2026\nA\tB\n\n1\n")
    const r = await fx.imp({ path: "t.tsv", headerRow: 2 })
    expect(r.columns.map((c) => c.name)).toEqual(["a", "b"])
    expect(fx.q(`SELECT source_row, a, b FROM src_src013_vendor_list`)).toEqual([{ source_row: 4, a: "1", b: null }])
    fx.write("w.csv", new Uint8Array([0x4e, 0x61, 0x6d, 0x61, 0x0a, 0x63, 0x61, 0x66, 0xe9, 0x0a]))
    await fx.imp({ path: "w.csv", dataset: "latin_list", encoding: "windows-1252" })
    expect(fx.q(`SELECT nama FROM src_src013_latin_list`)).toEqual([{ nama: "café" }])
    fx.host.closeAll()
  })

  test("Markdown: tableIndex picks the n-th table, fenced tables are not counted, escaped pipes kept, missing table refused", async () => {
    const fx = await fixture()
    const md = [
      "# Catatan",
      "```",
      "| fake | table |",
      "|---|---|",
      "```",
      "| Kota | Jumlah |",
      "|:---|---:|",
      "| Jakarta | 3 |",
      "",
      "Teks.",
      "",
      "Vendor | Produk",
      "--- | ---",
      "PT A | kamera \\| NVR",
      "PT B |",
    ].join("\n")
    fx.write("n.md", md)
    const r = await fx.imp({ path: "n.md", tableIndex: 2 })
    expect(r.columns.map((c) => c.name)).toEqual(["vendor", "produk"])
    expect(fx.q(`SELECT source_row, vendor, produk FROM src_src013_vendor_list ORDER BY source_row`)).toEqual([
      { source_row: 14, vendor: "PT A", produk: "kamera | NVR" },
      { source_row: 15, vendor: "PT B", produk: null }, // "PT B |": the outer pipe closes the row, the cell is missing
    ])
    const e = await errorOf(() => fx.imp({ path: "n.md", tableIndex: 3, dataset: "other_list" }))
    expect(e.code).toBe("DATA_IMPORT_FORMAT")
    expect(e.details?.reason).toBe("table-not-found")
    expect(e.details?.tables).toBe(2)
    expect((await errorOf(() => fx.imp({ path: "n.md", headerRow: 2, dataset: "other_list" }))).details?.reason).toBe("header-row")
    fx.host.closeAll()
  })

  // G-FIX1 (C115, 5b-I1): the unchanged check keys on sha256 AND the JSON pointer; another array of the same file is new data.
  test("JSON: same bytes, another jsonPointer is a real import; the same pointer again is unchanged", async () => {
    const fx = await fixture()
    fx.write("two.json", JSON.stringify({ goods: [{ name: "Kamera" }, { name: "NVR" }], services: [{ name: "Instalasi" }, { name: "Pelatihan" }, { name: "Garansi" }] }))
    const a = await fx.imp({ path: "two.json", jsonPointer: "/goods" })
    expect([a.unchanged, a.importId, a.rows]).toEqual([false, "I-000001", 2])
    const b = await fx.imp({ path: "two.json", jsonPointer: "/services" })
    expect([b.unchanged, b.importId, b.rows, b.obsoleted]).toEqual([false, "I-000002", 3, 2])
    expect(fx.q(`SELECT name FROM src_src013_vendor_list WHERE status = 'active' ORDER BY source_row`)).toEqual([{ name: "Instalasi" }, { name: "Pelatihan" }, { name: "Garansi" }])
    const c = await fx.imp({ path: "two.json", jsonPointer: "/services" })
    expect([c.unchanged, c.importId, c.rows]).toEqual([true, "I-000003", 3])
    expect(c.dataLog).toContain("reuses I-000002, unchanged, 3 rows")
    expect(fx.q(`SELECT id, rows, json_pointer FROM meta_import ORDER BY id`)).toEqual([
      { id: "I-000001", rows: 2, json_pointer: "/goods" },
      { id: "I-000002", rows: 3, json_pointer: "/services" },
      { id: "I-000003", rows: 0, json_pointer: "/services" },
    ])
    fx.host.closeAll()
  })

  // G-FIX1 (C116, FIX1-I1): the unchanged check also keys on the header row (CSV / XLSX) and the Markdown table index.
  test("CSV: same bytes, another headerRow is a real import; the same headerRow again is unchanged", async () => {
    const fx = await fixture()
    fx.write("hdr.csv", "Daftar,vendor\nname,city\nPT A,Jakarta\nPT B,Bandung\n")
    const a = await fx.imp({ path: "hdr.csv" })
    expect([a.unchanged, a.importId, a.rows]).toEqual([false, "I-000001", 3])
    const b = await fx.imp({ path: "hdr.csv", headerRow: 2 })
    expect([b.unchanged, b.importId, b.rows, b.obsoleted]).toEqual([false, "I-000002", 2, 3])
    const c = await fx.imp({ path: "hdr.csv", headerRow: 2 })
    expect([c.unchanged, c.importId, c.rows]).toEqual([true, "I-000003", 2])
    expect(c.dataLog).toContain("reuses I-000002, unchanged, 2 rows")
    expect(fx.q(`SELECT id, rows, header_row, table_index FROM meta_import ORDER BY id`)).toEqual([
      { id: "I-000001", rows: 3, header_row: 1, table_index: null },
      { id: "I-000002", rows: 2, header_row: 2, table_index: null },
      { id: "I-000003", rows: 0, header_row: 2, table_index: null },
    ])
    fx.host.closeAll()
  })

  test("Markdown: same bytes, another tableIndex is a real import; the same tableIndex again is unchanged", async () => {
    const fx = await fixture()
    fx.write("two.md", "# Barang\n\n| name |\n|---|\n| Kamera |\n| NVR |\n\n# Jasa\n\n| name |\n|---|\n| Instalasi |\n| Pelatihan |\n| Garansi |\n")
    const a = await fx.imp({ path: "two.md" })
    expect([a.unchanged, a.importId, a.rows]).toEqual([false, "I-000001", 2])
    const b = await fx.imp({ path: "two.md", tableIndex: 2 })
    expect([b.unchanged, b.importId, b.rows, b.obsoleted]).toEqual([false, "I-000002", 3, 2])
    const c = await fx.imp({ path: "two.md", tableIndex: 2 })
    expect([c.unchanged, c.importId, c.rows]).toEqual([true, "I-000003", 3])
    const d = await fx.imp({ path: "two.md", tableIndex: 1 })
    expect([d.unchanged, d.importId, d.rows]).toEqual([false, "I-000004", 2])
    expect(fx.q(`SELECT id, header_row, table_index FROM meta_import ORDER BY id`)).toEqual([
      { id: "I-000001", header_row: null, table_index: 1 },
      { id: "I-000002", header_row: null, table_index: 2 },
      { id: "I-000003", header_row: null, table_index: 2 },
      { id: "I-000004", header_row: null, table_index: 1 },
    ])
    fx.host.closeAll()
  })

  test("JSON: jsonPointer, one level flattened, deeper as JSON text, null and missing keys NULL, numbers as written", async () => {
    const fx = await fixture()
    const doc = {
      data: {
        items: [
          { name: "PT A", price: 1500.5, ok: true, address: { city: "Jakarta", geo: { lat: -6.2 } }, tags: ["cctv", "nvr"] },
          { name: "PT B", price: null, extra: "x" },
        ],
      },
    }
    fx.write("v.json", JSON.stringify(doc))
    const r = await fx.imp({ path: "v.json", jsonPointer: "/data/items" })
    expect(r.columns.map((c) => c.sourceLabel)).toEqual(["name", "price", "ok", "address.city", "address.geo", "tags", "extra"])
    expect(r.columns.map((c) => c.name)).toEqual(["name", "price", "ok", "address_city", "address_geo", "tags", "extra"])
    expect(fx.q(`SELECT source_row, name, price, ok, address_city, address_geo, tags, extra FROM src_src013_vendor_list ORDER BY source_row`)).toEqual([
      { source_row: 1, name: "PT A", price: "1500.5", ok: "true", address_city: "Jakarta", address_geo: '{"lat":-6.2}', tags: '["cctv","nvr"]', extra: null },
      { source_row: 2, name: "PT B", price: null, ok: null, address_city: null, address_geo: null, tags: null, extra: "x" },
    ])
    expect((await errorOf(() => fx.imp({ path: "v.json", jsonPointer: "/data/nope", dataset: "x_list" }))).details?.reason).toBe("json-pointer")
    expect((await errorOf(() => fx.imp({ path: "v.json", dataset: "x_list" }))).details?.reason).toBe("json-shape")
    fx.write("bad.json", "[1, 2]")
    expect((await errorOf(() => fx.imp({ path: "bad.json", dataset: "x_list" }))).details?.reason).toBe("json-shape")
    fx.write("syntax.json", "[{")
    expect((await errorOf(() => fx.imp({ path: "syntax.json", dataset: "x_list" }))).details?.reason).toBe("json-parse")
    fx.host.closeAll()
  })

  test("format: from the extension, unknown extension refused, a broken XLSX refused", async () => {
    const fx = await fixture()
    fx.write("v.dat", CSV1)
    expect((await errorOf(() => fx.imp({ path: "v.dat" }))).details?.reason).toBe("format-unknown")
    expect((await fx.imp({ path: "v.dat", format: "csv" })).rows).toBe(2)
    fx.write("v.xlsx", "PK")
    const e = await errorOf(() => fx.imp({ path: "v.xlsx", dataset: "sheet_list" }))
    expect(e.code).toBe("DATA_IMPORT_FORMAT")
    // G-3b: the XLSX reader exists now (was "xlsx-pending"); two bytes are no ZIP archive
    expect(e.details?.reason).toBe("not-xlsx")
    fx.write("empty.csv", "\n\n")
    expect((await errorOf(() => fx.imp({ path: "empty.csv", dataset: "empty_list" }))).details?.reason).toBe("no-header")
    fx.host.closeAll()
  })
})

describe("G-3a helpers", () => {
  test("source slug, table name, data-log line format", () => {
    expect(sourceSlug("SRC-013")).toBe("src013")
    expect(rawTableName("SRC-013", "vendor_list")).toBe("src_src013_vendor_list")
    expect(importLogLine({ importId: "I-000012", table: "src_src013_vendor_list", rows: 1420, columns: 9, source: "SRC-013", mission: "2026-11-24_x", row: "S1-3" })).toBe(
      "data-log: import data:import:I-000012 src_src013_vendor_list | 1 420 rows, 9 columns | sources SRC-013 | 2026-11-24_x/S1-3",
    )
  })

  test("lexicalImportPath refuses exactly what the vendored checkPathLexical refuses (parity under bun)", async () => {
    const cases = ["/a/b.csv", "/a/b.csv\u0000", "//host/share/x.csv", "\\\\?\\C:\\x.csv", "relative.csv", "/a/x.csv:stream", "/a/con.csv", "/a/name. /x.csv", "/a/b./x.csv", "/a/../b.csv"]
    const mine = cases.map((c) => {
      try {
        lexicalImportPath(c)
        return "ok"
      } catch {
        return "refused"
      }
    })
    expect(mine).toEqual(["ok", "refused", "refused", "refused", "refused", "refused", "refused", "refused", "refused", "ok"])
    if (!isBun) return // the vendored module uses parameter properties, which Node's strip-only mode refuses
    const { checkPathLexical } = await import("../../vendor/scripts/studio/mcp/safety.ts")
    const theirs = cases.map((c) => {
      try {
        checkPathLexical(c)
        return "ok"
      } catch {
        return "refused"
      }
    })
    expect(mine).toEqual(theirs)
  })

  test("planColumns reuses labelled columns and slugs new ones around existing names", () => {
    const p = planColumns(["Price", "price", "New"], [{ column_name: "price", source_label: "Price", position: 1 }])
    expect(p.names).toEqual(["price", "price_2", "new"])
    expect(p.added).toEqual([
      { name: "price_2", label: "price" },
      { name: "new", label: "New" },
    ])
  })
})
