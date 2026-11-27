/**
 * Swarm 1.3.7 group G row G-C1: input and output types of the 7 data tools (spec G section 3, register revision 2
 * section 1, deltas abbreviation 3, placement P-7, conflict findings 2, collection rule 3.3 and 4.3, query process 3.5).
 *
 * Types only: the closed ajv schemas are the handler rows' (G-9a assembles the tool table). Field names are the
 * spec's; a field the spec leaves to the owner row is marked "owner names". Refusals are not part of an output: they
 * travel as `DataToolError` (codes.ts) and become the mission envelope.
 */
import type { DataFindingCode } from "./codes.ts"
import type { ImportEncoding, ImportFormat } from "./constants.ts"

// ---- Shared ----

/** Every call names its mission (spec 3 common rules); write calls also name a `running` row. */
interface DataCallBase {
  mission: string
  row?: string
}

/** A write call: `row` required (`DATA_ROW_NOT_RUNNING` unless running). */
interface DataWriteCallBase extends DataCallBase {
  row: string
}

/** Every reply ends with one plain Indonesian sentence for the person (spec 3 common rules). */
interface DataReplyBase {
  sentence: string
}

/** Evidence the collection and analysis rules read (collection delta 3.3, 4.3). */
interface DataEvidence {
  /** F4 output token: `data:import:I-NNNNNN`, `data:upsert:U-NNNNNN`, `data:Q-NNNN#<16 hex>` or `data:v_<purpose>#<16 hex>`. */
  evidence: string
  /** `data-log: <tool> <evidence token> <what> | <counts> | sources <ids> | <mission>/<row>` */
  dataLog: string
}

/** Concept types (spec line 142): `text, integer, number, money, date, datetime, boolean, enum:<v1|v2..>, url, ref:<entity>`. */
type ConceptType = "text" | "integer" | "number" | "money" | "date" | "datetime" | "boolean" | "url" | `enum:${string}` | `ref:${string}`

/** A register entry ready for a Studio document register (spec 3.7, 5.1). `src` = `data:Q-NNNN#<16 hex>` or `data:v_<purpose>#<16 hex>`. */
export interface DataRegisterEntry {
  v: number
  dec: number
  unit: string
  mark: "DITURUNKAN"
  src: string
}

// ---- 1. studio_data_open (G-1c) ----

export interface DataOpenInput extends DataCallBase {
  create?: boolean
  /** Project-relative folders, max `SCAN_ROOTS_MAX`; with `create` or alone. */
  scanRoots?: string[]
  glossaryBlock?: boolean
}

export interface DataOpenCounts {
  sources: number
  datasets: number
  entities: number
  rows: number
  concepts: number
  promoted: number
  views: number
  openConflicts: number
  unmappedColumns: number
}

/** Present when `docs/00_register/carry.json` exists and parses (delta placement P-7). */
export interface DataCarriedFrom {
  from: string
  carriedAt: string
  journalId: string
}

export interface DataOpenOutput extends DataReplyBase {
  path: string
  schemaVersion: number
  created: boolean
  counts: DataOpenCounts
  glossaryPath: string
  /** With `glossaryBlock: true`: the Studio `glossary` table block (spec 3.8); shape owned by G-7. */
  glossaryBlock?: Record<string, unknown>
  carriedFrom?: DataCarriedFrom
}

// ---- 2. studio_data_import (G-3a, XLSX G-3b) ----

export interface DataImportInput extends DataWriteCallBase {
  path: string
  /** A `meta_source` id = register id. */
  source: string
  dataset: string
  format?: ImportFormat
  sheet?: string
  /** Markdown, 1-based. */
  tableIndex?: number
  jsonPointer?: string
  encoding?: ImportEncoding
  headerRow?: number
}

export interface DataImportColumn {
  name: string
  sourceLabel: string
}

export interface DataImportOutput extends DataReplyBase, DataEvidence {
  /** `src_<source slug>_<dataset>` */
  table: string
  /** `I-NNNNNN` */
  importId: string
  rows: number
  columns: DataImportColumn[]
  /** Same source, dataset and file sha256 as the latest import: nothing written. */
  unchanged: boolean
  /** Rows of older imports set `obsolete` by this one. */
  obsoleted: number
  /** C104 / C110: an unchanged re-import's own record points to the import that holds the rows (`I-NNNNNN`). */
  reusedFrom?: string
  /** C110 (R-G5): XLSX formula cells read (cached values used, never evaluated) and those without a cached value. */
  formulas?: { count: number; withoutValue: number }
}

