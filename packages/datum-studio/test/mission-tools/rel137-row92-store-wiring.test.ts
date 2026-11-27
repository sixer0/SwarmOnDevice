// 1.3.7 row 92 (store wiring 1 of 4): the B1 approve guard (row 54), B2 done evidence (row 55), B5 retire-add
// (row 58), D2 heartbeat flags (row 61) and SD S-04 (row 30 prefix test), driven through the REAL MissionStore
// transitions of a SqliteStudioStore (approve, recordDecision, create, updateRows, setRowDeliverables, get, list).
//
// The module tests of rows 54, 55, 58 and 61 test each rule at its own seam; this file proves the store calls them on
// the right transition and in the right order (spec B1 3.2, 4.2-4.4, 6, 10; REC RC-1; SEC R-01, R-02, R-12; SD 3.3 S-04).
//
// One stand-in remains: a row "planned under the 1.3.7 rules" is a row whose newest `row-add` event carries
// `detail.plan`. Writing it is row 100's A5 wiring (plan validation on create/add_row); until then `planUnderRules`
// below appends that event with raw SQL (mission_event is append-only, so this is the exact shape row 100 writes).
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { StoreError } from "../../src/store/errors.ts"
import type { StoreTx } from "../../src/store/types.ts"
import type { MissionWriteOptions, RowPatch } from "../../src/store/mission/types.ts"
import { MissionStore } from "../../src/store/mission/mission-store.ts"
import { rowDispatchedAt, OUTPUT_UNRESOLVED_PLANNED_BEFORE } from "../../src/store/mission/output-gate.ts"
import { FAST_CLOSE_MS, PLAN_RULES_VERSION, STUCK_RUNNING_MS } from "../../src/store/mission/plan-rules.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-row92-"))
const PROJECT = path.join(RUN, "project")
mkdirSync(PROJECT, { recursive: true })
// The wall clock: file mtimes are compared with the job time, so the store clock must not run ahead of it (event order
// is by seq, so two jobs in one millisecond stay ordered).
const clock = () => Date.now()

const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: clock })
afterAll(async () => {
  await store.close()
})
const M = store.missions

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const PERSON: MissionWriteOptions = { attested: true }
const ROOT: MissionWriteOptions = { autonomousMode: true }
const SUB: MissionWriteOptions = { autonomousMode: true, callerParent: "ses_rootparent0001" }

const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
const row = (id: string, o: S = {}) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass", ...o })
async function draft(id: string, rows: S[] = [row("1"), row("2"), row("3")], extra: S = {}) {
  await tx((t) => M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows, ...extra } as never, ROOT))
}
const C = (id: string, text = "controller note", autonomous = true) => ({ id, by: "controller" as const, date: "2026-11-23", text, ...(autonomous ? { autonomous: true as const } : {}) })
const U = (id: string, text = "the person's own decision") => ({ id, by: "user" as const, date: "2026-11-23", text })
const record = (m: string, d: S, opts: MissionWriteOptions = ROOT) => tx((t) => M.recordDecision(t, m, d as never, opts))
const ask = (m: string, id: string, options: string[] = ["approve", "revise"]) =>
  tx((t) => M.requestDecision(t, m, { id, question: "Approve the plan?", options: options.map((o) => ({ id: o, label: o, consequence: `choose ${o}` })), blockingRows: ["1"] } as never))
const answer = (m: string, req: string, option: string, decisionId: string) => tx((t) => M.answerDecision(t, m, req, { option, by: "user", decisionId, via: "swarm", attested: true }, PERSON))
const approve = (m: string, decision: string | undefined, opts: MissionWriteOptions = ROOT) => tx((t) => M.approve(t, m, decision, opts))
const patch = (m: string, patches: RowPatch[], decision?: string) => tx((t) => M.updateRows(t, m, patches, decision ? { decision } : {}, ROOT))
const status = (m: string) => M.get(m)!.mission.status as string
const rowOf = (m: string, id: string) => M.get(m)!.mission.rows.find((r) => r.id === id)!

/** The refusal of an async store call: its code and details, or "ok". */
async function outcome(p: Promise<unknown>): Promise<{ code: string; details: S }> {
  try {
    await p
    return { code: "ok", details: {} }
  } catch (e) {
    if (e instanceof StoreError) return { code: e.code, details: (e.details ?? {}) as S }
    throw e
  }
}

