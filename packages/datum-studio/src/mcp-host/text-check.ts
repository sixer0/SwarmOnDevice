/**
 * Swarm 1.3.5 row CS-7c (U10, C33; spec 03_comm_spec §4.3, §4.5; register §13.1): the host tool `studio_text_check`.
 *
 * Checks a free text (a chat reply, a brief report, a paragraph) against Studio's prose rules for Indonesian or English.
 * Read only: no store, no file, no network. Nothing is stored, and the text never reaches a log line.
 *
 * Text model (spec §4.5): blank lines separate paragraphs; `#` lines are headings; `-`, `*`, `•`, `1.` lines are list
 * items; `>` lines are quotes (not prose); fenced code is skipped; pipe tables are skipped except for the number classes
 * of C-33. This is the same model as the fixture harness of CS-7a (`test/c-comm-lint/fixture-doc.ts`).
 *
 * Rules (`rulesRun`):
 * - mode `doc`: the group-C scanners that need only prose, C-26b, C-26c, C-31, C-35, C-36, C-37, C-SG-L2-09,
 *   C-SG-L2-04 (and C-20, C-34 for ID only), run on a snapshot built from the text model; the five
 *   ported rules C-30, C-A4, C-16.6, C-33, C-38 through their pure cores (exact offsets); the DATUM-03 em dash scan.
 * - mode `chat`: C-CHAT-01..06 (below, tool-only ids, never registry rows) plus C-30, C-A4, C-16.6, C-33 and C-35.
 * Parameters are the catalogue defaults (`PARAMS_GOVERNANCE_LANGUAGE`). A finding is advice, never a gate.
 *
 * Findings: `{rule, start, end, line, message}`, `start`/`end` UTF-16 offsets into `text`, `line` 1-based. A scanner
 * finding that names a block points at that block; one about the whole text points at the prose it measured. At most
 * TEXT_CHECK_FINDINGS_MAX findings are returned (`truncated: true` beyond). Messages may quote the text, so the reply
 * carries them inside the untrusted-data block (as doc-tools.ts does) and the log line never carries them.
 *
 * Logging: one line per call to `appendJsonlDaily("mcp-host", "datum-studio-text-check", …)` with mode, language,
 * bytes, findingsTotal, perRule, durationMs and outcome. Never the text, an excerpt or a message (AC-TXT-4).
 */
import { Buffer } from "node:buffer"
import { randomUUID } from "node:crypto"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { tok, untrustedBlock } from "../../vendor/scripts/studio/mcp/tool-kit"
import { appendJsonlDaily } from "../../vendor/src/lib/studio/http/jsonl"
import { buildContext, ID_ONLY_CHECKS, LANGUAGE_SCANNERS } from "../../vendor/src/lib/studio/engine/lint/language/checks"
import { extractLayers } from "../../vendor/src/lib/studio/engine/lint/language/prose"
import type { LintIssue } from "../../vendor/src/lib/studio/contract"
import { findSchemaIdentifiers } from "../../vendor/src/lib/studio/engine/lint/language/comm-kitchen"
import { findLexiconHits } from "../../vendor/src/lib/studio/engine/lint/language/comm-lexicon"
import { findNumberFormats } from "../../vendor/src/lib/studio/engine/lint/language/comm-numbers"
import { numberParam } from "../../vendor/src/lib/studio/engine/lint/language/params"
import { findLongSentences, meanSentenceLength, sentenceSpans } from "../../vendor/src/lib/studio/engine/lint/language/sentence-length"
import { countWords } from "../../vendor/src/lib/studio/engine/lint/language/tokenize"
import { emDashLimits, emDashRate } from "../../vendor/src/lib/studio/engine/lint/scan/checks"
import type { HostToolExtension } from "./tool-table.ts"

/** @internal test seam */
export const TEXT_CHECK_TOOL = "studio_text_check"
/** Register §13.1: UTF-8 bytes of `text`. */
/** @internal test seam */
export const TEXT_CHECK_MAX_BYTES = 65_536
/** Register §13.1: findings per reply; then `truncated: true`. */
/** @internal test seam */
export const TEXT_CHECK_FINDINGS_MAX = 200

const SOURCE = "datum-studio-host.text-check"
const KEYS: ReadonlySet<string> = new Set(["text", "language", "mode"])

