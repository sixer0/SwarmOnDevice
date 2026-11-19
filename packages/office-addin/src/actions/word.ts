// Word agent actions, read side (1.3.5 row 33; register sections 2.2, 2.3, 7, 8.3;
// AC-CTX-2..3 Word, AC-RD-1..2). Executor of `office_read_outline` (Word) and
// `office_word_read`. Each call is one Word.run; failures are returned as a result with
// `ok: false`, never thrown (host/types.ts contract). The write actions (row 38) follow the read side, below.
//
// Shape: the executor loads a plain `WordSnapshot` from Office.js, and the pure builders
// below turn it into the action data. The in-memory twin (host/memory.ts,
// `memoryWordActions`) feeds the same builders, so a fixture gives the same result on both.
//
// SEC-4: only body paragraphs (text, style, heading level), table shapes, the tracking
// mode and the tracked-change COUNT are read; never comments, notes, headers, footers or
// tracked-change text. SEC-36: nothing here logs; error results carry only the Office
// error code name. Hidden-formatted Word text (SEC-5 b) is not filtered (RR-6).
import {
  OFFICE_OUTLINE_HEADING_MAX_CHARS,
  OFFICE_OUTLINE_MAX_BYTES,
  OFFICE_OUTLINE_NAME_MAX_CHARS,
  OFFICE_VERIFY_EXCERPT_MAX_CHARS,
  OFFICE_WORD_EDIT_TEXT_MAX_CHARS,
  OFFICE_WORD_FIND_MAX_CHARS,
  OFFICE_WORD_FULLTEXT_MAX_CHARS,
  OFFICE_WORD_READ_MAX_CHARS,
  OFFICE_WORD_READ_MAX_PARAGRAPHS,
  type OfficeActionErrorCode,
  type OfficeActionResult,
} from "../constants"
import { errorDetail } from "../host/types"
import { wordEdit } from "../host/word"
import { normaliseContext } from "../state/prompt"
import { errorCodeName } from "./runner"

// ---------- snapshot (what the executor loads) ----------

/** @internal test seam */
export type WordTrackingMode = "off" | "trackAll" | "trackMineOnly"

type WordParagraphFacts = {
  // Paragraph text as read: the reviewed "Current" text where WordApi 1.4 has it.
  text: string
  // Style name as Word reports it (localised).
  style: string
  // Heading level 1..9, or null for a paragraph that is not a heading.
  level: number | null
  // 0 outside a table, >= 1 inside one (WordApi 1.3 tableNestingLevel).
  tableLevel: number
}

export type WordSnapshot = {
  paragraphs: WordParagraphFacts[]
  // Top-level tables in body order.
  tables: { rows: number; cols: number }[]
  // null: the API set that reports it is not supported (1.6 for the count, 1.4 for the mode).
  trackedChangeCount: number | null
  trackingMode: WordTrackingMode | null
  readOnly: boolean
}

// ---------- results ----------

// The action result before the runner adds `requestID` and `callID` (register 2.2).
/** @internal test seam */
export type WordActionOutcome = Omit<OfficeActionResult, "requestID" | "callID">

type WordReadAction = "office_read_outline" | "office_word_read"

const refuse = (action: WordReadAction, code: OfficeActionErrorCode, message: string): WordActionOutcome => ({
  ok: false,
  action,
  code,
  message,
})

// Paragraph text as the model sees it: no paragraph mark, the Word context rule of
// state/prompt.ts (\r -> \n, U+0002 removed).
function clean(text: string) {
  return normaliseContext("Word", text.endsWith("\r") ? text.slice(0, -1) : text)
}

function cut(text: string, max: number) {
  return text.length > max ? { text: text.slice(0, max), cut: true } : { text, cut: false }
}

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length

// ---------- office_read_outline (Word) ----------

type WordOutline = {
  paragraphCount: number
  charCount: number
  headings: { index: number; level: number; text: string }[]
  tables: { index: number; rows: number; cols: number; firstParagraph: number }[]
  trackedChangeCount: number | null
  trackingMode: WordTrackingMode | null
  readOnly: boolean
  truncated: boolean
  fullText?: string
}

// The paragraph index where each top-level table starts: the k-th run of table
// paragraphs belongs to the k-th table (Word keeps a paragraph between two tables).
function tableStarts(paragraphs: WordParagraphFacts[]) {
  return paragraphs.flatMap((paragraph, index) =>
    paragraph.tableLevel > 0 && (index === 0 || paragraphs[index - 1]!.tableLevel === 0) ? [index] : [],
  )
}

