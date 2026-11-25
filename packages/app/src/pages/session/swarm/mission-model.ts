// Mission control view model (row 129; masterplan/01_specs_mission_control_ui.md §5, §7, §9).
// Pure: mission JSON from the Studio host -> the HQ model the view draws. The view never re-derives.
// All mission text is agent-written; the view renders it as text only (§12).

// 1.2.7 U-2 (N7-018): the deliverables folder name; that module imports only types from here, so no runtime cycle.
import { MISSION_DELIVERABLES_DIR } from "./mission-deliverables-model"

// ── Wire types (§9.1). Restated from datum-studio/src/store/mission/types.ts; only the fields used here.

export type MissionStatus = "draft" | "approved" | "running" | "paused" | "done" | "cancelled"
export type RowStatus = "pending" | "running" | "needs-review" | "blocked" | "done" | "dropped"
export type Bilingual = { id: string; en: string }
export type StatusCounts = Record<RowStatus, number>

export type MissionListItemWire = {
  id: string
  title: string
  type: string
  status: MissionStatus
  progress: { done: number; total: number }
  openRequests: string[]
  updatedAt: string
  activityAt?: string // G2, row 126
}

export type MissionRowWire = {
  id: string
  phase: string
  title: string
  agent: string
  status: RowStatus
  note?: string
  /** 1.3.3 row 155 (S7): written by the host when a row closes with an unchecked figure label; the person clears it. */
  awaitingHumanCheck?: { checks?: string[]; since?: string; clearedBy?: string; clearedAt?: string }
  /** 1.3.7 row 95 (D2, SD I-04): the row's last store change, already inside `mission.rows`; absent from tests. */
  updatedAt?: string
}

export type DecisionRequestWire = {
  id: string
  question: string
  context?: string
  /** 1.2.8 row 46: `group`/`groupKind` on project-placement join/new options (N8-454, N8-149). */
  options: Array<{ id: string; label: string; consequence: string; group?: string; groupKind?: string }>
  recommended?: string
  blockingRows?: string[]
  /** 1.2.8 row 46 (N8-146): absent = an ordinary decision. */
  topic?: string
  /** 1.2.8 row 46b (N8-148): `project-tidy` only; `group: null` = the mission stays at the root. */
  proposal?: Array<{ mission: string; group: string | null; groupKind?: string }>
  status: "open" | "answered" | "withdrawn"
  createdAt: string
  closedAt?: string
  /**
   * 1.2.8 row 46 (SR8-05, N8-461): `attested` absent for answers recorded before 1.2.8.
   * 1.3.7 row 150 (B8, spec B2 2.2 rule 5): `via: "chat"` = answered from the person's chat words; `message` = that
   * chat message id (host `chat_message_id`). Both absent from a 1.3.6 host.
   */
  answer?: { option: string; by: "user" | "controller"; decision: string; via?: string; attested?: boolean; message?: string }
  /** 1.3.7 row 150 (B8, host `superseded_by`): the request that replaced this withdrawn one; absent from a 1.3.6 host. */
  supersededBy?: string
}

/**
 * 1.3.7 row 150 (B8, SEC R-01; host `MissionDecision`): only the fields read here. `provenance: "chat"` = a person
 * decision stored from verified chat words (unattested); absent = attested person, controller, or a 1.3.6 store.
 */
type MissionDecisionWire = { id: string; by: string; text: string; provenance?: string }
/** 1.3.7 row 152 (B3): one reopen as the host sends it (`message` = chat message id of a chat-proved reopen). */
type MissionExtensionWire = {
  seq: number
  kind: string
  decision: string
  reason: string
  targetRev?: string
  message?: string
  outcome: string
  openedAt: string
  closedAt?: string
}

/** 1.3.7 row 150 (B8, OQ-18; i18n row 34): the label row 112 shows on a feed line answered in chat. */
export const FROM_CHAT_KEY = "session.mission.decision.fromChat" as const

export type MissionMessageWire = {
  seq: number
  at: string
  from: "controller" | "agent" | "owner"
  to: "controller" | "agent" | "owner"
  kind: "report" | "instruction" | "question"
  text: string
  row?: string
}

export type DeliverableOutputWire = {
  fileId: string
  format: "DOCX" | "PDF" | "HTML" | "SVG" | "PNG"
  role: "PRIMARY" | "FIGURE"
  finalFileName: string
  /** Row 165D (F56-2): the DATUM title name the file is delivered under; absent/null from an older host. */
  fileName?: string | null
  verified: boolean
}

export type DeliverableWire = {
  documentId: string
  title: string
  docKey: string | null
  rowId?: string
  docRev: string
  /** Row 173: the current revision number and the document's last change (host G1 sends both; absent from tests). */
  revisionNo?: number
  updatedAt?: string
  /** Row 136b (C151, M5): computed by the host from the store's one rule; absent (older host) = false. */
  verified?: boolean
  /** Row 136b: spec output verification §7.2 Final, the same rule as the row done gate; absent = false. */
  final?: boolean
  outputs: DeliverableOutputWire[]
  /** 1.3.3 row 71/72 (MC-8): the host found project copies in <project>/deliverables/<mission>/; absent (older host) = none. */
  hasProjectCopy?: boolean
  /** 1.3.3 row 71/72: newest revision first, then PDF, DOCX, HTML; only with `hasProjectCopy`. */
  projectFiles?: ProjectFileWire[]
}

