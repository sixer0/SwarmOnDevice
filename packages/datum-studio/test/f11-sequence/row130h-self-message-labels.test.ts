// Swarm 1.3.8 row 130h (row 126 visual, F126-1 high and F126-2 medium; both present since 1.3.7; decision C43).
// F126-1: a message from an actor to itself was drawn as a straight arrow two lattice columns to the right, ending on the
// NEXT lifeline (lint 0). It is now a self-loop on its own lifeline (out, down, back), and the spec-aware end check
// `sequenceMessageEndDefects` refuses a message that ends off its target lifeline, so the old drawing cannot pass again.
// F126-2: a label whose knockout band left less than 1 mm of its line at the sender end (rag at 166 mm: 01, 03, 04, 05,
// 09) now sits above its line; labels that leave the sender visible keep their spot and bytes.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { useStudioEnv } from "../ported/_env"
import type { StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"
useStudioEnv()
const STUDIO = "../../vendor/src/lib/studio"
const { buildDiagramSvg } = await import(`${STUDIO}/engine/diagram/build`)
const { lintDiagramGeometry, sequenceMessageEndDefects } = await import(`${STUDIO}/engine/diagram/fit/lint`)
const { sequenceLabelSpot } = await import(`${STUDIO}/engine/diagram/layout-b/sequence`)

const fx = (name: string): StudioDiagramV1 => JSON.parse(readFileSync(join(import.meta.dir, "fixtures", `${name}.json`), "utf8"))
const at = (s: StudioDiagramV1, w: number) => ({ ...structuredClone(s), width_mm: w }) as StudioDiagramV1
const build = (s: StudioDiagramV1) => buildDiagramSvg(structuredClone(s), { release: true })

/** The rag fixture without fragments plus a self-message k3 -> k3 as message 04 (the row 126 probe `selfmsg.ts`). */
function withSelf(): StudioDiagramV1 {
  const s = structuredClone(fx("dg_sequence_frag_rag")) as StudioDiagramV1 & { fragments?: unknown }
  s.edges!.splice(3, 0, { from: "k3", to: "k3", kind: "data", label: "periksa izin" } as never)
  delete s.fragments
  return s
}

type Msg = { i: number; pts: number[][]; label: string; knock: number[] | null }
/** Messages as drawn: path points by data-index, and each label with the knockout rect drawn right before it. */
function messages(svg: string): Msg[] {
  const paths = [...svg.matchAll(/<path d="(M [^"]+)"[^>]*data-mark="link"[^>]*data-index="(\d+)"/g)].map((m) => ({
    i: Number(m[2]),
    pts: m[1].slice(2).split(" L ").map((p) => p.split(" ").map(Number)),
  }))
  const labels = [...svg.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)" fill="#FCFCFB"\/>\s*<text [^>]*>([^<]*)<\/text>/g)].map(
    (m) => ({ knock: [Number(m[1]), Number(m[2]), Number(m[1]) + Number(m[3]), Number(m[2]) + Number(m[4])], label: m[5] }),
  )
  return paths.map((p) => {
    const no = String(p.i + 1).padStart(2, "0")
    const l = labels.find((q) => q.label.startsWith(`${no} `))
    return { ...p, label: l?.label ?? "", knock: l?.knock ?? null }
  })
}
const lifelineX = (svg: string) =>
  [...svg.matchAll(/<line x1="([\d.]+)" y1="[\d.]+" x2="([\d.]+)" y2="[\d.]+"[^>]*stroke-dasharray/g)].filter((m) => m[1] === m[2]).map((m) => Number(m[1]))

