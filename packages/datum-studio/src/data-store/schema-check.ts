/**
 * Swarm 1.3.7 group G row G-FIX3 (C120, ISSUE G-12b-1; security R-G7): the schema of the project database must be
 * exactly the objects Swarm made. A file with our `application_id` that passes `quick_check` can still carry a
 * plain-SQL trigger another program added; `trusted_schema = OFF` stops only non-innocuous functions, so such a
 * trigger would run on every Swarm write. `findForeignSchema` lists every object of `sqlite_master` that is not
 * expected; the open path (data-file.ts) and the host's write turns (data-host.ts) refuse the file on any
 * (`DATA_FILE_FOREIGN`, `details.reason = "schema"`). It only reads.
 *
 * Expected objects (nothing else; an expected object that is missing is not this check's concern):
 * 1. With the runner's journal `migration` present: the tables `migration` and `store_meta`.
 * 2. With `D0001_data_init` in the journal: D0001's fixed tables, indexes and no-DELETE triggers, each with the SQL
 *    text D0001 creates (replayed once per process on an in-memory database; D0001 never alters them).
 * 3. Per recorded, not-reverted project migration (`meta_migration`, `status = 'active'`, its id in the journal, its
 *    stored SQL matching its `sha256`): the objects its stored up SQL creates, re-derived from the generated statement
 *    lines of migrate-steps.ts (every statement starts a line):
 *    - `CREATE TABLE "<ent_|rel_ name>" (`              -> that table (its columns may change: promote, demote);
 *    - `CREATE [UNIQUE ]INDEX "<name>" ON "<table>" (...);` -> that index, SQL text for text;
 *    - `CREATE TRIGGER "<table>_no_delete" BEFORE DELETE ON "<table>" ` -> the generated no-DELETE trigger, text for
 *      text (`noDeleteTriggerSql`), whatever the stored line says after the table name;
 *    - `CREATE VIEW "<v_ name>" AS`                      -> that view (its select was checked by migrate.ts).
 *    A reverted migration (`obsolete`) contributes nothing: its down step dropped its objects.
 *    A record whose stored SQL does not match its sha256, or whose id is not in the journal, is itself a mismatch.
 * 4. Per import table in `meta_dataset.table_name` (`src_...`): the table, its index `<table>_import_idx` and its
 *    no-DELETE trigger, both text for text (import-core.ts `createRawTable`).
 * 5. SQLite's own objects: `sqlite_autoindex_<table>_<n>` (no SQL) on an expected table, and the tables
 *    `sqlite_sequence`, `sqlite_stat1` .. `sqlite_stat4`.
 *
 * Triggers are the objects that run on a Swarm write, so a trigger is accepted only as the exact generated text;
 * fixed objects are compared text for text before any of their rows is read. A forged `meta_migration` record (with a
 * recomputed sha256) can at most make an extra `ent_`/`rel_` table, index or `v_` view expected, never a trigger other
 * than the generated one.
 */
import { createHash } from "node:crypto"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../store/driver-types.ts"
import { D0001_ID, D0001_SQL, noDeleteTriggerName } from "./d0001-data-init.ts"

interface SchemaObject {
  type: string
  name: string
  tbl_name: string
  sql: string | null
}

export interface ForeignSchema {
  /** Objects no Swarm migration or import created (or whose SQL differs), in `sqlite_master` order. */
  unexpected: SchemaObject[]
  /** `meta_migration` ids whose record cannot be trusted (`sha256` differs, not in the journal), or `"records"` when the records could not be read. */
  records: string[]
}

interface Expect {
  tbl: string
  /** Exact `sqlite_master.sql` when set. */
  sql?: string | null
}

const key = (type: string, name: string) => `${type}\u0000${name.toLowerCase()}`

