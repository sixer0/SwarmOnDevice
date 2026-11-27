/**
 * Swarm 1.3.7 group G row G-3a: the import core of `studio_data_import` for CSV, Markdown tables and JSON (spec G 3.2
 * lines 124-137; register rev 2 sections 2.1, 3.1 rows 4-6, 3.2, 4 and 5 rows 19 and 21; delta collection rule 3.3 and
 * 4.3; security R-G1, R-G3, R-G4, R-G8, R-G11). XLSX is added by G-3b (writer 2 of 2 of the import files).
 *
 * One call:
 *  1. Input checks before anything is opened: `source` id pattern (else `DATA_SOURCE_UNKNOWN`), dataset name rule 4.2
 *     (`DATA_NAME_INVALID` / `DATA_NAME_ABBREVIATION`, project abbreviations from `meta_abbreviation`), enums and
 *     1-based numbers (`DATA_IMPORT_FORMAT`).
 *  2. The project database of the mission, resolved per call (G-P2 `openMission`); no file -> `DATA_DB_MISSING`.
 *  3. `source` must be an active `meta_source` row (`DATA_SOURCE_UNKNOWN`); the dataset name belongs to one source
 *     (`DATA_NAME_TAKEN` when another source holds it).
 *  4. The file: path checks and bounded read (import-file.ts), then the reader (import-readers.ts) with the caps.
 *  5. Same source, dataset, file sha256, sheet, JSON pointer, header row and Markdown table index (G-FIX1) as the newest import (C104, G-3b): no data row is written; one `meta_import`
 *     row with 0 rows, this mission and row records the re-import, and the reply carries its own token
 *     (`unchanged: true`, `data-log: ... | reuses I-NNNNNN, unchanged, ...`). Otherwise one write turn (`BEGIN IMMEDIATE`, then checkpoint): the next `I-NNNNNN` in
 *     `meta_import`, the `src_<source slug>_<dataset>` table created or widened (new header -> `ALTER TABLE ADD
 *     COLUMN`, never a drop), `meta_dataset` and `meta_column` (with `source_label`), the older rows set
 *     `status = 'obsolete'` (never deleted: a no-DELETE trigger guards every `src_` table, R-G8), the new rows inserted.
 *  6. The reply: table, import id, rows, columns, the F4 evidence token `data:import:I-NNNNNN` and the `data-log:`
 *     line (ids and counts only, R-G11), and one Indonesian sentence for the person.
 *
 * Identifiers are built only from validated parts and double-quoted through `quoteIdentifier` (R-G1); header text is
 * only ever slugged. Cell values travel as bound parameters. `INSERT OR REPLACE` is never used (R-G8, G-1b note).
 * The row-running preamble (`DATA_ROW_NOT_RUNNING`) is the tool layer's (G-1c); this core assumes it passed.
 */
import { StoreError } from "../store/errors.ts"
import type { SqliteDb } from "../store/driver-types.ts"
import { DataToolError, isDataToolError } from "./codes.ts"
import { IMPORT_ENCODINGS, IMPORT_FORMATS, IMPORT_HEADER_ROW_DEFAULT, IMPORT_TABLE_INDEX_BASE, type ImportEncoding, type ImportFormat } from "./constants.ts"
import type { DataLogger, DataStoreHost } from "./data-host.ts"
import type { MissionPathDeps } from "./data-path.ts"
import { readImportFile, resolveImportPath } from "./import-file.ts"
import { formatOf, IMPORT_CAPS, readTable, type ImportTable, type ReadCaps } from "./import-readers.ts"
import { checkName, quoteIdentifier, RAW_TABLE_SYSTEM_COLUMNS, slugHeaders, SQLITE_RESERVED_COLUMN_NAMES } from "./names.ts"
import { noDeleteTriggerSql } from "./schema-contract.ts"
import type { DataImportColumn, DataImportInput, DataImportOutput } from "./types.ts"
import { SOURCES_TABLE_HEADER } from "./register-parse.ts"

