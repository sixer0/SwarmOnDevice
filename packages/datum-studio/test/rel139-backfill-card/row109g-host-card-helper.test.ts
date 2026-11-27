// Swarm 1.3.9 row 109g. 07 ISSUE 3: "is this the host card" is one exported rule, `isHostCardRequest` in approve-guard.ts,
// read by decision-sync.ts `refuseHostCardUnlessPerson` (RC-F) and backed by the same facts rule H judges.
// ISSUE-106-6 (RC-H): the mission title loses its bidi control characters (U+202A-U+202E,
// U+2066-U+2069) when Swarm puts it into the host card's question, so an agent-chosen title cannot reorder the text
// the person reads. C0 and DEL still become a space, and the 80 code point cut is unchanged.
//
// Driven through the REAL MissionStore of a SqliteStudioStore; the record and proof files are written by hand.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { BACKFILL_PROOF_REL, BACKFILL_RECORD_REL } from "../../src/store/project-file-read.ts"
import { BACKFILL_APPROVAL_CONTEXT, isHostCardRequest } from "../../src/store/mission/approve-guard.ts"
import { refuseHostCardUnlessPerson } from "../../src/store/mission/decision-sync.ts"
import type { MissionWriteOptions } from "../../src/store/mission/types.ts"
import type { StoreTx } from "../../src/store/types.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel139-109g-card-"))
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.9", log: () => {}, agentClock: () => Date.now() })
afterAll(async () => {
  await store.close()
  rmSync(RUN, { recursive: true, force: true })
})
const M = store.missions

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ROOT: MissionWriteOptions = { autonomousMode: true }
const PROVEN: MissionWriteOptions = { callerProven: true }
const AT = "2026-11-26T08:00:00.000Z"

let seq = 0
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
async function backfillDraft(title: string): Promise<string> {
  const dir = path.join(RUN, `p${++seq}`, "work", "client", "proj")
  mkdirSync(path.join(dir, "docs", "00_register"), { recursive: true })
  const m = `2026-11-26_backfill-109g-${seq}`
  await tx((t) => M.create(t, { id: m, title, type: "feature-release", owner: "master-controller", project: { dir }, rows: [row("1"), row("2")] } as never, ROOT))
  writeFileSync(path.join(dir, BACKFILL_RECORD_REL), JSON.stringify({ version: 1, answer: "yes", answeredAt: AT, mission: m, offered: { files: 1 }, moves: [] }))
  writeFileSync(path.join(dir, BACKFILL_PROOF_REL), JSON.stringify({ version: 1, answer: "yes", answeredAt: AT, mission: m, kind: "attested" }))
  return m
}
const open = (m: string): Promise<S> => tx((t) => (M as S).openBackfillApproval(t, m, PROVEN))
const question = (m: string): string => (M.listDecisionRequests(m) as S[])[0]!.question as string

const BIDI = /[‪-‮⁦-⁩]/

