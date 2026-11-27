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
import { AsyncLocalStorage } from "node:async_hooks"
import { createHash } from "node:crypto"
import path from "node:path"
import { BACKUP_DIR_NAME, prepareDownloadDir, REAL_NODE_FS, McpToolError, writeFileGuarded, type NodeFs } from "../../../vendor/scripts/studio/mcp/safety"
import { StoreError, type MissionStore, type StoreTx } from "../../store/index.ts"
import type { MissionDoc, MissionRowChild, MissionWriteOptions, NewDecisionRequest, NewMissionMessage, RowChildPatch, RowPatch, SessionLink } from "../../store/mission/types.ts"
import type { ChildChange } from "../../store/mission/row-children.ts"
import { planWarningLines } from "../../store/mission/plan-validate.ts"
import { reuseText } from "../../store/mission/lease.ts"
import { mergeRowKnowledge, nativeProjectDir, ROW_RUNNING_DONE_RULE, ROW_TRANSITIONS, storeProjectDir, WORK_REPORT_CONTRACT_KIND, type RowPatchJobResult, type RowPatchResult } from "../../store/mission/mission-store.ts"
import { projectDirOutsideRoot } from "../../store/mission/deliverable-path.ts"
import { ROW_DELIVERABLE_KEY } from "../../store/mission/output-gate.ts"
import { parseRowOutput } from "../../store/mission/output-target.ts"
import { docRevAuthority, resolveMissionDocKey } from "../../store/mission/doc-authority.ts"
import { chapterIncompleteError, mergeCheck, mergeCheckTrigger } from "../verify/merge-check.ts"
import { callerParentOption, type HostToolExtension, type HostToolSession } from "../tool-table.ts"
import { ACTOR_PATTERN, EXPORT_FILES, MISSION_TOOL_NAMES, MISSION_TOOL_SCHEMAS, type ExportFile, type GetInclude } from "./schemas.ts"
import { errorResult, logRefusal, MissionToolError, okResult, type MissionLog } from "./tool-result.ts"
import { decisionTools } from "./decision-tools.ts"
import { checkMissionSchema, describeAjvError, groupNameOk } from "../../store/mission/validate.ts"
import { MISSION_GUIDE_URI } from "./mission-guide.ts"
import { nextCall, patchCorrection } from "./next-call.ts"
import { computeRegister, type RegisterResult } from "./register-delta.ts"
import { openItemsLine } from "../../store/mission/open-items.ts"
import { isApprovalRequestContext } from "../../store/mission/approve-guard.ts"
import type { ExtendArgs } from "../../store/mission/mission-extend.ts"
import type { MissionOpenItem } from "../../store/mission/types.ts"

/**
 * 1.3.7 row 101 (spec B1 4.2, 4.3, 6; SA 4.5): the per-patch refusals of an accepted update_row call that carry their
 * next-call hint (`results[i].next` and one text line), because no `corrected`/`fields` can be built for them: the fix
 * is another call later (DONE_WITHOUT_START), work on the output (OUTPUT_MISSING / OUTPUT_STALE), a re-plan
 * (ROW_REWRITE_REFUSED) or a document repair (CHAPTER_INCOMPLETE). Older codes keep their 1.3.6 result shape.
 */
const PATCH_HINT_CODES: ReadonlySet<string> = new Set(["DONE_WITHOUT_START", "OUTPUT_MISSING", "OUTPUT_STALE", "ROW_REWRITE_REFUSED", "CHAPTER_INCOMPLETE"])
import { fillMissionDefaults, phaseCollapse, withDefaultsNamed, withPhaseCollapseNamed, type MissionTypeLookup } from "./row-defaults.ts"
export { mergeCheckRefusals } from "./merge-refusals.ts"
import { finalFileLines, finalFilesOf, readActivityAt, readDeliverables, readFinalFiles, readMessagesTail, type OutputVerificationSource } from "./deliverables.ts"
import { EXPORT_PATHS, LEGACY_EXPORT_PATHS, README_MARKER, type ExportFileKey } from "./export/render.ts"
import { knowledgeLines, rowKnowledgeMatcher } from "./knowledge-on-row.ts"
import { mergeCheckRefusals } from "./merge-refusals.ts"
import { lstatSync } from "node:fs"
import type { SqliteDb } from "../../store/driver-types.ts"
import type { DataStoreHost } from "../../data-store/data-host.ts"
import { MC_SUMMARY_BUDGET_MS } from "../../data-store/constants.ts"
import { D0001_USER_VERSION } from "../../data-store/d0001-data-init.ts"
import { dataDirPresent, resolveDataPath, type DataPath } from "../../data-store/data-path.ts"
import { NAME_PATTERN } from "../../data-store/names.ts"

/** The part of SqliteStudioStore the mission tools use (row 126/155: + the G4 source, row 149's listOutputVerifications, see deliverables.ts). */
export interface MissionHostStore extends OutputVerificationSource {
  readonly missions: MissionStore
  transaction<T>(fn: (tx: StoreTx) => Promise<T>, opts?: { timeoutMs?: number; correlationId?: string }): Promise<T>
}

/**
 * Row 120 seam: renders the §9 files of one mission. Paths are relative to `docs/<mission>/`
 * (e.g. `identification/02_structured_rows.md`). Without it `studio_mission_export` refuses EXPORT_NOT_AVAILABLE.
 */
/** 1.3.7 row 66: `records` = the export paths of the folder layout in use (README.md links them relatively). */
export type MissionExporter = (input: { mission: string; files: readonly ExportFile[]; store: MissionHostStore; records?: Readonly<Record<ExportFileKey, string>> }) => Promise<Array<{ path: string; markdown: string }>>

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
  /**
   * 1.3.7 G-10a (spec G line 305, register #43): the host's one data store; `studio_mission_get` reads the project
   * database summary through its `readMission` (G-P2). Absent = no `data` field.
   */
  dataStore?: Pick<DataStoreHost, "readMission">
}

/** 1.3.7 G-10a (register rev 2 section 6): the six counts of `studio_mission_get`'s `data`, in wire order (G-10b). */
const MISSION_DATA_KEYS = ["sources", "entities", "rows", "concepts", "openConflicts", "unmappedColumns"] as const
type MissionDataCounts = Record<(typeof MISSION_DATA_KEYS)[number], number>
/** `{unavailable: true}` when the file could not be read within the budget or was refused (C89). */
type MissionDataSummary = MissionDataCounts | { unavailable: true }
const DATA_UNAVAILABLE: MissionDataSummary = Object.freeze({ unavailable: true as const })
/** G-10a (C101): the summary waits at most half its budget (250 ms) on a file another program holds. */
const MC_SUMMARY_BUSY_MS = MC_SUMMARY_BUDGET_MS / 2

/**
 * G-10a: the file state a summary was computed on: the data file (device, inode, size, mtime) and a non-empty WAL
 * (size, mtime). Every write ends in `wal_checkpoint(TRUNCATE)` (G-1a), which changes the main file; a write still in
 * the WAL changes the WAL. Readers change neither. Null when there is no data file; a link or a non-regular file is
 * "refused" (the open path would refuse it too, R-G3).
 */
