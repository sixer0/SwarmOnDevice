/**
 * Swarm 1.3.7 group G row G-6c: the core of `studio_data_query` (spec G 3.7 lines 189-194 and 5.1; register rev 3
 * sections 1 row 6, 2.1 row 33, 3.1 rows 16-17, 4 "saved query", "query run", "register entry src", "data-log line",
 * 5 rows 11 and 15-16 and 39; delta collection rule 3.2, 3.3 and 4.3; delta query process 3.5; decision U17).
 *
 * One call:
 *  1. Input checks before anything is opened: exactly one of `sql` / `view` / `queryId`; `sql` at most
 *     `QUERY_SQL_MAX_CHARS`; `params` at most `QUERY_PARAMS_MAX` strings, finite numbers or null; `limit` an integer
 *     1 - `QUERY_ROWS_MAX` (default `QUERY_ROWS_DEFAULT`); `save` only with `sql` and only with `row`; shape of `view`
 *     (`v_<purpose>`) and `queryId` (`Q-NNNN`). Any of these -> `DATA_QUERY_INVALID`.
 *  2. With `row`: the tool layer's row-running check (`deps.checkRow`, G-1c preamble bound by G-9a).
 *  3. The project database of the mission, resolved per call (G-P2 `openMission`); no file -> `DATA_DB_MISSING`.
 *     `view` must be a view of the file and `queryId` an active `meta_query` row, else `DATA_QUERY_UNKNOWN`. `save`
 *     checks `purpose` with the name rule (G-2a `checkName`, with the project's abbreviations).
 *  4. The SQL runs in the query process only (G-6b1 `queryClient`: main's broker in production, the child_process
 *     stand-in in tests): guards of G-6a, caps and hash of G-6b1, the 5 s kill of G-6b2. A failure keeps its code
 *     (`DATA_QUERY_MULTI`, `_DENIED`, `_NOT_READ_ONLY`, `_INVALID`, `_TIMEOUT`, `_UNAVAILABLE`, `DATA_FILE_*`); nothing
 *     is written.
 *  5. With `row`: one write turn records the run as the next `R-NNNNNN` in `meta_query_run` (the U17 evidence the
 *     done gate reads, G-14b/G-14d) and, with `save`, the SQL as the next `Q-NNNN` in `meta_query` (an active saved
 *     query with the same SQL sha256 is reused, never duplicated).
 *  6. The reply: columns, rows, counts, `resultSha256`, `schemaVersion`, `queryId`, `runId`; with a citable result
 *     (a saved query or a view) and a logged run, the F4 token `data:Q-NNNN#<16 hex>` / `data:v_<purpose>#<16 hex>`
 *     and the `data-log:` line; for one numeric cell whose column is a concept with a unit, the `registerEntry`
 *     `{v, dec, unit, mark: "DITURUNKAN", src}`; one Indonesian sentence for the person.
 *
 * R-G6: returned cells and column names are source text (crawled content may sit in them). This core returns them as
 * the query process gave them; the tool layer (`query-tool.ts`) neutralises and fences them before an agent sees them.
 * R-G11: log lines and the `data-log:` line carry ids, names and counts, never SQL text, parameters or cell values.
 *
 * Imports stay erasable TypeScript without the vendored tool kit, so the guard tests run under Node.
 */
import { createHash } from "node:crypto"
import { StoreError } from "../../store/errors.ts"
import type { SqliteDb } from "../../store/driver-types.ts"
import { DataToolError, isDataToolError } from "../../data-store/codes.ts"
import { QUERY_CELL_TEXT_MAX_BYTES, QUERY_PARAMS_MAX, QUERY_ROWS_DEFAULT, QUERY_ROWS_MAX, QUERY_SQL_MAX_CHARS, RESULT_SHA_PREFIX_HEX } from "../../data-store/constants.ts"
import type { DataLogger, DataStoreHost } from "../../data-store/data-host.ts"
import type { MissionPathDeps } from "../../data-store/data-path.ts"
import { checkName, NAME_MAX_LENGTH, NAME_PATTERN, quoteIdentifier } from "../../data-store/names.ts"
import type { QueryClient } from "../../data-store/query-client.ts"
import type { QueryCell, QueryResultOk } from "../../data-store/query-process.ts"
import type { DataQueryInput, DataQueryOutput, DataRegisterEntry } from "../../data-store/types.ts"