// Register 2.3 / 7, AC-RD-1, AC-CTX-2..3. `fullText` is the paragraphs joined by "\n";
// `charCount` is its length, and `fullText` is carried only at or below
// OFFICE_WORD_FULLTEXT_MAX_CHARS. The serialised outline WITHOUT `fullText` stays within
// OFFICE_OUTLINE_MAX_BYTES (the register's context bound counts the two separately):
// headings, then tables, are added in document order while they fit; anything cut, or a
// heading text cut at OFFICE_OUTLINE_HEADING_MAX_CHARS, sets `truncated: true`.
function buildWordOutline(snapshot: WordSnapshot): WordOutline {
  const texts = snapshot.paragraphs.map((paragraph) => clean(paragraph.text))
  const fullText = texts.join("\n")
  let truncated = false
  const outline: WordOutline = {
    paragraphCount: snapshot.paragraphs.length,
    charCount: fullText.length,
    headings: [],
    tables: [],
    trackedChangeCount: snapshot.trackedChangeCount,
    trackingMode: snapshot.trackingMode,
    readOnly: snapshot.readOnly,
    // Sized with `false`, the longer literal, so flipping it never breaks the cap.
    truncated: false,
  }
  // Each list item costs its JSON plus one comma.
  let size = bytes(outline)
  const fits = (item: unknown) => {
    const next = size + bytes(item) + 1
    if (next > OFFICE_OUTLINE_MAX_BYTES) return false
    size = next
    return true
  }
  for (const [index, paragraph] of snapshot.paragraphs.entries()) {
    if (paragraph.level === null) continue
    const heading = cut(texts[index]!, OFFICE_OUTLINE_HEADING_MAX_CHARS)
    truncated ||= heading.cut
    const item = { index, level: paragraph.level, text: heading.text }
    if (!fits(item)) {
      truncated = true
      break
    }
    outline.headings.push(item)
  }
  const starts = tableStarts(snapshot.paragraphs)
  for (const [index, table] of snapshot.tables.entries()) {
    const item = { index, rows: table.rows, cols: table.cols, firstParagraph: starts[index] ?? -1 }
    if (!fits(item)) {
      truncated = true
      break
    }
    outline.tables.push(item)
  }
  outline.truncated = truncated
  if (fullText.length <= OFFICE_WORD_FULLTEXT_MAX_CHARS) outline.fullText = fullText
  return outline
}

// ---------- office_word_read ----------

type WordReadArgs = { from: number; to: number }

const isIndex = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 0

// Exact keys `from`, `to` (register 2.3); the sidecar checks the same, the pane does not rely on it.
function readArgs(args: unknown): WordReadArgs | undefined {
  if (typeof args !== "object" || args === null || Array.isArray(args)) return undefined
  const keys = Object.keys(args).sort()
  if (keys.length !== 2 || keys[0] !== "from" || keys[1] !== "to") return undefined
  const { from, to } = args as Record<string, unknown>
  if (!isIndex(from) || !isIndex(to) || to < from) return undefined
  return { from, to }
}

function emptyArgs(args: unknown) {
  return (
    args === undefined ||
    (typeof args === "object" && args !== null && !Array.isArray(args) && Object.keys(args).length === 0)
  )
}

// Register 8.3: `paragraph <N+1>`, plus `("<heading>")` (at most 40 chars) for the nearest
// heading at or before the paragraph.
const LOCATION_HEADING_MAX_CHARS = 40

function wordLocation(paragraphs: WordParagraphFacts[], index: number) {
  const place = `paragraph ${index + 1}`
  for (let at = Math.min(index, paragraphs.length - 1); at >= 0; at--) {
    if (paragraphs[at]!.level === null) continue
    return `${place} ("${cut(clean(paragraphs[at]!.text), LOCATION_HEADING_MAX_CHARS).text}")`
  }
  return place
}

// AC-RD-2. Paragraphs `from`..`to` (inclusive; `to` past the end reads to the end). Stops
// before OFFICE_WORD_READ_MAX_PARAGRAPHS paragraphs or OFFICE_WORD_READ_MAX_CHARS text
// characters would be exceeded, with `nextFrom` = the first paragraph not returned, so
// chained reads return every paragraph exactly once. A single paragraph longer than the
// character cap is returned cut to the cap with `truncated: true` (the read still moves on).
export function buildWordRead(paragraphs: WordParagraphFacts[], args: unknown): WordActionOutcome {
  const range = readArgs(args)
  if (!range) return refuse("office_word_read", "OFFICE_INVALID_ARGS", "office_word_read takes integers from >= 0 and to >= from.")
  if (range.from >= paragraphs.length)
    return refuse(
      "office_word_read",
      "OFFICE_PARAGRAPH_OUT_OF_RANGE",
      `The document has ${paragraphs.length} paragraphs (indexes 0 to ${paragraphs.length - 1}).`,
    )
  const last = Math.min(range.to, paragraphs.length - 1)
  const out: { index: number; style: string; text: string }[] = []
  let chars = 0
  let truncated = false
  let index = range.from
  for (; index <= last && out.length < OFFICE_WORD_READ_MAX_PARAGRAPHS; index++) {
    const paragraph = paragraphs[index]!
    let text = clean(paragraph.text)
    if (chars + text.length > OFFICE_WORD_READ_MAX_CHARS) {
      if (out.length > 0) break
      text = text.slice(0, OFFICE_WORD_READ_MAX_CHARS)
      truncated = true
    }
    chars += text.length
    out.push({ index, style: cut(paragraph.style, OFFICE_OUTLINE_NAME_MAX_CHARS).text, text })
  }
  return {
    ok: true,
    action: "office_word_read",
    location: wordLocation(paragraphs, range.from),
    data: {
      paragraphs: out,
      ...(index <= last ? { nextFrom: index } : {}),
      ...(truncated ? { truncated: true } : {}),
    },
  }
}

