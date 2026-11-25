// Swarm 1.3.8 row 74 (H138-05, spec DIAG 2.2-2.5): router pass `separateSharedRuns` (build/lanesroute.ts), called last
// in `finish` (build/route.ts). Two different connectors that the lint reads as one line (GEOM_EDGE_SHARED, `sharedRuns`)
// get separate lanes: an interior touching piece moves 1.2 mm (then 2.4 mm); when the touching piece is an end segment,
// its interior neighbour moves along the shared axis instead (the node end stays). A figure without a pair is returned
// as it is. Fixtures F-LN1..F-LN6; F-LN7 (no-op on every figure without GEOM_EDGE_SHARED) is held by
// T/ported/figures/clean-svg-manifest.test.ts and the CHAR hashes of T/diagram-visio/rel128-vis0-contract-defaults.test.ts.
import { useStudioEnv } from "../ported/_env"
useStudioEnv()
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { adaptCorpusSpec, SAMPLES, sampleSpec } from "../rel137-row42/corpus-adapter"
import { buildOutcome } from "../rel137-row42/measure-corpus"
import { edgeConflicts, lintDiagramGeometry, sharedRuns } from "../../vendor/src/lib/studio/engine/diagram/fit/lint"
import { separateSharedRuns, type Pt } from "../../vendor/src/lib/studio/engine/diagram/build/lanesroute"

type J = Record<string, any>
const KIND = "edgeSharedRun"
const box = (id: string, x: number, y: number, w: number, h: number) => ({ id, x, y, w, h })
const onNodeOf = (boxes: ReturnType<typeof box>[]) => (p: Pt) =>
  boxes.some((n) => p[0] >= n.x - 1.2 && p[0] <= n.x + n.w + 1.2 && p[1] >= n.y - 1.2 && p[1] <= n.y + n.h + 1.2)

// 12.3 at 166 mm as row 119 rendered it (T/rel137-fx4/fx4-shared-run.test.ts:39-47): core -> nvr and vms -> ops meet
// end to end at (101.33, 147.64); both touching pieces are interior verticals.
const ROW119_BOXES = [box("core", 42.67, 95.25, 53.33, 19.05), box("vms", 42.67, 138.11, 53.33, 19.05), box("nvr", 106.67, 138.11, 53.33, 19.05), box("ops", 106.67, 180.97, 53.33, 19.05)]
const ROW119: Pt[][] = [
  [[96, 107.95], [101.33, 107.95], [101.33, 147.64], [106.67, 147.64]],
  [[96, 147.64], [101.33, 147.64], [101.33, 190.5], [106.67, 190.5]],
]
const ROW119_ENDS = [["core", "nvr"], ["vms", "ops"]] as const

