<!-- Swarm 1.3.7 G-C1 fixture: sections 2.1, 3.1, 4 and 5 of docs/2026-11-23_swarm_1_3_7_patch/masterplan/01_specs_g_register.md
revision 3 (G-V5 V5-G, senior finding G4-1), verbatim. contract.test.ts parses this copy and, when the live register is
reachable, checks this copy still equals it. The file name keeps "rev2" (no rename without an instruction). -->

### 2.1 Data and glossary codes in the G contract module (G-C1 lands all of them once)

Kind R = refusal of a data tool (mission envelope, `isError: true`, S104); F = finding of `studio_data_check` (S202).

| # | Code | Kind | Owner | Source |
|---|---|---|---|---|
| 1 | `DATA_ABBREVIATION_DECISION` (details.reason `unknown \| superseded \| not_named`) | R | G-2d | A 2 |
| 2 | `DATA_ABBREVIATION_LIMIT` | R | G-2d | A 3 |
| 3 | `DATA_ABBREVIATION_TAKEN` | R | G-2d | A 3 |
| 4 | `DATA_BUSY` | R | G-1a | S324 |
| 5 | `DATA_COLUMN_UNKNOWN` | R | G-2c | S155 |
| 6 | `DATA_CONCEPT_DUPLICATE` | R | G-2b | S150, S365 |
| 7 | `DATA_CONCEPT_SIMILAR` | R | G-2b | S151 |
| 8 | `DATA_CONCEPT_UNKNOWN` | R | G-2c | S155 |
| 9 | `DATA_CONFLICT_UNKNOWN` | R | G-5b | S187 |
| 10 | `DATA_DB_MISSING` | R | G-1c | S122 |
| 11 | `DATA_DESCRIPTION_MISSING` | R | G-4a (also raised by G-2c, G-2d) | S179, S255 |
| 12 | `DATA_ENTITY_UNKNOWN` | R | G-5a | S187 |
| 13 | `DATA_FILE_FOREIGN` (details.reason `schema` with `objects` counts: G-FIX3) | R | G-1a | S74, S122; R3-17 |
| 14 | `DATA_FILE_INVALID` (details.statement, `trigger: "no-delete"`: G-FIX3) | R | G-1a | S69, S122; R3-17 |
| 15 | `DATA_GLOSSARY_HANDWRITTEN` | R | G-7 | S198 |
| 16 | `DATA_HASH_STALE` | F | G-8 | S207 |
| 17 | `DATA_IMPORT_FORMAT` | R | G-3a (XLSX cases G-3b) | S136 |
| 18 | `DATA_IMPORT_TOO_LARGE` (details.limit `file \| rows \| columns \| cell \| imports \| xlsx-uncompressed \| xlsx-ratio \| xlsx-entry \| xlsx-tag \| time`) | R | G-3a (XLSX cases G-3b) | S135; R3-20 |
| 19 | `DATA_MAPPING_MISSING` | R | G-5a | S187 |
| 20 | `DATA_MAP_TYPE` | R | G-2c | S155 |
| 21 | `DATA_MAP_UNIT` | R | G-2c | S155 |
| 22 | `DATA_MIGRATION_FAILED` | R | G-4a | S179 |
| 23 | `DATA_NAME_ABBREVIATION` | R | G-2a | S245; A 5 |
| 24 | `DATA_NAME_INVALID` | R | G-2a | S137, S179 |
| 25 | `DATA_NAME_TAKEN` | R | G-4a | S179 |
| 26 | `DATA_PROMOTE_PREMATURE` | R | G-4b | S175 |
| 27 | `DATA_QUERY_DENIED` | R | G-6a | S194, S364; Q 2 (recursive CTE) |
| 28 | `DATA_QUERY_INVALID` | R | G-6a | S194 |
| 29 | `DATA_QUERY_MULTI` | R | G-6a | S96, S194; Q 2 (`sourceSQL` rule) |
| 30 | `DATA_QUERY_NOT_READ_ONLY` | R | G-6a | S194 |
| 31 | `DATA_QUERY_TIMEOUT` | R | G-6b1 (main kill: G-6b2) | S98, S194; Q 3 |
| 32 | `DATA_QUERY_UNAVAILABLE` (details.reason `no-broker \| queue \| crashed \| stopped \| path`) | R | G-6b1 (main reasons: G-6b2) | Q 3.5 |
| 33 | `DATA_QUERY_UNKNOWN` | R | G-6c | S194 |
| 34 | `DATA_REF_UNKNOWN` | F | G-8 | S208 |
| 35 | `DATA_REVERT_DATA_LOSS` | R | G-4a | S179 |
| 36 | `DATA_REVERT_NOT_LATEST` | R | G-4a | S179 |
| 37 | `DATA_ROW_NOT_RUNNING` | R | G-1c (shared call preamble) | S104 |
| 38 | `DATA_SOURCE_REF_INVALID` | R | G-5a | S187 |
| 39 | `DATA_SOURCE_UNKNOWN` | R | G-3a | S134 |
| 40 | `DATA_SYNONYM_TAKEN` | R | G-2b | S153 |
| 41 | `DATA_TYPE_INVALID` | R | G-5a | S187 |
| 42 | `DATA_VALUE_MISMATCH` | F | G-8 | S206, S368 |
| 43 | `DATA_VIEW_INVALID` | R | G-4a | S179 |
| 44 | `DATA_VIEW_READS_RAW` | R | G-4a | S176 |
| 45 | `GLOSSARY_BLOCK_STALE` | F | G-8 | S211 |
| 46 | `GLOSSARY_MEANING_DIFFERS` | F | G-8 | S210 |
| 47 | `GLOSSARY_SYNONYM_USED` | F | G-8 | S212 |
| 48 | `GLOSSARY_TERM_UNKNOWN` | F | G-8 | S209 |

