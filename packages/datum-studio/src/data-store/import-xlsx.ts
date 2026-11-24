/**
 * Swarm 1.3.7 group G row G-3b: the XLSX part of `studio_data_import` (spec G 3.2 lines 130, 135-136; register rev 2
 * section 5 row 20; security R-G4 hostile files, R-G5 formula cells).
 *
 * What this module does, in order, and nothing more:
 *  1. Container: an OLE compound file (the wrapper Office puts around a password-protected workbook) is refused
 *     `DATA_IMPORT_FORMAT` `encrypted` (with `EncryptedPackage` inside) or `not-xlsx` (an old .xls); anything that is
 *     not a ZIP archive is `not-xlsx`.
 *  2. ZIP central directory, read before a single byte is inflated: an entry with the encryption flag is `encrypted`;
 *     duplicate names and multi-disk / ZIP64-directory archives are `xlsx-zip`; the sum of the declared uncompressed
 *     sizes above `XLSX_UNCOMPRESSED_MAX_BYTES` is `DATA_IMPORT_TOO_LARGE` `xlsx-uncompressed`; that sum over the file
 *     size above `XLSX_RATIO_MAX` is `DATA_IMPORT_TOO_LARGE` `xlsx-ratio` (zip bomb, R-G4).
 *  3. Bounded inflate: only the parts the read needs (package and workbook relationships, workbook, shared strings,
 *     styles, the one sheet), each through fflate's streaming `Inflate` in 64 KiB input chunks; an entry that produces
 *     more bytes than its directory declared is stopped at once, `DATA_IMPORT_TOO_LARGE` `xlsx-entry` (a lying
 *     directory cannot get past step 2).
 *  4. XML: a minimal pull reader. `<!DOCTYPE` anywhere in a part is refused `DATA_IMPORT_FORMAT` `doctype` before the
 *     part is read (billion laughs, external entities); any other `<!` declaration is refused too. Only the five XML
 *     entities and numeric character references are decoded; nothing is ever fetched or expanded.
 *  5. Cells: cached values only. `<f>` is counted, never evaluated (R-G5); a formula without a cached value is an empty
 *     cell and is counted separately (a file saved by a program that does not calculate). Shared strings, inline
 *     strings, booleans (`TRUE`/`FALSE`), errors (`#DIV/0!`) and numbers as written in the file; a number in a date or
 *     time number format becomes ISO text (`2026-11-24`, `13:30:00`, `2026-11-24T13:30:00`), 1900 and 1904 systems.
 *
 * Hostile-file time (G-V5 V5-B, security review M-1): every tag and attribute is read by a linear scan (no backtracking
 * regex over file text); a tag longer than `XLSX_TAG_MAX_CHARS` is refused `DATA_IMPORT_TOO_LARGE` `xlsx-tag`; the
 * import deadline (`ImportDeadline`, from the read caps) is checked per inflate chunk and every `DEADLINE_EVERY_TAGS`
 * tags, past it `DATA_IMPORT_TOO_LARGE` `time` (spec R-G4 "time budget").
 *
 * Cell text is data, never instructions (R-G6): nothing here interprets a value; the tool layer fences what it returns.
 * Header shaping, caps on rows, columns and cells, and the table are `import-readers.ts readXlsx`.
 */
import { Inflate } from "fflate"
import { DataToolError } from "./codes.ts"
import { XLSX_RATIO_MAX, XLSX_TAG_MAX_CHARS, XLSX_UNCOMPRESSED_MAX_BYTES } from "./constants.ts"

/** The two XLSX caps (register #20); tests may pass smaller values. */
interface XlsxCaps {
  uncompressedBytes: number
  ratio: number
  /** The import deadline (R-G4 time budget); absent = none (a direct call of the sheet reader). */
  deadline?: ImportDeadline
}

/** The import deadline: `at` on the `performance.now()` clock, `budgetMs` the budget it came from (for the reply). */
export interface ImportDeadline {
  at: number
  budgetMs: number
}

/** Past the deadline -> `DATA_IMPORT_TOO_LARGE` `time` (R-G4 time budget; the same code as every other import cap). */
export function checkImportDeadline(d: ImportDeadline | undefined): void {
  if (d !== undefined && performance.now() >= d.at) {
    throw new DataToolError("DATA_IMPORT_TOO_LARGE", `reading the file took longer than the import time budget of ${Math.round(d.budgetMs / 1000)} s; split it or import a smaller extract.`, {
      limit: "time",
      max: d.budgetMs,
    })
  }
}

/** Tags read between two deadline checks in the XML scan (a clock read per tag would cost more than the tag). */
const DEADLINE_EVERY_TAGS = 1024

export const XLSX_CAPS: Readonly<XlsxCaps> = Object.freeze({ uncompressedBytes: XLSX_UNCOMPRESSED_MAX_BYTES, ratio: XLSX_RATIO_MAX })

