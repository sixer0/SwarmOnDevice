// Swarm 1.3.7 row 42d (C45): facing sides for a crossing inter-tier edge (build/route.ts `tierFacingSides`).
// In layered / topology an edge between two tiers whose centres lie more sideways than down took left/right sides
// (route-ends.ts `sideOf`) and crossed its neighbours' drops: owner sample 12.3, `acc -> core` against `pidc -> core`
// (GEOM_EDGE_CROSS, 2). Only when the first routing has crossings, such an edge takes bottom -> top and is kept when the
// crossings strictly drop; a figure without a crossing keeps the side `sideOf` gives it.
import { describe, expect, test } from "bun:test"
import { useStudioEnv } from "../ported/_env"
import { SAMPLES, adaptCorpusSpec, sampleSpec } from "./corpus-adapter"
import { buildOutcome } from "./measure-corpus"

useStudioEnv()

type J = Record<string, any>

const rectOf = (svg: string, id: string) => {
  const m = new RegExp(`<rect x="([0-9.]+)" y="([0-9.]+)" width="([0-9.]+)" height="([0-9.]+)" data-node="${id}"`).exec(svg)
  expect(m).not.toBeNull()
  const [x, y, w, h] = m!.slice(1).map(Number)
  return { x, y, w, h }
}
const linkPts = (svg: string, index: number) => {
  const d = new RegExp(`<path d="([^"]+)"[^>]*data-mark="link"[^>]*data-index="${index}"`).exec(svg)?.[1]
  expect(d).toBeDefined()
  return [...d!.matchAll(/(-?[0-9.]+) (-?[0-9.]+)/g)].map((p) => [Number(p[1]), Number(p[2])] as const)
}

describe("row 42d: inter-tier edges take facing sides when the centre pick crosses", () => {
  test(`${SAMPLES[0]}: no GEOM_EDGE_CROSS at 166 mm, acc -> core leaves acc by its bottom and enters core from the top`, async () => {
    const a = sampleSpec(SAMPLES[0], 166)
    const o = await buildOutcome(a, true)
    expect(o.result).toBe("defect")
    expect(o.defects).toEqual(["CAPTION_WRAP"])
    const i = (a.spec as J).edges.findIndex((e: J) => e.from === "acc" && e.to === "core")
    const pts = linkPts(o.svg!, i)
    const acc = rectOf(o.svg!, "acc")
    const core = rectOf(o.svg!, "core")
    expect(pts[0][1]).toBeCloseTo(acc.y + acc.h, 1)
    expect(pts[0][0]).toBeGreaterThan(acc.x)
    expect(pts[0][0]).toBeLessThan(acc.x + acc.w)
    expect(pts[pts.length - 1][1]).toBeLessThanOrEqual(core.y + 0.05)
  })

  test("a sideways inter-tier edge in a figure without crossings keeps its centre-picked side (no byte change)", async () => {
    const n = (id: string, tier: string): J => ({ id, label: `Simpul ${id}`, sub: "uji", tier })
    const a = adaptCorpusSpec("Gambar 42.4 Uji Sisi.json", {
      family: "layered",
      id: "42.4",
      title: "Uji sisi konektor antar tingkat.",
      source: "uji row 42d",
      tiers: [{ id: "t0", label: "ATAS" }, { id: "t1", label: "BAWAH" }],
      nodes: [n("a", "t0"), n("b", "t0"), n("c", "t1"), n("d", "t1"), n("e", "t1")],
      edges: [{ from: "b", to: "c", kind: "data", label: "data" }],
    })
    const o = await buildOutcome(a, true)
    expect(o.message ?? "").toBe("")
    expect(o.defects ?? []).not.toContain("GEOM_EDGE_CROSS")
    const b = rectOf(o.svg!, "b")
    const c = rectOf(o.svg!, "c")
    // the pick by centres is sideways here (|dx| > |dy|): without a crossing the edge keeps the left side
    expect(Math.abs(c.x + c.w / 2 - (b.x + b.w / 2))).toBeGreaterThan(Math.abs(c.y + c.h / 2 - (b.y + b.h / 2)))
    expect(linkPts(o.svg!, 0)[0][0]).toBeCloseTo(b.x, 1)
  })
})
