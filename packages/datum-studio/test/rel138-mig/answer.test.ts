// Swarm 1.3.8 row 80 (H138-09 "backfill"; spec MIG 5.3-5.6, 6.2 answer rules, 12.1, 13 answer.test.ts; U28 Q3/Q4).
//
// `studio_data_backfill {action: "answer"}`: "no" writes the record and creates no database; a later status (another
// session) reads `answered`, so the project is asked once; a yes needs the drafted mission of this folder and approves
// nothing (the mission stays draft and unchanged); the refusals of rules 1-5; an earlier answer moves to history; an
// invalid record is kept as .bak; a link at the record path is refused and never followed. Also K-41: the session's
// backfillQuick mark comes from this call's `_meta` only.
import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { BACKFILL_RECORD_BAK_REL, BACKFILL_RECORD_REL, readBackfillRecord } from "../../src/data-store/backfill-record.ts"
import { isDataToolError } from "../../src/data-store/codes.ts"
import { DATA_DIR_SEGMENTS, DATA_FILE_NAME } from "../../src/data-store/data-path.ts"
import { backfillAnswer, backfillAnswerResult, backfillStatus, type BackfillAnswerInput } from "../../src/mcp-host/data/backfill-tool.ts"
import type { DataMissionLookup, DataMissionState } from "../../src/mcp-host/data/preamble.ts"
import { BACKFILL_QUICK_META, sessionForCall, type HostToolSession } from "../../src/mcp-host/tool-table.ts"
import { isStoreError } from "../../src/store/errors.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel138-mig-answer-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
const HOME = path.join(BASE, "home")
mkdirSync(HOME)

const table = (rows: number) => ["| a | b |", "| --- | --- |", ...Array.from({ length: rows }, (_, r) => `| ${r} | x${r} |`)].join("\n")
let seq = 0
function project() {
  const dir = path.join(BASE, `p${++seq}`)
  mkdirSync(path.join(dir, "docs", "research"), { recursive: true })
  writeFileSync(path.join(dir, "docs", "research", "02_collection.md"), table(25))
  return dir
}
const dbFile = (dir: string) => path.join(dir, ...DATA_DIR_SEGMENTS, DATA_FILE_NAME)
// 1.3.9 row 71 (C-23): an attested session proves the person (CONSENT B1 step 3), so these fixtures still record answers.
const session = (fileRoot: string): HostToolSession => ({ sessionId: "s-1", agentId: "swarm", fileRoot, attested: true }) as HostToolSession

/** Missions are frozen: any write to them throws, which proves `answer` only reads (MIG 6.2 rule 6). */
function lookupOf(missions: Record<string, { status: string; dir: string | null }>) {
  const states = new Map<string, DataMissionState>(
    Object.entries(missions).map(([id, m]) => [id, Object.freeze({ id, status: m.status, projectDir: m.dir, rowStatus: () => undefined })]),
  )
  const calls: string[] = []
  const lookup: DataMissionLookup = (id) => {
    calls.push(id)
    return states.get(id) ?? null
  }
  return { lookup, states, calls }
}

const MID = "2026-11-26_backfill_p"
const now = () => Date.parse("2026-11-26T02:14:09.123Z")

function refusalCode(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    if (isStoreError(e) || isDataToolError(e)) return e.code
    throw e
  }
  return undefined
}

describe("row 80 answer no (MIG 5.5, acceptance (a))", () => {
  test("no writes the record with its date and creates no database, no mission, no source", () => {
    const dir = project()
    const { lookup, calls } = lookupOf({})
    const out = backfillAnswer({ action: "answer", answer: "no" }, session(dir), { missions: lookup, now })
    expect(out).toMatchObject({ answer: "no", answeredAt: "2026-11-26T02:14:09Z", record: "valid", replaced: "absent", bak: false, history: 0 })
    expect(out.mission).toBeUndefined()
    expect(calls).toEqual([])
    expect(existsSync(dbFile(dir))).toBe(false)
    expect(existsSync(path.join(dir, "docs", "00_register", "sources.md"))).toBe(false)
    const rec = readBackfillRecord(dir)
    expect(rec.state === "valid" && rec.record).toMatchObject({ version: 1, answer: "no", answeredAt: "2026-11-26T02:14:09Z" })
  })

  test("asked once: before the answer status is ask, after a no another session reads answered", async () => {
    const dir = project()
    const { lookup } = lookupOf({})
    const before = await backfillStatus(session(dir), { missions: lookup, homeDir: HOME })
    expect(before.state).toBe("ask")
    backfillAnswer({ action: "answer", answer: "no" }, session(dir), { missions: lookup, now })
    const after = await backfillStatus({ ...session(dir), sessionId: "s-2" }, { missions: lookup, homeDir: HOME })
    expect(after).toMatchObject({ state: "answered", record: "valid", answer: "no" })
    expect(existsSync(dbFile(dir))).toBe(false)
  })

  test("a no with a mission is SCHEMA_INVALID and writes nothing", () => {
    const dir = project()
    const { lookup } = lookupOf({})
    expect(refusalCode(() => backfillAnswer({ action: "answer", answer: "no", mission: MID }, session(dir), { missions: lookup }))).toBe("SCHEMA_INVALID")
    expect(existsSync(path.join(dir, BACKFILL_RECORD_REL))).toBe(false)
  })
})

