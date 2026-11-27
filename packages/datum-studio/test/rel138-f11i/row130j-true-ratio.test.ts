// Swarm 1.3.8 row 130j (owner U30 "True ratio (1:83)", F126-3): a scaleplan placed on a framed sheet at a scale other
// than 1.0 (D1-c) prints the TRUE ratio of the drawing as placed in the title block SKALA cell, 1:round(D / scale), and
// the SCALE_RATIO_DROPPED notice says the printed ratio was corrected. Scale 1.0, another family and a non-ratio author
// value are unchanged. The scale bar inside the figure stays as built (true).
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { useStudioEnv } from "../ported/_env"
useStudioEnv()
const V = path.resolve(import.meta.dir, "..", "..", "vendor", "src", "lib", "studio")
const D = path.join(V, "engine", "diagram")
const { buildDiagramSvg } = await import(path.join(D, "build", "index.ts"))
const { sheetScaleRatioNotice } = await import(path.join(D, "sheet", "frame.ts"))
const { framedSheetSvg } = await import(path.join(V, "services", "render", "standalone.ts"))

type J = Record<string, any>
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const FX = path.resolve(import.meta.dir, "..", "rel138-f11b", "fixtures")
const fx = (name: string): J => JSON.parse(readFileSync(path.join(FX, `${name}.json`), "utf8"))
const TB = (skala?: string): J => ({
  judul: "Denah ruang data", nomor: "A-01", revisi: "A", tanggal: "2026-11-25", ...(skala === undefined ? {} : { skala }),
  pembuat: "Studio", pemeriksa: "Penyusun", klasifikasi: "INTERNAL",
})
const skalaOf = (f: J): J => f.titleBlock.blockCells.find((c: J) => c.field === "skala")
const ratioNotice = (f: J): J[] => f.notices.filter((n: J) => n.code === "SCALE_RATIO_DROPPED")
const barMm = (svg: string): number => {
  const r = [...svg.matchAll(/<rect x="([\d.]+)"[^>]*\swidth="([\d.]+)"[^>]*data-scale-bar="(\d)"/g)]
  return Number(r[2]![1]) + Number(r[2]![2]) - Number(r[0]![1])
}

function sheetOf(name: string, size: "A3" | "A1", skala: string | undefined, width = 166, extra: J = {}) {
  const sheet = { size, titleBlock: TB(skala), ...extra }
  const s: J = { ...clone(fx(name)), width_mm: width, sheet }
  const fig = buildDiagramSvg(s, { release: false })
  return { fig, f: framedSheetSvg(sheet, fig, { meta: { number: "9.3" }, family: String(s.family) }) }
}

