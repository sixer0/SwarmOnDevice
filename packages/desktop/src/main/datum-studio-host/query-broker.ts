// Main-side broker of the `datum-query` utility process (G-6b2; decision C85; delta Q 3.3, R-G9).
//   host `query-run` -> checks (shape, dbPath, queue) -> clamp limits -> `run` to the warm query process, timer starts
//   <- `result` -> `query-result` to the host.  At `timeoutMs` main kills the process (DATA_QUERY_TIMEOUT) and forks a
//   replacement. `worker.terminate` cannot stop a running SQLite statement (g_0b_electron_probe.md:97-98); a killed
//   utility process stops in about 3 ms (:104-109), which is why the bound lives here and not in the DS host.
// One query at a time, at most QUERY_QUEUE_MAX waiting. Unexpected exits respawn; more than QUERY_RESTARTS_MAX within
// QUERY_RESTART_WINDOW_MS turn the broker off until the host restarts. No Electron import: `fork` is injected.
// Log lines carry id, code, counts and ms only: never SQL, params, values or the database path (R-G11).

import { existsSync, lstatSync } from "node:fs"
import { resolve } from "node:path"
import {
  clampQueryLimits,
  isQueryProcessCommand,
  isQueryProcessMessage,
  QUERY_FAILURE_CODES,
  isQueryRunRequest,
  QUERY_DB_SUFFIX,
  QUERY_QUEUE_MAX,
  QUERY_RESTART_WINDOW_MS,
  QUERY_RESTARTS_MAX,
  QUERY_SERVICE_NAME,
  QUERY_TIMEOUT_MS,
  type QueryFailureCode,
  type QueryProcessCommand,
  type QueryProcessMessage,
  type QueryProcessModule,
  type QueryResultFail,
  type QueryResultPayload,
  type QueryRunRequest,
  type QueryUnavailableReason,
} from "./protocol"

/** The part of Electron's UtilityProcess the broker uses (same shape as lifecycle.ts HostChild). */
export type QueryChild = {
  readonly pid: number | undefined
  postMessage(message: QueryProcessCommand): void
  on(event: "message", listener: (message: unknown) => void): unknown
  on(event: "exit", listener: (code: number) => void): unknown
  kill(): boolean
  stdout?: NodeJS.ReadableStream | null
  stderr?: NodeJS.ReadableStream | null
}

export type ForkQuery = (
  modulePath: string,
  args: string[],
  options: { cwd: string; env: Record<string, string>; serviceName: string; stdio: "pipe" },
) => QueryChild

export type QueryBrokerLog = (level: "info" | "warn" | "error", source: string, message: string, context?: Record<string, unknown>) => void

export type QueryBrokerOptions = {
  fork: ForkQuery
  /** Absolute path of the built entry (`out/main/datum-query.js`). */
  entryPath: string
  cwd: string
  env: Record<string, string>
  log: QueryBrokerLog
  /** Test seams. */
  now?: () => number
  exists?: (path: string) => boolean
  /** A fresh process that sends no `ready` within this long is killed and counted as a crash (default QUERY_TIMEOUT_MS). */
  readyTimeoutMs?: number
}

export type QueryBrokerState = "idle" | "on" | "off"

export type MainQueryBroker = {
  /** Forks the warm process (called when the host is ready). A missing entry turns the broker off. */
  start(): void
  /** Always resolves; the result's `id` is the request's. */
  run(request: QueryRunRequest): Promise<QueryResultPayload>
  /** Kills the process and answers everything pending with DATA_QUERY_UNAVAILABLE `stopped` (host stop path). */
  stop(): void
  readonly state: QueryBrokerState
  /** Pid of the current query process, if any (tests and diagnostics). */
  readonly pid: number | undefined
}

const SOURCE = "datum-query"

type Job = { request: QueryRunRequest; resolve: (result: QueryResultPayload) => void }
type Proc = { child: QueryChild; ready: boolean; expectedExit: boolean; readyTimer?: ReturnType<typeof setTimeout> }

function fail(id: string, code: QueryFailureCode, message: string, details?: Record<string, unknown>): QueryResultFail {
  return { id, ok: false, code, message, ...(details ? { details } : {}) }
}

function unavailable(id: string, reason: QueryUnavailableReason, message: string) {
  return fail(id, "DATA_QUERY_UNAVAILABLE", message, { reason })
}

/** Delta Q 3.2: absolute, normalised, ends with the register data file, `lstat` is a regular file (not a link). */
export function queryPathAllowed(dbPath: string): boolean {
  if (!dbPath.startsWith("/") || resolve(dbPath) !== dbPath || !dbPath.endsWith(QUERY_DB_SUFFIX)) return false
  try {
    return lstatSync(dbPath).isFile()
  } catch {
    return false
  }
}

