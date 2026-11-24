// Swarm 1.3.7 FX-7 (decision C77 on row 120 F-1, L-4): renders only at the render gates.
// (a) A row's own document whose current revision nobody has rendered and checked closes on its write checks
//     (output-gate.ts rowCloseGate C5), and no project copy is due before a render (deliverable-gate.ts copyDue).
// (b) A folder output (docs/<m>/11_deliverables/) is fresh when a render recorded for THIS row after its start produced
//     or reused files there (output-gate.ts renderRecorded over the project copy's row-change event), not by mtime.
// (L-4) finalFiles entries carry the Studio output id studio_file_verify takes (deliverables.ts finalFilesOf).
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { rowCloseGate, rowDispatchedAt, rowOutputEvidence } from "../../src/store/mission/output-gate.ts"
import { deliverablesNotInProject, rowDocuments } from "../../src/store/mission/deliverable-gate.ts"
import { finalFilesOf, type DeliverableWire } from "../../src/mcp-host/mission/deliverables.ts"
import { closeStores, mission, openStore, PASS, RUN, seedDocument, seedOutput, seedRecord, type Tx } from "../mc5-row-close-gate/_seed.ts"

const store = await openStore("fx7")
afterAll(async () => {
  await closeStores()
})
const tx = <R>(fn: (t: Tx) => R) => store.transaction(async (t) => fn(t))
const ROOT = store.rootDir
const PROJECT = join(RUN, "project")
const WR = "row-report" // a work report contract kind no seeded document has

describe("FX-7 (a): the integrator row closes on its write checks", () => {
  test("complete revision, no output: closes; the strict Final is untouched", async () => {
    const M = "2026-11-24_fx7-a1"
    await mission(store, M, ["1"])
    await tx((t) => seedDocument(t, { mission: M, docKey: "row-1-kajian" }))
    const g = await tx((t) => rowCloseGate(t, M, "1", WR, { storeRoot: ROOT }))
    expect(g.total).toBe(0)
    expect(g.notes).toEqual([expect.objectContaining({ docKey: "row-1-kajian", layoutWitness: false })])
  })

  test("the DOCX studio_write makes for its read-back (no verification record) does not demand a render", async () => {
    const M = "2026-11-24_fx7-a2"
    await mission(store, M, ["1"])
    await tx((t) => seedOutput(t, ROOT, seedDocument(t, { mission: M, docKey: "row-1-kajian" }), { format: "DOCX" }))
    expect((await tx((t) => rowCloseGate(t, M, "1", WR, { storeRoot: ROOT }))).total).toBe(0)
  })

  test("write checks not passed (release lint FAIL) keep the old NOT_RENDERED refusal", async () => {
    const M = "2026-11-24_fx7-a3"
    await mission(store, M, ["1"])
    await tx((t) => t.run("UPDATE revision SET release_status = 'FAIL' WHERE id = ?", [seedDocument(t, { mission: M, docKey: "row-1-kajian" }).revisionId]))
    const g = await tx((t) => rowCloseGate(t, M, "1", WR, { storeRoot: ROOT }))
    expect(g.total).toBe(1)
    expect(g.deliverables[0]!.outputs.map((o) => o.reason)).toEqual(["NOT_RENDERED"])
  })

  test("a render that was checked and failed keeps its refusal", async () => {
    const M = "2026-11-24_fx7-a4"
    await mission(store, M, ["1"])
    await tx((t) => {
      const d = seedDocument(t, { mission: M, docKey: "row-1-kajian" })
      seedRecord(t, seedOutput(t, ROOT, d, { format: "PDF" }), d, [{ id: "OVERLAP_CLIP", status: "FAIL" }])
    })
    const g = await tx((t) => rowCloseGate(t, M, "1", WR, { storeRoot: ROOT }))
    expect(g.deliverables[0]!.outputs.map((o) => `${o.format}:${o.reason}`)).toEqual(["PDF:CHECK_FAILED"])
  })

  test("no project copy is due before a checked render; after one, the missing copy is named", async () => {
    const M = "2026-11-24_fx7-a5"
    await mission(store, M, ["1"])
    mkdirSync(PROJECT, { recursive: true })
    const d = await tx((t) => seedDocument(t, { mission: M, docKey: "row-1-kajian" }))
    const before = await tx((t) => rowDocuments(t, M, "1", WR))
    expect(before.map((x) => x.copyDue)).toEqual([false])
    expect((await tx((t) => deliverablesNotInProject(t, M, PROJECT, before, []))).cause).toBeNull()
    await tx((t) => seedRecord(t, seedOutput(t, ROOT, d, { format: "PDF" }), d, PASS))
    const after = await tx((t) => rowDocuments(t, M, "1", WR))
    expect(after.map((x) => x.copyDue)).toEqual([true])
    expect((await tx((t) => deliverablesNotInProject(t, M, PROJECT, after, []))).cause).toBe("missing")
  })
})

