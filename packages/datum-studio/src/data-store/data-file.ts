/**
 * Swarm 1.3.7 group G row G-1a: opening the project database file (spec G 2.2; register rev 2 section 5 rows 1-3;
 * security R-G3, R-G7).
 *
 * Order on an existing file (nothing is written to a file that fails a step, and it is never repaired):
 *  1. lstat: the data file must be a regular file, not a link (`PATH_OUTSIDE_ROOT`); `-wal`, `-shm`, `-journal` must be
 *     absent or regular files (a link there would redirect SQLite's writes, R-G3).
 *  2. Header sniff before SQLite opens it: "SQLite format 3\0" and `application_id` (bytes 68-71, big-endian) equal to
 *     `DATA_APPLICATION_ID`, else `DATA_FILE_FOREIGN`. So a foreign file never gets a `-wal` or `-shm` from us.
 *  3. Open through the `#sqlite` seam; `trusted_schema = OFF` before the schema is read (R-G7: crafted views and
 *     triggers cannot call non-innocuous functions); defensive mode is the driver default (node:sqlite >= 24.14, the
 *     bun:sqlite build; G-0a probe P4/B4) and is asserted by the test.
 *  4. `application_id` again through SQLite, then `quick_check` must return exactly `ok`; a failure or a SQLite error
 *     (not a database, corrupt) is `DATA_FILE_FOREIGN`.
 *  5. `journal_mode = WAL` must return `wal`, else `DATA_FILE_INVALID`; then `synchronous = NORMAL`, `busy_timeout`,
 *     `foreign_keys = ON`. `user_version` is read as the data schema version (the system migrations of G-1b raise it).
 *
 * G-P2 (writer 2 of 2): `busy_timeout` is set before step 4, and `SQLITE_BUSY` in steps 4-5 (a file another program
 * holds past the timeout) is `DATA_BUSY`, not `DATA_FILE_FOREIGN`.
 *
 * 1.3.7 G-FIX3 (C120, ISSUE G-12b-1; R-G7): step 4b, after `quick_check` and before `journal_mode` (the first pragma
 * that can write): every object of `sqlite_master` must be one Swarm made (schema-check.ts `findForeignSchema`), else
 * `DATA_FILE_FOREIGN` with `details.reason = "schema"` and the file is left as it is. `PRAGMA schema_version` is read
 * before the check and returned as `schemaCookie`; the host re-checks on a write turn when it changed (data-host.ts).
 *
 * Create: the file is built under a random temporary name in the same folder (`application_id`, `user_version = 0`)
 * and moved into place with `link()`, which fails if anything exists at the fixed path, so a file there is never
 * overwritten; a race loser then opens the winner's file through the same checks.
 */
import { randomBytes } from "node:crypto"
import { closeSync, linkSync, lstatSync, openSync, readSync, unlinkSync } from "node:fs"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../store/driver-types.ts"
import { StoreError } from "../store/errors.ts"
import { DataToolError } from "./codes.ts"
import { DATA_APPLICATION_ID, DATA_BUSY_TIMEOUT_MS, DATA_PRAGMAS } from "./constants.ts"
import { DATA_SIDE_SUFFIXES, dataDirPresent, ensureDataDir, type DataPath } from "./data-path.ts"
import { findForeignSchema, foreignSchemaCounts, type ForeignSchema } from "./schema-check.ts"

export interface DataFileOptions {
  create: boolean
  /** Default `DATA_BUSY_TIMEOUT_MS` (register 5 #2); tests pass a short value. */
  busyTimeoutMs?: number
  /** Test seam only: the opener (defaults to `openSqlite` of `#sqlite`). */
  openDb?: (file: string) => SqliteDb
}

export interface OpenedDataFile {
  db: SqliteDb
  file: string
  created: boolean
  /** `PRAGMA user_version`: the data schema version. */
  schemaVersion: number
  /** G-FIX3: `PRAGMA schema_version` read before the schema check passed (the host re-checks when it changes). */
  schemaCookie: number
}

const SQLITE_MAGIC = Buffer.from("SQLite format 3\u0000", "latin1")

/** `SQLITE_BUSY` from either driver (node:sqlite errcode 5; bun:sqlite code "SQLITE_BUSY", errno 5). */
export function isSqliteBusy(e: unknown): boolean {
  const o = e as { code?: unknown; errcode?: unknown; errno?: unknown; message?: unknown } | null
  if (!o || typeof o !== "object") return false
  if (o.errcode === 5 || o.code === "SQLITE_BUSY" || (o.code === undefined && o.errno === 5)) return true
  return typeof o.message === "string" && /database is locked|SQLITE_BUSY/i.test(o.message)
}

