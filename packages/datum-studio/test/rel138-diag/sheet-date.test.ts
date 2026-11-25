// Swarm 1.3.8 row 106 (H138-15; spec DIAG 3.1; Bab 07 Tabel 7.3 l.109 "14-XI-2026", bulan Romawi): the framed
// sheet prints `tanggal` in the DATUM form `DD-<bulan Romawi>-YYYY` through `datumDate`, in both the strip and the
// block, from either source (spec or document metadata). Only a real calendar ISO date is converted; any other text
// prints as given (never rewritten, never guessed). title-input.ts stays raw (SR-10 unchanged).
import { describe, expect, test } from "bun:test"
import { buildSheetFrame } from "@/lib/studio/engine/diagram/sheet/frame"
import { SHEET_FIELD_MISSING, buildTitleBlock } from "@/lib/studio/engine/diagram/sheet/title-block"
import { sheetTitleInput } from "@/lib/studio/engine/diagram/sheet/title-input"

const sheet = buildSheetFrame("A3")
const printed = (tanggal: string | undefined, from: "spec" | "meta" = "spec") => {
  const tb = buildTitleBlock(sheet, {
    titleBlock: { judul: "Denah", ...(from === "spec" && tanggal !== undefined ? { tanggal } : {}) },
    meta: from === "meta" && tanggal !== undefined ? { date: tanggal } : {},
  })
  const block = tb.blockCells.find((c) => c.field === "tanggal")!
  const strip = tb.stripCells.find((c) => c.field === "tanggal")!
  const svgStrip = [...tb.svg.matchAll(/data-tb="strip-value" data-field="tanggal">([^<]*)</g)].map((m) => m[1])
  return { block, strip, svgStrip, notices: tb.notices }
}

describe("row 106: sheet date in the Tabel 7.3 form", () => {
  test.each([
    ["2026-11-24", "24-XI-2026"],
    ["2026-01-01", "01-I-2026"],
    ["2026-12-31", "31-XII-2026"],
    ["2026-08-30", "30-VIII-2026"], // 12 characters: the 10-character cap of Tabel 7.3 is not enforced (spec 3.1)
    ["2026-03-15", "15-III-2026"],
    ["2026-07-04", "04-VII-2026"],
    ["2026-09-09", "09-IX-2026"],
    ["2028-02-29", "29-II-2028"], // leap year
    ["2000-02-29", "29-II-2000"], // divisible by 400
  ])("ISO %s prints as %s in block, strip and SVG", (iso, form) => {
    for (const from of ["spec", "meta"] as const) {
      const r = printed(iso, from)
      expect(r.block.value).toBe(form)
      expect(r.strip.value).toBe(form)
      expect(r.svgStrip).toEqual([form])
      expect(r.block.source).toBe(from === "spec" ? "spec" : "document")
    }
  })

  test("the longest form is 12 characters", () => {
    expect(printed("2026-08-30").block.value.length).toBe(12)
  })

  test.each([
    ["14-XI-2026"], // already in the DATUM form: as given
    ["2026-13-01"], // month 13
    ["2026-00-10"], // month 0
    ["2026-02-30"], // no such day
    ["2027-02-29"], // not a leap year
    ["1900-02-29"], // century, not a leap year
    ["2026-04-31"], // April has 30 days
    ["2026-11-00"], // day 0
    ["2026-1-5"], // not zero-padded ISO
    ["24 November 2026"], // free text
    ["2026-11-24T10:00:00Z"], // timestamp, not a date
  ])("not a real ISO date: %s prints as given, never guessed", (raw) => {
    for (const from of ["spec", "meta"] as const) {
      const r = printed(raw, from)
      expect(r.block.value).toBe(raw)
      expect(r.strip.value).toBe(raw)
    }
  })

  test("empty or missing date stays missing with the notice, as before", () => {
    for (const v of ["", "   ", undefined]) {
      const r = printed(v)
      expect(r.block.value).toBe("")
      expect(r.block.source).toBe("missing")
      expect(r.notices.some((n) => n.code === SHEET_FIELD_MISSING && n.field === "tanggal")).toBe(true)
    }
  })

  test("the spec wins over the document date; each is formatted", () => {
    const tb = buildTitleBlock(sheet, { titleBlock: { judul: "Denah", tanggal: "2026-10-08" }, meta: { date: "2026-11-23" } })
    expect(tb.blockCells.find((c) => c.field === "tanggal")!.value).toBe("08-X-2026")
  })

  test("title-input stays raw; the block formats the stand-alone issue date", () => {
    const input = sheetTitleInput("A-1", { rev: "A", issueDate: "2026-11-24", classification: "INTERNAL", tier: "NOTA" })
    expect(input.meta.date).toBe("2026-11-24")
    const tb = buildTitleBlock(sheet, { titleBlock: { judul: "Denah" }, meta: input.meta, tier: input.tier })
    expect(tb.blockCells.find((c) => c.field === "tanggal")!.value).toBe("24-XI-2026")
  })
})
