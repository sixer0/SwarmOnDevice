// 1.3.7 row 100 (store wiring 3 of 4): A5 plan validation (row 51), A4 fan-out children (row 52) and the B6 lease
// (row 59) driven through the REAL MissionStore of a SqliteStudioStore (create, updateRows add/set, applyChildren,
// get, closeChecks). The module tests of rows 51, 52 and 59 test each rule at its own seam; this file proves the store
// calls them on create and add_row, in the right place, with the right subject (spec B1 2.1, 7, 9; REC 1.3, RC-5).
//
// Negatives first (R-17): the audit regressions D1/D2/D3/D5/O1/O2/O3 of
// docs/2026-11-23_swarm_1_3_7_plan/02_audit_enterprise_mission.md are refused or warned AT CREATE; the 41st child is
// refused; another root session gets MISSION_ID_TAKEN with the holder; a forged reuse writes nothing.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { StoreError } from "../../src/store/errors.ts"
import type { StoreTx } from "../../src/store/types.ts"
import type { MissionWriteOptions, RowPatch } from "../../src/store/mission/types.ts"
import { PLAN_RULES_VERSION } from "../../src/store/mission/plan-rules.ts"
import { missionTools } from "../../src/mcp-host/mission/mission-tools.ts"
import type { HostToolSession } from "../../src/mcp-host/tool-table.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-row100-"))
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
/** An MCP-shaped call: the defaults normaliser declares the outputs it filled (none here), so sent outputs are judged. */
const MCP: MissionWriteOptions = { ...ROOT, planDefaults: { outputs: [] } }
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))

/** A row that passes every PV rule on its own (own output file, ownership, thinker agent on thinker tier). */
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
const create = (id: string, type: string, rows: S[], opts: MissionWriteOptions = ROOT, extra: S = {}) =>
  tx((t) => M.create(t, { id, title: `Mission ${id}`, type, owner: "master-controller", project: { dir: PROJECT }, rows, ...extra } as never, opts))
const patch = (m: string, patches: RowPatch[], decision?: string, opts: MissionWriteOptions = ROOT) => tx((t) => M.updateRows(t, m, patches, decision ? { decision } : {}, opts))
const C = (id: string, text = "controller note") => ({ id, by: "controller" as const, date: "2026-11-23", text, autonomous: true as const })
const record = (m: string, d: S) => tx((t) => M.recordDecision(t, m, d as never, ROOT))

async function outcome<T>(p: Promise<T>): Promise<{ code: string; details: S; value?: T }> {
  try {
    return { code: "ok", details: {}, value: await p }
  } catch (e) {
    if (e instanceof StoreError) return { code: e.code, details: (e.details ?? {}) as S }
    throw e
  }
}
const rulesOf = (d: S) => (d.rules as Array<{ rule: string; rows: string[] }>).map((r) => [r.rule, r.rows])
const warnOf = (r: S | undefined, rule: string) => ((r?.planWarnings ?? []) as Array<{ rule: string; rows: string[] }>).filter((w) => w.rule === rule)
const eventCount = (m: string) => M.listEvents(m, { take: 1000 }).length
const rowAddDetails = (m: string) => M.listEvents(m, { take: 1000 }).filter((e) => e.verb === "row-add").map((e) => [e.row, e.detail])

// ── A5: refused at create (PV-02, PV-07, PV-08, PV-09) ───────────────────────────────────────────────────────────

