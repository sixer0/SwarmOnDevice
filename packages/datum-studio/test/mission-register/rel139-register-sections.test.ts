// Swarm 1.3.9 row 60 (spec DATA B1, names register W1, W2, D1, O-5): the register parser records whether a
// `## Sources` heading was seen (`sourcesSection`) and which source-like lines it skipped outside it (`ignored`,
// 1-based). `## Results` rows, prose, the title, the `roots:` line, blank lines, headings and separator rows are never
// counted, so a valid register never warns. `registerDelta` carries both fields beside `malformed`.
import { describe, expect, test } from "bun:test"
import { parseRegister, registerDelta, SOURCES_TABLE_HEADER } from "../../src/mcp-host/mission/register-delta.ts"

const H = "c".repeat(64)
const ROW = (id: string, p: string) => `| ${id} | ${p} | ${H} | 10 | - | 2026-11-26_m | 2026-11-26 |`
const SEP = "|---|---|---|---|---|---|---|"

// line numbers:  1 title, 2 roots, 3 blank, 4 intro, 5 blank, 6 heading, 7 blank, 8 header, 9 sep, 10-11 rows,
// 12 blank, 13 Results, 14 blank, 15 header, 16 sep, 17 row
function validRegister(heading = "## Sources"): string {
  return [
    "# Source register",
    "roots: sources",
    "",
    "Daftar sumber proyek; satu baris per berkas.",
    "",
    heading,
    "",
    SOURCES_TABLE_HEADER,
    SEP,
    ROW("SRC-001", "sources/a.csv"),
    ROW("SRC-002", "sources/b.csv"),
    "",
    "## Results",
    "",
    "| id | path | note |",
    "|---|---|---|",
    "| RES-001 | out/r.csv | hasil |",
    "",
  ].join("\n")
}

describe("1.3.9 row 60 DATA B1: sourcesSection and ignored", () => {
  test("D1 header is the 7-column row format", () => {
    expect(SOURCES_TABLE_HEADER).toBe("| id | path | sha256 | bytes | digest | mission | date |")
  })

  test("A1.1 valid register with intro paragraph and a Results table: section seen, nothing ignored, rows as before", () => {
    const r = parseRegister(validRegister())
    expect(r.sourcesSection).toBe(true)
    expect(r.ignored).toEqual([])
    expect(r.roots).toEqual(["sources"])
    expect(r.sources.map((s) => [s.id, s.path, s.line])).toEqual([
      ["SRC-001", "sources/a.csv", 10],
      ["SRC-002", "sources/b.csv", 11],
    ])
    expect(r.malformed).toEqual([])
  })

  test("A1.2 the same table under `## Sumber`: no section, header and data rows ignored, separator not", () => {
    const r = parseRegister(validRegister("## Sumber"))
    expect(r.sourcesSection).toBe(false)
    expect(r.ignored).toEqual([8, 10, 11])
    expect(r.sources).toEqual([])
    expect(r.malformed).toEqual([])
  })

  test("A1.3 list register with no heading: every list line ignored, prose and title not", () => {
    const text = ["# Sources", "roots: sources", "", "Sumber yang dipakai:", "- SRC-001 docs/a.csv", "* SRC-002 docs/b.csv", "+ SRC-003 docs/c.csv", "1. SRC-004 docs/d.csv", "2) SRC-005 docs/e.csv", ""].join("\n")
    const r = parseRegister(text)
    expect(r.sourcesSection).toBe(false)
    expect(r.ignored).toEqual([5, 6, 7, 8, 9])
    expect(r.sources).toEqual([])
  })

  test("A1.4 `## Sources (7)` is not the heading: rows ignored", () => {
    const r = parseRegister(validRegister("## Sources (7)"))
    expect(r.sourcesSection).toBe(false)
    expect(r.ignored).toEqual([8, 10, 11])
  })

  test("heading match is case-insensitive and trims (same comparison as before); `### Sources` is not a heading", () => {
    expect(parseRegister(validRegister("##   SOURCES  ")).sourcesSection).toBe(true)
    const r = parseRegister(validRegister("### Sources"))
    expect(r.sourcesSection).toBe(false)
    expect(r.ignored).toEqual([8, 10, 11])
  })

  test("valid section plus a 3-column table and list lines under another heading: those lines ignored", () => {
    const text = [validRegister().trimEnd(), "", "## Catatan", "", "| id | path | notes |", "|---|---|---|", "| SRC-9 | x.csv | lama |", "- SRC-010 docs/z.csv", "Paragraf biasa.", ""].join("\n")
    const r = parseRegister(text)
    expect(r.sourcesSection).toBe(true)
    expect(r.ignored).toEqual([21, 23, 24])
    expect(r.sources.length).toBe(2)
  })

  test("empty text and non-string: no section, nothing ignored, never throws", () => {
    expect(parseRegister("")).toEqual({ roots: [], sources: [], malformed: [], sourcesSection: false, ignored: [] })
    expect(parseRegister(undefined as unknown as string)).toEqual({ roots: [], sources: [], malformed: [], sourcesSection: false, ignored: [] })
  })

  test("registerDelta carries sourcesSection and ignored beside malformed", () => {
    const ok = registerDelta(validRegister(), [])
    expect(ok.sourcesSection).toBe(true)
    expect(ok.ignored).toEqual([])
    const bad = registerDelta(validRegister("## Sumber"), [])
    expect(bad.sourcesSection).toBe(false)
    expect(bad.ignored).toEqual([8, 10, 11])
    expect(bad.malformed).toEqual([])
  })
})
