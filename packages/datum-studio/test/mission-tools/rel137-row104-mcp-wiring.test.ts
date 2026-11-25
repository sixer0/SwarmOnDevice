// 1.3.7 row 104 (MCP wiring 2, mission-tools.ts writer 4 of 6): the A5 plan rules (create and update_row add/set),
// the A4 `rowPatch.children` field and the B6 lease reply, driven through the TOOL surface (missionTools().call).
// Row 100 wired the store; this file proves the tool layer declares the outputs it defaulted (planDefaults, decision
// C40: otherwise PV-09 never refuses on the agent path), shows refusals and warnings with their PV codes, lets
// `children` through with its 40 cap, and answers a reuse with the lease text without writing anything.
//
// Negatives first (R-17). Red before row 104: an agent create with a prose output was stored (PV-09 only warned,
// no planDefaults); warnings had no text line; `children` was refused SCHEMA_INVALID by the tool schema; a holder's
// second create answered "created as draft" and wrote row knowledge into the existing mission.
// No server, no port: the store is opened on a temp folder.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { StoreTx } from "../../src/store/types.ts"
import { rowDispatchedAt } from "../../src/store/mission/output-gate.ts"
import { MISSION_ROW_CHILDREN_MAX } from "../../src/store/mission/plan-rules.ts"
import { missionTools } from "../../src/mcp-host/mission/mission-tools.ts"
import { MISSION_TOOL_SCHEMAS } from "../../src/mcp-host/mission/schemas.ts"
import type { HostToolSession } from "../../src/mcp-host/tool-table.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-row104-"))
const PROJECT = path.join(RUN, "project")
mkdirSync(PROJECT, { recursive: true })
const LIBRARY = path.resolve(import.meta.dir, "../../../desktop/datum/knowledge-library/scripts")
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: () => Date.now() })
afterAll(async () => {
  store.missions.setKnowledgeMatcher(undefined)
  await store.close()
})
const M = store.missions

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const REF_ROOT = "ses_0123456789abROOTabcdefghij"
const REF_OTHER = "ses_0123456789abOTHRabcdefghij"
const REF_CHILD = "ses_0123456789abCHLDabcdefghij"
// 1.3.8 row 90 (R-16): the autonomous mark is honoured only on a call proven with the caller key (callerProven).
const ROOT: HostToolSession = { sessionId: "mcp-104-root", agentId: "swarm", fileRoot: PROJECT, autonomousMode: true, callerProven: true, callerSession: REF_ROOT }
const OTHER: HostToolSession = { ...ROOT, sessionId: "mcp-104-other", callerSession: REF_OTHER }
const CHILD: HostToolSession = { ...ROOT, sessionId: "mcp-104-child", callerSession: REF_CHILD, callerParent: REF_ROOT }

function toolsWith(libraryRoot: string | null = null) {
  const list = missionTools(store, { log: () => {}, libraryRoot })
  return async (name: string, args: S, s: HostToolSession = ROOT) => {
    const r = (await list.find((t) => t.name === name)!.call(args, s)) as { structuredContent: S; content: Array<{ text: string }>; isError?: boolean }
    return { sc: r.structuredContent, text: r.content[0]!.text, isError: r.isError === true }
  }
}
const call = toolsWith()
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))

/** A row that passes every PV rule on its own (checkable output, ownership, thinker agent on thinker tier). */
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
const mission = (id: string, rows: S[], o: S = {}) => ({ id, title: `Mission ${id}`, type: "feature-release", project: { dir: PROJECT }, rows, ...o })
const create = (id: string, rows: S[], o: S = {}, s: HostToolSession = ROOT, extra: S = {}) => call("studio_mission_create", { mission: mission(id, rows, o), ...extra }, s)
const updateRow = (m: string, rows: S[], s: HostToolSession = ROOT, extra: S = {}) => call("studio_mission_update_row", { mission: m, rows, ...extra }, s)
const rulesOf = (sc: S) => ((sc.error?.details?.rules ?? []) as Array<{ rule: string; rows: string[] }>).map((r) => [r.rule, r.rows])
const warnsOf = (sc: S) => ((sc.planWarnings ?? []) as Array<{ rule: string; rows: string[] }>).map((w) => [w.rule, w.rows])
const eventCount = (m: string) => M.listEvents(m, { take: 1000 }).length