describe("A5 refusals at create: PLAN_INVALID, nothing stored", () => {
  test("D3: a synthesis row on :C deps (rev synthesis on contract deps) is refused PV-02", async () => {
    const m = "2026-11-23_r100-d3"
    const rows: S[] = [
      row("1", { phase: "identification", kind: "intake", title: "Intake" }),
      row("3", { phase: "analysis", kind: "research", agent: "researcher", title: "Riset 3" }),
      row("5", { phase: "analysis", kind: "research", agent: "researcher", title: "Riset 5" }),
      row("18", { phase: "hld", kind: "synthesis", title: "Outline final", deps: ["1:C", "3:C", "5:C"] }),
    ]
    const r = await outcome(create(m, "design", rows))
    expect(r.code).toBe("PLAN_INVALID")
    expect(rulesOf(r.details)).toEqual([
      ["PV-02", ["18"]],
      ["PV-02", ["18"]],
      ["PV-02", ["18"]],
    ])
    expect(M.get(m)).toBeNull()
    // the same plan with :B deps is stored
    rows[3] = { ...rows[3]!, deps: ["1:B", "3:B", "5:B"] }
    expect((await outcome(create(m, "design", rows))).code).toBe("ok")
  })

  test("O3: a person's gate run as planner on the worker tier is refused PV-07 + PV-08", async () => {
    const m = "2026-11-23_r100-o3"
    const r = await outcome(create(m, "feature-release", [row("1"), row("8", { kind: "gate", agent: "planner", model: { tier: "worker", reason: "x" }, output: "keputusan U<n> tercatat", deps: ["1:B"] })]))
    expect(r.code).toBe("PLAN_INVALID")
    expect(rulesOf(r.details)).toEqual([
      ["PV-07", ["8"]],
      ["PV-08", ["8"]],
    ])
    expect(M.get(m)).toBeNull()
  })

  test("PV-09: a sent prose output is refused; the same output defaulted by fillRow (planDefaults) only warns (OQ-10)", async () => {
    const m = "2026-11-23_r100-pv09"
    const rows = [row("1", { output: "revisi tambalan dokumen" })]
    const r = await outcome(create(m, "feature-release", rows, MCP))
    expect(r).toMatchObject({ code: "PLAN_INVALID", details: { rules: [{ rule: "PV-09", rows: ["1"] }] } })
    expect(M.get(m)).toBeNull()
    const ok = await outcome(create(m, "feature-release", rows, { ...ROOT, planDefaults: { outputs: ["1"] } }))
    expect(ok.code).toBe("ok")
    expect(warnOf(ok.value, "PV-09").map((w) => w.rows)).toEqual([["1"]])
  })

  test("D100-1: trusted code without planDefaults (no MCP defaults declared) gets the PV-09 warning, not PLAN_INVALID", async () => {
    const r = await create("2026-11-23_r100-pv09t", "feature-release", [row("1", { output: "revisi tambalan dokumen" })])
    expect(warnOf(r, "PV-09").map((w) => w.rows)).toEqual([["1"]])
  })

  test("more than 20 refusals: details.rules capped at 20 plus details.more", async () => {
    const rows = Array.from({ length: 23 }, (_, i) => row(String(i + 1), { output: "prosa saja" }))
    const r = await outcome(create("2026-11-23_r100-cap", "feature-release", rows, MCP))
    expect(r.code).toBe("PLAN_INVALID")
    expect(r.details.rules).toHaveLength(20)
    expect(r.details.more).toBe(3)
  })
})

// ── A5: warned at create (PV-01, PV-03, PV-05, PV-06, PV-10) ─────────────────────────────────────────────────────

