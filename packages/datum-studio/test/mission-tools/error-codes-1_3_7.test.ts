// 1.3.7 row 68 (SB1 11, SB2 5, RC-13, register 1.2): every store code new in 1.3.7 has a next-call hint of its own
// ending in the mission-control skill, every register reason token has a clause, and the changed MISSION_CLOSED and
// DOC_REV_PERSON_ONLY hints say what the specs give. Pattern of error-codes-1_3_5.test.ts.
import { describe, expect, test } from "bun:test"
import {
  CHAT_ANSWER_REFUSED_REASONS,
  CHILDREN_OPEN_REASONS,
  DOC_REV_TARGET_OPEN_REASONS,
  EXTEND_NEEDS_USER_DECISION_REASONS,
  GATE_UNDECIDED_REASONS,
  OUTPUT_MISSING_CAUSES,
  STORE_ERROR_CODES,
  STORE_ERROR_CODES_1_3_7,
  STORE_ERROR_CODES_FX8,
} from "../../src/store/errors.ts"
import { MISSION_SKILL, NEXT_REASON_KEYS, nextCall } from "../../src/mcp-host/mission/next-call.ts"
import { DATA_EVIDENCE_CAUSES } from "../../src/store/mission/output-gate.ts"
import { DATA_BACKFILL_PERSON_ONLY_REASONS } from "../../src/data-store/codes.ts"

const FALLBACK_TAIL = "read the mission with studio_mission_get and fix what rincian names"
const SUFFIX = `(skill: ${MISSION_SKILL})`

const REASONS: [code: string, field: "reason" | "cause", tokens: readonly string[]][] = [
  ["CHAT_ANSWER_REFUSED", "reason", CHAT_ANSWER_REFUSED_REASONS],
  ["EXTEND_NEEDS_USER_DECISION", "reason", EXTEND_NEEDS_USER_DECISION_REASONS],
  ["DOC_REV_TARGET_OPEN", "reason", DOC_REV_TARGET_OPEN_REASONS],
  ["OUTPUT_MISSING", "cause", OUTPUT_MISSING_CAUSES],
  ["CHILDREN_OPEN", "reason", CHILDREN_OPEN_REASONS],
  ["APPROVAL_NEEDS_USER_DECISION", "reason", ["person-asked", "unattested", "extension", "stale-decision"]],
  // RC-1 R2b (row 54 approve-guard.ts).
  ["APPROVAL_ANSWER_NOT_APPROVE", "reason", ["not-an-approval-request"]],
  // 1.3.7 FX-10 (FX-8, C77 F-2): decision-sync.ts gateUndecided.
  ["GATE_UNDECIDED", "reason", GATE_UNDECIDED_REASONS],
  // 1.3.7 G-14d (C103 ISSUE-1; register G rev 2 section 2.2 causes data-record / data-foreign / data-unavailable).
  // Reason: G-14d owns next-call.ts for the G-14 codes; these rows add the new register causes, no existing row changes.
  ["OUTPUT_MISSING", "cause", DATA_EVIDENCE_CAUSES],
  ["DATA_COLLECTION_NOT_STORED", "cause", ["data-unavailable"]],
  ["ANALYSIS_WITHOUT_QUERY", "cause", ["data-unavailable"]],
  ["DATA_CHECK_NOT_CLEAN", "cause", ["data-unavailable"]],
  // 1.3.8 row 117 (RC-12, spec MC 2.6): clauses added beside the 1.3.7 ones; their own test is rel138-next-call-hints.test.ts.
  ["APPROVAL_NEEDS_USER_DECISION", "reason", ["backfill"]],
  ["SESSION_NOT_ATTESTED", "reason", ["mission-handover"]],
  // 1.3.9 row 98 (C-27, pin_debt row 66): +6 register keys from rows 66/75.
  ["MISSION_NOT_APPROVED", "reason", ["backfill"]],
  ["DECISION_REQUIRED", "reason", ["backfill"]],
  ["SESSION_NOT_ATTESTED", "reason", ["backfill"]],
  ["APPROVAL_ANSWER_NOT_APPROVE", "reason", ["not-host-card"]],
  ["MISSION_CLOSED", "reason", ["not-draft"]],
  ["OUTPUT_MISSING", "cause", ["work-report"]],
  // 1.3.9 row 109i (row 153 ISSUE-1): +5 register keys, the reasons of DATA_BACKFILL_PERSON_ONLY (all reason-only).
  ["DATA_BACKFILL_PERSON_ONLY", "reason", DATA_BACKFILL_PERSON_ONLY_REASONS],
]