describe("1. enlarged to the text floor (D1-c): the title block prints the true ratio", () => {
  test("A3, author 1:100, scale ~1.20 -> SKALA 1:83; notice says corrected from 1:100 to 1:83", () => {
    const { fig, f } = sheetOf("dg_scaleplan", "A3", "1:100")
    expect(f.placement.scale).toBeGreaterThan(1.19)
    expect(f.placement.scale).toBeLessThan(1.21)
    expect(skalaOf(f).value).toBe(`1:${Math.round(100 / f.placement.scale)}`)
    expect(skalaOf(f).value).toBe("1:83")
    expect(f.svg).toContain(`data-field="skala">1:83</text>`)
    expect(f.svg).not.toContain(`data-field="skala">1:100</text>`)
    const n = ratioNotice(f)
    expect(n.length).toBe(1)
    expect(n[0].message).toContain("dikoreksi dari 1:100 ke skala benar 1:83")
    // the scale bar is the figure's own, placed unchanged: bar mm x scale / metres gives the same true ratio
    expect(f.svg).toContain(fig.svg.match(/<rect [^>]*data-scale-bar="0"\/>/)![0])
  })
  test("A1, author 1:100, scale ~1.68 -> SKALA 1:round(100 / scale)", () => {
    const { f } = sheetOf("dg_scaleplan", "A1", "1:100")
    expect(f.placement.scale).toBeGreaterThan(1.6)
    expect(skalaOf(f).value).toBe(`1:${Math.round(100 / f.placement.scale)}`)
    expect(skalaOf(f).value).toBe("1:59")
  })
  test("A1 site plan shrunk inside its own build (f < 1): the bar decides, not the author's (wrong) 1:400 (F126-3)", () => {
    const { fig, f } = sheetOf("dg_scaleplan_site", "A1", "1:400", 128)
    // the figure as built: 3 segments of 5 m over the bar length -> 1:(15000 / bar mm)
    const built = 15000 / barMm(fig.svg)
    expect(built).toBeGreaterThan(330)
    expect(built).toBeLessThan(336)
    const want = Math.round(built / f.placement.scale)
    expect(skalaOf(f).value).toBe(`1:${want}`)
    expect(skalaOf(f).value).toBe("1:198") // row 126 measured 1:198 from the PNG bar
    expect(ratioNotice(f)[0].message).toContain("dikoreksi dari 1:400 ke skala benar 1:198")
  })
  test("missing skala: filled with the true ratio (derived from the bar), no SHEET_FIELD_MISSING for skala", () => {
    const { f } = sheetOf("dg_scaleplan", "A3", undefined)
    expect(skalaOf(f).value).toBe("1:83")
    expect(f.notices.some((n: J) => n.code === "SHEET_FIELD_MISSING" && n.field === "skala")).toBe(false)
    expect(ratioNotice(f)[0].message).toContain("dicetak sebagai skala benar 1:83")
  })
  test("author ratio with spaces and thousands grouping is read (\"1 : 100\")", () => {
    expect(skalaOf(sheetOf("dg_scaleplan", "A3", "1 : 100").f).value).toBe("1:83")
  })
})

describe("2. shrunk to fit: the true ratio grows", () => {
  // Stand-in figure: the real plan with its viewBox stretched k times in height (so the sheet must shrink it) and its
  // text raised to `textMm` (so the shrunk text still meets the floor). The bar is read from the figure as built (1:100).
  const stretched = (size: "A3" | "A1", skala: string, k: number, textMm: number) => {
    const sheet = { size, titleBlock: TB(skala) }
    const real = buildDiagramSvg({ ...clone(fx("dg_scaleplan")), width_mm: 166, sheet }, { release: false })
    const svg = real.svg
      .replace(/viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/, (_m: string, a: string, b: string, c: string, d: string) => `viewBox="${a} ${b} ${c} ${Number(d) * k}"`)
      .replace(/font-size="([\d.]+)"/g, () => `font-size="${textMm}"`)
    return framedSheetSvg(sheet, { svg, widthMm: real.widthMm, heightMm: real.heightMm * k }, { meta: { number: "9.3" }, family: "scaleplan" })
  }
  test("A3, author 1:100, scale < 1 -> SKALA 1:round(100 / scale) > 100", () => {
    const f = stretched("A3", "1:100", 3, 6)
    expect(f.placement.scale).toBeLessThan(1)
    expect(skalaOf(f).value).toBe(`1:${Math.round(100 / f.placement.scale)}`)
    expect(Number(skalaOf(f).value.slice(2))).toBeGreaterThan(100)
    expect(ratioNotice(f)[0].message).toContain(`dikoreksi dari 1:100 ke skala benar ${skalaOf(f).value}`)
  })
  test("A1, shrunk under 0.1: the denominator prints grouped with '.' as the plan's own scale text", () => {
    const f = stretched("A1", "1:100", 40, 120)
    expect(f.placement.scale).toBeLessThan(0.1)
    const den = Math.round(100 / f.placement.scale)
    expect(den).toBeGreaterThanOrEqual(1000)
    expect(skalaOf(f).value).toBe(`1:${String(den).replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`)
  })
  test("A3, author 1:1.000 that the bar contradicts (1:100): the bar decides", () => {
    const f = stretched("A3", "1:1.000", 3, 6)
    expect(skalaOf(f).value).toBe(`1:${Math.round(100 / f.placement.scale)}`)
    expect(ratioNotice(f)[0].message).toContain("dikoreksi dari 1:1.000 ke")
  })
})

