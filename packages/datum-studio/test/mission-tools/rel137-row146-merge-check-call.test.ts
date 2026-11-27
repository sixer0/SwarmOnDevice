// 1.3.7 row 146 (spec A 4.3 as amended by RC-6, gap G-1): the merge check (row 44) is called from the update_row done
// path in mission-tools.ts for rows whose `checks` hold `merge-check`; the refusal CHAPTER_INCOMPLETE reaches the reply
// with details.chapters. Also the row 135 request: writeOptions passes callerParent (swarm child only).
// No server, no port: the store is opened on a temp folder; tools are called through missionTools().
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { openSqlite } from "#sqlite"
import { newId, sha256Hex, SqliteStudioStore } from "../../src/store/index.ts"
import { STORE_DB_FILE } from "../../src/store/paths.ts"
import { missionTools, writeOptions } from "../../src/mcp-host/mission/mission-tools.ts"

const BASE = process.env.ROW146_TEST_DIR ?? path.join(tmpdir(), "rel137-row146-test")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(path.join(BASE, "bun-"))
const STORE_DIR = path.join(RUN, "store")
let tick = 1_900_000_000_000
const clock = () => ++tick

const store = new SqliteStudioStore()
await store.open(STORE_DIR, { release: "1.3.7", log: () => {}, agentClock: clock })
afterAll(async () => {
  await store.close()
})
const M = store.missions
const PROJECT = "/private/tmp/claude-501/row146"

type S = Record<string, any>
const row = (id: string, checks?: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "document-writer", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "document assembled", ...(checks !== undefined ? { checks } : {}) })
const U1 = { id: "U1", by: "user", date: "2026-11-23", text: "User approves the blueprint" }

async function runningMission(id: string, rows: S[]) {
  await store.transaction(async (t) => M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows, decisions: [U1] } as never, { attested: true }))
  await store.transaction(async (t) => M.approve(t, id, "U1"))
  await store.transaction(async (t) => M.updateRows(t, id, rows.map((r) => ({ id: r.id, status: "running" as const }))))
}

// ── Documents (the row 44 fixtures, abridged) ──────────────────────────────────────────────────────────────
const para = (text: string) => ({ type: "paragraph", text })
const section = (title: string, blocks: unknown[]) => ({ title: { text: title }, blocks })
const chapter = (key: string, title: string, intro: unknown[], sections: unknown[] = []) => ({ key, title: { text: title }, intro, sections })
function cleanDoc() {
  return {
    $schema: "studio.doc/v1",
    template: { slug: "laporan" },
    meta: { language: "ID" },
    chapters: [
      chapter("1", "PENDAHULUAN", [para("Bab ini menjelaskan latar belakang.")], [section("Latar Belakang", [para("Isi.")])]),
      chapter("5", "INTEGRASI SISTEM", [para("Bab ini menjelaskan integrasi.")], [section("Antarmuka", [para("Isi.")])]),
      chapter("6", "RENCANA IMPLEMENTASI", [para("Bab ini menyusun tahapan.")]),
    ],
    appendices: [],
  }
}
/** matang-v2 after the merge wave (audit T8): chapter 5's title is a merge leftover, chapters 5-6 open with a sub-heading. */
function matangV2Doc() {
  const d = cleanDoc()
  d.chapters[1] = chapter("5", "## 5", [], [section("5.1 Antarmuka", [para("Isi fragmen F-B03.")])])
  d.chapters[2] = chapter("6", "RENCANA IMPLEMENTASI", [], [section("6.1 Tahap 1", [para("Isi fragmen F-B07.")])])
  return d
}
const snapshotOf = (doc: unknown) => JSON.stringify({ schema: "studio.norm/v1", doc, units: [], blocks: [], numbering: {}, register: {} })

