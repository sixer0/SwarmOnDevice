/**
 * Swarm 1.3.3 row 81 (ST-11): reversal in the store migration runner.
 * `revertMigration` steps back exactly one migration, `revertMigrations` repeats it down to a named id. Both are
 * operator functions: no tool, no store method and no `open` path calls them.
 * Temp folders: ROW81_133_TEST_DIR, else the OS temp folder. Nothing outside it is written; the live store is never opened.
 */
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "./driver-types.ts"
import { isStoreError, type StoreErrorCode } from "./errors.ts"
import { applyMigrations, latestSchemaId, MIGRATION_REVERSALS_KEY, MIGRATIONS, RESERVED_MIGRATIONS, revertMigration, revertMigrations, type Migration } from "./migrations/index.ts"
import { MIGRATION_0012_ID, MIGRATION_0012_SQL } from "./migrations/0012_datum_mission_integrity.ts"
import { MIGRATION_0012_DOWN_LOSS_SQL, MIGRATION_0012_DOWN_SQL } from "./migrations/0012_datum_mission_integrity.down.ts"
import { SqliteStudioStore } from "./studio-store.ts"
import { MIGRATION_0008_ID } from "./migrations/0008_datum_decision_provenance.ts"
import { MIGRATION_0009_ID } from "./migrations/0009_datum_mission_row_contract.ts"
import { MIGRATION_0009_DOWN_LOSS_SQL, MIGRATION_0009_DOWN_SQL } from "./migrations/0009_datum_mission_row_contract.down.ts"
import { pinBuiltinMissionTypes } from "./mission/index.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("./test-harness.node.ts")) as unknown as typeof import("./test-harness.node.ts")
const { describe, test, expect } = T

const BASE = process.env.ROW81_133_TEST_DIR ?? join(tmpdir(), "row81-133-migration-reversal-test")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(join(BASE, `${isBun ? "bun" : "node"}-`))
let tick = 1_800_000_000_000
const clock = () => ++tick
const UP_TO_8 = MIGRATIONS.filter((m) => m.seq <= 8)
const UP_TO_9 = MIGRATIONS.filter((m) => m.seq <= 9)

function open(name: string): SqliteDb {
  const dir = join(RUN, name)
  mkdirSync(dir, { recursive: true })
  const db = openSqlite(join(dir, "datum-studio.sqlite"))
  db.exec("PRAGMA foreign_keys = ON")
  return db
}

/** A store as 1.3.2 leaves it: migrations 0001-0008 (byte-identical in 1.3.2), two missions with two rows each. */
function store132(name: string): SqliteDb {
  const db = open(name)
  applyMigrations(db, { release: "1.3.2", now: clock }, UP_TO_8)
  pinBuiltinMissionTypes(db, clock(), () => {})
  for (const id of ["2026-11-16_open", "2026-11-16_other"]) {
    db.run("INSERT INTO mission (id, title, type_id, type_version, owner, project_dir, time_created, time_updated) VALUES (?, 't', 'feature-release', 1, 'master-controller', '/p', 1, 1)", [id])
    for (const r of ["1", "2"]) {
      db.run(
        "INSERT INTO mission_row (mission_id, row_id, phase_id, kind, title, agent, model_tier, size, output, verification, note, ord, time_created, time_updated) VALUES (?, ?, 'implementation', 'implementation', ?, 'coder-execution', 'thinker', 'S', 'o', 'v', 'old note', ?, 1, 1)",
        [id, r, `Row ${r} title`, Number(r)],
      )
    }
  }
  return db
}

/** Every schema object with its SQL text, in name order: equal dumps mean equal schemas. */
function schema(db: SqliteDb): string {
  return db
    .all<{ type: string; name: string; tbl_name: string; sql: string | null }>("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY type, name")
    .map((r) => `${r.type}|${r.name}|${r.tbl_name}|${r.sql ?? ""}`)
    .join("\n")
}
const journal = (db: SqliteDb) => db.all<{ id: string }>("SELECT id FROM migration ORDER BY id").map((r) => r.id)
const meta = (db: SqliteDb) => Object.fromEntries(db.all<{ key: string; value: string }>("SELECT key, value FROM store_meta ORDER BY key").map((r) => [r.key, r.value]))
const reversals = (db: SqliteDb) => JSON.parse(meta(db)[MIGRATION_REVERSALS_KEY] ?? "[]") as Array<Record<string, unknown>>
/** The columns of mission_row that exist before 0009, as one string per row. */
const OLD_COLS = "mission_id, row_id, phase_id, kind, title, agent, model_tier, size, status, output, verification, note, resources, ord, time_created, time_updated"
const oldRows = (db: SqliteDb) => db.all<Record<string, unknown>>(`SELECT ${OLD_COLS} FROM mission_row ORDER BY mission_id, row_id`).map((r) => JSON.stringify(r))
const healthy = (db: SqliteDb) => [db.all("PRAGMA foreign_key_check").length, db.all<{ integrity_check: string }>("PRAGMA integrity_check").map((x) => x.integrity_check).join()]

function refused(fn: () => unknown, code: StoreErrorCode): { message: string; details: Record<string, unknown> } {
  try {
    fn()
  } catch (e) {
    if (!isStoreError(e, code)) throw new Error(`expected ${code}, got ${e instanceof Error ? e.message : String(e)}`)
    return { message: e.message, details: e.details ?? {} }
  }
  throw new Error(`expected ${code}, nothing thrown`)
}