/** 1.3.3 row 71 (host `ProjectFileWire`): one copy of a deliverable in the mission's project folder. */
export type ProjectFileWire = {
  /** project-relative, `/` separators: `deliverables/<mission id>/<name>` */
  path: string
  /** the disk path the host built from the mission's project folder; absent when the stored path would leave it */
  absolutePath?: string
  format: string
  /** revision letter */
  docRev?: string
  /** Studio revision number */
  revisionNo?: number
  sha256: string
  /** the highest Studio revision of the document */
  latest: boolean
  /** the file exists in the project folder now */
  present: boolean
  /** present, re-hashed on this read, bytes differ from Studio's copy (host row 123-D) */
  changed?: true
  /** present but not re-hashed (too large or unreadable): not proven intact (host row 123-D) */
  unchecked?: true
}

export type MissionDerivedWire = {
  phases: Array<{ id: string; name: Bilingual; order: number; rows: string[]; counts: StatusCounts }>
  waves: Array<{ wave: number; rows: string[] }>
  progress: { done: number; total: number }
  /** 1.3.7 row 95: `at` (host RowCheckpoint) feeds the heartbeat fallback (SD I-04). */
  checkpoints: Record<string, { n: number; m: number; at?: string }>
  /**
   * 1.3.7 row 95 (D2; host rows 61/92, RC-7): all absent from a 1.3.6 host, which then renders as before.
   * `waitingForPerson` = the store rule; `rowActivity` = last activity per running row (UTC instant);
   * `flags.stuckRunning` = running rows quiet for longer than the store's STUCK_RUNNING_MS.
   */
  waitingForPerson?: boolean
  rowActivity?: Record<string, string>
  flags?: { fastClose?: string[]; stuckRunning?: string[]; unproven?: string[] }
  /** Row 188/197: who approved, as the host computed it (absent before approval or from an older host). */
  approval?: { decision: string; by: string; autonomous: boolean; label: string }
  /** Row 88 (1.2.6 MC-09, host row 87): rows added (and dropped) after approval; absent from an older host. */
  drift?: {
    count: number
    rows: Array<{ row: string; timeCreated: string; decision: string | null }>
    dropped: Array<{ row: string; timeDropped: string; decision: string | null }>
    /**
     * 1.2.10 row 50 (AC-P3c; host row 49): one entry per row change after approval (field names, never shown values);
     * absent from an older host. The app reads only `row`; `changes` values are never rendered (S10-31).
     */
    changed?: Array<{ row: string; timeChanged: string; decision: string | null; fields: string[]; changes?: unknown[] }>
  }
}

export type MissionGetWire = {
  mission: {
    id: string
    title: string
    type: string
    status: MissionStatus
    rows: MissionRowWire[]
    /** 1.2.8 row 46: the linked sessions (host SessionLink); absent from tests and older callers. */
    sessions?: Array<{ client: string; ref: string }>
    /** 1.2.8 row 46b: the mission's project folder (host `project.dir`); absent from tests and older callers. */
    project?: { dir?: string }
    /** 1.3.7 row 150 (B8): the mission's decisions as the host's MissionDoc sends them; absent from tests. */
    decisions?: MissionDecisionWire[]
    /** 1.3.7 row 152 (B3, SEC R-11): every reopen of the mission (host MissionExtensionRecord); absent before 1.3.7. */
    extensions?: MissionExtensionWire[]
  }
  derived: MissionDerivedWire
  requests?: DecisionRequestWire[]
  messages?: MissionMessageWire[]
  deliverables?: DeliverableWire[]
  /**
   * 1.3.7 G-10c (spec G §7, register §6; host G-10a, desktop wire G-10b): the project database summary. Absent when the
   * project has no database file; `{unavailable}` when the host could not read it within its budget.
   */
  data?: MissionDataSummaryWire
}

/** 1.3.7 G-10c: `studio_mission_get` `data` as G-10a sends it (register §6); every field optional on the wire. */
export type MissionDataSummaryWire = {
  sources?: number
  entities?: number
  rows?: number
  concepts?: number
  openConflicts?: number
  unmappedColumns?: number
  unavailable?: unknown
}

// ── View model (§9.2)

export type MissionAgentStatus = "running" | "review" | "issue" | "blocked" | "done" | "waiting"
export type MissionFamily = "plan" | "research" | "build" | "verify" | "ship"
export type MissionTool = "hub" | "code" | "lens" | "chart" | "shield" | "check" | "send" | "chat" | "grid" | "pen" | "flask"
export type DeliverableStatus = "draft" | "review" | "final"
export type DeliverableFormat = "PDF" | "DOCX" | "HTML"

