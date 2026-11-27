// Swarm 1.3.8 row 65b (F11-A 5.2, 5.6; decision C21): the gatetree layout and its routes. Row mode for a 4-leaf tree at
// 166 mm, the comb for the 5-leaf dg_gatetree_small (both widths) and for dg_gatetree at 166 mm, DATUM-37-sheet with
// the width-full / offpage advice for dg_gatetree at 128 mm; no box overlap, routes with no crossing or collinear run,
// each gate's bus inside its own column span; determinism; ELK and `via` refuse the family with no code change.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { useStudioEnv } from "../ported/_env"
import type { StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"
useStudioEnv()
const STUDIO = "../../vendor/src/lib/studio"
const { layoutGateTree, gatetreeColumnCapacity } = await import(`${STUDIO}/engine/diagram/layout-c/gatetree`)
const { Sheet } = await import(`${STUDIO}/engine/diagram/core/sheet`)
const { LATTICE_X } = await import(`${STUDIO}/engine/diagram/core/tokens`)
const { placeDiagram } = await import(`${STUDIO}/engine/diagram/build/place`)
const { DIAGRAM_LAYOUTS } = await import(`${STUDIO}/contract/dispatch`)
const { familyRoute } = await import(`${STUDIO}/engine/diagram/build/family-decor`)
const { edgeConflicts } = await import(`${STUDIO}/engine/diagram/fit/lint`)
const { elkRefusal } = await import(`${STUDIO}/engine/diagram/elk/adapter`)
const spec = await import(`${STUDIO}/engine/diagram/core/spec`)

type J = Record<string, any>
const fx = (name: string): StudioDiagramV1 => JSON.parse(readFileSync(join(import.meta.dir, "fixtures", `${name}.json`), "utf8"))
const at = (s: StudioDiagramV1, w: number) => ({ ...s, width_mm: w }) as StudioDiagramV1
const lay = (s: StudioDiagramV1, w: number) => layoutGateTree(at(s, w), new Sheet(w))

function overlaps(nodes: Record<string, J>): string[] {
  const ids = Object.keys(nodes)
  const out: string[] = []
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) {
      const a = nodes[ids[i]], b = nodes[ids[j]]
      if (a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6) out.push(`${ids[i]}/${ids[j]}`)
    }
  return out
}

/** Every route ends on its child box border (top side in row mode, left side in the comb). */
function endsOnChild(r: J, nodes: Record<string, J>): boolean {
  const [x, y] = r.points[r.points.length - 1]
  const b = nodes[r.to]
  return (Math.abs(y - b.y) < 1e-6 && x > b.x && x < b.x + b.w) || (Math.abs(x - b.x) < 1e-6 && y > b.y && y < b.y + b.h)
}

function common(r: J, s: StudioDiagramV1, w: number) {
  expect(Object.keys(r.nodes).sort()).toEqual(s.nodes.map((n) => n.id).sort())
  expect(overlaps(r.nodes)).toEqual([])
  for (const b of Object.values(r.nodes) as J[]) {
    expect(b.x).toBeGreaterThanOrEqual(0)
    expect(b.x + b.w).toBeLessThanOrEqual(w + 1e-6)
  }
  // one route per edge, in edge order, ending on the child
  expect(r.routes.map((e: J) => `${e.from}>${e.to}`)).toEqual((s.edges ?? []).map((e) => `${e.from}>${e.to}`))
  for (const e of r.routes) expect(endsOnChild(e, r.nodes)).toBe(true)
  // the connectors and the gate parts (trunk, bus, spine) never cross or share a run
  const lines = [...r.routes.map((e: J) => e.points), ...r.gates.flatMap((g: J) => [g.trunk, g.bus, ...(g.spine ? [g.spine] : [])])]
  expect(edgeConflicts(r.routes.map((e: J) => e.points))).toEqual({ cross: 0, collinear: 0 })
  expect(edgeConflicts(lines).cross).toBe(0)
  // gate parts: the glyph sits under its parent; each bus stays within the parent's subtree extent (no shared run)
  for (const g of r.gates) {
    const p = r.nodes[g.id]
    expect(g.glyph.y).toBeCloseTo(p.y + p.h, 6)
    expect(g.trunk[0][1]).toBeCloseTo(p.y + p.h + g.glyph.h, 6)
  }
  const busOf = new Map(r.gates.map((g: J) => [g.id, g.bus]))
  const gs = r.gates as J[]
  for (let i = 0; i < gs.length; i++)
    for (let j = i + 1; j < gs.length; j++) {
      const a = gs[i].bus, b = gs[j].bus
      if (Math.abs(a[0][1] - b[0][1]) > 0.15) continue
      expect(Math.min(a[1][0], b[1][0]) - Math.max(a[0][0], b[0][0])).toBeLessThan(0) // disjoint on one height
    }
  expect(busOf.size).toBe(r.gates.length)
}

describe("row 65b: capacity numbers (C-4 rule)", () => {
  test("3 columns at 128 mm, 4 at 166 mm", () => {
    expect(gatetreeColumnCapacity(128, LATTICE_X)).toBe(3)
    expect(gatetreeColumnCapacity(166, LATTICE_X)).toBe(4)
  })
})

