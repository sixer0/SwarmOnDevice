// Swarm 1.3.9 row 109m (verification/03b_code_review_fixes.md R6). `isHostCardRequest` (row 109g) judges the host card
// inside the current draft period only. That is safe because no decision request stays open into a new draft period:
// every close (set_status done or cancelled, and abandon of an extension draft) runs `closeLeftovers`, and a reopen
// starts only from done. This file pins that invariant. A host card opened in a reopened draft is still open when the
// extension is abandoned; after the abandon and after the next reopen no request is open, and the old card is no
// longer the host card.
//
// Driven through the REAL MissionStore of a SqliteStudioStore; the record and proof files are written by hand.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { BACKFILL_PROOF_REL, BACKFILL_RECORD_REL } from "../../src/store/project-file-read.ts"
import { isHostCardRequest } from "../../src/store/mission/approve-guard.ts"
import type { MissionWriteOptions } from "../../src/store/mission/types.ts"
import type { StoreTx } from "../../src/store/types.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel139-109m-"))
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
const AT = "2026-11-26T08:00:00.000Z"
const REVISE = { kind: "revise" as const, reason: "the person asked for another migration pass" }

const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const OPTS = ["approve", "revise"].map((o) => ({ id: o, label: o, consequence: `choose ${o}` }))
const requests = (m: string): S[] => M.listDecisionRequests(m) as S[]
const openRequests = (m: string): S[] => requests(m).filter((r) => r.status === "open")
const isHost = (m: string, r: S) => tx((t) => isHostCardRequest(t, m, { id: r.id, context: r.context ?? null }))

/** A done mission (ordinary, approved by the person), then the backfill yes of its folder naming it. */
async function doneMission(tag: string): Promise<string> {
  const dir = path.join(RUN, tag, "work", "client", "proj")
  mkdirSync(path.join(dir, "docs", "00_register"), { recursive: true })
  const m = `2026-11-26_reopen-109m-${tag}`
  await tx((t) => M.create(t, { id: m, title: `Mission ${m}`, type: "feature-release", owner: "master-controller", project: { dir }, rows: [row("1")] } as never, ROOT))
  await tx((t) => M.requestDecision(t, m, { id: "D-1", question: "Setujui rencana?", options: OPTS } as never, ROOT))
  await tx((t) => M.answerDecision(t, m, "D-1", { option: "approve", by: "user", decisionId: "U1", via: "swarm", attested: true }, PERSON))
  await tx((t) => M.approve(t, m, "U1", PERSON))
  await tx((t) => M.updateRows(t, m, [{ id: "1", status: "running" }], {}, ROOT))
  await tx((t) => M.updateRows(t, m, [{ id: "1", status: "done", note: "tests pass" }], {}, ROOT))
  await tx((t) => M.setStatus(t, m, "done", {}, ROOT))
  writeFileSync(path.join(dir, BACKFILL_RECORD_REL), JSON.stringify({ version: 1, answer: "yes", answeredAt: AT, mission: m, offered: { files: 1 }, moves: [] }))
  writeFileSync(path.join(dir, BACKFILL_PROOF_REL), JSON.stringify({ version: 1, answer: "yes", answeredAt: AT, mission: m, kind: "attested" }))
  return m
}
const reopen = (m: string) => tx((t) => M.setStatus(t, m, "draft", { extend: REVISE }, PERSON))

describe("row 109m R6: no decision request stays open into a new draft period", () => {
  test("a host card open when the extension is abandoned is withdrawn, and the next reopen has no open request", async () => {
    const m = await doneMission("abandon")
    expect(await reopen(m)).toMatchObject({ from: "done", to: "draft" })
    const opened = await tx((t) => (M as S).openBackfillApproval(t, m, PROVEN))
    expect(opened).toMatchObject({ outcome: "opened" })
    const card = requests(m).find((r) => r.id === opened.request)!
    expect(card.status).toBe("open")
    expect(await isHost(m, card)).toBe(true)
    // An agent card is open beside it.
    await tx((t) => M.requestDecision(t, m, { id: "D-9", question: "Lanjutkan?", options: OPTS } as never, ROOT))
    expect(openRequests(m).map((r) => r.id).sort()).toEqual([opened.request, "D-9"].sort())

    expect(await tx((t) => M.setStatus(t, m, "done", {}, ROOT))).toMatchObject({ to: "done", outcome: "abandoned" })
    expect(openRequests(m)).toEqual([])
    expect(requests(m).find((r) => r.id === opened.request)!.status).toBe("withdrawn")

    expect(await reopen(m)).toMatchObject({ from: "done", to: "draft" })
    expect((M.get(m)!.mission as S).status).toBe("draft")
    expect(openRequests(m)).toEqual([])
    expect(await isHost(m, requests(m).find((r) => r.id === opened.request)!)).toBe(false)
  })

  test("a request open when a running extension is set done is withdrawn before the next reopen", async () => {
    const m = await doneMission("done")
    await reopen(m)
    await tx((t) => M.requestDecision(t, m, { id: "D-2", question: "Setujui revisi?", options: OPTS } as never, ROOT))
    await tx((t) => M.answerDecision(t, m, "D-2", { option: "approve", by: "user", decisionId: "U9", via: "swarm", attested: true }, PERSON))
    await tx((t) => M.approve(t, m, "U9", PERSON))
    await tx((t) => M.setStatus(t, m, "running", {}, ROOT))
    await tx((t) => M.requestDecision(t, m, { id: "D-3", question: "Lanjutkan?", options: OPTS } as never, ROOT))
    expect(openRequests(m).map((r) => r.id)).toEqual(["D-3"])
    await tx((t) => M.setStatus(t, m, "done", {}, ROOT))
    expect(openRequests(m)).toEqual([])
    await reopen(m)
    expect(openRequests(m)).toEqual([])
  })
})
