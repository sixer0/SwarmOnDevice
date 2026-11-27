/**
 * Swarm 1.3.7 group G row G-6b1: the query-process module `runQueryRequest` (C85; delta query process 3.4; register
 * rev 2 section 5 #11-14, #39): caps, canonical order-free `resultSha256`, refusal codes as results.
 *
 * Two lanes (as G-6a): Node runs everything against a real WAL file
 *   node --experimental-strip-types --no-warnings test/rel137-g-6b1/query-process.test.ts
 * bun runs the pure parts (hash, limit clamp, request rules) and the fail-closed run (bun has no node:sqlite).
 */
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openSqlite } from "#sqlite"
import { DATA_APPLICATION_ID, QUERY_CELL_TEXT_MAX_BYTES, QUERY_RESULT_TEXT_MAX_BYTES } from "../../src/data-store/constants.ts"
import { clampQueryLimits, QUERY_LIMITS_DEFAULT, QUERY_LIMITS_MAX, requestProblem, resultSha256, runQueryRequest, type QueryLimits, type QueryResultOk, type QueryResultPayload } from "../../src/data-store/query-process.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect } = T
const nodeTest = (name: string, fn: () => unknown) => (isBun ? test(`[node lane, skipped under bun] ${name}`, () => undefined) : test(name, fn))

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `g6b1-proc-${isBun ? "bun" : "node"}-`)))
let n = 0

function fixture(extra = ""): string {
  const dir = join(BASE, `s${++n}`, "docs", "00_register", "data")
  mkdirSync(dir, { recursive: true })
  const file = join(dir, "project.sqlite")
  const db = openSqlite(file)
  db.exec(`PRAGMA application_id = ${DATA_APPLICATION_ID}; PRAGMA journal_mode = WAL;
    CREATE TABLE ent_vendor (id TEXT PRIMARY KEY, name TEXT NOT NULL, price_idr INTEGER, note TEXT, logo BLOB);
    INSERT INTO ent_vendor VALUES ('V-1','Alpha',100,NULL,x'00ff'), ('V-2','Beta',250,'b',NULL), ('V-3','Gamma',75,'g',NULL);
    ${extra}`)
  db.close()
  return file
}

const ID = "0123456789abcdef"
const run = (dbPath: string, sql: string, limits: Partial<QueryLimits> = {}, params: (string | number | null)[] = []): QueryResultPayload =>
  runQueryRequest({ id: ID, dbPath, sql, params, limits: { ...QUERY_LIMITS_DEFAULT, ...limits } })
const ok = (r: QueryResultPayload): QueryResultOk => {
  if (!r.ok) throw new Error(`expected ok, got ${r.code}: ${r.message}`)
  return r
}

describe("G-6b1 resultSha256 (register 5 #39): canonical JSON {columns, rows}, rows sorted, order-free", () => {
  test("hash equal for reordered rows, different for different data or columns", () => {
    const a = resultSha256(["id", "n"], [["V-1", 1], ["V-2", 2], ["V-3", null]])
    const b = resultSha256(["id", "n"], [["V-3", null], ["V-1", 1], ["V-2", 2]])
    expect(a).toBe(b)
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(resultSha256(["id", "n"], [["V-1", 1], ["V-2", 3], ["V-3", null]])).not.toBe(a)
    expect(resultSha256(["id", "m"], [["V-1", 1], ["V-2", 2], ["V-3", null]])).not.toBe(a)
  })

  test("the hash is sha256 of the canonical JSON text with the rows in sorted order", () => {
    const rows = [["b", 2], ["a", 1]] as const
    const canonical = JSON.stringify({ columns: ["k", "v"], rows: [["a", 1], ["b", 2]] })
    expect(resultSha256(["k", "v"], rows as unknown as (string | number)[][])).toBe(createHash("sha256").update(canonical).digest("hex"))
    expect(resultSha256(["k"], [])).toBe(createHash("sha256").update('{"columns":["k"],"rows":[]}').digest("hex"))
  })
})

