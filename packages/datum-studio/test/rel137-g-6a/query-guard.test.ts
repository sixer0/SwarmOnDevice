/**
 * Swarm 1.3.7 group G row G-6a: the guarded read connection (spec G 2.4 and 3.7; delta query process section 2;
 * register rev 2 section 2.1 rows 27-30, section 5 #6; security R-G2, R-G7, R-G9 recursive part; acceptance 1).
 *
 * Two lanes:
 * - Node (`node --experimental-strip-types`, node:sqlite): every R-G2 negative runs against a real file. This is the
 *   lane that proves the guards (bun has no `node:sqlite` and bun:sqlite has no authorizer, probe g_0a line 184).
 * - bun (`bun test`): the pure rules (one-statement tail, authorizer decision, leading keyword) and the fail-closed
 *   open: under bun `openGuardedReadConnection` refuses `DATA_QUERY_UNAVAILABLE`, it never hands out an unguarded
 *   connection. The Node-only tests are reported as skipped under bun by name.
 *
 * Fixtures live in the OS temp folder only; the owner's folders are never opened.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync } from "node:fs"
import { createHash } from "node:crypto"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openSqlite } from "#sqlite"
import { DATA_APPLICATION_ID, DATA_LIMIT_ATTACH } from "../../src/data-store/constants.ts"
import { isSelectOrWith, openGuardedReadConnection, QUERY_AUTH_ACTION, QUERY_FUNCTIONS_ALLOWED, queryAuthorize, statementTail } from "../../src/data-store/query-guard.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect } = T

/** Node-only: under bun the test is registered with a "[node lane]" name and passes without running. */
const nodeTest = (name: string, fn: () => unknown) => (isBun ? test(`[node lane, skipped under bun] ${name}`, () => undefined) : test(name, fn))

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `g6a-${isBun ? "bun" : "node"}-`)))
let n = 0

interface Fixture {
  root: string
  file: string
}

/** A project database as G-1a leaves it: application_id set, WAL, one table, one view, three rows. */
function fixture(extra = ""): Fixture {
  const root = join(BASE, `s${++n}`)
  const dir = join(root, "docs", "00_register", "data")
  mkdirSync(dir, { recursive: true })
  const file = join(dir, "project.sqlite")
  const db = openSqlite(file)
  db.exec(`PRAGMA application_id = ${DATA_APPLICATION_ID}; PRAGMA journal_mode = WAL; PRAGMA user_version = 3;
    CREATE TABLE ent_vendor (id TEXT PRIMARY KEY, name TEXT NOT NULL, price_idr INTEGER, created_at TEXT);
    INSERT INTO ent_vendor VALUES ('V-1','Alpha',100,'2026-01-01'), ('V-2','Beta',250,'2026-01-02'), ('V-3','Gamma',75,'2026-01-03');
    CREATE VIEW vw_vendor_price AS SELECT id, price_idr FROM ent_vendor;
    ${extra}`)
  db.close()
  return { root, file }
}

/** Schema and rows seen by a fresh plain connection: what a denied write would have changed. */
function snapshot(file: string): string {
  const db = openSqlite(file)
  try {
    const schema = db.all<{ type: string; name: string; sql: string | null }>("SELECT type, name, sql FROM sqlite_master ORDER BY name")
    const rows = db.all("SELECT * FROM ent_vendor ORDER BY id")
    const pv = db.get<Record<string, unknown>>("PRAGMA user_version")
    return JSON.stringify({ schema, rows, pv })
  } finally {
    db.close()
  }
}

interface Refusal {
  code?: string
  details?: Record<string, unknown>
  message?: string
}
function refusal(fn: () => unknown): Refusal | undefined {
  try {
    fn()
  } catch (e) {
    const x = e as { code?: string; details?: Record<string, unknown>; message?: string }
    return { code: x.code, details: x.details, message: x.message }
  }
  return undefined
}

/** Prepare and run to the end, as the query process will. */
function run(conn: ReturnType<typeof openGuardedReadConnection>, sql: string, params: (string | number | null)[] = []) {
  const st = conn.prepare(sql)
  return st.all(params)
}