/** The no-DELETE trigger text of an `ent_` / `rel_` table (migrate-steps.ts) as `sqlite_master` stores it. */
/** @internal test seam */
export function noDeleteTriggerSql(table: string, kind: "entity" | "import"): string {
  const message = kind === "import" ? `no delete on ${table}: rows are kept; a re-import marks older rows obsolete` : `no delete on ${table}: rows are kept; retire a row through its status instead`
  return `CREATE TRIGGER "${noDeleteTriggerName(table)}" BEFORE DELETE ON "${table}" BEGIN SELECT RAISE(ABORT, '${message.replaceAll("'", "''")}'); END`
}

/** sha256 of a project migration's stored SQL; the same canonical JSON as `migrationSha256` of migrate.ts. */
function recordSha256(up: string, down: string, downLoss: string | null): string {
  return createHash("sha256").update(JSON.stringify({ up, down, downLoss })).digest("hex")
}

let fixedCache: SchemaObject[] | undefined

/** D0001's objects as SQLite stores them: D0001 replayed once on an in-memory database. */
function d0001Objects(): SchemaObject[] {
  if (fixedCache) return fixedCache
  const mem = openSqlite(":memory:")
  try {
    mem.exec(D0001_SQL)
    fixedCache = mem.all<SchemaObject>("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY rowid")
  } finally {
    mem.close()
  }
  return fixedCache
}

const NAME = `"([a-z][a-z0-9_]{0,127})"`
const TABLE_LINE = new RegExp(`^CREATE TABLE ${NAME} \\(`, "gm")
const INDEX_LINE = new RegExp(`^(CREATE (?:UNIQUE )?INDEX ${NAME} ON ${NAME} \\([^\\n]*\\));$`, "gm")
const TRIGGER_LINE = new RegExp(`^CREATE TRIGGER ${NAME} BEFORE DELETE ON ${NAME} `, "gm")
const VIEW_LINE = new RegExp(`^CREATE VIEW ${NAME} AS$`, "gm")
const AUTOINDEX = /^sqlite_autoindex_(.+)_\d+$/
const SQLITE_TABLES = new Set(["sqlite_sequence", "sqlite_stat1", "sqlite_stat2", "sqlite_stat3", "sqlite_stat4"])

/** The objects one project migration's stored up SQL creates (rule 3 of the module comment). */
/** @internal test seam */
export function projectMigrationObjects(upSql: string): { type: string; name: string; tbl: string; sql?: string }[] {
  const out: { type: string; name: string; tbl: string; sql?: string }[] = []
  for (const m of upSql.matchAll(TABLE_LINE)) if (/^(ent|rel)_/.test(m[1]!)) out.push({ type: "table", name: m[1]!, tbl: m[1]! })
  for (const m of upSql.matchAll(INDEX_LINE)) out.push({ type: "index", name: m[2]!, tbl: m[3]!, sql: m[1]! })
  for (const m of upSql.matchAll(TRIGGER_LINE)) if (m[1] === noDeleteTriggerName(m[2]!)) out.push({ type: "trigger", name: m[1]!, tbl: m[2]!, sql: noDeleteTriggerSql(m[2]!, "entity") })
  for (const m of upSql.matchAll(VIEW_LINE)) if (m[1]!.startsWith("v_")) out.push({ type: "view", name: m[1]!, tbl: m[1]! })
  return out
}

function differs(o: SchemaObject, e: Expect | undefined): boolean {
  if (!e) return true
  if (e.tbl.toLowerCase() !== o.tbl_name.toLowerCase()) return true
  return e.sql !== undefined && e.sql !== o.sql
}

/**
 * The objects of the file's schema that Swarm did not make (see the module comment); `null` when there are none.
 * Reads `sqlite_master`, the journal, `meta_migration` and `meta_dataset` only. SQLite errors (busy, corrupt) are
 * thrown to the caller.
 */
