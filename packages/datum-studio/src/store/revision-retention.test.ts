/**
 * Swarm 1.3.3 row 82 (ST-11, decision C6): revision retention and migration 0010.
 * Fixture stores only, under ROW82_133_TEST_DIR or the OS temp folder; the live store is never opened.
 *
 * The proof test: every revision a mission, a row deliverable, an event, a snapshot, a citation, an output, a
 * verification record or mission prose refers to, plus the latest and the newest N of every document, is still
 * present and byte-identical (whole `getRevision` read) after mark and purge; unreferenced old revisions leave only
 * through a purge after the window; the backup puts them back.
 */
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join, relative } from "node:path"
import { fileURLToPath } from "node:url"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "./driver-types.ts"
import { isStoreError, type StoreErrorCode } from "./errors.ts"
import { canonicalJson, newId, sha256Hex } from "./ids.ts"
import { applyMigrations, MIGRATIONS, revertMigrations } from "./migrations/index.ts"
import { MIGRATION_0008_ID } from "./migrations/0008_datum_decision_provenance.ts"
import { MIGRATION_0009_ID } from "./migrations/0009_datum_mission_row_contract.ts"
import { MIGRATION_0010_ID } from "./migrations/0010_datum_revision_retention.ts"
import { MIGRATION_0010_DOWN_SQL } from "./migrations/0010_datum_revision_retention.down.ts"
import { KEEP_CLAUSES, readRevisionBackup, revisionKeepSet, revisionNumbersIn, RETENTION_KEEP_RECENT, RETENTION_SOFT_WINDOW_DAYS, type KeepClause } from "./revision-retention.ts"
import { SqliteStudioStore } from "./studio-store.ts"
import type { BuiltinTemplateFile, RevisionRowsInput } from "./types.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("./test-harness.node.ts")) as unknown as typeof import("./test-harness.node.ts")
const { describe, test, expect, afterAll } = T

const HERE = dirname(fileURLToPath(import.meta.url))
const PKG = join(HERE, "..", "..")
const BASE = process.env.ROW82_133_TEST_DIR ?? join(tmpdir(), "row82-133-revision-retention-test")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(join(BASE, `${isBun ? "bun" : "node"}-`))
const DAY = 86_400_000
const RELEASE = "1.3.3"
let now = 1_800_000_000_000
const clock = () => ++now
const opened: SqliteStudioStore[] = []
afterAll(async () => {
  for (const s of opened) await s.close()
})

async function openStore(name: string) {
  const s = new SqliteStudioStore()
  await s.open(join(RUN, name), { release: RELEASE, agentClock: clock })
  opened.push(s)
  return s
}
async function closeStore(s: SqliteStudioStore) {
  await s.close()
  opened.splice(opened.indexOf(s), 1)
}
function rawDb(name: string): SqliteDb {
  const db = openSqlite(join(RUN, name, "datum-studio.sqlite"))
  db.exec("PRAGMA foreign_keys = ON")
  return db
}
async function refused(p: Promise<unknown> | (() => unknown), code: StoreErrorCode): Promise<Record<string, unknown>> {
  try {
    await (typeof p === "function" ? p() : p)
  } catch (e) {
    if (!isStoreError(e, code)) throw new Error(`expected ${code}, got ${e instanceof Error ? e.message : String(e)}`)
    return e.details ?? {}
  }
  throw new Error(`expected ${code}, nothing thrown`)
}

// ── fixture ─────────────────────────────────────────────────────────────────

const DEF = { schema: "studio.template/v2", slug: "nota-dinas", slots: [{ slotKey: "isi" }] }
const BUILTIN: BuiltinTemplateFile = { slug: "nota-dinas", name: "Nota Dinas", kind: "DOCUMENT", versionNo: 1, definition: DEF, definitionSha256: sha256Hex(canonicalJson(DEF)), file: "nota-dinas.json", fileSha256: "a".repeat(64), release: RELEASE }

/** One revision's rows: a section, a chapter, a subsection, three doc_block rows, and (old shape) three legacy `block` rows. */
function rowsFor(ids: { ch: string; sub: string; blocks: string[] }, tag: string, first: boolean, legacy: boolean, refs?: Array<Record<string, unknown>>): RevisionRowsInput {
  const sectionId = newId()
  const chapterId = newId()
  const subId = newId()
  const texts = [1, 2, 3].map((i) => `${tag} paragraf ${i} ${"isi ".repeat(40)}`)
  return {
    identities: first ? [{ id: ids.ch, pid: "p-ch1", kind: "CHAPTER" }, { id: ids.sub, pid: "p-s1", kind: "SUBSECTION" }, ...ids.blocks.map((id, i) => ({ id, pid: `p-b${i + 1}`, kind: "BLOCK" }))] : [],
    sections: [{ id: sectionId, slot_key: "isi", section_type_key: "chapter", position: 1, filled: 1, payload: null, payload_sha256: "0".repeat(64) }],
    chapters: [{ id: chapterId, doc_section_id: sectionId, identity_id: ids.ch, chapter_key: "bab-1", position: 1, title: { text: "Bab 1" }, content_sha256: "1".repeat(64) }],
    subsections: [{ id: subId, chapter_id: chapterId, identity_id: ids.sub, section_no: 1, title: null, content_sha256: "2".repeat(64) }],
    blocks: texts.map((t, i) => ({ doc_section_id: sectionId, chapter_id: chapterId, subsection_id: subId, identity_id: ids.blocks[i], pid: `p-b${i + 1}`, address: `1.1.${i + 1}`, ordinal: i + 1, para_no: i + 1, type: "paragraph", content: { text: t }, text_plain: t, content_sha256: sha256Hex(t) })),
    legacyBlocks: legacy ? texts.map((t, i) => ({ block_id: `p-b${i + 1}`, address: `1.1.${i + 1}`, ordinal: i + 1, chapter_key: "bab-1", section_no: 1, para_no: i + 1, type: "paragraph", content: { text: t, internal: true }, text_plain: t, content_sha256: sha256Hex(`${t}!`) })) : [],
    contractRecord: refs ? { doc_section_id: sectionId, contract_kind: "agentWorkReport", status: "done", reported_at: 1, refs } : null,
  }
}
function content(tag: string, rows: RevisionRowsInput) {
  return { snapshot: { what: tag, body: `${tag} `.repeat(2500) }, inputSha256: sha256Hex(tag), docRev: "A", change: { what: tag, why: "fixture", impact: "none" }, createdBy: "swarm", rows }
}