// ---- 3. studio_data_concept (G-2c, abbreviations G-2d) ----

export interface DataAbbreviationInput {
  abbreviation: string
  expansion: string
  /** Indonesian, 20-500 chars. */
  description: string
  /** A decision id of this mission that names the abbreviation. */
  decision: string
}

interface DataDistinctFrom {
  concept: string
  /** Min `DISTINCT_REASON_MIN` chars. */
  reason: string
}

export interface DataConceptRegisterInput {
  /** `<entity>.<attribute>` */
  id: string
  /** Indonesian preferred term. */
  term: string
  type: ConceptType
  /** Required for `number` and `money`. */
  unit?: string
  /** Indonesian, 20-500 chars. */
  description: string
  synonyms?: string[]
  distinctFrom?: DataDistinctFrom[]
}

export interface DataConceptTransform {
  factor?: number
  dateFormat?: string
  enumMap?: Record<string, string>
}

export interface DataConceptMapInput {
  dataset: string
  column: string
  concept: string
  transform?: DataConceptTransform
}

/** Order inside one call: `abbreviations`, `register`, `map`; at least one is given. */
export interface DataConceptInput extends DataWriteCallBase {
  abbreviations?: DataAbbreviationInput[]
  register?: DataConceptRegisterInput[]
  map?: DataConceptMapInput[]
}

export interface DataConceptOutput extends DataReplyBase {
  abbreviations: { added: string[]; unchanged: string[] }
  registered: { added: string[]; updated: string[] }
  mapped: number
  glossary: { path: string; terms: number }
}

// ---- 4. studio_data_migrate (G-4a, promote G-4b) ----

export type DataMigrationStep =
  | { step: "createEntity"; entity: string; naturalKey: string[]; description: string }
  | { step: "createRelation"; a: string; b: string; description: string; roles?: string[] }
  | { step: "promote"; concept: string }
  | { step: "createView"; purpose: string; description: string; select: string }
  | { step: "addIndex"; table: string; columns: string[] }

export interface DataMigrationInput {
  name: string
  description: string
  /** Max `MIGRATION_STEPS_MAX`. */
  steps: DataMigrationStep[]
}

export interface DataRevertInput {
  /** `P0001_<name>` */
  id: string
  acceptDataLoss?: boolean
}

/** One of `migration` or `revert`. */
export type DataMigrateInput = DataWriteCallBase & ({ migration: DataMigrationInput; revert?: never } | { revert: DataRevertInput; migration?: never })

export interface DataMigrateOutput extends DataReplyBase {
  /** `P0001_<name>` applied or reverted. */
  id: string
  action: "applied" | "reverted"
  schemaVersion: number
  /** Pre-revert backup path (`docs/00_register/data/backups/project-<migration id>.sqlite`). */
  backup?: string
  /** Rows lost by an accepted revert. */
  rowsLost?: number
}

// ---- 5. studio_data_upsert (G-5a, conflicts G-5b, finding G-5c) ----

export interface DataUpsertRecord {
  source_ref: string
  [conceptId: string]: unknown
}

export interface DataUpsertInput extends DataWriteCallBase {
  entity: string
  fromDataset?: { dataset: string; importId?: string }
  /** Max `UPSERT_RECORDS_MAX`. */
  records?: DataUpsertRecord[]
  obsolete?: { id: string; reason: string }[]
  resolve?: { conflict: string; keep: string; reason: string }[]
  /** Resume cursor of a `partial: true` reply (spec line 186; owner names its format). */
  cursor?: string
}

export interface DataUpsertOutput extends DataReplyBase, DataEvidence {
  /** `U-NNNNNN` */
  upsertId: string
  inserted: number
  updated: number
  skipped: { noKey: number } & Record<string, number>
  conflictsOpened: number
  conflictsResolved: number
  obsoleted: number
  partial: boolean
  cursor?: string
  /** `data-conflict-<upsert id>` when this call opened conflicts (delta conflict findings F-1), or `not recorded (<code>)` (F-5). */
  finding?: string
  /** G-5c (F-7, F-5): `finding <id> fixed`, `finding <id> of <mission> not updated[ (<code>)]`; ids and codes only. */
  findingNotes?: string[]
}

// ---- 6. studio_data_query (G-6c; client and guards G-6a, G-6b1) ----

/** One of `sql`, `view`, `queryId`. */
type DataQuerySource = { sql: string; view?: never; queryId?: never } | { view: string; sql?: never; queryId?: never } | { queryId: string; sql?: never; view?: never }

