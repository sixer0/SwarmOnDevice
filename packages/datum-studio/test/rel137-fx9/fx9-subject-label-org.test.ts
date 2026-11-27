// Swarm 1.3.7 row FX-9 (decision C78, after rows FX-5 and FX-6; C75 findings F119-2 and F119-4).
// (1) The subject (accent) node label prints at weight 600, as the owner corpus prints it. Layout does not move: lines
//     and positions are planned at 400, and 600 is used only when every line still fits semibold.
// (2) The accent outline weight prints on the 0.01 mm grid ("0.72", not "0.7200000000000001").
// (3) FX-6's request: the export (`buildFigures`) and the preview (`renderResolved`) pass the template's
//     `org.shortName` to `sheetTitleInput`, so a non-GSP template prints its own owner and WS-2 byte identity holds.
import { describe, expect, it } from "bun:test"
import path from "node:path"
import { useStudioEnv } from "../ported/_env"

useStudioEnv()
const PKG = path.resolve(import.meta.dir, "..", "..")
const svgMod = await import("../../vendor/src/lib/studio/engine/diagram/core/svg")
const { buildDiagramSvg } = await import("../../vendor/src/lib/studio/engine/diagram/build")
const { mapBlock } = await import("../../vendor/src/lib/studio/services/compose/blocks")
const figs = await import("../../vendor/src/lib/studio/services/render/figures")
const { InlineSpecReader, createDetachedJob } = await import("../../vendor/src/lib/studio/services/render/pure/job")
const fig = await import(path.join(PKG, "src", "mcp-host", "local-api", "routes", "figure-preview-figure.ts"))