describe("row 81: migration reversal", () => {
  test("which migrations declare a reverse step: 0009 only; 0001-0008 none", () => {
    expect(MIGRATIONS.filter((m) => m.down !== undefined).map((m) => m.seq)).toEqual([9, 10, 11, 12]) // 1.3.3 row 82: + 0010, 1.3.3 row 144: + 0011, 1.3.7 row 33: + 0012 (pin named in the row 33 profile)
    expect(MIGRATIONS.find((m) => m.seq === 9)!.down).toBe(MIGRATION_0009_DOWN_SQL)
    expect(MIGRATIONS.find((m) => m.seq === 9)!.downLossSql).toBe(MIGRATION_0009_DOWN_LOSS_SQL)
    expect(MIGRATIONS.filter((m) => m.seq <= 8).every((m) => m.down === undefined && m.downLossSql === undefined)).toBe(true)
  })

  test("a 1.3.2-shaped store migrates forward as before: same journal shape, no reversal record", () => {
    const db = store132("forward-compat")
    try {
      const before = oldRows(db)
      expect(journal(db)).toEqual(UP_TO_8.map((m) => m.id))
      expect(meta(db).schema_version).toBe(MIGRATION_0008_ID)
      expect(meta(db).created_by_release).toBe("1.3.2")
      expect(applyMigrations(db, { release: "1.3.3", now: clock })).toEqual(MIGRATIONS.filter((m) => m.seq > 8).map((m) => m.id))
      expect(applyMigrations(db, { release: "1.3.3", now: clock })).toEqual([])
      expect(journal(db)).toEqual(MIGRATIONS.map((m) => m.id))
      expect(db.all<{ name: string; type: string; notnull: number; pk: number }>("PRAGMA table_info(migration)").map((c) => `${c.name}:${c.type}:${c.notnull}:${c.pk}`)).toEqual(["id:TEXT:0:1", "time_completed:INTEGER:1:0"])
      // the forward path writes no key beyond the three it always wrote
      expect(Object.keys(meta(db))).toEqual(["created_by_release", "schema_version", "store_id"])
      expect(meta(db).schema_version).toBe(MIGRATIONS.at(-1)!.id)
      expect(meta(db).created_by_release).toBe("1.3.2")
      expect(oldRows(db)).toEqual(before)
      expect(healthy(db)).toEqual([0, "ok"])
    } finally {
      db.close()
    }
  })

  test("forward, reverse, forward: the schema returns each time and the row data outside the dropped columns is kept", () => {
    const db = store132("round-trip")
    try {
      const schema8 = schema(db)
      const rows8 = oldRows(db)
      const storeId = meta(db).store_id
      expect(applyMigrations(db, { release: "1.3.3", now: clock }, UP_TO_9)).toEqual([MIGRATION_0009_ID])
      const schema9 = schema(db)
      expect(schema9).not.toBe(schema8)

      const out = revertMigration(db, { release: "1.3.3", now: clock, id: MIGRATION_0009_ID }, UP_TO_9)
      expect([out.id, out.seq, out.schemaVersion, out.dataLossRows]).toEqual([MIGRATION_0009_ID, 9, MIGRATION_0008_ID, 0])
      expect(schema(db)).toBe(schema8)
      expect(oldRows(db)).toEqual(rows8)
      expect(journal(db)).toEqual(UP_TO_8.map((m) => m.id))
      expect(meta(db).schema_version).toBe(MIGRATION_0008_ID)
      expect(meta(db).store_id).toBe(storeId)
      expect(reversals(db)).toEqual([{ id: MIGRATION_0009_ID, seq: 9, timeReverted: out.timeReverted, release: "1.3.3", dataLossRows: 0 }])
      expect(healthy(db)).toEqual([0, "ok"])
      // foreign keys were on before and are on after
      expect(db.get<{ foreign_keys: number }>("PRAGMA foreign_keys")!.foreign_keys).toBe(1)

      expect(applyMigrations(db, { release: "1.3.3", now: clock }, UP_TO_9)).toEqual([MIGRATION_0009_ID])
      expect(schema(db)).toBe(schema9)
      expect(oldRows(db)).toEqual(rows8)
      expect(journal(db)).toEqual(UP_TO_9.map((m) => m.id))
      expect(meta(db).schema_version).toBe(MIGRATION_0009_ID)
      expect(db.all<{ d: string; k: string | null; a: string | null }>("SELECT deliverables AS d, knowledge AS k, awaiting_human_check AS a FROM mission_row").map((r) => `${r.d}:${r.k ?? "-"}:${r.a ?? "-"}`)).toEqual(["[]:-:-", "[]:-:-", "[]:-:-", "[]:-:-"])
      // the record of the reversal stays after the migration is applied again
      expect(reversals(db).length).toBe(1)
      expect(healthy(db)).toEqual([0, "ok"])
    } finally {
      db.close()
    }
  })

  test("0009 reverse step discards the three columns: refused while a row carries data, unless the operator accepts the loss", () => {
    const db = store132("data-loss")
    try {
      applyMigrations(db, { release: "1.3.3", now: clock }, UP_TO_9)
      db.run(`UPDATE mission_row SET deliverables = '[{"path":"deliverables/x/a.pdf"}]' WHERE mission_id = '2026-11-16_open' AND row_id = '1'`)
      db.run(`UPDATE mission_row SET knowledge = '{"domains":[]}' WHERE mission_id = '2026-11-16_open' AND row_id = '2'`)
      db.run(`UPDATE mission_row SET awaiting_human_check = '{"checks":["labels_verified"]}', note = 'kept note' WHERE mission_id = '2026-11-16_other' AND row_id = '1'`)
      const schema9 = schema(db)
      const rows9 = oldRows(db)

      const r = refused(() => revertMigration(db, { release: "1.3.3", now: clock, id: MIGRATION_0009_ID }, UP_TO_9), "STORE_MIGRATION_IRREVERSIBLE")
      expect([r.details.id, r.details.reason, r.details.rows]).toEqual([MIGRATION_0009_ID, "data-loss", 3])
      expect(r.message).toContain(MIGRATION_0009_ID)
      expect(schema(db)).toBe(schema9)
      expect(journal(db)).toEqual(UP_TO_9.map((m) => m.id))
      expect(reversals(db)).toEqual([])

      const out = revertMigration(db, { release: "1.3.3", now: clock, id: MIGRATION_0009_ID, acceptDataLoss: true }, UP_TO_9)
      expect(out.dataLossRows).toBe(3)
      expect(reversals(db).map((x) => x.dataLossRows)).toEqual([3])
      // every other column of every row survives, including a note written after 0009
      expect(oldRows(db)).toEqual(rows9)
      expect(db.all<{ name: string }>("PRAGMA table_info(mission_row)").map((c) => c.name).filter((n) => ["deliverables", "knowledge", "awaiting_human_check"].includes(n))).toEqual([])
      // applied again, the columns come back empty: the discarded values are not restored
      applyMigrations(db, { release: "1.3.3", now: clock }, UP_TO_9)
      expect(Number(db.get<{ n: number }>(MIGRATION_0009_DOWN_LOSS_SQL)!.n)).toBe(0)
      expect(healthy(db)).toEqual([0, "ok"])
    } finally {
      db.close()
    }
  })

  test("a migration without a reverse step is refused by name and nothing changes", () => {
    const db = store132("irreversible")
    try {
      const before = [schema(db), journal(db).join(), JSON.stringify(meta(db))]
      const r = refused(() => revertMigration(db, { release: "1.3.3", now: clock, id: MIGRATION_0008_ID }), "STORE_MIGRATION_IRREVERSIBLE")
      expect([r.details.id, r.details.seq, r.details.reason]).toEqual([MIGRATION_0008_ID, 8, "no-reverse-step"])
      expect(r.message).toContain(MIGRATION_0008_ID)
      expect([schema(db), journal(db).join(), JSON.stringify(meta(db))]).toEqual(before)

      // revertMigrations stops at the same place: 0009 is reverted, 0008 is refused, the store rests at 0008
      applyMigrations(db, { release: "1.3.3", now: clock }, UP_TO_9)
      const r2 = refused(() => revertMigrations(db, { release: "1.3.3", now: clock }, MIGRATIONS[0]!.id, UP_TO_9), "STORE_MIGRATION_IRREVERSIBLE")
      expect(r2.details.id).toBe(MIGRATION_0008_ID)
      expect(journal(db)).toEqual(UP_TO_8.map((m) => m.id))
      expect(meta(db).schema_version).toBe(MIGRATION_0008_ID)
      expect(reversals(db).map((x) => x.id)).toEqual([MIGRATION_0009_ID])
    } finally {
      db.close()
    }
  })

  test("the migration named must be the newest applied one; an empty store has nothing to revert", () => {
    const db = store132("not-latest")
    try {
      applyMigrations(db, { release: "1.3.3", now: clock }, UP_TO_9)
      const r = refused(() => revertMigration(db, { release: "1.3.3", now: clock, id: MIGRATION_0008_ID }, UP_TO_9), "STORE_MIGRATION_IRREVERSIBLE")
      expect([r.details.id, r.details.reason, r.details.latest]).toEqual([MIGRATION_0008_ID, "not-latest", MIGRATION_0009_ID])
      expect(journal(db)).toEqual(UP_TO_9.map((m) => m.id))
    } finally {
      db.close()
    }
    const empty = open("empty")
    try {
      const r = refused(() => revertMigration(empty, { release: "1.3.3", now: clock, id: MIGRATION_0009_ID }), "STORE_MIGRATION_IRREVERSIBLE")
      expect(r.details.reason).toBe("nothing-applied")
      // a refusal on an empty file creates nothing
      expect(empty.all("SELECT name FROM sqlite_master")).toEqual([])
    } finally {
      empty.close()
    }
  })

  test("a store newer than the code is refused in both directions (STORE_SCHEMA_NEWER unchanged)", () => {
    const db = store132("newer")
    try {
      applyMigrations(db, { release: "1.3.3", now: clock }, UP_TO_9)
      db.run("INSERT INTO migration (id, time_completed) VALUES ('20991231000000_from_the_future', 1)")
      const before = [schema(db), journal(db).join(), JSON.stringify(meta(db))]
      const down = refused(() => revertMigration(db, { release: "1.3.3", now: clock, id: MIGRATION_0009_ID, acceptDataLoss: true }, UP_TO_9), "STORE_SCHEMA_NEWER")
      expect(down.details.unknown).toEqual(["20991231000000_from_the_future"])
      const up = refused(() => applyMigrations(db, { release: "1.3.3", now: clock }), "STORE_SCHEMA_NEWER")
      expect(up.details.unknown).toEqual(["20991231000000_from_the_future"])
      expect([schema(db), journal(db).join(), JSON.stringify(meta(db))]).toEqual(before)
    } finally {
      db.close()
    }
  })

  test("an older release opens the store again once 0009 is reverted (its runner knows only 0001-0008)", () => {
    const db = store132("downgrade")
    try {
      applyMigrations(db, { release: "1.3.3", now: clock }, UP_TO_9)
      const known132 = new Set(UP_TO_8.map((m) => m.id))
      expect(journal(db).filter((id) => !known132.has(id))).toEqual([MIGRATION_0009_ID])
      revertMigration(db, { release: "1.3.3", now: clock, id: MIGRATION_0009_ID }, UP_TO_9)
      // what 1.3.2 checks at open: no journal id it does not know; and it applies nothing
      expect(journal(db).filter((id) => !known132.has(id))).toEqual([])
      expect(applyMigrations(db, { release: "1.3.2", now: clock }, UP_TO_8)).toEqual([])
    } finally {
      db.close()
    }
  })

  // Synthetic migrations after 0001-0009: they prove the runner, not a shipped migration.
  const SYN_A: Migration = { seq: 101, id: "20990101000000_syn_a", sql: "CREATE TABLE syn_a (id TEXT PRIMARY KEY, v TEXT);", down: "DROP TABLE syn_a;" }
  const SYN_B: Migration = { seq: 102, id: "20990102000000_syn_b", sql: "CREATE TABLE syn_b (id TEXT PRIMARY KEY, a TEXT REFERENCES syn_a(id));", down: "DROP TABLE syn_b;" }

  test("revertMigrations walks back to the named id, one transaction and one record per step", () => {
    const db = store132("walk")
    try {
      const list = [...UP_TO_9, SYN_A, SYN_B]
      applyMigrations(db, { release: "1.3.3", now: clock }, UP_TO_9)
      const schema9 = schema(db)
      // first-time apply of the synthetic ids only: a second applyMigrations would refuse them as unknown, by design
      expect(applyMigrations(db, { release: "1.3.3", now: clock }, list)).toEqual([SYN_A.id, SYN_B.id])
      expect(revertMigrations(db, { release: "1.3.3", now: clock }, MIGRATION_0009_ID, list).map((r) => r.id)).toEqual([SYN_B.id, SYN_A.id])
      expect(schema(db)).toBe(schema9)
      expect(journal(db)).toEqual(UP_TO_9.map((m) => m.id))
      expect(meta(db).schema_version).toBe(MIGRATION_0009_ID)
      expect(reversals(db).map((x) => x.id)).toEqual([SYN_B.id, SYN_A.id])
      // already at the target: nothing to do, nothing recorded
      expect(revertMigrations(db, { release: "1.3.3", now: clock }, MIGRATION_0009_ID, list)).toEqual([])
      expect(reversals(db).length).toBe(2)
      // a target that is not applied is refused before anything is reverted
      const r = refused(() => revertMigrations(db, { release: "1.3.3", now: clock }, SYN_A.id, list), "STORE_MIGRATION_IRREVERSIBLE")
      expect([r.details.id, r.details.reason]).toEqual([SYN_A.id, "target-not-applied"])
      expect(journal(db)).toEqual(UP_TO_9.map((m) => m.id))
    } finally {
      db.close()
    }
  })

  test("a reverse step that fails is rolled back whole: schema, journal and record unchanged", () => {
    const db = store132("failing-down")
    try {
      const bad: Migration = { ...SYN_A, down: "DROP TABLE syn_a; DROP TABLE no_such_table;" }
      const list = [...UP_TO_8, bad]
      applyMigrations(db, { release: "1.3.3", now: clock }, list)
      db.run("INSERT INTO syn_a (id, v) VALUES ('1', 'kept')")
      const before = [schema(db), journal(db).join(), JSON.stringify(meta(db))]
      const r = refused(() => revertMigration(db, { release: "1.3.3", now: clock, id: bad.id }, list), "STORE_MIGRATION_FAILED")
      expect([r.details.id, r.details.direction]).toEqual([bad.id, "down"])
      expect([schema(db), journal(db).join(), JSON.stringify(meta(db))]).toEqual(before)
      expect(db.get<{ v: string }>("SELECT v FROM syn_a")!.v).toBe("kept")
      // no transaction is left open
      db.exec("BEGIN IMMEDIATE")
      db.exec("ROLLBACK")
    } finally {
      db.close()
    }
  })

  test("foreignKeysOff applies to the reverse step too: broken foreign keys roll it back, the pragma is restored", () => {
    const db = store132("fk-off")
    try {
      // a rebuild-style reverse step: the parent table is recreated empty while a child row still points at it
      const a: Migration = {
        seq: 103,
        id: "20990103000000_syn_fk",
        sql: "CREATE TABLE syn_a (id TEXT PRIMARY KEY, v TEXT); CREATE TABLE syn_b (id TEXT PRIMARY KEY, a TEXT REFERENCES syn_a(id));",
        down: "DROP TABLE syn_a; CREATE TABLE syn_a (id TEXT PRIMARY KEY);",
        foreignKeysOff: true,
      }
      const list = [...UP_TO_8, a]
      applyMigrations(db, { release: "1.3.3", now: clock }, list)
      db.run("INSERT INTO syn_a (id, v) VALUES ('p', 'x')")
      db.run("INSERT INTO syn_b (id, a) VALUES ('c', 'p')")
      const r = refused(() => revertMigration(db, { release: "1.3.3", now: clock, id: a.id }, list), "STORE_MIGRATION_FAILED")
      expect([r.details.id, r.details.direction]).toEqual([a.id, "down"])
      expect(db.get<{ v: string }>("SELECT v FROM syn_a")!.v).toBe("x")
      expect(journal(db)).toEqual(list.map((m) => m.id))
      expect(db.get<{ foreign_keys: number }>("PRAGMA foreign_keys")!.foreign_keys).toBe(1)
      // without the dangling child the same step passes
      db.run("DELETE FROM syn_b")
      expect(revertMigration(db, { release: "1.3.3", now: clock, id: a.id }, list).id).toBe(a.id)
      expect(db.get<{ foreign_keys: number }>("PRAGMA foreign_keys")!.foreign_keys).toBe(1)
    } finally {
      db.close()
    }
  })

  test("reversal is an operator function: the store, the host and the tool scripts never call it", () => {
    const here = dirname(fileURLToPath(import.meta.url))
    const pkg = join(here, "..", "..")
    const files: string[] = []
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = join(dir, name)
        if (statSync(p).isDirectory()) {
          if (name !== "node_modules") walk(p)
        } else if (/\.(ts|tsx|mts|js|mjs)$/.test(name) && !/\.test\.ts$/.test(name)) files.push(p)
      }
    }
    walk(join(pkg, "src"))
    walk(join(pkg, "vendor", "scripts"))
    const users = files.filter((f) => /revertMigrations?\s*\(|import[^\n]*revertMigration|0009_datum_mission_row_contract\.down/.test(readFileSync(f, "utf8"))).map((f) => f.slice(pkg.length + 1))
    // 1.3.7 row G-PIN (G-4a pin_debt line): G-1b system-migrations.ts and G-4a migrate.ts call revertMigration (operator revert
    // of a project/system data-file migration, studio_data_migrate `revert`, C98); store and host files still never do.
    expect(users.sort()).toEqual(["src/data-store/migrate.ts", "src/data-store/system-migrations.ts", "src/store/migrations/index.ts"])
  })
})