async function approved(m: string, rows: S[] = [row("1"), row("2")]) {
  expect((await create(m, rows)).isError).toBe(false)
  expect((await call("studio_mission_record_decision", { mission: m, decision: { id: "C1", by: "controller", date: "2026-11-23", text: "blueprint self-approved", autonomous: true } })).isError).toBe(false)
  expect((await call("studio_mission_approve", { mission: m, decision: "C1" })).isError).toBe(false)
}
/** Writes a row's output after it started, so the done gate (OUTPUT_MISSING / OUTPUT_STALE) passes. */
async function writeOutput(m: string, rowId: string) {
  const file = path.join(PROJECT, "docs", m, "05_implementation", `${rowId}.md`)
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, "work of this run")
  const startAt = (await tx((t) => rowDispatchedAt(t, m, rowId))) ?? Date.now()
  utimesSync(file, (startAt + 2000) / 1000, (startAt + 2000) / 1000)
}

// ── A5 on the agent path: planDefaults declared, PV-09 refuses a sent prose output (C40) ──────────────────────────

describe("row 104 A5: create through the tool", () => {
  test("pv09_agent_create_with_prose_output_refused: PLAN_INVALID PV-09 with the hint; nothing stored", async () => {
    const m = "2026-11-23_r104-pv09"
    const r = await create(m, [row("1", { output: "revisi tambalan dokumen" })])
    expect(r.sc).toMatchObject({ ok: false, code: "PLAN_INVALID" })
    expect(rulesOf(r.sc)).toEqual([["PV-09", ["1"]]])
    expect(r.text).toContain("PV-09")
    expect(r.sc.next).toContain("rincian.rules")
    expect(M.get(m)).toBeNull()
    // dryRun: the same refusal, nothing stored
    const dry = await create(m, [row("1", { output: "revisi tambalan dokumen" })], {}, ROOT, { dryRun: true })
    expect(dry.sc.code).toBe("PLAN_INVALID")
    expect(M.get(m)).toBeNull()
  })

  test("an output the defaults filled (row sent without output) only warns PV-09, in data and in the text", async () => {
    const m = "2026-11-23_r104-pv09d"
    const { output: _o, ...noOutput } = row("1")
    const r = await create(m, [noOutput])
    expect(r.isError).toBe(false)
    expect(warnsOf(r.sc)).toEqual([["PV-09", ["1"]]])
    expect(r.text).toContain("PV-09: row 1 has no declared output")
    expect(M.get(m)!.mission.rows).toHaveLength(1)
  })

  test("audit regressions through the tool with dryRun: each refusal and each warning surfaces its PV code", async () => {
    const cases: Array<{ name: string; type: string; rows: S[]; refuse?: Array<[string, string[]]>; warn?: Array<[string, string[]]>; dir?: string }> = [
      {
        name: "d3",
        type: "design",
        rows: [
          row("1", { phase: "identification", kind: "intake", title: "Intake" }),
          row("3", { phase: "analysis", kind: "research", agent: "researcher", title: "Riset 3" }),
          row("18", { phase: "hld", kind: "synthesis", title: "Outline final", deps: ["1:C", "3:C"] }),
        ],
        refuse: [
          ["PV-02", ["18"]],
          ["PV-02", ["18"]],
        ],
      },
      {
        name: "o3",
        type: "feature-release",
        rows: [row("1"), row("8", { kind: "gate", agent: "planner", model: { tier: "worker", reason: "x" }, output: "keputusan U<n> tercatat", deps: ["1:B"] })],
        refuse: [
          ["PV-07", ["8"]],
          ["PV-08", ["8"]],
        ],
      },
      {
        name: "d1",
        type: "design",
        rows: [
          row("1", { phase: "identification", kind: "spec", title: "Spek" }),
          row("12", { phase: "hld", kind: "draft", agent: "document-writer", title: "Narasi fungsi 1" }),
          row("84", { phase: "hld", kind: "synthesis", agent: "document-writer", title: "Rakit A", deps: ["1:B"] }),
          row("87", { phase: "review", kind: "review", agent: "verifier", title: "Tinjau", deps: ["84:B"] }),
        ],
        warn: [["PV-01", ["12"]]],
      },
      {
        name: "d5",
        type: "document",
        rows: [
          row("1", { phase: "brief", kind: "spec", agent: "architect", title: "Blueprint figur" }),
          row("12", { phase: "draft", kind: "draft", agent: "document-writer", title: "Narasi fungsi 1", deps: ["1:B"] }),
          row("45", { phase: "draft", kind: "draft", agent: "document-writer", title: "Gambar fungsi 1", deps: ["1:C"] }),
        ],
        warn: [["PV-03", ["45"]]],
      },
      { name: "o1", type: "feature-release", rows: [row("12", { ownership: { text: "-" } }), row("14")], warn: [["PV-05", ["12"]]] },
      { name: "o2", type: "feature-release", rows: [row("7", { title: "verifikasi bab 13" }), row("8", { title: "verifikasi bab 14", agent: "verifier" })], warn: [["PV-06", ["7"]]] },
      { name: "pv10", type: "feature-release", rows: [row("1")], dir: path.join(PROJECT, "docs", "sub"), warn: [["PV-10", []]] },
    ]
    for (const c of cases) {
      const m = `2026-11-23_r104-${c.name}`
      if (c.dir) mkdirSync(c.dir, { recursive: true })
      const r = await call("studio_mission_create", { mission: { ...mission(m, c.rows), type: c.type, ...(c.dir ? { project: { dir: c.dir } } : {}) }, dryRun: true })
      if (c.refuse) {
        expect([c.name, r.sc.code]).toEqual([c.name, "PLAN_INVALID"])
        expect([c.name, rulesOf(r.sc)]).toEqual([c.name, c.refuse])
      } else {
        expect([c.name, r.isError, r.sc.dryRun]).toEqual([c.name, false, true])
        const got = warnsOf(r.sc).filter(([rule]) => rule === c.warn![0]![0])
        expect([c.name, got.map(([rule, rows]) => [rule, c.name === "pv10" ? [] : rows])]).toEqual([c.name, c.warn!])
        expect(r.text).toContain(`${c.warn![0]![0]}: `)
      }
      expect([c.name, M.get(m)]).toEqual([c.name, null])
    }
  })

  test("a clean plan has no planWarnings key and no warning line (1.3.6 reply kept)", async () => {
    const r = await create("2026-11-23_r104-clean", [row("1"), row("2", { phase: "verification", kind: "gate", agent: "controller", title: "Persetujuan", output: "keputusan U<n>", deps: ["1:B"] })])
    expect(r.isError).toBe(false)
    expect("planWarnings" in r.sc).toBe(false)
    expect(r.text).not.toMatch(/PV-\d\d/)
  })
})

