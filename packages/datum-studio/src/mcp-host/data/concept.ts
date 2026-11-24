/**
 * Swarm 1.3.7 group G row G-2c: the `studio_data_concept` handler (spec G 3.3 lines 139-155; register rev 2 sections 1
 * row 3, 2.1 rows 5, 8, 11, 20, 21, 3.1 rows 7-11, 4 "concept id" / "concept types" / "unit aliases", 5 rows 22-30;
 * delta abbreviation 3 and 5; acceptance criteria 2 and 6; owner rules U12, U13; C95, C100, C102).
 *
 * One call, in one write turn of the data file (`BEGIN IMMEDIATE ... COMMIT`, then checkpoint; a refusal anywhere rolls
 * the whole call back, so nothing of a refused call is stored):
 *  1. `abbreviations` (G-2d `addProjectAbbreviations`): checked against the decisions of THIS mission and written to
 *     `meta_abbreviation`; the project list after it is used by every name and guard check of the same call.
 *  2. `register` (max 50): id `<entity>.<attribute>` through the name rule with the project list (`DATA_NAME_INVALID`,
 *     `DATA_NAME_ABBREVIATION`) and the type naming conventions; Indonesian description of 20-500 characters
 *     (`DATA_DESCRIPTION_MISSING`); unit through the alias table (`Rp` -> `IDR`, `%` -> `percent`); then the
 *     duplicate-meaning guard of G-2b over all active concepts (`DATA_CONCEPT_UNKNOWN` for a `distinctFrom` outside the
 *     entity, `DATA_CONCEPT_DUPLICATE`, `DATA_SYNONYM_TAKEN`, `DATA_CONCEPT_SIMILAR`). Accepted entries are inserted or
 *     updated in `meta_concept`; synonyms are added to `meta_synonym` (never removed: the table refuses DELETE); the
 *     `distinctFrom` reasons go to `meta_concept_distinction` and show in glossary.md (acceptance 2).
 *  3. `map` (max 200): the concept must be active (`DATA_CONCEPT_UNKNOWN`), the dataset and column imported
 *     (`DATA_COLUMN_UNKNOWN`), the sampled values must read as the type (`DATA_MAP_TYPE`) and the source unit must
 *     equal the concept unit unless a `factor` is given (`DATA_MAP_UNIT`) - see data-store/concept-values.ts. Accepted entries are
 *     written to `meta_mapping` (one mapping per raw column; mapping it again replaces the concept and transform).
 *  4. The glossary (G-7 `writeGlossary`) is rendered from the dictionary inside the same turn, before COMMIT, so the
 *     dictionary and glossary.md change together (acceptance 6). A hand-written glossary.md refuses the call
 *     (`DATA_GLOSSARY_HANDWRITTEN`) before the file is touched, and the transaction rolls back.
 *
 * The closed input schema (`DATA_CONCEPT_INPUT_SCHEMA`) is this row's; G-9a registers it with the tool. The core checks
 * it again (`assertConceptInput`, SCHEMA_INVALID), so a malformed decision id or an 11th abbreviation never reaches the
 * store even when the core is called directly. The row-running preamble (`DATA_ROW_NOT_RUNNING`) is the tool layer's
 * (G-1c); this core assumes it passed. R-G11: the log carries codes, ids and counts, never descriptions or values.
 */
