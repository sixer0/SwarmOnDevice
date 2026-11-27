/**
 * One MCP server per MCP session (row 31, studio spec §3.2 "Each MCP session over HTTP gets its own
 * McpSession"). Built on the vendored `createStudioMcpServer` (resources, prompts, instructions kept
 * verbatim), with `tools/list` and `tools/call` replaced by the host table (tool-table.ts):
 * the 23 row 31 tools + registered extensions, `studio_draft_check` never listed or callable.
 *
 * Every Studio call of a vendored tool goes to the session's LocalStudioApi (`fetchImpl`); there is no
 * `globalThis.fetch` default left on this path (server.ts:79 is only reached when fetchImpl is absent).
 */
import type { Server } from "@modelcontextprotocol/sdk/server/index.js"
import { CallToolRequestSchema, ErrorCode, ListResourcesRequestSchema, ListToolsRequestSchema, McpError, ReadResourceRequestSchema, type CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import type { HttpFetch } from "../../vendor/scripts/studio/_http-client"
import { TOOLSETS, type StudioMcpConfig, type Toolset } from "../../vendor/scripts/studio/mcp/config"
import { McpToolError, REAL_NODE_FS, redactSecret, type NodeFs } from "../../vendor/scripts/studio/mcp/safety"
import { createStudioMcpServer } from "../../vendor/scripts/studio/mcp/server"
import { executeTool, McpSession, newCallId, TOOLS, type ToolDef } from "../../vendor/scripts/studio/mcp/tools"
import { MISSION_GUIDE_NAME, MISSION_GUIDE_URI, missionGuideText } from "./mission/mission-guide.ts"
import { DATA_GUIDE_NAME, DATA_GUIDE_TOOL, DATA_GUIDE_URI, dataGuideText } from "./data/data-guide.ts"
import { DIAGRAM_CAPACITY_NAME, DIAGRAM_CAPACITY_URI, capacityGuideText } from "./capacity-guide.ts"
import { DIAGRAM_GUIDE_NAME, DIAGRAM_GUIDE_URI, DIAGRAM_KINDS_GUIDE_NAME, DIAGRAM_KINDS_GUIDE_URI, DIAGRAM_VISIO_GUIDE_NAME, DIAGRAM_VISIO_GUIDE_URI, diagramGuideText, diagramKindsGuideText, diagramVisioGuideText } from "./diagram-guide.ts"
import { ASSET_TOOL_NAME, assetHostExtension } from "./asset-tool.ts"
import { FIGURE_LOCK_TOOL, FIGURE_LOCKED, FIGURE_LOCKS, withFigureLock, type FigureLockRegistry } from "./figure-lock.ts"
import { requestCarriesMissionControlKey } from "./http-server.ts"
import { HOST_DROPPED_TOOLS, HOST_EXTRA_TOOLSETS, HOST_KEPT_TOOLS, sessionForCall, sessionLogRef, type CallerProofReason, type HostRememberedBasis, type HostToolExtension, type HostToolNext, type HostToolSession } from "./tool-table.ts"

/** Row 50b (S9-01): the figure-lock holder label of an attested session (its id is never logged). */
const ATTESTED_HOLDER = "attested-session"

/**
 * 1.2.9 row 50b (S9-01 High, AC-C01): attestation is bound to each request. A call on a session opened as attested keeps
 * `attested` only when the HTTP request that carries it also carried the Mission Control key (http-server.ts checks it,
 * timing-safe, on every request). A call over HTTP whose request lacked the key, or whose key result is unknown, runs
 * unattested (fail closed). An in-process call (no HTTP request info, no endpoint context) keeps the session's value.
 */
function attestedForRequest(s: HostToolSession, overHttp: boolean, keyOnRequest: boolean | undefined): HostToolSession {
  if (s.attested !== true) return s
  if (keyOnRequest === true || (!overHttp && keyOnRequest === undefined)) return s
  const { attested: _drop, ...rest } = s
  return rest
}

export interface HostServerDeps {
  /** Session config (vendored loadConfig shape). `toolsets` = the host's active toolsets. */
  config: StudioMcpConfig
  fetchImpl: HttpFetch
  session: HostToolSession
  extensions: readonly HostToolExtension[]
  repoRoot: string
  log: (line: string) => void
  nfs?: NodeFs
  now?: () => number
  /** Row 57 (S-02): per-figure lock registry for studio_figure_revise; default = the process-wide one. */
  figureLocks?: FigureLockRegistry
  /** Row 69/77 (MC-8): project folder of the mission owning a document or rendered file (relative `downloadDir`). */
  projectDirOf?: (ref: { documentId?: string; fileId?: string }) => string | null | Promise<string | null>
  /** 1.3.8 row 90 (R-16): the per-launch caller key bytes (start.ts); absent = no call is proven. Never logged. */
  callerKey?: Buffer
}

export interface ListedTool {
  name: string
  title?: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: Record<string, unknown>
}

function hostToolsets(t: ToolDef): readonly Toolset[] {
  return [...t.toolsets, ...(HOST_EXTRA_TOOLSETS[t.name] ?? [])]
}

/** The vendored tools the host keeps, in HOST_KEPT_TOOLS order (missing name = startup error). */
export function keptToolDefs(): ToolDef[] {
  const dropped: readonly string[] = HOST_DROPPED_TOOLS
  return HOST_KEPT_TOOLS.map((n) => {
    const t = TOOLS.find((x) => x.name === n)
    if (!t || dropped.includes(n)) throw new Error(`vendored MCP tool ${n} is missing`)
    return t
  })
}

/** Tools active for a toolset selection (vendored kept + extensions). */
export function activeHostTools(
  toolsets: readonly Toolset[],
  extensions: readonly HostToolExtension[],
): { vendored: ToolDef[]; extensions: HostToolExtension[]; wrappers: Map<string, HostToolExtension> } {
  const on = (ts: readonly Toolset[]) => ts.some((t) => toolsets.includes(t))
  const vendored = keptToolDefs().filter((t) => on(hostToolsets(t)))
  // Row 119b: a wrapper follows its kept tool (active when the kept tool is), never adds a tool.
  const wrappers = new Map(extensions.filter((e) => e.wraps === true && vendored.some((t) => t.name === e.name)).map((e) => [e.name, e] as const))
  return { vendored, extensions: extensions.filter((e) => e.wraps !== true && on(e.toolsets)), wrappers }
}

export function createHostMcpServer(deps: HostServerDeps): Server {
  const { config } = deps
  const secret = config.secret
  // Vendored executeTool re-checks vendored toolsets (L-2); the host gate below is the authority, so the
  // executor gets every toolset (otherwise studio_registry, vendored in `reports` only, would fail under a
  // `documents`-only selection although spec §5.1 moved it to `documents`).
  const execConfig: StudioMcpConfig = { ...config, toolsets: [...TOOLSETS] }
  const server = createStudioMcpServer({ config, fetchImpl: deps.fetchImpl, repoRoot: deps.repoRoot, log: deps.log, ...(deps.nfs ? { nfs: deps.nfs } : {}), ...(deps.now ? { now: deps.now } : {}) })
  // Row 50c (1.2.6, W-13 N-106): `studio_asset_put` is a host built-in (toolset `write`), listed after the given
  // extensions; a caller that registers its own extension of that name keeps it (no name twice).
  const extensions = deps.extensions.some((e) => e.name === ASSET_TOOL_NAME) ? deps.extensions : [...deps.extensions, assetHostExtension()]
  const active = activeHostTools(config.toolsets, extensions)
  const toolDeps = { config: execConfig, fetchImpl: deps.fetchImpl, nfs: deps.nfs ?? REAL_NODE_FS, session: new McpSession(), ...(deps.now ? { now: deps.now } : {}), ...(deps.projectDirOf ? { projectDirOf: deps.projectDirOf } : {}) }
  // Row 50b / 68b (S9-01): a line of an attested session carries `attested: true` and never the session id.
  const sessionRef = sessionLogRef(deps.session)
  // Row 68b: the opened attestation rides on every call session (log lines only), so a keyless replay still hides the id.
  const opened = deps.session.attested === true ? { openedAttested: true as const } : {}
  const emit = (rec: Record<string, unknown>) =>
    deps.log(redactSecret(JSON.stringify({ ts: new Date().toISOString(), source: "datum-studio-host.mcp", ...sessionRef, agentId: deps.session.agentId, ...rec }), secret))

  // Row 169: the MissionDoc guide resource, listed and readable while studio_mission_create is active. The vendored
  // resources/list and resources/read handlers stay as they are (vendor files unchanged): they are taken from the
  // SDK's handler map and called for every other uri.
  // Row 178: the diagram block guide, listed and readable while a figure tool (studio_figure_preview) is active.
  const missionOn = active.extensions.some((e) => e.name === "studio_mission_create")
  const figureOn = active.vendored.some((t) => t.name === "studio_figure_preview")
  // 1.3.7 G-9b: the data guide, listed and readable while studio_data_open is active (register G rev 2 section 1).
  const dataOn = active.extensions.some((e) => e.name === DATA_GUIDE_TOOL)
  if (missionOn || figureOn || dataOn) {
    type Handler = (req: unknown, extra: unknown) => Promise<Record<string, unknown>>
    const handlers = (server as unknown as { _requestHandlers?: Map<string, Handler> })._requestHandlers
    const vendoredList = handlers?.get("resources/list")
    const vendoredRead = handlers?.get("resources/read")
    if (!vendoredList || !vendoredRead) throw new Error("vendored MCP resource handlers are missing")
    const guides: Array<{ uri: string; name: string; title: string; description: string; mimeType: string; text: () => string }> = []
    if (missionOn) guides.push({ uri: MISSION_GUIDE_URI, name: MISSION_GUIDE_NAME, title: "MissionDoc shape for studio_mission_create", description: "Required fields, kind/size/tier enums, deps N:B / N:C, mission types and a minimal valid example.", mimeType: "text/markdown", text: missionGuideText })
    if (figureOn) guides.push({ uri: DIAGRAM_GUIDE_URI, name: DIAGRAM_GUIDE_NAME, title: "Diagram block fields", description: "Block, spec, node, class, edge and zone fields; family, shape, mark and edge kind enums; a minimal valid diagram block. How many nodes a family holds per width: " + DIAGRAM_CAPACITY_URI + ".", mimeType: "text/markdown", text: diagramGuideText })
    // Swarm 1.2.8 row 52 (VIS-0b, N8-474, C12 OP-18-1): the 1.2.8 diagram contract fields, beside the diagram guide.
    if (figureOn) guides.push({ uri: DIAGRAM_VISIO_GUIDE_URI, name: DIAGRAM_VISIO_GUIDE_NAME, title: "Diagram Visio fields", description: "Basic Flowchart, Cross-Functional and BPMN Basic shape sets; lanes, phases, pools; connector route, glue, via, arrowheads, dash, weight, label_at, jumps.", mimeType: "text/markdown", text: diagramVisioGuideText })
    // Swarm 1.3.8 row 75a (F11-A 6, U28 Q9): the fields of the seven F11 kinds, flow direction and tiers, beside the diagram guide.
    if (figureOn) guides.push({ uri: DIAGRAM_KINDS_GUIDE_URI, name: DIAGRAM_KINDS_GUIDE_NAME, title: "Diagram kind fields", description: "Fields and rules of sld, sequence, gatetree, rack, relmatrix, timeline and scaleplan; flow direction and rank limits; tiers.", mimeType: "text/markdown", text: diagramKindsGuideText })
    // Swarm 1.3.3 row 37 (ST-1 item 5, C13): the capacity table per family and width, beside the diagram guide.
    if (figureOn) guides.push({ uri: DIAGRAM_CAPACITY_URI, name: DIAGRAM_CAPACITY_NAME, title: "Diagram capacity", description: "How many nodes, tiers, ranks or rows each diagram family holds at 128 mm (text) and 166 mm (full), and the refusal above the limit.", mimeType: "text/markdown", text: capacityGuideText })
    if (dataOn) guides.push({ uri: DATA_GUIDE_URI, name: DATA_GUIDE_NAME, title: "Project database tools", description: "Call order of the studio_data_* tools, migration step fields, evidence tokens to cite, and one fix line per DATA_ refusal and check finding.", mimeType: "text/markdown", text: dataGuideText })
    server.setRequestHandler(ListResourcesRequestSchema, async (req, extra) => {
      const base = await vendoredList(req, extra)
      return { ...base, resources: [...((base.resources as unknown[]) ?? []), ...guides.map(({ text: _t, ...r }) => r)] }
    })
    server.setRequestHandler(ReadResourceRequestSchema, async (req, extra) => {
      const g = guides.find((x) => x.uri === req.params.uri)
      if (g) return { contents: [{ uri: g.uri, mimeType: "text/markdown", text: g.text() }] }
      return (await vendoredRead(req, extra)) as { contents: Array<{ uri: string; text: string }> }
    })
  }

  server.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      ...active.vendored.map((t) => {
        const { title, ...hints } = t.annotations
        const w = active.wrappers.get(t.name)
        if (w) return { name: t.name, title: w.title, description: w.description, inputSchema: w.inputSchema, annotations: { ...hints, ...(w.annotations ?? {}) } }
        return { name: t.name, title, description: t.description, inputSchema: t.inputSchema, annotations: hints }
      }),
      ...active.extensions.map((e) => ({ name: e.name, title: e.title, description: e.description, inputSchema: e.inputSchema, ...(e.annotations ? { annotations: e.annotations } : {}) })),
    ],
  }))

  // 1.3.8 row 90 (SEC 5.5 Log, N-13): one CALLER_PROOF_INVALID line per reason per MCP session; never a MAC, key or meta value.
  const proofReasonsLogged = new Set<CallerProofReason>()
  const onInvalid = (tool: string) => (reason: CallerProofReason) => {
    if (proofReasonsLogged.has(reason)) return
    proofReasonsLogged.add(reason)
    emit({ level: "warn", event: "CALLER_PROOF_INVALID", code: "CALLER_PROOF_INVALID", reason, tool })
  }

  server.setRequestHandler(CallToolRequestSchema, async (req, extra): Promise<CallToolResult> => {
    const name = req.params.name
    const args = (req.params.arguments ?? {}) as Record<string, unknown>
    // Row 50b (S9-01): attested only when this request carried the Mission Control key; row 188: the caller's session.
    // Row 90 (R-16): callerProven per call from `studio/callerProof`, bound to this tool name and the host's caller key.
    const proofCheck = { toolName: name, ...(deps.callerKey ? { callerKey: deps.callerKey } : {}), ...(deps.now ? { now: deps.now() } : {}), onInvalid: onInvalid(name) }
    const callSession = { ...attestedForRequest(sessionForCall(deps.session, req.params._meta, proofCheck), extra?.requestInfo !== undefined, requestCarriesMissionControlKey()), ...opened }
    // Row 50b: a call on an attested session that ran unattested is marked on its tool_call line (no id, no key).
    const keyLine = deps.session.attested === true && callSession.attested !== true ? { requestAttested: false } : {}
    const ext = active.extensions.find((e) => e.name === name)
    if (ext) {
      const t0 = Date.now()
      try {
        const out = await ext.call(args, callSession)
        emit({ level: out.isError ? "error" : "info", event: "tool_call", tool: name, ok: out.isError !== true, durationMs: Date.now() - t0, ...keyLine })
        return out
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e))
        emit({ level: "error", event: "tool_call", tool: name, ok: false, code: "INTERNAL_ERROR", stack_trace: err.stack, ...keyLine })
        throw new McpError(ErrorCode.InternalError, "galat internal")
      }
    }
    if (!active.vendored.some((t) => t.name === name)) throw new McpError(ErrorCode.InvalidParams, `alat tidak dikenal: ${name}`)
    // Row 57 (S-02, N-024): one figure_revise per {documentId, pid} at a time, across sessions; released in finally.
    if (name === FIGURE_LOCK_TOOL) {
      // Row 50b (S9-01): the holder is logged by another session when it is refused; an attested id never is.
      const holder = { sessionId: "sessionId" in sessionRef ? sessionRef.sessionId : ATTESTED_HOLDER, agentId: deps.session.agentId, since: Date.now() }
      return withFigureLock(deps.figureLocks ?? FIGURE_LOCKS, args, holder, newCallId, () => runKept(name, args, callSession), (k, by) =>
        emit({ level: "warn", event: "tool_call", tool: name, ok: false, code: FIGURE_LOCKED, documentId: k.documentId, [k.by]: k.figure, heldBySession: by.sessionId, heldForMs: Date.now() - by.since }),
      )
    }
    return runKept(name, args, callSession)
  })

  /** A kept vendored tool: through its wrapper when one is registered (row 119b), else unwrapped. */
  async function runKept(name: string, args: Record<string, unknown>, callSession: HostToolSession): Promise<CallToolResult> {
    const wrapper = active.wrappers.get(name)
    if (wrapper) {
      // Row 119b: the wrapper decides; `next` is the unwrapped vendored call below (same logging, same envelope).
      const t0 = Date.now()
      let out: CallToolResult
      try {
        const next: HostToolNext = Object.assign((a: Record<string, unknown>) => runVendored(name, a), {
          basis: {
            get: (documentId: string) => toolDeps.session.get(documentId),
            restore: (documentId: string, saved: HostRememberedBasis | null) => {
              if (saved) toolDeps.session.remember(documentId, saved.revisionNo, saved.from, Date.parse(saved.at))
              else toolDeps.session.forget(documentId)
            },
          },
        })
        out = await wrapper.call(args, callSession, next)
      } catch (e) {
        if (e instanceof McpError) throw e
        const err = e instanceof Error ? e : new Error(String(e))
        emit({ level: "error", event: "tool_call", tool: name, wrapped: true, ok: false, code: "INTERNAL_ERROR", stack_trace: err.stack })
        throw new McpError(ErrorCode.InternalError, "galat internal")
      }
      emit({ level: out.isError ? "error" : "info", event: "tool_call", tool: name, wrapped: true, ok: out.isError !== true, durationMs: Date.now() - t0 })
      return out
    }
    return runVendored(name, args)
  }

  async function runVendored(name: string, args: Record<string, unknown>): Promise<CallToolResult> {
    const callId = newCallId()
    const t0 = Date.now()
    const fsLog = { writes: [] as string[] }
    let env
    try {
      env = await executeTool(name, args, toolDeps, callId, fsLog)
    } catch (e) {
      const msg = e instanceof McpToolError ? e.message : "galat internal"
      emit({ level: "error", event: "tool_call", tool: name, mcpCallId: callId, ok: false, code: "INTERNAL_ERROR", ...(e instanceof Error ? { stack_trace: e.stack } : {}) })
      throw new McpError(ErrorCode.InternalError, redactSecret(msg, secret))
    }
    emit({
      level: env.ok ? "info" : "error",
      event: "tool_call",
      tool: name,
      mcpCallId: callId,
      ok: env.ok,
      durationMs: Date.now() - t0,
      ...(env.error ? { code: env.error.code, correlationId: env.error.correlationId, httpStatus: env.error.httpStatus } : {}),
      ...(env.internalDetail !== undefined ? { internalDetail: env.internalDetail } : {}),
      ...(fsLog.writes.length > 0 ? { fileWrites: fsLog.writes } : {}),
    })
    const structured = JSON.parse(redactSecret(JSON.stringify(env.data), secret)) as Record<string, unknown>
    return { content: [{ type: "text", text: redactSecret(env.text, secret) }], structuredContent: structured, ...(env.ok || env.genuineFailure !== true ? {} : { isError: true }) }
  }

  return server
}
