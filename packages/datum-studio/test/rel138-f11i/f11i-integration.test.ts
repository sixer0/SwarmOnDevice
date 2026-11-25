// Swarm 1.3.8 integration row F11-I (decision C28): the shared-file requests of the F11 wave, one test group each.
// 1. row 66a build/svg.ts patch: no empty "" edge-label band on gatetree, so the raw SVG is lint zero.
// 2. row 66a core/key.ts: automatic AND / OR key rows when a gatetree draws that gate (F11-A 5.2 rule 4).
// 3. row 71 + row 67 core/sheet.ts / core/estimate.ts: trueScale boxes stay as placed and the content bottom (scale bar,
//    rack totals) is in the sheet height, so estimate height = build height (T-E1) for scaleplan and rack elevation.
// 4. row 71 build/svg.ts: a scaleplan `area_m` zone with `members: []` is an area, not a P5-zone defect.
// 5. K-44 sheet/frame.ts: SCALE_RATIO_DROPPED for a scaleplan placed on a framed sheet at a scale other than 1.0.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { useStudioEnv } from "../ported/_env"
useStudioEnv()
const V = path.resolve(import.meta.dir, "..", "..", "vendor", "src", "lib", "studio")
const D = path.join(V, "engine", "diagram")
const { buildDiagramSvg } = await import(path.join(D, "build", "index.ts"))
const { lintDiagramGeometry } = await import(path.join(D, "fit", "lint.ts"))
const { autoKeyEntries } = await import(path.join(D, "core", "key.ts"))
const { Sheet } = await import(path.join(D, "core", "sheet.ts"))
const { estimate } = await import(path.join(D, "core", "estimate.ts"))
const { placeDiagram } = await import(path.join(D, "build", "place.ts"))
const { DIAGRAM_LAYOUTS } = await import(path.join(V, "contract", "dispatch.ts"))
const { sheetScaleRatioNotice } = await import(path.join(D, "sheet", "frame.ts"))
const { framedSheetSvg } = await import(path.join(V, "services", "render", "standalone.ts"))
const { diagramApparatusOptions } = await import(path.join(V, "services", "render", "figures.ts"))

type J = Record<string, any>
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const GT = path.resolve(import.meta.dir, "..", "f11-gatetree", "fixtures")
const fx = (name: string): J => JSON.parse(readFileSync(path.join(GT, `${name}.json`), "utf8"))
const at = (s: J, w: number): J => ({ ...clone(s), width_mm: w })

describe("1. gatetree: no empty edge-label band (row 66a patch)", () => {
  const BUILDS = [["dg_gatetree_row", 128], ["dg_gatetree_row", 166], ["dg_gatetree_small", 128], ["dg_gatetree_small", 166], ["dg_gatetree", 166]] as const
  for (const [name, w] of BUILDS)
    test(`${name} @${w}: raw SVG lint zero, no empty <text>`, () => {
      const r = buildDiagramSvg(at(fx(name), w), { release: true })
      expect(r.svg).not.toMatch(/<text [^>]*><\/text>/)
      expect(lintDiagramGeometry(r.svg).score).toBe(0)
    })
  test("another family keeps drawing its edge labels", () => {
    const s = { $schema: "studio.diagram/v1", family: "layered", id: "1.1", title: "A memasok B lewat satu jalur data.", classification: "BIASA", width_mm: 166, labels_verified: true, sources: ["S"],
      nodes: [{ id: "a", label: "A", class: { tier: 0 } }, { id: "b", label: "B", class: { tier: 1 } }], edges: [{ from: "a", to: "b", kind: "data", label: "pasok" }] }
    expect(buildDiagramSvg(s, { release: true }).svg).toContain(">pasok</text>")
  })
})

