/**
 * Swarm 1.3.7 group G row G-6a: the guarded read connection (spec G 2.4 and 3.7; delta query process section 2 and
 * decision C85; register rev 2 section 2.1 rows 27-30, section 5 #6; security R-G2, R-G7, R-G9 recursive part).
 *
 * Every agent-written SQL text reaches the project database only through this connection. Guards, in order:
 *  1. Path: absolute, `lstat` a regular file (not a link), else `DATA_QUERY_UNAVAILABLE` `reason: "path"`. The path is
 *     computed by the host (spec 2.1); main checks it again before forking (G-6b2).
 *  2. Driver: `node:sqlite` with `setAuthorizer` and `enableDefensive` (Node >= 24.14; Electron 42.3.3 has 24.15).
 *     Without them (bun, old Node) the open is refused `DATA_QUERY_UNAVAILABLE`: an unguarded connection is never
 *     handed out (fail closed; bun:sqlite has no authorizer, probe g_0a line 184).
 *  3. Open: `readOnly`, `allowExtension: false`, `defensive: true` (and `enableDefensive(true)`), `limits.attach = 0`
 *     (register 5 #6, verified after open), the C99 connection limits `QUERY_CONNECTION_LIMITS` (length, sqlLength,
 *     exprDepth, compoundSelect; verified after open; G-6b1), double-quoted string literals off. Then, before the
 *     authorizer is set:
 *     `trusted_schema = OFF`, `query_only = ON`, `application_id` must equal `DATA_APPLICATION_ID`
 *     (else `DATA_FILE_FOREIGN`), `user_version` read as the schema version.
 *  4. Authorizer (installed for the life of the connection; SQLite calls it while compiling and for functions while
 *     running): allows only `SQLITE_SELECT`, `SQLITE_READ` and `SQLITE_FUNCTION` for a function in
 *     `QUERY_FUNCTIONS_ALLOWED`; everything else is `SQLITE_DENY`, including `SQLITE_RECURSIVE` (delta Q 2), PRAGMA
 *     and the table-valued `pragma_*` functions, ATTACH, DETACH, transactions and every write -> `DATA_QUERY_DENIED`
 *     with the denied action named in `details.action` (and `details.function` for a function).
 *  5. One statement: `prepare` compiles the first statement only and drops the rest silently (probe g_0b P5), so the
 *     input must start with `StatementSync.sourceSQL` and the remainder may hold only blanks, `;`, `--` and `/* *\/`
 *     comments, else `DATA_QUERY_MULTI` (probe g_0b P5b). A `sourceSQL` that is not a prefix is `DATA_QUERY_MULTI`.
 *  6. Leading keyword: the statement must start with SELECT or WITH (spec 3.7), else `DATA_QUERY_NOT_READ_ONLY`. This
 *     catches statements the authorizer has no action for (VACUUM INTO, REINDEX, EXPLAIN) before anything runs.
 *  7. Running: errors inside `all`, `iterate`, `columnNames` are mapped the same way; a `SQLITE_READONLY` error (a
 *     write the authorizer missed and the read-only open stopped) is `DATA_QUERY_NOT_READ_ONLY`.
 * Anything else SQLite rejects (syntax, unknown table, no statement, bad parameter) is `DATA_QUERY_INVALID`.
 *
 * Not here: the time bound (the query process, killed by main at `QUERY_TIMEOUT_MS`, G-6b1/G-6b2), row, byte and cell
 * caps and the result hash (G-6b1). Refusal messages and details never echo the SQL text or values (R-G11).
 */
import { lstatSync } from "node:fs"
import { isAbsolute } from "node:path"
import type { DatabaseSync, DatabaseSyncOptions, StatementSync } from "node:sqlite"
import { DataToolError } from "./codes.ts"
import { DATA_APPLICATION_ID, DATA_LIMIT_ATTACH } from "./constants.ts"

type SqliteModule = typeof import("node:sqlite")