describe("row 80 answer yes (MIG 6.2 rules 2-6, 12.1 ruling (c))", () => {
  test("red first: yes drafts nothing new and approves nothing; the mission stays draft and unchanged; status reads pending", async () => {
    const dir = project()
    const { lookup, states } = lookupOf({ [MID]: { status: "draft", dir } })
    const before = { ...states.get(MID)! }
    const out = backfillAnswer({ action: "answer", answer: "yes", mission: MID }, session(dir), { missions: lookup, now })
    expect(out).toMatchObject({ answer: "yes", mission: { id: MID, status: "draft" }, record: "valid" })
    expect(out.sentence).toContain("tidak menyetujui misi")
    expect({ ...states.get(MID)! }).toEqual(before)
    expect(states.get(MID)!.status).toBe("draft")
    expect(existsSync(dbFile(dir))).toBe(false)
    const st = await backfillStatus(session(dir), { missions: lookup, homeDir: HOME })
    expect(st).toMatchObject({ state: "pending", mission: { id: MID, status: "draft" } })
  })

  test("yes without a mission: SCHEMA_INVALID telling the agent to draft it first", () => {
    const dir = project()
    let details: Record<string, unknown> | undefined
    try {
      backfillAnswer({ action: "answer", answer: "yes" }, session(dir), { missions: lookupOf({}).lookup })
    } catch (e) {
      if (isStoreError(e)) details = { code: e.code, message: e.message, ...(e.details as Record<string, unknown>) }
    }
    expect(details).toMatchObject({ code: "SCHEMA_INVALID", field: "mission" })
    expect(String(details?.message)).toContain("studio_mission_create")
  })

  test("unknown mission MISSION_NOT_FOUND; another folder's mission PATH_OUTSIDE_ROOT; closed MISSION_CLOSED; none writes", () => {
    const dir = project()
    const other = project()
    const { lookup } = lookupOf({ "2026-11-26_other": { status: "draft", dir: other }, "2026-11-26_nodir": { status: "draft", dir: null }, "2026-11-26_done": { status: "done", dir }, "2026-11-26_gone": { status: "cancelled", dir } })
    const ask = (mission: string) => refusalCode(() => backfillAnswer({ action: "answer", answer: "yes", mission }, session(dir), { missions: lookup }))
    expect(ask("2026-11-26_missing")).toBe("MISSION_NOT_FOUND")
    expect(ask("not a mission id")).toBe("MISSION_NOT_FOUND")
    expect(ask("2026-11-26_other")).toBe("PATH_OUTSIDE_ROOT")
    expect(ask("2026-11-26_nodir")).toBe("PATH_OUTSIDE_ROOT")
    expect(ask("2026-11-26_done")).toBe("MISSION_CLOSED")
    expect(ask("2026-11-26_gone")).toBe("MISSION_CLOSED")
    expect(existsSync(path.join(dir, BACKFILL_RECORD_REL))).toBe(false)
  })

  test("record-only fields are refused on answer", () => {
    const dir = project()
    const bad = { action: "answer", answer: "no", row: "B1" } as BackfillAnswerInput
    expect(refusalCode(() => backfillAnswer(bad, session(dir), { missions: lookupOf({}).lookup }))).toBe("SCHEMA_INVALID")
    expect(refusalCode(() => backfillAnswer({ action: "answer" }, session(dir), { missions: lookupOf({}).lookup }))).toBe("SCHEMA_INVALID")
  })

  // 1.3.9 row 71 (C-07, CONSENT A2.1): a recorded answer is final; a later answer is refused `answered`, nothing moves to history.
  test("an earlier answer is final; the reply carries no project text", () => {
    const dir = project()
    const { lookup } = lookupOf({ [MID]: { status: "draft", dir } })
    backfillAnswer({ action: "answer", answer: "no" }, session(dir), { missions: lookup, now })
    expect(refusalCode(() => backfillAnswer({ action: "answer", answer: "yes", mission: MID }, session(dir), { missions: lookup, now: () => now() + 60_000 }))).toBe("DATA_BACKFILL_PERSON_ONLY")
    const rec = readBackfillRecord(dir)
    expect(rec.state === "valid" && rec.record).toMatchObject({ answer: "no", history: [] })
    const fresh = project()
    const out = backfillAnswer({ action: "answer", answer: "yes", mission: MID }, session(fresh), { missions: lookupOf({ [MID]: { status: "draft", dir: fresh } }).lookup, now })
    expect(out).toMatchObject({ replaced: "absent", history: 0 })
    const text = (backfillAnswerResult(out).content[0] as { text: string }).text
    expect(text).not.toContain("02_collection")
    expect(text).toContain(`mission: ${MID} (draft)`)
  })
})

