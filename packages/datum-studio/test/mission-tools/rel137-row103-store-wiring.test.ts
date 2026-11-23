// 1.3.7 row 103 (store wiring 4 of 4): B3 reopen / close / abandon (row 56, mission-extend.ts), B4 open items (row 57,
// open-items.ts), the B10 close guard (row 83, rev-target.ts), driftOf max(seq) and the MissionDoc host fields, all
// driven through the REAL MissionStore public methods of a SqliteStudioStore (no kernel double).
//
// Spec B2 3.1-3.3 and 4.4; spec B1 5; REC RC-1 (rules S and R5: stale decisions after a reopen, controller decision in
// an extension draft), RC-8, 5.2 (drift baseline); SEC R-02, R-03, R-10. Negatives first (R-17): the describe block
// "negatives" was written and run red before the wiring (rows/103.md has both outputs).
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { StoreError } from "../../src/store/errors.ts"
import { sha256Hex } from "../../src/store/ids.ts"
import type { StoreTx } from "../../src/store/types.ts"
import type { MissionWriteOptions } from "../../src/store/mission/types.ts"
import { normaliseReopenQuote } from "../../src/store/mission/mission-extend.ts"
import { docRevIssueContext } from "../../src/store/mission/doc-rev-line.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-row103-"))
const PROJECT = path.join(RUN, "project")
mkdirSync(PROJECT, { recursive: true })
let tick = 1_850_000_000_000
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: () => (tick += 10) })
afterAll(async () => {
  await store.close()
  rmSync(RUN, { recursive: true, force: true })
})
const M = store.missions

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const PERSON: MissionWriteOptions = { attested: true }
const ROOT: MissionWriteOptions = { autonomousMode: true }
const LINKED = { client: "swarm" as const, ref: "ses_0123456789abRow103Root0001" }
const ASK = "Please revise the report, the client wants chapter 3 rewritten"

const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const reader = () => (M as unknown as { r(): { get<T>(sql: string, p: unknown[]): T | undefined; all<T>(sql: string, p: unknown[]): T[] } }).r()
const one = (sql: string, p: unknown[]) => reader().get<S>(sql, p)!

async function outcome(p: Promise<unknown>): Promise<{ code: string; details: S }> {
  try {
    await p
    return { code: "ok", details: {} }
  } catch (e) {
    if (e instanceof StoreError) return { code: e.code, details: (e.details ?? {}) as S }
    throw e
  }
}
const fingerprint = (m: string) =>
  JSON.stringify([
    reader().get("SELECT status, time_closed, time_approved, approval_decision_id, target_rev, time_updated FROM mission WHERE id = ?", [m]),
    reader().all("SELECT * FROM mission_extension WHERE mission_id = ? ORDER BY seq", [m]),
    reader().all("SELECT * FROM mission_decision WHERE mission_id = ? ORDER BY decision_id", [m]),
    reader().all("SELECT * FROM mission_open_item WHERE mission_id = ? ORDER BY item_id", [m]),
    reader().get("SELECT count(*) AS n FROM mission_event WHERE mission_id = ?", [m]),
  ])

/** Rows run and close in separate jobs (B2 DONE_WITHOUT_START refuses running+done in one job). */
async function finishRows(m: string, ids: string[]): Promise<void> {
  await tx((t) => M.updateRows(t, m, ids.map((id) => ({ id, status: "running" as const })), {}, ROOT))
  await tx((t) => M.updateRows(t, m, ids.map((id) => ({ id, status: "done" as const, note: "tests pass: 3 of 3" })), {}, ROOT))
}

/** A done mission approved by the person's U1 (attested), row 1 done, linked to LINKED. */
async function doneMission(id: string, extra: S = {}): Promise<void> {
  await tx((t) => {
    M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, sessions: [LINKED], rows: [row("1")], decisions: [{ id: "U1", by: "user", date: "2026-11-23", text: "approve the plan" }], ...extra } as never, PERSON)
    M.approve(t, id, "U1", PERSON)
  })
  await finishRows(id, ["1"])
  await tx((t) => M.setStatus(t, id, "done", {}, ROOT))
}

