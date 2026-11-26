// Swarm 1.3.7 group G row G-C1: the G code contract equals register revision 3 (G-V5 V5-G refreshed it from revision 2,
// senior finding G4-1).
// (a) Every code of register 2.1 is in DS/src/data-store/codes.ts exactly once, with its kind and owner, and nothing
//     else is (no DATA_PLACEMENT_PENDING, none of the three store codes of 2.2).
// (b) Every cap of register section 5 equals the constant in DS/src/data-store/constants.ts (rows 53-54: the module
//     constants of query-process.ts and query-guard.ts); values are parsed from the register table, not retyped here.
// (d) Register 3.1 names the 19 fixed tables in `DATA_FIXED_TABLES` order, and each row's column list equals the
//     columns D0001 creates; register 4's release abbreviation list equals `RELEASE_ABBREVIATIONS`.
// The register lives in the task docs, outside the release tree, so the test reads an in-tree verbatim copy of
// sections 2.1, 3.1, 4 and 5 (register_g_rev2_fixture.md, revision 3 despite its name) and, when the live register is
// reachable, checks the copy still equals it.
import { describe, expect, test } from "bun:test"
import { Database } from "bun:sqlite"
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
import { STORE_BUSY_TIMEOUT_MS } from "../../src/store/studio-store.ts"
import { D0001_SQL, DATA_FIXED_TABLES } from "../../src/data-store/d0001-data-init.ts"
import { RELEASE_ABBREVIATIONS } from "../../src/data-store/names.ts"
import { QUERY_CONNECTION_LIMITS } from "../../src/data-store/query-guard.ts"
import { QUERY_HASH_INPUT_MAX_BYTES } from "../../src/data-store/query-process.ts"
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

/** From `heading` up to (not including) the next level-2 or level-3 heading, trailing blank lines dropped. */
function untilNextHeading(text: string, heading: string): string {
  const start = text.indexOf(heading)
  expect(start).toBeGreaterThanOrEqual(0)
  const next = /\n#{2,3} /.exec(text.slice(start + 1))
  return (next ? text.slice(start, start + 1 + next.index) : text.slice(start)).trimEnd()
}
const section31 = (text: string) => untilNextHeading(text, "### 3.1 ")
const section4 = (text: string) => untilNextHeading(text, "## 4. ")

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
    expect(section31(FIXTURE)).toBe(section31(live))
    expect(section4(FIXTURE)).toBe(section4(live))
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
    // 1.3.8 pin P-14: row 49 DATA_BACKFILL_RECORD_INVALID (N-06) follows the 48 register codes
    // 1.3.9 row 98 (pin_debt row 58): DATA_BACKFILL_PERSON_ONLY appended after it (refusal codes 42 -> 43).
    expect(DATA_CODE_LIST as string[]).toEqual([...registerCodes, "DATA_BACKFILL_RECORD_INVALID", "DATA_BACKFILL_PERSON_ONLY"])
    for (const r of table) {
      const code = /^`([A-Z][A-Z0-9_]+)`/.exec(r[1])![1]
      expect(isDataCode(code)).toBe(true)
      // the key appears once in the module source (no second definition, no alias)
      expect(CODES_SRC.match(new RegExp(`^\\s+${code}: \\{`, "gm"))?.length).toBe(1)
      const entry = DATA_CODES[code as keyof typeof DATA_CODES]
      expect(entry.kind as string).toBe(r[2])
      expect(entry.owner as string).toBe(/^G-[A-Za-z0-9]+/.exec(r[3])![0])
    }
    expect(DATA_REFUSAL_CODES.length).toBe(43) // 41 + N-06 + 1.3.9 row 98: DATA_BACKFILL_PERSON_ONLY (pin_debt row 58)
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

  test("54 rows, numbered 1-54", () => {
    expect(table.map((r) => Number(r[0]))).toEqual(Array.from({ length: 54 }, (_, i) => i + 1))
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
    // revision 3 (C99, C104, C129, C130)
    51: [C.XLSX_TAG_MAX_CHARS],
    52: [C.IMPORT_TIME_BUDGET_MS],
    53: [QUERY_HASH_INPUT_MAX_BYTES, QUERY_HASH_INPUT_MAX_BYTES],
    54: [QUERY_CONNECTION_LIMITS.length, QUERY_CONNECTION_LIMITS.sqlLength, QUERY_CONNECTION_LIMITS.exprDepth, QUERY_CONNECTION_LIMITS.compoundSelect],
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

  test("rows 51-54 name the constants verbatim; QUERY_CONNECTION_LIMITS keys in register order", () => {
    expect(table.find((r) => Number(r[0]) === 51)![1]).toBe("`XLSX_TAG_MAX_CHARS`")
    expect(table.find((r) => Number(r[0]) === 52)![1]).toBe("`IMPORT_TIME_BUDGET_MS`")
    expect(table.find((r) => Number(r[0]) === 53)![1]).toBe("`QUERY_HASH_INPUT_MAX_BYTES`")
    expect(table.find((r) => Number(r[0]) === 54)![1]).toBe("`QUERY_CONNECTION_LIMITS`")
    expect([...value(54).matchAll(/`([a-zA-Z]+)`/g)].map((m) => m[1])).toEqual(Object.keys(QUERY_CONNECTION_LIMITS))
  })

  test("every section 5 row is checked", () => {
    const checked = new Set([...Object.keys(NUMERIC).map(Number), 1, 2, 3, 4, 18, 21, 38])
    expect([...checked].sort((a, b) => a - b)).toEqual(Array.from({ length: 54 }, (_, i) => i + 1))
  })
})