import Ajv, { type ErrorObject } from "ajv"
import { StoreError } from "../../store/errors.ts"
import type { SqliteDb } from "../../store/driver-types.ts"
import { describeAjvError } from "../../store/mission/validate.ts"
import { addProjectAbbreviations, projectAbbreviationSet, readProjectAbbreviations, type AbbreviationDecisionSource } from "../../data-store/abbreviations.ts"
import { DataToolError, isDataToolError } from "../../data-store/codes.ts"
import { guardConcepts, type GuardConcept, type GuardInput } from "../../data-store/concept-guard.ts"
import {
  ABBREVIATION_PER_CALL_MAX,
  CONCEPT_DESCRIPTION_MAX,
  CONCEPT_DESCRIPTION_MIN,
  CONCEPT_MAP_MAX,
  CONCEPT_REGISTER_MAX,
  CONCEPT_SYNONYMS_MAX,
} from "../../data-store/constants.ts"
import type { DataLogger, DataStoreHost } from "../../data-store/data-host.ts"
import type { MissionPathDeps } from "../../data-store/data-path.ts"
import { writeGlossary } from "../../data-store/glossary.ts"
import { checkName, checkNameForType, NAME_PATTERN, normaliseUnit, parseConceptId } from "../../data-store/names.ts"
import type { DataConceptInput, DataConceptMapInput, DataConceptOutput, DataConceptRegisterInput, DataConceptTransform } from "../../data-store/types.ts"
import { MISSION_ID_PATTERN, ROW_ID_PATTERN } from "../mission/schemas.ts"
import type { DataToolHandler } from "./handlers.ts"
import { checkMapValues } from "../../data-store/concept-values.ts"

// ---- closed input schema ----

/** Decision ids of the mission store (`DS/src/mcp-host/mission/schemas.ts:16`, not exported there): `U<n>` or `C<n>`. */
const CONCEPT_DECISION_ID_PATTERN = "^[UC][1-9][0-9]{0,3}$"

/** Register 4 "concept types" (spec line 142). Enum values: 1-60 characters without `|` or control characters. */
export const CONCEPT_TYPE_PATTERN =
  "^(text|integer|number|money|date|datetime|boolean|url|ref:[a-z][a-z0-9]*(_[a-z0-9]+)*|enum:[^|\\p{Cc}]{1,60}(\\|[^|\\p{Cc}]{1,60}){0,49})$"

const str = (maxLength: number, extra: Record<string, unknown> = {}) => ({ type: "string", minLength: 1, maxLength, ...extra })
/** `<entity>.<attribute>`: two names of at most 30 characters; the name rule itself is checked in code (fix texts). */
const conceptId = str(61)

export const DATA_CONCEPT_INPUT_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["mission", "row"],
  // mission, row and at least one of abbreviations, register, map (additionalProperties is false).
  minProperties: 3,
  properties: {
    mission: { type: "string", pattern: MISSION_ID_PATTERN },
    row: { type: "string", pattern: ROW_ID_PATTERN },
    abbreviations: {
      type: "array",
      minItems: 1,
      maxItems: ABBREVIATION_PER_CALL_MAX,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["abbreviation", "expansion", "description", "decision"],
        properties: {
          abbreviation: str(10),
          expansion: str(60),
          description: str(2000),
          decision: { type: "string", pattern: CONCEPT_DECISION_ID_PATTERN },
        },
      },
    },
    register: {
      type: "array",
      minItems: 1,
      maxItems: CONCEPT_REGISTER_MAX,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["id", "term", "type", "description"],
        properties: {
          id: conceptId,
          term: str(120),
          type: { type: "string", maxLength: 3100, pattern: CONCEPT_TYPE_PATTERN },
          unit: str(20),
          description: str(2000),
          synonyms: { type: "array", maxItems: CONCEPT_SYNONYMS_MAX, items: str(200) },
          distinctFrom: {
            type: "array",
            items: {
              type: "object",
              additionalProperties: false,
              required: ["concept", "reason"],
              properties: { concept: conceptId, reason: str(500) },
            },
          },
        },
        // Spec line 142: `unit` is required for `number` and `money`.
        if: { required: ["type"], properties: { type: { enum: ["number", "money"] } } },
        then: { required: ["unit"], properties: { unit: { type: "string" } } },
      },
    },
    map: {
      type: "array",
      minItems: 1,
      maxItems: CONCEPT_MAP_MAX,
      items: {
        type: "object",
        additionalProperties: false,
        required: ["dataset", "column", "concept"],
        properties: {
          dataset: { type: "string", maxLength: 30, pattern: NAME_PATTERN.source },
          column: str(40),
          concept: conceptId,
          transform: {
            type: "object",
            additionalProperties: false,
            minProperties: 1,
            properties: {
              factor: { type: "number", exclusiveMinimum: 0 },
              dateFormat: str(40),
              enumMap: { type: "object", maxProperties: 200, propertyNames: { maxLength: 200 }, additionalProperties: str(60) },
            },
          },
        },
      },
    },
  },
} as const

