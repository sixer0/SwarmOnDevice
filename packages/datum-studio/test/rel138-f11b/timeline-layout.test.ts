// Swarm 1.3.8 row 70a (F11-B 3.3.2, 3.3.3, 10.1 T-T1, T-T2, T-E1): the timeline layout and the P1-timeline check.
// T-T1: axis mapping (LX..W-4) and tick step for absolute and relative axes; P1-timeline R1-R6 each refuse with their
// text (R7 is the layout's capacity refusal, T-T2). T-T2: label tiers (above, below, second above), a fourth tier
// refuses. T-E1: estimate height equals build height (assumption A2) for both reference shapes at both widths.
import { describe, expect, test } from "bun:test"
import path from "node:path"
import { useStudioEnv } from "../ported/_env"
useStudioEnv()
const V = path.resolve(import.meta.dir, "..", "..", "vendor", "src", "lib", "studio")
const { layoutTimeline } = await import(path.join(V, "engine", "diagram", "layout-d", "timeline.ts"))
const axis = await import(path.join(V, "engine", "diagram", "layout-d", "timeline-axis.ts"))
const { validateSpec } = await import(path.join(V, "engine", "diagram", "core", "spec.ts"))
const { Sheet } = await import(path.join(V, "engine", "diagram", "core", "sheet.ts"))
const { LATTICE_Y } = await import(path.join(V, "engine", "diagram", "core", "tokens.ts"))
const { placeDiagram } = await import(path.join(V, "engine", "diagram", "build", "place.ts"))
const { DIAGRAM_LAYOUTS } = await import(path.join(V, "contract", "dispatch.ts"))
const { estimate } = await import(path.join(V, "engine", "diagram", "core", "estimate.ts"))
const { buildDiagramSvg } = await import(path.join(V, "engine", "diagram", "build", "index.ts"))
const { diagramApparatusOptions } = await import(path.join(V, "services", "render", "figures.ts"))

type J = Record<string, any>
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const head = (body: J, width = 166): J => ({
  $schema: "studio.diagram/v1",
  id: "15.2",
  title: "Kontak B-C muncul tiga setengah hari setelah kontak A-B.",
  classification: "BIASA",
  width_mm: width,
  labels_verified: true,
  sources: ["Data rekaan untuk pengujian tata letak garis waktu"],
  ...body,
})

/** Gambar 15.2 shape: 3 theme lines, measured points, 2 uncertain ranges, one enforcement action, axis 1-10 Mar WIB. */
const events = (w = 166): J =>
  head(
    {
      family: "timeline",
      time_axis: { kind: "absolute", start: "2026-03-01", end: "2026-03-10", zone: "WIB" },
      nodes: [
        { id: "e1a", label: "E1 · 1 Mar 21.40 · panggilan", at: "2026-03-01T21:40", class: { lane: "Orang A" } },
        { id: "e1b", label: "E1", at: "2026-03-01T21:40", class: { lane: "Orang B" } },
        { id: "e2", label: "E2 · 2–4 Mar · unggahan", start: "2026-03-02T08:00", end: "2026-03-04T20:00", uncertain: true, class: { lane: "Orang C" } },
        { id: "e3", label: "E3 · 5 Mar 09.15 · panggilan B–C", at: "2026-03-05T09:15", class: { lane: "Orang B", accent: true } },
        { id: "e4", label: "E4 · 6–7 Mar · A di Lokasi X", start: "2026-03-06T06:00", end: "2026-03-07T22:00", uncertain: true, class: { lane: "Orang A" } },
        { id: "e5", label: "E5 · 9 Mar 14.00 · sita ponsel", at: "2026-03-09T14:00", class: { lane: "Orang B" } },
      ],
      edges: [{ from: "e1a", to: "e1b", kind: "data", label: "4 mnt" }],
    },
    w,
  )