describe("G-C1 (c): tools", () => {
  // 1.3.7 G-V5E (G4-3): the stub table and its owner map were scaffolding until G-9a; the extension now registers the
  // real handlers (rel137-g-9a), so only the tool list is pinned here.
  test("7 data tools in the missions toolset", () => {
    expect(C.DATA_TOOL_NAMES.length).toBe(7)
    expect(C.DATA_TOOLSET).toBe("missions")
  })
})

describe("G-C1 (d): register 3.1 fixed tables and 4 release abbreviations (revision 3)", () => {
  const table = rows(section31(FIXTURE))
  const tableName = (r: string[]) => /^`([a-z_]+)`$/.exec(r[1])![1]

  test("19 rows, numbered 1-19, in DATA_FIXED_TABLES order", () => {
    expect(table.map((r) => Number(r[0]))).toEqual(Array.from({ length: 19 }, (_, i) => i + 1))
    expect(table.map(tableName)).toEqual([...DATA_FIXED_TABLES])
  })

  test("each row's column list equals the columns D0001 creates (values in the list are D0001 CHECK literals)", () => {
    const db = new Database(":memory:")
    try {
      db.exec(D0001_SQL)
      for (const r of table) {
        const name = tableName(r)
        const columns = (db.query(`PRAGMA table_info("${name}")`).all() as { name: string }[]).map((c) => c.name)
        // name prefixes such as `ent_` describe values, not columns
        const tokens = [...r[3].matchAll(/`([a-z][a-z0-9_]*)`/g)].map((m) => m[1]).filter((t) => !t.endsWith("_"))
        // every column is listed
        for (const c of columns) expect({ table: name, column: c, listed: tokens.includes(c) }).toEqual({ table: name, column: c, listed: true })
        // every other listed token is a CHECK literal of D0001 or a fixed table name (FK target)
        for (const t of tokens.filter((t) => !columns.includes(t))) {
          const known = D0001_SQL.includes(`'${t}'`) || (DATA_FIXED_TABLES as readonly string[]).includes(t)
          expect({ table: name, token: t, known }).toEqual({ table: name, token: t, known: true })
        }
      }
    } finally {
      db.close()
    }
  })

  test("release abbreviation list equals RELEASE_ABBREVIATIONS (36, register order)", () => {
    const row = section4(FIXTURE)
      .split("\n")
      .find((l) => l.startsWith("| release abbreviation list |"))!
    const list = /\| `([a-z, ]+)` \((\d+):/.exec(row)!
    expect(list[1].split(", ")).toEqual([...RELEASE_ABBREVIATIONS])
    expect(Number(list[2])).toBe(RELEASE_ABBREVIATIONS.length)
    expect(RELEASE_ABBREVIATIONS.length).toBe(36)
  })
})