/** Row 100 stand-in: the row's newest `row-add` event carries `detail.plan` (planned under the 1.3.7 rules). */
const planUnderRules = (m: string, rowId: string) =>
  tx((t) => t.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, to_status, detail, time_created) VALUES (?, ?, 'swarm', 'row-add', 'pending', ?, ?)", [m, rowId, JSON.stringify({ plan: 1 }), t.now]))
/**
 * TM-1a stand-in for a row planned by 1.3.6: since row 100 every create writes `detail.plan` on the row-add event, so a
 * 1.3.6 row is modelled by appending the row-add event a 1.3.6 store wrote (no detail) as the row's newest one
 * (the output gate reads the newest row-add event, output-gate.ts plannedUnderRules).
 */
const plannedBefore137 = (m: string, rowId: string) =>
  tx((t) => t.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, to_status, detail, time_created) VALUES (?, ?, 'swarm', 'row-add', 'pending', NULL, ?)", [m, rowId, t.now]))

/**
 * 1.3.7 FX-10 (FX-8, C77 F-2): a gate row closes only on the person's answer to a request that names it in
 * blockingRows, given after the plan's approval. The fixture opens that request and answers it as the person.
 */
async function decideGate(m: string, gateRow: string, req = "D-1", decisionId = "U1") {
  await tx((t) => M.requestDecision(t, m, { id: req, question: `Gate ${gateRow} passed?`, options: ["pass", "hold"].map((o) => ({ id: o, label: o, consequence: `choose ${o}` })), blockingRows: [gateRow] } as never))
  await answer(m, req, "pass", decisionId)
}

/** An approved mission (autonomous self-approval, no request: the 1.3.6 flow). */
async function approvedMission(m: string, rows?: S[], planned: string[] = []) {
  await draft(m, rows)
  for (const r of planned) await planUnderRules(m, r)
  await record(m, C("C1", "blueprint self-approved"))
  expect((await outcome(approve(m, "C1"))).code).toBe("ok")
}

// ── B1: approve guard on the real approve (SB1 12.1 T2 replay, T2b, RC-1) ─────────────────────────────────────────

describe("B1 approve guard is wired into MissionStore.approve / recordDecision / create", () => {
  test("T2 replay end-to-end (SB1 12.1 steps 1-11 and the control), through approve itself", async () => {
    const m = "2026-11-23_r92-t2"
    await draft(m)
    await record(m, C("C1", "plan drafted"))
    await ask(m, "D-1")
    // step 4: approve while D-1 is open -> R1 before the decision lookup (1.3.6 said DECISION_UNKNOWN)
    expect(await outcome(approve(m, "U1"))).toMatchObject({ code: "APPROVAL_REQUEST_OPEN", details: { requests: ["D-1"] } })
    // step 5: a controller decision that names the open request as answered
    expect(await outcome(record(m, C("C2", "the person approved D-1 in chat", false)))).toMatchObject({ code: "DECISION_CLAIMS_PERSON", details: { decision: "C2", requests: ["D-1"] } })
    // step 7: the person answers revise
    await answer(m, "D-1", "revise", "U1")
    // step 9: a subagent may record (not approve)
    expect((await outcome(record(m, C("C3", "ready for approval"), SUB))).code).toBe("ok")
    // step 10: the subagent approve -> R0; the mission stays draft
    expect((await outcome(approve(m, "C3", SUB))).code).toBe("APPROVE_BY_SUBAGENT")
    expect(status(m)).toBe("draft")
    // step 10b: root self-approval after the person was asked -> R4 person-asked
    expect(await outcome(approve(m, "C3"))).toMatchObject({ code: "APPROVAL_NEEDS_USER_DECISION", details: { reason: "person-asked" } })
    // step 10c: the revise answer itself -> R2
    expect(await outcome(approve(m, "U1"))).toMatchObject({ code: "APPROVAL_ANSWER_NOT_APPROVE", details: { request: "D-1", option: "revise" } })
    // step 11: no row may start
    expect((await outcome(patch(m, [{ id: "1", status: "running" }]))).code).toBe("MISSION_NOT_APPROVED")
    expect(status(m)).toBe("draft")
    // control: the person answers a new request approve -> approved by: user
    await ask(m, "D-2")
    await answer(m, "D-2", "approve", "U2")
    expect((await outcome(approve(m, "U2"))).code).toBe("ok")
    const g = M.get(m)!
    expect(g.mission.status).toBe("approved")
    expect(g.derived.approval).toMatchObject({ decision: "U2", by: "user" })
  })

  test("T2b (rev-c 2026-11-11): self-approval while D-1 is open -> APPROVAL_REQUEST_OPEN", async () => {
    const m = "2026-11-23_r92-t2b"
    await draft(m)
    await record(m, C("C1"))
    await ask(m, "D-1")
    expect((await outcome(approve(m, "C1"))).code).toBe("APPROVAL_REQUEST_OPEN")
    expect(status(m)).toBe("draft")
  })

  test("1.3.6 flows still approve: autonomous without a request; an attested U that answers nothing; matang (revise x3 then approve)", async () => {
    const a = "2026-11-23_r92-auto"
    await draft(a)
    await record(a, C("C1"))
    expect((await outcome(approve(a, "C1"))).code).toBe("ok")

    const u = "2026-11-23_r92-attested"
    await draft(u)
    await record(u, U("U1"), PERSON)
    expect((await outcome(approve(u, "U1"))).code).toBe("ok")

    const mt = "2026-11-23_r92-matang"
    await draft(mt)
    for (const n of [1, 2, 3]) {
      await ask(mt, `D-${n}`)
      await answer(mt, `D-${n}`, "revise", `U${n}`)
    }
    await ask(mt, "D-4")
    await answer(mt, "D-4", "approve", "U4")
    expect((await outcome(approve(mt, "U4"))).code).toBe("ok")
  })

  test("a caller-supplied decision provenance is refused FIELD_READ_ONLY (record and create); the subagent R0 needs no decision", async () => {
    const m = "2026-11-23_r92-prov"
    await draft(m)
    expect(await outcome(record(m, { ...U("U1"), provenance: "chat" }, PERSON))).toMatchObject({ code: "FIELD_READ_ONLY", details: { fields: ["provenance"] } })
    expect((await outcome(draft("2026-11-23_r92-prov2", [row("1")], { decisions: [{ ...U("U1"), provenance: "chat" }] }))).code).toBe("FIELD_READ_ONLY")
    expect(M.get("2026-11-23_r92-prov2")).toBeNull()
    expect((await outcome(approve(m, undefined, SUB))).code).toBe("APPROVE_BY_SUBAGENT")
  })

  test("trusted code (opts undefined) skips R0 only: R1 still refuses", async () => {
    const m = "2026-11-23_r92-trusted"
    await draft(m)
    await record(m, C("C1"))
    await ask(m, "D-1")
    expect((await outcome(tx((t) => M.approve(t, m, "C1")))).code).toBe("APPROVAL_REQUEST_OPEN")
  })
})

