/**
 * Swarm 1.3.7 group G row G-1a: one handle and one write queue per data file in the host process (spec G 2.2 "Serial
 * writes", "Close"; register rev 2 section 5 rows 2 and 4; security R-G10).
 *
 * - Handles are keyed by the data file path (`DataPath.file`), so every mission whose project folder is the same
 *   shares one connection and one queue; the missions seen on a handle are kept for G-P2 (drop on a move).
 * - `write` runs one job per queue turn as exactly one `BEGIN IMMEDIATE ... COMMIT` (ROLLBACK on any error), then
 *   `wal_checkpoint(TRUNCATE)` so the main file is complete and newer than the row start (F1R file evidence). A
 *   checkpoint blocked by a reader is reported `checkpointed: false`; G-P2 retries it when the queue is next idle.
 * - Another writer (a second process, the person's own SQLite app) holding the lock past `busy_timeout` gives
 *   `SQLITE_BUSY`, which becomes `DATA_BUSY`; nothing of the job is written.
 * - Log lines carry codes, counts and paths, never SQL text or values (R-G11).
 *
 * G-P2 is the second writer of this file (delta P P-4, P-5, P-7; register rev 2 section 5 row 4, constant #44):
 * - Per-call path: `openMission`, `writeMission`, `readMission` resolve mission -> `project_dir` -> data file on every
 *   call (`dataPathForMission`); no path is cached. After `studio_mission_place` moved a mission into a group, its next
 *   call opens the group's file through the normal checks and never writes the origin.
 * - Per-mission drop: each mission is bound to the file it last used. When a call resolves to another file, the
 *   mission leaves the old handle; that handle (and its queue) is closed once no mission is left on it and its queue
 *   is idle, so the origin stays open for the missions that still use it. Jobs queued before the move finish there.
 * - Idle close: a handle unused for `DATA_HANDLE_IDLE_MS` is checkpointed and closed; the next call reopens it.
 * - Idle checkpoint retry: a write whose `wal_checkpoint(TRUNCATE)` a reader blocked marks the file; when its queue is
 *   idle the checkpoint is retried without waiting (`busy_timeout` 0 for that one statement), and again every
 *   `checkpointRetryMs` until it resets the WAL or the handle closes. A quiet file thus returns to an empty WAL without
 *   another write, which G-P1's quiet-file proof needs (delta P P-4).
 *
 * 1.3.7 G-FIX3 (C120; ISSUE G-12b-1, G-12b-2):
 * - Schema guard on a kept handle: each handle keeps the `PRAGMA schema_version` its schema was last checked at. A
 *   `write` turn compares it right after `BEGIN IMMEDIATE` (the write lock is held, so nothing changes between check
 *   and job); an `exclusive` turn before its job. When it changed (another program, or a turn of ours that changed
 *   the schema), schema-check.ts runs again; a foreign object is `DATA_FILE_FOREIGN` reason `schema`, rolled back,
 *   nothing written. A `write` stores the cookie of its own schema before COMMIT; an `exclusive` turn leaves it stale.
 * - SQLite errors in a turn: a driver error (not a refusal code of ours) is logged at error (code, stack frames, the
 *   statement kind) and becomes `DATA_FILE_INVALID` with `details.statement` (the first keyword of the statement that
 *   failed: insert, update, create, ...; never its text). Busy stays `DATA_BUSY`.
 *
 * 1.3.7 G-V5 (ISSUE G13-1, R-G11): log lines of a failing open, write or exclusive turn.
 * - A refusal (a coded `DataToolError` / `StoreError`: expected, the agent or the person acts on it) is logged at
 *   `warn` with its code, the numbers of its details (`counts`) and the data file relative to the project folder;
 *   never its message (it may name the file or the agent's words), never the absolute path. The no-DELETE trigger's
 *   refusal is one of these.
 * - A SQLite driver error that is not ours stays `error`, with the statement kind; the logged error keeps SQLite's
 *   message only when it is value-free (`sqliteLogError`), otherwise the message is withheld. A bug stays `error`
 *   with the error itself.
 */
