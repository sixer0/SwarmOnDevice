// Swarm 1.3.9 row 132: only the person answers, withdraws or supersedes the host card (spec MC B3 as amended by
// reconciliation C-09; 04b RC-F). The host card is the approval request MissionStore.openBackfillApproval opens (row 131):
// its request event carries BACKFILL_HOST_MARK and its context is BACKFILL_APPROVAL_CONTEXT.
//   MC 12 (red then green): a `by: controller` answer, or any answer that is not attested `by: user`, is refused
//     SESSION_NOT_ATTESTED reason backfill and the card stays open; a withdraw and a `supersedes` by an agent likewise.
//   RC-F: a verified chat answer (`decline`) on the host card is refused SESSION_NOT_ATTESTED reason backfill.
//   MC 13 (control): an approval request the agent opened itself is still answered `by: controller` and withdrawn.
//   openBackfillApproval's own withdrawals touch only agent cards.
// Driven through the REAL MissionStore of a SqliteStudioStore; record and proof files are written by hand (row 71's job).
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { StoreError } from "../../src/store/errors.ts"
import { BACKFILL_PROOF_REL, BACKFILL_RECORD_REL } from "../../src/store/project-file-read.ts"
import { BACKFILL_APPROVAL_CONTEXT } from "../../src/store/mission/approve-guard.ts"
import type { MissionWriteOptions } from "../../src/store/mission/types.ts"
import type { StoreTx } from "../../src/store/types.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel139-132-"))
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.9", log: () => {}, agentClock: () => Date.now() })
afterAll(async () => {
  await store.close()
  rmSync(RUN, { recursive: true, force: true })
})
const M = store.missions

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const PERSON: MissionWriteOptions = { attested: true }
const ROOT: MissionWriteOptions = { autonomousMode: true }
const PROVEN: MissionWriteOptions = { callerProven: true }

let seq = 0
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const OPTS = (ids: string[]) => ids.map((o) => ({ id: o, label: o, consequence: `choose ${o}` }))
const agentCard = (m: string, id: string, extra: S = {}) => tx((t) => M.requestDecision(t, m, { id, question: "Lanjutkan migrasi?", options: OPTS(["approve", "revise"]), ...extra } as never, ROOT))
const requests = (m: string): Record<string, S> => Object.fromEntries((M.listDecisionRequests(m) as S[]).map((r) => [r.id, r]))
const AT = "2026-11-26T08:00:00.000Z"

async function outcome(p: Promise<unknown>): Promise<{ code: string; details: S }> {
  try {
    await p
    return { code: "ok", details: {} }
  } catch (e) {
    if (e instanceof StoreError) return { code: e.code, details: (e.details ?? {}) as S }
    throw e
  }
}

/** A draft mission with the person's bound yes; `host` opens Swarm's card (row 131) and returns its id. */
async function backfillDraft(tag: string): Promise<{ m: string; host: () => Promise<string> }> {
  const dir = path.join(RUN, `p${++seq}`, "work", "client", "proj")
  mkdirSync(path.join(dir, "docs", "00_register"), { recursive: true })
  const m = `2026-11-26_backfill-132-${tag}`
  await tx((t) => M.create(t, { id: m, title: `Mission ${m}`, type: "feature-release", owner: "master-controller", project: { dir }, rows: [row("1"), row("2")] } as never, ROOT))
  writeFileSync(path.join(dir, BACKFILL_RECORD_REL), JSON.stringify({ version: 1, answer: "yes", answeredAt: AT, mission: m, offered: { files: 1 }, moves: [] }))
  writeFileSync(path.join(dir, BACKFILL_PROOF_REL), JSON.stringify({ version: 1, answer: "yes", answeredAt: AT, mission: m, kind: "attested" }))
  const host = async () => {
    const o = (await tx((t) => (M as S).openBackfillApproval(t, m, PROVEN))) as S
    expect(o.outcome).toBe("opened")
    return o.request as string
  }
  return { m, host }
}

const expectRefused = (o: { code: string; details: S }, m: string, request: string) => {
  expect(o.code).toBe("SESSION_NOT_ATTESTED")
  expect(o.details).toMatchObject({ mission: m, request, reason: "backfill" })
}