Totals: 48 codes (41 refusals, 7 findings) = the spec's 45, minus `DATA_PLACEMENT_PENDING`, plus 3 from A and 1 from Q.

### 3.1 Fixed tables (all created by `D0001_data_init`; schema owner G-1b)

| # | Table | Writer row | Columns (the full set D0001 creates; rev 3, R3-08) | Source |
|---|---|---|---|---|
| 1 | `attr_value` | G-5a | `id`, `entity`, `entity_id`, `concept_id` FK `meta_concept`, `value_text`, `value_num`, `unit`, `source_ref`, `note`, `mission`, `mission_row`, `created_at`, `updated_at`, `status` (`active`, `obsolete`, `candidate`) | S163; R3-07 |
| 2 | `meta_source` | G-1c | `id`, `path`, `sha256`, `register_line`, `status`, `mission`, `mission_row`, `created_at`, `updated_at`; synced from `sources.md` | S119, S134 |
| 3 | `meta_file` | G-1c | `path`, `sha256`, `bytes`, `status`, `mission`, `mission_row`, `created_at`, `updated_at` (the inventory; name closes gap X-3) | S119 |
| 4 | `meta_dataset` | G-3a | `name`, `source`, `table_name`, `format`, `path`, `status`, `mission`, `mission_row`, `created_at`, `updated_at` | S109 |
| 5 | `meta_column` | G-3a | `dataset`, `column_name`, `source_label`, `position`, `mission`, `mission_row`, `created_at` | S109, S128 |
| 6 | `meta_import` | G-3a | `id` `I-NNNNNN`, `source`, `dataset`, `file_sha256`, `rows`, `sheet`, `json_pointer`, `header_row`, `table_index`, `mission`, `mission_row`, `created_at` | C 3.3; R3-04, R3-05 |
| 7 | `meta_concept` | G-2c | `id`, `entity`, `attribute`, `term`, `type`, `unit`, `description` (Indonesian), `promoted`, `status`, `mission`, `mission_row`, `created_at`, `updated_at` | S110, S255 |
| 8 | `meta_synonym` | G-2c | `concept_id`, `synonym`, `mission`, `mission_row`, `created_at` | S110 |
| 9 | `meta_mapping` | G-2c | `dataset`, `column_name`, `concept_id`, `transform`, `status`, `mission`, `mission_row`, `created_at`, `updated_at` | S110, S183 |
| 10 | `meta_concept_distinction` | G-2c | `concept_id`, `distinct_from`, `reason` (the `distinctFrom` reason), `mission`, `mission_row`, `created_at` | S152 |
| 11 | `meta_abbreviation` | G-2d | `abbreviation` PK, `expansion`, `description`, `decision_id`, `decision_by` (`user`, `controller`), `decision_autonomous` (0, 1), `mission`, `mission_row`, `created_at` | A 4 |
| 12 | `meta_migration` | G-4a (revert columns G-4b) | `id`, `seq`, `name`, `description`, `up_sql`, `down_sql` (generated), `down_loss_sql`, `sha256` (`migrationSha256`), `status`, `mission`, `mission_row`, `created_at`, `updated_at`, `reverted_mission`, `reverted_mission_row`, `reverted_at` | S83, S111; R3-06, R3-16 |
| 13 | `meta_table` | G-4a | `name` (every `ent_`, `rel_`, `v_`), `kind` (`entity`, `relation`, `view`), `description` (Indonesian), `migration_id`, `status`, `mission`, `mission_row`, `created_at`, `updated_at` | S255 |
| 14 | `meta_upsert` | G-5a | `id` `U-NNNNNN`, `entity`, `inserted`, `updated`, `skipped`, `conflicts_opened`, `mission`, `mission_row`, `created_at` | C 3.3; F 2 |
| 15 | `meta_conflict` | G-5b | `id` `CF-NNNNNN`, `entity`, `entity_id`, `concept_id`, `accepted_value_id`, `candidate_value_id`, `upsert_id`, `status` (`open`, `resolved`), `kept_value_id`, `reason`, `resolved_mission`, `resolved_mission_row`, `mission`, `mission_row`, `created_at`, `updated_at` | S112, S185; F 3; R3-25 |
| 16 | `meta_query` | G-6c | `id` `Q-NNNN`, `purpose`, `sql`, `sql_sha256`, `status`, `mission`, `mission_row`, `created_at`, `updated_at` | S113, S191 |
| 17 | `meta_query_run` | G-6c (G-8 for check re-runs) | `id` `R-NNNNNN`, `kind` (`query`, `check`), `query_id`, `view`, `sql_sha256`, `result_sha256`, `row_count`, `mission`, `mission_row`, `ran_at` | C 3.3; R3-03 |
| 18 | `meta_check_run` | G-8 | `id`, `document_id` (the Studio document id, C112), `revision_no`, `data_value_mismatch`, `data_hash_stale`, `data_ref_unknown`, `glossary_term_unknown`, `glossary_meaning_differs`, `glossary_block_stale`, `glossary_synonym_used`, `mission`, `mission_row`, `ran_at` | C 8 |
| 19 | `meta_obsolete` | G-5a (G-5b) | `id`, `entity`, `row_id`, `reason`, `mission`, `mission_row`, `created_at` | D C113, C115; R3-02 |

