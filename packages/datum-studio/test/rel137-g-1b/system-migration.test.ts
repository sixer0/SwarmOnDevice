/**
 * Swarm 1.3.7 group G row G-1b: system migration D0001_data_init (spec G 2.3, 3.4, 4.1; register rev 2 sections 3.1
 * and 4; delta abbreviation 4; delta collection rule 3.3 and 8; security R-G8).
 *
 * Runs under bun (`bun test`, bun:sqlite) and under Node (`node --experimental-strip-types`, node:sqlite through the
 * `#sqlite` seam and the store's test harness). Every database is opened by G-1a's `openDataFile` in the OS temp
 * folder, so the migration runs under the real pragmas (WAL, foreign keys ON, trusted_schema OFF, defensive).
 */
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import { applyMigrations, MIGRATIONS, type Migration } from "../../src/store/migrations/index.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { resolveDataPath } from "../../src/data-store/data-path.ts"
import { D0001_DOWN_SQL, D0001_ID, DATA_FIXED_TABLES } from "../../src/data-store/d0001-data-init.ts"
import { noDeleteTriggerName } from "../../src/data-store/schema-contract.ts"
import { applySystemMigrations, DATA_SYSTEM_MIGRATIONS, DATA_SYSTEM_SCHEMA_VERSION, revertSystemMigration, systemSchemaState } from "../../src/data-store/system-migrations.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect } = T

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `g1b-${isBun ? "bun" : "node"}-`)))
let n = 0
const OPTS = { release: "1.3.7-test", now: () => 1_764_000_000_000 }
const AT = "2026-11-24T10:00:00.000Z"
const SHA = "a".repeat(64)
const WHO = { mission: "2026-11-24_m", mission_row: "S1" }

/** A fresh data file opened by G-1a (create), not yet migrated. */
function freshDb(): SqliteDb {
  const root = join(BASE, `s${++n}`)
  const project = join(root, "proj")
  mkdirSync(project, { recursive: true })
  const r = openDataFile(resolveDataPath(project, root), { create: true })
  if ("missing" in r) throw new Error("expected a file")
  return r.db
}
function migratedDb(): SqliteDb {
  const db = freshDb()
  applySystemMigrations(db, OPTS)
  return db
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    return (e as { code?: string }).code
  }
  return undefined
}
function errorOf(fn: () => unknown): { code?: string; message: string; details?: Record<string, unknown> } | undefined {
  try {
    fn()
  } catch (e) {
    return e as { code?: string; message: string; details?: Record<string, unknown> }
  }
  return undefined
}

function objects(db: SqliteDb, type: string): string[] {
  return db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = ? AND name NOT LIKE 'sqlite_%' ORDER BY name", [type]).map((r) => r.name)
}
function columns(db: SqliteDb, table: string): string[] {
  return db.all<{ name: string }>(`SELECT name FROM pragma_table_info('${table}') ORDER BY cid`).map((r) => r.name)
}
function userVersion(db: SqliteDb): number {
  return Number(db.get<{ user_version: number }>("PRAGMA user_version")?.user_version)
}
function rowCount(db: SqliteDb, table: string): number {
  return Number(db.get<{ n: number }>(`SELECT count(*) AS n FROM "${table}"`)?.n)
}

function insert(db: SqliteDb, table: string, row: Record<string, string | number | null>): void {
  const keys = Object.keys(row)
  db.run(`INSERT INTO "${table}" (${keys.map((k) => `"${k}"`).join(", ")}) VALUES (${keys.map(() => "?").join(", ")})`, Object.values(row))
}

