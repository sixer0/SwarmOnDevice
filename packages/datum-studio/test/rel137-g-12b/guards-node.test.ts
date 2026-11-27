/**
 * Swarm 1.3.7 group G row G-12b, Node lane: the runtime guards behind the data tools, run under Node 24 (node:sqlite,
 * the driver the query process and the packaged host use) and under bun (bun:sqlite) through the `#sqlite` seam.
 * One named test per threat of spec G section 8 (R-G7..R-G12; R-G12 is host-layer only and lives in
 * runtime-tools.test.ts), plus the controller's G-12b items C98 (INSERT OR REPLACE) and the R-G9 refusals of delta Q 4
 * on the query process function itself.
 *
 * Tests marked "node lane" need node:sqlite's authorizer (G-6a, Node-only by design) and register as skipped under bun.
 * A "control" step inside a test shows the hole the guard closes (the guard switched off on a copy), so the test is
 * known to fail when the guard is missing. Fixtures live in the OS temp folder only.
 *
 * Run: ~/.swarm/tools/node/v24.22.0/bin/node --experimental-strip-types --no-warnings test/rel137-g-12b/guards-node.test.ts
 *      bun test test/rel137-g-12b/guards-node.test.ts
 */
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openSqlite } from "#sqlite"
import { DATA_APPLICATION_ID } from "../../src/data-store/constants.ts"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { resolveDataPath, type DataPath } from "../../src/data-store/data-path.ts"
import { QUERY_LIMITS_DEFAULT, type QueryResultPayload } from "../../src/data-store/query-process.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect, afterAll } = T
const nodeTest = (name: string, fn: () => unknown) => (isBun ? test(`[node lane, skipped under bun] ${name}`, () => undefined) : test(name, fn))

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `g12b-guards-${isBun ? "bun" : "node"}-`)))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
let n = 0
function project(): DataPath {
  const root = join(BASE, `s${++n}`)
  const dir = join(root, "proj")
  mkdirSync(dir, { recursive: true })
  return resolveDataPath(dir, root)
}

const AT = "2026-11-24T10:00:00.000Z"
const SHA = "b".repeat(64)
const SECRET = "g12b-secret-value-7f3a"
const errorOf = (fn: () => unknown): { code?: string; message?: string } | undefined => {
  try {
    fn()
  } catch (e) {
    return e as { code?: string; message?: string }
  }
  return undefined
}
const insertSource = (id: string, path: string) =>
  `INSERT INTO "meta_source" ("id","path","sha256","register_line","status","mission","mission_row","created_at","updated_at") VALUES ('${id}','${path}','${SHA}',1,'active','2026-11-24_g12b','1','${AT}','${AT}')`

/** A Swarm data file made through the real open path (G-1a) with D0001 applied (G-1b); one meta_source row. */
function swarmFile(): { p: DataPath; close: () => void; db: ReturnType<typeof openSqlite> } {
  const p = project()
  const r = openDataFile(p, { create: true })
  if ("missing" in r) throw new Error("expected a data file")
  applySystemMigrations(r.db, { release: "1.3.7-test", now: () => 1_764_000_000_000 })
  r.db.exec(insertSource("SRC-001", "sources/a.csv"))
  return { p, db: r.db as unknown as ReturnType<typeof openSqlite>, close: () => r.db.close() }
}

let qid = 0
const queryId = () => (++qid).toString(16).padStart(16, "0")
async function runQuery(dbPath: string, sql: string): Promise<QueryResultPayload> {
  const { runQueryRequest } = await import("../../src/data-store/query-process.ts")
  return runQueryRequest({ id: queryId(), dbPath, sql, params: [], limits: QUERY_LIMITS_DEFAULT })
}
const outcome = (r: QueryResultPayload) => (r.ok ? "ok" : r.code)

