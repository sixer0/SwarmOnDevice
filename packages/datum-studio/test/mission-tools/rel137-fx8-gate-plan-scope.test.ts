// 1.3.7 FX-8 (decision C77; verification/01_verification.md row 120 F-2, F-3, F-4, L-1, L-2), driven through the REAL
// MissionStore of a SqliteStudioStore on a scratch store under the OS temp dir:
// - F-2: a gate row closes done only on the person's answer to a request naming it in blockingRows (card or chat with a
//   verified quote, any option id); no request, an open request or a controller answer -> GATE_UNDECIDED;
// - F-3: plan warnings of a multi-row update_row add are judged once over the stored plan (equal to a replay of
//   planIssues over the stored rows), not patch by patch;
// - F-4: one open scope request (option scope-accept) per mission; a second needs supersedes -> SCOPE_OPEN;
// - L-1: the defaults sentence names the agent really filled (controller for a gate row);
// - L-2: the skill's combined "narrative then figure per id" row is not a figure row for PV-03.
// Negatives first (R-17): each refusal is asserted before the path that passes.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { GATE_UNDECIDED_REASONS, STORE_ERROR_CODES, STORE_ERROR_CODES_1_3_7, StoreError } from "../../src/store/errors.ts"
import type { StoreTx } from "../../src/store/types.ts"
import type { MissionWriteOptions, RowPatch } from "../../src/store/mission/types.ts"
import { BUILTIN_MISSION_TYPES } from "../../src/store/mission/builtin-types.ts"
import { planIssues, planWarnings, type PlanRow } from "../../src/store/mission/plan-validate.ts"
import { isScopeRequest } from "../../src/store/mission/decision-sync.ts"
import { AGENT_DEFAULT, defaultsSentence, fillMissionDefaults, type MissionTypeLookup } from "../../src/mcp-host/mission/row-defaults.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-fx8-"))
const PROJECT = path.join(RUN, "project")
mkdirSync(PROJECT, { recursive: true })

const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: () => Date.now() })
afterAll(async () => {
  await store.close()
})
const M = store.missions

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ROOT: MissionWriteOptions = { autonomousMode: true }
const PERSON: MissionWriteOptions = { attested: true }
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))

const row = (id: string, o: S = {}) => ({
  id,
  phase: "implementation",
  kind: "implementation",
  title: `Baris ${id}`,
  agent: "coder-execution",
  model: { tier: "thinker" },
  deps: [],
  size: "S",
  status: "pending",
  output: `05_implementation/${id}.md`,
  verification: "tests pass",
  ownership: { text: `area ${id}` },
  ...o,
})
const gate = (id: string, o: S = {}) => row(id, { phase: "verification", kind: "gate", agent: "controller", title: `Gerbang ${id}`, output: "keputusan orang tercatat", ...o })
const C = (id: string, text = "controller note") => ({ id, by: "controller" as const, date: "2026-11-24", text, autonomous: true as const })

const create = (id: string, rows: S[], type = "feature-release") =>
  tx((t) => M.create(t, { id, title: `Mission ${id}`, type, owner: "controller", project: { dir: PROJECT }, rows } as never, ROOT))
const patch = (m: string, patches: RowPatch[], opts: MissionWriteOptions = ROOT) => tx((t) => M.updateRows(t, m, patches, {}, opts))
const ask = (m: string, id: string, options: string[], blockingRows: string[] = [], extra: S = {}) =>
  tx((t) => M.requestDecision(t, m, { id, question: `Question ${id}?`, options: options.map((o) => ({ id: o, label: o, consequence: `choose ${o}` })), ...(blockingRows.length > 0 ? { blockingRows } : {}), ...extra } as never, ROOT))
