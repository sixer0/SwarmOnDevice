// Swarm 1.3.7 row G-V5 V5-C (decision C129; findings verification/07_g_senior_review.md G4-4, G4-5, G4-8, G4-13,
// G4-16 and verification/10_g_walk_collection_rule.md G-13b-1, G-13b-2).
//
// - G4-5: `studio_data_check` reads register citations with the done gate's F4 parser, so the two accept the same
//   `data:` tokens, including a view whose purpose breaks the name rule or the 30-character cap (the gate refuses it).
// - G4-4: RAW_TABLE_ROWS_WARN has one definition (data-store/constants.ts); output-gate.ts reads it from there.
// - G-13b-1 / G4-16: the DATA_CHECK_NOT_CLEAN hint names rincian.documentId only when the refusal carries one.
// - G-13b-2: ANALYSIS_WITHOUT_QUERY says check runs do not count as analysis when the row has check runs (C114).
// - G4-13: the three row-done codes' data-unavailable clause never says "no reader"; the F4 token clause does.
// Run: bun test test/rel137-g-v5c
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { openSqlite } from "#sqlite"
import * as constants from "../../src/data-store/constants.ts"
import { dataCitationRef } from "../../src/mcp-host/data/check.ts"
import { nextCall } from "../../src/mcp-host/mission/next-call.ts"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import type { StoreError } from "../../src/store/errors.ts"
import { applyMigrations } from "../../src/store/migrations/index.ts"
import { pinBuiltinMissionTypes } from "../../src/store/mission/index.ts"
import * as gate from "../../src/store/mission/output-gate.ts"
import type { DataCheckRuns, DataEvidenceReader, DataRowInputs } from "../../src/store/mission/output-gate.ts"
import { dataEvidenceRef } from "../../src/store/mission/output-target.ts"

const HEX = "0123456789abcdef"

describe("G4-5: one data: token grammar for the check and the done gate", () => {
  const purpose30 = "a" + "b".repeat(29)
  const tokens = [
    `data:Q-0001#${HEX}`,
    `data:Q-9999#${HEX}`,
    `data:v_vendor_count#${HEX}`,
    `data:v_${purpose30}#${HEX}`,
    // refused by the gate (and so by the check now): purpose over 30 characters, double or trailing underscore,
    // leading digit, upper case, short or upper-case hex, wrong query width, missing hash.
    `data:v_${purpose30}c#${HEX}`,
    `data:v_cost__x#${HEX}`,
    `data:v_cost_#${HEX}`,
    `data:v_1cost#${HEX}`,
    `data:v_Cost#${HEX}`,
    "data:Q-0001#0123456789abcde",
    "data:Q-0001#0123456789ABCDEF",
    `data:Q-1#${HEX}`,
    `data:Q-00001#${HEX}`,
    "data:Q-0001",
    `data:x_vendor#${HEX}`,
    "SRC-013#p=4",
    // gate records that are not register citations: the check treats them as malformed citations.
    "data:import:I-000001",
    "data:upsert:U-000001",
  ]

  for (const t of tokens) {
    test(`agree on ${t}`, () => {
      const g = dataEvidenceRef(t)
      const c = dataCitationRef(t)
      if (g?.kind === "query") expect(c).toEqual({ ref: g.queryId, hex: g.hash })
      else if (g?.kind === "view") expect(c).toEqual({ ref: g.view, hex: g.hash })
      else expect(c).toBeNull()
    })
  }

  test("a view name the gate refuses is not a citation of the check (the old check pattern accepted these)", () => {
    const oldCheckPattern = /^data:(Q-[0-9]{4}|v_[a-z][a-z0-9_]*)#([0-9a-f]{16})$/
    for (const t of [`data:v_${purpose30}c#${HEX}`, `data:v_cost__x#${HEX}`, `data:v_cost_#${HEX}`]) {
      expect(oldCheckPattern.test(t)).toBe(true)
      expect(dataEvidenceRef(t)).toBeNull()
      expect(dataCitationRef(t)).toBeNull()
    }
  })

  test("check.ts holds no second copy of the token pattern", () => {
    const src = readFileSync(path.join(import.meta.dir, "../../src/mcp-host/data/check.ts"), "utf8")
    expect(src).not.toContain("DATA_CITATION_PATTERN")
    expect(src).toContain('from "../../store/mission/output-target.ts"')
  })
})

describe("G4-4: RAW_TABLE_ROWS_WARN has one definition", () => {
  test("constants.ts defines it; output-gate.ts imports it and no longer exports a copy", () => {
    expect(constants.RAW_TABLE_ROWS_WARN).toBe(20)
    expect("RAW_TABLE_ROWS_WARN" in gate).toBe(false)
    const src = readFileSync(path.join(import.meta.dir, "../../src/store/mission/output-gate.ts"), "utf8")
    expect(src).toContain('import { RAW_TABLE_ROWS_WARN } from "../../data-store/constants.ts"')
    expect(src).not.toMatch(/const RAW_TABLE_ROWS_WARN\s*=/)
  })

  test("constants.ts still imports nothing (the store-side read pulls in no data-store or host code)", () => {
    const src = readFileSync(path.join(import.meta.dir, "../../src/data-store/constants.ts"), "utf8")
    expect(src).not.toMatch(/^\s*import\s/m)
  })
})

