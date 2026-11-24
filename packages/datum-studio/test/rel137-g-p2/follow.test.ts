/**
 * Swarm 1.3.7 group G row G-P2: the data store follows a moved project folder (delta P P-4, P-5, P-7; register rev 2
 * section 5 row 4 and constant #44 `DATA_HANDLE_IDLE_MS`; spec G line 324 `DATA_BUSY`).
 *
 * Verification (blueprint rev 3b): the moved mission's next call writes the group file and never the origin; the
 * origin stays open for its other missions; idle checkpoint retry after a blocked checkpoint.
 *
 * Runs under bun (`bun test`) and Node (`node --experimental-strip-types`). Fixtures live in the OS temp folder only.
 */
import { createHash } from "node:crypto"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openSqlite } from "#sqlite"
import { DATA_HANDLE_IDLE_MS } from "../../src/data-store/constants.ts"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import { ensureDataDir, resolveDataPath, type MissionPathDeps } from "../../src/data-store/data-path.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect } = T

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `gp2-${isBun ? "bun" : "node"}-`)))
let n = 0
const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex")
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const walSize = (file: string) => (existsSync(`${file}-wal`) ? statSync(`${file}-wal`).size : 0)

async function codeOfAsync(fn: () => unknown): Promise<string | undefined> {
  try {
    await fn()
  } catch (e) {
    return (e as { code?: string }).code
  }
  return undefined
}

/** A session root R (the Default Project folder) with a group folder G inside it; missions map to R until moved. */
function fixture() {
  const root = join(BASE, `s${++n}`)
  const R = join(root, "proj")
  const G = join(R, "grp")
  mkdirSync(G, { recursive: true })
  const dirs = new Map<string, string>()
  let lookups = 0
  const deps: MissionPathDeps = {
    projectDirOf: (m) => {
      lookups++
      return dirs.get(m)
    },
    fileRoot: root,
  }
  return { root, R, G, dirs, deps, lookups: () => lookups }
}

/** What G-P1 does under its quiet-file proof: copy the checkpointed origin file to the group's data folder. */
function carry(root: string, from: string, to: string): string {
  const src = resolveDataPath(from, root)
  const dst = resolveDataPath(to, root)
  ensureDataDir(dst)
  expect(walSize(src.file)).toBe(0)
  copyFileSync(src.file, dst.file)
  return dst.file
}

/**
 * The counter table of these tests. G-FIX3 (C120): a reopened file may hold only objects Swarm made, so the counter is
 * `store_meta` next to the runner's journal `migration` (both accepted on a file without D0001), not a table `w`.
 */
const rows = (file: string, table = "store_meta") => {
  const db = openSqlite(file, { readonly: true })
  try {
    return db.all<{ n: number }>(`SELECT n FROM ${table} ORDER BY rowid`).map((r) => r.n)
  } finally {
    db.close()
  }
}

