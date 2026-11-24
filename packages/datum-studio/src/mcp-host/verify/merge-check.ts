/**
 * Row 44 (Swarm 1.3.7, spec masterplan/01_specs_a_planning.md §4.3 as amended by reconciliation RC-6): merge check.
 *
 * Question answered: after a merge wave (many fragment rows assembled into one Studio document), does every chapter
 * still have its heading and its orientation paragraph, does every figure keep its number and caption, and (on
 * request) are the closing chapters in place? Audit T8 (plan 01_rencana_improvement_1_3_7.md:84): in matang-v2 the
 * merge of 78 fragments broke the title of chapter 5 and lost the orientation paragraphs of chapters 5 and 6.
 *
 * Rules (pure, over the document structure `studio.doc/v1`, contract/types/doc.ts):
 * - MC-1 Every chapter (and annex) has a heading with real text: `title` is an Inline whose visible text, after a
 *        leading chapter number ("5", "5.", "BAB 5", "V") is removed, still holds a letter, holds no line break and
 *        does not start with a Markdown heading marker (`#`, a merge leftover).
 * - MC-2 The first block after each chapter heading is a paragraph: the first `intro` item that is not a layout
 *        primitive (spacer, device) has type `paragraph`. An empty intro with sections means a sub-heading comes
 *        first; an empty chapter has no paragraph at all. Annexes are exempt (an annex may open with its table).
 * - MC-3 Every figure block (chart, diagram, image, symbolSheet) has a number and a caption: `caption.inline`
 *        has visible text, and `caption.label` is absent (the engine numbers it) or holds a digit. When a
 *        `studio.norm` snapshot is given, the snapshot's `numbering[blockId]` also counts as the number.
 * - MC-4 Only when the row `checks` also carry `closing-chapters`: chapters titled `RENCANA IMPLEMENTASI` and
 *        `SPESIFIKASI` (text after a leading chapter number, upper-cased) exist and are the last two chapters
 *        before the annexes (appendices, or trailing chapters titled LAMPIRAN/ANNEX/APPENDIX), in either order.
 *
 * Trigger (RC-6): the done gate of a row bound to a Studio document whose `checks` contain the token `merge-check`
 * (not keyed on kind `synthesis`). This module does not wire itself; row 146 calls it from the update_row done path.
 *
 * Refusal: `CHAPTER_INCOMPLETE` with `details.chapters: [{chapter, rule}]` (store/errors.ts StoreErrorDetails1_3_7).
 * `chapter` is the chapter key ("5"; annex "A") or its 1-based position when no key is set; for a missing closing
 * chapter it is the missing term itself.
 *
 * Document text is untrusted: it is only measured, never echoed into `details`.
 * No I/O, no store, no network: pure functions.
 */
import { StoreError } from "../../store/errors.ts"

/** @internal test seam */
export const MERGE_CHECK_TOKEN = "merge-check" as const
/** @internal test seam */
export const CLOSING_CHAPTERS_TOKEN = "closing-chapters" as const
/** @internal test seam */
export const CLOSING_CHAPTER_TERMS = ["RENCANA IMPLEMENTASI", "SPESIFIKASI"] as const

type MergeCheckRule = "MC-1" | "MC-2" | "MC-3" | "MC-4"
interface MergeCheckFinding {
  chapter: string
  rule: MergeCheckRule
}
interface MergeCheckOptions {
  /** Apply MC-4 (row `checks` contain `closing-chapters`). Default false. */
  closingChapters?: boolean
}
type MergeCheckResult =
  | { ok: true; chapters: [] }
  | { ok: false; code: "CHAPTER_INCOMPLETE"; chapters: MergeCheckFinding[] }

/** Figure block types (contract/enums.ts FIGURE_BLOCK_TYPES). */
const FIGURE_TYPES: ReadonlySet<string> = new Set(["chart", "diagram", "image", "symbolSheet"])
/** Layout primitives that carry no content (contract/enums.ts BLOCK_TYPES, KS-05). */
const LAYOUT_TYPES: ReadonlySet<string> = new Set(["spacer", "device"])
const ANNEX_TITLE_RE = /^(LAMPIRAN|ANNEX|APPENDIX)\b/

// ── Row checks tokens (RC-6) ─────────────────────────────────────────────────────────────────────────────

