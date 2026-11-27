/**
 * Swarm 1.3.7 G-V5 row V5-A, ISSUE G4-2: the schema-check contract (no-DELETE trigger text, its refusal text, the
 * migration record hash) is built in one module (src/data-store/schema-contract.ts) and used by every writer, by the
 * schema check and by the data host. The generated SQL must stay byte-identical to what 1.3.7 wrote before the change,
 * or files already on disk would be refused `DATA_FILE_FOREIGN` reason `schema`.
 *
 * - The old literal texts of the five copies are pinned here verbatim and compared with the builder for each kind.
 * - D0001's whole SQL is pinned by sha256 (taken before the change).
 * - A file made through the real paths (D0001, an import, a createEntity and createRelation migration) holds exactly
 *   the old literal trigger texts, and reopens without `DATA_FILE_FOREIGN`; the host's next write passes.
 * - A delete hits Swarm's own trigger and is named `trigger: "no-delete"` for both message kinds.
 * - Source pin: `RAISE(ABORT` and the record hash are spelled only in schema-contract.ts.
 *
 * Two lanes: bun (`bun test`) and Node (`node --experimental-strip-types`). Fixtures live in the OS temp folder only.
 * Run: bun test test/rel137-g-v5a/schema-contract.test.ts
 *      ~/.swarm/tools/node/v24.22.0/bin/node --experimental-strip-types --no-warnings test/rel137-g-v5a/schema-contract.test.ts
 */
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import type { DataPath, MissionPathDeps } from "../../src/data-store/data-path.ts"
import { D0001_SQL, DATA_FIXED_TABLES } from "../../src/data-store/d0001-data-init.ts"
import { importData, rawTableName } from "../../src/data-store/import-core.ts"
import { applyProjectMigration, type MigrateContext } from "../../src/data-store/migrate.ts"
import { migrationSha256, NO_DELETE_TEXT, noDeleteTriggerSql } from "../../src/data-store/schema-contract.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import type { DataImportInput, DataMigrationInput, DataMigrationStep } from "../../src/data-store/types.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect, afterAll } = T

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `gv5a-${isBun ? "bun" : "node"}-`)))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
const AT = "2026-11-24T10:00:00.000Z"
const SHA = "b".repeat(64)
const DESC = "Daftar vendor yang memasok perangkat untuk proyek ini."
const MDESC = "Migrasi uji untuk tabel entitas proyek."

// ---- the five copies as they were written before G-V5 (verbatim; do not edit to make a test pass) ----

/** d0001-data-init.ts:361 `noDeleteTrigger` before G-V5. */
const OLD_D0001 = (table: string) =>
  `CREATE TRIGGER "${table}_no_delete" BEFORE DELETE ON "${table}" BEGIN SELECT RAISE(ABORT, 'no delete on ${table}: rows are kept; retire a row through its status instead'); END;`
/** import-core.ts:293 `createRawTable` before G-V5 (`quoteIdentifier` gives `"name"`). */
const OLD_IMPORT = (table: string) => `CREATE TRIGGER "${table}_no_delete" BEFORE DELETE ON "${table}" BEGIN SELECT RAISE(ABORT, 'no delete on ${table}: rows are kept; a re-import marks older rows obsolete'); END;`
/** migrate-steps.ts:273 and :317 before G-V5 (`q` = `quoteIdentifier`, `sqlString` doubles a quote). */
const OLD_MIGRATE = (table: string) =>
  `CREATE TRIGGER "${table}_no_delete" BEFORE DELETE ON "${table}" BEGIN SELECT RAISE(ABORT, ${`'${`no delete on ${table}: rows are kept; retire a row through its status instead`.replaceAll("'", "''")}'`}); END;`
/** schema-check.ts:62-65 `noDeleteTriggerSql` before G-V5 (as sqlite_master stores it). */
const OLD_CHECK = (table: string, kind: "entity" | "import") => {
  const message = kind === "import" ? `no delete on ${table}: rows are kept; a re-import marks older rows obsolete` : `no delete on ${table}: rows are kept; retire a row through its status instead`
  return `CREATE TRIGGER "${table}_no_delete" BEFORE DELETE ON "${table}" BEGIN SELECT RAISE(ABORT, '${message.replaceAll("'", "''")}'); END`
}
/** data-host.ts:102 `NO_DELETE_TEXT` before G-V5. */
const OLD_NO_DELETE_TEXT = /no delete on ([a-z][a-z0-9_]{0,127}): rows are kept; (?:retire a row through its status instead|a re-import marks older rows obsolete)/
/** migrate.ts:123 `migrationSha256` and schema-check.ts:68 `recordSha256` before G-V5. */
const OLD_SHA = (up: string, down: string, downLoss: string | null) => createHash("sha256").update(JSON.stringify({ up, down, downLoss })).digest("hex")
/** sha256 of D0001_SQL taken on e8b678c912 before the change. */
const D0001_SQL_SHA256 = "87b3fbacdb8c453177bc29f73138602d65a58b9590696396ffd1848743f2eb16"

