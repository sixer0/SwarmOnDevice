// Swarm 1.3.9 row 127 (spec DATA B5, acceptance A5.1-A5.7): the pure core planRegisterAppend of register-write.ts.
// No file, no store, no port: text in, text out.
import { describe, expect, test } from "bun:test"
import { planRegisterAppend } from "../../src/data-store/register-write.ts"
import { parseRegister } from "../../src/mcp-host/mission/register-delta.ts"

const sha = (n: number) => n.toString(16).padStart(64, "0")
const cand = (p: string, n: number, extra: { sha256?: string | undefined } = {}) => ({ path: p, bytes: 100 + n, sha256: sha(n), ...extra })
const base = { mission: "2026-11-26_backfill", date: "2026-11-26" }
const removeLines = (text: string, lines: string[]) => lines.reduce((t, l) => t.replace(l, ""), text)
const addedRows = (text: string) => text.split(/(?<=\n)/).filter((l) => /^\| SRC-\d{3,} \| /.test(l) && l.includes("2026-11-26_backfill"))

const OWNER = [
  "# Source register",
  "",
  "roots: data",
  "",
  "Hand-kept list of raw sources.",
  "",
  "## Sources",
  "",
  "| id | path | sha256 | bytes | digest | mission | date |",
  "|---|---|---|---|---|---|---|",
  `| SRC-001 | data/a.csv | ${sha(1)} | 10 | - | m | 2026-01-01 |`,
  `| SRC-002 | data/b.csv | ${sha(2)} | 10 | - | m | 2026-01-01 |`,
  `| SRC-003 | data/c.csv | ${sha(3)} | 10 | - | m | 2026-01-01 |`,
  "",
  "## Results",
  "",
  "| id | result |",
  "|---|---|",
  "| RES-1 | ok |",
  "",
].join("\n")