export type DataQueryInput = DataCallBase &
  DataQuerySource & {
    /** Positional, max `QUERY_PARAMS_MAX`. */
    params?: (string | number | null)[]
    /** 1 - `QUERY_ROWS_MAX`, default `QUERY_ROWS_DEFAULT`. */
    limit?: number
    /** Stores the SQL as the next `Q-NNNN`; needs `row`. */
    save?: { purpose: string }
  }

export interface DataQueryOutput extends DataReplyBase, Partial<DataEvidence> {
  columns: string[]
  rows: unknown[][]
  rowCount: number
  truncated: boolean
  /** Cells cut at `QUERY_CELL_TEXT_MAX_BYTES` (owner names the address form). */
  truncatedCells?: number
  resultSha256: string
  schemaVersion: number
  queryId?: string
  /** `R-NNNNNN` when the run was logged (call with `row`). */
  runId?: string
  registerEntry?: DataRegisterEntry
}

// ---- 7. studio_data_check (G-8) ----

export interface DataCheckInput extends DataCallBase {
  documentId: string
}

export interface DataCheckFinding {
  code: DataFindingCode
  message: string
  details: Record<string, unknown>
}

export interface DataCheckOutput extends DataReplyBase {
  documentId: string
  revisionNo: number
  verdict: "clean" | "findings"
  findings: DataCheckFinding[]
  counts: Record<DataFindingCode, number>
  /** `meta_check_run` row id when the call named a row (owner names the form). */
  runId?: string
}

// ---- Tool name -> input and output ----

export interface DataToolIO {
  studio_data_open: { input: DataOpenInput; output: DataOpenOutput }
  studio_data_import: { input: DataImportInput; output: DataImportOutput }
  studio_data_concept: { input: DataConceptInput; output: DataConceptOutput }
  studio_data_migrate: { input: DataMigrateInput; output: DataMigrateOutput }
  studio_data_upsert: { input: DataUpsertInput; output: DataUpsertOutput }
  studio_data_query: { input: DataQueryInput; output: DataQueryOutput }
  studio_data_check: { input: DataCheckInput; output: DataCheckOutput }
}

// ---- 1.3.8 MIG (H138-09, "backfill"): the raw-data scan (spec MIG 4, 6.2; row 79a, data-store/backfill-scan.ts) ----

/** One importable part of a candidate: a Markdown table (`tableIndex`, 1-based as the importer) or a JSON array. */
export interface BackfillPart {
  tableIndex?: number
  jsonPointer?: string
  rows: number
}

/** A file that holds raw data (MIG 4.2). `path` is project-relative and raw: a reply neutralises it (open.ts rule). */
export interface BackfillCandidate {
  path: string
  kind: ImportFormat
  bytes: number
  /** Absent when `tooLarge` (never hashed). */
  sha256?: string
  /** Markdown and JSON only; CSV and XLSX are one part each without an index. */
  parts: BackfillPart[]
  /** Body rows (md, json), data lines (csv); absent for xlsx (not parsed at scan time). */
  rows?: number
  /** Over `IMPORT_FILE_MAX_BYTES`: listed, not hashed, recorded as not moved by the flow (MIG 4.3). */
  tooLarge?: true
  /** Only the first `RAW_TABLE_READ_MAX_BYTES` were counted (md, csv). */
  partialRead?: true
}

/** Why the scan did not walk the folder at all. */
export type BackfillRootSkip = "root-too-broad" | "root-unreadable"

/** Why a file was not considered (counted, never listed with content). */
export type BackfillSkipReason = "json-unread" | "json-invalid" | "not-regular" | "unreadable" | "outside"

export interface BackfillScanResult {
  /** Set when the folder was refused as a whole (RC-11: home, `/` or a volume root): nothing below was looked at. */
  rootSkipped?: BackfillRootSkip
  candidates: BackfillCandidate[]
  /** Data files whose name looks like a credential (`BACKFILL_SECRET_NAME_RE`): never read, never offered. */
  flagged: Array<{ path: string; reason: "secret-name" }>
  /** Totals over `candidates`. */
  files: number
  tables: number
  rows: number
  /** A cap (files, bytes or time) ended the walk. */
  truncated: boolean
  /** Links met (never followed). */
  links: number
  skipped: Partial<Record<BackfillSkipReason, number>>
}

/** MIG 4.4: what the project database already holds. `unreadable` = the state `blocked` of MIG 6.2. */
export interface BackfillCoverage {
  database: "absent" | "present" | "unreadable"
  /** Candidates with their still-uncovered parts only; fully covered ones are left out. Empty when `unreadable`. */
  uncovered: BackfillCandidate[]
}
