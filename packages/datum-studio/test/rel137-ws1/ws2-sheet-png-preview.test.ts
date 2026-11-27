// Swarm 1.3.7 row WS-2 (controller decision C64; the two non-blocking requests of row WS-1).
// (1) The exported PNG of a framed sheet is rasterised at its paper size (A3 420 x 297, A1 841 x 594 mm at 300 dpi),
//     not at the ~128/166 mm placed page width; a normal figure keeps the placed width.
// (2) `studio_figure_preview standalone` shows the framed sheet (same `framedSheetSvg` as the exported file); the page
//     preview reports SHEET_IN_DOCUMENT; SHEET_IN_DOCUMENT and SHEET_FIELD_MISSING are notices, not defects.
// The raster is the injected stand-in (records its size input); a real raster through the render bridge is not run on
// this host.
import { describe, expect, it } from "bun:test"
import path from "node:path"
import { useStudioEnv } from "../ported/_env"

useStudioEnv()
const PKG = path.resolve(import.meta.dir, "..", "..")
const { mapBlock } = await import("../../vendor/src/lib/studio/services/compose/blocks")
const figs = await import("../../vendor/src/lib/studio/services/render/figures")
const { InlineSpecReader, createDetachedJob } = await import("../../vendor/src/lib/studio/services/render/pure/job")
const { isFramedSheetSvg } = await import("../../vendor/src/lib/studio/engine/docx/figures/store")
const fig = await import(path.join(PKG, "src", "mcp-host", "local-api", "routes", "figure-preview-figure.ts"))

type Rec = Record<string, any>
type Size = { svgHead: string; widthMm: number; heightMm: number; dpi: number }

const BASE = (): Rec => ({
  family: "layered",
  title: "Arus data mengalir dari pos ke pusat dalam satu lompatan.",
  notes: ["ASUMSI: jaringan pos sudah terpasang."],
  legend: ["PENUH = arus data", "PUTUS-PUTUS = kendali"],
  nodes: [
    { id: "a", label: "Pos", class: { tier: 0 } },
    { id: "b", label: "Pusat", class: { tier: 1 } },
    { id: "c", label: "Arsip", class: { tier: 1 } },
  ],
  edges: [
    { from: "a", to: "b", kind: "data", label: "arus" },
    { from: "b", to: "c", kind: "control", label: "atur" },
  ],
})
const TB = { judul: "Lapis alir pos", nomor: "A-01", revisi: "A", tanggal: "2026-11-24", skala: "tanpa skala", pembuat: "Studio", pemeriksa: "Penyusun", klasifikasi: "INTERNAL" }
const REGISTER = { columns: ["ID", "LABEL PENUH"], rows: [["a", "Pos pengamatan lapangan"], ["b", "Pusat olah data"], ["c", "Arsip jangka panjang"]], source: "Register node Lampiran G" }
const CTX = { glyphs: new Set(), params: {}, classification: "TERBATAS", artifactLabel: "Gambar 2.1" }
const composed = (spec: Rec): Rec =>
  mapBlock({ type: "diagram", id: "p-ws2", caption: { text: "Arus data pos." }, source: { text: "SUMBER: uji WS-2." }, spec } as never, "p-ws2", CTX as never) as Rec

/** Injected raster stand-in: records what it was asked to rasterise. */
function recorder() {
  const calls: Size[] = []
  const fn = async (svg: string, i: { widthMm: number; heightMm: number; dpi: number }) => {
    calls.push({ svgHead: /<svg\b[^>]*>/.exec(svg)?.[0] ?? "", widthMm: i.widthMm, heightMm: i.heightMm, dpi: i.dpi })
    return new Uint8Array([1, 2, 3])
  }
  return { calls, fn }
}

const META = (tier: string) => ({ issueDate: "2026-11-24", tier, rev: "A", classification: "TERBATAS" })

