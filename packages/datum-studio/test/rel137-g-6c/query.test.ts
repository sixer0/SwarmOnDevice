/**
 * Swarm 1.3.7 group G row G-6c: the core of `studio_data_query` (spec G 3.7; register rev 2 sections 1 row 6, 2.1
 * row 33, 3.1 rows 16-17, 4; delta collection rule 3.2, 3.3, 4.3; decision U17).
 *
 * Verification (blueprint rev 3b): the registerEntry `src` and the evidence token match `data:Q-NNNN#<16 hex>`; a run
 * with `row` writes one `meta_query_run` row plus the `data-log:` line, and the G-14b evidence reader accepts the
 * token for that mission and row; `DATA_QUERY_UNKNOWN`; guard codes pass through and nothing is written.
 *
 * Runs under Node (`node --experimental-strip-types`, the guard lane: the query process module runs in-process on
 * node:sqlite) and under bun (the query process is the G-6b1 child_process stand-in on Node 24; skipped by name
 * without it). Fixtures live in the OS temp folder only.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { DataToolError } from "../../src/data-store/codes.ts"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import type { MissionPathDeps } from "../../src/data-store/data-path.ts"
import { ProjectDataEvidence } from "../../src/data-store/data-evidence.ts"
import { queryClient, type QueryClient, type QueryTransport } from "../../src/data-store/query-client.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import type { DataQueryInput } from "../../src/data-store/types.ts"
import { dataEvidenceRef } from "../../src/store/mission/output-target.ts"
import { checkQueryInput, decimalsOf, queryData, queryLogLine, queryToken, sha256Hex, viewQuerySql, type DataQueryDeps } from "../../src/mcp-host/data/query.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect, afterAll } = T

const NODE = process.env.G6B1_NODE ?? join(homedir(), ".swarm/tools/node/v24.22.0/bin/node")
const canRun = !isBun || existsSync(NODE)
const qtest = (name: string, fn: () => Promise<unknown>) => (canRun ? test(name, fn, 20_000) : test(`[no Node 24 at ${NODE}, skipped] ${name}`, () => undefined))

/** Node: the query process module in this process. Bun: the G-6b1 stand-in (bun has no node:sqlite). */
const closers: (() => void)[] = []
async function transport(): Promise<QueryTransport> {
  if (!isBun) {
    const { runQueryRequest } = await import("../../src/data-store/query-process.ts")
    return { run: async (r) => runQueryRequest(r) }
  }
  const { childProcessTransport } = await import("../../src/data-store/query-child-transport.ts")
  const t = childProcessTransport({ execPath: NODE })
  closers.push(() => t.close())
  return t
}
afterAll(() => closers.forEach((c) => c()))

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `g6c-${isBun ? "bun" : "node"}-`)))
const M = "2026-11-24_g6c"
const ROW = "S4-2"
const AT = "2026-11-24T10:00:00.000Z"
const RAN = "2026-11-24T11:00:00.000Z"
let n = 0
let client: QueryClient | undefined

interface Fx {
  proj: string
  deps: MissionPathDeps
  host: DataStoreHost
  logs: { level: string; context: Record<string, unknown> }[]
  run: (i: Partial<DataQueryInput>, extra?: Partial<DataQueryDeps>) => ReturnType<typeof queryData>
  q: <R = Record<string, unknown>>(sql: string, p?: (string | number)[]) => R[]
}

