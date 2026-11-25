// Swarm 1.3.8 row 69a (F11-B 3.2.2, 3.2.3; T-M1, T-E1): the relationship matrix (`relmatrix`) layout and P1-relmatrix.
// Matrix stays 25 x 25 (U28 Q9); 26 nodes and 626 cells are refused by the schema bounds (FIGURE_BOUNDS).
// Fixtures are built here; the reference fixtures dg_relmatrix{,_trace}.json belong to row 69b.
import { describe, expect, test } from "bun:test"
import path from "node:path"
import { useStudioEnv } from "../ported/_env"
useStudioEnv()

const V = path.resolve(import.meta.dir, "..", "..", "vendor", "src", "lib", "studio")
const { layoutRelMatrix } = await import(path.join(V, "engine", "diagram", "layout-d", "relmatrix.ts"))
const { relmatrixSpecIssues } = await import(path.join(V, "engine", "diagram", "core", "spec-relmatrix.ts"))
const { validateSpec } = await import(path.join(V, "engine", "diagram", "core", "spec.ts"))
const { Sheet } = await import(path.join(V, "engine", "diagram", "core", "sheet.ts"))
const { snapCeil } = await import(path.join(V, "engine", "diagram", "core", "geometry.ts"))
const { LATTICE_Y } = await import(path.join(V, "engine", "diagram", "core", "tokens.ts"))
const { measure } = await import(path.join(V, "engine", "chart", "core", "textfit.ts"))
const { placeDiagram } = await import(path.join(V, "engine", "diagram", "build", "place.ts"))
const { DIAGRAM_LAYOUTS } = await import(path.join(V, "contract", "dispatch.ts"))
const { estimate } = await import(path.join(V, "engine", "diagram", "core", "estimate.ts"))
const { validateAgainst } = await import(path.join(V, "services", "ingest", "validate.ts"))
const { buildDiagramSvg } = await import(path.join(V, "engine", "diagram", "build", "index.ts"))

type Rec = Record<string, any>
const range = (n: number) => Array.from({ length: n }, (_, i) => i)
const v1 = (body: Rec, width = 166): Rec => ({
  $schema: "studio.diagram/v1",
  id: "4.1",
  title: "Matriks relasi uji tata letak tetap satu kalimat simpulan.",
  classification: "BIASA",
  width_mm: width,
  labels_verified: true,
  sources: ["Data rekaan untuk pengujian tata letak"],
  ...body,
})

/** Square DSM of n nodes: one cell above the diagonal per row (i, i+1), values cycling through the fill classes. */
const square = (n: number, width = 166, extra: Rec = {}): Rec =>
  v1(
    {
      family: "relmatrix",
      nodes: range(n).map((i) => ({ id: `m${i}`, label: `M${i + 1}`, class: {} })),
      cells: range(n - 1).map((i) => ({ row: `m${i}`, col: `m${i + 1}`, value: [2, 5, 12][i % 3] })),
      edges: [],
      ...extra,
    },
    width,
  )

/** Square DSM of n nodes with every off-diagonal cell filled (n x (n - 1) cells). */
const full = (n: number, width: number): Rec =>
  v1(
    {
      family: "relmatrix",
      nodes: range(n).map((i) => ({ id: `m${i}`, label: `M${i + 1}`, class: {} })),
      cells: range(n).flatMap((i) => range(n).filter((j) => j !== i).map((j) => ({ row: `m${i}`, col: `m${j}`, value: ((i + j) % 12) + 1 }))),
      edges: [],
    },
    width,
  )

