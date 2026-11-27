// Swarm 1.3.7 row 71 (spec F section 7, F5; the owner's "title never appears" complaint).
// (a) an exported figure file of a document diagram is the stand-alone figure: GAMBAR <n.m> + title, the notes, the
//     KETERANGAN key and SUMBER are inside the SVG; the page SVG (HTML/DOCX) keeps apparatus "page";
// (b) the exported PNG is rasterised from that same stand-alone SVG (300 dpi, placed width);
// (c) internal compose signals (titleSource, unnumbered, keyRowOnPage) never reach the stand-alone spec or a file;
// (d) an authored spec.title is the printed title (F4); a caption-derived one yields to the caption;
// (e) no figure files requested = no extra build; a refused stand-alone figure writes no file (never the page SVG);
// (f) PREVIEW_ISSUE_CLASS: KEY_LAYOUT, DATUM-40, DATUM-41 are notices;
// (g) artefact-reference key rows carry keyEntries (request row 84).
import { describe, expect, it } from "bun:test"
import { useStudioEnv } from "../ported/_env"

useStudioEnv()
const { mapBlock } = await import("../../vendor/src/lib/studio/services/compose/blocks")
const figs = await import("../../vendor/src/lib/studio/services/render/figures")
const { standaloneDiagramSpec, STANDALONE_STRIPPED_SIGNALS } = await import("../../vendor/src/lib/studio/services/render/standalone")
const { collectFigureFiles } = await import("../../vendor/src/lib/studio/services/render/pure/render")
const { figureStoreFromMap } = await import("../../vendor/src/lib/studio/engine/docx/figures/store")
const { InlineSpecReader, createDetachedJob } = await import("../../vendor/src/lib/studio/services/render/pure/job")
const route = await import("../../src/mcp-host/local-api/routes/figure-preview-figure")