/** A Studio document of `mission` with docKey `key` and one revision holding `snapshot`. */
function seedDocument(mission: string, key: string, snapshot: string): string {
  const db = openSqlite(path.join(STORE_DIR, STORE_DB_FILE))
  const t0 = clock()
  const [tId, vId, dId, rId] = [newId(), newId(), newId(), newId()]
  db.run("INSERT INTO template (id, slug, origin, name, kind, latest_version_no, created_by, time_created, time_updated) VALUES (?, ?, 'user', 'Tpl 146', 'DOCUMENT', 1, 'swarm', ?, ?)", [tId, `user-tpl-146-${tId}`, t0, t0])
  db.run(
    `INSERT INTO template_version (id, template_id, version_no, definition, definition_sha256, overrides, resolved_params, params_sha256, role_formats, section_plan, assets, provenance, change_note, created_by, time_created)
     VALUES (?, ?, 1, '{}', ?, '{}', '{}', ?, '{}', '[]', '[]', '{"origin":"test"}', 'v1', 'swarm', ?)`,
    [vId, tId, sha256Hex("{}"), sha256Hex("{}"), t0],
  )
  db.run(
    "INSERT INTO document (id, doc_number, doc_number_safe, number_source, title, type_code, classification, tier, template_id, current_revision_no, created_by, time_created, time_updated, mission_folder, mission_doc_key) VALUES (?, ?, ?, 'AGENT', 'Dokumen 146', 'KT', 'TERBATAS', 'NOTA', ?, 1, 'swarm', ?, ?, ?, ?)",
    [dId, `146/GSP/KT/XI/2026-${dId}`, `146-GSP-KT-XI-2026-${dId}`, tId, t0, t0, mission, key],
  )
  db.run(
    `INSERT INTO revision (id, document_id, revision_no, parent_revision_no, template_version_id, snapshot, snapshot_sha256, input_sha256, doc_rev, change_what, change_why, change_impact, created_by, time_created)
     VALUES (?, ?, 1, NULL, ?, ?, ?, ?, 'A', 'w', 'y', 'i', 'swarm', ?)`,
    [rId, dId, vId, snapshot, sha256Hex(snapshot), "e".repeat(64), t0],
  )
  db.close()
  return dId
}

const session = { sessionId: "mcp-146", agentId: "swarm", fileRoot: PROJECT }
const updateRow = () => missionTools(store, { log: () => {} }).find((t) => t.name === "studio_mission_update_row")!
const rowOf = (mission: string, id: string) => M.get(mission)!.mission.rows!.find((r: S) => r.id === id) as S
const sc = (res: unknown) => (res as { structuredContent: S }).structuredContent

