/**
 * Swarm 1.3.7 group G row G-4a: project migrations of the project database: apply, revert the newest, backups (spec G
 * 2.1, 2.3, 3.5, 4.4; register rev 2 sections 2.1 rows 11, 22, 25, 35, 36, 43, 44, 3.1 rows 12-13, 4 "project
 * migration", 5 #5 and #32, 6 "Backups"; acceptance 4; security R-G1, R-G2, R-G8).
 *
 * Apply (`applyProjectMigration`):
 *  1. Check the input (name, description, 1-20 steps) and plan the steps (migrate-steps.ts) against the file.
 *  2. Dry run on a schema-only copy in a private temp folder: the file's schema is replayed, then every statement of the
 *     migration runs one at a time (so a failing statement raises under bun:sqlite as under node:sqlite). Before a
 *     view is created there, its select is compiled on the guarded read connection of G-6a (`DATA_VIEW_INVALID` with
 *     the SQLite message; `DATA_QUERY_UNAVAILABLE` when the runtime has no guard) and the tables it reads are
 *     collected by an authorizer: `src_` is `DATA_VIEW_READS_RAW`, anything outside the mapped layer
 *     (`ent_`, `rel_`, `v_`, `attr_value`, `meta_concept`) is `DATA_VIEW_INVALID`. The view is created from the
 *     statement the guard compiled (`sourceSQL`), never from text after it.
 *  3. Apply through the store runner (`applyMigrations` with the data file's catalogue, C98) in one BEGIN IMMEDIATE:
 *     the up statements, `user_version + 1`, one `meta_migration` row (id `P<nnnn>_<name>`, gap-free, up SQL,
 *     generated down SQL, `down_loss_sql`, description, mission, mission_row, sha256) and one `meta_table` row per
 *     `ent_`, `rel_`, `v_`. Any failure rolls everything back: `DATA_MIGRATION_FAILED`.
 *
 * Revert (`revertProjectMigration`): only the newest active project migration (`DATA_REVERT_NOT_LATEST` otherwise);
 * its stored SQL must match its sha256; rows its down step discards (`down_loss_sql`) need `acceptDataLoss`
 * (`DATA_REVERT_DATA_LOSS`, `details.rows`), and then a `VACUUM INTO` backup
 * `docs/00_register/data/backups/project-<id>.sqlite` is written and checked BEFORE anything is reverted; a backup
 * that cannot be written refuses the revert (R-G8). The newest `DATA_BACKUPS_KEPT` backups are kept. The runner's
 * `revertMigration` runs the stored down SQL and retires the `meta_migration` and `meta_table` rows (status
 * `obsolete`; nothing is deleted) in one transaction.
 *
 * The caller holds the file's only writer and is not inside a transaction (the runner opens its own BEGIN IMMEDIATE
 * and `VACUUM INTO` cannot run inside one); it checkpoints afterwards. `DataStoreHost.write` wraps its job in a
 * transaction, so the tool wiring needs a queue turn without one (file request G-4a -> data-host.ts).
 * Log lines and refusal details never carry SQL text or values (R-G11); the SQLite message of a failed statement is
 * carried in `details.sqlite` (cut to 200 characters).
 *
 * G-4b (writer 2 of 2; C105):
 * - `promote` steps (migrate-steps.ts): the dry run calls each step's `beforeUp` on the schema-only copy just before
 *   its up statements, so the demote is generated from the schema exactly as the promote finds it. The authorizer
 *   also lists the columns each view reads; a promote with fewer than 2 sources needs a `createView` of the same
 *   migration that reads its column (`DATA_PROMOTE_PREMATURE` otherwise, refused before the dry run when no such view
 *   step follows it).
 * - After the up statements and the record, the dry run runs the whole generated down on the copy (foreign keys off,
 *   `foreign_key_check` empty), so a migration that could not be reverted is not applied (`reason: "down-dry-run"`).
 * - Every project migration runs through the runner with `foreignKeysOff`: foreign keys are switched off before BEGIN,
 *   and `PRAGMA foreign_key_check` must be empty before COMMIT, up and down (spec 3.5: the demote's table rebuild).
 * - A revert records who reverted: `meta_migration.reverted_mission`, `reverted_mission_row`, `reverted_at` (C105).
 * - The caller runs these in `DataStoreHost.exclusive` (a queue turn without BEGIN, C105). `SQLITE_BUSY` from the
 *   runner is rethrown unchanged, so the host maps it to `DATA_BUSY`.
 */