/** Register 4 "saved query". */
export const QUERY_ID_PATTERN = /^Q-[0-9]{4}$/
/** Register 4 "view" `v_<purpose>`, the purpose under the name rule (pattern and length). */
export const VIEW_NAME_PATTERN = new RegExp(`^v_${NAME_PATTERN.source.slice(1, -1)}$`)
/** F4 token and register `src` prefix (register 4; collection delta 3.2). */
export const QUERY_TOKEN_PREFIX = "data:"
/** Sources named in one `data-log:` line before the rest is counted (`+n`). */
const LOG_SOURCES_SHOWN = 10
/** View nesting followed when the line names the sources behind a view. */
const VIEW_DEPTH_MAX = 3

/** @internal test seam */
export interface DataQueryDeps {
  host: DataStoreHost
  /** Mission -> stored project folder, and the session root (`fileRoot`). */
  paths: MissionPathDeps
  /** G-6b1 query client (main's broker, or the stand-in in tests). Never null: no broker is the client's refusal. */
  query: QueryClient
  /** G-1c preamble (bound by G-9a): refuses `DATA_ROW_NOT_RUNNING` unless `row` is running. Called only with `row`. */
  checkRow?: (mission: string, row: string) => void | Promise<void>
  /** Clock for `ran_at`, `created_at`, `updated_at` (ISO 8601 UTC). */
  now?: () => Date
  /** Persistent log (the host wires it); ids, codes and counts only. */
  log?: DataLogger
}

type Source = { kind: "sql"; sql: string } | { kind: "view"; view: string } | { kind: "query"; queryId: string }

interface Checked {
  source: Source
  params: QueryCell[]
  limit: number
  purpose?: string
}

const invalid = (message: string, details: Record<string, unknown> = {}) => new DataToolError("DATA_QUERY_INVALID", message, details)

/** Step 1 (the closed schema of `query-tool.ts` runs first; these checks hold for any caller). */
/** @internal test seam */
export function checkQueryInput(input: DataQueryInput): Checked {
  if (!input || typeof input !== "object") throw invalid("the query input is not an object.")
  const raw = input as unknown as Record<string, unknown>
  if (typeof raw.mission !== "string" || raw.mission.length === 0) throw invalid("mission is required.", { field: "mission" })
  if (raw.row !== undefined && (typeof raw.row !== "string" || raw.row.length === 0)) throw invalid("row must be a non-empty string.", { field: "row" })
  const given = (["sql", "view", "queryId"] as const).filter((k) => raw[k] !== undefined)
  if (given.length !== 1) throw invalid("give exactly one of sql, view or queryId.", { given })
  let source: Source
  if (given[0] === "sql") {
    if (typeof raw.sql !== "string" || raw.sql.trim().length === 0) throw invalid("sql must be one SELECT or WITH statement.", { field: "sql" })
    if (raw.sql.length > QUERY_SQL_MAX_CHARS) throw invalid(`sql is longer than ${QUERY_SQL_MAX_CHARS} characters.`, { field: "sql", max: QUERY_SQL_MAX_CHARS })
    source = { kind: "sql", sql: raw.sql }
  } else if (given[0] === "view") {
    if (typeof raw.view !== "string" || !VIEW_NAME_PATTERN.test(raw.view) || raw.view.length > NAME_MAX_LENGTH + 2) {
      throw invalid("view is the name of a project view, v_<purpose> (e.g. v_price_by_vendor).", { field: "view" })
    }
    source = { kind: "view", view: raw.view }
  } else {
    if (typeof raw.queryId !== "string" || !QUERY_ID_PATTERN.test(raw.queryId)) throw invalid("queryId is a saved query id, Q-NNNN (e.g. Q-0007).", { field: "queryId" })
    source = { kind: "query", queryId: raw.queryId }
  }
  const params = raw.params ?? []
  if (!Array.isArray(params) || params.length > QUERY_PARAMS_MAX) throw invalid(`params is a list of at most ${QUERY_PARAMS_MAX} values.`, { field: "params", max: QUERY_PARAMS_MAX })
  if (!params.every((p) => p === null || typeof p === "string" || (typeof p === "number" && Number.isFinite(p)))) {
    throw invalid("each param is a string, a finite number or null.", { field: "params" })
  }
  const limit = raw.limit ?? QUERY_ROWS_DEFAULT
  if (typeof limit !== "number" || !Number.isInteger(limit) || limit < 1 || limit > QUERY_ROWS_MAX) {
    throw invalid(`limit is a whole number from 1 to ${QUERY_ROWS_MAX}.`, { field: "limit", max: QUERY_ROWS_MAX })
  }
  let purpose: string | undefined
  if (raw.save !== undefined) {
    const save = raw.save as Record<string, unknown> | null
    if (!save || typeof save !== "object" || Array.isArray(save) || typeof save.purpose !== "string" || Object.keys(save).some((k) => k !== "purpose")) {
      throw invalid("save is {purpose}, the purpose a name like price_by_vendor.", { field: "save" })
    }
    if (source.kind !== "sql") throw invalid("save stores new SQL; a view or a saved query is cited as it is.", { field: "save" })
    if (raw.row === undefined) throw invalid("save needs row: name the running row that saves the query.", { field: "row" })
    purpose = save.purpose
  }
  return { source, params: params as QueryCell[], limit, ...(purpose !== undefined ? { purpose } : {}) }
}

