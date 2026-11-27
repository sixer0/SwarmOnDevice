/**
 * Swarm 1.3.7 row 61: D2 heartbeat read model (pure, derived on read, nothing stored).
 *
 * Source: masterplan/01_specs_b_mc_integrity.md 4.4 (flags `fastClose`, `stuckRunning`, `unproven`) and 10 (`lastActivity`,
 * `derived.rowActivity`, `derived.waitingForPerson`, `MissionListItem.waitingForPerson`); masterplan/01_specs_reconciliation.md
 * RC-7 (one store rule for `waitingForPerson`: SB1 10, mission `draft` / `approved` / `running`) and RC-23 (thresholds live
 * in plan-rules.ts). Spec D SD-12 / I-02: no new status, no migration.
 *
 * This module only computes. It takes plain row facts (times as integer ms, the SQLite form, or ISO instants) and a clock
 * value; row 92 gathers those facts in `MissionStore.get` / `listItem` (`now = host.now?.() ?? Date.now()`) and wires the
 * result into `derived`. A flag never refuses.
 */
import { FAST_CLOSE_MS, STUCK_RUNNING_MS } from "./plan-rules.ts"
import type { MissionFlags, MissionStatus, RowAwaitingHumanCheck, RowStatus } from "./types.ts"

/** A time as the store holds it (integer ms) or as the contract reads it (ISO instant). Absent / unparsable = unknown. */
type HeartbeatTime = number | string | null | undefined

/** The facts of one row the heartbeat needs. Row 92 fills it from `mission_row`, checkpoints, children and events. */
export interface HeartbeatRow {
  id: string
  status: RowStatus
  /** `mission_row.time_started` (the FIRST start; kept by a re-run) */
  startedAt?: HeartbeatTime
  /**
   * OQ-9 (C-SB1-1, IP-2 / C19f): the row's LATEST move to `running`, as output-gate.ts `rowDispatchedAt(q, mission, row)`
   * reads it (newest `row-status` event to `running`). The fast-close clock starts here; `startedAt` is the fallback
   * only when no such event is known (rows written before 1.3.7 events, or a caller that has no event facts).
   */
  dispatchedAt?: HeartbeatTime
  /** `mission_row.time_finished` */
  finishedAt?: HeartbeatTime
  /** `mission_row.time_updated` */
  updatedAt?: HeartbeatTime
  /** latest `mission_row_checkpoint.time_created` of the row */
  lastCheckpointAt?: HeartbeatTime
  /** latest child `time_updated` (A4 fan-out rows) */
  lastChildUpdatedAt?: HeartbeatTime
  /** latest `row-change` / `row-status` event `time_created` of the row */
  lastEventAt?: HeartbeatTime
  /** the row's `row-status` done event carries `detail.unproven: true` (closed with OUTPUT_UNRESOLVED) */
  unproven?: boolean
  awaitingHumanCheck?: RowAwaitingHumanCheck
}

interface WaitingInput {
  missionStatus: MissionStatus
  rows: ReadonlyArray<Pick<HeartbeatRow, "status" | "awaitingHumanCheck">>
  /** open decision requests of the mission (`MissionListItem.openRequests.length`) */
  openRequests: number
}

interface HeartbeatInput extends Omit<WaitingInput, "rows"> {
  rows: ReadonlyArray<HeartbeatRow>
  /** clock value in ms (`host.now?.() ?? Date.now()`) */
  now: number
}

interface HeartbeatDerived {
  flags: MissionFlags
  waitingForPerson: boolean
  rowActivity: Record<string, string>
}

/** Mission statuses in which the mission can wait for its owner (RC-7: SB1 10, not SD I-01's `running` only). */
const WAITING_MISSION_STATUSES: readonly MissionStatus[] = ["draft", "approved", "running"]

/** Integer ms of a heartbeat time; undefined when absent or not a finite instant. */
function toMs(t: HeartbeatTime): number | undefined {
  if (t === null || t === undefined) return undefined
  if (typeof t === "number") return Number.isFinite(t) ? t : undefined
  const ms = Date.parse(t)
  return Number.isFinite(ms) ? ms : undefined
}

/**
 * SB1 10 `lastActivity(row)`: the newest of `time_updated`, the latest checkpoint, the latest child update and the latest
 * `row-change` / `row-status` event. Falls back to `time_started` when none of those is known. Undefined = no time at all.
 * @internal test seam
 */
export function lastActivity(row: HeartbeatRow): number | undefined {
  const times = [row.updatedAt, row.lastCheckpointAt, row.lastChildUpdatedAt, row.lastEventAt]
    .map(toMs)
    .filter((t): t is number => t !== undefined)
  if (times.length > 0) return Math.max(...times)
  return toMs(row.startedAt)
}