const wellFormed = (hint: string) => {
  expect(hint).not.toContain(FALLBACK_TAIL)
  expect(hint.endsWith(SUFFIX)).toBe(true)
  expect(hint.split("(skill:").length).toBe(2)
  // S186-03: a hint never tells the agent to record a decision as the person.
  expect(hint).not.toMatch(/record[^.;]*by: user(?! yourself)/)
}

describe("1.3.7 error codes: every new code has a hint", () => {
  test("the register lists 17 codes, each in STORE_ERROR_CODES once", () => {
    expect(STORE_ERROR_CODES_1_3_7).toHaveLength(17)
    for (const code of STORE_ERROR_CODES_1_3_7) expect((STORE_ERROR_CODES as readonly string[]).filter((c) => c === code)).toHaveLength(1)
  })

  for (const code of STORE_ERROR_CODES_1_3_7) {
    test(`${code} has its own hint`, () => wellFormed(nextCall(code)))
  }

  test("the 17 hints are distinct", () => {
    expect(new Set(STORE_ERROR_CODES_1_3_7.map((c) => nextCall(c))).size).toBe(17)
  })

  test("EXTENSION_CLOSED hint equals RC-13", () => {
    expect(nextCall("EXTENSION_CLOSED")).toBe(`the extension is already closed or abandoned: read mission.extensions with studio_mission_get ${SUFFIX}`)
  })

  test("DONE_WITHOUT_START sends done to a later call", () => {
    expect(nextCall("DONE_WITHOUT_START")).toContain("in a later call, after its output exists")
  })
})

describe("1.3.7 reason tokens: every register token has a clause", () => {
  for (const [code, field, tokens] of REASONS) {
    for (const token of tokens) {
      test(`${code} ${field} ${token}`, () => {
        expect(NEXT_REASON_KEYS).toContain(`${code}:${token}`)
        const hint = nextCall(code, undefined, { [field]: token })
        wellFormed(hint)
        expect(hint.startsWith(`rincian.${field} ${token}: `)).toBe(true)
        // 130e (F1, C43): the backfill clause is the whole hint; the code's hint would offer the autonomous path it closes.
        // 1.3.9 row 98 (C-27): REASON_ONLY 1 -> 6; its tokens are backfill, not-host-card and not-draft.
        // 1.3.9 row 109i: the five DATA_BACKFILL_PERSON_ONLY keys are reason-only (skip by code: their tokens are shared).
        if (code !== "DATA_BACKFILL_PERSON_ONLY" && !["backfill", "not-host-card", "not-draft"].includes(token)) expect(hint).toContain(nextCall(code).replace(` ${SUFFIX}`, ""))
      })
    }
  }

  test("no clause for a key outside the register", () => {
    const registered = new Set(REASONS.flatMap(([code, , tokens]) => tokens.map((t) => `${code}:${t}`)))
    expect(NEXT_REASON_KEYS.filter((k) => !registered.has(k))).toEqual([])
  })

  test("an unknown or absent reason gives the code's hint alone", () => {
    expect(nextCall("CHAT_ANSWER_REFUSED", undefined, { reason: "nonsense" })).toBe(nextCall("CHAT_ANSWER_REFUSED"))
    expect(nextCall("CHAT_ANSWER_REFUSED", undefined, {})).toBe(nextCall("CHAT_ANSWER_REFUSED"))
    expect(nextCall("CHAT_ANSWER_REFUSED", undefined, { reason: 7 })).toBe(nextCall("CHAT_ANSWER_REFUSED"))
  })

  test("person-asked closes self-approval and keeps the existing hint", () => {
    const hint = nextCall("APPROVAL_NEEDS_USER_DECISION", undefined, { reason: "person-asked" })
    expect(hint).toContain("self-approval is closed for this mission")
    expect(hint).toContain("never record by: user yourself")
  })
})

