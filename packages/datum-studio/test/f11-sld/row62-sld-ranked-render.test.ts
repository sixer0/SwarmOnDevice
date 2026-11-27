/**
 * Swarm 1.3.8 row 62 (F11-A 3.2 rules 3, 7, 9, 3.6, B-18): ranked single-line diagram render, from the two reference
 * fixtures (Corpus Gambar 10.1 / 10.2 converted: `row` -> `class.row`, `desig` -> `tag`; 10.1 plus control node `kf1`
 * and the interlock qa1-qa2). Full builds lint with zero defects; the rail is the one heavy line with its text at its
 * left end; symbols sit on their column line (no box, no badge); split trunks/buses and the interlock line are drawn;
 * bad input is refused (DATUM-42 / DATUM-43); a legacy sld spec gets nothing from the decoration module.
 */
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { useStudioEnv } from "../ported/_env"
useStudioEnv()
const STUDIO = "../../vendor/src/lib/studio"
const { buildDiagramSvg, placeDiagram } = await import(`${STUDIO}/engine/diagram/build`)
const { lintDiagramGeometry } = await import(`${STUDIO}/engine/diagram/fit/lint`)
const { layoutSldDetail } = await import(`${STUDIO}/engine/diagram/layout-c/sld`)
const { Sheet } = await import(`${STUDIO}/engine/diagram/core/sheet`)
const { STROKE_PRIMARY, pyNum } = await import(`${STUDIO}/engine/diagram/core`)
const { DIAGRAM_LAYOUTS } = await import(`${STUDIO}/contract/dispatch`)
const { sldDecor } = await import(`${STUDIO}/engine/diagram/build/decor/sld`)
const { DIMENSIONS } = await import("../st1-capacity-table/capacity-harness")

type J = Record<string, any>
const fixture = (name: string, w?: number): J => {
  const s = JSON.parse(readFileSync(path.join(import.meta.dir, "fixtures", `${name}.json`), "utf8")) as J
  return w ? { ...s, width_mm: w } : s
}
const build = (s: J) => buildDiagramSvg(s, { release: true })
const refusal = (f: () => unknown): string => {
  try {
    f()
  } catch (e) {
    return String((e as Error).message)
  }
  return ""
}
const CASES = [["dg_sld_rail_pos", 166], ["dg_sld_rail_dual", 128], ["dg_sld_rail_dual", 166]] as const
const RAIL_W = pyNum(STROKE_PRIMARY * 3, 2)

describe("row 62: reference fixtures build lint-clean and deterministic", () => {
  for (const [name, w] of CASES) {
    test(`${name} @${w}: zero lint defects, no GEOM_* issue, same SVG twice`, () => {
      const r = build(fixture(name, w))
      expect(lintDiagramGeometry(r.svg).defects).toEqual([])
      expect((r.report.geometry ?? []).map((i: J) => i.checkId).filter((c: string) => c.startsWith("GEOM_") || c.startsWith("DATUM-"))).toEqual([])
      expect(build(fixture(name, w)).svg).toBe(r.svg)
    })
  }
  test("dg_sld_rail_pos @128 refuses DATUM-37-sheet (4 columns under the rail > 3), advice names width full", () => {
    const m = refusal(() => build(fixture("dg_sld_rail_pos", 128)))
    expect(m).toContain("DATUM-37-sheet")
    expect(m).toContain('width "full"')
  })
})