/** Shipped description (spec §4.5, register §13.1). */
const TEXT_CHECK_DESCRIPTION =
  "Check a free text, such as a chat reply, a brief report or a paragraph, against Studio's prose rules for Indonesian or English. Read only; nothing is stored. Give text, language ID or EN, and mode doc or chat. Returns findings with the rule id, the place in the text and a message. A finding is advice, never a gate."

// The host tools/list has a byte pin (rel129-a13), so the schema stays bare; the values are checked in validate().
const INPUT_SCHEMA: Record<string, unknown> = {
  type: "object",
  properties: { text: { type: "string" }, language: { type: "string" }, mode: { type: "string" } },
  required: ["text", "language", "mode"],
  additionalProperties: false,
}

type Lang = "ID" | "EN"
type Mode = "doc" | "chat"
type Rec = Record<string, unknown>
type TextCheckLog = (level: "info" | "warn" | "error", source: string, message: string, context?: Rec) => void

interface Finding {
  rule: string
  start: number
  end: number
  line: number
  message: string
}

interface TextCheckResult {
  ok: true
  tool: string
  mode: Mode
  language: Lang
  counts: { words: number; sentences: number; paragraphs: number }
  findings: Finding[]
  findingsTotal: number
  truncated: boolean
  rulesRun: string[]
  rulesNotRun: Array<{ rule: string; reason: string }>
  /** Findings per rule id, counted before the cap. */
  perRule: Record<string, number>
}

/** Group-C scanners run on a snapshot (they have no offset core); spec §4.5 and §4.3. */
const DOC_SCANNED = ["C-26b", "C-26c", "C-31", "C-35", "C-36", "C-37", "C-SG-L2-09", "C-SG-L2-04", "C-20", "C-34"]
const CHAT_SCANNED = ["C-35"]
const CHAT_RULES = ["C-CHAT-01", "C-CHAT-02", "C-CHAT-03", "C-CHAT-04", "C-CHAT-05", "C-CHAT-06"]

// ── Chat thresholds (spec §4.3; gspidlint I-01/I-09 chat, gspenglint CR-13, CR-16, CR-17) ──────────────────────
/** C-CHAT-03: a heading is too much shape in a reply of this many words or fewer (I-43, CR-17). */
const CHAT_HEADING_MAX_WORDS = 250
/** C-CHAT-03: more bold spans than this (CR-17). */
const CHAT_BOLD_MAX = 4
/** C-CHAT-03: this many bold labels (`**X:**`) or more (I-43). */
const CHAT_BOLD_LABELS_MIN = 2
/** C-CHAT-04: mean words per sentence (I-01 chat, CR-13). */
const CHAT_MEAN_WORDS_MAX = 18
/** C-CHAT-04: a long sentence has more words than this (CR-13). */
const CHAT_LONG_SENTENCE_WORDS = 25
/** C-CHAT-04: share of long sentences allowed (10 %; one allowed under 10 sentences). */
const CHAT_LONG_SHARE_MAX = 0.1
const CHAT_LONG_SMALL_REPLY = 10
/** C-CHAT-04: a paragraph has at most this many sentences and words (I-09 chat, CR-16). */
const CHAT_PARAGRAPH_SENTENCES_MAX = 4
const CHAT_PARAGRAPH_WORDS_MAX = 70
/** C-CHAT-05: more than this many dashes (em dash or spaced en dash) in prose (I-05 chat, CR-15). */
const CHAT_DASHES_MAX = 1

