// 1.3.8 row 117 (spec MC 1.4 and 2.8, SEC 7, reconciliation K-35 / K-16 / RC-12): every code and reason new in 1.3.8
// that reaches an agent through a mission tool has a next-call hint of its own ending in the mission-control skill.
// New: MISSION_HELD (both reasons), APPROVAL_NEEDS_USER_DECISION reason backfill (row 80b), SESSION_NOT_ATTESTED reason
// mission-handover (row 92), the STATUS_TRANSITION via clause (row 59) and SEC's caller-proof sentence (row 90).
// Not here, by design: CALLER_PROOF_INVALID is a log code only (register 4.4, SEC 7), and DATA_BACKFILL_RECORD_INVALID
// is surfaced by a data tool whose fix line lives in data-guide.ts (K-16). Pattern of error-codes-1_3_7.test.ts.
import { describe, expect, test } from "bun:test"
import { MISSION_HELD_REASONS, STORE_ERROR_CODES, STORE_ERROR_CODES_1_3_8 } from "../../src/store/errors.ts"
import { MISSION_SKILL, NEXT_REASON_KEYS, nextCall } from "../../src/mcp-host/mission/next-call.ts"

const FALLBACK_TAIL = "read the mission with studio_mission_get and fix what rincian names"
const SUFFIX = `(skill: ${MISSION_SKILL})`
const SEC_SENTENCE = "Swarm could not prove this call came from its own session. Let the person answer on the card"

const wellFormed = (hint: string) => {
  expect(hint).not.toContain(FALLBACK_TAIL)
  expect(hint.endsWith(SUFFIX)).toBe(true)
  expect(hint.split("(skill:").length).toBe(2)
  // S186-03: a hint never tells the agent to record a decision as the person.
  expect(hint).not.toMatch(/record[^.;]*by: user(?! yourself)/)
}

/** 1.3.8 reason tokens that reach an agent through a mission tool, with the tool that refuses them (if tool-keyed). */
const REASONS_1_3_8: [code: string, reason: string, tool?: string][] = [
  ["APPROVAL_NEEDS_USER_DECISION", "backfill"],
  ["SESSION_NOT_ATTESTED", "mission-handover", "studio_mission_answer_decision"],
]

describe("1.3.8 store codes: each has its own hint", () => {
  for (const code of STORE_ERROR_CODES_1_3_8) {
    test(`${code} has a well-formed hint, distinct from the hint of every other store code`, () => {
      const hint = nextCall(code)
      wellFormed(hint)
      for (const other of STORE_ERROR_CODES) if (other !== code) expect(nextCall(other)).not.toBe(hint)
    })
  }

  test("MISSION_HELD hint equals spec MC 2.8 and names both reasons, the handover card and staleAt", () => {
    const hint = nextCall("MISSION_HELD")
    expect(hint).toBe(
      `do not write to this mission. reason other-root-session: ask the person to hand it over with studio_mission_request_decision {context: "mission_handover session=<your session>", options handover-accept and decline}, then wait for the answer; or continue after rincian.staleAt. reason caller-unproven: this session cannot prove itself to Studio; continue in the Swarm session that holds the mission, or ask the person to work in Mission Control ${SUFFIX}`,
    )
    for (const reason of MISSION_HELD_REASONS) {
      expect(hint).toContain(`reason ${reason}:`)
      // Either reason gives the same full hint (no clause hides the other path).
      expect(nextCall("MISSION_HELD", "studio_mission_update_row", { reason })).toBe(hint)
    }
  })
})

describe("1.3.8 reason tokens: each has a clause", () => {
  for (const [code, reason, tool] of REASONS_1_3_8) {
    test(`${code} reason ${reason}`, () => {
      expect(NEXT_REASON_KEYS).toContain(`${code}:${reason}`)
      const hint = nextCall(code, tool, { reason })
      wellFormed(hint)
      expect(hint.startsWith(`rincian.reason ${reason}: `)).toBe(true)
      // 130e: the backfill clause is the whole hint (the generic hint would offer the autonomous path it closes).
      if (reason !== "backfill") expect(hint).toContain(nextCall(code, tool).replace(` ${SUFFIX}`, ""))
    })
  }

  test("RC-12: the backfill mission is approved by the person on the card only, never self-approved", () => {
    const hint = nextCall("APPROVAL_NEEDS_USER_DECISION", "studio_mission_approve", { reason: "backfill" })
    expect(hint).toContain("data migration (backfill) mission: only the person approves it, on the mission card")
    expect(hint).toContain("wait for their answer there")
    // 130e (F1, C43): no autonomous self-approval path, no record call, no approve-with-C<n> in the backfill hint.
    expect(hint).not.toMatch(/autonomous|studio_mission_record_decision|studio_mission_approve|C<n>/)
    expect(nextCall("APPROVAL_NEEDS_USER_DECISION", "studio_mission_approve", { reason: "person-asked" })).toContain("autonomous mode setting is on")
  })

  test("the handover answer is the person's, on the card, never from chat or by an agent", () => {
    const hint = nextCall("SESSION_NOT_ATTESTED", "studio_mission_answer_decision", { reason: "mission-handover" })
    expect(hint).toContain("a mission handover is answered by the person in Mission Control (the card or the panel)")
  })
})

describe("1.3.8 changed hints", () => {
  test("SEC 7 (K-35): the quote-not-verified clause carries row 90's caller-proof sentence", () => {
    const hint = nextCall("CHAT_ANSWER_REFUSED", "studio_mission_answer_decision", { reason: "quote-not-verified" })
    wellFormed(hint)
    expect(hint).toContain(SEC_SENTENCE)
    expect(hint.split(SEC_SENTENCE).length).toBe(2)
  })

  test("B7: the STATUS_TRANSITION hint names rincian.via and keeps the running -> done note rule", () => {
    const hint = nextCall("STATUS_TRANSITION")
    wellFormed(hint)
    expect(hint).toContain("when rincian.via is set, move the row to rincian.via first and to the target in a later call")
    expect(hint).toContain("running -> done needs a note")
  })

  test("CALLER_PROOF_INVALID is a log code, never a store refusal code (no hint needed)", () => {
    expect(STORE_ERROR_CODES as readonly string[]).not.toContain("CALLER_PROOF_INVALID")
  })
})
