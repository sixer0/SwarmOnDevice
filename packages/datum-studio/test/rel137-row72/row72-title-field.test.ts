// Swarm 1.3.7 row 72 (spec F section 6.2, F4; compose half of section 8, F6, coordinated with row 88).
// (a) an authored DiagramSpecV2 `title` is kept verbatim as the composed v1 title, with no titleSource mark;
// (b) an absent title takes the caption text and is marked with the internal signal `titleSource: "caption"`;
// (c) the mark is internal: the closed v1 schema refuses it on agent input;
// (d) "Gambar 0.0" is never produced: an unnumbered block takes the P1-valid internal placeholder
//     UNNUMBERED_FIGURE_ID and `unnumbered: true` (row 72b, decision C23). The render refusal (DATUM-30) is row 88's.
import { describe, expect, it } from "bun:test"
import { useStudioEnv } from "../ported/_env"

useStudioEnv()
const { diagramSpec, mapBlock, UNNUMBERED_FIGURE_ID } = await import("../../vendor/src/lib/studio/services/compose/blocks")
const { validateSpec } = await import("../../vendor/src/lib/studio/engine/diagram/core/spec")
const { buildDiagramSvg } = await import("../../vendor/src/lib/studio/engine/diagram/build")
const { schemaUrl, studioValidator } = await import("../../vendor/src/lib/studio/services/ingest/validate")

type Rec = Record<string, any>
const SPEC = { family: "flow", nodes: [{ id: "a", label: "A", class: {} }, { id: "b", label: "B", class: {} }], edges: [{ from: "a", to: "b" }] }
const CTX = (label?: string): Rec => ({ glyphs: new Set(), params: {}, classification: "TERBATAS", ...(label ? { artifactLabel: label } : {}) })
const TITLE = "Arus data mengalir dari pos ke pusat dalam satu lompatan."
const block = (spec: Rec): Rec => ({
  type: "diagram",
  id: "p-row72",
  caption: { text: "Arus data pos" },
  source: { text: "SUMBER: uji row 72." },
  spec,
})

describe("row 72: title is an official spec field (SF 6.2)", () => {
  it("an authored title is kept verbatim and carries no titleSource mark", () => {
    const out = diagramSpec({ ...SPEC, title: TITLE } as never, "Arus data pos", "SUMBER: uji.", 128, CTX("Gambar 1.1") as never) as Rec
    expect(out.title).toBe(TITLE)
    expect("titleSource" in out).toBe(false)
    expect(out.id).toBe("Gambar 1.1")
    expect("unnumbered" in out).toBe(false)
  })

  it("an absent title takes the caption text and is marked titleSource caption", () => {
    const out = diagramSpec(SPEC as never, "Arus data pos", "SUMBER: uji.", 128, CTX("Gambar 1.1") as never) as Rec
    expect(out.title).toBe("Arus data pos")
    expect(out.titleSource).toBe("caption")
  })

  it("a whitespace-only title counts as absent", () => {
    const out = diagramSpec({ ...SPEC, title: "   " } as never, "Arus data pos", "SUMBER: uji.", 128, CTX("Gambar 1.1") as never) as Rec
    expect(out.title).toBe("Arus data pos")
    expect(out.titleSource).toBe("caption")
  })

  it("through the block path (mapBlock): authored title kept, absent title marked", () => {
    const a = mapBlock(block({ ...SPEC, title: TITLE }) as never, "p-row72", CTX("Gambar 2.3") as never) as Rec
    expect(a.spec.title).toBe(TITLE)
    expect("titleSource" in a.spec).toBe(false)
    const b = mapBlock(block(SPEC) as never, "p-row72", CTX("Gambar 2.3") as never) as Rec
    expect(b.spec.title).toBe("Arus data pos")
    expect(b.spec.titleSource).toBe("caption")
  })

  it("titleSource is not an agent field: studio.diagram/v1 refuses it", () => {
    const v = studioValidator(schemaUrl("studio.diagram/v1"))
    const base = { $schema: "studio.diagram/v1", family: "flow", id: "1.1", title: TITLE, classification: "TERBATAS", width_mm: 166, sources: ["sumber"], nodes: [{ id: "a", label: "A", class: {} }] }
    expect(v(base)).toBe(true)
    expect(v({ ...base, titleSource: "caption" })).toBe(false)
  })
})

describe("row 72 / row 72b / row 88: no \"Gambar 0.0\" fallback (SF 8, C23)", () => {
  it("an unnumbered block takes the P1-valid internal placeholder and the unnumbered signal", () => {
    const out = mapBlock(block(SPEC) as never, "p-row72", CTX() as never) as Rec
    expect(out.spec.id).toBe(UNNUMBERED_FIGURE_ID)
    expect(out.spec.unnumbered).toBe(true)
    expect(JSON.stringify(out)).not.toContain("Gambar 0.0")
  })

  it("the placeholder passes the engine's P1-id rule, so an unnumbered block still draws (preview, reference)", () => {
    const drawable = {
      family: "layered",
      title: TITLE,
      nodes: [{ id: "a", label: "Pos", class: { tier: 0 } }, { id: "b", label: "Pusat", class: { tier: 1 } }],
      edges: [{ from: "a", to: "b", kind: "data", label: "arus" }],
    }
    const out = mapBlock(block(drawable) as never, "p-row72", CTX() as never) as Rec
    const issues = validateSpec(out.spec)
    expect(issues.filter((i: Rec) => i.checkId === "P1-id" && i.status === "FAIL")).toEqual([])
    const svg = buildDiagramSvg(out.spec, { release: false }).svg
    // apparatus "page": the SVG prints no figure number at all, neither the placeholder nor "Gambar 0.0"
    expect(svg).toContain("<svg")
    expect(svg).not.toContain(UNNUMBERED_FIGURE_ID)
    expect(svg).not.toContain("Gambar 0.0")
    expect(svg).not.toContain("GAMBAR")
  })

  it("the placeholder holds no trailing figure number, so the stand-alone figure finds none (refuses, never GAMBAR 0.0)", () => {
    expect(/(\d+(?:\.\d+)+)\s*$/.exec(UNNUMBERED_FIGURE_ID)).toBeNull()
  })

  it("a steps chart without a label takes the placeholder, never Gambar 0.0", () => {
    const chart = {
      type: "chart",
      id: "p-steps",
      code: "steps",
      caption: { text: "Langkah" },
      source: { text: "SUMBER: uji." },
      data: { shape: "steps", spec: SPEC },
    }
    const out = mapBlock(chart as never, "p-steps", CTX() as never) as Rec
    expect(JSON.stringify(out)).not.toContain("Gambar 0.0")
    expect(JSON.stringify(out)).toContain("\"unnumbered\":true")
  })

  it("a direct diagramSpec call without a label: placeholder, unnumbered signal, never Gambar 0.0", () => {
    const out = diagramSpec(SPEC as never, "Judul", "Sumber", 128, CTX() as never) as Rec
    expect(out.id).toBe(UNNUMBERED_FIGURE_ID)
    expect(out.unnumbered).toBe(true)
    expect(JSON.stringify(out)).not.toContain("Gambar 0.0")
  })
})