describe("FX-7 (b): a folder output is fresh by the render record of this row", () => {
  const folder = (M: string) => `docs/${M}/11_deliverables/`
  const item = (M: string, name: string, sha: string) => ({ path: `${folder(M)}${name}`, format: "PDF" as const, docRev: "A", revisionNo: 1, sha256: sha, latest: true, documentId: "c".repeat(25) })
  const evidence = (M: string) =>
    tx((t) => {
      const start = rowDispatchedAt(t, M, "1") ?? 0
      return rowOutputEvidence(t, { id: M, projectDir: PROJECT }, { id: "1", kind: "test" }, start, start + 60_000, [{ kind: "folder", path: folder(M) }])
    })
  /** A copy made before the row started (file time far below the store clock), as a reused same-sha copy is. */
  function oldCopy(M: string, name: string) {
    mkdirSync(join(PROJECT, folder(M)), { recursive: true })
    writeFileSync(join(PROJECT, folder(M), name), "%PDF-1.4 copy\n")
  }

  test("an old copy and no render record for the row: OUTPUT_STALE, as before", async () => {
    const M = "2026-11-24_fx7-b1"
    await mission(store, M, ["1"])
    oldCopy(M, "A.001.pdf")
    const ev = await evidence(M)
    expect(ev.ok ? "ok" : ev.error.code).toBe("OUTPUT_STALE")
  })

  test("a render recorded on this row after its start that reused the old copy (same list): fresh", async () => {
    const M = "2026-11-24_fx7-b2"
    await mission(store, M, ["1"], [])
    oldCopy(M, "A.001.pdf")
    const list = [item(M, "A.001.pdf", "a".repeat(64))]
    // the first render (another run of the row) recorded the copy before this start
    await tx((t) => store.missions.setRowDeliverables(t, M, "1", list))
    await tx((t) => store.missions.updateRows(t, M, [{ id: "1", status: "running" }]))
    expect((await evidence(M)).ok).toBe(false)
    // the render of this run keeps the same-sha file; project-copy.ts records the unchanged list again
    await tx((t) => store.missions.setRowDeliverables(t, M, "1", list))
    expect(await evidence(M)).toMatchObject({ ok: true, checked: 1 })
  })

  test("a record whose files are not in the folder (or gone) does not count", async () => {
    const M = "2026-11-24_fx7-b3"
    await mission(store, M, ["1"])
    oldCopy(M, "A.001.pdf")
    await tx((t) => store.missions.setRowDeliverables(t, M, "1", [item(M, "B.002.pdf", "b".repeat(64))]))
    const ev = await evidence(M)
    expect(ev.ok ? "ok" : ev.error.code).toBe("OUTPUT_STALE")
  })
})

describe("FX-7 (L-4): finalFiles carry the output id studio_file_verify takes", () => {
  test("a latest copy of the current revision gets the id of the output with the same format and sha256", () => {
    const wire = {
      documentId: "d1",
      docNumber: "001/GSP/NOT/XI/2026",
      docRev: "A",
      revisionNo: 7,
      outputs: [
        { fileId: "out-pdf", format: "PDF", role: "PRIMARY", sha256: "1".repeat(64) },
        { fileId: "out-docx", format: "DOCX", role: "PRIMARY", sha256: "2".repeat(64) },
      ],
      projectFiles: [
        { path: "docs/m/11_deliverables/a.pdf", absolutePath: "/p/docs/m/11_deliverables/a.pdf", format: "PDF", docRev: "A", revisionNo: 7, sha256: "1".repeat(64), latest: true, present: true },
        { path: "docs/m/11_deliverables/a.docx", absolutePath: "/p/docs/m/11_deliverables/a.docx", format: "DOCX", docRev: "A", revisionNo: 7, sha256: "9".repeat(64), latest: true, present: true },
      ],
    } as unknown as DeliverableWire
    const ff = finalFilesOf([wire])
    expect(ff.map((f) => [f.format, f.fileId])).toEqual([
      ["PDF", "out-pdf"],
      ["DOCX", undefined], // bytes differ from the output: no id is claimed
    ])
  })
})
