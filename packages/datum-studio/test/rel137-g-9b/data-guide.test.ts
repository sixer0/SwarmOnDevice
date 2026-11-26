/**
 * Swarm 1.3.7 group G row G-9b: the `studio://guide/data` text (register G rev 2: at most 8 000 B; every DATA_ refusal
 * has a fix line). Pure text test, no host, runs inside the sandbox.
 * Run: bun test test/rel137-g-9b/data-guide.test.ts
 */
import { describe, expect, test } from "bun:test"
import { DATA_CODE_LIST, DATA_FINDING_CODES, DATA_REFUSAL_CODES } from "../../src/data-store/codes.ts"
import { DATA_TOOL_NAMES } from "../../src/data-store/constants.ts"
import { STORE_ERROR_CODES } from "../../src/store/errors.ts"
import { DATA_FIX_LINES, DATA_GUIDE_MAX_BYTES, DATA_GUIDE_URI, DATA_ROW_DONE_CODES, dataGuideText } from "../../src/mcp-host/data/data-guide.ts"
import { DATA_TOOL_LISTING } from "../../src/mcp-host/data/tool-schemas.ts"

const text = dataGuideText()
const bytes = Buffer.byteLength(text, "utf8")
const fixLine = (code: string) => text.split("\n").filter((l) => l.startsWith(`- ${code}: `))

describe("G-9b data guide text", () => {
  test(`at most ${DATA_GUIDE_MAX_BYTES} B (register cap)`, () => {
    console.log(`[g-9b] studio://guide/data ${bytes} B, ${text.split("\n").length} lines`)
    // 1.3.8 row 84: cap = old 8 000 + measured 459 B + 256 B (owner rule, U27 question 2): backfill lines in the guide.
    // 1.3.9 row 98 (C-03, pin_debt row 61): cap = 8 715 + measured 652 B + 256 B = 9 623 (guide 9 037 B).
    expect(DATA_GUIDE_MAX_BYTES).toBe(9_623)
    expect(bytes).toBeLessThanOrEqual(DATA_GUIDE_MAX_BYTES)
  })

  // 1.3.9 row 98 (D1): 42 -> 43, + DATA_BACKFILL_PERSON_ONLY (row 58).
  test("every DATA_ refusal code (43) has exactly one non-empty fix line", () => {
    expect(DATA_REFUSAL_CODES.length).toBe(43)
    for (const code of DATA_REFUSAL_CODES) {
      const lines = fixLine(code)
      expect({ code, n: lines.length }).toEqual({ code, n: 1 })
      expect(DATA_FIX_LINES[code].length).toBeGreaterThan(10)
    }
  })

  test("the three row-done refusals are store codes and have one fix line each", () => {
    for (const code of DATA_ROW_DONE_CODES) {
      expect((STORE_ERROR_CODES as readonly string[]).includes(code)).toBe(true)
      expect(fixLine(code).length).toBe(1)
    }
  })

  test("every check finding (7) has one line; the fix table holds no stray code", () => {
    expect(DATA_FINDING_CODES.length).toBe(7)
    for (const code of DATA_FINDING_CODES) expect(fixLine(code).length).toBe(1)
    expect(Object.keys(DATA_FIX_LINES).sort()).toEqual([...DATA_REFUSAL_CODES, ...DATA_ROW_DONE_CODES].sort())
  })

  test("every upper-case code the guide names exists (G contract, store codes, or the DATA_RAW_IN_MARKDOWN line)", () => {
    const known = new Set<string>([...DATA_CODE_LIST, ...(STORE_ERROR_CODES as readonly string[]), "DATA_RAW_IN_MARKDOWN"])
    const named = new Set(text.match(/\b(?:DATA|GLOSSARY|ANALYSIS)_[A-Z_]+\b/g) ?? [])
    for (const code of named) expect({ code, known: known.has(code) }).toEqual({ code, known: true })
  })

  test("names the seven tools in call order, the evidence tokens and the U16/U17 rules", () => {
    let at = -1
    for (const tool of DATA_TOOL_NAMES) {
      const i = text.indexOf(`. ${tool} {`)
      expect({ tool, found: i > at }).toEqual({ tool, found: true })
      at = i
    }
    for (const token of ["data:import:I-NNNNNN", "data:upsert:U-NNNNNN", "data:Q-NNNN#<16 hex>", "data:v_<purpose>#<16 hex>", "data-log:", "registerEntry"]) expect(text).toContain(token)
    for (const m of ["project-database:collect", ":analyse", ":check"]) expect(text).toContain(m)
    expect(text).toContain("Collected data goes into the database")
    expect(text).toContain("Never calculate from Markdown")
    for (const step of ["createEntity", "createRelation", "promote", "createView", "addIndex"]) expect(text).toContain(`- ${step} `)
  })

  test("the open tool's description points to the guide", () => {
    expect(DATA_GUIDE_URI).toBe("studio://guide/data")
    expect(DATA_TOOL_LISTING.studio_data_open.description).toContain(DATA_GUIDE_URI)
  })
})