describe("3. unchanged cases", () => {
  test("scale 1.0: the author's ratio is printed as given and the notice is absent", () => {
    // A figure whose smallest text already meets the A3 floor and fits: scale exactly 1.0.
    const sheet = { size: "A3", titleBlock: TB("1:100") }
    const real = buildDiagramSvg({ ...clone(fx("dg_scaleplan")), width_mm: 166, sheet }, { release: false })
    const svg = real.svg.replace(/font-size="([\d.]+)"/g, (_m: string, v: string) => `font-size="${Math.max(Number(v), 2.5)}"`)
    const f = framedSheetSvg(sheet, { svg, widthMm: real.widthMm, heightMm: real.heightMm }, { meta: { number: "9.3" }, family: "scaleplan" })
    expect(f.placement.scale).toBe(1)
    expect(skalaOf(f).value).toBe("1:100")
    expect(ratioNotice(f).length).toBe(0)
    // agreeing bar at 1.0: byte-identical to the sheet composed without the ratio logic (no family)
    expect(f.svg).toBe(framedSheetSvg(sheet, { svg, widthMm: real.widthMm, heightMm: real.heightMm }, { meta: { number: "9.3" } }).svg)
  })
  test("scale 1.0, bar contradicts the author (plan shrunk in its own build): corrected to the bar's ratio (ruling)", () => {
    // The plan as built is 1:100 (bar); the author says 1:50, i.e. the 1:50 plan was shrunk to half inside its build.
    const sheet = { size: "A3", titleBlock: TB("1:50") }
    const real = buildDiagramSvg({ ...clone(fx("dg_scaleplan")), width_mm: 166, sheet }, { release: false })
    const svg = real.svg.replace(/font-size="([\d.]+)"/g, (_m: string, v: string) => `font-size="${Math.max(Number(v), 2.5)}"`)
    const f = framedSheetSvg(sheet, { svg, widthMm: real.widthMm, heightMm: real.heightMm }, { meta: { number: "9.3" }, family: "scaleplan" })
    expect(f.placement.scale).toBe(1)
    expect(skalaOf(f).value).toBe("1:100")
    const n = ratioNotice(f)
    expect(n.length).toBe(1)
    expect(n[0].message).toContain("diperkecil di dalam gambarnya sendiri")
    expect(n[0].message).toContain("dikoreksi dari 1:50 ke skala benar 1:100")
  })
  test("another family on a scaled sheet keeps the author's skala", () => {
    const sheet = { size: "A3", titleBlock: TB("1:100") }
    const fig = buildDiagramSvg({ ...clone(fx("dg_scaleplan")), width_mm: 166, sheet }, { release: false })
    const f = framedSheetSvg(sheet, fig, { meta: { number: "9.3" }, family: "layered" })
    expect(Math.abs(f.placement.scale - 1)).toBeGreaterThan(1e-9)
    expect(skalaOf(f).value).toBe("1:100")
  })
  test("a non-ratio author value ('tanpa skala') is kept as written; the notice keeps its 1.3.8 text", () => {
    const { f } = sheetOf("dg_scaleplan", "A3", "tanpa skala")
    expect(skalaOf(f).value).toBe("tanpa skala")
    expect(ratioNotice(f)[0].message).toContain("skala utama di blok judul (skala)")
  })
  test("deterministic: same input, same bytes", () => {
    expect(sheetOf("dg_scaleplan", "A3", "1:100").f.svg).toBe(sheetOf("dg_scaleplan", "A3", "1:100").f.svg)
  })
  test("notice helper: without a ratio the message is the F11-I text; with one it names the printed ratio", () => {
    expect(sheetScaleRatioNotice("scaleplan", { scale: 1.2 })!.message).toContain("skala utama di blok judul (skala)")
    expect(sheetScaleRatioNotice("scaleplan", { scale: 1.2 }, { printed: "1:83", author: "1:100" })!.message).toContain("dikoreksi dari 1:100 ke skala benar 1:83")
    expect(sheetScaleRatioNotice("scaleplan", { scale: 1 })).toBeNull()
    expect(sheetScaleRatioNotice("scaleplan", { scale: 1 }, { printed: "1:100", author: "1:50" })!.message).toContain("dikoreksi dari 1:50")
  })
})
