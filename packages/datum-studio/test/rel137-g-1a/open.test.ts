/**
 * Swarm 1.3.7 group G row G-1a: the data-file open path (spec G 2.1-2.2; register rev 2 sections 2.1 rows 4, 13, 14,
 * 2.3 PATH_OUTSIDE_ROOT, 5 rows 1-4, 6 "Data file"; security R-G3, R-G7, R-G10).
 *
 * Runs under bun (`bun test`, bun:sqlite) and under Node (`node --experimental-strip-types`, node:sqlite through the
 * `#sqlite` seam and the store's test harness). Fixtures live in the OS temp folder only; the live store and the
 * owner's folders are never opened.
 */
import { createHash } from "node:crypto"
import { closeSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync, writeSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openSqlite } from "#sqlite"
import { DATA_APPLICATION_ID, DATA_BUSY_TIMEOUT_MS } from "../../src/data-store/constants.ts"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { DATA_FILE_REL, dataPathForMission, ensureDataDir, resolveDataPath, type DataPath } from "../../src/data-store/data-path.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect } = T

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `g1a-${isBun ? "bun" : "node"}-`)))
let n = 0
/** A fresh session root with a project folder inside it (real paths, as resolveSessionRoot returns). */
function fixture(): { root: string; project: string; outside: string } {
  const root = join(BASE, `s${++n}`)
  const project = join(root, "proj")
  const outside = join(BASE, `o${n}`)
  mkdirSync(project, { recursive: true })
  mkdirSync(outside, { recursive: true })
  return { root, project, outside }
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    return (e as { code?: string }).code
  }
  return undefined
}
async function codeOfAsync(fn: () => Promise<unknown>): Promise<string | undefined> {
  try {
    await fn()
  } catch (e) {
    return (e as { code?: string }).code
  }
  return undefined
}

const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex")

/** A SQLite file made by "another app": valid SQLite, other application_id. */
function foreignSqlite(file: string, appId = 0) {
  const db = openSqlite(file)
  db.exec(`PRAGMA application_id = ${appId}; CREATE TABLE person_data (x TEXT); INSERT INTO person_data VALUES ('keep me');`)
  db.close()
}

function created(p: DataPath) {
  const r = openDataFile(p, { create: true })
  if ("missing" in r) throw new Error("expected a file")
  return r
}