describe("row 146: merge check on the update_row done path", () => {
  test("matang-v2: a document row with merge-check and a broken chapter is refused CHAPTER_INCOMPLETE with details.chapters", async () => {
    const MI = "2026-11-23_row146-matang"
    await runningMission(MI, [row("1", "merge-check")])
    seedDocument(MI, "row-1-proposal", snapshotOf(matangV2Doc()))
    const res = await updateRow().call({ mission: MI, rows: [{ id: "1", status: "done", note: "assembled 78 fragments" }] }, session)
    expect(res.isError).toBe(true)
    expect(sc(res).code).toBe("CHAPTER_INCOMPLETE")
    expect(sc(res).error.details.chapters).toEqual([
      { chapter: "5", rule: "MC-1" },
      { chapter: "5", rule: "MC-2" },
      { chapter: "6", rule: "MC-2" },
    ])
    expect(sc(res).next).toContain("rincian.chapters")
    expect(rowOf(MI, "1").status).toBe("running")
  })

  test("the same row closes once the document is clean (current revision is read)", async () => {
    const MI = "2026-11-23_row146-clean"
    await runningMission(MI, [row("1", "merge-check closing-chapters")])
    // closing-chapters asks MC-4 too: SPESIFIKASI is missing from the clean fixture, so add it.
    const doc = cleanDoc()
    doc.chapters.push(chapter("7", "SPESIFIKASI", [para("Bab ini merinci spesifikasi.")]))
    seedDocument(MI, "row-1-proposal", snapshotOf(doc))
    const res = await updateRow().call({ mission: MI, rows: [{ id: "1", status: "done", note: "merge check clean" }] }, session)
    expect(res.isError).not.toBe(true)
    expect(rowOf(MI, "1").status).toBe("done")
  })

  test("closing-chapters: a missing SPESIFIKASI is refused MC-4", async () => {
    const MI = "2026-11-23_row146-mc4"
    await runningMission(MI, [row("1", "merge-check, closing-chapters")])
    seedDocument(MI, "row-1-proposal", snapshotOf(cleanDoc()))
    const res = await updateRow().call({ mission: MI, rows: [{ id: "1", status: "done", note: "assembled" }] }, session)
    expect(sc(res).code).toBe("CHAPTER_INCOMPLETE")
    expect(sc(res).error.details.chapters).toEqual([{ chapter: "SPESIFIKASI", rule: "MC-4" }])
  })

  test("without the merge-check token nothing changes: the broken document does not stop done", async () => {
    const MI = "2026-11-23_row146-notoken"
    await runningMission(MI, [row("1"), row("2", "closing-chapters")])
    seedDocument(MI, "row-1-proposal", snapshotOf(matangV2Doc()))
    seedDocument(MI, "row-2-proposal", snapshotOf(matangV2Doc()))
    const res = await updateRow().call({ mission: MI, rows: [{ id: "1", status: "done", note: "no token" }, { id: "2", status: "done", note: "other token only" }] }, session)
    expect(res.isError).not.toBe(true)
    expect([rowOf(MI, "1").status, rowOf(MI, "2").status]).toEqual(["done", "done"])
  })

  test("a merge-check row with no bound document is not checked", async () => {
    const MI = "2026-11-23_row146-nodoc"
    await runningMission(MI, [row("1", "merge-check")])
    seedDocument(MI, "row-2-proposal", snapshotOf(matangV2Doc())) // bound to another row
    const res = await updateRow().call({ mission: MI, rows: [{ id: "1", status: "done", note: "no document of mine" }] }, session)
    expect(res.isError).not.toBe(true)
    expect(rowOf(MI, "1").status).toBe("done")
  })

  test("a document named in the row output (F2 docKey of another row) is checked too", async () => {
    const MI = "2026-11-23_row146-output"
    await runningMission(MI, [{ ...row("1", "merge-check"), output: "row-2-proposal" }, row("2")])
    seedDocument(MI, "row-2-proposal", snapshotOf(matangV2Doc()))
    const res = await updateRow().call({ mission: MI, rows: [{ id: "1", status: "done", note: "assembled" }] }, session)
    expect(sc(res).code).toBe("CHAPTER_INCOMPLETE")
  })

  test("mixed call: the refused patch is reported with its details, the other patch applies (row 85 alignment)", async () => {
    const MI = "2026-11-23_row146-mixed"
    await runningMission(MI, [row("1", "merge-check"), row("2")])
    seedDocument(MI, "row-1-proposal", snapshotOf(matangV2Doc()))
    const res = await updateRow().call({ mission: MI, rows: [{ id: "1", status: "done", note: "assembled" }, { id: "2", status: "done", note: "done" }] }, session)
    expect(res.isError).not.toBe(true)
    const results = sc(res).data?.results ?? sc(res).results
    expect(results.map((r: S) => [r.id, r.ok, r.code ?? null])).toEqual([
      ["1", false, "CHAPTER_INCOMPLETE"],
      ["2", true, null],
    ])
    expect(results[0].details.chapters.length).toBe(3)
    expect([rowOf(MI, "1").status, rowOf(MI, "2").status]).toEqual(["running", "done"])
    expect((res.content as Array<{ text: string }>)[0]!.text).toContain("refused 1 CHAPTER_INCOMPLETE")
  })

  test("set.checks in the same patch counts: adding merge-check with done is checked", async () => {
    const MI = "2026-11-23_row146-set"
    await runningMission(MI, [row("1")])
    seedDocument(MI, "row-1-proposal", snapshotOf(matangV2Doc()))
    const res = await updateRow().call({ mission: MI, decision: "U1", rows: [{ id: "1", set: { checks: "merge-check" }, status: "done", note: "assembled" }] }, session)
    expect(sc(res).code).toBe("CHAPTER_INCOMPLETE")
    expect(rowOf(MI, "1").status).toBe("running")
  })

  test("a move the store refuses anyway (pending -> done) keeps its STATUS_TRANSITION refusal", async () => {
    const MI = "2026-11-23_row146-pending"
    await store.transaction(async (t) => M.create(t, { id: MI, title: "m", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1", "merge-check")], decisions: [U1] } as never, { attested: true }))
    await store.transaction(async (t) => M.approve(t, MI, "U1"))
    seedDocument(MI, "row-1-proposal", snapshotOf(matangV2Doc()))
    const res = await updateRow().call({ mission: MI, rows: [{ id: "1", status: "done", note: "x" }] }, session)
    expect(sc(res).code).toBe("STATUS_TRANSITION")
  })
})

describe("row 146 (row 135 request): writeOptions carries callerParent", () => {
  test("swarm child: opts.callerParent is the direct parent session", () => {
    expect(writeOptions({}, { ...session, callerParent: "ses_parent01" }).callerParent).toBe("ses_parent01")
  })
  test("swarm root session: absent", () => {
    expect("callerParent" in writeOptions({}, session)).toBe(false)
  })
  test("claude agent: absent even when the field is set", () => {
    expect("callerParent" in writeOptions({}, { ...session, agentId: "claude", callerParent: "ses_parent01" })).toBe(false)
  })
})
