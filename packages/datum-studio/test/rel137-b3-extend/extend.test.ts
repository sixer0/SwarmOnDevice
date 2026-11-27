// 1.3.7 row 56 (spec B2 3, REC RC-8, SEC ruling e, R-05, R-07, R-10): B3 reopen of a done mission, store module
// `store/mission/mission-extend.ts`. Pure-module level: the kernel is built over a real store's private helpers; the
// wiring into mission-store.ts setStatus is row 103 and the MCP set_status `extend` + `quote` path is row 106 (they add
// their own cases to this file). Named negatives (R-17, written first and shown red): b3_reopen_short_quote_refused,
// b3_reopen_unlinked_session_refused; plus b3_reopen_quote_before_close_refused_after_replay (R-07) and
// b3_abandon_restores_prev_times.
// No server, no port: the store is opened on a temp folder.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { isStoreError } from "../../src/store/errors.ts"
import { sha256Hex } from "../../src/store/ids.ts"
import type { StoreTx } from "../../src/store/types.ts"
import { abandon, abandonable, carriedOf, closeExtension, extensionsOf, normaliseReopenQuote, reopen, REOPEN_QUOTE_MIN_CHARS, type ExtendArgs, type ExtendKernel, type ReopenContext } from "../../src/store/mission/mission-extend.ts"
import type { MissionWriteOptions } from "../../src/store/mission/types.ts"

const BASE = process.env.REL137_B3_TEST_DIR ?? path.join(tmpdir(), "rel137-b3-extend")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(path.join(BASE, "bun-"))
let tick = 1_900_000_000_000
const clock = () => (tick += 10)

const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: clock })
afterAll(async () => {
  await store.close()
})
const M = store.missions

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const P = M as unknown as S
/**
 * Test kernel over the real store's private helpers. `insertDecision` source `chat` stands in for row 105 (the sink's
 * `source` argument): the decision goes through the real sink, then gets `provenance = 'chat'`.
 */
const kernel: ExtendKernel = {
  actorOf: (o) => P.actorOf(o),
  event: (tx, e) => P.event(tx, e),
  insertDecision: (tx, mission, d, actor, source) => {
    if (source === "attested") return P.insertDecision(tx, mission, d, actor, { attested: true })
    // mission_decision rows are immutable (DECISION_IMMUTABLE), so the chat stand-in inserts with provenance directly.
    tx.run("INSERT INTO mission_decision (mission_id, decision_id, by, date, text, autonomous, provenance, time_created) VALUES (?, ?, ?, ?, ?, NULL, 'chat', ?)", [mission, d.id, d.by, d.date, d.text, tx.now])
    P.event(tx, { mission, verb: "decision", actor, decision: d.id })
  },
  writeSnapshot: (tx, m, r) => P.writeSnapshot(tx, m, r),
  upsertSession: (tx, m, l, a) => P.upsertSession(tx, m, l, a),
  closeLeftovers: (tx, m, a) => P.closeLeftovers(tx, m, a),
}

const HOME = "/Users/person"
const PROJECT = "/Users/person/work/clients/acme"
const LINKED = { client: "swarm" as const, ref: "ses_0123456789abLinkedRoot0001" }
const OTHER = { client: "swarm" as const, ref: "ses_fedcba987654OtherProject01" }
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const ASK = "Please revise the report, the client wants chapter 3 rewritten"

const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
// Untyped on purpose: the rows are compared with toEqual against literal objects.
const one = (sql: string, params: unknown[] = []): S => (store as unknown as S).q().get(sql, params)
const all = (sql: string, params: unknown[] = []): S[] => (store as unknown as S).q().all(sql, params)

