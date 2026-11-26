/**
 * Swarm 1.3.8 row 79a (H138-09, "backfill"; spec MIG 4, register N-05, security RC-11 and Rec-2): the project-wide scan
 * for raw collected data that lives only in files, and the coverage check against the project database.
 *
 * - Where (MIG 4.1): the session's project folder. `docs/` is walked first, breadth-first, then the rest of the folder.
 *   Never entered: a segment starting with `.`, `node_modules`, and `docs/00_register/` (registers and the database).
 * - RC-11: a folder that is the home folder, its parent, `/`, a drive root or a volume root (`/Volumes/<x>`,
 *   `/mnt/<x>`, `/media/<x>`, `/media/<user>/<x>`) is not scanned at all (`rootSkipped: "root-too-broad"`).
 * - Links are never followed, only counted (`INVENTORY_FOLLOW_LINKS` false). Each file is reached by the shared lstat
 *   walk (`walkProjectPath`, row 94) and opened with O_NOFOLLOW | O_NONBLOCK; the opened file must be the one lstat saw,
 *   so a FIFO, device or swapped-in entry is never read.
 * - Caps: `INVENTORY_MAX_FILES` data files looked at, `INVENTORY_MAX_BYTES` hashed, `INVENTORY_MAX_MS` (or
 *   `BACKFILL_QUICK_SCAN_MS` for the session-start fact). The first cap reached ends the walk with `truncated: true`.
 * - Per kind (MIG 4.2): Markdown counts per table, through the importer's own `markdownTables` (the scanner behind
 *   `markdownFileTableRows`, raw-table.ts), so `tableIndex` and the row count are what an import would load; a table
 *   counts at `RAW_TABLE_ROWS_WARN` body rows. CSV/TSV count with one data line. XLSX always counts (not parsed). JSON
 *   counts when the top level, or one property of a top-level object, is an array of at least `RAW_TABLE_ROWS_WARN`
 *   objects; a JSON file over `RAW_TABLE_READ_MAX_BYTES` is skipped as `json-unread`.
 * - Rec-2 (U28 question 10): a data file whose name matches `BACKFILL_SECRET_NAME_RE` is flagged, never read, never
 *   hashed and never a candidate.
 * - Paths in the result are raw project-relative text; the tool reply neutralises them (row 79b, open.ts rule).
 *
 * Read-only. Never throws for what it finds; a bad `roots` entry is refused with `PATH_OUTSIDE_ROOT`.
 */
import { createHash } from "node:crypto"
import { constants, realpathSync, type Stats } from "node:fs"
import { open, readdir } from "node:fs/promises"
import { homedir } from "node:os"
import path from "node:path"
import { StoreError } from "../store/errors.ts"
import { isPlainSegment, walkProjectPath } from "../store/mission/deliverable-path.ts"
import {
  BACKFILL_QUICK_SCAN_MS,
  BACKFILL_SECRET_NAME_RE,
  IMPORT_FILE_MAX_BYTES,
  INVENTORY_MAX_BYTES,
  INVENTORY_MAX_FILES,
  INVENTORY_MAX_MS,
  RAW_TABLE_READ_MAX_BYTES,
  RAW_TABLE_ROWS_WARN,
  type ImportFormat,
} from "./constants.ts"
import { ProjectDataEvidence } from "./data-evidence.ts"
import { DATA_DIR_SEGMENTS } from "./data-path.ts"
import { markdownLines, markdownTables } from "./import-readers.ts"
import type { BackfillCandidate, BackfillCoverage, BackfillPart, BackfillRootSkip, BackfillScanResult, BackfillSkipReason } from "./types.ts"

const OPEN_FLAGS = constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0)
const CHUNK = 65_536
/** `docs/00_register`: the register folder (database, sources.md, glossary.md, carry.json, backfill.json). */
const REGISTER_DIR = DATA_DIR_SEGMENTS.slice(0, 2).join("/")
const KIND_OF: Record<string, ImportFormat> = { ".md": "md", ".markdown": "md", ".csv": "csv", ".tsv": "csv", ".xlsx": "xlsx", ".json": "json" }

interface BackfillScanLimits {
  maxFiles: number
  maxBytes: number
  maxMs: number
}

