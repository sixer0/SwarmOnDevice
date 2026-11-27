// Swarm 1.3.8 row 81 (H138-09 "backfill"; spec MIG 6.2 record rules, 8.1, 8.2, 9, 13 record-move.test.ts; U28 Q3).
//
// `studio_data_backfill {action: "record"}`: what each backfilled source moved (moved / partial / not-moved with its
// reason), checked against `meta_import` (the calling mission's import, the file's current hash, the same part, never
// more rows than imported), and finished documents marked as older figures without being edited. Needs a running row
// of the backfill mission; links are never followed; `status` counts a hand-edited move as unverified; an invalid record
// is refused with DATA_BACKFILL_RECORD_INVALID.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { createHash } from "node:crypto"
import { BACKFILL_RECORD_REL, readBackfillRecord, writeBackfillRecord } from "../../src/data-store/backfill-record.ts"
import { BACKFILL_MISSION_SOURCES_MAX } from "../../src/data-store/constants.ts"
import { isDataToolError } from "../../src/data-store/codes.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { resolveDataPath } from "../../src/data-store/data-path.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import { backfillAnswer, backfillRecord, backfillRecordResult, backfillStatus, type BackfillRecordInput } from "../../src/mcp-host/data/backfill-tool.ts"
import { dataHostExtension } from "../../src/mcp-host/data/extension.ts"
import type { DataMissionLookup } from "../../src/mcp-host/data/preamble.ts"
import type { HostToolExtension, HostToolSession } from "../../src/mcp-host/tool-table.ts"
import { isStoreError } from "../../src/store/errors.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel138-mig-move-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
const HOME = path.join(BASE, "home")
mkdirSync(HOME)

const table = (rows: number) => ["| a | b |", "| --- | --- |", ...Array.from({ length: rows }, (_, r) => `| ${r} | x${r} |`)].join("\n")
const sha = (s: string) => createHash("sha256").update(s).digest("hex")
const M = "2026-11-26_backfill_p"
const OTHER = "2026-11-26_other_work"
const now = () => Date.parse("2026-11-26T03:10:00.500Z")
// 1.3.9 row 71 (C-23): an attested session proves the person (CONSENT B1 step 3), so these fixtures still record answers.
const session = (fileRoot: string): HostToolSession => ({ sessionId: "s-1", agentId: "swarm", fileRoot, attested: true }) as HostToolSession

type Mission = { status: string; dir: string | null; rows: Record<string, string> }

let seq = 0
/** A project with two raw files, a backfill mission (draft at answer time, then running row 2) and another mission. */
function project() {
  const root = path.join(BASE, `s${++seq}`)
  const dir = path.join(root, "project")
  const files = { "docs/research/02_collection.md": `${table(20)}\n\n${table(30)}\n`, "data/boq.csv": "a,b\n1,2\n3,4\n" }
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    writeFileSync(path.join(dir, rel), body)
  }
  const missions: Record<string, Mission> = {
    [M]: { status: "draft", dir, rows: { "1": "pending", "2": "pending" } },
    [OTHER]: { status: "running", dir, rows: { "1": "running" } },
  }
  const lookup: DataMissionLookup = (id) => {
    const m = missions[id]
    return m ? { id, status: m.status, projectDir: m.dir, rowStatus: (r) => m.rows[r] } : null
  }
  backfillAnswer({ action: "answer", answer: "yes", mission: M }, session(dir), { missions: lookup, now })
  missions[M] = { status: "running", dir, rows: { "1": "done", "2": "running" } }
  return { root, dir, files, missions, lookup }
}

