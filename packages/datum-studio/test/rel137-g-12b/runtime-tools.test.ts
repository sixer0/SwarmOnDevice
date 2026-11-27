/**
 * Swarm 1.3.7 group G row G-12b: crafted inputs for threats R-G7..R-G12 (spec G section 8; delta Q 4 for R-G9)
 * end to end through the registered host tools, plus the controller's G-12b items C98, C101 and C104.
 *
 * The tool table is built as start.ts builds it (G-9a): one DataStoreHost shared by `dataHostExtension` and the mission
 * tools (`missionTools` with `dataStore`, G-10a). Each tool is called with raw arguments through its
 * `HostToolExtension.call`, as the MCP server routes a tools/call. R-G9 runs through the Node query process stand-in
 * (`queryClient(childProcessTransport)`, G-6b1); "no broker" is `queryClient(null)`, what the host gets when the desktop
 * broker is off. The desktop broker itself is driven in broker-protocol.test.ts; the Node-lane guards in
 * guards-node.test.ts.
 *
 * One named test per threat ("R-G<n>: ..."), each giving the named refusal. Nothing here weakens a guard: fixtures are
 * made by another connection, as the person's own SQLite app or a hostile program would. bun only (the host layer
 * imports the vendored MCP kit). Query steps need Node 24 for the stand-in; without it they register as skipped.
 * Fixtures live in the OS temp folder only.
 * Run: bun test test/rel137-g-12b/runtime-tools.test.ts
 */
import { afterAll, describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { DATA_BUSY_TIMEOUT_MS, MC_SUMMARY_BUDGET_MS, QUERY_GRACE_MS, QUERY_TIMEOUT_MS } from "../../src/data-store/constants.ts"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { ensureDataDir, resolveDataPath } from "../../src/data-store/data-path.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import { childProcessTransport } from "../../src/data-store/query-child-transport.ts"
import { queryClient } from "../../src/data-store/query-client.ts"
import { dataHostExtension, type DataExtensionStore } from "../../src/mcp-host/data/extension.ts"
import { missionTools } from "../../src/mcp-host/mission/mission-tools.ts"
import type { HostToolExtension, HostToolSession } from "../../src/mcp-host/tool-table.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { StoreTx } from "../../src/store/types.ts"

const NODE = process.env.G6B1_NODE ?? path.join(homedir(), ".swarm/tools/node/v24.22.0/bin/node")
const canQuery = existsSync(NODE)
const queryTest = (name: string, fn: () => Promise<unknown>, timeout?: number) => (canQuery ? test(name, fn, timeout) : test(`[no Node 24 at ${NODE}, skipped] ${name}`, () => undefined))

const BASE = realpathSync(mkdtempSync(path.join(tmpdir(), "rel137-g12b-")))
const ROOT = path.join(BASE, "root")
const PROJ = path.join(ROOT, "proj")
const PROJ_FOREIGN = path.join(ROOT, "proj-foreign")
const PROJ_HELD = path.join(ROOT, "proj-held")
for (const dir of [PROJ, PROJ_FOREIGN, PROJ_HELD]) mkdirSync(dir, { recursive: true })
const M = "2026-11-24_g12b-runtime"
const M_FOREIGN = "2026-11-24_g12b-foreign"
const M_HELD = "2026-11-24_g12b-held"
/** Values and SQL text that must never reach a log line (R-G11). */
const SECRET_NAME = "g12b-secret-vendor"
const SECRET_SQL = "g12b_sql_marker_44e"
const SECRET_PARAM = "g12b-param-value-0b7"
const VENDORS = 1_500
/** G-V5 V5-F (L-2): every key the call log line of `extension.ts` may carry (ids, code, ms and the counts of `countsOf`). */
const CALL_LINE_KEYS = ["correlationId", "tool", "sessionId", "attested", "mission", "row", "ok", "code", "ms", "schemaVersion", "created", "counts", "rows", "unchanged", "obsoleted", "importId", "mapped", "rowsLost", "id", "action", "inserted", "updated", "conflictsOpened", "conflictsResolved", "partial", "upsertId", "rowCount", "truncated", "queryId", "runId", "verdict"]

const store = new SqliteStudioStore()
await store.open(path.join(BASE, "store"), { release: "1.3.7", log: () => {}, agentClock: () => Date.now() })
const transport = canQuery ? childProcessTransport({ execPath: NODE }) : null
const host = new DataStoreHost()
type Line = { level: string; source: string; message: string; context?: Record<string, unknown> }
const logs: Line[] = []
const log = (level: "info" | "warn" | "error", source: string, message: string, context?: Record<string, unknown>) => void logs.push({ level, source, message, context })
afterAll(async () => {
  transport?.close()
  await host.settled()
  host.closeAll()
  await store.close()
  rmSync(BASE, { recursive: true, force: true })
})
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))