interface BackfillScanOptions {
  /** The session-start budget (`BACKFILL_QUICK_SCAN_MS`) instead of `INVENTORY_MAX_MS`. */
  quick?: boolean
  /** Project-relative folders or files to scan instead of the whole folder (each refused unless plain segments). */
  roots?: readonly string[]
  now?: () => number
  /** Test seams. */
  limits?: Partial<BackfillScanLimits>
  homeDir?: string
}

/** A file the caller already found and hashed (the `studio_data_open` inventory, MIG 4.5). */
interface BackfillKnownFile {
  path: string
  sha256?: string
}

/** The scan of `projectDir` (an absolute folder; the session's file root). */
export async function scanBackfill(projectDir: string, o: BackfillScanOptions = {}): Promise<BackfillScanResult> {
  const roots = o.roots === undefined ? undefined : checkBackfillRoots(o.roots)
  const out = emptyResult()
  const real = projectRoot(projectDir, o.homeDir ?? homedir())
  if (typeof real !== "string") return { ...out, rootSkipped: real.skip }
  const run = new Run(real, out, o)
  if (roots) {
    for (const r of roots) if (!(await run.walkFrom(r))) break
  } else if (await run.walkFrom("docs")) await run.walkFrom("", "docs")
  return totals(out)
}

/**
 * MIG 4.5: classifies files another walk already found (paths project-relative). A path that is not plain segments
 * inside the folder, or that the shared lstat walk does not reach as a regular file, is counted (`outside`,
 * `not-regular`) and never opened. A given `sha256` is trusted (the inventory just hashed the file).
 */
export async function classifyBackfillFiles(projectDir: string, files: readonly BackfillKnownFile[], o: Omit<BackfillScanOptions, "roots"> = {}): Promise<BackfillScanResult> {
  const out = emptyResult()
  const real = projectRoot(projectDir, o.homeDir ?? homedir())
  if (typeof real !== "string") return { ...out, rootSkipped: real.skip }
  const run = new Run(real, out, o)
  for (const f of files) {
    const parts = typeof f.path === "string" ? f.path.split("/") : []
    if (parts.length === 0 || !parts.every(isPlainSegment)) {
      count(out, "outside")
      continue
    }
    if (excludedRel(f.path)) continue
    if (!(await run.file(f.path, f.sha256))) break
  }
  return totals(out)
}

/**
 * MIG 4.4: drops the parts the project database already holds. A part is covered when `meta_import` has a row with the
 * file's current sha256 and the same part (Markdown `table_index`, JSON `json_pointer`; CSV and XLSX any row of that
 * hash). No database: everything is uncovered. A database that cannot be read (open error, foreign `application_id`,
 * no `meta_import`): `unreadable`, nothing listed (state `blocked`, the agent stops and reports).
 */
export function backfillCoverage(projectDir: string, candidates: readonly BackfillCandidate[], reader: BackfillCoverageReader = new BackfillCoverageReader()): BackfillCoverage {
  const r = reader.importedParts(projectDir, candidates.flatMap((c) => (c.sha256 ? [c.sha256] : [])))
  if (r.state === "no-database") return { database: "absent", uncovered: [...candidates] }
  if (r.state === "unavailable") return { database: "unreadable", uncovered: [] }
  const uncovered = candidates.flatMap((c) => {
    const have = c.sha256 ? r.parts.get(c.sha256) : undefined
    if (!have) return [c]
    if (c.kind === "csv" || c.kind === "xlsx") return []
    const left = c.parts.filter((p) => !have.some((h) => (c.kind === "md" ? h.tableIndex === p.tableIndex : h.jsonPointer === p.jsonPointer)))
    if (left.length === 0) return []
    return [{ ...c, parts: left, rows: left.reduce((n, p) => n + p.rows, 0) }]
  })
  return { database: "present", uncovered }
}

/**
 * The read-only `meta_import` question of the coverage check, on the data-evidence skeleton (row 76.1). The default
 * reader of `backfillCoverage`; a caller passes its own to log through its logger.
 * @internal test seam
 */
