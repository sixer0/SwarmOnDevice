// Swarm 1.3.7 row 42 (F10a, spec F 12.1): diagram density at 166 mm. Practical target 13-20 nodes per sheet, hard limit
// 25 (manual GD-04-19; FIGURE_BOUNDS.diagramNodes 25 since row 31). Measured first (implementation/42_density.md): the
// constants of build/capacity.ts and layout-c/graphcap.ts refuse no target fixture, so none of them moved. The owner
// samples 12.3 and 20.4 are refused by the 3-column node floor of a tier (layout-a/layered.ts `tierCapacity`), 18.2 by
// the 3-column node floor and 3-column lane gutter of a swimlane lane row (layout-b/swimcap.ts, swimlane.ts); both are
// outside this row and requested (file_requests.md "row 42 -> layered.ts" and "row 42 -> swimcap.ts"). Row 42b (C39)
// landed the layered.ts request: 12.3 and 20.4 are real tests now; 18.2 stays `test.todo` until swimcap.ts lands.
import { describe, expect, test } from "bun:test"
import path from "node:path"
import { useStudioEnv } from "../ported/_env"
import { FIGURE_BOUNDS } from "@/lib/studio/contract/schema/figure-bounds"
import { SAMPLES, corpusSpecs, sampleSpec, CORPUS_DIR, type Adapted } from "./corpus-adapter"
import { buildOutcome, type CorpusOutcome } from "./measure-corpus"
import { existsSync } from "node:fs"

useStudioEnv()

const V = path.resolve(import.meta.dir, "..", "..", "vendor", "src", "lib", "studio")
const { validateAgainst } = await import(path.join(V, "services", "ingest", "validate.ts"))

type J = Record<string, any>
const range = (n: number) => Array.from({ length: n }, (_, i) => i)
const node = (id: string, i: number, cls: J): J => ({ id, label: `Simpul ${i}`, sub: "uji", class: cls })
const edge = (from: string, to: string): J => ({ from, to, kind: "data", label: "data" })
const spec = (family: string, width: number, nodes: J[], edges: J[], extra: J = {}): Adapted => ({
  name: `${family} ${nodes.length} @${width}`,
  spec: { $schema: "studio.diagram/v1", family, id: "42.1", title: "Uji kepadatan.", classification: "BIASA", width_mm: width, sources: ["uji row 42"], nodes, edges, ...extra } as never,
  changes: [],
})
/** `perTier[t]` nodes on tier t; node i of a tier feeds node i (or the last node) of the next tier. */
function tiered(family: string, width: number, perTier: number[], extra: J = {}): Adapted {
  const id = (t: number, i: number) => `t${t}n${i}`
  const nodes = perTier.flatMap((p, t) => range(p).map((i) => node(id(t, i), t * 10 + i + 1, { tier: t })))
  const edges = perTier.slice(0, -1).flatMap((p, t) => range(p).map((i) => edge(id(t, i), id(t + 1, Math.min(i, perTier[t + 1] - 1)))))
  return spec(family, width, nodes, edges, extra)
}
/** `cols` x `rows` grid plus `extra` nodes in column 0 below; rows chain left to right, column 0 chains down. */
function graph(width: number, cols: number, rows: number, extra = 0): Adapted {
  const nodes = range(rows).flatMap((r) => range(cols).map((c) => node(`g${r}c${c}`, r * cols + c + 1, { col: c, row: r })))
  const edges = [...range(rows).flatMap((r) => range(cols - 1).map((c) => edge(`g${r}c${c}`, `g${r}c${c + 1}`))), ...range(rows - 1).map((r) => edge(`g${r}c0`, `g${r + 1}c0`))]
  for (const k of range(extra)) {
    nodes.push(node(`x${k}`, 100 + k, { col: 0, row: rows + k }))
    edges.push(edge(k === 0 ? `g${rows - 1}c0` : `x${k - 1}`, `x${k}`))
  }
  return spec("graph", width, nodes, edges)
}
function flowTB(width: number, ranks: number, perRank: number): Adapted {
  const nodes = range(ranks).flatMap((r) => range(perRank).map((i) => node(`r${r}n${i}`, r * perRank + i + 1, {})))
  const edges = range(ranks - 1).flatMap((r) => range(perRank).map((i) => edge(`r${r}n${i}`, `r${r + 1}n${i}`)))
  return spec("flow", width, nodes, edges, { direction: "TB" })
}
function swimlane(width: number, lanes: number, perLane: number): Adapted {
  const nodes = range(lanes).flatMap((l) => range(perLane).map((i) => node(`l${l}n${i}`, l * perLane + i + 1, { lane: `Lajur ${l + 1}` })))
  const edges = [...range(lanes).flatMap((l) => range(perLane - 1).map((i) => edge(`l${l}n${i}`, `l${l}n${i + 1}`))), ...range(lanes - 1).map((l) => edge(`l${l}n${perLane - 1}`, `l${l + 1}n${perLane - 1}`))]
  return spec("swimlane", width, nodes, edges)
}

