// 1.3.7 row 101 (MCP wiring 1, mission-tools.ts writer 2 of 6): B1 approve, B2 update_row (DONE_WITHOUT_START, output
// evidence), B5 retire-add `replaces` and D2 flags, driven through the TOOL surface (missionTools().call), not the
// store. Row 92 wired the store; this file proves the tool layer lets the arguments through, validates them, and
// answers each refusal with its next-call hint (spec B1 3.4, 4.2, 4.3, 6, 12.1, 12.2; SEC R-01).
//
// Negatives first (R-17). Red before row 101: the `replaces` argument was refused SCHEMA_INVALID by the tool schema
// (rowPatch additionalProperties false), a per-patch refusal inside an accepted call carried no next hint, and the
// approve description named none of the 1.3.7 refusals.
//
// Stand-in as in row 92: a row "planned under the 1.3.7 rules" gets a `row-add` event with `detail.plan` by raw SQL
// (row 100 writes it on add). No server, no port: the store is opened on a temp folder.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { StoreTx } from "../../src/store/types.ts"
import type { MissionWriteOptions } from "../../src/store/mission/types.ts"
import { rowDispatchedAt } from "../../src/store/mission/output-gate.ts"
import { missionTools } from "../../src/mcp-host/mission/mission-tools.ts"
import { MISSION_TOOL_SCHEMAS } from "../../src/mcp-host/mission/schemas.ts"
import type { HostToolSession } from "../../src/mcp-host/tool-table.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-row101-"))
const PROJECT = path.join(RUN, "project")
mkdirSync(PROJECT, { recursive: true })
// Wall clock: output mtimes are compared with the job time.
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: () => Date.now() })
afterAll(async () => {
  await store.close()
})
const M = store.missions

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const tools = missionTools(store, { log: () => {} })
const tool = (name: string) => tools.find((t) => t.name === name)!
// 1.3.8 row 90 (R-16): the autonomous mark is honoured only on a call proven with the caller key (callerProven).
const ROOT: HostToolSession = { sessionId: "mcp-101-root", agentId: "swarm", fileRoot: PROJECT, autonomousMode: true, callerProven: true }
/** A Swarm child session: Swarm's code puts the parent in `_meta["studio/callerParent"]` (sessionForCall -> callerParent). */
const SUB: HostToolSession = { ...ROOT, sessionId: "mcp-101-sub", callerParent: "ses_rootparent0101" }
/** b1 forged root: the same subagent whose call came without the `_meta` key (a client that drops it). */
const FORGED_ROOT: HostToolSession = { ...ROOT, sessionId: "mcp-101-forged" }
/** Another client: the key is never read from it (tool-table callerParentOf), so it is judged as a root. */
const CLAUDE: HostToolSession = { sessionId: "mcp-101-claude", agentId: "claude", fileRoot: PROJECT, callerParent: "ses_rootparent0101" }

const call = async (name: string, args: S, s: HostToolSession = ROOT) => {
  const r = (await tool(name).call(args, s)) as { structuredContent: S; content: Array<{ text: string }>; isError?: boolean }
  return { sc: r.structuredContent, text: r.content[0]!.text, isError: r.isError === true }
}
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
const PERSON: MissionWriteOptions = { attested: true }
const ROOT_OPTS: MissionWriteOptions = { autonomousMode: true }
const row = (id: string, o: S = {}) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass", ...o })
const C = (id: string, text = "controller note", autonomous = true) => ({ id, by: "controller", date: "2026-11-23", text, ...(autonomous ? { autonomous: true } : {}) })
async function draft(m: string, rows: S[] = [row("1"), row("2"), row("3")]) {
  await tx((t) => M.create(t, { id: m, title: `Mission ${m}`, type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows } as never, ROOT_OPTS))
}
const ask = (m: string, id: string, options = ["approve", "revise"]) =>
  tx((t) => M.requestDecision(t, m, { id, question: "Approve the plan?", options: options.map((o) => ({ id: o, label: o, consequence: `choose ${o}` })), blockingRows: ["1"] } as never))
