/**
 * Small project files read without following a link, and the project folder as a disk path.
 *
 * A leaf module: it imports `node:` modules only. The store layer (mission-store.ts, approve-guard.ts) and the data
 * layer (backfill-record.ts, open.ts) share it, so neither needs the other to read the backfill record. Importing
 * backfill-record.ts from approve-guard.ts would close the cycle data-evidence -> data-path -> mission-store ->
 * approve-guard -> backfill-record -> data-evidence, and approve-guard reading `nativeProjectDir` from mission-store.ts
 * was a second cycle; both are gone because this file depends on neither side.
 *
 * 1.3.9 row 133: it also holds the backfill proof reader, so the mission store (RC-E) can read the proof without
 * importing backfill-record.ts.
 */
import { closeSync, constants as fsConstants, fstatSync, lstatSync, openSync, readSync, type Stats } from "node:fs"
import path from "node:path"

/** N-25: the once-per-project backfill answer record, project-relative. */
export const BACKFILL_RECORD_REL = "docs/00_register/backfill.json"
/** N-27 (same value as `REGISTER_FILE_READ_MAX_BYTES`). */
export const BACKFILL_RECORD_MAX_BYTES = 1_048_576
/** 1.3.9 CONSENT B3 (row 133): the typed-by-person proof of the backfill answer, kept beside the record, never in it. */
export const BACKFILL_PROOF_REL = "docs/00_register/backfill.proof.json"
/** CONSENT B3.3: the proof read cap. */
export const BACKFILL_PROOF_MAX_BYTES = 1024

/** One lstat that reads a missing or unreadable entry as null (shared by the data store and the done gate; 107R R7). */
export function lstatOrNull(p: string): Stats | null {
  try {
    return lstatSync(p, { throwIfNoEntry: false }) ?? null
  } catch {
    return null
  }
}

const O_NOFOLLOW = (fsConstants as { O_NOFOLLOW?: number }).O_NOFOLLOW ?? 0

/**
 * The stored project folder as a disk path. The store keeps a Windows drive path as '/C:/a/b' (storeProjectDir in
 * mission-store.ts); on win32 that becomes 'C:\a\b' again. A POSIX path passes through as it is.
 */
export function nativeProjectDir(dir: string, platform: NodeJS.Platform = process.platform): string {
  if (platform !== "win32" || !/^\/[A-Za-z]:(\/|$)/.test(dir)) return dir
  return `${dir.slice(1, 3)}\\${dir.slice(4).replaceAll("/", "\\")}`
}

type SmallFile = { text: string } | { reason: "absent" | "not-file" | "too-large" | "unreadable" }

