/**
 * Swarm 1.3.7 group G row G-14c: the Markdown table-row counter behind the `DATA_RAW_IN_MARKDOWN` done-reply line
 * (collection delta 4.2; register G rev 2 constants #49 `RAW_TABLE_ROWS_WARN`, #50 `RAW_TABLE_READ_MAX_BYTES`; owner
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
 * - No store import: the module depends on node only, so the store side may import it without a cycle.
 */
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync } from "node:fs"
import { isAbsolute, join } from "node:path"

/** Register G rev 2 constant #50: the most bytes of one Markdown output the counter reads. */
export const RAW_TABLE_READ_MAX_BYTES = 1_048_576

const CONTROL = /[\u0000-\u001f\u007f]/
const FENCE = /^ {0,3}(`{3,}|~{3,})/
/** A GFM delimiter cell: optional colons around at least one hyphen. */
const DELIMITER_CELL = /^:?-+:?$/

/** The cells of one pipe-table line (outer pipes dropped, `\|` kept inside a cell). */
function cells(line: string): string[] {
  let s = line.trim()
  if (s.startsWith("|")) s = s.slice(1)
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1)
  return s.split(/(?<!\\)\|/).map((c) => c.trim())
}

function isDelimiterRow(line: string): boolean {
  // A bare `---` line is a thematic break or a setext underline, never a table delimiter here.
  if (!line.includes("|")) return false
  const c = cells(line)
  return c.length > 0 && c.every((x) => DELIMITER_CELL.test(x))
}

/**
 * GFM pipe-table body rows in `text`: a header line with a pipe, a delimiter row with the same number of cells, then
 * every following non-blank line that holds a pipe. Lines inside fenced code blocks are not tables.
 */
/** @internal test seam */
export function markdownTableRows(text: string): number {
  const lines = text.split(/\r?\n/)
  let rows = 0
  let fence: string | null = null
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const f = FENCE.exec(line)
    if (fence !== null) {
      if (f && f[1]![0] === fence[0] && f[1]!.length >= fence.length) fence = null
      continue
    }
    if (f) {
      fence = f[1]!
      continue
    }
    const next = lines[i + 1]
    if (next === undefined || !line.includes("|") || !isDelimiterRow(next) || cells(line).length !== cells(next).length) continue
    let j = i + 2
    while (j < lines.length && lines[j]!.trim() !== "" && lines[j]!.includes("|") && !FENCE.test(lines[j]!)) j++
    rows += j - (i + 2)
    i = j - 1
  }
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
