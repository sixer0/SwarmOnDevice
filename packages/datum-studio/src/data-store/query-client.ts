/**
 * Swarm 1.3.7 group G row G-6b1: the host-side query client (decision C85; delta query process 3.5; register rev 2
 * section 2.1 #31-32, section 5 #7-8 and #11-16).
 *
 * `queryClient(transport).run(input)` is the only way the DS host runs an agent query. It never opens the database
 * and never runs SQL in the host:
 *  - the transport is main's broker over the host parent port (option `queryBroker` of `startStudioHostServer`,
 *    built by DT host-runner.ts) or, in tests, `childProcessTransport` (`query-child-transport.ts`);
 *  - no transport -> `DATA_QUERY_UNAVAILABLE` `details.reason` `no-broker` (never unbounded in the host);
 *  - host-side deadline `timeoutMs + QUERY_GRACE_MS`: no answer by then -> `DATA_QUERY_TIMEOUT`, a late answer is
 *    dropped (main's own kill at `timeoutMs` normally answers first, G-6b2).
 * `run` always resolves (never rejects) with the delta Q 3.2 result payload. Log lines carry the request id, code,
 * counts and ms only, never SQL text or values (R-G11).
 */
import { randomBytes } from "node:crypto"
import { QUERY_GRACE_MS } from "./constants.ts"
import type { QueryParam } from "./query-guard.ts"
import { clampQueryLimits, QUERY_FAILURE_CODES, QUERY_LIMITS_DEFAULT, requestProblem, type QueryLimits, type QueryResultPayload, type QueryRunRequest } from "./query-process.ts"

/** Structurally = DT protocol.ts `QueryBroker`: resolves one run request; must never reject (a rejection is mapped). */
export type QueryTransport = { run(request: QueryRunRequest): Promise<QueryResultPayload> }

export type QueryClientInput = {
  /** Absolute path of the project database, computed by the host (spec 2.1); never from tool arguments. */
  dbPath: string
  sql: string
  params?: QueryParam[]
  /** Missing values take QUERY_LIMITS_DEFAULT; every value is clamped to QUERY_LIMITS_MAX, never raised. */
  limits?: Partial<QueryLimits>
}

export type QueryClientLog = (level: "info" | "warn" | "error", source: string, message: string, context?: Record<string, unknown>) => void

export type QueryClient = { run(input: QueryClientInput): Promise<QueryResultPayload> }

const SOURCE = "datum-studio.data-query"

export function queryClient(transport: QueryTransport | null | undefined, opts: { log?: QueryClientLog; graceMs?: number } = {}): QueryClient {
  const graceMs = opts.graceMs ?? QUERY_GRACE_MS
  const log: QueryClientLog = (level, source, message, context) => {
    try {
      opts.log?.(level, source, message, context)
    } catch {
      // a failing log sink must not break a query
    }
  }
  return {
    run(input) {
      const id = randomBytes(8).toString("hex")
      const request: QueryRunRequest = {
        id,
        dbPath: input?.dbPath,
        sql: input?.sql,
        params: input?.params ?? [],
        limits: clampQueryLimits({ ...QUERY_LIMITS_DEFAULT, ...(input?.limits ?? {}) }),
      }
      const bad = requestProblem(request)
      if (bad) return Promise.resolve({ id, ok: false, code: "DATA_QUERY_INVALID", message: bad })
      if (!transport || typeof transport.run !== "function") {
        log("warn", SOURCE, "query refused: no query broker", { id, code: "DATA_QUERY_UNAVAILABLE" })
        return Promise.resolve({ id, ok: false, code: "DATA_QUERY_UNAVAILABLE", message: "the query process is not available in this host; the query was not run", details: { reason: "no-broker" } })
      }
      return withDeadline(transport, request, request.limits.timeoutMs + graceMs, log)
    },
  }
}

function withDeadline(transport: QueryTransport, request: QueryRunRequest, deadlineMs: number, log: QueryClientLog): Promise<QueryResultPayload> {
  const id = request.id
  return new Promise<QueryResultPayload>((resolve) => {
    let settled = false
    const settle = (result: QueryResultPayload) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (!result.ok) log(result.code === "DATA_QUERY_TIMEOUT" || result.code === "DATA_QUERY_UNAVAILABLE" ? "warn" : "info", SOURCE, "query refused", { id, code: result.code, reason: result.details?.reason })
      resolve(result)
    }
    const timer = setTimeout(() => settle({ id, ok: false, code: "DATA_QUERY_TIMEOUT", message: `the query did not finish within ${Math.round(request.limits.timeoutMs / 1000)} s and was stopped; narrow it (filter, index, fewer joins) and run it again` }), deadlineMs)
    let answer: Promise<QueryResultPayload>
    try {
      answer = Promise.resolve(transport.run(request))
    } catch {
      answer = Promise.reject(new Error("transport threw"))
    }
    answer.then(
      (result) => {
        if (settled) {
          log("warn", SOURCE, "late query answer dropped", { id })
          return
        }
        settle(isAnswerTo(id, result) ? result : { id, ok: false, code: "DATA_QUERY_UNAVAILABLE", message: "the query process gave a malformed answer; the result was not used", details: { reason: "crashed" } })
      },
      () => settle({ id, ok: false, code: "DATA_QUERY_UNAVAILABLE", message: "the query channel failed; the query was not answered", details: { reason: "crashed" } }),
    )
  })
}

/** A payload for request `id`: ok with typed columns, rows and a 64-hex hash, or a failure with a listed code. */
function isAnswerTo(id: string, value: unknown): value is QueryResultPayload {
  if (!value || typeof value !== "object") return false
  const v = value as Record<string, unknown>
  if (v.id !== id) return false
  if (v.ok === false) return typeof v.code === "string" && (QUERY_FAILURE_CODES as readonly string[]).includes(v.code) && typeof v.message === "string"
  return (
    v.ok === true &&
    Array.isArray(v.columns) &&
    Array.isArray(v.rows) &&
    v.rows.every((r) => Array.isArray(r) && r.length === (v.columns as unknown[]).length) &&
    typeof v.rowCount === "number" &&
    typeof v.truncated === "boolean" &&
    typeof v.resultSha256 === "string" &&
    /^[0-9a-f]{64}$/.test(v.resultSha256)
  )
}
