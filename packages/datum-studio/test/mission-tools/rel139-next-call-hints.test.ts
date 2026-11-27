// 1.3.9 row 66 (spec MC B5 and acceptance 18-20, PV09 B3-2, reconciliation C-25 / C-27, register addendum RC-A and
// RC-C (2)): the six reason keys new in 1.3.9. Five of them are in REASON_ONLY (the clause is the whole hint, because
// the code's generic hint offers the autonomous self-approval path they close); OUTPUT_MISSING:work-report keeps the
// code's hint and the skill suffix like the other OUTPUT_MISSING causes. REASON_ONLY grows from 1 to 6 keys.
// Store-side reasons (row 70) are tested by their own rows; this file pins the hint text only.
import { describe, expect, test } from "bun:test"
import { MISSION_SKILL, NEXT_REASON_KEYS, nextCall } from "../../src/mcp-host/mission/next-call.ts"
import { DATA_BACKFILL_PERSON_ONLY_REASONS } from "../../src/data-store/codes.ts"

const FALLBACK_TAIL = "read the mission with studio_mission_get and fix what rincian names"
const SUFFIX = `(skill: ${MISSION_SKILL})`

/** Spec MC B5, exact text of BACKFILL_CARD_CLAUSE. */
const CLAUSE =
  "this is the data migration (backfill) mission: only the person approves it, on the mission card in Mission Control (the approval request Swarm opened when the yes was recorded; rincian.requests names it while it is open): wait for their answer there. If no card is open (rincian.requests is empty), open one with studio_mission_request_decision, options approve and decline (after a decline, revise the plan first), and wait; never approve this mission yourself"

/** Register addendum (RC-A), exact text. */
const NOT_DRAFT =
  "a backfill yes binds only a draft mission: draft a new backfill mission with studio_mission_create and answer again naming it; the person approves it on the card Swarm opens"

/** PV09 B3, exact clause text. */
const WORK_REPORT =
  "the row names its own work report as output: call studio_report_submit with mission, row and docKey row-<row> (the report itself, not a document named row-<row>-<name>), then retry done"

const FORBIDDEN = /autonomous|studio_mission_record_decision|studio_mission_approve|C<n>/

const wellFormed = (hint: string) => {
  expect(hint).not.toContain(FALLBACK_TAIL)
  expect(hint.endsWith(SUFFIX)).toBe(true)
  expect(hint.split("(skill:").length).toBe(2)
  // S186-03: a hint never tells the agent to record a decision as the person.
  expect(hint).not.toMatch(/record[^.;]*by: user(?! yourself)/)
}

/** The keys whose clause is the whole hint, with a tool that refuses them (the tool-keyed hint must not leak in). */
const REASON_ONLY_KEYS: [code: string, reason: string, text: string, tool: string][] = [
  ["APPROVAL_NEEDS_USER_DECISION", "backfill", CLAUSE, "studio_mission_approve"],
  ["MISSION_NOT_APPROVED", "backfill", CLAUSE, "studio_mission_update_row"],
  ["DECISION_REQUIRED", "backfill", CLAUSE, "studio_mission_approve"],
  ["SESSION_NOT_ATTESTED", "backfill", CLAUSE, "studio_mission_answer_decision"],
  ["APPROVAL_ANSWER_NOT_APPROVE", "not-host-card", CLAUSE, "studio_mission_approve"],
  ["MISSION_CLOSED", "not-draft", NOT_DRAFT, "studio_data_backfill"],
]

describe("1.3.9 reason-only hints (MC 18, C-25, C-27)", () => {
  for (const [code, reason, text, tool] of REASON_ONLY_KEYS) {
    test(`${code}:${reason} is exactly its clause with the skill suffix`, () => {
      expect(NEXT_REASON_KEYS).toContain(`${code}:${reason}`)
      const exact = `rincian.reason ${reason}: ${text} ${SUFFIX}`
      expect(nextCall(code, tool, { reason })).toBe(exact)
      expect(nextCall(code, undefined, { reason })).toBe(exact)
      // A details object that also names a row (NEXT_WITHOUT_DOCUMENT path) does not change it.
      expect(nextCall(code, tool, { reason, row: "3" })).toBe(exact)
    })

    // MC 20: well formed, and no word of the autonomous path.
    test(`${code}:${reason} is well formed and offers no self-approval`, () => {
      const hint = nextCall(code, tool, { reason })
      wellFormed(hint)
      expect(hint).not.toMatch(FORBIDDEN)
    })
  }

  test("the backfill clause keeps the two 1.3.8 phrases (rel138-next-call-hints.test.ts)", () => {
    expect(CLAUSE).toContain("data migration (backfill) mission: only the person approves it, on the mission card")
    expect(CLAUSE).toContain("wait for their answer there")
  })
})