/** A merged range, 1-based and inclusive. */
export interface XlsxMerge {
  r0: number
  c0: number
  r1: number
  c1: number
}

/** One cell with a value: 1-based column and its text. */
type XlsxCell = readonly [col: number, value: string]

interface XlsxVisitor {
  /** Called once, before the first row, with the sheet's merged ranges. */
  merges(list: readonly XlsxMerge[]): void
  /** Called per `<row>` in file order (row numbers strictly rising) with the cells that hold a value. */
  row(rowNumber: number, cells: readonly XlsxCell[]): void
}

interface XlsxSheetResult {
  /** The sheet that was read (its name as written in the workbook). */
  sheet: string
  /** Cells with a formula (`<f>`); their cached value was taken, the formula never evaluated (R-G5). */
  formulas: number
  /** Of those, cells without a cached value (stored as empty). */
  formulasWithoutValue: number
}

function formatError(reason: string, message: string, details: Record<string, unknown> = {}): DataToolError {
  return new DataToolError("DATA_IMPORT_FORMAT", message, { reason, format: "xlsx", ...details })
}

function tooLarge(limit: string, max: number, message: string, details: Record<string, unknown> = {}): DataToolError {
  return new DataToolError("DATA_IMPORT_TOO_LARGE", message, { limit, max, ...details })
}

// ---- 1. container ----

const CFB_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]
/** "EncryptedPackage" in UTF-16LE, the stream name of an encrypted OOXML package inside its compound file. */
const ENCRYPTED_PACKAGE = (() => {
  const s = "EncryptedPackage"
  const b = new Uint8Array(s.length * 2)
  for (let i = 0; i < s.length; i++) b[i * 2] = s.charCodeAt(i)
  return b
})()

function startsWith(bytes: Uint8Array, sig: readonly number[]): boolean {
  if (bytes.length < sig.length) return false
  for (let i = 0; i < sig.length; i++) if (bytes[i] !== sig[i]) return false
  return true
}

