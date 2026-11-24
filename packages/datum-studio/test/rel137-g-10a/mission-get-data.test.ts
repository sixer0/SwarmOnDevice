/**
 * Swarm 1.3.7 group G row G-10a: `studio_mission_get` carries the project database summary (spec G section 7 line 305;
 * register rev 2 section 5 #43 and section 6 "`studio_mission_get` field"; security R-G12; decision C89).
 *
 * Verification (blueprint rev 3b): R-G12 negative (a slow file returns `data: {unavailable: true}` within the budget
 * and the get is not refused); no data field without a database; get never refuses. The shape is the one the
 * consumers already parse: DT `missionDataSummary` (G-10b) and APP `missionDataLine` (G-10c): exactly the six counts
 * `sources, entities, rows, concepts, openConflicts, unmappedColumns`, or `{unavailable: true}`, or no key.
 *
 * No server, no port: the store is opened in the OS temp folder and the tool is called through missionTools(). The data
 * file is built by G-1a's openDataFile and G-1b's system migration; the summary is read through G-P2's readMission.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { missionTools } from "../../src/mcp-host/mission/mission-tools.ts"
import { MC_SUMMARY_BUDGET_MS } from "../../src/data-store/constants.ts"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { ensureDataDir, resolveDataPath, type MissionPathDeps } from "../../src/data-store/data-path.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import { migrationSha256 } from "../../src/data-store/schema-contract.ts"

const BASE = realpathSync(mkdtempSync(path.join(tmpdir(), "g10a-")))
let tick = 1_800_000_000_000
const store = new SqliteStudioStore()
await store.open(path.join(BASE, "store"), { release: "1.3.7", log: () => {}, agentClock: () => ++tick })
const hosts: DataStoreHost[] = []
afterAll(async () => {
  for (const h of hosts) h.closeAll()
  await store.close()
})
const M = store.missions

type S = Record<string, any>
const KEYS = ["sources", "entities", "rows", "concepts", "openConflicts", "unmappedColumns"]
const AT = "2026-11-24T10:00:00.000Z"
const SHA = "a".repeat(64)
const W = `'2026-11-24_seed', 'S1'`
const sha = (f: string) => createHash("sha256").update(readFileSync(f)).digest("hex")

/** A host whose readMission calls are counted (the cache must spare them). */
class CountingHost extends DataStoreHost {
  reads = 0
  override readMission<T>(mission: string, deps: MissionPathDeps, fn: (db: SqliteDb) => T, o?: { busyTimeoutMs?: number }): T {
    this.reads++
    return super.readMission(mission, deps, fn, o)
  }
}
function host(): CountingHost {
  const h = new CountingHost()
  hosts.push(h)
  return h
}

const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
let n = 0
/** A draft mission whose project folder is `<BASE>/p<n>` (created); returns its id and folder. */
async function mission(): Promise<{ id: string; dir: string }> {
  const dir = path.join(BASE, `p${++n}`)
  mkdirSync(dir, { recursive: true })
  const id = `2026-11-24_g10a-m${n}`
  await store.transaction(async (t) => M.create(t, { id, title: `Mission ${n}`, type: "feature-release", owner: "master-controller", project: { dir }, rows: [row("1")], decisions: [{ id: "U1", by: "user", date: "2026-11-24", text: "approve" }] } as never, { attested: true }))
  return { id, dir }
}

/** The seed's entity table (recorded as project migration P0001_vendor, G-FIX3). */
const ENT_VENDOR_UP = `CREATE TABLE "ent_vendor" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL, "source_ref" TEXT NOT NULL, "mission" TEXT NOT NULL, "mission_row" TEXT NOT NULL, "created_at" TEXT NOT NULL, "updated_at" TEXT NOT NULL, "status" TEXT NOT NULL DEFAULT 'active');`

/** The six counts the seed below produces. */
const SEEDED = { sources: 2, entities: 1, rows: 3, concepts: 2, openConflicts: 1, unmappedColumns: 2 }

