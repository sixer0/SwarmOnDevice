// Swarm 1.3.7 row 137 (B9 row 62a, spec D 3.4, SD-3..SD-6, SEC 3.9): the render copy goes to the WORKING mission.
//
// T10 (research/02a): document 058 is owned by mission A; mission B (another id, linked to the same calling session)
// edits it and renders. 1.3.6 recorded every copy on A only, so B's row showed no final file. Here:
// - wr01..wr10: the resolution table of spec D 3.4 (renamed WR-01..WR-10, reconciliation RC-17), one case or more each.
// - Negatives first (SEC R-17): a mission the caller has no authority over (not linked, linked only to a sibling,
//   done, draft, unknown), a row of another mission, a pending row, a row without mission, traversal in the args.
//   Each one copies nothing, records nothing and says `mission-refused`.
// - render_wrapper_only_args_never_reach_next: `mission` and `row` are listed on the wrapper schema and stripped
//   before the vendored studio_render (ajv, additionalProperties: false) sees the arguments.
// Real SqliteStudioStore with missionGuard: true (mc5 seeding helper); projectCopyAfterRender called directly with the
// render's outputs, as the wrapper does after a verified whole-document render. No port, no render engine.
//
// Folder: row 62 (C-01..C-03) moves the copy from deliverables/<m>/ to docs/<m>/11_deliverables/. This row resolves
// WHICH mission; the folder assertions accept the resolved mission's folder in either shape (isMissionDeliverablePath).
import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { newId, sha256Hex } from "../../src/store/index.ts"
import type { NewMission, RowDeliverable } from "../../src/store/mission/index.ts"
import { isMissionDeliverablePath } from "../../src/store/mission/deliverable-path.ts"
import { projectCopyAfterRender, projectCopyLines, type ProjectCopyReply } from "../../src/mcp-host/verify/project-copy.ts"
import { renderVerifyWrapper, RENDER_VERIFY_TOOL } from "../../src/mcp-host/verify/render-wrapper.ts"
import { TOOLS } from "../../vendor/scripts/studio/mcp/tools"
import { closeStores, openStore, row, RUN, seedDocument, U1, type Rec, type Tx } from "../mc5-row-close-gate/_seed.ts"

const store = await openStore("rel137-b9-working-mission")
afterAll(async () => closeStores())

const tx = <R>(fn: (t: Tx) => R) => store.transaction(async (t) => fn(t))
const logs: Array<{ level: string; message: string; context?: Rec }> = []
const log = (level: "info" | "warn" | "error", _source: string, message: string, context?: Rec) => void logs.push({ level, message, context })

/** Swarm session refs of the shape the store accepts (mission-tools SWARM_REF_RE). */
let refN = 0
const ref = () => `ses_${(++refN).toString(16).padStart(12, "0")}${"Abcdefghijklmn"}`
const ROOT_SES = ref() // the controller session (parent)
const CHILD_SES = ref() // a subagent of ROOT_SES
const SIBLING_SES = ref() // another subagent of ROOT_SES
const OTHER_SES = ref() // an unrelated session

let mN = 0
interface M { id: string; dir: string }
/** A running `document` mission with `rowIds`; `running` rows move to running. Linked to `sessions` (client swarm). */
async function mission(o: { rows?: string[]; running?: string[]; sessions?: string[]; dir?: string; status?: "draft" | "running" } = {}): Promise<M> {
  const id = `2026-11-23_b9-wm-m${++mN}`
  const dir = o.dir ?? join(RUN, `project-wm-${mN}`)
  mkdirSync(dir, { recursive: true })
  const rows = o.rows ?? ["1"]
  const doc: NewMission = { id, title: `Mission ${id}`, type: "document", owner: "master-controller", project: { dir }, rows: rows.map((r) => row(r)), decisions: [U1] }
  await store.transaction(async (t) => store.missions.create(t, doc, { attested: true }))
  for (const s of o.sessions ?? []) await tx((t) => store.missions.linkSession(t, id, { client: "swarm", ref: s }))
  if (o.status === "draft") return { id, dir }
  await tx((t) => store.missions.approve(t, id, "U1"))
  const running = o.running ?? rows
  if (running.length > 0) await tx((t) => store.missions.updateRows(t, id, running.map((r) => ({ id: r, status: "running" as const }))))
  const st = store.missions.get(id)!.mission.status
  if (st !== "running") await tx((t) => store.missions.setStatus(t, id, "running"))
  return { id, dir }
}
/** Closes a mission as `done` the way a finished 1.3.6 mission sits in the store (rows done, time_closed set). */
const closeDone = (m: M) => tx((t) => {
  t.run("UPDATE mission_row SET status = 'done', time_finished = coalesce(time_finished, ?) WHERE mission_id = ?", [Date.now(), m.id])
  t.run("UPDATE mission SET status = 'done', time_closed = ? WHERE id = ?", [Date.now(), m.id])
})

