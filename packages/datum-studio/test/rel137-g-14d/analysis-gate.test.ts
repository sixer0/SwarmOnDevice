// Swarm 1.3.7 group G row G-14d (U17, CD-7; collection delta 5.1, 5.2; register G rev 2 #50 ANALYSIS_WITHOUT_QUERY,
// #51 DATA_CHECK_NOT_CLEAN, tables 17 meta_query_run and 18 meta_check_run; decisions C103, C106).
//
// A row marked `project-database:analyse` in a project with a database closes only with a query run of this row since
// its latest move to running (or a valid F4 `data:Q-...#hex` / `data:v_...#hex` token); a row marked
// `project-database:check` closes only when its newest check run of each document is on the document's current
// revision with zero DATA_VALUE_MISMATCH and zero DATA_REF_UNKNOWN (never on findings-only counts or conflicts).
// Unmarked, gate, pre-1.3.7 and no-database rows close as before. The Studio store's own reader (C106) makes U16 and
// U17 live in the app: proven through `SqliteStudioStore.missions`, not only the gate function.
//
// Named negatives (written first and shown failing before the guard, see implementation/g_14d_analysis_gate.md):
//   g14d_analyse_without_query_refused, g14d_analyse_foreign_run_refused, g14d_analyse_stale_run_refused,
//   g14d_analyse_unreadable_db_refused, g14d_check_mismatch_refused, g14d_check_ref_unknown_refused,
//   g14d_check_no_run_refused, g14d_check_old_revision_refused, g14d_check_unreadable_db_refused.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import { StoreError } from "../../src/store/errors.ts"
import { applyMigrations } from "../../src/store/migrations/index.ts"
import { pinBuiltinMissionTypes } from "../../src/store/mission/index.ts"
import * as gate from "../../src/store/mission/output-gate.ts"
import { evidenceTargetOf, type DataEvidenceReader, type EvidenceTarget } from "../../src/store/mission/output-gate.ts"
import { parseRowOutput } from "../../src/store/mission/output-target.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { resolveDataPath } from "../../src/data-store/data-path.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import { ProjectDataCollection } from "../../src/data-store/data-collection.ts"
import { CHECK_RUN_DOCUMENTS_MAX, ProjectDataAnalysis } from "../../src/data-store/data-analysis.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { StoreTx } from "../../src/store/types.ts"
import type { MissionWriteOptions, RowPatch } from "../../src/store/mission/types.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-g14d-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
const M = "2026-11-24_g14d-analyse"
let tick = 1_900_000_000_000
const clock = () => (tick += 1000)
const iso = (ms: number) => new Date(ms).toISOString()
const HASH = "3f9a0c1b2d4e5f60" + "7".repeat(48)
const ANALYSE = ["project-database:analyse"]
const CHECK = ["project-database:check"]
const DOC = "d".repeat(25)
const NOTE = `docs/${M}/04_analysis/price.md`

type Verdict = { ok: true } | { ok: false; error: StoreError }
type Judge = (q: unknown, m: unknown, row: unknown, startAt: number, targets: unknown, data: unknown) => Verdict
/** The G-14d gate function, looked up at call time so the red run fails per test rather than at import. */
const rowDataAnalysis: Judge = (...a) => ((gate as Record<string, unknown>).rowDataAnalysis as Judge)(...a)

let seq = 0
function openStore(currentRevision = 2): { db: SqliteDb; project: string; root: string } {
  const root = path.join(BASE, `s${++seq}`)
  const project = path.join(root, "project")
  mkdirSync(project, { recursive: true })
  const db = openSqlite(path.join(root, "datum-studio.sqlite"))
  applyMigrations(db, { release: "1.3.7", now: clock })
  pinBuiltinMissionTypes(db, clock(), () => {})
  db.exec("PRAGMA foreign_keys = OFF")
  db.run("INSERT INTO mission (id, title, type_id, type_version, owner, project_dir, time_created, time_updated) VALUES (?, 't', 'feature-release', 1, 'master-controller', ?, 1, 1)", [M, project])
  db.run(
    "INSERT INTO document (id, doc_number, doc_number_safe, number_source, title, type_code, classification, tier, template_id, current_revision_no, created_by, time_created, time_updated) VALUES (?, '001/GSP/KT/XI/2026', '001-GSP-KT-XI-2026', 'AGENT', 'Kajian', 'KT', 'TERBATAS', 'NOTA', 'tpl', ?, 'swarm', 1, 1)",
    [DOC, currentRevision],
  )
  return { db, project, root }
}

