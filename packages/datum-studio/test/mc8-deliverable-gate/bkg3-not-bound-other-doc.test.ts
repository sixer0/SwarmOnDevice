// Swarm 1.3.5 BK-G3 (review 30 N15, decision U13, 05c §5 G3): DELIVERABLE_NOT_BOUND ran only when the row had NO bound
// document. A row whose output names `row-2-doc` while a DIFFERENT document `row-2-other` is bound, rendered, verified
// and copied into the project folder went done, and the promised `row-2-doc` was never refused. Now every own docKey
// the output names that no bound document carries is refused, whatever else is bound (the NOT_IN_PROJECT gate for the
// bound documents is unchanged and runs after it).
// Real SqliteStudioStore with missionGuard: true (row 66's seeding helper, read-only); no port, no render engine. The
// bound document is seeded, its PRIMARY output verified, and its project copy laid down as row 68 lands it (row 70's way).
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { isStoreError, sha256Hex, type StoreErrorCode } from "../../src/store/index.ts"
import type { NewMission, RowDeliverable } from "../../src/store/mission/index.ts"
import { projectFileName } from "../../src/mcp-host/verify/project-copy.ts"
import { closeStores, openStore, PASS, RUN, row, seedDocument, seedOutput, seedRecord, U1, type Rec, type Tx } from "../mc5-row-close-gate/_seed.ts"

const store = await openStore("bkg3")
afterAll(async () => {
  await closeStores()
})
const tx = <R>(fn: (t: Tx) => R) => store.transaction(async (t) => fn(t))
let n = 0

/** A running `document` mission with one row "2" whose output is `output`, and its own project folder. */
async function mission(output: string): Promise<{ id: string; dir: string }> {
  const id = `2026-11-19_bkg3-m${++n}`
  const dir = join(RUN, `project-bkg3-${n}`)
  mkdirSync(dir, { recursive: true })
  const doc: NewMission = { id, title: `Mission ${id}`, type: "document", owner: "master-controller", project: { dir }, rows: [row("2", { output })], decisions: [U1] }
  await store.transaction(async (t) => store.missions.create(t, doc, { attested: true }))
  await store.transaction(async (t) => store.missions.approve(t, id, "U1"))
  await store.transaction(async (t) => store.missions.updateRows(t, id, [{ id: "2", status: "running" as const }]))
  return { id, dir }
}

/** A document of row 2 with docKey `key`, verified PRIMARY PDF, and its project copy recorded on the row: the existing gate passes for it. */
async function boundAndCopied(m: { id: string; dir: string }, key: string): Promise<string> {
  const d = await tx((t) => {
    const s = seedDocument(t, { mission: m.id, docKey: key })
    const out = seedOutput(t, store.rootDir, s, { format: "PDF" })
    seedRecord(t, out, s, PASS)
    return { ...s, docNumber: t.get<{ doc_number: string }>("SELECT doc_number FROM document WHERE id = ?", [s.documentId])!.doc_number }
  })
  const name = projectFileName({ docNumber: d.docNumber, docRev: "A", revisionNo: d.revisionNo }, "PDF")
  const folder = join(m.dir, "deliverables", m.id)
  mkdirSync(folder, { recursive: true })
  const bytes = `${d.documentId}-${d.revisionNo}-PDF`
  writeFileSync(join(folder, name), bytes)
  const item: RowDeliverable = { path: `deliverables/${m.id}/${name}`, format: "PDF", docRev: "A", revisionNo: d.revisionNo, sha256: sha256Hex(bytes), latest: true, documentId: d.documentId }
  const cur = store.missions.rowContract(m.id, "2").deliverables
  await tx((t) => store.missions.setRowDeliverables(t, m.id, "2", [...cur, item]))
  return d.documentId
}

const move = (m: string, status: "done" | "needs-review") => tx((t) => store.missions.updateRows(t, m, [{ id: "2", status, note: "checked: outputs rendered and verified" }]))
const statusOf = (m: string) => store.missions.get(m)!.mission.rows.find((r) => r.id === "2")!.status
async function refused(label: string, p: Promise<unknown>, code: StoreErrorCode): Promise<Rec> {
  try {
    await p
  } catch (e) {
    if (!isStoreError(e, code)) throw new Error(`${label}: expected ${code}, got ${e instanceof Error ? `${(e as { code?: string }).code} ${e.message}` : String(e)}`)
    console.log(`[bkg3] ${label}: ${(e as Error).message} ${JSON.stringify((e as { details?: Rec }).details ?? {})}`)
    return { ...((e as { details?: Rec }).details ?? {}), message: (e as Error).message }
  }
  throw new Error(`${label}: expected ${code}, nothing thrown`)
}
const NOT_BOUND = "DELIVERABLE_NOT_BOUND" as StoreErrorCode

describe("BK-G3 (N15): an own docKey no bound document carries is refused even when another document is bound", () => {
  test("output row-2-doc, row-2-other bound, rendered and copied: done and needs-review are refused DELIVERABLE_NOT_BOUND", async () => {
    const m = await mission("Studio document, docKey row-2-doc: write it, then studio_render")
    await boundAndCopied(m, "row-2-other")
    const det = await refused("done", move(m.id, "done"), NOT_BOUND)
    expect(det.expected).toEqual(["row-2-doc"])
    expect(det.row).toBe("2")
    expect(String(det.message)).toBe("DELIVERABLE_NOT_BOUND: row 2 names document docKey row-2-doc but no document of this mission carries it")
    expect(det.fix).toBe("studio_write or studio_document_create with mission and docKey, then studio_render")
    expect((await refused("needs-review", move(m.id, "needs-review"), NOT_BOUND)).expected).toEqual(["row-2-doc"])
    expect(store.missions.closeRefusal(m.id, "2")).toBe("DELIVERABLE_NOT_BOUND")
    expect(statusOf(m.id)).toBe("running")
  })

  test("output names two own keys, one bound and copied: only the missing one is listed", async () => {
    const m = await mission("two documents: row-2-laporan and row-2-lampiran")
    await boundAndCopied(m, "row-2-laporan")
    expect((await refused("one of two", move(m.id, "done"), NOT_BOUND)).expected).toEqual(["row-2-lampiran"])
  })

  test("every named own key bound and copied (plus an extra bound document): the row goes done", async () => {
    const m = await mission("two documents: row-2-laporan and row-2-lampiran")
    for (const k of ["row-2-laporan", "row-2-lampiran", "row-2-extra"]) await boundAndCopied(m, k)
    expect((await move(m.id, "done")).changed).toEqual(["2"])
    expect(statusOf(m.id)).toBe("done")
  })

  test("an output that names no own key, with a bound and copied document, is not gated by NOT_BOUND (C129 kept)", async () => {
    const m = await mission("implementation/row-2-doc.md")
    await boundAndCopied(m, "row-2-other")
    expect((await move(m.id, "done")).changed).toEqual(["2"])
  })
})