/** G-P2: another program holds the file past `busy_timeout` (spec G line 324, R-G10). */
export function dataBusy(file: string, busyTimeoutMs: number): DataToolError {
  return new DataToolError("DATA_BUSY", `another program is writing the project database (waited ${busyTimeoutMs} ms); try again when it is done`, { path: file, busyTimeoutMs })
}

function foreign(p: DataPath, why: string): DataToolError {
  return new DataToolError("DATA_FILE_FOREIGN", `the file at ${p.file} is not this project's database (${why}); it is left as it is. Move it away or choose another project folder`, { path: p.file, reason: why })
}

/**
 * G-FIX3 (C120): the refusal for a schema with objects Swarm did not make. Details carry counts per object type only
 * (the names are another program's text); `reason` is `schema`.
 */
export function schemaForeign(file: string, f: ForeignSchema): DataToolError {
  const objects = foreignSchemaCounts(f)
  const list = Object.entries(objects)
    .map(([type, n]) => `${n} ${type}`)
    .join(", ")
  return new DataToolError(
    "DATA_FILE_FOREIGN",
    `the file at ${file} is not this project's database (schema: ${list} that no Swarm migration or import created; another program changed it); it is left as it is. Ask the person: restore a backup, or move it away and open the project again`,
    { path: file, reason: "schema", objects },
  )
}

/** G-FIX3: `PRAGMA schema_version` (SQLite's schema cookie; it changes with every schema change by any connection). */
export function schemaCookieOf(db: SqliteDb): number {
  return Number(pragmaValue(db, "PRAGMA schema_version") ?? 0)
}

/** Step 1: "missing" or "present"; throws on a link or a non-regular file. */
function lstatDataFile(p: DataPath): "missing" | "present" {
  for (const suffix of DATA_SIDE_SUFFIXES) {
    const side = lstatSync(`${p.file}${suffix}`, { throwIfNoEntry: false })
    if (side && (side.isSymbolicLink() || !side.isFile())) throw new StoreError("PATH_OUTSIDE_ROOT", `project.sqlite${suffix} is a link or not a regular file; it is not followed`, { path: `${p.file}${suffix}` })
  }
  const st = lstatSync(p.file, { throwIfNoEntry: false })
  if (!st) return "missing"
  if (st.isSymbolicLink()) throw new StoreError("PATH_OUTSIDE_ROOT", "project.sqlite is a symbolic link; it is not followed", { path: p.file })
  if (!st.isFile()) throw foreign(p, "not a regular file")
  return "present"
}

/** Step 2: read the 100-byte header without SQLite. */
function sniffHeader(p: DataPath): void {
  const head = Buffer.alloc(100)
  const fd = openSync(p.file, "r")
  let got = 0
  try {
    got = readSync(fd, head, 0, 100, 0)
  } finally {
    closeSync(fd)
  }
  if (got < 100 || !head.subarray(0, 16).equals(SQLITE_MAGIC)) throw foreign(p, "not a SQLite database")
  if (head.readUInt32BE(68) !== DATA_APPLICATION_ID) throw foreign(p, "application_id differs")
}

function pragmaValue(db: SqliteDb, sql: string): unknown {
  const row = db.get<Record<string, unknown>>(sql)
  return row ? Object.values(row)[0] : undefined
}

/** Create the file under a temporary name and link it into place; false when something already sits there. */
function createDataFile(p: DataPath, openDb: (file: string) => SqliteDb): boolean {
  const tmp = `${p.file}.new-${process.pid}-${randomBytes(8).toString("hex")}`
  try {
    if (lstatSync(tmp, { throwIfNoEntry: false })) throw new StoreError("PROJECT_UNWRITABLE", "the temporary data file name is taken", { path: tmp })
    const db = openDb(tmp)
    try {
      db.exec(`PRAGMA application_id = ${DATA_APPLICATION_ID}; PRAGMA user_version = 0;`)
    } finally {
      db.close()
    }
    try {
      linkSync(tmp, p.file)
      return true
    } catch (e) {
      if ((e as { code?: string }).code === "EEXIST") return false
      throw new StoreError("PROJECT_UNWRITABLE", `${(e as { code?: string }).code ?? "UNKNOWN"}: cannot create the project database`, { path: p.file })
    }
  } finally {
    for (const f of [tmp, `${tmp}-journal`, `${tmp}-wal`, `${tmp}-shm`]) {
      try {
        unlinkSync(f)
      } catch {
        // absent
      }
    }
  }
}