const ajv = new Ajv({ allErrors: true, strict: true })
const validate = ajv.compile(DATA_CONCEPT_INPUT_SCHEMA)

function issues(errors: ErrorObject[] | null | undefined) {
  return (errors ?? []).slice(0, 50).map((e) => ({ pointer: e.instancePath || "/", keyword: e.keyword, message: describeAjvError(e) }))
}

/**
 * The closed schema check of the tool: `SCHEMA_INVALID` as a `StoreError` (a store code; the mission envelope's
 * `errorResult` turns it into the same refusal as the mission tools' own). Not `MissionToolError`: its module pulls in
 * the vendored tool kit by an extensionless path, which the Node test runner cannot load.
 * @internal test seam
 */
export function assertConceptInput(input: unknown): asserts input is DataConceptInput {
  if (!validate(input)) {
    throw new StoreError("SCHEMA_INVALID", "arguments do not match the tool input schema", { def: "studio_data_concept input", issues: issues(validate.errors) })
  }
}

// ---- dependencies ----

/** @internal test seam */
export interface ConceptDeps {
  host: DataStoreHost
  /** Mission -> stored project folder, and the session root (`fileRoot`). */
  paths: MissionPathDeps
  /** The mission store's public read (`MissionStore.get`); decisions for `abbreviations` (G-2d, R-G14). */
  decisions: AbbreviationDecisionSource
  /** Clock for `created_at` / `updated_at` (ISO 8601 UTC). */
  now?: () => Date
  /** Persistent log (the host wires it); refusals at `warn`, calls at `info`, ids and counts only. */
  log?: DataLogger
}

// ---- register ----

interface StoredConcept {
  id: string
  entity: string
  attribute: string
  term: string
  type: string
  unit: string | null
  description: string
  status: string
  promoted: number
}

interface PreparedConcept {
  input: DataConceptRegisterInput
  entity: string
  attribute: string
  term: string
  unit: string | null
  description: string
  synonyms: string[]
}

function shown(value: unknown): string {
  const text = typeof value === "string" ? value : String(value)
  const cut = text.length > 60 ? `${text.slice(0, 60)}...` : text
  return JSON.stringify(cut).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?")
}

function oneLine(s: string): string {
  return s.replace(/\s+/g, " ").trim()
}

function describedOrRefuse(id: string, value: string): string {
  const d = oneLine(value)
  if (d.length < CONCEPT_DESCRIPTION_MIN || d.length > CONCEPT_DESCRIPTION_MAX) {
    throw new DataToolError(
      "DATA_DESCRIPTION_MISSING",
      `Concept ${id} needs a description in Indonesian of ${CONCEPT_DESCRIPTION_MIN}-${CONCEPT_DESCRIPTION_MAX} characters saying what it means (it becomes the meaning in the glossary); it has ${d.length}.`,
      { concept: id, length: d.length, min: CONCEPT_DESCRIPTION_MIN, max: CONCEPT_DESCRIPTION_MAX },
    )
  }
  return d
}

function prepareRegister(e: DataConceptRegisterInput, project: ReadonlySet<string>): PreparedConcept {
  const { entity, attribute } = parseConceptId(e.id, project)
  checkNameForType(attribute, e.type)
  if (e.type.startsWith("ref:")) checkName(e.type.slice(4), project)
  const description = describedOrRefuse(e.id, e.description)
  const unit = e.unit === undefined ? null : normaliseUnit(e.unit)
  const synonyms: string[] = []
  for (const s of e.synonyms ?? []) {
    const t = oneLine(s)
    if (t.length > 0 && !synonyms.includes(t)) synonyms.push(t)
  }
  return { input: e, entity, attribute, term: oneLine(e.term), unit: unit === "" ? null : unit, description, synonyms }
}

