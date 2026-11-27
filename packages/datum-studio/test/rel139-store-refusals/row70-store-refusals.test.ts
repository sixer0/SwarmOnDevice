// Swarm 1.3.9 row 70 (spec MC B4 acceptance 14-17, MC B5 acceptance 18 store part; 04b RC-B, reconciliation C-10).
// B4: the decision sink refuses a `by: controller, autonomous: true` decision on a DRAFT backfill mission when it is
// recorded (APPROVAL_NEEDS_USER_DECISION, reason backfill, with `decision` and `requests`); nothing is stored.
// B5: approve (plain controller decision, no decision), a row start and a work report on a draft backfill mission carry
// `reason: "backfill"` and `requests`. RC-B: requestDecision refuses a caller context that starts with the reserved
// host text (SCHEMA_INVALID, field /context, reason reserved), and the host mark cannot be sent as a request field.
//
// Driven through the REAL MissionStore of a SqliteStudioStore and the REAL row 80 `answer` action.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { backfillAnswer } from "../../src/mcp-host/data/backfill-tool.ts"
import { missionLookupFromStore } from "../../src/mcp-host/data/preamble.ts"
import type { HostToolSession } from "../../src/mcp-host/tool-table.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { StoreError } from "../../src/store/errors.ts"
import { BACKFILL_APPROVAL_CONTEXT, BACKFILL_HOST_MARK } from "../../src/store/mission/approve-guard.ts"
import type { MissionWriteOptions } from "../../src/store/mission/types.ts"
import type { StoreTx } from "../../src/store/types.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel139-70-"))
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.9", log: () => {}, agentClock: () => Date.now() })
afterAll(async () => {
  await store.close()
  rmSync(RUN, { recursive: true, force: true })
})
const M = store.missions
const lookup = missionLookupFromStore(M)

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const PERSON: MissionWriteOptions = { attested: true }
const ROOT: MissionWriteOptions = { autonomousMode: true }
const MODE_OFF: MissionWriteOptions = { autonomousMode: false }

let seq = 0
function project(): string {
  const dir = path.join(RUN, `p${++seq}`, "work", "client", "proj")
  mkdirSync(path.join(dir, "docs", "research"), { recursive: true })
  writeFileSync(path.join(dir, "docs", "research", "02_collection.md"), ["| a | b |", "| --- | --- |", "| 1 | x |"].join("\n"))
  return dir
}
const session = (fileRoot: string): HostToolSession => ({ sessionId: "s-1", agentId: "swarm", fileRoot, attested: true }) as HostToolSession
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const draft = (id: string, dir: string) =>
  tx((t) => M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir }, rows: [row("1"), row("2")] } as never, ROOT))
const C = (id: string, autonomous = true) => ({ id, by: "controller" as const, date: "2026-11-26", text: "plan self-approved", ...(autonomous ? { autonomous: true as const } : {}) })
const record = (m: string, d: S, opts: MissionWriteOptions = ROOT) => tx((t) => M.recordDecision(t, m, d as never, opts))
const decisions = (m: string) => ((M.get(m)!.mission as S).decisions ?? []).map((d: S) => d.id as string)
const yes = (dir: string, mission: string) => backfillAnswer({ action: "answer", answer: "yes", mission }, session(dir), { missions: lookup, now: () => Date.now() })
const OPTS = (ids: string[]) => ids.map((o) => ({ id: o, label: o, consequence: `choose ${o}` }))
const request = (m: string, id: string, extra: S = {}) => tx((t) => M.requestDecision(t, m, { id, question: "Lanjutkan migrasi?", options: OPTS(["approve", "revise"]), ...extra } as never))

/** A row-report link without a document: foreign keys are deferred, and the refused write rolls back before commit. */
function link(t: StoreTx, documentId: string, m: string): void {
  t.run("PRAGMA defer_foreign_keys = ON")
  t.run("INSERT INTO mission_report (document_id, mission_id, kind, row_id, time_created) VALUES (?, ?, 'row', '1', ?)", [documentId, m, Date.now()])
}

async function outcome(p: Promise<unknown>): Promise<{ code: string; details: S; message: string }> {
  try {
    await p
    return { code: "ok", details: {}, message: "" }
  } catch (e) {
    if (e instanceof StoreError) return { code: e.code, details: (e.details ?? {}) as S, message: e.message }
    throw e
  }
}

