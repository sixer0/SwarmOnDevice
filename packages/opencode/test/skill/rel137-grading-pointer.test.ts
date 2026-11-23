// Swarm 1.3.7 row 50 (spec A2, masterplan/01_specs_a_planning.md section 2.3): the built-in skill swarm-grading points
// G3 document, design and research deliverables to the skill enterprise-mission and states that G3 has no row cap.
// The file is read straight from disk. Pins: the pointer sentence verbatim, placed in section 4 after the grade table;
// the 1.3.6 G2/G3 table substrings unchanged; no numeric row cap; at most 8 200 B (A2 acceptance 1).
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"

const FILE = path.join(import.meta.dir, "..", "..", "src", "skill", "swarm-grading.md")
const text = readFileSync(FILE, "utf8")
const POINTER =
  "G3 document, design or research deliverable: load the skill enterprise-mission. Its scope decision comes before the breakdown, its formula sets the plan size, and there is no row cap at G3; a brief that caps the row count is wrong."

function section(heading: string) {
  return text.split(heading)[1]?.split("\n## ")[0] ?? ""
}

describe("1.3.7 row 50 swarm-grading enterprise-mission pointer", () => {
  test("pointer sentence verbatim, once, in section 4 after the grade table", () => {
    expect(text.split(POINTER).length - 1).toBe(1)
    const rows = section("## 4. Rows and gates per grade")
    expect(rows).toContain(`\n${POINTER}\n`)
    expect(rows.indexOf(POINTER)).toBeGreaterThan(rows.indexOf("| G3 | all of G2;"))
    expect(text).toContain("no row cap at G3")
  })

  test("the 1.3.6 G2 and G3 substrings are unchanged", () => {
    for (const pinned of [
      "| G2 | proposal and breakdown before the mission; research rows; analyst: at least 1 role; a spec row;",
      "| one approval, after the breakdown; it covers the proposal shown with it;",
      "| G3 | all of G2; architect: solution-architect and system-designer; analyst: at least 2 roles;",
      "planner: project-planner above 12 rows or 3 waves",
      "design gate after the HLD",
      "| G3 Enterprise |",
    ])
      expect(text).toContain(pinned)
  })

  test("no numeric row cap anywhere", () => {
    expect(text).not.toMatch(/<=\s?15|15 rows|at most \d+ rows/)
    expect(text).not.toContain("PHASES_COLLAPSED")
  })

  test("size: at most 8 200 B", () => {
    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(8200)
  })
})