export function sha256Hex(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex")
}

/** The SQL a `view` call runs (and whose sha256 its run records); G-8 re-runs a `data:v_...` citation the same way. */
export function viewQuerySql(view: string): string {
  return `SELECT * FROM ${quoteIdentifier(view)}`
}

/** `data:Q-NNNN#<16 hex>` or `data:v_<purpose>#<16 hex>` (register 4; one form for a register `src` and an F4 token). */
/** @internal test seam */
export function queryToken(ref: { queryId: string } | { view: string }, resultSha256: string): string {
  const name = "queryId" in ref ? ref.queryId : ref.view
  return `${QUERY_TOKEN_PREFIX}${name}#${resultSha256.slice(0, RESULT_SHA_PREFIX_HEX)}`
}

/** `1420` -> `1 420` (collection delta 4.3 example). */
function grouped(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ")
}
/** `1420` -> `1.420` (Indonesian sentence). */
function groupedId(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".")
}

/** `data-log: query <token> <what> | <n> rows | sources <ids> | <mission>/<row>` (collection delta 4.3; R-G11). */
/** @internal test seam */
export function queryLogLine(o: { token: string; what: string; rows: number; sources: readonly string[]; mission: string; row: string }): string {
  const shown = o.sources.slice(0, LOG_SOURCES_SHOWN)
  const rest = o.sources.length - shown.length
  const sources = shown.length === 0 ? "-" : `${shown.join(", ")}${rest > 0 ? `, +${rest}` : ""}`
  return `data-log: query ${o.token} ${o.what} | ${grouped(o.rows)} rows | sources ${sources} | ${o.mission}/${o.row}`
}

/** Decimal places of `v` for a register entry (Studio `RegisterEntry.dec` is 0-3). */
export function decimalsOf(v: number): 0 | 1 | 2 | 3 {
  if (Number.isInteger(v)) return 0
  const s = String(v)
  if (/e/i.test(s)) return 3
  const frac = s.split(".")[1]?.length ?? 0
  return Math.min(3, frac) as 0 | 1 | 2 | 3
}

// ---- reads on the project database (bounded metadata lookups on the host handle) ----

interface SavedQuery {
  id: string
  purpose: string
  sql: string
  sql_sha256: string
}

function savedQuery(db: SqliteDb, id: string): SavedQuery | undefined {
  return db.get<SavedQuery>(`SELECT "id", "purpose", "sql", "sql_sha256" FROM "meta_query" WHERE "id" = ? AND "status" = 'active'`, [id])
}

function viewExists(db: SqliteDb, view: string): boolean {
  return db.get(`SELECT 1 AS x FROM sqlite_master WHERE type = 'view' AND name = ?`, [view]) !== undefined
}

function projectAbbreviations(db: SqliteDb): Set<string> {
  return new Set(db.all<{ abbreviation: string }>(`SELECT "abbreviation" FROM "meta_abbreviation"`).map((r) => r.abbreviation))
}

/**
 * Register sources behind the SQL, for the `data-log:` line (ids only). Tables and views are found by name in the SQL
 * text (word match against `sqlite_master`), views followed through their own SQL up to `VIEW_DEPTH_MAX`:
 * `src_` tables -> `meta_dataset.source`; `ent_<entity>` -> the sources of the datasets mapped to the entity's concepts;
 * `attr_value` (G-V5 G13-2) -> the sources of the datasets mapped to the concepts it reads: the active concept ids named
 * in the SQL or a followed view's SQL (for example `concept_id = 'vendor.price'`), or every active concept when none is
 * named. Metadata only, never a scan of data rows (the host thread runs no unbounded read, R-G9), so the distinct
 * `source_ref` of the rows read is not used (verification/08_g_walkthrough.md ISSUE G13-2, suggested fix).
 */
