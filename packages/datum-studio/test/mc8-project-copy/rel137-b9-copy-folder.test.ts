// Swarm 1.3.7 row 62 (B9, spec D 3.5 C-01..C-03, C-06, C-07; SEC 3.9): the copier writes a whole-document render to
// <mission.project_dir>/docs/<mission id>/11_deliverables/<DATUM name> instead of the 1.3.6 folder
// <project>/deliverables/<mission id>/. The copier alone, over temp project folders (no host, no port).
//
// Negatives first (SEC R-17): traversal through document metadata or the mission id, a symbolic link at `docs`,
// `docs/<m>` or `docs/<m>/11_deliverables` (out of the project and inside it), a link at the file name, something
// that is not a folder in the chain, and an existing file of the same name with other content (OUTPUT_EXISTS). Each
// one writes nothing anywhere and leaves what was there untouched.
// Then: the new folder and stored paths (missionDeliverableRelPath), legacy 1.3.6 copies left where they are and still
// valid, `latest` across both prefixes (C-07), and the reply text (C-06).
import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { copyToProject, mergeRowDeliverables, projectCopyLines, type ProjectCopyInput } from "../../src/mcp-host/verify/project-copy"
import { deliverablePath, deliverableRelPath, MISSION_DELIVERABLES_FOLDER, missionDeliverableRelPath } from "../../src/store/mission/deliverable-path"

const WORK = realpathSync(mkdtempSync(path.join(process.env.TMPDIR ?? os.tmpdir(), "rel137-b9-folder-")))
const M = "2026-11-23_b9-copy-folder"
const NAME = "058-GSP-LAP-XI-2026 Rev A.110"
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex")
const bytesOf = (s: string) => new Uint8Array(Buffer.from(s))
let n = 0
function project(): string {
  const dir = path.join(WORK, `project-${++n}`)
  mkdirSync(dir, { recursive: true })
  return dir
}
function input(projectDir: string, over: Partial<ProjectCopyInput> = {}, tag = "a"): ProjectCopyInput {
  const outputs = (["DOCX", "PDF", "HTML"] as const).map((format) => {
    const bytes = bytesOf(`${format}-${tag}`)
    return { format, sha256: sha(bytes), bytes }
  })
  return { projectDir, mission: M, document: { documentId: "d".repeat(24), docNumber: "058-GSP-LAP-XI-2026", docRev: "A", revisionNo: 110 }, outputs, ...over }
}
const dest = (dir: string) => path.join(dir, "docs", M, MISSION_DELIVERABLES_FOLDER)
const filesUnder = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { recursive: true }).map(String).sort() : [])
const outsideDir = (tag: string) => {
  const d = path.join(WORK, `outside-${tag}-${n}`)
  mkdirSync(d)
  return d
}

// ── negatives first (R-17) ────────────────────────────────────────────────────────────────────────────────────────

