/**
 * Swarm 1.3.7 group G row G-C1: caps and constants of the data tools (register revision 3, sections 1 and 5).
 *
 * Every value is the register's, verbatim; the comment names the register section 5 row (`#n`) and the row that
 * enforces it. Test `DS/test/rel137-g-c1/contract.test.ts` parses the register table and compares. Changing a value
 * here needs a register revision first.
 *
 * This module imports nothing, so the data store (`DS/src/data-store/`) may import it without pulling in the host.
 */

const KiB = 1024
const MiB = 1024 * KiB
const GiB = 1024 * MiB

// ---- Register section 1: tools and toolset ----

/** The 7 data tools, register order (section 1). */
export const DATA_TOOL_NAMES = [
  "studio_data_open",
  "studio_data_import",
  "studio_data_concept",
  "studio_data_migrate",
  "studio_data_upsert",
  "studio_data_query",
  "studio_data_check",
] as const
export type DataToolName = (typeof DATA_TOOL_NAMES)[number]

/** The data tools join the existing `missions` toolset, as `studio_library_read` (C83 CD-1; no vendored `data`). */
export const DATA_TOOLSET = "missions" as const

// ---- Register section 5: caps and constants ----

/** #1 `application_id` 0x5357524D ("SWRM"), owner G-C1 (spec line 70, gap X-1). */
export const DATA_APPLICATION_ID = 1398231629

/** #2 `busy_timeout`, the value of `STORE_BUSY_TIMEOUT_MS` (`DS/src/store/studio-store.ts:75`), enforced by G-1a. */
export const DATA_BUSY_TIMEOUT_MS = 5_000

/** #3 pragmas (G-1a). `journal_mode` must return `wal`; `user_version` = the data schema version. */
export const DATA_PRAGMAS = {
  journalMode: "wal",
  synchronous: "NORMAL",
  foreignKeys: true,
  trustedSchema: false,
  defensive: true,
} as const

/** #4 checkpoint after every write (G-1a); retried when the file's queue is next idle (G-P2). */
/** @internal test seam */
export const DATA_CHECKPOINT_MODE = "TRUNCATE" as const

/** #5 pre-revert backups kept, newest first (G-4a). */
export const DATA_BACKUPS_KEPT = 5

/** #6 `limits.attach` on the query connection (G-6a). */
export const DATA_LIMIT_ATTACH = 0

/** #7 main kills the query process after this (G-6b1, G-6b2). */
export const QUERY_TIMEOUT_MS = 5_000
/** #8 host-side deadline beyond the timeout (G-6b1). */
export const QUERY_GRACE_MS = 1_000
/** #9 queries waiting in the main broker (G-6b2). */
export const QUERY_QUEUE_MAX = 8
/** #10 query process restarts per window (G-6b2). */
export const QUERY_RESTARTS_MAX = 3
/** @internal test seam */
export const QUERY_RESTARTS_WINDOW_MS = 60_000

/** #11 rows returned: default and max (G-6b1). */
export const QUERY_ROWS_DEFAULT = 200
export const QUERY_ROWS_MAX = 1_000
/** #12 rows covered by the result hash (G-6b1). */
export const QUERY_HASH_ROWS_MAX = 100_000
/** #13 result text cap, 512 KiB (G-6b1). */
export const QUERY_RESULT_TEXT_MAX_BYTES = 512 * KiB
/** #14 cell text cap, 4 KiB; truncated cells flagged (G-6b1). */
export const QUERY_CELL_TEXT_MAX_BYTES = 4 * KiB
/** #15 query `sql`, one SELECT/WITH (G-6c). */
export const QUERY_SQL_MAX_CHARS = 20_000
/** #16 query `params` (G-6c). */
export const QUERY_PARAMS_MAX = 50

/** #17 `scanRoots` of `studio_data_open` (G-1c). */
export const SCAN_ROOTS_MAX = 10
/** #18 inventory walk: files, bytes, time; links never followed (G-1c). */
export const INVENTORY_MAX_FILES = 2_000
export const INVENTORY_MAX_BYTES = 64 * MiB
export const INVENTORY_MAX_MS = 10_000
export const INVENTORY_FOLLOW_LINKS = false

