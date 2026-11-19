// Swarm 1.3.5 row RV-4 (spec 04 §1.6.1, AC-REV-7 store part; U17): the issue letter guard at the one revision insert.
// Real SqliteStudioStore over a temp folder; documents and revisions seeded with plain SQL; `insertRevision` is the
// function every writer calls. Inside an agent write scope (`runAsAgentWrite`, as the LocalStudioApi router opens it)
// a changed letter is refused DOC_REV_PERSON_ONLY and nothing is stored; outside the scope the same insert passes.
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { newId, sha256Hex, SqliteStudioStore } from "../store/index.ts"
import { insertRevision, type RevisionCreate } from "./documents.ts"
import { DOC_REV_PERSON_ONLY, docRevChange, type DocRevRefusal } from "./doc-rev.ts"
import { runAsAgentWrite } from "./labels-verified.ts"

const RUN = mkdtempSync(path.join(process.env.TMPDIR ?? tmpdir(), "rv4-doc-rev-"))
const store = new SqliteStudioStore()
let tick = 1_800_000_000_000

beforeAll(async () => {
  await store.open(path.join(RUN, "store"), { release: "1.3.5", log: () => {}, agentClock: () => ++tick })
})
afterAll(async () => {
  await store.close()
  rmSync(RUN, { recursive: true, force: true })
})

type Tx = Parameters<Parameters<SqliteStudioStore["transaction"]>[0]>[0]

/** One template version (resolved params as given) and a document whose revisions carry `letters` (1..n). */
function seed(t: Tx, letters: string[], params: Record<string, unknown> = {}): { documentId: string; versionId: string } {
  const t0 = ++tick
  const tId = newId()
  const vId = newId()
  const p = JSON.stringify(params)
  t.run("INSERT INTO template (id, slug, origin, name, kind, latest_version_no, created_by, time_created, time_updated) VALUES (?, ?, 'user', ?, 'DOCUMENT', 1, 'swarm', ?, ?)", [tId, `user-rv4-${tId}`, `Tpl ${tId}`, t0, t0])
  t.run(
    `INSERT INTO template_version (id, template_id, version_no, definition, definition_sha256, overrides, resolved_params, params_sha256, role_formats, section_plan, assets, provenance, change_note, created_by, time_created)
     VALUES (?, ?, 1, '{}', ?, '{}', ?, ?, '{}', '[]', '[]', '{"origin":"test"}', 'v1', 'swarm', ?)`,
    [vId, tId, sha256Hex("{}"), p, sha256Hex(p), t0],
  )
  const documentId = newId()
  t.run(
    "INSERT INTO document (id, doc_number, doc_number_safe, number_source, title, type_code, classification, tier, template_id, current_revision_no, created_by, time_created, time_updated) VALUES (?, ?, ?, 'AGENT', 'Dokumen RV-4', 'KT', 'TERBATAS', 'TERBIT', ?, ?, 'swarm', ?, ?)",
    [documentId, `1/GSP/KT/XI/2026-${documentId}`, `1-GSP-KT-XI-2026-${documentId}`, tId, Math.max(letters.length, 1), t0, t0],
  )
  letters.forEach((l, i) =>
    t.run(
      `INSERT INTO revision (id, document_id, revision_no, parent_revision_no, template_version_id, snapshot, snapshot_sha256, input_sha256, doc_rev, change_what, change_why, change_impact, created_by, time_created)
       VALUES (?, ?, ?, ?, ?, '{}', ?, ?, ?, 'w', 'y', 'i', 'swarm', ?)`,
      [newId(), documentId, i + 1, i === 0 ? null : i, vId, "d".repeat(64), "e".repeat(64), l, t0 + i],
    ),
  )
  return { documentId, versionId: vId }
}

const rev = (documentId: string, versionId: string, revisionNo: number, parent: number | null, docRev: string): RevisionCreate => ({
  documentId,
  revisionNo,
  parentRevisionNo: parent,
  templateVersionId: versionId,
  snapshot: { doc: { meta: { rev: docRev } } },
  snapshotSha256: "a".repeat(64),
  inputSha256: "b".repeat(64),
  docRev,
  changeWhat: "uji",
  changeWhy: "uji huruf terbit",
  changeImpact: "tidak ada",
  createdBy: "agent:swarm",
})

const count = (documentId: string) => store.transaction(async (t) => Number(t.get<{ n: number }>("SELECT count(*) AS n FROM revision WHERE document_id = ?", [documentId])!.n))

/** Inserts inside an agent write scope; returns the error (if any) and the scope's refusal record. */
async function asAgent(r: RevisionCreate): Promise<{ error?: { code?: string; details?: unknown }; refusal?: unknown }> {
  let refusal: unknown
  try {
    await runAsAgentWrite("swarm", async (scope) => {
      try {
        await store.transaction(async (t) => void insertRevision(t, r))
      } finally {
        refusal = scope.refusal
      }
    })
    return { refusal }
  } catch (e) {
    return { error: e as { code?: string; details?: unknown }, refusal }
  }
}