import path from "node:path"
import type { SqliteDb } from "../store/driver-types.ts"
import { isStoreError } from "../store/errors.ts"
import { DataToolError, isDataToolError } from "./codes.ts"
import { DATA_BUSY_TIMEOUT_MS, DATA_HANDLE_IDLE_MS } from "./constants.ts"
import { dataBusy, isSqliteBusy, openDataFile, schemaCookieOf, schemaForeign, type DataFileOptions, type OpenedDataFile } from "./data-file.ts"
import { dataPathForMission, type DataPath, type MissionPathDeps } from "./data-path.ts"
import { findForeignSchema } from "./schema-check.ts"
import { NO_DELETE_TEXT } from "./schema-contract.ts"

export { isSqliteBusy }

/** G-FIX3: statement kinds a `DATA_FILE_INVALID` may name (`details.statement`); anything else is `other`. */
const STATEMENT_KINDS = new Set(["select", "insert", "update", "delete", "replace", "create", "drop", "alter", "pragma", "begin", "commit", "rollback", "savepoint", "release", "with", "vacuum"])

/** G-FIX3: the first keyword of `sql` after comments, lower case, from `STATEMENT_KINDS` (never the text itself). */
/** @internal test seam */
export function statementKind(sql: string): string {
  let s = typeof sql === "string" ? sql : ""
  for (;;) {
    s = s.trimStart()
    if (s.startsWith("--")) {
      const i = s.indexOf("\n")
      s = i < 0 ? "" : s.slice(i + 1)
    } else if (s.startsWith("/*")) {
      const i = s.indexOf("*/")
      s = i < 0 ? "" : s.slice(i + 2)
    } else break
  }
  const w = /^[A-Za-z]+/.exec(s)?.[0]?.toLowerCase() ?? ""
  return STATEMENT_KINDS.has(w) ? w : "other"
}

/** G-FIX3: an error raised by the SQLite driver (node:sqlite `ERR_SQLITE_ERROR`, bun:sqlite `SQLiteError`). */
function isSqliteDriverError(e: unknown): boolean {
  if (!(e instanceof Error) || isDataToolError(e) || isStoreError(e)) return false
  const code = (e as { code?: unknown }).code
  return code === "ERR_SQLITE_ERROR" || e.name === "SQLiteError" || (typeof code === "string" && code.startsWith("SQLITE_"))
}

/** G-V5 (G13-1): the data file of `p` for a log line, relative to its project folder (R-G11: never absolute). */
function logFile(p: DataPath): string {
  const rel = path.relative(p.projectDir, p.file)
  return rel && !rel.startsWith("..") && !path.isAbsolute(rel) ? rel.split(path.sep).join("/") : path.basename(p.file)
}