describe("G-6b1 limits and request rules", () => {
  test("limits are clamped to the register maxima and never raised", () => {
    expect(QUERY_LIMITS_MAX).toEqual({ rows: 1_000, hashRows: 100_000, resultBytes: 524_288, cellBytes: 4_096, timeoutMs: 5_000 })
    expect(QUERY_LIMITS_DEFAULT.rows).toBe(200)
    expect(clampQueryLimits({ rows: 50_000, hashRows: 1e9, resultBytes: 1e9, cellBytes: 1e9, timeoutMs: 60_000 })).toEqual(QUERY_LIMITS_MAX)
    expect(clampQueryLimits({ rows: 0, hashRows: 10, resultBytes: 100, cellBytes: 8, timeoutMs: 250 })).toEqual({ rows: 1, hashRows: 10, resultBytes: 100, cellBytes: 8, timeoutMs: 250 })
  })

  test("a malformed request is DATA_QUERY_INVALID without opening anything", () => {
    expect(run("/x/docs/00_register/data/project.sqlite", "").ok).toBe(false)
    const r = runQueryRequest({ id: "nothex", dbPath: "/x", sql: "SELECT 1", params: [], limits: QUERY_LIMITS_DEFAULT })
    expect(r.ok ? "ok" : r.code).toBe("DATA_QUERY_INVALID")
    expect(requestProblem({ id: ID, dbPath: "/x", sql: "s".repeat(20_001), params: [], limits: QUERY_LIMITS_DEFAULT })).toMatch(/20000/)
    expect(requestProblem({ id: ID, dbPath: "/x", sql: "SELECT 1", params: new Array(51).fill(1), limits: QUERY_LIMITS_DEFAULT })).toMatch(/50/)
    expect(requestProblem({ id: ID, dbPath: "/x", sql: "SELECT 1", params: [Number.NaN], limits: QUERY_LIMITS_DEFAULT })).toMatch(/finite/)
  })

  test("fail closed under bun: no node:sqlite -> DATA_QUERY_UNAVAILABLE, never an unguarded run", () => {
    if (!isBun) return
    const r = run(fixture(), "SELECT 1 AS n")
    expect(r.ok ? "ok" : r.code).toBe("DATA_QUERY_UNAVAILABLE")
  })
})

