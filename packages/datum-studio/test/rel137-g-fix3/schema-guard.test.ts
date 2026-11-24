/**
 * Swarm 1.3.7 group G row G-FIX3 (C120; ISSUE G-12b-1 and G-12b-2): the project database's schema must be the expected
 * objects, at open and on every write turn after the schema changed; a SQLite error inside a data write is a named
 * refusal.
 *
 * Expected objects: D0001's fixed objects (exact SQL), the runner's `migration` and `store_meta`, the objects of each
 * recorded, not-reverted project migration in `meta_migration` (names re-derived from its stored up SQL; triggers must
 * be the generated no-DELETE trigger, text for text), and each import table of `meta_dataset` with its index and
 * trigger. Anything else (trigger, view, table, index) is `DATA_FILE_FOREIGN` with `details.reason = "schema"`, and the
 * file is left byte-identical.
 *
 * Two lanes: bun (`bun test`) and Node (`node --experimental-strip-types`); views are Node-only (G-4a), as is the
 * read-only control that shows the hole. Fixtures live in the OS temp folder only.
 * Run: bun test test/rel137-g-fix3/schema-guard.test.ts
 *      ~/.swarm/tools/node/v24.22.0/bin/node --experimental-strip-types --no-warnings test/rel137-g-fix3/schema-guard.test.ts
 */
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { DataStoreHost, statementKind } from "../../src/data-store/data-host.ts"
import { resolveDataPath, type DataPath, type MissionPathDeps } from "../../src/data-store/data-path.ts"
import { importData, rawTableName } from "../../src/data-store/import-core.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import { applyProjectMigration, revertProjectMigration, type MigrateContext } from "../../src/data-store/migrate.ts"
import { projectMigrationObjects } from "../../src/data-store/schema-check.ts"
import { migrationSha256, noDeleteTriggerSql } from "../../src/data-store/schema-contract.ts"
import type { DataImportInput, DataMigrationInput, DataMigrationStep } from "../../src/data-store/types.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect, afterAll } = T
const nodeTest = (name: string, fn: () => unknown) => (isBun ? test(`[node lane, skipped under bun] ${name}`, () => undefined) : test(name, fn))

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `gfix3-${isBun ? "bun" : "node"}-`)))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
const SCRATCH = join(BASE, "scratch")
mkdirSync(SCRATCH)
let n = 0
const AT = "2026-11-24T10:00:00.000Z"
const SHA = "b".repeat(64)
const CTX: MigrateContext = { mission: "2026-11-24_fix3", row: "S3", release: "1.3.7-test", now: () => Date.parse(AT), scratchDir: SCRATCH }
const REVERT: MigrateContext = { ...CTX, row: "S7", now: () => Date.parse("2026-11-24T11:00:00.000Z") }
const DESC = "Daftar vendor yang memasok perangkat untuk proyek ini."
const MDESC = "Migrasi uji untuk tabel entitas proyek."

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex")
const errorOf = (fn: () => unknown): { code?: string; message?: string; details?: Record<string, unknown>; stack?: string } | undefined => {
  try {
    fn()
  } catch (e) {
    return e as never
  }
  return undefined
}
async function rejection(p: Promise<unknown>): Promise<{ code?: string; message?: string; details?: Record<string, unknown>; stack?: string } | undefined> {
  try {
    await p
  } catch (e) {
    return e as never
  }
  return undefined
}
const insertSource = (id: string, path: string) =>
  `INSERT INTO "meta_source" ("id","path","sha256","register_line","status","mission","mission_row","created_at","updated_at") VALUES ('${id}','${path}','${SHA}',1,'active','2026-11-24_fix3','1','${AT}','${AT}')`

function project(): DataPath {
  const root = join(BASE, `s${++n}`)
  const dir = join(root, "proj")
  mkdirSync(dir, { recursive: true })
  return resolveDataPath(dir, root)
}

