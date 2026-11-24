/**
 * Swarm 1.3.7 group G row G-4b: promote and demote steps of studio_data_migrate (spec G 3.4, 3.5 row `promote`;
 * register rev 2 section 2.1 row 26, 5 #34; blueprint verification: promote then demote round-trips values,
 * foreign_key_check clean after the rebuild, DATA_PROMOTE_PREMATURE with one source), plus decision C105: the
 * `exclusive` queue turn of DataStoreHost and the `reverted_*` columns of meta_migration.
 *
 * Two lanes, as G-4a: bun (`bun test`) and Node (`node --experimental-strip-types`). Views are Node-only (the select
 * is checked on node:sqlite's guarded connection); under bun a view step is refused DATA_QUERY_UNAVAILABLE.
 * Every file is a real data file made by G-1a's `openDataFile` and G-1b's system migration in the OS temp folder.
 */
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import { resolveDataPath, type DataPath } from "../../src/data-store/data-path.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import { applyProjectMigration, revertProjectMigration, type MigrateContext } from "../../src/data-store/migrate.ts"
import { attrValueField } from "../../src/data-store/migrate-steps.ts"
import type { DataMigrationInput, DataMigrationStep } from "../../src/data-store/types.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect } = T
const nodeTest = (name: string, fn: () => unknown) => (isBun ? test(`[node lane, skipped under bun] ${name}`, () => undefined) : test(name, fn))
const bunTest = (name: string, fn: () => unknown) => (isBun ? test(name, fn) : test(`[bun lane, skipped under node] ${name}`, () => undefined))

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `g4b-${isBun ? "bun" : "node"}-`)))
const SCRATCH = join(BASE, "scratch")
mkdirSync(SCRATCH)
let n = 0
const AT = "2026-11-24T10:00:00.000Z"
const CTX: MigrateContext = { mission: "2026-11-24_m", row: "S3", release: "1.3.7-test", now: () => Date.parse(AT), scratchDir: SCRATCH }
const REVERT: MigrateContext = { ...CTX, mission: "2026-11-24_r", row: "S7", now: () => Date.parse("2026-11-24T11:00:00.000Z") }
const DESC = "Daftar vendor yang memasok perangkat untuk proyek ini."
const MDESC = "Migrasi uji untuk tabel entitas proyek."

function concept(db: SqliteDb, id: string, type: string, unit: string | null = null): void {
  const [entity, attribute] = id.split(".")
  db.run(
    `INSERT INTO meta_concept (id, entity, attribute, term, type, unit, description, promoted, status, mission, mission_row, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'active', 'm', 'S1', ?, ?)`,
    [id, entity!, attribute!, attribute!, type, unit, "Konsep uji yang menjelaskan atribut ini dengan cukup panjang.", AT, AT],
  )
}

const entity = (name: string, key: string[]): DataMigrationStep => ({ step: "createEntity", entity: name, naturalKey: key, description: DESC })
const promote = (c: string): DataMigrationStep => ({ step: "promote", concept: c })
const view = (purpose: string, select: string): DataMigrationStep => ({ step: "createView", purpose, description: "Tampilan uji atas tabel entitas vendor proyek.", select })
const mig = (name: string, steps: DataMigrationStep[]) => ({ name, description: MDESC, steps }) as DataMigrationInput

interface Fx {
  db: SqliteDb
  p: DataPath
}

