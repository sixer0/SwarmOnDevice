// Swarm 1.3.8 row 67 (F11-B 3.1, tests T-R1..T-R3): the rack elevation layout. T-R1 device boxes from u/size/units
// (U1 at the bottom) for the corpus spec Gambar 9.1, header text naming the direction; T-R2 the P1-rack rules R1-R5,
// R7, R8 refuse with their text and R9 refuses as a capacity refusal; T-R3 the five 1U devices at U38-U42 get five
// non-overlapping leader labels with pitch >= the label block and leaders that never cross. Legacy (no `units`) keeps
// its layout and placement (dg_rack bytes are guarded by the clean-svg manifest, T-R6 in row 68).
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { useStudioEnv } from "../ported/_env"
useStudioEnv()

const V = path.resolve(import.meta.dir, "..", "..", "vendor", "src", "lib", "studio")
const rackMod = await import(path.join(V, "engine", "diagram", "layout-c", "rack.ts"))
const specRack = await import(path.join(V, "engine", "diagram", "core", "spec-rack.ts"))
const core = await import(path.join(V, "engine", "diagram", "core", "spec.ts"))
const { Sheet } = await import(path.join(V, "engine", "diagram", "core", "sheet.ts"))
const { placeDiagram } = await import(path.join(V, "engine", "diagram", "build", "place.ts"))
const { DIAGRAM_LAYOUTS } = await import(path.join(V, "contract", "dispatch.ts"))

type Rec = Record<string, any>
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const close = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6)

/** Corpus Gambar 9.1 (`Gambar 09.1 Elevasi Rak GPU.json`) with `"class": {}` per node and `lang` dropped (F11-B 7). */
const gpu = (): Rec => ({
  $schema: "studio.diagram/v1",
  family: "rack",
  id: "9.1",
  width_mm: 166,
  apparatus: "figure",
  classification: "BIASA",
  sources: ["Contoh ilustrasi GSP, data rekaan untuk pengajaran."],
  labels_verified: true,
  units: 42,
  u_height_mm: 2.85,
  rack_width_mm: 62,
  title: "Rak AJ05 memuat empat server GPU di bagian bawah dan leaf ganda di atas, dengan beban rencana 21,4 kW dan muatan 360 kg.",
  nodes: [
    { id: "pp", label: "Panel fiber AJ05-42", sub: "kaset MPO-12 ke LC · OM4", u: 42, size: 1 },
    { id: "mgmt", label: "Switch manajemen MGT01", sub: "48× 1G · 0,2 kW", u: 41, size: 1, kw: 0.2 },
    { id: "leafa", label: "Leaf A LEAF01", sub: "32× 400G · 0,7 kW", u: 40, size: 1, kw: 0.7 },
    { id: "leafb", label: "Leaf B LEAF02", sub: "32× 400G · 0,7 kW", u: 39, size: 1, kw: 0.7 },
    { id: "cm", label: "Pengatur kabel horizontal", sub: "1U", u: 38, size: 1 },
    { id: "blank1", label: "Panel penutup", sub: "U21–U37 · cadangan", u: 21, size: 17 },
    { id: "sto", label: "Node penyimpanan STO01", sub: "2U · 0,6 kW · 30 kg", u: 19, size: 2, kw: 0.6, kg: 30 },
    { id: "gpu4", label: "Server GPU GPU04", sub: "4U · 8 GPU · 4,8 kW · 70 kg", u: 15, size: 4, kw: 4.8, kg: 70 },
    { id: "gpu3", label: "Server GPU GPU03", sub: "4U · 8 GPU · 4,8 kW · 70 kg", u: 11, size: 4, kw: 4.8, kg: 70 },
    { id: "gpu2", label: "Server GPU GPU02", sub: "4U · 8 GPU · 4,8 kW · 70 kg", u: 7, size: 4, kw: 4.8, kg: 70 },
    { id: "gpu1", label: "Server GPU GPU01", sub: "4U · 8 GPU · 4,8 kW · 70 kg", u: 3, size: 4, kw: 4.8, kg: 70 },
    { id: "blank0", label: "Panel penutup", sub: "U1–U2", u: 1, size: 2 },
  ].map((n) => ({ ...n, class: {} })),
  edges: [],
})

const lay = (s: Rec, w = Number(s.width_mm)) => rackMod.layoutRackElevation({ ...s, width_mm: w }, new Sheet(w))
const p1 = (s: Rec) => core.validateSpec(clone(s)).filter((i: Rec) => i.checkId === "P1-rack" && i.status === "FAIL")