/** Rectangular: `rows` row nodes x `cols` col nodes, one dot per column. */
const rect = (rows: number, cols: number, width = 166): Rec =>
  v1(
    {
      family: "relmatrix",
      nodes: [
        ...range(rows).map((i) => ({ id: `r${i}`, label: `Kebutuhan ${i + 1}`, matrix_axis: "row", class: {} })),
        ...range(cols).map((j) => ({ id: `c${j}`, label: `Lembar ${j + 1}`, matrix_axis: "col", class: {} })),
      ],
      cells: range(cols).map((j) => ({ row: `r${j % rows}`, col: `c${j}`, mark: j === 0 ? "forbidden" : "dot" })),
      edges: [],
    },
    width,
  )

/** The row 55 square fixture: 4 nodes, two clusters, value and mark cells. */
const relSquare = (width = 166): Rec =>
  v1(
    {
      family: "relmatrix",
      nodes: ["a", "b", "c", "d"].map((id) => ({ id, label: `Modul ${id.toUpperCase()}`, class: {} })),
      zones: [
        { id: "k1", label: "Klaster 1", members: ["a", "b"] },
        { id: "k2", label: "Klaster 2", members: ["c", "d"] },
      ],
      cells: [
        { row: "a", col: "b", value: 3 },
        { row: "b", col: "a", value: "12" },
        { row: "c", col: "d", mark: "full" },
        { row: "d", col: "a", value: 10, mark: "half" },
        { row: "d", col: "b", value: 4 },
      ],
      edges: [],
    },
    width,
  )

const lay = (s: Rec) => layoutRelMatrix(s, new Sheet(s.width_mm))
const fails = (s: Rec) => (validateSpec(s) as Rec[]).filter((i) => i.status === "FAIL")
const details = (s: Rec) => (relmatrixSpecIssues(s) as Rec[]).map((i) => i.detail)
function caught(f: () => unknown): any {
  try {
    f()
  } catch (e) {
    return e
  }
  return null
}

describe("row 69a T-M1: cell size, label column, header", () => {
  for (const [W, LX] of [[128, 30], [166, 36]] as const) {
    test(`${W} mm: label column ${LX} mm; CW = min(6, (W - LX - 1) / ncols)`, () => {
      for (const n of [2, 4, 12, 16, 20, 25]) {
        const r = lay(square(n, W))
        const cw = Math.min(6, (W - LX - 1) / n)
        expect(r.matrix.labelColMm).toBe(LX)
        expect(r.matrix.cellMm).toBeCloseTo(cw, 9)
        expect(r.matrix.grid.x).toBe(LX)
        expect(r.matrix.grid.w).toBeCloseTo(n * cw, 9)
        expect(r.matrix.grid.h).toBeCloseTo(n * cw, 9)
        expect(r.matrix.grid.x + r.matrix.grid.w).toBeLessThanOrEqual(W - 1 + 1e-9)
      }
      // a rectangular matrix sizes on its columns only
      const r = lay(rect(12, 12, W))
      expect(r.matrix.cellMm).toBeCloseTo(Math.min(6, (W - LX - 1) / 12), 9)
      expect(r.matrix.rows.length).toBe(12)
      expect(r.matrix.cols.length).toBe(12)
    })
  }

  test("25 x 25 at 128 mm is 3.88 mm cells, at 166 mm 5.16 mm (above the 2.4 mm floor)", () => {
    expect(lay(square(25, 128)).matrix.cellMm).toBeCloseTo(97 / 25, 9)
    expect(lay(square(25, 166)).matrix.cellMm).toBeCloseTo(129 / 25, 9)
  })

  test("header = longest measured column head (5.8 pt) + 1 mm; grid top on the lattice below it", () => {
    const s = rect(3, 4)
    s.nodes[4].label = "Lembar dengan nama panjang"
    const r = lay(s)
    const longest = Math.max(...s.nodes.filter((n: Rec) => n.matrix_axis === "col").map((n: Rec) => measure(n.label, 5.8)))
    expect(r.matrix.headerMm).toBeCloseTo(longest + 1, 9)
    expect(r.matrix.grid.y).toBeCloseTo(snapCeil(2 * LATTICE_Y + longest + 1, LATTICE_Y), 9)
    expect(r.matrix.headerY + r.matrix.headerMm).toBeCloseTo(r.matrix.grid.y, 9)
    // rows from the grid top, columns from the label column, in node order
    r.matrix.rows.forEach((row: Rec, i: number) => expect(row.at).toBeCloseTo(r.matrix.grid.y + i * r.matrix.cellMm, 9))
    r.matrix.cols.forEach((col: Rec, j: number) => expect(col.at).toBeCloseTo(r.matrix.grid.x + j * r.matrix.cellMm, 9))
    expect(r.matrix.cols.map((c: Rec) => c.id)).toEqual(["c0", "c1", "c2", "c3"])
  })

  test("R7: a column head over 40 mm is a capacity refusal (no truncation); so is a row label wider than the label column", () => {
    const s = square(4)
    s.nodes[2].label = "Subsistem penerima sinyal pita lebar ADINT sektor utara"
    const e = caught(() => lay(s))
    expect(e?.code).toBe("FIGURE_OVER_CAPACITY")
    expect(e?.checkId ?? e?.details?.checkId).toBe("DATUM-37-sheet")
    expect(e?.details?.limit).toBe(40)
    expect(e?.details?.measured).toBeGreaterThan(40)
    expect(String(e?.message)).toContain("persingkat label baris/kolom atau pecah matriks per klaster (lebar 166 mm)")

    const t = rect(2, 3, 128)
    t.nodes[0].label = "Kebutuhan sistem penerima dengan nama panjang"
    const e2 = caught(() => lay(t))
    expect(e2?.code).toBe("FIGURE_OVER_CAPACITY")
    expect(e2?.details?.quantity).toBe("lebar label baris relmatrix")
    expect(e2?.details?.limit).toBe(29)
  })

  test("the 2.4 mm cell floor guards a later bound change (41 columns at 128 mm)", () => {
    const e = caught(() => lay(rect(2, 41, 128)))
    expect(e?.code).toBe("FIGURE_OVER_CAPACITY")
    expect(e?.details?.quantity).toBe("kolom matriks")
    expect(e?.details?.limit).toBe(Math.floor(97 / 2.4))
    expect(e?.details?.measured).toBe(41)
  })
})

