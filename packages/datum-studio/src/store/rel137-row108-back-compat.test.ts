/**
 * Swarm 1.3.7 row 108: back-compat of 1.3.6 stores and legacy deliverables under 1.3.7, and the way back (0012 down).
 * Sources: reconciliation register 5.2 (back-compat), 5.3 (rollback), RC-22 (down step and new-prefix deliverables),
 * BC-58; row 145's request (RowDeliverable path pattern cases, file_requests l.16).
 *
 * The 1.3.6-shaped store is built here from the 1.3.6 schema (migrations 0001-0011; byte-identical in both trees) with
 * plain SQL, never from the owner's data. When the genuine 1.3.6 package is present (MC_COMPAT_136_DS, else the sibling
 * worktree tools/release_1_3_6), its migration list and type pins build the store and its SqliteStudioStore decides the
 * RC-22 hypothesis ("1.3.6 validates stored rows on read"); without it those two tests are skipped.
 * Optional: R108_OWNER_STORE=<path of a datum-studio.sqlite> copies that file into the temp folder first and opens the
 * COPY under 1.3.7 (the source is only read, by copyFileSync).
 * Temp folders only (OS temp folder); `~/.local/share/swarm` is never opened.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "./driver-types.ts"
import type { StoreError } from "./errors.ts"
import { applyMigrations, MIGRATIONS, revertMigration, type Migration } from "./migrations/index.ts"
import { MIGRATION_0012_ID } from "./migrations/0012_datum_mission_integrity.ts"
import { MIGRATION_0012_DOWN_LOSS_SQL, MIGRATION_0012_DOWN_SQL } from "./migrations/0012_datum_mission_integrity.down.ts"
import { SqliteStudioStore } from "./studio-store.ts"
import type { StoreTx } from "./types.ts"
import { pinBuiltinMissionTypes } from "./mission/index.ts"
import { checkMissionSchema } from "./mission/validate.ts"
import type { MissionWriteOptions, RowDeliverable } from "./mission/types.ts"
import { mergeRowDeliverables } from "../mcp-host/verify/project-copy.ts"
import { readProjectCopies } from "../mcp-host/mission/deliverables.ts"
import { missionDocsExporter } from "../mcp-host/mission/export/exporter.ts"
import { EXPORT_PATHS } from "../mcp-host/mission/export/render.ts"

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

// ── the genuine 1.3.6 package, when present (read-only import) ─────────────────────────────────────────────────────
const SIBLING_136 = path.resolve(import.meta.dir, "..", "..", "..", "..", "..", "release_1_3_6", "packages", "datum-studio")
const TREE_136 = process.env.MC_COMPAT_136_DS ?? (existsSync(path.join(SIBLING_136, "src", "store", "index.ts")) ? SIBLING_136 : undefined)
const lib136 = TREE_136
  ? {
      store: (await import(path.join(TREE_136, "src", "store", "index.ts"))) as { SqliteStudioStore: typeof SqliteStudioStore; StoreError: typeof StoreError },
      migrations: (await import(path.join(TREE_136, "src", "store", "migrations", "index.ts"))) as { MIGRATIONS: readonly Migration[] },
      mission: (await import(path.join(TREE_136, "src", "store", "mission", "index.ts"))) as { pinBuiltinMissionTypes: typeof pinBuiltinMissionTypes },
      copy: (await import(path.join(TREE_136, "src", "mcp-host", "verify", "project-copy.ts"))) as { mergeRowDeliverables: typeof mergeRowDeliverables },
    }
  : undefined
const testIf136 = lib136 ? test : test.skip

const UP_TO_11 = MIGRATIONS.filter((m) => m.seq <= 11)
const UP_TO_12 = MIGRATIONS.filter((m) => m.seq <= 12)
/** The 1.3.6 schema: the 1.3.6 package's own list when present, else 0001-0011 of this tree (checked equal below). */
const SCHEMA_136: readonly Migration[] = lib136?.migrations.MIGRATIONS ?? UP_TO_11
const pin136 = lib136?.mission.pinBuiltinMissionTypes ?? pinBuiltinMissionTypes

// ── temp folders and clock ─────────────────────────────────────────────────────────────────────────────────────────
const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-row108-"))
afterAll(() => rmSync(RUN, { recursive: true, force: true }))
let tick = 1_860_000_000_000
const clock = () => (tick += 10)