const answer = (m: string, req: string, option: string, decisionId: string) => tx((t) => M.answerDecision(t, m, req, { option, by: "user", decisionId, via: "swarm", attested: true }, PERSON))
const planUnderRules = (m: string, rowId: string) =>
  tx((t) => t.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, to_status, detail, time_created) VALUES (?, ?, 'swarm', 'row-add', 'pending', ?, ?)", [m, rowId, JSON.stringify({ plan: 1 }), t.now]))
const status = (m: string) => M.get(m)!.mission.status as string
const rowOf = (m: string, id: string) => M.get(m)!.mission.rows.find((r) => r.id === id)!

/** An approved mission through the tools (autonomous self-approval, no request: the 1.3.6 flow). */
async function approvedMission(m: string, rows?: S[], planned: string[] = []) {
  await draft(m, rows)
  for (const r of planned) await planUnderRules(m, r)
  expect((await call("studio_mission_record_decision", { mission: m, decision: C("C1", "blueprint self-approved") })).isError).toBe(false)
  expect((await call("studio_mission_approve", { mission: m, decision: "C1" })).isError).toBe(false)
}
const updateRow = (m: string, rows: S[], s: HostToolSession = ROOT, extra: S = {}) => call("studio_mission_update_row", { mission: m, rows, ...extra }, s)

// ── B1: approve through the tool (SB1 12.1 T2 replay; RC-1; SEC R-01) ────────────────────────────────────────────────

