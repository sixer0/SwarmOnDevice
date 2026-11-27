/**
 * Swarm 1.3.7 group G row G-C1: the data and glossary code contract (register revision 2, section 2.1).
 *
 * The 50 codes of the G contract module: 43 refusals of the `studio_data_*` tools (kind R, mission envelope with
 * `isError: true`, spec G line 104) and 7 findings of `studio_data_check` (kind F, `ok: true` with a verdict,
 * spec G line 202). Each code is listed once, with the one G row that raises it and tests it (`owner`).
 *
 * Not here, on purpose:
 * - `DATA_PLACEMENT_PENDING`: removed (C83 CD-3, delta placement P-9).
 * - `DATA_COLLECTION_NOT_STORED`, `ANALYSIS_WITHOUT_QUERY`, `DATA_CHECK_NOT_CLEAN`: mission-store row-done refusals
 *   that live in `STORE_ERROR_CODES` (`DS/src/store/errors.ts`), added by G-14b (register 2.2, D-1).
 * - Existing codes the G tools reuse (`PATH_OUTSIDE_ROOT`, `SCHEMA_INVALID`, `OUTPUT_MISSING`, `OUTPUT_STALE`,
 *   `REHOME_ROLLED_BACK`): register 2.3.
 *
 * This module imports nothing, so the data store (`DS/src/data-store/`) may import it without pulling in the host.
 * A code found later is added here through a file request to this module, never to `store/errors.ts` (blueprint DC-6).
 */

/** R = refusal of a data tool; F = finding of `studio_data_check`. */
type DataCodeKind = "R" | "F"

interface DataCodeEntry {
  readonly kind: DataCodeKind
  /** The G row that raises the code and owns its test (register section 8). */
  readonly owner: string
}

/** Register 2.1, rows 1-48, in register order, then 1.3.8 row 49 (N-06). */
/** @internal test seam */
export const DATA_CODES = {
  DATA_ABBREVIATION_DECISION: { kind: "R", owner: "G-2d" },
  DATA_ABBREVIATION_LIMIT: { kind: "R", owner: "G-2d" },
  DATA_ABBREVIATION_TAKEN: { kind: "R", owner: "G-2d" },
  DATA_BUSY: { kind: "R", owner: "G-1a" },
  DATA_COLUMN_UNKNOWN: { kind: "R", owner: "G-2c" },
  DATA_CONCEPT_DUPLICATE: { kind: "R", owner: "G-2b" },
  DATA_CONCEPT_SIMILAR: { kind: "R", owner: "G-2b" },
  DATA_CONCEPT_UNKNOWN: { kind: "R", owner: "G-2c" },
  DATA_CONFLICT_UNKNOWN: { kind: "R", owner: "G-5b" },
  DATA_DB_MISSING: { kind: "R", owner: "G-1c" },
  DATA_DESCRIPTION_MISSING: { kind: "R", owner: "G-4a" },
  DATA_ENTITY_UNKNOWN: { kind: "R", owner: "G-5a" },
  DATA_FILE_FOREIGN: { kind: "R", owner: "G-1a" },
  DATA_FILE_INVALID: { kind: "R", owner: "G-1a" },
  DATA_GLOSSARY_HANDWRITTEN: { kind: "R", owner: "G-7" },
  DATA_HASH_STALE: { kind: "F", owner: "G-8" },
  DATA_IMPORT_FORMAT: { kind: "R", owner: "G-3a" },
  DATA_IMPORT_TOO_LARGE: { kind: "R", owner: "G-3a" },
  DATA_MAPPING_MISSING: { kind: "R", owner: "G-5a" },
  DATA_MAP_TYPE: { kind: "R", owner: "G-2c" },
  DATA_MAP_UNIT: { kind: "R", owner: "G-2c" },
  DATA_MIGRATION_FAILED: { kind: "R", owner: "G-4a" },
  DATA_NAME_ABBREVIATION: { kind: "R", owner: "G-2a" },
  DATA_NAME_INVALID: { kind: "R", owner: "G-2a" },
  DATA_NAME_TAKEN: { kind: "R", owner: "G-4a" },
  DATA_PROMOTE_PREMATURE: { kind: "R", owner: "G-4b" },
  DATA_QUERY_DENIED: { kind: "R", owner: "G-6a" },
  DATA_QUERY_INVALID: { kind: "R", owner: "G-6a" },
  DATA_QUERY_MULTI: { kind: "R", owner: "G-6a" },
  DATA_QUERY_NOT_READ_ONLY: { kind: "R", owner: "G-6a" },
  DATA_QUERY_TIMEOUT: { kind: "R", owner: "G-6b1" },
  DATA_QUERY_UNAVAILABLE: { kind: "R", owner: "G-6b1" },
  DATA_QUERY_UNKNOWN: { kind: "R", owner: "G-6c" },
  DATA_REF_UNKNOWN: { kind: "F", owner: "G-8" },
  DATA_REVERT_DATA_LOSS: { kind: "R", owner: "G-4a" },
  DATA_REVERT_NOT_LATEST: { kind: "R", owner: "G-4a" },
  DATA_ROW_NOT_RUNNING: { kind: "R", owner: "G-1c" },
  DATA_SOURCE_REF_INVALID: { kind: "R", owner: "G-5a" },
  DATA_SOURCE_UNKNOWN: { kind: "R", owner: "G-3a" },
  DATA_SYNONYM_TAKEN: { kind: "R", owner: "G-2b" },
  DATA_TYPE_INVALID: { kind: "R", owner: "G-5a" },
  DATA_VALUE_MISMATCH: { kind: "F", owner: "G-8" },
  DATA_VIEW_INVALID: { kind: "R", owner: "G-4a" },
  DATA_VIEW_READS_RAW: { kind: "R", owner: "G-4a" },
  GLOSSARY_BLOCK_STALE: { kind: "F", owner: "G-8" },
  GLOSSARY_MEANING_DIFFERS: { kind: "F", owner: "G-8" },
  GLOSSARY_SYNONYM_USED: { kind: "F", owner: "G-8" },
  GLOSSARY_TERM_UNKNOWN: { kind: "F", owner: "G-8" },
  // 1.3.8 register row 49 (N-06, decision C15): backfill.json exists but is not a valid record; the read fails closed.
  DATA_BACKFILL_RECORD_INVALID: { kind: "R", owner: "MIG-80" },
  // 1.3.9 register R2 (row 151 addendum): `studio_data_backfill {action: "answer"}` carries no verified proof that the person typed it.
  DATA_BACKFILL_PERSON_ONLY: { kind: "R", owner: "1.3.9 row 71" },
} as const satisfies Record<string, DataCodeEntry>