/**
 * Swarm 1.3.7 row 33: migration 0012 (`20261123000000_datum_mission_integrity`), forward and reverse, on scratch stores
 * under RUN only. Sources: SB1 8.1, SB2 7, REC 1.2 (additions 1-5) and RC-22 (docs/2026-11-23_swarm_1_3_7_patch/masterplan).
 */
describe("row 33 (1.3.7): migration 0012 mission integrity", () => {
  const UP_TO_11 = MIGRATIONS.filter((m) => m.seq <= 11)
  const UP_TO_12 = MIGRATIONS.filter((m) => m.seq <= 12)
  const M_RUN = "2026-11-20_m-run"
  const M_DONE = "2026-11-20_m-done"
  const M_DRAFT = "2026-11-20_m-draft"
  const LEGACY = { path: "deliverables/2026-11-20_m-run/a.pdf", format: "PDF", sha256: "a".repeat(64), latest: true }
  const NEW_PREFIX = { path: "docs/2026-11-20_m-run/11_deliverables/a.docx", format: "DOCX", sha256: "b".repeat(64), latest: true }

  /** A store as 1.3.6 leaves it: migrations 0001-0011, a running, a done and a draft mission with decisions, requests and rows. */
  function store136(name: string): SqliteDb {
    const db = open(name)
    applyMigrations(db, { release: "1.3.6", now: clock }, UP_TO_11)
    pinBuiltinMissionTypes(db, clock(), () => {})
    const mission = (id: string, status: string) => {
      const approved = status !== "draft"
      db.run(
        "INSERT INTO mission (id, title, type_id, type_version, status, owner, project_dir, approval_decision_id, time_created, time_updated, time_approved, time_closed) VALUES (?, 't', 'feature-release', 1, 'draft', 'master-controller', '/p', NULL, 1, 1, NULL, NULL)",
        [id],
      )
      db.run("INSERT INTO mission_decision (mission_id, decision_id, by, date, text, time_created) VALUES (?, 'U1', 'user', '2026-11-20', 'approve', 2)", [id])
      db.run("INSERT INTO mission_decision (mission_id, decision_id, by, date, text, time_created) VALUES (?, 'C1', 'controller', '2026-11-20', 'plan note', 2)", [id])
      for (const r of ["1", "2"]) {
        db.run(
          "INSERT INTO mission_row (mission_id, row_id, phase_id, kind, title, agent, model_tier, size, output, verification, note, ord, time_created, time_updated) VALUES (?, ?, 'implementation', 'implementation', ?, 'coder-execution', 'thinker', 'S', 'o', 'v', 'old note', ?, 1, 1)",
          [id, r, `Row ${r} title`, Number(r)],
        )
      }
      db.run(
        `INSERT INTO mission_decision_request (mission_id, request_id, question, options, status, requested_by, answer_option, answered_by, answer_decision_id, answered_via, answered_attested, time_created, time_closed) VALUES (?, 'D-1', 'Approve?', '[{"id":"approve","label":"Approve"},{"id":"revise","label":"Revise"}]', 'answered', 'controller', 'approve', 'user', 'U1', 'mission-control', 1, 3, 4)`,
        [id],
      )
      db.run(`INSERT INTO mission_decision_request (mission_id, request_id, question, options, requested_by, time_created) VALUES (?, 'D-2', 'Channel?', '[{"id":"A","label":"A"},{"id":"B","label":"B"}]', 'controller', 5)`, [id])
      if (approved) db.run("UPDATE mission SET status = 'approved', approval_decision_id = 'U1', time_approved = 6 WHERE id = ?", [id])
      if (status === "running" || status === "done") db.run("UPDATE mission SET status = 'running' WHERE id = ?", [id])
      if (status === "done") {
        db.run("UPDATE mission_decision_request SET status = 'withdrawn', time_closed = 7 WHERE mission_id = ? AND request_id = 'D-2'", [id])
        db.run("UPDATE mission SET status = 'done', time_closed = 8 WHERE id = ?", [id])
      }
    }
    mission(M_RUN, "running")
    mission(M_DONE, "done")
    mission(M_DRAFT, "draft")
    db.run("UPDATE mission_row SET deliverables = ? WHERE mission_id = ? AND row_id = '1'", [JSON.stringify([LEGACY]), M_DONE])
    return db
  }

  /** Every table of the 1.3.6 schema with every row, in key order, by the 1.3.6 column list: equal dumps mean equal data.
   *  The journal and store_meta are left out: they change by design and are checked on their own (journal, meta, reversals). */
  function data(db: SqliteDb, tables: Record<string, string[]>): string {
    return Object.entries(tables)
      .map(([t, cols]) => `${t}:${JSON.stringify(db.all(`SELECT ${cols.map((c) => `"${c}"`).join(", ")} FROM "${t}" ORDER BY ${cols.map((c) => `"${c}"`).join(", ")}`))}`)
      .join("\n")
  }
  function columnsOf(db: SqliteDb): Record<string, string[]> {
    const tables = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT IN ('migration', 'store_meta') AND sql NOT LIKE 'CREATE VIRTUAL%' ORDER BY name").map((r) => r.name)
    return Object.fromEntries(tables.map((t) => [t, db.all<{ name: string }>(`PRAGMA table_info("${t}")`).map((c) => c.name)]))
  }
  const cols = (db: SqliteDb, t: string) => db.all<{ name: string }>(`PRAGMA table_info("${t}")`).map((c) => c.name)
  const loss = (db: SqliteDb) => Number(db.get<{ n: number | bigint }>(MIGRATION_0012_DOWN_LOSS_SQL)!.n)

  /** The SQL statement must be refused; returns the driver message (bun:sqlite and node:sqlite both throw). */
  function sqlRefused(db: SqliteDb, sql: string, params: unknown[] = []): string {
    try {
      db.run(sql, params as never)
    } catch (e) {
      return e instanceof Error ? e.message : String(e)
    }
    throw new Error(`expected a refusal, statement passed: ${sql}`)
  }

  test("0012 is registered as seq 12, newest, additive, with a reverse step and a loss count", () => {
    const m = MIGRATIONS.at(-1)!
    expect([m.seq, m.id, latestSchemaId()]).toEqual([12, MIGRATION_0012_ID, MIGRATION_0012_ID])
    expect([m.sql, m.down, m.downLossSql, m.foreignKeysOff]).toEqual([MIGRATION_0012_SQL, MIGRATION_0012_DOWN_SQL, MIGRATION_0012_DOWN_LOSS_SQL, undefined])
    expect(Object.keys(RESERVED_MIGRATIONS)).toEqual([])
    // additive only (REC 1.2 "Not in 0012"): no DROP, no rebuild, no data rewrite, no existing trigger touched
    expect(/\bDROP\b|\bUPDATE\s+\w+\s+SET\b|\bINSERT\b|\bDELETE\b|RENAME/i.test(MIGRATION_0012_SQL.replace(/--[^\n]*/g, "").replace(/BEFORE (UPDATE|INSERT)|ON DELETE/g, ""))).toBe(false)
    expect((MIGRATION_0012_SQL.match(/CREATE TABLE (\w+)/g) ?? []).sort()).toEqual(["CREATE TABLE mission_extension", "CREATE TABLE mission_open_item", "CREATE TABLE mission_row_child"])
  })

  test("up on an empty store: all twelve apply, every 0012 object exists, a second run applies nothing", () => {
    const db = open("0012-empty")
    try {
      expect(applyMigrations(db, { release: "1.3.7", now: clock })).toEqual(MIGRATIONS.map((x) => x.id))
      expect(applyMigrations(db, { release: "1.3.7", now: clock })).toEqual([])
      expect(meta(db).schema_version).toBe(MIGRATION_0012_ID)
      const objs = db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE name IN ('mission_row_child','mission_open_item','mission_extension','mission_open_item_status','mission_extension_one_open','mission_closed_row_child','mission_open_item_closed','mission_closed_open_item','mission_parent_exists','mission_extension_closed') ORDER BY name").map((r) => r.name)
      expect(objs.length).toBe(10)
      expect(cols(db, "mission_row")).toContain("start_revision")
      expect(cols(db, "mission").filter((c) => c === "parent_id" || c === "target_rev")).toEqual(["parent_id", "target_rev"])
      expect(cols(db, "mission_decision_request").slice(-3)).toEqual(["superseded_by", "chat_message_id", "chat_quote_sha256"])
      expect(cols(db, "mission_decision").at(-1)).toBe("provenance")
      expect(cols(db, "mission_open_item")).toContain("carried_from")
      expect(loss(db)).toBe(0)
      expect(healthy(db)).toEqual([0, "ok"])
    } finally {
      db.close()
    }
  })

  test("up on a 1.3.6-shaped store: only 0012 applies, every 1.3.6 value is kept, new columns read NULL, no loss counted", () => {
    const db = store136("0012-up-136")
    try {
      const before = columnsOf(db)
      const data136 = data(db, before)
      expect(applyMigrations(db, { release: "1.3.7", now: clock })).toEqual([MIGRATION_0012_ID])
      expect(data(db, before)).toBe(data136)
      expect(db.all<{ n: number }>("SELECT count(*) AS n FROM mission_decision WHERE provenance IS NOT NULL")[0]!.n).toBe(0)
      expect(db.all<{ n: number }>("SELECT count(*) AS n FROM mission WHERE parent_id IS NOT NULL OR target_rev IS NOT NULL")[0]!.n).toBe(0)
      expect(loss(db)).toBe(0)
      expect(healthy(db)).toEqual([0, "ok"])
      // the closed 1.3.6 request stays closed under the unchanged 0003/0008 trigger
      expect(sqlRefused(db, "UPDATE mission_decision_request SET chat_quote_sha256 = NULL WHERE mission_id = ? AND request_id = 'D-1'", [M_RUN])).toContain("DECISION_REQUEST_CLOSED")
    } finally {
      db.close()
    }
  })

  test("CHECK and trigger negatives: provenance, chat_quote_sha256, child_id, request links, parent, target letter, items, extensions", () => {
    const db = store136("0012-negatives")
    try {
      applyMigrations(db, { release: "1.3.7", now: clock }, UP_TO_12)
      const dec = "INSERT INTO mission_decision (mission_id, decision_id, by, date, text, time_created, provenance) VALUES (?, ?, 'user', '2026-11-23', 'x', 9, ?)"
      // SEC R-01: provenance is NULL or 'chat'
      expect(sqlRefused(db, dec, [M_RUN, "U2", "user"])).toContain("CHECK constraint failed")
      expect(sqlRefused(db, dec, [M_RUN, "U2", "Chat"])).toContain("CHECK constraint failed")
      db.run(dec, [M_RUN, "U2", "chat"])
      db.run(dec, [M_RUN, "U3", null])
      // SEC R-06 / RC-12: chat_quote_sha256 needs chat_message_id and 64 characters; chat_message_id needs an unattested chat answer
      const ans = "INSERT INTO mission_decision_request (mission_id, request_id, question, options, status, requested_by, answer_option, answered_by, answer_decision_id, answered_via, answered_attested, chat_message_id, chat_quote_sha256, time_created, time_closed) VALUES (?, ?, 'q', '[{\"id\":\"A\"},{\"id\":\"B\"}]', 'answered', 'controller', 'A', 'user', 'U2', ?, ?, ?, ?, 10, 11)"
      expect(sqlRefused(db, ans, [M_RUN, "D-3", "chat", 0, null, "c".repeat(64)])).toContain("CHECK constraint failed")
      expect(sqlRefused(db, ans, [M_RUN, "D-3", "chat", 0, "msg_1", "c".repeat(63)])).toContain("CHECK constraint failed")
      expect(sqlRefused(db, ans, [M_RUN, "D-3", "chat", 1, "msg_1", "c".repeat(64)])).toContain("CHECK constraint failed")
      expect(sqlRefused(db, ans, [M_RUN, "D-3", "mission-control", 0, "msg_1", null])).toContain("CHECK constraint failed")
      expect(sqlRefused(db, ans, [M_RUN, "D-3", "chat", 0, "m".repeat(129), null])).toContain("CHECK constraint failed")
      db.run(ans, [M_RUN, "D-3", "chat", 0, "msg_1", "c".repeat(64)])
      // superseded_by only on a withdrawn request, as a D-<n> id
      expect(sqlRefused(db, "UPDATE mission_decision_request SET superseded_by = 'D-9' WHERE mission_id = ? AND request_id = 'D-2'", [M_RUN])).toContain("CHECK constraint failed")
      expect(sqlRefused(db, "UPDATE mission_decision_request SET status = 'withdrawn', time_closed = 12, superseded_by = 'X-9' WHERE mission_id = ? AND request_id = 'D-2'", [M_RUN])).toContain("CHECK constraint failed")
      db.run("UPDATE mission_decision_request SET status = 'withdrawn', time_closed = 12, superseded_by = 'D-3' WHERE mission_id = ? AND request_id = 'D-2'", [M_RUN])
      // RC-5 child_id: 1-40 of [A-Za-z0-9-], no leading '-', case-insensitive key
      const child = "INSERT INTO mission_row_child (mission_id, row_id, child_id, time_created, time_updated) VALUES (?, '1', ?, 1, 1)"
      for (const bad of ["", "-a", "a_b", "a b", "ä", "x".repeat(41)]) expect(sqlRefused(db, child, [M_RUN, bad])).toContain("CHECK constraint failed")
      db.run(child, [M_RUN, "Ch-1"])
      db.run(child, [M_RUN, "x".repeat(40)])
      expect(sqlRefused(db, child, [M_RUN, "ch-1"])).toContain("UNIQUE constraint failed")
      expect(sqlRefused(db, "INSERT INTO mission_row_child (mission_id, row_id, child_id, status, time_created, time_updated) VALUES (?, '1', 'c2', 'idle', 1, 1)", [M_RUN])).toContain("CHECK constraint failed")
      expect(sqlRefused(db, child, [M_RUN.replace("run", "nope"), "c3"])).toContain("FOREIGN KEY constraint failed")
      expect(sqlRefused(db, child, [M_DONE, "c3"])).toContain("MISSION_CLOSED")
      // open items: id shape, owner rule, closed is final, closed mission refuses
      const item = "INSERT INTO mission_open_item (mission_id, item_id, text, owner_party, source_row, carried_from, time_created) VALUES (?, ?, 't', ?, ?, ?, 1)"
      for (const bad of ["I-0", "I-1a", "X-1", "I-123456"]) expect(sqlRefused(db, item, [M_RUN, bad, "owner", null, null])).toContain("CHECK constraint failed")
      expect(sqlRefused(db, item, [M_RUN, "I-1", "row", null, null])).toContain("CHECK constraint failed")
      expect(sqlRefused(db, item, [M_RUN, "I-1", "owner", null, "ab"])).toContain("CHECK constraint failed")
      db.run(item, [M_RUN, "I-1", "row", "1", null])
      db.run(item, [M_RUN, "I-2", "owner", null, M_DONE])
      expect(sqlRefused(db, "UPDATE mission_open_item SET status = 'closed' WHERE mission_id = ? AND item_id = 'I-1'", [M_RUN])).toContain("CHECK constraint failed")
      db.run("UPDATE mission_open_item SET status = 'closed', time_closed = 13, close_note = 'done' WHERE mission_id = ? AND item_id = 'I-1'", [M_RUN])
      expect(sqlRefused(db, "UPDATE mission_open_item SET close_note = 'again' WHERE mission_id = ? AND item_id = 'I-1'", [M_RUN])).toContain("OPEN_ITEM_CLOSED")
      expect(sqlRefused(db, item, [M_DONE, "I-1", "owner", null, null])).toContain("MISSION_CLOSED")
      // parent link and revision letter
      const child136 = "INSERT INTO mission (id, title, type_id, type_version, owner, project_dir, time_created, time_updated, parent_id, target_rev) VALUES (?, 't', 'feature-release', 1, 'master-controller', '/p', 1, 1, ?, ?)"
      expect(sqlRefused(db, child136, ["2026-11-23_child", "2026-11-23_missing", null])).toContain("MISSION_NOT_FOUND")
      expect(sqlRefused(db, child136, ["2026-11-23_child", "2026-11-23_child", null])).toMatch(/MISSION_NOT_FOUND|CHECK constraint failed/)
      expect(sqlRefused(db, child136, ["2026-11-23_child", M_DONE, "AB"])).toContain("CHECK constraint failed")
      expect(sqlRefused(db, child136, ["2026-11-23_child", M_DONE, "b"])).toContain("CHECK constraint failed")
      db.run(child136, ["2026-11-23_child", M_DONE, "B"])
      expect(sqlRefused(db, "UPDATE mission SET parent_id = id WHERE id = '2026-11-23_child'")).toContain("CHECK constraint failed")
      // extensions: one open per mission, closed is final, decision must exist
      const ext = "INSERT INTO mission_extension (mission_id, seq, kind, decision_id, reason, prev_approval_decision_id, prev_time_approved, prev_time_closed, time_opened) VALUES (?, ?, ?, ?, 'r', 'U1', 6, 8, 14)"
      expect(sqlRefused(db, ext, [M_RUN, 1, "reopen", "U2"])).toContain("CHECK constraint failed")
      expect(sqlRefused(db, ext, [M_RUN, 1, "revise", "U9"])).toContain("FOREIGN KEY constraint failed")
      db.run(ext, [M_RUN, 1, "revise", "U2"])
      expect(sqlRefused(db, ext, [M_RUN, 2, "extend", "U3"])).toContain("UNIQUE constraint failed")
      db.run("UPDATE mission_extension SET outcome = 'closed', time_closed = 15 WHERE mission_id = ? AND seq = 1", [M_RUN])
      expect(sqlRefused(db, "UPDATE mission_extension SET reason = 'x' WHERE mission_id = ? AND seq = 1", [M_RUN])).toContain("EXTENSION_CLOSED")
      db.run(ext, [M_RUN, 2, "extend", "U3"])
      // start_revision is JSON
      expect(sqlRefused(db, "UPDATE mission_row SET start_revision = 'not json' WHERE mission_id = ? AND row_id = '1'", [M_RUN])).toContain("CHECK constraint failed")
      db.run(`UPDATE mission_row SET start_revision = '{"revisionNo":3}' WHERE mission_id = ? AND row_id = '1'`, [M_RUN])
      expect(healthy(db)).toEqual([0, "ok"])
    } finally {
      db.close()
    }
  })

  test("down on a 1.3.6-shaped store without 0012 data: no loss, the 1.3.6 schema and data return, 1.3.6 opens it, up again is identical", () => {
    const db = store136("0012-down-clean")
    try {
      const schema136 = schema(db)
      const cols136 = columnsOf(db)
      const data136 = data(db, cols136)
      applyMigrations(db, { release: "1.3.7", now: clock }, UP_TO_12)
      const schema137 = schema(db)
      const out = revertMigration(db, { release: "1.3.7", now: clock, id: MIGRATION_0012_ID }, UP_TO_12)
      expect([out.id, out.seq, out.schemaVersion, out.dataLossRows]).toEqual([MIGRATION_0012_ID, 12, UP_TO_11.at(-1)!.id, 0])
      expect(schema(db)).toBe(schema136)
      expect(data(db, cols136)).toBe(data136)
      expect(journal(db)).toEqual(UP_TO_11.map((m) => m.id).sort())
      expect(healthy(db)).toEqual([0, "ok"])
      // what 1.3.6 checks at open: no journal id it does not know, nothing to apply
      expect(applyMigrations(db, { release: "1.3.6", now: clock }, UP_TO_11)).toEqual([])
      // and 1.3.7 applies it again to the same schema
      expect(applyMigrations(db, { release: "1.3.7", now: clock }, UP_TO_12)).toEqual([MIGRATION_0012_ID])
      expect(schema(db)).toBe(schema137)
      expect(reversals(db).map((x) => [x.id, x.dataLossRows])).toEqual([[MIGRATION_0012_ID, 0]])
    } finally {
      db.close()
    }
  })

  test("down with 0012 data: refused without acceptDataLoss; with it every 0012 value goes and docs/ deliverable entries are stripped (RC-22)", () => {
    const db = store136("0012-down-loss")
    try {
      const schema136 = schema(db)
      applyMigrations(db, { release: "1.3.7", now: clock }, UP_TO_12)
      // one row of each kind of loss: 8 kinds, 8 rows
      db.run("INSERT INTO mission_row_child (mission_id, row_id, child_id, time_created, time_updated) VALUES (?, '1', 'c1', 1, 1)", [M_RUN])
      db.run("INSERT INTO mission_open_item (mission_id, item_id, text, owner_party, time_created) VALUES (?, 'I-1', 't', 'owner', 1)", [M_RUN])
      db.run(`UPDATE mission_row SET start_revision = '{"revisionNo":1}' WHERE mission_id = ? AND row_id = '2'`, [M_RUN])
      db.run("INSERT INTO mission_decision (mission_id, decision_id, by, date, text, time_created, provenance) VALUES (?, 'U2', 'user', '2026-11-23', 'chat answer', 9, 'chat')", [M_RUN])
      db.run(
        "INSERT INTO mission_extension (mission_id, seq, kind, decision_id, reason, prev_approval_decision_id, prev_time_approved, prev_time_closed, time_opened) VALUES (?, 1, 'revise', 'U1', 'r', 'U1', 6, 8, 14)",
        [M_DRAFT],
      )
      db.run("UPDATE mission SET target_rev = 'B' WHERE id = ?", [M_DRAFT])
      db.run("UPDATE mission_decision_request SET status = 'withdrawn', time_closed = 12, superseded_by = 'D-1' WHERE mission_id = ? AND request_id = 'D-2'", [M_DRAFT])
      // RC-22: a mixed list (legacy entry kept, new-prefix entry stripped, order and JSON types kept) and a list holding only new-prefix entries
      const mixed = [LEGACY, NEW_PREFIX, { ...LEGACY, path: "deliverables/2026-11-20_m-run/b.html", format: "HTML", latest: false }]
      db.run("UPDATE mission_row SET deliverables = ? WHERE mission_id = ? AND row_id = '1'", [JSON.stringify(mixed), M_RUN])
      db.run("UPDATE mission_row SET deliverables = ? WHERE mission_id = ? AND row_id = '2'", [JSON.stringify([NEW_PREFIX]), M_DRAFT])
      expect(loss(db)).toBe(9) // 8 kinds + the second docs/ row
      const schema137 = schema(db)

      const r = refused(() => revertMigration(db, { release: "1.3.7", now: clock, id: MIGRATION_0012_ID }, UP_TO_12), "STORE_MIGRATION_IRREVERSIBLE")
      expect([r.details.id, r.details.reason, r.details.rows]).toEqual([MIGRATION_0012_ID, "data-loss", 9])
      expect(schema(db)).toBe(schema137)
      expect(journal(db)).toContain(MIGRATION_0012_ID)
      expect(reversals(db)).toEqual([])

      const out = revertMigration(db, { release: "1.3.7", now: clock, id: MIGRATION_0012_ID, acceptDataLoss: true }, UP_TO_12)
      expect(out.dataLossRows).toBe(9)
      expect(schema(db)).toBe(schema136)
      const dl = (m: string, row: string) => JSON.parse(db.get<{ d: string }>("SELECT deliverables AS d FROM mission_row WHERE mission_id = ? AND row_id = ?", [m, row])!.d)
      expect(dl(M_RUN, "1")).toEqual([mixed[0], mixed[2]])
      expect(dl(M_DRAFT, "2")).toEqual([])
      expect(dl(M_DONE, "1")).toEqual([LEGACY])
      // the decision, the request and the draft mission stay, without the 0012 values
      expect(db.get<{ text: string }>("SELECT text FROM mission_decision WHERE mission_id = ? AND decision_id = 'U2'", [M_RUN])!.text).toBe("chat answer")
      expect(db.get<{ status: string }>("SELECT status FROM mission_decision_request WHERE mission_id = ? AND request_id = 'D-2'", [M_DRAFT])!.status).toBe("withdrawn")
      expect(db.get<{ status: string }>("SELECT status FROM mission WHERE id = ?", [M_DRAFT])!.status).toBe("draft")
      expect(healthy(db)).toEqual([0, "ok"])
      expect(applyMigrations(db, { release: "1.3.6", now: clock }, UP_TO_11)).toEqual([])
    } finally {
      db.close()
    }
  })

  test("RC-22 strip keeps non-object entries and JSON literals; the loss count ignores them", () => {
    const db = store136("0012-rc22-shapes")
    try {
      applyMigrations(db, { release: "1.3.7", now: clock }, UP_TO_12)
      const odd = ["docs/x", 3, true, false, null, { path: 7 }, { nested: { path: "docs/y" } }, NEW_PREFIX, [1, "a"]]
      db.run("UPDATE mission_row SET deliverables = ? WHERE mission_id = ? AND row_id = '2'", [JSON.stringify(odd), M_RUN])
      expect(loss(db)).toBe(1)
      revertMigration(db, { release: "1.3.7", now: clock, id: MIGRATION_0012_ID, acceptDataLoss: true }, UP_TO_12)
      expect(JSON.parse(db.get<{ d: string }>("SELECT deliverables AS d FROM mission_row WHERE mission_id = ? AND row_id = '2'", [M_RUN])!.d)).toEqual(odd.filter((x) => x !== NEW_PREFIX))
    } finally {
      db.close()
    }
  })

  test("a 1.3.6-shaped store opens through SqliteStudioStore (0012 applied once) and its missions read", async () => {
    const db = store136("0012-open")
    db.close()
    const dir = join(RUN, "0012-open")
    const s = new SqliteStudioStore()
    try {
      await s.open(dir, { release: "1.3.7", log: () => {}, agentClock: clock })
      const ids = s.missions.list({}).items.map((i) => i.id).sort()
      expect(ids).toEqual([M_DONE, M_DRAFT, M_RUN].sort())
      expect(s.missions.get(M_DONE)!.mission.rows!.find((r) => r.id === "1")!.deliverables).toEqual([LEGACY])
    } finally {
      await s.close()
    }
    const again = open("0012-open")
    try {
      expect(journal(again).at(-1)).toBe(MIGRATION_0012_ID)
      expect(applyMigrations(again, { release: "1.3.7", now: clock })).toEqual([])
    } finally {
      again.close()
    }
  })

  // Optional: MC_COMPAT_136_DS=<path of a 1.3.6 datum-studio package> opens the reverted store with that tree's store code.
  const TREE_136 = process.env.MC_COMPAT_136_DS
  const testIf136 = TREE_136 ? test : ((test as unknown as { skip?: typeof test }).skip ?? ((name: string) => console.log(`[row33] SKIPPED: ${name}`)))
  testIf136("genuine 1.3.6 SqliteStudioStore opens the store after the 0012 down step (skipped: MC_COMPAT_136_DS not set)", async () => {
    const lib = (await import(join(TREE_136!, "src", "store", "index.ts"))) as { SqliteStudioStore: typeof SqliteStudioStore }
    const db = store136("0012-genuine-136")
    applyMigrations(db, { release: "1.3.7", now: clock }, UP_TO_12)
    db.run("UPDATE mission_row SET deliverables = ? WHERE mission_id = ? AND row_id = '1'", [JSON.stringify([LEGACY, NEW_PREFIX]), M_RUN])
    revertMigration(db, { release: "1.3.7", now: clock, id: MIGRATION_0012_ID, acceptDataLoss: true }, UP_TO_12)
    db.close()
    const s = new lib.SqliteStudioStore()
    try {
      await s.open(join(RUN, "0012-genuine-136"), { release: "1.3.6", log: () => {}, agentClock: clock })
      expect(s.missions.list({}).items.length).toBe(3)
      expect(s.missions.get(M_RUN)!.mission.rows!.find((r) => r.id === "1")!.deliverables).toEqual([LEGACY])
    } finally {
      await s.close()
    }
  })
})
