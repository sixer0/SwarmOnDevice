// Swarm 1.3.7 row WS-1 (controller decision C62; spec F section 11, F9; OQ-6, OQ-7/U7).
// The F9 framed-sheet builders (rows 73, 90, 99) wired into the stand-alone figure export:
// (a) a spec with `sheet` A3 exported stand-alone is the framed sheet: frame + zone grid, title strip and block, the
//     figure (with its U5 bands) nested unchanged in the drawing area;
// (b) A1 with a register panel;
// (c) zero overlap between the placed figure, the title strip, the title block and the register panel;
// (d) a document render (page figure) ignores the sheet and reports SHEET_IN_DOCUMENT (REPORT);
// (e) judul over 25 characters is refused (schema and builder), 25 is accepted;
// (f) a spec shaped like the owner's sample Gambar 21.5 (A3, title block, node register) renders.
import { describe, expect, it } from "bun:test"
import { useStudioEnv } from "../ported/_env"

useStudioEnv()
const { mapBlock } = await import("../../vendor/src/lib/studio/services/compose/blocks")
const figs = await import("../../vendor/src/lib/studio/services/render/figures")
const { framedSheetSvg, sheetFigureOf, documentSheetNotice, standaloneDiagramSpec } = await import("../../vendor/src/lib/studio/services/render/standalone")
const { InlineSpecReader, createDetachedJob } = await import("../../vendor/src/lib/studio/services/render/pure/job")
const { buildDiagramSvgAuto } = await import("../../vendor/src/lib/studio/engine/diagram/elk")
const { validateAgainst } = await import("../../vendor/src/lib/studio/services/ingest/validate")
const { SHEET_TEXT_MIN_MM } = await import("../../vendor/src/lib/studio/engine/diagram/sheet/frame")

type Rec = Record<string, any>
type Rect = { x: number; y: number; width: number; height: number }