function querySources(db: SqliteDb, sql: string): string[] {
  const objects = db.all<{ name: string; type: string; sql: string | null }>(
    `SELECT name, type, sql FROM sqlite_master WHERE type IN ('table', 'view') AND (name GLOB 'src_*' OR name GLOB 'ent_*' OR name GLOB 'v_*' OR name = 'attr_value')`,
  )
  const byName = new Map(objects.map((o) => [o.name, o]))
  const named = (text: string) => {
    const words = new Set(text.toLowerCase().match(/[a-z_][a-z0-9_]*/g) ?? [])
    return [...words].filter((w) => byName.has(w))
  }
  const seen = new Set<string>()
  // the SQL texts read: the query and every followed view (for the concept ids an attr_value read names)
  const texts = [sql]
  let frontier = named(sql)
  for (let depth = 0; frontier.length > 0 && depth <= VIEW_DEPTH_MAX; depth++) {
    const next: string[] = []
    for (const name of frontier) {
      if (seen.has(name)) continue
      seen.add(name)
      const o = byName.get(name)!
      if (o.type === "view" && o.sql) {
        texts.push(o.sql)
        next.push(...named(o.sql))
      }
    }
    frontier = next
  }
  const sources = new Set<string>()
  for (const name of seen) {
    if (name.startsWith("src_")) {
      for (const r of db.all<{ source: string }>(`SELECT DISTINCT "source" FROM "meta_dataset" WHERE "table_name" = ?`, [name])) sources.add(r.source)
    } else if (name.startsWith("ent_")) {
      const entity = name.slice(4)
      for (const r of db.all<{ source: string }>(
        `SELECT DISTINCT d."source" AS source FROM "meta_mapping" m JOIN "meta_dataset" d ON d."name" = m."dataset" JOIN "meta_concept" c ON c."id" = m."concept_id"
          WHERE c."entity" = ? AND m."status" = 'active'`,
        [entity],
      ))
        sources.add(r.source)
    } else if (name === "attr_value") {
      for (const source of attrValueSources(db, texts)) sources.add(source)
    }
  }
  return [...sources].sort()
}

/**
 * Sources behind an `attr_value` read (G13-2): the distinct `meta_dataset.source` of the active mappings of the active
 * concepts named in `texts` (an `<entity>.<attribute>` word that is an active concept id), or of every active concept
 * when no text names one. Metadata only (R-G9).
 */
function attrValueSources(db: SqliteDb, texts: readonly string[]): string[] {
  const active = new Set(db.all<{ id: string }>(`SELECT "id" FROM "meta_concept" WHERE "status" = 'active'`).map((r) => r.id))
  const named = new Set<string>()
  for (const text of texts) for (const w of text.toLowerCase().match(/[a-z_][a-z0-9_]*\.[a-z_][a-z0-9_]*/g) ?? []) if (active.has(w)) named.add(w)
  const concepts = named.size > 0 ? [...named] : [...active]
  const sources = new Set<string>()
  for (const concept of concepts) {
    for (const r of db.all<{ source: string }>(
      `SELECT DISTINCT d."source" AS source FROM "meta_mapping" m JOIN "meta_dataset" d ON d."name" = m."dataset" WHERE m."concept_id" = ? AND m."status" = 'active'`,
      [concept],
    ))
      sources.add(r.source)
  }
  return [...sources]
}

/** The unit of result column `column` when it names exactly one unit across the active concepts it can be. */
function unitOfColumn(db: SqliteDb, column: string): string | undefined {
  const rows = db.all<{ unit: string }>(
    `SELECT DISTINCT "unit" FROM "meta_concept" WHERE "status" = 'active' AND "unit" IS NOT NULL AND "unit" <> '' AND ("id" = ?1 OR "attribute" = ?1)`,
    [column],
  )
  return rows.length === 1 ? rows[0]!.unit : undefined
}

function nextQueryId(db: SqliteDb): string {
  const last = db.get<{ id: string }>(`SELECT "id" FROM "meta_query" ORDER BY "id" DESC LIMIT 1`)
  const n = last ? Number(last.id.slice(2)) + 1 : 1
  if (n > 9_999) throw invalid("the project database holds 9 999 saved queries, the most a query id can number; cite an existing one.", { limit: "queries" })
  return `Q-${String(n).padStart(4, "0")}`
}