describe("G-6b1 runQueryRequest on a real file (Node lane)", () => {
  nodeTest("ok result: columns, rows as arrays in column order, rowCount, hash, ms; blob and NULL cells", () => {
    const r = ok(run(fixture(), "SELECT id, price_idr, note, logo FROM ent_vendor ORDER BY id"))
    expect(r.id).toBe(ID)
    expect(r.columns).toEqual(["id", "price_idr", "note", "logo"])
    expect(r.rows).toEqual([["V-1", 100, null, "x'00ff'"], ["V-2", 250, "b", null], ["V-3", 75, "g", null]])
    expect(r.rowCount).toBe(3)
    expect(r.truncated).toBe(false)
    expect(r.resultSha256).toBe(resultSha256(r.columns, r.rows))
    expect(r.ms).toBeGreaterThanOrEqual(0)
  })

  nodeTest("hash equal for reordered rows of the same query (ORDER BY asc vs desc)", () => {
    const file = fixture()
    const asc = ok(run(file, "SELECT id, name FROM ent_vendor ORDER BY id ASC"))
    const desc = ok(run(file, "SELECT id, name FROM ent_vendor ORDER BY id DESC"))
    expect(asc.rows[0][0]).toBe("V-1")
    expect(desc.rows[0][0]).toBe("V-3")
    expect(asc.resultSha256).toBe(desc.resultSha256)
  })

  nodeTest("row cap: rows returned <= limits.rows, rowCount and hash cover every row, truncated", () => {
    const file = fixture()
    const all = ok(run(file, "SELECT id FROM ent_vendor"))
    const capped = ok(run(file, "SELECT id FROM ent_vendor", { rows: 2 }))
    expect(capped.rows.length).toBe(2)
    expect(capped.rowCount).toBe(3)
    expect(capped.truncated).toBe(true)
    expect(capped.resultSha256).toBe(all.resultSha256)
  })

  nodeTest("hash cap: at most hashRows rows are stepped and hashed, truncated", () => {
    const r = ok(run(fixture(), "SELECT id FROM ent_vendor ORDER BY id", { hashRows: 2 }))
    expect(r.rowCount).toBe(2)
    expect(r.truncated).toBe(true)
    expect(r.resultSha256).toBe(resultSha256(["id"], [["V-1"], ["V-2"]]))
  })

  nodeTest("cell cap (4 KiB): a long text cell is cut on a character boundary with '…', truncated; the hash keeps the full value", () => {
    const long = "é".repeat(3_000) // 6 000 UTF-8 bytes
    const file = fixture(`INSERT INTO ent_vendor VALUES ('V-4','Delta',1,'${long}',NULL);`)
    const r = ok(run(file, "SELECT note FROM ent_vendor WHERE id = ?", {}, ["V-4"]))
    const cell = r.rows[0][0] as string
    expect(Buffer.byteLength(cell)).toBeLessThan(QUERY_CELL_TEXT_MAX_BYTES + 1)
    expect(cell.endsWith("…")).toBe(true)
    expect(cell.slice(0, -1).replaceAll("é", "")).toBe("")
    expect(r.truncated).toBe(true)
    expect(r.resultSha256).toBe(resultSha256(["note"], [[long]]))
  })

  nodeTest("result text cap (512 KiB): rows stop being returned past the cap, all rows still counted and hashed", () => {
    const big = "x".repeat(4_000)
    const values = Array.from({ length: 200 }, (_, i) => `('B-${String(i).padStart(3, "0")}','n',${i},'${big}',NULL)`).join(",")
    const file = fixture(`INSERT INTO ent_vendor VALUES ${values};`)
    const r = ok(run(file, "SELECT id, note FROM ent_vendor WHERE id LIKE 'B-%'", { rows: 1_000 }))
    expect(Buffer.byteLength(JSON.stringify(r.rows))).toBeLessThan(QUERY_RESULT_TEXT_MAX_BYTES + 1)
    expect(r.rows.length).toBeLessThan(200)
    expect(r.rows.length).toBeGreaterThan(100)
    expect(r.rowCount).toBe(200)
    expect(r.truncated).toBe(true)
  })

  nodeTest("refusals come back as results with the G-6a codes (never thrown)", () => {
    const file = fixture()
    const code = (sql: string) => {
      const r = run(file, sql)
      return r.ok ? "ok" : r.code
    }
    expect(code("SELECT 1; DELETE FROM ent_vendor")).toBe("DATA_QUERY_MULTI")
    expect(code("WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT x FROM c")).toBe("DATA_QUERY_DENIED")
    expect(code("SELECT * FROM pragma_table_info('ent_vendor')")).toBe("DATA_QUERY_DENIED")
    expect(code("SELECT nope FROM ent_vendor")).toBe("DATA_QUERY_INVALID")
    expect(code("SELECT length(printf('%.*c', 2000000, 'x')) AS n")).toBe("DATA_QUERY_INVALID")
    expect(code("SELECT 1 AS a, 2 AS a")).toBe("DATA_QUERY_INVALID")
    const denied = run(file, "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT x FROM c")
    expect(denied.ok ? null : denied.details?.action).toBe("SQLITE_RECURSIVE")
  })

  nodeTest("path and foreign file: DATA_QUERY_UNAVAILABLE reason path, DATA_FILE_FOREIGN", () => {
    const missing = run(join(BASE, "none", "docs", "00_register", "data", "project.sqlite"), "SELECT 1")
    expect(missing.ok ? "ok" : `${missing.code}/${missing.details?.reason}`).toBe("DATA_QUERY_UNAVAILABLE/path")
    const dir = join(BASE, "foreign", "docs", "00_register", "data")
    mkdirSync(dir, { recursive: true })
    const db = openSqlite(join(dir, "project.sqlite"))
    db.exec("CREATE TABLE t (x)")
    db.close()
    const foreign = run(join(dir, "project.sqlite"), "SELECT 1")
    expect(foreign.ok ? "ok" : foreign.code).toBe("DATA_FILE_FOREIGN")
  })

  nodeTest("positional params bind; the reply never echoes the SQL text (R-G11)", () => {
    const r = ok(run(fixture(), "SELECT name FROM ent_vendor WHERE price_idr > ? ORDER BY name", {}, [80]))
    expect(r.rows).toEqual([["Alpha"], ["Beta"]])
    const bad = run(fixture(), "SELECT secret_column_xyz FROM ent_vendor")
    expect(JSON.stringify(bad).includes("SELECT secret_column_xyz")).toBe(false)
  })
})