/** G-V5 (G13-1): the numbers of a refusal's details (a number, or a map of numbers such as `objects`); no text. */
function countsOf(e: unknown): Record<string, unknown> | undefined {
  const details = (e as { details?: unknown }).details
  if (!details || typeof details !== "object") return undefined
  const out: Record<string, unknown> = {}
  const isCount = (v: unknown) => typeof v === "number" && Number.isFinite(v)
  for (const [k, v] of Object.entries(details as Record<string, unknown>)) {
    if (isCount(v)) out[k] = v
    else if (v && typeof v === "object" && !Array.isArray(v) && Object.values(v).length > 0 && Object.values(v).every(isCount)) out[k] = { ...(v as Record<string, number>) }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

/**
 * SQLite messages that carry no SQL text and no values: constraint kinds with `table.column` names, missing objects,
 * file states. Any other message (a syntax error quotes the SQL near it; a CHECK names its expression) is withheld.
 */
const VALUE_FREE_SQLITE_MESSAGE =
  /^(?:(?:UNIQUE|NOT NULL) constraint failed: [a-z][a-z0-9_]*\.[a-z][a-z0-9_]*(?:, [a-z][a-z0-9_]*\.[a-z][a-z0-9_]*)*|FOREIGN KEY constraint failed|no such (?:table|column): [a-z][a-z0-9_.]*|database is locked|database disk image is malformed|disk I\/O error|attempt to write a readonly database|database or disk is full)$/

/** G-V5 (G13-1): the SQLite driver error as logged: its code and stack frames; its message only when value-free. */
function sqliteLogError(e: unknown): Error {
  const raw = e as { name?: unknown; message?: unknown; stack?: unknown; code?: unknown; errcode?: unknown; errstr?: unknown }
  const code = typeof raw.code === "string" && raw.code.startsWith("SQLITE_") ? raw.code : typeof raw.errstr === "string" ? raw.errstr : typeof raw.code === "string" ? raw.code : undefined
  const message = String(raw.message ?? "")
  const shown = VALUE_FREE_SQLITE_MESSAGE.test(message) ? message : `SQLite error${code ? ` ${code}` : ""}${typeof raw.errcode === "number" ? ` (${raw.errcode})` : ""}; message withheld: it may hold SQL text or values`
  const out = new Error(shown)
  out.name = typeof raw.name === "string" ? raw.name : "SQLiteError"
  const frames = String(raw.stack ?? "")
    .split("\n")
    .filter((l) => /^\s+at /.test(l))
  out.stack = [`${out.name}: ${shown}`, ...frames].join("\n")
  if (code !== undefined) (out as { code?: string }).code = code
  return out
}

/** G-FIX3: the job's view of the handle, noting the kind of each statement before it runs. */
function tracked(db: SqliteDb, last: { kind: string }): SqliteDb {
  return {
    driver: db.driver,
    exec(sql) {
      last.kind = statementKind(sql)
      db.exec(sql)
    },
    run(sql, params) {
      last.kind = statementKind(sql)
      return db.run(sql, params)
    },
    get<T>(sql: string, params?: Parameters<SqliteDb["get"]>[1]) {
      last.kind = statementKind(sql)
      return db.get<T>(sql, params)
    },
    all<T>(sql: string, params?: Parameters<SqliteDb["all"]>[1]) {
      last.kind = statementKind(sql)
      return db.all<T>(sql, params)
    },
    close() {
      db.close()
    },
  }
}

/**
 * G-FIX3 (ISSUE G-12b-2): a SQLite error inside a data write, named; the message carries no SQL text or values. The
 * one SQLite text passed on is the refusal of Swarm's own no-DELETE trigger (R-G8; the schema guard makes sure a
 * trigger that fires is the generated one), with `details.trigger = "no-delete"` and the table.
 */
function sqliteRefusal(file: string, statement: string, turn: "write" | "exclusive", e: unknown): DataToolError {
  const tail = turn === "write" ? "nothing of this call was written" : "the open transaction of this call was rolled back"
  const own = NO_DELETE_TEXT.exec(String((e as { message?: unknown })?.message ?? ""))
  if (own) {
    return new DataToolError("DATA_FILE_INVALID", `the project database refused a ${statement} statement of this call: ${own[0]} (${tail})`, { path: file, statement, trigger: "no-delete", table: own[1] })
  }
  return new DataToolError("DATA_FILE_INVALID", `the project database refused a ${statement} statement of this call (${tail}); the file may have been changed by another program. The detail is in the host log; ask the person before trying again`, {
    path: file,
    statement,
  })
}

type DataLogLevel = "error" | "warn" | "info"
/** Same shape as the store's emitter (`StudioStore.emit`): the host wires it to its persistent log. */
export type DataLogger = (level: DataLogLevel, source: string, err: unknown, context: Record<string, unknown>) => void

interface DataHostOptions {
  /** Default `DATA_BUSY_TIMEOUT_MS`. */
  busyTimeoutMs?: number
  log?: DataLogger
  /** Test seam only (see `DataFileOptions.openDb`). */
  openDb?: DataFileOptions["openDb"]
  /** G-P2: an unused handle is closed after this. Default `DATA_HANDLE_IDLE_MS`. */
  idleMs?: number
  /** G-P2: interval of the idle checkpoint retry while a reader keeps the WAL. Default `DATA_BUSY_TIMEOUT_MS`. */
  checkpointRetryMs?: number
}

type Timer = ReturnType<typeof setTimeout>
/** Timers of the host never keep the process alive. */
function later(ms: number, fn: () => void): Timer {
  const t = setTimeout(fn, ms)
  ;(t as { unref?: () => void }).unref?.()
  return t
}

/** One serial queue: each job starts after the previous one settled. */
class FileQueue {
  private tail: Promise<unknown> = Promise.resolve()
  private count = 0
  get pending(): number {
    return this.count
  }
  run<T>(job: () => T | Promise<T>): Promise<T> {
    this.count++
    const p = this.tail.then(job, job)
    this.tail = p.then(
      () => {
        this.count--
      },
      () => {
        this.count--
      },
    )
    return p
  }
  idle(): Promise<void> {
    return this.tail.then(() => undefined)
  }
}

interface Handle {
  db: SqliteDb
  queue: FileQueue
  missions: Set<string>
  /** G-P2: last open, read or write (ms). */
  lastUsed: number
  idleTimer?: Timer
  /** G-P2: the last checkpoint did not reset the WAL; retried when the queue is idle. */
  checkpointDue: boolean
  retryTimer?: Timer
  /** G-FIX3: `PRAGMA schema_version` at the last passed schema check; undefined = check on the next turn. */
  schemaCookie?: number
}

interface DataOpenResult {
  file: string
  created: boolean
  schemaVersion: number
}

interface DataWriteResult<T> {
  value: T
  /** False when a reader kept `wal_checkpoint(TRUNCATE)` from resetting the WAL. */
  checkpointed: boolean
}

/** Context of a call, for the handle's mission set and the log (never values). */
interface DataCallContext {
  mission?: string
  row?: string
}

export class DataStoreHost {
  private readonly handles = new Map<string, Handle>()
  private readonly busyTimeoutMs: number
  private readonly log: DataLogger
  private readonly openDb: DataFileOptions["openDb"]
  private readonly idleMs: number
  private readonly checkpointRetryMs: number
  /** G-P2: the data file each mission used last (absolute real path). */
  private readonly missionFile = new Map<string, string>()
  /** G-P2: closes started by a rebind or the idle timer, awaited by `settled`. */
  private readonly closing = new Set<Promise<void>>()

  constructor(opts: DataHostOptions = {}) {
    this.busyTimeoutMs = opts.busyTimeoutMs ?? DATA_BUSY_TIMEOUT_MS
    this.log = opts.log ?? (() => {})
    this.openDb = opts.openDb
    this.idleMs = opts.idleMs ?? DATA_HANDLE_IDLE_MS
    this.checkpointRetryMs = opts.checkpointRetryMs ?? DATA_BUSY_TIMEOUT_MS
  }

  // ---- G-P2: per-call path, per-mission binding, idle close, idle checkpoint retry ----

  /** The data path of `mission`, resolved from its stored `project_dir` on every call (never cached). */
  pathFor(mission: string, deps: MissionPathDeps): DataPath {
    return dataPathForMission(mission, deps)
  }

  /** The data file `mission` used last, if any. */
  fileOf(mission: string): string | undefined {
    return this.missionFile.get(mission)
  }

  /** True while the last checkpoint of `file` left the WAL in place. */
  checkpointDue(file: string): boolean {
    return this.handles.get(file)?.checkpointDue ?? false
  }

  /** Resolves when every close started by a rebind or the idle timer has finished. */
  async settled(): Promise<void> {
    while (this.closing.size) await Promise.all([...this.closing])
  }

  private track(p: Promise<void>): void {
    const q = p.catch((e) => this.emit("warn", "DataStoreHost.close", e, {})).finally(() => this.closing.delete(q))
    this.closing.add(q)
  }

  /**
   * Bind `mission` to `file`. When it was bound to another file (the project folder moved), it leaves that handle;
   * the old handle is closed once no mission is left on it (after its queue is idle). The origin stays open for others.
   */
  private bind(mission: string | undefined, file: string): void {
    if (!mission) return
    const prev = this.missionFile.get(mission)
    if (prev !== undefined && prev !== file) {
      const old = this.handles.get(prev)
      if (old) {
        old.missions.delete(mission)
        if (old.missions.size === 0) this.track(this.close(prev))
      }
      this.emit("info", "DataStoreHost.rebind", null, { mission, from: prev, to: file, originOpen: !!old && old.missions.size > 0 })
    }
    this.missionFile.set(mission, file)
    this.handles.get(file)?.missions.add(mission)
  }

  /** Detach `mission` from its handle (closed when no mission is left on it). */
  async dropMission(mission: string): Promise<void> {
    const file = this.missionFile.get(mission)
    this.missionFile.delete(mission)
    if (file === undefined) return
    const h = this.handles.get(file)
    if (!h) return
    h.missions.delete(mission)
    if (h.missions.size === 0) await this.close(file)
  }

  /** Mark `file` used and (re)arm its idle close. */
  private touch(file: string): void {
    const h = this.handles.get(file)
    if (!h) return
    h.lastUsed = Date.now()
    if (h.idleTimer) return
    const check = () => {
      if (this.handles.get(file) !== h) return
      h.idleTimer = undefined
      const rest = h.lastUsed + this.idleMs - Date.now()
      if (h.queue.pending > 0 || rest > 0) {
        h.idleTimer = later(Math.max(rest, 1), check)
        return
      }
      this.emit("info", "DataStoreHost.idleClose", null, { file, idleMs: this.idleMs })
      this.track(this.close(file))
    }
    h.idleTimer = later(this.idleMs, check)
  }

  /** After a queue turn: retry a due checkpoint when the queue is idle, and keep retrying while a reader holds it. */
  private afterTurn(file: string): void {
    const h = this.handles.get(file)
    if (!h) return
    this.touch(file)
    if (!h.checkpointDue || h.queue.pending > 0) return
    if (this.retryCheckpoint(file)) return
    if (h.retryTimer) return
    const again = () => {
      h.retryTimer = undefined
      if (this.handles.get(file) !== h || !h.checkpointDue) return
      // A queued write checkpoints itself and calls afterTurn when it settles.
      if (h.queue.pending > 0) return
      if (!this.retryCheckpoint(file)) h.retryTimer = later(this.checkpointRetryMs, again)
    }
    h.retryTimer = later(this.checkpointRetryMs, again)
  }

  /**
   * One checkpoint attempt that never waits: `busy_timeout` is 0 for the statement and restored after it. True when
   * the WAL was reset (the due mark is then cleared). Called only while the file's queue is idle.
   */
  retryCheckpoint(file: string): boolean {
    const h = this.handles.get(file)
    if (!h) return false
    if (h.queue.pending > 0) return false
    let done = false
    try {
      h.db.exec("PRAGMA busy_timeout = 0")
      const r = h.db.get<{ busy: number }>("PRAGMA wal_checkpoint(TRUNCATE)")
      done = Number(r?.busy) === 0
    } catch (e) {
      if (!isSqliteBusy(e)) this.emit("warn", "DataStoreHost.retryCheckpoint", e, { file })
    } finally {
      try {
        h.db.exec(`PRAGMA busy_timeout = ${Math.trunc(this.busyTimeoutMs)}`)
      } catch (e) {
        this.emit("warn", "DataStoreHost.retryCheckpoint", e, { file, restore: "busy_timeout" })
      }
    }
    if (done) {
      const was = h.checkpointDue
      h.checkpointDue = false
      if (h.retryTimer) clearTimeout(h.retryTimer)
      h.retryTimer = undefined
      if (was) this.emit("info", "DataStoreHost.retryCheckpoint", null, { file, checkpointed: true })
    }
    return done
  }

  /** Make sure the file of `p` has a handle; a missing file is `DATA_DB_MISSING` (only `studio_data_open` creates). */
  private ensureOpen(p: DataPath, mission: string, busyTimeoutMs?: number): void {
    if (this.handles.has(p.file)) return
    const r = this.open(p, { create: false, ...(busyTimeoutMs !== undefined ? { busyTimeoutMs } : {}) }, { mission })
    if ("missing" in r) throw new DataToolError("DATA_DB_MISSING", "this project folder has no project database yet; call studio_data_open with create true first", { path: p.file, mission })
  }

  /** `open` on the mission's current path (resolved now). */
  openMission(mission: string, deps: MissionPathDeps, o: { create: boolean }): DataOpenResult | { missing: true } {
    return this.open(this.pathFor(mission, deps), o, { mission })
  }

  /** `write` on the mission's current path (resolved now; opened when it has no handle yet). */
  writeMission<T>(mission: string, deps: MissionPathDeps, job: (db: SqliteDb) => T, ctx: Omit<DataCallContext, "mission"> = {}): Promise<DataWriteResult<T>> {
    try {
      const p = this.pathFor(mission, deps)
      this.ensureOpen(p, mission)
      return this.write(p, job, { ...ctx, mission })
    } catch (e) {
      return Promise.reject(e)
    }
  }

  /**
   * `read` on the mission's current path (resolved now; opened when it has no handle yet).
   * 1.3.7 G-10a (C101): `busyTimeoutMs` bounds the wait on a file another program holds, for the open and for this one
   * read (`SQLITE_BUSY` -> `DATA_BUSY`); the handle's own `busy_timeout` is restored afterwards. Default: unchanged.
   */
  readMission<T>(mission: string, deps: MissionPathDeps, fn: (db: SqliteDb) => T, o: { busyTimeoutMs?: number } = {}): T {
    const p = this.pathFor(mission, deps)
    this.ensureOpen(p, mission, o.busyTimeoutMs)
    this.bind(mission, p.file)
    if (o.busyTimeoutMs === undefined) return this.read(p, fn)
    const h = this.handle(p)
    h.db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.trunc(o.busyTimeoutMs))}`)
    try {
      return this.read(p, fn)
    } catch (e) {
      if (isSqliteBusy(e)) throw dataBusy(p.file, o.busyTimeoutMs)
      throw e
    } finally {
      try {
        h.db.exec(`PRAGMA busy_timeout = ${Math.trunc(this.busyTimeoutMs)}`)
      } catch (e) {
        this.emit("warn", "DataStoreHost.readMission", e, { file: logFile(p), restore: "busy_timeout" })
      }
    }
  }

  get handleCount(): number {
    return this.handles.size
  }

  /** Files with an open handle (G-P2 and the tests). */
  files(): string[] {
    return [...this.handles.keys()]
  }

  /** The missions that used the handle of `file`. */
  missionsOf(file: string): string[] {
    return [...(this.handles.get(file)?.missions ?? [])]
  }

  /** Jobs queued or running on `file`. */
  pending(file: string): number {
    return this.handles.get(file)?.queue.pending ?? 0
  }

  private emit(level: DataLogLevel, source: string, err: unknown, context: Record<string, unknown>): void {
    try {
      this.log(level, source, err, context)
    } catch {
      // a failing logger never fails a data call
    }
  }

  private refusal(source: string, e: unknown, context: Record<string, unknown>): void {
    if (!isDataToolError(e) && !isStoreError(e)) {
      // a bug, not a refusal: the error keeps its message and stack
      this.emit("error", source, e, { ...context, code: "UNEXPECTED" })
      return
    }
    // G-V5 (G13-1): an expected refusal, by code and counts only (its message may name the file or the agent's words)
    const counts = countsOf(e)
    this.emit("warn", source, null, { ...context, code: e.code, ...(counts ? { counts } : {}) })
  }

  /** G-FIX3 / G-V5: a SQLite driver error of a turn; the no-DELETE refusal is a refusal, any other stays an error. */
  private sqliteFailure(source: string, p: DataPath, turn: "write" | "exclusive", statement: string, e: unknown, context: Record<string, unknown>): DataToolError {
    const named = sqliteRefusal(p.file, statement, turn, e)
    if (named.details.trigger === "no-delete") this.refusal(source, named, { ...context, statement })
    else this.emit("error", source, sqliteLogError(e), { ...context, statement })
    return named
  }

  /**
   * Open or create the data file of `p` and keep the handle. An existing handle is reused (its file is re-checked
   * only when it is opened again after a close). `{ missing: true }` when there is no file and no `create`.
   */
  open(p: DataPath, o: { create: boolean; busyTimeoutMs?: number }, ctx: DataCallContext = {}): DataOpenResult | { missing: true } {
    const have = this.handles.get(p.file)
    if (have) {
      this.bind(ctx.mission, p.file)
      this.touch(p.file)
      const v = have.db.get<{ user_version: number }>("PRAGMA user_version")?.user_version ?? 0
      return { file: p.file, created: false, schemaVersion: Number(v) }
    }
    let r: OpenedDataFile | { missing: true }
    try {
      r = openDataFile(p, { create: o.create, busyTimeoutMs: o.busyTimeoutMs ?? this.busyTimeoutMs, openDb: this.openDb })
    } catch (e) {
      this.refusal("DataStoreHost.open", e, { file: logFile(p), mission: ctx.mission ?? null, create: o.create })
      throw e
    }
    if ("missing" in r) return r
    // G-10a (C101): a short open wait is for this call only; the kept handle waits the host's busy_timeout.
    if (o.busyTimeoutMs !== undefined) {
      try {
        r.db.exec(`PRAGMA busy_timeout = ${Math.trunc(this.busyTimeoutMs)}`)
      } catch (e) {
        r.db.close()
        this.refusal("DataStoreHost.open", e, { file: logFile(p), mission: ctx.mission ?? null, restore: "busy_timeout" })
        throw e
      }
    }
    this.handles.set(p.file, { db: r.db, queue: new FileQueue(), missions: new Set(ctx.mission ? [ctx.mission] : []), lastUsed: Date.now(), checkpointDue: false, schemaCookie: r.schemaCookie })
    this.bind(ctx.mission, p.file)
    this.touch(p.file)
    this.emit("info", "DataStoreHost.open", null, { file: p.file, mission: ctx.mission ?? null, created: r.created, schemaVersion: r.schemaVersion, driver: r.db.driver })
    return { file: r.file, created: r.created, schemaVersion: r.schemaVersion }
  }

  private handle(p: DataPath): Handle {
    const h = this.handles.get(p.file)
    if (!h) throw new Error(`G-1a: the data file ${p.file} is not open; call open first`)
    return h
  }

  /**
   * Queue one write job on the file of `p`: one `BEGIN IMMEDIATE ... COMMIT`, then `wal_checkpoint(TRUNCATE)`.
   * `SQLITE_BUSY` (another writer past `busy_timeout`) -> `DATA_BUSY`; any other error rolls back and is rethrown.
   */
  write<T>(p: DataPath, job: (db: SqliteDb) => T, ctx: DataCallContext = {}): Promise<DataWriteResult<T>> {
    const h = this.handle(p)
    this.bind(ctx.mission, p.file)
    this.touch(p.file)
    const turn = h.queue.run(() => {
      const t0 = Date.now()
      let value: T
      let begun = false
      const last = { kind: "begin" }
      try {
        h.db.exec("BEGIN IMMEDIATE")
        begun = true
        // G-FIX3: the schema is re-checked under the write lock when another connection (or a turn) changed it.
        last.kind = "select"
        this.guardSchema(h, p)
        value = job(tracked(h.db, last))
        last.kind = "pragma"
        h.schemaCookie = schemaCookieOf(h.db)
        last.kind = "commit"
        h.db.exec("COMMIT")
        begun = false
      } catch (e) {
        if (begun) {
          try {
            h.db.exec("ROLLBACK")
          } catch {
            // SQLite already rolled the transaction back
          }
        }
        const context = { file: logFile(p), mission: ctx.mission ?? null, row: ctx.row ?? null, waitedMs: Date.now() - t0 }
        if (isSqliteBusy(e)) {
          const busy = dataBusy(p.file, this.busyTimeoutMs)
          this.refusal("DataStoreHost.write", busy, context)
          throw busy
        }
        // G-FIX3 (ISSUE G-12b-2): a SQLite error is answered with a named code; G-V5: logged without SQL or values.
        if (isSqliteDriverError(e)) throw this.sqliteFailure("DataStoreHost.write", p, "write", last.kind, e, context)
        this.refusal("DataStoreHost.write", e, context)
        throw e
      }
      return { value, checkpointed: this.checkpoint(p) }
    })
    // G-P2: once this turn settled (the queue count is down), retry a due checkpoint if the queue is idle.
    turn.then(
      () => this.afterTurn(p.file),
      () => this.afterTurn(p.file),
    )
    return turn
  }

  /**
   * 1.3.7 G-4b (C105, request G-4a-1): one queue turn on the file of `p` WITHOUT a transaction, for jobs that manage
   * their own (the migration runner opens BEGIN IMMEDIATE itself; `VACUUM INTO` cannot run inside a transaction). The
   * job is the file's only writer for the turn; afterwards `wal_checkpoint(TRUNCATE)` as `write`. `SQLITE_BUSY` ->
   * `DATA_BUSY`. A job that throws while it left a transaction open is rolled back here (a failing ROLLBACK, because
   * none is open, is ignored); any other error is rethrown unchanged.
   */
  exclusive<T>(p: DataPath, job: (db: SqliteDb) => T, ctx: DataCallContext = {}): Promise<DataWriteResult<T>> {
    const h = this.handle(p)
    this.bind(ctx.mission, p.file)
    this.touch(p.file)
    const turn = h.queue.run(() => {
      const t0 = Date.now()
      let value: T
      const last = { kind: "select" }
      try {
        // G-FIX3: no transaction here (the job opens its own), so the schema is checked just before the job.
        this.guardSchema(h, p)
        value = job(tracked(h.db, last))
      } catch (e) {
        try {
          h.db.exec("ROLLBACK")
        } catch {
          // no transaction was left open
        }
        const context = { file: logFile(p), mission: ctx.mission ?? null, row: ctx.row ?? null, waitedMs: Date.now() - t0, turn: "exclusive" }
        if (isSqliteBusy(e) || (isStoreError(e) && isSqliteBusy((e as { cause?: unknown }).cause))) {
          const busy = dataBusy(p.file, this.busyTimeoutMs)
          this.refusal("DataStoreHost.exclusive", busy, context)
          throw busy
        }
        // G-FIX3 (ISSUE G-12b-2): a SQLite error the job did not name is answered with a named code; G-V5: logged without SQL or values.
        if (isSqliteDriverError(e)) throw this.sqliteFailure("DataStoreHost.exclusive", p, "exclusive", last.kind, e, context)
        this.refusal("DataStoreHost.exclusive", e, context)
        throw e
      } finally {
        // the job may have changed the schema in its own transactions: the next turn checks again
        h.schemaCookie = undefined
      }
      return { value, checkpointed: this.checkpoint(p) }
    })
    turn.then(
      () => this.afterTurn(p.file),
      () => this.afterTurn(p.file),
    )
    return turn
  }

  /** `exclusive` on the mission's current path (resolved now; opened when it has no handle yet). */
  exclusiveMission<T>(mission: string, deps: MissionPathDeps, job: (db: SqliteDb) => T, ctx: Omit<DataCallContext, "mission"> = {}): Promise<DataWriteResult<T>> {
    try {
      const p = this.pathFor(mission, deps)
      this.ensureOpen(p, mission)
      return this.exclusive(p, job, { ...ctx, mission })
    } catch (e) {
      return Promise.reject(e)
    }
  }

  /** A synchronous read on the file's handle (the guarded query connection is G-6a's, not this). */
  read<T>(p: DataPath, fn: (db: SqliteDb) => T): T {
    const h = this.handle(p)
    this.touch(p.file)
    return fn(h.db)
  }

  /**
   * G-FIX3 (C120): when the schema cookie of the handle changed since its last check, check the schema again
   * (schema-check.ts); a foreign object throws `DATA_FILE_FOREIGN` reason `schema` and the cookie stays stale, so every
   * later turn checks again until the file is put right.
   */
  private guardSchema(h: Handle, p: DataPath): void {
    const cookie = schemaCookieOf(h.db)
    if (cookie === h.schemaCookie) return
    const f = findForeignSchema(h.db)
    if (f) {
      h.schemaCookie = undefined
      throw schemaForeign(p.file, f)
    }
    h.schemaCookie = cookie
  }

  /** `wal_checkpoint(TRUNCATE)`; true when the WAL was fully reset. */
  checkpoint(p: DataPath): boolean {
    const h = this.handle(p)
    try {
      const r = h.db.get<{ busy: number; log: number; checkpointed: number }>("PRAGMA wal_checkpoint(TRUNCATE)")
      const done = Number(r?.busy) === 0
      h.checkpointDue = !done
      if (!done) this.emit("warn", "DataStoreHost.checkpoint", null, { file: p.file, busy: Number(r?.busy), log: Number(r?.log), checkpointed: Number(r?.checkpointed) })
      return done
    } catch (e) {
      this.emit("warn", "DataStoreHost.checkpoint", e, { file: p.file, busy: isSqliteBusy(e) })
      h.checkpointDue = true
      return false
    }
  }

  private clearTimers(h: Handle): void {
    if (h.idleTimer) clearTimeout(h.idleTimer)
    if (h.retryTimer) clearTimeout(h.retryTimer)
    h.idleTimer = undefined
    h.retryTimer = undefined
  }

  /** Wait for the file's queue, checkpoint, and close its handle. */
  async close(file: string): Promise<void> {
    const h = this.handles.get(file)
    if (!h) return
    await h.queue.idle()
    if (this.handles.get(file) !== h) return
    this.handles.delete(file)
    this.clearTimers(h)
    try {
      h.db.get("PRAGMA wal_checkpoint(TRUNCATE)")
    } catch (e) {
      this.emit("warn", "DataStoreHost.close", e, { file })
    }
    h.db.close()
  }

  /** Close every handle now (shutdown and tests); queued jobs must have settled. */
  closeAll(): void {
    for (const [file, h] of this.handles) {
      this.clearTimers(h)
      try {
        h.db.get("PRAGMA wal_checkpoint(TRUNCATE)")
      } catch (e) {
        this.emit("warn", "DataStoreHost.closeAll", e, { file })
      }
      h.db.close()
    }
    this.handles.clear()
  }
}
