// Swarm 1.3.7 row 58: B5 re-plan by retire plus add (masterplan/01_specs_b_mc_integrity.md section 6, T3-13).
// Pure module tests; the setRow wiring and the drift `replaces` line are row 100.
import { describe, expect, test } from "bun:test"
import { StoreError } from "../../src/store/errors.ts"
import { MISSION_REPLAN_EXAMPLE } from "../../src/mcp-host/mission/mission-guide.ts"
import { REWRITE_LOCKED_FIELDS as PLAN_RULES_LOCKED } from "../../src/store/mission/plan-rules.ts"
import {
  REWRITE_LOCKED_FIELDS,
  ROW_REWRITE_REFUSED_TEXT,
  assertNoRewrite,
  lockedFieldsIn,
  replacesDetail,
  replacesRefusal,
  replanGaps,
  rewriteRefusal,
  type RetireAddRow,
} from "../../src/store/mission/retire-add.ts"
import type { MissionStatus, RowPatch } from "../../src/store/mission/types.ts"

const APPROVED = { status: "approved" as MissionStatus }
const DRAFT = { status: "draft" as MissionStatus }

describe("row 58 B5: locked fields", () => {
  test("REWRITE_LOCKED_FIELDS is row 29's constant, not a copy", () => {
    expect(REWRITE_LOCKED_FIELDS).toBe(PLAN_RULES_LOCKED)
    expect([...REWRITE_LOCKED_FIELDS]).toEqual(["agent", "title", "output", "phase", "kind"])
  })

  test("lockedFieldsIn lists present fields in lock order and ignores undefined values", () => {
    expect(lockedFieldsIn({ kind: "fix", agent: "coder", deps: ["1:B"] })).toEqual(["agent", "kind"])
    expect(lockedFieldsIn({ title: undefined, deps: [] })).toEqual([])
    expect(lockedFieldsIn(undefined)).toEqual([])
    expect(lockedFieldsIn(null)).toEqual([])
  })

  test("draft mission: every field is free", () => {
    expect(rewriteRefusal(DRAFT, "3", { agent: "coder", title: "x", output: "y", phase: "p", kind: "fix" })).toBeNull()
  })

  test.each(["approved", "running", "paused", "done", "cancelled"] as MissionStatus[])("%s mission: a locked field is refused", (status) => {
    const e = rewriteRefusal({ status }, "4", { title: "new title" })
    expect(e).toBeInstanceOf(StoreError)
    expect(e!.code).toBe("ROW_REWRITE_REFUSED")
    expect(e!.details).toEqual({ row: "4", fields: ["title"] })
    expect(e!.message).toContain(ROW_REWRITE_REFUSED_TEXT)
  })

  test("a decision in the set does not lift the refusal", () => {
    const e = rewriteRefusal(APPROVED, "6", { agent: "verifier", decision: "U3" })
    expect(e?.code).toBe("ROW_REWRITE_REFUSED")
    expect(e?.details).toEqual({ row: "6", fields: ["agent"] })
  })

  test("deps and the other unlocked fields stay settable after approval", () => {
    expect(rewriteRefusal(APPROVED, "5", { deps: ["4a:B"] })).toBeNull()
    expect(
      rewriteRefusal(APPROVED, "5", {
        deps: ["1:C"],
        verification: "bun test",
        size: "M",
        model: { tier: "thinker" },
        ownership: { text: "docs/x" },
        resources: ["port:4000"],
        checks: "lint",
        review: "none",
        note: "n",
        decision: "U3",
      }),
    ).toBeNull()
  })

  test("assertNoRewrite throws the same refusal", () => {
    expect(() => assertNoRewrite(APPROVED, "3", { phase: "implementation" })).toThrow(StoreError)
    expect(() => assertNoRewrite(APPROVED, "3", { deps: [] })).not.toThrow()
    expect(() => assertNoRewrite(DRAFT, "3", { phase: "implementation" })).not.toThrow()
  })
})