const NB = "(?![\\p{L}\\p{N}])"
/** C-CHAT-01 (I-41; CR-03, CR-07): pleasantry, praise, warm-up or a restated question at the start of the reply. */
const OPENERS: Readonly<Record<Lang, RegExp>> = {
  ID: new RegExp(
    `^(?:(?:tentu|baik|oke|ok|siap)(?:\\s+saja)?\\s*[,.!]|tentu saja${NB}|berikut (?:ini )?adalah${NB}|pertanyaan (?:yang )?(?:bagus|menarik)${NB}|(?:bapak|ibu|anda) benar${NB}|(?:bapak|ibu|anda) (?:bertanya|menanyakan)${NB})`,
    "iu",
  ),
  EN: new RegExp(
    `^(?:(?:certainly|absolutely|sure|okay|ok|well|great|of course)\\s*[,.!]|(?:great|good|excellent) question${NB}|let me${NB}|here(?:'s|’s| is| are)${NB}|you(?:'re|’re| are) (?:right|correct)${NB}|you (?:asked|are asking|’re asking|'re asking)${NB})`,
    "iu",
  ),
}
/** C-CHAT-02 (I-42; CR-05): closing pleasantry anywhere in the last sentence, or a recap word that opens it. */
const CLOSERS: Readonly<Record<Lang, { anywhere: RegExp; start: RegExp }>> = {
  ID: {
    anywhere: new RegExp(`(?<![\\p{L}\\p{N}])(?:semoga (?:ini |jawaban ini |penjelasan ini )?membantu|jangan ragu|silakan hubungi|(?:bila|jika|apabila) ada pertanyaan)${NB}`, "iu"),
    start: new RegExp(`^(?:demikian|kesimpulannya|singkatnya)${NB}`, "iu"),
  },
  EN: {
    anywhere: new RegExp(`(?<![\\p{L}\\p{N}])(?:hope (?:this|that|it) helps|let me know if|feel free)${NB}`, "iu"),
    start: new RegExp(`^(?:in summary|overall|to sum up|in conclusion)${NB}`, "iu"),
  },
}
const LEAD_MARKUP = /^[\s*_"'“‘(\[]*/u
const BOLD_RE = /\*\*(?=\S)([^*\n]+?)\*\*|__(?=\S)([^_\n]+?)__/gu
const BOLD_LABEL_RE = /\*\*[^*\n]{1,60}?:\*\*|\*\*[^*\n]{1,60}?\*\*:|__[^_\n]{1,60}?:__/gu
const DASH_RE = /—|(?<=\s)–(?=\s)/gu
const EMOJI_RE = /\p{Extended_Pictographic}/gu
const NOT_EMOJI: ReadonlySet<string> = new Set(["©", "®", "™"])
const CODE_SPAN_RE = /`[^`\n]*`/gu

// ── Text model ─────────────────────────────────────────────────────────────

type BlockKind = "paragraph" | "heading" | "list" | "table"

interface Span {
  start: number
  end: number
}

interface Block extends Span {
  kind: BlockKind
  line: number
  /** List: one span per item (the text after the marker). */
  items: Span[]
  numbered: boolean
}

const LIST_RE = /^(\s*(?:[-*•]|\d{1,3}[.)])\s+)(.*)$/u
const TABLE_RE = /^\s*\|.*\|\s*$/u
const HEADING_RE = /^(\s*#{1,6}\s+)(.*)$/u

interface Line extends Span {
  no: number
  body: string
}

function splitLines(text: string): Line[] {
  const out: Line[] = []
  let start = 0
  let no = 1
  while (start <= text.length) {
    const nl = text.indexOf("\n", start)
    const end0 = nl === -1 ? text.length : nl
    const end = end0 > start && text.charCodeAt(end0 - 1) === 13 ? end0 - 1 : end0
    out.push({ start, end, no, body: text.slice(start, end) })
    if (nl === -1) break
    start = nl + 1
    no += 1
  }
  return out
}

function parse(text: string): Block[] {
  const blocks: Block[] = []
  let cur: Block | null = null
  let fenced = false
  const flush = () => {
    if (cur) blocks.push(cur)
    cur = null
  }
  const open = (kind: BlockKind, l: Line): Block => {
    flush()
    const b: Block = { kind, start: l.start, end: l.end, line: l.no, items: [], numbered: false }
    cur = b
    return b
  }
  for (const l of splitLines(text)) {
    if (/^\s*(```|~~~)/u.test(l.body)) {
      flush()
      fenced = !fenced
      continue
    }
    if (fenced) continue
    if (l.body.trim() === "" || /^\s*>/u.test(l.body)) {
      flush()
      continue
    }
    const h = HEADING_RE.exec(l.body)
    if (h) {
      const b = open("heading", l)
      b.start = l.start + h[1].length
      flush()
      continue
    }
    const c = cur as Block | null
    if (TABLE_RE.test(l.body)) {
      if (c?.kind === "table") c.end = l.end
      else open("table", l)
      continue
    }
    const li = LIST_RE.exec(l.body)
    if (li) {
      const b = c?.kind === "list" ? c : open("list", l)
      b.end = l.end
      b.items.push({ start: l.start + li[1].length, end: l.end })
      if (/\d/u.test(li[1])) b.numbered = true
      continue
    }
    if (c?.kind === "paragraph") {
      c.end = l.end
      continue
    }
    const lead = l.body.length - l.body.trimStart().length
    const b = open("paragraph", l)
    b.start = l.start + lead
  }
  flush()
  return blocks
}

// ── Checking ───────────────────────────────────────────────────────────────

