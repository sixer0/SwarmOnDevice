// Swarm 1.3.7 row FX-6 (C75, finding F119-4): the strip under the title block of a framed A3/A1 sheet printed
// English labels (OWNER, TITLE, DWG NO., SHEET ...) in an Indonesian document, with OWNER and SHEET empty.
// The owner's standard (Panduan Diagram Bab 07 §7.4, Gambar 7.1) puts the register block DATUM there:
// `GSP · <nomor gambar>`, `REV <huruf> · <tanggal>`, `LEMBAR n DARI N`, and the classification, seal rule 0.35 mm.
// The stand-alone input fills owner from org.shortName and sheet "1/1"; buildTitleBlock itself still invents nothing.
import { describe, expect, test } from "bun:test"
import { buildSheetFrame, type SheetSize } from "@/lib/studio/engine/diagram/sheet/frame"
import { SHEET_FIELD_MISSING, buildTitleBlock } from "@/lib/studio/engine/diagram/sheet/title-block"
import { sheetTitleInput } from "@/lib/studio/engine/diagram/sheet/title-input"

const TB = { judul: "Swimlane SOP alarm", skala: "tanpa skala", pembuat: "Studio", pemeriksa: "Penyusun" }
const DOC = { rev: "A", issueDate: "2026-11-24", classification: "INTERNAL", tier: "NOTA" }

const strip = (svg: string) =>
  [...svg.matchAll(/<text [^>]*fill="([^"]+)"[^>]*data-tb="(strip-[a-z]+)" data-field="([^"]+)">([^<]*)<\/text>/g)].map((m) => ({
    fill: m[1]!,
    role: m[2]!,
    field: m[3]!,
    text: m[4]!,
  }))

for (const size of ["A3", "A1"] as SheetSize[]) {
  describe(`FX-6 ${size}: register strip per Bab 07 §7.4`, () => {
    const input = sheetTitleInput("A-119", DOC)
    const tb = buildTitleBlock(buildSheetFrame(size), { titleBlock: TB, meta: input.meta, tier: input.tier })
    const runs = strip(tb.svg)

    // 1.3.8 row 106 (H138-15, Bab 07 l.109): the ISO issue date prints in the Tabel 7.3 form 24-XI-2026.
    test("reads GSP · A-119 | REV A · 24-XI-2026 | LEMBAR 1 DARI 1 | INTERNAL, in that order", () => {
      expect(runs.map((r) => r.text)).toEqual(["GSP", "·", "A-119", "REV", "A", "·", "24-XI-2026", "LEMBAR", "1 DARI 1", "INTERNAL"])
    })

    test("no English strip label is printed anywhere on the sheet chrome", () => {
      expect(tb.svg).not.toMatch(/>(OWNER|TITLE|DWG NO\.|SHEET|SCALE|CLASS)</)
    })

    test("owner and sheet have their fallbacks: no SHEET_FIELD_MISSING for them", () => {
      expect(tb.notices.filter((n) => n.field === "owner" || n.field === "sheet")).toEqual([])
      expect(tb.stripCells.find((c) => c.field === "owner")).toMatchObject({ value: "GSP", source: "document" })
      expect(tb.stripCells.find((c) => c.field === "sheet")).toMatchObject({ value: "1 DARI 1", source: "document" })
    })

    test("seal rule 0.35 mm on top of the strip and the classification in seal colour", () => {
      expect(tb.svg).toContain(`stroke="#6E1420" stroke-width="0.35"`)
      expect(runs.find((r) => r.field === "klasifikasi")!.fill).toBe("#6E1420")
    })

    test("register runs stay left of the classification and inside the strip", () => {
      const kelas = tb.stripCells.find((c) => c.field === "klasifikasi")!
      for (const c of tb.stripCells.filter((c) => c.field !== "klasifikasi")) expect(c.rect.x + c.rect.width).toBeLessThanOrEqual(kelas.rect.x + 1e-9)
      for (const c of tb.stripCells) expect(c.rect.y).toBeCloseTo(tb.strip.y, 9)
    })

    test("the block uses the Tabel 7.3 field name TANGGAL TERBIT", () => {
      expect(tb.svg).toContain(">TANGGAL TERBIT<")
    })
  })
}

describe("FX-6: buildTitleBlock still invents nothing without the stand-alone input", () => {
  test("no owner and no sheet in the meta: blank, notices raised, no stand-in text", () => {
    const tb = buildTitleBlock(buildSheetFrame("A3"), { titleBlock: TB, meta: { number: "A-119" } })
    const n = tb.notices.filter((x) => x.field === "owner" || x.field === "sheet")
    expect(n.map((x) => [x.code, x.field, x.level])).toEqual([
      [SHEET_FIELD_MISSING, "owner", "notice"],
      [SHEET_FIELD_MISSING, "sheet", "notice"],
    ])
    expect(n[0]!.message).toContain("pemilik sah")
    expect(n[1]!.message).toContain("lembar")
    expect(strip(tb.svg).map((r) => r.text)).toEqual(["A-119", "REV", "LEMBAR"])
  })

  test("a sheet number that is not n/N prints as given", () => {
    const tb = buildTitleBlock(buildSheetFrame("A3"), { titleBlock: TB, meta: { owner: "GSP", number: "A-119", sheet: "G.3" } })
    expect(tb.stripCells.find((c) => c.field === "sheet")!.value).toBe("G.3")
  })

  test("the strip height and the bottom reserve are unchanged (11 mm on A3), so the drawing area does not move", () => {
    const tb = buildTitleBlock(buildSheetFrame("A3"), { titleBlock: TB, meta: sheetTitleInput("A-119", DOC).meta })
    expect(tb.strip.height).toBeCloseTo(11, 9)
  })
})
