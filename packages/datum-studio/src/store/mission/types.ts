/**
 * Mission contract types (row 119a; masterplan/01_specs_mission_contract.md §2-§5, decisions U19, U20, C57).
 * JSON shapes follow `studio.mission/v1` (schema.ts). Times are UTC instants in JSON, integer ms in SQLite.
 */

export const MISSION_STATUSES = ["draft", "approved", "running", "paused", "done", "cancelled"] as const
export type MissionStatus = (typeof MISSION_STATUSES)[number]

export const ROW_STATUSES = ["pending", "running", "needs-review", "blocked", "done", "dropped"] as const
export type RowStatus = (typeof ROW_STATUSES)[number]

/** §3.2: the 15 row kinds (schema enum). A new kind is schema v2. */
export const ROW_KINDS = ["intake", "research", "spec", "synthesis", "reproduce", "diagnose", "fix", "implementation", "draft", "test", "gate", "review", "release", "publish", "report"] as const
export type RowKind = (typeof ROW_KINDS)[number]

/** §3.2: label printed in today's "Phase" column by the export (row 120). */
export const ROW_KIND_LABELS: Readonly<Record<RowKind, string>> = {
  intake: "intake",
  research: "research",
  spec: "masterplan",
  synthesis: "synthesis",
  reproduce: "reproduce",
  diagnose: "diagnose",
  fix: "fix",
  implementation: "implementation",
  draft: "draft",
  test: "test",
  gate: "gateway_check",
  review: "verification",
  release: "release",
  publish: "publish",
  report: "report",
}

export interface Bilingual {
  id: string
  en: string
}

export interface MissionPhaseDef {
  id: string
  name: Bilingual
  order: number
  kinds: RowKind[]
}

export interface MissionTypeDoc {
  $schema: "studio.mission-type/v1"
  id: string
  version: number
  name: Bilingual
  phases: MissionPhaseDef[]
}

export type SessionClient = "swarm" | "claude"
export type SessionRole = "controller" | "driver" | "viewer"

export interface SessionLink {
  client: SessionClient
  ref: string
  role?: SessionRole
  /** host-set */
  linkedAt?: string
}

export interface MissionProject {
  dir: string
  swarmProjectId?: string
}

export interface RowModel {
  /** GSP AI tiers of the bundled provider (row 166): thinker, worker, worker-fast; inherit = the session's model. Recorded only. */
  tier: "thinker" | "worker" | "worker-fast" | "inherit"
  reason?: string
}

export interface RowOwnership {
  text: string
  paths?: Array<{ path: string; state: "exists" | "new" | "unknown" }>
}

export interface ReportRef {
  documentId: string
  revisionNo: number
  kind: "row" | "delegation"
  status?: ReportStatus
}

/** A row as written by a caller (§4.1). Host fields are refused with FIELD_READ_ONLY. */
export interface MissionRowInput {
  id: string
  phase: string
  kind: RowKind
  title: string
  agent: string
  model: RowModel
  ownership?: RowOwnership
  deps: string[]
  size?: "S" | "M" | null
  status: RowStatus
  output: string
  verification: string
  resources?: string[]
  checks?: string
  review?: "gate" | "none"
  note?: string
  decision?: string
}

export interface RowCheckpoint {
  n: number
  m: number
  label?: string
  actor: string
  at: string
}

/** 1.3.3 row 5 (register section 1): the formats a row deliverable may have; Studio outputs first, then support files. */
const ROW_DELIVERABLE_FORMATS = ["DOCX", "PDF", "HTML", "XLSX", "PPTX", "MD", "TXT"] as const
type RowDeliverableFormat = (typeof ROW_DELIVERABLE_FORMATS)[number]

