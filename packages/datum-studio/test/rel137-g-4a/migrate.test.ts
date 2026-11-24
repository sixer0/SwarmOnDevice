/**
 * Swarm 1.3.7 group G row G-4a: studio_data_migrate create steps, generated down steps, revert of the newest, VACUUM
 * INTO backups (spec G 2.3, 3.4, 3.5, 4.1, 4.2, 4.4; register rev 2 sections 2.1, 3.2, 3.3, 4, 5 #5 #32 #33 #35, 6;
 * acceptance 4; security R-G1, R-G2, R-G8; decision C98 for the runner's catalogue parameter).
 *
 * Two lanes, as G-6a:
 * - bun (`bun test`) and Node (`node --experimental-strip-types`): entity, relation and index steps, refusals, revert,
 *   backups, the runner catalogue.
 * - Node only: `createView`, because its select is checked on the guarded read connection (node:sqlite authorizer);
 *   under bun a view step is refused `DATA_QUERY_UNAVAILABLE` and nothing is applied (tested in the bun lane).
 *
 * Every file is a real data file made by G-1a's `openDataFile` and G-1b's system migration in the OS temp folder.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import { applyMigrations } from "../../src/store/migrations/index.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { resolveDataPath, type DataPath } from "../../src/data-store/data-path.ts"
import { applySystemMigrations, DATA_SYSTEM_MIGRATIONS } from "../../src/data-store/system-migrations.ts"
import { applyProjectMigration, backupFileName, pruneBackups, revertProjectMigration, type MigrateContext } from "../../src/data-store/migrate.ts"
import { migrationSha256 } from "../../src/data-store/schema-contract.ts"
import { ENTITY_MANDATORY_COLUMNS, viewMayRead } from "../../src/data-store/migrate-steps.ts"
import type { DataMigrationInput, DataMigrationStep } from "../../src/data-store/types.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test } = T
/** The keys of `expected` picked from `actual`, recursively (both lanes; the Node harness has no toMatchObject). */
function sub(actual: unknown, expected: unknown): unknown {
  if (expected === null || typeof expected !== "object" || actual === null || typeof actual !== "object") return actual
  return Object.fromEntries(Object.keys(expected).map((k) => [k, sub((actual as Record<string, unknown>)[k], (expected as Record<string, unknown>)[k])]))
}
const expect = (actual: unknown) => Object.assign(T.expect(actual), { toHave: (expected: unknown) => T.expect(sub(actual, expected)).toEqual(expected) })
const like = expect
const nodeTest = (name: string, fn: () => unknown) => (isBun ? test(`[node lane, skipped under bun] ${name}`, () => undefined) : test(name, fn))
const bunTest = (name: string, fn: () => unknown) => (isBun ? test(name, fn) : test(`[bun lane, skipped under node] ${name}`, () => undefined))

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `g4a-${isBun ? "bun" : "node"}-`)))
const SCRATCH = join(BASE, "scratch")
mkdirSync(SCRATCH)
let n = 0
const CTX: MigrateContext = { mission: "2026-11-24_m", row: "S3", release: "1.3.7-test", now: () => Date.UTC(2026, 10, 24, 10, 0, 0), scratchDir: SCRATCH }
const AT = "2026-11-24T10:00:00.000Z"
const DESC = "Daftar vendor yang memasok perangkat untuk proyek ini."

interface Fx {
  db: SqliteDb
  p: DataPath
}

function concept(db: SqliteDb, id: string, type: string): void {
  const [entity, attribute] = id.split(".")
  db.run(
    `INSERT INTO meta_concept (id, entity, attribute, term, type, unit, description, promoted, status, mission, mission_row, created_at, updated_at) VALUES (?, ?, ?, ?, ?, NULL, ?, 0, 'active', 'm', 'S1', ?, ?)`,
    [id, entity!, attribute!, attribute!, type, "Konsep uji yang menjelaskan atribut ini dengan cukup panjang.", AT, AT],
  )
}

/** A migrated data file with concepts vendor.name, vendor.country, product.sku, offer.vendor_id (ref), offer.sku. */
function fx(): Fx {
  const root = join(BASE, `s${++n}`)
  const project = join(root, "proj")
  mkdirSync(project, { recursive: true })
  const p = resolveDataPath(project, root)
  const r = openDataFile(p, { create: true })
  if ("missing" in r) throw new Error("expected a file")
  applySystemMigrations(r.db, CTX as { release: string; now: () => number })
  concept(r.db, "vendor.name", "text")
  concept(r.db, "vendor.country", "text")
  concept(r.db, "product.sku", "text")
  concept(r.db, "offer.vendor_id", "ref:vendor")
  concept(r.db, "offer.sku", "text")
  return { db: r.db, p }
}

