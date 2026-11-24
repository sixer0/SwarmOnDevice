/**
 * Swarm 1.3.7 row G-V5 V5-D, ISSUE G13-2 (verification/08_g_walkthrough.md:150): the `data-log:` line of a query or
 * view that reads `attr_value` names the sources behind it. Rule (the walkthrough's suggested fix; `querySources`
 * stays metadata-only under R-G9, so the rows' own `source_ref` are not scanned): the distinct `meta_dataset.source`
 * of the active mappings of the active concepts named in the SQL (or a followed view's SQL), else of every active
 * concept.
 *
 * Runs under Node (`node --experimental-strip-types`, the query process in-process) and under bun (the G-6b1
 * child_process stand-in on Node 24; skipped by name without it), as G-6c.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import type { MissionPathDeps } from "../../src/data-store/data-path.ts"
import { queryClient, type QueryClient, type QueryTransport } from "../../src/data-store/query-client.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import type { DataQueryInput } from "../../src/data-store/types.ts"
import { queryData } from "../../src/mcp-host/data/query.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect, afterAll } = T

const NODE = process.env.G6B1_NODE ?? join(homedir(), ".swarm/tools/node/v24.22.0/bin/node")
const canRun = !isBun || existsSync(NODE)
const qtest = (name: string, fn: () => Promise<unknown>) => (canRun ? test(name, fn, 20_000) : test(`[no Node 24 at ${NODE}, skipped] ${name}`, () => undefined))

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

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `gv5d-src-${isBun ? "bun" : "node"}-`)))
const M = "2026-11-24_gv5d"
const ROW = "S4-2"
const AT = "2026-11-24T10:00:00.000Z"
let n = 0
let client: QueryClient | undefined

const src = (id: string, line: number) => `('${id}', 'sources/${id}.csv', '${"b".repeat(64)}', ${line}, 'active', '${M}', NULL, '${AT}', '${AT}')`
const ds = (name: string, source: string) => `('${name}', '${source}', 'src_${source.toLowerCase().replace("-", "")}_${name}', 'csv', 'sources/${source}.csv', 'active', '${M}', 'S1-3', '${AT}', '${AT}')`
const val = (id: string, entityId: string, concept: string, num: number | null, text: string | null, ref: string, status = "active") =>
  `('${id}', 'vendor', '${entityId}', '${concept}', ${text === null ? "NULL" : `'${text}'`}, ${num === null ? "NULL" : num}, ${num === null ? "NULL" : "'IDR'"}, '${ref}', NULL, '${M}', 'S4-1', '${AT}', '${AT}', '${status}')`

// Three sources: SRC-001 and SRC-002 feed vendor.price, SRC-003 feeds vendor.name only.
const SETUP = [
  `INSERT INTO "meta_source" ("id", "path", "sha256", "register_line", "status", "mission", "mission_row", "created_at", "updated_at") VALUES ${[src("SRC-001", 3), src("SRC-002", 4), src("SRC-003", 5)].join(", ")}`,
  `INSERT INTO "meta_dataset" ("name", "source", "table_name", "format", "path", "status", "mission", "mission_row", "created_at", "updated_at") VALUES ${[ds("price_a", "SRC-001"), ds("price_b", "SRC-002"), ds("names", "SRC-003")].join(", ")}`,
  `INSERT INTO "meta_column" ("dataset", "column_name", "source_label", "position", "mission", "mission_row", "created_at") VALUES ('price_a', 'harga', 'Harga', 1, '${M}', 'S1-3', '${AT}'), ('price_b', 'price', 'Price', 1, '${M}', 'S1-3', '${AT}'), ('names', 'name', 'Name', 1, '${M}', 'S1-3', '${AT}')`,
  `INSERT INTO "meta_concept" ("id", "entity", "attribute", "term", "type", "unit", "description", "promoted", "status", "mission", "mission_row", "created_at", "updated_at") VALUES
     ('vendor.name', 'vendor', 'name', 'nama vendor', 'text', NULL, 'Nama dagang vendor sebagaimana terdaftar.', 1, 'active', '${M}', 'S2-1', '${AT}', '${AT}'),
     ('vendor.price', 'vendor', 'price', 'harga', 'money', 'IDR', 'Harga penawaran vendor sebelum pajak dalam rupiah.', 1, 'active', '${M}', 'S2-1', '${AT}', '${AT}')`,
  `INSERT INTO "meta_mapping" ("dataset", "column_name", "concept_id", "transform", "status", "mission", "mission_row", "created_at", "updated_at") VALUES
     ('price_a', 'harga', 'vendor.price', NULL, 'active', '${M}', 'S2-1', '${AT}', '${AT}'),
     ('price_b', 'price', 'vendor.price', NULL, 'active', '${M}', 'S2-1', '${AT}', '${AT}'),
     ('names', 'name', 'vendor.name', NULL, 'active', '${M}', 'S2-1', '${AT}', '${AT}')`,
  `INSERT INTO "attr_value" ("id", "entity", "entity_id", "concept_id", "value_text", "value_num", "unit", "source_ref", "note", "mission", "mission_row", "created_at", "updated_at", "status") VALUES
     ${[
       val("av-1", "vendor:alpha", "vendor.price", 1_000_000, null, "SRC-001#sheet=a;row=2"),
       val("av-2", "vendor:beta", "vendor.price", 2_500_000, null, "SRC-002#line=3"),
       val("av-3", "vendor:alpha", "vendor.name", null, "Alpha", "SRC-003#line=2"),
     ].join(",\n     ")}`,
  `CREATE VIEW "v_price_total" AS SELECT sum("value_num") AS total FROM "attr_value" WHERE "concept_id" = 'vendor.price' AND "status" = 'active'`,
]

async function fixture() {
  const root = join(BASE, `s${++n}`)
  const proj = join(root, "proj")
  mkdirSync(proj, { recursive: true })
  const deps: MissionPathDeps = { projectDirOf: (m) => (m === M ? proj : undefined), fileRoot: root }
  const host = new DataStoreHost()
  host.openMission(M, deps, { create: true })
  host.readMission(M, deps, (db) => applySystemMigrations(db, { release: "1.3.7-test", now: () => 1_764_000_000_000 }))
  await host.writeMission(M, deps, (db) => SETUP.forEach((s) => db.exec(s)))
  client ??= queryClient(await transport())
  return (i: Partial<DataQueryInput>) =>
    queryData({ mission: M, ...i } as DataQueryInput, { host, paths: deps, query: client!, now: () => new Date("2026-11-24T11:00:00.000Z") })
}

describe("G-V5 G13-2: data-log sources of attr_value reads", () => {
  qtest("query naming one concept: the sources of that concept's mapped datasets (walkthrough step 21 shape)", async () => {
    const run = await fixture()
    const out = await run({ sql: `SELECT sum(value_num) AS price FROM attr_value WHERE concept_id = 'vendor.price' AND status = 'active'`, row: ROW, save: { purpose: "total_price" } })
    expect(out.rows).toEqual([[3_500_000]])
    expect(out.dataLog).toBe(`data-log: query ${out.evidence} total price | 1 rows | sources SRC-001, SRC-002 | ${M}/${ROW}`)
  })

  qtest("query naming no concept: the sources of every active concept", async () => {
    const run = await fixture()
    const out = await run({ sql: `SELECT count(*) AS n FROM attr_value`, row: ROW, save: { purpose: "value_count" } })
    expect(out.dataLog).toBe(`data-log: query ${out.evidence} value count | 1 rows | sources SRC-001, SRC-002, SRC-003 | ${M}/${ROW}`)
  })

  qtest("view over attr_value: the concept named in the view's own SQL is followed", async () => {
    const run = await fixture()
    const out = await run({ view: "v_price_total", row: ROW })
    expect(out.rows).toEqual([[3_500_000]])
    expect(out.dataLog).toBe(`data-log: query ${out.evidence} v_price_total | 1 rows | sources SRC-001, SRC-002 | ${M}/${ROW}`)
  })

  qtest("a query that reads no register table still logs no sources", async () => {
    const run = await fixture()
    const out = await run({ sql: `SELECT 1 AS one`, row: ROW, save: { purpose: "one" } })
    expect(out.dataLog).toBe(`data-log: query ${out.evidence} one | 1 rows | sources - | ${M}/${ROW}`)
  })
})