export function wordOutlineOutcome(snapshot: WordSnapshot, args: unknown): WordActionOutcome {
  if (!emptyArgs(args)) return refuse("office_read_outline", "OFFICE_INVALID_ARGS", "office_read_outline takes no arguments.")
  return { ok: true, action: "office_read_outline", data: buildWordOutline(snapshot) }
}

// ---------- Office.js executor ----------

export type WordActions = {
  readOutline(args: unknown): Promise<WordActionOutcome>
  read(args: unknown): Promise<WordActionOutcome>
}

const TRACKING_MODES: Record<string, WordTrackingMode> = {
  Off: "off",
  TrackAll: "trackAll",
  TrackMineOnly: "trackMineOnly",
}

const HEADING_STYLE = /^Heading([1-9])$/
// WordApi 1.1/1.2 fallback: English style names only (style is localised there).
const HEADING_NAME = /^heading\s*([1-9])$/i

function headingLevel(paragraph: Word.Paragraph, builtIn: boolean) {
  const match = builtIn ? HEADING_STYLE.exec(paragraph.styleBuiltIn) : HEADING_NAME.exec(paragraph.style)
  return match ? Number(match[1]) : null
}

// Loads what the actions need in one Word.run: paragraphs (reviewed "Current" text where
// WordApi 1.4 has it, so deleted-revision text is not read as live text, SEC-5 b), and for
// the outline the table shapes, tracking mode and tracked-change count.
async function loadSnapshot(context: Word.RequestContext, outline: boolean): Promise<WordSnapshot> {
  const sets = (version: string) => Office.context.requirements.isSetSupported("WordApi", version)
  const api13 = sets("1.3")
  const api14 = sets("1.4")
  const body = context.document.body
  const paragraphs = body.paragraphs
  paragraphs.load(api13 ? "items/text,items/style,items/styleBuiltIn,items/tableNestingLevel" : "items/text,items/style")
  const tables = outline && api13 ? body.tables : undefined
  tables?.load("items/rowCount")
  if (outline && api14) context.document.load("changeTrackingMode")
  const changes = outline && sets("1.6") ? body.getTrackedChanges() : undefined
  changes?.load("items/type")
  await context.sync()
  const reviewed = api14 ? paragraphs.items.map((paragraph) => paragraph.getReviewedText("Current")) : undefined
  tables?.items.forEach((table) => table.rows.load("items/cellCount"))
  if (reviewed || tables?.items.length) await context.sync()
  return {
    paragraphs: paragraphs.items.map((paragraph, index) => ({
      text: reviewed ? reviewed[index]!.value : paragraph.text,
      style: paragraph.style,
      level: headingLevel(paragraph, api13),
      tableLevel: api13 ? paragraph.tableNestingLevel : 0,
    })),
    tables: (tables?.items ?? []).map((table) => ({
      rows: table.rowCount,
      cols: Math.max(0, ...table.rows.items.map((row) => row.cellCount)),
    })),
    trackedChangeCount: changes ? changes.items.length : null,
    trackingMode: outline && api14 ? (TRACKING_MODES[context.document.changeTrackingMode] ?? null) : null,
    readOnly: Office.context.document.mode === Office.DocumentMode.ReadOnly,
  }
}

// Only the Office error code name reaches the result (register 5.1 OFFICE_API_ERROR, SEC-36).
function apiError(action: WordReadAction) {
  return (error: unknown): WordActionOutcome => {
    const detail = errorDetail(error)
    return refuse(action, "OFFICE_API_ERROR", `Word could not run the action (${detail.code ?? detail.name}).`.slice(0, 300))
  }
}

const emptySnapshot: WordSnapshot = { paragraphs: [], tables: [], trackedChangeCount: null, trackingMode: null, readOnly: false }

