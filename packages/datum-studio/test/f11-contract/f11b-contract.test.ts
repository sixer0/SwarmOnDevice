// Swarm 1.3.8 row 55 (F11-B 10.1 T-C1; reconciliation K-26, C26): the F11-B contract tests, test only.
// The contract the four kind rows (67 rack, 69a relmatrix, 70a timeline, 71 scaleplan) build on, as landed by 54a-54d:
// (a) schema accept: one valid spec per kind and mode, in v1 and as DiagramSpecV2 inside a studio.doc/v2 document;
// (b) schema refuse and bounds: every new field at its edge (relmatrix cells 625 accepted, 626 refused), unknown fields,
//     v1-only display sizes in v2, a cell without `row`;
// (c) spec checks: the valid specs pass validateSpec with no FAIL (they follow the rules of F11-B 3.1.4, 3.2.3, 3.3.3,
//     3.4.3, so they must still pass when the kind rows fill the checks); each kind field is refused on every other
//     family by its own P1 check; DATUM-49 is REPORT only and silent on a fully covered rack;
// (d) registry: family enum, FAMILIES, P9-01, layout dispatch to layout-d / layout-c, capacity hints (F11-B 6);
// (e) phase-aware: while a kind file is still the contract stub, its layout refuses with DIAGRAM_FAMILY_NOT_BUILT; once
//     the kind row fills its check file, the refuse cases of its rules below run (rule fires, P1-<kind> FAIL); the eight
//     reference fixtures of F11-B 7 are schema-checked once their row writes them.
import { describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { useStudioEnv } from "../ported/_env"
useStudioEnv()
import { BLOCK_AT, probeDoc, setAt } from "../ported/structure/_kit"

const V = path.resolve(import.meta.dir, "..", "..", "vendor", "src", "lib", "studio")
const { validateV2Against, validateAgainst } = await import(path.join(V, "services", "ingest", "validate.ts"))
const diagram = await import(path.join(V, "contract", "schema", "diagram.schema.ts"))
const common = await import(path.join(V, "contract", "schema", "v2", "common.schema.ts"))
const bounds = await import(path.join(V, "contract", "schema", "figure-bounds.ts"))
const hints = await import(path.join(V, "contract", "schema", "v2", "refusal-hints.ts"))
const enums = await import(path.join(V, "contract", "enums.ts"))
const dispatch = await import(path.join(V, "contract", "dispatch.ts"))
const tokens = await import(path.join(V, "engine", "diagram", "core", "tokens.ts"))
const core = await import(path.join(V, "engine", "diagram", "core", "spec.ts"))
const layoutD = await import(path.join(V, "engine", "diagram", "layout-d", "index.ts"))
const capacity = await import(path.join(V, "engine", "diagram", "build", "capacity.ts"))

type Rec = Record<string, any>
type Issue = { pointer: string; keyword?: string; message: string }
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const B = bounds.FIGURE_BOUNDS as Rec
const DIAGRAM = BLOCK_AT(9)
const KINDS = ["rack", "relmatrix", "timeline", "scaleplan"] as const
type Kind = (typeof KINDS)[number]

// ---------------------------------------------------------------- valid specs (one per kind and mode)

/** v1 header around a spec body (the v2 block carries the body only). */
const v1 = (body: Rec, width = 166): Rec => ({
  $schema: "studio.diagram/v1",
  id: "4.1",
  title: "Gambar uji kontrak F11-B tetap satu kalimat simpulan.",
  classification: "BIASA",
  width_mm: width,
  labels_verified: true,
  sources: ["Data rekaan untuk pengujian kontrak"],
  ...body,
})

/** Rack elevation 12U, every U covered (no DATUM-49), rear face, one half-depth device, kW and kg. */
const rackElev = (): Rec => ({
  family: "rack",
  units: 12,
  rack_face: "rear",
  nodes: [
    { id: "ups", label: "UPS 3 kVA", u: 1, size: 2, kw: 0.6, kg: 38, class: {} },
    { id: "srv1", label: "Server komputasi", u: 3, size: 4, kw: 1.2, kg: 30, class: {} },
    { id: "sw1", label: "Sakelar akses", u: 7, size: 1, half_depth: true, kw: 0.2, kg: 4, class: {} },
    { id: "pp1", label: "Panel tambal", u: 8, size: 1, class: {} },
    { id: "srv2", label: "Server penyimpanan", u: 9, size: 4, kw: 0.9, kg: 28, class: {} },
  ],
  edges: [],
})

/** Legacy rack (no `units`): parity shape, class.row order, `u` = height. */
const rackLegacy = (): Rec => ({
  family: "rack",
  nodes: [
    { id: "patch", label: "Panel tambal", u: 1, class: { row: 0 } },
    { id: "sw", label: "Sakelar 24 port", u: 1, class: { row: 1 } },
    { id: "srv", label: "Server pemantauan", u: 2, class: { row: 2 } },
  ],
  edges: [],
})

const ids4 = ["a", "b", "c", "d"]
/** Square relmatrix (DSM): 4 nodes, two clusters on the diagonal, cells with value or mark, no diagonal cell. */
const relSquare = (): Rec => ({
  family: "relmatrix",
  nodes: ids4.map((id) => ({ id, label: `Modul ${id.toUpperCase()}`, class: {} })),
  zones: [
    { id: "k1", label: "Klaster 1", members: ["a", "b"] },
    { id: "k2", label: "Klaster 2", members: ["c", "d"] },
  ],
  cells: [
    { row: "a", col: "b", value: 3 },
    { row: "b", col: "a", value: "12" },
    { row: "c", col: "d", mark: "full" },
    { row: "d", col: "a", value: 1, mark: "half" },
  ],
  edges: [],
})

/** Rectangular relmatrix (traceability): rows r1, r2; cols s1..s3; dots and one forbidden mark. */
const relRect = (): Rec => ({
  family: "relmatrix",
  nodes: [
    { id: "r1", label: "Kebutuhan 1", matrix_axis: "row", class: {} },
    { id: "r2", label: "Kebutuhan 2", matrix_axis: "row", class: {} },
    { id: "s1", label: "Lembar 1", matrix_axis: "col", class: {} },
    { id: "s2", label: "Lembar 2", matrix_axis: "col", class: {} },
    { id: "s3", label: "Lembar 3", matrix_axis: "col", class: {} },
  ],
  cells: [
    { row: "r1", col: "s1", mark: "dot" },
    { row: "r1", col: "s3", mark: "dot" },
    { row: "r2", col: "s2", mark: "forbidden" },
  ],
  edges: [],
})

/** Absolute timeline: one zone, no offsets; points and ranges on theme lines; one uncertain range; one interaction. */
const tlAbs = (): Rec => ({
  family: "timeline",
  time_axis: { kind: "absolute", start: "2026-03-01", end: "2026-03-10", zone: "WIB" },
  status_at: "2026-03-08",
  nodes: [
    { id: "e1", label: "Gangguan terdeteksi", at: "2026-03-02T08:15", class: { lane: "Operasi" } },
    { id: "e2", label: "Tim siaga dipanggil", at: "2026-03-02T08:15", class: { lane: "Insiden" } },
    { id: "r1", label: "Pemulihan layanan", start: "2026-03-03", end: "2026-03-05", class: { lane: "Operasi" } },
    { id: "r2", label: "Analisis akar masalah", start: "2026-03-05", end: "2026-03-09", uncertain: true, class: { lane: "Insiden" } },
  ],
  edges: [{ from: "e1", to: "e2", kind: "data", label: "eskalasi" }],
})

/** Relative timeline (schedule): numbers + unit + origin; a diamond milestone; an accent task; one dependency. */
const tlRel = (): Rec => ({
  family: "timeline",
  time_axis: { kind: "relative", start: 0, end: 20, unit: "week", origin: "minggu 0 = kontrak ditandatangani" },
  status_at: 8,
  nodes: [
    { id: "t1", label: "Desain rinci", start: 0, end: 6, class: { lane: "Rekayasa", accent: true } },
    { id: "t2", label: "Pengadaan", start: 6, end: 14, class: { lane: "Pengadaan" } },
    { id: "m1", label: "Tinjauan desain", at: 6, class: { lane: "Rekayasa" } },
  ],
  edges: [{ from: "t1", to: "t2", kind: "data", label: "selesai-mulai" }],
})

/** Scaled plan 1:100 (f = 1 at 166 mm): 10 x 8 m, 0.6 m tiles, two footprints, one aisle area with no members. */
const spPlan = (): Rec => ({
  family: "scaleplan",
  scale_denominator: 100,
  extent_m: [10, 8],
  north_deg: 0,
  grid_m: 0.6,
  nodes: [
    { id: "row1", label: "Baris rak A", at_m: [1, 1], size_m: [6, 1.2], class: {} },
    { id: "row2", label: "Baris rak B", at_m: [1, 4], size_m: [6, 1.2], class: {} },
  ],
  zones: [{ id: "cold", label: "Lorong dingin", members: [], area_m: [1, 2.2, 6, 1.8] }],
  edges: [],
})

/** Map view: crs and north_ref required (R5); 1:50 000 is in the 1-2-5 series above 10 000 (maps only). */
const spMap = (): Rec => ({
  family: "scaleplan",
  view: "map",
  scale_denominator: 50000,
  extent_m: [5000, 4000],
  north_deg: -12.5,
  north_ref: "grid",
  crs: "WGS 84 / UTM zona 48S (EPSG:32748)",
  nodes: [
    { id: "s1", label: "Gardu induk", at_m: [500, 500], size_m: [1000, 600], class: {} },
    { id: "s2", label: "Menara", at_m: [3000, 2500], size_m: [800, 800], class: {} },
  ],
  edges: [],
})

const VALID: Record<string, () => Rec> = { rackElev, rackLegacy, relSquare, relRect, tlAbs, tlRel, spPlan, spMap }

// ---------------------------------------------------------------- schema helpers

const v1Issues = (body: Rec) => validateAgainst("studio.diagram/v1", v1(body)) as Issue[]
function v2Issues(body: Rec): Issue[] {
  const doc = probeDoc()
  setAt(doc, `${DIAGRAM}/spec`, body)
  return validateV2Against("studio.doc/v2", doc) as Issue[]
}
const both = (body: Rec) => ({ v1: v1Issues(body), v2: v2Issues(body) })
function accepted(body: Rec) {
  expect(both(body)).toEqual({ v1: [], v2: [] })
}
function refused(body: Rec, onlyV1 = false) {
  const r = both(body)
  expect(r.v1.length).toBeGreaterThan(0)
  if (!onlyV1) expect(r.v2.length).toBeGreaterThan(0)
}
/** Body of `make()` changed by `edit`. */
const tweak = (make: () => Rec, edit: (s: Rec) => void): Rec => {
  const s = make()
  edit(s)
  return s
}

// ---------------------------------------------------------------- spec-check helpers

const issues = (body: Rec) => core.validateSpec(clone(v1(body)))
const failsOf = (body: Rec) => issues(body).filter((i: Rec) => i.status === "FAIL")
const kindFails = (body: Rec, kind: Kind) => failsOf(body).filter((i: Rec) => i.checkId === `P1-${kind}`)
const ran = (body: Rec) => core.checksRunOf(issues(body)) as string[]

const CHECK_FILE: Record<Kind, string> = {
  rack: "spec-rack.ts",
  relmatrix: "spec-relmatrix.ts",
  timeline: "spec-timeline.ts",
  scaleplan: "spec-scaleplan.ts",
}
const src = (rel: string) => readFileSync(path.join(V, "engine", "diagram", rel), "utf8")
/** A kind's check file is filled once its row replaced the 54c pass-through stub. */
const checkBuilt = (k: Kind) => !src(path.join("core", CHECK_FILE[k])).includes("Pass-through stub")
const LAYOUT_FILE: Record<Kind, string> = {
  rack: "layout-c/rack.ts",
  relmatrix: "layout-d/relmatrix.ts",
  timeline: "layout-d/timeline.ts",
  scaleplan: "layout-d/scaleplan.ts",
}
const layoutIsStub = (k: Kind) => src(LAYOUT_FILE[k]).includes("throw new DiagramDefect(`DIAGRAM_FAMILY_NOT_BUILT")

// ================================================================= (a) schema accept

describe("row 55 (a): the valid spec of every kind and mode is accepted in v1 and v2", () => {
  for (const [name, make] of Object.entries(VALID)) {
    test(name, () => accepted(make()))
  }
  test("v1-only display sizes are accepted in v1 at their edges (rack elevation)", () => {
    for (const [u, w] of [
      [2.4, 30],
      [4.0, 100],
      [2.85, 62],
    ]) {
      expect(v1Issues({ ...rackElev(), u_height_mm: u, rack_width_mm: w })).toEqual([])
    }
  })
})

// ================================================================= (b) schema refuse and bounds

describe("row 55 (b): bounds", () => {
  test("the register bounds have their F11-B values", () => {
    expect(B.diagramMatrixCells).toBe(625)
    expect(B.diagramMatrixCells).toBe(B.diagramNodes * B.diagramNodes)
    expect(B.diagramTimeText).toBe(16)
  })

  test("relmatrix cells: 625 accepted, 626 refused (v1 and v2)", () => {
    const n = 25
    const nodes = Array.from({ length: n }, (_, i) => ({ id: `n${i}`, label: `Simpul ${i}`, class: {} }))
    const grid = nodes.flatMap((r) => nodes.map((c) => ({ row: r.id, col: c.id, mark: "dot" })))
    expect(grid.length).toBe(625)
    accepted({ family: "relmatrix", nodes, cells: grid, edges: [] })
    refused({ family: "relmatrix", nodes, cells: [...grid, { row: "n0", col: "n1", mark: "dot" }], edges: [] })
  })

  test("relmatrix cell: row and col required, no other key, value 0..999 or <= 3 characters, mark enum", () => {
    const cell = (c: Rec) => tweak(relSquare, (s) => (s.cells = [c]))
    accepted(cell({ row: "a", col: "b", value: 0 }))
    accepted(cell({ row: "a", col: "b", value: 999 }))
    accepted(cell({ row: "a", col: "b", value: "abc" }))
    refused(cell({ col: "b", value: 1 }))
    refused(cell({ row: "a", value: 1 }))
    refused(cell({ row: "a", col: "b", value: 1, note: "x" }))
    refused(cell({ row: "a", col: "b", value: 1000 }))
    refused(cell({ row: "a", col: "b", value: -1 }))
    refused(cell({ row: "a", col: "b", value: 1.5 }))
    refused(cell({ row: "a", col: "b", value: "abcd" }))
    refused(cell({ row: "a", col: "b", mark: "cross" }))
    refused(cell({ row: "", col: "b", mark: "dot" }))
    refused(cell({ row: "x".repeat(65), col: "b", mark: "dot" }))
    refused(tweak(relSquare, (s) => (s.cells = { row: "a", col: "b" })))
  })

  test("node matrix_axis enum", () => {
    refused(tweak(relRect, (s) => (s.nodes[0].matrix_axis = "column")))
  })

  test("rack: units 1..60, rack_face enum, node size 1..60, half_depth boolean, kw 0..100, kg 0..2000", () => {
    accepted({ ...rackElev(), units: 60 })
    accepted({ ...rackElev(), units: 1, nodes: [{ id: "x", label: "X", u: 1, size: 1, class: {} }] })
    for (const units of [0, 61, 12.5, "12"]) refused({ ...rackElev(), units })
    refused({ ...rackElev(), rack_face: "side" })
    const node = (k: string, v: unknown) => tweak(rackElev, (s) => (s.nodes[0][k] = v))
    accepted(node("size", 60))
    for (const [k, bad] of [
      ["size", 0],
      ["size", 61],
      ["size", 1.5],
      ["half_depth", "ya"],
      ["kw", -0.1],
      ["kw", 100.1],
      ["kg", -1],
      ["kg", 2000.5],
    ] as const) {
      refused(node(k, bad))
    }
    accepted(node("kw", 100))
    accepted(node("kg", 2000))
  })

  test("rack display sizes: v1 edges refused outside 2.4..4.0 and 30..100; refused in v2 at any value", () => {
    for (const u_height_mm of [2.39, 4.01]) expect(v1Issues({ ...rackElev(), u_height_mm }).length).toBeGreaterThan(0)
    for (const rack_width_mm of [29.9, 100.1]) expect(v1Issues({ ...rackElev(), rack_width_mm }).length).toBeGreaterThan(0)
    expect(v2Issues({ ...rackElev(), u_height_mm: 2.85 }).length).toBeGreaterThan(0)
    expect(v2Issues({ ...rackElev(), rack_width_mm: 62 }).length).toBeGreaterThan(0)
  })

  test("timeline: time text <= 16 characters; time_axis needs kind, start, end; zone <= 16; origin <= 48; unit enum", () => {
    const axis = (edit: (a: Rec) => void) => tweak(tlAbs, (s) => edit(s.time_axis))
    accepted(axis((a) => (a.zone = "z".repeat(16))))
    refused(axis((a) => (a.zone = "z".repeat(17))))
    refused(axis((a) => (a.zone = "")))
    refused(axis((a) => (a.end = "2026-03-10T00:00:0")))
    accepted(axis((a) => (a.end = "2026-03-10T23:59")))
    for (const k of ["kind", "start", "end"]) refused(axis((a) => delete a[k]))
    refused(axis((a) => (a.kind = "calendar")))
    refused(axis((a) => (a.offset = "+07:00")))
    refused(axis((a) => (a.start = true)))
    const rel = (edit: (a: Rec) => void) => tweak(tlRel, (s) => edit(s.time_axis))
    accepted(rel((a) => (a.origin = "o".repeat(48))))
    refused(rel((a) => (a.origin = "o".repeat(49))))
    refused(rel((a) => (a.unit = "year")))
    for (const unit of ["minute", "hour", "day", "week", "month"]) accepted(rel((a) => (a.unit = unit)))
    refused(tweak(tlAbs, (s) => (s.time_axis = "2026-03")))
  })

  test("timeline node and status_at: time values only, uncertain boolean", () => {
    const n0 = (k: string, v: unknown) => tweak(tlAbs, (s) => (s.nodes[0][k] = v))
    refused(n0("at", "2026-03-02T08:15:00+07"))
    refused(n0("at", ["2026-03-02"]))
    refused(n0("start", { t: 1 }))
    refused(n0("uncertain", "ya"))
    refused(tweak(tlAbs, (s) => (s.status_at = "x".repeat(17))))
    refused(tweak(tlAbs, (s) => (s.status_at = null)))
  })

  test("scaleplan: denominator integer 1..1 000 000; extent_m two numbers > 0 and <= 100 000; north_deg -180..180", () => {
    for (const d of [1, 1000000]) accepted({ ...spPlan(), scale_denominator: d })
    for (const d of [0, 1000001, 2.5, "100"]) refused({ ...spPlan(), scale_denominator: d })
    for (const e of [[0, 8], [10, -1], [10], [10, 8, 1], [100001, 8], ["10", 8]]) refused({ ...spPlan(), extent_m: e })
    accepted({ ...spPlan(), extent_m: [100000, 0.001] })
    for (const n of [-180, 180]) accepted({ ...spPlan(), north_deg: n })
    for (const n of [-180.1, 180.1, "0"]) refused({ ...spPlan(), north_deg: n })
  })

  test("scaleplan: view, north_ref enums; crs 1..80; grid_m > 0 and <= 10 000", () => {
    refused({ ...spMap(), view: "elevation" })
    refused({ ...spMap(), north_ref: "magnetic" })
    accepted({ ...spMap(), north_ref: "true" })
    accepted({ ...spMap(), crs: "c".repeat(80) })
    refused({ ...spMap(), crs: "c".repeat(81) })
    refused({ ...spMap(), crs: "" })
    accepted({ ...spPlan(), grid_m: 10000 })
    for (const g of [0, -0.6, 10000.1]) refused({ ...spPlan(), grid_m: g })
  })

  test("scaleplan node at_m/size_m and zone area_m: metre pairs and quadruples, >= 0, <= 100 000", () => {
    const n0 = (k: string, v: unknown) => tweak(spPlan, (s) => (s.nodes[0][k] = v))
    accepted(n0("at_m", [0, 0]))
    for (const bad of [[1], [1, 2, 3], [-1, 0], [0, 100001], ["1", 0]]) {
      refused(n0("at_m", bad))
      refused(n0("size_m", bad))
    }
    const area = (v: unknown) => tweak(spPlan, (s) => (s.zones[0].area_m = v))
    accepted(area([0, 0, 10, 8]))
    for (const bad of [[0, 0, 10], [0, 0, 10, 8, 1], [0, -1, 10, 8], [0, 0, 10, 100001]]) refused(area(bad))
  })

  test("an unknown field is refused at spec, node and zone level", () => {
    refused({ ...spPlan(), scale: "1:100" })
    refused(tweak(rackElev, (s) => (s.nodes[0].height_u = 2)))
    refused(tweak(spPlan, (s) => (s.zones[0].area = [0, 0, 1, 1])))
  })
})

describe("row 55 (b): the v2 field list and the kind catalogue", () => {
  const F11B_SPEC = ["units", "rack_face", "cells", "time_axis", "status_at", "scale_denominator", "extent_m", "view", "north_deg", "north_ref", "crs", "grid_m"]
  const F11B_NODE = ["size", "half_depth", "kw", "kg", "matrix_axis", "at", "start", "end", "uncertain", "at_m", "size_m"]
  test("DiagramSpecV2 re-exports the F11-B spec fields after `sheet` in F11-B C6 order, not the v1-only display sizes", () => {
    const keys = Object.keys((common.commonV2Schema as Rec).$defs.DiagramSpecV2.properties)
    const at = keys.indexOf("sheet")
    expect(at).toBeGreaterThanOrEqual(0)
    const after = keys.slice(at + 1).filter((k) => F11B_SPEC.includes(k))
    expect(after).toEqual(F11B_SPEC)
    expect(keys).not.toContain("u_height_mm")
    expect(keys).not.toContain("rack_width_mm")
  })
  test("every catalogue name (DIAGRAM_KIND_FIELDS) is a v1 schema field of its object; the F11-B names are all there", () => {
    const props = (diagram.diagramSchema as Rec).properties
    const cat = hints.DIAGRAM_KIND_FIELDS as Record<string, string[]>
    for (const k of cat.spec) expect(Object.keys(props), k).toContain(k)
    for (const k of cat.node) expect(Object.keys(props.nodes.items.properties), k).toContain(k)
    for (const k of cat.zone) expect(Object.keys(props.zones.items.properties), k).toContain(k)
    expect(cat.spec).toEqual(expect.arrayContaining([...F11B_SPEC, "u_height_mm", "rack_width_mm"]))
    expect(cat.node).toEqual(expect.arrayContaining(F11B_NODE))
    expect(cat.zone).toEqual(["area_m"])
    expect(hints.DIAGRAM_KINDS_GUIDE_URI).toBe("studio://skema/diagram-kinds")
  })
})

// ================================================================= (c) spec checks

describe("row 55 (c): spec checks on the valid specs", () => {
  for (const [name, make] of Object.entries(VALID)) {
    test(`${name}: no FAIL`, () => expect(failsOf(make())).toEqual([]))
  }
  // F11-B 3.3.1: `shape: "diamond"` = milestone on a timeline. Row 70a exempted timeline milestones from
  // P3-diamond-exits (request of row 55); the former `test.failing` pin is now a plain test.
  test("timeline milestone (diamond) passes the generic checks", () => {
    expect(failsOf(tweak(tlRel, (s) => (s.nodes[2].shape = "diamond")))).toEqual([])
  })
  test("each new family lists its own P1 check in `ran`; an elevation rack lists P1-rack; a legacy rack does not", () => {
    expect(ran(relSquare())).toContain("P1-relmatrix")
    expect(ran(relRect())).toContain("P1-relmatrix")
    expect(ran(tlAbs())).toContain("P1-timeline")
    expect(ran(tlRel())).toContain("P1-timeline")
    expect(ran(spPlan())).toContain("P1-scaleplan")
    expect(ran(spMap())).toContain("P1-scaleplan")
    expect(ran(rackElev())).toContain("P1-rack")
    expect(ran(rackLegacy())).not.toContain("P1-rack")
  })
  test("a spec of one kind runs no other kind's check", () => {
    for (const [name, make] of Object.entries(VALID)) {
      const fam = make().family as Kind
      const others = KINDS.filter((k) => k !== fam).map((k) => `P1-${k}`)
      expect(ran(make()).filter((id) => others.includes(id)), name).toEqual([])
    }
  })
})

describe("row 55 (c): every kind field is refused on every other family by its own check", () => {
  // field -> [object, a schema-valid value, owning kind]
  const FIELDS: Array<[string, "spec" | "node" | "zone", unknown, Kind]> = [
    ["units", "spec", 12, "rack"],
    ["rack_face", "spec", "front", "rack"],
    ["u_height_mm", "spec", 2.85, "rack"],
    ["rack_width_mm", "spec", 62, "rack"],
    ["size", "node", 1, "rack"],
    ["half_depth", "node", true, "rack"],
    ["kw", "node", 1, "rack"],
    ["kg", "node", 1, "rack"],
    ["cells", "spec", [], "relmatrix"],
    ["matrix_axis", "node", "row", "relmatrix"],
    ["time_axis", "spec", { kind: "relative", start: 0, end: 1 }, "timeline"],
    ["status_at", "spec", 1, "timeline"],
    ["at", "node", 1, "timeline"],
    ["start", "node", 0, "timeline"],
    ["end", "node", 1, "timeline"],
    ["uncertain", "node", true, "timeline"],
    ["scale_denominator", "spec", 100, "scaleplan"],
    ["extent_m", "spec", [1, 1], "scaleplan"],
    ["view", "spec", "plan", "scaleplan"],
    ["north_deg", "spec", 0, "scaleplan"],
    ["north_ref", "spec", "grid", "scaleplan"],
    ["crs", "spec", "WGS 84", "scaleplan"],
    ["grid_m", "spec", 1, "scaleplan"],
    ["at_m", "node", [0, 0], "scaleplan"],
    ["size_m", "node", [1, 1], "scaleplan"],
    ["area_m", "zone", [0, 0, 1, 1], "scaleplan"],
  ]
  // A plain host of each other family; valid on its own (no FAIL from the kind checks).
  const HOSTS: Record<string, () => Rec> = {
    layered: () => ({ family: "layered", nodes: [{ id: "a", label: "A", class: { tier: 0 } }], zones: [{ id: "z", label: "Z", members: ["a"] }], edges: [] }),
    rack: rackLegacy,
    relmatrix: relSquare,
    timeline: tlRel,
    scaleplan: spPlan,
  }
  const put = (host: Rec, where: string, k: string, v: unknown) => {
    if (where === "spec") host[k] = clone(v)
    else if (where === "node") host.nodes[0][k] = clone(v)
    else (host.zones ??= [{ id: "z", label: "Z", members: [] }])[0][k] = clone(v)
    return host
  }
  test("field coverage equals the catalogue (F11-B part)", () => {
    const cat = hints.DIAGRAM_KIND_FIELDS as Record<string, string[]>
    const f11a = new Set(["interlocks", "number_messages", "fragments", "gate_type", "prob"])
    expect(FIELDS.map(([k]) => k).sort()).toEqual([...cat.spec, ...cat.node, ...cat.zone].filter((k) => !f11a.has(k)).sort())
  })
  for (const [k, where, value, owner] of FIELDS) {
    test(`${k} (${owner})`, () => {
      for (const [fam, host] of Object.entries(HOSTS)) {
        if (fam === owner) continue
        const s = put(host(), where, k, value)
        expect(v1Issues(s), `${k} on ${fam}: schema accepts the shape`).toEqual([])
        const f = kindFails(s, owner)
        expect(f.length, `${k} on ${fam}`).toBe(1)
        expect(f[0].detail).toContain(`hanya untuk family ${owner}`)
        expect(String(f[0].pointer)).toMatch(new RegExp(`/${k}$`))
      }
    })
  }
})

describe("row 55 (c): DATUM-49 (REPORT only, F11-B 4)", () => {
  test("a fully covered elevation rack has no DATUM-49 entry", () => {
    expect(issues(rackElev()).filter((i: Rec) => i.checkId === "DATUM-49")).toEqual([])
  })
  test("an elevation rack with empty U runs: DATUM-49 entries are REPORT only, never in `ran`, never block", () => {
    const gaps = tweak(rackElev, (s) => (s.nodes = s.nodes.filter((n: Rec) => n.id !== "sw1" && n.id !== "srv2")))
    const d49 = issues(gaps).filter((i: Rec) => i.checkId === "DATUM-49")
    for (const i of d49) expect(i.status).toBe("REPORT")
    expect(ran(gaps)).not.toContain("DATUM-49")
    expect(failsOf(gaps)).toEqual([])
    // Once row 67 fills the report: U7 and U9-U12 are the two empty runs.
    if (checkBuilt("rack")) expect(d49.length).toBe(2)
  })
  test("a legacy rack and the other kinds never carry DATUM-49", () => {
    for (const make of [rackLegacy, relSquare, tlAbs, spPlan]) {
      expect(issues(make()).filter((i: Rec) => i.checkId === "DATUM-49")).toEqual([])
    }
  })
})

// ================================================================= (e) refuse cases of the kind rules (once built)

/** One refuse case: the spec breaks exactly one rule of its kind (F11-B section and rule id in the name). */
type Case = [string, () => Rec]
const RULES: Record<Kind, Case[]> = {
  rack: [
    ["R1 size without units (legacy)", () => tweak(rackLegacy, (s) => (s.nodes[0].size = 1))],
    ["R2 class.row in elevation", () => tweak(rackElev, (s) => (s.nodes[0].class = { row: 0 }))],
    ["R3 u not an integer >= 1", () => tweak(rackElev, (s) => (s.nodes[3].u = 0))],
    ["R3 u fractional", () => tweak(rackElev, (s) => (s.nodes[3].u = 8.5))],
    ["R4 above units", () => tweak(rackElev, (s) => (s.nodes[4].size = 5))],
    ["R5 two devices share a U", () => tweak(rackElev, (s) => (s.nodes[3].u = 7))],
    ["R7 an edge in elevation", () => tweak(rackElev, (s) => (s.edges = [{ from: "sw1", to: "pp1", kind: "data", label: "kabel" }]))],
    ["R8 kw in legacy", () => tweak(rackLegacy, (s) => (s.nodes[0].kw = 0.2))],
  ],
  relmatrix: [
    ["R1 cells missing", () => tweak(relSquare, (s) => delete s.cells)],
    ["R1 cells empty", () => tweak(relSquare, (s) => (s.cells = []))],
    ["R2 cell row not a node", () => tweak(relSquare, (s) => (s.cells[0].row = "zz"))],
    ["R2 cell on the wrong axis", () => tweak(relRect, (s) => (s.cells[0] = { row: "s1", col: "r1", mark: "dot" }))],
    ["R3 matrix_axis on some nodes only", () => tweak(relRect, (s) => delete s.nodes[4].matrix_axis)],
    ["R3 rectangular without a col node", () => tweak(relRect, (s) => {
      s.nodes = s.nodes.filter((n: Rec) => n.matrix_axis === "row")
      s.cells = [{ row: "r1", col: "r2", mark: "dot" }]
    })],
    ["R4 zone members not consecutive", () => tweak(relSquare, (s) => (s.zones = [{ id: "k", label: "K", members: ["a", "c"] }]))],
    ["R4 zone in a rectangular matrix", () => tweak(relRect, (s) => (s.zones = [{ id: "k", label: "K", members: ["r1", "r2"] }]))],
    ["R5 diagonal cell", () => tweak(relSquare, (s) => s.cells.push({ row: "c", col: "c", mark: "dot" }))],
    ["R5 duplicate cell", () => tweak(relSquare, (s) => s.cells.push({ row: "a", col: "b", mark: "dot" }))],
    ["R6 an edge", () => tweak(relSquare, (s) => (s.edges = [{ from: "a", to: "b", kind: "data", label: "x" }]))],
    ["R8 cell with neither value nor mark", () => tweak(relSquare, (s) => s.cells.push({ row: "b", col: "c" }))],
  ],
  timeline: [
    ["R1 time_axis missing", () => tweak(tlAbs, (s) => delete s.time_axis)],
    ["R2 absolute without zone", () => tweak(tlAbs, (s) => delete s.time_axis.zone)],
    ["R2 a time with an offset", () => tweak(tlAbs, (s) => (s.nodes[0].at = "2026-03-02+07:00"))],
    ["R3 relative without unit", () => tweak(tlRel, (s) => delete s.time_axis.unit)],
    ["R3 relative without origin", () => tweak(tlRel, (s) => delete s.time_axis.origin)],
    ["R3 a string time on a relative axis", () => tweak(tlRel, (s) => (s.nodes[2].at = "6"))],
    ["R3 a number on an absolute axis", () => tweak(tlAbs, (s) => (s.nodes[0].at = 3))],
    ["R4 neither at nor a range", () => tweak(tlRel, (s) => delete s.nodes[2].at)],
    ["R4 both at and a range", () => tweak(tlRel, (s) => (s.nodes[0].at = 3))],
    ["R4 start after end", () => tweak(tlRel, (s) => (s.nodes[1].start = 15))],
    ["R4 uncertain on a point", () => tweak(tlRel, (s) => (s.nodes[2].uncertain = true))],
    ["R5 an item outside the axis", () => tweak(tlRel, (s) => (s.nodes[1].end = 21))],
    ["R5 status_at outside the axis", () => tweak(tlAbs, (s) => (s.status_at = "2026-03-11"))],
    ["R6 a node without class.lane", () => tweak(tlRel, (s) => (s.nodes[1].class = {}))],
  ],
  scaleplan: [
    ["R1 scale_denominator missing", () => tweak(spPlan, (s) => delete s.scale_denominator)],
    ["R1 extent_m missing", () => tweak(spPlan, (s) => delete s.extent_m)],
    ["R1 north_deg missing", () => tweak(spPlan, (s) => delete s.north_deg)],
    ["R2 1:250 is not in the series", () => ({ ...spPlan(), scale_denominator: 250 })],
    ["R2 1:30 000 is not in the series", () => ({ ...spPlan(), scale_denominator: 30000 })],
    ["R2 a plan above 1:10 000", () => ({ ...spPlan(), scale_denominator: 20000, extent_m: [1000, 800] })],
    ["R3 a node without size_m", () => tweak(spPlan, (s) => delete s.nodes[0].size_m)],
    ["R3 a node outside extent_m", () => tweak(spPlan, (s) => (s.nodes[0].at_m = [5, 1]))],
    ["R4 a zone area outside extent_m", () => tweak(spPlan, (s) => (s.zones[0].area_m = [1, 2.2, 9.5, 1.8]))],
    ["R5 a map without crs", () => tweak(spMap, (s) => delete s.crs)],
    ["R5 a map without north_ref", () => tweak(spMap, (s) => delete s.north_ref)],
    ["R6 an edge", () => tweak(spPlan, (s) => (s.edges = [{ from: "row1", to: "row2", kind: "data", label: "kabel" }]))],
    ["R7 two footprints overlap", () => tweak(spPlan, (s) => (s.nodes[1].at_m = [2, 1.5]))],
  ],
}

describe("row 55 (e): accepted series values of P1-scaleplan R2 (once built)", () => {
  test.skipIf(!checkBuilt("scaleplan"))("1:1, 1:50, 1:10 000 for a plan; 1:1 000 000 for a map", () => {
    expect(kindFails({ ...spPlan(), scale_denominator: 1, extent_m: [0.1, 0.08], nodes: [], zones: [] }, "scaleplan")).toEqual([])
    expect(kindFails({ ...spPlan(), scale_denominator: 50 }, "scaleplan")).toEqual([])
    expect(kindFails({ ...spPlan(), scale_denominator: 10000, extent_m: [1000, 800] }, "scaleplan")).toEqual([])
    expect(kindFails({ ...spMap(), scale_denominator: 1000000, extent_m: [100000, 80000] }, "scaleplan")).toEqual([])
  })
})

for (const kind of KINDS) {
  describe(`row 55 (e): P1-${kind} refuse cases (run once row ${{ rack: 67, relmatrix: "69a", timeline: "70a", scaleplan: 71 }[kind]} fills ${CHECK_FILE[kind]})`, () => {
    for (const [name, make] of RULES[kind]) {
      test.skipIf(!checkBuilt(kind))(name, () => {
        const s = make()
        expect(v1Issues(s), "refuse cases are schema-valid: the rule is the engine's").toEqual([])
        expect(kindFails(s, kind).length).toBeGreaterThan(0)
      })
    }
    test(`the refuse cases are schema-valid now (contract for row ${kind})`, () => {
      for (const [name, make] of RULES[kind]) expect(v1Issues(make()), name).toEqual([])
    })
  })
}

// ================================================================= (d) registry, dispatch, capacity

describe("row 55 (d): registry", () => {
  const ORDER = ["layered", "topology", "stack", "flow", "swimlane", "sequence", "sld", "rack", "graph", "gatetree", "relmatrix", "timeline", "scaleplan"]
  test("family enum, P9-01 list and FAMILIES carry the three new families in register order", () => {
    expect([...enums.DIAGRAM_FAMILIES]).toEqual(ORDER)
    const fam = tokens.FAMILIES as Record<string, { drawWhen: string; engine: string }>
    expect(fam.relmatrix.engine).toBe("layout_relmatrix")
    expect(fam.timeline.engine).toBe("layout_timeline")
    expect(fam.scaleplan.engine).toBe("layout_scaleplan")
    expect(Object.keys(fam).sort()).toEqual([...ORDER].sort())
    const schemaEnum = (diagram.diagramSchema as Rec).properties.family.enum
    expect(schemaEnum).toEqual(expect.arrayContaining(["relmatrix", "timeline", "scaleplan"]))
  })
  test("P9-01 enum (params/figure.ts) lists the 13 families", () => {
    const text = readFileSync(path.join(V, "params", "figure.ts"), "utf8")
    const line = text.split("\n").find((l) => l.includes("enum: [") && l.includes("scaleplan"))
    expect(line).toBeDefined()
    for (const f of ORDER) expect(line!).toContain(`"${f}"`)
  })
  test("SPEC_CHECK_IDS: P1-rack, DATUM-49, P1-relmatrix, P1-timeline, P1-scaleplan in that order, no DATUM-50", () => {
    const ids = [...core.SPEC_CHECK_IDS] as string[]
    const at = ids.indexOf("P1-rack")
    expect(ids.slice(at, at + 5)).toEqual(["P1-rack", "DATUM-49", "P1-relmatrix", "P1-timeline", "P1-scaleplan"])
    expect(ids).not.toContain("DATUM-50")
  })
})

describe("row 55 (d): layout dispatch", () => {
  test("relmatrix, timeline, scaleplan dispatch to the layout-d exports", () => {
    const L = dispatch.DIAGRAM_LAYOUTS as Rec
    expect(L.relmatrix).toBe(layoutD.layoutRelMatrix)
    expect(L.timeline).toBe(layoutD.layoutTimeline)
    expect(L.scaleplan).toBe(layoutD.layoutScalePlan)
    expect(typeof L.rack).toBe("function")
    for (const f of enums.DIAGRAM_FAMILIES as readonly string[]) expect(typeof L[f], f).toBe("function")
  })
  const FN: Record<Exclude<Kind, "rack">, () => Rec> = { relmatrix: relSquare, timeline: tlAbs, scaleplan: spPlan }
  for (const [kind, make] of Object.entries(FN) as Array<[Exclude<Kind, "rack">, () => Rec]>) {
    test.skipIf(!layoutIsStub(kind))(`${kind}: the contract stub refuses with DIAGRAM_FAMILY_NOT_BUILT (until row fills it)`, () => {
      let err: any = null
      try {
        ;(dispatch.DIAGRAM_LAYOUTS as Rec)[kind](v1(make()), {} as never)
      } catch (e) {
        err = e
      }
      expect(err).not.toBeNull()
      expect(String(err?.message)).toContain("DIAGRAM_FAMILY_NOT_BUILT")
      expect(err?.checkId ?? err?.details?.checkId ?? String(err?.message)).toContain("DIAGRAM_FAMILY_NOT_BUILT")
    })
  }
})

describe("row 55 (d): capacity hints (F11-B 6)", () => {
  const HINT: Record<Kind, string> = {
    rack: "kurangi perangkat 1U berlabel penunjuk, persingkat sub, atau pecah per muka rak",
    relmatrix: "persingkat label baris/kolom atau pecah matriks per klaster",
    timeline: "persingkat label peristiwa, sebar ke garis tema lain, atau pecah per fase",
    scaleplan: "pakai penyebut ISO 5455 lebih besar atau pecah denah per bagian",
  }
  const MAKE: Record<Kind, () => Rec> = { rack: rackElev, relmatrix: relSquare, timeline: tlAbs, scaleplan: spPlan }
  for (const kind of KINDS) {
    test(`${kind}: DATUM-37 hint names the remedy and the width`, () => {
      for (const w of [128, 166]) {
        expect(capacity.capacityAction(v1(MAKE[kind](), w), "DATUM-37")).toBe(`${HINT[kind]} (lebar ${w} mm)`)
      }
    })
  }
  test("a legacy rack keeps the default hint", () => {
    expect(capacity.capacityAction(v1(rackLegacy(), 128), "DATUM-37")).toBe("persingkat label atau pecah menjadi 2 diagram (lebar 128 mm)")
  })
})

// ================================================================= reference fixtures (F11-B 7), once written

describe("row 55: reference fixtures of F11-B 7 pass the v1 schema once their row writes them", () => {
  const DIR = path.resolve(import.meta.dir, "..", "rel138-f11b", "fixtures")
  const NAMES = [
    "dg_rack_elev_gpu",
    "dg_rack_elev_net",
    "dg_relmatrix",
    "dg_relmatrix_trace",
    "dg_timeline",
    "dg_timeline_schedule",
    "dg_scaleplan",
    "dg_scaleplan_site",
  ]
  for (const name of NAMES) {
    const file = path.join(DIR, `${name}.json`)
    test.skipIf(!existsSync(file))(name, () => {
      const spec = JSON.parse(readFileSync(file, "utf8"))
      expect(validateAgainst("studio.diagram/v1", spec)).toEqual([])
    })
  }
})