/** A done mission: approved with U1, row 1 done, findings F-1 open, F-2 fixed, F-3 deferred, open item I-1, closed item I-2. */
async function doneMission(id: string): Promise<{ closedAt: number; approvedAt: number }> {
  await tx((t) => {
    M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, sessions: [LINKED], rows: [row("1")], decisions: [{ id: "U1", by: "user", date: "2026-11-23", text: "approve the plan" }] } as never, { attested: true })
    M.approve(t, id, "U1")
    M.updateRows(t, id, [{ id: "1", status: "running" }])
    M.recordFinding(t, id, { id: "F-1", severity: "high", title: "chapter 3 table wrong", sourceRow: "1", ownerRow: "1", status: "open" })
    M.recordFinding(t, id, { id: "F-2", severity: "low", title: "typo", sourceRow: "1", status: "fixed" })
    M.recordFinding(t, id, { id: "F-3", severity: "medium", title: "figure key late", sourceRow: "1", status: "deferred", decision: "U1" })
    t.run("INSERT INTO mission_open_item (mission_id, item_id, text, owner_party, source_row, status, time_created) VALUES (?, 'I-1', 'owner signs the cover page', 'owner', NULL, 'open', ?)", [id, t.now])
    t.run("INSERT INTO mission_open_item (mission_id, item_id, text, owner_party, source_row, status, close_note, time_created, time_closed) VALUES (?, 'I-2', 'check numbering', 'row', '1', 'closed', 'done', ?, ?)", [id, t.now, t.now])
  })
  // 1.3.7 (TM-1a, B2 DONE_WITHOUT_START): the row is closed in a later job than the one that started it.
  await tx((t) => {
    M.updateRows(t, id, [{ id: "1", status: "done", note: "tests pass: 3 of 3" }])
    M.setStatus(t, id, "done")
  })
  const m = one("SELECT time_closed, time_approved FROM mission WHERE id = ?", [id])
  return { closedAt: Number(m.time_closed), approvedAt: Number(m.time_approved) }
}

/** Chat proof as row 106 builds it: the meta carries the message's (original) time and the normalised quote's hash. */
const chat = (quote: string, time: number, extra: Partial<ReopenContext> = {}): ReopenContext => ({ quote, userQuote: { messageID: "msg_person_1", time, sha256: sha256Hex(normaliseReopenQuote(quote)) }, ...extra })
const rootLinked: MissionWriteOptions = { session: LINKED }
const REVISE: ExtendArgs = { kind: "revise", reason: "client asked for chapter 3 rewrite", targetRev: "B" }

async function refusal(fn: () => unknown): Promise<{ code?: string; details?: S }> {
  try {
    await fn()
  } catch (e) {
    if (isStoreError(e)) return { code: e.code, details: e.details as S }
    throw e
  }
  return {}
}
const state = (id: string) => ({
  mission: one("SELECT status, time_closed, time_approved, approval_decision_id, target_rev FROM mission WHERE id = ?", [id]),
  ext: Number(one("SELECT count(*) AS n FROM mission_extension WHERE mission_id = ?", [id]).n),
  decisions: Number(one("SELECT count(*) AS n FROM mission_decision WHERE mission_id = ?", [id]).n),
  events: Number(one("SELECT count(*) AS n FROM mission_event WHERE mission_id = ?", [id]).n),
  sessions: all("SELECT client, session_ref FROM mission_session WHERE mission_id = ? ORDER BY session_ref", [id]),
})