const entity = (name: string, key: string[], description = DESC): DataMigrationStep => ({ step: "createEntity", entity: name, naturalKey: key, description })
const mig = (name: string, steps: DataMigrationStep[], description = "Migrasi uji untuk tabel entitas proyek.") => ({ name, description, steps }) as DataMigrationInput

/** Schema, journal, user_version and the tool tables: everything a refused call must leave as it was. */
function snapshot(db: SqliteDb): string {
  return JSON.stringify({
    schema: db.all("SELECT type, name, sql FROM sqlite_master ORDER BY type, name"),
    journal: db.all("SELECT id FROM migration ORDER BY id"),
    uv: db.get("PRAGMA user_version"),
    mm: db.all("SELECT * FROM meta_migration ORDER BY rowid"),
    mt: db.all("SELECT * FROM meta_table ORDER BY rowid"),
    sm: db.all("SELECT key, value FROM store_meta WHERE key <> 'migration_reversals' ORDER BY key"),
  })
}

function schemaOnly(db: SqliteDb): string {
  return JSON.stringify({ schema: db.all("SELECT type, name, sql FROM sqlite_master ORDER BY type, name"), journal: db.all("SELECT id FROM migration ORDER BY id"), uv: db.get("PRAGMA user_version") })
}

function refused(fn: () => unknown): { code?: string; message: string; details: Record<string, unknown> } {
  try {
    fn()
  } catch (e) {
    const x = e as { code?: string; message: string; details?: Record<string, unknown> }
    return { code: x.code, message: x.message, details: x.details ?? {} }
  }
  throw new Error("expected a refusal")
}

function insertVendor(db: SqliteDb, id: string, name: string): void {
  db.run(`INSERT INTO ent_vendor (id, name, source_ref, mission, mission_row, created_at, updated_at) VALUES (?, ?, 'SRC-1#p=1', 'm', 'S4', ?, ?)`, [id, name, AT, AT])
}