function addRow(db: SqliteDb, rowId: string, opts: { plan?: boolean; kind?: string; resources?: string[] } = {}) {
  db.run(
    "INSERT INTO mission_row (mission_id, row_id, phase_id, kind, title, agent, model_tier, size, output, verification, note, resources, ord, time_created, time_updated) VALUES (?, ?, 'implementation', ?, 't', 'data-analyst', 'thinker', 'S', 'o', 'v', '', ?, 1, 1, 1)",
    [M, rowId, opts.kind ?? "implementation", JSON.stringify(opts.resources ?? [])],
  )
  db.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, to_status, detail, time_created) VALUES (?, ?, 'controller', 'row-add', 'pending', ?, ?)", [M, rowId, opts.plan === false ? null : JSON.stringify({ plan: 1 }), clock()])
}

interface Fixture {
  runs?: { id: string; mission: string; row: string; at: number; kind?: "query" | "check" }[]
  checks?: { mission: string; row: string; at: number; doc?: string; rev: number; mismatch?: number; refUnknown?: number; stale?: number; glossary?: number }[]
}

/** `<project>/docs/00_register/data/project.sqlite` through G-1a/G-1b, with meta records. */
function dataFile(project: string, root: string, f: Fixture = {}): string {
  const p = resolveDataPath(project, root)
  const r = openDataFile(p, { create: true })
  if ("missing" in r) throw new Error("fixture: data file not created")
  const db = r.db
  try {
    applySystemMigrations(db, { release: "1.3.7", now: clock })
    db.exec("PRAGMA foreign_keys = OFF")
    for (const x of f.runs ?? [])
      db.run("INSERT INTO meta_query_run (id, kind, query_id, view, sql_sha256, result_sha256, row_count, mission, mission_row, ran_at) VALUES (?, ?, 'Q-0001', NULL, ?, ?, 4, ?, ?, ?)", [
        x.id,
        x.kind ?? "query",
        HASH,
        HASH,
        x.mission,
        x.row,
        iso(x.at),
      ])
    for (const c of f.checks ?? [])
      db.run(
        "INSERT INTO meta_check_run (document_id, revision_no, data_value_mismatch, data_hash_stale, data_ref_unknown, glossary_term_unknown, glossary_meaning_differs, glossary_block_stale, glossary_synonym_used, mission, mission_row, ran_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 0, ?, ?, ?)",
        [c.doc ?? DOC, c.rev, c.mismatch ?? 0, c.stale ?? 0, c.refUnknown ?? 0, c.glossary ?? 0, c.mission, c.row, iso(c.at)],
      )
  } finally {
    db.close()
  }
  return p.file
}

const reader = new ProjectDataAnalysis()
const targets = (output: string) =>
  parseRowOutput(output, M, "1")
    .map(evidenceTargetOf)
    .filter((t): t is EvidenceTarget => t !== null)
const judge = (db: SqliteDb, project: string | null, rowId: string, startAt: number, output: string, opts: { resources?: string[]; kind?: string; data?: DataEvidenceReader | null } = {}): Verdict =>
  rowDataAnalysis(db, { id: M, projectDir: project }, { id: rowId, kind: opts.kind ?? "implementation", resources: JSON.stringify(opts.resources ?? []) }, startAt, targets(output), opts.data === undefined ? reader : opts.data)
