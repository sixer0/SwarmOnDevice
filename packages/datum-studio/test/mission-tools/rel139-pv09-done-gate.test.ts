// Swarm 1.3.9 row 139 (H139-05, spec masterplan/01_specs_pv09.md B3, B4; decision O-7 E-A): the done gate side of form
// F2W. A row whose output is its own work report docKey `row-<id>` closes once that report exists and is newer than
// the row start (evidence gate, output-gate.ts documentOf); a missing report is refused OUTPUT_MISSING with cause
// `work-report` and a message that names studio_report_submit. Work reports stay out of the deliverable gates (no
// DELIVERABLE_NOT_BOUND, no render, no project copy) and out of the merge check (merge-refusals.ts skips F2W). The
// report guard keeps one key pattern: report-tools.ts imports ROW_REPORT_KEY_RE from output-gate.ts.
// Real SqliteStudioStore with missionGuard: true (row 66's seeding helper, read-only); no port, no render engine. The
// work report is seeded with SQL as studio_report_submit leaves it (contract kind agentWorkReport, docKey row-<id>).
// New symbols are read through the module objects so the file loads at base and the red run fails on assertions.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { isStoreError, type StoreErrorCode } from "../../src/store/index.ts"
import type { NewMission } from "../../src/store/mission/index.ts"
import { WORK_REPORT_CONTRACT_KIND } from "../../src/store/mission/mission-store.ts"
import * as OG from "../../src/store/mission/output-gate.ts"
import { nextCall, MISSION_SKILL } from "../../src/mcp-host/mission/next-call.ts"
import { mergeCheckRefusals } from "../../src/mcp-host/mission/merge-refusals.ts"
import { resolveTarget } from "../../src/mcp-host/mission/report-tools.ts"
import { closeStores, openStore, row, RUN, seedDocument, U1, type Rec, type Tx } from "../mc5-row-close-gate/_seed.ts"

const ROW_REPORT_KEY_RE = (OG as Record<string, unknown>).ROW_REPORT_KEY_RE as RegExp | undefined

const store = await openStore("row139")
afterAll(async () => {
  await closeStores()
})
const tx = <R>(fn: (t: Tx) => R) => store.transaction(async (t) => fn(t))
let n = 0

/** A `document` mission with rows of the given outputs (ids 1..n), approved by U1; `running` rows moved to running. */
async function created(outputs: string[] | ((id: string) => string[]), running: string[], over: Record<string, unknown> = {}): Promise<string> {
  const id = `2026-11-26_row139-m${++n}`
  if (typeof outputs === "function") outputs = outputs(id)
  const dir = join(RUN, `project-row139-${n}`)
  mkdirSync(dir, { recursive: true })
  const rows = outputs.map((output, i) => row(String(i + 1), { output, ...over }))
  const doc: NewMission = { id, title: `Mission ${id}`, type: "document", owner: "master-controller", project: { dir }, rows, decisions: [U1] }
  await store.transaction(async (t) => store.missions.create(t, doc, { attested: true }))
  await store.transaction(async (t) => store.missions.approve(t, id, "U1"))
  if (running.length > 0) await store.transaction(async (t) => store.missions.updateRows(t, id, running.map((r) => ({ id: r, status: "running" as const }))))
  return id
}
const report = (t: Tx, mission: string, r: string) => seedDocument(t, { mission, docKey: `row-${r}`, contractKind: WORK_REPORT_CONTRACT_KIND, tier: "NOTA" })
const rowOf = (m: string, id: string) => store.missions.get(m)!.mission.rows.find((r) => r.id === id)!
const move = (m: string, id: string, status: "done" | "needs-review", note = "checked: the work report is written") => tx((t) => store.missions.updateRows(t, m, [{ id, status, note }]))
async function refused(label: string, p: Promise<unknown>, code: StoreErrorCode): Promise<Rec> {
  try {
    await p
  } catch (e) {
    if (!isStoreError(e, code)) throw new Error(`${label}: expected ${code}, got ${e instanceof Error ? `${(e as { code?: string }).code} ${e.message}` : String(e)}`)
    return { ...((e as { details?: Rec }).details ?? {}), message: (e as Error).message }
  }
  throw new Error(`${label}: expected ${code}, nothing thrown`)
}
/** A new current revision of `documentId` (what studio_report_update leaves), one clock tick later. */
function revise(t: Tx, documentId: string): void {
  const cur = t.get<{ n: number }>("SELECT current_revision_no AS n FROM document WHERE id = ?", [documentId])!.n
  t.run(
    `INSERT INTO revision (id, document_id, revision_no, parent_revision_no, template_version_id, snapshot, snapshot_sha256, input_sha256, doc_rev, change_what, change_why, change_impact, lint_report, created_by, time_created)
     SELECT ? || id, document_id, ?, revision_no, template_version_id, snapshot, snapshot_sha256, input_sha256, doc_rev, change_what, change_why, change_impact, lint_report, created_by, time_created + 1000000
     FROM revision WHERE document_id = ? AND revision_no = ?`,
    ["r2-", cur + 1, documentId, cur],
  )
  t.run("UPDATE document SET current_revision_no = ? WHERE id = ?", [cur + 1, documentId])
}

