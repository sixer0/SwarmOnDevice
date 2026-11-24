/**
 * Swarm 1.3.7 group G row G-6b1, decision C99 (G-6a-3): connection limits on the guarded read connection.
 *
 * Without them a query can make SQLite build a string of up to 1 GB with printf/format (SQLite's default
 * SQLITE_LIMIT_LENGTH), long before the 5 s kill. With them a value longer than QUERY_CONNECTION_LIMITS.length is
 * refused by SQLite itself (SQLITE_TOOBIG) and the guard maps it to DATA_QUERY_INVALID.
 *
 * Node lane only for the real-file tests (bun has no node:sqlite, probe g_0a line 184); under bun they register as
 * "[node lane, skipped under bun]". Run: node --experimental-strip-types --no-warnings test/rel137-g-6b1/query-limits.test.ts
 */
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openSqlite } from "#sqlite"
import { DATA_APPLICATION_ID } from "../../src/data-store/constants.ts"
import { openGuardedReadConnection, QUERY_CONNECTION_LIMITS } from "../../src/data-store/query-guard.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect } = T
const nodeTest = (name: string, fn: () => unknown) => (isBun ? test(`[node lane, skipped under bun] ${name}`, () => undefined) : test(name, fn))

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `g6b1-limits-${isBun ? "bun" : "node"}-`)))

function fixture(): string {
  const dir = join(BASE, "docs", "00_register", "data")
  mkdirSync(dir, { recursive: true })
  const file = join(dir, "project.sqlite")
  const db = openSqlite(file)
  db.exec(`PRAGMA application_id = ${DATA_APPLICATION_ID}; PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS ent_vendor (id TEXT PRIMARY KEY, name TEXT);
    INSERT OR IGNORE INTO ent_vendor VALUES ('V-1','Alpha');`)
  db.close()
  return file
}

function refusal(fn: () => unknown): { code?: string; message?: string } {
  try {
    fn()
  } catch (e) {
    return e as { code?: string; message?: string }
  }
  return {}
}

describe("G-6b1 C99: connection limits on the guarded read connection", () => {
  test("the limits are the C99 values (1 MiB value, 100 KiB SQL text, SQLite's expression depth and compound defaults pinned)", () => {
    expect(QUERY_CONNECTION_LIMITS).toEqual({ length: 1_048_576, sqlLength: 102_400, exprDepth: 1_000, compoundSelect: 500 })
  })

  nodeTest("the limits are in effect on an opened connection (read back from SQLite)", () => {
    const conn = openGuardedReadConnection(fixture())
    try {
      expect(conn.limits).toEqual(QUERY_CONNECTION_LIMITS)
    } finally {
      conn.close()
    }
  })

  nodeTest("R-G9/C99: a printf-built 2 000 000-char string is refused DATA_QUERY_INVALID, nothing is returned", () => {
    const conn = openGuardedReadConnection(fixture())
    try {
      const e = refusal(() => conn.prepare("SELECT length(printf('%.*c', 2000000, 'x')) AS n").all())
      expect(e.code).toBe("DATA_QUERY_INVALID")
      expect(String(e.message)).toMatch(/length limit/)
    } finally {
      conn.close()
    }
  })

  nodeTest("C99: format() and a group_concat past the limit are refused the same way", () => {
    const conn = openGuardedReadConnection(fixture())
    try {
      expect(refusal(() => conn.prepare("SELECT format('%2000000d', 1) AS s").all()).code).toBe("DATA_QUERY_INVALID")
      expect(refusal(() => conn.prepare("WITH a(x) AS (VALUES (printf('%.*c', 600000, 'x')), (printf('%.*c', 600000, 'y'))) SELECT group_concat(x) AS g FROM a").all()).code).toBe("DATA_QUERY_INVALID")
    } finally {
      conn.close()
    }
  })

  nodeTest("C99: a value just under the limit still runs", () => {
    const conn = openGuardedReadConnection(fixture())
    try {
      const rows = conn.prepare("SELECT length(printf('%.*c', 1000000, 'x')) AS n").all()
      expect(rows).toEqual([{ n: 1_000_000 }])
    } finally {
      conn.close()
    }
  })

  nodeTest("C99: SQL text longer than 100 KiB is refused DATA_QUERY_INVALID before it runs", () => {
    const conn = openGuardedReadConnection(fixture())
    try {
      const sql = `SELECT 1 AS n /* ${"p".repeat(110_000)} */`
      expect(refusal(() => conn.prepare(sql)).code).toBe("DATA_QUERY_INVALID")
    } finally {
      conn.close()
    }
  })
})
