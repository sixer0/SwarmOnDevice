// Prompt composition (FS FR-23..FR-27, FR-23a; REG §7.4, §8.2; 1.3.5 register §7, §8.2,
// §8.4, §10.9). Pure: no Office.js, no SDK.
import {
  OFFICE_BODY_LIMIT_BYTES,
  OFFICE_CONTEXT_SELECTION,
  OFFICE_CONTEXT_WHOLE,
  OFFICE_DATA_ID_HEX_CHARS,
  OFFICE_DATA_TAG,
  OFFICE_HOST_WORD,
  OFFICE_HOSTS,
  OFFICE_SELECTION_MAX_CELLS,
  OFFICE_SELECTION_TEXT_MAX_CHARS,
  OFFICE_TITLE_MAX_CHARS,
} from "../constants"
import { valuesToTsv, type ExcelValue } from "../excel"

export type OfficeHost = (typeof OFFICE_HOSTS)[number]
// The read scope of a host adapter, and the scope of a legacy (before 1.3.5) context tag.
export type ContextScope = typeof OFFICE_CONTEXT_SELECTION | typeof OFFICE_CONTEXT_WHOLE

export type TextPart = { type: "text"; text: string }
// FR-27 / REG §7.4: the body carries `parts` only, 1 or 2 text parts.
/** @internal test seam */
export type PromptBody = { parts: TextPart[] }

// `office_read_outline` as the pane ran it (actions/word.ts, actions/excel.ts): `data` on
// success, a code when refused. Structural, so both action outcome types fit.
export type OutlineRead = { ok: boolean; code?: string; data?: Record<string, unknown> }

// The current selection as the host adapter read it at Send (FR-01). Excel: the
// sheet-qualified Range.address and its values.
type SelectionRead = { host: "Word"; text: string } | { host: "Excel"; address: string; values: ExcelValue[][] }

// Tag of the sent turn (AC-FI1-2): K01 without a selection, K02 with `target`.
type ContextTag = { kind: "file"; target?: string }

type ComposedPrompt = { body: PromptBody; tag: ContextTag }

// FR-23a (D15): Word context: every \r becomes \n and every U+0002 (footnote
// reference mark) is removed. Excel context is returned unchanged (FR-10 owns it).
export function normaliseContext(host: OfficeHost, context: string) {
  if (host !== OFFICE_HOST_WORD) return context
  return context.replaceAll("\r", "\n").replaceAll("\u0002", "")
}

// ---------- untrusted-data envelope, pane half (register §8.2, SEC-1, SEC-2) ----------

// Register §8.4: the context tag line of the first text part.
const CONTEXT_TAG_LINE = { Word: "[Office context: Word document]", Excel: "[Office context: Excel workbook]" } as const

// Characters that render as nothing; dropped from the detection copy so they cannot split
// the tag name (soft hyphen, zero-width space/joiners, word joiner, BOM).
const INVISIBLE = /[\u00ad\u200b-\u200d\u2060\ufeff]/
const BREAKOUT = new RegExp(`<\\s*[/\\\\]?\\s*${OFFICE_DATA_TAG}`, "g")

// SEC-2: any `<` (or a form NFKC folds to `<`, such as fullwidth `＜`), optional whitespace,
// an optional `/` or `\`, optional whitespace and the tag name, in any case or width, is
// escaped: its `<` becomes `&lt;`. Detection runs on an NFKC-folded, lower-cased copy built
// one code point at a time, so every folded index maps back to the original character.
/** @internal test seam */
export function escapeData(text: string) {
  let folded = ""
  const origin: number[] = []
  for (let index = 0; index < text.length; ) {
    const char = String.fromCodePoint(text.codePointAt(index)!)
    const fold = INVISIBLE.test(char) ? "" : char.normalize("NFKC").toLowerCase()
    for (let k = 0; k < fold.length; k++) origin.push(index)
    folded += fold
    index += char.length
  }
  const starts = new Set([...folded.matchAll(BREAKOUT)].map((match) => origin[match.index]!))
  if (starts.size === 0) return text
  let out = ""
  for (let index = 0; index < text.length; ) {
    const char = String.fromCodePoint(text.codePointAt(index)!)
    out += starts.has(index) ? "&lt;" : char
    index += char.length
  }
  return out
}