interface D { documentId: string; revisionNo: number; bytes: Uint8Array }
/** The document, owned by `owner` under `docKey` (or by no mission). */
function document(owner: M | null, docKey: string | null, o: { number?: string } = {}): Promise<D> {
  return tx((t) => {
    const d = seedDocument(t, { mission: owner?.id ?? (null as unknown as string), docKey: docKey ?? (null as unknown as string) })
    if (o.number !== undefined) t.run("UPDATE document SET doc_number = ? WHERE id = ?", [o.number, d.documentId])
    return { documentId: d.documentId, revisionNo: d.revisionNo, bytes: new TextEncoder().encode(`${d.documentId}-r${d.revisionNo}`) }
  })
}
/** A new Studio revision of the document (an edit by whichever mission works on it). */
function revise(d: D): Promise<D> {
  return tx((t) => {
    const no = d.revisionNo + 1
    const prev = t.get<{ template_version_id: string }>("SELECT template_version_id FROM revision WHERE document_id = ? AND revision_no = ?", [d.documentId, d.revisionNo])!
    t.run(
      `INSERT INTO revision (id, document_id, revision_no, parent_revision_no, template_version_id, snapshot, snapshot_sha256, input_sha256, doc_rev, change_what, change_why, change_impact, lint_report, created_by, time_created)
       VALUES (?, ?, ?, ?, ?, '{}', ?, ?, 'A', 'w', 'y', 'i', NULL, 'swarm', ?)`,
      [newId(), d.documentId, no, d.revisionNo, prev.template_version_id, "d".repeat(64), "e".repeat(64), Date.now()],
    )
    t.run("UPDATE document SET current_revision_no = ? WHERE id = ?", [no, d.documentId])
    return { ...d, revisionNo: no, bytes: new TextEncoder().encode(`${d.documentId}-r${no}`) }
  })
}
const outputs = (d: D) => [{ format: "PDF", role: "PRIMARY", sha256: sha256Hex(d.bytes), bytes: d.bytes }]
const caller = (session?: string, parent?: string) => ({ client: "swarm", ...(session ? { session } : {}), ...(parent ? { parent } : {}) })
const copy = (d: D, target: { mission?: unknown; row?: unknown }, c: { client?: string; session?: string; parent?: string }, root = RUN): Promise<ProjectCopyReply> =>
  projectCopyAfterRender(store, { documentId: d.documentId, revisionNo: d.revisionNo, outputs: outputs(d) }, log, root, target as never, c)