/** The SQLite authorizer action codes the guard decides on (sqlite3.h); checked against node:sqlite on open. */
/** @internal test seam */
export const QUERY_AUTH_ACTION = { SQLITE_READ: 20, SQLITE_SELECT: 21, SQLITE_FUNCTION: 31, SQLITE_RECURSIVE: 33 } as const
const SQLITE_OK = 0
const SQLITE_DENY = 1
/** Primary result code of a write refused by the read-only open. */
const SQLITE_READONLY = 8
/** Primary result code of a string or blob past SQLITE_LIMIT_LENGTH (or SQL text past SQLITE_LIMIT_SQL_LENGTH). */
const SQLITE_TOOBIG = 18

/**
 * Decision C99 (G-6a-3, row G-6b1): connection limits of the guarded read connection, set on open and read back.
 * `length` 1 MiB stops printf/format/group_concat/replace from building huge values (SQLite's default is 1 GB), well
 * before the 5 s kill; `sqlLength` 100 KiB is above the 20 000-char `sql` cap at 4 bytes a char; `exprDepth` and
 * `compoundSelect` pin SQLite's compiled defaults so a build with larger defaults cannot widen them.
 */
/** @internal test seam */
export const QUERY_CONNECTION_LIMITS = { length: 1_048_576, sqlLength: 102_400, exprDepth: 1_000, compoundSelect: 500 } as const

/**
 * Built-in functions a query may call: core scalar, aggregate, window, date and time, math and JSON functions.
 * Left out on purpose: `load_extension`, `sqlite_*` (build details), `random`, `randomblob`, `zeroblob` (non-repeatable
 * results break `resultSha256`, large blobs), `changes`, `last_insert_rowid`, `total_changes`, FTS helpers.
 */
/** @internal test seam */
export const QUERY_FUNCTIONS_ALLOWED: ReadonlySet<string> = new Set([
  // scalar
  "abs", "char", "coalesce", "concat", "concat_ws", "format", "glob", "hex", "if", "ifnull", "iif", "instr", "length",
  "like", "likelihood", "likely", "lower", "ltrim", "max", "min", "nullif", "octet_length", "printf", "quote", "replace",
  "round", "rtrim", "sign", "soundex", "substr", "substring", "trim", "typeof", "unhex", "unicode", "unistr", "unlikely",
  "upper",
  // aggregate
  "avg", "count", "group_concat", "string_agg", "sum", "total", "median", "percentile", "percentile_cont", "percentile_disc",
  // window
  "row_number", "rank", "dense_rank", "percent_rank", "cume_dist", "ntile", "lag", "lead", "first_value", "last_value", "nth_value",
  // date and time
  "date", "time", "datetime", "julianday", "unixepoch", "strftime", "timediff",
  // math
  "acos", "acosh", "asin", "asinh", "atan", "atan2", "atanh", "ceil", "ceiling", "cos", "cosh", "degrees", "exp", "floor",
  "ln", "log", "log10", "log2", "mod", "pi", "pow", "power", "radians", "sin", "sinh", "sqrt", "tan", "tanh", "trunc",
  // JSON (json_each / json_tree are read as tables: SQLITE_READ)
  "json", "json_array", "json_array_length", "json_extract", "json_insert", "json_object", "json_patch", "json_quote",
  "json_remove", "json_replace", "json_set", "json_type", "json_valid", "json_group_array", "json_group_object",
  "json_pretty", "json_error_position", "->", "->>",
])

export type QueryParam = string | number | null

/** The first action the authorizer refused during one prepare or one step. */
interface QueryDenial {
  action: string
  function?: string
}

/** The authorizer's decision (pure): true allows, false denies. */
/** @internal test seam */
export function queryAuthorize(action: number, arg2: string | null): boolean {
  if (action === QUERY_AUTH_ACTION.SQLITE_SELECT || action === QUERY_AUTH_ACTION.SQLITE_READ) return true
  if (action === QUERY_AUTH_ACTION.SQLITE_FUNCTION) return typeof arg2 === "string" && QUERY_FUNCTIONS_ALLOWED.has(arg2.toLowerCase())
  return false
}

/** SQLite's blank characters (tokenize.c); anything else, U+00A0 included, is not blank. */
function isBlank(c: string): boolean {
  return c === " " || c === "\t" || c === "\n" || c === "\f" || c === "\r"
}