describe("row 58 B5: regression from the rev-b audit (02_audit_enterprise_mission.md O2, T3)", () => {
  // O2: after approval the title was rewritten while agent and output stayed, so the title named one role (coder,
  // document-writer) and agent/output another. Rebuilt as the set each rewrite would send today.
  const O2_REWRITES: Array<{ row: string; set: Record<string, unknown>; fields: string[] }> = [
    { row: "7", set: { title: "coder: bab 13 screens" }, fields: ["title"] }, // agent document-writer, output bab 13
    { row: "10", set: { title: "coder: layar dashboard" }, fields: ["title"] }, // output a render
    { row: "11", set: { title: "coder: layar laporan" }, fields: ["title"] }, // agent verifier
    { row: "13", set: { title: "document-writer: bab 13" }, fields: ["title"] }, // agent verifier, output report-revb.md
  ]

  test.each(O2_REWRITES)("rev-b row $row title rewrite is refused", ({ row, set, fields }) => {
    const e = rewriteRefusal({ status: "running" }, row, set)
    expect(e?.code).toBe("ROW_REWRITE_REFUSED")
    expect(e?.details).toEqual({ row, fields })
  })

  test("the agent-or-output half of O2 is refused too (rows 7, 11, 13 shapes)", () => {
    expect(rewriteRefusal({ status: "running" }, "7", { agent: "document-writer", output: "row-7-bab13" })?.details).toEqual({ row: "7", fields: ["agent", "output"] })
    expect(rewriteRefusal({ status: "running" }, "11", { agent: "verifier" })?.details).toEqual({ row: "11", fields: ["agent"] })
    expect(rewriteRefusal({ status: "running" }, "13", { agent: "verifier", output: "report-revb.md" })?.details).toEqual({ row: "13", fields: ["agent", "output"] })
  })

  test("T3-13: rev-b rows 3, 4, 6 set {agent, kind, size, deps, phase} after approval -> ROW_REWRITE_REFUSED", () => {
    for (const row of ["3", "4", "6"]) {
      const e = rewriteRefusal({ status: "running" }, row, { agent: "coder", kind: "implementation", size: "M", deps: ["2:B"], phase: "implementation" })
      expect(e?.code).toBe("ROW_REWRITE_REFUSED")
      expect(e?.details).toEqual({ row, fields: ["agent", "phase", "kind"] })
    }
  })

  test("T3-13: the retire plus add call for row 6 is accepted and leaves no gap", () => {
    const rows: RetireAddRow[] = [
      { id: "5", status: "done", deps: [] },
      { id: "6", status: "pending", deps: ["5:B"] },
      { id: "7", status: "pending", deps: ["6:B"] },
      { id: "9", status: "pending", deps: ["7:B", "6:C"] },
    ]
    const call: RowPatch[] = [
      {
        id: "6a",
        add: { id: "6a", phase: "implementation", kind: "implementation", title: "coder: build the screens", agent: "coder", model: { tier: "worker" }, deps: ["5:B"], status: "pending", output: "05_implementation/06a.md", verification: "bun test" },
        replaces: "6",
      },
      { id: "7", set: { deps: ["6a:B"] } },
      { id: "6", status: "dropped", note: "replaced by 6a" },
    ]
    for (const p of call) {
      if (p.set) expect(rewriteRefusal({ status: "running" }, p.id, p.set)).toBeNull()
      expect(replacesRefusal(rows, p)).toBeNull()
    }
    expect(replacesDetail(call[0]!)).toEqual({ replaces: "6" })
    // Row 9's :C dependency on 6 is not a :B dependent; it does not block the drop.
    expect(replanGaps(rows, call)).toEqual([{ row: "6a", replaces: "6", unrepointed: [], oldDropped: true }])
  })
})

describe("row 58 B5: replaces and re-plan gaps", () => {
  const rows: RetireAddRow[] = [
    { id: "4", status: "pending", deps: ["1:C"] },
    { id: "5", status: "pending", deps: ["4:B"] },
    { id: "8", status: "done", deps: ["4:B"] },
    { id: "9", status: "dropped", deps: ["4:B"] },
  ]

  test("replaces without add, empty, self or unknown is refused", () => {
    expect(replacesRefusal(rows, { id: "4b", replaces: "4" })?.code).toBe("SCHEMA_INVALID")
    expect(replacesRefusal(rows, { id: "4b", add: {} as never, replaces: "" })?.code).toBe("SCHEMA_INVALID")
    expect(replacesRefusal(rows, { id: "4", add: {} as never, replaces: "4" })?.code).toBe("SCHEMA_INVALID")
    const unknown = replacesRefusal(rows, { id: "4b", add: {} as never, replaces: "40" })
    expect(unknown?.code).toBe("ROW_UNKNOWN")
    expect(unknown?.details).toEqual({ row: "40" })
    expect(replacesRefusal(rows, { id: "4b" })).toBeNull()
    expect(replacesDetail({})).toEqual({})
  })

  test("the guide's MISSION_REPLAN_EXAMPLE call passes every check", () => {
    const call = MISSION_REPLAN_EXAMPLE.rows as unknown as RowPatch[]
    for (const p of call) {
      if (p.set) expect(rewriteRefusal(APPROVED, p.id, p.set)).toBeNull()
      expect(replacesRefusal(rows, p)).toBeNull()
    }
    expect(replanGaps(rows, call)).toEqual([{ row: "4a", replaces: "4", unrepointed: [], oldDropped: true }])
  })

  test("a call that skips steps 2 and 3 names the live :B dependent and the undropped old row", () => {
    const call = [MISSION_REPLAN_EXAMPLE.rows[0]] as unknown as RowPatch[]
    expect(replanGaps(rows, call)).toEqual([{ row: "4a", replaces: "4", unrepointed: ["5"], oldDropped: false }])
  })

  test("patches without replaces give no gap entries", () => {
    expect(replanGaps(rows, [{ id: "5", set: { deps: ["1:B"] } }])).toEqual([])
  })
})
