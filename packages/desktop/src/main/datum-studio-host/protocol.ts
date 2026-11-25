// Messages between main and the datum-studio-host utility process (row 111; Studio spec §3.1, §9.1, §10).
// Shared by the main-side lifecycle (lifecycle.ts) and the host-side runner (host-runner.ts). No Electron import.

export const STUDIO_HOST_SERVICE_NAME = "datum-studio-host"
export const STUDIO_RELEASE = "1.3.8"

/** main -> host. The endpoint token travels only in this message: never in env, argv or a log line. */
export type HostStartCommand = {
  type: "start"
  /** 32 random bytes, hex; the MCP endpoint's Bearer token (spec §9.1). */
  token: string
  hostname: "127.0.0.1"
  /** Absolute store root (`<XDG_DATA_HOME>/swarm/datum-studio`), equal to STUDIO_WORKSPACE_ROOT (row109 line). */
  storeRoot: string
  /** Absolute JSONL file for the store's structured log (openHostStore logFile). */
  storeLogFile: string
  /** Absolute builtin templates folder (`Res/datum-studio/templates`). */
  templatesDir: string
  /** Absolute root under which `src/lib/studio/assets/...` resolves (configureTemplateSource). */
  assetRepoRoot: string
  release: string
  /**
   * 1.2.8 SR8-05 (AC-SEC05, row 45c): per-launch Mission Control key, 32 random bytes hex, distinct from `token`.
   * Travels only in this message (never in env, argv, `datum-studio.env` or a log line). The mission client sends it
   * as `x-swarm-mission-control-key` on every request (since 1.2.9 row 50a); the host attests each request on a timing-safe match.
   * Optional on the wire: a start without it attests no session.
   */
  missionControlKey?: string
  /**
   * 1.3.8 row 88 (H138-11 R-16, N-19): per-launch caller key, 32 random bytes hex, distinct from `token` and
   * `missionControlKey`. The same value the sidecar gets in its start message; DS checks `studio/callerProof` with it
   * (row 90). Travels only in this message (never in env, argv, `datum-studio.env`, the Keychain or a log line).
   * Optional on the wire: a start without it proves no `swarm` call.
   */
  callerKey?: string
}

export type HostStopCommand = { type: "stop" }
export type HostCommand = HostStartCommand | HostStopCommand | QueryResultCommand

// ── G-6b2 (C85, delta Q 3.2): agent queries run in the `datum-query` utility process owned by main ──
//   host -> main `query-run`; main -> query `run`; query -> main `ready` / `result`; main -> host `query-result`.
// Messages carry no endpoint token and no Mission Control key. Log lines carry id, code, counts and ms only (R-G11).

/** Service name and build input of the query utility process (`out/main/datum-query.js`). */
export const QUERY_SERVICE_NAME = "datum-query"
/** Register 5 #7: main kills the query process after this long. */
export const QUERY_TIMEOUT_MS = 5_000
/** Register 5 #9: requests waiting behind the running one. */
export const QUERY_QUEUE_MAX = 8
/** Register 5 #10: unexpected exits tolerated within QUERY_RESTART_WINDOW_MS; one more turns the broker off. */
export const QUERY_RESTARTS_MAX = 3
export const QUERY_RESTART_WINDOW_MS = 60_000
/** Delta Q 3.2 `limits` maxima (register 5 #7, #11-#14). Main clamps every value to these, never raises one. */
export const QUERY_LIMITS_MAX = { rows: 1_000, hashRows: 100_000, resultBytes: 524_288, cellBytes: 4_096, timeoutMs: QUERY_TIMEOUT_MS } as const
/** Register 5 #15, #16. */
export const QUERY_SQL_MAX_CHARS = 20_000
export const QUERY_PARAMS_MAX = 50
/** Delta Q 3.2 `dbPath` rule: the only file a query may open. */
export const QUERY_DB_SUFFIX = "/docs/00_register/data/project.sqlite"

