// Swarm 1.3.8 row 80 (H138-09 "backfill"; spec MIG 5.2, 5.4, 13 record.test.ts; security RC-10).
//
// docs/00_register/backfill.json: valid round trip; every invalid shape reads as invalid (fail closed); a link at the
// record path or at docs/00_register is never followed; write by temporary file plus rename; the .bak copy of an
// invalid record is written by the same rule, so a pre-placed .bak link is replaced, never written through; caps.
import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import {
  BACKFILL_DOCUMENTS_MAX,
  BACKFILL_HISTORY_MAX,
  BACKFILL_MOVES_MAX,
  BACKFILL_RECORD_BAK_REL,
  BACKFILL_RECORD_MAX_BYTES,
  BACKFILL_RECORD_REL,
  parseBackfillRecord,
  readBackfillRecord,
  withBackfillRecordLock,
  writeBackfillRecord,
  type BackfillRecord,
} from "../../src/data-store/backfill-record.ts"
import { isDataToolError } from "../../src/data-store/codes.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel138-mig-record-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
let seq = 0
const project = () => {
  const dir = path.join(BASE, `p${++seq}`)
  mkdirSync(dir)
  return dir
}
const recPath = (dir: string) => path.join(dir, BACKFILL_RECORD_REL)
const put = (dir: string, body: string) => {
  mkdirSync(path.dirname(recPath(dir)), { recursive: true })
  writeFileSync(recPath(dir), body)
}

const NO: BackfillRecord = { version: 1, answer: "no", answeredAt: "2026-11-25T08:01:00Z", history: [], moves: [], olderFigures: [] }
const YES = {
  version: 1,
  answer: "yes",
  answeredAt: "2026-11-26T02:14:09Z",
  mission: "2026-11-26_backfill_vendor_study",
  offered: { files: 14, tables: 37, rows: 2140, truncated: false },
  history: [{ answer: "no", answeredAt: "2026-11-25T08:01:00Z" }],
  moves: [
    { path: "docs/research/02_collection.md", tableIndex: 3, source: "SRC-021", status: "moved", importId: "I-000041", upsertId: "U-000017", rows: 412, mission: "2026-11-26_backfill_vendor_study", row: "B4", at: "2026-11-26T03:10:00Z" },
    { path: "data/boq_2024.xlsx", status: "not-moved", reason: "DATA_IMPORT_TOO_LARGE", limit: "file", mission: "2026-11-26_backfill_vendor_study", row: "B9", at: "2026-11-26T03:30:00Z" },
  ],
  olderFigures: [{ documentId: "doc_vendor_report", revisionNo: 3, figures: 12, linkedAt: null }],
}

describe("row 80 record schema (MIG 5.2)", () => {
  test("the spec example is a valid record and round-trips through write and read", () => {
    const dir = project()
    const rec = parseBackfillRecord(YES)
    expect(rec).not.toBeNull()
    withBackfillRecordLock(dir, () => writeBackfillRecord(dir, rec!))
    const r = readBackfillRecord(dir)
    expect(r).toEqual({ state: "valid", record: rec! })
  })

  test("absent when there is no file (and no folder)", () => {
    expect(readBackfillRecord(project())).toEqual({ state: "absent" })
  })

  const bad: Array<[string, unknown]> = [
    ["version 2", { ...NO, version: 2 }],
    ["answer maybe", { ...NO, answer: "maybe" }],
    ["mission with no", { ...NO, mission: "2026-11-26_x" }],
    ["yes without mission", { ...NO, answer: "yes" }],
    ["bad ISO", { ...NO, answeredAt: "2026-11-25 08:01" }],
    ["unknown top-level key", { ...NO, approved: true }],
    ["history over cap", { ...NO, history: Array.from({ length: BACKFILL_HISTORY_MAX + 1 }, () => ({ answer: "no", answeredAt: NO.answeredAt })) }],
    ["moves over cap", { ...NO, moves: Array.from({ length: BACKFILL_MOVES_MAX + 1 }, (_, i) => ({ path: `f${i}.md`, status: "moved" })) }],
    ["olderFigures over cap", { ...NO, olderFigures: Array.from({ length: BACKFILL_DOCUMENTS_MAX + 1 }, (_, i) => ({ documentId: `d${i}`, revisionNo: 1, linkedAt: null })) }],
    ["not-moved without reason", { ...NO, moves: [{ path: "a.md", status: "not-moved" }] }],
    ["reason on a moved entry", { ...NO, moves: [{ path: "a.md", status: "moved", reason: "X_Y" }] }],
    ["bad import id", { ...NO, moves: [{ path: "a.md", status: "moved", importId: "I-1" }] }],
  ]
  for (const [name, body] of bad) {
    test(`invalid: ${name}`, () => {
      expect(parseBackfillRecord(body)).toBeNull()
      const dir = project()
      put(dir, JSON.stringify(body))
      expect(readBackfillRecord(dir).state).toBe("invalid")
    })
  }

  test("invalid: bad JSON and a file over the size cap", () => {
    const a = project()
    put(a, "{not json")
    expect(readBackfillRecord(a)).toEqual({ state: "invalid", fault: "json" })
    const b = project()
    put(b, " ".repeat(BACKFILL_RECORD_MAX_BYTES + 1))
    expect(readBackfillRecord(b)).toEqual({ state: "invalid", fault: "too-large" })
  })
})