/** The Word read executors (views/controller.ts wires them). */
export function wordActions(): WordActions {
  const supported = () => Office.context.requirements.isSetSupported("WordApi", "1.1")
  const unsupported = (action: WordReadAction) => refuse(action, "OFFICE_API_ERROR", "Word does not support WordApi 1.1.")
  return {
    readOutline: (args) => {
      if (!emptyArgs(args)) return Promise.resolve(wordOutlineOutcome(emptySnapshot, args))
      if (!supported()) return Promise.resolve(unsupported("office_read_outline"))
      return Word.run(async (context) => wordOutlineOutcome(await loadSnapshot(context, true), args)).catch(
        apiError("office_read_outline"),
      )
    },
    read: (args) => {
      if (!readArgs(args)) return Promise.resolve(buildWordRead([], args))
      if (!supported()) return Promise.resolve(unsupported("office_word_read"))
      return Word.run(async (context) => buildWordRead((await loadSnapshot(context, false)).paragraphs, args)).catch(
        apiError("office_word_read"),
      )
    },
  }
}

// =====================================================================================
// Write actions (1.3.5 row 38; register 2.3, 2.6, 5.1, 7; AC-W-1..4, AC-W-7, AC-TRK-1..2,
// AC-VER-1; SEC-4, SEC-6 a, SEC-34, SEC-43, SEC-44; decisions U1, C4).
//
// `office_word_replace`, `office_word_insert_paragraph` and `office_word_delete` run in ONE
// Word.run each, through `runWordEdit` over a small IO port (`WordEditIO`). The Office.js
// port is `officeEditIO` below; the in-memory twin (host/memory.ts) implements the same port,
// so both twins run the same decisions.
//
// Order of one write (C4, "refuse, never degrade"):
//   1. exact-key args and caps (OFFICE_INVALID_ARGS);
//   2. read-only or protected document (OFFICE_DOCUMENT_READ_ONLY, SEC-44);
//   3. WordApi 1.4 (mode) and 1.6 (revision count) both supported, else
//      OFFICE_TRACKING_UNAVAILABLE;
//   4. paragraph index, text anchor (W-IDX+ANCHOR), style: refusals write nothing;
//   5. set changeTrackingMode to trackAll and read it back; not trackAll: restore the prior
//      mode, OFFICE_TRACKING_UNAVAILABLE, nothing written;
//   6. write (host/word.ts `wordEdit`, plain text only, SEC-43), read back the reviewed
//      "Current" text and the revision count in the same run (row 43 folded in);
//   7. no new revision: the write is undone (still under trackAll, so a tracked write and its
//      undo cancel out), the prior mode restored, OFFICE_TRACKING_UNAVAILABLE: no untracked
//      edit is ever left behind;
//   8. restore the prior mode; `verified` = read-back equals intent and the paragraph count
//      moved as intended. `verified: false` is ok: true with `expected`/`actual` excerpts.
// Messages carry locations only, never document text (register 2.2, SEC-36).
// =====================================================================================

type WordWriteAction = "office_word_replace" | "office_word_insert_paragraph" | "office_word_delete"

/** A validated write, with the anchor occurrence resolved (1-based). @internal test seam */
export type WordEdit =
  | { kind: "replace"; paragraph: number; find: string; occurrence: number; replace: string }
  | { kind: "replaceWhole"; paragraph: number; replace: string }
  | { kind: "insert"; after: number; text: string; style?: string }
  | { kind: "delete"; paragraph: number; find: string; occurrence: number }
  | { kind: "deleteWhole"; paragraph: number }

/** What a write needs to know before it starts. @internal test seam */
export type WordEditFacts = {
  // Reviewed "Current" text (raw, with its paragraph mark), style and heading level.
  paragraphs: WordParagraphFacts[]
  // Office.context.document.mode read-only, or the document is protected (SEC-44).
  readOnly: boolean
  // null when WordApi 1.4 (mode) or 1.6 (count) is not supported: the write is refused.
  mode: WordTrackingMode | null
  revisionCount: number | null
}

/** The port a write runs over; every call stays inside one Word.run. @internal test seam */
export type WordEditIO = {
  facts(): Promise<WordEditFacts>
  // Hits of `find` in the paragraph as Word's own search sees them (case-sensitive, literal).
  hits(paragraph: number, find: string): Promise<number>
  styleExists(name: string): Promise<boolean>
  // Sets the mode and returns the mode read back from Word (null: unknown value).
  setMode(mode: WordTrackingMode): Promise<WordTrackingMode | null>
  apply(edit: WordEdit): Promise<void>
  // Undoes `apply` (step 7). `before` is the reviewed text of every paragraph before the write.
  revert(edit: WordEdit, before: string[]): Promise<void>
  // Reviewed "Current" text (raw) of the paragraph at `index` after the write ("" past the
  // end), the paragraph count and the revision count.
  readBack(index: number): Promise<{ text: string; paragraphCount: number; revisionCount: number | null }>
}

const writeRefusal = (action: WordWriteAction, code: OfficeActionErrorCode, message: string): WordActionOutcome => ({
  ok: false,
  action,
  code,
  message,
  verified: false,
})