let docSeq = 0
async function makeDoc(store: SqliteStudioStore, tv: string, revisions: number, over: { missionFolder?: string; legacy?: boolean; refs?: Array<Record<string, unknown>> } = {}) {
  const ids = { ch: newId(), sub: newId(), blocks: [newId(), newId(), newId()] }
  docSeq++
  const tag = (n: number) => `doc${docSeq} rev${n}`
  const doc = await store.transaction((tx) =>
    store.createDocument(tx, {
      docNumber: `${String(docSeq).padStart(3, "0")}/GSP/KT/X/2026`,
      numberSource: "AGENT",
      title: `Dokumen ${docSeq}`,
      typeCode: "KT",
      classification: "TERBATAS",
      tier: "NOTA",
      templateVersionId: tv,
      createdBy: "swarm",
      missionFolder: over.missionFolder ?? null,
      revision: content(tag(1), rowsFor(ids, tag(1), true, over.legacy === true, over.refs)),
    }),
  )
  for (let n = 2; n <= revisions; n++) {
    await store.transaction((tx) => store.appendRevision(tx, { documentId: doc.id, baseRevisionNo: "latest", ...content(tag(n), rowsFor(ids, tag(n), false, over.legacy === true)) }))
  }
  return doc.id
}

type Ref = { kind: KeepClause; documentId: string; revisionNo: number }

/**
 * A: 20 revisions, owned by mission M, old shape (legacy rows). Revisions 2-9 each carry one reference of a
 * different kind; 1 and 10 carry none; 11-20 are the newest N. B: M's work report (1 revision) citing A rev 6.
 * C: 15 revisions, no mission, no reference: 1-5 are outside the keep-set.
 */
async function fixture(name: string, opts: { deliverables?: boolean } = {}) {
  const store = await openStore(name)
  const tv = (await store.transaction((tx) => store.pinBuiltinVersion(tx, BUILTIN))).id as string
  const M = `2026-11-17_${name}`
  await store.transaction(async (tx) => {
    tx.run("INSERT INTO mission (id, title, type_id, type_version, owner, project_dir, time_created, time_updated) VALUES (?, 't', 'feature-release', 1, 'master-controller', '/p', 1, 1)", [M])
    for (const r of ["1", "2"]) tx.run("INSERT INTO mission_row (mission_id, row_id, phase_id, kind, title, agent, model_tier, size, output, verification, ord, time_created, time_updated) VALUES (?, ?, 'implementation', 'implementation', 'Row', 'coder-execution', 'thinker', 'S', 'o', 'v', ?, 1, 1)", [M, r, Number(r)])
  })
  const A = await makeDoc(store, tv, 20, { missionFolder: M, legacy: true })
  const B = await makeDoc(store, tv, 1, { missionFolder: M, refs: [{ position: 1, rel: "source", target_document_id: A, target_revision_no: 6 }] })
  const C = await makeDoc(store, tv, 15)
  const revId = (doc: string, n: number) => store.transaction(async (tx) => tx.get<{ id: string }>("SELECT id FROM revision WHERE document_id = ? AND revision_no = ?", [doc, n])!.id)
  const r7 = await revId(A, 7)
  const r8 = await revId(A, 8)
  await store.transaction(async (tx) => {
    tx.run("INSERT INTO mission_report (document_id, mission_id, kind, row_id, time_created) VALUES (?, ?, 'row', '1', 1)", [B, M])
    tx.run("INSERT INTO mission_document (mission_id, document_id, revision_no, row_id, time_linked) VALUES (?, ?, 2, '1', 1)", [M, A])
    if (opts.deliverables !== false) {
      tx.run("UPDATE mission_row SET deliverables = ? WHERE mission_id = ? AND row_id = '2'", [JSON.stringify([{ path: `deliverables/${M}/a rev3.pdf`, format: "PDF", docRev: "A", revisionNo: 3, sha256: "d".repeat(64), latest: false, documentId: A }]), M])
    }
    tx.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, detail, time_created) VALUES (?, '1', 'a', 'report', ?, 1)", [M, JSON.stringify({ documentId: A, revisionNo: 4, status: "done" })])
    tx.run("INSERT INTO mission_snapshot (id, mission_id, reason, body, time_created) VALUES (?, ?, 'manual', ?, 1)", [newId(), M, JSON.stringify({ rows: [{ id: "1", reports: [{ documentId: A, revisionNo: 5, kind: "row" }] }] })])
    for (const [rid, ok] of [[r7, false], [r8, true]] as const) {
      const out = newId()
      tx.run("INSERT INTO output_file (id, kind, document_id, revision_id, format, role, rel_path, file_name, bytes, sha256, mime, time_created) VALUES (?, 'document', ?, ?, 'PDF', 'PRIMARY', ?, 'a.pdf', 1, ?, 'application/pdf', 1)", [out, A, rid, `outputs/${out}/a.pdf`, "e".repeat(64)])
      if (ok) tx.run("INSERT INTO output_verification (output_file_id, output_sha256, revision_id, state, checks_version, fail_count, unknown_count, report, report_sha256, verified_by, time_verified) VALUES (?, ?, ?, 'verified', 1, 0, 0, '{}', ?, 'host', 1)", [out, "e".repeat(64), rid, "f".repeat(64)])
    }
    tx.run("INSERT INTO mission_decision (mission_id, decision_id, by, date, text, time_created) VALUES (?, 'C1', 'controller', '2026-11-17', 'Hasil diterima pada revisi 9; Rev A tetap.', 1)", [M])
  })
  const refs: Ref[] = [
    { kind: "mission-document", documentId: A, revisionNo: 2 },
    ...(opts.deliverables !== false ? [{ kind: "row-deliverable" as const, documentId: A, revisionNo: 3 }] : []),
    { kind: "mission-event", documentId: A, revisionNo: 4 },
    { kind: "mission-snapshot", documentId: A, revisionNo: 5 },
    { kind: "doc-ref", documentId: A, revisionNo: 6 },
    { kind: "output", documentId: A, revisionNo: 7 },
    { kind: "verification", documentId: A, revisionNo: 8 },
    { kind: "mission-text", documentId: A, revisionNo: 9 },
    { kind: "latest", documentId: A, revisionNo: 20 },
    { kind: "latest", documentId: B, revisionNo: 1 },
    { kind: "latest", documentId: C, revisionNo: 15 },
    ...Array.from({ length: RETENTION_KEEP_RECENT }, (_, i) => ({ kind: "recent" as const, documentId: A, revisionNo: 11 + i })),
    ...Array.from({ length: RETENTION_KEEP_RECENT }, (_, i) => ({ kind: "recent" as const, documentId: C, revisionNo: 6 + i })),
  ]
  const outside = [
    { documentId: A, revisionNo: 1 },
    ...(opts.deliverables === false ? [{ documentId: A, revisionNo: 3 }] : []),
    { documentId: A, revisionNo: 10 },
    ...[1, 2, 3, 4, 5].map((n) => ({ documentId: C, revisionNo: n })),
  ]
  return { store, M, A, B, C, refs, outside }
}

