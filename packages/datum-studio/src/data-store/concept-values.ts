/**
 * Swarm 1.3.7 group G row G-2c: the value side of a `studio_data_concept` map entry (spec G 3.3 line 155; register rev 2
 * section 2.1 rows 20-21, section 4 "concept types" and "unit aliases", section 5 row 29 `MAP_TYPE_SAMPLE`).
 *
 * - `DATA_MAP_TYPE`: up to `MAP_TYPE_SAMPLE` (100) non-empty values of the mapped raw column (active rows, in
 *   `source_row` order) are read through the concept type and the map's `transform`; one value that does not read is a
 *   refusal. A transform that does not fit the type (`factor` on text, `dateFormat` on a number, `enumMap` on a non-enum
 *   type or naming a value outside the enum) is refused the same way (`details.reason` `transform` / `enumMap`).
 * - `DATA_MAP_UNIT`: the source unit is read from the column's source label (the text in its last brackets, or its last
 *   word, e.g. "Harga Satuan (Rp)", "Berat ton") and from units written in the sampled values ("Rp 15.000", "12 kg",
 *   "$100"). Only known unit words count (the name-unit list of G-2a, the alias table, and the concept's own unit), so
 *   "(opsional)" is not a unit. When a source unit is found, differs from the concept unit after the alias table, and
 *   the map has no `factor`, the map is refused. No unit found: accepted (nothing to compare).
 *
 * The value readers (`readConceptValue`) are pure and exported so the upsert (G-5a) can read values the same way the
 * map check accepted them. Number text: spaces, `.` and `,` as group separators; when both `.` and `,` appear the last
 * one is the decimal mark; one separator that appears more than once groups thousands; one separator that appears once
 * and is followed by exactly three digits groups thousands ("15.000", "1,000"), otherwise it is the decimal mark ("2,5",
 * "1.5", "0.125"). Booleans: `true/false, ya/tidak, yes/no, y/n, 1/0, benar/salah`. Dates: ISO 8601 without a
 * `dateFormat`; with one, the tokens `YYYY YY MM M DD D HH H mm ss` and the separators `- / . : T` and space.
 *
 * R-G6: sampled values are source text. A refusal carries at most 5 of them in `details.samples[].value` (each cut to
 * 40 characters); the tool layer marks that field untrusted. The message itself names source rows only.
 *
 * 1.3.7 G-5b (C113, ISSUE 5a-3; supersedes C109's placement): moved from `DS/src/mcp-host/data/` into the store layer,
 * so `DS/src/data-store/` never imports `mcp-host`. Content unchanged apart from these import paths.
 */
import type { SqliteDb } from "../store/driver-types.ts"
import { DataToolError } from "./codes.ts"
import { MAP_TYPE_SAMPLE } from "./constants.ts"
import { quoteIdentifier, normaliseUnit, UNIT_ALIASES, UNIT_NAME_TOKENS } from "./names.ts"
import type { DataConceptTransform } from "./types.ts"

/** Failing values listed in a `DATA_MAP_TYPE` refusal, and the characters kept of each. */
const MAP_TYPE_SAMPLES_SHOWN = 5
const MAP_TYPE_SAMPLE_TEXT_MAX = 40

// ---- units ----

/** Currency symbols read as their code (not in the alias table: the alias table normalises the `unit` field only). */
const UNIT_SYMBOLS: Readonly<Record<string, string>> = Object.freeze({ $: "USD", "€": "EUR", "£": "GBP", "¥": "JPY" })

/** Short measurement units that are not name tokens (they are ordinary letters in a name) but are units in a value. */
const VALUE_ONLY_UNITS: ReadonlySet<string> = new Set(["m", "g", "l", "w", "va", "wh", "kb", "kbps", "khz", "pcs"])

/** Compare form of a unit: alias table (`Rp` = `IDR`, `%` = `persen` = `percent`), symbols, lower case. */
export function unitKey(unit: string): string {
  const t = unit.trim().replace(/\.$/, "")
  const sym = UNIT_SYMBOLS[t]
  return (sym ?? normaliseUnit(t)).toLowerCase()
}

function knownUnit(token: string, conceptUnit: string | null): boolean {
  const k = token.trim().replace(/\.$/, "").toLowerCase()
  if (k.length === 0) return false
  if (Object.hasOwn(UNIT_SYMBOLS, k) || Object.hasOwn(UNIT_ALIASES, k) || UNIT_NAME_TOKENS.has(k) || VALUE_ONLY_UNITS.has(k)) return true
  return conceptUnit !== null && unitKey(k) === unitKey(conceptUnit)
}