describe("1.3.9 OUTPUT_MISSING:work-report (PV09 B3-2)", () => {
  test("clause in front of the code's hint, ends with the skill suffix", () => {
    const hint = nextCall("OUTPUT_MISSING", "studio_mission_update_row", { row: "3", cause: "work-report" })
    expect(NEXT_REASON_KEYS).toContain("OUTPUT_MISSING:work-report")
    expect(hint).toContain("studio_report_submit")
    wellFormed(hint)
    const generic = nextCall("OUTPUT_MISSING", "studio_mission_update_row", { row: "3" }).replace(` ${SUFFIX}`, "")
    expect(hint).toBe(`rincian.cause work-report: ${WORK_REPORT}; ${generic} ${SUFFIX}`)
  })
})

// 1.3.9 row 109i (row 153 ISSUE-1): DATA_BACKFILL_PERSON_ONLY had no hint, so every refusal ended with the generic
// "retry the same call", which contradicts the T4 message (CONSENT B6) in front of it. One reason-only hint per reason.
const PERSON_ONLY_HINTS: [reason: string, text: string, agrees: string[]][] = [
  [
    "subagent",
    "only the root session records the historical-data answer: report back to the controller (your final message); do not retry from this session",
    ["only the root session", "report back to the controller"],
  ],
  [
    "no-person-proof",
    "ask the person the historical-data question in your reply and end your turn; once they type their answer in the Swarm chat window, send answer with quote (their exact words); do not retry with a quote of your own",
    ["in your reply and end your turn", "do not retry with a quote of your own"],
  ],
  [
    "quote-mismatch",
    "quote is not the person's exact words: copy them from their latest message in the Swarm chat window, no paraphrase; if they have not answered yet, ask in your reply and end your turn",
    ["exact words", "latest message", "end your turn"],
  ],
  [
    "quote-too-short",
    "the quote needs at least 2 characters of the person's own words: copy their whole latest message; if they have not answered yet, ask in your reply and end your turn",
    ["at least 2 characters", "end your turn"],
  ],
  [
    "answered",
    'the person\'s answer stands and is not asked again: do not retry or ask; continue with what it decided (studio_data_backfill {action: "status"} shows it)',
    ["stands and is not asked again", "continue with what it decided"],
  ],
]

describe("1.3.9 DATA_BACKFILL_PERSON_ONLY hints (row 109i, row 153 ISSUE-1)", () => {
  const CODE = "DATA_BACKFILL_PERSON_ONLY"

  test("one hint per reason of DATA_BACKFILL_PERSON_ONLY_REASONS", () => {
    expect(PERSON_ONLY_HINTS.map(([r]) => r).sort()).toEqual([...DATA_BACKFILL_PERSON_ONLY_REASONS].sort())
  })

  for (const [reason, text, agrees] of PERSON_ONLY_HINTS) {
    test(`${CODE}:${reason} is exactly its hint, never the generic retry`, () => {
      expect(NEXT_REASON_KEYS).toContain(`${CODE}:${reason}`)
      const exact = `rincian.reason ${reason}: ${text} ${SUFFIX}`
      expect(nextCall(CODE, "studio_data_backfill", { reason })).toBe(exact)
      expect(nextCall(CODE, undefined, { reason })).toBe(exact)
      const hint = nextCall(CODE, "studio_data_backfill", { reason })
      wellFormed(hint)
      expect(hint).not.toContain("retry the same call")
      expect(hint).not.toMatch(FORBIDDEN)
      for (const phrase of agrees) expect(hint).toContain(phrase)
    })
  }
})

describe("1.3.9 other hints unchanged (MC 19)", () => {
  const NEW_KEYS = new Set([
    ...REASON_ONLY_KEYS.map(([c, r]) => `${c}:${r}`),
    "OUTPUT_MISSING:work-report",
    // 1.3.9 row 109i: the five DATA_BACKFILL_PERSON_ONLY keys are reason-only too (tested above).
    ...PERSON_ONLY_HINTS.map(([r]) => `DATA_BACKFILL_PERSON_ONLY:${r}`),
  ])

  test("the same codes without a backfill reason keep their generic hint", () => {
    for (const [code, , , tool] of REASON_ONLY_KEYS) {
      const generic = nextCall(code, tool)
      expect(nextCall(code, tool, { reason: "nonsense" })).toBe(generic)
      expect(generic).not.toContain("data migration (backfill) mission")
    }
    // The generic draft hint still offers the autonomous path for every other mission (register H2).
    expect(nextCall("MISSION_NOT_APPROVED")).toContain("autonomous mode setting is on")
    expect(nextCall("DECISION_REQUIRED")).toContain("autonomous mode setting is on")
  })

  test("every 1.3.8 key keeps the code's hint behind its clause (only the six are reason-only)", () => {
    for (const key of NEXT_REASON_KEYS) {
      if (NEW_KEYS.has(key)) continue
      const [code, reason] = key.split(":") as [string, string]
      const field = code === "OUTPUT_MISSING" || code.endsWith("_NOT_STORED") || code === "ANALYSIS_WITHOUT_QUERY" || code === "DATA_CHECK_NOT_CLEAN" ? "cause" : "reason"
      const hint = nextCall(code, undefined, { [field]: reason })
      wellFormed(hint)
      expect(hint.startsWith(`rincian.${field} ${reason}: `)).toBe(true)
      expect(hint).toContain(nextCall(code).replace(` ${SUFFIX}`, ""))
    }
  })
})
