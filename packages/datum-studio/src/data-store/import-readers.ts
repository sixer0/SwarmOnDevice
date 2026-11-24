/**
 * Swarm 1.3.7 group G row G-3a: the text readers of `studio_data_import` (spec G 3.2 lines 126-136; register rev 2
 * section 5 rows 19 and 21; security R-G4 hostile files).
 *
 * Every reader turns file bytes into one `ImportTable`: the header labels as written in the source and the data rows
 * as text cells, each with its `sourceRow` (CSV and Markdown: the 1-based line where the record starts; JSON: the
 * 1-based position in the array). Cells are kept as read; typing happens at upsert through the concept type.
 *
 * Caps (R-G4), all refused `DATA_IMPORT_TOO_LARGE` while reading, never after the whole file was turned into rows:
 * rows `IMPORT_ROWS_MAX`, columns `IMPORT_COLUMNS_MAX`, cell (and header label) `IMPORT_CELL_MAX_BYTES` UTF-8 bytes.
 * The file-size cap is the file reader's (import-file.ts), checked from `fstat` before a byte is read.
 *
 * Refused `DATA_IMPORT_FORMAT` (`details.reason`): `encoding` (bytes that are not valid UTF-8), `binary` (a NUL
 * character: not a text table), `no-header`, `csv-quote` (a quote never closed), `row-too-wide` (a row with more
 * non-empty cells than the header), `table-not-found`, `json-parse`, `json-pointer`, `json-shape`, `format-unknown`,
 * `header-row` (headerRow given for a format without one). XLSX reasons are listed in import-xlsx.ts.
 *
 * File text is data, never instructions (R-G6): nothing here interprets a cell; the tool layer fences what it returns.
 *
 * Time budget (G-V5 V5-B, security review M-1; spec R-G4 "time budget"): `readTable` fixes a deadline when it starts
 * (`ReadCaps.deadline`, else now + `timeBudgetMs`, default `IMPORT_TIME_BUDGET_MS`) and every reader checks it per row
 * (and the XLSX reader per inflate chunk and per batch of tags); past it the read is refused `DATA_IMPORT_TOO_LARGE`
 * `time`, the code of every other import cap. The reads are synchronous on the DS host thread, so this is what bounds
 * how long one hostile file can hold the host.
 *
 * The Markdown table scanner (`markdownTables`) is shared with the `DATA_RAW_IN_MARKDOWN` counter (raw-table.ts,
 * G-V5 V5-B G4-6), so the warning counts the rows an import would load.
 *
 * G-3b (writer 2 of 2 of this file) added `readXlsx`: the container, ZIP, XML and cell work is import-xlsx.ts; here the
 * header is shaped from the merged ranges and the same caps and row fitting as the text formats apply.
 */
import { DataToolError } from "./codes.ts"
import {
  IMPORT_CELL_MAX_BYTES,
  IMPORT_COLUMNS_MAX,
  IMPORT_ROWS_MAX,
  IMPORT_TIME_BUDGET_MS,
  type ImportEncoding,
  type ImportFormat,
} from "./constants.ts"
import { checkImportDeadline, readXlsxSheet, XLSX_CAPS, type ImportDeadline, type XlsxMerge } from "./import-xlsx.ts"

/** One table read from a source file. `rows[i].cells[j]` belongs to `header[j]`; `null` = no value in the source. */
export interface ImportTable {
  header: string[]
  rows: ImportRow[]
  /** XLSX: the sheet that was read. */
  sheet?: string
  /** XLSX (R-G5): formula cells read (cached value taken, never evaluated), and those without a cached value. */
  formulas?: { count: number; withoutValue: number }
}

interface ImportRow {
  sourceRow: number
  cells: (string | null)[]
}

/** What the reader needs besides the bytes (spec 3.2 inputs, already defaulted by the caller). */
interface ReadOptions {
  format: ImportFormat
  encoding: ImportEncoding
  /** 1-based header row: CSV counts records; XLSX is the sheet's row number as Excel shows it. */
  headerRow: number
  /** Markdown, 1-based. */
  tableIndex: number
  /** JSON, RFC 6901; "" = the whole document. */
  jsonPointer: string
  /** XLSX: the sheet name; default the first visible sheet. */
  sheet?: string
}

