/**
 * Swarm 1.3.7 group G row G-5a: the core of `studio_data_upsert` (spec G 3.4, 3.6 lines 181-187, 4.1, 4.3; register
 * rev 2 sections 2.1 rows 12, 19, 38, 41, 3.1 rows 1 and 14, 3.3, 4 "entity row id", "source_ref", "upsert", 5 #36 #37
 * #41 #42; delta collection rule 3.2, 3.3, 4.3; delta conflict findings F-1, F-2; security R-G1, R-G6, R-G8, R-G11).
 *
 * One call:
 *  1. Input shape (the closed schema of G-9a checks it too; defence in depth): `entity`, one of `records` (max
 *     `UPSERT_RECORDS_MAX`) or `fromDataset`, or neither when the call only marks rows obsolete; `cursor` only with
 *     `fromDataset`.
 *  2. Read phase on the current file (nothing written): `ent_<entity>` must be an active entity table
 *     (`DATA_ENTITY_UNKNOWN`); its natural key is the table's UNIQUE constraint; its concepts are the active
 *     `meta_concept` rows of the entity. Every item (a record, or a row of the dataset's import read through the active
 *     `meta_mapping` rows of this entity: `DATA_MAPPING_MISSING` when there is none, or when a natural-key concept is
 *     not mapped) is read as its concept types; any value that does not read refuses the call (`DATA_TYPE_INVALID`,
 *     sample of record indexes or source rows, never the values: R-G6), as does a bad `source_ref`
 *     (`DATA_SOURCE_REF_INVALID`) or a `ref:` value naming no row. An item without a natural-key value is skipped and
 *     counted (`skipped.noKey`).
 *  3. Write phase, `UPSERT_BATCH_ROWS` (5 000) items per transaction (G-1a write queue: `BEGIN IMMEDIATE`, commit,
 *     checkpoint). The first transaction takes the next `U-NNNNNN`, writes its `meta_upsert` row and applies the
 *     `obsolete` marks and `resolve` (G-5b); every transaction updates the `meta_upsert` counts, so the record is right
 *     after each commit. After `UPSERT_CALL_MAX_MS` (30 s), or `DATA_BUSY` on a later batch, the call stops with
 *     `partial: true` and a cursor `<import id>:<last source row written>`; a resumed call is a new call with its own
 *     `U-` id (delta conflict findings F-1).
 *  4. Per item: the row id is `<entity>:<natural key slug>`. A new id inserts the `ent_` row (natural key and promoted
 *     columns) and one `active` `attr_value` row per other concept. An existing `active` row: a promoted concept goes to
 *     its column, the others to `attr_value`. Equal value: nothing. No value yet: written. Different value from the same
 *     source (register id before `#`): the column is updated, or the old `attr_value` row is marked `obsolete` (note
 *     `superseded:<new id>`) and a new `active` row written. Different value from another source: the accepted value
 *     stays, the new one is written as a `candidate` row and handed to the conflict seam (`UpsertConflictHooks`, G-5b
 *     opens `meta_conflict` there). An `obsolete` entity row is not revived (`skipped.obsoleteRow`).
 *  5. `obsolete: [{id, reason}]` marks an entity row (`<entity>:...`) or an `attr_value` row of this entity obsolete
 *     (`attr_value.note` = `obsolete: <reason>`); an unknown id is `DATA_ENTITY_UNKNOWN` (`details.reason` `row`).
 *
 * G-5b (writer 2 of 3 of the upsert files): the hooks default to `CONFLICT_HOOKS` (upsert-conflicts.ts: one
 * `meta_conflict` `CF-NNNNNN` per new candidate; `resolve` closes conflicts; `DATA_CONFLICT_UNKNOWN`); a value a resolve
 * rejected is not offered again by the same source; the reason of an obsolete entity row goes to `meta_obsolete`;
 * dataset rows get the `source_ref` locator of the place the import recorded (`datasetSourceRef`, C113).
 *
 * G-5c (writer 3 of 3): after the last commit, `deps.findings` (bound by G-9a) records the call's new conflicts as one
 * mission finding `data-conflict-<upsert id>` and turns the finding of an earlier upsert `fixed` when this call's
 * `resolve` closed its last open conflict (upsert-finding.ts, delta conflict findings F-1..F-8). A finding failure
 * never fails the upsert: the reply says `finding: not recorded (<code>)`.
 *
 * Nothing is ever deleted and no row count ever decreases: only INSERT and UPDATE are used (never REPLACE, R-G8), and
 * the no-DELETE triggers of D0001 and G-4a stand behind that. Identifiers are built from validated names and quoted
 * through `quoteIdentifier` (R-G1); values travel as bound parameters. Log lines carry ids, codes and counts (R-G11).
 * The row-running preamble (`DATA_ROW_NOT_RUNNING`) is the tool layer's (G-1c); this core assumes it passed.
 */
import type { SqlValue, SqliteDb } from "../store/driver-types.ts"
import { StoreError } from "../store/errors.ts"
import { DataToolError, isDataToolError } from "./codes.ts"
import { UPSERT_BATCH_ROWS, UPSERT_CALL_MAX_MS, UPSERT_RECORDS_MAX } from "./constants.ts"
import type { DataLogger, DataStoreHost } from "./data-host.ts"
import type { MissionPathDeps } from "./data-path.ts"
import { attrValueField } from "./migrate-steps.ts"
import { checkResolveInput, CONFLICT_HOOKS, isRejectedRepeat } from "./upsert-conflicts.ts"
import { recordConflictFindings, type ConflictFindingSink } from "./upsert-finding.ts"
import { checkName, NAME_MAX_LENGTH, NAME_PATTERN, quoteIdentifier } from "./names.ts"
import type { DataConceptTransform, DataUpsertInput, DataUpsertOutput, DataUpsertRecord } from "./types.ts"
import {
  checkSourceRef,
  datasetSourceRef,
  entityRowId,
  fromAttr,
  fromColumn,
  groupedId,
  isAbsent,
  keyText,
  parseUpsertCursor,
  readValue,
  sameValue,
  sourceOfRef,
  toColumn,
  typedOf,
  upsertCursor,
  upsertLogLine,
  upsertToken,
  type TypedValue,
} from "./upsert-values.ts"