describe("row 132 MC 12: only the person answers the host card", () => {
  test("a by: controller answer is refused SESSION_NOT_ATTESTED reason backfill; the card stays open, no decision stored", async () => {
    const { m, host } = await backfillDraft("ctl")
    const id = await host()
    expectRefused(await outcome(tx((t) => M.answerDecision(t, m, id, { option: "decline", by: "controller", decisionId: "C1" }, ROOT))), m, id)
    expect(requests(m)[id]).toMatchObject({ status: "open", context: BACKFILL_APPROVAL_CONTEXT })
    expect(((M.get(m)!.mission as S).decisions ?? []).length).toBe(0)
  })

  test("by: user without attestation, and by: controller with attestation, are both refused", async () => {
    const { m, host } = await backfillDraft("half")
    const id = await host()
    expectRefused(await outcome(tx((t) => M.answerDecision(t, m, id, { option: "decline", by: "user", decisionId: "U1" }, ROOT))), m, id)
    expectRefused(await outcome(tx((t) => M.answerDecision(t, m, id, { option: "decline", by: "controller", decisionId: "C1", attested: true }, PERSON))), m, id)
    expect(requests(m)[id]!.status).toBe("open")
  })

  test("an agent withdraw of the host card is refused with the same code and reason; the card stays open", async () => {
    const { m, host } = await backfillDraft("wd")
    const id = await host()
    expectRefused(await outcome(tx((t) => M.withdrawDecision(t, m, id, ROOT, "agent closes it"))), m, id)
    expect(requests(m)[id]!.status).toBe("open")
  })

  test("an agent request that supersedes the host card is refused; nothing is stored", async () => {
    const { m, host } = await backfillDraft("sup")
    const id = await host()
    expectRefused(await outcome(agentCard(m, "D-9", { supersedes: [id] })), m, id)
    const rs = requests(m)
    expect(rs[id]!.status).toBe("open")
    expect(rs["D-9"]).toBeUndefined()
  })

  test("RC-F: a verified chat decline on the host card is refused SESSION_NOT_ATTESTED reason backfill; the card stays open", async () => {
    const { m, host } = await backfillDraft("chat")
    const id = await host()
    const o = await outcome(tx((t) => M.answerDecisionFromChat(t, m, id, { option: "decline", quote: "tidak, jangan migrasi dulu ya", messageID: "msg_132_1", messageTime: Date.now() + 60_000 }, ROOT)))
    expectRefused(o, m, id)
    expect(requests(m)[id]!.status).toBe("open")
  })

  test("control: the person's attested by: user answer closes the host card", async () => {
    const { m, host } = await backfillDraft("person")
    const id = await host()
    const out = await tx((t) => M.answerDecision(t, m, id, { option: "decline", by: "user", decisionId: "U1", via: "swarm", attested: true }, PERSON))
    expect(out.decision.id).toBe("U1")
    expect(requests(m)[id]!.status).toBe("answered")
  })

  test("control: the person (attested) may withdraw the host card or supersede it", async () => {
    const a = await backfillDraft("pwd")
    const idA = await a.host()
    await tx((t) => M.withdrawDecision(t, a.m, idA, PERSON))
    expect(requests(a.m)[idA]!.status).toBe("withdrawn")
    const b = await backfillDraft("psup")
    const idB = await b.host()
    await tx((t) => M.requestDecision(t, b.m, { id: "D-9", question: "Revisi?", options: OPTS(["approve", "revise"]), supersedes: [idB] } as never, PERSON))
    expect(requests(b.m)[idB]).toMatchObject({ status: "withdrawn", supersededBy: "D-9" })
  })
})

describe("row 132 MC 13: an approval request the agent opened keeps the 1.3.8 rules", () => {
  test("answered by: controller and withdrawn by the agent, on a backfill draft without a host card", async () => {
    const { m } = await backfillDraft("mc13")
    await agentCard(m, "D-1")
    const out = await tx((t) => M.answerDecision(t, m, "D-1", { option: "revise", by: "controller", decisionId: "C1" }, ROOT))
    expect(out.decision.id).toBe("C1")
    await agentCard(m, "D-2")
    await tx((t) => M.withdrawDecision(t, m, "D-2", ROOT))
    expect(requests(m)["D-2"]!.status).toBe("withdrawn")
  })

  test("an agent card next to the host card stays agent-controlled (answer and supersede)", async () => {
    const { m, host } = await backfillDraft("mc13b")
    const id = await host()
    await agentCard(m, "D-7", { blockingRows: ["1"] })
    await agentCard(m, "D-8", { blockingRows: ["1"], supersedes: ["D-7"] })
    expect(requests(m)["D-7"]).toMatchObject({ status: "withdrawn", supersededBy: "D-8" })
    await tx((t) => M.withdrawDecision(t, m, "D-8", ROOT))
    expect(requests(m)[id]!.status).toBe("open")
  })
})

describe("row 132: openBackfillApproval withdraws only agent cards", () => {
  test("the agent's open approval request is superseded by the host card; the host card stays open", async () => {
    const { m, host } = await backfillDraft("own")
    await agentCard(m, "D-1")
    const id = await host()
    const rs = requests(m)
    expect(rs["D-1"]).toMatchObject({ status: "withdrawn", supersededBy: id })
    expect(rs[id]).toMatchObject({ status: "open", context: BACKFILL_APPROVAL_CONTEXT })
  })
})