/** Register 4 "source id" (spec line 126, as `register-delta.ts:32`). */
const SOURCE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/
/** F4 output token prefix of an import (register 4; collection delta 3.2). */
const IMPORT_TOKEN_PREFIX = "data:import:"

/** @internal test seam */
export interface ImportDeps {
  host: DataStoreHost
  /** Mission -> stored project folder, and the session root (`fileRoot`). */
  paths: MissionPathDeps
  /** Clock for `created_at` / `updated_at` (ISO 8601 UTC). */
  now?: () => Date
  /** Persistent log (the host wires it); refusals at `warn`, imports at `info`, ids and counts only. */
  log?: DataLogger
  /** Test seam: smaller caps. Default the register's. */
  caps?: ReadCaps
  /** Test seam: smaller file cap. Default `IMPORT_FILE_MAX_BYTES`. */
  maxFileBytes?: number
}

/** Register 4 "source slug": register id lowercased, `-` removed (`SRC-013` -> `src013`). */
/** @internal test seam */
export function sourceSlug(source: string): string {
  return source.toLowerCase().replace(/-/g, "")
}

/** `src_<source slug>_<dataset>` (spec line 127). */
/** @internal test seam */
export function rawTableName(source: string, dataset: string): string {
  return `src_${sourceSlug(source)}_${dataset}`
}

function importToken(importId: string): string {
  return `${IMPORT_TOKEN_PREFIX}${importId}`
}

/** `1420` -> `1 420` (collection delta 4.3 example). */
function grouped(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ")
}
/** `1420` -> `1.420` (Indonesian sentence). */
function groupedId(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".")
}

/**
 * `data-log: import <token> <table> | <n> rows, <m> columns | sources <id> | <mission>/<row>` (collection delta 4.3).
 * An unchanged re-import (C104) names the import that holds the rows: `| reuses I-000001, unchanged, 3 rows, ...`.
 */
/** @internal test seam */
export function importLogLine(o: {
  importId: string
  table: string
  rows: number
  columns: number
  source: string
  mission: string
  row: string
  unchanged?: boolean
  reusedFrom?: string
}): string {
  const counts = `${o.reusedFrom ? `reuses ${o.reusedFrom}, ` : ""}${o.unchanged ? "unchanged, " : ""}${grouped(o.rows)} rows, ${grouped(o.columns)} columns`
  return `data-log: import ${importToken(o.importId)} ${o.table} | ${counts} | sources ${o.source} | ${o.mission}/${o.row}`
}

function formatRefusal(reason: string, message: string, details: Record<string, unknown> = {}): DataToolError {
  return new DataToolError("DATA_IMPORT_FORMAT", message, { reason, ...details })
}

interface Settings {
  format: ImportFormat
  encoding: ImportEncoding
  headerRow: number
  tableIndex: number
  jsonPointer: string
}

function positiveInt(v: unknown, name: string, dflt: number): number {
  if (v === undefined) return dflt
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 1_000_000) throw formatRefusal("input", `${name} is a whole number from 1.`, { field: name })
  return v
}

/** Step 1 (no file system, no database): shape checks the closed schema (G-9a) also makes; defence in depth. */
function checkInput(input: DataImportInput): Settings {
  if (typeof input.source !== "string" || !SOURCE_ID_PATTERN.test(input.source)) {
    throw new DataToolError("DATA_SOURCE_UNKNOWN", "source is a register id from docs/00_register/sources.md (letters, digits and -, at most 40), e.g. SRC-013.", {
      reason: "pattern",
    })
  }
  if (input.format !== undefined && !(IMPORT_FORMATS as readonly string[]).includes(input.format)) {
    throw formatRefusal("input", `format is one of ${IMPORT_FORMATS.join(", ")}.`, { field: "format" })
  }
  if (input.encoding !== undefined && !(IMPORT_ENCODINGS as readonly string[]).includes(input.encoding)) {
    throw formatRefusal("input", `encoding is one of ${IMPORT_ENCODINGS.join(", ")}.`, { field: "encoding" })
  }
  if (input.jsonPointer !== undefined && typeof input.jsonPointer !== "string") throw formatRefusal("input", "jsonPointer is a string (RFC 6901).", { field: "jsonPointer" })
  const format = formatOf(input.format, typeof input.path === "string" ? input.path : "")
  // G-3b: an Excel sheet name is 1-31 characters; it names a sheet of an XLSX file only.
  if (input.sheet !== undefined && (typeof input.sheet !== "string" || input.sheet.length < 1 || input.sheet.length > 31 || format !== "xlsx")) {
    throw formatRefusal("input", "sheet is the name of a sheet of an .xlsx file (1-31 characters); leave it out for other formats.", { field: "sheet" })
  }
  return {
    format,
    encoding: input.encoding ?? IMPORT_ENCODINGS[0],
    headerRow: positiveInt(input.headerRow, "headerRow", IMPORT_HEADER_ROW_DEFAULT),
    tableIndex: positiveInt(input.tableIndex, "tableIndex", IMPORT_TABLE_INDEX_BASE),
    jsonPointer: input.jsonPointer ?? "",
  }
}