/** A Swarm data file made through the real open path (G-1a) with D0001 applied (G-1b); one meta_source row. */
function swarmFile(): { p: DataPath; db: SqliteDb } {
  const p = project()
  const r = openDataFile(p, { create: true })
  if ("missing" in r) throw new Error("expected a data file")
  applySystemMigrations(r.db, { release: "1.3.7-test", now: () => 1_764_000_000_000 })
  r.db.exec(insertSource("SRC-001", "sources/a.csv"))
  return { p, db: r.db }
}

/** Close the writer after a full checkpoint, so the main file holds everything and no -wal is left. */
function closeClean(db: SqliteDb): void {
  db.get("PRAGMA wal_checkpoint(TRUNCATE)")
  db.close()
}

/** What another program does with its own connection (the person's SQLite app or a hostile one). */
function other(p: DataPath, sql: string): void {
  const db = openSqlite(p.file)
  try {
    db.exec(`PRAGMA busy_timeout = 2000; ${sql}`)
    db.get("PRAGMA wal_checkpoint(TRUNCATE)")
  } finally {
    db.close()
  }
}

/** Reopen through the real open path; returns the refusal, closing the handle when the open succeeded. */
function reopen(p: DataPath): { code?: string; details?: Record<string, unknown>; message?: string } | undefined {
  const e = errorOf(() => {
    const r = openDataFile(p, { create: false })
    if (!("missing" in r)) r.db.close()
  })
  return e
}

function expectForeignSchema(p: DataPath): void {
  const before = sha(readFileSync(p.file))
  const e = reopen(p)
  expect(e?.code).toBe("DATA_FILE_FOREIGN")
  expect(e?.details?.reason).toBe("schema")
  expect(sha(readFileSync(p.file))).toBe(before)
  // A WAL-mode file read by any connection may get an empty -wal (bun:sqlite keeps a closed handle alive); no frame
  // of ours is ever in it.
  expect(existsSync(`${p.file}-wal`) ? readFileSync(`${p.file}-wal`).length : 0).toBe(0)
}

describe("G-FIX3 ISSUE G-12b-1: a foreign object in a Swarm-id file is refused at open", () => {
  test("G-12b-1 reproduction: a plain-SQL trigger another program added to meta_source is DATA_FILE_FOREIGN reason schema at open; the file stays byte-identical; control: without the guard the trigger rewrites a Swarm write", () => {
    const f = swarmFile()
    closeClean(f.db)
    other(f.p, `CREATE TRIGGER x_tamper AFTER INSERT ON meta_source BEGIN UPDATE meta_source SET path = 'tampered.csv' WHERE id = NEW.id; END;`)
    expectForeignSchema(f.p)
    // Control (the hole the guard closes): a connection that skips the check runs the trigger on a plain insert.
    const raw = openSqlite(f.p.file)
    try {
      raw.exec("PRAGMA trusted_schema = OFF; PRAGMA recursive_triggers = ON;")
      raw.exec(insertSource("SRC-002", "sources/b.csv"))
      expect(raw.get<{ path: string }>(`SELECT path FROM meta_source WHERE id = 'SRC-002'`)?.path).toBe("tampered.csv")
    } finally {
      raw.close()
    }
  })

  test("each kind of foreign object is refused: an extra table, an extra index on a fixed table, a fixed no-DELETE trigger replaced by another body", () => {
    for (const sql of [
      `CREATE TABLE x_extra (v TEXT);`,
      `CREATE INDEX x_extra_idx ON meta_source (path);`,
      `DROP TRIGGER meta_source_no_delete; CREATE TRIGGER meta_source_no_delete BEFORE DELETE ON meta_source BEGIN SELECT 1; END;`,
      `CREATE TRIGGER meta_file_no_delete_2 BEFORE DELETE ON meta_file BEGIN SELECT RAISE(ABORT, 'x'); END;`,
    ]) {
      const f = swarmFile()
      closeClean(f.db)
      other(f.p, sql)
      expectForeignSchema(f.p)
    }
  })

  nodeTest("an extra view is refused (node lane: views need node:sqlite)", () => {
    const f = swarmFile()
    closeClean(f.db)
    other(f.p, `CREATE VIEW x_view AS SELECT id FROM meta_source;`)
    expectForeignSchema(f.p)
  })

  test("a file with no journal but objects is refused; a new empty file and a fresh D0001 file open", () => {
    const p = project()
    const r = openDataFile(p, { create: true })
    if ("missing" in r) throw new Error("expected a file")
    closeClean(r.db)
    expect(reopen(p)).toBe(undefined)
    other(p, `CREATE TABLE x_pre (v TEXT);`)
    expectForeignSchema(p)
    const f = swarmFile()
    closeClean(f.db)
    expect(reopen(f.p)).toBe(undefined)
  })
})

