// Swarm 1.3.7 group G row G-14b (U16, U17; collection delta 3.2; register G rev 2 sections 2.2, 6; C86 D-1).
//
// F4 `data:` output tokens at the row done gate: the parser form (output-target.ts), the evidence check
// (output-gate.ts rowOutputEvidence), the data-store reader (data-store/data-evidence.ts) over a real migrated project
// database, and the store wiring (SqliteStudioStore -> MissionStore host member `dataEvidence`).
//
// Named negatives (F4 evidence spoofing; written first and shown failing before the gate branch, see
// implementation/g_14b_data_evidence.md):
//   g14b_f4_foreign_record_refused, g14b_f4_missing_record_refused, g14b_f4_stale_record_refused,
//   g14b_f4_no_reader_fails_closed, g14b_f4_foreign_file_fails_closed.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import { StoreError } from "../../src/store/errors.ts"
import { applyMigrations } from "../../src/store/migrations/index.ts"
import { pinBuiltinMissionTypes } from "../../src/store/mission/index.ts"
import { DATA_EVIDENCE_CAUSES, evidenceTargetOf, rowOutputEvidence, type DataEvidenceReader, type EvidenceTarget, type OutputEvidence } from "../../src/store/mission/output-gate.ts"
import { dataEvidenceRef, parseRowOutput, PROJECT_DATABASE_MARKERS, projectDatabaseRoles } from "../../src/store/mission/output-target.ts"
import { planIssues, type PlanInput } from "../../src/store/mission/plan-validate.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { resolveDataPath } from "../../src/data-store/data-path.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import { ProjectDataEvidence, projectDataFile } from "../../src/data-store/data-evidence.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { StoreTx } from "../../src/store/types.ts"
import type { MissionWriteOptions, RowPatch } from "../../src/store/mission/types.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-g14b-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
const M = "2026-11-24_g14b-evidence"
const OTHER = "2026-11-24_g14b-other"
let tick = 1_900_000_000_000
const clock = () => (tick += 1000)
const iso = (ms: number) => new Date(ms).toISOString()
const HASH = "3f9a0c1b2d4e5f60" + "7".repeat(48)
const HEX = HASH.slice(0, 16)

let seq = 0
/** A migrated Studio store with missions M and OTHER on one project folder, and that folder (no database yet). */
function openStore(): { db: SqliteDb; project: string; root: string } {
  const root = path.join(BASE, `s${++seq}`)
  const project = path.join(root, "project")
  mkdirSync(project, { recursive: true })
  const db = openSqlite(path.join(root, "datum-studio.sqlite"))
  applyMigrations(db, { release: "1.3.7", now: clock })
  pinBuiltinMissionTypes(db, clock(), () => {})
  db.exec("PRAGMA foreign_keys = OFF")
  for (const id of [M, OTHER]) db.run("INSERT INTO mission (id, title, type_id, type_version, owner, project_dir, time_created, time_updated) VALUES (?, 't', 'feature-release', 1, 'master-controller', ?, 1, 1)", [id, project])
  return { db, project, root }
}

function addRow(db: SqliteDb, rowId: string, opts: { plan?: boolean; kind?: string } = {}) {
  db.run(
    "INSERT INTO mission_row (mission_id, row_id, phase_id, kind, title, agent, model_tier, size, output, verification, note, ord, time_created, time_updated) VALUES (?, ?, 'implementation', ?, 't', 'data-collector', 'thinker', 'S', 'o', 'v', '', 1, 1, 1)",
    [M, rowId, opts.kind ?? "implementation"],
  )
  db.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, to_status, detail, time_created) VALUES (?, ?, 'controller', 'row-add', 'pending', ?, ?)", [M, rowId, opts.plan === false ? null : JSON.stringify({ plan: 1 }), clock()])
}

function start(db: SqliteDb, rowId: string, at: number) {
  db.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, from_status, to_status, time_created) VALUES (?, ?, 'controller', 'row-status', 'pending', 'running', ?)", [M, rowId, at])
}

interface Fixture {
  imports?: { id: string; mission: string; row: string; at: number }[]
  upserts?: { id: string; mission: string; row: string; at: number }[]
  runs?: { id: string; query?: string; view?: string; hash?: string; mission: string; row: string; at: number }[]
}