/** 1.3.7 row 95 (SD N-03): `requests` = the list item's open request ids (for the D1 alert edges, row 80). */
export type MissionOption = {
  id: string
  title: string
  type: string
  status: MissionStatus
  pct: number
  openDecisions: number
  requests?: string[]
}
export type MissionPhaseVM = {
  id: string
  name: string
  order: number
  family: MissionFamily
  rows: string[]
  done: number
  total: number
  live: boolean
  allDone: boolean
}
export type MissionAgentVM = {
  rowId: string
  title: string
  agent: string
  family: MissionFamily
  tool: MissionTool
  status: MissionAgentStatus
  phase: string
  wave: number | null
  checkpoint: { n: number; m: number } | null
  note?: string
  heldBy: string[]
  deliverableId?: string
  /** 1.3.3 row 155 (S7): present only while the row awaits a person's label check. `figures` come from the open
   * label-check request (the row field holds no figures); `requestId` only when that request is the card shown. */
  awaitingCheck?: { figures: string[]; requestId?: string }
  /**
   * 1.3.7 row 95 (D2, SD I-04/I-05, RC-7): running rows only, when a time is known. `at` = host `rowActivity[row]`,
   * else the newer of the row's `updatedAt` and its checkpoint `at`; `stale` = the host lists the row in
   * `flags.stuckRunning` (warning tone). The view shows `session.mission.row.lastActivity` with the age.
   */
  activity?: { at: string; stale: boolean }
}

function activityOf(row: MissionRowWire, derived: MissionDerivedWire): { activity?: NonNullable<MissionAgentVM["activity"]> } {
  if (row.status !== "running") return {}
  const sent = derived.rowActivity?.[row.id]
  const at =
    typeof sent === "string" && Number.isFinite(Date.parse(sent))
      ? sent
      : [row.updatedAt, derived.checkpoints[row.id]?.at]
          .filter((t): t is string => typeof t === "string" && Number.isFinite(Date.parse(t)))
          .sort((a, b) => Date.parse(b) - Date.parse(a))[0]
  if (!at) return {}
  return { activity: { at, stale: derived.flags?.stuckRunning?.includes(row.id) === true } }
}

/** 1.3.7 row 95: milliseconds since `activity.at` (never negative, so a clock skew reads as "now"). */
export function activityAgeMs(activity: { at: string }, now: number) {
  return Math.max(0, now - Date.parse(activity.at))
}

function awaitingCheckOf(
  row: MissionRowWire,
  open: DecisionRequestWire[],
  shownRequestId: string | undefined,
): { awaitingCheck?: NonNullable<MissionAgentVM["awaitingCheck"]> } {
  const mark = row.awaitingHumanCheck
  if (!mark || mark.clearedBy || mark.clearedAt) return {}
  const req = open.find((r) => labelCheckFigures(r, row.id))
  return {
    awaitingCheck: {
      figures: req ? labelCheckFigures(req, row.id)! : [],
      ...(req && req.id === shownRequestId ? { requestId: req.id } : {}),
    },
  }
}

const LABELS_LINE =/^labels_verified row=(\S+) document=\S+ revision=\d+ figures=(\S+)$/
/** Figures named by an open label-check request for this row (the host's one-line context grammar), else none. */
/** @internal test seam */
export function labelCheckFigures(req: { context?: string; status: string }, rowId: string): string[] | undefined {
  if (req.status !== "open") return undefined
  const m = LABELS_LINE.exec((req.context ?? "").trim())
  return m && m[1] === rowId ? m[2].split(",") : undefined
}
export type MissionWaveVM = { wave: number; done: number; total: number; tone: "done" | "issue" | "run" }
export type MissionDecisionVM = {
  id: string
  question: string
  context?: string
  options: Array<{ id: string; label: string; consequence: string; recommended: boolean; group?: string; groupKind?: string }>
  /** 1.3.3 row 73: the rows the request blocks, as sent; the card shows the links of their deliverables. */
  blockingRows?: string[]
  /** 1.2.8 row 46: "project-placement" renders the placement card (01d §4). */
  topic?: string
  /** 1.2.8 row 46b: the tidy list lines of a "project-tidy" request (01d §5). */
  proposal?: Array<{ mission: string; group: string | null; groupKind?: string }>
}
export type MissionFeedLine = {
  key: string
  from: "owner" | "controller" | "agent"
  to: "owner" | "controller" | "agent"
  agent?: string
  row?: string
  text: string
  at: string
  local?: true
  /** 1.2.8 row 46 (SR8-05, N8-462): a by-user answer the host recorded from a session that is not attested. */
  unattested?: true
  /**
   * 1.3.7 row 150 (B8, SEC R-09): the answer came from the person's chat words (`answer.via === "chat"` or the
   * decision's `provenance === "chat"`). Row 112 shows FROM_CHAT_KEY and `quote` as plain text. `quote` = the stored
   * decision text (it holds the verbatim quote), only when the host sent that decision.
   */
  fromChat?: true
  quote?: string
  /**
   * 1.3.7 row 152 (B3, SEC R-11): the person reopened the done mission with their chat words. The view shows
   * `session.mission.extension.reopenedFromChat` with `quote` (the words) as plain text.
   */
  reopened?: true
}
export type MissionDeliverableVM = {
  documentId: string
  title: string
  rowId?: string
  rowTitle?: string
  docRev: string
  formats: DeliverableFormat[]
  status: DeliverableStatus
  verified: boolean
  /** Row 165D: `fileName` = the delivered DATUM title name when the host sent a plain one. */
  files: Array<{ format: DeliverableFormat; finalFileName: string; fileName?: string }>
  projectPath: string | null
  /** 1.3.3 row 72 (MC-8): the host's project copies as sent (row 71); absent = no copy. Shaped for the view by
   * mission-deliverables-model.ts `deliverableLinks`, which is the only place that decides what opens. */
  projectFiles?: ProjectFileWire[]
  /**
   * 1.2.7 U-2 (N7-123, C10): "studio" = a Studio deliverable; "folder" = a file in docs/<m>/11_deliverables/ that no
   * Studio output claims (no status badge, not counted in n/m final). Absent (older callers) = studio.
   */
  origin?: "studio" | "folder"
}
export type MissionVM = {
  id: string
  title: string
  type: string
  status: MissionStatus
  progress: { done: number; total: number; pct: number }
  held: number
  phases: MissionPhaseVM[]
  layout: "radial" | "lanes"
  agents: Record<string, MissionAgentVM>
  waves: MissionWaveVM[]
  decision: MissionDecisionVM | null
  openDecisions: number
  /** 1.2.8 row 46: Swarm sessions linked to the mission (join/new wait while one of them is busy, 01d §4). */
  sessions?: string[]
  /**
   * 1.2.8 row 46b (C98): the person chose join/new for a placement in Mission Control (by user, attested) but the
   * mission is not in that group: the move did not finish and can be retried from the card.
   */
  unplaced?: { id: string; option: string; group: string; groupKind?: string }
  feed: MissionFeedLine[]
  deliverables: MissionDeliverableVM[]
  finalCount: number
  /** Row 197 (S194-03): true when the agent approved its own mission in Swarm's autonomous mode (host derived.approval). */
  selfApproved: boolean
  /**
   * Row 88 (MC-09): added/dropped row counts after approval, taken as the host sent them (absent = no drift known).
   * 1.2.10 row 50 (AC-P3c): `changed` = distinct rows changed after approval (0 from an older host).
   */
  drift?: { count: number; dropped: number; changed: number }
  /** 1.3.7 row 95 (D2, RC-7): present only when the host sent `derived.waitingForPerson: true`. */
  waitingForPerson?: true
  /** 1.3.7 G-10c: the Mission Control data line; present only with a readable project database (missionDataLine). */
  data?: MissionDataLine
}

