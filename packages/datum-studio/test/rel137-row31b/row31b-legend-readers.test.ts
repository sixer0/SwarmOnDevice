// Swarm 1.3.7 row 31b (controller decision C13; spec F sections 4, 6.1, 11): the readers of the row 31 contract that
// live outside row 31's files.
// (a) DATUM-34 document lint (lint/structure a34) reads a `{ symbol, label }` legend by its label: no TypeError, and
//     a whitespace-only label still counts as no legend.
// (b) figure-limits measures an object legend item by its label length (it counted 0 before).
// (c) adapt-v1 carries `sheet` and the v1 `title` into DiagramSpecV2 (no longer stripped), with an object legend, and
//     the adapted spec is valid against the v2 contract. The C13 mark `titleSource` is NOT set; the last test records
//     why (the closed v2 schema refuses it), as evidence for the open controller decision.
import { describe, expect, it } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { useStudioEnv } from "../ported/_env"
import type { StudioDiagramV1, StudioDocV1 } from "../../vendor/src/lib/studio/contract"

useStudioEnv()
const { lintStructure } = await import("../../vendor/src/lib/studio/engine/lint/structure")
const { diagramCapacityIssues } = await import("../../vendor/src/lib/studio/services/render/figure-limits")
const { adaptDiagramSpec } = await import("../../vendor/src/lib/studio/services/adapt-v1/blocks")
const { AdaptRecorder } = await import("../../vendor/src/lib/studio/services/adapt-v1/report")
const { validateV2Against } = await import("../../vendor/src/lib/studio/services/ingest/validate")
const K = await import("../ported/renderers/_kit")
const S = await import("../ported/structure/_kit")

type Rec = Record<string, any>
const PKG = path.resolve(import.meta.dir, "..", "..")
const REPORT = path.join(PKG, "test/ported/_fixtures/tests/parity/fixtures/doc/doc_terbit_report.json")
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T

// ── (a) DATUM-34 ─────────────────────────────────────────────────────────────────────────────────────────────────

async function a34With(legend: unknown[]) {
  const doc = clone(JSON.parse(readFileSync(REPORT, "utf8"))) as Rec
  const sp = doc.chapters[0].sections[1].blocks[1].spec
  sp.nodes.forEach((n: Rec, i: number) => {
    delete n.mark
    if (i === 0) n.mark = "PEMASOK"
  })
  sp.legend = legend
  const issues = lintStructure(K.snapshotOf(doc as StudioDocV1), await K.canonicalTemplate(), "TERBIT")
  return issues.filter((i: { checkId: string }) => i.checkId === "DATUM-34").map((i: { status: string }) => i.status)
}

describe("row 31b DATUM-34 (a34) with the { symbol, label } legend form", () => {
  it("an object legend for a printed mark: PASS, no TypeError", async () => {
    expect(await a34With([{ symbol: "◇", label: "klaim pemasok" }])).toEqual(["PASS"])
  })

  it("mixed string and object legend: PASS", async () => {
    expect(await a34With(["solid = data", { symbol: "◇", label: "klaim pemasok" }])).toEqual(["PASS"])
  })

  // 1.3.7 row 116 (W3F-2; IP-3b C28): the whitespace label still counts as no legend (a34 does not take it as a
  // legend), but the PEMASOK mark is now drawn by the automatic key with its glyph sample, so a34 passes through the
  // automatic key: FAIL -> PASS. The "no legend" intent is kept by comparing with an empty legend (same verdict).
  // A FAIL needs a printed mark the automatic key does not sample; PEMASOK and PUSTAKA are both sampled.
  it("an object whose label is whitespace only counts as no legend: same verdict as no legend (PASS via the automatic key)", async () => {
    expect(await a34With([{ symbol: "◇", label: "   " }])).toEqual(["PASS"])
    expect(await a34With([{ symbol: "◇", label: "   " }])).toEqual(await a34With([]))
  })
})

// ── (b) figure-limits ────────────────────────────────────────────────────────────────────────────────────────────