/** The unit a source label names: the text in its last `(...)` or `[...]`, else its last word; known units only. */
/** @internal test seam */
export function unitOfLabel(label: string, conceptUnit: string | null): string | undefined {
  const text = String(label ?? "")
  const bracket = /[([]([^()[\]]*)[)\]][^()[\]]*$/.exec(text)
  const words = (s: string) => s.split(/[^\p{L}\p{N}%$€£¥]+/u).filter((w) => w.length > 0)
  if (bracket) {
    const inner = bracket[1]!.trim()
    if (knownUnit(inner, conceptUnit)) return inner
    const units = words(inner).filter((w) => knownUnit(w, conceptUnit))
    if (units.length === 1) return units[0]
    return undefined
  }
  const all = words(text)
  const last = all[all.length - 1]
  // A one-word label is the name itself ("Harga"), not a unit; "Berat kg" names one.
  return all.length > 1 && last !== undefined && knownUnit(last, conceptUnit) ? last : undefined
}

// ---- numbers ----

interface NumberText {
  value: number
  /** A unit written before or after the number ("Rp 15.000", "12 kg", "12%"), as written. */
  unit?: string
}

const NUMBER_BODY = /^[+-]?[0-9][0-9., ]*$/

/** The numeric part of a number text (see the module comment for the separator rule); null when it does not read. */
/** @internal test seam */
export function parseNumberBody(body: string): number | null {
  const t = body.trim()
  if (!NUMBER_BODY.test(t)) return null
  const sign = t.startsWith("-") ? -1 : 1
  let s = t.replace(/^[+-]/, "")
  // spaces group thousands ("1 420"); any other space placement does not read
  if (/ /.test(s)) {
    if (!/^[0-9]{1,3}( [0-9]{3})+([.,][0-9]+)?$/.test(s)) return null
    s = s.replace(/ /g, "")
  }
  const dots = (s.match(/\./g) ?? []).length
  const commas = (s.match(/,/g) ?? []).length
  let normal: string
  if (dots > 0 && commas > 0) {
    const decimal = s.lastIndexOf(".") > s.lastIndexOf(",") ? "." : ","
    const group = decimal === "." ? "," : "."
    const [intPart, frac, ...rest] = s.split(decimal)
    if (rest.length > 0 || frac === undefined || frac.length === 0) return null
    if (!new RegExp(`^[0-9]{1,3}(\\${group}[0-9]{3})*$`).test(intPart!)) return null
    normal = `${intPart!.split(group).join("")}.${frac}`
  } else if (dots + commas === 0) {
    normal = s
  } else {
    const sep = dots > 0 ? "." : ","
    const count = dots + commas
    const grouped = new RegExp(`^[0-9]{1,3}(\\${sep}[0-9]{3})+$`).test(s)
    if (count > 1) {
      if (!grouped) return null
      normal = s.split(sep).join("")
    } else if (grouped && !s.startsWith("0")) {
      normal = s.replace(sep, "")
    } else {
      const [a, b] = s.split(sep)
      if (!a || !b) return null
      normal = `${a}.${b}`
    }
  }
  if (!/^[0-9]+(\.[0-9]+)?$/.test(normal)) return null
  const v = Number(normal) * sign
  return Number.isFinite(v) ? v : null
}

/** A number with an optional unit before or after it; null when it does not read. */
/** @internal test seam */
export function parseNumberText(raw: string, conceptUnit: string | null = null): NumberText | null {
  const t = String(raw).trim()
  if (t.length === 0) return null
  const direct = parseNumberBody(t)
  if (direct !== null) return { value: direct }
  const lead = /^([\p{L}$€£¥]+\.?)\s*([+-]?[0-9].*)$/u.exec(t)
  if (lead && knownUnit(lead[1]!, conceptUnit)) {
    const v = parseNumberBody(lead[2]!)
    if (v !== null) return { value: v, unit: lead[1]!.replace(/\.$/, "") }
  }
  const trail = /^([+-]?[0-9][0-9., ]*?)\s*([\p{L}%][\p{L}0-9]*)$/u.exec(t)
  if (trail && knownUnit(trail[2]!, conceptUnit)) {
    const v = parseNumberBody(trail[1]!)
    if (v !== null) return { value: v, unit: trail[2]! }
  }
  return null
}