/** 1.3.3 row 5: one file of a row in the project folder `deliverables/<mission-id>/` (MC-8). */
export interface RowDeliverable {
  /**
   * Project-relative, `/` separators. Starts with `docs/<mission-id>/11_deliverables/` (1.3.7 B9, spec D S-03) or, for
   * items stored by 1.3.6 and earlier, `deliverables/<mission-id>/` (still valid, read only; RC-9 schema pattern).
   */
  path: string
  format: RowDeliverableFormat
  /** Revision letter; required with `documentId`. */
  docRev?: string
  /** Studio revision number; required with `documentId`. */
  revisionNo?: number
  sha256: string
  /** True on the items of the revision the row refers to; older items stay listed with false. */
  latest: boolean
  /** Absent on support files. */
  documentId?: string
}

interface RowKnowledgeDomain {
  /** A key of `domains` in the library trigger index, e.g. `COMPUTER-VISION`. */
  domain: string
  /** Library-root-relative path of the first file to read for the domain. */
  firstFile: string
  /** Library-relative paths served to the row while it was running; at most 20. */
  consulted: string[]
}

/** 1.3.3 row 5: the library domains matched for a row (KL-2). Absent on the row = no domain matched. */
export interface RowKnowledge {
  domains: RowKnowledgeDomain[]
  /** One line: why the row closes without reading (set from the row patch field `knowledgeReason`). */
  reason?: string
}

export const ROW_HUMAN_CHECKS = ["labels_verified"] as const
export type RowHumanCheck = (typeof ROW_HUMAN_CHECKS)[number]

/** 1.3.3 row 5: checks a person still owes (MC-5, ST-9). "Awaiting" = present and `clearedBy` absent. */
export interface RowAwaitingHumanCheck {
  checks: RowHumanCheck[]
  since: string
  /** Id of a decision by: user. */
  clearedBy?: string
  clearedAt?: string
}

/** 1.3.3 row 5: the three host fields of the row contract, written only through the MissionStore setters. */
export interface MissionRowContract {
  deliverables: RowDeliverable[]
  knowledge?: RowKnowledge
  awaitingHumanCheck?: RowAwaitingHumanCheck
}

/** What markKnowledgeConsulted reports: `marked` false carries the reason nothing was stored. */
export interface KnowledgeMark {
  marked: boolean
  domains: string[]
  reason?: "row-not-running" | "no-knowledge" | "no-domain" | "already-marked" | "cap"
}

/** A row as read back: input fields plus host fields. */
export interface MissionRow extends MissionRowInput, MissionRowContract {
  createdAt: string
  updatedAt: string
  startedAt?: string
  finishedAt?: string
  reports?: ReportRef[]
}

export interface MissionDecision {
  id: string
  by: "user" | "controller"
  date: string
  text: string
  rows?: string[]
  supersedes?: string[]
  /** Row 188 (L47, L19): a controller decision taken in autonomous mode; only with by: controller. */
  autonomous?: true
  /**
   * 1.3.7 row 145 (SEC R-01, migration 0012 `mission_decision.provenance`): `"chat"` = a `by: user` decision recorded
   * from the person's verified chat words (B8 chat answer or B3 reopen), not from an attested session. Absent = an
   * attested person, the controller, or a decision stored before 1.3.7. Host-set only: the store writes it from the
   * private `insertDecision` source, never from caller input; `approve` refuses it (APPROVAL_NEEDS_USER_DECISION,
   * reason `unattested`).
   */
  provenance?: DecisionProvenance
}

/** 1.3.7 row 145 (SEC R-01): the only stored decision provenance value (NULL in SQLite = attested, controller or legacy). */
const DECISION_PROVENANCES = ["chat"] as const
type DecisionProvenance = (typeof DECISION_PROVENANCES)[number]

/** Row 188: who approved the mission; `label` is what Mission Control shows. */
export interface MissionApproval {
  decision: string
  by: MissionDecision["by"]
  autonomous: boolean
  label: "approved (decision by: user)" | "self-approved (autonomous)"
}

