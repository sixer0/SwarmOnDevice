// Swarm 1.3.8 row 110 (H138-16, 1.3.7 L-2): PV-04 seeds edit rows by the publish row's own :B links, then follows any
// edge (B or C). The release or test row must still be reached by :B only. Spec MC 3.2 / 3.3.
import { describe, expect, test } from "bun:test"
import { planIssues, type PlanInput, type PlanRow } from "../../src/store/mission/plan-validate.ts"
import type { DepEdge } from "../../src/store/mission/derive.ts"
import { GATE_AGENT } from "../../src/store/mission/plan-rules.ts"

const PHASES = [
  { id: "research", order: 1 },
  { id: "build", order: 2 },
  { id: "check", order: 3 },
  { id: "ship", order: 4 },
]
type Seed = Partial<PlanRow> & Pick<PlanRow, "id" | "kind">
function row(r: Seed): PlanRow {
  return {
    phase: "build",
    title: `baris ${r.id}`,
    agent: r.kind === "gate" ? GATE_AGENT : "document-writer",
    output: `05_implementation/${r.id}.md`,
    status: "pending",
    ownership: { text: `area ${r.id}` },
    ...r,
  }
}
function plan(rows: Seed[], deps: Record<string, string[]>): PlanInput {
  const built = rows.map(row)
  const edges: DepEdge[] = Object.entries(deps).flatMap(([r, ds]) =>
    ds.map((d) => {
      const [dep, kind] = d.split(":")
      return { row: r, dep: dep!, kind: kind as "B" | "C" }
    }),
  )
  return {
    type: { phases: PHASES },
    mission: { id: "2026-11-25_pv04-fixture", projectDir: "/x/Research" },
    rows: built,
    deps: edges,
    subject: new Set(built.map((r) => r.id)),
    defaulted: new Set(),
    mode: "add",
  }
}
const pv04 = (input: PlanInput) => planIssues(input).filter((i) => i.rule === "PV-04")

describe("row 110: PV-04 seeds by the publish row's own :B links", () => {
  test("pv04_skill_shape_no_warning: spec -(:C)- production -(:B)- assemble -(:B)- render -(:B)- publish", () => {
    const input = plan(
      [
        { id: "1", kind: "spec" },
        { id: "2", kind: "spec" },
        { id: "3", kind: "draft" },
        { id: "4", kind: "synthesis" },
        { id: "5", kind: "release", phase: "check" },
        { id: "6", kind: "publish", phase: "ship" },
      ],
      { "3": ["1:C", "2:C"], "4": ["3:B"], "5": ["4:B"], "6": ["5:B"] },
    )
    expect(pv04(input)).toEqual([])
  })

  test("pv04_publish_own_contract_still_warns: publish :C on a draft with no build path names the draft", () => {
    const input = plan(
      [
        { id: "1", kind: "draft" },
        { id: "2", kind: "release", phase: "check" },
        { id: "3", kind: "publish", phase: "ship" },
      ],
      { "3": ["1:C", "2:B"] },
    )
    const got = pv04(input)
    expect(got.length).toBe(1)
    expect(got[0]!.level).toBe("warn")
    expect(got[0]!.rows).toEqual(["3", "1"])
    expect(got[0]!.message).toBe(
      "publish row 3 does not follow 1 by :B; a publish must come after the last edit and its render or release row.",
    )
  })

  test("an edit row linked to nothing still warns", () => {
    const input = plan(
      [
        { id: "1", kind: "draft" },
        { id: "2", kind: "fix" },
        { id: "3", kind: "release", phase: "check" },
        { id: "4", kind: "publish", phase: "ship" },
      ],
      { "3": ["1:B"], "4": ["3:B"] },
    )
    expect(pv04(input).map((i) => i.rows)).toEqual([["4", "2"]])
  })

  test("pv04_release_must_be_build: a release row reached only through a :C past the seeds warns", () => {
    const input = plan(
      [
        { id: "1", kind: "release", phase: "check" },
        { id: "2", kind: "draft" },
        { id: "3", kind: "publish", phase: "ship" },
      ],
      { "2": ["1:C"], "3": ["2:B"] },
    )
    const got = pv04(input)
    expect(got.length).toBe(1)
    expect(got[0]!.rows).toEqual(["3"])
    expect(got[0]!.message).toContain("a release or test row")
  })
})