describe("2. gatetree: automatic AND / OR key rows (core/key.ts)", () => {
  test("both gates used: AND then OR, text-only, default labels; the lone line kind is not added", () => {
    const e = autoKeyEntries(fx("dg_gatetree_small"))
    expect(e.map((x: J) => x.label)).toEqual(["AND (p = hasil kali)", "OR (p = 1 - hasil kali (1 - p))"])
    expect(e.every((x: J) => x.sample.kind === "none" && x.used && x.group === "symbols")).toBe(true)
  })
  test("EN labels", () => {
    expect(autoKeyEntries(fx("dg_gatetree_small"), { lang: "EN" }).map((x: J) => x.label)).toEqual(["AND (p = product)", "OR (p = 1 - product (1 - p))"])
  })
  test("only the gate types drawn (gate_type with 2+ children)", () => {
    const s = fx("dg_gatetree_small")
    for (const n of s.nodes) if (n.gate_type) n.gate_type = "or"
    expect(autoKeyEntries(s).map((x: J) => x.symbol)).toEqual(["gate-or"])
  })
  test("an author {symbol,label} labels the gate row; a legacy row with the word 'and' does not", () => {
    const s = fx("dg_gatetree_small")
    s.legend = [{ symbol: "gate-and", label: "AND: semua harus terjadi" }, "data and control"]
    const e = autoKeyEntries(s)
    expect(e.find((x: J) => x.symbol === "gate-and").label).toBe("AND: semua harus terjadi")
    expect(e.find((x: J) => x.symbol === "gate-or").labelSource).toBe("standard")
  })
  test("a figure without gates is unchanged", () => {
    const s = fx("dg_gatetree_small")
    for (const n of s.nodes) delete n.gate_type
    expect(autoKeyEntries(s)).toEqual([])
  })
})

const plan = (w: number, extra: J = {}): J => ({
  $schema: "studio.diagram/v1",
  family: "scaleplan",
  id: "9.3",
  title: "Denah ruang data 1:100 menempatkan rak pada ubin bernama.",
  classification: "BIASA",
  width_mm: w,
  labels_verified: true,
  sources: ["Data rekaan untuk pengujian"],
  scale_denominator: 100,
  extent_m: [5, 4],
  north_deg: 0,
  grid_m: 0.6,
  nodes: [
    { id: "r1", label: "Rak 1", at_m: [1, 1], size_m: [0.6, 1.2], class: {} },
    { id: "r2", label: "Rak 2", at_m: [2.2, 1], size_m: [0.6, 1.2], class: {} },
  ],
  edges: [],
  ...extra,
})
const AREA = { zones: [{ id: "lorong", label: "Lorong dingin", members: [], area_m: [1.6, 1, 0.6, 1.2] }] }

describe("3. trueScale + contentBottom: estimate = build (T-E1)", () => {
  const ID = { release: false, ...diagramApparatusOptions("ID") }
  for (const w of [128, 166])
    for (const [name, extra] of [["plan", {}], ["plan with area", AREA]] as const)
      test(`scaleplan ${name} @${w}: estimate height = build height; boxes not lattice-snapped`, () => {
        const s = plan(w, clone(extra))
        const lay: J = DIAGRAM_LAYOUTS.scaleplan(s, new Sheet(w))
        const bare = new Sheet(w)
        bare.applyLayout(lay, s)
        bare.snapToLattice()
        expect(bare.trueScale).toBe(true)
        for (const nd of bare.nodes.values()) expect(nd.w).toBeCloseTo(lay.nodes[nd.id].w, 9) // 6 mm at 1:100, not a lattice width
        expect(bare.height()).toBeGreaterThan(lay.contentBottomMm) // the scale bar and text are inside the sheet
        expect(bare.height()).toBeCloseTo(placeDiagram(s, new Sheet(w), DIAGRAM_LAYOUTS).sheet.height(), 9)
        const est = estimate(s, DIAGRAM_LAYOUTS.scaleplan, { apparatus: ID })
        expect(est.heightMm).toBeCloseTo(buildDiagramSvg(s, ID).heightMm, 6)
      })
  test("rack elevation (row 67, trueScale): estimate height = build height", () => {
    const rack: J = {
      $schema: "studio.diagram/v1", family: "rack", id: "9.1", width_mm: 166, apparatus: "figure", classification: "BIASA", sources: ["Data rekaan"], labels_verified: true,
      units: 12, u_height_mm: 2.85, rack_width_mm: 62, title: "Rak uji memuat dua server dan satu switch dengan beban 2 kW.",
      nodes: [
        { id: "sw", label: "Switch SW01", sub: "1U", u: 12, size: 1, kw: 0.2 },
        { id: "s1", label: "Server S01", sub: "2U", u: 5, size: 2, kw: 0.9, kg: 20 },
        { id: "s2", label: "Server S02", sub: "2U", u: 1, size: 2, kw: 0.9, kg: 20 },
      ].map((n) => ({ ...n, class: {} })),
      edges: [],
    }
    for (const w of [128, 166]) {
      const s = { ...clone(rack), width_mm: w }
      expect(estimate(s, DIAGRAM_LAYOUTS.rack, { apparatus: ID }).heightMm).toBeCloseTo(buildDiagramSvg(s, ID).heightMm, 6)
    }
  })
  test("a lattice layout is snapped as before (trueScale absent)", () => {
    const sh = new Sheet(166)
    sh.placeNode({ id: "a", spec: { id: "a", label: "A" } as J, x: 1.3, y: 2.2, w: 7.1, h: 3.3 })
    sh.snapToLattice()
    const n = sh.nodes.get("a")
    expect(n.x % sh.colMm).toBeCloseTo(0, 9)
    expect(sh.contentBottom).toBeUndefined()
  })
})

