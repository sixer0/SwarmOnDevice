/**
 * Swarm 1.3.7 group G row G-2a: the names module of the project database.
 *
 * Sources: register revision 2 section 4 (owner G-2a); spec G 4.2 (names), 3.2 (raw column slugs), 3.3 (unit
 * aliases); delta abbreviation sections 3 and 5 (abbreviation and expansion patterns, recognition rule, gap X-6).
 *
 * Threat R-G1 (SQL injection through names): every entity, attribute, dataset and purpose name passes `checkName`
 * (pattern, length, SQLite keyword list) before the tool builds an identifier from it; source headers are only ever
 * slugged (`slugHeader`), never used as text; `quoteIdentifier` double-quotes only identifiers of the tool's own
 * shape. The agent never sends DDL.
 *
 * Refusals raised here: `DATA_NAME_INVALID` (details.reason `pattern | length | keyword | unit | convention |
 * abbreviation`) and `DATA_NAME_ABBREVIATION` (details `token`, `suggestion` when the compiled list knows the word).
 *
 * Imports only the contract codes (no host imports), so every data-store row may use it.
 */
import { DataToolError } from "./codes.ts"

// ---- Register section 4: name patterns ----

/** Entity, attribute, dataset, purpose (spec 4.2 line 236). */
export const NAME_PATTERN = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/
export const NAME_MAX_LENGTH = 30

/** Raw column slug cap (spec 3.2 line 128). */
/** @internal test seam */
export const RAW_COLUMN_SLUG_MAX_LENGTH = 40

/** System columns of every `src_` table (spec 3.2 line 128); a header slug never takes one of these. */
export const RAW_TABLE_SYSTEM_COLUMNS = ["source_row", "import_id", "status"] as const

/** Project abbreviation (delta abbreviation 3): one token, 2-10 chars, no `_`. */
/** @internal test seam */
export const ABBREVIATION_PATTERN = /^[a-z][a-z0-9]{1,9}$/

/** Expansion of a project abbreviation (delta abbreviation 3): 1-6 English words. */
/** @internal test seam */
export const EXPANSION_PATTERN = /^[a-z]+( [a-z]+){0,5}$/
/** @internal test seam */
export const EXPANSION_MAX_LENGTH = 60

/** Identifier shape `quoteIdentifier` accepts: tool-built names (`ent_`, `src_`, `rel_`, `v_`, `meta_`, columns). */
const IDENTIFIER_PATTERN = /^[a-z][a-z0-9_]{0,127}$/

// ---- Release abbreviation list (spec 4.2 line 245, release-fixed; register 15 + C95 domain 21) ----

/**
 * The release abbreviation allow-list. The first 15 are the register's (section 4, register order); the rest are the
 * owner's domain terms (security systems, surveillance, government procurement) added by controller decision C95, so
 * a project needs no decision for its everyday terms. Growing it needs a register revision or a controller decision.
 */
export const RELEASE_ABBREVIATIONS = [
  "id", "ref", "url", "qty", "pct", "avg", "min", "max", "no", "sku", "iso", "api", "gps", "nib", "npwp",
  // C95: security systems and surveillance
  "pids", "vms", "cctv", "nvr", "dvr", "lpr", "anpr", "acs", "ptz", "poe", "ups",
  // C95: government procurement
  "boq", "rab", "hps", "ppn", "pph", "spk", "po", "rfq", "rfp", "sla",
] as const

/**
 * Words the normaliser (G-2b, spec 3.3 step 1) reads for the release list. Terms with no plainer English word
 * (url, sku, iso, api, gps, nib, npwp) stand for themselves.
 */
export const RELEASE_ABBREVIATION_EXPANSIONS: Readonly<Record<(typeof RELEASE_ABBREVIATIONS)[number], string>> = Object.freeze({
  id: "identifier",
  ref: "reference",
  url: "url",
  qty: "quantity",
  pct: "percent",
  avg: "average",
  min: "minimum",
  max: "maximum",
  no: "number",
  sku: "sku",
  iso: "iso",
  api: "api",
  gps: "gps",
  nib: "nib",
  npwp: "npwp",
  pids: "perimeter intrusion detection system",
  vms: "video management system",
  cctv: "closed circuit television",
  nvr: "network video recorder",
  dvr: "digital video recorder",
  lpr: "license plate recognition",
  anpr: "automatic number plate recognition",
  acs: "access control system",
  ptz: "pan tilt zoom",
  poe: "power over ethernet",
  ups: "uninterruptible power supply",
  boq: "bill of quantities",
  rab: "cost estimate",
  hps: "owner estimate",
  ppn: "value added tax",
  pph: "income tax",
  spk: "work order",
  po: "purchase order",
  rfq: "request for quotation",
  rfp: "request for proposal",
  sla: "service level agreement",
})