/** A data file with ent_product, ent_vendor, rel_product_vendor (P0001), three vendors, two products, two relations. */
function fx(extraSteps: DataMigrationStep[] = []): Fx {
  const root = join(BASE, `s${++n}`)
  const project = join(root, "proj")
  mkdirSync(project, { recursive: true })
  const p = resolveDataPath(project, root)
  const r = openDataFile(p, { create: true })
  if ("missing" in r) throw new Error("expected a file")
  const db = r.db
  applySystemMigrations(db, CTX as { release: string; now: () => number })
  concept(db, "product.sku", "text")
  concept(db, "vendor.name", "text")
  concept(db, "vendor.country", "text")
  concept(db, "vendor.city", "text")
  concept(db, "vendor.unit_price", "money", "IDR")
  concept(db, "vendor.is_certified", "boolean")
  concept(db, "vendor.headcount", "integer")
  concept(db, "vendor.tier", "enum:gold|silver")
  concept(db, "vendor.product_id", "ref:product")
  applyProjectMigration(
    db,
    p,
    mig("base", [entity("product", ["product.sku"]), entity("vendor", ["vendor.name"]), { step: "createRelation", a: "vendor", b: "product", description: DESC }, { step: "addIndex", table: "ent_vendor", columns: ["created_at"] }, ...extraSteps]),
    CTX,
  )
  const row = (t: string, id: string, k: string, v: string) => db.run(`INSERT INTO ${t} (id, ${k}, source_ref, mission, mission_row, created_at, updated_at) VALUES (?, ?, 'SRC-1#p=1', 'm', 'S4', ?, ?)`, [id, v, AT, AT])
  row("ent_product", "product:cam-1", "sku", "CAM1")
  row("ent_product", "product:nvr-1", "sku", "NVR1")
  row("ent_vendor", "vendor:acme", "name", "Acme")
  row("ent_vendor", "vendor:bolt", "name", "Bolt")
  row("ent_vendor", "vendor:cora", "name", "Cora")
  for (const [id, pr, v] of [
    ["pv-1", "product:cam-1", "vendor:acme"],
    ["pv-2", "product:nvr-1", "vendor:bolt"],
  ]) {
    db.run(`INSERT INTO rel_product_vendor (id, product_id, vendor_id, source_ref, mission, mission_row, created_at, updated_at) VALUES (?, ?, ?, 'SRC-1', 'm', 'S4', ?, ?)`, [id!, pr!, v!, AT, AT])
  }
  return { db, p }
}

interface Av {
  text?: string | null
  num?: number | null
  unit?: string | null
  src: string
  status?: "active" | "obsolete" | "candidate"
  note?: string | null
}
function av(db: SqliteDb, id: string, entityId: string, conceptId: string, v: Av): void {
  db.run(
    `INSERT INTO attr_value (id, entity, entity_id, concept_id, value_text, value_num, unit, source_ref, note, mission, mission_row, created_at, updated_at, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'm', 'S5', ?, ?, ?)`,
    [id, conceptId.split(".")[0]!, entityId, conceptId, v.text ?? null, v.num ?? null, v.unit ?? null, v.src, v.note ?? null, AT, AT, v.status ?? "active"],
  )
}

/** Values of every concept the round trip promotes, from two sources each, plus candidate and obsolete rows. */
function seedValues(db: SqliteDb): void {
  av(db, "a1", "vendor:acme", "vendor.country", { text: "CN", src: "SRC-1#p=1" })
  av(db, "a2", "vendor:bolt", "vendor.country", { text: "ID", src: "SRC-2#line=3", note: "dicek manual" })
  av(db, "a3", "vendor:acme", "vendor.country", { text: "TW", src: "SRC-3", status: "candidate" })
  av(db, "a4", "vendor:bolt", "vendor.country", { text: "SG", src: "SRC-1", status: "obsolete", note: "nilai lama" })
  av(db, "p1", "vendor:acme", "vendor.unit_price", { num: 1500000, unit: "IDR", src: "SRC-1" })
  av(db, "p2", "vendor:bolt", "vendor.unit_price", { num: 2500000.5, src: "SRC-2" })
  av(db, "c1", "vendor:acme", "vendor.is_certified", { text: "1", src: "SRC-1" })
  av(db, "c2", "vendor:cora", "vendor.is_certified", { text: "0", src: "SRC-2" })
  av(db, "h1", "vendor:acme", "vendor.headcount", { num: 120, src: "SRC-1" })
  av(db, "h2", "vendor:bolt", "vendor.headcount", { num: 45, src: "SRC-2" })
  av(db, "t1", "vendor:acme", "vendor.tier", { text: "gold", src: "SRC-1" })
  av(db, "t2", "vendor:bolt", "vendor.tier", { text: "silver", src: "SRC-2" })
  av(db, "r1", "vendor:acme", "vendor.product_id", { text: "product:cam-1", src: "SRC-1" })
  av(db, "r2", "vendor:bolt", "vendor.product_id", { text: "product:nvr-1", src: "SRC-2" })
}

const ALL = ["vendor.country", "vendor.unit_price", "vendor.is_certified", "vendor.headcount", "vendor.tier", "vendor.product_id"]