// ---- dates ----

const DATE_TOKENS = /YYYY|YY|MM|M|DD|D|HH|H|mm|ss|[-/.: T]/g

/** The regex of a `dateFormat`, or null when the format holds anything but the tokens and separators. */
function dateFormatRegex(format: string): { re: RegExp; fields: string[] } | null {
  const parts = String(format).match(DATE_TOKENS) ?? []
  if (parts.join("") !== format || parts.length === 0) return null
  const fields: string[] = []
  const body = parts
    .map((p) => {
      if (/^[-/.: T]$/.test(p)) return `\\${p === " " ? "s" : p}`
      fields.push(p)
      return p === "YYYY" ? "([0-9]{4})" : p.length === 2 ? "([0-9]{2})" : "([0-9]{1,2})"
    })
    .join("")
  return { re: new RegExp(`^${body}$`), fields }
}

function validYmd(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1) return false
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return d <= days
}

const ISO_DATE = /^([0-9]{4})-([0-9]{2})-([0-9]{2})$/
const ISO_DATETIME = /^([0-9]{4})-([0-9]{2})-([0-9]{2})[T ]([0-9]{2}):([0-9]{2})(?::([0-9]{2})(?:\.[0-9]{1,9})?)?(Z|[+-][0-9]{2}:?[0-9]{2})?$/

/** A date (`YYYY-MM-DD`) or datetime (`YYYY-MM-DDTHH:MM:SS`) text; null when it does not read. */
/** @internal test seam */
export function parseDateText(raw: string, kind: "date" | "datetime", dateFormat?: string): string | null {
  const t = String(raw).trim()
  let y: number, mo: number, d: number
  let h = 0, mi = 0, s = 0
  if (dateFormat !== undefined) {
    const f = dateFormatRegex(dateFormat)
    if (!f) return null
    const m = f.re.exec(t)
    if (!m) return null
    const val: Record<string, number> = {}
    f.fields.forEach((name, i) => (val[name] = Number(m[i + 1])))
    y = val.YYYY ?? (val.YY !== undefined ? 2000 + val.YY : NaN)
    mo = val.MM ?? val.M ?? NaN
    d = val.DD ?? val.D ?? NaN
    h = val.HH ?? val.H ?? 0
    mi = val.mm ?? 0
    s = val.ss ?? 0
  } else if (kind === "date") {
    const m = ISO_DATE.exec(t)
    if (!m) return null
    ;[y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
  } else {
    const m = ISO_DATETIME.exec(t) ?? ISO_DATE.exec(t)
    if (!m) return null
    ;[y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])]
    h = Number(m[4] ?? 0)
    mi = Number(m[5] ?? 0)
    s = Number(m[6] ?? 0)
  }
  if (![y, mo, d].every(Number.isInteger) || !validYmd(y, mo, d) || h > 23 || mi > 59 || s > 59) return null
  const p2 = (n: number) => String(n).padStart(2, "0")
  const date = `${String(y).padStart(4, "0")}-${p2(mo)}-${p2(d)}`
  return kind === "date" ? date : `${date}T${p2(h)}:${p2(mi)}:${p2(s)}Z`
}

// ---- one value ----

const TRUE_WORDS: ReadonlySet<string> = new Set(["true", "ya", "yes", "y", "1", "benar"])
const FALSE_WORDS: ReadonlySet<string> = new Set(["false", "tidak", "no", "n", "0", "salah"])

export function enumValues(type: string): string[] {
  return type.startsWith("enum:") ? type.slice(5).split("|") : []
}

export type ConceptValue =
  | { ok: true; text?: string; num?: number; unit?: string }
  | { ok: false; why: string }

/**
 * Reads one source value as the concept type with the map's transform. `num` carries numbers (after `factor`),
 * `text` everything else (dates in ISO form, enum values in the enum's spelling, booleans as `1`/`0`).
 */
