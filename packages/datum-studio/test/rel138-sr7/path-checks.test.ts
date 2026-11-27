// 1.3.8 row 94 (SR-7, H138-13; spec DATA 4.1, decision D-3).
//
// output-gate.ts and output-target.ts judge path segments with deliverable-path.ts `isPlainSegment` and walk the disk
// with `walkProjectPath`, instead of their own copies. One behaviour change (D-3): an output path with a control
// character is no longer a target at parse time (like a `..` path); a done on a row whose only target it was closes
// unproven (`OUTPUT_UNRESOLVED`). The gate still refuses the same path when a target is handed in directly.
import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import { applyMigrations } from "../../src/store/migrations/index.ts"
import { pinBuiltinMissionTypes } from "../../src/store/mission/index.ts"
import { deliverablePath, isPlainSegment, walkProjectPath } from "../../src/store/mission/deliverable-path.ts"
import { evidenceTargetOf, rowOutputEvidence, type EvidenceTarget } from "../../src/store/mission/output-gate.ts"
import { DELIVERABLES_FOLDER, parseRowOutput } from "../../src/store/mission/output-target.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel138-sr7-"))
const M = "2026-11-25_sr7-paths"
let tick = 1_900_000_000_000
const clock = () => (tick += 1000)

let seq = 0
function openStore(): { db: SqliteDb; project: string } {
  const dir = path.join(BASE, `s${++seq}`)
  const project = path.join(dir, "project")
  mkdirSync(project, { recursive: true })
  const db = openSqlite(path.join(dir, "datum-studio.sqlite"))
  applyMigrations(db, { release: "1.3.8", now: clock })
  pinBuiltinMissionTypes(db, clock(), () => {})
  db.exec("PRAGMA foreign_keys = OFF")
  db.run("INSERT INTO mission (id, title, type_id, type_version, owner, project_dir, time_created, time_updated) VALUES (?, 't', 'feature-release', 1, 'master-controller', ?, 1, 1)", [M, project])
  return { db, project }
}

function addRow(db: SqliteDb, rowId: string, output: string) {
  db.run(
    "INSERT INTO mission_row (mission_id, row_id, phase_id, kind, title, agent, model_tier, size, output, verification, note, ord, time_created, time_updated) VALUES (?, ?, 'implementation', 'implementation', 't', 'coder-execution', 'thinker', 'S', ?, 'v', '', 1, 1, 1)",
    [M, rowId, output],
  )
  db.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, to_status, detail, time_created) VALUES (?, ?, 'controller', 'row-add', 'pending', ?, ?)", [M, rowId, JSON.stringify({ plan: 1 }), clock()])
}

const CTRL = `docs/${M}/02_research/a\u0001.md`