interface SourceRowState {
  status: string
}
interface DatasetRowState {
  source: string
  table_name: string
}
interface LatestImport {
  id: string
  file_sha256: string
  rows: number
  sheet: string | null
  json_pointer: string | null
  header_row: number | null
  table_index: number | null
}

/**
 * G-FIX1 (C115 5b-I1, C116 FIX1-I1): what makes two imports "the same": the file bytes AND where the rows sit (XLSX
 * sheet, JSON pointer, header row of CSV / XLSX, Markdown table index). A part that does not apply to the format is NULL.
 */
interface ImportKey {
  sha256: string
  sheet: string | null
  jsonPointer: string | null
  headerRow: number | null
  tableIndex: number | null
}

const IMPORT_KEY_COLUMNS = `"id", "file_sha256", "rows", "sheet", "json_pointer", "header_row", "table_index"`
interface ColumnRow {
  column_name: string
  source_label: string
  position: number
}

function projectAbbreviations(db: SqliteDb): Set<string> {
  return new Set(db.all<{ abbreviation: string }>(`SELECT "abbreviation" FROM "meta_abbreviation"`).map((r) => r.abbreviation))
}

/** Step 3 (and again inside the write turn): the source is known and active; the dataset is this source's or free. */
function checkSourceAndDataset(db: SqliteDb, source: string, dataset: string): DatasetRowState | undefined {
  const src = db.get<SourceRowState>(`SELECT "status" FROM "meta_source" WHERE "id" = ?`, [source])
  if (!src) {
    throw new DataToolError("DATA_SOURCE_UNKNOWN", `source ${source} is not in the project's source register. Add it as a row under the heading "## Sources" of docs/00_register/sources.md: ${SOURCES_TABLE_HEADER} (sha256 = the file's 64 lower-case hex; digest may be -), run studio_data_open with row and scanRoots to sync, then import.`, {
      source,
      reason: "unknown",
    })
  }
  if (src.status !== "active") {
    throw new DataToolError("DATA_SOURCE_UNKNOWN", `source ${source} is no longer in docs/00_register/sources.md (status ${src.status}); put its row back under "## Sources" (${SOURCES_TABLE_HEADER}), run studio_data_open with row and scanRoots to sync, then import.`, {
      source,
      reason: "obsolete",
    })
  }
  const ds = db.get<DatasetRowState>(`SELECT "source", "table_name" FROM "meta_dataset" WHERE "name" = ?`, [dataset])
  if (ds && ds.source !== source) {
    throw new DataToolError("DATA_NAME_TAKEN", `dataset ${dataset} already holds data of source ${ds.source}; choose another dataset name for ${source}.`, {
      dataset,
      source: ds.source,
    })
  }
  return ds
}

function latestImport(db: SqliteDb, source: string, dataset: string): LatestImport | undefined {
  return db.get<LatestImport>(`SELECT ${IMPORT_KEY_COLUMNS} FROM "meta_import" WHERE "source" = ? AND "dataset" = ? ORDER BY "id" DESC LIMIT 1`, [source, dataset])
}