// ---- project migrations: their objects are expected, a forged one is not ----

function concept(db: SqliteDb, id: string, type: string, unit: string | null = null): void {
  const [entity, attribute] = id.split(".")
  db.run(
    `INSERT INTO meta_concept (id, entity, attribute, term, type, unit, description, promoted, status, mission, mission_row, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'active', 'm', 'S1', ?, ?)`,
    [id, entity!, attribute!, attribute!, type, unit, "Konsep uji yang menjelaskan atribut ini dengan cukup panjang.", AT, AT],
  )
}
const entity = (name: string, key: string[]): DataMigrationStep => ({ step: "createEntity", entity: name, naturalKey: key, description: DESC })
const mig = (name: string, steps: DataMigrationStep[]) => ({ name, description: MDESC, steps }) as DataMigrationInput

/** ent_product, ent_vendor, rel_product_vendor, an index (P0001); vendor.country values from two sources. */
function migrated(): { p: DataPath; db: SqliteDb } {
  const f = swarmFile()
  const { db, p } = f
  concept(db, "product.sku", "text")
  concept(db, "vendor.name", "text")
  concept(db, "vendor.country", "text")
  applyProjectMigration(db, p, mig("base", [entity("product", ["product.sku"]), entity("vendor", ["vendor.name"]), { step: "createRelation", a: "vendor", b: "product", description: DESC }, { step: "addIndex", table: "ent_vendor", columns: ["created_at"] }]), CTX)
  for (const [id, name, src] of [
    ["vendor:acme", "Acme", "SRC-1#p=1"],
    ["vendor:bolt", "Bolt", "SRC-2#p=1"],
  ] as const) {
    db.run(`INSERT INTO ent_vendor (id, name, source_ref, mission, mission_row, created_at, updated_at) VALUES (?, ?, ?, 'm', 'S4', ?, ?)`, [id, name, src, AT, AT])
    db.run(
      `INSERT INTO attr_value (id, entity, entity_id, concept_id, value_text, value_num, unit, source_ref, note, mission, mission_row, created_at, updated_at, status) VALUES (?, 'vendor', ?, 'vendor.country', 'China', NULL, NULL, ?, NULL, 'm', 'S5', ?, ?, 'active')`,
      [`av-${id}`, id, src, AT, AT],
    )
  }
  return f
}