/** Failing items listed in a `DATA_TYPE_INVALID` refusal. */
const UPSERT_SAMPLES_SHOWN = 5
/** Characters kept of an `obsolete` reason in `attr_value.note`. */
export const OBSOLETE_REASON_MAX = 500

// ---- the conflict seam (G-5b writes the hooks; G-5a calls them) ----

/** What a hook may write with: the open transaction of the current batch and the call's identity. */
export interface UpsertWriteContext {
  db: SqliteDb
  upsertId: string
  mission: string
  row: string
  /** ISO 8601 UTC of the call. */
  at: string
  entity: string
  /** G-5b: the next `attr_value` id of this call (`<upsert id>/<NNNNNN>`), shared with the core so ids never repeat. */
  nextValueId: () => string
}

/** A value from another source that differs from the accepted one. The `candidate` row is already written. */
export interface DifferingValue {
  entityId: string
  conceptId: string
  /** The accepted `attr_value` row; `null` when the accepted value is a promoted column of the `ent_` row. */
  acceptedValueId: string | null
  candidateValueId: string
}

export interface UpsertConflictHooks {
  /** Called once per new candidate; returns true when it opened a conflict (counted in `conflictsOpened`). */
  differing(ctx: UpsertWriteContext, d: DifferingValue): boolean
  /** The `resolve` input, in the first transaction before any record; returns how many conflicts it closed. */
  resolve(ctx: UpsertWriteContext, list: NonNullable<DataUpsertInput["resolve"]>): number
}

/**
 * Test seam (the G-5a behaviour before G-5b): a differing value stays a `candidate` without a `meta_conflict` row, and
 * every conflict a `resolve` names is unknown. `upsertData` uses `CONFLICT_HOOKS` (upsert-conflicts.ts) by default.
 */
/** @internal test seam */
export const NO_CONFLICT_HOOKS: UpsertConflictHooks = {
  differing: () => false,
  resolve: (_ctx, list) => {
    if (list.length === 0) return 0
    throw new DataToolError("DATA_CONFLICT_UNKNOWN", `conflict ${String(list[0]?.conflict).slice(0, 20)} is not an open conflict of this project database.`, { conflicts: list.length })
  },
}

/** @internal test seam */
export interface UpsertDeps {
  host: DataStoreHost
  paths: MissionPathDeps
  /** Clock for `created_at` / `updated_at` (ISO 8601 UTC). */
  now?: () => Date
  /** Persistent log (the host wires it); ids, codes and counts only. */
  log?: DataLogger
  /** G-5b. Default `CONFLICT_HOOKS` (U14: a differing value always opens a conflict). */
  hooks?: UpsertConflictHooks
  /**
   * G-5c: the mission finding sink (G-9a binds `conflictFindingSink(store, writeOptions(args, session))`). Absent = no
   * finding is written (core tests); the conflicts are in `meta_conflict` either way.
   */
  findings?: ConflictFindingSink
  /** Test seam: items per transaction. Default `UPSERT_BATCH_ROWS`. */
  batchRows?: number
  /** Test seam: time per call before `partial`. Default `UPSERT_CALL_MAX_MS`. */
  callMaxMs?: number
  /** Test seam: monotonic ms for the call budget. Default `Date.now`. */
  clock?: () => number
}

// ---- the plan (read phase) ----

interface ConceptInfo {
  id: string
  attribute: string
  type: string
  unit: string | null
  /** A typed column of the `ent_` table (natural key or promoted). */
  column: boolean
  key: boolean
}

/** One record or dataset row, read and checked. */
interface Item {
  /** `records` index, or the dataset's `source_row`. */
  at: number
  sourceRef: string
  source: string
  skip?: "noKey" | "idTooLong"
  id?: string
  values: Map<string, TypedValue>
}

interface Plan {
  table: string
  concepts: Map<string, ConceptInfo>
  /** Natural-key concept ids, in key order. */
  key: ConceptInfo[]
  items: Item[]
  /** Dataset runs: the import the rows came from (for the cursor). */
  importId?: string
}

interface Failure {
  item: number
  concept: string
  why: string
}

function entityUnknown(entity: string, message: string, details: Record<string, unknown> = {}): DataToolError {
  return new DataToolError("DATA_ENTITY_UNKNOWN", message, { entity: entity.slice(0, NAME_MAX_LENGTH + 10), ...details })
}