/** G-FIX1 (C115, C116): an import is unchanged only when the bytes and every locator part match (NULL = NULL). */
function sameImport(last: LatestImport, key: ImportKey): boolean {
  return (
    last.file_sha256 === key.sha256 &&
    last.sheet === key.sheet &&
    last.json_pointer === key.jsonPointer &&
    last.header_row === key.headerRow &&
    last.table_index === key.tableIndex
  )
}

/**
 * C104: the import that holds the rows of the newest file of this source and dataset. A re-import of unchanged bytes
 * records a `meta_import` row with 0 rows and the same key (sha256, sheet, JSON pointer, header row, table index;
 * G-FIX1) as the import before it; D0001 has no status column, so "reused" is that relation (a real import always
 * differs from its predecessor). The holder is the oldest import of the trailing run with this key; `IS` compares the
 * NULL parts of formats they do not apply to as equal.
 */
function holderImport(db: SqliteDb, source: string, dataset: string, key: ImportKey): LatestImport | undefined {
  return db.get<LatestImport>(
    `SELECT ${IMPORT_KEY_COLUMNS} FROM "meta_import" WHERE "source" = ?1 AND "dataset" = ?2 AND "id" > coalesce((SELECT max("id") FROM "meta_import" WHERE "source" = ?1 AND "dataset" = ?2 AND NOT ("file_sha256" = ?3 AND "sheet" IS ?4 AND "json_pointer" IS ?5 AND "header_row" IS ?6 AND "table_index" IS ?7)), '') ORDER BY "id" LIMIT 1`,
    [source, dataset, key.sha256, key.sheet, key.jsonPointer, key.headerRow, key.tableIndex],
  )
}

function nextImportId(db: SqliteDb): string {
  const last = db.get<{ id: string }>(`SELECT "id" FROM "meta_import" ORDER BY "id" DESC LIMIT 1`)
  const n = last ? Number(last.id.slice(2)) + 1 : 1
  if (n > 999_999) throw new DataToolError("DATA_IMPORT_TOO_LARGE", "the project database holds 999 999 imports, the most an import id can number.", { limit: "imports" })
  return `I-${String(n).padStart(6, "0")}`
}

function columnsOf(db: SqliteDb, dataset: string): ColumnRow[] {
  return db.all<ColumnRow>(`SELECT "column_name", "source_label", "position" FROM "meta_column" WHERE "dataset" = ? ORDER BY "position"`, [dataset])
}

/**
 * Header labels -> column names. A label that already has a column of this dataset keeps it (repeated labels take the
 * next column with that label, in position order), so a re-import of the same header reuses every column. A new label
 * gets a slug that collides with no existing column, no system column and no rowid alias (`_2`, `_3`, ...).
 */
/** @internal test seam */
export function planColumns(header: readonly string[], existing: readonly ColumnRow[]): { names: string[]; added: { name: string; label: string }[] } {
  const byLabel = new Map<string, string[]>()
  for (const c of existing) {
    const list = byLabel.get(c.source_label) ?? []
    list.push(c.column_name)
    byLabel.set(c.source_label, list)
  }
  const names: (string | null)[] = header.map((label) => byLabel.get(label)?.shift() ?? null)
  const freshIdx = names.flatMap((n, i) => (n === null ? [i] : []))
  const reserved = [...RAW_TABLE_SYSTEM_COLUMNS, ...SQLITE_RESERVED_COLUMN_NAMES, ...existing.map((c) => c.column_name)]
  const slugs = slugHeaders(
    freshIdx.map((i) => header[i]!),
    reserved,
  )
  const added: { name: string; label: string }[] = []
  freshIdx.forEach((i, k) => {
    names[i] = slugs[k]!
    added.push({ name: slugs[k]!, label: header[i]! })
  })
  return { names: names as string[], added }
}

const STATUS_CHECK = `"status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'obsolete'))`

