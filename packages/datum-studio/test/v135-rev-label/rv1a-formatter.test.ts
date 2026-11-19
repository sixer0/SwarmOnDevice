// Swarm 1.3.5 row RV-1a (U14, C53, C55; spec 04 §1.2, §1.4, §1.7; register §14.1).
// AC-REV-1: the one revision label formatter (`Rev <letter>.<NNN>`) and `nextIssueLetter`.
// AC-REV-2: every probe line of spec 04 §1.4 holds against the shipped DATUM_FILENAME_PATTERN (new canonical forms
//           accepted, 1.3.4 forms still accepted, non-canonical new forms refused).
// AC-REV-3 (vendor part): datumFileName gives `... Rev D.256.pdf`; a non-conforming stored letter gives the legacy
//           `RevX rev256` form, which the pattern accepts; a long title clips at the new room.
// Synthetic neutral numbers only (F2-DOCNUM).
import { describe, expect, test } from "bun:test"
import { useStudioEnv } from "../ported/_env"

useStudioEnv()
const L = await import("../../vendor/src/lib/studio/contract/revision-label")
const C = await import("../../vendor/src/lib/studio/contract")
const { DATUM_FILENAME_PATTERN } = await import("../../vendor/src/lib/studio/contract/env")
const { datumFileName, datumFileNameByForm } = await import("../../vendor/src/lib/studio/services/storage/paths")

const DATUM = new RegExp(DATUM_FILENAME_PATTERN)
const NUM = "012/GSP/KT/XI/2026"

function codeOf(fn: () => unknown): string | null {
  try {
    fn()
    return null
  } catch (err) {
    return (err as { code?: string }).code ?? "NO_CODE"
  }
}

describe("AC-REV-1 formatter", () => {
  test("label table", () => {
    const rows: [string, number | undefined, string][] = [
      ["C", 12, "Rev C.012"],
      ["C", 1000, "Rev C.1000"],
      ["C", 999999, "Rev C.999999"],
      ["C", undefined, "Rev C"],
      ["RevC", 7, "Rev C.007"],
      ["AA", 7, "Rev AA.007"],
      ["C", 0, "Rev C.000"],
      ["C", 999, "Rev C.999"],
      ["rev C", 1, "Rev C.001"],
    ]
    for (const [letter, n, want] of rows) {
      expect({ letter, n, got: L.formatRevisionLabel(letter, n) }).toEqual({ letter, n, got: want })
    }
    expect(L.formatRevisionCode("C", 12)).toBe("C.012")
    expect(L.formatRevisionCode("C")).toBe("C")
  })

  test("refusals throw REV_LABEL_INVALID", () => {
    const bad: [string, number | undefined][] = [
      ["c", 1],
      ["ABC", 1],
      ["C", 1000000],
      ["C", -1],
      ["C", 1.5],
      ["C", Number.NaN],
      ["", 1],
      ["C1", 1],
    ]
    for (const [letter, n] of bad) {
      expect({ letter, n, label: codeOf(() => L.formatRevisionLabel(letter, n)), code: codeOf(() => L.formatRevisionCode(letter, n)) }).toEqual({
        letter,
        n,
        label: "REV_LABEL_INVALID",
        code: "REV_LABEL_INVALID",
      })
    }
  })

  test("nextIssueLetter: A->B, Y->Z, Z->null, AA->null", () => {
    expect(L.nextIssueLetter("A")).toBe("B")
    expect(L.nextIssueLetter("Y")).toBe("Z")
    expect(L.nextIssueLetter("Z")).toBeNull()
    expect(L.nextIssueLetter("AA")).toBeNull()
    expect(L.nextIssueLetter("a")).toBeNull()
    expect(L.nextIssueLetter("")).toBeNull()
  })

  test("isRevisionLetter and REV_LETTER_PATTERN follow the stored schema ^[A-Z]{1,2}$", () => {
    expect(L.REV_LETTER_PATTERN).toBe("^[A-Z]{1,2}$")
    for (const ok of ["A", "Z", "AA", "ZZ", "RevC"]) expect({ ok, v: L.isRevisionLetter(ok) }).toEqual({ ok, v: true })
    for (const no of ["", "a", "ABC", "A1", "1", "Rev"]) expect({ no, v: L.isRevisionLetter(no) }).toEqual({ no, v: false })
  })

  test("exported through the contract barrel", () => {
    expect(C.formatRevisionLabel).toBe(L.formatRevisionLabel)
    expect(C.formatRevisionCode).toBe(L.formatRevisionCode)
    expect(C.nextIssueLetter).toBe(L.nextIssueLetter)
    expect(C.isRevisionLetter).toBe(L.isRevisionLetter)
  })
})