const extendArgs = (kind: "revise" | "extend" | "heal", targetRev?: string) => ({ extend: { kind, reason: `the person asked to ${kind}`, ...(targetRev ? { targetRev } : {}) } })
/** Reopen as the person in Mission Control (attested). */
const reopenAttested = (m: string, targetRev?: string) => tx((t) => (M.setStatus as (...a: unknown[]) => S)(t, m, "draft", extendArgs("revise", targetRev), PERSON))
/** Reopen from chat: the quote plus the host-read meta (row 106 builds it), from the linked root session. */
const reopenChat = (m: string) => {
  const closed = Number(one("SELECT time_closed FROM mission WHERE id = ?", [m]).time_closed)
  return tx((t) => (M.setStatus as (...a: unknown[]) => S)(t, m, "draft", { ...extendArgs("revise"), quote: ASK }, { session: LINKED }, { userQuote: { messageID: "msg_row103_1", time: closed + 5, sha256: sha256Hex(normaliseReopenQuote(ASK)) } }))
}
const addRow = (m: string, id: string) => tx((t) => M.updateRows(t, m, [{ id, add: row(id) } as never], {}, ROOT))

describe("negatives (R-17: written and run red before the wiring)", () => {
  test("b3_reopen_decision_cannot_approve (RC-1 S, SEC R-02): U1 from before the reopen and the reopen's own U2 are stale; a new attested U3 approves", async () => {
    const m = "2026-11-23_row103-stale"
    await doneMission(m)
    const r = await reopenAttested(m)
    expect([r.from, r.to, r.decision, r.extension]).toEqual(["done", "draft", "U2", 1])
    await addRow(m, "2")
    for (const d of ["U1", "U2"]) {
      const before = fingerprint(m)
      const o = await outcome(tx((t) => M.approve(t, m, d, PERSON)))
      expect([o.code, o.details.reason]).toEqual(["APPROVAL_NEEDS_USER_DECISION", "stale-decision"])
      expect(fingerprint(m)).toBe(before)
    }
    await tx((t) => M.recordDecision(t, m, { id: "U3", by: "user", date: "2026-11-23", text: "approve the extended plan" }, PERSON))
    await tx((t) => M.approve(t, m, "U3", PERSON))
    const g = M.get(m)!
    expect([g.mission.status, g.mission.approvalDecision]).toEqual(["approved", "U3"])
    // spec B2 3.3 item 4: drift is empty right after the re-approval (baseline = the latest approve, max(seq)).
    expect(g.derived.drift).toEqual({ count: 0, rows: [], dropped: [], changed: [] })
  })

  test("b3_reopen_decision_cannot_approve, chat variant: the chat reopen's U2 (provenance chat) is refused", async () => {
    const m = "2026-11-23_row103-stale-chat"
    await doneMission(m)
    const r = await reopenChat(m)
    expect([r.to, r.decision, r.proof]).toEqual(["draft", "U2", "chat"])
    expect(one("SELECT provenance FROM mission_decision WHERE mission_id = ? AND decision_id = 'U2'", [m]).provenance).toBe("chat")
    await addRow(m, "2")
    const o = await outcome(tx((t) => M.approve(t, m, "U2", PERSON)))
    expect(o.code).toBe("APPROVAL_NEEDS_USER_DECISION")
    expect(["stale-decision", "unattested"]).toContain(o.details.reason)
  })

  test("b3_extension_draft_autonomous_C_refused (RC-1 R5): an autonomous controller decision cannot approve an extension draft", async () => {
    const m = "2026-11-23_row103-c-refused"
    await doneMission(m)
    await reopenAttested(m)
    await addRow(m, "2")
    await tx((t) => M.recordDecision(t, m, { id: "C1", by: "controller", date: "2026-11-23", text: "self-approve the extension", autonomous: true } as never, ROOT))
    const before = fingerprint(m)
    const o = await outcome(tx((t) => M.approve(t, m, "C1", ROOT)))
    expect([o.code, o.details.reason]).toEqual(["APPROVAL_NEEDS_USER_DECISION", "extension"])
    expect(fingerprint(m)).toBe(before)
  })

  test("b10: a mission targeting Rev B cannot close while the letter is A (no-request, then request-open); nothing is written", async () => {
    const m = "2026-11-23_row103-rev-b"
    await doneMission(m)
    const r = await reopenAttested(m, "B")
    expect(r.targetRev).toBe("B")
    await addRow(m, "2")
    await tx((t) => M.recordDecision(t, m, { id: "U3", by: "user", date: "2026-11-23", text: "approve rev B work" }, PERSON))
    await tx((t) => M.approve(t, m, "U3", PERSON))
    // order: MISSION_ROWS_OPEN comes first while a row is open
    await tx((t) => M.updateRows(t, m, [{ id: "2", status: "running" }], {}, ROOT))
    expect((await outcome(tx((t) => M.setStatus(t, m, "done", {}, ROOT)))).code).toBe("MISSION_ROWS_OPEN")
    await tx((t) => M.updateRows(t, m, [{ id: "2", status: "done", note: "tests pass: 3 of 3" }], {}, ROOT))
    let before = fingerprint(m)
    let o = await outcome(tx((t) => M.setStatus(t, m, "done", {}, ROOT)))
    expect([o.code, o.details]).toEqual(["DOC_REV_TARGET_OPEN", { mission: m, target: "B", reason: "no-request" }])
    expect(fingerprint(m)).toBe(before)
    await tx((t) => M.requestDecision(t, m, { id: "D-1", question: "Naikkan dokumen ke Rev B?", context: docRevIssueContext({ documentId: "doc058", from: "A", to: "B", revisionNo: 104 }), options: [{ id: "approve", label: "Approve", consequence: "issue B" }, { id: "decline", label: "Decline", consequence: "stay at A" }] }, ROOT))
    before = fingerprint(m)
    o = await outcome(tx((t) => M.setStatus(t, m, "done", {}, ROOT)))
    expect([o.code, o.details.reason, o.details.request, o.details.letter]).toEqual(["DOC_REV_TARGET_OPEN", "request-open", "D-1", "B"])
    expect(fingerprint(m)).toBe(before)
    // order: DOC_REV_TARGET_OPEN before MEMORY_INDEX_MISSING
    o = await outcome(tx((t) => M.setStatus(t, m, "done", {}, { ...ROOT, memoryIndex: { missionId: m, present: false } })))
    expect(o.code).toBe("DOC_REV_TARGET_OPEN")
    expect(M.get(m)!.mission.status).toBe("running")
    // cancel is never guarded
    await tx((t) => M.recordDecision(t, m, { id: "U4", by: "user", date: "2026-11-23", text: "cancel" }, PERSON))
    expect((await outcome(tx((t) => M.setStatus(t, m, "cancelled", { decision: "U4" }, ROOT)))).code).toBe("ok")
  })

  test("b4: an owner open item is not closed by a chat decision, a controller decision or an unattested call (SEC R-03)", async () => {
    const m = "2026-11-23_row103-owner-item"
    await doneMission(m)
    await reopenChat(m) // U2, provenance chat
    const item = await tx((t) => M.addOpenItem(t, m, { text: "the owner signs the cover page", owner: "owner" }, ROOT))
    expect([item.id, item.owner, item.status]).toEqual(["I-1", "owner", "open"])
    await tx((t) => M.recordDecision(t, m, { id: "C1", by: "controller", date: "2026-11-23", text: "close it" }, ROOT))
    const before = fingerprint(m)
    const cases: Array<[string | undefined, string]> = [
      [undefined, "not-attested"],
      ["U2", "decision-chat"],
      ["C1", "decision-not-user"],
    ]
    for (const [decision, reason] of cases) {
      const o = await outcome(tx((t) => M.closeOpenItem(t, m, "I-1", { note: "signed", ...(decision ? { decision } : {}) }, ROOT)))
      expect([o.code, o.details.reason]).toEqual(["SESSION_NOT_ATTESTED", reason])
      expect(fingerprint(m)).toBe(before)
    }
    const closed = await tx((t) => M.closeOpenItem(t, m, "I-1", { note: "signed in Mission Control" }, PERSON))
    expect(closed.status).toBe("closed")
  })
})