describe("row 69a T-M1: diagonal, cells, clusters", () => {
  test("square: one diagonal cell per node on the diagonal; rectangular: none", () => {
    const r = lay(square(6))
    expect(r.matrix.square).toBe(true)
    expect(r.matrix.diagonal.length).toBe(6)
    r.matrix.diagonal.forEach((d: Rec, i: number) => {
      expect(d.x).toBeCloseTo(r.matrix.grid.x + i * r.matrix.cellMm, 9)
      expect(d.y).toBeCloseTo(r.matrix.grid.y + i * r.matrix.cellMm, 9)
    })
    expect(lay(rect(3, 4)).matrix.diagonal).toEqual([])
    expect(lay(rect(3, 4)).matrix.square).toBe(false)
  })

  test("cells at (row, col) with fill class 1-3 / 4-9 / >= 10, none for a string or no value", () => {
    const r = lay(relSquare())
    const { grid, cellMm } = r.matrix
    expect(r.matrix.cells.map((c: Rec) => [c.row, c.col, c.fill])).toEqual([
      ["a", "b", 1],
      ["b", "a", 0],
      ["c", "d", 0],
      ["d", "a", 3],
      ["d", "b", 2],
    ])
    const c = r.matrix.cells[3]
    expect(c.x).toBeCloseTo(grid.x, 9)
    expect(c.y).toBeCloseTo(grid.y + 3 * cellMm, 9)
    expect(c.mark).toBe("half")
    expect(c.value).toBe(10)
    expect(r.matrix.cells[2].value).toBeUndefined()
  })

  test("clusters: a square on the diagonal around consecutive members, also as layout zones", () => {
    const r = lay(relSquare())
    const { grid, cellMm } = r.matrix
    expect(r.matrix.clusters.map((k: Rec) => [k.id, k.first, k.last])).toEqual([["k1", 0, 1], ["k2", 2, 3]])
    const k2 = r.matrix.clusters[1].box
    expect(k2.x).toBeCloseTo(grid.x + 2 * cellMm, 9)
    expect(k2.y).toBeCloseTo(grid.y + 2 * cellMm, 9)
    expect(k2.w).toBeCloseTo(2 * cellMm, 9)
    expect(k2.h).toBeCloseTo(2 * cellMm, 9)
    expect(r.zones.k2).toEqual(k2)
  })

  test("node anchors: one per node, inside the sheet, the last row anchor at the grid bottom", () => {
    for (const s of [square(25, 128), rect(12, 12, 128), rect(1, 24, 166)]) {
      const r = lay(s)
      expect(Object.keys(r.nodes)).toEqual(s.nodes.map((n: Rec) => n.id))
      for (const b of Object.values(r.nodes) as Rec[]) {
        expect(b.x).toBeGreaterThanOrEqual(0)
        expect(b.w).toBeGreaterThan(0)
        expect(b.x + b.w).toBeLessThanOrEqual(s.width_mm + 1e-9)
      }
      const lastRow = r.matrix.rows[r.matrix.rows.length - 1]
      expect(r.nodes[lastRow.id].y + r.nodes[lastRow.id].h).toBeCloseTo(r.matrix.grid.y + r.matrix.grid.h, 9)
      expect(r.heightMm).toBeGreaterThan(r.matrix.grid.y + r.matrix.grid.h)
    }
  })

  test("two runs give the same layout", () => {
    expect(JSON.stringify(lay(relSquare(128)))).toBe(JSON.stringify(lay(relSquare(128))))
  })
})