const M_DONE = "2026-11-20_legacy-done"
const M_RUN = "2026-11-20_legacy-run"
const M_DRAFT = "2026-11-20_legacy-draft"
const SHA = (c: string) => c.repeat(64)
const DOC = "doc0123456789legacy0001"
/** What a 1.3.6 render copy left on a row: an older and a current revision of one document, plus a support file. */
const legacyList = (m: string): RowDeliverable[] => [
  { path: `deliverables/${m}/012-GSP-KT-XI-2026 Rev A.001.pdf`, format: "PDF", docRev: "A", revisionNo: 1, sha256: SHA("a"), latest: false, documentId: DOC },
  { path: `deliverables/${m}/012-GSP-KT-XI-2026 Rev A.002.pdf`, format: "PDF", docRev: "A", revisionNo: 2, sha256: SHA("b"), latest: true, documentId: DOC },
  { path: `deliverables/${m}/annex/table.html`, format: "HTML", sha256: SHA("c"), latest: true },
]
/** What a 1.3.7 render copy adds: the next revision under docs/<m>/11_deliverables. */
const newItem = (m: string): RowDeliverable => ({ path: `docs/${m}/11_deliverables/012-GSP-KT-XI-2026 Rev A.003.pdf`, format: "PDF", docRev: "A", revisionNo: 3, sha256: SHA("d"), latest: true, documentId: DOC })

const PERSON: MissionWriteOptions = { attested: true }
const ROOT: MissionWriteOptions = { autonomousMode: true }
// 1.3.7 row 123-A (SR-2): `readme` is the fifth export file since row 66 (EXPORT_PATHS.readme, d6c7f687fe).
const EXPORT_FILES = ["blueprint", "status", "decisions", "delegation", "readme"] as const

function openDb(dir: string): SqliteDb {
  mkdirSync(dir, { recursive: true })
  const db = openSqlite(path.join(dir, "datum-studio.sqlite"))
  db.exec("PRAGMA foreign_keys = ON")
  return db
}

/** Puts a file at a stored deliverable path of the project, so the presence probe finds it. */
function onDisk(project: string, rel: string): void {
  mkdirSync(path.dirname(path.join(project, rel)), { recursive: true })
  writeFileSync(path.join(project, rel), rel)
}

/**
 * A store as 1.3.6 leaves it (schema 0001-0011, 1.3.6 type pins): a done mission whose row 1 carries legacy
 * deliverables (files on disk), a running mission with the same, and a draft. Every value is written the way the 1.3.6
 * store writes it (statuses, approval, close time, decisions, requests, one approve and one done event).
 */
function store136(dir: string, project: string): void {
  const db = openDb(dir)
  try {
    applyMigrations(db, { release: "1.3.6", now: clock }, SCHEMA_136)
    pin136(db, clock(), () => {})
    const mission = (id: string, status: "draft" | "running" | "done") => {
      db.run(
        "INSERT INTO mission (id, title, type_id, type_version, status, owner, project_dir, approval_decision_id, time_created, time_updated, time_approved, time_closed) VALUES (?, ?, 'feature-release', 1, 'draft', 'master-controller', ?, NULL, 1, 1, NULL, NULL)",
        [id, `Legacy ${id}`, project],
      )
      db.run("INSERT INTO mission_decision (mission_id, decision_id, by, date, text, time_created) VALUES (?, 'U1', 'user', '2026-11-20', 'approve the plan', 2)", [id])
      db.run("INSERT INTO mission_decision (mission_id, decision_id, by, date, text, time_created) VALUES (?, 'C1', 'controller', '2026-11-20', 'plan note', 2)", [id])
      for (const r of ["1", "2"]) {
        db.run(
          "INSERT INTO mission_row (mission_id, row_id, phase_id, kind, title, agent, model_tier, size, output, verification, note, ord, time_created, time_updated) VALUES (?, ?, 'implementation', 'implementation', ?, 'coder-execution', 'thinker', 'S', ?, 'tests pass', 'old note', ?, 1, 1)",
          [id, r, `Row ${r} title`, `implementation/${r}.md`, Number(r)],
        )
      }
      db.run(
        `INSERT INTO mission_decision_request (mission_id, request_id, question, options, status, requested_by, answer_option, answered_by, answer_decision_id, answered_via, answered_attested, time_created, time_closed) VALUES (?, 'D-1', 'Approve?', '[{"id":"approve","label":"Approve"},{"id":"revise","label":"Revise"}]', 'answered', 'controller', 'approve', 'user', 'U1', 'mission-control', 1, 3, 4)`,
        [id],
      )
      if (status === "draft") return
      db.run("UPDATE mission SET status = 'approved', approval_decision_id = 'U1', time_approved = 6 WHERE id = ?", [id])
      db.run("INSERT INTO mission_event (mission_id, verb, actor, from_status, to_status, decision_id, time_created) VALUES (?, 'approve', 'swarm', 'draft', 'approved', 'U1', 6)", [id])
      db.run("UPDATE mission SET status = 'running' WHERE id = ?", [id])
      db.run("UPDATE mission_row SET deliverables = ? WHERE mission_id = ? AND row_id = '1'", [JSON.stringify(legacyList(id)), id])
      for (const it of legacyList(id)) onDisk(project, it.path)
      if (status === "done") {
        db.run("UPDATE mission_row SET status = 'done' WHERE mission_id = ?", [id])
        db.run("UPDATE mission SET status = 'done', time_closed = 8 WHERE id = ?", [id])
        db.run("INSERT INTO mission_event (mission_id, verb, actor, from_status, to_status, time_created) VALUES (?, 'status', 'swarm', 'running', 'done', 8)", [id])
      }
    }
    mission(M_DONE, "done")
    mission(M_RUN, "running")
    mission(M_DRAFT, "draft")
  } finally {
    db.close()
  }
}