/** attr_value without `updated_at` (a status change is a change; the values must come back exactly). */
const attrSnap = (db: SqliteDb) => JSON.stringify(db.all(`SELECT id, entity, entity_id, concept_id, value_text, value_num, unit, source_ref, note, mission, mission_row, created_at, status FROM attr_value ORDER BY id`))
const schemaSnap = (db: SqliteDb) => JSON.stringify(db.all(`SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name`))
const rowsOf = (db: SqliteDb, t: string) => JSON.stringify(db.all(`SELECT * FROM "${t}" ORDER BY id`))
const promotedFlags = (db: SqliteDb) => db.all<{ id: string; promoted: number }>(`SELECT id, promoted FROM meta_concept ORDER BY id`).map((r) => `${r.id}=${r.promoted}`)
/** Everything a refused call must leave as it was. */
const snapshot = (db: SqliteDb) => JSON.stringify({ s: schemaSnap(db), a: attrSnap(db), u: db.all(`SELECT updated_at FROM attr_value ORDER BY id`), c: promotedFlags(db), m: db.all(`SELECT * FROM meta_migration ORDER BY rowid`), j: db.all(`SELECT id FROM migration ORDER BY id`), v: db.get(`PRAGMA user_version`) })

function refused(fn: () => unknown): { code?: string; message: string; details: Record<string, unknown> } {
  try {
    fn()
  } catch (e) {
    const x = e as { code?: string; message: string; details?: Record<string, unknown> }
    return { code: x.code, message: x.message, details: x.details ?? {} }
  }
  throw new Error("expected a refusal")
}

async function rejection(p: Promise<unknown>): Promise<{ code?: string; message: string }> {
  try {
    await p
  } catch (e) {
    return e as { code?: string; message: string }
  }
  throw new Error("expected a rejection")
}

