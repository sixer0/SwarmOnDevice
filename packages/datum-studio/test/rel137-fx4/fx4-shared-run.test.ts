// Swarm 1.3.7 row FX-4 (C75, finding F119-1). Owner sample 12.3 at 166 mm drew `core -> nvr` (Switch Inti -> Server
// Rekam) down x 101.33 to y 147.64 and `vms -> ops` (Server VMS -> Konsol Operator) on from that point, so the two
// connectors read as ONE line (VMS -> Rekam crossed by Inti -> Konsol) and no engine check said so.
// (1) New T-03 lint kind `edgeSharedRun` (check id GEOM_EDGE_SHARED, fails FIGURE_FIT): two different connectors whose
//     collinear pieces meet end to end or overlap by at most 1 mm (a longer overlap stays `edgeCollinear`). A bundle
//     (same start node or same end node) and a meeting point on a node are exempt.
// (2) Router: build/route.ts `tierFacingSides` (row 42d) also enters on a shared run and keeps a facing pair
//     (bottom -> top) when the shared runs drop; 12.3 comes out with `core -> nvr` bottom -> top, as the corpus draws it.
// Red before FX-4: the kind did not exist (the row 119 paths below gave no defect) and 12.3 kept the joined routes.
import { useStudioEnv } from "../ported/_env"
useStudioEnv()
import { describe, expect, test } from "bun:test"
import { SAMPLES, sampleSpec } from "../rel137-row42/corpus-adapter"
import { buildOutcome } from "../rel137-row42/measure-corpus"

type J = Record<string, any>
// Namespace imports, so a run on the engine before FX-4 fails on assertions, not on a missing export.
const lint = (await import("../../vendor/src/lib/studio/engine/diagram/fit/lint")) as J
const fitMod = (await import("../../vendor/src/lib/studio/engine/diagram/build/autofit")) as J
const checks = (await import("../../src/mcp-host/verify/static-checks")) as J

const KIND = "edgeSharedRun"
const GEOM = "GEOM_EDGE_SHARED"

const svgOf = (body: string, w = 170, h = 210) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}">\n<rect x="0" y="0" width="${w}" height="${h}" fill="#FCFCFB"/>\n${body}\n</svg>`
const link = (d: string) => `<path d="${d}" fill="none" stroke="#101418" stroke-width="0.45" marker-end="url(#head-data)" data-mark="link"/>`
const node = (id: string, x: number, y: number, w: number, h: number) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" data-node="${id}" fill="none" stroke="#2B3640" stroke-width="0.45" data-mark="node"/>`
const shared = (svg: string) => (lint.lintDiagramGeometry(svg).defects as J[]).filter((d) => d.kind === KIND)

// four nodes: n1 left top, n2 right middle, n3 left middle, n4 right bottom
const NODES = [node("n1", 0, 15, 10, 10), node("n2", 40, 45, 10, 10), node("n3", 10, 45, 10, 10), node("n4", 40, 65, 10, 10)].join("\n")
const L1 = "M 10 20 L 30 20 L 30 50 L 40 50" // n1 -> n2

// The two link paths and four node boxes of 12.3 at 166 mm as row 119 rendered them (verification/119/12_3_w166.direct.svg).
const ROW119 = [
  node("core", 42.67, 95.25, 53.33, 19.05),
  node("vms", 42.67, 138.11, 53.33, 19.05),
  node("nvr", 106.67, 138.11, 53.33, 19.05),
  node("ops", 106.67, 180.97, 53.33, 19.05),
  link("M 96.0 107.95 L 101.33 107.95 L 101.33 147.64 L 106.67 147.64"),
  link("M 96.0 147.64 L 101.33 147.64 L 101.33 190.5 L 106.67 190.5"),
].join("\n")

