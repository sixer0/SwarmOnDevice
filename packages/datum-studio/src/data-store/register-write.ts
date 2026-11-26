// Swarm 1.3.9 row 127 (spec DATA B5, F5; acceptance A5.1-A5.7): the pure core of the backfill register writer.
//
// `planRegisterAppend` turns the text of `docs/00_register/sources.md` (or null when the file is absent) plus the
// backfill candidates into the new text, the counts and the id range. It reads no file and writes none. Row 59 adds
// the IO wrapper `appendRegisterSources` (read, re-lstat, write by rename) below it.
//
// Owner rows are never changed: only lines are added, and every byte of the old text appears unchanged and in order.
// C113: the parse helpers come from the data-store module register-parse.ts, never from mcp-host.
import type { Stats } from "node:fs"
import path from "node:path"
import { lstatOrNull, lstatSegments, readSmallProjectFile } from "../store/project-file-read.ts"
import { ensureRegisterFolder, writeByRename } from "./backfill-record.ts"
import { isDataToolError } from "./codes.ts"
import type { DataLogger } from "./data-host.ts"
import { isPlainRelPath, parseRegister, REGISTER_FILE_READ_MAX_BYTES, REGISTER_REL_PATH, SOURCES_TABLE_HEADER, SOURCES_TABLE_SEPARATOR } from "./register-parse.ts"
import type { BackfillCandidate } from "./types.ts"

const REGISTER_TITLE = "# Source register"
const SOURCES_HEADING = "## Sources"
/** Every `SRC-<digits>` token, any section, malformed lines included (DATA B5 step 3a). */
const SRC_TOKEN_RE = /SRC-(\d+)/gi
const SRC_ID_RE = /^SRC-(\d+)$/i
/** The register id pattern allows 40 characters (`register-parse.ts` ID_RE): `SRC-` plus at most 36 digits. */
const SRC_DIGITS_MAX = 36

interface RegisterAppendInput {
  /** Current register text; null when the file is absent. */
  text: string | null
  /** The coverage's `uncovered` list, in scan order. */
  candidates: readonly Pick<BackfillCandidate, "path" | "bytes" | "sha256">[]
  /** Every `meta_source.id`, all statuses (DATA B5 step 3b). */
  takenIds?: Iterable<string>
  /** The backfill mission id (mission cell). */
  mission: string
  /** The UTC date of the answer, `answeredAt` first 10 characters (date cell). */
  date: string
  /** `scan.flagged.length`: secret-named files, a count only. */
  secretName?: number
  /** @internal test seam: the register byte cap (default `REGISTER_FILE_READ_MAX_BYTES`). */
  maxBytes?: number
}

interface RegisterAppendSkipped {
  tooLarge: number
  alreadyListed: number
  unsafePath: number
  registerFull: number
  secretName: number
}

interface RegisterAppendPlan {
  /** The new text; equals `text` (null stays null) when no row was added. */
  text: string | null
  changed: boolean
  registered: number
  skipped: RegisterAppendSkipped
  idRange?: { first: string; last: string }
}

/** One line of the text with its own terminator ("" for a last line without one). */
interface Line {
  body: string
  end: string
}

function splitLines(text: string): Line[] {
  const out: Line[] = []
  const re = /([^\n]*?)(\r?\n|$)/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    if (m[0] === "") break
    out.push({ body: m[1]!, end: m[2]! })
  }
  return out
}

/** A cell value written by the host: no `|` and no line break, else `-` (the parser counts cells). */
function safeCell(v: string): string {
  return v === "" || /[|\r\n]/.test(v) ? "-" : v
}

function highestSrc(text: string | null, takenIds: Iterable<string> | undefined): bigint {
  let max = 0n
  // A token longer than any valid id (row 127 residual) can never collide with one, so it does not move the number.
  if (text) for (const m of text.matchAll(SRC_TOKEN_RE)) if (m[1]!.length <= SRC_DIGITS_MAX && BigInt(m[1]!) > max) max = BigInt(m[1]!)
  for (const id of takenIds ?? []) {
    const m = SRC_ID_RE.exec(typeof id === "string" ? id.trim() : "")
    if (m && m[1]!.length <= SRC_DIGITS_MAX && BigInt(m[1]!) > max) max = BigInt(m[1]!)
  }
  return max
}

function srcId(n: bigint): string {
  return `SRC-${n.toString().padStart(3, "0")}`
}

/**
 * Where the rows go (DATA B5 step 4). `head`/`tail` split the old text at the insertion point (`head` may gain one
 * `eol` when the line it ends on had none); `before` holds the structural lines added ahead of the rows.
 */