/**
 * `ABBREVIATION_EXPANSIONS` (register section 4, delta abbreviation 5 step 3): short forms the name check recognises
 * and refuses with the spelled-out words in `details.suggestion`. Not an allow-list: a project that needs one of these
 * adds it with a recorded decision (G-2d, `meta_abbreviation`), which is checked first. The list grows by file request
 * to G-2a. The delta's examples and common short forms; the owner's domain terms are on the release list (C95).
 */
export const ABBREVIATION_EXPANSIONS: Readonly<Record<string, string>> = Object.freeze({
  // delta abbreviation 5 examples
  amt: "amount",
  desc: "description",
  num: "number",
  nbr: "number",
  addr: "address",
  cnt: "count",
  dt: "date",
  prc: "price",
  // common short forms
  nm: "name",
  cust: "customer",
  prod: "product",
  txn: "transaction",
  trx: "transaction",
  inv: "invoice",
  mgr: "manager",
  dept: "department",
  emp: "employee",
  tot: "total",
  val: "value",
  seq: "sequence",
  pwd: "password",
  usr: "user",
  msg: "message",
  img: "image",
  doc: "document",
  ver: "version",
  loc: "location",
  lat: "latitude",
  lng: "longitude",
  lon: "longitude",
  yr: "year",
  mth: "month",
  wk: "week",
  hr: "hour",
  pcs: "pieces",
  wt: "weight",
  vol: "volume",
  info: "information",
  spec: "specification",
  eff: "effective",
  tel: "telephone",
  ph: "phone",
  stk: "stock",
  wh: "warehouse",
  whs: "warehouse",
  lvl: "level",
  grp: "group",
})

// ---- SQLite keywords (spec 4.2 line 236: "list compiled in DS") ----

/** The 147 keywords of https://sqlite.org/lang_keywords.html, lower case. A name equal to one is refused. */
/** @internal test seam */
export const SQLITE_KEYWORDS: ReadonlySet<string> = new Set(
  (
    "abort action add after all alter always analyze and as asc attach autoincrement before begin between by " +
    "cascade case cast check collate column commit conflict constraint create cross current current_date " +
    "current_time current_timestamp database default deferrable deferred delete desc detach distinct do drop each " +
    "else end escape except exclude exclusive exists explain fail filter first following for foreign from full " +
    "generated glob group groups having if ignore immediate in index indexed initially inner insert instead " +
    "intersect into is isnull join key last left like limit match materialized natural no not nothing notnull null " +
    "nulls of offset on or order others outer over partition plan pragma preceding primary query raise range " +
    "recursive references regexp reindex release rename replace restrict returning right rollback row rows " +
    "savepoint select set table temp temporary then ties to transaction trigger unbounded union unique update " +
    "using vacuum values view virtual when where window with without"
  ).split(" "),
)

/** Implicit rowid aliases: a column of one of these names would shadow the rowid, so names and slugs avoid them. */
export const SQLITE_RESERVED_COLUMN_NAMES: ReadonlySet<string> = new Set(["rowid", "oid", "_rowid_"])

/** @internal test seam */
export function isSqliteKeyword(name: string): boolean {
  return SQLITE_KEYWORDS.has(name.toLowerCase())
}

// ---- Units (spec 3.3 line 142) ----

/**
 * Unit alias table, keys lower case: `Rp`, `rupiah` -> `IDR` (spec 3.3); `%`, `percent`, `persen`, `pct` -> `percent`
 * (C95). This table normalises the `unit` field only; it is a separate list from the name abbreviations, so `pct` stays
 * an allowed abbreviation in names.
 */
export const UNIT_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  rp: "IDR",
  rupiah: "IDR",
  "%": "percent",
  percent: "percent",
  persen: "percent",
  pct: "percent",
})

/**
 * Name tokens that are units ("the unit is never part of the name", spec 3.3): currency codes and words, and
 * unambiguous measurement and data units. Words that are also ordinary nouns (meter, hour, day) are not listed.
 * Separate from `UNIT_ALIASES` (C95): the percent aliases are not name-refused, so `discount_pct` is a valid name.
 */
export const UNIT_NAME_TOKENS: ReadonlySet<string> = new Set([
  "idr", "rp", "rupiah", "usd", "eur", "sgd", "myr", "jpy", "cny", "aud", "gbp", "dollar", "euro",
  "kg", "kilogram", "gram", "ton", "tonne", "km", "kilometer", "kilometre", "cm", "mm", "liter", "litre", "ml",
  "kwh", "kw", "kva", "watt", "volt", "ampere", "hz", "mhz", "ghz", "mbps", "gbps", "mb", "gb", "tb",
])

/** Normalises a unit through the alias table; anything else is returned trimmed (spec 3.3). */
export function normaliseUnit(unit: string): string {
  const trimmed = unit.trim()
  const key = trimmed.toLowerCase()
  return Object.hasOwn(UNIT_ALIASES, key) ? UNIT_ALIASES[key]! : trimmed
}