// Register §8.2: `n` is OFFICE_DATA_ID_HEX_CHARS hex characters from a CSPRNG, per envelope.
function dataID() {
  const bytes = crypto.getRandomValues(new Uint8Array(OFFICE_DATA_ID_HEX_CHARS / 2))
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

type EnvelopeKind = "outline" | "read" | "selection"

function envelope(host: OfficeHost, kind: EnvelopeKind, content: string) {
  const n = dataID()
  const source = host === OFFICE_HOST_WORD ? "word" : "excel"
  return `<${OFFICE_DATA_TAG} source="${source}" kind="${kind}" n="${n}">\n${escapeData(content)}\n</${OFFICE_DATA_TAG} n="${n}">`
}

// A cut never leaves half of a surrogate pair.
function cutText(text: string, max: number) {
  if (text.length <= max) return text
  const cut = text.slice(0, max)
  const last = cut.charCodeAt(cut.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut
}

// The tag target (K02 {{target}}) from the content of a selection envelope, so a live turn
// and a restored one (views/controller.ts) show the same: Excel, the cells part of the
// address on the first line; Word, the start of the text on one line, at most 40
// characters, in quotes. Shown in the pane only, never sent.
const TARGET_MAX_CHARS = 40
export function selectionTarget(source: "word" | "excel", content: string) {
  if (source === "excel") {
    const address = content.split("\n")[0]!
    return address.slice(address.lastIndexOf("!") + 1)
  }
  const line = content.replace(/\s+/g, " ").trim()
  return line.length > TARGET_MAX_CHARS ? `“${cutText(line, TARGET_MAX_CHARS - 1)}…”` : `“${line}”`
}

// The selection reference (AC-CTX-1): Word, the selected text within
// OFFICE_SELECTION_TEXT_MAX_CHARS; Excel, the address then the values as TSV within
// OFFICE_SELECTION_MAX_CELLS (whole rows from the top). Undefined when nothing is selected
// (Word: blank text; Excel: every cell empty). `note` is pane text placed after the envelope.
function selectionPart(selection: SelectionRead | undefined) {
  if (!selection) return undefined
  if (selection.host === "Word") {
    const text = normaliseContext("Word", selection.text)
    if (text.trim() === "") return undefined
    const kept = cutText(text, OFFICE_SELECTION_TEXT_MAX_CHARS)
    const note =
      kept.length < text.length ? `[Selection cut: first ${kept.length} of ${text.length} characters]` : undefined
    return { content: kept, target: selectionTarget("word", kept), note }
  }
  // C22 (1.3.5 BK-D2): the host loads only the capped block, so the selection's size is taken
  // from its address (rows x columns of the A1 range); values are the fallback.
  const values = selection.values
  const size = addressSize(selection.address) ?? { rows: values.length, columns: values[0]?.length ?? 0 }
  const total = size.rows * size.columns
  const cap = selectionCap(size.rows, size.columns)
  const kept = values.slice(0, cap.rows).map((row) => row.slice(0, cap.columns))
  const count = kept.length * cap.columns
  const note = count < total ? `[Selection cut: first ${count} of ${total} cells]` : undefined
  // An empty selection is no selection; an empty first block of a larger one still names it.
  if (valuesToTsv(kept) === "" && !note) return undefined
  const content = `${selection.address}\n${valuesToTsv(kept)}`
  return { content, target: selectionTarget("excel", content), note }
}

/**
 * C22 (1.3.5 BK-D2): the block of an Excel selection that reaches the prompt, whole rows from
 * the top within OFFICE_SELECTION_MAX_CELLS. The Excel host loads only this block.
 */
export function selectionCap(rowCount: number, columnCount: number) {
  const columns = Math.min(columnCount, OFFICE_SELECTION_MAX_CELLS)
  const rows = Math.min(rowCount, Math.max(1, Math.floor(OFFICE_SELECTION_MAX_CELLS / Math.max(1, columns))))
  return { rows, columns }
}

const SHEET_ROWS = 1_048_576
const SHEET_COLUMNS = 16_384

// Rows x columns of the cells part of a Range.address ("Sheet1!B2:D9", "'Q 1'!C:C", "Sheet1!3:5").
function addressSize(text: string) {
  const cells = text.slice(text.lastIndexOf("!") + 1).replaceAll("$", "")
  const ends = cells.split(":")
  if (ends.length > 2) return undefined
  const parts = ends.map((end) => /^([A-Z]{1,3})?(\d{1,7})?$/i.exec(end))
  if (parts.some((part) => !part || (!part[1] && !part[2]))) return undefined
  const column = (letters: string) => [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0)
  const [first, last] = [parts[0]!, parts[parts.length - 1]!]
  const rows = first[2] && last[2] ? Math.abs(Number(last[2]) - Number(first[2])) + 1 : SHEET_ROWS
  const columns = first[1] && last[1] ? Math.abs(column(last[1]) - column(first[1])) + 1 : SHEET_COLUMNS
  return { rows, columns }
}

// FR-23 / FR-24, 1.3.5 FI-1 (register §7, §10.9): every turn sends two text parts. Part 1 is
// the tag line, the outline envelope (`kind="outline"`, without `fullText` / `cells`), then
// `fullText` (Word) or `cells` (Excel) in a `kind="read"` envelope when the outline carries
// them (small-file bound), then the selection reference (`kind="selection"`). Part 2 is the
// instruction. An outline the pane could not read leaves a pane line with its code only.
export function composePrompt(input: {
  host: OfficeHost
  outline: OutlineRead
  selection?: SelectionRead
  instruction: string
}): ComposedPrompt {
  const lines: string[] = [CONTEXT_TAG_LINE[input.host]]
  const data = input.outline.ok ? input.outline.data : undefined
  if (data) {
    const { fullText, cells, ...outline } = data
    lines.push(envelope(input.host, "outline", JSON.stringify(outline)))
    if (typeof fullText === "string") lines.push(envelope(input.host, "read", fullText))
    if (Array.isArray(cells)) lines.push(envelope(input.host, "read", JSON.stringify(cells)))
  } else {
    const code = /^[A-Z][A-Z_]{0,63}$/.test(input.outline.code ?? "") ? input.outline.code : "OFFICE_API_ERROR"
    lines.push(`[Outline unavailable: ${code}]`)
  }
  const selection = selectionPart(input.selection)
  if (selection) {
    lines.push(envelope(input.host, "selection", selection.content))
    if (selection.note) lines.push(selection.note)
  }
  return {
    body: {
      parts: [
        { type: "text", text: lines.join("\n") },
        { type: "text", text: input.instruction },
      ],
    },
    tag: selection ? { kind: "file", target: selection.target } : { kind: "file" },
  }
}

// FR-25: UTF-8 byte length of the JSON request body.
export function bodyBytes(body: PromptBody) {
  return new TextEncoder().encode(JSON.stringify(body)).byteLength
}

// FR-25: exactly 2 MiB is allowed; one byte more is refused with office.error.tooLarge.
/** @internal test seam */
export function checkBodySize(body: PromptBody) {
  return bodyBytes(body) <= OFFICE_BODY_LIMIT_BYTES ? ("ok" as const) : ("office.error.tooLarge" as const)
}

// FR-26: Send is disabled while the instruction is blank or whitespace only.
export function canSend(instruction: string) {
  return instruction.trim() !== ""
}

// The one gate in front of prompt_async: FR-26 (blank), SC-50 (no send before the
// provider disclosure is acknowledged for this host), FR-25 (size). Undefined = send.
export function sendBlocker(input: { instruction: string; acknowledged: boolean; body: PromptBody }) {
  if (!canSend(input.instruction)) return "blank" as const
  if (!input.acknowledged) return "disclosure" as const
  if (checkBodySize(input.body) !== "ok") return "office.error.tooLarge" as const
  return undefined
}

// FR-32: session title = first line of the instruction, cut to 200 characters
// (UTF-16 code units, the unit the server counts). A cut never leaves a lone high
// surrogate at the end.
export function sessionTitle(instruction: string) {
  const line = instruction.trimStart().split(/\r\n|\r|\n/)[0] ?? ""
  if (line.length <= OFFICE_TITLE_MAX_CHARS) return line
  const cut = line.slice(0, OFFICE_TITLE_MAX_CHARS)
  const last = cut.charCodeAt(cut.length - 1)
  return last >= 0xd800 && last <= 0xdbff ? cut.slice(0, -1) : cut
}

// FR-04 / FR-13: text written to the document (Insert, Replace, Excel matrix) and to the
// clipboard (Copy) = reply text with \r\n normalised to \n, leading whitespace-only lines
// removed (M8-02b, C91: thinker replies start with "\n\n"), and trailing line breaks
// removed. The first non-empty line keeps its own indentation; inner breaks are kept.
// The thread may still show the raw reply.
// For the Excel matrix (`tabRows`) a leading line holding a tab is a row of empty cells, not a blank line, so only
// lines of spaces are dropped there (M12 CR-3: the matrix keeps its shape).
export function writeText(reply: string, opts: { tabRows?: boolean } = {}) {
  return reply
    .replaceAll("\r\n", "\n")
    .replace(opts.tabRows ? /^(?: *\n)+/ : /^(?:[ \t]*\n)+/, "")
    .replace(/[\r\n]+$/, "")
}
