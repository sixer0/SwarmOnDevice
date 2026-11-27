/**
 * Swarm 1.3.7 row G-V5 V5-D (verification/07_g_senior_review.md G4-4, G4-7, G4-17): one definition per register value
 * inside datum-studio, and the copies the desktop protocol keeps pinned equal to it.
 *  - G4-4: the query stand-in's `dbPath` suffix is built from data-path.ts `DATA_FILE_REL`; DT's QUERY_DB_SUFFIX equals it.
 *  - G4-7 (DS side): DT protocol.ts limits, timeout, queue, restart caps, SQL and param caps equal DS's values.
 *  - G4-17: the entity name schema reuses names.ts NAME_PATTERN and NAME_MAX_LENGTH.
 * bun only (imports the desktop module source, read only).
 */
import { describe, expect, test } from "bun:test"
import * as DT from "../../../desktop/src/main/datum-studio-host/protocol.ts"
import * as DS from "../../src/data-store/constants.ts"
import { DATA_FILE_REL } from "../../src/data-store/data-path.ts"
import { NAME_MAX_LENGTH, NAME_PATTERN } from "../../src/data-store/names.ts"
import { QUERY_LIMITS_MAX } from "../../src/data-store/query-process.ts"
import { DATA_TOOL_LISTING } from "../../src/mcp-host/data/tool-schemas.ts"

describe("G-V5 shared constants", () => {
  test("G4-4: the query database path suffix has one source (data-path.ts) and DT agrees", () => {
    expect(DT.QUERY_DB_SUFFIX).toBe(`/${DATA_FILE_REL}`)
  })

  test("G4-7: DT protocol query limits and broker caps equal datum-studio's", () => {
    expect<Record<string, number>>({ ...DT.QUERY_LIMITS_MAX }).toEqual({ ...QUERY_LIMITS_MAX })
    expect(DT.QUERY_TIMEOUT_MS).toBe(DS.QUERY_TIMEOUT_MS)
    expect(DT.QUERY_QUEUE_MAX).toBe(DS.QUERY_QUEUE_MAX)
    expect(DT.QUERY_RESTARTS_MAX).toBe(DS.QUERY_RESTARTS_MAX)
    expect(DT.QUERY_RESTART_WINDOW_MS).toBe(DS.QUERY_RESTARTS_WINDOW_MS)
    expect(DT.QUERY_SQL_MAX_CHARS).toBe(DS.QUERY_SQL_MAX_CHARS)
    expect(DT.QUERY_PARAMS_MAX).toBe(DS.QUERY_PARAMS_MAX)
  })

  test("G4-17: every listed entity name schema uses names.ts NAME_PATTERN and NAME_MAX_LENGTH", () => {
    const found: { pattern?: unknown; maxLength?: unknown }[] = []
    const walk = (v: unknown) => {
      if (!v || typeof v !== "object") return
      const o = v as Record<string, unknown>
      if (o.type === "string" && typeof o.pattern === "string" && o.pattern.startsWith("^[a-z][a-z0-9]*")) found.push(o)
      Object.values(o).forEach(walk)
    }
    walk(DATA_TOOL_LISTING)
    expect(found.length).toBeGreaterThan(0)
    for (const s of found) {
      expect(s.pattern).toBe(NAME_PATTERN.source)
      expect(s.maxLength).toBe(NAME_MAX_LENGTH)
    }
  })
})