// ── gate-level fixtures (a fake reader; the mission store schema for plannedUnderRules and the document lookup) ──

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-g-v5c-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
const M = "2026-11-24_g-v5c"
const DOC = "d".repeat(25)
let tick = 1_900_000_000_000
const clock = () => (tick += 1000)
let seq = 0

function openStore(): { db: SqliteDb; project: string } {
  const root = path.join(BASE, `s${++seq}`)
  const project = path.join(root, "project")
  mkdirSync(project, { recursive: true })
  const db = openSqlite(path.join(root, "datum-studio.sqlite"))
  applyMigrations(db, { release: "1.3.7", now: clock })
  pinBuiltinMissionTypes(db, clock(), () => {})
  db.exec("PRAGMA foreign_keys = OFF")
  db.run("INSERT INTO mission (id, title, type_id, type_version, owner, project_dir, time_created, time_updated) VALUES (?, 't', 'feature-release', 1, 'master-controller', ?, 1, 1)", [M, project])
  db.run(
    "INSERT INTO document (id, doc_number, doc_number_safe, number_source, title, type_code, classification, tier, template_id, current_revision_no, created_by, time_created, time_updated) VALUES (?, '001/GSP/KT/XI/2026', '001-GSP-KT-XI-2026', 'AGENT', 'Kajian', 'KT', 'TERBATAS', 'NOTA', 'tpl', 2, 'swarm', 1, 1)",
    [DOC],
  )
  return { db, project }
}

function addRow(db: SqliteDb, rowId: string, resources: string[]) {
  db.run(
    "INSERT INTO mission_row (mission_id, row_id, phase_id, kind, title, agent, model_tier, size, output, verification, note, resources, ord, time_created, time_updated) VALUES (?, ?, 'implementation', 'implementation', 't', 'analyst', 'thinker', 'S', 'o', 'v', '', ?, 1, 1, 1)",
    [M, rowId, JSON.stringify(resources)],
  )
  db.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, to_status, detail, time_created) VALUES (?, ?, 'controller', 'row-add', 'pending', ?, ?)", [M, rowId, JSON.stringify({ plan: 1 }), clock()])
}

function fakeReader(inputs: DataRowInputs, checks?: DataCheckRuns): DataEvidenceReader {
  return {
    facts: () => ({ state: "records", own: null, foreign: false }),
    hasDatabase: () => true,
    rowInputs: () => inputs,
    ...(checks ? { rowCheckRuns: () => checks } : {}),
  }
}

function refusal(db: SqliteDb, project: string, rowId: string, resources: string[], data: DataEvidenceReader): StoreError {
  const v = gate.rowDataAnalysis(db, { id: M, projectDir: project }, { id: rowId, kind: "implementation", resources: JSON.stringify(resources) }, 1000, [], data)
  if (v.ok) throw new Error("expected a refusal")
  return v.error
}

const NO_QUERY: DataRowInputs = { state: "records", imports: 0, upserts: 0, queryRuns: 0 }
const cleanRun = (rev: number, mismatch = 0) => ({ documentId: DOC, revisionNo: rev, dataValueMismatch: mismatch, dataRefUnknown: 0, ranAt: 5000 })

describe("G-13b-2: ANALYSIS_WITHOUT_QUERY after a studio_data_check run", () => {
  test("with check runs for the row: the message says they do not count as analysis (C114) and details carry checkRuns", () => {
    const { db, project } = openStore()
    addRow(db, "3", ["project-database:analyse"])
    const e = refusal(db, project, "3", ["project-database:analyse"], fakeReader(NO_QUERY, { state: "records", runs: [cleanRun(2)] }))
    expect(e.code).toBe("ANALYSIS_WITHOUT_QUERY")
    expect(e.message).toContain("studio_data_check runs")
    expect(e.message).toContain("do not count as analysis (C114)")
    expect(e.message).toContain("run studio_data_query with row: 3")
    expect(e.details).toEqual({ mission: M, row: "3", startedAt: 1000, queryRuns: 0, checkRuns: 1 })
    db.close()
  })

  test("without check runs (none recorded, or a reader without rowCheckRuns): the message is unchanged", () => {
    const { db, project } = openStore()
    addRow(db, "3", ["project-database:analyse"])
    for (const data of [fakeReader(NO_QUERY, { state: "records", runs: [] }), fakeReader(NO_QUERY), fakeReader(NO_QUERY, { state: "unavailable" })]) {
      const e = refusal(db, project, "3", ["project-database:analyse"], data)
      expect(e.message).toContain("but it ran no query; run studio_data_query")
      expect(e.message).not.toContain("C114")
      expect(e.details).toEqual({ mission: M, row: "3", startedAt: 1000, queryRuns: 0 })
    }
    db.close()
  })

  test("the ANALYSIS_WITHOUT_QUERY hint says check runs never count", () => {
    expect(nextCall("ANALYSIS_WITHOUT_QUERY")).toContain("studio_data_check runs never count as analysis (C114)")
  })
})