/** Index after the blanks and comments starting at `i` (`;` too when `semicolons`). */
function skipFiller(s: string, i: number, semicolons: boolean): number {
  while (i < s.length) {
    const c = s[i]
    if (isBlank(c) || (semicolons && c === ";")) {
      i++
    } else if (c === "-" && s[i + 1] === "-") {
      const nl = s.indexOf("\n", i + 2)
      i = nl === -1 ? s.length : nl + 1
    } else if (c === "/" && s[i + 1] === "*") {
      const end = s.indexOf("*/", i + 2)
      i = end === -1 ? s.length : end + 2
    } else {
      break
    }
  }
  return i
}

/**
 * The one-statement rule (delta Q 2): "one" when `input` starts with `sourceSQL` and the rest holds only blanks, `;`
 * and comments; "multi" otherwise, including a `sourceSQL` that is empty, not a string or not a prefix (fail closed).
 */
/** @internal test seam */
export function statementTail(input: string, sourceSQL: unknown): "one" | "multi" {
  if (typeof sourceSQL !== "string" || sourceSQL.length === 0 || !input.startsWith(sourceSQL)) return "multi"
  return skipFiller(input, sourceSQL.length, true) === input.length ? "one" : "multi"
}

/** True when the first keyword after blanks and comments is SELECT or WITH (spec 3.7). */
/** @internal test seam */
export function isSelectOrWith(sql: string): boolean {
  const i = skipFiller(sql, 0, false)
  const m = /^[A-Za-z_]+/.exec(sql.slice(i, i + 16))
  const word = m ? m[0].toLowerCase() : ""
  return word === "select" || word === "with"
}

interface GuardedStatement {
  /** The compiled text (`StatementSync.sourceSQL`). */
  readonly sourceSQL: string
  columnNames(): string[]
  all(params?: readonly QueryParam[]): Record<string, unknown>[]
  iterate(params?: readonly QueryParam[]): IterableIterator<Record<string, unknown>>
}

interface GuardedReadConnection {
  readonly file: string
  /** `PRAGMA user_version` read before the authorizer was set. */
  readonly schemaVersion: number
  /** What was verified on open (tests and the G-V7 packaged check read it). */
  readonly guards: { readOnly: boolean; attachLimit: number | null; defensive: boolean; authorizer: boolean }
  /** C99 (G-6b1): the connection limits read back from SQLite after open (equal to QUERY_CONNECTION_LIMITS). */
  readonly limits: { length: number; sqlLength: number; exprDepth: number; compoundSelect: number }
  /** Compile one SELECT/WITH under the guards; nothing runs until `all` or `iterate`. */
  prepare(sql: string): GuardedStatement
  close(): void
}

function unavailable(message: string, details: Record<string, unknown>): DataToolError {
  return new DataToolError("DATA_QUERY_UNAVAILABLE", message, details)
}

function loadSqlite(): SqliteModule {
  let mod: SqliteModule | undefined
  try {
    mod = process.getBuiltinModule?.("node:sqlite") as SqliteModule | undefined
  } catch {
    mod = undefined
  }
  const proto = mod?.DatabaseSync?.prototype as Partial<DatabaseSync> | undefined
  const runtime = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined" ? "bun" : `node ${process.versions.node}`
  if (!mod || typeof proto?.setAuthorizer !== "function" || typeof proto?.enableDefensive !== "function") {
    throw unavailable("the guarded query connection needs node:sqlite with an authorizer, which this runtime does not have; the query was not run", { runtime })
  }
  const c = mod.constants as unknown as Record<string, number>
  for (const [name, code] of Object.entries(QUERY_AUTH_ACTION)) {
    if (c[name] !== code) throw unavailable("the SQLite authorizer codes of this runtime differ from the guard's; the query was not run", { runtime, action: name })
  }
  if (c.SQLITE_OK !== SQLITE_OK || c.SQLITE_DENY !== SQLITE_DENY) throw unavailable("the SQLite authorizer codes of this runtime differ from the guard's; the query was not run", { runtime })
  return mod
}