/** Create `<project>/docs/00_register/data/project.sqlite` through G-1a/G-1b and write the meta records. */
function dataFile(project: string, root: string, f: Fixture = {}): string {
  const p = resolveDataPath(project, root)
  const r = openDataFile(p, { create: true })
  if ("missing" in r) throw new Error("fixture: data file not created")
  const db = r.db
  try {
    applySystemMigrations(db, { release: "1.3.7", now: clock })
    db.exec("PRAGMA foreign_keys = OFF")
    for (const x of f.imports ?? []) db.run("INSERT INTO meta_import (id, source, dataset, file_sha256, rows, mission, mission_row, created_at) VALUES (?, 'SRC-1', 'ds', ?, 3, ?, ?, ?)", [x.id, HASH, x.mission, x.row, iso(x.at)])
    for (const x of f.upserts ?? []) db.run("INSERT INTO meta_upsert (id, entity, inserted, mission, mission_row, created_at) VALUES (?, 'vendor', 2, ?, ?, ?)", [x.id, x.mission, x.row, iso(x.at)])
    for (const x of f.runs ?? [])
      db.run("INSERT INTO meta_query_run (id, query_id, view, sql_sha256, result_sha256, row_count, mission, mission_row, ran_at) VALUES (?, ?, ?, ?, ?, 4, ?, ?, ?)", [x.id, x.query ?? null, x.view ?? null, HASH, x.hash ?? HASH, x.mission, x.row, iso(x.at)])
  } finally {
    db.close()
  }
  return p.file
}

const reader = new ProjectDataEvidence()
const targets = (output: string) =>
  parseRowOutput(output, M, "1")
    .map(evidenceTargetOf)
    .filter((t): t is EvidenceTarget => t !== null)
/** `data`: the reader handed to the gate; "absent" passes undefined (a host without the member). */
const judge = (db: SqliteDb, project: string | null, rowId: string, startAt: number, output: string, data: DataEvidenceReader | null | "absent" = reader) =>
  rowOutputEvidence(db, { id: M, projectDir: project }, { id: rowId, kind: "implementation" }, startAt, startAt + 60_000, targets(output), data === "absent" ? undefined : data)
const refused = (r: OutputEvidence) => (r.ok ? null : { code: r.error.code, details: r.error.details })

// ── parser ───────────────────────────────────────────────────────────────────────────────────────────────────────

describe("G-14b F4 form in the row-output parser", () => {
  test("the four register shapes parse as F4 data targets", () => {
    const out = parseRowOutput(`data:import:I-000012, data:upsert:U-000034; data:Q-0007#${HEX} data:v_price_by_vendor#${HEX}.`, M, "1")
    expect(out.map((t) => [t.form, t.kind, t.data])).toEqual([
      ["F4", "data", { kind: "import", id: "I-000012" }],
      ["F4", "data", { kind: "upsert", id: "U-000034" }],
      ["F4", "data", { kind: "query", queryId: "Q-0007", hash: HEX }],
      ["F4", "data", { kind: "view", view: "v_price_by_vendor", hash: HEX }],
    ])
  })

  test("malformed data: tokens are not targets", () => {
    for (const bad of [
      "data:import:I-12345",
      "data:import:I-0000123",
      "data:upsert:I-000001",
      "data:Q-007#" + HEX,
      "data:Q-0007#" + HEX.slice(0, 15),
      "data:Q-0007#" + HEX + "0",
      "data:Q-0007#" + HEX.toUpperCase(),
      "data:Q-0007",
      "data:v_#" + HEX,
      "data:v_Price#" + HEX,
      "data:v_a__b#" + HEX,
      `data:v_${"a".repeat(31)}#${HEX}`,
      "data:R-000001",
      "data:",
      "DATA:import:I-000001",
    ])
      expect(dataEvidenceRef(bad)).toBeNull()
    expect(dataEvidenceRef(`data:v_${"a".repeat(30)}#${HEX}`)).toEqual({ kind: "view", view: `v_${"a".repeat(30)}`, hash: HEX })
  })

  test("F4 sits beside the F1-F3 forms without changing them", () => {
    const out = parseRowOutput(`docs/${M}/02_research/a.md data:import:I-000001 row-1-memo`, M, "1")
    expect(out.map((t) => t.form)).toEqual(["F1", "F4", "F2"])
  })

  test("PV-09 accepts an output that names only F4 tokens", () => {
    const input = (output: string): PlanInput => ({
      type: { phases: [{ id: "implementation", order: 1 }] },
      mission: { id: M, projectDir: "/x/project" },
      rows: [{ id: "1", phase: "implementation", kind: "implementation", title: "Collect", agent: "data-collector", status: "pending", output }],
      deps: [],
      subject: new Set(["1"]),
      defaulted: new Set<string>(),
      mode: "add",
    })
    expect(planIssues(input("data:import:I-000001")).filter((i) => i.rule === "PV-09")).toEqual([])
    expect(planIssues(input("vendor list")).filter((i) => i.rule === "PV-09")).toHaveLength(1)
  })

  test("row markers: exact entries of the resources list or its JSON text", () => {
    expect(PROJECT_DATABASE_MARKERS).toEqual({ collect: "project-database:collect", analyse: "project-database:analyse", check: "project-database:check" })
    expect([...projectDatabaseRoles(["project-database:collect", " project-database:check "])].sort()).toEqual(["check", "collect"])
    expect([...projectDatabaseRoles(JSON.stringify(["lock:x", "project-database:analyse"]))]).toEqual(["analyse"])
    expect(projectDatabaseRoles(["project-database:collect-later", "project-database", "Project-Database:collect"]).size).toBe(0)
    expect(projectDatabaseRoles("not json").size).toBe(0)
    expect(projectDatabaseRoles(null).size).toBe(0)
  })
})

