/**
 * 1.3.6 row 39 (spec D section 6, back-compat rules BC-1..BC-6): a 1.3.5-shaped Mission Control store opened by 1.3.6
 * (design@1 pinned, nothing else touched) and the same store opened again by 1.3.5 (downgrade). Data-only: no store code
 * changed in 1.3.6 (spec D section 1, zero-diff list), so stage A builds the 1.3.5 content through this tree's MissionStore
 * and stage A' strips the type tables back to the 1.3.5 four, proven by the 1.3.5 hash.
 * Optional: MC_COMPAT_135_DS=<path of a 1.3.5 datum-studio package> builds stage A with that tree's SqliteStudioStore
 * and runs the T6 downgrade through it on a copy of the file (spec D 6.2 step 3).
 * Runs under `bun test` and unchanged under Electron's Node (test-harness.node.ts), like mission-store.test.ts.
 * Temp folders: ROW119A_TEST_DIR, else the OS temp folder. Nothing outside it is written.
 */
import { copyFileSync, existsSync, mkdirSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openSqlite } from "#sqlite"
import { canonicalJson, latestSchemaId, MIGRATIONS, sha256Hex, SqliteStudioStore, type StoreLogEntry } from "./index.ts"
import { BUILTIN_MISSION_TYPES, pinBuiltinMissionTypes, type MissionRowInput, type MissionTypeDoc, type NewMission } from "./mission/index.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("./test-harness.node.ts")) as unknown as typeof import("./test-harness.node.ts")
const { describe, test, expect, afterAll } = T

const BASE = process.env.ROW119A_TEST_DIR ?? join(tmpdir(), "row39-mc-compat-test")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(join(BASE, `${isBun ? "bun" : "node"}-`))
const RELEASE = "1.3.6"
/** The 1.3.5 literal of BUILTIN_MISSION_TYPES_SHA256 (1.3.5 builtin-types.ts:8; spec D P2). */
const BUILTIN_MISSION_TYPES_1_3_5_SHA256 = "f811045932f275204f5c909d07f36280e506ce6f5f19c80c73dc512c9f4b2ca3"
/** The 11 migration ids of 1.3.5 (mission-store.test.ts:107 in 1.3.5 numbering); 1.3.6 adds none (spec D D12). */
const MIGRATIONS_1_3_5 = [
  "20261106000000_datum_studio_init",
  "20261106120000_datum_template_guard",
  "20261107000000_datum_mission",
  "20261107120000_datum_output_verification",
  "20261108000000_datum_mission_gsp_tiers",
  "20261108120000_datum_mission_autonomous_decision",
  "20261112000000_datum_mission_document_link",
  "20261114000000_datum_decision_provenance",
  "20261117000000_datum_mission_row_contract",
  "20261117120000_datum_revision_retention",
  "20261117180000_datum_purge_fk_indexes",
]
const ID_0011 = "20261117180000_datum_purge_fk_indexes"
// 1.3.7 row 33 (moved in row 116): this tree registers 0012, so a store this tree opens carries 12 ids; the 1.3.6
// "no new migration" pin (spec D D12) holds only for the genuine 1.3.5 tree
const ID_0012 = "20261123000000_datum_mission_integrity"
const MIGRATIONS_1_3_7 = [...MIGRATIONS_1_3_5, ID_0012]
/** The four 1.3.5 types in shipped order (BC-2: indexes 0-3) and their phase ids (mission-store.test.ts:169-174). */
const OLD_TYPES = ["research", "debug", "feature-release", "document"] as const
type OldType = (typeof OLD_TYPES)[number]
const OLD_PHASES: Record<OldType, string[]> = {
  research: ["identification", "research", "synthesis", "report"],
  debug: ["reproduce", "diagnose", "fix", "verify"],
  "feature-release": ["identification", "research", "implementation", "verification", "release"],
  document: ["brief", "draft", "review", "publish"],
}
const DESIGN_PHASES = ["identification", "analysis", "hld", "lld", "review"]

let tick = 1_800_000_000_000
const clock = () => ++tick
const logs: StoreLogEntry[] = []

// ── the store API this file drives (this tree, or a genuine 1.3.5 tree under MC_COMPAT_135_DS) ─────────────────

type StoreLib = { SqliteStudioStore: typeof SqliteStudioStore }
type Store = SqliteStudioStore
type Tx = Parameters<Parameters<Store["transaction"]>[0]>[0]

