// Swarm 1.3.9 row 131: MissionStore.openBackfillApproval (spec MC B1 as amended by reconciliation C-05 and C-08;
// 04b RC-A, RC-C (1), RC-D, RC-E, RC-H). Order inside the method, one store transaction:
//   (0) caller: subagent -> not-opened APPROVE_BY_SUBAGENT; not attested and not proven -> not-opened MISSION_HELD
//       reason caller-unproven (RC-D)
//   (1) the CURRENT record (not history) says yes for this mission and the bound proof file exists; else not-opened
//       DATA_BACKFILL_PERSON_ONLY (RC-E)
//   (2) mission draft; else not-draft, plus one high finding when the approval decision is not the person's (RC-A race)
//   (3) a host card of this draft period exists: open -> open; answered or withdrawn -> answered
//   (4) otherwise open the host card (event detail carries BACKFILL_HOST_MARK) and withdraw every open approval request
//       the agent opened in this draft period (reason superseded, superseded_by = host card) -> opened
// It records no decision and changes no status. Driven through the REAL MissionStore of a SqliteStudioStore; the record
// and proof files are written by hand (row 71 owns the tool path that writes them).
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { BACKFILL_PROOF_REL, BACKFILL_RECORD_REL } from "../../src/store/project-file-read.ts"
import { BACKFILL_APPROVAL_CONTEXT, BACKFILL_HOST_MARK, latestBackfillHostCard } from "../../src/store/mission/approve-guard.ts"
import type { MissionWriteOptions, SessionLink } from "../../src/store/mission/types.ts"
import type { StoreTx } from "../../src/store/types.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel139-131-"))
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
/** The yes call of a proven root session (writeOptions of the data tool). */
const PROVEN: MissionWriteOptions = { callerProven: true }
const swarm = (ref: string, role?: SessionLink["role"]): SessionLink => ({ client: "swarm", ref, ...(role ? { role } : {}) })

// Spec texts (MC B1 table; 04b RC-H; reconciliation 4.2), spelled here so a drift in the module shows.
const OPTIONS = [
  { id: "approve", label: "Setujui", consequence: "Misi disetujui; agen boleh memulai baris migrasinya." },
  { id: "decline", label: "Tolak", consequence: "Misi tetap draf; agen tidak memindahkan data dan merevisi rencana sesuai arahan Anda." },
]
const FINDING_TITLE = "backfill mission approved before the person's yes, without the approval card"