const cardAnswer = (m: string, req: string, option: string, decisionId: string) => tx((t) => M.answerDecision(t, m, req, { option, by: "user", decisionId, via: "swarm", attested: true }, PERSON))
const controllerAnswer = (m: string, req: string, option: string, decisionId: string) => tx((t) => M.answerDecision(t, m, req, { option, by: "controller", decisionId, text: "controller chose" } as never, ROOT))
const chatAnswer = (m: string, req: string, option: string, quote: string, messageID: string) =>
  tx((t) => M.answerDecisionFromChat(t, m, req, { option, quote, messageID, messageTime: Date.now() + 60_000 }, ROOT))
const rowOf = (m: string, id: string) => M.get(m)!.mission.rows.find((r) => r.id === id)!

async function outcome<T>(p: Promise<T>): Promise<{ code: string; details: S; value?: T }> {
  try {
    return { code: "ok", details: {}, value: await p }
  } catch (e) {
    if (e instanceof StoreError) return { code: e.code, details: (e.details ?? {}) as S }
    throw e
  }
}
/** The result of the one patch of a single-patch update_row (a lone refused patch throws its error). */
async function done(m: string, id: string, note = "gate checked"): Promise<{ code: string; details: S }> {
  const r = await outcome(patch(m, [{ id, status: "done", note }]))
  return r.code === "ok" ? { code: (r.value as S).results[0].ok ? "ok" : (r.value as S).results[0].code, details: (r.value as S).results[0].details ?? {} } : r
}

/** An approved, running mission whose gate row(s) are running (autonomous self-approval: the 1.3.6 flow). */
async function runningGates(m: string, gates: string[]) {
  await create(m, gates.map((g) => gate(g)))
  await tx((t) => M.recordDecision(t, m, C("C1", "blueprint self-approved") as never, ROOT))
  expect((await outcome(tx((t) => M.approve(t, m, "C1", ROOT)))).code).toBe("ok")
  await patch(m, gates.map((g) => ({ id: g, status: "running" })))
}

// ── F-2: a gate closes only on the person's answer ─────────────────────────────────────────────────────────────────

