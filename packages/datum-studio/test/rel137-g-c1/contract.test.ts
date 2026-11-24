// Swarm 1.3.7 group G row G-C1: the G code contract equals register revision 2.
// (a) Every code of register 2.1 is in DS/src/data-store/codes.ts exactly once, with its kind and owner, and nothing
//     else is (no DATA_PLACEMENT_PENDING, none of the three store codes of 2.2).
// (b) Every cap of register section 5 equals the constant in DS/src/data-store/constants.ts; values are parsed
//     from the register table, not retyped here.
// The register lives in the task docs, outside the release tree, so the test reads an in-tree verbatim copy of
// sections 2.1 and 5 (register_g_rev2_fixture.md) and, when the live register is reachable, checks the copy still
// equals it.
import { describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import * as C from "../../src/data-store/constants.ts"
import {
  ABBREVIATION_DECISION_REASONS,
  DATA_CODE_LIST,
  DATA_CODES,
  DATA_FINDING_CODES,
  DATA_REFUSAL_CODES,
  DataToolError,
  isDataCode,
  QUERY_UNAVAILABLE_REASONS,
} from "../../src/data-store/codes.ts"
import { DATA_HANDLER_OWNERS, DATA_HANDLERS, DataNotImplementedError, type DataToolContext } from "../../src/mcp-host/data/handlers.ts"
import { STORE_BUSY_TIMEOUT_MS } from "../../src/store/studio-store.ts"
import { STORE_ERROR_CODES } from "../../src/store/errors.ts"

const FIXTURE = readFileSync(join(import.meta.dir, "register_g_rev2_fixture.md"), "utf8")
const LIVE_REGISTER = join(import.meta.dir, "../../../../../../docs/2026-11-23_swarm_1_3_7_patch/masterplan/01_specs_g_register.md")
const CODES_SRC = readFileSync(join(import.meta.dir, "../../src/data-store/codes.ts"), "utf8")

/** Section 2.1 from its heading through the "Totals:" line. */
function section21(text: string): string {
  const start = text.indexOf("### 2.1 ")
  const totals = text.indexOf("\nTotals: ", start)
  expect(start).toBeGreaterThanOrEqual(0)
  expect(totals).toBeGreaterThan(start)
  return text.slice(start, text.indexOf("\n", totals + 1))
}

/** Section 5 from its heading through the last table line. */
function section5(text: string): string {
  const start = text.indexOf("## 5. Caps and constants")
  expect(start).toBeGreaterThanOrEqual(0)
  const lines = text.slice(start).split("\n")
  let end = 1
  while (end < lines.length && (lines[end] === "" || lines[end].startsWith("|"))) end++
  while (lines[end - 1] === "") end--
  return lines.slice(0, end).join("\n")
}

/** Table rows `| # | ...` split on unescaped pipes. */
function rows(section: string): string[][] {
  return section
    .split("\n")
    .filter((l) => /^\| \d+ \|/.test(l))
    .map((l) =>
      l
        .slice(2, -2)
        .split(/ (?<!\\)\| /)
        .map((c) => c.trim()),
    )
}

const UNIT: Record<string, number> = { KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3, ms: 1, s: 1000, B: 1 }

/** Numbers of a value cell, register style ("5 000", "0.5", "512 KiB", "60 s"), units applied (time in ms). */
function nums(cell: string): number[] {
  const out: number[] = []
  const re = /(?<![A-Za-z0-9_.])(\d{1,3}(?: \d{3})+|\d+(?:\.\d+)?)(?:\s*(KiB|MiB|GiB|ms|s|B)\b)?/g
  for (const m of cell.matchAll(re)) out.push(Number(m[1].replace(/ /g, "")) * (m[2] ? UNIT[m[2]] : 1))
  return out
}

describe("G-C1 (a): register 2.1 codes", () => {
  const table = rows(section21(FIXTURE))

  test("the in-tree copy equals the live register (when reachable)", () => {
    if (!existsSync(LIVE_REGISTER)) return
    const live = readFileSync(LIVE_REGISTER, "utf8")
    expect(section21(FIXTURE)).toBe(section21(live))
    expect(section5(FIXTURE)).toBe(section5(live))
  })

  test("48 rows, numbered 1-48, 41 refusals and 7 findings", () => {
    expect(table.length).toBe(48)
    expect(table.map((r) => Number(r[0]))).toEqual(Array.from({ length: 48 }, (_, i) => i + 1))
    expect(table.filter((r) => r[2] === "R").length).toBe(41)
    expect(table.filter((r) => r[2] === "F").length).toBe(7)
  })

  test("every register code is in the contract exactly once, in register order, with its kind and owner", () => {
    const registerCodes = table.map((r) => /^`([A-Z][A-Z0-9_]+)`/.exec(r[1])![1])
    expect(new Set(registerCodes).size).toBe(48)
    expect(DATA_CODE_LIST as string[]).toEqual(registerCodes)
    for (const r of table) {
      const code = /^`([A-Z][A-Z0-9_]+)`/.exec(r[1])![1]
      expect(isDataCode(code)).toBe(true)
      // the key appears once in the module source (no second definition, no alias)
      expect(CODES_SRC.match(new RegExp(`^\\s+${code}: \\{`, "gm"))?.length).toBe(1)
      const entry = DATA_CODES[code as keyof typeof DATA_CODES]
      expect(entry.kind as string).toBe(r[2])
      expect(entry.owner as string).toBe(/^G-[A-Za-z0-9]+/.exec(r[3])![0])
    }
    expect(DATA_REFUSAL_CODES.length).toBe(41)
    expect(DATA_FINDING_CODES.length).toBe(7)
  })

  test("removed and store-owned codes are not in the contract; store/errors.ts holds none of the 48", () => {
    for (const c of ["DATA_PLACEMENT_PENDING", "DATA_COLLECTION_NOT_STORED", "ANALYSIS_WITHOUT_QUERY", "DATA_CHECK_NOT_CLEAN"]) {
      expect(isDataCode(c)).toBe(false)
    }
    const store = new Set<string>(STORE_ERROR_CODES as readonly string[])
    for (const c of DATA_CODE_LIST) expect(store.has(c)).toBe(false)
  })

  test("details.reason lists equal the register text", () => {
    const reasonsOf = (code: string) => {
      const row = table.find((r) => r[1].startsWith(`\`${code}\``))!
      return /details\.reason `([^`]+)`/
        .exec(row[1])![1]
        .split("\\|")
        .map((s) => s.trim())
    }
    expect([...ABBREVIATION_DECISION_REASONS] as string[]).toEqual(reasonsOf("DATA_ABBREVIATION_DECISION"))
    expect([...QUERY_UNAVAILABLE_REASONS] as string[]).toEqual(reasonsOf("DATA_QUERY_UNAVAILABLE"))
  })

  test("DataToolError carries a refusal code and details", () => {
    const e = new DataToolError("DATA_BUSY", "busy", { file: "project.sqlite" })
    expect(e.code).toBe("DATA_BUSY")
    expect(e.details).toEqual({ file: "project.sqlite" })
    expect(e).toBeInstanceOf(Error)
  })
})

describe("G-C1 (b): register section 5 caps", () => {
  const table = rows(section5(FIXTURE))
  const value = (n: number) => table.find((r) => Number(r[0]) === n)![2]

  test("50 rows, numbered 1-50", () => {
    expect(table.map((r) => Number(r[0]))).toEqual(Array.from({ length: 50 }, (_, i) => i + 1))
  })

  // register row -> constants in the order their numbers appear in the value cell
  const NUMERIC: Record<number, number[]> = {
    5: [C.DATA_BACKUPS_KEPT],
    6: [C.DATA_LIMIT_ATTACH],
    7: [C.QUERY_TIMEOUT_MS],
    8: [C.QUERY_GRACE_MS],
    9: [C.QUERY_QUEUE_MAX],
    10: [C.QUERY_RESTARTS_MAX, C.QUERY_RESTARTS_WINDOW_MS],
    11: [C.QUERY_ROWS_DEFAULT, C.QUERY_ROWS_MAX],
    12: [C.QUERY_HASH_ROWS_MAX],
    13: [C.QUERY_RESULT_TEXT_MAX_BYTES, C.QUERY_RESULT_TEXT_MAX_BYTES],
    14: [C.QUERY_CELL_TEXT_MAX_BYTES, C.QUERY_CELL_TEXT_MAX_BYTES],
    15: [C.QUERY_SQL_MAX_CHARS],
    16: [C.QUERY_PARAMS_MAX],
    17: [C.SCAN_ROOTS_MAX],
    18: [C.INVENTORY_MAX_FILES, C.INVENTORY_MAX_BYTES, C.INVENTORY_MAX_MS],
    19: [C.IMPORT_FILE_MAX_BYTES, C.IMPORT_ROWS_MAX, C.IMPORT_COLUMNS_MAX, C.IMPORT_CELL_MAX_BYTES],
    20: [C.XLSX_UNCOMPRESSED_MAX_BYTES, C.XLSX_RATIO_MAX],
    22: [C.CONCEPT_REGISTER_MAX],
    23: [C.CONCEPT_DESCRIPTION_MIN, C.CONCEPT_DESCRIPTION_MAX],
    24: [C.CONCEPT_SYNONYMS_MAX],
    25: [C.DISTINCT_REASON_MIN],
    26: [C.CONCEPT_MAP_MAX],
    27: [C.GUARD_JACCARD_MIN, C.GUARD_EDIT_DISTANCE_MAX, C.GUARD_DESCRIPTION_OVERLAP_MIN],
    28: [C.GUARD_CANDIDATES_MAX],
    29: [C.MAP_TYPE_SAMPLE],
    30: [C.ABBREVIATION_PER_CALL_MAX],
    31: [C.ABBREVIATION_MAX_PER_PROJECT],
    32: [C.MIGRATION_STEPS_MAX],
    33: [C.NATURAL_KEY_MIN, C.NATURAL_KEY_MAX],
    34: [C.PROMOTE_MIN_SOURCES],
    35: [C.ADD_INDEX_COLUMNS_MAX],
    36: [C.UPSERT_RECORDS_MAX],
    37: [C.UPSERT_BATCH_ROWS, C.UPSERT_CALL_MAX_MS],
    39: [C.RESULT_SHA_PREFIX_HEX],
    40: [C.GLOSSARY_SYNONYM_PLACES_MAX],
    41: [C.ENTITY_ROW_ID_MAX],
    42: [C.SOURCE_REF_MAX],
    43: [C.MC_SUMMARY_BUDGET_MS],
    44: [C.DATA_HANDLE_IDLE_MS],
    45: [C.CARRY_MAX_FILES],
    46: [C.CARRY_MAX_BYTES, C.CARRY_MAX_BYTES],
    47: [C.CARRY_QUIET_ATTEMPTS],
    48: [C.CARRY_QUIET_WAIT_MS],
    49: [C.RAW_TABLE_ROWS_WARN],
    50: [C.RAW_TABLE_READ_MAX_BYTES],
  }

  for (const [n, expected] of Object.entries(NUMERIC)) {
    test(`row ${n}: numbers of the register value equal the constants`, () => {
      expect(nums(value(Number(n)))).toEqual(expected)
    })
  }

  test("row 1: application_id", () => {
    expect(nums(value(1))[0]).toBe(C.DATA_APPLICATION_ID)
    expect(value(1)).toContain(`0x${C.DATA_APPLICATION_ID.toString(16).toUpperCase()}`)
  })

  test("row 2: busy_timeout equals the register and STORE_BUSY_TIMEOUT_MS", () => {
    expect(nums(value(2))[0]).toBe(C.DATA_BUSY_TIMEOUT_MS)
    expect(C.DATA_BUSY_TIMEOUT_MS).toBe(STORE_BUSY_TIMEOUT_MS)
  })

  test("row 3: pragmas", () => {
    const v = value(3)
    expect(v).toContain(`must return \`${C.DATA_PRAGMAS.journalMode}\``)
    expect(v).toContain(`\`synchronous = ${C.DATA_PRAGMAS.synchronous}\``)
    expect(v).toContain(`\`foreign_keys = ${C.DATA_PRAGMAS.foreignKeys ? "ON" : "OFF"}\``)
    expect(v).toContain(`\`trusted_schema = ${C.DATA_PRAGMAS.trustedSchema ? "ON" : "OFF"}\``)
    expect(v).toContain(`defensive ${C.DATA_PRAGMAS.defensive ? "on" : "off"}`)
  })

  test("row 4: checkpoint mode", () => {
    expect(value(4)).toContain(`\`wal_checkpoint(${C.DATA_CHECKPOINT_MODE})\``)
  })

  test("row 18: links are never followed", () => {
    expect(value(18)).toContain("no links")
    expect(C.INVENTORY_FOLLOW_LINKS).toBe(false)
  })

  test("row 21: formats, encodings, header row, table index base", () => {
    const v = value(21)
    expect(v).toContain(`\`${C.IMPORT_FORMATS.join("\\|")}\``)
    expect(v).toContain(C.IMPORT_ENCODINGS.map((e) => `\`${e}\``).join(", "))
    expect(v).toContain(`\`headerRow\` ${C.IMPORT_HEADER_ROW_DEFAULT}`)
    expect(v).toContain(`\`tableIndex\` ${C.IMPORT_TABLE_INDEX_BASE}-based`)
  })

  test("row 38: conflict finding severity", () => {
    expect(value(38)).toBe(`\`${C.CONFLICT_FINDING_SEVERITY}\``)
  })

  test("every section 5 row is checked", () => {
    const checked = new Set([...Object.keys(NUMERIC).map(Number), 1, 2, 3, 4, 18, 21, 38])
    expect([...checked].sort((a, b) => a - b)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1))
  })
})