function insertionPoint(text: string | null, eol: string): { head: string; tail: string; before: string } {
  if (text === null) return { head: "", tail: "", before: [REGISTER_TITLE, "", SOURCES_HEADING, "", SOURCES_TABLE_HEADER, SOURCES_TABLE_SEPARATOR].map((l) => l + eol).join("") }
  const lines = splitLines(text)
  // Mirror parseRegister: a trimmed line starting "## " opens a section; "sources" (lower-cased, trimmed) is Sources.
  let heading = -1
  let lastTable = -1
  let inSources = false
  lines.forEach((l, i) => {
    const t = l.body.trim()
    if (t.startsWith("## ")) {
      inSources = t.slice(3).trim().toLowerCase() === "sources"
      if (inSources) {
        heading = i
        lastTable = -1
      }
      return
    }
    if (inSources && t.startsWith("|")) lastTable = i
  })
  const offsetAfter = (i: number) => lines.slice(0, i + 1).reduce((n, l) => n + l.body.length + l.end.length, 0)
  const block = (["", SOURCES_TABLE_HEADER, SOURCES_TABLE_SEPARATOR] as string[]).map((l) => l + eol).join("")
  if (heading >= 0) {
    const at = lastTable >= 0 ? lastTable : heading
    const cut = offsetAfter(at)
    const head = text.slice(0, cut)
    const fix = lines[at]!.end === "" ? eol : ""
    return { head: head + fix, tail: text.slice(cut), before: lastTable >= 0 ? "" : block }
  }
  const fix = text === "" || text.endsWith("\n") ? "" : eol
  return { head: text + fix, tail: "", before: eol + SOURCES_HEADING + eol + block }
}

/**
 * Pure core of `appendRegisterSources` (DATA B5 steps 2-4, names register DATA 11). Never throws; a row is added per
 * candidate that has a sha256, is not already a valid Sources row, has a safe path and keeps the file within the cap.
 * @internal test seam
 */
export function planRegisterAppend(input: RegisterAppendInput): RegisterAppendPlan {
  const old = typeof input.text === "string" ? input.text : null
  const cap = input.maxBytes ?? REGISTER_FILE_READ_MAX_BYTES
  const secret = Number.isSafeInteger(input.secretName) && input.secretName! > 0 ? input.secretName! : 0
  const skipped: RegisterAppendSkipped = { tooLarge: 0, alreadyListed: 0, unsafePath: 0, registerFull: 0, secretName: secret }
  const eol = old !== null && old.includes("\r\n") ? "\r\n" : "\n"
  const listed = new Set(old === null ? [] : parseRegister(old).sources.map((s) => s.path))
  const { head, tail, before } = insertionPoint(old, eol)
  const mission = safeCell(String(input.mission ?? ""))
  const date = safeCell(String(input.date ?? ""))
  let next = highestSrc(old, input.takenIds) + 1n
  let bytes = Buffer.byteLength(head) + Buffer.byteLength(before) + Buffer.byteLength(tail)
  const rows: string[] = []
  const ids: string[] = []
  let full = false
  for (const c of input.candidates ?? []) {
    const p = c?.path
    if (typeof c?.sha256 !== "string" || c.sha256 === "") {
      skipped.tooLarge++
      continue
    }
    if (typeof p === "string" && listed.has(p)) {
      skipped.alreadyListed++
      continue
    }
    if (!isPlainRelPath(p) || p.includes("|") || /[\r\n]/.test(p) || p !== p.trim()) {
      skipped.unsafePath++
      continue
    }
    const id = srcId(next)
    // Row 127 residual: past `SRC-` + 36 digits the id would break the 40-character id pattern and parse as malformed;
    // the register takes no further host rows then (counted registerFull, like a full file).
    if (full || id.length - 4 > SRC_DIGITS_MAX) {
      full = true
      skipped.registerFull++
      continue
    }
    const row = `| ${id} | ${p} | ${c.sha256} | ${Number.isSafeInteger(c.bytes) && c.bytes >= 0 ? c.bytes : 0} | - | ${mission} | ${date} |${eol}`
    const size = Buffer.byteLength(row)
    // Rows stop at the first one that would cross the cap; the rest are registerFull (A5.7), never a later small one.
    if (full || bytes + size > cap) {
      full = true
      skipped.registerFull++
      continue
    }
    bytes += size
    rows.push(row)
    ids.push(id)
    listed.add(p)
    next++
  }
  if (rows.length === 0) return { text: old, changed: false, registered: 0, skipped }
  return {
    text: head + before + rows.join("") + tail,
    changed: true,
    registered: rows.length,
    skipped,
    idRange: { first: ids[0]!, last: ids[ids.length - 1]! },
  }
}

// ---- 1.3.9 row 59: the IO wrapper (DATA B5 steps 5-6; A5.11, A5.12) ----