describe("row 80 record file safety (MIG 5.4, RC-10)", () => {
  test("a link at the record path reads invalid and is never followed (the target is not read)", () => {
    const dir = project()
    const outside = path.join(BASE, `outside-${seq}.json`)
    writeFileSync(outside, JSON.stringify(NO))
    mkdirSync(path.dirname(recPath(dir)), { recursive: true })
    symlinkSync(outside, recPath(dir))
    expect(readBackfillRecord(dir)).toEqual({ state: "invalid", fault: "not-file" })
  })

  test("a link at docs/00_register reads invalid, and a write through it is refused DATA_BACKFILL_RECORD_INVALID", () => {
    const dir = project()
    const elsewhere = path.join(BASE, `elsewhere-${seq}`)
    mkdirSync(elsewhere)
    writeFileSync(path.join(elsewhere, "backfill.json"), JSON.stringify(NO))
    mkdirSync(path.join(dir, "docs"))
    symlinkSync(elsewhere, path.join(dir, "docs", "00_register"))
    expect(readBackfillRecord(dir).state).toBe("invalid")
    let err: unknown
    try {
      withBackfillRecordLock(dir, () => writeBackfillRecord(dir, NO))
    } catch (e) {
      err = e
    }
    expect(isDataToolError(err) && err.code).toBe("DATA_BACKFILL_RECORD_INVALID")
    expect(readdirSync(elsewhere)).toEqual(["backfill.json"])
  })

  test("a file where docs/ should be reads invalid (fail closed), not absent", () => {
    const dir = project()
    writeFileSync(path.join(dir, "docs"), "x")
    expect(readBackfillRecord(dir).state).toBe("invalid")
  })

  test("write creates docs/00_register/, leaves no temporary file, and replaces the old record by rename", () => {
    const dir = project()
    withBackfillRecordLock(dir, () => writeBackfillRecord(dir, NO))
    const ino1 = lstatSync(recPath(dir)).ino
    withBackfillRecordLock(dir, () => writeBackfillRecord(dir, { ...NO, answeredAt: "2026-11-25T09:00:00Z" }))
    expect(lstatSync(recPath(dir)).ino).not.toBe(ino1)
    expect(readdirSync(path.dirname(recPath(dir)))).toEqual(["backfill.json"])
  })

  test("record_bak_link_not_followed: replacing an invalid record keeps its bytes in .bak; a .bak link is replaced, its target untouched", () => {
    const dir = project()
    put(dir, "{broken")
    const victim = path.join(BASE, `victim-${seq}.txt`)
    writeFileSync(victim, "keep me")
    symlinkSync(victim, path.join(dir, BACKFILL_RECORD_BAK_REL))
    const w = withBackfillRecordLock(dir, () => writeBackfillRecord(dir, NO, { keepOld: true }))
    expect(w.bak).toBe(true)
    expect(readFileSync(victim, "utf8")).toBe("keep me")
    const bak = path.join(dir, BACKFILL_RECORD_BAK_REL)
    expect(lstatSync(bak).isSymbolicLink()).toBe(false)
    expect(readFileSync(bak, "utf8")).toBe("{broken")
    expect(readBackfillRecord(dir).state).toBe("valid")
  })

  test("one writer per project folder: a nested writer gets DATA_BUSY", () => {
    const dir = project()
    let code: unknown
    withBackfillRecordLock(dir, () => {
      try {
        withBackfillRecordLock(dir, () => undefined)
      } catch (e) {
        code = isDataToolError(e) ? e.code : e
      }
    })
    expect(code).toBe("DATA_BUSY")
    expect(existsSync(recPath(dir))).toBe(false)
  })
})