export const FINDING_SEVERITIES = ["critical", "high", "medium", "low", "info"] as const
export type FindingSeverity = (typeof FINDING_SEVERITIES)[number]

export interface MissionFinding {
  id: string
  severity: FindingSeverity
  title: string
  sourceRow: string
  ownerRow?: string
  status: "open" | "fixed" | "accepted" | "deferred"
  decision?: string
  evidence?: string
}

export interface MissionLockRecord {
  resource: string
  row: string
  holder: string
  acquiredAt: string
  releasedAt?: string
}

/** `studio.mission/v1` MissionDoc as read back. */
export interface MissionDoc {
  $schema: "studio.mission/v1"
  id: string
  title: string
  type: string
  typeVersion: number
  status: MissionStatus
  supersededBy?: string
  owner: string
  project: MissionProject
  createdAt: string
  updatedAt: string
  approvedAt?: string
  approvalDecision?: string
  closedAt?: string
  sessions?: SessionLink[]
  rows: MissionRow[]
  decisions?: MissionDecision[]
  findings?: MissionFinding[]
  locks?: MissionLockRecord[]
  /** 1.3.7 B3 (spec B2 3.1, `mission.parent_id`): the mission this one follows up; set once at create. */
  parent?: string
  /** 1.3.7 B10 (spec B2 4.4, `mission.target_rev`): the revision letter the close guard waits for. Host field. */
  targetRev?: string
  /** 1.3.7 B3 (spec B2 3.2, `mission_extension`): every reopen of this mission, oldest first. Host field. */
  extensions?: MissionExtensionRecord[]
  /** 1.3.7 B4 (spec B1 5, `mission_open_item`): the mission's open-item register, open and closed. Host field. */
  openItems?: MissionOpenItem[]
}

/** 1.3.7 B3 (spec B2 3.1): why a done mission was reopened to draft. */
export const EXTEND_KINDS = ["revise", "extend", "heal"] as const
export type ExtendKind = (typeof EXTEND_KINDS)[number]

/** 1.3.7 B3 (spec B2 7 DDL): one row of `mission_extension` as read back (the `prev_*` restore columns stay host-only). */
export interface MissionExtensionRecord {
  /** 1, 2, ... per mission */
  seq: number
  kind: ExtendKind
  /** the person's U<n> decision that opened the extension */
  decision: string
  /** 1-1000 characters */
  reason: string
  /** one letter `[A-Z]` */
  targetRev?: string
  /** the chat message id of a chat-proved reopen (SEC R-07); absent for an attested reopen */
  message?: string
  outcome: "open" | "closed" | "abandoned"
  openedAt: string
  /** present exactly when `outcome` is not `open` */
  closedAt?: string
}

/** 1.3.7 B4 (spec B1 5.1): who owes an open item: a row of the mission, or the person (owner to-do). */
export type OpenItemOwner = "row" | "owner"

/** 1.3.7 B4 (spec B1 8.1 DDL `mission_open_item`): one item of the open-item register. */
export interface MissionOpenItem {
  /** `I-<n>`, assigned by the host */
  id: string
  /** 1-1000 characters */
  text: string
  owner: OpenItemOwner
  /** required when `owner` is `row` */
  row?: string
  /** the finding the item was carried from (`carryFindings`) */
  finding?: string
  status: "open" | "closed"
  /** close note, 1-4000 characters */
  note?: string
  /** the decision that closed it */
  decision?: string
  /** `<parent mission>/<item id>` when copied from a parent at create (spec B2 3.1); 3-140 characters */
  carriedFrom?: string
  createdAt: string
  /** present exactly when `status` is `closed` */
  closedAt?: string
}