describe("row 69a P1-relmatrix R1-R6, R8 (spec check) and capacity bounds", () => {
  test("valid square, rectangular, 25 x 25 and full 24 x 24 specs pass validateSpec with no FAIL", () => {
    for (const s of [relSquare(), square(25, 128), rect(12, 12), full(24, 166)]) {
      expect(validateAgainst("studio.diagram/v1", s)).toEqual([])
      expect(fails(s)).toEqual([])
    }
  })

  const CASES: Array<[string, () => Rec, string]> = [
    ["R1 cells missing", () => ({ ...relSquare(), cells: undefined }), "relmatrix butuh cells (sel berisi value atau mark)"],
    ["R1 cells empty", () => ({ ...relSquare(), cells: [] }), "relmatrix butuh cells (sel berisi value atau mark)"],
    ["R2 not a node", () => { const s = relSquare(); s.cells[0].row = "zz"; return s }, "sel 1: row/col harus id simpul (sumbu row/col)"],
    ["R2 wrong axis", () => { const s = rect(2, 3); s.cells[1] = { row: "c1", col: "r1", mark: "dot" }; return s }, "sel 2: row/col harus id simpul (sumbu row/col)"],
    ["R3 axis on some nodes", () => { const s = rect(2, 3); delete s.nodes[4].matrix_axis; return s }, "matrix_axis: semua simpul atau tidak satu pun"],
    ["R3 no col node", () => { const s = rect(2, 3); s.nodes = s.nodes.slice(0, 2); s.cells = [{ row: "r0", col: "r1", mark: "dot" }]; return s }, "matrix_axis: semua simpul atau tidak satu pun"],
    ["R4 not consecutive", () => ({ ...relSquare(), zones: [{ id: "k", label: "K", members: ["a", "c"] }] }), "zona k: anggota harus berurutan (klaster di diagonal)"],
    ["R4 zone in a rectangular matrix", () => ({ ...rect(2, 3), zones: [{ id: "k", label: "K", members: ["r0", "r1"] }] }), "zona k: anggota harus berurutan (klaster di diagonal)"],
    ["R5 diagonal", () => { const s = relSquare(); s.cells.push({ row: "c", col: "c", mark: "dot" }); return s }, "sel diagonal tidak dipakai"],
    ["R5 duplicate", () => { const s = relSquare(); s.cells.push({ row: "a", col: "b", mark: "dot" }); return s }, "sel a,b ganda"],
    ["R6 edge", () => ({ ...relSquare(), edges: [{ from: "a", to: "b", kind: "data", label: "x" }] }), "relmatrix tidak memakai edges; tiap relasi = satu sel"],
    ["R8 empty cell", () => { const s = relSquare(); s.cells.push({ row: "b", col: "c" }); return s }, "sel 6: isi value atau mark"],
  ]
  for (const [name, make, text] of CASES) {
    test(`${name}: "${text}" as a P1-relmatrix FAIL`, () => {
      const s = make()
      expect(details(s)).toContain(text)
      const f = fails(s).filter((i: Rec) => i.checkId === "P1-relmatrix")
      expect(f.map((i: Rec) => i.detail)).toContain(text)
      expect(f.every((i: Rec) => typeof i.pointer === "string" && i.pointer.startsWith("/"))).toBe(true)
    })
  }

  test("refusal above 25 x 25: 26 nodes and 626 cells fail the schema; 25 nodes and 625 cells pass it", () => {
    const n25 = range(25).map((i) => ({ id: `n${i}`, label: `N${i}`, class: {} }))
    const grid = range(25).flatMap((i) => range(25).map((j) => ({ row: `n${i}`, col: `n${j}`, mark: "dot" })))
    expect(validateAgainst("studio.diagram/v1", v1({ family: "relmatrix", nodes: n25, cells: grid, edges: [] }))).toEqual([])
    expect(validateAgainst("studio.diagram/v1", v1({ family: "relmatrix", nodes: n25, cells: [...grid, { row: "n0", col: "n1", mark: "dot" }], edges: [] })).length).toBeGreaterThan(0)
    const s26 = square(26)
    expect(validateAgainst("studio.diagram/v1", s26).length).toBeGreaterThan(0)
  })
})