// ── named negatives ──────────────────────────────────────────────────────────────────────────────────────────────

describe("G-14b named negatives (F4 evidence spoofing, fail closed)", () => {
  test("g14b_f4_foreign_record_refused: a record of another mission or row closes nothing, however fresh", () => {
    const { db, project, root } = openStore()
    addRow(db, "1")
    const startAt = clock()
    start(db, "1", startAt)
    dataFile(project, root, {
      imports: [{ id: "I-000001", mission: OTHER, row: "1", at: startAt + 5000 }],
      upserts: [{ id: "U-000001", mission: M, row: "2", at: startAt + 5000 }],
      runs: [{ id: "R-000001", query: "Q-0001", mission: OTHER, row: "1", at: startAt + 5000 }],
    })
    for (const token of ["data:import:I-000001", "data:upsert:U-000001", `data:Q-0001#${HEX}`])
      expect(refused(judge(db, project, "1", startAt, token))).toEqual({ code: "OUTPUT_MISSING", details: { row: "1", evidence: token, cause: "data-foreign" } })
  })

  test("g14b_f4_missing_record_refused: an unknown record, a wrong hash, or no database at all", () => {
    const { db, project, root } = openStore()
    addRow(db, "1")
    const startAt = clock()
    start(db, "1", startAt)
    const token = "data:import:I-000009"
    expect(refused(judge(db, project, "1", startAt, token))).toEqual({ code: "OUTPUT_MISSING", details: { row: "1", evidence: token, cause: "data-record" } })
    expect(refused(judge(db, null, "1", startAt, token))).toMatchObject({ code: "OUTPUT_MISSING", details: { cause: "data-record" } })
    dataFile(project, root, { runs: [{ id: "R-000001", query: "Q-0001", mission: M, row: "1", at: startAt + 5000 }] })
    expect(refused(judge(db, project, "1", startAt, token))).toMatchObject({ code: "OUTPUT_MISSING", details: { cause: "data-record" } })
    const wrongHash = `data:Q-0001#${"0".repeat(16)}`
    expect(refused(judge(db, project, "1", startAt, wrongHash))).toEqual({ code: "OUTPUT_MISSING", details: { row: "1", evidence: wrongHash, cause: "data-record" } })
    expect(refused(judge(db, project, "1", startAt, `data:v_price#${HEX}`))).toMatchObject({ code: "OUTPUT_MISSING", details: { cause: "data-record" } })
  })

  test("g14b_f4_stale_record_refused: this row's record from before its latest move to running", () => {
    const { db, project, root } = openStore()
    addRow(db, "1")
    const startAt = clock()
    start(db, "1", startAt)
    dataFile(project, root, {
      imports: [{ id: "I-000001", mission: M, row: "1", at: startAt - 5000 }],
      runs: [{ id: "R-000001", view: "v_price", mission: M, row: "1", at: startAt - 1 }],
    })
    expect(refused(judge(db, project, "1", startAt, "data:import:I-000001"))).toEqual({
      code: "OUTPUT_STALE",
      details: { row: "1", evidence: "data:import:I-000001", recordedAt: startAt - 5000, startedAt: startAt },
    })
    expect(refused(judge(db, project, "1", startAt, `data:v_price#${HEX}`))).toMatchObject({ code: "OUTPUT_STALE", details: { recordedAt: startAt - 1 } })
  })

  test("g14b_f4_no_reader_fails_closed: without the host member every F4 token is refused data-unavailable", () => {
    const { db, project, root } = openStore()
    addRow(db, "1")
    const startAt = clock()
    start(db, "1", startAt)
    dataFile(project, root, { imports: [{ id: "I-000001", mission: M, row: "1", at: startAt + 5000 }] })
    expect(judge(db, project, "1", startAt, "data:import:I-000001").ok).toBe(true)
    expect(refused(judge(db, project, "1", startAt, "data:import:I-000001", "absent"))).toEqual({
      code: "OUTPUT_MISSING",
      details: { row: "1", evidence: "data:import:I-000001", cause: "data-unavailable" },
    })
    expect(refused(judge(db, project, "1", startAt, "data:import:I-000001", null))).toMatchObject({ details: { cause: "data-unavailable" } })
  })

  test("g14b_f4_foreign_file_fails_closed: a foreign SQLite file or a reader error refuses; a linked file is no database", () => {
    const { db, project, root } = openStore()
    addRow(db, "1")
    const startAt = clock()
    start(db, "1", startAt)
    // A plain SQLite file with the right path but not this project's (application_id 0), holding a matching record.
    const dir = path.join(project, "docs", "00_register", "data")
    mkdirSync(dir, { recursive: true })
    const foreign = openSqlite(path.join(dir, "project.sqlite"))
    foreign.exec("CREATE TABLE meta_import (id TEXT PRIMARY KEY, mission TEXT, mission_row TEXT, created_at TEXT)")
    foreign.run("INSERT INTO meta_import VALUES ('I-000001', ?, '1', ?)", [M, iso(startAt + 5000)])
    foreign.close()
    expect(refused(judge(db, project, "1", startAt, "data:import:I-000001"))).toMatchObject({ code: "OUTPUT_MISSING", details: { cause: "data-unavailable" } })
    // A reader whose open throws.
    const broken = new ProjectDataEvidence({
      openDb: () => {
        throw new Error("boom")
      },
    })
    rmSync(dir, { recursive: true })
    dataFile(project, root, { imports: [{ id: "I-000001", mission: M, row: "1", at: startAt + 5000 }] })
    expect(refused(judge(db, project, "1", startAt, "data:import:I-000001", broken))).toMatchObject({ details: { cause: "data-unavailable" } })
    // The same database reached through a symbolic link is not the project's database.
    const { db: db2, project: project2 } = openStore()
    addRow(db2, "1")
    start(db2, "1", startAt)
    mkdirSync(path.join(project2, "docs"), { recursive: true })
    symlinkSync(path.join(project, "docs", "00_register"), path.join(project2, "docs", "00_register"))
    expect(projectDataFile(project2)).toBeNull()
    expect(refused(judge(db2, project2, "1", startAt, "data:import:I-000001"))).toMatchObject({ details: { cause: "data-record" } })
  })
})