const deliverables = (m: M, r: string): RowDeliverable[] => store.missions.rowContract(m.id, r).deliverables
const links = (m: M, d: D) => tx((t) => t.all<{ revision_no: number; row_id: string | null }>("SELECT revision_no, row_id FROM mission_document WHERE mission_id = ? AND document_id = ? ORDER BY revision_no", [m.id, d.documentId]))
const filesUnder = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String).sort() : [])
const ok = (r: ProjectCopyReply) => {
  if (!r.ok) throw new Error(`expected a copy, got ${JSON.stringify(r)}`)
  return r
}
/** A refusal of the named mission/row: nothing copied, nothing recorded, the reason said. */
async function refusedNothingWritten(label: string, d: D, target: { mission?: unknown; row?: unknown }, c: ReturnType<typeof caller>, watch: Array<{ m: M; rows: string[] }>) {
  const before = watch.map((w) => ({ files: filesUnder(w.m.dir), rows: w.rows.map((r) => JSON.stringify(deliverables(w.m, r))) }))
  const linksBefore = await Promise.all(watch.map((w) => links(w.m, d)))
  const r = await copy(d, target, c)
  expect(r, label).toMatchObject({ ok: false, skipped: true, reason: "mission-refused" })
  expect(projectCopyLines(r)[0]).toContain("project copy: none (mission-refused")
  for (const [i, w] of watch.entries()) {
    expect(filesUnder(w.m.dir), `${label}: files of ${w.m.id}`).toEqual(before[i]!.files)
    expect(w.rows.map((x) => JSON.stringify(deliverables(w.m, x))), `${label}: rows of ${w.m.id}`).toEqual(before[i]!.rows)
    expect(await links(w.m, d), `${label}: links of ${w.m.id}`).toEqual(linksBefore[i]!)
  }
  return r as Extract<ProjectCopyReply, { skipped: true }>
}

// ── negatives first (R-17) ────────────────────────────────────────────────────────────────────────────────────────

describe("row 137 negatives: a named mission or row the caller has no authority over copies nothing", () => {
  test("wr03_mission_not_linked_to_caller_or_parent_refused", async () => {
    const owner = await mission({ sessions: [ROOT_SES] })
    const foreign = await mission({ sessions: [OTHER_SES] })
    const d = await document(owner, "row-1-laporan")
    const r = await refusedNothingWritten("foreign", d, { mission: foreign.id, row: "1" }, caller(ROOT_SES), [{ m: owner, rows: ["1"] }, { m: foreign, rows: ["1"] }])
    expect(r.message).toContain("not linked")
    // no session at all: nothing can be linked, so a named mission is refused too
    await refusedNothingWritten("anonymous", d, { mission: owner.id, row: "1" }, { client: "swarm" }, [{ m: owner, rows: ["1"] }])
    // another client's link does not count for a swarm caller
    await tx((t) => store.missions.linkSession(t, foreign.id, { client: "claude", ref: "claude-session-1" }))
    await refusedNothingWritten("claude link", d, { mission: foreign.id }, { client: "swarm", session: "claude-session-1" }, [{ m: foreign, rows: ["1"] }])
  })

  test("wr03_mission_linked_only_to_a_sibling_of_the_parent_refused", async () => {
    const owner = await mission({ sessions: [ROOT_SES] })
    const sib = await mission({ sessions: [SIBLING_SES] })
    const d = await document(owner, "row-1-laporan")
    await refusedNothingWritten("sibling", d, { mission: sib.id, row: "1" }, caller(CHILD_SES, ROOT_SES), [{ m: sib, rows: ["1"] }, { m: owner, rows: ["1"] }])
  })

  test("wr03_mission_done_draft_or_unknown_refused", async () => {
    const owner = await mission({ sessions: [ROOT_SES] })
    const d = await document(owner, "row-1-laporan")
    const done = await mission({ sessions: [ROOT_SES] })
    await closeDone(done)
    const draft = await mission({ sessions: [ROOT_SES], status: "draft" })
    const w = [{ m: owner, rows: ["1"] }, { m: done, rows: ["1"] }]
    expect((await refusedNothingWritten("done", d, { mission: done.id, row: "1" }, caller(ROOT_SES), w)).message).toContain("not running")
    await refusedNothingWritten("draft", d, { mission: draft.id }, caller(ROOT_SES), w)
    expect((await refusedNothingWritten("unknown", d, { mission: "2026-11-23_no-such-mission" }, caller(ROOT_SES), w)).message).toContain("unknown")
  })

  test("wr04_row_of_another_mission_or_not_running_refused", async () => {
    const a = await mission({ rows: ["1"], sessions: [ROOT_SES] })
    const b = await mission({ rows: ["1", "2", "3"], running: ["1"], sessions: [ROOT_SES] })
    const d = await document(a, "row-1-laporan")
    const w = [{ m: a, rows: ["1"] }, { m: b, rows: ["1", "2", "3"] }]
    // row 9 is not in mission b (it exists nowhere); row 2 is pending in b
    expect((await refusedNothingWritten("not in mission", d, { mission: b.id, row: "9" }, caller(ROOT_SES), w)).message).toContain("row 9")
    expect((await refusedNothingWritten("pending row", d, { mission: b.id, row: "2" }, caller(ROOT_SES), w)).message).toContain("not running")
  })

  test("wr05_row_without_mission_refused", async () => {
    const a = await mission({ sessions: [ROOT_SES] })
    const d = await document(a, "row-1-laporan")
    expect((await refusedNothingWritten("row only", d, { row: "1" }, caller(ROOT_SES), [{ m: a, rows: ["1"] }])).message).toContain("row needs mission")
  })

  test("traversal_or_malformed_mission_and_row_args_refused", async () => {
    const a = await mission({ sessions: [ROOT_SES] })
    const d = await document(a, "row-1-laporan")
    const w = [{ m: a, rows: ["1"] }]
    for (const bad of ["../x", "../../" + a.id, `${a.id}/../x`, `${a.id}/x`, "..", "", " ", `${a.id}\u0000`, 7, null, { id: a.id }])
      await refusedNothingWritten(`mission ${JSON.stringify(bad)}`, d, { mission: bad, row: "1" }, caller(ROOT_SES), w)
    for (const bad of ["../1", "1/..", "0", "01", "1/2", "12345", "1A", " 1", 1, ["1"]])
      await refusedNothingWritten(`row ${JSON.stringify(bad)}`, d, { mission: a.id, row: bad }, caller(ROOT_SES), w)
    expect(existsSync(join(RUN, "deliverables"))).toBe(false)
    expect(existsSync(join(RUN, "docs"))).toBe(false)
  })
})