const refused = (v: Verdict) => (v.ok ? null : { code: v.error.code, details: v.error.details, message: v.error.message })

// ── analysis rows (U17) ──────────────────────────────────────────────────────────────────────────────────────────

describe("G-14d named negatives: an analysis row that ran no query does not close", () => {
  test("g14d_analyse_without_query_refused", () => {
    const { db, project, root } = openStore()
    addRow(db, "1", { resources: ANALYSE })
    dataFile(project, root)
    const v = refused(judge(db, project, "1", 1000, NOTE, { resources: ANALYSE }))
    expect(v).toMatchObject({ code: "ANALYSIS_WITHOUT_QUERY", details: { mission: M, row: "1", queryRuns: 0 } })
    expect(v!.message).toContain("run studio_data_query with row: 1 (save it to cite it), name data:Q-NNNN#<hex> in the output, then close the row")
  })

  test("g14d_analyse_foreign_run_refused (a run of another mission or row does not count)", () => {
    const { db, project, root } = openStore()
    addRow(db, "1", { resources: ANALYSE })
    dataFile(project, root, { runs: [{ id: "R-000001", mission: "2026-11-24_other", row: "1", at: 5000 }, { id: "R-000002", mission: M, row: "2", at: 5000 }] })
    expect(refused(judge(db, project, "1", 1000, NOTE, { resources: ANALYSE }))).toMatchObject({ code: "ANALYSIS_WITHOUT_QUERY" })
  })

  test("g14d_analyse_stale_run_refused (a run before the row's latest start does not count)", () => {
    const { db, project, root } = openStore()
    addRow(db, "1", { resources: ANALYSE })
    dataFile(project, root, { runs: [{ id: "R-000001", mission: M, row: "1", at: 500 }] })
    expect(refused(judge(db, project, "1", 1000, NOTE, { resources: ANALYSE }))).toMatchObject({ code: "ANALYSIS_WITHOUT_QUERY", details: { queryRuns: 0 } })
  })

  test("g14d_analyse_unreadable_db_refused (fail closed, cause data-unavailable)", () => {
    const { db, project, root } = openStore()
    addRow(db, "1", { resources: ANALYSE })
    const file = dataFile(project, root, { runs: [{ id: "R-000001", mission: M, row: "1", at: 5000 }] })
    writeFileSync(file, "not a database".repeat(400))
    expect(refused(judge(db, project, "1", 1000, NOTE, { resources: ANALYSE }))).toMatchObject({ code: "ANALYSIS_WITHOUT_QUERY", details: { cause: "data-unavailable" } })
  })
})