describe("row 104 A5: update_row add and set", () => {
  test("add with a prose output is refused PV-09; an add without output warns, with the text line", async () => {
    const m = "2026-11-23_r104-add"
    expect((await create(m, [row("1")])).isError).toBe(false)
    const bad = await updateRow(m, [{ id: "2", add: row("2", { output: "prosa saja" }) }])
    expect(bad.sc.code).toBe("PLAN_INVALID")
    expect(rulesOf(bad.sc)).toEqual([["PV-09", ["2"]]])
    expect(M.get(m)!.mission.rows.map((r) => r.id)).toEqual(["1"])
    const { output: _o, ...noOutput } = row("3")
    const good = await updateRow(m, [{ id: "3", add: noOutput }])
    expect(good.isError).toBe(false)
    expect(warnsOf(good.sc)).toEqual([["PV-09", ["3"]]])
    expect(good.text).toContain("PV-09: row 3 has no declared output")
  })

  test("a set of a prose output in draft is refused PV-09 (mode set)", async () => {
    const m = "2026-11-23_r104-set"
    expect((await create(m, [row("1")])).isError).toBe(false)
    const r = await updateRow(m, [{ id: "1", set: { output: "dokumen direvisi" } }])
    expect(r.sc.code).toBe("PLAN_INVALID")
    expect(rulesOf(r.sc)).toEqual([["PV-09", ["1"]]])
    expect(M.get(m)!.mission.rows[0]!.output).toBe("05_implementation/1.md")
  })
})