const WORK_REPORT_MESSAGE = (r: string) =>
  `row ${r} names its work report row-${r} as its output, but this mission has no document with that docKey; submit the work report with studio_report_submit`

describe("row 139 B3: the work report satisfies an F2W output; a missing one names the fix", () => {
  test("B3-1: row 3 output row-3, report submitted while running, done passes", async () => {
    const m = await created(["implementation/1.md", "implementation/2.md", "row-3"], ["3"])
    await tx((t) => report(t, m, "3"))
    expect((await move(m, "3", "done")).changed).toEqual(["3"])
    expect(rowOf(m, "3").status).toBe("done")
  })

  test("B3-1: rowOutputEvidence reports checked: 1 for the F2W target", async () => {
    const m = await created(["row-1"], ["1"])
    await tx((t) => report(t, m, "1"))
    const got = store.missions.get(m)!.mission
    const ev = await tx((t) =>
      OG.rowOutputEvidence(t, { id: m, projectDir: null } as never, { id: "1", kind: "draft" } as never, 0, Date.now(), [{ kind: "docKey", key: "row-1" }]),
    )
    expect(got.rows[0].output).toBe("row-1")
    expect(ev).toMatchObject({ ok: true, checked: 1 })
  })

  test("B3-2: no report: done refused OUTPUT_MISSING, cause work-report, message and hint name studio_report_submit", async () => {
    const m = await created(["implementation/1.md", "implementation/2.md", "row-3"], ["3"])
    const det = await refused("done", move(m, "3", "done"), "OUTPUT_MISSING")
    expect(det.cause).toBe("work-report")
    expect(det.row).toBe("3")
    expect(String(det.message)).toBe(`OUTPUT_MISSING: ${WORK_REPORT_MESSAGE("3")}`)
    const hint = nextCall("OUTPUT_MISSING", "studio_mission_update_row", det)
    expect(hint).toContain("studio_report_submit")
    expect(hint.startsWith("rincian.cause work-report: ")).toBe(true)
    expect(hint.endsWith(`(skill: ${MISSION_SKILL})`)).toBe(true)
    expect(rowOf(m, "3").status).toBe("running")
  })

  test("B3-2: prose naming the row's own key (risk R2) is held to the same rule", async () => {
    const m = await created(["see the row-1 report"], ["1"])
    expect((await refused("prose", move(m, "1", "done"), "OUTPUT_MISSING")).cause).toBe("work-report")
    await tx((t) => report(t, m, "1"))
    expect((await move(m, "1", "done")).changed).toEqual(["1"])
  })

  test("B3-2: a missing document of another row's key (F3) keeps cause document and its old message", async () => {
    const m = await created(["uses docKey row-2-doc of row 2", "implementation/2.md"], ["1"])
    const det = await refused("f3", move(m, "1", "done"), "OUTPUT_MISSING")
    expect(det.cause).toBe("document")
    expect(String(det.message)).toBe("OUTPUT_MISSING: row 1 names document row-2-doc as its output, but no such document exists for this mission")
  })

  test("B3-3: a report written before the row started and not revised is OUTPUT_STALE; revised after, done passes", async () => {
    const m = await created(["row-1"], [])
    const d = await tx((t) => report(t, m, "1"))
    await tx((t) => store.missions.updateRows(t, m, [{ id: "1", status: "running" as const }]))
    const det = await refused("stale", move(m, "1", "done"), "OUTPUT_STALE")
    expect(det.documentId).toBe(d.documentId)
    await tx((t) => revise(t, d.documentId))
    expect((await move(m, "1", "done")).changed).toEqual(["1"])
  })

  test("B3-4: with the report present, needs-review and done raise no deliverable gate (no render, no project copy)", async () => {
    const m = await created(["implementation/1.md", "implementation/2.md", "row-3"], ["3"])
    await tx((t) => report(t, m, "3"))
    expect((await move(m, "3", "needs-review")).changed).toEqual(["3"])
    expect(store.missions.closeRefusal(m, "3")).toBeNull()
    expect((await move(m, "3", "done")).changed).toEqual(["3"])
  })

  test("B3-5: output row-3-probe with only the report row-3: still DELIVERABLE_NOT_BOUND with the 1.3.8 message", async () => {
    const m = await created(["implementation/1.md", "implementation/2.md", "row-3-probe"], ["3"])
    await tx((t) => report(t, m, "3"))
    const det = await refused("probe", move(m, "3", "done"), "DELIVERABLE_NOT_BOUND" as StoreErrorCode)
    expect(String(det.message)).toBe("DELIVERABLE_NOT_BOUND: row 3 names document docKey row-3-probe but no document of this mission carries it")
  })

  test("B3-6: a file target and the report: checked in output order, the missing file refuses first", async () => {
    const m = await created((id) => [`docs/${id}/05_x/a.md row-1`], ["1"])
    await tx((t) => report(t, m, "1"))
    const first = await refused("file first", move(m, "1", "done"), "OUTPUT_MISSING")
    expect(first.path).toBeDefined()
    expect(first.cause).toBe("missing")
  })

  test("B3-7: an F2W output adds no work report to the bound deliverables (closeRefusal sees only row-1-doc)", async () => {
    const m = await created(["row-1 and docKey row-1-doc"], ["1"])
    await tx((t) => {
      report(t, m, "1")
      seedDocument(t, { mission: m, docKey: "row-1-doc" })
    })
    // the named document is written, not rendered: no project copy is due yet (FX-7); the report adds nothing.
    expect((await move(m, "1", "needs-review")).changed).toEqual(["1"])
  })

  test("merge-refusals: an F2W target's report snapshot is not merge-checked", async () => {
    const m = await created(["row-1"], ["1"], { checks: "merge-check" })
    await tx((t) => {
      // a report whose snapshot would fail the merge check (chapter with no intro and no section): revision 1 written here
      const d = seedDocument(t, { mission: m, docKey: "row-1", contractKind: WORK_REPORT_CONTRACT_KIND, tier: "NOTA", revs: 0, revisionNo: 1 })
      const v = t.get<{ id: string }>("SELECT v.id FROM document d JOIN template_version v ON v.template_id = d.template_id WHERE d.id = ?", [d.documentId])!.id
      t.run(
        `INSERT INTO revision (id, document_id, revision_no, parent_revision_no, template_version_id, snapshot, snapshot_sha256, input_sha256, doc_rev, change_what, change_why, change_impact, created_by, time_created)
         VALUES (?, ?, 1, NULL, ?, ?, ?, ?, 'A', 'w', 'y', 'i', 'swarm', ?)`,
        [`merge-${d.documentId}`, d.documentId, v, JSON.stringify({ doc: { chapters: [{ title: "Bab 1", blocks: [] }] } }), "d".repeat(64), "e".repeat(64), 1_900_000_000_000],
      )
    })
    const got = await tx((t) => mergeCheckRefusals(t, store.missions, m, [{ id: "1", status: "done" }]))
    expect([...got.values()].map((e) => e.code)).toEqual([])
  })
})

