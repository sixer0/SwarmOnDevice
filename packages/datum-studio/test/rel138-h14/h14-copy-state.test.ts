// Swarm 1.3.8 row 104 (H138-14, D-APP-2): the per-copy "changed" and "not checked" states of a deliverable, end to
// end on the host side (DS src/mcp-host/mission/deliverables.ts `readProjectCopies` -> `readDeliverables` ->
// `finalFilesOf`). Test-only: the host already computes both flags (1.3.7 row 123-D); this pins the four cases the
// app badge (row 105) relies on:
//  - changed: a present copy whose bytes differ from the sha256 Studio recorded -> `changed: true`;
//  - not checked: a present copy that cannot be re-hashed (unreadable here; over the cap is pinned in
//    test/rel137-r123d) -> `unchecked: true`;
//  - missing: a copy not on disk -> `present: false` and neither flag;
//  - latest vs older: only a LATEST copy lowers the deliverable's `verified`; a changed / unchecked older copy keeps
//    its own flag and leaves `verified` as the outputs say.
// Each document carries one PRIMARY PDF output with a matching `verified` record, so `verified` starts true and every
// drop below comes from the project copies alone. Real SqliteStudioStore on a temp folder; no server, no port.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { newId, sha256Hex, SqliteStudioStore } from "../../src/store/index.ts"
import type { RowDeliverable } from "../../src/store/mission/index.ts"
import { finalFilesOf, readDeliverables, type DeliverableWire } from "../../src/mcp-host/mission/deliverables.ts"
import type { StoreTx } from "../../src/store/types.ts"

const RUN = mkdtempSync(path.join(process.env.TMPDIR ?? tmpdir(), "rel138-h14-"))
const PROJECT = path.join(RUN, "project")
mkdirSync(PROJECT, { recursive: true })
let tick = 1_960_000_000_000
const clock = () => ++tick
const store = new SqliteStudioStore()
const M = () => store.missions
beforeAll(async () => {
  await store.open(path.join(RUN, "store"), { release: "1.3.8", log: () => {}, agentClock: clock })
})
afterAll(async () => {
  await store.close()
  rmSync(RUN, { recursive: true, force: true })
})

const STUDIO_NEW = "studio bytes of revision 2"
const STUDIO_OLD = "studio bytes of revision 1"
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "document-writer", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "document assembled" })