// ── Tables (§5.3, §5.4)

const FAMILY_BY_PHASE: Record<string, MissionFamily> = {
  identification: "plan",
  diagnose: "plan",
  brief: "plan",
  research: "research",
  reproduce: "research",
  implementation: "build",
  synthesis: "build",
  fix: "build",
  draft: "build",
  verification: "verify",
  verify: "verify",
  review: "verify",
  release: "ship",
  report: "ship",
  publish: "ship",
}

const LOOK_BY_AGENT: Record<string, [MissionFamily, MissionTool]> = {
  "request-translator": ["plan", "chat"],
  "task-architect": ["plan", "grid"],
  explore: ["research", "lens"],
  "data-collector": ["research", "lens"],
  "data-analyst": ["research", "chart"],
  "coder-execution": ["build", "code"],
  "document-writer": ["build", "pen"],
  "security-review": ["verify", "shield"],
  verifier: ["verify", "check"],
  "test-expert": ["verify", "flask"],
  "document-reviewer": ["verify", "check"],
  "git-specialist": ["ship", "send"],
  "pm-writer": ["ship", "send"],
}

/** Feed entries kept, newest first (1.2.7 U-4, N7-030): equals MISSION_MESSAGES_TAIL (N7-031), the schema maximum. */
export const FEED_SIZE = 50
/** Feed entries visible before the list scrolls (1.2.7 U-4, N7-029; R-5: entries, each two text lines). */
export const FEED_VISIBLE_ROWS = 10
export const WAVES_SHOWN = 4
const ROW_KEY = /^row-([1-9][0-9]{0,3}[a-z]?)-(.+)$/
// finalFileName must be a plain file name before it becomes part of a project path (§12).
const PLAIN_NAME = /^[^/\\\u0000-\u001f]+$/
const FORMAT_ORDER: DeliverableFormat[] = ["PDF", "DOCX", "HTML"]
const CLICK_ORDER: DeliverableFormat[] = ["PDF", "HTML", "DOCX"]

export function phaseFamily(id: string, order: number, count: number): MissionFamily {
  const known = FAMILY_BY_PHASE[id]
  if (known) return known
  if (order <= 1) return "plan"
  if (order >= count) return "ship"
  return "build"
}

export function agentLook(agent: string, phaseFamilyOf: MissionFamily): { family: MissionFamily; tool: MissionTool } {
  const look = LOOK_BY_AGENT[agent]
  if (look) return { family: look[0], tool: look[1] }
  return { family: phaseFamilyOf, tool: "hub" }
}

/** §5.1. `held` = open request ids whose blockingRows list this row. Dropped rows are not shown (undefined). */
export function agentStatus(status: RowStatus, held: string[]): MissionAgentStatus | undefined {
  if (status === "running") return "running"
  if (status === "needs-review") return "review"
  if (status === "blocked") return "issue"
  if (status === "done") return "done"
  if (status === "pending") return held.length > 0 ? "blocked" : "waiting"
  return undefined
}

export function rowIdOfKey(docKey: string | null | undefined) {
  if (!docKey) return undefined
  return ROW_KEY.exec(docKey)?.[1]
}

export function pct(done: number, total: number) {
  return total > 0 ? Math.round((done / total) * 100) : 0
}