describe("G-4a createEntity: register 3.3 columns, natural key, trigger, record", () => {
  test("ent_vendor has exactly the mandatory columns plus the natural key; meta_migration and meta_table record it", () => {
    const { db, p } = fx()
    const r = applyProjectMigration(db, p, mig("vendor_base", [entity("vendor", ["vendor.name"])]), CTX)
    expect(r).toEqual({ id: "P0001_vendor_base", action: "applied", schemaVersion: 2, objects: ["ent_vendor"] })
    const cols = db.all<{ name: string; type: string; notnull: number; pk: number }>("SELECT name, type, \"notnull\", pk FROM pragma_table_info('ent_vendor')")
    expect(cols.map((c) => c.name).sort()).toEqual([...ENTITY_MANDATORY_COLUMNS, "name"].sort())
    expect(cols.find((c) => c.name === "id")).toEqual({ name: "id", type: "TEXT", notnull: 0, pk: 1 })
    for (const c of ["name", "source_ref", "mission", "mission_row", "created_at", "updated_at", "status"]) expect(cols.find((x) => x.name === c)!.notnull).toBe(1)
    // UNIQUE natural key
    const uniq = db.all<{ name: string; origin: string; unique: number }>("SELECT name, origin, \"unique\" FROM pragma_index_list('ent_vendor') WHERE origin = 'u'")
    expect(uniq.length).toBe(1)
    expect(db.all<{ name: string }>(`SELECT name FROM pragma_index_info('${uniq[0]!.name}')`).map((x) => x.name)).toEqual(["name"])
    // row rules
    insertVendor(db, "vendor:hikvision-cn", "Hikvision")
    expect(refused(() => insertVendor(db, "vendor:hikvision-2", "Hikvision")).message).toMatch(/UNIQUE/)
    expect(refused(() => insertVendor(db, "product:x", "Other")).message).toMatch(/CHECK/)
    expect(refused(() => insertVendor(db, "vendor:UPPER", "Other2")).message).toMatch(/CHECK/)
    expect(refused(() => db.run("UPDATE ent_vendor SET status = 'gone'")).message).toMatch(/CHECK/)
    // no DELETE (R-G8)
    expect(refused(() => db.run("DELETE FROM ent_vendor")).message).toMatch(/no delete on ent_vendor/)
    expect(db.get("SELECT name FROM sqlite_master WHERE type = 'trigger' AND name = 'ent_vendor_no_delete'")).toBeTruthy()
    // record
    const mm = db.get<Record<string, unknown>>("SELECT * FROM meta_migration WHERE id = 'P0001_vendor_base'")!
    expect([mm.seq, mm.name, mm.status, mm.mission, mm.mission_row, mm.created_at]).toEqual([1, "vendor_base", "active", "2026-11-24_m", "S3", AT])
    expect(mm.sha256).toBe(migrationSha256(mm.up_sql as string, mm.down_sql as string, mm.down_loss_sql as string | null))
    expect(String(mm.down_sql)).toContain('DROP TABLE "ent_vendor";')
    expect(String(mm.down_loss_sql)).toBe('SELECT (SELECT count(*) FROM "ent_vendor") AS n')
    expect(db.get("SELECT name, kind, description, migration_id, status FROM meta_table")).toEqual({ name: "ent_vendor", kind: "entity", description: DESC, migration_id: "P0001_vendor_base", status: "active" })
    expect(db.all<{ id: string }>("SELECT id FROM migration ORDER BY id").map((x) => x.id)).toEqual(["D0001_data_init", "P0001_vendor_base"])
    expect(db.get<{ value: string }>("SELECT value FROM store_meta WHERE key = 'schema_version'")!.value).toBe("P0001_vendor_base")
  })

  test("a ref:<entity> key concept is the foreign key <entity>_id -> ent_<entity>.id (register 4)", () => {
    const { db, p } = fx()
    applyProjectMigration(db, p, mig("offer_base", [entity("vendor", ["vendor.name"]), entity("offer", ["offer.vendor_id", "offer.sku"])]), CTX)
    expect(db.all("SELECT \"table\", \"from\", \"to\" FROM pragma_foreign_key_list('ent_offer')")).toEqual([{ table: "ent_vendor", from: "vendor_id", to: "id" }])
    expect(refused(() => db.run(`INSERT INTO ent_offer (id, vendor_id, sku, source_ref, mission, mission_row, created_at, updated_at) VALUES ('offer:a', 'vendor:none', 'X1', 'S', 'm', 'r', ?, ?)`, [AT, AT])).message).toMatch(/FOREIGN KEY/)
  })

  test("refusals leave the file as it was: name, taken, description, concept, entity, steps, promote", () => {
    const { db, p } = fx()
    applyProjectMigration(db, p, mig("vendor_base", [entity("vendor", ["vendor.name"])]), CTX)
    const before = snapshot(db)
    const cases: [DataMigrationInput, string][] = [
      [mig("Vendor", [entity("product", ["product.sku"])]), "DATA_NAME_INVALID"],
      [mig("product_base", [entity("Product", ["product.sku"])]), "DATA_NAME_INVALID"],
      [mig("product_base", [entity("prod_amt", ["product.sku"])]), "DATA_NAME_ABBREVIATION"],
      [mig("product_base", [entity("vendor", ["vendor.name"])]), "DATA_NAME_TAKEN"],
      [mig("product_base", [entity("product", ["product.sku"]), entity("product", ["product.sku"])]), "DATA_NAME_TAKEN"],
      [mig("product_base", [entity("product", ["product.sku"], "pendek")]), "DATA_DESCRIPTION_MISSING"],
      [mig("product_base", [entity("product", ["product.sku"])], "pendek"), "DATA_DESCRIPTION_MISSING"],
      [mig("product_base", [entity("product", ["product.price"])]), "DATA_CONCEPT_UNKNOWN"],
      [mig("product_base", [entity("product", ["vendor.name"])]), "DATA_CONCEPT_UNKNOWN"],
      [mig("product_base", [entity("product", [])]), "DATA_MIGRATION_FAILED"],
      [mig("product_base", [entity("product", ["product.sku", "product.sku"])]), "DATA_NAME_TAKEN"],
      [mig("offer_base", [entity("offer", ["offer.vendor_id"]), { step: "createRelation", a: "offer", b: "warehouse", description: DESC }]), "DATA_ENTITY_UNKNOWN"],
      // G-4b superseded "promote not available yet" (DATA_MIGRATION_FAILED): promoting a natural-key concept now meets its own column.
      [mig("product_base", [entity("product", ["product.sku"]), { step: "promote", concept: "product.sku" }]), "DATA_NAME_TAKEN"],
      [mig("product_base", []), "DATA_MIGRATION_FAILED"],
      [mig("product_base", Array.from({ length: 21 }, () => entity("product", ["product.sku"]))), "DATA_MIGRATION_FAILED"],
      [mig("product_base", [{ step: "dropTable", table: "ent_vendor" } as unknown as DataMigrationStep]), "DATA_MIGRATION_FAILED"],
    ]
    for (const [input, code] of cases) {
      const r = refused(() => applyProjectMigration(db, p, input, CTX))
      expect([input.name, r.code]).toEqual([input.name, code])
      expect(snapshot(db)).toBe(before)
    }
    expect(readdirSync(SCRATCH)).toEqual([])
  })
})

