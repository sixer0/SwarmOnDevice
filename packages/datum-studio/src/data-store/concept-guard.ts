/**
 * Swarm 1.3.7 group G row G-2b: the normaliser and the duplicate-meaning guard of `studio_data_concept`.
 *
 * Sources: spec G 3.3 steps 1-5; register revision 2 section 5 rows 25 (`DISTINCT_REASON_MIN`), 27 (thresholds), 28
 * (`GUARD_CANDIDATES_MAX`); delta abbreviation 5 (normaliser expands the release list plus the project list); owner
 * rule U12 "names follow meaning; no two names for one meaning"; C95 (domain abbreviations on the release list).
 *
 * Pure module: no database access. The handler (G-2c) reads the entity's concepts, synonyms and the project's
 * `meta_abbreviation` once per call, passes them here, and stores the returned distinctions in
 * `meta_concept_distinction`.
 *
 * Every concept has three kinds of surface: its attribute name (English, `checkName` already passed), its term
 * (Indonesian preferred term) and its synonyms (any language, often source headers such as "Harga Satuan (Rp)").
 * Cross-language meaning ("Harga Satuan" = unit_price) is carried by the synonyms the agent registers; the normaliser
 * makes every spelling of one surface meet (case, accents, `_`/space/camelCase, plural, abbreviation, stop words in
 * English and Indonesian, unit tokens).
 *
 * Check order (strict refusals first, so the agent fixes what cannot be overridden before writing reasons):
 *   a. `distinctFrom` names a concept of the entity          else DATA_CONCEPT_UNKNOWN
 *   b. step 2, attribute = attribute after normalising     DATA_CONCEPT_DUPLICATE, overridable: false
 *   c. step 5, term or synonym already a term or synonym   DATA_SYNONYM_TAKEN (never overridable)
 *   d. step 2, attribute = term/synonym, or the reverse     DATA_CONCEPT_DUPLICATE, overridable: true
 *   e. step 3, name or description similarity              DATA_CONCEPT_SIMILAR
 *   f. step 4, `distinctFrom` covers every candidate of d and e with a reason of at least 20 chars -> accepted
 */
import { DataToolError } from "./codes.ts"
import {
  DISTINCT_REASON_MIN,
  GUARD_CANDIDATES_MAX,
  GUARD_DESCRIPTION_OVERLAP_MIN,
  GUARD_EDIT_DISTANCE_MAX,
  GUARD_JACCARD_MIN,
} from "./constants.ts"
import { ABBREVIATION_EXPANSIONS, RELEASE_ABBREVIATION_EXPANSIONS, UNIT_NAME_TOKENS, normaliseUnit } from "./names.ts"

// ---- Inputs and outputs ----

/** A concept as the guard sees it (an existing `meta_concept` row with its synonyms, or a `register` entry). */
export interface GuardConcept {
  /** `<entity>.<attribute>` */
  id: string
  term: string
  type: string
  unit?: string | null
  description: string
  synonyms?: readonly string[]
}

interface GuardDistinctFrom {
  concept: string
  reason: string
}

export interface GuardInput extends GuardConcept {
  distinctFrom?: readonly GuardDistinctFrom[]
}

/** The project's abbreviations (`meta_abbreviation`: abbreviation -> expansion), read once per call. */
export type ProjectAbbreviations = ReadonlyMap<string, string>

type GuardMatch =
  /** new attribute = existing attribute (strict) */
  | "attribute"
  /** new attribute = existing synonym */
  | "synonym"
  /** new attribute = existing term */
  | "term"
  /** a new synonym = existing attribute */
  | "attribute-of-synonym"
  /** the new term = existing attribute */
  | "attribute-of-term"
  /** step 3: Jaccard or edit distance on a name, term or synonym (same type, compatible unit) */
  | "name"
  /** step 3: description token overlap */
  | "description"

/** One candidate of a refusal (spec 3.3 step 3: id, term, unit, description; plus why). */
interface GuardCandidate {
  id: string
  term: string
  unit: string | null
  description: string
  match: GuardMatch
  /** 1 for an exact match; the Jaccard, edit or overlap score otherwise. */
  score: number
  /** The two surfaces that met, as written. */
  via: { new: string; existing: string }
}