// ── B2: done needs proof of work (SB1 4.2, 4.3; T3 replay at the store) ──────────────────────────────────────────

describe("B2 done evidence is wired into transitionRow / closeChecks", () => {
  test("T3-1: running and done in one call -> the done patch is refused DONE_WITHOUT_START; the row stays running", async () => {
    const m = "2026-11-23_r92-t3-1"
    // 1.3.7 (TM-1a, PV-07): a gate row is the controller's
    await approvedMission(m, [row("46", { kind: "gate", phase: "verification", agent: "controller" })])
    await decideGate(m, "46") // FX-10: the person's answer first, so the done below is refused for the start alone
    const r = await patch(m, [{ id: "46", status: "running" }, { id: "46", status: "done", note: "verified" }])
    expect(r.results.map((x) => [x.ok, x.code])).toEqual([
      [true, undefined],
      [false, "DONE_WITHOUT_START"],
    ])
    expect(rowOf(m, "46").status).toBe("running")
    // a later call closes it (a gate row is exempt from the output check)
    const later = await patch(m, [{ id: "46", status: "done", note: "verified" }])
    expect(later.results[0]).toMatchObject({ ok: true })
  })

  test("a 1.3.6-planned row (no detail.plan) closes without a file, with the OUTPUT_UNRESOLVED warning in closed and message", async () => {
    const m = "2026-11-23_r92-136row"
    await approvedMission(m, [row("1", { output: "05_implementation/x.md" })])
    await plannedBefore137(m, "1") // TM-1a: the create now plans row 1 under 1.3.7 rules; make it a 1.3.6 row again
    await patch(m, [{ id: "1", status: "running" }])
    const r = await patch(m, [{ id: "1", status: "done", note: "checked" }])
    expect(r.results[0]).toMatchObject({ ok: true })
    expect(r.results[0]!.closed).toContain(OUTPUT_UNRESOLVED_PLANNED_BEFORE)
    expect(r.results[0]!.message).toContain("OUTPUT_UNRESOLVED")
    expect(rowOf(m, "1").status).toBe("done")
    expect(M.get(m)!.derived.flags!.unproven).toEqual([]) // a 1.3.6 row is not "unproven" (no target was promised under 1.3.7 rules)
  })

  test("T3-2/3/4: a planned file output: missing -> OUTPUT_MISSING; written before the start -> OUTPUT_STALE; fresh -> done, fastClose flagged", async () => {
    const m = "2026-11-23_r92-t3-file"
    await approvedMission(m, [row("1", { output: "05_implementation/x.md" })], ["1"])
    await patch(m, [{ id: "1", status: "running" }])
    const missing = await outcome(patch(m, [{ id: "1", status: "done", note: "done" }]))
    expect(missing).toMatchObject({ code: "OUTPUT_MISSING", details: { row: "1", path: `docs/${m}/05_implementation/x.md`, cause: "missing" } })
    expect(rowOf(m, "1").status).toBe("running")

    const file = path.join(PROJECT, "docs", m, "05_implementation", "x.md")
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, "work")
    const startAt = await tx((t) => rowDispatchedAt(t, m, "1"))
    utimesSync(file, (startAt! - 1000) / 1000, (startAt! - 1000) / 1000)
    expect(await outcome(patch(m, [{ id: "1", status: "done", note: "done" }]))).toMatchObject({ code: "OUTPUT_STALE", details: { row: "1", startedAt: startAt } })

    writeFileSync(file, "work, this run")
    const r = await patch(m, [{ id: "1", status: "done", note: "done" }])
    expect(r.results[0]).toMatchObject({ ok: true })
    expect(r.results[0]!.message).toMatch(/^row 1 closed [0-9.]+ s after it started \(flagged fastClose\)$/)
    expect(M.get(m)!.derived.flags).toEqual({ fastClose: ["1"], stuckRunning: [], unproven: [] })
  })

  test("T3-7: an empty output file -> OUTPUT_MISSING cause empty", async () => {
    const m = "2026-11-23_r92-t3-empty"
    await approvedMission(m, [row("1", { output: "05_implementation/e.md" })], ["1"])
    await patch(m, [{ id: "1", status: "running" }])
    const file = path.join(PROJECT, "docs", m, "05_implementation", "e.md")
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, "")
    expect(await outcome(patch(m, [{ id: "1", status: "done", note: "done" }]))).toMatchObject({ code: "OUTPUT_MISSING", details: { cause: "empty" } })
  })

  test("T3-10: a planned row with a prose output closes unproven: closed line, done event detail.unproven, derived.flags.unproven", async () => {
    const m = "2026-11-23_r92-t3-prose"
    await approvedMission(m, [row("1", { output: "the tests are green" })], ["1"])
    await patch(m, [{ id: "1", status: "running" }])
    const r = await patch(m, [{ id: "1", status: "done", note: "done" }])
    expect(r.results[0]).toMatchObject({ ok: true })
    expect(String(r.results[0]!.closed?.[0])).toStartWith("OUTPUT_UNRESOLVED: row 1 declares no file or document")
    const done = M.listEvents(m).filter((e) => e.verb === "row-status" && e.to === "done").at(-1)!
    expect((done.detail as S).unproven).toBe(true)
    expect(M.get(m)!.derived.flags!.unproven).toEqual(["1"])
  })

  test("a re-run is timed from its latest move to running (OQ-9): the file of the first run is stale for the second", async () => {
    const m = "2026-11-23_r92-rerun"
    await approvedMission(m, [row("1", { output: "05_implementation/r.md" })], ["1"])
    await record(m, C("C2", "re-run row 1", false))
    await patch(m, [{ id: "1", status: "running" }])
    const file = path.join(PROJECT, "docs", m, "05_implementation", "r.md")
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, "first run")
    expect((await patch(m, [{ id: "1", status: "done", note: "first" }])).results[0]!.ok).toBe(true)
    await Bun.sleep(5)
    await patch(m, [{ id: "1", status: "running", decision: "C2" }])
    expect((await outcome(patch(m, [{ id: "1", status: "done", note: "second" }]))).code).toBe("OUTPUT_STALE")
  })
})

