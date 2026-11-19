/**
 * LocalStudioApi (row 31, studio spec §3.2): an in-process `HttpFetch` that routes `(method, path)` of the
 * kept MCP tools to local handlers ported from the Studio Next route bodies. It never opens a socket and
 * never calls `globalThis.fetch`; the MCP tools reach it through `ServerDeps.fetchImpl`
 * (vendor/scripts/studio/mcp/server.ts:37-40, tool-kit.ts `http()`, _http-client.ts:128-129).
 *
 * Checks, in order: origin = the configured base origin (anything else throws, i.e. "unreachable"; there is
 * no network fallback), method known, `x-internal-secret` = the per-process secret (HMAC + timingSafeEqual,
 * contract/auth.ts `secretEquals`; mismatch -> 401 without detail), route matched (404 / 405).
 * Unexpected handler errors become a generic 500 and are written to the persistent API log
 * (`<STUDIO_WORKSPACE_ROOT>/logs/api`, http/log.ts `apiLog`) with the stack trace; no stack reaches the tool.
 */
import { randomUUID } from "node:crypto"
import type { HttpFetch, HttpResponseLike } from "../../../vendor/scripts/studio/_http-client"
import { localStudioCaller, secretEquals } from "../../../vendor/src/lib/studio/contract/auth"
import { apiLog } from "../../../vendor/src/lib/studio/http/log"
import type { LocalMethod, RouteDef, RouteHandler } from "./types.ts"
import { runAsAgentWrite, LABELS_VERIFIED_PERSON_ONLY, type LabelsVerifiedRefusal } from "../../store-bridge/labels-verified.ts"
import { DOC_REV_PERSON_ONLY, DOC_REV_PERSON_ONLY_MESSAGE, type DocRevRefusal } from "../../store-bridge/doc-rev.ts"
import { nextCall } from "../mission/next-call.ts"

export const LOCAL_API_SOURCE = "datum-studio.local-api"
const METHODS: ReadonlySet<string> = new Set(["GET", "POST", "HEAD", "PATCH"])

interface CompiledRoute {
  def: RouteDef
  re: RegExp
  keys: string[]
}