export function missionOptions(items: MissionListItemWire[]): MissionOption[] {
  return items.map((item) => ({
    id: item.id,
    title: item.title,
    type: item.type,
    status: item.status,
    pct: pct(item.progress.done, item.progress.total),
    openDecisions: item.openRequests.length,
    requests: [...item.openRequests],
  }))
}

/** §4.1: keep the current choice while it is listed; else the first running mission; else the first. */
export function pickSelected(items: Array<{ id: string; status: MissionStatus }>, current: string | undefined) {
  if (current && items.some((item) => item.id === current)) return current
  return (items.find((item) => item.status === "running") ?? items[0])?.id
}

function deliverableVM(
  wire: DeliverableWire,
  missionId: string,
  rows: Map<string, MissionRowWire>,
  present: Set<string>,
  delivered: Set<string>,
): MissionDeliverableVM {
  const rowId = wire.rowId ?? rowIdOfKey(wire.docKey)
  const row = rowId ? rows.get(rowId) : undefined
  const primary = wire.outputs.filter(
    (out): out is DeliverableOutputWire & { format: DeliverableFormat } =>
      out.role === "PRIMARY" && (FORMAT_ORDER as string[]).includes(out.format),
  )
  // Newest first per format (row 126): the first output of a format is the current one.
  const byFormat = new Map<DeliverableFormat, DeliverableOutputWire>()
  for (const out of primary) if (!byFormat.has(out.format)) byFormat.set(out.format, out)
  // Row 136b (M5): shown as the host computed them (store rule), never re-derived from the outputs here.
  const verified = wire.verified === true
  const rowStatus = row?.status
  const status: DeliverableStatus =
    wire.final === true && rowStatus === "done" ? "final" : rowStatus === "needs-review" || verified ? "review" : "draft"
  const files = CLICK_ORDER.flatMap((format) => {
    const out = byFormat.get(format)
    if (!out || !PLAIN_NAME.test(out.finalFileName)) return []
    // Row 165D (F56-2): the delivered DATUM title name, when the host sent one that is a plain, safe name.
    const datum = typeof out.fileName === "string" && PLAIN_NAME.test(out.fileName) && out.fileName !== "." && out.fileName !== ".." ? out.fileName : undefined
    return [{ format, finalFileName: out.finalFileName, ...(datum ? { fileName: datum } : {}) }]
  })
  // The file in the project carries the DATUM name (studio_file_verify since row 165D) or, from older downloads, the
  // C51 final name; the DATUM name is preferred. 1.2.7 U-2: docs/<m>/11_deliverables/ (numbered export, row 28) first,
  // then the legacy flat docs/<m>/.
  const hitIn = (names: Set<string>) =>
    files
      .map((file) => (file.fileName && names.has(file.fileName) ? file.fileName : names.has(file.finalFileName) ? file.finalFileName : undefined))
      .find((name): name is string => name !== undefined)
  const inFolder = hitIn(delivered)
  const flat = inFolder ? undefined : hitIn(present)
  return {
    documentId: wire.documentId,
    title: wire.title,
    rowId: row ? rowId : undefined,
    rowTitle: row?.title,
    docRev: wire.docRev,
    formats: FORMAT_ORDER.filter((format) => byFormat.has(format)),
    status,
    verified,
    files,
    projectPath: inFolder
      ? `docs/${missionId}/${MISSION_DELIVERABLES_DIR}/${inFolder}`
      : flat
        ? `docs/${missionId}/${flat}`
        : null,
    origin: "studio",
    ...(wire.hasProjectCopy === true && Array.isArray(wire.projectFiles) ? { projectFiles: wire.projectFiles } : {}),
  }
}

/**
 * 1.2.7 U-2 (C10, N7-123): the files in docs/<m>/11_deliverables/ that no Studio output of this mission claims, one
 * line each, sorted by name. Hidden files and unsafe names are skipped. Name = file name; the tile and the open rule
 * come from the final extension (mission-deliverables-model.ts); no status, never verified, never final.
 */
function folderDeliverables(missionId: string, wires: DeliverableWire[], delivered: Set<string>): MissionDeliverableVM[] {
  const claimed = new Set<string>()
  for (const wire of wires)
    for (const out of wire.outputs) {
      claimed.add(out.finalFileName)
      if (typeof out.fileName === "string") claimed.add(out.fileName)
    }
  // 1.3.7 row 95 (SD A-03): a recorded project copy in this folder (any revision) is already a Studio line.
  const folder = `docs/${missionId}/${MISSION_DELIVERABLES_DIR}/`
  for (const wire of wires)
    for (const file of wire.projectFiles ?? [])
      if (typeof file.path === "string" && file.path.startsWith(folder)) claimed.add(file.path.slice(folder.length))
  return [...delivered]
    .filter((name) => PLAIN_NAME.test(name) && !name.startsWith(".") && !claimed.has(name))
    .sort((a, b) => a.localeCompare(b))
    .map((name) => ({
      documentId: `folder:${name}`,
      title: name,
      docRev: "",
      formats: [],
      status: "draft",
      verified: false,
      files: [],
      projectPath: `docs/${missionId}/${MISSION_DELIVERABLES_DIR}/${name}`,
      origin: "folder",
    }))
}

/**
 * Row 173 (F146b-2): one deliverable per linked row. A row can hold several Studio documents (a first build the agent
 * abandoned, then a new document under another docKey); the row's deliverable is its verified document, else its newest
 * (updatedAt, then revisionNo, then the host order, which is newest first). Documents without a row link all stay.
 * The host's verified/final values are used as sent (row 136b), never re-derived.
 */