/** Every schema object with its SQL text, in name order: equal dumps mean equal schemas. */
const schemaOf = (db: SqliteDb) =>
  db
    .all<{ type: string; name: string; sql: string | null }>("SELECT type, name, sql FROM sqlite_master ORDER BY type, name")
    .map((r) => `${r.type}|${r.name}|${r.sql ?? ""}`)
    .join("\n")
/** The 1.3.6 rows of the mission tables a 1.3.6 store wrote, by the 1.3.6 column list (journal, meta and pins aside). */
const LEGACY_TABLES = ["mission", "mission_row", "mission_decision", "mission_decision_request", "mission_event"]
function legacyData(db: SqliteDb, columns: Record<string, string[]>, where = "1 = 1"): string {
  return LEGACY_TABLES.map((t) => {
    const cols = columns[t]!.map((c) => `"${c}"`).join(", ")
    const key = t === "mission" ? "id" : "mission_id"
    return `${t}:${JSON.stringify(db.all(`SELECT ${cols} FROM "${t}" WHERE ${where.replace("$K", key)} ORDER BY ${cols}`))}`
  }).join("\n")
}
const columnsOf = (db: SqliteDb) => Object.fromEntries(LEGACY_TABLES.map((t) => [t, db.all<{ name: string }>(`PRAGMA table_info("${t}")`).map((c) => c.name)]))
const loss = (db: SqliteDb) => Number(db.get<{ n: number | bigint }>(MIGRATION_0012_DOWN_LOSS_SQL)!.n)
const journal = (db: SqliteDb) => db.all<{ id: string }>("SELECT id FROM migration ORDER BY id").map((r) => r.id)
const healthy = (db: SqliteDb) => [db.all("PRAGMA foreign_key_check").length, db.all<{ integrity_check: string }>("PRAGMA integrity_check").map((x) => x.integrity_check).join()]
const deliverablesOf = (db: SqliteDb, m: string, r: string) => JSON.parse(db.get<{ d: string }>("SELECT deliverables AS d FROM mission_row WHERE mission_id = ? AND row_id = ?", [m, r])!.d) as unknown[]
/** The reverse step without its first statement (the RC-22 strip): what a down step that ignored RC-22 would leave. */
const DOWN_WITHOUT_RC22 = `-- row 108: 0012 down without the RC-22 statement\n${MIGRATION_0012_DOWN_SQL.slice(MIGRATION_0012_DOWN_SQL.indexOf("DROP TABLE mission_extension"))}`

async function outcome(p: Promise<unknown> | (() => unknown)): Promise<{ code: string; message: string; details: S }> {
  try {
    await (typeof p === "function" ? p() : p)
    return { code: "ok", message: "", details: {} }
  } catch (e) {
    // the 1.3.6 StoreError is another class than this tree's, so the code is read by shape, not by instanceof StoreError
    const x = e as { code?: unknown; message?: unknown; details?: S }
    if (e instanceof Error && typeof x.code === "string") return { code: x.code, message: e.message, details: x.details ?? {} }
    throw e
  }
}