/** Q-REF of design 04 section 4, extended: per referenced revision the sha of its whole `getRevision` read. */
async function qref(store: SqliteStudioStore, refs: readonly Ref[]) {
  const out: string[] = []
  for (const r of refs) {
    const rev = await store.getRevision(r.documentId, r.revisionNo)
    out.push(`${r.kind}|${r.documentId}|${r.revisionNo}|${rev ? rev.revision.snapshot_sha256 : "MISSING"}|${rev ? rev.blocks.length : -1}|${rev ? rev.legacyBlocks.length : -1}|${rev ? sha256Hex(JSON.stringify(rev)) : "-"}`)
  }
  return out
}
/** The check of the proof: every referenced revision is in the keep-set with the clause of its reference. */
function missingFromKeep(keep: ReturnType<typeof revisionKeepSet>, refs: readonly Ref[]): Ref[] {
  const at = new Map([...keep.values()].map((k) => [`${k.documentId}|${k.revisionNo}`, k]))
  return refs.filter((r) => !at.get(`${r.documentId}|${r.revisionNo}`)?.clauses.includes(r.kind))
}
const reader = (s: SqliteStudioStore) => (s as unknown as { q: () => Parameters<typeof revisionKeepSet>[0] }).q()
const revCount = (db: SqliteDb) => Number(db.get<{ n: number }>("SELECT count(*) AS n FROM revision")!.n)
function schemaDump(db: SqliteDb): string {
  return db
    .all<{ type: string; name: string; sql: string | null }>("SELECT type, name, sql FROM sqlite_master ORDER BY type, name")
    .map((r) => `${r.type}|${r.name}|${r.sql ?? ""}`)
    .join("\n")
}
function familyCounts(db: SqliteDb) {
  return Object.fromEntries(["revision", "doc_section", "doc_chapter", "doc_subsection", "doc_block", "block", "contract_record", "doc_ref", "output_file", "output_verification", "revision_prune"].map((t) => [t, Number(db.get<{ n: number }>(`SELECT count(*) AS n FROM ${t}`)!.n)]))
}

// ── tests ───────────────────────────────────────────────────────────────────