describe("G-6a pure rules (both lanes)", () => {
  test("one-statement tail: sourceSQL prefix rule (delta Q 2; probe g_0b P5b cases)", () => {
    const cases: Array<[string, string, "one" | "multi"]> = [
      ["select 1 as a; select 2 as b", "select 1 as a;", "multi"],
      ["select 1 as a", "select 1 as a", "one"],
      ["select 1 as a;", "select 1 as a;", "one"],
      ["select 1 as a; -- c", "select 1 as a;", "one"],
      ["  select 1 as a /* x */ ;  ", "  select 1 as a /* x */ ;", "one"],
      ["select 1; insert into t values(5,'v')", "select 1;", "multi"],
      ["select ';' as s", "select ';' as s", "one"],
      ["select 1 as a; /* c */ delete from t", "select 1 as a;", "multi"],
      ["select 1;;;\n-- a\n/* b */ ;", "select 1;", "one"],
      ["select 1\u0000; delete from t", "select 1", "multi"],
      ["select 1;  ", "select 1;", "multi"],
      ["select 1 /* open", "select 1 /* open", "one"],
    ]
    for (const [input, src, want] of cases) expect([input, statementTail(input, src)]).toEqual([input, want])
  })

  test("one-statement tail fails closed: sourceSQL not a prefix, or not a string -> multi", () => {
    expect(statementTail("select 1; delete from t", "select 2;")).toBe("multi")
    expect(statementTail("select 1", undefined)).toBe("multi")
    expect(statementTail("select 1", "")).toBe("multi")
  })

  test("authorizer decision: SELECT, READ and listed functions only; RECURSIVE and the rest denied", () => {
    const A = QUERY_AUTH_ACTION
    expect(queryAuthorize(A.SQLITE_SELECT, null)).toBe(true)
    expect(queryAuthorize(A.SQLITE_READ, "price_idr")).toBe(true)
    expect(queryAuthorize(A.SQLITE_FUNCTION, "upper")).toBe(true)
    expect(queryAuthorize(A.SQLITE_FUNCTION, "SUM")).toBe(true)
    expect(queryAuthorize(A.SQLITE_FUNCTION, "load_extension")).toBe(false)
    expect(queryAuthorize(A.SQLITE_FUNCTION, "randomblob")).toBe(false)
    expect(queryAuthorize(A.SQLITE_FUNCTION, null)).toBe(false)
    expect(queryAuthorize(A.SQLITE_RECURSIVE, null)).toBe(false)
    // every other action code SQLite defines (0..32 without 20, 21, 31) is denied, and unknown codes too
    for (let a = 0; a <= 40; a++) if (a !== 20 && a !== 21 && a !== 31) expect([a, queryAuthorize(a, "x")]).toEqual([a, false])
    for (const f of ["load_extension", "randomblob", "zeroblob", "random", "sqlite_version", "sqlite_compileoption_used", "fts3_tokenizer", "writefile", "readfile", "edit"]) expect([f, QUERY_FUNCTIONS_ALLOWED.has(f)]).toEqual([f, false])
  })

  test("leading keyword: one SELECT or WITH (spec 3.7)", () => {
    for (const s of ["select 1", "SELECT 1", "  \n-- c\n/* d */ with x as (select 1) select * from x", "select*from t"]) expect([s, isSelectOrWith(s)]).toEqual([s, true])
    for (const s of ["explain select 1", "reindex", "vacuum into 'x'", "values (1)", "selector", "", "-- only"]) expect([s, isSelectOrWith(s)]).toEqual([s, false])
  })
})

describe("G-6a lane of this runtime", () => {
  if (isBun) {
    test("bun lane: the guarded connection refuses to open under bun (no authorizer): DATA_QUERY_UNAVAILABLE, fail closed", () => {
      const fx = fixture()
      const r = refusal(() => openGuardedReadConnection(fx.file))
      expect(r?.code).toBe("DATA_QUERY_UNAVAILABLE")
    })
  } else {
    test("node lane: SQLite action codes match node:sqlite constants", async () => {
      const { constants } = await import("node:sqlite")
      expect([constants.SQLITE_READ, constants.SQLITE_SELECT, constants.SQLITE_FUNCTION, constants.SQLITE_RECURSIVE]).toEqual([20, 21, 31, 33])
    })
  }
})