const passes = (o: CorpusOutcome) => expect({ name: o.name, result: o.result, defects: o.defects ?? [], refusal: o.message }).toEqual({ name: o.name, result: "pass", defects: [], refusal: undefined })

describe("row 42: 13-20 node targets build at 166 mm and 128 mm (no constant moved)", () => {
  test("20 nodes at 166 mm: layered 5 x 4, graph 5 cols x 4 rows, flow TB 4 ranks x 5, topology 4 x 4 (16)", async () => {
    for (const a of [tiered("layered", 166, [4, 4, 4, 4, 4]), graph(166, 5, 4), flowTB(166, 4, 5), tiered("topology", 166, [4, 4, 4, 4])]) {
      const o = await buildOutcome(a)
      passes(o)
      expect(o.nodes).toBe(a.spec.nodes.length)
    }
  })
  test("13 nodes at 128 mm: layered 3-3-3-2-2 and graph 4 cols x 3 rows + 1", async () => {
    for (const a of [tiered("layered", 128, [3, 3, 3, 2, 2]), graph(128, 4, 3, 1)]) {
      const o = await buildOutcome(a)
      expect(o.nodes).toBe(13)
      passes(o)
    }
  })
  test.todo("swimlane 3 lanes x 5 at 166 mm builds (blocked: 3 nodes per lane row at 166 mm, layout-b/swimcap.ts; request row 42 -> swimcap.ts)", async () => {
    passes(await buildOutcome(swimlane(166, 3, 5)))
  })
})

describe("row 42: hard limit 25 (GD-04-19), 26 refused", () => {
  test("FIGURE_BOUNDS.diagramNodes is the manual's hard limit", () => expect(FIGURE_BOUNDS.diagramNodes).toBe(25))
  // Row 42b (C39): layered tiers above the 3-column capacity compact to 2-column nodes (layered.ts TIER_COMPACT_COLS),
  // so 5 per tier is the limit at 166 mm (was 4) and a 6-node tier is the one refused with its limit and split advice.
  test("25 nodes: graph 5 x 5 and layered 5 x 5 build at 166 mm; a 6-node tier is refused DATUM-37-sheet with its limit and the split advice", async () => {
    passes(await buildOutcome(graph(166, 5, 5)))
    const l = await buildOutcome(tiered("layered", 166, [5, 5, 5, 5, 5]))
    expect(l.result).not.toBe("refused")
    expect(l.nodes).toBe(25)
    const o = await buildOutcome(tiered("layered", 166, [6, 5, 5, 5, 4]))
    expect(o.result).toBe("refused")
    expect(o.code).toBe("FIGURE_OVER_CAPACITY")
    expect(o.checkId).toBe("DATUM-37-sheet")
    expect(o.message).toContain("maks 5 simpul per tingkat pada 166 mm")
    expect(o.message).toContain("pecah menjadi 2 diagram")
  })
  test("26 nodes are refused by the contract (nodes maxItems 25) before any layout", () => {
    const a = graph(166, 5, 5, 1)
    expect(a.spec.nodes.length).toBe(26)
    const issues = validateAgainst("studio.diagram/v1", a.spec) as Array<{ pointer: string; keyword?: string }>
    expect(issues.some((i) => i.keyword === "maxItems" && /nodes/.test(i.pointer))).toBe(true)
    expect(validateAgainst("studio.diagram/v1", graph(166, 5, 5).spec)).toEqual([])
  })
})

