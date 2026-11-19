/**
 * Row 119b: the 11 `studio_mission_*` tools (mission contract §8.3, decisions U19, U20, C57, C68, C71) as
 * HostToolExtensions over the row 119a mission store (`store.missions`).
 *
 * - Every write is one write-queue job (`store.transaction`); `dryRun` runs the same job and rolls it back.
 * - Caller identity is locked to the MCP session's agent (row 31 D2): the default actor is the session agent, and a
 *   `session.client` that differs from it is refused (AGENT_ID_LOCKED). `actor` is a declared claim (limit L2).
 * - C57 (b)-(d) have no tool of their own (C71 fixes the count at 11): checkpoints are a row patch field and
 *   messages / owner instructions ride on `studio_mission_update_row` (decision D2 of the row 119b report).
 */
import Ajv, { type ErrorObject, type ValidateFunction } from "ajv"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { createHash } from "node:crypto"
import path from "node:path"
import { BACKUP_DIR_NAME, prepareDownloadDir, REAL_NODE_FS, McpToolError, writeFileGuarded, type NodeFs } from "../../../vendor/scripts/studio/mcp/safety"
import { StoreError, type MissionStore, type StoreTx } from "../../store/index.ts"
import type { MissionDoc, MissionWriteOptions, NewDecisionRequest, NewMissionMessage, RowPatch, SessionLink } from "../../store/mission/types.ts"
import { mergeRowKnowledge, nativeProjectDir, ROW_RUNNING_DONE_RULE, storeProjectDir, type RowPatchJobResult } from "../../store/mission/mission-store.ts"
import { projectDirOutsideRoot } from "../../store/mission/deliverable-path.ts"
import type { HostToolExtension, HostToolSession } from "../tool-table.ts"
import { ACTOR_PATTERN, EXPORT_FILES, MISSION_TOOL_NAMES, MISSION_TOOL_SCHEMAS, type ExportFile, type GetInclude } from "./schemas.ts"
import { errorResult, MissionToolError, okResult, type MissionLog } from "./tool-result.ts"
import { checkLabelsRequest, labelsCheckText, withLabelsCheck } from "./labels-check.ts"
import { checkDocRevIssueRequest, docRevIssueText, withDocRevIssue } from "./doc-rev-issue.ts"
import { checkMissionSchema, describeAjvError, groupNameOk } from "../../store/mission/validate.ts"
import { MISSION_GUIDE_URI } from "./mission-guide.ts"
import { patchCorrection } from "./next-call.ts"
import { fillMissionDefaults, phaseCollapse, withDefaultsNamed, withPhaseCollapseNamed, type MissionTypeLookup } from "./row-defaults.ts"
import { readActivityAt, readDeliverables, readMessagesTail, type OutputVerificationSource } from "./deliverables.ts"
import { EXPORT_PATHS, LEGACY_EXPORT_PATHS, type ExportFileKey } from "./export/render.ts"
import { knowledgeLines, rowKnowledgeMatcher } from "./knowledge-on-row.ts"

/** The part of SqliteStudioStore the mission tools use (row 126/155: + the G4 source, row 149's listOutputVerifications, see deliverables.ts). */
export interface MissionHostStore extends OutputVerificationSource {
  readonly missions: MissionStore
  transaction<T>(fn: (tx: StoreTx) => Promise<T>, opts?: { timeoutMs?: number; correlationId?: string }): Promise<T>
}

/**
 * Row 120 seam: renders the §9 files of one mission. Paths are relative to `docs/<mission>/`
 * (e.g. `identification/02_structured_rows.md`). Without it `studio_mission_export` refuses EXPORT_NOT_AVAILABLE.
 */
export type MissionExporter = (input: { mission: string; files: readonly ExportFile[]; store: MissionHostStore }) => Promise<Array<{ path: string; markdown: string }>>

export interface MissionToolOptions {
  log: MissionLog
  exporter?: MissionExporter
  nfs?: NodeFs
  now?: () => number
  /**
   * 1.3.3 row 101 (KL-2): the GSP technical knowledge library root, as start.ts resolved it once from STUDIO_LIBRARY_ROOT
   * (row 151, S8: no environment read here, no explicit index path: the matcher loads the file studio_library_read
   * loads); absent or null = no matching.
   */
  libraryRoot?: string | null
}

const ajv = new Ajv({ allErrors: true, strict: true, useDefaults: true })
const validators = new Map<string, ValidateFunction>(Object.entries(MISSION_TOOL_SCHEMAS).map(([n, s]) => [n, ajv.compile(s)]))
const ACTOR_RE = new RegExp(ACTOR_PATTERN)

/** Rolls a dryRun job back (a StoreError, so the store logs it as a warning, not an error). */
class DryRunRollback extends StoreError {
  readonly result: unknown
  constructor(result: unknown) {
    super("CONSTRAINT", "dryRun: job rolled back on request (nothing stored)")
    this.result = result
  }
}

function argIssues(errors: ErrorObject[] | null | undefined): Array<{ pointer: string; keyword: string; message: string }> {
  return (errors ?? []).slice(0, 50).map((e) => ({ pointer: e.instancePath || "/", keyword: e.keyword, message: describeAjvError(e) }))
}

/** Row 169: the object argument of each tool that an agent may send as a JSON string (row 146 run, call 21). */
const OBJECT_ARGS: Record<string, string> = {
  studio_mission_create: "mission",
  studio_mission_record_decision: "decision",
  studio_mission_record_finding: "finding",
  studio_mission_request_decision: "request",
}

/** A JSON-object string in an object argument is parsed; any other string is refused saying it must be an object. */
export function parseObjectArg(tool: string, args: Record<string, unknown>): void {
  const key = OBJECT_ARGS[tool]
  const raw = key ? args[key] : undefined
  if (typeof raw !== "string") return
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    parsed = undefined
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new MissionToolError("SCHEMA_INVALID", `${key} must be a JSON object, not a string`, { def: `${tool} input`, issues: [{ pointer: `/${key}`, keyword: "type", message: "must be a JSON object (send the object itself)" }] })
  }
  args[key] = parsed
}

/**
 * Row 80 (1.2.6, MC-02): record_decision takes `autonomous` inside `decision` or at the top level; both store
 * decision.autonomous. Different values are refused SCHEMA_INVALID at /decision/autonomous. The record is checked
 * against $defs/Decision here so its issues name the argument pointer (/decision/...), not the record-relative path.
 * The autonomous-mode gate stays in the store (AUTONOMOUS_MODE_OFF, P-04).
 */
export function decisionWithAutonomous(args: Record<string, unknown>): Record<string, unknown> {
  const tool = "studio_mission_record_decision"
  const d = { ...(args.decision as Record<string, unknown>) }
  if (args.autonomous !== undefined && d.autonomous !== undefined && d.autonomous !== args.autonomous)
    throw new MissionToolError("SCHEMA_INVALID", "autonomous is given twice with different values", { def: `${tool} input`, issues: [{ pointer: "/decision/autonomous", keyword: "const", message: `must equal the top-level autonomous (${String(args.autonomous)}); send it once` }] })
  if (args.autonomous !== undefined) d.autonomous = args.autonomous
  const issues = checkMissionSchema("Decision", d)
  if (issues.length > 0) throw new MissionToolError("SCHEMA_INVALID", "decision does not match studio.mission/v1#/$defs/Decision", { def: "Decision", issues: issues.map((i) => ({ pointer: `/decision${i.path === "/" ? "" : i.path}`, keyword: i.keyword, message: i.message })) })
  return d
}