describe("A5 warnings at create: stored, returned as planWarnings", () => {
  test("D1: a merge row without its group's deps warns PV-01 for the fragments", async () => {
    const m = "2026-11-23_r100-d1"
    const rows = [
      row("1", { phase: "identification", kind: "spec", title: "Spek" }),
      row("12", { phase: "hld", kind: "draft", agent: "document-writer", title: "Narasi fungsi 1" }),
      row("13", { phase: "hld", kind: "draft", agent: "document-writer", title: "Narasi fungsi 2" }),
      row("84", { phase: "hld", kind: "synthesis", agent: "document-writer", title: "Rakit A", deps: ["1:B"] }),
      row("87", { phase: "review", kind: "review", agent: "verifier", title: "Tinjau", deps: ["84:B"] }),
    ]
    const r = await create(m, "design", rows)
    expect(warnOf(r, "PV-01").map((w) => w.rows)).toEqual([["12", "13"]])
    expect(M.get(m)!.mission.rows).toHaveLength(5)
  })

  test("D2: a gate on one chapter warns PV-01 for the parallel chapters", async () => {
    const m = "2026-11-23_r100-d2"
    const chapters = ["20", "21", "22", "23"].map((id) => row(id, { phase: "draft", kind: "draft", agent: "document-writer", title: `Bab ${id} naskah` }))
    const r = await create(m, "document", [...chapters, row("37", { phase: "draft", kind: "gate", agent: "controller", output: "keputusan", deps: ["23:B"] }), row("40", { phase: "review", kind: "review", agent: "verifier", title: "Tinjau", deps: ["37:B"] })])
    expect(warnOf(r, "PV-01").map((w) => w.rows)).toEqual([["20", "21", "22"]])
  })

  test("D5: a figure without its narrative :B dep warns PV-03; with it, no PV-03", async () => {
    const rows: S[] = [
      row("1", { phase: "brief", kind: "spec", agent: "architect", title: "Blueprint figur" }),
      row("12", { phase: "draft", kind: "draft", agent: "document-writer", title: "Narasi fungsi 1", deps: ["1:B"] }),
      row("45", { phase: "draft", kind: "draft", agent: "document-writer", title: "Gambar fungsi 1", deps: ["1:C"] }),
    ]
    expect(warnOf(await create("2026-11-23_r100-d5", "document", rows), "PV-03").map((w) => w.rows)).toEqual([["45"]])
    rows[2] = { ...rows[2]!, deps: ["1:C", "12:B"] }
    expect(warnOf(await create("2026-11-23_r100-d5b", "document", rows), "PV-03")).toEqual([])
  })

  test("O1: an ownership of '-' warns PV-05", async () => {
    const r = await create("2026-11-23_r100-o1", "feature-release", [row("12", { ownership: { text: "-" } }), row("13", { ownership: { text: " - " } }), row("14")])
    expect(warnOf(r, "PV-05").map((w) => w.rows)).toEqual([["12", "13"]])
  })

  test("O2: a role in the title that differs from the agent warns PV-06", async () => {
    const r = await create("2026-11-23_r100-o2", "feature-release", [row("7", { title: "verifikasi bab 13", agent: "coder-execution" }), row("8", { title: "verifikasi bab 14", agent: "verifier" })])
    expect(warnOf(r, "PV-06").map((w) => w.rows)).toEqual([["7"]])
  })

  test("PV-10: a project.dir inside docs warns at create (mission-level, no rows)", async () => {
    const dir = path.join(PROJECT, "docs", "sub")
    mkdirSync(dir, { recursive: true })
    const r = await tx((t) => M.create(t, { id: "2026-11-23_r100-pv10", title: "x", type: "feature-release", owner: "master-controller", project: { dir }, rows: [row("1")] } as never, ROOT))
    expect(warnOf(r, "PV-10")).toHaveLength(1)
  })

  test("a clean plan returns no planWarnings key (1.3.6 reply shape kept)", async () => {
    const r = await create("2026-11-23_r100-clean", "feature-release", [row("1"), row("2", { phase: "verification", kind: "gate", agent: "controller", title: "Persetujuan", output: "keputusan U<n>", deps: ["1:B"] })])
    expect(r).toEqual({ id: "2026-11-23_r100-clean", status: "draft", rows: 2, waves: expect.any(Array) })
  })
})

// ── A5: add_row and set, the subject filter and detail.plan ─────────────────────────────────────────────────────

