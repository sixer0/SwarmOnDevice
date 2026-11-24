/**
 * Swarm 1.3.7 group G row G-5a: the value side of `studio_data_upsert` (spec G 3.6 lines 181-187, 4.1, 4.3; register
 * rev 2 sections 2.1 rows 12, 19, 38, 41, 4 "entity row id", "source_ref", "upsert", 5 #36 #37 #41 #42; delta
 * collection rule 3.2, 4.3).
 *
 * - `source_ref` = `<register id>[#<locator>]`, locators `p=<page>`, `sheet=<name>;row=<n>`, `line=<n>`,
 *   `url=<https url>`, `q=<Q-id>`, and `json=<JSON pointer>` (C113, G-5b); at most `SOURCE_REF_MAX` (300) characters, no control characters
 *   (`DATA_SOURCE_REF_INVALID`). The register id has the source id pattern of G-3a.
 * - Entity row id = `<entity>:<slug of the natural-key values joined by '-'>`; slug `[a-z0-9-]` (accents folded, every
 *   other character a separator, runs collapsed); at most `ENTITY_ROW_ID_MAX` (120). A key value whose slug is empty
 *   counts as missing (`skipped.noKey`).
 * - Values are read as the concept type through G-2c's `readConceptValue`, so the upsert stores what the map check
 *   accepted, and in the `attr_value` field G-4b's promote reads (`attrValueField`: numbers in `value_num`, the rest in
 *   `value_text`, booleans `1` / `0`, dates ISO).
 * - Evidence token `data:upsert:U-NNNNNN` and the `data-log:` line (ids and counts only, R-G11).
 *
 * Pure functions: no database, no file system.
 */
import { readConceptValue, unitKey, type ConceptValue } from "./concept-values.ts"
import type { SqlValue } from "../store/driver-types.ts"
import { DataToolError } from "./codes.ts"
import { ENTITY_ROW_ID_MAX, SOURCE_REF_MAX } from "./constants.ts"
import type { DataConceptTransform } from "./types.ts"

/** Register 4 "upsert" id. */
export const UPSERT_ID_PATTERN = /^U-[0-9]{6}$/
/** F4 output token prefix of an upsert (register 4; collection delta 3.2). */
export const UPSERT_TOKEN_PREFIX = "data:upsert:"
/** Register 4 "source id" (same as G-3a's `SOURCE_ID_PATTERN`). */
const REGISTER_ID = /^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/
/** Resume cursor of a `partial: true` reply (owner G-5a names it): `<import id>:<last source row written>`. */
export const UPSERT_CURSOR_PATTERN = /^(I-[0-9]{6}):([0-9]{1,9})$/

export function upsertToken(upsertId: string): string {
  return `${UPSERT_TOKEN_PREFIX}${upsertId}`
}

export function upsertCursor(importId: string, sourceRow: number): string {
  return `${importId}:${sourceRow}`
}

export function parseUpsertCursor(cursor: string): { importId: string; after: number } | null {
  const m = UPSERT_CURSOR_PATTERN.exec(cursor)
  return m ? { importId: m[1]!, after: Number(m[2]) } : null
}

// ---- source_ref (spec 4.3) ----