/** The check itself (no I/O); `text` is valid (1..TEXT_CHECK_MAX_BYTES bytes), language and mode known. */
/** @internal test seam */
export function checkText(text: string, language: Lang, mode: Mode): TextCheckResult {
  const blocks = parse(text)
  const paragraphs = blocks.filter((b) => b.kind === "paragraph")
  const items = blocks.filter((b) => b.kind === "list").flatMap((b) => b.items)
  const tables = blocks.filter((b) => b.kind === "table")
  const headings = blocks.filter((b) => b.kind === "heading")
  const lineStarts = splitLines(text).map((l) => l.start)
  const lineOf = (pos: number): number => {
    let lo = 0
    let hi = lineStarts.length - 1
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1
      if (lineStarts[mid] <= pos) lo = mid
      else hi = mid - 1
    }
    return lo + 1
  }
  const found: Finding[] = []
  const add = (rule: string, start: number, end: number, message: string) => found.push({ rule, start, end, line: lineOf(start), message })
  const slice = (s: Span) => text.slice(s.start, s.end)
  const proseSpan: Span = paragraphs.length ? { start: paragraphs[0].start, end: paragraphs[paragraphs.length - 1].end } : { start: 0, end: text.length }

  // Ported rules through their pure cores: prose paragraphs (C-30, C-A4, C-16.6, C-38), all text and tables (C-33).
  const c30Max = numberParam({}, "threshold.schemaIdentifiersInProse.max")
  const c30 = paragraphs.flatMap((p) => findSchemaIdentifiers(slice(p)).map((h) => ({ ...h, start: h.start + p.start, end: h.end + p.start })))
  if (c30.length > c30Max) for (const h of c30) add("C-30", h.start, h.end, h.message)
  for (const rule of ["C-A4", "C-16.6"] as const) {
    for (const p of paragraphs) for (const h of findLexiconHits(slice(p), language, rule)) add(rule, h.start + p.start, h.end + p.start, h.message)
  }
  numberRule(text, [...paragraphs, ...items, ...tables], language, add)
  if (mode === "doc") {
    for (const p of paragraphs) for (const h of findLongSentences(slice(p), language)) add("C-38", h.start + p.start, h.end + p.start, h.message)
    const mean = meanSentenceLength(paragraphs.map(slice))
    if (mean.over && mean.message) add("C-38", proseSpan.start, proseSpan.end, mean.message)
    dashRule(text, paragraphs, items, headings, add)
  }

  // Scanner rules: this mode's scanners on a snapshot of the text model.
  const scanned = mode === "doc" ? DOC_SCANNED : CHAT_SCANNED
  const rulesNotRun: Array<{ rule: string; reason: string }> = []
  const byLine = new Map(blocks.map((b) => [`baris ${b.line}`, b]))
  for (const issue of scanIssues(snapshotOf(text, blocks, language), scanned, language)) {
    if (issue.status === "NOT_RUN") {
      rulesNotRun.push({ rule: issue.checkId, reason: issue.detail ?? "not run" })
      continue
    }
    if (issue.status === "PASS") continue
    const at = (issue.address ? byLine.get(issue.address) : undefined) ?? byLine.get(/baris \d+/u.exec(issue.detail ?? "")?.[0] ?? "") ?? proseSpan
    add(issue.checkId, at.start, at.end, issue.detail ?? issue.checkId)
  }
  if (mode === "chat") chatRules(text, blocks, paragraphs, items, language, add)

  const notRun = new Set(rulesNotRun.map((r) => r.rule))
  const rulesRun = [...(mode === "doc" ? ["C-30", "C-A4", "C-16.6", "C-33", "C-38", "DATUM-03"] : ["C-30", "C-A4", "C-16.6", "C-33", ...CHAT_RULES]), ...scanned.filter((id) => !notRun.has(id))]
  found.sort((a, b) => a.start - b.start || a.end - b.end || a.rule.localeCompare(b.rule))
  const sentences = paragraphs.reduce((n, p) => n + sentenceSpans(slice(p)).length, 0)
  const words = [...paragraphs, ...items].reduce((n, s) => n + countWords(slice(s)), 0)
  const perRule: Record<string, number> = {}
  for (const f of found) perRule[f.rule] = (perRule[f.rule] ?? 0) + 1
  return {
    ok: true,
    tool: TEXT_CHECK_TOOL,
    mode,
    language,
    counts: { words, sentences, paragraphs: paragraphs.length },
    findings: found.slice(0, TEXT_CHECK_FINDINGS_MAX),
    findingsTotal: found.length,
    truncated: found.length > TEXT_CHECK_FINDINGS_MAX,
    rulesRun,
    rulesNotRun,
    perRule,
  }
}

