/**
 * Swarm 1.3.8 row 61a (F11-A 3.2, 3.4, 3.6): ranked single-line diagram layout. Both reference fixtures (Corpus
 * Gambar 10.1 / 10.2, converted: row -> class.row, desig -> tag, rail symbol iec:busbar) place with zero overlap;
 * 10.1 at 128 mm refuses DATUM-37-sheet; DATUM-43 refusals; every legacy sld spec deep-equals its pre-61a layout
 * (golden captured from the base before the edit, test/f11-sld/fixtures/row61a-legacy-golden.json).
 */
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import type { StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"
import { DIAGRAM_LAYOUTS } from "../../vendor/src/lib/studio/contract/dispatch"
import { Sheet } from "../../vendor/src/lib/studio/engine/diagram/core"
import { placeDiagram } from "../../vendor/src/lib/studio/engine/diagram/build/place"
import { layoutSldDetail, sldBranchLoad } from "../../vendor/src/lib/studio/engine/diagram/layout-c/sld"
import { sldRanked, type SldRankedLayout } from "../../vendor/src/lib/studio/engine/diagram/layout-c/sld-ranked"
import { DIMENSIONS } from "../st1-capacity-table/capacity-harness"
import { LEGACY_GOLDEN, legacySldSpecs } from "./_sld-legacy-specs"

type J = Record<string, unknown>
const n = (id: string, label: string, row: number | undefined, extra: J = {}): J => ({ id, label, class: row === undefined ? {} : { row }, ...extra })
const e = (from: string, to: string, kind = "data", label = ""): J => ({ from, to, kind, label })

/** dg_sld_rail_pos: Corpus Gambar 10.1 (M530 p160-161) plus control node kf1 and the qa1/qa2 interlock. */
export const DG_SLD_RAIL_POS = {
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

/** dg_sld_rail_dual: Corpus Gambar 10.2 (M530 p163-164); rak is fed by PDU A and PDU B. */
export const DG_SLD_RAIL_DUAL = {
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

const ranked = (s: StudioDiagramV1, w: number) => {
  const d = layoutSldDetail(s, new Sheet(w))
  return { d, r: (d.result as unknown as { sldRanked: SldRankedLayout }).sldRanked }
}
const refusal = (f: () => unknown): string => {
  try {
    f()
  } catch (err) {
    return `${(err as { checkId?: string }).checkId ?? ""} ${(err as Error).message}`
  }
  return "no refusal"
}

function noOverlap(boxes: Record<string, { x: number; y: number; w: number; h: number }>): string[] {
  const ids = Object.keys(boxes)
  const bad: string[] = []
  for (let i = 0; i < ids.length; i++)
    for (let j = i + 1; j < ids.length; j++) {
      const a = boxes[ids[i]], b = boxes[ids[j]]
      if (a.x < b.x + b.w - 1e-6 && b.x < a.x + a.w - 1e-6 && a.y < b.y + b.h - 1e-6 && b.y < a.y + a.h - 1e-6) bad.push(`${ids[i]}/${ids[j]}`)
    }
  return bad
}

describe("row 61a: ranked sld mode selection (F11-A 3.2, 3.4)", () => {
  test("no legacy sld spec triggers ranked mode; both fixtures do", () => {
    for (const { name, spec } of legacySldSpecs()) expect(`${name} ${sldRanked(spec as unknown as StudioDiagramV1)}`).toBe(`${name} false`)
    expect(sldRanked(DG_SLD_RAIL_POS)).toBe(true)
    expect(sldRanked(DG_SLD_RAIL_DUAL)).toBe(true)
  })

  test("legacy sld layouts deep-equal the pre-61a golden (six scanned specs + harness sld.branches)", () => {
    const golden = JSON.parse(readFileSync(LEGACY_GOLDEN, "utf8")) as Record<string, J>
    const specs = new Map(legacySldSpecs().map((x) => [x.name, x.spec]))
    expect(Object.keys(golden).filter((k) => !k.startsWith("harness")).length).toBe(6)
    for (const [name, want] of Object.entries(golden)) {
      const spec = specs.get(name) as unknown as StudioDiagramV1
      expect(spec).toBeDefined()
      const got: J = { load: sldBranchLoad(spec) }
      for (const w of [128, 166]) {
        try {
          got[w] = JSON.parse(JSON.stringify(layoutSldDetail(spec, new Sheet(w))))
        } catch (err) {
          got[w] = { error: (err as Error).message }
        }
      }
      expect(got).toEqual(want)
    }
  })
})

describe("row 61a: dg_sld_rail_pos (Corpus 10.1)", () => {
  test("166 mm: levels top to bottom, rail alone, 3 parallel drops, 4 columns below, zero overlap", () => {
    const { d, r } = ranked(DG_SLD_RAIL_POS, 166)
    const b = d.result.nodes
    expect(noOverlap(b)).toEqual([])
    expect(r.columns).toEqual([3, 4])
    expect(r.rails.map((x) => x.id)).toEqual(["bus"])
    expect(b.bus.w).toBeCloseTo(160, 3)
    expect(r.level.pln).toBe(0)
    expect(r.level.bus).toBe(3)
    expect(r.level.pdu).toBe(6)
    // sources above the rail, loads below
    for (const id of ["pln", "gen", "qa1", "qa2", "ats", "kf1"]) expect(b[id].y + b[id].h).toBeLessThanOrEqual(b.bus.y + 1e-6)
    for (const id of ["spd", "qa4", "qa5", "ups", "qa6", "ac", "pdu"]) expect(b[id].y).toBeGreaterThanOrEqual(b.bus.y + b.bus.h - 1e-6)
    // three branch drops side by side on one level
    expect(new Set(["spd", "qa4", "qa5"].map((id) => b[id].y)).size).toBe(1)
    expect(r.axis.spd).toBeLessThan(r.axis.qa4)
    expect(r.axis.qa4).toBeLessThan(r.axis.qa5)
    // merges centred over their feeders; control node at the right end of its level
    expect(r.merges).toEqual({ ats: ["qa1", "qa2"], pdu: ["ups", "qa6"] })
    expect(r.axis.ats).toBeCloseTo((r.axis.qa1 + r.axis.qa2) / 2, 6)
    expect(r.axis.pdu).toBeCloseTo((r.axis.ups + r.axis.qa6) / 2, 6)
    expect(r.axis.qa4).toBeCloseTo((r.axis.ups + r.axis.qa6) / 2, 6)
    expect(r.control).toEqual(["kf1"])
    expect(r.axis.kf1).toBeGreaterThan(r.axis.ats)
    // a box on a column axis is centred on it
    for (const id of ["pln", "qa1", "spd", "ups", "qa6", "ac"]) expect(b[id].x + b[id].w / 2).toBeCloseTo(r.axis[id], 6)
  })

  test("128 mm refuses DATUM-37-sheet (4 columns below the rail > 3) and the load names 4", () => {
    expect(refusal(() => layoutSldDetail(DG_SLD_RAIL_POS, new Sheet(128)))).toContain("DATUM-37-sheet")
    expect(refusal(() => layoutSldDetail(DG_SLD_RAIL_POS, new Sheet(128)))).toContain("4 kolom cabang, maks 3")
    expect(sldBranchLoad(DG_SLD_RAIL_POS)).toEqual({ bus: "bus", count: 4 })
  })

  test("the dispatcher places it through Sheet.snapToLattice at 166 mm", () => {
    const p = placeDiagram(DG_SLD_RAIL_POS, new Sheet(166), DIAGRAM_LAYOUTS)
    expect(p.sheet.nodes.size).toBe(14)
    const boxes = Object.fromEntries([...p.sheet.nodes].map(([id, nd]) => [id, { x: nd.x, y: nd.y, w: nd.w, h: nd.h }]))
    expect(noOverlap(boxes)).toEqual([])
  })
})

describe("row 61a: dg_sld_rail_dual (Corpus 10.2)", () => {
  for (const w of [128, 166]) {
    test(`${w} mm: 3 branch columns, rak merged between PDU A and PDU B, zero overlap`, () => {
      const { d, r } = ranked(DG_SLD_RAIL_DUAL, w)
      expect(noOverlap(d.result.nodes)).toEqual([])
      expect(r.columns).toEqual([2, 3])
      expect(r.merges.rak).toEqual(["pdua", "pdub"])
      expect(r.axis.rak).toBeCloseTo((r.axis.pdua + r.axis.pdub) / 2, 6)
      expect(r.axis.ats).toBeCloseTo((r.axis.pln + r.axis.gen) / 2, 6)
      expect(r.axis.qa).toBeCloseTo(r.axis.upsa, 6)
      expect(r.axis.upsa).toBeCloseTo(r.axis.pdua, 6)
      expect(d.result.nodes.rak.y).toBeGreaterThan(d.result.nodes.pdua.y)
    })
  }
})

describe("row 61a: refusals", () => {
  const base = DG_SLD_RAIL_DUAL as unknown as J
  const nodes = base.nodes as J[]
  const noRows = nodes.map((x) => ({ ...x, class: {} }))
  test("DATUM-43: a power cycle in derived levels", () => {
    const s = { ...base, nodes: noRows, edges: [...(base.edges as J[]), e("rak", "qa")] } as unknown as StudioDiagramV1
    expect(refusal(() => layoutSldDetail(s, new Sheet(166)))).toMatch(/^DATUM-43 .*siklus/)
  })
  test("DATUM-43: class.row on some nodes only", () => {
    const s = { ...base, nodes: [...noRows.slice(0, 3), ...nodes.slice(3)] } as unknown as StudioDiagramV1
    expect(refusal(() => layoutSldDetail(s, new Sheet(166)))).toMatch(/^DATUM-43 .*sebagian/)
  })
  test("DATUM-43: an upward power edge, and a rail sharing its level", () => {
    const up = { ...base, edges: [...(base.edges as J[]), e("crac", "qc")] } as unknown as StudioDiagramV1
    expect(refusal(() => layoutSldDetail(up, new Sheet(166)))).toMatch(/^DATUM-43 .*naik/)
    const shared = { ...base, nodes: nodes.map((x) => (x.id === "crac" ? { ...x, class: { row: 2 } } : x)), edges: (base.edges as J[]).filter((x) => x.to !== "crac") } as unknown as StudioDiagramV1
    expect(refusal(() => layoutSldDetail(shared, new Sheet(166)))).toMatch(/^DATUM-43 .*berbagi tingkat/)
  })
  test("derived levels (no class.row) place the same columns", () => {
    const { r } = ranked({ ...base, nodes: noRows } as unknown as StudioDiagramV1, 166)
    expect(r.columns).toEqual([2, 3])
    expect(r.level.mdb).toBe(2)
  })
  test("E-17/MULTI-BUS: a second rail not fed from a branch of the first", () => {
    const s = { ...base, nodes: [...nodes, n("bus2", "Rel lain", 7, { symbol: "iec:busbar" })] } as unknown as StudioDiagramV1
    expect(refusal(() => layoutSldDetail(s, new Sheet(166)))).toContain("E-17/MULTI-BUS: rel 'bus2'")
  })
})

describe("row 61a: capacity (F11-A 3.5 sld.rankedBranches = sld.branches)", () => {
  const dim = DIMENSIONS.find((d) => d.key === "sld.rankedBranches")!
  test("3 branches at 128 mm, 4 at 166 mm", () => {
    for (const [w, cap] of [[128, 3], [166, 4]] as const) {
      expect(() => layoutSldDetail(dim.spec(cap) as unknown as StudioDiagramV1, new Sheet(w))).not.toThrow()
      expect(refusal(() => layoutSldDetail(dim.spec(cap + 1) as unknown as StudioDiagramV1, new Sheet(w)))).toContain("DATUM-37-sheet")
      expect(sldBranchLoad(dim.spec(cap + 1) as unknown as StudioDiagramV1).count).toBe(cap + 1)
    }
  })
})