const LOCAL: StoreLib = { SqliteStudioStore }
const TREE_135 = process.env.MC_COMPAT_135_DS
let GENUINE: StoreLib | null = null
if (TREE_135) {
  GENUINE = (await import(join(TREE_135, "src", "store", "index.ts"))) as unknown as StoreLib
  console.log(`[compat] 1.3.5 tree set: ${TREE_135}`)
} else {
  console.log("[compat] 1.3.5 tree not set")
}

const testIfGenuine: typeof test = GENUINE
  ? test
  : ((test as unknown as { skip?: typeof test }).skip ?? ((name: string) => console.log(`[compat] SKIPPED: ${name}`)))

const opened: Store[] = []
async function openWith(lib: StoreLib, dir: string): Promise<Store> {
  const s = new lib.SqliteStudioStore()
  await s.open(dir, { release: lib === LOCAL ? RELEASE : "1.3.5", log: (e) => logs.push(e), agentClock: clock })
  opened.push(s)
  return s
}
async function closeStore(s: Store) {
  await s.close()
  opened.splice(opened.indexOf(s), 1)
}
afterAll(async () => {
  for (const s of opened) await s.close()
})

const tx = <R>(s: Store, fn: (t: Tx) => R) => s.transaction(async (t) => fn(t))

/** A StoreError of either tree carries `code`; instanceof would fail across trees, so the code is compared. */
async function refused(label: string, p: Promise<unknown>, code: string): Promise<void> {
  try {
    await p
  } catch (e) {
    const got = (e as { code?: unknown })?.code
    if (got !== code) throw new Error(`${label}: expected ${code}, got ${String(got)} ${e instanceof Error ? e.message : String(e)}`)
    console.log(`[compat] refused ${label}: ${code}`)
    return
  }
  throw new Error(`${label}: expected ${code}, nothing thrown`)
}

// ── fixtures ────────────────────────────────────────────────────────────────

const PROJECT = { dir: "/private/tmp/claude-501/row39/project" }
const PERSON = { attested: true }
const U1 = { id: "U1", by: "user" as const, date: "2026-11-20", text: "User approves the blueprint" }
const C1 = { id: "C1", by: "controller" as const, date: "2026-11-20", text: "Controller changes the plan after approval" }