describe("G-1a path resolution (R-G3)", () => {
  test("the data file is docs/00_register/data/project.sqlite in the project folder", () => {
    const { root, project } = fixture()
    const p = resolveDataPath(project, root)
    expect(p.file).toBe(join(project, "docs", "00_register", "data", "project.sqlite"))
    expect(DATA_FILE_REL).toBe("docs/00_register/data/project.sqlite")
  })

  test("mission -> project_dir -> path; an unknown mission is MISSION_NOT_FOUND", () => {
    const { root, project } = fixture()
    const deps = { projectDirOf: (m: string) => (m === "2026-11-24_m" ? project : undefined), fileRoot: root }
    expect(dataPathForMission("2026-11-24_m", deps).projectDir).toBe(project)
    expect(codeOf(() => dataPathForMission("2026-11-24_x", deps))).toBe("MISSION_NOT_FOUND")
  })

  test("PATH_OUTSIDE_ROOT on a project folder outside the session root; nothing is created there", () => {
    const { root, outside } = fixture()
    expect(codeOf(() => resolveDataPath(outside, root))).toBe("PATH_OUTSIDE_ROOT")
    expect(existsSync(join(outside, "docs"))).toBe(false)
  })

  test("R-G3: a project folder reached through a link that leaves the root is PATH_OUTSIDE_ROOT", () => {
    const { root, outside } = fixture()
    symlinkSync(outside, join(root, "escape"))
    expect(codeOf(() => resolveDataPath(join(root, "escape"), root))).toBe("PATH_OUTSIDE_ROOT")
  })

  test("R-G3: docs is a link to a folder outside -> PATH_OUTSIDE_ROOT, nothing written outside", () => {
    const { root, project, outside } = fixture()
    symlinkSync(outside, join(project, "docs"))
    expect(codeOf(() => openDataFile(resolveDataPath(project, root), { create: true }))).toBe("PATH_OUTSIDE_ROOT")
    expect(existsSync(join(outside, "00_register"))).toBe(false)
  })

  test("R-G3: docs/00_register/data is a link inside the root -> PATH_OUTSIDE_ROOT (no links at all)", () => {
    const { root, project } = fixture()
    mkdirSync(join(project, "docs", "00_register"), { recursive: true })
    mkdirSync(join(project, "other"))
    symlinkSync(join(project, "other"), join(project, "docs", "00_register", "data"))
    expect(codeOf(() => ensureDataDir(resolveDataPath(project, root)))).toBe("PATH_OUTSIDE_ROOT")
    expect(existsSync(join(project, "other", "project.sqlite"))).toBe(false)
  })

  test("R-G3: the data file is a link to a valid data file outside -> PATH_OUTSIDE_ROOT, target unchanged", () => {
    const { root, project, outside } = fixture()
    const target = join(outside, "project.sqlite")
    foreignSqlite(target, DATA_APPLICATION_ID)
    const before = sha(target)
    const p = resolveDataPath(project, root)
    ensureDataDir(p)
    symlinkSync(target, p.file)
    expect(codeOf(() => openDataFile(p, { create: false }))).toBe("PATH_OUTSIDE_ROOT")
    expect(codeOf(() => openDataFile(p, { create: true }))).toBe("PATH_OUTSIDE_ROOT")
    expect(sha(target)).toBe(before)
    expect(existsSync(`${target}-wal`)).toBe(false)
  })

  test("R-G3: a -wal side file that is a link -> PATH_OUTSIDE_ROOT, link target untouched", () => {
    const { root, project, outside } = fixture()
    const p = resolveDataPath(project, root)
    const r = created(p)
    r.db.get("PRAGMA wal_checkpoint(TRUNCATE)")
    r.db.close()
    for (const s of ["-wal", "-shm"]) rmSync(`${p.file}${s}`, { force: true })
    const bait = join(outside, "bait")
    writeFileSync(bait, "bait")
    symlinkSync(bait, `${p.file}-wal`)
    expect(codeOf(() => openDataFile(p, { create: false }))).toBe("PATH_OUTSIDE_ROOT")
    expect(readFileSync(bait, "utf8")).toBe("bait")
  })

  test("a path segment that is a file, not a folder -> PROJECT_UNWRITABLE", () => {
    const { root, project } = fixture()
    mkdirSync(join(project, "docs"))
    writeFileSync(join(project, "docs", "00_register"), "x")
    expect(codeOf(() => ensureDataDir(resolveDataPath(project, root)))).toBe("PROJECT_UNWRITABLE")
  })

  test("folders are created one level at a time as real folders", () => {
    const { root, project } = fixture()
    const dir = ensureDataDir(resolveDataPath(project, root))
    expect(dir).toBe(join(project, "docs", "00_register", "data"))
    for (const rel of ["docs", "docs/00_register", "docs/00_register/data"]) {
      const st = lstatSync(join(project, rel))
      expect(st.isDirectory() && !st.isSymbolicLink()).toBe(true)
    }
  })
})

describe("G-1a open and pragmas", () => {
  test("create: journal_mode wal, application_id, pragmas, user_version 0; reopen is not created", () => {
    const { root, project } = fixture()
    const p = resolveDataPath(project, root)
    expect("missing" in openDataFile(p, { create: false })).toBe(true)
    expect(existsSync(p.file)).toBe(false)
    const r = created(p)
    expect(r.created).toBe(true)
    expect(r.schemaVersion).toBe(0)
    const db = r.db
    expect(db.get<{ journal_mode: string }>("PRAGMA journal_mode")?.journal_mode).toBe("wal")
    expect(db.get<{ application_id: number }>("PRAGMA application_id")?.application_id).toBe(DATA_APPLICATION_ID)
    expect(db.get<{ synchronous: number }>("PRAGMA synchronous")?.synchronous).toBe(1)
    expect(db.get<{ foreign_keys: number }>("PRAGMA foreign_keys")?.foreign_keys).toBe(1)
    expect(db.get<{ trusted_schema: number }>("PRAGMA trusted_schema")?.trusted_schema).toBe(0)
    const busy = db.get<Record<string, number>>("PRAGMA busy_timeout")
    expect(Object.values(busy ?? {})[0]).toBe(DATA_BUSY_TIMEOUT_MS)
    db.close()
    const again = created(p)
    expect(again.created).toBe(false)
    again.db.close()
  })

  test("R-G7: defensive is on - a writable_schema edit of sqlite_schema is refused", () => {
    const { root, project } = fixture()
    const r = created(resolveDataPath(project, root))
    r.db.exec("CREATE TABLE t (x)")
    let refused = false
    try {
      r.db.exec("PRAGMA writable_schema = ON; UPDATE sqlite_schema SET sql = sql WHERE 0;")
    } catch {
      refused = true
    }
    r.db.exec("PRAGMA writable_schema = OFF")
    r.db.close()
    expect(refused).toBe(true)
  })

  test("journal_mode not wal -> DATA_FILE_INVALID", () => {
    const { root, project } = fixture()
    const p = resolveDataPath(project, root)
    created(p).db.close()
    const openDb = (file: string) => {
      const db = openSqlite(file)
      return { ...db, driver: db.driver, get: <T>(sql: string, params?: never[]) => (/journal_mode\s*=\s*WAL/i.test(sql) ? ({ journal_mode: "delete" } as T) : db.get<T>(sql, params)), exec: db.exec, run: db.run, all: db.all, close: db.close }
    }
    expect(codeOf(() => openDataFile(p, { create: false, openDb }))).toBe("DATA_FILE_INVALID")
  })
})

