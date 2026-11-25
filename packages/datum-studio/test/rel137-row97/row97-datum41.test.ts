// Swarm 1.3.7 row 97 (spec F 6.3, F4; OQ-5 / decisions U1-U7: notices; C15): lint DATUM-41 "Judul gambar bukan
// simpulan atau mengulang caption". A REPORT (the notice status) when the authored figure title (a) equals the block
// caption after normalisation, (b) only adds fewer than 3 words to it, (c) does not end with ".", (d) has fewer than
// 6 words. Silent for a title compose filled from the caption (`titleSource: "caption"`, row 72), for a title that is
// the caption text verbatim (C15: a converted v1 document), and when no caption is given (direct diagram tools).
// Never a FAIL; registry row in group A, "lapor", default enforcement report.
import { describe, expect, test } from "bun:test"
import { useStudioEnv } from "../ported/_env"
import type { StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"
useStudioEnv()
const core = await import("../../vendor/src/lib/studio/engine/diagram/core/spec")
const { buildDiagramSvg } = await import("../../vendor/src/lib/studio/engine/diagram/build")
const { diagramSpec } = await import("../../vendor/src/lib/studio/services/compose/blocks")
const { inlineV2Plain } = await import("../../vendor/src/lib/studio/services/compose/inline")
const { adaptDiagramSpec } = await import("../../vendor/src/lib/studio/services/adapt-v1/blocks")
const { adaptCaption } = await import("../../vendor/src/lib/studio/services/adapt-v1/inline")
const { AdaptRecorder } = await import("../../vendor/src/lib/studio/services/adapt-v1/report")
const { getLintDef, LINT_REGISTRY } = await import("../../vendor/src/lib/studio/registry/lint")
const { defaultEnforcement } = await import("../../vendor/src/lib/studio/engine/lint/structure/enforcement")

type J = Record<string, any>
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const CONCLUSION = "Arus data mengalir dari pos ke pusat dalam satu lompatan."
const CAPTION = "Arus data pos ke pusat"

function fig(title: string, extra: J = {}): StudioDiagramV1 {
  return {
    family: "layered",
    id: "1.1",
    title,
    classification: "BIASA",
    width_mm: 128,
    labels_verified: true,
    sources: ["S"],
    nodes: [
      { id: "a", label: "Pos", class: { tier: 0 } },
      { id: "b", label: "Pusat", class: { tier: 1 } },
    ],
    edges: [{ from: "a", to: "b", kind: "data", label: "video" }],
    ...extra,
  } as unknown as StudioDiagramV1
}
const run = (s: StudioDiagramV1, caption?: string) =>
  core.validateSpec(clone(s), caption === undefined ? {} : { caption }) as Array<J & { checkId: string; status: string; detail?: string }>
const d41 = (s: StudioDiagramV1, caption?: string) => run(s, caption).filter((i) => i.checkId === "DATUM-41")

describe("row 97 DATUM-41 fires as a notice on a title that repeats the caption", () => {
  test("(a) authored title equal to the caption after normalisation (case, punctuation, 'Gambar n.m' lead): REPORT", () => {
    const title = "Gambar 2.1 Arus data: pos ke pusat."
    const r = d41(fig(title), CAPTION)
    expect(r.map((i) => i.status)).toContain("REPORT")
    expect(r.every((i) => i.status === "REPORT")).toBe(true)
    expect(r[0]!.detail).toBe("DATUM-41: judul mengulang caption; tulis simpulan yang dibaca pembaca dari gambar (GD-02-01)")
    expect(r[0]!.pointer).toBe("/title")
    expect(run(fig(title), CAPTION).filter((i) => i.status === "FAIL")).toEqual([])
  })

  test("(b) the title only adds fewer than 3 words to the caption: REPORT 'hampir sama'", () => {
    const r = core.titleCaptionReports("Arus data pos ke pusat kota.", CAPTION)
    expect(r[0]).toContain("judul hampir sama dengan caption")
    expect(core.titleCaptionReports("Arus data pos ke pusat kota dan cabang wilayah.", CAPTION).some((t) => t.includes("caption"))).toBe(false)
  })

  test("(c) no closing period and (d) fewer than 6 words: one text each", () => {
    expect(core.titleCaptionReports("Topologi jaringan CCTV", "Gambar topologi")).toEqual([
      "DATUM-41: judul bukan satu kalimat simpulan berakhir titik (GD-02-01, GD-06-24)",
      "DATUM-41: judul 3 kata, label bukan simpulan; tulis satu kalimat simpulan minimal 6 kata (GD-02-01)",
    ])
  })

  test("not a defect: assertValidSpec does not throw, `ran` does not list DATUM-41, the build succeeds", () => {
    const s = fig("Arus data pos ke pusat.")
    const ran = core.assertValidSpec(clone(s), { caption: CAPTION })
    expect(ran).not.toContain("DATUM-41")
    expect(core.checksRunOf(core.validateSpec(clone(s), { caption: CAPTION }))).toEqual(ran)
    expect(d41(s, CAPTION).length).toBeGreaterThan(0)
    const built = buildDiagramSvg(clone(s), { release: true })
    expect(built.svg.length).toBeGreaterThan(0)
    expect(built.report.issues.filter((i) => i.status === "FAIL")).toEqual([])
  })

  test("SPEC_CHECK_IDS lists DATUM-41 right after P1-title; P3-diamond-exits stays last", () => {
    const ids = [...core.SPEC_CHECK_IDS] as string[]
    expect(ids.indexOf("DATUM-41")).toBe(ids.indexOf("P1-title") + 1)
    expect(ids[ids.length - 1]).toBe("P3-diamond-exits")
  })
})

describe("row 97 DATUM-41 silent cases", () => {
  test("a conclusion title (one sentence, period, 6+ words, not the caption): silent", () => {
    expect(d41(fig(CONCLUSION), CAPTION)).toEqual([])
  })

  test("titleSource caption (compose filled the title from the caption, row 72): silent", () => {
    const composed = diagramSpec({ family: "layered", nodes: [{ id: "a", label: "Pos", class: { tier: 0 } }] } as never, "Arus data pos", "SUMBER: uji.", 128, { glyphs: new Set(), params: {}, classification: "BIASA", artifactLabel: "Gambar 1.1" } as never) as J
    expect(composed.titleSource).toBe("caption")
    expect(d41(composed as StudioDiagramV1, "Arus data pos")).toEqual([])
  })

  test("adapted v1 document (C15): v1 title carried as both caption and title, no titleSource mark: silent", () => {
    const v1Title = "Arus data pos ke pusat."
    const rec = new AdaptRecorder("strip")
    const v1Spec = { $schema: "studio.diagram/v1", ...(clone(fig(v1Title)) as J) }
    const v2Spec = adaptDiagramSpec(v1Spec as unknown as StudioDiagramV1, "/s", rec) as J
    const v2Caption = adaptCaption({ inline: { text: v1Title } } as never, "/c", rec)
    const captionText = inlineV2Plain(v2Caption)
    expect(v2Spec.title).toBe(v1Title)
    expect(captionText).toBe(v1Title)
    const composed = diagramSpec(v2Spec as never, captionText, "SUMBER: uji.", 128, { glyphs: new Set(), params: {}, classification: "BIASA", artifactLabel: "Gambar 2.1" } as never) as J
    expect("titleSource" in composed).toBe(false)
    expect(d41(composed as StudioDiagramV1, captionText)).toEqual([])
    expect(core.titleCaptionReports(v2Spec.title, captionText)).toEqual([])
  })

  test("no caption given (direct diagram tools, raw v1 spec): DATUM-41 does not run", () => {
    expect(d41(fig("Arus data pos ke pusat."))).toEqual([])
  })
})

describe("row 97 registry: DATUM-41 is a notice", () => {
  test("group A, limit 'lapor', blocksIngest false, default enforcement report; DATUM-41 is the last 1.3.7 A row", () => {
    const def = getLintDef("DATUM-41")!
    expect(def).toBeDefined()
    expect(def.group).toBe("A")
    expect(def.limit).toBe("lapor")
    expect(def.blocksIngest).toBe(false)
    expect(def.ruleRef).toBe("GD-02-01")
    expect(defaultEnforcement(def)).toBe("report")
    const a = LINT_REGISTRY.filter((d) => d.group === "A")
    expect(a[a.length - 1]!.id).toBe("DATUM-49") // 1.3.8 row 54c: + DATUM-42..49 (F11 kind codes), the last A row moves 41 -> 49
  })
})
