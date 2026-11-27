// Swarm 1.3.8 row 64 (F11-A 4.2 rule 5, 4.4-4.6; B-19): the sequence fragment render. Full builds of the two fixtures
// at 128 and 166 mm: one frame per fragment (four hairline sides), a pentagon tag with the operator, `[guard]` on the
// header row, a dashed separator per split with its `[guard]`; numbers 01..n when `number_messages` is on; replies
// keep their `dash` / `arrow_end`; lint zero; deterministic bytes; preview height = build height; bad input refused
// DATUM-44/45/46 and P1-fragments by the build.
//
// dg_sequence_frag_nested is shortened to 9 messages (decision C27: the spec's 10-message draft measures 247.65 mm at
// 166 mm, over the 247 mm text block); it keeps a loop holding a two-operand alt, then an opt.
// dg_sequence_frag_rag has 9 messages (spec_6 has 8): the `[ditolak]` operand needs a message of its own.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { useStudioEnv } from "../ported/_env"
import type { StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"
useStudioEnv()
const STUDIO = "../../vendor/src/lib/studio"
const { buildDiagramSvg } = await import(`${STUDIO}/engine/diagram/build`)
const { lintDiagramGeometry } = await import(`${STUDIO}/engine/diagram/fit/lint`)
const { estimate } = await import(`${STUDIO}/engine/diagram/core/estimate`)
const { DIAGRAM_LAYOUTS } = await import(`${STUDIO}/contract/dispatch`)

type J = Record<string, any>
const fx = (name: string): StudioDiagramV1 => JSON.parse(readFileSync(join(import.meta.dir, "fixtures", `${name}.json`), "utf8"))
const at = (s: StudioDiagramV1, w: number) => ({ ...structuredClone(s), width_mm: w }) as StudioDiagramV1
const build = (s: StudioDiagramV1) => buildDiagramSvg(structuredClone(s), { release: true })
const sheetH = (svg: string) => Number(/viewBox="0 0 [\d.]+ ([\d.]+)"/.exec(svg)![1])

const NAMES = ["dg_sequence_frag_rag", "dg_sequence_frag_nested"] as const
const WIDTHS = [128, 166] as const

/** Unmarked solid hairlines (frame sides) as [x1, y1, x2, y2]. */
const hairlines = (svg: string) =>
  [...svg.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" fill="none" stroke="#[0-9A-F]+" stroke-width="0.2"\/>/g)].map((m) => m.slice(1, 5).map(Number))
const dashedSeparators = (svg: string, x0: number, x1: number) =>
  [...svg.matchAll(/<line x1="([\d.]+)" y1="([\d.]+)" x2="([\d.]+)" y2="([\d.]+)" [^>]*stroke-dasharray="3.2,1.6"\/>/g)]
    .map((m) => m.slice(1, 5).map(Number))
    .filter(([a, y1, b, y2]) => y1 === y2 && Math.abs(Math.min(a, b) - x0) < 0.02 && Math.abs(Math.max(a, b) - x1) < 0.02)
const texts = (svg: string) => [...svg.matchAll(/<text [^>]*>([^<]*)<\/text>/g)].map((m) => m[1])

describe("row 64: full builds of the two fixtures", () => {
  for (const name of NAMES)
    for (const w of WIDTHS) {
      test(`${name} @${w}: frames, tags, guards, separators; lint zero`, () => {
        const s = at(fx(name), w)
        const r = build(s)
        const frags = s.fragments!
        // one pentagon tag per fragment, operator in its order (outer first, then spec order)
        const tags = [...r.svg.matchAll(/<path d="M ([\d.]+) ([\d.]+) L ([\d.]+) [^"]+" [^>]*data-fragment="(alt|opt|loop|par)"\/>/g)]
        expect(tags.map((m) => m[4]).sort()).toEqual(frags.map((f) => f.op).sort())
        const t = texts(r.svg)
        for (const f of frags) {
          expect(t).toContain(f.op)
          if (f.guard) expect(t).toContain(`[${f.guard}]`)
          for (const sp of f.splits ?? []) if (sp.guard) expect(t).toContain(`[${sp.guard}]`)
        }
        // each tag sits on the top-left corner of a closed four-side frame; one dashed separator per split across it
        const lines = hairlines(r.svg)
        for (const m of tags) {
          const x = Number(m[1]), y = Number(m[2])
          const top = lines.find(([a, b, c, d]) => a === x && b === y && d === y && c > x)
          if (!top) throw new Error(`no frame top at ${x}, ${y}`)
          const x1 = top[2]
          const right = lines.find(([a, b, c]) => a === x1 && c === x1 && b === y)!
          const y1 = right[3]
          expect(lines.some(([a, b, c, d]) => a === x1 && b === y1 && c === x && d === y1)).toBe(true)
          expect(lines.some(([a, b, c, d]) => a === x && b === y1 && c === x && d === y)).toBe(true)
          const f = frags.find((q) => q.op === m[4])!
          const seps = dashedSeparators(r.svg, x, x1).filter(([, sy]) => sy > y && sy < y1)
          expect(seps.length).toBeGreaterThanOrEqual((f.splits ?? []).length)
        }
        // geometry: the delivered SVG has no defect of any kind
        const g = lintDiagramGeometry(r.svg)
        expect(g.defects).toEqual([])
        expect((r.report.geometry ?? []).filter((i: J) => i.status !== "REPORT")).toEqual([])
      })
    }

  test("nested: the alt frame sits inside the loop frame (depth inset), the opt frame below both", () => {
    for (const w of WIDTHS) {
      const svg = build(at(fx("dg_sequence_frag_nested"), w)).svg
      const box = (op: string) => {
        const m = new RegExp(`<path d="M ([\\d.]+) ([\\d.]+) [^"]+" [^>]*data-fragment="${op}"/>`).exec(svg)!
        const x = Number(m[1]), y = Number(m[2])
        const top = hairlines(svg).find(([a, b, , d]) => a === x && b === y && d === y)!
        const right = hairlines(svg).find(([a, b, c]) => a === top[2] && c === top[2] && b === y)!
        return { x0: x, y0: y, x1: top[2], y1: right[3] }
      }
      const loop = box("loop"), alt = box("alt"), opt = box("opt")
      expect(alt.x0).toBeGreaterThan(loop.x0)
      expect(alt.y0).toBeGreaterThan(loop.y0)
      expect(alt.y1).toBeLessThan(loop.y1)
      expect(opt.y0).toBeGreaterThan(loop.y1)
    }
  })

  test("rag: numbers 01..09 in order; replies drawn dashed with an open head (dash / arrow_end honoured)", () => {
    for (const w of WIDTHS) {
      const s = at(fx("dg_sequence_frag_rag"), w)
      const svg = build(s).svg
      const t = texts(svg)
      s.edges!.forEach((e, i) => expect(t).toContain(`${String(i + 1).padStart(2, "0")} ${e.label}`))
      const links = [...svg.matchAll(/<path d="[^"]+" ([^>]*)data-mark="link"[^>]*data-index="(\d+)"/g)]
      expect(links.length).toBe(s.edges!.length)
      for (const m of links) {
        const e = s.edges![Number(m[2])] as J
        expect(m[1].includes('stroke-dasharray="3.2,1.6"')).toBe(e.dash === "dashed")
        expect(m[1].includes("arrow-end-open")).toBe(e.arrow_end === "open")
      }
    }
  })

  test("preview height = build height (estimate reads the fragment rows)", () => {
    for (const name of NAMES)
      for (const w of WIDTHS) {
        const s = at(fx(name), w)
        const est = estimate(structuredClone(s), DIAGRAM_LAYOUTS.sequence)
        expect(est.heightMm).toBeCloseTo(sheetH(build(s).svg), 2)
      }
  })

  test("deterministic: two builds give the same SVG bytes", () => {
    for (const name of NAMES) for (const w of WIDTHS) expect(build(at(fx(name), w)).svg).toBe(build(at(fx(name), w)).svg)
  })

  test("without fragments the decoration draws nothing (no tag, no separator)", () => {
    const s = at(fx("dg_sequence_frag_nested"), 166) as J
    delete s.fragments
    const svg = build(s as StudioDiagramV1).svg
    expect(svg).not.toContain("data-fragment")
    expect(texts(svg)).not.toContain("[else]")
  })
})

describe("row 64: bad input is refused by the build", () => {
  const nested = () => at(fx("dg_sequence_frag_nested"), 166) as J
  const refused = (s: J): string => {
    try {
      build(s as StudioDiagramV1)
    } catch (e) {
      const d = (e as { details?: J }).details ?? {}
      return `${String((e as Error).message)} ${JSON.stringify(d)}`
    }
    return "built"
  }
  test("DATUM-44: last before first", () => {
    const s = nested()
    s.fragments = [{ op: "loop", first: 5, last: 3, guard: "x" }]
    expect(refused(s)).toContain("DATUM-44")
  })
  test("DATUM-45: partial overlap", () => {
    const s = nested()
    s.fragments = [{ op: "loop", first: 2, last: 5, guard: "x" }, { op: "opt", first: 4, last: 7, guard: "y" }]
    expect(refused(s)).toContain("DATUM-45")
  })
  test("DATUM-46: alt operand without a guard", () => {
    const s = nested()
    s.fragments = [{ op: "alt", first: 3, last: 5, guard: "data ada", splits: [{ at: 5 }] }]
    expect(refused(s)).toContain("DATUM-46")
  })
  test("P1-fragments: fragments on flow", () => {
    const s = nested()
    s.family = "flow"
    s.nodes = s.nodes.map((n: J, i: number) => ({ ...n, class: { col: i } }))
    expect(refused(s)).toContain("P1-fragments")
  })
})
