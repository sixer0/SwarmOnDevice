// Swarm 1.3.7 row 102 (owner decision U5; spec F 14.2): pure-TS geometry of a diagram SVG for the zero-overlap matrix.
// Reads every drawn element with its absolute box (translate groups applied) and its innermost `data-band` group
// (spec F 2.3 step 6: title, drawing, notes, key, source). The reader follows the one row 86 wrote inside
// test/u5-bands/row86-svg-bands.test.ts (not exported there); text boxes are x..x+measure(text, role) by
// y-ascent 0.75 em .. y+descent 0.25 em, as spec F 14.2 prescribes.
import { measure } from "@/lib/studio/engine/chart/core/textfit"
import { LATTICE_Y, pt2mm } from "@/lib/studio/engine/diagram/core/tokens"

export type Box = [number, number, number, number] // x0, y0, x1, y1
export const BANDS = ["title", "notes", "key", "source"] as const
export type Band = (typeof BANDS)[number]

export interface Item {
  tag: string
  band: string | null
  box: Box
  baselines: number[]
  text: string
}

const attrs = (s: string): Record<string, string> => Object.fromEntries([...s.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]))
const num = (v: string | undefined): number => Number(v ?? 0)

function pathBox(d: string): Box {
  const toks = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? []
  let i = 0
  let cmd = "M"
  let x = 0
  let y = 0
  const xs: number[] = []
  const ys: number[] = []
  const n = (): number => Number(toks[i++])
  const push = (px: number, py: number): void => {
    xs.push(px)
    ys.push(py)
  }
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++]
    const rel = cmd === cmd.toLowerCase()
    switch (cmd.toUpperCase()) {
      case "M":
      case "L": {
        const a = n()
        const b = n()
        x = rel ? x + a : a
        y = rel ? y + b : b
        push(x, y)
        break
      }
      case "H":
        x = rel ? x + n() : n()
        push(x, y)
        break
      case "V":
        y = rel ? y + n() : n()
        push(x, y)
        break
      case "C":
      case "Q": {
        const k = cmd.toUpperCase() === "C" ? 3 : 2
        for (let j = 0; j < k; j++) {
          const a = n()
          const b = n()
          push(rel ? x + a : a, rel ? y + b : b)
          if (j === k - 1) {
            x = rel ? x + a : a
            y = rel ? y + b : b
          }
        }
        break
      }
      case "A": {
        n() // rx
        const ry = n()
        i += 3
        const a = n()
        const b = n()
        const x1 = rel ? x + a : a
        const y1 = rel ? y + b : b
        push(Math.min(x, x1), Math.min(y, y1) - ry) // conservative: the bulge is covered by the radius
        push(Math.max(x, x1), Math.max(y, y1) + ry)
        x = x1
        y = y1
        break
      }
      case "Z":
        break
      default:
        i++
    }
  }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
}

const unesc = (t: string): string => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")

function textItem(a: Record<string, string>, inner: string, dx: number, dy: number): Omit<Item, "band" | "tag"> {
  const size = num(a["font-size"])
  const pt = size / pt2mm(1)
  const bold = num(a["font-weight"] ?? "400") >= 600
  const face = /mono/i.test(a["font-family"] ?? "") ? "data" : "struct"
  const trackMm = num(a["letter-spacing"])
  const spans = [...inner.matchAll(/<tspan\b([^>]*)>([\s\S]*?)<\/tspan>/g)]
  const x = num(a.x) + dx
  let y = num(a.y) + dy
  const lines: Array<{ y: number; t: string }> = []
  if (spans.length && spans.some((s) => /\bdy=/.test(s[1]))) {
    for (const s of spans) {
      y += num(attrs(s[1]).dy)
      lines.push({ y, t: s[2].replace(/<[^>]+>/g, "") })
    }
  } else lines.push({ y, t: inner.replace(/<[^>]+>/g, "") })
  const w = Math.max(...lines.map((l) => measure(unesc(l.t), pt, face, { bold, trackMm })))
  const anchor = a["text-anchor"] ?? "start"
  const x0 = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x
  return {
    box: [x0, Math.min(...lines.map((l) => l.y)) - 0.75 * size, x0 + w, Math.max(...lines.map((l) => l.y)) + 0.25 * size],
    baselines: lines.map((l) => l.y),
    text: unesc(lines.map((l) => l.t).join(" ")),
  }
}