describe("4. scaleplan area_m zone with members: [] (build/svg.ts)", () => {
  for (const w of [128, 166])
    test(`builds @${w}; no trust-zone frame is drawn for the area`, () => {
      const r = buildDiagramSvg(plan(w, clone(AREA)), { release: false })
      expect(r.svg).not.toContain("P5")
      expect(r.svg).not.toContain(">Lorong dingin</text>") // the area label is the decor's key entry, not a zone tab
    })
  test("a zone without known members on another family still refuses P5-zone", () => {
    const s = { $schema: "studio.diagram/v1", family: "layered", id: "1.1", title: "A memasok B lewat satu jalur data.", classification: "BIASA", width_mm: 166, labels_verified: true, sources: ["S"],
      nodes: [{ id: "a", label: "A", class: { tier: 0 } }, { id: "b", label: "B", class: { tier: 1 } }], edges: [{ from: "a", to: "b", kind: "data", label: "x" }],
      zones: [{ id: "z", label: "Zona", members: [], area_m: [0, 0, 1, 1] }] }
    expect(() => buildDiagramSvg(s, { release: false })).toThrow()
  })
})

describe("5. K-44: SCALE_RATIO_DROPPED on a framed sheet (sheet/frame.ts)", () => {
  test("scaleplan at a scale other than 1.0 gets the notice; at 1.0 or another family none", () => {
    const n = sheetScaleRatioNotice("scaleplan", { scale: 1.2019 })
    expect(n?.code).toBe("SCALE_RATIO_DROPPED")
    expect(n?.level).toBe("notice")
    expect(n?.message).toContain("120,2 %".replace(",", "."))
    expect(sheetScaleRatioNotice("scaleplan", { scale: 0.8 })?.code).toBe("SCALE_RATIO_DROPPED")
    expect(sheetScaleRatioNotice("scaleplan", { scale: 1 })).toBeNull()
    expect(sheetScaleRatioNotice("layered", { scale: 0.8 })).toBeNull()
  })
})

describe("5b. K-44 wired: a framed scaleplan render reports SCALE_RATIO_DROPPED (services/render/standalone.ts)", () => {
  const TB = { judul: "Denah ruang data", nomor: "A-01", revisi: "A", tanggal: "2026-11-25", skala: "1:100", pembuat: "Studio", pemeriksa: "Penyusun", klasifikasi: "INTERNAL" }
  const sheet = { size: "A3", titleBlock: TB }
  test("scaleplan on an A3 sheet: placed at scale != 1.0, the notice is in the sheet notices", () => {
    const s = plan(166, { sheet })
    const fig = buildDiagramSvg(s, { release: false })
    const f = framedSheetSvg(sheet, fig, { meta: { number: "9.3" }, family: String(s.family) })
    expect(Math.abs(f.placement.scale - 1)).toBeGreaterThan(1e-9)
    const n = f.notices.filter((x: J) => x.code === "SCALE_RATIO_DROPPED")
    expect(n.length).toBe(1)
    expect(n[0].level).toBe("notice")
  })
  test("another family on the same sheet gets no such notice; no family given, none either", () => {
    const fig = buildDiagramSvg(plan(166, { sheet }), { release: false })
    expect(framedSheetSvg(sheet, fig, { meta: { number: "9.3" }, family: "layered" }).notices.some((x: J) => x.code === "SCALE_RATIO_DROPPED")).toBe(false)
    expect(framedSheetSvg(sheet, fig, { meta: { number: "9.3" } }).notices.some((x: J) => x.code === "SCALE_RATIO_DROPPED")).toBe(false)
  })
})