describe("row 108 (1.3.7): a 1.3.6 store and its legacy deliverables under 1.3.7, and back through the 0012 down step", () => {
  const DIR = path.join(RUN, "store")
  const PROJECT = path.join(RUN, "project")
  mkdirSync(PROJECT, { recursive: true })
  store136(DIR, PROJECT)
  // the 1.3.6 state, taken before 1.3.7 ever opens the store
  const raw0 = openDb(DIR)
  const SCHEMA0 = schemaOf(raw0)
  const COLS0 = columnsOf(raw0)
  const DATA0 = legacyData(raw0, COLS0)
  const DRAFT0 = legacyData(raw0, COLS0, "$K = '2026-11-20_legacy-draft'")
  raw0.close()

  const store = new SqliteStudioStore()
  const M = () => store.missions
  const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
  const reader = () => (store.missions as unknown as { r(): Parameters<typeof readProjectCopies>[0] }).r()
  const exportOf = (m: string) => missionDocsExporter({ mission: m, files: [...EXPORT_FILES], store: store as never })
  const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })

  test("the 1.3.6 schema used here is the 1.3.6 package's: migrations 0001-0011 are the same in both trees", () => {
    expect(SCHEMA_136.map((m) => [m.seq, m.id, m.sql])).toEqual(UP_TO_11.map((m) => [m.seq, m.id, m.sql]))
    expect(SCHEMA0).not.toContain("mission_open_item")
  })

  test("1.3.7 opens the 1.3.6 store: only 0012 applies, every legacy value is kept, every mission lists, reads and validates", async () => {
    await store.open(DIR, { release: "1.3.7", log: () => {}, agentClock: clock })
    const ids = M().list({}).items.map((i) => i.id).sort()
    expect(ids).toEqual([M_DONE, M_DRAFT, M_RUN].sort())
    for (const id of ids) {
      const g = M().get(id)!
      // the 1.3.7 schema accepts every 1.3.6 document as it is
      expect(checkMissionSchema("MissionDoc", g.mission)).toEqual([])
      // no 1.3.7 key appears on a 1.3.6 mission (rows 92/103 D103-5: present only when set)
      for (const k of ["parent", "targetRev", "extensions", "openItems"]) expect(Object.keys(g.mission)).not.toContain(k)
      expect(M().statusOf(id).mission).toBe(id)
    }
    expect(M().get(M_DONE)!.mission.status).toBe("done")
    expect(M().get(M_DONE)!.mission.rows.find((r) => r.id === "1")!.deliverables).toEqual(legacyList(M_DONE))
    expect(M().get(M_RUN)!.mission.rows.find((r) => r.id === "1")!.deliverables).toEqual(legacyList(M_RUN))
    // never-reopened missions have no epoch: drift as 1.3.6 counted it (approved once, nothing changed)
    expect(M().get(M_RUN)!.derived.drift.count).toBe(0)
    // the journal gained exactly 0012; every 1.3.6 row of the mission tables is unchanged
    const raw = openDb(DIR)
    try {
      expect(journal(raw)).toEqual([...UP_TO_11.map((m) => m.id), MIGRATION_0012_ID].sort())
      expect(legacyData(raw, COLS0)).toBe(DATA0)
      expect(loss(raw)).toBe(0)
    } finally {
      raw.close()
    }
  })

  test("legacy deliverables under deliverables/<m>/ are read, located and found on disk unchanged (U6: no backfill)", () => {
    for (const m of [M_DONE, M_RUN]) {
      const copies = readProjectCopies(reader(), m).get(DOC)!
      expect(copies.map((c) => [c.path, c.revisionNo, c.latest, c.present])).toEqual([
        [`deliverables/${m}/012-GSP-KT-XI-2026 Rev A.002.pdf`, 2, true, true],
        [`deliverables/${m}/012-GSP-KT-XI-2026 Rev A.001.pdf`, 1, false, true],
      ])
      expect(copies.every((c) => c.absolutePath === path.join(PROJECT, c.path))).toBe(true)
      // nothing was moved or copied into the new folder
      expect(existsSync(path.join(PROJECT, "docs", m, "11_deliverables"))).toBe(false)
    }
  })

  test("both prefixes on one row: a 1.3.7 copy joins the legacy list, latest moves to it, both are listed and present", async () => {
    const before = M().rowContract(M_RUN, "1").deliverables
    const merged = mergeRowDeliverables(before, [newItem(M_RUN)])
    expect(merged.dropped).toBe(0)
    await tx((t) => M().setRowDeliverables(t, M_RUN, "1", merged.list))
    onDisk(PROJECT, newItem(M_RUN).path)
    const stored = M().get(M_RUN)!.mission.rows.find((r) => r.id === "1")!.deliverables!
    expect(stored.map((d) => [d.path.split("/")[0], d.revisionNo ?? null, d.latest])).toEqual([
      ["deliverables", 1, false],
      ["deliverables", 2, false],
      ["deliverables", null, true],
      ["docs", 3, true],
    ])
    expect(checkMissionSchema("MissionDoc", M().get(M_RUN)!.mission)).toEqual([])
    const copies = readProjectCopies(reader(), M_RUN).get(DOC)!
    expect(copies.map((c) => [c.path.split("/")[0], c.revisionNo, c.latest, c.present])).toEqual([
      ["docs", 3, true, true],
      ["deliverables", 2, false, true],
      ["deliverables", 1, false, true],
    ])
    // the row-level guard keeps both prefixes of THIS mission only
    for (const bad of [`docs/${M_RUN}/10_x/a.pdf`, `deliverables/${M_DONE}/a.pdf`, `docs/${M_DONE}/11_deliverables/a.pdf`]) {
      const o = await outcome(tx((t) => M().setRowDeliverables(t, M_RUN, "1", [...merged.list, { ...newItem(M_RUN), path: bad }])))
      expect([bad, o.code]).toEqual([bad, "SCHEMA_INVALID"])
    }
    expect(M().rowContract(M_RUN, "1").deliverables).toEqual(merged.list)
  })

  test("children and open items on a legacy running mission: written, listed, carried in get, schema-valid", async () => {
    await tx((t) => M().applyChildren(t, M_RUN, "2", [{ id: "Ch-1", label: "first part" }, { id: "ch-2" }], ROOT))
    await tx((t) => M().updateRows(t, M_RUN, [{ id: "2", status: "running" }], {}, ROOT))
    await tx((t) => M().applyChildren(t, M_RUN, "2", [{ id: "Ch-1", status: "running" }], ROOT))
    expect(M().listRowChildren(M_RUN, "2").map((c) => [c.id, c.status])).toEqual([
      ["Ch-1", "running"],
      ["ch-2", "pending"],
    ])
    await tx((t) => M().addOpenItem(t, M_RUN, { text: "owner signs the annex", owner: "owner" }, ROOT))
    await tx((t) => M().addOpenItem(t, M_RUN, { text: "row 2 fixes the table", owner: "row", row: "2" }, ROOT))
    expect(M().listOpenItems(M_RUN).map((i) => [i.id, i.owner, i.status])).toEqual([
      ["I-1", "owner", "open"],
      ["I-2", "row", "open"],
    ])
    const g = M().get(M_RUN)!
    expect((g.mission.openItems ?? []).map((i) => i.id)).toEqual(["I-1", "I-2"])
    expect(checkMissionSchema("MissionDoc", g.mission)).toEqual([])
  })

  test("a reopened 1.3.6 mission: done -> draft (extension 1) -> approved by a new U -> done; exported through the exporter at each step", async () => {
    // the legacy done mission exports as in 1.3.6 first
    const first = await exportOf(M_DONE)
    expect(first.map((f) => f.path)).toEqual(Object.values(EXPORT_PATHS))
    const r = (await tx((t) => (M().setStatus as (...a: unknown[]) => S)(t, M_DONE, "draft", { extend: { kind: "revise", reason: "the person asked for chapter 3 again" } }, PERSON))) as S
    expect([r.from, r.to, r.extension, r.decision, r.proof]).toEqual(["done", "draft", 1, "U2", "attested"])
    // a reopened mission is still read by the exporter (done is no longer terminal)
    const draft = await exportOf(M_DONE)
    const decisionsDraft = draft.find((f) => f.path === EXPORT_PATHS.decisions)!.markdown
    expect(decisionsDraft).toContain("| U1 |")
    expect(decisionsDraft).toContain("| U2 |")
    expect(draft.find((f) => f.path === EXPORT_PATHS.delegation)!.markdown).toMatch(/done → draft/)
    // the legacy approval cannot carry the extension (RC-1 S): U1 is stale
    const stale = await outcome(tx((t) => M().approve(t, M_DONE, "U1", PERSON)))
    expect([stale.code, stale.details.reason]).toEqual(["APPROVAL_NEEDS_USER_DECISION", "stale-decision"])
    await tx((t) => M().updateRows(t, M_DONE, [{ id: "3", add: row("3") } as never], {}, ROOT))
    await tx((t) => M().recordDecision(t, M_DONE, { id: "U3", by: "user", date: "2026-11-23", text: "approve the revision" }, PERSON))
    await tx((t) => M().approve(t, M_DONE, "U3", PERSON))
    await tx((t) => M().updateRows(t, M_DONE, [{ id: "3", status: "running" }], {}, ROOT))
    await tx((t) => M().updateRows(t, M_DONE, [{ id: "3", status: "done", note: "tests pass: 2 of 2" }], {}, ROOT))
    const done = (await tx((t) => M().setStatus(t, M_DONE, "done", {}, ROOT))) as S
    expect([done.to, done.extension, done.outcome]).toEqual(["done", 1, "closed"])
    const g = M().get(M_DONE)!
    expect([g.mission.status, g.mission.approvalDecision]).toEqual(["done", "U3"])
    expect((g.mission.extensions ?? []).map((e) => [e.seq, e.kind, e.outcome])).toEqual([[1, "revise", "closed"]])
    // the legacy deliverables of row 1 survive the reopen unchanged
    expect(g.mission.rows.find((x) => x.id === "1")!.deliverables).toEqual(legacyList(M_DONE))
    expect(checkMissionSchema("MissionDoc", g.mission)).toEqual([])
    const last = await exportOf(M_DONE)
    expect(last.find((f) => f.path === EXPORT_PATHS.blueprint)!.markdown).toContain("| 3 |")
    expect(last.find((f) => f.path === EXPORT_PATHS.decisions)!.markdown).toContain("| U3 |")
    expect(last.find((f) => f.path === EXPORT_PATHS.status)!.markdown.length).toBeGreaterThan(0)
  })

  test("0012 down: refused with the loss count, then with acceptDataLoss the 1.3.6 shape returns, docs/ entries go, legacy data stays", async () => {
    await store.close()
    const db = openDb(DIR)
    try {
      // each kind of 0012 data written above, counted on its own
      const n = (sql: string) => Number(db.get<{ n: number | bigint }>(sql)!.n)
      const parts = {
        children: n("SELECT count(*) AS n FROM mission_row_child"),
        items: n("SELECT count(*) AS n FROM mission_open_item"),
        startRevisions: n("SELECT count(*) AS n FROM mission_row WHERE start_revision IS NOT NULL"),
        extensions: n("SELECT count(*) AS n FROM mission_extension"),
        parentOrTarget: n("SELECT count(*) AS n FROM mission WHERE parent_id IS NOT NULL OR target_rev IS NOT NULL"),
        requestLinks: n("SELECT count(*) AS n FROM mission_decision_request WHERE superseded_by IS NOT NULL OR chat_message_id IS NOT NULL OR chat_quote_sha256 IS NOT NULL"),
        provenance: n("SELECT count(*) AS n FROM mission_decision WHERE provenance IS NOT NULL"),
      }
      expect([parts.children, parts.items, parts.extensions, parts.parentOrTarget, parts.requestLinks, parts.provenance]).toEqual([2, 2, 1, 0, 0, 0])
      const docsRows = 1 // M_RUN row 1 holds the one docs/ entry
      const expected = Object.values(parts).reduce((a, b) => a + b, 0) + docsRows
      expect(loss(db)).toBe(expected)

      const refused = await outcome(() => revertMigration(db, { release: "1.3.7", now: clock, id: MIGRATION_0012_ID }, UP_TO_12))
      expect([refused.code, refused.details.reason, refused.details.rows]).toEqual(["STORE_MIGRATION_IRREVERSIBLE", "data-loss", expected])
      expect(journal(db)).toContain(MIGRATION_0012_ID)

      const out = revertMigration(db, { release: "1.3.7", now: clock, id: MIGRATION_0012_ID, acceptDataLoss: true }, UP_TO_12)
      expect([out.id, out.dataLossRows]).toEqual([MIGRATION_0012_ID, expected])
      expect(schemaOf(db)).toBe(SCHEMA0)
      expect(journal(db)).toEqual(UP_TO_11.map((m) => m.id).sort())
      expect(healthy(db)).toEqual([0, "ok"])
      // RC-22: the new-prefix entry is gone from the record, the legacy ones keep their order and values (the file stays)
      expect(deliverablesOf(db, M_RUN, "1")).toEqual(mergeRowDeliverables(legacyList(M_RUN), [newItem(M_RUN)]).list.filter((d) => !d.path.startsWith("docs/")))
      expect(existsSync(path.join(PROJECT, newItem(M_RUN).path))).toBe(true)
      expect(deliverablesOf(db, M_DONE, "1")).toEqual(legacyList(M_DONE))
      // the reopened-and-closed mission is a valid 1.3.6 done mission; the untouched draft is byte-equal to 1.3.6
      expect(db.get<S>("SELECT status, approval_decision_id FROM mission WHERE id = ?", [M_DONE])).toEqual({ status: "done", approval_decision_id: "U3" })
      expect(legacyData(db, COLS0, "$K = '2026-11-20_legacy-draft'")).toBe(DRAFT0)
      // what 1.3.6 checks at open: no journal id it does not know, nothing to apply
      expect(applyMigrations(db, { release: "1.3.6", now: clock }, SCHEMA_136)).toEqual([])
    } finally {
      db.close()
    }
  })
})