describe("AC-REV-2 DATUM_FILENAME_PATTERN (spec 04 §1.4 probe lines)", () => {
  const probe: [string, boolean][] = [
    ["Laporan Uji Lapangan 012-GSP-KT-XI-2026 Rev D.256.pdf", true],
    ["012-GSP-KT-XI-2026 Rev C.012.pdf", true],
    ["012-GSP-KT-XI-2026 Rev C.1000.docx", true],
    ["012-GSP-KT-XI-2026 Rev C.999999.html", true],
    ["012-GSP-KT-XI-2026 Rev AA.007.pdf", true],
    ["012-GSP-KT-XI-2026 Rev C.pdf", true],
    ["012-GSP-KT-XI-2026 Rev C.012 1a2b3c4d.pdf", true],
    ["Laporan Uji Lapangan 012-GSP-KT-XI-2026 RevD rev256.pdf", true],
    ["099-GSP-KT-XI-2026 RevA rev7.pdf", true],
    ["Judul 000-GSP-STD-X-2026 RevA.docx", true],
    ["012-GSP-KT-XI-2026 Rev C.12.pdf", false],
    ["012-GSP-KT-XI-2026 Rev C.0012.pdf", false],
    ["012-GSP-KT-XI-2026 Rev c.012.pdf", false],
    ["012-GSP-KT-XI-2026 Rev ABC.012.pdf", false],
    ["012-GSP-KT-XI-2026 Rev C.1234567.pdf", false],
  ]
  for (const [name, want] of probe) {
    test(`${want ? "accepts" : "refuses"} ${name}`, () => {
      expect({ name, ok: DATUM.test(name) }).toEqual({ name, ok: want })
    })
  }
})

describe("AC-REV-3 (vendor part) delivered name", () => {
  test("datumFileName (D, 256) gives `... Rev D.256.pdf`; every built name passes the pattern", () => {
    expect(datumFileName("Laporan Uji Lapangan", NUM, "D", "pdf", 256)).toBe("Laporan Uji Lapangan 012-GSP-KT-XI-2026 Rev D.256.pdf")
    expect(datumFileName("Laporan Uji Lapangan", NUM, "C", "docx", 1000)).toBe("Laporan Uji Lapangan 012-GSP-KT-XI-2026 Rev C.1000.docx")
    expect(datumFileName("", NUM, "A", "pdf", 7)).toBe("012-GSP-KT-XI-2026 Rev A.007.pdf")
    for (const ext of ["docx", "pdf", "html", "svg", "png"]) {
      for (const n of [undefined, 0, 1, 12, 999, 1000, 999999]) {
        for (const letter of ["A", "C", "Z", "AA"]) {
          const name = datumFileName("Laporan Uji Lapangan", NUM, letter, ext, n)
          expect({ name, ok: DATUM.test(name) }).toEqual({ name, ok: true })
          expect(name.endsWith(` ${L.formatRevisionLabel(letter, n)}.${ext}`)).toBe(true)
        }
      }
    }
  })

  test("a non-conforming stored letter gives the legacy `RevX rev256` form, accepted by the pattern", () => {
    const name = datumFileName("Laporan Uji Lapangan", NUM, "x1", "pdf", 256)
    expect(name).toBe("Laporan Uji Lapangan 012-GSP-KT-XI-2026 Revx1 rev256.pdf")
    expect(DATUM.test(name)).toBe(true)
  })

  test("a long title clips at the new room (120 - 28 - 1 = 91 characters)", () => {
    const name = datumFileName("Panjang ".repeat(40), NUM, "D", "pdf", 256)
    expect(name).toBe(`${"Panjang ".repeat(11)}Pan 012-GSP-KT-XI-2026 Rev D.256.pdf`)
    expect(name.length - ".pdf".length).toBe(120)
  })

  test("datumFileNameByForm default form carries the label; the date form is unchanged", () => {
    const i = { title: "Laporan Uji Lapangan", docNumber: NUM, rev: "D", issueDate: "2026-11-12", revisionNo: 256 }
    expect(datumFileNameByForm(undefined, i, "pdf")).toBe("Laporan Uji Lapangan 012-GSP-KT-XI-2026 Rev D.256.pdf")
    expect(datumFileNameByForm("judulTanggalIso", i, "pdf")).toBe("Laporan Uji Lapangan 2026-11-12.pdf")
  })

  test("the revision number range check of datumFileName is unchanged (SCHEMA_INVALID, not the formatter code)", () => {
    for (const bad of [-1, 1.5, 1_000_000]) {
      expect(codeOf(() => datumFileName("Laporan", NUM, "D", "pdf", bad))).toBe("SCHEMA_INVALID")
    }
  })
})