describe("A5 on add_row and set: the new or touched row only", () => {
  test("detail.plan = PLAN_RULES_VERSION on every row-add event (create and add, also with replaces)", async () => {
    const m = "2026-11-23_r100-plan"
    await create(m, "feature-release", [row("1"), row("2")])
    await patch(m, [{ id: "3", add: row("3") as never }])
    expect(rowAddDetails(m)).toEqual([
      ["1", { plan: PLAN_RULES_VERSION }],
      ["2", { plan: PLAN_RULES_VERSION }],
      ["3", { plan: PLAN_RULES_VERSION }],
    ])
  })

  test("add_row of a refused row: the patch is refused PLAN_INVALID with details; a clean add warns for the new row only", async () => {
    const m = "2026-11-23_r100-add"
    await create(m, "feature-release", [row("1", { ownership: { text: "-" } })])
    const bad = await outcome(patch(m, [{ id: "2", add: row("2", { kind: "gate", agent: "coder-execution", output: "x", deps: ["1:B"] }) as never }]))
    expect(bad).toMatchObject({ code: "PLAN_INVALID", details: { rules: [{ rule: "PV-07", rows: ["2"] }] } })
    expect(M.get(m)!.mission.rows.map((r) => r.id)).toEqual(["1"])
    // in a job with another accepted patch the refusal rides on the patch result
    const mixed = await patch(m, [
      { id: "1", note: "kept" },
      { id: "2", add: row("2", { kind: "gate", agent: "coder-execution", output: "x" }) as never },
    ])
    expect(mixed.results[1]).toMatchObject({ id: "2", ok: false, code: "PLAN_INVALID" })
    // row 1 (O1 '-') is untouched by this add: its PV-05 is not reported; the new row's own warning is
    const good = await patch(m, [{ id: "3", add: row("3", { ownership: { text: "-" } }) as never }])
    expect(good.planWarnings?.map((w) => [w.rule, w.rows])).toEqual([["PV-05", ["3"]]])
  })

  test("a 1.3.6 stored plan with PV-02 and PV-07 defects accepts an unrelated add; touching the bad row refuses", async () => {
    const m = "2026-11-23_r100-136"
    await create(m, "design", [
      row("1", { phase: "identification", kind: "intake", title: "Intake" }),
      row("2", { phase: "hld", kind: "synthesis", agent: "document-writer", title: "Rakit", deps: ["1:B"] }),
      row("3", { phase: "hld", kind: "gate", agent: "controller", output: "keputusan", deps: ["2:B"] }),
    ])
    // as a 1.3.6 store left it: synthesis on :C, gate run by a coder (written before the rules existed)
    await tx((t) => {
      t.run("UPDATE mission_row_dep SET kind = 'C' WHERE mission_id = ? AND row_id = '2'", [m])
      t.run("UPDATE mission_row SET agent = 'coder-execution' WHERE mission_id = ? AND row_id = '3'", [m])
    })
    const add = await outcome(patch(m, [{ id: "4", add: row("4", { phase: "hld", kind: "draft", agent: "document-writer", title: "Naskah 4", deps: ["1:B"] }) as never }]))
    expect(add.code).toBe("ok")
    expect((add.value!.planWarnings ?? []).flatMap((w) => w.rows)).not.toContain("2")
    // a set in draft of the gate row's agent field is judged (PV-07 on set)
    expect((await outcome(patch(m, [{ id: "3", set: { agent: "planner" } }]))).code).toBe("PLAN_INVALID")
    expect((await outcome(patch(m, [{ id: "3", set: { agent: "controller" } }]))).code).toBe("ok")
    // a set of a field no PV rule reads leaves the stored defect alone (row 2 still :C)
    expect((await outcome(patch(m, [{ id: "2", set: { verification: "checked twice" } }]))).code).toBe("ok")
  })

  test("a new row's declared but absent output is checked at done (OUTPUT_MISSING), not OUTPUT_UNRESOLVED", async () => {
    const m = "2026-11-23_r100-done"
    await create(m, "feature-release", [row("1")])
    await record(m, C("C1", "blueprint self-approved"))
    await tx((t) => M.approve(t, m, "C1", ROOT))
    await patch(m, [{ id: "1", status: "running" }])
    expect((await outcome(patch(m, [{ id: "1", status: "done", note: "tests pass" }]))).code).toBe("OUTPUT_MISSING")
  })
})

