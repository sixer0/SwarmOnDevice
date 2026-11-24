/**
 * Swarm 1.3.7 group G row G-7: the project glossary (spec G 3.8; register rev 2 section 6 "Glossary" and "Glossary
 * block", section 4 "glossary RUMAH of an abbreviation", section 8 row G-7; delta abbreviation section 6; security
 * R-G5). No tool of its own: `studio_data_open` (create), `studio_data_concept` and `studio_data_migrate` call
 * `writeGlossary` in the same call after a dictionary change; `studio_data_open` with `glossaryBlock: true` returns
 * `glossaryBlockOf`; `studio_data_check` (G-8) compares a pasted block with `currentGlossary` / `glossaryArti`.
 *
 * File: `<project>/docs/00_register/glossary.md`. First line `GLOSSARY_MARKER`. The text is a pure function of the
 * dictionary tables (`meta_concept`, `meta_synonym`, `meta_concept_distinction`, `meta_mapping` + `meta_dataset`,
 * `meta_abbreviation`): no clock, no counts of values, a code-unit sort, so two renders are byte-identical
 * (acceptance 6). Written atomically: a new temporary file in the same folder (`wx`), fsync, then `rename` over the
 * target. Never written over a file the tools did not write (pattern `handWrittenReadme`,
 * `DS/src/mcp-host/mission/mission-tools.ts:190-207`): a link, a non-file, or a file whose first line is not the
 * marker is refused with `DATA_GLOSSARY_HANDWRITTEN`, and nothing is written.
 *
 * Language (U13): headings, labels and meanings are Indonesian prose; concept ids, tables and columns stay English
 * identifiers. R-G5: every rendered value is put on one line and, when it starts with `=`, `+`, `-` or `@`, gets a
 * leading apostrophe (`escapeCellStart`), in glossary.md and in the block cells, so a value pasted into a
 * spreadsheet or a Studio table never reads as a formula.
 *
 * Block (spec 3.8): a Studio `glossary` table (block type `V/contract/enums.ts:87-99`, section S25 "Glosarium",
 * columns ISTILAH, ARTI, RUMAH, `V/registry/sections.ts:400-412`). ISTILAH = term, ARTI = meaning and unit, RUMAH =
 * concept id; an abbreviation row has RUMAH `abbr:<abbreviation>` and ARTI ending "(singkatan dari <expansion>)"
 * (delta abbreviation 6). The block carries the sha256 of the glossary.md text of the same dictionary state (UTF-8
 * bytes), which G-8 compares for `GLOSSARY_BLOCK_STALE`: in the source line, not in `x` (see `GlossaryTableBlock`).
 */
import { createHash, randomBytes } from "node:crypto"
import { closeSync, constants as fsConstants, fstatSync, fsyncSync, lstatSync, openSync, readSync, renameSync, unlinkSync, writeSync } from "node:fs"
import path from "node:path"
import type { SqliteDb } from "../store/driver-types.ts"
import { DataToolError } from "./codes.ts"
import { ensureDataDir, type DataPath } from "./data-path.ts"

/** Register rev 2 section 6: the first line of a generated glossary. */
/** @internal test seam */
export const GLOSSARY_MARKER = "<!-- swarm:glossary generated; do not edit -->"
/** Register rev 2 section 6: project-relative path (forward slashes, as replies name it). */
export const GLOSSARY_REL = "docs/00_register/glossary.md"
const GLOSSARY_FILE_NAME = "glossary.md"
/** Register rev 2 section 6: the abbreviation section of glossary.md (delta abbreviation 6). */
const GLOSSARY_ABBREVIATION_SECTION = "Singkatan"
/** Register rev 2 section 6 "Glossary block": the Studio block type and its three column heads (S25). */
export const GLOSSARY_BLOCK_TYPE = "glossary"
export const GLOSSARY_BLOCK_HEADS = ["ISTILAH", "ARTI", "RUMAH"] as const
/** Register rev 2 section 6: the `TableBlock.x` key of the block. */
/** @internal test seam */
export const GLOSSARY_BLOCK_X_KEY = "swarm/glossary"
/** Register rev 2 section 4: RUMAH of an abbreviation row. */
export const GLOSSARY_ABBREVIATION_RUMAH_PREFIX = "abbr:"

// ---- R-G5 and one-line text ----

/** Characters that make a spreadsheet or table cell read as a formula when they come first (R-G5). */
const FORMULA_START = /^[=+\-@]/