/** One valid row in every fixed table, parents first. */
function seedAll(db: SqliteDb): void {
  const changed = { ...WHO, created_at: AT, updated_at: AT }
  insert(db, "meta_source", { id: "SRC-013", path: "docs/00_register/digests/src-013.md", sha256: SHA, register_line: 7, mission: WHO.mission, mission_row: null, created_at: AT, updated_at: AT })
  insert(db, "meta_file", { path: "docs/input/vendors.csv", sha256: SHA, bytes: 120, mission: WHO.mission, mission_row: null, created_at: AT, updated_at: AT })
  insert(db, "meta_dataset", { name: "vendor_list", source: "SRC-013", table_name: "src_src013_vendor_list", format: "csv", path: "docs/input/vendors.csv", ...changed })
  insert(db, "meta_column", { dataset: "vendor_list", column_name: "nama_vendor", source_label: "Nama Vendor", position: 1, ...WHO, created_at: AT })
  insert(db, "meta_import", { id: "I-000001", source: "SRC-013", dataset: "vendor_list", file_sha256: SHA, rows: 42, ...WHO, created_at: AT })
  insert(db, "meta_concept", { id: "vendor.name", entity: "vendor", attribute: "name", term: "nama vendor", type: "text", description: "Nama dagang vendor sebagaimana tertulis di sumber.", ...changed })
  insert(db, "meta_concept", { id: "vendor.legal_name", entity: "vendor", attribute: "legal_name", term: "nama badan hukum", type: "text", description: "Nama badan hukum vendor sesuai akta pendirian.", ...changed })
  insert(db, "meta_synonym", { concept_id: "vendor.name", synonym: "nama perusahaan", ...WHO, created_at: AT })
  insert(db, "meta_mapping", { dataset: "vendor_list", column_name: "nama_vendor", concept_id: "vendor.name", transform: null, ...changed })
  insert(db, "meta_concept_distinction", { concept_id: "vendor.legal_name", distinct_from: "vendor.name", reason: "Nama badan hukum berbeda dari nama dagang.", ...WHO, created_at: AT })
  insert(db, "meta_abbreviation", { abbreviation: "pids", expansion: "perimeter intrusion detection system", description: "Sistem deteksi intrusi perimeter.", decision_id: "C12", decision_by: "controller", decision_autonomous: 1, ...WHO, created_at: AT })
  insert(db, "meta_migration", { id: "P0001_vendor", seq: 1, name: "vendor", description: "Membuat tabel entitas vendor dari daftar sumber.", up_sql: "CREATE TABLE x (a)", down_sql: "DROP TABLE x", down_loss_sql: null, sha256: SHA, ...changed })
  insert(db, "meta_table", { name: "ent_vendor", kind: "entity", description: "Vendor yang tercatat dari semua sumber proyek.", migration_id: "P0001_vendor", ...changed })
  insert(db, "meta_upsert", { id: "U-000001", entity: "vendor", inserted: 3, updated: 0, skipped: 1, conflicts_opened: 1, ...WHO, created_at: AT })
  insert(db, "attr_value", { id: "av-1", entity: "vendor", entity_id: "vendor:hikvision-cn", concept_id: "vendor.name", value_text: "Hikvision", value_num: null, unit: null, source_ref: "SRC-013#line=4", ...changed })
  insert(db, "attr_value", { id: "av-2", entity: "vendor", entity_id: "vendor:hikvision-cn", concept_id: "vendor.name", value_text: "HIKVISION", value_num: null, unit: null, source_ref: "SRC-014#p=2", ...changed, status: "candidate" })
  insert(db, "meta_conflict", { id: "CF-000001", entity: "vendor", entity_id: "vendor:hikvision-cn", concept_id: "vendor.name", accepted_value_id: "av-1", candidate_value_id: "av-2", upsert_id: "U-000001", ...changed })
  insert(db, "meta_query", { id: "Q-0001", purpose: "vendor_count", sql: "SELECT count(*) FROM ent_vendor", sql_sha256: SHA, ...changed })
  insert(db, "meta_query_run", { id: "R-000001", query_id: "Q-0001", view: null, sql_sha256: SHA, result_sha256: SHA, row_count: 1, ...WHO, ran_at: AT })
  insert(db, "meta_check_run", { document_id: "doc-1", revision_no: 3, data_value_mismatch: 0, ...WHO, ran_at: AT })
  // C113 (G-5b, ISSUE 5a-2): table 19, the reason an entity row was marked obsolete.
  insert(db, "meta_obsolete", { entity: "vendor", row_id: "vendor:hikvision-cn", reason: "Vendor sudah tutup.", ...WHO, created_at: AT })
}

