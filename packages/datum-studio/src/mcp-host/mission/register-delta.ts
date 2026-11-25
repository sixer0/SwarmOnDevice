/**
 * Swarm 1.3.7 row 53 (spec A 6.1 and 6.3, reconciliation RC-14, security review R-14): the project source register
 * `<project_dir>/docs/00_register/sources.md` and its delta against the files on disk.
 *
 * - `parseRegister` / `registerDelta` are pure and never throw on bad lines: a bad Sources row is reported by line number.
 *   Unchanged sources are only counted (their digests are reused), never listed.
 * - `computeRegister` is the read-only, bounded disk side, called by the MCP handler AFTER the create or reopen
 *   transaction commits (row 106 wires it; this module touches no store):
 *   (a) M1: nothing is read unless `projectDir` is the session's file root or inside it (`projectDirOutsideRoot`);
 *   (b) every path is a plain project-relative path, each segment is lstat-ed, a link anywhere on the way is listed as
 *       `notFile: link` and never followed, only regular files are opened (`O_NOFOLLOW | O_NONBLOCK`, then fstat must
 *       match the lstat), so a FIFO or device is listed and never read;
 *   (c) async and streamed, with a time budget, a total byte cap and a file cap that end the walk with `truncated: true`,
 *       and the register file itself refused above 1 MiB.
 * A listed source the walk did not reach (truncated), or that is not a regular file, is neither `missing` nor `changed`.
 */
import { createHash } from "node:crypto"
import { constants, type Stats } from "node:fs"
import { lstat, open, readdir } from "node:fs/promises"
import path from "node:path"
import { projectDirOutsideRoot } from "../../store/mission/deliverable-path.ts"

/** The register file, relative to the project folder (spec A 6.1). */
export const REGISTER_REL_PATH = "docs/00_register/sources.md"
/** RC-14 limits (SEC R-14 values; SA 6.3's 512 MiB and no time budget are overridden). */
/** @internal test seam */
export const REGISTER_MAX_FILES = 2000
/** @internal test seam */
export const REGISTER_MAX_BYTES = 67_108_864
/** @internal test seam */
export const REGISTER_TIME_BUDGET_MS = 10_000
export const REGISTER_FILE_READ_MAX_BYTES = 1_048_576

/** Inventory id (RC id pattern: upper case kept, uniqueness case-insensitive). */
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/
const SHA_RE = /^[0-9a-f]{64}$/
const SEPARATOR_CELL = /^:?-+:?$/
const CHUNK = 65_536
const OPEN_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK

export interface RegisterSource {
  id: string
  path: string
  sha256: string
  line: number
}
export interface ParsedRegister {
  roots: string[]
  sources: RegisterSource[]
  malformed: number[]
}
interface RegisterFile {
  path: string
  sha256: string
}
interface RegisterDelta {
  changed: { id: string; path: string; old: string; new: string }[]
  missing: { id: string; path: string }[]
  new: RegisterFile[]
  unchanged: number
  malformed: number[]
}

/** A non-empty project-relative path of plain segments: no `.`/`..`, no empty segment, no backslash, not absolute. */
export function isPlainRelPath(p: unknown): p is string {
  if (typeof p !== "string" || p === "" || p.includes("\\") || p.includes("\u0000") || p.startsWith("/") || path.isAbsolute(p)) return false
  return p.split("/").every((s) => s !== "" && s !== "." && s !== "..")
}

/**
 * Reads the 6.1 format: `roots: a, b` before the first section; rows of `## Sources` (7 cells: id, path, sha256, bytes,
 * digest, mission, date). `## Results` and other sections are not read. A Sources line that is not a valid row (cell
 * count, id, path, sha256, duplicate id or path, not a table line) is listed in `malformed` by its 1-based number.
 */
export function parseRegister(text: string): ParsedRegister {
  const out: ParsedRegister = { roots: [], sources: [], malformed: [] }
  if (typeof text !== "string") return out
  const ids = new Set<string>()
  const paths = new Set<string>()
  let section: "none" | "sources" | "other" = "none"
  let rootsSeen = false
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim()
    const no = i + 1
    if (line.startsWith("## ")) {
      section = line.slice(3).trim().toLowerCase() === "sources" ? "sources" : "other"
      return
    }
    if (section === "none" && !rootsSeen && /^roots:/i.test(line)) {
      rootsSeen = true
      out.roots = line
        .slice(line.indexOf(":") + 1)
        .split(",")
        .map((s) => s.trim())
        .filter((s) => s !== "")
      return
    }
    if (section !== "sources" || line === "") return
    if (!line.startsWith("|")) return void out.malformed.push(no)
    const cells = line.replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim())
    if (cells[0] === "id" && cells[1] === "path") return
    if (cells.every((c) => SEPARATOR_CELL.test(c))) return
    const [id, p, hex] = cells
    if (cells.length !== 7 || !ID_RE.test(id!) || !isPlainRelPath(p) || !SHA_RE.test(hex!) || ids.has(id!.toLowerCase()) || paths.has(p)) {
      return void out.malformed.push(no)
    }
    ids.add(id!.toLowerCase())
    paths.add(p)
    out.sources.push({ id: id!, path: p, sha256: hex!, line: no })
  })
  return out
}

