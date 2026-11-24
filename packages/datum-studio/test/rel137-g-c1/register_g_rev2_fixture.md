<!-- Swarm 1.3.7 G-C1 fixture: sections 2.1 and 5 of docs/2026-11-23_swarm_1_3_7_patch/masterplan/01_specs_g_register.md
revision 2, verbatim. contract.test.ts parses this copy and, when the live register is reachable, checks this copy
still equals it. -->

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
| 13 | `DATA_FILE_FOREIGN` | R | G-1a | S74, S122 |
| 14 | `DATA_FILE_INVALID` | R | G-1a | S69, S122 |
| 15 | `DATA_GLOSSARY_HANDWRITTEN` | R | G-7 | S198 |
| 16 | `DATA_HASH_STALE` | F | G-8 | S207 |
| 17 | `DATA_IMPORT_FORMAT` | R | G-3a (XLSX cases G-3b) | S136 |
| 18 | `DATA_IMPORT_TOO_LARGE` | R | G-3a (XLSX cases G-3b) | S135 |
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
| 43 | Mission Control summary | mtime cache, 500 ms budget, failure `data: {unavailable}` | G-10a | S305, S326 |
| 44 | `DATA_HANDLE_IDLE_MS` | 60 000 | G-P2 | P P-7 |
| 45 | `CARRY_MAX_FILES` | 2 000 | G-P1 | P P-2 |
| 46 | `CARRY_MAX_BYTES` | 2 GiB (2 147 483 648 B) | G-P1 | P P-2 |
| 47 | `CARRY_QUIET_ATTEMPTS` | 3 | G-P1 | P P-4 |
| 48 | `CARRY_QUIET_WAIT_MS` | 250 | G-P1 | P P-4 |
| 49 | `RAW_TABLE_ROWS_WARN` | 20 table body rows | G-14c | C 4.2 |
| 50 | `RAW_TABLE_READ_MAX_BYTES` | 1 048 576 | G-14c | C 4.2 |
