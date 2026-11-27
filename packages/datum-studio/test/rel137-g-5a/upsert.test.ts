/**
 * Swarm 1.3.7 group G row G-5a: `studio_data_upsert` core (spec G 3.4, 3.6 lines 181-187, 4.1, 4.3; register rev 2
 * sections 2.1 rows 12, 19, 38, 41, 3.1 rows 1 and 14, 4, 5 #36 #37 #41 #42; delta collection rule 3.2, 3.3, 4.3; delta
 * conflict findings F-1, F-2).
 *
 * Verification (blueprint rev 3b): no row count ever decreases; each call writes one `meta_upsert` row with token
 * `data:upsert:U-NNNNNN` and a `data-log:` line; a missing natural key is counted in `skipped.noKey`;
 * `DATA_SOURCE_REF_INVALID`; plus `DATA_ENTITY_UNKNOWN`, `DATA_MAPPING_MISSING`, `DATA_TYPE_INVALID`, promoted columns
 * versus `attr_value`, obsolete marks, 5 000-row batches with a resume cursor (seams), and the G-14b evidence reader
 * accepting the token.
 *
 * Runs under bun (`bun test`) and Node (`node --experimental-strip-types`). Fixtures live in the OS temp folder only.
 */
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import type { MissionPathDeps } from "../../src/data-store/data-path.ts"
import { ProjectDataEvidence } from "../../src/data-store/data-evidence.ts"
import { importData } from "../../src/data-store/import-core.ts"
import { applyProjectMigration, type MigrateContext } from "../../src/data-store/migrate.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import { NO_CONFLICT_HOOKS, upsertData, type UpsertConflictHooks, type UpsertDeps } from "../../src/data-store/upsert.ts"
import { checkSourceRef, entityRowId, keySlug, parseUpsertCursor, upsertLogLine } from "../../src/data-store/upsert-values.ts"
import { UPSERT_BATCH_ROWS, UPSERT_CALL_MAX_MS, UPSERT_RECORDS_MAX } from "../../src/data-store/constants.ts"
import type { DataMigrationStep, DataUpsertInput } from "../../src/data-store/types.ts"
import { dataEvidenceRef } from "../../src/store/mission/output-target.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test } = T
/** The keys of `expected` picked from `actual`, recursively (the Node harness has no toMatchObject; as G-4a's test). */
function sub(actual: unknown, expected: unknown): unknown {
  if (expected === null || typeof expected !== "object" || actual === null || typeof actual !== "object") return actual
  return Object.fromEntries(Object.keys(expected).map((k) => [k, sub((actual as Record<string, unknown>)[k], (expected as Record<string, unknown>)[k])]))
}
const expect = (actual: unknown) => Object.assign(T.expect(actual), { toMatchObject: (expected: unknown) => T.expect(sub(actual, expected)).toEqual(expected) })

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `g5a-${isBun ? "bun" : "node"}-`)))
const M = "2026-11-24_g5a"
const ROW = "S4-2"
const AT = "2026-11-24T10:00:00.000Z"
const DESC = "Daftar vendor yang memasok perangkat untuk proyek ini."
let n = 0

interface Fx {
  proj: string
  deps: MissionPathDeps
  host: DataStoreHost
  logs: { level: string; context: Record<string, unknown> }[]
  up: (i: Partial<DataUpsertInput>, extra?: Partial<UpsertDeps>) => ReturnType<typeof upsertData>
  q: <R = Record<string, unknown>>(sql: string, p?: (string | number)[]) => R[]
  migrate: (name: string, steps: DataMigrationStep[]) => void
}

const entity = (name: string, key: string[]): DataMigrationStep => ({ step: "createEntity", entity: name, naturalKey: key, description: DESC })