function contains(hay: Uint8Array, needle: Uint8Array): boolean {
  const first = needle[0]
  const last = hay.length - needle.length
  outer: for (let i = hay.indexOf(first!); i >= 0 && i <= last; i = hay.indexOf(first!, i + 1)) {
    for (let j = 1; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer
    return true
  }
  return false
}

function checkContainer(bytes: Uint8Array): void {
  if (startsWith(bytes, CFB_MAGIC)) {
    if (contains(bytes, ENCRYPTED_PACKAGE)) {
      throw formatError("encrypted", "the workbook is password-protected (encrypted); ask for an unprotected copy or remove the password in Excel, then import again.")
    }
    throw formatError("not-xlsx", "the file is an old Excel .xls (or another Office compound file), not .xlsx; save it as .xlsx or CSV and import that.")
  }
  if (!startsWith(bytes, [0x50, 0x4b])) throw formatError("not-xlsx", "the file is not an .xlsx workbook (no ZIP archive); check the path and the format.")
}

// ---- 2. ZIP central directory ----

interface ZipEntry {
  name: string
  flags: number
  method: number
  compressed: number
  size: number
  local: number
}

const u16 = (b: Uint8Array, o: number) => b[o]! | (b[o + 1]! << 8)
const u32 = (b: Uint8Array, o: number) => (b[o]! | (b[o + 1]! << 8) | (b[o + 2]! << 16)) + b[o + 3]! * 0x1000000
const u64 = (b: Uint8Array, o: number) => u32(b, o) + u32(b, o + 4) * 0x100000000
const MAX32 = 0xffffffff
const nameDecoder = new TextDecoder("utf-8")

function zipError(message: string): DataToolError {
  return formatError("xlsx-zip", `the .xlsx archive is damaged or unusual (${message}); open and save it again in Excel, then import.`)
}

/** End-of-central-directory record: searched backwards over at most the 64 KiB comment. */
function findEocd(b: Uint8Array): number {
  const min = Math.max(0, b.length - 22 - 0xffff)
  for (let i = b.length - 22; i >= min; i--) {
    if (b[i] === 0x50 && b[i + 1] === 0x4b && b[i + 2] === 0x05 && b[i + 3] === 0x06) return i
  }
  return -1
}

function readDirectory(b: Uint8Array): Map<string, ZipEntry> {
  const e = findEocd(b)
  if (e < 0) throw formatError("not-xlsx", "the file is not an .xlsx workbook (no ZIP directory); check the path and the format.")
  const disk = u16(b, e + 4)
  const cdDisk = u16(b, e + 6)
  const count = u16(b, e + 10)
  const cdSize = u32(b, e + 12)
  const cdOffset = u32(b, e + 16)
  if (disk !== 0 || cdDisk !== 0) throw zipError("split archive")
  if (count === 0xffff || cdSize === MAX32 || cdOffset === MAX32) throw zipError("ZIP64 directory")
  if (cdOffset + cdSize > e) throw zipError("directory outside the file")
  const entries = new Map<string, ZipEntry>()
  let p = cdOffset
  for (let k = 0; k < count; k++) {
    if (p + 46 > e || u32(b, p) !== 0x02014b50) throw zipError("directory entry")
    const flags = u16(b, p + 8)
    const method = u16(b, p + 10)
    let compressed = u32(b, p + 20)
    let size = u32(b, p + 24)
    const nameLen = u16(b, p + 28)
    const extraLen = u16(b, p + 30)
    const commentLen = u16(b, p + 32)
    let local = u32(b, p + 42)
    const end = p + 46 + nameLen + extraLen + commentLen
    if (end > e) throw zipError("directory entry")
    const name = nameDecoder.decode(b.subarray(p + 46, p + 46 + nameLen))
    // ZIP64 extended sizes (extra field 0x0001): present in the order of the fields that hold 0xFFFFFFFF.
    if (size === MAX32 || compressed === MAX32 || local === MAX32) {
      let x = p + 46 + nameLen
      const xEnd = x + extraLen
      let found = false
      while (x + 4 <= xEnd) {
        const id = u16(b, x)
        const len = u16(b, x + 2)
        if (id === 0x0001) {
          let q = x + 4
          if (size === MAX32 && q + 8 <= x + 4 + len) (size = u64(b, q)), (q += 8)
          if (compressed === MAX32 && q + 8 <= x + 4 + len) (compressed = u64(b, q)), (q += 8)
          if (local === MAX32 && q + 8 <= x + 4 + len) (local = u64(b, q)), (q += 8)
          found = true
          break
        }
        x += 4 + len
      }
      if (!found) throw zipError("ZIP64 sizes")
    }
    const key = name.toLowerCase()
    if (entries.has(key)) throw zipError("an entry name appears twice")
    entries.set(key, { name, flags, method, compressed, size, local })
    p = end
  }
  return entries
}

/** Step 2: encryption flag and the size and ratio caps from the directory, before anything is inflated. */
function checkDirectory(entries: Map<string, ZipEntry>, fileBytes: number, caps: XlsxCaps): void {
  let total = 0
  for (const en of entries.values()) {
    if (en.flags & 0x1) {
      throw formatError("encrypted", "the workbook's archive is encrypted; ask for an unprotected copy or remove the password in Excel, then import again.")
    }
    total += en.size
  }
  if (total > caps.uncompressedBytes) {
    throw tooLarge("xlsx-uncompressed", caps.uncompressedBytes, `the workbook unpacks to more than ${Math.floor(caps.uncompressedBytes / 1048576)} MiB; save the needed sheet as its own file or as CSV, then import that.`, {
      uncompressed: total,
    })
  }
  const ratio = total / Math.max(1, fileBytes)
  if (ratio > caps.ratio) {
    throw tooLarge("xlsx-ratio", caps.ratio, `the workbook unpacks to more than ${caps.ratio} times its file size, which an ordinary workbook never does; it is refused as a possible zip bomb.`, {
      ratio: Math.round(ratio),
    })
  }
}

// ---- 3. bounded inflate ----

const INFLATE_CHUNK = 64 * 1024

/** The bytes of one entry; never more than its declared size (a lying entry is stopped mid-stream). */
function entryBytes(b: Uint8Array, en: ZipEntry, deadline?: ImportDeadline): Uint8Array {
  const p = en.local
  if (p + 30 > b.length || u32(b, p) !== 0x04034b50) throw zipError("local header")
  const start = p + 30 + u16(b, p + 26) + u16(b, p + 28)
  const end = start + en.compressed
  if (end > b.length) throw zipError("entry outside the file")
  const data = b.subarray(start, end)
  if (en.method === 0) {
    if (en.compressed !== en.size) throw zipError("stored entry size")
    return data
  }
  if (en.method !== 8) throw zipError(`compression method ${en.method}`)
  const out = new Uint8Array(en.size)
  let n = 0
  let done = false
  const inf = new Inflate((chunk: Uint8Array, final: boolean) => {
    if (n + chunk.length > en.size) {
      throw tooLarge("xlsx-entry", en.size, "a part of the workbook unpacks to more bytes than its archive directory declares; the file is refused as a possible zip bomb.", {
        declared: en.size,
      })
    }
    out.set(chunk, n)
    n += chunk.length
    if (final) done = true
  })
  try {
    if (data.length === 0) inf.push(data, true)
    for (let i = 0; i < data.length; i += INFLATE_CHUNK) {
      checkImportDeadline(deadline)
      inf.push(data.subarray(i, Math.min(data.length, i + INFLATE_CHUNK)), i + INFLATE_CHUNK >= data.length)
      if (done) break
    }
  } catch (e) {
    if (e instanceof DataToolError) throw e
    throw zipError("compressed data")
  }
  if (!done) throw zipError("compressed data ends early")
  return n === en.size ? out : out.subarray(0, n)
}

// ---- 4. XML ----

const xmlDecoder = new TextDecoder("utf-8", { fatal: true })
const DOCTYPE = /<!DOCTYPE/i

function partText(bytes: Uint8Array, part: string): string {
  let text: string
  try {
    text = xmlDecoder.decode(bytes)
  } catch {
    throw formatError("xlsx-xml", `the workbook part ${part} is not UTF-8 XML; open and save the file again in Excel.`, { part })
  }
  if (text.charCodeAt(0) === 0xfeff) text = text.slice(1)
  if (DOCTYPE.test(text)) {
    throw formatError("doctype", `the workbook part ${part} carries a DOCTYPE declaration, which Excel never writes; the file is refused (entity expansion risk).`, { part })
  }
  return text
}

/** A known reference, or a bare `&` (which XML without a DTD never allows). */
const ENTITY = /&(?:(amp|lt|gt|quot|apos)|#([0-9]{1,7})|#x([0-9A-Fa-f]{1,6}));|&/g
const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }

/** The five XML entities and character references; anything else with `&` is refused (no DTD, no expansion). */
function decodeXmlText(s: string): string {
  if (!s.includes("&")) return s
  return s.replace(ENTITY, (m: string, named: string | undefined, dec: string | undefined, hex: string | undefined) => {
    if (m === "&") throw formatError("xlsx-xml", "the workbook holds an entity reference that XML does not define; the file is refused (no entity expansion).")
    if (named) return NAMED[named]!
    const cp = dec !== undefined ? Number(dec) : parseInt(hex!, 16)
    if (cp === 0 || cp > 0x10ffff || (cp >= 0xd800 && cp <= 0xdfff)) throw formatError("xlsx-xml", "the workbook holds an invalid character reference.")
    return String.fromCodePoint(cp)
  })
}

/** OOXML escapes control characters in strings as `_xHHHH_` (`_x005F_` is a literal `_`); NUL is left as written. */
function decodeOoxmlEscapes(s: string): string {
  if (!s.includes("_x")) return s
  return s.replace(/_x([0-9A-Fa-f]{4})_/g, (m, h: string) => {
    const cp = parseInt(h, 16)
    return cp === 0 || (cp >= 0xd800 && cp <= 0xdfff) ? m : String.fromCharCode(cp)
  })
}

const isNameStart = (c: number) => (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 /* _ */
const isNameChar = (c: number) => isNameStart(c) || (c >= 48 && c <= 57) || c === 46 /* . */ || c === 58 /* : */ || c === 45 /* - */
/** XML white space as the old `\s` saw it in a tag: space, tab, CR, LF (the rest of `\s` never occurs in Excel tags). */
const isSpace = (c: number) => c === 32 || c === 9 || c === 10 || c === 13 || c === 12 || c === 11 || c === 0xa0

/**
 * `name="value"` / `name='value'` pairs of a tag body, in one forward pass (G-V5 V5-B, M-1: the regex this replaces
 * backtracked over every start position of a long name run, O(n^2)). It reads what the regex read: text that is not a
 * pair is skipped, a later pair still counts, an unclosed quote does not swallow the pairs after it. Every character is
 * looked at a bounded number of times: a quote is known closed or not from the last quote of its kind.
 */
/** @internal test seam */
export function parseAttrs(raw: string): Map<string, string> {
  const m = new Map<string, string>()
  if (!raw) return m
  const n = raw.length
  const lastDq = raw.lastIndexOf('"')
  const lastSq = raw.lastIndexOf("'")
  let i = 0
  while (i < n) {
    if (!isNameStart(raw.charCodeAt(i))) {
      i++
      continue
    }
    const ns = i
    while (i < n && isNameChar(raw.charCodeAt(i))) i++
    const name = raw.slice(ns, i)
    let j = i
    while (j < n && isSpace(raw.charCodeAt(j))) j++
    if (raw.charCodeAt(j) !== 61 /* = */) continue // no pair here; scanning goes on after the name
    j++
    while (j < n && isSpace(raw.charCodeAt(j))) j++
    const q = raw.charCodeAt(j)
    if (q !== 34 && q !== 39) {
      i = j
      continue
    }
    if (j >= (q === 34 ? lastDq : lastSq)) {
      i = j + 1 // unclosed: as the regex, retry from the next character
      continue
    }
    const end = raw.indexOf(q === 34 ? '"' : "'", j + 1)
    m.set(name, decodeXmlText(raw.slice(j + 1, end)))
    i = end + 1
  }
  return m
}

const localName = (qname: string) => {
  const i = qname.indexOf(":")
  return i < 0 ? qname : qname.slice(i + 1)
}

interface XmlSink {
  open(name: string, rawAttrs: string, selfClosing: boolean): void
  close(name: string): void
  /** Called only while `wantText()` is true; `raw` false for CDATA (no entity decoding). */
  text(s: string, raw: boolean): void
  wantText(): boolean
}

/** A minimal pull reader over one XML part (well-formedness is not checked beyond what the read needs). */
function scanXml(text: string, part: string, sink: XmlSink, deadline?: ImportDeadline): void {
  const n = text.length
  let i = 0
  let tags = 0
  checkImportDeadline(deadline)
  while (i < n) {
    if (++tags % DEADLINE_EVERY_TAGS === 0) checkImportDeadline(deadline)
    const lt = text.indexOf("<", i)
    const stop = lt < 0 ? n : lt
    if (stop > i && sink.wantText()) sink.text(text.slice(i, stop), true)
    if (lt < 0) return
    const c1 = text.charCodeAt(lt + 1)
    if (c1 === 63 /* ? */) {
      const e = text.indexOf("?>", lt + 2)
      if (e < 0) throw formatError("xlsx-xml", `the workbook part ${part} ends inside a declaration.`, { part })
      i = e + 2
      continue
    }
    if (c1 === 33 /* ! */) {
      if (text.startsWith("<!--", lt)) {
        const e = text.indexOf("-->", lt + 4)
        if (e < 0) throw formatError("xlsx-xml", `the workbook part ${part} ends inside a comment.`, { part })
        i = e + 3
        continue
      }
      if (text.startsWith("<![CDATA[", lt)) {
        const e = text.indexOf("]]>", lt + 9)
        if (e < 0) throw formatError("xlsx-xml", `the workbook part ${part} ends inside CDATA.`, { part })
        if (sink.wantText()) sink.text(text.slice(lt + 9, e), false)
        i = e + 3
        continue
      }
      // <!DOCTYPE was refused on the whole part already; <!ENTITY, <!ELEMENT ... have no place in a workbook part.
      throw formatError("doctype", `the workbook part ${part} carries a markup declaration, which Excel never writes; the file is refused.`, { part })
    }
    // a tag: find its end outside quoted attribute values
    let e = lt + 1
    let quote = 0
    const tagMax = Math.min(n, lt + XLSX_TAG_MAX_CHARS)
    for (; e < n; e++) {
      if (e >= tagMax) {
        throw new DataToolError("DATA_IMPORT_TOO_LARGE", `the workbook part ${part} holds a tag longer than ${XLSX_TAG_MAX_CHARS} characters, which Excel never writes; the file is refused.`, {
          limit: "xlsx-tag",
          max: XLSX_TAG_MAX_CHARS,
          part,
        })
      }
      const ch = text.charCodeAt(e)
      if (quote) {
        if (ch === quote) quote = 0
      } else if (ch === 34 || ch === 39) quote = ch
      else if (ch === 62 /* > */) break
    }
    if (e >= n) throw formatError("xlsx-xml", `the workbook part ${part} ends inside a tag.`, { part })
    if (c1 === 47 /* / */) {
      sink.close(localName(text.slice(lt + 2, e).trim()))
    } else {
      const selfClosing = text.charCodeAt(e - 1) === 47
      const body = text.slice(lt + 1, selfClosing ? e - 1 : e)
      const sp = body.search(/[\s]/)
      const qname = sp < 0 ? body : body.slice(0, sp)
      const name = localName(qname)
      sink.open(name, sp < 0 ? "" : body.slice(sp), selfClosing)
      if (selfClosing) sink.close(name)
    }
    i = e + 1
  }
}

/** Shared strings: the text of each `<si>`, plain or rich runs joined; phonetic runs (`<rPh>`) left out. */
function readSharedStrings(text: string, part: string, deadline?: ImportDeadline): string[] {
  const out: string[] = []
  let inSi = false
  let inT = false
  let phonetic = 0
  let cur = ""
  scanXml(text, part, {
    open(name) {
      if (name === "si") {
        inSi = true
        cur = ""
      } else if (name === "rPh") phonetic++
      else if (name === "t" && inSi && phonetic === 0) inT = true
    },
    close(name) {
      if (name === "si") {
        out.push(decodeOoxmlEscapes(cur))
        inSi = false
      } else if (name === "rPh") phonetic--
      else if (name === "t") inT = false
    },
    text(s, raw) {
      cur += raw ? decodeXmlText(s) : s
    },
    wantText: () => inT,
  }, deadline)
  return out
}

interface Relationship {
  type: string
  target: string
  external: boolean
}

function readRels(text: string, part: string, deadline?: ImportDeadline): Map<string, Relationship> {
  const m = new Map<string, Relationship>()
  scanXml(text, part, {
    open(name, raw) {
      if (name !== "Relationship") return
      const a = parseAttrs(raw)
      const id = a.get("Id")
      if (id) m.set(id, { type: a.get("Type") ?? "", target: a.get("Target") ?? "", external: (a.get("TargetMode") ?? "") === "External" })
    },
    close() {},
    text() {},
    wantText: () => false,
  }, deadline)
  return m
}

/** A relationship target -> archive path; never above the archive root. */
function resolveTarget(baseDir: string, target: string): string {
  const segs = target.startsWith("/") ? [] : baseDir.split("/").filter(Boolean)
  for (const s of target.split("/")) {
    if (s === "" || s === ".") continue
    if (s === "..") {
      if (segs.length === 0) throw zipError("a relationship points outside the archive")
      segs.pop()
    } else segs.push(s)
  }
  return segs.join("/")
}

const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "")
const baseOf = (p: string) => p.slice(p.lastIndexOf("/") + 1)

// ---- 5. dates in number formats ----

/** Built-in number formats that show a date or time (ECMA-376 18.8.30, plus the East Asian date ids). */
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 45, 46, 47, 50, 51, 52, 53, 54, 55, 56, 57, 58])