const v1 = (extra: Rec = {}): Rec => ({
  $schema: "studio.diagram/v1",
  family: "layered",
  id: "Gambar 2.1",
  title: "Arsitektur jaringan memisahkan zona inti dari zona tamu.",
  classification: "INTERNAL",
  width_mm: 128,
  sources: ["Dokumen desain"],
  nodes: [{ id: "n0", label: "Simpul 0", class: { tier: 0 } }],
  ...extra,
})
const legendIssues = (legend: unknown[]) => diagramCapacityIssues(v1({ legend })).filter((i) => i.pointer.startsWith("/legend/"))

describe("row 31b figure-limits: legend item length by printed text", () => {
  it("an object label at the item bound passes; over it is reported with its real length", () => {
    expect(legendIssues([{ symbol: "◇", label: "a".repeat(1000) }])).toEqual([])
    const over = legendIssues([{ symbol: "◇", label: "a".repeat(1001) }])
    expect(over.map((i) => [i.pointer, i.keyword, i.limit, i.actual])).toEqual([["/legend/0", "maxLength", 1000, 1001]])
  })

  it("strings measure as before, and a mixed legend reports only the long item", () => {
    const over = legendIssues(["kecil", "b".repeat(1001), { symbol: "x", label: "ok" }])
    expect(over.map((i) => [i.pointer, i.actual])).toEqual([["/legend/1", 1001]])
  })
})

// ── (c) adapt-v1 ─────────────────────────────────────────────────────────────────────────────────────────────────

const SHEET = {
  size: "A3",
  titleBlock: { judul: "Topologi jaringan", nomor: "GSP-01", revisi: "A", tanggal: "2026-11-23" },
  register: { columns: ["No", "Perangkat"], rows: [["1", "Switch inti"]], source: "Daftar perangkat" },
}

describe("row 31b adapt-v1: title and sheet travel into DiagramSpecV2", () => {
  it("v1 title becomes v2 title, sheet and an object legend are carried, nothing of them is stripped", () => {
    const rec = new AdaptRecorder("strip")
    const legend = [{ symbol: "◇", label: "klaim pemasok" }, "solid = data"]
    const out = adaptDiagramSpec(v1({ sheet: SHEET, legend }) as unknown as StudioDiagramV1, "/s", rec) as Rec
    expect(out.title).toBe("Arsitektur jaringan memisahkan zona inti dari zona tamu.")
    expect(out.sheet).toEqual(SHEET)
    expect(out.legend).toEqual(legend)
    expect(Object.keys(rec.stripped).sort()).toEqual(["id", "width_mm"])
  })

  it("a v1 spec without sheet gives no sheet key", () => {
    const out = adaptDiagramSpec(v1() as unknown as StudioDiagramV1, "/s", new AdaptRecorder("strip")) as Rec
    expect("sheet" in out).toBe(false)
  })

  it("the adapted spec is valid against the v2 contract (studio.doc/v2)", () => {
    const out = adaptDiagramSpec(v1({ sheet: SHEET, legend: [{ symbol: "◇", label: "klaim pemasok" }] }) as unknown as StudioDiagramV1, "/s", new AdaptRecorder("strip"))
    const doc = S.probeDoc()
    S.setAt(doc, `${S.BLOCK_AT(9)}/spec`, out)
    expect(validateV2Against("studio.doc/v2", doc)).toEqual([])
  })

  it("evidence for the open C13 decision: a titleSource mark on DiagramSpecV2 is refused by the v2 schema today", () => {
    const out = adaptDiagramSpec(v1() as unknown as StudioDiagramV1, "/s", new AdaptRecorder("strip")) as Rec
    expect("titleSource" in out).toBe(false)
    const doc = S.probeDoc()
    S.setAt(doc, `${S.BLOCK_AT(9)}/spec`, { ...out, titleSource: "caption" })
    const issues = validateV2Against("studio.doc/v2", doc) as Array<{ pointer: string }>
    expect(issues.length).toBeGreaterThan(0)
  })
})
