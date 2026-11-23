/**
 * The host's tool list (row 31): studio spec §5 as amended by U19 / mission contract §8.1.
 *
 * - 18 tools KEPT by spec §5.2 (documents, query, write);
 * - the 5 `studio_report_*` tools, KEPT again by U19 (decisions.md:65; mission contract §8.1 `reports`);
 * - `studio_draft_check` stays dropped;
 * - `studio_registry`, `studio_render`, `studio_file_verify` also join `documents` (spec §5.1).
 * = 23 tools in 1.2.0 row 31.
 *
 * Seams (not implemented here):
 * - `templates` toolset: the 5 template tools of spec §5.3 -> row 68 registers them as HostToolExtension;
 * - `missions` toolset: the 9 `studio_mission_*` tools of mission contract §8.3 -> rows 119-121.
 * With both, the list is 23 + 5 + 9 = 37 (mission contract §8.1 "The total is 37 tools").
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { TOOLSETS, type Toolset } from "../../vendor/scripts/studio/mcp/config"

/** Exact names kept in row 31, in list order. */
export const HOST_KEPT_TOOLS = [
  "studio_registry",
  "studio_templates_list",
  "studio_template_get",
  "studio_document_create",
  "studio_chapter_import_markdown",
  "studio_chapter_submit",
  "studio_slot_fill",
  "studio_document_structure",
  "studio_document_status",
  "studio_document_get",
  "studio_render",
  "studio_file_verify",
  "studio_search",
  "studio_contracts_query",
  "studio_figure_preview",
  "studio_figure_revise",
  "studio_write",
  "studio_edit",
  "studio_report_template",
  "studio_report_check",
  "studio_report_submit",
  "studio_report_update",
  "studio_report_refresh",
] as const

/** Vendored tools that the host never lists or runs (spec §5.2 DROP; U19 keeps it dropped). */
export const HOST_DROPPED_TOOLS = ["studio_draft_check"] as const

/** Extra toolset membership on top of the vendored `toolsets` field (spec §5.1). */
export const HOST_EXTRA_TOOLSETS: Readonly<Record<string, readonly Toolset[]>> = {
  studio_registry: ["documents"],
  studio_render: ["documents"],
  studio_file_verify: ["documents"],
}

/** Session facts an extension tool gets (rows 68, 119-121). */
export interface HostToolSession {
  /** MCP session id (transport). */
  sessionId: string
  /** The session's agent (`X-Studio-Agent`), e.g. `claude` or `swarm`. */
  agentId: string
  /** The session's file root (spec §9.4); the only folder a tool may write under. */
  fileRoot: string
  /**
   * Row 188 (L47): the caller's own session ref (e.g. the Swarm `ses_...` id), when the client says it: per call in
   * `params._meta["studio/callerSession"]`, else at initialize in the `X-Studio-Caller-Session` header. Mission writes
   * link it when the agent omits `session`, so an agent never has to invent a session id. Unknown = undefined.
   */
  callerSession?: string
  /**
   * Row 197 (S194-01): `true` only when this call's `params._meta["studio/autonomous"]` is `true`. Swarm sets it from
   * its own autonomous mode setting (the person turns it on); the model controls `arguments` only, never `_meta`. Never
   * taken from the initialize header: it is judged per call, so a mode switched off holds from the next call.
   */
  autonomousMode?: true
  /**
   * 1.3.7 row 135 (contract CP, spec B1 3.1): the direct parent session id when this call comes from a Swarm child
   * (subagent) session, from this call's `params._meta["studio/callerParent"]` only. Read only from agent id `swarm` and
   * only when it has the caller-session shape; anything else is absent, never refused. Never taken from initialize: it
   * is judged per call. An honest-client signal (SEC F-0): it may only make the store refuse more, never grant.
   */
  callerParent?: string
  /**
   * 1.2.8 row 39 (MEM-e, N8-467): Swarm's own lookup of the mission index entry for a `done` close, from this call's
   * `params._meta["studio/memoryIndex"]` (N8-012). Read only from agent id `swarm` and only when well-formed; anything
   * else is ignored, never refused. A compliance check, not access control (SR8-22, R20-C05).
   */
  memoryIndex?: { missionId: string; present: boolean }
  /**
   * 1.3.7 row 107 (spec B2 2.3, DS host side; SEC R-01, F-0): Swarm's proof that the quote of a chat-linked decision
   * answer is the person's own words, from this call's `params._meta["studio/userQuote"]` only (OC row 109b,
   * `chatQuoteMeta`): the person's message id, its creation time (ms) and the sha256 of the normalised quote. Read only
   * from agent id `swarm` and only when well-formed; anything else is absent, never refused. Never taken from initialize
   * and never kept from an earlier call. It verifies words, it never attests: `writeOptions` does not carry it, and the
   * answer it proves is stored unattested (provenance chat).
   */
  userQuote?: { messageID: string; time: number; sha256: string }
  /**
   * 1.2.8 row 45b (SR8-05, AC-SEC05): `true` only when this MCP session's initialize carried the per-launch Mission
   * Control key (`x-swarm-mission-control-key`, N8-459) and it matched (timing-safe). Set once per session by the host
   * endpoint, never from a call's `_meta` or arguments. Person-only host tools (`studio_mission_place`) refuse a session
   * without it (SESSION_NOT_ATTESTED, N8-460); decision answers record it (N8-461).
   */
  attested?: true
  /**
   * 1.2.9 row 68b (S9-01, gate 68 F2): `true` when the MCP session was OPENED attested, set by the host from the
   * session (mcp-server.ts), never from a call's `_meta` or arguments. Unlike `attested`, it survives the per-request
   * strip of a keyless replay. For log lines only (`sessionLogRef`), never for access.
   */
  openedAttested?: true
}

