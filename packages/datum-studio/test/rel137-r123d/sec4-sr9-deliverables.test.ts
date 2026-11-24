// Swarm 1.3.7 row 123-D (C67 SEC-4, C68 SR-9): the deliverables read of studio_mission_get (DS
// src/mcp-host/mission/deliverables.ts `readDeliverables`).
//  - SEC-4 (verification/02_security.md item 8): a shell overwrite of a final file Studio copied kept "Verified",
//    because the listing checked existence only. The listing now re-hashes each present copy (bounded: files over
//    PROJECT_COPY_REHASH_MAX_BYTES are not hashed and count as unchecked). A copy whose bytes differ from the recorded
//    sha256 is `changed: true`, its deliverable is not `verified`, and it is never named as a final file.
//  - SR-9 (verification/03_senior_review.md): `mayClose` now runs the same merge check update_row runs at the done gate,
//    so studio_mission_get never says `mayClose: true` for a row update_row would refuse with CHAPTER_INCOMPLETE.
// Real SqliteStudioStore on a temp folder (no mission guard, so the store's own close gate passes and only the merge
// check can say no); no server, no port.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { newId, sha256Hex, SqliteStudioStore } from "../../src/store/index.ts"
import type { RowDeliverable } from "../../src/store/mission/index.ts"
import * as D from "../../src/mcp-host/mission/deliverables.ts"
import type { StoreTx } from "../../src/store/types.ts"

const { finalFilesOf, readDeliverables } = D
// Namespace read so the red step of R-17 runs against the listing without the cap (then 0, which fails the test).
const PROJECT_COPY_REHASH_MAX_BYTES = (D as { PROJECT_COPY_REHASH_MAX_BYTES?: number }).PROJECT_COPY_REHASH_MAX_BYTES ?? 0

const RUN = mkdtempSync(path.join(process.env.TMPDIR ?? tmpdir(), "rel137-r123d-"))
const PROJECT = path.join(RUN, "project")
mkdirSync(PROJECT, { recursive: true })
let tick = 1_950_000_000_000
const clock = () => ++tick
const store = new SqliteStudioStore()
const M = () => store.missions
beforeAll(async () => {
  await store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: clock })
})
afterAll(async () => {
  await store.close()
})

type S = Record<string, any>
const row = (id: string, checks?: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "document-writer", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "document assembled", ...(checks !== undefined ? { checks } : {}) })
const U1 = { id: "U1", by: "user", date: "2026-11-24", text: "User approves the blueprint" }

async function runningMission(id: string, rows: S[]) {
  await store.transaction(async (t) => M().create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows, decisions: [U1] } as never, { attested: true }))
  await store.transaction(async (t) => M().approve(t, id, "U1"))
  await store.transaction(async (t) => M().updateRows(t, id, rows.map((r) => ({ id: r.id, status: "running" as const }))))
}

const para = (text: string) => ({ type: "paragraph", text })
const section = (title: string, blocks: unknown[]) => ({ title: { text: title }, blocks })
const chapter = (key: string, title: string, intro: unknown[], sections: unknown[] = []) => ({ key, title: { text: title }, intro, sections })
const cleanDoc = () => ({
  $schema: "studio.doc/v1",
  template: { slug: "laporan" },
  meta: { language: "ID" },
  chapters: [chapter("1", "PENDAHULUAN", [para("Bab ini menjelaskan latar belakang.")], [section("Latar Belakang", [para("Isi.")])])],
  appendices: [],
})
/** Audit T8 shape: chapter 1's title is a merge leftover and it opens with a sub-heading (MC-1, MC-2). */
const brokenDoc = () => ({ ...cleanDoc(), chapters: [chapter("1", "## 1", [], [section("1.1 Isi", [para("Isi fragmen.")])])] })
const snapshotOf = (doc: unknown) => JSON.stringify({ schema: "studio.norm/v1", doc, units: [], blocks: [], numbering: {}, register: {} })

/** One Studio document of `mission` under docKey `key` with one revision holding `snapshot`. */
function seedDocument(t: StoreTx, mission: string, key: string, snapshot: string): { documentId: string } {
  const t0 = clock()
  const [tId, vId, dId, rId] = [newId(), newId(), newId(), newId()]
  t.run("INSERT INTO template (id, slug, origin, name, kind, latest_version_no, created_by, time_created, time_updated) VALUES (?, ?, 'user', 'Tpl r123d', 'DOCUMENT', 1, 'swarm', ?, ?)", [tId, `user-tpl-r123d-${tId}`, t0, t0])
  t.run(
    `INSERT INTO template_version (id, template_id, version_no, definition, definition_sha256, overrides, resolved_params, params_sha256, role_formats, section_plan, assets, provenance, change_note, created_by, time_created)
     VALUES (?, ?, 1, '{}', ?, '{}', '{}', ?, '{}', '[]', '[]', '{"origin":"test"}', 'v1', 'swarm', ?)`,
    [vId, tId, sha256Hex("{}"), sha256Hex("{}"), t0],
  )
  t.run(
    "INSERT INTO document (id, doc_number, doc_number_safe, number_source, title, type_code, classification, tier, template_id, current_revision_no, created_by, time_created, time_updated, mission_folder, mission_doc_key) VALUES (?, ?, ?, 'AGENT', 'Dokumen r123d', 'KT', 'TERBATAS', 'NOTA', ?, 1, 'swarm', ?, ?, ?, ?)",
    [dId, `9/GSP/KT/XI/2026-${dId}`, `9-GSP-KT-XI-2026-${dId}`, tId, t0, t0, mission, key],
  )
  t.run(
    `INSERT INTO revision (id, document_id, revision_no, parent_revision_no, template_version_id, snapshot, snapshot_sha256, input_sha256, doc_rev, change_what, change_why, change_impact, created_by, time_created)
     VALUES (?, ?, 1, NULL, ?, ?, ?, ?, 'A', 'w', 'y', 'i', 'swarm', ?)`,
    [rId, dId, vId, snapshot, sha256Hex(snapshot), "e".repeat(64), t0],
  )
  return { documentId: dId }
}