/** The project database (G-1a/G-1b) with `meta_import` rows (foreign keys off: no source/dataset rows needed). */
function imports(p: { dir: string; root: string }, rows: Array<{ id: string; sha: string; mission: string; rows?: number; tableIndex?: number }>) {
  const r = openDataFile(resolveDataPath(p.dir, p.root), { create: true })
  if ("missing" in r) throw new Error("fixture: data file not created")
  try {
    applySystemMigrations(r.db, { release: "1.3.8", now: () => 1_900_000_000_000 })
    r.db.exec("PRAGMA foreign_keys = OFF")
    for (const x of rows) {
      r.db.run(
        `INSERT INTO meta_import (id, source, dataset, file_sha256, rows, table_index, mission, mission_row, created_at) VALUES (?, 'SRC-001', 'ds', ?, ?, ?, ?, '2', '2026-11-26T03:00:00.000Z')`,
        [x.id, x.sha, x.rows ?? 20, x.tableIndex ?? null, x.mission],
      )
    }
  } finally {
    r.db.close()
  }
}

const MD = "docs/research/02_collection.md"
const rec = (p: ReturnType<typeof project>, input: Omit<BackfillRecordInput, "action">) => backfillRecord({ action: "record", ...input }, session(p.dir), { missions: p.lookup, now })

function refusal(fn: () => unknown): { code: string; details: Record<string, unknown> } | undefined {
  try {
    fn()
  } catch (e) {
    if (isStoreError(e) || isDataToolError(e)) return { code: e.code, details: (e.details ?? {}) as Record<string, unknown> }
    throw e
  }
  return undefined
}
const moves = (dir: string) => {
  const r = readBackfillRecord(dir)
  if (r.state !== "valid") throw new Error(`record ${r.state}`)
  return r.record
}

describe("row 81 record move: moved, partial, not-moved (MIG 6.2, 8.1)", () => {
  test("moved: the import of this mission and this file hash is recorded with mission, row, time and the import's rows", () => {
    const p = project()
    imports(p, [{ id: "I-000041", sha: sha(p.files[MD]), mission: M, rows: 20, tableIndex: 1 }])
    const out = rec(p, { mission: M, row: "2", move: { path: MD, tableIndex: 1, source: "SRC-021", status: "moved", importId: "I-000041", upsertId: "U-000017" } })
    expect(out).toMatchObject({ kind: "move", replaced: false, moves: { moved: 1, partial: 0, notMoved: 0 } })
    expect(moves(p.dir).moves).toEqual([
      { path: MD, tableIndex: 1, source: "SRC-021", status: "moved", importId: "I-000041", upsertId: "U-000017", rows: 20, mission: M, row: "2", at: "2026-11-26T03:10:00Z" },
    ])
  })

  test("partial: imported with an upsert refusal named in reason; a second record of the same key replaces the first", () => {
    const p = project()
    imports(p, [{ id: "I-000002", sha: sha(p.files[MD]), mission: M, rows: 30, tableIndex: 2 }])
    rec(p, { mission: M, row: "2", move: { path: MD, tableIndex: 2, status: "partial", importId: "I-000002" } })
    const out = rec(p, { mission: M, row: "2", move: { path: MD, tableIndex: 2, status: "partial", importId: "I-000002", rows: 12, reason: "DATA_UPSERT_CONFLICT" } })
    expect(out).toMatchObject({ replaced: true, moves: { moved: 0, partial: 1, notMoved: 0 } })
    expect(moves(p.dir).moves).toMatchObject([{ status: "partial", rows: 12, reason: "DATA_UPSERT_CONFLICT" }])
  })

  test("not-moved: the refusal code and its limit, no database needed; the row is dropped by the agent", () => {
    const p = project()
    const out = rec(p, { mission: M, row: "2", move: { path: "data/boq.csv", status: "not-moved", reason: "DATA_IMPORT_TOO_LARGE", limit: "file" } })
    expect(out.moves).toEqual({ moved: 0, partial: 0, notMoved: 1 })
    expect(out.sentence).toContain("DATA_IMPORT_TOO_LARGE")
    expect(moves(p.dir).moves).toMatchObject([{ path: "data/boq.csv", status: "not-moved", reason: "DATA_IMPORT_TOO_LARGE", limit: "file", mission: M, row: "2" }])
  })

  test("not-moved without reason, or with an import id, is refused; reason on moved is refused", () => {
    const p = project()
    expect(refusal(() => rec(p, { mission: M, row: "2", move: { path: "data/boq.csv", status: "not-moved" } }))).toMatchObject({ code: "SCHEMA_INVALID", details: { field: "reason", reason: "required-with-not-moved" } })
    expect(refusal(() => rec(p, { mission: M, row: "2", move: { path: "data/boq.csv", status: "not-moved", reason: "X_Y", importId: "I-000001" } }))?.details).toMatchObject({ reason: "not-with-not-moved" })
    expect(refusal(() => rec(p, { mission: M, row: "2", move: { path: "data/boq.csv", status: "moved", importId: "I-000001", reason: "X_Y" } }))?.details).toMatchObject({ field: "reason" })
    expect(readFileSync(path.join(p.dir, BACKFILL_RECORD_REL), "utf8")).not.toContain("boq")
  })
})

