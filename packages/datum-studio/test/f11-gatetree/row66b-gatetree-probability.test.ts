// Swarm 1.3.8 row 66b (F11-A 5.2 rule 7, 5.3, 5.6; B-20): probability arithmetic on the AND/OR tree. With `prob` on
// every leaf, each node prints its value as the line "p 0.022" under its label (leaf: given; AND: product; OR:
// 1 - product of (1 - p); a single-child refinement: its child's). Three decimals, half up; "p < 0.001" / "p > 0.999"
// where rounding would hide a non-zero / non-one value. No `prob` anywhere: the layout and the drawing are unchanged.
// Partial `prob` and `prob` on a gate stay refused DATUM-48 (spec.ts). Builds are deterministic and lint zero.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { useStudioEnv } from "../ported/_env"
import type { StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"
useStudioEnv()
const STUDIO = "../../vendor/src/lib/studio"
const { buildDiagramSvg, placeDiagram } = await import(`${STUDIO}/engine/diagram/build`)
const { lintDiagramGeometry } = await import(`${STUDIO}/engine/diagram/fit/lint`)
const { Sheet } = await import(`${STUDIO}/engine/diagram/core/sheet`)
const { estimate } = await import(`${STUDIO}/engine/diagram/core/estimate`)
const { DIAGRAM_LAYOUTS } = await import(`${STUDIO}/contract/dispatch`)
const spec = await import(`${STUDIO}/engine/diagram/core/spec`)

type J = Record<string, any>
const fx = (name: string): J => JSON.parse(readFileSync(join(import.meta.dir, "fixtures", `${name}.json`), "utf8"))
const at = (s: J, w: number) => ({ ...s, width_mm: w }) as StudioDiagramV1
const build = (s: J) => buildDiagramSvg(s as StudioDiagramV1, { release: true })
const place = (s: J) => placeDiagram(s as StudioDiagramV1, new Sheet(Number(s.width_mm)), DIAGRAM_LAYOUTS)
const withProb = (s: J, p: Record<string, number>): J => ({ ...s, nodes: s.nodes.map((n: J) => (n.id in p ? { ...n, prob: p[n.id] } : n)) })
/** "p ..." lines in drawing order (node order), XML entities read back. */
const pLines = (svg: string) => [...svg.matchAll(/>(p [^<]*)</g)].map((m) => m[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">"))
const AND = (...v: number[]) => v.reduce((a, b) => a * b, 1)
const OR = (...v: number[]) => 1 - v.reduce((a, b) => a * (1 - b), 1)

/** dg_gatetree_small with leaf values: R OR (A AND (a1, a2), B AND (b1, S OR (s1, s2))). */
const SMALL_P = { a1: 0.3, a2: 0.1, b1: 0.4, s1: 0.2, s2: 0.25 }
const small = () => withProb(fx("dg_gatetree_small"), SMALL_P)
/** dg_gatetree_row with leaf values: R OR (A AND (a1, S OR (s1, s2)), k). */
const row = () => withProb(fx("dg_gatetree_row"), { a1: 0.5, s1: 0.1, s2: 0.2, k: 0.05 })

describe("row 66b: computed gate values", () => {
  test("dg_gatetree @166: four AND gates under one OR root, recomputed from the leaves", () => {
    const s = fx("dg_gatetree")
    const leaf = Object.fromEntries(s.nodes.filter((n: J) => typeof n.prob === "number").map((n: J) => [n.id, n.prob]))
    const A = [AND(leaf.l1, leaf.l2), AND(leaf.l3, leaf.l4), AND(leaf.l5, leaf.l6), AND(leaf.l7, leaf.l8)]
    const G0 = OR(...A)
    const prob = place(s).layout.prob
    expect(prob.G0).toBeCloseTo(G0, 12)
    A.forEach((v, i) => expect(prob[`A${i + 1}`]).toBeCloseTo(v, 12))
    // node order G0, A1-A4, l1-l8; 0.15 x 0.25 = 0.0375 rounds half up to 0.038
    expect(pLines(build(s).svg)).toEqual(["p 0.083", "p 0.030", "p 0.010", "p 0.038", "p 0.008", "p 0.300", "p 0.100", "p 0.050", "p 0.200", "p 0.150", "p 0.250", "p 0.020", "p 0.400"])
  })

  test("mixed given/derived: nested OR under AND, and a single-child refinement passes its child's value", () => {
    const s = small()
    const S = OR(0.2, 0.25), B = AND(0.4, S), A = AND(0.3, 0.1)
    const prob = place(s).layout.prob
    expect(prob).toEqual({ a1: 0.3, a2: 0.1, A, b1: 0.4, s1: 0.2, s2: 0.25, S, B, R: OR(A, B) })
    // refinement: b1 gets one child b1x carrying the value; b1 prints b1x's value, B is unchanged
    const r = JSON.parse(JSON.stringify(s)) as J
    delete r.nodes.find((n: J) => n.id === "b1").prob
    r.nodes.push({ id: "b1x", label: "Langkah rinci", prob: 0.4, class: {} })
    r.edges.push({ from: "b1", to: "b1x", label: "", kind: r.edges[0].kind })
    expect(spec.validateSpec(r).filter((i: J) => i.status === "FAIL").map((i: J) => i.checkId)).toEqual([])
    const pr = place(r).layout.prob
    expect(pr.b1).toBe(0.4)
    expect(pr.B).toBe(B)
    expect(pr.R).toBe(OR(A, B))
  })

  test("precision: three decimals half up, '< 0.001' / '> 0.999', exact 0 and 1, author's sub kept after the value", () => {
    const cases: Array<[Record<string, number>, string]> = [
      [{ a1: 0.02, a2: 0.02 }, "p < 0.001"], // A = 0.0004
      [{ a1: 0.05, a2: 0.01 }, "p 0.001"], // A = 0.0005, half up
      [{ a1: 0.15, a2: 0.25 }, "p 0.038"], // A = 0.0375
      [{ a1: 0, a2: 0.5 }, "p 0.000"],
      [{ a1: 1, a2: 1 }, "p 1.000"],
    ]
    for (const [p, text] of cases) {
      const s = withProb(small(), p)
      const svg = build(s).svg
      expect(pLines(svg)[1]).toBe(text) // node order R, A, ...
    }
    // R = 1 - (1 - A)(1 - B) close to one
    const hi = withProb(small(), { a1: 0.999, a2: 0.999, b1: 0.999, s1: 0.99, s2: 0.99 })
    expect(pLines(build(hi).svg)[0]).toBe("p > 0.999")
    const sub = small()
    sub.nodes.find((n: J) => n.id === "a1").sub = "MFA"
    expect(build(sub).svg).toContain(">p 0.300, MFA<")
  })
})

describe("row 66b: no prob, no change", () => {
  for (const name of ["dg_gatetree_small", "dg_gatetree_row"])
    for (const w of [128, 166])
      test(`${name} @${w}: no value field, no 'p' line, nodes keep the author's spec objects`, () => {
        const s = at(fx(name), w)
        const p = place(s)
        expect("prob" in p.layout).toBe(false)
        for (const n of s.nodes as J[]) expect(p.sheet.nodes.get(n.id).spec).toBe(n)
        expect(pLines(build(s).svg)).toEqual([])
      })
})

describe("row 66b: real builds (deterministic, lint zero, estimate = build)", () => {
  const BUILDS: Array<[string, () => J, number]> = [
    ["dg_gatetree", () => fx("dg_gatetree"), 166],
    ["small+p", small, 128],
    ["small+p", small, 166],
    ["row+p", row, 128],
    ["row+p", row, 166],
  ]
  for (const [name, make, w] of BUILDS)
    test(`${name} @${w}`, () => {
      const s = at(make(), w)
      const a = build(s)
      expect(build(at(make(), w)).svg).toBe(a.svg)
      expect(pLines(a.svg).length).toBe(s.nodes.length)
      const lint = lintDiagramGeometry(a.svg)
      expect(lint.defects).toEqual([])
      expect(lint.score).toBe(0)
      expect(estimate(s, DIAGRAM_LAYOUTS[s.family]).heightMm).toBe(a.heightMm)
      // the sheet nodes carry the value line (inside the box: lint textExceedsNode above is zero)
      for (const n of s.nodes as J[]) {
        const box = place(s).sheet.nodes.get(n.id)
        expect(box.spec.sub).toMatch(/^p (< |> )?[01]\.\d{3}/)
      }
    })
})

describe("row 66b: refusals stay with spec.ts (DATUM-48)", () => {
  const fails = (s: J) => spec.validateSpec(s).filter((i: J) => i.status === "FAIL").map((i: J) => i.checkId)
  test("prob on some leaves only is refused and the build throws", () => {
    const s = withProb(fx("dg_gatetree_small"), { a1: 0.3, a2: 0.1 })
    expect(fails(s)).toContain("DATUM-48")
    expect(() => build(s)).toThrow(/DATUM-48/)
  })
  test("prob on a gate node is refused and the build throws", () => {
    const s = small()
    s.nodes.find((n: J) => n.id === "S").prob = 0.5
    expect(fails(s)).toContain("DATUM-48")
    expect(() => build(s)).toThrow(/DATUM-48/)
  })
})