export type QueryLimits = { rows: number; hashRows: number; resultBytes: number; cellBytes: number; timeoutMs: number }
export type QueryParam = string | number | null

/** host -> main (and, as `run`, main -> query). */
export type QueryRunRequest = { id: string; dbPath: string; sql: string; params: QueryParam[]; limits: QueryLimits }
type QueryRunMessage = { type: "query-run" } & QueryRunRequest

export type QueryFailureCode =
  | "DATA_QUERY_MULTI"
  | "DATA_QUERY_NOT_READ_ONLY" // 1.3.7 C104: was dropped by main and surfaced as a timeout
  | "DATA_QUERY_DENIED"
  | "DATA_QUERY_INVALID"
  | "DATA_QUERY_TIMEOUT"
  | "DATA_QUERY_UNAVAILABLE"
  | "DATA_FILE_FOREIGN"
  | "DATA_FILE_INVALID"
export const QUERY_FAILURE_CODES: readonly QueryFailureCode[] = [
  "DATA_QUERY_MULTI",
  "DATA_QUERY_NOT_READ_ONLY",
  "DATA_QUERY_DENIED",
  "DATA_QUERY_INVALID",
  "DATA_QUERY_TIMEOUT",
  "DATA_QUERY_UNAVAILABLE",
  "DATA_FILE_FOREIGN",
  "DATA_FILE_INVALID",
]
/** Register 2.1 #32 `details.reason` of DATA_QUERY_UNAVAILABLE (main sets queue, crashed, stopped, path). */
export type QueryUnavailableReason = "no-broker" | "queue" | "crashed" | "stopped" | "path"

export type QueryCell = string | number | null
export type QueryResultOk = {
  id: string
  ok: true
  columns: string[]
  rows: QueryCell[][]
  rowCount: number
  truncated: boolean
  resultSha256: string
  ms: number
}
export type QueryResultFail = { id: string; ok: false; code: QueryFailureCode; message: string; details?: Record<string, unknown> }
export type QueryResultPayload = QueryResultOk | QueryResultFail
/** main -> host. */
type QueryResultCommand = { type: "query-result" } & QueryResultPayload

/** main -> query process. */
export type QueryProcessCommand = { type: "run" } & QueryRunRequest
/** query process -> main. */
export type QueryProcessMessage = { type: "ready" } | ({ type: "result" } & QueryResultPayload)

/**
 * Production transport of the host-side query client (G-6b1 `queryClient(transport)`): built by host-runner.ts from
 * its parent port and handed to `startStudioHostServer` as option `queryBroker`. Always resolves, never rejects.
 */
export type QueryBroker = { run(request: QueryRunRequest): Promise<QueryResultPayload> }

/** The module the `datum-query` entry loads through `virtual:datum-query-process` (DS/src/data-store/, G-6b1). */
export type QueryProcessModule = { runQueryRequest(request: QueryRunRequest): QueryResultPayload | Promise<QueryResultPayload> }

const QUERY_ID_RE = /^[0-9a-f]{16}$/
const SHA256_RE = /^[0-9a-f]{64}$/

function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0
}

function isQueryLimits(value: unknown): value is QueryLimits {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const v = value as Record<string, unknown>
  return (["rows", "hashRows", "resultBytes", "cellBytes", "timeoutMs"] as const).every((k) => isPositiveInt(v[k]))
}

function isQueryParam(value: unknown): value is QueryParam {
  return value === null || typeof value === "string" || (typeof value === "number" && Number.isFinite(value))
}

function isQueryId(value: unknown): value is string {
  return typeof value === "string" && QUERY_ID_RE.test(value)
}