let seq = 0
function project(): string {
  const dir = path.join(RUN, `p${++seq}`, "work", "client", "proj")
  mkdirSync(path.join(dir, "docs", "00_register"), { recursive: true })
  return dir
}
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
const row = (id: string, status = "pending") => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status, output: `implementation/${id}.md`, verification: "tests pass" })
const draft = (id: string, dir: string, o: { title?: string; rows?: S[]; opts?: MissionWriteOptions } = {}) =>
  tx((t) => M.create(t, { id, title: o.title ?? `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir }, rows: o.rows ?? [row("1"), row("2")] } as never, o.opts ?? ROOT))
const OPTS = (ids: string[]) => ids.map((o) => ({ id: o, label: o, consequence: `choose ${o}` }))
const agentCard = (m: string, id: string) => tx((t) => M.requestDecision(t, m, { id, question: "Lanjutkan migrasi?", options: OPTS(["approve", "revise"]), blockingRows: ["1"] } as never))
const answer = (m: string, id: string, option: string, decisionId: string) => tx((t) => M.answerDecision(t, m, id, { option, by: "user", decisionId, via: "swarm", attested: true }, PERSON))
const open = (m: string, opts: MissionWriteOptions | undefined = PROVEN): Promise<S> => tx((t) => (M as S).openBackfillApproval(t, m, opts))
const requests = (m: string): S[] => M.listDecisionRequests(m) as S[]
const decisions = (m: string): string[] => ((M.get(m)!.mission as S).decisions ?? []).map((d: S) => d.id as string)

const AT = "2026-11-26T08:00:00.000Z"
/** The record of CONSENT (row 71 shape) and, unless `proof: false`, its bound typed proof. */
function writeYes(dir: string, mission: string, o: { proof?: boolean | S; history?: boolean; answer?: "yes" | "no" } = {}) {
  const ans = o.answer ?? "yes"
  const rec: S = o.history
    ? { version: 1, answer: "no", answeredAt: AT, offered: { files: 1 }, moves: [], history: [{ answer: "yes", answeredAt: "2026-11-25T08:00:00.000Z", mission }] }
    : { version: 1, answer: ans, answeredAt: AT, ...(ans === "yes" ? { mission } : {}), offered: { files: 1 }, moves: [] }
  writeFileSync(path.join(dir, BACKFILL_RECORD_REL), JSON.stringify(rec))
  if (o.proof === false) return
  const proof = typeof o.proof === "object" ? o.proof : { version: 1, answer: "yes", answeredAt: AT, mission, kind: "attested" }
  writeFileSync(path.join(dir, BACKFILL_PROOF_REL), JSON.stringify(proof))
}
async function backfillDraft(tag: string, o: { title?: string; rows?: S[] } = {}): Promise<{ dir: string; m: string }> {
  const dir = project()
  const m = `2026-11-26_backfill-131-${tag}`
  await draft(m, dir, o)
  writeYes(dir, m)
  return { dir, m }
}
const hostEvents = (m: string): S[] =>
  M.listEvents(m, { take: 500 })
    .map((e) => e as S)
    .filter((e) => e.verb === "decision" && e.detail?.host === "backfill")

describe("row 131 MC 1-2: the yes opens Swarm's approval card and nothing else", () => {
  test("MC 1 + RC-H: one open request D-1 with the host context, approve/decline, no recommended, no rows, the host mark", async () => {
    const { m } = await backfillDraft("mc1")
    expect(await open(m)).toEqual({ outcome: "opened", request: "D-1", superseded: [] })
    const rs = requests(m)
    expect(rs.length).toBe(1)
    const r = rs[0]!
    expect(r).toMatchObject({ id: "D-1", status: "open", context: BACKFILL_APPROVAL_CONTEXT, options: OPTIONS })
    expect(r.recommended ?? null).toBeNull()
    expect(r.topic ?? null).toBeNull()
    expect(r.blockingRows ?? []).toEqual([])
    expect(r.question).toBe(`Setujui misi ${m} "Mission ${m}" (2 baris) sebagai migrasi data (backfill)?`)
    const ev = hostEvents(m)
    expect(ev.length).toBe(1)
    expect(ev[0]!.detail).toMatchObject({ request: "D-1", ...BACKFILL_HOST_MARK })
    // The approve guard recognises it as the host card (mark plus context).
    expect(store.transaction(async (t) => latestBackfillHostCard(t, m))).resolves.toMatchObject({ request: "D-1", status: "open" })
  })

  test("MC 2: the mission stays draft, no approval decision, no decision recorded, no approve event", async () => {
    const { m } = await backfillDraft("mc2")
    const before = decisions(m).length
    await open(m)
    const got = M.get(m)!.mission as S
    expect(got.status).toBe("draft")
    expect(got.approval ?? null).toBeNull()
    expect(decisions(m).length).toBe(before)
    expect(M.listEvents(m, { take: 500 }).some((e) => (e as S).verb === "approve")).toBe(false)
    const raw = await store.transaction(async (t) => t.get<{ a: string | null }>("SELECT approval_decision_id AS a FROM mission WHERE id = ?", [m]))
    expect(raw?.a ?? null).toBeNull()
  })

  test("RC-H: the title is cut to 80 characters and the row count leaves dropped rows out", async () => {
    const long = "Migrasi " + "x".repeat(120)
    const { m } = await backfillDraft("rch", { title: long, rows: [row("1"), row("2"), { ...row("3", "dropped"), note: "out of scope" }] })
    await open(m)
    expect(requests(m)[0]!.question).toBe(`Setujui misi ${m} "${[...long].slice(0, 80).join("")}" (2 baris) sebagai migrasi data (backfill)?`)
  })
})

describe("row 131 criterion 4 (C-05 rewritten): the host card supersedes the agent's approval request", () => {
  test("agent opened D-4 before the yes: the yes opens D-5 as the host card and D-4 is withdrawn superseded", async () => {
    const { m } = await backfillDraft("c4a")
    for (const id of ["D-1", "D-2", "D-3"]) {
      await agentCard(m, id)
      await tx((t) => M.withdrawDecision(t, m, id))
    }
    await agentCard(m, "D-4")
    expect(await open(m)).toEqual({ outcome: "opened", request: "D-5", superseded: ["D-4"] })
    const by = Object.fromEntries(requests(m).map((r) => [r.id, r]))
    expect(by["D-5"]).toMatchObject({ status: "open", context: BACKFILL_APPROVAL_CONTEXT })
    expect(by["D-4"]).toMatchObject({ status: "withdrawn", supersededBy: "D-5" })
    const withdraw = M.listEvents(m, { take: 500 }).map((e) => e as S).find((e) => e.detail?.action === "withdraw" && e.detail?.request === "D-4")
    expect(withdraw?.detail).toMatchObject({ reason: "superseded", by: "D-5" })
  })

  test("with D-1 to D-3 closed and no open request the card opens as D-4", async () => {
    const { m } = await backfillDraft("c4b")
    for (const id of ["D-1", "D-2", "D-3"]) {
      await agentCard(m, id)
      await tx((t) => M.withdrawDecision(t, m, id))
    }
    expect(await open(m)).toEqual({ outcome: "opened", request: "D-4", superseded: [] })
  })
})

describe("row 131 repeat yes and MC 9: never a second card", () => {
  test("repeat: open while open; answered (option) after the person declines; the request count stays 1", async () => {
    const { m } = await backfillDraft("rep")
    await open(m)
    expect(await open(m)).toEqual({ outcome: "open", request: "D-1" })
    expect(requests(m).length).toBe(1)
    await answer(m, "D-1", "decline", "U1")
    expect(await open(m)).toEqual({ outcome: "answered", request: "D-1", option: "decline" })
    expect(requests(m).length).toBe(1)
  })

  test("a withdrawn host card counts as answered (no second card this draft period)", async () => {
    const { m } = await backfillDraft("wd")
    await open(m)
    await tx((t) => M.withdrawDecision(t, m, "D-1", PERSON))
    expect(await open(m)).toEqual({ outcome: "answered", request: "D-1", option: null })
    expect(requests(m).length).toBe(1)
  })

  test("MC 9: two yes calls run together open exactly one card", async () => {
    const { m } = await backfillDraft("mc9")
    const [a, b] = await Promise.all([open(m), open(m)])
    expect([a.outcome, b.outcome].sort()).toEqual(["open", "opened"])
    expect(requests(m).length).toBe(1)
    expect(hostEvents(m).length).toBe(1)
  })
})

describe("row 131 RC-D: the caller must be proven and not a subagent", () => {
  test("a subagent call opens nothing (APPROVE_BY_SUBAGENT)", async () => {
    const { m } = await backfillDraft("rcd1")
    expect(await open(m, { callerProven: true, callerParent: "ses_parent" })).toEqual({ outcome: "not-opened", code: "APPROVE_BY_SUBAGENT" })
    expect(requests(m).length).toBe(0)
  })

  test("an unproven call on an unheld mission opens nothing (MISSION_HELD, caller-unproven)", async () => {
    const { m } = await backfillDraft("rcd2")
    expect(await open(m, { callerProven: false })).toEqual({ outcome: "not-opened", code: "MISSION_HELD", reason: "caller-unproven" })
    expect(await tx((t) => (M as S).openBackfillApproval(t, m))).toEqual({ outcome: "not-opened", code: "MISSION_HELD", reason: "caller-unproven" })
    expect(requests(m).length).toBe(0)
  })

  test("an attested call opens the card", async () => {
    const { m } = await backfillDraft("rcd3")
    expect(await open(m, PERSON)).toMatchObject({ outcome: "opened", request: "D-1" })
  })

  test("another root session holds the mission: not-opened MISSION_HELD, nothing written", async () => {
    const dir = project()
    const m = "2026-11-26_backfill-131-held"
    await draft(m, dir, { opts: { session: swarm("ses_0123456789abSYN139HOLDER01", "controller") } })
    writeYes(dir, m)
    expect(await open(m, { session: swarm("ses_0123456789abSYN139OTHER001"), callerProven: true })).toMatchObject({ outcome: "not-opened", code: "MISSION_HELD" })
    expect(requests(m).length).toBe(0)
  })
})

describe("row 131 RC-E / criterion 7 extended: only a bound person's yes opens a card", () => {
  test("a mission that no yes names opens nothing", async () => {
    const dir = project()
    const m = "2026-11-26_backfill-131-none"
    await draft(m, dir)
    expect(await open(m)).toEqual({ outcome: "not-opened", code: "DATA_BACKFILL_PERSON_ONLY" })
    expect(requests(m).length).toBe(0)
  })

  test("a record yes with no proof file opens nothing", async () => {
    const dir = project()
    const m = "2026-11-26_backfill-131-noproof"
    await draft(m, dir)
    writeYes(dir, m, { proof: false })
    expect(await open(m)).toEqual({ outcome: "not-opened", code: "DATA_BACKFILL_PERSON_ONLY" })
    expect(requests(m).length).toBe(0)
  })

  test("a proof that does not bind to the record (other answeredAt, other mission) opens nothing", async () => {
    const dir = project()
    const m = "2026-11-26_backfill-131-unbound"
    await draft(m, dir)
    writeYes(dir, m, { proof: { version: 1, answer: "yes", answeredAt: "2026-11-26T09:00:00.000Z", mission: m, kind: "attested" } })
    expect(await open(m)).toEqual({ outcome: "not-opened", code: "DATA_BACKFILL_PERSON_ONLY" })
    writeYes(dir, m, { proof: { version: 1, answer: "yes", answeredAt: AT, mission: "2026-11-26_other", kind: "attested" } })
    expect(await open(m)).toEqual({ outcome: "not-opened", code: "DATA_BACKFILL_PERSON_ONLY" })
    expect(requests(m).length).toBe(0)
  })

  test("a mission named only in history[] opens nothing", async () => {
    const dir = project()
    const m = "2026-11-26_backfill-131-hist"
    await draft(m, dir)
    writeYes(dir, m, { history: true, proof: { version: 1, answer: "yes", answeredAt: "2026-11-25T08:00:00.000Z", mission: m, kind: "attested" } })
    expect(await open(m)).toEqual({ outcome: "not-opened", code: "DATA_BACKFILL_PERSON_ONLY" })
    expect(requests(m).length).toBe(0)
  })

  test("a no record opens nothing", async () => {
    const dir = project()
    const m = "2026-11-26_backfill-131-no"
    await draft(m, dir)
    writeYes(dir, m, { answer: "no", proof: { version: 1, answer: "no", answeredAt: AT, kind: "attested" } })
    expect(await open(m)).toEqual({ outcome: "not-opened", code: "DATA_BACKFILL_PERSON_ONLY" })
  })
})

describe("row 131 not-draft and the RC-A race finding (C-08)", () => {
  test("approved by an autonomous decision before the yes: not-draft and one high finding; a repeat keeps one finding", async () => {
    const dir = project()
    const m = "2026-11-26_backfill-131-race"
    await draft(m, dir)
    await tx((t) => M.recordDecision(t, m, { id: "C1", by: "controller", date: "2026-11-26", text: "self-approved", autonomous: true } as never, ROOT))
    await tx((t) => M.approve(t, m, "C1", ROOT))
    writeYes(dir, m)
    const out = await open(m)
    expect(out).toMatchObject({ outcome: "not-draft", status: "approved" })
    expect(typeof out.finding).toBe("string")
    const fs = ((M.get(m)!.mission as S).findings ?? []) as S[]
    expect(fs.length).toBe(1)
    expect(fs[0]).toMatchObject({ id: out.finding, severity: "high", title: FINDING_TITLE, status: "open", sourceRow: "1" })
    expect(await open(m)).toMatchObject({ outcome: "not-draft", status: "approved", finding: out.finding })
    expect(((M.get(m)!.mission as S).findings ?? []).length).toBe(1)
    expect(requests(m).length).toBe(0)
  })

  test("control: approved by the person's attested answer: not-draft, no finding", async () => {
    const dir = project()
    const m = "2026-11-26_backfill-131-person"
    await draft(m, dir)
    await agentCard(m, "D-1")
    await answer(m, "D-1", "approve", "U1")
    await tx((t) => M.approve(t, m, "U1", PERSON))
    writeYes(dir, m)
    expect(await open(m)).toEqual({ outcome: "not-draft", status: "approved" })
    expect(((M.get(m)!.mission as S).findings ?? []).length).toBe(0)
    expect(requests(m).length).toBe(1)
  })
})