/** Build the project database of `dir` (G-1a create + G-1b D0001) and seed it; checkpointed and closed. */
function seed(dir: string, extra?: (db: SqliteDb) => void): string {
  const p = resolveDataPath(dir, dir)
  const r = openDataFile(p, { create: true })
  if ("missing" in r) throw new Error("expected a data file")
  const db = r.db
  try {
    applySystemMigrations(db, { release: "1.3.7-test", now: () => 1_764_000_000_000 })
    const desc = "'Deskripsi tabel uji untuk ringkasan data.'"
    db.exec(`
      INSERT INTO "meta_source" ("id","path","sha256","register_line","status","mission","mission_row","created_at","updated_at") VALUES
        ('S-1','a.csv','${SHA}',1,'active',${W},'${AT}','${AT}'),
        ('S-2','b.csv','${SHA}',2,'active',${W},'${AT}','${AT}'),
        ('S-3','c.csv','${SHA}',3,'obsolete',${W},'${AT}','${AT}');
      INSERT INTO "meta_dataset" ("name","source","table_name","format","path","status","mission","mission_row","created_at","updated_at") VALUES
        ('d1','S-1','src_d1','csv','a.csv','active',${W},'${AT}','${AT}'),
        ('d2','S-3','src_d2','csv','c.csv','obsolete',${W},'${AT}','${AT}');
      INSERT INTO "meta_column" ("dataset","column_name","source_label","position","mission","mission_row","created_at") VALUES
        ('d1','name','Name',1,${W},'${AT}'),('d1','country','Country',2,${W},'${AT}'),('d1','note','Note',3,${W},'${AT}'),
        ('d2','x','X',1,${W},'${AT}');
      INSERT INTO "meta_concept" ("id","entity","attribute","term","type","description","status","mission","mission_row","created_at","updated_at") VALUES
        ('vendor.name','vendor','name','nama vendor','text','Nama resmi vendor sesuai dokumen sumber.','active',${W},'${AT}','${AT}'),
        ('vendor.country','vendor','country','negara','text','Negara asal vendor sesuai dokumen sumber.','active',${W},'${AT}','${AT}'),
        ('vendor.old','vendor','old','lama','text','Konsep lama yang sudah tidak dipakai lagi.','obsolete',${W},'${AT}','${AT}');
      INSERT INTO "meta_mapping" ("dataset","column_name","concept_id","status","mission","mission_row","created_at","updated_at") VALUES
        ('d1','name','vendor.name','active',${W},'${AT}','${AT}'),
        ('d1','note','vendor.old','obsolete',${W},'${AT}','${AT}');
      INSERT INTO "meta_table" ("name","kind","description","migration_id","status","mission","mission_row","created_at","updated_at") VALUES
        ('ent_vendor','entity',${desc},'P0001_vendor','active',${W},'${AT}','${AT}'),
        ('ent_site','entity',${desc},'P0001_vendor','obsolete',${W},'${AT}','${AT}'),
        ('v_vendor_count','view',${desc},'P0001_vendor','active',${W},'${AT}','${AT}');
      ${ENT_VENDOR_UP}
      INSERT INTO "ent_vendor" VALUES
        ('vendor:a','a','S-1',${W},'${AT}','${AT}','active'),('vendor:b','b','S-1',${W},'${AT}','${AT}','active'),
        ('vendor:c','c','S-1',${W},'${AT}','${AT}','active'),('vendor:d','d','S-1',${W},'${AT}','${AT}','obsolete');
      INSERT INTO "meta_upsert" ("id","entity","inserted","mission","mission_row","created_at") VALUES ('U-000001','vendor',3,${W},'${AT}');
      INSERT INTO "attr_value" ("id","entity","entity_id","concept_id","value_text","source_ref","mission","mission_row","created_at","updated_at","status") VALUES
        ('av1','vendor','vendor:a','vendor.country','CN','S-1',${W},'${AT}','${AT}','active'),
        ('av2','vendor','vendor:a','vendor.country','TW','S-2',${W},'${AT}','${AT}','candidate');
      INSERT INTO "meta_conflict" ("id","entity","entity_id","concept_id","accepted_value_id","candidate_value_id","upsert_id","status","kept_value_id","reason","mission","mission_row","created_at","updated_at") VALUES
        ('CF-000001','vendor','vendor:a','vendor.country','av1','av2','U-000001','open',NULL,NULL,${W},'${AT}','${AT}'),
        ('CF-000002','vendor','vendor:a','vendor.country','av1','av2','U-000001','resolved','av1','sumber resmi',${W},'${AT}','${AT}');
    `)
    // G-FIX3 (C120): a reopened file holds only objects Swarm made, so the hand-made ent_vendor is recorded as the
    // project migration P0001_vendor (journal row and meta_migration with its sha256), as studio_data_migrate does.
    const down = `DROP TABLE "ent_vendor";`
    db.run(`INSERT INTO migration (id, time_completed) VALUES ('P0001_vendor', 1764000000000)`)
    db.run(
      `INSERT INTO "meta_migration" ("id","seq","name","description","up_sql","down_sql","down_loss_sql","sha256","status","mission","mission_row","created_at","updated_at") VALUES ('P0001_vendor', 1, 'vendor', 'Migrasi uji untuk tabel entitas vendor.', ?, ?, NULL, ?, 'active', '2026-11-24_seed', 'S1', ?, ?)`,
      [ENT_VENDOR_UP, down, migrationSha256(ENT_VENDOR_UP, down, null), AT, AT],
    )
    extra?.(db)
    db.get("PRAGMA wal_checkpoint(TRUNCATE)")
  } finally {
    db.close()
  }
  return p.file
}