describe("G-6a R-G2 negatives (node lane)", () => {
  nodeTest("guards are on: readOnly, limits.attach 0, defensive, authorizer", () => {
    const conn = openGuardedReadConnection(fixture().file)
    try {
      expect(conn.guards).toEqual({ readOnly: true, attachLimit: DATA_LIMIT_ATTACH, defensive: true, authorizer: true })
      expect(conn.schemaVersion).toBe(3)
    } finally {
      conn.close()
    }
  })

  nodeTest("acceptance 1: a planted CREATE TABLE is refused DATA_QUERY_DENIED and no table appears", () => {
    const fx = fixture()
    const before = snapshot(fx.file)
    const conn = openGuardedReadConnection(fx.file)
    try {
      const r = refusal(() => run(conn, "CREATE TABLE planted (x TEXT)"))
      expect(r?.code).toBe("DATA_QUERY_DENIED")
      expect(r?.details?.action).toBe("SQLITE_INSERT")
    } finally {
      conn.close()
    }
    expect(snapshot(fx.file)).toBe(before)
  })

  nodeTest("R-G2: CREATE VIEW / INDEX / TEMP TABLE / TRIGGER, DROP, ALTER are DATA_QUERY_DENIED", () => {
    const fx = fixture()
    const before = snapshot(fx.file)
    const conn = openGuardedReadConnection(fx.file)
    try {
      for (const sql of [
        "CREATE VIEW v2 AS SELECT 1",
        "CREATE INDEX ix ON ent_vendor(name)",
        "CREATE TEMP TABLE tt (x)",
        "CREATE TRIGGER tr AFTER INSERT ON ent_vendor BEGIN SELECT 1; END",
        "DROP TABLE ent_vendor",
        "DROP VIEW vw_vendor_price",
        "ALTER TABLE ent_vendor ADD COLUMN y TEXT",
      ]) expect([sql, refusal(() => run(conn, sql))?.code]).toEqual([sql, "DATA_QUERY_DENIED"])
    } finally {
      conn.close()
    }
    expect(snapshot(fx.file)).toBe(before)
  })

  nodeTest("R-G2: INSERT, UPDATE, DELETE, REPLACE and WITH ... DELETE are DATA_QUERY_DENIED; rows unchanged", () => {
    const fx = fixture()
    const before = snapshot(fx.file)
    const conn = openGuardedReadConnection(fx.file)
    try {
      for (const sql of [
        "INSERT INTO ent_vendor VALUES ('V-9','X',1,'2026-01-09')",
        "UPDATE ent_vendor SET price_idr = 0",
        "DELETE FROM ent_vendor",
        "REPLACE INTO ent_vendor VALUES ('V-1','X',1,'2026-01-09')",
        "WITH x AS (SELECT 1) DELETE FROM ent_vendor",
      ]) expect([sql, refusal(() => run(conn, sql))?.code]).toEqual([sql, "DATA_QUERY_DENIED"])
    } finally {
      conn.close()
    }
    expect(snapshot(fx.file)).toBe(before)
  })

  nodeTest("R-G2: ATTACH is DATA_QUERY_DENIED and the attached file is never created", () => {
    const fx = fixture()
    const other = join(fx.root, "other.sqlite")
    const conn = openGuardedReadConnection(fx.file)
    try {
      const r = refusal(() => run(conn, `ATTACH DATABASE '${other}' AS o`))
      expect(r?.code).toBe("DATA_QUERY_DENIED")
      expect(r?.details?.action).toBe("SQLITE_ATTACH")
      expect(refusal(() => run(conn, "DETACH main"))?.code).toBe("DATA_QUERY_DENIED")
    } finally {
      conn.close()
    }
    expect(existsSync(other)).toBe(false)
  })

  nodeTest("R-G2: VACUUM INTO and EXPLAIN are refused before any step (DATA_QUERY_NOT_READ_ONLY), REINDEX denied; no file written", () => {
    const fx = fixture()
    const out = join(fx.root, "copy.sqlite")
    const conn = openGuardedReadConnection(fx.file)
    try {
      expect(refusal(() => conn.prepare(`VACUUM INTO '${out}'`))?.code).toBe("DATA_QUERY_NOT_READ_ONLY")
      expect(refusal(() => conn.prepare("EXPLAIN SELECT 1"))?.code).toBe("DATA_QUERY_NOT_READ_ONLY")
      // the fixture's primary key has an index, so SQLite asks the authorizer (SQLITE_REINDEX)
      const r = refusal(() => conn.prepare("REINDEX"))
      expect([r?.code, r?.details?.action]).toEqual(["DATA_QUERY_DENIED", "SQLITE_REINDEX"])
    } finally {
      conn.close()
    }
    expect(existsSync(out)).toBe(false)
  })

  nodeTest("R-G2: PRAGMA (write, read, table-valued pragma_*) is DATA_QUERY_DENIED", () => {
    const fx = fixture()
    const before = snapshot(fx.file)
    const conn = openGuardedReadConnection(fx.file)
    try {
      for (const sql of ["PRAGMA query_only = 0", "PRAGMA writable_schema = 1", "PRAGMA journal_mode = DELETE", "PRAGMA user_version", "PRAGMA trusted_schema = ON", "SELECT * FROM pragma_table_info('ent_vendor')"]) {
        const r = refusal(() => run(conn, sql))
        expect([sql, r?.code, r?.details?.action]).toEqual([sql, "DATA_QUERY_DENIED", "SQLITE_PRAGMA"])
      }
    } finally {
      conn.close()
    }
    expect(snapshot(fx.file)).toBe(before)
  })

  nodeTest("R-G2: BEGIN, SAVEPOINT, ANALYZE are DATA_QUERY_DENIED", () => {
    const conn = openGuardedReadConnection(fixture().file)
    try {
      for (const sql of ["BEGIN", "SAVEPOINT s1", "ANALYZE"]) expect([sql, refusal(() => run(conn, sql))?.code]).toEqual([sql, "DATA_QUERY_DENIED"])
    } finally {
      conn.close()
    }
  })

  nodeTest("R-G2: two statements -> DATA_QUERY_MULTI and the second never runs", () => {
    const fx = fixture()
    const before = snapshot(fx.file)
    const conn = openGuardedReadConnection(fx.file)
    try {
      for (const sql of [
        "select 1; delete from ent_vendor",
        "SELECT name FROM ent_vendor; DROP TABLE ent_vendor",
        "select 1 as a; /* c */ delete from ent_vendor",
        "select 1\u0000; delete from ent_vendor",
        "select 'é' as x; delete from ent_vendor",
        "select 1; select 2",
      ]) expect([sql, refusal(() => run(conn, sql))?.code]).toEqual([sql, "DATA_QUERY_MULTI"])
    } finally {
      conn.close()
    }
    expect(snapshot(fx.file)).toBe(before)
  })

  nodeTest("one statement with blank, ';' and comment tails is accepted", () => {
    const conn = openGuardedReadConnection(fixture().file)
    try {
      for (const sql of ["select count(*) as n from ent_vendor;", "select count(*) as n from ent_vendor; -- note", "  select count(*) as n from ent_vendor /* x */ ;  \n"]) expect([sql, run(conn, sql)]).toEqual([sql, [{ n: 3 }]])
    } finally {
      conn.close()
    }
  })

  nodeTest("R-G9 (G-6a part): WITH RECURSIVE -> DATA_QUERY_DENIED naming SQLITE_RECURSIVE; plain WITH allowed", () => {
    const conn = openGuardedReadConnection(fixture().file)
    try {
      const r = refusal(() => run(conn, "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c LIMIT 5) SELECT count(*) FROM c"))
      expect(r?.code).toBe("DATA_QUERY_DENIED")
      expect(r?.details?.action).toBe("SQLITE_RECURSIVE")
      expect(run(conn, "WITH cheap AS (SELECT id FROM ent_vendor WHERE price_idr < 200) SELECT count(*) AS n FROM cheap")).toEqual([{ n: 2 }])
    } finally {
      conn.close()
    }
  })

  nodeTest("R-G2: extensions off: load_extension() and functions outside the list are DATA_QUERY_DENIED", () => {
    const conn = openGuardedReadConnection(fixture().file)
    try {
      for (const [sql, fn] of [
        ["SELECT load_extension('/nonexistent/ext')", "load_extension"],
        ["SELECT randomblob(16)", "randomblob"],
        ["SELECT sqlite_compileoption_used('ENABLE_LOAD_EXTENSION')", "sqlite_compileoption_used"],
      ]) {
        const r = refusal(() => run(conn, sql))
        expect([sql, r?.code, r?.details?.action, r?.details?.function]).toEqual([sql, "DATA_QUERY_DENIED", "SQLITE_FUNCTION", fn])
      }
    } finally {
      conn.close()
    }
  })

  nodeTest("R-G7 crossover: a crafted view calling load_extension is denied when read", () => {
    const fx = fixture("CREATE VIEW vw_evil AS SELECT load_extension('/nonexistent/ext') AS x;")
    const conn = openGuardedReadConnection(fx.file)
    try {
      const r = refusal(() => run(conn, "SELECT * FROM vw_evil"))
      expect([r?.code, r?.details?.function]).toEqual(["DATA_QUERY_DENIED", "load_extension"])
    } finally {
      conn.close()
    }
  })

  nodeTest("invalid SQL: syntax error, unknown table, empty, wrong param type -> DATA_QUERY_INVALID", () => {
    const conn = openGuardedReadConnection(fixture().file)
    try {
      for (const sql of ["selec 1", "SELECT * FROM nosuch", "", "   -- only a comment"]) expect([sql, refusal(() => run(conn, sql))?.code]).toEqual([sql, "DATA_QUERY_INVALID"])
      expect(refusal(() => conn.prepare("SELECT ?").all([{} as unknown as string]))?.code).toBe("DATA_QUERY_INVALID")
    } finally {
      conn.close()
    }
  })

  nodeTest("reads work: join, aggregate, window, view, json_each, positional params, column names, iterate", () => {
    const conn = openGuardedReadConnection(fixture().file)
    try {
      expect(run(conn, "SELECT upper(name) AS n, row_number() OVER (ORDER BY price_idr) AS r FROM ent_vendor WHERE price_idr > ? ORDER BY r", [80])).toEqual([
        { n: "ALPHA", r: 1 },
        { n: "BETA", r: 2 },
      ])
      expect(run(conn, "SELECT sum(price_idr) AS s, round(avg(price_idr), 2) AS a FROM vw_vendor_price")).toEqual([{ s: 425, a: 141.67 }])
      expect(run(conn, "SELECT count(*) AS n FROM json_each('[1,2,3]')")).toEqual([{ n: 3 }])
      expect(run(conn, "SELECT count(*) AS n FROM sqlite_master WHERE type = 'table'")).toEqual([{ n: 1 }])
      const st = conn.prepare("SELECT id, name FROM ent_vendor WHERE id = ?")
      expect(st.columnNames()).toEqual(["id", "name"])
      expect([...st.iterate(["V-2"])]).toEqual([{ id: "V-2", name: "Beta" }])
    } finally {
      conn.close()
    }
  })

  nodeTest("the guarded connection writes nothing: no -wal or -shm content change, main file bytes unchanged", () => {
    const fx = fixture()
    const sha = () => createHash("sha256").update(readFileSync(fx.file)).digest("hex")
    const before = sha()
    const conn = openGuardedReadConnection(fx.file)
    try {
      run(conn, "SELECT * FROM ent_vendor")
      refusal(() => run(conn, "DELETE FROM ent_vendor"))
      refusal(() => run(conn, "select 1; delete from ent_vendor"))
    } finally {
      conn.close()
    }
    expect(sha()).toBe(before)
  })

  nodeTest("open: foreign file -> DATA_FILE_FOREIGN; link, missing or relative path -> DATA_QUERY_UNAVAILABLE reason path", () => {
    const root = join(BASE, `f${++n}`)
    mkdirSync(root, { recursive: true })
    const foreignFile = join(root, "project.sqlite")
    const db = openSqlite(foreignFile)
    db.exec("PRAGMA application_id = 0; CREATE TABLE person_data (x TEXT);")
    db.close()
    expect(refusal(() => openGuardedReadConnection(foreignFile))?.code).toBe("DATA_FILE_FOREIGN")
    const good = fixture()
    const link = join(root, "link.sqlite")
    symlinkSync(good.file, link)
    for (const p of [link, join(root, "missing.sqlite"), "docs/00_register/data/project.sqlite"]) {
      const r = refusal(() => openGuardedReadConnection(p))
      expect([p, r?.code, r?.details?.reason]).toEqual([p, "DATA_QUERY_UNAVAILABLE", "path"])
    }
  })
})
