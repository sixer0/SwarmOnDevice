// Swarm 1.3.7 row 123-B (SR-3): the Mission Control header and the done notice name the same, newest final file.
// The host lists deliverables newest first (`readDeliverables`: ORDER BY d.time_updated DESC); the header used to walk
// that list in reverse and name the oldest final file while the notice named the newest. Two final documents here.
import { describe, expect, test } from "bun:test"
import { buildMission, type MissionGetWire } from "./mission-model"
import { missionFinalFile, newestFinalFile } from "./mission-deliverables-model"
import { missionDoneFacts, missionDoneFactsOfGet } from "./mission-alerts"
import { copy, DIR79, FINAL_PDF, fixture79, M79, NEW_DIR } from "./row79-mc-final-file.fixture"

const NEWER_PDF = "013-GSP-KT-XI-2026 Rev A.111.pdf"
const NEWER_DOCX = "013-GSP-KT-XI-2026 Rev A.111.docx"
const NEWER_ABS = `${DIR79}/${NEW_DIR}/${NEWER_PDF}`
const OLDER_ABS = `${DIR79}/${NEW_DIR}/${FINAL_PDF}`

/** The row 79 mission plus a newer final document, listed first as the host lists it (DOCX before PDF). */
function twoFinals(): MissionGetWire {
  const base = fixture79()
  return {
    ...base,
    deliverables: [
      {
        documentId: "doc-newer",
        title: "Kajian 79 (newer)",
        docKey: "row-2-kajian-newer",
        docRev: "Rev A",
        revisionNo: 111,
        verified: true,
        final: true,
        outputs: [{ fileId: "n2", format: "PDF", role: "PRIMARY", finalFileName: "013-GSP-KT-XI-2026_rev111_20261124T101010Z_abcdef12.pdf", verified: true }],
        hasProjectCopy: true,
        projectFiles: [copy(NEW_DIR, NEWER_DOCX, "DOCX", "A", 111, true), copy(NEW_DIR, NEWER_PDF, "PDF", "A", 111, true)],
      },
      ...(base.deliverables ?? []),
    ],
  } as MissionGetWire
}

describe("row 123-B SR-3: header and done notice share the newest-final rule", () => {
  test("two final documents: header, in-window notice and get notice all name the newest PDF", () => {
    const wire = twoFinals()
    const vm = buildMission(wire, "en", new Set())
    const header = missionFinalFile(vm, DIR79)!
    expect(header.documentId).toBe("doc-newer")
    expect(header.name).toBe(NEWER_PDF)
    expect(header.link.openAbsPath).toBe(NEWER_ABS)

    const inWindow = missionDoneFacts(vm, M79, DIR79)
    expect(inWindow).toEqual({ count: 2, path: NEWER_ABS })
    expect(inWindow.path).toBe(header.link.openAbsPath!)

    // Map closed, no `finalFiles` key: derived from deliverables in host order.
    expect(missionDoneFactsOfGet(wire)).toEqual({ count: 2, path: NEWER_ABS })

    // Map closed, the host's `finalFiles` (finalFilesOf: host order, PDF, DOCX, HTML per document).
    const withHostFinals = {
      ...wire,
      finalFiles: [
        { documentId: "doc-newer", format: "PDF", absolutePath: NEWER_ABS },
        { documentId: "doc-newer", format: "DOCX", absolutePath: `${DIR79}/${NEW_DIR}/${NEWER_DOCX}` },
        { documentId: "doc-final", format: "PDF", absolutePath: OLDER_ABS },
      ],
    }
    expect(missionDoneFactsOfGet(withHostFinals).path).toBe(header.link.openAbsPath!)
  })

  test("the older final document is never named while a newer one is present", () => {
    const vm = buildMission(twoFinals(), "en", new Set())
    expect(missionFinalFile(vm, DIR79)!.link.openAbsPath).not.toBe(OLDER_ABS)
    expect(missionDoneFacts(vm, M79, DIR79).path).not.toBe(OLDER_ABS)
  })

  test("newestFinalFile: first document in host order, PDF before DOCX and HTML, others last; empty = undefined", () => {
    const files = [
      { documentId: "b", format: "HTML" },
      { documentId: "a", format: "PDF" },
      { documentId: "b", format: "ODT" },
      { documentId: "b", format: "DOCX" },
    ]
    expect(newestFinalFile(files)).toEqual({ documentId: "b", format: "DOCX" })
    expect(newestFinalFile([{ documentId: "c", format: "ODT" }])).toEqual({ documentId: "c", format: "ODT" })
    expect(newestFinalFile([])).toBeUndefined()
  })
})
