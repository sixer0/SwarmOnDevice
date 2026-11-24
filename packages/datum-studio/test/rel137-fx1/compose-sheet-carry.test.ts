// Swarm 1.3.7 FX-1 (controller decision C61 item 5; SF 11, F9). Compose (`services/compose/blocks.ts` diagramSpec)
// carries the DiagramSpecV2 `sheet` (size, title block, register) unchanged into the composed studio.diagram/v1 spec,
// as adapt-v1 does (row 31b), so the framed sheet builders (rows 73/90/99) receive it. A spec without `sheet` composes
// with no `sheet` key, as before.
import { describe, expect, it } from "bun:test"
import { useStudioEnv } from "../ported/_env"

useStudioEnv()
const { diagramSpec, mapBlock } = await import("../../vendor/src/lib/studio/services/compose/blocks")
const { schemaUrl, studioValidator } = await import("../../vendor/src/lib/studio/services/ingest/validate")

type Rec = Record<string, any>
const SPEC = { family: "flow", nodes: [{ id: "a", label: "A", class: {} }, { id: "b", label: "B", class: {} }], edges: [{ from: "a", to: "b" }] }
const SHEET = {
  size: "A3",
  titleBlock: { judul: "Arus data pos", nomor: "GSP-DWG-001", revisi: "A", tanggal: "2026-11-24", skala: "NTS", pembuat: "Tim", pemeriksa: "QA", klasifikasi: "TERBATAS" },
  register: { columns: ["No", "Uraian"], rows: [["1", "Pos"], ["2", "Pusat"]], source: "SUMBER: uji FX-1." },
}
const CTX: Rec = { glyphs: new Set(), params: {}, classification: "TERBATAS", artifactLabel: "Gambar 1.1" }
const block = (spec: Rec): Rec => ({ type: "diagram", id: "p-fx1", caption: { text: "Arus data pos" }, source: { text: "SUMBER: uji FX-1." }, spec })

describe("FX-1: compose carries the v2 sheet", () => {
  it("the test sheet is a valid DiagramSpecV2 sheet (studio.diagram/v1 accepts it)", () => {
    const v = studioValidator(schemaUrl("studio.diagram/v1"))
    const doc = { $schema: "studio.diagram/v1", family: "flow", id: "1.1", title: "t", classification: "TERBATAS", width_mm: 166, sources: ["s"], nodes: SPEC.nodes, sheet: SHEET }
    expect(v(doc)).toBe(true)
  })

  it("diagramSpec keeps the sheet unchanged (size, title block, register)", () => {
    const out = diagramSpec({ ...SPEC, sheet: SHEET } as never, "Arus data pos", "SUMBER: uji.", 128, CTX as never) as Rec
    expect(out.sheet).toEqual(SHEET)
  })

  it("a size-only sheet is kept as is", () => {
    const out = diagramSpec({ ...SPEC, sheet: { size: "A1" } } as never, "Arus data pos", "SUMBER: uji.", 128, CTX as never) as Rec
    expect(out.sheet).toEqual({ size: "A1" })
  })

  it("through the block path (mapBlock) the composed spec keeps the sheet", () => {
    const b = mapBlock(block({ ...SPEC, sheet: SHEET }) as never, "p-fx1", CTX as never) as Rec
    expect(b.spec.sheet).toEqual(SHEET)
  })

  it("no sheet in, no sheet key out (unchanged for specs without sheet)", () => {
    const out = diagramSpec(SPEC as never, "Arus data pos", "SUMBER: uji.", 128, CTX as never) as Rec
    expect("sheet" in out).toBe(false)
    const b = mapBlock(block(SPEC) as never, "p-fx1", CTX as never) as Rec
    expect("sheet" in b.spec).toBe(false)
  })
})