/** #19 import file / rows / columns / cell (G-3a). */
export const IMPORT_FILE_MAX_BYTES = 50 * MiB
export const IMPORT_ROWS_MAX = 200_000
export const IMPORT_COLUMNS_MAX = 200
export const IMPORT_CELL_MAX_BYTES = 32 * KiB
/** #20 XLSX total uncompressed / compression ratio (G-3b). */
export const XLSX_UNCOMPRESSED_MAX_BYTES = 200 * MiB
export const XLSX_RATIO_MAX = 100
/**
 * Longest XLSX tag (from `<` to `>`) the reader accepts (G-V5 V5-B; C129, register G rev 3). Excel's longest tags are
 * the root element with its namespace list and a `<numFmt>` (format code at most 255 characters, escaped), both far
 * under this; a longer tag is a hostile file, refused as `DATA_IMPORT_TOO_LARGE` with `limit: "xlsx-tag"`.
 */
export const XLSX_TAG_MAX_CHARS = 32_768
/**
 * Default time budget of one import read, in ms (spec R-G4 "time budget"; G-V5 V5-B; C129, register G rev 3). The same
 * 10 s as the inventory walk (#18). An ordinary file at the caps reads in well under a second; a file that needs longer
 * is hostile or belongs in a smaller extract, refused as `DATA_IMPORT_TOO_LARGE` with `limit: "time"`.
 */
export const IMPORT_TIME_BUDGET_MS = 10_000
/** #21 import formats, encodings (first = default), header row default, `tableIndex` base (G-3a). */
export const IMPORT_FORMATS = ["csv", "xlsx", "md", "json"] as const
export type ImportFormat = (typeof IMPORT_FORMATS)[number]
export const IMPORT_ENCODINGS = ["utf-8", "windows-1252"] as const
export type ImportEncoding = (typeof IMPORT_ENCODINGS)[number]
export const IMPORT_HEADER_ROW_DEFAULT = 1
export const IMPORT_TABLE_INDEX_BASE = 1

/** #22 concept `register` entries per call (G-2c). */
export const CONCEPT_REGISTER_MAX = 50
/** #23 concept description length in chars (G-2c). */
export const CONCEPT_DESCRIPTION_MIN = 20
export const CONCEPT_DESCRIPTION_MAX = 500
/** #24 synonyms per concept (G-2c). */
export const CONCEPT_SYNONYMS_MAX = 20
/** #25 `distinctFrom` reason, min chars (G-2b). */
export const DISTINCT_REASON_MIN = 20
/** #26 concept `map` entries per call (G-2c). */
export const CONCEPT_MAP_MAX = 200
/** #27 duplicate guard "similar" thresholds (G-2b). */
export const GUARD_JACCARD_MIN = 0.5
export const GUARD_EDIT_DISTANCE_MAX = 2
export const GUARD_DESCRIPTION_OVERLAP_MIN = 0.6
/** #28 similar candidates returned (G-2b). */
export const GUARD_CANDIDATES_MAX = 5
/** #29 values sampled for a map type check (G-2c). */
export const MAP_TYPE_SAMPLE = 100
/** #30 `abbreviations` per concept call (G-2c). */
export const ABBREVIATION_PER_CALL_MAX = 10
/** #31 project abbreviations (G-2d). */
export const ABBREVIATION_MAX_PER_PROJECT = 100

/** #32 migration steps (G-4a). */
export const MIGRATION_STEPS_MAX = 20
/** #33 `naturalKey` concept ids (G-4a). */
export const NATURAL_KEY_MIN = 1
export const NATURAL_KEY_MAX = 3
/** #34 promote needs values from this many sources, or a `createView` of the same migration reading it (G-4b). */
/** @internal test seam */
export const PROMOTE_MIN_SOURCES = 2
/** #35 `addIndex` columns (G-4a). */
export const ADD_INDEX_COLUMNS_MAX = 3