const read = (mission: string) => store.transaction(async (q) => readDeliverables(q, mission, new Set(["1", "2"]), M()))

describe("SEC-4: a hand-changed project copy loses Verified on the next listing", () => {
  test("sec4_shell_overwrite_drops_verified_and_final_file", async () => {
    const MI = "2026-11-24_r123d-sec4"
    await runningMission(MI, [row("1")])
    const { documentId } = await store.transaction(async (t) => seedDocument(t, MI, "row-1-laporan", snapshotOf(cleanDoc())))
    const rel = `docs/${MI}/11_deliverables/Laporan 9-GSP-KT-XI-2026 Rev A.001.pdf`
    const abs = path.join(PROJECT, rel)
    mkdirSync(path.dirname(abs), { recursive: true })
    writeFileSync(abs, "studio bytes")
    const item: RowDeliverable = { path: rel, format: "PDF", docRev: "A", revisionNo: 1, sha256: sha256Hex("studio bytes"), latest: true, documentId }
    await store.transaction(async (t) => M().setRowDeliverables(t, MI, "1", [item]))

    // the copy as Studio wrote it: intact, named as the final file
    let d = (await read(MI)).find((x) => x.documentId === documentId)!
    expect(d.projectFiles![0]).toEqual({ path: rel, absolutePath: abs, format: "PDF", docRev: "A", revisionNo: 1, sha256: item.sha256, latest: true, present: true })
    expect(finalFilesOf([d]).map((f) => f.absolutePath)).toEqual([abs])

    // a shell overwrite after the gate: same name, other bytes
    writeFileSync(abs, "changed by hand")
    d = (await read(MI)).find((x) => x.documentId === documentId)!
    expect(d.projectFiles![0]).toMatchObject({ present: true, sha256: item.sha256, changed: true })
    expect(d.verified).toBe(false)
    expect(finalFilesOf([d])).toEqual([])

    // restoring Studio's bytes restores the copy (the check is by content, re-run on every listing)
    writeFileSync(abs, "studio bytes")
    d = (await read(MI)).find((x) => x.documentId === documentId)!
    expect("changed" in d.projectFiles![0]!).toBe(false)
    expect(finalFilesOf([d]).map((f) => f.absolutePath)).toEqual([abs])
  })

  test("sec4_copy_over_the_rehash_cap_is_unchecked_not_verified", async () => {
    expect(PROJECT_COPY_REHASH_MAX_BYTES).toBeGreaterThan(0)
    const MI = "2026-11-24_r123d-sec4-big"
    await runningMission(MI, [row("1")])
    const { documentId } = await store.transaction(async (t) => seedDocument(t, MI, "row-1-laporan", snapshotOf(cleanDoc())))
    const rel = `docs/${MI}/11_deliverables/Besar 9-GSP-KT-XI-2026 Rev A.001.pdf`
    const abs = path.join(PROJECT, rel)
    mkdirSync(path.dirname(abs), { recursive: true })
    const big = Buffer.alloc(PROJECT_COPY_REHASH_MAX_BYTES + 1, 0x20)
    writeFileSync(abs, big)
    await store.transaction(async (t) => M().setRowDeliverables(t, MI, "1", [{ path: rel, format: "PDF", docRev: "A", revisionNo: 1, sha256: sha256Hex(big), latest: true, documentId }]))
    const d = (await read(MI)).find((x) => x.documentId === documentId)!
    expect(d.projectFiles![0]).toMatchObject({ present: true, unchecked: true })
    expect("changed" in d.projectFiles![0]!).toBe(false)
    expect(d.verified).toBe(false)
    // not proven changed: still listed as the final file
    expect(finalFilesOf([d]).map((f) => f.absolutePath)).toEqual([abs])
  })
})

describe("SR-9: mayClose runs the merge check update_row runs", () => {
  test("sr9_mayClose_false_when_merge_check_refuses", async () => {
    const MI = "2026-11-24_r123d-sr9"
    await runningMission(MI, [row("1", "merge-check"), row("2")])
    await store.transaction(async (t) => seedDocument(t, MI, "row-1-proposal", snapshotOf(brokenDoc())))
    await store.transaction(async (t) => seedDocument(t, MI, "row-2-proposal", snapshotOf(brokenDoc())))
    const list = await read(MI)
    // row 1 asks for the merge check and its document fails it: update_row would refuse CHAPTER_INCOMPLETE
    expect(list.find((d) => d.rowId === "1")!.mayClose).toBe(false)
    // row 2 has no merge-check token: the same broken document does not hold it back
    expect(list.find((d) => d.rowId === "2")!.mayClose).toBe(true)
  })

  test("sr9_mayClose_true_when_document_is_clean", async () => {
    const MI = "2026-11-24_r123d-sr9-clean"
    await runningMission(MI, [row("1", "merge-check")])
    await store.transaction(async (t) => seedDocument(t, MI, "row-1-proposal", snapshotOf(cleanDoc())))
    expect((await read(MI)).find((d) => d.rowId === "1")!.mayClose).toBe(true)
  })
})
