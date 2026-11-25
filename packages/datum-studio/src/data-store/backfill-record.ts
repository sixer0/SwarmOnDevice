/**
 * Swarm 1.3.8 row 80 (H138-09, "backfill"; spec MIG 5; register N-24..N-28; security RC-10): the once-per-project
 * answer record `docs/00_register/backfill.json`.
 *
 * Read (MIG 5.4): the bounded small-file reader lifted out of open.ts (`readSmallProjectFile`, also used there for
 * `carry.json` and `sources.md`): no link at any segment, a regular file, inode match after `O_NOFOLLOW`, at most
 * `BACKFILL_RECORD_MAX_BYTES`. A link, a non-regular file, a file over the cap, bad JSON or a field that breaks MIG 5.2
 * makes the record `invalid`; the caller fails closed (the person is asked again).
 *
 * Write (MIG 5.4, RC-10): every parent segment is checked with lstat (a missing `docs/` or `docs/00_register/` is
 * created, a link or a non-folder is refused `DATA_BACKFILL_RECORD_INVALID`), then a temporary file in the same folder
 * (`O_CREAT | O_EXCL | O_NOFOLLOW`) is renamed over the target. The `.bak` copy of an invalid record is written the
 * same way, so an existing `.bak` link is replaced by the rename and never written through. One writer per project
 * folder at a time (in-process lock; a second writer gets `DATA_BUSY`).
 *
 * The record carries no authority anywhere (register O-3): a forged `no` only stops a question, a forged `yes` that
 * names another folder's mission is read as invalid by the status action.
 */
import { createHash, randomBytes } from "node:crypto"
import { closeSync, constants as fsConstants, fstatSync, fsyncSync, lstatSync, mkdirSync, openSync, readSync, realpathSync, renameSync, rmSync, writeSync, type Stats } from "node:fs"
import path from "node:path"
import { DataToolError } from "./codes.ts"
import { IMPORT_FILE_MAX_BYTES, MISSION_ID_PATTERN } from "./constants.ts"
import { ProjectDataEvidence } from "./data-evidence.ts"

/** N-25: the record, project-relative. @internal test seam */
export const BACKFILL_RECORD_REL = "docs/00_register/backfill.json"
/** MIG 5.4: where the bytes of an invalid record are kept before it is replaced. @internal test seam */
export const BACKFILL_RECORD_BAK_REL = "docs/00_register/backfill.json.bak"
/** N-26 */
const BACKFILL_RECORD_VERSION = 1
/** N-27 (same value as `REGISTER_FILE_READ_MAX_BYTES`). @internal test seam */
export const BACKFILL_RECORD_MAX_BYTES = 1_048_576
export const BACKFILL_HISTORY_MAX = 20
/** @internal test seam */
export const BACKFILL_MOVES_MAX = 2_000
/** @internal test seam */
export const BACKFILL_DOCUMENTS_MAX = 500
/** The `.bak` copy reads the old file in full; beyond this the old file is not copied and the answer is refused. */
const BAK_COPY_MAX_BYTES = 64 * 1_048_576

