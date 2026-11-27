// Swarm 1.3.7 row G-V5 V5-D (verification/07_g_senior_review.md G4-7): opencode's register-carry limits (rehome.ts,
// register G P-2 / P-4) copy datum-studio's register #45-48 (constants.ts). This test reads both so drift fails here;
// the packages stay as they are.
import { describe, expect, test } from "bun:test"
import * as DS from "../../../datum-studio/src/data-store/constants"
import { Rehome } from "../../src/project/rehome"

describe("G-V5 G4-7: register-carry limits equal the datum-studio register", () => {
  test("CARRY_MAX_FILES, CARRY_MAX_BYTES, CARRY_QUIET_ATTEMPTS, CARRY_QUIET_WAIT_MS", () => {
    expect(Rehome.CARRY_MAX_FILES).toBe(DS.CARRY_MAX_FILES)
    expect(Rehome.CARRY_MAX_BYTES).toBe(DS.CARRY_MAX_BYTES)
    expect(Rehome.CARRY_QUIET_ATTEMPTS).toBe(DS.CARRY_QUIET_ATTEMPTS)
    expect(Rehome.CARRY_QUIET_WAIT_MS).toBe(DS.CARRY_QUIET_WAIT_MS)
  })
})