export function validateArgs(tool: string, args: Record<string, unknown>): void {
  const v = validators.get(tool)
  if (v && !v(args)) throw new MissionToolError("SCHEMA_INVALID", "arguments do not match the tool input schema", { def: `${tool} input`, issues: argIssues(v.errors) })
}

/**
 * Row 181 (L32): a mission sent without project.dir gets the calling session's directory (the session's file root,
 * the caller's working directory), so Mission Control, which lists by the session directory, shows it. Only an absent
 * project or a project object without `dir` is filled; any other value is left for the schema check.
 */
export function defaultProjectDir(mission: unknown, fileRoot: string): void {
  if (mission === null || typeof mission !== "object" || Array.isArray(mission) || !fileRoot) return
  const m = mission as Record<string, unknown>
  if (m.project === undefined) m.project = { dir: fileRoot }
  else if (m.project !== null && typeof m.project === "object" && !Array.isArray(m.project) && (m.project as Record<string, unknown>).dir === undefined) {
    m.project = { dir: fileRoot, ...(m.project as Record<string, unknown>) }
  }
  // 1.3.1 Windows (F1): a drive path is stored as /C:/... (mission-store.ts storeProjectDir).
  const project = m.project as Record<string, unknown> | null
  if (project && typeof project === "object" && typeof project.dir === "string") project.dir = storeProjectDir(project.dir)
}

/**
 * 1.3.3 row 147 (security review M1, supersedes the open point of C17c): a mission's project folder is the calling
 * session's folder or a folder inside it (real paths, deliverable-path.ts). Any other `project.dir` is refused
 * PATH_OUTSIDE_ROOT at create, with the folder named, so the deliverable copy never writes into a folder the agent
 * picked outside the session. Moving a mission elsewhere stays with studio_mission_place (the person's answered
 * decision, a group folder one level below the current project folder). A non-string dir is left for the schema check.
 */
function assertProjectDirInSession(mission: unknown, fileRoot: string): void {
  const dir = (mission as { project?: { dir?: unknown } } | null)?.project?.dir
  if (typeof dir !== "string") return
  const outside = projectDirOutsideRoot(nativeProjectDir(dir), fileRoot)
  if (outside !== null) throw new MissionToolError("PATH_OUTSIDE_ROOT", `project.dir is refused: ${outside}. Send no project.dir (the session folder is used) or a folder inside the session folder`, { projectDir: dir, sessionFolder: fileRoot })
}

/** Declared actor (L2): the argument, else the session's agent. */
export function actorOf(args: Record<string, unknown>, s: HostToolSession): string | undefined {
  if (typeof args.actor === "string") return args.actor
  return ACTOR_RE.test(s.agentId) ? s.agentId : undefined
}

/** Row 188: the session refs the store accepts (studio.mission/v1 $defs/SessionLink). */
const SWARM_REF_RE = /^ses_[0-9a-f]{12}[0-9A-Za-z]{14}$/
const ANY_REF_RE = /^[A-Za-z0-9_.:-]{1,128}$/
const LINK_CLIENTS = new Set<string>(["swarm", "claude"])

export function validSessionRef(client: string, ref: unknown): ref is string {
  return typeof ref === "string" && ANY_REF_RE.test(ref) && (client !== "swarm" || SWARM_REF_RE.test(ref))
}

/** Row 188: the calling session's own ref, when the client said it and the store would accept it. */
export function callerRef(s: HostToolSession): string | undefined {
  return LINK_CLIENTS.has(s.agentId) && validSessionRef(s.agentId, s.callerSession) ? s.callerSession : undefined
}

/** Row 188: notes about a session link the host filled, replaced or skipped, per call (keyed by the argument object). */
const sessionNotes = new WeakMap<object, string[]>()
function note(args: object, text: string): void {
  sessionNotes.set(args, [...(sessionNotes.get(args) ?? []), text])
}
export function sessionNotesOf(args: object): string[] {
  return sessionNotes.get(args) ?? []
}

/**
 * Session link with the client locked to the MCP session's agent (row 31 D2).
 * Row 188 (L47): the agent never has to invent a session id. Omitted -> the calling session (when the client said it,
 * see HostToolSession.callerSession), else no link. A ref the store would refuse is never a refusal: it is replaced by
 * the calling session, or the link is skipped, and the call says so (sessionNotesOf).
 */
export function sessionOf(args: Record<string, unknown>, s: HostToolSession): SessionLink | undefined {
  const raw = args.session as { client?: string; ref?: unknown; role?: SessionLink["role"] } | undefined
  const known = callerRef(s)
  if (!raw || typeof raw !== "object") return known ? { client: s.agentId as SessionLink["client"], ref: known } : undefined
  const client = raw.client ?? s.agentId
  if (client !== s.agentId) throw new MissionToolError("AGENT_ID_LOCKED", `session.client is locked to this MCP session's agent "${s.agentId}"`, { client: raw.client, agent: s.agentId })
  const role = raw.role ? { role: raw.role } : {}
  if (validSessionRef(client, raw.ref)) {
    // 1.2.8 row 31 (H-N12): a well-formed ref is linked only when it is the calling session. Another ref is replaced by
    // the calling session (N8-203 SESSION_REF_IGNORED, both refs named); with no calling session known it is refused
    // (N8-202 SESSION_UNKNOWN): the host cannot tell an invented id from a real one.
    if (known === raw.ref) return { client: client as SessionLink["client"], ref: raw.ref, ...role }
    if (known) {
      note(args, `SESSION_REF_IGNORED: session.ref ${raw.ref} is not the calling session; linked the calling session ${known} instead (omit session; Swarm links the calling session itself)`)
      return { client: client as SessionLink["client"], ref: known, ...role }
    }
    throw new MissionToolError("SESSION_UNKNOWN", `session.ref ${raw.ref} cannot be linked: the calling session is unknown, so the host cannot tell it from an invented id`, { given: raw.ref, client })
  }
  if (known) {
    note(args, `session.ref is not a ${client} session id; linked the calling session ${known} instead (omit session; Swarm fills it)`)
    return { client: client as SessionLink["client"], ref: known, ...role }
  }
  note(args, `session.ref is not a ${client} session id and the calling session is unknown; no session was linked (omit session; Swarm fills it)`)
  return undefined
}

/**
 * Row 188: session links inside a create's MissionDoc (`mission.sessions`) get the same rule: an entry of this agent
 * with a ref the store would refuse becomes the calling session (or is dropped); an invalid entry of another client
 * is dropped. Each change is noted. Entries that are not objects are left for the schema check.
 * 1.2.9 row 52 (AC-C03, N9-010; C13 OP-15-2): a WELL-FORMED link-client ref is linked only when it is this agent's
 * calling session (H-N12 per entry). Another ref of this agent is replaced by the calling session; with no calling
 * session known, or for another link client, the entry is dropped (not refused). One SESSION_REF_IGNORED note per
 * entry (refs and client ids only). Links are deduplicated by (client, ref) after replacement.
 */