const SETUP = [
  `INSERT INTO "meta_source" ("id", "path", "sha256", "register_line", "status", "mission", "mission_row", "created_at", "updated_at") VALUES ('SRC-013', 'sources/a.csv', '${"b".repeat(64)}', 3, 'active', '${M}', NULL, '${AT}', '${AT}'), ('SRC-021', 'sources/b.csv', '${"c".repeat(64)}', 4, 'active', '${M}', NULL, '${AT}', '${AT}')`,
  `INSERT INTO "meta_dataset" ("name", "source", "table_name", "format", "path", "status", "mission", "mission_row", "created_at", "updated_at") VALUES ('vendor_list', 'SRC-013', 'src_src013_vendor_list', 'csv', 'sources/a.csv', 'active', '${M}', 'S1-3', '${AT}', '${AT}'), ('price_list', 'SRC-021', 'src_src021_price_list', 'csv', 'sources/b.csv', 'active', '${M}', 'S1-3', '${AT}', '${AT}')`,
  `INSERT INTO "meta_column" ("dataset", "column_name", "source_label", "position", "mission", "mission_row", "created_at") VALUES ('vendor_list', 'name', 'Name', 1, '${M}', 'S1-3', '${AT}'), ('price_list', 'price', 'Harga', 1, '${M}', 'S1-3', '${AT}')`,
  `INSERT INTO "meta_concept" ("id", "entity", "attribute", "term", "type", "unit", "description", "promoted", "status", "mission", "mission_row", "created_at", "updated_at") VALUES
     ('vendor.name', 'vendor', 'name', 'nama vendor', 'text', NULL, 'Nama dagang vendor sebagaimana terdaftar.', 1, 'active', '${M}', 'S2-1', '${AT}', '${AT}'),
     ('vendor.unit_price', 'vendor', 'unit_price', 'harga satuan', 'money', 'IDR', 'Harga satuan barang sebelum pajak dari vendor.', 1, 'active', '${M}', 'S2-1', '${AT}', '${AT}')`,
  `INSERT INTO "meta_mapping" ("dataset", "column_name", "concept_id", "transform", "status", "mission", "mission_row", "created_at", "updated_at") VALUES ('vendor_list', 'name', 'vendor.name', NULL, 'active', '${M}', 'S2-1', '${AT}', '${AT}'), ('price_list', 'price', 'vendor.unit_price', NULL, 'active', '${M}', 'S2-1', '${AT}', '${AT}')`,
  `CREATE TABLE "ent_vendor" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL, "unit_price" REAL, "note" TEXT)`,
  `INSERT INTO "ent_vendor" VALUES ('vendor:alpha', 'Alpha', 1250.5, 'ok'), ('vendor:beta', 'Beta', 900, 'ok'), ('vendor:gamma', 'Gamma', 1100, 'ok')`,
  `CREATE VIEW "v_price_by_vendor" AS SELECT "name", "unit_price" FROM "ent_vendor"`,
]

async function fixture(o: { db?: boolean } = {}): Promise<Fx> {
  const root = join(BASE, `s${++n}`)
  const proj = join(root, "proj")
  mkdirSync(proj, { recursive: true })
  const deps: MissionPathDeps = { projectDirOf: (m) => (m === M ? proj : undefined), fileRoot: root }
  const host = new DataStoreHost()
  if (o.db !== false) {
    host.openMission(M, deps, { create: true })
    host.readMission(M, deps, (db) => applySystemMigrations(db, { release: "1.3.7-test", now: () => 1_764_000_000_000 }))
    await host.writeMission(M, deps, (db) => SETUP.forEach((s) => db.exec(s)))
  }
  client ??= queryClient(await transport())
  const logs: Fx["logs"] = []
  const run: Fx["run"] = (i, extra = {}) =>
    queryData({ mission: M, ...i } as DataQueryInput, {
      host,
      paths: deps,
      query: client!,
      now: () => new Date(RAN),
      log: (level, _s, _e, context) => logs.push({ level, context }),
      ...extra,
    })
  const q: Fx["q"] = (sql, p = []) => host.readMission(M, deps, (db) => db.all(sql, p)) as never
  return { proj, deps, host, logs, run, q }
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p
    return "resolved"
  } catch (e) {
    return (e as { code?: string }).code ?? "no-code"
  }
}

const TOKEN_Q = /^data:Q-[0-9]{4}#[0-9a-f]{16}$/
const PRICE_SQL = `SELECT sum("unit_price") AS unit_price FROM ent_vendor`

