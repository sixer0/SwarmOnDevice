// Swarm 1.3.7 group G row G-14d (C103 ISSUE-1/2): next-call hints of the three G-14 row-done codes and the clauses of
// the F4 causes, plus the OUTPUT_MISSING / OUTPUT_STALE details types for data tokens (errors.ts).
import { describe, expect, test } from "bun:test"
import { MISSION_SKILL, NEXT_REASON_KEYS, nextCall } from "../../src/mcp-host/mission/next-call.ts"
import { DATA_EVIDENCE_CAUSES } from "../../src/store/mission/output-gate.ts"
import type { StoreErrorDetails1_3_7 } from "../../src/store/errors.ts"

const SUFFIX = `(skill: ${MISSION_SKILL})`
const FALLBACK_TAIL = "read the mission with studio_mission_get and fix what rincian names"
const own = (hint: string) => {
  expect(hint).not.toContain(FALLBACK_TAIL)
  expect(hint.endsWith(SUFFIX)).toBe(true)
  expect(hint.split("(skill:").length).toBe(2)
  expect(hint).not.toMatch(/record[^.;]*by: user(?! yourself)/)
}

describe("G-14d next-call hints for the D-1 codes", () => {
  test("DATA_COLLECTION_NOT_STORED names the import and upsert tools with row", () => {
    const hint = nextCall("DATA_COLLECTION_NOT_STORED")
    own(hint)
    expect(hint).toContain("studio_data_import")
    expect(hint).toContain("studio_data_upsert")
    expect(hint).toContain("row: <this row>")
  })

  test("ANALYSIS_WITHOUT_QUERY names studio_data_query, save and the data:Q token", () => {
    const hint = nextCall("ANALYSIS_WITHOUT_QUERY")
    own(hint)
    expect(hint).toContain("studio_data_query")
    expect(hint).toContain("data:Q-NNNN#<hex>")
    expect(hint).toContain("never from Markdown tables")
  })

  test("DATA_CHECK_NOT_CLEAN names studio_data_check and says what never blocks", () => {
    const hint = nextCall("DATA_CHECK_NOT_CLEAN")
    own(hint)
    expect(hint).toContain("studio_data_check")
    expect(hint).toContain("DATA_VALUE_MISMATCH")
    expect(hint).toContain("DATA_REF_UNKNOWN")
    expect(hint).toContain("source conflicts never block")
  })
})

describe("G-14d cause clauses", () => {
  for (const cause of DATA_EVIDENCE_CAUSES) {
    test(`OUTPUT_MISSING cause ${cause}`, () => {
      expect(NEXT_REASON_KEYS).toContain(`OUTPUT_MISSING:${cause}`)
      const hint = nextCall("OUTPUT_MISSING", undefined, { cause })
      own(hint)
      expect(hint.startsWith(`rincian.cause ${cause}: `)).toBe(true)
    })
  }
  for (const code of ["DATA_COLLECTION_NOT_STORED", "ANALYSIS_WITHOUT_QUERY", "DATA_CHECK_NOT_CLEAN"]) {
    test(`${code} cause data-unavailable says fail closed`, () => {
      const hint = nextCall(code, undefined, { cause: "data-unavailable" })
      own(hint)
      expect(hint.startsWith("rincian.cause data-unavailable: ")).toBe(true)
      expect(hint).toContain("fail closed")
    })
  }

  test("OUTPUT_STALE names the data-token case", () => {
    const hint = nextCall("OUTPUT_STALE")
    own(hint)
    expect(hint).toContain("rincian.recordedAt")
  })
})

describe("G-14d details types (compile-time)", () => {
  test("OUTPUT_MISSING and OUTPUT_STALE carry the data-token shapes", () => {
    const missing: StoreErrorDetails1_3_7["OUTPUT_MISSING"] = { row: "1", evidence: "data:import:I-000001", cause: "data-foreign" }
    const stale: StoreErrorDetails1_3_7["OUTPUT_STALE"] = { row: "1", evidence: "data:Q-0001#3f9a0c1b2d4e5f60", recordedAt: 1, startedAt: 2 }
    expect(missing.cause).toBe("data-foreign")
    expect("recordedAt" in stale).toBe(true)
  })
})