interface GuardAccepted {
  id: string
  /** Candidates of steps 2-3 that `distinctFrom` covered, sorted. */
  overridden: string[]
  /** Distinctions to store in `meta_concept_distinction` (reason trimmed, at least `DISTINCT_REASON_MIN` chars). */
  distinctions: GuardDistinctFrom[]
  /** `distinctFrom` entries for concepts that were no candidate and whose reason is too short: not stored. */
  ignoredDistinctions: GuardDistinctFrom[]
}

// ---- Step 1: normaliser ----

/**
 * Stop words dropped by the normaliser. English and Indonesian function words only: words that carry meaning in a
 * name are kept, including the naming conventions `is`, `has`, `at`, `on` (spec 4.2), so `is_certified` stays apart
 * from `certified` and `created_at` from `created_on`.
 */
const GUARD_STOP_WORDS: ReadonlySet<string> = new Set([
  // English
  "a", "an", "the", "of", "for", "and", "or", "in", "to", "by", "with", "from", "per", "as", "into", "its", "this",
  "that", "these", "those", "be", "are", "was", "were", "which", "each", "any", "all", "according", "based",
  // Indonesian
  "yang", "dan", "atau", "di", "ke", "dari", "untuk", "dengan", "pada", "dalam", "oleh", "bagi", "ini", "itu",
  "tersebut", "adalah", "ialah", "merupakan", "sebagai", "sebagaimana", "akan", "juga", "serta", "para", "tiap",
  "setiap", "secara", "terhadap", "tentang", "antara", "hingga", "sampai", "agar", "supaya", "bahwa", "nya",
  "sesuai", "menurut", "berdasarkan",
])

const ES_AFTER = /(ss|sh|ch|x|z)es$/
const US_ES = /(tus|sus|bus|rus|nus)es$/

/**
 * English singular (spec 3.3 step 1: `-ies` -> `y`, `-es`, `-s`) with the common exceptions: `-es` is removed after
 * s, x, z, ch, sh (boxes, addresses) and in statuses-like words; `-ss`, `-us`, `-is` endings and tokens of 3 letters
 * or fewer are kept (address, status, analysis, gas). Applied alike to every language: an Indonesian word ending in
 * `-s` is cut the same way on both sides of a comparison, so equality is not affected.
 */
export function singular(token: string): string {
  if (token.length <= 3) return token
  if (token.endsWith("ies") && token.length > 4) return `${token.slice(0, -3)}y`
  if (ES_AFTER.test(token) || US_ES.test(token)) return token.slice(0, -2)
  if (token.endsWith("s") && !/(ss|us|is)$/.test(token)) return token.slice(0, -1)
  return token
}

function expansionOf(token: string, project: ProjectAbbreviations): string | undefined {
  if (Object.hasOwn(RELEASE_ABBREVIATION_EXPANSIONS, token)) {
    return RELEASE_ABBREVIATION_EXPANSIONS[token as keyof typeof RELEASE_ABBREVIATION_EXPANSIONS]
  }
  const fromProject = project.get(token)
  if (fromProject !== undefined) return fromProject
  // Free text (synonyms, source headers) may hold short forms a name may not: "Total Amt" meets total_amount.
  if (Object.hasOwn(ABBREVIATION_EXPANSIONS, token)) return ABBREVIATION_EXPANSIONS[token]
  return undefined
}

/**
 * Spec 3.3 step 1. Lower case, accents folded, split on `_`, any non-letter and camelCase; abbreviation expansion
 * (release list with C95 domain terms, the project's `meta_abbreviation`, then the compiled short forms); English
 * singular; stop words (English, Indonesian) and unit tokens dropped ("the unit is never part of the name", so the
 * header "Harga Satuan (Rp)" meets "harga satuan"). A text made only of stop words or units keeps its tokens.
 */