/** M603 Fig 29.6 reduced: relative weeks 0-20, bars, milestones (diamond), an accent task, a status line, a dependency. */
const schedule = (w = 166): J =>
  head(
    {
      family: "timeline",
      title: "Jadwal pekerjaan berada pada jalur kritis sampai minggu ke-8.",
      time_axis: { kind: "relative", start: 0, end: 20, unit: "week", origin: "minggu 0 = tanda tangan kontrak" },
      status_at: 8,
      nodes: [
        { id: "t1", label: "Desain", start: 0, end: 4, class: { lane: "Rekayasa", accent: true } },
        { id: "t2", label: "Pengadaan", start: 4, end: 10, class: { lane: "Pengadaan" } },
        { id: "m1", label: "Kontrak", at: 0, shape: "diamond", class: { lane: "Tonggak" } },
        { id: "m2", label: "Serah terima", at: 20, shape: "diamond", class: { lane: "Tonggak" } },
        { id: "t3", label: "Pemasangan", start: 10, end: 18, class: { lane: "Lapangan" } },
      ],
      edges: [{ from: "t1", to: "t2", kind: "data", label: "FS" }],
    },
    w,
  )

const lay = (s: J) => layoutTimeline(s, new Sheet(s.width_mm))
const fails = (s: J) => validateSpec(s).filter((i: J) => i.status === "FAIL")
const tlFails = (s: J) => fails(s).filter((i: J) => i.checkId === "P1-timeline").map((i: J) => i.detail)

describe("row 70a T-T1: axis mapping and ticks", () => {
  test("axis runs LX..W-4: 30..162 mm at 166, 24..124 mm at 128", () => {
    expect(axis.timelineAxisLeft(166)).toBe(30)
    expect(axis.timelineAxisLeft(128)).toBe(24)
    for (const [w, l, r] of [[166, 30, 162], [128, 24, 124]]) {
      const g = lay(events(w)).timeline
      expect([g.left, g.right]).toEqual([l, r])
      expect(g.ticks[0].x).toBeCloseTo(l, 9) // 1 Mar 00:00 = axis start
      expect(g.ticks[g.ticks.length - 1].x).toBeCloseTo(r, 9) // 10 Mar 00:00 = axis end
      expect(g.items.e1a.x0).toBeCloseTo(l + ((21 + 40 / 60) / 24) * ((r - l) / 9), 9)
      expect(g.items.e2.x1).toBeGreaterThan(g.items.e2.x0)
    }
  })
  const ticks = (a: J) => axis.timelineTicks(axis.timelineAxisOf(a)).map((t: J) => t.text)
  test("absolute: day step (D), hour step (HH:MM), month step (Roman); never more than 10 ticks", () => {
    expect(ticks({ kind: "absolute", start: "2026-03-01", end: "2026-03-10", zone: "WIB" })).toEqual(["1", "2", "3", "4", "5", "6", "7", "8", "9", "10"])
    expect(ticks({ kind: "absolute", start: "2026-03-01T06:00", end: "2026-03-01T18:00", zone: "WIB" })).toEqual(["06:00", "08:00", "10:00", "12:00", "14:00", "16:00", "18:00"])
    expect(ticks({ kind: "absolute", start: "2026-03-01T09:00", end: "2026-03-01T09:45", zone: "UTC" })).toEqual(["09:00", "09:05", "09:10", "09:15", "09:20", "09:25", "09:30", "09:35", "09:40", "09:45"])
    expect(ticks({ kind: "absolute", start: "2026-01-01", end: "2026-12-31", zone: "WITA" })).toEqual(["I", "III", "V", "VII", "IX", "XI"])
    expect(ticks({ kind: "absolute", start: "2026-02-01", end: "2026-04-30", zone: "WIT" })).toEqual(["II", "III", "IV"])
  })
  test("relative: week 'mg N', hour 'HH:MM', day 'D', with 4-10 ticks", () => {
    expect(ticks({ kind: "relative", start: 0, end: 20, unit: "week", origin: "o" })).toEqual(["mg 0", "mg 5", "mg 10", "mg 15", "mg 20"])
    expect(ticks({ kind: "relative", start: 0, end: 24, unit: "hour", origin: "o" })).toEqual(["00:00", "03:00", "06:00", "09:00", "12:00", "15:00", "18:00", "21:00", "24:00"])
    expect(ticks({ kind: "relative", start: 0, end: 10, unit: "day", origin: "o" })).toEqual(["0", "2", "4", "6", "8", "10"])
    expect(ticks({ kind: "relative", start: 0, end: 600, unit: "day", origin: "o" }).length).toBeLessThanOrEqual(10)
  })
  test("caption names the zone (absolute) or the unit and origin (relative)", () => {
    expect(lay(events()).timeline.caption.text).toBe("Maret 2026 · waktu WIB")
    expect(lay(schedule()).timeline.caption.text).toBe("minggu sejak minggu 0 = tanda tangan kontrak")
    expect(lay(schedule()).timeline.caption.x).toBe(162)
  })
  test("status line at status_at across every lane, label at the top", () => {
    const g = lay(schedule()).timeline
    expect(g.status.x).toBeCloseTo(30 + (8 / 20) * 132, 9)
    expect(g.status.text).toBe("status 8")
    expect(g.status.labelY).toBeLessThan(g.tickLabelY)
    expect(g.status.bottom).toBeCloseTo(g.lanes[g.lanes.length - 1].y + g.lanes[g.lanes.length - 1].h, 9)
  })
  test("item kinds: point, milestone (diamond), bar, hatched range; lanes in order of first use", () => {
    const e = lay(events()).timeline
    expect(e.lanes.map((l: J) => l.name)).toEqual(["Orang A", "Orang B", "Orang C"])
    expect([e.items.e1a.kind, e.items.e2.kind, e.items.e3.accent]).toEqual(["point", "range", true])
    const s = lay(schedule()).timeline
    expect([s.items.m1.kind, s.items.t1.kind, s.items.t1.accent]).toEqual(["milestone", "bar", true])
  })
})

