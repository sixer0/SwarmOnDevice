// Swarm 1.3.7 row G-V5 V5-D (verification/07_g_senior_review.md G4-7): the desktop protocol copies datum-studio's
// query limits, timeout, queue and restart caps (protocol.ts). This test reads both packages' values so drift fails
// here; the packages stay as they are (the datum-studio register is the single source, constants.ts).
import { describe, expect, test } from "bun:test"
import * as DS from "../../../../datum-studio/src/data-store/constants"
import * as DT from "./protocol"

describe("G-V5 G4-7: desktop query protocol equals the datum-studio register", () => {
  test("limits maxima (register 5 #7, #11-14)", () => {
    expect({ ...DT.QUERY_LIMITS_MAX }).toEqual({
      rows: DS.QUERY_ROWS_MAX,
      hashRows: DS.QUERY_HASH_ROWS_MAX,
      resultBytes: DS.QUERY_RESULT_TEXT_MAX_BYTES,
      cellBytes: DS.QUERY_CELL_TEXT_MAX_BYTES,
      timeoutMs: DS.QUERY_TIMEOUT_MS,
    })
  })

  test("timeout, queue, restart caps, SQL and param caps (register 5 #7-10, #15-16)", () => {
    expect(DT.QUERY_TIMEOUT_MS).toBe(DS.QUERY_TIMEOUT_MS)
    expect(DT.QUERY_QUEUE_MAX).toBe(DS.QUERY_QUEUE_MAX)
    expect(DT.QUERY_RESTARTS_MAX).toBe(DS.QUERY_RESTARTS_MAX)
    expect(DT.QUERY_RESTART_WINDOW_MS).toBe(DS.QUERY_RESTARTS_WINDOW_MS)
    expect(DT.QUERY_SQL_MAX_CHARS).toBe(DS.QUERY_SQL_MAX_CHARS)
    expect(DT.QUERY_PARAMS_MAX).toBe(DS.QUERY_PARAMS_MAX)
  })
})
