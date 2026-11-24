/**
 * Row 119b: the mission extension of the Studio host (mission contract §8; decisions U19, U20, C57, C68, C71).
 *
 * `missionHostExtension(store)` returns the HostToolExtensions that start.ts passes to the host server:
 * - 11 new tools in the `missions` toolset (the 9 of §8.3 + studio_mission_request_decision / answer_decision);
 * - 4 wrappers that give the kept studio_report_template / check / submit / update their mission semantics
 *   (studio_report_refresh is unchanged). Wrappers keep their tool's slot: 23 + 11 = 34 tools.
 *
 * Integration (start.ts is row 67's while this row runs; I-2 adds it): see file_requests.md, line `row119b -> I-2`.
 */
import { appendJsonlDaily } from "../../../vendor/src/lib/studio/http/jsonl"
import { getStudioStore } from "../../store/index.ts"
import type { HostToolExtension } from "../tool-table.ts"
import { missionTools, type MissionExporter, type MissionHostStore, type MissionToolOptions } from "./mission-tools.ts"
import { reportWrappers } from "./report-tools.ts"
import { guardWriteWrappers } from "./guard-writes.ts"
import type { MissionLog } from "./tool-result.ts"
import { missionDocsExporter } from "./export/index.ts"
import { renderVerifyWrapper, type RenderVerifyStore } from "../verify/render-wrapper.ts"
import { figureQuotaWrappers } from "../figure-quota.ts"
import { witnessListExtension, type WitnessListStore } from "../verify/witness-list.ts"
import { libraryReadExtension, type LibraryReadStore } from "../library-read.ts"
import { textCheckExtension } from "../text-check.ts"

export { MISSION_TOOL_NAMES } from "./schemas.ts"
export { missionDocsExporter } from "./export/index.ts"
export { GUARDED_CREATE_TOOLS, GUARDED_WRITE_TOOLS, isReportTemplate } from "./guard-writes.ts"
export type { MissionExporter, MissionHostStore } from "./mission-tools.ts"

export interface MissionExtensionOptions {
  /** Log sink (start.ts may pass its `write`); default: the host's daily JSONL, <store>/logs/mcp-host (same file as start.ts). */
  log?: MissionLog
  /** Row 120: the /docs renderer of studio_mission_export. Default: the row 120 renderer (export/); null = none (EXPORT_NOT_AVAILABLE). */
  exporter?: MissionExporter | null
  /** 1.3.3 row 100: STUDIO_LIBRARY_ROOT (start.ts reads it); absent = studio_library_read answers "not available". */
  libraryRoot?: string | null
  /** 1.3.3 row 100 / C33: STUDIO_SKILL_ROOTS (start.ts parses it): built-in skill name -> on-disk root. */
  skillRoots?: Readonly<Record<string, string>> | null
  /** 1.3.7 G-9a (G-10a request): the host's one data store, for the `data` summary of studio_mission_get. Absent = no summary. */
  dataStore?: MissionToolOptions["dataStore"]
}

/** The host extension list for the mission store of `store` (must be the installed store, as start.ts checks). */
export function missionHostExtension(store: object, opts: MissionExtensionOptions = {}): HostToolExtension[] {
  const installed = getStudioStore() as unknown as MissionHostStore
  if ((installed as unknown) !== store) throw new Error("missionHostExtension: the store passed is not the installed store (call openHostStore first)")
  const log: MissionLog =
    opts.log ??
    ((level, source, message, context) => {
      const entry: { timestamp: string } & Record<string, unknown> = { timestamp: new Date().toISOString(), level, source, message, ...(context ? { context } : {}) }
      void appendJsonlDaily("mcp-host", "datum-studio-host", entry).catch(() => undefined)
    })
  const exporter = opts.exporter === undefined ? missionDocsExporter : opts.exporter
  // Row 119c: + the studio_document_create / studio_write wrappers when the store's missionGuard is on (wrappers keep their slot).
  // Row 154: + the studio_render wrapper (output verification report + records, spec 01_specs_output_verification.md §6).
  // Row 119d: + the create-path wrappers of studio_chapter_import_markdown / studio_chapter_submit / studio_slot_fill (same flag).
  // 1.2.8 row 34c (AC-HT18, D-H4): + the studio_document_get / studio_figure_preview wrappers (quota line N8-211).
  // 1.3.3 row 100 for row 101: the matcher at create/start reads the same library root as studio_library_read (one source).
  const tools = [...missionTools(installed, { log, ...(exporter ? { exporter } : {}), ...(opts.libraryRoot !== undefined ? { libraryRoot: opts.libraryRoot } : {}), ...(opts.dataStore ? { dataStore: opts.dataStore } : {}) }), ...reportWrappers(installed, { log }), ...guardWriteWrappers(installed, { log }), renderVerifyWrapper(installed as unknown as RenderVerifyStore, { log }), ...figureQuotaWrappers({ log }), witnessListExtension(installed as unknown as WitnessListStore, { log })] // 1.3.3 row 59: + studio_witness_list (a new tool, last of this group)
  // 1.3.3 row 100 (KL-2): + studio_library_read, after studio_witness_list (records library reads on a running row).
  return [...tools, libraryReadExtension(installed as unknown as LibraryReadStore, { log, root: opts.libraryRoot ?? null, skillRoots: opts.skillRoots ?? null }), textCheckExtension()] // 1.3.5 CS-7c: + studio_text_check (read only, own log file)
}