describe("G-P2 the store follows a moved project folder", () => {
  test("the moved mission's next call writes the group file and never the origin; the origin stays open for its other missions", async () => {
    const f = fixture()
    f.dirs.set("m1", f.R)
    f.dirs.set("m2", f.R)
    const host = new DataStoreHost()
    host.openMission("m1", f.deps, { create: true })
    await host.writeMission("m1", f.deps, (db) => db.exec("CREATE TABLE migration (id TEXT PRIMARY KEY, time_completed INTEGER NOT NULL); CREATE TABLE store_meta (n INTEGER); INSERT INTO store_meta VALUES (1);"))
    host.openMission("m2", f.deps, { create: false })
    await host.writeMission("m2", f.deps, (db) => db.run("INSERT INTO store_meta VALUES (2)"))
    const origin = resolveDataPath(f.R, f.root).file
    expect(host.missionsOf(origin).sort()).toEqual(["m1", "m2"])

    const group = carry(f.root, f.R, f.G)
    const originSha = sha(origin)
    f.dirs.set("m1", f.G) // studio_mission_place: project_dir now names the group

    await host.writeMission("m1", f.deps, (db) => db.run("INSERT INTO store_meta VALUES (3)"))
    expect(rows(group)).toEqual([1, 2, 3])
    expect(sha(origin)).toBe(originSha)
    expect(rows(origin)).toEqual([1, 2])
    expect(host.files().sort()).toEqual([group, origin].sort())
    expect(host.missionsOf(origin)).toEqual(["m2"])
    expect(host.missionsOf(group)).toEqual(["m1"])
    expect(host.fileOf("m1")).toBe(group)

    await host.writeMission("m2", f.deps, (db) => db.run("INSERT INTO store_meta VALUES (4)"))
    expect(rows(origin)).toEqual([1, 2, 4])
    expect(rows(group)).toEqual([1, 2, 3])
    host.closeAll()
  })

  test("the path is resolved on every call: each open and write reads project_dir again", async () => {
    const f = fixture()
    f.dirs.set("m1", f.R)
    const host = new DataStoreHost()
    host.openMission("m1", f.deps, { create: true })
    const before = f.lookups()
    await host.writeMission("m1", f.deps, (db) => db.exec("CREATE TABLE migration (id TEXT PRIMARY KEY, time_completed INTEGER NOT NULL); CREATE TABLE store_meta (n INTEGER)"))
    await host.writeMission("m1", f.deps, (db) => db.run("INSERT INTO store_meta VALUES (1)"))
    expect(f.lookups() - before).toBe(2)
    host.closeAll()
  })

  test("the origin's handle and queue are dropped when the moved mission was its only user", async () => {
    const f = fixture()
    f.dirs.set("m1", f.R)
    const host = new DataStoreHost()
    host.openMission("m1", f.deps, { create: true })
    await host.writeMission("m1", f.deps, (db) => db.exec("CREATE TABLE migration (id TEXT PRIMARY KEY, time_completed INTEGER NOT NULL); CREATE TABLE store_meta (n INTEGER); INSERT INTO store_meta VALUES (1);"))
    const origin = resolveDataPath(f.R, f.root).file
    const group = carry(f.root, f.R, f.G)
    f.dirs.set("m1", f.G)
    await host.writeMission("m1", f.deps, (db) => db.run("INSERT INTO store_meta VALUES (2)"))
    await host.settled()
    expect(host.files()).toEqual([group])
    expect(host.pending(origin)).toBe(0)
    expect(walSize(origin)).toBe(0)
    expect(rows(origin)).toEqual([1])
    host.closeAll()
  })

  test("a write queued on the origin before the move still lands there; the next call after the move goes to the group", async () => {
    const f = fixture()
    f.dirs.set("m1", f.R)
    const host = new DataStoreHost()
    host.openMission("m1", f.deps, { create: true })
    await host.writeMission("m1", f.deps, (db) => db.exec("CREATE TABLE migration (id TEXT PRIMARY KEY, time_completed INTEGER NOT NULL); CREATE TABLE store_meta (n INTEGER)"))
    const origin = resolveDataPath(f.R, f.root).file
    const group = carry(f.root, f.R, f.G)
    const early = host.writeMission("m1", f.deps, (db) => db.run("INSERT INTO store_meta VALUES (1)"))
    f.dirs.set("m1", f.G)
    const late = host.writeMission("m1", f.deps, (db) => db.run("INSERT INTO store_meta VALUES (2)"))
    await Promise.all([early, late])
    await host.settled()
    expect(rows(origin)).toEqual([1])
    expect(rows(group)).toEqual([2])
    host.closeAll()
  })

  test("dropMission detaches one mission; the handle closes only when no mission is left", async () => {
    const f = fixture()
    f.dirs.set("m1", f.R)
    f.dirs.set("m2", f.R)
    const host = new DataStoreHost()
    host.openMission("m1", f.deps, { create: true })
    host.openMission("m2", f.deps, { create: false })
    const origin = resolveDataPath(f.R, f.root).file
    await host.dropMission("m1")
    expect(host.files()).toEqual([origin])
    expect(host.missionsOf(origin)).toEqual(["m2"])
    expect(host.fileOf("m1")).toBe(undefined)
    await host.dropMission("m2")
    expect(host.files()).toEqual([])
    host.closeAll()
  })

  test("the group file goes through the normal open checks: a foreign file there is DATA_FILE_FOREIGN, the origin untouched", async () => {
    const f = fixture()
    f.dirs.set("m1", f.R)
    const host = new DataStoreHost()
    host.openMission("m1", f.deps, { create: true })
    await host.writeMission("m1", f.deps, (db) => db.exec("CREATE TABLE migration (id TEXT PRIMARY KEY, time_completed INTEGER NOT NULL); CREATE TABLE store_meta (n INTEGER); INSERT INTO store_meta VALUES (1);"))
    const origin = resolveDataPath(f.R, f.root).file
    const dst = resolveDataPath(f.G, f.root)
    ensureDataDir(dst)
    const other = openSqlite(dst.file)
    other.exec("PRAGMA application_id = 7; CREATE TABLE person_data (x TEXT);")
    other.close()
    const originSha = sha(origin)
    f.dirs.set("m1", f.G)
    expect(await codeOfAsync(() => host.writeMission("m1", f.deps, (db) => db.run("INSERT INTO store_meta VALUES (2)")))).toBe("DATA_FILE_FOREIGN")
    expect(sha(origin)).toBe(originSha)
    host.closeAll()
  })

  test("DATA_BUSY: a group file held by another program is DATA_BUSY on open, never DATA_FILE_FOREIGN", async () => {
    const f = fixture()
    f.dirs.set("m1", f.R)
    const seed = new DataStoreHost()
    seed.openMission("m1", f.deps, { create: true })
    await seed.writeMission("m1", f.deps, (db) => db.exec("CREATE TABLE migration (id TEXT PRIMARY KEY, time_completed INTEGER NOT NULL); CREATE TABLE store_meta (n INTEGER); INSERT INTO store_meta VALUES (1);"))
    seed.closeAll()
    const group = carry(f.root, f.R, f.G)
    // The person's own SQLite app holds the group file in exclusive locking mode.
    const app = openSqlite(group)
    app.exec("PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; BEGIN EXCLUSIVE; INSERT INTO store_meta VALUES (9); COMMIT;")
    f.dirs.set("m1", f.G)
    const host = new DataStoreHost({ busyTimeoutMs: 100 })
    expect(await codeOfAsync(() => host.openMission("m1", f.deps, { create: false }))).toBe("DATA_BUSY")
    expect(host.files()).toEqual([])
    app.close()
    const r = host.openMission("m1", f.deps, { create: false })
    expect("missing" in r).toBe(false)
    expect(host.readMission("m1", f.deps, (db) => db.all<{ n: number }>("SELECT n FROM store_meta ORDER BY rowid")).map((x) => x.n)).toEqual([1, 9])
    host.closeAll()
  })
})