/** Tokens of a row's free-text `checks` field: split on whitespace, comma, semicolon or bar; lower-cased. */
/** @internal test seam */
export function checksTokens(checks: string | null | undefined): Set<string> {
  if (typeof checks !== "string") return new Set()
  return new Set(
    checks
      .split(/[\s,;|]+/)
      .map((t) => t.trim().toLowerCase())
      .filter((t) => t.length > 0),
  )
}

/** Whether the merge check applies to a row, and whether MC-4 is on. */
export function mergeCheckTrigger(checks: string | null | undefined): { mergeCheck: boolean; closingChapters: boolean } {
  const t = checksTokens(checks)
  return { mergeCheck: t.has(MERGE_CHECK_TOKEN), closingChapters: t.has(CLOSING_CHAPTERS_TOKEN) }
}

// ── Text helpers ─────────────────────────────────────────────────────────────────────────────────────────

/** Visible text of an Inline (`{text}` or `{runs}`); null when the value is not an Inline. */
export function inlineText(v: unknown): string | null {
  if (!v || typeof v !== "object") return null
  const o = v as Record<string, unknown>
  if (typeof o.text === "string") return o.text
  if (Array.isArray(o.runs)) {
    let s = ""
    for (const r of o.runs) {
      if (!r || typeof r !== "object") continue
      const run = r as Record<string, unknown>
      if (typeof run.t === "string") s += run.t
      else if (run.tab === true || run.br !== undefined) s += " "
    }
    return s
  }
  return null
}

/**
 * Removes a leading chapter number: optional "BAB"/"CHAPTER", then an arabic numeral, or a roman numeral that is
 * either after "BAB"/"CHAPTER" or followed by `.`/`:`/`)` (so a title word such as "DI" or "CIVIL" is kept).
 */
function stripChapterNumber(title: string): string {
  const t = title.trim()
  const out = t
    .replace(/^(?:(?:BAB|CHAPTER)\s+)?\d+(?:\.\d+)*(?=[\s.:)\-–—]|$)[\s.:)\-–—]*/i, "")
    .replace(/^(?:BAB|CHAPTER)\s+[IVXLCDM]+(?=[\s.:)\-–—]|$)[\s.:)\-–—]*/i, "")
    .replace(/^[IVXLCDM]+[.:)][\s\-–—]*/i, "")
  return out.trim()
}

/** Upper-cased chapter title with the leading number removed and inner whitespace folded. */
/** @internal test seam */
export function chapterTerm(title: string): string {
  return stripChapterNumber(title).replace(/\s+/g, " ").toUpperCase()
}