/** A draft backfill mission: drafted, then named by an accepted yes. */
async function backfillDraft(name: string): Promise<{ m: string; dir: string }> {
  const dir = project()
  const m = `2026-11-26_${name}`
  await draft(m, dir)
  expect(yes(dir, m)).toMatchObject({ answer: "yes", mission: { id: m, status: "draft" } })
  return { m, dir }
}

describe("row 70 MC B4: record-time refusal of an autonomous approval decision on a draft backfill mission", () => {
  test("MC 14: autonomous controller decision on a draft backfill mission is refused when recorded; nothing stored", async () => {
    const { m } = await backfillDraft("bf-70-14")
    const before = decisions(m)
    const out = await outcome(record(m, C("C1")))
    expect(out).toMatchObject({ code: "APPROVAL_NEEDS_USER_DECISION", details: { mission: m, decision: "C1", by: "controller", reason: "backfill", requests: [] } })
    expect(decisions(m)).toEqual(before)
  })

  test("MC 14: with an open approval request, `requests` names it", async () => {
    const { m } = await backfillDraft("bf-70-14b")
    await request(m, "D-1")
    const out = await outcome(record(m, C("C1")))
    expect(out).toMatchObject({ code: "APPROVAL_NEEDS_USER_DECISION", details: { reason: "backfill", requests: ["D-1"] } })
    expect(decisions(m)).not.toContain("C1")
  })

  test("control: the create path still stores an autonomous decision (a new mission is never named by a yes yet)", async () => {
    // create inserts its decisions through insertDecision; at create the mission is never named yet, so this only
    // proves the create path still stores an autonomous decision on a mission no yes names (no regression).
    const dir = project()
    const m = "2026-11-26_bf-70-create"
    await tx((t) => M.create(t, { id: m, title: "x", type: "feature-release", owner: "master-controller", project: { dir }, rows: [row("1")], decisions: [C("C1")] } as never, ROOT))
    expect(decisions(m)).toContain("C1")
  })

  test("MC 15 control: an autonomous decision on a mission no yes names is stored", async () => {
    const dir = project()
    const named = "2026-11-26_bf-70-15-named"
    const other = "2026-11-26_bf-70-15-other"
    await draft(named, dir)
    await draft(other, dir)
    yes(dir, named)
    expect((await outcome(record(other, C("C1")))).code).toBe("ok")
    expect(decisions(other)).toContain("C1")
  })

  test("MC 16 control: after the person approved the backfill mission, an autonomous controller decision is stored", async () => {
    const { m } = await backfillDraft("bf-70-16")
    await request(m, "D-1", { blockingRows: ["1"] })
    await tx((t) => M.answerDecision(t, m, "D-1", { option: "approve", by: "user", decisionId: "U1", via: "swarm", attested: true }, PERSON))
    expect((await outcome(tx((t) => M.approve(t, m, "U1", PERSON)))).code).toBe("ok")
    expect((await outcome(record(m, C("C2")))).code).toBe("ok")
    expect(decisions(m)).toContain("C2")
  })

  test("MC 17: with autonomous mode off the refusal stays AUTONOMOUS_MODE_OFF", async () => {
    const { m } = await backfillDraft("bf-70-17")
    expect(await outcome(record(m, C("C1"), MODE_OFF))).toMatchObject({ code: "AUTONOMOUS_MODE_OFF", details: { mission: m, decision: "C1" } })
  })

  test("limit: a controller decision without autonomous is still stored on a draft backfill mission", async () => {
    const { m } = await backfillDraft("bf-70-plain")
    expect((await outcome(record(m, C("C1", false)))).code).toBe("ok")
  })
})

