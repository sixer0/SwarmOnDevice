// Swarm 1.3.9 row 133 (H139-03; spec CONSENT B3, A3.1-A3.3; reconciliation C-14; security 04a R6).
//
// docs/00_register/backfill.proof.json: the typed-by-person proof is kept beside the record, never in it. The proof
// has no sha256 key (R6): a grep of the file for the quote text and its hash finds nothing. The reader ignores keys it
// does not know (forward compatibility) and reads a link, a non-file, an oversize, malformed or unbound file as
// "no proof" without throwing. backfill.json keeps the 1.3.8 key set. A failed proof write leaves the record unchanged.
import { afterAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import {
  BACKFILL_PROOF_MAX_BYTES,
  BACKFILL_PROOF_REL,
  BACKFILL_RECORD_REL,
  parseBackfillRecord,
  readBackfillProof,
  withBackfillRecordLock,
  writeBackfillProof,
  writeBackfillRecord,
  type BackfillRecord,
  type BackfillTypedProof,
} from "../../src/data-store/backfill-record.ts"
import { readBackfillProof as leafReadBackfillProof } from "../../src/store/project-file-read.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel139-proof-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
let seq = 0
const project = () => {
  const dir = path.join(BASE, `p${++seq}`)
  mkdirSync(dir)
  return dir
}
const proofPath = (dir: string) => path.join(dir, BACKFILL_PROOF_REL)
const putProof = (dir: string, body: string) => {
  mkdirSync(path.dirname(proofPath(dir)), { recursive: true })
  writeFileSync(proofPath(dir), body)
}

const MISSION = "2026-11-26_backfill_vendor_study"
const AT = "2026-11-26T02:14:09Z"
const YES_RECORD: BackfillRecord = { version: 1, answer: "yes", answeredAt: AT, mission: MISSION, history: [], moves: [], olderFigures: [] }
const NO_RECORD: BackfillRecord = { version: 1, answer: "no", answeredAt: AT, history: [], moves: [], olderFigures: [] }
const CHAT_YES: BackfillTypedProof = { version: 1, answer: "yes", answeredAt: AT, mission: MISSION, kind: "chat", messageID: "msg_01JDQ8Z3abc" }
const ATTESTED_NO: BackfillTypedProof = { version: 1, answer: "no", answeredAt: AT, kind: "attested" }

// A3.1: a literal copy of the 1.3.8 key list (backfill-record.ts RECORD_KEYS at f346ff35cd), so an edit of the
// constant cannot hide a drift.
const RECORD_KEYS_1_3_8 = ["version", "answer", "answeredAt", "mission", "offered", "history", "moves", "olderFigures"]

describe("A3.1 backfill.json keeps the 1.3.8 key set", () => {
  test("a record written beside a proof passes parseBackfillRecord and its keys are a subset of 1.3.8", () => {
    const dir = project()
    withBackfillRecordLock(dir, () => {
      writeBackfillProof(dir, CHAT_YES)
      writeBackfillRecord(dir, YES_RECORD)
    })
    const raw = JSON.parse(readFileSync(path.join(dir, BACKFILL_RECORD_REL), "utf8"))
    expect(parseBackfillRecord(raw)).not.toBeNull()
    for (const k of Object.keys(raw)) expect(RECORD_KEYS_1_3_8).toContain(k)
    expect(raw.version).toBe(1)
    expect(Object.keys(raw)).not.toContain("proof")
    expect(Object.keys(raw)).not.toContain("typedProof")
  })
})

describe("writeBackfillProof (C-14: no sha256)", () => {
  test("chat proof round trip binds to its record; the file has exactly the C-14 keys", () => {
    const dir = project()
    withBackfillRecordLock(dir, () => writeBackfillProof(dir, CHAT_YES))
    const raw = JSON.parse(readFileSync(proofPath(dir), "utf8"))
    expect(Object.keys(raw).sort()).toEqual(["answer", "answeredAt", "kind", "messageID", "mission", "version"])
    expect(readBackfillProof(dir, YES_RECORD)).toEqual({ state: "valid", proof: CHAT_YES })
  })

  test("attested no proof round trip has no mission and no messageID", () => {
    const dir = project()
    withBackfillRecordLock(dir, () => writeBackfillProof(dir, ATTESTED_NO))
    const raw = JSON.parse(readFileSync(proofPath(dir), "utf8"))
    expect(Object.keys(raw).sort()).toEqual(["answer", "answeredAt", "kind", "version"])
    expect(readBackfillProof(dir, NO_RECORD)).toEqual({ state: "valid", proof: ATTESTED_NO })
  })

  test("a sha256 or quote smuggled in by a caller is never written; grep finds neither the quote nor its hash", () => {
    const dir = project()
    const quote = "ya"
    const sha = createHash("sha256").update(quote).digest("hex")
    withBackfillRecordLock(dir, () => {
      writeBackfillProof(dir, { ...CHAT_YES, sha256: sha, quote } as unknown as BackfillTypedProof)
      writeBackfillRecord(dir, YES_RECORD)
    })
    for (const rel of [BACKFILL_PROOF_REL, BACKFILL_RECORD_REL]) {
      const text = readFileSync(path.join(dir, rel), "utf8")
      expect(text).not.toContain(sha)
      expect(text).not.toContain('"ya"')
      expect(text).not.toContain("sha256")
    }
  })

  test("a shape the reader would refuse is not written", () => {
    const dir = project()
    const bad = [
      { ...CHAT_YES, messageID: undefined },
      { ...CHAT_YES, messageID: "bad id!" },
      { ...ATTESTED_NO, messageID: "msg_1" },
      { ...ATTESTED_NO, mission: MISSION },
      { ...CHAT_YES, mission: undefined },
      { ...CHAT_YES, mission: "Not_A_Mission_Id" },
      { ...CHAT_YES, answeredAt: "yesterday" },
      { ...CHAT_YES, kind: "card" },
      { ...CHAT_YES, version: 2 },
    ]
    for (const p of bad) expect(() => withBackfillRecordLock(dir, () => writeBackfillProof(dir, p as unknown as BackfillTypedProof))).toThrow()
    expect(existsSync(proofPath(dir))).toBe(false)
  })

  test("written by temporary file and rename: no temporary file is left, a pre-placed link is replaced not followed", () => {
    const dir = project()
    const outside = path.join(BASE, `outside-${seq}.json`)
    writeFileSync(outside, "keep")
    mkdirSync(path.dirname(proofPath(dir)), { recursive: true })
    symlinkSync(outside, proofPath(dir))
    withBackfillRecordLock(dir, () => writeBackfillProof(dir, CHAT_YES))
    expect(readFileSync(outside, "utf8")).toBe("keep")
    expect(readBackfillProof(dir, YES_RECORD).state).toBe("valid")
    expect(readdirSync(path.dirname(proofPath(dir))).filter((n) => n.endsWith(".tmp"))).toEqual([])
  })

  test("a link at docs/00_register is refused, nothing written through it", () => {
    const dir = project()
    const elsewhere = path.join(BASE, `elsewhere-${seq}`)
    mkdirSync(elsewhere)
    mkdirSync(path.join(dir, "docs"))
    symlinkSync(elsewhere, path.join(dir, "docs", "00_register"))
    expect(() => withBackfillRecordLock(dir, () => writeBackfillProof(dir, CHAT_YES))).toThrow()
    expect(readdirSync(elsewhere)).toEqual([])
  })
})

describe("A3.2 readBackfillProof: unknown keys ignored, faults are no proof, never throws", () => {
  test("an extra unknown key is accepted and dropped", () => {
    const dir = project()
    putProof(dir, JSON.stringify({ ...CHAT_YES, futureField: { a: 1 }, sha256: "0".repeat(64) }))
    expect(readBackfillProof(dir, YES_RECORD)).toEqual({ state: "valid", proof: CHAT_YES })
  })

  test("absent", () => {
    expect(readBackfillProof(project(), YES_RECORD)).toEqual({ state: "absent" })
  })

  test("a link at the proof path is no proof", () => {
    const dir = project()
    const target = path.join(BASE, `target-${seq}.json`)
    writeFileSync(target, JSON.stringify(CHAT_YES))
    mkdirSync(path.dirname(proofPath(dir)), { recursive: true })
    symlinkSync(target, proofPath(dir))
    expect(readBackfillProof(dir, YES_RECORD)).toEqual({ state: "none", fault: "not-file" })
  })

  test("a folder at the proof path is no proof", () => {
    const dir = project()
    mkdirSync(proofPath(dir), { recursive: true })
    expect(readBackfillProof(dir, YES_RECORD)).toEqual({ state: "none", fault: "not-file" })
  })

  test(`a file over ${BACKFILL_PROOF_MAX_BYTES} bytes is no proof`, () => {
    expect(BACKFILL_PROOF_MAX_BYTES).toBe(1024)
    const dir = project()
    const body = JSON.stringify({ ...CHAT_YES, pad: "x".repeat(BACKFILL_PROOF_MAX_BYTES) })
    putProof(dir, body)
    expect(readBackfillProof(dir, YES_RECORD)).toEqual({ state: "none", fault: "too-large" })
  })

  test("malformed JSON and wrong shapes are no proof", () => {
    const cases: [string, "json" | "shape"][] = [
      ["{not json", "json"],
      ["[]", "shape"],
      [JSON.stringify({ ...CHAT_YES, version: 2 }), "shape"],
      [JSON.stringify({ ...CHAT_YES, messageID: undefined }), "shape"],
      [JSON.stringify({ ...ATTESTED_NO, mission: MISSION }), "shape"],
    ]
    for (const [body, fault] of cases) {
      const dir = project()
      putProof(dir, body)
      expect(readBackfillProof(dir, YES_RECORD)).toEqual({ state: "none", fault })
    }
  })

  test("an unbound proof (answer, answeredAt or mission differs from the record) is no proof", () => {
    const dir = project()
    putProof(dir, JSON.stringify(CHAT_YES))
    expect(readBackfillProof(dir, { ...YES_RECORD, answeredAt: "2026-11-26T02:14:10Z" })).toEqual({ state: "none", fault: "unbound" })
    expect(readBackfillProof(dir, { ...YES_RECORD, mission: "2026-11-26_other" })).toEqual({ state: "none", fault: "unbound" })
    expect(readBackfillProof(dir, NO_RECORD)).toEqual({ state: "none", fault: "unbound" })
  })

  test("without a record to bind to, the proof is read on its own; the leaf module gives the same answer", () => {
    const dir = project()
    putProof(dir, JSON.stringify(CHAT_YES))
    expect(readBackfillProof(dir)).toEqual({ state: "valid", proof: CHAT_YES })
    expect(leafReadBackfillProof(dir, YES_RECORD)).toEqual(readBackfillProof(dir, YES_RECORD))
  })
})

describe("A3.3 a failed proof write leaves the record unchanged (proof first)", () => {
  test("a folder at the proof path makes the proof write throw; the record written before stays byte-identical", () => {
    const dir = project()
    withBackfillRecordLock(dir, () => writeBackfillRecord(dir, NO_RECORD))
    const before = readFileSync(path.join(dir, BACKFILL_RECORD_REL))
    mkdirSync(proofPath(dir))
    expect(() =>
      withBackfillRecordLock(dir, () => {
        writeBackfillProof(dir, { ...CHAT_YES })
        writeBackfillRecord(dir, YES_RECORD)
      }),
    ).toThrow()
    expect(readFileSync(path.join(dir, BACKFILL_RECORD_REL)).equals(before)).toBe(true)
  })
})
