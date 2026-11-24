/**
 * Swarm 1.3.7 group G row G-1b: system migration `D0001_data_init` of the project database (spec G 2.3, 3.4, 4.1;
 * register rev 2 sections 3.1 and 4 "system migration"; delta abbreviation section 4; delta collection rule 3.3 and
 * section 8; security R-G8).
 *
 * Up: the 19 fixed tables of register 3.1 (18 of revision 2, plus `meta_obsolete`, G-5b), their indexes, one no-DELETE trigger per table, `user_version = 1`.
 * It also creates the runner's `store_meta` table when absent: `applyMigrations` (`DS/src/store/migrations/index.ts`,
 * unchanged) writes `schema_version` there after every migration and `store_id` / `created_by_release` after seq 1.
 * The runner's journal table `migration` is created by the runner itself.
 *
 * Down: drops the 19 tables (their indexes and triggers go with them; SQLite drops a table's triggers before the
 * implicit delete, so the no-DELETE triggers do not block the drop) and sets `user_version = 0`. Afterwards the file
 * holds only the runner's `migration` and `store_meta`. Rows in any of the 19 tables are data loss: `downLossSql`
 * counts them, so a revert with rows needs `acceptDataLoss`.
 *
 * 1.3.7 G-4b (C105, ISSUE G-4a-2; D0001 is unreleased, so edited in place): `meta_migration` also records who reverted a
 * project migration: `reverted_mission`, `reverted_mission_row`, `reverted_at` (all NULL, or all set on an `obsolete`
 * row; written by `revertProjectMigration`, `DS/src/data-store/migrate.ts`).
 *
 * 1.3.7 G-5b (C113, edited in place like G-4b): table 19 `meta_obsolete` keeps the reason an entity row was marked
 * obsolete by `studio_data_upsert` (`entity`, `row_id`, `reason`, `mission`, `mission_row`, `created_at`; ISSUE 5a-2:
 * `ent_` tables have no column for it), with its no-DELETE trigger like every other table; `meta_import` records where
 * an import's rows sit in the file (`sheet` for XLSX, `json_pointer` for JSON; ISSUE 5a-4), so the upsert can give
 * dataset rows a `source_ref` locator.
 *
 * 1.3.7 G-FIX1 (C116, FIX1-I1, edited in place): `meta_import` also records `header_row` (CSV and XLSX, the only
 * formats that take one) and `table_index` (Markdown), NULL for the other formats; an unchanged re-import is the same
 * file sha256 at the same sheet, JSON pointer, header row and table index (import-core.ts).
 *
 * Column standard (owner notes item 4, translated by U13; spec 4.1): every table records who wrote a row (`mission`,
 * `mission_row`) and when (`created_at`, plus `updated_at` where a row can change; `ran_at` where the register says
 * so), all ISO 8601 UTC text. Tables whose rows can be retired carry `status` (`active`, `obsolete`; `attr_value`
 * adds `candidate`, `meta_conflict` uses `open`, `resolved`) instead of a delete. `mission_row` may be NULL only in
 * `meta_source` and `meta_file`: `studio_data_open` with `create` writes them while the mission is draft (S0, no
 * running row). Columns the register fixes are used verbatim even where they are SQLite keywords (`rows`, `view`);
 * every identifier here is double-quoted. Value checks are defence in depth; the tools validate first.
 */

/** Register 4 "system migration": the only system migration of 1.3.7 (gap X-7). */
export const D0001_ID = "D0001_data_init"

/** `PRAGMA user_version` after D0001 (register 5 #3: `user_version` = data schema version). */
export const D0001_USER_VERSION = 1

/** Register 3.1, in register order (rows 1-18; row 19 `meta_obsolete` by C113, register revision 3). */
/** @internal test seam */
export const DATA_FIXED_TABLES = [
  "attr_value",
  "meta_source",
  "meta_file",
  "meta_dataset",
  "meta_column",
  "meta_import",
  "meta_concept",
  "meta_synonym",
  "meta_mapping",
  "meta_concept_distinction",
  "meta_abbreviation",
  "meta_migration",
  "meta_table",
  "meta_upsert",
  "meta_conflict",
  "meta_query",
  "meta_query_run",
  "meta_check_run",
  "meta_obsolete",
] as const
type DataFixedTable = (typeof DATA_FIXED_TABLES)[number]

/** The trigger that refuses DELETE on a fixed table (R-G8; spec line 228, delta abbreviation section 4). */
export function noDeleteTriggerName(table: string): string {
  return `${table}_no_delete`
}

// ---- column fragments ----