describe("FX-8 F-2: GATE_UNDECIDED", () => {
  test("new store code, outside the 17-code register pin; reason tokens", () => {
    expect((STORE_ERROR_CODES as readonly string[]).filter((c) => c === "GATE_UNDECIDED")).toHaveLength(1)
    expect((STORE_ERROR_CODES as readonly string[]).filter((c) => c === "SCOPE_OPEN")).toHaveLength(1)
    expect(STORE_ERROR_CODES_1_3_7 as readonly string[]).not.toContain("GATE_UNDECIDED")
    expect([...GATE_UNDECIDED_REASONS]).toEqual(["no-request", "request-open", "not-answered-by-person"])
  })

  test("gate probe (b): a running gate with no request is refused no-request and stays running", async () => {
    const m = "2026-11-24_fx8-gate-none"
    await runningGates(m, ["3"])
    const r = await done(m, "3", "design gate passed")
    expect(r).toMatchObject({ code: "GATE_UNDECIDED", details: { row: "3", reason: "no-request", requests: [] } })
    expect(String(r.details.fix)).toContain("studio_mission_request_decision")
    expect(rowOf(m, "3").status).toBe("running")
  })

  test("gate probe (a'): done while the request naming the gate is open is refused request-open", async () => {
    const m = "2026-11-24_fx8-gate-open"
    await runningGates(m, ["2"])
    await ask(m, "D-1", ["approve-design", "revise"], ["2"])
    expect(await done(m, "2")).toMatchObject({ code: "GATE_UNDECIDED", details: { reason: "request-open", requests: ["D-1"] } })
    expect(rowOf(m, "2").status).toBe("running")
  })

  test("a controller (agent) answer never counts: not-answered-by-person", async () => {
    const m = "2026-11-24_fx8-gate-ctl"
    await runningGates(m, ["2"])
    await ask(m, "D-1", ["approve-design", "revise"], ["2"])
    expect((await outcome(controllerAnswer(m, "D-1", "approve-design", "C2"))).code).toBe("ok")
    expect(await done(m, "2")).toMatchObject({ code: "GATE_UNDECIDED", details: { reason: "not-answered-by-person", requests: ["D-1"] } })
    expect(rowOf(m, "2").status).toBe("running")
  })

  test("row 120 walk: the person's plan approval (request listing every row) does not pass the gate", async () => {
    const m = "2026-11-24_fx8-gate-approval"
    await create(m, [gate("2")])
    await ask(m, "D-1", ["approve", "revise"], ["2"])
    await cardAnswer(m, "D-1", "approve", "U1")
    expect((await outcome(tx((t) => M.approve(t, m, "U1", ROOT)))).code).toBe("ok")
    await patch(m, [{ id: "2", status: "running" }])
    expect(await done(m, "2")).toMatchObject({ code: "GATE_UNDECIDED", details: { reason: "not-answered-by-person", requests: ["D-1"] } })
    await ask(m, "D-2", ["looks-good", "revise"], ["2"])
    await cardAnswer(m, "D-2", "looks-good", "U2")
    expect(await done(m, "2")).toMatchObject({ code: "ok" })
  })

  test("the person's card answer closes the gate, whatever the option id (revise counts)", async () => {
    const m = "2026-11-24_fx8-gate-card"
    await runningGates(m, ["2"])
    await ask(m, "D-1", ["approve-design", "revise"], ["2"])
    expect((await outcome(cardAnswer(m, "D-1", "revise", "U1"))).code).toBe("ok")
    expect(await done(m, "2")).toMatchObject({ code: "ok" })
    expect(rowOf(m, "2").status).toBe("done")
  })

  test("a newer open request after the person's answer holds the gate again (the person's newest word is pending)", async () => {
    const m = "2026-11-24_fx8-gate-newer"
    await runningGates(m, ["2"])
    await ask(m, "D-1", ["looks-good", "revise"], ["2"])
    await cardAnswer(m, "D-1", "looks-good", "U1")
    await ask(m, "D-2", ["looks-good", "revise"], ["2"])
    expect(await done(m, "2")).toMatchObject({ code: "GATE_UNDECIDED", details: { reason: "request-open", requests: ["D-2"] } })
  })

  test("chat with a verified quote (B8) counts for a non-approve option; an approve option from chat stays refused gate-by-chat", async () => {
    const m = "2026-11-24_fx8-gate-chat"
    await runningGates(m, ["2", "3"])
    // SEC R-04b unchanged: approve* on a request blocking a gate is the card's
    await ask(m, "D-1", ["approve-design", "revise"], ["2"])
    expect(await outcome(chatAnswer(m, "D-1", "approve-design", "desain sudah oke, lanjut ya", "msg_fx8_0001"))).toMatchObject({ code: "CHAT_ANSWER_REFUSED", details: { reason: "gate-by-chat" } })
    expect(await done(m, "2")).toMatchObject({ code: "GATE_UNDECIDED", details: { reason: "request-open" } })
    // any other option id, linked from chat with the person's words, is the person's answer
    await ask(m, "D-2", ["looks-good", "revise"], ["3"])
    expect((await outcome(chatAnswer(m, "D-2", "looks-good", "looks-good, desainnya sudah cocok", "msg_fx8_0002"))).code).toBe("ok")
    expect(await done(m, "3")).toMatchObject({ code: "ok" })
  })

  test("a gate row planned before 1.3.7 (no detail.plan on its newest row-add) is not judged (back-compat line of B2)", async () => {
    const m = "2026-11-24_fx8-gate-136"
    await runningGates(m, ["2"])
    await tx((t) => t.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, to_status, detail, time_created) VALUES (?, '2', 'swarm', 'row-add', 'pending', NULL, ?)", [m, t.now]))
    expect(await done(m, "2")).toMatchObject({ code: "ok" })
  })

  test("a non-gate row is not touched by the rule", async () => {
    const m = "2026-11-24_fx8-gate-other"
    await create(m, [row("1", { kind: "review", phase: "verification", agent: "verifier", title: "Baris 1", output: "keputusan" })])
    await tx((t) => M.recordDecision(t, m, C("C1") as never, ROOT))
    await tx((t) => M.approve(t, m, "C1", ROOT))
    await patch(m, [{ id: "1", status: "running" }])
    expect((await done(m, "1")).code).not.toBe("GATE_UNDECIDED")
  })
})