/**
 * 1.2.9 row 68b (S9-01): the one way a host log line names its session. A session opened attested is `attested: true`
 * and never its id (a keyless replay included: `openedAttested` survives the per-request strip); any other session
 * keeps `sessionId` (debuggable, not a secret).
 */
export function sessionLogRef(s: Pick<HostToolSession, "sessionId" | "attested" | "openedAttested">): { sessionId: string } | { attested: true } {
  return s.openedAttested === true || s.attested === true ? { attested: true } : { sessionId: s.sessionId }
}

/** Row 188: `_meta` key of a tools/call that names the caller's session. */
export const CALLER_SESSION_META = "studio/callerSession"
const CALLER_SESSION_RE = /^[A-Za-z0-9_.:-]{1,128}$/

/**
 * 1.3.7 row 135 (contract CP): `_meta` key of a tools/call from a Swarm child session, valued with its direct parent
 * session id. Pinned equal to OC `src/mcp/catalog.ts` CALLER_PARENT_META (test rel137-caller-parent).
 */
export const CALLER_PARENT_META = "studio/callerParent"

/** Row 135: a well-formed `studio/callerParent` value, from Swarm only; undefined otherwise (ignored, never refused). */
function callerParentOf(agentId: string, raw: unknown): string | undefined {
  return agentId === "swarm" && typeof raw === "string" && CALLER_SESSION_RE.test(raw) ? raw : undefined
}

/** Row 135: the `MissionWriteOptions.callerParent` fragment of a call's session (spread by mission writeOptions). */
export function callerParentOption(s: Pick<HostToolSession, "agentId" | "callerParent">): { callerParent?: string } {
  return s.agentId === "swarm" && s.callerParent ? { callerParent: s.callerParent } : {}
}

/** Row 197 (S194-01): `_meta` key of a tools/call that says Swarm's autonomous mode is on for the calling session. */
export const AUTONOMOUS_META = "studio/autonomous"

/** 1.2.8 row 39 (N8-012): `_meta` key Swarm sets on a `done` close: `{ missionId, present }` from its project memory. */
export const MEMORY_INDEX_META = "studio/memoryIndex"
/** The mission id pattern (mission/schemas.ts MISSION_ID_PATTERN, pinned equal by test N8-348). */
const MEMORY_INDEX_MISSION_RE = /^\d{4}-\d{2}-\d{2}[_-][a-z0-9][a-z0-9_-]{0,80}$/