describe("G-13b-1 / G4-16: the DATA_CHECK_NOT_CLEAN hint follows the refusal's details", () => {
  test("no check run (checkRuns 0, no documentId): the hint does not point at rincian.documentId", () => {
    const { db, project } = openStore()
    addRow(db, "9", ["project-database:check"])
    const e = refusal(db, project, "9", ["project-database:check"], fakeReader(NO_QUERY, { state: "records", runs: [] }))
    expect(e.code).toBe("DATA_CHECK_NOT_CLEAN")
    expect(e.details).toEqual({ mission: M, row: "9", checkRuns: 0 })
    const hint = nextCall(e.code, "studio_mission_update_row", e.details as Record<string, unknown>)
    expect(hint).not.toContain("rincian.documentId")
    expect(hint).toContain("rincian has no documentId")
    expect(hint).toContain("documentId: <the Studio document this row checks")
    expect(hint).toContain("source conflicts never block")
    db.close()
  })

  test("a run with a mismatch (documentId given): the hint names rincian.documentId", () => {
    const { db, project } = openStore()
    addRow(db, "9", ["project-database:check"])
    const e = refusal(db, project, "9", ["project-database:check"], fakeReader(NO_QUERY, { state: "records", runs: [cleanRun(2, 1)] }))
    expect(e.code).toBe("DATA_CHECK_NOT_CLEAN")
    expect((e.details as Record<string, unknown>).documentId).toBe(DOC)
    const hint = nextCall(e.code, "studio_mission_update_row", e.details as Record<string, unknown>)
    expect(hint).toContain("on the current revision of rincian.documentId")
    expect(hint).not.toContain("rincian has no documentId")
    db.close()
  })

  test("without details, or details without row (tool-layer parity): the code's base hint stands", () => {
    for (const d of [undefined, {}, { cause: "data-unavailable" }]) {
      const hint = nextCall("DATA_CHECK_NOT_CLEAN", undefined, d)
      expect(hint).toContain("on the current revision of rincian.documentId")
    }
  })

  test("a fail-closed refusal (row, no documentId): the no-document hint follows the cause clause", () => {
    const hint = nextCall("DATA_CHECK_NOT_CLEAN", undefined, { mission: M, row: "9", cause: "data-unavailable" })
    expect(hint.startsWith("rincian.cause data-unavailable: ")).toBe(true)
    expect(hint).not.toContain("rincian.documentId")
  })

  test("a run on an old revision (documentId given): the hint names rincian.documentId", () => {
    const { db, project } = openStore()
    addRow(db, "9", ["project-database:check"])
    const e = refusal(db, project, "9", ["project-database:check"], fakeReader(NO_QUERY, { state: "records", runs: [cleanRun(1)] }))
    expect(nextCall(e.code, undefined, e.details as Record<string, unknown>)).toContain("rincian.documentId")
    db.close()
  })
})

describe("G4-13: the data-unavailable clauses", () => {
  for (const code of ["DATA_COLLECTION_NOT_STORED", "ANALYSIS_WITHOUT_QUERY", "DATA_CHECK_NOT_CLEAN"]) {
    test(`${code}: a read failure, never "no reader" (no reader turns the rule off)`, () => {
      const hint = nextCall(code, undefined, { cause: "data-unavailable" })
      expect(hint).toContain("fail closed")
      expect(hint).not.toContain("no reader")
    })
  }
  test("OUTPUT_MISSING data-unavailable (an F4 token) keeps the no-reader case: F4 fails closed without a reader", () => {
    expect(nextCall("OUTPUT_MISSING", undefined, { cause: "data-unavailable" })).toContain("or this host has no reader")
  })
  test("the row 68 doc block sits directly on NEXT_BY_REASON", () => {
    const src = readFileSync(path.join(import.meta.dir, "../../src/mcp-host/mission/next-call.ts"), "utf8")
    expect(src).toMatch(/reason gives the code's hint alone\. No clause tells the agent to answer or record as the person\.\n \*\/\nconst NEXT_BY_REASON/)
  })
})

describe("G4-8: the rowInputs doc says what the code does", () => {
  test("absent rowInputs = the rule is off (C129), and rowDataCollection agrees", () => {
    const src = readFileSync(path.join(import.meta.dir, "../../src/store/mission/output-gate.ts"), "utf8")
    expect(src).not.toContain("absent = `unavailable` (a marked collection row of a")
    expect(src).toContain("absent = the rule is off, as in a project without a")
    const { db, project } = openStore()
    addRow(db, "2", ["project-database:collect"])
    const noRowInputs: DataEvidenceReader = { facts: () => ({ state: "no-database" }), hasDatabase: () => true }
    expect(gate.rowDataCollection(db, { id: M, projectDir: project }, { id: "2", kind: "implementation", resources: JSON.stringify(["project-database:collect"]) }, 1000, [], noRowInputs)).toEqual({ ok: true, lines: [] })
    db.close()
  })
})
