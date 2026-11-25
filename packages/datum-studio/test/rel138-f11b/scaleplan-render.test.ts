// Swarm 1.3.8 row 72 (F11-B 3.4.2 rules 2-7, 3.4.4, section 7; T-P4, T-P5, T-E1 render part): the scaleplan render.
// Full builds of dg_scaleplan (Gambar 9.3 reduced, 1:100, f = 1) and dg_scaleplan_site (M603 Fig 31.5 pattern, 40 x 34 m
// at 1:200, f = 0.6 at 128 mm) at 128 and 166 mm: zero defects, true-scale footprints (not lattice-snapped), area
// patterns, grid labels, north arrow, callouts, a scale bar that stays true after the shrink, the ratio text only at
// f = 1 without `sheet` (U28 Q9), deterministic bytes, estimate == build height.
//
// Row 72 requests applied by F11-I: build/svg.ts puts SCALE_RATIO_DROPPED in `report.geometry`; core/key.ts prints the
// scaleplan key rows (area patterns, "1 = label" callouts). The two former `test.todo` below are plain tests.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { useStudioEnv } from "../ported/_env"
import type { StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"
import type { ScalePlanGeometry, ScalePlanLayout } from "../../vendor/src/lib/studio/engine/diagram/layout-d/scaleplan"
useStudioEnv()
const STUDIO = "../../vendor/src/lib/studio"
const { buildDiagramSvg, placeDiagram } = await import(`${STUDIO}/engine/diagram/build`)
const { lintDiagramGeometry } = await import(`${STUDIO}/engine/diagram/fit/lint`)
const { familyDecorSvg } = await import(`${STUDIO}/engine/diagram/build/family-decor`)
const { Sheet } = await import(`${STUDIO}/engine/diagram/core/sheet`)
const { estimate } = await import(`${STUDIO}/engine/diagram/core/estimate`)
const { DIAGRAM_LAYOUTS } = await import(`${STUDIO}/contract/dispatch`)
const { SCALE_RATIO_DROPPED } = await import(`${STUDIO}/engine/diagram/layout-d/scaleplan`)

type J = Record<string, any>
const fx = (name: string): StudioDiagramV1 => JSON.parse(readFileSync(join(import.meta.dir, "fixtures", `${name}.json`), "utf8"))
const at = (s: StudioDiagramV1, w: number, extra: J = {}) => ({ ...s, width_mm: w, ...extra }) as StudioDiagramV1
const build = (s: StudioDiagramV1, release = true) => buildDiagramSvg(s, { release })
const plan = (s: StudioDiagramV1): { geo: ScalePlanGeometry; place: J } => {
  const place = placeDiagram(s, new Sheet(s.width_mm), DIAGRAM_LAYOUTS)
  return { geo: (place.layout as ScalePlanLayout).scaleplan, place }
}

const FIXTURES = ["dg_scaleplan", "dg_scaleplan_site"] as const
const WIDTHS = [128, 166] as const

const nodeRects = (svg: string) =>
  new Map([...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" data-node="([^"]+)"/g)].map((m) => [m[5], { x: +m[1], y: +m[2], w: +m[3], h: +m[4] }]))
const barRects = (svg: string) => [...svg.matchAll(/<rect x="([\d.]+)" y="[\d.]+" width="([\d.]+)" height="[\d.]+" [^>]*data-scale-bar="(\d)"/g)].map((m) => ({ x: +m[1], w: +m[2] }))
const texts = (svg: string) => [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map((m) => m[1])

describe("T-P5: both fixtures build at both widths with zero defects", () => {
  for (const name of FIXTURES)
    for (const w of WIDTHS)
      for (const release of [true, false])
        test(`${name} @${w} ${release ? "release" : "draft"}: no issue, lint zero, not auto-fitted`, () => {
          const r = build(at(fx(name), w), release)
          expect(r.report.issues).toEqual([])
          const lint = lintDiagramGeometry(r.svg)
          expect(lint.defects).toEqual([])
          expect(lint.score).toBe(0)
          expect((r.report.geometry ?? []).map((g: J) => g.checkId)).not.toContain("AUTO_FIT")
        })

  for (const name of FIXTURES)
    for (const w of WIDTHS)
      test(`${name} @${w}: footprints drawn at true scale from the layout (no lattice snap), patterns, frame, north arrow`, () => {
        const s = at(fx(name), w)
        const r = build(s)
        const { geo } = plan(s)
        const rects = nodeRects(r.svg)
        expect([...rects.keys()].sort()).toEqual(s.nodes.map((n) => n.id).sort())
        for (const p of geo.footprints) {
          const b = rects.get(p.id)!
          expect(b.x).toBeCloseTo(p.box.x, 1)
          expect(b.y).toBeCloseTo(p.box.y, 1)
          expect(b.w).toBeCloseTo(p.box.w, 1)
          expect(b.h).toBeCloseTo(p.box.h, 1)
        }
        // one area outline per area_m zone, the zone patterns in order (hatch45, hatch135, dots)
        expect([...r.svg.matchAll(/data-area="([^"]+)"/g)].map((m) => m[1])).toEqual((s.zones ?? []).map((z) => String(z.id)))
        expect(r.svg).toContain('data-hatch="45"')
        expect(r.svg).toContain('data-hatch="135"')
        if ((s.zones ?? []).length >= 3) expect(r.svg).toContain('data-pattern="dots"')
        // the north arrow carries the spec's north_deg, "U" above it
        expect(r.svg).toContain(`data-north="${Number(s.north_deg).toFixed(1)}"`)
        expect(texts(r.svg)).toContain("U")
        // grid labels: every column letter and row number is printed
        for (const c of geo.grid!.columns) expect(texts(r.svg)).toContain(c.text)
        for (const row of geo.grid!.rows) expect(texts(r.svg)).toContain(row.text)
        // callouts: the number inside the footprint whose label did not fit
        const callouts = geo.footprints.filter((p) => p.mode === "callout")
        expect(callouts.length).toBeGreaterThan(0)
        for (const p of callouts) expect(texts(r.svg)).toContain(String(p.callout))
        for (const p of geo.footprints.filter((q) => q.mode === "inside")) expect(texts(r.svg)).toContain(p.label)
      })

  test("dg_scaleplan @166: A01 is 0.6 x 1.2 m = 6 x 12 mm at 1:100, the first grid cell 6 mm", () => {
    const s = at(fx("dg_scaleplan"), 166)
    const b = nodeRects(build(s).svg).get("A1")!
    expect(b.w).toBeCloseTo(6, 2)
    expect(b.h).toBeCloseTo(12, 2)
    const g = plan(s).geo.grid!
    expect(g.xs[1] - g.xs[0]).toBeCloseTo(6, 9)
  })

  test("deterministic: two builds give the same SVG bytes", () => {
    for (const name of FIXTURES) for (const w of WIDTHS) expect(build(at(fx(name), w)).svg).toBe(build(at(fx(name), w)).svg)
  })
})

describe("T-P4: shrink keeps the bar true and drops the ratio text", () => {
  test("dg_scaleplan_site @128: f = 0.6, no ratio text, notice names 1:500, bar = 3 s x mmPerM x f within 0.05 mm", () => {
    const s = at(fx("dg_scaleplan_site"), 128)
    const { geo } = plan(s)
    expect(geo.f).toBeCloseTo(0.6, 9)
    expect(geo.ratioPrinted).toBe(false)
    expect(geo.notice?.checkId).toBe(SCALE_RATIO_DROPPED)
    expect(geo.notice?.detail).toContain("gambar diperkecil 60 %")
    expect(geo.notice?.detail).toContain("1:500")
    const r = build(s)
    expect(r.svg).not.toContain("skala 1:")
    const bar = barRects(r.svg)
    expect(bar.length).toBe(3)
    const length = bar.reduce((a, b) => a + b.w, 0)
    const want = 3 * geo.bar.segmentM * geo.mmPerM * geo.f
    expect(geo.bar.segmentM).toBe(5)
    expect(Math.abs(length - want)).toBeLessThan(0.05)
    expect(Math.abs(length - 45)).toBeLessThan(0.05) // 3 x 5 m x 5 mm/m x 0.6
    // segments abut and start at the drawing's left edge
    expect(bar[0].x).toBeCloseTo(geo.drawing.x, 1)
    for (let i = 1; i < 3; i++) expect(bar[i].x).toBeCloseTo(bar[i - 1].x + bar[i - 1].w, 1)
    // tick labels 0, 5, 10, 15 and the unit in the scale text
    for (const t of ["0", "5", "10", "15"]) expect(texts(r.svg)).toContain(t)
    expect(texts(r.svg)).toContain("m · grid 5 m")
  })

  test("dg_scaleplan_site @166: f = 0.79, the bar still measures 3 s at the drawn scale", () => {
    const s = at(fx("dg_scaleplan_site"), 166)
    const { geo } = plan(s)
    expect(geo.f).toBeCloseTo(158 / 200, 9)
    const length = barRects(build(s).svg).reduce((a, b) => a + b.w, 0)
    expect(Math.abs(length - 3 * 5 * 5 * geo.f)).toBeLessThan(0.05)
  })

  for (const w of WIDTHS)
    test(`dg_scaleplan @${w}: f = 1, ratio text "skala 1:100 pada lebar ${w} mm", bar 3 x 1 m = 30 mm, no notice`, () => {
      const s = at(fx("dg_scaleplan"), w)
      const { geo } = plan(s)
      expect(geo.f).toBe(1)
      expect(geo.notice).toBeUndefined()
      const r = build(s)
      expect(texts(r.svg)).toContain(`m · grid 600 mm · skala 1:100 pada lebar ${w} mm`)
      expect(barRects(r.svg).reduce((a, b) => a + b.w, 0)).toBeCloseTo(30, 2)
      expect((r.report.geometry ?? []).map((g: J) => g.checkId)).not.toContain(SCALE_RATIO_DROPPED)
    })

  test("framed sheet (U28 Q9): the in-figure ratio is left out even at f = 1; the title block carries the scale", () => {
    const s = at(fx("dg_scaleplan"), 166, { sheet: { size: "A3", titleBlock: { skala: "1:100" } } })
    const { geo, place } = plan(s)
    expect(geo.f).toBe(1)
    expect(geo.ratioPrinted).toBe(false)
    const decor = familyDecorSvg(s, place, place.sheet, 166).join("")
    expect(decor).not.toContain("skala 1:")
    expect(decor).toContain("m · grid 600 mm")
    expect(build(s).svg).not.toContain("skala 1:100 pada lebar")
  })

  test("dg_scaleplan_site @128: report.geometry carries SCALE_RATIO_DROPPED (build/svg.ts buildNotices, F11-I)", () => {
    const r = build(at(fx("dg_scaleplan_site"), 128))
    const n = (r.report.geometry ?? []).find((g: J) => g.checkId === SCALE_RATIO_DROPPED)
    expect(n?.status).toBe("REPORT")
    expect(n?.detail).toContain("1:500")
  })

  test("apparatus figure: the key band prints the area patterns and the '1 = label' callout rows (core/key.ts, F11-I)", () => {
    const s = at(fx("dg_scaleplan_site"), 128, { apparatus: "figure" })
    const { geo } = plan(s)
    const svg = build(s).svg
    for (const k of geo.key) expect(svg).toContain(k.text)
  })
})

describe("T-E1 (render part): estimate height equals build height", () => {
  for (const name of FIXTURES)
    for (const w of WIDTHS)
      for (const apparatus of ["page", "figure"] as const)
        test(`${name} @${w} apparatus ${apparatus}`, () => {
          const s = at(fx(name), w, { apparatus })
          expect(estimate(s, DIAGRAM_LAYOUTS.scaleplan).heightMm).toBeCloseTo(build(s).heightMm, 9)
        })
})
