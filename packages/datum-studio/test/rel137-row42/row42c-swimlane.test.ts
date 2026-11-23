// Swarm 1.3.7 row 42c (F10a, C21 owner sample 18.2, controller decision C39): the swimlane capacity layout "pack" wraps
// a lane snake-wise (layout-b/swimcap.ts `packCol`): an odd wrap row runs right to left, so the wrap connector is one
// short vertical link. Before, both wrapped layouts of 18.2 scored 1 (collinear wrap return, outline runs) and the row 158
// clean rule (U24 B, kept) refused the sample. Lattice, node width, gap and the "time" mode are unchanged.
import { describe, expect, test } from "bun:test"
import { useStudioEnv } from "../ported/_env"
import { sampleSpec } from "./corpus-adapter"
import { buildOutcome, type CorpusOutcome } from "./measure-corpus"
import { AT_CAPACITY, OVER_CAPACITY } from "../figure-capacity/fixtures"

useStudioEnv()

const SAMPLE = "Gambar 18.2 Swimlane SOP Alarm.json"
type Box = { x: number; y: number; w: number; h: number }

/** Node boxes from the SVG (rect or diamond polygon, `data-node`). */
function boxes(svg: string): Record<string, Box> {
  const out: Record<string, Box> = {}
  for (const m of svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"[^>]*data-node="([^"]+)"/g))
    out[m[5]] = { x: Number(m[1]), y: Number(m[2]), w: Number(m[3]), h: Number(m[4]) }
  for (const m of svg.matchAll(/<polygon points="([^"]+)"[^>]*data-node="([^"]+)"/g)) {
    const p = m[1].split(" ").map((xy) => xy.split(",").map(Number))
    const xs = p.map((q) => q[0])
    const ys = p.map((q) => q[1])
    out[m[2]] = { x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) }
  }
  return out
}
const autoFit = (o: CorpusOutcome) => (o.geometry ?? []).filter((g) => g.checkId === "AUTO_FIT").map((g) => String(g.detail)).join(" ")

describe("row 42c: owner sample 18.2 renders untrimmed", () => {
  test("166 mm: every node and connector drawn, capacity layout pack (time refused as not clean)", async () => {
    const a = sampleSpec(SAMPLE, 166)
    const o = await buildOutcome(a, true)
    expect([o.result, o.message]).toEqual(["defect", undefined])
    for (const n of (a.spec as any).nodes) expect(o.svg).toContain(`data-node="${n.id}"`)
    expect(o.svg!.match(/data-mark="link"/g)?.length).toBe((a.spec as any).edges.length)
    expect(autoFit(o)).toContain("dicoba: time: 1 (ditolak: tidak bersih); pack: 0")
    // what remains is one T-03 outline run of the branch connector g -> b (routing, not density; reported, not refused)
    expect(o.defects).toEqual(["GEOM_EDGE_ALONG"])
  }, 120_000)

  test("166 mm: the OPERATOR lane wraps snake-wise (Catat Alarm Palsu under Ancaman Nyata?, Selesai to its left)", async () => {
    const o = await buildOutcome(sampleSpec(SAMPLE, 166), true)
    const b = boxes(o.svg!)
    // row 0: s a g left to right; row 1 runs right to left: c under g, e1 left of c
    expect(b.s.x).toBeLessThan(b.a.x)
    expect(b.a.x).toBeLessThan(b.g.x)
    expect(b.c.x).toBeCloseTo(b.g.x, 1)
    expect(b.c.y).toBeGreaterThan(b.g.y + b.g.h)
    expect(b.e1.x).toBeLessThan(b.c.x)
    expect(b.e1.y).toBeCloseTo(b.c.y, 1)
    // node geometry stays on the lattice: 3-column nodes (32 mm), 1-column gap
    expect(b.c.w).toBeCloseTo(32, 1)
    expect(b.c.x - (b.e1.x + b.e1.w)).toBeCloseTo(10.67, 1)
  }, 120_000)

  test("128 mm: renders with no defect", async () => {
    const a = sampleSpec(SAMPLE, 128)
    const o = await buildOutcome(a, true)
    expect([o.result, o.defects]).toEqual(["pass", []])
    for (const n of (a.spec as any).nodes) expect(o.svg).toContain(`data-node="${n.id}"`)
  }, 120_000)
})

describe("row 42c: what stays as it was", () => {
  test("a figure whose time layout is clean keeps it (row 158 swimlane6: dicoba: time: 0)", async () => {
    const o = await buildOutcome({ name: "swimlane6", spec: AT_CAPACITY.swimlane6.spec as never, changes: [] })
    expect(o.result).not.toBe("refused")
    expect(autoFit(o)).toContain("dicoba: time: 0")
    expect(autoFit(o)).not.toContain("pack")
  }, 120_000)

  test("a lane far over capacity (6 per lane, 166 mm) is still refused with its limit (U24 B kept)", async () => {
    const o = await buildOutcome({ name: "swimlane12", spec: OVER_CAPACITY.swimlane12.spec as never, changes: [] })
    expect([o.result, o.code, o.checkId]).toEqual(["refused", "FIGURE_OVER_CAPACITY", "DATUM-37-sheet"])
    expect(o.message).toContain("tata letak kapasitas tidak bersih")
  }, 120_000)
})