type Add = (rule: string, start: number, end: number, message: string) => void

/** C-33: a class with more than the allowed variants (each variant at its first place) and every wrong form. */
function numberRule(text: string, spans: Span[], language: Lang, add: Add): void {
  const max = numberParam({}, "threshold.spellingVariantsPerValueClass.max")
  const firsts = new Map<string, Map<string, Span>>()
  for (const s of spans) {
    for (const h of findNumberFormats(text.slice(s.start, s.end), language)) {
      const at = { start: h.start + s.start, end: h.end + s.start }
      if (h.wrong) add("C-33", at.start, at.end, h.wrong)
      if (!h.cls || !h.variant) continue
      const byVariant = firsts.get(h.cls) ?? new Map<string, Span>()
      if (!byVariant.has(h.variant)) byVariant.set(h.variant, at)
      firsts.set(h.cls, byVariant)
    }
  }
  for (const [cls, byVariant] of firsts) {
    if (byVariant.size <= max) continue
    const names = [...byVariant.keys()].join("; ")
    for (const [variant, at] of byVariant) add("C-33", at.start, at.end, `kelas ${cls}: ${byVariant.size} varian dalam satu teks (${names}); ini ${variant}. Pilih satu bentuk`)
  }
}

/** DATUM-03 (prose.emDash): em dash rate over the authored text, and em dashes in headings. */
function dashRule(text: string, paragraphs: Block[], items: Span[], headings: Block[], add: Add): void {
  const lim = emDashLimits({})
  const authored = [...paragraphs, ...items]
  const rate = emDashRate(authored.map((s) => text.slice(s.start, s.end)).join("\n"))
  if (rate.per1000 > lim.maxPer1000Words) {
    for (const s of authored) {
      for (const m of text.slice(s.start, s.end).matchAll(/—/gu)) {
        add("DATUM-03", s.start + m.index, s.start + m.index + 1, `${rate.per1000.toFixed(2)} em dash per 1.000 kata (${rate.count} dalam ${rate.words} kata) > maks ${lim.maxPer1000Words} (prose.emDash)`)
      }
    }
  }
  const dashed = headings.filter((h) => text.slice(h.start, h.end).includes("—"))
  if (dashed.length > lim.inHeadings) {
    for (const h of dashed) {
      const i = text.indexOf("—", h.start)
      add("DATUM-03", i, i + 1, `em dash di judul (${dashed.length} judul > maks ${lim.inHeadings})`)
    }
  }
}

/** Offsets of `re` in `s`, outside inline code spans. */
function matchesOutsideCode(s: string, re: RegExp): Array<{ index: number; length: number; text: string }> {
  const code: Span[] = [...s.matchAll(CODE_SPAN_RE)].map((m) => ({ start: m.index, end: m.index + m[0].length }))
  return [...s.matchAll(re)].filter((m) => !code.some((c) => m.index >= c.start && m.index < c.end)).map((m) => ({ index: m.index, length: m[0].length, text: m[0] }))
}