export function rowDeliverables(wires: DeliverableWire[]): DeliverableWire[] {
  const rowOf = (w: DeliverableWire) => w.rowId ?? rowIdOfKey(w.docKey)
  const better = (a: DeliverableWire, b: DeliverableWire) => {
    if ((a.verified === true) !== (b.verified === true)) return a.verified === true
    const at = timeOf(a.updatedAt) - timeOf(b.updatedAt)
    if (at !== 0) return at > 0
    return (a.revisionNo ?? 0) > (b.revisionNo ?? 0)
  }
  const chosen = new Map<string, DeliverableWire>()
  for (const w of wires) {
    const id = rowOf(w)
    if (!id) continue
    const held = chosen.get(id)
    if (!held || better(w, held)) chosen.set(id, w)
  }
  return wires.filter((w) => {
    const id = rowOf(w)
    return !id || chosen.get(id) === w
  })
}

function timeOf(value: string | undefined) {
  const ms = value ? Date.parse(value) : NaN
  return Number.isFinite(ms) ? ms : 0
}

/**
 * §5-§7: the whole HQ model for one `studio_mission_get` answer. `present` = file names found in docs/<mission>/;
 * `delivered` (1.2.7 U-2) = names found in docs/<mission>/11_deliverables/.
 */
export function buildMission(
  get: MissionGetWire,
  lang: "en" | "id",
  present: Set<string> = new Set(),
  delivered: Set<string> = new Set(),
): MissionVM {
  const { mission, derived } = get
  const dataLine = missionDataLine(get.data)
  const requests = get.requests ?? []
  // 1.3.7 row 150 (B8): a superseded request is never waiting, even if a poll caught it before its status changed.
  const open = requests.filter((req) => req.status === "open" && typeof req.supersededBy !== "string")
  const rows = new Map(mission.rows.map((row) => [row.id, row]))
  const shown = mission.rows.filter((row) => row.status !== "dropped")

  const waveOf = new Map<string, number>()
  for (const wave of derived.waves) for (const id of wave.rows) waveOf.set(id, wave.wave)

  const phaseDefs = [...derived.phases].sort((a, b) => a.order - b.order)
  const phaseFamilyById = new Map(phaseDefs.map((p, i) => [p.id, phaseFamily(p.id, i + 1, phaseDefs.length)]))

  const deliverables = [
    ...rowDeliverables(get.deliverables ?? []).map((d) => deliverableVM(d, mission.id, rows, present, delivered)),
    ...folderDeliverables(mission.id, get.deliverables ?? [], delivered),
  ]

  const agents: Record<string, MissionAgentVM> = {}
  const shownRequestId = [...open].sort((a, b) => timeOf(a.createdAt) - timeOf(b.createdAt))[0]?.id
  for (const row of shown) {
    const heldBy = open.filter((req) => req.blockingRows?.includes(row.id)).map((req) => req.id)
    const status = agentStatus(row.status, heldBy)
    if (!status) continue
    const look = agentLook(row.agent, phaseFamilyById.get(row.phase) ?? "build")
    const checkpoint = derived.checkpoints[row.id]
    agents[row.id] = {
      rowId: row.id,
      title: row.title,
      agent: row.agent,
      family: look.family,
      tool: look.tool,
      status,
      phase: row.phase,
      wave: waveOf.get(row.id) ?? null,
      checkpoint: checkpoint ? { n: checkpoint.n, m: checkpoint.m } : null,
      note: row.note,
      heldBy: status === "blocked" ? heldBy : [],
      deliverableId: deliverables.find((d) => d.rowId === row.id)?.documentId,
      ...(awaitingCheckOf(row, open, shownRequestId)),
      ...activityOf(row, derived),
    }
  }

  const phases: MissionPhaseVM[] = phaseDefs.map((p) => {
    const ids = shown.filter((row) => row.phase === p.id).map((row) => row.id)
    const done = ids.filter((id) => agents[id]?.status === "done").length
    return {
      id: p.id,
      name: (lang === "id" ? p.name.id : p.name.en) || p.name.en || p.id,
      order: p.order,
      family: phaseFamilyById.get(p.id) ?? "build",
      rows: ids,
      done,
      total: ids.length,
      live: ids.some((id) => ["running", "review", "issue"].includes(agents[id]?.status ?? "")),
      allDone: ids.length > 0 && done === ids.length,
    }
  })

  const waveVMs: MissionWaveVM[] = derived.waves
    .map((wave) => {
      const ids = wave.rows.filter((id) => agents[id])
      const done = ids.filter((id) => agents[id].status === "done").length
      const tone: MissionWaveVM["tone"] =
        ids.length > 0 && done === ids.length ? "done" : ids.some((id) => agents[id].status === "issue") ? "issue" : "run"
      return { wave: wave.wave, done, total: ids.length, tone }
    })
    .filter((wave) => wave.total > 0)
    .sort((a, b) => a.wave - b.wave)
  const firstOpen = waveVMs.findIndex((wave) => wave.done < wave.total)
  const start = firstOpen >= 0 ? firstOpen : Math.max(0, waveVMs.length - WAVES_SHOWN)
  const waves = waveVMs.slice(start, start + WAVES_SHOWN)

  const oldestOpen = [...open].sort((a, b) => timeOf(a.createdAt) - timeOf(b.createdAt))[0]
  const decision: MissionDecisionVM | null = oldestOpen
    ? {
        id: oldestOpen.id,
        question: oldestOpen.question,
        context: oldestOpen.context,
        options: oldestOpen.options.map((opt) => ({
          id: opt.id,
          label: opt.label,
          consequence: opt.consequence,
          recommended: opt.id === oldestOpen.recommended,
          ...(opt.group === undefined ? {} : { group: opt.group }),
          ...(opt.groupKind === undefined ? {} : { groupKind: opt.groupKind }),
        })),
        ...(Array.isArray(oldestOpen.blockingRows) ? { blockingRows: oldestOpen.blockingRows.filter((r) => typeof r === "string") } : {}),
        ...(oldestOpen.topic === undefined ? {} : { topic: oldestOpen.topic }),
        ...(Array.isArray(oldestOpen.proposal) ? { proposal: oldestOpen.proposal } : {}),
      }
    : null

  // 1.2.8 row 46b (C98): the latest person-answered placement whose group is not the mission's folder (yet).
  const projectDir = typeof mission.project?.dir === "string" ? mission.project.dir : undefined
  const lastPlacement = requests
    .filter((req) => req.status === "answered" && req.topic === "project-placement" && req.answer)
    .sort((a, b) => timeOf(b.closedAt) - timeOf(a.closedAt))[0]
  const placedOption =
    lastPlacement?.answer?.by === "user" && lastPlacement.answer.attested === true && ["join", "new"].includes(lastPlacement.answer.option)
      ? lastPlacement.options.find((opt) => opt.id === lastPlacement.answer?.option)
      : undefined
  const unplaced =
    lastPlacement && placedOption && typeof placedOption.group === "string" && projectDir !== undefined &&
    projectDir.split("/").pop() !== placedOption.group
      ? {
          id: lastPlacement.id,
          option: placedOption.id,
          group: placedOption.group,
          ...(placedOption.groupKind === undefined ? {} : { groupKind: placedOption.groupKind }),
        }
      : undefined

  const answeredReqs = requests
    .filter((req) => req.status === "answered" && req.answer)
    .sort((a, b) => timeOf(a.closedAt) - timeOf(b.closedAt))
  const labelOf = (req: DecisionRequestWire) =>
    req.options.find((opt) => opt.id === req.answer?.option)?.label ?? req.answer?.option ?? ""
  // 1.3.7 row 150 (B8): chat-answered lines carry the flag and the decision text (the quote), never re-worded here.
  const decisionsById = new Map((Array.isArray(mission.decisions) ? mission.decisions : []).map((d) => [d.id, d]))
  const chatOf = (req: DecisionRequestWire): Pick<MissionFeedLine, "fromChat" | "quote"> => {
    const made = req.answer ? decisionsById.get(req.answer.decision) : undefined
    if (req.answer?.via !== "chat" && made?.provenance !== "chat") return {}
    return { fromChat: true, ...(typeof made?.text === "string" ? { quote: made.text } : {}) }
  }
  // 1.3.7 row 152 (B3, SEC R-11): a reopen proved by the person's chat words (message id, or the U<n> decision's
  // provenance) is a feed line, so the person sees it. The host stores `Person asked to <kind> the mission: "<words>"`
  // (mission-extend.ts reopen); the words are taken out of that form, any other text is shown whole. Attested reopens
  // are the person's own Mission Control action and get no line here.
  const reopenedLines: MissionFeedLine[] = (Array.isArray(mission.extensions) ? mission.extensions : []).flatMap((ext) => {
    const made = decisionsById.get(ext.decision)
    if (typeof ext.message !== "string" && made?.provenance !== "chat") return []
    const head = `Person asked to ${ext.kind} the mission: "`
    const text = typeof made?.text === "string" ? made.text : undefined
    const quote = text && text.startsWith(head) && text.endsWith('"') && text.length > head.length ? text.slice(head.length, -1) : text
    return [
      {
        key: `x${ext.seq}`,
        from: "owner" as const,
        to: "controller" as const,
        text: quote ?? "",
        at: ext.openedAt,
        reopened: true as const,
        ...(quote !== undefined ? { quote } : {}),
      },
    ]
  })

  // Messages in write order (seq) first, so the stable time sort below keeps "written last shows first" when several
  // messages share one time (one store job, 1.2.7 row 58a F-1) whatever order the wire sent them in.
  const feed: MissionFeedLine[] = [
    ...[...(get.messages ?? [])].sort((a, b) => a.seq - b.seq).map((msg) => ({
      key: `m${msg.seq}`,
      from: msg.from,
      to: msg.to,
      agent: msg.from === "agent" && msg.row ? rows.get(msg.row)?.agent : undefined,
      row: msg.row,
      text: msg.text,
      at: msg.at,
    })),
    ...answeredReqs.map((req) => ({
      key: `a${req.id}`,
      from: "owner" as const,
      to: "controller" as const,
      text: `${req.id}: ${labelOf(req)}`,
      at: req.closedAt ?? req.createdAt,
      // C67: the label only when the host says explicitly that the session was not attested.
      ...(req.answer?.by === "user" && req.answer.attested === false ? { unattested: true as const } : {}),
      ...chatOf(req),
    })),
    ...reopenedLines,
  ]
    .sort((a, b) => timeOf(a.at) - timeOf(b.at))
    .slice(-FEED_SIZE)
    .reverse() // newest first (1.2.7 U-4)

  const held = Object.values(agents).filter((a) => a.status === "issue" || a.status === "blocked").length
  const { done, total } = derived.progress

  return {
    id: mission.id,
    title: mission.title,
    type: mission.type,
    status: mission.status,
    progress: { done, total, pct: pct(done, total) },
    held,
    phases,
    layout: phases.length === 4 || phases.length === 5 ? "radial" : "lanes",
    agents,
    waves,
    decision,
    openDecisions: open.length,
    sessions: (mission.sessions ?? []).filter((link) => link?.client === "swarm" && typeof link.ref === "string").map((link) => link.ref),
    ...(unplaced ? { unplaced } : {}),
    feed,
    deliverables,
    finalCount: deliverables.filter((d) => d.status === "final").length,
    // Taken as sent; the host's DB CHECK keeps autonomous to by: controller.
    selfApproved: derived.approval?.autonomous === true && mission.status !== "draft",
    drift: {
      count: derived.drift?.count ?? 0,
      dropped: derived.drift?.dropped.length ?? 0,
      changed: new Set((derived.drift?.changed ?? []).map((entry) => entry.row)).size,
    },
    ...(derived.waitingForPerson === true ? { waitingForPerson: true as const } : {}),
    ...(dataLine ? { data: dataLine } : {}),
  }
}