describe("row 108: RC-22 decided against the genuine 1.3.6 store code", () => {
  const PROJECT = path.join(RUN, "project-rc22")
  /** 1.3.6 store -> 0012 -> a row holding a legacy and a new-prefix entry -> 0012 down (with or without the strip). */
  function downedStore(name: string, strip: boolean): string {
    const dir = path.join(RUN, name)
    store136(dir, PROJECT)
    const db = openDb(dir)
    try {
      applyMigrations(db, { release: "1.3.7", now: clock }, UP_TO_12)
      db.run("UPDATE mission_row SET deliverables = ? WHERE mission_id = ? AND row_id = '1'", [JSON.stringify(mergeRowDeliverables(legacyList(M_RUN), [newItem(M_RUN)]).list), M_RUN])
      const list = strip ? UP_TO_12 : UP_TO_12.map((m) => (m.seq === 12 ? { ...m, down: DOWN_WITHOUT_RC22 } : m))
      revertMigration(db, { release: "1.3.7", now: clock, id: MIGRATION_0012_ID, acceptDataLoss: true }, list)
      expect(deliverablesOf(db, M_RUN, "1").some((d) => (d as RowDeliverable).path.startsWith("docs/"))).toBe(!strip)
    } finally {
      db.close()
    }
    return dir
  }

  testIf136("hypothesis '1.3.6 validates stored rows on read' is FALSE: an unstripped docs/ entry still lists, reads and snapshots", async () => {
    const dir = downedStore("rc22-unstripped-read", false)
    const s = new lib136!.store.SqliteStudioStore()
    try {
      await s.open(dir, { release: "1.3.6", log: () => {}, agentClock: clock })
      expect(s.missions.list({}).items.length).toBe(3)
      const row1 = s.missions.get(M_RUN)!.mission.rows.find((r) => r.id === "1")!
      expect(row1.deliverables!.map((d) => d.path.split("/")[0])).toEqual(["deliverables", "deliverables", "deliverables", "docs"])
      expect(s.missions.statusOf(M_RUN).mission).toBe(M_RUN)
    } finally {
      await s.close()
    }
  })

  testIf136("but the 1.3.6 copier's next write to that row is refused unless the RC-22 strip ran (so the strip is required)", async () => {
    const next = (m: string): RowDeliverable => ({ path: `deliverables/${m}/012-GSP-KT-XI-2026 Rev A.004.pdf`, format: "PDF", docRev: "A", revisionNo: 4, sha256: SHA("e"), latest: true, documentId: DOC })
    const results: Record<string, string> = {}
    for (const strip of [false, true]) {
      const dir = downedStore(`rc22-write-${strip ? "stripped" : "unstripped"}`, strip)
      const s = new lib136!.store.SqliteStudioStore()
      try {
        await s.open(dir, { release: "1.3.6", log: () => {}, agentClock: clock })
        // exactly what the 1.3.6 project copy does after a render (1.3.6 project-copy.ts:362-364)
        const before = s.missions.rowContract(M_RUN, "1").deliverables
        const merged = lib136!.copy.mergeRowDeliverables(before, [next(M_RUN)])
        const o = await outcome(s.transaction(async (t) => s.missions.setRowDeliverables(t, M_RUN, "1", merged.list)))
        results[strip ? "stripped" : "unstripped"] = o.code
        if (strip) expect(s.missions.rowContract(M_RUN, "1").deliverables.at(-1)!.path).toBe(next(M_RUN).path)
        else expect(o.message).toContain(`deliverables/${M_RUN}/`)
      } finally {
        await s.close()
      }
    }
    expect(results).toEqual({ unstripped: "SCHEMA_INVALID", stripped: "ok" })
  })
})