No-DELETE trigger `<table>_no_delete` on `ent_`, `rel_`, `attr_value` (S228), on the tool tables (A 4) and on `src_` tables, built only by `noDeleteTriggerSql` (kind `status`, or `reimport` for `src_`) in `DS/src/data-store/schema-contract.ts` (R3-16). Constant of the table list: `DATA_FIXED_TABLES` (d0001-data-init.ts:49-69).

## 4. Names, patterns and ids

| Item | Pattern or value | Owner | Source |
|---|---|---|---|
| entity, attribute, dataset, purpose | `^[a-z][a-z0-9]*(_[a-z0-9]+)*$`, max 30 (`NAME_PATTERN`, `NAME_MAX_LENGTH`), English singular noun, no SQLite keyword, no unit | G-2a | S236 |
| concept id | `<entity>.<attribute>` | G-2a | S237 |
| source id | `^[A-Za-z0-9][A-Za-z0-9-]{0,39}$` | G-3a | S126 |
| source slug | register id lowercased, `-` removed | G-3a | S127 |
| raw column slug | snake_case ASCII, max 40, collisions `_2` | G-2a | S128 |
| foreign key, boolean, timestamp, date | `<entity>_id`; `is_`/`has_`; `_at`; `_on` | G-2a | S242-243 |
| release abbreviation list | `id, ref, url, qty, pct, avg, min, max, no, sku, iso, api, gps, nib, npwp, pids, vms, cctv, nvr, dvr, lpr, anpr, acs, ptz, poe, ups, boq, rab, hps, ppn, pph, spk, po, rfq, rfp, sla` (36: the 15 of revision 2 plus 21 domain terms; `RELEASE_ABBREVIATIONS`) | G-2a | S245; D C95; R3-01 |
| project abbreviation | `^[a-z][a-z0-9]{1,9}$` (`ABBREVIATION_PATTERN`) | G-2a | A 3 |
| expansion | `^[a-z]+( [a-z]+){0,5}$`, max 60 (`EXPANSION_PATTERN`) | G-2a | A 3 |
| abbreviation recognition | release list or project list: accepted; in `ABBREVIATION_EXPANSIONS`: refused with suggestion; 2-5 letters without `a e i o u y`: refused | G-2a | A 5 (closes gap X-6) |
| units and abbreviations | separate lists: `%`, `percent`, `persen`, `pct` are unit aliases of percent; `pct` stays usable as an abbreviation in names | G-2a | D C95 |
| entity row id | `<entity>:<slug of natural key values joined by '-'>`, max 120 | G-5a | S184, S222 |
| system migration | `D0001_data_init` (`D0001_ID`; the only one in 1.3.7; closes gap X-7) | G-1b | S82 |
| project migration | `P0001_<name>`, gap-free | G-4a | S83 |
| saved query | `Q-NNNN` (at most 9 999; then `DATA_QUERY_INVALID` limit `queries`) | G-6c | S191; R3-26 |
| import, upsert, query run | `I-NNNNNN`, `U-NNNNNN`, `R-NNNNNN` (at most 999 999 each; then limit `imports` / `runs`) | G-3a, G-5a, G-6c | C 3.3; R3-26 |
| conflict | `CF-NNNNNN` (closes gap X-5) | G-5b | F 3; R3-25 |
| `source_ref` | `<register id>[#<locator>]`, locators `p=`, `sheet=<name>;row=<n>`, `line=`, `url=<https url>`, `q=<Q-id>`; max 300 | G-5a | S251 |
| register entry `src` | `data:Q-NNNN#<16 hex>` or `data:v_<purpose>#<16 hex>`; mark `DITURUNKAN` | G-6c | S192, S274 |
| F4 output tokens | `data:import:I-NNNNNN`, `data:upsert:U-NNNNNN`, `data:Q-NNNN#<16 hex>`, `data:v_<purpose>#<16 hex>`; prefixes `IMPORT_TOKEN_PREFIX`, `UPSERT_TOKEN_PREFIX`, `QUERY_TOKEN_PREFIX`; one parser `dataEvidenceRef` | G-14b | C 3.2; R3-27 |
| row markers (`resources`) | `project-database:collect`, `project-database:analyse`, `project-database:check` (`PROJECT_DATABASE_MARKERS`) | G-14b (constant), G-14e (planning text) | C 2 |
| `data-log:` line | `data-log: <tool> <evidence token> <what> \| <counts> \| sources <ids> \| <mission>/<row>` | G-3a, G-5a, G-6c (reply); G-11a (skill) | C 4.3 |
| conflict finding id | `data-conflict-<upsert id>`, i.e. `data-conflict-U-NNNNNN` | G-5c | F 2; R3-25 |
| carry finding id | `rehome-register-<journalId>` | G-P1 | P P-8 |
| glossary RUMAH of an abbreviation | `abbr:<abbreviation>` | G-7 | A 6 |
| no-DELETE trigger name | `<table>_no_delete` (`noDeleteTriggerName`) | G-1b; G-V5 (V5-A) | R3-16 |
| concept types | `text, integer, number, money, date, datetime, boolean, enum:<v1\|v2..>, url, ref:<entity>` | G-2b | S142 |
| unit aliases | `Rp`, `rupiah` -> `IDR`; `%` -> `percent` | G-2a | S142 |