// ---- Abbreviation recognition (delta abbreviation 5) ----

type TokenClass = "release" | "project" | "expansion" | "no-vowel" | "word"

const RELEASE_SET: ReadonlySet<string> = new Set(RELEASE_ABBREVIATIONS)
const NO_VOWEL_SHORT = /^[b-df-hj-np-tv-xz]{2,5}$/

/**
 * Steps 2-5 of delta abbreviation 5 for one `_`-separated token: release list or project list accepted; compiled list
 * refused with a suggestion; 2-5 letters with no `a e i o u y` refused; anything else is a word.
 */
/** @internal test seam */
export function classifyToken(token: string, projectAbbreviations: ReadonlySet<string>): TokenClass {
  if (RELEASE_SET.has(token)) return "release"
  if (projectAbbreviations.has(token)) return "project"
  if (Object.hasOwn(ABBREVIATION_EXPANSIONS, token)) return "expansion"
  if (NO_VOWEL_SHORT.test(token)) return "no-vowel"
  return "word"
}

// ---- Checks ----

/** A safe, short rendering of caller text for a refusal message (no control characters, bounded length). */
function shown(value: unknown): string {
  const text = typeof value === "string" ? value : String(value)
  const cut = text.length > 60 ? `${text.slice(0, 60)}...` : text
  // Cc controls, Cf format characters (bidi overrides), Zl and Zp line and paragraph separators.
  return JSON.stringify(cut).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?")
}

function invalid(name: unknown, reason: string, fix: string, extra: Record<string, unknown> = {}): DataToolError {
  return new DataToolError("DATA_NAME_INVALID", `Name ${shown(name)} is not a valid data name: ${fix}`, {
    name,
    reason,
    ...extra,
  })
}

const PATTERN_FIX = `use lower-case English words joined by "_" (^[a-z][a-z0-9]*(_[a-z0-9]+)*$), at most ${NAME_MAX_LENGTH} characters, e.g. unit_price.`

/**
 * The name rule of spec 4.2 for an entity, attribute, dataset or purpose: pattern, max 30, not an SQLite keyword or
 * rowid alias, no unit token, no unlisted abbreviation. `projectAbbreviations` is the project's `meta_abbreviation`
 * list (G-2d), read once per call.
 */
export function checkName(name: string, projectAbbreviations: ReadonlySet<string>): void {
  if (typeof name !== "string" || name.length === 0) throw invalid(name, "pattern", PATTERN_FIX)
  if (name.length > NAME_MAX_LENGTH) throw invalid(name, "length", PATTERN_FIX, { max: NAME_MAX_LENGTH })
  if (!NAME_PATTERN.test(name)) throw invalid(name, "pattern", PATTERN_FIX)
  if (SQLITE_KEYWORDS.has(name) || SQLITE_RESERVED_COLUMN_NAMES.has(name)) {
    throw invalid(name, "keyword", `it is an SQLite keyword or rowid alias; choose a descriptive English noun (e.g. ${name}_type).`)
  }
  for (const token of name.split("_")) {
    if (UNIT_NAME_TOKENS.has(token)) {
      throw invalid(name, "unit", `"${token}" is a unit; the unit is never part of the name. Drop it and give the unit in the concept's unit field.`, { token })
    }
    const kind = classifyToken(token, projectAbbreviations)
    if (kind === "expansion" || kind === "no-vowel") {
      const suggestion = kind === "expansion" ? ABBREVIATION_EXPANSIONS[token] : undefined
      const spell = suggestion ? `spell it out ("${suggestion}")` : "spell it out as English words"
      throw new DataToolError(
        "DATA_NAME_ABBREVIATION",
        `Name ${shown(name)} uses the abbreviation "${token}": ${spell}, or add "${token}" as a project abbreviation with a recorded decision (studio_data_concept abbreviations). Release abbreviations: ${RELEASE_ABBREVIATIONS.join(", ")}.`,
        suggestion ? { name, token, suggestion } : { name, token },
      )
    }
  }
}

/** Pattern and keyword part of a project abbreviation (delta abbreviation 3); the release-list check is G-2d's. */
export function checkAbbreviationName(abbreviation: string): void {
  const fix = "an abbreviation is one lower-case token of 2-10 letters or digits, starting with a letter (^[a-z][a-z0-9]{1,9}$)."
  if (typeof abbreviation !== "string" || !ABBREVIATION_PATTERN.test(abbreviation)) throw invalid(abbreviation, "pattern", fix)
  if (SQLITE_KEYWORDS.has(abbreviation) || SQLITE_RESERVED_COLUMN_NAMES.has(abbreviation)) {
    throw invalid(abbreviation, "keyword", "it is an SQLite keyword or rowid alias and cannot be an abbreviation.")
  }
}

