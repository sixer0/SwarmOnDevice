/**
 * Swarm 1.3.7 group G row G-14b: the project-database evidence reader of the row done gate (collection delta 3.2,
 * register G rev 2 section 6 "F4 output tokens", `MissionStoreHost.dataEvidence`; owner rules U16, U17).
 *
 * The done gate (`output-gate.ts rowOutputEvidence`) asks one question per F4 token: which records of the token's kind
 * and key exist, does one belong to this mission and row, and when was that one written. This module answers it from
 * `<projectDir>/docs/00_register/data/project.sqlite` and nothing else; the gate turns the answer into a verdict
 * (`data-record`, `data-foreign`, `OUTPUT_STALE`, or the row closes).
 *
 * - Read-only and bounded: one read-only connection per question, one primary-key lookup (`meta_import`,
 *   `meta_upsert`) or one aggregate over the runs of one saved query or view (`meta_query_run`), then closed. No value,
 *   cell text or SQL text is read; the log names the file, the token kind and the error, never the key (R-G11).
 * - The file is found by an lstat walk (`docs`, `00_register`, `data` real folders, `project.sqlite` a regular file,
 *   no link anywhere), as the gate's own file walk. Absent -> `no-database`.
 * - Fail closed: a file SQLite cannot open, a foreign `application_id`, or a missing table answer `unavailable`, which
 *   the gate refuses (`OUTPUT_MISSING` cause `data-unavailable`); it never lets a token pass.
 *
 * Synchronous, because the done gate runs inside the store's write transaction. Reads do not block the data host's
 * writer (WAL); the host checkpoints after every write, so the main file is current (G-1a).
 */
import { lstatSync } from "node:fs"
import { isAbsolute, join } from "node:path"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../store/driver-types.ts"
import type { DataEvidenceFacts, DataEvidenceReader } from "../store/mission/output-gate.ts"
import type { DataEvidenceRef } from "../store/mission/output-target.ts"
import { DATA_APPLICATION_ID } from "./constants.ts"
import type { DataLogger } from "./data-host.ts"
import { DATA_DIR_SEGMENTS, DATA_FILE_NAME } from "./data-path.ts"

interface ProjectDataEvidenceOptions {
  log?: DataLogger
  /** Test seam: how the file is opened (default: the store driver, read-only). */
  openDb?: (file: string) => SqliteDb
}

/**
 * `<projectDir>/docs/00_register/data/project.sqlite` when it exists as a regular file reached through real folders.
 * @internal test seam
 */
export function projectDataFile(projectDir: string): string | null {
  if (typeof projectDir !== "string" || !isAbsolute(projectDir)) return null
  let cur = projectDir
  for (const seg of DATA_DIR_SEGMENTS) {
    cur = join(cur, seg)
    const st = lstatOrNull(cur)
    if (!st || st.isSymbolicLink() || !st.isDirectory()) return null
  }
  const file = join(cur, DATA_FILE_NAME)
  const st = lstatOrNull(file)
  if (!st || st.isSymbolicLink() || !st.isFile()) return null
  return file
}

function lstatOrNull(p: string) {
  try {
    return lstatSync(p, { throwIfNoEntry: false }) ?? null
  } catch {
    return null
  }
}

/** ISO `...Z` text of a data-store timestamp column -> ms; anything unreadable is 0 (older than every row start). */
function msOf(v: unknown): number {
  const n = typeof v === "string" ? Date.parse(v) : NaN
  return Number.isFinite(n) ? n : 0
}

const TABLE_OF: Record<DataEvidenceRef["kind"], string> = {
  import: "meta_import",
  upsert: "meta_upsert",
  query: "meta_query_run",
  view: "meta_query_run",
}

type Unavailable = { state: "unavailable" }
type NoDatabase = { state: "no-database" }

/** The `MissionStoreHost.dataEvidence` reader the Studio store hands to the mission store. */
export class ProjectDataEvidence implements DataEvidenceReader {
  protected readonly log: DataLogger
  protected readonly openDb: (file: string) => SqliteDb

  constructor(opts: ProjectDataEvidenceOptions = {}) {
    this.log = opts.log ?? (() => {})
    this.openDb = opts.openDb ?? ((file) => openSqlite(file, { readonly: true }))
  }

  hasDatabase(projectDir: string): boolean {
    return projectDataFile(projectDir) !== null
  }

  facts(projectDir: string, ref: DataEvidenceRef, mission: string, row: string): DataEvidenceFacts {
    return this.withDataFile(projectDir, "ProjectDataEvidence.facts", { kind: ref.kind, mission, row }, (db, unavailable) => {
      const table = TABLE_OF[ref.kind]
      if (!db.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?", [table])) return unavailable(null, "no-table")
      if (ref.kind === "import" || ref.kind === "upsert") {
        const r = db.get<{ mission: string; mission_row: string; at: string }>(`SELECT mission, mission_row, created_at AS at FROM "${table}" WHERE id = ?`, [ref.id])
        if (!r) return { state: "records", own: null, foreign: false }
        const mine = r.mission === mission && r.mission_row === row
        return { state: "records", own: mine ? msOf(r.at) : null, foreign: !mine }
      }
      const [col, key] = ref.kind === "query" ? ["query_id", ref.queryId] : ["view", ref.view]
      // One aggregate over the runs of one saved query or view whose result hash starts with the token's hex.
      const r = db.get<{ own: string | null; other: number | null }>(
        `SELECT max(CASE WHEN mission = ?1 AND mission_row = ?2 THEN ran_at END) AS own,
                max(CASE WHEN mission = ?1 AND mission_row = ?2 THEN 0 ELSE 1 END) AS other
           FROM meta_query_run WHERE "${col}" = ?3 AND substr(result_sha256, 1, ?4) = ?5`,
        [mission, row, key, ref.hash.length, ref.hash],
      )
      return { state: "records", own: r?.own == null ? null : msOf(r.own), foreign: Number(r?.other ?? 0) === 1 }
    })
  }

  /**
   * 1.3.8 row 76.1 (spec data D-1 R-2): the skeleton every question shares. No file -> `no-database`; then one
   * read-only connection through `openDb` (`why` "open"), the `application_id` check ("application_id"), the
   * question's own table checks and query in `fn`, a throw -> "read", and a close in `finally` whose error is swallowed.
   * `unavailable` logs one `warn` under the question's `source` with `{file, ...context, why}`.
   */
  protected withDataFile<T>(
    projectDir: string,
    source: string,
    context: Record<string, unknown>,
    fn: (db: SqliteDb, unavailable: (e: unknown, why: string) => Unavailable) => T,
  ): T | NoDatabase | Unavailable {
    const file = projectDataFile(projectDir)
    if (file === null) return { state: "no-database" }
    const unavailable = (e: unknown, why: string): Unavailable => {
      this.log("warn", source, e, { file, ...context, why })
      return { state: "unavailable" }
    }
    let db: SqliteDb
    try {
      db = this.openDb(file)
    } catch (e) {
      return unavailable(e, "open")
    }
    try {
      const app = Number(Object.values(db.get<Record<string, unknown>>("PRAGMA application_id") ?? {})[0] ?? 0)
      if (app !== DATA_APPLICATION_ID) return unavailable(null, "application_id")
      return fn(db, unavailable)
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
