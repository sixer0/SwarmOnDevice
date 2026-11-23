// Swarm 1.3.7 row 88 (spec F section 8, F6; decisions C23/C24; requests row 72 / row 72b -> row 88).
// (a) an unnumbered figure in a DOCUMENT render is refused with DATUM-30 and a message that asks for a number/label;
// (b) the refusal is keyed on the internal `unnumbered` signal, never on the id text;
// (c) a numbered figure is unaffected;
// (d) the preview path still draws an unnumbered block (it does not call the refusal), and no text shows
//     "Gambar 0.0" or the internal placeholder id.
import { describe, expect, it } from "bun:test"
import { useStudioEnv } from "../ported/_env"

useStudioEnv()
const { assertNumberedFigure, diagramReportName, mapBlock, UNNUMBERED_FIGURE_ID, UNNUMBERED_FIGURE_REASON } = await import(
  "../../vendor/src/lib/studio/services/compose/blocks"
)
const { buildDiagramSvg } = await import("../../vendor/src/lib/studio/engine/diagram/build")
const { StudioEngineError } = await import("../../vendor/src/lib/studio/contract/errors")

type Rec = Record<string, any>
const SPEC = {
  family: "layered",
  title: "Arus data mengalir dari pos ke pusat dalam satu lompatan.",
  nodes: [{ id: "a", label: "Pos", class: { tier: 0 } }, { id: "b", label: "Pusat", class: { tier: 1 } }],
  edges: [{ from: "a", to: "b", kind: "data", label: "arus" }],
}
const CTX = (label?: string): Rec => ({ glyphs: new Set(), params: {}, classification: "TERBATAS", ...(label ? { artifactLabel: label } : {}) })
const BLOCK = { type: "diagram", id: "p-row88", caption: { text: "Arus data pos" }, source: { text: "SUMBER: uji row 88." }, spec: SPEC }
const composed = (label?: string): Rec => mapBlock(BLOCK as never, "p-row88", CTX(label) as never) as Rec

function refusalOf(spec: unknown): any {
  try {
    assertNumberedFigure(spec)
    return undefined
  } catch (err) {
    return err
  }
}

describe("row 88: an unnumbered document figure is refused DATUM-30 (SF 8)", () => {
  it("an unnumbered composed diagram is refused with DATUM-30 and a message asking for a number/label", () => {
    const block = composed()
    expect(block.spec.unnumbered).toBe(true)
    const err = refusalOf(block.spec)
    expect(err).toBeInstanceOf(StudioEngineError)
    expect(err.code).toBe("BY_CONSTRUCTION_FAILED")
    expect(err.details.checkId).toBe("DATUM-30")
    expect(err.message).toBe(`[DATUM-30] ${UNNUMBERED_FIGURE_REASON}`)
    expect(err.message).toContain("beri gambar nomor/label")
    // the placeholder id and the 1.3.6 fallback never reach the message
    expect(err.message).not.toContain(UNNUMBERED_FIGURE_ID)
    expect(err.message).not.toContain("Gambar 0.0")
  })

  it("the refusal is keyed on `unnumbered`, never on the id text", () => {
    // an id that equals the placeholder but carries no signal is not refused
    expect(refusalOf({ ...composed("Gambar 1.1").spec, id: UNNUMBERED_FIGURE_ID })).toBeUndefined()
    // the signal alone refuses, whatever the id says
    expect(refusalOf({ ...composed("Gambar 1.1").spec, unnumbered: true })?.details?.checkId).toBe("DATUM-30")
    // unnumbered other than true (absent, false, a string) is not a signal
    expect(refusalOf({ id: "Gambar 1.2", unnumbered: false })).toBeUndefined()
    expect(refusalOf({ id: "Gambar 1.2", unnumbered: "true" })).toBeUndefined()
    // an artefact reference and non-objects are left alone
    expect(refusalOf({ artifactId: "art-1" })).toBeUndefined()
    expect(refusalOf(undefined)).toBeUndefined()
  })

  it("a numbered figure is unaffected: no signal, no refusal, its number in report texts", () => {
    const block = composed("Gambar 2.1")
    expect(block.spec.id).toBe("Gambar 2.1")
    expect("unnumbered" in block.spec).toBe(false)
    expect(refusalOf(block.spec)).toBeUndefined()
    expect(diagramReportName(block.spec)).toBe("diagram Gambar 2.1")
  })

  it("the report name of an unnumbered diagram does not show the placeholder id", () => {
    const name = diagramReportName(composed().spec)
    expect(name).toBe("diagram tanpa nomor")
    expect(name).not.toContain(UNNUMBERED_FIGURE_ID)
  })

  it("the preview path still draws an unnumbered block, with no 'Gambar 0.0' and no placeholder in the SVG", () => {
    const block = composed()
    expect(JSON.stringify(block)).not.toContain("Gambar 0.0")
    const svg = buildDiagramSvg(block.spec as never, { release: false }).svg
    expect(svg).toContain("<svg")
    expect(svg).not.toContain("Gambar 0.0")
    expect(svg).not.toContain(UNNUMBERED_FIGURE_ID)
  })

  // Row 71 (request "row 88 -> row 71"): the call in services/render/figures.ts (buildFigures, diagram branch).
  it("buildFigures refuses an unnumbered diagram block with DATUM-30 (FIGURE_PREPARE_FAILED marker, job error)", async () => {
    const figs = await import("../../vendor/src/lib/studio/services/render/figures")
    const { InlineSpecReader, createDetachedJob } = await import("../../vendor/src/lib/studio/services/render/pure/job")
    const { FIGURE_PREPARE_FAILED } = await import("../../vendor/src/lib/studio/engine/docx/figures/store")
    const run = async (label?: string) => {
      const job = createDetachedJob(["HTML"]) as Rec
      const block = { ...composed(label), caption: { text: "Arus data pos." } }
      const snapshot = { doc: { meta: { issueDate: "2026-11-23", tier: "NOTA" } }, numbering: label ? { b1: label } : {}, blocks: [{ blockId: "b1", type: "diagram", ...(label ? { artifactLabel: label } : {}), content: block }] }
      const r = await figs.buildFigures({ snapshot, tpl: { params: {} }, tier: "NOTA", job, reader: new InlineSpecReader({}), rasterizeSvg: async () => new Uint8Array([1]) } as never)
      return { job, entries: r.store.entries() as unknown as Rec[], extra: r.extra as Rec[] }
    }
    const un = await run()
    expect(un.job.errors.length).toBe(1)
    expect(un.job.errors[0].code).toBe("BY_CONSTRUCTION_FAILED")
    expect(un.job.errors[0].message).toContain(`[DATUM-30] ${UNNUMBERED_FIGURE_REASON}`)
    expect(un.job.errors[0].message).not.toContain(UNNUMBERED_FIGURE_ID)
    expect(un.job.errors[0].message).not.toContain("Gambar 0.0")
    expect(un.entries.length).toBe(1)
    expect(un.entries[0][1].failed.code).toBe(FIGURE_PREPARE_FAILED)
    expect(un.entries[0][1].svg).toBeUndefined()
    // a numbered block is unchanged: drawn, no error; its draft REPORT names the figure, never the placeholder
    const ok = await run("Gambar 2.1")
    expect(ok.job.errors).toEqual([])
    expect(typeof ok.entries[0][1].svg).toBe("string")
    for (const x of ok.extra) expect(String(x.detail ?? "")).not.toContain(UNNUMBERED_FIGURE_ID)
  })
})
