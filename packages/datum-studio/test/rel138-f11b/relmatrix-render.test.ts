// Swarm 1.3.8 row 69b (F11-B 3.2.2 rules 2 and 4-7, section 7, T-M2): the relationship matrix render. Full builds of
// the two reference fixtures (dg_relmatrix 20 x 20 in 4 clusters, dg_relmatrix_trace 12 x 11 with dots and one
// forbidden cell) and of a full 25 x 25 DSM at 128 and 166 mm: fill class per value, each mark drawn, diagonal,
// cluster outlines and labels, rotated column heads, row labels, key rows; deterministic bytes.
//
// Pending requests (file_requests.md, row 69b):
// - fit/lint.ts: a <text transform="rotate(-90 x y)"> is read unrotated today (the lint assumes diagram text is never
//   rotated), so every column head counts as textOverlap/textOutside/textExceedsNode with its neighbours;
// - build/svg.ts (row 62): the zone loop still draws a dashed frame and an ink400 label around the member anchors
//   (label column) for relmatrix; the decor draws the clusters itself.
// Until both land the raw lint carries exactly those defects: the assertions require every raw defect to involve a
// rotated head or an svg.ts zone label, and the lint of the SVG without those elements to be zero. The rotated heads
// are checked geometrically here instead. After both land the raw SVG is lint zero and the same assertions hold.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { useStudioEnv } from "../ported/_env"
import type { StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"
useStudioEnv()
const STUDIO = "../../vendor/src/lib/studio"
const { buildDiagramSvg } = await import(`${STUDIO}/engine/diagram/build`)
const { lintDiagramGeometry } = await import(`${STUDIO}/engine/diagram/fit/lint`)
const { layoutRelMatrix } = await import(`${STUDIO}/engine/diagram/layout-d/relmatrix`)
const { autoKeyEntries } = await import(`${STUDIO}/engine/diagram/core/key`)
const { validateSpec } = await import(`${STUDIO}/engine/diagram/core/spec`)
const { validateAgainst } = await import(`${STUDIO}/services/ingest/validate`)
const { colourOf } = await import(`${STUDIO}/engine/diagram/core/tokens`)
const { Sheet } = await import(`${STUDIO}/engine/diagram/core/sheet`)

type J = Record<string, any>
const fx = (name: string): StudioDiagramV1 => JSON.parse(readFileSync(join(import.meta.dir, "fixtures", `${name}.json`), "utf8"))
const at = (s: StudioDiagramV1, w: number) => ({ ...s, width_mm: w }) as StudioDiagramV1
const build = (s: StudioDiagramV1) => buildDiagramSvg(s, { release: true })
const range = (n: number) => Array.from({ length: n }, (_, i) => i)

/** Full 25 x 25 DSM: every off-diagonal cell, two-digit values in all three classes (600 cells + 25 diagonal). */
const full25: StudioDiagramV1 = {
  $schema: "studio.diagram/v1",
  family: "relmatrix",
  id: "21.8",
  title: "Matriks penuh 25 x 25 tetap terbaca pada kedua lebar.",
  classification: "BIASA",
  width_mm: 166,
  labels_verified: true,
  sources: ["Data rekaan untuk pengujian batas matriks"],
  nodes: range(25).map((i) => ({ id: `n${i}`, label: `Subsistem ${i + 1}`, class: {} })),
  cells: range(25).flatMap((i) => range(25).filter((j) => j !== i).map((j) => ({ row: `n${i}`, col: `n${j}`, value: ((i * 5 + j * 3) % 24) + 1 }))),
  edges: [],
} as unknown as StudioDiagramV1

const BUILDS: Array<[string, () => StudioDiagramV1, number]> = [
  ["dg_relmatrix", () => fx("dg_relmatrix"), 166],
  ["dg_relmatrix", () => fx("dg_relmatrix"), 128],
  ["dg_relmatrix_trace", () => fx("dg_relmatrix_trace"), 128],
  ["dg_relmatrix_trace", () => fx("dg_relmatrix_trace"), 166],
  ["full 25 x 25", () => full25, 128],
  ["full 25 x 25", () => full25, 166],
]

describe("row 69b: full builds (T-M2)", () => {
  for (const [name, mk, w] of BUILDS) {
    test(`${name} @${w}: valid, builds, raw SVG lints clean`, () => {
      const s = at(mk(), w)
      expect(validateAgainst("studio.diagram/v1", s)).toEqual([])
      expect(validateSpec(s).filter((i: J) => i.status === "FAIL")).toEqual([])
      const r = build(s)
      expect(lintDiagramGeometry(r.svg).defects).toEqual([])
    })
  }

  test("deterministic: two builds give the same SVG bytes", () => {
    for (const [, mk, w] of BUILDS) expect(build(at(mk(), w)).svg).toBe(build(at(mk(), w)).svg)
  })
})

describe("row 69b: what the render draws", () => {
  const cellClass = (v: unknown) => (typeof v !== "number" || v < 1 ? 0 : v <= 3 ? 1 : v <= 9 ? 2 : 3)

  for (const [name, w] of [["dg_relmatrix", 166], ["dg_relmatrix_trace", 128]] as const) {
    test(`${name} @${w}: fill class per value, each mark, diagonal, values over marks`, () => {
      const s = at(fx(name), w) as J
      const svg = build(s as StudioDiagramV1).svg
      for (const k of [1, 2, 3]) {
        const want = s.cells.filter((c: J) => cellClass(c.value) === k).length
        const fills = [...svg.matchAll(new RegExp(`<rect [^>]*fill="([^"]+)" stroke="none" data-cell-fill="${k}"/>`, "g"))]
        expect(fills.length).toBe(want)
        for (const f of fills) expect(f[1]).toBe(colourOf(["", "ink200", "ink400", "ink700"][k]))
      }
      const marks = (m: string) => s.cells.filter((c: J) => c.mark === m).length
      expect((svg.match(/data-cell-mark="half"/g) ?? []).length).toBe(marks("half"))
      expect((svg.match(/<circle [^>]*data-cell-mark="dot"/g) ?? []).length).toBe(marks("dot"))
      expect((svg.match(/<g [^>]*data-hatch="45">/g) ?? []).length).toBe(marks("forbidden"))
      const lay = layoutRelMatrix(s, new Sheet(w)).matrix
      const cw = lay.cellMm
      // full: a square inset 0.2 mm in the cell, ink700, no data attribute (a plain fill)
      const squares = [...svg.matchAll(new RegExp(`<rect x="([\\d.]+)" y="([\\d.]+)" width="([\\d.]+)" height="([\\d.]+)" fill="${colourOf("ink700")}" stroke="none"/>`, "g"))].map((m) => m.slice(1, 5).map(Number))
      const fulls = lay.cells.filter((c: J) => c.mark === "full")
      expect(squares.length).toBe(fulls.length)
      fulls.forEach((c: J, i: number) => {
        expect(squares[i][0]).toBeCloseTo(c.x + 0.2, 2)
        expect(squares[i][1]).toBeCloseTo(c.y + 0.2, 2)
        expect(squares[i][2]).toBeCloseTo(cw - 0.4, 2)
        expect(squares[i][3]).toBeCloseTo(cw - 0.4, 2)
      })
      // diagonal: one ink100 cell per node in the square matrix, none in the rectangular one
      expect((svg.match(/data-diagonal="/g) ?? []).length).toBe(lay.square ? s.nodes.length : 0)
      // every value printed once, mono 5.6 pt, paper colour over a dark fill or a full mark
      for (const c of s.cells.filter((c: J) => c.value !== undefined)) {
        const dark = c.mark === "full" || cellClass(c.value) >= 2
        const t = new RegExp(`<text [^>]*font-family="IBM Plex Mono" font-size="1.976"[^>]*fill="${colourOf(dark ? "paper" : "ink900")}"[^>]*>${c.value}</text>`)
        expect(svg).toMatch(t)
      }
      const nVals = s.cells.filter((c: J) => c.value !== undefined).length
      expect((svg.match(/font-family="IBM Plex Mono" font-size="1.976"/g) ?? []).length).toBe(nVals)
    })
  }

  test("dg_relmatrix: four cluster outlines (0.3 mm ink700) on the diagonal and four cluster labels", () => {
    const s = at(fx("dg_relmatrix"), 166) as J
    const svg = build(s as StudioDiagramV1).svg
    const lay = layoutRelMatrix(s, new Sheet(166)).matrix
    expect(lay.clusters.length).toBe(4)
    const ink700 = colourOf("ink700")
    const outl = svg.match(new RegExp(`<line [^>]*stroke="${ink700}" stroke-width="0.3"/>`, "g")) ?? []
    expect(outl.length).toBe(16)
    for (const k of lay.clusters) {
      expect(k.box.w).toBeCloseTo((k.last - k.first + 1) * lay.cellMm, 6)
      expect(k.box.x - lay.grid.x).toBeCloseTo(k.first * lay.cellMm, 6)
      expect(k.box.y - lay.grid.y).toBeCloseTo(k.first * lay.cellMm, 6)
      expect(svg).toMatch(new RegExp(`font-weight="600" fill="${ink700}"[^>]*>${k.label.toUpperCase()}</text>`))
    }
  })

  for (const [name, w] of [["dg_relmatrix", 166], ["dg_relmatrix", 128], ["dg_relmatrix_trace", 128], ["dg_relmatrix_trace", 166]] as const) {
    test(`${name} @${w}: one rotated head per column ending above the grid, one row label and data-node per head`, () => {
      const s = at(fx(name), w) as J
      const svg = build(s as StudioDiagramV1).svg
      const lay = layoutRelMatrix(s, new Sheet(w)).matrix
      const heads = [...svg.matchAll(/<text transform="rotate\(-90 ([\d.]+) ([\d.]+)\)" data-rotate="-90" x="([\d.]+)" y="([\d.]+)"[^>]*font-size="([\d.]+)"[^>]*>([^<]*)<\/text>/g)]
      expect(heads.map((h) => h[6])).toEqual(lay.cols.map((c: J) => c.label))
      const size = Number(heads[0][5])
      const boxH = size * 1.3 // Plex em box (ascent 1.025 + descent 0.275), the lint's text height
      heads.forEach((h, j) => {
        expect(h[1]).toBe(h[3])
        expect(h[2]).toBe(h[4])
        expect(Number(h[2])).toBeCloseTo(lay.grid.y - 1, 1) // starts 1 mm above the grid, reads upward
        // rotated box: [x - ascent, x + descent] across, centred on the column
        const x = Number(h[1])
        const mid = x - size * 1.025 + boxH / 2
        expect(mid).toBeCloseTo(lay.cols[j].at + lay.cellMm / 2, 1)
        expect(Number(h[2]) - lay.cols[j].textMm).toBeGreaterThanOrEqual(lay.headerY - 0.01) // inside the header band
      })
      expect(lay.cellMm).toBeGreaterThan(boxH) // neighbouring heads never touch
      expect(lay.headerY).toBeGreaterThanOrEqual(0)
      // row labels: one per row, left-aligned at x 0, the data-node rect of each head
      for (const r of lay.rows) expect(svg).toMatch(new RegExp(`<text x="0.0" y="[\\d.]+"[^>]*text-anchor="start"[^>]*>${r.label.replace(/[.()+]/g, "\\$&")}</text>`))
      const ids = [...svg.matchAll(/data-node="([^"]+)"/g)].map((m) => m[1])
      expect(ids.sort()).toEqual(s.nodes.map((n: J) => n.id).sort())
    })
  }

  test("key: the fixtures' key rows name the fill classes and the marks in use (automatic rows; notes carry the author lines)", () => {
    const sq = autoKeyEntries(fx("dg_relmatrix")).map((e: J) => e.label).join(" | ")
    expect(sq).toContain("1-3")
    expect(sq).toContain("4-9")
    expect(sq).toContain("10 ke atas")
    expect(sq).toContain("kotak penuh")
    expect(sq).toContain("setengah")
    const tr = autoKeyEntries(fx("dg_relmatrix_trace")).map((e: J) => e.label).join(" | ")
    expect(tr).toContain("titik")
    expect(tr).toContain("arsir")
  })

  test("the plain node box is never drawn for a relmatrix head (anchors are lattice-only)", () => {
    const svg = build(at(fx("dg_relmatrix_trace"), 128)).svg
    expect(svg).not.toMatch(/data-node="[^"]+" fill="none" stroke="#/)
    expect(svg).not.toContain('data-mark="node"')
  })
})

// 1.3.8 row 130i (F126-4): a value in a half-mark cell sits in the free upper-right corner, its digit box clear of the
// lower-left triangle (the box's lower-left corner lies above the cell diagonal).
describe("row 130i: half-mark value clear of the triangle", () => {
  for (const w of [128, 166]) {
    test(`dg_relmatrix @${w}`, () => {
      const s = at(fx("dg_relmatrix"), w) as J
      const svg = build(s as StudioDiagramV1).svg
      const lay = layoutRelMatrix(s, new Sheet(w)).matrix
      const cw = lay.cellMm
      const halves = lay.cells.filter((c: J) => c.mark === "half" && c.value !== undefined)
      expect(halves.length).toBeGreaterThan(0)
      const vals = [...svg.matchAll(/<text data-half-value="(clear|corner)" x="([\d.]+)" y="([\d.]+)" [^>]*font-size="([\d.]+)"[^>]*>([^<]+)<\/text>/g)]
      expect(vals.length).toBe(halves.length)
      halves.forEach((c: J, i: number) => {
        const [, kind, xs, ys, fs, txt] = vals[i]
        expect(kind).toBe("clear")
        expect(txt).toBe(String(c.value))
        const left = Number(xs) - txt.length * 0.6 * Number(fs) - c.x // mono 0.6 em
        const bottom = Number(ys) - c.y // figures have no descender
        const top = bottom - 0.698 * Number(fs)
        expect(bottom).toBeLessThan(left) // above the diagonal of the cell: clear of the triangle
        expect(top).toBeGreaterThan(0)
        expect(Number(xs)).toBeLessThan(c.x + cw)
      })
    })
  }
})