export function createQueryBroker(opts: QueryBrokerOptions): MainQueryBroker {
  const now = opts.now ?? Date.now
  const exists = opts.exists ?? existsSync
  const readyTimeoutMs = opts.readyTimeoutMs ?? QUERY_TIMEOUT_MS
  let state: QueryBrokerState = "idle"
  let proc: Proc | undefined
  let inflight: (Job & { timer: ReturnType<typeof setTimeout>; sentAt: number }) | undefined
  const queue: Job[] = []
  const crashes: number[] = []

  function finish(job: Job, result: QueryResultPayload, sentAt?: number) {
    const ms = sentAt === undefined ? 0 : now() - sentAt
    const context: Record<string, unknown> = { id: job.request.id, ms }
    if (result.ok) context.rowCount = result.rowCount
    else context.code = result.code
    if (!result.ok && result.details && typeof result.details.reason === "string") context.reason = result.details.reason
    opts.log(result.ok ? "info" : "warn", SOURCE, result.ok ? "query answered" : "query refused", context)
    job.resolve(result)
  }

  function turnOff(reason: string) {
    if (state === "off") return
    state = "off"
    if (reason === "host-stop") opts.log("info", SOURCE, "query broker stopped with the host", { queued: queue.length })
    else opts.log("error", SOURCE, "query broker off until the host restarts", { reason, queued: queue.length })
    const current = proc
    proc = undefined
    if (current) killProc(current)
    if (inflight) {
      const job = inflight
      inflight = undefined
      clearTimeout(job.timer)
      finish(job, unavailable(job.request.id, "stopped", "the query process is stopped"), job.sentAt)
    }
    for (const job of queue.splice(0)) finish(job, unavailable(job.request.id, "stopped", "the query process is stopped"))
  }

  function killProc(p: Proc) {
    p.expectedExit = true
    if (p.readyTimer) clearTimeout(p.readyTimer)
    try {
      p.child.kill()
    } catch {}
  }

  function spawn() {
    if (state === "off") return
    let child: QueryChild
    try {
      child = opts.fork(opts.entryPath, [], { cwd: opts.cwd, env: opts.env, serviceName: QUERY_SERVICE_NAME, stdio: "pipe" })
    } catch (error) {
      opts.log("error", SOURCE, "query process fork failed", { error: error instanceof Error ? error.name : "unknown" })
      return crashed()
    }
    const p: Proc = { child, ready: false, expectedExit: false }
    proc = p
    state = "on"
    p.readyTimer = setTimeout(() => {
      if (proc !== p || p.ready) return
      opts.log("error", SOURCE, "query process not ready in time; killed", { timeoutMs: readyTimeoutMs })
      killProc(p)
      proc = undefined
      crashed()
    }, readyTimeoutMs)
    child.on("message", (message: unknown) => onMessage(p, message))
    child.on("exit", (code: number) => onExit(p, code))
    // The query module writes nothing it reads from the database to stdout/stderr; only lengths are logged here.
    child.stdout?.on("data", (chunk: Buffer) => opts.log("info", `${SOURCE}.stdout`, "output", { bytes: chunk.length }))
    child.stderr?.on("data", (chunk: Buffer) => opts.log("warn", `${SOURCE}.stderr`, "output", { bytes: chunk.length }))
  }

  function onMessage(p: Proc, message: unknown) {
    if (proc !== p) return
    if (!isQueryProcessMessage(message)) {
      opts.log("warn", SOURCE, "malformed message from the query process dropped")
      return
    }
    if (message.type === "ready") {
      p.ready = true
      if (p.readyTimer) clearTimeout(p.readyTimer)
      return pump()
    }
    const { type: _type, ...payload } = message
    if (!inflight || inflight.request.id !== payload.id) {
      opts.log("warn", SOURCE, "result with an unknown id dropped", { id: payload.id })
      return
    }
    const job = inflight
    inflight = undefined
    clearTimeout(job.timer)
    if (payload.ok && payload.rows.length > job.request.limits.rows) {
      finish(job, fail(job.request.id, "DATA_QUERY_INVALID", "the query process returned more rows than the limit"), job.sentAt)
    } else {
      finish(job, payload, job.sentAt)
    }
    pump()
  }

  function onExit(p: Proc, code: number) {
    if (p.readyTimer) clearTimeout(p.readyTimer)
    if (p.expectedExit || state === "off") return
    if (proc === p) proc = undefined
    opts.log("error", SOURCE, "query process exited unexpectedly", { code })
    crashed()
  }

  function crashed() {
    if (state === "off") return
    if (inflight) {
      const job = inflight
      inflight = undefined
      clearTimeout(job.timer)
      finish(job, unavailable(job.request.id, "crashed", "the query process crashed"), job.sentAt)
    }
    const t = now()
    crashes.push(t)
    while (crashes.length > 0 && t - crashes[0]! > QUERY_RESTART_WINDOW_MS) crashes.shift()
    if (crashes.length > QUERY_RESTARTS_MAX) return turnOff("restarts")
    spawn()
    pump()
  }

  function onTimeout(job: Job) {
    if (!inflight || inflight.request.id !== job.request.id) return
    const sentAt = inflight.sentAt
    inflight = undefined
    const timeoutMs = job.request.limits.timeoutMs
    finish(job, fail(job.request.id, "DATA_QUERY_TIMEOUT", `the query ran longer than ${timeoutMs} ms and was stopped`, { timeoutMs }), sentAt)
    const current = proc
    proc = undefined
    if (current) killProc(current)
    // A deliberate kill is not a crash: it does not count toward QUERY_RESTARTS_MAX.
    spawn()
    pump()
  }

  function pump() {
    if (state === "off" || inflight || queue.length === 0) return
    if (!proc) spawn()
    if (!proc || !proc.ready) return
    const job = queue.shift()!
    const sentAt = now()
    const timer = setTimeout(() => onTimeout(job), job.request.limits.timeoutMs)
    inflight = { ...job, timer, sentAt }
    try {
      proc.child.postMessage({ type: "run", ...job.request })
    } catch {
      // The process is gone; its exit event (or the timer) answers the job.
    }
  }

  return {
    get state() {
      return state
    },
    get pid() {
      return proc?.child.pid
    },
    start() {
      if (state !== "idle" || proc) return
      if (!exists(opts.entryPath)) {
        opts.log("error", SOURCE, "query process entry missing; queries are unavailable", { file: "datum-query.js" })
        return turnOff("entry")
      }
      spawn()
    },
    run(request) {
      const id = typeof (request as { id?: unknown })?.id === "string" ? (request as { id: string }).id : ""
      if (!isQueryRunRequest(request)) return Promise.resolve(fail(id, "DATA_QUERY_INVALID", "malformed query request"))
      if (state === "off") return Promise.resolve(unavailable(id, "stopped", "the query process is stopped"))
      if (!queryPathAllowed(request.dbPath)) return Promise.resolve(unavailable(id, "path", "the project database path is not allowed"))
      if (queue.length >= QUERY_QUEUE_MAX) {
        opts.log("warn", SOURCE, "query refused", { id, code: "DATA_QUERY_UNAVAILABLE", reason: "queue", queued: queue.length })
        return Promise.resolve(unavailable(id, "queue", `more than ${QUERY_QUEUE_MAX} queries are waiting`))
      }
      if (inflight?.request.id === id || queue.some((j) => j.request.id === id))
        return Promise.resolve(fail(id, "DATA_QUERY_INVALID", "a query with this id is already pending"))
      if (state === "idle" && !proc && !exists(opts.entryPath)) {
        turnOff("entry")
        return Promise.resolve(unavailable(id, "stopped", "the query process is stopped"))
      }
      const clamped: QueryRunRequest = { ...request, limits: clampQueryLimits(request.limits) }
      return new Promise<QueryResultPayload>((resolveJob) => {
        queue.push({ request: clamped, resolve: resolveJob })
        pump()
      })
    },
    stop() {
      turnOff("host-stop")
    },
  }
}

