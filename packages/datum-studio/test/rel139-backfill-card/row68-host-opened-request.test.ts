// Swarm 1.3.9 row 68 (spec MC B1 as rewritten; reconciliation section 1 step 7, C-01 / RC-G, C-05; 04b RC-D, RC-G):
// after an accepted backfill yes (and after row 59's register step) the studio_data_backfill handler opens the host
// approval card through MissionStore.openBackfillApproval (row 131), in its own store transaction, with the calling
// agent's write options (writeOptions(args, session)). The outcome reaches the reply as structuredContent.card (row 67
// writes the text). Covered here:
//   MC 1-2  accepted yes -> card D-1 opened; mission still draft, no decision, no approval id
//   MC 3    (rewritten, C-01) identical repeat yes reruns only the card step: open D-1, then answered decline
//   MC 6    the open step refused MISSION_HELD -> not-opened MISSION_HELD, the record still says yes, one log line with
//           the code and the mission id; RC-G: an identical yes from the holding session then opens the card
//   store error other than MISSION_HELD (thrown, transaction rolled back) -> not-opened with that code
//   missing store method -> not-opened INTERNAL_ERROR; a no opens nothing
// Driven through the REAL MissionStore of a SqliteStudioStore; OS temp folder only; no port.
import { afterAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { dataHostExtension } from "../../src/mcp-host/data/extension.ts"
import type { HostToolExtension, HostToolSession } from "../../src/mcp-host/tool-table.ts"
import { StoreError } from "../../src/store/errors.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { BACKFILL_RECORD_REL } from "../../src/store/project-file-read.ts"
import type { MissionWriteOptions, SessionLink } from "../../src/store/mission/types.ts"
import type { StoreTx } from "../../src/store/types.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel139-68-"))
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.9", log: () => {}, agentClock: () => Date.now() })
afterAll(async () => {
  await store.close()
  rmSync(RUN, { recursive: true, force: true })
})
const M = store.missions

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const HOLDER = "ses_0123456789abSYN139R68HOLD1"
const OTHER = "ses_0123456789abSYN139R68OTHR1"
const swarm = (ref: string, role?: SessionLink["role"]): SessionLink => ({ client: "swarm", ref, ...(role ? { role } : {}) })

let seq = 0
function project(): string {
  const dir = path.join(RUN, `p${++seq}`, "work", "client", "proj")
  mkdirSync(path.join(dir, "docs", "00_register"), { recursive: true })
  return dir
}
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
async function draft(tag: string, opts: MissionWriteOptions = { autonomousMode: true }): Promise<{ dir: string; m: string }> {
  const dir = project()
  const m = `2026-11-26_backfill-68-${tag}`
  await tx((t) => M.create(t, { id: m, title: `Mission ${m}`, type: "feature-release", owner: "master-controller", project: { dir }, rows: [row("1"), row("2")] } as never, opts))
  return { dir, m }
}

const sha = (s: string) => createHash("sha256").update(s.normalize("NFC").replace(/\s+/gu, " ").trim(), "utf8").digest("hex")
/** The person's attested Mission Control session (CONSENT: attested proof). */
const attested = (fileRoot: string): HostToolSession => ({ sessionId: "s-1", agentId: "swarm", fileRoot, attested: true }) as HostToolSession
/** A proven root Swarm session carrying the person's typed words (CONSENT: chat proof). */
const typed = (fileRoot: string, callerSession: string, words = "ya, silakan pindahkan datanya"): HostToolSession =>
  ({ sessionId: "s-2", agentId: "swarm", fileRoot, callerProven: true, callerSession, userQuote: { messageID: "msg_person_68", time: 1_900_000_000_000, sha256: sha(words) } }) as HostToolSession

type LogLine = { level: string; source: string; message: string; context: S }
function tool(missions: S = M, lines: LogLine[] = []): HostToolExtension {
  const s = { missions, transaction: store.transaction.bind(store) } as S
  const log = (level: string, source: string, message: string, context: S = {}) => void lines.push({ level, source, message, context })
  const exts = dataHostExtension(s as never, { host: {} as never, query: {} as never, log: log as never, release: "1.3.9-test" })
  return exts.find((e) => e.name === "studio_data_backfill") as HostToolExtension
}
const sc = (r: S): S => r.structuredContent as S
const requests = (m: string): S[] => M.listDecisionRequests(m) as S[]
const recordOf = (dir: string): S => JSON.parse(readFileSync(path.join(dir, BACKFILL_RECORD_REL), "utf8"))

describe("row 68 MC 1-2: an accepted yes opens the host card through the handler", () => {
  test("card D-1 opened; the mission stays draft with no decision and no approval id", async () => {
    const { dir, m } = await draft("opened")
    const r = await tool().call({ action: "answer", answer: "yes", mission: m }, attested(dir))
    expect(r.isError).toBeUndefined()
    expect(sc(r)).toMatchObject({ ok: true, answer: "yes", repeat: false, card: { outcome: "opened", request: "D-1", superseded: [] } })
    const reqs = requests(m)
    expect(reqs.length).toBe(1)
    expect(reqs[0]).toMatchObject({ id: "D-1", status: "open" })
    const got = M.get(m)!.mission as S
    expect(got.status).toBe("draft")
    expect(got.approvalDecisionId ?? null).toBeNull()
    expect(got.decisions ?? []).toEqual([])
  })

  test("a no opens nothing and carries no card", async () => {
    const { dir, m } = await draft("no")
    const r = await tool().call({ action: "answer", answer: "no" }, attested(dir))
    expect(sc(r)).toMatchObject({ ok: true, answer: "no" })
    expect(sc(r).card).toBeUndefined()
    expect(requests(m).length).toBe(0)
  })
})