describe("row 70a T-T1: P1-timeline R1-R6", () => {
  test("both reference shapes pass validateSpec with no FAIL (milestone diamonds included)", () => {
    expect(fails(events())).toEqual([])
    expect(fails(schedule())).toEqual([])
  })
  const tweak = (make: () => J, edit: (s: J) => void) => {
    const s = clone(make())
    edit(s)
    return tlFails(s)
  }
  test("each rule refuses with its text", () => {
    expect(tweak(events, (s) => delete s.time_axis)).toEqual(["timeline butuh time_axis (start, end, zone atau unit+origin)"])
    expect(tweak(events, (s) => delete s.time_axis.zone)).toEqual(["zona waktu ditulis sekali di time_axis.zone; cap waktu tanpa offset"])
    expect(tweak(events, (s) => (s.nodes[0].at = "2026-03-02+07:00"))).toEqual(["zona waktu ditulis sekali di time_axis.zone; cap waktu tanpa offset"])
    expect(tweak(schedule, (s) => delete s.time_axis.origin)).toEqual(["relative: angka + unit + origin"])
    expect(tweak(schedule, (s) => (s.nodes[2].at = "6"))).toEqual(["relative: angka + unit + origin"])
    expect(tweak(events, (s) => (s.nodes[0].at = 3))[0]).toContain("absolute")
    expect(tweak(events, (s) => delete s.nodes[0].at)).toEqual(["simpul e1a: at, atau start+end; tidak pasti = rentang"])
    expect(tweak(events, (s) => (s.nodes[0].start = "2026-03-02"))).toEqual(["simpul e1a: at, atau start+end; tidak pasti = rentang"])
    expect(tweak(events, (s) => (s.nodes[0].uncertain = true))).toEqual(["simpul e1a: at, atau start+end; tidak pasti = rentang"])
    expect(tweak(events, (s) => ([s.nodes[2].start, s.nodes[2].end] = [s.nodes[2].end, s.nodes[2].start]))).toEqual(["simpul e2: at, atau start+end; tidak pasti = rentang"])
    expect(tweak(events, (s) => (s.nodes[0].at = "2026-03-11"))).toEqual(["simpul e1a: di luar sumbu"])
    expect(tweak(schedule, (s) => (s.status_at = 21))).toEqual(["status_at: di luar sumbu"])
    expect(tweak(events, (s) => (s.nodes[0].class = {}))).toEqual(["simpul e1a: class.lane = garis tema/baris"])
  })
})

