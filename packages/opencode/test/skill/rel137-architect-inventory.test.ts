// Swarm 1.3.7 row 49 (spec A section 3.4, A2; BC-24): the task-architect card of architect-roles gains step 4
// "Inventory" before the row table. Pins: the inventory table header of spec A 2.1 verbatim and byte-equal to the one in
// enterprise-mission, the formula pointer sentence, the no-cap sentence, step order 1-7, the 1.3.6 pinned sentences
// unchanged, and at most 8 100 B (the target after rows 49 and 82). Row 82 adds the SR-1..SR-8 case to this file.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"

const SKILL = path.join(import.meta.dir, "..", "..", "src", "skill")
const text = readFileSync(path.join(SKILL, "architect-roles.md"), "utf8")
const enterprise = readFileSync(path.join(SKILL, "enterprise-mission.md"), "utf8")

const INVENTORY_HEADER = "| inventory | symbol | count | source |"
const FORMULA_POINTER =
  "Derive the row count from the inventory; for a G3 document, design or research mission use the formula of the skill enterprise-mission section 2."
const NO_CAP = "There is no row cap at G3; a brief that caps the row count is wrong: raise it as an issue."

/** The task-architect section, up to the next level-2 heading. */
function taskArchitect() {
  const start = text.indexOf("\n## Role: task-architect\n")
  const next = text.indexOf("\n## ", start + 1)
  return text.slice(start, next < 0 ? undefined : next)
}

describe("rel137 row 49: inventory step in architect-roles (A2)", () => {
  test("inventory header verbatim with its separator, byte-equal to enterprise-mission's", () => {
    const body = taskArchitect()
    expect(body).toContain(`\n${INVENTORY_HEADER}\n|---|---|---|---|\n`)
    expect(text.split(INVENTORY_HEADER)).toHaveLength(2)
    const line = (source: string) => source.split("\n").find((l) => l.startsWith("| inventory |"))
    expect(line(text)).toBe(INVENTORY_HEADER)
    expect(line(enterprise)).toBe(line(text))
  })

  test("formula pointer and no-cap sentence in the task-architect card", () => {
    const body = taskArchitect()
    expect(body).toContain(FORMULA_POINTER)
    expect(body).toContain(NO_CAP)
    expect(body.toLowerCase()).toContain("no row cap at g3")
  })

  test("step 4 is Inventory, before the row table; the old steps 4-6 are now 5-7", () => {
    const body = taskArchitect()
    const steps = [...body.matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]))
    expect(steps).toEqual([1, 2, 3, 4, 5, 6, 7])
    expect(body).toMatch(/^4\. Inventory: /m)
    expect(body).toMatch(/^5\. Rows, one per step, with the Mission Control fields:$/m)
    expect(body).toMatch(/^6\. When two or more analyst roles run in parallel/m)
    expect(body).toMatch(/^7\. On refinement: /m)
    expect(body.indexOf(INVENTORY_HEADER)).toBeLessThan(body.indexOf("| id | title (role: step) |"))
  })

  test("1.3.6 pinned sentences unchanged", () => {
    const body = taskArchitect()
    for (const pinned of [
      "before the person's one approval, which covers the proposal and your breakdown together",
      "add one synthesis row that depends on all of them",
      "classify the change MAJOR or MINOR with its reason; MAJOR goes back to the person",
      "Self-check, by counting: rows; rows per agent; rows without output or verification (0); L rows (0); invented paths (0).",
    ])
      expect(body).toContain(pinned)
  })

  test("bytes within the 1.3.7 target of 8 100 B", () => {
    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(8100)
  })
})
