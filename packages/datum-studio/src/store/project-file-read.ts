/**
 * Small project files read without following a link, and the project folder as a disk path.
 *
 * A leaf module: it imports `node:` modules only. The store layer (mission-store.ts, approve-guard.ts) and the data
 * layer (backfill-record.ts, open.ts) share it, so neither needs the other to read the backfill record. Importing
 * backfill-record.ts from approve-guard.ts would close the cycle data-evidence -> data-path -> mission-store ->
 * approve-guard -> backfill-record -> data-evidence, and approve-guard reading `nativeProjectDir` from mission-store.ts
 * was a second cycle; both are gone because this file depends on neither side.
 */
import { closeSync, constants as fsConstants, fstatSync, lstatSync, openSync, readSync, type Stats } from "node:fs"
import path from "node:path"

/** N-25: the once-per-project backfill answer record, project-relative. */
export const BACKFILL_RECORD_REL = "docs/00_register/backfill.json"
/** N-27 (same value as `REGISTER_FILE_READ_MAX_BYTES`). */
export const BACKFILL_RECORD_MAX_BYTES = 1_048_576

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
