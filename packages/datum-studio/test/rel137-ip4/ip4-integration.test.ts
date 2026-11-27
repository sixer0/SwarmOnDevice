// Swarm 1.3.7 integration pass IP-4 (file_ownership C48, C49).
// - C49 (requests IP-3a l.104/l.105): a composed EN document passes its language into the block context, so an inline
//   diagram's page key (keyRow text and keyEntries) carries the EN default labels and prints under KEY; ID unchanged.
// - C49 (request row 97 l.74): the document render and the inline preview pass the block caption to the diagram build,
//   so DATUM-41 (authored title repeats the caption) travels in the figure report on a real composed document; the
//   preview names it once; a conclusion title stays silent.
// (C48, quote-reused in the store register, is covered by test/mission-tools/error-codes-1_3_7.test.ts.)
import { describe, expect, test } from "bun:test"
import { useStudioEnv } from "../ported/_env"

useStudioEnv()
const K = await import("../ported/renderers/_kit")
const S = await import("../ported/structure/_kit")
const { composeV2 } = await import("../../vendor/src/lib/studio/services/compose")
const { DEFAULT_KEY_LABEL } = await import("../../vendor/src/lib/studio/engine/diagram/core/key")
const { keyRowHtml } = await import("../../vendor/src/lib/studio/engine/html/tables/apparatus")
const { buildFigures, diagramCaptionOption } = await import("../../vendor/src/lib/studio/services/render/figures")
const { InlineSpecReader, createDetachedJob } = await import("../../vendor/src/lib/studio/services/render/pure/job")
const preview = await import("../../src/mcp-host/local-api/routes/figure-preview-figure")

type J = Record<string, any>
const CAPTION = "Arus data mengalir dari pos ke pusat lalu ke arsip."
// The caption plus one word (DATUM-41 rule b: the longer adds fewer than 3 words); ends with "." so P1-title passes.
const REPEAT_TITLE = "Arus data mengalir dari pos ke pusat lalu ke arsip kota."
const SPEC = (title?: string): J => ({
  family: "layered",
  ...(title !== undefined ? { title } : {}),
  legend: [],
  nodes: [
    { id: "a", label: "Pos", class: { tier: 0 } },
    { id: "b", label: "Pusat", class: { tier: 1 } },
    { id: "c", label: "Arsip", class: { tier: 2 } },
  ],
  edges: [
    { from: "a", to: "b", kind: "data", label: "arus" },
    { from: "b", to: "c", kind: "control", label: "atur" },
  ],
})

/** A real composed document (structure kit anchor document) whose content holds one diagram block. */
function composeDoc(lang: "ID" | "EN", title?: string) {
  const slots = S.datumSlots()
  const doc = S.e1() as J
  doc.meta.language = lang
  const block = { type: "diagram", caption: { text: CAPTION }, source: { text: "Sumber sintetis uji IP-4." }, spec: SPEC(title) }
  doc.sections.content.chapters[0].sections[0].blocks = [{ type: "paragraph", text: "Paragraf sintetis sebelum figur." }, block]
  const { template: _t, ...sub } = doc
  const snap = composeV2({ source: S.merge(sub, undefined, { slots }).doc, skeleton: S.skeletonInput(slots), params: S.defaultParams(), assets: {} }).snapshot as J
  const fig = (snap.blocks as J[]).find((b) => b.type === "diagram")
  if (!fig) throw new Error("IP-4: the diagram block is missing from the composed snapshot")
  return { snap, fig }
}

