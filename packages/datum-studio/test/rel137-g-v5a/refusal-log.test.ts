/**
 * Swarm 1.3.7 G-V5 row V5-A, ISSUE G13-1: how the data host logs a failing write, exclusive or open turn (R-G11).
 *
 * - A refusal (a coded `DataToolError` / `StoreError`, expected) is logged at `warn` with its code, the numbers of its
 *   details (`counts`) and the project-relative path of the data file; never its message, never the absolute path.
 * - A SQLite driver error that is not ours stays `error`; its logged error keeps a SQLite message only when that
 *   message is value-free (constraint and table/column names), otherwise the message is withheld. No SQL, no values.
 * - Any other error (a bug) stays `error` with the error itself.
 *
 * Two lanes: bun (`bun test`) and Node (`node --experimental-strip-types`). Fixtures live in the OS temp folder only.
 * Run: bun test test/rel137-g-v5a/refusal-log.test.ts
 *      ~/.swarm/tools/node/v24.22.0/bin/node --experimental-strip-types --no-warnings test/rel137-g-v5a/refusal-log.test.ts
 */
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openSqlite } from "#sqlite"
import { DataToolError } from "../../src/data-store/codes.ts"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import { ensureDataDir, resolveDataPath, type DataPath } from "../../src/data-store/data-path.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect, afterAll } = T

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `gv5a-log-${isBun ? "bun" : "node"}-`)))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
const REL = "docs/00_register/data/project.sqlite"
const AT = "2026-11-24T10:00:00.000Z"
const SHA = "c".repeat(64)
let n = 0

type Line = { level: string; source: string; err: unknown; context: Record<string, unknown> }

function project(): { p: DataPath; root: string } {
  const root = join(BASE, `s${++n}`)
  const dir = join(root, "proj")
  mkdirSync(dir, { recursive: true })
  return { p: resolveDataPath(dir, root), root }
}

async function fixture(): Promise<{ host: DataStoreHost; p: DataPath; lines: Line[] }> {
  const { p } = project()
  const lines: Line[] = []
  const host = new DataStoreHost({ busyTimeoutMs: 50, log: (level, source, err, context) => lines.push({ level, source, err, context }) })
  host.open(p, { create: true }, { mission: "m-v5a" })
  await host.exclusive(p, (db) => applySystemMigrations(db, { release: "1.3.7-test", now: () => 1_764_000_000_000 }))
  lines.length = 0
  return { host, p, lines }
}

async function rejection(p: Promise<unknown>): Promise<{ code?: string } | undefined> {
  try {
    await p
  } catch (e) {
    return e as never
  }
  return undefined
}

/** No absolute path of the fixture and none of the given secrets anywhere in the logged lines. */
function expectClean(lines: Line[], secrets: string[] = []): void {
  const text = JSON.stringify(lines.map((l) => ({ ...l, err: l.err instanceof Error ? { message: l.err.message, stack: l.err.stack } : l.err })))
  expect(text.includes(BASE)).toBe(false)
  for (const s of secrets) expect(text.includes(s)).toBe(false)
}