function readConcepts(db: SqliteDb): Map<string, StoredConcept> {
  const rows = db.all<StoredConcept>(`SELECT "id", "entity", "attribute", "term", "type", "unit", "description", "status", "promoted" FROM "meta_concept"`)
  return new Map(rows.map((r) => [r.id, r]))
}

function readSynonyms(db: SqliteDb): Map<string, string[]> {
  const out = new Map<string, string[]>()
  for (const r of db.all<{ concept_id: string; synonym: string }>(`SELECT "concept_id", "synonym" FROM "meta_synonym" ORDER BY "concept_id", "synonym"`)) {
    const list = out.get(r.concept_id)
    if (list) list.push(r.synonym)
    else out.set(r.concept_id, [r.synonym])
  }
  return out
}

/** A concept already holds data or a mapping: its type and unit are fixed (values were read with them). */
function conceptInUse(db: SqliteDb, c: StoredConcept): string | null {
  if (Number(c.promoted) === 1) return "promoted"
  if (db.get(`SELECT 1 AS "x" FROM "meta_mapping" WHERE "concept_id" = ? AND "status" = 'active' LIMIT 1`, [c.id])) return "mapped"
  if (db.get(`SELECT 1 AS "x" FROM "attr_value" WHERE "concept_id" = ? LIMIT 1`, [c.id])) return "values"
  return null
}

interface RegisterResult {
  added: string[]
  updated: string[]
  distinctions: number
}

