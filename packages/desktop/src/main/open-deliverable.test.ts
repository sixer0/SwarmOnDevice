// Swarm 1.3.3 row 72 (MC-8 item 5): the `open-deliverable` rule and handler. Synthetic temp folders only; no module
// mocks (open-deliverable.ts imports electron types only).
// 1.3.5 row RV-3 (U14, C53): copies are named in the one-label form `Rev D.256` (a name with a space and two dots).
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { checkedDeliverablePath, openDeliverable, OPEN_DELIVERABLE_EXTENSIONS } from "./open-deliverable"

const T = realpathSync(mkdtempSync(join(tmpdir(), "r133-72-")))
afterAll(() => rmSync(T, { recursive: true, force: true }))

const home = join(T, "home")
const proj = join(home, "work", "proj")
const other = join(home, "work", "other")
const dir = join(proj, "deliverables", "2026-11-17_m72")
mkdirSync(join(dir, "sub"), { recursive: true })
mkdirSync(join(dir, "Folder.pdf"), { recursive: true })
mkdirSync(join(dir, "Tool.app", "Contents"), { recursive: true })
mkdirSync(join(proj, "docs"), { recursive: true })
mkdirSync(join(other, "deliverables", "m9"), { recursive: true })
mkdirSync(join(home, ".ssh"), { recursive: true })
const PDF = join(dir, "012-GSP-KT-XI-2026 Rev D.256.pdf")
writeFileSync(PDF, "%PDF-1.7\n")
writeFileSync(join(dir, "012-GSP-KT-XI-2026 Rev D.256.docx"), "docx")
writeFileSync(join(dir, "012-GSP-KT-XI-2026 Rev D.256.html"), "<p>x</p>")
writeFileSync(join(dir, "run.command"), "#!/bin/sh\n")
writeFileSync(join(dir, "noext"), "x")
writeFileSync(join(dir, ".hidden.pdf"), "x")
writeFileSync(join(dir, "sub", "deep.pdf"), "x")
writeFileSync(join(proj, "docs", "loose.pdf"), "x")
writeFileSync(join(proj, "deliverables", "flat.pdf"), "x")
writeFileSync(join(other, "deliverables", "m9", "theirs.pdf"), "x")
writeFileSync(join(home, ".ssh", "id_test"), "synthetic")
symlinkSync(join(home, ".ssh", "id_test"), join(dir, "key.pdf"))
symlinkSync(join(proj, "docs", "loose.pdf"), join(dir, "loose-link.pdf"))
symlinkSync(join(dir, "run.command"), join(dir, "script.pdf"))

const deps = { home, platform: "linux" as const }
const check = (path: unknown, roots: string[] = [proj]) => checkedDeliverablePath(path, roots, deps)

describe("row 72 open-deliverable rule", () => {
  test("a document in <listed folder>/deliverables/<mission>/ is accepted, as its realpath", () => {
    expect(check(PDF)).toBe(PDF)
    expect(check(join(dir, "012-GSP-KT-XI-2026 Rev D.256.docx"))).toBe(join(dir, "012-GSP-KT-XI-2026 Rev D.256.docx"))
    expect(check(join(dir, "012-GSP-KT-XI-2026 Rev D.256.html"))).toBe(join(dir, "012-GSP-KT-XI-2026 Rev D.256.html"))
    expect(OPEN_DELIVERABLE_EXTENSIONS).toEqual(["pdf", "html", "docx", "xlsx", "pptx", "md", "txt"])
  })

  test("outside the mission's project folder: refused", () => {
    expect(check(join(other, "deliverables", "m9", "theirs.pdf"))).toBeNull()
    expect(check(PDF, [other])).toBeNull()
    expect(check(PDF, [])).toBeNull()
    // the home folder is not a root of this channel, and a root above home is refused
    expect(check(PDF, [home])).toBeNull()
    expect(check(PDF, [T])).toBeNull()
    expect(check(PDF, ["/"])).toBeNull()
  })

  test("inside the project but not deliverables/<mission>/<name>: refused", () => {
    expect(check(join(proj, "docs", "loose.pdf"))).toBeNull()
    expect(check(join(proj, "deliverables", "flat.pdf"))).toBeNull()
    expect(check(join(dir, "sub", "deep.pdf"))).toBeNull()
    expect(check(join(dir, ".hidden.pdf"))).toBeNull()
  })

  test("nothing that runs, no folder, no missing file", () => {
    expect(check(join(dir, "run.command"))).toBeNull()
    expect(check(join(dir, "Tool.app"))).toBeNull()
    expect(check(join(dir, "noext"))).toBeNull()
    expect(check(join(dir, "Folder.pdf"))).toBeNull()
    expect(check(join(dir, "missing.pdf"))).toBeNull()
  })

  test("symlinks are judged by where they point", () => {
    expect(check(join(dir, "key.pdf"))).toBeNull() // credential place
    expect(check(join(dir, "loose-link.pdf"))).toBeNull() // leaves deliverables/<mission>/
    expect(check(join(dir, "script.pdf"))).toBeNull() // realpath is a .command
  })

  test("input rule: not a string, relative, dot segments, control characters", () => {
    for (const bad of [undefined, null, 7, {}, "", "deliverables/m/x.pdf", `${dir}/../2026-11-17_m72/x.pdf`, `${PDF}\u0000`, `${PDF}\n`])
      expect(check(bad)).toBeNull()
    expect(check(join(dir, "..", "2026-11-17_m72", "012-GSP-KT-XI-2026 Rev D.256.pdf").replace(dir, `${dir}/../2026-11-17_m72`))).toBeNull()
  })
})

