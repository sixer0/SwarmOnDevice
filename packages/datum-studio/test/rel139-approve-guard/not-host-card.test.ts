// Swarm 1.3.9 row 130 (RC-C (2), reconciliation C-12; RC-B mark; MC B5 `requests`): once Swarm's own approval card
// (the host card: a request event carrying BACKFILL_HOST_MARK and the BACKFILL_APPROVAL_CONTEXT text) exists in the
// current draft period, only the answer decision of the latest host card approves the mission. Any other decision,
// including the person's approve on a card the agent worded, is refused APPROVAL_ANSWER_NOT_APPROVE, reason
// `not-host-card`. Without a host card the 1.3.8 rules apply unchanged (the RC-12 suite in rel138-mig stays green).
//
// The host card is written here with raw SQL, the way row 131's MissionStore.openBackfillApproval will write it, so the
// test does not depend on that method or on the RC-B reserved-context refusal in requestDecision (row 70).
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { BACKFILL_RECORD_REL } from "../../src/data-store/backfill-record.ts"
import { backfillAnswer } from "../../src/mcp-host/data/backfill-tool.ts"
import { missionLookupFromStore } from "../../src/mcp-host/data/preamble.ts"
import type { HostToolSession } from "../../src/mcp-host/tool-table.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { StoreError } from "../../src/store/errors.ts"
import * as guard from "../../src/store/mission/approve-guard.ts"
import type { MissionWriteOptions } from "../../src/store/mission/types.ts"
import type { StoreTx } from "../../src/store/types.ts"

// Spec text (MC B1 table, register F6; reconciliation 4.2 RC-B), spelled here so a drift in the module shows.
const CONTEXT = "Dibuka oleh Swarm setelah jawaban ya untuk migrasi data (backfill); hanya jawaban Anda di kartu ini yang menyetujui misi."
const MARK = { action: "request", host: "backfill" } as const

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel139-130-"))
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
const C = (id: string) => ({ id, by: "controller" as const, date: "2026-11-26", text: "plan self-approved", autonomous: true as const })
const record = (m: string, d: S) => tx((t) => M.recordDecision(t, m, d as never, ROOT))
const approve = (m: string, decision: string, opts: MissionWriteOptions = PERSON) => tx((t) => M.approve(t, m, decision, opts))
const status = (m: string) => M.get(m)!.mission.status as string
const yes = (dir: string, mission: string) => backfillAnswer({ action: "answer", answer: "yes", mission }, session(dir), { missions: lookup, now: () => Date.now() })
const OPTS = (ids: string[]) => ids.map((o) => ({ id: o, label: o, consequence: `choose ${o}` }))

/** An approval request the agent worded (tool path, today's rules). */
const agentCard = (m: string, id: string) =>
  tx((t) => M.requestDecision(t, m, { id, question: "Lanjutkan migrasi?", options: OPTS(["approve", "revise"]), blockingRows: ["1"] } as never))
/** The person's attested answer on the card. */
const answer = (m: string, id: string, option: string, decisionId: string) =>
  tx((t) => M.answerDecision(t, m, id, { option, by: "user", decisionId, via: "swarm", attested: true }, PERSON))

/** A card written as row 131 writes the host card; `mark` / `context` false build the two near-misses. */
function hostCard(m: string, id: string, o: { withdrawn?: boolean; mark?: boolean; context?: string | null } = {}) {
  return tx((t) => {
    const now = Date.now()
    const ctx = o.context === undefined ? CONTEXT : o.context
    t.run(
      `INSERT INTO mission_decision_request (mission_id, request_id, question, context, options, status, requested_by, time_created, time_closed)
       VALUES (?, ?, ?, ?, ?, ?, 'swarm', ?, ?)`,
      [m, id, `Setujui misi ${m} sebagai migrasi data (backfill)?`, ctx, JSON.stringify(OPTS(["approve", "decline"])), o.withdrawn ? "withdrawn" : "open", now, o.withdrawn ? now : null],
    )
    const detail = o.mark === false ? { request: id, action: "request", blockingRows: [] } : { request: id, ...MARK, blockingRows: [] }
    t.run(`INSERT INTO mission_event (mission_id, actor, verb, detail, time_created) VALUES (?, 'swarm', 'decision', ?, ?)`, [m, JSON.stringify(detail), now])
  })
}

async function outcome(p: Promise<unknown>): Promise<{ code: string; details: S }> {
  try {
    await p
    return { code: "ok", details: {} }
  } catch (e) {
    if (e instanceof StoreError) return { code: e.code, details: (e.details ?? {}) as S }
    throw e
  }
}

async function backfillDraft(tag: string, pre?: (m: string) => Promise<unknown>): Promise<{ dir: string; m: string }> {
  const dir = project()
  const m = `2026-11-26_backfill-130-${tag}`
  await draft(m, dir)
  if (pre) await pre(m)
  expect(yes(dir, m)).toMatchObject({ answer: "yes", mission: { id: m } })
  return { dir, m }
}