describe("row 130h F126-1: a self-message is a loop on its own lifeline", () => {
  for (const w of [128, 166]) {
    test(`self-message at ${w} mm: out, down, back to the sender lifeline; label above the loop; lint zero`, () => {
      const r = build(at(withSelf(), w))
      const self = messages(r.svg).find((m) => m.i === 3)!
      expect(self.pts.length).toBe(4)
      const [a, b, c, d] = self.pts
      expect(d[0]).toBe(a[0]) // back on the sender's lifeline
      expect(b[1]).toBe(a[1])
      expect(c[0]).toBe(b[0])
      expect(d[1]).toBeGreaterThan(a[1])
      expect(lifelineX(r.svg)).toContain(a[0])
      // the loop stays inside half the pitch: it never reaches the next lifeline
      const next = Math.min(...lifelineX(r.svg).filter((x) => x > a[0] + 0.01))
      expect(b[0]).toBeLessThan((a[0] + next) / 2)
      // label above the top run, right of its own lifeline. At 128 mm this rag variant is auto-fitted for actor-head
      // text width (C30, pre-existing; the same 7 first-render defects with and without the self-message), so its label
      // spot is the fit pass's; only the delivered result is checked there.
      expect(self.knock).not.toBeNull()
      expect(self.knock![3]).toBeLessThan(a[1])
      if (w === 166) expect(self.knock![0]).toBeGreaterThan(a[0])
      expect(lintDiagramGeometry(r.svg).score).toBe(0)
    })
  }

  test("the end check flags the 1.3.7 drawing (arrow onto the next lifeline) and a wrong target; passes the loop", () => {
    const lifelines = [{ id: "k3", x: 85.33 }, { id: "k7", x: 106.67 }]
    const edges = [{ from: "k3", to: "k3" }, { from: "k3", to: "k7" }]
    const old = sequenceMessageEndDefects(edges, lifelines, [{ points: [[85.33, 80.96], [106.67, 80.96]] }, { points: [[85.33, 95], [106.67, 95]] }])
    expect(old.map((d: { kind: string; text: string }) => `${d.kind} ${d.text}`)).toEqual(["edgeEndOffNode pesan 1 (k3 -> k3)"])
    const wrong = sequenceMessageEndDefects([{ from: "k3", to: "k7" }], lifelines, [{ points: [[85.33, 80.96], [64, 80.96]] }])
    expect(wrong.length).toBe(1)
    const loop = sequenceMessageEndDefects(edges, lifelines, [
      { points: [[85.33, 80.96], [93.33, 80.96], [93.33, 85.72], [85.33, 85.72]] },
      { points: [[85.33, 95], [106.04, 95]] }, // end trimmed under the head stays within tolerance
    ])
    expect(loop).toEqual([])
  })
})

describe("row 130h F126-2: a label never hides the sender end of its message", () => {
  for (const name of ["dg_sequence_frag_rag", "dg_sequence_frag_nested"])
    for (const w of [128, 166]) {
      test(`${name} at ${w} mm: every sender end shows at least 1 mm of line; first render lint zero`, () => {
        const r = build(at(fx(name), w))
        for (const m of messages(r.svg)) {
          if (!m.knock) continue
          const [[xa, y], [xb]] = [m.pts[0], m.pts[m.pts.length - 1]]
          const onLine = m.knock[1] < y && m.knock[3] > y
          if (!onLine) {
            expect(m.knock[3]).toBeLessThan(y) // lifted: above the line
            continue
          }
          const sender = xa < xb ? m.knock[0] - xa : xa - m.knock[2]
          expect(sender).toBeGreaterThanOrEqual(1.0)
        }
        expect(lintDiagramGeometry(r.svg).score).toBe(0)
      })
    }

  test("rag at 166 mm: labels 01, 03, 04, 05, 09 sit above their lines; 02, 06, 07, 08 keep their spot on the line", () => {
    const ms = messages(build(at(fx("dg_sequence_frag_rag"), 166)).svg)
    const above = ms.filter((m) => m.knock && m.knock[3] < m.pts[0][1]).map((m) => m.i + 1)
    expect(above).toEqual([1, 3, 4, 5, 9])
  })

  test("sequenceLabelSpot keeps the default spot when the sender end is visible", () => {
    const heads = { end: { L: 3.2, W: 2.85 } }
    // 42.67 mm span, a 20 mm label centred: sender shows ~10 mm -> unchanged
    expect(sequenceLabelSpot([[42.67, 50], [85.33, 50]], 64, 20, heads, 166)).toBeNull()
    // the same label pushed back over the sender (default centre left of the tail) -> lifted, centred on the span
    const lifted = sequenceLabelSpot([[42.67, 50], [85.33, 50]], 45, 20, heads, 166)
    expect(lifted).not.toBeNull()
    expect(lifted![0]).toBeCloseTo(64, 5)
    expect(lifted![1]).toBeLessThan(50)
  })
})