// ---- row 69b items (controller add): 6 lint reads rotate(-90), 7 no zone layer on relmatrix, 8 relmatrix key rows ----
const { rotatedTextBox } = await import(path.join(D, "fit", "lint.ts"))
const RM = path.resolve(import.meta.dir, "..", "rel138-f11b", "fixtures")
const rm = (name: string): J => JSON.parse(readFileSync(path.join(RM, `${name}.json`), "utf8"))

describe("6. fit/lint.ts: a rotate(+-90 cx cy) text box is turned a quarter", () => {
  test("-90 about the start: the box stands upward from the baseline point", () => {
    expect(rotatedTextBox([10, 18, 30, 20], "rotate(-90 10 20)")).toEqual([8, 0, 10, 20])
    expect(rotatedTextBox([10, 18, 30, 20], "rotate(90 10 20)")).toEqual([10, 20, 12, 40])
  })
  test("no transform, or any other transform, leaves the box as before", () => {
    const b = [1, 2, 3, 4]
    expect(rotatedTextBox(b, undefined)).toBe(b)
    expect(rotatedTextBox(b, "rotate(-45 1 2)")).toBe(b)
    expect(rotatedTextBox(b, "translate(3 4)")).toBe(b)
  })
})

describe("7 + 6. relmatrix raw build: lint zero, no zone frame, no AUTO_FIT / overlap in the report", () => {
  const BUILDS = [["dg_relmatrix", 128], ["dg_relmatrix", 166], ["dg_relmatrix_trace", 128], ["dg_relmatrix_trace", 166]] as const
  for (const [name, w] of BUILDS)
    test(`${name} @${w}`, () => {
      const r = buildDiagramSvg(at(rm(name), w), { release: true })
      expect(lintDiagramGeometry(r.svg).defects).toEqual([])
      expect(r.svg).not.toMatch(/stroke-dasharray="[^"]*"\/>\s*<rect [^>]*\/>\s*<text [^>]*font-weight="600"/) // no zone frame + tab
      const ids = JSON.stringify(r.report ?? {})
      expect(ids).not.toContain("ZONE_LABEL_CLAMP")
      expect(ids).not.toContain("GEOM_TEXT_OVERLAP")
    })
  test("estimate height = build height with clusters (zones skipped on both sides)", () => {
    const ID = { release: false, ...diagramApparatusOptions("ID") }
    for (const w of [128, 166]) {
      const s = at(rm("dg_relmatrix"), w)
      expect(estimate(s, DIAGRAM_LAYOUTS.relmatrix, { apparatus: ID }).heightMm).toBeCloseTo(buildDiagramSvg(s, ID).heightMm, 6)
    }
  })
})