/**
 * SB1 4.4 `fastClose`: a `done` row with `time_finished - dispatch < FAST_CLOSE_MS`, dispatch = `dispatchedAt` (latest move
 * to running, OQ-9) or `time_started` when that is unknown. Rows without both times are not judged.
 */
function isFastClose(row: Pick<HeartbeatRow, "status" | "startedAt" | "dispatchedAt" | "finishedAt">): boolean {
  if (row.status !== "done") return false
  const start = toMs(row.dispatchedAt) ?? toMs(row.startedAt)
  const end = toMs(row.finishedAt)
  if (start === undefined || end === undefined) return false
  return end - start < FAST_CLOSE_MS
}

/** SB1 4.4 `stuckRunning`: a `running` row with `now - lastActivity > STUCK_RUNNING_MS` (strictly greater). */
function isStuckRunning(row: HeartbeatRow, now: number): boolean {
  if (row.status !== "running") return false
  const last = lastActivity(row)
  if (last === undefined) return false
  return now - last > STUCK_RUNNING_MS
}

/** SB1 4.4 flags, row ids in input order; empty arrays when none. */
/** @internal test seam */
export function heartbeatFlags(rows: ReadonlyArray<HeartbeatRow>, now: number): MissionFlags {
  const flags: MissionFlags = { fastClose: [], stuckRunning: [], unproven: [] }
  for (const row of rows) {
    if (isFastClose(row)) flags.fastClose.push(row.id)
    if (isStuckRunning(row, now)) flags.stuckRunning.push(row.id)
    if (row.status === "done" && row.unproven === true) flags.unproven.push(row.id)
  }
  return flags
}

/** SB1 10 `derived.rowActivity`: last activity per `running` row as a UTC instant; rows with no known time are left out. */
/** @internal test seam */
export function rowActivity(rows: ReadonlyArray<HeartbeatRow>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const row of rows) {
    if (row.status !== "running") continue
    const last = lastActivity(row)
    if (last !== undefined) out[row.id] = new Date(last).toISOString()
  }
  return out
}

/** "Awaiting" = present and `clearedBy` absent (types.ts RowAwaitingHumanCheck). */
function awaitsHumanCheck(check: RowAwaitingHumanCheck | undefined): boolean {
  return check !== undefined && check.clearedBy === undefined
}

/**
 * RC-7, the one store rule: mission `draft`, `approved` or `running`; no row `running`; and an open decision request or a
 * row with an uncleared `awaitingHumanCheck`. A `dropped` row's check is not counted (row 61 decision: a dropped row can
 * never be cleared and would hold the mission "waiting" for good). The app's status line adds its own display condition
 * (spec D I-03); that is not this rule.
 */
/** @internal test seam */
export function waitingForPerson(input: WaitingInput): boolean {
  if (!WAITING_MISSION_STATUSES.includes(input.missionStatus)) return false
  if (input.rows.some((row) => row.status === "running")) return false
  if (input.openRequests > 0) return true
  return input.rows.some((row) => row.status !== "dropped" && awaitsHumanCheck(row.awaitingHumanCheck))
}

/** `MissionListItem.waitingForPerson`: the same rule, `true` or absent (never `false`). */
export function listItemWaiting(input: WaitingInput): true | undefined {
  return waitingForPerson(input) ? true : undefined
}

/** All D2 derived keys for `MissionStore.get` (row 92 wires them into `derived`). */
export function deriveHeartbeat(input: HeartbeatInput): HeartbeatDerived {
  return {
    flags: heartbeatFlags(input.rows, input.now),
    waitingForPerson: waitingForPerson(input),
    rowActivity: rowActivity(input.rows),
  }
}

/**
 * SB1 4.4 reply line for a `done` close under FAST_CLOSE_MS (row 92 appends it to `RowPatchResult.message`); undefined
 * when the close is not fast or a time is unknown. Seconds with one decimal. `startedAt` here is the dispatch time
 * (output-gate.ts `rowDispatchedAt`, OQ-9), falling back to `time_started` only when no dispatch event is known.
 * @internal test seam
 */
export function fastCloseNote(rowId: string, startedAt: HeartbeatTime, finishedAt: HeartbeatTime): string | undefined {
  if (!isFastClose({ status: "done", startedAt, finishedAt })) return undefined
  const s = (toMs(finishedAt)! - toMs(startedAt)!) / 1000
  return `row ${rowId} closed ${Number.isInteger(s) ? s : s.toFixed(1)} s after it started (flagged fastClose)`
}