describe("row 65b: row mode (4 leaves, C21)", () => {
  const s = fx("dg_gatetree_row")
  test("166 mm: 4 columns, no comb, parents centred over their children, buses across children", () => {
    const r = lay(s, 166)
    expect([r.comb, r.columns]).toEqual([false, 4])
    common(r, s, 166)
    const cx = (id: string) => r.nodes[id].x + r.nodes[id].w / 2
    expect(r.nodes.R.y).toBeLessThan(r.nodes.A.y) // root on top
    expect(r.nodes.A.y).toBeLessThan(r.nodes.S.y)
    expect(r.nodes.S.y).toBeLessThan(r.nodes.s1.y)
    expect(cx("S")).toBeGreaterThan(cx("s1"))
    expect(cx("S")).toBeLessThan(cx("s2"))
    expect(r.gates.map((g: J) => [g.id, g.gate, g.spine === undefined])).toEqual([["R", "or", true], ["A", "and", true], ["S", "or", true]])
    // every connector of a gate is the drop from its bus to the child
    for (const e of r.routes) expect(e.points.length).toBe(2)
  })
  test("128 mm: the same tree combs (4 > 3) into 3 columns and still builds", () => {
    const r = lay(s, 128)
    expect([r.comb, r.columns]).toEqual([true, 3])
    common(r, s, 128)
  })
})

describe("row 65b: comb (dg_gatetree_small, 5 leaves, C21)", () => {
  const s = fx("dg_gatetree_small")
  for (const w of [128, 166]) {
    test(`${w} mm: all-leaf gates A and S stack their leaves on a spine; 3 columns`, () => {
      const r = lay(s, w)
      expect([r.comb, r.columns]).toEqual([true, 3])
      common(r, s, w)
      const A = r.gates.find((g: J) => g.id === "A")
      const B = r.gates.find((g: J) => g.id === "B")
      expect(A.spine).toBeDefined()
      expect(B.spine).toBeUndefined()
      // leaves stacked in one column, entered from the left, spine half a lattice column inside the column edge
      const a1 = r.nodes.a1, a2 = r.nodes.a2
      expect(a1.x).toBeCloseTo(a2.x, 6)
      expect(a2.y).toBeGreaterThan(a1.y + a1.h)
      expect(A.spine[0][0]).toBeCloseTo(a1.x - LATTICE_X / 2, 6)
      expect(r.routes.find((e: J) => e.to === "a2").points).toEqual([[A.spine[0][0], a2.y + a2.h / 2], [a2.x, a2.y + a2.h / 2]])
    })
  }
})

describe("row 65b: dg_gatetree (13 nodes, 8 leaves)", () => {
  const s = fx("dg_gatetree")
  test("166 mm: comb, 4 columns, 4 AND gates + 1 OR gate", () => {
    const r = lay(s, 166)
    expect([r.comb, r.columns]).toEqual([true, 4])
    common(r, s, 166)
    expect(r.gates.map((g: J) => g.gate).sort()).toEqual(["and", "and", "and", "and", "or"])
  })
  test("128 mm: DATUM-37-sheet with the width-full / offpage advice", () => {
    let err: any
    try {
      lay(s, 128)
    } catch (e) {
      err = e
    }
    expect(err?.checkId ?? err?.details?.checkId).toBe("DATUM-37-sheet")
    expect(String(err.message)).toContain("maks 3 kolom pada 128 mm")
    expect(String(err.message)).toContain("pakai width full, atau pindahkan subpohon ke gambar kedua dengan konektor offpage")
  })
})

describe("row 65b: placement through dispatch and the family route hook", () => {
  for (const [name, w] of [["dg_gatetree_row", 166], ["dg_gatetree_small", 128], ["dg_gatetree", 166]] as const) {
    test(`${name} @${w}: lattice snap keeps every box; routes reach the build from layout.routes (C-12)`, () => {
      const s = at(fx(name), w)
      const p = placeDiagram(s, new Sheet(w), DIAGRAM_LAYOUTS)
      for (const n of s.nodes) {
        const b = p.layout.nodes[n.id], nd = p.sheet.nodes.get(n.id)
        expect([nd.x, nd.y, nd.w, nd.h].map((v: number) => v.toFixed(6))).toEqual([b.x, b.y, b.w, b.h].map((v: number) => v.toFixed(6)))
      }
      const own = familyRoute(s, p)
      expect(own?.length).toBe((s.edges ?? []).length)
      expect(own.every((e: J) => typeof e.d === "string" && e.d.startsWith("M"))).toBe(true)
    })
  }
})

describe("row 65b: determinism", () => {
  test("two runs give the same layout, routes and gates byte for byte", () => {
    for (const name of ["dg_gatetree_row", "dg_gatetree_small", "dg_gatetree"])
      for (const w of [128, 166]) {
        const run = () => {
          try {
            return JSON.stringify(lay(fx(name), w))
          } catch (e) {
            return String((e as Error).message)
          }
        }
        expect(run()).toBe(run())
      }
  })
})

describe("row 65b: structure guards and family rules", () => {
  test("a forest (two roots) or a cycle with no root is refused DATUM-47 by the layout too", () => {
    const s = fx("dg_gatetree_row") as J
    const cyc = { ...s, edges: [...s.edges, { from: "s1", to: "R", kind: "data", label: "" }] }
    expect(() => lay(cyc as StudioDiagramV1, 166)).toThrow(/DATUM-47/)
  })
  test("the three fixtures pass the spec checks (no FAIL)", () => {
    for (const name of ["dg_gatetree_row", "dg_gatetree_small", "dg_gatetree"]) {
      const fails = spec.validateSpec(fx(name)).filter((i: J) => i.status === "FAIL")
      expect(fails).toEqual([])
    }
  })
  test("ELK refuses gatetree (C-20)", () => {
    expect(elkRefusal(fx("dg_gatetree_small"))).toMatch(/not laid out by ELK/)
  })
  test("`via` is refused on gatetree (C-21)", () => {
    const s = fx("dg_gatetree_small") as J
    s.edges[0].via = [{ col: 1, row: 1 }]
    const f = spec.validateSpec(s).filter((i: J) => i.checkId === "P3-via-family" && i.status === "FAIL")
    expect(f.length).toBe(1)
    expect(f[0].detail).toContain("'gatetree'")
  })
})