function mappingMissing(reason: string, message: string, details: Record<string, unknown> = {}): DataToolError {
  return new DataToolError("DATA_MAPPING_MISSING", message, { reason, ...details })
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

/** Step 1: shape (no database). */
function checkInput(input: DataUpsertInput): void {
  if (typeof input.entity !== "string" || !NAME_PATTERN.test(input.entity) || input.entity.length > NAME_MAX_LENGTH) {
    throw entityUnknown(String(input.entity ?? ""), "entity is the name of an entity created with studio_data_migrate createEntity, e.g. vendor.", { reason: "name" })
  }
  if (input.records !== undefined && input.fromDataset !== undefined) {
    throw mappingMissing("input", "give either records or fromDataset, not both.")
  }
  if (input.records !== undefined) {
    if (!Array.isArray(input.records) || input.records.length < 1 || input.records.length > UPSERT_RECORDS_MAX) {
      throw new DataToolError("DATA_TYPE_INVALID", `records is a list of 1-${UPSERT_RECORDS_MAX} objects keyed by concept id, each with source_ref; send more in further calls, or import them (studio_data_import) and use fromDataset.`, {
        reason: "records",
        max: UPSERT_RECORDS_MAX,
      })
    }
  }
  if (input.fromDataset !== undefined && (!isPlainObject(input.fromDataset) || typeof input.fromDataset.dataset !== "string")) {
    throw mappingMissing("input", "fromDataset is {dataset, importId?}.")
  }
  if (input.cursor !== undefined && (input.fromDataset === undefined || typeof input.cursor !== "string" || parseUpsertCursor(input.cursor) === null)) {
    throw mappingMissing("cursor", "cursor is the value a partial reply returned (<import id>:<source row>), sent again with the same fromDataset.")
  }
  if (input.obsolete !== undefined) {
    if (!Array.isArray(input.obsolete)) throw entityUnknown(input.entity, "obsolete is a list of {id, reason}.", { reason: "input" })
    for (const o of input.obsolete) {
      if (!isPlainObject(o) || typeof o.id !== "string" || typeof o.reason !== "string" || o.reason.trim().length === 0 || o.reason.length > OBSOLETE_REASON_MAX) {
        throw entityUnknown(input.entity, `each obsolete entry is {id, reason}: the row id (<entity>:<key>) or value id, and a reason of 1-${OBSOLETE_REASON_MAX} characters.`, { reason: "input" })
      }
    }
  }
  if (input.resolve !== undefined) checkResolveInput(input.resolve)
}

/** Step 2a: the entity table, its natural key and its concepts. */
function readEntity(db: SqliteDb, entity: string): Pick<Plan, "table" | "concepts" | "key"> {
  try {
    checkName(entity, new Set(db.all<{ abbreviation: string }>(`SELECT "abbreviation" FROM "meta_abbreviation"`).map((r) => r.abbreviation)))
  } catch (e) {
    // a name the migrate tool refuses can never have a table
    if (isDataToolError(e)) throw entityUnknown(entity, `entity ${entity} cannot be an entity name (${e.code}); use the name of an entity created with studio_data_migrate.`, { reason: "name" })
    throw e
  }
  const table = `ent_${entity}`
  const known = db.get(`SELECT 1 AS "x" FROM "meta_table" WHERE "name" = ? AND "kind" = 'entity' AND "status" = 'active'`, [table])
  const real = db.get(`SELECT 1 AS "x" FROM sqlite_master WHERE type = 'table' AND name = ?`, [table])
  if (!known || !real) {
    const names = db.all<{ name: string }>(`SELECT "name" FROM "meta_table" WHERE "kind" = 'entity' AND "status" = 'active' ORDER BY "name" LIMIT 20`).map((r) => r.name.slice(4))
    throw entityUnknown(entity, `entity ${entity} has no table; create it with studio_data_migrate createEntity first${names.length > 0 ? ` (entities now: ${names.join(", ")})` : ""}.`, { reason: "unknown", entities: names })
  }
  const columns = new Set(db.all<{ name: string }>(`SELECT name FROM pragma_table_info(?)`, [table]).map((r) => r.name))
  const unique = db.all<{ name: string }>(`SELECT name FROM pragma_index_list(?) WHERE origin = 'u'`, [table])
  if (unique.length !== 1) throw entityUnknown(entity, `${table} has no single natural-key constraint; it was not made by the data tools.`, { reason: "schema" })
  const keyCols = db.all<{ name: string }>(`SELECT name FROM pragma_index_info(?) ORDER BY seqno`, [unique[0]!.name]).map((r) => r.name)
  const concepts = new Map<string, ConceptInfo>()
  for (const c of db.all<{ id: string; attribute: string; type: string; unit: string | null; promoted: number }>(
    `SELECT "id", "attribute", "type", "unit", "promoted" FROM "meta_concept" WHERE "entity" = ? AND "status" = 'active' ORDER BY "id"`,
    [entity],
  )) {
    const key = keyCols.includes(c.attribute)
    concepts.set(c.id, { id: c.id, attribute: c.attribute, type: c.type, unit: c.unit, key, column: key || (Number(c.promoted) === 1 && columns.has(c.attribute)) })
  }
  const key = keyCols.map((col) => concepts.get(`${entity}.${col}`))
  if (key.some((k) => k === undefined)) throw entityUnknown(entity, `a natural-key column of ${table} has no active concept.`, { reason: "schema" })
  return { table, concepts, key: key as ConceptInfo[] }
}

/** The item's id from its natural-key values. */
function identify(entity: string, key: readonly ConceptInfo[], item: Item): void {
  const texts: string[] = []
  for (const k of key) {
    const v = item.values.get(k.id)
    if (v === undefined) {
      item.skip = "noKey"
      return
    }
    texts.push(keyText(v))
  }
  const r = entityRowId(entity, texts)
  if ("skip" in r) item.skip = r.skip
  else item.id = r.id
}

function typeRefusal(failures: Failure[], total: number, what: "record" | "sourceRow"): DataToolError {
  const shown = failures.slice(0, UPSERT_SAMPLES_SHOWN)
  const where = what === "record" ? "records" : "source rows"
  return new DataToolError(
    "DATA_TYPE_INVALID",
    `${failures.length} value(s) in ${total} ${what === "record" ? "record(s)" : "row(s)"} do not read as their concept type (${where} ${shown.map((f) => f.item).join(", ")}${failures.length > shown.length ? ", ..." : ""}); nothing was written. Correct the values, or map the column with a transform (studio_data_concept).`,
    { failed: failures.length, samples: shown.map((f) => ({ [what]: f.item, concept: f.concept, why: f.why })) },
  )
}

/** Step 2b: `records`. */
function readRecords(db: SqliteDb, entity: string, concepts: Map<string, ConceptInfo>, records: readonly DataUpsertRecord[]): Item[] {
  const failures: Failure[] = []
  const items: Item[] = []
  records.forEach((rec, i) => {
    if (!isPlainObject(rec)) throw new DataToolError("DATA_TYPE_INVALID", `record ${i} is not an object keyed by concept id.`, { reason: "records", record: i })
    const source = checkSourceRef(rec.source_ref, { record: i })
    const values = new Map<string, TypedValue>()
    for (const [k, raw] of Object.entries(rec)) {
      if (k === "source_ref") continue
      const c = concepts.get(k)
      if (!c) {
        throw new DataToolError("DATA_CONCEPT_UNKNOWN", `record ${i}: ${k.slice(0, 70)} is not an active concept of entity ${entity}; register it with studio_data_concept, or leave it out.`, {
          record: i,
          concept: k.slice(0, 70),
          entity,
        })
      }
      if (isAbsent(raw)) continue
      const v = readValue(raw, c.type, c.unit)
      if (!v.ok) failures.push({ item: i, concept: c.id, why: v.why })
      else values.set(c.id, typedOf(v))
    }
    items.push({ at: i, sourceRef: rec.source_ref as string, source, values })
  })
  if (failures.length > 0) throw typeRefusal(failures, records.length, "record")
  knownSources(db, items)
  return items
}

/** Every source of the items is in the project's source register (`meta_source`). */
function knownSources(db: SqliteDb, items: readonly Item[]): void {
  const sources = [...new Set(items.map((i) => i.source))]
  for (const s of sources) {
    if (!db.get(`SELECT 1 AS "x" FROM "meta_source" WHERE "id" = ?`, [s])) {
      const first = items.find((i) => i.source === s)!
      throw new DataToolError("DATA_SOURCE_REF_INVALID", `source_ref names ${s}, which is not in the project's source register; add it to docs/00_register/sources.md and run studio_data_open, then upsert.`, {
        reason: "unknown-source",
        source: s,
        record: first.at,
      })
    }
  }
}

interface DatasetRow {
  name: string
  source: string
  table_name: string
  format: string
}

/** Step 2c: `fromDataset` through the active mappings of this entity. */
function readDataset(db: SqliteDb, entity: string, concepts: Map<string, ConceptInfo>, key: readonly ConceptInfo[], input: DataUpsertInput): { items: Item[]; importId?: string } {
  const fd = input.fromDataset!
  const ds = db.get<DatasetRow>(`SELECT "name", "source", "table_name", "format" FROM "meta_dataset" WHERE "name" = ?`, [fd.dataset])
  if (!ds) throw mappingMissing("dataset", `dataset ${String(fd.dataset).slice(0, 40)} has not been imported; import it with studio_data_import first.`, { dataset: String(fd.dataset).slice(0, 40) })
  const maps = db
    .all<{ column_name: string; concept_id: string; transform: string | null; position: number }>(
      `SELECT m."column_name", m."concept_id", m."transform", c."position" FROM "meta_mapping" m JOIN "meta_column" c ON c."dataset" = m."dataset" AND c."column_name" = m."column_name" WHERE m."dataset" = ? AND m."status" = 'active' ORDER BY c."position"`,
      [ds.name],
    )
    .filter((m) => concepts.has(m.concept_id))
  if (maps.length === 0) {
    throw mappingMissing("entity", `no column of dataset ${ds.name} is mapped to a concept of entity ${entity}; map the columns with studio_data_concept map first.`, { dataset: ds.name, entity })
  }
  const unmappedKey = key.filter((k) => !maps.some((m) => m.concept_id === k.id)).map((k) => k.id)
  if (unmappedKey.length > 0) {
    throw mappingMissing("natural-key", `the natural key of ${entity} (${unmappedKey.join(", ")}) is not mapped from dataset ${ds.name}; map it with studio_data_concept map, or the rows have no id.`, {
      dataset: ds.name,
      concepts: unmappedKey,
    })
  }

  // The import: cursor, then importId, then the dataset's active rows.
  const cursor = input.cursor !== undefined ? parseUpsertCursor(input.cursor)! : undefined
  if (cursor && fd.importId !== undefined && fd.importId !== cursor.importId) {
    throw mappingMissing("cursor", `the cursor belongs to import ${cursor.importId}, not ${String(fd.importId).slice(0, 12)}; send the cursor with the fromDataset of the call that returned it.`, { importId: cursor.importId })
  }
  const t = quoteIdentifier(ds.table_name)
  let importId = cursor?.importId ?? fd.importId
  if (importId !== undefined) {
    const imp = db.get<{ id: string; dataset: string; rows: number; file_sha256: string }>(`SELECT "id", "dataset", "rows", "file_sha256" FROM "meta_import" WHERE "id" = ?`, [importId])
    if (!imp || imp.dataset !== ds.name) throw mappingMissing("import", `import ${String(importId).slice(0, 12)} is not an import of dataset ${ds.name}.`, { dataset: ds.name })
    if (Number(imp.rows) === 0) {
      // C104: an unchanged re-import records 0 rows; its rows are those of the import that holds the same bytes.
      const holder = db.get<{ id: string }>(`SELECT "id" FROM "meta_import" WHERE "dataset" = ? AND "file_sha256" = ? AND "id" < ? AND "rows" > 0 ORDER BY "id" DESC LIMIT 1`, [ds.name, imp.file_sha256, imp.id])
      if (holder) importId = holder.id
    }
  } else {
    importId = db.get<{ import_id: string }>(`SELECT "import_id" FROM ${t} WHERE "status" = 'active' ORDER BY "source_row" LIMIT 1`)?.import_id
  }
  if (importId === undefined) return { items: [] }

  const transforms = maps.map((m) => (m.transform ? (JSON.parse(m.transform) as DataConceptTransform) : undefined))
  const cols = maps.map((m) => quoteIdentifier(m.column_name))
  const rows = db.all<Record<string, unknown>>(`SELECT "source_row"${cols.map((c, i) => `, ${c} AS "c${i}"`).join("")} FROM ${t} WHERE "import_id" = ? AND "source_row" > ? ORDER BY "source_row"`, [
    importId,
    cursor?.after ?? 0,
  ])
  // Register 4 "source_ref": CSV/Markdown `line=`, XLSX `sheet=;row=`, JSON `json=` from the place the import recorded
  // (C113, G-5b; `datasetSourceRef`).
  const place = db.get<{ sheet: string | null; json_pointer: string | null }>(`SELECT "sheet", "json_pointer" FROM "meta_import" WHERE "id" = ?`, [importId])
  const where = { sheet: place?.sheet ?? null, jsonPointer: place?.json_pointer ?? null }
  checkSourceRef(ds.source)
  const failures: Failure[] = []
  const items: Item[] = []
  for (const r of rows) {
    const sourceRow = Number(r.source_row)
    const values = new Map<string, TypedValue>()
    maps.forEach((m, i) => {
      if (values.has(m.concept_id)) return
      const raw = r[`c${i}`]
      if (isAbsent(raw)) return
      const c = concepts.get(m.concept_id)!
      const v = readValue(String(raw), c.type, c.unit, transforms[i])
      if (!v.ok) failures.push({ item: sourceRow, concept: c.id, why: v.why })
      else values.set(c.id, typedOf(v))
    })
    items.push({ at: sourceRow, sourceRef: datasetSourceRef(ds.source, ds.format, sourceRow, where), source: ds.source, values })
  }
  if (failures.length > 0) throw typeRefusal(failures, rows.length, "sourceRow")
  return { items, importId }
}

/** Step 2d: every `ref:<entity>` value names a row of that entity (or a row this call creates). */
function checkRefs(db: SqliteDb, plan: Plan, what: "record" | "sourceRow"): void {
  const created = new Set(plan.items.flatMap((i) => (i.id ? [i.id] : [])))
  const failures: Failure[] = []
  const exists = new Map<string, boolean>()
  for (const item of plan.items) {
    if (item.skip) continue
    for (const [cid, v] of item.values) {
      const c = plan.concepts.get(cid)!
      if (!c.type.startsWith("ref:")) continue
      const target = c.type.slice(4)
      const id = v.text ?? ""
      if (target === plan.table.slice(4) && created.has(id)) continue
      const k = `${target}\u0000${id}`
      let ok = exists.get(k)
      if (ok === undefined) {
        const real = db.get(`SELECT 1 AS "x" FROM sqlite_master WHERE type = 'table' AND name = ?`, [`ent_${target}`])
        ok = !!real && !!NAME_PATTERN.test(target) && !!db.get(`SELECT 1 AS "x" FROM ${quoteIdentifier(`ent_${target}`)} WHERE "id" = ?`, [id])
        exists.set(k, ok)
      }
      if (!ok) failures.push({ item: item.at, concept: cid, why: `names no row of entity ${target}` })
    }
  }
  if (failures.length > 0) throw typeRefusal(failures, plan.items.length, what)
}

function readPlan(db: SqliteDb, input: DataUpsertInput): Plan {
  const base = readEntity(db, input.entity)
  const plan: Plan = { ...base, items: [] }
  if (input.records !== undefined) plan.items = readRecords(db, input.entity, base.concepts, input.records)
  else if (input.fromDataset !== undefined) Object.assign(plan, readDataset(db, input.entity, base.concepts, base.key, input))
  for (const item of plan.items) identify(input.entity, base.key, item)
  checkRefs(db, plan, input.records !== undefined ? "record" : "sourceRow")
  return plan
}

// ---- the write phase ----

interface Counts {
  inserted: number
  updated: number
  skipped: { noKey: number; idTooLong: number; obsoleteRow: number }
  candidates: number
  conflictsOpened: number
  conflictsResolved: number
  obsoleted: number
  /** Value ids taken so far in this call (`<upsert id>/<n>`). */
  seq: number
  sources: Set<string>
}

function cloneCounts(c: Counts): Counts {
  return { ...c, skipped: { ...c.skipped }, sources: new Set(c.sources) }
}

function skippedTotal(c: Counts): number {
  return c.skipped.noKey + c.skipped.idTooLong + c.skipped.obsoleteRow
}

function nextUpsertId(db: SqliteDb): string {
  const last = db.get<{ id: string }>(`SELECT "id" FROM "meta_upsert" ORDER BY "id" DESC LIMIT 1`)
  const n = last ? Number(last.id.slice(2)) + 1 : 1
  if (n > 999_999) throw new Error("G-5a: the project database holds 999 999 upserts, the most an upsert id can number")
  return `U-${String(n).padStart(6, "0")}`
}

interface AttrRow {
  id: string
  value_text: unknown
  value_num: unknown
  source_ref: string
  status: string
}

interface Writer {
  ctx: UpsertWriteContext
  plan: Plan
  counts: Counts
  hooks: UpsertConflictHooks
}

function newValueId(w: Writer): string {
  w.counts.seq += 1
  return `${w.ctx.upsertId}/${String(w.counts.seq).padStart(6, "0")}`
}

/** Inserts one `attr_value` row (unit: the concept's for numeric types, as G-4b's promote expects). */
function insertAttr(w: Writer, entityId: string, c: ConceptInfo, v: TypedValue, sourceRef: string, status: "active" | "candidate"): string {
  const id = newValueId(w)
  const numeric = attrValueField(c.type) === "value_num"
  const { db, entity, mission, row, at } = w.ctx
  db.run(
    `INSERT INTO "attr_value" ("id", "entity", "entity_id", "concept_id", "value_text", "value_num", "unit", "source_ref", "note", "mission", "mission_row", "created_at", "updated_at", "status") VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, ?, ?)`,
    [id, entity, entityId, c.id, numeric ? null : (v.text ?? null), numeric ? (v.num ?? null) : null, numeric ? c.unit : null, sourceRef, mission, row, at, at, status],
  )
  return id
}

/** A value from another source that differs: a `candidate` row (once per source and value) and the conflict seam. */
function candidate(w: Writer, entityId: string, c: ConceptInfo, v: TypedValue, item: Item, acceptedValueId: string | null): void {
  const existing = w.ctx.db.all<AttrRow>(`SELECT "id", "value_text", "value_num", "source_ref", "status" FROM "attr_value" WHERE "entity_id" = ? AND "concept_id" = ? AND "status" = 'candidate'`, [entityId, c.id])
  if (existing.some((a) => sourceOfRef(a.source_ref) === item.source && sameValue(fromAttr(c.type, a), v))) return
  // G-5b: a value a resolve already rejected, sent again by the same source, does not re-open the settled conflict.
  if (isRejectedRepeat(w.ctx.db, entityId, c.id, c.type, item.source, v)) return
  const candidateValueId = insertAttr(w, entityId, c, v, item.sourceRef, "candidate")
  w.counts.candidates += 1
  if (w.hooks.differing(w.ctx, { entityId, conceptId: c.id, acceptedValueId, candidateValueId })) w.counts.conflictsOpened += 1
}

/** One concept value of an existing active row; true when the accepted value changed. */
function applyValue(w: Writer, ent: Record<string, unknown>, c: ConceptInfo, v: TypedValue, item: Item, sets: Map<string, SqlValue>): boolean {
  const entityId = String(ent.id)
  if (c.column) {
    if (c.key) return false
    const cur = fromColumn(c.type, ent[c.attribute])
    if (cur !== undefined && sameValue(cur, v)) return false
    if (cur === undefined || sourceOfRef(String(ent.source_ref)) === item.source) {
      sets.set(c.attribute, toColumn(c.type, v))
      return true
    }
    candidate(w, entityId, c, v, item, null)
    return false
  }
  const actives = w.ctx.db.all<AttrRow>(`SELECT "id", "value_text", "value_num", "source_ref", "status" FROM "attr_value" WHERE "entity_id" = ? AND "concept_id" = ? AND "status" = 'active' ORDER BY "id"`, [entityId, c.id])
  if (actives.length === 0) {
    insertAttr(w, entityId, c, v, item.sourceRef, "active")
    return true
  }
  if (actives.some((a) => sameValue(fromAttr(c.type, a), v))) return false
  const own = actives.find((a) => sourceOfRef(a.source_ref) === item.source)
  if (own) {
    const id = insertAttr(w, entityId, c, v, item.sourceRef, "active")
    const note = `superseded:${id}`
    w.ctx.db.run(`UPDATE "attr_value" SET "status" = 'obsolete', "note" = CASE WHEN "note" IS NULL THEN ? ELSE ? || char(10) || "note" END, "updated_at" = ? WHERE "id" = ?`, [note, note, w.ctx.at, own.id])
    return true
  }
  candidate(w, entityId, c, v, item, actives[0]!.id)
  return false
}

function applyItem(w: Writer, item: Item): void {
  if (item.skip) {
    w.counts.skipped[item.skip] += 1
    return
  }
  const { db, mission, row, at } = w.ctx
  const t = quoteIdentifier(w.plan.table)
  const id = item.id!
  const ent = db.get<Record<string, unknown>>(`SELECT * FROM ${t} WHERE "id" = ?`, [id])
  if (!ent) {
    const cols: string[] = ["id"]
    const vals: SqlValue[] = [id]
    for (const c of w.plan.concepts.values()) {
      const v = item.values.get(c.id)
      if (c.column && v !== undefined) {
        cols.push(c.attribute)
        vals.push(toColumn(c.type, v))
      }
    }
    cols.push("source_ref", "mission", "mission_row", "created_at", "updated_at", "status")
    vals.push(item.sourceRef, mission, row, at, at, "active")
    db.run(`INSERT INTO ${t} (${cols.map(quoteIdentifier).join(", ")}) VALUES (${cols.map(() => "?").join(", ")})`, vals)
    for (const c of w.plan.concepts.values()) {
      const v = item.values.get(c.id)
      if (!c.column && v !== undefined) insertAttr(w, id, c, v, item.sourceRef, "active")
    }
    w.counts.inserted += 1
    w.counts.sources.add(item.source)
    return
  }
  if (ent.status !== "active") {
    w.counts.skipped.obsoleteRow += 1
    return
  }
  const sets = new Map<string, SqlValue>()
  let changed = false
  const before = w.counts.candidates
  for (const c of w.plan.concepts.values()) {
    const v = item.values.get(c.id)
    if (v !== undefined && applyValue(w, ent, c, v, item, sets)) changed = true
  }
  if (changed || w.counts.candidates > before) w.counts.sources.add(item.source)
  if (!changed) return
  const assign = [...sets.keys()].map((k) => `${quoteIdentifier(k)} = ?`)
  db.run(`UPDATE ${t} SET ${[...assign, `"mission" = ?`, `"mission_row" = ?`, `"updated_at" = ?`].join(", ")} WHERE "id" = ?`, [...sets.values(), mission, row, at, id])
  w.counts.updated += 1
}

/** The `obsolete` input: an entity row of this entity, or an `attr_value` row of it. */
function applyObsolete(w: Writer, list: NonNullable<DataUpsertInput["obsolete"]>): void {
  const { db, entity, mission, row, at } = w.ctx
  const t = quoteIdentifier(w.plan.table)
  for (const o of list) {
    if (o.id.startsWith(`${entity}:`)) {
      const ent = db.get<{ status: string }>(`SELECT "status" FROM ${t} WHERE "id" = ?`, [o.id])
      if (!ent) throw entityUnknown(entity, `obsolete: ${o.id.slice(0, 130)} is not a row of ${w.plan.table}.`, { reason: "row", id: o.id.slice(0, 130) })
      if (ent.status === "obsolete") continue
      db.run(`UPDATE ${t} SET "status" = 'obsolete', "mission" = ?, "mission_row" = ?, "updated_at" = ? WHERE "id" = ?`, [mission, row, at, o.id])
      // C113 (G-5b, ISSUE 5a-2): `ent_` tables have no column for the reason; it is kept in meta_obsolete.
      db.run(`INSERT INTO "meta_obsolete" ("entity", "row_id", "reason", "mission", "mission_row", "created_at") VALUES (?, ?, ?, ?, ?, ?)`, [entity, o.id, o.reason.trim(), mission, row, at])
      w.counts.obsoleted += 1
      continue
    }
    const a = db.get<{ status: string }>(`SELECT "status" FROM "attr_value" WHERE "id" = ? AND "entity" = ?`, [o.id, entity])
    if (!a) throw entityUnknown(entity, `obsolete: ${o.id.slice(0, 130)} is neither a row of ${w.plan.table} nor a value of entity ${entity}.`, { reason: "row", id: o.id.slice(0, 130) })
    if (a.status === "obsolete") continue
    const note = `obsolete: ${o.reason.trim()}`
    db.run(`UPDATE "attr_value" SET "status" = 'obsolete', "note" = CASE WHEN "note" IS NULL THEN ? ELSE ? || char(10) || "note" END, "mission" = ?, "mission_row" = ?, "updated_at" = ? WHERE "id" = ?`, [
      note,
      note,
      mission,
      row,
      at,
      o.id,
    ])
    w.counts.obsoleted += 1
  }
}

function writeCounts(db: SqliteDb, upsertId: string, c: Counts): void {
  db.run(`UPDATE "meta_upsert" SET "inserted" = ?, "updated" = ?, "skipped" = ?, "conflicts_opened" = ? WHERE "id" = ?`, [c.inserted, c.updated, skippedTotal(c), c.conflictsOpened, upsertId])
}

// ---- the reply ----

function sentence(o: { table: string; upsertId: string; c: Counts; partial: boolean; cursor?: string }): string {
  const { c } = o
  const parts = [`${groupedId(c.inserted)} baris ${o.table} baru dan ${groupedId(c.updated)} berubah dari ${groupedId(c.sources.size)} sumber (upsert ${o.upsertId})`]
  if (c.skipped.noKey > 0) parts.push(`${groupedId(c.skipped.noKey)} dilewati karena kunci alami kosong`)
  if (c.skipped.idTooLong > 0) parts.push(`${groupedId(c.skipped.idTooLong)} dilewati karena id melebihi 120 karakter`)
  if (c.skipped.obsoleteRow > 0) parts.push(`${groupedId(c.skipped.obsoleteRow)} dilewati karena barisnya sudah usang`)
  if (c.candidates > 0) parts.push(`${groupedId(c.candidates)} nilai berbeda dari sumber lain disimpan sebagai kandidat`)
  // G-5b (U14): conflicts are said, never hidden; they do not block.
  if (c.conflictsOpened > 0) parts.push(`${groupedId(c.conflictsOpened)} konflik antar sumber dicatat, nilai yang diterima tetap`)
  if (c.conflictsResolved > 0) parts.push(`${groupedId(c.conflictsResolved)} konflik diselesaikan`)
  if (c.obsoleted > 0) parts.push(`${groupedId(c.obsoleted)} ditandai usang`)
  const tail = o.partial ? ` Belum selesai: panggil lagi dengan cursor ${o.cursor}.` : ""
  return `${parts.join("; ")}.${tail}`
}

/**
 * `studio_data_upsert` (G-5a; conflicts G-5b through `deps.hooks`; finding G-5c). Throws `DataToolError`
 * (DATA_ENTITY_UNKNOWN, DATA_MAPPING_MISSING, DATA_SOURCE_REF_INVALID, DATA_TYPE_INVALID, DATA_CONCEPT_UNKNOWN,
 * DATA_NAME_INVALID, DATA_NAME_ABBREVIATION, DATA_CONFLICT_UNKNOWN, DATA_DB_MISSING, DATA_BUSY, DATA_FILE_FOREIGN,
 * DATA_FILE_INVALID) or `StoreError` (MISSION_NOT_FOUND, PATH_OUTSIDE_ROOT); nothing is written on a refusal before
 * the first commit.
 */
export async function upsertData(input: DataUpsertInput, deps: UpsertDeps): Promise<UpsertDataOutput> {
  try {
    return await runUpsert(input, deps)
  } catch (e) {
    const code = (e as { code?: string }).code ?? "INTERNAL"
    const known = isDataToolError(e) || e instanceof StoreError
    // R-G11: codes, ids and counts; never values, source_ref text or reasons.
    deps.log?.(known ? "warn" : "error", "upsertData", known ? null : e, {
      mission: input.mission,
      row: input.row,
      entity: typeof input.entity === "string" ? input.entity.slice(0, 40) : null,
      code,
      reason: (e as { details?: { reason?: unknown } }).details?.reason ?? null,
    })
    throw e
  }
}

/**
 * G-5c: the reply plus `findingNotes` (F-7 lines: `finding <id> fixed` / `finding <id> of <mission> not updated`), until
 * `DataUpsertOutput` in types.ts carries the field (request line G-5c -> types.ts owner).
 */
type UpsertDataOutput = DataUpsertOutput & { findingNotes?: string[] }

async function runUpsert(input: DataUpsertInput, deps: UpsertDeps): Promise<UpsertDataOutput> {
  checkInput(input)
  const { mission, row, entity } = input
  const now = deps.now ?? (() => new Date())
  const clock = deps.clock ?? Date.now
  const hooks = deps.hooks ?? CONFLICT_HOOKS
  const batchRows = Math.max(1, deps.batchRows ?? UPSERT_BATCH_ROWS)
  const callMaxMs = deps.callMaxMs ?? UPSERT_CALL_MAX_MS
  const start = clock()

  const opened = deps.host.openMission(mission, deps.paths, { create: false })
  if ("missing" in opened) throw new DataToolError("DATA_DB_MISSING", "the project has no database yet; run studio_data_open with create: true first.", { mission })

  const plan = deps.host.readMission(mission, deps.paths, (db) => readPlan(db, input))
  const at = now().toISOString()
  let counts: Counts = { inserted: 0, updated: 0, skipped: { noKey: 0, idTooLong: 0, obsoleteRow: 0 }, candidates: 0, conflictsOpened: 0, conflictsResolved: 0, obsoleted: 0, seq: 0, sources: new Set() }
  let upsertId: string | undefined
  let done = 0
  let partial = false

  do {
    const batch = plan.items.slice(done, done + batchRows)
    const first = upsertId === undefined
    let result: { upsertId: string; counts: Counts }
    try {
      result = (
        await deps.host.writeMission(
          mission,
          deps.paths,
          (db) => {
            const c = cloneCounts(counts)
            const id = upsertId ?? nextUpsertId(db)
            // the entity may have been reverted since the read phase
            if (!db.get(`SELECT 1 AS "x" FROM sqlite_master WHERE type = 'table' AND name = ?`, [plan.table])) throw entityUnknown(entity, `entity ${entity} has no table any more.`, { reason: "unknown" })
            const w: Writer = { ctx: { db, upsertId: id, mission, row, at, entity, nextValueId: () => newValueId(w) }, plan, counts: c, hooks }
            if (first) {
              db.run(`INSERT INTO "meta_upsert" ("id", "entity", "inserted", "updated", "skipped", "conflicts_opened", "mission", "mission_row", "created_at") VALUES (?, ?, 0, 0, 0, 0, ?, ?, ?)`, [id, entity, mission, row, at])
              if (input.obsolete && input.obsolete.length > 0) applyObsolete(w, input.obsolete)
              if (input.resolve && input.resolve.length > 0) c.conflictsResolved += hooks.resolve(w.ctx, input.resolve)
            }
            for (const item of batch) applyItem(w, item)
            writeCounts(db, id, c)
            return { upsertId: id, counts: c }
          },
          { row },
        )
      ).value
    } catch (e) {
      // A later batch that meets another writer: the committed batches stand, the call stops with a cursor.
      if (!first && plan.importId !== undefined && isDataToolError(e) && e.code === "DATA_BUSY") {
        partial = true
        break
      }
      throw e
    }
    upsertId = result.upsertId
    counts = result.counts
    done += batch.length
    // only a dataset run can resume (records fit one batch: UPSERT_RECORDS_MAX < UPSERT_BATCH_ROWS)
    if (done < plan.items.length && plan.importId !== undefined && clock() - start >= callMaxMs) {
      partial = true
      break
    }
  } while (done < plan.items.length)

  const id = upsertId!
  // partial implies at least one committed batch, so `done > 0`
  const cursor = partial && plan.importId !== undefined ? upsertCursor(plan.importId, plan.items[done - 1]!.at) : undefined
  const sources = [...counts.sources].sort()
  // G-5c (F-4, F-5): the data is committed; the finding goes to the mission store in its own transaction and never
  // fails the call. `resolve` ran in the first (committed) transaction, so its conflict ids are closed now.
  const found = deps.findings
    ? await recordConflictFindings(
        { mission, row, upsertId: id, conflictsOpened: counts.conflictsOpened, resolved: counts.conflictsResolved > 0 ? (input.resolve ?? []).map((r) => r.conflict) : [] },
        { host: deps.host, paths: deps.paths, findings: deps.findings, log: deps.log },
      )
    : undefined
  const said = sentence({ table: plan.table, upsertId: id, c: counts, partial, cursor })
  deps.log?.("info", "upsertData", null, {
    mission,
    row,
    upsertId: id,
    table: plan.table,
    inserted: counts.inserted,
    updated: counts.updated,
    skipped: skippedTotal(counts),
    candidates: counts.candidates,
    conflictsOpened: counts.conflictsOpened,
    obsoleted: counts.obsoleted,
    partial,
    items: plan.items.length,
    written: done,
  })
  return {
    upsertId: id,
    inserted: counts.inserted,
    updated: counts.updated,
    skipped: { ...counts.skipped },
    conflictsOpened: counts.conflictsOpened,
    conflictsResolved: counts.conflictsResolved,
    obsoleted: counts.obsoleted,
    partial,
    ...(cursor !== undefined ? { cursor } : {}),
    evidence: upsertToken(id),
    dataLog: upsertLogLine({
      upsertId: id,
      table: plan.table,
      inserted: counts.inserted,
      updated: counts.updated,
      conflicts: counts.conflictsOpened,
      skipped: skippedTotal(counts),
      obsoleted: counts.obsoleted,
      partial,
      sources,
      mission,
      row,
    }),
    ...(found?.finding !== undefined ? { finding: found.finding } : {}),
    ...(found && found.findingNotes.length > 0 ? { findingNotes: found.findingNotes } : {}),
    sentence: found && found.sentences.length > 0 ? `${said} ${found.sentences.join("; ").replace(/^t/, "T")}.` : said,
  }
}