/** §5.6 "What's blocking?": issue rows with their note, blocked rows with the requests holding them. Empty = nothing held. */
export function blockingSummary(model: MissionVM): string[] {
  return Object.values(model.agents).flatMap((a) => {
    if (a.status === "issue") return [a.note ? `${a.rowId} ${a.title} (${a.note})` : `${a.rowId} ${a.title}`]
    if (a.status === "blocked") return [`${a.rowId} ${a.title} (${a.heldBy.join(", ")})`]
    return []
  })
}

/**
 * Row 190 (decision L48): the one compact status line Mission Control shows under its header when the selected mission
 * is not moving. A draft or approved-but-not-running mission showed only "0%", which read as broken; a paused one gets
 * a similar line. An open decision request keeps the decision card the focus, so no line then. Progress math unchanged.
 * Row 197 (S194-03): "notStarted" is a draft (not approved); an approved mission that has not started gets its own line,
 * so the line never says "not approved" about an approved mission.
 * 1.3.7 row 95 (D2, SD I-03, RC-7): a running mission the host marks `waitingForPerson` with no open decision (the
 * awaiting-check case) says "waitingForYou"; with open decisions the card stays the focus, as before.
 */
export type MissionStatusLine = "notStarted" | "approvedNotStarted" | "paused" | "waitingForYou"
export function missionStatusLine(
  model: Pick<MissionVM, "status" | "openDecisions" | "waitingForPerson">,
): MissionStatusLine | null {
  if (model.openDecisions > 0) return null
  if (model.status === "draft") return "notStarted"
  if (model.status === "approved") return "approvedNotStarted"
  if (model.status === "paused") return "paused"
  if (model.status === "running" && model.waitingForPerson === true) return "waitingForYou"
  return null
}