/** R-G5: a value starting with `= + - @` gets a leading apostrophe; anything else is returned unchanged. */
/** @internal test seam */
export function escapeCellStart(value: string): string {
  return FORMULA_START.test(value) ? `'${value}` : value
}

/** One line (every whitespace run, newlines included, becomes one space; trimmed), then R-G5. */
function glossaryText(value: string | null | undefined): string {
  return escapeCellStart(String(value ?? "").replace(/\s+/g, " ").trim())
}

/** A Markdown table cell: one line, R-G5, `|` escaped so a value cannot open a column. */
function mdCell(value: string | null | undefined): string {
  return glossaryText(value).replace(/\\/g, "\\\\").replace(/\|/g, "\\|")
}

/** Code-unit order: no locale, so the same bytes on every machine. */
function cmp(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0
}

// ---- model ----

interface GlossaryDistinction {
  /** The other concept id. */
  concept: string
  reason: string
}

interface GlossaryConcept {
  id: string
  term: string
  type: string
  unit: string | null
  description: string
  synonyms: string[]
  distinctFrom: GlossaryDistinction[]
  /** Where the concept is stored and read from: `ent_<entity>.<attribute>` or `attr_value`, plus mapped raw columns. */
  usedIn: string[]
}

interface GlossaryAbbreviation {
  abbreviation: string
  expansion: string
  description: string
  mission: string
  decisionId: string
  decisionBy: string
}

interface GlossaryModel {
  /** Sorted by term (code-unit order of the lower-case term, then the term, then the id). */
  concepts: GlossaryConcept[]
  /** Sorted by abbreviation. */
  abbreviations: GlossaryAbbreviation[]
}

function termKey(c: { term: string; id: string }): [string, string, string] {
  return [c.term.toLowerCase(), c.term, c.id]
}

function byTerm(a: GlossaryConcept, b: GlossaryConcept): number {
  const ka = termKey(a)
  const kb = termKey(b)
  return cmp(ka[0], kb[0]) || cmp(ka[1], kb[1]) || cmp(ka[2], kb[2])
}

const str = (v: unknown): string => (typeof v === "string" ? v : v === null || v === undefined ? "" : String(v))

/** Reads the dictionary (active concepts only) from a migrated data file (D0001). Read-only. */
/** @internal test seam */
export function readGlossaryModel(db: SqliteDb): GlossaryModel {
  const conceptRows = db.all<Record<string, unknown>>(
    `SELECT "id", "entity", "attribute", "term", "type", "unit", "description", "promoted" FROM "meta_concept" WHERE "status" = 'active'`,
  )
  const byId = new Map<string, GlossaryConcept & { entity: string; attribute: string; promoted: boolean }>()
  for (const r of conceptRows) {
    byId.set(str(r.id), {
      id: str(r.id),
      entity: str(r.entity),
      attribute: str(r.attribute),
      term: str(r.term),
      type: str(r.type),
      unit: r.unit === null || r.unit === undefined || r.unit === "" ? null : str(r.unit),
      description: str(r.description),
      promoted: Number(r.promoted) === 1,
      synonyms: [],
      distinctFrom: [],
      usedIn: [],
    })
  }
  for (const r of db.all<Record<string, unknown>>(`SELECT "concept_id", "synonym" FROM "meta_synonym"`)) {
    byId.get(str(r.concept_id))?.synonyms.push(str(r.synonym))
  }
  for (const r of db.all<Record<string, unknown>>(`SELECT "concept_id", "distinct_from", "reason" FROM "meta_concept_distinction"`)) {
    byId.get(str(r.concept_id))?.distinctFrom.push({ concept: str(r.distinct_from), reason: str(r.reason) })
  }
  const entityTables = new Set(
    db.all<Record<string, unknown>>(`SELECT "name" FROM "meta_table" WHERE "kind" = 'entity' AND "status" = 'active'`).map((r) => str(r.name)),
  )
  const mapped = new Map<string, Set<string>>()
  for (const r of db.all<Record<string, unknown>>(
    `SELECT m."concept_id" AS "concept_id", d."table_name" AS "table_name", m."column_name" AS "column_name"
       FROM "meta_mapping" m JOIN "meta_dataset" d ON d."name" = m."dataset"
      WHERE m."status" = 'active' AND d."status" = 'active'`,
  )) {
    const id = str(r.concept_id)
    if (!byId.has(id)) continue
    let set = mapped.get(id)
    if (!set) mapped.set(id, (set = new Set()))
    set.add(`${str(r.table_name)}.${str(r.column_name)}`)
  }
  const concepts: GlossaryConcept[] = []
  for (const c of byId.values()) {
    const table = `ent_${c.entity}`
    const home = c.promoted && entityTables.has(table) ? `${table}.${c.attribute}` : "attr_value"
    const raw = [...(mapped.get(c.id) ?? [])].sort(cmp)
    concepts.push({
      id: c.id,
      term: c.term,
      type: c.type,
      unit: c.unit,
      description: c.description,
      synonyms: [...new Set(c.synonyms)].sort(cmp),
      distinctFrom: c.distinctFrom.sort((a, b) => cmp(a.concept, b.concept) || cmp(a.reason, b.reason)),
      usedIn: [home, ...raw],
    })
  }
  concepts.sort(byTerm)
  const abbreviations = db
    .all<Record<string, unknown>>(
      `SELECT "abbreviation", "expansion", "description", "mission", "decision_id", "decision_by" FROM "meta_abbreviation"`,
    )
    .map((r) => ({
      abbreviation: str(r.abbreviation),
      expansion: str(r.expansion),
      description: str(r.description),
      mission: str(r.mission),
      decisionId: str(r.decision_id),
      decisionBy: str(r.decision_by),
    }))
    .sort((a, b) => cmp(a.abbreviation, b.abbreviation))
  return { concepts, abbreviations }
}