/**
 * `[...]` sections removed, as `.replace(/\[[^\]]*\]/g, "")` did, in linear time (G-V5 V5-B, M-1: the regex rescanned
 * to the end from every `[` when no `]` followed). No `]` after a `[` means none after any later `[` either.
 */
function dropBrackets(s: string): string {
  if (!s.includes("[")) return s
  let out = ""
  let i = 0
  for (;;) {
    const open = s.indexOf("[", i)
    if (open < 0) break
    const close = s.indexOf("]", open + 1)
    if (close < 0) break
    out += s.slice(i, open)
    i = close + 1
  }
  return out + s.slice(i)
}

/** A custom format code shows a date or time when, outside quotes, escapes and brackets, it uses y, m, d, h or s. */
/** @internal test seam */
export function isDateFormatCode(code: string): boolean {
  const bare = dropBrackets(code.replace(/"[^"]*"/g, "").replace(/\\./g, "").replace(/[_*]./g, "")).replace(/General/gi, "")
  // only the first section (positive numbers) decides
  const first = bare.split(";")[0] ?? ""
  return /[ymdhs]/i.test(first)
}

function readDateStyles(text: string, part: string, deadline?: ImportDeadline): boolean[] {
  const custom = new Map<number, string>()
  const xfs: boolean[] = []
  let inCellXfs = false
  scanXml(text, part, {
    open(name, raw) {
      if (name === "numFmt") {
        const a = parseAttrs(raw)
        const id = Number(a.get("numFmtId"))
        if (Number.isInteger(id)) custom.set(id, a.get("formatCode") ?? "")
      } else if (name === "cellXfs") inCellXfs = true
      else if (name === "xf" && inCellXfs) {
        const id = Number(parseAttrs(raw).get("numFmtId") ?? 0)
        const code = custom.get(id)
        xfs.push(code !== undefined ? isDateFormatCode(code) : BUILTIN_DATE_FORMATS.has(id))
      }
    },
    close(name) {
      if (name === "cellXfs") inCellXfs = false
    },
    text() {},
    wantText: () => false,
  }, deadline)
  return xfs
}

const pad = (n: number, w = 2) => String(n).padStart(w, "0")
/** Excel's last serial (9999-12-31). */
const SERIAL_MAX = 2958465

/** A date-formatted serial as ISO text; values Excel cannot show as a date stay as written. */
/** @internal test seam */
export function serialToIso(raw: string, date1904: boolean): string {
  const v = Number(raw)
  if (!Number.isFinite(v) || v < 0 || v > SERIAL_MAX) return raw
  let days = Math.floor(v)
  let secs = Math.round((v - days) * 86400)
  if (secs >= 86400) {
    days += 1
    secs -= 86400
  }
  const time = `${pad(Math.floor(secs / 3600))}:${pad(Math.floor((secs % 3600) / 60))}:${pad(secs % 60)}`
  if (days === 0 && !date1904) return time
  if (!date1904 && days === 60) return raw // 1900-02-29 exists only in Excel
  const epoch = date1904 ? Date.UTC(1904, 0, 1) : days < 60 ? Date.UTC(1899, 11, 31) : Date.UTC(1899, 11, 30)
  const d = new Date(epoch + days * 86400000)
  const date = `${pad(d.getUTCFullYear(), 4)}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`
  return secs === 0 ? date : `${date}T${time}`
}

// ---- cell references ----

const CELL_REF = /^([A-Za-z]{1,3})([0-9]{1,7})$/
const XLSX_MAX_COLUMN = 16384
const XLSX_MAX_ROW = 1048576

function columnOf(letters: string): number {
  let c = 0
  for (const ch of letters.toUpperCase()) c = c * 26 + (ch.charCodeAt(0) - 64)
  return c
}

function parseRef(ref: string): [row: number, col: number] {
  const m = CELL_REF.exec(ref)
  if (!m) throw formatError("xlsx-cell", "the sheet holds a cell reference Excel does not write.")
  const col = columnOf(m[1]!)
  const row = Number(m[2])
  if (col < 1 || col > XLSX_MAX_COLUMN || row < 1 || row > XLSX_MAX_ROW) throw formatError("xlsx-cell", "the sheet holds a cell outside Excel's grid.")
  return [row, col]
}

function parseMergeRef(ref: string): XlsxMerge | null {
  const [a, b] = ref.split(":")
  if (!a) return null
  const [r0, c0] = parseRef(a)
  const [r1, c1] = b ? parseRef(b) : [r0, c0]
  return { r0: Math.min(r0, r1), c0: Math.min(c0, c1), r1: Math.max(r0, r1), c1: Math.max(c0, c1) }
}

const SHEET_DATA_END = /<\/(?:[A-Za-z_][\w.-]*:)?sheetData\s*>/

/**
 * `<mergeCell ref>` elements after `</sheetData>` (where Excel writes them), read by the same linear XML scan as the
 * rest (G-V5 V5-B, M-1: the lazy regex this replaces scanned to the end of the part from every `<mergeCell` that had
 * no `>`). Comments are skipped; a malformed tail is refused here exactly as the sheet scan would refuse it.
 */
function readMerges(text: string, part: string, deadline?: ImportDeadline): XlsxMerge[] {
  const end = SHEET_DATA_END.exec(text)
  if (!end) return []
  const out: XlsxMerge[] = []
  scanXml(text.slice(end.index), part, {
    open(name, raw) {
      if (name !== "mergeCell") return
      const ref = parseAttrs(raw).get("ref")
      const r = ref ? parseMergeRef(ref) : null
      if (r) out.push(r)
    },
    close() {},
    text() {},
    wantText: () => false,
  }, deadline)
  return out
}

// ---- the workbook ----

interface SheetInfo {
  name: string
  hidden: boolean
  rid: string
}

/** The workbook's id attribute of a `<sheet>` is `r:id` under whatever prefix the file binds. */
function relId(a: Map<string, string>): string {
  for (const [k, v] of a) if (k.includes(":") && localName(k) === "id") return v
  return ""
}

/**
 * Reads one sheet of an .xlsx file: container and directory checks, bounded inflate, cached cell values. The visitor
 * gets the merged ranges first, then every row that has at least one value.
 */
export function readXlsxSheet(bytes: Uint8Array, sheetName: string | undefined, visitor: XlsxVisitor, caps: XlsxCaps = XLSX_CAPS): XlsxSheetResult {
  checkContainer(bytes)
  const entries = readDirectory(bytes)
  checkDirectory(entries, bytes.length, caps)
  const deadline = caps.deadline
  checkImportDeadline(deadline)
  const part = (path: string): string | null => {
    const en = entries.get(path.toLowerCase())
    return en ? partText(entryBytes(bytes, en, deadline), en.name) : null
  }

  // workbook part from the package relationships (fallback: the usual name)
  let workbookPath = "xl/workbook.xml"
  const pkgRels = part("_rels/.rels")
  if (pkgRels !== null) {
    for (const r of readRels(pkgRels, "_rels/.rels", deadline).values()) {
      if (!r.external && r.type.endsWith("/officeDocument")) workbookPath = resolveTarget("", r.target)
    }
  }
  const workbook = part(workbookPath)
  if (workbook === null) throw formatError("not-xlsx", "the archive has no Excel workbook part (xl/workbook.xml); it is not an .xlsx file.")
  const wbDir = dirOf(workbookPath)
  const relsPath = `${wbDir ? `${wbDir}/` : ""}_rels/${baseOf(workbookPath)}.rels`
  const wbRelsText = part(relsPath)
  const wbRels = wbRelsText === null ? new Map<string, Relationship>() : readRels(wbRelsText, relsPath, deadline)

  const sheets: SheetInfo[] = []
  let date1904 = false
  scanXml(workbook, workbookPath, {
    open(name, raw) {
      if (name === "sheet") {
        const a = parseAttrs(raw)
        const state = a.get("state") ?? "visible"
        sheets.push({ name: a.get("name") ?? "", hidden: state !== "visible", rid: relId(a) })
      } else if (name === "workbookPr") {
        const v = parseAttrs(raw).get("date1904")
        date1904 = v === "1" || v === "true"
      }
    },
    close() {},
    text() {},
    wantText: () => false,
  }, deadline)
  if (sheets.length === 0) throw formatError("sheet-not-found", "the workbook lists no sheets.", { sheets: 0 })

  let chosen: SheetInfo | undefined
  if (sheetName === undefined) {
    chosen = sheets.find((s) => !s.hidden) ?? sheets[0]
  } else {
    chosen = sheets.find((s) => s.name === sheetName)
    if (!chosen) {
      const ci = sheets.filter((s) => s.name.trim().toLowerCase() === sheetName.trim().toLowerCase())
      if (ci.length === 1) chosen = ci[0]
    }
    if (!chosen) {
      // sheet names are file text: the tool layer fences details.sheetNames (R-G6)
      throw formatError("sheet-not-found", `the workbook has no sheet named as given; it has ${sheets.length} sheet(s), listed in details.sheetNames.`, {
        sheets: sheets.length,
        sheetNames: sheets.slice(0, 50).map((s) => s.name.slice(0, 31)),
      })
    }
  }
  const rel = wbRels.get(chosen.rid)
  if (!rel || rel.external || !rel.type.endsWith("/worksheet")) {
    throw formatError("not-a-worksheet", "the chosen sheet is a chart or dialog sheet, not a worksheet with cells; choose another sheet.", { sheet: chosen.name })
  }
  const sheetPath = resolveTarget(wbDir, rel.target)

  // shared strings and styles: from the workbook relationships, or the usual names
  let ssPath = `${wbDir ? `${wbDir}/` : ""}sharedStrings.xml`
  let stylesPath = `${wbDir ? `${wbDir}/` : ""}styles.xml`
  for (const r of wbRels.values()) {
    if (r.external) continue
    if (r.type.endsWith("/sharedStrings")) ssPath = resolveTarget(wbDir, r.target)
    else if (r.type.endsWith("/styles")) stylesPath = resolveTarget(wbDir, r.target)
  }
  const ssText = part(ssPath)
  const shared = ssText === null ? [] : readSharedStrings(ssText, ssPath, deadline)
  const stylesText = part(stylesPath)
  const dateXf = stylesText === null ? [] : readDateStyles(stylesText, stylesPath, deadline)

  const sheetText = part(sheetPath)
  if (sheetText === null) throw formatError("sheet-not-found", "the chosen sheet's part is missing from the archive.", { sheets: sheets.length })
  visitor.merges(readMerges(sheetText, sheetPath, deadline))

  let formulas = 0
  let formulasWithoutValue = 0
  let inData = false
  let rowNum = 0
  let lastRow = 0
  let cells: XlsxCell[] = []
  let col = 0
  let lastCol = 0
  let cellType = ""
  let cellStyle = 0
  let hasFormula = false
  let v: string | null = null
  let inline: string | null = null
  let textTarget: "v" | "t" | null = null
  let inIs = false
  let phonetic = 0

  scanXml(sheetText, sheetPath, {
    open(name, raw, selfClosing) {
      if (name === "sheetData") {
        inData = true
        return
      }
      if (!inData) return
      switch (name) {
        case "row": {
          const r = parseAttrs(raw).get("r")
          const next = r === undefined ? lastRow + 1 : Number(r)
          if (!Number.isInteger(next) || next < 1 || next > XLSX_MAX_ROW) throw formatError("xlsx-cell", "the sheet holds a row number outside Excel's grid.")
          if (next <= lastRow) throw formatError("xlsx-cell", "the sheet's rows are out of order; open and save the file again in Excel.")
          rowNum = lastRow = next
          cells = []
          lastCol = 0
          break
        }
        case "c": {
          const a = parseAttrs(raw)
          const ref = a.get("r")
          col = ref === undefined ? lastCol + 1 : parseRef(ref)[1]
          if (col > XLSX_MAX_COLUMN) throw formatError("xlsx-cell", "the sheet holds a cell outside Excel's grid.")
          lastCol = col
          cellType = a.get("t") ?? "n"
          cellStyle = Number(a.get("s") ?? 0)
          hasFormula = false
          v = null
          inline = null
          break
        }
        case "f":
          hasFormula = true
          break
        case "v":
          if (!selfClosing) {
            v = ""
            textTarget = "v"
          }
          break
        case "is":
          inIs = true
          inline = ""
          break
        case "rPh":
          phonetic++
          break
        case "t":
          if (inIs && phonetic === 0 && !selfClosing) textTarget = "t"
          break
      }
    },
    close(name) {
      if (name === "sheetData") {
        inData = false
        return
      }
      if (!inData) return
      switch (name) {
        case "v":
        case "t":
          textTarget = null
          break
        case "is":
          inIs = false
          break
        case "rPh":
          phonetic--
          break
        case "c": {
          let value: string | null
          if (cellType === "inlineStr") value = inline === null ? null : decodeOoxmlEscapes(inline)
          else if (v === null || v === "") value = null
          else if (cellType === "s") {
            const idx = Number(v)
            if (!Number.isInteger(idx) || idx < 0 || idx >= shared.length) throw formatError("xlsx-cell", "a cell points to a shared string the workbook does not have.")
            value = shared[idx]!
          } else if (cellType === "str") value = decodeOoxmlEscapes(v)
          else if (cellType === "b") value = v === "1" ? "TRUE" : v === "0" ? "FALSE" : v
          else if (cellType === "n" && dateXf[cellStyle] === true) value = serialToIso(v, date1904)
          else value = v // n, e (error text), d (ISO already)
          if (hasFormula) {
            formulas++
            if (value === null) formulasWithoutValue++
          }
          if (value !== null) cells.push([col, value])
          break
        }
        case "row":
          if (cells.length > 0) visitor.row(rowNum, cells)
          break
      }
    },
    text(s, raw) {
      const t = raw ? decodeXmlText(s) : s
      if (textTarget === "v") v += t
      else inline += t
    },
    wantText: () => textTarget !== null,
  }, deadline)
  return { sheet: chosen.name, formulas, formulasWithoutValue }
}