export function normalizeDocSessions(args: Record<string, unknown>, s: HostToolSession): void {
  const m = args.mission as Record<string, unknown> | undefined
  if (!m || typeof m !== "object" || !Array.isArray(m.sessions)) return
  const known = callerRef(s)
  const out: unknown[] = []
  const linked = new Set<string>()
  const push = (link: Record<string, unknown>, client: string) => {
    const key = `${client}\u0000${String(link.ref)}`
    if (linked.has(key)) return
    linked.add(key)
    out.push(link)
  }
  for (const e of m.sessions as unknown[]) {
    if (!e || typeof e !== "object" || Array.isArray(e)) {
      out.push(e)
      continue
    }
    const link = e as Record<string, unknown>
    const client = typeof link.client === "string" ? link.client : s.agentId
    if (!LINK_CLIENTS.has(client)) {
      out.push(e)
      continue
    }
    if (validSessionRef(client, link.ref)) {
      if (client !== s.agentId) note(args, `SESSION_REF_IGNORED: mission.sessions entry of client ${client} was dropped (only the calling session is linked)`)
      else if (!known) note(args, `SESSION_REF_IGNORED: mission.sessions ref ${link.ref} cannot be checked (the calling session is unknown); that entry was dropped`)
      else if (link.ref === known) push(link, client)
      else {
        note(args, `SESSION_REF_IGNORED: mission.sessions ref ${link.ref} is not the calling session; linked the calling session ${known} instead`)
        push({ ...link, client, ref: known }, client)
      }
      continue
    }
    if (client === s.agentId && known) {
      note(args, `mission.sessions: ref is not a ${client} session id; the calling session ${known} is linked instead`)
      push({ ...link, client, ref: known }, client)
    } else note(args, `mission.sessions: ref is not a ${client} session id; that entry was dropped (omit sessions; Swarm links the calling session)`)
  }
  m.sessions = out
}

/**
 * Row 197 (S194-01): a self-approval (`autonomous: true`) is allowed only when Swarm itself says its autonomous mode
 * setting is on for the calling session (`_meta["studio/autonomous"]`, see sessionForCall). Never for another client:
 * the mode is Swarm's. Text the model read (a repo file, a page, a prompt) cannot turn it on.
 */
export function autonomousModeOf(s: HostToolSession): boolean {
  return s.agentId === "swarm" && s.autonomousMode === true
}

export function writeOptions(args: Record<string, unknown>, s: HostToolSession): MissionWriteOptions {
  const actor = actorOf(args, s)
  const session = sessionOf(args, s)
  // 1.2.9 row 50 (S9-06): the request's attestation (per request, S9-01) goes to the store's decision sink.
  return { ...(actor ? { actor } : {}), ...(session ? { session } : {}), autonomousMode: autonomousModeOf(s), ...(s.memoryIndex ? { memoryIndex: s.memoryIndex } : {}), attested: s.attested === true }
}

/** 1.2.8 row 39 (N8-014): text of the warning on a done close Swarm's memory did not check. */
const MEMORY_INDEX_UNCHECKED_TEXT = "no Swarm memory check on this call; if the mission has a final report, add its index entry"

/** 1.2.8 row 45 (01d §2.1 rules 1-4): `dir` is a real folder directly in its parent (no link) holding a valid `.swarm/group.json`. */
function groupMarkerOk(dir: string, nfs: NodeFs): boolean {
  const file = path.join(dir, ".swarm", "group.json")
  try {
    if (nfs.lstat && [dir, path.dirname(file), file].some((p) => nfs.lstat!(p).isSymbolicLink)) return false
    if (!nfs.exists(file) || !nfs.stat(file).isFile || path.dirname(nfs.realpath(dir)) !== nfs.realpath(path.dirname(dir))) return false
    const m = JSON.parse(nfs.readFile(file).toString("utf8")) as Record<string, unknown> | null
    return m?.version === 1 && m.name === path.basename(dir) && ["product", "institution", "theme"].includes(m.kind as string) && typeof m.created === "number"
  } catch {
    return false
  }
}

/** 1.2.8 row 45 (01d §4): a placement's join names a marked group of the mission's folder; new names a folder that does not exist. */
function placementGroupIssues(request: NewDecisionRequest, projectDir: string, nfs: NodeFs): Array<{ pointer: string; keyword: string; message: string }> {
  if (request?.topic !== "project-placement" || !Array.isArray(request.options)) return []
  return request.options.flatMap((o, i) => {
    if (typeof o?.group !== "string" || !groupNameOk(o.group)) return []
    const dir = path.join(nativeProjectDir(projectDir), o.group)
    if (o.id === "join" && !groupMarkerOk(dir, nfs)) return [{ pointer: `/request/options/${i}/group`, keyword: "c57", message: "join must name a marked group (<group>/.swarm/group.json) of the mission's folder" }]
    if (o.id === "new" && nfs.exists(dir)) return [{ pointer: `/request/options/${i}/group`, keyword: "c57", message: "new must name a folder that does not exist yet" }]
    return []
  })
}

function str(a: Record<string, unknown>, k: string): string | undefined {
  return typeof a[k] === "string" ? (a[k] as string) : undefined
}

function pick<T extends Record<string, unknown>>(o: T, keys: readonly string[]): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([k]) => keys.includes(k))) as Partial<T>
}