describe("G-1a foreign file (R-G7)", () => {
  test("another app's SQLite file at the fixed path -> DATA_FILE_FOREIGN, bytes unchanged, no -wal", () => {
    const { root, project } = fixture()
    const p = resolveDataPath(project, root)
    ensureDataDir(p)
    foreignSqlite(p.file, 0x12345678)
    const before = sha(p.file)
    expect(codeOf(() => openDataFile(p, { create: false }))).toBe("DATA_FILE_FOREIGN")
    expect(codeOf(() => openDataFile(p, { create: true }))).toBe("DATA_FILE_FOREIGN")
    expect(sha(p.file)).toBe(before)
    expect(existsSync(`${p.file}-wal`)).toBe(false)
  })

  test("a file that is not SQLite -> DATA_FILE_FOREIGN, never overwritten by create", () => {
    const { root, project } = fixture()
    const p = resolveDataPath(project, root)
    ensureDataDir(p)
    writeFileSync(p.file, "id,name\n1,person's own data\n")
    const before = sha(p.file)
    expect(codeOf(() => openDataFile(p, { create: true }))).toBe("DATA_FILE_FOREIGN")
    expect(sha(p.file)).toBe(before)
  })

  test("an empty file at the fixed path -> DATA_FILE_FOREIGN", () => {
    const { root, project } = fixture()
    const p = resolveDataPath(project, root)
    ensureDataDir(p)
    writeFileSync(p.file, "")
    expect(codeOf(() => openDataFile(p, { create: true }))).toBe("DATA_FILE_FOREIGN")
    expect(statSync(p.file).size).toBe(0)
  })

  test("the Swarm application_id with a damaged page -> quick_check fails -> DATA_FILE_FOREIGN, never repaired", () => {
    const { root, project } = fixture()
    const p = resolveDataPath(project, root)
    const r = created(p)
    r.db.exec("CREATE TABLE t (x TEXT); CREATE INDEX t_x ON t (x);")
    for (let i = 0; i < 200; i++) r.db.run("INSERT INTO t VALUES (?)", [`row ${i} ${"y".repeat(40)}`])
    r.db.get("PRAGMA wal_checkpoint(TRUNCATE)")
    r.db.close()
    const page = 4096
    const fd = openSync(p.file, "r+")
    writeSync(fd, Buffer.alloc(page, 0xab), 0, page, page * 2)
    closeSync(fd)
    const before = sha(p.file)
    expect(codeOf(() => openDataFile(p, { create: false }))).toBe("DATA_FILE_FOREIGN")
    expect(sha(p.file)).toBe(before)
  })
})