// `json=<RFC 6901 pointer of the element>` (C113, G-5b; register revision 3): a JSON dataset row, e.g. `json=/data/items/3`.
const LOCATORS: readonly RegExp[] = [/^p=[1-9][0-9]{0,5}$/, /^sheet=[^;#]{1,31};row=[1-9][0-9]{0,6}$/, /^line=[1-9][0-9]{0,8}$/, /^q=Q-[0-9]{4}$/, /^json=(\/[^/]*)+$/]
const CONTROL = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u

function refInvalid(reason: string, message: string, details: Record<string, unknown> = {}): DataToolError {
  return new DataToolError("DATA_SOURCE_REF_INVALID", message, { reason, ...details })
}

const REF_FORM = "source_ref is <register id>[#<locator>], locator p=<page>, sheet=<name>;row=<n>, line=<n>, url=<https url>, q=<Q-id> or json=<JSON pointer>, at most 300 characters (e.g. SRC-013#p=12)"

/**
 * Checks one `source_ref` and returns its register id (the part before `#`). Throws `DATA_SOURCE_REF_INVALID` with
 * `details.reason` `type | length | control | register-id | locator`. The text itself is never echoed (R-G6).
 */
export function checkSourceRef(ref: unknown, where: Record<string, unknown> = {}): string {
  if (typeof ref !== "string" || ref.length === 0) throw refInvalid("type", `${REF_FORM}; it is missing.`, where)
  if (ref.length > SOURCE_REF_MAX) throw refInvalid("length", `${REF_FORM}; this one has ${ref.length} characters.`, { ...where, length: ref.length })
  if (CONTROL.test(ref)) throw refInvalid("control", `${REF_FORM}; this one holds a control character.`, where)
  const hash = ref.indexOf("#")
  const source = hash < 0 ? ref : ref.slice(0, hash)
  if (!REGISTER_ID.test(source)) throw refInvalid("register-id", `${REF_FORM}; the part before # is not a register id.`, where)
  if (hash >= 0) {
    const locator = ref.slice(hash + 1)
    if (!locatorOk(locator)) throw refInvalid("locator", `${REF_FORM}; the locator after # is not one of these forms.`, where)
  }
  return source
}

function locatorOk(locator: string): boolean {
  if (LOCATORS.some((re) => re.test(locator))) return true
  if (!locator.startsWith("url=")) return false
  const url = locator.slice(4)
  if (!/^https:\/\/\S+$/.test(url)) return false
  try {
    return new URL(url).protocol === "https:"
  } catch {
    return false
  }
}

/**
 * The `source_ref` of one dataset row (C113, ISSUE 5a-4): CSV and Markdown `line=<source row>`; XLSX
 * `sheet=<sheet>;row=<source row>` (the sheet row as Excel shows it); JSON `json=<pointer>/<element index>` (the source
 * row is the 1-based array position). The bare register id when the import recorded no place (an import before C113)
 * or when the locator would not pass `checkSourceRef` (a sheet name holding `;` or `#`, a ref over 300 characters).
 */
export function datasetSourceRef(source: string, format: string, sourceRow: number, place: { sheet: string | null; jsonPointer: string | null }): string {
  const locator =
    format === "csv" || format === "md"
      ? `line=${sourceRow}`
      : format === "xlsx" && place.sheet !== null
        ? `sheet=${place.sheet};row=${sourceRow}`
        : format === "json" && place.jsonPointer !== null
          ? `json=${place.jsonPointer}/${sourceRow - 1}`
          : undefined
  if (locator === undefined) return source
  const ref = `${source}#${locator}`
  try {
    checkSourceRef(ref)
    return ref
  } catch {
    return source
  }
}

/** The register id of a stored `source_ref` (no check; stored values passed `checkSourceRef` or the import). */
export function sourceOfRef(ref: string): string {
  const hash = ref.indexOf("#")
  return hash < 0 ? ref : ref.slice(0, hash)
}

// ---- entity row id (spec 3.6 line 184, 4.1) ----

/** Slug `[a-z0-9-]` of one key value: accents folded, lower case, any other run a single `-`, no `-` at the ends. */
export function keySlug(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
}

/**
 * `<entity>:<slug>` of the natural-key values (in natural-key order). `noKey` when a value's slug is empty;
 * `tooLong` when the id would pass `ENTITY_ROW_ID_MAX`.
 */
export function entityRowId(entity: string, keyTexts: readonly string[]): { id: string } | { skip: "noKey" | "idTooLong" } {
  const parts = keyTexts.map(keySlug)
  if (parts.length === 0 || parts.some((p) => p.length === 0)) return { skip: "noKey" }
  const id = `${entity}:${parts.join("-")}`
  return id.length > ENTITY_ROW_ID_MAX ? { skip: "idTooLong" } : { id }
}

// ---- typed values ----

/** A value read as its concept type: `num` for integer, number, money; `text` for the rest. */
export interface TypedValue {
  num?: number
  text?: string
}

const NUMERIC: ReadonlySet<string> = new Set(["integer", "number", "money"])

export function isNumericType(type: string): boolean {
  return NUMERIC.has(type)
}

/** True when the value is absent: `undefined`, `null` or blank text. Absent values write nothing (nothing is erased). */
export function isAbsent(raw: unknown): boolean {
  return raw === undefined || raw === null || (typeof raw === "string" && raw.trim().length === 0)
}

/**
 * One record or source value as the concept type. JSON numbers and booleans are taken as they are; text goes through
 * `readConceptValue` with the map's transform. A unit written in the value must be the concept's unit (after the alias
 * table), unless a `factor` converted it.
 */
export function readValue(raw: unknown, type: string, unit: string | null, transform?: DataConceptTransform): ConceptValue {
  if (typeof raw === "number") {
    if (!Number.isFinite(raw)) return { ok: false, why: "not a finite number" }
    if (NUMERIC.has(type)) {
      const v = transform?.factor !== undefined ? raw * transform.factor : raw
      if (type === "integer" && !Number.isInteger(v)) return { ok: false, why: "not a whole number" }
      return { ok: true, num: v }
    }
    if (type === "boolean" && (raw === 0 || raw === 1)) return { ok: true, text: String(raw) }
    if (type !== "text" && !type.startsWith("enum:")) return { ok: false, why: `a number where ${type} is expected` }
    return readConceptValue(String(raw), type, transform, unit)
  }
  if (typeof raw === "boolean") return type === "boolean" ? { ok: true, text: raw ? "1" : "0" } : { ok: false, why: `true/false where ${type} is expected` }
  if (typeof raw !== "string") return { ok: false, why: "not a text, number or boolean" }
  const v = readConceptValue(raw, type, transform, unit)
  if (v.ok && v.unit !== undefined && transform?.factor === undefined) {
    if (unit === null) return { ok: false, why: "carries a unit; the concept has none" }
    if (unitKey(v.unit) !== unitKey(unit)) return { ok: false, why: `unit differs from the concept unit ${unit}` }
  }
  return v
}

/** The typed value without the written unit (the stored unit is the concept's). */
export function typedOf(v: ConceptValue & { ok: true }): TypedValue {
  return v.num !== undefined ? { num: v.num } : { text: v.text ?? "" }
}

/** The text a key value contributes to the entity row id. */
export function keyText(v: TypedValue): string {
  return v.text ?? String(v.num)
}

export function sameValue(a: TypedValue, b: TypedValue): boolean {
  if (a.num !== undefined || b.num !== undefined) return a.num !== undefined && b.num !== undefined && a.num === b.num
  return a.text === b.text
}

/** A typed value as a column value of an `ent_` table (`conceptColumnSql` types: booleans INTEGER 0/1). */
export function toColumn(type: string, v: TypedValue): SqlValue {
  if (NUMERIC.has(type)) return v.num ?? null
  if (type === "boolean") return v.text === "1" ? 1 : 0
  return v.text ?? null
}

/** A column value of an `ent_` table as a typed value; `undefined` for NULL. */
export function fromColumn(type: string, raw: unknown): TypedValue | undefined {
  if (raw === null || raw === undefined) return undefined
  if (NUMERIC.has(type)) return { num: Number(raw) }
  if (type === "boolean") return { text: Number(raw) === 1 ? "1" : "0" }
  return { text: String(raw) }
}

/** An `attr_value` row as a typed value (`value_num` for numeric types, `value_text` otherwise). */
export function fromAttr(type: string, row: { value_text: unknown; value_num: unknown }): TypedValue {
  return NUMERIC.has(type) ? { num: row.value_num === null ? Number.NaN : Number(row.value_num) } : { text: row.value_text === null ? "" : String(row.value_text) }
}

// ---- reply lines ----

/** `1420` -> `1 420` (collection delta 4.3 example). */
export function grouped(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, " ")
}

/** `1420` -> `1.420` (Indonesian sentence). */
export function groupedId(n: number): string {
  return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ".")
}

export interface UpsertLogFacts {
  upsertId: string
  table: string
  inserted: number
  updated: number
  conflicts: number
  skipped: number
  obsoleted: number
  partial: boolean
  sources: readonly string[]
  mission: string
  row: string
}

/**
 * `data-log: upsert data:upsert:U-000034 ent_vendor | 142 new, 8 changed, 3 conflicts | sources SRC-013, SRC-021 |
 * <mission>/<row>` (collection delta 4.3). Skipped, obsolete and partial are added only when they occur.
 */
export function upsertLogLine(f: UpsertLogFacts): string {
  const extra = [f.skipped > 0 ? `${grouped(f.skipped)} skipped` : "", f.obsoleted > 0 ? `${grouped(f.obsoleted)} obsolete` : "", f.partial ? "partial" : ""].filter((s) => s.length > 0)
  const counts = [`${grouped(f.inserted)} new`, `${grouped(f.updated)} changed`, `${grouped(f.conflicts)} conflicts`, ...extra].join(", ")
  const sources = f.sources.length > 0 ? f.sources.join(", ") : "none"
  return `data-log: upsert ${upsertToken(f.upsertId)} ${f.table} | ${counts} | sources ${sources} | ${f.mission}/${f.row}`
}