/**
 * Pure delta (spec A 6.3 `registerDelta(registerText, files)`). `files` are the hashed files on disk. `notChecked` names
 * listed paths whose state is unknown (not a regular file, or not reached before truncation): they are left out of
 * `missing`, `changed` and `unchanged`.
 * @internal test seam
 */
export function registerDelta(registerText: string, files: readonly RegisterFile[], opts: { notChecked?: Iterable<string> } = {}): RegisterDelta {
  const parsed = parseRegister(registerText)
  const skip = new Set(opts.notChecked ?? [])
  const onDisk = new Map<string, string>()
  for (const f of Array.isArray(files) ? files : []) if (f && typeof f.path === "string" && !onDisk.has(f.path)) onDisk.set(f.path, f.sha256)
  const out: RegisterDelta = { changed: [], missing: [], new: [], unchanged: 0, malformed: parsed.malformed }
  const listed = new Set<string>()
  for (const s of parsed.sources) {
    listed.add(s.path)
    if (skip.has(s.path)) continue
    const now = onDisk.get(s.path)
    if (now === undefined) out.missing.push({ id: s.id, path: s.path })
    else if (now === s.sha256) out.unchanged++
    else out.changed.push({ id: s.id, path: s.path, old: s.sha256, new: now })
  }
  for (const [p, h] of onDisk) if (!listed.has(p)) out.new.push({ path: p, sha256: h })
  return out
}

type NotFileKind = "link" | "fifo" | "device" | "socket" | "directory" | "other" | "unreadable"
/** The `register` reply block (RC-14). Row 106 puts it in the extend / create reply. */
interface RegisterReply {
  path: string
  changed: RegisterDelta["changed"]
  missing: RegisterDelta["missing"]
  new: RegisterFile[]
  unchanged: number
  notFile: { path: string; kind: NotFileKind }[]
  outside: { path: string; reason: "PATH_OUTSIDE_ROOT" }[]
  malformed: number[]
  truncated?: true
  /**
   * 1.3.8 row 78.2 (P-10 3.5, O-DATA-1): listed sources absent here that the carry recorded as present in the original
   * project (`carry.json` `originOnly`). Moved out of `missing`; present only when not empty. Read time, so a path that
   * later arrives here leaves the list by itself.
   */
  inOrigin?: { id: string; path: string }[]
}
/** `registerReason`: project-outside-root (M1), register-absent, register-not-file, register-too-large, register-unreadable. */
export type RegisterReason = "project-outside-root" | "register-absent" | "register-not-file" | "register-too-large" | "register-unreadable"
export type RegisterResult = { register: RegisterReply; registerReason?: undefined } | { register: null; registerReason: RegisterReason }
interface RegisterLimits {
  maxFiles: number
  maxBytes: number
  timeBudgetMs: number
  registerMaxBytes: number
}
interface ComputeRegisterInput {
  /** The mission's project folder (absolute). */
  projectDir: string
  /** The calling session's file root; M1 is judged against it. */
  fileRoot: string
  /** Clock for the time budget (tests inject one). */
  now?: () => number
  /** Lower limits for tests; RC-14 values otherwise. */
  limits?: Partial<RegisterLimits>
}

type Lookup = { kind: "file"; st: Stats } | { kind: "absent" } | { kind: "not-file"; why: NotFileKind } | { kind: "directory" }

/** lstat each segment of `rel` under `base`; never follows a link. */
async function lookup(base: string, rel: string): Promise<Lookup> {
  const parts = rel.split("/")
  for (let i = 0; i < parts.length; i++) {
    let st: Stats
    try {
      st = await lstat(path.join(base, ...parts.slice(0, i + 1)))
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      return code === "ENOENT" || code === "ENOTDIR" ? { kind: "absent" } : { kind: "not-file", why: "unreadable" }
    }
    if (st.isSymbolicLink()) return { kind: "not-file", why: "link" }
    if (i < parts.length - 1) {
      if (!st.isDirectory()) return { kind: "absent" }
      continue
    }
    if (st.isFile()) return { kind: "file", st }
    if (st.isDirectory()) return { kind: "directory" }
    if (st.isFIFO()) return { kind: "not-file", why: "fifo" }
    if (st.isCharacterDevice() || st.isBlockDevice()) return { kind: "not-file", why: "device" }
    if (st.isSocket()) return { kind: "not-file", why: "socket" }
    return { kind: "not-file", why: "other" }
  }
  return { kind: "absent" }
}