describe("row 67 T-R1: elevation positions", () => {
  for (const w of [166, 128]) {
    test(`every device box from u/size/units, U1 at the bottom (${w} mm)`, () => {
      const s = gpu()
      if (w === 128) delete s.rack_width_mm
      const r = lay(s, w)
      const g = r.rack
      expect(g.mode).toBe("elevation")
      close(g.rackBottom - g.rackTop, 42 * 2.85)
      expect(g.rackW).toBe(w === 166 ? 62 : 48)
      for (const n of s.nodes) {
        const b = r.nodes[n.id]
        close(b.y, g.rackTop + (42 - (n.u + n.size - 1)) * 2.85)
        close(b.h, n.size * 2.85)
        close(b.x, g.rackX)
        close(b.w, g.rackW)
      }
      // U1 sits on the rack floor; U42 at the rack top.
      close(r.nodes.blank0.y + r.nodes.blank0.h, g.rackBottom)
      close(r.nodes.pp.y, g.rackTop)
      expect(g.devices.map((d: Rec) => d.id)).toEqual(["pp", "mgmt", "leafa", "leafb", "cm", "blank1", "sto", "gpu4", "gpu3", "gpu2", "gpu1", "blank0"])
    })
  }
  test("header names face, height and numbering direction; rear face", () => {
    expect(lay(gpu()).rack.headerText).toBe("MUKA DEPAN · 42U · U dihitung dari bawah")
    expect(lay({ ...gpu(), rack_face: "rear" }).rack.headerText).toBe("MUKA BELAKANG · 42U · U dihitung dari bawah")
  })
  test("1U and 2U devices take leaders; 4U and 17U carry their text inside", () => {
    const d = Object.fromEntries(lay(gpu()).rack.devices.map((x: Rec) => [x.id, x.inside]))
    expect(d).toMatchObject({ pp: false, mgmt: false, cm: false, sto: false, gpu1: true, blank1: true })
  })
  test("full rack: no empty run; a gap gives a hatched run and a DATUM-49 report", () => {
    expect(lay(gpu()).rack.empty).toEqual([])
    const s = gpu()
    s.nodes = s.nodes.filter((n: Rec) => n.id !== "blank0" && n.id !== "cm")
    const g = lay(s).rack
    expect(g.empty.map((e: Rec) => e.text)).toEqual(["kosong U1-U2", "kosong U38-U38"])
    close(g.empty[0].y + g.empty[0].h, g.rackBottom)
    const d49 = core.validateSpec(clone(s)).filter((i: Rec) => i.checkId === "DATUM-49")
    expect(d49.map((i: Rec) => [i.status, i.detail])).toEqual([
      ["REPORT", "DATUM-49: U1-U2 kosong tanpa simpul Panel penutup"],
      ["REPORT", "DATUM-49: U38-U38 kosong tanpa simpul Panel penutup"],
    ])
  })
  test("totals: kW and kg summed with decimal comma, marked partial when a node lacks the value", () => {
    const t = lay(gpu()).rack.totals
    expect(t.kw).toBe(21.4)
    expect(t.kg).toBe(310)
    expect(t.text).toBe("Total 21,4 kW (sebagian) · 310 kg (sebagian) [DITURUNKAN]")
    const s = gpu()
    s.nodes = s.nodes.filter((n: Rec) => n.kg !== undefined)
    expect(lay(s).rack.totals.text).toBe("Total 19,8 kW · 310 kg [DITURUNKAN]")
    const none = gpu()
    for (const n of none.nodes) delete n.kw, delete n.kg
    expect(lay(none).rack.totals).toBeUndefined()
  })
  test("placement keeps the true U scale after the lattice snap; order top first; sheet holds the totals line", () => {
    const s = gpu()
    s.nodes = s.nodes.filter((n: Rec) => n.id !== "blank0")
    const sheet = new Sheet(166)
    const place = placeDiagram(s, sheet, DIAGRAM_LAYOUTS)
    for (const [id, b] of Object.entries(place.layout.nodes) as Array<[string, Rec]>) {
      const nd = sheet.nodes.get(id)
      close(nd.y, b.y)
      close(nd.h, b.h)
    }
    expect([...sheet.nodes.keys()][0]).toBe("pp")
    expect(sheet.height()).toBeGreaterThanOrEqual(place.layout.rack.contentBottom)
  })
})