describe("G-1a write queue and busy (R-G10)", () => {
  test("two missions sharing a project folder share one handle; concurrent writes all land in call order", async () => {
    const { root, project } = fixture()
    const host = new DataStoreHost()
    const p1 = dataPathForMission("m1", { projectDirOf: () => project, fileRoot: root })
    const p2 = dataPathForMission("m2", { projectDirOf: () => project, fileRoot: root })
    host.open(p1, { create: true })
    host.open(p2, { create: false })
    expect(host.handleCount).toBe(1)
    await host.write(p1, (db) => db.exec("CREATE TABLE w (n INTEGER, who TEXT)"))
    const jobs = Array.from({ length: 20 }, (_, i) => host.write(i % 2 ? p1 : p2, (db) => db.run("INSERT INTO w VALUES (?, ?)", [i, i % 2 ? "m1" : "m2"])))
    await Promise.all(jobs)
    const rows = host.read(p1, (db) => db.all<{ n: number }>("SELECT n FROM w ORDER BY rowid"))
    expect(rows.map((r) => r.n)).toEqual(Array.from({ length: 20 }, (_, i) => i))
    host.closeAll()
  })

  test("a failing job rolls back and the queue keeps going", async () => {
    const { root, project } = fixture()
    const host = new DataStoreHost()
    const p = resolveDataPath(project, root)
    host.open(p, { create: true })
    await host.write(p, (db) => db.exec("CREATE TABLE w (n INTEGER)"))
    const bad = host.write(p, (db) => {
      db.run("INSERT INTO w VALUES (1)")
      throw new Error("job failed")
    })
    const good = host.write(p, (db) => db.run("INSERT INTO w VALUES (2)"))
    const failed = await bad.then(
      () => "resolved",
      (e: Error) => e.message,
    )
    expect(failed).toBe("job failed")
    await good
    expect(host.read(p, (db) => db.all<{ n: number }>("SELECT n FROM w")).map((r) => r.n)).toEqual([2])
    host.closeAll()
  })

  test("R-G10: the person's own SQLite app holds the write lock -> DATA_BUSY after busy_timeout, nothing written", async () => {
    const { root, project } = fixture()
    const host = new DataStoreHost({ busyTimeoutMs: 150 })
    const p = resolveDataPath(project, root)
    host.open(p, { create: true })
    await host.write(p, (db) => db.exec("CREATE TABLE w (n INTEGER)"))
    const other = openSqlite(p.file)
    other.exec("PRAGMA busy_timeout = 0; BEGIN IMMEDIATE; INSERT INTO w VALUES (99);")
    const t0 = Date.now()
    const code = await codeOfAsync(() => host.write(p, (db) => db.run("INSERT INTO w VALUES (1)")))
    expect(code).toBe("DATA_BUSY")
    expect(Date.now() - t0).toBeGreaterThanOrEqual(100)
    other.exec("ROLLBACK")
    other.close()
    expect(host.read(p, (db) => db.all("SELECT n FROM w")).length).toBe(0)
    await host.write(p, (db) => db.run("INSERT INTO w VALUES (2)"))
    expect(host.read(p, (db) => db.all<{ n: number }>("SELECT n FROM w")).map((r) => r.n)).toEqual([2])
    host.closeAll()
  })

  test("checkpoint(TRUNCATE) after every write: the -wal is empty and the main file holds the row", async () => {
    const { root, project } = fixture()
    const host = new DataStoreHost()
    const p = resolveDataPath(project, root)
    host.open(p, { create: true })
    const r = await host.write(p, (db) => {
      db.exec("CREATE TABLE w (n INTEGER)")
      db.run("INSERT INTO w VALUES (7)")
    })
    expect(r.checkpointed).toBe(true)
    expect(existsSync(`${p.file}-wal`) ? statSync(`${p.file}-wal`).size : 0).toBe(0)
    host.closeAll()
    const ro = openSqlite(p.file, { readonly: true })
    expect(ro.get<{ n: number }>("SELECT n FROM w")?.n).toBe(7)
    ro.close()
  })

  test("a reader blocking the checkpoint: the write commits and reports checkpointed false (G-P2 retries)", async () => {
    const { root, project } = fixture()
    const host = new DataStoreHost({ busyTimeoutMs: 100 })
    const p = resolveDataPath(project, root)
    host.open(p, { create: true })
    await host.write(p, (db) => db.exec("CREATE TABLE w (n INTEGER); INSERT INTO w VALUES (1);"))
    const reader = openSqlite(p.file)
    reader.exec("BEGIN")
    reader.get("SELECT count(*) FROM w")
    const r = await host.write(p, (db) => db.run("INSERT INTO w VALUES (2)"))
    expect(r.checkpointed).toBe(false)
    reader.exec("COMMIT")
    reader.close()
    expect(host.checkpoint(p)).toBe(true)
    expect(host.read(p, (db) => db.all("SELECT n FROM w")).length).toBe(2)
    host.closeAll()
  })

  test("refusals are logged with code and no SQL or values (R-G11 style)", async () => {
    const { root, project } = fixture()
    const lines: Array<{ level: string; source: string; context: Record<string, unknown> }> = []
    const host = new DataStoreHost({ log: (level, source, _e, context) => lines.push({ level, source, context }) })
    const p = resolveDataPath(project, root)
    ensureDataDir(p)
    writeFileSync(p.file, "secret value 42")
    expect(codeOf(() => host.open(p, { create: false }))).toBe("DATA_FILE_FOREIGN")
    // G-V5 (G13-1): an expected refusal is logged at warn, by code (was error before G-V5)
    const err = lines.find((l) => l.context.code === "DATA_FILE_FOREIGN")
    expect(err?.level).toBe("warn")
    expect(JSON.stringify(lines).includes("secret value")).toBe(false)
  })
})