async function exportPng(content: Rec) {
  const job = createDetachedJob(["HTML"])
  const snapshot = { doc: { meta: META("NOTA") }, numbering: { b1: "Gambar 2.1" }, blocks: [{ blockId: "b1", type: "diagram", artifactLabel: "Gambar 2.1", content, address: "2.1.1", unitKey: "2" }] }
  const rec = recorder()
  const r = await figs.buildFigures({ snapshot, tpl: { params: {} }, tier: "NOTA", job, reader: new InlineSpecReader({}), figureFiles: { svg: true, png: true }, rasterizeSvg: rec.fn } as never)
  return { job: job as Rec, entry: ((r as Rec).store.entries()[0]?.[1] ?? {}) as Rec, calls: rec.calls }
}

/** The block as the store holds it, plus the document it belongs to (meta, tier). */
function stored(content: Rec, tier = "NOTA") {
  const block = { blockId: "b1", pid: "p-ws2", address: "2.1.1", ordinal: 0, unitKey: "2", type: "diagram", content, textPlain: "", contentSha256: "", artifactLabel: "Gambar 2.1" }
  const document = { doc: { meta: META(tier) }, numbering: { b1: "Gambar 2.1" }, blocks: [block] }
  return { block, document }
}

async function preview(content: Rec, o: Rec = {}, tier = "NOTA") {
  const { block, document } = stored(content, tier)
  const f = await fig.resolveFigure(block as never)
  return (await fig.renderResolved(f, { params: {} } as never, { inline: false, withSvg: true, lang: "ID", document, ...o })) as Rec
}

describe("WS-2 (1): framed-sheet PNG at paper size", () => {
  it("A3 sheet: the export PNG is rasterised at 420 x 297 mm, 300 dpi; the page PNG keeps the placed width", async () => {
    const { entry, calls, job } = await exportPng(composed({ ...BASE(), sheet: { size: "A3", titleBlock: TB } }))
    expect(job.errors).toEqual([])
    expect(entry.exportSvg).toContain('data-sheet-size="A3"')
    expect(entry.exportPng).toBeInstanceOf(Uint8Array)
    const sheet = calls.filter((c) => c.svgHead.includes("data-sheet-size"))
    expect(sheet.length).toBe(1)
    expect(sheet[0]).toMatchObject({ widthMm: 420, heightMm: 297, dpi: 300 })
    // the page figure is the placed page width (< 200 mm) and carries no sheet
    const page = calls.filter((c) => !c.svgHead.includes("data-sheet-size"))
    expect(page.length).toBe(1)
    expect(page[0]!.widthMm).toBe(entry.widthMm)
    expect(page[0]!.widthMm).toBeLessThan(200)
  })

  it("A1 sheet with register: the export PNG is rasterised at 841 x 594 mm", async () => {
    const { entry, calls } = await exportPng(composed({ ...BASE(), sheet: { size: "A1", titleBlock: TB, register: REGISTER } }))
    expect(entry.exportSvg).toContain('data-sheet-size="A1"')
    const sheet = calls.find((c) => c.svgHead.includes("data-sheet-size"))!
    expect(sheet).toMatchObject({ widthMm: 841, heightMm: 594, dpi: 300 })
    // 841 mm at 300 dpi = 9933 px, inside the render bridge bitmap limit (BROWSER_MAX_BITMAP_PX 16000)
    expect(Math.round((sheet.widthMm / 25.4) * 300)).toBeLessThan(16000)
  })

  it("a figure without sheet: the export PNG keeps the placed page width (unchanged from row 71)", async () => {
    const { entry, calls } = await exportPng(composed(BASE()))
    expect(entry.exportSvg).not.toContain("data-sheet-size")
    expect(calls.length).toBe(2)
    expect(calls[1]!.widthMm).toBe(entry.widthMm)
    expect(calls[1]!.widthMm).toBe(calls[0]!.widthMm)
  })

  it("isFramedSheetSvg reads only the root tag", () => {
    expect(isFramedSheetSvg('<?xml version="1.0"?>\n<svg xmlns="x" width="420mm" data-sheet-size="A3"><g/></svg>')).toBe(true)
    expect(isFramedSheetSvg('<svg xmlns="x"><svg data-sheet-size="A3"></svg></svg>')).toBe(false)
    expect(isFramedSheetSvg('<svg xmlns="x" data-sheet="frame"></svg>')).toBe(false)
    expect(isFramedSheetSvg("no svg")).toBe(false)
  })
})

