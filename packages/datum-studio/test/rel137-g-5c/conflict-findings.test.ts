/**
 * Swarm 1.3.7 group G row G-5c: new source conflicts of one `studio_data_upsert` call become ONE mission finding
 * (delta conflict findings F-1..F-8, tests T-1..T-7; owner rule U14 item 4: S9 and S10 rows still close with open
 * conflicts; a finding failure never fails the upsert; resolving all conflicts of that call turns the finding fixed).
 *
 * The finding goes through the real `MissionStore.recordFinding` path (`conflictFindingSink` over a real
 * `SqliteStudioStore`), except where a fake sink stands for a failing store (T-4) or counts calls.
 *
 * Runs under bun (`bun test`). Fixtures live in the OS temp folder only.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import type { MissionPathDeps } from "../../src/data-store/data-path.ts"
import { applyProjectMigration, type MigrateContext } from "../../src/data-store/migrate.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import { upsertData, type UpsertDeps } from "../../src/data-store/upsert.ts"
import { CONFLICT_FINDING_SEVERITY, conflictFindingSink, type ConflictFindingSink } from "../../src/data-store/upsert-finding.ts"
import type { DataMigrationStep, DataUpsertInput } from "../../src/data-store/types.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { MissionFinding } from "../../src/store/mission/types.ts"
import type { StoreTx } from "../../src/store/types.ts"

const BASE = realpathSync(mkdtempSync(join(tmpdir(), "g5c-bun-")))
const AT = "2026-11-24T10:00:00.000Z"
const DESC = "Daftar vendor yang memasok perangkat untuk proyek ini."
let n = 0
let tick = 1_900_000_000_000

const store = new SqliteStudioStore()
await store.open(join(BASE, "store"), { release: "1.3.7", log: () => {}, agentClock: () => (tick += 10) })
afterAll(async () => {
  await store.close()
})
const MS = store.missions
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))

/** Row ids are numeric (mission schema); rows 9 and 10 are the workflow's S9 check and S10 render rows. */
const STAGE: Record<string, string> = { "4": "S4 collect and upsert project data", "9": "S9 check the document against the data", "10": "S10 render the deliverable" }
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: STAGE[id] ?? `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })

interface Fx {
  mission: string
  proj: string
  host: DataStoreHost
  deps: MissionPathDeps
  logs: { level: string; source: string; context: Record<string, unknown> }[]
  up: (i: Partial<DataUpsertInput>, extra?: Partial<UpsertDeps>) => ReturnType<typeof upsertData>
  q: <R = Record<string, unknown>>(sql: string, p?: (string | number)[]) => R[]
  findings: () => { finding_id: string; severity: string; title: string; source_row: string; owner_row: string | null; status: string; evidence: string | null }[]
}

/** A running mission (rows 4, 9 = S9, 10 = S10; row 4 running) whose project holds the database, sources, vendor concepts and table. */
async function fixture(): Promise<Fx> {
  const mission = `2026-11-24_g5c-${++n}`
  const root = join(BASE, `s${n}`)
  const proj = join(root, "proj")
  mkdirSync(proj, { recursive: true })
  const deps: MissionPathDeps = { projectDirOf: (m) => (m === mission || m === `${mission}-other` ? proj : undefined), fileRoot: root }
  await tx((t) => {
    MS.create(t, { id: mission, title: `Mission ${mission}`, type: "feature-release", owner: "master-controller", project: { dir: proj }, rows: [row("4"), row("9"), row("10")], decisions: [{ id: "U1", by: "user", date: "2026-11-24", text: "approve the plan" }] } as never, { attested: true })
    MS.approve(t, mission, "U1")
    MS.updateRows(t, mission, [{ id: "4", status: "running" }])
  })
  const host = new DataStoreHost()
  const scratch = join(root, "scratch")
  mkdirSync(scratch)
  const ctx: MigrateContext = { mission, row: "S3", release: "1.3.7-test", now: () => Date.UTC(2026, 10, 24, 9, 0, 0), scratchDir: scratch }
  host.openMission(mission, deps, { create: true })
  host.readMission(mission, deps, (db) => applySystemMigrations(db, { release: "1.3.7-test", now: () => 1_764_000_000_000 }))
  await host.writeMission(mission, deps, (db) => {
    for (const id of ["SRC-013", "SRC-021"]) {
      db.run(`INSERT INTO "meta_source" ("id", "path", "sha256", "register_line", "status", "mission", "mission_row", "created_at", "updated_at") VALUES (?, ?, ?, 3, 'active', ?, NULL, ?, ?)`, [id, `sources/${id}.csv`, "b".repeat(64), mission, AT, AT])
    }
    for (const [id, type, unit] of [
      ["vendor.name", "text", null],
      ["vendor.country", "text", null],
      ["vendor.unit_price", "money", "IDR"],
    ] as const) {
      const [e, a] = id.split(".")
      db.run(
        `INSERT INTO meta_concept (id, entity, attribute, term, type, unit, description, promoted, status, mission, mission_row, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'active', ?, 'S2', ?, ?)`,
        [id, e!, a!, a!, type, unit, "Konsep uji yang menjelaskan atribut ini dengan cukup panjang.", mission, AT, AT],
      )
    }
  })
  const step: DataMigrationStep = { step: "createEntity", entity: "vendor", naturalKey: ["vendor.name"], description: DESC }
  host.readMission(mission, deps, (db) => applyProjectMigration(db, host.pathFor(mission, deps), { name: "base", description: "Migrasi uji untuk tabel entitas proyek.", steps: [step] }, ctx))
  const logs: Fx["logs"] = []
  const up: Fx["up"] = (i, extra = {}) =>
    upsertData({ mission, row: "4", entity: "vendor", ...i } as DataUpsertInput, {
      host,
      paths: deps,
      now: () => new Date(AT),
      log: (level, source, _e, context) => logs.push({ level, source, context }),
      findings: conflictFindingSink(store, { actor: "coder" }),
      ...extra,
    })
  const q: Fx["q"] = (sql, p = []) => host.readMission(mission, deps, (db) => db.all(sql, p)) as never
  const findings: Fx["findings"] = () =>
    (store as unknown as { q(): { all(sql: string, p: unknown[]): never } }).q().all("SELECT finding_id, severity, title, source_row, owner_row, status, evidence FROM mission_finding WHERE mission_id = ? ORDER BY finding_id", [mission])
  return { mission, proj, host, deps, logs, up, q, findings }
}

const HIK = { "vendor.name": "Hikvision CN", "vendor.country": "China", "vendor.unit_price": "Rp 15.000", source_ref: "SRC-013#p=12" }
const DAHUA = { "vendor.name": "Dahua", "vendor.country": "China", "vendor.unit_price": "Rp 9.000", source_ref: "SRC-013#p=13" }
/** Three differing values from SRC-021: two on Hikvision (country, price), one on Dahua (price). */
const THREE = [
  { "vendor.name": "Hikvision CN", "vendor.country": "Tiongkok", "vendor.unit_price": "17.500", source_ref: "SRC-021#line=9" },
  { "vendor.name": "Dahua", "vendor.unit_price": "9.500", source_ref: "SRC-021#line=10" },
]
const openConflicts = (fx: Fx) => fx.q<{ id: string; upsert_id: string; candidate_value_id: string; accepted_value_id: string }>(`SELECT id, upsert_id, candidate_value_id, accepted_value_id FROM meta_conflict WHERE status = 'open' ORDER BY id`)

/** Counts calls and keeps what was sent; optionally fails. */
function fakeSink(fail?: () => Error): ConflictFindingSink & { calls: { mission: string; finding: MissionFinding }[] } {
  const calls: { mission: string; finding: MissionFinding }[] = []
  return {
    calls,
    record: (mission, finding) => {
      calls.push({ mission, finding })
      if (fail) throw fail()
    },
  }
}

describe("G-5c open (F-1..F-3, T-1..T-3)", () => {
  test("T-1: an upsert with 3 new conflicts records one finding data-conflict-U-..., open, medium, title says 3", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK, DAHUA] })
    const r = await fx.up({ records: THREE })
    expect(r.conflictsOpened).toBe(3)
    expect(r.finding).toBe("data-conflict-U-000002")
    const f = fx.findings()
    expect(f).toHaveLength(1)
    expect(f[0]).toEqual({
      finding_id: "data-conflict-U-000002",
      severity: CONFLICT_FINDING_SEVERITY,
      title:
        "Data proyek: 3 konflik nilai baru antar sumber di entitas vendor (2 konsep, contoh vendor.country). Selesaikan dengan studio_data_upsert resolve; konflik tidak menahan S9 atau S10.",
      source_row: "4",
      owner_row: "4",
      status: "open",
      evidence: "data:upsert:U-000002 conflicts CF-000001..CF-000003 in docs/00_register/data/project.sqlite",
    })
    expect(CONFLICT_FINDING_SEVERITY).toBe("medium")
    expect(r.sentence).toContain("Temuan data-conflict-U-000002 dicatat di misi.")
    // R-G6 / R-G11: no source value in the finding or the reply's finding fields
    for (const v of ["Tiongkok", "17.500", "9.500", "Hikvision CN"]) expect(JSON.stringify(f) + String(r.finding)).not.toContain(v)
  })

  test("T-2: an upsert with 0 new conflicts records no finding (the sink is not even called)", async () => {
    const fx = await fixture()
    const sink = fakeSink()
    const r = await fx.up({ records: [HIK, DAHUA] }, { findings: sink })
    const again = await fx.up({ records: [HIK] }, { findings: sink })
    expect([r.conflictsOpened, again.conflictsOpened]).toEqual([0, 0])
    expect(sink.calls).toHaveLength(0)
    expect(r.finding).toBeUndefined()
    expect("findingNotes" in r).toBe(false)
    expect(fx.findings()).toHaveLength(0)
  })

  test("T-3: two upserts with conflicts record two findings with different ids", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK, DAHUA] })
    const a = await fx.up({ records: [THREE[0]!] })
    const b = await fx.up({ records: [THREE[1]!] })
    expect([a.finding, b.finding]).toEqual(["data-conflict-U-000002", "data-conflict-U-000003"])
    const f = fx.findings()
    expect(f.map((x) => [x.finding_id, x.status])).toEqual([
      ["data-conflict-U-000002", "open"],
      ["data-conflict-U-000003", "open"],
    ])
    expect(f[1]!.title).toContain("Data proyek: 1 konflik nilai baru antar sumber di entitas vendor (1 konsep, contoh vendor.unit_price).")
    expect(f[1]!.evidence).toBe("data:upsert:U-000003 conflicts CF-000003 in docs/00_register/data/project.sqlite")
  })
})

describe("G-5c never fails the upsert (F-5, T-4)", () => {
  test("T-4: the finding write throws -> upsert ok, reply 'not recorded (<code>)', data committed, one warn log with counts only", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK, DAHUA] })
    const sink = fakeSink(() => Object.assign(new Error("STORE_BUSY: store busy"), { code: "STORE_BUSY" }))
    const r = await fx.up({ records: THREE }, { findings: sink })
    expect(sink.calls).toHaveLength(1)
    expect(r.upsertId).toBe("U-000002")
    expect(r.conflictsOpened).toBe(3)
    expect(r.finding).toBe("not recorded (STORE_BUSY)")
    expect(r.sentence).toContain("Temuan konflik belum tercatat di misi (STORE_BUSY); konfliknya tetap tersimpan di basis data proyek.")
    expect(openConflicts(fx).map((c) => c.upsert_id)).toEqual(["U-000002", "U-000002", "U-000002"])
    expect(fx.q(`SELECT id, conflicts_opened FROM meta_upsert ORDER BY id`)).toEqual([
      { id: "U-000001", conflicts_opened: 0 },
      { id: "U-000002", conflicts_opened: 3 },
    ])
    const warns = fx.logs.filter((l) => l.source === "upsertConflictFinding")
    expect(warns).toHaveLength(1)
    expect(warns[0]).toMatchObject({ level: "warn", context: { stage: "open", code: "STORE_BUSY", finding: "data-conflict-U-000002", conflicts: 3, upsertId: "U-000002" } })
    for (const v of ["Tiongkok", "17.500", "SRC-021#line"]) expect(JSON.stringify(warns)).not.toContain(v)
  })

  test("T-4b: a non-coded throw is INTERNAL; a real store refusal (mission closed) is its own code; the upsert still succeeds", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK, DAHUA] })
    const r1 = await fx.up({ records: [THREE[0]!] }, { findings: fakeSink(() => new Error("boom with value Tiongkok")) })
    expect(r1.finding).toBe("not recorded (INTERNAL)")
    expect(JSON.stringify(fx.logs)).not.toContain("Tiongkok")
    await tx((t) => MS.updateRows(t, fx.mission, [{ id: "9", status: "running" }, { id: "10", status: "running" }]))
    await tx((t) => {
      MS.updateRows(t, fx.mission, ["4", "9", "10"].map((id) => ({ id, status: "done" as const, note: "tests pass: 1 of 1" })))
      MS.setStatus(t, fx.mission, "done")
    })
    const r2 = await fx.up({ records: [THREE[1]!] })
    expect(r2.conflictsOpened).toBe(1)
    expect(r2.finding).toBe("not recorded (MISSION_CLOSED)")
  })
})

describe("G-5c close rule (F-7, T-5)", () => {
  test("T-5: partly resolved stays open; resolving the last conflict of U-2 turns data-conflict-U-000002 fixed", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK, DAHUA] })
    await fx.up({ records: THREE })
    const [c1, c2, c3] = openConflicts(fx)
    const part = await fx.up({ resolve: [{ conflict: c1!.id, keep: c1!.accepted_value_id, reason: "Katalog resmi lebih baru." }] })
    expect(part.conflictsResolved).toBe(1)
    expect(part.finding).toBeUndefined()
    expect(part.findingNotes).toBeUndefined()
    expect(fx.findings().map((f) => [f.finding_id, f.status])).toEqual([["data-conflict-U-000002", "open"]])
    const titleBefore = fx.findings()[0]!.title
    const rest = await fx.up({
      resolve: [
        { conflict: c2!.id, keep: c2!.candidate_value_id, reason: "Harga terbaru dari penawaran." },
        { conflict: c3!.id, keep: c3!.accepted_value_id, reason: "Penawaran lama tidak berlaku." },
      ],
    })
    expect(rest.upsertId).toBe("U-000004")
    expect(rest.findingNotes).toEqual(["finding data-conflict-U-000002 fixed"])
    expect(rest.sentence).toContain("Temuan data-conflict-U-000002 selesai.")
    const f = fx.findings()
    expect(f).toHaveLength(1)
    expect(f[0]).toMatchObject({ finding_id: "data-conflict-U-000002", status: "fixed", evidence: "resolved by data:upsert:U-000004", source_row: "4", owner_row: "4", title: titleBefore })
  })

  test("T-5b: the conflicts' upsert belongs to another mission -> nothing written, reply 'finding <id> of <mission> not updated'", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK, DAHUA] })
    await fx.up({ records: [THREE[1]!] })
    const [c] = openConflicts(fx)
    const sink = fakeSink()
    // the same project database reached from another mission id (projectDirOf maps both to the project)
    const r = await upsertData({ mission: `${fx.mission}-other`, row: "S1", entity: "vendor", resolve: [{ conflict: c!.id, keep: c!.accepted_value_id, reason: "Diselesaikan dari misi lain." }] }, {
      host: fx.host,
      paths: fx.deps,
      now: () => new Date(AT),
      findings: sink,
    })
    expect(r.conflictsResolved).toBe(1)
    expect(sink.calls).toHaveLength(0)
    expect(r.findingNotes).toEqual([`finding data-conflict-U-000002 of ${fx.mission} not updated`])
    expect(fx.findings().map((f) => f.status)).toEqual(["open"])
  })
})

describe("G-5c no block (F-6, T-6)", () => {
  test("T-6: S9 and S10 close done with open conflicts and the open finding; mission done carries the finding as an open item", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK, DAHUA] })
    const r = await fx.up({ records: THREE })
    expect(r.finding).toBe("data-conflict-U-000002")
    expect(openConflicts(fx)).toHaveLength(3)
    await tx((t) => MS.updateRows(t, fx.mission, [{ id: "9", status: "running" }, { id: "10", status: "running" }]))
    await tx((t) =>
      MS.updateRows(t, fx.mission, [
        { id: "4", status: "done", note: "tests pass: 2 of 2" },
        { id: "9", status: "done", note: "tests pass: 1 of 1" },
        { id: "10", status: "done", note: "tests pass: 1 of 1" },
      ]),
    )
    await tx((t) => MS.setStatus(t, fx.mission, "done"))
    const m = MS.get(fx.mission)!
    expect(m.mission.status).toBe("done")
    expect(m.mission.rows.filter((x) => x.id === "9" || x.id === "10").map((x) => x.status)).toEqual(["done", "done"])
    const items = MS.listOpenItems(fx.mission, { status: "open" })
    expect(items.map((i) => [i.finding, i.row])).toEqual([["data-conflict-U-000002", "4"]])
    expect(items[0]!.text).toContain("3 konflik nilai baru")
    expect(openConflicts(fx)).toHaveLength(3)
  })
})

describe("G-5c dry run (F-8, T-7)", () => {
  test("T-7: studio_data_upsert has no dry-run input; without a sink (core seam) no finding is written either", async () => {
    const fx = await fixture()
    await fx.up({ records: [HIK, DAHUA] })
    const r = await fx.up({ records: THREE }, { findings: undefined })
    expect(r.conflictsOpened).toBe(3)
    expect(r.finding).toBeUndefined()
    expect(fx.findings()).toHaveLength(0)
  })
})