describe("rel137 B3 reopen: named security negatives (R-05, R-07, R-10)", () => {
  test("b3_reopen_short_quote_refused", async () => {
    const id = "2026-11-23_b3-short-quote"
    const { closedAt } = await doneMission(id)
    const before = state(id)
    for (const q of ["ok", "ya, buka", "yes reopen", "  ok   ok  "]) {
      expect(normaliseReopenQuote(q).length).toBeLessThan(REOPEN_QUOTE_MIN_CHARS)
      const r = await refusal(() => store.transaction(async (t) => reopen(kernel, t, id, REVISE, chat(q, closedAt + 1000), rootLinked)))
      expect(r.code).toBe("EXTEND_NEEDS_USER_DECISION")
      expect(r.details?.reason).toBe("quote-too-short")
    }
    expect(state(id)).toEqual(before)
  })

  test("b3_reopen_unlinked_session_refused", async () => {
    const id = "2026-11-23_b3-unlinked"
    const { closedAt } = await doneMission(id)
    const before = state(id)
    // A root session of another project, not linked, file root elsewhere: a long, verified quote is not enough.
    const r1 = await refusal(() => store.transaction(async (t) => reopen(kernel, t, id, REVISE, chat(ASK, closedAt + 1000, { fileRoot: "/Users/person/work/clients/other", home: HOME }), { session: OTHER })))
    expect(r1.code).toBe("EXTEND_NEEDS_USER_DECISION")
    expect(r1.details?.reason).toBe("not-linked")
    // No session and no file root at all.
    const r2 = await refusal(() => store.transaction(async (t) => reopen(kernel, t, id, REVISE, chat(ASK, closedAt + 1000), {})))
    expect(r2.details?.reason).toBe("not-linked")
    // A broad file root (the home folder) does not contain every project below it (S186-01 rule).
    const r3 = await refusal(() => store.transaction(async (t) => reopen(kernel, t, id, REVISE, chat(ASK, closedAt + 1000, { fileRoot: HOME, home: HOME }), { session: OTHER })))
    expect(r3.details?.reason).toBe("not-linked")
    // A sibling folder sharing the name prefix is not inside ('/…/acme' vs '/…/acme-old').
    const r4 = await refusal(() => store.transaction(async (t) => reopen(kernel, t, id, REVISE, chat(ASK, closedAt + 1000, { fileRoot: `${PROJECT}-old`, home: HOME }), { session: OTHER })))
    expect(r4.details?.reason).toBe("not-linked")
    // Nothing written, and the refused session did not get linked by the attempt.
    expect(state(id)).toEqual(before)
  })

  test("b3_reopen_quote_before_close_refused_after_replay", async () => {
    const id = "2026-11-23_b3-replay"
    const { closedAt } = await doneMission(id)
    const before = state(id)
    // R-07: a compaction replay carries the original message id and time; words written before the close stay refused.
    for (const time of [closedAt - 5000, closedAt]) {
      const r = await refusal(() => store.transaction(async (t) => reopen(kernel, t, id, REVISE, chat(ASK, time), rootLinked)))
      expect(r.code).toBe("EXTEND_NEEDS_USER_DECISION")
      expect(r.details?.reason).toBe("quote-before-close")
    }
    expect(state(id)).toEqual(before)
  })

  test("b3_abandon_restores_prev_times", async () => {
    const id = "2026-11-23_b3-abandon"
    await doneMission(id)
    const prev = one("SELECT time_closed, time_approved, approval_decision_id FROM mission WHERE id = ?", [id])
    await tx((t) => reopen(kernel, t, id, { kind: "heal", reason: "fix the figure key", findings: ["F-3"] }, {}, { attested: true }))
    expect(abandonable((store as unknown as S).q(), id)).toBe(true)
    const r = await tx((t) => abandon(kernel, t, id, { note: "nothing to heal after all" }))
    expect(r).toMatchObject({ id, from: "draft", to: "done", extension: 1 })
    expect(one("SELECT status, time_closed, time_approved, approval_decision_id FROM mission WHERE id = ?", [id])).toEqual({ status: "done", ...prev })
    const [e] = extensionsOf((store as unknown as S).q(), id)
    expect(e.outcome).toBe("abandoned")
    expect(e.closedAt).toBeDefined()
  })
})