// ── T10 replay ───────────────────────────────────────────────────────────────────────────────────────────────────

describe("row 137 T10 replay: a document owned by A, rendered by the working mission B, is recorded on B", () => {
  test("t10_owner_A_then_working_B_recorded_on_B", async () => {
    const a = await mission({ rows: ["11", "12"], sessions: [ROOT_SES] })
    let d = await document(a, "row-12-sa-gsp")
    // (1)-(2) A renders its own document: no args, recorded on A's docKey row (WR-06: A runs, is linked and owns it)
    const first = ok(await copy(d, {}, caller(ROOT_SES)))
    expect(first).toMatchObject({ row: "12", recorded: true, mission: a.id })
    expect(first.files.every((f) => isMissionDeliverablePath(a.id, f.path))).toBe(true)
    expect(deliverables(a, "12").map((x) => x.revisionNo)).toEqual([d.revisionNo])
    // A closes; B starts in the same controller session and edits the document (revision rises)
    await closeDone(a)
    const b = await mission({ rows: ["1", "3"], running: ["3"], sessions: [ROOT_SES] })
    d = await revise(d)
    // (3) B's subagent renders and names its mission (SD-3). Row: B does not own the doc and has no link yet, so the
    // only running row of B (WR-02). 1.3.6 would have recorded this on A row 12, and B's row would show nothing.
    const second = ok(await copy(d, { mission: b.id }, caller(CHILD_SES, ROOT_SES)))
    expect(second).toMatchObject({ row: "3", recorded: true, mission: b.id })
    expect(second.files.every((f) => isMissionDeliverablePath(b.id, f.path) && f.path.includes(`/${b.id}/`))).toBe(true)
    expect(deliverables(b, "3")).toHaveLength(1)
    expect(deliverables(b, "3")[0]).toMatchObject({ revisionNo: d.revisionNo, documentId: d.documentId, latest: true })
    expect(deliverables(b, "1")).toEqual([])
    // A's row keeps only its own revision (nothing of B's render lands on the owner)
    expect(deliverables(a, "12").map((x) => x.revisionNo)).toEqual([d.revisionNo - 1])
    // the copy is in B's project folder, not A's
    expect(filesUnder(b.dir).some((f) => f.includes(b.id))).toBe(true)
    expect(filesUnder(a.dir).some((f) => f.includes(b.id))).toBe(false)
    // SD-6: mission_document links the revision to B and the row
    expect(await links(b, d)).toEqual([{ revision_no: d.revisionNo, row_id: "3" }])
    // (4) the next render with no arguments finds B through that link (WR-06); A is done and not a candidate
    d = await revise(d)
    const third = ok(await copy(d, {}, caller(ROOT_SES)))
    expect(third).toMatchObject({ row: "3", recorded: true, mission: b.id })
    expect(deliverables(b, "3").filter((x) => x.latest).map((x) => x.revisionNo)).toEqual([d.revisionNo])
    expect(deliverables(a, "12").map((x) => x.revisionNo)).toEqual([d.revisionNo - 2])
  })
})