describe("row 108 for row 145 (file_requests l.16): RowDeliverable path pattern, durable", () => {
  const m = "2026-11-23_pattern"
  const item = (p: string) => ({ path: p, format: "PDF", sha256: SHA("f"), latest: true })
  const rowWith = (p: string) => ({ id: "1", phase: "implementation", kind: "implementation", title: "Row 1", agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: "o", verification: "v", deliverables: [item(p)] })
  const valid = (p: string) => checkMissionSchema("Row", rowWith(p)).length === 0

  test("the row without deliverables is valid (the cases below test only the path)", () => {
    expect(checkMissionSchema("Row", { ...rowWith("x"), deliverables: [] })).toEqual([])
  })
  test.each([
    [`deliverables/${m}/report Rev A.001.pdf`, "legacy deliverables/<m>/<name>"],
    [`deliverables/${m}/sub/report.pdf`, "legacy deliverables/<m>/sub/<name>"],
    [`docs/${m}/11_deliverables/report Rev A.001.pdf`, "new docs/<m>/11_deliverables/<name>"],
  ])("valid: %s (%s)", (p) => {
    expect(valid(p)).toBe(true)
  })
  test.each([
    [`docs/${m}/10_x/report.pdf`, "another docs/<m> folder"],
    [`docs/../11_deliverables/report.pdf`, "traversal in the mission part"],
    [`deliverables/../x/report.pdf`, "traversal in the legacy mission part"],
    [`docs/${m}/11_deliverables/../../etc/passwd`, "traversal in the name part"],
    [`docs/${m}/11_deliverables`, "no name"],
    [`docs/${m}/11_deliverables/a\\b.pdf`, "backslash in the name"],
    [`other/${m}/report.pdf`, "unknown prefix"],
  ])("invalid: %s (%s)", (p) => {
    expect(valid(p)).toBe(false)
  })
})