describe("row 70a T-T2: label tiers", () => {
  const crowd = (n: number): J =>
    head({
      family: "timeline",
      time_axis: { kind: "relative", start: 0, end: 10, unit: "day", origin: "hari 0" },
      nodes: Array.from({ length: n }, (_, i) => ({ id: `p${i}`, label: `Peristiwa panjang nomor ${i + 1}`, at: 2 + i * 0.2, class: { lane: "Satu" } })),
      edges: [],
    })
  test("neighbours move to the next tier: above, below, second above; the lane grows by one row per tier", () => {
    const tiers = (n: number) => (Object.values(lay(crowd(n)).timeline.items) as J[]).map((i) => i.tier)
    expect(tiers(1)).toEqual([1])
    expect(tiers(2)).toEqual([1, 2])
    expect(tiers(3)).toEqual([1, 2, 3])
    const h = (n: number) => lay(crowd(n)).timeline.lanes[0].h / LATTICE_Y
    expect([h(1), h(2), h(3)].map((v) => Math.round(v))).toEqual([2, 3, 4])
  })
  test("labels of one tier never touch; a label stays on its side of the theme line and inside the sheet", () => {
    const g = lay(events()).timeline
    const items = Object.values(g.items) as J[]
    for (const a of items)
      for (const b of items)
        if (a !== b && a.lane === b.lane && a.tier === b.tier) expect(a.label.x + a.label.w + 1 <= b.label.x || b.label.x + b.label.w + 1 <= a.label.x).toBe(true)
    for (const i of items) {
      expect(i.label.x).toBeGreaterThanOrEqual(g.left)
      expect(i.label.x + i.label.w).toBeLessThanOrEqual(166 + 1e-9)
      if (i.tier === 2) expect(i.label.top).toBeGreaterThan(i.lineY)
      else expect(i.label.top + i.label.h).toBeLessThan(i.lineY)
      expect(i.label.top).toBeGreaterThan(g.axisY) // labels never cross the axis
    }
  })
  test("a fourth tier refuses with DATUM-37-lebar and the timeline hint", () => {
    let err: J | undefined
    try {
      lay(crowd(4))
    } catch (e) {
      err = e as J
    }
    expect(err?.checkId ?? err?.details?.checkId).toBe("DATUM-37-lebar")
    expect(String(err?.message)).toContain("lebih dari 3 tingkat label")
    expect(err?.details?.suggestion).toContain("persingkat label peristiwa, sebar ke garis tema lain, atau pecah per fase")
  })
})

describe("row 70a: placement and T-E1", () => {
  test("lattice snap leaves lanes and label bands in place; every box inside the sheet", () => {
    for (const make of [events, schedule])
      for (const w of [128, 166]) {
        const s = make(w)
        const r = lay(s)
        const p = placeDiagram(s, new Sheet(w), DIAGRAM_LAYOUTS)
        for (const nd of p.sheet.nodes.values()) {
          expect(nd.y).toBeCloseTo(r.nodes[nd.id].y, 9)
          expect(nd.h).toBeCloseTo(r.nodes[nd.id].h, 9)
          expect(nd.x + nd.w).toBeLessThanOrEqual(w + 1e-6)
          expect(nd.w).toBeGreaterThan(0)
        }
        expect(p.sheet.lanes.map((l: J) => l.name)).toEqual(r.laneOrder)
      }
  })
  test("estimate height equals build height (both shapes, both widths)", () => {
    const ID = { release: false, ...diagramApparatusOptions("ID") }
    for (const make of [events, schedule])
      for (const w of [128, 166]) {
        const s = make(w)
        const built = buildDiagramSvg(s, ID)
        const est = estimate(s, DIAGRAM_LAYOUTS.timeline, { apparatus: ID })
        expect(est.heightMm).toBeCloseTo(built.heightMm, 6)
      }
  })
})