class Stop extends Error {}

/**
 * Streams one regular file into sha256. Opened without following links and without blocking; the opened file must be
 * the one lstat saw. Throws `Stop` when the clock or byte budget runs out mid-file; returns null when the file changed
 * kind under us or cannot be read.
 */
async function hashFile(abs: string, seen: Stats, budget: { bytes: number; maxBytes: number; over: () => boolean }): Promise<string | null> {
  let fh
  try {
    fh = await open(abs, OPEN_FLAGS)
  } catch {
    return null
  }
  try {
    const st = await fh.stat()
    if (!st.isFile() || st.ino !== seen.ino || st.dev !== seen.dev) return null
    const h = createHash("sha256")
    const buf = Buffer.allocUnsafe(CHUNK)
    for (;;) {
      if (budget.over()) throw new Stop()
      const { bytesRead } = await fh.read(buf, 0, CHUNK, null)
      if (bytesRead === 0) break
      budget.bytes += bytesRead
      if (budget.bytes > budget.maxBytes) throw new Stop()
      h.update(buf.subarray(0, bytesRead))
    }
    return h.digest("hex")
  } catch (e) {
    if (e instanceof Stop) throw e
    return null
  } finally {
    await fh.close().catch(() => {})
  }
}

/** Reads the register file: regular file only, no link on the way, at most `max` bytes. */
function readRegister(projectDir: string, max: number): Promise<{ text: string } | { reason: RegisterReason }> {
  return readSmallFile(projectDir, REGISTER_REL_PATH, max)
}

/** The carry record of a register copied by a rehome (OC rehome.ts writes it; read as JSON, no OC import). */
const CARRY_REL_PATH = "docs/00_register/carry.json"

/**
 * 1.3.8 row 78.2 (P-10 3.5): the `originOnly[].path` values of a version 1 carry record, read with the register's own
 * bounded reader (regular file, no link, at most `max` bytes). Anything else (absent, too large, not JSON, other
 * version, bad entries) gives no paths: the reply then stays as in 1.3.7.
 */
async function readOriginOnly(projectDir: string, max: number): Promise<Set<string>> {
  const out = new Set<string>()
  const f = await readSmallFile(projectDir, CARRY_REL_PATH, max)
  if (!("text" in f)) return out
  let rec: unknown
  try {
    rec = JSON.parse(f.text)
  } catch {
    return out
  }
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return out
  const r = rec as Record<string, unknown>
  if (r.version !== 1 || !Array.isArray(r.originOnly)) return out
  for (const e of r.originOnly) {
    const p = e && typeof e === "object" ? (e as Record<string, unknown>).path : undefined
    if (isPlainRelPath(p)) out.add(p)
  }
  return out
}

/** One small project file: regular file only, no link on the way, at most `max` bytes. */
async function readSmallFile(projectDir: string, rel: string, max: number): Promise<{ text: string } | { reason: RegisterReason }> {
  const at = await lookup(projectDir, rel)
  if (at.kind === "absent") return { reason: "register-absent" }
  if (at.kind !== "file") return { reason: at.kind === "not-file" && at.why === "unreadable" ? "register-unreadable" : "register-not-file" }
  if (at.st.size > max) return { reason: "register-too-large" }
  let fh
  try {
    fh = await open(path.join(projectDir, rel), OPEN_FLAGS)
  } catch {
    return { reason: "register-unreadable" }
  }
  try {
    const st = await fh.stat()
    if (!st.isFile() || st.ino !== at.st.ino || st.dev !== at.st.dev) return { reason: "register-not-file" }
    const buf = Buffer.alloc(max + 1)
    let got = 0
    for (;;) {
      const { bytesRead } = await fh.read(buf, got, buf.length - got, null)
      if (bytesRead === 0) break
      got += bytesRead
      if (got > max) return { reason: "register-too-large" }
    }
    return { text: buf.subarray(0, got).toString("utf8") }
  } catch {
    return { reason: "register-unreadable" }
  } finally {
    await fh.close().catch(() => {})
  }
}

/**
 * The register delta of a project, read-only and bounded (R-14). Never throws: every failure is a `registerReason`, a
 * `notFile` entry or `truncated: true`. Call it outside any store transaction.
 */