/** Input of `create` (§8.3 studio_mission_create): a draft MissionDoc without host fields. */
export interface NewMission {
  $schema?: "studio.mission/v1"
  id: string
  title: string
  type: string
  /** default: the highest pinned version of `type` */
  typeVersion?: number
  status?: "draft"
  owner: string
  project: MissionProject
  sessions?: SessionLink[]
  rows?: MissionRowInput[]
  decisions?: MissionDecision[]
  findings?: MissionFinding[]
  /** 1.3.7 B3 (spec B2 3.1): `create.mission.parent`; must exist, differ from `id` and not be cancelled. */
  parent?: string
}

export type ReportStatus = "draft" | "complete" | "partial" | "blocked" | "needs-review"

export interface StatusCounts {
  pending: number
  running: number
  "needs-review": number
  blocked: number
  done: number
  dropped: number
}

/** `studio.mission-status/v1` (§5.5). */
export interface MissionStatusSnapshot {
  $schema: "studio.mission-status/v1"
  mission: string
  takenAt: string
  reason?: "approve" | "status" | "export" | "manual"
  missionStatus: MissionStatus
  counts: StatusCounts
  waves: Array<{ wave: number; rows: string[] }>
  ready?: string[]
  locks?: MissionLockRecord[]
}

/** Derived on read, never stored (§4.3). */
export interface MissionDerived {
  phases: Array<{ id: string; name: Bilingual; order: number; rows: string[]; counts: StatusCounts }>
  waves: Array<{ wave: number; rows: string[] }>
  ready: string[]
  counts: StatusCounts
  /** C57 (b): mission progress = rows done / rows not dropped; separate from row checkpoints. */
  progress: { done: number; total: number }
  /** C57 (b): the latest checkpoint per row (agent bar). */
  checkpoints: Record<string, RowCheckpoint>
  /** Row 188: present once the mission is approved. */
  approval?: MissionApproval
  /** 1.2.6 row 87 (MC-09, N-066): rows added and dropped after approval, with the justifying decision ids. */
  drift: MissionDrift
  /** 1.3.7 D2 (spec B1 4.4, heartbeat.ts row 61, wired by row 92). Optional until the wiring lands; never refuses. */
  flags?: MissionFlags
  /**
   * 1.3.7 D2 (spec B1 10, RC-7): mission `draft`, `approved` or `running`, no row `running`, and an open decision request
   * or a row with an uncleared `awaitingHumanCheck`. The app's status line adds its own display condition (spec D I-03).
   */
  waitingForPerson?: boolean
  /** 1.3.7 D2 (spec B1 10): last activity per `running` row (UTC instant). */
  rowActivity?: Record<string, string>
  /** 1.3.7 A4 (spec B1 7): child counts per fan-out row (rows with at least one child). */
  children?: Record<string, RowChildCounts>
}

/** 1.3.7 D2 (spec B1 4.4): row ids per signal; empty arrays when none. */
export interface MissionFlags {
  /** rows done less than FAST_CLOSE_MS after they started */
  fastClose: string[]
  /** running rows with no activity for more than STUCK_RUNNING_MS */
  stuckRunning: string[]
  /** rows closed with OUTPUT_UNRESOLVED (row-status done event `detail.unproven: true`) */
  unproven: string[]
}

/** 1.3.7 A4 (spec B1 7): `derived.children[row]`. */
interface RowChildCounts {
  total: number
  done: number
  dropped: number
  running: number
}

/** 1.3.7 A4 (spec B1 8.1 `mission_row_child.status`, RC-5). */
const ROW_CHILD_STATUSES = ["pending", "running", "done", "dropped"] as const
type RowChildStatus = (typeof ROW_CHILD_STATUSES)[number]

/** 1.3.7 A4 (spec B1 7, RC-5): one child of a fan-out row as read back (`get` with include `children`). */
export interface MissionRowChild {
  /** `CHILD_ID_RE`, stored as given, unique per row without regard to case */
  id: string
  label?: string
  status: RowChildStatus
  output?: string
  note?: string
  createdAt: string
  updatedAt: string
  startedAt?: string
  finishedAt?: string
}