// ── A4: rowPatch.children through the tool (RC-5: cap 40) ────────────────────────────────────────────────────────

describe("row 104 A4: rowPatch.children", () => {
  test("the update_row schema takes children with maxItems = MISSION_ROW_CHILDREN_MAX", () => {
    const children = (MISSION_TOOL_SCHEMAS.studio_mission_update_row as S).properties.rows.items.properties.children
    expect(children).toMatchObject({ type: "array", maxItems: MISSION_ROW_CHILDREN_MAX })
    expect(MISSION_ROW_CHILDREN_MAX).toBe(40)
    expect((MISSION_TOOL_SCHEMAS.studio_mission_get as S).properties.include.items.enum).toContain("children")
  })

  test("41 children in one patch are refused SCHEMA_INVALID at /children; nothing stored", async () => {
    const m = "2026-11-23_r104-cap"
    await approved(m)
    const many = Array.from({ length: 41 }, (_, i) => ({ id: `c-${i + 1}` }))
    const r = await updateRow(m, [{ id: "1", children: many }])
    expect(r.sc.code).toBe("SCHEMA_INVALID")
    expect((r.sc.error.details.issues as Array<{ pointer: string }>).some((i) => i.pointer.endsWith("/children"))).toBe(true)
    expect(M.listRowChildren(m, "1")).toEqual([])
    // 40 + 1 over the row: the store's per-row cap, also at /children
    expect((await updateRow(m, [{ id: "1", children: many.slice(0, 40) }])).isError).toBe(false)
    const over = await updateRow(m, [{ id: "1", children: [{ id: "c-41" }] }])
    expect(over.sc.code).toBe("SCHEMA_INVALID")
    expect(over.sc.error.details.pointer).toBe("/children")
    expect(M.listRowChildren(m, "1")).toHaveLength(40)
  })

  test("children are declared, moved and closed; the parent closes only after; get include children lists them", async () => {
    const m = "2026-11-23_r104-kids"
    await approved(m)
    const declared = await updateRow(m, [{ id: "1", status: "running", children: [{ id: "f-1", label: "Narasi F-1" }, { id: "f-2", label: "Gambar F-1" }] }])
    expect(declared.isError).toBe(false)
    expect(declared.sc.children).toEqual([
      {
        row: "1",
        changes: [
          { child: "f-1", from: null, to: "pending" },
          { child: "f-2", from: null, to: "pending" },
        ],
      },
    ])
    expect(declared.text).toContain("children (row 1): f-1 new -> pending, f-2 new -> pending")
    // a children-only patch is not a row patch: no row result, no row refusal
    const moved = await updateRow(m, [{ id: "1", children: [{ id: "f-1", status: "running" }, { id: "f-2", status: "running" }] }])
    expect(moved.sc.results).toEqual([])
    expect(moved.sc.children[0].changes.map((c: S) => `${c.child}:${c.from}->${c.to}`)).toEqual(["f-1:pending->running", "f-2:pending->running"])
    await writeOutput(m, "1")
    // the parent is refused CHILDREN_OPEN while a child is open
    const open = await updateRow(m, [{ id: "1", status: "done", note: "done" }])
    expect(open.sc.code).toBe("CHILDREN_OPEN")
    expect(open.sc.error.details).toMatchObject({ row: "1", open: ["f-1", "f-2"] })
    // a refused row patch does not apply its children (checkpoint rule): row 2 not running, so done is refused
    const mixed = await updateRow(m, [
      { id: "2", status: "done", note: "x", children: [{ id: "g-1" }] },
      { id: "1", note: "children in work" },
    ])
    expect(mixed.sc.results[0]).toMatchObject({ id: "2", ok: false })
    expect(M.listRowChildren(m, "2")).toEqual([])
    expect(mixed.sc.children ?? []).toEqual([])
    // close the children (one done, one dropped with a note), then the parent
    expect((await updateRow(m, [{ id: "1", children: [{ id: "f-1", status: "done" }, { id: "f-2", status: "dropped", note: "merged into f-1" }] }])).isError).toBe(false)
    const done = await updateRow(m, [{ id: "1", status: "done", note: "done" }])
    expect(done.sc.results[0]).toMatchObject({ id: "1", ok: true })
    const got = await call("studio_mission_get", { mission: m, include: ["rows", "children"] })
    expect(got.sc.children["1"].map((c: S) => [c.id, c.status])).toEqual([
      ["f-1", "done"],
      ["f-2", "dropped"],
    ])
    expect(got.sc.children["2"]).toBeUndefined()
    // without include children no children key
    expect("children" in (await call("studio_mission_get", { mission: m, include: ["rows"] })).sc).toBe(false)
  })

  test("a malformed child is refused SCHEMA_INVALID at its pointer by the tool schema", async () => {
    const m = "2026-11-23_r104-bad"
    await approved(m)
    const r = await updateRow(m, [{ id: "1", children: [{ id: "F_1", colour: "red" }] }])
    expect(r.sc.code).toBe("SCHEMA_INVALID")
    const pointers = (r.sc.error.details.issues as Array<{ pointer: string }>).map((i) => i.pointer)
    expect(pointers).toContain("/rows/0/children/0")
    expect(pointers).toContain("/rows/0/children/0/id")
  })
})