const keyText = (keyRow: J): string => (typeof keyRow.text === "string" ? keyRow.text : (keyRow.runs as J[]).map((r) => r.t ?? "").join(""))
const plain = (html: string): string => html.replace(/<[^>]+>/g, " ").replace(/&#160;/g, " ").replace(/\s+/g, " ")

describe("IP-4 C49: document language reaches the inline diagram key", () => {
  test("EN document: keyRow text and keyEntries carry the EN default labels; the page prints KEY", async () => {
    const { snap, fig } = composeDoc("EN")
    const c = fig.content as J
    expect(keyText(c.keyRow)).toContain(DEFAULT_KEY_LABEL.EN.data)
    expect(keyText(c.keyRow)).toContain(DEFAULT_KEY_LABEL.EN.control)
    expect(keyText(c.keyRow)).not.toContain(DEFAULT_KEY_LABEL.ID.data)
    expect((c.keyEntries as J[]).map((e) => e.label)).toEqual([DEFAULT_KEY_LABEL.EN.data, DEFAULT_KEY_LABEL.EN.control])
    const tpl = await K.canonicalTemplate()
    const ctx = K.makeCtx(snap as never, tpl).ctx
    const textRow = plain(keyRowHtml(c.keyRow, ctx)) // the text row (no samples)
    expect(textRow).toContain("KEY")
    expect(textRow).not.toContain("KETERANGAN")
    expect(textRow).toContain(DEFAULT_KEY_LABEL.EN.data)
    expect(textRow).not.toContain(DEFAULT_KEY_LABEL.ID.data)
    const sampled = plain(keyRowHtml(c.keyRow, ctx, undefined, c.keyEntries))
    // the sampled row writes the label in title case and sets it in capitals by style
    expect(sampled.toUpperCase()).toContain("KEY")
    expect(sampled.toUpperCase()).not.toContain("KETERANGAN")
    expect(sampled).toContain(DEFAULT_KEY_LABEL.EN.control)
  })

  test("ID document: unchanged ID default labels", () => {
    const { fig } = composeDoc("ID")
    const c = fig.content as J
    expect(keyText(c.keyRow)).toContain(DEFAULT_KEY_LABEL.ID.data)
    expect(keyText(c.keyRow)).not.toContain(DEFAULT_KEY_LABEL.EN.data)
    expect((c.keyEntries as J[]).map((e) => e.label)).toEqual([DEFAULT_KEY_LABEL.ID.data, DEFAULT_KEY_LABEL.ID.control])
  })
})

async function documentFigureReport(snap: J, fig: J) {
  const job = createDetachedJob(["HTML"]) as J
  const tpl = await K.canonicalTemplate()
  const raster = async () => K.makePng(10, 10)
  const built = await buildFigures({ snapshot: { ...snap, blocks: [fig] } as never, tpl, tier: "NOTA", job: job as never, reader: new InlineSpecReader({}), rasterizeSvg: raster as never })
  expect(job.errors).toEqual([])
  const r = built.svgs[0] as unknown as { report: { geometry?: J[] } }
  return (r.report.geometry ?? []).filter((g) => g.checkId === "DATUM-41")
}

describe("IP-4 C49: the block caption reaches the diagram build (DATUM-41 on a real document)", () => {
  test("diagramCaptionOption reads the composed caption inline; none = {}", () => {
    expect(diagramCaptionOption({ caption: { inline: { text: CAPTION } } })).toEqual({ caption: CAPTION })
    expect(diagramCaptionOption({ caption: { inline: { runs: [{ t: "Arus " }, { t: "data." }] } } })).toEqual({ caption: "Arus data." })
    expect(diagramCaptionOption({})).toEqual({})
  })

  test("document render: a title that repeats the caption gets a DATUM-41 notice in the figure report", async () => {
    const { snap, fig } = composeDoc("ID", REPEAT_TITLE)
    expect(fig.content.spec.titleSource).toBeUndefined() // authored title
    const n = await documentFigureReport(snap, fig)
    expect(n.length).toBeGreaterThan(0)
    expect(n.every((g) => g.status === "REPORT")).toBe(true)
  })

  test("document render: a conclusion title, and a title compose took from the caption, stay silent", async () => {
    const own = composeDoc("ID", "Pusat menjadi satu-satunya jalan data dari pos menuju arsip.")
    expect(await documentFigureReport(own.snap, own.fig)).toEqual([])
    const derived = composeDoc("ID")
    expect(derived.fig.content.spec.titleSource).toBe("caption")
    expect(await documentFigureReport(derived.snap, derived.fig)).toEqual([])
  })

  test("inline preview: DATUM-41 is a notice and is named once (engine and lint parity judge the same text)", async () => {
    const { snap, fig } = composeDoc("ID", REPEAT_TITLE)
    const tpl = await K.canonicalTemplate()
    const r = (await preview.renderFigure(fig as never, tpl, { inline: true, withSvg: false, lang: "ID", document: snap } as never)) as J
    const notices = (r.notices as J[]).filter((i) => i.checkId === "DATUM-41")
    const engine = await documentFigureReport(snap, fig)
    expect(notices.length).toBe(engine.length)
    expect(notices.every((i) => i.suggestSource === "engine")).toBe(true)
    expect((r.defects as J[]).some((i) => i.checkId === "DATUM-41")).toBe(false)
  })
})