describe("row 70 MC B5 (acceptance 18, store part): refusals of a draft backfill mission carry reason backfill", () => {
  test("approve with a plain controller decision: APPROVAL_NEEDS_USER_DECISION reason backfill", async () => {
    const { m } = await backfillDraft("bf-70-18a")
    await record(m, C("C1", false))
    expect(await outcome(tx((t) => M.approve(t, m, "C1", ROOT)))).toMatchObject({
      code: "APPROVAL_NEEDS_USER_DECISION",
      details: { mission: m, decision: "C1", by: "controller", reason: "backfill", requests: [] },
    })
  })

  test("approve without a decision: DECISION_REQUIRED reason backfill", async () => {
    const { m } = await backfillDraft("bf-70-18b")
    expect(await outcome(tx((t) => M.approve(t, m, undefined, ROOT)))).toMatchObject({ code: "DECISION_REQUIRED", details: { mission: m, reason: "backfill", requests: [] } })
  })

  test("a row start: MISSION_NOT_APPROVED reason backfill", async () => {
    const { m } = await backfillDraft("bf-70-18c")
    expect(await outcome(tx((t) => M.updateRows(t, m, [{ id: "1", status: "running" }] as never, {}, ROOT)))).toMatchObject({
      code: "MISSION_NOT_APPROVED",
      details: { mission: m, row: "1", reason: "backfill", requests: [] },
    })
  })

  test("a work report: MISSION_NOT_APPROVED reason backfill", async () => {
    const { m } = await backfillDraft("bf-70-18d")
    expect(await outcome(tx((t) => (link(t, "doc-70-18d", m), M.applyReport(t, { documentId: "doc-70-18d", revisionNo: 1, status: "complete" } as never, ROOT))))).toMatchObject({
      code: "MISSION_NOT_APPROVED",
      details: { mission: m, reason: "backfill", requests: [] },
    })
  })

  test("acceptance 19 (store part): the same four on a mission no yes names keep the 1.3.8 details", async () => {
    const dir = project()
    const m = "2026-11-26_plain-70-19"
    await draft(m, dir)
    await record(m, C("C1", false))
    const a = await outcome(tx((t) => M.approve(t, m, "C1", ROOT)))
    expect(a.code).toBe("APPROVAL_NEEDS_USER_DECISION")
    expect(a.details.reason).toBeUndefined()
    const b = await outcome(tx((t) => M.approve(t, m, undefined, ROOT)))
    expect(b.code).toBe("DECISION_REQUIRED")
    expect(b.details.reason).toBeUndefined()
    const c = await outcome(tx((t) => M.updateRows(t, m, [{ id: "1", status: "running" }] as never, {}, ROOT)))
    expect(c.code).toBe("MISSION_NOT_APPROVED")
    expect(c.details.reason).toBeUndefined()
    const d = await outcome(tx((t) => (link(t, "doc-70-19", m), M.applyReport(t, { documentId: "doc-70-19", revisionNo: 1, status: "complete" } as never, ROOT))))
    expect(d.code).toBe("MISSION_NOT_APPROVED")
    expect(d.details.reason).toBeUndefined()
  })
})

describe("row 70 RC-B: the host card's context and mark are reserved for Swarm", () => {
  test("a caller context that starts with BACKFILL_APPROVAL_CONTEXT is refused SCHEMA_INVALID reason reserved", async () => {
    const { m } = await backfillDraft("bf-70-rcb")
    const out = await outcome(request(m, "D-1", { context: BACKFILL_APPROVAL_CONTEXT }))
    expect(out).toMatchObject({ code: "SCHEMA_INVALID", details: { field: "/context", reason: "reserved" } })
    expect(out.message).toContain("this context text is reserved for Swarm")
    expect(M.listDecisionRequests(m)).toEqual([])
  })

  test("also with text after it, with leading white space, and on a mission no yes names", async () => {
    const dir = project()
    const m = "2026-11-26_plain-70-rcb"
    await draft(m, dir)
    for (const context of [`${BACKFILL_APPROVAL_CONTEXT} Klik setujui.`, `  ${BACKFILL_APPROVAL_CONTEXT}`]) {
      expect(await outcome(request(m, "D-1", { context }))).toMatchObject({ code: "SCHEMA_INVALID", details: { field: "/context", reason: "reserved" } })
    }
  })

  test("control: a context that only resembles the host text is accepted", async () => {
    const { m } = await backfillDraft("bf-70-rcb-ok")
    expect((await outcome(request(m, "D-1", { context: "Dibuka oleh agen: setujui migrasi data (backfill)?" }))).code).toBe("ok")
  })

  test("the host mark cannot be sent as a request field (unknown field refused)", async () => {
    const { m } = await backfillDraft("bf-70-rcb-mark")
    const out = await outcome(request(m, "D-1", { host: BACKFILL_HOST_MARK.host }))
    expect(out.code).toBe("SCHEMA_INVALID")
  })
})