function registerConcepts(db: SqliteDb, entries: readonly DataConceptRegisterInput[], project: ReadonlyMap<string, string>, at: string, who: { mission: string; row: string }): RegisterResult {
  const projectSet = projectAbbreviationSet(project)
  const prepared = entries.map((e) => prepareRegister(e, projectSet))
  const stored = readConcepts(db)
  const synonyms = readSynonyms(db)

  // Type and unit of a concept that already holds values or mappings stay as they are.
  for (const p of prepared) {
    const old = stored.get(p.input.id)
    if (!old || old.status !== "active") continue
    const typeChanged = old.type !== p.input.type
    const unitChanged = (old.unit ?? null) !== p.unit
    if (!typeChanged && !unitChanged) continue
    const use = conceptInUse(db, old)
    if (use === null) continue
    const code = typeChanged ? "DATA_MAP_TYPE" : "DATA_MAP_UNIT"
    throw new DataToolError(
      code,
      `Concept ${p.input.id} is already ${use === "promoted" ? "a promoted column" : use === "mapped" ? "mapped to source columns" : "holding values"} with ${typeChanged ? `type ${old.type}` : `unit ${old.unit ?? "(none)"}`}; its ${typeChanged ? "type" : "unit"} cannot change to ${typeChanged ? p.input.type : (p.unit ?? "(none)")}. Register a new concept for the other ${typeChanged ? "type" : "unit"}, with distinctFrom naming ${p.input.id} and what differs.`,
      { concept: p.input.id, reason: "in-use", use, ...(typeChanged ? { type: old.type, requested: p.input.type } : { unit: old.unit, requested: p.unit }) },
    )
  }

  // The guard of G-2b against every active concept; an update keeps its stored synonyms (they cannot be removed).
  const existing: GuardConcept[] = [...stored.values()]
    .filter((c) => c.status === "active")
    .map((c) => ({ id: c.id, term: c.term, type: c.type, unit: c.unit, description: c.description, synonyms: synonyms.get(c.id) ?? [] }))
  const guardInputs: GuardInput[] = prepared.map((p) => {
    const kept = stored.get(p.input.id)?.status === "active" ? (synonyms.get(p.input.id) ?? []) : []
    const all = [...kept, ...p.synonyms.filter((s) => !kept.includes(s))]
    return { id: p.input.id, term: p.term, type: p.input.type, unit: p.unit, description: p.description, synonyms: all, distinctFrom: p.input.distinctFrom ?? [] }
  })
  const accepted = guardConcepts(guardInputs, existing, project)

  const added: string[] = []
  const updated: string[] = []
  let distinctionCount = 0
  prepared.forEach((p, i) => {
    const old = stored.get(p.input.id)
    let changed = false
    if (!old) {
      db.run(
        `INSERT INTO "meta_concept" ("id", "entity", "attribute", "term", "type", "unit", "description", "promoted", "status", "mission", "mission_row", "created_at", "updated_at") VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'active', ?, ?, ?, ?)`,
        [p.input.id, p.entity, p.attribute, p.term, p.input.type, p.unit, p.description, who.mission, who.row, at, at],
      )
      stored.set(p.input.id, { id: p.input.id, entity: p.entity, attribute: p.attribute, term: p.term, type: p.input.type, unit: p.unit, description: p.description, status: "active", promoted: 0 })
      if (!added.includes(p.input.id)) added.push(p.input.id)
    } else if (old.term !== p.term || old.type !== p.input.type || (old.unit ?? null) !== p.unit || old.description !== p.description || old.status !== "active") {
      db.run(`UPDATE "meta_concept" SET "term" = ?, "type" = ?, "unit" = ?, "description" = ?, "status" = 'active', "updated_at" = ? WHERE "id" = ?`, [
        p.term,
        p.input.type,
        p.unit,
        p.description,
        at,
        p.input.id,
      ])
      stored.set(p.input.id, { ...old, term: p.term, type: p.input.type, unit: p.unit, description: p.description, status: "active" })
      changed = true
    }
    for (const s of p.synonyms) {
      const r = db.run(`INSERT INTO "meta_synonym" ("concept_id", "synonym", "mission", "mission_row", "created_at") VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`, [p.input.id, s, who.mission, who.row, at])
      if (r.changes > 0 && old) changed = true
    }
    for (const d of accepted[i]!.distinctions) {
      const reason = oneLine(d.reason)
      const before = db.get<{ reason: string }>(`SELECT "reason" FROM "meta_concept_distinction" WHERE "concept_id" = ? AND "distinct_from" = ?`, [p.input.id, d.concept])
      if (before?.reason === reason) continue
      db.run(
        `INSERT INTO "meta_concept_distinction" ("concept_id", "distinct_from", "reason", "mission", "mission_row", "created_at") VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT ("concept_id", "distinct_from") DO UPDATE SET "reason" = excluded."reason"`,
        [p.input.id, d.concept, reason, who.mission, who.row, at],
      )
      distinctionCount++
      if (old) changed = true
    }
    if (changed && !added.includes(p.input.id) && !updated.includes(p.input.id)) updated.push(p.input.id)
  })
  return { added, updated, distinctions: distinctionCount }
}

// ---- map ----

function canonicalTransform(t: DataConceptTransform | undefined): string | null {
  if (!t) return null
  const out: Record<string, unknown> = {}
  if (t.factor !== undefined) out.factor = t.factor
  if (t.dateFormat !== undefined) out.dateFormat = t.dateFormat
  if (t.enumMap !== undefined) out.enumMap = Object.fromEntries(Object.keys(t.enumMap).sort().map((k) => [k, t.enumMap![k]]))
  return Object.keys(out).length > 0 ? JSON.stringify(out) : null
}

interface ColumnRow {
  column_name: string
  source_label: string
  table_name: string
}