describe("row 74 separateSharedRuns (synthetic, F-LN1..F-LN3)", () => {
  test("F-LN1: the row 119 pair is separated by one 1.2 mm move, conflicts unchanged, deterministic", () => {
    const onNode = onNodeOf(ROW119_BOXES)
    expect(sharedRuns(ROW119, ROW119_ENDS, onNode)).toHaveLength(1)
    const r = separateSharedRuns(ROW119, ROW119_ENDS, ROW119_BOXES, 170, [false, false])
    expect(r.moved).toBe(1)
    expect(sharedRuns(r.paths, ROW119_ENDS, onNode)).toHaveLength(0)
    expect(edgeConflicts(r.paths)).toEqual(edgeConflicts(ROW119))
    // edge 0 keeps its route; edge 1 (b, tried first) moves its interior vertical (preferred over its first run, which
    // also meets edge 0's last run) by 1.2 mm. Spec DIAG 2.5 expected +1.2 (x 102.53), but that lays edge 1's first run
    // 1.2 mm along edge 0's last run (a collinear run, refused by the acceptance rule), so -1.2 (x 100.13) is taken.
    expect(r.paths[0]).toEqual(ROW119[0])
    expect(r.paths[1]).toEqual([[96, 147.64], [100.13, 147.64], [100.13, 190.5], [106.67, 190.5]])
    expect(JSON.stringify(separateSharedRuns(ROW119, ROW119_ENDS, ROW119_BOXES, 170, [false, false]))).toBe(JSON.stringify(r))
  })

  test("F-LN1b: a skipped (styled, glued, via) or curved edge is never moved; the other edge of the pair is", () => {
    const r = separateSharedRuns(ROW119, ROW119_ENDS, ROW119_BOXES, 170, [false, true])
    expect(r.moved).toBe(1)
    expect(r.paths[1]).toEqual(ROW119[1])
    expect(r.paths[0]).not.toEqual(ROW119[0])
    // both kept: nothing moves, the input comes back as it is
    const k = separateSharedRuns(ROW119, ROW119_ENDS, ROW119_BOXES, 170, [true, true])
    expect(k.moved).toBe(0)
    expect(k.paths).toBe(ROW119)
    // a curved route is not a line: no pair, input as it is
    const c = separateSharedRuns(ROW119, ROW119_ENDS, ROW119_BOXES, 170, [false, false], [false, true])
    expect(c.moved).toBe(0)
    expect(c.paths).toBe(ROW119)
  })

  test("F-LN2: a pair with no movable piece (end segments, no interior neighbour) stays; the input comes back as it is", () => {
    const P: Pt[][] = [
      [[0, 5], [20, 5], [20, 30]],
      [[40, 5], [20.3, 5], [20.3, -20]],
    ]
    const ends = [["a", "b"], ["c", "d"]] as const
    expect(sharedRuns(P, ends)).toHaveLength(1)
    const r = separateSharedRuns(P, ends, [], 60, [false, false])
    expect(r.moved).toBe(0)
    expect(r.paths).toBe(P)
  })

  test("F-LN2b: touching end segments with an interior neighbour: the neighbour moves, the node ends stay", () => {
    // as 17.1 edges 7 and 9: two first runs meet end to end in a column gap, then turn opposite ways
    const P: Pt[][] = [
      [[0, 10], [10, 10], [10, 0], [30, 0]],
      [[20, 10], [10.3, 10], [10.3, 30], [0, 30]],
    ]
    const ends = [["a", "b"], ["c", "d"]] as const
    expect(sharedRuns(P, ends)).toHaveLength(1)
    const r = separateSharedRuns(P, ends, [], 60, [false, false])
    expect(r.moved).toBe(1)
    expect(sharedRuns(r.paths, ends)).toHaveLength(0)
    expect(r.paths[0]).toEqual(P[0])
    expect(r.paths[1]).toEqual([[20, 10], [11.5, 10], [11.5, 30], [0, 30]])
    expect(r.paths[1][0]).toEqual(P[1][0]) // node ends unchanged
    expect(r.paths[1][3]).toEqual(P[1][3])
  })

  test("F-LN2c: an end segment into the arrowhead keeps its head run (min(own, 4.2 mm)); a pair it blocks stays", () => {
    // edge b enters its node at x 0 with a 4.5 mm last run that ends 0.5 mm from edge a's first run (no interior piece
    // of a). Moving b's neighbour -1.2 / -2.4 leaves 3.3 / 2.1 mm before the head (refused); +1.2 / +2.4 overlap a by
    // 0.7 mm (still shared) / 1.9 mm (collinear). Nothing moves.
    const P: Pt[][] = [
      [[15, 40], [5, 40], [5, 20]],
      [[-10, 20], [4.5, 20], [4.5, 40.1], [0, 40.1]],
    ]
    const ends = [["a", "b"], ["c", "d"]] as const
    expect(sharedRuns(P, ends)).toHaveLength(1)
    const r = separateSharedRuns(P, ends, [], 60, [false, false])
    expect(r.moved).toBe(0)
    expect(r.paths).toBe(P)
  })

  test("F-LN3: a bundle (same start node) is exempt; the input comes back as it is", () => {
    const ends = [["core", "nvr"], ["core", "ops"]] as const
    expect(sharedRuns(ROW119, ends, onNodeOf(ROW119_BOXES))).toHaveLength(0)
    const r = separateSharedRuns(ROW119, ends, ROW119_BOXES, 170, [false, false])
    expect(r.moved).toBe(0)
    expect(r.paths).toBe(ROW119)
  })
})

const FIX = path.join(import.meta.dir, "fixtures")
const corpus = (f: string) => adaptCorpusSpec(f, JSON.parse(readFileSync(path.join(FIX, f), "utf8")) as J, 166)
const F08 = "Gambar 08.1 WAN Multi-Situs Konseptual.json"
const F17 = "Gambar 17.1 Alur Pipeline AI Lokal.json"

