// 1.3.5 row 20 (T-15, AC-T15-5, register 10.2): the store error codes new in 1.3.5 are in STORE_ERROR_CODES once,
// each with exactly one next-call hint of its own ending in the mission-control skill, and named in the mission guide.
// Pattern of error-codes-1_3_3.test.ts.
import { describe, expect, test } from "bun:test"
import { STORE_ERROR_CODES } from "../../src/store/errors.ts"
import { nextCall, MISSION_SKILL } from "../../src/mcp-host/mission/next-call.ts"
import { MISSION_LIFECYCLE } from "../../src/mcp-host/mission/mission-guide.ts"

// RV-4 (spec 04 §1.6.1, U17, C59): DOC_REV_PERSON_ONLY joins the store list.
const REGISTER = ["DELIVERABLE_NOT_BOUND", "DOC_REV_PERSON_ONLY"] as const
const FALLBACK_TAIL = "read the mission with studio_mission_get and fix what rincian names"

describe("1.3.5 error codes", () => {
  for (const code of REGISTER) {
    test(`${code} is registered once with its own hint`, () => {
      expect((STORE_ERROR_CODES as readonly string[]).filter((c) => c === code)).toHaveLength(1)
      const hint = nextCall(code)
      expect(hint).not.toContain(FALLBACK_TAIL)
      expect(hint.endsWith(`(skill: ${MISSION_SKILL})`)).toBe(true)
      expect(hint.split("(skill:").length).toBe(2)
      expect(hint).not.toMatch(/\bGKP\b|\bSKT\b/)
    })
  }
  test("DELIVERABLE_NOT_BOUND: the hint names the binding calls and the guide's gate step names the refusal", () => {
    const hint = nextCall("DELIVERABLE_NOT_BOUND")
    expect(hint).toContain("docKey")
    expect(hint).toContain("studio_render")
    expect(MISSION_LIFECYCLE[4]).toContain("DELIVERABLE_NOT_BOUND")
  })
})
