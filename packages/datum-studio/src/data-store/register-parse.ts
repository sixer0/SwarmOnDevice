/**
 * Swarm 1.3.9 row 59 (C113 layering): the pure parse side of the project source register
 * `<project_dir>/docs/00_register/sources.md`, moved here from mcp-host/mission/register-delta.ts so the
 * data-store layer (register-write.ts, import-core.ts) reads it without importing mcp-host. register-delta.ts
 * re-exports every name below, so its readers keep their imports. Row 60 added the W1/W2 fields of the parse result, the list-line
 * test and the table constants; the rest is the moved code. No file system access here.
 */
import path from "node:path"

/** The register file, relative to the project folder (spec A 6.1); the one copy (register-delta re-exports it). */
export const REGISTER_REL_PATH = "docs/00_register/sources.md"

/** The register file read cap (RC-14); the backfill writer keeps the file under it (DATA B5). */
export const REGISTER_FILE_READ_MAX_BYTES = 1_048_576

/** Inventory id (RC id pattern: upper case kept, uniqueness case-insensitive). */
const ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/
const SHA_RE = /^[0-9a-f]{64}$/
/** 1.3.9 D1: the one spelling of the 7-column `## Sources` row (hint texts, the open warning W4, the backfill writer). */
export const SOURCES_TABLE_HEADER = "| id | path | sha256 | bytes | digest | mission | date |"
/** 1.3.9: separator line of host-written Sources tables, beside D1 (register-write.ts, the host writer, imports it; import-core.ts does not). */
export const SOURCES_TABLE_SEPARATOR = "|---|---|---|---|---|---|---|"
/** 1.3.9 W2 (O-5): a list line outside `## Sources` counts as source-like. */
const LIST_LINE_RE = /^([-*+]|[0-9]+[.)])\s/
const SEPARATOR_CELL = /^:?-+:?$/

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
  /** 1.3.9 W1: a heading `## Sources` (exact text, case-insensitive) was seen. */
  sourcesSection: boolean
  /** 1.3.9 W2: 1-based numbers of table (not separator) or list lines outside `## Sources` and `## Results`. */
  ignored: number[]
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
  const out: ParsedRegister = { roots: [], sources: [], malformed: [], sourcesSection: false, ignored: [] }
  if (typeof text !== "string") return out
  const ids = new Set<string>()
  const paths = new Set<string>()
  let section: "none" | "sources" | "results" | "other" = "none"
  let rootsSeen = false
  text.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim()
    const no = i + 1
    if (line.startsWith("## ")) {
      const heading = line.slice(3).trim().toLowerCase()
      section = heading === "sources" ? "sources" : heading === "results" ? "results" : "other"
      if (section === "sources") out.sourcesSection = true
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
    if (section !== "sources" || line === "") {
      // 1.3.9 W2 (O-5): only source-like lines outside Sources and Results count; prose, title, headings never do.
      if (section === "none" || section === "other") {
        const table = line.startsWith("|") && !line.replace(/^\|/, "").replace(/\|$/, "").split("|").every((c) => SEPARATOR_CELL.test(c.trim()))
        if (table || LIST_LINE_RE.test(line)) out.ignored.push(no)
      }
      return
    }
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