/** #36 upsert `records` (G-5a). */
export const UPSERT_RECORDS_MAX = 500
/** #37 upsert rows per transaction / time per call, then `partial: true` and a cursor (G-5a). */
export const UPSERT_BATCH_ROWS = 5_000
export const UPSERT_CALL_MAX_MS = 30_000
/** #38 severity of the one finding per upsert call that opens conflicts (G-5c). */
export const CONFLICT_FINDING_SEVERITY = "medium" as const

/** #39 hex chars of `resultSha256` in a register `src` and an F4 token (G-6b1). */
export const RESULT_SHA_PREFIX_HEX = 16
/** #40 places listed for `GLOSSARY_SYNONYM_USED` (G-8). */
export const GLOSSARY_SYNONYM_PLACES_MAX = 10
/** #41 entity row id length (G-5a). */
export const ENTITY_ROW_ID_MAX = 120
/** #42 `source_ref` length (G-5a). */
export const SOURCE_REF_MAX = 300
/** #43 Mission Control data summary budget; failure gives `data: {unavailable}` (G-10a). */
export const MC_SUMMARY_BUDGET_MS = 500

/** #44 an idle data handle is closed after this (G-P2). */
export const DATA_HANDLE_IDLE_MS = 60_000
/** #45-48 register carry on a rehome (G-P1). */
export const CARRY_MAX_FILES = 2_000
export const CARRY_MAX_BYTES = 2 * GiB
export const CARRY_QUIET_ATTEMPTS = 3
export const CARRY_QUIET_WAIT_MS = 250

/** #49 Markdown table body rows that trigger `DATA_RAW_IN_MARKDOWN` (G-14c). */
export const RAW_TABLE_ROWS_WARN = 20
/** #50 bytes read per output file by the raw-table counter (G-14c). */
export const RAW_TABLE_READ_MAX_BYTES = 1_048_576

// ---- 1.3.8 MIG (H138-09, "backfill"): the project-wide raw-data scan (spec MIG 4, 15; row 79a) ----

/** MIG 10.4: time budget of the scan behind the session-start fact (`_meta["studio/backfillQuick"]`); else `INVENTORY_MAX_MS`. */
export const BACKFILL_QUICK_SCAN_MS = 1_500
/** MIG 6.2: candidates listed in a `status` reply; the rest are counted. */
export const BACKFILL_LIST_MAX = 200
/**
 * MIG 7.2 (K-15): source files one backfill mission takes. Rows B0, BF, BZ plus one row per source must stay within the
 * 500-row mission cap (n + 3 <= 500). `status` notes when the uncovered files exceed it, and `record` refuses a move of a
 * further source for a mission that already holds this many; the rest go to a follow-up mission after this one is done.
 */
export const BACKFILL_MISSION_SOURCES_MAX = 480
/**
 * MIG / SR Rec-2 (owner U28 question 10): a data file whose name looks like a credential is flagged and never offered
 * for import; its content is never read or hashed. Matched on the lower-cased base name, whole words only (a separator
 * or the name's edge on each side), so `keyboard.csv` or `passengers.csv` pass and `api_key.json`, `apiKey.json`,
 * `service-account.json`, `tokens.csv` or `credentials.json` are flagged.
 */
export const BACKFILL_SECRET_NAME_RE =
  /(?:^|[^a-z0-9])(?:passwords?|passwd|pwd|passphrases?|secrets?|credentials?|creds|tokens?|keys?|apikeys?|api[-_ ]keys?|private[-_ ]?keys?|service[-_ ]?accounts?|id_rsa|id_ed25519|keystore|keychain)(?:[^a-z0-9]|$)/

/** The mission id pattern: one definition; mcp-host/mission/schemas.ts re-exports it (pinned equal to tool-table.ts by test N8-348). */
export const MISSION_ID_PATTERN = "^\\d{4}-\\d{2}-\\d{2}[_-][a-z0-9][a-z0-9_-]{0,80}$"
