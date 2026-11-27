// Swarm 1.3.9 row 71 (H139-03; spec CONSENT B1, B2, B3, B6 T4; reconciliation section 1 steps 1-4 and 6, C-01, C-07,
// C-08, C-14, C-15, S1; security 04a R3, R5, R6, R7, R8; 04b RC-A, RC-G).
//
// The typed-by-person guard on `studio_data_backfill {action: "answer"}`:
// - step 1 (RC-A): a yes binds only a draft mission; approved, running and paused are MISSION_CLOSED reason not-draft;
//   shape checks keep their 1.3.8 codes (A1.9);
// - step 2: a subagent is refused DATA_BACKFILL_PERSON_ONLY reason subagent, before anything else of the person checks;
// - step 3 (RC-G, R5): an identical repeat yes (same mission, record yes, bound proof) writes nothing and needs no quote;
// - step 4 (`backfillAnswerPreCheck`, R3, S1): attested session, or userQuote + quote, hash match, >= 2 code points,
//   and the polarity of a short whole-message quote;
// - step 6 (C-07): any valid record, with or without proof, is final (reason answered); the proof is written first.
import { afterAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import {
  BACKFILL_PROOF_REL,
  BACKFILL_RECORD_BAK_REL,
  BACKFILL_RECORD_REL,
  parseBackfillRecord,
  readBackfillProof,
  readBackfillRecord,
  writeBackfillRecord,
} from "../../src/data-store/backfill-record.ts"
import { DATA_BACKFILL_PERSON_ONLY_REASONS, isDataToolError } from "../../src/data-store/codes.ts"
import { backfillAnswer, backfillAnswerPreCheck, backfillAnswerResult, backfillStatus, type BackfillAnswerInput } from "../../src/mcp-host/data/backfill-tool.ts"
import type { DataMissionLookup } from "../../src/mcp-host/data/preamble.ts"
import { sessionForCall, USER_QUOTE_META, type HostToolSession } from "../../src/mcp-host/tool-table.ts"
import { isStoreError } from "../../src/store/errors.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel139-row71-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
const HOME = path.join(BASE, "home")
mkdirSync(HOME)

let seq = 0
function project() {
  const dir = path.join(BASE, `p${++seq}`)
  mkdirSync(path.join(dir, "docs", "research"), { recursive: true })
  writeFileSync(path.join(dir, "docs", "research", "02_collection.md"), ["| a | b |", "| --- | --- |", ...Array.from({ length: 25 }, (_, r) => `| ${r} | x${r} |`)].join("\n"))
  return dir
}

const MID = "2026-11-26_backfill_row71"
const OTHER = "2026-11-26_backfill_other"
const now = () => Date.parse("2026-11-26T02:14:09.123Z")
const sha = (s: string) => createHash("sha256").update(s.normalize("NFC").replace(/\s+/gu, " ").trim(), "utf8").digest("hex")
const meta = (words: string, messageID = "msg_person_2") => ({ messageID, time: 1_900_000_000_000, sha256: sha(words) })

/** A proven root call (Swarm's own caller proof verified) with the person's typed words, or none. */
const root = (fileRoot: string, words?: string, extra: Partial<HostToolSession> = {}): HostToolSession =>
  ({ sessionId: "s-1", agentId: "swarm", fileRoot, callerProven: true, ...(words !== undefined ? { userQuote: meta(words) } : {}), ...extra }) as HostToolSession

function lookupOf(missions: Record<string, { status: string; dir: string | null }>) {
  const calls: string[] = []
  const lookup: DataMissionLookup = (id) => {
    calls.push(id)
    const m = missions[id]
    return m ? Object.freeze({ id, status: m.status, projectDir: m.dir, rowStatus: () => undefined }) : null
  }
  return { lookup, calls, missions }
}

function refusal(fn: () => unknown): { code: string; message: string; details: Record<string, unknown> } | undefined {
  try {
    fn()
  } catch (e) {
    if (isStoreError(e) || isDataToolError(e)) return { code: e.code, message: e.message.replace(`${e.code}: `, ""), details: (e.details ?? {}) as Record<string, unknown> }
    throw e
  }
  return undefined
}

const files = (dir: string) =>
  [BACKFILL_RECORD_REL, BACKFILL_PROOF_REL, "docs/00_register/sources.md"].map((rel) => {
    const p = path.join(dir, rel)
    return existsSync(p) ? createHash("sha256").update(readFileSync(p)).digest("hex") : "absent"
  })

const T4 = {
  subagent: "only the root session records the historical-data answer; a subagent cannot",
  "no-person-proof":
    "no proof that the person typed this answer: ask them in your reply, end your turn, then send their exact words as quote; only words typed in the Swarm chat window count (not the Office pane, a question box, Mission Control or the CLI)",
  "quote-mismatch": "the quote is not the person's verified words: send their exact words from their latest message",
  "quote-too-short": "the quote needs at least 2 characters of the person's own words",
  answered: "the person already answered for this project; their answer stands and is not asked again",
} as const

describe("row 71 step 4: the person checks (CONSENT A1.1-A1.4, A1.6-A1.8; T4 R7)", () => {
  test("A1.1 yes and no on a proven root call with no userQuote refuse no-person-proof; nothing is written", () => {
    const dir = project()
    const { lookup } = lookupOf({ [MID]: { status: "draft", dir } })
    for (const input of [{ action: "answer", answer: "no", quote: "tidak" }, { action: "answer", answer: "yes", mission: MID, quote: "ya" }] as BackfillAnswerInput[]) {
      const r = refusal(() => backfillAnswer(input, root(dir), { missions: lookup, now }))
      expect(r).toEqual({ code: "DATA_BACKFILL_PERSON_ONLY", message: T4["no-person-proof"], details: { reason: "no-person-proof" } })
    }
    // a userQuote but no quote argument is the same refusal
    expect(refusal(() => backfillAnswer({ action: "answer", answer: "no" }, root(dir, "tidak"), { missions: lookup, now }))?.details).toEqual({ reason: "no-person-proof" })
    expect(files(dir)).toEqual(["absent", "absent", "absent"])
  })

  test("A1.2 a subagent is refused subagent even with a valid userQuote (order)", () => {
    const dir = project()
    const r = refusal(() => backfillAnswer({ action: "answer", answer: "no", quote: "tidak" }, root(dir, "tidak", { callerParent: "ses_parent_1" }), { missions: lookupOf({}).lookup, now }))
    expect(r).toEqual({ code: "DATA_BACKFILL_PERSON_ONLY", message: T4.subagent, details: { reason: "subagent" } })
    // a subagent with an attested session is refused too
    expect(refusal(() => backfillAnswer({ action: "answer", answer: "no" }, root(dir, undefined, { callerParent: "ses_parent_1", attested: true }), { missions: lookupOf({}).lookup, now }))?.details).toEqual({ reason: "subagent" })
    expect(files(dir)).toEqual(["absent", "absent", "absent"])
  })

  test("A1.3 a quote whose hash differs refuses quote-mismatch", () => {
    const dir = project()
    const r = refusal(() => backfillAnswer({ action: "answer", answer: "no", quote: "tidak usah" }, root(dir, "tidak"), { missions: lookupOf({}).lookup, now }))
    expect(r).toEqual({ code: "DATA_BACKFILL_PERSON_ONLY", message: T4["quote-mismatch"], details: { reason: "quote-mismatch" } })
    expect(files(dir)).toEqual(["absent", "absent", "absent"])
  })

  test("A1.4 a one-character quote with a matching meta refuses quote-too-short", () => {
    const dir = project()
    const r = refusal(() => backfillAnswer({ action: "answer", answer: "no", quote: " n " }, root(dir, "n"), { missions: lookupOf({}).lookup, now }))
    expect(r).toEqual({ code: "DATA_BACKFILL_PERSON_ONLY", message: T4["quote-too-short"], details: { reason: "quote-too-short" } })
    expect(files(dir)).toEqual(["absent", "absent", "absent"])
  })

  test("A1.5 (C-14) quote ya records the yes; proof kind chat with the meta's messageID and no sha256; neither file holds the quote or its hash", () => {
    const dir = project()
    const { lookup } = lookupOf({ [MID]: { status: "draft", dir } })
    const out = backfillAnswer({ action: "answer", answer: "yes", mission: MID, quote: "ya" }, root(dir, "ya"), { missions: lookup, now })
    expect(out).toMatchObject({ answer: "yes", mission: { id: MID, status: "draft" }, proof: "chat", repeat: false, replaced: "absent" })
    const p = readBackfillProof(dir, { answer: "yes", answeredAt: "2026-11-26T02:14:09Z", mission: MID })
    expect(p).toEqual({ state: "valid", proof: { version: 1, answer: "yes", answeredAt: "2026-11-26T02:14:09Z", mission: MID, kind: "chat", messageID: "msg_person_2" } })
    for (const rel of [BACKFILL_RECORD_REL, BACKFILL_PROOF_REL]) {
      const text = readFileSync(path.join(dir, rel), "utf8")
      expect(text).not.toContain('"ya"')
      expect(text).not.toContain(sha("ya"))
      expect(text).not.toContain("sha256")
    }
    expect(backfillAnswerResult(out).structuredContent).toMatchObject({ proof: "chat", repeat: false })
  })

  test("A1.6 an attested session with no quote records the answer, proof kind attested", () => {
    const dir = project()
    const out = backfillAnswer({ action: "answer", answer: "no" }, root(dir, undefined, { attested: true }), { missions: lookupOf({}).lookup, now })
    expect(out).toMatchObject({ answer: "no", proof: "attested" })
    expect(readBackfillProof(dir)).toEqual({ state: "valid", proof: { version: 1, answer: "no", answeredAt: "2026-11-26T02:14:09Z", kind: "attested" } })
  })

  test("A1.7 through sessionForCall: studio/userQuote in _meta without a valid caller proof is dropped; the call refuses no-person-proof", () => {
    const dir = project()
    const s = sessionForCall({ sessionId: "s-1", agentId: "swarm", fileRoot: dir } as HostToolSession, { [USER_QUOTE_META]: meta("tidak") })
    expect(s.userQuote).toBeUndefined()
    expect(refusal(() => backfillAnswer({ action: "answer", answer: "no", quote: "tidak" }, s, { missions: lookupOf({}).lookup, now }))?.details).toEqual({ reason: "no-person-proof" })
    expect(files(dir)).toEqual(["absent", "absent", "absent"])
  })

  test("A1.8 autonomous mode changes nothing: refusal and record are the same with autonomousMode true", () => {
    const a = project()
    expect(refusal(() => backfillAnswer({ action: "answer", answer: "no", quote: "tidak" }, root(a, undefined, { autonomousMode: true } as Partial<HostToolSession>), { missions: lookupOf({}).lookup, now }))?.details).toEqual({ reason: "no-person-proof" })
    const out = backfillAnswer({ action: "answer", answer: "no", quote: "tidak" }, root(a, "tidak", { autonomousMode: true } as Partial<HostToolSession>), { missions: lookupOf({}).lookup, now })
    expect(out).toMatchObject({ answer: "no", proof: "chat" })
  })

  test("A1.9 shape checks keep precedence: row on an answer call is SCHEMA_INVALID, not the new code", () => {
    const dir = project()
    const bad = { action: "answer", answer: "no", row: "B1" } as BackfillAnswerInput
    expect(refusal(() => backfillAnswer(bad, root(dir), { missions: lookupOf({}).lookup }))?.code).toBe("SCHEMA_INVALID")
    expect(refusal(() => backfillAnswer({ action: "answer", answer: "yes" }, root(dir), { missions: lookupOf({}).lookup }))?.code).toBe("SCHEMA_INVALID")
  })

  test("S1 polarity: a short whole-message quote that contradicts the answer is quote-mismatch", () => {
    const dir = project()
    const { lookup } = lookupOf({ [MID]: { status: "draft", dir } })
    for (const w of ["tidak", "No", "Gak.", "batal!"]) {
      expect(refusal(() => backfillAnswer({ action: "answer", answer: "yes", mission: MID, quote: w }, root(dir, w), { missions: lookup, now }))?.details).toEqual({ reason: "quote-mismatch" })
    }
    for (const w of ["ya", "Oke", "setuju."]) {
      expect(refusal(() => backfillAnswer({ action: "answer", answer: "no", quote: w }, root(dir, w), { missions: lookup, now }))?.details).toEqual({ reason: "quote-mismatch" })
    }
    expect(files(dir)).toEqual(["absent", "absent", "absent"])
    // a longer message is not judged by polarity (residual 6.1)
    expect(backfillAnswer({ action: "answer", answer: "no", quote: "ya, tapi jangan dulu" }, root(dir, "ya, tapi jangan dulu"), { missions: lookup, now })).toMatchObject({ proof: "chat" })
  })

  test("backfillAnswerPreCheck is the same check, exported and pure (R3): it writes nothing and returns the proof kind", () => {
    const dir = project()
    expect(backfillAnswerPreCheck({ action: "answer", answer: "no", quote: "tidak" }, root(dir, "tidak"))).toEqual({ kind: "chat", messageID: "msg_person_2" })
    expect(backfillAnswerPreCheck({ action: "answer", answer: "no" }, root(dir, undefined, { attested: true }))).toEqual({ kind: "attested" })
    expect(refusal(() => backfillAnswerPreCheck({ action: "answer", answer: "no" }, root(dir)))?.details).toEqual({ reason: "no-person-proof" })
    expect(files(dir)).toEqual(["absent", "absent", "absent"])
  })

  test("the reason set used is the register's (codes.ts)", () => {
    expect([...DATA_BACKFILL_PERSON_ONLY_REASONS].sort() as string[]).toEqual(Object.keys(T4).sort())
  })
})

describe("row 71 step 1: a yes binds only a draft mission (RC-A, C-08)", () => {
  test("approved, running and paused are MISSION_CLOSED reason not-draft; done keeps its 1.3.8 text; nothing is written", () => {
    const dir = project()
    for (const status of ["approved", "running", "paused"]) {
      const id = `2026-11-26_backfill_${status}`
      const l: DataMissionLookup = (m) => (m === id ? { id, status, projectDir: dir, rowStatus: () => undefined } : null)
      const r = refusal(() => backfillAnswer({ action: "answer", answer: "yes", mission: id, quote: "ya" }, root(dir, "ya"), { missions: l, now }))
      expect(r).toEqual({
        code: "MISSION_CLOSED",
        message: `the mission is ${status}; a backfill yes binds only a draft mission: draft a new backfill mission, then answer`,
        details: { mission: id, status, reason: "not-draft" },
      })
    }
    const done = "2026-11-26_backfill_done"
    const r = refusal(() => backfillAnswer({ action: "answer", answer: "yes", mission: done, quote: "ya" }, root(dir, "ya"), { missions: (m) => (m === done ? { id: done, status: "done", projectDir: dir, rowStatus: () => undefined } : null), now }))
    expect(r).toEqual({ code: "MISSION_CLOSED", message: "the mission is done; draft a new backfill mission, then answer", details: { mission: done, status: "done" } })
    expect(files(dir)).toEqual(["absent", "absent", "absent"])
  })

  test("the draft check runs before the person check: an unproven yes on an approved mission is MISSION_CLOSED", () => {
    const dir = project()
    const { lookup } = lookupOf({ [MID]: { status: "approved", dir } })
    expect(refusal(() => backfillAnswer({ action: "answer", answer: "yes", mission: MID }, root(dir), { missions: lookup, now }))?.code).toBe("MISSION_CLOSED")
  })
})

describe("row 71 step 6: a recorded answer is final (CONSENT B2 as amended by C-07; A2.1, A2.2 rewritten, A2.3, A2.5)", () => {
  test("A2.1 after a typed no, a typed yes from a newer message refuses answered; both files unchanged", () => {
    const dir = project()
    const { lookup } = lookupOf({ [MID]: { status: "draft", dir } })
    backfillAnswer({ action: "answer", answer: "no", quote: "tidak" }, root(dir, "tidak"), { missions: lookup, now })
    const before = files(dir)
    const r = refusal(() => backfillAnswer({ action: "answer", answer: "yes", mission: MID, quote: "ya, pindahkan" }, root(dir, "ya, pindahkan"), { missions: lookup, now: () => now() + 60_000 }))
    expect(r).toEqual({ code: "DATA_BACKFILL_PERSON_ONLY", message: T4.answered, details: { reason: "answered" } })
    expect(files(dir)).toEqual(before)
  })

  test("A2.2 (C-07) a 02b-shaped record (yes, mission, 12 moves, no proof) refuses a typed no with answered; record unchanged; deleting backfill.json by hand asks again", async () => {
    const dir = project()
    const { lookup } = lookupOf({ [MID]: { status: "draft", dir } })
    const moves = Array.from({ length: 12 }, (_, i) => ({ path: `data/f${i}.csv`, status: "not-moved" as const, reason: "DATA_IMPORT_FORMAT", limit: "table-not-found", mission: MID, row: "1", at: "2026-11-25T09:20:00Z" }))
    writeBackfillRecord(dir, { version: 1, answer: "yes", answeredAt: "2026-11-25T09:14:00Z", mission: MID, history: [], moves, olderFigures: [] } as never)
    const before = files(dir)
    expect(refusal(() => backfillAnswer({ action: "answer", answer: "no", quote: "tidak" }, root(dir, "tidak"), { missions: lookup, now }))?.details).toEqual({ reason: "answered" })
    expect(files(dir)).toEqual(before)
    rmSync(path.join(dir, BACKFILL_RECORD_REL))
    const st = await backfillStatus(root(dir), { missions: lookup, homeDir: HOME })
    expect(st).toMatchObject({ state: "ask", record: "absent" })
  })

  test("A2.3 a proof whose answeredAt differs from the record is ignored: an identical yes is not a repeat (answered); status does not fail", async () => {
    const dir = project()
    const { lookup } = lookupOf({ [MID]: { status: "draft", dir } })
    backfillAnswer({ action: "answer", answer: "yes", mission: MID, quote: "ya" }, root(dir, "ya"), { missions: lookup, now })
    writeFileSync(path.join(dir, BACKFILL_PROOF_REL), JSON.stringify({ version: 1, answer: "yes", answeredAt: "2026-11-20T00:00:00Z", mission: MID, kind: "attested" }))
    const before = files(dir)
    // without a quote the person check (step 4) refuses first; with a typed quote finality (step 6) does
    expect(refusal(() => backfillAnswer({ action: "answer", answer: "yes", mission: MID }, root(dir), { missions: lookup, now }))?.details).toEqual({ reason: "no-person-proof" })
    expect(refusal(() => backfillAnswer({ action: "answer", answer: "yes", mission: MID, quote: "ya" }, root(dir, "ya"), { missions: lookup, now }))?.details).toEqual({ reason: "answered" })
    expect(files(dir)).toEqual(before)
    const st = await backfillStatus(root(dir), { missions: lookup, homeDir: HOME })
    expect(st).toMatchObject({ state: "pending", record: "valid" })
  })

  test("A2.5 an invalid record with a typed answer keeps today's .bak behaviour", () => {
    const dir = project()
    mkdirSync(path.join(dir, "docs", "00_register"), { recursive: true })
    writeFileSync(path.join(dir, BACKFILL_RECORD_REL), "{not json")
    const out = backfillAnswer({ action: "answer", answer: "no", quote: "tidak" }, root(dir, "tidak"), { missions: lookupOf({}).lookup, now })
    expect(out).toMatchObject({ replaced: "invalid", bak: true, proof: "chat" })
    expect(readFileSync(path.join(dir, BACKFILL_RECORD_BAK_REL), "utf8")).toBe("{not json")
  })

  test("A3.1 every record written passes the unchanged parser with a key set inside the literal 1.3.8 list", () => {
    const dir = project()
    const { lookup } = lookupOf({ [MID]: { status: "draft", dir } })
    backfillAnswer({ action: "answer", answer: "yes", mission: MID, quote: "ya" }, root(dir, "ya"), { missions: lookup, now })
    const raw = JSON.parse(readFileSync(path.join(dir, BACKFILL_RECORD_REL), "utf8")) as Record<string, unknown>
    expect(parseBackfillRecord(raw)).not.toBeNull()
    const v138 = ["version", "answer", "answeredAt", "mission", "offered", "history", "moves", "olderFigures"]
    for (const k of Object.keys(raw)) expect(v138).toContain(k)
  })

  test("A3.3 a failed proof write (a folder at the proof path) leaves the record absent: proof first", () => {
    const dir = project()
    mkdirSync(path.join(dir, BACKFILL_PROOF_REL), { recursive: true })
    writeFileSync(path.join(dir, BACKFILL_PROOF_REL, "x"), "keep")
    expect(() => backfillAnswer({ action: "answer", answer: "no", quote: "tidak" }, root(dir, "tidak"), { missions: lookupOf({}).lookup, now })).toThrow()
    expect(existsSync(path.join(dir, BACKFILL_RECORD_REL))).toBe(false)
  })
})

describe("row 71 step 3: an identical repeat yes writes nothing (RC-G, R5, C-01; CONSENT A2.1 extended)", () => {
  test("typed yes then identical yes: not refused, no quote needed, repeat true, all three files unchanged", () => {
    const dir = project()
    const { lookup } = lookupOf({ [MID]: { status: "draft", dir } })
    const first = backfillAnswer({ action: "answer", answer: "yes", mission: MID, quote: "ya" }, root(dir, "ya"), { missions: lookup, now })
    const before = files(dir)
    const again = backfillAnswer({ action: "answer", answer: "yes", mission: MID }, root(dir), { missions: lookup, now: () => now() + 60_000 })
    expect(again).toMatchObject({ answer: "yes", answeredAt: first.answeredAt, mission: { id: MID, status: "draft" }, repeat: true, proof: "chat", replaced: "valid" })
    expect(files(dir)).toEqual(before)
    expect(backfillAnswerResult(again).structuredContent).toMatchObject({ repeat: true })
  })

  test("a repeat after the person approved is still a repeat (the card step answers not-draft), not MISSION_CLOSED", () => {
    const dir = project()
    const { lookup, missions } = lookupOf({ [MID]: { status: "draft", dir } })
    backfillAnswer({ action: "answer", answer: "yes", mission: MID, quote: "ya" }, root(dir, "ya"), { missions: lookup, now })
    missions[MID] = { status: "approved", dir }
    const before = files(dir)
    expect(backfillAnswer({ action: "answer", answer: "yes", mission: MID }, root(dir), { missions: lookup, now })).toMatchObject({ repeat: true, mission: { id: MID, status: "approved" } })
    expect(files(dir)).toEqual(before)
  })

  test("not a repeat: a yes naming another mission, a no after the yes, a subagent repeat", () => {
    const dir = project()
    const { lookup } = lookupOf({ [MID]: { status: "draft", dir }, [OTHER]: { status: "draft", dir } })
    backfillAnswer({ action: "answer", answer: "yes", mission: MID, quote: "ya" }, root(dir, "ya"), { missions: lookup, now })
    const before = files(dir)
    expect(refusal(() => backfillAnswer({ action: "answer", answer: "yes", mission: OTHER, quote: "ya dong" }, root(dir, "ya dong"), { missions: lookup, now }))?.details).toEqual({ reason: "answered" })
    expect(refusal(() => backfillAnswer({ action: "answer", answer: "no", quote: "tidak jadi" }, root(dir, "tidak jadi"), { missions: lookup, now }))?.details).toEqual({ reason: "answered" })
    expect(refusal(() => backfillAnswer({ action: "answer", answer: "yes", mission: MID }, root(dir, undefined, { callerParent: "ses_parent_1" }), { missions: lookup, now }))?.details).toEqual({ reason: "subagent" })
    expect(files(dir)).toEqual(before)
  })

  test("an identical yes on an unproven (1.3.8) record is refused answered, not treated as a repeat", () => {
    const dir = project()
    const { lookup } = lookupOf({ [MID]: { status: "draft", dir } })
    writeBackfillRecord(dir, { version: 1, answer: "yes", answeredAt: "2026-11-25T09:14:00Z", mission: MID, history: [], moves: [], olderFigures: [] } as never)
    expect(refusal(() => backfillAnswer({ action: "answer", answer: "yes", mission: MID, quote: "ya" }, root(dir, "ya"), { missions: lookup, now }))?.details).toEqual({ reason: "answered" })
    expect(readBackfillProof(dir).state).toBe("absent")
  })
})

describe("row 71 CONSENT A2.4: status on a 02b-shaped record keeps the 1.3.8 state and sentence (U3 Q5)", () => {
  // Literal copies of the 1.3.8 sentences (tools/release_1_3_8 backfill-tool.ts stateSentence, pending and answered).
  const PENDING_138 = (id: string, status: string) => `Misi migrasi data ${id} berstatus ${status}; lanjutkan misi itu, atau sampaikan bahwa misi menunggu persetujuan pengguna di kartu misi.`
  const YES_DONE_138 = "Pengguna sudah menjawab ya dan misi migrasinya sudah selesai, dibatalkan atau tidak ada lagi; tidak ada yang perlu ditanyakan."

  test("yes with a draft mission and no proof: pending, 1.3.8 sentence; mission done: answered, 1.3.8 sentence", async () => {
    const dir = project()
    const { lookup, missions } = lookupOf({ [MID]: { status: "draft", dir } })
    const moves = Array.from({ length: 12 }, (_, i) => ({ path: `data/f${i}.csv`, status: "not-moved" as const, reason: "DATA_IMPORT_FORMAT", limit: "table-not-found", mission: MID, row: "1", at: "2026-11-25T09:20:00Z" }))
    writeBackfillRecord(dir, { version: 1, answer: "yes", answeredAt: "2026-11-25T09:14:00Z", mission: MID, history: [], moves, olderFigures: [] } as never)
    expect(readBackfillProof(dir).state).toBe("absent")
    const st = await backfillStatus(root(dir), { missions: lookup, homeDir: HOME })
    expect(st).toMatchObject({ state: "pending", record: "valid", mission: { id: MID, status: "draft" } })
    expect(st.sentence.startsWith(PENDING_138(MID, "draft"))).toBe(true)
    missions[MID] = { status: "done", dir }
    const st2 = await backfillStatus(root(dir), { missions: lookup, homeDir: HOME })
    expect(st2).toMatchObject({ state: "answered", record: "valid" })
    expect(st2.sentence.startsWith(YES_DONE_138)).toBe(true)
    expect(readBackfillRecord(dir).state).toBe("valid")
  })
})