/** A project with its database, three sources, concepts of vendor and product, and both entity tables. */
async function fixture(o: { db?: boolean } = {}): Promise<Fx> {
  const root = join(BASE, `s${++n}`)
  const proj = join(root, "proj")
  mkdirSync(proj, { recursive: true })
  const deps: MissionPathDeps = { projectDirOf: (m) => (m === M ? proj : undefined), fileRoot: root }
  const host = new DataStoreHost()
  const scratch = join(root, "scratch")
  mkdirSync(scratch)
  const ctx: MigrateContext = { mission: M, row: "S3", release: "1.3.7-test", now: () => Date.UTC(2026, 10, 24, 9, 0, 0), scratchDir: scratch }
  const migrate: Fx["migrate"] = (name, steps) =>
    host.readMission(M, deps, (db) => applyProjectMigration(db, host.pathFor(M, deps), { name, description: "Migrasi uji untuk tabel entitas proyek.", steps }, ctx))
  if (o.db !== false) {
    host.openMission(M, deps, { create: true })
    host.readMission(M, deps, (db) => applySystemMigrations(db, { release: "1.3.7-test", now: () => 1_764_000_000_000 }))
    await host.writeMission(M, deps, (db) => {
      for (const id of ["SRC-013", "SRC-021", "SRC-030"]) {
        db.run(`INSERT INTO "meta_source" ("id", "path", "sha256", "register_line", "status", "mission", "mission_row", "created_at", "updated_at") VALUES (?, ?, ?, 3, 'active', ?, NULL, ?, ?)`, [
          id,
          `sources/${id}.csv`,
          "b".repeat(64),
          M,
          AT,
          AT,
        ])
      }
      const concept = (id: string, type: string, unit: string | null = null) => {
        const [e, a] = id.split(".")
        db.run(
          `INSERT INTO meta_concept (id, entity, attribute, term, type, unit, description, promoted, status, mission, mission_row, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'active', ?, 'S2', ?, ?)`,
          [id, e!, a!, a!, type, unit, "Konsep uji yang menjelaskan atribut ini dengan cukup panjang.", M, AT, AT],
        )
      }
      concept("vendor.name", "text")
      concept("vendor.country", "text")
      concept("vendor.unit_price", "money", "IDR")
      concept("vendor.is_certified", "boolean")
      concept("vendor.headcount", "integer")
      concept("product.sku", "text")
      concept("product.vendor_id", "ref:vendor")
    })
    migrate("base", [entity("vendor", ["vendor.name"]), entity("product", ["product.sku"])])
  }
  const logs: Fx["logs"] = []
  const up: Fx["up"] = (i, extra = {}) =>
    upsertData({ mission: M, row: ROW, entity: "vendor", ...i } as DataUpsertInput, {
      host,
      paths: deps,
      now: () => new Date(AT),
      log: (level, _s, _e, context) => logs.push({ level, context }),
      ...extra,
    })
  const q: Fx["q"] = (sql, p = []) => host.readMission(M, deps, (db) => db.all(sql, p)) as never
  return { proj, deps, host, logs, up, q, migrate }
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

/** Row counts of every table of the file. */
function snapshot(fx: Fx): Record<string, number> {
  const tables = fx.q<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
  return Object.fromEntries(tables.map((t) => [t.name, count(fx, t.name)]))
}

function noDecrease(before: Record<string, number>, after: Record<string, number>): string[] {
  return Object.keys(before).filter((t) => (after[t] ?? -1) < before[t]!)
}

const HIK = { "vendor.name": "Hikvision CN", "vendor.country": "China", "vendor.unit_price": "Rp 15.000", "vendor.is_certified": "ya", source_ref: "SRC-013#p=12" }
const DAH = { "vendor.name": "Dahua", "vendor.country": "China", "vendor.headcount": 1200, source_ref: "SRC-013#p=13" }

describe("G-5a ids, source_ref and log line (pure)", () => {
  test("entity row id: <entity>:<slug of key values joined by '-'>, accents folded, max 120", () => {
    expect(keySlug("Hikvision CN")).toBe("hikvision-cn")
    expect(keySlug("  Société  Générale! ")).toBe("societe-generale")
    expect(entityRowId("vendor", ["Hikvision CN"])).toEqual({ id: "vendor:hikvision-cn" })
    expect(entityRowId("offer", ["ACME", "2024-01-02"])).toEqual({ id: "offer:acme-2024-01-02" })
    expect(entityRowId("vendor", ["!!!"])).toEqual({ skip: "noKey" })
    expect(entityRowId("vendor", ["x".repeat(113)])).toEqual({ id: `vendor:${"x".repeat(113)}` })
    expect(entityRowId("vendor", ["x".repeat(114)])).toEqual({ skip: "idTooLong" })
  })

  test("source_ref: register id and the five locators; refusals name the reason, never the text", () => {
    for (const ok of ["SRC-013", "SRC-013#p=12", "SRC-013#sheet=Harga 2024;row=7", "SRC-013#line=42", "SRC-013#url=https://example.org/a?b=1", "SRC-013#q=Q-0007"]) {
      expect(checkSourceRef(ok)).toBe("SRC-013")
    }
    const bad: [unknown, string][] = [
      [undefined, "type"],
      ["", "type"],
      [`SRC-013#url=https://example.org/${"a".repeat(300)}`, "length"],
      ["SRC-013#p=1\u0000", "control"],
      ["-SRC#p=1", "register-id"],
      ["SRC 013", "register-id"],
      ["SRC-013#page=1", "locator"],
      ["SRC-013#url=http://example.org", "locator"],
      ["SRC-013#q=Q-7", "locator"],
      ["SRC-013#sheet=;row=1", "locator"],
    ]
    for (const [ref, reason] of bad) {
      let e: { code?: string; details?: Record<string, unknown>; message?: string } = {}
      try {
        checkSourceRef(ref)
      } catch (x) {
        e = x as never
      }
      expect([String(ref).slice(0, 30), e.code, e.details?.reason]).toEqual([String(ref).slice(0, 30), "DATA_SOURCE_REF_INVALID", reason])
    }
  })

  test("data-log line has the collection delta 4.3 form", () => {
    const line = upsertLogLine({ upsertId: "U-000034", table: "ent_vendor", inserted: 142, updated: 8, conflicts: 3, skipped: 0, obsoleted: 0, partial: false, sources: ["SRC-013", "SRC-021"], mission: "2026-11-24_x", row: "S4-2" })
    expect(line).toBe("data-log: upsert data:upsert:U-000034 ent_vendor | 142 new, 8 changed, 3 conflicts | sources SRC-013, SRC-021 | 2026-11-24_x/S4-2")
    expect(upsertLogLine({ upsertId: "U-000001", table: "ent_vendor", inserted: 1420, updated: 0, conflicts: 0, skipped: 2, obsoleted: 1, partial: true, sources: [], mission: "m", row: "r" })).toBe(
      "data-log: upsert data:upsert:U-000001 ent_vendor | 1 420 new, 0 changed, 0 conflicts, 2 skipped, 1 obsolete, partial | sources none | m/r",
    )
    expect(parseUpsertCursor("I-000012:1500")).toEqual({ importId: "I-000012", after: 1500 })
    expect(parseUpsertCursor("I-12:1")).toBe(null)
  })

  test("register constants", () => {
    expect([UPSERT_RECORDS_MAX, UPSERT_BATCH_ROWS, UPSERT_CALL_MAX_MS]).toEqual([500, 5_000, 30_000])
  })
})

describe("G-5a records", () => {
  test("insert: ids from natural keys, key in its column, other concepts in attr_value; one meta_upsert row, token and data-log line", async () => {
    const fx = await fixture()
    const r = await fx.up({ records: [HIK, DAH] })
    expect(r).toMatchObject({ upsertId: "U-000001", inserted: 2, updated: 0, skipped: { noKey: 0 }, conflictsOpened: 0, obsoleted: 0, partial: false, evidence: "data:upsert:U-000001" })
    expect(r.cursor).toBe(undefined)
    expect(r.dataLog).toBe(`data-log: upsert data:upsert:U-000001 ent_vendor | 2 new, 0 changed, 0 conflicts | sources SRC-013 | ${M}/${ROW}`)
    expect(r.sentence).toBe("2 baris ent_vendor baru dan 0 berubah dari 1 sumber (upsert U-000001).")
    expect(fx.q(`SELECT id, name, source_ref, mission, mission_row, status FROM ent_vendor ORDER BY id`)).toEqual([
      { id: "vendor:dahua", name: "Dahua", source_ref: "SRC-013#p=13", mission: M, mission_row: ROW, status: "active" },
      { id: "vendor:hikvision-cn", name: "Hikvision CN", source_ref: "SRC-013#p=12", mission: M, mission_row: ROW, status: "active" },
    ])
    expect(fx.q(`SELECT id, entity, entity_id, concept_id, value_text, value_num, unit, source_ref, status FROM attr_value ORDER BY id`)).toEqual([
      { id: "U-000001/000001", entity: "vendor", entity_id: "vendor:hikvision-cn", concept_id: "vendor.country", value_text: "China", value_num: null, unit: null, source_ref: "SRC-013#p=12", status: "active" },
      { id: "U-000001/000002", entity: "vendor", entity_id: "vendor:hikvision-cn", concept_id: "vendor.is_certified", value_text: "1", value_num: null, unit: null, source_ref: "SRC-013#p=12", status: "active" },
      { id: "U-000001/000003", entity: "vendor", entity_id: "vendor:hikvision-cn", concept_id: "vendor.unit_price", value_text: null, value_num: 15000, unit: "IDR", source_ref: "SRC-013#p=12", status: "active" },
      { id: "U-000001/000004", entity: "vendor", entity_id: "vendor:dahua", concept_id: "vendor.country", value_text: "China", value_num: null, unit: null, source_ref: "SRC-013#p=13", status: "active" },
      { id: "U-000001/000005", entity: "vendor", entity_id: "vendor:dahua", concept_id: "vendor.headcount", value_text: null, value_num: 1200, unit: null, source_ref: "SRC-013#p=13", status: "active" },
    ])
    expect(fx.q(`SELECT * FROM meta_upsert`)).toEqual([{ id: "U-000001", entity: "vendor", inserted: 2, updated: 0, skipped: 0, conflicts_opened: 0, mission: M, mission_row: ROW, created_at: AT }])
  })

  test("a second identical call writes nothing but its own meta_upsert row (U-000002)", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK, DAH] })
    const before = snapshot(fx)
    const r = await fx.up({ records: [HIK, DAH] })
    expect(r).toMatchObject({ upsertId: "U-000002", inserted: 0, updated: 0, evidence: "data:upsert:U-000002" })
    expect(r.dataLog).toBe(`data-log: upsert data:upsert:U-000002 ent_vendor | 0 new, 0 changed, 0 conflicts | sources none | ${M}/${ROW}`)
    const after = snapshot(fx)
    expect({ ...after, meta_upsert: before.meta_upsert }).toEqual(before)
    expect(after.meta_upsert).toBe(before.meta_upsert! + 1)
  })

  test("same source, different value: the old value is kept obsolete (superseded) and a new active row written", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK] })
    const r = await fx.up({ records: [{ ...HIK, "vendor.unit_price": 16500, source_ref: "SRC-013#p=40" }] })
    expect(r).toMatchObject({ inserted: 0, updated: 1, conflictsOpened: 0 })
    expect(fx.q(`SELECT id, value_num, status, note FROM attr_value WHERE concept_id = 'vendor.unit_price' ORDER BY id`)).toEqual([
      { id: "U-000001/000003", value_num: 15000, status: "obsolete", note: "superseded:U-000002/000001" },
      { id: "U-000002/000001", value_num: 16500, status: "active", note: null },
    ])
    expect(fx.q(`SELECT updated, inserted FROM meta_upsert WHERE id = 'U-000002'`)).toEqual([{ updated: 1, inserted: 0 }])
  })

  test("another source, different value: accepted value stays, the new one is a candidate handed to the conflict seam (G-5b)", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK] })
    const seen: unknown[] = []
    const hooks: UpsertConflictHooks = { ...NO_CONFLICT_HOOKS, differing: (ctx, d) => (seen.push({ upsertId: ctx.upsertId, ...d }), true) }
    const r = await fx.up({ records: [{ "vendor.name": "Hikvision CN", "vendor.unit_price": "17.500", source_ref: "SRC-021#line=9" }] }, { hooks })
    expect(r).toMatchObject({ inserted: 0, updated: 0, conflictsOpened: 1 })
    expect(r.dataLog).toBe(`data-log: upsert data:upsert:U-000002 ent_vendor | 0 new, 0 changed, 1 conflicts | sources SRC-021 | ${M}/${ROW}`)
    expect(seen).toEqual([{ upsertId: "U-000002", entityId: "vendor:hikvision-cn", conceptId: "vendor.unit_price", acceptedValueId: "U-000001/000003", candidateValueId: "U-000002/000001" }])
    expect(fx.q(`SELECT id, value_num, source_ref, status FROM attr_value WHERE concept_id = 'vendor.unit_price' ORDER BY id`)).toEqual([
      { id: "U-000001/000003", value_num: 15000, source_ref: "SRC-013#p=12", status: "active" },
      { id: "U-000002/000001", value_num: 17500, source_ref: "SRC-021#line=9", status: "candidate" },
    ])
    expect(fx.q(`SELECT conflicts_opened FROM meta_upsert WHERE id = 'U-000002'`)).toEqual([{ conflicts_opened: 1 }])
    // the same candidate again is not written twice, so no second conflict (default hooks are G-5b's CONFLICT_HOOKS)
    const again = await fx.up({ records: [{ "vendor.name": "Hikvision CN", "vendor.unit_price": 17500, source_ref: "SRC-021#line=10" }] })
    expect(again).toMatchObject({ conflictsOpened: 0, updated: 0 })
    expect(count(fx, "attr_value", "status = 'candidate'")).toBe(1)
    expect(again.sentence).toBe("0 baris ent_vendor baru dan 0 berubah dari 0 sumber (upsert U-000003).")
    const third = await fx.up({ records: [{ "vendor.name": "Hikvision CN", "vendor.unit_price": 18000, source_ref: "SRC-030" }] })
    // G-5b: the default hooks open a conflict and the sentence says so (U14)
    expect(third.sentence).toBe("0 baris ent_vendor baru dan 0 berubah dari 1 sumber (upsert U-000004); 1 nilai berbeda dari sumber lain disimpan sebagai kandidat; 1 konflik antar sumber dicatat, nilai yang diterima tetap.")
  })

  test("missing natural key: row skipped and counted in skipped.noKey (also in meta_upsert.skipped)", async () => {
    const fx = await fixture()
    const r = await fx.up({ records: [HIK, { "vendor.country": "Korea", source_ref: "SRC-013" }, { "vendor.name": "  ", source_ref: "SRC-013" }, { "vendor.name": "!!!", source_ref: "SRC-013" }] })
    expect(r).toMatchObject({ inserted: 1, skipped: { noKey: 3, idTooLong: 0, obsoleteRow: 0 } })
    expect(r.dataLog).toContain("| 1 new, 0 changed, 0 conflicts, 3 skipped |")
    expect(r.sentence).toContain("3 dilewati karena kunci alami kosong")
    expect(fx.q(`SELECT skipped FROM meta_upsert`)).toEqual([{ skipped: 3 }])
    expect(count(fx, "ent_vendor")).toBe(1)
  })

  test("DATA_SOURCE_REF_INVALID: malformed or unregistered source; nothing written", async () => {
    const fx = await fixture()
    const bad = await errorOf(() => fx.up({ records: [HIK, { ...DAH, source_ref: "SRC-013#page=3" }] }))
    expect([bad.code, bad.details?.reason, bad.details?.record]).toEqual(["DATA_SOURCE_REF_INVALID", "locator", 1])
    const missing = await errorOf(() => fx.up({ records: [{ "vendor.name": "X" } as never] }))
    expect([missing.code, missing.details?.reason]).toEqual(["DATA_SOURCE_REF_INVALID", "type"])
    const unknown = await errorOf(() => fx.up({ records: [{ ...HIK, source_ref: "SRC-777#p=1" }] }))
    expect([unknown.code, unknown.details?.reason, unknown.details?.source]).toEqual(["DATA_SOURCE_REF_INVALID", "unknown-source", "SRC-777"])
    expect([count(fx, "meta_upsert"), count(fx, "ent_vendor"), count(fx, "attr_value")]).toEqual([0, 0, 0])
  })

  test("DATA_ENTITY_UNKNOWN: no entity table, or a name that cannot be one", async () => {
    const fx = await fixture()
    const e = await errorOf(() => fx.up({ entity: "supplier", records: [HIK] }))
    expect([e.code, e.details?.reason, e.details?.entities]).toEqual(["DATA_ENTITY_UNKNOWN", "unknown", ["product", "vendor"]])
    const e2 = await errorOf(() => fx.up({ entity: "Vendor; DROP", records: [HIK] }))
    expect([e2.code, e2.details?.reason]).toEqual(["DATA_ENTITY_UNKNOWN", "name"])
    expect(count(fx, "meta_upsert")).toBe(0)
  })

  test("DATA_TYPE_INVALID: values that do not read as the type refuse the call; the sample names records, never values (R-G6)", async () => {
    const fx = await fixture()
    const e = await errorOf(() =>
      fx.up({
        records: [HIK, { ...DAH, "vendor.unit_price": "secret-price-text" }, { ...DAH, "vendor.name": "Uniview", "vendor.unit_price": "USD 5" }, { ...DAH, "vendor.name": "Axis", "vendor.headcount": 12.5 }],
      }),
    )
    expect(e.code).toBe("DATA_TYPE_INVALID")
    expect(e.details).toEqual({
      failed: 3,
      samples: [
        { record: 1, concept: "vendor.unit_price", why: "not a number" },
        { record: 2, concept: "vendor.unit_price", why: "unit differs from the concept unit IDR" },
        { record: 3, concept: "vendor.headcount", why: "not a whole number" },
      ],
    })
    expect(JSON.stringify(e) + String(e.message)).not.toContain("secret-price-text")
    expect([count(fx, "meta_upsert"), count(fx, "ent_vendor")]).toEqual([0, 0])
    const many = await errorOf(() => fx.up({ records: Array.from({ length: UPSERT_RECORDS_MAX + 1 }, () => HIK) }))
    expect([many.code, many.details?.reason]).toEqual(["DATA_TYPE_INVALID", "records"])
  })

  test("DATA_CONCEPT_UNKNOWN for a key that is not a concept of the entity; ref values must name a row", async () => {
    const fx = await fixture()
    const e = await errorOf(() => fx.up({ records: [{ ...HIK, "vendor.price": 1 }] }))
    expect([e.code, e.details?.concept]).toEqual(["DATA_CONCEPT_UNKNOWN", "vendor.price"])
    const e2 = await errorOf(() => fx.up({ records: [{ ...HIK, "product.sku": "A" }] }))
    expect(e2.code).toBe("DATA_CONCEPT_UNKNOWN")
    await fx.up({ records: [HIK] })
    const ref = await errorOf(() => fx.up({ entity: "product", records: [{ "product.sku": "CAM-1", "product.vendor_id": "vendor:nobody", source_ref: "SRC-013" }] }))
    expect([ref.code, (ref.details?.samples as { why: string }[])[0]!.why]).toEqual(["DATA_TYPE_INVALID", "names no row of entity vendor"])
    const ok = await fx.up({ entity: "product", records: [{ "product.sku": "CAM-1", "product.vendor_id": "vendor:hikvision-cn", source_ref: "SRC-013" }] })
    expect(ok).toMatchObject({ inserted: 1 })
    expect(fx.q(`SELECT entity_id, value_text FROM attr_value WHERE concept_id = 'product.vendor_id'`)).toEqual([{ entity_id: "product:cam-1", value_text: "vendor:hikvision-cn" }])
  })

  test("obsolete marks: entity rows and values become obsolete, never deleted; an obsolete row is not revived", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK, DAH] })
    const before = snapshot(fx)
    const r = await fx.up({ obsolete: [{ id: "vendor:dahua", reason: "Vendor tidak lagi beroperasi." }, { id: "U-000001/000001", reason: "Negara salah dikutip." }] })
    expect(r).toMatchObject({ upsertId: "U-000002", obsoleted: 2, inserted: 0, updated: 0 })
    expect(r.dataLog).toBe(`data-log: upsert data:upsert:U-000002 ent_vendor | 0 new, 0 changed, 0 conflicts, 2 obsolete | sources none | ${M}/${ROW}`)
    expect(fx.q(`SELECT status FROM ent_vendor WHERE id = 'vendor:dahua'`)).toEqual([{ status: "obsolete" }])
    expect(fx.q(`SELECT status, note FROM attr_value WHERE id = 'U-000001/000001'`)).toEqual([{ status: "obsolete", note: "obsolete: Negara salah dikutip." }])
    expect(noDecrease(before, snapshot(fx))).toEqual([])
    const again = await fx.up({ records: [DAH] })
    expect(again).toMatchObject({ inserted: 0, updated: 0, skipped: { obsoleteRow: 1 } })
    const unknown = await errorOf(() => fx.up({ obsolete: [{ id: "vendor:ghost", reason: "x" }] }))
    expect([unknown.code, unknown.details?.reason]).toEqual(["DATA_ENTITY_UNKNOWN", "row"])
    const other = await errorOf(() => fx.up({ entity: "product", obsolete: [{ id: "U-000001/000002", reason: "x" }] }))
    expect([other.code, other.details?.reason]).toEqual(["DATA_ENTITY_UNKNOWN", "row"])
  })

  test("resolve without G-5b: no conflict exists, so DATA_CONFLICT_UNKNOWN and nothing written", async () => {
    const fx = await fixture()
    const e = await errorOf(() => fx.up({ records: [HIK], resolve: [{ conflict: "CF-000001", keep: "U-000001/000001", reason: "Sumber resmi." }] }))
    expect(e.code).toBe("DATA_CONFLICT_UNKNOWN")
    expect([count(fx, "meta_upsert"), count(fx, "ent_vendor")]).toEqual([0, 0])
  })

  test("DATA_DB_MISSING without a database; nothing created", async () => {
    const fx = await fixture({ db: false })
    const e = await errorOf(() => fx.up({ records: [HIK] }))
    expect(e.code).toBe("DATA_DB_MISSING")
  })

  test("log lines carry ids, codes and counts only (R-G11)", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK] })
    await errorOf(() => fx.up({ records: [{ ...HIK, source_ref: "SRC-013#page=1" }] }))
    const text = JSON.stringify(fx.logs)
    for (const secret of ["Hikvision", "China", "15.000", "p=12", "page=1"]) expect(text).not.toContain(secret)
    expect(fx.logs.map((l) => [l.level, l.context.code ?? l.context.upsertId])).toEqual([
      ["info", "U-000001"],
      ["warn", "DATA_SOURCE_REF_INVALID"],
    ])
  })
})