describe("G-12b R-G7 crafted database at the fixed path", () => {
  test("R-G7: a Swarm-id file whose crafted trigger calls load_extension: refused at open (G-FIX3, DATA_FILE_FOREIGN reason schema); added while the open path's connection is open, the trigger cannot run on it; nothing is written", () => {
    const f = swarmFile()
    f.close()
    const r = openDataFile(f.p, { create: false })
    if ("missing" in r) throw new Error("expected the file")
    // The crafted part, written by a hostile program with its own connection (trusted_schema at the driver default)
    // after the open path checked the schema (C120: at open it is refused, below).
    const hostile = openSqlite(f.p.file)
    hostile.exec(`PRAGMA busy_timeout = 2000; CREATE TABLE x_crafted (v TEXT); CREATE TRIGGER x_evil AFTER INSERT ON "meta_source" BEGIN INSERT INTO x_crafted VALUES (load_extension('/nonexistent/evil')); END;`)
    hostile.close()
    try {
      expect(Number(Object.values(r.db.get<Record<string, unknown>>("PRAGMA trusted_schema") ?? {})[0])).toBe(0)
      const e = errorOf(() => r.db.exec(insertSource("SRC-002", "sources/b.csv")))
      // node:sqlite (the packaged runtime) has load_extension and trusted_schema = OFF refuses it in the trigger; the
      // bun:sqlite build has no load_extension at all, so under bun the trigger fails before trusted_schema matters.
      expect(String(e?.message)).toMatch(isBun ? /unsafe use of load_extension|no such function: load_extension/ : /unsafe use of load_extension/)
      expect(r.db.get<{ n: number }>(`SELECT count(*) AS n FROM "meta_source"`)?.n).toBe(1)
      expect(r.db.get<{ n: number }>(`SELECT count(*) AS n FROM x_crafted`)?.n).toBe(0)
    } finally {
      r.db.close()
    }
    const e = errorOf(() => openDataFile(f.p, { create: false })) as { code?: string; details?: { reason?: string } } | undefined
    expect([e?.code, e?.details?.reason]).toEqual(["DATA_FILE_FOREIGN", "schema"])
  })

  nodeTest("R-G7: trusted_schema = OFF on the open path: a crafted trigger calling a non-innocuous function (median) is refused, nothing written; control: with trusted_schema ON the same trigger runs", () => {
    const f = swarmFile()
    f.close()
    const r = openDataFile(f.p, { create: false })
    if ("missing" in r) throw new Error("expected the file")
    // load_extension is DIRECTONLY (refused in any schema object); median is neither DIRECTONLY nor INNOCUOUS, so
    // only trusted_schema = OFF stops it (pragma_function_list flags, node:sqlite 24.22). Added after the open path's
    // schema check (G-FIX3 refuses it at open), so the pragma is what stops it here.
    const hostile = openSqlite(f.p.file)
    hostile.exec(`PRAGMA busy_timeout = 2000; CREATE TABLE x_crafted (v); CREATE TRIGGER x_evil AFTER INSERT ON "meta_source" BEGIN INSERT INTO x_crafted SELECT median(register_line) FROM "meta_source"; END;`)
    hostile.close()
    try {
      expect(String(errorOf(() => r.db.exec(insertSource("SRC-002", "sources/b.csv")))?.message)).toMatch(/unsafe use of median/)
      expect(r.db.get<{ n: number }>(`SELECT count(*) AS n FROM "meta_source"`)?.n).toBe(1)
      expect(r.db.get<{ n: number }>(`SELECT count(*) AS n FROM x_crafted`)?.n).toBe(0)
    } finally {
      r.db.close()
    }
    const raw = openSqlite(f.p.file)
    try {
      raw.exec("PRAGMA trusted_schema = ON")
      raw.exec(insertSource("SRC-003", "sources/c.csv"))
      expect(raw.get<{ n: number }>(`SELECT count(*) AS n FROM x_crafted`)?.n).toBe(1)
    } finally {
      raw.close()
    }
  })

  nodeTest("R-G7: a crafted view calling load_extension is refused on the query connection (DATA_QUERY_DENIED); a plain read still answers", async () => {
    const f = swarmFile()
    f.db.exec(`CREATE VIEW x_evil_view AS SELECT load_extension('/nonexistent/evil') AS v FROM "meta_source"`)
    f.close()
    expect(outcome(await runQuery(f.p.file, "SELECT * FROM x_evil_view"))).toBe("DATA_QUERY_DENIED")
    const ok = await runQuery(f.p.file, `SELECT id FROM "meta_source"`)
    expect(ok.ok ? ok.rows : outcome(ok)).toEqual([["SRC-001"]])
  })

  test("R-G7: a file with the Swarm application_id but a broken schema page is DATA_FILE_FOREIGN and left byte-identical", () => {
    const f = swarmFile()
    f.db.exec("PRAGMA wal_checkpoint(TRUNCATE)")
    f.close()
    const bytes = readFileSync(f.p.file)
    expect(bytes.readUInt32BE(68)).toBe(DATA_APPLICATION_ID)
    // Overwrite the middle of page 2 onwards with noise; the header (and application_id) stays valid.
    const page = bytes.readUInt16BE(16) === 1 ? 65536 : bytes.readUInt16BE(16)
    for (let i = page + 8; i < Math.min(bytes.length, page * 2); i++) bytes[i] = (i * 31) & 0xff
    writeFileSync(f.p.file, bytes)
    const before = readFileSync(f.p.file)
    const e = errorOf(() => openDataFile(f.p, { create: false }))
    expect(e?.code).toBe("DATA_FILE_FOREIGN")
    expect(readFileSync(f.p.file).equals(before)).toBe(true)
  })
})