// 1.3.7 row 81 (B9, spec A-06): render now copies final files to docs/<mission>/11_deliverables/<name>; the legacy
// deliverables/<mission>/<name> shape stays valid. Negatives first: every other shape under docs/ is refused.
describe("row 81 open-deliverable accepts docs/<mission>/11_deliverables/<name>", () => {
  const mission = join(proj, "docs", "2026-11-23_m81")
  const finals = join(mission, "11_deliverables")
  const FINAL = join(finals, "012-GSP-KT-XI-2026 Rev A.004.pdf")
  mkdirSync(join(finals, "sub"), { recursive: true })
  mkdirSync(join(mission, "03_analysis"), { recursive: true })
  mkdirSync(join(proj, "docs", ".hidden", "11_deliverables"), { recursive: true })
  mkdirSync(join(proj, "docs", "11_deliverables"), { recursive: true })
  mkdirSync(join(proj, "docs", "m-out"), { recursive: true })
  mkdirSync(join(other, "docs", "m9", "11_deliverables"), { recursive: true })
  mkdirSync(join(proj, "deliverables", "m81", "11_deliverables"), { recursive: true })
  writeFileSync(FINAL, "%PDF-1.7\n")
  writeFileSync(join(finals, "Laporan.docx"), "docx")
  writeFileSync(join(finals, "sub", "deep.pdf"), "x")
  writeFileSync(join(finals, ".hidden.pdf"), "x")
  writeFileSync(join(finals, "run.command"), "#!/bin/sh\n")
  writeFileSync(join(mission, "03_analysis", "analysis.pdf"), "x")
  writeFileSync(join(mission, "loose.pdf"), "x")
  writeFileSync(join(proj, "docs", ".hidden", "11_deliverables", "x.pdf"), "x")
  writeFileSync(join(proj, "docs", "11_deliverables", "x.pdf"), "x")
  writeFileSync(join(proj, "docs", "m-out", "x.pdf"), "x")
  writeFileSync(join(other, "docs", "m9", "11_deliverables", "theirs.pdf"), "x")
  writeFileSync(join(proj, "deliverables", "m81", "11_deliverables", "x.pdf"), "x")
  symlinkSync(join(mission, "03_analysis", "analysis.pdf"), join(finals, "phase-link.pdf"))
  symlinkSync(join(other, "docs", "m9", "11_deliverables", "theirs.pdf"), join(finals, "out-link.pdf"))
  symlinkSync(join(home, ".ssh", "id_test"), join(finals, "key.pdf"))
  // a whole 11_deliverables folder that is a link into another phase folder
  symlinkSync(join(mission, "03_analysis"), join(proj, "docs", "m-out", "11_deliverables"))

  test("traversal: a `..` segment is refused even when it normalises back to the final folder", () => {
    expect(check(`${finals}/../11_deliverables/012-GSP-KT-XI-2026 Rev A.004.pdf`)).toBeNull()
    expect(check(`${mission}/03_analysis/../11_deliverables/Laporan.docx`)).toBeNull()
    expect(check("docs/2026-11-23_m81/11_deliverables/Laporan.docx")).toBeNull()
  })

  test("symlink out: judged by its realpath (other phase folder, other project, credential place, linked folder)", () => {
    expect(check(join(finals, "phase-link.pdf"))).toBeNull()
    expect(check(join(finals, "out-link.pdf"))).toBeNull()
    expect(check(join(finals, "key.pdf"))).toBeNull()
    expect(check(join(proj, "docs", "m-out", "11_deliverables", "analysis.pdf"))).toBeNull()
  })

  test("other phase folder, docs/<m>/<name>, a sub-folder, docs/11_deliverables, a nested legacy folder: refused", () => {
    expect(check(join(mission, "03_analysis", "analysis.pdf"))).toBeNull()
    expect(check(join(mission, "loose.pdf"))).toBeNull()
    expect(check(join(finals, "sub", "deep.pdf"))).toBeNull()
    expect(check(join(proj, "docs", "11_deliverables", "x.pdf"))).toBeNull()
    expect(check(join(proj, "deliverables", "m81", "11_deliverables", "x.pdf"))).toBeNull()
  })

  test("wrong mission id: hidden, another project's mission, a mission of a folder not listed", () => {
    expect(check(join(proj, "docs", ".hidden", "11_deliverables", "x.pdf"))).toBeNull()
    expect(check(join(other, "docs", "m9", "11_deliverables", "theirs.pdf"))).toBeNull()
    expect(check(FINAL, [other])).toBeNull()
    expect(check(FINAL, [home])).toBeNull()
  })

  test("same file checks: hidden name, nothing that runs, missing file", () => {
    expect(check(join(finals, ".hidden.pdf"))).toBeNull()
    expect(check(join(finals, "run.command"))).toBeNull()
    expect(check(join(finals, "missing.pdf"))).toBeNull()
  })

  test("a document in <listed folder>/docs/<mission>/11_deliverables/ is accepted, as its realpath; legacy still accepted", () => {
    expect(check(FINAL)).toBe(FINAL)
    expect(check(join(finals, "Laporan.docx"))).toBe(join(finals, "Laporan.docx"))
    expect(check(PDF)).toBe(PDF)
  })

  test("the handler opens the new shape", async () => {
    const opened: string[] = []
    const ok = await openDeliverable(FINAL, [proj], {
      ...deps,
      shell: { openPath: async (path: string) => (opened.push(path), "") },
    })
    expect(ok).toBe(true)
    expect(opened).toEqual([FINAL])
  })
})