describe("G-4a createRelation and addIndex", () => {
  test("rel_<a>_<b> with a < b, FKs to both entities, UNIQUE pair, roles, trigger; order of a and b does not matter", () => {
    const { db, p } = fx()
    applyProjectMigration(db, p, mig("catalogue", [entity("vendor", ["vendor.name"]), entity("product", ["product.sku"]), { step: "createRelation", a: "vendor", b: "product", description: DESC, roles: ["supplier", "maker"] }]), CTX)
    expect(db.all("SELECT \"table\", \"from\", \"to\" FROM pragma_foreign_key_list('rel_product_vendor') ORDER BY \"from\"")).toEqual([
      { table: "ent_product", from: "product_id", to: "id" },
      { table: "ent_vendor", from: "vendor_id", to: "id" },
    ])
    expect(db.all<{ name: string }>("SELECT name FROM pragma_table_info('rel_product_vendor')").map((c) => c.name)).toEqual(["id", "product_id", "vendor_id", "role", "source_ref", "mission", "mission_row", "created_at", "updated_at", "status"])
    db.run(`INSERT INTO ent_vendor (id, name, source_ref, mission, mission_row, created_at, updated_at) VALUES ('vendor:a', 'A', 'S', 'm', 'r', ?, ?)`, [AT, AT])
    db.run(`INSERT INTO ent_product (id, sku, source_ref, mission, mission_row, created_at, updated_at) VALUES ('product:p1', 'P1', 'S', 'm', 'r', ?, ?)`, [AT, AT])
    const rel = (id: string, prod: string, role: string | null) => db.run(`INSERT INTO rel_product_vendor (id, product_id, vendor_id, role, source_ref, mission, mission_row, created_at, updated_at) VALUES (?, ?, 'vendor:a', ?, 'S', 'm', 'r', ?, ?)`, [id, prod, role, AT, AT])
    rel("r1", "product:p1", "supplier")
    expect(refused(() => rel("r2", "product:p1", null)).message).toMatch(/UNIQUE/)
    expect(refused(() => rel("r3", "product:none", null)).message).toMatch(/FOREIGN KEY/)
    expect(refused(() => db.run("UPDATE rel_product_vendor SET role = 'thief'")).message).toMatch(/CHECK/)
    expect(refused(() => db.run("DELETE FROM rel_product_vendor")).message).toMatch(/no delete on rel_product_vendor/)
    expect(db.all("PRAGMA foreign_key_check")).toEqual([])
    expect(db.get<{ kind: string }>("SELECT kind FROM meta_table WHERE name = 'rel_product_vendor'")!.kind).toBe("relation")
    expect(refused(() => applyProjectMigration(db, p, mig("self_link", [{ step: "createRelation", a: "vendor", b: "vendor", description: DESC }]), CTX)).code).toBe("DATA_NAME_INVALID")
  })

  test("addIndex: 1-3 known columns of an ent_ or rel_ table; DROP INDEX on revert", () => {
    const { db, p } = fx()
    applyProjectMigration(db, p, mig("vendor_base", [entity("vendor", ["vendor.name"])]), CTX)
    const before = snapshot(db)
    expect(refused(() => applyProjectMigration(db, p, mig("vendor_index", [{ step: "addIndex", table: "ent_vendor", columns: ["country"] }]), CTX)).code).toBe("DATA_COLUMN_UNKNOWN")
    expect(refused(() => applyProjectMigration(db, p, mig("vendor_index", [{ step: "addIndex", table: "ent_vendor", columns: ["name", "status", "created_at", "updated_at"] }]), CTX)).code).toBe("DATA_MIGRATION_FAILED")
    expect(refused(() => applyProjectMigration(db, p, mig("vendor_index", [{ step: "addIndex", table: "ent_product", columns: ["sku"] }]), CTX)).code).toBe("DATA_ENTITY_UNKNOWN")
    expect(refused(() => applyProjectMigration(db, p, mig("vendor_index", [{ step: "addIndex", table: "meta_concept", columns: ["type"] }]), CTX)).code).toBe("DATA_NAME_INVALID")
    expect(snapshot(db)).toBe(before)
    const r = applyProjectMigration(db, p, mig("vendor_index", [{ step: "addIndex", table: "ent_vendor", columns: ["status", "updated_at"] }]), CTX)
    expect(r.id).toBe("P0002_vendor_index")
    expect(db.get("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'ent_vendor_status_updated_at_idx'")).toBeTruthy()
    expect(refused(() => applyProjectMigration(db, p, mig("vendor_index_again", [{ step: "addIndex", table: "ent_vendor", columns: ["status", "updated_at"] }]), CTX)).code).toBe("DATA_NAME_TAKEN")
    revertProjectMigration(db, p, { id: "P0002_vendor_index" }, CTX)
    expect(db.get("SELECT name FROM sqlite_master WHERE name = 'ent_vendor_status_updated_at_idx'")).toBe(undefined)
  })
})