function columnOrRefuse(db: SqliteDb, m: DataConceptMapInput): ColumnRow {
  const ds = db.get<{ table_name: string; status: string }>(`SELECT "table_name", "status" FROM "meta_dataset" WHERE "name" = ?`, [m.dataset])
  if (!ds || ds.status !== "active") {
    throw new DataToolError(
      "DATA_COLUMN_UNKNOWN",
      `Map ${shown(m.dataset)}.${shown(m.column)}: dataset ${shown(m.dataset)} has not been imported into the project database. Import it first (studio_data_import), then map its columns.`,
      { dataset: m.dataset, column: m.column, reason: "dataset" },
    )
  }
  const col = db.get<ColumnRow>(
    `SELECT c."column_name" AS "column_name", c."source_label" AS "source_label", d."table_name" AS "table_name" FROM "meta_column" c JOIN "meta_dataset" d ON d."name" = c."dataset" WHERE c."dataset" = ? AND c."column_name" = ?`,
    [m.dataset, m.column],
  )
  if (col) return col
  const columns = db.all<{ column_name: string; source_label: string }>(`SELECT "column_name", "source_label" FROM "meta_column" WHERE "dataset" = ? ORDER BY "position"`, [m.dataset])
  const byLabel = columns.find((c) => c.source_label.trim().toLowerCase() === m.column.trim().toLowerCase())
  throw new DataToolError(
    "DATA_COLUMN_UNKNOWN",
    `Map ${m.dataset}.${shown(m.column)}: the dataset has no column ${shown(m.column)}.${byLabel ? ` That is the source label of column ${byLabel.column_name}; map the column by its name.` : ""} Columns: ${columns
      .slice(0, 20)
      .map((c) => c.column_name)
      .join(", ")}${columns.length > 20 ? ", ..." : ""}.`,
    { dataset: m.dataset, column: m.column, reason: "column", columns: columns.slice(0, 20).map((c) => c.column_name), ...(byLabel ? { suggestion: byLabel.column_name } : {}) },
  )
}

function mapColumns(db: SqliteDb, entries: readonly DataConceptMapInput[], at: string, who: { mission: string; row: string }): number {
  const concepts = readConcepts(db)
  let mapped = 0
  for (const m of entries) {
    const c = concepts.get(m.concept)
    if (!c || c.status !== "active") {
      const entity = m.concept.includes(".") ? m.concept.slice(0, m.concept.indexOf(".")) : m.concept
      const ofEntity = [...concepts.values()].filter((x) => x.entity === entity && x.status === "active").map((x) => x.id)
      throw new DataToolError(
        "DATA_CONCEPT_UNKNOWN",
        `Map ${m.dataset}.${shown(m.column)}: concept ${shown(m.concept)} is not registered. Register it first (register in this call or an earlier one), then map to it.${ofEntity.length > 0 ? ` Concepts of ${entity}: ${ofEntity.slice(0, 20).join(", ")}.` : ""}`,
        { concept: m.concept, dataset: m.dataset, column: m.column, known: ofEntity.slice(0, 20) },
      )
    }
    const col = columnOrRefuse(db, m)
    checkMapValues(db, {
      dataset: m.dataset,
      column: col.column_name,
      table: col.table_name,
      sourceLabel: col.source_label,
      concept: c.id,
      type: c.type,
      unit: c.unit,
      ...(m.transform ? { transform: m.transform } : {}),
    })
    const transform = canonicalTransform(m.transform)
    db.run(
      `INSERT INTO "meta_mapping" ("dataset", "column_name", "concept_id", "transform", "status", "mission", "mission_row", "created_at", "updated_at") VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)
       ON CONFLICT ("dataset", "column_name") DO UPDATE SET "concept_id" = excluded."concept_id", "transform" = excluded."transform", "status" = 'active', "mission" = excluded."mission", "mission_row" = excluded."mission_row", "updated_at" = excluded."updated_at"
       WHERE "concept_id" IS NOT excluded."concept_id" OR "transform" IS NOT excluded."transform" OR "status" <> 'active'`,
      [m.dataset, col.column_name, c.id, transform, who.mission, who.row, at, at],
    )
    mapped++
  }
  return mapped
}

// ---- the call ----

function sentence(o: { abbr: number; added: number; updated: number; mapped: number; terms: number; path: string }): string {
  const parts: string[] = []
  if (o.abbr > 0) parts.push(`${o.abbr} singkatan proyek baru`)
  if (o.added > 0) parts.push(`${o.added} konsep baru`)
  if (o.updated > 0) parts.push(`${o.updated} konsep diperbarui`)
  if (o.mapped > 0) parts.push(`${o.mapped} kolom sumber dipetakan`)
  const head = parts.length > 0 ? parts.join(", ") : "Kamus tidak berubah"
  return `${head.charAt(0).toUpperCase()}${head.slice(1)}; glosarium ${o.path} (${o.terms} istilah).`
}