describe("row 72 open-deliverable handler", () => {
  const run = async (path: unknown, result: string | Error = "") => {
    const opened: string[] = []
    const logs: Array<[string, string, Record<string, unknown> | undefined]> = []
    const ok = await openDeliverable(path, [proj], {
      ...deps,
      shell: {
        openPath: async (p: string) => {
          opened.push(p)
          if (result instanceof Error) throw result
          return result
        },
      },
      log: (level, message, context) => logs.push([level, message, context]),
    })
    return { ok, opened, logs }
  }

  test("accepted: shell.openPath gets the checked realpath as one argument; one info line without the path", async () => {
    const r = await run(PDF)
    expect(r.ok).toBe(true)
    expect(r.opened).toEqual([PDF])
    expect(r.logs.map((l) => l[0])).toEqual(["info"])
    expect(JSON.stringify(r.logs)).not.toContain("Rev D.256")
  })

  test("refused: nothing is opened, false, one warn line without the path", async () => {
    const r = await run(join(dir, "run.command"))
    expect(r.ok).toBe(false)
    expect(r.opened).toEqual([])
    expect(r.logs.map((l) => l[0])).toEqual(["warn"])
    expect(JSON.stringify(r.logs)).not.toContain("run.command")
  })

  test("openPath reports a reason or throws: false, an error line with the path taken out", async () => {
    for (const result of [`no application for ${PDF}`, new Error(`cannot open ${PDF}`)]) {
      const r = await run(PDF, result)
      expect(r.ok).toBe(false)
      expect(r.logs.map((l) => l[0])).toEqual(["error"])
      expect(JSON.stringify(r.logs)).not.toContain("Rev D.256")
      expect(String(r.logs[0][2]?.message)).toContain("<path>")
    }
  })

  test("ipc.ts registers the channel with the Mission Control folders only and leaves open-path as it was", () => {
    const ipc = readFileSync(new URL("./ipc.ts", import.meta.url), "utf8")
    expect(ipc).toContain('ipcMain.handle("open-deliverable"')
    expect(ipc).toMatch(/openDeliverable\(path, \[\.\.\.\(listedFolders\.get\(event\.sender\) \?\? \[\]\)\]/)
    expect(ipc).toContain('if (!app) return shell.openPath(path)')
    const preload = readFileSync(new URL("../preload/index.ts", import.meta.url), "utf8")
    expect(preload).toContain('openDeliverable: (path) => ipcRenderer.invoke("open-deliverable", path)')
  })
})