// ── The query process side (run by the `datum-query` entry, src/main/datum-query.ts) ──

export type QueryParentPortLike = {
  postMessage(message: QueryProcessMessage): void
  on(event: "message", listener: (event: { data: unknown }) => void): void
}

/**
 * Loads the DS query module, posts `ready` once, then answers each valid `run` with one `result` carrying the same id.
 * A malformed `run` is ignored (main's timer answers it). A load failure exits the process, which main counts as a crash.
 * Writes nothing to stdout/stderr: no SQL, params or values leave this process except in the `result` message.
 */
export function runQueryProcess(port: QueryParentPortLike, load: () => Promise<QueryProcessModule>, opts: { exit?: (code: number) => void } = {}) {
  const exit = opts.exit ?? ((code: number) => process.exit(code))
  return load().then(
    (mod) => {
      port.on("message", (event) => {
        const command = event.data
        if (!isQueryProcessCommand(command)) return
        const { type: _type, ...request } = command
        const reply = (result: QueryResultPayload) => port.postMessage({ type: "result", ...result, id: request.id })
        let answer: QueryResultPayload | Promise<QueryResultPayload>
        try {
          answer = mod.runQueryRequest(request)
        } catch (error) {
          return reply(thrownResult(request.id, error))
        }
        if (!(answer instanceof Promise)) return reply(answer)
        void answer.then(reply, (error: unknown) => reply(thrownResult(request.id, error)))
      })
      port.postMessage({ type: "ready" })
    },
    () => exit(1),
  )
}

function thrownResult(id: string, error: unknown): QueryResultFail {
  const code = error && typeof error === "object" ? (error as { code?: unknown }).code : undefined
  const known = typeof code === "string" && (QUERY_FAILURE_CODES as readonly string[]).includes(code)
  return fail(id, known ? (code as QueryFailureCode) : "DATA_QUERY_INVALID", error instanceof Error ? error.message : "query failed")
}