/** 1.3.7 A4 (RC-5): one child patch of `rowPatch.children`; a new id inserts `pending`, `status` moves it. */
export interface RowChildPatch {
  id: string
  label?: string
  status?: RowChildStatus
  output?: string
  note?: string
}

/**
 * 1.2.6 row 87 (MC-09, register N-066): what changed in the row set after approval, read from mission_event after
 * the approve event. `count` and `rows` are the rows added after approval (`count === rows.length`); `dropped` lists
 * the rows moved to dropped after approval. Empty (`count: 0`) for a draft or an unchanged mission.
 * 1.2.10 row 49 (P3, N10-051): `changed` (always present, `[]` when none) lists one entry per `row-change` event after
 * approval that changed an approved blueprint field (deps, agent, phase, kind, size, model tier, output, verification).
 */
export interface MissionDrift {
  count: number
  /** 1.3.7 B5 (spec B1 6): `replaces` = the row this one replaces (`row-add` event `detail.replaces`). */
  rows: Array<{ row: string; timeCreated: string; decision: string | null; replaces?: string }>
  dropped: Array<{ row: string; timeDropped: string; decision: string | null }>
  changed: MissionDriftChange[]
}

/**
 * 1.2.10 row 49 (P3, N10-051, N10-052): one post-approval row change. `fields` in DRIFT_FIELDS order. `changes` is
 * absent for an event written before 1.2.10 (names only). Structured fields carry `from`/`to`; the free-text `output`
 * and `verification` carry the field name only (C30, S10-30), so no old value is kept.
 */
export interface MissionDriftChange {
  row: string
  timeChanged: string
  decision: string | null
  fields: string[]
  changes?: RowFieldChange[]
}

/** 1.2.10 row 49 (N10-052): one changed field of a `row-change` event (`from`/`to` only for structured fields). */
export interface RowFieldChange {
  field: string
  from?: unknown
  to?: unknown
}

// ── C57 entities (not part of studio.mission/v1; validated in code, spec §6.1 change rule) ──────────

export interface DecisionOption {
  /** `^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$` */
  id: string
  label: string
  /** one line: what choosing this option leads to */
  consequence: string
  /** 1.2.8 row 45 (N8-454): `project-placement` join/new only: the group folder name (01d §4) */
  group?: string
  /** 1.2.8 row 45 (N8-149): `project-placement` join/new only */
  groupKind?: GroupKind
}

/** 1.2.8 row 45 (N8-146, N8-147): a decision request about where missions live (01d §3.3). */
type DecisionTopic = "project-placement" | "project-tidy"
/** 1.2.8 row 45 (N8-149): product, institution or research theme (U1). */
export type GroupKind = "product" | "institution" | "theme"
/** 1.2.8 row 45 (N8-148): one tidy proposal line; `group: null` = the mission stays at the root. */
interface TidyProposalItem {
  mission: string
  group: string | null
  groupKind?: GroupKind
}

export interface NewDecisionRequest {
  /** `D-<n>`, e.g. D-07 */
  id: string
  question: string
  /** at most one line (300 characters) */
  context?: string
  options: DecisionOption[]
  recommended?: string
  /** rows that may not start while the request is open */
  blockingRows?: string[]
  /** 1.2.8 row 45 (N8-146): absent = an ordinary decision */
  topic?: DecisionTopic
  /** 1.2.8 row 45 (N8-148): `project-tidy` only, 1-200 items */
  proposal?: TidyProposalItem[]
  /** 1.3.7 B8 (spec B2 2.2): 1-8 unique open `D-<n>` requests this one replaces; they are withdrawn in the same write. */
  supersedes?: string[]
}

