// 1.3.7 row 55 (B2 done evidence; SB1 4.1-4.4 and 12.2, RC-15, SEC R-12, OQ-9, OQ-12).
//
// The B2 logic of the store, tested at its own seam: `rowOutputEvidence` (output-gate.ts) over a real migrated store
// (all migrations through 0012) and real files under a temp project folder, plus `docRevAuthority` (NEW
// doc-authority.ts). The store wiring (`closeChecks` calling `checkOutputFresh`, DONE_WITHOUT_START in
// `transitionRow`, `start_revision` capture, the `derived.flags` read) belongs to later rows (68, 61, 92); the T3 cases
// that need that wiring (T3-1, T3-12, T3-13) are not here. T3 cases owned by B2 at this seam: T3-2..T3-11.
//
// Named negatives (SEC R-12 / R-17, written first and shown failing before the guards):
//   b2_f3_foreign_document_refused, b2_output_fifo_not_opened, b2_output_parent_dir_symlink_refused.
//
// Targets are handed in the shape `EvidenceTarget` (output-gate.ts) until row 51's `parseRowOutput` exists.
import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import { isStoreError } from "../../src/store/errors.ts"
import { applyMigrations } from "../../src/store/migrations/index.ts"
import { pinBuiltinMissionTypes } from "../../src/store/mission/index.ts"
import { FAST_CLOSE_MS } from "../../src/store/mission/plan-rules.ts"
import { docRevAuthority, resolveMissionDocKey, DOC_AUTHORITY_PARENT_STEPS } from "../../src/store/mission/doc-authority.ts"
import { closedFast, closedFastNote, evidenceTargetOf, OUTPUT_EVIDENCE_FOLDER_MAX_DEPTH, OUTPUT_EVIDENCE_FOLDER_MAX_ENTRIES, rowDispatchedAt, rowOutputEvidence, rowStartRevisions, type EvidenceTarget, type OutputEvidence } from "../../src/store/mission/output-gate.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-b2-"))
const M = "2026-11-23_b2-evidence"
const OTHER = "2026-11-23_b2-other"
const PARENT = "2026-11-23_b2-parent"
const GRAND = "2026-11-23_b2-grand"
let tick = 1_900_000_000_000
const clock = () => (tick += 1000)

let seq = 0
function openStore(): { db: SqliteDb; project: string } {
  const dir = path.join(BASE, `s${++seq}`)
  const project = path.join(dir, "project")
  mkdirSync(project, { recursive: true })
  const db = openSqlite(path.join(dir, "datum-studio.sqlite"))
  applyMigrations(db, { release: "1.3.7", now: clock })
  pinBuiltinMissionTypes(db, clock(), () => {})
  // Documents need a template row; the B2 reads never look at it, so foreign keys are off for the fixture inserts.
  db.exec("PRAGMA foreign_keys = OFF")
  for (const id of [GRAND, PARENT, M, OTHER]) {
    const parent = id === M ? PARENT : id === PARENT ? GRAND : null
    db.run("INSERT INTO mission (id, title, type_id, type_version, owner, project_dir, parent_id, time_created, time_updated) VALUES (?, 't', 'feature-release', 1, 'master-controller', ?, ?, 1, 1)", [id, project, parent])
  }
  return { db, project }
}

function addRow(db: SqliteDb, rowId: string, opts: { plan?: boolean; startRevision?: Record<string, number> } = {}) {
  db.run(
    "INSERT INTO mission_row (mission_id, row_id, phase_id, kind, title, agent, model_tier, size, output, verification, note, ord, start_revision, time_created, time_updated) VALUES (?, ?, 'implementation', 'implementation', 't', 'coder-execution', 'thinker', 'S', 'o', 'v', '', 1, ?, 1, 1)",
    [M, rowId, opts.startRevision ? JSON.stringify(opts.startRevision) : null],
  )
  db.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, to_status, detail, time_created) VALUES (?, ?, 'controller', 'row-add', 'pending', ?, ?)", [M, rowId, opts.plan === false ? null : JSON.stringify({ plan: 1 }), clock()])
}

/** The row's move to running at `at` (the OQ-9 dispatch anchor). */
function start(db: SqliteDb, rowId: string, at: number) {
  db.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, from_status, to_status, time_created) VALUES (?, ?, 'controller', 'row-status', 'pending', 'running', ?)", [M, rowId, at])
}