function row(id: string, phase: string, kind: MissionRowInput["kind"], over: Partial<MissionRowInput> = {}): MissionRowInput {
  return { id, phase, kind, title: `Row ${id} ${kind}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass", ...over }
}
function mission(id: string, type: string, rows: MissionRowInput[], over: Partial<NewMission> = {}): NewMission {
  return { id, title: `Mission ${id}`, type, owner: "master-controller", project: PROJECT, rows, ...over }
}

/** Per old type: the six [phase, kind] rows of M-run (row 6 is a gate so it can be re-phased), row 7 and row 6's new phase. */
const PLAN: Record<OldType, { rows: Array<[string, MissionRowInput["kind"]]>; row7: [string, MissionRowInput["kind"]]; rephase6: string }> = {
  research: { rows: [["identification", "intake"], ["research", "research"], ["research", "research"], ["synthesis", "synthesis"], ["report", "report"], ["report", "gate"]], row7: ["report", "review"], rephase6: "synthesis" },
  debug: { rows: [["reproduce", "reproduce"], ["diagnose", "diagnose"], ["fix", "fix"], ["fix", "test"], ["verify", "report"], ["verify", "gate"]], row7: ["verify", "review"], rephase6: "fix" },
  "feature-release": { rows: [["identification", "intake"], ["research", "research"], ["implementation", "implementation"], ["verification", "test"], ["release", "release"], ["release", "gate"]], row7: ["verification", "review"], rephase6: "verification" },
  document: { rows: [["brief", "intake"], ["draft", "draft"], ["draft", "research"], ["review", "review"], ["publish", "publish"], ["publish", "gate"]], row7: ["review", "test"], rephase6: "review" },
}
const RUN_ID = (t: string) => `2026-11-20_m-run-${t}`
const M_DRAFT = "2026-11-20_m-draft"
const M_PAUSED = "2026-11-20_m-paused"
const M_DONE = "2026-11-20_m-done"
const M_CANCELLED = "2026-11-20_m-cancelled"
const ALL_FIXTURE = [...OLD_TYPES.map(RUN_ID), M_DRAFT, M_PAUSED, M_DONE, M_CANCELLED]
const FIXTURE_TYPE: Record<string, OldType> = { ...Object.fromEntries(OLD_TYPES.map((t) => [RUN_ID(t), t])), [M_DRAFT]: "feature-release", [M_PAUSED]: "debug", [M_DONE]: "research", [M_CANCELLED]: "document" }

/** A running mission with rows in every status (spec D 6.2 step 1); used for M-run-<type> and the T6 design mission. */
async function buildRunning(s: Store, id: string, type: string, rows: Array<[string, MissionRowInput["kind"]]>, lock: string, request: boolean) {
  const M = s.missions
  // 1.3.7 (TM-1a): this tree's MissionStore builds the fixture, so it follows the 1.3.7 plan rules where they refuse
  // the 1.3.6 call shape: the gate row's agent is controller (PV-07), and row 1 is closed in a later job than its
  // start (DONE_WITHOUT_START). The stored content is still a mission a 1.3.5/1.3.6 store writes and reads.
  await tx(s, (t) => M.create(t, mission(id, type, rows.map(([p, k], i) => row(String(i + 1), p, k, { ...(i === 5 ? { deps: ["1:B"] } : {}), ...(k === "gate" ? { agent: "controller" } : {}) })), { decisions: [U1, C1] }), PERSON))
  await tx(s, (t) => M.approve(t, id, "U1"))
  await tx(s, (t) => M.updateRows(t, id, [{ id: "1", status: "running" }]))
  await tx(s, (t) =>
    M.updateRows(t, id, [
      { id: "1", status: "done", note: "fixture: done" },
      { id: "2", status: "running" },
      { id: "2", status: "needs-review" },
      { id: "3", status: "running" },
      { id: "3", acquire: [lock] },
      { id: "4", status: "blocked", note: "fixture: waiting on input" },
    ]),
  )
  await tx(s, (t) => M.updateRows(t, id, [{ id: "5", status: "dropped", note: "fixture: not needed" }], { decision: "C1" }))
  await tx(s, (t) => M.recordFinding(t, id, { id: "3-M1", severity: "medium", title: "Fixture finding", sourceRow: "3", ownerRow: "4", status: "open" }))
  if (request)
    await tx(s, (t) =>
      M.requestDecision(t, id, {
        id: "D-1",
        question: "Which release channel?",
        options: [
          { id: "A", label: "Menu patch", consequence: "Fast" },
          { id: "B", label: "Full installer", consequence: "Slow" },
        ],
        recommended: "A",
        blockingRows: ["6"],
      }),
    )
}

/** Stage A (spec D 6.2 step 1): the 1.3.5 content, built through `lib`. */
async function buildStageA(lib: StoreLib, dir: string) {
  const s = await openWith(lib, dir)
  const M = s.missions
  for (const t of OLD_TYPES) await buildRunning(s, RUN_ID(t), t, PLAN[t].rows, `fixture/${t}`, t === "feature-release")
  await tx(s, (t) => M.create(t, mission(M_DRAFT, "feature-release", [row("1", "identification", "intake"), row("2", "research", "research", { deps: ["1:B"] })], { decisions: [U1] }), PERSON))
  await tx(s, (t) => M.create(t, mission(M_PAUSED, "debug", [row("1", "reproduce", "reproduce"), row("2", "diagnose", "diagnose", { deps: ["1:B"] })], { decisions: [U1] }), PERSON))
  await tx(s, (t) => M.approve(t, M_PAUSED, "U1"))
  await tx(s, (t) => M.updateRows(t, M_PAUSED, [{ id: "1", status: "running" }]))
  await tx(s, (t) => M.setStatus(t, M_PAUSED, "paused", { note: "fixture: owner pause" }))
  await tx(s, (t) => M.create(t, mission(M_DONE, "research", [row("1", "identification", "intake")], { decisions: [U1] }), PERSON))
  await tx(s, (t) => M.approve(t, M_DONE, "U1"))
  await tx(s, (t) => M.updateRows(t, M_DONE, [{ id: "1", status: "running" }]))
  await tx(s, (t) => M.updateRows(t, M_DONE, [{ id: "1", status: "done", note: "fixture: done" }])) // TM-1a: later job
  await tx(s, (t) => M.setStatus(t, M_DONE, "done"))
  await tx(s, (t) => M.create(t, mission(M_CANCELLED, "document", [row("1", "brief", "intake")], { decisions: [U1, C1] }), PERSON))
  await tx(s, (t) => M.setStatus(t, M_CANCELLED, "cancelled", { decision: "C1" }))
  const snap = Object.fromEntries(ALL_FIXTURE.map((id) => [id, JSON.stringify(M.get(id)!.mission)]))
  const status = Object.fromEntries(ALL_FIXTURE.map((id) => [id, M.get(id)!.mission.status]))
  await closeStore(s)
  return { snap, status }
}

const MISSION_DATA_TABLES = [
  "mission",
  "mission_decision",
  "mission_decision_request",
  "mission_document",
  "mission_event",
  "mission_finding",
  "mission_lock",
  "mission_message",
  "mission_report",
  "mission_row",
  "mission_row_checkpoint",
  "mission_row_dep",
  "mission_session",
  "mission_snapshot",
]
/** contentSha pattern of mission-store.test.ts:587 over every mission data table (not the type tables, not FTS). */
function missionSha(file: string): string {
  const db = openSqlite(file, { readonly: true })
  try {
    return sha256Hex(JSON.stringify(MISSION_DATA_TABLES.map((n) => db.all(`SELECT * FROM "${n}"`).map((r) => JSON.stringify(r)).sort())))
  } finally {
    db.close()
  }
}
function storedTypes(file: string): Array<{ id: string; version: number; sha: string; definition: MissionTypeDoc; phases: number }> {
  const db = openSqlite(file, { readonly: true })
  try {
    return db
      .all<{ id: string; version: number; definition_sha256: string; definition: string; n: number }>(
        "SELECT t.id, t.version, t.definition_sha256, t.definition, (SELECT count(*) FROM mission_type_phase p WHERE p.type_id = t.id AND p.type_version = t.version) AS n FROM mission_type t ORDER BY t.id",
      )
      .map((r) => ({ id: r.id, version: Number(r.version), sha: r.definition_sha256, definition: JSON.parse(r.definition) as MissionTypeDoc, phases: Number(r.n) }))
  } finally {
    db.close()
  }
}
function copyStore(fromDir: string, toDir: string) {
  mkdirSync(toDir, { recursive: true })
  for (const f of ["datum-studio.sqlite", "datum-studio.sqlite-wal", "datum-studio.sqlite-shm"]) if (existsSync(join(fromDir, f))) copyFileSync(join(fromDir, f), join(toDir, f))
}

const DIR = join(RUN, "compat")
const FILE = join(DIR, "datum-studio.sqlite")
const DESIGN = BUILTIN_MISSION_TYPES.find((t) => t.id === "design")!

// ── stage A and A' (built once, before the cases) ───────────────────────────

const stageA = await buildStageA(GENUINE ?? LOCAL, DIR)
let fixtureSha = ""
{
  const db = openSqlite(FILE)
  try {
    expect(db.get<{ n: number }>("SELECT count(*) AS n FROM mission WHERE type_id = 'design'")!.n).toBe(0)
    if (!GENUINE) {
      // Stage A' (6.2 step 2): no delete trigger guards these tables and no mission references design.
      db.run("DELETE FROM mission_type_phase WHERE type_id = 'design'")
      db.run("DELETE FROM mission_type WHERE id = 'design'")
    }
    expect(db.all<{ id: string }>("SELECT id FROM migration ORDER BY id").map((r) => r.id)).toEqual(GENUINE ? MIGRATIONS_1_3_5 : MIGRATIONS_1_3_7) // 1.3.7 row 33 (moved in row 116)
  } finally {
    db.close()
  }
  const types = storedTypes(FILE)
  expect(types.map((t) => `${t.id}@${t.version}:${t.phases}`)).toEqual(["debug@1:4", "document@1:4", "feature-release@1:5", "research@1:4"])
  const byId = Object.fromEntries(types.map((t) => [t.id, t.definition]))
  const storedSha = sha256Hex(canonicalJson(OLD_TYPES.map((id) => byId[id])))
  console.log(`[compat] stage A' (${GENUINE ? "genuine 1.3.5 tree" : "in-test"}): stored four types sha ${storedSha}`)
  expect(storedSha).toBe(BUILTIN_MISSION_TYPES_1_3_5_SHA256)
  fixtureSha = missionSha(FILE)
  console.log(`[compat] stage A' fixtureSha ${fixtureSha}, ${ALL_FIXTURE.length} missions`)
}

// ── cases ───────────────────────────────────────────────────────────────────

describe("1.3.6 Mission Control types: back-compat with a 1.3.5 store and downgrade (spec D section 6)", () => {
  test("P2 guard: the shipped array starts with the frozen 1.3.5 four and ends with design (BC-1, BC-2)", () => {
    expect(sha256Hex(canonicalJson(BUILTIN_MISSION_TYPES.slice(0, 4)))).toBe(BUILTIN_MISSION_TYPES_1_3_5_SHA256)
    expect(BUILTIN_MISSION_TYPES.map((t) => t.id)).toEqual([...OLD_TYPES, "design"])
  })

  test("T1 upgrade pin: only design@1 is inserted; mission data untouched; schema version unchanged", () => {
    const db = openSqlite(FILE)
    const seen: string[] = []
    try {
      const r = pinBuiltinMissionTypes(db, clock(), (_l, _s, e) => seen.push(String((e as { code?: unknown })?.code)), BUILTIN_MISSION_TYPES)
      console.log(`[compat] T1 1.3.6 pin on the 1.3.5 store: ${JSON.stringify(r)} log ${JSON.stringify(seen)}`)
      expect(r).toEqual({ pinned: ["design@1"], changed: [] })
      expect(seen).not.toContain("MISSION_TYPE_CHANGED")
      expect(db.get<{ value: string }>("SELECT value FROM store_meta WHERE key = 'schema_version'")!.value).toBe(GENUINE ? ID_0011 : ID_0012) // 1.3.7 row 33 (moved in row 116)
    } finally {
      db.close()
    }
    const types = storedTypes(FILE)
    expect(types.length).toBe(5)
    expect(types.find((t) => t.id === "design")!.sha).toBe(sha256Hex(canonicalJson(DESIGN)))
    expect(missionSha(FILE)).toBe(fixtureSha)
    expect(latestSchemaId()).toBe(ID_0012) // 1.3.7 row 33 (moved in row 116)
    expect(MIGRATIONS.map((m) => m.id)).toEqual(MIGRATIONS_1_3_7) // 1.3.7 row 33 (moved in row 116)
  })

  test("T2 old missions read unchanged under 1.3.6; a new mission of an old type pins version 1", async () => {
    const s = await openWith(LOCAL, DIR)
    const M = s.missions
    expect(missionSha(FILE)).toBe(fixtureSha) // the 1.3.6 open rewrites no mission data
    for (const id of ALL_FIXTURE) {
      const got = M.get(id)!
      expect([got.mission.type, got.mission.typeVersion]).toEqual([FIXTURE_TYPE[id], 1])
      expect(got.derived.phases.map((p) => p.id)).toEqual(OLD_PHASES[FIXTURE_TYPE[id]!])
      expect(JSON.stringify(got.mission)).toBe(stageA.snap[id]!) // rows, notes, decisions, findings, locks
    }
    const fr = M.get(RUN_ID("feature-release"))!.mission
    expect(fr.rows.map((r) => r.status)).toEqual(["done", "needs-review", "running", "blocked", "dropped", "pending"])
    expect(fr.locks!.map((l) => `${l.resource}:${l.row}`)).toEqual(["fixture/feature-release:3"])
    expect(fr.findings!.map((f) => `${f.id}:${f.status}`)).toEqual(["3-M1:open"])
    expect(M.listDecisionRequests(RUN_ID("feature-release")).map((r) => `${r.id}:${r.status}`)).toEqual(["D-1:open"])
    for (const t of OLD_TYPES) {
      const id = `2026-11-20_new-${t}`
      await tx(s, (x) => M.create(x, mission(id, t, [row("1", PLAN[t].rows[0]![0], PLAN[t].rows[0]![1])])))
      expect(M.get(id)!.mission.typeVersion).toBe(1)
    }
    await closeStore(s)
  })

  test("T3 old missions keep working: approve, resume, every row transition, drift, finding fixed, close; closed stay closed", async () => {
    const s = await openWith(LOCAL, DIR)
    const M = s.missions
    expect((await tx(s, (t) => M.approve(t, M_DRAFT, "U1"))).status).toBe("approved")
    expect((await tx(s, (t) => M.setStatus(t, M_PAUSED, "running"))).to).toBe("running")
    for (const type of OLD_TYPES) {
      const id = RUN_ID(type)
      const p = PLAN[type]
      // 1.3.7 (C54, moved in row 116): B5 locks a row's phase after approval, so the 1.3.6 in-place re-phase of gate
      // row 6 is refused by design; the old mission re-phases by retire plus add instead (row 8 replaces row 6)
      await refused(`re-phase row 6 of ${type} after approval`, tx(s, (t) => M.updateRows(t, id, [{ id: "6", set: { phase: p.rephase6 } }], { decision: "C1" })), "ROW_REWRITE_REFUSED")
      expect(M.get(id)!.mission.rows.find((r) => r.id === "6")!.phase).toBe(p.rows[5]![0])
      await tx(s, (t) =>
        M.updateRows(t, id, [
          { id: "2", status: "done", note: "reviewed" },
          { id: "3", release: [`fixture/${type}`] },
          { id: "3", status: "done", note: "checked" },
          { id: "4", status: "running" },
        ]),
      )
      await tx(s, (t) => M.updateRows(t, id, [{ id: "4", status: "done", note: "unblocked and checked" }])) // 1.3.7: later job (DONE_WITHOUT_START)
      if (type === "feature-release") {
        await refused("row 6 while D-1 is open", tx(s, (t) => M.updateRows(t, id, [{ id: "6", status: "running" }])), "DECISION_PENDING")
        const ans = await tx(s, (t) => M.answerDecision(t, id, "D-1", { option: "A", by: "user", decisionId: "U2" }, PERSON))
        expect(ans.released).toEqual(["6"])
      }
      // after D-1 is answered (feature-release), gate row 6 is re-phased by retire plus add: row 8 replaces it
      await tx(s, (t) =>
        M.updateRows(
          t,
          id,
          [
            { id: "8", add: row("8", p.rephase6, "gate", { agent: "controller", deps: ["1:B"] }), replaces: "6" },
            { id: "6", status: "dropped", note: "re-phased: replaced by row 8" },
          ],
          { decision: "C1" },
        ),
      )
      // 1.3.7 FX-10 (FX-8, C77 F-2): row 8 is planned under the 1.3.7 rules (added by this tree's store), so the gate
      // closes only on the person's answer to a request that names it, given after the plan's approval
      await tx(s, (t) =>
        M.requestDecision(t, id, {
          id: "D-2",
          question: `Gate 8 of ${type} passed?`,
          options: [
            { id: "pass", label: "Gate passed", consequence: "Row 8 closes" },
            { id: "hold", label: "Hold", consequence: "Row 8 stays open" },
          ],
          blockingRows: ["8"],
        }),
      )
      await tx(s, (t) => M.answerDecision(t, id, "D-2", { option: "pass", by: "user", decisionId: "U3" }, PERSON))
      await tx(s, (t) => M.updateRows(t, id, [{ id: "8", status: "running" }]))
      await tx(s, (t) => M.updateRows(t, id, [{ id: "8", status: "done", note: "gate passed" }])) // 1.3.7: closed in a later job than its start (DONE_WITHOUT_START)
      await tx(s, (t) => M.updateRows(t, id, [{ id: "7", add: row("7", p.row7[0], p.row7[1]) }], { decision: "C1" }))
      await tx(s, (t) => M.updateRows(t, id, [{ id: "7", status: "running" }]))
      await tx(s, (t) => M.updateRows(t, id, [{ id: "7", status: "done", note: "added row checked" }])) // 1.3.7: later job (DONE_WITHOUT_START)
      await tx(s, (t) => M.recordFinding(t, id, { id: "3-M1", severity: "medium", title: "Fixture finding", sourceRow: "3", ownerRow: "4", status: "fixed" }))
      const got = M.get(id)!
      // 1.3.7 (C54): the re-phase shows as a replacement row with replaces, the old row dropped; nothing changed in place
      expect(got.derived.drift.rows.map((r) => `${r.row}:${r.decision}:${r.replaces ?? "-"}`).sort()).toEqual(["7:C1:-", "8:C1:6"])
      expect(got.derived.drift.dropped.map((r) => `${r.row}:${r.decision}`).sort()).toEqual(["5:C1", "6:C1"])
      expect(got.derived.drift.changed.map((r) => `${r.row}:${r.decision}:${r.fields.join(",")}`)).toEqual([])
      expect(got.mission.rows.find((r) => r.id === "8")!.phase).toBe(p.rephase6)
      expect(got.mission.findings!.map((f) => `${f.id}:${f.status}`)).toEqual(["3-M1:fixed"])
      const done = await tx(s, (t) => M.setStatus(t, id, "done"))
      expect([done.from, done.to]).toEqual(["running", "done"])
      console.log(`[compat] T3 ${type}: closed; drift ${JSON.stringify({ rows: got.derived.drift.rows.length, dropped: got.derived.drift.dropped.length, changed: got.derived.drift.changed.length })}`)
    }
    const C2 = { id: "C2", by: "controller" as const, date: "2026-11-20", text: "late write" }
    await refused("write to M-done", tx(s, (t) => M.recordDecision(t, M_DONE, C2)), "MISSION_CLOSED")
    await refused("write to M-cancelled", tx(s, (t) => M.recordDecision(t, M_CANCELLED, C2)), "MISSION_CLOSED")
    await closeStore(s)
  })

  const D1 = "2026-11-20_design-e2e"
  test("T4 design works end to end: five phases, rows to done in dep order; no implementation kind", async () => {
    const s = await openWith(LOCAL, DIR)
    const M = s.missions
    const rows: Array<[string, MissionRowInput["kind"]]> = [
      ["identification", "intake"],
      ["analysis", "synthesis"],
      ["hld", "draft"],
      ["lld", "draft"],
      ["review", "review"],
    ]
    await tx(s, (t) => M.create(t, mission(D1, "design", rows.map(([p, k], i) => row(String(i + 1), p, k, i > 0 ? { deps: [`${i}:B`] } : {})), { decisions: [U1] }), PERSON))
    expect(M.get(D1)!.derived.phases.map((p) => p.id)).toEqual(DESIGN_PHASES)
    await tx(s, (t) => M.approve(t, D1, "U1"))
    // 1.3.7 (C54, row 116): each row is closed in a later job than its start (DONE_WITHOUT_START)
    for (let i = 1; i <= 5; i++) {
      await tx(s, (t) => M.updateRows(t, D1, [{ id: String(i), status: "running" }]))
      await tx(s, (t) => M.updateRows(t, D1, [{ id: String(i), status: "done", note: `phase ${rows[i - 1]![0]} checked` }]))
    }
    const got = M.get(D1)!
    expect(got.derived.phases.map((p) => `${p.id}:${p.rows.join(",")}`)).toEqual(["identification:1", "analysis:2", "hld:3", "lld:4", "review:5"])
    expect(got.derived.progress).toEqual({ done: 5, total: 5 })
    await refused("implementation row in a design mission", tx(s, (t) => M.create(t, mission("2026-11-20_design-bad", "design", [row("1", "lld", "implementation")]))), "KIND_NOT_ALLOWED")
    await closeStore(s)
  })

  test("T5 grade decision is findable by list q; a regrade supersedes (append-only); then the T4 mission closes", async () => {
    const s = await openWith(LOCAL, DIR)
    const M = s.missions
    // The grade is recorded while the mission is open: a done mission refuses every write (MISSION_CLOSED, T3).
    await tx(s, (t) => M.recordDecision(t, D1, { id: "C2", by: "controller", date: "2026-11-20", text: "Grade G3 Enterprise; workflow design; criteria: design deliverables" }))
    const hit = M.list({ q: "Grade G3" })
    console.log(`[compat] T5 list q "Grade G3": ${JSON.stringify(hit.items.map((i) => [i.id, i.snippet]))}`)
    expect(hit.items.map((i) => i.id)).toEqual([D1])
    await tx(s, (t) => M.recordDecision(t, D1, { id: "C3", by: "controller", date: "2026-11-20", text: "Grade G2 Standard; workflow design; criteria: regrade after review", supersedes: ["C2"] }))
    const ds = M.get(D1)!.mission.decisions ?? []
    expect(ds.find((d) => d.id === "C2")!.text).toBe("Grade G3 Enterprise; workflow design; criteria: design deliverables")
    expect(ds.find((d) => d.id === "C3")!.supersedes).toEqual(["C2"])
    expect(M.list({ q: "Grade G2" }).items.map((i) => i.id)).toEqual([D1])
    const done = await tx(s, (t) => M.setStatus(t, D1, "done"))
    expect([done.from, done.to]).toEqual(["running", "done"])
    await closeStore(s)
  })

  const D2 = "2026-11-20_design-downgrade"
  let t6: { drive: (st: Store, label: string) => Promise<void>; designSha: string; genuineDir: string } | undefined
  test("T6 downgrade to 1.3.5: the 1.3.5 pin changes nothing; a running design mission still reads, moves and closes", async () => {
    const s = await openWith(LOCAL, DIR)
    await buildRunning(s, D2, "design", [["identification", "intake"], ["analysis", "synthesis"], ["hld", "draft"], ["lld", "draft"], ["review", "review"], ["review", "gate"]], "design/hld", false)
    const before = JSON.stringify(s.missions.get(D2)!.mission)
    await closeStore(s)
    const designSha = storedTypes(FILE).find((t) => t.id === "design")!.sha
    const genuineDir = join(RUN, "compat-135")
    copyStore(DIR, genuineDir) // the genuine 1.3.5 run below works on its own copy

    const db = openSqlite(FILE)
    const seen: string[] = []
    try {
      const r = pinBuiltinMissionTypes(db, clock(), (_l, _s, e) => seen.push(String((e as { code?: unknown })?.code)), BUILTIN_MISSION_TYPES.slice(0, 4))
      console.log(`[compat] T6 1.3.5 pin (shipped slice 0..3) on the 1.3.6 store: ${JSON.stringify(r)} log ${JSON.stringify(seen)}`)
      expect(r).toEqual({ pinned: [], changed: [] })
      expect(seen).toEqual([])
    } finally {
      db.close()
    }
    const after = storedTypes(FILE).find((t) => t.id === "design")!
    expect([after.sha, after.phases]).toEqual([designSha, 5])

    const drive = async (st: Store, label: string) => {
      const M = st.missions
      const got = M.get(D2)!
      expect(JSON.stringify(got.mission)).toBe(before)
      expect(got.derived.phases.map((p) => p.id)).toEqual(DESIGN_PHASES)
      await tx(st, (t) =>
        M.updateRows(t, D2, [
          { id: "2", status: "done", note: "reviewed" },
          { id: "3", release: ["design/hld"] },
          { id: "3", status: "done", note: "checked" },
          { id: "4", status: "running" },
          { id: "6", status: "running" },
        ]),
      )
      // 1.3.7 FX-10 (FX-8, C77 F-2): gate row 6 was planned by this tree's store, so it closes only on the person's
      // answer to a request that names it, given after the plan's approval (1.3.5 accepts the request and answer too)
      await tx(st, (t) =>
        M.requestDecision(t, D2, {
          id: "D-1",
          question: "Design gate passed?",
          options: [
            { id: "pass", label: "Gate passed", consequence: "Row 6 closes" },
            { id: "hold", label: "Hold", consequence: "Row 6 stays open" },
          ],
          blockingRows: ["6"],
        }),
      )
      await tx(st, (t) => M.answerDecision(t, D2, "D-1", { option: "pass", by: "user", decisionId: "U2" }, PERSON))
      // 1.3.7 (C54, row 116): closed in a later job than the start (DONE_WITHOUT_START); 1.3.5 accepts both shapes
      const closed = await tx(st, (t) =>
        M.updateRows(t, D2, [
          { id: "4", status: "done", note: "unblocked and checked" },
          { id: "6", status: "done", note: "gate passed" },
        ]),
      )
      expect(closed.results.map((r) => r.ok)).toEqual([true, true])
      await tx(st, (t) => M.recordDecision(t, D2, { id: "C2", by: "controller", date: "2026-11-20", text: `Downgrade check under ${label}` }))
      const done = await tx(st, (t) => M.setStatus(t, D2, "done"))
      expect([done.from, done.to]).toEqual(["running", "done"])
      expect((M.get(D2)!.mission.locks ?? []).filter((l) => l.releasedAt === undefined)).toEqual([]) // the lock was released
      console.log(`[compat] T6 ${label}: design mission read, moved and closed`)
    }

    const n = logs.length
    const local = await openWith(LOCAL, DIR)
    await drive(local, "1.3.6 store after the 1.3.5 pin")
    await closeStore(local)
    expect(logs.slice(n).filter((e) => ["STORE_SCHEMA_NEWER", "MISSION_TYPE_CHANGED"].includes(String(e.context?.code)))).toEqual([])

    t6 = { drive, designSha, genuineDir }
  })

  // Second half of T6: skipped visibly (not a silent pass) unless MC_COMPAT_135_DS names a genuine 1.3.5 datum-studio tree.
  // (bun: test.skip, reported as a skip; the node harness has none, so it logs the skip instead.)
  testIfGenuine("T6b genuine 1.3.5 SqliteStudioStore downgrade (skipped: MC_COMPAT_135_DS not set)", async () => {
    const { drive, designSha, genuineDir } = t6!
    const m = logs.length
    const old = await openWith(GENUINE!, genuineDir)
    await drive(old, "genuine 1.3.5 SqliteStudioStore")
    await closeStore(old)
    const codes = logs.slice(m).map((e) => String(e.context?.code))
    expect(codes.filter((c) => c === "STORE_SCHEMA_NEWER" || c === "MISSION_TYPE_CHANGED")).toEqual([])
    const kept = storedTypes(join(genuineDir, "datum-studio.sqlite")).find((t) => t.id === "design")!
    expect([kept.sha, kept.phases]).toEqual([designSha, 5])
    // BC-6 re-upgrade: 1.3.6 finds design@1 pinned with an equal sha and skips it.
    const rdb = openSqlite(join(genuineDir, "datum-studio.sqlite"))
    try {
      expect(pinBuiltinMissionTypes(rdb, clock(), () => {}, BUILTIN_MISSION_TYPES)).toEqual({ pinned: [], changed: [] })
    } finally {
      rdb.close()
    }
  })
})