/**
 * Open (or with `create`, create) the project database at `p`. `{ missing: true }` when there is no file and no
 * `create` (G-1c turns it into `DATA_DB_MISSING`). Throws `DataToolError` DATA_FILE_FOREIGN / DATA_FILE_INVALID or
 * `StoreError` PATH_OUTSIDE_ROOT / PROJECT_UNWRITABLE.
 */
export function openDataFile(p: DataPath, opts: DataFileOptions): OpenedDataFile | { missing: true } {
  const openDb = opts.openDb ?? ((file: string) => openSqlite(file))
  let created = false
  if (!(opts.create ? ensureDataDir(p) : dataDirPresent(p))) return { missing: true }
  if (lstatDataFile(p) === "missing") {
    if (!opts.create) return { missing: true }
    created = createDataFile(p, openDb)
    if (lstatDataFile(p) === "missing") throw new StoreError("PROJECT_UNWRITABLE", "the project database could not be created", { path: p.file })
  }
  sniffHeader(p)
  let db: SqliteDb
  try {
    db = openDb(p.file)
  } catch (e) {
    throw foreign(p, "SQLite cannot open it")
  }
  const busy = Math.trunc(opts.busyTimeoutMs ?? DATA_BUSY_TIMEOUT_MS)
  try {
    // G-P2: busy_timeout first, so a file another program holds (exclusive locking mode, a long write) is waited for
    // and then reported DATA_BUSY, never mistaken for a damaged or foreign file.
    db.exec(`PRAGMA busy_timeout = ${busy}; PRAGMA trusted_schema = ${DATA_PRAGMAS.trustedSchema ? "ON" : "OFF"}`)
    let check: unknown[]
    try {
      if (Number(pragmaValue(db, "PRAGMA application_id")) !== DATA_APPLICATION_ID) throw foreign(p, "application_id differs")
      check = db.all<Record<string, unknown>>("PRAGMA quick_check").map((r) => Object.values(r)[0])
    } catch (e) {
      if (e instanceof DataToolError) throw e
      if (isSqliteBusy(e)) throw dataBusy(p.file, busy)
      throw foreign(p, "SQLite reports it damaged")
    }
    if (check.length !== 1 || check[0] !== "ok") throw foreign(p, "quick_check failed")
    // G-FIX3 (C120): step 4b, the schema holds only Swarm's objects; nothing has been written to the file yet.
    let schemaCookie: number
    try {
      schemaCookie = schemaCookieOf(db)
      const f = findForeignSchema(db)
      if (f) throw schemaForeign(p.file, f)
    } catch (e) {
      if (e instanceof DataToolError) throw e
      if (isSqliteBusy(e)) throw dataBusy(p.file, busy)
      throw foreign(p, "SQLite reports it damaged")
    }
    let mode: string | undefined
    try {
      mode = db.get<{ journal_mode: string }>("PRAGMA journal_mode = WAL")?.journal_mode
    } catch (e) {
      if (isSqliteBusy(e)) throw dataBusy(p.file, busy)
      throw e
    }
    if (mode !== DATA_PRAGMAS.journalMode) throw new DataToolError("DATA_FILE_INVALID", `journal_mode is ${String(mode)}, expected wal; the project database cannot be used in this folder`, { path: p.file, journalMode: mode ?? null })
    db.exec(`PRAGMA synchronous = ${DATA_PRAGMAS.synchronous}; PRAGMA busy_timeout = ${busy}; PRAGMA foreign_keys = ${DATA_PRAGMAS.foreignKeys ? "ON" : "OFF"}; PRAGMA recursive_triggers = ON;`) // 1.3.7 G-1b request (C98): INSERT OR REPLACE must fire the no-DELETE triggers
    if (Number(pragmaValue(db, "PRAGMA trusted_schema")) !== 0 || Number(pragmaValue(db, "PRAGMA foreign_keys")) !== 1 || Number(pragmaValue(db, "PRAGMA recursive_triggers")) !== 1) throw new DataToolError("DATA_FILE_INVALID", "the connection pragmas did not take effect", { path: p.file })
    const schemaVersion = Number(pragmaValue(db, "PRAGMA user_version") ?? 0)
    return { db, file: p.file, created, schemaVersion, schemaCookie }
  } catch (e) {
    db.close()
    throw e
  }
}
