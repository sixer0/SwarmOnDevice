// Swarm 1.3.5 row RV-1b (spec 04 §1.3 "Fidelity effect on re-render of stored revisions"; AC-REV-5).
//
// A revision stored and rendered before 1.3.5 printed the letter on its face (`REV A`). Re-rendered with 1.3.5 it
// prints `REV A.<NNN>`: other bytes. Required: the stored revision is read, never written (snapshot, snapshot_sha256,
// input_sha256, structure_sha256, doc_rev, revision_no read back equal); the re-render adds a NEW output row and file
// (row 43a, C92) and leaves the old row and its output_verification record unchanged and still verifying; the
// FIDELITY check gives 0 findings on the re-render; two re-renders in one build are byte-identical (same row reused).
//
// The 1.3.4 face is emulated by replacing the face helper module with one that returns no code (bun mock.module);
// with no code every face site prints exactly what 1.3.4 printed (measured byte-identical against the tree with the
// RV-1b edits reverted, implementation/rv1b_base_face_sha.json). The file NAME of that first output is already the
// RV-1a form; the name change of re-renders is RV-1a's (AC-REV-3) and not asserted here.
//
// One process under bun; real store, host, MCP client and render bridge; fake PageEngine only. Needs the command
// sandbox off (127.0.0.1 port + Unix socket). No network, no model.
import { afterAll, beforeAll, expect, mock, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, realpathSync } from "node:fs"
import path from "node:path"
import { unzipSync } from "fflate"
import { startRenderBridge } from "../../../desktop/src/main/datum-render/index.ts"
import { renderWebPreferences } from "../../../desktop/src/main/datum-render/pages.ts"
import { resetBridgePdfReadiness } from "../../vendor/src/lib/studio/services/render"
import * as face from "../../vendor/src/lib/studio/engine/front/revision-face"
import { checkDocxFidelity, checkHtmlFidelity, fidelityExpectationFromSnapshot } from "../../src/mcp-host/verify/fidelity"
import { realPdf, realPng, sha256File, sheetsOf, startHost, type Host } from "../retrieval/scenario.ts"

type S = Record<string, any>
const PKG = path.resolve(import.meta.dir, "..", "..")
const DESKTOP = path.resolve(PKG, "..", "desktop")
const BASE = path.join(process.env.ROW43_BASE ?? "/private/tmp/claude-501/row43", "rv1b")
mkdirSync(BASE, { recursive: true })
const WORK = realpathSync(mkdtempSync(path.join(BASE, "r-")))
const STORE = path.join(WORK, "datum-studio")
const REAL_FACE = { faceRevisionCode: face.faceRevisionCode, faceRevisionCodeOf: face.faceRevisionCodeOf }
const FACE_MODULE = path.join(PKG, "vendor", "src", "lib", "studio", "engine", "front", "revision-face.ts")

let bridge: Awaited<ReturnType<typeof startRenderBridge>>
let h: Host
const realFetch = globalThis.fetch

beforeAll(async () => {
  globalThis.fetch = (async () => {
    throw new Error("rv1b re-render test: globalThis.fetch must not be called")
  }) as unknown as typeof fetch
  bridge = await startRenderBridge({
    fontsDir: path.join(DESKTOP, "datum", "datum-house-style", "assets", "fonts"),
    log: () => {},
    baseDir: WORK,
    engine: {
      async png(job: { width: number; height: number }) {
        return realPng(Math.max(1, Math.round(job.width)), Math.max(1, Math.round(job.height)), 0xff)
      },
      async pdf(job: { html: string; widthMm: number; heightMm: number }) {
        return realPdf(Math.max(1, sheetsOf(job.html)), job.widthMm, job.heightMm)
      },
      async evaluate() {
        throw new Error("layout measurement is not part of this fake")
      },
      info: () => {
        const raster = renderWebPreferences("raster") as S
        return { electron: "fake-rv1b", chrome: "fake-rv1b", partition: "datum-render", sandbox: raster.sandbox, contextIsolation: raster.contextIsolation, nodeIntegration: raster.nodeIntegration, javascriptContent: raster.javascript, network: "blocked" }
      },
    } as never,
  })
  h = await startHost({ phase: "V", pkg: PKG, storeRoot: STORE, work: WORK } as never, (l) => console.log(`[rv1b] ${l}`))
  process.env.DATUM_RENDER_SOCKET = bridge.env.DATUM_RENDER_SOCKET
  process.env.DATUM_RENDER_TOKEN = bridge.env.DATUM_RENDER_TOKEN
  resetBridgePdfReadiness()
}, 120_000)