export function readConceptValue(raw: string, type: string, transform: DataConceptTransform | undefined, conceptUnit: string | null): ConceptValue {
  const t = String(raw).trim()
  if (type === "text" || type.startsWith("ref:")) return t.length > 0 ? { ok: true, text: t } : { ok: false, why: "empty" }
  if (type === "integer" || type === "number" || type === "money") {
    const n = parseNumberText(t, conceptUnit)
    if (!n) return { ok: false, why: "not a number" }
    const v = transform?.factor !== undefined ? n.value * transform.factor : n.value
    if (!Number.isFinite(v)) return { ok: false, why: "not a number" }
    if (type === "integer" && Math.abs(v - Math.round(v)) > 1e-9) return { ok: false, why: "not a whole number" }
    return n.unit !== undefined ? { ok: true, num: type === "integer" ? Math.round(v) : v, unit: n.unit } : { ok: true, num: type === "integer" ? Math.round(v) : v }
  }
  if (type === "boolean") {
    const k = t.toLowerCase()
    if (TRUE_WORDS.has(k)) return { ok: true, text: "1" }
    if (FALSE_WORDS.has(k)) return { ok: true, text: "0" }
    return { ok: false, why: "not a yes/no value" }
  }
  if (type === "date" || type === "datetime") {
    const d = parseDateText(t, type, transform?.dateFormat)
    return d === null ? { ok: false, why: transform?.dateFormat ? `does not match dateFormat` : `not an ISO 8601 ${type}` } : { ok: true, text: d }
  }
  if (type === "url") {
    try {
      const u = new URL(t)
      return u.protocol === "https:" || u.protocol === "http:" ? { ok: true, text: t } : { ok: false, why: "not an http(s) URL" }
    } catch {
      return { ok: false, why: "not a URL" }
    }
  }
  if (type.startsWith("enum:")) {
    const values = enumValues(type)
    const mapped = transform?.enumMap && Object.hasOwn(transform.enumMap, t) ? transform.enumMap[t]! : t
    const hit = values.find((v) => v === mapped) ?? values.find((v) => v.toLowerCase() === mapped.toLowerCase())
    return hit !== undefined ? { ok: true, text: hit } : { ok: false, why: "not a value of the enum" }
  }
  return { ok: false, why: "unknown type" }
}

// ---- the map check ----

export interface MapTarget {
  dataset: string
  column: string
  /** `src_<source slug>_<dataset>` from `meta_dataset.table_name`. */
  table: string
  sourceLabel: string
  concept: string
  type: string
  unit: string | null
  transform?: DataConceptTransform
}

interface MapCheckResult {
  sampled: number
  /** Source units found (as written), empty when none. */
  sourceUnits: string[]
}

function shownValue(v: string): string {
  const one = v.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
  return one.length > MAP_TYPE_SAMPLE_TEXT_MAX ? `${one.slice(0, MAP_TYPE_SAMPLE_TEXT_MAX)}...` : one
}

function typeRefusal(t: MapTarget, reason: string, message: string, extra: Record<string, unknown> = {}): DataToolError {
  return new DataToolError("DATA_MAP_TYPE", message, { dataset: t.dataset, column: t.column, concept: t.concept, type: t.type, reason, ...extra })
}

const NUMERIC = new Set(["integer", "number", "money"])

/** `transform` against the concept type (before any value is read). */
function checkTransformFits(t: MapTarget): void {
  const tr = t.transform
  if (!tr) return
  const where = `Map ${t.dataset}.${t.column} -> ${t.concept} (${t.type})`
  if (tr.factor !== undefined && !NUMERIC.has(t.type)) {
    throw typeRefusal(t, "transform", `${where}: factor applies only to integer, number or money concepts. Drop factor, or map the column to a numeric concept.`, { field: "factor" })
  }
  if (tr.dateFormat !== undefined) {
    if (t.type !== "date" && t.type !== "datetime") {
      throw typeRefusal(t, "transform", `${where}: dateFormat applies only to date or datetime concepts. Drop dateFormat.`, { field: "dateFormat" })
    }
    const f = dateFormatRegex(tr.dateFormat)
    if (!f || !["YYYY", "YY"].some((x) => f.fields.includes(x)) || !["MM", "M"].some((x) => f.fields.includes(x)) || !["DD", "D"].some((x) => f.fields.includes(x))) {
      throw typeRefusal(t, "transform", `${where}: dateFormat must hold a year (YYYY or YY), a month (MM or M) and a day (DD or D), optionally an hour (HH or H), minute (mm) and second (ss) in lower case, separated by - / . : T or a space, e.g. DD/MM/YYYY HH:mm. ISO 8601 values such as 2024-05-01 13:45:00 need no dateFormat on a datetime concept; drop it.`, { field: "dateFormat" })
    }
  }
  if (tr.enumMap !== undefined) {
    if (!t.type.startsWith("enum:")) {
      throw typeRefusal(t, "transform", `${where}: enumMap applies only to enum concepts. Drop enumMap.`, { field: "enumMap" })
    }
    const values = new Set(enumValues(t.type))
    const bad = Object.values(tr.enumMap).filter((v) => !values.has(v))
    if (bad.length > 0) {
      throw typeRefusal(t, "enumMap", `${where}: enumMap maps to ${bad.length} value(s) that are not in the enum (${[...values].join(", ")}). Map every source text to one of the enum values.`, {
        allowed: [...values],
      })
    }
  }
}