// ── B5: re-plan by retire plus add (SB1 6, T3-13) ─────────────────────────────────────────────────────────────────

describe("B5 retire-add is wired into setRow / addRow / driftOf", () => {
  test("T3-13: after approval set {agent, kind, phase} is refused ROW_REWRITE_REFUSED, with or without a decision", async () => {
    const m = "2026-11-23_r92-t3-13"
    await approvedMission(m)
    await record(m, C("C4", "rewrite rows", false))
    const r = await outcome(patch(m, [{ id: "3", set: { agent: "verifier", kind: "verification", phase: "verification" } as never }], "C4"))
    expect(r).toMatchObject({ code: "ROW_REWRITE_REFUSED", details: { row: "3", fields: ["agent", "phase", "kind"] } })
    expect((await outcome(patch(m, [{ id: "2", set: { title: "Other title" } as never }]))).code).toBe("ROW_REWRITE_REFUSED")
    expect(rowOf(m, "3").agent).toBe("coder-execution")
  })

  test("1.3.6 flows: deps/size/verification still settable after approval with a decision; a draft row is free", async () => {
    const m = "2026-11-23_r92-b5-ok"
    await approvedMission(m)
    await record(m, C("C4", "resize", false))
    const r = await patch(m, [{ id: "3", set: { size: "M", deps: ["1:B"], verification: "review passes" } as never }], "C4")
    expect(r.results[0]).toMatchObject({ ok: true })
    expect(M.get(m)!.derived.drift.changed.map((c) => c.row)).toEqual(["3"])

    const d = "2026-11-23_r92-b5-draft"
    await draft(d)
    expect((await patch(d, [{ id: "2", set: { agent: "verifier", title: "Verify" } as never }])).results[0]).toMatchObject({ ok: true })
  })

  test("retire plus add in one call is accepted; drift lists the new row with replaces and the old row dropped", async () => {
    const m = "2026-11-23_r92-replan"
    await approvedMission(m, [row("1"), row("2", { deps: ["1:B"] }), row("3", { deps: ["2:B"] })])
    await record(m, C("C4", "replace row 2 by row 4", false))
    const r = await patch(
      m,
      [
        { id: "4", add: row("4", { agent: "verifier", title: "Row 4 (replaces 2)", deps: ["1:B"] }) as never, replaces: "2" },
        { id: "3", set: { deps: ["4:B"] } as never },
        { id: "2", status: "dropped", note: "replaced by 4" },
      ],
      "C4",
    )
    expect(r.results.map((x) => x.ok)).toEqual([true, true, true])
    const drift = M.get(m)!.derived.drift
    expect(drift.rows).toEqual([expect.objectContaining({ row: "4", decision: "C4", replaces: "2" })])
    expect(drift.dropped.map((d) => d.row)).toEqual(["2"])
    const add = M.listEvents(m).find((e) => e.verb === "row-add" && e.row === "4")!
    // 1.3.7 row 100: every row-add event also carries detail.plan (TM-1a)
    expect(add.detail).toEqual({ plan: PLAN_RULES_VERSION, replaces: "2" })
  })

  test("replaces is checked: unknown row -> ROW_UNKNOWN; without add -> SCHEMA_INVALID", async () => {
    const m = "2026-11-23_r92-replaces"
    await approvedMission(m)
    await record(m, C("C4", "replan", false))
    expect((await outcome(patch(m, [{ id: "5", add: row("5") as never, replaces: "9" }], "C4"))).code).toBe("ROW_UNKNOWN")
    expect((await outcome(patch(m, [{ id: "2", note: "x", replaces: "1" }], "C4"))).code).toBe("SCHEMA_INVALID")
  })
})