// ── F-3: plan warnings judged once over the stored plan ─────────────────────────────────────────────────────────────

describe("FX-8 F-3: update_row add is judged once after all patches", () => {
  test("a multi-row add warns exactly what a replay of planIssues over the stored plan warns", async () => {
    const m = "2026-11-24_fx8-pv-once"
    await create(m, [])
    // X: research row nothing ever collects (real PV-01, missed patch by patch: when X was added, research was the last phase)
    // I: implementation row collected by the gate added after it (false PV-01 patch by patch)
    const rows = [
      row("1", { phase: "research", kind: "research", agent: "researcher", title: "Baris X", output: "02_research/x.md" }),
      row("2", { phase: "research", kind: "research", agent: "researcher", title: "Baris A", output: "02_research/a.md" }),
      row("3", { deps: ["2:B"] }),
      gate("4", { deps: ["3:B"] }),
    ]
    const r = await patch(m, rows.map((add) => ({ id: add.id, add }) as RowPatch))
    const pv01 = (r.planWarnings ?? []).filter((w) => w.rule === "PV-01").map((w) => w.rows)
    expect(pv01).toEqual([["1"]])
    // replay over the stored plan (verification/row120_evidence/pv.ts method)
    const got = M.get(m)!.mission
    const type = BUILTIN_MISSION_TYPES.find((t) => t.id === "feature-release")!
    const stored: PlanRow[] = got.rows.map((x) => ({ id: x.id, phase: x.phase, kind: x.kind, title: x.title, agent: x.agent, output: x.output, status: x.status, model: x.model, ...(x.ownership ? { ownership: x.ownership } : {}) }))
    const deps = got.rows.flatMap((x) => x.deps.map((d) => ({ row: x.id, dep: d.split(":")[0]!, kind: (d.split(":")[1] ?? "B") as "B" | "C" })))
    const replay = planWarnings(planIssues({ type, mission: { id: m, projectDir: PROJECT }, rows: stored, deps, subject: new Set(["1", "2", "3", "4"]), defaulted: new Set(["1", "2", "3", "4"]), mode: "add" }))
    expect((r.planWarnings ?? []).map((w) => [w.rule, w.rows])).toEqual(replay.map((w) => [w.rule, w.rows]))
  })

  test("a refused add still refuses only its own patch; the others are judged once", async () => {
    const m = "2026-11-24_fx8-pv-refuse"
    await create(m, [])
    const r = await patch(m, [
      { id: "1", add: row("1") },
      { id: "2", add: gate("2", { agent: "planner", deps: ["1:B"] }) }, // PV-07 refuses this patch alone
      { id: "3", add: gate("3", { deps: ["1:B"] }) },
    ] as RowPatch[])
    expect(r.results.map((x) => [x.id, x.ok, x.code ?? null])).toEqual([
      ["1", true, null],
      ["2", false, "PLAN_INVALID"],
      ["3", true, null],
    ])
    expect((r.planWarnings ?? []).filter((w) => w.rule === "PV-01")).toEqual([])
  })
})

// ── F-4: one open scope request ─────────────────────────────────────────────────────────────────────────────────────