/**
 * `studio_data_concept` (spec 3.3). Refusals arrive as `DataToolError` (codes above, plus `DATA_DB_MISSING`,
 * `DATA_BUSY`, `DATA_FILE_*`, `DATA_GLOSSARY_HANDWRITTEN`, `DATA_ABBREVIATION_*`) or `StoreError`
 * (`SCHEMA_INVALID`, `PATH_OUTSIDE_ROOT`, `MISSION_NOT_FOUND`, `PROJECT_UNWRITABLE`).
 */
export async function conceptData(input: DataConceptInput, deps: ConceptDeps): Promise<DataConceptOutput> {
  try {
    return await runConcept(input, deps)
  } catch (e) {
    const code = (e as { code?: string }).code ?? "INTERNAL"
    const known = isDataToolError(e) || e instanceof StoreError
    deps.log?.(known ? "warn" : "error", "conceptData", known ? null : e, {
      mission: (input as { mission?: unknown })?.mission ?? null,
      row: (input as { row?: unknown })?.row ?? null,
      code,
      concept: (e as { details?: { concept?: unknown } }).details?.concept ?? null,
      reason: (e as { details?: { reason?: unknown } }).details?.reason ?? null,
    })
    throw e
  }
}

async function runConcept(input: DataConceptInput, deps: ConceptDeps): Promise<DataConceptOutput> {
  assertConceptInput(input)
  const { mission, row } = input
  const now = deps.now ?? (() => new Date())

  const opened = deps.host.openMission(mission, deps.paths, { create: false })
  if ("missing" in opened) {
    throw new DataToolError("DATA_DB_MISSING", "the project has no database yet; run studio_data_open with create: true first.", { mission })
  }
  const dataPath = deps.host.pathFor(mission, deps.paths)

  const { value } = await deps.host.writeMission(
    mission,
    deps.paths,
    (db) => {
      const at = now().toISOString()
      const who = { mission, row }
      let abbr = { added: [] as string[], unchanged: [] as string[] }
      let project: ReadonlyMap<string, string>
      if (input.abbreviations && input.abbreviations.length > 0) {
        const r = addProjectAbbreviations(db, input.abbreviations, { mission, row, now: () => now().getTime(), decisions: deps.decisions })
        abbr = { added: r.added, unchanged: r.unchanged }
        project = r.abbreviations
      } else project = readProjectAbbreviations(db)
      const reg = input.register && input.register.length > 0 ? registerConcepts(db, input.register, project, at, who) : { added: [], updated: [], distinctions: 0 }
      const mapped = input.map && input.map.length > 0 ? mapColumns(db, input.map, at, who) : 0
      // Acceptance 6: the glossary follows the dictionary in the same turn; a refusal here rolls the call back.
      const glossary = writeGlossary(dataPath, db)
      return { abbr, reg, mapped, glossary }
    },
    { row },
  )

  const { abbr, reg, mapped, glossary } = value
  deps.log?.("info", "conceptData", null, {
    mission,
    row,
    abbreviationsAdded: abbr.added.length,
    registered: reg.added.length,
    updated: reg.updated.length,
    distinctions: reg.distinctions,
    mapped,
    glossaryTerms: glossary.terms,
    glossaryWritten: glossary.written,
  })
  return {
    abbreviations: abbr,
    registered: { added: reg.added, updated: reg.updated },
    mapped,
    glossary: { path: glossary.path, terms: glossary.terms },
    sentence: sentence({ abbr: abbr.added.length, added: reg.added.length, updated: reg.updated.length, mapped, terms: glossary.terms, path: glossary.path }),
  }
}

/** The handler G-9a binds in place of the G-C1 stub (`handlers.ts` `dataConcept`), after the G-1c preamble. */
/** @internal test seam */
export function createDataConceptHandler(deps: ConceptDeps): DataToolHandler<"studio_data_concept"> {
  return (input) => conceptData(input, deps)
}