import { randomBytes, createHash } from "node:crypto"
import { closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readSync, realpathSync, renameSync, rmSync, unlinkSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../store/driver-types.ts"
import { isStoreError } from "../store/errors.ts"
import { applyMigrations, revertMigration, type Migration } from "../store/migrations/index.ts"
import { DataToolError, isDataToolError } from "./codes.ts"
import { DATA_APPLICATION_ID, DATA_BACKUPS_KEPT, MIGRATION_STEPS_MAX } from "./constants.ts"
import { isSqliteBusy } from "./data-file.ts"
import type { DataPath } from "./data-path.ts"
import { checkDescription, planSteps, readPlanState, sqlString, viewMayRead, type PlannedStep } from "./migrate-steps.ts"
import { checkName } from "./names.ts"
import { openGuardedReadConnection } from "./query-guard.ts"
import { DATA_SYSTEM_MIGRATIONS } from "./system-migrations.ts"
import type { DataMigrationInput, DataRevertInput } from "./types.ts"

/** Register 4 "project migration": `P0001_<name>`. */
const PROJECT_MIGRATION_ID_PATTERN = /^P(\d{4})_([a-z][a-z0-9]*(?:_[a-z0-9]+)*)$/

/**
 * Runner `seq` of project migration n is this base plus n, so system migrations (`seq` 1..n, compiled) and project
 * migrations never share a number and the runner's newest-first order is the project order.
 */
const PROJECT_MIGRATION_SEQ_BASE = 1000

/** Register 6 "Backups": `docs/00_register/data/backups/project-<migration id>.sqlite`. */
export const BACKUP_DIR_NAME = "backups"
const BACKUP_FILE = /^project-P\d{4}_[a-z0-9_]+\.sqlite$/

/** @internal test seam */
export function backupFileName(id: string): string {
  return `project-${id}.sqlite`
}

/** @internal test seam */
export interface MigrateContext {
  mission: string
  /** The running row of the call (`mission_row`). */
  row: string
  release: string
  /** ms since epoch; default `Date.now`. */
  now?: () => number
  /** Test seam: where the dry-run copy is made (default the OS temp folder). */
  scratchDir?: string
}

export interface MigrateResult {
  id: string
  action: "applied" | "reverted"
  /** `PRAGMA user_version` afterwards. */
  schemaVersion: number
  /** Project-relative path of the pre-revert backup. */
  backup?: string
  /** Rows discarded by an accepted revert. */
  rowsLost?: number
  /** Tables and views created (apply) or dropped (revert), for the reply and the log. */
  objects: string[]
}

interface ActiveMigration {
  id: string
  seq: number
  up_sql: string
  down_sql: string
  down_loss_sql: string | null
  sha256: string
}

const iso = (ms: number) => new Date(ms).toISOString()
const shortMessage = (e: unknown) => String((e as { message?: unknown })?.message ?? e).slice(0, 200)

/** sha256 of the stored migration SQL (`meta_migration.sha256`): canonical JSON of up, down and loss. */
/** @internal test seam */
export function migrationSha256(up: string, down: string, downLoss: string | null): string {
  return createHash("sha256").update(JSON.stringify({ up, down, downLoss })).digest("hex")
}

function userVersion(db: SqliteDb): number {
  return Number(Object.values(db.get<Record<string, unknown>>("PRAGMA user_version") ?? {})[0] ?? 0)
}

function activeMigrations(db: SqliteDb): ActiveMigration[] {
  const ready = db.get(`SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'meta_migration'`) && db.get(`SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'migration'`)
  if (!ready) throw new DataToolError("DATA_MIGRATION_FAILED", "the project database has no system schema yet; open it with studio_data_open first", { reason: "schema" })
  return db.all<ActiveMigration>(`SELECT "id", "seq", "up_sql", "down_sql", "down_loss_sql", "sha256" FROM "meta_migration" WHERE "status" = 'active' ORDER BY "seq"`)
}

function asRunnerMigration(m: ActiveMigration, down = m.down_sql): Migration {
  // G-4b: every project migration runs with foreign keys off and a clean foreign_key_check before COMMIT.
  return { seq: PROJECT_MIGRATION_SEQ_BASE + m.seq, id: m.id, sql: m.up_sql, down, downLossSql: m.down_loss_sql ?? undefined, foreignKeysOff: true }
}

/** Journal ids of the file; the newest active project migration must be among them (else the file was edited by hand). */
function checkJournal(db: SqliteDb, active: ActiveMigration[]): void {
  const journal = new Set(db.all<{ id: string }>("SELECT id FROM migration").map((r) => r.id))
  const missing = active.filter((m) => !journal.has(m.id)).map((m) => m.id)
  const extra = [...journal].filter((id) => PROJECT_MIGRATION_ID_PATTERN.test(id) && !active.some((m) => m.id === id))
  if (missing.length > 0 || extra.length > 0) {
    throw new DataToolError("DATA_MIGRATION_FAILED", "the migration journal and meta_migration of the project database disagree; nothing was changed. Restore a backup or ask the person", { reason: "journal", missing, extra })
  }
}

function mapRunnerError(e: unknown, id: string, direction: "up" | "down"): DataToolError {
  if (isDataToolError(e)) return e
  // G-4b: another writer held the file; the host's exclusive turn turns this into DATA_BUSY.
  if (isSqliteBusy(e) || isSqliteBusy((e as { cause?: unknown })?.cause)) throw e
  if (isStoreError(e)) {
    const d = (e.details ?? {}) as Record<string, unknown>
    if (e.code === "STORE_MIGRATION_IRREVERSIBLE" && d.reason === "not-latest") return new DataToolError("DATA_REVERT_NOT_LATEST", `only the newest migration can be reverted; the newest is ${String(d.latest)}`, { id, latest: d.latest ?? null })
    if (e.code === "STORE_MIGRATION_IRREVERSIBLE" && d.reason === "data-loss") return new DataToolError("DATA_REVERT_DATA_LOSS", `reverting ${id} discards ${String(d.rows)} row(s); call again with acceptDataLoss: true after the person agreed`, { id, rows: d.rows })
    const cause = (e as { cause?: unknown }).cause
    return new DataToolError("DATA_MIGRATION_FAILED", `migration ${id} (${direction}) failed and was rolled back: ${shortMessage(cause ?? e)}`, { id, direction, reason: d.reason ?? e.code, sqlite: shortMessage(cause ?? e) })
  }
  return new DataToolError("DATA_MIGRATION_FAILED", `migration ${id} (${direction}) failed and was rolled back: ${shortMessage(e)}`, { id, direction, sqlite: shortMessage(e) })
}

// ---- dry run ----

type SqliteModule = typeof import("node:sqlite")

/**
 * Tables (and views) a select reads, and (G-4b) the `table.column` pairs it reads, collected by an authorizer on a
 * read-only node:sqlite connection.
 */
function readsOf(file: string, select: string): { tables: string[]; columns: string[] } {
  const mod = process.getBuiltinModule?.("node:sqlite") as SqliteModule | undefined
  if (!mod) throw new DataToolError("DATA_QUERY_UNAVAILABLE", "this runtime cannot check which tables a view reads; the migration was not applied", { runtime: "bun" })
  const db = new mod.DatabaseSync(file, { readOnly: true, allowExtension: false })
  const seen = new Set<string>()
  const columns = new Set<string>()
  try {
    db.setAuthorizer((action: number, arg1: string | null, arg2: string | null) => {
      if (action === mod.constants.SQLITE_READ && arg1) {
        seen.add(arg1)
        if (arg2) columns.add(`${arg1}.${arg2}`)
      }
      return mod.constants.SQLITE_OK
    })
    db.prepare(select)
  } finally {
    db.close()
  }
  return { tables: [...seen].sort(), columns: [...columns].sort() }
}

/** The select text the guard compiled, without a trailing `;` (a line comment at its end is closed by the newline). */
function compiledBody(sourceSQL: string): string {
  return sourceSQL.replace(/[\s;]+$/u, "")
}

interface DryRunResult {
  /** createView step index -> the CREATE VIEW statement. */
  views: Map<number, string>
  /** G-4b: `table.column` pairs read by the views of this migration. */
  viewColumns: Set<string>
}

function viewError(index: number, view: string, e: unknown): DataToolError {
  if (isDataToolError(e) && e.code === "DATA_QUERY_UNAVAILABLE") return e
  const cause = isDataToolError(e) ? e.code : "sqlite"
  return new DataToolError("DATA_VIEW_INVALID", `step ${index + 1}: the select of ${view} is not valid: ${shortMessage(e)}`, { step: index, view, cause, sqlite: shortMessage(e) })
}

/**
 * Replays the file's schema in a new file of a private temp folder (no rows), then runs the plan's statements one at
 * a time; checks each view select on the guarded connection first. Refusals as in the module comment.
 */
function dryRun(db: SqliteDb, plan: PlannedStep[], tail: string[], scratchDir: string): DryRunResult {
  const dir = mkdtempSync(path.join(scratchDir, "swarm-migrate-"))
  const file = path.join(dir, "shadow.sqlite")
  const shadow = openSqlite(file)
  const views = new Map<number, string>()
  const viewColumns = new Set<string>()
  try {
    shadow.exec(`PRAGMA application_id = ${DATA_APPLICATION_ID}; PRAGMA foreign_keys = ON; PRAGMA trusted_schema = OFF;`)
    const schema = db.all<{ sql: string }>("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY rowid")
    for (const r of schema) shadow.exec(r.sql)
    for (const p of plan) {
      if (p.viewSelect) {
        const { view, select } = p.viewSelect
        let body: string
        let reads: string[]
        try {
          const guarded = openGuardedReadConnection(file)
          try {
            const statement = guarded.prepare(select)
            // One step on the empty copy: what the authorizer refuses only while running (pragma_* tables) is refused now.
            const it = statement.iterate()
            it.next()
            it.return?.()
            body = compiledBody(statement.sourceSQL)
          } finally {
            guarded.close()
          }
          const r = readsOf(file, body)
          reads = r.tables
          for (const c of r.columns) viewColumns.add(c)
        } catch (e) {
          throw viewError(p.index, view, e)
        }
        const raw = reads.filter((t) => viewMayRead(t) === "raw")
        if (raw.length > 0) {
          throw new DataToolError("DATA_VIEW_READS_RAW", `step ${p.index + 1}: view ${view} reads raw import tables (${raw.join(", ")}); map the columns to concepts and read ent_, rel_, attr_value or other views instead`, { step: p.index, view, tables: raw })
        }
        const other = reads.filter((t) => viewMayRead(t) === "no")
        if (other.length > 0) {
          throw new DataToolError("DATA_VIEW_INVALID", `step ${p.index + 1}: view ${view} reads ${other.join(", ")}; a view reads only ent_, rel_, attr_value, meta_concept and other v_ views`, { step: p.index, view, cause: "table", tables: other })
        }
        const statement = `CREATE VIEW "${view}" AS\n${body}\n;`
        try {
          shadow.exec(statement)
        } catch (e) {
          throw viewError(p.index, view, e)
        }
        views.set(p.index, statement)
        continue
      }
      // G-4b: a promote generates its demote from the schema as it is right now.
      p.beforeUp?.(shadow)
      for (const s of p.up) {
        try {
          shadow.exec(s)
        } catch (e) {
          throw new DataToolError("DATA_MIGRATION_FAILED", `step ${p.index + 1} (${p.step}) failed: ${shortMessage(e)}; nothing was applied`, { step: p.index, reason: "dry-run", sqlite: shortMessage(e) })
        }
      }
    }
    for (const s of tail) {
      try {
        shadow.exec(s)
      } catch (e) {
        throw new DataToolError("DATA_MIGRATION_FAILED", `the migration record could not be written: ${shortMessage(e)}; nothing was applied`, { reason: "dry-run", sqlite: shortMessage(e) })
      }
    }
    // G-4b: the generated down must run too (as the runner runs it: foreign keys off, foreign_key_check empty).
    shadow.exec("PRAGMA foreign_keys = OFF")
    for (const p of [...plan].reverse()) {
      for (const s of p.down) {
        if (/^\s*--/.test(s) && !s.includes("\n")) continue
        try {
          shadow.exec(s)
        } catch (e) {
          throw new DataToolError("DATA_MIGRATION_FAILED", `the generated reverse of step ${p.index + 1} (${p.step}) would fail: ${shortMessage(e)}; nothing was applied`, { step: p.index, reason: "down-dry-run", sqlite: shortMessage(e) })
        }
      }
    }
    const broken = shadow.all("PRAGMA foreign_key_check")
    if (broken.length > 0) throw new DataToolError("DATA_MIGRATION_FAILED", "the generated reverse would leave broken foreign keys; nothing was applied", { reason: "down-dry-run", broken: broken.length })
    return { views, viewColumns }
  } finally {
    shadow.close()
    rmSync(dir, { recursive: true, force: true })
  }
}

// ---- apply ----

/**
 * Apply one project migration (see the module comment). `db` is the file's writer connection, outside a transaction.
 * Refusals: `DATA_NAME_INVALID`, `DATA_NAME_ABBREVIATION`, `DATA_NAME_TAKEN`, `DATA_DESCRIPTION_MISSING`,
 * `DATA_CONCEPT_UNKNOWN`, `DATA_ENTITY_UNKNOWN`, `DATA_COLUMN_UNKNOWN`, `DATA_VIEW_INVALID`, `DATA_VIEW_READS_RAW`,
 * `DATA_QUERY_UNAVAILABLE`, `DATA_MIGRATION_FAILED`; nothing is written on any of them.
 */
export function applyProjectMigration(db: SqliteDb, p: DataPath, input: DataMigrationInput, ctx: MigrateContext): MigrateResult {
  const now = ctx.now ?? Date.now
  if (!input || typeof input !== "object") throw new DataToolError("DATA_MIGRATION_FAILED", "migration is {name, description, steps}", { reason: "input" })
  const active = activeMigrations(db)
  checkJournal(db, active)
  const state = readPlanState(db)
  try {
    checkName(input.name, state.abbreviations)
  } catch (e) {
    if (isDataToolError(e)) throw new DataToolError(e.code, `migration name: ${e.message}`, { ...e.details, field: "name" })
    throw e
  }
  const description = checkDescription(input.description, `migration ${input.name}`)
  if (!Array.isArray(input.steps) || input.steps.length < 1 || input.steps.length > MIGRATION_STEPS_MAX) {
    throw new DataToolError("DATA_MIGRATION_FAILED", `a migration has 1-${MIGRATION_STEPS_MAX} steps; nothing was applied`, { reason: "steps", max: MIGRATION_STEPS_MAX })
  }
  const n = (active.at(-1)?.seq ?? 0) + 1
  const id = `P${String(n).padStart(4, "0")}_${input.name}`
  if (!PROJECT_MIGRATION_ID_PATTERN.test(id)) throw new DataToolError("DATA_MIGRATION_FAILED", "the project database holds 9 999 migrations; no number is left", { reason: "number" })

  const at = iso(now())
  state.migration = { id, at }
  const plan = planSteps(state, input.steps)
  // G-4b: a promote with fewer than 2 sources needs a createView after it in this migration that reads its column.
  const lastView = Math.max(-1, ...plan.filter((s) => s.viewSelect).map((s) => s.index))
  const premature = (s: PlannedStep) =>
    new DataToolError(
      "DATA_PROMOTE_PREMATURE",
      `step ${s.index + 1}: concept ${s.promote!.concept} has values from ${s.promote!.sources} source(s); promote it when a second source confirms it, or in a migration whose createView reads ${s.promote!.table}.${s.promote!.column}`,
      { step: s.index, concept: s.promote!.concept, sources: s.promote!.sources },
    )
  for (const s of plan) if (s.promote?.needsViewRead && lastView < s.index) throw premature(s)
  const version = userVersion(db) + 1
  const metaRows = plan.flatMap((s) => (s.meta ? [s.meta] : []))
  // The record of the migration, written in the same transaction (literals through sqlString).
  const record = (up: string, down: string, loss: string | null) => [
    `INSERT INTO "meta_migration" ("id", "seq", "name", "description", "up_sql", "down_sql", "down_loss_sql", "sha256", "status", "mission", "mission_row", "created_at", "updated_at") VALUES (${[id, String(n), input.name, description, up, down].map((v, i) => (i === 1 ? v : sqlString(v))).join(", ")}, ${loss === null ? "NULL" : sqlString(loss)}, ${sqlString(migrationSha256(up, down, loss))}, 'active', ${sqlString(ctx.mission)}, ${sqlString(ctx.row)}, ${sqlString(at)}, ${sqlString(at)});`,
    ...metaRows.map(
      (m) => `INSERT INTO "meta_table" ("name", "kind", "description", "migration_id", "status", "mission", "mission_row", "created_at", "updated_at") VALUES (${[m.name, m.kind, m.description, id].map(sqlString).join(", ")}, 'active', ${sqlString(ctx.mission)}, ${sqlString(ctx.row)}, ${sqlString(at)}, ${sqlString(at)});`,
    ),
  ]
  // The dry run fixes each view's statement; then the up, down and loss SQL are final.
  const provisional = record("-", "-", null)
  const { views, viewColumns } = dryRun(db, plan, [`PRAGMA user_version = ${version};`, ...provisional], ctx.scratchDir ?? tmpdir())
  for (const s of plan) if (s.promote?.needsViewRead && !viewColumns.has(`${s.promote.table}.${s.promote.column}`)) throw premature(s)
  for (const [index, statement] of views) plan[index]!.up = [statement]
  const header = `-- project migration ${id} (studio_data_migrate)`
  const up = [header, ...plan.flatMap((s) => s.up), `PRAGMA user_version = ${version};`, ""].join("\n")
  const down = [`-- reverse of ${id} (generated)`, ...[...plan].reverse().flatMap((s) => s.down), `PRAGMA user_version = ${version - 1};`, ""].join("\n")
  const losses = plan.flatMap((s) => (s.loss ? [s.loss] : []))
  const loss = losses.length > 0 ? `SELECT ${losses.join(" + ")} AS n` : null
  const migration: Migration = { seq: PROJECT_MIGRATION_SEQ_BASE + n, id, sql: [up, ...record(up, down, loss)].join("\n"), foreignKeysOff: true }
  const catalogue = [...DATA_SYSTEM_MIGRATIONS, ...active.map((m) => asRunnerMigration(m)), migration]
  try {
    applyMigrations(db, { release: ctx.release, now }, [migration], catalogue)
  } catch (e) {
    throw mapRunnerError(e, id, "up")
  }
  const recorded = db.get<{ id: string }>(`SELECT "id" FROM "meta_migration" WHERE "id" = ? AND "status" = 'active'`, [id])
  if (!recorded) throw new DataToolError("DATA_MIGRATION_FAILED", `migration ${id} ran but its record is missing; check the file before the next change`, { id, reason: "not-recorded" })
  return { id, action: "applied", schemaVersion: userVersion(db), objects: metaRows.map((m) => m.name) }
}

// ---- backups ----

/** `backups/` under the data folder: created when absent; it must be a real folder whose real path is its own. */
function ensureBackupDir(p: DataPath): string {
  const dir = path.join(p.dir, BACKUP_DIR_NAME)
  const refuse = (why: string) => new DataToolError("DATA_MIGRATION_FAILED", `the backup folder cannot be used (${why}); nothing was reverted`, { reason: "backup", why })
  try {
    mkdirSync(dir)
  } catch (e) {
    if ((e as { code?: string }).code !== "EEXIST") throw refuse((e as { code?: string }).code ?? "mkdir")
  }
  const st = lstatSync(dir, { throwIfNoEntry: false })
  if (!st) throw refuse("missing")
  if (st.isSymbolicLink()) throw refuse("link")
  if (!st.isDirectory()) throw refuse("not a folder")
  if (realpathSync(dir) !== path.join(realpathSync(p.dir), BACKUP_DIR_NAME)) throw refuse("outside the data folder")
  return dir
}

/** The backup is a complete SQLite file of this project (header magic and application_id). */
function checkBackup(file: string): boolean {
  const head = Buffer.alloc(100)
  const fd = openSync(file, "r")
  try {
    if (readSync(fd, head, 0, 100, 0) < 100) return false
  } finally {
    closeSync(fd)
  }
  return head.subarray(0, 16).toString("latin1") === "SQLite format 3\u0000" && head.readUInt32BE(68) === DATA_APPLICATION_ID
}

/**
 * `VACUUM INTO` a temporary name in `backups/`, check it, rename it to `project-<id>.sqlite` (replacing an older backup
 * of the same id), then keep the newest `DATA_BACKUPS_KEPT`. Returns the absolute path. Refuses with
 * `DATA_MIGRATION_FAILED` (`reason: "backup"`) when any of it fails; the temporary file is removed.
 */
function writeBackup(db: SqliteDb, p: DataPath, id: string): string {
  const dir = ensureBackupDir(p)
  const target = path.join(dir, backupFileName(id))
  const existing = lstatSync(target, { throwIfNoEntry: false })
  if (existing && (existing.isSymbolicLink() || !existing.isFile())) {
    throw new DataToolError("DATA_MIGRATION_FAILED", "the backup name is taken by a link or folder; nothing was reverted", { reason: "backup", why: "target" })
  }
  const tmp = path.join(dir, `.${backupFileName(id)}.new-${randomBytes(6).toString("hex")}`)
  try {
    db.exec(`VACUUM INTO ${sqlString(tmp)}`)
    if (!checkBackup(tmp)) throw new Error("the backup file is incomplete")
    renameSync(tmp, target)
  } catch (e) {
    try {
      unlinkSync(tmp)
    } catch {
      // not written
    }
    if (isDataToolError(e)) throw e
    throw new DataToolError("DATA_MIGRATION_FAILED", `the backup before the revert could not be written (${shortMessage(e)}); nothing was reverted`, { reason: "backup", why: "write" })
  }
  pruneBackups(dir)
  return target
}

/** Keep the newest `DATA_BACKUPS_KEPT` backup files (regular files named `project-P<nnnn>_<name>.sqlite`). */
export function pruneBackups(dir: string, keep = DATA_BACKUPS_KEPT): string[] {
  const files = readdirSync(dir)
    .filter((f) => BACKUP_FILE.test(f))
    .map((f) => ({ f, st: lstatSync(path.join(dir, f)) }))
    .filter((x) => x.st.isFile() && !x.st.isSymbolicLink())
    .sort((a, b) => b.st.mtimeMs - a.st.mtimeMs || b.f.localeCompare(a.f))
  const removed: string[] = []
  for (const x of files.slice(keep)) {
    unlinkSync(path.join(dir, x.f))
    removed.push(x.f)
  }
  return removed
}

// ---- revert ----

/**
 * Revert the newest project migration (see the module comment). Refusals, nothing written: `DATA_REVERT_NOT_LATEST`
 * (`details.latest`), `DATA_REVERT_DATA_LOSS` (`details.rows`), `DATA_MIGRATION_FAILED` (`reason` `journal`,
 * `tampered`, `backup`, or a failing down step, rolled back).
 */
export function revertProjectMigration(db: SqliteDb, p: DataPath, input: DataRevertInput, ctx: MigrateContext): MigrateResult {
  const now = ctx.now ?? Date.now
  const id = input?.id
  const active = activeMigrations(db)
  checkJournal(db, active)
  const newest = active.at(-1)
  if (typeof id !== "string" || !newest || newest.id !== id) {
    throw new DataToolError("DATA_REVERT_NOT_LATEST", newest ? `only the newest migration can be reverted; the newest is ${newest.id}` : "no project migration is applied; there is nothing to revert", {
      id: typeof id === "string" ? id.slice(0, 60) : null,
      latest: newest?.id ?? null,
    })
  }
  if (migrationSha256(newest.up_sql, newest.down_sql, newest.down_loss_sql) !== newest.sha256) {
    throw new DataToolError("DATA_MIGRATION_FAILED", `the stored SQL of ${id} does not match its sha256 (edited outside the data tools); nothing was reverted`, { id, reason: "tampered" })
  }
  const rows = newest.down_loss_sql ? Number(db.get<{ n: number | bigint }>(newest.down_loss_sql)?.n ?? 0) : 0
  if (rows > 0 && input.acceptDataLoss !== true) {
    throw new DataToolError("DATA_REVERT_DATA_LOSS", `reverting ${id} discards ${rows} row(s); call again with acceptDataLoss: true after the person agreed (a backup is written first)`, { id, rows })
  }
  const backup = rows > 0 ? writeBackup(db, p, id) : undefined
  const at = sqlString(iso(now()))
  const retire = [
    `UPDATE "meta_table" SET "status" = 'obsolete', "updated_at" = ${at} WHERE "migration_id" = ${sqlString(id)} AND "status" = 'active';`,
    // C105: who reverted it (G-4a ISSUE G-4a-2).
    `UPDATE "meta_migration" SET "status" = 'obsolete', "updated_at" = ${at}, "reverted_mission" = ${sqlString(ctx.mission)}, "reverted_mission_row" = ${sqlString(ctx.row)}, "reverted_at" = ${at} WHERE "id" = ${sqlString(id)} AND "status" = 'active';`,
  ]
  const objects = db.all<{ name: string }>(`SELECT "name" FROM "meta_table" WHERE "migration_id" = ? AND "status" = 'active' ORDER BY "name"`, [id]).map((r) => r.name)
  const list = [...DATA_SYSTEM_MIGRATIONS, ...active.map((m) => (m.id === id ? asRunnerMigration(m, [m.down_sql, ...retire].join("\n")) : asRunnerMigration(m)))]
  let lost: number
  try {
    lost = revertMigration(db, { id, release: ctx.release, now, acceptDataLoss: input.acceptDataLoss === true }, list).dataLossRows
  } catch (e) {
    throw mapRunnerError(e, id, "down")
  }
  return {
    id,
    action: "reverted",
    schemaVersion: userVersion(db),
    ...(backup ? { backup: path.relative(p.projectDir, backup).split(path.sep).join("/") } : {}),
    ...(lost > 0 ? { rowsLost: lost } : {}),
    objects,
  }
}