describe("G-4b promote then demote round-trips values exactly", () => {
  test("six concept types become typed columns, the copied rows turn obsolete with a note; revert restores attr_value, schema and rows", () => {
    const { db, p } = fx()
    seedValues(db)
    const attrBefore = attrSnap(db)
    const schemaBefore = schemaSnap(db)
    const vendorsBefore = rowsOf(db, "ent_vendor")
    const relBefore = rowsOf(db, "rel_product_vendor")

    const r = applyProjectMigration(db, p, mig("promote_all", ALL.map(promote)), CTX)
    expect(r).toEqual({ id: "P0002_promote_all", action: "applied", schemaVersion: 3, objects: [] })
    const cols = db.all<{ name: string; type: string }>(`SELECT name, type FROM pragma_table_info('ent_vendor')`)
    expect(cols.slice(-6)).toEqual([
      { name: "country", type: "TEXT" },
      { name: "unit_price", type: "NUMERIC" },
      { name: "is_certified", type: "INTEGER" },
      { name: "headcount", type: "INTEGER" },
      { name: "tier", type: "TEXT" },
      { name: "product_id", type: "TEXT" },
    ])
    expect(db.all(`SELECT id, country, unit_price, is_certified, headcount, tier, product_id FROM ent_vendor ORDER BY id`)).toEqual([
      { id: "vendor:acme", country: "CN", unit_price: 1500000, is_certified: 1, headcount: 120, tier: "gold", product_id: "product:cam-1" },
      { id: "vendor:bolt", country: "ID", unit_price: 2500000.5, is_certified: null, headcount: 45, tier: "silver", product_id: "product:nvr-1" },
      { id: "vendor:cora", country: null, unit_price: null, is_certified: 0, headcount: null, tier: null, product_id: null },
    ])
    const mark = `promoted:P0002_promote_all@${AT}`
    const st = db.all<{ id: string; status: string; note: string | null }>(`SELECT id, status, note FROM attr_value ORDER BY id`)
    expect(st).toEqual([
      { id: "a1", status: "obsolete", note: mark },
      { id: "a2", status: "obsolete", note: `${mark}\ndicek manual` },
      { id: "a3", status: "candidate", note: null },
      { id: "a4", status: "obsolete", note: "nilai lama" },
      ...["c1", "c2", "h1", "h2", "p1", "p2", "r1", "r2", "t1", "t2"].map((id) => ({ id, status: "obsolete", note: mark })),
    ])
    expect(promotedFlags(db).filter((f) => f.endsWith("=1"))).toEqual(ALL.map((c) => `${c}=1`).sort())
    expect(db.all("PRAGMA foreign_key_check")).toEqual([])
    expect(db.all(`SELECT "table", "from", "to" FROM pragma_foreign_key_list('ent_vendor')`)).toEqual([{ table: "ent_product", from: "product_id", to: "id" }])
    // the promoted ref column is a real foreign key
    expect(refused(() => db.run(`UPDATE ent_vendor SET product_id = 'product:none' WHERE id = 'vendor:cora'`)).message).toMatch(/FOREIGN KEY/)
    const mm = db.get<{ down_sql: string; down_loss_sql: string | null }>(`SELECT down_sql, down_loss_sql FROM meta_migration WHERE id = 'P0002_promote_all'`)!
    expect(mm.down_loss_sql).toBe(null)
    expect(mm.down_sql).toContain(`ALTER TABLE "ent_vendor__demote" RENAME TO "ent_vendor";`)

    const back = revertProjectMigration(db, p, { id: "P0002_promote_all" }, REVERT)
    expect(back).toEqual({ id: "P0002_promote_all", action: "reverted", schemaVersion: 2, objects: [] })
    expect(attrSnap(db)).toBe(attrBefore)
    expect(schemaSnap(db)).toBe(schemaBefore)
    expect(rowsOf(db, "ent_vendor")).toBe(vendorsBefore)
    expect(rowsOf(db, "rel_product_vendor")).toBe(relBefore)
    expect(promotedFlags(db).filter((f) => f.endsWith("=1"))).toEqual([])
    expect(db.all("PRAGMA foreign_key_check")).toEqual([])
    expect(db.get<{ foreign_keys: number }>("PRAGMA foreign_keys")!.foreign_keys).toBe(1)
    // the rebuilt table keeps its rules: no DELETE trigger, index, foreign keys of rel_ pointing at it
    expect(refused(() => db.run("DELETE FROM ent_vendor")).message).toMatch(/no delete on ent_vendor/)
    expect(refused(() => db.run(`INSERT INTO rel_product_vendor (id, product_id, vendor_id, source_ref, mission, mission_row, created_at, updated_at) VALUES ('pv-9', 'product:cam-1', 'vendor:none', 'S', 'm', 'r', ?, ?)`, [AT, AT])).message).toMatch(/FOREIGN KEY/)
    // C105: the record names who reverted it
    expect(db.get(`SELECT status, mission, mission_row, reverted_mission, reverted_mission_row, reverted_at FROM meta_migration WHERE id = 'P0002_promote_all'`)).toEqual({
      status: "obsolete",
      mission: "2026-11-24_m",
      mission_row: "S3",
      reverted_mission: "2026-11-24_r",
      reverted_mission_row: "S7",
      reverted_at: "2026-11-24T11:00:00.000Z",
    })
    // promote again after the revert: the number is reused and the values move again
    const again = applyProjectMigration(db, p, mig("promote_all", ALL.map(promote)), CTX)
    expect(again.id).toBe("P0002_promote_all")
    expect(db.get(`SELECT country FROM ent_vendor WHERE id = 'vendor:bolt'`)).toEqual({ country: "ID" })
    revertProjectMigration(db, p, { id: "P0002_promote_all" }, REVERT)
    expect(attrSnap(db)).toBe(attrBefore)
    expect(schemaSnap(db)).toBe(schemaBefore)
  })

  test("a value written to the column after the promote goes back as a new active row; the old copy stays obsolete", () => {
    const { db, p } = fx()
    seedValues(db)
    applyProjectMigration(db, p, mig("country_col", [promote("vendor.country")]), CTX)
    db.run(`UPDATE ent_vendor SET country = 'JP' WHERE id = 'vendor:acme'`)
    db.run(`UPDATE ent_vendor SET country = 'MY' WHERE id = 'vendor:cora'`)
    revertProjectMigration(db, p, { id: "P0002_country_col" }, REVERT)
    const rows = db.all<{ id: string; entity_id: string; value_text: string; status: string; note: string | null; source_ref: string; mission_row: string }>(
      `SELECT id, entity_id, value_text, status, note, source_ref, mission_row FROM attr_value WHERE concept_id = 'vendor.country' ORDER BY entity_id, status, value_text`,
    )
    const mark = `promoted:P0002_country_col@${AT}`
    expect(rows.map(({ id, ...r }) => ({ ...r, id: id.startsWith("demoted:") ? "demoted" : id }))).toEqual([
      { entity_id: "vendor:acme", value_text: "JP", status: "active", note: "demoted:P0002_country_col", source_ref: "SRC-1#p=1", mission_row: "S4", id: "demoted" },
      { entity_id: "vendor:acme", value_text: "TW", status: "candidate", note: null, source_ref: "SRC-3", mission_row: "S5", id: "a3" },
      { entity_id: "vendor:acme", value_text: "CN", status: "obsolete", note: mark, source_ref: "SRC-1#p=1", mission_row: "S5", id: "a1" },
      { entity_id: "vendor:bolt", value_text: "ID", status: "active", note: "dicek manual", source_ref: "SRC-2#line=3", mission_row: "S5", id: "a2" },
      { entity_id: "vendor:bolt", value_text: "SG", status: "obsolete", note: "nilai lama", source_ref: "SRC-1", mission_row: "S5", id: "a4" },
      { entity_id: "vendor:cora", value_text: "MY", status: "active", note: "demoted:P0002_country_col", source_ref: "SRC-1#p=1", mission_row: "S4", id: "demoted" },
    ])
    expect(db.get<{ n: number }>(`SELECT count(*) AS n FROM (SELECT entity_id FROM attr_value WHERE concept_id = 'vendor.country' AND status = 'active' GROUP BY entity_id HAVING count(*) > 1)`)!.n).toBe(0)
    expect(db.all("PRAGMA foreign_key_check")).toEqual([])
  })

  test("a demote with a numeric value written after the promote keeps the concept's unit in value_num", () => {
    const { db, p } = fx()
    seedValues(db)
    applyProjectMigration(db, p, mig("price_col", [promote("vendor.unit_price"), promote("vendor.is_certified")]), CTX)
    db.run(`UPDATE ent_vendor SET unit_price = 990, is_certified = 1 WHERE id = 'vendor:cora'`)
    revertProjectMigration(db, p, { id: "P0002_price_col" }, REVERT)
    expect(db.all(`SELECT concept_id, value_text, value_num, unit FROM attr_value WHERE entity_id = 'vendor:cora' AND status = 'active' ORDER BY concept_id`)).toEqual([
      { concept_id: "vendor.is_certified", value_text: "1", value_num: null, unit: null },
      { concept_id: "vendor.unit_price", value_text: null, value_num: 990, unit: "IDR" },
    ])
    expect([attrValueField("money"), attrValueField("integer"), attrValueField("boolean"), attrValueField("ref:product")]).toEqual(["value_num", "value_num", "value_text", "value_text"])
  })

  // G-FIX1 (C115, 5b-I2): the demote id carries the concept id, so two concepts demoted for one entity row in the same
  // millisecond cannot collide. The time part is blanked here, which is exactly the same-millisecond case.
  test("demote ids of two concepts for one entity row stay unique with the time part removed", () => {
    const { db, p } = fx()
    seedValues(db)
    applyProjectMigration(db, p, mig("price_col", [promote("vendor.unit_price"), promote("vendor.is_certified")]), CTX)
    db.run(`UPDATE ent_vendor SET unit_price = 990, is_certified = 1 WHERE id = 'vendor:cora'`)
    revertProjectMigration(db, p, { id: "P0002_price_col" }, REVERT)
    const ids = db.all<{ id: string; concept_id: string; entity_id: string }>(`SELECT id, concept_id, entity_id FROM attr_value WHERE id LIKE 'demoted:%' ORDER BY id`)
    expect(ids.length).toBe(2)
    const timeless = ids.map((r) => r.id.replace(/@[0-9TZ.]+:/, "@:"))
    expect(new Set(timeless).size).toBe(ids.length)
    for (const r of ids) expect(r.id).toContain(`:${r.concept_id}:${r.entity_id}`)
  })

  test("two promotes on one table with an index on the first column and a new entity in between, then revert: schema as before", () => {
    const { db, p } = fx()
    seedValues(db)
    av(db, "x1", "vendor:acme", "vendor.city", { text: "Shenzhen", src: "SRC-1" })
    av(db, "x2", "vendor:bolt", "vendor.city", { text: "Jakarta", src: "SRC-2" })
    concept(db, "site.code", "text")
    const before = schemaSnap(db)
    const attrBefore = attrSnap(db)
    applyProjectMigration(db, p, mig("site_base", [promote("vendor.city"), { step: "addIndex", table: "ent_vendor", columns: ["city"] }, entity("site", ["site.code"]), promote("vendor.tier")]), CTX)
    expect(db.all<{ name: string }>(`SELECT name FROM pragma_table_info('ent_vendor')`).map((c) => c.name).slice(-2)).toEqual(["city", "tier"])
    expect(db.get(`SELECT name FROM sqlite_master WHERE name = 'ent_vendor_city_idx'`)).toBeTruthy()
    revertProjectMigration(db, p, { id: "P0002_site_base" }, REVERT)
    expect(schemaSnap(db)).toBe(before)
    expect(attrSnap(db)).toBe(attrBefore)
  })
})

