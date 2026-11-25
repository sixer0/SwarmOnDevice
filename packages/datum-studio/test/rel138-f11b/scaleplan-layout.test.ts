// Swarm 1.3.8 row 71 (F11-B 3.4.2-3.4.5, T-P1..T-P3, T-E1 layout part): the scaleplan layout and P1-scaleplan.
// Geometry maps metres to mm with y flipped; grid labels letters/numbers in cell middles; P1-scaleplan R1-R7 (R8 in the
// layout); scale-bar segment choice; never enlarged; shrunk -> no ratio, true bar, SCALE_RATIO_DROPPED naming 1:<M>.
import { describe, expect, test } from "bun:test"
import { useStudioEnv } from "../ported/_env"
import type { StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"
useStudioEnv()
const core = await import("../../vendor/src/lib/studio/engine/diagram/core/spec")
const { Sheet } = await import("../../vendor/src/lib/studio/engine/diagram/core")
const sp = await import("../../vendor/src/lib/studio/engine/diagram/layout-d/scaleplan")
const { scaleplanSpecIssues, isIso5455 } = await import("../../vendor/src/lib/studio/engine/diagram/core/spec-scaleplan")
const { DIAGRAM_LAYOUTS } = await import("../../vendor/src/lib/studio/contract/dispatch")

type J = Record<string, any>
const plan = (extra: J = {}, nodes: J[] = [{ id: "r1", label: "Rak 1", at_m: [1, 1], size_m: [0.6, 1.2] }]): StudioDiagramV1 =>
  ({
    family: "scaleplan",
    id: "9.3",
    title: "Denah ruang data 1:100 menempatkan rak pada ubin bernama.",
    classification: "BIASA",
    width_mm: 166,
    labels_verified: true,
    sources: ["S"],
    scale_denominator: 100,
    extent_m: [5, 4],
    north_deg: 0,
    nodes,
    edges: [],
    ...extra,
  }) as unknown as StudioDiagramV1
const sheet = (w: number) => new Sheet(w)
const geo = (s: StudioDiagramV1, w = 166) => sp.scalePlanGeometry(s, sheet(w))
const p1 = (s: StudioDiagramV1) => core.validateSpec(s).filter((i) => i.checkId === "P1-scaleplan" && i.status === "FAIL")
const close = (a: number, b: number, eps = 1e-6) => expect(Math.abs(a - b)).toBeLessThan(eps)

describe("T-P1 geometry: metres to mm, y flipped, grid labels", () => {
  test("footprint box at design size, origin bottom-left", () => {
    const g = geo(plan({ grid_m: 0.6 }))
    expect(g.f).toBe(1)
    close(g.mmPerM, 10)
    const b = g.footprints[0].box
    close(b.x, g.drawing.x + 10)
    close(b.w, 6)
    close(b.h, 12)
    // y flipped: top of the footprint is 4 - (1 + 1.2) = 1.8 m below the north edge
    close(b.y, g.drawing.y + 18)
    close(g.drawing.h, 40)
  })
  test("grid columns lettered west to east, rows numbered north to south, labels in cell middles", () => {
    const g = geo(plan({ grid_m: 0.6 }))!
    const gr = g.grid!
    // 5 m / 0.6 = 8 full cells + a partial one -> 9 columns A..I; 4 m -> 6 full + partial -> 7 rows
    expect(gr.columns.map((c) => c.text)).toEqual(["A", "B", "C", "D", "E", "F", "G", "H", "I"])
    expect(gr.rows.map((r) => r.text)).toEqual(["01", "02", "03", "04", "05", "06", "07"])
    for (let i = 0; i < gr.columns.length; i++) expect(gr.columns[i].x).toBeGreaterThan(gr.xs[i])
    for (const c of gr.columns) expect(gr.xs.some((x) => Math.abs(x - c.x) < 0.5)).toBe(false)
    expect(gr.xs[0]).toBeCloseTo(g.drawing.x, 9)
    expect(gr.xs[gr.xs.length - 1]).toBeCloseTo(g.drawing.x + g.drawing.w, 9)
    // row 01 is the top (north) cell: its label is above row 02's
    expect(gr.rows[0].y).toBeLessThan(gr.rows[1].y)
    expect(gr.columns.every((c) => c.y < g.drawing.y)).toBe(true)
    expect(gr.rows.every((r) => r.x < g.drawing.x)).toBe(true)
    expect(sp.gridColumnName(25)).toBe("Z")
    expect(sp.gridColumnName(26)).toBe("AA")
  })
  test("layoutScalePlan through the dispatcher: nodes, zones, trueScale, height covers the scale text", () => {
    const s = plan({ grid_m: 0.6, zones: [{ id: "dingin", label: "Lorong dingin", members: [], area_m: [0, 2.4, 5, 1.2] }] })
    const r = DIAGRAM_LAYOUTS.scaleplan(s, sheet(166)) as any
    expect(r.family).toBe("scaleplan")
    expect(r.trueScale).toBe(true)
    expect(Object.keys(r.nodes)).toEqual(["r1"])
    close(r.zones.dingin.h, 12)
    expect(r.scaleplan.areas[0].pattern).toBe("hatch45")
    expect(r.scaleplan.key[0]).toEqual({ mark: "hatch45", text: "Lorong dingin" })
    expect(r.heightMm).toBeGreaterThan(r.contentBottomMm)
    expect(r.heightMm).toBeGreaterThan(r.scaleplan.scaleText.baseline)
  })
  test("label inside when it fits at 5.9 pt, else a callout number and a key row", () => {
    const g = geo(plan({}, [
      { id: "a", label: "R1", at_m: [0, 0], size_m: [1.2, 0.6] },
      { id: "b", label: "Panel distribusi utama lantai dua", at_m: [2, 0], size_m: [0.6, 0.6] },
    ]))
    expect(g.footprints.map((p) => p.mode)).toEqual(["inside", "callout"])
    expect(g.key).toEqual([{ mark: "1", text: "1 = Panel distribusi utama lantai dua" }])
  })
  test("R8: a footprint too small for its callout after scaling is refused (capacity)", () => {
    const s = plan({ scale_denominator: 1000, extent_m: [50, 40] }, [{ id: "kecil", label: "Gardu", at_m: [1, 1], size_m: [1, 1] }])
    expect(() => geo(s)).toThrow(/DATUM-37-scaleplan: tapak kecil/)
  })
  test("map: north reference text and crs line", () => {
    const g = geo(plan({ view: "map", scale_denominator: 5000, extent_m: [600, 400], north_ref: "true", crs: "WGS 84 / UTM 49S", north_deg: -2 }, [{ id: "pos", label: "Pos", at_m: [100, 100], size_m: [60, 40] }]))
    expect(g.north.ref).toBe("utara sejati")
    expect(g.north.rotateDeg).toBe(-2)
    expect(g.crsText?.text).toBe("WGS 84 / UTM 49S")
    expect(g.contentBottomMm).toBeGreaterThan(g.crsText!.baseline)
  })
})

describe("T-P1 checks: P1-scaleplan R1-R7", () => {
  test("a valid plan has no P1-scaleplan FAIL and lists the check", () => {
    const s = plan({ grid_m: 0.6 })
    expect(p1(s)).toEqual([])
    expect(core.validateSpec(s).some((i) => i.checkId === "P1-scaleplan")).toBe(true)
  })
  test("R1 missing fields", () => {
    const s = plan()
    delete (s as J).north_deg
    expect(p1(s).map((i) => i.detail)).toEqual(["scaleplan butuh scale_denominator, extent_m, north_deg"])
  })
  test("R2 ISO 5455 series: plan accepts 1:1, 1:50, 1:10 000, refuses 1:250, 1:30 000, 1:20 000", () => {
    for (const n of [1, 50, 10000]) expect(scaleplanSpecIssues({ ...plan(), scale_denominator: n } as J), String(n)).toEqual([])
    for (const n of [250, 30000, 20000]) {
      const r = scaleplanSpecIssues({ ...plan(), scale_denominator: n } as J)
      expect(r.length, String(n)).toBe(1)
      expect(r[0].detail).toContain("bukan deret ISO 5455 (1:1, 1:2, 1:5, 1:10 ... 1:10 000)")
    }
    // a map takes the same pattern up to 1:1 000 000
    expect(scaleplanSpecIssues({ ...plan(), view: "map", crs: "x", north_ref: "grid", scale_denominator: 50000 } as J)).toEqual([])
    expect(isIso5455(2000)).toBe(true)
    expect(isIso5455(2500)).toBe(false)
  })
  test("R3 node without at_m/size_m or outside extent; R4 area outside extent", () => {
    expect(scaleplanSpecIssues(plan({}, [{ id: "x", label: "X", at_m: [4.8, 0], size_m: [0.6, 1] }]) as J)[0].detail).toBe("simpul x: at_m dan size_m di dalam extent_m")
    expect(scaleplanSpecIssues(plan({}, [{ id: "y", label: "Y" }]) as J)[0].pointer).toBe("/nodes/0/at_m")
    const z = scaleplanSpecIssues(plan({ zones: [{ id: "z1", label: "Z", members: [], area_m: [0, 3, 5, 2] }] }) as J)
    expect(z).toEqual([{ detail: "zona z1: area_m di luar extent_m", pointer: "/zones/0/area_m" }])
  })
  test("R5 map without crs or north_ref; R6 edges; R7 overlap (touching allowed)", () => {
    expect(scaleplanSpecIssues(plan({ view: "map" }) as J).map((i) => i.detail)).toEqual(["peta butuh crs dan north_ref"])
    const e = plan({}, [{ id: "a", label: "A", at_m: [0, 0], size_m: [1, 1] }, { id: "b", label: "B", at_m: [1, 0], size_m: [1, 1] }])
    expect(scaleplanSpecIssues(e as J)).toEqual([])
    expect(scaleplanSpecIssues({ ...e, edges: [{ from: "a", to: "b" }] } as J).map((i) => i.detail)).toEqual(["scaleplan 1.3.8 tanpa edges; jalur kabel digambar di D-MS-08 tangan"])
    const o = plan({}, [{ id: "a", label: "A", at_m: [0, 0], size_m: [1, 1] }, { id: "b", label: "B", at_m: [0.5, 0.5], size_m: [1, 1] }])
    expect(scaleplanSpecIssues(o as J).map((i) => i.detail)).toEqual(["simpul a dan b bertumpuk"])
  })
})

describe("T-P2 scale-bar segment choice", () => {
  test("largest 1/2/5 x 10^k with 3 segments <= 40 percent of the width", () => {
    expect(sp.scaleBarSegmentM(5)).toBe(0.5) // 2 m / 3 = 0.67 -> 0.5
    expect(sp.scaleBarSegmentM(40)).toBe(5) // 16/3 = 5.33 -> 5
    expect(sp.scaleBarSegmentM(15)).toBe(2) // 6/3 = 2 -> 2 (equal allowed)
    expect(sp.scaleBarSegmentM(600)).toBe(50) // 80 -> 50
    expect(sp.scaleBarSegmentM(10000)).toBe(1000) // 1333 -> 1000
    expect(sp.scaleBarSegmentM(0.6)).toBe(0.05)
    for (const w of [0.6, 3, 5, 7.5, 15, 40, 123, 600, 10000]) {
      const sM = sp.scaleBarSegmentM(w)
      expect(3 * sM).toBeLessThanOrEqual(0.4 * w + 1e-9)
      // the next series value (x2, x2.5, x2) would break the 40 percent rule: s is the largest
      const lead = Number(sM.toPrecision(1).replace(/[^1-9]/g, "").charAt(0))
      expect(3 * sM * (lead === 2 ? 2.5 : 2)).toBeGreaterThan(0.4 * w)
    }
  })
  test("bar geometry: 3 segments, ticks 0, s, 2s, 3s; km when 3s >= 1000 m", () => {
    const g = geo(plan())
    expect(g.bar.segmentM).toBe(0.5)
    close(g.bar.segmentMm, 5)
    close(g.bar.lengthMm, 15)
    expect(g.bar.ticks.map((t) => t.text)).toEqual(["0", "0,5", "1", "1,5"])
    expect(g.bar.unit).toBe("m")
    expect(g.bar.y).toBeGreaterThan(g.drawing.y + g.drawing.h)
    const big = geo(plan({ view: "map", scale_denominator: 100000, extent_m: [10000, 8000], north_ref: "grid", crs: "UTM 49S" }, [{ id: "p", label: "Pos", at_m: [5000, 4000], size_m: [400, 400] }]))
    expect(big.bar.unit).toBe("km")
    expect(big.bar.ticks.map((t) => t.text)).toEqual(["0", "1", "2", "3"])
  })
})

describe("T-P3 never enlarge; shrink keeps a true bar and drops the ratio", () => {
  test("extent [5, 4] at 1:100 on 166 mm: drawn 50 mm wide, ratio printed, no notice", () => {
    const g = geo(plan({ grid_m: 0.6 }))
    expect(g.f).toBe(1)
    close(g.drawing.w, 50)
    expect(g.ratioPrinted).toBe(true)
    expect(g.scaleText.text).toBe("m · grid 600 mm · skala 1:100 pada lebar 166 mm")
    expect(g.notice).toBeUndefined()
    // left-aligned, never centred or stretched into the free width
    expect(g.drawing.x).toBe(4)
  })
  test("extent [40, 34] at 1:200 on 128 mm: f = 0.6, no ratio, true bar, SCALE_RATIO_DROPPED names 1:500", () => {
    const s = plan({ scale_denominator: 200, extent_m: [40, 34], grid_m: 2, width_mm: 128 }, [{ id: "g1", label: "Gedung 1", at_m: [2, 2], size_m: [10, 8] }])
    const g = geo(s, 128)
    close(g.f, 0.6, 1e-12)
    close(g.drawing.w, 120)
    expect(g.ratioPrinted).toBe(false)
    expect(g.scaleText.text).not.toContain("skala")
    expect(g.notice?.checkId).toBe(sp.SCALE_RATIO_DROPPED)
    expect(g.notice?.detail).toBe("gambar diperkecil 60 %: skala angka tidak dicetak; batang skala tetap benar. Penyebut ISO 5455 yang muat tanpa diperkecil: 1:500")
    // the bar stays true after the shrink: 3 s x mmPerM x f
    expect(g.bar.segmentM).toBe(5)
    close(g.bar.lengthMm, 3 * 5 * 5 * 0.6, 0.05)
    close(g.footprints[0].box.w, 10 * 5 * 0.6)
  })
  test("framed sheet: in-figure ratio left out at f = 1 (title block carries the scale, U28 Q9), no notice", () => {
    const g = geo(plan({ sheet: { size: "A3" } }))
    expect(g.f).toBe(1)
    expect(g.ratioPrinted).toBe(false)
    expect(g.scaleText.text).toBe("m")
    expect(g.notice).toBeUndefined()
  })
  test("dense grid that cannot hold its labels is refused, not drawn unreadable", () => {
    expect(() => geo(plan({ scale_denominator: 1000, extent_m: [40, 30], grid_m: 0.6 }, [{ id: "a", label: "A", at_m: [0, 0], size_m: [10, 10] }]))).toThrow(/DATUM-37-scaleplan: sel grid/)
  })
})
