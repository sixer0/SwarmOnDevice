// Swarm 1.3.8 row 68 (F11-B 3.1.3 rules 2-7, tests T-R4..T-R6): the rack elevation render (build/decor/rack.ts).
// T-R4 both elevation fixtures build at 128 and 166 mm with zero defects (geometry lint score 0, no FAIL, no GEOM_*,
// no AUTO_FIT) and the drawing has what rules 2-6 ask: U ruler every U with U1 at the floor, header, rack frame,
// leaders (orthogonal, from the box's right side, label at the layout's baseline, no inner text), half-depth rule and
// suffix; deterministic bytes. T-R5 DATUM-49 reports the two uncovered runs of dg_rack_elev_net (REPORT, never in
// `checksRun`), each run hatched and labelled; the totals line sums kw/kg with the decimal comma and "(sebagian)".
// T-R6 legacy guard: dg_rack.json (no `units`) renders the b14aa8750a sha already in clean-svg-manifest.json (`fitted`) and the
// decor module adds nothing to it.
import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { useStudioEnv } from "../ported/_env"
import type { StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"
useStudioEnv()
const STUDIO = "../../vendor/src/lib/studio"
const { buildDiagramSvg, placeDiagram } = await import(`${STUDIO}/engine/diagram/build`)
const { lintDiagramGeometry } = await import(`${STUDIO}/engine/diagram/fit/lint`)
const { familyDecorSvg, familyNodeSvg } = await import(`${STUDIO}/engine/diagram/build/family-decor`)
const { Sheet } = await import(`${STUDIO}/engine/diagram/core/sheet`)
const { DIAGRAM_LAYOUTS } = await import(`${STUDIO}/contract/dispatch`)

type J = Record<string, any>
const fx = (name: string): StudioDiagramV1 => JSON.parse(readFileSync(join(import.meta.dir, "fixtures", `${name}.json`), "utf8"))
const at = (s: StudioDiagramV1, w: number) => ({ ...s, width_mm: w }) as StudioDiagramV1
const build = (s: StudioDiagramV1) => buildDiagramSvg(s, { release: true })
const sha256 = (s: string) => createHash("sha256").update(s).digest("hex")
/** Placement + layout geometry of a spec (what the decor module reads). */
const placed = (s: StudioDiagramV1) => placeDiagram(s, new Sheet(Number(s.width_mm)), DIAGRAM_LAYOUTS)
/** The drawing band (translate group) holds the figure in layout coordinates. */
const texts = (svg: string) => [...svg.matchAll(/<text ([^>]*)>([^<]*)<\/text>/g)].map((m) => ({ attrs: m[1], text: m[2], x: +/\bx="([-\d.]+)"/.exec(m[1])![1], y: +/\by="([-\d.]+)"/.exec(m[1])![1] }))

const BUILDS = [
  ["dg_rack_elev_gpu", 166],
  ["dg_rack_elev_gpu", 128],
  ["dg_rack_elev_net", 166],
  ["dg_rack_elev_net", 128],
] as const

describe("row 68 T-R4: both elevation fixtures build with zero defects", () => {
  for (const [name, w] of BUILDS) {
    test(`${name} @${w}: lint score 0, no FAIL / GEOM_* / AUTO_FIT`, () => {
      const r = build(at(fx(name), w))
      const lint = lintDiagramGeometry(r.svg)
      expect(lint.defects).toEqual([])
      expect(lint.score).toBe(0)
      expect(r.report.issues.filter((i: J) => i.status === "FAIL")).toEqual([])
      expect((r.report.geometry ?? []).map((g: J) => g.checkId).filter((c: string) => c === "AUTO_FIT" || c.startsWith("GEOM_"))).toEqual([])
      expect(r.report.checksRun).toContain("P1-rack")
    })

    test(`${name} @${w}: ruler, header, frame, leaders and inside labels as the layout placed them`, () => {
      const s = at(fx(name), w)
      const g = placed(s).layout.rack as J
      const svg = build(s).svg
      const t = texts(svg)
      // U ruler: one number per U, right-aligned left of the rack body, U1 lowest (rule 1, 2)
      const ruler = t.filter((x) => /^\d+$/.test(x.text) && x.attrs.includes('text-anchor="end"') && x.x < g.rackX)
      expect(ruler.map((x) => +x.text)).toEqual(Array.from({ length: g.units }, (_, i) => i + 1))
      expect(ruler.every((x, i) => i === 0 || x.y < ruler[i - 1].y)).toBe(true)
      expect(ruler[0].y).toBeGreaterThan(g.rackBottom - g.uMm)
      expect(ruler[0].y).toBeLessThan(g.rackBottom)
      // header (rule 3): face, height and the numbering direction, above the rack top
      const head = t.find((x) => x.text.startsWith("MUKA "))!
      expect(head.text).toBe(g.headerText.toUpperCase())
      expect(head.text).toContain("U DIHITUNG DARI BAWAH")
      expect(head.y).toBeLessThan(g.rackTop)
      // rack frame: the four sides of the body
      for (const [x1, y1, x2, y2] of [
        [g.rackX, g.rackTop, g.rackX + g.rackW, g.rackTop],
        [g.rackX, g.rackBottom, g.rackX + g.rackW, g.rackBottom],
      ])
        expect(svg).toMatch(new RegExp(`<line x1="${+x1.toFixed(2)}(\\.0)?" y1="${+y1.toFixed(2)}(\\.0)?" x2="${+x2.toFixed(2)}(\\.0)?" y2="${+y2.toFixed(2)}(\\.0)?"|<line x1="${+x2.toFixed(2)}(\\.0)?" y1="${+y2.toFixed(2)}(\\.0)?" x2="${+x1.toFixed(2)}(\\.0)?" y2="${+y1.toFixed(2)}(\\.0)?"`))
      // leaders (rule 4): one hair path per leader device, from the box's right side, orthogonal, text right of it
      const paths = [...svg.matchAll(/<path d="([^"]+)"[^>]*data-leader="([^"]+)"/g)].map((m) => ({ id: m[2], pts: [...m[1].matchAll(/[ML] ([-\d.]+) ([-\d.]+)/g)].map((q) => [+q[1], +q[2]]) }))
      expect(paths.map((p) => p.id)).toEqual(g.leaders.map((l: J) => l.id))
      expect(g.leaders.length).toBeGreaterThan(0)
      for (const l of g.leaders as J[]) {
        const p = paths.find((x) => x.id === l.id)!
        expect(p.pts[0][0]).toBeCloseTo(g.rackX + g.rackW, 1)
        for (let i = 1; i < p.pts.length; i++) expect(p.pts[i][0] === p.pts[i - 1][0] || p.pts[i][1] === p.pts[i - 1][1]).toBe(true)
        expect(p.pts.at(-1)![0]).toBeLessThan(l.textX)
        const lab = t.find((x) => x.text.startsWith(l.label) && Math.abs(x.x - l.textX) < 0.06)!
        expect(lab.y).toBeCloseTo(l.labelBaseline, 1)
        if (l.sub) expect(t.some((x) => x.text === l.sub && Math.abs(x.y - l.subBaseline) < 0.06)).toBe(true)
        // the box keeps its outline (data-node) and has no text inside it
        const d = g.devices.find((v: J) => v.id === l.id)
        expect(svg).toContain(`data-node="${l.id}"`)
        expect(t.some((x) => x.x > d.x && x.x < d.x + d.w && x.y > d.y && x.y < d.y + d.h)).toBe(false)
      }
      // inside devices (size >= 2, text fits): label inside their box, no leader
      for (const d of (g.devices as J[]).filter((v) => v.inside)) {
        const n = s.nodes.find((v) => v.id === d.id)!
        expect(t.some((x) => x.text.startsWith(n.label) && x.y > d.y && x.y < d.y + d.h)).toBe(true)
        expect(paths.some((p) => p.id === d.id)).toBe(false)
      }
    })
  }

  test("dg_rack_elev_gpu: the five 1U devices at U38-U42 are the leaders at the top, in rack order", () => {
    for (const w of [128, 166]) {
      const g = placed(at(fx("dg_rack_elev_gpu"), w)).layout.rack as J
      expect(g.leaders.slice(0, 5).map((l: J) => l.id)).toEqual(["pp", "mgmt", "leafa", "leafb", "cm"])
    }
  })

  test("dg_rack_elev_net: the half-depth device gets the dashed rule and the ' · ½ dalam' suffix", () => {
    for (const w of [128, 166]) {
      const s = at(fx("dg_rack_elev_net"), w)
      const g = placed(s).layout.rack as J
      const svg = build(s).svg
      const fw = g.devices.find((d: J) => d.id === "fw")
      expect(fw.halfDepth).toBe(true)
      const x = +(fw.x + fw.w - 1.2).toFixed(2)
      expect(svg).toMatch(new RegExp(`<line x1="${x}(\\.0)?" y1="[\\d.]+" x2="${x}(\\.0)?" y2="[\\d.]+" fill="none" stroke="#[0-9A-F]+" stroke-width="[\\d.]+" stroke-dasharray="0.6,0.4"/>`))
      expect(svg).toContain("Firewall FW07 · ½ dalam")
      expect(svg.match(/½ dalam/g)!.length).toBe(1)
    }
  })

  test("deterministic: two builds give the same SVG bytes", () => {
    for (const [name, w] of BUILDS) expect(build(at(fx(name), w)).svg).toBe(build(at(fx(name), w)).svg)
  })
})

describe("row 68 T-R5: empty runs (DATUM-49) and the totals line", () => {
  test("dg_rack_elev_net: DATUM-49 reports U3-U5 and U8-U9, REPORT only, never in checksRun; each run hatched and labelled", () => {
    for (const w of [128, 166]) {
      const r = build(at(fx("dg_rack_elev_net"), w))
      const d49 = (r.report.geometry ?? []).filter((g: J) => g.checkId === "DATUM-49")
      expect(d49.map((g: J) => [g.status, g.detail])).toEqual([
        ["REPORT", "DATUM-49: U3-U5 kosong tanpa simpul Panel penutup"],
        ["REPORT", "DATUM-49: U8-U9 kosong tanpa simpul Panel penutup"],
      ])
      expect(r.report.checksRun).not.toContain("DATUM-49")
      expect(r.report.issues.some((i: J) => i.checkId === "DATUM-49" && i.status === "FAIL")).toBe(false)
      const g = placed(at(fx("dg_rack_elev_net"), w)).layout.rack as J
      for (const e of g.empty as J[]) {
        const t = texts(r.svg).find((x) => x.text === e.text)!
        expect(t.y).toBeGreaterThan(e.y)
        expect(t.y).toBeLessThan(e.y + e.h)
      }
      expect(texts(r.svg).filter((x) => x.text.startsWith("kosong U")).map((x) => x.text)).toEqual(["kosong U3-U5", "kosong U8-U9"])
      // hatch groups: two per run (left and right of the text)
      expect(r.svg.match(/data-hatch="45"/g)!.length).toBe(4)
    }
  })

  test("dg_rack_elev_gpu is fully covered: no DATUM-49, no hatch", () => {
    const r = build(fx("dg_rack_elev_gpu"))
    expect((r.report.geometry ?? []).some((g: J) => g.checkId === "DATUM-49")).toBe(false)
    expect(r.svg).not.toContain("data-hatch")
  })

  test("totals: sums with the decimal comma, '(sebagian)' where a node lacks the value, under the rack", () => {
    const cases: Array<[string, string]> = [
      ["dg_rack_elev_gpu", "Total 21,4 kW (sebagian) · 310 kg (sebagian) [DITURUNKAN]"],
      ["dg_rack_elev_net", "Total 0,9 kW (sebagian) · 72 kg [DITURUNKAN]"],
    ]
    for (const [name, want] of cases)
      for (const w of [128, 166]) {
        const s = at(fx(name), w)
        const g = placed(s).layout.rack as J
        const t = texts(build(s).svg).find((x) => x.text.startsWith("Total "))!
        expect(t.text).toBe(want)
        expect(t.y).toBeGreaterThan(g.rackBottom)
      }
  })

  test("no kw/kg on any node: no totals line", () => {
    const s = JSON.parse(JSON.stringify(fx("dg_rack_elev_net")))
    for (const n of s.nodes) delete n.kw, delete n.kg
    expect(build(s).svg).not.toContain(">Total ")
  })
})

describe("row 68 T-R6: legacy rack bytes unchanged", () => {
  const PARITY = join(import.meta.dir, "..", "ported", "_fixtures", "tests", "parity", "fixtures", "diagram", "dg_rack.json")
  const MANIFEST = join(import.meta.dir, "..", "ported", "figures", "__fixtures__", "clean-svg-manifest.json")
  test("dg_rack.json renders the clean-svg-manifest sha (release and draft)", () => {
    // dg_rack sits in the manifest's `fitted` part (its first render is not lint-clean); either part pins bytes
    const j = JSON.parse(readFileSync(MANIFEST, "utf8"))
    const m = { ...j.renders, ...j.fitted }
    expect(m["diagram/dg_rack.json@rel"]).toMatch(/^[0-9a-f]{64}$/)
    const s = JSON.parse(readFileSync(PARITY, "utf8"))
    expect(sha256(buildDiagramSvg(JSON.parse(JSON.stringify(s)), { release: true }).svg)).toBe(m["diagram/dg_rack.json@rel"])
    expect(sha256(buildDiagramSvg(JSON.parse(JSON.stringify(s)), { release: false }).svg)).toBe(m["diagram/dg_rack.json@draft"])
  })

  test("the decor module draws nothing for a legacy rack", () => {
    const s = JSON.parse(readFileSync(PARITY, "utf8")) as StudioDiagramV1
    const p = placed(s)
    expect(p.layout.rack).toBeUndefined()
    expect(familyDecorSvg(s, p, p.sheet, Number(s.width_mm))).toEqual([])
    for (const nd of p.sheet.nodes.values()) expect(familyNodeSvg(s, nd, p)).toBeNull()
  })
})