function actionName(mod: SqliteModule, action: number): string {
  for (const [k, v] of Object.entries(mod.constants as unknown as Record<string, number>)) {
    if (v === action && k.startsWith("SQLITE_") && k !== "SQLITE_OK" && k !== "SQLITE_DENY" && k !== "SQLITE_IGNORE") return k
  }
  return `action ${action}`
}

/** Map a SQLite or argument error to the G refusal; `denial` is what the authorizer refused during the call. */
function toRefusal(e: unknown, denial: QueryDenial | null): DataToolError {
  if (e instanceof DataToolError) return e
  if (denial) {
    const what = denial.function ? `function ${denial.function}` : denial.action
    return new DataToolError("DATA_QUERY_DENIED", `the query was refused: ${what} is not allowed on the read-only query connection (only SELECT and WITH reading tables and views, with built-in functions)`, { ...denial })
  }
  const x = e as { errcode?: number; message?: string; code?: string }
  const message = typeof x?.message === "string" ? x.message : String(e)
  if (typeof x?.errcode === "number" && (x.errcode & 0xff) === SQLITE_READONLY) {
    return new DataToolError("DATA_QUERY_NOT_READ_ONLY", "the query tried to write; the query connection is read-only. Use the data tools to change data", {})
  }
  // trusted_schema = OFF: SQLite itself refuses a non-innocuous function used inside a view or trigger (R-G7)
  const unsafe = /unsafe use of ([A-Za-z_][A-Za-z0-9_]*)\(\)/.exec(message)
  if (unsafe) {
    return new DataToolError("DATA_QUERY_DENIED", `the query was refused: function ${unsafe[1]} is not allowed inside a view or trigger of the project database`, { action: "SQLITE_FUNCTION", function: unsafe[1] })
  }
  // C99: a value or the SQL text past the connection limits (QUERY_CONNECTION_LIMITS)
  if (typeof x?.errcode === "number" && (x.errcode & 0xff) === SQLITE_TOOBIG) {
    return new DataToolError("DATA_QUERY_INVALID", `the query was refused: a value or the SQL text grew past the query connection's length limit (${QUERY_CONNECTION_LIMITS.length} bytes per value, ${QUERY_CONNECTION_LIMITS.sqlLength} bytes of SQL); return smaller values`, {})
  }
  if (/too many attached databases/i.test(message)) {
    return new DataToolError("DATA_QUERY_DENIED", "the query was refused: SQLITE_ATTACH is not allowed on the read-only query connection", { action: "SQLITE_ATTACH" })
  }
  return new DataToolError("DATA_QUERY_INVALID", `the query is not valid SQL for this database: ${message.slice(0, 200)}`, {})
}

function bindable(params: readonly QueryParam[] | undefined): QueryParam[] {
  if (params === undefined) return []
  if (!Array.isArray(params)) throw new DataToolError("DATA_QUERY_INVALID", "params must be a list of positional values", {})
  return params.map((p, i) => {
    if (p === null || typeof p === "string" || (typeof p === "number" && Number.isFinite(p))) return p
    throw new DataToolError("DATA_QUERY_INVALID", `params[${i}] must be a string, a finite number or null`, { index: i })
  })
}

/**
 * Open the project database at `file` read-only with every guard (see the module comment). Throws `DataToolError`:
 * `DATA_QUERY_UNAVAILABLE` (path, runtime), `DATA_FILE_FOREIGN`.
 */