const RAW = rawTableName("SRC-013", "vendor_list")
const STATUS_TABLES = [...DATA_FIXED_TABLES, "ent_vendor", "ent_product", "rel_product_vendor", "ent_a", `ent_${"x".repeat(100)}`]
const IMPORT_TABLES = [RAW, "src_src_001_a", `src_${"y".repeat(100)}`]

describe("G-V5 G4-2: the trigger builder gives the old text of every writer, byte for byte", () => {
  test("status kind (fixed, ent_, rel_ tables) = the old D0001, migrate-steps and schema-check texts", () => {
    for (const t of STATUS_TABLES) {
      expect(`${noDeleteTriggerSql(t, "status")};`).toBe(OLD_D0001(t))
      expect(`${noDeleteTriggerSql(t, "status")};`).toBe(OLD_MIGRATE(t))
      expect(noDeleteTriggerSql(t, "status")).toBe(OLD_CHECK(t, "entity"))
    }
  })

  test("reimport kind (src_ tables) = the old import-core and schema-check texts", () => {
    for (const t of IMPORT_TABLES) {
      expect(`${noDeleteTriggerSql(t, "reimport")};`).toBe(OLD_IMPORT(t))
      expect(noDeleteTriggerSql(t, "reimport")).toBe(OLD_CHECK(t, "import"))
    }
  })

  test("D0001's whole SQL is unchanged (sha256 pinned before the change) and holds the old trigger of each fixed table", () => {
    expect(createHash("sha256").update(D0001_SQL).digest("hex")).toBe(D0001_SQL_SHA256)
    for (const t of DATA_FIXED_TABLES) expect(D0001_SQL).toContain(`\n${OLD_D0001(t)}\n`)
  })

  test("the refusal regex matches what the old one matched, for both kinds, and the record hash is the old function", () => {
    const samples = [OLD_CHECK("ent_vendor", "entity"), OLD_CHECK(RAW, "import"), "no delete on x: rows are kept; something else", "no delete on Bad: rows are kept; retire a row through its status instead", "SQLITE_CONSTRAINT: no delete on meta_source: rows are kept; a re-import marks older rows obsolete"]
    expect(samples.map((s) => NO_DELETE_TEXT.test(s))).toEqual([true, true, false, false, true])
    for (const s of samples) {
      expect(NO_DELETE_TEXT.exec(s)?.slice(0, 2)).toEqual(OLD_NO_DELETE_TEXT.exec(s)?.slice(0, 2))
    }
    for (const [u, d, l] of [["a", "b", null], ["CREATE TABLE \"x\" (\"v\" TEXT);", "DROP TABLE \"x\";", "(SELECT count(*) FROM \"x\")"]] as const) {
      expect(migrationSha256(u, d, l)).toBe(OLD_SHA(u, d, l))
    }
  })
})

// ---- a real file: D0001, an import, a project migration; reopen ----

function concept(db: SqliteDb, id: string, type: string): void {
  const [entity, attribute] = id.split(".")
  db.run(
    `INSERT INTO meta_concept (id, entity, attribute, term, type, unit, description, promoted, status, mission, mission_row, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, ?, 0, 'active', 'm', 'S1', ?, ?)`,
    [id, entity!, attribute!, attribute!, type, "Konsep uji yang menjelaskan atribut ini dengan cukup panjang.", AT, AT],
  )
}
const entityStep = (name: string, key: string[]): DataMigrationStep => ({ step: "createEntity", entity: name, naturalKey: key, description: DESC })
const insertSource = (id: string, path: string) =>
  `INSERT INTO "meta_source" ("id","path","sha256","register_line","status","mission","mission_row","created_at","updated_at") VALUES ('${id}','${path}','${SHA}',1,'active','2026-11-24_v5a','1','${AT}','${AT}')`
async function rejection(p: Promise<unknown>): Promise<{ code?: string; message?: string; details?: Record<string, unknown> } | undefined> {
  try {
    await p
  } catch (e) {
    return e as never
  }
  return undefined
}