describe("G-4a R-G1: names never reach SQL text; descriptions are literals", () => {
  test("hostile names are refused before any SQL; a hostile description is stored verbatim", () => {
    const { db, p } = fx()
    const before = snapshot(db)
    const hostile = ['vendor"; DROP TABLE "meta_concept"; --', "vendor' OR 1=1 --", "vendor\u0000x", "Ent_vendor", "select", "vendor name", "vendor;", ""]
    for (const h of hostile) {
      expect(refused(() => applyProjectMigration(db, p, mig("base", [entity(h, ["vendor.name"])]), CTX)).code).toBe("DATA_NAME_INVALID")
      expect(refused(() => applyProjectMigration(db, p, mig(h, [entity("vendor", ["vendor.name"])]), CTX)).code).toMatch(/^DATA_NAME_(INVALID|ABBREVIATION)$/)
    }
    expect(refused(() => applyProjectMigration(db, p, mig("base", [entity("vendor", ["vendor.name"]), { step: "addIndex", table: 'ent_vendor" (id); DROP TABLE "meta_concept"; --', columns: ["name"] }]), CTX)).code).toBe("DATA_NAME_INVALID")
    expect(refused(() => applyProjectMigration(db, p, mig("base", [entity("vendor", ["vendor.name"]), { step: "addIndex", table: "ent_vendor", columns: ['name") ; DROP TABLE "meta_concept"; --'] }]), CTX)).code).toBe("DATA_COLUMN_UNKNOWN")
    expect(refused(() => applyProjectMigration(db, p, mig("base", [entity("vendor", ["vendor.name"]), entity("product", ["product.sku"]), { step: "createRelation", a: "vendor", b: "product", description: DESC, roles: ["x'); DROP TABLE meta_concept; --"] }]), CTX)).code).toBe("DATA_NAME_INVALID")
    expect(snapshot(db)).toBe(before)
    const evil = `Deskripsi '); DROP TABLE "meta_concept"; -- dengan kutip ' dan "ganda"`
    applyProjectMigration(db, p, mig("base", [entity("vendor", ["vendor.name"], evil)]), CTX)
    expect(db.get<{ description: string }>("SELECT description FROM meta_table WHERE name = 'ent_vendor'")!.description).toBe(evil)
    expect(db.get("SELECT name FROM sqlite_master WHERE name = 'meta_concept'")).toBeTruthy()
  })
})