export function openGuardedReadConnection(file: string): GuardedReadConnection {
  if (typeof file !== "string" || !isAbsolute(file)) throw unavailable("the database path is not absolute; the query was not run", { reason: "path" })
  const st = lstatSync(file, { throwIfNoEntry: false })
  if (!st || st.isSymbolicLink() || !st.isFile()) throw unavailable("the database path is missing, a link or not a regular file; the query was not run", { reason: "path" })
  const sqlite = loadSqlite()
  const options = {
    readOnly: true,
    allowExtension: false,
    defensive: true,
    enableDoubleQuotedStringLiterals: false,
    limits: { attach: DATA_LIMIT_ATTACH, ...QUERY_CONNECTION_LIMITS },
  } as DatabaseSyncOptions
  const foreign = (why: string) => new DataToolError("DATA_FILE_FOREIGN", `the file is not this project's database (${why}); the query was not run`, { reason: why })
  let db: DatabaseSync
  try {
    db = new sqlite.DatabaseSync(file, options)
  } catch {
    throw foreign("SQLite cannot open it")
  }
  let denial: QueryDenial | null = null
  let open = true
  try {
    db.enableDefensive(true)
    const attachLimit = (db as unknown as { limits?: { attach?: number } }).limits?.attach
    if (attachLimit !== DATA_LIMIT_ATTACH) throw unavailable("the attach limit did not take effect on the query connection; the query was not run", { attachLimit: attachLimit ?? null })
    // C99: read every connection limit back; one that did not take effect refuses the open (fail closed).
    const read = (db as unknown as { limits?: Record<string, number> }).limits ?? {}
    const limits = { length: Number(read.length), sqlLength: Number(read.sqlLength), exprDepth: Number(read.exprDepth), compoundSelect: Number(read.compoundSelect) }
    for (const [name, value] of Object.entries(QUERY_CONNECTION_LIMITS)) {
      if (limits[name as keyof typeof limits] !== value) throw unavailable("a connection limit did not take effect on the query connection; the query was not run", { limit: name })
    }
    let appId: number
    let schemaVersion: number
    try {
      db.exec("PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;")
      appId = Number((db.prepare("PRAGMA application_id").get() as { application_id?: number } | undefined)?.application_id)
      schemaVersion = Number((db.prepare("PRAGMA user_version").get() as { user_version?: number } | undefined)?.user_version ?? 0)
    } catch {
      throw foreign("SQLite reports it damaged or not a database")
    }
    if (appId !== DATA_APPLICATION_ID) throw foreign("application_id differs")
    db.setAuthorizer((action: number, _arg1: string | null, arg2: string | null) => {
      if (queryAuthorize(action, arg2)) return SQLITE_OK
      if (!denial) denial = action === QUERY_AUTH_ACTION.SQLITE_FUNCTION && arg2 ? { action: actionName(sqlite, action), function: arg2 } : { action: actionName(sqlite, action) }
      return SQLITE_DENY
    })

    const guarded = <R>(fn: () => R): R => {
      denial = null
      try {
        return fn()
      } catch (e) {
        throw toRefusal(e, denial)
      }
    }

    const wrap = (stmt: StatementSync): GuardedStatement => ({
      sourceSQL: stmt.sourceSQL,
      columnNames: () => guarded(() => stmt.columns().map((c) => c.name)),
      all: (params) => {
        const p = bindable(params)
        return guarded(() => stmt.all(...p) as Record<string, unknown>[])
      },
      iterate: (params) => {
        const p = bindable(params)
        const it = guarded(() => stmt.iterate(...p) as IterableIterator<Record<string, unknown>>)
        const out: IterableIterator<Record<string, unknown>> = {
          next: () => guarded(() => it.next()),
          return: (value?: unknown) => (it.return ? it.return(value) : { done: true, value: undefined }) as IteratorResult<Record<string, unknown>>,
          [Symbol.iterator]: () => out,
        }
        return out
      },
    })

    return {
      file,
      schemaVersion,
      guards: { readOnly: true, attachLimit, defensive: true, authorizer: true },
      limits,
      prepare(sql: string): GuardedStatement {
        if (!open) throw unavailable("the query connection is closed", { reason: "stopped" })
        if (typeof sql !== "string") throw new DataToolError("DATA_QUERY_INVALID", "sql must be a string", {})
        const stmt = guarded(() => db.prepare(sql))
        if (statementTail(sql, stmt.sourceSQL) !== "one") {
          throw new DataToolError("DATA_QUERY_MULTI", "the query holds more than one statement; send exactly one SELECT or WITH statement (a trailing ';' or comment is fine)", {})
        }
        if (!isSelectOrWith(sql)) {
          throw new DataToolError("DATA_QUERY_NOT_READ_ONLY", "only one SELECT or WITH statement is accepted on the read-only query connection", {})
        }
        return wrap(stmt)
      },
      close() {
        if (!open) return
        open = false
        db.close()
      },
    }
  } catch (e) {
    if (open) db.close()
    throw e
  }
}