function compile(def: RouteDef): CompiledRoute {
  const keys: string[] = []
  const body = def.pattern
    .split("/")
    .map((seg) => {
      const m = /^\[([a-z]+)\]$/.exec(seg)
      if (m) {
        keys.push(m[1])
        return "([^/]+)"
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
    })
    .join("/")
  return { def, re: new RegExp(`^${body}$`), keys }
}

export interface LocalStudioApiOptions {
  /** `config.baseUrl` of the session (normalizeBaseUrl form). Only this origin is served. */
  baseUrl: string
  /** Per-process random secret (`config.secret`); never logged. */
  secret: string
  /** The session agent id; every request runs as `localStudioCaller(agentId)`. */
  agentId: string
  routes: readonly RouteDef[]
  /** Row 50b (W-13): the session file root, handed to handlers as `rc.fileRoot` (R18 `path` reads). */
  fileRoot?: string
}

export interface LocalStudioApi {
  fetch: HttpFetch
  /** Number of requests served (tests, diagnostics). */
  served(): number
}

function jsonResponse(status: number, body: unknown, cid: string): Response {
  return Response.json(body, { status, headers: { "x-correlation-id": cid, "cache-control": "no-store" } })
}

/**
 * 1.3.3 row 61 (ST-9 item 2, U20): the answer to an agent request whose write raised `labels_verified`. The store
 * refused the revision (nothing is stored); route bodies map that unknown error to a generic 500, so the router
 * answers from the refusal recorded on the agent write scope. Code and details follow register section 2; the hint is
 * the register hint (mission/next-call.ts) and never names a way to write as the person.
 */
function labelsVerifiedRefused(r: LabelsVerifiedRefusal, cid: string): Response {
  const lead =
    r.cause === "figure-changed-after-check"
      ? "the figure changed after the person checked its labels: send labels_verified: false with this change"
      : "labels_verified: true is not accepted from an agent; nothing was stored"
  const { documentId: _doc, ...details } = r
  return jsonResponse(422, { error: `${lead}. ${nextCall(LABELS_VERIFIED_PERSON_ONLY)}`, code: LABELS_VERIFIED_PERSON_ONLY, details }, cid)
}

/**
 * 1.3.5 row RV-4 (spec 04 §1.6.1, U17): the answer to an agent request whose write changed the issue letter
 * (`meta.rev`). Nothing is stored; details `{field: "meta.rev", from, to}` (register 14.2); the hint never names a way
 * to write as the person.
 */
function docRevRefused(r: DocRevRefusal, cid: string): Response {
  const { documentId: _doc, ...details } = r
  return jsonResponse(422, { error: `${DOC_REV_PERSON_ONLY_MESSAGE} ${nextCall(DOC_REV_PERSON_ONLY)}`, code: DOC_REV_PERSON_ONLY, details }, cid)
}

function toLike(res: Response): HttpResponseLike {
  // Body read once; both readers share the same buffer.
  let buf: Promise<ArrayBuffer> | null = null
  const bytes = () => (buf ??= res.arrayBuffer())
  return {
    status: res.status,
    headers: { get: (n: string) => res.headers.get(n) },
    text: async () => new TextDecoder().decode(await bytes()),
    arrayBuffer: bytes,
  }
}

function abortError(signal: AbortSignal): Error {
  const reason = signal.reason
  return reason instanceof Error ? reason : Object.assign(new Error("aborted"), { name: "AbortError" })
}

export function createLocalStudioApi(opts: LocalStudioApiOptions): LocalStudioApi {
  const origin = new URL(opts.baseUrl).origin
  const compiled = opts.routes.map(compile)
  const caller = localStudioCaller(opts.agentId)
  let count = 0

  const match = (pathname: string): { route: CompiledRoute; params: Record<string, string> } | null => {
    for (const r of compiled) {
      const m = r.re.exec(pathname)
      if (!m) continue
      const params: Record<string, string> = {}
      try {
        r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])))
      } catch {
        return null
      }
      return { route: r, params }
    }
    return null
  }

  const fetchImpl: HttpFetch = async (url, init) => {
    let target: URL
    try {
      target = new URL(url)
    } catch {
      throw new Error("LocalStudioApi: invalid request URL")
    }
    // No network fallback: a foreign origin is a programming error, reported as unreachable by the caller.
    if (target.origin !== origin) throw new Error(`LocalStudioApi serves only ${origin}`)
    count++
    const method = (init.method ?? "GET").toUpperCase()
    const cid = randomUUID()
    if (!METHODS.has(method)) return toLike(jsonResponse(405, { error: "Method not allowed", code: "METHOD_NOT_ALLOWED" }, cid))
    const provided = init.headers["x-internal-secret"] ?? ""
    if (opts.secret === "" || provided === "" || !secretEquals(provided, opts.secret)) {
      return toLike(jsonResponse(401, { error: "Unauthorized", code: "UNAUTHORIZED" }, cid))
    }
    const hit = match(target.pathname)
    if (!hit) return toLike(jsonResponse(404, { error: "Route not found", code: "ROUTE_NOT_FOUND" }, cid))
    const handler: RouteHandler | undefined = hit.route.def.methods[method as LocalMethod]
    if (!handler) {
      const allow = Object.keys(hit.route.def.methods).join(", ")
      return toLike(new Response(JSON.stringify({ error: "Method not allowed", code: "METHOD_NOT_ALLOWED" }), { status: 405, headers: { allow, "content-type": "application/json", "x-correlation-id": cid } }))
    }
    const headers = new Headers()
    for (const [k, v] of Object.entries(init.headers)) if (k.toLowerCase() !== "x-internal-secret") headers.set(k, v)
    headers.set("x-correlation-id", cid)
    headers.set("x-studio-agent", opts.agentId)
    const req = new Request(target.toString(), { method, headers, ...(init.body !== undefined && method !== "GET" && method !== "HEAD" ? { body: init.body } : {}) })
    // Row 61: every handler runs inside the agent write scope; this router is the only door from an MCP session's
    // document tools to the store, so "inside the scope" means "an agent tool call".
    const run = runAsAgentWrite(opts.agentId, async (scope) => {
      const refused = (): Response | null => {
        if (!scope.refusal) return null
        if (scope.refusal.field === "meta.rev") {
          const r = scope.refusal
          apiLog({
            correlationId: cid,
            route: hit.route.def.pattern,
            method,
            source: LOCAL_API_SOURCE,
            level: "warn",
            message: "issue letter change from an agent refused",
            code: DOC_REV_PERSON_ONLY,
            status: 422,
            context: { routeId: hit.route.def.id, requester: caller.requester, documentId: r.documentId, from: r.from, to: r.to },
          })
          return docRevRefused(r, cid)
        }
        apiLog({
          correlationId: cid,
          route: hit.route.def.pattern,
          method,
          source: LOCAL_API_SOURCE,
          level: "warn",
          message: "labels_verified: true from an agent refused",
          code: LABELS_VERIFIED_PERSON_ONLY,
          status: 422,
          context: { routeId: hit.route.def.id, requester: caller.requester, documentId: scope.refusal.documentId, pointer: scope.refusal.pointer, cause: scope.refusal.cause },
        })
        return labelsVerifiedRefused(scope.refusal, cid)
      }
      try {
        const res = await handler(req, { params: hit.params, agentId: opts.agentId, caller, ...(opts.fileRoot ? { fileRoot: opts.fileRoot } : {}) })
        return refused() ?? res
      } catch (e) {
        const answer = refused()
        if (answer) return answer
        const err = e instanceof Error ? e : new Error(String(e))
        apiLog({
          correlationId: cid,
          route: hit.route.def.pattern,
          method,
          source: LOCAL_API_SOURCE,
          level: "error",
          message: `unexpected ${err.name} in local route`,
          code: "INTERNAL",
          status: 500,
          stack_trace: err.stack,
          context: { routeId: hit.route.def.id, requester: caller.requester },
        })
        return jsonResponse(500, { error: "Internal error", correlationId: cid }, cid)
      }
    })
    const signal = init.signal
    if (!signal) return toLike(await run)
    if (signal.aborted) throw abortError(signal)
    return toLike(
      await new Promise<Response>((resolve, reject) => {
        const onAbort = () => reject(abortError(signal))
        signal.addEventListener("abort", onAbort, { once: true })
        run.then(
          (r) => {
            signal.removeEventListener("abort", onAbort)
            resolve(r)
          },
          (e) => {
            signal.removeEventListener("abort", onAbort)
            reject(e)
          },
        )
      }),
    )
  }

  return { fetch: fetchImpl, served: () => count }
}
