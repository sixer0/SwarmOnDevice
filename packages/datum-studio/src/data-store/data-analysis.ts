/**
 * Swarm 1.3.7 group G row G-14d: the ONE project-database reader of the row done gate (collection delta 3.2, 4.1, 5.1,
 * 5.2, 8; register G rev 2 #49-#51 and tables 17-18; owner rules U16, U17; controller decisions C103, C106, CD-7).
 *
 * `ProjectDataAnalysis` is G-14c's `ProjectDataCollection` (F4 tokens of G-14b, row inputs and raw-table rows of G-14c)
 * plus the S9 question of G-14d:
 * - `rowCheckRuns`: the newest `meta_check_run` of one mission and row per checked document (G-8 writes one per
 *   `studio_data_check` call with `row`): document id, revision number and the two blocking counts
 *   (`data_value_mismatch`, `data_ref_unknown`). Findings-only counts (hash stale, glossary) and source conflicts are
 *   never read (CD-7: they never block). One bounded query (at most `CHECK_RUN_DOCUMENTS_MAX` documents) on one
 *   read-only connection, closed in `finally`. No value, cell text or SQL text is read; the log names the file and the
 *   error, never a record (R-G11).
 * The analysis question (`ANALYSIS_WITHOUT_QUERY`) reuses G-14c's `rowInputs` count of `meta_query_run`.
 *
 * The Studio store wires this class as `MissionStoreHost.dataEvidence` (studio-store.ts `missions`), so U16 and U17 are
 * live in the app with one reader (C106 ISSUE-1).
 *
 * Fail closed as G-14b/G-14c: a file SQLite cannot open, a foreign `application_id`, a missing table or a read error
 * answer `unavailable`, which the gate refuses for a marked check row and never turns into a pass.
 */
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../store/driver-types.ts"
import type { DataCheckRun, DataCheckRuns, DataEvidenceReader } from "../store/mission/output-gate.ts"
import { DATA_APPLICATION_ID } from "./constants.ts"
import { ProjectDataCollection } from "./data-collection.ts"
import { projectDataFile, type ProjectDataEvidenceOptions } from "./data-evidence.ts"
import type { DataLogger } from "./data-host.ts"

/** At most this many checked documents of one row are read (a check row checks a handful; the cap bounds the read). */
/** @internal test seam */
export const CHECK_RUN_DOCUMENTS_MAX = 50

/** The `MissionStoreHost.dataEvidence` reader with every G-14 question (F4 tokens, inputs, raw tables, check runs). */
export class ProjectDataAnalysis extends ProjectDataCollection implements DataEvidenceReader {
  private readonly analysisLog: DataLogger
  private readonly openAnalysisDb: (file: string) => SqliteDb

  constructor(opts: ProjectDataEvidenceOptions = {}) {
    super(opts)
    this.analysisLog = opts.log ?? (() => {})
    this.openAnalysisDb = opts.openDb ?? ((file) => openSqlite(file, { readonly: true }))
  }

  rowCheckRuns(projectDir: string, mission: string, row: string): DataCheckRuns {
    const file = projectDataFile(projectDir)
    if (file === null) return { state: "no-database" }
    const unavailable = (e: unknown, why: string): DataCheckRuns => {
      this.analysisLog("warn", "ProjectDataAnalysis.rowCheckRuns", e, { file, why, mission, row })
      return { state: "unavailable" }
    }
    let db: SqliteDb
    try {
      db = this.openAnalysisDb(file)
    } catch (e) {
      return unavailable(e, "open")
    }
    try {
      const app = Number(Object.values(db.get<Record<string, unknown>>("PRAGMA application_id") ?? {})[0] ?? 0)
      if (app !== DATA_APPLICATION_ID) return unavailable(null, "application_id")
      if (!db.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'meta_check_run'")) return unavailable(null, "no-table")
      // Newest run per document of this mission and row (ran_at, then id: two runs in one millisecond keep the later).
      const rows = db.all<{ document_id: string; revision_no: number; data_value_mismatch: number; data_ref_unknown: number; ran_at: string }>(
        `SELECT c.document_id, c.revision_no, c.data_value_mismatch, c.data_ref_unknown, c.ran_at
           FROM meta_check_run c
          WHERE c.mission = ?1 AND c.mission_row = ?2
            AND c.id = (SELECT c2.id FROM meta_check_run c2
                         WHERE c2.mission = ?1 AND c2.mission_row = ?2 AND c2.document_id = c.document_id
                         ORDER BY c2.ran_at DESC, c2.id DESC LIMIT 1)
          ORDER BY c.document_id LIMIT ?3`,
        [mission, row, CHECK_RUN_DOCUMENTS_MAX],
      )
      const runs: DataCheckRun[] = rows.map((r) => ({
        documentId: String(r.document_id),
        revisionNo: Number(r.revision_no),
        dataValueMismatch: Number(r.data_value_mismatch ?? 0),
        dataRefUnknown: Number(r.data_ref_unknown ?? 0),
        ranAt: Number.isFinite(Date.parse(String(r.ran_at))) ? Date.parse(String(r.ran_at)) : 0,
      }))
      return { state: "records", runs }
    } catch (e) {
      return unavailable(e, "read")
    } finally {
      try {
        db.close()
      } catch {
        // already closed
      }
    }
  }
}