describe("G-6c input checks (no database touched)", () => {
  const bad = (i: Record<string, unknown>) => {
    try {
      checkQueryInput({ mission: M, ...i } as unknown as DataQueryInput)
      return "accepted"
    } catch (e) {
      return e instanceof DataToolError ? e.code : "other"
    }
  }
  test("exactly one source; save needs sql and row; caps on limit and params", () => {
    expect(bad({})).toBe("DATA_QUERY_INVALID")
    expect(bad({ sql: "SELECT 1", view: "v_a" })).toBe("DATA_QUERY_INVALID")
    expect(bad({ sql: "SELECT 1", save: { purpose: "total_price" } })).toBe("DATA_QUERY_INVALID")
    expect(bad({ view: "v_price_by_vendor", row: ROW, save: { purpose: "x" } })).toBe("DATA_QUERY_INVALID")
    expect(bad({ sql: "SELECT 1", limit: 0 })).toBe("DATA_QUERY_INVALID")
    expect(bad({ sql: "SELECT 1", limit: 1_001 })).toBe("DATA_QUERY_INVALID")
    expect(bad({ sql: "SELECT 1", params: new Array(51).fill(1) })).toBe("DATA_QUERY_INVALID")
    expect(bad({ sql: "x".repeat(20_001) })).toBe("DATA_QUERY_INVALID")
    expect(bad({ queryId: "Q-7" })).toBe("DATA_QUERY_INVALID")
    expect(bad({ view: "price_by_vendor" })).toBe("DATA_QUERY_INVALID")
    expect(bad({ sql: "SELECT ?", params: ["a", 1, null], limit: 1_000 })).toBe("accepted")
    expect(bad({ sql: "SELECT 1", row: ROW, save: { purpose: "total_price" } })).toBe("accepted")
  })

  test("token, log line and register helpers", () => {
    const h = "3f9a0c1b2d4e5f60" + "a".repeat(48)
    expect(queryToken({ queryId: "Q-0007" }, h)).toBe("data:Q-0007#3f9a0c1b2d4e5f60")
    expect(queryToken({ view: "v_price_by_vendor" }, h)).toBe("data:v_price_by_vendor#3f9a0c1b2d4e5f60")
    expect(queryLogLine({ token: "data:Q-0007#3f9a0c1b2d4e5f60", what: "price by vendor", rows: 142, sources: ["SRC-013", "SRC-021"], mission: "2026-11-24_x", row: "S4-2" })).toBe(
      "data-log: query data:Q-0007#3f9a0c1b2d4e5f60 price by vendor | 142 rows | sources SRC-013, SRC-021 | 2026-11-24_x/S4-2",
    )
    expect(dataEvidenceRef(queryToken({ queryId: "Q-0007" }, h))).toEqual({ kind: "query", queryId: "Q-0007", hash: "3f9a0c1b2d4e5f60" })
    expect([decimalsOf(900), decimalsOf(1250.5), decimalsOf(0.125), decimalsOf(1 / 3)]).toEqual([0, 1, 3, 3])
    expect(viewQuerySql("v_price_by_vendor")).toBe('SELECT * FROM "v_price_by_vendor"')
  })
})