/** A running mission with row 1 and one document `row-1-laporan` at revision 2 whose PRIMARY PDF output is verified. */
async function seed(mission: string): Promise<string> {
  await store.transaction(async (t) => M().create(t, { id: mission, title: `Mission ${mission}`, type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1")], decisions: [{ id: "U1", by: "user", date: "2026-11-25", text: "ok" }] } as never, { attested: true }))
  await store.transaction(async (t) => M().approve(t, mission, "U1"))
  await store.transaction(async (t) => M().updateRows(t, mission, [{ id: "1", status: "running" as const }]))
  return store.transaction(async (t: StoreTx) => {
    const t0 = clock()
    const [tId, vId, dId, rId, oId] = [newId(), newId(), newId(), newId(), newId()]
    t.run("INSERT INTO template (id, slug, origin, name, kind, latest_version_no, created_by, time_created, time_updated) VALUES (?, ?, 'user', 'Tpl h14', 'DOCUMENT', 1, 'swarm', ?, ?)", [tId, `user-tpl-h14-${tId}`, t0, t0])
    t.run(
      `INSERT INTO template_version (id, template_id, version_no, definition, definition_sha256, overrides, resolved_params, params_sha256, role_formats, section_plan, assets, provenance, change_note, created_by, time_created)
       VALUES (?, ?, 1, '{}', ?, '{}', '{}', ?, '{}', '[]', '[]', '{"origin":"test"}', 'v1', 'swarm', ?)`,
      [vId, tId, sha256Hex("{}"), sha256Hex("{}"), t0],
    )
    t.run(
      "INSERT INTO document (id, doc_number, doc_number_safe, number_source, title, type_code, classification, tier, template_id, current_revision_no, created_by, time_created, time_updated, mission_folder, mission_doc_key) VALUES (?, ?, ?, 'AGENT', 'Dokumen h14', 'KT', 'TERBATAS', 'NOTA', ?, 2, 'swarm', ?, ?, ?, 'row-1-laporan')",
      [dId, `9/GSP/KT/XI/2026-${dId}`, `9-GSP-KT-XI-2026-${dId}`, tId, t0, t0, mission],
    )
    t.run(
      `INSERT INTO revision (id, document_id, revision_no, parent_revision_no, template_version_id, snapshot, snapshot_sha256, input_sha256, doc_rev, change_what, change_why, change_impact, created_by, time_created)
       VALUES (?, ?, 2, NULL, ?, '{}', ?, ?, 'B', 'w', 'y', 'i', 'swarm', ?)`,
      [rId, dId, vId, sha256Hex("{}"), "e".repeat(64), t0],
    )
    const sha = sha256Hex(STUDIO_NEW)
    t.run("INSERT INTO output_file (id, kind, document_id, revision_id, format, role, rel_path, file_name, bytes, sha256, mime, time_created) VALUES (?, 'document', ?, ?, 'PDF', 'PRIMARY', ?, ?, 26, ?, 'application/pdf', ?)", [oId, dId, rId, `rel/h14-${oId}.pdf`, `h14-${oId}.pdf`, sha, t0])
    t.run("INSERT INTO output_verification (output_file_id, output_sha256, revision_id, state, checks_version, fail_count, unknown_count, report, report_sha256, verified_by, time_verified) VALUES (?, ?, ?, 'verified', 1, 0, 0, '{}', ?, 'host', 1)", [oId, sha, rId, "f".repeat(64)])
    return dId
  })
}

/** Two project copies of the document: the latest (revision 2) PDF and an older (revision 1) PDF, both written as Studio wrote them. */
async function copies(mission: string, documentId: string) {
  const dir = `docs/${mission}/11_deliverables`
  const latest = { rel: `${dir}/Laporan Rev B.002.pdf`, abs: path.join(PROJECT, dir, "Laporan Rev B.002.pdf") }
  const older = { rel: `${dir}/Laporan Rev A.001.pdf`, abs: path.join(PROJECT, dir, "Laporan Rev A.001.pdf") }
  mkdirSync(path.join(PROJECT, dir), { recursive: true })
  writeFileSync(latest.abs, STUDIO_NEW)
  writeFileSync(older.abs, STUDIO_OLD)
  const items: RowDeliverable[] = [
    { path: older.rel, format: "PDF", docRev: "A", revisionNo: 1, sha256: sha256Hex(STUDIO_OLD), latest: false, documentId },
    { path: latest.rel, format: "PDF", docRev: "B", revisionNo: 2, sha256: sha256Hex(STUDIO_NEW), latest: true, documentId },
  ]
  await store.transaction(async (t) => M().setRowDeliverables(t, mission, "1", items))
  return { latest, older }
}

const read = async (mission: string, documentId: string): Promise<DeliverableWire> =>
  (await store.transaction(async (q) => readDeliverables(q, mission, new Set(["1"]), M()))).find((d) => d.documentId === documentId)!
/** The two state flags of each copy, newest revision first (the listing's order). */
const flags = (d: DeliverableWire) => d.projectFiles!.map((f) => ({ revisionNo: f.revisionNo, latest: f.latest, present: f.present, changed: f.changed ?? false, unchecked: f.unchecked ?? false }))
const intact = (revisionNo: number, latest: boolean) => ({ revisionNo, latest, present: true, changed: false, unchecked: false })
// chmod 000 does not stop root from reading; the unreadable case then has nothing to prove.
const isRoot = typeof process.getuid === "function" && process.getuid() === 0

describe("H138-14: per-copy changed / not-checked states on the deliverables read", () => {
  test("h14_intact_copies_carry_no_flag_and_the_line_stays_verified", async () => {
    const MI = "2026-11-25_h14-intact"
    const doc = await seed(MI)
    const { latest } = await copies(MI, doc)
    const d = await read(MI, doc)
    expect(flags(d)).toEqual([intact(2, true), intact(1, false)])
    for (const f of d.projectFiles!) expect("changed" in f || "unchecked" in f).toBe(false)
    expect(d.verified).toBe(true)
    expect(finalFilesOf([d]).map((f) => f.absolutePath)).toEqual([latest.abs])
  })

  test("h14_latest_changed_is_flagged_lowers_verified_and_is_not_final", async () => {
    const MI = "2026-11-25_h14-latest-changed"
    const doc = await seed(MI)
    const { latest } = await copies(MI, doc)
    writeFileSync(latest.abs, "edited by hand after the copy")
    let d = await read(MI, doc)
    expect(flags(d)).toEqual([{ ...intact(2, true), changed: true }, intact(1, false)])
    expect(d.projectFiles![0]!.sha256).toBe(sha256Hex(STUDIO_NEW)) // the recorded hash is kept, not replaced
    expect(d.verified).toBe(false)
    expect(finalFilesOf([d])).toEqual([])
    // Studio's bytes back: the flag goes (recomputed on every read, nothing stored)
    writeFileSync(latest.abs, STUDIO_NEW)
    d = await read(MI, doc)
    expect(flags(d)).toEqual([intact(2, true), intact(1, false)])
    expect(d.verified).toBe(true)
  })

  test.skipIf(isRoot)("h14_latest_unchecked_is_flagged_lowers_verified_but_stays_final", async () => {
    const MI = "2026-11-25_h14-latest-unchecked"
    const doc = await seed(MI)
    const { latest } = await copies(MI, doc)
    chmodSync(latest.abs, 0o000)
    try {
      const d = await read(MI, doc)
      expect(flags(d)).toEqual([{ ...intact(2, true), unchecked: true }, intact(1, false)])
      expect("changed" in d.projectFiles![0]!).toBe(false)
      expect(d.verified).toBe(false)
      // not proven changed: still Studio's final file
      expect(finalFilesOf([d]).map((f) => f.absolutePath)).toEqual([latest.abs])
    } finally {
      chmodSync(latest.abs, 0o644)
    }
    const d = await read(MI, doc)
    expect(flags(d)[0]).toEqual(intact(2, true))
    expect(d.verified).toBe(true)
  })

  test("h14_missing_copy_gets_neither_flag_and_does_not_lower_verified", async () => {
    const MI = "2026-11-25_h14-missing"
    const doc = await seed(MI)
    const { latest, older } = await copies(MI, doc)
    rmSync(latest.abs)
    rmSync(older.abs)
    const d = await read(MI, doc)
    expect(flags(d)).toEqual([
      { revisionNo: 2, latest: true, present: false, changed: false, unchecked: false },
      { revisionNo: 1, latest: false, present: false, changed: false, unchecked: false },
    ])
    for (const f of d.projectFiles!) expect("changed" in f || "unchecked" in f).toBe(false)
    // a missing copy is the "not in project" state, not a changed one: the outputs' verdict stands
    expect(d.verified).toBe(true)
    expect(finalFilesOf([d])).toEqual([])
  })

  test("h14_older_changed_keeps_its_flag_but_leaves_verified_and_final_alone", async () => {
    const MI = "2026-11-25_h14-older-changed"
    const doc = await seed(MI)
    const { latest, older } = await copies(MI, doc)
    writeFileSync(older.abs, "older copy edited by hand")
    const d = await read(MI, doc)
    expect(flags(d)).toEqual([intact(2, true), { ...intact(1, false), changed: true }])
    expect(d.verified).toBe(true)
    expect(finalFilesOf([d]).map((f) => f.absolutePath)).toEqual([latest.abs])
  })

  test.skipIf(isRoot)("h14_older_unchecked_keeps_its_flag_but_leaves_verified_alone", async () => {
    const MI = "2026-11-25_h14-older-unchecked"
    const doc = await seed(MI)
    const { older } = await copies(MI, doc)
    chmodSync(older.abs, 0o000)
    try {
      const d = await read(MI, doc)
      expect(flags(d)).toEqual([intact(2, true), { ...intact(1, false), unchecked: true }])
      expect(d.verified).toBe(true)
    } finally {
      chmodSync(older.abs, 0o644)
    }
  })

  test("h14_latest_and_older_both_changed_flags_each_copy_and_lowers_verified_once", async () => {
    const MI = "2026-11-25_h14-both-changed"
    const doc = await seed(MI)
    const { latest, older } = await copies(MI, doc)
    writeFileSync(latest.abs, "latest edited")
    writeFileSync(older.abs, "older edited too")
    const d = await read(MI, doc)
    expect(flags(d)).toEqual([{ ...intact(2, true), changed: true }, { ...intact(1, false), changed: true }])
    expect(d.verified).toBe(false)
    expect(finalFilesOf([d])).toEqual([])
  })
})