## 5. Caps and constants

| # | Item | Value | Owner | Source |
|---|---|---|---|---|
| 1 | `application_id` | 1398231629 (0x5357524D, "SWRM"; closes gap X-1) | G-C1 | S70 |
| 2 | `busy_timeout` | 5 000 ms, as `STORE_BUSY_TIMEOUT_MS` (`DS/src/store/studio-store.ts:75`; closes gap X-2) | G-1a | S70 |
| 3 | Pragmas | WAL (must return `wal`), `synchronous = NORMAL`, `foreign_keys = ON`, `trusted_schema = OFF`, defensive on, `user_version` = data schema version | G-1a | S69-70 |
| 4 | Checkpoint | `wal_checkpoint(TRUNCATE)` after every write; retried when the file's queue is next idle if a reader blocked it | G-1a; retry G-P2 | S73; P P-4 |
| 5 | Pre-revert backups kept | newest 5 | G-4a | S58 |
| 6 | `limits.attach` | 0 | G-6a | S94 |
| 7 | `QUERY_TIMEOUT_MS` | 5 000 (main kills the query process) | G-6b1, G-6b2 | S98; Q 3 |
| 8 | `QUERY_GRACE_MS` | 1 000 (host-side deadline beyond the timeout) | G-6b1 | Q 3.5 |
| 9 | `QUERY_QUEUE_MAX` | 8 waiting | G-6b2 | Q 3.3 |
| 10 | `QUERY_RESTARTS_MAX` | 3 per 60 s | G-6b2 | Q 3.3 |
| 11 | Query rows returned | default 200, max 1 000 | G-6b1 | S99, S191 |
| 12 | Hash coverage | 100 000 rows | G-6b1 | S99 |
| 13 | Result text | 512 KiB (524 288 B) | G-6b1 | S99 |
| 14 | Cell text | 4 KiB (4 096 B), truncated cells flagged | G-6b1 | S99 |
| 15 | Query `sql` | max 20 000 chars, one SELECT/WITH | G-6c | S191 |
| 16 | Query `params` | max 50 | G-6c | S191 |
| 17 | `scanRoots` | max 10 | G-1c | S118 |
| 18 | Inventory walk | 2 000 files, 64 MiB, 10 s, no links | G-1c | S119 |
| 19 | Import file / rows / columns / cell | 50 MiB / 200 000 / 200 / 32 KiB | G-3a | S135 |
| 20 | XLSX total uncompressed / ratio | 200 MiB / 100 | G-3b | S135 |
| 21 | Import formats, encodings, header | `csv\|xlsx\|md\|json`; `utf-8`, `windows-1252`; `headerRow` 1; `tableIndex` 1-based | G-3a | S126 |
| 22 | Concept `register` | max 50 per call | G-2c | S142 |
| 23 | Concept description | 20-500 chars | G-2c | S142, S255 |
| 24 | Synonyms | max 20 | G-2c | S142 |
| 25 | `distinctFrom` reason | min 20 chars | G-2b | S142 |
| 26 | Concept `map` | max 200 per call | G-2c | S143 |
| 27 | Guard similar | Jaccard >= 0.5 or edit distance <= 2 (same type, compatible unit); description overlap >= 0.6 | G-2b | S151 |
| 28 | Guard candidates | up to 5 | G-2b | S151 |
| 29 | Map type sample | 100 values | G-2c | S155 |
| 30 | `ABBREVIATION_PER_CALL_MAX` | 10 | G-2c | A 3 |
| 31 | `ABBREVIATION_MAX_PER_PROJECT` | 100 | G-2d | A 3 |
| 32 | Migration steps | max 20 | G-4a | S169 |
| 33 | `naturalKey` | 1-3 concept ids | G-4a | S173 |
| 34 | Promote | >= 2 sources, or read by a `createView` of the same migration | G-4b | S175 |
| 35 | `addIndex` | max 3 columns | G-4a | S177 |
| 36 | Upsert `records` | max 500 | G-5a | S183 |
| 37 | Upsert batch / call | 5 000 rows per transaction / 30 s per call, then `partial: true` and a cursor | G-5a | S186 |
| 38 | `CONFLICT_FINDING_SEVERITY` | `medium` | G-5c | F 2 |
| 39 | `resultSha256` | sha256 of canonical JSON `{columns, rows}`, rows sorted by their canonical JSON; register prefix 16 hex | G-6b1 | S192-193 |
| 40 | `GLOSSARY_SYNONYM_USED` places | first 10 | G-8 | S212 |
| 41 | Entity row id | max 120 | G-5a | S222 |
| 42 | `source_ref` | max 300 | G-5a | S251 |
| 43 | Mission Control summary | mtime cache, 500 ms budget, busy wait at most half the budget, failure `data: {unavailable: true}` | G-10a | S305, S326; D C89, C101; R3-12 |
| 44 | `DATA_HANDLE_IDLE_MS` | 60 000 | G-P2 | P P-7 |
| 45 | `CARRY_MAX_FILES` | 2 000 | G-P1 | P P-2 |
| 46 | `CARRY_MAX_BYTES` | 2 GiB (2 147 483 648 B) | G-P1 | P P-2 |
| 47 | `CARRY_QUIET_ATTEMPTS` | 3 | G-P1 | P P-4 |
| 48 | `CARRY_QUIET_WAIT_MS` | 250 | G-P1 | P P-4 |
| 49 | `RAW_TABLE_ROWS_WARN` | 20 table body rows | G-14c | C 4.2 |
| 50 | `RAW_TABLE_READ_MAX_BYTES` | 1 048 576 | G-14c | C 4.2 |
| 51 | `XLSX_TAG_MAX_CHARS` | 32 768 chars, then `DATA_IMPORT_TOO_LARGE` limit `xlsx-tag` | G-3b (G-V5 V5-B) | D C129, C130; R3-18 |
| 52 | `IMPORT_TIME_BUDGET_MS` | 10 000 ms per import read, then `DATA_IMPORT_TOO_LARGE` limit `time` | G-3a (G-V5 V5-B) | D C129, C130; R3-19 |
| 53 | `QUERY_HASH_INPUT_MAX_BYTES` | 64 MiB (67 108 864 B) of row JSON kept for `resultSha256` (query-process.ts) | G-6b1 (G-V5 V5-D) | D C129, C130; R3-21 |
| 54 | `QUERY_CONNECTION_LIMITS` | `length` 1 048 576, `sqlLength` 102 400, `exprDepth` 1 000, `compoundSelect` 500 (query-guard.ts) | G-6b1 | D C99, C104; R3-09 |
