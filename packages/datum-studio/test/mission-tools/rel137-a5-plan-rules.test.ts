// Swarm 1.3.7 row 29: the plan-rules.ts contract equals REC 1.2 / 1.3 (masterplan/01_specs_reconciliation.md), RC-5,
// RC-23, BC-14. Constants only; the PV-xxa/b fixture cases of SB1 2.2 are added here by row 51 with plan-validate.ts.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  APPROVAL_EXCLUDED_MARKS,
  MISSION_HANDOVER_MARK,
  APPROVE_OPTION_RE,
  CHILD_ID_RE,
  CLOSE_KINDS,
  EDIT_KINDS,
  FAST_CLOSE_MS,
  FIGURE_WORDS,
  GATE_AGENT,
  MISSION_LEASE_STALE_MS,
  MISSION_ROW_CHILDREN_MAX,
  PAIR_KEY,
  PLAN_INVALID,
  PLAN_INVALID_RULES_MAX,
  PLAN_RULE_IDS,
  PLAN_RULES,
  PLAN_RULES_VERSION,
  PLAN_WARNING_LINES_MAX,
  REWRITE_LOCKED_FIELDS,
  ROLE_WORD_FREE_KIND,
  ROLE_WORDS,
  STUCK_RUNNING_MS,
  THINKER_AGENTS,
  THINKER_REFUSED_TIERS,
} from "../../src/store/mission/plan-rules.ts"
import { ROW_KINDS } from "../../src/store/mission/types.ts"
// Row 51: plan-validate.ts and output-target.ts.
import {
  planInvalidDetails,
  planIssues,
  planRefusals,
  planWarningLines,
  projectDirInDocs,
  rulesFor,
  titleRole,
  type PlanInput,
  type PlanRow,
} from "../../src/store/mission/plan-validate.ts"
import { foreignMissionPaths, parseRowOutput, type OutputForm } from "../../src/store/mission/output-target.ts"
import type { DepEdge } from "../../src/store/mission/derive.ts"
// Cross-layer imports are allowed in tests only (SB1 2.1 layering note).
import { AGENT_TIERS } from "../../src/mcp-host/mission/row-defaults.ts"
import { DOC_REV_ISSUE_MARK } from "../../src/mcp-host/mission/doc-rev-issue.ts"
import { LABELS_CHECK_MARK } from "../../src/mcp-host/mission/labels-check.ts"

describe("row 29: REC 1.2 constants", () => {
  test("scalar values", () => {
    expect(PLAN_RULES_VERSION).toBe(1)
    expect(GATE_AGENT).toBe("controller")
    expect(MISSION_ROW_CHILDREN_MAX).toBe(40)
    expect(FAST_CLOSE_MS).toBe(10_000)
    expect(STUCK_RUNNING_MS).toBe(30 * 60 * 1000)
    expect(MISSION_LEASE_STALE_MS).toBe(6 * 60 * 60 * 1000)
    expect(PLAN_INVALID).toBe("PLAN_INVALID")
    expect(PLAN_INVALID_RULES_MAX).toBe(20)
    expect(PLAN_WARNING_LINES_MAX).toBe(6)
  })

  test("lists", () => {
    expect([...THINKER_AGENTS]).toEqual(["planner", "analyst", "architect", "verifier"])
    expect([...THINKER_REFUSED_TIERS]).toEqual(["worker", "worker-fast"])
    expect([...APPROVAL_EXCLUDED_MARKS]).toEqual(["doc_rev_issue ", "labels_verified ", "mission_handover "]) // 1.3.8 MC 2.7: third carrier mark
    expect([...REWRITE_LOCKED_FIELDS]).toEqual(["agent", "title", "output", "phase", "kind"])
    expect([...EDIT_KINDS]).toEqual(["draft", "fix", "implementation", "spec", "synthesis"])
    expect([...CLOSE_KINDS]).toEqual(["gate", "synthesis", "release", "publish"])
    for (const k of [...EDIT_KINDS, ...CLOSE_KINDS, ROLE_WORD_FREE_KIND]) expect(ROW_KINDS as readonly string[]).toContain(k)
  })

  test("regex sources and flags", () => {
    expect(CHILD_ID_RE.source).toBe("^[A-Za-z0-9][A-Za-z0-9-]{0,39}$")
    expect(CHILD_ID_RE.flags).toBe("")
    expect(APPROVE_OPTION_RE.source).toBe("^approve")
    expect(FIGURE_WORDS.source).toBe("\\b(figur|figure|gambar|diagram|flowchart|erd)\\b")
    expect(FIGURE_WORDS.flags).toBe("i")
    expect(PAIR_KEY.source).toBe("\\b(bab|chapter|fungsi|function|F)[\\s-]?(\\d+[a-z]?)\\b")
    expect(PAIR_KEY.flags).toBe("i")
  })
})

describe("row 29: RC-5 child id and cap", () => {
  test("upper-case inventory ids pass, as given", () => {
    for (const id of ["SRC-012", "F-A1", "I-03", "f-a1", "1", "a".repeat(40), "0abc"]) expect(CHILD_ID_RE.test(id)).toBe(true)
  })
  test("bad ids fail", () => {
    for (const id of ["", "-x", "a".repeat(41), "a_b", "a b", "a/b", "a.b", "ä"]) expect(CHILD_ID_RE.test(id)).toBe(false)
  })
})

describe("row 29: lexicons", () => {
  test("ROLE_WORDS equals SB1 2.2 and every agent is a known tier agent", () => {
    const want: Record<string, string[]> = {
      verifier: ["verifier", "verifikasi", "verify", "tinjau", "review"],
      architect: ["architect", "arsitek", "arsitektur"],
      analyst: ["analyst", "analisis", "analysis"],
      researcher: ["research", "riset", "researcher"],
      explore: ["explore", "jelajah"],
      "data-collector": ["collect", "kumpulkan", "collector"],
      planner: ["planner", "rencana"],
      coder: ["coder", "kode", "implement", "implementasi"],
      "document-writer": ["writer", "penulis", "naskah"],
    }
    const flat = Object.fromEntries(Object.entries(want).flatMap(([agent, words]) => words.map((w) => [w, agent])))
    expect({ ...ROLE_WORDS }).toEqual(flat)
    for (const w of Object.keys(ROLE_WORDS)) expect(w).toBe(w.toLowerCase())
    for (const agent of Object.values(ROLE_WORDS)) expect(Object.hasOwn(AGENT_TIERS, agent)).toBe(true)
    expect(Object.isFrozen(ROLE_WORDS)).toBe(true)
    expect(ROLE_WORD_FREE_KIND).toBe("review")
  })

  test("FIGURE_WORDS and PAIR_KEY on the SB1 fixture titles", () => {
    expect(FIGURE_WORDS.test("Gambar bab 13")).toBe(true)
    expect(FIGURE_WORDS.test("Bab 13 naskah")).toBe(false)
    expect(FIGURE_WORDS.test("ERD skema")).toBe(true)
    const key = (t: string) => {
      const m = PAIR_KEY.exec(t)
      return m ? `${m[1]}${m[2]}`.toLowerCase() : null
    }
    expect(key("Gambar bab 13")).toBe("bab13")
    expect(key("Bab 13 naskah")).toBe("bab13")
    expect(key("Diagram F-3a")).toBe("f3a")
    expect(key("Chapter 2 figure")).toBe("chapter2")
    expect(key("Diagram umum")).toBeNull()
  })

  test("APPROVE_OPTION_RE covers the stored approve options only", () => {
    for (const o of ["approve", "approve-b", "approve-full", "approve-defaults"]) expect(APPROVE_OPTION_RE.test(o)).toBe(true)
    for (const o of ["revise", "reject", "not-approve", "Approve"]) expect(APPROVE_OPTION_RE.test(o)).toBe(false)
  })
})

describe("row 29: cross-layer pins (SB1 2.1, 3.2)", () => {
  test("THINKER_AGENTS equals the thinker entries of AGENT_TIERS", () => {
    const thinkers = Object.entries(AGENT_TIERS).filter(([, m]) => m.tier === "thinker").map(([a]) => a)
    expect(([...THINKER_AGENTS] as string[]).sort()).toEqual(thinkers.sort())
  })
  test("APPROVAL_EXCLUDED_MARKS equals the two carrier marks plus a space, and the 1.3.8 handover mark", () => {
    // 1.3.8 MC 2.7 (K-17): the handover mark joins the excluded marks
    expect([...APPROVAL_EXCLUDED_MARKS]).toEqual([`${DOC_REV_ISSUE_MARK} `, `${LABELS_CHECK_MARK} `, MISSION_HANDOVER_MARK])
  })
  test("plan-rules.ts does not import mcp-host (store layering)", () => {
    const src = readFileSync(path.join(import.meta.dir, "../../src/store/mission/plan-rules.ts"), "utf8")
    const imports = src.split("\n").filter((l) => /^\s*import\b/.test(l))
    expect(imports.some((l) => l.includes("mcp-host"))).toBe(false)
  })
})

