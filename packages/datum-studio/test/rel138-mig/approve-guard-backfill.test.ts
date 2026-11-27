// Swarm 1.3.8 row 80b (RC-12, K-39; owner U28 Q4 / OI-3): the backfill mission is approved by the person on the card
// only. The mission a valid `yes` record names (row 80, docs/00_register/backfill.json, current answer or history) is
// refused a controller (autonomous) self-approval with APPROVAL_NEEDS_USER_DECISION, reason `backfill`, also in
// autonomous mode. The person's card approval (request answered approve, then approve with that user decision) still
// works, and a mission the record does not name keeps the 1.3.6 autonomous self-approval.
//
// Driven through the REAL MissionStore of a SqliteStudioStore and the REAL row 80 `answer` action (missionLookupFromStore).
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { BACKFILL_RECORD_MAX_BYTES, BACKFILL_RECORD_REL, readBackfillRecord, writeBackfillRecord } from "../../src/data-store/backfill-record.ts"
import * as leaf from "../../src/store/project-file-read.ts"
import { backfillAnswer } from "../../src/mcp-host/data/backfill-tool.ts"
import { missionLookupFromStore } from "../../src/mcp-host/data/preamble.ts"
import type { HostToolSession } from "../../src/mcp-host/tool-table.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { StoreError } from "../../src/store/errors.ts"
import type { MissionWriteOptions } from "../../src/store/mission/types.ts"
import type { StoreTx } from "../../src/store/types.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel138-80b-"))
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.8", log: () => {}, agentClock: () => Date.now() })
afterAll(async () => {
  await store.close()
  rmSync(RUN, { recursive: true, force: true })
})
const M = store.missions
const lookup = missionLookupFromStore(M)

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const PERSON: MissionWriteOptions = { attested: true }
const ROOT: MissionWriteOptions = { autonomousMode: true }

let seq = 0
function project(): string {
  const dir = path.join(RUN, `p${++seq}`, "work", "client", "proj")
  mkdirSync(path.join(dir, "docs", "research"), { recursive: true })
  writeFileSync(path.join(dir, "docs", "research", "02_collection.md"), ["| a | b |", "| --- | --- |", "| 1 | x |"].join("\n"))
  return dir
}
// 1.3.9 row 71 (C-23): an attested session proves the person (CONSENT B1 step 3), so these fixtures still record answers.
const session = (fileRoot: string): HostToolSession => ({ sessionId: "s-1", agentId: "swarm", fileRoot, attested: true }) as HostToolSession
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const draft = (id: string, dir: string) =>
  tx((t) => M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir }, rows: [row("1"), row("2")] } as never, ROOT))
const C = (id: string) => ({ id, by: "controller" as const, date: "2026-11-25", text: "plan self-approved", autonomous: true as const })
const record = (m: string, d: S) => tx((t) => M.recordDecision(t, m, d as never, ROOT))
const approve = (m: string, decision: string, opts: MissionWriteOptions = ROOT) => tx((t) => M.approve(t, m, decision, opts))
const status = (m: string) => M.get(m)!.mission.status as string
const yes = (dir: string, mission: string) => backfillAnswer({ action: "answer", answer: "yes", mission }, session(dir), { missions: lookup, now: () => Date.now() })
const no = (dir: string) => backfillAnswer({ action: "answer", answer: "no" }, session(dir), { missions: lookup, now: () => Date.now() })

async function outcome(p: Promise<unknown>): Promise<{ code: string; details: S }> {
  try {
    await p
    return { code: "ok", details: {} }
  } catch (e) {
    if (e instanceof StoreError) return { code: e.code, details: (e.details ?? {}) as S }
    throw e
  }
}