describe("row 109g 07 ISSUE 3: one host-card rule (isHostCardRequest) for the guard and decision-sync", () => {
  const OPTS = ["approve", "revise"].map((o) => ({ id: o, label: o, consequence: `choose ${o}` }))
  const card = (m: string, id: string, context?: string) => tx((t) => M.requestDecision(t, m, { id, question: "Lanjutkan migrasi?", options: OPTS, ...(context ? { context } : {}) } as never, ROOT))
  const isHost = (m: string, id: string) => {
    const req = (M.listDecisionRequests(m) as S[]).find((r) => r.id === id)
    return tx((t) => isHostCardRequest(t, m, { id, context: req?.context ?? null }))
  }

  test("the card Swarm opened is the host card, open and after the person's answer", async () => {
    const m = await backfillDraft("Migrasi")
    await card(m, "D-1", "Dibuka oleh agen: setujui migrasi data (backfill)?")
    expect(await open(m)).toMatchObject({ outcome: "opened", request: "D-2", superseded: ["D-1"] })
    expect(await isHost(m, "D-2")).toBe(true)
    expect(await isHost(m, "D-1")).toBe(false)
    await tx((t) => M.answerDecision(t, m, "D-2", { option: "approve", by: "user", decisionId: "U1", via: "swarm", attested: true }, { attested: true }))
    expect(await isHost(m, "D-2")).toBe(true)
  })

  test("the host context without the store mark, an unknown id and a wrong context are not the host card", async () => {
    const m = await backfillDraft("Migrasi")
    expect(await open(m)).toMatchObject({ outcome: "opened", request: "D-1" })
    // The store refuses the reserved text from a caller (row 70), so an unmarked row with the host text is written here
    // directly, as a damaged or foreign store would hold it.
    await tx((t) =>
      t.run("INSERT INTO mission_decision_request (mission_id, request_id, question, context, options, status, requested_by, time_created) VALUES (?, 'D-9', 'q', ?, ?, 'open', 'controller', ?)", [m, BACKFILL_APPROVAL_CONTEXT, JSON.stringify(OPTS), Date.now()]),
    )
    expect(await isHost(m, "D-9")).toBe(false)
    expect(await tx((t) => isHostCardRequest(t, m, { id: "D-404", context: BACKFILL_APPROVAL_CONTEXT }))).toBe(false)
    expect(await tx((t) => isHostCardRequest(t, m, { id: "D-1", context: "other" }))).toBe(false)
    expect(await tx((t) => isHostCardRequest(t, m, { id: "D-1", context: null }))).toBe(false)
  })

  test("decision-sync refuses an agent on the host card through the same rule (RC-F unchanged)", async () => {
    const m = await backfillDraft("Migrasi")
    expect(await open(m)).toMatchObject({ outcome: "opened", request: "D-1" })
    const withdraw = await tx((t) => M.withdrawDecision(t, m, "D-1", ROOT)).then(
      () => "ok",
      (e: S) => `${e.code}:${e.details?.reason}`,
    )
    expect(withdraw).toBe("SESSION_NOT_ATTESTED:backfill")
    expect(await tx((t) => refuseHostCardUnlessPerson(t, m, { id: "D-1", context: BACKFILL_APPROVAL_CONTEXT }, true))).toBeUndefined()
  })
})

describe("row 109g ISSUE-106-6: bidi controls are stripped from the title in the card question", () => {
  test("a title with every bidi control shows none of them on the card", async () => {
    const m = await backfillDraft("Migrasi ‮gnalep‬ data ⁦isolasi⁩ ‪‫‭⁧⁨ akhir")
    expect(await open(m)).toMatchObject({ outcome: "opened", request: "D-1" })
    const q = question(m)
    expect(BIDI.test(q)).toBe(false)
    expect(q).toBe(`Setujui misi ${m} "Migrasi gnalep data isolasi  akhir" (2 baris) sebagai migrasi data (backfill)?`)
  })

  // Row 109m (02b ISSUE-106R-2, 03b R2): the title strip uses the same Cf/Default_Ignorable constant as the reserved check.
  test("row 109m: other format and default-ignorable characters are stripped from the title too", async () => {
    const hidden = [0x00ad, 0x180e, 0x206a, 0xe0041, 0xfe0f, 0x200e].map((cp) => String.fromCodePoint(cp))
    const m = await backfillDraft(`Mig${hidden.join("")}rasi ${hidden[0]}data`)
    expect(await open(m)).toMatchObject({ outcome: "opened", request: "D-1" })
    expect(question(m)).toBe(`Setujui misi ${m} "Migrasi data" (2 baris) sebagai migrasi data (backfill)?`)
  })

  test("control: a plain title is shown unchanged", async () => {
    const m = await backfillDraft("Migrasi data pelanggan")
    expect(await open(m)).toMatchObject({ outcome: "opened" })
    expect(question(m)).toBe(`Setujui misi ${m} "Migrasi data pelanggan" (2 baris) sebagai migrasi data (backfill)?`)
  })
})