function headingBroken(title: unknown): boolean {
  const raw = inlineText(title)
  if (raw === null) return true
  if (/[\r\n]/.test(raw)) return true // a paragraph or a second heading glued into the title
  if (/^\s*#/.test(raw)) return true // Markdown heading marker left by a merge
  return !/\p{L}/u.test(stripChapterNumber(raw))
}

// ── Document access ──────────────────────────────────────────────────────────────────────────────────────

interface DocView {
  chapters: unknown[]
  appendices: unknown[]
  numbering: Record<string, unknown>
}

/** Accepts a `studio.doc/v1` document or a `studio.norm` snapshot (`{doc, numbering}`). */
function docView(input: unknown): DocView {
  const o = input && typeof input === "object" ? (input as Record<string, unknown>) : {}
  const inner = o.doc && typeof o.doc === "object" ? (o.doc as Record<string, unknown>) : o
  const numbering = o.numbering && typeof o.numbering === "object" ? (o.numbering as Record<string, unknown>) : {}
  return {
    chapters: Array.isArray(inner.chapters) ? inner.chapters : [],
    appendices: Array.isArray(inner.appendices) ? inner.appendices : [],
    numbering,
  }
}

function asRecord(v: unknown): Record<string, unknown> {
  return v && typeof v === "object" ? (v as Record<string, unknown>) : {}
}

function chapterId(ch: Record<string, unknown>, index: number): string {
  return typeof ch.key === "string" && ch.key.trim() ? ch.key.trim() : String(index + 1)
}

function blockType(b: unknown): string {
  const t = asRecord(b).type
  return typeof t === "string" ? t : ""
}

/** Every flow item of a chapter in reading order: intro, then each section's blocks. */
function chapterBlocks(ch: Record<string, unknown>): unknown[] {
  const out: unknown[] = []
  if (Array.isArray(ch.intro)) out.push(...ch.intro)
  if (Array.isArray(ch.sections)) {
    for (const s of ch.sections) {
      const blocks = asRecord(s).blocks
      if (Array.isArray(blocks)) out.push(...blocks)
    }
  }
  return out
}

function opensWithParagraph(ch: Record<string, unknown>): boolean {
  const intro = Array.isArray(ch.intro) ? ch.intro : []
  for (const item of intro) {
    const t = blockType(item)
    if (LAYOUT_TYPES.has(t)) continue
    return t === "paragraph" && (inlineText(item) ?? "").trim().length > 0
  }
  return false // empty intro: a sub-heading (or nothing) comes first
}

function figureOrphan(block: Record<string, unknown>, numbering: Record<string, unknown>): boolean {
  const caption = asRecord(block.caption)
  const captionText = inlineText(caption.inline)
  if (captionText === null || captionText.trim().length === 0) return true
  const blockId = typeof block.blockId === "string" ? block.blockId : null
  if (blockId && typeof numbering[blockId] === "string" && /\d/.test(numbering[blockId] as string)) return false
  if (caption.label === undefined) return false // engine numbers it ("Gambar n.m")
  return typeof caption.label !== "string" || !/\d/.test(caption.label)
}

// ── The check ────────────────────────────────────────────────────────────────────────────────────────────

/** Runs MC-1..MC-3 (and MC-4 when `closingChapters`) over a document; findings in document order. */
export function mergeCheck(document: unknown, options: MergeCheckOptions = {}): MergeCheckResult {
  const view = docView(document)
  const findings: MergeCheckFinding[] = []
  const seen = new Set<string>()
  const add = (chapter: string, rule: MergeCheckRule) => {
    const k = `${chapter}\u0000${rule}`
    if (seen.has(k)) return
    seen.add(k)
    findings.push({ chapter, rule })
  }

  const units: Array<{ ch: Record<string, unknown>; id: string; annex: boolean }> = [
    ...view.chapters.map((c, i) => ({ ch: asRecord(c), id: chapterId(asRecord(c), i), annex: false })),
    ...view.appendices.map((c, i) => ({
      ch: asRecord(c),
      id: chapterId(asRecord(c), i).replace(/^\d+$/, (n) => String.fromCharCode(64 + Number(n))),
      annex: true,
    })),
  ]

  for (const { ch, id, annex } of units) {
    if (headingBroken(ch.title)) add(id, "MC-1")
    if (!annex && !opensWithParagraph(ch)) add(id, "MC-2")
    for (const b of chapterBlocks(ch)) {
      const rec = asRecord(b)
      if (FIGURE_TYPES.has(blockType(rec)) && figureOrphan(rec, view.numbering)) add(id, "MC-3")
    }
  }

  if (options.closingChapters) {
    const terms = view.chapters.map((c) => chapterTerm(inlineText(asRecord(c).title) ?? ""))
    let end = terms.length
    while (end > 0 && ANNEX_TITLE_RE.test(terms[end - 1]!)) end--
    const lastTwo = terms.slice(Math.max(0, end - 2), end)
    for (const term of CLOSING_CHAPTER_TERMS) {
      const at = terms.indexOf(term)
      if (at < 0) add(term, "MC-4")
      else if (!lastTwo.includes(term)) add(chapterId(asRecord(view.chapters[at]), at), "MC-4")
    }
  }

  return findings.length === 0 ? { ok: true, chapters: [] } : { ok: false, code: "CHAPTER_INCOMPLETE", chapters: findings }
}

/** The refusal for a failed check, shaped as StoreErrorDetails1_3_7["CHAPTER_INCOMPLETE"]. */
export function chapterIncompleteError(chapters: MergeCheckFinding[]): StoreError {
  const list = chapters.map((f) => `${f.chapter} ${f.rule}`).join(", ")
  return new StoreError("CHAPTER_INCOMPLETE", `merge check failed: ${list}`, {
    chapters: chapters.map((f) => ({ chapter: f.chapter, rule: f.rule })),
  })
}

/** Convenience for the done gate (row 146): throws CHAPTER_INCOMPLETE when the row's checks ask and the document fails. */
/** @internal test seam */
export function assertMergeCheck(document: unknown, checks: string | null | undefined): void {
  const trigger = mergeCheckTrigger(checks)
  if (!trigger.mergeCheck) return
  const r = mergeCheck(document, { closingChapters: trigger.closingChapters })
  if (!r.ok) throw chapterIncompleteError(r.chapters)
}