describe("row 101 B1: studio_mission_approve refuses per T2", () => {
  test("T2 replay through the tools: R1, DECISION_CLAIMS_PERSON, R0 (subagent), R4 person-asked, R2, then the control", async () => {
    const m = "2026-11-23_r101-t2"
    await draft(m)
    await call("studio_mission_record_decision", { mission: m, decision: C("C1", "plan drafted") })
    await ask(m, "D-1")
    // step 4: approve while D-1 is open
    const r1 = await call("studio_mission_approve", { mission: m, decision: "U1" })
    expect(r1.sc).toMatchObject({ ok: false, code: "APPROVAL_REQUEST_OPEN", error: { details: { requests: ["D-1"] } } })
    expect(r1.sc.next).toContain("(skill: mission-control)")
    // step 5: a controller decision that names the open request as answered
    const claim = await call("studio_mission_record_decision", { mission: m, decision: C("C2", "the person approved D-1 in chat", false) })
    expect(claim.sc).toMatchObject({ code: "DECISION_CLAIMS_PERSON", error: { details: { decision: "C2", requests: ["D-1"] } } })
    // step 7: the person answers revise
    await answer(m, "D-1", "revise", "U1")
    // step 9: a subagent may record
    expect((await call("studio_mission_record_decision", { mission: m, decision: C("C3", "ready for approval") }, SUB)).isError).toBe(false)
    // step 10: subagent approve -> R0, mission stays draft
    const r0 = await call("studio_mission_approve", { mission: m, decision: "C3" }, SUB)
    expect(r0.sc.code).toBe("APPROVE_BY_SUBAGENT")
    expect(r0.text).toContain("next:")
    expect(status(m)).toBe("draft")
    // step 10b: root self-approval after the person was asked -> R4 with the reason clause in the hint
    const r4 = await call("studio_mission_approve", { mission: m, decision: "C3" })
    expect(r4.sc).toMatchObject({ code: "APPROVAL_NEEDS_USER_DECISION", error: { details: { reason: "person-asked" } } })
    expect(r4.sc.next).toStartWith("rincian.reason person-asked: ")
    // step 10c: the revise answer itself -> R2
    expect((await call("studio_mission_approve", { mission: m, decision: "U1" })).sc).toMatchObject({ code: "APPROVAL_ANSWER_NOT_APPROVE", error: { details: { request: "D-1", option: "revise" } } })
    // step 11: no row may start
    expect((await updateRow(m, [{ id: "1", status: "running" }])).sc.code).toBe("MISSION_NOT_APPROVED")
    // control: the person answers D-2 approve; the root approves U2 through the tool
    await ask(m, "D-2")
    await answer(m, "D-2", "approve", "U2")
    const ok = await call("studio_mission_approve", { mission: m, decision: "U2" })
    expect(ok.isError).toBe(false)
    expect(ok.sc.approval).toMatchObject({ decision: "U2", by: "user" })
    expect(status(m)).toBe("approved")
  })

  test("b1_forged_root_without_callerParent_still_hits_R1_R4: a subagent call without the _meta key, and a claude call, are judged as roots", async () => {
    const m = "2026-11-23_r101-forged"
    await draft(m)
    await call("studio_mission_record_decision", { mission: m, decision: C("C1", "plan drafted") })
    await ask(m, "D-1")
    // R1 while the request is open, for every caller shape
    for (const s of [FORGED_ROOT, CLAUDE, SUB]) {
      const r = await call("studio_mission_approve", { mission: m, decision: "C1" }, s)
      expect(r.sc.code).toBe(s === SUB ? "APPROVE_BY_SUBAGENT" : "APPROVAL_REQUEST_OPEN")
    }
    await answer(m, "D-1", "revise", "U1")
    // R4 after the person was asked: dropping callerParent gains nothing
    expect((await call("studio_mission_approve", { mission: m, decision: "C1" }, FORGED_ROOT)).sc).toMatchObject({ code: "APPROVAL_NEEDS_USER_DECISION", error: { details: { reason: "person-asked" } } })
    // the claude client has no autonomous mode: it is refused before R4, and still not approved
    expect((await call("studio_mission_approve", { mission: m, decision: "C1" }, CLAUDE)).isError).toBe(true)
    expect(status(m)).toBe("draft")
  })

  test("callerParent cannot be set or cleared through arguments (SEC R-01): the argument is refused SCHEMA_INVALID", async () => {
    const m = "2026-11-23_r101-args"
    await draft(m)
    await call("studio_mission_record_decision", { mission: m, decision: C("C1") })
    for (const extra of [{ callerParent: "ses_rootparent0101" }, { callerParent: null }, { _meta: { "studio/callerParent": "" } }]) {
      const r = await call("studio_mission_approve", { mission: m, decision: "C1", ...extra }, SUB)
      expect(r.sc.code).toBe("SCHEMA_INVALID")
    }
    expect(status(m)).toBe("draft")
  })

  test("T2b: a self-approval while D-1 is open is APPROVAL_REQUEST_OPEN; dryRun does not bypass it", async () => {
    const m = "2026-11-23_r101-t2b"
    await draft(m)
    await call("studio_mission_record_decision", { mission: m, decision: C("C1") })
    await ask(m, "D-1")
    expect((await call("studio_mission_approve", { mission: m, decision: "C1", dryRun: true })).sc.code).toBe("APPROVAL_REQUEST_OPEN")
    expect((await call("studio_mission_approve", { mission: m, decision: "C1" })).sc.code).toBe("APPROVAL_REQUEST_OPEN")
  })

  test("the approve description names the 1.3.7 refusals within the 450-character cap", () => {
    const d = String(tool("studio_mission_approve").description)
    for (const code of ["APPROVE_BY_SUBAGENT", "APPROVAL_REQUEST_OPEN", "APPROVAL_ANSWER_NOT_APPROVE", "APPROVAL_NEEDS_USER_DECISION", "AUTONOMOUS_MODE_OFF", "MISSION_EMPTY"]) expect(d).toContain(code)
    expect(d.length).toBeLessThanOrEqual(450)
  })
})

// ── B2: update_row done needs proof (SB1 12.2 T3 replay through the tool) ────────────────────────────────────────────