describe("row 80b RC-12: the backfill mission is approved on the card only", () => {
  test("answer_yes_mission_not_self_approvable", async () => {
    const dir = project()
    const m = "2026-11-25_backfill-80b-a"
    await draft(m, dir)
    await record(m, C("C1"))
    expect(yes(dir, m)).toMatchObject({ answer: "yes", mission: { id: m, status: "draft" } })
    // autonomous mode on, autonomous controller decision: refused, reason backfill; the mission stays draft
    expect(await outcome(approve(m, "C1"))).toMatchObject({ code: "APPROVAL_NEEDS_USER_DECISION", details: { mission: m, decision: "C1", by: "controller", reason: "backfill" } })
    expect(status(m)).toBe("draft")
  })

  test("the person's card approval of the backfill mission still works", async () => {
    const dir = project()
    const m = "2026-11-25_backfill-80b-b"
    await draft(m, dir)
    yes(dir, m)
    await tx((t) => M.requestDecision(t, m, { id: "D-1", question: "Approve the migration?", options: ["approve", "revise"].map((o) => ({ id: o, label: o, consequence: `choose ${o}` })), blockingRows: ["1"] } as never))
    await tx((t) => M.answerDecision(t, m, "D-1", { option: "approve", by: "user", decisionId: "U1", via: "swarm", attested: true }, PERSON))
    expect((await outcome(approve(m, "U1", PERSON))).code).toBe("ok")
    expect(status(m)).toBe("approved")
  })

  test("a later no keeps the earlier yes mission in history: still not self-approvable", async () => {
    const dir = project()
    const m = "2026-11-25_backfill-80b-c"
    await draft(m, dir)
    await record(m, C("C1"))
    yes(dir, m)
    // 1.3.9 row 71 (C-07): a recorded answer is final, so the later no is written as a record whose history holds the yes.
    expect(() => no(dir)).toThrow()
    const cur = readBackfillRecord(dir)
    if (cur.state !== "valid") throw new Error("fixture: no record")
    writeBackfillRecord(dir, { version: 1, answer: "no", answeredAt: cur.record.answeredAt, history: [{ answer: "yes", answeredAt: cur.record.answeredAt, mission: m }], moves: [], olderFigures: [] })
    expect(await outcome(approve(m, "C1"))).toMatchObject({ code: "APPROVAL_NEEDS_USER_DECISION", details: { reason: "backfill" } })
  })

  test("control: a mission the record does not name keeps the autonomous self-approval", async () => {
    const dir = project()
    const named = "2026-11-25_backfill-80b-d"
    const other = "2026-11-25_other-80b-d"
    await draft(named, dir)
    await draft(other, dir)
    yes(dir, named)
    await record(other, C("C1"))
    expect((await outcome(approve(other, "C1"))).code).toBe("ok")
  })

  test("control: no record, an invalid record, or a record of another folder refuse nothing more", async () => {
    const a = project()
    const ma = "2026-11-25_norecord-80b-e"
    await draft(ma, a)
    await record(ma, C("C1"))
    expect((await outcome(approve(ma, "C1"))).code).toBe("ok")

    const b = project()
    const mb = "2026-11-25_invalid-80b-e"
    await draft(mb, b)
    mkdirSync(path.join(b, "docs", "00_register"), { recursive: true })
    writeFileSync(path.join(b, BACKFILL_RECORD_REL), "{not json")
    await record(mb, C("C1"))
    expect((await outcome(approve(mb, "C1"))).code).toBe("ok")

    // a record in folder c naming the mission of folder d: the guard reads only the mission's own folder
    const c = project()
    const d = project()
    const mc = "2026-11-25_ownfolder-80b-e"
    const md = "2026-11-25_otherfolder-80b-e"
    await draft(mc, c)
    await draft(md, d)
    yes(c, mc)
    mkdirSync(path.join(d, "docs", "00_register"), { recursive: true })
    await record(md, C("C1"))
    expect((await outcome(approve(md, "C1"))).code).toBe("ok")
  })

  // Row 130d (review M1): one no-link reader and one pair of constants, in a leaf module both sides import.
  test("guard and row 80 share the leaf reader and constants; the leaf imports node only, the guard no mission-store value", () => {
    expect(BACKFILL_RECORD_REL).toBe(leaf.BACKFILL_RECORD_REL)
    expect(BACKFILL_RECORD_MAX_BYTES).toBe(leaf.BACKFILL_RECORD_MAX_BYTES)
    const src = (rel: string) => readFileSync(path.join(import.meta.dir, "../../src", rel), "utf8")
    const specs = (text: string) => [...text.matchAll(/^import\s+(type\s+)?[^"]*?from\s+"([^"]+)"/gm)].map((m) => ({ type: m[1] !== undefined, from: m[2]! }))
    expect(specs(src("store/project-file-read.ts")).every((i) => i.from.startsWith("node:"))).toBe(true)
    const guard = specs(src("store/mission/approve-guard.ts"))
    expect(guard.some((i) => i.from === "../project-file-read.ts")).toBe(true)
    expect(guard.filter((i) => i.from === "./mission-store.ts").every((i) => i.type)).toBe(true)
    expect(guard.some((i) => i.from.includes("data-store"))).toBe(false)
    const rec = src("data-store/backfill-record.ts")
    expect(rec).toContain('from "../store/project-file-read.ts"')
    expect(rec).not.toMatch(/function (lstatSegments|readSmallProjectFile)\b/)
    expect(src("store/mission/approve-guard.ts")).not.toMatch(/BACKFILL_GUARD_|openSync|lstatSync/)
  })
})