const DOC_ID = (n: number) => `doc${String(n).padStart(22, "0")}`
let docSeq = 0
function addDoc(db: SqliteDb, opts: { folder: string | null; key?: string | null; revisions: number[]; archived?: boolean }): string {
  const id = DOC_ID(++docSeq)
  const current = opts.revisions.length
  db.run(
    "INSERT INTO document (id, doc_number, doc_number_safe, number_source, title, type_code, classification, tier, template_id, current_revision_no, mission_folder, mission_doc_key, created_by, archived, time_created, time_updated) VALUES (?, ?, ?, 'SEQUENCE', 't', 'NT', 'BIASA', 'NOTA', 'tpl', ?, ?, ?, 'agent', ?, 1, 1)",
    [id, `N-${docSeq}`, `N-${docSeq}`, current, opts.folder, opts.key ?? null, opts.archived ? 1 : 0],
  )
  opts.revisions.forEach((at, i) => {
    db.run(
      "INSERT INTO revision (id, document_id, revision_no, template_version_id, snapshot, snapshot_sha256, input_sha256, doc_rev, change_what, change_why, change_impact, created_by, time_created) VALUES (?, ?, ?, 'tv', '{}', 's', 'i', 'A', 'w', 'y', 'i', 'agent', ?)",
      [`${id}-r${i + 1}`, id, i + 1, at],
    )
  })
  return id
}

function writeOut(project: string, rel: string, body: string, mtimeMs: number) {
  const abs = path.join(project, rel)
  mkdirSync(path.dirname(abs), { recursive: true })
  writeFileSync(abs, body)
  utimesSync(abs, mtimeMs / 1000, mtimeMs / 1000)
}

/** `projectDir` is the native disk path; the caller in mission-store applies `nativeProjectDir` (no import cycle). */
const MISSION = (project: string) => ({ id: M, projectDir: project })
const file = (rel: string): EvidenceTarget => ({ kind: "file", path: rel })
const refused = (r: OutputEvidence) => (r.ok ? null : { code: r.error.code, details: r.error.details })

describe("row 55 named negatives (SEC R-12, R-17)", () => {
  test("b2_f3_foreign_document_refused: an F3 id of another mission's document closes nothing, however fresh", () => {
    const { db, project } = openStore()
    addRow(db, "7")
    const startAt = clock()
    start(db, "7", startAt)
    const foreign = addDoc(db, { folder: OTHER, key: "row-3-memo", revisions: [startAt - 5000, startAt + 2000] })
    const r = rowOutputEvidence(db, MISSION(project), { id: "7", kind: "implementation" }, startAt, startAt + 60_000, [{ kind: "document", id: foreign }])
    expect(refused(r)).toEqual({ code: "OUTPUT_MISSING", details: { row: "7", documentId: foreign, cause: "document-foreign" } })
    expect(docRevAuthority(db, M, foreign)).toBeNull()
  })

  test("b2_output_fifo_not_opened: a FIFO as output is not-file, and the check does not block", () => {
    const { db, project } = openStore()
    addRow(db, "8")
    const startAt = clock()
    start(db, "8", startAt)
    const rel = `docs/${M}/05_implementation/pipe.md`
    mkdirSync(path.join(project, path.dirname(rel)), { recursive: true })
    const made = Bun.spawnSync(["mkfifo", path.join(project, rel)])
    expect(made.exitCode).toBe(0)
    const t0 = performance.now()
    const r = rowOutputEvidence(db, MISSION(project), { id: "8", kind: "implementation" }, startAt, startAt + 60_000, [file(rel)])
    expect(performance.now() - t0).toBeLessThan(2000)
    expect(refused(r)).toEqual({ code: "OUTPUT_MISSING", details: { row: "8", path: rel, cause: "not-file" } })
    // a FIFO inside a declared folder is skipped, never opened; the folder then has no evidence
    const folder = rowOutputEvidence(db, MISSION(project), { id: "8", kind: "implementation" }, startAt, startAt + 60_000, [{ kind: "folder", path: `docs/${M}/05_implementation/` }])
    expect(refused(folder)?.code).toBe("OUTPUT_MISSING")
  })

  test("b2_output_parent_dir_symlink_refused: a symbolic link at a parent folder of the output is refused", () => {
    const { db, project } = openStore()
    addRow(db, "9")
    const startAt = clock()
    start(db, "9", startAt)
    const elsewhere = path.join(path.dirname(project), "elsewhere")
    writeOut(elsewhere, "x.md", "fresh work", startAt + 1000)
    mkdirSync(path.join(project, "docs", M), { recursive: true })
    symlinkSync(elsewhere, path.join(project, "docs", M, "05_implementation"))
    const rel = `docs/${M}/05_implementation/x.md`
    const r = rowOutputEvidence(db, MISSION(project), { id: "9", kind: "implementation" }, startAt, startAt + 60_000, [file(rel)])
    expect(refused(r)).toEqual({ code: "OUTPUT_MISSING", details: { row: "9", path: rel, cause: "link" } })
    const folder = rowOutputEvidence(db, MISSION(project), { id: "9", kind: "implementation" }, startAt, startAt + 60_000, [{ kind: "folder", path: `docs/${M}/05_implementation/` }])
    expect(refused(folder)).toEqual({ code: "OUTPUT_MISSING", details: { row: "9", path: `docs/${M}/05_implementation/`, cause: "link" } })
  })
})

