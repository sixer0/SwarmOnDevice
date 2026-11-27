/**
 * Row 120: the MissionExporter of studio_mission_export (row 119b seam D3, mission contract §9, §5.5).
 *
 * One store job per export: it writes the `export` status snapshot (§5.5: a snapshot at every export) and reads
 * the mission, its derived phases and its whole event trail inside the same job, so the four files describe one
 * consistent state. The tool layer (mission-tools.ts) owns where the files go: only under
 * <session root>/docs/<mission>/, FILE_EXISTS unless overwrite (a .bak copy first).
 * 1.3.7 row 66 (spec D SD-7, SD-8): a fifth file README.md (final files by absolute path); the tool picks the base (the
 * mission's project folder when inside the session folder) and passes the record paths of the layout in use.
 */
import path from "node:path"
import { StoreError } from "../../../store/index.ts"
import { MISSION_DELIVERABLES_FOLDER } from "../../../store/mission/deliverable-path.ts"
import type { MissionEventRecord } from "../../../store/mission/types.ts"
import type { MissionExporter } from "../mission-tools.ts"
import { MissionToolError } from "../tool-result.ts"
import { finalFilesOf, readDeliverables } from "../deliverables.ts"
import { EXPORT_PATHS, renderBlueprint, renderDecisions, renderDelegation, renderReadme, renderStatus, type ExportFileKey } from "./render.ts"

const EVENT_PAGE = 5000

/** The row 120 renderer. Files are returned in §9 order, filtered by `files`. */
export const missionDocsExporter: MissionExporter = async ({ mission, files, store, records }) => {
  const M = store.missions
  return store.transaction(async (tx) => {
    const got = M.get(mission, tx)
    if (!got) throw new StoreError("MISSION_NOT_FOUND", "unknown mission", { mission })
    const snapshotId = M.snapshot(tx, mission, "export")
    const snap = M.listSnapshots(mission, tx).find((s) => s.id === snapshotId)
    if (!snap) throw new Error(`export snapshot ${snapshotId} not readable in its own job`)
    const events: MissionEventRecord[] = []
    if (files.includes("delegation")) {
      for (;;) {
        const page = M.listEvents(mission, { afterSeq: events.at(-1)?.seq ?? 0, take: EVENT_PAGE }, tx)
        events.push(...page)
        if (page.length < EVENT_PAGE) break
      }
    }
    // Row 86 (MC-08): status_tasks.md lists the deliverables (owned and linked) read in the same job; 1.3.7 row 66: README.md
    // lists the final files of the same read.
    let deliverables: ReturnType<typeof readDeliverables> | undefined
    const listed = () => (deliverables ??= readDeliverables(tx, mission, new Set(got.mission.rows.map((r) => r.id)), M))
    const render: Record<ExportFileKey, () => string> = {
      blueprint: () => renderBlueprint(got.mission),
      status: () => renderStatus(got.mission, got.derived, snap, listed()),
      decisions: () => renderDecisions(got.mission),
      delegation: () => renderDelegation(got.mission, events),
      readme: () => renderReadme(got.mission, finalFilesOf(listed()), records),
    }
    const keys = (Object.keys(EXPORT_PATHS) as ExportFileKey[]).filter((k) => files.includes(k))
    // 1.3.7 row 64 (X-01): checked before rendering, so a refused export renders nothing and its snapshot rolls back.
    assertExportOutsideDeliverables(keys.map((k) => ({ path: EXPORT_PATHS[k] })))
    return keys.map((k) => ({ path: EXPORT_PATHS[k], markdown: render[k]() }))
  })
}

/**
 * 1.3.7 row 64 (B9, spec D 3.8 X-01): the export never writes, overwrites, backs up or lists anything under
 * docs/<mission>/11_deliverables/ (the final files of the verified renders live there). Every rendered path's first
 * segment, after normalisation and compared without case (macOS folders ignore case), must differ from
 * MISSION_DELIVERABLES_FOLDER; otherwise PATH_OUTSIDE_ROOT before any write (the tool's write loop is unchanged).
 * @internal test seam
 */
export function assertExportOutsideDeliverables(rendered: readonly { path: string }[]): void {
  const hit = rendered.find((f) => path.normalize(f.path).split(/[\\/]/)[0]!.toLowerCase() === MISSION_DELIVERABLES_FOLDER.toLowerCase())
  if (hit) throw new MissionToolError("PATH_OUTSIDE_ROOT", `export path is inside ${MISSION_DELIVERABLES_FOLDER}/; the export never writes there`, { path: hit.path })
}