describe("FX-4 (1): lint kind edgeSharedRun / GEOM_EDGE_SHARED", () => {
  test("the kind is registered, outside score, and fails FIGURE_FIT", () => {
    expect(lint.DIAGRAM_DEFECT_KINDS).toContain(KIND)
    expect(checks.DIAGRAM_FAIL_KINDS.has(KIND)).toBe(true)
    const g = lint.lintDiagramGeometry(svgOf(ROW119))
    expect(g.counts[KIND]).toBe(1)
    expect(g.score).toBe(0) // T-03 kind: auto-fit's score is unchanged by it
    expect((fitMod.diagramGeometryIssues(g) as J[]).map((i) => i.checkId)).toContain(GEOM)
  })

  test("12.3 as row 119 rendered it: the two connectors meet end to end at (101.33, 147.64)", () => {
    const d = shared(svgOf(ROW119))
    expect(d).toHaveLength(1)
    expect(d[0].text).toBe("konektor 0")
    expect(d[0].other).toBe("konektor 1 @ x 101.33, y 147.64")
    expect(d[0].amount).toBeCloseTo(82.55, 2) // the one line the reader sees: y 107.95 .. 190.5
  })

  test("two connectors meeting end to end (both bends at one point) are one defect per pair", () => {
    expect(shared(svgOf(`${NODES}\n${link(L1)}\n${link("M 20 50 L 30 50 L 30 70 L 40 70")}`))).toHaveLength(1)
  })

  test("a bundle (both start at n1) is exempt", () => {
    expect(shared(svgOf(`${NODES}\n${link(L1)}\n${link("M 10 22 L 20 22 L 20 50 L 30 50 L 30 70 L 40 70")}`))).toHaveLength(0)
  })

  test("a gap above 0.6 mm, a plain crossing and a long overlap (edgeCollinear) are not shared runs", () => {
    const gap = `${NODES.replace('data-node="n3"', 'data-node="n3b"')}\n${link(L1)}\n${link("M 20 52 L 30 52 L 30 70 L 40 70")}`
    expect(shared(svgOf(gap))).toHaveLength(0)
    expect(shared(svgOf(`${NODES}\n${link(L1)}\n${link("M 20 35 L 40 35")}`))).toHaveLength(0)
    const over = svgOf(`${NODES}\n${link(L1)}\n${link("M 20 40 L 30 40 L 30 70 L 40 70")}`)
    expect(shared(over)).toHaveLength(0)
    expect(lint.lintDiagramGeometry(over).counts.edgeCollinear).toBeGreaterThan(0)
  })

  test("sharedRuns (the router's view): ends of one node pair are a bundle; unknown ends are not", () => {
    const a = [[10, 20], [30, 20], [30, 50], [40, 50]] as const
    const b = [[20, 50], [30, 50], [30, 70], [40, 70]] as const
    expect(lint.sharedRuns([a, b])).toHaveLength(1)
    expect(lint.sharedRuns([a, b], [["x", "y"], ["x", "z"]])).toHaveLength(0)
    expect(lint.sharedRuns([a, b], [["x", "y"], ["w", "z"]])).toHaveLength(1)
    expect(lint.sharedRuns([a, b], undefined, () => true)).toHaveLength(0)
  })
})

describe("FX-4 (2): the router gives 12.3 separate lanes", () => {
  test(`${SAMPLES[0]} at 166 mm: no GEOM_EDGE_SHARED, core -> nvr leaves core by its bottom and enters nvr from the top`, async () => {
    const a = sampleSpec(SAMPLES[0], 166)
    const o = await buildOutcome(a, true)
    expect(o.defects).toEqual(["CAPTION_WRAP"])
    expect(lint.lintDiagramGeometry(o.svg!).counts[KIND]).toBe(0)
    const i = (a.spec as J).edges.findIndex((e: J) => e.from === "core" && e.to === "nvr")
    const d = new RegExp(`<path d="([^"]+)"[^>]*data-mark="link"[^>]*data-index="${i}"`).exec(o.svg!)?.[1]
    expect(d).toBeDefined()
    const pts = [...d!.matchAll(/(-?[0-9.]+) (-?[0-9.]+)/g)].map((p) => [Number(p[1]), Number(p[2])])
    const rect = (id: string) => {
      const m = new RegExp(`<rect x="([0-9.]+)" y="([0-9.]+)" width="([0-9.]+)" height="([0-9.]+)" data-node="${id}"`).exec(o.svg!)
      const [x, y, w, h] = m!.slice(1).map(Number)
      return { x, y, w, h }
    }
    const core = rect("core")
    const nvr = rect("nvr")
    expect(pts[0][1]).toBeCloseTo(core.y + core.h, 1)
    expect(pts[pts.length - 1][1]).toBeLessThanOrEqual(nvr.y + 0.05)
    expect(pts[pts.length - 1][0]).toBeGreaterThan(nvr.x)
  })
})
