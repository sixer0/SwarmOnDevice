// Swarm 1.3.8 row 70b (F11-B 3.3.2 rules 4-7, 10.1 T-T3): the timeline render and its edges. Full builds of the two
// reference fixtures (dg_timeline = Gambar 15.2 rebuilt, dg_timeline_schedule = M603 Fig 29.6 reduced) at 128 and
// 166 mm with zero geometry defects; uncertain items are hatched bars; interactions are vertical lines (family
// decoration, rule 7 look); dependencies are orthogonal finish-to-start connectors from the family route hook; the
// status line is drawn; two builds give the same bytes; a placed sheet alone does not route a timeline.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { useStudioEnv } from "../ported/_env"
import type { StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"
useStudioEnv()
const STUDIO = "../../vendor/src/lib/studio"
const { buildDiagramSvg, routeEdges, placeDiagram } = await import(`${STUDIO}/engine/diagram/build`)
const { lintDiagramGeometry } = await import(`${STUDIO}/engine/diagram/fit/lint`)
const { familyLaysRoutes } = await import(`${STUDIO}/engine/diagram/build/family-decor`)
const route = await import(`${STUDIO}/engine/diagram/build/decor/timeline-route`)
const { Sheet } = await import(`${STUDIO}/engine/diagram/core/sheet`)
const { DIAGRAM_LAYOUTS } = await import(`${STUDIO}/contract/dispatch`)
const { validateSpec } = await import(`${STUDIO}/engine/diagram/core/spec`)

type J = Record<string, any>
const fx = (name: string): StudioDiagramV1 => JSON.parse(readFileSync(join(import.meta.dir, "fixtures", `${name}.json`), "utf8"))
const at = (s: StudioDiagramV1, w: number) => ({ ...s, width_mm: w }) as StudioDiagramV1
const build = (s: StudioDiagramV1) => buildDiagramSvg(s, { release: true })
const geo = (s: StudioDiagramV1) => placeDiagram(s, new Sheet(s.width_mm), DIAGRAM_LAYOUTS).layout.timeline
const num = (v: string) => Number(v)
/** Rule 7: the dependency's first run right of the source item (mm). */
const DEPENDENCY_RUN_MM = 1.2

const BUILDS = [
  ["dg_timeline", 128],
  ["dg_timeline", 166],
  ["dg_timeline_schedule", 128],
  ["dg_timeline_schedule", 166],
] as const

/** Connector paths (`data-mark="link"`) as point lists. */
function links(svg: string): number[][][] {
  return [...svg.matchAll(/<path d="([^"]+)"[^>]*data-mark="link"/g)].map((m) =>
    [...m[1].matchAll(/[ML]\s*(-?[\d.]+)\s+(-?[\d.]+)/g)].map((q) => [num(q[1]), num(q[2])]),
  )
}

describe("row 70b T-T3: full builds of the two fixtures", () => {
  for (const [name, w] of BUILDS) {
    test(`${name} @${w}: spec clean, zero geometry defects, every item drawn on its marker`, () => {
      const s = at(fx(name), w)
      expect(validateSpec(s).filter((i: J) => i.status === "FAIL")).toEqual([])
      const r = build(s)
      const lint = lintDiagramGeometry(r.svg)
      expect(lint.defects).toEqual([])
      expect(lint.score).toBe(0)
      expect((r.report.geometry ?? []).filter((i: J) => i.status === "FAIL")).toEqual([])
      const t = geo(s)
      for (const n of s.nodes as J[]) {
        const it = t.items[n.id]
        expect(r.svg).toContain(`data-node="${n.id}"`)
        expect(r.svg).toContain(`>${n.label}</text>`)
        if (it.kind === "point") expect(r.svg).toMatch(new RegExp(`<circle cx="[\\d.]+" cy="[\\d.]+" r="0.9" data-node="${n.id}"`))
        if (it.kind === "milestone") expect(r.svg).toMatch(new RegExp(`<polygon points="[^"]+" data-node="${n.id}"`))
      }
    })
  }

  test("deterministic: two builds give the same SVG bytes", () => {
    for (const [name, w] of BUILDS) expect(build(at(fx(name), w)).svg).toBe(build(at(fx(name), w)).svg)
  })
})

