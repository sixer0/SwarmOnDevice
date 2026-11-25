// Swarm 1.3.8 row 66a (F11-A 5.2 rules 4-5, 5.3, 5.6; B-20): the gatetree render. Full builds of the three fixtures
// (row 65b) at 128 and 166 mm: one AND/OR glyph per gate (`data-gate`), centred under its parent box and touching it;
// trunk, bus and spine drawn as decoration (rules), so the lint finds no shared connector run; deterministic bytes;
// dg_gatetree at 128 mm refused DATUM-37-sheet; DATUM-47/48 and P1-gatetree on bad input; `laysRoutes` makes
// `routeEdges` on a placed sheet return the layout's routes.
//
// Pending request (file_requests.md, row 66a -> build/svg.ts): gatetree edge labels are "" by rule (DATUM-47) and are
// still drawn as an empty knockout band, which the lint counts as GEOM_LABEL_COLLISION. Until that lands, the lint
// assertion allows exactly those defects and requires zero once the empty bands are removed; after it lands the raw
// SVG is lint zero and the same assertions hold.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { useStudioEnv } from "../ported/_env"
import type { StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"
useStudioEnv()
const STUDIO = "../../vendor/src/lib/studio"
const { buildDiagramSvg, routeEdges, placeDiagram } = await import(`${STUDIO}/engine/diagram/build`)
const { lintDiagramGeometry } = await import(`${STUDIO}/engine/diagram/fit/lint`)
const { familyRoute, familyLaysRoutes } = await import(`${STUDIO}/engine/diagram/build/family-decor`)
const { Sheet } = await import(`${STUDIO}/engine/diagram/core/sheet`)
const { DIAGRAM_LAYOUTS } = await import(`${STUDIO}/contract/dispatch`)
const spec = await import(`${STUDIO}/engine/diagram/core/spec`)

type J = Record<string, any>
const fx = (name: string): StudioDiagramV1 => JSON.parse(readFileSync(join(import.meta.dir, "fixtures", `${name}.json`), "utf8"))
const at = (s: StudioDiagramV1, w: number) => ({ ...s, width_mm: w }) as StudioDiagramV1
const build = (s: StudioDiagramV1) => buildDiagramSvg(s, { release: true })

/** The empty edge-label band (knockout rect + empty text) the pending build/svg.ts request stops drawing. */
const stripEmptyLabels = (svg: string) => svg.replace(/<rect [^>]*fill="[^"]*"\/>\s*<text [^>]*><\/text>\s*/g, "")

const BUILDS = [
  ["dg_gatetree_row", 128],
  ["dg_gatetree_row", 166],
  ["dg_gatetree_small", 128],
  ["dg_gatetree_small", 166],
  ["dg_gatetree", 166],
] as const

function nodeRects(svg: string): Map<string, { x: number; y: number; w: number; h: number }> {
  const out = new Map<string, { x: number; y: number; w: number; h: number }>()
  for (const m of svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" data-node="([^"]+)"/g))
    if (!out.has(m[5])) out.set(m[5], { x: +m[1], y: +m[2], w: +m[3], h: +m[4] })
  return out
}

/** Glyph paths in drawing order with their gate type and bounding box (path coordinates). */
function glyphs(svg: string): Array<{ gate: string; x0: number; x1: number; y0: number; y1: number }> {
  return [...svg.matchAll(/<path d="([^"]+)"[^>]*data-gate="(and|or)"/g)].map((m) => {
    // M/L/Q points as written; the AND arc "A r ry 0 0 1 x y" adds its end point and its apex (y - ry)
    const pts: number[][] = []
    for (const seg of m[1].matchAll(/([MLQA])([^MLQAZ]*)/g)) {
      const v = seg[2].trim().split(/\s+/).map(Number)
      if (seg[1] === "A") pts.push([v[5], v[6]], [v[5] - v[0], v[6] - v[1]])
      else for (let i = 0; i + 1 < v.length; i += 2) pts.push([v[i], v[i + 1]])
    }
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1])
    return { gate: m[2], x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
  })
}