export function missionTools(store: MissionHostStore, opts: MissionToolOptions): HostToolExtension[] {
  const M = store.missions
  const nfs = opts.nfs ?? REAL_NODE_FS
  const now = opts.now ?? Date.now
  // 1.3.3 row 101 (KL-2 item 1): a row's title is matched again each time it goes running (update_row or a work report).
  M.setKnowledgeMatcher((text) => rowKnowledgeMatcher(opts)(text))
  /** 1.3.3 row 101: an unreadable library is logged (warn) once per call that needed it; the call itself goes through. */
  const libraryUnavailable = (name: string, mission: string, reason: string | undefined) => {
    if (reason !== undefined) opts.log("warn", `datum-studio-host.mission.${name}`, "knowledge library unavailable", { mission, reason })
    return reason
  }

  async function write<T>(dry: boolean, fn: (tx: StoreTx) => T): Promise<T> {
    try {
      return await store.transaction(async (tx) => {
        const r = fn(tx)
        if (dry) throw new DryRunRollback(r)
        return r
      })
    } catch (e) {
      if (e instanceof DryRunRollback) return e.result as T
      throw e
    }
  }

  /** Row 126: a read-only job on the write queue (committed data; nothing written). */
  function read<T>(fn: (q: StoreTx) => T): Promise<T> {
    return store.transaction(async (tx) => fn(tx))
  }

  function requireMission(id: string): { mission: MissionDoc } {
    const got = M.get(id)
    if (!got) throw new MissionToolError("MISSION_NOT_FOUND", "unknown mission id", { mission: id })
    return got
  }

  type Run = (a: Record<string, unknown>, s: HostToolSession) => Promise<{ text: string; data: Record<string, unknown> }>
  const tool = (name: (typeof MISSION_TOOL_NAMES)[number], title: string, description: string, readOnly: boolean, run: Run): HostToolExtension => ({
    name,
    title,
    description,
    inputSchema: MISSION_TOOL_SCHEMAS[name] as Record<string, unknown>,
    annotations: { readOnlyHint: readOnly, destructiveHint: false, idempotentHint: readOnly, openWorldHint: false },
    toolsets: ["missions"],
    async call(args, session): Promise<CallToolResult> {
      const a = structuredClone(args ?? {}) as Record<string, unknown>
      try {
        parseObjectArg(name, a)
        if (name === "studio_mission_create") normalizeDocSessions(a, session)
        // Row 188: a session ref the store would refuse is handled by sessionOf (replaced or skipped), not refused here.
        const sess = a.session as Record<string, unknown> | undefined
        if (name !== "studio_mission_list" && sess && typeof sess === "object" && !validSessionRef(typeof sess.client === "string" ? sess.client : session.agentId, sess.ref)) {
          sessionOf(a, session) // notes the replacement or the skip
          const known = callerRef(session)
          if (known) a.session = { ...sess, ref: known }
          else delete a.session
        }
        // 1.3.3 row 16 (MC-4): absent mission and row fields get their defaults before validation; the reply names them.
        const types: MissionTypeLookup = { type: (id, version) => M.getType(id, version), typeOfMission: (id) => ((m) => (m ? M.getType(m.type, m.typeVersion) : null))(M.get(id)?.mission) }
        const defaulted = fillMissionDefaults(name, a, types)
        // 1.3.5 row 19 (T-02): judged on the filled args, before run; shown only when the create succeeds (dryRun too).
        const collapsed = name === "studio_mission_create" ? phaseCollapse(a, defaulted, types) : undefined
        validateArgs(name, a)
        const out = withPhaseCollapseNamed(withDefaultsNamed(await run(a, session), defaulted), collapsed, a)
        if (!readOnly) opts.log("info", `datum-studio-host.mission.${name}`, "mission write", { mission: typeof a.mission === "string" ? a.mission : (a.mission as { id?: unknown } | undefined)?.id, agent: session.agentId, dryRun: a.dryRun === true })
        const notes = sessionNotesOf(a)
        return notes.length > 0 ? okResult(name, `${out.text}\n${notes.join("\n")}`, { ...out.data, sessionNotes: notes }) : okResult(name, out.text, out.data)
      } catch (e) {
        // 1.3.3 row 17 (MC-4): the arguments as sent go to the refusal shaping (error.corrected / error.fields); never logged.
        if (e instanceof McpToolError) return errorResult(name, new MissionToolError(e.code, e.message, (e as { details?: Record<string, unknown> }).details ?? {}), opts.log, {}, args ?? {})
        return errorResult(name, e, opts.log, { mission: typeof a.mission === "string" ? a.mission : undefined, agent: session.agentId }, args ?? {})
      }
    },
  })

  const dry = (a: Record<string, unknown>) => a.dryRun === true
  const dryNote = (a: Record<string, unknown>) => (dry(a) ? " (dryRun: checked and rolled back, nothing stored)" : "")

  /**
   * 1.2.9 row 50 (AC-C01, N9-001; C2(6), C7(b)(c), C13, S9-05): nothing is recorded as the person from a request that
   * is not attested (Mission Control key on this request, S9-01). Refused before any write, dry runs too. The detail and
   * the warn line are path-free and carry no session id and no decision or message text.
   */
  function refuseUnattested(name: string, s: HostToolSession, mission: string, request?: string, message?: string): void {
    if (s.attested === true) return
    opts.log("warn", `datum-studio-host.mission.${name}`, "SESSION_NOT_ATTESTED", { mission, agent: s.agentId })
    // 1.2.10 row 73 (B10-11, N10-006, N10-007): `message` is the owner-message wording; every other caller keeps the 1.2.9 text.
    throw new MissionToolError("SESSION_NOT_ATTESTED", message ?? "only the person answers as the person, from Mission Control in the Swarm app (this request is not attested)", { mission, ...(request !== undefined ? { request } : {}), agent: s.agentId })
  }

  return [
    tool(
      "studio_mission_create",
      "Create a mission",
      `Create a draft mission (studio.mission/v1 MissionDoc, status draft, no host fields): type, rows (pending or dropped), decisions, findings, sessions. Checks schema, type, phases, kinds, dependencies, B cycles and decision references. Returns id, status, rows, waves. Shape, enums and an example: resource ${MISSION_GUIDE_URI}; row model.tier: thinker | worker | worker-fast | inherit.`,
      false,
      async (a, s) => {
        defaultProjectDir(a.mission, s.fileRoot)
        try {
          assertProjectDirInSession(a.mission, s.fileRoot)
        } catch (e) {
          // Row 147 (M1): logged (the folder, never the mission content) so a refused folder is traceable.
          opts.log("warn", "datum-studio-host.mission.studio_mission_create", "PATH_OUTSIDE_ROOT: project.dir outside the session folder", { projectDir: (e as MissionToolError).details?.projectDir, sessionFolder: s.fileRoot, agent: s.agentId })
          throw e
        }
        const input = a.mission as Parameters<MissionStore["create"]>[1]
        if ((input.decisions ?? []).some((d) => d?.by === "user")) refuseUnattested("studio_mission_create", s, input.id)
        // 1.3.3 row 101 (KL-2 item 1): each row's own title is matched and stored as `knowledge` in the same job; the
        // mission title is listed only (knowledge-on-row.ts). An unreadable library stores nothing and is said once.
        const match = rowKnowledgeMatcher(opts)
        const unavailable = libraryUnavailable("studio_mission_create", input.id, match("").reason)
        const missionHits = unavailable === undefined ? match(input.title ?? "").domains : []
        const r = await write(dry(a), (tx) => {
          const out = M.create(tx, input, writeOptions(a, s))
          const rows = unavailable !== undefined ? [] : (input.rows ?? []).filter((row) => row.status !== "dropped").flatMap((row) => {
            const hits = match(row.title).domains
            const knowledge = mergeRowKnowledge(undefined, hits)
            if (!knowledge) return []
            M.setRowKnowledge(tx, out.id, row.id, knowledge)
            return [{ row: row.id, domains: hits.slice(0, knowledge.domains.length) }]
          })
          return { ...out, knowledge: { rows, mission: missionHits, ...(unavailable !== undefined ? { unavailable } : {}) } }
        })
        const lines = knowledgeLines(r.knowledge, r.id)
        return { text: `mission ${r.id} created as ${r.status}: ${r.rows} rows, ${r.waves.length} waves${dryNote(a)}${lines.length > 0 ? `\n${lines.join("\n")}` : ""}`, data: { ...r, issues: [], dryRun: dry(a) } }
      },
    ),
    tool(
      "studio_mission_get",
      "Read a mission",
      "Read one mission: the MissionDoc plus derived {phases (U20), waves, ready, counts, progress, checkpoints, drift (rows added or dropped after approval, each with its decision id)}. include: rows, decisions, findings, locks, reports, events, snapshots, requests, checkpoints, messages, deliverables (the mission's Studio documents with current outputs: finalFileName, sha256, verified). messagesTail: N = the newest N messages.",
      true,
      async (a) => {
        const id = a.mission as string
        const got = M.get(id)
        if (!got) throw new MissionToolError("MISSION_NOT_FOUND", "unknown mission id", { mission: id })
        const include = (Array.isArray(a.include) ? a.include : null) as GetInclude[] | null
        const has = (k: GetInclude) => include === null || include.includes(k)
        const doc = got.mission as unknown as Record<string, unknown>
        const header = Object.fromEntries(Object.entries(doc).filter(([k]) => !["rows", "decisions", "findings", "locks"].includes(k)))
        const rows = (got.mission.rows ?? []).map((r) => (has("reports") ? r : (({ reports: _r, ...rest }) => rest)(r)))
        const mission = {
          ...header,
          ...(has("rows") ? { rows } : {}),
          ...(has("decisions") && got.mission.decisions ? { decisions: got.mission.decisions } : {}),
          ...(has("findings") && got.mission.findings ? { findings: got.mission.findings } : {}),
          ...(has("locks") && got.mission.locks ? { locks: got.mission.locks } : {}),
        }
        const extra: Record<string, unknown> = {}
        if (include?.includes("events")) extra.events = M.listEvents(id)
        if (include?.includes("snapshots")) extra.snapshots = M.listSnapshots(id)
        if (include?.includes("requests")) extra.requests = M.listDecisionRequests(id)
        if (include?.includes("checkpoints")) extra.checkpoints = M.listCheckpoints(id)
        if (include?.includes("messages")) extra.messages = M.listMessages(id)
        // Row 126 (spec mission control §8 G1, G3).
        const tail = typeof a.messagesTail === "number" ? a.messagesTail : undefined
        // 1.2.8 row 31 (H-MC08): the deliverables are read for every get, so the text prints their full sha256; the
        // data key stays opt-in (include: deliverables), as before.
        const rowIds = new Set((got.mission.rows ?? []).map((r) => r.id))
        let deliverables: ReturnType<typeof readDeliverables> = []
        await read(async (q) => {
          if (tail !== undefined) extra.messages = readMessagesTail(q, M, id, tail)
          deliverables = readDeliverables(q, id, rowIds, M) // row 136b: sync, the store's one rule; row 147: mayClose = M.closeRefusal
        })
        if (include?.includes("deliverables")) extra.deliverables = deliverables
        const detail = a.detail === true
        const d = got.derived
        const text = [
          `mission ${id} (${got.mission.type} v${got.mission.typeVersion}): ${got.mission.status}${got.mission.supersededBy ? `, superseded by ${got.mission.supersededBy}` : ""}`,
          `  progress ${d.progress.done}/${d.progress.total} rows done; ready: ${d.ready.join(", ") || "-"}`,
          ...d.phases.map((p) => `  ${p.order}. ${p.id}: ${p.rows.join(", ") || "-"}`),
          // 1.2.6 row 87 (MC-09): one drift line, only when rows were added or dropped after approval.
          // 1.2.10 row 49 (P3, N10-054): also when a row's approved fields changed; names only, never values.
          ...(d.drift.count > 0 || d.drift.dropped.length > 0 || d.drift.changed.length > 0
            ? [
                `  drift: ${d.drift.count} row${d.drift.count === 1 ? "" : "s"} added after approval (${d.drift.rows.map((r) => `${r.row} by ${r.decision ?? "-"}`).join(", ") || "-"})` +
                  (d.drift.dropped.length > 0 ? `; dropped: ${d.drift.dropped.map((r) => `${r.row} by ${r.decision ?? "-"}`).join(", ")}` : "") +
                  (d.drift.changed.length > 0 ? `; changed: ${d.drift.changed.map((c) => `${c.row} by ${c.decision ?? "-"} (${c.fields.join(", ")})`).join(", ")}` : ""),
              ]
            : []),
          // 1.2.8 row 31 (H-N14, N8-204): detail: true lists every row with its reports.
          ...(detail
            ? (got.mission.rows ?? []).flatMap((r) => [
                `  row ${r.id} [${r.phase}/${r.kind}] ${r.status}: ${r.title}`,
                ...(r.reports ?? []).map((p) => `    report ${p.kind} ${p.documentId} rev ${p.revisionNo}${p.status ? ` ${p.status}` : ""}`),
              ])
            : []),
          // 1.2.8 row 31 (H-MC08): one line per deliverable output, full sha256, no truncation.
          ...deliverables.flatMap((dl) => dl.outputs.map((o) => `  deliverable ${o.finalFileName ?? o.fileName ?? o.fileId} sha256 ${o.sha256}${o.verified ? "" : " (unverified)"}`)),
        ].join("\n")
        return { text, data: { mission, derived: d, ...extra } }
      },
    ),
    tool(
      "studio_mission_list",
      "List missions",
      "Session overview: missions filtered by session (several missions per session), status, type, projectDir (that directory or a folder inside it; with sessions[]: plus the missions linked to any of those sessions of this agent) or text q (mission_fts); newest first with a keyset cursor (take <= 200, default 50). Each item has activityAt: the newest change of the mission, its documents, outputs or output verification.",
      true,
      async (a, s) => {
        // A read: the session is only a filter (another client's overview may be read; client defaults to this agent).
        const sess = a.session as { client?: string; ref: string } | undefined
        const r = M.list({
          ...(sess ? { session: { client: (sess.client ?? s.agentId) as SessionLink["client"], ref: sess.ref } } : {}),
          ...(Array.isArray(a.status) ? { status: a.status as never } : {}),
          ...(str(a, "type") ? { type: str(a, "type") } : {}),
          ...(str(a, "projectDir") ? { projectDir: str(a, "projectDir") } : {}),
          // Row 183 (L36): sessions are refs of this agent's client; their missions are added to the projectDir list.
          ...(Array.isArray(a.sessions) && a.sessions.length > 0 ? { linkedSessions: { client: s.agentId as SessionLink["client"], refs: a.sessions as string[] } } : {}),
          ...(str(a, "q") ? { q: str(a, "q") } : {}),
          take: typeof a.take === "number" ? a.take : 50,
          ...(str(a, "cursor") ? { cursor: str(a, "cursor") } : {}),
        })
        // Row 126 (spec mission control §8 G2): activityAt per item.
        const activity = await read((q) => readActivityAt(q, store, r.items.map((m) => m.id)))
        const items = r.items.map((m) => ({ ...m, activityAt: activity.get(m.id) ?? m.updatedAt }))
        const text = [`${items.length} missions${r.nextCursor ? " (more: nextCursor)" : ""}`, ...items.map((m) => `  ${m.id} [${m.type}] ${m.status} ${m.progress.done}/${m.progress.total}`)].join("\n")
        return { text, data: { items, nextCursor: r.nextCursor } }
      },
    ),
    tool(
      "studio_mission_approve",
      "Approve a mission",
      "draft -> approved with a decision recorded by: user (§2.3), or, only while Swarm's autonomous mode setting is on (the person turns it on), by: controller with autonomous: true (shown as self-approved (autonomous); refused AUTONOMOUS_MODE_OFF otherwise); other controller decisions are refused (APPROVAL_NEEDS_USER_DECISION), as is a mission without rows (MISSION_EMPTY). Writes a status snapshot.",
      false,
      async (a, s) => {
        const r = await write(dry(a), (tx) => {
          const out = M.approve(tx, a.mission as string, a.decision as string, writeOptions(a, s))
          return { ...out, approval: M.get(a.mission as string, tx)?.derived.approval }
        })
        const how = r.approval?.autonomous ? " (self-approved (autonomous), decision by controller)" : ""
        return { text: `mission ${r.id} approved under ${String(a.decision)} at ${r.approvedAt}${how}${dryNote(a)}`, data: { ...r, dryRun: dry(a) } }
      },
    ),
    tool(
      "studio_mission_set_status",
      "Change mission status",
      "Mission status (§2.2): running, paused, done (all rows done or dropped) or cancelled (needs decision). done and cancelled are terminal; closing releases locks and withdraws open requests. done returns the decision register decisions {count, ids}; closing is not refused for a missing export. A Swarm close is refused MEMORY_INDEX_MISSING until the project memory holds the mission's index entry; other callers get warning MEMORY_INDEX_UNCHECKED.",
      false,
      async (a, s) => {
        const r = await write(dry(a), (tx) => {
          const out = M.setStatus(
            tx,
            a.mission as string,
            a.to as never,
            { ...(str(a, "decision") ? { decision: str(a, "decision") } : {}), ...(str(a, "supersededBy") ? { supersededBy: str(a, "supersededBy") } : {}), ...(str(a, "note") ? { note: str(a, "note") } : {}) },
            writeOptions(a, s),
          )
          // 1.2.6 row 89 (W-16 option A, N-068): done returns the store's decision register; no new refusal path.
          if (out.to !== "done") return out
          const ids = (M.get(a.mission as string, tx)?.mission.decisions ?? []).map((d) => d.id)
          return { ...out, decisions: { count: ids.length, ids } }
        })
        const reg = "decisions" in r && r.decisions ? `; decisions ${r.decisions.count}: ${r.decisions.ids.join(", ") || "-"}` : ""
        if (r.unchanged) {
          // 1.2.6 FX-7 (M3 N2): a no-op move writes nothing, so a note / decision / supersededBy given with it is not
          // recorded; say so instead of dropping it silently.
          const dropped = (["note", "decision", "supersededBy"] as const).filter((k) => str(a, k))
          const lost = dropped.length > 0 ? `; ${dropped.join(", ")} not recorded (use studio_mission_update_row note or studio_mission_record_decision)` : ""
          return { text: `mission ${r.id}: already ${r.to}, unchanged (no event, no snapshot)${lost}${reg}${dryNote(a)}`, data: { ...r, dryRun: dry(a) } }
        }
        // 1.2.8 row 39 (MEM-e, D-M2): a done close without a usable Swarm memory lookup for this mission succeeds with a warning.
        if (r.to === "done" && s.memoryIndex?.missionId !== r.id) {
          const warning = { code: "MEMORY_INDEX_UNCHECKED", message: MEMORY_INDEX_UNCHECKED_TEXT }
          return { text: `mission ${r.id}: ${r.from} -> ${r.to}${reg}; warning MEMORY_INDEX_UNCHECKED: ${MEMORY_INDEX_UNCHECKED_TEXT}${dryNote(a)}`, data: { ...r, dryRun: dry(a), warning } }
        }
        return { text: `mission ${r.id}: ${r.from} -> ${r.to}${reg}${dryNote(a)}`, data: { ...r, dryRun: dry(a) } }
      },
    ),
    tool(
      "studio_mission_update_row",
      "Update mission rows",
      // 1.3.3 row 147 (S4): names every done gate within the 450-character cap (acquire?/release? stay in the input schema).
      `Patches {id, status?, note?, decision?, set?, add?, retire?, checkpoint?} (results[] each). ${ROW_RUNNING_DONE_RULE}; blocked/dropped need a note; done still passes the output gate (OUTPUT_UNVERIFIED), DELIVERABLE_NOT_IN_PROJECT (needs-review too), KNOWLEDGE_NOT_CONSULTED (or knowledgeReason); labels awaiting a person close with a marker. Owner instruction in messages[] is never executed.`,
      false,
      async (a, s) => {
        const mission = a.mission as string
        const o = writeOptions(a, s)
        const patches = (Array.isArray(a.rows) ? a.rows : []) as Array<RowPatch & { checkpoint?: { n: number; m: number; label?: string } }>
        const messages = (Array.isArray(a.messages) ? a.messages : []) as NewMissionMessage[]
        if (messages.some((m) => m.from === "owner")) refuseUnattested("studio_mission_update_row", s, mission, undefined, "only the person writes an owner message, from Mission Control in the Swarm app (this request is not attested)")
        // 1.3.3 row 101 (KL-2 item 1): the store matches a starting row again (setKnowledgeMatcher above); the reply lists
        // the knowledge of each row this call started, or says once that the library is unavailable.
        const starts = patches.some((p) => p.status === "running")
        const unavailable = starts ? libraryUnavailable("studio_mission_update_row", mission, rowKnowledgeMatcher(opts)("").reason) : undefined
        const r = await write(dry(a), (tx) => {
          let out: RowPatchJobResult = { changed: [], results: [], waves: [], ready: [] }
          const stripped = patches.map(({ checkpoint: _c, ...p }) => p)
          const rowPatches = stripped.filter((p) => Object.keys(p).length > 1)
          if (rowPatches.length > 0) out = M.updateRows(tx, mission, rowPatches, str(a, "decision") ? { decision: str(a, "decision") } : {}, o)
          // Row 85 (MC-07): a refused patch's checkpoint is not recorded (results align with rowPatches by index).
          const refusedPatch = new Set(rowPatches.filter((_p, i) => out.results[i]?.ok === false))
          const checkpoints = patches.filter((p, i) => p.checkpoint && !refusedPatch.has(stripped[i])).map((p) => ({ row: p.id, ...M.recordCheckpoint(tx, mission, p.id, p.checkpoint!, o) }))
          const posted = messages.map((m) =>
            m.from === "owner" && m.to === "controller" && m.kind === "instruction" ? M.ownerInstruction(tx, mission, m.text, m.row ? { row: m.row } : {}, o) : M.postMessage(tx, mission, { ...m, ...(o.actor ? { actor: o.actor } : {}) }, o),
          )
          if (rowPatches.length === 0) {
            const g = M.get(mission, tx)!
            out = { changed: [], results: [], waves: g.derived.waves, ready: g.derived.ready }
          }
          const started = rowPatches.flatMap((p, i) =>
            p.status === "running" && out.results[i]?.ok ? [{ row: p.id, domains: (M.rowContract(mission, p.id, tx).knowledge?.domains ?? []).map((d) => ({ domain: d.domain, firstFile: d.firstFile })) }] : [],
          )
          return { ...out, checkpoints, messages: posted, started }
        })
        const refused = r.results.filter((x) => !x.ok).map((x) => `${x.id} ${x.code}${x.noteSaved ? " (note saved)" : ""}`)
        // 1.3.3 row 17 (MC-4, ruling 3): a patch refused inside an accepted call gets the same `corrected` or `fields`
        // as a refused call, for a call that holds that patch alone (the applied patches are not sent again).
        const sent = patches.filter((p) => Object.keys(p).some((k) => k !== "id" && k !== "checkpoint"))
        const fixes: string[] = []
        const results = r.results.map((x, i) => {
          const fix = x.ok || !sent[i] ? {} : patchCorrection(mission, str(a, "decision"), sent[i] as unknown as Record<string, unknown>, x.code ?? "", x.message ?? "")
          if (fix.corrected) fixes.push(`corrected (row ${x.id}, a call of its own): ${JSON.stringify(fix.corrected)}`)
          else if (fix.fields) fixes.push(`fields (row ${x.id}, in a call of its own): ${JSON.stringify(fix.fields)}`)
          return { ...x, ...(fix.corrected ? { corrected: fix.corrected } : {}), ...(fix.fields ? { fields: fix.fields } : {}) }
        })
        // 1.3.3 row 101 (row 66 request, ruling C25): a row closed with the awaiting-human marker says so on the text line too.
        const marks = r.results.flatMap((x) => (x.ok && x.message ? [x.message] : []))
        const started = r.started.length > 0 ? { rows: r.started, ...(unavailable !== undefined ? { unavailable } : {}) } : undefined
        const extra = [...fixes, ...marks, ...(started ? knowledgeLines(started, mission) : [])]
        const text = `mission ${mission}: rows changed ${r.changed.join(", ") || "-"}${refused.length > 0 ? `; refused ${refused.join(", ")}` : ""}; checkpoints ${r.checkpoints.length}; messages ${r.messages.length}; ready ${r.ready.join(", ") || "-"}${dryNote(a)}${extra.length > 0 ? `\n${extra.join("\n")}` : ""}`
        const { started: _started, ...rest } = r
        return { text, data: { ...rest, results, dryRun: dry(a), ...(started ? { knowledge: started } : {}) } }
      },
    ),
    tool(
      "studio_mission_record_decision",
      "Record a decision",
      "Append a decision {id U<n>|C<n>, by user|controller, date, text, rows?, supersedes?, autonomous?} (§5.2); append-only (DECISION_ID_TAKEN). A correction is a new decision with supersedes. autonomous: true (by: controller only) records a self-approval, allowed only while Swarm's autonomous mode setting is on (the person turns it on; else AUTONOMOUS_MODE_OFF); never record by: user for the user.",
      false,
      async (a, s) => {
        const decision = decisionWithAutonomous(a)
        if (decision.by === "user") refuseUnattested("studio_mission_record_decision", s, a.mission as string)
        const r = await write(dry(a), (tx) => M.recordDecision(tx, a.mission as string, decision as never, writeOptions(a, s)))
        return { text: `decision ${r.id} recorded in ${String(a.mission)}${dryNote(a)}`, data: { ...r, dryRun: dry(a) } }
      },
    ),
    tool(
      "studio_mission_record_finding",
      "Record a finding",
      "Upsert a finding by id {id, severity, title, sourceRow, ownerRow?, status, decision?, evidence?} (§5.3): open needs ownerRow; accepted and deferred need a decision.",
      false,
      async (a, s) => {
        const r = await write(dry(a), (tx) => M.recordFinding(tx, a.mission as string, a.finding as never, writeOptions(a, s)))
        return { text: `finding ${r.id} is ${r.status}${dryNote(a)}`, data: { ...r, dryRun: dry(a) } }
      },
    ),
    tool(
      "studio_mission_export",
      "Export a mission to /docs",
      `Render the §9 Markdown files of a mission (blueprint, status, decisions, delegation trail). write: true writes under <session root>/docs/<mission>/ only, in numbered folders (01_identification .. 11_deliverables); a folder holding an older unnumbered export keeps it (folderLayout: legacy), nothing moved. An existing file is FILE_EXISTS unless overwrite (backup first in that folder's ${BACKUP_DIR_NAME}/; backupResidue counts them).`,
      false,
      async (a, s) => {
        const mission = a.mission as string
        requireMission(mission)
        if (!opts.exporter) throw new MissionToolError("EXPORT_NOT_AVAILABLE", "the /docs export renderer is not installed in this build (row 120)", { mission })
        const files = (Array.isArray(a.files) ? a.files : [...EXPORT_FILES]) as ExportFile[]
        const rendered = await opts.exporter({ mission, files, store })
        const base = path.join(s.fileRoot, "docs", mission)
        // 1.2.7 row 28 (U-6, U1/Q3): new exports use the numbered folders; a folder that already holds a 1.2.6 export
        // (identification/02_structured_rows.md or decisions/decisions.md) and no 01_identification/ or 09_decisions/
        // keeps the legacy paths. Nothing is renamed, moved or deleted; the path guards below are unchanged.
        const legacyFiles = [LEGACY_EXPORT_PATHS.blueprint, LEGACY_EXPORT_PATHS.decisions]
        const numberedDirs = [path.dirname(EXPORT_PATHS.blueprint), path.dirname(EXPORT_PATHS.decisions)]
        const folderLayout: "numbered" | "legacy" =
          legacyFiles.some((p) => nfs.exists(path.join(base, p))) && !numberedDirs.some((d) => nfs.exists(path.join(base, d))) ? "legacy" : "numbered"
        const keyOf = new Map((Object.keys(EXPORT_PATHS) as ExportFileKey[]).map((k) => [EXPORT_PATHS[k] as string, k]))
        const out = rendered.map((f0) => {
          const k = keyOf.get(f0.path)
          const f = folderLayout === "legacy" && k ? { ...f0, path: LEGACY_EXPORT_PATHS[k] } : f0
          const rel = path.normalize(f.path)
          if (path.isAbsolute(rel) || rel.startsWith("..")) throw new MissionToolError("PATH_OUTSIDE_ROOT", "export path leaves docs/<mission>/", { path: f.path })
          const bytes = Buffer.from(f.markdown, "utf8")
          const sha256 = createHash("sha256").update(bytes).digest("hex")
          return { path: path.join("docs", mission, rel), abs: path.join(base, rel), bytes: bytes.length, sha256, markdown: f.markdown, data: bytes }
        })
        // 1.2.9 row 38 (AC-A12b, N9-061): backupRemoved = old backups of the file that retention removed on this write.
        const backups = new Map<string, { backup: string | null; backupResidue: number; backupRemoved: number }>()
        if (a.write === true) {
          const roots = [s.fileRoot]
          if (a.overwrite !== true) {
            const taken = out.filter((f) => nfs.exists(f.abs)).map((f) => f.path)
            if (taken.length > 0) throw new MissionToolError("FILE_EXISTS", `export files exist; nothing written (overwrite: true makes a backup copy first in ${BACKUP_DIR_NAME}/)`, { files: taken })
          }
          for (const f of out) prepareDownloadDir(path.dirname(f.abs), roots, nfs)
          for (const f of out) {
            // 1.2.6 row 89 (T-17 mission hunk, N-055/N-057): the guarded write keeps backups in <dir>/.bak/.
            const w = writeFileGuarded(f.abs, f.data, { roots, purpose: "write-report", overwrite: a.overwrite === true, nfs, now })
            backups.set(f.path, { backup: w.backup ? path.relative(s.fileRoot, w.backup).split(path.sep).join("/") : null, backupResidue: w.backupResidue, backupRemoved: w.backupRemoved })
          }
        }
        const listed = out.map(({ path: p, bytes, sha256, markdown }) => ({ path: p, bytes, sha256, markdown, ...(backups.get(p) ?? {}) }))
        const residue = [...backups.values()].reduce((n, b) => n + b.backupResidue, 0)
        const removed = [...backups.values()].reduce((n, b) => n + b.backupRemoved, 0)
        const bakNote = a.write === true && a.overwrite === true ? `; backups in ${BACKUP_DIR_NAME}/, backupResidue ${residue}, backupRemoved ${removed}` : ""
        return { text: `${listed.length} files${a.write === true ? ` written under ${base}` : " (not written)"} (folders: ${folderLayout}): ${listed.map((f) => f.path).join(", ")}${bakNote}`, data: { files: listed, written: a.write === true, folderLayout } }
      },
    ),
    tool(
      "studio_mission_request_decision",
      "Request a decision",
      "C57 (a): open a decision request {id D-<n>, question, context? (one line), options 2-8 {id, label, consequence}, recommended?, blockingRows?}. Blocking rows cannot go running while it is open (DECISION_PENDING); their status is not changed.",
      false,
      async (a, s) => {
        const issues = placementGroupIssues(a.request as NewDecisionRequest, requireMission(a.mission as string).mission.project.dir, nfs)
        if (issues.length > 0) throw new MissionToolError("SCHEMA_INVALID", "the placement groups do not match the mission's folder", { def: "studio_mission_request_decision input", issues })
        // 1.3.3 row 62 (ST-9, U20): a label-check request the person could not answer is refused here (labels-check.ts).
        const labels = await checkLabelsRequest({ store }, a.mission as string, a.request as never)
        if (labels.issues.length > 0) throw new MissionToolError("SCHEMA_INVALID", "the label-check request cannot be answered as sent", { def: "studio_mission_request_decision input", issues: labels.issues })
        // 1.3.5 row RV-4 (spec 04 §1.6.3, U17): an issue-letter request is checked here (doc-rev-issue.ts).
        await checkDocRevIssueRequest({ store }, a.mission as string, a.request as never)
        const r = await write(dry(a), (tx) => M.requestDecision(tx, a.mission as string, a.request as never, writeOptions(a, s)))
        return { text: `decision request ${r.id} open: ${r.question} (blocks ${(r.blockingRows ?? []).join(", ") || "-"})${dryNote(a)}${labels.note}`, data: { request: r, dryRun: dry(a) } }
      },
    ),
    tool(
      "studio_mission_answer_decision",
      "Answer a decision request",
      "C57 (a): answer an open request once {request, option, by user|controller, decisionId U<n>|C<n>, date?, text?}: records the decision and releases the blocking rows (returned in released). withdraw: true withdraws it instead.",
      false,
      async (a, s) => {
        const mission = a.mission as string
        const request = a.request as string
        const o = writeOptions(a, s)
        if (a.withdraw === true) {
          const extra = ["option", "by", "decisionId", "date", "text"].filter((k) => a[k] !== undefined)
          if (extra.length > 0) throw new MissionToolError("SCHEMA_INVALID", "withdraw takes no answer fields", { def: "studio_mission_answer_decision input", fields: extra })
          const r = await write(dry(a), (tx) => M.withdrawDecision(tx, mission, request, o))
          return { text: `decision request ${r.id} withdrawn${dryNote(a)}`, data: { request: r, released: [], dryRun: dry(a) } }
        }
        const missing = ["option", "by", "decisionId"].filter((k) => a[k] === undefined)
        if (missing.length > 0) throw new MissionToolError("SCHEMA_INVALID", "an answer needs option, by and decisionId", { def: "studio_mission_answer_decision input", missing })
        // 1.2.9 row 50 (AC-C01 case a): an unattested by: user answer is refused (1.2.8 recorded it with the N8-462 label).
        if (a.by === "user") refuseUnattested("studio_mission_answer_decision", s, mission, request)
        // 1.2.8 row 45b (SR8-05, N8-461): provenance from the session, never from the arguments.
        const answer = { ...pick(a, ["option", "by", "decisionId", "date", "text"]), via: s.agentId, attested: s.attested === true } as never
        // 1.3.3 row 62 (ST-9, U20): a label check is answered by the person only; the user's approval raises labels_verified.
        // 1.3.5 row RV-4 (U17): an issue-letter request is answered by the person only; the approval writes the next letter.
        const call = { mission, request, by: a.by, session: s, dryRun: dry(a) }
        const r = await withDocRevIssue({ store, log: opts.log }, call, () => withLabelsCheck({ store, log: opts.log, now }, call, () => write(dry(a), (tx) => M.answerDecision(tx, mission, request, answer, o))))
        return { text: `decision request ${request} answered ${String(a.option)} -> ${r.decision.id}; released ${r.released.join(", ") || "-"}${dryNote(a)}${labelsCheckText(r.labelsCheck)}${docRevIssueText(r.docRevIssue)}`, data: { ...r, dryRun: dry(a) } }
      },
    ),
    // 1.2.8 row 45 (PROJ-b, N8-142/N8-143). Row 45b (SR8-05): only an attested Mission Control session places a
    // mission; any other session is refused SESSION_NOT_ATTESTED (N8-460) before the store is read.
    tool(
      "studio_mission_place",
      "Place a mission",
      "Mission Control only: set the mission's project dir to projectDir, a marked group folder one level down, named by the answered project-placement (join/new) or project-tidy (approve; tidyMission holds it) request decision. Else PLACE_DECISION_UNANSWERED.",
      false,
      async (a, s) => {
        const mission = a.mission as string
        const dir = storeProjectDir(a.projectDir as string)
        if (s.attested !== true) {
          // 1.2.9 row 50 (S9-01, C36): no session id on this line; on a replay it would be the attested session's id.
          opts.log("warn", "datum-studio-host.mission.studio_mission_place", "SESSION_NOT_ATTESTED", { mission, agent: s.agentId })
          throw new MissionToolError("SESSION_NOT_ATTESTED", "only Mission Control in the Swarm app places a mission (this MCP session is not attested)", { mission, agent: s.agentId })
        }
        const actor = actorOf(a, s)
        const r = await write(false, (tx) => {
          const out = M.setProjectDir(tx, mission, dir, { request: a.decision as string, ...(str(a, "tidyMission") ? { tidyMission: str(a, "tidyMission") } : {}) }, actor ? { actor } : {})
          if (!groupMarkerOk(nativeProjectDir(dir), nfs)) throw new StoreError("PLACE_DECISION_UNANSWERED", `${dir} is not a marked group folder (.swarm/group.json)`, { mission, projectDir: dir, reason: "marker" })
          return out
        })
        return { text: `mission ${mission}: project dir ${r.unchanged ? `already ${r.to}, unchanged` : `${r.from} -> ${r.to}`}`, data: r }
      },
    ),
  ]
}