/** Register 3.1 "columns fixed here" plus the owner's who/when columns (spec 4.1, U13). */
const REGISTER_COLUMNS: Record<string, string[]> = {
  attr_value: ["id", "entity", "entity_id", "concept_id", "value_text", "value_num", "unit", "source_ref", "mission", "mission_row", "created_at", "updated_at", "status"],
  meta_source: ["mission", "mission_row", "created_at", "updated_at", "status"],
  meta_file: ["path", "sha256", "bytes", "mission", "mission_row", "created_at"],
  meta_dataset: ["mission", "mission_row", "created_at"],
  meta_column: ["source_label", "mission", "mission_row", "created_at"],
  meta_import: ["id", "source", "dataset", "file_sha256", "rows", "mission", "mission_row", "created_at"],
  meta_concept: ["description", "mission", "mission_row", "created_at", "updated_at", "status"],
  meta_synonym: ["mission", "mission_row", "created_at"],
  meta_mapping: ["mission", "mission_row", "created_at"],
  meta_concept_distinction: ["reason", "mission", "mission_row", "created_at"],
  meta_abbreviation: ["abbreviation", "expansion", "description", "decision_id", "decision_by", "decision_autonomous", "mission", "mission_row", "created_at"],
  meta_migration: ["up_sql", "down_sql", "down_loss_sql", "description", "mission", "mission_row", "sha256", "created_at"],
  meta_table: ["description", "mission", "mission_row", "created_at"],
  meta_upsert: ["id", "entity", "inserted", "updated", "skipped", "conflicts_opened", "mission", "mission_row", "created_at"],
  meta_conflict: ["id", "mission", "mission_row", "created_at", "status"],
  meta_query: ["id", "mission", "mission_row", "created_at"],
  meta_query_run: ["id", "query_id", "view", "sql_sha256", "result_sha256", "row_count", "mission", "mission_row", "ran_at"],
  meta_check_run: ["document_id", "revision_no", "mission", "mission_row", "ran_at"],
  // C113 (G-5b): register revision 3 names
  meta_obsolete: ["entity", "row_id", "reason", "mission", "mission_row", "created_at"],
}

/** A test-only base migration below D0001, so the runner's revertMigration has a migration to step back to. */
const TEST_BASE: Migration = { seq: 0, id: "T0000_test_base", sql: `CREATE TABLE IF NOT EXISTS "store_meta" ("key" TEXT PRIMARY KEY, "value" TEXT NOT NULL); CREATE TABLE "test_keep" ("x" TEXT);` }
const WITH_BASE: readonly Migration[] = [TEST_BASE, ...DATA_SYSTEM_MIGRATIONS]

