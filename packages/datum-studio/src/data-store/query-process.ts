/**
 * Swarm 1.3.7 group G row G-6b1: the query-process module (decision C85; delta query process 3.4; register rev 2
 * section 5 #11-14 and #39). Runs one agent query request in the query process and nowhere else:
 *  - production: the Electron utility process `datum-query` (DT/src/main/datum-query.ts loads this file through
 *    `virtual:datum-query-process`; main's broker kills it at QUERY_TIMEOUT_MS, G-6b2);
 *  - tests: the child_process stand-in (`query-child-transport.ts` forks `query-child.ts`, which imports this file).
 *
 * Per request: open the file read-only with every G-6a guard (path, application_id, authorizer, one statement,
 * connection limits of C99), prepare, step under the caps, hash, close. Opened per request (about 2 ms), so a replaced
 * file is never read through an old handle. Never throws: every failure is a `{ok: false, code}` result.
 *
 * Caps (register 5): `rows` returned (default 200, max 1 000); `hashRows` stepped and hashed (100 000); `resultBytes`
 * of the returned rows' JSON text (512 KiB); `cellBytes` per returned text cell (4 KiB, cut on a character boundary and
 * ended with "…"). `truncated` is true when any cap cut anything. `rowCount` = rows stepped (at most `hashRows`).
 * G-V5 (security L-1): the hash input is also capped at QUERY_HASH_INPUT_MAX_BYTES (64 MiB of row JSON). The row that
 * would pass it is not hashed and stepping stops, as at the `hashRows` cap (`truncated`), so memory held for hashing
 * stays bounded and an out-of-memory crash cannot turn the broker off. Below the cap the hash is unchanged.
 *
 * `resultSha256` (register 5 #39, spec line 193) = sha256 of the canonical JSON `{"columns":[...],"rows":[...]}` with
 * the rows sorted by their own canonical JSON (JavaScript string order), over the full cell values of every stepped
 * row, so it is independent of row order and of the display caps. Cells: text as is, numbers as JSON numbers
 * (non-finite as the strings "Infinity" / "-Infinity"), NULL as null, a blob as the string `x'<lower hex>'`.
 *
 * This file and what it imports must stay erasable TypeScript (Node runs it with type stripping in the stand-in).
 * Log lines and refusals carry codes and counts, never SQL text or values (R-G11).
 */
import { createHash } from "node:crypto"
import { isDataToolError } from "./codes.ts"
import { QUERY_CELL_TEXT_MAX_BYTES, QUERY_HASH_ROWS_MAX, QUERY_PARAMS_MAX, QUERY_RESULT_TEXT_MAX_BYTES, QUERY_ROWS_DEFAULT, QUERY_ROWS_MAX, QUERY_SQL_MAX_CHARS, QUERY_TIMEOUT_MS } from "./constants.ts"
import { openGuardedReadConnection, type QueryParam } from "./query-guard.ts"

// ── Wire types: structurally equal to DT/src/main/datum-studio-host/protocol.ts (delta Q 3.2) ──

export type QueryLimits = { rows: number; hashRows: number; resultBytes: number; cellBytes: number; timeoutMs: number }
export type QueryRunRequest = { id: string; dbPath: string; sql: string; params: QueryParam[]; limits: QueryLimits }
export type QueryCell = string | number | null
export type QueryFailureCode =
  | "DATA_QUERY_MULTI"
  | "DATA_QUERY_DENIED"
  | "DATA_QUERY_INVALID"
  | "DATA_QUERY_NOT_READ_ONLY"
  | "DATA_QUERY_TIMEOUT"
  | "DATA_QUERY_UNAVAILABLE"
  | "DATA_FILE_FOREIGN"
  | "DATA_FILE_INVALID"
export type QueryResultOk = { id: string; ok: true; columns: string[]; rows: QueryCell[][]; rowCount: number; truncated: boolean; resultSha256: string; ms: number }
export type QueryResultFail = { id: string; ok: false; code: QueryFailureCode; message: string; details?: Record<string, unknown> }
export type QueryResultPayload = QueryResultOk | QueryResultFail