const iso = (c: string) => `"${c}" TEXT NOT NULL CHECK ("${c}" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]*Z')`
const isoNull = (c: string) => `"${c}" TEXT CHECK ("${c}" IS NULL OR "${c}" GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9]*Z')`
const sha = (c: string) => `"${c}" TEXT NOT NULL CHECK (length("${c}") = 64 AND "${c}" NOT GLOB '*[^0-9a-f]*')`
const count = (c: string) => `"${c}" INTEGER NOT NULL DEFAULT 0 CHECK ("${c}" >= 0)`
const described = (c: string) => `"${c}" TEXT NOT NULL CHECK (length("${c}") BETWEEN 20 AND 500)`
const SIX = "[0-9][0-9][0-9][0-9][0-9][0-9]"
const STATUS = `"status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'obsolete'))`
/** Who wrote the row: a running row of a mission. */
const WHO = `"mission" TEXT NOT NULL, "mission_row" TEXT NOT NULL`
/** Written by `studio_data_open`, possibly while the mission is draft (no row yet). */
const WHO_OPEN = `"mission" TEXT NOT NULL, "mission_row" TEXT`
const CREATED = iso("created_at")
const CHANGED = `${iso("created_at")}, ${iso("updated_at")}`

/** Table definitions in creation order (a parent before the tables that reference it). */
const TABLE_SQL: Record<DataFixedTable, string> = {
  meta_source: `CREATE TABLE "meta_source" (
  "id" TEXT PRIMARY KEY CHECK (length("id") BETWEEN 1 AND 40 AND "id" NOT GLOB '*[^A-Za-z0-9-]*' AND "id" NOT GLOB '-*'),
  "path" TEXT NOT NULL,
  ${sha("sha256")},
  "register_line" INTEGER NOT NULL CHECK ("register_line" >= 1),
  ${STATUS},
  ${WHO_OPEN},
  ${CHANGED}
);`,
  meta_file: `CREATE TABLE "meta_file" (
  "path" TEXT PRIMARY KEY CHECK (length("path") >= 1),
  ${sha("sha256")},
  "bytes" INTEGER NOT NULL CHECK ("bytes" >= 0),
  ${STATUS},
  ${WHO_OPEN},
  ${CHANGED}
);`,
  meta_dataset: `CREATE TABLE "meta_dataset" (
  "name" TEXT PRIMARY KEY,
  "source" TEXT NOT NULL REFERENCES "meta_source" ("id"),
  "table_name" TEXT NOT NULL UNIQUE CHECK ("table_name" GLOB 'src_*'),
  "format" TEXT NOT NULL CHECK ("format" IN ('csv', 'xlsx', 'md', 'json')),
  "path" TEXT NOT NULL,
  ${STATUS},
  ${WHO},
  ${CHANGED}
);`,
  meta_column: `CREATE TABLE "meta_column" (
  "dataset" TEXT NOT NULL REFERENCES "meta_dataset" ("name"),
  "column_name" TEXT NOT NULL,
  "source_label" TEXT NOT NULL,
  "position" INTEGER NOT NULL CHECK ("position" >= 1),
  ${WHO},
  ${CREATED},
  PRIMARY KEY ("dataset", "column_name")
);`,
  meta_import: `CREATE TABLE "meta_import" (
  "id" TEXT PRIMARY KEY CHECK ("id" GLOB 'I-${SIX}'),
  "source" TEXT NOT NULL REFERENCES "meta_source" ("id"),
  "dataset" TEXT NOT NULL REFERENCES "meta_dataset" ("name"),
  ${sha("file_sha256")},
  ${count("rows")},
  "sheet" TEXT CHECK ("sheet" IS NULL OR length("sheet") BETWEEN 1 AND 31),
  "json_pointer" TEXT CHECK ("json_pointer" IS NULL OR "json_pointer" = '' OR "json_pointer" GLOB '/*'),
  "header_row" INTEGER CHECK ("header_row" IS NULL OR (typeof("header_row") = 'integer' AND "header_row" >= 1)),
  "table_index" INTEGER CHECK ("table_index" IS NULL OR (typeof("table_index") = 'integer' AND "table_index" >= 1)),
  ${WHO},
  ${CREATED}
);`,
  meta_concept: `CREATE TABLE "meta_concept" (
  "id" TEXT PRIMARY KEY CHECK ("id" = "entity" || '.' || "attribute"),
  "entity" TEXT NOT NULL,
  "attribute" TEXT NOT NULL,
  "term" TEXT NOT NULL CHECK (length("term") >= 1),
  "type" TEXT NOT NULL,
  "unit" TEXT,
  ${described("description")},
  "promoted" INTEGER NOT NULL DEFAULT 0 CHECK ("promoted" IN (0, 1)),
  ${STATUS},
  ${WHO},
  ${CHANGED},
  UNIQUE ("entity", "attribute")
);`,
  meta_synonym: `CREATE TABLE "meta_synonym" (
  "concept_id" TEXT NOT NULL REFERENCES "meta_concept" ("id"),
  "synonym" TEXT NOT NULL CHECK (length("synonym") >= 1),
  ${WHO},
  ${CREATED},
  PRIMARY KEY ("concept_id", "synonym")
);`,
  meta_mapping: `CREATE TABLE "meta_mapping" (
  "dataset" TEXT NOT NULL,
  "column_name" TEXT NOT NULL,
  "concept_id" TEXT NOT NULL REFERENCES "meta_concept" ("id"),
  "transform" TEXT CHECK ("transform" IS NULL OR json_valid("transform")),
  ${STATUS},
  ${WHO},
  ${CHANGED},
  PRIMARY KEY ("dataset", "column_name"),
  FOREIGN KEY ("dataset", "column_name") REFERENCES "meta_column" ("dataset", "column_name")
);`,
  meta_concept_distinction: `CREATE TABLE "meta_concept_distinction" (
  "concept_id" TEXT NOT NULL REFERENCES "meta_concept" ("id"),
  "distinct_from" TEXT NOT NULL REFERENCES "meta_concept" ("id"),
  "reason" TEXT NOT NULL CHECK (length("reason") >= 20),
  ${WHO},
  ${CREATED},
  PRIMARY KEY ("concept_id", "distinct_from"),
  CHECK ("concept_id" <> "distinct_from")
);`,
  meta_abbreviation: `CREATE TABLE "meta_abbreviation" (
  "abbreviation" TEXT PRIMARY KEY CHECK (length("abbreviation") BETWEEN 2 AND 10 AND "abbreviation" GLOB '[a-z]*' AND "abbreviation" NOT GLOB '*[^a-z0-9]*'),
  "expansion" TEXT NOT NULL CHECK (length("expansion") BETWEEN 1 AND 60),
  "description" TEXT NOT NULL,
  "decision_id" TEXT NOT NULL,
  "decision_by" TEXT NOT NULL CHECK ("decision_by" IN ('user', 'controller')),
  "decision_autonomous" INTEGER NOT NULL CHECK ("decision_autonomous" IN (0, 1)),
  ${WHO},
  ${CREATED}
);`,
  meta_migration: `CREATE TABLE "meta_migration" (
  "id" TEXT NOT NULL CHECK ("id" GLOB 'P[0-9][0-9][0-9][0-9]_?*'),
  "seq" INTEGER NOT NULL CHECK ("seq" >= 1),
  "name" TEXT NOT NULL,
  ${described("description")},
  "up_sql" TEXT NOT NULL,
  "down_sql" TEXT NOT NULL,
  "down_loss_sql" TEXT,
  ${sha("sha256")},
  ${STATUS},
  ${WHO},
  ${CHANGED},
  "reverted_mission" TEXT,
  "reverted_mission_row" TEXT,
  ${isoNull("reverted_at")},
  CHECK (("reverted_mission" IS NULL) = ("reverted_at" IS NULL) AND ("reverted_mission_row" IS NULL) = ("reverted_at" IS NULL)),
  CHECK ("reverted_at" IS NULL OR "status" = 'obsolete')
);`,
  meta_table: `CREATE TABLE "meta_table" (
  "name" TEXT NOT NULL CHECK ("name" GLOB 'ent_?*' OR "name" GLOB 'rel_?*' OR "name" GLOB 'v_?*'),
  "kind" TEXT NOT NULL CHECK ("kind" IN ('entity', 'relation', 'view')),
  ${described("description")},
  "migration_id" TEXT NOT NULL,
  ${STATUS},
  ${WHO},
  ${CHANGED}
);`,
  meta_upsert: `CREATE TABLE "meta_upsert" (
  "id" TEXT PRIMARY KEY CHECK ("id" GLOB 'U-${SIX}'),
  "entity" TEXT NOT NULL,
  ${count("inserted")},
  ${count("updated")},
  ${count("skipped")},
  ${count("conflicts_opened")},
  ${WHO},
  ${CREATED}
);`,
  attr_value: `CREATE TABLE "attr_value" (
  "id" TEXT PRIMARY KEY,
  "entity" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "concept_id" TEXT NOT NULL REFERENCES "meta_concept" ("id"),
  "value_text" TEXT,
  "value_num" REAL,
  "unit" TEXT,
  "source_ref" TEXT NOT NULL CHECK (length("source_ref") BETWEEN 1 AND 300),
  "note" TEXT,
  ${WHO},
  ${CHANGED},
  "status" TEXT NOT NULL DEFAULT 'active' CHECK ("status" IN ('active', 'obsolete', 'candidate'))
);`,
  meta_conflict: `CREATE TABLE "meta_conflict" (
  "id" TEXT PRIMARY KEY CHECK ("id" GLOB 'CF-${SIX}'),
  "entity" TEXT NOT NULL,
  "entity_id" TEXT NOT NULL,
  "concept_id" TEXT NOT NULL REFERENCES "meta_concept" ("id"),
  "accepted_value_id" TEXT REFERENCES "attr_value" ("id"),
  "candidate_value_id" TEXT NOT NULL REFERENCES "attr_value" ("id"),
  "upsert_id" TEXT NOT NULL REFERENCES "meta_upsert" ("id"),
  "status" TEXT NOT NULL DEFAULT 'open' CHECK ("status" IN ('open', 'resolved')),
  "kept_value_id" TEXT REFERENCES "attr_value" ("id"),
  "reason" TEXT,
  "resolved_mission" TEXT,
  "resolved_mission_row" TEXT,
  ${WHO},
  ${CHANGED},
  CHECK ("status" = 'open' OR ("kept_value_id" IS NOT NULL AND "reason" IS NOT NULL))
);`,
  meta_query: `CREATE TABLE "meta_query" (
  "id" TEXT PRIMARY KEY CHECK ("id" GLOB 'Q-[0-9][0-9][0-9][0-9]'),
  "purpose" TEXT NOT NULL,
  "sql" TEXT NOT NULL CHECK (length("sql") BETWEEN 1 AND 20000),
  ${sha("sql_sha256")},
  ${STATUS},
  ${WHO},
  ${CHANGED}
);`,
  meta_query_run: `CREATE TABLE "meta_query_run" (
  "id" TEXT PRIMARY KEY CHECK ("id" GLOB 'R-${SIX}'),
  "kind" TEXT NOT NULL DEFAULT 'query' CHECK ("kind" IN ('query', 'check')),
  "query_id" TEXT REFERENCES "meta_query" ("id"),
  "view" TEXT CHECK ("view" IS NULL OR "view" GLOB 'v_?*'),
  ${sha("sql_sha256")},
  ${sha("result_sha256")},
  ${count("row_count")},
  ${WHO},
  ${iso("ran_at")}
);`,
  meta_check_run: `CREATE TABLE "meta_check_run" (
  "id" INTEGER PRIMARY KEY,
  "document_id" TEXT NOT NULL,
  "revision_no" INTEGER NOT NULL CHECK ("revision_no" >= 1),
  ${count("data_value_mismatch")},
  ${count("data_hash_stale")},
  ${count("data_ref_unknown")},
  ${count("glossary_term_unknown")},
  ${count("glossary_meaning_differs")},
  ${count("glossary_block_stale")},
  ${count("glossary_synonym_used")},
  ${WHO},
  ${iso("ran_at")}
);`,
  meta_obsolete: `CREATE TABLE "meta_obsolete" (
  "id" INTEGER PRIMARY KEY,
  "entity" TEXT NOT NULL,
  "row_id" TEXT NOT NULL CHECK (length("row_id") BETWEEN 1 AND 130),
  "reason" TEXT NOT NULL CHECK (length("reason") BETWEEN 1 AND 500),
  ${WHO},
  ${CREATED}
);`,
}