describe("row 70b T-T3: items, interactions, dependencies, status line", () => {
  test("uncertain items are hatched bars over their range (GD-15-15)", () => {
    const s = fx("dg_timeline")
    const svg = build(s).svg
    const t = geo(s)
    for (const id of ["e2", "e4"]) {
      const it = t.items[id]
      expect(it.kind).toBe("range")
      const m = svg.match(new RegExp(`<rect x="([\\d.]+)" y="[\\d.]+" width="([\\d.]+)" height="3.0" data-node="${id}"[^>]*data-range="uncertain"`))!
      expect(m).not.toBeNull()
      expect(num(m[1])).toBeCloseTo(it.x0, 1)
      expect(num(m[1]) + num(m[2])).toBeCloseTo(it.x1, 1)
    }
    expect((svg.match(/data-hatch="45"/g) ?? []).length).toBeGreaterThanOrEqual(2)
  })

  test("interactions (two points at the same time) are vertical lines ink700 0.35, not connectors; labels beside them", () => {
    const s = fx("dg_timeline")
    const svg = build(s).svg
    const t = geo(s)
    const inter = route.timelineInteractions(s, t)
    expect(inter.map((k: J) => `${k.edge.from}-${k.edge.to}`)).toEqual(["e1a-e1b", "e3b-e3c"])
    for (const k of inter) {
      expect(svg).toContain(`<line x1="${+k.x.toFixed(2)}" y1="${+k.y0.toFixed(2)}" x2="${+k.x.toFixed(2)}" y2="${+k.y1.toFixed(2)}" fill="none" stroke="#2B3640" stroke-width="0.35"/>`)
      expect(svg).toContain(`>${k.edge.label}</text>`)
    }
    expect(links(svg)).toEqual([]) // no routed connector in this fixture
    expect(route.timelineRoute(s, placeDiagram(s, new Sheet(166), DIAGRAM_LAYOUTS))).toEqual([])
  })

  test("dependencies are orthogonal finish-to-start connectors: source end, 1.2 mm right, down, right into the start", () => {
    const s = fx("dg_timeline_schedule")
    const svg = build(s).svg
    const t = geo(s)
    const paths = links(svg)
    expect(paths.length).toBe(4)
    ;(s.edges as J[]).forEach((e, i) => {
      const a = t.items[e.from]
      const b = t.items[e.to]
      const p = paths[i]
      expect(p[0][0]).toBeCloseTo(a.x1, 1)
      expect(p[0][1]).toBeCloseTo(a.lineY, 1)
      expect(p[1][0]).toBeCloseTo(a.x1 + DEPENDENCY_RUN_MM, 1)
      for (let k = 1; k < p.length; k++) expect(p[k][0] === p[k - 1][0] || p[k][1] === p[k - 1][1]).toBe(true)
      expect(p[p.length - 1][1]).toBeCloseTo(b.lineY, 1)
      expect(p[p.length - 1][0]).toBeLessThanOrEqual(b.x0 + 0.01) // arrowhead trim may pull the end back
      expect(p[p.length - 1][0]).toBeGreaterThan(b.x0 - 1.5)
    })
    expect(svg).toContain('marker-end="url(#head-data)"')
  })

  test("zero lag: the vertical meets the target bar's top; a backward link turns beside the target", () => {
    const base = fx("dg_timeline_schedule")
    const s = { ...base, edges: [{ from: "t3", to: "t4", kind: "data", label: "FS" }] } as StudioDiagramV1 // Izin 1-4 -> Pengadaan 3-8 (overlap)
    const t = geo(s)
    const [r] = route.timelineRoute(s, placeDiagram(s, new Sheet(128), DIAGRAM_LAYOUTS))
    const a = t.items.t3
    const b = t.items.t4
    const xv = a.x1 + DEPENDENCY_RUN_MM
    expect(r.points).toEqual([[a.x1, a.lineY], [xv, a.lineY], [xv, b.lineY - t.marks.barMm / 2]])
    const back = { ...base, edges: [{ from: "t4", to: "t3", kind: "data", label: "FS" }] } as StudioDiagramV1 // target left of source
    const [rb] = route.timelineRoute(back, placeDiagram(back, new Sheet(128), DIAGRAM_LAYOUTS))
    const last = rb.points[rb.points.length - 1]
    expect(last).toEqual([a.x0, a.lineY]) // enters Izin's start from the left
    for (let k = 1; k < rb.points.length; k++) expect(rb.points[k][0] === rb.points[k - 1][0] || rb.points[k][1] === rb.points[k - 1][1]).toBe(true)
  })

  test("status line: dashed signal 0.35 across all lanes at status_at, label 'status 8' at the top", () => {
    const s = fx("dg_timeline_schedule")
    const svg = build(s).svg
    const st = geo(s).status
    expect(st.text).toBe("status 8")
    // dashed segments at st.x from the top to the bottom; gaps only behind item labels ("Sipil" starts at week 8)
    const segs = [...svg.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" fill="none" stroke="#B45309" stroke-width="0.35" stroke-dasharray="3.2,1.6"\/>/g)]
      .map((m) => [num(m[1]), num(m[2]), num(m[3]), num(m[4])])
    expect(segs.length).toBeGreaterThanOrEqual(2)
    for (const g of segs) expect([g[0], g[2]]).toEqual([+st.x.toFixed(2), +st.x.toFixed(2)])
    expect(segs[0][1]).toBeCloseTo(st.top, 1)
    expect(segs[segs.length - 1][3]).toBeCloseTo(st.bottom, 1)
    expect(svg).toMatch(new RegExp(`<text x="${st.x.toFixed(1)}" y="[\\d.]+"[^>]*>Sipil</text>`)) // label not moved off its start
    expect(svg).toContain(">status 8</text>")
    expect(fx("dg_timeline").status_at).toBeUndefined()
    expect(build(fx("dg_timeline")).svg).not.toContain(">status ")
  })

  test("axis on top: caption names zone (absolute) or unit and origin (relative); milestones are diamonds; accent in signal", () => {
    expect(build(fx("dg_timeline")).svg).toContain(">Maret 2026 · waktu WIB</text>")
    const svg = build(fx("dg_timeline_schedule")).svg
    expect(svg).toMatch(/>[^<]*sejak minggu 0 = tanda tangan kontrak<\/text>/)
    expect((svg.match(/<polygon points="[^"]+" data-node="m\d"/g) ?? []).length).toBe(3)
    expect(svg).toMatch(/<rect [^>]*data-node="t1" data-mark="node" fill="#B45309"/)
  })

  test("routes come from the layout: laysRoutes, and routeEdges on a placed sheet gives the family routes", () => {
    const s = fx("dg_timeline_schedule")
    expect(familyLaysRoutes(s)).toBe(true)
    const placed = placeDiagram(s, new Sheet(128), DIAGRAM_LAYOUTS)
    const viaSheet = routeEdges(s, placed.sheet)
    expect(viaSheet.map((e: J) => e.points)).toEqual(route.timelineRoute(s, placed).map((e: J) => e.points))
  })
})

// 1.3.8 row 130i (F126-5): the status line breaks at least 0.8 mm clear of every item label box it would cross, and a
// run stopping at a label ends on a whole dash (3.2 on, 1.6 off), so no dash stub reaches into the label.
describe("row 130i: status line clear of item labels", () => {
  for (const w of [128, 166]) {
    test(`dg_timeline_schedule @${w}`, () => {
      const s = at(fx("dg_timeline_schedule"), w)
      const svg = build(s).svg
      const st = geo(s).status
      const segs = [...svg.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" fill="none" stroke="#B45309" stroke-width="0.35" stroke-dasharray="3.2,1.6"\/>/g)].map((m) => [num(m[2]), num(m[4])])
      const f = 2.081 // label size (5.9 pt) in mm
      const labels = [...svg.matchAll(/<text x="([\d.]+)" y="([\d.]+)" font-family="IBM Plex Mono" font-size="2.081" font-weight="400" fill="#101418" text-anchor="start">([^<]+)<\/text>/g)]
        .map((m) => ({ x0: num(m[1]), x1: num(m[1]) + m[3].length * 0.6 * f, top: num(m[2]) - f, bottom: num(m[2]) + 0.3 * f }))
        .filter((b) => b.x0 - 0.8 < st.x && st.x < b.x1 + 0.8)
      expect(labels.length).toBeGreaterThanOrEqual(2) // "Desain final" and "Sipil"
      for (const b of labels) for (const [y0, y1] of segs) expect(y1 <= b.top - 0.8 + 0.01 || y0 >= b.bottom + 0.8 - 0.01).toBe(true)
      for (const [y0, y1] of segs.slice(0, -1)) expect(((y1 - y0 + 1.6) / 4.8) % 1).toBeCloseTo(0, 1)
    })
  }
})