describe("row 69a T-E1: estimate height equals build height", () => {
  const SPECS: Array<[string, (w: number) => Rec]> = [
    ["relSquare", (w) => relSquare(w)],
    ["square 25", (w) => square(25, w)],
    ["full 24 x 24", (w) => full(24, w)],
    ["rect 12 x 12", (w) => rect(12, 12, w)],
    ["rect 1 x 24", (w) => rect(1, 24, w)],
  ]
  for (const [name, make] of SPECS)
    for (const w of [128, 166])
      test(`${name} @${w}: the lattice snap keeps every anchor; estimate == build height`, () => {
        const s = make(w)
        const placed = placeDiagram(s, new Sheet(w), DIAGRAM_LAYOUTS)
        expect(placed.sheet.nodes.size).toBe(s.nodes.length)
        const est = estimate(s, DIAGRAM_LAYOUTS.relmatrix)
        expect(est.family).toBe("relmatrix")
        // same sheet, same bands: the estimate is the placed sheet height plus the reserved apparatus bands
        const bare = new Sheet(w)
        bare.applyLayout(layoutRelMatrix(s, bare), s)
        bare.snapToLattice()
        expect(placed.sheet.height()).toBeCloseTo(bare.height(), 9)
        expect(est.heightMm).toBeGreaterThanOrEqual(placed.sheet.height() - 1e-9)
        // build with the decor still a stub (row 69b draws the matrix): the sheet height is the layout's already
        expect(buildDiagramSvg(s, { release: false }).heightMm).toBeCloseTo(est.heightMm, 9)
        // the grid sits inside the sheet content (above its bottom margin)
        const m = (placed.layout as Rec).matrix
        expect(m.grid.y + m.grid.h).toBeLessThan(placed.sheet.height())
      })
})