describe("row 62 negatives: nothing is written outside docs/<m>/11_deliverables, nothing existing is changed", () => {
  test("c62_traversal_doc_number_or_rev_refused_PATH_OUTSIDE_ROOT_no_docs_folder", () => {
    const dir = project()
    for (const document of [
      { documentId: "d".repeat(24), docNumber: "../../evil", docRev: "A", revisionNo: 1 },
      { documentId: "d".repeat(24), docNumber: "..", docRev: "A", revisionNo: 1 },
      { documentId: "d".repeat(24), docNumber: "a\\..\\..\\evil", docRev: "A", revisionNo: 1 },
      { documentId: "d".repeat(24), docNumber: "058\u0000x", docRev: "A", revisionNo: 1 },
      { documentId: "d".repeat(24), docNumber: "058-GSP", docRev: "../A", revisionNo: 1 },
    ]) expect(copyToProject(input(dir, { document })), JSON.stringify(document.docNumber)).toMatchObject({ ok: false, code: "PATH_OUTSIDE_ROOT" })
    expect(filesUnder(dir)).toEqual([])
    expect(readdirSync(WORK).filter((x) => x.includes("evil"))).toEqual([])
  })

  test("c62_traversal_mission_id_refused_PATH_OUTSIDE_ROOT", () => {
    const dir = project()
    for (const mission of ["../outside", `${M}/../../y`, `${M}/${MISSION_DELIVERABLES_FOLDER}`, "..", ""]) expect(copyToProject(input(dir, { mission }))).toMatchObject({ ok: false, code: "PATH_OUTSIDE_ROOT" })
    expect(filesUnder(dir)).toEqual([])
  })

  test("c62_docs_symlinked_out_of_the_project_refused (P-09)", () => {
    const dir = project()
    const outside = outsideDir("docs")
    symlinkSync(outside, path.join(dir, "docs"))
    expect(copyToProject(input(dir))).toMatchObject({ ok: false, code: "PATH_OUTSIDE_ROOT" })
    expect(filesUnder(outside)).toEqual([])
    expect(existsSync(path.join(dir, "deliverables"))).toBe(false)
  })

  test("c62_docs_mission_symlinked_out_refused (P-10)", () => {
    const dir = project()
    const outside = outsideDir("docs-m")
    mkdirSync(path.join(dir, "docs"))
    symlinkSync(outside, path.join(dir, "docs", M))
    expect(copyToProject(input(dir))).toMatchObject({ ok: false, code: "PATH_OUTSIDE_ROOT" })
    expect(filesUnder(outside)).toEqual([])
  })

  test("c62_11_deliverables_symlinked_out_refused (P-10)", () => {
    const dir = project()
    const outside = outsideDir("11")
    mkdirSync(path.join(dir, "docs", M), { recursive: true })
    symlinkSync(outside, dest(dir))
    expect(copyToProject(input(dir))).toMatchObject({ ok: false, code: "PATH_OUTSIDE_ROOT" })
    expect(filesUnder(outside)).toEqual([])
  })

  test("c62_11_deliverables_symlinked_to_a_folder_inside_the_project_still_refused", () => {
    const dir = project()
    mkdirSync(path.join(dir, "docs", M, "10_report"), { recursive: true })
    symlinkSync(path.join(dir, "docs", M, "10_report"), dest(dir))
    expect(copyToProject(input(dir))).toMatchObject({ ok: false, code: "PATH_OUTSIDE_ROOT" })
    expect(filesUnder(path.join(dir, "docs", M, "10_report"))).toEqual([])
  })

  test("c62_file_name_symlink_refused_link_target_untouched (P-11)", () => {
    const dir = project()
    mkdirSync(dest(dir), { recursive: true })
    const victim = path.join(WORK, `victim-${n}.txt`)
    writeFileSync(victim, "keep")
    symlinkSync(victim, path.join(dest(dir), `${NAME}.pdf`))
    expect(copyToProject(input(dir))).toMatchObject({ ok: false, code: "PATH_OUTSIDE_ROOT" })
    expect(readFileSync(victim, "utf8")).toBe("keep")
    // checks run before the first write: no other format landed beside the link
    expect(readdirSync(dest(dir))).toEqual([`${NAME}.pdf`])
  })

  test("c62_existing_different_file_OUTPUT_EXISTS_never_overwritten", () => {
    const dir = project()
    mkdirSync(dest(dir), { recursive: true })
    const target = path.join(dest(dir), `${NAME}.pdf`)
    writeFileSync(target, "made by hand")
    const r = copyToProject(input(dir))
    expect(r).toMatchObject({ ok: false, code: "OUTPUT_EXISTS" })
    expect(readFileSync(target, "utf8")).toBe("made by hand")
    expect(readdirSync(dest(dir))).toEqual([`${NAME}.pdf`])
    // a second render of other bytes over a copy this module made is refused the same way
    const dir2 = project()
    expect(copyToProject(input(dir2)).ok).toBe(true)
    const before = readFileSync(path.join(dest(dir2), `${NAME}.pdf`))
    expect(copyToProject(input(dir2, {}, "other"))).toMatchObject({ ok: false, code: "OUTPUT_EXISTS" })
    expect(Buffer.compare(readFileSync(path.join(dest(dir2), `${NAME}.pdf`)), before)).toBe(0)
  })

  test("c62_a_file_where_a_folder_belongs_refused_PROJECT_UNWRITABLE", () => {
    for (const at of ["docs", `docs/${M}`, `docs/${M}/${MISSION_DELIVERABLES_FOLDER}`]) {
      const dir = project()
      mkdirSync(path.dirname(path.join(dir, at)), { recursive: true })
      writeFileSync(path.join(dir, at), "a file")
      expect(copyToProject(input(dir)), at).toMatchObject({ ok: false, code: "PROJECT_UNWRITABLE" })
      expect(readFileSync(path.join(dir, at), "utf8")).toBe("a file")
    }
  })
})

// ── the new folder ───────────────────────────────────────────────────────────────────────────────────────────────