export const QUERY_FAILURE_CODES: readonly QueryFailureCode[] = [
  "DATA_QUERY_MULTI",
  "DATA_QUERY_DENIED",
  "DATA_QUERY_INVALID",
  "DATA_QUERY_NOT_READ_ONLY",
  "DATA_QUERY_TIMEOUT",
  "DATA_QUERY_UNAVAILABLE",
  "DATA_FILE_FOREIGN",
  "DATA_FILE_INVALID",
]

/** Register 5 #7, #11-14: the most a request may ask for; `clampQueryLimits` never raises a value. */
export const QUERY_LIMITS_MAX: QueryLimits = {
  rows: QUERY_ROWS_MAX,
  hashRows: QUERY_HASH_ROWS_MAX,
  resultBytes: QUERY_RESULT_TEXT_MAX_BYTES,
  cellBytes: QUERY_CELL_TEXT_MAX_BYTES,
  timeoutMs: QUERY_TIMEOUT_MS,
}
export const QUERY_LIMITS_DEFAULT: QueryLimits = { ...QUERY_LIMITS_MAX, rows: QUERY_ROWS_DEFAULT }

const CUT_MARK = "…"

/**
 * G-V5 (security L-1): the most UTF-8 bytes of row JSON kept for `resultSha256` (the sort needs every row's text).
 * Internal to the query process: not a wire limit, so DT protocol.ts and the request shape are unchanged.
 */
/** @internal test seam */
export const QUERY_HASH_INPUT_MAX_BYTES = 64 * 1024 * 1024

/** Run one request in this process (see the module comment). */
export function runQueryRequest(request: QueryRunRequest): QueryResultPayload {
  const started = performance.now()
  const id = typeof request?.id === "string" ? request.id : ""
  const bad = requestProblem(request)
  if (bad) return fail(id, "DATA_QUERY_INVALID", bad)
  const limits = clampQueryLimits(request.limits)
  let conn: ReturnType<typeof openGuardedReadConnection> | undefined
  try {
    conn = openGuardedReadConnection(request.dbPath)
    const stmt = conn.prepare(request.sql)
    const columns = stmt.columnNames()
    if (new Set(columns).size !== columns.length) {
      return fail(id, "DATA_QUERY_INVALID", "two result columns have the same name; give each column its own name with AS", {})
    }
    const hashed: string[] = []
    let hashedBytes = 0
    const rows: QueryCell[][] = []
    let bytes = 2 // the enclosing [] of the returned rows' JSON text
    let truncated = false
    // false once the row or byte cap is reached: later rows are still stepped and hashed, not returned
    let showing = true
    for (const record of stmt.iterate(request.params)) {
      if (hashed.length === limits.hashRows) {
        truncated = true
        break
      }
      const full = columns.map((c) => cellOf(record[c]))
      const json = JSON.stringify(full)
      const jsonBytes = Buffer.byteLength(json) + (hashed.length > 0 ? 1 : 0)
      if (hashedBytes + jsonBytes > QUERY_HASH_INPUT_MAX_BYTES) {
        truncated = true
        break
      }
      hashedBytes += jsonBytes
      hashed.push(json)
      if (!showing || rows.length === limits.rows) {
        showing = false
        truncated = true
        continue
      }
      const shown = full.map((v) => (typeof v === "string" ? cutText(v, limits.cellBytes) : v))
      if (shown.some((v, i) => v !== full[i])) truncated = true
      const size = Buffer.byteLength(JSON.stringify(shown)) + (rows.length > 0 ? 1 : 0)
      if (bytes + size > limits.resultBytes) {
        showing = false
        truncated = true
        continue
      }
      bytes += size
      rows.push(shown)
    }
    return { id, ok: true, columns, rows, rowCount: hashed.length, truncated, resultSha256: hashSortedRows(columns, hashed), ms: Math.round(performance.now() - started) }
  } catch (e) {
    if (isDataToolError(e) && (QUERY_FAILURE_CODES as readonly string[]).includes(e.code)) {
      return fail(id, e.code as QueryFailureCode, e.message, e.details)
    }
    return fail(id, "DATA_QUERY_INVALID", "the query failed in the query process", {})
  } finally {
    conn?.close()
  }
}