describe("G-4a acceptance 4: every migration has a down; revert restores; loss needs the flag and leaves a backup", () => {
  test("apply then revert restores the schema exactly; the record is retired, never deleted; the number is reused", () => {
    const { db, p } = fx()
    const empty = schemaOnly(db)
    applyProjectMigration(db, p, mig("catalogue", [entity("vendor", ["vendor.name"]), entity("product", ["product.sku"]), { step: "createRelation", a: "product", b: "vendor", description: DESC }, { step: "addIndex", table: "ent_vendor", columns: ["status"] }]), CTX)
    expect(String(db.get<{ down_sql: string }>("SELECT down_sql FROM meta_migration")!.down_sql).split("\n").filter((l) => l.startsWith("DROP"))).toEqual([
      'DROP INDEX "ent_vendor_status_idx";',
      'DROP TABLE "rel_product_vendor";',
      'DROP TABLE "ent_product";',
      'DROP TABLE "ent_vendor";',
    ])
    const r = revertProjectMigration(db, p, { id: "P0001_catalogue" }, CTX)
    expect(r).toEqual({ id: "P0001_catalogue", action: "reverted", schemaVersion: 1, objects: ["ent_product", "ent_vendor", "rel_product_vendor"] })
    expect(schemaOnly(db)).toBe(empty)
    expect(db.all("SELECT id, status FROM meta_migration")).toEqual([{ id: "P0001_catalogue", status: "obsolete" }])
    expect(db.all("SELECT DISTINCT status FROM meta_table")).toEqual([{ status: "obsolete" }])
    expect(existsSync(join(p.dir, "backups"))).toBe(false)
    const again = applyProjectMigration(db, p, mig("catalogue", [entity("vendor", ["vendor.name"])]), CTX)
    expect(again.id).toBe("P0001_catalogue")
    expect(db.all("SELECT id, status FROM meta_migration ORDER BY rowid")).toEqual([
      { id: "P0001_catalogue", status: "obsolete" },
      { id: "P0001_catalogue", status: "active" },
    ])
  })

  test("only the newest migration is reverted: DATA_REVERT_NOT_LATEST names the newest", () => {
    const { db, p } = fx()
    expect(refused(() => revertProjectMigration(db, p, { id: "P0001_vendor_base" }, CTX))).toHave({ code: "DATA_REVERT_NOT_LATEST", details: { latest: null } })
    applyProjectMigration(db, p, mig("vendor_base", [entity("vendor", ["vendor.name"])]), CTX)
    applyProjectMigration(db, p, mig("product_base", [entity("product", ["product.sku"])]), CTX)
    const before = snapshot(db)
    for (const id of ["P0001_vendor_base", "D0001_data_init", "P0003_nothing", ""]) {
      expect(refused(() => revertProjectMigration(db, p, { id }, CTX))).toHave({ code: "DATA_REVERT_NOT_LATEST", details: { latest: "P0002_product_base" } })
    }
    expect(snapshot(db)).toBe(before)
    revertProjectMigration(db, p, { id: "P0002_product_base" }, CTX)
    revertProjectMigration(db, p, { id: "P0001_vendor_base" }, CTX)
    expect(db.get<{ user_version: number }>("PRAGMA user_version")!.user_version).toBe(1)
  })

  test("rows lost: refused without acceptDataLoss and no backup; with it a VACUUM INTO backup holds the rows", () => {
    const { db, p } = fx()
    applyProjectMigration(db, p, mig("vendor_base", [entity("vendor", ["vendor.name"])]), CTX)
    insertVendor(db, "vendor:a", "A")
    insertVendor(db, "vendor:b", "B")
    const before = snapshot(db)
    expect(refused(() => revertProjectMigration(db, p, { id: "P0001_vendor_base" }, CTX))).toHave({ code: "DATA_REVERT_DATA_LOSS", details: { id: "P0001_vendor_base", rows: 2 } })
    expect(snapshot(db)).toBe(before)
    expect(existsSync(join(p.dir, "backups"))).toBe(false)
    const r = revertProjectMigration(db, p, { id: "P0001_vendor_base", acceptDataLoss: true }, CTX)
    like(r).toHave({ action: "reverted", rowsLost: 2, backup: `docs/00_register/data/backups/${backupFileName("P0001_vendor_base")}` })
    expect(db.get("SELECT name FROM sqlite_master WHERE name = 'ent_vendor'")).toBe(undefined)
    const b = openSqlite(join(p.projectDir, r.backup!))
    try {
      expect(b.all("SELECT id FROM ent_vendor ORDER BY id")).toEqual([{ id: "vendor:a" }, { id: "vendor:b" }])
      expect(b.get<{ application_id: number }>("PRAGMA application_id")!.application_id).toBe(1398231629)
    } finally {
      b.close()
    }
    expect(readdirSync(join(p.dir, "backups"))).toEqual([backupFileName("P0001_vendor_base")])
  })

  test("R-G8: when the backup cannot be written nothing is reverted (backups is a link, a file, or the name is a folder)", () => {
    for (const kind of ["link", "file", "target-folder"] as const) {
      const { db, p } = fx()
      applyProjectMigration(db, p, mig("vendor_base", [entity("vendor", ["vendor.name"])]), CTX)
      insertVendor(db, "vendor:a", "A")
      const elsewhere = join(BASE, `elsewhere-${n}`)
      mkdirSync(elsewhere)
      if (kind === "link") symlinkSync(elsewhere, join(p.dir, "backups"))
      if (kind === "file") writeFileSync(join(p.dir, "backups"), "not a folder")
      if (kind === "target-folder") mkdirSync(join(p.dir, "backups", backupFileName("P0001_vendor_base")), { recursive: true })
      const before = snapshot(db)
      const r = refused(() => revertProjectMigration(db, p, { id: "P0001_vendor_base", acceptDataLoss: true }, CTX))
      expect([kind, r.code, r.details.reason]).toEqual([kind, "DATA_MIGRATION_FAILED", "backup"])
      expect(snapshot(db)).toBe(before)
      expect(db.get<{ c: number }>("SELECT count(*) AS c FROM ent_vendor")!.c).toBe(1)
      expect(readdirSync(elsewhere)).toEqual([])
    }
  })

  test("the newest 5 backups are kept (register 5 #5); other files are not touched", () => {
    const dir = join(BASE, `prune-${++n}`)
    mkdirSync(dir)
    for (let i = 1; i <= 7; i++) {
      const f = join(dir, backupFileName(`P000${i}_step`))
      writeFileSync(f, "x")
      utimesSync(f, 1_700_000_000 + i, 1_700_000_000 + i)
    }
    writeFileSync(join(dir, "notes.txt"), "keep")
    expect(pruneBackups(dir).sort()).toEqual([backupFileName("P0001_step"), backupFileName("P0002_step")])
    expect(readdirSync(dir).sort()).toEqual([...[3, 4, 5, 6, 7].map((i) => backupFileName(`P000${i}_step`)), "notes.txt"].sort())
  })

  test("stored SQL edited outside the tools is refused before anything runs", () => {
    const { db, p } = fx()
    applyProjectMigration(db, p, mig("vendor_base", [entity("vendor", ["vendor.name"])]), CTX)
    db.run(`UPDATE meta_migration SET down_sql = 'DROP TABLE "meta_concept";'`)
    const before = snapshot(db)
    expect(refused(() => revertProjectMigration(db, p, { id: "P0001_vendor_base" }, CTX))).toHave({ code: "DATA_MIGRATION_FAILED", details: { reason: "tampered" } })
    expect(snapshot(db)).toBe(before)
  })

  test("journal and meta_migration must agree", () => {
    const { db, p } = fx()
    applyProjectMigration(db, p, mig("vendor_base", [entity("vendor", ["vendor.name"])]), CTX)
    db.run("DELETE FROM migration WHERE id = 'P0001_vendor_base'")
    expect(refused(() => applyProjectMigration(db, p, mig("product_base", [entity("product", ["product.sku"])]), CTX))).toHave({ code: "DATA_MIGRATION_FAILED", details: { reason: "journal" } })
    expect(refused(() => revertProjectMigration(db, p, { id: "P0001_vendor_base" }, CTX))).toHave({ code: "DATA_MIGRATION_FAILED", details: { reason: "journal" } })
  })
})