// ── A5 dryRun through the real tool: planWarnings shown, nothing stored (SB1 12.3) ─────────────────────────────

describe("A5 dryRun (SB1 12.3)", () => {
  test("studio_mission_create dryRun returns data.planWarnings and stores nothing; a refused plan is PLAN_INVALID", async () => {
    const tools = missionTools(store, { log: () => {} })
    const createTool = tools.find((t) => t.name === "studio_mission_create")!
    const s: HostToolSession = { sessionId: "mcp-100", agentId: "swarm", fileRoot: PROJECT, autonomousMode: true }
    const mission = (id: string, rows: S[]) => ({ id, title: "dry", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows })
    const m = "2026-11-23_r100-dry"
    const r = (await createTool.call({ mission: mission(m, [row("1", { ownership: { text: "-" } })]), dryRun: true }, s)) as { structuredContent: S; isError?: boolean }
    expect(r.isError).not.toBe(true)
    const data = (r.structuredContent.data ?? r.structuredContent) as S
    expect(data.dryRun).toBe(true)
    expect(warnOf(data, "PV-05").map((w) => w.rows)).toEqual([["1"]])
    expect(M.get(m)).toBeNull()
    const bad = (await createTool.call({ mission: mission(m, [row("1"), row("2", { phase: "verification", kind: "gate", agent: "coder-execution", output: "keputusan", deps: ["1:B"] })]), dryRun: true }, s)) as { structuredContent: S; isError?: boolean }
    expect(bad.isError).toBe(true)
    expect(JSON.stringify(bad.structuredContent)).toContain("PLAN_INVALID")
    expect(M.get(m)).toBeNull()
  })
})

// ── A4: children through the store ───────────────────────────────────────────────────────────────────────────

const kids = (m: string, rowId: string, patches: S[]) => tx((t) => M.applyChildren(t, m, rowId, patches as never, ROOT))

async function runningMission(m: string, rows: S[] = [row("1")]) {
  await create(m, "feature-release", rows)
  await record(m, C("C1", "blueprint self-approved"))
  await tx((t) => M.approve(t, m, "C1", ROOT))
  await patch(m, [{ id: "1", status: "running" }])
}
const touchFile = (rel: string) => {
  const p = path.join(PROJECT, rel)
  mkdirSync(path.dirname(p), { recursive: true })
  writeFileSync(p, "work")
  const t = Date.now() / 1000 + 60
  utimesSync(p, t, t)
}