describe("row 139 B4: the report guard keeps one key pattern", () => {
  test("B4-1: ROW_REPORT_KEY_RE is exported from output-gate.ts with the report guard's source; DOCKEY_ROW_RE is gone", () => {
    expect(ROW_REPORT_KEY_RE).toBeInstanceOf(RegExp)
    expect(ROW_REPORT_KEY_RE!.source).toBe("^row-([1-9][0-9]{0,3}[a-z]?)$")
    const src = readFileSync(join(import.meta.dir, "../../src/mcp-host/mission/report-tools.ts"), "utf8")
    expect(src).not.toContain("DOCKEY_ROW_RE")
    expect(src).toContain("ROW_REPORT_KEY_RE")
    const target = readFileSync(join(import.meta.dir, "../../src/store/mission/output-target.ts"), "utf8")
    expect(target.match(/const ROW_REPORT_KEY_RE = /g)?.length).toBe(1)
  })

  test("B4-3: a report with docKey row-3-probe is still DOC_KEY_MISMATCH; row-3 and delegation still resolve", () => {
    const M = "2026-11-26_row139-guard"
    expect(() => resolveTarget({ mission: M, docKey: "row-3-probe" }, null)).toThrow(/a mission work report has docKey row-<row> or delegation/)
    try {
      resolveTarget({ mission: M, docKey: "row-3-probe" }, null)
    } catch (e) {
      expect((e as { code?: string }).code).toBe("DOC_KEY_MISMATCH")
    }
    expect(resolveTarget({ mission: M, docKey: "row-3" }, null)).toEqual({ mission: M, kind: "row", row: "3", docKey: "row-3" })
    expect(resolveTarget({ mission: M, docKey: "delegation" }, null)).toEqual({ mission: M, kind: "delegation", docKey: "delegation" })
  })
})
