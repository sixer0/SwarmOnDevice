/**
 * Swarm 1.3.7 group G row G-14c: the Markdown table-row counter behind the `DATA_RAW_IN_MARKDOWN` done-reply line
 * (collection delta 4.2; register G rev 3 constants #49 `RAW_TABLE_ROWS_WARN`, #50 `RAW_TABLE_READ_MAX_BYTES`; owner
 * rule U16).
 *
 * A row of a database project that names a Markdown output and put nothing into the project database is flagged when
 * that file holds many GFM pipe-table body rows: the data probably belongs in the database. The count is a heuristic
 * (a short comparison table is legitimate), so the gate only adds a reply line; it never refuses on it.
 *
 * - Bounded and read-only: at most `RAW_TABLE_READ_MAX_BYTES` (1 MiB) of one regular file are read; a longer file is
 *   counted over its first MiB. The file is reached by an lstat walk of plain relative segments under the project
 *   folder (no `..`, no link at any segment), opened with O_NOFOLLOW and O_NONBLOCK where the platform has them, and
 *   re-checked with fstat (a FIFO, device or folder swapped in after the walk is never read).
 * - One scanner (G-V5 V5-B, senior review G4-6): the tables are found by the importer's `markdownTables`
 *   (import-readers.ts), so the count is the number of body rows an import of each table would load: same line ends
 *   (`\r\n`, `\n`, lone `\r`), same fences, same cell split.
 * - No store import: the module depends on node and the data-store readers only (none of which imports the store), so
 *   the store side may import it without a cycle.
 */
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs"
import { isAbsolute, join } from "node:path"
import { RAW_TABLE_READ_MAX_BYTES } from "./constants.ts"
import { markdownLines, markdownTables } from "./import-readers.ts"

const CONTROL = /[\u0000-\u001f\u007f]/

/** GFM pipe-table body rows in `text`, summed over every table: what an import of each table would load (G4-6). */
/** @internal test seam */
export function markdownTableRows(text: string): number {
  let rows = 0
  for (const t of markdownTables(markdownLines(text))) rows += t.bodyEnd - t.bodyStart
  return rows
}

/**
 * Table body rows of the Markdown file `rel` (project-relative, `/`-separated) under `projectDir`; null when it cannot
 * be read safely (bad path, missing, a link at any segment, not a regular file, open or read error).
 */
export function markdownFileTableRows(projectDir: string, rel: string): number | null {
  if (typeof projectDir !== "string" || !isAbsolute(projectDir)) return null
  if (typeof rel !== "string" || rel === "" || isAbsolute(rel) || rel.includes("\\") || CONTROL.test(rel)) return null
  const parts = rel.split("/")
  if (!parts.every((s) => s !== "" && s !== "." && s !== "..")) return null
  for (const i of parts.keys()) {
    let st
    try {
      st = lstatSync(join(projectDir, ...parts.slice(0, i + 1)), { throwIfNoEntry: false })
    } catch {
      return null
    }
    if (!st || st.isSymbolicLink()) return null
    if (i < parts.length - 1 ? !st.isDirectory() : !st.isFile()) return null
  }
  let fd: number
  try {
    fd = openSync(join(projectDir, ...parts), constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0))
  } catch {
    return null
  }
  try {
    const st = fstatSync(fd)
    if (!st.isFile()) return null
    const buf = Buffer.alloc(Math.min(st.size, RAW_TABLE_READ_MAX_BYTES))
    let got = 0
    while (got < buf.length) {
      const n = readSync(fd, buf, got, buf.length - got, got)
      if (n <= 0) break
      got += n
    }
    return markdownTableRows(buf.subarray(0, got).toString("utf8"))
  } catch {
    return null
  } finally {
    try {
      closeSync(fd)
    } catch {
      // already closed
    }
  }
}