describe("row 130d record move: one mission takes at most BACKFILL_MISSION_SOURCES_MAX sources (MIG 7.2)", () => {
  test("a further source past 480 is refused mission-sources-full; a recorded file (another part, or a replacement) still records", () => {
    expect(BACKFILL_MISSION_SOURCES_MAX).toBe(480)
    const p = project()
    const r = moves(p.dir)
    const full = Array.from({ length: BACKFILL_MISSION_SOURCES_MAX }, (_, i) => ({ path: `data/f${i}.csv`, status: "not-moved" as const, reason: "DATA_IMPORT_FORMAT", mission: M, row: "2", at: "2026-11-26T03:00:00Z" }))
    writeBackfillRecord(p.dir, { ...r, moves: full })
    const before = readFileSync(path.join(p.dir, BACKFILL_RECORD_REL), "utf8")
    const no = refusal(() => rec(p, { mission: M, row: "2", move: { path: "data/boq.csv", status: "not-moved", reason: "DATA_IMPORT_TOO_LARGE" } }))
    expect(no).toMatchObject({ code: "SCHEMA_INVALID", details: { field: "move", reason: "mission-sources-full", limit: 480 } })
    expect(readFileSync(path.join(p.dir, BACKFILL_RECORD_REL), "utf8")).toBe(before)
    expect(rec(p, { mission: M, row: "2", move: { path: "data/f7.csv", status: "not-moved", reason: "DATA_IMPORT_TOO_LARGE" } }).replaced).toBe(true)
    expect(rec(p, { mission: M, row: "2", move: { path: "data/f7.csv", tableIndex: 2, status: "not-moved", reason: "DATA_IMPORT_FORMAT" } }).replaced).toBe(false)
    expect(moves(p.dir).moves).toHaveLength(BACKFILL_MISSION_SOURCES_MAX + 1)
  })

  test("sources recorded by an earlier mission do not count against the current one", () => {
    const p = project()
    const r = moves(p.dir)
    const old = Array.from({ length: BACKFILL_MISSION_SOURCES_MAX }, (_, i) => ({ path: `data/f${i}.csv`, status: "not-moved" as const, reason: "DATA_IMPORT_FORMAT", mission: "2026-11-20_backfill_p", row: "2", at: "2026-11-20T03:00:00Z" }))
    writeBackfillRecord(p.dir, { ...r, moves: old })
    expect(rec(p, { mission: M, row: "2", move: { path: "data/boq.csv", status: "not-moved", reason: "DATA_IMPORT_TOO_LARGE" } }).replaced).toBe(false)
  })
})

