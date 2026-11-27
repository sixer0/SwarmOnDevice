// Swarm 1.3.8 row 107 (H138-15, U28 question 2; spec DIAG 3.3; Bab 07 Tabel 7.3 rows 115, 117, 120): the framed
// sheet's title block gains PENYETUJU, STATUS and DOKUMEN INDUK, always printed after the catalogue rows (C23: KERTAS
// plus 11 rows), the value from the spec, or for `induk` the document's docNumber via title-input `parentNumber`, else a
// blank value cell and a notice at every tier (D-4). The four Tabel 7.3 fields without a data source stay out.
import { describe, expect, test } from "bun:test"
import { buildSheetFrame, type SheetSize } from "@/lib/studio/engine/diagram/sheet/frame"
import { SHEET_FIELD_MISSING, TITLE_FIELD_KEYS, buildTitleBlock } from "@/lib/studio/engine/diagram/sheet/title-block"
import { sheetTitleInput } from "@/lib/studio/engine/diagram/sheet/title-input"
import type { DiagramFramedSheetTitleBlock } from "@/lib/studio/contract"

const BASE: DiagramFramedSheetTitleBlock = {
  judul: "Denah situs",
  nomor: "GSP-UJI-110",
  revisi: "A",
  tanggal: "2026-11-25",
  skala: "tanpa skala",
  pembuat: "Tim Desain",
  pemeriksa: "Penelaah",
  klasifikasi: "BIASA",
}
const META = { owner: "GSP", sheet: "1/1" }
const ADDED = ["penyetuju", "status", "induk"] as const
const LABEL = { penyetuju: "PENYETUJU", status: "STATUS", induk: "DOKUMEN INDUK" }
const blockText = (svg: string, role: string, field: string) =>
  [...svg.matchAll(new RegExp(`data-tb="${role}" data-field="${field}">([^<]*)<`, "g"))].map((m) => m[1])

for (const size of ["A3", "A1"] as SheetSize[]) {
  describe(`row 107 ${size}: the three fields print when given`, () => {
    const sheet = buildSheetFrame(size)
    const given = { ...BASE, penyetuju: "Manajer Proyek", status: "IFC · A1", induk: "GSP-UJI-100" }
    const tb = buildTitleBlock(sheet, { titleBlock: given, meta: META, tier: "TERBIT" })
    const plain = buildTitleBlock(sheet, { titleBlock: BASE, meta: META, tier: "TERBIT" })

    test("label and value of each, after the catalogue rows, in TITLE_FIELD_KEYS order", () => {
      expect(tb.blockCells.map((c) => c.field)).toEqual(["kertas", ...TITLE_FIELD_KEYS])
      for (const k of ADDED) {
        expect(blockText(tb.svg, "block-label", k)).toEqual([LABEL[k]])
        expect(blockText(tb.svg, "block-value", k)).toEqual([given[k].replace(/&/g, "&amp;")])
        expect(tb.blockCells.find((c) => c.field === k)).toMatchObject({ value: given[k], source: "spec" })
      }
      expect(tb.notices).toEqual([])
    })

    test("12 rows at one pitch (2.4 x value size); given or blank, same size; no overrun", () => {
      const pitch = 2.4 * (size === "A3" ? 2.5 : 3.5)
      expect(tb.block.height).toBeCloseTo(12 * pitch, 9)
      expect(plain.block.height).toBeCloseTo(12 * pitch, 9)
      expect(tb.reserveBottomMm).toBeCloseTo(plain.reserveBottomMm, 9)
      expect(tb.block.y + tb.block.height).toBeCloseTo(tb.strip.y, 9)
      expect(tb.block.y).toBeGreaterThan(sheet.frame.y)
      for (const c of tb.blockCells) expect(c.rect.y + c.rect.height).toBeLessThanOrEqual(tb.strip.y + 1e-9)
      const framed = buildSheetFrame(size, { reserveBottomMm: tb.reserveBottomMm })
      expect(framed.drawingArea.y + framed.drawingArea.height).toBeLessThan(tb.block.y)
    })
  })

  describe(`row 107 ${size}: absent, the rows print blank`, () => {
    const sheet = buildSheetFrame(size)
    const tb = buildTitleBlock(sheet, { titleBlock: BASE, meta: META, tier: "TERBIT" })

    test("KERTAS + 11 rows: label printed, value cell blank, no stand-in text", () => {
      expect(tb.blockCells.map((c) => c.field)).toEqual(["kertas", ...TITLE_FIELD_KEYS])
      for (const k of ADDED) {
        expect(blockText(tb.svg, "block-label", k)).toEqual([LABEL[k]])
        expect(blockText(tb.svg, "block-value", k)).toEqual([])
        expect(tb.blockCells.find((c) => c.field === k)).toMatchObject({ value: "", source: "missing" })
      }
      expect(tb.svg).not.toMatch(/>(-|TBD|n\/a)</)
    })

    test("whitespace-only values count as missing: same bytes as no value", () => {
      const blank = buildTitleBlock(sheet, { titleBlock: { ...BASE, penyetuju: "  ", status: "", induk: " " }, meta: META, tier: "TERBIT" })
      expect(blank.svg).toBe(tb.svg)
      expect(blank.reserveBottomMm).toBe(tb.reserveBottomMm)
    })

    test("three notices, `notice` level even at TERBIT and SERAH (D-4), in row order", () => {
      for (const tier of ["NOTA", "TERBIT", "SERAH"] as const) {
        const n = buildTitleBlock(sheet, { titleBlock: BASE, meta: META, tier }).notices
        expect(n.map((x) => [x.code, x.field, x.level, x.pointer])).toEqual(
          ADDED.map((k) => [SHEET_FIELD_MISSING, k, "notice", `/sheet/titleBlock/${k}`]),
        )
      }
    })
  })
}