describe("row 82: migration 0010", () => {
  test("0010 follows 0009 (0011, row 144, follows it), has a reverse step, adds one table and three triggers, keeps revision_immutable", async () => {
    // 1.3.3 row 144: 0011 landed after 0010, so the "last migration" pin moved by one
    // 1.3.7 row 33 (moved in row 116): 0012 landed after 0011, the pin moved by one more
    expect([MIGRATIONS.at(-3)!.seq, MIGRATIONS.at(-3)!.id]).toEqual([10, MIGRATION_0010_ID])
    expect(MIGRATION_0010_ID > MIGRATION_0009_ID).toBe(true)
    expect(MIGRATIONS.at(-3)!.down).toBe(MIGRATION_0010_DOWN_SQL)
    expect(MIGRATIONS.at(-3)!.downLossSql).toBe(undefined)
    const s = await openStore("schema")
    await closeStore(s)
    const db = rawDb("schema")
    try {
      expect(db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name IN ('revision', 'revision_prune', 'mission_document') ORDER BY name").map((r) => r.name)).toEqual(["revision_delete_guard", "revision_immutable", "revision_prune_referenced", "revision_prune_unmark"])
      expect(db.get<{ sql: string }>("SELECT sql FROM sqlite_master WHERE name = 'revision_immutable'")!.sql).toContain("BEFORE UPDATE OF id, document_id, revision_no")
      expect(db.all<{ name: string }>("PRAGMA table_info(revision_prune)").map((c) => c.name)).toEqual(["revision_id", "document_id", "revision_no", "rule_version", "time_marked"])
    } finally {
      db.close()
    }
  })

  test("forward, reverse, forward through row 81's runner on a marked store: schema of 0009, revisions untouched, marks recomputed", async () => {
    const f = await fixture("round-trip")
    const mark1 = await f.store.markRevisionsForRetention()
    expect(mark1.marked).toBe(f.outside.length)
    const before = await qref(f.store, f.refs)
    await closeStore(f.store)
    const db = rawDb("round-trip")
    const fresh = openSqlite(":memory:")
    try {
      applyMigrations(fresh, { release: RELEASE, now: clock }, MIGRATIONS.filter((m) => m.seq <= 9))
      const revs = revCount(db)
      const out = revertMigrations(db, { release: RELEASE, now: clock }, MIGRATION_0009_ID)
      expect(out.map((o) => [o.id, o.schemaVersion, o.dataLossRows])).toEqual([["20261123000000_datum_mission_integrity", "20261117180000_datum_purge_fk_indexes", 0], ["20261117180000_datum_purge_fk_indexes", MIGRATION_0010_ID, 0], [MIGRATION_0010_ID, MIGRATION_0009_ID, 0]]) // 1.3.3 row 144: 0011 is reverted first; 1.3.7 row 33: 0012 before it (moved in row 116)
      expect(schemaDump(db)).toBe(schemaDump(fresh))
      expect(revCount(db)).toBe(revs)
      expect(db.all<{ id: string }>("SELECT id FROM migration").map((r) => r.id)).not.toContain(MIGRATION_0010_ID)
      expect(db.get<{ value: string }>("SELECT value FROM store_meta WHERE key = 'schema_version'")!.value).toBe(MIGRATION_0009_ID)
      // without 0010 nothing refuses a delete any more (the state before it); not exercised on data, only on schema
      expect(db.get("SELECT 1 FROM sqlite_master WHERE name = 'revision_delete_guard'")).toBe(undefined)
    } finally {
      fresh.close()
      db.close()
    }
    const again = await openStore("round-trip")
    expect(await qref(again, f.refs)).toEqual(before)
    const mark2 = await again.markRevisionsForRetention()
    expect([mark2.marked, mark2.newlyMarked, mark2.unmarked]).toEqual([f.outside.length, f.outside.length, 0])
    await closeStore(again)
  })

  test("a 1.3.2-shaped store (journal at 0008) migrates to 0010 and reads as before; nothing is marked by the migration", async () => {
    const f = await fixture("shape132", { deliverables: false })
    const all = [...f.refs, ...f.outside.map((o) => ({ ...o, kind: "recent" as const }))]
    const before = await qref(f.store, all)
    await closeStore(f.store)
    const db = rawDb("shape132")
    const fresh = openSqlite(":memory:")
    try {
      revertMigrations(db, { release: RELEASE, now: clock }, MIGRATION_0008_ID)
      applyMigrations(fresh, { release: "1.3.2", now: clock }, MIGRATIONS.filter((m) => m.seq <= 8))
      expect(schemaDump(db)).toBe(schemaDump(fresh))
      expect(db.get<{ value: string }>("SELECT value FROM store_meta WHERE key = 'schema_version'")!.value).toBe(MIGRATION_0008_ID)
    } finally {
      fresh.close()
      db.close()
    }
    const s = await openStore("shape132")
    expect(await qref(s, all)).toEqual(before)
    expect(await s.listMarkedRevisions()).toEqual([])
    await closeStore(s)
    const after = rawDb("shape132")
    try {
      expect(after.all<{ id: string }>("SELECT id FROM migration ORDER BY id").map((r) => r.id).slice(-4)).toEqual([MIGRATION_0009_ID, MIGRATION_0010_ID, "20261117180000_datum_purge_fk_indexes", "20261123000000_datum_mission_integrity"]) // 1.3.3 row 144: + 0011; 1.3.7 row 33: + 0012 (moved in row 116)
      expect(familyCounts(after).revision_prune).toBe(0)
    } finally {
      after.close()
    }
  })
})

describe("row 82: keep-set", () => {
  test("every referenced revision is in the keep-set with the clause of its reference; exactly the others are outside", async () => {
    const f = await fixture("keep")
    const keep = revisionKeepSet(reader(f.store))
    expect(missingFromKeep(keep, f.refs)).toEqual([])
    expect(new Set(f.refs.map((r) => r.kind))).toEqual(new Set(KEEP_CLAUSES))
    const all = (await f.store.transaction(async (tx) => tx.all<{ document_id: string; revision_no: number }>("SELECT document_id, revision_no FROM revision ORDER BY document_id, revision_no"))).map((r) => `${r.document_id}|${r.revision_no}`)
    const kept = new Set([...keep.values()].map((k) => `${k.documentId}|${k.revisionNo}`))
    expect(all.filter((x) => !kept.has(x)).sort()).toEqual(f.outside.map((o) => `${o.documentId}|${o.revisionNo}`).sort())
    await closeStore(f.store)
  })

  test("negative control: with one reference source removed the proof check names exactly that revision", async () => {
    const f = await fixture("negative")
    await f.store.transaction(async (tx) => tx.run("DELETE FROM mission_event WHERE mission_id = ?", [f.M]))
    const lost = missingFromKeep(revisionKeepSet(reader(f.store)), f.refs)
    expect(lost).toEqual([{ kind: "mission-event", documentId: f.A, revisionNo: 4 }])
    await closeStore(f.store)
  })

  test("mission prose: revision numbers after rev / revisi / revision / revisionNo, lists and ranges; a revision letter names none", () => {
    expect(revisionNumbersIn("lihat rev 12 dan revisi ke-3")).toEqual([3, 12])
    expect(revisionNumbersIn("Rev A dikirim; revisions 4, 6 dan 8")).toEqual([4, 6, 8])
    expect(revisionNumbersIn("revisi 3-5 serta rev 7 s.d. 9")).toEqual([3, 4, 5, 7, 8, 9])
    expect(revisionNumbersIn('{"revisionNo": 21} review 5 previous 6')).toEqual([21])
    expect(revisionNumbersIn("tanpa nomor")).toEqual([])
  })

  test("N and the window can only be made stricter than C6", async () => {
    const f = await fixture("floor")
    await refused(f.store.markRevisionsForRetention({ keepRecent: RETENTION_KEEP_RECENT - 1 }), "SCHEMA_INVALID")
    await refused(f.store.purgeMarkedRevisions({ backupFile: join(RUN, "floor.bak"), requestedBy: "owner", windowDays: RETENTION_SOFT_WINDOW_DAYS - 1 }), "SCHEMA_INVALID")
    await closeStore(f.store)
  })
})

describe("row 82: mark, purge, restore (the proof test)", () => {
  test("mark is idempotent, keeps marked revisions readable, and un-marks a revision that became referenced", async () => {
    const f = await fixture("mark")
    const before = await qref(f.store, f.refs)
    const oldReads = await qref(f.store, f.outside.map((o) => ({ ...o, kind: "recent" as const })))
    const m1 = await f.store.markRevisionsForRetention()
    expect([m1.revisions, m1.kept, m1.marked, m1.newlyMarked, m1.unmarked]).toEqual([36, 36 - f.outside.length, f.outside.length, f.outside.length, 0])
    const list1 = await f.store.listMarkedRevisions()
    expect(list1.every((m) => !m.purgeable && m.purgeableFrom === m.timeMarked + RETENTION_SOFT_WINDOW_DAYS * DAY)).toBe(true)
    now += DAY
    const m2 = await f.store.markRevisionsForRetention()
    expect([m2.marked, m2.newlyMarked, m2.unmarked]).toEqual([f.outside.length, 0, 0])
    expect(await f.store.listMarkedRevisions()).toEqual(list1) // a second run does not restart a window
    expect(await qref(f.store, f.refs)).toEqual(before)
    expect(await qref(f.store, f.outside.map((o) => ({ ...o, kind: "recent" as const })))).toEqual(oldReads) // marked = still readable
    // a mission link arriving later removes the mark at once (trigger); an event reference on the next mark run
    await f.store.transaction(async (tx) => tx.run("INSERT INTO mission_document (mission_id, document_id, revision_no, row_id, time_linked) VALUES (?, ?, 10, '1', 1)", [f.M, f.A]))
    expect((await f.store.listMarkedRevisions()).some((m) => m.documentId === f.A && m.revisionNo === 10)).toBe(false)
    await f.store.transaction(async (tx) => tx.run("INSERT INTO mission_event (mission_id, actor, verb, detail, time_created) VALUES (?, 'a', 'report', ?, 1)", [f.M, JSON.stringify({ documentId: f.C, revisionNo: 1 })]))
    const m3 = await f.store.markRevisionsForRetention()
    expect([m3.marked, m3.newlyMarked, m3.unmarked]).toEqual([f.outside.length - 2, 0, 1])
    await closeStore(f.store)
  })

  test("database guards: an unmarked or referenced revision cannot be deleted or marked; updates stay refused", async () => {
    const f = await fixture("guards")
    await f.store.markRevisionsForRetention()
    await refused(f.store.transaction(async (tx) => tx.run("DELETE FROM revision WHERE document_id = ? AND revision_no = 12", [f.A])), "REVISION_IMMUTABLE")
    await refused(f.store.transaction(async (tx) => tx.run("INSERT INTO revision_prune (revision_id, document_id, revision_no, rule_version, time_marked) SELECT id, document_id, revision_no, 1, 1 FROM revision WHERE document_id = ? AND revision_no = 2", [f.A])), "REVISION_IMMUTABLE")
    await refused(f.store.transaction(async (tx) => tx.run("INSERT INTO revision_prune (revision_id, document_id, revision_no, rule_version, time_marked) SELECT id, document_id, revision_no, 1, 1 FROM revision WHERE document_id = ? AND revision_no = 3", [f.A])), "REVISION_IMMUTABLE")
    await refused(f.store.transaction(async (tx) => tx.run("UPDATE revision SET snapshot = '{}' WHERE document_id = ? AND revision_no = 1", [f.A])), "REVISION_IMMUTABLE")
    // a marked revision whose reference arrives without the mark being removed (an event) is still refused by the purge
    await f.store.transaction(async (tx) => tx.run("INSERT INTO mission_event (mission_id, actor, verb, detail, time_created) VALUES (?, 'a', 'report', ?, 1)", [f.M, JSON.stringify({ documentId: f.A, revisionNo: 1 })]))
    now += (RETENTION_SOFT_WINDOW_DAYS + 1) * DAY
    const file = join(RUN, "guards-backup.sqlite")
    const d = await refused(f.store.purgeMarkedRevisions({ backupFile: file, requestedBy: "owner" }), "REVISION_IMMUTABLE")
    expect([d.reason, d.total]).toEqual(["marked-revision-referenced", 1])
    expect(existsSync(file)).toBe(false)
    await closeStore(f.store)
  })

  test("proof: after mark and purge every referenced revision is present and identical; the others leave only after the window, through purge, and the backup restores them", async () => {
    const f = await fixture("proof")
    const refsBefore = await qref(f.store, f.refs)
    const outsideRefs = f.outside.map((o) => ({ ...o, kind: "recent" as const }))
    const outsideBefore = await qref(f.store, outsideRefs)
    await f.store.markRevisionsForRetention()
    expect(await qref(f.store, f.refs)).toEqual(refsBefore)

    // inside the window: nothing is due, no file is written, nothing leaves
    const early = join(RUN, "proof-early.sqlite")
    const r0 = await f.store.purgeMarkedRevisions({ backupFile: early, requestedBy: "owner" })
    expect([r0.purged, r0.remainingMarked, existsSync(early)]).toEqual([0, f.outside.length, false])
    expect(await qref(f.store, outsideRefs)).toEqual(outsideBefore)

    // backup target guards
    await refused(f.store.purgeMarkedRevisions({ backupFile: join(f.store.rootDir, "in-store.sqlite"), requestedBy: "owner" }), "PATH_OUTSIDE_ROOT")
    await refused(f.store.purgeMarkedRevisions({ backupFile: "relative.sqlite", requestedBy: "owner" }), "PATH_OUTSIDE_ROOT")
    await refused(f.store.purgeMarkedRevisions({ backupFile: join(RUN, "proof-early.sqlite"), requestedBy: "" }), "SCHEMA_INVALID")

    now += (RETENTION_SOFT_WINDOW_DAYS + 1) * DAY
    const raw = () => rawDb("proof")
    const db0 = raw()
    const countsBefore = familyCounts(db0)
    const pagesBefore = { page_count: Number(db0.get<{ page_count: number }>("PRAGMA page_count")!.page_count), freelist_count: Number(db0.get<{ freelist_count: number }>("PRAGMA freelist_count")!.freelist_count) }
    db0.close()
    const file = join(RUN, "proof-backup.sqlite")
    const res = await f.store.purgeMarkedRevisions({ backupFile: file, requestedBy: "owner (row 82 test)" })
    expect(res.purged).toBe(f.outside.length)
    expect(res.revisions.map((r) => `${r.documentId}|${r.revisionNo}`).sort()).toEqual(f.outside.map((o) => `${o.documentId}|${o.revisionNo}`).sort())
    expect(res.remainingMarked).toBe(0)
    expect(statSync(file).size).toBe(res.backup!.bytes)
    expect(sha256Hex(readFileSync(file))).toBe(res.backup!.sha256)

    // (a) the referenced revisions are identical, (b) none is missing, (c) each still opens with its block counts
    const refsAfter = await qref(f.store, f.refs)
    expect(refsAfter).toEqual(refsBefore)
    expect(refsAfter.filter((x) => x.includes("MISSING"))).toEqual([])
    for (const o of f.outside) expect(await f.store.getRevision(o.documentId, o.revisionNo)).toBeNull()

    const db1 = raw()
    const countsAfter = familyCounts(db1)
    const pagesAfter = { page_count: Number(db1.get<{ page_count: number }>("PRAGMA page_count")!.page_count), freelist_count: Number(db1.get<{ freelist_count: number }>("PRAGMA freelist_count")!.freelist_count) }
    expect(db1.all("PRAGMA foreign_key_check")).toEqual([])
    expect(db1.get<{ integrity_check: string }>("PRAGMA integrity_check")!.integrity_check).toBe("ok")
    db1.close()
    expect(countsAfter.revision).toBe(countsBefore.revision! - f.outside.length)
    for (const t of ["doc_section", "doc_chapter", "doc_subsection", "doc_block", "block"] as const) expect(countsBefore[t]! - countsAfter[t]!).toBe(res.rows[t])
    expect([countsAfter.output_file, countsAfter.output_verification, countsAfter.doc_ref]).toEqual([countsBefore.output_file, countsBefore.output_verification, countsBefore.doc_ref])
    console.log(`[row82] purge rows ${JSON.stringify(res.rows)} snapshotBytes=${res.snapshotBytes} backupBytes=${res.backup!.bytes}`)
    console.log(`[row82] counts before ${JSON.stringify(countsBefore)} after ${JSON.stringify(countsAfter)}`)
    console.log(`[row82] pages before ${JSON.stringify(pagesBefore)} after ${JSON.stringify(pagesAfter)} (no VACUUM in row 82)`)
    expect((await f.store.revisionRetentionLog()).map((e) => [e.action, e.revisions, e.backupSha256])).toEqual([["purge", f.outside.length, res.backup!.sha256]])

    // the backup reads back on its own
    const back = readRevisionBackup(file)
    expect(back.revisions.length).toBe(f.outside.length)
    expect(back.rows).toEqual(res.rows)

    // a second purge has nothing left to do
    expect((await f.store.purgeMarkedRevisions({ backupFile: join(RUN, "proof-second.sqlite"), requestedBy: "owner" })).purged).toBe(0)

    // restore: the purged revisions come back identical, the referenced ones are unchanged, a repeat restores nothing
    const restored = await f.store.restorePurgedRevisions({ backupFile: file, requestedBy: "owner (row 82 test)" })
    expect([restored.restored, restored.alreadyPresent, restored.renumberedBlocks]).toEqual([f.outside.length, 0, 0])
    expect(await qref(f.store, outsideRefs)).toEqual(outsideBefore)
    expect(await qref(f.store, f.refs)).toEqual(refsBefore)
    // the search index follows the restore (doc_block_fts triggers): old text of a restored revision is found by revision
    expect((await f.store.searchParagraphs({ q: "paragraf", documentId: f.C, revisionNo: 1 })).hits.length).toBeGreaterThan(0)
    const again = await f.store.restorePurgedRevisions({ backupFile: file, requestedBy: "owner" })
    expect([again.restored, again.alreadyPresent]).toEqual([0, f.outside.length])
    const db2 = raw()
    expect(familyCounts(db2)).toEqual({ ...countsBefore, revision_prune: 0 })
    expect(db2.get<{ integrity_check: string }>("PRAGMA integrity_check")!.integrity_check).toBe("ok")
    db2.close()
    await closeStore(f.store)
  })

  test("a damaged backup is refused on read; a backup of another store is refused on restore", async () => {
    const f = await fixture("damaged")
    await f.store.markRevisionsForRetention()
    now += (RETENTION_SOFT_WINDOW_DAYS + 1) * DAY
    const file = join(RUN, "damaged-backup.sqlite")
    await f.store.purgeMarkedRevisions({ backupFile: file, requestedBy: "owner", limit: 2 })
    expect((await f.store.listMarkedRevisions()).length).toBe(f.outside.length - 2)
    const w = openSqlite(file)
    w.run("UPDATE doc_block SET text_plain = 'changed' WHERE rowid = (SELECT min(rowid) FROM doc_block)")
    w.close()
    await refused(() => readRevisionBackup(file), "INTEGRITY_MISMATCH")
    await refused(f.store.restorePurgedRevisions({ backupFile: file, requestedBy: "owner" }), "INTEGRITY_MISMATCH")
    const other = await fixture("other-store")
    await other.store.markRevisionsForRetention()
    now += (RETENTION_SOFT_WINDOW_DAYS + 1) * DAY
    const file2 = join(RUN, "other-backup.sqlite")
    await other.store.purgeMarkedRevisions({ backupFile: file2, requestedBy: "owner", limit: 1 })
    await refused(f.store.restorePurgedRevisions({ backupFile: file2, requestedBy: "owner" }), "INTEGRITY_MISMATCH")
    await closeStore(other.store)
    await closeStore(f.store)
  })
})

describe("row 82: operator-only (1.3.7 row 40: one mark caller, no purge caller)", () => {
  // 1.3.7 row 40 (C4 40a, spec C 5.3, SEC ruling d / R-15, owner consent OQ-3): the pin moved from "no caller outside
  // src/store/" to exactly ONE call outside it: render-wrapper.ts calls markRevisionsForRetention once. purge,
  // restore and markRevisions still have no caller outside src/store/ (40b, the automatic purge, is not built).
  test("rel137_retention_no_purge_caller: the only call outside src/store/ is render-wrapper.ts -> markRevisionsForRetention, once; no VACUUM, no timer in the retention module", () => {
    const names = /\b(markRevisionsForRetention|purgeMarkedRevisions|restorePurgedRevisions|restoreRevisionBackup|markRevisions)\s*\(/g
    const hits: string[] = []
    const walk = (dir: string) => {
      for (const e of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, e.name)
        if (e.isDirectory()) {
          if (e.name !== "node_modules") walk(p)
          continue
        }
        if (!/\.(ts|tsx|js|mjs)$/.test(e.name) || /\.test\.ts$/.test(e.name)) continue
        const rel = relative(PKG, p)
        if (rel.startsWith(join("src", "store") + "/")) continue
        for (const m of readFileSync(p, "utf8").matchAll(names)) hits.push(`${rel}|${m[1]}`)
      }
    }
    walk(join(PKG, "src"))
    walk(join(PKG, "vendor", "scripts"))
    expect(hits).toEqual([`${join("src", "mcp-host", "verify", "render-wrapper.ts")}|markRevisionsForRetention`])
    const code = readFileSync(join(HERE, "revision-retention.ts"), "utf8")
      .split("\n")
      .filter((l) => !/^\s*(\*|\/\/|\/\*)/.test(l))
      .join("\n")
    expect(/VACUUM|setInterval|setTimeout/.test(code)).toBe(false)
  })
})

// ── 1.3.7 row 40 (C4 40a, spec C 5.3; SEC 3.14 / ruling d; OQ-3 consent: soft marking only) ───────────────────────
// The render wrapper marks after a verified whole-document render; rule version 2 also reads three 0012 prose
// columns. The wrapper imports vendored code with extensionless paths, so these tests run under bun only.
const W = isBun ? await import("../mcp-host/verify/render-wrapper.ts") : null
const bunOnly = isBun ? describe : (describe as unknown as { skip: typeof describe }).skip ?? (() => undefined)

/** A store of one document with 25 revisions: renders (output rows) at 5 and 25, a row deliverable at 12, an event naming 8. */
async function store25(name: string) {
  const store = await openStore(name)
  const tv = (await store.transaction((tx) => store.pinBuiltinVersion(tx, BUILTIN))).id as string
  const M = `2026-11-23_${name}`
  const D = await makeDoc(store, tv, 25)
  await store.transaction(async (tx) => {
    tx.run("INSERT INTO mission (id, title, type_id, type_version, owner, project_dir, time_created, time_updated) VALUES (?, 't', 'feature-release', 1, 'master-controller', '/p', 1, 1)", [M])
    tx.run("INSERT INTO mission_row (mission_id, row_id, phase_id, kind, title, agent, model_tier, size, output, verification, ord, time_created, time_updated) VALUES (?, '1', 'implementation', 'implementation', 'Row', 'coder-execution', 'thinker', 'S', 'o', 'v', 1, 1, 1)", [M])
    tx.run("UPDATE mission_row SET deliverables = ? WHERE mission_id = ? AND row_id = '1'", [JSON.stringify([{ path: `docs/${M}/11_deliverables/d.pdf`, format: "PDF", docRev: "A", revisionNo: 12, sha256: "d".repeat(64), latest: true, documentId: D }]), M])
    tx.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, detail, time_created) VALUES (?, '1', 'a', 'report', ?, 1)", [M, JSON.stringify({ documentId: D, revisionNo: 8 })])
    for (const n of [5, 25]) {
      const rid = tx.get<{ id: string }>("SELECT id FROM revision WHERE document_id = ? AND revision_no = ?", [D, n])!.id
      const out = newId()
      tx.run("INSERT INTO output_file (id, kind, document_id, revision_id, format, role, rel_path, file_name, bytes, sha256, mime, time_created) VALUES (?, 'document', ?, ?, 'PDF', 'PRIMARY', ?, 'd.pdf', 1, ?, 'application/pdf', 1)", [out, D, rid, `outputs/${out}/d.pdf`, "e".repeat(64)])
      tx.run("INSERT INTO output_verification (output_file_id, output_sha256, revision_id, state, checks_version, fail_count, unknown_count, report, report_sha256, verified_by, time_verified) VALUES (?, ?, ?, 'verified', 1, 0, 0, '{}', ?, 'host', 1)", [out, "e".repeat(64), rid, "f".repeat(64)])
    }
  })
  return { store, M, D }
}
const markedNos = async (s: SqliteStudioStore, doc: string) => (await s.listMarkedRevisions()).filter((m) => m.documentId === doc).map((m) => m.revisionNo).sort((a, b) => a - b)
const retentionLogs: Array<{ level: string; source: string; message: string; context?: Record<string, unknown> }> = []
const rlog = (level: "info" | "warn" | "error", source: string, message: string, context?: Record<string, unknown>) => void retentionLogs.push({ level, source, message, context })