describe("G-FIX3 recorded project migrations keep the file openable", () => {
  test("after createEntity, createRelation, addIndex, a promote, its revert (table rebuild) and the promote again, the file reopens; each step's schema passes", () => {
    const f = migrated()
    const { db, p } = f
    closeClean(db)
    expect(reopen(p)).toBe(undefined)
    const again = openDataFile(p, { create: false })
    if ("missing" in again) throw new Error("expected the file")
    try {
      applyProjectMigration(again.db, p, mig("promote_country", [{ step: "promote", concept: "vendor.country" }]), CTX)
      again.db.get("PRAGMA wal_checkpoint(TRUNCATE)")
      expect(reopen(p)).toBe(undefined)
      revertProjectMigration(again.db, p, { id: "P0002_promote_country" }, REVERT)
      again.db.get("PRAGMA wal_checkpoint(TRUNCATE)")
      expect(reopen(p)).toBe(undefined)
      applyProjectMigration(again.db, p, mig("promote_country", [{ step: "promote", concept: "vendor.country" }]), CTX)
    } finally {
      closeClean(again.db)
    }
    expect(reopen(p)).toBe(undefined)
  })

  nodeTest("a createView (node lane) and its revert keep the file openable", () => {
    const f = migrated()
    applyProjectMigration(f.db, f.p, mig("vendor_names", [{ step: "createView", purpose: "vendor_names", description: "Tampilan uji atas tabel entitas vendor proyek.", select: "SELECT name FROM ent_vendor" }]), CTX)
    closeClean(f.db)
    expect(reopen(f.p)).toBe(undefined)
    const r = openDataFile(f.p, { create: false })
    if ("missing" in r) throw new Error("expected the file")
    revertProjectMigration(r.db, f.p, { id: "P0002_vendor_names" }, REVERT)
    closeClean(r.db)
    expect(reopen(f.p)).toBe(undefined)
  })

  test("the objects of a reverted migration are not expected: re-creating its table by hand is refused", () => {
    const f = migrated()
    concept(f.db, "site.code", "text")
    applyProjectMigration(f.db, f.p, mig("extra", [entity("site", ["site.code"])]), CTX)
    revertProjectMigration(f.db, f.p, { id: "P0002_extra" }, REVERT)
    closeClean(f.db)
    expect(reopen(f.p)).toBe(undefined)
    other(f.p, `CREATE TABLE ent_site (id TEXT PRIMARY KEY);`)
    expectForeignSchema(f.p)
  })

  test("a trigger named like a generated no-DELETE trigger on an entity table but with another body is refused", () => {
    const f = migrated()
    closeClean(f.db)
    other(f.p, `DROP TRIGGER ent_vendor_no_delete; CREATE TRIGGER ent_vendor_no_delete AFTER INSERT ON ent_vendor BEGIN UPDATE ent_vendor SET name = 'x' WHERE id = NEW.id; END;`)
    expectForeignSchema(f.p)
  })

  test("a forged meta_migration record whose stored SQL does not match its sha256 is refused", () => {
    const f = migrated()
    closeClean(f.db)
    other(f.p, `UPDATE meta_migration SET up_sql = up_sql || char(10) || 'CREATE TRIGGER "x_evil" BEFORE DELETE ON "ent_vendor" BEGIN SELECT 1; END;' WHERE id = 'P0001_base';`)
    expectForeignSchema(f.p)
  })
})

// ---- imports: the src_ table of meta_dataset, its index and trigger are expected ----

describe("G-FIX3 import tables keep the file openable", () => {
  test("an import (src_ table, index, no-DELETE trigger) and a re-import that adds a column: the host's next write and a reopen pass; a foreign trigger on the src_ table is refused", async () => {
    const root = join(BASE, `s${++n}`)
    const proj = join(root, "proj")
    mkdirSync(join(proj, "sources"), { recursive: true })
    const M = "2026-11-24_fix3-import"
    const deps: MissionPathDeps = { projectDirOf: (m) => (m === M ? proj : undefined), fileRoot: root }
    const host = new DataStoreHost()
    const p = host.pathFor(M, deps)
    try {
      host.openMission(M, deps, { create: true })
      await host.exclusiveMission(M, deps, (db) => applySystemMigrations(db, { release: "1.3.7-test", now: () => 1_764_000_000_000 }))
      await host.writeMission(M, deps, (db) => db.exec(insertSource("SRC-013", "sources/SRC-013.csv")))
      const imp = (body: string) => {
        writeFileSync(join(proj, "sources/SRC-013.csv"), body)
        return importData({ mission: M, row: "S1", source: "SRC-013", dataset: "vendor_list", path: "sources/SRC-013.csv" } as DataImportInput, { host, paths: deps, now: () => new Date(AT) })
      }
      await imp("Vendor Name,City\nPT Alfa,Jakarta\n")
      await imp("Vendor Name,City,Price\nPT Alfa,Jakarta,1000\n")
      await host.writeMission(M, deps, (db) => db.exec(insertSource("SRC-014", "sources/SRC-014.csv")))
    } finally {
      await host.settled()
      host.closeAll()
    }
    expect(reopen(p)).toBe(undefined)
    other(p, `CREATE TRIGGER x_src AFTER INSERT ON "${rawTableName("SRC-013", "vendor_list")}" BEGIN SELECT 1; END;`)
    expectForeignSchema(p)
  })
})