describe("G-14d analysis rows close with a query; exemptions unchanged", () => {
  test("a query run of this row since its start closes the row (output token not needed)", () => {
    const { db, project, root } = openStore()
    addRow(db, "1", { resources: ANALYSE })
    dataFile(project, root, { runs: [{ id: "R-000001", mission: M, row: "1", at: 5000 }] })
    expect(judge(db, project, "1", 1000, NOTE, { resources: ANALYSE })).toEqual({ ok: true })
  })

  // 1.3.7 C114: a studio_data_check re-run is not analysis evidence (U17); the row still needs its own query.
  test("a check re-run (meta_query_run kind check) of this row does not count as a query run", () => {
    const { db, project, root } = openStore()
    addRow(db, "1", { resources: ANALYSE })
    dataFile(project, root, { runs: [{ id: "R-000001", mission: M, row: "1", at: 5000, kind: "check" }] })
    expect(judge(db, project, "1", 1000, NOTE, { resources: ANALYSE })).not.toEqual({ ok: true })
  })

  test("a valid F4 query token closes the row even when the reader cannot count runs", () => {
    const { db, project, root } = openStore()
    addRow(db, "1", { resources: ANALYSE })
    dataFile(project, root, { runs: [{ id: "R-000001", mission: M, row: "1", at: 5000 }] })
    const tokenOnly: DataEvidenceReader = { facts: reader.facts.bind(reader), hasDatabase: reader.hasDatabase.bind(reader) }
    expect(judge(db, project, "1", 1000, `${NOTE}, data:Q-0001#${HASH.slice(0, 16)}`, { resources: ANALYSE, data: tokenOnly })).toEqual({ ok: true })
  })

  test("exempt: unmarked (narrative) row, gate row, pre-1.3.7 row, no database, no project folder, no reader", () => {
    const { db, project, root } = openStore()
    addRow(db, "1")
    addRow(db, "2", { resources: ANALYSE, kind: "gate" })
    addRow(db, "3", { resources: ANALYSE, plan: false })
    addRow(db, "4", { resources: ANALYSE })
    expect(judge(db, project, "4", 1000, NOTE, { resources: ANALYSE })).toEqual({ ok: true }) // no database yet
    dataFile(project, root)
    expect(judge(db, project, "1", 1000, NOTE)).toEqual({ ok: true })
    expect(judge(db, project, "2", 1000, NOTE, { resources: ANALYSE, kind: "gate" })).toEqual({ ok: true })
    expect(judge(db, project, "3", 1000, NOTE, { resources: ANALYSE })).toEqual({ ok: true })
    expect(judge(db, null, "4", 1000, NOTE, { resources: ANALYSE })).toEqual({ ok: true })
    expect(judge(db, project, "4", 1000, NOTE, { resources: ANALYSE, data: null })).toEqual({ ok: true })
    expect(refused(judge(db, project, "4", 1000, NOTE, { resources: ANALYSE }))).toMatchObject({ code: "ANALYSIS_WITHOUT_QUERY" })
  })

  test("a collect marker alone is not judged here (G-14c's rule)", () => {
    const { db, project, root } = openStore()
    addRow(db, "1", { resources: ["project-database:collect"] })
    dataFile(project, root)
    expect(judge(db, project, "1", 1000, NOTE, { resources: ["project-database:collect"] })).toEqual({ ok: true })
  })
})

// ── S9 check rows (CD-7) ─────────────────────────────────────────────────────────────────────────────────────────

describe("G-14d named negatives: an S9 check row whose numbers are not clean does not close", () => {
  test("g14d_check_mismatch_refused (DATA_VALUE_MISMATCH on the current revision)", () => {
    const { db, project, root } = openStore(2)
    addRow(db, "9", { resources: CHECK })
    dataFile(project, root, { checks: [{ mission: M, row: "9", at: 5000, rev: 2, mismatch: 1 }] })
    const v = refused(judge(db, project, "9", 1000, NOTE, { resources: CHECK }))
    expect(v).toMatchObject({ code: "DATA_CHECK_NOT_CLEAN", details: { mission: M, row: "9", documentId: DOC, revisionNo: 2, currentRevisionNo: 2, dataValueMismatch: 1, dataRefUnknown: 0 } })
  })

  test("g14d_check_ref_unknown_refused (DATA_REF_UNKNOWN on the current revision)", () => {
    const { db, project, root } = openStore(2)
    addRow(db, "9", { resources: CHECK })
    dataFile(project, root, { checks: [{ mission: M, row: "9", at: 5000, rev: 2, refUnknown: 3 }] })
    expect(refused(judge(db, project, "9", 1000, NOTE, { resources: CHECK }))).toMatchObject({ code: "DATA_CHECK_NOT_CLEAN", details: { dataRefUnknown: 3 } })
  })

  test("g14d_check_no_run_refused (no check run of this row)", () => {
    const { db, project, root } = openStore(2)
    addRow(db, "9", { resources: CHECK })
    dataFile(project, root, { checks: [{ mission: M, row: "8", at: 5000, rev: 2 }] })
    expect(refused(judge(db, project, "9", 1000, NOTE, { resources: CHECK }))).toMatchObject({ code: "DATA_CHECK_NOT_CLEAN", details: { checkRuns: 0 } })
  })

  test("g14d_check_old_revision_refused (newest clean run is on an older revision)", () => {
    const { db, project, root } = openStore(3)
    addRow(db, "9", { resources: CHECK })
    dataFile(project, root, { checks: [{ mission: M, row: "9", at: 5000, rev: 2 }] })
    expect(refused(judge(db, project, "9", 1000, NOTE, { resources: CHECK }))).toMatchObject({ code: "DATA_CHECK_NOT_CLEAN", details: { revisionNo: 2, currentRevisionNo: 3 } })
  })

  test("g14d_check_unreadable_db_refused (fail closed, cause data-unavailable)", () => {
    const { db, project, root } = openStore(2)
    addRow(db, "9", { resources: CHECK })
    const file = dataFile(project, root, { checks: [{ mission: M, row: "9", at: 5000, rev: 2 }] })
    writeFileSync(file, "not a database".repeat(400))
    expect(refused(judge(db, project, "9", 1000, NOTE, { resources: CHECK }))).toMatchObject({ code: "DATA_CHECK_NOT_CLEAN", details: { cause: "data-unavailable" } })
  })
})