/** `resultSha256` of a result given as columns and rows of cells (canonical JSON, rows sorted; see the module comment). */
export function resultSha256(columns: readonly string[], rows: readonly (readonly QueryCell[])[]): string {
  return hashSortedRows(columns, rows.map((r) => JSON.stringify(r.map(cellOf))))
}

/** A copy of `limits` with every value clamped to QUERY_LIMITS_MAX and at least 1 (never raised past the maxima). */
export function clampQueryLimits(limits: QueryLimits): QueryLimits {
  const clamp = (v: number, max: number) => Math.max(1, Math.min(Math.floor(v), max))
  return {
    rows: clamp(limits.rows, QUERY_LIMITS_MAX.rows),
    hashRows: clamp(limits.hashRows, QUERY_LIMITS_MAX.hashRows),
    resultBytes: clamp(limits.resultBytes, QUERY_LIMITS_MAX.resultBytes),
    cellBytes: clamp(limits.cellBytes, QUERY_LIMITS_MAX.cellBytes),
    timeoutMs: clamp(limits.timeoutMs, QUERY_LIMITS_MAX.timeoutMs),
  }
}

/** Why `request` is not a well-typed run request (delta Q 3.2 field rules), or null. */
export function requestProblem(request: QueryRunRequest): string | null {
  if (!request || typeof request !== "object") return "the query request is not an object"
  if (typeof request.id !== "string" || !/^[0-9a-f]{16}$/.test(request.id)) return "the query request id must be 16 lowercase hex"
  if (typeof request.dbPath !== "string" || request.dbPath.length === 0) return "the query request has no database path"
  if (typeof request.sql !== "string" || request.sql.length === 0) return "sql must be a non-empty string"
  if (request.sql.length > QUERY_SQL_MAX_CHARS) return `sql is longer than ${QUERY_SQL_MAX_CHARS} characters`
  if (!Array.isArray(request.params) || request.params.length > QUERY_PARAMS_MAX) return `params must be a list of at most ${QUERY_PARAMS_MAX} values`
  if (!request.params.every((p) => p === null || typeof p === "string" || (typeof p === "number" && Number.isFinite(p)))) return "each param must be a string, a finite number or null"
  const l = request.limits
  if (!l || typeof l !== "object") return "the query request has no limits"
  const names = ["rows", "hashRows", "resultBytes", "cellBytes", "timeoutMs"] as const
  if (!names.every((k) => typeof l[k] === "number" && Number.isFinite(l[k]) && l[k] >= 1)) return "each limit must be a number of at least 1"
  return null
}

function fail(id: string, code: QueryFailureCode, message: string, details?: Record<string, unknown>): QueryResultFail {
  return details && Object.keys(details).length > 0 ? { id, ok: false, code, message, details } : { id, ok: false, code, message }
}

function cellOf(v: unknown): QueryCell {
  if (v === null || v === undefined) return null
  if (typeof v === "string") return v
  if (typeof v === "number") return Number.isFinite(v) ? v : String(v)
  if (typeof v === "bigint") return Number.isSafeInteger(Number(v)) ? Number(v) : v.toString()
  if (v instanceof Uint8Array) return `x'${Buffer.from(v.buffer, v.byteOffset, v.byteLength).toString("hex")}'`
  return String(v)
}

/** `s` cut to at most `max` UTF-8 bytes on a character boundary, ended with "…" when cut. */
function cutText(s: string, max: number): string {
  if (Buffer.byteLength(s) <= max) return s
  const room = Math.max(0, max - Buffer.byteLength(CUT_MARK))
  let used = 0
  let end = 0
  for (const ch of s) {
    const size = Buffer.byteLength(ch)
    if (used + size > room) break
    used += size
    end += ch.length
  }
  return s.slice(0, end) + CUT_MARK
}

function hashSortedRows(columns: readonly string[], rowJson: string[]): string {
  const h = createHash("sha256")
  h.update(`{"columns":${JSON.stringify(columns)},"rows":[`)
  rowJson.sort().forEach((r, i) => h.update(i === 0 ? r : `,${r}`))
  h.update("]}")
  return h.digest("hex")
}