export interface DecisionRequest extends NewDecisionRequest {
  status: "open" | "answered" | "withdrawn"
  requestedBy: string
  createdAt: string
  closedAt?: string
  /**
   * 1.2.8 row 45b (SR8-05, N8-461): `via` = the answering MCP session's agent id; `attested` = that session presented the
   * per-launch Mission Control key. Both absent for answers recorded before 1.2.8 or by store code without a session.
   */
  answer?: {
    option: string
    by: "user" | "controller"
    decision: string
    via?: string
    attested?: boolean
    /** 1.3.7 B8 (spec B2 2.2 rule 5): the chat message id of a chat answer (`chat_message_id`); `via` is then `chat`. */
    message?: string
  }
  /** 1.3.7 B8 (spec B2 2.2 rule 5): the request that superseded this withdrawn one. */
  supersededBy?: string
}

/**
 * 1.3.9 row 131 (spec MC B1/B2 `card`; reconciliation C-05, C-08): what `MissionStore.openBackfillApproval` did.
 * `opened` wrote the host card (and withdrew the agent's open approval requests, `superseded`); every other outcome
 * wrote nothing, except `not-draft` with `finding` (the RC-A race finding). `code` of `not-opened` is a store code
 * (`APPROVE_BY_SUBAGENT`, `MISSION_HELD`, `DECISION_REQUEST_ID_TAKEN`) or the data code `DATA_BACKFILL_PERSON_ONLY`.
 */
export type BackfillApprovalOutcome =
  | { outcome: "opened"; request: string; superseded: string[] }
  | { outcome: "open"; request: string }
  | { outcome: "answered"; request: string; option: string | null }
  | { outcome: "not-draft"; status: MissionStatus; finding?: string }
  | { outcome: "not-opened"; code: string; reason?: string }

export interface DecisionAnswer {
  option: string
  by: "user" | "controller"
  /** the decision id to record: U<n> for the user, C<n> for the controller */
  decisionId: string
  /** default: today (UTC) from the store clock */
  date?: string
  /** default: "<question> -> <option label> (<request id>)" */
  text?: string
  /** 1.2.8 row 45b (SR8-05, N8-461): set by the host from the calling MCP session, never from tool arguments. */
  via?: string
  /** 1.2.8 row 45b: true only for a session attested with the per-launch Mission Control key (N8-459). */
  attested?: boolean
}

export type MessageParty = "controller" | "agent" | "owner"
export type MessageKind = "report" | "instruction" | "question"

export interface NewMissionMessage {
  from: MessageParty
  to: MessageParty
  kind: MessageKind
  text: string
  row?: string
  actor?: string
}

export interface MissionMessage extends NewMissionMessage {
  seq: number
  at: string
}

export interface MissionEventRecord {
  seq: number
  row?: string
  actor: string
  verb: string
  from?: string
  to?: string
  decision?: string
  detail?: unknown
  at: string
}