/** DATA B5 step 6: the reused `RegisterReason` tokens plus the three new ones (names register DATA 11). */
export type RegisterWriteReason = "register-not-file" | "register-too-large" | "register-unreadable" | "register-changed" | "link-in-path" | "database-unreadable"

interface RegisterWriteResult {
  registered: number
  skipped: RegisterAppendSkipped
  idRange?: { first: string; last: string }
  registerReason?: RegisterWriteReason
}

class RegisterChanged extends Error {}

/**
 * Adds the backfill candidates to `docs/00_register/sources.md` (DATA B5 steps 2-6). Never throws: a failure writes
 * nothing and returns `registerReason`. The file is read by the no-link small-file reader (cap 1 MiB); it is written
 * only when at least one row is added, through `ensureRegisterFolder` and `writeByRename`, and just before the rename
 * the target is lstat-ed again: when its inode, size or mtime differ from the read (or a file appeared where none
 * was), nothing is written (`register-changed`), so an edit made during the call is never overwritten.
 */
export function appendRegisterSources(
  projectDir: string,
  input: Omit<RegisterAppendInput, "text" | "maxBytes"> & { log?: DataLogger },
  seam: { /** @internal test seam: runs just before the re-lstat that precedes the rename. */ beforeRename?: () => void } = {},
): RegisterWriteResult {
  const none = (registerReason: RegisterWriteReason): RegisterWriteResult => ({
    registered: 0,
    skipped: { tooLarge: 0, alreadyListed: 0, unsafePath: 0, registerFull: 0, secretName: Number.isSafeInteger(input.secretName) && input.secretName! > 0 ? input.secretName! : 0 },
    registerReason,
  })
  try {
    if (linkOnFolderPath(projectDir)) return none("link-in-path")
    const read = readRegister(projectDir)
    if ("reason" in read) return none(read.reason)
    const plan = planRegisterAppend({ ...input, text: read.text })
    const out = { registered: plan.registered, skipped: plan.skipped, ...(plan.idRange ? { idRange: plan.idRange } : {}) }
    if (!plan.changed || plan.text === null) return out
    const folder = ensureRegisterFolder(projectDir)
    writeByRename(folder, path.basename(REGISTER_REL_PATH), Buffer.from(plan.text, "utf8"), () => {
      seam.beforeRename?.()
      if (!sameFile(read.st, lstatOrNull(path.join(projectDir, REGISTER_REL_PATH)))) throw new RegisterChanged()
    })
    return out
  } catch (e) {
    if (e instanceof RegisterChanged) return none("register-changed")
    if (isDataToolError(e) && e.details?.reason === "link-in-path") return none("link-in-path")
    if (isDataToolError(e) && e.details?.reason === "target-is-folder") return none("register-not-file")
    input.log?.("error", "appendRegisterSources", e, { mission: input.mission, candidates: input.candidates?.length ?? 0 })
    return none("register-unreadable")
  }
}

/** A link or a non-folder at `docs` or `docs/00_register` (a missing segment is fine: the writer creates it). */
function linkOnFolderPath(projectDir: string): boolean {
  const parts = REGISTER_REL_PATH.split("/").slice(0, -1)
  return parts.some((_, i) => {
    const st = lstatOrNull(path.join(projectDir, ...parts.slice(0, i + 1)))
    return st !== null && (st.isSymbolicLink() || !st.isDirectory())
  })
}

/** The register text with the lstat it was read under; `text: null, st: null` when the file is absent. */
function readRegister(projectDir: string): { text: string | null; st: Stats | null } | { reason: RegisterWriteReason } {
  const at = lstatSegments(projectDir, REGISTER_REL_PATH)
  if ("reason" in at) return at.reason === "absent" ? { text: null, st: null } : { reason: at.reason === "not-file" ? "register-not-file" : "register-unreadable" }
  if (at.st.size > REGISTER_FILE_READ_MAX_BYTES) return { reason: "register-too-large" }
  const r = readSmallProjectFile(projectDir, REGISTER_REL_PATH, REGISTER_FILE_READ_MAX_BYTES)
  if ("reason" in r) return { reason: r.reason === "too-large" ? "register-too-large" : r.reason === "not-file" ? "register-not-file" : r.reason === "absent" ? "register-changed" : "register-unreadable" }
  // A write between the lstat and the read would make the text and the stat disagree: treat it as a change.
  if (!sameFile(at.st, lstatOrNull(path.join(projectDir, REGISTER_REL_PATH)))) return { reason: "register-changed" }
  return { text: r.text, st: at.st }
}

function sameFile(a: Stats | null, b: Stats | null): boolean {
  if (a === null || b === null) return a === b
  return a.ino === b.ino && a.dev === b.dev && a.size === b.size && a.mtimeMs === b.mtimeMs
}