describe("8. core/key.ts: relmatrix key rows (F11-B 3.2.2-8)", () => {
  const base = (cells: J[], extra: J = {}): J => ({ family: "relmatrix", nodes: [], edges: [], cells, ...extra })
  test("value classes in use, then marks in use, text-only", () => {
    const e = autoKeyEntries(base([{ value: 2 }, { value: 12 }, { mark: "half" }, { mark: "forbidden" }, { value: "R" }]))
    expect(e.map((x: J) => x.symbol)).toEqual(["matrix-1-3", "matrix-10", "matrix-half", "matrix-forbidden"])
    expect(e.every((x: J) => x.sample.kind === "none" && x.used)).toBe(true)
  })
  test("'sel kosong' only from the author's notes line, printed as written", () => {
    expect(autoKeyEntries(base([{ mark: "dot" }])).some((x: J) => x.symbol === "matrix-empty")).toBe(false)
    const e = autoKeyEntries(base([{ mark: "dot" }], { notes: ["Sel kosong = tidak terlacak"] }))
    const empty = e.find((x: J) => x.symbol === "matrix-empty")
    expect(empty.label).toBe("Sel kosong = tidak terlacak")
    expect(empty.labelSource).toBe("author")
  })
  test("cells on another family add nothing", () => {
    expect(autoKeyEntries({ family: "layered", nodes: [], edges: [], cells: [{ value: 2 }] } as J)).toEqual([])
  })
})

// ---- row 72 items (9, 10) and row 70b item (11) ----
const { validateSpec } = await import(path.join(D, "core", "spec.ts"))
const F11B = path.resolve(import.meta.dir, "..", "rel138-f11b", "fixtures")
const fb = (name: string): J => JSON.parse(readFileSync(path.join(F11B, `${name}.json`), "utf8"))

describe("9. build/svg.ts: a shrunk scaleplan reports SCALE_RATIO_DROPPED", () => {
  test("dg_scaleplan_site @128 (f = 0.6): REPORT naming 1:500; dg_scaleplan @166 (f = 1): none", () => {
    const n = (buildDiagramSvg(at(fb("dg_scaleplan_site"), 128), { release: true }).report.geometry ?? []).filter((g: J) => g.checkId === "SCALE_RATIO_DROPPED")
    expect(n.length).toBe(1)
    expect(n[0].status).toBe("REPORT")
    expect(n[0].detail).toContain("1:500")
    expect(n[0].suggest).toContain("500")
    expect(JSON.stringify(buildDiagramSvg(at(fb("dg_scaleplan"), 166), { release: true }).report)).not.toContain("SCALE_RATIO_DROPPED")
  })
})

describe("10. core/key.ts: scaleplan pattern and callout rows", () => {
  test("rows follow the layout key: '<pattern> = <zone label>' then '<n> = <label>', author-sourced", () => {
    const s = at(fb("dg_scaleplan_site"), 128)
    const geo: J = DIAGRAM_LAYOUTS.scaleplan(s, new Sheet(128)).scaleplan
    const e = autoKeyEntries(s)
    expect(e.length).toBe(geo.key.length)
    e.forEach((x: J, i: number) => {
      expect(x.label.endsWith(geo.key[i].text)).toBe(true)
      expect(x.labelSource).toBe("author")
    })
    expect(e.some((x: J) => /^arsir 45° = /.test(x.label))).toBe(true)
  })
  test("a spec the layout refuses gives no rows (no throw from the key)", () => {
    expect(autoKeyEntries({ ...plan(166), scale_denominator: 3 } as J)).toEqual([])
  })
})

describe("11. core/key.ts: timeline rule 8 rows; DATUM-40 gone on both fixtures", () => {
  for (const name of ["dg_timeline", "dg_timeline_schedule"])
    test(`${name}: no DATUM-40 REPORT; rows are timeline notation, no edge-kind or accent-box row`, () => {
      const s = fb(name)
      expect(validateSpec(s).filter((i: J) => i.checkId === "DATUM-40")).toEqual([])
      const e = autoKeyEntries(s)
      expect(e.length).toBeGreaterThan(0)
      expect(e.every((x: J) => x.symbol.startsWith("timeline-") && x.labelSource === "standard")).toBe(true)
    })
  test("dg_timeline: point, hatched range, critical path, interaction; schedule: bar, milestone, critical, status, dependency", () => {
    expect(autoKeyEntries(fb("dg_timeline")).map((x: J) => x.symbol)).toEqual(["timeline-point", "timeline-range", "timeline-critical", "timeline-interaction"])
    expect(autoKeyEntries(fb("dg_timeline_schedule")).map((x: J) => x.symbol)).toEqual(["timeline-bar", "timeline-milestone", "timeline-critical", "timeline-status", "timeline-dependency"])
  })
})