describe("G-14d check rows close when clean; never on findings-only counts or conflicts", () => {
  test("newest run clean on the current revision closes, even after an earlier dirty run", () => {
    const { db, project, root } = openStore(2)
    addRow(db, "9", { resources: CHECK })
    dataFile(project, root, { checks: [{ mission: M, row: "9", at: 4000, rev: 1, mismatch: 5 }, { mission: M, row: "9", at: 5000, rev: 2 }] })
    expect(judge(db, project, "9", 1000, NOTE, { resources: CHECK })).toEqual({ ok: true })
  })

  test("hash-stale and glossary counts are findings only: the row closes", () => {
    const { db, project, root } = openStore(2)
    addRow(db, "9", { resources: CHECK })
    dataFile(project, root, { checks: [{ mission: M, row: "9", at: 5000, rev: 2, stale: 4, glossary: 2 }] })
    expect(judge(db, project, "9", 1000, NOTE, { resources: CHECK })).toEqual({ ok: true })
  })

  test("open source conflicts never block the check row (U14 (4), CD-7)", () => {
    const { db, project, root } = openStore(2)
    addRow(db, "9", { resources: CHECK })
    const file = dataFile(project, root, { checks: [{ mission: M, row: "9", at: 5000, rev: 2 }] })
    // Plant an open source conflict written by this very row: it must not enter the verdict.
    const d = openSqlite(file)
    try {
      d.exec("PRAGMA foreign_keys = OFF")
      d.run(
        "INSERT INTO meta_conflict (id, entity, entity_id, concept_id, candidate_value_id, upsert_id, status, mission, mission_row, created_at, updated_at) VALUES ('CF-000001', 'vendor', 'V-1', 'C-0001', 'AV-1', 'U-000001', 'open', ?, '9', ?, ?)",
        [M, iso(5000), iso(5000)],
      )
      expect(d.get<{ n: number }>("SELECT count(*) AS n FROM meta_conflict WHERE status = 'open'")!.n).toBe(1)
    } finally {
      d.close()
    }
    expect(judge(db, project, "9", 1000, NOTE, { resources: CHECK })).toEqual({ ok: true })
  })

  test("several documents: one dirty document refuses; the cap bounds the read", () => {
    const { db, project, root } = openStore(2)
    db.run(
      "INSERT INTO document (id, doc_number, doc_number_safe, number_source, title, type_code, classification, tier, template_id, current_revision_no, created_by, time_created, time_updated) VALUES (?, '002/GSP/KT/XI/2026', '002-GSP-KT-XI-2026', 'AGENT', 'Lampiran', 'KT', 'TERBATAS', 'NOTA', 'tpl', 1, 'swarm', 1, 1)",
      ["e".repeat(25)],
    )
    addRow(db, "9", { resources: CHECK })
    dataFile(project, root, { checks: [{ mission: M, row: "9", at: 5000, rev: 2 }, { mission: M, row: "9", at: 5000, rev: 1, doc: "e".repeat(25), mismatch: 2 }] })
    expect(refused(judge(db, project, "9", 1000, NOTE, { resources: CHECK }))).toMatchObject({ code: "DATA_CHECK_NOT_CLEAN", details: { documentId: "e".repeat(25), dataValueMismatch: 2 } })
    expect(CHECK_RUN_DOCUMENTS_MAX).toBe(50)
  })

  test("exempt: gate, pre-1.3.7, no database, reader without rowCheckRuns", () => {
    const { db, project, root } = openStore(2)
    addRow(db, "9", { resources: CHECK })
    addRow(db, "10", { resources: CHECK, kind: "gate" })
    addRow(db, "11", { resources: CHECK, plan: false })
    expect(judge(db, project, "9", 1000, NOTE, { resources: CHECK })).toEqual({ ok: true }) // no database
    dataFile(project, root)
    expect(judge(db, project, "10", 1000, NOTE, { resources: CHECK, kind: "gate" })).toEqual({ ok: true })
    expect(judge(db, project, "11", 1000, NOTE, { resources: CHECK })).toEqual({ ok: true })
    expect(judge(db, project, "9", 1000, NOTE, { resources: CHECK, data: new ProjectDataCollection() })).toEqual({ ok: true })
    expect(refused(judge(db, project, "9", 1000, NOTE, { resources: CHECK }))).toMatchObject({ code: "DATA_CHECK_NOT_CLEAN" })
  })
})