const O_NOFOLLOW = (fsConstants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0
/** N-28: the `carry.json` pattern (open.ts). */
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/
const MISSION_RE = new RegExp(MISSION_ID_PATTERN)
// Mission row ids are numeric (ROW_ID_PATTERN); the spec example writes "B4", so the record accepts any short plain id.
const ROW_RE = /^[A-Za-z0-9]{1,16}$/
const CODE_RE = /^[A-Z][A-Z0-9_]{1,63}$/
const SOURCE_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/
const IMPORT_RE = /^I-[0-9]{6}$/
const UPSERT_RE = /^U-[0-9]{6}$/

// ---- small project files: no link on the way, regular file, bounded (lifted from open.ts, MIG 5.4) ----

type SmallFile = { text: string } | { reason: "absent" | "not-file" | "too-large" | "unreadable" }

/** lstat of every segment of `rel` under `projectDir`: no link, folders on the way, a regular file at the end. */
function lstatSegments(projectDir: string, rel: string): { st: Stats } | { reason: "absent" | "not-file" | "unreadable" } {
  const parts = rel.split("/")
  for (let i = 0; i < parts.length; i++) {
    let st: Stats | undefined
    try {
      st = lstatSync(path.join(projectDir, ...parts.slice(0, i + 1)), { throwIfNoEntry: false })
    } catch {
      return { reason: "unreadable" }
    }
    if (!st) return { reason: "absent" }
    if (st.isSymbolicLink()) return { reason: "not-file" }
    if (i < parts.length - 1 ? !st.isDirectory() : !st.isFile()) return { reason: i < parts.length - 1 ? "absent" : "not-file" }
    if (i === parts.length - 1) return { st }
  }
  return { reason: "absent" }
}

/** Reads `<projectDir>/<rel>` when it is a regular file reached without a link and at most `max` bytes. */
export function readSmallProjectFile(projectDir: string, rel: string, max: number): SmallFile {
  const at = lstatSegments(projectDir, rel)
  if ("reason" in at) return at
  if (at.st.size > max) return { reason: "too-large" }
  let fd: number
  try {
    fd = openSync(path.join(projectDir, rel), fsConstants.O_RDONLY | O_NOFOLLOW | fsConstants.O_NONBLOCK)
  } catch {
    return { reason: "unreadable" }
  }
  try {
    const st = fstatSync(fd)
    if (!st.isFile() || st.ino !== at.st.ino || st.dev !== at.st.dev) return { reason: "not-file" }
    const buf = Buffer.alloc(max + 1)
    let got = 0
    for (;;) {
      const n = readSync(fd, buf, got, buf.length - got, null)
      if (n <= 0) break
      got += n
      if (got > max) return { reason: "too-large" }
    }
    return { text: buf.subarray(0, got).toString("utf8") }
  } catch {
    return { reason: "unreadable" }
  } finally {
    closeSync(fd)
  }
}

// ---- the record (MIG 5.2) ----

interface BackfillHistoryEntry {
  answer: "yes" | "no"
  answeredAt: string
  mission?: string
}

export interface BackfillMove {
  path: string
  tableIndex?: number
  sheet?: string
  jsonPointer?: string
  source?: string
  status: "moved" | "partial" | "not-moved"
  importId?: string
  upsertId?: string
  rows?: number
  reason?: string
  limit?: string
  mission?: string
  row?: string
  at?: string
}

export interface BackfillOlderFigures {
  documentId: string
  revisionNo: number
  figures?: number
  linkedAt: string | null
}

export interface BackfillRecord {
  version: 1
  answer: "yes" | "no"
  answeredAt: string
  mission?: string
  offered?: { files: number; tables: number; rows: number; truncated: boolean }
  history: BackfillHistoryEntry[]
  moves: BackfillMove[]
  olderFigures: BackfillOlderFigures[]
}

/** Why a record reads as invalid (for logs and refusal details; never file text). */
type BackfillRecordFault = "not-file" | "too-large" | "unreadable" | "json" | "shape"

export type BackfillRecordRead = { state: "absent" } | { state: "invalid"; fault: BackfillRecordFault } | { state: "valid"; record: BackfillRecord }

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => v !== null && typeof v === "object" && !Array.isArray(v)
const onlyKeys = (o: Obj, allowed: ReadonlySet<string>) => Object.keys(o).every((k) => allowed.has(k))
const isStr = (v: unknown, max: number, min = 1): v is string => typeof v === "string" && v.length >= min && v.length <= max
const isInt = (v: unknown, min: number): v is number => typeof v === "number" && Number.isInteger(v) && v >= min
const isIso = (v: unknown): v is string => typeof v === "string" && ISO_RE.test(v)
const isMission = (v: unknown): v is string => typeof v === "string" && MISSION_RE.test(v)
const isAnswer = (v: unknown): v is "yes" | "no" => v === "yes" || v === "no"

const RECORD_KEYS = new Set(["version", "answer", "answeredAt", "mission", "offered", "history", "moves", "olderFigures"])
const OFFERED_KEYS = new Set(["files", "tables", "rows", "truncated"])
const HISTORY_KEYS = new Set(["answer", "answeredAt", "mission"])
const MOVE_KEYS = new Set(["path", "tableIndex", "sheet", "jsonPointer", "source", "status", "importId", "upsertId", "rows", "reason", "limit", "mission", "row", "at"])
const FIGURES_KEYS = new Set(["documentId", "revisionNo", "figures", "linkedAt"])

/** `mission` required with `yes`, forbidden with `no` (MIG 5.2). */
function answerPairOk(o: Obj): boolean {
  if (!isAnswer(o.answer) || !isIso(o.answeredAt)) return false
  return o.answer === "yes" ? isMission(o.mission) : o.mission === undefined
}

function moveOk(v: unknown): v is BackfillMove {
  if (!isObj(v) || !onlyKeys(v, MOVE_KEYS)) return false
  if (!isStr(v.path, 1024)) return false
  if (v.status !== "moved" && v.status !== "partial" && v.status !== "not-moved") return false
  if (v.tableIndex !== undefined && !isInt(v.tableIndex, 1)) return false
  if (v.sheet !== undefined && !isStr(v.sheet, 31)) return false
  if (v.jsonPointer !== undefined && !isStr(v.jsonPointer, 1000, 0)) return false
  if (v.source !== undefined && !(typeof v.source === "string" && SOURCE_RE.test(v.source))) return false
  if (v.importId !== undefined && !(typeof v.importId === "string" && IMPORT_RE.test(v.importId))) return false
  if (v.upsertId !== undefined && !(typeof v.upsertId === "string" && UPSERT_RE.test(v.upsertId))) return false
  if (v.rows !== undefined && !isInt(v.rows, 0)) return false
  if (v.mission !== undefined && !isMission(v.mission)) return false
  if (v.row !== undefined && !(typeof v.row === "string" && ROW_RE.test(v.row))) return false
  if (v.at !== undefined && !isIso(v.at)) return false
  // `not-moved` needs its refusal code (and may carry its limit); `partial` may name the upsert refusal (MIG 8.1, row
  // 81: the more specific rule over 5.2's "not-moved only"); `moved` carries neither.
  if (v.status === "not-moved") {
    if (!(typeof v.reason === "string" && CODE_RE.test(v.reason))) return false
    if (v.limit !== undefined && !isStr(v.limit, 40)) return false
  } else if (v.limit !== undefined || (v.reason !== undefined && !(v.status === "partial" && typeof v.reason === "string" && CODE_RE.test(v.reason)))) return false
  return true
}

function figuresOk(v: unknown): v is BackfillOlderFigures {
  if (!isObj(v) || !onlyKeys(v, FIGURES_KEYS)) return false
  if (!isStr(v.documentId, 200) || !isInt(v.revisionNo, 1)) return false
  if (v.figures !== undefined && !isInt(v.figures, 0)) return false
  return v.linkedAt === null || isIso(v.linkedAt)
}

/** MIG 5.2 over parsed JSON: the record, or null when any field breaks the schema. @internal test seam */
export function parseBackfillRecord(raw: unknown): BackfillRecord | null {
  if (!isObj(raw) || !onlyKeys(raw, RECORD_KEYS)) return null
  if (raw.version !== BACKFILL_RECORD_VERSION || !answerPairOk(raw)) return null
  let offered: BackfillRecord["offered"]
  if (raw.offered !== undefined) {
    const o = raw.offered
    if (!isObj(o) || !onlyKeys(o, OFFERED_KEYS) || !isInt(o.files, 0) || !isInt(o.tables, 0) || !isInt(o.rows, 0) || typeof o.truncated !== "boolean") return null
    offered = { files: o.files, tables: o.tables, rows: o.rows, truncated: o.truncated }
  }
  const history = raw.history ?? []
  if (!Array.isArray(history) || history.length > BACKFILL_HISTORY_MAX) return null
  if (!history.every((h) => isObj(h) && onlyKeys(h, HISTORY_KEYS) && answerPairOk(h))) return null
  const moves = raw.moves ?? []
  if (!Array.isArray(moves) || moves.length > BACKFILL_MOVES_MAX || !moves.every(moveOk)) return null
  const olderFigures = raw.olderFigures ?? []
  if (!Array.isArray(olderFigures) || olderFigures.length > BACKFILL_DOCUMENTS_MAX || !olderFigures.every(figuresOk)) return null
  return {
    version: 1,
    answer: raw.answer as "yes" | "no",
    answeredAt: raw.answeredAt as string,
    ...(raw.answer === "yes" ? { mission: raw.mission as string } : {}),
    ...(offered ? { offered } : {}),
    history: history as BackfillHistoryEntry[],
    moves: moves as BackfillMove[],
    olderFigures: olderFigures as BackfillOlderFigures[],
  }
}

/** Reads `docs/00_register/backfill.json` of `projectDir` (MIG 5.4). Never throws, never follows a link. */
export function readBackfillRecord(projectDir: string): BackfillRecordRead {
  const f = readSmallProjectFile(projectDir, BACKFILL_RECORD_REL, BACKFILL_RECORD_MAX_BYTES)
  if (!("text" in f)) {
    if (f.reason === "absent") {
      // "absent" also covers a non-folder on the way; only a truly missing record is absent (fail closed otherwise).
      return lstatOrNull(path.join(projectDir, BACKFILL_RECORD_REL)) === null && parentsAreFolders(projectDir) ? { state: "absent" } : { state: "invalid", fault: "not-file" }
    }
    return { state: "invalid", fault: f.reason }
  }
  let raw: unknown
  try {
    raw = JSON.parse(f.text)
  } catch {
    return { state: "invalid", fault: "json" }
  }
  const record = parseBackfillRecord(raw)
  return record ? { state: "valid", record } : { state: "invalid", fault: "shape" }
}

function lstatOrNull(p: string): Stats | null {
  try {
    return lstatSync(p, { throwIfNoEntry: false }) ?? null
  } catch {
    return null
  }
}

/** Every existing parent segment of the record is a real folder (a missing one is fine: nothing was written yet). */
function parentsAreFolders(projectDir: string): boolean {
  const parts = BACKFILL_RECORD_REL.split("/").slice(0, -1)
  for (let i = 0; i < parts.length; i++) {
    const st = lstatOrNull(path.join(projectDir, ...parts.slice(0, i + 1)))
    if (st === null) return true
    if (st.isSymbolicLink() || !st.isDirectory()) return false
  }
  return true
}

// ---- write (MIG 5.4, RC-10) ----

const LOCKS = new Set<string>()

function lockKey(projectDir: string): string {
  try {
    return realpathSync(projectDir)
  } catch {
    return path.resolve(projectDir)
  }
}

/** One writer per project folder at a time (MIG 5.4): a second writer gets `DATA_BUSY`. */
export function withBackfillRecordLock<T>(projectDir: string, fn: () => T): T {
  const key = lockKey(projectDir)
  if (LOCKS.has(key)) throw new DataToolError("DATA_BUSY", "another call is writing docs/00_register/backfill.json of this project; try again", { reason: "backfill-record" })
  LOCKS.add(key)
  try {
    return fn()
  } finally {
    LOCKS.delete(key)
  }
}

function refuseLink(reason: string): never {
  throw new DataToolError("DATA_BACKFILL_RECORD_INVALID", "docs/00_register/backfill.json cannot be written safely: a link or a non-folder is on its path; nothing was written", { reason })
}

/** lstat walk of `docs/00_register`, creating a missing segment; a link or a non-folder is refused (RC-10). */
function ensureRegisterFolder(projectDir: string): string {
  const parts = BACKFILL_RECORD_REL.split("/").slice(0, -1)
  for (let i = 0; i < parts.length; i++) {
    const p = path.join(projectDir, ...parts.slice(0, i + 1))
    let st = lstatOrNull(p)
    if (st === null) {
      try {
        mkdirSync(p, { mode: 0o755 })
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e
      }
      st = lstatOrNull(p)
    }
    if (st === null || st.isSymbolicLink() || !st.isDirectory()) refuseLink("link-in-path")
  }
  return path.join(projectDir, ...parts)
}

/** Writes `bytes` to `<folder>/<name>` by a fresh temporary file (`O_CREAT|O_EXCL|O_NOFOLLOW`) and a rename. */
function writeByRename(folder: string, name: string, bytes: Buffer): void {
  const target = path.join(folder, name)
  const existing = lstatOrNull(target)
  // A folder at the target would make the rename fail or nest; anything else (a link included) is replaced, never followed.
  if (existing?.isDirectory()) refuseLink("target-is-folder")
  const tmp = path.join(folder, `.${name}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`)
  const fd = openSync(tmp, fsConstants.O_WRONLY | fsConstants.O_CREAT | fsConstants.O_EXCL | O_NOFOLLOW, 0o644)
  let renamed = false
  try {
    let off = 0
    while (off < bytes.length) off += writeSync(fd, bytes, off, bytes.length - off)
    fsyncSync(fd)
    closeSync(fd)
    renameSync(tmp, target)
    renamed = true
  } finally {
    if (!renamed) {
      try {
        closeSync(fd)
      } catch {
        // already closed
      }
      rmSync(tmp, { force: true })
    }
  }
}

/** The bytes of the current record file when it is a regular file reached without a link (for the `.bak` copy). */
function oldRecordBytes(projectDir: string): Buffer {
  const at = lstatSegments(projectDir, BACKFILL_RECORD_REL)
  if ("reason" in at) refuseLink("record-not-file")
  if (at.st.size > BAK_COPY_MAX_BYTES) refuseLink("record-too-large-to-keep")
  const fd = openSync(path.join(projectDir, BACKFILL_RECORD_REL), fsConstants.O_RDONLY | O_NOFOLLOW | fsConstants.O_NONBLOCK)
  try {
    const st = fstatSync(fd)
    if (!st.isFile() || st.ino !== at.st.ino || st.dev !== at.st.dev) refuseLink("record-not-file")
    const buf = Buffer.alloc(st.size)
    let got = 0
    while (got < buf.length) {
      const n = readSync(fd, buf, got, buf.length - got, null)
      if (n <= 0) break
      got += n
    }
    return buf.subarray(0, got)
  } finally {
    closeSync(fd)
  }
}

/**
 * Writes the record (MIG 5.4). With `keepOld` the current (invalid) file is first copied to `backfill.json.bak` by the
 * same temporary-file-and-rename rule (RC-10). The caller holds `withBackfillRecordLock`.
 */
export function writeBackfillRecord(projectDir: string, record: BackfillRecord, o: { keepOld?: boolean } = {}): { bak: boolean } {
  if (parseBackfillRecord(record) === null) throw new Error("writeBackfillRecord: record breaks MIG 5.2")
  const bytes = Buffer.from(`${JSON.stringify(record, null, 2)}\n`, "utf8")
  if (bytes.length > BACKFILL_RECORD_MAX_BYTES) throw new DataToolError("DATA_BACKFILL_RECORD_INVALID", "the record would exceed its size cap; nothing was written", { reason: "too-large", limit: BACKFILL_RECORD_MAX_BYTES })
  const folder = ensureRegisterFolder(projectDir)
  let bak = false
  if (o.keepOld === true && lstatOrNull(path.join(projectDir, BACKFILL_RECORD_REL)) !== null) {
    writeByRename(folder, path.basename(BACKFILL_RECORD_BAK_REL), oldRecordBytes(projectDir))
    bak = true
  }
  writeByRename(folder, path.basename(BACKFILL_RECORD_REL), bytes)
  return { bak }
}

// ---- row 81: what a move claims, checked against the project (MIG 6.2 record rules, 8.2) ----

/**
 * The sha256 of `<projectDir>/<rel>` when it is a regular file reached without a link at any segment (the same lstat
 * walk, `O_NOFOLLOW` and inode match as the record reader) and at most `IMPORT_FILE_MAX_BYTES` (an import never took a
 * larger file). Otherwise the reason. Never throws, never follows a link.
 */
export function hashProjectFile(projectDir: string, rel: string): { sha256: string } | { reason: "absent" | "not-file" | "too-large" | "unreadable" } {
  const at = lstatSegments(projectDir, rel)
  if ("reason" in at) return at
  if (at.st.size > IMPORT_FILE_MAX_BYTES) return { reason: "too-large" }
  let fd: number
  try {
    fd = openSync(path.join(projectDir, rel), fsConstants.O_RDONLY | O_NOFOLLOW | fsConstants.O_NONBLOCK)
  } catch {
    return { reason: "unreadable" }
  }
  try {
    const st = fstatSync(fd)
    if (!st.isFile() || st.ino !== at.st.ino || st.dev !== at.st.dev) return { reason: "not-file" }
    const h = createHash("sha256")
    const buf = Buffer.allocUnsafe(1 << 20)
    let got = 0
    for (;;) {
      const n = readSync(fd, buf, 0, buf.length, null)
      if (n <= 0) break
      got += n
      if (got > IMPORT_FILE_MAX_BYTES) return { reason: "too-large" }
      h.update(buf.subarray(0, n))
    }
    return { sha256: h.digest("hex") }
  } catch {
    return { reason: "unreadable" }
  } finally {
    closeSync(fd)
  }
}

/** One `meta_import` row as the record checks read it (no value, no cell text). */
interface BackfillImportFacts {
  mission: string
  fileSha256: string
  rows: number
  tableIndex: number | null
  sheet: string | null
  jsonPointer: string | null
}

/**
 * The read-only `meta_import` question of `record` and of the `status` re-check (MIG 8.2), on the data-evidence
 * skeleton (row 76.1): no database -> `no-database`; a foreign or broken file, or no `meta_import` table ->
 * `unavailable` (fail closed: nothing is trusted). Primary-key lookups only.
 * @internal test seam
 */
export class BackfillImportReader extends ProjectDataEvidence {
  imports(projectDir: string, ids: readonly string[]) {
    return this.withDataFile(projectDir, "BackfillImportReader.imports", { ids: ids.length }, (db, unavailable) => {
      if (!db.get("SELECT 1 AS x FROM sqlite_master WHERE type = 'table' AND name = 'meta_import'")) return unavailable(null, "no-table")
      const found = new Map<string, BackfillImportFacts>()
      for (const id of new Set(ids)) {
        const r = db.get<{ mission: string; file_sha256: string; rows: number; table_index: number | null; sheet: string | null; json_pointer: string | null }>(
          `SELECT "mission", "file_sha256", "rows", "table_index", "sheet", "json_pointer" FROM "meta_import" WHERE "id" = ?`,
          [id],
        )
        if (r) {
          found.set(id, {
            mission: String(r.mission),
            fileSha256: String(r.file_sha256),
            rows: Number(r.rows),
            tableIndex: r.table_index == null ? null : Number(r.table_index),
            sheet: r.sheet ?? null,
            jsonPointer: r.json_pointer ?? null,
          })
        }
      }
      return { state: "imports" as const, found }
    })
  }
}