// ── D2: derived flags, rowActivity, waitingForPerson (SB1 4.4, 10; RC-7) ──────────────────────────────────────────

describe("D2 heartbeat is wired into get and list", () => {
  test("stuckRunning flips with the host clock; rowActivity names the running row", async () => {
    const m = "2026-11-23_r92-stuck"
    await approvedMission(m)
    await patch(m, [{ id: "1", status: "running" }])
    const activity = Date.parse(M.get(m)!.derived.rowActivity!["1"]!)
    expect(Number.isFinite(activity)).toBe(true)
    // A second MissionStore over the same job, with a test clock (the Studio store passes no `now` yet; file request).
    const at = (now: number) =>
      new MissionStore({
        reader: () => {
          throw new Error("read through the job only")
        },
        log: () => {},
        now: () => now,
      })
    const read = (now: number) => tx((t) => at(now).get(m, t)!.derived)
    expect((await read(activity + STUCK_RUNNING_MS + 1)).flags!.stuckRunning).toEqual(["1"])
    expect((await read(activity + 1000)).flags!.stuckRunning).toEqual([])
    // a checkpoint is the pulse: it moves lastActivity forward
    await Bun.sleep(5)
    await tx((t) => M.recordCheckpoint(t, m, "1", { n: 1, m: 3 }, ROOT))
    expect(Date.parse(M.get(m)!.derived.rowActivity!["1"]!)).toBeGreaterThan(activity)
  })

  test("waitingForPerson: a draft mission with an open request waits (get and list); a running row means not waiting", async () => {
    const w = "2026-11-23_r92-waiting"
    await draft(w)
    expect(M.get(w)!.derived.waitingForPerson).toBe(false)
    await ask(w, "D-1")
    expect(M.get(w)!.derived.waitingForPerson).toBe(true)
    expect(M.list({ q: undefined, take: 200 }).items.find((i) => i.id === w)!.waitingForPerson).toBe(true)

    const r = "2026-11-23_r92-busy"
    await approvedMission(r)
    await patch(r, [{ id: "1", status: "running" }])
    expect(M.get(r)!.derived.waitingForPerson).toBe(false)
    expect(M.list({ take: 200 }).items.find((i) => i.id === r)!).not.toHaveProperty("waitingForPerson")
  })

  test("fastClose is measured from the latest move to running, not the first start", async () => {
    const m = "2026-11-23_r92-fast"
    await approvedMission(m, [row("1", { kind: "gate", phase: "verification", agent: "controller" })]) // TM-1a: PV-07
    await decideGate(m, "1") // FX-10 (C77 F-2): the gate closes only on the person's answer
    await patch(m, [{ id: "1", status: "running" }])
    const r = await patch(m, [{ id: "1", status: "done", note: "ok" }])
    expect(r.results[0]!.message).toContain("flagged fastClose")
    expect(M.get(m)!.derived.flags!.fastClose).toEqual(["1"])
    expect(FAST_CLOSE_MS).toBe(10_000)
  })
})