describe("rel138 SR-7: one segment rule, one lstat walk", () => {
  test("sr7_control_char_not_a_target: parseRowOutput drops a control-character path like a `..` path (D-3)", () => {
    expect(parseRowOutput(CTRL, M, "1")).toEqual([])
    expect(parseRowOutput(`02_research/a\u007f.md`, M, "1")).toEqual([])
    expect(parseRowOutput(`docs/${M}/02_research/../a.md`, M, "1")).toEqual([])
    // the plain twin is still a target
    expect(parseRowOutput(`docs/${M}/02_research/a.md`, M, "1").map((t) => t.path)).toEqual([`docs/${M}/02_research/a.md`])
    expect(parseRowOutput(`deliverables/${M}/x\u001f.pdf docs/00_register/r\u0002.md`, M, "1")).toEqual([])
  })

  test("sr7_control_char_done_closes_unproven: a row whose only target had a control character closes OUTPUT_UNRESOLVED", () => {
    const { db, project } = openStore()
    addRow(db, "1", CTRL)
    // the file even exists on disk under that name: it is still not a target
    mkdirSync(path.join(project, `docs/${M}/02_research`), { recursive: true })
    writeFileSync(path.join(project, CTRL), "x")
    const targets = parseRowOutput(CTRL, M, "1", project).map(evidenceTargetOf).filter((t): t is EvidenceTarget => t !== null)
    const startAt = clock()
    const r = rowOutputEvidence(db, { id: M, projectDir: project }, { id: "1", kind: "implementation" }, startAt, startAt + 60_000, targets)
    expect(r.ok).toBe(true)
    expect(r).toMatchObject({ unresolved: "no-target", unproven: true })
    expect(String((r as { closed?: string }).closed)).toContain("OUTPUT_UNRESOLVED")
  })

  test("sr7_gate_still_refuses_hand_built_target: plainSegments refuses the control-character path at the gate", () => {
    const { db, project } = openStore()
    addRow(db, "2", "o")
    mkdirSync(path.join(project, `docs/${M}/02_research`), { recursive: true })
    writeFileSync(path.join(project, CTRL), "x")
    const startAt = clock() - 10_000
    const r = rowOutputEvidence(db, { id: M, projectDir: project }, { id: "2", kind: "implementation" }, startAt, startAt + 60_000, [{ kind: "file", path: CTRL }])
    expect(r.ok).toBe(false)
    expect(r.ok ? null : { code: r.error.code, details: r.error.details }).toEqual({ code: "OUTPUT_MISSING", details: { row: "2", path: CTRL, cause: "missing" } })
  })

  test("sr7_is_plain_segment_exported: the one segment rule", () => {
    for (const s of ["a.md", "02_research", "Rev A.001.pdf"]) expect(isPlainSegment(s)).toBe(true)
    for (const s of ["", ".", "..", "a/b", "a\\b", "a\u0000", "a\u001f", "a\u007f", 7, null]) expect(isPlainSegment(s)).toBe(false)
    expect(DELIVERABLES_FOLDER).toBe("11_deliverables")
  })

  test("sr7_walk_project_path: absent, link, not-dir and entry, with project-relative `at`", () => {
    const project = mkdtempSync(path.join(BASE, "walk-"))
    mkdirSync(path.join(project, "docs/m/11_deliverables"), { recursive: true })
    writeFileSync(path.join(project, "docs/m/11_deliverables/a.pdf"), "x")
    writeFileSync(path.join(project, "docs/flat"), "x")
    symlinkSync(path.join(project, "docs/m"), path.join(project, "docs/link"))
    expect(walkProjectPath(project, [])).toEqual({ kind: "absent" })
    expect(walkProjectPath(project, ["docs", "nope", "a"])).toEqual({ kind: "absent" })
    expect(walkProjectPath(project, ["docs", "link", "11_deliverables", "a.pdf"])).toEqual({ kind: "link", at: "docs/link" })
    expect(walkProjectPath(project, ["docs", "flat", "a"])).toEqual({ kind: "not-dir", at: "docs/flat" })
    const file = walkProjectPath(project, ["docs", "m", "11_deliverables", "a.pdf"])
    expect(file.kind).toBe("entry")
    if (file.kind === "entry") {
      expect(file.st.isFile()).toBe(true)
      expect(file.abs).toBe(path.join(project, "docs/m/11_deliverables/a.pdf"))
    }
    const dir = walkProjectPath(project, ["docs", "m"])
    expect(dir.kind === "entry" && dir.st.isDirectory()).toBe(true)
    // deliverablePath maps the walk to its unchanged result
    expect(deliverablePath(project, "m", "docs/m/11_deliverables/a.pdf")).toEqual({ ok: true, abs: path.join(project, "docs/m/11_deliverables/a.pdf"), present: true })
    expect(deliverablePath(project, "m", "docs/m/11_deliverables/b.pdf")).toEqual({ ok: true, abs: path.join(project, "docs/m/11_deliverables/b.pdf"), present: false })
    expect(deliverablePath(project, "m", "docs/m/11_deliverables")).toEqual({ ok: false, reason: "outside" })
    mkdirSync(path.join(project, "docs/m/11_deliverables/sub"))
    expect(deliverablePath(project, "m", "docs/m/11_deliverables/sub")).toEqual({ ok: false, reason: "not-file", at: "docs/m/11_deliverables/sub", abs: path.join(project, "docs/m/11_deliverables/sub") })
    expect(deliverablePath(project, "m", "docs/m/11_deliverables/a\u0001.pdf")).toEqual({ ok: false, reason: "outside" })
  })
})