const record = (args: unknown): Record<string, unknown> | undefined =>
  typeof args === "object" && args !== null && !Array.isArray(args) ? (args as Record<string, unknown>) : undefined

const sameKeys = (args: Record<string, unknown>, required: string[], optional: string[] = []) => {
  const keys = Object.keys(args)
  return required.every((key) => keys.includes(key)) && keys.every((key) => required.includes(key) || optional.includes(key))
}

const isCount = (value: unknown): value is number => typeof value === "number" && Number.isInteger(value) && value >= 1
// One paragraph per write: a line break would split the paragraph and move every later index.
const LINE_BREAK = /[\r\n]/

const plainText = (value: unknown, min: number, max: number): value is string =>
  typeof value === "string" && value.length >= min && value.length <= max && !LINE_BREAK.test(value)

const ARGS_TEXT: Record<WordWriteAction, string> = {
  office_word_replace:
    "office_word_replace takes {paragraph, find, replace, occurrence?} or {paragraph, whole: true, expect, replace}; find 1-255 chars, replace up to 32000, no line breaks.",
  office_word_insert_paragraph:
    "office_word_insert_paragraph takes {after, text, style?}; after >= -1, text 1-32000 chars without line breaks.",
  office_word_delete: "office_word_delete takes {paragraph, find, occurrence?} or {paragraph, whole: true, expect}; find 1-255 chars.",
}

// Register 2.3 exact keys. Returns the edit without its occurrence resolved (0 = not given),
// plus `expect` for the whole-paragraph forms.
type ParsedEdit = { edit: WordEdit; expect?: string; occurrenceGiven: boolean }

function parseEdit(action: WordWriteAction, input: unknown): ParsedEdit | undefined {
  const args = record(input)
  if (!args) return undefined
  const findOk = () => plainText(args.find, 1, OFFICE_WORD_FIND_MAX_CHARS)
  const occurrenceOk = () => args.occurrence === undefined || isCount(args.occurrence)
  const occurrence = () => (args.occurrence as number | undefined) ?? 1
  const wholeOk = () => args.whole === true && typeof args.expect === "string"
  if (action === "office_word_insert_paragraph") {
    if (!sameKeys(args, ["after", "text"], ["style"])) return undefined
    const after = args.after
    if (typeof after !== "number" || !Number.isInteger(after) || after < -1) return undefined
    if (!plainText(args.text, 1, OFFICE_WORD_EDIT_TEXT_MAX_CHARS)) return undefined
    if (args.style !== undefined && !(typeof args.style === "string" && args.style.length >= 1 && args.style.length <= OFFICE_OUTLINE_NAME_MAX_CHARS))
      return undefined
    const style = args.style as string | undefined
    return { edit: { kind: "insert", after, text: args.text as string, ...(style ? { style } : {}) }, occurrenceGiven: false }
  }
  if (!isIndex(args.paragraph)) return undefined
  const paragraph = args.paragraph
  if (action === "office_word_replace") {
    if (!plainText(args.replace, 0, OFFICE_WORD_EDIT_TEXT_MAX_CHARS)) return undefined
    const replace = args.replace as string
    if (sameKeys(args, ["paragraph", "whole", "expect", "replace"]))
      return wholeOk() ? { edit: { kind: "replaceWhole", paragraph, replace }, expect: args.expect as string, occurrenceGiven: false } : undefined
    if (!sameKeys(args, ["paragraph", "find", "replace"], ["occurrence"]) || !findOk() || !occurrenceOk()) return undefined
    return {
      edit: { kind: "replace", paragraph, find: args.find as string, occurrence: occurrence(), replace },
      occurrenceGiven: args.occurrence !== undefined,
    }
  }
  if (sameKeys(args, ["paragraph", "whole", "expect"]))
    return wholeOk() ? { edit: { kind: "deleteWhole", paragraph }, expect: args.expect as string, occurrenceGiven: false } : undefined
  if (!sameKeys(args, ["paragraph", "find"], ["occurrence"]) || !findOk() || !occurrenceOk()) return undefined
  return {
    edit: { kind: "delete", paragraph, find: args.find as string, occurrence: occurrence() },
    occurrenceGiven: args.occurrence !== undefined,
  }
}

// Start offsets of the non-overlapping occurrences of `find` (Word's search does not overlap).
function occurrences(haystack: string, find: string) {
  const found: number[] = []
  for (let at = haystack.indexOf(find); at >= 0; at = haystack.indexOf(find, at + find.length)) found.push(at)
  return found
}

