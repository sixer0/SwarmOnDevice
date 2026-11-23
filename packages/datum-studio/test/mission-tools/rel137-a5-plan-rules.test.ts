// Swarm 1.3.7 row 29: the plan-rules.ts contract equals REC 1.2 / 1.3 (masterplan/01_specs_reconciliation.md), RC-5,
// RC-23, BC-14. Constants only; the PV-xxa/b fixture cases of SB1 2.2 are added here by row 51 with plan-validate.ts.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import {
  APPROVAL_EXCLUDED_MARKS,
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
    expect([...APPROVAL_EXCLUDED_MARKS]).toEqual(["doc_rev_issue ", "labels_verified "])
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
  test("APPROVAL_EXCLUDED_MARKS equals the two carrier marks plus a space", () => {
    expect([...APPROVAL_EXCLUDED_MARKS]).toEqual([`${DOC_REV_ISSUE_MARK} `, `${LABELS_CHECK_MARK} `])
  })
  test("plan-rules.ts does not import mcp-host (store layering)", () => {
    const src = readFileSync(path.join(import.meta.dir, "../../src/store/mission/plan-rules.ts"), "utf8")
    const imports = src.split("\n").filter((l) => /^\s*import\b/.test(l))
    expect(imports.some((l) => l.includes("mcp-host"))).toBe(false)
  })
})

describe("row 29: PV-01..PV-10 (REC 1.3)", () => {
  test("ids, order and keys", () => {
    expect([...PLAN_RULE_IDS] as string[]).toEqual(Array.from({ length: 10 }, (_, i) => `PV-${String(i + 1).padStart(2, "0")}`))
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