describe("G-C1 (c): tools and handler stubs", () => {
  test("7 data tools in the missions toolset, one stub each, owners from register section 1", () => {
    expect(C.DATA_TOOL_NAMES.length).toBe(7)
    expect(C.DATA_TOOLSET).toBe("missions")
    expect(Object.keys(DATA_HANDLERS)).toEqual([...C.DATA_TOOL_NAMES])
    expect(DATA_HANDLER_OWNERS).toEqual({
      studio_data_open: "G-1c",
      studio_data_import: "G-3a",
      studio_data_concept: "G-2c",
      studio_data_migrate: "G-4a",
      studio_data_upsert: "G-5a",
      studio_data_query: "G-6c",
      studio_data_check: "G-8",
    })
  })

  test("every stub throws DataNotImplementedError naming its owner", async () => {
    const ctx = { tool: "studio_data_open", session: {}, log: () => {}, correlationId: "t" } as unknown as DataToolContext
    for (const tool of C.DATA_TOOL_NAMES) {
      const run = (DATA_HANDLERS[tool] as (i: unknown, c: DataToolContext) => Promise<unknown>)({ mission: "m" }, ctx)
      await expect(run).rejects.toBeInstanceOf(DataNotImplementedError)
      await expect(run).rejects.toThrow(DATA_HANDLER_OWNERS[tool])
    }
  })
})