// ── closes and exemptions ────────────────────────────────────────────────────────────────────────────────────────

describe("G-14b valid tokens close; exemptions unchanged", () => {
  test("each valid token closes the row; F4 targets count as checked", () => {
    const { db, project, root } = openStore()
    addRow(db, "1")
    const startAt = clock()
    start(db, "1", startAt)
    dataFile(project, root, {
      imports: [{ id: "I-000001", mission: M, row: "1", at: startAt }],
      upserts: [{ id: "U-000001", mission: M, row: "1", at: startAt + 1 }],
      runs: [
        { id: "R-000001", query: "Q-0001", mission: OTHER, row: "1", at: startAt + 9 },
        { id: "R-000002", query: "Q-0001", mission: M, row: "1", at: startAt + 2 },
        { id: "R-000003", view: "v_price_by_vendor", mission: M, row: "1", at: startAt + 3 },
      ],
    })
    const all = `data:import:I-000001 data:upsert:U-000001 data:Q-0001#${HEX} data:v_price_by_vendor#${HEX}`
    expect(judge(db, project, "1", startAt, all)).toMatchObject({ ok: true, checked: 4 })
    // A stale earlier run of this row does not hide a fresh one: the newest run of this row decides.
    dataFile(project, root, { runs: [{ id: "R-000004", query: "Q-0001", mission: M, row: "1", at: startAt - 99_000 }] })
    expect(judge(db, project, "1", startAt, `data:Q-0001#${HEX}`)).toMatchObject({ ok: true, checked: 1 })
  })

  test("a row planned before 1.3.7 and a gate row are not judged; a row without F4 tokens is judged as before", () => {
    const { db, project } = openStore()
    addRow(db, "1", { plan: false })
    addRow(db, "2", { kind: "gate" })
    const startAt = clock()
    start(db, "1", startAt)
    expect(judge(db, project, "1", startAt, "data:import:I-000404", "absent")).toMatchObject({ ok: true, checked: 0, unresolved: "planned-before-1.3.7" })
    const gate = rowOutputEvidence(db, { id: M, projectDir: project }, { id: "2", kind: "gate" }, startAt, startAt + 60_000, targets("data:import:I-000404"), undefined)
    expect(gate).toMatchObject({ ok: true, checked: 0 })
    addRow(db, "3")
    start(db, "3", startAt)
    const prose = rowOutputEvidence(db, { id: M, projectDir: project }, { id: "3", kind: "implementation" }, startAt, startAt + 60_000, targets("vendor list collected"), undefined)
    expect(prose).toMatchObject({ ok: true, unresolved: "no-target", unproven: true })
  })

  test("the OUTPUT_MISSING causes of F4 are the register's three", () => {
    expect([...DATA_EVIDENCE_CAUSES]).toEqual(["data-record", "data-foreign", "data-unavailable"])
  })
})