/** @internal test seam */
export function normaliseTokens(text: string, project: ProjectAbbreviations): string[] {
  const split = String(text)
    .replace(/(\p{Ll}|\p{N})(\p{Lu})/gu, "$1 $2")
    .replace(/(\p{Lu})(\p{Lu}\p{Ll})/gu, "$1 $2")
    .toLowerCase()
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .split(/[^\p{L}\p{N}]+/u)
    .filter((t) => t.length > 0)
  const expanded: string[] = []
  for (const token of split) {
    const words = expansionOf(token, project)
    if (words === undefined) expanded.push(singular(token))
    else for (const w of words.split(" ")) expanded.push(singular(w))
  }
  const kept = expanded.filter((t) => !GUARD_STOP_WORDS.has(t) && !UNIT_NAME_TOKENS.has(t))
  return kept.length > 0 ? kept : expanded
}

// ---- Units and types ----

/** Dimension of a normalised unit (lower case); units of one dimension convert into each other (`factor`). */
const UNIT_DIMENSIONS: Readonly<Record<string, string>> = Object.freeze({
  kg: "mass", kilogram: "mass", g: "mass", gram: "mass", ton: "mass", tonne: "mass",
  km: "length", kilometer: "length", kilometre: "length", m: "length", meter: "length", metre: "length", cm: "length", mm: "length",
  l: "volume", liter: "volume", litre: "volume", ml: "volume",
  kwh: "energy", wh: "energy",
  w: "power", kw: "power", watt: "power",
  va: "apparent-power", kva: "apparent-power",
  kb: "data", mb: "data", gb: "data", tb: "data",
  kbps: "rate", mbps: "rate", gbps: "rate",
  hz: "frequency", khz: "frequency", mhz: "frequency", ghz: "frequency",
  percent: "ratio",
})

/**
 * "compatible unit" of spec 3.3 step 3. Units pass the alias table first (`Rp` = `IDR`, `%` = `persen` = `percent`).
 * Equal units are compatible; for `money` every currency is (one meaning, another currency); for numbers, units of
 * one dimension (kg and ton). No unit on both sides is compatible; a unit on one side only is not.
 */
/** @internal test seam */
export function unitsCompatible(type: string, a: string | null | undefined, b: string | null | undefined): boolean {
  const ua = a == null || a.trim() === "" ? undefined : normaliseUnit(a).toLowerCase()
  const ub = b == null || b.trim() === "" ? undefined : normaliseUnit(b).toLowerCase()
  if (ua === undefined || ub === undefined) return ua === ub
  if (ua === ub) return true
  if (type === "money") return true
  const da = UNIT_DIMENSIONS[ua]
  return da !== undefined && da === UNIT_DIMENSIONS[ub]
}

/** "same type" of spec 3.3 step 3: `integer` and `number` are one numeric family; every `enum:` is one type. */
function typeFamily(type: string): string {
  if (type === "integer" || type === "number") return "numeric"
  if (type.startsWith("enum:")) return "enum"
  return type
}

// ---- Similarity measures (register section 5 row 27) ----

function jaccard(a: readonly string[], b: readonly string[]): number {
  const sa = new Set(a)
  const sb = new Set(b)
  let inter = 0
  for (const t of sa) if (sb.has(t)) inter++
  const union = sa.size + sb.size - inter
  return union === 0 ? 0 : inter / union
}

/**
 * Description token overlap |A n B| / |A u B| of the normalised description sets (symmetric). The min-based overlap
 * coefficient was tried and refused unrelated concepts whose Indonesian descriptions share boilerplate ("perusahaan
 * sesuai akta pendirian"); the symmetric measure keeps those apart and still meets reworded copies.
 */
function overlap(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  return jaccard([...a], [...b])
}

/** Edit distances are computed only on surfaces of at most this length (names are at most 30). */
const EDIT_TEXT_MAX = 60

/** Levenshtein distance, or `limit + 1` as soon as it exceeds `limit`. */
function boundedEditDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j)
  for (let i = 1; i <= a.length; i++) {
    const cur = [i]
    let rowMin = i
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1))
      cur.push(v)
      if (v < rowMin) rowMin = v
    }
    if (rowMin > limit) return limit + 1
    prev = cur
  }
  return prev[b.length]!
}