describe("row 130 RC-C (2): only the latest host card's answer approves a backfill mission", () => {
  test("the guard exports the host mark, the reserved context and the helpers by their register names", () => {
    expect((guard as S).BACKFILL_HOST_MARK).toEqual(MARK)
    expect((guard as S).BACKFILL_APPROVAL_CONTEXT).toBe(CONTEXT)
    expect([...CONTEXT].length).toBe(121)
    expect(typeof (guard as S).openApprovalRequestIds).toBe("function")
    expect(typeof (guard as S).isBackfillMission).toBe("function")
    expect(typeof (guard as S).latestBackfillHostCard).toBe("function")
  })

  test("red first: the person's approve on an agent card after the host card was declined is refused not-host-card", async () => {
    const { m } = await backfillDraft("a")
    await hostCard(m, "D-1")
    await answer(m, "D-1", "decline", "U1")
    await agentCard(m, "D-2")
    await answer(m, "D-2", "approve", "U2")
    // 1.3.8: R3 takes the latest answered approval request (D-2, approve) and approves. 1.3.9: refused.
    expect(await outcome(approve(m, "U2"))).toMatchObject({
      code: "APPROVAL_ANSWER_NOT_APPROVE",
      details: { mission: m, decision: "U2", request: "D-1", option: "decline", reason: "not-host-card" },
    })
    expect(status(m)).toBe("draft")
  })

  test("red first: a withdrawn host card leaves nothing that approves; an agent card's approve is refused not-host-card", async () => {
    const { m } = await backfillDraft("b")
    await hostCard(m, "D-1", { withdrawn: true })
    await agentCard(m, "D-2")
    await answer(m, "D-2", "approve", "U1")
    expect(await outcome(approve(m, "U1"))).toMatchObject({ code: "APPROVAL_ANSWER_NOT_APPROVE", details: { request: "D-1", reason: "not-host-card" } })
    expect(status(m)).toBe("draft")
  })

  test("the person's approve on the host card approves the mission", async () => {
    const { m } = await backfillDraft("c")
    await hostCard(m, "D-1")
    expect(await outcome(approve(m, "U1"))).toMatchObject({ code: "APPROVAL_REQUEST_OPEN" }) // R1: the card is still open
    await answer(m, "D-1", "approve", "U1")
    expect((await outcome(approve(m, "U1"))).code).toBe("ok")
    expect(status(m)).toBe("approved")
  })

  test("only the latest host card counts: an earlier host card's approve is refused after a later host card", async () => {
    const { m } = await backfillDraft("d")
    await hostCard(m, "D-1")
    await answer(m, "D-1", "approve", "U1")
    await hostCard(m, "D-2", { withdrawn: true })
    expect(await outcome(approve(m, "U1"))).toMatchObject({ code: "APPROVAL_ANSWER_NOT_APPROVE", details: { request: "D-2", reason: "not-host-card" } })
  })

  test("an autonomous controller decision is refused not-host-card once the host card exists", async () => {
    const { m } = await backfillDraft("e", (x) => record(x, C("C1")))
    await hostCard(m, "D-1")
    await answer(m, "D-1", "approve", "U1")
    expect(await outcome(approve(m, "C1", ROOT))).toMatchObject({ code: "APPROVAL_ANSWER_NOT_APPROVE", details: { decision: "C1", request: "D-1", reason: "not-host-card" } })
  })

  test("record tampering does not lift the rule: the host card alone is enough (store facts, not the file)", async () => {
    const { dir, m } = await backfillDraft("f")
    await hostCard(m, "D-1")
    await answer(m, "D-1", "decline", "U1")
    writeFileSync(path.join(dir, BACKFILL_RECORD_REL), "{}") // the record no longer names the mission
    expect(await tx((t) => (guard as S).isBackfillMission?.(t, m) ?? false)).toBe(false)
    await agentCard(m, "D-2")
    await answer(m, "D-2", "approve", "U2")
    expect(await outcome(approve(m, "U2"))).toMatchObject({ code: "APPROVAL_ANSWER_NOT_APPROVE", details: { reason: "not-host-card" } })
  })
})

describe("row 130 fallback: without a host card the 1.3.8 rules apply", () => {
  test("no host card (not-opened fallback): the person's approve on an agent card approves", async () => {
    const { m } = await backfillDraft("g")
    await agentCard(m, "D-1")
    await answer(m, "D-1", "approve", "U1")
    expect((await outcome(approve(m, "U1"))).code).toBe("ok")
  })

  test("near-misses are not host cards: the mark without the context, and the context without the mark", async () => {
    for (const [tag, o] of [["h1", { mark: true, context: "Kartu agen: setujui migrasi?" }], ["h2", { mark: false }]] as const) {
      const { m } = await backfillDraft(tag)
      await hostCard(m, "D-1", { withdrawn: true, ...o })
      await agentCard(m, "D-2")
      await answer(m, "D-2", "approve", "U1")
      expect((await outcome(approve(m, "U1"))).code).toBe("ok")
    }
  })

  test("the backfill refusal carries requests (empty: R1 refuses first while a card is open)", async () => {
    const { m } = await backfillDraft("i", (x) => record(x, C("C1")))
    expect(await outcome(approve(m, "C1", ROOT))).toMatchObject({ code: "APPROVAL_NEEDS_USER_DECISION", details: { reason: "backfill", requests: [] } })
  })

  test("openApprovalRequestIds lists the open approval requests of the draft period; R1 names the same ids", async () => {
    const { m } = await backfillDraft("j")
    const ids = () => tx((t) => (guard as S).openApprovalRequestIds(t, m))
    expect(await ids()).toEqual([])
    await hostCard(m, "D-1")
    expect(await ids()).toEqual(["D-1"])
    expect(await outcome(approve(m, "U9"))).toMatchObject({ code: "APPROVAL_REQUEST_OPEN", details: { requests: ["D-1"] } })
    await answer(m, "D-1", "approve", "U1")
    expect(await ids()).toEqual([])
    expect(await tx((t) => (guard as S).latestBackfillHostCard(t, m))).toMatchObject({ request: "D-1", status: "answered", option: "approve", answerDecision: "U1" })
  })
})