function createRawTable(db: SqliteDb, table: string): void {
  const t = quoteIdentifier(table)
  db.exec(
    [
      `CREATE TABLE ${t} ("source_row" INTEGER NOT NULL CHECK ("source_row" >= 1), "import_id" TEXT NOT NULL REFERENCES "meta_import" ("id"), ${STATUS_CHECK});`,
      `CREATE INDEX ${quoteIdentifier(`${table}_import_idx`)} ON ${t} ("import_id");`,
      `${noDeleteTriggerSql(table, "reimport", quoteIdentifier)};`,
    ].join("\n"),
  )
}

function tableExists(db: SqliteDb, table: string): boolean {
  return db.get(`SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = ?`, [table]) !== undefined
}

type FormulaCount = ImportTable["formulas"]

/** R-G5: the formula count of an XLSX read, in the person's sentence. */
function formulaClause(f: FormulaCount): string {
  if (!f || f.count === 0) return ""
  const empty = f.withoutValue > 0 ? `; ${groupedId(f.withoutValue)} tanpa nilai tersimpan, disimpan kosong` : ""
  return ` ${groupedId(f.count)} sel rumus: nilai tersimpan dipakai, rumus tidak dihitung${empty}.`
}

/** C110: the reply field of the reader's formula count; absent for other formats and for an XLSX without formula cells. */
function replyFormulas(f: FormulaCount): DataImportOutput["formulas"] {
  return f && f.count > 0 ? { count: f.count, withoutValue: f.withoutValue } : undefined
}

function sentence(o: { rows: number; columns: number; source: string; table: string; importId: string; obsoleted: number; unchanged: boolean; reusedFrom?: string; row?: string; formulas?: FormulaCount }): string {
  if (o.unchanged) {
    const own = o.reusedFrom ? ` Dicatat sebagai impor ${o.importId} untuk baris ${o.row}.` : ""
    return `Berkas sama dengan impor ${o.reusedFrom ?? o.importId} dari ${o.source}; tidak ada yang berubah di ${o.table} (${groupedId(o.rows)} baris).${own}`
  }
  const old = o.obsoleted > 0 ? `; ${groupedId(o.obsoleted)} baris impor sebelumnya ditandai usang` : ""
  return `${groupedId(o.rows)} baris dan ${groupedId(o.columns)} kolom dari ${o.source} dimuat ke ${o.table} (impor ${o.importId})${old}.${formulaClause(o.formulas)}`
}

/**
 * `studio_data_import` for CSV, Markdown tables and JSON. Throws `DataToolError` (DATA_SOURCE_UNKNOWN,
 * DATA_IMPORT_FORMAT, DATA_IMPORT_TOO_LARGE, DATA_NAME_INVALID, DATA_NAME_ABBREVIATION, DATA_NAME_TAKEN, DATA_DB_MISSING,
 * DATA_BUSY, DATA_FILE_FOREIGN, DATA_FILE_INVALID) or `StoreError` (PATH_OUTSIDE_ROOT, NOT_FOUND, MISSION_NOT_FOUND,
 * PROJECT_UNWRITABLE); nothing is written on a refusal.
 */
export async function importData(input: DataImportInput, deps: ImportDeps): Promise<DataImportOutput> {
  const ctx = { mission: input.mission, row: input.row }
  try {
    return await runImport(input, deps)
  } catch (e) {
    const code = (e as { code?: string }).code ?? "INTERNAL"
    const known = isDataToolError(e) || e instanceof StoreError
    // R-G11: codes, ids and counts; never cell values, header text or SQL.
    deps.log?.(known ? "warn" : "error", "importData", known ? null : e, { ...ctx, source: input.source, dataset: input.dataset, code, reason: (e as { details?: { reason?: unknown } }).details?.reason ?? null })
    throw e
  }
}