/** Every field typed as delta Q 3.2: 16-hex id, absolute dbPath, sql 1..20 000 chars, <= 50 scalar params, limits. */
export function isQueryRunRequest(value: unknown): value is QueryRunRequest {
  if (!value || typeof value !== "object") return false
  const v = value as Record<string, unknown>
  return (
    isQueryId(v.id) &&
    typeof v.dbPath === "string" &&
    v.dbPath.startsWith("/") &&
    !v.dbPath.includes("\0") &&
    typeof v.sql === "string" &&
    v.sql.length > 0 &&
    v.sql.length <= QUERY_SQL_MAX_CHARS &&
    Array.isArray(v.params) &&
    v.params.length <= QUERY_PARAMS_MAX &&
    v.params.every(isQueryParam) &&
    isQueryLimits(v.limits)
  )
}

function isQueryCell(value: unknown): value is QueryCell {
  return value === null || typeof value === "string" || (typeof value === "number" && Number.isFinite(value))
}

/** A result payload (with or without its `type`): ok with typed columns/rows/hash, or a failure with a listed code. */
function isQueryResultPayload(value: unknown): value is QueryResultPayload {
  if (!value || typeof value !== "object") return false
  const v = value as Record<string, unknown>
  if (!isQueryId(v.id)) return false
  if (v.ok === false) {
    return (
      typeof v.code === "string" &&
      (QUERY_FAILURE_CODES as readonly string[]).includes(v.code) &&
      typeof v.message === "string" &&
      (v.details === undefined || (!!v.details && typeof v.details === "object" && !Array.isArray(v.details)))
    )
  }
  if (v.ok !== true) return false
  return (
    Array.isArray(v.columns) &&
    v.columns.every((c) => typeof c === "string") &&
    Array.isArray(v.rows) &&
    v.rows.length <= QUERY_LIMITS_MAX.rows &&
    v.rows.every((r) => Array.isArray(r) && r.length === (v.columns as unknown[]).length && r.every(isQueryCell)) &&
    typeof v.rowCount === "number" &&
    Number.isSafeInteger(v.rowCount) &&
    v.rowCount >= 0 &&
    typeof v.truncated === "boolean" &&
    typeof v.resultSha256 === "string" &&
    SHA256_RE.test(v.resultSha256) &&
    typeof v.ms === "number" &&
    Number.isFinite(v.ms) &&
    v.ms >= 0
  )
}

export function isQueryProcessCommand(value: unknown): value is QueryProcessCommand {
  return !!value && typeof value === "object" && (value as { type?: unknown }).type === "run" && isQueryRunRequest(value)
}

export function isQueryProcessMessage(value: unknown): value is QueryProcessMessage {
  if (!value || typeof value !== "object") return false
  const type = (value as { type?: unknown }).type
  if (type === "ready") return true
  return type === "result" && isQueryResultPayload(value)
}

/** A copy of `limits` with every value clamped to QUERY_LIMITS_MAX (never raised). */
export function clampQueryLimits(limits: QueryLimits): QueryLimits {
  return {
    rows: Math.min(limits.rows, QUERY_LIMITS_MAX.rows),
    hashRows: Math.min(limits.hashRows, QUERY_LIMITS_MAX.hashRows),
    resultBytes: Math.min(limits.resultBytes, QUERY_LIMITS_MAX.resultBytes),
    cellBytes: Math.min(limits.cellBytes, QUERY_LIMITS_MAX.cellBytes),
    timeoutMs: Math.min(limits.timeoutMs, QUERY_LIMITS_MAX.timeoutMs),
  }
}

export type HostErrorPayload = { code: string; message: string; stack?: string; details?: Record<string, unknown> }

/** host -> main. `cwd` lets main check the M4 rule (host cwd = Res/datum-studio/) in the real process. */
export type HostMessage =
  | { type: "ready"; url: string; pid: number; cwd: string }
  | { type: "stopped" }
  | { type: "error"; error: HostErrorPayload }
  | { type: "log"; level: "info" | "warn" | "error"; source: string; message: string; context?: Record<string, unknown> }
  | QueryRunMessage

// ── The host-side module contract (row 31 + row 109 functions, reached through `virtual:datum-studio-host`) ──

/** What the host runner needs from an opened store: only that it can be closed (closing releases the lock). */
export type HostStoreHandle = { close(): Promise<void> } & object