describe("row 68 MC 3 rewritten (C-01, RC-G): an identical repeat yes reruns only the card step", () => {
  test("repeat -> open D-1 (nothing new); after the person declines, repeat -> answered decline", async () => {
    const { dir, m } = await draft("repeat")
    const t = tool()
    await t.call({ action: "answer", answer: "yes", mission: m }, attested(dir))
    const before = readFileSync(path.join(dir, BACKFILL_RECORD_REL), "utf8")
    const r2 = await t.call({ action: "answer", answer: "yes", mission: m }, attested(dir))
    expect(sc(r2)).toMatchObject({ repeat: true, card: { outcome: "open", request: "D-1" } })
    expect(requests(m).length).toBe(1)
    expect(readFileSync(path.join(dir, BACKFILL_RECORD_REL), "utf8")).toBe(before)
    await tx((x) => M.answerDecision(x, m, "D-1", { option: "decline", by: "user", decisionId: "U1", via: "swarm", attested: true }, { attested: true }))
    const r3 = await t.call({ action: "answer", answer: "yes", mission: m }, attested(dir))
    expect(sc(r3)).toMatchObject({ repeat: true, card: { outcome: "answered", request: "D-1", option: "decline" } })
    expect(requests(m).length).toBe(1)
  })
})

describe("row 68 MC 6: the open step refused keeps the yes; RC-G gives the host a retry", () => {
  test("another session holds the mission: not-opened MISSION_HELD, record yes kept, one log line with code and mission", async () => {
    const { dir, m } = await draft("held", { session: swarm(HOLDER, "controller") })
    const lines: LogLine[] = []
    const r = await tool(M, lines).call({ action: "answer", answer: "yes", mission: m, quote: "ya, silakan pindahkan datanya" }, typed(dir, OTHER))
    expect(r.isError).toBeUndefined()
    expect(sc(r)).toMatchObject({ answer: "yes", proof: "chat", card: { outcome: "not-opened", code: "MISSION_HELD" } })
    expect(recordOf(dir)).toMatchObject({ answer: "yes", mission: m })
    expect(requests(m).length).toBe(0)
    const card = lines.filter((l) => l.context?.code === "MISSION_HELD" && l.context?.mission === m)
    expect(card.length).toBe(1)
    expect(Object.keys(card[0].context).sort()).toEqual(["code", "mission"])

    // RC-G: the same yes from the holding session (identical repeat, no quote needed) reruns the card step and opens it.
    const r2 = await tool().call({ action: "answer", answer: "yes", mission: m }, typed(dir, HOLDER))
    expect(sc(r2)).toMatchObject({ repeat: true, card: { outcome: "opened", request: "D-1" } })
    expect(requests(m).length).toBe(1)
  })

  test("a store error other than MISSION_HELD is thrown by the method: not-opened with that code, the yes kept", async () => {
    const { dir, m } = await draft("store-error")
    const lines: LogLine[] = []
    const throwing = Object.assign(Object.create(M), {
      openBackfillApproval: () => {
        throw new StoreError("DECISION_REQUEST_OVERLAP", "overlap", { mission: m })
      },
    })
    const r = await tool(throwing, lines).call({ action: "answer", answer: "yes", mission: m }, attested(dir))
    expect(r.isError).toBeUndefined()
    expect(sc(r).card).toEqual({ outcome: "not-opened", code: "DECISION_REQUEST_OVERLAP" })
    expect(recordOf(dir)).toMatchObject({ answer: "yes", mission: m })
    expect(lines.filter((l) => l.context?.code === "DECISION_REQUEST_OVERLAP" && l.context?.mission === m).length).toBe(1)
  })

  test("an unexpected error and a store without the method give not-opened INTERNAL_ERROR; the yes kept", async () => {
    const a = await draft("unexpected")
    const lines: LogLine[] = []
    const boom = Object.assign(Object.create(M), {
      openBackfillApproval: () => {
        throw new TypeError("boom")
      },
    })
    const r = await tool(boom, lines).call({ action: "answer", answer: "yes", mission: a.m }, attested(a.dir))
    expect(sc(r).card).toEqual({ outcome: "not-opened", code: "INTERNAL_ERROR" })
    const logged = lines.filter((l) => l.context?.code === "INTERNAL_ERROR" && l.context?.mission === a.m)
    expect(logged.length).toBe(1)
    expect(typeof logged[0].context.stack_trace).toBe("string")

    const b = await draft("missing")
    const bare = { get: M.get.bind(M), recordFinding: M.recordFinding.bind(M) }
    const r2 = await tool(bare).call({ action: "answer", answer: "yes", mission: b.m }, attested(b.dir))
    expect(sc(r2).card).toEqual({ outcome: "not-opened", code: "INTERNAL_ERROR" })
    expect(recordOf(b.dir)).toMatchObject({ answer: "yes", mission: b.m })
    expect(requests(b.m).length).toBe(0)
  })
})