describe("row 62: drawing", () => {
  const pos = build(fixture("dg_sld_rail_pos", 166)).svg as string
  const lay = layoutSldDetail(fixture("dg_sld_rail_pos", 166), new Sheet(166)).result as J
  test("the rail is the one heavy line, at its centre y; no box for it", () => {
    const heavy = [...pos.matchAll(new RegExp(`<line [^>]*stroke-width="${RAIL_W}"[^>]*/>`, "g"))].map((m) => m[0])
    expect(heavy.length).toBe(1)
    expect(heavy[0]).toContain(`y1="${pyNum(lay.sldRanked.rails[0].y, 2)}"`)
    expect(pos).not.toContain('data-node="bus"')
  })
  test("rail text at the rail's left end (start anchor at x 0), off the feed and the drops", () => {
    expect(pos).toMatch(/<text x="0.0"[^>]*text-anchor="start"[^>]*>Rel PDB pos</)
  })
  test("symbols on their column line: cell centred on the axis, no badge, no box outline", () => {
    for (const id of ["gen", "qa1", "qa2", "ats", "spd", "qa4", "qa5", "ups", "qa6"]) {
      const g = new RegExp(`<g data-symbol="[^"]+" data-symbol-of="${id}" transform="translate\\(([\\d.]+) ([\\d.]+)\\) scale\\(([\\d.]+)\\)`).exec(pos)
      expect(g).not.toBeNull()
      const size = Number(g![3]) * 24
      expect(Number(g![1]) + size / 2).toBeCloseTo(lay.sldRanked.axis[id], 1)
      // the only data-node rects of a symbol node are unstroked lint hooks
      for (const m of pos.matchAll(new RegExp(`<rect [^>]*data-node="${id}"[^>]*/>`, "g"))) expect(m[0]).toContain('stroke="none"')
    }
    expect(pos).toContain('data-symbol-of="ats" transform="translate(') // the changeover is turned
    expect(pos).toMatch(/data-symbol-of="ats"[^>]*rotate\(180 12 12\)/)
  })
  test("boxes stay for nodes without a symbol (pln, kf1, ac, pdu)", () => {
    for (const id of ["pln", "kf1", "ac", "pdu"]) expect(pos).toMatch(new RegExp(`<rect [^>]*data-node="${id}"[^>]*stroke="#`))
  })
  test("interlock qa1-qa2: dashed hairline between the symbols at mid-height, label 'interlok' above", () => {
    const il = /<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)"[^>]*stroke-dasharray="[^"]+" data-interlock="qa1 qa2"\/>/.exec(pos)
    expect(il).not.toBeNull()
    expect(Number(il![2])).toBeCloseTo(lay.sldRanked.interlocks[0].line[0][1], 1)
    expect(Number(il![1])).toBeGreaterThan(lay.sldRanked.axis.qa1)
    expect(Number(il![3])).toBeLessThan(lay.sldRanked.axis.qa2)
    expect(pos).toContain(">interlok</text>")
  })
  test("split of qa4: trunk and bus drawn as conductor lines", () => {
    const sp = lay.sldRanked.splits.find((x: J) => x.id === "qa4")
    const n2 = (v: number) => pyNum(v, 2)
    expect(pos).toContain(`x1="${n2(sp.bus[0][0])}" y1="${n2(sp.bus[0][1])}" x2="${n2(sp.bus[1][0])}" y2="${n2(sp.bus[1][1])}"`)
    expect(pos).toContain(`x1="${n2(sp.trunk[0][0])}" y1="${n2(sp.trunk[0][1])}" x2="${n2(sp.trunk[1][0])}" y2="${n2(sp.trunk[1][1])}"`)
  })
})

describe("row 62: bad input (F11-A 3.6)", () => {
  const pos = () => fixture("dg_sld_rail_pos", 166)
  test("DATUM-42: interlock on a load", () => {
    expect(refusal(() => build({ ...pos(), interlocks: [{ between: ["qa1", "pln"] }] }))).toContain("DATUM-42")
  })
  test("DATUM-42: interlock across levels", () => {
    expect(refusal(() => build({ ...pos(), interlocks: [{ between: ["qa1", "ats"] }] }))).toContain("DATUM-42")
  })
  test("DATUM-43: upward power edge", () => {
    const s = pos()
    expect(refusal(() => build({ ...s, edges: [...s.edges, { from: "pdu", to: "qa5", label: "balik", kind: "data" }] }))).toContain("DATUM-43")
  })
  test("DATUM-43: class.row on some nodes only", () => {
    const s = pos()
    expect(refusal(() => build({ ...s, nodes: s.nodes.map((n: J) => (n.id === "ac" ? { ...n, class: {} } : n)) }))).toContain("DATUM-43")
  })
})

describe("row 62: legacy sld and the capacity row", () => {
  test("a legacy sld spec (dg_sld_good) gets no decoration, no node drawing and keeps the router", () => {
    const s = JSON.parse(readFileSync(path.join(import.meta.dir, "../ported/_fixtures/tests/parity/fixtures/diagram/dg_sld_good.json"), "utf8")) as J
    const spec = s.spec ?? s
    const place = placeDiagram(spec, new Sheet(spec.width_mm ?? 128), DIAGRAM_LAYOUTS)
    expect(sldDecor.laysRoutes!(spec)).toBe(false)
    expect(sldDecor.decorSvg!(spec, place, new Sheet(128), 128)).toEqual([])
    for (const n of spec.nodes) expect(sldDecor.nodeSvg!(spec, { id: n.id, spec: n, x: 0, y: 0, w: 1, h: 1 } as never, place)).toBeNull()
  })
  test("sld.rankedBranches: 3 at 128 mm and 4 at 166 mm build with zero lint defects (rail text off the feed)", () => {
    const dim = DIMENSIONS.find((d: J) => d.key === "sld.rankedBranches")!
    for (const [w, cap] of [[128, 3], [166, 4]] as const) {
      const s = dim.spec(cap) as J
      const full = { ...s, id: "4.1", title: "Uji kapasitas.", classification: "BIASA", labels_verified: true, sources: ["Sumber sintetis uji."], width_mm: w, edges: s.edges.map((e: J) => ({ ...e, label: "data" })) }
      expect(lintDiagramGeometry(build(full).svg).defects).toEqual([])
    }
  })
})