describe("row 42: owner samples 12.3, 18.2, 20.4 (C21)", () => {
  test("the adapter keeps every node, connector and legend entry of the three samples", () => {
    const want: Record<string, [number, number, number]> = { "12.3": [13, 12, 3], "18.2": [8, 7, 2], "20.4": [10, 9, 3] }
    for (const f of SAMPLES) {
      const a = sampleSpec(f, 166)
      const s = a.spec as J
      expect([s.nodes.length, s.edges.length, s.legend.length]).toEqual(want[s.id])
    }
  })
  // Row 42b (C39): the layered.ts tier compaction landed, so 12.3 and 20.4 render untrimmed. 18.2 (lane row capacity,
  // layout-b/swimcap.ts) is row 42c's, which works on it in parallel; its outcome is asserted in row42c-swimlane.test.ts,
  // so the old "measured blocker" test is removed here rather than pinned to a state that row is changing.
  const untrimmed = async (f: (typeof SAMPLES)[number]) => {
    const a = sampleSpec(f, 166)
    const o = await buildOutcome(a, true)
    expect(o.result).not.toBe("refused")
    for (const n of (a.spec as J).nodes) expect(o.svg).toContain(`data-node="${n.id}"`)
    expect((o.svg?.match(/data-mark="link"/g) ?? []).length).toBe((a.spec as J).edges.length)
    return o
  }
  /** Vertical extent [top, bottom] (mm) of each `<g data-band>` section (U5), with the translate groups that enclose it. */
  const bandRanges = (svg: string): Record<string, [number, number]> => {
    const marks: Array<{ band: string; at: number; dy: number }> = []
    const stack: number[] = []
    for (const g of svg.matchAll(/<g\b([^>]*?)(\/?)>|<\/g>/g)) {
      if (g[0] === "</g>") stack.pop()
      else if (g[2] !== "/") {
        const band = /data-band="(\w+)"/.exec(g[1])?.[1]
        if (band) marks.push({ band, at: g.index!, dy: stack.reduce((a, b) => a + b, 0) })
        stack.push(Number(/translate\(\s*-?[\d.]+[\s,]+(-?[\d.]+)\s*\)/.exec(g[1])?.[1] ?? 0))
      }
    }
    const out: Record<string, [number, number]> = {}
    marks.forEach((m, i) => {
      const body = svg.slice(m.at, marks[i + 1]?.at ?? svg.length)
      const dy = m.dy
      const ys: number[] = []
      for (const t of body.matchAll(/<text\b[^>]*\by="([\d.]+)"[^>]*font-size="([\d.]+)"/g)) ys.push(Number(t[1]) - 0.75 * Number(t[2]), Number(t[1]) + 0.25 * Number(t[2]))
      for (const r of body.matchAll(/<rect\b[^>]*\by="([\d.]+)"[^>]*height="([\d.]+)"/g)) ys.push(Number(r[1]), Number(r[1]) + Number(r[2]))
      for (const l of body.matchAll(/\by[12]="([\d.]+)"/g)) ys.push(Number(l[1]))
      for (const p of body.matchAll(/\bd="([^"]+)"/g)) [...p[1].matchAll(/-?[\d.]+\s+(-?[\d.]+)/g)].forEach((c) => ys.push(Number(c[1])))
      if (ys.length) out[m.band] = [Math.min(...ys) + dy, Math.max(...ys) + dy]
    })
    return out
  }
  /** U5 (spec F 14.2): no band shares a row with the drawing (zero overlap); every sample prints a drawing and a key. */
  const u5Disjoint = (svg: string) => {
    const r = bandRanges(svg)
    expect(r.drawing).toBeDefined()
    expect(r.key).toBeDefined()
    for (const [band, [top, bottom]] of Object.entries(r)) {
      if (band === "drawing") continue
      expect({ band, overlap: Math.max(0, Math.min(bottom, r.drawing[1]) - Math.max(top, r.drawing[0])) }).toEqual({ band, overlap: 0 })
    }
  }
  test(`${SAMPLES[0]} and ${SAMPLES[2]}: zero overlap between the U5 bands and the compacted drawing`, async () => {
    for (const f of [SAMPLES[0], SAMPLES[2]]) u5Disjoint((await buildOutcome(sampleSpec(f, 166), true)).svg!)
  })
  test(`${SAMPLES[0]} renders untrimmed at 166 mm (13 nodes, 12 connectors; tier t1 compacted to 2-column nodes)`, async () => {
    const o = await untrimmed(SAMPLES[0])
    const t1 = ["camp", "camb", "pids", "door"].map((id) => o.svg!.match(new RegExp(`width="([0-9.]+)" height="[0-9.]+" data-node="${id}"`))?.[1])
    expect(t1).toEqual(["21.33", "21.33", "21.33", "21.33"])
    // The GEOM_EDGE_CROSS (2: acc -> core against pidc -> core) that 42b left from the router's side choice by centres
    // is gone since row 42d (build/route.ts, route-ends.ts; C47); this test asserts only the untrimmed render.
    expect(o.defects).not.toContain("DATUM-37-sheet")
  })
  test(`${SAMPLES[2]} renders untrimmed at 166 mm with no defect`, async () => {
    passes(await untrimmed(SAMPLES[2]))
  })
  test.todo(`${SAMPLES[1]} renders untrimmed at 166 mm (row 42c: swimcap.ts)`, async () => {
    await untrimmed(SAMPLES[1])
  })
})

describe.skipIf(!existsSync(CORPUS_DIR))("row 42: the 54 corpus specs at 166 mm (read-only corpus; skipped when absent)", () => {
  test("no corpus spec reaches the node bound, and no refusal is a node-count refusal", async () => {
    const all = corpusSpecs(166)
    expect(all.length).toBe(54)
    expect(Math.max(...all.map((a) => a.spec.nodes.length))).toBeLessThanOrEqual(13)
    const out = await Promise.all(all.map((a) => buildOutcome(a)))
    const refused = out.filter((o) => o.result === "refused")
    // every refusal names a layout, content or notation rule, never the contract's node bound
    expect(refused.filter((o) => /maxItems|diagramNodes/.test(String(o.message)))).toEqual([])
    // capacity refusals carry their own limit (DiagramOverCapacity details), so an agent can act on them
    for (const o of refused.filter((r) => /^DATUM-3[37]/.test(String(r.checkId)))) expect(o.code).toBe("FIGURE_OVER_CAPACITY")
  }, 120_000)
})