// Optional: R108_OWNER_STORE=<datum-studio.sqlite> copies the file into the temp folder and opens the COPY under 1.3.7.
const OWNER = process.env.R108_OWNER_STORE
;(OWNER ? test : test.skip)("a COPY of a real 1.3.6 store opens under 1.3.7 and lists its missions (skipped: R108_OWNER_STORE not set)", async () => {
  const dir = path.join(RUN, "owner-copy")
  mkdirSync(dir, { recursive: true })
  for (const ext of ["", "-wal", "-shm"]) if (existsSync(OWNER! + ext)) copyFileSync(OWNER! + ext, path.join(dir, "datum-studio.sqlite" + ext))
  const s = new SqliteStudioStore()
  try {
    await s.open(dir, { release: "1.3.7", log: () => {}, agentClock: clock })
    const items: S[] = []
    let cursor: string | null | undefined
    do {
      const page = s.missions.list({ ...(cursor ? { cursor } : {}) } as never)
      items.push(...page.items)
      cursor = page.nextCursor
    } while (cursor)
    const bad = items.filter((i) => checkMissionSchema("MissionDoc", s.missions.get(i.id)!.mission).length > 0).map((i) => i.id)
    console.log(`[row108] owner store copy: ${items.length} missions; schema-invalid under 1.3.7: ${bad.length}`)
    for (const i of items) console.log(`[row108]   ${i.id} ${i.status}`)
    expect(items.length).toBeGreaterThan(0)
    expect(bad).toEqual([])
  } finally {
    await s.close()
  }
}, 600_000)