describe("WS-2 (2): figure preview of a sheet spec", () => {
  it("standalone preview shows the framed sheet, the same bytes as the exported file", async () => {
    const content = composed({ ...BASE(), sheet: { size: "A3", titleBlock: TB } })
    const r = await preview(content, { standalone: true })
    expect(r.svg).toContain('data-sheet-size="A3"')
    expect(r.svg).toContain('data-sheet="title-block"')
    expect(r.size.widthMm).toBe(420)
    expect(r.size.heightMm).toBe(297)
    expect(r.standalone.id).toBe("2.1")
    const { entry } = await exportPng(content)
    expect(r.svg).toBe(entry.exportSvg)
  })

  it("standalone preview PNG is rasterised at the sheet paper size (injected raster)", async () => {
    const rec = recorder()
    const r = await preview(composed({ ...BASE(), sheet: { size: "A1", titleBlock: TB, register: REGISTER } }), { standalone: true, png: true, rasterize: rec.fn })
    expect(typeof r.png).toBe("string")
    expect(rec.calls.length).toBe(1)
    expect(rec.calls[0]).toMatchObject({ widthMm: 841, heightMm: 594, dpi: 300 })
  })

  it("missing title-block fields: SHEET_FIELD_MISSING as notices (not defects) at NOTA; FAIL stays a defect at TERBIT", async () => {
    const content = composed({ ...BASE(), sheet: { size: "A3", titleBlock: { judul: "Lapis alir pos" } } })
    const nota = await preview(content, { standalone: true })
    const nm = (nota.notices as Rec[]).filter((i) => i.checkId === "SHEET_FIELD_MISSING")
    expect(nm.length).toBeGreaterThan(0)
    expect(nm.every((i) => i.status === "REPORT" && i.info === true)).toBe(true)
    expect((nota.defects as Rec[]).some((i) => i.checkId === "SHEET_FIELD_MISSING")).toBe(false)
    // nomor, revisi, tanggal, klasifikasi fall back to the figure number and document metadata, as in the export
    for (const k of ["NOMOR", "REVISI", "TANGGAL", "KLASIFIKASI"]) expect(nm.some((i) => String(i.detail).includes(k))).toBe(false)
    const terbit = await preview(content, { standalone: true }, "TERBIT")
    expect((terbit.defects as Rec[]).some((i) => i.checkId === "SHEET_FIELD_MISSING" && i.status === "FAIL")).toBe(true)
  })

  it("page preview ignores the sheet and reports SHEET_IN_DOCUMENT as a notice; no sheet, no notice", async () => {
    const r = await preview(composed({ ...BASE(), sheet: { size: "A3", titleBlock: TB } }))
    expect(r.svg).not.toContain("data-sheet")
    const n = (r.notices as Rec[]).filter((i) => i.checkId === "SHEET_IN_DOCUMENT")
    expect(n.length).toBe(1)
    expect(n[0]).toMatchObject({ status: "REPORT", info: true })
    expect(String(n[0]!.detail)).toContain("diabaikan di dalam dokumen")
    expect((r.defects as Rec[]).some((i) => i.checkId === "SHEET_IN_DOCUMENT")).toBe(false)
    const plain = await preview(composed(BASE()))
    expect(plain.svg).toBe(r.svg)
    expect((plain.issues as Rec[]).some((i) => i.checkId === "SHEET_IN_DOCUMENT")).toBe(false)
    expect(plain.layoutIssueCount).toBe(r.layoutIssueCount)
  })

  it("PREVIEW_ISSUE_CLASS: both sheet codes are notices", () => {
    expect(fig.PREVIEW_ISSUE_CLASS.SHEET_IN_DOCUMENT).toBe("notice")
    expect(fig.PREVIEW_ISSUE_CLASS.SHEET_FIELD_MISSING).toBe("notice")
    expect(fig.previewIssueClass("SHEET_IN_DOCUMENT", "REPORT")).toBe("notice")
    expect(fig.previewIssueClass("SHEET_FIELD_MISSING", "REPORT")).toBe("notice")
    expect(fig.previewIssueClass("SHEET_FIELD_MISSING", "FAIL")).toBe("defect")
  })
})
