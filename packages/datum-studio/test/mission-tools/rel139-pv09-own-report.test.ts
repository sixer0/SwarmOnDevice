// Swarm 1.3.9 row 75 (H139-05, spec masterplan/01_specs_pv09.md B1, B2; decision O-7 E-A): a row may name its own
// work report docKey `row-<id>` (form F2W) as its output. The parser accepts it for the row itself only; PV-09 accepts
// it at create, add and draft set, and its refusal message names the form. The done-gate side (B3, B4) is row 139.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { parseRowOutput } from "../../src/store/mission/output-target.ts"
import { PLAN_RULES } from "../../src/store/mission/plan-rules.ts"
import { planIssues, type PlanInput, type PlanRow } from "../../src/store/mission/plan-validate.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { StoreError } from "../../src/store/errors.ts"
import type { StoreTx } from "../../src/store/types.ts"
import type { MissionWriteOptions, RowPatch } from "../../src/store/mission/types.ts"

const M_ID = "2026-11-26_pv09-own"

describe("row 75 B1: the parser accepts this row's own work report docKey (F2W)", () => {
  test("B1-1: 'row-3' for row 3 is one F2W document target with docKey row-3 and ownerRow 3", () => {
    expect(parseRowOutput("row-3", M_ID, "3")).toEqual([{ form: "F2W", kind: "document", raw: "row-3", docKey: "row-3", ownerRow: "3" }])
  })
  test("B1-2: another row's bare key is no target; 'row-3a' for row 3a is F2W", () => {
    expect(parseRowOutput("row-3", M_ID, "4")).toEqual([])
    expect(parseRowOutput("row-3a", M_ID, "3a").map((t) => [t.form, t.docKey, t.ownerRow])).toEqual([["F2W", "row-3a", "3a"]])
    expect(parseRowOutput("row-3a", M_ID, "3")).toEqual([])
  })
  test("B1-3: 'row-3-probe' stays F2 for row 3 and F3 for row 4", () => {
    expect(parseRowOutput("row-3-probe", M_ID, "3").map((t) => t.form)).toEqual(["F2"])
    expect(parseRowOutput("row-3-probe", M_ID, "4").map((t) => t.form)).toEqual(["F3"])
  })
  test("B1-4: prose naming the row's own key passes (risk R2); for another row it does not", () => {
    for (const o of ["Laporan kerja row-3.", "see the row-3 report", "`row-3`", "row-3, then done"]) {
      expect(parseRowOutput(o, M_ID, "3").map((t) => [t.form, t.docKey])).toEqual([["F2W", "row-3"]])
      expect(parseRowOutput(o, M_ID, "4")).toEqual([])
    }
  })
  test("B1: malformed bare keys are no target (row-0, row-01, row-12345, ROW-3)", () => {
    for (const o of ["row-0", "row-01", "row-12345", "ROW-3", "row-3ab"]) expect(parseRowOutput(o, M_ID, o.slice(4))).toEqual([])
  })
})

// ── B2 at the rule seam ──────────────────────────────────────────────────────────────────────────────────────────

const PV_MISSION = "2026-11-23_pv-fixture"
function planOf(rows: Array<Partial<PlanRow> & Pick<PlanRow, "id" | "kind">>): PlanInput {
  const built: PlanRow[] = rows.map((r) => ({
    phase: "build",
    title: `baris ${r.id}`,
    agent: "document-writer",
    output: `05_implementation/${r.id}.md`,
    status: "pending",
    ownership: { text: `area ${r.id}` },
    ...r,
  }))
  return {
    type: { phases: [{ id: "build", order: 1 }] },
    mission: { id: PV_MISSION, projectDir: "/x/Research" },
    rows: built,
    deps: [],
    subject: new Set(built.map((r) => r.id)),
    defaulted: new Set(),
    mode: "add",
  }
}
const pv09 = (input: PlanInput) => planIssues(input).filter((i) => i.rule === "PV-09")

const NEW_MESSAGE =
  "row {row} output names no file or document this mission can check: give docs/{mission}/NN_<folder>/<file>, a docKey row-{row}-<name>, the work report docKey row-{row}, a register file docs/00_register/<file>, or a Studio document id; prose is not checkable at done."