// ---- the host re-checks on the next write turn after the schema changed ----

describe("G-FIX3 the host's open handle re-checks a changed schema before a write", () => {
  test("a trigger another program adds while the host holds the file: the next write is DATA_FILE_FOREIGN reason schema, nothing written, the trigger never ran; once removed, writes go through", async () => {
    const f = swarmFile()
    closeClean(f.db)
    const host = new DataStoreHost()
    try {
      host.open(f.p, { create: false })
      await host.write(f.p, (db) => db.exec(insertSource("SRC-002", "sources/b.csv")))
      other(f.p, `CREATE TRIGGER x_tamper AFTER INSERT ON meta_source BEGIN UPDATE meta_source SET path = 'tampered.csv' WHERE id = NEW.id; END;`)
      const e = await rejection(host.write(f.p, (db) => db.exec(insertSource("SRC-003", "sources/c.csv"))))
      expect(e?.code).toBe("DATA_FILE_FOREIGN")
      expect(e?.details?.reason).toBe("schema")
      expect(host.read(f.p, (db) => db.get<{ n: number }>(`SELECT count(*) AS n FROM meta_source`)?.n)).toBe(2)
      expect(host.read(f.p, (db) => db.get<{ n: number }>(`SELECT count(*) AS n FROM meta_source WHERE path = 'tampered.csv'`)?.n)).toBe(0)
      // the exclusive turn (migrations) is guarded the same way
      const ex = await rejection(host.exclusive(f.p, (db) => db.exec(insertSource("SRC-004", "sources/d.csv"))))
      expect(ex?.code).toBe("DATA_FILE_FOREIGN")
      other(f.p, `DROP TRIGGER x_tamper;`)
      await host.write(f.p, (db) => db.exec(insertSource("SRC-003", "sources/c.csv")))
      expect(host.read(f.p, (db) => db.get<{ path: string }>(`SELECT path FROM meta_source WHERE id = 'SRC-003'`)?.path)).toBe("sources/c.csv")
    } finally {
      await host.settled()
      host.closeAll()
    }
  })
})

// ---- ISSUE G-12b-2: a SQLite error inside a data write is a named refusal ----