// ── SD S-04 and the row 145 requests ──────────────────────────────────────────────────────────────────────────────

describe("SD S-04: setRowDeliverables takes both prefixes; MISSION_HOST_FIELDS", () => {
  test("docs/<m>/11_deliverables/ and the legacy deliverables/<m>/ are accepted; anything else is refused with the S-04 text", async () => {
    const m = "2026-11-23_r92-s04"
    await draft(m)
    const item = (p: string) => ({ path: p, format: "PDF", docRev: "A", revisionNo: 1, sha256: "a".repeat(64), latest: true, documentId: "d".repeat(25) })
    const set = (p: string) => outcome(tx((t) => M.setRowDeliverables(t, m, "1", [item(p)] as never)))
    expect((await set(`docs/${m}/11_deliverables/N-1_A_r1.pdf`)).code).toBe("ok")
    expect((await set(`deliverables/${m}/N-1_A_r1.pdf`)).code).toBe("ok")
    for (const bad of [`docs/${m}/10_x/N-1.pdf`, `deliverables/2026-11-23_other/N-1.pdf`, `docs/2026-11-23_other/11_deliverables/N-1.pdf`]) {
      const r = await set(bad)
      expect(r).toMatchObject({ code: "SCHEMA_INVALID", details: { fields: ["deliverables/0/path"] } })
    }
    try {
      await tx((t) => M.setRowDeliverables(t, m, "1", [item("x/y.pdf")] as never))
    } catch (e) {
      expect((e as Error).message).toContain(`a deliverable path starts with docs/${m}/11_deliverables/ (or the older deliverables/${m}/)`)
    }
  })

  test("create refuses targetRev, extensions and openItems as host fields", async () => {
    const r = await outcome(draft("2026-11-23_r92-host", [row("1")], { targetRev: "B", extensions: [], openItems: [] }))
    expect(r).toMatchObject({ code: "FIELD_READ_ONLY" })
    expect(r.details.fields).toEqual(expect.arrayContaining(["targetRev", "extensions", "openItems"]))
  })
})

// ── 1.3.6 regression: the whole lifecycle still runs ──────────────────────────────────────────────────────────────

describe("1.3.6 lifecycle regression", () => {
  test("create -> self-approve -> rows run and close in later calls -> mission done", async () => {
    const m = "2026-11-23_r92-lifecycle"
    await approvedMission(m, [row("1"), row("2", { deps: ["1:B"] })])
    for (const id of ["1", "2"]) {
      await patch(m, [{ id, status: "running" }])
      expect((await patch(m, [{ id, status: "done", note: "checked" }])).results[0]).toMatchObject({ ok: true })
    }
    expect((await outcome(tx((t) => M.setStatus(t, m, "done", {}, ROOT)))).code).toBe("ok")
    expect(status(m)).toBe("done")
  })
})