// Register 7: excerpts are at most OFFICE_VERIFY_EXCERPT_MAX_CHARS, taken around the change.
function excerpt(value: string, offset: number) {
  if (value.length <= OFFICE_VERIFY_EXCERPT_MAX_CHARS) return value
  const start = Math.max(0, Math.min(offset - 100, value.length - OFFICE_VERIFY_EXCERPT_MAX_CHARS))
  return value.slice(start, start + OFFICE_VERIFY_EXCERPT_MAX_CHARS)
}

const OFFICE_MODE: Record<WordTrackingMode, Word.ChangeTrackingMode | "Off" | "TrackAll" | "TrackMineOnly"> = {
  off: "Off",
  trackAll: "TrackAll",
  trackMineOnly: "TrackMineOnly",
}

/**
 * One Word write over `io` (steps 1-8 above). Throws only what `io` throws; the callers map
 * that to OFFICE_API_ERROR after restoring the mode.
 * @internal test seam
 */
export async function runWordEdit(io: WordEditIO, action: WordWriteAction, input: unknown): Promise<WordActionOutcome> {
  const parsed = parseEdit(action, input)
  if (!parsed) return writeRefusal(action, "OFFICE_INVALID_ARGS", ARGS_TEXT[action])
  const facts = await io.facts()
  if (facts.readOnly)
    return writeRefusal(action, "OFFICE_DOCUMENT_READ_ONLY", "The document is read-only or protected; nothing was changed.")
  if (facts.mode === null || facts.revisionCount === null)
    return writeRefusal(
      action,
      "OFFICE_TRACKING_UNAVAILABLE",
      "Word cannot track this change (WordApi 1.4 and 1.6 are needed); nothing was changed.",
    )
  const count = facts.paragraphs.length
  const texts = facts.paragraphs.map((paragraph) => clean(paragraph.text))
  const edit = parsed.edit
  const index = edit.kind === "insert" ? edit.after : edit.paragraph
  // after: -1..count-1 (parseEdit refuses below -1); paragraph: 0..count-1.
  if (index > count - 1)
    return writeRefusal(
      action,
      "OFFICE_PARAGRAPH_OUT_OF_RANGE",
      `The document has ${count} paragraphs (indexes 0 to ${count - 1}${edit.kind === "insert" ? "; after may be -1" : ""}).`,
    )
  const place = `paragraph ${index + 1}`
  // Step 4: resolve the anchor and compute the intended text of the result paragraph.
  let expected: string
  let target: number
  let offset = 0
  let expectedCount = count
  let beforeText = ""
  if (edit.kind === "replace" || edit.kind === "delete") {
    const found = occurrences(texts[index]!, edit.find)
    const hits = found.length === 0 ? 0 : await io.hits(index, edit.find)
    if (found.length === 0 || hits === 0)
      return writeRefusal(action, "OFFICE_ANCHOR_NOT_FOUND", `The text to find is not in ${place}; nothing was changed.`)
    if (hits !== found.length)
      return writeRefusal(
        action,
        "OFFICE_ANCHOR_AMBIGUOUS",
        `Word sees the text to find differently in ${place} (hidden or special text); use whole: true with expect.`,
      )
    if (found.length > 1 && !parsed.occurrenceGiven)
      return writeRefusal(
        action,
        "OFFICE_ANCHOR_AMBIGUOUS",
        `The text to find appears ${found.length} times in ${place}; give occurrence (1 to ${found.length}).`,
      )
    if (edit.occurrence > found.length)
      return writeRefusal(
        action,
        "OFFICE_ANCHOR_NOT_FOUND",
        `The text to find appears ${found.length} times in ${place}; occurrence ${edit.occurrence} does not exist.`,
      )
    offset = found[edit.occurrence - 1]!
    const replacement = edit.kind === "replace" ? edit.replace : ""
    beforeText = texts[index]!
    expected = beforeText.slice(0, offset) + replacement + beforeText.slice(offset + edit.find.length)
    target = index
  } else if (edit.kind === "replaceWhole" || edit.kind === "deleteWhole") {
    if (texts[index] !== parsed.expect)
      return writeRefusal(action, "OFFICE_ANCHOR_NOT_FOUND", `The text of ${place} differs from expect; nothing was changed.`)
    beforeText = texts[index]!
    target = index
    if (edit.kind === "replaceWhole") expected = edit.replace
    else {
      // The paragraph is gone; the next one moves up to its index.
      expected = texts[index + 1] ?? ""
      expectedCount = count - 1
    }
  } else {
    if (edit.style !== undefined && !(await io.styleExists(edit.style)))
      return writeRefusal(action, "OFFICE_STYLE_NOT_FOUND", "The style is not in this document; nothing was inserted.")
    expected = edit.text
    target = index + 1
    expectedCount = count + 1
  }
  const location =
    edit.kind === "insert"
      ? wordLocation(
          [...facts.paragraphs.slice(0, target), { text: "", style: "", level: null, tableLevel: 0 }, ...facts.paragraphs.slice(target)],
          target,
        )
      : wordLocation(facts.paragraphs, index)
  // Step 5: tracking on, confirmed by reading it back.
  const prior = facts.mode
  const restore = () => io.setMode(prior).then(
    (mode) => mode === prior,
    () => false,
  )
  const tracked = await io.setMode("trackAll").catch(() => null)
  if (tracked !== "trackAll") {
    await restore()
    return writeRefusal(action, "OFFICE_TRACKING_UNAVAILABLE", "Word did not turn on tracked changes; nothing was changed.")
  }
  let back: Awaited<ReturnType<WordEditIO["readBack"]>>
  try {
    // Step 6: write and read back in the same run.
    await io.apply(edit)
    back = await io.readBack(target)
    // Step 7: no new revision means the edit was not tracked: undo it, refuse.
    if (back.revisionCount === null || back.revisionCount <= facts.revisionCount) {
      await io.revert(edit, texts)
      await restore()
      return writeRefusal(
        action,
        "OFFICE_TRACKING_UNAVAILABLE",
        `Word made no tracked change at ${location}; the edit was undone.`.slice(0, 300),
      )
    }
  } catch (error) {
    await restore()
    throw error
  }
  // Step 8.
  const restored = await restore()
  const actual = clean(back.text)
  const verified = actual === expected && back.paragraphCount === expectedCount
  const data: Record<string, unknown> = {}
  if (edit.kind !== "insert") data.before = excerpt(beforeText, offset)
  if (edit.kind === "replace" || edit.kind === "replaceWhole") data.after = excerpt(actual, offset)
  data.paragraph = target
  data.revisionCount = back.revisionCount
  if (!verified) {
    data.expected = excerpt(expected, offset)
    data.actual = excerpt(actual, offset)
  }
  return {
    ok: true,
    action,
    verified,
    location,
    data,
    ...(restored ? {} : { message: "Word did not restore the previous tracking mode; check Review > Track Changes." }),
  }
}