describe("row 81 record move: who may record (MIG 6.2)", () => {
  test("needs a running row of the backfill mission (DATA_ROW_NOT_RUNNING): no row, a done row, an unknown row", () => {
    const p = project()
    const m = { path: "data/boq.csv", status: "not-moved" as const, reason: "X_Y" }
    expect(refusal(() => rec(p, { mission: M, move: m }))?.code).toBe("DATA_ROW_NOT_RUNNING")
    expect(refusal(() => rec(p, { mission: M, row: "1", move: m }))?.code).toBe("DATA_ROW_NOT_RUNNING")
    expect(refusal(() => rec(p, { mission: M, row: "9", move: m }))?.code).toBe("DATA_ROW_NOT_RUNNING")
    expect(refusal(() => rec(p, { mission: "2026-11-26_nope", row: "1", move: m }))?.code).toBe("MISSION_NOT_FOUND")
    expect(moves(p.dir).moves).toEqual([])
  })

  test("another mission of the same folder cannot record moves (not-the-backfill-mission); a mission of another folder is PATH_OUTSIDE_ROOT", () => {
    const p = project()
    const m = { path: "data/boq.csv", status: "not-moved" as const, reason: "X_Y" }
    expect(refusal(() => rec(p, { mission: OTHER, row: "1", move: m }))).toMatchObject({ code: "SCHEMA_INVALID", details: { field: "mission", reason: "not-the-backfill-mission" } })
    p.missions[OTHER] = { status: "running", dir: path.join(BASE, "elsewhere"), rows: { "1": "running" } }
    expect(refusal(() => rec(p, { mission: OTHER, row: "1", document: { documentId: "d", revisionNo: 1 } }))?.code).toBe("PATH_OUTSIDE_ROOT")
  })

  test("moved with an import of another mission, another file hash, another part, or more rows than imported is refused", () => {
    const p = project()
    imports(p, [
      { id: "I-000001", sha: sha(p.files[MD]), mission: OTHER, tableIndex: 1 },
      { id: "I-000002", sha: sha("older bytes"), mission: M, tableIndex: 1 },
      { id: "I-000003", sha: sha(p.files[MD]), mission: M, rows: 20, tableIndex: 1 },
    ])
    const moved = (importId: string, extra: Record<string, unknown> = {}) => () => rec(p, { mission: M, row: "2", move: { path: MD, tableIndex: 1, status: "moved", importId, ...extra } })
    expect(refusal(moved("I-000001"))?.details).toEqual({ field: "importId", reason: "other-mission" })
    expect(refusal(moved("I-000002"))?.details).toEqual({ field: "importId", reason: "file-changed" })
    expect(refusal(moved("I-000009"))?.details).toEqual({ field: "importId", reason: "not-found" })
    expect(refusal(moved("I-000003", { tableIndex: 2 }))?.details).toEqual({ field: "importId", reason: "part-mismatch" })
    expect(refusal(moved("I-000003", { rows: 21 }))?.details).toEqual({ field: "rows", reason: "exceeds-import", limit: 20 })
    expect(refusal(() => rec(p, { mission: M, row: "2", move: { path: MD, status: "moved" } }))?.details).toMatchObject({ field: "importId", reason: "required" })
    expect(moves(p.dir).moves).toEqual([])
  })

  test("moved with no project database is refused (no-database), never trusted", () => {
    const p = project()
    expect(refusal(() => rec(p, { mission: M, row: "2", move: { path: MD, status: "moved", importId: "I-000001" } }))?.details).toEqual({ field: "importId", reason: "no-database" })
  })
})

