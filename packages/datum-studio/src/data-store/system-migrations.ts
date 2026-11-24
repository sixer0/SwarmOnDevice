/**
 * Swarm 1.3.7 group G row G-1b: the system migrations of the project database, run through the store's runner
 * (`applyMigrations` / `revertMigration` of `DS/src/store/migrations/index.ts`, used unchanged; spec G 2.3).
 *
 * Two properties of the runner shape this module (both read from the runner, not changed):
 *  1. `applyMigrations` refuses any journal id outside the store's own `MIGRATIONS` (`STORE_SCHEMA_NEWER`) before it
 *     looks at the list it was given, so on a data file it can run only while the journal is empty. This module
 *     therefore reads the journal itself and calls the runner only when system migrations are pending on an empty
 *     journal; an applied file is left alone. With one system migration in 1.3.7 that covers every case; a second
 *     system migration (or G-4a's project migrations in the same journal) needs the runner's forward check to accept
 *     the ids of `list`, as `revertMigration` already does (G-1b ISSUE-1).
 *  2. `revertMigration` reverts only a migration that has another applied migration below it (`first-migration`).
 *     `D0001_data_init` is the first migration of a data file, so the runner refuses to revert it there; its reverse
 *     step exists and is exercised through the runner under a test-only base migration (test rel137-g-1b).
 *
 * The caller holds the file's only writer (the `DataStoreHost` queue); `user_version` follows the schema
 * (`D0001_USER_VERSION` after D0001).
 */
import type { SqliteDb } from "../store/driver-types.ts"
import { StoreError } from "../store/errors.ts"
import { applyMigrations, revertMigration, type Migration, type RevertResult } from "../store/migrations/index.ts"
import { D0001_DOWN_LOSS_SQL, D0001_DOWN_SQL, D0001_ID, D0001_SQL, D0001_USER_VERSION } from "./d0001-data-init.ts"

/** System migrations of the data file, `seq` 1..n (spec G 2.3). 1.3.7 has exactly one (register 4, gap X-7). */
export const DATA_SYSTEM_MIGRATIONS: readonly Migration[] = [
  { seq: 1, id: D0001_ID, sql: D0001_SQL, down: D0001_DOWN_SQL, downLossSql: D0001_DOWN_LOSS_SQL },
]

/** `user_version` once every system migration is applied. */
/** @internal test seam */
export const DATA_SYSTEM_SCHEMA_VERSION = D0001_USER_VERSION

/** Project migration ids (register 4: `P0001_<name>`, G-4a) may share the journal; they are not this module's. */
const PROJECT_MIGRATION_ID = /^P\d{4}_[a-z][a-z0-9_]*$/

interface SystemSchemaState {
  /** System migration ids in the journal, in `seq` order. */
  applied: string[]
  /** System migration ids not yet applied, in `seq` order. */
  pending: string[]
  /** Journal ids that are neither system nor project migrations (a newer release wrote them). */
  unknown: string[]
  /** `PRAGMA user_version`. */
  userVersion: number
}

/** Reads the journal (`migration`, absent on a new file) and `user_version`. Writes nothing. */
/** @internal test seam */
export function systemSchemaState(db: SqliteDb, list: readonly Migration[] = DATA_SYSTEM_MIGRATIONS): SystemSchemaState {
  const hasJournal = db.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'migration'") !== undefined
  const done = new Set(hasJournal ? db.all<{ id: string }>("SELECT id FROM migration").map((r) => r.id) : [])
  const known = new Set(list.map((m) => m.id))
  const ordered = [...list].sort((a, b) => a.seq - b.seq)
  const userVersion = Number(Object.values(db.get<Record<string, unknown>>("PRAGMA user_version") ?? {})[0] ?? 0)
  return {
    applied: ordered.filter((m) => done.has(m.id)).map((m) => m.id),
    pending: ordered.filter((m) => !done.has(m.id)).map((m) => m.id),
    unknown: [...done].filter((id) => !known.has(id) && !PROJECT_MIGRATION_ID.test(id)).sort(),
    userVersion,
  }
}

/**
 * Apply the pending system migrations through `applyMigrations`. Returns the ids applied now (empty when the file is
 * current). Refusals, nothing written: `STORE_SCHEMA_NEWER` for unknown journal ids (the runner's code and rule);
 * `STORE_MIGRATION_FAILED` with `details.reason = "journal-not-empty"` when a system migration is pending behind
 * other journal entries (cannot happen in 1.3.7, see ISSUE-1 above). A failing migration is rolled back by the
 * runner (`STORE_MIGRATION_FAILED`).
 */
export function applySystemMigrations(db: SqliteDb, opts: { release: string; now: () => number }, list: readonly Migration[] = DATA_SYSTEM_MIGRATIONS): string[] {
  const state = systemSchemaState(db, list)
  if (state.unknown.length > 0) throw new StoreError("STORE_SCHEMA_NEWER", "the project database was migrated by a newer release", { unknown: state.unknown })
  if (state.pending.length === 0) return []
  const journal = db.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'migration'") !== undefined ? db.all<{ id: string }>("SELECT id FROM migration") : []
  if (journal.length > 0) {
    throw new StoreError("STORE_MIGRATION_FAILED", `system migration ${state.pending[0]} is pending behind other journal entries; this release cannot apply it`, { id: state.pending[0], reason: "journal-not-empty" })
  }
  return applyMigrations(db, opts, list)
}

/**
 * Revert the newest system migration through `revertMigration` (same refusals: `STORE_MIGRATION_IRREVERSIBLE` with
 * `not-latest`, `first-migration`, `data-loss`, ...). On a data file D0001 is the first migration, so this refuses
 * with `first-migration`; the reverse step is still declared so a later base or a runner change can use it.
 */
/** @internal test seam */
export function revertSystemMigration(db: SqliteDb, opts: { id: string; release: string; now: () => number; acceptDataLoss?: boolean }, list: readonly Migration[] = DATA_SYSTEM_MIGRATIONS): RevertResult {
  return revertMigration(db, opts, list)
}