describe("row 62: copies land in docs/<m>/11_deliverables/ (C-01..C-03)", () => {
  test("c62_three_files_in_docs_mission_11_deliverables_with_the_store_sha256", () => {
    const dir = project()
    const r = copyToProject(input(dir))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    expect(r.dir).toBe(dest(dir))
    expect(r.files.map((f) => f.path).sort()).toEqual(["docx", "html", "pdf"].map((e) => missionDeliverableRelPath(M, `${NAME}.${e}`)))
    expect(r.files.map((f) => f.path).sort()).toEqual(["docx", "html", "pdf"].map((e) => `docs/${M}/11_deliverables/${NAME}.${e}`))
    for (const f of r.files) {
      expect(sha(readFileSync(path.join(dir, f.path)))).toBe(f.sha256)
      // the gate and the panel read the stored path with the one rule: present, real folders only
      expect(deliverablePath(dir, M, f.path)).toEqual({ ok: true, abs: path.join(dir, f.path), present: true })
    }
    expect(existsSync(path.join(dir, "deliverables"))).toBe(false)
    expect(r).toMatchObject({ written: 3, kept: 0 })
    expect(copyToProject(input(dir))).toMatchObject({ ok: true, written: 0, kept: 3 })
  })

  test("c62_existing_mission_docs_folders_are_used_and_left_alone", () => {
    const dir = project()
    mkdirSync(path.join(dir, "docs", M, "01_identification"), { recursive: true })
    writeFileSync(path.join(dir, "docs", M, "README.md"), "readme")
    writeFileSync(path.join(dir, "docs", M, "01_identification", "01_original.md"), "orig")
    expect(copyToProject(input(dir)).ok).toBe(true)
    expect(readFileSync(path.join(dir, "docs", M, "README.md"), "utf8")).toBe("readme")
    expect(readFileSync(path.join(dir, "docs", M, "01_identification", "01_original.md"), "utf8")).toBe("orig")
    expect(readdirSync(path.join(dir, "docs", M)).sort()).toEqual(["01_identification", "11_deliverables", "README.md"])
  })

  test("c62_project_reached_through_a_link_is_allowed (P-12)", () => {
    const real = project()
    const link = path.join(WORK, `project-link-${n}`)
    symlinkSync(real, link)
    const r = copyToProject(input(link))
    expect(r).toMatchObject({ ok: true, dir: dest(real) })
    expect(readdirSync(dest(real))).toHaveLength(3)
  })

  test("c62_legacy_1_3_6_copies_stay_where_they_are_and_valid; latest spans both prefixes (C-07)", () => {
    const dir = project()
    // a 1.3.6 copy of revision 109, made under deliverables/<m>/
    const legacyName = "058-GSP-LAP-XI-2026 Rev A.109.pdf"
    mkdirSync(path.join(dir, "deliverables", M), { recursive: true })
    writeFileSync(path.join(dir, "deliverables", M, legacyName), "legacy")
    const legacy = { path: deliverableRelPath(M, legacyName), format: "PDF" as const, docRev: "A", revisionNo: 109, sha256: sha(bytesOf("legacy")), latest: true, documentId: "d".repeat(24) }
    const r = copyToProject(input(dir))
    expect(r.ok).toBe(true)
    if (!r.ok) return
    // nothing new under the legacy folder; the legacy file is untouched and still reads as present
    expect(readdirSync(path.join(dir, "deliverables", M))).toEqual([legacyName])
    expect(readFileSync(path.join(dir, "deliverables", M, legacyName), "utf8")).toBe("legacy")
    expect(deliverablePath(dir, M, legacy.path)).toMatchObject({ ok: true, present: true })
    const merged = mergeRowDeliverables([legacy], r.files)
    expect(merged.list).toHaveLength(4)
    expect(merged.list.find((d) => d.path === legacy.path)!.latest).toBe(false)
    expect(merged.list.filter((d) => d.latest).every((d) => d.path.startsWith(`docs/${M}/11_deliverables/`))).toBe(true)
  })
})

describe("row 62: reply text (C-06)", () => {
  test("c62_reply_names_the_new_folder_and_the_mission_and_row", () => {
    const dir = project()
    const r = copyToProject(input(dir))
    if (!r.ok) throw new Error("copy expected")
    const lines = projectCopyLines({ ok: true, dir: r.dir, files: r.files, mission: M, row: "4", recorded: true })
    expect(lines[0]).toBe(`project copy: OK 3 files in docs/${M}/11_deliverables/ (row 4 deliverables updated)`)
    expect(lines).toContain(`  mission: ${M} row 4`)
    expect(lines.filter((l) => l.includes("sha256="))).toHaveLength(3)
    // not recorded: the mission line names no row
    const unrec = projectCopyLines({ ok: true, dir: r.dir, files: r.files, mission: M, row: null, recorded: false, note: "pass row on studio_render" })
    expect(unrec).toContain(`  mission: ${M} row none`)
    // a mission id that is not a safe token is not echoed
    expect(projectCopyLines({ ok: true, dir: r.dir, files: r.files, mission: "x<script>", row: "4", recorded: true }).join("\n")).not.toContain("<")
  })
})
