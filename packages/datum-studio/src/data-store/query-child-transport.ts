/**
 * Swarm 1.3.7 group G row G-6b1: `childProcessTransport`, the test stand-in for main's query broker (decision C85;
 * delta query process 3.5). It plays the `datum-query` utility process with a `child_process.fork` of `query-child.ts`
 * under Node (`execPath` = a Node 24 binary: bun has no node:sqlite, probe g_0a line 184), with the same rules as the
 * broker in DT main (G-6b2): one warm process, one query at a time, at most QUERY_QUEUE_MAX waiting (`reason queue`),
 * SIGKILL at `timeoutMs` -> `DATA_QUERY_TIMEOUT` and a replacement forked, an unexpected exit -> `reason crashed` and a
 * respawn, `dbPath` absolute and ending with docs/00_register/data/project.sqlite (`reason path`), `close()` ->
 * everything pending and later answers `reason stopped`.
 *
 * Used by bun and Node suites (G-6b1, G-6c, G-8, G-12b) through `queryClient(childProcessTransport({execPath}))`.
 * Production never uses it: the DS host gets main's broker as option `queryBroker`.
 */
import { fork, type ChildProcess } from "node:child_process"
import { isAbsolute } from "node:path"
import { fileURLToPath } from "node:url"
import { QUERY_QUEUE_MAX } from "./constants.ts"
import { DATA_FILE_REL } from "./data-path.ts"
import type { QueryTransport } from "./query-client.ts"
import { clampQueryLimits, type QueryFailureCode, type QueryResultPayload, type QueryRunRequest } from "./query-process.ts"

/** delta Q 3.2 `dbPath` rule (= DT protocol.ts QUERY_DB_SUFFIX), built from data-path.ts (G-V5 G4-4). */
const DB_SUFFIX = `/${DATA_FILE_REL}`

type ChildProcessTransport = QueryTransport & {
  /** Kill the query process; pending and later requests answer DATA_QUERY_UNAVAILABLE `reason stopped`. */
  close(): void
  /** pid of the current query process (tests: proves a replacement after a kill). */
  pid(): number | undefined
}

type Waiting = { request: QueryRunRequest; resolve: (result: QueryResultPayload) => void }

/** @internal test seam */
export function childProcessTransport(opts: { execPath: string; entry?: string }): ChildProcessTransport {
  const entry = opts.entry ?? fileURLToPath(new URL("./query-child.ts", import.meta.url))
  const queue: Waiting[] = []
  let child: ChildProcess | null = null
  let ready = false
  let closed = false
  let inflight: (Waiting & { timer: ReturnType<typeof setTimeout> }) | null = null

  const failure = (id: string, code: QueryFailureCode, message: string, reason?: string): QueryResultPayload =>
    reason ? { id, ok: false, code, message, details: { reason } } : { id, ok: false, code, message }

  function spawn() {
    ready = false
    const c = fork(entry, [], {
      execPath: opts.execPath,
      execArgv: ["--experimental-strip-types", "--no-warnings"],
      stdio: ["ignore", "ignore", "ignore", "ipc"],
      serialization: "json",
      env: {},
    })
    child = c
    c.on("message", (message: unknown) => onMessage(c, message))
    c.on("exit", () => gone(c))
    c.on("error", () => gone(c))
  }

  function onMessage(c: ChildProcess, message: unknown) {
    if (child !== c) return
    const m = message as { type?: unknown; id?: unknown } | null
    if (!m || typeof m !== "object") return
    if (m.type === "ready") {
      ready = true
      return pump()
    }
    if (m.type !== "result" || !inflight || m.id !== inflight.request.id) return
    const { type: _type, ...payload } = m as Record<string, unknown>
    finish(payload as unknown as QueryResultPayload)
  }

  /** The process `c` exited or failed to start (deliberate kills detach it first, so they never get here). */
  function gone(c: ChildProcess) {
    if (child !== c) return
    child = null
    ready = false
    if (inflight) {
      finish(failure(inflight.request.id, "DATA_QUERY_UNAVAILABLE", "the query process stopped unexpectedly; the query was not answered", "crashed"))
      return
    }
    // died before it was ready: fail the head request once, so a bad execPath cannot respawn forever
    const head = queue.shift()
    if (head) head.resolve(failure(head.request.id, "DATA_QUERY_UNAVAILABLE", "the query process could not start; the query was not run", "crashed"))
    pump()
  }

  function finish(result: QueryResultPayload) {
    if (!inflight) return
    clearTimeout(inflight.timer)
    const done = inflight
    inflight = null
    done.resolve(result)
    pump()
  }

  function pump() {
    if (closed || inflight || queue.length === 0) return
    if (!child) return spawn()
    if (!ready) return
    const next = queue.shift() as Waiting
    const timer = setTimeout(() => onTimeout(next.request.id), next.request.limits.timeoutMs)
    inflight = { ...next, timer }
    child.send({ type: "run", ...next.request })
  }

  function onTimeout(id: string) {
    if (!inflight || inflight.request.id !== id) return
    const c = child
    child = null
    ready = false
    c?.kill("SIGKILL")
    finish(failure(id, "DATA_QUERY_TIMEOUT", `the query did not finish within ${Math.round(inflight.request.limits.timeoutMs / 1000)} s and was stopped; narrow it (filter, index, fewer joins) and run it again`))
    if (!closed && !child) spawn()
  }

  return {
    run(request) {
      const id = typeof request?.id === "string" ? request.id : ""
      if (closed) return Promise.resolve(failure(id, "DATA_QUERY_UNAVAILABLE", "the query process is stopped", "stopped"))
      if (typeof request?.dbPath !== "string" || !isAbsolute(request.dbPath) || !request.dbPath.endsWith(DB_SUFFIX)) {
        return Promise.resolve(failure(id, "DATA_QUERY_UNAVAILABLE", "the database path is not the project database; the query was not run", "path"))
      }
      if (queue.length >= QUERY_QUEUE_MAX) return Promise.resolve(failure(id, "DATA_QUERY_UNAVAILABLE", "too many queries are waiting; run it again shortly", "queue"))
      return new Promise<QueryResultPayload>((resolve) => {
        queue.push({ request: { ...request, limits: clampQueryLimits(request.limits) }, resolve })
        pump()
      })
    },
    close() {
      if (closed) return
      closed = true
      const c = child
      child = null
      c?.kill("SIGKILL")
      if (inflight) {
        clearTimeout(inflight.timer)
        inflight.resolve(failure(inflight.request.id, "DATA_QUERY_UNAVAILABLE", "the query process is stopped", "stopped"))
        inflight = null
      }
      for (const w of queue.splice(0)) w.resolve(failure(w.request.id, "DATA_QUERY_UNAVAILABLE", "the query process is stopped", "stopped"))
    },
    pid: () => child?.pid,
  }
}