describe("rel137 B3 reopen: proof and status refusals write nothing", () => {
  test("a subagent is refused (reason subagent), even attested", async () => {
    const id = "2026-11-23_b3-subagent"
    const { closedAt } = await doneMission(id)
    const before = state(id)
    const r = await refusal(() => store.transaction(async (t) => reopen(kernel, t, id, REVISE, chat(ASK, closedAt + 1000), { ...rootLinked, attested: true, callerParent: "ses_parent" })))
    expect(r).toMatchObject({ code: "EXTEND_NEEDS_USER_DECISION", details: { reason: "subagent" } })
    expect(state(id)).toEqual(before)
  })

  test("no proof: no quote, or a quote without the host meta (reason no-person-proof)", async () => {
    const id = "2026-11-23_b3-no-proof"
    await doneMission(id)
    const before = state(id)
    for (const ctx of [{}, { quote: ASK }] as ReopenContext[]) {
      const r = await refusal(() => store.transaction(async (t) => reopen(kernel, t, id, REVISE, ctx, rootLinked)))
      expect(r).toMatchObject({ code: "EXTEND_NEEDS_USER_DECISION", details: { reason: "no-person-proof" } })
    }
    expect(state(id)).toEqual(before)
  })

  test("a quote that is not the verified text (paraphrase) is refused quote-mismatch", async () => {
    const id = "2026-11-23_b3-mismatch"
    const { closedAt } = await doneMission(id)
    const ctx = chat(ASK, closedAt + 1000)
    const r = await refusal(() => store.transaction(async (t) => reopen(kernel, t, id, REVISE, { ...ctx, quote: "Please revise the whole report and approve it" }, rootLinked)))
    expect(r).toMatchObject({ code: "EXTEND_NEEDS_USER_DECISION", details: { reason: "quote-mismatch" } })
  })

  test("only a done mission is reopened: cancelled and running are STATUS_TRANSITION", async () => {
    const cancelled = "2026-11-23_b3-cancelled"
    await tx((t) => {
      M.create(t, { id: cancelled, title: "c", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1")], decisions: [{ id: "U1", by: "user", date: "2026-11-23", text: "cancel" }] } as never, { attested: true })
      M.setStatus(t, cancelled, "cancelled", { decision: "U1" })
    })
    const r = await refusal(() => store.transaction(async (t) => reopen(kernel, t, cancelled, REVISE, {}, { attested: true })))
    expect(r).toMatchObject({ code: "STATUS_TRANSITION", details: { from: "cancelled", to: "draft", allowed: [], via: "extend" } })
    const unknown = await refusal(() => store.transaction(async (t) => reopen(kernel, t, "2026-11-23_b3-nope", REVISE, {}, { attested: true })))
    expect(unknown.code).toBe("MISSION_NOT_FOUND")
  })

  test("bad extend arguments are SCHEMA_INVALID with a pointer", async () => {
    const id = "2026-11-23_b3-schema"
    await doneMission(id)
    const cases: Array<[ExtendArgs, string]> = [
      [{ kind: "rewrite" as never, reason: "x" }, "/extend/kind"],
      [{ kind: "revise", reason: "" }, "/extend/reason"],
      [{ kind: "revise", reason: "x".repeat(1001) }, "/extend/reason"],
      [{ kind: "revise", reason: "x", targetRev: "A" }, "/extend/targetRev"],
      [{ kind: "extend", reason: "x", findings: ["F-1"] }, "/extend/findings"],
      [{ kind: "heal", reason: "x", findings: ["F-404"] }, "/extend/findings"],
    ]
    for (const [args, pointer] of cases) {
      const r = await refusal(() => store.transaction(async (t) => reopen(kernel, t, id, args, {}, { attested: true })))
      expect(r.code).toBe("SCHEMA_INVALID")
      expect(r.details?.pointer).toBe(pointer)
    }
    expect(state(id).mission.status).toBe("done")
  })
})

describe("rel137 B3 reopen: same id, draft only, carried findings", () => {
  test("a verified chat quote from the linked root session reopens to draft, keeps the id, carries open work", async () => {
    const id = "2026-11-23_b3-reopen-chat"
    const { closedAt } = await doneMission(id)
    const missions = Number(one("SELECT count(*) AS n FROM mission").n)
    const docs = all("SELECT id, mission_folder FROM document ORDER BY id")
    const r = await tx((t) => reopen(kernel, t, id, REVISE, chat(`  ${ASK}\n`, closedAt + 1000), rootLinked))
    expect(r).toMatchObject({ id, from: "done", to: "draft", extension: 1, decision: "U2", proof: "chat", targetRev: "B" })
    // Never straight to running: draft, approval and close cleared (the person approves the extended plan again).
    expect(one("SELECT status, time_closed, time_approved, approval_decision_id, target_rev FROM mission WHERE id = ?", [id])).toEqual({ status: "draft", time_closed: null, time_approved: null, approval_decision_id: null, target_rev: "B" })
    // Same mission, no new mission and no document touched (documents keep their mission folder).
    expect(Number(one("SELECT count(*) AS n FROM mission").n)).toBe(missions)
    expect(all("SELECT id, mission_folder FROM document ORDER BY id")).toEqual(docs)
    // Carried: open and deferred findings (not fixed), open items (not closed).
    expect(r.carried).toEqual({
      findings: [
        { id: "F-1", severity: "high", title: "chapter 3 table wrong", status: "open" },
        { id: "F-3", severity: "medium", title: "figure key late", status: "deferred" },
      ],
      // 1.3.7 (TM-1a): the fixture's close to done now runs row 103's carryFindings, so the open and deferred findings
      // of row 1 are also open row items I-3 and I-4 (unmasked once the row closes in its own job).
      openItems: [
        { id: "I-1", text: "owner signs the cover page", owner: "owner" },
        { id: "I-3", text: "chapter 3 table wrong", owner: "row" },
        { id: "I-4", text: "figure key late", owner: "row" },
      ],
    })
    // The person's decision: by user, provenance chat, quote in the text.
    expect(one("SELECT by, provenance, text FROM mission_decision WHERE mission_id = ? AND decision_id = 'U2'", [id])).toEqual({ by: "user", provenance: "chat", text: `Person asked to revise the mission: "${ASK}"` })
    const [e] = extensionsOf((store as unknown as S).q(), id)
    expect(e).toMatchObject({ seq: 1, kind: "revise", decision: "U2", reason: REVISE.reason, targetRev: "B", message: "msg_person_1", outcome: "open" })
    const prev = one("SELECT prev_approval_decision_id AS d, prev_time_closed AS c FROM mission_extension WHERE mission_id = ?", [id])
    expect(prev).toEqual({ d: "U1", c: closedAt })
  })

  test("RC-1 epoch fact: the reopen decision's event seq is below the done -> draft status event (rule S makes it stale)", async () => {
    const id = "2026-11-23_b3-epoch"
    const { closedAt } = await doneMission(id)
    await tx((t) => reopen(kernel, t, id, REVISE, chat(ASK, closedAt + 1000), rootLinked))
    const dec = one("SELECT max(seq) AS seq FROM mission_event WHERE mission_id = ? AND verb = 'decision' AND decision_id = 'U2'", [id])
    const epoch = one("SELECT seq, detail FROM mission_event WHERE mission_id = ? AND verb = 'status' AND from_status = 'done' AND to_status = 'draft'", [id])
    expect(Number(dec.seq)).toBeLessThan(Number(epoch.seq))
    expect(JSON.parse(epoch.detail)).toMatchObject({ extend: 1, kind: "revise", proof: "chat", message: "msg_person_1", targetRev: "B" })
  })

  test("the file root containing the project folder links an unlinked root session (R-10 second branch)", async () => {
    const id = "2026-11-23_b3-fileroot"
    const { closedAt } = await doneMission(id)
    const r = await tx((t) => reopen(kernel, t, id, { kind: "extend", reason: "add chapter 9" }, chat(ASK, closedAt + 1000, { fileRoot: "/Users/person/work/clients", home: HOME }), { session: OTHER }))
    expect(r.to).toBe("draft")
    // Step 7: the calling session is linked after the reopen.
    expect(state(id).sessions).toContainEqual({ client: "swarm", session_ref: OTHER.ref })
  })

  test("an attested Mission Control reopen needs no quote; decision is by user without provenance", async () => {
    const id = "2026-11-23_b3-attested"
    await doneMission(id)
    const r = await tx((t) => reopen(kernel, t, id, { kind: "extend", reason: "add an annex" }, {}, { attested: true }))
    expect(r).toMatchObject({ proof: "attested", decision: "U2" })
    expect(one("SELECT provenance, text FROM mission_decision WHERE mission_id = ? AND decision_id = 'U2'", [id])).toEqual({ provenance: null, text: 'Person asked to extend the mission: "add an annex"' })
  })

  test("close then reopen again: seq 1 closed, seq 2 open, one open at a time", async () => {
    const id = "2026-11-23_b3-twice"
    await doneMission(id)
    await tx((t) => reopen(kernel, t, id, { kind: "revise", reason: "rev B" }, {}, { attested: true }))
    // A second reopen while the extension is open: the mission is draft, not done.
    const again = await refusal(() => store.transaction(async (t) => reopen(kernel, t, id, { kind: "revise", reason: "rev C" }, {}, { attested: true })))
    expect(again).toMatchObject({ code: "STATUS_TRANSITION", details: { from: "draft" } })
    // Simulate row 103's close: approve with a fresh person decision, run, close (closeExtension in the same tx).
    await tx((t) => {
      M.recordDecision(t, id, { id: "U3", by: "user", date: "2026-11-23", text: "approve the extended plan" }, { attested: true })
      M.approve(t, id, "U3")
      M.setStatus(t, id, "running")
      expect(closeExtension(t, id, "closed")).toBe(1)
      M.setStatus(t, id, "done")
    })
    await tx((t) => expect(closeExtension(t, id, "closed")).toBeNull())
    const r = await tx((t) => reopen(kernel, t, id, { kind: "revise", reason: "rev C", targetRev: "C" }, {}, { attested: true }))
    expect(r).toMatchObject({ extension: 2, decision: "U4", targetRev: "C" })
    expect(extensionsOf((store as unknown as S).q(), id).map((e) => [e.seq, e.outcome])).toEqual([
      [1, "closed"],
      [2, "open"],
    ])
    // A closed extension row is immutable (0012 trigger EXTENSION_CLOSED).
    await expect(tx((t) => t.run("UPDATE mission_extension SET reason = 'x' WHERE mission_id = ? AND seq = 1", [id]))).rejects.toThrow(/EXTENSION_CLOSED/)
  })

  test("abandon is refused for a draft that is not an extension, and while an extension row is still open", async () => {
    const plain = "2026-11-23_b3-plain-draft"
    await tx((t) => M.create(t, { id: plain, title: "p", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1")] } as never))
    expect(await refusal(() => store.transaction(async (t) => abandon(kernel, t, plain)))).toMatchObject({ code: "STATUS_TRANSITION", details: { from: "draft", to: "done" } })
    const id = "2026-11-23_b3-abandon-open-row"
    await doneMission(id)
    await tx((t) => reopen(kernel, t, id, REVISE, {}, { attested: true }))
    await tx((t) => M.updateRows(t, id, [{ id: "2", add: row("2") as never }]))
    expect(abandonable((store as unknown as S).q(), id)).toBe(false)
    expect(await refusal(() => store.transaction(async (t) => abandon(kernel, t, id)))).toMatchObject({ code: "STATUS_TRANSITION", details: { rows: ["2"] } })
  })

  test("carriedOf reads the same lists without a reopen (parent-link create reuses it, row 100/106)", async () => {
    const id = "2026-11-23_b3-carried"
    await doneMission(id)
    const c = carriedOf((store as unknown as S).q(), id)
    expect(c.findings.map((f) => f.id)).toEqual(["F-1", "F-3"])
    expect(c.openItems.map((i) => i.id)).toEqual(["I-1", "I-3", "I-4"]) // I-3, I-4: carryFindings at close (TM-1a)
  })
})