describe("row 81 record: links are never followed (MIG 5.4, 12)", () => {
  test("a source path that is a link (to the imported bytes) is refused file-unreadable; a link folder on the way too", () => {
    const p = project()
    imports(p, [{ id: "I-000001", sha: sha(p.files[MD]), mission: M, tableIndex: 1 }])
    symlinkSync(path.join(p.dir, MD), path.join(p.dir, "docs", "alias.md"))
    symlinkSync(path.join(p.dir, "docs", "research"), path.join(p.dir, "docs", "linked"))
    for (const via of ["docs/alias.md", "docs/linked/02_collection.md"]) {
      expect(refusal(() => rec(p, { mission: M, row: "2", move: { path: via, tableIndex: 1, status: "moved", importId: "I-000001" } }))?.details).toEqual({
        field: "importId",
        reason: "file-unreadable",
        file: "not-file",
      })
    }
    expect(refusal(() => rec(p, { mission: M, row: "2", move: { path: "../outside.md", status: "not-moved", reason: "X_Y" } }))?.code).toBe("PATH_OUTSIDE_ROOT")
  })

  test("a record that is a link reads invalid: record is refused DATA_BACKFILL_RECORD_INVALID and the link target is untouched", () => {
    const p = project()
    const target = path.join(p.root, "elsewhere.json")
    writeFileSync(target, readFileSync(path.join(p.dir, BACKFILL_RECORD_REL)))
    const before = readFileSync(target, "utf8")
    rmSync(path.join(p.dir, BACKFILL_RECORD_REL))
    symlinkSync(target, path.join(p.dir, BACKFILL_RECORD_REL))
    expect(refusal(() => rec(p, { mission: M, row: "2", move: { path: "data/boq.csv", status: "not-moved", reason: "X_Y" } }))).toMatchObject({
      code: "DATA_BACKFILL_RECORD_INVALID",
      details: { reason: "not-file" },
    })
    expect(readFileSync(target, "utf8")).toBe(before)
  })

  test("record on an invalid (bad JSON) record gives DATA_BACKFILL_RECORD_INVALID; on no record at all, SCHEMA_INVALID no-answer-recorded", () => {
    const p = project()
    writeFileSync(path.join(p.dir, BACKFILL_RECORD_REL), "{ not json")
    expect(refusal(() => rec(p, { mission: M, row: "2", document: { documentId: "d", revisionNo: 1 } }))).toMatchObject({ code: "DATA_BACKFILL_RECORD_INVALID", details: { reason: "json" } })
    rmSync(path.join(p.dir, BACKFILL_RECORD_REL))
    expect(refusal(() => rec(p, { mission: M, row: "2", document: { documentId: "d", revisionNo: 1 } }))?.details).toMatchObject({ reason: "no-answer-recorded" })
  })
})

describe("row 81 record document: older figures, never edited (MIG 9, U28 Q3)", () => {
  test("any running mission of the folder lists a document; the count of cited figures is kept; linked sets linkedAt", () => {
    const p = project()
    const listed = rec(p, { mission: M, row: "2", document: { documentId: "doc_vendor_report", revisionNo: 3, figures: ["412 vendors", "2 140 rows"] } })
    expect(listed).toMatchObject({ kind: "document", replaced: false, olderFigures: 1, entry: { documentId: "doc_vendor_report", revisionNo: 3, figures: 2, linkedAt: null } })
    expect(listed.sentence).toContain("tidak diubah")
    const linked = rec(p, { mission: OTHER, row: "1", document: { documentId: "doc_vendor_report", revisionNo: 4, linked: true } })
    expect(linked).toMatchObject({ replaced: true, olderFigures: 1, entry: { revisionNo: 4, figures: 2, linkedAt: "2026-11-26T03:10:00Z" } })
    expect(moves(p.dir).olderFigures).toEqual([{ documentId: "doc_vendor_report", revisionNo: 4, figures: 2, linkedAt: "2026-11-26T03:10:00Z" }])
  })

  test("record never needs the project database and creates none; only the record file changes", () => {
    const p = project()
    rec(p, { mission: M, row: "2", document: { documentId: "d1", revisionNo: 1 } })
    expect(readBackfillRecord(p.dir).state).toBe("valid")
    expect(() => readFileSync(path.join(p.dir, "docs", "00_register", "data", "project.sqlite"))).toThrow()
  })

  test("move and document together, or neither, or with answer, is refused", () => {
    const p = project()
    expect(refusal(() => rec(p, { mission: M, row: "2" }))?.details).toMatchObject({ reason: "one-of-move-or-document" })
    expect(refusal(() => rec(p, { mission: M, row: "2", document: { documentId: "d", revisionNo: 1 }, move: { path: "a.md", status: "not-moved", reason: "X_Y" } }))?.details).toMatchObject({ reason: "one-of-move-or-document" })
    expect(refusal(() => rec(p, { mission: M, row: "2", answer: "yes", document: { documentId: "d", revisionNo: 1 } }))?.details).toMatchObject({ field: "answer" })
  })
})