// ---- render ----

/** ARTI of a concept row: meaning, plus the unit when there is one. G-8 compares a pasted ARTI with this. */
export function glossaryArti(c: Pick<GlossaryConcept, "description" | "unit">): string {
  const desc = String(c.description ?? "").replace(/\s+/g, " ").trim()
  return glossaryText(c.unit ? `${desc} (satuan: ${c.unit})` : desc)
}

/** ARTI of an abbreviation row (delta abbreviation 6). */
export function glossaryAbbreviationArti(a: Pick<GlossaryAbbreviation, "description" | "expansion">): string {
  const desc = String(a.description ?? "").replace(/\s+/g, " ").trim()
  return glossaryText(`${desc} (singkatan dari ${String(a.expansion ?? "").replace(/\s+/g, " ").trim()})`)
}

/** "orang" for a decision of the person (`user`), "agen" for a controller decision (delta abbreviation 6). */
function decidedBy(by: string): string {
  return by === "user" ? "orang" : "agen"
}

/** glossary.md for a model: deterministic text, `\n` line ends, one trailing newline. */
/** @internal test seam */
export function renderGlossaryMarkdown(model: GlossaryModel): string {
  const out: string[] = [
    GLOSSARY_MARKER,
    "# Glosarium proyek",
    "",
    "Berkas ini dibuat oleh alat data dari kamus makna basis data proyek (docs/00_register/data/project.sqlite) setiap kali kamus berubah. Jangan diubah dengan tangan: ubah kamus lewat studio_data_concept, glosarium ditulis ulang pada panggilan yang sama.",
    "",
    `Jumlah istilah: ${model.concepts.length}. Jumlah singkatan proyek: ${model.abbreviations.length}.`,
    "",
    "## Istilah",
    "",
  ]
  if (model.concepts.length === 0) out.push("Belum ada istilah.", "")
  for (const c of model.concepts) {
    out.push(`### ${glossaryText(c.term)}`, "")
    out.push(`- Konsep: \`${c.id}\``)
    out.push(`- Arti: ${glossaryText(c.description)}`)
    out.push(`- Tipe: ${glossaryText(c.type)}${c.unit ? `; satuan: ${glossaryText(c.unit)}` : ""}`)
    out.push(`- Sinonim: ${c.synonyms.length ? c.synonyms.map(glossaryText).join("; ") : "-"}`)
    if (c.distinctFrom.length === 0) out.push("- Berbeda dari: -")
    else {
      out.push("- Berbeda dari:")
      for (const d of c.distinctFrom) out.push(`  - \`${d.concept}\`: ${glossaryText(d.reason)}`)
    }
    out.push(`- Dipakai di: ${c.usedIn.map((u) => `\`${u}\``).join("; ")}`, "")
  }
  out.push(`## ${GLOSSARY_ABBREVIATION_SECTION}`, "")
  if (model.abbreviations.length === 0) out.push("Belum ada singkatan proyek. Singkatan rilis (id, ref, url, qty, dan seterusnya) ada di skill database-standard.", "")
  else {
    out.push("| Singkatan | Kepanjangan | Keterangan | Keputusan |", "|---|---|---|---|")
    for (const a of model.abbreviations) {
      out.push(
        `| ${mdCell(a.abbreviation)} | ${mdCell(a.expansion)} | ${mdCell(a.description)} | ${mdCell(`keputusan ${a.mission} ${a.decisionId} (${decidedBy(a.decisionBy)})`)} |`,
      )
    }
    out.push("")
  }
  return out.join("\n")
}