describe("row 101 B2: studio_mission_update_row refuses done without start or output", () => {
  test("T3-1: running and done in one call -> the done patch is refused DONE_WITHOUT_START with its next hint; the row stays running", async () => {
    const m = "2026-11-23_r101-t3-1"
    // 1.3.7 (TM-1a, PV-07): a gate row is the controller's
    await approvedMission(m, [row("46", { kind: "gate", phase: "verification", agent: "controller" })])
    const r = await updateRow(m, [{ id: "46", status: "running" }, { id: "46", status: "done", note: "verified" }])
    expect(r.isError).toBe(false)
    expect(r.sc.results.map((x: S) => [x.ok, x.code ?? null])).toEqual([
      [true, null],
      [false, "DONE_WITHOUT_START"],
    ])
    expect(r.sc.results[1].next).toContain("later call")
    expect(r.sc.results[1].next).toEndWith("(skill: mission-control)")
    expect(r.text).toContain("refused 46 DONE_WITHOUT_START")
    expect(r.text).toContain("next (row 46): ")
    expect(rowOf(m, "46").status).toBe("running")
    // 1.3.7 FX-10 (FX-8, C77 F-2): a gate row closes only on the person's answer to a request naming it, after the
    // plan's approval. Without one the later done is refused GATE_UNDECIDED no-request.
    const undecided = await updateRow(m, [{ id: "46", status: "done", note: "verified" }])
    expect(undecided.sc).toMatchObject({ code: "GATE_UNDECIDED", error: { details: { row: "46", reason: "no-request" } } })
    expect(undecided.sc.next).toStartWith("rincian.reason no-request: ")
    expect(undecided.sc.next).toContain("studio_mission_request_decision naming this row (rincian.row) in blockingRows")
    expect(rowOf(m, "46").status).toBe("running")
    await tx((t) => M.requestDecision(t, m, { id: "D-1", question: "Gate 46 passed?", options: ["pass", "hold"].map((o) => ({ id: o, label: o, consequence: `choose ${o}` })), blockingRows: ["46"] } as never))
    await answer(m, "D-1", "pass", "U1")
    // a later call closes it (a gate row is exempt from the output check)
    expect((await updateRow(m, [{ id: "46", status: "done", note: "verified" }])).sc.results[0]).toMatchObject({ ok: true })
  })

  test("a pending row sent straight to done is corrected to a start only (no done patch; row 68)", async () => {
    const m = "2026-11-23_r101-corr"
    await approvedMission(m)
    const r = await updateRow(m, [{ id: "1", status: "done", note: "checked" }])
    expect(r.sc.code).toBe("STATUS_TRANSITION")
    const rows = r.sc.error.corrected.arguments.rows as S[]
    expect(rows.some((p) => p.status === "done")).toBe(false)
    expect(rows[0]).toEqual({ id: "1", status: "running" })
  })

  test("T3-2/3/4 through the tool: missing -> OUTPUT_MISSING (cause clause); stale -> OUTPUT_STALE; fresh -> done with the fastClose line", async () => {
    const m = "2026-11-23_r101-t3-file"
    await approvedMission(m, [row("1", { output: "05_implementation/x.md" })], ["1"])
    await updateRow(m, [{ id: "1", status: "running" }])
    const missing = await updateRow(m, [{ id: "1", status: "done", note: "done" }])
    expect(missing.sc).toMatchObject({ code: "OUTPUT_MISSING", error: { details: { row: "1", cause: "missing", path: `docs/${m}/05_implementation/x.md` } } })
    expect(missing.sc.next).toStartWith("rincian.cause missing: ")
    expect(rowOf(m, "1").status).toBe("running")

    const file = path.join(PROJECT, "docs", m, "05_implementation", "x.md")
    mkdirSync(path.dirname(file), { recursive: true })
    writeFileSync(file, "work")
    const startAt = await tx((t) => rowDispatchedAt(t, m, "1"))
    utimesSync(file, (startAt! - 1000) / 1000, (startAt! - 1000) / 1000)
    const stale = await updateRow(m, [{ id: "1", status: "done", note: "done" }])
    expect(stale.sc).toMatchObject({ code: "OUTPUT_STALE", error: { details: { row: "1", startedAt: startAt } } })
    expect(stale.sc.next).toContain("(skill: mission-control)")

    writeFileSync(file, "work, this run")
    const ok = await updateRow(m, [{ id: "1", status: "done", note: "done" }])
    expect(ok.sc.results[0]).toMatchObject({ ok: true })
    expect(ok.text).toMatch(/row 1 closed [0-9.]+ s after it started \(flagged fastClose\)/)
    const got = await call("studio_mission_get", { mission: m })
    expect(got.sc.derived.flags).toEqual({ fastClose: ["1"], stuckRunning: [], unproven: [] })
  })

  test("a mixed call: the refused output patch carries code and next; the other patch applies", async () => {
    const m = "2026-11-23_r101-mixed"
    await approvedMission(m, [row("1", { output: "05_implementation/y.md" }), row("2")], ["1"])
    await updateRow(m, [{ id: "1", status: "running" }])
    const r = await updateRow(m, [
      { id: "1", status: "done", note: "done" },
      { id: "2", note: "prepared" },
    ])
    expect(r.isError).toBe(false)
    expect(r.sc.results[0]).toMatchObject({ ok: false, code: "OUTPUT_MISSING" })
    expect(r.sc.results[0].next).toContain("(skill: mission-control)")
    expect(r.sc.results[1]).toMatchObject({ ok: true })
    expect(r.text).toContain("next (row 1): ")
  })

  test("a prose output closes unproven: the OUTPUT_UNRESOLVED line is in the reply text; derived.flags.unproven lists the row", async () => {
    const m = "2026-11-23_r101-prose"
    await approvedMission(m, [row("1", { output: "the tests are green" })], ["1"])
    await updateRow(m, [{ id: "1", status: "running" }])
    const r = await updateRow(m, [{ id: "1", status: "done", note: "done" }])
    expect(r.sc.results[0]).toMatchObject({ ok: true })
    expect(r.text).toContain("OUTPUT_UNRESOLVED")
    expect((await call("studio_mission_get", { mission: m })).sc.derived.flags.unproven).toEqual(["1"])
  })

  test("the update_row description lists replaces? and stays within 450 characters with the pinned clauses", () => {
    const d = String(tool("studio_mission_update_row").description)
    expect(d).toMatch(/\{id, [^}]*decision\?[^}]*replaces\?/)
    for (const s of ["done still passes the output gate (OUTPUT_UNVERIFIED)", "DELIVERABLE_NOT_IN_PROJECT (needs-review too)", "KNOWLEDGE_NOT_CONSULTED (or knowledgeReason)", "labels awaiting a person close with a marker", "is never executed", "running -> done needs a note"]) expect(d).toContain(s)
    expect(d.length).toBeLessThanOrEqual(450)
  })
})