describe("G-1b D0001 up", () => {
  // 18 -> 19: C113 adds meta_obsolete (G-5b, ISSUE 5a-2; D0001 unreleased, edited in place).
  test("creates exactly the 19 fixed tables of register 3.1, plus the runner's migration and store_meta", () => {
    const db = freshDb()
    expect(applySystemMigrations(db, OPTS)).toEqual([D0001_ID])
    expect(DATA_FIXED_TABLES.length).toBe(19)
    expect(objects(db, "table")).toEqual([...DATA_FIXED_TABLES, "migration", "store_meta"].sort())
    expect(objects(db, "view")).toEqual([])
  })

  test("user_version, journal and store_meta record the schema", () => {
    const db = migratedDb()
    expect(userVersion(db)).toBe(DATA_SYSTEM_SCHEMA_VERSION)
    expect(DATA_SYSTEM_SCHEMA_VERSION).toBe(1)
    expect(db.all<{ id: string }>("SELECT id FROM migration").map((r) => r.id)).toEqual([D0001_ID])
    expect(db.get<{ value: string }>("SELECT value FROM store_meta WHERE key = 'schema_version'")?.value).toBe(D0001_ID)
    expect(db.get<{ value: string }>("SELECT value FROM store_meta WHERE key = 'created_by_release'")?.value).toBe("1.3.7-test")
    expect(systemSchemaState(db)).toEqual({ applied: [D0001_ID], pending: [], unknown: [], userVersion: 1 })
  })

  test("a second apply is a no-op (the runner itself would refuse its own journal, ISSUE-1)", () => {
    const db = migratedDb()
    expect(applySystemMigrations(db, OPTS)).toEqual([])
    expect(codeOf(() => applyMigrations(db, OPTS, DATA_SYSTEM_MIGRATIONS))).toBe("STORE_SCHEMA_NEWER")
    expect(rowCount(db, "migration")).toBe(1)
  })

  test("register-fixed and who/when columns exist; every column name follows rule 4.2 (English snake_case)", () => {
    const db = migratedDb()
    for (const t of DATA_FIXED_TABLES) {
      const cols = columns(db, t)
      for (const c of REGISTER_COLUMNS[t]!) expect(`${t}.${c}:${cols.includes(c)}`).toBe(`${t}.${c}:true`)
      for (const c of cols) expect(`${t}.${c}`).toMatch(/^[a-z_]+\.[a-z][a-z0-9]*(_[a-z0-9]+)*$/)
    }
    expect(columns(db, "meta_abbreviation")).toEqual(REGISTER_COLUMNS.meta_abbreviation)
  })

  test("a valid row goes into every table under foreign keys ON and trusted_schema OFF", () => {
    const db = migratedDb()
    seedAll(db)
    for (const t of DATA_FIXED_TABLES) expect(`${t}:${rowCount(db, t) > 0}`).toBe(`${t}:true`)
    expect(db.all("PRAGMA foreign_key_check")).toEqual([])
  })

  test("checks hold: foreign keys, status values, id patterns, ISO times", () => {
    const db = migratedDb()
    seedAll(db)
    const av = { entity: "vendor", entity_id: "vendor:x", value_text: "x", value_num: null, unit: null, source_ref: "SRC-013", ...WHO, created_at: AT, updated_at: AT }
    expect(codeOf(() => insert(db, "attr_value", { id: "av-9", concept_id: "vendor.unknown", ...av }))).toBeTruthy()
    expect(codeOf(() => insert(db, "attr_value", { id: "av-9", concept_id: "vendor.name", ...av, status: "deleted" }))).toBeTruthy()
    expect(codeOf(() => insert(db, "attr_value", { id: "av-9", concept_id: "vendor.name", ...av, created_at: "24/11/2026" }))).toBeTruthy()
    expect(codeOf(() => insert(db, "meta_import", { id: "I-1", source: "SRC-013", dataset: "vendor_list", file_sha256: SHA, rows: 1, ...WHO, created_at: AT }))).toBeTruthy()
    expect(codeOf(() => insert(db, "meta_upsert", { id: "U-000002", entity: "vendor", ...WHO, mission_row: null, created_at: AT }))).toBeTruthy()
    expect(codeOf(() => insert(db, "meta_abbreviation", { abbreviation: "PIDS", expansion: "x", description: "x", decision_id: "C1", decision_by: "agent", decision_autonomous: 0, ...WHO, created_at: AT }))).toBeTruthy()
    expect(rowCount(db, "attr_value")).toBe(2)
  })

  // C113 (G-5b) sheet / json_pointer and C116 (G-FIX1, FIX1-I1) header_row / table_index: meta_import records where an
  // import's rows sit, so an unchanged re-import is the same bytes AND the same place; D0001 unreleased, edited in place.
  test("meta_import columns in order, with the four locator columns and their checks", () => {
    const db = migratedDb()
    seedAll(db)
    expect(columns(db, "meta_import")).toEqual(["id", "source", "dataset", "file_sha256", "rows", "sheet", "json_pointer", "header_row", "table_index", "mission", "mission_row", "created_at"])
    const base = { source: "SRC-013", dataset: "vendor_list", file_sha256: SHA, rows: 1, ...WHO, created_at: AT }
    insert(db, "meta_import", { id: "I-000002", ...base, header_row: 4, table_index: null })
    insert(db, "meta_import", { id: "I-000003", ...base, header_row: null, table_index: 2 })
    expect(codeOf(() => insert(db, "meta_import", { id: "I-000004", ...base, header_row: 0 }))).toBeTruthy()
    expect(codeOf(() => insert(db, "meta_import", { id: "I-000004", ...base, table_index: 0 }))).toBeTruthy()
    // INTEGER affinity stores the text "2" as 2; text that is not a number stays text and is refused
    expect(codeOf(() => insert(db, "meta_import", { id: "I-000004", ...base, header_row: "dua" }))).toBeTruthy()
    expect(codeOf(() => insert(db, "meta_import", { id: "I-000004", ...base, table_index: 1.5 }))).toBeTruthy()
    expect(rowCount(db, "meta_import")).toBe(3)
  })

  // C105 (G-4b, ISSUE G-4a-2): meta_migration records who reverted a project migration; D0001 edited in place.
  test("C105: meta_migration.reverted_mission / reverted_mission_row / reverted_at: all NULL, or all set on an obsolete row", () => {
    const db = migratedDb()
    expect(columns(db, "meta_migration").slice(-3)).toEqual(["reverted_mission", "reverted_mission_row", "reverted_at"])
    const changed = { ...WHO, created_at: AT, updated_at: AT }
    const mm = (id: string, seq: number, extra: Record<string, string | null>) => ({ id, seq, name: "vendor", description: "Membuat tabel entitas vendor dari daftar sumber.", up_sql: "-", down_sql: "-", down_loss_sql: null, sha256: SHA, ...changed, ...extra })
    insert(db, "meta_migration", mm("P0001_vendor", 1, {}))
    insert(db, "meta_migration", mm("P0002_vendor", 2, { status: "obsolete", reverted_mission: "2026-11-24_r", reverted_mission_row: "S5", reverted_at: AT }))
    expect(codeOf(() => insert(db, "meta_migration", mm("P0003_vendor", 3, { status: "obsolete", reverted_mission: "2026-11-24_r", reverted_mission_row: null, reverted_at: AT })))).toBeTruthy()
    expect(codeOf(() => insert(db, "meta_migration", mm("P0003_vendor", 3, { status: "obsolete", reverted_mission: "2026-11-24_r", reverted_mission_row: "S5", reverted_at: null })))).toBeTruthy()
    expect(codeOf(() => insert(db, "meta_migration", mm("P0003_vendor", 3, { reverted_mission: "2026-11-24_r", reverted_mission_row: "S5", reverted_at: AT })))).toBeTruthy()
    expect(codeOf(() => insert(db, "meta_migration", mm("P0003_vendor", 3, { status: "obsolete", reverted_mission: "2026-11-24_r", reverted_mission_row: "S5", reverted_at: "24/11/2026" })))).toBeTruthy()
    expect(rowCount(db, "meta_migration")).toBe(2)
  })

  test("an unknown journal id is STORE_SCHEMA_NEWER and nothing is written", () => {
    const db = freshDb()
    db.exec("CREATE TABLE migration (id TEXT PRIMARY KEY, time_completed INTEGER NOT NULL); INSERT INTO migration VALUES ('D0002_future', 1);")
    expect(codeOf(() => applySystemMigrations(db, OPTS))).toBe("STORE_SCHEMA_NEWER")
    expect(objects(db, "table")).toEqual(["migration"])
    expect(userVersion(db)).toBe(0)
  })

  test("the migration runs in one transaction: a failing D0001 leaves nothing behind", () => {
    const db = freshDb()
    db.exec('CREATE TABLE "meta_query" ("x" TEXT)')
    expect(codeOf(() => applySystemMigrations(db, OPTS))).toBe("STORE_MIGRATION_FAILED")
    expect(objects(db, "table")).toEqual(["meta_query", "migration"])
    expect(userVersion(db)).toBe(0)
  })
})