describe("row 29: PV-01..PV-11 (REC 1.3; PV-11 added by G-14d)", () => {
  test("ids, order and keys", () => {
    // 1.3.7 row G-PIN (G-14d pin_debt line, collection delta 6): PV-11 plan warning, 10 -> 11 ids.
    expect([...PLAN_RULE_IDS] as string[]).toEqual(Array.from({ length: 11 }, (_, i) => `PV-${String(i + 1).padStart(2, "0")}`))
    expect(Object.keys(PLAN_RULES)).toEqual([...PLAN_RULE_IDS])
    for (const id of PLAN_RULE_IDS) expect(PLAN_RULES[id].id).toBe(id)
  })
  test("levels and codes: refuse PV-02, PV-07, PV-08, PV-09; all others warn", () => {
    const refuse = PLAN_RULE_IDS.filter((id) => PLAN_RULES[id].level === "refuse")
    expect(refuse).toEqual(["PV-02", "PV-07", "PV-08", "PV-09"])
    for (const id of PLAN_RULE_IDS) expect(PLAN_RULES[id].code).toBe(PLAN_RULES[id].level === "refuse" ? "PLAN_INVALID" : null)
    expect(PLAN_RULES["PV-09"].defaultedLevel).toBe("warn")
    expect(PLAN_RULE_IDS.filter((id) => PLAN_RULES[id].defaultedLevel !== undefined)).toEqual(["PV-09"])
    expect(PLAN_RULE_IDS.filter((id) => PLAN_RULES[id].createOnly)).toEqual(["PV-10"])
    expect(PLAN_RULES["PV-05"].level).toBe("warn")
  })
  test("re-check on set in draft: PV-06, PV-07, PV-08, PV-09", () => {
    expect(PLAN_RULE_IDS.filter((id) => PLAN_RULES[id].onSet)).toEqual(["PV-06", "PV-07", "PV-08", "PV-09"])
  })
  test("every rule has a default message; the two-text rules have their second text", () => {
    for (const id of PLAN_RULE_IDS) expect(PLAN_RULES[id].messages.default.length).toBeGreaterThan(20)
    expect(PLAN_RULES["PV-03"].messages.noKey).toContain("names no chapter or function")
    expect(PLAN_RULES["PV-09"].messages.defaulted).toContain("flagged unproven")
    expect(PLAN_RULES["PV-07"].messages.default).toContain("its agent is controller, not {agent}")
    expect(Object.isFrozen(PLAN_RULES)).toBe(true)
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// Row 51: plan-validate.ts over PV-01..PV-10 (SB1 2.1 / 2.2, REC 1.3, RC-16, OQ-10, OQ-11) and output-target.ts (SB1 2.3).
// Regression cases rebuilt from docs/2026-11-23_swarm_1_3_7_plan/02_audit_enterprise_mission.md (D1, D2, D3, D5, O1-O3).
// ---------------------------------------------------------------------------------------------------------------------

const PV_MISSION = "2026-11-23_pv-fixture"
const PV_PHASES = [
  { id: "research", order: 1 },
  { id: "build", order: 2 },
  { id: "check", order: 3 },
  { id: "ship", order: 4 },
]

type RowSeed = Partial<PlanRow> & Pick<PlanRow, "id" | "kind">
function pvRow(r: RowSeed): PlanRow {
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
function pvDeps(map: Record<string, string[]>): DepEdge[] {
  return Object.entries(map).flatMap(([row, ds]) =>
    ds.map((d) => {
      const [dep, kind] = d.split(":")
      return { row, dep: dep!, kind: kind as "B" | "C" }
    }),
  )
}
function pvPlan(rows: RowSeed[], deps: Record<string, string[]> = {}, opt: Partial<PlanInput> = {}): PlanInput {
  const built = rows.map(pvRow)
  return {
    type: { phases: PV_PHASES },
    mission: { id: PV_MISSION, projectDir: "/x/Research" },
    rows: built,
    deps: pvDeps(deps),
    subject: new Set(built.map((r) => r.id)),
    defaulted: new Set(),
    mode: "add",
    ...opt,
  }
}
const pvOf = (input: PlanInput, rule: string) => planIssues(input).filter((i) => i.rule === rule)

describe("row 51: PV-01 every row before the last phase reaches a close row by :B", () => {
  const rows: RowSeed[] = [
    { id: "1", kind: "research", phase: "research", title: "Riset pasar", agent: "researcher" },
    { id: "2", kind: "draft", phase: "build" },
    { id: "3", kind: "gate", phase: "check" },
  ]
  test("PV-01a: a research row with no dependent warns", () => {
    const got = pvOf(pvPlan(rows, { "3": ["2:B"] }), "PV-01")
    expect(got.length).toBe(1)
    expect(got[0]!.level).toBe("warn")
    expect(got[0]!.rows).toEqual(["1"])
    expect(got[0]!.message).toStartWith("rows 1 lead to no gate, synthesis, release or publish row")
  })
  test("PV-01b: the research row as :B dep of the gate: no warning", () => {
    expect(pvOf(pvPlan(rows, { "3": ["1:B", "2:B"] }), "PV-01")).toEqual([])
  })
  test("a :C path does not count; transitive :B does", () => {
    expect(pvOf(pvPlan(rows, { "3": ["1:C", "2:B"] }), "PV-01")[0]!.rows).toEqual(["1"])
    expect(pvOf(pvPlan(rows, { "2": ["1:B"], "3": ["2:B"] }), "PV-01")).toEqual([])
  })
})

describe("row 51: PV-02 synthesis :C only on a spec row (refuse)", () => {
  const rows: RowSeed[] = [
    { id: "2", kind: "spec", phase: "research" },
    { id: "3", kind: "draft" },
    { id: "4", kind: "synthesis", phase: "check" },
  ]
  test("PV-02a: synthesis deps [3:C] with row 3 draft: PLAN_INVALID", () => {
    const got = pvOf(pvPlan(rows, { "4": ["3:C"] }), "PV-02")
    expect(got.length).toBe(1)
    expect(got[0]!.level).toBe("refuse")
    expect(got[0]!.rows).toEqual(["4"])
    expect(got[0]!.message).toBe(
      "row 4 (synthesis) depends :C on row 3 (draft); a synthesis row merges finished work, so its dependencies are :B, or :C on a spec row only.",
    )
  })
  test("PV-02b: [3:B], or [2:C] with row 2 spec: accepted", () => {
    expect(pvOf(pvPlan(rows, { "4": ["3:B"] }), "PV-02")).toEqual([])
    expect(pvOf(pvPlan(rows, { "4": ["2:C", "3:B"] }), "PV-02")).toEqual([])
  })
})

describe("row 51: PV-03 a figure row follows its narrative row by :B", () => {
  const rows: RowSeed[] = [
    { id: "1", kind: "draft", title: "Bab 13 naskah" },
    { id: "2", kind: "draft", title: "Gambar bab 13" },
  ]
  test("PV-03a: Gambar bab 13 depends :C on Bab 13 naskah: warn", () => {
    const got = pvOf(pvPlan(rows, { "2": ["1:C"] }), "PV-03")
    expect(got.map((i) => [i.level, i.rows])).toEqual([["warn", ["2"]]])
    expect(got[0]!.message).toContain("(bab13)")
  })
  test("PV-03b: the dep is :B: no warning", () => {
    expect(pvOf(pvPlan(rows, { "2": ["1:B"] }), "PV-03")).toEqual([])
  })
  test("a figure row without chapter or function key warns with the noKey text", () => {
    const got = pvOf(pvPlan([{ id: "5", kind: "draft", title: "Diagram umum" }]), "PV-03")
    expect(got[0]!.message).toBe("figure row 5 names no chapter or function (bab N / F-N); it cannot be paired with its narrative row.")
  })
  test("a :B dep on another chapter or on a figure row does not pair", () => {
    const more: RowSeed[] = [...rows, { id: "3", kind: "draft", title: "Bab 14 naskah" }, { id: "4", kind: "draft", title: "Diagram bab 13" }]
    expect(pvOf(pvPlan(more, { "2": ["3:B", "4:B"] }), "PV-03").map((i) => i.rows[0])).toContain("2")
  })
})

describe("row 51: PV-04 publish follows every edit and a release or test row", () => {
  test("PV-04a: publish depends only on a gate while a draft row is unrelated: warn names the draft row", () => {
    const got = pvOf(
      pvPlan([{ id: "1", kind: "draft" }, { id: "2", kind: "gate", phase: "check" }, { id: "3", kind: "publish", phase: "ship" }], { "3": ["2:B"] }),
      "PV-04",
    )
    expect(got.length).toBe(1)
    expect(got[0]!.rows).toEqual(["3", "1"])
    expect(got[0]!.message).toBe(
      "publish row 3 does not follow 1, a release or test row by :B; a publish must come after the last edit and its render or release row.",
    )
  })
  test("PV-04b: draft, then release, then publish, all :B: no warning", () => {
    const input = pvPlan([{ id: "1", kind: "draft" }, { id: "2", kind: "release", phase: "check" }, { id: "3", kind: "publish", phase: "ship" }], {
      "2": ["1:B"],
      "3": ["2:B"],
    })
    expect(pvOf(input, "PV-04")).toEqual([])
  })
})

describe("row 51: PV-05 edit rows declare ownership (warn only, OQ-11)", () => {
  test("PV-05a: draft row without ownership: warn", () => {
    const got = pvOf(pvPlan([{ id: "1", kind: "draft", ownership: undefined }]), "PV-05")
    expect(got.map((i) => [i.level, i.rows])).toEqual([["warn", ["1"]]])
  })
  test("PV-05b: ownership {text: 'bab 3'}: no warning; paths alone also count", () => {
    expect(pvOf(pvPlan([{ id: "1", kind: "draft", ownership: { text: "bab 3" } }]), "PV-05")).toEqual([])
    expect(pvOf(pvPlan([{ id: "1", kind: "draft", ownership: { text: "", paths: [{ path: "a.md", state: "new" }] } }]), "PV-05")).toEqual([])
  })
  test("non-edit kinds are not judged", () => {
    expect(pvOf(pvPlan([{ id: "1", kind: "research", ownership: undefined }]), "PV-05")).toEqual([])
  })
})

describe("row 51: PV-06 title role equals agent", () => {
  test("PV-06a: 'Verifikasi bab 3' with agent document-writer: warn", () => {
    const got = pvOf(pvPlan([{ id: "1", kind: "review", title: "Verifikasi bab 3", agent: "document-writer" }]), "PV-06")
    expect(got.length).toBe(1)
    expect(got[0]!.message).toBe('row 1 title says "verifikasi" (verifier) but agent is document-writer; assign the agent the title names, or retitle the row.')
  })
  test("PV-06b: the same with agent verifier: no warning", () => {
    expect(pvOf(pvPlan([{ id: "1", kind: "review", title: "Verifikasi bab 3", agent: "verifier" }]), "PV-06")).toEqual([])
  })
  test("'review' on a review row is free; two different role words are not judged", () => {
    expect(titleRole("Review bab 3", "review")).toBeNull()
    expect(titleRole("Review bab 3", "draft")).toEqual({ word: "review", agent: "verifier" })
    expect(titleRole("Riset dan analisis pasar", "research")).toBeNull()
    expect(titleRole("Verify and verifikasi", "draft")).toEqual({ word: "verify", agent: "verifier" })
    expect(titleRole("Susun bab 3", "draft")).toBeNull()
  })
})

describe("row 51: PV-07 a gate row belongs to the controller (refuse)", () => {
  test("PV-07a: {kind: gate, agent: coder} (lanjutan row 46 shape): PLAN_INVALID", () => {
    const got = pvOf(pvPlan([{ id: "46", kind: "gate", agent: "coder" }]), "PV-07")
    expect(got.map((i) => [i.level, i.rows])).toEqual([["refuse", ["46"]]])
    expect(got[0]!.message).toContain("its agent is controller, not coder")
  })
  test("PV-07b: gate filled with controller: accepted", () => {
    expect(pvOf(pvPlan([{ id: "46", kind: "gate" }]), "PV-07")).toEqual([])
  })
})

describe("row 51: PV-08 thinker agents keep their tier (refuse)", () => {
  test("PV-08a: {agent: verifier, model: {tier: worker}}: PLAN_INVALID", () => {
    const got = pvOf(pvPlan([{ id: "1", kind: "review", agent: "verifier", model: { tier: "worker" } }]), "PV-08")
    expect(got.map((i) => [i.level, i.rows])).toEqual([["refuse", ["1"]]])
    expect(got[0]!.message).toContain("model.tier worker is refused")
  })
  test("PV-08b: model omitted, thinker or inherit: accepted; a worker agent on worker: accepted", () => {
    for (const model of [undefined, { tier: "thinker" }, { tier: "inherit" }]) {
      expect(pvOf(pvPlan([{ id: "1", kind: "review", agent: "verifier", model }]), "PV-08")).toEqual([])
    }
    expect(pvOf(pvPlan([{ id: "1", kind: "draft", agent: "document-writer", model: { tier: "worker-fast" } }]), "PV-08")).toEqual([])
  })
})

describe("row 51: PV-09 the output names a checkable target", () => {
  test("PV-09a: output 'revisi tambalan dokumen' (rev-b row 17): PLAN_INVALID", () => {
    const got = pvOf(pvPlan([{ id: "17", kind: "test", output: "revisi tambalan dokumen" }]), "PV-09")
    expect(got.map((i) => [i.level, i.rows])).toEqual([["refuse", ["17"]]])
    expect(got[0]!.message).toContain(`give docs/${PV_MISSION}/NN_<folder>/<file>, a docKey row-17-<name>`)
  })
  test("PV-09b: '02_research/01_digest.md': accepted", () => {
    expect(pvOf(pvPlan([{ id: "2", kind: "research", output: "02_research/01_digest.md" }]), "PV-09")).toEqual([])
  })
  test("PV-09c: output defaulted: warning, accepted (OQ-10)", () => {
    const got = pvOf(pvPlan([{ id: "3", kind: "draft", output: "baris 3" }], {}, { defaulted: new Set(["3"]) }), "PV-09")
    expect(got.map((i) => [i.level, i.rows])).toEqual([["warn", ["3"]]])
    expect(got[0]!.message).toBe("row 3 has no declared output; done will close on a note only and is flagged unproven.")
  })
  test("PV-09d: kind gate with output 'keputusan U<n> tercatat': accepted", () => {
    expect(pvOf(pvPlan([{ id: "8", kind: "gate", output: "keputusan U<n> tercatat di misi" }]), "PV-09")).toEqual([])
  })
  test("RC-16: the skill's own docs/00_register rows are accepted (F1R)", () => {
    const rows: RowSeed[] = [
      { id: "1", kind: "research", output: "docs/00_register/sources.md" },
      { id: "2", kind: "research", output: "docs/00_register/digests/SRC-012.md" },
      { id: "3", kind: "research", output: "/x/Research/docs/00_register/sources.md" },
      { id: "4", kind: "research", output: "docs/00_register/digests/" },
    ]
    expect(pvOf(pvPlan(rows), "PV-09")).toEqual([])
  })
  test("O5: another mission's folder, `..`, backslash or an absolute path elsewhere is refused", () => {
    const rows: RowSeed[] = [
      { id: "1", kind: "implementation", output: "docs/2026-11-21_kajian-sa-gsp-rev-b/05_implementation/app/style.css" },
      { id: "2", kind: "draft", output: "docs/00_register/../x.md" },
      { id: "3", kind: "draft", output: "05_implementation\\a.md" },
      { id: "4", kind: "draft", output: `/elsewhere/docs/${PV_MISSION}/05_implementation/a.md` },
      { id: "5", kind: "draft", output: `deliverables/2026-11-21_kajian-sa-gsp-matang/x.pdf` },
    ]
    expect(pvOf(pvPlan(rows), "PV-09").map((i) => [i.level, i.rows[0]])).toEqual([
      ["refuse", "1"],
      ["refuse", "2"],
      ["refuse", "3"],
      ["refuse", "4"],
      ["refuse", "5"],
    ])
  })
})

describe("row 51: PV-10 project.dir inside docs (create only)", () => {
  const rev = "/x/Research/docs/2026-11-12_004-revisi-gaya-rev-e"
  test("PV-10a: a real store value warns on create", () => {
    const got = pvOf(pvPlan([{ id: "1", kind: "draft" }], {}, { mode: "create", mission: { id: PV_MISSION, projectDir: rev } }), "PV-10")
    expect(got.map((i) => [i.level, i.rows])).toEqual([["warn", []]])
    expect(got[0]!.message).toContain(`project.dir ${rev} is inside a docs folder`)
  })
  test("PV-10b: /x/Research: no warning; add and set never judge PV-10", () => {
    expect(pvOf(pvPlan([{ id: "1", kind: "draft" }], {}, { mode: "create" }), "PV-10")).toEqual([])
    expect(pvOf(pvPlan([{ id: "1", kind: "draft" }], {}, { mission: { id: PV_MISSION, projectDir: rev } }), "PV-10")).toEqual([])
    expect(projectDirInDocs("C:\\work\\docs\\m")).toBe(true)
    expect(projectDirInDocs("/x/my-docs/m")).toBe(false)
  })
})

describe("row 51: the call rules (SB1 2.1)", () => {
  test("a 1.3.6-shaped stored plan with PV-02 and PV-07 defects accepts an unrelated add (subject filter)", () => {
    const stored: RowSeed[] = [
      { id: "3", kind: "draft" },
      { id: "4", kind: "synthesis", phase: "check" },
      { id: "5", kind: "gate", agent: "coder", phase: "check" },
      { id: "6", kind: "draft", title: "Tambah lampiran" },
    ]
    const deps = { "4": ["3:C"], "5": ["4:B", "6:B"] }
    const add = pvPlan(stored, deps, { subject: new Set(["6"]) })
    expect(planRefusals(planIssues(add))).toEqual([])
    // The same defects refuse when the caller writes those rows.
    const touch = pvPlan(stored, deps, { subject: new Set(["4", "5"]) })
    expect(planRefusals(planIssues(touch)).map((i) => i.rule)).toEqual(["PV-02", "PV-07"])
  })
  test("a list rule reports only the caller's rows", () => {
    const rows: RowSeed[] = [
      { id: "1", kind: "draft", ownership: undefined },
      { id: "2", kind: "draft", ownership: undefined },
    ]
    expect(pvOf(pvPlan(rows, {}, { subject: new Set(["2"]) }), "PV-05")[0]!.rows).toEqual(["2"])
  })
  test("set in draft judges PV-06..PV-09 only; create adds PV-10", () => {
    expect(rulesFor("set")).toEqual(["PV-06", "PV-07", "PV-08", "PV-09"])
    // 1.3.7 row G-PIN (G-14d pin_debt line): PV-11 is judged on add (not createOnly); set is unchanged.
    expect(rulesFor("add")).toEqual(["PV-01", "PV-02", "PV-03", "PV-04", "PV-05", "PV-06", "PV-07", "PV-08", "PV-09", "PV-11"])
    expect(rulesFor("create")).toEqual([...PLAN_RULE_IDS])
    const input = pvPlan([{ id: "1", kind: "draft", ownership: undefined }, { id: "2", kind: "gate", agent: "coder" }], {}, { mode: "set" })
    expect(planIssues(input).map((i) => i.rule)).toEqual(["PV-07"])
  })
  test("dropped rows are skipped", () => {
    const input = pvPlan([
      { id: "1", kind: "gate", agent: "coder", status: "dropped" },
      { id: "2", kind: "draft", status: "dropped", output: "prosa saja", ownership: undefined },
      { id: "3", kind: "publish", phase: "ship", output: "10_report/serah.md" },
    ])
    expect(planIssues(input).filter((i) => i.rule !== "PV-04")).toEqual([])
    expect(pvOf(input, "PV-04")[0]!.rows).toEqual(["3"])
  })
  test("PLAN_INVALID details cap at 20 then more; warning lines cap at 6", () => {
    const many: RowSeed[] = Array.from({ length: 25 }, (_, i) => ({ id: String(i + 1), kind: "gate" as const, agent: "coder" }))
    const details = planInvalidDetails(planIssues(pvPlan(many)))
    expect(details.rules.length).toBe(PLAN_INVALID_RULES_MAX)
    expect(details.more).toBe(5)
    expect(Object.keys(details.rules[0]!).sort()).toEqual(["message", "rows", "rule"])
    const warns: RowSeed[] = Array.from({ length: 8 }, (_, i) => ({ id: String(i + 1), kind: "draft" as const, title: `Diagram umum ${i}` }))
    const lines = planWarningLines(planIssues(pvPlan(warns)))
    expect(lines.length).toBe(PLAN_WARNING_LINES_MAX + 1)
    expect(lines.at(-1)).toMatch(/^\d+ more \(data\.planWarnings\)$/)
    expect(planInvalidDetails([]).more).toBeUndefined()
  })
  test("plan-validate.ts and output-target.ts do not import mcp-host (store layering)", () => {
    for (const f of ["plan-validate.ts", "output-target.ts"]) {
      const src = readFileSync(path.join(import.meta.dir, "../../src/store/mission", f), "utf8")
      expect(src.split("\n").filter((l) => /^\s*import\b/.test(l) || /from "/.test(l)).some((l) => l.includes("mcp-host"))).toBe(false)
    }
  })
})

describe("row 51: regressions from the enterprise-mission audit", () => {
  test("D1: a merge row without its group's deps leaves the fragments unchecked (PV-01)", () => {
    const rows: RowSeed[] = [
      { id: "1", kind: "spec", phase: "research" },
      { id: "2", kind: "research", phase: "research", agent: "researcher" },
      { id: "12", kind: "draft", title: "Narasi fungsi 1" },
      { id: "13", kind: "draft", title: "Narasi fungsi 2" },
      { id: "84", kind: "synthesis", title: "Rakit A" },
      { id: "87", kind: "review", phase: "check", agent: "verifier" },
    ]
    const bad = pvOf(pvPlan(rows, { "84": ["1:B", "2:B"], "87": ["84:B"] }), "PV-01")
    expect(bad[0]!.rows).toEqual(["12", "13"])
    expect(pvOf(pvPlan(rows, { "84": ["1:B", "2:B", "12:B", "13:B"], "87": ["84:B"] }), "PV-01")).toEqual([])
  })
  test("D2: a gate on one chapter leaves the parallel chapters unchecked (PV-01)", () => {
    const chapters: RowSeed[] = ["20", "21", "22", "23"].map((id) => ({ id, kind: "draft" as const, title: `Bab ${id} naskah` }))
    const rows: RowSeed[] = [...chapters, { id: "37", kind: "gate" }, { id: "40", kind: "review", phase: "check", agent: "verifier" }]
    expect(pvOf(pvPlan(rows, { "37": ["23:B"], "40": ["37:B"] }), "PV-01")[0]!.rows).toEqual(["20", "21", "22"])
    expect(pvOf(pvPlan(rows, { "37": ["20:B", "21:B", "22:B", "23:B"], "40": ["37:B"] }), "PV-01")).toEqual([])
  })
  test("D3: a synthesis row on :C contract deps is refused (PV-02)", () => {
    const rows: RowSeed[] = [
      { id: "1", kind: "intake", phase: "research" },
      { id: "3", kind: "research", phase: "research", agent: "researcher" },
      { id: "5", kind: "research", phase: "research", agent: "researcher" },
      { id: "18", kind: "synthesis", title: "Outline final" },
    ]
    const bad = planRefusals(planIssues(pvPlan(rows, { "18": ["1:C", "3:C", "5:C"] })))
    expect(bad.map((i) => [i.rule, i.rows[0]])).toEqual([
      ["PV-02", "18"],
      ["PV-02", "18"],
      ["PV-02", "18"],
    ])
    expect(planRefusals(planIssues(pvPlan(rows, { "18": ["1:B", "3:B", "5:B"] })))).toEqual([])
  })
  test("D5: a figure without its narrative dep warns (PV-03)", () => {
    const rows: RowSeed[] = [
      { id: "1", kind: "spec", phase: "research", title: "Blueprint figur" },
      { id: "12", kind: "draft", title: "Narasi fungsi 1" },
      { id: "45", kind: "draft", title: "Gambar fungsi 1" },
    ]
    expect(pvOf(pvPlan(rows, { "45": ["1:C"] }), "PV-03")[0]!.rows).toEqual(["45"])
    expect(pvOf(pvPlan(rows, { "45": ["1:C", "12:B"] }), "PV-03")).toEqual([])
  })
  test("O1: an Ownership column of '-' is no ownership (PV-05)", () => {
    const rows: RowSeed[] = [
      { id: "12", kind: "draft", ownership: { text: "-" } },
      { id: "13", kind: "draft", ownership: { text: " - " } },
      { id: "14", kind: "draft", ownership: { text: "bab 3 dokumen cph2" } },
    ]
    expect(pvOf(pvPlan(rows), "PV-05")[0]!.rows).toEqual(["12", "13"])
  })
  test("O2: a role in the title that differs from the agent warns (PV-06)", () => {
    const rows: RowSeed[] = [
      { id: "7", kind: "draft", title: "coder: bab 13", agent: "document-writer" },
      { id: "11", kind: "review", title: "coder: periksa layar", agent: "verifier" },
      { id: "13", kind: "report", title: "document-writer: bab 13", agent: "verifier" },
      { id: "14", kind: "draft", title: "naskah bab 14", agent: "document-writer" },
    ]
    const got = pvOf(pvPlan(rows), "PV-06")
    expect(got.map((i) => i.rows[0])).toEqual(["7", "11", "13"])
    expect(got[2]!.message).toContain('"writer" (document-writer) but agent is verifier')
  })
  test("O3: a person's gate run as a planner row on the worker tier is refused (PV-07, PV-08)", () => {
    const gate = planRefusals(planIssues(pvPlan([{ id: "8", kind: "gate", agent: "planner", model: { tier: "worker" }, output: "keputusan U<n> tercatat di misi" }])))
    expect(gate.map((i) => i.rule)).toEqual(["PV-07", "PV-08"])
    const nonGate = planRefusals(planIssues(pvPlan([{ id: "5", kind: "spec", title: "Persetujuan rencana", agent: "planner", model: { tier: "worker", reason: "spek sudah tetap" } }])))
    expect(nonGate.map((i) => [i.rule, i.rows[0]])).toEqual([["PV-08", "5"]])
  })
})

describe("row 51: parseRowOutput forms (SB1 2.3 + F1R)", () => {
  const M = PV_MISSION
  const forms = (out: string, row = "7", dir?: string) => parseRowOutput(out, M, row, dir).map((t) => t.form)
  test("F1 relative, prefixed and absolute under the project dir", () => {
    expect(parseRowOutput("02_research/01_digest.md", M, "2")[0]).toEqual({ form: "F1", kind: "file", raw: "02_research/01_digest.md", path: `docs/${M}/02_research/01_digest.md` })
    expect(forms(`docs/${M}/05_implementation/screenshot/`)).toEqual(["F1"])
    expect(parseRowOutput(`docs/${M}/05_implementation/screenshot/`, M, "7")[0]!.kind).toBe("folder")
    expect(forms(`/x/Research/docs/${M}/02_research/a.md`, "7", "/x/Research/")).toEqual(["F1"])
    expect(forms(`/x/Research/docs/${M}/02_research/a.md`)).toEqual([])
    expect(forms(`docs/${M}/research/a.md`)).toEqual([])
    expect(forms(`docs/${M}/02_research//a.md`)).toEqual([])
  })
  test("F1L legacy and B9 deliverable copies", () => {
    expect(forms(`deliverables/${M}/`)).toEqual(["F1L"])
    expect(forms(`deliverables/${M}/laporan.pdf`)).toEqual(["F1L"])
    expect(forms(`docs/${M}/11_deliverables/laporan.pdf`)).toEqual(["F1L"])
    expect(forms(`deliverables/${M}`)).toEqual([])
  })
  test("F2 own docKey, F3 another row's docKey or a document id", () => {
    expect(forms("row-7-sa-gsp", "7")).toEqual(["F2"])
    expect(forms("dokumen row-12-sa-gsp (bab scope B)", "13")).toEqual(["F3"])
    expect(parseRowOutput("dokumen row-12-sa-gsp", M, "13")[0]!.ownerRow).toBe("12")
    expect(parseRowOutput("bab 13 pada dokumen cph2epxwn4oowqqv5i6a80nt1", M, "7")[0]).toEqual({
      form: "F3",
      kind: "document",
      raw: "cph2epxwn4oowqqv5i6a80nt1",
      documentId: "cph2epxwn4oowqqv5i6a80nt1",
    })
  })
  test("tokens: separators, trailing sentence punctuation, duplicates", () => {
    expect(forms("lihat `02_research/a.md`, (03_masterplan/b.md); 04_x/c.md + 05_y/d.md.")).toEqual(["F1", "F1", "F1", "F1"])
    expect(forms("02_research/a.md 02_research/a.md")).toEqual(["F1"])
    expect(forms("")).toEqual([])
  })
  test("foreignMissionPaths names the O5 paths only", () => {
    expect(foreignMissionPaths("docs/2026-11-21_kajian-sa-gsp-rev-b/05_implementation/app/style.css + app.js", "2026-11-21_kajian-sa-gsp-rev-c")).toEqual([
      "docs/2026-11-21_kajian-sa-gsp-rev-b/05_implementation/app/style.css",
    ])
    expect(foreignMissionPaths(`docs/00_register/sources.md docs/${M}/02_a/b.md`, M)).toEqual([])
  })
})

// The 220 row outputs of the six SA missions (store copy 2026-11-23, `select mission_id, row_id, kind, output from
// mission_row where mission_id like '%kajian-sa-gsp%'`; strings only, mission ids without the "2026-11-" prefix).
// SB1 1 H-B3: 207 resolve (own docs path 177, legacy deliverables 4, own docKey 2, Studio document 16, gate 8);
// 11 prose and 2 paths into another mission's folder do not.
const SA_OUTPUTS: ReadonlyArray<readonly [string, string, string, string]> = [
  ["19_kajian-sa-gsp", "1", "intake", "01_identification/01_brief.md"],
  ["19_kajian-sa-gsp", "2", "research", "02_research/01_digest.md"],
  ["19_kajian-sa-gsp", "3", "draft", "row-3-doc"],
  ["19_kajian-sa-gsp", "4", "gate", "06_gateway_check/01_gate.md"],
  ["19_kajian-sa-gsp", "5", "review", "08_verification/01_review.md"],
  ["19_kajian-sa-gsp", "6", "release", "deliverables/2026-11-19_kajian-sa-gsp/ berkas hasil render"],
  ["19_kajian-sa-gsp", "7", "research", "docs/2026-11-19_kajian-sa-gsp/02_research/02_pasar-indonesia.md"],
  ["19_kajian-sa-gsp", "8", "research", "docs/2026-11-19_kajian-sa-gsp/02_research/03_kemampuan.md"],
  ["19_kajian-sa-gsp", "9", "draft", "dokumen Studio cu7tfk8q3v1x5dpdm1vzm4e51 (bab 1-9 diperdalam) + docs/2026-11-19_kajian-sa-gsp/05_implementation/bab-0*.md"],
  ["19_kajian-sa-gsp-lanjutan", "1", "intake", "docs/2026-11-19_kajian-sa-gsp-lanjutan/01_identification/01_rencana_perluasan.md"],
  ["19_kajian-sa-gsp-lanjutan", "2", "research", "docs/2026-11-19_kajian-sa-gsp-lanjutan/02_research/02_intelx_fase1.md"],
  ["19_kajian-sa-gsp-lanjutan", "3", "research", "docs/2026-11-19_kajian-sa-gsp-lanjutan/02_research/03_intelx_fase2.md"],
  ["19_kajian-sa-gsp-lanjutan", "4", "research", "docs/2026-11-19_kajian-sa-gsp-lanjutan/02_research/04_intelx_serah_terima.md"],
  ["19_kajian-sa-gsp-lanjutan", "5", "research", "docs/2026-11-19_kajian-sa-gsp-lanjutan/02_research/05_adint_bab_01_09.md"],
  ["19_kajian-sa-gsp-lanjutan", "6", "research", "docs/2026-11-19_kajian-sa-gsp-lanjutan/02_research/06_adint_bab_10_18.md"],
  ["19_kajian-sa-gsp-lanjutan", "7", "research", "docs/2026-11-19_kajian-sa-gsp-lanjutan/02_research/07_adint_kerangka.md"],
  ["19_kajian-sa-gsp-lanjutan", "8", "research", "docs/2026-11-19_kajian-sa-gsp-lanjutan/02_research/08_mesin_figur.md"],
  ["19_kajian-sa-gsp-lanjutan", "9", "research", "docs/2026-11-19_kajian-sa-gsp-lanjutan/02_research/09_repro_rev_def.md"],
  ["19_kajian-sa-gsp-lanjutan", "10", "research", "docs/2026-11-19_kajian-sa-gsp-lanjutan/02_research/10_audit_changelog.md"],
  ["19_kajian-sa-gsp-lanjutan", "11", "research", "docs/2026-11-19_kajian-sa-gsp-lanjutan/02_research/11_handoff_alugra.md"],
  ["19_kajian-sa-gsp-lanjutan", "12", "research", "docs/2026-11-19_kajian-sa-gsp-lanjutan/02_research/12_riset_sa.md"],
  ["19_kajian-sa-gsp-lanjutan", "13", "research", "docs/2026-11-19_kajian-sa-gsp-lanjutan/02_research/13_simulasi.md"],
  ["19_kajian-sa-gsp-lanjutan", "14", "research", "docs/2026-11-19_kajian-sa-gsp-lanjutan/02_research/14_rev_b_bab_01_09.md"],
  ["19_kajian-sa-gsp-lanjutan", "15", "research", "docs/2026-11-19_kajian-sa-gsp-lanjutan/02_research/15_rev_b_bab_10_17.md"],
  ["19_kajian-sa-gsp-lanjutan", "16", "research", "docs/2026-11-19_kajian-sa-gsp-lanjutan/02_research/16_tolok_kajian_lama.md"],
  ["19_kajian-sa-gsp-lanjutan", "17", "research", "docs/2026-11-19_kajian-sa-gsp-lanjutan/02_research/17_peta_folder.md"],
  ["19_kajian-sa-gsp-lanjutan", "18", "spec", "docs/2026-11-19_kajian-sa-gsp-lanjutan/03_masterplan/01_outline_final.md"],
  ["19_kajian-sa-gsp-lanjutan", "19", "draft", "dokumen Studio cu7tfk8q3v1x5dpdm1vzm4e51 (slot cover dan controlSheet)"],
  ["19_kajian-sa-gsp-lanjutan", "20", "draft", "dokumen Studio bab 1; naskah docs/2026-11-19_kajian-sa-gsp-lanjutan/05_implementation/bab-01.md"],
  ["19_kajian-sa-gsp-lanjutan", "21", "draft", "dokumen Studio bab 2; naskah 05_implementation/bab-02.md"],
  ["19_kajian-sa-gsp-lanjutan", "22", "draft", "dokumen Studio bab 3; naskah 05_implementation/bab-03.md"],
  ["19_kajian-sa-gsp-lanjutan", "23", "draft", "dokumen Studio bab 4; naskah 05_implementation/bab-04.md"],
  ["19_kajian-sa-gsp-lanjutan", "24", "draft", "dokumen Studio bab 5; naskah 05_implementation/bab-05.md"],
  ["19_kajian-sa-gsp-lanjutan", "25", "draft", "dokumen Studio bab 6; naskah 05_implementation/bab-06.md"],
  ["19_kajian-sa-gsp-lanjutan", "26", "draft", "dokumen Studio bab 7; naskah 05_implementation/bab-07.md"],
  ["19_kajian-sa-gsp-lanjutan", "27", "draft", "dokumen Studio bab 8; naskah 05_implementation/bab-08.md"],
  ["19_kajian-sa-gsp-lanjutan", "28", "draft", "dokumen Studio bab 9; naskah 05_implementation/bab-09.md"],
  ["19_kajian-sa-gsp-lanjutan", "29", "draft", "dokumen Studio bab 10; naskah 05_implementation/bab-10.md"],
  ["19_kajian-sa-gsp-lanjutan", "30", "draft", "dokumen Studio bab 11; naskah 05_implementation/bab-11.md"],
  ["19_kajian-sa-gsp-lanjutan", "31", "draft", "dokumen Studio bab 12; naskah 05_implementation/bab-12.md"],
  ["19_kajian-sa-gsp-lanjutan", "32", "draft", "dokumen Studio bab 13; naskah 05_implementation/bab-13.md"],
  ["19_kajian-sa-gsp-lanjutan", "33", "draft", "dokumen Studio bab 14; naskah 05_implementation/bab-14.md"],
  ["19_kajian-sa-gsp-lanjutan", "34", "draft", "dokumen Studio bab 15; naskah 05_implementation/bab-15.md"],
  ["19_kajian-sa-gsp-lanjutan", "35", "draft", "dokumen Studio bab 16; naskah 05_implementation/bab-16.md"],
  ["19_kajian-sa-gsp-lanjutan", "36", "draft", "dokumen Studio bab 17; naskah 05_implementation/bab-17.md"],
  ["19_kajian-sa-gsp-lanjutan", "37", "gate", "docs/2026-11-19_kajian-sa-gsp-lanjutan/06_gateway_check/01_mesin.md"],
  ["19_kajian-sa-gsp-lanjutan", "38", "gate", "docs/2026-11-19_kajian-sa-gsp-lanjutan/06_gateway_check/02_mata.md"],
  ["19_kajian-sa-gsp-lanjutan", "39", "draft", "dokumen Studio (figur yang ditambal); catatan 06_gateway_check/03_tambal.md"],
  ["19_kajian-sa-gsp-lanjutan", "40", "review", "docs/2026-11-19_kajian-sa-gsp-lanjutan/08_verification/01_bagian_a.md"],
  ["19_kajian-sa-gsp-lanjutan", "41", "review", "docs/2026-11-19_kajian-sa-gsp-lanjutan/08_verification/02_bagian_b.md"],
  ["19_kajian-sa-gsp-lanjutan", "42", "test", "docs/2026-11-19_kajian-sa-gsp-lanjutan/08_verification/03_angka.md"],
  ["19_kajian-sa-gsp-lanjutan", "43", "review", "docs/2026-11-19_kajian-sa-gsp-lanjutan/08_verification/04_baca_dingin.md"],
  ["19_kajian-sa-gsp-lanjutan", "44", "review", "dokumen Studio bab 1 sampai 9; catatan 08_verification/05_tambal_a.md"],
  ["19_kajian-sa-gsp-lanjutan", "45", "review", "dokumen Studio bab 10 sampai 17; catatan 08_verification/06_tambal_b.md"],
  ["19_kajian-sa-gsp-lanjutan", "46", "gate", "docs/2026-11-19_kajian-sa-gsp-lanjutan/07_test/01_lint.md"],
  ["19_kajian-sa-gsp-lanjutan", "47", "gate", "dokumen Studio (suntingan penambalan lint)"],
  ["19_kajian-sa-gsp-lanjutan", "48", "release", "deliverables/2026-11-19_kajian-sa-gsp-lanjutan/"],
  ["19_kajian-sa-gsp-lanjutan", "49", "gate", "docs/2026-11-19_kajian-sa-gsp-lanjutan/07_test/02_keluaran.md"],
  ["19_kajian-sa-gsp-lanjutan", "50", "report", "docs/2026-11-19_kajian-sa-gsp-lanjutan/10_report/report.md"],
  ["19_kajian-sa-gsp-lanjutan", "51", "report", "docs/2026-11-19_kajian-sa-gsp-lanjutan/09_decisions/decisions.md"],
  ["21_kajian-sa-gsp-matang", "1", "research", "docs/2026-11-21_kajian-sa-gsp-matang/02_research/01_eksternal.md"],
  ["21_kajian-sa-gsp-matang", "2", "research", "docs/2026-11-21_kajian-sa-gsp-matang/02_research/00_baseline-gap.md"],
  ["21_kajian-sa-gsp-matang", "3", "spec", "docs/2026-11-21_kajian-sa-gsp-matang/02_research/02_kebutuhan-stakeholder.md"],
  ["21_kajian-sa-gsp-matang", "4", "spec", "docs/2026-11-21_kajian-sa-gsp-matang/02_research/02_proses-bisnis.md"],
  ["21_kajian-sa-gsp-matang", "5", "spec", "docs/2026-11-21_kajian-sa-gsp-matang/02_research/03_katalog-fungsi-a.md"],
  ["21_kajian-sa-gsp-matang", "6", "spec", "docs/2026-11-21_kajian-sa-gsp-matang/02_research/04_katalog-fungsi-b.md"],
  ["21_kajian-sa-gsp-matang", "7", "spec", "docs/2026-11-21_kajian-sa-gsp-matang/03_masterplan/01_hld.md"],
  ["21_kajian-sa-gsp-matang", "8", "gate", "keputusan U<n> tercatat di misi"],
  ["21_kajian-sa-gsp-matang", "9", "spec", "docs/2026-11-21_kajian-sa-gsp-matang/03_masterplan/03_lld.md"],
  ["21_kajian-sa-gsp-matang", "10", "review", "docs/2026-11-21_kajian-sa-gsp-matang/08_verification/kepatuhan.md"],
  ["21_kajian-sa-gsp-matang", "11", "spec", "docs/2026-11-21_kajian-sa-gsp-matang/03_masterplan/04_blueprint-figur.md"],
  ["21_kajian-sa-gsp-matang", "12", "draft", "row-12-sa-gsp"],
  ["21_kajian-sa-gsp-matang", "13", "draft", "dokumen row-12-sa-gsp (bab scope B)"],
  ["21_kajian-sa-gsp-matang", "14", "draft", "dokumen row-12-sa-gsp (bab scope C)"],
  ["21_kajian-sa-gsp-matang", "15", "draft", "dokumen row-12-sa-gsp (bab scope D)"],
  ["21_kajian-sa-gsp-matang", "16", "draft", "blok figur wave A dalam dokumen row-12-sa-gsp"],
  ["21_kajian-sa-gsp-matang", "17", "draft", "blok figur wave B dalam dokumen row-12-sa-gsp"],
  ["21_kajian-sa-gsp-matang", "18", "draft", "dokumen row-12-sa-gsp hasil gabung"],
  ["21_kajian-sa-gsp-matang", "19", "test", "tiga keluaran di deliverables/2026-11-21_kajian-sa-gsp-matang/"],
  ["21_kajian-sa-gsp-matang", "20", "review", "docs/2026-11-21_kajian-sa-gsp-matang/08_verification/dd-ronde-1.md"],
  ["21_kajian-sa-gsp-matang", "21", "test", "revisi tambalan dokumen row-12-sa-gsp"],
  ["21_kajian-sa-gsp-matang", "22", "review", "docs/2026-11-21_kajian-sa-gsp-matang/08_verification/dd-ronde-2.md"],
  ["21_kajian-sa-gsp-matang", "23", "review", "dokumen row-12-sa-gsp revisi finalisasi"],
  ["21_kajian-sa-gsp-matang", "24", "report", "docs/2026-11-21_kajian-sa-gsp-matang/10_report/report.md"],
  ["21_kajian-sa-gsp-matang", "25", "research", "docs/2026-11-21_kajian-sa-gsp-matang/02_research/05_hutang-kerja.md"],
  ["21_kajian-sa-gsp-matang", "26", "research", "docs/2026-11-21_kajian-sa-gsp-matang/02_research/06_pasar-produk.md"],
  ["21_kajian-sa-gsp-matang", "27", "research", "docs/2026-11-21_kajian-sa-gsp-matang/02_research/07_pengalaman-pengguna.md"],
  ["21_kajian-sa-gsp-matang", "28", "synthesis", "docs/2026-11-21_kajian-sa-gsp-matang/02_research/09_asal-angka.md"],
  ["21_kajian-sa-gsp-matang", "29", "synthesis", "docs/2026-11-21_kajian-sa-gsp-matang/08_verification/perjanjian-data.md"],
  ["21_kajian-sa-gsp-matang", "30", "synthesis", "docs/2026-11-21_kajian-sa-gsp-matang/02_research/10_harga-pesaing.md"],
  ["21_kajian-sa-gsp-matang", "31", "spec", "docs/2026-11-21_kajian-sa-gsp-matang/03_masterplan/00_definisi-produk.md"],
  ["21_kajian-sa-gsp-matang", "32", "synthesis", "docs/2026-11-21_kajian-sa-gsp-matang/02_research/11_roleplay-pemerintah.md"],
  ["21_kajian-sa-gsp-matang", "33", "synthesis", "docs/2026-11-21_kajian-sa-gsp-matang/02_research/12_roleplay-bencana-telco.md"],
  ["21_kajian-sa-gsp-matang", "34", "spec", "docs/2026-11-21_kajian-sa-gsp-matang/02_research/13_refinemen.md"],
  ["21_kajian-sa-gsp-matang", "35", "draft", "dokumen row-12-sa-gsp (bab scope E)"],
  ["21_kajian-sa-gsp-matang", "36", "research", "docs/2026-11-21_kajian-sa-gsp-matang/02_research/08_suite-bukti.md"],
  ["21_kajian-sa-gsp-matang", "37", "review", "dokumen row-12-sa-gsp (bagian rencana + spek)"],
  ["21_kajian-sa-gsp-matang", "38", "review", "docs/2026-11-21_kajian-sa-gsp-matang/06_gateway_check/03_mata.md"],
  ["21_kajian-sa-gsp-matang", "39", "spec", "docs/2026-11-21_kajian-sa-gsp-matang/02_research/14_kriteria-terima.md"],
  ["21_kajian-sa-gsp-matang", "40", "publish", "daftar serah terima di docs/2026-11-21_kajian-sa-gsp-matang/10_report/report.md"],
  ["21_kajian-sa-gsp-matang-v2", "1", "spec", "docs/2026-11-21_kajian-sa-gsp-matang-v2/03_masterplan/05_blueprint-figur-v2.md"],
  ["21_kajian-sa-gsp-matang-v2", "2", "research", "docs/2026-11-21_kajian-sa-gsp-matang-v2/02_research/20_inventaris-data.md"],
  ["21_kajian-sa-gsp-matang-v2", "3", "draft", "blok figur holistik dalam dokumen cph2epxwn4oowqqv5i6a80nt1"],
  ["21_kajian-sa-gsp-matang-v2", "4", "draft", "blok flowchart proses bisnis dalam dokumen yang sama"],
  ["21_kajian-sa-gsp-matang-v2", "5", "draft", "blok flowchart fungsi katalog A"],
  ["21_kajian-sa-gsp-matang-v2", "6", "draft", "blok flowchart fungsi katalog B"],
  ["21_kajian-sa-gsp-matang-v2", "7", "draft", "matriks data + gambar relasi dalam dokumen yang sama"],
  ["21_kajian-sa-gsp-matang-v2", "8", "draft", "revisi dokumen hasil susun ulang"],
  ["21_kajian-sa-gsp-matang-v2", "9", "review", "docs/2026-11-21_kajian-sa-gsp-matang-v2/08_verification/dd-v2.md"],
  ["21_kajian-sa-gsp-matang-v2", "10", "test", "revisi tambalan dokumen"],
  ["21_kajian-sa-gsp-matang-v2", "11", "report", "docs/2026-11-21_kajian-sa-gsp-matang-v2/10_report/report-v2.md"],
  ["21_kajian-sa-gsp-matang-v2", "12", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-A1.md"],
  ["21_kajian-sa-gsp-matang-v2", "13", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-A2.md"],
  ["21_kajian-sa-gsp-matang-v2", "14", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-A3.md"],
  ["21_kajian-sa-gsp-matang-v2", "15", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-A4.md"],
  ["21_kajian-sa-gsp-matang-v2", "16", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-A5.md"],
  ["21_kajian-sa-gsp-matang-v2", "17", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-A6.md"],
  ["21_kajian-sa-gsp-matang-v2", "18", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-A7.md"],
  ["21_kajian-sa-gsp-matang-v2", "19", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-A8.md"],
  ["21_kajian-sa-gsp-matang-v2", "20", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-A9.md"],
  ["21_kajian-sa-gsp-matang-v2", "21", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-A10.md"],
  ["21_kajian-sa-gsp-matang-v2", "22", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-A11.md"],
  ["21_kajian-sa-gsp-matang-v2", "23", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-A12.md"],
  ["21_kajian-sa-gsp-matang-v2", "24", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-A13.md"],
  ["21_kajian-sa-gsp-matang-v2", "25", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-A14.md"],
  ["21_kajian-sa-gsp-matang-v2", "26", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-A15.md"],
  ["21_kajian-sa-gsp-matang-v2", "27", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-A16.md"],
  ["21_kajian-sa-gsp-matang-v2", "28", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-B01.md"],
  ["21_kajian-sa-gsp-matang-v2", "29", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-B02.md"],
  ["21_kajian-sa-gsp-matang-v2", "30", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-B03.md"],
  ["21_kajian-sa-gsp-matang-v2", "31", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-B04.md"],
  ["21_kajian-sa-gsp-matang-v2", "32", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-B05.md"],
  ["21_kajian-sa-gsp-matang-v2", "33", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-B06.md"],
  ["21_kajian-sa-gsp-matang-v2", "34", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-B07.md"],
  ["21_kajian-sa-gsp-matang-v2", "35", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-B08.md"],
  ["21_kajian-sa-gsp-matang-v2", "36", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-B09.md"],
  ["21_kajian-sa-gsp-matang-v2", "37", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/fungsi/narasi-F-B10.md"],
  ["21_kajian-sa-gsp-matang-v2", "38", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/integrasi/narasi-IF-1.md"],
  ["21_kajian-sa-gsp-matang-v2", "39", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/integrasi/narasi-IF-2.md"],
  ["21_kajian-sa-gsp-matang-v2", "40", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/integrasi/narasi-IF-3.md"],
  ["21_kajian-sa-gsp-matang-v2", "41", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/integrasi/narasi-IF-4.md"],
  ["21_kajian-sa-gsp-matang-v2", "42", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/integrasi/narasi-IF-5.md"],
  ["21_kajian-sa-gsp-matang-v2", "43", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/integrasi/narasi-IF-6.md"],
  ["21_kajian-sa-gsp-matang-v2", "44", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/integrasi/narasi-IF-7.md"],
  ["21_kajian-sa-gsp-matang-v2", "45", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-A1.md"],
  ["21_kajian-sa-gsp-matang-v2", "46", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-A2.md"],
  ["21_kajian-sa-gsp-matang-v2", "47", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-A3.md"],
  ["21_kajian-sa-gsp-matang-v2", "48", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-A4.md"],
  ["21_kajian-sa-gsp-matang-v2", "49", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-A5.md"],
  ["21_kajian-sa-gsp-matang-v2", "50", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-A6.md"],
  ["21_kajian-sa-gsp-matang-v2", "51", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-A7.md"],
  ["21_kajian-sa-gsp-matang-v2", "52", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-A8.md"],
  ["21_kajian-sa-gsp-matang-v2", "53", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-A9.md"],
  ["21_kajian-sa-gsp-matang-v2", "54", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-A10.md"],
  ["21_kajian-sa-gsp-matang-v2", "55", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-A11.md"],
  ["21_kajian-sa-gsp-matang-v2", "56", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-A12.md"],
  ["21_kajian-sa-gsp-matang-v2", "57", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-A13.md"],
  ["21_kajian-sa-gsp-matang-v2", "58", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-A14.md"],
  ["21_kajian-sa-gsp-matang-v2", "59", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-A15.md"],
  ["21_kajian-sa-gsp-matang-v2", "60", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-A16.md"],
  ["21_kajian-sa-gsp-matang-v2", "61", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-B01.md"],
  ["21_kajian-sa-gsp-matang-v2", "62", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-B02.md"],
  ["21_kajian-sa-gsp-matang-v2", "63", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-B03.md"],
  ["21_kajian-sa-gsp-matang-v2", "64", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-B04.md"],
  ["21_kajian-sa-gsp-matang-v2", "65", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-B05.md"],
  ["21_kajian-sa-gsp-matang-v2", "66", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-B06.md"],
  ["21_kajian-sa-gsp-matang-v2", "67", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-B07.md"],
  ["21_kajian-sa-gsp-matang-v2", "68", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-B08.md"],
  ["21_kajian-sa-gsp-matang-v2", "69", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-B09.md"],
  ["21_kajian-sa-gsp-matang-v2", "70", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-F-B10.md"],
  ["21_kajian-sa-gsp-matang-v2", "71", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-IF-1.md"],
  ["21_kajian-sa-gsp-matang-v2", "72", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-IF-2.md"],
  ["21_kajian-sa-gsp-matang-v2", "73", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-IF-3.md"],
  ["21_kajian-sa-gsp-matang-v2", "74", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-IF-4.md"],
  ["21_kajian-sa-gsp-matang-v2", "75", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-IF-5.md"],
  ["21_kajian-sa-gsp-matang-v2", "76", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-IF-6.md"],
  ["21_kajian-sa-gsp-matang-v2", "77", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/figur/gambar-IF-7.md"],
  ["21_kajian-sa-gsp-matang-v2", "78", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/struktur/narasi-holistik.md"],
  ["21_kajian-sa-gsp-matang-v2", "79", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/struktur/gambar-holistik.md"],
  ["21_kajian-sa-gsp-matang-v2", "80", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/struktur/narasi-e2e.md"],
  ["21_kajian-sa-gsp-matang-v2", "81", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/struktur/gambar-e2e.md"],
  ["21_kajian-sa-gsp-matang-v2", "82", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/struktur/narasi-matriks.md"],
  ["21_kajian-sa-gsp-matang-v2", "83", "draft", "docs/2026-11-21_kajian-sa-gsp-matang-v2/05_implementation/struktur/gambar-relasi-data.md"],
  ["21_kajian-sa-gsp-matang-v2", "84", "draft", "dokumen cph2epxwn4oowqqv5i6a80nt1 (bab fungsi + flow terpasang)"],
  ["21_kajian-sa-gsp-matang-v2", "85", "draft", "dokumen yang sama (holistik + e2e + matriks + relasi)"],
  ["21_kajian-sa-gsp-matang-v2", "86", "test", "tiga keluaran terverifikasi di deliverables/2026-11-21_kajian-sa-gsp-matang-v2/"],
  ["21_kajian-sa-gsp-matang-v2", "87", "review", "docs/2026-11-21_kajian-sa-gsp-matang-v2/08_verification/dd-v2.md"],
  ["21_kajian-sa-gsp-rev-b", "1", "research", "docs/2026-11-21_kajian-sa-gsp-rev-b/02_research/01_benchmark-uiux.md"],
  ["21_kajian-sa-gsp-rev-b", "2", "research", "docs/2026-11-21_kajian-sa-gsp-rev-b/02_research/02_inventaris-sampel.md"],
  ["21_kajian-sa-gsp-rev-b", "3", "spec", "docs/2026-11-21_kajian-sa-gsp-rev-b/03_masterplan/00_desain-standard.md"],
  ["21_kajian-sa-gsp-rev-b", "4", "spec", "docs/2026-11-21_kajian-sa-gsp-rev-b/03_masterplan/03_peta-layar.md"],
  ["21_kajian-sa-gsp-rev-b", "5", "gate", "keputusan U<n> tercatat di misi"],
  ["21_kajian-sa-gsp-rev-b", "6", "draft", "docs/2026-11-21_kajian-sa-gsp-rev-b/05_implementation/screenshot/ + log perintah"],
  ["21_kajian-sa-gsp-rev-b", "7", "draft", "bab 13 pada dokumen cph2epxwn4oowqqv5i6a80nt1"],
  ["21_kajian-sa-gsp-rev-b", "8", "spec", "docs/2026-11-21_kajian-sa-gsp-rev-b/03_masterplan/02_struktur-db.md"],
  ["21_kajian-sa-gsp-rev-b", "9", "draft", "bab 14 + figur ERD pada dokumen yang sama"],
  ["21_kajian-sa-gsp-rev-b", "10", "test", "keluaran docx/pdf/html terverifikasi + meta rev B"],
  ["21_kajian-sa-gsp-rev-b", "11", "review", "docs/2026-11-21_kajian-sa-gsp-rev-b/08_verification/dd-revb.md"],
  ["21_kajian-sa-gsp-rev-b", "12", "review", "docs/2026-11-21_kajian-sa-gsp-rev-b/08_verification/qa-seragam.md"],
  ["21_kajian-sa-gsp-rev-b", "13", "report", "docs/2026-11-21_kajian-sa-gsp-rev-b/10_report/report-revb.md"],
  ["21_kajian-sa-gsp-rev-b", "14", "draft", "bab 14 pada dokumen cph2epxwn4oowqqv5i6a80nt1"],
  ["21_kajian-sa-gsp-rev-b", "15", "test", "keluaran docx/pdf/html rev B terverifikasi"],
  ["21_kajian-sa-gsp-rev-b", "16", "review", "docs/2026-11-21_kajian-sa-gsp-rev-b/08_verification/dd-revb.md"],
  ["21_kajian-sa-gsp-rev-b", "17", "test", "revisi tambalan dokumen"],
  ["21_kajian-sa-gsp-rev-b", "18", "report", "docs/2026-11-21_kajian-sa-gsp-rev-b/10_report/report-revb.md"],
  ["21_kajian-sa-gsp-rev-b", "19", "synthesis", "docs/2026-11-21_kajian-sa-gsp-rev-b/02_research/40_roleplay-intelijan.md"],
  ["21_kajian-sa-gsp-rev-b", "20", "synthesis", "docs/2026-11-21_kajian-sa-gsp-rev-b/02_research/41_roleplay-sipil.md"],
  ["21_kajian-sa-gsp-rev-b", "21", "synthesis", "docs/2026-11-21_kajian-sa-gsp-rev-b/02_research/42_roleplay-bencana.md"],
  ["21_kajian-sa-gsp-rev-b", "22", "synthesis", "docs/2026-11-21_kajian-sa-gsp-rev-b/02_research/43_roleplay-bumn.md"],
  ["21_kajian-sa-gsp-rev-b", "23", "synthesis", "docs/2026-11-21_kajian-sa-gsp-rev-b/02_research/44_roleplay-telco.md"],
  ["21_kajian-sa-gsp-rev-b", "24", "spec", "docs/2026-11-21_kajian-sa-gsp-rev-b/03_masterplan/04_refinemen-feedback.md"],
  ["21_kajian-sa-gsp-rev-b", "25", "synthesis", "docs/2026-11-21_kajian-sa-gsp-rev-b/03_masterplan/05_standar-dan-peta-v2.md"],
  ["21_kajian-sa-gsp-rev-c", "1", "research", "docs/2026-11-21_kajian-sa-gsp-rev-c/02_research/50_benchmark-modern.md"],
  ["21_kajian-sa-gsp-rev-c", "2", "spec", "docs/2026-11-21_kajian-sa-gsp-rev-c/03_masterplan/06_refresh-ui.md"],
  ["21_kajian-sa-gsp-rev-c", "3", "implementation", "docs/2026-11-21_kajian-sa-gsp-rev-b/05_implementation/app/style.css + app.js"],
  ["21_kajian-sa-gsp-rev-c", "4", "implementation", "docs/2026-11-21_kajian-sa-gsp-rev-b/05_implementation/app/app.js + index.html"],
  ["21_kajian-sa-gsp-rev-c", "5", "test", "docs/2026-11-21_kajian-sa-gsp-rev-c/05_implementation/screenshot/"],
  ["21_kajian-sa-gsp-rev-c", "6", "implementation", "bab 13 dokumen cph2epxwn4oowqqv5i6a80nt1 + keluaran render terverifikasi"],
  ["21_kajian-sa-gsp-rev-c", "7", "review", "docs/2026-11-21_kajian-sa-gsp-rev-c/08_verification/dd-revc.md"],
  ["21_kajian-sa-gsp-rev-c", "8", "report", "docs/2026-11-21_kajian-sa-gsp-rev-c/10_report/report-revc.md"],
]

describe("row 51: parseRowOutput over the 220 SA outputs (SB1 1 H-B3)", () => {
  test("207 of 220 resolve; by form 177 / 4 / 2 / 16 plus 8 gates; 11 prose and 2 foreign paths do not", () => {
    expect(SA_OUTPUTS.length).toBe(220)
    const priority: OutputForm[] = ["F1", "F1R", "F1L", "F2", "F3"]
    const byForm: Record<string, number> = {}
    const unresolved: string[] = []
    for (const [m, row, kind, output] of SA_OUTPUTS) {
      if (kind === "gate") {
        byForm.gate = (byForm.gate ?? 0) + 1
        continue
      }
      const got = new Set(parseRowOutput(output, `2026-11-${m}`, row, "/Users/x/Research").map((t) => t.form))
      const form = priority.find((f) => got.has(f))
      if (form) byForm[form] = (byForm[form] ?? 0) + 1
      else unresolved.push(`${m}/${row}`)
    }
    expect(220 - unresolved.length).toBe(207)
    expect(byForm).toEqual({ F1: 177, F1L: 4, F2: 2, F3: 16, gate: 8 })
    const foreign = unresolved.filter((id) => {
      const [m, row] = id.split("/")
      const o = SA_OUTPUTS.find((r) => r[0] === m && r[1] === row)![3]
      return foreignMissionPaths(o, `2026-11-${m}`).length > 0
    })
    expect(foreign).toEqual(["21_kajian-sa-gsp-rev-c/3", "21_kajian-sa-gsp-rev-c/4"])
    expect(unresolved.length - foreign.length).toBe(11)
  })
})