export class BackfillCoverageReader extends ProjectDataEvidence {
  importedParts(projectDir: string, shas: readonly string[]) {
    return this.withDataFile(projectDir, "BackfillCoverageReader.importedParts", { files: shas.length }, (db, unavailable) => {
      if (!db.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'meta_import'")) return unavailable(null, "no-table")
      const parts = new Map<string, Array<{ tableIndex: number | null; jsonPointer: string | null }>>()
      for (const sha of new Set(shas)) {
        const rows = db.all<{ table_index: number | null; json_pointer: string | null }>(`SELECT "table_index", "json_pointer" FROM "meta_import" WHERE "file_sha256" = ?`, [sha])
        if (rows.length > 0) parts.set(sha, rows.map((x) => ({ tableIndex: x.table_index == null ? null : Number(x.table_index), jsonPointer: x.json_pointer })))
      }
      return { state: "parts" as const, parts }
    })
  }

  /** 1.3.9 row 59 (DATA B5 step 3b): every `meta_source.id`, all statuses, read-only (the backfill writer never reuses one). */
  sourceIds(projectDir: string) {
    return this.withDataFile(projectDir, "BackfillCoverageReader.sourceIds", {}, (db, unavailable) => {
      if (!db.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'meta_source'")) return unavailable(null, "no-table")
      return { state: "ids" as const, ids: db.all<{ id: string }>(`SELECT "id" FROM "meta_source"`).map((r) => String(r.id)) }
    })
  }
}

/** True when the base name of `rel` looks like a credential (Rec-2). */
/** @internal test seam */
export function isSecretLikeName(rel: string): boolean {
  return BACKFILL_SECRET_NAME_RE.test(path.posix.basename(rel).toLowerCase())
}

/** Validates `roots`: each a plain project-relative path (no `.`/`..`, not absolute, no backslash), else `PATH_OUTSIDE_ROOT`. */
/** @internal test seam */
export function checkBackfillRoots(roots: readonly unknown[]): string[] {
  return [
    ...new Set(
      roots.map((r) => {
        const rel = typeof r === "string" ? r.replace(/\/+$/, "") : r
        if (typeof rel !== "string" || !rel.split("/").every(isPlainSegment)) {
          throw new StoreError("PATH_OUTSIDE_ROOT", "a backfill scan root must be a folder inside the project, written project-relative with / (no '..', not absolute)", {
            pointer: "/roots",
          })
        }
        return rel
      }),
    ),
  ]
}

// ---- the walk ----

class Stop extends Error {}

class Run {
  private readonly lim: BackfillScanLimits
  private readonly deadline: number
  private readonly now: () => number
  private bytes = 0
  private looked = 0
  private readonly seen = new Set<string>()

  constructor(
    private readonly root: string,
    private readonly out: BackfillScanResult,
    o: Omit<BackfillScanOptions, "roots">,
  ) {
    this.now = o.now ?? Date.now
    this.lim = {
      maxFiles: o.limits?.maxFiles ?? INVENTORY_MAX_FILES,
      maxBytes: o.limits?.maxBytes ?? INVENTORY_MAX_BYTES,
      maxMs: o.limits?.maxMs ?? (o.quick ? BACKFILL_QUICK_SCAN_MS : INVENTORY_MAX_MS),
    }
    this.deadline = this.now() + this.lim.maxMs
  }

  /** Breadth-first walk from `start` ("" = the folder itself), skipping `skipTop` at the top. False when a cap ended it. */
  async walkFrom(start: string, skipTop?: string): Promise<boolean> {
    if (start !== "") {
      if (excludedRel(start)) return true
      const w = walkProjectPath(this.root, start.split("/"))
      if (w.kind === "link") {
        this.out.links++
        return true
      }
      if (w.kind !== "entry") return true
      if (w.st.isFile()) return this.file(start)
      if (!w.st.isDirectory()) {
        count(this.out, "not-regular")
        return true
      }
    }
    const queue = [start]
    while (queue.length > 0) {
      if (this.over()) return this.stop()
      const dir = queue.shift()!
      const entries = await readdir(path.join(this.root, dir), { withFileTypes: true }).catch(() => null)
      if (entries === null) {
        count(this.out, "unreadable")
        continue
      }
      entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
      for (const e of entries) {
        const rel = dir === "" ? e.name : `${dir}/${e.name}`
        if ((dir === "" && e.name === skipTop) || excludedRel(rel) || !isPlainSegment(e.name)) continue
        if (e.isSymbolicLink()) {
          this.out.links++
          continue
        }
        if (e.isDirectory()) {
          queue.push(rel)
          continue
        }
        if (kindOf(rel) === null) continue
        if (!e.isFile()) {
          count(this.out, "not-regular")
          continue
        }
        if (!(await this.file(rel))) return false
      }
    }
    return true
  }

  /** Looks at one data file. False when a cap ended the walk. */
  async file(rel: string, knownSha?: string): Promise<boolean> {
    const kind = kindOf(rel)
    if (kind === null || this.seen.has(rel)) return true
    if (this.looked >= this.lim.maxFiles || this.over()) return this.stop()
    this.seen.add(rel)
    this.looked++
    if (isSecretLikeName(rel)) {
      this.out.flagged.push({ path: rel, reason: "secret-name" })
      return true
    }
    const w = walkProjectPath(this.root, rel.split("/"))
    if (w.kind === "link") {
      this.out.links++
      return true
    }
    if (w.kind !== "entry") {
      count(this.out, w.kind === "absent" ? "unreadable" : "not-regular")
      return true
    }
    if (!w.st.isFile()) {
      count(this.out, "not-regular")
      return true
    }
    const size = w.st.size
    if (kind === "json" && size > RAW_TABLE_READ_MAX_BYTES) {
      count(this.out, "json-unread")
      return true
    }
    const tooLarge = size > IMPORT_FILE_MAX_BYTES
    const hash = !tooLarge && knownSha === undefined
    if (hash && this.bytes + size > this.lim.maxBytes) return this.stop()
    let read: { head: Buffer; sha256?: string } | null
    try {
      read = await this.read(w.abs, w.st, kind === "xlsx" ? 0 : RAW_TABLE_READ_MAX_BYTES, hash)
    } catch (e) {
      if (e instanceof Stop) return this.stop()
      throw e
    }
    if (read === null) {
      count(this.out, "unreadable")
      return true
    }
    const sha256 = knownSha ?? read.sha256
    const partialRead = kind !== "xlsx" && size > RAW_TABLE_READ_MAX_BYTES
    const found = classify(kind, read.head)
    if (found === "json-invalid") {
      count(this.out, "json-invalid")
      return true
    }
    if (found === null) return true
    this.out.candidates.push({
      path: rel,
      kind,
      bytes: size,
      ...(sha256 && !tooLarge ? { sha256 } : {}),
      parts: found.parts,
      ...(found.rows === undefined ? {} : { rows: found.rows }),
      ...(tooLarge ? { tooLarge: true as const } : {}),
      ...(partialRead ? { partialRead: true as const } : {}),
    })
    return true
  }

  /** The first `headMax` bytes of one regular file, and its sha256 when `hash`; null when it changed kind or cannot be read. */
  private async read(abs: string, seen: Stats, headMax: number, hash: boolean): Promise<{ head: Buffer; sha256?: string } | null> {
    const fh = await open(abs, OPEN_FLAGS).catch(() => null)
    if (fh === null) return null
    try {
      const st = await fh.stat()
      if (!st.isFile() || st.ino !== seen.ino || st.dev !== seen.dev) return null
      const h = hash ? createHash("sha256") : null
      const head = Buffer.alloc(Math.min(st.size, headMax))
      const buf = Buffer.allocUnsafe(CHUNK)
      let got = 0
      for (;;) {
        if (this.over()) throw new Stop()
        const { bytesRead } = await fh.read(buf, 0, CHUNK, null)
        if (bytesRead === 0) break
        if (got < head.length) buf.copy(head, got, 0, Math.min(bytesRead, head.length - got))
        got += bytesRead
        if (!h) {
          if (got >= head.length) break
          continue
        }
        this.bytes += bytesRead
        if (this.bytes > this.lim.maxBytes) throw new Stop()
        h.update(buf.subarray(0, bytesRead))
      }
      return { head: head.subarray(0, Math.min(got, head.length)), ...(h ? { sha256: h.digest("hex") } : {}) }
    } catch (e) {
      if (e instanceof Stop) throw e
      return null
    } finally {
      await fh.close().catch(() => {})
    }
  }

  private over() {
    return this.now() >= this.deadline
  }

  private stop() {
    this.out.truncated = true
    return false
  }
}

/** Parts and rows of one file's first bytes; null when it holds no raw data by MIG 4.2. */
function classify(kind: ImportFormat, head: Buffer): { parts: BackfillPart[]; rows?: number } | null | "json-invalid" {
  if (kind === "xlsx") return { parts: [] }
  const text = head.toString("utf8")
  if (kind === "md") {
    const parts = [...markdownTables(markdownLines(text))].flatMap((t, i) => (t.bodyEnd - t.bodyStart >= RAW_TABLE_ROWS_WARN ? [{ tableIndex: i + 1, rows: t.bodyEnd - t.bodyStart }] : []))
    return parts.length === 0 ? null : { parts, rows: parts.reduce((n, p) => n + p.rows, 0) }
  }
  if (kind === "csv") {
    const rows = markdownLines(text).filter((l) => l.trim() !== "").length - 1
    return rows >= 1 ? { parts: [], rows } : null
  }
  let doc: unknown
  try {
    doc = JSON.parse(text)
  } catch {
    return "json-invalid"
  }
  const parts = (
    Array.isArray(doc) ? [{ jsonPointer: "", arr: doc }] : isObject(doc) ? Object.entries(doc).map(([k, v]) => ({ jsonPointer: `/${k.replace(/~/g, "~0").replace(/\//g, "~1")}`, arr: v })) : []
  ).flatMap((p) => (Array.isArray(p.arr) && p.arr.length >= RAW_TABLE_ROWS_WARN && p.arr.every(isObject) ? [{ jsonPointer: p.jsonPointer, rows: p.arr.length }] : []))
  return parts.length === 0 ? null : { parts, rows: parts.reduce((n, p) => n + p.rows, 0) }
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v)
}

function kindOf(rel: string): ImportFormat | null {
  return KIND_OF[path.posix.extname(rel).toLowerCase()] ?? null
}

/** Dot segments, `node_modules` and the register folder are never entered (MIG 4.1). */
function excludedRel(rel: string): boolean {
  return rel === REGISTER_DIR || rel.startsWith(`${REGISTER_DIR}/`) || rel.split("/").some((s) => s.startsWith(".") || s === "node_modules")
}

/**
 * The real path of the project folder, or why it is not scanned. RC-11: home, its parent, `/`, a drive root and a
 * volume root are too broad to be a project.
 */
function projectRoot(projectDir: string, home: string): string | { skip: BackfillRootSkip } {
  if (typeof projectDir !== "string" || !path.isAbsolute(projectDir) || projectDir.includes("\u0000")) return { skip: "root-unreadable" }
  const real = realOrNull(projectDir)
  if (real === null) return { skip: "root-unreadable" }
  const realHome = realOrNull(home) ?? path.resolve(home)
  const parent = path.dirname(real)
  const broad =
    path.parse(real).root === real ||
    real === realHome ||
    real === path.dirname(realHome) ||
    ["/Volumes", "/mnt", "/media"].includes(parent) ||
    path.dirname(parent) === "/media"
  if (broad) return { skip: "root-too-broad" }
  const w = walkProjectPath(path.dirname(real), [path.basename(real)])
  return w.kind === "entry" && w.st.isDirectory() ? real : { skip: "root-unreadable" }
}

function realOrNull(p: string): string | null {
  try {
    return realpathSync(p)
  } catch {
    return null
  }
}

function emptyResult(): BackfillScanResult {
  return { candidates: [], flagged: [], files: 0, tables: 0, rows: 0, truncated: false, links: 0, skipped: {} }
}

function count(out: BackfillScanResult, why: BackfillSkipReason) {
  out.skipped[why] = (out.skipped[why] ?? 0) + 1
}

function totals(out: BackfillScanResult): BackfillScanResult {
  out.files = out.candidates.length
  out.tables = out.candidates.reduce((n, c) => n + (c.kind === "md" ? c.parts.length : 0), 0)
  out.rows = out.candidates.reduce((n, c) => n + (c.rows ?? 0), 0)
  return out
}
