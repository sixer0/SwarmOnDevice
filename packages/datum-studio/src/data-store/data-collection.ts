/**
 * Swarm 1.3.7 group G row G-14c: the project-database reader of the row done gate, extended for the collection check
 * (collection delta 4.1, 4.2; register G rev 2 #49 `DATA_COLLECTION_NOT_STORED`, `DATA_RAW_IN_MARKDOWN`; owner rule
 * U16; decision C103: G-14c extends G-14b's reader in a new file).
 *
 * `ProjectDataCollection` is G-14b's `ProjectDataEvidence` (F4 tokens) plus the two G-14c questions:
 * - `rowInputs`: how many `meta_import`, `meta_upsert`, `meta_query_run` records of one mission and row were written at
 *   or after the row's start. Three bounded aggregates over the `(mission, mission_row)` indexes of D0001, one
 *   read-only connection, closed in `finally`. No value, cell text or SQL text is read; the log names the file and the
 *   error, never a record (R-G11).
 * - `rawTableRows`: the bounded Markdown table-row count of raw-table.ts.
 *
 * Times: the data tools write `created_at` / `ran_at` as `Date.toISOString()` text (import-core.ts, abbreviations.ts,
 * migrate.ts), so a text comparison with the start time in the same form is a time comparison.
 *
 * Fail closed as G-14b: a file SQLite cannot open, a foreign `application_id`, a missing table or a read error answer
 * `unavailable`, which the gate refuses for a marked collection row and never turns into a pass.
 */
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../store/driver-types.ts"
import type { DataEvidenceReader, DataRowInputs } from "../store/mission/output-gate.ts"
import { DATA_APPLICATION_ID } from "./constants.ts"
import { ProjectDataEvidence, projectDataFile, type ProjectDataEvidenceOptions } from "./data-evidence.ts"
import type { DataLogger } from "./data-host.ts"
import { markdownFileTableRows } from "./raw-table.ts"

/** The tables `rowInputs` counts, with their time column (D0001). */
const INPUT_TABLES = [
  ["imports", "meta_import", "created_at"],
  ["upserts", "meta_upsert", "created_at"],
  ["queryRuns", "meta_query_run", "ran_at"],
] as const

/** The `MissionStoreHost.dataEvidence` reader with the G-14c collection questions. */
export class ProjectDataCollection extends ProjectDataEvidence implements DataEvidenceReader {
  private readonly collectionLog: DataLogger
  private readonly openCollectionDb: (file: string) => SqliteDb

  constructor(opts: ProjectDataEvidenceOptions = {}) {
    super(opts)
    this.collectionLog = opts.log ?? (() => {})
    this.openCollectionDb = opts.openDb ?? ((file) => openSqlite(file, { readonly: true }))
  }

  rowInputs(projectDir: string, mission: string, row: string, since: number): DataRowInputs {
    const file = projectDataFile(projectDir)
    if (file === null) return { state: "no-database" }
    const unavailable = (e: unknown, why: string): DataRowInputs => {
      this.collectionLog("warn", "ProjectDataCollection.rowInputs", e, { file, why, mission, row })
      return { state: "unavailable" }
    }
    const at = Number.isFinite(since) ? new Date(Math.max(0, since)).toISOString() : new Date(0).toISOString()
    let db: SqliteDb
    try {
      db = this.openCollectionDb(file)
    } catch (e) {
      return unavailable(e, "open")
    }
    try {
      const app = Number(Object.values(db.get<Record<string, unknown>>("PRAGMA application_id") ?? {})[0] ?? 0)
      if (app !== DATA_APPLICATION_ID) return unavailable(null, "application_id")
      const out = { imports: 0, upserts: 0, queryRuns: 0 }
      for (const [key, table, col] of INPUT_TABLES) {
        if (!db.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", [table])) return unavailable(null, "no-table")
        // 1.3.7 C114: a studio_data_check re-run (meta_query_run kind 'check') is not analysis evidence (U17)
        const notCheck = table === "meta_query_run" ? " AND kind <> 'check'" : ""
        const r = db.get<{ n: number }>(`SELECT count(*) AS n FROM "${table}" WHERE mission = ? AND mission_row = ? AND "${col}" >= ?${notCheck}`, [mission, row, at])
        out[key] = Number(r?.n ?? 0)
      }
      return { state: "records", ...out }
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

  rawTableRows(projectDir: string, rel: string): number | null {
    return markdownFileTableRows(projectDir, rel)
  }
}