describe("row 74 corpus 08.1 and 17.1 at 166 mm (F-LN4..F-LN6, local copies)", () => {
  test("F-LN5: 17.1 goes from two shared runs (1.3.7: 6x7, 7x9) to one, with no crossing or collinear run added", async () => {
    const o = await buildOutcome(corpus(F17), true)
    expect(o.result).toBe("defect")
    const g = lintDiagramGeometry(o.svg!)
    // 7x9 (two first runs meeting in the column gap) is separated. Residual for row 126: 6x7, two last runs into facing
    // nodes on one y (gap 0.57 mm); every 1.2 / 2.4 mm move either leaves a run under 4.2 mm before the arrowhead or lays
    // a collinear run along edge 9. Separating it needs an anchor slot move (spec DIAG 2.2: anchor slots, not this pass).
    expect(g.counts[KIND]).toBe(1)
    expect(g.counts.edgeCross).toBe(0)
    expect(g.counts.edgeCollinear).toBe(0)
    const d = g.defects.filter((x: J) => x.kind === KIND)
    expect(d.map((x: J) => `${x.text} ${String(x.other).split(" @")[0]}`)).toEqual(["konektor 6 konektor 7"])
    // C24: no new REPORT line. 17.1's fit pass is not a lane fit (no laneFix), so no EDGE_LANES note, as in 1.3.7.
    expect((o.geometry ?? []).filter((x: J) => x.checkId === "EDGE_LANES")).toHaveLength(0)
  })

  test("F-LN4: 08.1 keeps its one shared run (end segments on aligned node anchors); bytes and counts unchanged", async () => {
    const o = await buildOutcome(corpus(F08), true)
    const g = lintDiagramGeometry(o.svg!)
    // Residual for row 126: konektor 6 enters its node from below and konektor 7 leaves the node underneath upward on the
    // same x (133.33): both touching pieces are end segments, and moving either interior neighbour by 1.2 / 2.4 mm adds
    // a crossing or a collinear run. Separating it needs an anchor slot move.
    expect(g.counts[KIND]).toBe(1)
    expect(g.counts.edgeCross).toBe(0)
    expect(g.counts.edgeCollinear).toBe(0)
    expect(o.defects).toEqual(["GEOM_EDGE_ALONG", "GEOM_EDGE_SHARED", "NODE_ORDER"])
  })

  test("F-LN6: two builds give byte-identical SVG (08.1 and 17.1)", async () => {
    for (const f of [F08, F17]) {
      const a = await buildOutcome(corpus(f), true)
      const b = await buildOutcome(corpus(f), true)
      expect(a.svg).toBeDefined()
      expect(b.svg).toBe(a.svg!)
    }
  })
})

// C24 (controller ruling on row 74): the pass has no effect on a figure without a shared pair in its drawn render, a
// REPORT line included. 04.3, 12.3 and 18.1 at 166 mm had a shared run only in a first render that the fit re-routed;
// a first-render note made their reports gain an EDGE_LANES line for routes never drawn. Their check ids and defects
// stay those of 1.3.7 (measured on b14aa8750a with row 74 reverted; SVG bytes also identical, row 74 report).
describe("row 74 C24: no new report line on figures without a drawn shared pair", () => {
  const CASES: Array<[string, string[], string[]]> = [
    ["Gambar 04.3 Contoh Rekaman Ruang Periksa.json", [], ["AUTO_FIT", "EDGE_LANES", "LABEL_MOVED"]],
    ["Gambar 18.1 Topologi Logis L3.json", [], ["AUTO_FIT", "LABEL_LEADER"]],
  ]
  for (const [f, defects, ids] of CASES) {
    test(`${f} at 166 mm: defects and report check ids as 1.3.7`, async () => {
      const o = await buildOutcome(corpus(f), true)
      expect(o.defects).toEqual(defects)
      expect((o.geometry ?? []).map((x: J) => x.checkId)).toEqual(ids)
      expect(lintDiagramGeometry(o.svg!).counts[KIND]).toBe(0)
    })
  }

  test("12.3 at 166 mm (local owner sample): defects and report check ids as 1.3.7", async () => {
    const o = await buildOutcome(sampleSpec(SAMPLES[0], 166), true)
    expect(o.defects).toEqual(["CAPTION_WRAP"])
    expect((o.geometry ?? []).map((x: J) => x.checkId)).toEqual(["AUTO_FIT", "EDGE_LANES", "CAPTION_WRAP", "LABEL_LEADER"])
  })
})