describe("G-1b R-G8: no DELETE on any fixed table", () => {
  test("every fixed table has its BEFORE DELETE trigger", () => {
    const db = migratedDb()
    expect(objects(db, "trigger")).toEqual(DATA_FIXED_TABLES.map(noDeleteTriggerName).sort())
  })

  for (const table of DATA_FIXED_TABLES) {
    test(`DELETE FROM ${table} is refused and the row stays`, () => {
      const db = migratedDb()
      seedAll(db)
      db.exec("PRAGMA foreign_keys = OFF") // only the trigger may stop the delete, not a referencing row
      const before = rowCount(db, table)
      const e = errorOf(() => db.run(`DELETE FROM "${table}"`))
      expect(String(e?.message)).toContain(`no delete on ${table}`)
      expect(rowCount(db, table)).toBe(before)
    })
  }

  test("with recursive_triggers ON (requested of the open path) INSERT OR REPLACE cannot remove a row", () => {
    const db = migratedDb()
    seedAll(db)
    db.exec("PRAGMA recursive_triggers = ON")
    const replaced = errorOf(() => db.run(`INSERT OR REPLACE INTO "meta_source" ("id", "path", "sha256", "register_line", "mission", "created_at", "updated_at") VALUES ('SRC-013', 'x', ?, 1, 'm2', ?, ?)`, [SHA, AT, AT]))
    expect(String(replaced?.message)).toContain("no delete on meta_source")
    expect(db.get<{ path: string }>(`SELECT path FROM "meta_source" WHERE id = 'SRC-013'`)?.path).toBe("docs/00_register/digests/src-013.md")
  })

  test("UPDATE stays allowed: a row is retired through its status", () => {
    const db = migratedDb()
    seedAll(db)
    db.run(`UPDATE "attr_value" SET "status" = 'obsolete', "updated_at" = ? WHERE "id" = 'av-1'`, [AT])
    expect(db.get<{ status: string }>(`SELECT status FROM "attr_value" WHERE id = 'av-1'`)?.status).toBe("obsolete")
  })
})