export async function computeRegister(input: ComputeRegisterInput): Promise<RegisterResult> {
  const now = input.now ?? Date.now
  const lim: RegisterLimits = {
    maxFiles: input.limits?.maxFiles ?? REGISTER_MAX_FILES,
    maxBytes: input.limits?.maxBytes ?? REGISTER_MAX_BYTES,
    timeBudgetMs: input.limits?.timeBudgetMs ?? REGISTER_TIME_BUDGET_MS,
    registerMaxBytes: input.limits?.registerMaxBytes ?? REGISTER_FILE_READ_MAX_BYTES,
  }
  // (a) M1: hash nothing unless the project folder is the session's folder or inside it (real paths).
  let outsideRoot: string | null
  try {
    outsideRoot = projectDirOutsideRoot(input.projectDir, input.fileRoot)
  } catch {
    outsideRoot = "unresolvable"
  }
  if (outsideRoot !== null) return { register: null, registerReason: "project-outside-root" }
  const projectDir = input.projectDir
  const deadline = now() + lim.timeBudgetMs
  const budget = { bytes: 0, maxBytes: lim.maxBytes, over: () => now() >= deadline }

  const reg = await readRegister(projectDir, lim.registerMaxBytes)
  if ("reason" in reg) return { register: null, registerReason: reg.reason }
  const parsed = parseRegister(reg.text)

  const outside: RegisterReply["outside"] = []
  const notFile: RegisterReply["notFile"] = []
  let truncated = false
  // Candidates: listed sources first, then what the roots hold (dirs walked without following links).
  const candidates: string[] = []
  const seen = new Set<string>()
  const add = (rel: string) => {
    if (seen.has(rel)) return true
    if (candidates.length >= lim.maxFiles) return false
    seen.add(rel)
    candidates.push(rel)
    return true
  }
  for (const s of parsed.sources) if (!add(s.path)) truncated = true
  const roots: string[] = []
  for (const root of parsed.roots) {
    if (isPlainRelPath(root)) roots.push(root)
    else outside.push({ path: root, reason: "PATH_OUTSIDE_ROOT" })
  }
  walk: for (const root of roots) {
    const at = await lookup(projectDir, root)
    if (at.kind !== "directory") {
      if (at.kind !== "absent" && !add(root)) truncated = true
      continue
    }
    const queue = [root]
    while (queue.length > 0) {
      if (budget.over()) {
        truncated = true
        break walk
      }
      const dir = queue.shift()!
      let entries
      try {
        entries = await readdir(path.join(projectDir, dir), { withFileTypes: true })
      } catch {
        continue
      }
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      for (const e of entries) {
        const rel = `${dir}/${e.name}`
        if (e.isDirectory()) queue.push(rel)
        else if (!add(rel)) {
          truncated = true
          break walk
        }
      }
    }
  }

  // Hash: regular files only, within the budgets.
  const files: RegisterFile[] = []
  const notChecked = new Set<string>()
  let i = 0
  for (; i < candidates.length; i++) {
    const rel = candidates[i]!
    if (budget.over()) {
      truncated = true
      break
    }
    const at = await lookup(projectDir, rel)
    if (at.kind === "absent") continue
    if (at.kind === "directory") {
      notFile.push({ path: rel, kind: "directory" })
      notChecked.add(rel)
      continue
    }
    if (at.kind === "not-file") {
      notFile.push({ path: rel, kind: at.why })
      notChecked.add(rel)
      continue
    }
    if (budget.bytes + at.st.size > budget.maxBytes) {
      truncated = true
      break
    }
    let hex: string | null
    try {
      hex = await hashFile(path.join(projectDir, rel), at.st, budget)
    } catch {
      truncated = true
      break
    }
    if (hex === null) {
      notFile.push({ path: rel, kind: "unreadable" })
      notChecked.add(rel)
      continue
    }
    files.push({ path: rel, sha256: hex })
  }
  for (; i < candidates.length; i++) notChecked.add(candidates[i]!)
  // Listed sources dropped by the file cap before they became candidates are unknown too.
  for (const s of parsed.sources) if (!seen.has(s.path)) notChecked.add(s.path)

  const d = registerDelta(reg.text, files, { notChecked })
  // Row 78.2: `missing` holds only absent paths (links, non-files and unchecked paths are elsewhere), so "still absent
  // here" is already true for every entry; the carry record is read only when something is missing.
  const originOnly = d.missing.length > 0 ? await readOriginOnly(projectDir, lim.registerMaxBytes) : new Set<string>()
  const inOrigin = d.missing.filter((m) => originOnly.has(m.path))
  const reply: RegisterReply = {
    path: REGISTER_REL_PATH,
    changed: d.changed,
    missing: inOrigin.length > 0 ? d.missing.filter((m) => !originOnly.has(m.path)) : d.missing,
    new: d.new,
    unchanged: d.unchanged,
    notFile,
    outside,
    malformed: d.malformed,
  }
  if (truncated) reply.truncated = true
  if (inOrigin.length > 0) reply.inOrigin = inOrigin
  return { register: reply }
}
