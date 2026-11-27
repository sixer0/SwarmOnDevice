// 1.3.7 row 140 (BC-9, SA 3.4 / 7 / 11, OQ-19): the request-translator card of planner-roles names the
// heading `Scope contract` in its Output list, right after `Scope`, and one Steps line points a G3 document,
// design or research request at skill enterprise-mission section 1. The 1.3.6 pins stay in
// planner-roles-text.test.ts; this file re-checks the ones the edit sits next to.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"

const TEXT = readFileSync(path.join(import.meta.dir, "..", "..", "src", "skill", "planner-roles.md"), "utf8")
const POINTER =
  "For G3 document, design or research: write the scope contract and inventory of skill enterprise-mission section 1 under the heading Scope contract."

const card = () => {
  const start = TEXT.indexOf("\n## Role: request-translator\n")
  expect(start).toBeGreaterThan(0)
  return TEXT.slice(start, TEXT.indexOf("\n## ", start + 1))
}
const line = (body: string, prefix: string) => body.split("\n").find((l) => l.startsWith(prefix)) ?? ""

describe("1.3.7 row 140 planner-roles scope contract", () => {
  test("Output list carries the heading Scope contract right after Scope", () => {
    const output = line(card(), "Output:")
    expect(output).toContain("; Scope; Scope contract; Constraints;")
    expect(output.match(/Scope contract/g)).toHaveLength(1)
  })

  test("one Steps line carries the enterprise-mission pointer, after the last 1.3.6 step and before Output", () => {
    const body = card()
    expect(body.split(POINTER)).toHaveLength(2)
    const steps = body.split("\n").filter((l) => /^\d+\. /.test(l))
    expect(steps.map((l) => Number(l.split(".")[0]))).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(steps[7]).toBe(`8. ${POINTER}`)
    expect(body.indexOf(POINTER)).toBeLessThan(body.indexOf("\nOutput:"))
    // only in the request-translator card
    expect(TEXT.split(POINTER)).toHaveLength(2)
  })

  test("1.3.6 pins next to the edit are unchanged", () => {
    const body = card()
    expect(body).toContain("you never ask the person yourself: you return questions for the controller")
    expect(body).toContain("Grade G<n> <Name>; workflow <type-id>; criteria: <short list>")
    expect(body).toContain(
      "the person approves once, after the breakdown, and that approval covers this proposal shown with it",
    )
    expect(line(body, "Output:")).toStartWith(
      "Output: docs/<task>/01_identification/proposal.md with these headings: Request; Intent and done; Scope;",
    )
  })

  test("addition within budget: total at most 6 000 B and 120 lines", () => {
    expect(Buffer.byteLength(TEXT, "utf8")).toBeLessThanOrEqual(6000)
    expect(TEXT.split("\n").length).toBeLessThanOrEqual(120)
  })
})