describe("G-1b D0001 down", () => {
  test("on a data file D0001 is the first migration: the runner refuses first-migration, nothing changes", () => {
    const db = migratedDb()
    const e = errorOf(() => revertSystemMigration(db, { ...OPTS, id: D0001_ID }))
    expect(e?.code).toBe("STORE_MIGRATION_IRREVERSIBLE")
    expect(e?.details?.reason).toBe("first-migration")
    // 20 -> 21: 19 fixed tables (C113 meta_obsolete, G-5b) plus migration and store_meta
    expect(objects(db, "table").length).toBe(21)
    expect(userVersion(db)).toBe(1)
  })

  test("through revertMigration (test base below): up then down restores the base schema, user_version 0", () => {
    const db = freshDb()
    expect(applyMigrations(db, OPTS, WITH_BASE)).toEqual(["T0000_test_base", D0001_ID])
    const r = revertSystemMigration(db, { ...OPTS, id: D0001_ID }, WITH_BASE)
    expect(r.schemaVersion).toBe("T0000_test_base")
    expect(r.dataLossRows).toBe(0)
    expect(objects(db, "table")).toEqual(["migration", "store_meta", "test_keep"])
    expect(objects(db, "index")).toEqual([])
    expect(objects(db, "trigger")).toEqual([])
    expect(userVersion(db)).toBe(0)
    expect(db.all<{ id: string }>("SELECT id FROM migration").map((x) => x.id)).toEqual(["T0000_test_base"])
  })

  // 20 -> 21 seeded rows: C113 adds one meta_obsolete row to seedAll (G-5b).
  test("rows in the 19 tables are data loss: refused without acceptDataLoss, dropped with it (triggers do not block DROP)", () => {
    const db = freshDb()
    applyMigrations(db, OPTS, WITH_BASE)
    seedAll(db)
    const refused = errorOf(() => revertSystemMigration(db, { ...OPTS, id: D0001_ID }, WITH_BASE))
    expect(refused?.code).toBe("STORE_MIGRATION_IRREVERSIBLE")
    expect(refused?.details?.reason).toBe("data-loss")
    expect(Number(refused?.details?.rows)).toBe(21)
    expect(rowCount(db, "attr_value")).toBe(2)
    db.exec("PRAGMA recursive_triggers = ON")
    const r = revertSystemMigration(db, { ...OPTS, id: D0001_ID, acceptDataLoss: true }, WITH_BASE)
    expect(r.dataLossRows).toBe(21)
    expect(objects(db, "table")).toEqual(["migration", "store_meta", "test_keep"])
  })

  test("the down step alone leaves an empty data schema (only the runner's migration and store_meta)", () => {
    const db = migratedDb()
    db.exec("BEGIN IMMEDIATE")
    db.exec(D0001_DOWN_SQL)
    db.exec("COMMIT")
    expect(objects(db, "table")).toEqual(["migration", "store_meta"])
    expect(objects(db, "index")).toEqual([])
    expect(objects(db, "trigger")).toEqual([])
    expect(userVersion(db)).toBe(0)
  })

  test("D0001 is not a store migration: the store's MIGRATIONS list is untouched", () => {
    expect(MIGRATIONS.some((m) => m.id === D0001_ID)).toBe(false)
    expect(MIGRATIONS.length).toBe(12)
  })
})