// ── through the Studio store (C106: one reader, U16 and U17 live in the app) ────────────────────────────────────

describe("G-14d through SqliteStudioStore.missions (the app's own reader)", () => {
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
  const dataDir = path.join(PROJECT, "docs", "00_register", "data")

  async function outcome(p: Promise<unknown>): Promise<{ code: string; details: Record<string, unknown> }> {
    try {
      await p
      return { code: "ok", details: {} }
    } catch (e) {
      if (e instanceof StoreError) return { code: e.code, details: (e.details ?? {}) as Record<string, unknown> }
      throw e
    }
  }

  async function mission(id: string, row: { output: string; resources: string[]; agent?: string; title?: string }) {
    await ready
    const M2 = store.missions
    const full = [{ id: "1", phase: "implementation", kind: "implementation", title: row.title ?? "Price analysis", agent: row.agent ?? "data-analyst", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", verification: "v", ...row }]
    await tx((t) => M2.create(t, { id, title: "Wired", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: full } as never, ROOT))
    await tx((t) => M2.recordDecision(t, id, { id: "C1", by: "controller", date: "2026-11-24", text: "self-approved", autonomous: true } as never, ROOT))
    await tx((t) => M2.approve(t, id, "C1", ROOT))
    const patch = (patches: RowPatch[]) => tx((t) => M2.updateRows(t, id, patches, {}, ROOT))
    const status = () => tx((t) => M2.get(id, t)!.mission.rows[0]!.status)
    return { patch, status }
  }

  function note(rel: string, text = "narrative\n") {
    mkdirSync(path.dirname(path.join(PROJECT, rel)), { recursive: true })
    writeFileSync(path.join(PROJECT, rel), text)
  }

  test("analysis row: ANALYSIS_WITHOUT_QUERY until this row ran a query, then it closes", async () => {
    const m = "2026-11-24_g14d-wired-analyse"
    const out = `docs/${m}/04_analysis/price.md`
    const { patch, status } = await mission(m, { output: out, resources: ANALYSE })
    await patch([{ id: "1", status: "running" }])
    const startAt = Date.now()
    dataFile(PROJECT, RUN)
    note(out)
    expect(await outcome(patch([{ id: "1", status: "done", note: "analysed" }]))).toMatchObject({ code: "ANALYSIS_WITHOUT_QUERY", details: { mission: m, row: "1", queryRuns: 0 } })
    expect(await status()).toBe("running")
    rmSync(dataDir, { recursive: true })
    dataFile(PROJECT, RUN, { runs: [{ id: "R-000001", mission: m, row: "1", at: startAt + 1000 }] })
    expect(await outcome(patch([{ id: "1", status: "done", note: "analysed" }]))).toEqual({ code: "ok", details: {} })
    expect(await status()).toBe("done")
    rmSync(dataDir, { recursive: true })
  })

  test("collection row: DATA_COLLECTION_NOT_STORED is live through the Studio store's reader (U16)", async () => {
    const m = "2026-11-24_g14d-wired-collect"
    const out = `docs/${m}/02_research/vendors.md`
    const { patch, status } = await mission(m, { output: out, resources: ["project-database:collect"], agent: "data-collector", title: "Collect vendors" })
    await patch([{ id: "1", status: "running" }])
    dataFile(PROJECT, RUN)
    note(out)
    expect(await outcome(patch([{ id: "1", status: "done", note: "n" }]))).toMatchObject({ code: "DATA_COLLECTION_NOT_STORED" })
    expect(await status()).toBe("running")
    rmSync(dataDir, { recursive: true })
  })

  test("S9 check row: DATA_CHECK_NOT_CLEAN on a planted mismatch; closes after a clean re-check", async () => {
    const m = "2026-11-24_g14d-wired-check"
    const out = `docs/${m}/09_verification/check.md`
    const { patch, status } = await mission(m, { output: out, resources: CHECK, agent: "verifier", title: "Check numbers" })
    await tx((t) => {
      t.run("INSERT INTO template (id, slug, origin, name, kind, latest_version_no, created_by, time_created, time_updated) VALUES ('tplg14d', 'g14d-nota', 'builtin', 'Nota', 'DOCUMENT', 1, 'swarm', 1, 1)")
      t.run(
        "INSERT INTO document (id, doc_number, doc_number_safe, number_source, title, type_code, classification, tier, template_id, current_revision_no, created_by, time_created, time_updated) VALUES (?, '009/GSP/KT/XI/2026', '009-GSP-KT-XI-2026', 'AGENT', 'Kajian', 'KT', 'TERBATAS', 'NOTA', 'tplg14d', 2, 'swarm', 1, 1)",
        [DOC],
      )
    })
    await patch([{ id: "1", status: "running" }])
    const startAt = Date.now()
    dataFile(PROJECT, RUN, { checks: [{ mission: m, row: "1", at: startAt + 1000, rev: 2, mismatch: 1 }] })
    note(out)
    expect(await outcome(patch([{ id: "1", status: "done", note: "checked" }]))).toMatchObject({ code: "DATA_CHECK_NOT_CLEAN", details: { documentId: DOC, dataValueMismatch: 1 } })
    expect(await status()).toBe("running")
    rmSync(dataDir, { recursive: true })
    dataFile(PROJECT, RUN, { checks: [{ mission: m, row: "1", at: startAt + 1000, rev: 2, mismatch: 1 }, { mission: m, row: "1", at: startAt + 2000, rev: 2, stale: 1 }] })
    expect(await outcome(patch([{ id: "1", status: "done", note: "checked" }]))).toEqual({ code: "ok", details: {} })
    expect(await status()).toBe("done")
    rmSync(dataDir, { recursive: true })
  })

  test("a narrative analysis row (no marker) closes as before in a database project", async () => {
    const m = "2026-11-24_g14d-wired-narrative"
    const out = `docs/${m}/04_analysis/requirements.md`
    const { patch, status } = await mission(m, { output: out, resources: [] })
    await patch([{ id: "1", status: "running" }])
    dataFile(PROJECT, RUN)
    note(out)
    expect(await outcome(patch([{ id: "1", status: "done", note: "n" }]))).toEqual({ code: "ok", details: {} })
    expect(await status()).toBe("done")
    rmSync(dataDir, { recursive: true })
  })
})