function glossarySha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex")
}

export interface CurrentGlossary {
  model: GlossaryModel
  text: string
  sha256: string
}

/** The glossary of the current dictionary state (what glossary.md holds after the last write). */
export function currentGlossary(db: SqliteDb): CurrentGlossary {
  const model = readGlossaryModel(db)
  const text = renderGlossaryMarkdown(model)
  return { model, text, sha256: glossarySha256(text) }
}

// ---- block ----

interface GlossaryBlockCell {
  text: string
}

/**
 * A `studio.chapter/v2` / `studio.slot/v2` table block (`TableV2`, `V/contract/types/v2/doc.ts:87-95`). It has no `x`:
 * the v2 schema refuses `x` on a block (`V/contract/schema/v2/common.schema.ts:186-199`, `additionalProperties:
 * false`; ajv issue "x hanya di tingkat dokumen", checkId V1_FIELD, probed in G-7). The glossary sha256 therefore
 * rides in the source line, which survives the paste and the render: "... glossary.md, sha256 <16 hex>." (ISSUE
 * G-7-1 in the row note; register 6 names `x`). `glossaryBlockSha` reads either form.
 */
interface GlossaryTableBlock {
  [key: string]: unknown
  type: typeof GLOSSARY_BLOCK_TYPE
  columns: Array<{ role: "text" | "id" }>
  rows: Array<{ kind?: "header"; cells: GlossaryBlockCell[] }>
  caption: { text: string }
  source: { text: string }
}

/** Hex digits of the glossary sha256 printed in the block's source line (as the register's `#<16 hex>` tokens). */
const GLOSSARY_BLOCK_SHA_HEX = 16
const SOURCE_SHA = /sha256 ([0-9a-f]{16,64})\.?\s*$/

/**
 * The glossary sha256 a pasted block carries: `x["swarm/glossary"].sha256` (register 6 form, accepted when a v1
 * document kept it) or the hex in the source line. Null when neither is there. G-8 compares it as a prefix of the
 * current glossary sha256 (`GLOSSARY_BLOCK_STALE` when it is not one).
 */
export function glossaryBlockSha(block: unknown): string | null {
  if (!block || typeof block !== "object") return null
  const b = block as { x?: unknown; source?: unknown }
  const fromX = (b.x as Record<string, { sha256?: unknown } | undefined> | undefined)?.[GLOSSARY_BLOCK_X_KEY]?.sha256
  if (typeof fromX === "string" && /^[0-9a-f]{64}$/.test(fromX)) return fromX
  const src = b.source as { text?: unknown; runs?: Array<{ text?: unknown }> } | undefined
  const text = typeof src?.text === "string" ? src.text : Array.isArray(src?.runs) ? src.runs.map((r) => (typeof r?.text === "string" ? r.text : "")).join("") : ""
  return SOURCE_SHA.exec(text)?.[1] ?? null
}

/** The Studio `glossary` table block of a model; `sha256` is the glossary.md text of the same model. */
function buildGlossaryBlock(model: GlossaryModel, sha256: string): GlossaryTableBlock {
  const rows: GlossaryTableBlock["rows"] = [{ kind: "header", cells: GLOSSARY_BLOCK_HEADS.map((h) => ({ text: h })) }]
  for (const c of model.concepts) rows.push({ cells: [{ text: glossaryText(c.term) }, { text: glossaryArti(c) }, { text: c.id }] })
  for (const a of model.abbreviations) {
    rows.push({
      cells: [{ text: glossaryText(a.abbreviation) }, { text: glossaryAbbreviationArti(a) }, { text: `${GLOSSARY_ABBREVIATION_RUMAH_PREFIX}${a.abbreviation}` }],
    })
  }
  return {
    type: GLOSSARY_BLOCK_TYPE,
    columns: [{ role: "text" }, { role: "text" }, { role: "id" }],
    rows,
    caption: { text: "Glosarium proyek." },
    source: { text: `Sumber: kamus makna basis data proyek, ${GLOSSARY_REL}, sha256 ${sha256.slice(0, GLOSSARY_BLOCK_SHA_HEX)}.` },
  }
}