describe("row 107: sources and template lists", () => {
  const sheet = buildSheetFrame("A3")

  test("only one of the three given: all three rows, the other two blank", () => {
    const tb = buildTitleBlock(sheet, { titleBlock: { ...BASE, status: "IFC · A1" }, meta: META })
    expect(tb.blockCells.slice(-3).map((c) => [c.field, c.value])).toEqual([["penyetuju", ""], ["status", "IFC · A1"], ["induk", ""]])
    expect(tb.notices.map((n) => n.field)).toEqual(["penyetuju", "induk"])
  })

  test("induk falls back to the document docNumber (title-input parentNumber); the spec wins over it", () => {
    const { meta } = sheetTitleInput("2.1", { docNumber: "ARSIP-001", rev: "B" })
    expect(meta.parentNumber).toBe("ARSIP-001")
    const fromDoc = buildTitleBlock(sheet, { titleBlock: BASE, meta })
    expect(fromDoc.blockCells.find((c) => c.field === "induk")).toMatchObject({ value: "ARSIP-001", source: "document" })
    expect(blockText(fromDoc.svg, "block-value", "induk")).toEqual(["ARSIP-001"])
    const fromSpec = buildTitleBlock(sheet, { titleBlock: { ...BASE, induk: "GSP-INDUK-9" }, meta })
    expect(fromSpec.blockCells.find((c) => c.field === "induk")).toMatchObject({ value: "GSP-INDUK-9", source: "spec" })
  })

  test("penyetuju and status have no document source; pembuat takes no author fallback (D-5)", () => {
    const { meta } = sheetTitleInput("2.1", { docNumber: "ARSIP-001", author: "Budi" })
    const tb = buildTitleBlock(sheet, { titleBlock: { judul: "Denah" }, meta })
    const by = Object.fromEntries(tb.blockCells.map((c) => [c.field, c.value]))
    expect(by.penyetuju).toBe("")
    expect(by.status).toBe("")
    expect(by.pembuat).toBe("")
  })

  test("a template list that names an added key prints it in its list position (once), still a notice", () => {
    const tb = buildTitleBlock(sheet, { titleBlock: { judul: "Denah" }, fields: ["status dokumen", "judul satu kalimat"], tier: "SERAH" })
    expect(tb.blockCells.map((c) => c.field)).toEqual(["kertas", "status", "judul", "penyetuju", "induk"])
    expect(tb.blockCells.find((c) => c.field === "status")).toMatchObject({ value: "", source: "missing" })
    expect(blockText(tb.svg, "block-label", "status")).toEqual(["STATUS"])
    expect(tb.notices.find((n) => n.field === "status")?.level).toBe("notice")
  })

  test("the four fields without a data source are not added (O-D2)", () => {
    expect(TITLE_FIELD_KEYS).toHaveLength(11)
    const tb = buildTitleBlock(sheet, { titleBlock: { ...BASE, penyetuju: "A", status: "B", induk: "C" }, meta: META })
    expect(tb.svg).not.toMatch(/JENIS DOKUMEN|KLIEN|PERSETUJUAN KLIEN|JUDUL TAMBAHAN/)
  })

  test("deterministic", () => {
    const input = { titleBlock: { ...BASE, penyetuju: "Manajer", induk: "X-1" }, meta: META }
    expect(buildTitleBlock(sheet, input).svg).toBe(buildTitleBlock(sheet, input).svg)
  })
})