const TITLE = "Arus data mengalir dari pos ke pusat dalam satu lompatan."
const BASE = (): Rec => ({
  family: "layered",
  title: TITLE,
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
const REGISTER = {
  columns: ["ID", "LABEL PENUH"],
  rows: [["a", "Pos pengamatan lapangan"], ["b", "Pusat olah data"], ["c", "Arsip jangka panjang"]],
  source: "Register node Lampiran G",
}
const CTX = { glyphs: new Set(), params: {}, classification: "TERBATAS", artifactLabel: "Gambar 2.1" }
const composed = (spec: Rec): Rec =>
  mapBlock({ type: "diagram", id: "p-ws1", caption: { text: "Arus data pos." }, source: { text: "SUMBER: uji WS-1." }, spec } as never, "p-ws1", CTX as never) as Rec

async function build(content: Rec, figureFiles?: { svg: boolean; png: boolean }, tier = "NOTA") {
  const job = createDetachedJob(["HTML"])
  const snapshot = {
    doc: { meta: { issueDate: "2026-11-24", tier, rev: "A", classification: "TERBATAS" } },
    numbering: { b1: "Gambar 2.1" },
    blocks: [{ blockId: "b1", type: "diagram", artifactLabel: "Gambar 2.1", content, address: "2.1.1", unitKey: "2" }],
  }
  const r = await figs.buildFigures({ snapshot, tpl: { params: {} }, tier, job, reader: new InlineSpecReader({}), figureFiles, rasterizeSvg: async () => new Uint8Array([1]) } as never)
  return { r: r as Rec, job: job as Rec, entry: (r.store.entries()[0]?.[1] ?? {}) as Rec }
}

/** The engine's stand-alone figure of a composed block (what the sheet wraps). */
async function soloFigure(content: Rec) {
  const solo = standaloneDiagramSpec(content.spec as never, { artifactLabel: "Gambar 2.1", content } as never)
  return { solo, fig: await buildDiagramSvgAuto(solo, { release: false }) }
}

/** Schema issues of the spec as a stored studio.diagram/v1 figure (the v1 envelope fields added, as in row 31). */
const v1Issues = (spec: Rec): Rec[] =>
  validateAgainst("studio.diagram/v1", { $schema: "studio.diagram/v1", id: "Gambar 2.1", classification: "INTERNAL", width_mm: 128, sources: ["Uji WS-1"], ...spec }) as Rec[]

const EPS = 1e-6
const disjoint = (a: Rect, b: Rect): boolean =>
  a.x + a.width <= b.x + EPS || b.x + b.width <= a.x + EPS || a.y + a.height <= b.y + EPS || b.y + b.height <= a.y + EPS
const inside = (a: Rect, b: Rect): boolean =>
  a.x >= b.x - EPS && a.y >= b.y - EPS && a.x + a.width <= b.x + b.width + EPS && a.y + a.height <= b.y + b.height + EPS
const textOf = (svg: string): string => svg.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ")

function assertNoOverlap(f: Rec) {
  const p = f.placement as Rect
  const parts: Rect[] = [f.titleBlock.strip, f.titleBlock.block, ...(f.register ? [f.register.panel] : [])]
  for (const q of parts) expect(disjoint(p, q)).toBe(true)
  // the figure sits inside the drawing area (already narrowed by the register), which is inside the frame
  expect(inside(p, f.frame.drawingArea)).toBe(true)
  expect(inside(f.frame.drawingArea, f.frame.frame)).toBe(true)
  // register panel clear of the title block and strip
  if (f.register) {
    expect(disjoint(f.register.panel, f.titleBlock.block)).toBe(true)
    expect(disjoint(f.register.panel, f.titleBlock.strip)).toBe(true)
    expect(inside(f.register.panel, f.frame.frame)).toBe(true)
  }
}

describe("WS-1: framed A3/A1 sheet on the stand-alone export (F9)", () => {
  it("A3 with title block: the exported SVG is the framed sheet around the unchanged figure", async () => {
    const block = composed({ ...BASE(), sheet: { size: "A3", titleBlock: TB } })
    expect(block.spec.sheet).toEqual({ size: "A3", titleBlock: TB })
    const { entry, job, r } = await build(block, { svg: true, png: false })
    expect(job.errors).toEqual([])
    const out = entry.exportSvg as string
    expect(out).toContain('viewBox="0 0 420.00 297.00"')
    expect(out).toContain('width="420.00mm"')
    expect(out).toContain('data-sheet="frame"')
    expect(out).toContain('data-sheet="title-block"')
    expect(out).toContain('data-sheet="drawing"')
    expect(out).not.toContain('data-sheet="register"')
    const t = textOf(out)
    for (const v of ["JUDUL", "Lapis alir pos", "A-01", "tanpa skala", "INTERNAL", "GAMBAR 2.1", "Arus data mengalir", "SUMBER", "KETERANGAN"]) expect(t).toContain(v)
    // every title-block field was given: no SHEET_FIELD_MISSING for the eight fields; FX-6: owner and sheet now have
    // their fallbacks (org.shortName, 1/1), so the register strip reads "GSP · A-01 ... LEMBAR 1 DARI 1" in Indonesian
    const missing = (r.extra as Rec[]).filter((x) => x.checkId === "SHEET_FIELD_MISSING")
    for (const m of missing) expect(m.status).toBe("REPORT")
    expect(missing.every((m) => /OWNER|SHEET|owner|sheet|lembar|pemilik/i.test(m.detail))).toBe(true)
    expect(missing.filter((m) => /'(owner|sheet)'/.test(m.detail))).toEqual([])
    for (const v of ["GSP", "LEMBAR", "1 DARI 1", "TANGGAL TERBIT"]) expect(t).toContain(v)
    for (const v of [">OWNER<", ">SHEET<", ">DWG NO.<", ">TITLE<", ">SCALE<", ">CLASS<"]) expect(out).not.toContain(v)
    // the page figure is still the plain page SVG
    expect(entry.svg).not.toContain("data-sheet")
  })

  it("A3: the figure body is nested byte for byte (U5 bands kept inside the figure) and never overlaps the title block", async () => {
    const block = composed({ ...BASE(), sheet: { size: "A3", titleBlock: TB } })
    const { solo, fig } = await soloFigure(block)
    const f = framedSheetSvg(solo.sheet!, fig, { meta: { number: "2.1" }, tier: "NOTA" })
    const body = sheetFigureOf(fig).body
    expect(body.length).toBeGreaterThan(100)
    expect(f.svg).toContain(body)
    expect(f.placement.scale).toBeLessThanOrEqual(1.414 + EPS)
    expect(sheetFigureOf(fig).minTextMm * f.placement.scale).toBeGreaterThanOrEqual(SHEET_TEXT_MIN_MM.A3 - EPS)
    assertNoOverlap(f)
    expect(f.register).toBeUndefined()
  })

  it("A1 with register: panel rows equal sheet.register.rows, no overlap, A1 paper", async () => {
    const block = composed({ ...BASE(), sheet: { size: "A1", titleBlock: TB, register: REGISTER } })
    const { entry, job } = await build(block, { svg: true, png: true })
    expect(job.errors).toEqual([])
    expect(entry.exportSvg).toContain('viewBox="0 0 841.00 594.00"')
    expect(entry.exportSvg).toContain('data-sheet="register"')
    const t = textOf(entry.exportSvg)
    for (const v of ["REGISTER", "Pos pengamatan lapangan", "Arsip jangka panjang", "Register node Lampiran G"]) expect(t).toContain(v)

    const { solo, fig } = await soloFigure(block)
    const f = framedSheetSvg(solo.sheet!, fig, { meta: { number: "2.1" } })
    expect(f.widthMm).toBe(841)
    expect(f.heightMm).toBe(594)
    expect(f.register!.rows).toEqual(REGISTER.rows)
    expect(f.placement.scale).toBeLessThanOrEqual(2.0 + EPS)
    expect(sheetFigureOf(fig).minTextMm * f.placement.scale).toBeGreaterThanOrEqual(SHEET_TEXT_MIN_MM.A1 - EPS)
    assertNoOverlap(f)
    // the register narrows the drawing area: the figure stays left of the panel
    expect(f.placement.x + f.placement.width).toBeLessThanOrEqual(f.register!.panel.x + EPS)
  })

  it("A3 with register: no overlap either", async () => {
    const block = composed({ ...BASE(), sheet: { size: "A3", titleBlock: TB, register: REGISTER } })
    const { solo, fig } = await soloFigure(block)
    assertNoOverlap(framedSheetSvg(solo.sheet!, fig, { meta: { number: "2.1" } }))
  })

  it("document render ignores the sheet with the SHEET_IN_DOCUMENT REPORT notice", async () => {
    const block = composed({ ...BASE(), sheet: { size: "A3", titleBlock: TB } })
    const { entry, r, job } = await build(block)
    expect(job.errors).toEqual([])
    expect(entry.exportSvg).toBeUndefined()
    expect(entry.svg).not.toContain("data-sheet")
    expect(entry.svg).not.toContain("JUDUL")
    const n = (r.extra as Rec[]).filter((x) => x.checkId === "SHEET_IN_DOCUMENT")
    expect(n.length).toBe(1)
    expect(n[0]!.status).toBe("REPORT")
    expect(n[0]!.address).toBe("2.1.1")
    expect(n[0]!.detail).toContain("diabaikan di dalam dokumen")
    // same page figure as the spec without a sheet
    const plain = await build(composed(BASE()))
    expect(entry.svg).toBe(plain.entry.svg)
    expect((plain.r.extra as Rec[]).some((x) => x.checkId === "SHEET_IN_DOCUMENT")).toBe(false)
    expect(documentSheetNotice({})).toBeNull()
    expect(documentSheetNotice({ sheet: { size: "A1" } })!.code).toBe("SHEET_IN_DOCUMENT")
  })

  it("a spec without sheet exports the plain stand-alone figure (unchanged from row 71)", async () => {
    const { entry } = await build(composed(BASE()), { svg: true, png: false })
    expect(entry.exportSvg).not.toContain("data-sheet")
    expect(entry.exportSvg).toContain('width="128.0mm"')
  })

  it("judul over 25 characters is refused (schema and builder); 25 is accepted", async () => {
    const at = (judul: string) => ({ ...BASE(), sheet: { size: "A3", titleBlock: { judul } } })
    expect(v1Issues(at("j".repeat(25)))).toEqual([])
    const refused = v1Issues(at("j".repeat(26)))
    expect(refused.length).toBeGreaterThan(0)
    expect(refused.some((x) => String(x.pointer).includes("/sheet/titleBlock/judul"))).toBe(true)

    const ok = composed(at("Keluarga A lapis alir 123"))
    const { solo, fig } = await soloFigure(ok)
    expect(() => framedSheetSvg(solo.sheet!, fig)).not.toThrow()
    const long = { ...solo.sheet!, titleBlock: { judul: "Keluarga A lapis alir 1234" } }
    expect(() => framedSheetSvg(long, fig)).toThrow(/maks\. 25/)
    try {
      framedSheetSvg(long, fig)
    } catch (e) {
      expect((e as Rec).code).toBe("SCHEMA_INVALID")
    }
    // through the export path (a caller that skipped the schema): no file, a named job error
    const block = composed(at("j".repeat(25)))
    block.spec.sheet.titleBlock.judul = "j".repeat(26)
    const { entry, job } = await build(block, { svg: true, png: false })
    expect(entry.exportSvg).toBeUndefined()
    expect(typeof entry.exportRefused).toBe("string")
    expect(job.errors.length).toBe(1)
    expect(job.errors[0].code).toBe("SCHEMA_INVALID")
    expect(job.errors[0].message).toContain("stand-alone export failed")
  })

  it("a missing title-block field is reported; FAIL at TERBIT for the P10-12 fields", async () => {
    const block = composed({ ...BASE(), sheet: { size: "A3", titleBlock: { judul: "Lapis alir pos" } } })
    const nota = await build(block, { svg: true, png: false }, "NOTA")
    const nm = (nota.r.extra as Rec[]).filter((x) => x.checkId === "SHEET_FIELD_MISSING")
    expect(nm.length).toBeGreaterThan(0)
    expect(nm.every((x) => x.status === "REPORT")).toBe(true)
    // nomor, revisi, tanggal and klasifikasi fall back to the figure number and document metadata: not missing
    for (const k of ["NOMOR", "REVISI", "TANGGAL", "KLASIFIKASI"]) expect(nm.some((x) => x.detail.includes(k))).toBe(false)
    const terbit = await build(composed({ ...BASE(), sheet: { size: "A3", titleBlock: { judul: "Lapis alir pos" } } }), { svg: true, png: false }, "TERBIT")
    expect((terbit.r.extra as Rec[]).some((x) => x.checkId === "SHEET_FIELD_MISSING" && x.status === "FAIL")).toBe(true)
    expect(textOf(nota.entry.exportSvg)).toContain("2.1")
  })

  it("a sample-21.5-like sheet renders (A3, title block, node register, 15-node layered figure)", async () => {
    const lanes = [
      ["s1", "s2", "s3", "s4"],
      ["c1", "c2", "c3", "c4"],
      ["b1", "b2", "b3"],
      ["m1", "m2", "m3", "m4"],
    ]
    const label: Record<string, string> = {
      s1: "Umpan 1", s2: "Umpan 2", s3: "Umpan 3", s4: "Umpan 4",
      c1: "Kolektor 1", c2: "Kolektor 2", c3: "Kolektor 3", c4: "Kolektor 4",
      b1: "Pita B1", b2: "Pita B3", b3: "Pita B5",
      m1: "Layar 1", m2: "Layar 2", m3: "Layar 3", m4: "Layar 4",
    }
    const nodes = lanes.flatMap((ids, tier) => ids.map((id) => ({ id, label: label[id]!, class: { tier } })))
    const edges = [
      ...[1, 2, 3, 4].map((n) => ({ from: `s${n}`, to: `c${n}`, kind: "data", label: "umpan" })),
      ...[1, 2, 3, 4].map((n) => ({ from: `c${n}`, to: "b1", kind: "data", label: "kumpul" })),
      { from: "b1", to: "b2", kind: "data", label: "turun" },
      { from: "b2", to: "b3", kind: "data", label: "turun" },
      ...[1, 2, 3, 4].map((n) => ({ from: "b3", to: `m${n}`, kind: "data", label: "layani" })),
    ]
    const spec = {
      family: "layered",
      title: "Keluarga A: empat umpan lewat empat kolektor ke B1, turun ke B5, melayani layar.",
      notes: ["Sub-pita dan label pendek DITURUNKAN penyusun; label penuh di register kanan."],
      nodes,
      edges,
      sheet: {
        size: "A3",
        titleBlock: { judul: "Keluarga A lapis alir", nomor: "A-01", revisi: "Rev A", tanggal: "2026-11-14", skala: "tanpa skala", pembuat: "Penyusun Bab 21", pemeriksa: "Penelaah", klasifikasi: "INTERNAL GSP" },
        register: {
          columns: ["ID", "LABEL PENUH"],
          rows: nodes.map((n) => [n.id, `${n.label} keluarga A`]),
          source: "INDEKS-GRAF.json lewat Model ADINT Pita",
        },
      },
    }
    expect(v1Issues(spec)).toEqual([])
    const block = composed(spec)
    const { entry, job, r } = await build(block, { svg: true, png: true })
    expect(job.errors).toEqual([])
    expect(entry.exportSvg).toContain('data-sheet-size="A3"')
    const t = textOf(entry.exportSvg)
    for (const v of ["Keluarga A lapis alir", "INTERNAL GSP", "REGISTER", "Layar 4 keluarga A", "INDEKS-GRAF.json"]) expect(t).toContain(v)
    expect((r.extra as Rec[]).some((x) => x.checkId === "SHEET_IN_DOCUMENT")).toBe(true)
    const { solo, fig } = await soloFigure(block)
    const f = framedSheetSvg(solo.sheet!, fig, { meta: { number: "2.1" } })
    expect(f.register!.rows.length).toBe(15)
    assertNoOverlap(f)
    expect(sheetFigureOf(fig).minTextMm * f.placement.scale).toBeGreaterThanOrEqual(SHEET_TEXT_MIN_MM.A3 - EPS)
  })

  it("deterministic: the same input gives the same sheet bytes", async () => {
    const block = composed({ ...BASE(), sheet: { size: "A3", titleBlock: TB, register: REGISTER } })
    const { solo, fig } = await soloFigure(block)
    expect(framedSheetSvg(solo.sheet!, fig).svg).toBe(framedSheetSvg(solo.sheet!, fig).svg)
  })
})