describe("G-P2 idle checkpoint retry and idle close", () => {
  test("a checkpoint blocked by a reader is retried when the queue is idle, without another write", async () => {
    const f = fixture()
    f.dirs.set("m1", f.R)
    const host = new DataStoreHost({ busyTimeoutMs: 50, checkpointRetryMs: 40 })
    host.openMission("m1", f.deps, { create: true })
    await host.writeMission("m1", f.deps, (db) => db.exec("CREATE TABLE migration (id TEXT PRIMARY KEY, time_completed INTEGER NOT NULL); CREATE TABLE store_meta (n INTEGER); INSERT INTO store_meta VALUES (1);"))
    const file = resolveDataPath(f.R, f.root).file
    const reader = openSqlite(file)
    reader.exec("BEGIN")
    reader.get("SELECT count(*) FROM store_meta")
    const r = await host.writeMission("m1", f.deps, (db) => db.run("INSERT INTO store_meta VALUES (2)"))
    expect(r.checkpointed).toBe(false)
    expect(host.checkpointDue(file)).toBe(true)
    await sleep(120)
    // The reader still holds its snapshot: the retry did not block and did not clear the flag.
    expect(host.checkpointDue(file)).toBe(true)
    expect(walSize(file)).toBeGreaterThan(0)
    reader.exec("COMMIT")
    reader.close()
    await sleep(150)
    expect(host.checkpointDue(file)).toBe(false)
    expect(walSize(file)).toBe(0)
    expect(rows(file)).toEqual([1, 2])
    host.closeAll()
  })

  test("a retry attempt never waits busy_timeout behind the reader", async () => {
    const f = fixture()
    f.dirs.set("m1", f.R)
    const host = new DataStoreHost({ busyTimeoutMs: 400, checkpointRetryMs: 10_000 })
    host.openMission("m1", f.deps, { create: true })
    await host.writeMission("m1", f.deps, (db) => db.exec("CREATE TABLE migration (id TEXT PRIMARY KEY, time_completed INTEGER NOT NULL); CREATE TABLE store_meta (n INTEGER); INSERT INTO store_meta VALUES (1);"))
    const file = resolveDataPath(f.R, f.root).file
    const reader = openSqlite(file)
    reader.exec("BEGIN")
    reader.get("SELECT count(*) FROM store_meta")
    const r = await host.writeMission("m1", f.deps, (db) => db.run("INSERT INTO store_meta VALUES (2)"))
    expect(r.checkpointed).toBe(false)
    const t0 = Date.now()
    expect(host.retryCheckpoint(file)).toBe(false)
    expect(Date.now() - t0).toBeLessThan(200)
    reader.exec("COMMIT")
    reader.close()
    expect(host.retryCheckpoint(file)).toBe(true)
    expect(host.checkpointDue(file)).toBe(false)
    host.closeAll()
  })

  test("an idle handle is checkpointed and closed after the idle time; the next call reopens it", async () => {
    expect(DATA_HANDLE_IDLE_MS).toBe(60_000)
    const f = fixture()
    f.dirs.set("m1", f.R)
    const host = new DataStoreHost({ idleMs: 60 })
    host.openMission("m1", f.deps, { create: true })
    await host.writeMission("m1", f.deps, (db) => db.exec("CREATE TABLE migration (id TEXT PRIMARY KEY, time_completed INTEGER NOT NULL); CREATE TABLE store_meta (n INTEGER); INSERT INTO store_meta VALUES (1);"))
    expect(host.handleCount).toBe(1)
    await sleep(200)
    expect(host.handleCount).toBe(0)
    const file = resolveDataPath(f.R, f.root).file
    expect(walSize(file)).toBe(0)
    host.openMission("m1", f.deps, { create: false })
    await host.writeMission("m1", f.deps, (db) => db.run("INSERT INTO store_meta VALUES (2)"))
    expect(rows(file)).toEqual([1, 2])
    host.closeAll()
  })
})