/** The get tool of a missionTools set with these options. */
function getTool(opts: Record<string, unknown>) {
  const t = missionTools(store as never, { log: () => {}, ...opts } as never).find((x) => x.name === "studio_mission_get")!
  return async (id: string, fileRoot: string): Promise<S> => {
    const r = await t.call({ mission: id }, { sessionId: "mcp-g10a", agentId: "swarm", fileRoot } as never)
    const text = (r.content as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n")
    return { ...(r.structuredContent as S), _isError: r.isError === true, _text: text }
  }
}

/** Mission Control's own session folder (desktop lifecycle.ts: `datum-studio-mission-control`), not the project folder. */
const MC_ROOT = path.join(BASE, "datum-studio-mission-control")
mkdirSync(MC_ROOT, { recursive: true })

describe("G-10a studio_mission_get data summary", () => {
  test("no data store wired: no data key, no data line", async () => {
    const { id, dir } = await mission()
    seed(dir)
    const r = await getTool({})(id, dir)
    expect(r.ok).toBe(true)
    expect("data" in r).toBe(false)
    expect(r._text).not.toContain("  data:")
  })

  test("no data field without a database; nothing is created in the project folder", async () => {
    const h = host()
    const { id, dir } = await mission()
    const r = await getTool({ dataStore: h })(id, MC_ROOT)
    expect(r.ok).toBe(true)
    expect("data" in r).toBe(false)
    expect(r._text).not.toContain("  data:")
    expect(existsSync(path.join(dir, "docs"))).toBe(false)
    // the data folder without the file: still no database
    ensureDataDir(resolveDataPath(dir, dir))
    const r2 = await getTool({ dataStore: h })(id, MC_ROOT)
    expect("data" in r2).toBe(false)
    expect(existsSync(path.join(dir, "docs", "00_register", "data", "project.sqlite"))).toBe(false)
  })

  test("a database gives exactly the six counts and one text line, read-only, for Mission Control's own session folder", async () => {
    const h = host()
    const { id, dir } = await mission()
    const file = seed(dir)
    const before = sha(file)
    const r = await getTool({ dataStore: h })(id, MC_ROOT)
    expect(r.ok).toBe(true)
    expect(r._isError).toBe(false)
    expect(Object.keys(r.data)).toEqual(KEYS)
    expect(r.data).toEqual(SEEDED)
    expect(r._text).toContain("  data: 2 sources, 1 entities, 3 rows, 2 concepts, 1 open conflicts, 2 unmapped columns")
    expect(sha(file)).toBe(before)
    // the agent's own session (fileRoot = the project folder) sees the same
    const r2 = await getTool({ dataStore: h })(id, dir)
    expect(r2.data).toEqual(SEEDED)
  })

  test("a migrated but empty database gives six zeros", async () => {
    const h = host()
    const { id, dir } = await mission()
    const p = resolveDataPath(dir, dir)
    const o = openDataFile(p, { create: true })
    if ("missing" in o) throw new Error("expected a data file")
    applySystemMigrations(o.db, { release: "1.3.7-test", now: () => 1_764_000_000_000 })
    o.db.close()
    const r = await getTool({ dataStore: h })(id, MC_ROOT)
    expect(r.data).toEqual({ sources: 0, entities: 0, rows: 0, concepts: 0, openConflicts: 0, unmappedColumns: 0 })
  })

  test("mtime cache: an unchanged file is not read again; a write is seen on the next get", async () => {
    const h = host()
    const { id, dir } = await mission()
    seed(dir)
    const get = getTool({ dataStore: h })
    expect((await get(id, MC_ROOT)).data).toEqual(SEEDED)
    expect(h.reads).toBe(1)
    expect((await get(id, MC_ROOT)).data).toEqual(SEEDED)
    expect(h.reads).toBe(1)
    await h.writeMission(id, { projectDirOf: () => dir, fileRoot: dir }, (db) => db.exec(`INSERT INTO "meta_source" ("id","path","sha256","register_line","status","mission","mission_row","created_at","updated_at") VALUES ('S-9','z.csv','${SHA}',9,'active',${W},'${AT}','${AT}')`))
    const r = await get(id, MC_ROOT)
    expect(h.reads).toBe(2)
    expect(r.data).toEqual({ ...SEEDED, sources: 3 })
  })

  test("R-G12 negative: a slow file gives data {unavailable: true} within the budget and the get is not refused", async () => {
    const h = host()
    const { id, dir } = await mission()
    seed(dir)
    // every clock read is one budget and a bit later: the summary overruns its budget whatever it reads first
    let t = 0
    const slow = getTool({ dataStore: h, now: () => (t += MC_SUMMARY_BUDGET_MS + 100) })
    const r = await slow(id, MC_ROOT)
    expect(r.ok).toBe(true)
    expect(r._isError).toBe(false)
    expect(r.mission.id).toBe(id)
    expect(r.data).toEqual({ unavailable: true })
    expect(r._text).toContain("  data: unavailable")
    const reads = h.reads
    // the same file state again: answered from the cache, no read of the slow file, well inside the budget
    const t0 = performance.now()
    const again = await slow(id, MC_ROOT)
    const wall = performance.now() - t0
    expect(again.data).toEqual({ unavailable: true })
    expect(h.reads).toBe(reads)
    expect(wall).toBeLessThan(MC_SUMMARY_BUDGET_MS)
  })

  test("C101: a file another program holds exclusively is unavailable within the budget, then served from the cache", async () => {
    const h = host()
    const { id, dir } = await mission()
    const file = seed(dir)
    // The person's own SQLite app holds the file in exclusive locking mode (as G-P2's held-file probe).
    const app = openSqlite(file)
    try {
      app.exec("PRAGMA locking_mode = EXCLUSIVE; PRAGMA journal_mode = WAL; BEGIN EXCLUSIVE; INSERT INTO \"meta_source\" (\"id\",\"path\",\"sha256\",\"register_line\",\"status\",\"mission\",\"mission_row\",\"created_at\",\"updated_at\") VALUES ('S-8','y.csv','" + SHA + "',8,'active'," + W + ",'" + AT + "','" + AT + "'); COMMIT;")
      const get = getTool({ dataStore: h })
      const t0 = performance.now()
      const r = await get(id, MC_ROOT)
      const wall = performance.now() - t0
      expect(r.ok).toBe(true)
      expect(r._isError).toBe(false)
      expect(r.data).toEqual({ unavailable: true })
      expect(wall).toBeLessThan(MC_SUMMARY_BUDGET_MS + 100)
      expect(h.reads).toBe(1)
      // same file state (file + WAL size and mtime): the cache answers, no second wait on the lock
      const t1 = performance.now()
      const again = await get(id, MC_ROOT)
      expect(again.data).toEqual({ unavailable: true })
      expect(h.reads).toBe(1)
      expect(performance.now() - t1).toBeLessThan(100)
    } finally {
      app.close()
    }
    // released: the next state change is read again (the app's close checkpoints and changes the file)
    const after = await getTool({ dataStore: h })(id, MC_ROOT)
    expect(after.data).toEqual({ ...SEEDED, sources: 3 })
  })

  test("get never refuses: a foreign file at the fixed path is unavailable and left as it is", async () => {
    const h = host()
    const { id, dir } = await mission()
    const p = resolveDataPath(dir, dir)
    ensureDataDir(p)
    writeFileSync(p.file, "not a database, written by the person".repeat(10))
    const before = sha(p.file)
    const r = await getTool({ dataStore: h })(id, MC_ROOT)
    expect(r.ok).toBe(true)
    expect(r._isError).toBe(false)
    expect(r.data).toEqual({ unavailable: true })
    expect(sha(p.file)).toBe(before)
    expect(existsSync(`${p.file}-wal`)).toBe(false)
  })

  test("get never refuses: a link at the fixed path is unavailable and not followed", async () => {
    const h = host()
    const { id, dir } = await mission()
    const other = await mission()
    const target = seed(other.dir)
    const p = resolveDataPath(dir, dir)
    ensureDataDir(p)
    symlinkSync(target, p.file)
    const r = await getTool({ dataStore: h })(id, MC_ROOT)
    expect(r.ok).toBe(true)
    expect(r.data).toEqual({ unavailable: true })
  })

  test("get never refuses: a crafted entity name in meta_table is not counted as a table name", async () => {
    const h = host()
    const { id, dir } = await mission()
    seed(dir, (db) => db.exec(`INSERT INTO "meta_table" ("name","kind","description","migration_id","status","mission","mission_row","created_at","updated_at") VALUES ('ent_x" WHERE 0 UNION SELECT 1 --','entity','Deskripsi tabel uji untuk ringkasan data.','P0002_x','active',${W},'${AT}','${AT}')`))
    const r = await getTool({ dataStore: h })(id, MC_ROOT)
    expect(r.ok).toBe(true)
    // the crafted row is an active entity in the catalogue, but has no table: it adds no rows
    expect(r.data).toEqual({ ...SEEDED, entities: 2 })
  })
})