describe("row 67 T-R2: P1-rack rules", () => {
  const legacy = (): Rec => ({ ...gpu(), units: undefined, u_height_mm: undefined, rack_width_mm: undefined, nodes: [{ id: "a", label: "A", u: 1, class: { row: 0 } }] })
  const cases: Array<[string, (s: Rec) => Rec, string]> = [
    ["R1", () => ({ ...legacy(), nodes: [{ id: "a", label: "A", u: 1, size: 1, class: { row: 0 } }] }), "size hanya berlaku bersama units (elevasi rak)"],
    ["R2", (s) => ((s.nodes[0].class = { row: 0 }), s), "class.row tidak dipakai bila units ada; posisi = u"],
    ["R3", (s) => ((s.nodes[4].u = 0), s), "simpul cm: u = U terbawah, bilangan bulat >= 1"],
    ["R3 fraction", (s) => ((s.nodes[4].u = 38.5), s), "simpul cm: u = U terbawah, bilangan bulat >= 1"],
    ["R4", (s) => ((s.nodes[0].size = 2), s), "simpul pp: U42-U43 melewati units 42"],
    ["R5", (s) => ((s.nodes[4].size = 2), s), "simpul leafb dan cm sama-sama memakai U39"],
    ["R7", (s) => ((s.edges = [{ from: "pp", to: "mgmt", kind: "data", label: "x" }]), s), "elevasi rak tidak memuat konektor; tulis kabel di jadwal kabel atau diagram topology"],
    ["R8", () => ({ ...legacy(), nodes: [{ id: "a", label: "A", u: 1, kw: 0.2, class: { row: 0 } }] }), "kw dan kg hanya dijumlah pada elevasi (units)"],
  ]
  for (const [name, make, text] of cases) {
    test(`${name} refuses with its text`, () => {
      const f = p1(make(gpu()))
      expect(f.map((i: Rec) => i.detail)).toContain(text)
    })
  }
  test("the corpus spec and a legacy rack pass P1-rack; a legacy rack does not run it", () => {
    expect(p1(gpu())).toEqual([])
    const leg = legacy()
    for (const k of ["units", "u_height_mm", "rack_width_mm"]) delete leg[k]
    expect(core.checksRunOf(core.validateSpec(leg))).not.toContain("P1-rack")
    expect(core.checksRunOf(core.validateSpec(gpu()))).toContain("P1-rack")
  })
  test("R9: a leader stack taller than rack + header is a capacity refusal with the rack hint", () => {
    const s = gpu()
    s.units = 12
    s.nodes = Array.from({ length: 12 }, (_, i) => ({ id: `d${i}`, label: `Perangkat ${i}`, sub: "1U", u: i + 1, size: 1, class: {} }))
    let err: any
    try {
      lay(s)
    } catch (e) {
      err = e
    }
    expect(err?.code).toBe("FIGURE_OVER_CAPACITY")
    expect(err.details).toMatchObject({ checkId: "P1-rack", family: "rack", quantity: "tinggi tumpukan label penunjuk", unit: "mm" })
    expect(err.details.measured).toBeGreaterThan(err.details.limit)
    expect(err.details.suggestion).toBe("kurangi perangkat 1U berlabel penunjuk, persingkat sub, atau pecah per muka rak (lebar 166 mm)")
  })
  test("R9: a leader label wider than the label column is refused, never cut", () => {
    const s = gpu()
    s.nodes[0].label = "Panel fiber dengan nama yang sangat panjang sekali untuk kolom label penunjuk di sisi kanan rak AJ05-42"
    expect(() => lay(s, 128)).toThrow(/label penunjuk/)
  })
})

