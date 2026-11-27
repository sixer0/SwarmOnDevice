// Swarm 1.3.7 row 63 (B9, spec D 3.6, G-01..G-04): the DELIVERABLE_NOT_IN_PROJECT gate on the new folder.
//
// - New path: a copy at <project>/docs/<mission>/11_deliverables/<name>, listed on the row, passes (G-02).
// - Legacy: a mission stored by 1.3.6 with items under deliverables/<mission>/ passes by its stored path (G-02).
// - Mixed: legacy older revision + new current revision: only the current one counts, and it passes.
// - A missing copy is named in docs/<mission>/11_deliverables/ (G-01).
// - Stray: a file at docs/<mission>/<name> (no 11_deliverables) or under another mission's legacy folder is `missing`.
// - G-03: PROJECT_UNWRITABLE probes project, docs, docs/<m>, docs/<m>/11_deliverables (a link below the project refuses).
// Real SqliteStudioStore with missionGuard: true (mc5 seeding helper); no port, no render engine.
//
// Seam: until row 92 (S-04) widens `setRowDeliverables` to accept docs/<m>/11_deliverables/ paths, new-path items are
// written to mission_row.deliverables directly (the shape row 62's copier records). Legacy items go through the store.
import { afterAll, describe, expect, test } from "bun:test"
import { chmodSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { isStoreError, sha256Hex, type StoreErrorCode } from "../../src/store/index.ts"
import type { NewMission, RowDeliverable } from "../../src/store/mission/index.ts"
import { projectFileName } from "../../src/mcp-host/verify/project-copy.ts"
import { closeStores, openStore, PASS, RUN, row, seedDocument, seedOutput, seedRecord, U1, type Rec, type Tx } from "../mc5-row-close-gate/_seed.ts"

const store = await openStore("rel137-b9-gate")
const ROOT = store.rootDir
const chmodded: string[] = []
afterAll(async () => {
  for (const d of chmodded) chmodSync(d, 0o755)
  await closeStores()
})

const tx = <R>(fn: (t: Tx) => R) => store.transaction(async (t) => fn(t))
let n = 0
async function mission(k = 2): Promise<{ id: string; dir: string }> {
  const id = `2026-11-23_b9-gate-m${++n}`
  const dir = join(RUN, `project-b9-gate-${n}`)
  mkdirSync(dir, { recursive: true })
  const ids = Array.from({ length: k }, (_, i) => String(i + 1))
  const doc: NewMission = { id, title: `Mission ${id}`, type: "document", owner: "master-controller", project: { dir }, rows: ids.map((r) => row(r)), decisions: [U1] }
  await store.transaction(async (t) => store.missions.create(t, doc, { attested: true }))
  await store.transaction(async (t) => store.missions.approve(t, id, "U1"))
  await store.transaction(async (t) => store.missions.updateRows(t, id, ids.map((r) => ({ id: r, status: "running" as const }))))
  return { id, dir }
}

async function deliverable(m: string, r: string, o: { revs?: number; formats?: string[] } = {}) {
  return tx((t) => {
    const d = seedDocument(t, { mission: m, docKey: `row-${r}-laporan`, revs: o.revs })
    const outs = (o.formats ?? ["PDF"]).map((format) => seedOutput(t, ROOT, d, { format }))
    for (const out of outs) seedRecord(t, out, d, PASS)
    const doc = t.get<{ doc_number: string }>("SELECT doc_number FROM document WHERE id = ?", [d.documentId])!
    return { ...d, outs, docNumber: doc.doc_number }
  })
}

type Shape = "new" | "legacy" | "stray" | "other-mission"
/** A copy on disk at the folder of `shape` and its row item. new/stray items are written straight to the row (seam). */
async function copy(m: { id: string; dir: string }, r: string, d: { documentId: string; docNumber: string }, revisionNo: number, shape: Shape, o: { file?: boolean } = {}): Promise<RowDeliverable & { abs: string }> {
  const name = projectFileName({ docNumber: d.docNumber, docRev: "A", revisionNo }, "PDF")
  const rel = { new: ["docs", m.id, "11_deliverables"], legacy: ["deliverables", m.id], stray: ["docs", m.id], "other-mission": ["deliverables", `${m.id}-other`] }[shape]
  const folder = join(m.dir, ...rel)
  mkdirSync(folder, { recursive: true })
  const abs = join(folder, name)
  const bytes = `${d.documentId}-${revisionNo}-PDF-${shape}`
  if (o.file !== false) writeFileSync(abs, bytes)
  const item: RowDeliverable = { path: [...rel, name].join("/"), format: "PDF", docRev: "A", revisionNo, sha256: sha256Hex(bytes), latest: true, documentId: d.documentId }
  const cur = store.missions.rowContract(m.id, r).deliverables.map((x) => ({ ...x, latest: false }))
  if (shape === "legacy") await tx((t) => store.missions.setRowDeliverables(t, m.id, r, [...cur, item]))
  else await tx((t) => t.run("UPDATE mission_row SET deliverables = ? WHERE mission_id = ? AND row_id = ?", [JSON.stringify([...cur, item]), m.id, r]))
  return { ...item, abs }
}

const done = (m: string, id: string) => tx((t) => store.missions.updateRows(t, m, [{ id, status: "done", note: "checked: outputs rendered and verified" }]))
const statusOf = (m: string, id: string) => store.missions.get(m)!.mission.rows.find((r) => r.id === id)!.status
async function refused(label: string, p: Promise<unknown>, code: StoreErrorCode = "DELIVERABLE_NOT_IN_PROJECT"): Promise<Rec> {
  try {
    await p
  } catch (e) {
    if (!isStoreError(e, code)) throw new Error(`${label}: expected ${code}, got ${e instanceof Error ? `${(e as { code?: string }).code} ${e.message}` : String(e)}`)
    return { ...(((e as { details?: Rec }).details ?? {}) as Rec), message: (e as Error).message }
  }
  throw new Error(`${label}: expected ${code}, nothing thrown`)
}
const expectedOf = (d: Rec) => d.expected as Rec[]

describe("G-02: stored paths of both shapes", () => {
  test("new path docs/<m>/11_deliverables/<name>, present and equal: closes", async () => {
    const m = await mission()
    const d = await deliverable(m.id, "1")
    const c = await copy(m, "1", d, d.revisionNo, "new")
    expect(c.path.startsWith(`docs/${m.id}/11_deliverables/`)).toBe(true)
    await done(m.id, "1")
    expect(statusOf(m.id, "1")).toBe("done")
  })

  test("legacy mission stored by 1.3.6 (deliverables/<m>/<name>): passes by its stored path", async () => {
    const m = await mission()
    const d = await deliverable(m.id, "1")
    const c = await copy(m, "1", d, d.revisionNo, "legacy")
    expect(c.path).toBe(`deliverables/${m.id}/${projectFileName({ docNumber: d.docNumber, docRev: "A", revisionNo: d.revisionNo }, "PDF")}`)
    await done(m.id, "1")
    expect(statusOf(m.id, "1")).toBe("done")
  })

  test("mixed row: legacy copy of an older revision + new copy of the current one: closes on the new one", async () => {
    const m = await mission()
    const d = await deliverable(m.id, "1", { revs: 2 })
    await copy(m, "1", d, d.revisionNo - 1, "legacy")
    await copy(m, "1", d, d.revisionNo, "new")
    await done(m.id, "1")
    expect(statusOf(m.id, "1")).toBe("done")
  })

  test("legacy copy of an older revision only: refused missing, named in the new folder with olderRevisionNo", async () => {
    const m = await mission()
    const d = await deliverable(m.id, "1", { revs: 2 })
    await copy(m, "1", d, d.revisionNo - 1, "legacy")
    const det = await refused("legacy older", done(m.id, "1"))
    expect(det.cause).toBe("missing")
    const e = expectedOf(det)[0]!
    expect(e.olderRevisionNo).toBe(d.revisionNo - 1)
    expect(String(e.path).startsWith(`docs/${m.id}/11_deliverables/`)).toBe(true)
  })

  test("new path: file deleted -> missing; bytes changed -> sha-mismatch", async () => {
    const m = await mission()
    const d1 = await deliverable(m.id, "1")
    const c1 = await copy(m, "1", d1, d1.revisionNo, "new")
    rmSync(c1.abs)
    expect((await refused("deleted", done(m.id, "1"))).cause).toBe("missing")
    const d2 = await deliverable(m.id, "2")
    const c2 = await copy(m, "2", d2, d2.revisionNo, "new")
    writeFileSync(c2.abs, "edited by hand")
    expect((await refused("edited", done(m.id, "2"))).cause).toBe("sha-mismatch")
    expect(statusOf(m.id, "1")).toBe("running")
    expect(statusOf(m.id, "2")).toBe("running")
  })
})

describe("G-01: a missing copy names the new folder", () => {
  test("nothing copied: expected paths are docs/<m>/11_deliverables/<row 68 name> per format", async () => {
    const m = await mission()
    const d = await deliverable(m.id, "1", { formats: ["DOCX", "HTML", "PDF"] })
    const det = await refused("none", done(m.id, "1"))
    expect(expectedOf(det).map((e) => e.path)).toEqual(
      (["PDF", "DOCX", "HTML"] as const).map((f) => `docs/${m.id}/11_deliverables/${projectFileName({ docNumber: d.docNumber, docRev: "A", revisionNo: d.revisionNo }, f)}`),
    )
    expect(String(det.message)).toContain(`docs/${m.id}/11_deliverables/`)
    expect(String(det.message)).not.toContain(` deliverables/${m.id}/`)
  })
})

describe("stray copies are refused missing", () => {
  test("docs/<m>/<name> without 11_deliverables: missing", async () => {
    const m = await mission()
    const d = await deliverable(m.id, "1")
    const c = await copy(m, "1", d, d.revisionNo, "stray")
    expect(c.path).toBe(`docs/${m.id}/${c.path.split("/").at(-1)}`)
    const det = await refused("stray", done(m.id, "1"))
    expect(det.cause).toBe("missing")
    expect(expectedOf(det)[0]!.path).toBe(c.path)
  })

  test("a legacy path under another mission's folder: missing", async () => {
    const m = await mission()
    const d = await deliverable(m.id, "1")
    await copy(m, "1", d, d.revisionNo, "other-mission")
    expect((await refused("other mission", done(m.id, "1"))).cause).toBe("missing")
  })

  test("a symbolic link at docs/<m>/11_deliverables is not a copy", async () => {
    const m = await mission()
    const d = await deliverable(m.id, "1")
    const c = await copy(m, "1", d, d.revisionNo, "legacy")
    // Point docs/<m>/11_deliverables at the legacy folder that holds a real file, and list the new path.
    mkdirSync(join(m.dir, "docs", m.id), { recursive: true })
    symlinkSync(join(m.dir, "deliverables", m.id), join(m.dir, "docs", m.id, "11_deliverables"))
    const item: RowDeliverable = { ...c, path: `docs/${m.id}/11_deliverables/${c.path.split("/").at(-1)}` }
    delete (item as { abs?: string }).abs
    await tx((t) => t.run("UPDATE mission_row SET deliverables = ? WHERE mission_id = ? AND row_id = ?", [JSON.stringify([item]), m.id, "1"]))
    const det = await refused("link", done(m.id, "1"))
    expect(det.cause).toBe("PROJECT_UNWRITABLE")
    expect(String(det.unwritable)).toContain("11_deliverables is not a folder")
  })
})

describe("G-03: PROJECT_UNWRITABLE probes the docs chain", () => {
  test("read-only docs/<m>/11_deliverables with a copy missing: PROJECT_UNWRITABLE naming it", async () => {
    const m = await mission()
    await deliverable(m.id, "1")
    const folder = join(m.dir, "docs", m.id, "11_deliverables")
    mkdirSync(folder, { recursive: true })
    chmodSync(folder, 0o555)
    chmodded.push(folder)
    const det = await refused("ro 11", done(m.id, "1"))
    expect(det.cause).toBe("PROJECT_UNWRITABLE")
    expect(String(det.unwritable)).toContain(`${folder} cannot be written`)
  })

  test("read-only docs with a copy missing: PROJECT_UNWRITABLE", async () => {
    const m = await mission()
    await deliverable(m.id, "1")
    const docs = join(m.dir, "docs")
    mkdirSync(docs, { recursive: true })
    chmodSync(docs, 0o555)
    chmodded.push(docs)
    const det = await refused("ro docs", done(m.id, "1"))
    expect(det.cause).toBe("PROJECT_UNWRITABLE")
    expect(String(det.unwritable)).toContain(`${docs} cannot be written`)
  })

  test("a file at docs: PROJECT_UNWRITABLE (not a folder)", async () => {
    const m = await mission()
    await deliverable(m.id, "1")
    writeFileSync(join(m.dir, "docs"), "not a folder")
    const det = await refused("docs file", done(m.id, "1"))
    expect(det.cause).toBe("PROJECT_UNWRITABLE")
    expect(String(det.unwritable)).toContain("is not a folder")
  })

  test("only the legacy folder is read-only: the new chain is writable, cause stays missing", async () => {
    const m = await mission()
    await deliverable(m.id, "1")
    const legacy = join(m.dir, "deliverables", m.id)
    mkdirSync(legacy, { recursive: true })
    chmodSync(legacy, 0o555)
    chmodded.push(legacy)
    expect((await refused("legacy ro", done(m.id, "1"))).cause).toBe("missing")
  })

  test("read-only 11_deliverables with every new copy present and equal: closes (nothing to write)", async () => {
    const m = await mission()
    const d = await deliverable(m.id, "1")
    await copy(m, "1", d, d.revisionNo, "new")
    const folder = join(m.dir, "docs", m.id, "11_deliverables")
    chmodSync(folder, 0o555)
    chmodded.push(folder)
    await done(m.id, "1")
    expect(statusOf(m.id, "1")).toBe("done")
  })
})