/**
 * Name similarity of two normalised surfaces: Jaccard >= 0.5, or edit distance <= 2 on the joined text. Short texts
 * allow fewer edits (at most a third of the shorter text), so `kota` and `kode` do not meet; `adress` and `address` do.
 */
function nameScore(a: readonly string[], b: readonly string[]): number {
  const j = jaccard(a, b)
  if (j >= GUARD_JACCARD_MIN) return j
  const ta = a.join(" ")
  const tb = b.join(" ")
  if (ta.length > EDIT_TEXT_MAX || tb.length > EDIT_TEXT_MAX) return 0
  const limit = Math.min(GUARD_EDIT_DISTANCE_MAX, Math.floor(Math.min(ta.length, tb.length) / 3))
  if (limit < 1) return 0
  const d = boundedEditDistance(ta, tb, limit)
  return d <= limit ? 1 - d / Math.max(ta.length, tb.length) : 0
}

// ---- Prepared concepts ----

interface Surface {
  text: string
  kind: "term" | "synonym"
  tokens: string[]
  key: string
}

interface Prepared {
  concept: GuardConcept
  attribute: string
  attrTokens: string[]
  attrKey: string
  surfaces: Surface[]
  description: Set<string>
}

function entityOf(id: string): string {
  const dot = id.indexOf(".")
  return dot < 0 ? id : id.slice(0, dot)
}

function prepare(c: GuardConcept, project: ProjectAbbreviations): Prepared {
  const dot = c.id.indexOf(".")
  const attribute = dot < 0 ? c.id : c.id.slice(dot + 1)
  const attrTokens = normaliseTokens(attribute, project)
  const surfaces: Surface[] = []
  const seen = new Set<string>()
  const add = (text: string, kind: Surface["kind"]) => {
    const tokens = normaliseTokens(text, project)
    const key = tokens.join(" ")
    if (tokens.length === 0 || seen.has(key)) return
    seen.add(key)
    surfaces.push({ text, kind, tokens, key })
  }
  add(c.term, "term")
  for (const s of c.synonyms ?? []) add(s, "synonym")
  return { concept: c, attribute, attrTokens, attrKey: attrTokens.join(" "), surfaces, description: new Set(normaliseTokens(c.description, project)) }
}

// ---- Refusal text ----

/** A safe, short rendering of caller text (no control, format or separator characters; bounded length). */
function shown(value: unknown): string {
  const text = typeof value === "string" ? value : String(value)
  const cut = text.length > 60 ? `${text.slice(0, 60)}...` : text
  return JSON.stringify(cut).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, "?")
}

const MATCH_TEXT: Readonly<Record<GuardMatch, string>> = {
  attribute: "same name",
  synonym: "your name is its synonym",
  term: "your name is its term",
  "attribute-of-synonym": "your synonym is its name",
  "attribute-of-term": "your term is its name",
  name: "similar name",
  description: "similar description",
}

function candidateLine(c: GuardCandidate): string {
  return `${c.id} (${shown(c.term)}; ${MATCH_TEXT[c.match]}: ${shown(c.via.new)} ~ ${shown(c.via.existing)})`
}

function rank(c: GuardCandidate): number {
  return c.match === "attribute" ? 3 : c.match === "name" || c.match === "description" ? 1 : 2
}

function sortCandidates(list: GuardCandidate[]): GuardCandidate[] {
  return list.sort((x, y) => rank(y) - rank(x) || y.score - x.score || (x.id < y.id ? -1 : x.id > y.id ? 1 : 0))
}

function candidateOf(p: Prepared, match: GuardMatch, score: number, via: { new: string; existing: string }): GuardCandidate {
  const unit = p.concept.unit == null || p.concept.unit.trim() === "" ? null : normaliseUnit(p.concept.unit)
  return { id: p.concept.id, term: p.concept.term, unit, description: p.concept.description, match, score, via }
}

// ---- The guard ----

/**
 * Runs spec 3.3 steps 1-5 for one `register` entry against the concepts already registered. `existing` may hold
 * concepts of any entity; only those of the input's entity are compared (spec: "against all concepts of the same
 * entity"), and an entry with the input's own id is an update, not a candidate. Throws `DataToolError` with
 * `DATA_CONCEPT_UNKNOWN`, `DATA_CONCEPT_DUPLICATE`, `DATA_SYNONYM_TAKEN` or `DATA_CONCEPT_SIMILAR`.
 */