/** lstat of every segment of `rel` under `projectDir`: no link, folders on the way, a regular file at the end. */
export function lstatSegments(projectDir: string, rel: string): { st: Stats } | { reason: "absent" | "not-file" | "unreadable" } {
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

/**
 * Reads `<projectDir>/<rel>` when it is a regular file reached without a link at any segment and at most `max` bytes:
 * every segment lstat-checked, opened with `O_NOFOLLOW`, inode and device matched after the open, read capped at `max`.
 */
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

// ---- 1.3.9 row 133: the backfill proof file (CONSENT B3; reconciliation C-14; security R6) ----

/**
 * The content of `backfill.proof.json` (C-14 key set). No `sha256` and no quote: a hash of "ya" or "tidak" is
 * reversible (R6), so the proof names only the message the person typed the answer in.
 */
export type BackfillTypedProof =
  | { version: 1; answer: "yes"; answeredAt: string; mission: string; kind: "chat"; messageID: string }
  | { version: 1; answer: "yes"; answeredAt: string; mission: string; kind: "attested" }
  | { version: 1; answer: "no"; answeredAt: string; kind: "chat"; messageID: string }
  | { version: 1; answer: "no"; answeredAt: string; kind: "attested" }

/** Why a proof counts as "no proof" (for logs only; never the file text). */
type BackfillProofFault = "not-file" | "too-large" | "unreadable" | "json" | "shape" | "unbound"

type BackfillProofRead = { state: "absent" } | { state: "none"; fault: BackfillProofFault } | { state: "valid"; proof: BackfillTypedProof }

/** The record fields a proof binds to (CONSENT B3.1). */
type BackfillProofBinding = { answer: "yes" | "no"; answeredAt: string; mission?: string }

const PROOF_ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/
// The leaf imports `node:` only (row 130d pin), so the mission id is checked loosely here; the strict
// `MISSION_ID_PATTERN` check is in the writer (backfill-record.ts), and a bound read compares with the record's mission.
const PROOF_MISSION_RE = /^[0-9A-Za-z][0-9A-Za-z_-]{0,99}$/
/** Same rule as the host meta `messageID` (decision-sync.ts `CHAT_MESSAGE_ID_RE`). */
const PROOF_MESSAGE_ID_RE = /^[A-Za-z0-9_]{1,128}$/

/**
 * The proof over parsed JSON, or null. Keys it does not know are ignored and dropped (CONSENT B3.4, forward
 * compatibility); known keys must be right: `mission` with `yes` only, `messageID` with `chat` only.
 */
export function parseBackfillProof(raw: unknown): BackfillTypedProof | null {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) return null
  const o = raw as Record<string, unknown>
  if (o.version !== 1 || (o.answer !== "yes" && o.answer !== "no") || typeof o.answeredAt !== "string" || !PROOF_ISO_RE.test(o.answeredAt)) return null
  if (o.answer === "yes" ? !(typeof o.mission === "string" && PROOF_MISSION_RE.test(o.mission)) : o.mission !== undefined) return null
  if (o.kind === "chat") {
    if (!(typeof o.messageID === "string" && PROOF_MESSAGE_ID_RE.test(o.messageID))) return null
  } else if (o.kind !== "attested" || o.messageID !== undefined) return null
  return {
    version: 1,
    answer: o.answer,
    answeredAt: o.answeredAt,
    ...(o.answer === "yes" ? { mission: o.mission as string } : {}),
    kind: o.kind,
    ...(o.kind === "chat" ? { messageID: o.messageID as string } : {}),
  } as BackfillTypedProof
}

/**
 * Reads `docs/00_register/backfill.proof.json` of `projectDir` with the no-link small-file reader (CONSENT B3.3).
 * With `bindTo` (the current record) a proof whose `answer`, `answeredAt` or `mission` differs is `unbound` (B3.1).
 * A link, a non-file, an oversize, malformed or unbound file is `none` with its fault name, never an error: the
 * caller logs the fault and treats the answer as unproven. Never throws, never follows a link.
 */
export function readBackfillProof(projectDir: string, bindTo?: BackfillProofBinding): BackfillProofRead {
  const f = readSmallProjectFile(projectDir, BACKFILL_PROOF_REL, BACKFILL_PROOF_MAX_BYTES)
  if (!("text" in f)) {
    if (f.reason !== "absent") return { state: "none", fault: f.reason }
    // "absent" also covers a non-folder on the way; only a missing file with no lstat entry is absent.
    let st: Stats | undefined
    try {
      st = lstatSync(path.join(projectDir, BACKFILL_PROOF_REL), { throwIfNoEntry: false })
    } catch {
      return { state: "none", fault: "unreadable" }
    }
    return st === undefined ? { state: "absent" } : { state: "none", fault: "not-file" }
  }
  let raw: unknown
  try {
    raw = JSON.parse(f.text)
  } catch {
    return { state: "none", fault: "json" }
  }
  const proof = parseBackfillProof(raw)
  if (!proof) return { state: "none", fault: "shape" }
  if (bindTo) {
    const mission = proof.answer === "yes" ? proof.mission : undefined
    if (proof.answer !== bindTo.answer || proof.answeredAt !== bindTo.answeredAt || mission !== bindTo.mission) return { state: "none", fault: "unbound" }
  }
  return { state: "valid", proof }
}

/**
 * 1.3.9 row 109g (07 ISSUE 5): the store's one loose reader of `backfill.json` (approve-guard.ts `isBackfillMission`,
 * mission-store.ts `backfillYesBound`). The parsed JSON value, or null when the file is absent, a link, not a file,
 * over `BACKFILL_RECORD_MAX_BYTES`, unreadable or not JSON. No shape check: both store readers only refuse more on what
 * they find, so a shape check would only make them refuse less (the strict reader is backfill-record.ts). Never throws.
 */
export function readBackfillRecordLoose(projectDir: string): unknown {
  const f = readSmallProjectFile(projectDir, BACKFILL_RECORD_REL, BACKFILL_RECORD_MAX_BYTES)
  if (!("text" in f)) return null
  try {
    return JSON.parse(f.text) as unknown
  } catch {
    return null
  }
}