afterAll(async () => {
  mock.module(FACE_MODULE, () => REAL_FACE)
  await h?.stop()
  await bridge?.close()
  delete process.env.DATUM_RENDER_SOCKET
  delete process.env.DATUM_RENDER_TOKEN
  globalThis.fetch = realFetch
})

const dec = new TextDecoder()
const docxPart = (file: string, name: string): string => {
  const files = unzipSync(readFileSync(file))
  return files[name] ? dec.decode(files[name]) : ""
}

test("RV-1b AC-REV-5: re-render of a revision rendered with the 1.3.4 face keeps stored data, adds a new output, keeps the old one verifying", async () => {
  const created = await h.call("studio_document_create", { template: "datum-nota", mission: "2026-11-19_rv1b", docKey: "nota-muka", title: "Nota muka revisi" })
  expect(created.ok).toBe(true)
  const id = String(created.documentId)
  const rev = () => Number(h.sql<{ n: number }>("SELECT current_revision_no AS n FROM document WHERE id = ?", [id])[0].n)
  const imp = await h.call("studio_chapter_import_markdown", { documentId: id, chapterKey: "1", markdown: "# Uji\n\nPompa hidran diuji tekanan pada 12 bar selama 30 menit.\n", submit: true, baseRevisionNo: rev() })
  expect(imp.ok).toBe(true)
  const n = rev()
  type RevRow = { snapshot: string; snapshot_sha256: string; input_sha256: string; structure_sha256: string | null; doc_rev: string; revision_no: number; template_version_id: string }
  const revRow = () => h.sql<RevRow>("SELECT snapshot, snapshot_sha256, input_sha256, structure_sha256, doc_rev, revision_no, template_version_id FROM revision WHERE document_id = ? AND revision_no = ?", [id, n])[0]
  const stored = revRow()
  const letter = stored.doc_rev
  const code = `${letter}.${String(n).padStart(3, "0")}`

  type Out = { id: string; rel_path: string; file_name: string; sha256: string; render_job_id: string; time_created: number; format: string }
  const rowOf = (fileId: unknown) => h.sql<Out>("SELECT id, rel_path, file_name, sha256, render_job_id, time_created, format FROM output_file WHERE id = ?", [fileId])[0]
  const verRow = (fileId: unknown) => h.sql<S>("SELECT * FROM output_verification WHERE output_file_id = ?", [fileId])[0]
  const docRows = () => Number(h.sql<{ n: number }>("SELECT count(*) AS n FROM output_file WHERE document_id = ?", [id])[0].n)
  const render = async () => {
    const r = await h.call("studio_render", { documentId: id, revisionNo: n, formats: ["docx", "html"] })
    expect(r.ok).toBe(true)
    const outs = (r.outputs ?? []) as S[]
    const by = (f: string) => outs.find((o) => String(o.format).toLowerCase() === f && String(o.role ?? "PRIMARY") === "PRIMARY")!
    return { docx: by("docx"), html: by("html") }
  }

  // 1. The 1.3.4 face (no code at any face site).
  mock.module(FACE_MODULE, () => ({ faceRevisionCode: () => undefined, faceRevisionCodeOf: () => undefined }))
  const old = await render()
  const oldDocx = rowOf(old.docx.id)
  const oldHtml = rowOf(old.html.id)
  const oldCore = docxPart(path.join(STORE, oldDocx.rel_path), "docProps/core.xml")
  expect(oldCore).toContain(`· REV ${letter} ·`)
  expect(oldCore).not.toContain(`REV ${code}`)
  const v1 = await h.call("studio_file_verify", { fileId: old.docx.id, expectedSha256: old.docx.sha256 })
  expect(v1.ok).toBe(true)
  expect(v1.verified).toBe(true)
  const oldVerDocx = verRow(old.docx.id)
  const oldVerHtml = verRow(old.html.id)
  const rowsAfterOld = docRows()

  // 2. The 1.3.5 face.
  mock.module(FACE_MODULE, () => REAL_FACE)
  const re1 = await render()
  const re2 = await render()
  const rowsAfterRe = docRows()
  const newDocx = rowOf(re1.docx.id)
  const newHtmlFile = path.join(STORE, rowOf(re1.html.id).rel_path)
  const newCore = docxPart(path.join(STORE, newDocx.rel_path), "docProps/core.xml")
  const newHtml = readFileSync(newHtmlFile, "utf8")

  const evidence = {
    revisionNo: n,
    code,
    old: { docx: old.docx.sha256, html: old.html.sha256, name: oldDocx.file_name },
    re1: { docx: re1.docx.sha256, html: re1.html.sha256, name: newDocx.file_name },
    re2: { docx: re2.docx.sha256, html: re2.html.sha256 },
    rows: { afterOld: rowsAfterOld, afterRe: rowsAfterRe },
  }
  console.log(`[rv1b] evidence ${JSON.stringify(evidence)}`)

  // The new face is on the re-render, drawn from the stored number (render.ts naming.revisionNo -> ctx.revisionNo).
  expect(newCore).toContain(`REV ${code}`)
  // HTML register (screen foot `REV <b>A.002</b>` and the paged @page boxes); the 1.3.4 output has no code.
  expect(newHtml.includes(`>${code}<`) && newHtml.includes(`"${code}"`)).toBe(true)
  expect(readFileSync(path.join(STORE, oldHtml.rel_path), "utf8").includes(code)).toBe(false)
  expect(newHtml).toContain(`<meta name="studio:revision" content="${letter}">`)
  // Other bytes: NEW rows (one per format), the old rows untouched by id, path, sha and job.
  expect(re1.docx.sha256).not.toBe(old.docx.sha256)
  expect(re1.html.sha256).not.toBe(old.html.sha256)
  expect(re1.docx.id).not.toBe(old.docx.id)
  expect(rowsAfterRe).toBe(rowsAfterOld + 2)
  expect(rowOf(old.docx.id)).toEqual(oldDocx)
  expect(rowOf(old.html.id)).toEqual(oldHtml)
  expect(sha256File(path.join(STORE, oldDocx.rel_path))).toBe(old.docx.sha256)
  expect(sha256File(path.join(STORE, oldHtml.rel_path))).toBe(old.html.sha256)
  // Its verification record is unchanged and the old file still verifies against its own recorded sha256.
  expect(verRow(old.docx.id)).toEqual(oldVerDocx)
  expect(verRow(old.html.id)).toEqual(oldVerHtml)
  const v1again = await h.call("studio_file_verify", { fileId: old.docx.id, expectedSha256: old.docx.sha256 })
  expect(v1again.ok).toBe(true)
  expect(v1again.verified).toBe(true)
  const v2 = await h.call("studio_file_verify", { fileId: re1.docx.id, expectedSha256: re1.docx.sha256 })
  expect(v2.ok).toBe(true)
  expect(v2.verified).toBe(true)
  // Two re-renders in one build: byte-identical, the same rows reused.
  expect(re2.docx.sha256).toBe(re1.docx.sha256)
  expect(re2.html.sha256).toBe(re1.html.sha256)
  expect(re2.docx.id).toBe(re1.docx.id)
  // Stored data read back equal (the revision row is read, never written).
  expect(revRow()).toEqual(stored)
  // FIDELITY on the re-render: 0 findings (the face is engine text, never expected content).
  const expected = fidelityExpectationFromSnapshot(JSON.parse(stored.snapshot))
  const fd = checkDocxFidelity(readFileSync(path.join(STORE, newDocx.rel_path)), expected) as S
  const fh = checkHtmlFidelity(newHtml, expected) as S
  console.log(`[rv1b] fidelity docx ${JSON.stringify({ status: fd.status, findings: (fd.findings ?? []).length })} html ${JSON.stringify({ status: fh.status, findings: (fh.findings ?? []).length })}`)
  expect(fd.findings ?? []).toEqual([])
  expect(fh.findings ?? []).toEqual([])
  expect(fd.status).toBe("PASS")
  expect(fh.status).toBe("PASS")
}, 240_000)