describe("A4 children wired into the store", () => {
  test("cap 40: 41 in one call and the 41st over the row are refused SCHEMA_INVALID at /children", async () => {
    const m = "2026-11-23_r100-cap40"
    await runningMission(m)
    const many = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ id: `F-${from + i}` }))
    expect(await outcome(kids(m, "1", many(41)))).toMatchObject({ code: "SCHEMA_INVALID", details: { pointer: "/children" } })
    expect((await outcome(kids(m, "1", many(40)))).code).toBe("ok")
    expect(await outcome(kids(m, "1", many(1, 41)))).toMatchObject({ code: "SCHEMA_INVALID", details: { pointer: "/children" } })
    expect(M.get(m)!.derived.children).toEqual({ "1": { total: 40, done: 0, dropped: 0, running: 0 } })
  })

  test("the parent closes only when every child is done or dropped and one is done (CHILDREN_OPEN otherwise)", async () => {
    const m = "2026-11-23_r100-close"
    await runningMission(m)
    await kids(m, "1", [{ id: "F-A1", status: "running" }, { id: "F-A2" }])
    touchFile(`docs/${m}/05_implementation/1.md`)
    const open = await outcome(patch(m, [{ id: "1", status: "done", note: "done" }]))
    expect(open).toMatchObject({ code: "CHILDREN_OPEN", details: { row: "1", open: ["F-A1", "F-A2"], reason: "open" } })
    expect(M.closeRefusal(m, "1")).toBe("CHILDREN_OPEN")
    await kids(m, "1", [{ id: "F-A1", status: "done" }, { id: "F-A2", status: "dropped", note: "not needed" }])
    expect(M.get(m)!.derived.children).toEqual({ "1": { total: 2, done: 1, dropped: 1, running: 0 } })
    expect(M.listRowChildren(m, "1").map((c) => [c.id, c.status])).toEqual([
      ["F-A1", "done"],
      ["F-A2", "dropped"],
    ])
    expect(M.listRowChildren(m, "1")[0]).toMatchObject({ createdAt: expect.any(String), startedAt: expect.any(String), finishedAt: expect.any(String) })
    expect((await outcome(patch(m, [{ id: "1", status: "done", note: "all children closed" }]))).code).toBe("ok")
  })

  test("all children dropped: CHILDREN_OPEN reason all-dropped", async () => {
    const m = "2026-11-23_r100-alldrop"
    await runningMission(m)
    await kids(m, "1", [{ id: "a", status: "dropped", note: "no" }])
    touchFile(`docs/${m}/05_implementation/1.md`)
    expect(await outcome(patch(m, [{ id: "1", status: "done", note: "x" }]))).toMatchObject({ code: "CHILDREN_OPEN", details: { reason: "all-dropped" } })
  })

  test("a child's done runs the B2 evidence check on its own output (row 55 seam), with the child named", async () => {
    const m = "2026-11-23_r100-childev"
    await runningMission(m)
    await kids(m, "1", [{ id: "F-B1", output: "05_implementation/f-b1.md", status: "running" }])
    expect(await outcome(kids(m, "1", [{ id: "F-B1", status: "done" }]))).toMatchObject({ code: "OUTPUT_MISSING", details: { child: "F-B1" } })
    touchFile(`docs/${m}/05_implementation/f-b1.md`)
    expect((await outcome(kids(m, "1", [{ id: "F-B1", status: "done" }]))).code).toBe("ok")
    // a child whose output names nothing checkable closes without the check
    await kids(m, "1", [{ id: "F-B2", output: "ringkasan saja", status: "running" }])
    expect((await outcome(kids(m, "1", [{ id: "F-B2", status: "done" }]))).code).toBe("ok")
  })

  test("children on a done mission row: ROW_CLOSED; unknown row: ROW_UNKNOWN", async () => {
    const m = "2026-11-23_r100-rowclosed"
    await runningMission(m, [row("1"), row("2", { deps: ["1:B"] })])
    expect((await outcome(kids(m, "9", [{ id: "a" }]))).code).toBe("ROW_UNKNOWN")
    touchFile(`docs/${m}/05_implementation/1.md`)
    await patch(m, [{ id: "1", status: "done", note: "ok" }])
    expect((await outcome(kids(m, "1", [{ id: "a" }]))).code).toBe("ROW_CLOSED")
  })
})

// ── B6: one holder per mission id on create ───────────────────────────────────────────────────────────────────

/** A Swarm session ref of the stored shape (`ses_` + 12 hex + 14 alphanumerics) from a short name. */
const sid = (n: string) => `ses_000000000100${n.padEnd(14, "0").slice(0, 14)}`
const HOLDER = { client: "swarm" as const, ref: sid("holder") }
const as = (ref: string, callerParent?: string): MissionWriteOptions => ({ ...ROOT, session: { client: "swarm", ref }, ...(callerParent ? { callerParent } : {}) })
const snap = (m: string) => {
  const g = M.get(m)!
  return { events: eventCount(m), sessions: g.mission.sessions?.length, updatedAt: g.mission.updatedAt, status: g.mission.status, title: g.mission.title, rows: g.mission.rows.length }
}