/** Creation order: parents first. Dropped in the reverse order. */
const CREATE_ORDER: readonly DataFixedTable[] = [
  "meta_source",
  "meta_file",
  "meta_dataset",
  "meta_column",
  "meta_import",
  "meta_concept",
  "meta_synonym",
  "meta_mapping",
  "meta_concept_distinction",
  "meta_abbreviation",
  "meta_migration",
  "meta_table",
  "meta_upsert",
  "attr_value",
  "meta_conflict",
  "meta_query",
  "meta_query_run",
  "meta_check_run",
  "meta_obsolete",
]

/** Indexes: foreign-key children and the (mission, mission_row) lookups of the evidence gate (G-14b). */
const INDEX_SQL = [
  `CREATE INDEX "attr_value_entity_idx" ON "attr_value" ("entity", "entity_id");`,
  `CREATE INDEX "attr_value_concept_idx" ON "attr_value" ("concept_id");`,
  `CREATE INDEX "meta_dataset_source_idx" ON "meta_dataset" ("source");`,
  `CREATE INDEX "meta_import_source_idx" ON "meta_import" ("source");`,
  `CREATE INDEX "meta_import_dataset_idx" ON "meta_import" ("dataset");`,
  `CREATE INDEX "meta_import_mission_idx" ON "meta_import" ("mission", "mission_row");`,
  `CREATE INDEX "meta_mapping_concept_idx" ON "meta_mapping" ("concept_id");`,
  `CREATE INDEX "meta_concept_distinction_from_idx" ON "meta_concept_distinction" ("distinct_from");`,
  `CREATE UNIQUE INDEX "meta_migration_active_id_idx" ON "meta_migration" ("id") WHERE "status" = 'active';`,
  `CREATE UNIQUE INDEX "meta_migration_active_seq_idx" ON "meta_migration" ("seq") WHERE "status" = 'active';`,
  `CREATE UNIQUE INDEX "meta_table_active_name_idx" ON "meta_table" ("name") WHERE "status" = 'active';`,
  `CREATE INDEX "meta_upsert_mission_idx" ON "meta_upsert" ("mission", "mission_row");`,
  `CREATE INDEX "meta_conflict_status_idx" ON "meta_conflict" ("status");`,
  `CREATE INDEX "meta_conflict_concept_idx" ON "meta_conflict" ("concept_id");`,
  `CREATE INDEX "meta_conflict_upsert_idx" ON "meta_conflict" ("upsert_id");`,
  `CREATE INDEX "meta_conflict_candidate_idx" ON "meta_conflict" ("candidate_value_id");`,
  `CREATE INDEX "meta_conflict_accepted_idx" ON "meta_conflict" ("accepted_value_id");`,
  `CREATE INDEX "meta_conflict_kept_idx" ON "meta_conflict" ("kept_value_id");`,
  `CREATE INDEX "meta_query_run_query_idx" ON "meta_query_run" ("query_id");`,
  `CREATE INDEX "meta_query_run_mission_idx" ON "meta_query_run" ("mission", "mission_row");`,
  `CREATE INDEX "meta_check_run_mission_idx" ON "meta_check_run" ("mission", "mission_row");`,
  `CREATE INDEX "meta_check_run_document_idx" ON "meta_check_run" ("document_id", "revision_no");`,
  `CREATE INDEX "meta_obsolete_row_idx" ON "meta_obsolete" ("entity", "row_id");`,
]