const dataStore: DataExtensionStore = {
  missions: store.missions,
  transaction: (fn) => store.transaction(fn),
  getDocument: (id) => store.getDocument(id),
  getRevision: async (_id, n) => ({ revision: { revision_no: n, snapshot: { schema: "studio.norm/v2", register: {}, blocks: [] } } }),
}
const mission = missionTools(store as never, { log, dataStore: host } as never)
function table(query: ReturnType<typeof queryClient>): Map<string, HostToolExtension> {
  const data = dataHostExtension(dataStore, { host, query, log, release: "1.3.7-test" })
  return new Map<string, HostToolExtension>([...mission, ...data].map((e) => [e.name, e]))
}
const tools = table(queryClient(transport, { log }))
/** The same host with the desktop broker off: the client has no transport. */
const toolsNoBroker = table(queryClient(null, { log }))
const session: HostToolSession = { sessionId: "mcp-g12b", agentId: "swarm", fileRoot: ROOT }

type S = Record<string, any>
async function callOn(t: Map<string, HostToolExtension>, name: string, args: Record<string, unknown>): Promise<S & { _text: string; _isError: boolean; _ms: number }> {
  const t0 = performance.now()
  const r: CallToolResult = await t.get(name)!.call(args, session)
  const ms = performance.now() - t0
  const text = (r.content as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n")
  return { ...(r.structuredContent as S), _text: text, _isError: r.isError === true, _ms: ms }
}
const call = (name: string, args: Record<string, unknown>) => callOn(tools, name, args)
const outcome = (r: S) => (r.ok ? "ok" : r.code)

const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex")
const CSV = "Vendor Name,Country\nAlpha,China\n"
mkdirSync(path.join(PROJ, "sources"), { recursive: true })
writeFileSync(path.join(PROJ, "sources/SRC-013.csv"), CSV)
mkdirSync(path.join(PROJ, "docs/00_register"), { recursive: true })
writeFileSync(
  path.join(PROJ, "docs/00_register/sources.md"),
  ["# Register", "roots: sources", "", "## Sources", "", "| id | path | sha256 | bytes | digest | mission | date |", "|---|---|---|---|---|---|---|", `| SRC-013 | sources/SRC-013.csv | ${sha(CSV)} | ${CSV.length} | digests/SRC-013.md | ${M} | 2026-11-24 |`, ""].join("\n"),
)

const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
await tx((t) => {
  for (const [id, dir] of [
    [M, PROJ],
    [M_FOREIGN, PROJ_FOREIGN],
    [M_HELD, PROJ_HELD],
  ] as const) {
    store.missions.create(t, { id, title: "G-12b runtime", type: "feature-release", owner: "master-controller", project: { dir }, rows: [row("1")], decisions: [{ id: "U1", by: "user", date: "2026-11-24", text: "approve the plan" }] } as never, { attested: true })
    store.missions.approve(t, id, "U1")
    store.missions.updateRows(t, id, [{ id: "1", status: "running" }])
  }
})

const P = resolveDataPath(PROJ, ROOT)
const vendors = (from: number, count: number, country = "China") =>
  Array.from({ length: count }, (_, i) => ({ "vendor.name": `${SECRET_NAME}-${String(from + i).padStart(5, "0")}`, "vendor.country": country, source_ref: "SRC-013#line=2" }))
const countVendors = () => host.read(P, (db) => db.get<{ n: number }>(`SELECT count(*) AS n FROM ent_vendor`)?.n ?? -1)

/** Project M: database created, two concepts, entity vendor (P0001_vendor) with VENDORS rows (three upserts of 500). */
describe("G-12b setup through the tools", () => {
  test("open (create) -> concept -> migrate -> upsert x3", async () => {
    expect(outcome(await call("studio_data_open", { mission: M, row: "1", create: true }))).toBe("ok")
    const concept = await call("studio_data_concept", {
      mission: M,
      row: "1",
      register: [
        { id: "vendor.name", term: "nama vendor", type: "text", description: "Nama resmi perusahaan pemasok sesuai dokumen sumber." },
        { id: "vendor.country", term: "negara asal", type: "text", description: "Negara tempat produsen barang berkedudukan menurut brosur." },
      ],
    })
    expect(outcome(concept)).toBe("ok")
    const mig = await call("studio_data_migrate", {
      mission: M,
      row: "1",
      migration: { name: "vendor", description: "Tabel entitas vendor untuk perbandingan pemasok.", steps: [{ step: "createEntity", entity: "vendor", naturalKey: ["vendor.name"], description: "Daftar vendor yang dibandingkan dalam kajian ini." }] },
    })
    expect(mig).toMatchObject({ ok: true, id: "P0001_vendor", action: "applied" })
    for (let i = 0; i < VENDORS; i += 500) {
      const up = await call("studio_data_upsert", { mission: M, row: "1", entity: "vendor", records: vendors(i, 500) })
      expect(up.ok ? up.inserted : up.code).toBe(500)
    }
    expect(countVendors()).toBe(VENDORS)
  }, 60_000)
})

describe("G-12b R-G7 crafted database at the fixed path", () => {
  test("R-G7: studio_data_open on another app's SQLite file at the fixed path is DATA_FILE_FOREIGN (also with create); the file stays byte-identical and gets no -wal or -shm", async () => {
    const p = resolveDataPath(PROJ_FOREIGN, ROOT)
    ensureDataDir(p)
    const app = new Database(p.file)
    app.exec("PRAGMA application_id = 0; CREATE TABLE person_data (x TEXT); INSERT INTO person_data VALUES ('keep me'); CREATE VIEW v AS SELECT x FROM person_data;")
    app.close()
    const before = sha(readFileSync(p.file))
    for (const create of [false, true]) {
      const r = await call("studio_data_open", { mission: M_FOREIGN, row: "1", create })
      expect(outcome(r)).toBe("DATA_FILE_FOREIGN")
      expect(r._isError).toBe(true)
    }
    expect(sha(readFileSync(p.file))).toBe(before)
    expect(existsSync(`${p.file}-wal`) || existsSync(`${p.file}-shm`)).toBe(false)
  })

  test("R-G7: a trigger another program adds to ent_vendor that calls load_extension cannot run: studio_data_upsert is refused and nothing is written", async () => {
    const app = new Database(P.file)
    app.exec(`PRAGMA busy_timeout = 2000; CREATE TABLE x_crafted (v); CREATE TRIGGER x_evil AFTER INSERT ON ent_vendor BEGIN INSERT INTO x_crafted VALUES (load_extension('/nonexistent/evil')); END;`)
    app.close()
    try {
      const r = await call("studio_data_upsert", { mission: M, row: "1", entity: "vendor", records: vendors(90_000, 1) })
      expect(r.ok).toBe(false)
      expect(r._isError).toBe(true)
      expect(countVendors()).toBe(VENDORS)
      expect(host.read(P, (db) => db.get<{ n: number }>("SELECT count(*) AS n FROM x_crafted")?.n)).toBe(0)
    } finally {
      const fix = new Database(P.file)
      fix.exec("PRAGMA busy_timeout = 2000; DROP TRIGGER x_evil; DROP TABLE x_crafted;")
      fix.close()
    }
  })
})

describe("G-12b R-G8 data loss", () => {
  test("C98: INSERT OR REPLACE on the host's write path over an existing ent_vendor or meta_source row is refused by the no-DELETE trigger; the rows are unchanged", async () => {
    const before = host.read(P, (db) => db.get<Record<string, unknown>>(`SELECT * FROM ent_vendor ORDER BY id LIMIT 1`))!
    const src = host.read(P, (db) => db.get<Record<string, unknown>>(`SELECT * FROM "meta_source" WHERE id = 'SRC-013'`))!
    const cols = Object.keys(before)
    const replaceVendor = `INSERT OR REPLACE INTO ent_vendor (${cols.map((c) => `"${c}"`).join(",")}) VALUES (${cols.map(() => "?").join(",")})`
    const srcCols = Object.keys(src)
    const replaceSource = `REPLACE INTO "meta_source" (${srcCols.map((c) => `"${c}"`).join(",")}) VALUES (${srcCols.map(() => "?").join(",")})`
    for (const [sql, values, table] of [
      [replaceSource, srcCols.map((c) => (c === "path" ? "sources/replaced.csv" : src[c])), "meta_source"],
      // the same values again: REPLACE still removes the old row first, which is what the trigger must stop
      [replaceVendor, cols.map((c) => before[c]), "ent_vendor"],
      [replaceSource, srcCols.map((c) => src[c]), "meta_source"],
    ] as const) {
      let message = ""
      await host.write(P, (db) => db.run(sql, values as never)).catch((e: Error) => (message = e.message))
      expect(message).toContain(`no delete on ${table}`)
    }
    expect(host.read(P, (db) => db.get<Record<string, unknown>>(`SELECT * FROM ent_vendor WHERE id = ?`, [before.id as string]))).toEqual(before)
    expect(host.read(P, (db) => db.get<Record<string, unknown>>(`SELECT * FROM "meta_source" WHERE id = 'SRC-013'`))).toEqual(src)
    expect(countVendors()).toBe(VENDORS)
  })

  queryTest("R-G8: studio_data_query cannot delete: DELETE and a DELETE hidden behind a SELECT are refused, every row stays", async () => {
    const del = await call("studio_data_query", { mission: M, sql: `DELETE FROM ent_vendor` })
    expect(["DATA_QUERY_DENIED", "DATA_QUERY_NOT_READ_ONLY"]).toContain(del.code)
    expect(outcome(await call("studio_data_query", { mission: M, sql: `SELECT 1; DELETE FROM ent_vendor` }))).toBe("DATA_QUERY_MULTI")
    expect(countVendors()).toBe(VENDORS)
  }, 30_000)
})

describe("G-12b R-G9 runaway query (delta Q 4) through studio_data_query and the stand-in", () => {
  queryTest("R-G9: WITH RECURSIVE is DATA_QUERY_DENIED", async () => {
    const r = await call("studio_data_query", { mission: M, sql: "WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c) SELECT count(*) AS n FROM c" })
    expect(outcome(r)).toBe("DATA_QUERY_DENIED")
    expect(r._ms).toBeLessThan(QUERY_TIMEOUT_MS)
  }, 30_000)

  queryTest("R-G9: a slow join ends DATA_QUERY_TIMEOUT within 6 s, and the next query is answered", async () => {
    expect(outcome(await call("studio_data_query", { mission: M, sql: "SELECT count(*) AS n FROM ent_vendor" }))).toBe("ok")
    const r = await call("studio_data_query", { mission: M, sql: `SELECT count(*) AS n FROM ent_vendor a, ent_vendor b, ent_vendor c /* ${SECRET_SQL} */` })
    expect(outcome(r)).toBe("DATA_QUERY_TIMEOUT")
    expect(r._ms).toBeGreaterThanOrEqual(QUERY_TIMEOUT_MS - 100)
    expect(r._ms).toBeLessThan(QUERY_TIMEOUT_MS + QUERY_GRACE_MS)
    // G-V5 V5-F (L-2): the answered query carries the SQL marker too, so a leak on the success log line goes red
    const next = await call("studio_data_query", { mission: M, sql: `SELECT count(*) AS n FROM ent_vendor WHERE id <> ? /* ${SECRET_SQL} */`, params: [SECRET_PARAM] })
    expect(next.ok ? next.rows : next.code).toEqual([[VENDORS]])
  }, 30_000)

  test("R-G9: with no query broker the query is DATA_QUERY_UNAVAILABLE at once, never run unbounded", async () => {
    const r = await callOn(toolsNoBroker, "studio_data_query", { mission: M, sql: "SELECT count(*) AS n FROM ent_vendor a, ent_vendor b, ent_vendor c" })
    expect(outcome(r)).toBe("DATA_QUERY_UNAVAILABLE")
    expect(r._isError).toBe(true)
    expect(r._ms).toBeLessThan(1_000)
  })

  queryTest("R-G9: `select 1; delete from t` is DATA_QUERY_MULTI", async () => {
    expect(outcome(await call("studio_data_query", { mission: M, sql: "select 1; delete from ent_vendor" }))).toBe("DATA_QUERY_MULTI")
    expect(countVendors()).toBe(VENDORS)
  }, 30_000)

  queryTest("C104: EXPLAIN through the tool and the query process is DATA_QUERY_NOT_READ_ONLY, answered well before the timeout", async () => {
    const r = await call("studio_data_query", { mission: M, sql: "EXPLAIN SELECT 1" })
    expect(outcome(r)).toBe("DATA_QUERY_NOT_READ_ONLY")
    expect(r._ms).toBeLessThan(QUERY_TIMEOUT_MS)
  }, 30_000)
})

describe("G-12b R-G10 concurrent writers", () => {
  test("R-G10: two upserts at once both land (one queue per file); the person's app holding the write lock makes the next one DATA_BUSY after busy_timeout with nothing written; after release it lands", async () => {
    const [a, b] = await Promise.all([
      call("studio_data_upsert", { mission: M, row: "1", entity: "vendor", records: vendors(10_000, 2) }),
      call("studio_data_upsert", { mission: M, row: "1", entity: "vendor", records: vendors(20_000, 2) }),
    ])
    expect([outcome(a), outcome(b)]).toEqual(["ok", "ok"])
    expect(countVendors()).toBe(VENDORS + 4)

    const app = new Database(P.file)
    app.exec("PRAGMA busy_timeout = 0; BEGIN IMMEDIATE; CREATE TABLE x_app_note (v);")
    let held: S
    try {
      held = await call("studio_data_upsert", { mission: M, row: "1", entity: "vendor", records: vendors(30_000, 1) })
    } finally {
      app.exec("ROLLBACK")
      app.close()
    }
    expect(outcome(held)).toBe("DATA_BUSY")
    expect(held._isError).toBe(true)
    expect(held._ms).toBeGreaterThanOrEqual(DATA_BUSY_TIMEOUT_MS - 100)
    expect(countVendors()).toBe(VENDORS + 4)
    const again = await call("studio_data_upsert", { mission: M, row: "1", entity: "vendor", records: vendors(30_000, 1) })
    expect(again.ok ? again.inserted : again.code).toBe(1)
    expect(countVendors()).toBe(VENDORS + 5)
  }, 30_000)
})

describe("G-12b R-G12 Mission Control not slowed by the data file (C101)", () => {
  test("C101: a file another program holds exclusively gives studio_mission_get ok with data unavailable within the 500 ms budget; after release the counts return", async () => {
    // Exclusive locking needs every other connection gone, so this mission's file is one the host has not opened yet
    // (bun:sqlite keeps a closed handle with cached statements alive, which would hold the file in this process). It is
    // made through the real open path (G-1a + D0001) and closed, as by an earlier session.
    const p = resolveDataPath(PROJ_HELD, ROOT)
    const seeded = openDataFile(p, { create: true })
    if ("missing" in seeded) throw new Error("expected a data file")
    applySystemMigrations(seeded.db, { release: "1.3.7-test", now: () => 1_764_000_000_000 })
    seeded.db.close()
    const app = new Database(p.file)
    try {
      app.exec(
        `PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; BEGIN EXCLUSIVE; INSERT INTO "meta_source" ("id","path","sha256","register_line","status","mission","mission_row","created_at","updated_at") VALUES ('SRC-001','sources/${SECRET_NAME}.csv','${"c".repeat(64)}',1,'active','${M_HELD}','1','2026-11-24T10:00:00.000Z','2026-11-24T10:00:00.000Z'); COMMIT;`,
      )
      const r = await call("studio_mission_get", { mission: M_HELD })
      expect(r.ok).toBe(true)
      expect(r._isError).toBe(false)
      expect(r.data).toEqual({ unavailable: true })
      expect(r._ms).toBeLessThan(MC_SUMMARY_BUDGET_MS + 100)
      // same file state: answered from the cache, no second wait on the lock
      const again = await call("studio_mission_get", { mission: M_HELD })
      expect(again.data).toEqual({ unavailable: true })
      expect(again._ms).toBeLessThan(100)
    } finally {
      app.close()
    }
    const after = await call("studio_mission_get", { mission: M_HELD })
    expect(after.data).toMatchObject({ sources: 1, entities: 0, rows: 0 })
  }, 20_000)

  test("R-G12: get never fails on the data file: a foreign file at the fixed path is data unavailable, the file left as it is", async () => {
    const p = resolveDataPath(PROJ_FOREIGN, ROOT)
    const before = sha(readFileSync(p.file))
    const r = await call("studio_mission_get", { mission: M_FOREIGN })
    expect(r.ok).toBe(true)
    expect(r._isError).toBe(false)
    expect(r.data).toEqual({ unavailable: true })
    expect(r._ms).toBeLessThan(MC_SUMMARY_BUDGET_MS + 100)
    expect(sha(readFileSync(p.file))).toBe(before)
  })
})

describe("G-12b R-G8 revert needs consent and leaves a backup", () => {
  test("R-G8: reverting P0001_vendor with rows is DATA_REVERT_DATA_LOSS and changes nothing; with acceptDataLoss the backup is written first and holds every row", async () => {
    const rows = countVendors()
    const refused = await call("studio_data_migrate", { mission: M, row: "1", revert: { id: "P0001_vendor" } })
    expect(outcome(refused)).toBe("DATA_REVERT_DATA_LOSS")
    expect(refused.error.details.rows).toBeGreaterThanOrEqual(rows)
    expect(countVendors()).toBe(rows)
    const done = await call("studio_data_migrate", { mission: M, row: "1", revert: { id: "P0001_vendor", acceptDataLoss: true } })
    expect(done).toMatchObject({ ok: true, id: "P0001_vendor", action: "reverted" })
    expect(done.backup).toBe("docs/00_register/data/backups/project-P0001_vendor.sqlite")
    const backup = new Database(path.join(PROJ, done.backup), { readonly: true })
    try {
      expect(backup.query("SELECT count(*) AS n FROM ent_vendor").get()).toEqual({ n: rows })
    } finally {
      backup.close()
    }
  }, 30_000)
})

describe("G-12b R-G11 privacy in logs", () => {
  test("R-G11: every log line of this suite carries ids, codes and counts only; never vendor values, SQL text or params", () => {
    expect(logs.length).toBeGreaterThan(0)
    const text = JSON.stringify(logs)
    for (const secret of [SECRET_NAME, SECRET_SQL, SECRET_PARAM, "ent_vendor a", "WITH RECURSIVE", "EXPLAIN", "keep me"]) expect(text).not.toContain(secret)
    if (canQuery) expect(logs.some((l) => JSON.stringify(l).includes("DATA_QUERY_TIMEOUT"))).toBe(true)
    expect(logs.some((l) => JSON.stringify(l).includes("DATA_BUSY"))).toBe(true)
    // G-V5 V5-F (L-2): no absolute path of the fixture in the data call lines, and those lines (ok and refused) carry only
    // the known id, code and count keys, so an error message or SQL text added to them goes red whatever it holds.
    // (The mission tools' data summary line still logs its absolute `file`, mission-tools.ts:571: finding V5F-1, so the
    // path check covers the data call lines only.)
    const calls = logs.filter((l) => l.source === "datum-studio-host.data")
    expect(JSON.stringify(calls)).not.toContain(BASE)
    expect(calls.some((l) => l.message === "data tool refused")).toBe(true)
    for (const l of calls) {
      expect(["data tool call", "data tool refused"]).toContain(l.message)
      for (const k of Object.keys(l.context ?? {})) expect(CALL_LINE_KEYS).toContain(k)
    }
  })
})