describe("row 55 T3 replay at the B2 seam (SB1 12.2)", () => {
  test("T3-2: declared file absent -> OUTPUT_MISSING cause missing", () => {
    const { db, project } = openStore()
    addRow(db, "2")
    const startAt = clock()
    start(db, "2", startAt)
    const rel = `docs/${M}/05_implementation/x.md`
    const r = rowOutputEvidence(db, MISSION(project), { id: "2", kind: "draft" }, startAt, startAt + 60_000, [file(rel)])
    expect(refused(r)).toEqual({ code: "OUTPUT_MISSING", details: { row: "2", path: rel, cause: "missing" } })
    expect(isStoreError(r.ok ? null : r.error, "OUTPUT_MISSING")).toBe(true)
  })

  test("T3-3: file written before the start -> OUTPUT_STALE with both times", () => {
    const { db, project } = openStore()
    addRow(db, "3")
    const startAt = clock()
    start(db, "3", startAt)
    const rel = `docs/${M}/05_implementation/x.md`
    writeOut(project, rel, "old work", startAt - 1000)
    const r = rowOutputEvidence(db, MISSION(project), { id: "3", kind: "draft" }, startAt, startAt + 60_000, [file(rel)])
    expect(refused(r)).toEqual({ code: "OUTPUT_STALE", details: { row: "3", path: rel, modifiedAt: startAt - 1000, startedAt: startAt } })
  })

  test("T3-4: file written after the start, closed 3 s later -> passes and is flagged fastClose", () => {
    const { db, project } = openStore()
    addRow(db, "4")
    const startAt = clock()
    start(db, "4", startAt)
    const rel = `docs/${M}/05_implementation/x.md`
    writeOut(project, rel, "new work", startAt + 500)
    const r = rowOutputEvidence(db, MISSION(project), { id: "4", kind: "draft" }, startAt, startAt + 3000, [file(rel)])
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.checked).toBe(1)
    expect(r.fastClose).toBe(true)
    expect(r.message).toBe("row 4 closed 3 s after it started (flagged fastClose)")
    expect(closedFast(startAt, startAt + 3000)).toBe(true)
    expect(closedFast(startAt, startAt + FAST_CLOSE_MS)).toBe(false)
    expect(closedFastNote("4", startAt, startAt + 2500)).toBe("row 4 closed 2.5 s after it started (flagged fastClose)")
    expect(closedFastNote("4", startAt, startAt + FAST_CLOSE_MS)).toBeUndefined()
    // a slow legitimate close carries no flag and no line
    const slow = rowOutputEvidence(db, MISSION(project), { id: "4", kind: "draft" }, startAt, startAt + FAST_CLOSE_MS, [file(rel)])
    expect(slow).toEqual({ ok: true, checked: 1, fastClose: false })
  })

  test("T3-5: F2 own docKey whose revision rose after the start -> passes (start revision from the revision table)", () => {
    const { db, project } = openStore()
    addRow(db, "5")
    const startAt = clock()
    start(db, "5", startAt)
    const doc = addDoc(db, { folder: M, key: "row-5-memo", revisions: [startAt - 5000, startAt + 2000] })
    expect(resolveMissionDocKey(db, M, "row-5-memo")).toEqual({ documentId: doc, authority: "owner" })
    const r = rowOutputEvidence(db, MISSION(project), { id: "5", kind: "draft" }, startAt, startAt + 60_000, [{ kind: "docKey", key: "row-5-memo" }])
    expect(r).toMatchObject({ ok: true, checked: 1, fastClose: false })
  })

  test("T3-6: F2 docKey with no new revision -> OUTPUT_STALE with startRevision", () => {
    const { db, project } = openStore()
    addRow(db, "6")
    const startAt = clock()
    start(db, "6", startAt)
    const doc = addDoc(db, { folder: M, key: "row-6-memo", revisions: [startAt - 9000, startAt - 5000] })
    const r = rowOutputEvidence(db, MISSION(project), { id: "6", kind: "draft" }, startAt, startAt + 60_000, [{ kind: "docKey", key: "row-6-memo" }])
    expect(refused(r)).toEqual({ code: "OUTPUT_STALE", details: { row: "6", documentId: doc, revisionNo: 2, startRevision: 2 } })
  })

  test("T3-6b: a captured start_revision wins over the revision table", () => {
    const { db, project } = openStore()
    const startAt = clock()
    const doc = addDoc(db, { folder: M, key: "row-16-memo", revisions: [startAt - 9000, startAt + 1000] })
    // captured at the move to running when the document stood at revision 2 (the second revision raced the anchor)
    addRow(db, "16", { startRevision: { [doc]: 2 } })
    start(db, "16", startAt)
    const r = rowOutputEvidence(db, MISSION(project), { id: "16", kind: "draft" }, startAt, startAt + 60_000, [{ kind: "document", id: doc }])
    expect(refused(r)).toEqual({ code: "OUTPUT_STALE", details: { row: "16", documentId: doc, revisionNo: 2, startRevision: 2 } })
  })

  test("T3-6c: a document created after the start has start revision 0 (its first revision is evidence)", () => {
    const { db, project } = openStore()
    addRow(db, "17")
    const startAt = clock()
    start(db, "17", startAt)
    addDoc(db, { folder: M, key: "row-17-new", revisions: [startAt + 1000] })
    expect(rowOutputEvidence(db, MISSION(project), { id: "17", kind: "draft" }, startAt, startAt + 60_000, [{ kind: "docKey", key: "row-17-new" }]).ok).toBe(true)
  })

  test("T3-7: empty file -> OUTPUT_MISSING cause empty", () => {
    const { db, project } = openStore()
    addRow(db, "10")
    const startAt = clock()
    start(db, "10", startAt)
    const rel = `docs/${M}/05_implementation/x.md`
    writeOut(project, rel, "", startAt + 1000)
    expect(refused(rowOutputEvidence(db, MISSION(project), { id: "10", kind: "draft" }, startAt, startAt + 60_000, [file(rel)]))).toEqual({ code: "OUTPUT_MISSING", details: { row: "10", path: rel, cause: "empty" } })
  })

  test("T3-8: symbolic link as the output file -> OUTPUT_MISSING cause link", () => {
    const { db, project } = openStore()
    addRow(db, "11")
    const startAt = clock()
    start(db, "11", startAt)
    const real = `docs/${M}/05_implementation/real.md`
    writeOut(project, real, "work", startAt + 1000)
    const rel = `docs/${M}/05_implementation/x.md`
    symlinkSync(path.join(project, real), path.join(project, rel))
    expect(refused(rowOutputEvidence(db, MISSION(project), { id: "11", kind: "draft" }, startAt, startAt + 60_000, [file(rel)]))).toEqual({ code: "OUTPUT_MISSING", details: { row: "11", path: rel, cause: "link" } })
  })

  test("T3-9: a row planned by 1.3.6 (row-add without detail.plan) closes with OUTPUT_UNRESOLVED, no file needed", () => {
    const { db, project } = openStore()
    addRow(db, "12", { plan: false })
    const startAt = clock()
    start(db, "12", startAt)
    const r = rowOutputEvidence(db, MISSION(project), { id: "12", kind: "draft" }, startAt, startAt + 60_000, [file(`docs/${M}/05_implementation/absent.md`)])
    expect(r).toMatchObject({ ok: true, checked: 0, unresolved: "planned-before-1.3.7", closed: "OUTPUT_UNRESOLVED: row planned before 1.3.7; output not checked" })
  })

  test("T3-10: no checkable target (defaulted or prose output) -> passes, OUTPUT_UNRESOLVED, unproven", () => {
    const { db, project } = openStore()
    addRow(db, "13")
    const startAt = clock()
    start(db, "13", startAt)
    for (const targets of [null, []]) {
      const r = rowOutputEvidence(db, MISSION(project), { id: "13", kind: "draft" }, startAt, startAt + 60_000, targets)
      expect(r).toMatchObject({ ok: true, checked: 0, unresolved: "no-target", unproven: true })
      expect(r.ok && r.closed).toStartWith("OUTPUT_UNRESOLVED")
    }
  })

  // T3-11 (stuckRunning, a derived flag of studio_mission_get) is row 61's: heartbeat.ts and rel137-d2-waiting.test.ts.
})

