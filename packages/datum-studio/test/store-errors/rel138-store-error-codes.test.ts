// 1.3.8 row 52 (register 4.1 N-01, N-02, N-04): MISSION_HELD is in STORE_ERROR_CODES once, equal to the register list.
import { describe, expect, test } from "bun:test"
import {
  MISSION_HELD_REASONS,
  STORE_ERROR_CODES,
  STORE_ERROR_CODES_1_3_7,
  STORE_ERROR_CODES_1_3_8,
  StoreError,
  isStoreError,
  mapSqliteError,
} from "../../src/store/errors.ts"

const REGISTER_1_3_8 = ["MISSION_HELD"]

describe("1.3.8 store error codes (row 52)", () => {
  test("the 1.3.8 list equals the register", () => {
    expect([...STORE_ERROR_CODES_1_3_8] as string[]).toEqual(REGISTER_1_3_8)
  })

  for (const code of REGISTER_1_3_8) {
    test(`${code} is in STORE_ERROR_CODES exactly once and outside the 1.3.7 list`, () => {
      expect((STORE_ERROR_CODES as readonly string[]).filter((c) => c === code)).toHaveLength(1)
      expect(STORE_ERROR_CODES_1_3_7 as readonly string[]).not.toContain(code)
    })
  }

  test("they are the last entries, in register order", () => {
    expect((STORE_ERROR_CODES as readonly string[]).slice(-REGISTER_1_3_8.length)).toEqual(REGISTER_1_3_8)
  })

  test("STORE_ERROR_CODES has no duplicate", () => {
    expect(new Set(STORE_ERROR_CODES).size).toBe(STORE_ERROR_CODES.length)
  })

  test("MISSION_HELD reasons equal register N-02", () => {
    expect([...MISSION_HELD_REASONS]).toEqual(["other-root-session", "caller-unproven"])
  })

  test("a MISSION_HELD StoreError carries its details", () => {
    const details = { reason: "other-root-session", handover: "card" }
    const e = new StoreError("MISSION_HELD", "held", details)
    expect(isStoreError(e, "MISSION_HELD")).toBe(true)
    expect(e.details).toEqual(details)
  })

  test("no SQLite trigger message maps to it", () => {
    expect(mapSqliteError(new Error("MISSION_HELD"))).not.toBeInstanceOf(StoreError)
  })
})