/** Every drawn element with its absolute box and its innermost data-band group (null = outside every band group). */
export function readSvg(svg: string): Item[] {
  const out: Item[] = []
  const stack: Array<{ band: string | null; dx: number; dy: number; skip: boolean }> = [{ band: null, dx: 0, dy: 0, skip: false }]
  const re = /<text\b([^>]*)>([\s\S]*?)<\/text>|<(\/?)([a-zA-Z]+)\b([^>]*?)(\/?)>/g
  let defs = 0
  for (let m = re.exec(svg); m; m = re.exec(svg)) {
    const top = stack[stack.length - 1]
    if (m[1] !== undefined) {
      if (defs || top.skip) continue
      const a = attrs(m[1])
      if (!(num(a["font-size"]) > 0)) continue
      out.push({ tag: "text", band: top.band, ...textItem(a, m[2], top.dx, top.dy) })
      continue
    }
    const [closing, tag, raw, self] = [m[3] === "/", m[4], m[5], m[6] === "/"]
    if (["defs", "clipPath", "marker", "pattern", "style"].includes(tag)) {
      if (closing) defs--
      else if (!self) defs++
      continue
    }
    if (tag === "g") {
      if (closing) stack.pop()
      else if (!self) {
        const a = attrs(raw)
        const t = /translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)\s*\)/.exec(a.transform ?? "")
        stack.push({
          band: a["data-band"] ?? top.band,
          dx: top.dx + (t ? Number(t[1]) : 0),
          dy: top.dy + (t ? Number(t[2]) : 0),
          // A scaled group (a library symbol cell) is measured by its parent's box: in a node it lies inside the node
          // rect; in the key band it is a key sample, whose cell box is pushed by `keySampleBoxes` below.
          skip: top.skip || /scale\(/.test(a.transform ?? ""),
        })
        if (/scale\(/.test(a.transform ?? "") && !top.skip) {
          const s = /scale\(\s*(-?[\d.]+)/.exec(a.transform ?? "")
          const k = s ? Number(s[1]) : 1
          // Library cells are 24 x 24 user units (row 84 note: "a 24 mm cell scaled to 3 mm").
          const x0 = top.dx + (t ? Number(t[1]) : 0)
          const y0 = top.dy + (t ? Number(t[2]) : 0)
          out.push({ tag: "symbol", band: a["data-band"] ?? top.band, box: [x0, y0, x0 + 24 * k, y0 + 24 * k], baselines: [], text: "" })
        }
      }
      continue
    }
    if (closing || defs || top.skip || tag === "svg" || tag === "tspan" || tag === "title") continue
    const a = attrs(raw)
    let box: Box | null = null
    if (tag === "rect") box = [num(a.x), num(a.y), num(a.x) + num(a.width), num(a.y) + num(a.height)]
    else if (tag === "line") box = [Math.min(num(a.x1), num(a.x2)), Math.min(num(a.y1), num(a.y2)), Math.max(num(a.x1), num(a.x2)), Math.max(num(a.y1), num(a.y2))]
    else if (tag === "circle") box = [num(a.cx) - num(a.r), num(a.cy) - num(a.r), num(a.cx) + num(a.r), num(a.cy) + num(a.r)]
    else if (tag === "ellipse") box = [num(a.cx) - num(a.rx), num(a.cy) - num(a.ry), num(a.cx) + num(a.rx), num(a.cy) + num(a.ry)]
    else if (tag === "path" && a.d) box = pathBox(a.d)
    else if ((tag === "polyline" || tag === "polygon") && a.points) {
      const p = a.points.trim().split(/[\s,]+/).map(Number)
      const xs = p.filter((_, k) => k % 2 === 0)
      const ys = p.filter((_, k) => k % 2 === 1)
      box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
    }
    if (!box) continue
    out.push({ tag, band: top.band, box: [box[0] + top.dx, box[1] + top.dy, box[2] + top.dx, box[3] + top.dy], baselines: [], text: "" })
  }
  return out
}

export const union = (bs: Box[]): Box => [Math.min(...bs.map((b) => b[0])), Math.min(...bs.map((b) => b[1])), Math.max(...bs.map((b) => b[2])), Math.max(...bs.map((b) => b[3]))]
/** Intersection area of two boxes in mm2 (0 = they do not overlap; touching edges count as 0). */
export const area = (a: Box, b: Box): number => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
/** The data-band group names in markup order. */
export const groupsOf = (svg: string): string[] => [...svg.matchAll(/<g data-band="(\w+)"/g)].map((m) => m[1])
/** Sorted word multiset (separators dropped). */
export const words = (t: string): string[] => t.split(/\s+/).filter((w) => w && w !== "·" && w !== "|").sort()
/** True when every word of `want` (with multiplicity) is in `have`. */
export function containsWords(have: readonly string[], want: readonly string[]): boolean {
  const pool = new Map<string, number>()
  for (const w of have) pool.set(w, (pool.get(w) ?? 0) + 1)
  for (const w of want) {
    const n = pool.get(w) ?? 0
    if (n === 0) return false
    pool.set(w, n - 1)
  }
  return true
}

export interface BandBox {
  box: Box
  /** The band's reserved lattice rows (baseline 0.8 row down, as row 86 measures them). */
  rows: Box
  baselines: number[]
  text: string
  items: Item[]
}

export interface Geometry {
  items: Item[]
  drawing: Box
  band: Partial<Record<Band, BandBox>>
  /** Elements drawn outside every data-band group (only the paper rect is allowed there). */
  loose: Item[]
}

export function geometry(svg: string, W: number): Geometry {
  const items = readSvg(svg)
  const drawn = items.filter((i) => i.band === "drawing")
  const drawing: Box = drawn.length ? union(drawn.map((i) => i.box)) : [0, 0, 0, 0]
  const band: Geometry["band"] = {}
  for (const k of BANDS) {
    const its = items.filter((i) => i.band === k)
    if (!its.length) continue
    const baselines = [...new Set(its.flatMap((i) => i.baselines.map((b) => Math.round(b * 1000) / 1000)))].sort((a, b) => a - b)
    const rows: Box = baselines.length ? [0, baselines[0] - 0.8 * LATTICE_Y, W, baselines[baselines.length - 1] + 0.2 * LATTICE_Y] : union(its.map((i) => i.box))
    band[k] = { box: union(its.map((i) => i.box)), rows, baselines, text: its.filter((i) => i.tag === "text").map((i) => i.text).join(" "), items: its }
  }
  return { items, drawing, band, loose: items.filter((i) => i.band === null) }
}

/** One overlap verdict per band: intersection area with the drawing (mm2) and the vertical clearance (mm, >= 0 = clear). */
export interface OverlapVerdict {
  band: Band
  areaMm2: number
  clearanceMm: number
}

export function overlapVerdicts(g: Geometry): OverlapVerdict[] {
  const out: OverlapVerdict[] = []
  for (const k of BANDS) {
    const b = g.band[k]
    if (!b) continue
    const clearance = k === "title" ? g.drawing[1] - b.box[3] : b.box[1] - g.drawing[3]
    out.push({ band: k, areaMm2: area(b.box, g.drawing), clearanceMm: clearance })
  }
  return out
}