/**
 * The type and unit check of one map entry on the current file (spec 3.3 line 155). Throws `DATA_MAP_TYPE` or
 * `DATA_MAP_UNIT`; returns what was sampled. `t.table` and `t.column` come from `meta_dataset` / `meta_column` and
 * are quoted through `quoteIdentifier` (R-G1).
 */
export function checkMapValues(db: SqliteDb, t: MapTarget): MapCheckResult {
  checkTransformFits(t)
  const col = quoteIdentifier(t.column)
  const rows = db.all<{ source_row: number; v: unknown }>(
    `SELECT "source_row", ${col} AS "v" FROM ${quoteIdentifier(t.table)} WHERE "status" = 'active' AND ${col} IS NOT NULL AND trim(${col}) <> '' ORDER BY "source_row" LIMIT ?`,
    [MAP_TYPE_SAMPLE],
  )
  const failed: { sourceRow: number; value: string; why: string }[] = []
  const valueUnits = new Map<string, number>()
  for (const r of rows) {
    const raw = String(r.v)
    const v = readConceptValue(raw, t.type, t.transform, t.unit)
    if (!v.ok) failed.push({ sourceRow: Number(r.source_row), value: raw, why: v.why })
    else if (v.unit !== undefined && valueUnits.get(v.unit) === undefined) valueUnits.set(v.unit, Number(r.source_row))
  }
  if (failed.length > 0) {
    const shown = failed.slice(0, MAP_TYPE_SAMPLES_SHOWN)
    throw typeRefusal(
      t,
      "value",
      `Map ${t.dataset}.${t.column} -> ${t.concept}: ${failed.length} of ${rows.length} sampled values do not read as ${t.type} (source rows ${shown.map((f) => f.sourceRow).join(", ")}${failed.length > shown.length ? ", ..." : ""}). Map the column to a concept of the type its values have, or give a transform (${NUMERIC.has(t.type) ? "factor" : t.type === "date" || t.type === "datetime" ? "dateFormat, e.g. DD/MM/YYYY or DD/MM/YYYY HH:mm; ISO 8601 values need none: 2024-05-01 for a date concept, 2024-05-01 13:45:00 for a datetime concept" : t.type.startsWith("enum:") ? "enumMap from each source text to an enum value" : "none applies to this type"}).`,
      {
        sampled: rows.length,
        failed: failed.length,
        samples: shown.map((f) => ({ sourceRow: f.sourceRow, value: shownValue(f.value), why: f.why })),
      },
    )
  }

  const sourceUnits: string[] = []
  const labelUnit = unitOfLabel(t.sourceLabel, t.unit)
  if (labelUnit !== undefined) sourceUnits.push(labelUnit)
  for (const u of valueUnits.keys()) if (!sourceUnits.some((s) => unitKey(s) === unitKey(u))) sourceUnits.push(u)
  if (t.unit !== null && t.transform?.factor === undefined) {
    const want = unitKey(t.unit)
    const differ = sourceUnits.filter((u) => unitKey(u) !== want)
    if (differ.length > 0) {
      throw new DataToolError(
        "DATA_MAP_UNIT",
        `Map ${t.dataset}.${t.column} -> ${t.concept}: the source unit is ${differ.map((u) => normaliseUnit(u.replace(/\.$/, ""))).join(", ")}${labelUnit !== undefined && differ.includes(labelUnit) ? " (column label)" : " (in the values)"}, the concept unit is ${t.unit}. Give transform.factor that converts one source unit into ${t.unit} (e.g. 1000 for ton to kg), or map the column to a concept in the source unit.`,
        {
          dataset: t.dataset,
          column: t.column,
          concept: t.concept,
          unit: t.unit,
          sourceUnits: differ.map((u) => normaliseUnit(u.replace(/\.$/, ""))),
          where: labelUnit !== undefined && differ.includes(labelUnit) ? "label" : "values",
        },
      )
    }
  }
  return { sampled: rows.length, sourceUnits }
}