describe("row 66a: full builds of the three fixtures", () => {
  for (const [name, w] of BUILDS) {
    test(`${name} @${w}: one glyph per gate, under and touching its parent; lint zero apart from the pending "" bands`, () => {
      const s = at(fx(name), w)
      const r = build(s)
      // glyphs: one per gate_type node with 2+ children, same type, same order as the spec's nodes
      const kids = new Map<string, number>()
      for (const e of s.edges ?? []) kids.set(e.from, (kids.get(e.from) ?? 0) + 1)
      const gates = s.nodes.filter((n: J) => (kids.get(n.id) ?? 0) >= 2)
      const gl = glyphs(r.svg)
      expect(gl.map((g) => g.gate).sort()).toEqual(gates.map((n: J) => n.gate_type).sort())
      const rects = nodeRects(r.svg)
      for (const n of gates as J[]) {
        const b = rects.get(n.id)!
        const g = gl.find((x) => x.gate === n.gate_type && Math.abs((x.x0 + x.x1) / 2 - (b.x + b.w / 2)) < 0.2) // 0.2: a box on the sheet edge is drawn 0.23 mm inset (stroke inside the canvas)
        if (!g) throw new Error(`${n.id}: no ${n.gate_type} glyph centred at ${b.x + b.w / 2}: ${JSON.stringify(gl)}`)
        expect(g!.y0).toBeCloseTo(b.y + b.h, 1) // top of the glyph (dome or point) on the parent's bottom edge
      }
      // geometry
      const raw = lintDiagramGeometry(r.svg)
      expect(raw.defects.filter((d: J) => !(d.kind === "labelCollision" && d.text === ""))).toEqual([])
      expect(raw.counts.edgeSharedRun ?? 0).toBe(0)
      expect(lintDiagramGeometry(stripEmptyLabels(r.svg)).score).toBe(0)
      expect((r.report.geometry ?? []).map((i: J) => i.checkId)).not.toContain("GEOM_EDGE_SHARED")
    })
  }

  test("deterministic: two builds give the same SVG bytes", () => {
    for (const [name, w] of BUILDS) expect(build(at(fx(name), w)).svg).toBe(build(at(fx(name), w)).svg)
  })

  test("dg_gatetree at 128 mm is refused DATUM-37-sheet with the width-full / offpage advice", () => {
    let err: J | undefined
    try {
      build(at(fx("dg_gatetree"), 128))
    } catch (e) {
      err = e as J
    }
    expect(String(err?.message)).toContain("DATUM-37-sheet")
    expect(String(err?.message)).toContain("pakai width full, atau pindahkan subpohon ke gambar kedua dengan konektor offpage")
  })

  test("the glyph shapes: AND half-disc on a flat base, OR shield with a concave base", () => {
    const svg = build(at(fx("dg_gatetree_small"), 166)).svg
    const and = /<path d="(M [^"]+)"[^>]*data-gate="and"/.exec(svg)![1]
    const or = /<path d="(M [^"]+)"[^>]*data-gate="or"/.exec(svg)![1]
    expect(and).toMatch(/^M [\d.]+ [\d.]+ L [\d.]+ [\d.]+ A [\d.]+ [\d.]+ 0 0 1 [\d.]+ [\d.]+ L [\d.]+ [\d.]+ Z$/)
    expect(or).toMatch(/^M [\d.]+ [\d.]+ Q( [\d.]+){4} Q( [\d.]+){4} Q( [\d.]+){4} Z$/)
  })
})

describe("row 66a: routes come from the layout (laysRoutes)", () => {
  test("routeEdges on a placed sheet returns layout.routes, not the router's", () => {
    const s = at(fx("dg_gatetree_small"), 166)
    expect(familyLaysRoutes(s)).toBe(true)
    const p = placeDiagram(s, new Sheet(166), DIAGRAM_LAYOUTS)
    const own = familyRoute(s, p).map((e: J) => JSON.stringify(e.points))
    expect(routeEdges(s, p.sheet).map((e: J) => JSON.stringify(e.points))).toEqual(own)
  })
})

describe("row 66a: bad input (DATUM-47, DATUM-48, P1-gatetree)", () => {
  const base = () => JSON.parse(JSON.stringify(fx("dg_gatetree_small"))) as J
  const fails = (s: J) => spec.validateSpec(s).filter((i: J) => i.status === "FAIL").map((i: J) => i.checkId)
  const cases: Array<[string, (s: J) => void, string]> = [
    ["two roots", (s) => s.nodes.push({ id: "X", label: "Akar kedua", class: {} }), "DATUM-47"],
    ["labelled edge", (s) => (s.edges[0].label = "p 0.1"), "DATUM-47"],
    ["gate without gate_type", (s) => delete s.nodes.find((n: J) => n.id === "A").gate_type, "DATUM-48"],
    ["prob on a gate", (s) => (s.nodes.find((n: J) => n.id === "A").prob = 0.2), "DATUM-48"],
    ["gate_type on a layered figure", (s) => ((s.family = "layered"), (s.edges = s.edges.map((e: J) => ({ ...e, label: "x" })))), "P1-gatetree"],
  ]
  for (const [what, edit, code] of cases)
    test(`${what} fails ${code} and the build refuses`, () => {
      const s = base()
      edit(s)
      expect(fails(s)).toContain(code)
      expect(() => build(s as StudioDiagramV1)).toThrow()
    })
})