/** Caps of a read; the defaults are the register's (#19, #20). Tests may pass smaller values. */
export interface ReadCaps {
  rows: number
  columns: number
  cellBytes: number
  /** XLSX total declared uncompressed bytes (#20); default `XLSX_UNCOMPRESSED_MAX_BYTES`. */
  xlsxUncompressedBytes?: number
  /** XLSX declared uncompressed / file size (#20); default `XLSX_RATIO_MAX`. */
  xlsxRatio?: number
  /** Time budget of one read in ms (R-G4); default `IMPORT_TIME_BUDGET_MS`. */
  timeBudgetMs?: number
  /** Absolute deadline on the `performance.now()` clock; wins over `timeBudgetMs` (a caller that already spent time). */
  deadline?: number
}

function deadlineOf(caps: ReadCaps): ImportDeadline {
  const budgetMs = caps.timeBudgetMs ?? IMPORT_TIME_BUDGET_MS
  return { at: caps.deadline ?? performance.now() + budgetMs, budgetMs }
}

export const IMPORT_CAPS: Readonly<ReadCaps> = Object.freeze({ rows: IMPORT_ROWS_MAX, columns: IMPORT_COLUMNS_MAX, cellBytes: IMPORT_CELL_MAX_BYTES })

function formatError(reason: string, message: string, details: Record<string, unknown> = {}): DataToolError {
  return new DataToolError("DATA_IMPORT_FORMAT", message, { reason, ...details })
}

function tooLarge(what: "rows" | "columns" | "cell", max: number, details: Record<string, unknown> = {}): DataToolError {
  const unit = what === "cell" ? "bytes per cell" : what
  return new DataToolError("DATA_IMPORT_TOO_LARGE", `the file has more than ${max} ${unit}; split it or import a smaller extract.`, { limit: what, max, ...details })
}

// ---- format from the extension ----

const EXTENSION_FORMAT: Readonly<Record<string, ImportFormat>> = {
  ".csv": "csv",
  ".tsv": "csv",
  ".txt": "csv",
  ".md": "md",
  ".markdown": "md",
  ".json": "json",
  ".xlsx": "xlsx",
}

/** `format` given wins; otherwise the file extension decides (spec 3.2 line 126 "else from extension"). */
export function formatOf(given: ImportFormat | undefined, filePath: string): ImportFormat {
  if (given) return given
  const dot = filePath.lastIndexOf(".")
  const ext = dot >= 0 ? filePath.slice(dot).toLowerCase() : ""
  const f = EXTENSION_FORMAT[ext]
  if (!f) throw formatError("format-unknown", `the format of ${ext || "a file without extension"} is not known; pass format csv, md, json or xlsx.`, { extension: ext })
  return f
}

// ---- decoding ----