describe("RV-4 doc-rev: pure rule", () => {
  test("docRevChange: parent letter kept, first revision from the allowed set, unreadable parent fails closed", () => {
    expect(docRevChange("A", { known: true, letter: "A" }, ["A"])).toBeNull()
    expect(docRevChange("B", { known: true, letter: "A" }, ["A"])).toEqual({ from: "A" })
    expect(docRevChange("A", { known: false, letter: null }, ["A"])).toEqual({ from: null })
    expect(docRevChange("A", null, ["A"])).toBeNull()
    expect(docRevChange("C", null, ["A"])).toEqual({ from: null })
    expect(docRevChange("C", null, ["A", "C"])).toBeNull()
  })
})

describe("RV-4 doc-rev: insertRevision inside and outside the agent write scope (AC-REV-7 store part)", () => {
  test("a revision that changes the letter is refused DOC_REV_PERSON_ONLY, recorded on the scope, nothing stored", async () => {
    const d = await store.transaction(async (t) => seed(t, ["A"]))
    const r = await asAgent(rev(d.documentId, d.versionId, 2, 1, "B"))
    expect(r.error?.code).toBe(DOC_REV_PERSON_ONLY)
    expect(r.refusal as DocRevRefusal).toEqual({ field: "meta.rev", from: "A", to: "B", documentId: d.documentId })
    expect(await count(d.documentId)).toBe(1)
  })

  test("a revision that keeps the letter passes inside the scope", async () => {
    const d = await store.transaction(async (t) => seed(t, ["A", "A"]))
    const r = await asAgent(rev(d.documentId, d.versionId, 3, 2, "A"))
    expect(r.error).toBeUndefined()
    expect(r.refusal).toBeUndefined()
    expect(await count(d.documentId)).toBe(3)
  })

  test("the parent is the stored letter, not A: a document the person moved to B keeps B; going back to A is refused", async () => {
    const d = await store.transaction(async (t) => seed(t, ["A", "B"]))
    expect((await asAgent(rev(d.documentId, d.versionId, 3, 2, "B"))).error).toBeUndefined()
    const back = await asAgent(rev(d.documentId, d.versionId, 4, 3, "A"))
    expect(back.error?.code).toBe(DOC_REV_PERSON_ONLY)
    expect((back.refusal as DocRevRefusal).from).toBe("B")
    expect(await count(d.documentId)).toBe(3)
  })

  test("a parent that cannot be read counts as a change (fail closed)", async () => {
    const d = await store.transaction(async (t) => seed(t, ["A"]))
    const r = await asAgent(rev(d.documentId, d.versionId, 2, 7, "A"))
    expect(r.error?.code).toBe(DOC_REV_PERSON_ONLY)
    expect((r.refusal as DocRevRefusal).from).toBeNull()
    expect(await count(d.documentId)).toBe(1)
  })

  test("a first revision starts at A; C is refused; the template's doc.revision C is accepted for that template", async () => {
    const plain = await store.transaction(async (t) => seed(t, []))
    const c = await asAgent(rev(plain.documentId, plain.versionId, 1, null, "C"))
    expect(c.error?.code).toBe(DOC_REV_PERSON_ONLY)
    expect(c.refusal as DocRevRefusal).toEqual({ field: "meta.rev", from: null, to: "C", documentId: plain.documentId })
    expect(await count(plain.documentId)).toBe(0)
    expect((await asAgent(rev(plain.documentId, plain.versionId, 1, null, "A"))).error).toBeUndefined()

    const tpl = await store.transaction(async (t) => seed(t, [], { "doc.revision": "C" }))
    expect((await asAgent(rev(tpl.documentId, tpl.versionId, 1, null, "C"))).error).toBeUndefined()
    const tplB = await store.transaction(async (t) => seed(t, [], { "doc.revision": "C" }))
    expect((await asAgent(rev(tplB.documentId, tplB.versionId, 1, null, "B"))).error?.code).toBe(DOC_REV_PERSON_ONLY)
  })

  test("outside the scope (the person path, store tooling) the same inserts pass", async () => {
    const d = await store.transaction(async (t) => seed(t, ["A"]))
    await store.transaction(async (t) => void insertRevision(t, rev(d.documentId, d.versionId, 2, 1, "B")))
    const first = await store.transaction(async (t) => seed(t, []))
    await store.transaction(async (t) => void insertRevision(t, rev(first.documentId, first.versionId, 1, null, "C")))
    expect(await count(d.documentId)).toBe(2)
    expect(await count(first.documentId)).toBe(1)
  })
})