describe("row 127 planRegisterAppend", () => {
  test("A5.1 absent file gives the skeleton with N rows that parse clean", () => {
    const plan = planRegisterAppend({ ...base, text: null, candidates: [cand("data/x.csv", 10), cand("data/y.csv", 11)] })
    expect(plan.changed).toBe(true)
    expect(plan.registered).toBe(2)
    expect(plan.idRange).toEqual({ first: "SRC-001", last: "SRC-002" })
    const text = plan.text!
    expect(text.startsWith("# Source register\n\n## Sources\n\n| id | path | sha256 | bytes | digest | mission | date |\n|---|---|---|---|---|---|---|\n")).toBe(true)
    expect(text.endsWith("\n")).toBe(true)
    const parsed = parseRegister(text)
    expect(parsed.sources.map((s) => s.path)).toEqual(["data/x.csv", "data/y.csv"])
    expect(parsed.malformed).toEqual([])
    // sourcesSection (row 60, B1) is not on ParsedRegister yet; when it is, it must be true here.
    expect((parsed as { sourcesSection?: boolean }).sourcesSection ?? true).toBe(true)
    expect(text.split("\n").filter((l) => l.trim() === "## Sources")).toHaveLength(1)
  })

  test("A5.2 owner section: rows go after the third owner row and removing them restores the old text", () => {
    const plan = planRegisterAppend({ ...base, text: OWNER, candidates: [cand("data/d.csv", 4), cand("data/e.csv", 5)] })
    expect(plan.registered).toBe(2)
    const lines = plan.text!.split("\n")
    const third = lines.findIndex((l) => l.startsWith("| SRC-003 "))
    expect(lines[third + 1]!.startsWith("| SRC-004 | data/d.csv | ")).toBe(true)
    expect(lines[third + 2]!.startsWith("| SRC-005 | data/e.csv | ")).toBe(true)
    const rows = addedRows(plan.text!)
    expect(rows).toHaveLength(2)
    expect(removeLines(plan.text!, rows)).toBe(OWNER)
    const parsed = parseRegister(plan.text!)
    expect(parsed.sources).toHaveLength(5)
    expect(parsed.malformed).toEqual([])
  })

  test("A5.2 CRLF file keeps CRLF and its bytes", () => {
    const crlf = OWNER.replace(/\n/g, "\r\n")
    const plan = planRegisterAppend({ ...base, text: crlf, candidates: [cand("data/d.csv", 4)] })
    const rows = plan.text!.split(/(?<=\r\n)/).filter((l) => l.includes("data/d.csv"))
    expect(rows).toHaveLength(1)
    expect(rows[0]!.endsWith("|\r\n")).toBe(true)
    expect(removeLines(plan.text!, rows)).toBe(crlf)
  })

  test("A5.2 Sources heading with no table: header, separator and rows go after the heading", () => {
    const old = "# R\n\n## Sources\nSome words.\n"
    const plan = planRegisterAppend({ ...base, text: old, candidates: [cand("data/x.csv", 1)] })
    expect(plan.text!.startsWith("# R\n\n## Sources\n\n| id | path |")).toBe(true)
    expect(plan.text!.endsWith("|\nSome words.\n")).toBe(true)
    expect(parseRegister(plan.text!).sources).toHaveLength(1)
  })

  test("A5.3 no Sources section: section appended and the old text is a byte prefix", () => {
    const old = "# Source register\n\n- data/a.csv the sales file\n| id | path | notes |\n| 1 | data/a.csv | x |"
    const plan = planRegisterAppend({ ...base, text: old, candidates: [cand("data/a.csv", 1), cand("data/b.csv", 2)] })
    expect(plan.registered).toBe(2)
    expect(plan.text!.startsWith(old)).toBe(true)
    expect(plan.text!.slice(old.length).startsWith("\n\n## Sources\n\n| id | path | sha256 |")).toBe(true)
    const parsed = parseRegister(plan.text!)
    expect(parsed.sources.map((s) => s.id)).toEqual(["SRC-001", "SRC-002"])
    expect(parsed.malformed).toEqual([])
  })

  test("A5.4 idempotent: a second run adds 0 rows, same bytes, alreadyListed = N", () => {
    const candidates = [cand("data/d.csv", 4), cand("data/e.csv", 5), cand("data/f.csv", 6)]
    const first = planRegisterAppend({ ...base, text: OWNER, candidates })
    const second = planRegisterAppend({ ...base, text: first.text, candidates })
    expect(second.changed).toBe(false)
    expect(second.registered).toBe(0)
    expect(second.text).toBe(first.text)
    expect(second.skipped.alreadyListed).toBe(3)
    expect(second.idRange).toBeUndefined()
    const fromNull = planRegisterAppend({ ...base, text: null, candidates })
    expect(planRegisterAppend({ ...base, text: fromNull.text, candidates }).text).toBe(fromNull.text)
  })

  test("A5.5 ids: SRC-007 in a malformed line and obsolete SRC-012 in meta_source give SRC-013 first", () => {
    const old = OWNER.replace("|---|---|---|---|---|---|---|\n", "|---|---|---|---|---|---|---|\n| SRC-007 | broken row |\n")
    expect(parseRegister(old).malformed.length).toBe(1)
    const plan = planRegisterAppend({ ...base, text: old, takenIds: ["SRC-002", "src-012", "OTHER-99"], candidates: [cand("data/n.csv", 9), cand("data/o.csv", 8)] })
    expect(plan.idRange).toEqual({ first: "SRC-013", last: "SRC-014" })
    const big = planRegisterAppend({ ...base, text: null, takenIds: ["SRC-999"], candidates: [cand("data/n.csv", 9)] })
    expect(big.idRange).toEqual({ first: "SRC-1000", last: "SRC-1000" })
  })

  test("A5.6 tooLarge, a path with | and a path with a trailing space are skipped and counted", () => {
    const plan = planRegisterAppend({
      ...base,
      text: OWNER,
      secretName: 2,
      candidates: [
        cand("data/big.csv", 20, { sha256: undefined }),
        cand("data/a|b.csv", 21),
        cand("data/trail.csv ", 22),
        cand(" data/lead.csv", 23),
        cand("../up.csv", 24),
        cand("data/a.csv", 1),
        cand("data/ok.csv", 25),
      ],
    })
    expect(plan.registered).toBe(1)
    expect(plan.skipped).toEqual({ tooLarge: 1, alreadyListed: 1, unsafePath: 4, registerFull: 0, secretName: 2 })
    for (const bad of ["big.csv", "a|b.csv", "trail.csv", "lead.csv", "up.csv"]) expect(plan.text!.includes(bad)).toBe(false)
    expect(parseRegister(plan.text!).malformed).toEqual([])
  })

  test("A5.7 1 MiB guard: rows stop before the cap and the rest are registerFull", () => {
    const filler = "x".repeat(1_048_576 - Buffer.byteLength(OWNER) - 300) + "\n"
    const old = OWNER + filler
    const candidates = Array.from({ length: 6 }, (_, i) => cand(`data/r${i}.csv`, 30 + i))
    const plan = planRegisterAppend({ ...base, text: old, candidates })
    expect(plan.registered).toBeGreaterThan(0)
    expect(plan.registered).toBeLessThan(6)
    expect(plan.skipped.registerFull).toBe(6 - plan.registered)
    expect(Buffer.byteLength(plan.text!)).toBeLessThanOrEqual(1_048_576)
    const tiny = planRegisterAppend({ ...base, text: null, maxBytes: 50, candidates })
    expect(tiny).toEqual({ text: null, changed: false, registered: 0, skipped: { tooLarge: 0, alreadyListed: 0, unsafePath: 0, registerFull: 6, secretName: 0 } })
  })

  test("never throws on odd input; a | in mission or date becomes -", () => {
    expect(() => planRegisterAppend({ text: 42 as unknown as string, candidates: [null as never, {} as never], mission: "a|b", date: "x" })).not.toThrow()
    const plan = planRegisterAppend({ text: null, candidates: [cand("data/x.csv", 1)], mission: "a|b", date: "2026-11-26\n" })
    expect(plan.text!).toContain("| - | - | - |\n")
    expect(parseRegister(plan.text!).malformed).toEqual([])
  })
})