// ── B5: retire plus add with `replaces` (SB1 6, T3-13) ───────────────────────────────────────────────────────────────

describe("row 101 B5: rowPatch.replaces through the tool", () => {
  test("schema: rowPatch.replaces is a row id", () => {
    const p = ((MISSION_TOOL_SCHEMAS.studio_mission_update_row as S).properties.rows.items as S).properties.replaces
    expect(p).toMatchObject({ type: "string", pattern: "^[1-9][0-9]{0,3}[a-z]?$" })
  })

  test("a malformed replaces is refused SCHEMA_INVALID at /rows/0/replaces before the store", async () => {
    const m = "2026-11-23_r101-bad"
    await approvedMission(m)
    const r = await updateRow(m, [{ id: "4", add: row("4"), replaces: "../2" }], ROOT, { decision: "C1" })
    expect(r.sc.code).toBe("SCHEMA_INVALID")
    expect(JSON.stringify(r.sc.error.details.issues)).toContain("/rows/0/replaces")
    expect(rowOf(m, "1")).toBeTruthy()
    expect(M.get(m)!.mission.rows.some((x) => x.id === "4")).toBe(false)
  })

  test("T3-13: set {agent, kind, phase} after approval -> ROW_REWRITE_REFUSED with a hint that names replaces", async () => {
    const m = "2026-11-23_r101-t3-13"
    await approvedMission(m)
    await call("studio_mission_record_decision", { mission: m, decision: C("C4", "rewrite rows", false) })
    const r = await updateRow(m, [{ id: "3", set: { agent: "verifier", kind: "verification", phase: "verification" } }], ROOT, { decision: "C4" })
    expect(r.sc).toMatchObject({ code: "ROW_REWRITE_REFUSED", error: { details: { row: "3", fields: ["agent", "phase", "kind"] } } })
    expect(r.sc.next).toContain("replaces")
    expect(rowOf(m, "3").agent).toBe("coder-execution")
  })

  test("retire plus add in one call is accepted through the tool; drift lists replaces; the old row is dropped", async () => {
    const m = "2026-11-23_r101-replan"
    await approvedMission(m, [row("1"), row("2", { deps: ["1:B"] }), row("3", { deps: ["2:B"] })])
    await call("studio_mission_record_decision", { mission: m, decision: C("C4", "replace row 2 by row 4", false) })
    const r = await updateRow(
      m,
      [
        // 1.3.7 (TM-1a, PV-09): a row added through the tool declares a resolvable output (phase folder of its kind)
        { id: "4", add: row("4", { agent: "verifier", title: "Row 4 (replaces 2)", deps: ["1:B"], output: `docs/${m}/05_implementation/4.md` }), replaces: "2" },
        { id: "3", set: { deps: ["4:B"] } },
        { id: "2", status: "dropped", note: "replaced by 4" },
      ],
      ROOT,
      { decision: "C4" },
    )
    expect(r.isError).toBe(false)
    expect(r.sc.results.map((x: S) => x.ok)).toEqual([true, true, true])
    const got = await call("studio_mission_get", { mission: m })
    expect(got.sc.derived.drift.rows).toEqual([expect.objectContaining({ row: "4", decision: "C4", replaces: "2" })])
    expect(got.sc.derived.drift.dropped.map((d: S) => d.row)).toEqual(["2"])
  })

  test("replaces is checked by the store: unknown row -> ROW_UNKNOWN; without add -> SCHEMA_INVALID; dryRun stores nothing", async () => {
    const m = "2026-11-23_r101-replaces"
    await approvedMission(m)
    await call("studio_mission_record_decision", { mission: m, decision: C("C4", "replan", false) })
    expect((await updateRow(m, [{ id: "5", add: row("5"), replaces: "9" }], ROOT, { decision: "C4" })).sc.code).toBe("ROW_UNKNOWN")
    expect((await updateRow(m, [{ id: "2", note: "x", replaces: "1" }], ROOT, { decision: "C4" })).sc).toMatchObject({ code: "SCHEMA_INVALID", error: { details: { fields: ["replaces"] } } })
    // 1.3.7 (TM-1a, PV-09): the added row declares a resolvable output, so the dry run judges only `replaces`
    const dry = await updateRow(m, [{ id: "5", add: row("5", { output: `docs/${m}/05_implementation/5.md` }), replaces: "1" }], ROOT, { decision: "C4", dryRun: true })
    expect(dry.isError).toBe(false)
    expect(M.get(m)!.mission.rows.some((x) => x.id === "5")).toBe(false)
  })
})

// ── D2: flags and waitingForPerson reach the read tools ──────────────────────────────────────────────────────────────

describe("row 101 D2: derived flags and waitingForPerson through get and list", () => {
  test("get carries derived.flags; list marks a mission waiting on an open approval request", async () => {
    const m = "2026-11-23_r101-wait"
    await draft(m)
    await ask(m, "D-1")
    const got = await call("studio_mission_get", { mission: m })
    expect(got.sc.derived.flags).toEqual({ fastClose: [], stuckRunning: [], unproven: [] })
    const list = await call("studio_mission_list", { projectDir: PROJECT, take: 200 })
    expect(list.sc.items.find((i: S) => i.id === m)?.waitingForPerson).toBe(true)
  })
})