export function findForeignSchema(db: SqliteDb): ForeignSchema | null {
  const actual = db.all<SchemaObject>("SELECT type, name, tbl_name, sql FROM sqlite_master ORDER BY rowid")
  const present = new Set(actual.map((o) => key(o.type, o.name)))
  const expected = new Map<string, Expect>()
  const add = (type: string, name: string, e: Expect) => expected.set(key(type, name), e)
  const records: string[] = []

  if (present.has(key("table", "migration"))) {
    add("table", "migration", { tbl: "migration" })
    add("table", "store_meta", { tbl: "store_meta" })
    const journal = new Set(db.all<{ id: unknown }>("SELECT id FROM migration").map((r) => String(r.id)))
    if (journal.has(D0001_ID)) {
      for (const o of d0001Objects()) add(o.type, o.name, { tbl: o.tbl_name, sql: o.sql })
      // The fixed objects are compared before any of their rows is read (a crafted meta_migration is not trusted).
      const fixedWrong = actual.filter((o) => {
        const e = expected.get(key(o.type, o.name))
        const sameName = d0001Objects().some((f) => f.name.toLowerCase() === o.name.toLowerCase())
        return sameName && differs(o, e)
      })
      if (fixedWrong.length > 0) return { unexpected: fixedWrong, records }
      try {
        const active = db.all<{ id: unknown; up_sql: unknown; down_sql: unknown; down_loss_sql: unknown; sha256: unknown }>(
          `SELECT "id", "up_sql", "down_sql", "down_loss_sql", "sha256" FROM "meta_migration" WHERE "status" = 'active' ORDER BY "seq"`,
        )
        for (const m of active) {
          const id = String(m.id)
          const up = typeof m.up_sql === "string" ? m.up_sql : ""
          const loss = typeof m.down_loss_sql === "string" ? m.down_loss_sql : null
          if (!journal.has(id) || typeof m.down_sql !== "string" || recordSha256(up, m.down_sql, loss) !== m.sha256) {
            records.push(id.slice(0, 60))
            continue
          }
          for (const o of projectMigrationObjects(up)) add(o.type, o.name, { tbl: o.tbl, ...(o.sql !== undefined ? { sql: o.sql } : {}) })
        }
        for (const r of db.all<{ table_name: unknown }>(`SELECT "table_name" FROM "meta_dataset"`)) {
          const t = String(r.table_name)
          if (!/^src_[a-z0-9_]{1,124}$/.test(t)) continue
          add("table", t, { tbl: t })
          add("index", `${t}_import_idx`, { tbl: t, sql: `CREATE INDEX "${t}_import_idx" ON "${t}" ("import_id")` })
          add("trigger", noDeleteTriggerName(t), { tbl: t, sql: noDeleteTriggerSql(t, "import") })
        }
      } catch (e) {
        // SQLITE_BUSY (the same test as data-file.ts `isSqliteBusy`, not imported: data-file.ts imports this module)
        const b = e as { code?: unknown; errcode?: unknown; message?: unknown } | null
        if (b?.errcode === 5 || b?.code === "SQLITE_BUSY" || /database is locked|SQLITE_BUSY/i.test(String(b?.message))) throw e
        records.push("records")
      }
    }
  }

  const tables = new Set([...expected.entries()].filter(([k]) => k.startsWith("table\u0000")).map(([k]) => k.slice(6)))
  const unexpected = actual.filter((o) => {
    if (o.type === "index" && o.sql === null && AUTOINDEX.test(o.name)) return !tables.has(o.tbl_name.toLowerCase())
    if (o.type === "table" && SQLITE_TABLES.has(o.name)) return false
    return differs(o, expected.get(key(o.type, o.name)))
  })
  return unexpected.length > 0 || records.length > 0 ? { unexpected, records } : null
}

/** Counts per object type, for a refusal's details (names stay out: they are another program's text). */
export function foreignSchemaCounts(f: ForeignSchema): Record<string, number> {
  const counts: Record<string, number> = {}
  for (const o of f.unexpected) counts[o.type] = (counts[o.type] ?? 0) + 1
  if (f.records.length > 0) counts.record = f.records.length
  return counts
}