describe("G-5a promoted columns versus attr_value (with G-4b promote)", () => {
  test("a promoted concept is written to its column; another source's differing value becomes a candidate with no accepted attr row", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK] })
    await fx.up({ records: [{ "vendor.name": "Dahua", "vendor.unit_price": 9000, source_ref: "SRC-021#p=2" }] })
    fx.migrate("price_column", [{ step: "promote", concept: "vendor.unit_price" }])
    expect(fx.q(`SELECT id, unit_price FROM ent_vendor ORDER BY id`)).toEqual([
      { id: "vendor:dahua", unit_price: 9000 },
      { id: "vendor:hikvision-cn", unit_price: 15000 },
    ])
    const attrBefore = count(fx, "attr_value")
    // same source as the row: the column is updated
    const same = await fx.up({ records: [{ "vendor.name": "Hikvision CN", "vendor.unit_price": 15500, source_ref: "SRC-013#p=99" }] })
    expect(same).toMatchObject({ updated: 1 })
    expect(fx.q(`SELECT unit_price FROM ent_vendor WHERE id = 'vendor:hikvision-cn'`)).toEqual([{ unit_price: 15500 }])
    expect(count(fx, "attr_value")).toBe(attrBefore)
    // another source: the column keeps the accepted value, the new value is a candidate
    const seen: unknown[] = []
    const other = await fx.up({ records: [{ "vendor.name": "Hikvision CN", "vendor.unit_price": 14000, source_ref: "SRC-030" }] }, { hooks: { ...NO_CONFLICT_HOOKS, differing: (_c, d) => (seen.push(d), true) } })
    expect(other).toMatchObject({ updated: 0, conflictsOpened: 1 })
    expect(fx.q(`SELECT unit_price FROM ent_vendor WHERE id = 'vendor:hikvision-cn'`)).toEqual([{ unit_price: 15500 }])
    expect(seen).toEqual([{ entityId: "vendor:hikvision-cn", conceptId: "vendor.unit_price", acceptedValueId: null, candidateValueId: "U-000004/000001" }])
    // a new row takes the promoted value in its column
    await fx.up({ records: [{ "vendor.name": "Axis", "vendor.unit_price": "Rp 21.000", source_ref: "SRC-030" }] })
    expect(fx.q(`SELECT unit_price FROM ent_vendor WHERE id = 'vendor:axis'`)).toEqual([{ unit_price: 21000 }])
    expect(count(fx, "attr_value", "entity_id = 'vendor:axis'")).toBe(0)
  })
})

