// Swarm 1.3.5 row RV-2 (U14, C53; spec 04 §1.2, §1.7; register §14.1).
// AC-REV-3 (copy part): the store's `deliverableFileName` gives `<nomor> Rev D.256.<ext>` and equals the vendored
//           `datumFileName("", ...)` for every letter/number/format (so project-copy.ts's equality holds by
//           construction); a non-conforming stored letter keeps the 1.3.4 form `Rev<X> rev<N>`, accepted by the pattern.
// AC-REV-6 (export part): the mission export deliverables cell prints `Rev A.008`; the header is unchanged.
// Synthetic neutral numbers only (F2-DOCNUM).
import { describe, expect, test } from "bun:test"
import { useStudioEnv } from "../ported/_env"

useStudioEnv()
const { deliverableFileName } = await import("../../src/store/mission/deliverable-path.ts")
const { projectFileName } = await import("../../src/mcp-host/verify/project-copy.ts")
const { datumFileName } = await import("../../vendor/src/lib/studio/services/storage/paths")
const { DATUM_FILENAME_PATTERN } = await import("../../vendor/src/lib/studio/contract/env")
const { deliverableLine, DELIVERABLES_HEADER } = await import("../../src/mcp-host/mission/export/render.ts")

const DATUM = new RegExp(DATUM_FILENAME_PATTERN)
const NUM = "012/GSP/KT/XI/2026"

describe("RV-2 project copy name (AC-REV-3 copy part)", () => {
  test("(D, 256) gives the one label", () => {
    expect(deliverableFileName(NUM, "D", 256, "PDF")).toBe("012-GSP-KT-XI-2026 Rev D.256.pdf")
    expect(deliverableFileName(NUM, "C", 12, "DOCX")).toBe("012-GSP-KT-XI-2026 Rev C.012.docx")
    expect(deliverableFileName(NUM, "C", 1000, "HTML")).toBe("012-GSP-KT-XI-2026 Rev C.1000.html")
    expect(deliverableFileName(NUM, "AA", 7, "PDF")).toBe("012-GSP-KT-XI-2026 Rev AA.007.pdf")
    expect(deliverableFileName(NUM, "A", 0, "PDF")).toBe("012-GSP-KT-XI-2026 Rev A.000.pdf")
  })

  test("a non-conforming stored letter keeps the 1.3.4 form, which the pattern accepts", () => {
    const name = deliverableFileName(NUM, "x1", 256, "PDF")
    expect(name).toBe("012-GSP-KT-XI-2026 Revx1 rev256.pdf")
    expect(DATUM.test(name)).toBe(true)
  })

  test("equals datumFileName(\"\", ...) and projectFileName on a table of letters, numbers and formats", () => {
    for (const rev of ["A", "C", "Z", "AA", "RevC", "x1", "B2", "abc"])
      for (const no of [0, 1, 12, 999, 1000, 999999])
        for (const f of ["PDF", "DOCX", "HTML"] as const) {
          const name = deliverableFileName(NUM, rev, no, f)
          expect(name).toBe(datumFileName("", NUM, rev, f.toLowerCase(), no))
          expect(projectFileName({ docNumber: NUM, docRev: rev, revisionNo: no }, f)).toBe(name)
          expect(DATUM.test(name)).toBe(true)
        }
  })

  test("never throws for a stored value the gate may read (out-of-range number falls back to the old form)", () => {
    expect(() => deliverableFileName(NUM, "A", 1000000, "PDF")).not.toThrow()
    expect(() => deliverableFileName(NUM, "A", 1.5, "PDF")).not.toThrow()
  })
})

describe("RV-2 mission export cell (AC-REV-6 export part)", () => {
  const wire = (docRev: string, revisionNo: number) =>
    ({ documentId: "d1", docNumber: "012/GSP/KT/XI/2026", title: "Judul Uji", docKey: null, rowId: "2", revisionNo, docRev, updatedAt: "2026-11-19T00:00:00Z", verified: true, final: true, outputs: [], hasProjectCopy: false }) as never

  test("prints Rev A.008; header unchanged", () => {
    expect(DELIVERABLES_HEADER).toBe("| Document | Title | Rev | Row | Owner | Outputs |")
    const line = deliverableLine(wire("A", 8))
    expect(line).toContain("| Rev A.008 |")
    expect(line).not.toContain("rev 8 (A)")
  })

  test("a non-conforming stored letter keeps the old cell", () => {
    expect(deliverableLine(wire("x1", 8))).toContain("| rev 8 (x1) |")
  })
})
