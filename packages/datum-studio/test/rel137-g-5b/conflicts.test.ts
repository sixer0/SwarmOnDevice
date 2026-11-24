/**
 * Swarm 1.3.7 group G row G-5b: source conflicts of `studio_data_upsert` (spec G 3.6 lines 183-187; register rev 2
 * 2.1 row 9, 3.1 row 15, 4 "conflict"; delta conflict findings F-2, F-6; owner rule U14 item 4; request lines
 * G-4b -> G-5b and G-5a -> G-5b) and decision C113: concept-values.ts in the store layer, `meta_obsolete`, and dataset
 * `source_ref` locators for XLSX and JSON.
 *
 * Verification (blueprint rev 3b): a second source with a different value opens one conflict and keeps the accepted
 * value; resolve closes it; an unknown conflict is refused. U14: conflicts never block and are never hidden by an
 * overwrite or a delete (no row count ever decreases).
 *
 * Runs under bun (`bun test`) and Node (`node --experimental-strip-types`). Fixtures live in the OS temp folder only.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import type { MissionPathDeps } from "../../src/data-store/data-path.ts"
import { importData } from "../../src/data-store/import-core.ts"
import { applyProjectMigration, type MigrateContext } from "../../src/data-store/migrate.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import { upsertData, type UpsertDeps } from "../../src/data-store/upsert.ts"
import { CONFLICT_HOOKS } from "../../src/data-store/upsert-conflicts.ts"
import { checkSourceRef, datasetSourceRef } from "../../src/data-store/upsert-values.ts"
import type { DataMigrationStep, DataUpsertInput } from "../../src/data-store/types.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test } = T
/** The keys of `expected` picked from `actual`, recursively (the Node harness has no toMatchObject; as G-5a's test). */
function sub(actual: unknown, expected: unknown): unknown {
  if (expected === null || typeof expected !== "object" || actual === null || typeof actual !== "object") return actual
  return Object.fromEntries(Object.keys(expected).map((k) => [k, sub((actual as Record<string, unknown>)[k], (expected as Record<string, unknown>)[k])]))
}
const expect = (actual: unknown) => Object.assign(T.expect(actual), { toMatchObject: (expected: unknown) => T.expect(sub(actual, expected)).toEqual(expected) })

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `g5b-${isBun ? "bun" : "node"}-`)))
const M = "2026-11-24_g5b"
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

/** A project with its database, three sources, concepts of vendor and product, and both entity tables (as G-5a). */
async function fixture(): Promise<Fx> {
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
    concept("product.sku", "text")
    concept("product.vendor_id", "ref:vendor")
  })
  migrate("base", [entity("vendor", ["vendor.name"]), entity("product", ["product.sku"])])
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