/** `studio_data_open` with `glossaryBlock: true`: the block of the current dictionary state. */
export function glossaryBlockOf(db: SqliteDb): GlossaryTableBlock {
  const g = currentGlossary(db)
  return buildGlossaryBlock(g.model, g.sha256)
}

// ---- file ----

/** `<project>/docs/00_register/glossary.md` (the data folder's parent; real folders checked by `ensureDataDir`). */
/** @internal test seam */
export function glossaryFilePath(p: DataPath): string {
  return path.join(path.dirname(p.dir), GLOSSARY_FILE_NAME)
}

function handWritten(file: string, found: string): DataToolError {
  return new DataToolError(
    "DATA_GLOSSARY_HANDWRITTEN",
    `${GLOSSARY_REL} was not written by the data tools (${found}); it is never overwritten. Tell the person: the file must be moved away or removed by them before the glossary can be generated. Do not add the marker line "${GLOSSARY_MARKER}" and do not delete the file yourself.`,
    { path: GLOSSARY_REL },
  )
}

const O_NOFOLLOW = (fsConstants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0

/**
 * The current file's text when it is ours; null when absent. Throws `DATA_GLOSSARY_HANDWRITTEN` for a link, a
 * non-file, or a first line that is not the marker.
 */
function readOwnedGlossary(file: string): string | null {
  const st = lstatSync(file, { throwIfNoEntry: false })
  if (!st) return null
  if (st.isSymbolicLink()) throw handWritten(file, "it is a link")
  if (!st.isFile()) throw handWritten(file, "it is not a regular file")
  let fd: number
  try {
    fd = openSync(file, fsConstants.O_RDONLY | O_NOFOLLOW)
  } catch (e) {
    if ((e as { code?: string }).code === "ELOOP") throw handWritten(file, "it is a link")
    throw e
  }
  try {
    const fst = fstatSync(fd)
    if (!fst.isFile()) throw handWritten(file, "it is not a regular file")
    const buf = Buffer.alloc(fst.size)
    let off = 0
    while (off < buf.length) {
      const n = readSync(fd, buf, off, buf.length - off, off)
      if (n <= 0) break
      off += n
    }
    const text = buf.subarray(0, off).toString("utf8")
    if (text.split("\n", 1)[0] !== GLOSSARY_MARKER) throw handWritten(file, "its first line is not the generated marker")
    return text
  } finally {
    closeSync(fd)
  }
}

interface GlossaryWriteResult {
  /** Project-relative, as the replies name it. */
  path: typeof GLOSSARY_REL
  /** Number of concepts (the reply's "N terms"). */
  terms: number
  abbreviations: number
  sha256: string
  bytes: number
  /** False when the file already held exactly this text (no write, same bytes). */
  written: boolean
}

/**
 * Renders the glossary of the current dictionary and writes it atomically. Call inside the data write queue, after
 * the dictionary change has committed. Refuses `DATA_GLOSSARY_HANDWRITTEN` before anything is written.
 */
export function writeGlossary(p: DataPath, db: SqliteDb): GlossaryWriteResult {
  const dir = path.dirname(ensureDataDir(p))
  const file = path.join(dir, GLOSSARY_FILE_NAME)
  const g = currentGlossary(db)
  const bytes = Buffer.byteLength(g.text, "utf8")
  const base = { path: GLOSSARY_REL, terms: g.model.concepts.length, abbreviations: g.model.abbreviations.length, sha256: g.sha256, bytes } as const
  const existing = readOwnedGlossary(file)
  if (existing === g.text) return { ...base, written: false }
  const tmp = path.join(dir, `.${GLOSSARY_FILE_NAME}.${randomBytes(8).toString("hex")}.tmp`)
  const fd = openSync(tmp, "wx", 0o644)
  let moved = false
  try {
    try {
      const buf = Buffer.from(g.text, "utf8")
      let off = 0
      while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off)
      fsyncSync(fd)
    } finally {
      closeSync(fd)
    }
    // Re-check just before the rename: a file put there since the first check is still never replaced.
    readOwnedGlossary(file)
    renameSync(tmp, file)
    moved = true
  } finally {
    if (!moved) {
      try {
        unlinkSync(tmp)
      } catch {
        // the temporary file is already gone
      }
    }
  }
  return { ...base, written: true }
}