describe("row 81 status re-check (MIG 8.2): a hand-edited move is unverified", () => {
  test("a recorded move verifies; a changed file, a forged import id and a removed database are each unverified", async () => {
    const p = project()
    imports(p, [{ id: "I-000001", sha: sha(p.files[MD]), mission: M, tableIndex: 1 }, { id: "I-000002", sha: sha(p.files["data/boq.csv"]), mission: M }])
    rec(p, { mission: M, row: "2", move: { path: MD, tableIndex: 1, status: "moved", importId: "I-000001" } })
    rec(p, { mission: M, row: "2", move: { path: "data/boq.csv", status: "moved", importId: "I-000002" } })
    const st = () => backfillStatus(session(p.dir), { missions: p.lookup, homeDir: HOME })
    expect((await st()).moves).toEqual({ moved: 2, partial: 0, notMoved: 0, unverified: 0 })

    // hand edit: a move claiming an import id the database does not hold
    const file = path.join(p.dir, BACKFILL_RECORD_REL)
    const r = JSON.parse(readFileSync(file, "utf8"))
    r.moves.push({ path: MD, tableIndex: 2, status: "moved", importId: "I-000099", rows: 30 })
    writeFileSync(file, JSON.stringify(r))
    expect((await st()).moves).toEqual({ moved: 3, partial: 0, notMoved: 0, unverified: 1 })

    // the CSV changes after its import
    writeFileSync(path.join(p.dir, "data/boq.csv"), "a,b\n9,9\n")
    expect((await st()).moves.unverified).toBe(2)

    // no database at all: nothing is borne out
    rmSync(path.join(p.dir, "docs", "00_register", "data"), { recursive: true, force: true })
    expect((await st()).moves.unverified).toBe(3)
  })
})

describe("row 81 tool level: the record dispatch and the fence", () => {
  test("record through the host extension: counts in clear, the path only inside the untrusted fence", async () => {
    const p = project()
    const store = {
      missions: {
        get: (id: string) => {
          const m = p.missions[id]
          return m ? { mission: { id, status: m.status, rows: Object.entries(m.rows).map(([rid, status]) => ({ id: rid, status })), project: { dir: m.dir } } } : null
        },
        recordFinding: () => undefined,
      },
    }
    const exts = dataHostExtension(store as never, { host: {} as never, query: {} as never, log: () => undefined, release: "1.3.8-test", now: () => new Date(now()) })
    const tool = exts.find((e) => e.name === "studio_data_backfill") as HostToolExtension
    const r = await tool.call({ action: "record", mission: M, row: "2", move: { path: "data/vendor-xyz.csv", status: "not-moved", reason: "DATA_IMPORT_FORMAT", limit: "table-not-found" } }, session(p.dir))
    expect(r.isError).toBeUndefined()
    const sc = r.structuredContent as Record<string, any>
    expect(sc).toMatchObject({ ok: true, action: "record", kind: "move", moves: { moved: 0, partial: 0, notMoved: 1 }, untrustedFields: ["entry"] })
    const text = (r.content[0] as { text: string }).text
    const fenceAt = text.indexOf("<data-tak-tepercaya")
    expect(fenceAt).toBeGreaterThan(0)
    expect(text.indexOf("vendor-xyz")).toBeGreaterThan(fenceAt)
    expect(backfillRecordResult).toBeDefined()
  })
})
