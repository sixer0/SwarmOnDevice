// Swarm 1.3.7 group G row G-14d: plan warning PV-11 (collection delta section 6; register G rev 2 "PV-11 plan rule,
// warning"). In a project with a database, a collection- or analysis-looking row without a project-database:* marker is
// warned at create and add; it is never refused, and outside a database project it is silent.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { PLAN_RULES } from "../../src/store/mission/plan-rules.ts"
import { planIssues, planRefusals, type PlanInput, type PlanRow } from "../../src/store/mission/plan-validate.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { resolveDataPath } from "../../src/data-store/data-path.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { StoreTx } from "../../src/store/types.ts"
import type { MissionWriteOptions } from "../../src/store/mission/types.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-g14d-pv11-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
const M = "2026-11-24_g14d-pv11"

const row = (id: string, agent: string, title: string, resources?: string[], kind = "implementation"): PlanRow & { resources?: unknown } => ({
  id,
  phase: "implementation",
  kind: kind as PlanRow["kind"],
  title,
  agent,
  output: `docs/${M}/02_research/r${id}.md`,
  status: "pending",
  ...(resources ? { resources } : {}),
})

function input(rows: Array<PlanRow & { resources?: unknown }>, hasDatabase: boolean | undefined): PlanInput {
  return {
    type: { phases: [{ id: "implementation", order: 1 }] },
    mission: { id: M, projectDir: "/tmp/p", ...(hasDatabase === undefined ? {} : { hasDatabase }) },
    rows,
    deps: [],
    subject: new Set(rows.map((r) => r.id)),
    defaulted: new Set(),
    mode: "create",
  } as PlanInput
}
const pv11 = (i: PlanInput) => planIssues(i).filter((x) => x.rule === ("PV-11" as never))

describe("PV-11 (pure)", () => {
  test("rule definition: warning only, judged on create and add", () => {
    const def = (PLAN_RULES as Record<string, { level: string; code: unknown; onSet: boolean; createOnly?: true }>)["PV-11"]
    expect(def).toBeDefined()
    expect(def!.level).toBe("warn")
    expect(def!.code).toBeNull()
    expect(def!.createOnly).toBeUndefined()
  })

  test("collection agents without a marker are warned as collection work", () => {
    const rows = [row("1", "data-collector", "Collect vendor lists"), row("2", "researcher", "Desk study"), row("3", "vendor-crawler-specialist", "Crawl expo")]
    const out = pv11(input(rows, true))
    expect(out.map((i) => i.rows)).toEqual([["1"], ["2"], ["3"]])
    expect(out[0]!.level).toBe("warn")
    expect(out[0]!.message).toBe("row 1 looks like collection work in a project with a database; add resource project-database:collect, or ignore if the row is narrative only")
  })

  test("analysis agents (data-analyst, market-analyst, analyst titled data-analyst or market-analyst) are warned as analysis work", () => {
    const rows = [row("1", "data-analyst", "Price model"), row("2", "market-analyst", "Market sizing"), row("3", "analyst", "Market-analyst view of vendors"), row("4", "analyst", "Data analyst: price by vendor")]
    const out = pv11(input(rows, true))
    expect(out.map((i) => i.rows[0])).toEqual(["1", "2", "3", "4"])
    expect(out[0]!.message).toBe("row 1 looks like analysis work in a project with a database; add resource project-database:analyse, or ignore if the row is narrative only")
  })

  test("silent: a marked row, an analyst without the role word, other agents, gate rows, no database", () => {
    const rows = [
      row("1", "data-collector", "Collect", ["project-database:collect"]),
      row("2", "data-analyst", "Model", ["project-database:analyse"]),
      row("3", "analyst", "Business process"),
      row("4", "coder", "Implement"),
      row("5", "data-analyst", "Approve", undefined, "gate"),
    ]
    expect(pv11(input(rows, true))).toEqual([])
    expect(pv11(input([row("1", "data-collector", "Collect")], false))).toEqual([])
    expect(pv11(input([row("1", "data-collector", "Collect")], undefined))).toEqual([])
  })

  test("never refuses", () => {
    const i = input([row("1", "data-collector", "Collect"), row("2", "data-analyst", "Model")], true)
    expect(pv11(i)).toHaveLength(2)
    expect(planRefusals(planIssues(i)).filter((x) => x.rule === ("PV-11" as never))).toEqual([])
  })
})

describe("PV-11 through SqliteStudioStore.missions (database fact from the store's reader)", () => {
  const RUN = path.join(BASE, "wired")
  const PROJECT = path.join(RUN, "project")
  mkdirSync(PROJECT, { recursive: true })
  const store = new SqliteStudioStore()
  const ready = store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: () => Date.now() })
  afterAll(async () => {
    await store.close()
  })
  const ROOT: MissionWriteOptions = { autonomousMode: true }
  const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
  const rows = [{ id: "1", phase: "implementation", kind: "implementation", title: "Collect vendors", agent: "data-collector", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `docs/${M}/02_research/v.md`, verification: "v" }]

  const warningsOf = (r: unknown): Array<{ rule: string }> => ((r as { planWarnings?: Array<{ rule: string }> }).planWarnings ?? [])

  test("create in a database project warns PV-11 and stores the mission; without a database it does not", async () => {
    await ready
    const plain = await tx((t) => store.missions.create(t, { id: "2026-11-24_g14d-pv11-plain", title: "t", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows } as never, ROOT))
    expect(warningsOf(plain).filter((w) => w.rule === "PV-11")).toEqual([])
    const p = resolveDataPath(PROJECT, RUN)
    const r = openDataFile(p, { create: true })
    if ("missing" in r) throw new Error("fixture: data file not created")
    applySystemMigrations(r.db, { release: "1.3.7", now: () => Date.now() })
    r.db.close()
    const db = await tx((t) => store.missions.create(t, { id: "2026-11-24_g14d-pv11-db", title: "t", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows } as never, ROOT))
    expect(warningsOf(db).filter((w) => w.rule === "PV-11")).toHaveLength(1)
    expect(await tx((t) => store.missions.get("2026-11-24_g14d-pv11-db", t)?.mission.rows.length)).toBe(1)
  })
})