function dataFileStamp(file: string): string | null | "refused" {
  const st = lstatSync(file, { throwIfNoEntry: false })
  if (!st) return null
  if (st.isSymbolicLink() || !st.isFile()) return "refused"
  const wal = lstatSync(`${file}-wal`, { throwIfNoEntry: false })
  const walPart = wal && wal.isFile() && wal.size > 0 ? `${wal.size}:${wal.mtimeMs}` : "0"
  return `${st.dev}:${st.ino}:${st.size}:${st.mtimeMs}|${walPart}`
}

/**
 * G-10a: the six counts, read-only (SELECT only, on tables; never a view, R-G7), with the budget checked between
 * statements. "slow" when the budget ran out. A file without D0001 (user_version 0) has no rows yet: six zeros.
 * - sources: active `meta_source`; entities: active `meta_table` of kind entity; rows: active rows of those entity
 *   tables that exist as tables under a valid `ent_` name; concepts: active `meta_concept`; openConflicts: `meta_conflict`
 *   with status open; unmappedColumns: columns of active datasets with no active `meta_mapping`.
 */
function countMissionData(db: SqliteDb, over: () => boolean): MissionDataCounts | "slow" {
  const zero: MissionDataCounts = { sources: 0, entities: 0, rows: 0, concepts: 0, openConflicts: 0, unmappedColumns: 0 }
  const version = Number(db.get<{ user_version: number }>("PRAGMA user_version")?.user_version ?? 0)
  if (version < D0001_USER_VERSION) return zero
  const one = (sql: string) => Number(db.get<{ n: number }>(sql)?.n ?? 0)
  const steps: Array<[keyof MissionDataCounts, string]> = [
    ["sources", `SELECT COUNT(*) AS n FROM "meta_source" WHERE "status" = 'active'`],
    ["entities", `SELECT COUNT(*) AS n FROM "meta_table" WHERE "kind" = 'entity' AND "status" = 'active'`],
    ["concepts", `SELECT COUNT(*) AS n FROM "meta_concept" WHERE "status" = 'active'`],
    ["openConflicts", `SELECT COUNT(*) AS n FROM "meta_conflict" WHERE "status" = 'open'`],
    [
      "unmappedColumns",
      `SELECT COUNT(*) AS n FROM "meta_column" c JOIN "meta_dataset" d ON d."name" = c."dataset" AND d."status" = 'active' WHERE NOT EXISTS (SELECT 1 FROM "meta_mapping" m WHERE m."dataset" = c."dataset" AND m."column_name" = c."column_name" AND m."status" = 'active')`,
    ],
  ]
  const out = { ...zero }
  for (const [key, sql] of steps) {
    if (over()) return "slow"
    out[key] = one(sql)
  }
  if (over()) return "slow"
  const tables = db
    .all<{ name: string }>(`SELECT DISTINCT t."name" AS name FROM "meta_table" t JOIN "sqlite_master" s ON s."type" = 'table' AND s."name" = t."name" WHERE t."kind" = 'entity' AND t."status" = 'active' ORDER BY t."name"`)
    .map((r) => r.name)
    // the name is spliced into SQL only when it is an `ent_` name of the naming standard (4.2), and double-quoted
    .filter((name) => typeof name === "string" && name.startsWith("ent_") && NAME_PATTERN.test(name.slice(4)))
  for (const name of tables) {
    if (over()) return "slow"
    out.rows += one(`SELECT COUNT(*) AS n FROM "${name}" WHERE "status" = 'active'`)
  }
  return over() ? "slow" : out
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

/**
 * 1.3.7 row 66 (spec D SD-7, X-03; SEC x08): the export folder of a mission. `<project>/docs/<m>/` when the project
 * folder passes M1 against this call's file root and no older export sits only under `<fileRoot>/docs/<m>/`; otherwise
 * `<fileRoot>/docs/<m>/` as before 1.3.7 (equal for missions without project.dir). The write guard's root stays fileRoot.
 */
function exportBase(projectDir: string | undefined, fileRoot: string, mission: string, nfs: NodeFs): string {
  const session = path.join(fileRoot, "docs", mission)
  if (typeof projectDir !== "string") return session
  const dir = nativeProjectDir(projectDir)
  if (projectDirOutsideRoot(dir, fileRoot) !== null) return session
  const project = path.join(dir, "docs", mission)
  if (path.resolve(project) !== path.resolve(session) && nfs.exists(session) && !nfs.exists(project)) return session
  return project
}

/**
 * 1.3.7 row 66 (spec D X-06): true when README.md exists and is the person's: not a plain file (a link or a folder) or
 * a file whose first line is not README_MARKER. A missing file is not hand-written (the export writes it).
 */
function handWrittenReadme(abs: string, nfs: NodeFs): boolean {
  if (nfs.lstat) {
    const st = (() => {
      try {
        return nfs.lstat!(abs)
      } catch {
        return undefined // missing
      }
    })()
    if (!st) return false
    if (st.isSymbolicLink || !st.isFile) return true
  } else if (!nfs.exists(abs)) return false
  return nfs.readFile(abs).toString("utf8").split("\n", 1)[0] !== README_MARKER
}

/** Declared actor (L2): the argument, else the session's agent. */
function actorOf(args: Record<string, unknown>, s: HostToolSession): string | undefined {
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
 * 1.3.8 row 90 (R-16, D-SEC-5): and only on a call proven with the caller key (`callerProven`, sessionForCall).
 */
export function autonomousModeOf(s: HostToolSession): boolean {
  return s.agentId === "swarm" && s.autonomousMode === true && s.callerProven === true
}

export function writeOptions(args: Record<string, unknown>, s: HostToolSession): MissionWriteOptions {
  const actor = actorOf(args, s)
  const session = sessionOf(args, s)
  // 1.2.9 row 50 (S9-06): the request's attestation (per request, S9-01) goes to the store's decision sink.
  // 1.3.7 row 146 (row 135 request, spec B1 3.1 "Write options"): the direct parent session of a Swarm subagent, from this
  // call's `_meta["studio/callerParent"]` only (sessionForCall); absent for a root session and for every other client.
  // 1.3.8 row 93 (RC-2, spec MC C-1): callerProven is an explicit boolean on every MCP call, true only for exactly `true`,
  // so an MCP call never reaches the store's "trusted code" lease rule (callerProven undefined). The store trusts
  // callerParent only on a proven call (lease rule 4 before the parent walk, RC-9), so it is passed as before (K-18).
  return { ...(actor ? { actor } : {}), ...(session ? { session } : {}), autonomousMode: autonomousModeOf(s), ...(s.memoryIndex ? { memoryIndex: s.memoryIndex } : {}), attested: s.attested === true, callerProven: s.callerProven === true, ...callerParentOption(s) }
}

/**
 * 1.3.8 row 93 (spec MC 2.3 rule 6, 2.6 (c), 2.7): what the lease did in the write jobs of the current tool call
 * (store `leaseNoticesOf`), collected by `write` and turned into reply lines by the `tool()` wrapper.
 */
const leaseScope = new AsyncLocalStorage<Array<Record<string, unknown>>>()

/** Row 93: a handover is a reply line; a replaced link role is a session note (plain prose, no session secret). */
function leaseNoticeLine(n: Record<string, unknown>): { line?: string; note?: string } {
  if (n.action === "role-replaced") return { note: `mission.sessions: session ${n.session} is linked as ${n.to}, not ${n.from}; the mission is held by the session that started it, and only that session is its controller` }
  if (n.action !== "handover") return {}
  if (n.via === "stale") return { line: `mission ${n.mission} was idle for more than 6 hours and is now held by this session` }
  return { line: `mission ${n.mission} was handed over on the card (request ${n.request}) and is now held by session ${n.to}` }
}

/**
 * 1.3.7 row 104 (spec B1 2.1 rule 6; row 100 request, decision C40): the rows whose `output` the defaults normaliser
 * filled in this call (fillMissionDefaults, keyed by the argument object like sessionNotes). Every create and update_row
 * declares them as `planDefaults`, `outputs: []` when none was filled, so the store judges every other output as sent
 * (PV-09 refuses prose); without the declaration the store treats the caller as trusted code (D100-1: PV-09 warns).
 */
const plannedDefaults = new WeakMap<object, string[]>()
function notePlanDefaults(args: object, filled: { rows: ReadonlyArray<{ row: string; fields: readonly string[] }> }): void {
  plannedDefaults.set(args, filled.rows.filter((r) => r.fields.includes("output")).map((r) => r.row))
}
function planWriteOptions(args: Record<string, unknown>, s: HostToolSession): MissionWriteOptions {
  return { ...writeOptions(args, s), planDefaults: { outputs: plannedDefaults.get(args) ?? [] } }
}

/** Row 146: a merge-check refusal inside an accepted call, shaped as a store patch refusal plus its `details`. */
function mergeRefusalResult(p: RowPatch, e: StoreError): RowPatchResult & { details?: Record<string, unknown> } {
  return { id: p.id, ok: false, code: e.code, message: e.message.slice(e.code.length + 2), ...(e.details ? { details: e.details } : {}) }
}

/** 1.3.7 row 104 (spec B1 7): one reply line per row whose children changed (`new` = declared in this call). */
function childLines(children: ReadonlyArray<{ row: string; changes: readonly ChildChange[] }>): string[] {
  return children.map((c) => `children (row ${c.row}): ${c.changes.map((x) => `${x.child} ${x.from ?? "new"} -> ${x.to}${x.fields ? ` (${x.fields.join(", ")})` : ""}`).join(", ")}`)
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

/** 1.3.7 row 106: a SCHEMA_INVALID of an argument pairing the JSON schema cannot express, shaped like validateArgs' issues. */
function argumentIssue(tool: string, pointer: string, keyword: string, message: string): MissionToolError {
  return new MissionToolError("SCHEMA_INVALID", `${pointer.slice(1)}: ${message}`, { def: `${tool} input`, issues: [{ pointer, keyword, message }] })
}

/** 1.3.7 row 106 (A6, RC-14): one text line for the register reply; counts and reasons only, never a path list or a hash. */
function registerLine(g: RegisterResult): string {
  if (g.register === null) return `register: not read (${g.registerReason})`
  const r = g.register
  return `register ${r.path}: changed ${r.changed.length}, missing ${r.missing.length}, new ${r.new.length}, unchanged ${r.unchanged}${r.notFile.length > 0 ? `, not files ${r.notFile.length}` : ""}${r.outside.length > 0 ? `, outside ${r.outside.length}` : ""}${r.malformed.length > 0 ? `, malformed lines ${r.malformed.length}` : ""}${r.truncated ? ", truncated" : ""}${registerWarnings(r)}`
}

/** 1.3.9 row 128 (DATA B3, W7, O-5): the warnings studio_data_open gives (row 60), appended after the 1.3.7 items. */
function registerWarnings(r: { sourcesSection: boolean; ignored: readonly number[] }): string {
  return `${r.sourcesSection ? "" : ', no "## Sources" heading'}${r.ignored.length > 0 ? `, ignored lines ${r.ignored.length}` : ""}`
}

/** 1.3.7 row 106 (spec B2 3.1): the carried findings of a reopen or a parent-linked create, ids and titles only. */
function carriedFindingsLine(findings: ReadonlyArray<{ id: string; severity: string; status: string }>): string {
  return findings.length === 0 ? "no open findings" : `carried findings: ${findings.map((f) => `${f.id} (${f.severity}, ${f.status})`).join(", ")}`
}

/** 1.3.7 row 106 (spec B1 5.2): `owner to-do: N` on a done close, counting the person's own open items. */
function ownerTodo(items: readonly MissionOpenItem[] | undefined): string {
  const n = (items ?? []).filter((i) => i.owner === "owner").length
  return n > 0 ? `; owner to-do: ${n}` : ""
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
      // Row 93: the lease notices of a committed job go to this call's reply (a dry run hands nothing over).
      const done = await store.transaction(async (tx) => {
        const r = fn(tx)
        if (dry) throw new DryRunRollback(r)
        return { r, notices: M.leaseNoticesOf(tx) }
      })
      leaseScope.getStore()?.push(...done.notices)
      return done.r
    } catch (e) {
      if (e instanceof DryRunRollback) return e.result as T
      throw e
    }
  }

  /** 1.3.7 G-10a: per data file, the summary and the file state it was computed on (mtime cache, register #43). */
  const dataSummaries = new Map<string, { stamp: string; value: MissionDataSummary }>()

  /**
   * 1.3.7 G-10a (spec G line 305, R-G12): the project database summary of a mission, or undefined when there is no
   * database (no data store wired, no project folder, no data folder or no file). Never throws: a refused file or an
   * error is `{unavailable: true}`, and so is a read that overran `MC_SUMMARY_BUDGET_MS`. An unchanged file is answered
   * from the cache without touching SQLite, so a slow file costs one slow get per change, not one per poll.
   *
   * The path comes from stored data only (R-G3): the mission's stored project folder is resolved with itself as the
   * root, so Mission Control's own session folder (desktop `datum-studio-mission-control`) reads it too; links are still
   * refused on the real path (`resolveDataPath`, `dataDirPresent`, the lstat above, G-1a's open checks). Read-only: only
   * SELECTs through G-P2's `readMission`; a missing file is never created.
   */
  function missionDataSummary(id: string, projectDir: unknown): MissionDataSummary | undefined {
    const ds = opts.dataStore
    if (!ds || typeof projectDir !== "string") return undefined
    const t0 = now()
    const over = () => now() - t0 > MC_SUMMARY_BUDGET_MS
    const source = "datum-studio-host.mission.studio_mission_get.data"
    let p: DataPath
    try {
      const root = nativeProjectDir(projectDir)
      p = resolveDataPath(projectDir, root)
    } catch {
      return undefined // no project folder (or none inside itself): there is no database to summarise
    }
    let stamp: string | null | "refused"
    try {
      if (!dataDirPresent(p)) return undefined
      stamp = dataFileStamp(p.file)
    } catch (e) {
      opts.log("warn", source, "project database folder refused", { mission: id, code: (e as { code?: string }).code ?? "UNEXPECTED" })
      return DATA_UNAVAILABLE
    }
    if (stamp === null) return undefined
    if (stamp === "refused") {
      opts.log("warn", source, "project database file is a link or not a regular file", { mission: id, file: path.relative(p.projectDir, p.file) })
      return DATA_UNAVAILABLE
    }
    const hit = dataSummaries.get(p.file)
    if (hit && hit.stamp === stamp) return hit.value
    let value: MissionDataSummary
    try {
      const counts = ds.readMission(id, { projectDirOf: () => projectDir, fileRoot: p.projectDir }, (db) => countMissionData(db, over), { busyTimeoutMs: MC_SUMMARY_BUSY_MS })
      if (counts === "slow") {
        opts.log("warn", source, "project database summary over budget", { mission: id, file: path.relative(p.projectDir, p.file), budgetMs: MC_SUMMARY_BUDGET_MS, tookMs: now() - t0 })
        value = DATA_UNAVAILABLE
      } else value = counts
    } catch (e) {
      const code = (e as { code?: string } | null)?.code
      if (code === "DATA_DB_MISSING") return undefined // removed between the lstat and the open
      // A known refusal is logged by code only; an unexpected error keeps its stack (never SQL text or values, R-G11).
      opts.log(code ? "warn" : "error", source, code ? `project database not read: ${code}` : "project database summary failed", { mission: id, file: path.relative(p.projectDir, p.file), code: code ?? "UNEXPECTED", ...(code ? {} : { stack: e instanceof Error ? e.stack : String(e) }) })
      // C101: a held file (DATA_BUSY after MC_SUMMARY_BUSY_MS) is cached for this file state, so polls do not wait again;
      // other errors (foreign, damaged) are tried again on the next get.
      if (code === "DATA_BUSY") dataSummaries.set(p.file, { stamp, value: DATA_UNAVAILABLE })
      return DATA_UNAVAILABLE
    }
    dataSummaries.set(p.file, { stamp, value })
    return value
  }

  /** G-10a: the text line of the summary (agent-facing, English as the other get lines). */
  function missionDataLine(v: MissionDataSummary): string {
    if ("unavailable" in v) return "  data: unavailable (the project database could not be read now; studio_data_open names the reason)"
    return `  data: ${v.sources} sources, ${v.entities} entities, ${v.rows} rows, ${v.concepts} concepts, ${v.openConflicts} open conflicts, ${v.unmappedColumns} unmapped columns`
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
        notePlanDefaults(a, defaulted)
        // 1.3.5 row 19 (T-02): judged on the filled args, before run; shown only when the create succeeds (dryRun too).
        const collapsed = name === "studio_mission_create" ? phaseCollapse(a, defaulted, types) : undefined
        validateArgs(name, a)
        const notices: Array<Record<string, unknown>> = []
        const ran = withPhaseCollapseNamed(withDefaultsNamed(await leaseScope.run(notices, () => run(a, session)), defaulted), collapsed, a)
        // Row 93 (spec MC 2.6 (c), rule 6): a handover adds a reply line, a replaced link role a session note.
        const leaseLines = notices.map(leaseNoticeLine)
        for (const l of leaseLines) if (l.note) note(a, l.note)
        const handovers = leaseLines.flatMap((l) => (l.line ? [l.line] : []))
        const out = notices.length > 0 ? { text: [ran.text, ...handovers].join("\n"), data: { ...ran.data, lease: notices } } : ran
        if (!readOnly) opts.log("info", `datum-studio-host.mission.${name}`, "mission write", { mission: typeof a.mission === "string" ? a.mission : (a.mission as { id?: unknown } | undefined)?.id, agent: session.agentId, dryRun: a.dryRun === true })
        const notes = sessionNotesOf(a)
        return notes.length > 0 ? okResult(name, `${out.text}\n${notes.join("\n")}`, { ...out.data, sessionNotes: notes }) : okResult(name, out.text, out.data)
      } catch (e) {
        // 1.3.3 row 17 (MC-4): the arguments as sent go to the refusal shaping (error.corrected / error.fields); never logged.
        // 1.3.8 row 60 (N-12): both paths pass the same {mission, agent} context; errorResult logs the refusal code only.
        const ctx = { mission: typeof a.mission === "string" ? a.mission : undefined, agent: session.agentId }
        if (e instanceof McpToolError) return errorResult(name, new MissionToolError(e.code, e.message, (e as { details?: Record<string, unknown> }).details ?? {}), opts.log, ctx, args ?? {})
        return errorResult(name, e, opts.log, ctx, args ?? {})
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

  /**
   * 1.3.7 row 106 (controller request l.39 on row 56's open point; SEC re-review row 121): one person message opens at most
   * one extension of a mission. An abandon restores `prev_time_closed`, so the message that opened the abandoned extension
   * is still "after the close" for mission-extend.ts; it is refused here, inside the reopen's own write job, like
   * decision-sync's `quote-reused` (same message id, any fragment of it). Only a chat reopen of a done mission is checked:
   * an attested reopen carries no quote, and a subagent or a closed status is refused by the store with its own reason.
   */
  function refuseReusedQuote(tx: StoreTx, mission: string, s: HostToolSession): void {
    if (s.attested === true || s.callerParent !== undefined || !s.userQuote) return
    if (tx.get<{ status: string }>("SELECT status FROM mission WHERE id = ?", [mission])?.status !== "done") return
    const used = tx.get<{ seq: number }>("SELECT seq FROM mission_extension WHERE mission_id = ? AND chat_message_id = ? ORDER BY seq LIMIT 1", [mission, s.userQuote.messageID])
    if (!used) return
    opts.log("warn", "datum-studio-host.mission.studio_mission_set_status", "EXTEND_NEEDS_USER_DECISION: quote-reused", { mission, extension: Number(used.seq), agent: s.agentId })
    throw new StoreError("EXTEND_NEEDS_USER_DECISION", "this chat message already reopened the mission once; only a new request of the person reopens it again", { reason: "quote-reused", mission, extension: Number(used.seq) })
  }

  /**
   * 1.3.7 row 106 (A6, RC-14, SEC R-14): the source-register delta of the mission's project, read AFTER the write job has
   * committed (never inside a store transaction) and judged against this call's file root (M1 in computeRegister).
   */
  async function registerFor(mission: string, s: HostToolSession): Promise<RegisterResult> {
    const dir = M.get(mission)?.mission.project?.dir
    const g: RegisterResult = typeof dir === "string" ? await computeRegister({ projectDir: nativeProjectDir(dir), fileRoot: s.fileRoot }) : { register: null, registerReason: "project-outside-root" }
    if (g.register === null && g.registerReason !== "register-absent") opts.log("info", "datum-studio-host.mission.register", `register not read: ${g.registerReason}`, { mission, agent: s.agentId })
    return g
  }

  /**
   * 1.3.7 row 106 (spec B1 5.2, row 107's tool kept as is): a request that opens an approval request (draft mission, no
   * topic, not a doc_rev_issue / labels_verified carrier) lists the open items, so the question can name them.
   */
  function withApprovalOpenItems(t: HostToolExtension): HostToolExtension {
    return {
      ...t,
      async call(args, session) {
        const r = await t.call(args, session)
        const sc = r.structuredContent as { request?: { topic?: string | null; context?: string | null } } | undefined
        const mission = typeof args?.mission === "string" ? args.mission : undefined
        if (r.isError || !sc?.request || mission === undefined || (sc.request.topic ?? null) !== null || !isApprovalRequestContext(sc.request.context)) return r
        if (M.get(mission)?.mission.status !== "draft") return r
        const items = M.listOpenItems(mission, { status: "open" })
        if (items.length === 0) return r
        const content = r.content.map((c, i) => (i === 0 && c.type === "text" ? { ...c, text: `${c.text}\n${openItemsLine(items)}` } : c))
        return { ...r, content, structuredContent: { ...sc, openItems: items } }
      },
    }
  }

  /**
   * 1.3.7 row 106 (spec B1 5.3): `studio_mission_record_finding {item}` opens `{text, owner, row?, finding?}` or closes
   * `{id, status: closed, note, decision?}` a B4 open item. The store rules apply (open-items.ts row 57): an open mission
   * for an open, SEC R-03 for closing an owner item (attested from this request only, never an argument).
   */
  async function recordOpenItem(a: Record<string, unknown>, s: HostToolSession): Promise<{ text: string; data: Record<string, unknown> }> {
    const tool = "studio_mission_record_finding"
    const mission = a.mission as string
    const item = a.item as Record<string, unknown>
    const closing = item.id !== undefined
    const allowed = closing ? ["id", "status", "note", "decision"] : ["text", "owner", "row", "finding"]
    const extra = Object.keys(item).find((k) => !allowed.includes(k))
    if (extra !== undefined) throw argumentIssue(tool, `/item/${extra}`, "additionalProperties", closing ? "a close sends {id, status: closed, note, decision?} only" : "an open sends {text, owner, row?, finding?} only (no id)")
    const missing = (closing ? ["status", "note"] : ["text", "owner"]).find((k) => item[k] === undefined)
    if (missing !== undefined) throw argumentIssue(tool, `/item/${missing}`, "required", closing ? "a close needs status: closed and a note" : "an open needs text and owner (row or owner)")
    const r = await write(dry(a), (tx) =>
      closing
        ? M.closeOpenItem(tx, mission, item.id as string, { note: item.note as string, ...(typeof item.decision === "string" ? { decision: item.decision } : {}) }, writeOptions(a, s))
        : M.addOpenItem(tx, mission, { text: item.text as string, owner: item.owner as MissionOpenItem["owner"], ...(typeof item.row === "string" ? { row: item.row } : {}), ...(typeof item.finding === "string" ? { finding: item.finding } : {}) }, writeOptions(a, s)),
    )
    const text = closing ? `open item ${r.id} closed in ${mission}${dryNote(a)}` : `open item ${r.id} opened (${r.owner === "owner" ? "owner" : `row ${r.row ?? "?"}`}) in ${mission}${dryNote(a)}`
    return { text, data: { item: r, dryRun: dry(a) } }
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
          const out = M.create(tx, input, planWriteOptions(a, s))
          // 1.3.7 row 104 (B6, spec B1 9): a reuse wrote nothing, so no knowledge is matched into the existing mission.
          if (out.reused) return { ...out, knowledge: undefined }
          const rows = unavailable !== undefined ? [] : (input.rows ?? []).filter((row) => row.status !== "dropped").flatMap((row) => {
            const hits = match(row.title).domains
            const knowledge = mergeRowKnowledge(undefined, hits)
            if (!knowledge) return []
            M.setRowKnowledge(tx, out.id, row.id, knowledge)
            return [{ row: row.id, domains: hits.slice(0, knowledge.domains.length) }]
          })
          return { ...out, knowledge: { rows, mission: missionHits, ...(unavailable !== undefined ? { unavailable } : {}) } }
        })
        if (r.reused) {
          const { knowledge: _k, ...reused } = r
          return { text: `${reuseText(r.id, r.status)}${dryNote(a)}`, data: { ...reused, issues: [], dryRun: dry(a) } }
        }
        // 1.3.7 row 104 (spec B1 2.1): A5 warnings, one line each (cap 6, then "N more"); data.planWarnings from the store.
        // 1.3.7 row 106 (spec B2 3.1, RC-14): a follow-up names its parent's carried findings and items; the project register
        // is read after the create job committed (not on dryRun: nothing was committed).
        const reg = r.carried && !dry(a) ? await registerFor(r.id, s) : undefined
        const carried = r.carried ? [`parent ${r.carried.parent}: ${carriedFindingsLine(r.carried.findings)}`, ...(r.carried.openItems.length > 0 ? [openItemsLine(r.carried.openItems)] : []), ...(reg ? [registerLine(reg)] : [])] : []
        const lines = [...(r.knowledge ? knowledgeLines(r.knowledge, r.id) : []), ...planWarningLines(r.planWarnings ?? []), ...carried]
        return { text: `mission ${r.id} created as ${r.status}: ${r.rows} rows, ${r.waves.length} waves${dryNote(a)}${lines.length > 0 ? `\n${lines.join("\n")}` : ""}`, data: { ...r, ...(reg ?? {}), issues: [], dryRun: dry(a) } }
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
        // 1.3.7 row 104 (spec B1 7): the full children per row that has any; derived.children carries the counts.
        if (include?.includes("children"))
          extra.children = Object.fromEntries(
            (got.mission.rows ?? []).flatMap((r): Array<[string, MissionRowChild[]]> => {
              const kids = M.listRowChildren(id, r.id)
              return kids.length > 0 ? [[r.id, kids]] : []
            }),
          )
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
        // 1.3.7 row 66 (B9 / D1, spec D SD-9, 3.9): finalFiles (latest revision, present, absolute) with any include that
        // has deliverables (no include = all); the key and the text lines only when there is one.
        const finals = has("deliverables") ? finalFilesOf(deliverables) : []
        if (finals.length > 0) extra.finalFiles = finals
        // 1.3.7 G-10a (spec G line 305, R-G12, C89): the project database summary; no key without a database.
        const missionData = missionDataSummary(id, (got.mission as { project?: { dir?: unknown } }).project?.dir)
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
          ...finalFileLines(finals),
          ...(missionData ? [missionDataLine(missionData)] : []),
        ].join("\n")
        return { text, data: { mission, derived: d, ...extra, ...(missionData ? { data: missionData } : {}) } }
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
      // 1.3.7 row 101 (spec B1 3.4): the refusal list now names the RC-1 rules R0-R4 (store: approve-guard.ts, row 92), within the 450 cap.
      "draft -> approved under the person's approve (by: user, §2.3); only while Swarm's autonomous mode is on (else AUTONOMOUS_MODE_OFF) under a by: controller decision with autonomous: true. Refused: other controller decisions, any once the person was asked (APPROVAL_NEEDS_USER_DECISION); a subagent (APPROVE_BY_SUBAGENT); an open approval request (APPROVAL_REQUEST_OPEN); a non-approve answer (APPROVAL_ANSWER_NOT_APPROVE); no rows (MISSION_EMPTY).",
      false,
      async (a, s) => {
        const r = await write(dry(a), (tx) => {
          const out = M.approve(tx, a.mission as string, a.decision as string, writeOptions(a, s))
          // 1.3.7 row 106 (spec B1 5.2): the open items at the approval, only when there are any (1.3.6 reply otherwise).
          const items = M.listOpenItems(a.mission as string, { status: "open" }, tx)
          return { ...out, approval: M.get(a.mission as string, tx)?.derived.approval, ...(items.length > 0 ? { openItems: items } : {}) }
        })
        const how = r.approval?.autonomous ? " (self-approved (autonomous), decision by controller)" : ""
        return { text: `mission ${r.id} approved under ${String(a.decision)} at ${r.approvedAt}${how}${dryNote(a)}${r.openItems ? `\n${openItemsLine(r.openItems)}` : ""}`, data: { ...r, dryRun: dry(a) } }
      },
    ),
    tool(
      "studio_mission_set_status",
      "Change mission status",
      // 1.3.7 row 106 (spec B2 3.2 text, 414 chars): + the reopen of a done mission for the person's revision.
      // 1.3.7 row 123-G (C70): the two 320726ebaa statements are back (no refusal for a missing export, W-16; warning
      // MEMORY_INDEX_UNCHECKED for non-Swarm callers); the reopen clause is shortened to fit 450 chars (quote detail in its schema).
      "Mission status (§2.2): running, paused, done (rows done or dropped) or cancelled (needs decision). Closing releases locks and withdraws open requests; never refused for a missing export. done returns decisions {count, ids}. A Swarm close may be refused MEMORY_INDEX_MISSING or DOC_REV_TARGET_OPEN; others: warning MEMORY_INDEX_UNCHECKED. Reopen a done mission for the person: to draft, extend {kind, reason, targetRev?}, quote (their words); same id.",
      false,
      async (a, s) => {
        const mission = a.mission as string
        const extend = a.extend as ExtendArgs | undefined
        const reopening = a.to === "draft"
        // 1.3.7 row 106 (spec B2 3.2, RC-8): to draft and extend come together; quote only with them. Checked before the
        // write job, so nothing is read or written for a malformed call.
        if (reopening !== (extend !== undefined)) throw argumentIssue("studio_mission_set_status", "/extend", reopening ? "required" : "dependentRequired", reopening ? "to: draft reopens a done mission and needs extend {kind, reason, targetRev?}" : "extend is sent only with to: draft (reopen a done mission)")
        if (a.quote !== undefined && !reopening) throw argumentIssue("studio_mission_set_status", "/quote", "dependentRequired", "quote is sent only with to: draft and extend (the person's words that ask for the reopen)")
        const r = await write(dry(a), (tx) => {
          if (reopening) refuseReusedQuote(tx, mission, s)
          const out = M.setStatus(
            tx,
            mission,
            a.to as never,
            {
              ...(str(a, "decision") ? { decision: str(a, "decision") } : {}),
              ...(str(a, "supersededBy") ? { supersededBy: str(a, "supersededBy") } : {}),
              ...(str(a, "note") ? { note: str(a, "note") } : {}),
              ...(extend ? { extend } : {}),
              ...(str(a, "quote") ? { quote: str(a, "quote") } : {}),
            },
            writeOptions(a, s),
            // Host-read facts of a chat reopen (row 103 D103-1): this call's `_meta` userQuote and the session's file root.
            reopening ? { ...(s.userQuote ? { userQuote: s.userQuote } : {}), fileRoot: s.fileRoot } : {},
          )
          // 1.3.7 row 106: a reopen lists the open items with their rows (the carried list names the owner only).
          if (reopening) return { ...out, items: M.listOpenItems(mission, { status: "open" }, tx) }
          // 1.2.6 row 89 (W-16 option A, N-068): done returns the store's decision register; no new refusal path.
          if (out.to !== "done") return out
          const ids = (M.get(mission, tx)?.mission.decisions ?? []).map((d) => d.id)
          return { ...out, decisions: { count: ids.length, ids } }
        })
        if ("items" in r) {
          // 1.3.7 row 106 (A6, RC-14): the register is read after the reopen job committed (not on dryRun).
          const { items, ...out } = r
          const reg = dry(a) ? undefined : await registerFor(mission, s)
          const lines = [
            `mission ${out.id}: done -> draft (reopened: extension ${out.extension}, ${extend!.kind}, decision ${out.decision} ${out.proof === "chat" ? "from chat" : "attested"})${out.targetRev ? `; target Rev ${out.targetRev}` : ""}${dryNote(a)}`,
            carriedFindingsLine(out.carried?.findings ?? []),
            ...(items.length > 0 ? [openItemsLine(items)] : []),
            ...(reg ? [registerLine(reg)] : []),
            "next: add or change rows in draft, then the person approves the extended plan",
          ]
          return { text: lines.join("\n"), data: { ...out, ...(reg ?? {}), dryRun: dry(a) } }
        }
        const reg = "decisions" in r && r.decisions ? `; decisions ${r.decisions.count}: ${r.decisions.ids.join(", ") || "-"}` : ""
        // 1.3.7 row 106 (spec B1 5.2, B2 3.1): an extension closed or abandoned says so; a done close names the owner's to-dos.
        const ext = r.outcome === "abandoned" ? ` (extension ${r.extension} abandoned: the earlier approval and close are restored)` : r.outcome === "closed" ? ` (extension ${r.extension} closed)` : ""
        const todo = r.to === "done" ? ownerTodo(r.openItems) : ""
        const itemLine = r.to === "done" && r.openItems ? `\n${openItemsLine(r.openItems)}` : ""
        // 1.3.7 row 66 (B9 / D1, spec D SD-9, 3.9): a done reply names the final files by absolute path (read after the
        // job committed); key and lines only when there is one.
        const finals = r.to === "done" ? await read((q) => readFinalFiles(q, mission)) : []
        const fin = finals.length > 0 ? { finalFiles: finals } : {}
        const finLines = finalFileLines(finals).map((l) => `\n${l}`).join("")
        if (r.unchanged) {
          // 1.2.6 FX-7 (M3 N2): a no-op move writes nothing, so a note / decision / supersededBy given with it is not
          // recorded; say so instead of dropping it silently.
          const dropped = (["note", "decision", "supersededBy"] as const).filter((k) => str(a, k))
          const lost = dropped.length > 0 ? `; ${dropped.join(", ")} not recorded (use studio_mission_update_row note or studio_mission_record_decision)` : ""
          return { text: `mission ${r.id}: already ${r.to}, unchanged (no event, no snapshot)${lost}${reg}${dryNote(a)}${finLines}`, data: { ...r, ...fin, dryRun: dry(a) } }
        }
        // 1.2.8 row 39 (MEM-e, D-M2): a done close without a usable Swarm memory lookup for this mission succeeds with a warning.
        if (r.to === "done" && s.memoryIndex?.missionId !== r.id) {
          const warning = { code: "MEMORY_INDEX_UNCHECKED", message: MEMORY_INDEX_UNCHECKED_TEXT }
          return { text: `mission ${r.id}: ${r.from} -> ${r.to}${ext}${reg}${todo}; warning MEMORY_INDEX_UNCHECKED: ${MEMORY_INDEX_UNCHECKED_TEXT}${dryNote(a)}${itemLine}${finLines}`, data: { ...r, ...fin, dryRun: dry(a), warning } }
        }
        return { text: `mission ${r.id}: ${r.from} -> ${r.to}${ext}${reg}${todo}${dryNote(a)}${itemLine}${finLines}`, data: { ...r, ...fin, dryRun: dry(a) } }
      },
    ),
    tool(
      "studio_mission_update_row",
      "Update mission rows",
      // 1.3.3 row 147 (S4): names every done gate within the 450-character cap (acquire?/release? stay in the input schema).
      // 1.3.7 row 101 (B5): + replaces?; two clauses shortened to stay within the cap.
      `Patches {id, status?, note?, decision?, set?, add?, replaces?, retire?, checkpoint?} (results[]). ${ROW_RUNNING_DONE_RULE}; blocked/dropped: note; done still passes the output gate (OUTPUT_UNVERIFIED), DELIVERABLE_NOT_IN_PROJECT (needs-review too), KNOWLEDGE_NOT_CONSULTED (or knowledgeReason); labels awaiting a person close with a marker. Owner instruction in messages[] is never executed.`,
      false,
      async (a, s) => {
        const mission = a.mission as string
        // 1.3.7 row 104 (C40): planDefaults on every update_row, so an add or a draft set of a prose output refuses PV-09.
        const o = planWriteOptions(a, s)
        const patches = (Array.isArray(a.rows) ? a.rows : []) as Array<RowPatch & { checkpoint?: { n: number; m: number; label?: string }; children?: RowChildPatch[] }>
        const messages = (Array.isArray(a.messages) ? a.messages : []) as NewMissionMessage[]
        if (messages.some((m) => m.from === "owner")) refuseUnattested("studio_mission_update_row", s, mission, undefined, "only the person writes an owner message, from Mission Control in the Swarm app (this request is not attested)")
        // 1.3.3 row 101 (KL-2 item 1): the store matches a starting row again (setKnowledgeMatcher above); the reply lists
        // the knowledge of each row this call started, or says once that the library is unavailable.
        const starts = patches.some((p) => p.status === "running")
        const unavailable = starts ? libraryUnavailable("studio_mission_update_row", mission, rowKnowledgeMatcher(opts)("").reason) : undefined
        const r = await write(dry(a), (tx) => {
          let out: RowPatchJobResult = { changed: [], results: [], waves: [], ready: [] }
          // 1.3.7 row 104 (spec B1 7): `children` is stripped like `checkpoint` and applied after the row patch.
          const stripped = patches.map(({ checkpoint: _c, children: _k, ...p }) => p)
          const rowPatches = stripped.filter((p) => Object.keys(p).length > 1)
          // 1.3.7 row 146: a done patch refused by the merge check is not sent to the store and is reported like a store
          // refusal (row 85: results stay aligned with rowPatches). A call in which every row patch is refused throws the
          // first refusal unchanged, as updateRows does, so CHAPTER_INCOMPLETE reaches the reply with details.chapters.
          const merge = mergeCheckRefusals(tx, M, mission, rowPatches)
          const toStore = rowPatches.filter((p) => !merge.has(p))
          if (merge.size > 0 && toStore.length === 0) throw merge.get(rowPatches.find((p) => merge.has(p))!)!
          if (toStore.length > 0) out = M.updateRows(tx, mission, toStore, str(a, "decision") ? { decision: str(a, "decision") } : {}, o)
          if (merge.size > 0) {
            const stored = [...out.results]
            out = { ...out, results: rowPatches.map((p): RowPatchResult => (merge.has(p) ? mergeRefusalResult(p, merge.get(p)!) : stored.shift()!)) }
          }
          // Row 85 (MC-07): a refused patch's checkpoint is not recorded (results align with rowPatches by index).
          const refusedPatch = new Set(rowPatches.filter((_p, i) => out.results[i]?.ok === false))
          const checkpoints = patches.filter((p, i) => p.checkpoint && !refusedPatch.has(stripped[i])).map((p) => ({ row: p.id, ...M.recordCheckpoint(tx, mission, p.id, p.checkpoint!, o) }))
          // 1.3.7 row 104 (spec B1 7, RC-5): children of a refused row patch are not applied (as checkpoints); a children
          // refusal (cap per row, move, ROW_CLOSED, DONE_WITHOUT_START, child evidence) refuses the whole call.
          const children = patches
            .filter((p, i) => Array.isArray(p.children) && p.children.length > 0 && !refusedPatch.has(stripped[i]))
            .map((p) => ({ row: p.id, changes: M.applyChildren(tx, mission, p.id, p.children!, o) }))
            .filter((c) => c.changes.length > 0)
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
          return { ...out, checkpoints, messages: posted, started, children }
        })
        const refused = r.results.filter((x) => !x.ok).map((x) => `${x.id} ${x.code}${x.noteSaved ? " (note saved)" : ""}`)
        // 1.3.8 row 60 (B7, N-12): one refusal line per refused patch of an accepted call (dry runs too), code only.
        for (const x of r.results) if (!x.ok) logRefusal(opts.log, "studio_mission_update_row", x.code ?? "?", { mission, row: x.id, agent: s.agentId })
        // 1.3.3 row 17 (MC-4, ruling 3): a patch refused inside an accepted call gets the same `corrected` or `fields`
        // as a refused call, for a call that holds that patch alone (the applied patches are not sent again).
        // 1.3.7 row 104: `children` is not a row-patch field either (a children-only patch has no result).
        const sent = patches.filter((p) => Object.keys(p).some((k) => k !== "id" && k !== "checkpoint" && k !== "children"))
        const fixes: string[] = []
        const results = r.results.map((x, i) => {
          const fix = x.ok || !sent[i] ? {} : patchCorrection(mission, str(a, "decision"), sent[i] as unknown as Record<string, unknown>, x.code ?? "", x.message ?? "")
          if (fix.corrected) fixes.push(`corrected (row ${x.id}, a call of its own): ${JSON.stringify(fix.corrected)}`)
          else if (fix.fields) fixes.push(`fields (row ${x.id}, in a call of its own): ${JSON.stringify(fix.fields)}`)
          // 1.3.7 row 101: the hint of a 1.3.7 patch refusal (PATCH_HINT_CODES), with its details clause when the result
          // carries details (row 146's merge refusal does; store patch refusals carry none yet).
          const hint = !x.ok && !fix.corrected && !fix.fields && PATCH_HINT_CODES.has(x.code ?? "") ? nextCall(x.code!, "studio_mission_update_row", (x as { details?: Record<string, unknown> }).details) : undefined
          if (hint !== undefined) fixes.push(`next (row ${x.id}): ${hint}`)
          return { ...x, ...(fix.corrected ? { corrected: fix.corrected } : {}), ...(fix.fields ? { fields: fix.fields } : {}), ...(hint !== undefined ? { next: hint } : {}) }
        })
        // 1.3.3 row 101 (row 66 request, ruling C25): a row closed with the awaiting-human marker says so on the text line too.
        const marks = r.results.flatMap((x) => (x.ok && x.message ? [x.message] : []))
        const started = r.started.length > 0 ? { rows: r.started, ...(unavailable !== undefined ? { unavailable } : {}) } : undefined
        // 1.3.7 row 104: A5 warnings of the rows added or set (data.planWarnings from the store) and the children moves.
        const extra = [...fixes, ...marks, ...(started ? knowledgeLines(started, mission) : []), ...planWarningLines(r.planWarnings ?? []), ...childLines(r.children)]
        const text = `mission ${mission}: rows changed ${r.changed.join(", ") || "-"}${refused.length > 0 ? `; refused ${refused.join(", ")}` : ""}; checkpoints ${r.checkpoints.length}; messages ${r.messages.length}; ready ${r.ready.join(", ") || "-"}${dryNote(a)}${extra.length > 0 ? `\n${extra.join("\n")}` : ""}`
        const { started: _started, children: kids, ...rest } = r
        return { text, data: { ...rest, results, dryRun: dry(a), ...(started ? { knowledge: started } : {}), ...(kids.length > 0 ? { children: kids } : {}) } }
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
      "Upsert a finding by id {id, severity, title, sourceRow, ownerRow?, status, decision?, evidence?} (§5.3): open needs ownerRow; accepted and deferred need a decision. Or item (B4 open item, not with finding): open {text, owner: row|owner, row?, finding?}, close {id, status: closed, note, decision?}; the person closes an owner item.",
      false,
      async (a, s) => {
        if (a.item !== undefined) return recordOpenItem(a, s)
        const r = await write(dry(a), (tx) => M.recordFinding(tx, a.mission as string, a.finding as never, writeOptions(a, s)))
        return { text: `finding ${r.id} is ${r.status}${dryNote(a)}`, data: { ...r, dryRun: dry(a) } }
      },
    ),
    tool(
      "studio_mission_export",
      "Export a mission to /docs",
      `Render the §9 Markdown files of a mission (blueprint, status, decisions, delegation trail, README of final files). write: true writes under <project>/docs/<mission>/ only, in numbered folders (01_identification .. 11_deliverables); a folder holding an older unnumbered export keeps it (folderLayout: legacy), nothing moved. An existing file is FILE_EXISTS unless overwrite (backup first in that folder's ${BACKUP_DIR_NAME}/; backupResidue counts them).`,
      false,
      async (a, s) => {
        const mission = a.mission as string
        requireMission(mission)
        if (!opts.exporter) throw new MissionToolError("EXPORT_NOT_AVAILABLE", "the /docs export renderer is not installed in this build (row 120)", { mission })
        const files = (Array.isArray(a.files) ? a.files : [...EXPORT_FILES]) as ExportFile[]
        // 1.3.7 row 66 (spec D SD-7, X-03; SEC x08): the mission's project folder when it is the session folder or inside
        // it (M1) and no older export sits only under the session folder; otherwise <session root>/docs/<mission>/.
        const base = exportBase(M.get(mission)?.mission.project?.dir, s.fileRoot, mission, nfs)
        // 1.2.7 row 28 (U-6, U1/Q3): new exports use the numbered folders; a folder that already holds a 1.2.6 export
        // (identification/02_structured_rows.md or decisions/decisions.md) and no 01_identification/ or 09_decisions/
        // keeps the legacy paths. Nothing is renamed, moved or deleted; the path guards below are unchanged.
        const legacyFiles = [LEGACY_EXPORT_PATHS.blueprint, LEGACY_EXPORT_PATHS.decisions]
        const numberedDirs = [path.dirname(EXPORT_PATHS.blueprint), path.dirname(EXPORT_PATHS.decisions)]
        const folderLayout: "numbered" | "legacy" =
          legacyFiles.some((p) => nfs.exists(path.join(base, p))) && !numberedDirs.some((d) => nfs.exists(path.join(base, d))) ? "legacy" : "numbered"
        const rendered = await opts.exporter({ mission, files, store, records: folderLayout === "legacy" ? LEGACY_EXPORT_PATHS : EXPORT_PATHS })
        const keyOf = new Map((Object.keys(EXPORT_PATHS) as ExportFileKey[]).map((k) => [EXPORT_PATHS[k] as string, k]))
        const all = rendered.map((f0) => {
          const k = keyOf.get(f0.path)
          const f = folderLayout === "legacy" && k ? { ...f0, path: LEGACY_EXPORT_PATHS[k] } : f0
          const rel = path.normalize(f.path)
          if (path.isAbsolute(rel) || rel.startsWith("..")) throw new MissionToolError("PATH_OUTSIDE_ROOT", "export path leaves docs/<mission>/", { path: f.path })
          const bytes = Buffer.from(f.markdown, "utf8")
          const sha256 = createHash("sha256").update(bytes).digest("hex")
          const abs = path.join(base, rel)
          return { key: k, path: path.relative(s.fileRoot, abs).split(path.sep).join("/"), abs, bytes: bytes.length, sha256, markdown: f.markdown, data: bytes }
        })
        // 1.3.7 row 66 (spec D X-06): a README.md without the marker line (or not a plain file) is the person's: skipped,
        // never written or backed up. A marked one is an export file like the others (FILE_EXISTS / .bak, SEC x09).
        const skipped = all.filter((f) => f.key === "readme" && handWrittenReadme(f.abs, nfs)).map((f) => EXPORT_PATHS.readme)
        const out = skipped.length > 0 ? all.filter((f) => f.key !== "readme") : all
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
        const skipNote = skipped.length > 0 ? `; ${EXPORT_PATHS.readme} is hand-written; final files are listed in status_tasks.md` : ""
        return {
          text: `${listed.length} files${a.write === true ? ` written under ${base}` : ` (not written; base ${base})`} (folders: ${folderLayout}): ${listed.map((f) => f.path).join(", ")}${bakNote}${skipNote}`,
          data: { files: listed, written: a.write === true, folderLayout, ...(skipped.length > 0 ? { skipped } : {}) },
        }
      },
    ),
    // 1.3.7 row 107 (spec B2 2.4, REC A-4): request_decision and answer_decision live in decision-tools.ts, spread at
    // their slots so MISSION_TOOL_NAMES order holds and studio_mission_place stays last.
    ...decisionTools({
      store,
      M,
      opts,
      nfs,
      now,
      tool,
      write,
      dry,
      dryNote,
      refuseUnattested,
      requireMission,
      writeOptions,
      placementIssues: (request, projectDir) => placementGroupIssues(request, projectDir, nfs),
    }).map((t) => (t.name === "studio_mission_request_decision" ? withApprovalOpenItems(t) : t)),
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