describe("row 67 T-R3: leaders", () => {
  for (const w of [166, 128]) {
    test(`five 1U devices at U38-U42 get five non-overlapping labels, pitch >= block, no crossing (${w} mm)`, () => {
      const s = gpu()
      if (w === 128) delete s.rack_width_mm
      const g = lay(s, w).rack
      const top5 = g.leaders.filter((l: Rec) => ["pp", "mgmt", "leafa", "leafb", "cm"].includes(l.id))
      expect(top5.length).toBe(5)
      const all = g.leaders
      for (let i = 1; i < all.length; i++) {
        expect(all[i].blockTop - all[i - 1].blockTop).toBeGreaterThanOrEqual(all[i - 1].blockH - 1e-9)
      }
      for (const l of all) {
        expect(l.blockTop).toBeGreaterThanOrEqual(lay(s, w).rack.headerBaseline - 3)
        expect(l.blockTop + l.blockH).toBeLessThanOrEqual(g.rackBottom + 1e-9)
        expect(l.textX).toBeGreaterThan(g.rackX + g.rackW)
        // orthogonal: every segment horizontal or vertical, starting on the box's right side at its centre height
        const d = g.devices.find((x: Rec) => x.id === l.id)
        expect(l.points[0]).toEqual([g.rackX + g.rackW, d.y + d.h / 2])
        for (let k = 1; k < l.points.length; k++) {
          const [a, b] = [l.points[k - 1], l.points[k]]
          expect(a[0] === b[0] || a[1] === b[1]).toBe(true)
        }
      }
      // no two leaders cross or share a segment
      const segs = all.map((l: Rec) => l.points.slice(1).map((p: number[], k: number) => [l.points[k], p]))
      const hit = (s1: number[][], s2: number[][]) => {
        const [a, b] = s1, [c, d] = s2
        const h1 = a[1] === b[1], h2 = c[1] === d[1]
        const lo = (u: number, v: number) => Math.min(u, v), hi = (u: number, v: number) => Math.max(u, v)
        if (h1 && !h2) return c[0] > lo(a[0], b[0]) && c[0] < hi(a[0], b[0]) && a[1] > lo(c[1], d[1]) && a[1] < hi(c[1], d[1])
        if (!h1 && h2) return hit(s2, s1)
        if (h1 && h2) return Math.abs(a[1] - c[1]) < 1e-6 && lo(a[0], b[0]) < hi(c[0], d[0]) && lo(c[0], d[0]) < hi(a[0], b[0])
        return Math.abs(a[0] - c[0]) < 1e-6 && lo(a[1], b[1]) < hi(c[1], d[1]) && lo(c[1], d[1]) < hi(a[1], b[1])
      }
      for (let i = 0; i < segs.length; i++)
        for (let j = i + 1; j < segs.length; j++)
          for (const s1 of segs[i]) for (const s2 of segs[j]) expect(hit(s1, s2), `${all[i].id} x ${all[j].id}`).toBe(false)
    })
  }
  test("stackLeaderBlocks keeps order and bounds, refuses an over-full stack", () => {
    const tops = rackMod.stackLeaderBlocks([10, 10.5, 11], [4, 4, 4], 0, 30)
    expect(tops[1] - tops[0]).toBeGreaterThanOrEqual(4)
    expect(tops[2] - tops[1]).toBeGreaterThanOrEqual(4)
    expect(rackMod.stackLeaderBlocks([1, 2], [4, 4], 0, 7)).toBeNull()
  })
})

describe("row 67: legacy rack unchanged", () => {
  test("dg_rack lays out as before: class.row order, u = height, lattice column, no rack geometry", () => {
    const fx = JSON.parse(readFileSync(path.resolve(import.meta.dir, "..", "ported", "_fixtures", "tests", "parity", "fixtures", "diagram", "dg_rack.json"), "utf8"))
    const r = rackMod.layoutRack(fx, new Sheet(Number(fx.width_mm)))
    expect(r.rack).toBeUndefined()
    expect(specRack.rackSpecIssues(fx)).toEqual([])
    expect(specRack.rackEmptyUnitReports(fx)).toEqual([])
    const ys = Object.values(r.nodes).map((b: any) => b.y)
    expect([...ys].sort((a, b) => a - b)).toEqual(ys)
  })
})