bunOnly("1.3.7 row 40: mark after a verified render (C4 40a), rule version 2", () => {
  test("1. after a verified render the unrendered, unreferenced revisions are marked; rendered (5, 25), deliverable (12), event (8) and the newest 10 are not", async () => {
    const f = await store25("r40-one")
    const mark = W!.retentionMarker(f.store, rlog, () => 1_000)
    const line = await mark()
    expect(await markedNos(f.store, f.D)).toEqual([1, 2, 3, 4, 6, 7, 9, 10, 11, 13, 14, 15])
    expect(line).toBe("retention: 12 revision(s) marked, 0 unmarked; nothing deleted (purge only by an operator, after 14 days)")
    // soft only: every revision is still in the store and readable
    for (let n = 1; n <= 25; n++) expect(await f.store.getRevision(f.D, n)).not.toBeNull()
    expect((await f.store.listMarkedRevisions()).every((m) => m.ruleVersion === 2)).toBe(true)
    await closeStore(f.store)
  })

  test("2/3. a chapter render and an unverified whole-document render mark nothing (the store is never asked)", async () => {
    let calls = 0
    const narrow = {
      rootDir: "/rel137-r40-store",
      transaction: async <R,>(fn: (tx: never) => Promise<R>) => fn({ get: () => undefined, run: () => undefined, all: () => [] } as never),
      getOutput: async () => null,
      readOutputVerified: async () => new Uint8Array(),
      getDocument: async () => null,
      getRevision: async () => null,
      getTemplateVersion: async () => null,
      putOutputVerification: async () => undefined,
      revisionVerification: async () => ({ outputs: [] }),
      markRevisionsForRetention: async () => {
        calls++
        throw new Error("must not be called")
      },
    }
    const w = W!.renderVerifyWrapper(narrow as never, { log: rlog, retentionClock: () => 1_000 })
    const reply = () => ({ content: [{ type: "text" as const, text: "ok" }], structuredContent: { outputs: [{ id: "out-1", format: "PDF", role: "PRIMARY", sha256: "a".repeat(64) }] } })
    const next = Object.assign(async () => reply(), { basis: { get: () => null, restore: () => undefined } })
    const session = { sessionId: "s", agentId: "swarm", fileRoot: "/rel137-r40" }
    for (const args of [{ documentId: "d1" }, { documentId: "d1", scope: "chapter", chapterKey: "bab-1" }]) {
      const r = await w.call(args, session as never, next as never)
      expect(((r.structuredContent as Record<string, unknown>).verification as { overall: string }).overall).toBe("unverified")
      expect((r.content ?? []).some((c) => c.type === "text" && c.text.startsWith("retention:"))).toBe(false)
    }
    expect(calls).toBe(0)
  })

  test("4. a second verified render within RETENTION_MARK_MIN_INTERVAL_MS does not run the mark; after it, it does", async () => {
    expect(W!.RETENTION_MARK_MIN_INTERVAL_MS).toBe(600_000)
    const f = await store25("r40-throttle")
    let t = 5_000
    let runs = 0
    const counted = new Proxy(f.store, {
      get(target, key, recv) {
        if (key === "markRevisionsForRetention") return (...a: []) => (runs++, target.markRevisionsForRetention(...a))
        const v = Reflect.get(target, key, recv)
        return typeof v === "function" ? v.bind(target) : v
      },
    })
    const mark = W!.retentionMarker(counted, rlog, () => t)
    expect(await mark()).not.toBeNull()
    t += W!.RETENTION_MARK_MIN_INTERVAL_MS - 1
    expect(await mark()).toBeNull()
    expect(runs).toBe(1)
    t += 1
    expect(await mark()).toBe("retention: 0 revision(s) marked, 0 unmarked; nothing deleted (purge only by an operator, after 14 days)")
    expect(runs).toBe(2)
    await closeStore(f.store)
  })

  test("5. c4_mark_failure_does_not_roll_back_render_records: a mark that throws leaves the render records, writes no mark, adds no reply line, is logged", async () => {
    const f = await store25("r40-fail")
    const db0 = rawDb("r40-fail")
    const before = familyCounts(db0)
    db0.close()
    // the store's mark transaction runs the real mark and then fails: the transaction rolls back the marks only
    const failing = Object.assign(Object.create(f.store) as SqliteStudioStore, {
      markRevisionsForRetention: () =>
        f.store.transaction(async (tx) => {
          tx.run("INSERT INTO revision_prune (revision_id, document_id, revision_no, rule_version, time_marked) SELECT id, document_id, revision_no, 2, 1 FROM revision WHERE document_id = ? AND revision_no = 1", [f.D])
          throw new Error("disk full (row 40 test)")
        }),
    })
    const n0 = retentionLogs.length
    const line = await W!.retentionMarker(failing, rlog, () => 1_000)()
    expect(line).toBeNull()
    const db1 = rawDb("r40-fail")
    const after = familyCounts(db1)
    db1.close()
    expect(after).toEqual(before)
    expect([after.output_file, after.output_verification, after.revision_prune]).toEqual([2, 2, 0])
    expect(retentionLogs.slice(n0).map((l) => [l.level, l.source, l.context?.message])).toEqual([["error", "studio_render.retention", "disk full (row 40 test)"]])
    expect(typeof retentionLogs.at(-1)!.context?.stack_trace).toBe("string")
    await closeStore(f.store)
  })

  test("6. rule version 2: a revision named only in mission_row_child.output, mission_open_item.text or mission_extension.reason is kept", async () => {
    const f = await store25("r40-rule2")
    await f.store.transaction(async (tx) => {
      tx.run("UPDATE document SET mission_folder = ? WHERE id = ?", [f.M, f.D])
      tx.run("INSERT INTO mission_row_child (mission_id, row_id, child_id, output, time_created, time_updated) VALUES (?, '1', 'c1', 'hasil di rev 9', 1, 1)", [f.M])
      tx.run("INSERT INTO mission_open_item (mission_id, item_id, text, owner_party, source_row, time_created) VALUES (?, 'I-1', 'cek revisi 3 lagi', 'row', '1', 1)", [f.M])
      tx.run("INSERT INTO mission_decision (mission_id, decision_id, by, date, text, time_created) VALUES (?, 'C1', 'controller', '2026-11-23', 'extend', 1)", [f.M])
      tx.run("INSERT INTO mission_extension (mission_id, seq, kind, decision_id, reason, prev_approval_decision_id, prev_time_approved, prev_time_closed, time_opened) VALUES (?, 1, 'revise', 'C1', 'perbaiki rev 14', 'C0', 1, 1, 1)", [f.M])
    })
    const r = await f.store.markRevisionsForRetention()
    expect(r.ruleVersion).toBe(2)
    expect(await markedNos(f.store, f.D)).toEqual([1, 2, 4, 6, 7, 10, 11, 13, 15])
    const keep = revisionKeepSet(reader(f.store))
    const clausesOf = (n: number) => [...keep.values()].find((k) => k.documentId === f.D && k.revisionNo === n)?.clauses
    for (const n of [3, 9, 14]) expect(clausesOf(n)).toEqual(["mission-text"])
    await closeStore(f.store)
  })

  test("7. the 0010 guard still refuses a direct delete of a kept revision after the mark (rendered, deliverable, newest)", async () => {
    const f = await store25("r40-guard")
    await W!.retentionMarker(f.store, rlog, () => 1_000)()
    for (const n of [5, 12, 25]) await refused(f.store.transaction(async (tx) => tx.run("DELETE FROM revision WHERE document_id = ? AND revision_no = ?", [f.D, n])), "REVISION_IMMUTABLE")
    expect(await markedNos(f.store, f.D)).not.toContain(5)
    expect(await markedNos(f.store, f.D)).not.toContain(12)
    await closeStore(f.store)
  })

  test("marking deletes nothing: revision count and family rows are unchanged; a store without the method is skipped silently", async () => {
    const f = await store25("r40-soft")
    const db0 = rawDb("r40-soft")
    const before = familyCounts(db0)
    db0.close()
    await W!.retentionMarker(f.store, rlog, () => 1_000)()
    const db1 = rawDb("r40-soft")
    const after = familyCounts(db1)
    db1.close()
    expect({ ...after, revision_prune: 0 }).toEqual({ ...before, revision_prune: 0 })
    expect(after.revision_prune).toBe(12)
    expect(await W!.retentionMarker({ rootDir: "/narrow" } as never, rlog, () => 1_000)()).toBeNull()
    await closeStore(f.store)
  })
})