describe("G-4b DATA_PROMOTE_PREMATURE and value refusals: nothing is written", () => {
  test("values from one source (two locators of one register id) are DATA_PROMOTE_PREMATURE; a second source lifts it", () => {
    const { db, p } = fx()
    av(db, "x1", "vendor:acme", "vendor.city", { text: "Shenzhen", src: "SRC-1#p=1" })
    av(db, "x2", "vendor:bolt", "vendor.city", { text: "Jakarta", src: "SRC-1#p=9" })
    av(db, "x3", "vendor:cora", "vendor.city", { text: "Bandung", src: "SRC-1", status: "obsolete" })
    const before = snapshot(db)
    const r = refused(() => applyProjectMigration(db, p, mig("city_col", [promote("vendor.city")]), CTX))
    expect([r.code, r.details.sources, r.details.concept, r.details.step]).toEqual(["DATA_PROMOTE_PREMATURE", 1, "vendor.city", 0])
    expect(snapshot(db)).toBe(before)
    // no values at all: zero sources
    expect(refused(() => applyProjectMigration(db, p, mig("tier_col", [promote("vendor.tier")]), CTX)).code).toBe("DATA_PROMOTE_PREMATURE")
    // a candidate from another source counts as a second source
    av(db, "x4", "vendor:acme", "vendor.city", { text: "Shenzen", src: "SRC-2#p=1", status: "candidate" })
    expect(applyProjectMigration(db, p, mig("city_col", [promote("vendor.city")]), CTX).id).toBe("P0002_city_col")
  })

  test("several active values, values without an entity row, another unit, a value off its type, a taken column: refused", () => {
    const { db, p } = fx()
    seedValues(db)
    av(db, "s1", "vendor:acme", "vendor.city", { text: "Shenzhen", src: "SRC-1" })
    av(db, "s2", "vendor:acme", "vendor.city", { text: "Shenzen", src: "SRC-2" })
    av(db, "o1", "vendor:ghost", "vendor.tier", { text: "gold", src: "SRC-3" })
    av(db, "u1", "vendor:cora", "vendor.unit_price", { num: 7, unit: "USD", src: "SRC-3" })
    av(db, "e1", "vendor:cora", "vendor.headcount", { num: 7.5, src: "SRC-3" })
    av(db, "e2", "vendor:cora", "vendor.product_id", { text: "product:none", src: "SRC-3" })
    const before = snapshot(db)
    const cases: [DataMigrationInput, string, unknown][] = [
      [mig("x", [promote("vendor.city")]), "DATA_MIGRATION_FAILED", "several-active"],
      [mig("x", [promote("vendor.tier")]), "DATA_MIGRATION_FAILED", "orphan-values"],
      [mig("x", [promote("vendor.unit_price")]), "DATA_MIGRATION_FAILED", "unit"],
      [mig("x", [promote("vendor.headcount")]), "DATA_TYPE_INVALID", undefined],
      [mig("x", [promote("vendor.product_id")]), "DATA_TYPE_INVALID", undefined],
      [mig("x", [promote("vendor.name")]), "DATA_NAME_TAKEN", undefined],
      [mig("x", [promote("vendor.country"), promote("vendor.country")]), "DATA_NAME_TAKEN", "promoted"],
      [mig("x", [promote("vendor.nickname")]), "DATA_CONCEPT_UNKNOWN", undefined],
      [mig("x", [promote("Vendor.country")]), "DATA_NAME_INVALID", "pattern"],
      [mig("x", [promote("warehouse.code")]), "DATA_CONCEPT_UNKNOWN", undefined],
    ]
    for (const [input, code, reason] of cases) {
      const r = refused(() => applyProjectMigration(db, p, input, CTX))
      expect([JSON.stringify(input.steps), r.code, r.details.reason]).toEqual([JSON.stringify(input.steps), code, reason])
      // R-G11: counts, never the values
      expect(JSON.stringify(r.details)).not.toMatch(/Shenzhen|ghost|USD|7\.5|product:none/)
    }
    expect(snapshot(db)).toBe(before)
    // already promoted in an earlier migration
    applyProjectMigration(db, p, mig("country_col", [promote("vendor.country")]), CTX)
    const r =refused(() => applyProjectMigration(db, p, mig("again", [promote("vendor.country")]), CTX))
    expect([r.code, r.details.reason]).toEqual(["DATA_NAME_TAKEN", "promoted"])
  })

  bunTest("under bun a view that would lift DATA_PROMOTE_PREMATURE is DATA_QUERY_UNAVAILABLE; nothing applied", () => {
    const { db, p } = fx()
    av(db, "x1", "vendor:acme", "vendor.city", { text: "Shenzhen", src: "SRC-1" })
    const before = snapshot(db)
    expect(refused(() => applyProjectMigration(db, p, mig("city_view", [promote("vendor.city"), view("vendor_city", "SELECT id, city FROM ent_vendor")]), CTX)).code).toBe("DATA_QUERY_UNAVAILABLE")
    expect(snapshot(db)).toBe(before)
  })
})