// ── the rest of the table ────────────────────────────────────────────────────────────────────────────────────────

describe("row 137 WR-01..WR-10", () => {
  test("wr01_explicit_mission_and_row_through_the_parent_link", async () => {
    const owner = await mission({ sessions: [OTHER_SES] })
    const b = await mission({ rows: ["1", "2"], sessions: [ROOT_SES] })
    const d = await document(owner, "row-1-laporan")
    // the subagent is not linked itself; its parent is
    const r = ok(await copy(d, { mission: b.id, row: "2" }, caller(CHILD_SES, ROOT_SES)))
    expect(r).toMatchObject({ mission: b.id, row: "2", recorded: true })
    expect(deliverables(b, "2")).toHaveLength(1)
    expect(deliverables(owner, "1")).toEqual([])
    expect(await links(b, d)).toEqual([{ revision_no: d.revisionNo, row_id: "2" }])
  })

  test("wr02_mission_only_row_from_docKey_then_link_then_single_running_row_else_none", async () => {
    // docKey row of the named mission that owns the document
    const a = await mission({ rows: ["1", "4"], sessions: [ROOT_SES] })
    const da = await document(a, "row-4-kajian")
    expect(ok(await copy(da, { mission: a.id }, caller(ROOT_SES)))).toMatchObject({ mission: a.id, row: "4", recorded: true })
    // newest mission_document row of the named mission
    const b = await mission({ rows: ["1", "2"], sessions: [ROOT_SES] })
    await tx((t) => t.run("INSERT INTO mission_document (mission_id, document_id, revision_no, row_id, time_linked) VALUES (?, ?, ?, ?, ?)", [b.id, da.documentId, da.revisionNo, "2", Date.now()]))
    expect(ok(await copy(da, { mission: b.id }, caller(ROOT_SES)))).toMatchObject({ mission: b.id, row: "2", recorded: true })
    // several running rows, no docKey, no link: copied, not recorded, told to pass row
    const c = await mission({ rows: ["1", "2"], sessions: [ROOT_SES] })
    const r = ok(await copy(da, { mission: c.id }, caller(ROOT_SES)))
    expect(r).toMatchObject({ mission: c.id, row: null, recorded: false })
    expect(r.note).toContain("pass row on studio_render")
    expect(deliverables(c, "1")).toEqual([])
    expect(deliverables(c, "2")).toEqual([])
  })

  test("wr06_no_args_the_one_running_linked_mission_that_links_the_document", async () => {
    const owner = await mission({ sessions: [OTHER_SES] })
    const b = await mission({ rows: ["5"], sessions: [ROOT_SES] })
    const d = await document(owner, "row-1-laporan")
    await tx((t) => t.run("INSERT INTO mission_document (mission_id, document_id, revision_no, row_id, time_linked) VALUES (?, ?, ?, ?, ?)", [b.id, d.documentId, d.revisionNo, "5", Date.now()]))
    expect(ok(await copy(d, {}, caller(CHILD_SES, ROOT_SES)))).toMatchObject({ mission: b.id, row: "5", recorded: true })
    expect(deliverables(owner, "1")).toEqual([])
  })

  test("wr07_no_args_several_candidates_owner_first_else_newest_link_and_named", async () => {
    const owner = await mission({ rows: ["1"], sessions: [ROOT_SES] })
    const b = await mission({ rows: ["1"], sessions: [ROOT_SES] })
    const c = await mission({ rows: ["1"], sessions: [ROOT_SES] })
    const d = await document(owner, "row-1-laporan")
    const link = (m: M, at: number) => tx((t) => t.run("INSERT INTO mission_document (mission_id, document_id, revision_no, row_id, time_linked) VALUES (?, ?, ?, ?, ?)", [m.id, d.documentId, d.revisionNo, "1", at]))
    await link(b, 1_000)
    await link(c, 2_000)
    const r1 = ok(await copy(d, {}, caller(ROOT_SES)))
    expect(r1).toMatchObject({ mission: owner.id, row: "1", recorded: true })
    expect(r1.note).toContain(owner.id)
    // the owner closes: the newest link wins (c), and the reply names the choice
    await closeDone(owner)
    const r2 = ok(await copy(d, {}, caller(ROOT_SES)))
    expect(r2).toMatchObject({ mission: c.id, row: "1", recorded: true })
    expect(r2.note).toContain(c.id)
    expect(projectCopyLines(r2).join("\n")).toContain(c.id)
    expect(deliverables(b, "1")).toEqual([])
  })

  test("wr08_no_args_no_linked_candidate_falls_back_to_the_owner", async () => {
    const owner = await mission({ rows: ["1", "2"], sessions: [OTHER_SES] })
    await mission({ rows: ["1"], sessions: [ROOT_SES] }) // linked to the caller, but neither owns nor links the doc
    const d = await document(owner, "row-2-laporan")
    expect(ok(await copy(d, {}, caller(ROOT_SES)))).toMatchObject({ mission: owner.id, row: "2", recorded: true })
  })

  test("wr09_no_args_no_owner_no_linked_mission_no_copy", async () => {
    await mission({ rows: ["1"], sessions: [ROOT_SES] })
    const d = await document(null, null)
    const r = await copy(d, {}, caller(ROOT_SES))
    expect(r).toMatchObject({ ok: false, skipped: true, reason: "no-mission" })
  })

  test("wr10_resolved_mission_project_outside_the_session_root_refused_PATH_OUTSIDE_ROOT", async () => {
    const outside = join(RUN, "..", `outside-${Date.now()}`)
    const owner = await mission({ sessions: [OTHER_SES] })
    const b = await mission({ rows: ["1"], sessions: [ROOT_SES], dir: outside })
    const d = await document(owner, "row-1-laporan")
    const r = await copy(d, { mission: b.id, row: "1" }, caller(ROOT_SES), join(RUN, "session-root-only"))
    expect(r).toMatchObject({ ok: false, code: "PATH_OUTSIDE_ROOT" })
    expect(filesUnder(outside)).toEqual([])
    expect(deliverables(b, "1")).toEqual([])
    expect(await links(b, d)).toEqual([])
  })

  test("wr10_traversal_doc_number_refused_PATH_OUTSIDE_ROOT", async () => {
    const b = await mission({ rows: ["1"], sessions: [ROOT_SES] })
    const d = await document(b, "row-1-laporan", { number: "../../escape" })
    const r = await copy(d, { mission: b.id, row: "1" }, caller(ROOT_SES))
    expect(r).toMatchObject({ ok: false, code: "PATH_OUTSIDE_ROOT" })
    expect(filesUnder(b.dir)).toEqual([])
    expect(existsSync(join(RUN, "escape"))).toBe(false)
  })

  test("wr10_symlinked_folder_in_the_working_mission_project_refused (P-09)", async () => {
    const elsewhere = join(RUN, `elsewhere-${Date.now()}`)
    mkdirSync(elsewhere, { recursive: true })
    const owner = await mission({ sessions: [OTHER_SES] })
    const b = await mission({ rows: ["1"], sessions: [ROOT_SES] })
    // whichever first folder the copier uses (deliverables/ today, docs/ after row 62) is a link out of the project
    symlinkSync(elsewhere, join(b.dir, "deliverables"))
    symlinkSync(elsewhere, join(b.dir, "docs"))
    const d = await document(owner, "row-1-laporan")
    const r = await copy(d, { mission: b.id, row: "1" }, caller(ROOT_SES))
    expect(r).toMatchObject({ ok: false, code: "PATH_OUTSIDE_ROOT" })
    expect(filesUnder(elsewhere)).toEqual([])
    expect(deliverables(b, "1")).toEqual([])
  })
})

