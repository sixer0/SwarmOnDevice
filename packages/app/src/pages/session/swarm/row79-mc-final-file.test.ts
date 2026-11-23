// Swarm 1.3.7 row 79 (B9; SD 3.9, A-01, A-02, A-05): the project-copy shape accepts docs/<m>/11_deliverables/<name>
// beside the legacy deliverables/<m>/<name>, and the Mission Control header names the latest revision of the newest
// final file. Model half here; the DOM half (row79-mc-final-file.render.ts) runs in a child process.
import { describe, expect, test } from "bun:test"
import { buildMission, type ProjectFileWire } from "./mission-model"
import { deliverableLinks, linkActions, missionFinalFile } from "./mission-deliverables-model"
import {
  copy,
  DIR79,
  FINAL_DOCX,
  FINAL_PDF,
  fixture79,
  fixture79Legacy,
  LEGACY_DIR,
  LEGACY_PDF,
  M79,
  NEW_DIR,
  OLDER_PDF,
} from "./row79-mc-final-file.fixture"

const vm = (dir = DIR79) => buildMission(fixture79(dir), "en", new Set())
const legacyVm = (dir = DIR79) => buildMission(fixture79Legacy(dir), "en", new Set())
const one = (file: ProjectFileWire) => deliverableLinks([file], DIR79)[0]!

describe("row 79 A-02: both project-copy shapes", () => {
  test("docs/<m>/11_deliverables/<name> opens and previews like the legacy shape", () => {
    const link = one(copy(NEW_DIR, FINAL_PDF, "PDF", "A", 110, true))
    expect(link.openAbsPath).toBe(`${DIR79}/${NEW_DIR}/${FINAL_PDF}`)
    expect(link.previewPath).toBe(`${NEW_DIR}/${FINAL_PDF}`)
    expect(linkActions(link)).toEqual(["open", "preview"])
  })

  test("the legacy deliverables/<m>/<name> shape is unchanged", () => {
    const link = one(copy(LEGACY_DIR, LEGACY_PDF, "PDF", "B", 20, true))
    expect(link.openAbsPath).toBe(`${DIR79}/${LEGACY_DIR}/${LEGACY_PDF}`)
    expect(linkActions(link)).toEqual(["open", "preview"])
  })

  test("other shapes under docs/ and dot or hidden segments are refused (no Open, no Preview)", () => {
    const bad = [
      `docs/${M79}/${FINAL_PDF}`, // docs/<m>/<name>: not the deliverables folder
      `docs/${M79}/03_analysis/${FINAL_PDF}`, // another phase folder
      `docs/${M79}/11_deliverables/sub/${FINAL_PDF}`, // deeper
      `docs/11_deliverables/${FINAL_PDF}`, // no mission segment
      `deliverables/${M79}/11_deliverables/${FINAL_PDF}`, // mixed shapes
      `docs/${M79}/11_deliverables/../${FINAL_PDF}`,
      `docs/../11_deliverables/${FINAL_PDF}`,
      `docs/.${M79}/11_deliverables/${FINAL_PDF}`, // hidden mission folder
      `docs/${M79}/11_deliverables/.${FINAL_PDF}`, // hidden file
      `docs/${M79}/11_deliverables/run.command`,
      `docs\\${M79}\\11_deliverables\\${FINAL_PDF}`,
    ]
    for (const path of bad) {
      const link = deliverableLinks(
        [{ path, absolutePath: `${DIR79}/${path}`, format: "PDF", docRev: "A", revisionNo: 110, sha256: "b".repeat(64), latest: true, present: true }],
        DIR79,
      )[0]!
      expect([path, link.openAbsPath, link.previewPath]).toEqual([path, null, null])
    }
  })

  test("an absolute path that is not the same file under the project folder gives no Open", () => {
    const file = { ...copy(NEW_DIR, FINAL_PDF, "PDF", "A", 110, true), absolutePath: `/elsewhere/${NEW_DIR}/${FINAL_PDF}` }
    expect(one(file).openAbsPath).toBeNull()
  })
})

describe("row 79 SD 3.9: the header's final file", () => {
  test("new mission: the latest revision's PDF (even when the host lists DOCX first), whole revision label", () => {
    const final = missionFinalFile(vm(), DIR79)!
    expect(final.documentId).toBe("doc-final")
    expect(final.name).toBe(FINAL_PDF)
    expect(final.revision).toBe("Rev A.110")
    expect(final.link.path).toBe(`${NEW_DIR}/${FINAL_PDF}`)
    expect(final.link.openAbsPath).toBe(`${DIR79}/${NEW_DIR}/${FINAL_PDF}`)
    expect(final.name).not.toBe(OLDER_PDF)
  })

  test("legacy mission: resolved from deliverables/<m>/", () => {
    const final = missionFinalFile(legacyVm(), DIR79)!
    expect(final.name).toBe(LEGACY_PDF)
    expect(final.revision).toBe("Rev B.020")
    expect(final.link.openAbsPath).toBe(`${DIR79}/${LEGACY_DIR}/${LEGACY_PDF}`)
  })

  test("without a matching project folder the line still names the file, with no Open", () => {
    const final = missionFinalFile(vm(), "/other/project")!
    expect(final.name).toBe(FINAL_PDF)
    expect(final.link.openAbsPath).toBeNull()
  })

  test("DOCX when the latest revision has no PDF; a not-final or absent copy is never named", () => {
    const wire = fixture79()
    wire.deliverables![0]!.projectFiles = [copy(NEW_DIR, FINAL_DOCX, "DOCX", "A", 110, true), copy(NEW_DIR, OLDER_PDF, "PDF", "A", 109, false)]
    expect(missionFinalFile(buildMission(wire, "en", new Set()), DIR79)!.name).toBe(FINAL_DOCX)
    // only the draft (row 3) and the absent final (row 2) left: no line
    wire.deliverables![0]!.projectFiles = []
    expect(missionFinalFile(buildMission(wire, "en", new Set()), DIR79)).toBeNull()
  })

  test("no mission, no deliverables: null", () => {
    expect(missionFinalFile(null)).toBeNull()
    expect(missionFinalFile({ deliverables: [] })).toBeNull()
  })
})

describe("row 79 final-file line (DOM)", () => {
  test("renders the line, opens through the bridge, reveals, and renders nothing without a final file", async () => {
    const run = Bun.spawn(
      [process.execPath, "test", "--conditions=browser", "--preload", "./happydom.ts", "./src/pages/session/swarm/row79-mc-final-file.render.ts"],
      { cwd: new URL("../../../../", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" },
    )
    const [output, code] = await Promise.all([new Response(run.stderr).text(), run.exited])
    if (code !== 0) throw new Error(output)
    expect(output).toContain(" 0 fail")
    expect(output).toMatch(/ [1-9][0-9]* pass/)
  }, 60_000)
})