type Rec = Record<string, any>
const TITLE = "Arus data mengalir dari pos ke pusat dalam satu lompatan."
const SPEC = (title?: string): Rec => ({
  family: "layered",
  ...(title ? { title } : {}),
  notes: ["ASUMSI: jaringan pos sudah terpasang."],
  // string rows (1.3.6 form); the object form and the auto key are rows 86/87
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
const CTX = { glyphs: new Set(), params: {}, classification: "TERBATAS", artifactLabel: "Gambar 2.1" }
const composed = (title?: string): Rec =>
  mapBlock({ type: "diagram", id: "p-row71", caption: { text: "Arus data pos." }, source: { text: "SUMBER: uji row 71." }, spec: SPEC(title) } as never, "p-row71", CTX as never) as Rec

const rasterCalls: string[] = []
const fakeRaster = async (svg: string): Promise<Uint8Array> => {
  rasterCalls.push(svg)
  return new TextEncoder().encode(`PNG:${rasterCalls.length}`)
}

async function build(content: Rec, figureFiles?: { svg: boolean; png: boolean }) {
  rasterCalls.length = 0
  const job = createDetachedJob(["HTML"])
  const snapshot = { doc: { meta: { issueDate: "2026-11-23", tier: "NOTA" } }, numbering: { b1: "Gambar 2.1" }, blocks: [{ blockId: "b1", type: "diagram", artifactLabel: "Gambar 2.1", content, address: "2.1.1", unitKey: "2" }] }
  const r = await figs.buildFigures({ snapshot, tpl: { params: {} }, tier: "NOTA", job, reader: new InlineSpecReader({}), figureFiles, rasterizeSvg: fakeRaster } as never)
  return { r, job: job as Rec, snapshot, entry: (r.store.entries()[0]?.[1] ?? {}) as Rec }
}

const textOf = (svg: string): string => svg.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

describe("row 71: exported figure files carry title, notes, key and SUMBER (F5)", () => {
  it("the exported SVG holds GAMBAR 2.1 + title, CATATAN, KETERANGAN and SUMBER; the page SVG does not", async () => {
    const { entry, job } = await build(composed(TITLE), { svg: true, png: true })
    expect(job.errors).toEqual([])
    const out = textOf(entry.exportSvg)
    expect(out).toContain("GAMBAR 2.1")
    expect(out).toContain("Arus data mengalir dari pos ke pusat")
    expect(out).toContain("KETERANGAN")
    expect(out).toContain("arus data")
    expect(out).toContain("SUMBER")
    expect(out).toContain("jaringan pos sudah terpasang")
    // the page figure (HTML/DOCX) still prints its apparatus on the page, not in the SVG
    expect(textOf(entry.svg)).not.toContain("GAMBAR 2.1")
    expect(textOf(entry.svg)).not.toContain("SUMBER")
    expect(textOf(entry.svg)).not.toContain("KETERANGAN") // the page prints the key row (keyRowOnPage)
  })

  it("the exported PNG is rasterised from the stand-alone SVG", async () => {
    const { entry } = await build(composed(TITLE), { svg: true, png: true })
    expect(rasterCalls.length).toBe(2)
    expect(rasterCalls[0]).toBe(entry.svg)
    expect(rasterCalls[1]).toBe(entry.exportSvg)
    expect(new TextDecoder().decode(entry.exportPng)).toBe("PNG:2")
    expect(new TextDecoder().decode(entry.png)).toBe("PNG:1")
  })

  it("an SVG-only request keeps the stand-alone SVG and does not rasterise it", async () => {
    const { entry } = await build(composed(TITLE), { svg: true, png: false })
    expect(typeof entry.exportSvg).toBe("string")
    expect(entry.exportPng).toBeUndefined()
    expect(rasterCalls.length).toBe(1)
  })

  it("no figure files requested: no stand-alone build", async () => {
    const { entry } = await build(composed(TITLE))
    expect(entry.exportSvg).toBeUndefined()
    expect(rasterCalls.length).toBe(1)
  })

  it("internal signals never reach the stand-alone spec or the exported file", async () => {
    const block = composed() // no authored title -> titleSource: "caption"
    expect(block.spec.titleSource).toBe("caption")
    const solo = standaloneDiagramSpec({ ...block.spec, keyRowOnPage: true, unnumbered: false } as never, { artifactLabel: "Gambar 2.1", content: block } as never) as Rec
    for (const k of STANDALONE_STRIPPED_SIGNALS) expect(k in solo).toBe(false)
    const { entry } = await build(block, { svg: true, png: false })
    for (const k of ["titleSource", "unnumbered", "keyRowOnPage", "0.0-tanpa-nomor", "Gambar 0.0"]) expect(entry.exportSvg).not.toContain(k)
  })

  it("an authored title is printed (F4); a caption-derived title yields to the caption", () => {
    const authored = composed(TITLE)
    expect(standaloneDiagramSpec(authored.spec as never, { artifactLabel: "Gambar 2.1", content: authored } as never).title).toBe(TITLE)
    const derived = composed()
    expect(standaloneDiagramSpec(derived.spec as never, { artifactLabel: "Gambar 2.1", content: derived } as never).title).toBe("Arus data pos.")
  })

  it("an unnumbered spec is refused by the stand-alone builder before its id is read", () => {
    const block = composed(TITLE)
    expect(() => standaloneDiagramSpec({ ...block.spec, unnumbered: true } as never, { artifactLabel: "Gambar 2.1", content: block } as never)).toThrow(/nomor gambar/)
  })

  it("collectFigureFiles writes the stand-alone bytes, and nothing for a refused stand-alone figure", () => {
    const snapshot = { numbering: { b1: "Gambar 2.1", b2: "Gambar 2.2" }, blocks: [
      { blockId: "b1", type: "diagram", artifactLabel: "Gambar 2.1", content: { caption: { inline: [{ t: "Satu" }] } } },
      { blockId: "b2", type: "diagram", artifactLabel: "Gambar 2.2", content: { caption: { inline: [{ t: "Dua" }] } } },
    ] }
    const png = new Uint8Array([1])
    const xpng = new Uint8Array([2, 2])
    const store = figureStoreFromMap(new Map<string, any>([
      ["Gambar 2.1", { svg: "<svg>page</svg>", png, widthMm: 128, heightMm: 50, exportSvg: "<svg>solo</svg>", exportPng: xpng }],
      ["Gambar 2.2", { svg: "<svg>page2</svg>", png, widthMm: 128, heightMm: 50, exportRefused: "refused" }],
    ]))
    const files: Rec[] = []
    const job = createDetachedJob(["SVG", "PNG"])
    collectFigureFiles(job as never, snapshot as never, { store } as never, new Set(["SVG", "PNG"]) as never, files as never)
    expect(files.map((f) => [f.format, f.figureLabel])).toEqual([["SVG", "Gambar 2.1"], ["PNG", "Gambar 2.1"]])
    expect(files[0].data).toBe("<svg>solo</svg>")
    expect(files[1].data).toBe(xpng)
    expect(files[1].bytes).toBe(2)
  })

  it("PREVIEW_ISSUE_CLASS: KEY_LAYOUT, DATUM-40 and DATUM-41 are notices (a FAIL stays a defect)", () => {
    for (const c of ["KEY_LAYOUT", "DATUM-40", "DATUM-41"]) {
      expect(route.PREVIEW_ISSUE_CLASS[c]).toBe("notice")
      expect(route.previewIssueClass(c, "REPORT")).toBe("notice")
    }
    expect(route.previewIssueClass("DATUM-40", "FAIL")).toBe("defect")
    // one builder: the route re-exports the vendor builder
    expect(route.standaloneDiagramSpec).toBe(standaloneDiagramSpec)
  })

  it("an artefact-reference block whose legend is the key also carries keyEntries (request row 84)", () => {
    // the artefact's own spec (no compose signals): its legend rows are the key of the block
    const spec = { ...composed(TITLE).spec }
    for (const k of STANDALONE_STRIPPED_SIGNALS) delete spec[k]
    const content: Rec = { spec: { artifactId: "a1" } }
    const out = figs.diagramSpecForBlock(spec as never, content) as Rec
    expect(content.keyRow).toBeDefined()
    expect(out.keyRowOnPage).toBe(true)
    expect(Array.isArray(content.keyEntries)).toBe(true)
    expect(content.keyEntries.length).toBeGreaterThan(0)
    for (const e of content.keyEntries) expect(Object.keys(e).sort()).toEqual(["label", "sample", "symbol"])
    // an authored keyEntries on the block is never overwritten
    const kept: Rec = { spec: { artifactId: "a1" }, keyEntries: [] }
    figs.diagramSpecForBlock(spec as never, kept)
    expect(kept.keyEntries).toEqual([])
  })

  // Closed by row 86 (svg.ts draws each reserved band in its `<g data-band>` group; row 69 reserved them).
  it("the exported SVG holds the data-band groups title, notes, key and source (row 69 contract)", async () => {
    const { entry, job } = await build(composed(TITLE), { svg: true, png: false })
    expect(job.errors).toEqual([])
    const groups = [...String(entry.exportSvg).matchAll(/<g data-band="(\w+)">([\s\S]*?)<\/g>/g)]
    const byBand = new Map(groups.map((g) => [g[1], textOf(g[2])]))
    for (const band of ["title", "notes", "key", "source"]) expect(byBand.has(band)).toBe(true)
    expect(byBand.get("title")).toContain("GAMBAR 2.1")
    expect(byBand.get("notes")).toContain("jaringan pos sudah terpasang")
    expect(byBand.get("key")).toContain("KETERANGAN")
    expect(byBand.get("source")).toContain("SUMBER")
    // the page SVG (HTML/DOCX) prints title, key and source on the page: no title or source band inside it
    expect(String(entry.svg)).not.toContain('data-band="title"')
    expect(String(entry.svg)).not.toContain('data-band="source"')
  })
})