describe("row 80 invalid record and links (MIG 5.4, RC-10)", () => {
  test("an invalid record fails closed: status asks again; answer keeps the old bytes in .bak", async () => {
    const dir = project()
    mkdirSync(path.join(dir, "docs", "00_register"), { recursive: true })
    writeFileSync(path.join(dir, BACKFILL_RECORD_REL), JSON.stringify({ version: 1, answer: "yes", answeredAt: "2026-11-25T08:00:00Z" }))
    const { lookup } = lookupOf({})
    const st = await backfillStatus(session(dir), { missions: lookup, homeDir: HOME })
    expect(st).toMatchObject({ state: "ask", record: "invalid" })
    const out = backfillAnswer({ action: "answer", answer: "no" }, session(dir), { missions: lookup, now })
    expect(out).toMatchObject({ replaced: "invalid", bak: true, history: 0 })
    expect(readFileSync(path.join(dir, BACKFILL_RECORD_BAK_REL), "utf8")).toContain('"answer":"yes"')
  })

  test("a link at the record path is refused DATA_BACKFILL_RECORD_INVALID; the link and its target are untouched", () => {
    const dir = project()
    mkdirSync(path.join(dir, "docs", "00_register"), { recursive: true })
    const target = path.join(BASE, `target-${seq}.json`)
    writeFileSync(target, "outside")
    symlinkSync(target, path.join(dir, BACKFILL_RECORD_REL))
    const code = refusalCode(() => backfillAnswer({ action: "answer", answer: "no" }, session(dir), { missions: lookupOf({}).lookup, now }))
    expect(code).toBe("DATA_BACKFILL_RECORD_INVALID")
    expect(readFileSync(target, "utf8")).toBe("outside")
    expect(existsSync(path.join(dir, BACKFILL_RECORD_BAK_REL))).toBe(false)
  })
})

describe("row 80 K-41: backfillQuick from this call's _meta only", () => {
  const base = { sessionId: "s", agentId: "swarm", fileRoot: "/x" } as HostToolSession
  test("set only when _meta carries exactly true; never carried from the base session", () => {
    expect(BACKFILL_QUICK_META).toBe("studio/backfillQuick")
    expect(sessionForCall(base, { [BACKFILL_QUICK_META]: true }).backfillQuick).toBe(true)
    expect(sessionForCall(base, { [BACKFILL_QUICK_META]: "true" }).backfillQuick).toBeUndefined()
    expect(sessionForCall(base, {}).backfillQuick).toBeUndefined()
    expect(sessionForCall({ ...base, backfillQuick: true }, {}).backfillQuick).toBeUndefined()
  })
})

describe("row 80 answer through the host tool (extension dispatch)", () => {
  test("studio_data_backfill {action: answer, answer: no} records the answer and creates no database", async () => {
    const { dataHostExtension } = await import("../../src/mcp-host/data/extension.ts")
    const dir = project()
    const store = { missions: { get: () => null, recordFinding: () => undefined } }
    const exts = dataHostExtension(store as never, { host: {} as never, query: {} as never, log: () => undefined, release: "1.3.8-test" })
    const tool = exts.find((e) => e.name === "studio_data_backfill")!
    const r = await tool.call({ action: "answer", answer: "no" }, session(dir))
    expect(r.structuredContent).toMatchObject({ ok: true, action: "answer", answer: "no", record: "valid" })
    expect(readBackfillRecord(dir).state).toBe("valid")
    expect(existsSync(dbFile(dir))).toBe(false)
    const bad = await tool.call({ action: "answer", answer: "yes" }, session(dir))
    expect(bad.structuredContent).toMatchObject({ code: "SCHEMA_INVALID" })
  })
})