export type HostServerStartOptions = {
  store: HostStoreHandle
  token: string
  hostname: "127.0.0.1"
  /** 0 = ephemeral port (spec §9.1). */
  port: number
  /** 1.2.8 SR8-05: the per-launch Mission Control key from the start message (host side: row 45b). */
  missionControlKey?: string
  /** 1.3.8 row 88 (R-16): the per-launch caller key from the start message (DS `StudioHostServerOptions.callerKey`, row 90). */
  callerKey?: string
  /** G-6b2 (delta Q 3.5): the parent-port transport of the host-side query client (DS option of G-6b1). */
  queryBroker?: QueryBroker
  log: (level: "info" | "warn" | "error", source: string, message: string, context?: Record<string, unknown>) => void
}

export type HostServer = { url: string; close(): Promise<void> }

/**
 * The module the host entry loads. Row 31 provides `startStudioHostServer`; the other three are row 109's
 * store bridge and row 29's template source, re-exported by the same barrel (file_requests row111 lines).
 */
export type StudioHostModule = {
  openHostStore(root: string, opts: { release: string; logFile: string; missionGuard?: boolean; isLiveHost?: (pid: number) => boolean }): Promise<HostStoreHandle>
  closeHostStore(store: HostStoreHandle): Promise<void>
  configureTemplateSource(config: { templatesDir: string; assetRepoRoot: string; release: string } | null): void
  startStudioHostServer(opts: HostServerStartOptions): Promise<HostServer>
}

export function isHostCommand(value: unknown): value is HostCommand {
  if (!value || typeof value !== "object") return false
  const v = value as Record<string, unknown>
  if (v.type === "stop") return true
  if (v.type === "query-result") return isQueryResultPayload(v)
  if (v.type !== "start") return false
  const strings = ["token", "storeRoot", "storeLogFile", "templatesDir", "assetRepoRoot", "release"] as const
  if (v.missionControlKey !== undefined && !(typeof v.missionControlKey === "string" && MISSION_CONTROL_KEY_RE.test(v.missionControlKey))) return false
  // Row 88 (R-16): same shape as the Mission Control key, and never equal to the token or that key.
  if (v.callerKey !== undefined && !(typeof v.callerKey === "string" && MISSION_CONTROL_KEY_RE.test(v.callerKey) && v.callerKey !== v.token && v.callerKey !== v.missionControlKey)) return false
  return v.hostname === "127.0.0.1" && strings.every((k) => typeof v[k] === "string" && (v[k] as string).length > 0)
}

/** 1.2.8 SR8-05: shape of the per-launch Mission Control key (32 bytes, lowercase hex). */
const MISSION_CONTROL_KEY_RE = /^[0-9a-f]{64}$/

export function isHostMessage(value: unknown): value is HostMessage {
  if (!value || typeof value !== "object") return false
  const v = value as Record<string, unknown>
  switch (v.type) {
    case "ready":
      return typeof v.url === "string" && typeof v.pid === "number" && typeof v.cwd === "string"
    case "stopped":
      return true
    case "error":
      return !!v.error && typeof (v.error as Record<string, unknown>).message === "string"
    case "log":
      return typeof v.message === "string" && typeof v.source === "string"
    case "query-run":
      return isQueryRunRequest(v)
    default:
      return false
  }
}

/** Error code of a thrown value: StoreError/StudioEngineError carry `code`; anything else is HOST_START_FAILED. */
export function errorPayload(error: unknown, fallbackCode = "HOST_START_FAILED"): HostErrorPayload {
  const code =
    error && typeof error === "object" && typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code
      : fallbackCode
  const details =
    error && typeof error === "object" && (error as { details?: unknown }).details && typeof (error as { details?: unknown }).details === "object"
      ? ((error as { details: Record<string, unknown> }).details)
      : undefined
  if (error instanceof Error) return { code, message: error.message, stack: error.stack, ...(details ? { details } : {}) }
  return { code, message: String(error), ...(details ? { details } : {}) }
}