describe("row 55 dispatch anchor, authority and folders", () => {
  test("OQ-9: startAt is the LATEST move to running, not time_started", () => {
    const { db } = openStore()
    addRow(db, "20")
    expect(rowDispatchedAt(db, M, "20")).toBeNull()
    start(db, "20", 5_000)
    start(db, "20", 9_000)
    expect(rowDispatchedAt(db, M, "20")).toBe(9_000)
  })

  test("a legitimate close passes: file and owner document both fresh, gate rows exempt", () => {
    const { db, project } = openStore()
    addRow(db, "21")
    const startAt = clock()
    start(db, "21", startAt)
    const rel = `docs/${M}/05_implementation/report.md`
    writeOut(project, rel, "the work", startAt + 20_000)
    const doc = addDoc(db, { folder: M, key: "row-21-memo", revisions: [startAt - 1000, startAt + 30_000] })
    const r = rowOutputEvidence(db, MISSION(project), { id: "21", kind: "implementation" }, startAt, startAt + 120_000, [file(rel), { kind: "docKey", key: "row-21-memo" }, { kind: "document", id: doc }])
    expect(r).toEqual({ ok: true, checked: 3, fastClose: false })
    expect(rowOutputEvidence(db, MISSION(project), { id: "21", kind: "gate" }, startAt, startAt + 120_000, [file("docs/absent.md")])).toMatchObject({ ok: true, checked: 0 })
  })

  test("several targets: every one is checked, the first failure in output order refuses", () => {
    const { db, project } = openStore()
    addRow(db, "22")
    const startAt = clock()
    start(db, "22", startAt)
    const good = `docs/${M}/05_implementation/a.md`
    writeOut(project, good, "a", startAt + 1000)
    const r = rowOutputEvidence(db, MISSION(project), { id: "22", kind: "draft" }, startAt, startAt + 60_000, [file(good), file(`docs/${M}/05_implementation/b.md`), file(`docs/${M}/05_implementation/c.md`)])
    expect(refused(r)?.details).toMatchObject({ path: `docs/${M}/05_implementation/b.md`, cause: "missing" })
  })

  test("R-12 authority: owner, linked (mission_document) and parent chain are accepted; foreign is not", () => {
    const { db, project } = openStore()
    const startAt = clock()
    const own = addDoc(db, { folder: M, revisions: [startAt + 1] })
    const linked = addDoc(db, { folder: OTHER, revisions: [startAt + 1] })
    db.run("INSERT INTO mission_document (mission_id, document_id, revision_no, row_id, time_linked) VALUES (?, ?, 1, NULL, 1)", [M, linked])
    const ofParent = addDoc(db, { folder: PARENT, revisions: [startAt + 1] })
    const ofGrand = addDoc(db, { folder: GRAND, revisions: [startAt + 1] })
    const foreign = addDoc(db, { folder: OTHER, revisions: [startAt + 1] })
    expect(docRevAuthority(db, M, own)).toBe("owner")
    expect(docRevAuthority(db, M, linked)).toBe("linked")
    expect(docRevAuthority(db, M, ofParent)).toBe("parent")
    expect(docRevAuthority(db, M, ofGrand)).toBe("parent")
    expect(docRevAuthority(db, M, foreign)).toBeNull()
    expect(docRevAuthority(db, M, "nosuchdoc0000000000000000")).toBeNull()
    expect(docRevAuthority(db, PARENT, own)).toBeNull() // authority flows to a child, never up to the parent
    addRow(db, "23")
    start(db, "23", startAt)
    for (const id of [own, linked, ofParent, ofGrand]) expect(rowOutputEvidence(db, MISSION(project), { id: "23", kind: "draft" }, startAt, startAt + 60_000, [{ kind: "document", id }]).ok).toBe(true)
    expect(refused(rowOutputEvidence(db, MISSION(project), { id: "23", kind: "draft" }, startAt, startAt + 60_000, [{ kind: "document", id: "nosuchdoc0000000000000000" }]))).toEqual({ code: "OUTPUT_MISSING", details: { row: "23", documentId: "nosuchdoc0000000000000000", cause: "document" } })
  })

  test("parent walk is cycle-safe and bounded", () => {
    const { db } = openStore()
    // a cycle GRAND -> M (the CHECK forbids only parent_id = id); the walk must end
    db.run("UPDATE mission SET parent_id = ? WHERE id = ?", [M, GRAND])
    const foreign = addDoc(db, { folder: OTHER, revisions: [1] })
    expect(docRevAuthority(db, M, foreign)).toBeNull()
    expect(DOC_AUTHORITY_PARENT_STEPS).toBe(8)
  })

  test("docKey resolution order: own folder, then linked, then parent; unknown key -> OUTPUT_MISSING document", () => {
    const { db, project } = openStore()
    const startAt = clock()
    const parentDoc = addDoc(db, { folder: PARENT, key: "row-30-plan", revisions: [startAt + 1] })
    expect(resolveMissionDocKey(db, M, "row-30-plan")).toEqual({ documentId: parentDoc, authority: "parent" })
    const linkedDoc = addDoc(db, { folder: OTHER, key: "row-30-plan", revisions: [startAt + 1] })
    db.run("INSERT INTO mission_document (mission_id, document_id, revision_no, row_id, time_linked) VALUES (?, ?, 1, NULL, 1)", [M, linkedDoc])
    expect(resolveMissionDocKey(db, M, "row-30-plan")).toEqual({ documentId: linkedDoc, authority: "linked" })
    const ownDoc = addDoc(db, { folder: M, key: "row-30-plan", revisions: [startAt + 1] })
    expect(resolveMissionDocKey(db, M, "row-30-plan")).toEqual({ documentId: ownDoc, authority: "owner" })
    addDoc(db, { folder: OTHER, key: "row-31-only-other", revisions: [startAt + 1] })
    expect(resolveMissionDocKey(db, M, "row-31-only-other")).toBeNull()
    addRow(db, "30")
    start(db, "30", startAt)
    expect(refused(rowOutputEvidence(db, MISSION(project), { id: "30", kind: "draft" }, startAt, startAt + 60_000, [{ kind: "docKey", key: "row-31-only-other" }]))).toEqual({ code: "OUTPUT_MISSING", details: { row: "30", documentId: "row-31-only-other", cause: "document" } })
  })

  test("folder target: fresh non-empty file below passes; old files are stale; absent or empty folder is missing", () => {
    const { db, project } = openStore()
    addRow(db, "40")
    const startAt = clock()
    start(db, "40", startAt)
    const dir = `docs/${M}/06_out/`
    const run = (t: EvidenceTarget) => rowOutputEvidence(db, MISSION(project), { id: "40", kind: "draft" }, startAt, startAt + 60_000, [t])
    expect(refused(run({ kind: "folder", path: dir }))).toEqual({ code: "OUTPUT_MISSING", details: { row: "40", path: dir, cause: "missing" } })
    mkdirSync(path.join(project, dir), { recursive: true })
    writeOut(project, `${dir}empty.md`, "", startAt + 1000)
    expect(refused(run({ kind: "folder", path: dir }))).toEqual({ code: "OUTPUT_MISSING", details: { row: "40", path: dir, cause: "empty" } })
    writeOut(project, `${dir}a/b/old.md`, "old", startAt - 1000)
    expect(refused(run({ kind: "folder", path: dir }))).toEqual({ code: "OUTPUT_STALE", details: { row: "40", path: dir, modifiedAt: startAt - 1000, startedAt: startAt } })
    // deeper than the walk depth is not looked at
    writeOut(project, `${dir}a/b/c/d/deep.md`, "deep", startAt + 1000)
    expect(refused(run({ kind: "folder", path: dir }))?.code).toBe("OUTPUT_STALE")
    writeOut(project, `${dir}a/b/fresh.md`, "fresh", startAt + 1000)
    expect(run({ kind: "folder", path: dir }).ok).toBe(true)
    expect(OUTPUT_EVIDENCE_FOLDER_MAX_DEPTH).toBe(3)
    expect(OUTPUT_EVIDENCE_FOLDER_MAX_ENTRIES).toBe(500)
  })

  test("a symbolic link inside a declared folder is not followed", () => {
    const { db, project } = openStore()
    addRow(db, "41")
    const startAt = clock()
    start(db, "41", startAt)
    const elsewhere = path.join(path.dirname(project), "elsewhere41")
    writeOut(elsewhere, "fresh.md", "fresh", startAt + 1000)
    const dir = `docs/${M}/06_out/`
    mkdirSync(path.join(project, dir), { recursive: true })
    symlinkSync(path.join(elsewhere, "fresh.md"), path.join(project, dir, "fresh.md"))
    symlinkSync(elsewhere, path.join(project, dir, "sub"))
    expect(refused(rowOutputEvidence(db, MISSION(project), { id: "41", kind: "draft" }, startAt, startAt + 60_000, [{ kind: "folder", path: dir }]))?.code).toBe("OUTPUT_MISSING")
  })

  test("a path that is not plain (.., backslash, absolute, empty segment) is never resolved", () => {
    const { db, project } = openStore()
    addRow(db, "42")
    const startAt = clock()
    start(db, "42", startAt)
    writeOut(path.dirname(project), "outside.md", "x", startAt + 1000)
    for (const rel of ["../outside.md", `docs/${M}//x.md`, `docs\\${M}\\x.md`, path.join(path.dirname(project), "outside.md")]) {
      expect(refused(rowOutputEvidence(db, MISSION(project), { id: "42", kind: "draft" }, startAt, startAt + 60_000, [file(rel)]))?.details).toMatchObject({ cause: "missing" })
    }
    expect(refused(rowOutputEvidence(db, { id: M, projectDir: null }, { id: "42", kind: "draft" }, startAt, startAt + 60_000, [file(`docs/${M}/x.md`)]))?.details).toMatchObject({ cause: "missing" })
  })

  test("rowStartRevisions: the {docId: current_revision_no} map the move to running stores (F2/F3 that resolve, with authority)", () => {
    const { db } = openStore()
    const own = addDoc(db, { folder: M, key: "row-50-memo", revisions: [1, 2, 3] })
    const foreign = addDoc(db, { folder: OTHER, revisions: [1] })
    expect(rowStartRevisions(db, M, [{ kind: "docKey", key: "row-50-memo" }, { kind: "document", id: foreign }, { kind: "file", path: "docs/x.md" }, { kind: "docKey", key: "row-50-none" }])).toEqual({ [own]: 3 })
  })

  test("evidenceTargetOf maps row 51's OutputTarget forms onto the gate's targets", () => {
    expect(evidenceTargetOf({ form: "F1", kind: "file", raw: "05_x/a.md", path: `docs/${M}/05_x/a.md` })).toEqual({ kind: "file", path: `docs/${M}/05_x/a.md` })
    expect(evidenceTargetOf({ form: "F1R", kind: "folder", raw: "docs/00_register/", path: "docs/00_register" })).toEqual({ kind: "folder", path: "docs/00_register" })
    expect(evidenceTargetOf({ form: "F2", kind: "document", raw: "row-5-memo", docKey: "row-5-memo", ownerRow: "5" })).toEqual({ kind: "docKey", key: "row-5-memo" })
    expect(evidenceTargetOf({ form: "F3", kind: "document", raw: DOC_ID(1), documentId: DOC_ID(1) })).toEqual({ kind: "document", id: DOC_ID(1) })
    expect(evidenceTargetOf({ form: "F1", kind: "file", raw: "x" })).toBeNull()
  })
})