/**
 * Row 88 (1.2.6 MC-09, keep-UI-simple): the one drift line next to the status line, only when steps were added after
 * approval (host `derived.drift.count`, which counts added rows only). Dropped rows ride along on the same line as a data
 * attribute; they never show a line on their own. null = no line.
 * 1.2.10 row 50 (AC-P3c): steps changed after approval (distinct rows) also show the same line, alone or after the added
 * sentence; dropped-only still shows none.
 */
export function missionDriftLine(
  model: Pick<MissionVM, "drift">,
): { count: number; dropped: number; changed: number } | null {
  const drift = model.drift
  if (!drift) return null
  const changed = drift.changed ?? 0
  if (drift.count <= 0 && changed <= 0) return null
  return { count: drift.count, dropped: drift.dropped, changed }
}

/**
 * 1.3.7 G-10c (spec G §7, acceptance 8, keep-UI-simple): the one Mission Control data line, "Data proyek: 3 sumber,
 * 4 entitas, 1.420 baris, 12 konflik terbuka". Shown only when the host sent a readable summary: no `data` (no project
 * database) and `{unavailable}` (read failed or over the 500 ms budget) both give no line, never an error. A field that
 * is not a whole number >= 0 counts as unreadable. `concepts` and `unmappedColumns` stay in the host data (not shown).
 * `warning` = open conflicts, rendered in the warning colour.
 */
type MissionDataLine = { sources: number; entities: number; rows: number; openConflicts: number; warning: boolean }
export function missionDataLine(data: MissionDataSummaryWire | undefined | null): MissionDataLine | null {
  if (!data || typeof data !== "object" || "unavailable" in data) return null
  const count = (value: unknown) => (typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? value : null)
  const sources = count(data.sources)
  const entities = count(data.entities)
  const rows = count(data.rows)
  const openConflicts = count(data.openConflicts)
  if (sources === null || entities === null || rows === null || openConflicts === null) return null
  return { sources, entities, rows, openConflicts, warning: openConflicts > 0 }
}