/** C-CHAT-01..06 (spec §4.3). */
function chatRules(text: string, blocks: Block[], paragraphs: Block[], items: Span[], language: Lang, add: Add): void {
  const slice = (s: Span) => text.slice(s.start, s.end)
  const sentencesOf = (p: Span) => sentenceSpans(slice(p)).map((s) => ({ start: s.start + p.start, end: s.end + p.start, words: s.words }))

  // C-CHAT-01: the first sentence of the reply.
  const first = paragraphs[0] ? sentencesOf(paragraphs[0])[0] : undefined
  if (first) {
    const s = text.slice(first.start, first.end)
    const bare = s.slice(LEAD_MARKUP.exec(s)?.[0].length ?? 0)
    if (OPENERS[language].test(bare)) add("C-CHAT-01", first.start, first.end, "the reply opens with a pleasantry, praise or warm-up; start with the answer")
    else if (/\?["'”’)\]*_]*$/u.test(s.trimEnd())) add("C-CHAT-01", first.start, first.end, "the reply opens with a question; start with the answer")
  }

  // C-CHAT-02: the last sentence of the reply's last paragraph.
  const lastPara = paragraphs[paragraphs.length - 1]
  const lastSentences = lastPara ? sentencesOf(lastPara) : []
  const last = lastSentences[lastSentences.length - 1]
  if (last && (last !== first || paragraphs.length > 1 || lastSentences.length > 1)) {
    const s = text.slice(last.start, last.end)
    const bare = s.slice(LEAD_MARKUP.exec(s)?.[0].length ?? 0)
    if (CLOSERS[language].anywhere.test(s) || CLOSERS[language].start.test(bare)) add("C-CHAT-02", last.start, last.end, "the reply ends with a closing pleasantry or a recap; end with the last fact or step")
  }

  // C-CHAT-03: shape (headings in a short reply, bold spans, bold labels).
  const shaped = [...paragraphs, ...items, ...blocks.filter((b) => b.kind === "heading")]
  const words = [...paragraphs, ...items].reduce((n, s) => n + countWords(slice(s)), 0)
  if (words <= CHAT_HEADING_MAX_WORDS) {
    for (const h of blocks.filter((b) => b.kind === "heading")) add("C-CHAT-03", h.start, h.end, `heading in a reply of ${words} words (${CHAT_HEADING_MAX_WORDS} or fewer); write the answer as plain paragraphs`)
  }
  const labels = shaped.flatMap((s) => matchesOutsideCode(slice(s), BOLD_LABEL_RE).map((m) => ({ start: s.start + m.index, end: s.start + m.index + m.length })))
  if (labels.length >= CHAT_BOLD_LABELS_MIN) for (const l of labels) add("C-CHAT-03", l.start, l.end, `${labels.length} bold labels; write full sentences instead of label and value`)
  const bolds = shaped.flatMap((s) => matchesOutsideCode(slice(s), BOLD_RE).map((m) => ({ start: s.start + m.index, end: s.start + m.index + m.length })))
  if (bolds.length > CHAT_BOLD_MAX) {
    for (const b of bolds.filter((x) => !labels.some((l) => l.start < x.end && x.start < l.end))) add("C-CHAT-03", b.start, b.end, `${bolds.length} bold spans (more than ${CHAT_BOLD_MAX}); keep bold for one or two key facts`)
  }

  // C-CHAT-04: sentence and paragraph length.
  const perPara = paragraphs.map((p) => ({ p, sentences: sentencesOf(p) }))
  const all = perPara.flatMap((x) => x.sentences)
  if (all.length) {
    const mean = all.reduce((n, s) => n + s.words, 0) / all.length
    if (mean > CHAT_MEAN_WORDS_MAX) {
      add("C-CHAT-04", paragraphs[0].start, paragraphs[paragraphs.length - 1].end, `mean ${mean.toFixed(1)} words per sentence over ${all.length} sentences (at most ${CHAT_MEAN_WORDS_MAX}); split the longest`)
    }
    const long = all.filter((s) => s.words > CHAT_LONG_SENTENCE_WORDS)
    const allowed = all.length < CHAT_LONG_SMALL_REPLY ? 1 : Math.floor(all.length * CHAT_LONG_SHARE_MAX)
    if (long.length > allowed) for (const s of long) add("C-CHAT-04", s.start, s.end, `sentence of ${s.words} words; ${long.length} of ${all.length} sentences are over ${CHAT_LONG_SENTENCE_WORDS} words`)
  }
  for (const { p, sentences } of perPara) {
    const n = countWords(slice(p))
    if (sentences.length > CHAT_PARAGRAPH_SENTENCES_MAX || n > CHAT_PARAGRAPH_WORDS_MAX) {
      add("C-CHAT-04", p.start, p.end, `paragraph of ${sentences.length} sentences and ${n} words (at most ${CHAT_PARAGRAPH_SENTENCES_MAX} and ${CHAT_PARAGRAPH_WORDS_MAX}); split it`)
    }
  }

  // C-CHAT-05: semicolons and dashes in prose paragraphs (list items not counted).
  for (const p of paragraphs) for (const m of matchesOutsideCode(slice(p), /;/gu)) add("C-CHAT-05", p.start + m.index, p.start + m.index + 1, "semicolon in a reply; use two sentences")
  const dashes = paragraphs.flatMap((p) => matchesOutsideCode(slice(p), DASH_RE).map((m) => p.start + m.index))
  if (dashes.length > CHAT_DASHES_MAX) for (const d of dashes) add("C-CHAT-05", d, d + 1, `${dashes.length} dashes in the reply (at most ${CHAT_DASHES_MAX}); use commas or two sentences`)

  // C-CHAT-06: emoji and exclamation marks.
  for (const s of [...paragraphs, ...items]) {
    for (const m of matchesOutsideCode(slice(s), EMOJI_RE)) if (!NOT_EMOJI.has(m.text)) add("C-CHAT-06", s.start + m.index, s.start + m.index + m.length, "emoji in a reply; say it in words")
    for (const m of matchesOutsideCode(slice(s), /!(?!=)/gu)) add("C-CHAT-06", s.start + m.index, s.start + m.index + 1, "exclamation mark in a reply; state the fact plainly")
  }
}

/**
 * The scanners of `ids` on the snapshot, as `lintLanguage` runs them (same context, same NOT_RUN rules for EN and for
 * a scanner error) but only these ids: the ported rules run through their cores above, not twice.
 */
function scanIssues(snapshot: unknown, ids: readonly string[], language: Lang): LintIssue[] {
  const ctx = buildContext(extractLayers(snapshot as never), {}, language, snapshot as never)
  return ids.flatMap((id) => {
    if (language === "EN" && ID_ONLY_CHECKS.has(id)) return [{ checkId: id, status: "NOT_RUN" as const, detail: "language EN; the salutation lexicon (SG-L5-08) is Indonesian only" }]
    const scan = LANGUAGE_SCANNERS[id]
    if (!scan) return [{ checkId: id, status: "NOT_RUN" as const, detail: "no scanner registered" }]
    try {
      return scan(ctx)
    } catch (e) {
      return [{ checkId: id, status: "NOT_RUN" as const, detail: e instanceof Error && e.name === "ParamError" ? e.message : "scanner error" }]
    }
  })
}

/** Snapshot of the text model for the language scanners; block address `baris <line>` maps a scanner finding back to its block. */
function snapshotOf(text: string, blocks: Block[], language: Lang): unknown {
  return {
    doc: { meta: { language } },
    blocks: blocks.map((b, i) => {
      const base = { blockId: `t${i + 1}`, address: `baris ${b.line}` }
      const flat = (s: Span) => text.slice(s.start, s.end).replace(/\s+/gu, " ").trim()
      if (b.kind === "list") {
        const its = b.items.map(flat)
        return { ...base, type: "list", content: { style: b.numbered ? "number" : "bullet", items: its.map((t) => ({ text: t })) }, textPlain: its.join("\n") }
      }
      if (b.kind === "table") {
        const rows = text.slice(b.start, b.end).split("\n").filter((l) => !/^\s*\|[\s:|-]+\|\s*$/u.test(l)).map((l) => l.trim().replace(/^\||\|$/gu, "").split("|").map((c) => c.trim()).join("\t"))
        return { ...base, type: "table", content: { rows: [] }, textPlain: rows.join("\n") }
      }
      const t = flat(b)
      return { ...base, type: b.kind, content: { text: t }, textPlain: t }
    }),
  }
}

// ── Host extension ─────────────────────────────────────────────────────────

class TextCheckRefusal extends Error {
  constructor(
    readonly code: "INVALID_ARGUMENT" | "PAYLOAD_TOO_LARGE",
    message: string,
    readonly details: Rec,
  ) {
    super(message)
  }
}

function validate(a: Rec): { text: string; language: Lang; mode: Mode; bytes: number } {
  const extra = Object.keys(a).filter((k) => !KEYS.has(k))
  if (extra.length) throw new TextCheckRefusal("INVALID_ARGUMENT", `unknown argument: ${extra.slice(0, 5).map((k) => k.slice(0, 40)).join(", ")}`, { allowed: [...KEYS] })
  if (typeof a.text !== "string" || a.text.trim() === "") throw new TextCheckRefusal("INVALID_ARGUMENT", "text is required: a non-empty string", { field: "text" })
  if (a.language !== "ID" && a.language !== "EN") throw new TextCheckRefusal("INVALID_ARGUMENT", 'language is required: "ID" or "EN" (never guessed)', { field: "language", allowed: ["ID", "EN"] })
  if (a.mode !== "doc" && a.mode !== "chat") throw new TextCheckRefusal("INVALID_ARGUMENT", 'mode is required: "doc" or "chat"', { field: "mode", allowed: ["doc", "chat"] })
  const bytes = Buffer.byteLength(a.text, "utf8")
  if (bytes > TEXT_CHECK_MAX_BYTES) throw new TextCheckRefusal("PAYLOAD_TOO_LARGE", `text is ${bytes} B, over the ${TEXT_CHECK_MAX_BYTES} B this tool checks; split it`, { bytes, maxBytes: TEXT_CHECK_MAX_BYTES })
  return { text: a.text, language: a.language, mode: a.mode, bytes }
}

function refused(cid: string, code: string, message: string, details: Rec): CallToolResult {
  return {
    content: [{ type: "text", text: `galat ${code}: ${message}\ncorrelationId: ${cid}` }],
    structuredContent: { ok: false, tool: TEXT_CHECK_TOOL, code, error: { code, message, details, correlationId: cid }, correlationId: cid },
    isError: true,
  }
}

function reply(r: TextCheckResult): CallToolResult {
  const head = `${TEXT_CHECK_TOOL}: mode ${r.mode}, language ${r.language}; ${r.counts.words} words, ${r.counts.sentences} sentences, ${r.counts.paragraphs} paragraphs; ${r.findingsTotal} findings${r.truncated ? ` (first ${r.findings.length} shown)` : ""}; rules run ${r.rulesRun.map((x) => tok(x)).join(" ")}${r.rulesNotRun.length ? `; not run ${r.rulesNotRun.map((x) => tok(x.rule)).join(" ")}` : ""}`
  const body = r.findings.map((f) => `${f.rule} line ${f.line} [${f.start}-${f.end}]: ${f.message}`).join("\n")
  return {
    content: [{ type: "text", text: r.findings.length ? `${head}\n${untrustedBlock(body, { alat: TEXT_CHECK_TOOL })}` : head }],
    structuredContent: { ...r, untrusted: true, untrustedFields: ["findings[].message", "rulesNotRun[].reason"] } as unknown as Rec,
  }
}

interface TextCheckOptions {
  /** Tests only: a log sink instead of the tool's daily JSONL. */
  log?: TextCheckLog
}

/** `studio_text_check` as a host extension (toolset `documents`, read only). */
export function textCheckExtension(opts: TextCheckOptions = {}): HostToolExtension {
  const log = (level: "info" | "warn" | "error", message: string, context: Rec) => {
    try {
      if (opts.log) {
        opts.log(level, SOURCE, message, context)
        return
      }
    } catch {
      // a failing test sink falls through to the tool's own file
    }
    const entry: { timestamp: string } & Rec = { timestamp: new Date().toISOString(), level, source: SOURCE, message, context }
    void appendJsonlDaily("mcp-host", "datum-studio-text-check", entry).catch(() => undefined)
  }
  return {
    name: TEXT_CHECK_TOOL,
    title: "Check text",
    description: TEXT_CHECK_DESCRIPTION,
    inputSchema: INPUT_SCHEMA,
    annotations: { readOnlyHint: true, idempotentHint: true, openWorldHint: false },
    toolsets: ["documents"] as const,
    async call(raw: Record<string, unknown>): Promise<CallToolResult> {
      const cid = randomUUID()
      const t0 = performance.now()
      const a = (raw !== null && typeof raw === "object" && !Array.isArray(raw) ? raw : {}) as Rec
      // Only tokens from closed sets and numbers reach the log line: never the text, an excerpt or a message.
      const ctx: Rec = {
        correlationId: cid,
        tool: TEXT_CHECK_TOOL,
        mode: a.mode === "doc" || a.mode === "chat" ? a.mode : null,
        language: a.language === "ID" || a.language === "EN" ? a.language : null,
        bytes: typeof a.text === "string" ? Buffer.byteLength(a.text, "utf8") : null,
      }
      try {
        const v = validate(a)
        const r = checkText(v.text, v.language, v.mode)
        log("info", "text checked", { ...ctx, findingsTotal: r.findingsTotal, perRule: r.perRule, durationMs: Math.round(performance.now() - t0), outcome: "ok" })
        return reply(r)
      } catch (e) {
        if (e instanceof TextCheckRefusal) {
          log("warn", "text check refused", { ...ctx, findingsTotal: 0, perRule: {}, durationMs: Math.round(performance.now() - t0), outcome: e.code })
          return refused(cid, e.code, e.message, e.details)
        }
        // The stack's first line carries the error message, which could quote input: keep the frames only.
        const err = e instanceof Error ? e : new Error("non-error thrown")
        log("error", "text check failed", { ...ctx, durationMs: Math.round(performance.now() - t0), outcome: "INTERNAL_ERROR", errorName: err.name, stack_trace: (err.stack ?? "").split("\n").slice(1).join("\n") })
        return refused(cid, "INTERNAL_ERROR", "internal error; details are in the host log", {})
      }
    },
  }
}