describe("FX-8 F-4: SCOPE_OPEN", () => {
  test("a scope request is one that offers scope-accept", () => {
    expect(isScopeRequest({ options: [{ id: "scope-accept", label: "a", consequence: "c" }, { id: "scope-revise", label: "r", consequence: "c" }] } as never)).toBe(true)
    expect(isScopeRequest({ options: [{ id: "approve", label: "a", consequence: "c" }, { id: "revise", label: "r", consequence: "c" }] } as never)).toBe(false)
  })

  test("row 120 F-4 reproduction: a second scope request without supersedes is refused; with supersedes it replaces the first", async () => {
    const m = "2026-11-24_fx8-scope"
    await create(m, [])
    expect((await outcome(ask(m, "D-1", ["scope-accept", "scope-revise"]))).code).toBe("ok")
    expect(await outcome(ask(m, "D-2", ["scope-accept", "scope-revise"]))).toMatchObject({ code: "SCOPE_OPEN", details: { request: "D-2", open: ["D-1"], fix: "supersedes" } })
    // a plain non-scope request beside it is not affected
    expect((await outcome(ask(m, "D-3", ["a", "b"]))).code).toBe("ok")
    expect((await outcome(ask(m, "D-2", ["scope-accept", "scope-revise"], [], { supersedes: ["D-1"] }))).code).toBe("ok")
    const st = Object.fromEntries(M.listDecisionRequests(m).map((q) => [q.id, q.status]))
    expect(st).toMatchObject({ "D-1": "withdrawn", "D-2": "open", "D-3": "open" })
    // once the person answers, a new scope question may be asked
    await cardAnswer(m, "D-2", "scope-revise", "U1")
    expect((await outcome(ask(m, "D-4", ["scope-accept", "scope-revise"]))).code).toBe("ok")
  })
})

// ── L-1 / L-2 ───────────────────────────────────────────────────────────────────────────────────────────────────────

describe("FX-8 L-1: the defaults sentence names the agent filled", () => {
  const lookup: MissionTypeLookup = { type: (id) => BUILTIN_MISSION_TYPES.find((t) => t.id === id) ?? null, typeOfMission: () => null }
  test("a gate row is named controller, another row general; data.defaulted keeps its shape", () => {
    const args = { mission: { id: "2026-11-24_l1", title: "L1", type: "feature-release", rows: [{ title: "Design gate", kind: "gate" }, { title: "Baris 2" }] } }
    const filled = fillMissionDefaults("studio_mission_create", args, lookup)
    expect((args.mission.rows[0] as S).agent).toBe("controller")
    const text = defaultsSentence(filled)!
    expect(text).toContain(`row 1: id, phase, agent "controller", model`)
    expect(text).toContain(`row 2: id, phase, kind, agent "${AGENT_DEFAULT}", model`)
    expect(text).not.toMatch(/row 1: [^;]*agent "general"/)
    expect(Object.keys(filled.rows[0]!)).toEqual(["row", "fields"])
  })
})

describe("FX-8 L-2: the skill's own row wording", () => {
  const type = BUILTIN_MISSION_TYPES.find((t) => t.id === "design")!
  const pr = (id: string, kind: PlanRow["kind"], title: string, agent: string): PlanRow => ({ id, phase: "lld", kind, title, agent, output: `docs/m/05_implementation/${id}.md`, status: "pending", model: { tier: "inherit" }, ownership: { text: "x" } })
  const rulesFor = (rows: PlanRow[]) => planIssues({ type, mission: { id: "m", projectDir: PROJECT }, rows, deps: [], subject: new Set(rows.map((r) => r.id)), defaulted: new Set(), mode: "add" }).map((i) => [i.rule, i.rows])
  test("PV-03: the combined 'narrative then figure per id' fan-out row is not a figure row; a figure-only row still is", () => {
    expect(rulesFor([pr("22", "draft", "document-writer: narrative then figure per id (fan-out)", "document-writer")]).filter(([r]) => r === "PV-03")).toEqual([])
    expect(rulesFor([pr("23", "draft", "document-writer: figure per id (fan-out)", "document-writer")]).filter(([r]) => r === "PV-03")).toEqual([["PV-03", ["23"]]])
  })
  test("PV-06: 'task-architect: refine the breakdown' passes with the agent the skill names (architect-roles: agent architect); planner still warns", () => {
    expect(rulesFor([pr("13", "synthesis", "task-architect: refine the breakdown", "architect")]).filter(([r]) => r === "PV-06")).toEqual([])
    expect(rulesFor([pr("13", "synthesis", "task-architect: refine the breakdown", "planner")]).filter(([r]) => r === "PV-06")).toEqual([["PV-06", ["13"]]])
  })
})