/**
 * R-G8: one `BEFORE DELETE ... RAISE(ABORT)` per fixed table. A row is retired through its `status`, never deleted.
 * `INSERT OR REPLACE` deletes the old row without firing delete triggers unless `PRAGMA recursive_triggers = ON`
 * (SQLite "REPLACE" rule); the data tools never use REPLACE, and the open path is asked to switch it on (G-1b request).
 */
function noDeleteTrigger(table: DataFixedTable): string {
  return `CREATE TRIGGER "${noDeleteTriggerName(table)}" BEFORE DELETE ON "${table}" BEGIN SELECT RAISE(ABORT, 'no delete on ${table}: rows are kept; retire a row through its status instead'); END;`
}

export const D0001_SQL = [
  `-- project database, system migration ${D0001_ID} (Swarm 1.3.7 row G-1b).`,
  `CREATE TABLE IF NOT EXISTS "store_meta" ("key" TEXT PRIMARY KEY, "value" TEXT NOT NULL);`,
  ...CREATE_ORDER.map((t) => TABLE_SQL[t]),
  ...INDEX_SQL,
  ...DATA_FIXED_TABLES.map(noDeleteTrigger),
  `PRAGMA user_version = ${D0001_USER_VERSION};`,
  "",
].join("\n")

/** Reverse step: children first; indexes and triggers go with their tables. `store_meta` stays (the runner writes to it). */
export const D0001_DOWN_SQL = [
  `-- project database, reverse of ${D0001_ID} (Swarm 1.3.7 row G-1b).`,
  ...[...CREATE_ORDER].reverse().map((t) => `DROP TABLE "${t}";`),
  `PRAGMA user_version = 0;`,
  "",
].join("\n")

/** Rows the reverse step discards: every row of the 19 tables. */
export const D0001_DOWN_LOSS_SQL = `SELECT ${DATA_FIXED_TABLES.map((t) => `(SELECT count(*) FROM "${t}")`).join(" + ")} AS n`