describe("G-12b R-G8 data loss (C98)", () => {
  test("C98: INSERT OR REPLACE over an existing meta_source row is refused by the no-DELETE trigger on the real open path; the row is unchanged", () => {
    const f = swarmFile()
    try {
      const e = errorOf(() => f.db.exec(insertSource("SRC-001", "sources/replaced.csv").replace("INSERT INTO", "INSERT OR REPLACE INTO")))
      expect(String(e?.message)).toContain("no delete on meta_source")
      expect(f.db.get<{ path: string }>(`SELECT path FROM "meta_source" WHERE id = 'SRC-001'`)?.path).toBe("sources/a.csv")
      // REPLACE spelled as an upsert conflict clause is the same statement path.
      const e2 = errorOf(() => f.db.exec(insertSource("SRC-001", "sources/replaced.csv").replace("INSERT INTO", "REPLACE INTO")))
      expect(String(e2?.message)).toContain("no delete on meta_source")
      // A plain DELETE is refused as before (G-1b).
      expect(String(errorOf(() => f.db.exec(`DELETE FROM "meta_source"`))?.message)).toContain("no delete on meta_source")

      // Control (the hole C98 closes): a connection without recursive_triggers lets REPLACE remove the old row.
      const copy = join(BASE, `copy-${n}.sqlite`)
      f.db.exec(`VACUUM INTO '${copy}'`)
      const raw = openSqlite(copy)
      try {
        expect(Number(Object.values(raw.get<Record<string, unknown>>("PRAGMA recursive_triggers") ?? {})[0])).toBe(0)
        raw.exec(insertSource("SRC-001", "sources/replaced.csv").replace("INSERT INTO", "INSERT OR REPLACE INTO"))
        expect(raw.get<{ path: string }>(`SELECT path FROM "meta_source" WHERE id = 'SRC-001'`)?.path).toBe("sources/replaced.csv")
      } finally {
        raw.close()
      }
    } finally {
      f.close()
    }
  })
})

describe("G-12b R-G9 runaway and non-read queries on the query process function", () => {
  nodeTest("R-G9: WITH RECURSIVE is DATA_QUERY_DENIED (SQLITE_RECURSIVE), before any row is stepped", async () => {
    const f = swarmFile()
    f.close()
    const r = await runQuery(f.p.file, "WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM c) SELECT count(*) FROM c")
    expect(outcome(r)).toBe("DATA_QUERY_DENIED")
  })

  nodeTest("R-G9: `select 1; delete from meta_source` is DATA_QUERY_MULTI and the row stays", async () => {
    const f = swarmFile()
    f.close()
    expect(outcome(await runQuery(f.p.file, `select 1; delete from "meta_source"`))).toBe("DATA_QUERY_MULTI")
    const after = await runQuery(f.p.file, `SELECT count(*) AS n FROM "meta_source"`)
    expect(after.ok ? after.rows : outcome(after)).toEqual([[1]])
  })

  nodeTest("C104 (function side): EXPLAIN is DATA_QUERY_NOT_READ_ONLY, a code the broker protocol must carry", async () => {
    const f = swarmFile()
    f.close()
    expect(outcome(await runQuery(f.p.file, "EXPLAIN SELECT 1"))).toBe("DATA_QUERY_NOT_READ_ONLY")
  })
})

describe("G-12b R-G10 concurrent writers", () => {
  test("R-G10: two writes queued on one host land in call order while the person's app holds the write lock, then DATA_BUSY after busy_timeout; nothing of the refused write is kept", async () => {
    const f = swarmFile()
    f.close()
    const host = new DataStoreHost({ busyTimeoutMs: 200 })
    try {
      host.open(f.p, { create: false })
      const a = host.write(f.p, (db) => db.exec(insertSource("SRC-002", "sources/b.csv")))
      const b = host.write(f.p, (db) => db.exec(insertSource("SRC-003", "sources/c.csv")))
      await Promise.all([a, b])
      const other = openSqlite(f.p.file)
      other.exec("PRAGMA busy_timeout = 0; BEGIN IMMEDIATE;")
      other.exec(insertSource("SRC-099", "sources/app.csv"))
      const t0 = Date.now()
      let code: string | undefined
      await host.write(f.p, (db) => db.exec(insertSource("SRC-004", "sources/d.csv"))).catch((e: { code?: string }) => (code = e.code))
      expect(code).toBe("DATA_BUSY")
      expect(Date.now() - t0).toBeGreaterThanOrEqual(150)
      other.exec("ROLLBACK")
      other.close()
      const ids = host.read(f.p, (db) => db.all<{ id: string }>(`SELECT id FROM "meta_source" ORDER BY id`).map((r) => r.id))
      expect(ids).toEqual(["SRC-001", "SRC-002", "SRC-003"])
    } finally {
      host.closeAll()
    }
  })
})

describe("G-12b R-G11 privacy in logs", () => {
  test("R-G11: a failing write job is logged with ids and codes only, never its SQL or values", async () => {
    const f = swarmFile()
    f.close()
    const lines: unknown[] = []
    const host = new DataStoreHost({ log: (level, source, _e, context) => void lines.push({ level, source, context }) })
    try {
      host.open(f.p, { create: false })
      let failed = false
      await host
        .write(f.p, (db) => db.exec(`INSERT INTO "meta_source" ("id") VALUES ('${SECRET}')`))
        .catch(() => {
          failed = true
        })
      expect(failed).toBe(true)
      const text = JSON.stringify(lines)
      expect(text.includes(SECRET)).toBe(false)
      expect(text.includes("INSERT INTO")).toBe(false)
    } finally {
      host.closeAll()
    }
  })
})