describe("B6 lease on create", () => {
  test("another root session is refused MISSION_ID_TAKEN with details.holder; unknown caller too; nothing written", async () => {
    const m = "2026-11-23_r100-lease1"
    await create(m, "feature-release", [row("1")], as(HOLDER.ref))
    const before = snap(m)
    const other = await outcome(create(m, "feature-release", [row("1")], as(sid("other"))))
    expect(other).toMatchObject({ code: "MISSION_ID_TAKEN", details: { mission: m, holder: { session: HOLDER.ref, stale: false } } })
    expect(typeof other.details.holder.lastSeen).toBe("string")
    expect((await outcome(create(m, "feature-release", [row("1")]))).code).toBe("MISSION_ID_TAKEN")
    expect(snap(m)).toEqual(before)
  })

  test("stale flips after 6 h without the holder (display only)", async () => {
    const m = "2026-11-23_r100-stale"
    await create(m, "feature-release", [row("1")], as(HOLDER.ref))
    await tx((t) => t.run("UPDATE mission_session SET time_linked = ? WHERE mission_id = ?", [Date.now() - 21_600_000 - 60_000, m]))
    expect(await outcome(create(m, "feature-release", [row("1")], as(sid("other"))))).toMatchObject({ code: "MISSION_ID_TAKEN", details: { holder: { stale: true } } })
  })

  test("the holder session reuses: reused true, live row count (dropped rows excluded), ignored fields, nothing written", async () => {
    const m = "2026-11-23_r100-reuse"
    await create(m, "feature-release", [row("1"), row("2"), row("3")], as(HOLDER.ref))
    await record(m, C("C1", "drop row 3"))
    await patch(m, [{ id: "3", status: "dropped", note: "not needed" }], "C1")
    const before = snap(m)
    const r = await create(m, "feature-release", [row("1")], as(HOLDER.ref), { title: "a new title" })
    expect(r).toMatchObject({ id: m, status: "draft", rows: 2, reused: true })
    expect((r as S).ignored).toEqual(["id", "owner", "project", "rows", "title", "type"])
    expect(snap(m)).toEqual(before)
  })

  test("a child session (callerParent = holder) reuses; a grandchild is recognised through the ParentMemo", async () => {
    const m = "2026-11-23_r100-tree"
    await create(m, "feature-release", [row("1")], as(HOLDER.ref))
    expect(await create(m, "feature-release", [row("1")], as(sid("child1"), HOLDER.ref))).toMatchObject({ reused: true })
    // the grandchild's parent (child2) has not been seen: refused (safe default)
    expect((await outcome(create(m, "feature-release", [row("1")], as(sid("grand1"), sid("child2"))))).code).toBe("MISSION_ID_TAKEN")
    // 1.3.8 RC-9: only a proven call feeds the memo
    // child2 writes once with its _meta callerParent: the store remembers child2 -> holder
    await tx((t) => M.recordFinding(t, m, { id: "F-1", severity: "low", title: "seen", sourceRow: "1", ownerRow: "1", status: "open" } as never, { ...as(sid("child2"), HOLDER.ref), callerProven: true }))
    expect(await create(m, "feature-release", [row("1")], as(sid("grand1"), sid("child2")))).toMatchObject({ reused: true })
  })

  test("b6_forged_callerParent_reuse_writes_nothing (store level)", async () => {
    const m = "2026-11-23_r100-forged"
    await create(m, "feature-release", [row("1")], as(HOLDER.ref))
    const before = snap(m)
    const r = await create(m, "feature-release", [row("1", { title: "rewritten" })], as(sid("forged"), HOLDER.ref), { title: "hijack" })
    expect(r).toMatchObject({ reused: true })
    expect(snap(m)).toEqual(before)
    expect(M.get(m)!.mission.rows[0]!.title).toBe("Baris 1")
  })
})