describe("G-V5 G4-2: a file written through every writer reopens (no DATA_FILE_FOREIGN)", () => {
  test("open + D0001, import (src_ trigger), createEntity + createRelation through the host, close, reopen: no refusal; stored triggers are the old texts; deletes are named no-delete for both kinds", async () => {
    let n = 0
    const root = join(BASE, `s${++n}`)
    const proj = join(root, "proj")
    mkdirSync(join(proj, "sources"), { recursive: true })
    const M = "2026-11-24_v5a-reopen"
    const deps: MissionPathDeps = { projectDirOf: (m) => (m === M ? proj : undefined), fileRoot: root }
    const ctx: MigrateContext = { mission: M, row: "S3", release: "1.3.7-test", now: () => Date.parse(AT), scratchDir: join(BASE, "scratch") }
    mkdirSync(ctx.scratchDir!, { recursive: true })
    const host = new DataStoreHost()
    const p: DataPath = host.pathFor(M, deps)
    try {
      host.openMission(M, deps, { create: true })
      await host.exclusiveMission(M, deps, (db) => applySystemMigrations(db, { release: "1.3.7-test", now: () => 1_764_000_000_000 }))
      await host.writeMission(M, deps, (db) => db.exec(insertSource("SRC-013", "sources/SRC-013.csv")))
      writeFileSync(join(proj, "sources/SRC-013.csv"), "Vendor Name,City\nPT Alfa,Jakarta\n")
      await importData({ mission: M, row: "S1", source: "SRC-013", dataset: "vendor_list", path: "sources/SRC-013.csv" } as DataImportInput, { host, paths: deps, now: () => new Date(AT) })
      await host.writeMission(M, deps, (db) => {
        concept(db, "product.sku", "text")
        concept(db, "vendor.name", "text")
      })
      const mig = { name: "base", description: MDESC, steps: [entityStep("product", ["product.sku"]), entityStep("vendor", ["vendor.name"]), { step: "createRelation", a: "vendor", b: "product", description: DESC }] } as DataMigrationInput
      await host.exclusiveMission(M, deps, (db) => applyProjectMigration(db, p, mig, ctx))
    } finally {
      await host.settled()
      host.closeAll()
    }

    const r = openDataFile(p, { create: false })
    if ("missing" in r) throw new Error("expected the file")
    try {
      const stored = new Map(r.db.all<{ name: string; sql: string }>("SELECT name, sql FROM sqlite_master WHERE type = 'trigger'").map((o) => [o.name, o.sql]))
      for (const t of DATA_FIXED_TABLES) expect(stored.get(`${t}_no_delete`)).toBe(OLD_CHECK(t, "entity"))
      for (const t of ["ent_product", "ent_vendor", "rel_product_vendor"]) expect(stored.get(`${t}_no_delete`)).toBe(OLD_CHECK(t, "entity"))
      expect(stored.get(`${RAW}_no_delete`)).toBe(OLD_CHECK(RAW, "import"))
      expect(stored.size).toBe(DATA_FIXED_TABLES.length + 4)
      const m = r.db.get<{ up_sql: string; down_sql: string; down_loss_sql: string | null; sha256: string }>(`SELECT up_sql, down_sql, down_loss_sql, sha256 FROM meta_migration WHERE id = 'P0001_base'`)!
      expect(m.sha256).toBe(OLD_SHA(m.up_sql, m.down_sql, m.down_loss_sql))
      for (const t of ["ent_product", "ent_vendor", "rel_product_vendor"]) expect(m.up_sql).toContain(OLD_MIGRATE(t))
    } finally {
      r.db.close()
    }

    // reopen through the host (open check) and write (schema guard on a kept handle)
    const again = new DataStoreHost()
    try {
      expect("missing" in again.openMission(M, deps, { create: false })).toBe(false)
      await again.writeMission(M, deps, (db) => db.exec(insertSource("SRC-014", "sources/SRC-014.csv")))
      const delSrc = await rejection(again.writeMission(M, deps, (db) => db.exec(`DELETE FROM "${RAW}"`)))
      expect(delSrc?.code).toBe("DATA_FILE_INVALID")
      expect([delSrc?.details?.trigger, delSrc?.details?.table, delSrc?.details?.statement]).toEqual(["no-delete", RAW, "delete"])
      const delEnt = await rejection(again.writeMission(M, deps, (db) => db.exec(`DELETE FROM "meta_source"`)))
      expect([delEnt?.details?.trigger, delEnt?.details?.table, delEnt?.details?.statement]).toEqual(["no-delete", "meta_source", "delete"])
    } finally {
      await again.settled()
      again.closeAll()
    }
  })
})

describe("G-V5 G4-2: the contract is spelled in one module", () => {
  test("RAISE(ABORT and the record hash appear only in schema-contract.ts among the data-store sources", () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), "../../src/data-store")
    const raise: string[] = []
    const hash: string[] = []
    for (const f of readdirSync(dir).filter((x) => x.endsWith(".ts"))) {
      const text = readFileSync(join(dir, f), "utf8")
      if (text.includes("RAISE(ABORT")) raise.push(f)
      if (/JSON\.stringify\(\{ up, down, downLoss \}\)/.test(text)) hash.push(f)
      if (/no delete on \$\{/.test(text)) raise.push(`${f} (message)`)
    }
    expect(raise.sort()).toEqual(["schema-contract.ts", "schema-contract.ts (message)"])
    expect(hash.sort()).toEqual(["schema-contract.ts"])
  })
})
