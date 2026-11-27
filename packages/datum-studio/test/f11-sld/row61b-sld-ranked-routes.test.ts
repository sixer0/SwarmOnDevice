/**
 * Swarm 1.3.8 row 61b (F11-A 3.2 rules 8-9, C-12): ranked single-line diagram routes from the layout. One route per
 * edge in edge order; rail drops and feeds end on the rail line; merge feeds enter a changeover on its left/right ports
 * and any other merge node on distinct top slots; a parent with 2+ branches keeps its trunk and bus in
 * `layout.sldRanked.splits` (drawn by row 62), so the routes neither cross nor share a run; control runs in the gap
 * column next to its source; interlock lines join two adjacent switching devices on one level (DATUM-42 otherwise).
 * Full builds: the router is no longer asked (it failed DATUM-32 on both fixtures before this row); with the rail drawn
 * as the heavy line row 62 draws, every connector lint count is zero.
 *
 * The two fixtures mirror row 61a's inline Corpus 10.1 / 10.2 conversions (row 62 writes them as fixture JSON).
 */
import { describe, expect, test } from "bun:test"
import { useStudioEnv } from "../ported/_env"
import type { StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"
useStudioEnv()
const STUDIO = "../../vendor/src/lib/studio"
const { layoutSldDetail } = await import(`${STUDIO}/engine/diagram/layout-c/sld`)
const { Sheet } = await import(`${STUDIO}/engine/diagram/core/sheet`)
const { DIAGRAM_LAYOUTS } = await import(`${STUDIO}/contract/dispatch`)
const { placeDiagram, buildDiagramSvg } = await import(`${STUDIO}/engine/diagram/build`)
const { familyRoute } = await import(`${STUDIO}/engine/diagram/build/family-decor`)
const { edgeConflicts, lintDiagramGeometry } = await import(`${STUDIO}/engine/diagram/fit/lint`)

type J = Record<string, any>
type Pt = readonly [number, number]
const n = (id: string, label: string, row: number, extra: J = {}): J => ({ id, label, class: { row }, ...extra })
const e = (from: string, to: string, kind = "data"): J => ({ from, to, kind, label: "" })

const POS = {
  family: "sld",
  nodes: [
    n("pln", "Sambungan PLN", 0, { sub: "1 fasa · 5,5 kVA", tag: "=PWR+POS1-WA1" }),
    n("gen", "Genset", 0, { sub: "10 kVA", symbol: "iec:generator", tag: "=PWR+POS1-GA1" }),
    n("qa1", "Pemutus PLN", 1, { sub: "2P · 32 A · 6 kA", symbol: "iec:breaker", tag: "=PWR+POS1-QA1" }),
    n("qa2", "Pemutus genset", 1, { sub: "2P · 40 A · 6 kA", symbol: "iec:breaker", tag: "=PWR+POS1-QA2" }),
    n("ats", "Kontak pindah ATS", 2, { sub: "2P · 40 A", symbol: "iec:changeover", tag: "=PWR+POS1-QA3" }),
    n("kf1", "Kendali ATS", 2, { tag: "=PWR+POS1-KF1" }),
    n("bus", "Rel PDB pos", 3, { sub: "63 A · TN-S", symbol: "iec:busbar", tag: "=PWR+POS1-WD1" }),
    n("spd", "SPD Tipe 2", 4, { sub: "Uc 275 V", symbol: "iec:arrester", tag: "=PWR+POS1-FC1" }),
    n("qa4", "Pemutus UPS", 4, { sub: "2P · 20 A · C", symbol: "iec:breaker", tag: "=PWR+POS1-QA4" }),
    n("qa5", "Pemutus AC dan lampu", 4, { sub: "2P · 16 A · C", symbol: "iec:breaker", tag: "=PWR+POS1-QA5" }),
    n("ups", "UPS VFI", 5, { sub: "3 kVA", symbol: "iec:enclosure", tag: "=PWR+POS1-TB1" }),
    n("qa6", "Bypass pemeliharaan", 5, { sub: "2P · 20 A", symbol: "iec:breaker", tag: "=PWR+POS1-QA6" }),
    n("ac", "AC dan lampu sorot", 5, { sub: "2,4 kW" }),
    n("pdu", "PDU rak keamanan", 6, { sub: "NVR · switch PoE", tag: "=PWR+POS1-XD1" }),
  ],
  edges: [
    e("pln", "qa1"), e("gen", "qa2"), e("qa1", "ats"), e("qa2", "ats"), e("ats", "bus"), e("kf1", "ats", "control"),
    e("bus", "spd"), e("bus", "qa4"), e("bus", "qa5"), e("qa4", "ups"), e("qa4", "qa6"), e("qa5", "ac"), e("ups", "pdu"), e("qa6", "pdu"),
  ],
  interlocks: [{ between: ["qa1", "qa2"] }],
} as unknown as StudioDiagramV1

const DUAL = {
  family: "sld",
  nodes: [
    n("pln", "Sambungan PLN", 0, { tag: "=PWR+RD1-WA1" }),
    n("gen", "Genset", 0, { symbol: "iec:generator", tag: "=PWR+RD1-GA1" }),
    n("ats", "Kontak pindah ATS", 1, { symbol: "iec:changeover", tag: "=PWR+RD1-QA1" }),
    n("mdb", "Rel MDB", 2, { symbol: "iec:busbar", tag: "=PWR+RD1-WD1" }),
    n("qa", "Pemutus UPS A", 3, { symbol: "iec:breaker" }),
    n("qb", "Pemutus UPS B", 3, { symbol: "iec:breaker" }),
    n("qc", "Pemutus pendingin", 3, { symbol: "iec:breaker" }),
    n("upsa", "UPS A VFI", 4, { symbol: "iec:enclosure" }),
    n("upsb", "UPS B VFI", 4, { symbol: "iec:enclosure" }),
    n("crac", "Unit pendingin", 4),
    n("pdua", "PDU A", 5),
    n("pdub", "PDU B", 5),
    n("rak", "Rak R01–R04", 6),
  ],
  edges: [
    e("pln", "ats"), e("gen", "ats"), e("ats", "mdb"), e("mdb", "qa"), e("mdb", "qb"), e("mdb", "qc"),
    e("qa", "upsa"), e("qb", "upsb"), e("qc", "crac"), e("upsa", "pdua"), e("upsb", "pdub"), e("pdua", "rak"), e("pdub", "rak"),
  ],
} as unknown as StudioDiagramV1

const CASES = [["POS", POS, 166], ["DUAL", DUAL, 128], ["DUAL", DUAL, 166]] as const
const lay = (s: StudioDiagramV1, w: number) => layoutSldDetail(s, new Sheet(w)).result as J
const end = (r: J): Pt => r.points[r.points.length - 1]
const route = (r: J, from: string, to: string): J => r.routes.find((x: J) => x.from === from && x.to === to)
const refusal = (f: () => unknown): string => {
  try {
    f()
  } catch (err) {
    return `${(err as { checkId?: string }).checkId ?? ""} ${(err as Error).message}`
  }
  return "no refusal"
}

describe("row 61b: routes of both fixtures", () => {
  for (const [name, s, w] of CASES) {
    test(`${name} @${w}: one orthogonal route per edge, each end on its node, no crossing or shared run`, () => {
      const r = lay(s, w)
      const k = r.sldRanked
      expect(r.routes.map((x: J) => `${x.from}>${x.to}`)).toEqual(s.edges!.map((x) => `${x.from}>${x.to}`))
      const railY = new Map(k.rails.map((x: J) => [x.id, x.y]))
      for (const x of r.routes as J[]) {
        for (let i = 1; i < x.points.length; i++) {
          const [a, b] = [x.points[i - 1], x.points[i]]
          expect(Math.abs(a[0] - b[0]) < 1e-6 || Math.abs(a[1] - b[1]) < 1e-6).toBe(true)
        }
        const [ex, ey] = end(x)
        const b = r.nodes[x.to]
        if (railY.has(x.to)) expect(ey).toBeCloseTo(railY.get(x.to) as number, 6)
        else {
          const onTop = Math.abs(ey - b.y) < 1e-6 && ex > b.x && ex < b.x + b.w
          const onSide = (Math.abs(ex - b.x) < 1e-6 || Math.abs(ex - b.x - b.w) < 1e-6) && ey > b.y && ey < b.y + b.h
          expect(`${x.from}>${x.to} ${onTop || onSide}`).toBe(`${x.from}>${x.to} true`)
        }
        // a rail drop starts on the rail line, a branch drop on its parent's bus, anything else on the parent's border
        const [sx, sy] = x.points[0]
        const p = r.nodes[x.from]
        const split = k.splits.find((q: J) => q.id === x.from)
        if (railY.has(x.from)) expect(sy).toBeCloseTo(railY.get(x.from) as number, 6)
        else if (split && x.kind !== "control") expect(sy).toBeCloseTo(split.bus[0][1], 6)
        else expect((Math.abs(sy - p.y - p.h) < 1e-6 && sx > p.x && sx < p.x + p.w) || Math.abs(sx - p.x) < 1e-6 || Math.abs(sx - p.x - p.w) < 1e-6).toBe(true)
      }
      expect(edgeConflicts(r.routes.map((x: J) => x.points))).toEqual({ cross: 0, collinear: 0 })
      const shared = [...k.splits.flatMap((q: J) => [q.trunk, q.bus]), ...k.interlocks.map((q: J) => q.line)]
      expect(edgeConflicts([...r.routes.map((x: J) => x.points), ...shared]).cross).toBe(0)
      // a rail feed never lines up with a drop of the same rail (it would read as one wire through the rail)
      for (const f of (r.routes as J[]).filter((x) => railY.has(x.to)))
        for (const d of (r.routes as J[]).filter((x) => x.from === f.to)) expect(Math.abs(end(f)[0] - d.points[0][0])).toBeGreaterThan(k.gap)
    })
  }
  test("POS 166: ats (changeover) takes qa1 on its left port and qa2 on its right port at mid-height", () => {
    const r = lay(POS, 166)
    const a = r.nodes.ats
    expect(end(route(r, "qa1", "ats"))).toEqual([a.x, a.y + a.h / 2])
    expect(end(route(r, "qa2", "ats"))).toEqual([a.x + a.w, a.y + a.h / 2])
  })
  for (const w of [128, 166]) {
    test(`DUAL ${w}: ats ports from pln and gen; rak fed on two distinct top slots, left feeder on the left`, () => {
      const r = lay(DUAL, w)
      const a = r.nodes.ats, k = r.nodes.rak
      expect(end(route(r, "pln", "ats"))).toEqual([a.x, a.y + a.h / 2])
      expect(end(route(r, "gen", "ats"))).toEqual([a.x + a.w, a.y + a.h / 2])
      const [l, rr] = [end(route(r, "pdua", "rak")), end(route(r, "pdub", "rak"))]
      expect(l[1]).toBe(k.y)
      expect(rr[1]).toBe(k.y)
      expect(l[0]).toBeLessThan(rr[0])
    })
  }
  test("POS 166: pdu (merge, no changeover) on two top slots; qa4's trunk and bus in splits", () => {
    const r = lay(POS, 166)
    const k = r.sldRanked
    const [l, rr] = [end(route(r, "ups", "pdu")), end(route(r, "qa6", "pdu"))]
    expect([l[1], rr[1]]).toEqual([r.nodes.pdu.y, r.nodes.pdu.y])
    expect(l[0]).toBeLessThan(rr[0])
    const sp = k.splits.find((q: J) => q.id === "qa4")
    expect(sp.trunk[0]).toEqual([k.axis.qa4, r.nodes.qa4.y + r.nodes.qa4.h])
    expect(sp.bus[0][0]).toBeCloseTo(Math.min(k.axis.ups, k.axis.qa6), 6)
    expect(sp.bus[1][0]).toBeCloseTo(Math.max(k.axis.ups, k.axis.qa6), 6)
    expect(k.splits.map((q: J) => q.id)).toEqual(["qa4"])
  })
  test("POS 166: control kf1 -> ats leaves kf1's side, runs in the gap column, enters ats below the port", () => {
    const r = lay(POS, 166)
    const c = route(r, "kf1", "ats").points as Pt[]
    const [kf, a] = [r.nodes.kf1, r.nodes.ats]
    expect(c[0]).toEqual([kf.x, kf.y + kf.h / 2])
    expect(c[1][0]).toBeGreaterThan(r.sldRanked.axis.qa2)
    expect(c[1][0]).toBeLessThan(kf.x)
    expect(end({ points: c })).toEqual([a.x + a.w, a.y + a.h * 0.75])
  })
  test("rail feeds: DUAL jogs to the next gap column (ats in line with qb: 0 mm at 128, 5.3 mm at 166); POS drops straight", () => {
    expect(route(lay(DUAL, 128), "ats", "mdb").points.length).toBe(4)
    expect(route(lay(DUAL, 166), "ats", "mdb").points.length).toBe(4)
    expect(route(lay(POS, 166), "ats", "bus").points.length).toBe(2)
  })
})

describe("row 61b: interlocks (rule 9)", () => {
  test("POS 166: qa1-qa2 line joins the facing sides at mid-height, default label", () => {
    const r = lay(POS, 166)
    const [a, b] = [r.nodes.qa1, r.nodes.qa2]
    expect(r.sldRanked.interlocks).toEqual([{ between: ["qa1", "qa2"], label: "interlok", line: [[a.x + a.w, a.y + Math.min(a.h, b.h) / 2], [b.x, a.y + Math.min(a.h, b.h) / 2]] }])
    expect(lay(DUAL, 166).sldRanked.interlocks).toEqual([])
  })
  test("DATUM-42 in the layout: across levels, a device between, an unknown id", () => {
    const withIl = (s: StudioDiagramV1, between: string[]) => ({ ...s, interlocks: [{ between, label: "IL" }] }) as StudioDiagramV1
    expect(refusal(() => lay(withIl(POS, ["qa1", "ats"]), 166))).toMatch(/^DATUM-42 /)
    expect(refusal(() => lay(withIl(DUAL, ["qa", "qc"]), 166))).toMatch(/^DATUM-42 /)
    expect(refusal(() => lay(withIl(DUAL, ["qa", "nope"]), 166))).toMatch(/^DATUM-42 /)
    expect(lay(withIl(DUAL, ["qa", "qb"]), 166).sldRanked.interlocks[0].label).toBe("IL")
  })
})

describe("row 61b: the build takes the layout's routes", () => {
  const full = (s: StudioDiagramV1, w: number, bus: boolean) =>
    ({
      ...s,
      id: "10.1",
      title: "Catu daya pos perimeter dari PLN dan genset.",
      classification: "BIASA",
      labels_verified: true,
      sources: ["Fiktif; struktur mengikuti Gambar 10.1/10.2"],
      width_mm: w,
      nodes: s.nodes.map((x: J) => (bus && x.symbol === "iec:busbar" ? { ...x, shape: "bus" } : x)),
      edges: s.edges!.map((x: J, i: number) => ({ ...x, label: `k${i}` })),
    }) as StudioDiagramV1
  const ROUTE_KINDS = ["edgeCross", "edgeCollinear", "edgeThroughNode", "edgeEntryCollision", "stubSegment", "arrowTangent", "edgeOutside", "edgeEndOffNode", "edgeAlongOutline", "edgeDoublesBack", "edgeSharedRun"]
  for (const [name, s, w] of CASES) {
    test(`${name} @${w}: familyRoute returns the layout routes; rail drawn as the heavy line -> connector lint zero`, () => {
      const p = placeDiagram(full(s, w, false), new Sheet(w), DIAGRAM_LAYOUTS)
      expect(familyRoute(full(s, w, false), p)?.length).toBe(s.edges!.length)
      const r = buildDiagramSvg(full(s, w, true), { release: true })
      const l = lintDiagramGeometry(r.svg)
      expect(Object.fromEntries(ROUTE_KINDS.map((k) => [k, l.counts[k] ?? 0]))).toEqual(Object.fromEntries(ROUTE_KINDS.map((k) => [k, 0])))
      expect((r.report.geometry ?? []).map((i: J) => i.checkId).filter((c: string) => c.startsWith("GEOM_EDGE") || c === "GEOM_ENTRY_COLLISION")).toEqual([])
      const text = l.defects.filter((d: J) => d.kind === "lineThroughText").map((d: J) => d.text)
      expect(text).toEqual([])
      expect(buildDiagramSvg(full(s, w, true), { release: true }).svg).toBe(r.svg)
    })
  }
})

describe("row 61b: determinism", () => {
  test("two layouts give the same routes, splits and interlocks byte for byte", () => {
    for (const [, s, w] of CASES) expect(JSON.stringify(lay(s, w))).toBe(JSON.stringify(lay(s, w)))
  })
})