describe("G-V5 G13-1: refusals inside a data turn are logged at warn, by code, counts and project-relative path", () => {
  test("write: a coded refusal of the job -> warn, code, counts, relative file; no message, no absolute path", async () => {
    const { host, p, lines } = await fixture()
    try {
      const refusal = new DataToolError("DATA_COLUMN_UNKNOWN", `Map "vendor_csv"."secret_col": dataset at ${p.file} has no such column`, { path: p.file, dataset: "vendor_csv", rows: 3, objects: { table: 1 } })
      const e = await rejection(host.write(p, () => {
        throw refusal
      }, { mission: "m-v5a", row: "S2" }))
      expect(e).toBe(refusal)
      const line = lines.find((l) => l.source === "DataStoreHost.write")!
      expect(line.level).toBe("warn")
      expect(line.err).toBe(null)
      expect(line.context.code).toBe("DATA_COLUMN_UNKNOWN")
      expect(line.context.file).toBe(REL)
      expect(line.context.counts).toEqual({ rows: 3, objects: { table: 1 } })
      expect(line.context.mission).toBe("m-v5a")
      expect(lines.some((l) => l.level === "error")).toBe(false)
      expectClean(lines, ["secret_col"])
    } finally {
      await host.settled()
      host.closeAll()
    }
  })

  test("exclusive: a coded refusal -> warn, code, relative file", async () => {
    const { host, p, lines } = await fixture()
    try {
      await rejection(host.exclusive(p, () => {
        throw new DataToolError("DATA_QUERY_UNAVAILABLE", `the query process is not running for ${p.file}`, { reason: "no-broker", path: p.file })
      }))
      const line = lines.find((l) => l.source === "DataStoreHost.exclusive")!
      expect(line.level).toBe("warn")
      expect(line.context.code).toBe("DATA_QUERY_UNAVAILABLE")
      expect(line.context.file).toBe(REL)
      expect(lines.some((l) => l.level === "error")).toBe(false)
      expectClean(lines)
    } finally {
      await host.settled()
      host.closeAll()
    }
  })

  test("busy: another writer holds the lock -> DATA_BUSY logged at warn with the wait as a count", async () => {
    const { host, p, lines } = await fixture()
    const other = openSqlite(p.file)
    try {
      other.exec("BEGIN IMMEDIATE")
      const e = await rejection(host.write(p, (db) => db.exec("SELECT 1")))
      expect(e?.code).toBe("DATA_BUSY")
      const line = lines.find((l) => l.source === "DataStoreHost.write")!
      expect(line.level).toBe("warn")
      expect(line.context.code).toBe("DATA_BUSY")
      expect((line.context.counts as Record<string, unknown>).busyTimeoutMs).toBe(50)
      expect(line.context.file).toBe(REL)
      expectClean(lines)
    } finally {
      other.exec("ROLLBACK")
      other.close()
      await host.settled()
      host.closeAll()
    }
  })

  test("open: a file that is not a Swarm database -> DATA_FILE_FOREIGN at warn, relative file, nothing of its content", () => {
    const { p } = project()
    const lines: Line[] = []
    const host = new DataStoreHost({ log: (level, source, err, context) => lines.push({ level, source, err, context }) })
    ensureDataDir(p)
    writeFileSync(p.file, "secret value 42")
    let code: string | undefined
    try {
      host.open(p, { create: false })
    } catch (e) {
      code = (e as { code?: string }).code
    }
    expect(code).toBe("DATA_FILE_FOREIGN")
    const line = lines.find((l) => l.source === "DataStoreHost.open")!
    expect(line.level).toBe("warn")
    expect(line.context.code).toBe("DATA_FILE_FOREIGN")
    expect(line.context.file).toBe(REL)
    expectClean(lines, ["secret value"])
  })

  test("the no-DELETE trigger refusal is a refusal too: warn, code DATA_FILE_INVALID, no SQLite text", async () => {
    const { host, p, lines } = await fixture()
    try {
      await host.write(p, (db) =>
        db.exec(`INSERT INTO "meta_source" ("id","path","sha256","register_line","status","mission","mission_row","created_at","updated_at") VALUES ('SRC-001','sources/a.csv','${SHA}',1,'active','m','1','${AT}','${AT}')`),
      )
      lines.length = 0
      const e = await rejection(host.write(p, (db) => db.exec(`DELETE FROM "meta_source"`)))
      expect(e?.code).toBe("DATA_FILE_INVALID")
      const line = lines.find((l) => l.source === "DataStoreHost.write")!
      expect(line.level).toBe("warn")
      expect(line.context.code).toBe("DATA_FILE_INVALID")
      expect(line.context.statement).toBe("delete")
      expect(line.context.file).toBe(REL)
      expectClean(lines)
    } finally {
      await host.settled()
      host.closeAll()
    }
  })
})

describe("G-V5 G13-1: real errors stay at error, without SQL text or values", () => {
  test("a SQLite error whose message holds SQL text: error level, message withheld, statement kind kept, relative file", async () => {
    const { host, p, lines } = await fixture()
    try {
      const e = await rejection(host.write(p, (db) => db.exec(`INSERT INTO "meta_source" ("id") VALUES ('secret-42') ON CONFLICT DO NOTHING garbage_secret_token`)))
      expect(e?.code).toBe("DATA_FILE_INVALID")
      const line = lines.find((l) => l.source === "DataStoreHost.write")!
      expect(line.level).toBe("error")
      expect(line.context.statement).toBe("insert")
      expect(line.context.file).toBe(REL)
      expect(line.err instanceof Error).toBe(true)
      expect(String((line.err as Error).message)).toMatch(/withheld/)
      expectClean(lines, ["garbage_secret_token", "secret-42"])
    } finally {
      await host.settled()
      host.closeAll()
    }
  })

  test("a value-free SQLite message (NOT NULL constraint) is kept; the values of the statement are not logged", async () => {
    const { host, p, lines } = await fixture()
    try {
      await rejection(host.write(p, (db) => db.run(`INSERT INTO "meta_source" ("id", "sha256", "register_line", "mission", "created_at", "updated_at") VALUES ('SRC-secret', ?, 1, 'm', ?, ?)`, [SHA, AT, AT])))
      const line = lines.find((l) => l.source === "DataStoreHost.write")!
      expect(line.level).toBe("error")
      expect(String((line.err as Error).message)).toMatch(/NOT NULL constraint failed: meta_source\.path/)
      expectClean(lines, ["SRC-secret", SHA])
    } finally {
      await host.settled()
      host.closeAll()
    }
  })

  test("a bug in the job (not a coded refusal, not SQLite) stays error with the error itself", async () => {
    const { host, p, lines } = await fixture()
    try {
      const bug = new TypeError("cannot read x of undefined")
      await rejection(host.exclusive(p, () => {
        throw bug
      }))
      const line = lines.find((l) => l.source === "DataStoreHost.exclusive")!
      expect(line.level).toBe("error")
      expect(line.err).toBe(bug)
      expect(line.context.code).toBe("UNEXPECTED")
      expect(line.context.file).toBe(REL)
    } finally {
      await host.settled()
      host.closeAll()
    }
  })
})