/**
 * `runWordEdit` with every throw mapped to OFFICE_API_ERROR carrying the Office error code
 * name only (SEC-36, SEC-38).
 * @internal test seam
 */
export function wordEditOutcome(io: WordEditIO, action: WordWriteAction, input: unknown): Promise<WordActionOutcome> {
  return runWordEdit(io, action, input).catch((error: unknown) => writeApiError(action, error))
}

function writeApiError(action: WordWriteAction, error: unknown): WordActionOutcome {
  return writeRefusal(
    action,
    "OFFICE_API_ERROR",
    `Word could not run the action (${errorCodeName(error)}). Read the paragraph back before you retry.`,
  )
}

// Word search treats "^" as the start of a special code (^p, ^t, ^?) even without
// wildcards; "^^" is a literal caret.
const searchText = (find: string) => find.replaceAll("^", "^^")

// The Office.js port, used inside one Word.run. SEC-4: it loads paragraph text, style and
// table level, the tracking mode, the protection type, a style lookup and the tracked-change
// COUNT (items/type); never comments, notes, headers, footers or tracked-change text.
function officeEditIO(context: Word.RequestContext): WordEditIO {
  const sets = (version: string) => Office.context.requirements.isSetSupported("WordApi", version)
  const document = context.document
  const body = document.body
  const state: { paragraphs?: Word.ParagraphCollection; hits: Map<string, Word.RangeCollection> } = { hits: new Map() }
  const paragraphs = async () => {
    const collection = body.paragraphs
    collection.load(sets("1.3") ? "items/text,items/style,items/styleBuiltIn,items/tableNestingLevel" : "items/text,items/style")
    await context.sync()
    state.paragraphs = collection
    return collection
  }
  const revisions = () => {
    const changes = body.getTrackedChanges()
    changes.load("items/type")
    return changes
  }
  const item = (index: number) => {
    const found = state.paragraphs?.items[index]
    if (!found) throw Object.assign(new Error("paragraph moved"), { code: "ItemNotFound" })
    return found
  }
  return {
    async facts() {
      const tracking = sets("1.4") && sets("1.6")
      const protection = Office.context.requirements.isSetSupported("WordApiDesktop", "1.4")
      const fields = [...(tracking ? ["changeTrackingMode"] : []), ...(protection ? ["protectionType"] : [])]
      if (fields.length) document.load(fields.join(","))
      const changes = tracking ? revisions() : undefined
      const collection = await paragraphs()
      const reviewed = sets("1.4") ? collection.items.map((paragraph) => paragraph.getReviewedText("Current")) : undefined
      if (reviewed) await context.sync()
      const builtIn = sets("1.3")
      return {
        paragraphs: collection.items.map((paragraph, index) => ({
          text: reviewed ? reviewed[index]!.value : paragraph.text,
          style: paragraph.style,
          level: headingLevel(paragraph, builtIn),
          tableLevel: builtIn ? paragraph.tableNestingLevel : 0,
        })),
        readOnly:
          Office.context.document.mode === Office.DocumentMode.ReadOnly ||
          (protection && document.protectionType !== "NoProtection"),
        mode: tracking ? (TRACKING_MODES[document.changeTrackingMode] ?? null) : null,
        revisionCount: changes ? changes.items.length : null,
      }
    },
    async hits(index, find) {
      const found = item(index).search(searchText(find), { matchCase: true, matchWildcards: false })
      found.load("items/text")
      await context.sync()
      state.hits.set(`${index}\u0000${find}`, found)
      return found.items.length
    },
    async styleExists(name) {
      if (!sets("1.5")) return false
      const style = document.getStyles().getByNameOrNullObject(name)
      style.load("nameLocal")
      await context.sync()
      return !style.isNullObject
    },
    async setMode(mode) {
      document.changeTrackingMode = OFFICE_MODE[mode]
      await context.sync()
      document.load("changeTrackingMode")
      await context.sync()
      return TRACKING_MODES[document.changeTrackingMode] ?? null
    },
    async apply(edit) {
      if (edit.kind === "replace" || edit.kind === "delete") {
        const hit = state.hits.get(`${edit.paragraph}\u0000${edit.find}`)?.items[edit.occurrence - 1]
        if (!hit) throw Object.assign(new Error("anchor moved"), { code: "ItemNotFound" })
        if (edit.kind === "replace" && edit.replace !== "") wordEdit.insert(hit, edit.replace, "Replace")
        else wordEdit.remove(hit)
      } else if (edit.kind === "replaceWhole") {
        const paragraph = item(edit.paragraph)
        if (edit.replace !== "") wordEdit.insert(paragraph, edit.replace, "Replace")
        else wordEdit.remove(paragraph.getRange("Content"))
      } else if (edit.kind === "deleteWhole") {
        wordEdit.remove(item(edit.paragraph))
      } else {
        // A "\n" in the inserted text makes a paragraph break (SP-S3), so the new paragraph is
        // plain inserted text: one tracked insertion, no insertParagraph/insertHtml.
        if (edit.after >= 0) wordEdit.insert(item(edit.after), `\n${edit.text}`, "End")
        else wordEdit.insert(item(0), `${edit.text}\n`, "Start")
        if (edit.style !== undefined) {
          await context.sync()
          ;(await paragraphs()).items[edit.after + 1]!.style = edit.style
        }
      }
      await context.sync()
    },
    async revert(edit, before) {
      const collection = await paragraphs()
      const restoreText = (index: number) => {
        const paragraph = collection.items[index]
        if (!paragraph) return
        if (before[index]) wordEdit.insert(paragraph, before[index]!, "Replace")
        else wordEdit.remove(paragraph.getRange("Content"))
      }
      if (edit.kind === "insert") {
        const added = collection.items[edit.after + 1]
        if (added) wordEdit.remove(added)
      } else if (edit.kind === "deleteWhole") {
        const next = collection.items[edit.paragraph]
        if (next) wordEdit.insert(next, `${before[edit.paragraph]}\n`, "Start")
        else if (collection.items.length) wordEdit.insert(collection.items[collection.items.length - 1]!, `\n${before[edit.paragraph]}`, "End")
      } else restoreText(edit.paragraph)
      await context.sync()
    },
    async readBack(index) {
      const changes = revisions()
      const collection = await paragraphs()
      const paragraph = collection.items[index]
      const reviewed = paragraph?.getReviewedText("Current")
      if (reviewed) await context.sync()
      return { text: reviewed?.value ?? "", paragraphCount: collection.items.length, revisionCount: changes.items.length }
    },
  }
}

/** Executor of the three Word write actions (the pane runner reads it, row 45). */
export type WordWriteActions = {
  replace(args: unknown): Promise<WordActionOutcome>
  insertParagraph(args: unknown): Promise<WordActionOutcome>
  delete(args: unknown): Promise<WordActionOutcome>
}

/** The Office.js Word write executor; the pane controller wires it into the runner (row 45). */
export function wordWriteActions(): WordWriteActions {
  const run = (action: WordWriteAction) => (args: unknown) => {
    if (!parseEdit(action, args)) return Promise.resolve(writeRefusal(action, "OFFICE_INVALID_ARGS", ARGS_TEXT[action]))
    if (!Office.context.requirements.isSetSupported("WordApi", "1.1"))
      return Promise.resolve(writeRefusal(action, "OFFICE_API_ERROR", "Word does not support WordApi 1.1."))
    return Word.run((context) => wordEditOutcome(officeEditIO(context), action, args)).catch((error: unknown) =>
      writeApiError(action, error),
    )
  }
  return { replace: run("office_word_replace"), insertParagraph: run("office_word_insert_paragraph"), delete: run("office_word_delete") }
}