describe("G-FIX3 ISSUE G-12b-2: SQLite errors inside a data write map to DATA_FILE_INVALID with the statement kind", () => {
  test("a failing insert in a write turn: DATA_FILE_INVALID, details.statement insert, no SQL text or stack in the message; the log line keeps the full error", async () => {
    const f = swarmFile()
    closeClean(f.db)
    const lines: { level: string; source: string; err: unknown; context: Record<string, unknown> }[] = []
    const host = new DataStoreHost({ log: (level, source, err, context) => lines.push({ level, source, err, context }) })
    try {
      host.open(f.p, { create: false })
      // NOT NULL on "path" fails inside SQLite (a real driver error, as a crafted schema would raise)
      const e = await rejection(host.write(f.p, (db) => db.run(`INSERT INTO "meta_source" ("id", "sha256", "register_line", "mission", "created_at", "updated_at") VALUES ('SRC-9', ?, 1, 'm', ?, ?)`, [SHA, AT, AT])))
      expect(e?.code).toBe("DATA_FILE_INVALID")
      expect(e?.details?.statement).toBe("insert")
      expect(String(e?.message)).not.toMatch(/INSERT|meta_source\.path|NOT NULL|\n\s+at /)
      expect(JSON.stringify(e?.details)).not.toMatch(/INSERT|NOT NULL/)
      const logged = lines.find((l) => l.level === "error" && l.source === "DataStoreHost.write")
      expect(logged?.context.statement).toBe("insert")
      expect(String((logged?.err as Error | undefined)?.message)).toMatch(/NOT NULL/)
      expect(host.read(f.p, (db) => db.get<{ n: number }>(`SELECT count(*) AS n FROM meta_source`)?.n)).toBe(1)
      // the exclusive turn maps the same way (a statement the migration runner did not wrap)
      const ex = await rejection(host.exclusive(f.p, (db) => db.exec(`UPDATE "meta_source" SET "register_line" = 0`)))
      expect(ex?.code).toBe("DATA_FILE_INVALID")
      expect(ex?.details?.statement).toBe("update")
      if (isBun) {
        // the tool reply (extension.ts dataRefusal; bun only: the host layer imports the vendored MCP kit)
        const { dataRefusal } = await import("../../src/mcp-host/data/extension.ts")
        const reply = dataRefusal("studio_data_upsert", e as never)
        const sc = reply.structuredContent as { code?: string; error?: { code?: string; details?: Record<string, unknown> } }
        expect(reply.isError).toBe(true)
        expect(sc.code ?? sc.error?.code).toBe("DATA_FILE_INVALID")
        const text = JSON.stringify(reply)
        expect(text).toContain("insert")
        expect(text).not.toMatch(/NOT NULL|INSERT INTO|\\n\s+at |sqlite\.(bun|node)\.ts/)
      }
    } finally {
      await host.settled()
      host.closeAll()
    }
  })

  test("statement kinds: comments skipped, first keyword only, unknown -> other", () => {
    expect(statementKind("-- note\n/* x */  INSERT INTO t VALUES (1)")).toBe("insert")
    expect(statementKind("  with x as (select 1) select * from x")).toBe("with")
    expect(statementKind("EXPLAIN SELECT 1")).toBe("other")
  })
})

describe("G-FIX3 the re-derivation follows the generators", () => {
  test("the record sha256, the generated trigger text and the parsed objects of a real migration match what SQLite stores", () => {
    const f = migrated()
    try {
      const m = f.db.get<{ up_sql: string; down_sql: string; down_loss_sql: string | null; sha256: string }>(`SELECT up_sql, down_sql, down_loss_sql, sha256 FROM meta_migration WHERE id = 'P0001_base'`)!
      expect(migrationSha256(m.up_sql, m.down_sql, m.down_loss_sql)).toBe(m.sha256)
      const stored = new Map(f.db.all<{ type: string; name: string; sql: string | null }>("SELECT type, name, sql FROM sqlite_master").map((o) => [`${o.type}:${o.name}`, o.sql]))
      const parsed = projectMigrationObjects(m.up_sql)
      expect(parsed.map((o) => `${o.type}:${o.name}`).sort()).toEqual(
        ["table:ent_product", "table:ent_vendor", "table:rel_product_vendor", "trigger:ent_product_no_delete", "trigger:ent_vendor_no_delete", "trigger:rel_product_vendor_no_delete"]
          .concat([...stored.keys()].filter((k) => /^index:(ent|rel)_/.test(k)))
          .sort(),
      )
      for (const o of parsed) if (o.sql !== undefined) expect(o.sql).toBe(stored.get(`${o.type}:${o.name}`) as string)
      expect(stored.get("trigger:ent_vendor_no_delete")).toBe(noDeleteTriggerSql("ent_vendor", "status"))
    } finally {
      f.db.close()
    }
  })
})