describe("row 75 B2: PV-09 accepts F2W and its message names the form", () => {
  test("B2-3: the PV-09 default message is the new text exactly; the defaulted text is unchanged", () => {
    expect(PLAN_RULES["PV-09"].messages.default).toBe(NEW_MESSAGE)
    expect(PLAN_RULES["PV-09"].messages.defaulted).toBe("row {row} has no declared output; done will close on a note only and is flagged unproven.")
  })
  test("B2-3: the rendered message for row 17 of mission M", () => {
    const got = pv09(planOf([{ id: "17", kind: "test", output: "revisi tambalan dokumen" }]))
    expect(got.map((i) => i.message)).toEqual([
      `row 17 output names no file or document this mission can check: give docs/${PV_MISSION}/NN_<folder>/<file>, a docKey row-17-<name>, the work report docKey row-17, a register file docs/00_register/<file>, or a Studio document id; prose is not checkable at done.`,
    ])
  })
  test("B2 rule seam: own 'row-3' accepted; another row's 'row-4' refused", () => {
    expect(pv09(planOf([{ id: "3", kind: "research", output: "row-3" }]))).toEqual([])
    const got = pv09(planOf([{ id: "3", kind: "research", output: "row-4" }]))
    expect(got.map((i) => [i.level, i.rows])).toEqual([["refuse", ["3"]]])
    expect(got[0]!.message).toContain("the work report docKey row-3")
  })
})

// ── B2 through the real MissionStore (create, add, draft set) ───────────────────────────────────────────────────

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel139-pv09-"))
const PROJECT = path.join(RUN, "project")
mkdirSync(PROJECT, { recursive: true })
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.9", log: () => {}, agentClock: () => Date.now() })
afterAll(async () => {
  await store.close()
})
const M = store.missions

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
/** MCP-shaped writes (studio_mission_create / studio_mission_update_rows declare the outputs they defaulted: none). */
const MCP: MissionWriteOptions = { autonomousMode: true, planDefaults: { outputs: [] } }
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
const create = (id: string, rows: S[]) =>
  tx((t) => M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows } as never, MCP))
const patch = (m: string, patches: RowPatch[]) => tx((t) => M.updateRows(t, m, patches, {}, MCP))
async function outcome<T>(p: Promise<T>): Promise<{ code: string; details: S; value?: T }> {
  try {
    return { code: "ok", details: {}, value: await p }
  } catch (e) {
    if (e instanceof StoreError) return { code: e.code, details: (e.details ?? {}) as S }
    throw e
  }
}
const pvWarn = (r: S | undefined) => ((r?.planWarnings ?? []) as Array<{ rule: string }>).filter((w) => w.rule === "PV-09")

describe("row 75 B2-1/B2-2: the store applies PV-09 to F2W at create, add and draft set", () => {
  test("B2-1: create with row 3 output 'row-3': no PV-09", async () => {
    const r = await outcome(create("2026-11-26_r75-create", [row("3", { output: "row-3" })]))
    expect(r.code).toBe("ok")
    expect(pvWarn(r.value)).toEqual([])
  })
  test("B2-1: add a row with its own 'row-4' and set a draft row's output to its own 'row-3': no PV-09", async () => {
    const m = "2026-11-26_r75-update"
    await create(m, [row("3")])
    const add = await outcome(patch(m, [{ id: "4", add: row("4", { output: "row-4" }) as never }]))
    expect(add.code).toBe("ok")
    expect(pvWarn(add.value)).toEqual([])
    const set = await outcome(patch(m, [{ id: "3", set: { output: "row-3" } }]))
    expect(set.code).toBe("ok")
    expect(pvWarn(set.value)).toEqual([])
    expect(M.get(m)!.mission.rows.find((r: S) => r.id === "3")!.output).toBe("row-3")
  })
  test("B2-2: create with row 3 output 'row-4': PLAN_INVALID PV-09 naming the work report docKey row-3", async () => {
    const m = "2026-11-26_r75-other"
    const r = await outcome(create(m, [row("3", { output: "row-4" })]))
    expect(r).toMatchObject({ code: "PLAN_INVALID", details: { rules: [{ rule: "PV-09", rows: ["3"] }] } })
    expect(JSON.stringify(r.details)).toContain("the work report docKey row-3")
    expect(M.get(m)).toBeNull()
  })
  test("B2-2: draft set of row 3 output to 'row-4' is refused PV-09 (onSet)", async () => {
    const m = "2026-11-26_r75-set-other"
    await create(m, [row("3")])
    const r = await outcome(patch(m, [{ id: "3", set: { output: "row-4" } }]))
    expect(r).toMatchObject({ code: "PLAN_INVALID", details: { rules: [{ rule: "PV-09", rows: ["3"] }] } })
  })
})