function nextRunId(db: SqliteDb): string {
  const last = db.get<{ id: string }>(`SELECT "id" FROM "meta_query_run" ORDER BY "id" DESC LIMIT 1`)
  const n = last ? Number(last.id.slice(2)) + 1 : 1
  if (n > 999_999) throw invalid("the project database holds 999 999 query runs, the most a run id can number.", { limit: "runs" })
  return `R-${String(n).padStart(6, "0")}`
}

function sentence(o: { label: string; rows: number; shown: number; truncated: boolean; runId?: string; row?: string; citable: boolean }): string {
  const cut = o.truncated ? ` (dipotong: ${groupedId(o.shown)} baris ditampilkan)` : ""
  const logged = o.runId ? `; jalannya tercatat sebagai ${o.runId} untuk baris ${o.row}` : ""
  const cite = o.citable ? "" : "; simpan dengan save agar hasilnya dapat dikutip"
  return `${o.label} menghasilkan ${groupedId(o.rows)} baris${cut}${logged}${cite}.`
}

/** A returned cell the query process cut at the cell cap (G-6b1 `cutText`: at most the cap, ended with "…"). */
function isCutCell(c: QueryCell): boolean {
  return typeof c === "string" && c.endsWith("…") && Buffer.byteLength(c) > QUERY_CELL_TEXT_MAX_BYTES - 8
}

/**
 * `studio_data_query`. Throws `DataToolError` (DATA_QUERY_INVALID, DATA_QUERY_UNKNOWN, DATA_QUERY_MULTI,
 * DATA_QUERY_DENIED, DATA_QUERY_NOT_READ_ONLY, DATA_QUERY_TIMEOUT, DATA_QUERY_UNAVAILABLE, DATA_DB_MISSING, DATA_BUSY,
 * DATA_FILE_FOREIGN, DATA_FILE_INVALID, DATA_NAME_INVALID, DATA_NAME_ABBREVIATION, DATA_ROW_NOT_RUNNING) or
 * `StoreError` (PATH_OUTSIDE_ROOT, MISSION_NOT_FOUND, PROJECT_UNWRITABLE); nothing is written on a refusal.
 */
export async function queryData(input: DataQueryInput, deps: DataQueryDeps): Promise<DataQueryOutput> {
  const ctx = { mission: input?.mission, row: input?.row }
  try {
    return await runQuery(input, deps)
  } catch (e) {
    const code = (e as { code?: string }).code ?? "INTERNAL"
    const known = isDataToolError(e) || e instanceof StoreError
    // R-G11: codes, ids and counts; never SQL text, parameters or cell values.
    deps.log?.(known ? "warn" : "error", "queryData", known ? null : e, { ...ctx, code, reason: (e as { details?: { reason?: unknown } }).details?.reason ?? null })
    throw e
  }
}