function snapshot(fx: Fx): Record<string, number> {
  const tables = fx.q<{ name: string }>(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name`)
  return Object.fromEntries(tables.map((t) => [t.name, count(fx, t.name)]))
}

function noDecrease(before: Record<string, number>, after: Record<string, number>): string[] {
  return Object.keys(before).filter((t) => (after[t] ?? -1) < before[t]!)
}

const HIK = { "vendor.name": "Hikvision CN", "vendor.country": "China", "vendor.unit_price": "Rp 15.000", source_ref: "SRC-013#p=12" }
const PRICE = (v: number | string, ref: string) => ({ "vendor.name": "Hikvision CN", "vendor.unit_price": v, source_ref: ref })
const prices = (fx: Fx) => fx.q(`SELECT id, value_num, source_ref, status, note FROM attr_value WHERE concept_id = 'vendor.unit_price' AND entity_id = 'vendor:hikvision-cn' ORDER BY id`)
const conflicts = (fx: Fx) =>
  fx.q(`SELECT id, entity, entity_id, concept_id, accepted_value_id, candidate_value_id, upsert_id, status, kept_value_id, reason, resolved_mission, resolved_mission_row, mission, mission_row FROM meta_conflict ORDER BY id`)

describe("G-5b open: another source's different value opens one conflict and keeps the accepted value", () => {
  test("one meta_conflict CF-000001 (open), the accepted value stays active, the candidate is recorded; nothing blocks", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK] })
    const before = snapshot(fx)
    const r = await fx.up({ records: [PRICE("17.500", "SRC-021#line=9")] })
    expect(r).toMatchObject({ upsertId: "U-000002", inserted: 0, updated: 0, conflictsOpened: 1, conflictsResolved: 0, partial: false })
    expect(r.dataLog).toBe(`data-log: upsert data:upsert:U-000002 ent_vendor | 0 new, 0 changed, 1 conflicts | sources SRC-021 | ${M}/${ROW}`)
    expect(r.sentence).toContain("1 konflik antar sumber dicatat, nilai yang diterima tetap")
    expect(conflicts(fx)).toEqual([
      {
        id: "CF-000001",
        entity: "vendor",
        entity_id: "vendor:hikvision-cn",
        concept_id: "vendor.unit_price",
        accepted_value_id: "U-000001/000002",
        candidate_value_id: "U-000002/000001",
        upsert_id: "U-000002",
        status: "open",
        kept_value_id: null,
        reason: null,
        resolved_mission: null,
        resolved_mission_row: null,
        mission: M,
        mission_row: ROW,
      },
    ])
    expect(prices(fx)).toEqual([
      { id: "U-000001/000002", value_num: 15000, source_ref: "SRC-013#p=12", status: "active", note: null },
      { id: "U-000002/000001", value_num: 17500, source_ref: "SRC-021#line=9", status: "candidate", note: null },
    ])
    expect(fx.q(`SELECT conflicts_opened FROM meta_upsert WHERE id = 'U-000002'`)).toEqual([{ conflicts_opened: 1 }])
    expect(noDecrease(before, snapshot(fx))).toEqual([])
  })

  test("the same candidate again opens nothing; a third source opens CF-000002; counts never decrease", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK] })
    await fx.up({ records: [PRICE(17500, "SRC-021#line=9")] })
    const again = await fx.up({ records: [PRICE(17500, "SRC-021#line=10")] })
    expect(again).toMatchObject({ conflictsOpened: 0 })
    const third = await fx.up({ records: [PRICE(18000, "SRC-030")] })
    expect(third).toMatchObject({ conflictsOpened: 1 })
    expect(fx.q(`SELECT id, upsert_id, status FROM meta_conflict ORDER BY id`)).toEqual([
      { id: "CF-000001", upsert_id: "U-000002", status: "open" },
      { id: "CF-000002", upsert_id: "U-000004", status: "open" },
    ])
    expect(fx.q(`SELECT value_num FROM attr_value WHERE concept_id = 'vendor.unit_price' AND status = 'active'`)).toEqual([{ value_num: 15000 }])
  })

  test("the core's own hooks default is G-5b's (U14: a direct caller cannot skip conflicts)", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK] })
    const r = await fx.up({ records: [PRICE(17500, "SRC-021")] }, { hooks: undefined })
    expect(r.conflictsOpened).toBe(1)
    expect(typeof CONFLICT_HOOKS.differing).toBe("function")
  })
})

describe("G-5b resolve closes a conflict", () => {
  async function opened(): Promise<Fx> {
    const fx = await fixture()
    await fx.up({ records: [HIK] })
    await fx.up({ records: [PRICE(17500, "SRC-021#line=9")] })
    return fx
  }

  test("keep the accepted value: conflict resolved with kept id, reason and resolver; candidate rejected; nothing deleted", async () => {
    const fx = await opened()
    const before = snapshot(fx)
    const r = await fx.up({ resolve: [{ conflict: "CF-000001", keep: "U-000001/000002", reason: "Harga resmi dari katalog pabrikan." }] }, {})
    expect(r).toMatchObject({ upsertId: "U-000003", conflictsResolved: 1, conflictsOpened: 0, inserted: 0 })
    expect(r.sentence).toContain("1 konflik diselesaikan")
    expect(conflicts(fx)[0]).toMatchObject({ status: "resolved", kept_value_id: "U-000001/000002", reason: "Harga resmi dari katalog pabrikan.", resolved_mission: M, resolved_mission_row: ROW, mission: M })
    expect(prices(fx)).toEqual([
      { id: "U-000001/000002", value_num: 15000, source_ref: "SRC-013#p=12", status: "active", note: null },
      { id: "U-000002/000001", value_num: 17500, source_ref: "SRC-021#line=9", status: "obsolete", note: "rejected:CF-000001" },
    ])
    expect(fx.q(`SELECT id FROM meta_upsert WHERE id = 'U-000003'`)).toEqual([{ id: "U-000003" }])
    expect(noDecrease(before, snapshot(fx))).toEqual([])
    // the rejected source sends the same value again: no new candidate, no new conflict (a settled conflict stays settled)
    const again = await fx.up({ records: [PRICE(17500, "SRC-021#line=11")] })
    expect(again.conflictsOpened).toBe(0)
    expect(count(fx, "meta_conflict")).toBe(1)
    // a different value from that source is a new question: a new conflict
    const other = await fx.up({ records: [PRICE(16000, "SRC-021#line=12")] })
    expect(other.conflictsOpened).toBe(1)
  })

  test("keep the candidate: it becomes the active value, the old accepted value is rejected (kept on record)", async () => {
    const fx = await opened()
    const r = await fx.up({ resolve: [{ conflict: "CF-000001", keep: "U-000002/000001", reason: "Penawaran terbaru lebih mutakhir." }] })
    expect(r.conflictsResolved).toBe(1)
    expect(prices(fx)).toEqual([
      { id: "U-000001/000002", value_num: 15000, source_ref: "SRC-013#p=12", status: "obsolete", note: "rejected:CF-000001" },
      { id: "U-000002/000001", value_num: 17500, source_ref: "SRC-021#line=9", status: "active", note: "kept:CF-000001" },
    ])
    expect(conflicts(fx)[0]).toMatchObject({ status: "resolved", kept_value_id: "U-000002/000001" })
    // the losing source re-sends its old value: not re-opened
    const again = await fx.up({ records: [PRICE("Rp 15.000", "SRC-013#p=12")] })
    expect(again).toMatchObject({ conflictsOpened: 0, updated: 0 })
    expect(fx.q(`SELECT value_num FROM attr_value WHERE concept_id = 'vendor.unit_price' AND status = 'active'`)).toEqual([{ value_num: 17500 }])
  })

  test("resolve and records in one call: resolve runs first, then the records", async () => {
    const fx = await opened()
    const r = await fx.up({ records: [{ "vendor.name": "Dahua", "vendor.unit_price": 9000, source_ref: "SRC-013#p=13" }], resolve: [{ conflict: "CF-000001", keep: "U-000002/000001", reason: "Penawaran terbaru." }] })
    expect(r).toMatchObject({ inserted: 1, conflictsResolved: 1 })
    // value ids of the call stay unique: none was taken by the attr-mode resolve
    expect(fx.q(`SELECT id FROM attr_value WHERE entity_id = 'vendor:dahua'`)).toEqual([{ id: "U-000003/000001" }])
  })
})

describe("G-5b DATA_CONFLICT_UNKNOWN: refused, nothing written", () => {
  test("unknown, resolved, other entity, duplicate, keep not a side, candidate gone, malformed input", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK, { "vendor.name": "Dahua", source_ref: "SRC-013" }] })
    await fx.up({ records: [PRICE(17500, "SRC-021")] })
    // a conflict of entity product
    await fx.up({ entity: "product", records: [{ "product.sku": "DS-2CD", "product.vendor_id": "vendor:hikvision-cn", source_ref: "SRC-013" }] })
    await fx.up({ entity: "product", records: [{ "product.sku": "DS-2CD", "product.vendor_id": "vendor:dahua", source_ref: "SRC-030" }] })
    expect(fx.q(`SELECT id, entity FROM meta_conflict ORDER BY id`)).toEqual([
      { id: "CF-000001", entity: "vendor" },
      { id: "CF-000002", entity: "product" },
    ])
    const keep = "U-000001/000002"
    const why = "Sumber resmi pabrikan."
    const before = snapshot(fx)
    const cases: [Partial<DataUpsertInput>, string][] = [
      [{ resolve: [{ conflict: "CF-000099", keep, reason: why }] }, "unknown"],
      [{ resolve: [{ conflict: "CF-000002", keep: "U-000004/000001", reason: why }] }, "entity"],
      [{ resolve: [{ conflict: "CF-000001", keep, reason: why }, { conflict: "CF-000001", keep, reason: why }] }, "duplicate"],
      [{ resolve: [{ conflict: "CF-000001", keep: "U-000001/000001", reason: why }] }, "keep"],
      [{ resolve: [{ conflict: "CF-000001", keep: "vendor:hikvision-cn", reason: why }] }, "keep"],
      [{ resolve: [{ conflict: "CF-1", keep, reason: why }] }, "input"],
      [{ resolve: [{ conflict: "CF-000001", keep, reason: " " }] }, "input"],
      [{ resolve: [{ conflict: "CF-000001", keep, reason: "x".repeat(501) }] }, "input"],
      [{ resolve: "CF-000001" as never }, "input"],
      // a good entry before a bad one: the good one is not applied either
      [{ resolve: [{ conflict: "CF-000001", keep, reason: why }, { conflict: "CF-000077", keep, reason: why }] }, "unknown"],
      // records in the same call are not written either
      [{ records: [{ "vendor.name": "Axis", source_ref: "SRC-030" }], resolve: [{ conflict: "CF-000099", keep, reason: why }] }, "unknown"],
    ]
    for (const [input, reason] of cases) {
      const e = await errorOf(() => fx.up(input))
      expect([reason, e.code, e.details?.reason]).toEqual([reason, "DATA_CONFLICT_UNKNOWN", reason])
    }
    expect(snapshot(fx)).toEqual(before)
    expect(fx.q(`SELECT status FROM meta_conflict ORDER BY id`)).toEqual([{ status: "open" }, { status: "open" }])
    // the right entity resolves it; resolving it again is refused as resolved
    await fx.up({ entity: "product", resolve: [{ conflict: "CF-000002", keep: "U-000004/000001", reason: why }] })
    const again = await errorOf(() => fx.up({ entity: "product", resolve: [{ conflict: "CF-000002", keep: "U-000004/000001", reason: why }] }))
    expect([again.code, again.details?.reason]).toEqual(["DATA_CONFLICT_UNKNOWN", "resolved"])
    // the candidate marked obsolete earlier in the same call cannot be kept
    const gone = await errorOf(() => fx.up({ obsolete: [{ id: "U-000002/000001", reason: why }], resolve: [{ conflict: "CF-000001", keep: "U-000002/000001", reason: why }] }))
    expect([gone.code, gone.details?.reason]).toEqual(["DATA_CONFLICT_UNKNOWN", "candidate-gone"])
    // refusals carry ids and reasons, never source values (R-G6, R-G11)
    const text = JSON.stringify(fx.logs)
    for (const secret of ["Hikvision", "15.000", "17500", "Sumber resmi"]) expect(text).not.toContain(secret)
  })
})

describe("G-5b promoted columns (G-4b): the column is the accepted value", () => {
  async function promoted(): Promise<Fx> {
    const fx = await fixture()
    await fx.up({ records: [HIK] })
    await fx.up({ records: [{ "vendor.name": "Dahua", "vendor.unit_price": 9000, source_ref: "SRC-021#p=2" }] })
    fx.migrate("price_column", [{ step: "promote", concept: "vendor.unit_price" }])
    return fx
  }

  test("conflict on a column: accepted_value_id NULL; keep the row id keeps the column, both sides stay on record", async () => {
    const fx = await promoted()
    const open = await fx.up({ records: [PRICE(14000, "SRC-030")] })
    expect(open.conflictsOpened).toBe(1)
    expect(conflicts(fx)[0]).toMatchObject({ accepted_value_id: null, candidate_value_id: "U-000003/000001" })
    const before = snapshot(fx)
    const r = await fx.up({ resolve: [{ conflict: "CF-000001", keep: "vendor:hikvision-cn", reason: "Harga katalog tetap berlaku." }] })
    expect(r.conflictsResolved).toBe(1)
    expect(fx.q(`SELECT unit_price FROM ent_vendor WHERE id = 'vendor:hikvision-cn'`)).toEqual([{ unit_price: 15000 }])
    expect(fx.q(`SELECT id, value_num, unit, source_ref, status, note FROM attr_value WHERE id LIKE 'U-000003/%' OR id LIKE 'U-000004/%' ORDER BY id`)).toEqual([
      { id: "U-000003/000001", value_num: 14000, unit: "IDR", source_ref: "SRC-030", status: "obsolete", note: "rejected:CF-000001" },
      { id: "U-000004/000001", value_num: 15000, unit: "IDR", source_ref: "SRC-013#p=12", status: "obsolete", note: "kept:CF-000001" },
    ])
    expect(conflicts(fx)[0]).toMatchObject({ status: "resolved", kept_value_id: "U-000004/000001" })
    expect(noDecrease(before, snapshot(fx))).toEqual([])
  })

  test("keep the candidate: its value goes to the column; the old column value is recorded as rejected", async () => {
    const fx = await promoted()
    await fx.up({ records: [PRICE(14000, "SRC-030")] })
    await fx.up({ resolve: [{ conflict: "CF-000001", keep: "U-000003/000001", reason: "Harga negosiasi terbaru." }] })
    expect(fx.q(`SELECT unit_price, mission_row FROM ent_vendor WHERE id = 'vendor:hikvision-cn'`)).toEqual([{ unit_price: 14000, mission_row: ROW }])
    expect(fx.q(`SELECT id, value_num, status, note FROM attr_value WHERE id LIKE 'U-000003/%' OR id LIKE 'U-000004/%' ORDER BY id`)).toEqual([
      { id: "U-000003/000001", value_num: 14000, status: "obsolete", note: "kept:CF-000001" },
      { id: "U-000004/000001", value_num: 15000, status: "obsolete", note: "rejected:CF-000001" },
    ])
    expect(conflicts(fx)[0]).toMatchObject({ status: "resolved", kept_value_id: "U-000003/000001" })
    // the losing source re-sends: the rejected record stops a re-open
    const again = await fx.up({ records: [PRICE("Rp 15.000", "SRC-013#p=12")] })
    expect(again.conflictsOpened).toBe(0)
  })

  test("request G-4b -> G-5b: a conflict opened before the promote is resolved against the column", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK] })
    await fx.up({ records: [PRICE(17500, "SRC-021")] })
    fx.migrate("price_column", [{ step: "promote", concept: "vendor.unit_price" }])
    expect(fx.q(`SELECT status, substr(note, 1, 9) AS note FROM attr_value WHERE id = 'U-000001/000002'`)).toEqual([{ status: "obsolete", note: "promoted:" }])
    await fx.up({ resolve: [{ conflict: "CF-000001", keep: "U-000002/000001", reason: "Penawaran terbaru." }] })
    expect(fx.q(`SELECT unit_price FROM ent_vendor WHERE id = 'vendor:hikvision-cn'`)).toEqual([{ unit_price: 17500 }])
    // the accepted row id still names the accepted side
    await fx.up({ records: [PRICE(19000, "SRC-030")] })
    await fx.up({ resolve: [{ conflict: "CF-000002", keep: "vendor:hikvision-cn", reason: "Tetap harga sekarang." }] })
    expect(fx.q(`SELECT unit_price FROM ent_vendor WHERE id = 'vendor:hikvision-cn'`)).toEqual([{ unit_price: 17500 }])
    expect(fx.q(`SELECT status FROM meta_conflict ORDER BY id`)).toEqual([{ status: "resolved" }, { status: "resolved" }])
  })
})

describe("C113: meta_obsolete keeps the reason of an obsolete entity row", () => {
  test("one meta_obsolete row per newly obsolete entity row; never deleted; the reason stays out of the log", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK] })
    const r = await fx.up({ obsolete: [{ id: "vendor:hikvision-cn", reason: "  Vendor tidak lagi beroperasi di Indonesia.  " }] })
    expect(r.obsoleted).toBe(1)
    expect(fx.q(`SELECT entity, row_id, reason, mission, mission_row, created_at FROM meta_obsolete`)).toEqual([
      { entity: "vendor", row_id: "vendor:hikvision-cn", reason: "Vendor tidak lagi beroperasi di Indonesia.", mission: M, mission_row: ROW, created_at: AT },
    ])
    // already obsolete: no second row
    await fx.up({ obsolete: [{ id: "vendor:hikvision-cn", reason: "Lagi." }] })
    expect(count(fx, "meta_obsolete")).toBe(1)
    // a value row keeps its reason in attr_value.note, not here
    await fx.up({ records: [{ "vendor.name": "Dahua", "vendor.country": "China", source_ref: "SRC-013" }] })
    await fx.up({ obsolete: [{ id: "U-000004/000001", reason: "Negara salah ketik." }] })
    expect(count(fx, "meta_obsolete")).toBe(1)
    const e = await errorOf(() => fx.host.writeMission(M, fx.deps, (db) => db.run(`DELETE FROM meta_obsolete`)))
    expect(String(e.message)).toContain("no delete on meta_obsolete")
    expect(JSON.stringify(fx.logs)).not.toContain("beroperasi")
  })
})

// ---- a minimal XLSX (stored ZIP entries; the reader accepts method 0) ----
function le(v: number, w: 2 | 4): number[] {
  return Array.from({ length: w }, (_, i) => Math.floor(v / 2 ** (8 * i)) & 0xff)
}
function zipStored(files: [string, string][]): Uint8Array {
  const enc = new TextEncoder()
  const pieces: number[] = []
  const central: number[] = []
  for (const [name, body] of files) {
    const nb = Array.from(enc.encode(name))
    const data = Array.from(enc.encode(body))
    const offset = pieces.length
    pieces.push(...le(0x04034b50, 4), ...le(20, 2), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...le(data.length, 4), ...le(data.length, 4), ...le(nb.length, 2), 0, 0, ...nb, ...data)
    central.push(...le(0x02014b50, 4), 20, 0, ...le(20, 2), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...le(data.length, 4), ...le(data.length, 4), ...le(nb.length, 2), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...le(offset, 4), ...nb)
  }
  const at = pieces.length
  return new Uint8Array([...pieces, ...central, ...le(0x06054b50, 4), 0, 0, 0, 0, ...le(files.length, 2), ...le(files.length, 2), ...le(central.length, 4), ...le(at, 4), 0, 0])
}
function xlsx(sheet: string, rows: string[][]): Uint8Array {
  const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`
  const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
  const cols = "ABCDEFGH"
  const data = rows.map((r, i) => `<row r="${i + 1}">${r.map((v, j) => `<c r="${cols[j]}${i + 1}" t="inlineStr"><is><t>${v}</t></is></c>`).join("")}</row>`).join("")
  return zipStored([
    ["[Content_Types].xml", `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`],
    ["_rels/.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ["xl/workbook.xml", `<?xml version="1.0"?><workbook ${NS}><sheets><sheet name="${sheet}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ["xl/_rels/workbook.xml.rels", `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/></Relationships>`],
    ["xl/worksheets/sheet1.xml", `<?xml version="1.0"?><worksheet ${NS}><sheetData>${data}</sheetData></worksheet>`],
  ])
}

describe("C113: dataset rows get a source_ref locator from the place the import recorded", () => {
  async function mapped(fx: Fx, dataset: string): Promise<void> {
    await fx.host.writeMission(M, fx.deps, (db) => {
      for (const [col, concept] of [
        ["nama", "vendor.name"],
        ["harga_rp", "vendor.unit_price"],
      ]) {
        db.run(`INSERT INTO meta_mapping (dataset, column_name, concept_id, transform, status, mission, mission_row, created_at, updated_at) VALUES (?, ?, ?, NULL, 'active', ?, 'S2', ?, ?)`, [dataset, col!, concept!, M, AT, AT])
      }
    })
  }

  test("XLSX: meta_import.sheet; rows get <source>#sheet=<name>;row=<sheet row>", async () => {
    const fx = await fixture()
    writeFileSync(join(fx.proj, "vendors.xlsx"), xlsx("Harga 2024", [["Nama", "Harga (Rp)"], ["Hikvision CN", "15000"], ["Dahua", "9500"]]))
    await importData({ mission: M, row: ROW, source: "SRC-013", dataset: "vendor_workbook", path: "vendors.xlsx" }, { host: fx.host, paths: fx.deps, now: () => new Date(AT) })
    expect(fx.q(`SELECT sheet, json_pointer FROM meta_import`)).toEqual([{ sheet: "Harga 2024", json_pointer: null }])
    await mapped(fx, "vendor_workbook")
    await fx.up({ fromDataset: { dataset: "vendor_workbook" } })
    expect(fx.q(`SELECT id, source_ref FROM ent_vendor ORDER BY id`)).toEqual([
      { id: "vendor:dahua", source_ref: "SRC-013#sheet=Harga 2024;row=3" },
      { id: "vendor:hikvision-cn", source_ref: "SRC-013#sheet=Harga 2024;row=2" },
    ])
    expect(fx.q(`SELECT source_ref FROM attr_value WHERE entity_id = 'vendor:dahua'`)).toEqual([{ source_ref: "SRC-013#sheet=Harga 2024;row=3" }])
  })

  test("JSON: meta_import.json_pointer; rows get <source>#json=<pointer>/<element index>; CSV unchanged (line=)", async () => {
    const fx = await fixture()
    writeFileSync(join(fx.proj, "vendors.json"), JSON.stringify({ data: { items: [{ Nama: "Hikvision CN", "Harga (Rp)": 15000 }, { Nama: "Axis", "Harga (Rp)": 21000 }] } }))
    await importData({ mission: M, row: ROW, source: "SRC-021", dataset: "vendor_feed", path: "vendors.json", jsonPointer: "/data/items" }, { host: fx.host, paths: fx.deps, now: () => new Date(AT) })
    writeFileSync(join(fx.proj, "vendors.csv"), "Nama,Harga (Rp)\nBosch,30000\n")
    await importData({ mission: M, row: ROW, source: "SRC-013", dataset: "vendor_table", path: "vendors.csv" }, { host: fx.host, paths: fx.deps, now: () => new Date(AT) })
    expect(fx.q(`SELECT id, sheet, json_pointer FROM meta_import ORDER BY id`)).toEqual([
      { id: "I-000001", sheet: null, json_pointer: "/data/items" },
      { id: "I-000002", sheet: null, json_pointer: null },
    ])
    await mapped(fx, "vendor_feed")
    await mapped(fx, "vendor_table")
    await fx.up({ fromDataset: { dataset: "vendor_feed" } })
    await fx.up({ fromDataset: { dataset: "vendor_table" } })
    expect(fx.q(`SELECT id, source_ref FROM ent_vendor ORDER BY id`)).toEqual([
      { id: "vendor:axis", source_ref: "SRC-021#json=/data/items/1" },
      { id: "vendor:bosch", source_ref: "SRC-013#line=2" },
      { id: "vendor:hikvision-cn", source_ref: "SRC-021#json=/data/items/0" },
    ])
  })

  test("datasetSourceRef: forms, fallbacks to the bare register id; checkSourceRef accepts json=", () => {
    expect(datasetSourceRef("SRC-013", "csv", 4, { sheet: null, jsonPointer: null })).toBe("SRC-013#line=4")
    expect(datasetSourceRef("SRC-013", "md", 4, { sheet: null, jsonPointer: null })).toBe("SRC-013#line=4")
    expect(datasetSourceRef("SRC-013", "xlsx", 7, { sheet: "RAB", jsonPointer: null })).toBe("SRC-013#sheet=RAB;row=7")
    expect(datasetSourceRef("SRC-013", "json", 1, { sheet: null, jsonPointer: "" })).toBe("SRC-013#json=/0")
    // an import before C113 (no place), a sheet name the locator cannot carry, a ref over 300 characters
    expect(datasetSourceRef("SRC-013", "xlsx", 7, { sheet: null, jsonPointer: null })).toBe("SRC-013")
    expect(datasetSourceRef("SRC-013", "xlsx", 7, { sheet: "A;B", jsonPointer: null })).toBe("SRC-013")
    expect(datasetSourceRef("SRC-013", "xlsx", 7, { sheet: "A#B", jsonPointer: null })).toBe("SRC-013")
    expect(datasetSourceRef("SRC-013", "json", 1, { sheet: null, jsonPointer: `/${"k".repeat(300)}` })).toBe("SRC-013")
    expect(checkSourceRef("SRC-021#json=/data/items/3")).toBe("SRC-021")
    let e: { code?: string; details?: Record<string, unknown> } = {}
    try {
      checkSourceRef("SRC-021#json=data")
    } catch (x) {
      e = x as never
    }
    expect([e.code, e.details?.reason]).toEqual(["DATA_SOURCE_REF_INVALID", "locator"])
  })
})

describe("C113: the store layer does not import mcp-host", () => {
  test("no file of DS/src/data-store imports from mcp-host; concept-values.ts lives in data-store", () => {
    const dir = join(dirname(fileURLToPath(import.meta.url)), "../../src/data-store")
    const offenders = readdirSync(dir)
      .filter((f) => f.endsWith(".ts"))
      .filter((f) => /from\s+["'][^"']*mcp-host[^"']*["']/.test(readFileSync(join(dir, f), "utf8")))
    expect(offenders).toEqual([])
    expect(readdirSync(dir)).toContain("concept-values.ts")
    expect(readdirSync(join(dir, "../mcp-host/data"))).not.toContain("concept-values.ts")
  })
})