describe("1.3.7 changed hints", () => {
  test("MISSION_CLOSED names the reopen call and the follow-up parent", () => {
    const hint = nextCall("MISSION_CLOSED")
    wellFormed(hint)
    expect(hint).toContain("studio_mission_set_status {to: draft, extend, quote}")
    expect(hint).toContain("parent: <id>")
  })

  test("DOC_REV_PERSON_ONLY points to the doc_rev_issue request (B10) and names who may file it", () => {
    const hint = nextCall("DOC_REV_PERSON_ONLY")
    wellFormed(hint)
    expect(hint).toContain("docRevIssue")
    expect(hint).toContain("doc_rev_issue document=<id> from=<letter> to=<next letter>")
    expect(hint).toContain("a mission that owns, links, or is a child of the document's mission may file it")
  })

  test("MISSION_ID_TAKEN names the holder", () => {
    expect(nextCall("MISSION_ID_TAKEN")).toContain("rincian.holder.session")
  })

  // 1.3.7 FX-10 (FX-8 request, C77 F-2 / F-4).
  test("the FX-8 codes have hints of their own, distinct from the 17", () => {
    for (const code of STORE_ERROR_CODES_FX8) {
      expect((STORE_ERROR_CODES as readonly string[]).filter((c) => c === code)).toHaveLength(1)
      wellFormed(nextCall(code))
    }
    expect(new Set([...STORE_ERROR_CODES_1_3_7, ...STORE_ERROR_CODES_FX8].map((c) => nextCall(c))).size).toBe(19)
  })

  test("GATE_UNDECIDED says to open a request naming the row and wait for the person", () => {
    const hint = nextCall("GATE_UNDECIDED")
    expect(hint).toContain("studio_mission_request_decision naming this row (rincian.row) in blockingRows")
    expect(hint).toContain("wait for the person's answer")
    expect(hint).toContain("the plan's approval does not count")
  })

  test("SCOPE_OPEN says to supersede the open scope request or wait for the answer", () => {
    const hint = nextCall("SCOPE_OPEN")
    expect(hint).toContain("supersedes: [the ids in rincian.open]")
    expect(hint).toContain("wait for the person's answer")
  })

  // 1.3.7 G-14b (C86 D-1; register G rev 2 codes 49-51). Reason: the three U16/U17 row-done refusals join
  // STORE_ERROR_CODES after the register 1.2 list and the FX-8 pair, so the 17 / 19 distinct-hint pins above stay as
  // they are. Their own next-call hints came with G-14d (C103 ISSUE-1, which gave G-14d next-call.ts); their content is
  // tested in test/rel137-g-14d/next-call-hints.test.ts.
  test("the G-14b D-1 codes are registered once, outside the 17 and the FX-8 pair, with a well-formed hint", () => {
    for (const code of ["DATA_COLLECTION_NOT_STORED", "ANALYSIS_WITHOUT_QUERY", "DATA_CHECK_NOT_CLEAN"]) {
      expect((STORE_ERROR_CODES as readonly string[]).filter((c) => c === code)).toHaveLength(1)
      expect([...STORE_ERROR_CODES_1_3_7, ...STORE_ERROR_CODES_FX8] as readonly string[]).not.toContain(code)
      const hint = nextCall(code)
      expect(hint.endsWith(SUFFIX)).toBe(true)
      expect(hint.split("(skill:").length).toBe(2)
    }
  })

  test("OUTPUT_STALE names mission and row on studio_render (FX-7 open point)", () => {
    const hint = nextCall("OUTPUT_STALE")
    wellFormed(hint)
    expect(hint).toContain("call studio_render with mission and row: <this row> (rincian.row)")
  })
})