describe("G-5a fromDataset (G-3a import, concept mappings)", () => {
  const CSV = ["Nama,Negara,Harga (Rp)", "Hikvision CN,China,15.000", ",Korea,1.000", "Dahua,China,9.500", "Axis,Swedia,21.000", "Uniview,China,7.000", "Bosch,Jerman,30.000", ""].join("\n")

  async function imported(fx: Fx, csv = CSV): Promise<void> {
    writeFileSync(join(fx.proj, "vendors.csv"), csv)
    await importData({ mission: M, row: ROW, source: "SRC-013", dataset: "vendor_list", path: "vendors.csv" }, { host: fx.host, paths: fx.deps, now: () => new Date(AT) })
  }
  async function mapped(fx: Fx, maps: [string, string][]): Promise<void> {
    await fx.host.writeMission(M, fx.deps, (db) => {
      for (const [col, concept] of maps) {
        db.run(`INSERT INTO meta_mapping (dataset, column_name, concept_id, transform, status, mission, mission_row, created_at, updated_at) VALUES ('vendor_list', ?, ?, NULL, 'active', ?, 'S2', ?, ?)`, [col, concept, M, AT, AT])
      }
    })
  }

  test("rows read through the mappings; source_ref <source>#line=<n>; empty key counted in skipped.noKey", async () => {
    const fx = await fixture()
    await imported(fx)
    expect(fx.q(`SELECT column_name FROM meta_column ORDER BY position`)).toEqual([{ column_name: "nama" }, { column_name: "negara" }, { column_name: "harga_rp" }])
    await mapped(fx, [
      ["nama", "vendor.name"],
      ["negara", "vendor.country"],
      ["harga_rp", "vendor.unit_price"],
    ])
    const r = await fx.up({ fromDataset: { dataset: "vendor_list" } })
    expect(r).toMatchObject({ upsertId: "U-000001", inserted: 5, skipped: { noKey: 1 }, partial: false })
    expect(r.dataLog).toBe(`data-log: upsert data:upsert:U-000001 ent_vendor | 5 new, 0 changed, 0 conflicts, 1 skipped | sources SRC-013 | ${M}/${ROW}`)
    expect(fx.q(`SELECT id, source_ref FROM ent_vendor WHERE id IN ('vendor:hikvision-cn', 'vendor:bosch') ORDER BY id`)).toEqual([
      { id: "vendor:bosch", source_ref: "SRC-013#line=7" },
      { id: "vendor:hikvision-cn", source_ref: "SRC-013#line=2" },
    ])
    expect(fx.q(`SELECT value_num, unit FROM attr_value WHERE entity_id = 'vendor:bosch' AND concept_id = 'vendor.unit_price'`)).toEqual([{ value_num: 30000, unit: "IDR" }])
  })

  test("DATA_MAPPING_MISSING: dataset not imported, no mapping for the entity, natural key unmapped", async () => {
    const fx = await fixture()
    const none = await errorOf(() => fx.up({ fromDataset: { dataset: "vendor_list" } }))
    expect([none.code, none.details?.reason]).toEqual(["DATA_MAPPING_MISSING", "dataset"])
    await imported(fx)
    const unmapped = await errorOf(() => fx.up({ fromDataset: { dataset: "vendor_list" } }))
    expect([unmapped.code, unmapped.details?.reason]).toEqual(["DATA_MAPPING_MISSING", "entity"])
    await mapped(fx, [["negara", "vendor.country"]])
    const key = await errorOf(() => fx.up({ fromDataset: { dataset: "vendor_list" } }))
    expect([key.code, key.details?.reason, key.details?.concepts]).toEqual(["DATA_MAPPING_MISSING", "natural-key", ["vendor.name"]])
    const other = await errorOf(() => fx.up({ entity: "product", fromDataset: { dataset: "vendor_list" } }))
    expect([other.code, other.details?.reason]).toEqual(["DATA_MAPPING_MISSING", "entity"])
    await mapped(fx, [["nama", "vendor.name"]])
    const imp = await errorOf(() => fx.up({ fromDataset: { dataset: "vendor_list", importId: "I-000099" } }))
    expect([imp.code, imp.details?.reason]).toEqual(["DATA_MAPPING_MISSING", "import"])
    expect(count(fx, "meta_upsert")).toBe(0)
  })

  test("DATA_TYPE_INVALID on a dataset row names source rows; nothing written", async () => {
    const fx = await fixture()
    await imported(fx, ["Nama,Harga (Rp)", "A,15.000", "B,mahal", ""].join("\n"))
    await mapped(fx, [
      ["nama", "vendor.name"],
      ["harga_rp", "vendor.unit_price"],
    ])
    const e = await errorOf(() => fx.up({ fromDataset: { dataset: "vendor_list" } }))
    expect([e.code, e.details?.samples]).toEqual(["DATA_TYPE_INVALID", [{ sourceRow: 3, concept: "vendor.unit_price", why: "not a number" }]])
    expect(count(fx, "ent_vendor")).toBe(0)
  })

  test("batches and resume: one meta_upsert row per call, partial with a cursor after the call budget, resumed call completes without duplicates", async () => {
    const fx = await fixture()
    await imported(fx)
    await mapped(fx, [
      ["nama", "vendor.name"],
      ["harga_rp", "vendor.unit_price"],
    ])
    let t = 0
    const clock = () => (t += 10_000)
    // 6 rows (source rows 2-7), 2 per transaction; the budget (15 s on a clock that moves 10 s per look: start, then
    // after each batch) ends the call after batch 2, i.e. after source row 5
    const first = await fx.up({ fromDataset: { dataset: "vendor_list" } }, { batchRows: 2, callMaxMs: 15_000, clock })
    expect(first).toMatchObject({ upsertId: "U-000001", partial: true, cursor: "I-000001:5", inserted: 3, skipped: { noKey: 1 } })
    expect(first.dataLog).toContain("partial")
    expect(first.sentence).toContain("Belum selesai: panggil lagi dengan cursor I-000001:5.")
    expect(fx.q(`SELECT inserted, skipped FROM meta_upsert`)).toEqual([{ inserted: 3, skipped: 1 }])
    const second = await fx.up({ fromDataset: { dataset: "vendor_list" }, cursor: first.cursor }, { batchRows: 2 })
    expect(second).toMatchObject({ upsertId: "U-000002", partial: false, inserted: 2, updated: 0, skipped: { noKey: 0 } })
    expect(second.cursor).toBe(undefined)
    expect(count(fx, "ent_vendor")).toBe(5)
    expect(fx.q(`SELECT id, inserted FROM meta_upsert ORDER BY id`)).toEqual([
      { id: "U-000001", inserted: 3 },
      { id: "U-000002", inserted: 2 },
    ])
    const wrong = await errorOf(() => fx.up({ fromDataset: { dataset: "vendor_list", importId: "I-000002" }, cursor: "I-000001:5" }))
    expect([wrong.code, wrong.details?.reason]).toEqual(["DATA_MAPPING_MISSING", "cursor"])
    const records = await errorOf(() => fx.up({ records: [HIK], cursor: "I-000001:5" }))
    expect([records.code, records.details?.reason]).toEqual(["DATA_MAPPING_MISSING", "cursor"])
  })

  test("no row count ever decreases across import, upserts from two sources, a re-import, obsolete marks and a resume", async () => {
    const fx = await fixture()
    const seen: Record<string, number>[] = [snapshot(fx)]
    const step = async (fn: () => Promise<unknown>) => {
      await fn()
      const s = snapshot(fx)
      expect(noDecrease(seen.at(-1)!, s)).toEqual([])
      seen.push(s)
    }
    await step(() => imported(fx))
    await step(() =>
      mapped(fx, [
        ["nama", "vendor.name"],
        ["negara", "vendor.country"],
        ["harga_rp", "vendor.unit_price"],
      ]),
    )
    await step(() => fx.up({ fromDataset: { dataset: "vendor_list" } }))
    await step(() => fx.up({ records: [{ "vendor.name": "Dahua", "vendor.country": "RRT", "vendor.unit_price": 9900, source_ref: "SRC-021#p=4" }] }))
    await step(() => fx.up({ records: [{ "vendor.name": "Dahua", "vendor.unit_price": 9600, source_ref: "SRC-013#line=4" }] }))
    await step(() => imported(fx, ["Nama,Negara,Harga (Rp)", "Dahua,China,9.700", "Hanwha,Korea,12.000", ""].join("\n")))
    await step(() => fx.up({ fromDataset: { dataset: "vendor_list" } }, { batchRows: 1 }))
    await step(() => fx.up({ obsolete: [{ id: "vendor:axis", reason: "Tidak relevan untuk lingkup proyek." }] }))
    await step(() => fx.up({ fromDataset: { dataset: "vendor_list", importId: "I-000001" } }))
    // DELETE is refused on the written tables (R-G8, D0001 and G-4a triggers)
    for (const t of ["ent_vendor", "attr_value", "meta_upsert"]) {
      const e = await errorOf(() => fx.host.writeMission(M, fx.deps, (db) => db.run(`DELETE FROM "${t}"`)))
      expect(String(e.message)).toContain("no delete")
    }
    expect(count(fx, "meta_upsert")).toBe(6)
    expect(fx.q(`SELECT status FROM ent_vendor WHERE id = 'vendor:axis'`)).toEqual([{ status: "obsolete" }])
  })
})

describe("G-5a evidence token reaches the G-14b reader", () => {
  test("data:upsert:U-NNNNNN is a record of this mission and row; another row sees it as foreign", async () => {
    const fx = await fixture()
    const r = await fx.up({ records: [HIK] })
    await fx.host.settled()
    const ref = dataEvidenceRef(r.evidence)
    expect(ref).toEqual({ kind: "upsert", id: "U-000001" })
    const reader = new ProjectDataEvidence()
    const mine = reader.facts(fx.proj, ref!, M, ROW)
    expect(mine).toEqual({ state: "records", own: Date.parse(AT), foreign: false })
    expect(reader.facts(fx.proj, ref!, M, "S9-1")).toEqual({ state: "records", own: null, foreign: true })
  })
})