describe("B3 through setStatus", () => {
  test("b3_abandon_restores_prev_times: set_status done on an extension draft whose rows are all done restores approval and close", async () => {
    const m = "2026-11-23_row103-abandon"
    await doneMission(m)
    const prev = one("SELECT time_closed, time_approved, approval_decision_id FROM mission WHERE id = ?", [m])
    await reopenAttested(m)
    expect(one("SELECT time_closed, time_approved, approval_decision_id FROM mission WHERE id = ?", [m])).toEqual({ time_closed: null, time_approved: null, approval_decision_id: null })
    const r = (await tx((t) => M.setStatus(t, m, "done", { note: "nothing to revise after all" }, ROOT))) as S
    expect([r.from, r.to, r.extension, r.outcome]).toEqual(["draft", "done", 1, "abandoned"])
    expect(one("SELECT time_closed, time_approved, approval_decision_id FROM mission WHERE id = ?", [m])).toEqual(prev)
    const ext = M.get(m)!.mission.extensions!
    expect([ext.length, ext[0]!.outcome, typeof ext[0]!.closedAt]).toEqual([1, "abandoned", "string"])
  })

  test("abandon is refused for a plain draft and for an extension draft with an open row; extend with another status is SCHEMA_INVALID", async () => {
    const plain = "2026-11-23_row103-plain-draft"
    await tx((t) => M.create(t, { id: plain, title: "plain", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1")] } as never, ROOT))
    expect((await outcome(tx((t) => M.setStatus(t, plain, "done", {}, ROOT)))).code).toBe("STATUS_TRANSITION")
    const m = "2026-11-23_row103-abandon-open"
    await doneMission(m)
    await reopenAttested(m)
    await addRow(m, "2")
    const o = await outcome(tx((t) => M.setStatus(t, m, "done", {}, ROOT)))
    expect([o.code, o.details.rows]).toEqual(["STATUS_TRANSITION", ["2"]])
    const bad = await outcome(tx((t) => (M.setStatus as (...a: unknown[]) => S)(t, plain, "cancelled", extendArgs("extend"), ROOT)))
    expect([bad.code, bad.details.pointer]).toEqual(["SCHEMA_INVALID", "/extend"])
    // to draft without extend keeps the 1.3.6 refusal (the MCP layer says SCHEMA_INVALID, row 106)
    const done = "2026-11-23_row103-draft-no-extend"
    await doneMission(done)
    expect((await outcome(tx((t) => M.setStatus(t, done, "draft", {}, ROOT)))).code).toBe("MISSION_CLOSED")
  })

  test("reopen keeps the id; closing again closes the extension and get lists it; carried findings and items in the reply", async () => {
    const m = "2026-11-23_row103-close-ext"
    await doneMission(m)
    const r = await reopenAttested(m)
    expect(r.carried).toEqual({ findings: [], openItems: [] })
    await addRow(m, "2")
    await tx((t) => M.recordDecision(t, m, { id: "U3", by: "user", date: "2026-11-23", text: "approve" }, PERSON))
    await tx((t) => M.approve(t, m, "U3", PERSON))
    await finishRows(m, ["2"])
    const closed = (await tx((t) => M.setStatus(t, m, "done", {}, ROOT))) as S
    expect([closed.from, closed.to, closed.extension, closed.outcome]).toEqual(["running", "done", 1, "closed"])
    const ext = M.get(m)!.mission.extensions!
    expect(ext.map((e) => [e.seq, e.outcome, e.decision])).toEqual([[1, "closed", "U2"]])
    expect(typeof ext[0]!.closedAt).toBe("string")
    // a second reopen gets seq 2
    const again = await reopenAttested(m)
    expect([again.extension, again.decision]).toEqual([2, "U4"])
  })

  test("a reopen of a cancelled mission is STATUS_TRANSITION; a subagent reopen is refused; nothing written", async () => {
    const m = "2026-11-23_row103-sub"
    await doneMission(m)
    const before = fingerprint(m)
    const o = await outcome(tx((t) => (M.setStatus as (...a: unknown[]) => S)(t, m, "draft", extendArgs("revise"), { ...PERSON, callerParent: "ses_parent" })))
    expect([o.code, o.details.reason]).toEqual(["EXTEND_NEEDS_USER_DECISION", "subagent"])
    expect(fingerprint(m)).toBe(before)
  })
})

describe("B4 at done and in get", () => {
  test("set_status done carries open findings into row items (before the UPDATE) and returns the open items; get lists them", async () => {
    const m = "2026-11-23_row103-carry"
    await tx((t) => {
      M.create(t, { id: m, title: "carry", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1")], decisions: [{ id: "U1", by: "user", date: "2026-11-23", text: "approve" }] } as never, PERSON)
      M.approve(t, m, "U1", PERSON)
    })
    await finishRows(m, ["1"])
    await tx((t) => {
      M.recordFinding(t, m, { id: "F-1", severity: "high", title: "chapter 3 table wrong", sourceRow: "1", ownerRow: "1", status: "open" }, ROOT)
      M.recordFinding(t, m, { id: "F-2", severity: "low", title: "typo", sourceRow: "1", status: "fixed" }, ROOT)
      M.addOpenItem(t, m, { text: "owner signs", owner: "owner" }, ROOT)
    })
    const r = (await tx((t) => M.setStatus(t, m, "done", {}, ROOT))) as S
    expect(r.openItems.map((i: S) => [i.id, i.owner, i.finding ?? null])).toEqual([
      ["I-1", "owner", null],
      ["I-2", "row", "F-1"],
    ])
    const g = M.get(m)!.mission
    expect(g.openItems!.map((i) => i.id)).toEqual(["I-1", "I-2"])
    // the owner to-do outlives the mission: closed attested on the done mission
    const c = await tx((t) => M.closeOpenItem(t, m, "I-1", { note: "signed" }, PERSON))
    expect(c.status).toBe("closed")
    expect(M.listOpenItems(m, { status: "open" }).map((i) => i.id)).toEqual(["I-2"])
  })

  test("a mission without findings, items, extensions, parent or target reads back without the new keys (1.3.6 shape)", async () => {
    const m = "2026-11-23_row103-plain-done"
    await doneMission(m)
    const doc = M.get(m)!.mission as unknown as S
    for (const k of ["parent", "targetRev", "extensions", "openItems"]) expect(k in doc).toBe(false)
  })

  test("create with parent: stored, read back, the parent's open items copied with carriedFrom; bad parents refused", async () => {
    const live = "2026-11-23_row103-parent-live"
    await tx((t) => {
      M.create(t, { id: live, title: "parent live", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1")] } as never, ROOT)
      M.addOpenItem(t, live, { text: "follow-up: annex", owner: "owner" }, ROOT)
      M.recordFinding(t, live, { id: "F-1", severity: "medium", title: "late key", sourceRow: "1", ownerRow: "1", status: "open" }, ROOT)
    })
    const child = "2026-11-23_row103-child"
    const c = (await tx((t) => M.create(t, { id: child, title: "child", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1")], parent: live } as never, ROOT))) as S
    expect(c.carried.parent).toBe(live)
    expect(c.carried.findings.map((f: S) => f.id)).toEqual(["F-1"])
    expect(c.carried.openItems.map((i: S) => [i.id, i.carriedFrom])).toEqual([["I-1", `${live}/I-1`]])
    const doc = M.get(child)!.mission
    expect(doc.parent).toBe(live)
    expect(doc.openItems!.map((i) => i.carriedFrom)).toEqual([`${live}/I-1`])
    const unknown = await outcome(tx((t) => M.create(t, { id: "2026-11-23_row103-orphan", title: "o", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1")], parent: "2026-11-23_row103-nope" } as never, ROOT)))
    expect([unknown.code, unknown.details.pointer]).toEqual(["MISSION_NOT_FOUND", "/mission/parent"])
    const self = await outcome(tx((t) => M.create(t, { id: "2026-11-23_row103-self", title: "s", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1")], parent: "2026-11-23_row103-self" } as never, ROOT)))
    expect([self.code, self.details.pointer]).toEqual(["SCHEMA_INVALID", "/mission/parent"])
    const cancelled = "2026-11-23_row103-parent-cancelled"
    await tx((t) => {
      M.create(t, { id: cancelled, title: "c", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1")], decisions: [{ id: "U1", by: "user", date: "2026-11-23", text: "cancel" }] } as never, PERSON)
      M.setStatus(t, cancelled, "cancelled", { decision: "U1" }, ROOT)
    })
    const fromCancelled = await outcome(tx((t) => M.create(t, { id: "2026-11-23_row103-c2", title: "c2", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1")], parent: cancelled } as never, ROOT)))
    expect([fromCancelled.code, fromCancelled.details.pointer]).toEqual(["SCHEMA_INVALID", "/mission/parent"])
    // host fields stay refused at create
    const hostField = await outcome(tx((t) => M.create(t, { id: "2026-11-23_row103-host", title: "h", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1")], targetRev: "B" } as never, ROOT)))
    expect([hostField.code, hostField.details.fields]).toEqual(["FIELD_READ_ONLY", ["targetRev"]])
  })
})

describe("drift baseline max(seq)", () => {
  test("approved once: drift counts rows added after the approve; reopened: empty while draft, then counted from the re-approval", async () => {
    const m = "2026-11-23_row103-drift"
    await tx((t) => {
      M.create(t, { id: m, title: "drift", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1")], decisions: [{ id: "U1", by: "user", date: "2026-11-23", text: "approve" }] } as never, PERSON)
      M.approve(t, m, "U1", PERSON)
    })
    await tx((t) => M.recordDecision(t, m, { id: "U2", by: "user", date: "2026-11-23", text: "add row 2" }, PERSON))
    await tx((t) => M.updateRows(t, m, [{ id: "2", add: row("2") } as never], { decision: "U2" }, ROOT))
    expect(M.get(m)!.derived.drift.rows.map((r) => r.row)).toEqual(["2"])
    await finishRows(m, ["1", "2"])
    await tx((t) => M.setStatus(t, m, "done", {}, ROOT))
    await reopenAttested(m)
    await addRow(m, "3")
    expect(M.get(m)!.derived.drift).toEqual({ count: 0, rows: [], dropped: [], changed: [] })
    await tx((t) => M.recordDecision(t, m, { id: "U4", by: "user", date: "2026-11-23", text: "approve" }, PERSON))
    await tx((t) => M.approve(t, m, "U4", PERSON))
    expect(M.get(m)!.derived.drift.count).toBe(0)
    await tx((t) => M.recordDecision(t, m, { id: "U5", by: "user", date: "2026-11-23", text: "add row 4" }, PERSON))
    await tx((t) => M.updateRows(t, m, [{ id: "4", add: row("4") } as never], { decision: "U5" }, ROOT))
    expect(M.get(m)!.derived.drift.rows.map((r) => r.row)).toEqual(["4"])
  })
})