describe("G-6c studio_data_query", () => {
  qtest("ad hoc sql without row: rows and hash, no Q id, no run, no token; the sentence says to save", async () => {
    const f = await fixture()
    const out = await f.run({ sql: `SELECT "name" FROM ent_vendor ORDER BY "name"` })
    expect(out.columns).toEqual(["name"])
    expect(out.rows).toEqual([["Alpha"], ["Beta"], ["Gamma"]])
    expect(out.rowCount).toBe(3)
    expect(out.resultSha256).toMatch(/^[0-9a-f]{64}$/)
    expect(out.schemaVersion).toBe(1)
    expect([out.queryId, out.runId, out.evidence, out.dataLog, out.registerEntry]).toEqual([undefined, undefined, undefined, undefined, undefined])
    expect(out.sentence).toContain("simpan dengan save")
    expect(f.q(`SELECT count(*) AS n FROM meta_query_run`)).toEqual([{ n: 0 }])
  })

  qtest("save with row: Q-0001 in meta_query, one meta_query_run row, token data:Q-NNNN#16hex, data-log line, registerEntry src = token", async () => {
    const f = await fixture()
    const out = await f.run({ sql: PRICE_SQL, row: ROW, save: { purpose: "total_price" } })
    expect(out.queryId).toBe("Q-0001")
    expect(out.runId).toBe("R-000001")
    expect(out.evidence!).toMatch(TOKEN_Q)
    expect(out.evidence).toBe(`data:Q-0001#${out.resultSha256.slice(0, 16)}`)
    expect(out.registerEntry).toEqual({ v: 3250.5, dec: 1, unit: "IDR", mark: "DITURUNKAN", src: out.evidence })
    expect(out.registerEntry!.src).toMatch(TOKEN_Q)
    expect(out.dataLog).toBe(`data-log: query ${out.evidence} total price | 1 rows | sources SRC-013, SRC-021 | ${M}/${ROW}`)
    expect(f.q(`SELECT id, purpose, sql, sql_sha256, status, mission, mission_row FROM meta_query`)).toEqual([
      { id: "Q-0001", purpose: "total_price", sql: PRICE_SQL, sql_sha256: sha256Hex(PRICE_SQL), status: "active", mission: M, mission_row: ROW },
    ])
    expect(f.q(`SELECT * FROM meta_query_run`)).toEqual([
      { id: "R-000001", kind: "query", query_id: "Q-0001", view: null, sql_sha256: sha256Hex(PRICE_SQL), result_sha256: out.resultSha256, row_count: 1, mission: M, mission_row: ROW, ran_at: RAN },
    ])
    // R-G11: no SQL text and no value in the line or the log
    expect(out.dataLog!.includes("SELECT")).toBe(false)
    expect(out.dataLog!.includes("3250")).toBe(false)
    expect(JSON.stringify(f.logs).includes("SELECT")).toBe(false)
    expect(JSON.stringify(f.logs).includes("3250")).toBe(false)
  })

  qtest("the G-14b evidence reader accepts the token for this mission and row and calls it foreign for another row", async () => {
    const f = await fixture()
    const out = await f.run({ sql: PRICE_SQL, row: ROW, save: { purpose: "total_price" } })
    const ref = dataEvidenceRef(out.evidence!)!
    const reader = new ProjectDataEvidence()
    await f.host.settled()
    expect(reader.facts(f.proj, ref, M, ROW)).toEqual({ state: "records", own: Date.parse(RAN), foreign: false })
    expect(reader.facts(f.proj, ref, M, "S9-1")).toEqual({ state: "records", own: null, foreign: true })
  })

  qtest("same SQL saved again reuses Q-0001 and logs a second run; queryId re-run gives the same token", async () => {
    const f = await fixture()
    const a = await f.run({ sql: PRICE_SQL, row: ROW, save: { purpose: "total_price" } })
    const b = await f.run({ sql: PRICE_SQL, row: ROW, save: { purpose: "price_total" } })
    expect([b.queryId, b.runId]).toEqual(["Q-0001", "R-000002"])
    const c = await f.run({ queryId: "Q-0001", row: "S4-3" })
    expect([c.queryId, c.runId, c.evidence]).toEqual(["Q-0001", "R-000003", a.evidence])
    const d = await f.run({ queryId: "Q-0001" })
    expect([d.runId, d.evidence, d.registerEntry?.src]).toEqual([undefined, undefined, a.evidence])
    expect(f.q(`SELECT count(*) AS n FROM meta_query`)).toEqual([{ n: 1 }])
    expect(f.q(`SELECT id, query_id, mission_row FROM meta_query_run ORDER BY id`)).toEqual([
      { id: "R-000001", query_id: "Q-0001", mission_row: ROW },
      { id: "R-000002", query_id: "Q-0001", mission_row: ROW },
      { id: "R-000003", query_id: "Q-0001", mission_row: "S4-3" },
    ])
  })

  qtest("view with row: token data:v_<purpose>#16hex, run row names the view, sources followed through the view", async () => {
    const f = await fixture()
    const out = await f.run({ view: "v_price_by_vendor", row: ROW, limit: 2 })
    expect(out.columns).toEqual(["name", "unit_price"])
    expect(out.rows.length).toBe(2)
    expect([out.rowCount, out.truncated]).toEqual([3, true])
    expect(out.evidence).toBe(`data:v_price_by_vendor#${out.resultSha256.slice(0, 16)}`)
    expect(out.dataLog).toBe(`data-log: query ${out.evidence} v_price_by_vendor | 3 rows | sources SRC-013, SRC-021 | ${M}/${ROW}`)
    expect(f.q(`SELECT query_id, view, sql_sha256 FROM meta_query_run`)).toEqual([{ query_id: null, view: "v_price_by_vendor", sql_sha256: sha256Hex(viewQuerySql("v_price_by_vendor")) }])
    expect(dataEvidenceRef(out.evidence!)).toEqual({ kind: "view", view: "v_price_by_vendor", hash: out.resultSha256.slice(0, 16) })
  })

  qtest("ad hoc sql with row logs a run without a query id (U17 gate) but gives no token", async () => {
    const f = await fixture()
    const out = await f.run({ sql: PRICE_SQL, row: ROW })
    expect([out.runId, out.queryId, out.evidence, out.registerEntry]).toEqual(["R-000001", undefined, undefined, undefined])
    expect(f.q(`SELECT query_id, view, mission, mission_row FROM meta_query_run`)).toEqual([{ query_id: null, view: null, mission: M, mission_row: ROW }])
  })

  qtest("no registerEntry for a text cell, two cells, or a column that is no concept with a unit", async () => {
    const f = await fixture()
    const a = await f.run({ sql: `SELECT "name" FROM ent_vendor WHERE "id" = ?`, params: ["vendor:alpha"], row: ROW, save: { purpose: "alpha_name" } })
    const b = await f.run({ sql: `SELECT count(*) AS total FROM ent_vendor`, row: ROW, save: { purpose: "vendor_count" } })
    const c = await f.run({ sql: `SELECT max("unit_price") AS unit_price, min("unit_price") AS low FROM ent_vendor`, row: ROW, save: { purpose: "price_range" } })
    expect([a.registerEntry, b.registerEntry, c.registerEntry]).toEqual([undefined, undefined, undefined])
    expect([a.evidence, b.evidence, c.evidence].every((t) => TOKEN_Q.test(t!))).toBe(true)
  })

  qtest("DATA_QUERY_UNKNOWN: unknown or obsolete saved query, unknown view; nothing written", async () => {
    const f = await fixture()
    await f.run({ sql: PRICE_SQL, row: ROW, save: { purpose: "total_price" } })
    await f.host.writeMission(M, f.deps, (db) => db.run(`UPDATE meta_query SET status = 'obsolete' WHERE id = 'Q-0001'`))
    expect(await codeOf(f.run({ queryId: "Q-0099", row: ROW }))).toBe("DATA_QUERY_UNKNOWN")
    expect(await codeOf(f.run({ queryId: "Q-0001", row: ROW }))).toBe("DATA_QUERY_UNKNOWN")
    expect(await codeOf(f.run({ view: "v_missing", row: ROW }))).toBe("DATA_QUERY_UNKNOWN")
    expect(f.q(`SELECT count(*) AS n FROM meta_query_run`)).toEqual([{ n: 1 }])
  })

  qtest("guard refusals pass through with their code and write nothing, even with row and save", async () => {
    const f = await fixture()
    expect(await codeOf(f.run({ sql: `SELECT 1; DELETE FROM ent_vendor`, row: ROW, save: { purpose: "total_price" } }))).toBe("DATA_QUERY_MULTI")
    expect(await codeOf(f.run({ sql: `WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c WHERE i < 5) SELECT i FROM c`, row: ROW }))).toBe("DATA_QUERY_DENIED")
    expect(await codeOf(f.run({ sql: `ATTACH DATABASE ':memory:' AS x`, row: ROW }))).toBe("DATA_QUERY_DENIED")
    const del = await codeOf(f.run({ sql: `DELETE FROM ent_vendor`, row: ROW }))
    expect(["DATA_QUERY_DENIED", "DATA_QUERY_NOT_READ_ONLY"].includes(del)).toBe(true)
    expect(await codeOf(f.run({ sql: `SELECT nope FROM ent_vendor`, row: ROW }))).toBe("DATA_QUERY_INVALID")
    expect(f.q(`SELECT (SELECT count(*) FROM meta_query) AS q, (SELECT count(*) FROM meta_query_run) AS r, (SELECT count(*) FROM ent_vendor) AS v`)).toEqual([{ q: 0, r: 0, v: 3 }])
  })

  qtest("purpose follows the name rule; DATA_DB_MISSING without a database; no broker -> DATA_QUERY_UNAVAILABLE", async () => {
    const f = await fixture()
    expect(await codeOf(f.run({ sql: PRICE_SQL, row: ROW, save: { purpose: "Total Price" } }))).toBe("DATA_NAME_INVALID")
    expect(await codeOf(f.run({ sql: PRICE_SQL, row: ROW, save: { purpose: "ttl_prc" } }))).toBe("DATA_NAME_ABBREVIATION")
    expect(await codeOf(f.run({ sql: PRICE_SQL, row: ROW }, { query: queryClient(null) }))).toBe("DATA_QUERY_UNAVAILABLE")
    expect(f.q(`SELECT count(*) AS n FROM meta_query_run`)).toEqual([{ n: 0 }])
    const g = await fixture({ db: false })
    expect(await codeOf(g.run({ sql: PRICE_SQL }))).toBe("DATA_DB_MISSING")
  })

  qtest("row check: a refusing preamble stops the call before the query runs and nothing is written", async () => {
    const f = await fixture()
    const seen: string[] = []
    const checkRow = (m: string, r: string) => {
      seen.push(`${m}/${r}`)
      throw new DataToolError("DATA_ROW_NOT_RUNNING", "row is not running", { row: r })
    }
    expect(await codeOf(f.run({ sql: PRICE_SQL, row: "S4-9", save: { purpose: "total_price" } }, { checkRow }))).toBe("DATA_ROW_NOT_RUNNING")
    expect(seen).toEqual([`${M}/S4-9`])
    await f.run({ sql: PRICE_SQL }, { checkRow })
    expect(seen.length).toBe(1)
    expect(f.q(`SELECT (SELECT count(*) FROM meta_query) AS q, (SELECT count(*) FROM meta_query_run) AS r`)).toEqual([{ q: 0, r: 0 }])
  })
})