describe("G-4a C98: the runner's catalogue parameter", () => {
  test("default catalogue keeps the store rule; the data file's catalogue accepts its own journal", () => {
    const { db, p } = fx()
    applyProjectMigration(db, p, mig("vendor_base", [entity("vendor", ["vendor.name"])]), CTX)
    const opts = CTX as { release: string; now: () => number }
    expect(refused(() => applyMigrations(db, opts, DATA_SYSTEM_MIGRATIONS)).code).toBe("STORE_SCHEMA_NEWER")
    const mm = db.get<{ id: string; up_sql: string }>("SELECT id, up_sql FROM meta_migration")!
    expect(applyMigrations(db, opts, DATA_SYSTEM_MIGRATIONS, [...DATA_SYSTEM_MIGRATIONS, { seq: 1001, id: mm.id, sql: mm.up_sql }])).toEqual([])
  })
})

describe("G-4a createView (DATA_VIEW_INVALID, DATA_VIEW_READS_RAW)", () => {
  bunTest("under bun a view step is refused DATA_QUERY_UNAVAILABLE and nothing is applied", () => {
    const { db, p } = fx()
    const before = snapshot(db)
    const r = refused(() => applyProjectMigration(db, p, mig("vendor_base", [entity("vendor", ["vendor.name"]), { step: "createView", purpose: "vendor_list", description: DESC, select: "SELECT id FROM ent_vendor" }]), CTX))
    expect(r.code).toBe("DATA_QUERY_UNAVAILABLE")
    expect(snapshot(db)).toBe(before)
  })

  nodeTest("a view over a table of the same migration is created from the compiled select; revert drops it", () => {
    const { db, p } = fx()
    const r = applyProjectMigration(db, p, mig("vendor_base", [entity("vendor", ["vendor.name"]), { step: "createView", purpose: "vendor_list", description: DESC, select: "  SELECT id, name FROM ent_vendor WHERE status = 'active' -- aktif saja\n;  " }]), CTX)
    expect(r.objects).toEqual(["ent_vendor", "v_vendor_list"])
    insertVendor(db, "vendor:a", "A")
    expect(db.all("SELECT * FROM v_vendor_list")).toEqual([{ id: "vendor:a", name: "A" }])
    expect(db.get<{ kind: string }>("SELECT kind FROM meta_table WHERE name = 'v_vendor_list'")!.kind).toBe("view")
    const r2 = applyProjectMigration(db, p, mig("vendor_count", [{ step: "createView", purpose: "vendor_count", description: DESC, select: "WITH x AS (SELECT * FROM v_vendor_list) SELECT count(*) AS n FROM x JOIN attr_value ON 1 = 0 UNION ALL SELECT count(*) FROM meta_concept" }]), CTX)
    expect(r2.id).toBe("P0002_vendor_count")
    revertProjectMigration(db, p, { id: "P0002_vendor_count" }, CTX)
    expect(db.get("SELECT name FROM sqlite_master WHERE name = 'v_vendor_count'")).toBe(undefined)
  })

  nodeTest("R-G2/acceptance: a view that reads src_ (directly, in a CTE, a subquery, or through another view) is DATA_VIEW_READS_RAW", () => {
    const { db, p } = fx()
    applyProjectMigration(db, p, mig("vendor_base", [entity("vendor", ["vendor.name"])]), CTX)
    db.exec(`CREATE TABLE src_src1_vendor_list (source_row INTEGER, import_id TEXT, status TEXT, nama TEXT); CREATE VIEW v_hostile AS SELECT nama FROM src_src1_vendor_list;`)
    const before = snapshot(db)
    for (const select of [
      "SELECT nama FROM src_src1_vendor_list",
      "SELECT count(*) FROM src_src1_vendor_list",
      "WITH v_ok AS (SELECT * FROM src_src1_vendor_list) SELECT 1 FROM v_ok",
      "SELECT (SELECT count(*) FROM src_src1_vendor_list) AS n",
      "SELECT id FROM ent_vendor WHERE EXISTS (SELECT 1 FROM src_src1_vendor_list)",
      "SELECT * FROM v_hostile",
      "SELECT id FROM ent_vendor UNION SELECT nama FROM main.src_src1_vendor_list",
    ]) {
      const r = refused(() => applyProjectMigration(db, p, mig("raw_view", [{ step: "createView", purpose: "raw_list", description: DESC, select }]), CTX))
      expect([select, r.code]).toEqual([select, "DATA_VIEW_READS_RAW"])
      expect(r.details.tables).toContain("src_src1_vendor_list")
      expect(snapshot(db)).toBe(before)
    }
  })

  nodeTest("R-G2: a view select that is not one read-only SELECT, or reads outside the mapped layer, is DATA_VIEW_INVALID; nothing runs", () => {
    const { db, p } = fx()
    applyProjectMigration(db, p, mig("vendor_base", [entity("vendor", ["vendor.name"])]), CTX)
    insertVendor(db, "vendor:a", "A")
    const before = snapshot(db)
    const cases: [string, string][] = [
      ["SELECT id FROM ent_vendor; DROP TABLE ent_vendor", "DATA_QUERY_MULTI"],
      ["DELETE FROM ent_vendor", "DATA_QUERY_DENIED"],
      ["EXPLAIN SELECT id FROM ent_vendor", "DATA_QUERY_NOT_READ_ONLY"],
      ["SELECT * FROM pragma_table_info('ent_vendor')", "DATA_QUERY_DENIED"],
      ["SELECT random()", "DATA_QUERY_DENIED"],
      ["SELECT id FROM ent_vendr", "DATA_QUERY_INVALID"],
      ["SELECT id FROM ent_vendor WHERE id = ?", "sqlite"],
      ["SELECT * FROM meta_import", "table"],
      ["SELECT * FROM migration", "table"],
      ["SELECT name FROM sqlite_master", "table"],
      ["", "empty"],
    ]
    for (const [select, cause] of cases) {
      const r = refused(() => applyProjectMigration(db, p, mig("bad_view", [{ step: "createView", purpose: "bad_list", description: DESC, select }]), CTX))
      expect([select, r.code, r.details.cause ?? r.details.reason]).toEqual([select, "DATA_VIEW_INVALID", cause])
      expect(snapshot(db)).toBe(before)
    }
    expect(db.get<{ c: number }>("SELECT count(*) AS c FROM ent_vendor")!.c).toBe(1)
  })
})

describe("G-4a pure rules", () => {
  test("viewMayRead: mapped layer yes, src_ raw, the rest no", () => {
    expect(["ent_a", "rel_a_b", "v_x", "attr_value", "meta_concept", "src_s_d", "meta_import", "migration", "sqlite_master"].map(viewMayRead)).toEqual(["yes", "yes", "yes", "yes", "yes", "raw", "no", "no", "no"])
  })
})
