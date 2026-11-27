// Swarm 1.3.7 row 79 test fixture (not a test file): the B9 final-file line. One document mission whose final copies
// are in the 1.3.7 place `docs/<mission>/11_deliverables/<name>` and one 1.3.6 mission with the legacy
// `deliverables/<mission>/<name>` copies. Same path shapes as desktop row 81's open-deliverable fixture
// (packages/desktop/src/main/open-deliverable.test.ts, mission `2026-11-23_m81`), so the app's shape check (A-02) and
// the desktop's (A-06) are tested on the same paths. Synthetic only.
import type { MissionGetWire, ProjectFileWire } from "./mission-model"

export const DIR79 = "/work/proj-79"
export const M79 = "2026-11-23_m81"
export const M79_LEGACY = "2026-11-10_m79legacy"
export const FINAL_PDF = "012-GSP-KT-XI-2026 Rev A.110.pdf"
export const FINAL_DOCX = "012-GSP-KT-XI-2026 Rev A.110.docx"
export const OLDER_PDF = "012-GSP-KT-XI-2026 Rev A.109.pdf"
export const LEGACY_PDF = "044-GSP-KT-XI-2026 Rev B.020.pdf"
export const NEW_DIR = `docs/${M79}/11_deliverables`
export const LEGACY_DIR = `deliverables/${M79_LEGACY}`

const sha = (c: string) => c.repeat(64)

export function copy(
  folder: string,
  name: string,
  format: string,
  docRev: string,
  revisionNo: number,
  latest: boolean,
  present = true,
  dir = DIR79,
): ProjectFileWire {
  return {
    path: `${folder}/${name}`,
    absolutePath: `${dir}/${folder}/${name}`,
    format,
    docRev,
    revisionNo,
    sha256: sha("b"),
    latest,
    present,
  }
}

const derived = (rows: string[]) => ({
  phases: [{ id: "draft", name: { id: "Draf", en: "Draft" }, order: 1, rows, counts: {} as never }],
  waves: [{ wave: 1, rows }],
  progress: { done: rows.length, total: rows.length },
  checkpoints: {},
})

/** New mission: row 1 final (DOCX listed first by the host, PDF must still win), row 2 final but not present, row 3 a draft. */
export function fixture79(dir = DIR79): MissionGetWire {
  return {
    mission: {
      id: M79,
      title: "Row 79",
      type: "document",
      status: "done",
      rows: [
        { id: "1", phase: "draft", title: "Write kajian", agent: "document-writer", status: "done" },
        { id: "2", phase: "draft", title: "Annex", agent: "document-writer", status: "done" },
        { id: "3", phase: "draft", title: "Notes", agent: "document-writer", status: "running" },
      ],
    },
    derived: derived(["1", "2", "3"]),
    deliverables: [
      {
        documentId: "doc-final",
        title: "Kajian 79",
        docKey: "row-1-kajian",
        docRev: "Rev A",
        revisionNo: 110,
        verified: true,
        final: true,
        outputs: [{ fileId: "f1", format: "PDF", role: "PRIMARY", finalFileName: "012-GSP-KT-XI-2026_rev110_20261123T101010Z_abcdef12.pdf", verified: true }],
        hasProjectCopy: true,
        projectFiles: [
          copy(NEW_DIR, FINAL_DOCX, "DOCX", "A", 110, true, true, dir),
          copy(NEW_DIR, FINAL_PDF, "PDF", "A", 110, true, true, dir),
          copy(NEW_DIR, OLDER_PDF, "PDF", "A", 109, false, true, dir),
        ],
      },
      {
        documentId: "doc-gone",
        title: "Lampiran 79",
        docKey: "row-2-lampiran",
        docRev: "Rev A",
        revisionNo: 3,
        verified: true,
        final: true,
        outputs: [{ fileId: "g1", format: "PDF", role: "PRIMARY", finalFileName: "099-GSP-KT-XI-2026_rev3_20261123T101010Z_abcdef12.pdf", verified: true }],
        hasProjectCopy: true,
        projectFiles: [copy(NEW_DIR, "099-GSP-KT-XI-2026 Rev A.003.pdf", "PDF", "A", 3, true, false, dir)],
      },
      {
        documentId: "doc-draft",
        title: "Catatan 79",
        docKey: "row-3-catatan",
        docRev: "Rev A",
        revisionNo: 1,
        verified: false,
        outputs: [{ fileId: "n1", format: "PDF", role: "PRIMARY", finalFileName: "100-GSP-KT-XI-2026_rev1_20261123T101010Z_abcdef12.pdf", verified: false }],
        hasProjectCopy: true,
        projectFiles: [copy(NEW_DIR, "100-GSP-KT-XI-2026 Rev A.001.pdf", "PDF", "A", 1, true, true, dir)],
      },
    ],
  } as MissionGetWire
}

/** A 1.3.6 mission: its final copy is in the legacy `deliverables/<mission>/` folder. */
export function fixture79Legacy(dir = DIR79): MissionGetWire {
  return {
    mission: {
      id: M79_LEGACY,
      title: "Row 79 legacy",
      type: "document",
      status: "done",
      rows: [{ id: "1", phase: "draft", title: "Write kajian", agent: "document-writer", status: "done" }],
    },
    derived: derived(["1"]),
    deliverables: [
      {
        documentId: "doc-legacy",
        title: "Kajian lama",
        docKey: "row-1-kajian",
        docRev: "Rev B",
        revisionNo: 20,
        verified: true,
        final: true,
        outputs: [{ fileId: "l1", format: "PDF", role: "PRIMARY", finalFileName: "044-GSP-KT-XI-2026_rev20_20261110T101010Z_abcdef12.pdf", verified: true }],
        hasProjectCopy: true,
        projectFiles: [copy(LEGACY_DIR, LEGACY_PDF, "PDF", "B", 20, true, true, dir)],
      },
    ],
  } as MissionGetWire
}