async function runImport(input: DataImportInput, deps: ImportDeps): Promise<DataImportOutput> {
  const settings = checkInput(input)
  const { mission, row, source, dataset } = input
  const now = deps.now ?? (() => new Date())

  const opened = deps.host.openMission(mission, deps.paths, { create: false })
  if ("missing" in opened) {
    throw new DataToolError("DATA_DB_MISSING", "the project has no database yet; run studio_data_open with create: true first.", { mission })
  }
  const dataPath = deps.host.pathFor(mission, deps.paths)

  // Steps 1 and 3 on the current file: name rule (with the project's abbreviations), source, dataset owner.
  deps.host.readMission(mission, deps.paths, (db) => {
    checkName(dataset, projectAbbreviations(db))
    checkSourceAndDataset(db, source, dataset)
  })
  const table = rawTableName(source, dataset)
  quoteIdentifier(table)

  // Step 4: the file, then the table it holds.
  const ref = resolveImportPath(input.path, dataPath.projectDir, deps.paths.fileRoot)
  const file = readImportFile(ref, input.path, deps.maxFileBytes)
  const parsed: ImportTable = readTable(file.bytes, { ...settings, sheet: input.sheet }, deps.caps ?? IMPORT_CAPS)

  // Step 5 (C104): the newest import of this source and dataset has the same bytes -> no data row is written, but this
  // mission and row get their own meta_import row (0 rows, same sha256) and token, the evidence of a collection row.
  const caps = deps.caps ?? IMPORT_CAPS
  // C113 (G-5b, ISSUE 5a-4): where the rows sit in the file, so the upsert gives dataset rows a source_ref locator.
  const sheet = settings.format === "xlsx" ? (parsed.sheet ?? null) : null
  const jsonPointer = settings.format === "json" ? settings.jsonPointer : null
  // G-FIX1 (C116): the header row applies to CSV and XLSX only (import-readers.ts refuses it elsewhere), the table
  // index to Markdown only; NULL for the other formats, like sheet / json_pointer.
  const headerRow = settings.format === "csv" || settings.format === "xlsx" ? settings.headerRow : null
  const tableIndex = settings.format === "md" ? settings.tableIndex : null
  const { value } = await deps.host.writeMission(
    mission,
    deps.paths,
    (db) => {
      const ds = checkSourceAndDataset(db, source, dataset)
      const last = latestImport(db, source, dataset)
      const at = now().toISOString()
      const key: ImportKey = { sha256: file.sha256, sheet, jsonPointer, headerRow, tableIndex }
      if (last && sameImport(last, key)) {
        const holder = holderImport(db, source, dataset, key) ?? last
        const importId = nextImportId(db)
        db.run(`INSERT INTO "meta_import" ("id", "source", "dataset", "file_sha256", "rows", "sheet", "json_pointer", "header_row", "table_index", "mission", "mission_row", "created_at") VALUES (?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)`, [
          importId,
          source,
          dataset,
          file.sha256,
          sheet,
          jsonPointer,
          headerRow,
          tableIndex,
          mission,
          row,
          at,
        ])
        return { reused: { importId, holder } }
      }
      const existing = columnsOf(db, dataset)
      const plan = planColumns(parsed.header, existing)
      if (existing.length + plan.added.length > caps.columns) {
        throw new DataToolError("DATA_IMPORT_TOO_LARGE", `dataset ${dataset} would hold more than ${caps.columns} columns with this file; import it as a new dataset.`, {
          limit: "columns",
          max: caps.columns,
          columns: existing.length + plan.added.length,
        })
      }
      const importId = nextImportId(db)
      const isNew = !tableExists(db, table)
      if (!ds) {
        db.run(`INSERT INTO "meta_dataset" ("name", "source", "table_name", "format", "path", "status", "mission", "mission_row", "created_at", "updated_at") VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?, ?)`, [
          dataset,
          source,
          table,
          settings.format,
          file.recorded,
          mission,
          row,
          at,
          at,
        ])
      } else {
        db.run(`UPDATE "meta_dataset" SET "format" = ?, "path" = ?, "status" = 'active', "updated_at" = ? WHERE "name" = ?`, [settings.format, file.recorded, at, dataset])
      }
      db.run(`INSERT INTO "meta_import" ("id", "source", "dataset", "file_sha256", "rows", "sheet", "json_pointer", "header_row", "table_index", "mission", "mission_row", "created_at") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [
        importId,
        source,
        dataset,
        file.sha256,
        parsed.rows.length,
        sheet,
        jsonPointer,
        headerRow,
        tableIndex,
        mission,
        row,
        at,
      ])
      if (isNew) createRawTable(db, table)
      const t = quoteIdentifier(table)
      let position = existing.reduce((m, c) => Math.max(m, c.position), 0)
      for (const col of plan.added) {
        db.exec(`ALTER TABLE ${t} ADD COLUMN ${quoteIdentifier(col.name)} TEXT;`)
        db.run(`INSERT INTO "meta_column" ("dataset", "column_name", "source_label", "position", "mission", "mission_row", "created_at") VALUES (?, ?, ?, ?, ?, ?, ?)`, [
          dataset,
          col.name,
          col.label,
          ++position,
          mission,
          row,
          at,
        ])
      }
      const obsoleted = db.run(`UPDATE ${t} SET "status" = 'obsolete' WHERE "status" = 'active'`).changes
      const cols = plan.names.map(quoteIdentifier)
      const sql = `INSERT INTO ${t} ("source_row", "import_id"${cols.map((c) => `, ${c}`).join("")}) VALUES (?, ?${cols.map(() => ", ?").join("")})`
      for (const r of parsed.rows) db.run(sql, [r.sourceRow, importId, ...r.cells])
      return { importId, obsoleted, names: plan.names }
    },
    { row },
  )

  // C110 (G-FIX2): the reply's formula count, XLSX only and only when the sheet has formula cells.
  const formulaField = replyFormulas(parsed.formulas)
  if ("reused" in value) return unchangedReply(value.reused!.importId, value.reused!.holder, { table, source, mission, row, deps, formulas: formulaField })
  const columns: DataImportColumn[] = value.names.map((name, i) => ({ name, sourceLabel: parsed.header[i]! }))
  const rows = parsed.rows.length
  // R-G5: the XLSX formula count travels as counts only (R-G11).
  const formulas = parsed.formulas ? { formulas: parsed.formulas.count, formulasWithoutValue: parsed.formulas.withoutValue } : {}
  deps.log?.("info", "importData", null, { mission, row, importId: value.importId, table, rows, columns: columns.length, obsoleted: value.obsoleted, ...formulas })
  return {
    table,
    importId: value.importId,
    rows,
    columns,
    unchanged: false,
    obsoleted: value.obsoleted,
    ...(formulaField ? { formulas: formulaField } : {}),
    evidence: importToken(value.importId),
    dataLog: importLogLine({ importId: value.importId, table, rows, columns: columns.length, source, mission, row }),
    sentence: sentence({ rows, columns: columns.length, source, table, importId: value.importId, obsoleted: value.obsoleted, unchanged: false, formulas: parsed.formulas }),
  }
}

/** C104 reply: this call's own import id and token; rows and columns are those of the import that holds the rows. */
function unchangedReply(importId: string, holder: LatestImport, o: { table: string; source: string; mission: string; row: string; deps: ImportDeps; formulas?: DataImportOutput["formulas"] }): DataImportOutput {
  const columns = o.deps.host.readMission(o.mission, o.deps.paths, (db) => {
    const ds = db.get<{ name: string }>(`SELECT "name" FROM "meta_dataset" WHERE "table_name" = ?`, [o.table])
    return ds ? columnsOf(db, ds.name).map((c) => ({ name: c.column_name, sourceLabel: c.source_label })) : []
  })
  o.deps.log?.("info", "importData", null, { mission: o.mission, row: o.row, importId, reusedFrom: holder.id, table: o.table, rows: holder.rows, unchanged: true })
  return {
    table: o.table,
    importId,
    rows: holder.rows,
    columns,
    unchanged: true,
    obsoleted: 0,
    reusedFrom: holder.id,
    ...(o.formulas ? { formulas: o.formulas } : {}),
    evidence: importToken(importId),
    dataLog: importLogLine({ importId, table: o.table, rows: holder.rows, columns: columns.length, source: o.source, mission: o.mission, row: o.row, unchanged: true, reusedFrom: holder.id }),
    sentence: sentence({ rows: holder.rows, columns: columns.length, source: o.source, table: o.table, importId, obsoleted: 0, unchanged: true, reusedFrom: holder.id, row: o.row }),
  }
}