describe("row 67 (request of row 71): place.ts true-scale guard", () => {
  const spec = (): Rec => ({ ...gpu(), family: "layered", units: undefined, nodes: [{ id: "a", label: "A", class: { tier: 0 } }] })
  const fake = (extra: Rec, box = { x: 7.3, y: 13.1, w: 20.2, h: 5.7 }) => ({ layered: () => ({ nodes: { a: box }, widthMm: 166, heightMm: 40, ...extra }) })
  test("trueScale keeps boxes as laid out and holds contentBottomMm in the sheet height", () => {
    const sheet = new Sheet(166)
    placeDiagram(spec(), sheet, fake({ trueScale: true, contentBottomMm: 61.3 }))
    expect(sheet.nodes.get("a")).toMatchObject({ x: 7.3, y: 13.1, w: 20.2, h: 5.7 })
    expect(sheet.height()).toBeGreaterThanOrEqual(61.3)
  })
  test("without trueScale the lattice snap runs as before", () => {
    const sheet = new Sheet(166)
    placeDiagram(spec(), sheet, fake({}))
    const nd = sheet.nodes.get("a")
    expect(nd.x).not.toBe(7.3)
    expect(nd.y).not.toBe(13.1)
  })
  test("trueScale keeps the DATUM-37-sheet width refusal", () => {
    expect(() => placeDiagram(spec(), new Sheet(166), fake({ trueScale: true }, { x: 150, y: 10, w: 20, h: 5 }))).toThrow(/DATUM-37-sheet/)
  })
  test("a scaleplan layout (row 71) is placed unsnapped", async () => {
    const sp = await import(path.join(V, "engine", "diagram", "layout-d", "scaleplan.ts"))
    const s: Rec = {
      family: "scaleplan", id: "9.3", title: "Denah ruang data 1:100 menempatkan rak pada ubin bernama.", classification: "BIASA",
      width_mm: 166, labels_verified: true, sources: ["S"], scale_denominator: 100, extent_m: [5, 4], north_deg: 0, edges: [],
      nodes: [{ id: "r1", label: "Rak 1", at_m: [1, 1], size_m: [0.6, 1.2] }, { id: "r2", label: "Rak 2", at_m: [1.7, 1], size_m: [0.6, 1.2] }],
    }
    const lay = sp.layoutScalePlan(s, new Sheet(166))
    expect(lay.trueScale).toBe(true)
    const sheet = new Sheet(166)
    placeDiagram(s, sheet, DIAGRAM_LAYOUTS)
    for (const [id, b] of Object.entries(lay.nodes) as Array<[string, Rec]>) expect(sheet.nodes.get(id)).toMatchObject(b)
    expect(sheet.height()).toBeGreaterThanOrEqual(lay.contentBottomMm)
  })
})

const build = await import(path.join(V, "engine", "diagram", "build", "index.ts"))
const { lintDiagramGeometry } = await import(path.join(V, "engine", "diagram", "fit", "lint.ts"))
const { measure } = await import(path.join(V, "engine", "chart", "core", "textfit.ts"))
describe("row 67b (row 68 request): header band and half-depth suffix", () => {
  const net = (): Rec => JSON.parse(readFileSync(path.join(import.meta.dir, "fixtures", "dg_rack_elev_net.json"), "utf8"))
  /** Row 68 stress spec: 8U, `n` 1U leaders from the top, 128 mm. */
  const stress = (n: number): Rec => ({
    ...net(),
    width_mm: 128,
    units: 8,
    nodes: Array.from({ length: n }, (_, i) => ({ id: `d${i}`, label: `Perangkat jaringan ${i}`, sub: "1U", u: 8 - i, size: 1, class: {} })),
  })
  test("8U with six 1U leaders at 128 mm: clean R9 refusal (stack below the header no longer fits), no overlap drawn", () => {
    let err: any
    try {
      build.buildDiagramSvg(stress(6), { release: true })
    } catch (e) {
      err = e
    }
    expect(err?.code).toBe("FIGURE_OVER_CAPACITY")
    expect(err.details).toMatchObject({ checkId: "P1-rack", quantity: "tinggi tumpukan label penunjuk" })
    // the limit is the rack body alone (8 x 2.85 mm), not rack + header
    close(err.details.limit, 22.8)
  })
  test("8U with five 1U leaders at 128 mm: stack starts at the rack top, lint has no textOverlap", () => {
    const s = stress(5)
    const g = lay(s).rack
    for (const l of g.leaders) expect(l.blockTop).toBeGreaterThanOrEqual(g.rackTop - 1e-9)
    const r = build.buildDiagramSvg(s, { release: true })
    expect(lintDiagramGeometry(r.svg).defects.filter((d: Rec) => d.kind === "textOverlap")).toEqual([])
    expect((r.report.geometry ?? []).map((x: Rec) => x.checkId)).not.toContain("GEOM_TEXT_OVERLAP")
  })
  test("166 mm keeps the header band for leaders (header ends left of the first jog)", () => {
    const g = lay(gpu()).rack
    expect(Math.min(...g.leaders.map((l: Rec) => l.blockTop))).toBeLessThan(g.rackTop)
  })
  test("a half-depth leader label is width-checked with its ' · ½ dalam' suffix", () => {
    const s = gpu()
    s.width_mm = 128
    delete s.rack_width_mm
    const avail = (() => {
      const l = lay(s, 128).rack.leaders[0]
      return 128 - l.textX
    })()
    // a label that fits bare but not with the suffix
    let label = "Panel"
    while (measure(label + " · ½ dalam", 6, "struct") <= avail) label += "x"
    expect(measure(label, 6, "struct")).toBeLessThanOrEqual(avail)
    s.nodes[0].label = label
    expect(() => lay(s, 128)).not.toThrow()
    s.nodes[0].half_depth = true
    expect(() => lay(s, 128)).toThrow(/label penunjuk/)
  })
})
