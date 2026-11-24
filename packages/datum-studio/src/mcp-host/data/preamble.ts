/**
 * Swarm 1.3.7 group G row G-1c: the shared call preamble of the seven `studio_data_*` tools (spec G section 3 common
 * rules, line 104; register rev 2 section 2.1 row 37 `DATA_ROW_NOT_RUNNING`, owner G-1c).
 *
 * Every data call names its mission; the mission must exist (`MISSION_NOT_FOUND`, the store's code). A write call also
 * names a row of that mission whose status is `running`, else `DATA_ROW_NOT_RUNNING`, with one exception:
 * `studio_data_open` with `create` while the mission is still `draft` (S0 creates the database before any row runs);
 * such a call records `mission_row` NULL (`meta_source`, `meta_file`, D0001 `WHO_OPEN`).
 *
 * The preamble also yields the path dependencies of the data store (G-P2 `openMission` / `writeMission` /
 * `readMission`): the mission's stored project folder, resolved by the store on every call, and the calling session's
 * file root. No path from the arguments takes part (R-G3).
 *
 * The other handler rows (G-2c, G-3a, G-4a, G-5a, G-6c, G-8) call `dataCallPreamble` first; G-9a builds one
 * `DataMissionLookup` from the host's mission store (`missionLookupFromStore`) and hands it to every handler factory.
 */
import { StoreError } from "../../store/errors.ts"
import type { MissionStore } from "../../store/mission/mission-store.ts"
import { DataToolError } from "../../data-store/codes.ts"
import type { MissionPathDeps } from "../../data-store/data-path.ts"

/** What the data tools need to know about a mission: its status, stored project folder and row statuses. */
/** @internal test seam */
export interface DataMissionState {
  id: string
  /** `MissionStatus` (`draft`, `approved`, `running`, `paused`, `done`, `cancelled`). */
  status: string
  /** The stored `project.dir` (may be a Windows-style stored path; the data store resolves it). Null when absent. */
  projectDir: string | null
  /** Status of a row of this mission; undefined when the mission has no such row. */
  rowStatus(row: string): string | undefined
}

/** Mission id -> its state, or null when the store has no such mission. Read-only. */
export type DataMissionLookup = (mission: string) => DataMissionState | null

/** The lookup over the host's mission store (one `get` per call; nothing is cached, so a moved folder is seen at once). */
export function missionLookupFromStore(missions: Pick<MissionStore, "get">): DataMissionLookup {
  return (mission) => {
    const got = missions.get(mission)
    if (!got) return null
    const m = got.mission
    const rows = new Map(m.rows.map((r) => [r.id, r.status as string]))
    const dir = m.project?.dir
    return { id: m.id, status: m.status, projectDir: typeof dir === "string" && dir !== "" ? dir : null, rowStatus: (row) => rows.get(row) }
  }
}

interface DataCallPreambleOptions {
  /** The call writes to the project database (a write call of spec line 104). */
  write: boolean
  /** `studio_data_open` with `create`: a draft mission may write without a running row (S0). */
  draftCreate?: boolean
  /** The calling session's file root (`HostToolSession.fileRoot`). */
  fileRoot: string
}

export interface DataCallGate {
  mission: DataMissionState
  /** The running row the call writes under; null for a read call or the draft create of S0. */
  row: string | null
  /** For `DataStoreHost.openMission` / `writeMission` / `readMission`: the project folder is re-read on every call. */
  paths: MissionPathDeps
}

const RUNNING = "running"

/**
 * The preamble. Throws `StoreError` `MISSION_NOT_FOUND` for an unknown mission and `DataToolError`
 * `DATA_ROW_NOT_RUNNING` for a write call without a running row of that mission.
 */
export function dataCallPreamble(lookup: DataMissionLookup, input: { mission: string; row?: string }, o: DataCallPreambleOptions): DataCallGate {
  const mission = lookup(input.mission)
  if (!mission) throw new StoreError("MISSION_NOT_FOUND", "unknown mission; call studio_mission_list to find its id", { mission: input.mission })
  const paths: MissionPathDeps = {
    // Re-read on every resolution: a folder moved by studio_mission_place between two calls is picked up at once (G-P2).
    projectDirOf: (m) => (m === mission.id ? (lookup(m)?.projectDir ?? null) : null),
    fileRoot: o.fileRoot,
  }
  if (!o.write) return { mission, row: null, paths }
  if (o.draftCreate === true && mission.status === "draft") return { mission, row: null, paths }
  const row = typeof input.row === "string" && input.row !== "" ? input.row : null
  if (row === null) {
    throw new DataToolError(
      "DATA_ROW_NOT_RUNNING",
      "this call writes to the project database and needs `row`: name the mission row you are working on; it must be running (studio_mission_update_row with status running first)",
      { mission: mission.id, row: null, rowStatus: null },
    )
  }
  const status = mission.rowStatus(row)
  if (status !== RUNNING) {
    throw new DataToolError(
      "DATA_ROW_NOT_RUNNING",
      status === undefined
        ? `row ${row} is not a row of mission ${mission.id}; name a running row of this mission`
        : `row ${row} is ${status}; data writes need a running row: start it with studio_mission_update_row (status running) or name the row that is running`,
      { mission: mission.id, row, rowStatus: status ?? null },
    )
  }
  return { mission, row, paths }
}