// ── row 62: the folder of the working mission (C-01..C-03, C-06, C-07) ─────────────────────────────────────────────

describe("row 62: the copy lands in the WORKING mission's docs/<m>/11_deliverables/", () => {
  test("c62_symlinked_docs_alone_in_the_working_mission_refused_nothing_recorded (P-09)", async () => {
    const elsewhere = join(RUN, `elsewhere62-${Date.now()}`)
    mkdirSync(elsewhere, { recursive: true })
    const owner = await mission({ sessions: [OTHER_SES] })
    const b = await mission({ rows: ["1"], sessions: [ROOT_SES] })
    symlinkSync(elsewhere, join(b.dir, "docs")) // only docs; no deliverables link to fall back on
    const d = await document(owner, "row-1-laporan")
    const r = await copy(d, { mission: b.id, row: "1" }, caller(ROOT_SES))
    expect(r).toMatchObject({ ok: false, code: "PATH_OUTSIDE_ROOT" })
    expect(filesUnder(elsewhere)).toEqual([])
    expect(existsSync(join(b.dir, "deliverables"))).toBe(false)
    expect(deliverables(b, "1")).toEqual([])
    expect(await links(b, d)).toEqual([])
  })

  test("c62_t10_copy_at_docs_B_11_deliverables_recorded_on_B_legacy_A_copy_untouched", async () => {
    const a = await mission({ rows: ["12"], sessions: [ROOT_SES] })
    let d = await document(a, "row-12-sa-gsp", { number: "058/GSP/LAP/XI/2026" })
    // a copy A made under 1.3.6 (legacy folder) stays where it is and stays on A's row
    const legacyName = `058-GSP-LAP-XI-2026 Rev A.${String(d.revisionNo).padStart(3, "0")}.pdf`
    mkdirSync(join(a.dir, "deliverables", a.id), { recursive: true })
    writeFileSync(join(a.dir, "deliverables", a.id, legacyName), d.bytes)
    const legacy: RowDeliverable = { path: `deliverables/${a.id}/${legacyName}`, format: "PDF", docRev: "A", revisionNo: d.revisionNo, sha256: sha256Hex(d.bytes), latest: true, documentId: d.documentId }
    await tx((t) => store.missions.setRowDeliverables(t, a.id, "12", [legacy]))
    await closeDone(a)
    const b = await mission({ rows: ["1", "3"], running: ["3"], sessions: [ROOT_SES] })
    d = await revise(d)
    const r = ok(await copy(d, { mission: b.id }, caller(CHILD_SES, ROOT_SES)))
    const name = `058-GSP-LAP-XI-2026 Rev A.${String(d.revisionNo).padStart(3, "0")}.pdf`
    expect(r).toMatchObject({ mission: b.id, row: "3", recorded: true, dir: join(realpathSync(b.dir), "docs", b.id, "11_deliverables") })
    expect(r.files.map((f) => f.path)).toEqual([`docs/${b.id}/11_deliverables/${name}`])
    expect(readdirSync(join(b.dir, "docs", b.id, "11_deliverables"))).toEqual([name])
    expect(deliverables(b, "3").map((x) => x.path)).toEqual([`docs/${b.id}/11_deliverables/${name}`])
    expect(projectCopyLines(r)[0]).toBe(`project copy: OK 1 files in docs/${b.id}/11_deliverables/ (row 3 deliverables updated)`)
    expect(projectCopyLines(r)).toContain(`  mission: ${b.id} row 3`)
    // nothing of B's render in A's project or the legacy folder; A's legacy copy and row unchanged
    expect(existsSync(join(b.dir, "deliverables"))).toBe(false)
    expect(filesUnder(a.dir)).toEqual(["deliverables", `deliverables/${a.id}`, `deliverables/${a.id}/${legacyName}`])
    expect(sha256Hex(new Uint8Array(readFileSync(join(a.dir, "deliverables", a.id, legacyName))))).toBe(legacy.sha256)
    expect(deliverables(a, "12")).toEqual([legacy])
  })

  test("c62_mixed_row_legacy_rev_then_new_rev_latest_moves_across_prefixes (C-07)", async () => {
    const m = await mission({ rows: ["2"], sessions: [ROOT_SES] })
    let d = await document(m, "row-2-laporan")
    const legacy: RowDeliverable = { path: `deliverables/${m.id}/legacy Rev A.001.pdf`, format: "PDF", docRev: "A", revisionNo: d.revisionNo, sha256: sha256Hex(d.bytes), latest: true, documentId: d.documentId }
    await tx((t) => store.missions.setRowDeliverables(t, m.id, "2", [legacy]))
    d = await revise(d)
    const r = ok(await copy(d, {}, caller(ROOT_SES)))
    expect(r).toMatchObject({ mission: m.id, row: "2", recorded: true })
    const list = deliverables(m, "2")
    expect(list).toHaveLength(2)
    expect(list.find((x) => x.path === legacy.path)).toMatchObject({ latest: false })
    expect(list.filter((x) => x.latest).map((x) => x.path)).toEqual([r.files[0]!.path])
    expect(r.files[0]!.path.startsWith(`docs/${m.id}/11_deliverables/`)).toBe(true)
  })
})