/** Expansion of a project abbreviation (delta abbreviation 3): pattern, max 60, no word of it is an abbreviation. */
export function checkExpansion(expansion: string, projectAbbreviations: ReadonlySet<string>): void {
  const fix = `an expansion is 1-6 lower-case English words separated by single spaces, at most ${EXPANSION_MAX_LENGTH} characters.`
  if (typeof expansion !== "string" || expansion.length === 0) throw invalid(expansion, "pattern", fix)
  if (expansion.length > EXPANSION_MAX_LENGTH) throw invalid(expansion, "length", fix, { max: EXPANSION_MAX_LENGTH })
  if (!EXPANSION_PATTERN.test(expansion)) throw invalid(expansion, "pattern", fix)
  for (const word of expansion.split(" ")) {
    if (classifyToken(word, projectAbbreviations) !== "word") {
      throw invalid(expansion, "abbreviation", `"${word}" is itself an abbreviation; write every word of the expansion in full.`, { token: word })
    }
  }
}

/** `<entity>.<attribute>` (spec 4.2 line 237); both parts pass `checkName`. */
export function parseConceptId(id: string, projectAbbreviations: ReadonlySet<string>): { entity: string; attribute: string } {
  if (typeof id !== "string" || !/^[^.]+\.[^.]+$/.test(id)) {
    throw invalid(id, "pattern", "a concept id is <entity>.<attribute>, e.g. product.unit_price.")
  }
  const [entity, attribute] = id.split(".") as [string, string]
  checkName(entity, projectAbbreviations)
  checkName(attribute, projectAbbreviations)
  return { entity, attribute }
}

/**
 * Naming conventions tied to a concept type (spec 4.2 lines 242-243): boolean `is_`/`has_`, datetime `_at`, date
 * `_on`, `ref:<entity>` ends in `<entity>_id`. Other types have no convention.
 */
export function checkNameForType(attribute: string, type: string): void {
  let expected: string | undefined
  let ok = true
  if (type === "boolean") {
    expected = "is_<...> or has_<...>"
    ok = /^(is|has)_/.test(attribute)
  } else if (type === "datetime") {
    expected = "<...>_at"
    ok = attribute.endsWith("_at")
  } else if (type === "date") {
    expected = "<...>_on"
    ok = attribute.endsWith("_on")
  } else if (type.startsWith("ref:")) {
    const entity = type.slice(4)
    expected = `${entity}_id`
    ok = attribute === `${entity}_id` || attribute.endsWith(`_${entity}_id`)
  }
  if (!ok) {
    throw invalid(attribute, "convention", `a ${type} attribute is named ${expected} (e.g. is_certified, published_at, published_on, vendor_id).`, {
      type,
      expected,
    })
  }
}

/**
 * Double-quotes a tool-built identifier. Refuses anything outside the tool's identifier shape, so a quote, space or
 * control character can never reach SQL text even if a caller skipped `checkName`.
 */
export function quoteIdentifier(identifier: string): string {
  if (typeof identifier !== "string" || !IDENTIFIER_PATTERN.test(identifier)) {
    throw invalid(identifier, "pattern", "identifiers are built by the tool from validated names; this one is not.")
  }
  return `"${identifier}"`
}

// ---- Header slugger (spec 3.2 line 128) ----

/**
 * Deterministic snake_case ASCII slug of a source header: accents folded, camelCase split, every other character a
 * separator, max 40. Empty -> `column`; a leading digit gets `col_`.
 */
/** @internal test seam */
export function slugHeader(label: string): string {
  const folded = String(label)
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
  let slug = folded.length === 0 ? "column" : /^[0-9]/.test(folded) ? `col_${folded}` : folded
  if (slug.length > RAW_COLUMN_SLUG_MAX_LENGTH) slug = slug.slice(0, RAW_COLUMN_SLUG_MAX_LENGTH).replace(/_+$/, "")
  return slug
}

/**
 * Slugs one table's headers in order; a slug already taken (by an earlier header, a system column or a rowid alias)
 * gets `_2`, `_3`, ... and is cut so the result stays within 40 characters.
 */
export function slugHeaders(
  labels: readonly string[],
  reserved: Iterable<string> = [...RAW_TABLE_SYSTEM_COLUMNS, ...SQLITE_RESERVED_COLUMN_NAMES],
): string[] {
  const taken = new Set(reserved)
  const out: string[] = []
  for (const label of labels) {
    const base = slugHeader(label)
    let slug = base
    for (let n = 2; taken.has(slug); n++) {
      const suffix = `_${n}`
      slug = `${base.slice(0, RAW_COLUMN_SLUG_MAX_LENGTH - suffix.length).replace(/_+$/, "")}${suffix}`
    }
    taken.add(slug)
    out.push(slug)
  }
  return out
}
