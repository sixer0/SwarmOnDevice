// Swarm 1.3.8 row 105 (H138-14, C72): the host flags a project copy `changed` (edited after Studio copied it) or
// `unchecked` (too large or unreadable to re-hash). The app carries the flag as `copyState` on the link and shows a
// word badge on the line the copy already has (owner: keep the UI simple; no new pane). Model half here; the DOM half
// runs in a child process (browser conditions + Solid JSX), the row72-mc8-open-preview.test.ts pattern.
import { describe, expect, test } from "bun:test"
import { buildMission, type MissionGetWire, type ProjectFileWire } from "./mission-model"
import { deliverableLinks, missionFinalFile } from "./mission-deliverables-model"
import { DIR72, DOCX_D, fixture72, HTML_D, M72, PDF_D } from "./row72-mc8-open-preview.fixture"

const copy = (name: string, format: string, extra: Partial<ProjectFileWire> = {}): ProjectFileWire => ({
  path: `deliverables/${M72}/${name}`,
  absolutePath: `${DIR72}/deliverables/${M72}/${name}`,
  format,
  docRev: "D",
  revisionNo: 256,
  sha256: "a".repeat(64),
  latest: true,
  present: true,
  ...extra,
})

describe("row 105 copy state (model)", () => {
  test("changed and unchecked copies carry copyState; an intact copy has no key at all", () => {
    const [pdf, docx, html] = deliverableLinks(
      [copy(PDF_D, "PDF", { changed: true }), copy(DOCX_D, "DOCX", { unchecked: true }), copy(HTML_D, "HTML")],
      DIR72,
    )
    expect(pdf!.copyState).toBe("changed")
    expect(docx!.copyState).toBe("unchecked")
    expect("copyState" in html!).toBe(false)
  })

  test("an absent copy never carries a state; changed wins if a host sent both", () => {
    const [gone, both] = deliverableLinks(
      [copy(PDF_D, "PDF", { present: false, changed: true }), copy(DOCX_D, "DOCX", { changed: true, unchecked: true })],
      DIR72,
    )
    expect("copyState" in gone!).toBe(false)
    expect(both!.copyState).toBe("changed")
  })

  test("header final file skips a changed copy (host finalFilesOf), keeps an unchecked one", () => {
    const wire = (flags: Partial<ProjectFileWire>): MissionGetWire => {
      const base = fixture72()
      const [doc, ...rest] = base.deliverables ?? []
      return {
        ...base,
        mission: { ...base.mission, rows: base.mission.rows.map((r) => (r.id === "1" ? { ...r, status: "done" } : r)) },
        deliverables: [
          { ...doc!, final: true, projectFiles: [copy(PDF_D, "PDF", flags), copy(DOCX_D, "DOCX")] },
          ...rest,
        ],
      } as MissionGetWire
    }
    const header = (flags: Partial<ProjectFileWire>) => missionFinalFile(buildMission(wire(flags), "en", new Set()), DIR72)
    expect(header({})!.link.format).toBe("PDF")
    expect(header({ changed: true })!.link.format).toBe("DOCX")
    expect(header({ unchecked: true })!.link.format).toBe("PDF")
  })
})

describe("row 105 copy state (DOM)", () => {
  test("badge words on the existing link line, none on intact copies, state in the action names", async () => {
    const run = Bun.spawn(
      [process.execPath, "test", "--conditions=browser", "--preload", "./happydom.ts", "./src/pages/session/swarm/rel138-r105-copy-badge.render.ts"],
      { cwd: new URL("../../../../", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" },
    )
    const [output, code] = await Promise.all([new Response(run.stderr).text(), run.exited])
    if (code !== 0) throw new Error(output)
    expect(output).toContain(" 0 fail")
    expect(output).toMatch(/ [1-9][0-9]* pass/)
  }, 60_000)
})