// ── wrapper ──────────────────────────────────────────────────────────────────────────────────────────────────────

describe("row 137 render wrapper: mission and row are wrapper-only arguments", () => {
  const vendored = TOOLS.find((t) => t.name === RENDER_VERIFY_TOOL)!
  const vendoredJson = JSON.stringify(vendored.inputSchema)

  test("render_wrapper_only_args_never_reach_next (mission, row)", async () => {
    const w = renderVerifyWrapper(store as never, { log })
    const seen: Rec[] = []
    const next = async (a: Rec) => {
      seen.push(structuredClone(a))
      return { isError: true, content: [{ type: "text" as const, text: "stub" }] }
    }
    const session = { sessionId: "s", agentId: "swarm", fileRoot: RUN, callerSession: ROOT_SES }
    const args = { documentId: "doc", revisionNo: 1, formats: ["pdf"], mission: "2026-11-23_x", row: "1" }
    await w.call(args, session as never, next as never)
    await w.call({ documentId: "doc", mission: "../x" }, session as never, next as never)
    await w.call({ documentId: "doc", row: "2" }, session as never, next as never)
    expect(seen).toHaveLength(3)
    for (const a of seen) {
      expect(Object.keys(a)).not.toContain("mission")
      expect(Object.keys(a)).not.toContain("row")
    }
    expect(seen[0]).toMatchObject({ documentId: "doc", revisionNo: 1 })
    // the caller's own object is not changed
    expect(args.mission).toBe("2026-11-23_x")
    expect(args.row).toBe("1")
  })

  test("the wrapper schema lists mission and row as bare patterned strings; the vendored schema is unchanged", () => {
    const w = renderVerifyWrapper(store as never, { log })
    const props = (w.inputSchema as { properties: Record<string, Rec> }).properties
    expect(props.mission).toEqual({ type: "string", pattern: expect.any(String) })
    expect(props.row).toEqual({ type: "string", pattern: "^[1-9][0-9]{0,3}[a-z]?$" })
    expect(new RegExp(String(props.mission!.pattern)).test("2026-11-23_b9-wm-m1")).toBe(true)
    expect(new RegExp(String(props.mission!.pattern)).test("../x")).toBe(false)
    expect(((w.inputSchema as { required?: string[] }).required ?? []).includes("mission")).toBe(false)
    expect(JSON.stringify(vendored.inputSchema)).toBe(vendoredJson)
    expect(Object.keys((vendored.inputSchema as unknown as { properties: Rec }).properties)).not.toContain("mission")
  })
})