/** Bytes -> text. UTF-8 is strict (a BOM is dropped); windows-1252 maps every byte. A NUL character is refused. */
export function decodeText(bytes: Uint8Array, encoding: ImportEncoding): string {
  let text: string
  if (encoding === "windows-1252") {
    text = new TextDecoder("windows-1252").decode(bytes)
  } else {
    try {
      text = new TextDecoder("utf-8", { fatal: true, ignoreBOM: false }).decode(bytes)
    } catch {
      throw formatError("encoding", "the file is not valid UTF-8; pass encoding windows-1252 if it was saved by an older Windows program.", { encoding })
    }
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  if (text.includes("\u0000")) throw formatError("binary", "the file holds NUL characters, so it is not a text table; check the path and the format.")
  return text
}

const encoder = new TextEncoder()
function byteLength(s: string): number {
  // Fast path: a string of at most cap/3 UTF-16 units cannot exceed the cap in UTF-8.
  return encoder.encode(s).length
}

/** Applies the column and cell caps to the header and a row as soon as they are read. */
class CapGuard {
  readonly caps: ReadCaps
  readonly deadline: ImportDeadline
  private count = 0
  constructor(caps: ReadCaps) {
    this.caps = caps
    this.deadline = deadlineOf(caps)
    checkImportDeadline(this.deadline)
  }
  /** The time budget (R-G4): called per row by `row`, and by loops that read lines without making rows. */
  tick(): void {
    checkImportDeadline(this.deadline)
  }
  header(labels: readonly string[]): void {
    if (labels.length > this.caps.columns) throw tooLarge("columns", this.caps.columns, { columns: labels.length })
    for (const l of labels) this.cell(l, 0)
  }
  cell(value: string, sourceRow: number): void {
    if (value.length * 3 > this.caps.cellBytes && byteLength(value) > this.caps.cellBytes) throw tooLarge("cell", this.caps.cellBytes, { sourceRow })
  }
  row(cells: readonly (string | null)[], sourceRow: number): void {
    if (++this.count > this.caps.rows) throw tooLarge("rows", this.caps.rows, { sourceRow })
    this.tick()
    for (const c of cells) if (c !== null) this.cell(c, sourceRow)
  }
}

/**
 * A data row against its header: missing cells are `null`; extra cells are dropped when empty (a trailing
 * delimiter) and refused otherwise, so no value is silently lost or put under the wrong header.
 */
function fitRow(cells: (string | null)[], width: number, sourceRow: number): (string | null)[] {
  if (cells.length > width) {
    for (let i = width; i < cells.length; i++) {
      const c = cells[i]
      if (c !== null && c.trim() !== "") throw formatError("row-too-wide", `line ${sourceRow} has more values than the header has columns; fix the row or the header.`, { sourceRow, cells: cells.length, header: width })
    }
    return cells.slice(0, width)
  }
  while (cells.length < width) cells.push(null)
  return cells
}

function requireHeader(header: string[] | undefined, what: string): string[] {
  if (!header || header.length === 0 || header.every((h) => h.trim() === "")) {
    throw formatError("no-header", `${what} has no header row; the first row of the table must name its columns.`)
  }
  return header
}

// ---- CSV (RFC 4180, delimiter sniffed) ----

const CSV_DELIMITERS = [",", ";", "\t", "|"] as const

/** The delimiter used most often outside quotes on the header line; ties go to the earlier candidate. */
function sniffDelimiter(line: string): string {
  let best: string = ","
  let bestCount = 0
  for (const d of CSV_DELIMITERS) {
    let n = 0
    let quoted = false
    for (const ch of line) {
      if (ch === '"') quoted = !quoted
      else if (!quoted && ch === d) n++
    }
    if (n > bestCount) {
      best = d
      bestCount = n
    }
  }
  return best
}

/**
 * Streams CSV records: each record with the 1-based line it starts on. Quoted fields may hold the delimiter, line
 * breaks and doubled quotes. A record that is one empty field (a blank line) is skipped.
 */
function* csvRecords(text: string, delimiter: string): Generator<{ line: number; cells: string[] }> {
  const n = text.length
  let i = 0
  let line = 1
  while (i < n) {
    const start = line
    const cells: string[] = []
    let field = ""
    let endOfRecord = false
    while (!endOfRecord) {
      if (i < n && text[i] === '"') {
        // quoted field
        i++
        let closed = false
        let chunkStart = i
        while (i < n) {
          const ch = text[i]
          if (ch === '"') {
            field += text.slice(chunkStart, i)
            if (text[i + 1] === '"') {
              field += '"'
              i += 2
              chunkStart = i
              continue
            }
            i++
            closed = true
            break
          }
          if (ch === "\n") line++
          i++
        }
        if (!closed) throw formatError("csv-quote", `a quoted value that starts on line ${start} is never closed.`, { sourceRow: start })
        // text after the closing quote up to the delimiter is kept as written (lenient)
        const restStart = i
        while (i < n && text[i] !== delimiter && text[i] !== "\n" && text[i] !== "\r") i++
        field += text.slice(restStart, i)
      } else {
        const fs = i
        while (i < n && text[i] !== delimiter && text[i] !== "\n" && text[i] !== "\r") i++
        field = text.slice(fs, i)
      }
      cells.push(field)
      field = ""
      if (i >= n) {
        endOfRecord = true
      } else if (text[i] === delimiter) {
        i++
      } else {
        // \r\n, \n or a lone \r ends the record
        if (text[i] === "\r") i++
        if (i < n && text[i] === "\n") i++
        line++
        endOfRecord = true
      }
    }
    if (cells.length === 1 && cells[0] === "") continue
    yield { line: start, cells }
  }
}

function readCsv(text: string, opts: ReadOptions, caps: ReadCaps = IMPORT_CAPS): ImportTable {
  const guard = new CapGuard(caps)
  // the delimiter is sniffed on the header line (headerRow counts records; before the header, lines are close enough)
  const lines = text.split(/\r\n|\n|\r/, opts.headerRow + 1)
  const delimiter = sniffDelimiter(lines[Math.min(opts.headerRow, lines.length) - 1] ?? "")
  let header: string[] | undefined
  const rows: ImportRow[] = []
  let k = 0
  for (const rec of csvRecords(text, delimiter)) {
    k++
    if (k < opts.headerRow) {
      guard.tick()
      continue
    }
    if (k === opts.headerRow) {
      header = rec.cells.map((c) => c.trim())
      guard.header(header)
      continue
    }
    const cells = fitRow(rec.cells, header!.length, rec.line)
    guard.row(cells, rec.line)
    rows.push({ sourceRow: rec.line, cells })
  }
  return { header: requireHeader(header, "the CSV file"), rows }
}

// ---- Markdown (GFM pipe tables) ----

const SEPARATOR_CELL = /^:?-+:?$/
const FENCE = /^ {0,3}(`{3,}|~{3,})/

/** GFM row cells: one outer pipe each side removed, split on unescaped pipes, `\|` -> `|`, trimmed. */
function splitPipeRow(line: string): string[] {
  let s = line.trim()
  if (s.startsWith("|")) s = s.slice(1)
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1)
  const cells: string[] = []
  let cur = ""
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (ch === "\\" && s[i + 1] === "|") {
      cur += "|"
      i++
    } else if (ch === "|") {
      cells.push(cur.trim())
      cur = ""
    } else {
      cur += ch
    }
  }
  cells.push(cur.trim())
  return cells
}

function isSeparator(line: string, width: number): boolean {
  if (!line.includes("-")) return false
  const cells = splitPipeRow(line)
  return cells.length === width && cells.every((c) => SEPARATOR_CELL.test(c))
}

/** Markdown text -> lines; `\r\n`, `\n` and a lone `\r` each end a line (line i is source line i + 1). */
export function markdownLines(text: string): string[] {
  return text.split(/\r\n|\n|\r/)
}

/** One GFM pipe table: its header line, its cells, and its body lines `[bodyStart, bodyEnd)` (0-based line indexes). */
interface MarkdownTable {
  headerLine: number
  header: string[]
  bodyStart: number
  bodyEnd: number
}

/**
 * The GFM pipe tables of `lines` in order (G-V5 V5-B G4-6: the one scanner of the importer and of the
 * `DATA_RAW_IN_MARKDOWN` counter). A table is a line with a pipe followed by a delimiter row with as many cells; its
 * body runs until a blank line, a line without a pipe, or a code fence (a new block, as GFM). Tables inside fenced code
 * blocks are not tables. `tick` is called per line looked at (the importer's time budget).
 */
export function* markdownTables(lines: readonly string[], tick: () => void = () => {}): Generator<MarkdownTable> {
  let fence: string | null = null
  for (let i = 0; i + 1 < lines.length; i++) {
    tick()
    const line = lines[i]!
    const f = FENCE.exec(line)
    if (f) {
      const mark = f[1]!
      if (fence === null) fence = mark
      else if (mark[0] === fence[0] && mark.length >= fence.length) fence = null
      continue
    }
    if (fence !== null || !line.includes("|")) continue
    const header = splitPipeRow(line)
    if (!isSeparator(lines[i + 1]!, header.length)) continue
    let j = i + 2
    while (j < lines.length && lines[j]!.trim() !== "" && lines[j]!.includes("|") && !FENCE.test(lines[j]!)) {
      tick()
      j++
    }
    yield { headerLine: i, header, bodyStart: i + 2, bodyEnd: j }
    i = j - 1
  }
}

/** Table `tableIndex` (1-based) of a Markdown text; tables inside fenced code blocks are not counted. */
function readMarkdown(text: string, opts: ReadOptions, caps: ReadCaps = IMPORT_CAPS): ImportTable {
  const guard = new CapGuard(caps)
  const lines = markdownLines(text)
  let found = 0
  for (const t of markdownTables(lines, () => guard.tick())) {
    found++
    if (found !== opts.tableIndex) continue
    const header = t.header
    requireHeader(header, `table ${found}`)
    guard.header(header)
    const rows: ImportRow[] = []
    for (let j = t.bodyStart; j < t.bodyEnd; j++) {
      const cells = fitRow(splitPipeRow(lines[j]!), header.length, j + 1)
      guard.row(cells, j + 1)
      rows.push({ sourceRow: j + 1, cells })
    }
    return { header, rows }
  }
  throw formatError("table-not-found", `the file has ${found} Markdown table(s); table ${opts.tableIndex} does not exist.`, { tables: found, tableIndex: opts.tableIndex })
}

// ---- JSON (array of objects, one level flattened) ----

/** RFC 6901 pointer into a parsed document; own properties only. */
function resolvePointer(doc: unknown, pointer: string): unknown {
  if (pointer === "") return doc
  if (!pointer.startsWith("/")) throw formatError("json-pointer", `jsonPointer must be "" or start with "/" (RFC 6901).`)
  let cur: unknown = doc
  for (const raw of pointer.slice(1).split("/")) {
    const key = raw.replace(/~1/g, "/").replace(/~0/g, "~")
    if (Array.isArray(cur)) {
      if (!/^(0|[1-9][0-9]*)$/.test(key) || Number(key) >= cur.length) throw formatError("json-pointer", "jsonPointer does not lead to a value in the file.")
      cur = cur[Number(key)]
    } else if (cur !== null && typeof cur === "object" && Object.prototype.hasOwnProperty.call(cur, key)) {
      cur = (cur as Record<string, unknown>)[key]
    } else {
      throw formatError("json-pointer", "jsonPointer does not lead to a value in the file.")
    }
  }
  return cur
}

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return v !== null && typeof v === "object" && !Array.isArray(v)
}

/** A leaf as text: strings as written, numbers and booleans in their JSON form, objects and arrays as JSON text. */
function jsonCell(v: unknown, sourceRow: number): string | null {
  if (v === null || v === undefined) return null
  if (typeof v === "string") return v
  if (typeof v === "number" || typeof v === "boolean") return JSON.stringify(v)
  try {
    return JSON.stringify(v)
  } catch {
    throw formatError("json-shape", `element ${sourceRow} holds a value nested too deeply to keep as text.`, { sourceRow })
  }
}

export function readJson(text: string, opts: ReadOptions, caps: ReadCaps = IMPORT_CAPS): ImportTable {
  const guard = new CapGuard(caps)
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch (e) {
    throw formatError("json-parse", "the file is not valid JSON (or is nested too deeply to read).", { error: e instanceof RangeError ? "depth" : "syntax" })
  }
  const target = resolvePointer(doc, opts.jsonPointer)
  if (!Array.isArray(target)) {
    throw formatError("json-shape", "the import reads an array of objects; give jsonPointer to the array inside the file (e.g. /data/items).", { pointer: opts.jsonPointer })
  }
  if (target.length > caps.rows) throw tooLarge("rows", caps.rows, { rows: target.length })
  // labels in first-seen order; a Map keeps "__proto__" and friends as plain data
  const index = new Map<string, number>()
  const header: string[] = []
  const flat: Map<string, string | null>[] = []
  const label = (l: string) => {
    if (!index.has(l)) {
      index.set(l, header.length)
      header.push(l)
      if (header.length > caps.columns) throw tooLarge("columns", caps.columns, { columns: header.length })
      guard.cell(l, 0)
    }
  }
  target.forEach((el, k) => {
    guard.tick()
    const sourceRow = k + 1
    if (!isPlainObject(el)) throw formatError("json-shape", `element ${sourceRow} is not an object; the import reads an array of objects.`, { sourceRow })
    const m = new Map<string, string | null>()
    for (const key of Object.keys(el)) {
      const v = el[key]
      if (isPlainObject(v)) {
        for (const sub of Object.keys(v)) {
          const l = `${key}.${sub}`
          label(l)
          m.set(l, jsonCell(v[sub], sourceRow))
        }
      } else {
        label(key)
        m.set(key, jsonCell(v, sourceRow))
      }
    }
    flat.push(m)
  })
  requireHeader(header, "the JSON array")
  const rows: ImportRow[] = flat.map((m, k) => {
    const cells = header.map((h) => (m.has(h) ? m.get(h)! : null))
    guard.row(cells, k + 1)
    return { sourceRow: k + 1, cells }
  })
  return { header, rows }
}

// ---- XLSX (G-3b; the archive, XML and cells are import-xlsx.ts) ----

const cellKey = (r: number, c: number) => r * 16_385 + c
const label = (s: string | undefined) => (s ?? "").replace(/\s+/g, " ").trim()

/**
 * The header of sheet row `H`. Excel headers are often merged:
 * - a header cell inside a vertical merge from above (`No` over rows 3-4) takes the merge's text;
 * - a two-level header takes the group from the row directly above when that row holds a horizontal merge that ends
 *   there and spans several columns, but not every header column (that is a title): `Harga Satuan (Rp) / Material`;
 * - the other columns of a horizontal merge in the header row itself stay unlabelled (no silent copies of a title).
 * Whitespace runs (line breaks inside a cell) become one space. Trailing unlabelled columns are dropped.
 */
function xlsxHeader(H: number, merges: readonly XlsxMerge[], kept: ReadonlyMap<number, string>): string[] {
  const at = (r: number, c: number) => kept.get(cellKey(r, c))
  const base = (c: number): string => {
    const m = merges.find((x) => x.r0 <= H && H <= x.r1 && x.c0 <= c && c <= x.c1)
    if (!m) return label(at(H, c))
    return m.c0 === c ? label(at(m.r0, m.c0)) : ""
  }
  let width = 0
  for (const k of kept.keys()) if (Math.floor(k / 16_385) === H) width = Math.max(width, k % 16_385)
  for (const m of merges) if (m.r0 <= H && H <= m.r1) width = Math.max(width, m.c0)
  const bases: string[] = []
  for (let c = 1; c <= width; c++) bases.push(base(c))
  while (bases.length > 0 && bases[bases.length - 1] === "") bases.pop()
  const first = bases.findIndex((b) => b !== "") + 1
  const last = bases.length
  const groups = merges.filter((m) => m.r1 === H - 1 && m.c1 > m.c0 && !(m.c0 <= first && m.c1 >= last))
  return bases.map((b, i) => {
    const c = i + 1
    const own = merges.find((x) => x.r0 <= H && H <= x.r1 && x.c0 <= c && c <= x.c1)
    if (own && own.r0 < H) return b // a vertical merge from above already is the full label
    const g = groups.find((m) => m.c0 <= c && c <= m.c1)
    const gl = g ? label(at(g.r0, g.c0)) : ""
    return gl && b ? `${gl} / ${b}` : b || gl
  })
}

/**
 * One sheet of an .xlsx file as a table. `headerRow` is the sheet row number (as Excel shows it); rows above it are
 * skipped, `sourceRow` is the sheet row number, rows without any value are skipped, data cells are as read (a merged
 * section row keeps its text in its first cell only). Caps as the text formats, plus the XLSX caps (#20).
 */
function readXlsx(bytes: Uint8Array, opts: ReadOptions, caps: ReadCaps = IMPORT_CAPS): ImportTable {
  const guard = new CapGuard(caps)
  const H = opts.headerRow
  let merges: readonly XlsxMerge[] = []
  const tops = new Set<number>()
  const kept = new Map<number, string>()
  let header: string[] | undefined
  const rows: ImportRow[] = []
  const makeHeader = (): string[] => {
    const h = requireHeader(xlsxHeader(H, merges, kept), `row ${H} of the sheet`)
    guard.header(h)
    return h
  }
  const result = readXlsxSheet(
    bytes,
    opts.sheet,
    {
      merges(list) {
        merges = list
        for (const m of list) if (m.r0 <= H && m.r1 >= H - 1) tops.add(cellKey(m.r0, m.c0))
      },
      row(r, cells) {
        if (r <= H) {
          for (const [c, v] of cells) if (r >= H - 1 || tops.has(cellKey(r, c))) kept.set(cellKey(r, c), v)
          if (r === H) header = makeHeader()
          return
        }
        if (!header) header = makeHeader()
        let max = header.length
        for (const [c] of cells) if (c > max) max = c
        const dense: (string | null)[] = new Array<string | null>(max).fill(null)
        let any = false
        for (const [c, v] of cells) {
          dense[c - 1] = v
          if (v !== "") any = true
        }
        if (!any) return
        const fitted = fitRow(dense, header.length, r)
        guard.row(fitted, r)
        rows.push({ sourceRow: r, cells: fitted })
      },
    },
    { uncompressedBytes: caps.xlsxUncompressedBytes ?? XLSX_CAPS.uncompressedBytes, ratio: caps.xlsxRatio ?? XLSX_CAPS.ratio, deadline: guard.deadline },
  )
  if (!header) header = makeHeader()
  return { header, rows, sheet: result.sheet, formulas: { count: result.formulas, withoutValue: result.formulasWithoutValue } }
}

// ---- dispatch ----

/** Reads `bytes` as `opts.format`. */
export function readTable(bytes: Uint8Array, opts: ReadOptions, caps: ReadCaps = IMPORT_CAPS): ImportTable {
  if (opts.format !== "csv" && opts.format !== "xlsx" && opts.headerRow !== 1) {
    throw formatError("header-row", `headerRow applies to CSV and XLSX only; a ${opts.format} table names its columns in its first row.`, { format: opts.format })
  }
  switch (opts.format) {
    case "csv":
      return readCsv(decodeText(bytes, opts.encoding), opts, caps)
    case "md":
      return readMarkdown(decodeText(bytes, opts.encoding), opts, caps)
    case "json":
      return readJson(decodeText(bytes, opts.encoding), opts, caps)
    case "xlsx":
      return readXlsx(bytes, opts, caps)
  }
}
