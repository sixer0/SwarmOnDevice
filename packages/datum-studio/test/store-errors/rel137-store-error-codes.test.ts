// 1.3.7 row 144 (register 1.2, RC-13): the 17 store codes new in 1.3.7 are in STORE_ERROR_CODES once each, equal to
// the register list, with the register's reason tokens; the 0012 trigger codes map from a raw SQLite message.
// Next-call hints for these codes are row 68 (error-codes-1_3_7.test.ts), not checked here.
import { describe, expect, test } from "bun:test"
import {
  CHAT_ANSWER_REFUSED_REASONS,
  CHILDREN_OPEN_REASONS,
  DOC_REV_TARGET_OPEN_REASONS,
  EXTEND_NEEDS_USER_DECISION_REASONS,
  OUTPUT_MISSING_CAUSES,
  STORE_ERROR_CODES,
  STORE_ERROR_CODES_1_3_7,
  StoreError,
  isStoreError,
  mapSqliteError,
  type StoreErrorDetails1_3_7,
} from "../../src/store/errors.ts"

// Register 1.2 "Store error codes" row of masterplan/01_specs_reconciliation.md, copied literally.
const REGISTER = [
  "PLAN_INVALID",
  "APPROVE_BY_SUBAGENT",
  "APPROVAL_REQUEST_OPEN",
  "APPROVAL_ANSWER_NOT_APPROVE",
  "DECISION_CLAIMS_PERSON",
  "DONE_WITHOUT_START",
  "OUTPUT_MISSING",
  "OUTPUT_STALE",
  "ROW_REWRITE_REFUSED",
  "DECISION_REQUEST_OVERLAP",
  "DOC_REV_TARGET_OPEN",
  "CHAPTER_INCOMPLETE",
  "EXTEND_NEEDS_USER_DECISION",
  "CHAT_ANSWER_REFUSED",
  "CHILDREN_OPEN",
  "OPEN_ITEM_CLOSED",
  "EXTENSION_CLOSED",
]

describe("1.3.7 store error codes (row 144)", () => {
  test("the 1.3.7 list equals register 1.2 (17 codes)", () => {
    expect([...STORE_ERROR_CODES_1_3_7] as string[]).toEqual(REGISTER)
    expect(REGISTER).toHaveLength(17)
  })

  for (const code of REGISTER) {
    test(`${code} is in STORE_ERROR_CODES exactly once`, () => {
      expect((STORE_ERROR_CODES as readonly string[]).filter((c) => c === code)).toHaveLength(1)
    })
  }

  test("STORE_ERROR_CODES has no duplicate", () => {
    expect(new Set(STORE_ERROR_CODES).size).toBe(STORE_ERROR_CODES.length)
  })

  test("reason tokens equal register 1.2", () => {
    expect([...CHAT_ANSWER_REFUSED_REASONS]).toEqual([
      "subagent",
      "quote-not-verified",
      "quote-mismatch",
      "quote-before-request",
      "person-only-request",
      "approval-by-chat",
      "gate-by-chat",
      "quote-ambiguous",
      "quote-reused",
    ])
    expect([...EXTEND_NEEDS_USER_DECISION_REASONS]).toEqual([
      "subagent",
      "no-person-proof",
      "quote-mismatch",
      "quote-before-close",
      "quote-too-short",
      "not-linked",
      // 1.3.7 row 123-A: IP-4 (C48), thrown by row 106's set_status reopen check (mission-tools.ts refuseReusedQuote).
      "quote-reused",
    ])
    expect([...DOC_REV_TARGET_OPEN_REASONS]).toEqual(["no-request", "request-open", "not-issued"])
    expect([...OUTPUT_MISSING_CAUSES]).toEqual(["missing", "link", "not-file", "empty", "document", "document-foreign"])
    expect([...CHILDREN_OPEN_REASONS]).toEqual(["open", "all-dropped"])
  })

  test("a typed details object rides on StoreError unchanged", () => {
    const details: StoreErrorDetails1_3_7["OUTPUT_STALE"] = { row: "4", path: "docs/x.md", modifiedAt: 1, startedAt: 2 }
    const e = new StoreError("OUTPUT_STALE", "output not changed after start", details)
    expect(isStoreError(e, "OUTPUT_STALE")).toBe(true)
    expect(e.details).toEqual(details)
    const plan: StoreErrorDetails1_3_7["PLAN_INVALID"] = { rules: [{ rule: "PV-09", rows: ["3"], message: "m" }] }
    expect(new StoreError("PLAN_INVALID", "plan", plan).details).toEqual(plan)
  })

  for (const code of ["OPEN_ITEM_CLOSED", "EXTENSION_CLOSED"] as const) {
    test(`a 0012 trigger message ${code} maps to its StoreError`, () => {
      const mapped = mapSqliteError(new Error(code))
      expect(isStoreError(mapped, code)).toBe(true)
    })
  }

  test("MISSION_CLOSED still maps to itself (no new code swallows it)", () => {
    expect(isStoreError(mapSqliteError(new Error("MISSION_CLOSED")), "MISSION_CLOSED")).toBe(true)
  })
})

// 1.3.7 G-14b (C86 D-1; register G rev 2 section 2.1 codes 49-51): the three row-done refusals of the U16/U17 rules
// are store codes, because the mission store's `err` takes only STORE_ERROR_CODES. Reason for this addition: the
// raisers are G-14c (DATA_COLLECTION_NOT_STORED) and G-14d (ANALYSIS_WITHOUT_QUERY, DATA_CHECK_NOT_CLEAN); the codes
// come after register 1.2, so the 17-code register pin above is unchanged, and they are not data-tool codes (G-C1).
const G14B_D1 = ["DATA_COLLECTION_NOT_STORED", "ANALYSIS_WITHOUT_QUERY", "DATA_CHECK_NOT_CLEAN"]

describe("1.3.7 G-14b D-1 store codes", () => {
  for (const code of G14B_D1) {
    test(`${code} is in STORE_ERROR_CODES exactly once and outside the register 1.2 list`, () => {
      expect((STORE_ERROR_CODES as readonly string[]).filter((c) => c === code)).toHaveLength(1)
      expect(STORE_ERROR_CODES_1_3_7 as readonly string[]).not.toContain(code)
    })
  }

  test("they are the three entries before the 1.3.8 codes, in register order (49, 50, 51)", () => {
    // 1.3.8 row 52 appended MISSION_HELD after them; the slice moves by that one entry.
    expect((STORE_ERROR_CODES as readonly string[]).slice(-4, -1)).toEqual(G14B_D1)
  })

  test("OUTPUT_MISSING causes stay register 1.2's; the F4 causes are G-14b's own list (output-gate.ts)", () => {
    expect(OUTPUT_MISSING_CAUSES as readonly string[]).not.toContain("data-record")
  })

  test("no SQLite trigger message maps to them", () => {
    for (const code of G14B_D1) expect(mapSqliteError(new Error(code))).not.toBeInstanceOf(StoreError)
  })
})