async function runQuery(input: DataQueryInput, deps: DataQueryDeps): Promise<DataQueryOutput> {
  const checked = checkQueryInput(input)
  const { mission, row } = input
  const now = deps.now ?? (() => new Date())
  if (row !== undefined) await deps.checkRow?.(mission, row)

  const opened = deps.host.openMission(mission, deps.paths, { create: false })
  if ("missing" in opened) {
    throw new DataToolError("DATA_DB_MISSING", "the project has no database yet; run studio_data_open with create: true first.", { mission })
  }
  const dbPath = deps.host.pathFor(mission, deps.paths).file

  // Step 3: what runs, from the current file.
  const plan = deps.host.readMission(mission, deps.paths, (db) => {
    const s = checked.source
    if (s.kind === "query") {
      const q = savedQuery(db, s.queryId)
      if (!q) throw new DataToolError("DATA_QUERY_UNKNOWN", `${s.queryId} is not an active saved query of this project; list saved queries or save the SQL first (save: {purpose}).`, { queryId: s.queryId })
      return { sql: q.sql, sqlSha256: q.sql_sha256, queryId: q.id, what: q.purpose.replace(/_/g, " ") }
    }
    if (s.kind === "view") {
      if (!viewExists(db, s.view)) throw new DataToolError("DATA_QUERY_UNKNOWN", `${s.view} is not a view of this project; create it with studio_data_migrate createView.`, { view: s.view })
      const sql = viewQuerySql(s.view)
      return { sql, sqlSha256: sha256Hex(sql), view: s.view, what: s.view }
    }
    if (checked.purpose !== undefined) checkName(checked.purpose, projectAbbreviations(db))
    return { sql: s.sql, sqlSha256: sha256Hex(s.sql), what: checked.purpose?.replace(/_/g, " ") ?? "ad hoc" }
  }) as { sql: string; sqlSha256: string; queryId?: string; view?: string; what: string }

  // Step 4: the query process.
  const result = await deps.query.run({ dbPath, sql: plan.sql, params: checked.params, limits: { rows: checked.limit } })
  if (!result.ok) throw new DataToolError(result.code, result.message, result.details ?? {})
  const ok: QueryResultOk = result

  // Step 5: the run (and a save) in one write turn.
  let queryId = plan.queryId
  let runId: string | undefined
  if (row !== undefined) {
    const at = now().toISOString()
    const { value } = await deps.host.writeMission(
      mission,
      deps.paths,
      (db) => {
        let qid = queryId
        if (checked.purpose !== undefined) {
          const same = db.get<{ id: string }>(`SELECT "id" FROM "meta_query" WHERE "sql_sha256" = ? AND "status" = 'active' ORDER BY "id" LIMIT 1`, [plan.sqlSha256])
          if (same) qid = same.id
          else {
            qid = nextQueryId(db)
            db.run(`INSERT INTO "meta_query" ("id", "purpose", "sql", "sql_sha256", "status", "mission", "mission_row", "created_at", "updated_at") VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`, [
              qid,
              checked.purpose,
              plan.sql,
              plan.sqlSha256,
              mission,
              row,
              at,
              at,
            ])
          }
        }
        const rid = nextRunId(db)
        db.run(
          `INSERT INTO "meta_query_run" ("id", "kind", "query_id", "view", "sql_sha256", "result_sha256", "row_count", "mission", "mission_row", "ran_at") VALUES (?, 'query', ?, ?, ?, ?, ?, ?, ?, ?)`,
          [rid, qid ?? null, plan.view ?? null, plan.sqlSha256, ok.resultSha256, ok.rowCount, mission, row, at],
        )
        return { queryId: qid, runId: rid }
      },
      { row },
    )
    queryId = value.queryId
    runId = value.runId
  }

  // Step 6: the reply.
  const ref = queryId !== undefined ? { queryId } : plan.view !== undefined ? { view: plan.view } : undefined
  const token = ref ? queryToken(ref, ok.resultSha256) : undefined
  const meta = deps.host.readMission(mission, deps.paths, (db) => ({
    unit: token && ok.columns.length === 1 && ok.rowCount === 1 && ok.rows.length === 1 && typeof ok.rows[0]![0] === "number" ? unitOfColumn(db, ok.columns[0]!) : undefined,
    sources: runId && token ? querySources(db, plan.sql) : [],
  }))
  let registerEntry: DataRegisterEntry | undefined
  if (token && meta.unit !== undefined) {
    const v = ok.rows[0]![0] as number
    registerEntry = { v, dec: decimalsOf(v), unit: meta.unit, mark: "DITURUNKAN", src: token }
  }
  const truncatedCells = ok.rows.reduce((n, r) => n + r.filter(isCutCell).length, 0)
  const evidence = runId && token ? { evidence: token, dataLog: queryLogLine({ token, what: plan.what, rows: ok.rowCount, sources: meta.sources, mission, row: row! }) } : {}
  const label = queryId ? `Kueri ${queryId}` : plan.view ? `Tampilan ${plan.view}` : "Kueri ad hoc"
  deps.log?.("info", "queryData", null, { mission, row: row ?? null, queryId: queryId ?? null, view: plan.view ?? null, runId: runId ?? null, rowCount: ok.rowCount, truncated: ok.truncated, ms: ok.ms })
  return {
    columns: ok.columns,
    rows: ok.rows,
    rowCount: ok.rowCount,
    truncated: ok.truncated,
    ...(truncatedCells > 0 ? { truncatedCells } : {}),
    resultSha256: ok.resultSha256,
    schemaVersion: opened.schemaVersion,
    ...(queryId !== undefined ? { queryId } : {}),
    ...(runId !== undefined ? { runId } : {}),
    ...(registerEntry ? { registerEntry } : {}),
    ...evidence,
    sentence: sentence({ label, rows: ok.rowCount, shown: ok.rows.length, truncated: ok.truncated, runId, row, citable: token !== undefined }),
  }
}