// ── store wiring ─────────────────────────────────────────────────────────────────────────────────────────────────

describe("G-14b wiring: SqliteStudioStore hands the reader to the mission store", () => {
  const RUN = path.join(BASE, "wired")
  const PROJECT = path.join(RUN, "project")
  mkdirSync(PROJECT, { recursive: true })
  const store = new SqliteStudioStore()
  const ready = store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: () => Date.now() })
  afterAll(async () => {
    await store.close()
  })
  const ROOT: MissionWriteOptions = { autonomousMode: true }
  const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))

  async function outcome(p: Promise<unknown>): Promise<{ code: string; details: Record<string, unknown> }> {
    try {
      await p
      return { code: "ok", details: {} }
    } catch (e) {
      if (e instanceof StoreError) return { code: e.code, details: (e.details ?? {}) as Record<string, unknown> }
      throw e
    }
  }

  test("a done with a foreign token is refused through the real store; this row's record closes it", async () => {
    await ready
    const M2 = store.missions
    const m = "2026-11-24_g14b-wired"
    const row = { id: "1", phase: "implementation", kind: "implementation", title: "Collect vendors", agent: "data-collector", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: "data:import:I-000001", verification: "import recorded", resources: ["project-database:collect"] }
    await tx((t) => M2.create(t, { id: m, title: "Wired", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row] } as never, ROOT))
    await tx((t) => M2.recordDecision(t, m, { id: "C1", by: "controller", date: "2026-11-24", text: "self-approved", autonomous: true } as never, ROOT))
    await tx((t) => M2.approve(t, m, "C1", ROOT))
    const patch = (patches: RowPatch[]) => tx((t) => M2.updateRows(t, m, patches, {}, ROOT))
    await patch([{ id: "1", status: "running" }])
    const startAt = Date.now()
    dataFile(PROJECT, RUN, { imports: [{ id: "I-000001", mission: "2026-11-24_g14b-someone-else", row: "1", at: startAt + 1000 }] })
    expect(await outcome(patch([{ id: "1", status: "done", note: "import checked" }]))).toEqual({ code: "OUTPUT_MISSING", details: { row: "1", evidence: "data:import:I-000001", cause: "data-foreign" } })
    rmSync(path.join(PROJECT, "docs", "00_register", "data"), { recursive: true })
    dataFile(PROJECT, RUN, { imports: [{ id: "I-000001", mission: m, row: "1", at: startAt + 1000 }] })
    const r = await patch([{ id: "1", status: "done", note: "import checked" }])
    expect(r.results[0]).toMatchObject({ ok: true })
    expect(M2.get(m)!.mission.rows[0]!.status).toBe("done")
  })
})