type DataCode = keyof typeof DATA_CODES

type KindOf<K extends DataCodeKind> = { [C in DataCode]: (typeof DATA_CODES)[C]["kind"] extends K ? C : never }[DataCode]

/** The 43 refusal codes (kind R). */
export type DataRefusalCode = KindOf<"R">
/** The 7 finding codes of `studio_data_check` (kind F). */
export type DataFindingCode = KindOf<"F">

/** Every code, register order. */
/** @internal test seam */
export const DATA_CODE_LIST = Object.keys(DATA_CODES) as DataCode[]

/** @internal test seam */
export const DATA_REFUSAL_CODES = DATA_CODE_LIST.filter((c) => DATA_CODES[c].kind === "R") as DataRefusalCode[]

export const DATA_FINDING_CODES = DATA_CODE_LIST.filter((c) => DATA_CODES[c].kind === "F") as DataFindingCode[]

/** @internal test seam */
export function isDataCode(code: unknown): code is DataCode {
  return typeof code === "string" && Object.prototype.hasOwnProperty.call(DATA_CODES, code)
}

/** `details.reason` of `DATA_BACKFILL_PERSON_ONLY` (1.3.9 register R2a, CONSENT 8; `answered` replaces `quote-reused`). */
export const DATA_BACKFILL_PERSON_ONLY_REASONS = ["subagent", "no-person-proof", "quote-mismatch", "quote-too-short", "answered"] as const

/** `details.reason` of `DATA_ABBREVIATION_DECISION` (register 2.1 row 1; delta abbreviation section 2). */
/** @internal test seam */
export const ABBREVIATION_DECISION_REASONS = ["unknown", "superseded", "not_named"] as const
export type AbbreviationDecisionReason = (typeof ABBREVIATION_DECISION_REASONS)[number]

/** `details.reason` of `DATA_QUERY_UNAVAILABLE` (register 2.1 row 32; delta query process 3.5). */
/** @internal test seam */
export const QUERY_UNAVAILABLE_REASONS = ["no-broker", "queue", "crashed", "stopped", "path"] as const
export type QueryUnavailableReason = (typeof QUERY_UNAVAILABLE_REASONS)[number]

/**
 * A refusal raised by a data tool or the data store. The tool layer turns it into the mission envelope
 * `{ok:false, tool, code, error:{code, message, details}}` with `isError: true` (spec G line 104).
 */
export class DataToolError extends Error {
  readonly code: DataRefusalCode
  readonly details: Record<string, unknown>
  constructor(code: DataRefusalCode, message: string, details: Record<string, unknown> = {}) {
    super(message)
    this.name = "DataToolError"
    this.code = code
    this.details = details
  }
}

export function isDataToolError(e: unknown): e is DataToolError {
  return e instanceof DataToolError
}