/** Options every write accepts (§8.3): the declared actor (limit L2) and an optional session link. */
export interface MissionWriteOptions {
  actor?: string
  session?: SessionLink
  /**
   * Row 197 (S194-01): whether the caller's own runtime says autonomous mode is on (Swarm sets it in the tool call's
   * `_meta`; the model cannot). `false` refuses an `autonomous: true` decision and an approval under one
   * (AUTONOMOUS_MODE_OFF). `undefined` = the caller is trusted code (store tests, migrations), not checked here.
   */
  autonomousMode?: boolean
  /**
   * 1.2.8 row 39 (MEM-e, N8-467): Swarm's lookup of the mission index entry (`_meta["studio/memoryIndex"]`). A `done`
   * close of mission `missionId` with `present: false` is refused MEMORY_INDEX_MISSING. `undefined` = not checked.
   */
  memoryIndex?: { missionId: string; present: boolean }
  /**
   * 1.2.9 row 50 (AC-C01, S9-06): whether this request came from an attested Mission Control session (the host sets it
   * per request; never from the arguments). A `by: "user"` decision is stored only when it is `true`; anything else is
   * refused SESSION_NOT_ATTESTED at the one decision sink (`insertDecision`).
   */
  attested?: boolean
  /**
   * 1.3.7 row 145 (spec B1 3.1, CP contract; SEC R-01..R-04): the parent session id of the calling Swarm session, read by
   * the host from `_meta["studio/callerParent"]` (CALLER_PARENT_META, row 135), never from tool arguments. Set = the
   * caller is a subagent (approve refuses APPROVE_BY_SUBAGENT; chat answers and reopen refuse reason `subagent`; the B6
   * holder rule treats it as the holder's child). `undefined` = a root session or trusted code (store tests, migrations).
   */
  callerParent?: string
  /**
   * 1.3.8 row 92a (spec MC 2.4 C-1, register N-23): whether the call carried a valid R-16 caller proof (the host sets it
   * on every MCP call, `true` or `false`, never from tool arguments). Only `true` makes `session` and `callerParent`
   * count for the H138-12 lease (`leaseOnWrite`) and the parent memo. `undefined` = trusted code (store tests, migrations).
   */
  callerProven?: boolean
  /**
   * 1.3.7 row 145 (spec B1 2.1 rule 6): the rows whose `output` the MCP layer filled with OUTPUT_DEFAULT (`fillRow`), so
   * the plan rules and the B2 done gate know the output was not sent. `undefined` = every row's output counts as sent.
   */
  planDefaults?: { outputs: string[] }
}

/**
 * 1.3.7 row 145 (spec B1 4.4, A3): the optional clock of `MissionStoreHost` (mission-store.ts). The store reads
 * `host.now?.() ?? Date.now()` for derived flags and lease staleness; tests pass their clock. Absent = the wall clock.
 * Kept here because types.ts has one writer; `MissionStoreHost` takes it by `extends` (file_requests row 145).
 */
export interface MissionStoreClock {
  now?(): number
}

export interface RowPatch {
  id: string
  add?: MissionRowInput
  set?: Partial<Omit<MissionRowInput, "id" | "status">>
  status?: RowStatus
  note?: string
  acquire?: string[]
  release?: string[]
  /** Row 174 (C218 F146b-3): ids of documents linked to this row (docKey row-<R>-<name>) to retire (archive); needs `note`. */
  retire?: string[]
  /** 1.3.3 row 102 (KL-2, U19): one line, why the row closes without reading its library files; stored as `knowledge.reason`. */
  knowledgeReason?: string
  /** Row 81 (1.2.6, MC-03): this patch's decision; overrides the call-level decision of updateRows for this patch only. */
  decision?: string
  /** 1.3.7 B5 (spec B1 6): with `add`, the existing row of this mission the new row replaces (`row-add` `detail.replaces`). */
  replaces?: string
}

export interface MissionListFilter {
  session?: { client: SessionClient; ref: string }
  status?: MissionStatus[]
  type?: string
  projectDir?: string
  /** Row 183 (L36): also list the missions linked to any of these sessions (a UNION with projectDir, not an AND). */
  linkedSessions?: { client: SessionClient; refs: string[] }
  q?: string
  take?: number
  cursor?: string
}

export interface MissionListItem {
  id: string
  title: string
  type: string
  typeVersion: number
  status: MissionStatus
  supersededBy?: string
  counts: StatusCounts
  progress: { done: number; total: number }
  phases: Array<{ id: string; name: Bilingual; counts: StatusCounts }>
  running: string[]
  blocked: string[]
  needsReview: string[]
  openFindings: Partial<Record<FindingSeverity, number>>
  openRequests: string[]
  heldLocks: string[]
  updatedAt: string
  /** when `q` was given: the best mission_fts snippet */
  snippet?: string
  /** 1.3.7 D2 (spec B1 10, RC-7): same rule as `derived.waitingForPerson`; absent when false. */
  waitingForPerson?: true
}

export interface MissionSearchHit {
  mission: string
  refKind: "row" | "decision" | "finding" | "request" | "message"
  refId: string
  snippet: string
}