/** @internal test seam */
export function guardConcept(input: GuardInput, existing: readonly GuardConcept[], project: ProjectAbbreviations): GuardAccepted {
  const entity = entityOf(input.id)
  const others = existing.filter((c) => c.id !== input.id && entityOf(c.id) === entity).map((c) => prepare(c, project))
  const byId = new Map(others.map((p) => [p.concept.id, p]))
  const me = prepare(input, project)
  const distinctFrom = (input.distinctFrom ?? []).map((d) => ({ concept: d.concept, reason: String(d.reason ?? "").trim() }))

  // a. distinctFrom must name a concept of this entity
  for (const d of distinctFrom) {
    if (!byId.has(d.concept)) {
      throw new DataToolError(
        "DATA_CONCEPT_UNKNOWN",
        `Concept ${input.id}: distinctFrom names ${shown(d.concept)}, which is not a registered concept of entity "${entity}". Name only concepts the refusal listed as candidates.`,
        { concept: d.concept, entity },
      )
    }
  }

  // b. step 2, strict: the attribute names normalise alike (names follow meaning, U12)
  const strict = others
    .filter((p) => p.attrKey === me.attrKey)
    .map((p) => candidateOf(p, "attribute", 1, { new: me.attribute, existing: p.attribute }))
  if (strict.length > 0) {
    const shownList = sortCandidates(strict).slice(0, GUARD_CANDIDATES_MAX)
    throw new DataToolError(
      "DATA_CONCEPT_DUPLICATE",
      `Concept ${input.id} has the same name as ${shownList.map((c) => c.id).join(", ")} after normalising (${shown(me.attrKey)}). Names follow meaning, and distinctFrom cannot separate two concepts whose names normalise alike. Reuse ${shownList[0]!.id} (add your wording as a synonym or map the column to it), or choose a name that says what is different.`,
      { concept: input.id, normalised: me.attrTokens, candidates: shownList, total: strict.length, overridable: false, uncovered: shownList.map((c) => c.id) },
    )
  }

  // c. step 5, strict: one term or synonym names one concept
  const taken: Array<{ synonym: string; concept: string; as: Surface["kind"] }> = []
  for (const s of me.surfaces) {
    for (const p of others) {
      const hit = p.surfaces.find((o) => o.key === s.key)
      if (hit) {
        taken.push({ synonym: s.text, concept: p.concept.id, as: hit.kind })
        break
      }
    }
  }
  if (taken.length > 0) {
    const lines = taken
      .slice(0, GUARD_CANDIDATES_MAX)
      .map((t) => `${shown(t.synonym)} is already the ${t.as} of ${t.concept}`)
      .join("; ")
    throw new DataToolError(
      "DATA_SYNONYM_TAKEN",
      `Concept ${input.id}: ${lines}. One word names one concept: drop it from this concept's term or synonyms, or, if the meaning is the same, reuse ${taken[0]!.concept} instead of registering a new concept.`,
      { concept: input.id, taken },
    )
  }

  // d + e. steps 2 (exact, overridable) and 3 (similar); one candidate per concept, the strongest match
  const best = new Map<string, GuardCandidate>()
  const offer = (c: GuardCandidate) => {
    const prev = best.get(c.id)
    if (!prev || rank(c) > rank(prev) || (rank(c) === rank(prev) && c.score > prev.score)) best.set(c.id, c)
  }
  const myType = typeFamily(input.type)
  for (const p of others) {
    // step 2, exact: the attribute against its term or synonyms, and the reverse
    for (const o of p.surfaces) {
      if (o.key === me.attrKey) offer(candidateOf(p, o.kind, 1, { new: me.attribute, existing: o.text }))
    }
    for (const s of me.surfaces) {
      if (s.key === p.attrKey) {
        offer(candidateOf(p, s.kind === "term" ? "attribute-of-term" : "attribute-of-synonym", 1, { new: s.text, existing: p.attribute }))
      }
    }
    // step 3, similar names: same type family and compatible unit
    if (typeFamily(p.concept.type) === myType && unitsCompatible(input.type, input.unit, p.concept.unit)) {
      const mine = [{ text: me.attribute, tokens: me.attrTokens }, ...me.surfaces]
      const theirs = [{ text: p.attribute, tokens: p.attrTokens }, ...p.surfaces]
      for (const a of mine) {
        for (const b of theirs) {
          if (a.tokens.join(" ") === b.tokens.join(" ")) continue // exact pairs are steps 2 and 5
          const score = nameScore(a.tokens, b.tokens)
          if (score > 0) offer(candidateOf(p, "name", round(score), { new: a.text, existing: b.text }))
        }
      }
    }
    // step 3, similar descriptions: whatever the type
    const ov = overlap(me.description, p.description)
    if (ov >= GUARD_DESCRIPTION_OVERLAP_MIN) {
      offer(candidateOf(p, "description", round(ov), { new: input.description, existing: p.concept.description }))
    }
  }

  // f. step 4: distinctFrom covers every candidate with a reason
  const covered = new Set(distinctFrom.filter((d) => d.reason.length >= DISTINCT_REASON_MIN).map((d) => d.concept))
  const all = sortCandidates([...best.values()])
  const uncovered = all.filter((c) => !covered.has(c.id))
  if (uncovered.length > 0) {
    const exact = uncovered.some((c) => rank(c) === 2)
    const list = uncovered.slice(0, GUARD_CANDIDATES_MAX)
    const first = list[0]!.id
    const short = distinctFrom.filter((d) => d.reason.length < DISTINCT_REASON_MIN && list.some((c) => c.id === d.concept))
    const shortNote =
      short.length > 0 ? ` The reason for ${short.map((d) => d.concept).join(", ")} is under ${DISTINCT_REASON_MIN} characters and does not count.` : ""
    throw new DataToolError(
      exact ? "DATA_CONCEPT_DUPLICATE" : "DATA_CONCEPT_SIMILAR",
      `Concept ${input.id} may mean the same as: ${list.map(candidateLine).join("; ")}${uncovered.length > list.length ? ` (and ${uncovered.length - list.length} more)` : ""}. If it is the same meaning, reuse ${first} (map the column to it, or add your wording as a synonym). If the meaning differs, register again with distinctFrom: [{concept: "${first}", reason: "<what differs, at least ${DISTINCT_REASON_MIN} characters>"}] for every candidate listed; the reason is shown in the glossary.${shortNote}`,
      {
        concept: input.id,
        normalised: me.attrTokens,
        candidates: list,
        total: uncovered.length,
        overridable: true,
        uncovered: list.map((c) => c.id),
      },
    )
  }

  const candidateIds = new Set(all.map((c) => c.id))
  const distinctions = distinctFrom.filter((d) => d.reason.length >= DISTINCT_REASON_MIN)
  const ignoredDistinctions = distinctFrom.filter((d) => d.reason.length < DISTINCT_REASON_MIN && !candidateIds.has(d.concept))
  return {
    id: input.id,
    overridden: all.map((c) => c.id).sort(),
    distinctions,
    ignoredDistinctions,
  }
}

function round(x: number): number {
  return Math.round(x * 1000) / 1000
}

/**
 * Guards a whole `register` array (max 50) in order: an entry accepted earlier in the call counts as existing for the
 * later ones, so two new concepts of one meaning in one call are refused too. The first refusal is thrown; its
 * `details.concept` names the entry.
 */
export function guardConcepts(
  inputs: readonly GuardInput[],
  existing: readonly GuardConcept[],
  project: ProjectAbbreviations,
): GuardAccepted[] {
  const known: GuardConcept[] = [...existing]
  const out: GuardAccepted[] = []
  for (const input of inputs) {
    out.push(guardConcept(input, known, project))
    const at = known.findIndex((c) => c.id === input.id)
    const { distinctFrom: _ignored, ...concept } = input
    if (at >= 0) known[at] = concept
    else known.push(concept)
  }
  return out
}