type Rec = Record<string, any>
const attrs = (tag: string): Record<string, string> => Object.fromEntries([...tag.matchAll(/([A-Za-z_:][-A-Za-z0-9_:.]*)="([^"]*)"/g)].map((m) => [m[1], m[2]]))

const SPEC = (): Rec => ({
  $schema: "studio.diagram/v1",
  id: "2.1",
  title: "Arus data mengalir dari pos ke pusat dalam satu lompatan.",
  classification: "TERBATAS",
  sources: ["SUMBER: uji FX-9."],
  width_mm: 166,
  apparatus: "figure",
  family: "layered",
  nodes: [
    { id: "a", label: "Pos", class: { tier: 0 } },
    { id: "b", label: "Pusat Olah", class: { tier: 1, accent: true } },
    { id: "c", label: "Arsip", class: { tier: 1 } },
  ],
  edges: [
    { from: "a", to: "b", kind: "data", label: "arus" },
    { from: "b", to: "c", kind: "data", label: "simpan" },
  ],
})
const labelTag = (svg: string, text: string): Record<string, string> => attrs(new RegExp(`<text\\b[^>]*>${text}</text>`).exec(svg)![0])

describe("FX-9 (1)(2): subject label weight 600, accent outline on the 0.01 mm grid", () => {
  it("the accent node label prints at 600; every other node label stays at 400", () => {
    const svg = buildDiagramSvg(SPEC() as never, { release: false }).svg
    expect(labelTag(svg, "Pusat Olah")["font-weight"]).toBe("600")
    expect(labelTag(svg, "Pos")["font-weight"]).toBe("400")
    expect(labelTag(svg, "Arsip")["font-weight"]).toBe("400")
  })

  it("the bold label sits where a 400 label sits: centred on its node, on its tier's baseline; outline printed 0.72", () => {
    // The full A/B (54 owner corpus specs x 128/166 mm x sync/auto, label weight switched off in a scratch copy) is in
    // rows/fx_9.md: the only byte difference is font-weight. Here the placement rule on one figure.
    const svg = buildDiagramSvg(SPEC() as never, { release: false }).svg
    const t = labelTag(svg, "Pusat Olah")
    const rect = attrs(/<rect\b[^>]*data-node="b"[^>]*\/>/.exec(svg)![0])
    // a node on the sheet edge is drawn half its stroke inside (0.36 mm), so its printed centre is within 0.18 mm of the
    // label x, plus the 0.01 mm print rounding of x and width
    expect(Math.abs(Number(t.x) - (Number(rect.x) + Number(rect.width) / 2))).toBeLessThanOrEqual(0.191)
    expect(t.y).toBe(labelTag(svg, "Arsip").y) // same tier, same baseline as the 400 label beside it
    expect(rect["stroke-width"]).toBe("0.72")
    expect(svg).not.toContain("0.7200000000000001")
  })

  it("ACCENT_NODE_STROKE_MM is 0.72 exactly (1.6 x 0.45, rounded to the 0.01 mm grid)", () => {
    expect(svgMod.ACCENT_NODE_STROKE_MM).toBe(0.72)
    expect(String(svgMod.ACCENT_NODE_STROKE_MM)).toBe("0.72")
  })

  it("nodeLabelWeight: 600 for an accent node whose lines fit semibold; undefined for other nodes and for a line that fits only at 400", () => {
    const nd = (label: string, w: number, accent = true) => ({ spec: { id: "n", label, class: accent ? { accent: true } : {} }, w, h: 19.05 })
    expect(svgMod.nodeLabelWeight(nd("Pusat", 32), ["Pusat"])).toBe(svgMod.SUBJECT_LABEL_WEIGHT)
    expect(svgMod.SUBJECT_LABEL_WEIGHT).toBe(600)
    expect(svgMod.nodeLabelWeight(nd("Pusat", 32, false), ["Pusat"])).toBeUndefined()
    // find a width where the 400 line fits the planner's limit but the semibold line does not
    const { measure } = require("../../vendor/src/lib/studio/engine/chart/core/textfit")
    const { innerWidthMm } = require("../../vendor/src/lib/studio/engine/diagram/fit/text")
    const { role, pt2mm } = require("../../vendor/src/lib/studio/engine/diagram/core/tokens")
    const s = "MMMMMMMMMMMMMMMMMMMM"
    const pt = role("caption").size
    const w400 = measure(s, pt, "struct")
    const w600 = measure(s, pt, "struct", { bold: true })
    expect(w600).toBeGreaterThan(w400)
    const slack = pt2mm(pt) * 1.2 * 0.5
    // inner(w) = w - pad for a box: choose w so that w400 <= inner + slack < w600
    const pad = pt2mm(pt) * 1.2
    const w = (w400 + w600) / 2 - slack + pad
    expect(innerWidthMm("box", w, 19.05) + slack).toBeGreaterThanOrEqual(w400)
    expect(svgMod.nodeLabelWeight(nd(s, w), [s])).toBeUndefined()
  })
})

// ---------------------------------------------------------------- (3) org.shortName, export and preview
const TB = { judul: "Lapis alir pos", nomor: "A-01", revisi: "A", tanggal: "2026-11-24", skala: "tanpa skala", pembuat: "Studio", pemeriksa: "Penyusun", klasifikasi: "INTERNAL" }
const CTX = { glyphs: new Set(), params: {}, classification: "TERBATAS", artifactLabel: "Gambar 2.1" }
const BASE = (): Rec => ({
  family: "layered",
  title: "Arus data mengalir dari pos ke pusat dalam satu lompatan.",
  nodes: [
    { id: "a", label: "Pos", class: { tier: 0 } },
    { id: "b", label: "Pusat", class: { tier: 1 } },
  ],
  edges: [{ from: "a", to: "b", kind: "data", label: "arus" }],
  sheet: { size: "A3", titleBlock: TB },
})
const composed = (): Rec => mapBlock({ type: "diagram", id: "p-fx9", caption: { text: "Arus data pos." }, source: { text: "SUMBER: uji FX-9." }, spec: BASE() } as never, "p-fx9", CTX as never) as Rec
const META = { issueDate: "2026-11-24", tier: "NOTA", rev: "A", classification: "TERBATAS" }

async function exportSvg(content: Rec, tpl: Rec): Promise<string> {
  const job = createDetachedJob(["HTML"])
  const snapshot = { doc: { meta: META }, numbering: { b1: "Gambar 2.1" }, blocks: [{ blockId: "b1", type: "diagram", artifactLabel: "Gambar 2.1", content, address: "2.1.1", unitKey: "2" }] }
  // injected raster stand-in (the page PNG for DOCX goes through the render bridge, which this host does not run)
  const rasterizeSvg = async () => new Uint8Array([1, 2, 3])
  const r = await figs.buildFigures({ snapshot, tpl, tier: "NOTA", job, reader: new InlineSpecReader({}), figureFiles: { svg: true, png: false }, rasterizeSvg } as never)
  expect((job as Rec).errors).toEqual([])
  return ((r as Rec).store.entries()[0]?.[1] as Rec).exportSvg as string
}
async function previewSvg(content: Rec, tpl: Rec): Promise<string> {
  const block = { blockId: "b1", pid: "p-fx9", address: "2.1.1", ordinal: 0, unitKey: "2", type: "diagram", content, textPlain: "", contentSha256: "", artifactLabel: "Gambar 2.1" }
  const document = { doc: { meta: META }, numbering: { b1: "Gambar 2.1" }, blocks: [block] }
  const f = await fig.resolveFigure(block as never)
  return ((await fig.renderResolved(f, tpl as never, { inline: false, withSvg: true, lang: "ID", document, standalone: true })) as Rec).svg as string
}

describe("FX-9 (3): template org.shortName on the framed sheet (FX-6 request)", () => {
  it("templateOrgShortName: the trimmed value; blank, absent or not a string -> undefined (catalogue default)", () => {
    expect(figs.templateOrgShortName({ params: { "org.shortName": " ACME " } } as never)).toBe("ACME")
    expect(figs.templateOrgShortName({ params: { "org.shortName": "  " } } as never)).toBeUndefined()
    expect(figs.templateOrgShortName({ params: {} } as never)).toBeUndefined()
    expect(figs.templateOrgShortName({ params: { "org.shortName": 7 } } as never)).toBeUndefined()
    expect(figs.templateOrgShortName(undefined)).toBeUndefined()
  })

  it("a non-GSP template: export and standalone preview print its owner, byte-identical (WS-2)", async () => {
    const content = composed()
    const tpl = { params: { "org.shortName": "ACME" } }
    const out = await exportSvg(content, tpl)
    const pre = await previewSvg(content, tpl)
    expect(out).toMatch(/data-field="owner">ACME<\/text>/)
    expect(out).not.toMatch(/data-field="owner">GSP<\/text>/)
    expect(pre).toBe(out)
  })

  it("no org.shortName in the template: both print the catalogue default GSP, byte-identical", async () => {
    const content = composed()
    const out = await exportSvg(content, { params: {} })
    expect(out).toMatch(/data-field="owner">GSP<\/text>/)
    expect(await previewSvg(content, { params: {} })).toBe(out)
  })
})