// ── B6: one holder per mission id (lease reply through the tool) ──────────────────────────────────────────────────

describe("row 104 B6: create of an existing id", () => {
  test("another root session is refused MISSION_ID_TAKEN with the holder and the hint; nothing written", async () => {
    const m = "2026-11-23_r104-taken"
    expect((await create(m, [row("1")])).isError).toBe(false)
    const before = eventCount(m)
    const r = await create(m, [row("1"), row("2")], { title: "hijack" }, OTHER)
    expect(r.sc).toMatchObject({ ok: false, code: "MISSION_ID_TAKEN", error: { details: { mission: m, holder: { session: REF_ROOT, stale: false } } } })
    expect(r.sc.next).toContain("rincian.holder.session")
    expect(eventCount(m)).toBe(before)
    expect(M.get(m)!.mission.title).toBe(`Mission ${m}`)
  })

  test("the holder and its child reuse: the lease text, reused: true, ignored; no row knowledge is written", async () => {
    const m = "2026-11-23_r104-reuse"
    // created without a library: no knowledge on the row
    expect((await create(m, [row("1", { title: "buat diagram topologi" })])).isError).toBe(false)
    expect(M.rowContract(m, "1").knowledge).toBeUndefined()
    const before = eventCount(m)
    const withLibrary = toolsWith(LIBRARY)
    const again = await withLibrary("studio_mission_create", { mission: mission(m, [row("1", { title: "buat diagram topologi" }), row("2")]) }, ROOT)
    expect(again.isError).toBe(false)
    expect(again.sc).toMatchObject({ id: m, status: "draft", rows: 1, reused: true })
    expect(again.sc.ignored).toContain("rows")
    expect(again.text).toStartWith(`mission ${m} exists and is yours (draft); nothing was changed.`)
    expect(again.text).not.toContain("created as")
    expect(M.rowContract(m, "1").knowledge).toBeUndefined()
    expect(eventCount(m)).toBe(before)
    const child = await create(m, [row("1")], {}, CHILD)
    expect(child.sc).toMatchObject({ reused: true, rows: 1 })
    expect(eventCount(m)).toBe(before)
  })
})