/** Row 39: a well-formed `studio/memoryIndex` value, from Swarm only; undefined otherwise (ignored, never refused). */
function memoryIndexOf(agentId: string, raw: unknown): HostToolSession["memoryIndex"] {
  if (agentId !== "swarm" || raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined
  const { missionId, present } = raw as Record<string, unknown>
  if (typeof missionId !== "string" || !MEMORY_INDEX_MISSION_RE.test(missionId) || typeof present !== "boolean") return undefined
  return { missionId, present }
}

/**
 * 1.3.7 row 107 (spec B2 2.3): `_meta` key of a chat-linked decision answer, valued `{messageID, time, sha256}`.
 * Equal to OC `src/mcp/catalog.ts` USER_QUOTE_META (row 109b pins both).
 */
export const USER_QUOTE_META = "studio/userQuote"
const USER_QUOTE_MESSAGE_RE = /^[A-Za-z0-9_]{1,128}$/
const SHA256_HEX_RE = /^[0-9a-f]{64}$/

/** Row 107: a well-formed `studio/userQuote` value; undefined otherwise (ignored, never refused). */
function userQuoteOf(agentId: string, raw: unknown): HostToolSession["userQuote"] {
  // SEC F-0 / R-01: only Swarm's own OC side checks the person's messages; another client's meta is never a proof.
  if (agentId !== "swarm") return undefined
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return undefined
  const { messageID, time, sha256 } = raw as Record<string, unknown>
  if (typeof messageID !== "string" || !USER_QUOTE_MESSAGE_RE.test(messageID)) return undefined
  if (typeof time !== "number" || !Number.isSafeInteger(time) || time <= 0) return undefined
  if (typeof sha256 !== "string" || !SHA256_HEX_RE.test(sha256)) return undefined
  return { messageID, time, sha256 }
}

/**
 * The session of one call: a well-formed `_meta` caller session wins over the one given at initialize. The autonomous
 * mark comes from this call's `_meta` only (exactly `true`); a base session never carries it into another call. The
 * memory index lookup (row 39) is per call too.
 */
export function sessionForCall(base: HostToolSession, meta: unknown): HostToolSession {
  const m = meta !== null && typeof meta === "object" ? (meta as Record<string, unknown>) : {}
  // Row 107: a userQuote is per call like the others; one on the base (initialize, or an earlier call) never carries over.
  const { autonomousMode: _drop, memoryIndex: _dropIndex, callerParent: _dropParent, userQuote: _dropQuote, ...rest } = base
  const raw = m[CALLER_SESSION_META]
  const memoryIndex = memoryIndexOf(base.agentId, m[MEMORY_INDEX_META])
  const callerParent = callerParentOf(base.agentId, m[CALLER_PARENT_META])
  const userQuote = userQuoteOf(base.agentId, m[USER_QUOTE_META])
  return {
    ...rest,
    ...(typeof raw === "string" && CALLER_SESSION_RE.test(raw) ? { callerSession: raw } : {}),
    ...(m[AUTONOMOUS_META] === true ? { autonomousMode: true as const } : {}),
    ...(memoryIndex ? { memoryIndex } : {}),
    ...(callerParent ? { callerParent } : {}),
    ...(userQuote ? { userQuote } : {}),
  }
}

/** A header value that may be used as a caller session (anything else is ignored, never refused). */
export function callerSessionOf(raw: unknown): string | undefined {
  return typeof raw === "string" && CALLER_SESSION_RE.test(raw) ? raw : undefined
}

/**
 * Registration seam for tools that are not vendored Studio tools: the template tools (row 68) and the mission
 * tools (rows 119-121). The host lists them with the kept tools when their toolset is active and routes
 * `tools/call` to `call`. Input validation is the extension's job (it gets the raw arguments).
 */
export interface HostToolExtension {
  name: string
  title: string
  description: string
  inputSchema: Record<string, unknown>
  annotations?: Record<string, unknown>
  toolsets: readonly Toolset[]
  /**
   * Row 119b: `true` = this entry does not add a tool; it wraps the KEPT vendored tool of the same name (the
   * five `studio_report_*` tools get their mission semantics this way, mission contract §8.2). The tool keeps its
   * slot in the list (the count does not change) and is listed with this entry's title, description and
   * inputSchema; `call` receives `next`, which runs the vendored tool with the arguments it is given.
   */
  wraps?: boolean
  call(args: Record<string, unknown>, session: HostToolSession, next?: HostToolNext): Promise<CallToolResult>
}

/**
 * Row 119b: the vendored tool behind a wrapping extension (runs it exactly as an unwrapped call would).
 * `basis` reads / restores the MCP session's remembered basis of a document (vendored McpSession), so a wrapper
 * that rolls back a job after the vendored call can put the session memory back to what the store still holds.
 */
export type HostToolNext = ((args: Record<string, unknown>) => Promise<CallToolResult>) & {
  basis: { get(documentId: string): HostRememberedBasis | null; restore(documentId: string, saved: HostRememberedBasis | null): void }
}

/** = vendored RememberedBasis (tool-kit.ts). */
export interface HostRememberedBasis {
  documentId: string
  revisionNo: number
  line: string
  from: string
  at: string
}

const NAME_RE = /^studio_[a-z0-9_]{1,60}$/

/** Refuse a bad or duplicate extension at start-up (never at call time). */
export function assertExtensions(exts: readonly HostToolExtension[]): void {
  const seen = new Set<string>([...HOST_KEPT_TOOLS, ...HOST_DROPPED_TOOLS])
  const wrapped = new Set<string>()
  for (const e of exts) {
    if (!NAME_RE.test(e.name)) throw new Error(`host tool extension name ${JSON.stringify(e.name)} must match ${NAME_RE.source}`)
    if (e.wraps === true) {
      // row 119b: a wrapper names a kept tool, once
      if (!(HOST_KEPT_TOOLS as readonly string[]).includes(e.name)) throw new Error(`host tool wrapper ${e.name} names no kept tool`)
      if (wrapped.has(e.name)) throw new Error(`host tool ${e.name} is wrapped twice`)
      wrapped.add(e.name)
      continue
    }
    if (seen.has(e.name)) throw new Error(`host tool extension ${e.name} duplicates a tool name`)
    if (e.toolsets.length === 0 || e.toolsets.some((t) => !(TOOLSETS as readonly string[]).includes(t))) throw new Error(`host tool extension ${e.name} has an unknown toolset`)
    seen.add(e.name)
  }
}