describe("G-4b views (node lane): the read lifts the one-source rule; views survive the rebuild", () => {
  nodeTest("a createView of the same migration that reads the column lifts DATA_PROMOTE_PREMATURE; one that does not, or that comes first, does not", () => {
    const { db, p } = fx()
    av(db, "x1", "vendor:acme", "vendor.city", { text: "Shenzhen", src: "SRC-1" })
    const before = snapshot(db)
    expect(refused(() => applyProjectMigration(db, p, mig("city_view", [promote("vendor.city"), view("vendor_name", "SELECT id, name FROM ent_vendor")]), CTX)).code).toBe("DATA_PROMOTE_PREMATURE")
    expect(refused(() => applyProjectMigration(db, p, mig("city_view", [view("vendor_name", "SELECT id, name FROM ent_vendor"), promote("vendor.city")]), CTX)).code).toBe("DATA_PROMOTE_PREMATURE")
    expect(snapshot(db)).toBe(before)
    const r = applyProjectMigration(db, p, mig("city_view", [promote("vendor.city"), view("vendor_city", "SELECT v.id, v.city FROM ent_vendor AS v")]), CTX)
    expect(r.objects).toEqual(["v_vendor_city"])
    expect(db.all(`SELECT * FROM v_vendor_city ORDER BY id`)).toEqual([
      { id: "vendor:acme", city: "Shenzhen" },
      { id: "vendor:bolt", city: null },
      { id: "vendor:cora", city: null },
    ])
    revertProjectMigration(db, p, { id: "P0002_city_view" }, REVERT)
    expect(snapshot(db).length).toBeGreaterThan(0)
    expect(schemaSnap(db)).toBe(JSON.parse(before).s)
    expect(attrSnap(db)).toBe(JSON.parse(before).a)
  })

  nodeTest("a promote on an entity created in the same migration, read by a view of it, reverts to the schema before", () => {
    const { db, p } = fx()
    concept(db, "site.code", "text")
    concept(db, "site.region", "text")
    const before = schemaSnap(db)
    applyProjectMigration(db, p, mig("site_base", [entity("site", ["site.code"]), promote("site.region"), view("site_region", "SELECT code, region FROM ent_site")]), CTX)
    expect(db.all<{ name: string }>(`SELECT name FROM pragma_table_info('ent_site')`).map((c) => c.name)).toContain("region")
    revertProjectMigration(db, p, { id: "P0002_site_base" }, REVERT)
    expect(schemaSnap(db)).toBe(before)
  })

  nodeTest("views of earlier migrations over the rebuilt table are dropped and re-created with the same text", () => {
    const { db, p } = fx([view("vendor_list", "SELECT v.id, v.name, pv.product_id FROM ent_vendor AS v LEFT JOIN rel_product_vendor AS pv ON pv.vendor_id = v.id")])
    applyProjectMigration(db, p, mig("vendor_more", [view("vendor_count", "SELECT count(*) AS n FROM v_vendor_list")]), CTX)
    seedValues(db)
    const before = schemaSnap(db)
    const attrBefore = attrSnap(db)
    applyProjectMigration(db, p, mig("country_col", [promote("vendor.country"), promote("vendor.product_id")]), CTX)
    revertProjectMigration(db, p, { id: "P0003_country_col" }, REVERT)
    expect(schemaSnap(db)).toBe(before)
    expect(attrSnap(db)).toBe(attrBefore)
    expect(db.all(`SELECT * FROM v_vendor_count`)).toEqual([{ n: 3 }])
    expect(db.all("PRAGMA foreign_key_check")).toEqual([])
  })
})

describe("C105: DataStoreHost.exclusive, a queue turn without BEGIN", () => {
  function hostFx(opts: ConstructorParameters<typeof DataStoreHost>[0] = {}): { host: DataStoreHost; p: DataPath } {
    const root = join(BASE, `h${++n}`)
    const project = join(root, "proj")
    mkdirSync(project, { recursive: true })
    const p = resolveDataPath(project, root)
    const host = new DataStoreHost(opts)
    host.open(p, { create: true }, { mission: "2026-11-24_m" })
    return { host, p }
  }

  test("the job runs outside a transaction (it may BEGIN itself, VACUUM INTO works), then the WAL is checkpointed", async () => {
    const { host, p } = hostFx()
    await host.exclusive(p, (db) => applySystemMigrations(db, CTX as { release: string; now: () => number }), { mission: "2026-11-24_m", row: "S3" })
    const r = await host.exclusive(p, (db) => {
      db.exec("BEGIN IMMEDIATE")
      db.exec("PRAGMA user_version = 1")
      db.exec("COMMIT")
      db.exec(`VACUUM INTO '${join(SCRATCH, `vac-${n}.sqlite`).replaceAll("'", "''")}'`)
      return "done"
    })
    expect(r).toEqual({ value: "done", checkpointed: true })
    // write still wraps its job in a transaction: a nested BEGIN fails there (G-FIX3, C120: the SQLite error is the
    // named DATA_FILE_INVALID with the statement kind; the SQLite text stays in the host log)
    const nested = (await rejection(host.write(p, (db) => db.exec("BEGIN IMMEDIATE")))) as { code?: string; details?: Record<string, unknown> }
    expect([nested.code, nested.details?.statement]).toEqual(["DATA_FILE_INVALID", "begin"])
    host.closeAll()
  })

  test("a job that throws with its own transaction open is rolled back; the next turn runs", async () => {
    const { host, p } = hostFx()
    await host.exclusive(p, (db) => applySystemMigrations(db, CTX as { release: string; now: () => number }))
    const fail = host.exclusive(p, (db) => {
      db.exec("BEGIN IMMEDIATE")
      db.exec("PRAGMA user_version = 42")
      throw new Error("boom")
    })
    expect((await rejection(fail)).message).toBe("boom")
    const v = await host.exclusive(p, (db) => Number(db.get<{ user_version: number }>("PRAGMA user_version")!.user_version))
    expect(v.value).toBe(1)
    host.closeAll()
  })

  test("turns are serial with write turns on the same file", async () => {
    const { host, p } = hostFx()
    await host.exclusive(p, (db) => applySystemMigrations(db, CTX as { release: string; now: () => number }))
    const order: string[] = []
    const a = host.write(p, () => order.push("w1"))
    const b = host.exclusive(p, () => order.push("x"))
    const c = host.write(p, () => order.push("w2"))
    await Promise.all([a, b, c])
    expect(order).toEqual(["w1", "x", "w2"])
    host.closeAll()
  })

  test("a migration through exclusive: another writer past busy_timeout is DATA_BUSY and nothing is applied", async () => {
    const { host, p } = hostFx({ busyTimeoutMs: 50 })
    await host.exclusive(p, (db) => applySystemMigrations(db, CTX as { release: string; now: () => number }))
    await host.write(p, (db) => concept(db, "vendor.name", "text"))
    const other = openSqlite(p.file)
    other.exec("PRAGMA busy_timeout = 50")
    other.exec("BEGIN IMMEDIATE")
    try {
      const job = host.exclusive(p, (db) => applyProjectMigration(db, p, mig("vendor_base", [entity("vendor", ["vendor.name"])]), CTX), { mission: "2026-11-24_m", row: "S3" })
      expect((await rejection(job)).code).toBe("DATA_BUSY")
    } finally {
      other.exec("ROLLBACK")
      other.close()
    }
    const ok = await host.exclusive(p, (db) => applyProjectMigration(db, p, mig("vendor_base", [entity("vendor", ["vendor.name"])]), CTX), { mission: "2026-11-24_m", row: "S3" })
    expect(ok.value.id).toBe("P0001_vendor_base")
    expect(ok.checkpointed).toBe(true)
    host.closeAll()
  })
})
