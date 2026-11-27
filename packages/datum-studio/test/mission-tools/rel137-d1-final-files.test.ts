// Swarm 1.3.7 row 66 (B9 / D1, spec D SD-8, SD-9, 3.7, 3.8 X-03..X-07, 3.9; SEC x08, x09, x10; RC-24 X-06 + x09).
// "Where is the result": the final files of a mission (latest revision only, present only, one per document and format,
// PDF first, absolute paths) are returned as `finalFiles` by studio_mission_get and the set_status done reply, with one
// text line `final file: <absolute path>` each; studio_mission_export writes a fifth file README.md that links them by
// absolute path. A README.md without the generated marker line is the person's and is never written or backed up.
// Part 1 reads the store directly (no port). Part 2 runs through the REAL host server (streamable HTTP on 127.0.0.1,
// MCP SDK client), so it needs the command sandbox off (it binds port 0). Inputs are synthetic.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import path from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { sha256Hex } from "../../src/store/index.ts"
import type { NewMission, RowDeliverable } from "../../src/store/mission/index.ts"
import { readFinalFiles } from "../../src/mcp-host/mission/deliverables.ts"
import { EXPORT_FILES } from "../../src/mcp-host/mission/schemas.ts"
import { EXPORT_PATHS, README_MARKER, renderReadme } from "../../src/mcp-host/mission/export/render.ts"
import { row, seedDocument, U1, type Tx } from "../mc5-row-close-gate/_seed.ts"

const PKG = path.resolve(import.meta.dir, "..", "..")
const VENDOR = path.join(PKG, "vendor")
const TEMPLATES = path.join(PKG, "templates")
const BASE = path.join(process.env.REL137_D1_DIR ?? path.join(process.env.TMPDIR ?? "/private/tmp", "rel137d1"), "tests")
mkdirSync(BASE, { recursive: true })
const WORK = realpathSync(mkdtempSync(path.join(BASE, "d1-")))
const STORE = path.join(WORK, "datum-studio")
const LOG = path.join(WORK, "logs", "store.jsonl")
const HOME = path.join(WORK, "home")
const RES = path.join(WORK, "Swarm.app", "Contents", "Resources")
/** The calling session's folder (x-studio-caller-cwd), i.e. the host's fileRoot. */
const ROOT = path.join(HOME, "session-d1")
const OUTSIDE = path.join(WORK, "outside")
for (const d of [HOME, RES, ROOT, OUTSIDE]) mkdirSync(d, { recursive: true })

process.env.STUDIO_WORKSPACE_ROOT = STORE
process.env.STUDIO_ASSETS_ROOT = path.join(VENDOR, "src", "lib", "studio", "assets")
process.env.STUDIO_VENDOR_ROOT = VENDOR
delete process.env.STUDIO_MCP_FILE_ROOTS
delete process.env.INTERNAL_API_SECRET

const TOKEN = "d".repeat(16) + "0123456789abcdef".repeat(3)
const FACTS = { home: HOME, resourcesPath: RES, execPath: path.join(WORK, "Swarm.app", "Contents", "MacOS", "Swarm") }
const realFetch = globalThis.fetch
globalThis.fetch = (async () => {
  throw new Error("rel137 d1 test: globalThis.fetch must not be called by the host")
}) as unknown as typeof fetch

type S = Record<string, any>
type Mod = typeof import("../../src/mcp-host/index.ts")
let mod: Mod
let store: Awaited<ReturnType<Mod["openHostStore"]>>
let host: Awaited<ReturnType<Mod["startStudioHostServer"]>>
let swarm: Client
const log = () => undefined

async function call(name: string, args: Record<string, unknown>): Promise<S> {
  const r = await swarm.callTool({ name, arguments: args })
  return { ...((r.structuredContent ?? {}) as S), _text: (r.content as Array<{ text?: string }>).map((x) => x.text ?? "").join("\n") }
}
async function ok(name: string, args: Record<string, unknown>): Promise<S> {
  const r = await call(name, args)
  if (r.ok !== true) throw new Error(`${name} refused: ${JSON.stringify({ code: r.code, error: r.error, details: r.details })}`)
  return r
}
const tx = <R>(fn: (t: Tx) => R) => store.transaction(async (t) => fn(t as never))

let n = 0
/** A `document` mission (one row, approved by U1, running) whose project folder is `dir`. */
async function mission(dir: string, title = "Final files probe"): Promise<string> {
  const id = `2026-11-23_d1-m${++n}`
  mkdirSync(dir, { recursive: true })
  const doc: NewMission = { id, title, type: "document", owner: "master-controller", project: { dir }, rows: [row("1")], decisions: [U1] }
  await store.transaction(async (t) => store.missions.create(t, doc, { attested: true }))
  await store.transaction(async (t) => store.missions.approve(t, id, "U1"))
  await store.transaction(async (t) => store.missions.updateRows(t, id, [{ id: "1", status: "running" as const }]))
  return id
}

type Copy = { rev: number; format: "PDF" | "DOCX" | "HTML"; latest: boolean; legacy?: boolean; file?: boolean }
/** One owned document with `revs` revisions and the given project copies recorded on row 1 (files written unless file: false). */
async function deliverables(m: string, dir: string, revs: number, copies: readonly Copy[]): Promise<{ documentId: string; items: RowDeliverable[] }> {
  const d = await tx((t) => seedDocument(t, { mission: m, docKey: "row-1-laporan", revs }))
  const items = copies.map((c): RowDeliverable => {
    const name = `Laporan Uji 012-GSP-KT-XI-2026 Rev A.${String(c.rev).padStart(3, "0")}.${c.format.toLowerCase()}`
    const rel = c.legacy ? `deliverables/${m}/${name}` : `docs/${m}/11_deliverables/${name}`
    const bytes = `${m}-${c.rev}-${c.format}`
    if (c.file !== false) {
      mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
      writeFileSync(path.join(dir, rel), bytes)
    }
    return { path: rel, format: c.format, docRev: "A", revisionNo: c.rev, sha256: sha256Hex(bytes), latest: c.latest, documentId: d.documentId }
  })
  await tx((t) => store.missions.setRowDeliverables(t, m, "1", items))
  return { documentId: d.documentId, items }
}

beforeAll(async () => {
  ;(await import("../../vendor/src/lib/studio/contract/env")).resetStudioEnvCache()
  mod = (await import("../../src/mcp-host/index.ts")) as Mod
  store = await mod.openHostStore(STORE, { release: "1.3.7", logFile: LOG, missionGuard: true })
  mod.configureTemplateSource({ templatesDir: TEMPLATES, assetRepoRoot: VENDOR, release: "1.3.7" })
  host = await mod.startStudioHostServer({ store, token: TOKEN, hostname: "127.0.0.1", port: 0, log, facts: FACTS, extensions: mod.missionHostExtension(store, { log }) })
  swarm = new Client({ name: "rel137-d1-test", version: "0" })
  await swarm.connect(
    new StreamableHTTPClientTransport(new URL(host.url), {
      fetch: realFetch as never,
      requestInit: { headers: { authorization: `Bearer ${TOKEN}`, "x-studio-agent": "swarm", "x-studio-caller-cwd": encodeURIComponent(ROOT) } },
    }),
  )
})

afterAll(async () => {
  await swarm?.close().catch(() => undefined)
  await host?.close()
  mod?.configureTemplateSource(null)
  if (store) await mod.closeHostStore(store)
  ;(await import("../../vendor/src/lib/studio/contract/env")).resetStudioEnvCache()
  globalThis.fetch = realFetch
})

describe("rel137 row 66 (3.7): readFinalFiles = latest revision, present, one per format, PDF first, absolute", () => {
  test("renders in docs/<m>/11_deliverables: only the latest revision's files, absolute paths, order PDF DOCX HTML", async () => {
    const dir = path.join(ROOT, "p-latest")
    const m = await mission(dir)
    const d = await deliverables(m, dir, 2, [
      { rev: 1, format: "DOCX", latest: false },
      { rev: 1, format: "PDF", latest: false },
      { rev: 2, format: "HTML", latest: true },
      { rev: 2, format: "DOCX", latest: true },
      { rev: 2, format: "PDF", latest: true },
    ])
    const f = await tx((t) => readFinalFiles(t, m))
    expect(f.map((x) => x.format)).toEqual(["PDF", "DOCX", "HTML"])
    for (const x of f) {
      expect(path.isAbsolute(x.absolutePath)).toBe(true)
      expect(x.absolutePath).toBe(path.join(dir, x.path))
      expect(x.path.startsWith(`docs/${m}/11_deliverables/`)).toBe(true)
      expect(x.revisionNo).toBe(2)
      expect(x.docRev).toBe("A")
      expect(x.documentId).toBe(d.documentId)
      expect(typeof x.docNumber).toBe("string")
      expect(existsSync(x.absolutePath)).toBe(true)
    }
    expect(f.some((x) => x.path.includes("A.001"))).toBe(false)
  })

  test("a legacy-only mission lists its legacy copies (deliverables/<m>/)", async () => {
    const dir = path.join(ROOT, "p-legacy")
    const m = await mission(dir)
    await deliverables(m, dir, 1, [
      { rev: 1, format: "PDF", latest: true, legacy: true },
      { rev: 1, format: "DOCX", latest: true, legacy: true },
    ])
    const f = await tx((t) => readFinalFiles(t, m))
    expect(f.map((x) => [x.format, x.path])).toEqual([
      ["PDF", `deliverables/${m}/Laporan Uji 012-GSP-KT-XI-2026 Rev A.001.pdf`],
      ["DOCX", `deliverables/${m}/Laporan Uji 012-GSP-KT-XI-2026 Rev A.001.docx`],
    ])
    expect(f.every((x) => x.absolutePath === path.join(dir, x.path))).toBe(true)
  })

  test("none: no copies, a latest copy that is missing on disk, or only older revisions give []", async () => {
    const dir = path.join(ROOT, "p-none")
    const m = await mission(dir)
    expect(await tx((t) => readFinalFiles(t, m))).toEqual([])
    await deliverables(m, dir, 2, [
      { rev: 1, format: "PDF", latest: false },
      { rev: 2, format: "PDF", latest: true, file: false },
    ])
    expect(await tx((t) => readFinalFiles(t, m))).toEqual([])
  })
})

describe("rel137 row 66 (3.9): studio_mission_get and set_status done carry finalFiles and `final file:` lines", () => {
  test("get (default and include deliverables) returns finalFiles and one text line per file; none -> no key, no line", async () => {
    const dir = path.join(ROOT, "p-get")
    const m = await mission(dir)
    const empty = await ok("studio_mission_get", { mission: m, include: ["deliverables"] })
    expect("finalFiles" in empty).toBe(false)
    expect(empty._text).not.toContain("final file:")
    await deliverables(m, dir, 2, [
      { rev: 1, format: "PDF", latest: false },
      { rev: 2, format: "PDF", latest: true },
      { rev: 2, format: "DOCX", latest: true },
    ])
    for (const args of [{ mission: m }, { mission: m, include: ["deliverables"] }]) {
      const g = await ok("studio_mission_get", args)
      expect(g.finalFiles.map((x: S) => x.absolutePath)).toEqual([
        path.join(dir, "docs", m, "11_deliverables", "Laporan Uji 012-GSP-KT-XI-2026 Rev A.002.pdf"),
        path.join(dir, "docs", m, "11_deliverables", "Laporan Uji 012-GSP-KT-XI-2026 Rev A.002.docx"),
      ])
      const lines = g._text.split("\n").filter((l: string) => l.startsWith("  final file: "))
      expect(lines).toEqual(g.finalFiles.map((x: S) => `  final file: ${x.absolutePath}`))
    }
    const narrow = await ok("studio_mission_get", { mission: m, include: ["rows"] })
    expect("finalFiles" in narrow).toBe(false)
  })

  test("set_status done reply carries finalFiles and the `final file:` lines", async () => {
    const dir = path.join(ROOT, "p-done")
    const m = await mission(dir)
    await deliverables(m, dir, 1, [{ rev: 1, format: "PDF", latest: true }])
    // running -> blocked -> dropped (running -> dropped is not a row transition); the copies stay recorded on the row.
    await tx((t) => store.missions.updateRows(t, m, [{ id: "1", status: "blocked", note: "blocked for the row 66 test" }]))
    await tx((t) => store.missions.updateRows(t, m, [{ id: "1", status: "dropped", note: "dropped for the row 66 test", decision: "U1" }]))
    const r = await ok("studio_mission_set_status", { mission: m, to: "done" })
    const abs = path.join(dir, "docs", m, "11_deliverables", "Laporan Uji 012-GSP-KT-XI-2026 Rev A.001.pdf")
    expect(r.finalFiles.map((x: S) => x.absolutePath)).toEqual([abs])
    expect(r._text).toContain(`\n  final file: ${abs}`)
  })
})

describe("rel137 row 66 (3.8): README.md export file with absolute links", () => {
  test("X-04: readme is the fifth export key and the default exports all five", () => {
    expect([...EXPORT_FILES]).toEqual(["blueprint", "status", "decisions", "delegation", "readme"])
    expect(EXPORT_PATHS.readme).toBe("README.md")
  })

  test("X-05 / X-07: README links the latest files by absolute path; status_tasks lists the same lines; records linked relatively", async () => {
    const dir = ROOT
    const m = await mission(dir, "Laporan uji final")
    await deliverables(m, dir, 2, [
      { rev: 1, format: "PDF", latest: false },
      { rev: 2, format: "PDF", latest: true },
      { rev: 2, format: "DOCX", latest: true },
    ])
    const w = await ok("studio_mission_export", { mission: m, write: true })
    expect(w.files.map((f: S) => f.path)).toContain(`docs/${m}/README.md`)
    const readme = readFileSync(path.join(ROOT, "docs", m, "README.md"), "utf8")
    const pdf = path.join(dir, "docs", m, "11_deliverables", "Laporan Uji 012-GSP-KT-XI-2026 Rev A.002.pdf")
    const docx = path.join(dir, "docs", m, "11_deliverables", "Laporan Uji 012-GSP-KT-XI-2026 Rev A.002.docx")
    const lines = readme.split("\n")
    expect(lines[0]).toBe(README_MARKER)
    expect(lines[0]).toBe("<!-- generated by studio_mission_export; hand edits go in another file -->")
    expect(readme).toContain("# Laporan uji final")
    expect(readme).toContain(`Mission ${m} (document), status running.`)
    expect(readme).toContain("## Final files (latest revision)")
    const links = lines.filter((l) => l.startsWith("- PDF ") || l.startsWith("- DOCX "))
    expect(links).toEqual([`- PDF Rev A.002: [Laporan Uji 012-GSP-KT-XI-2026 Rev A.002.pdf](<${pdf}>)`, `- DOCX Rev A.002: [Laporan Uji 012-GSP-KT-XI-2026 Rev A.002.docx](<${docx}>)`])
    expect(readme).not.toContain("A.001")
    expect(readme).toContain("## Records")
    for (const k of ["blueprint", "status", "decisions", "delegation"] as const) expect(readme).toContain(`](${EXPORT_PATHS[k]})`)
    const status = readFileSync(path.join(ROOT, "docs", m, "status_tasks.md"), "utf8")
    expect(status).toContain("Final files (latest revision):")
    for (const l of links) expect(status).toContain(l)
  })

  test("X-05: no final files -> `None yet.`; status_tasks gets no final-files list", async () => {
    const m = await mission(ROOT)
    const p = await ok("studio_mission_export", { mission: m, files: ["readme", "status"] })
    const readme = p.files.find((f: S) => f.path.endsWith("README.md")).markdown as string
    expect(readme).toContain("## Final files (latest revision)\n\nNone yet.")
    const status = p.files.find((f: S) => f.path.endsWith("status_tasks.md")).markdown as string
    expect(status).not.toContain("Final files (latest revision):")
  })

  test("X-06: a hand-written README.md (no marker) is skipped: not written, not backed up, named in skipped and the text", async () => {
    const m = await mission(ROOT)
    const mine = path.join(ROOT, "docs", m, "README.md")
    mkdirSync(path.dirname(mine), { recursive: true })
    writeFileSync(mine, "# My own notes\n")
    for (const overwrite of [false, true]) {
      const w = await ok("studio_mission_export", { mission: m, write: true, overwrite })
      expect(w.skipped).toEqual(["README.md"])
      expect(w._text).toContain("README.md is hand-written; final files are listed in status_tasks.md")
      expect(w.files.some((f: S) => f.path.endsWith("README.md"))).toBe(false)
      expect(readFileSync(mine, "utf8")).toBe("# My own notes\n")
      expect(existsSync(path.join(ROOT, "docs", m, ".bak")) && readdirSync(path.join(ROOT, "docs", m, ".bak")).some((x) => x.startsWith("README.md"))).toBe(false)
    }
  })

  test("x09_marked_readme_backed_up_on_overwrite", async () => {
    const m = await mission(ROOT)
    const first = await ok("studio_mission_export", { mission: m, write: true, files: ["readme"] })
    const readme = path.join(ROOT, "docs", m, "README.md")
    const edited = `${readFileSync(readme, "utf8")}\nA line the person added.\n`
    writeFileSync(readme, edited)
    const again = await call("studio_mission_export", { mission: m, write: true, files: ["readme"] })
    expect(again.code).toBe("FILE_EXISTS")
    const w = await ok("studio_mission_export", { mission: m, write: true, overwrite: true, files: ["readme"] })
    expect(first.files.length).toBe(1)
    const f = w.files.find((x: S) => x.path.endsWith("README.md"))
    expect(typeof f.backup).toBe("string")
    expect(readFileSync(path.join(ROOT, f.backup), "utf8")).toBe(edited)
    expect(readFileSync(readme, "utf8").split("\n")[0]).toBe(README_MARKER)
  })

  test("x10_readme_link_escapes_markdown", async () => {
    const dir = path.join(ROOT, "x10 [a]")
    const m = await mission(dir, "Plan](javascript:alert(1)) <b>bold</b> # head")
    await deliverables(m, dir, 1, [{ rev: 1, format: "PDF", latest: true }])
    const safeDir = path.join(ROOT, "x10 (ok)")
    const m2 = await mission(safeDir)
    await deliverables(m2, safeDir, 1, [{ rev: 1, format: "PDF", latest: true }])
    const p = await ok("studio_mission_export", { mission: m, files: ["readme"] })
    const readme = p.files[0].markdown as string
    // the title is inert text: no link, no HTML, no second heading
    expect(readme).not.toMatch(/(?<!\\)\]\(javascript:/)
    expect(readme).toContain("# Plan\\](javascript:alert(1)) &lt;b&gt;bold&lt;/b&gt; \\# head")
    expect(readme).not.toContain("<b>")
    expect(readme.split("\n").filter((l) => l.startsWith("#")).length).toBe(3)
    // an absolute path outside the safe characters is never a link target
    const line = readme.split("\n").find((l) => l.startsWith("- PDF "))!
    expect(line).not.toContain("](<")
    expect(line).toContain("path not shown")
    const g = await ok("studio_mission_get", { mission: m })
    expect(g._text).not.toContain("final file:")
    expect(g.finalFiles.length).toBe(1)
    // a safe path with spaces and parentheses stays one link inside angle brackets
    const r2 = (await ok("studio_mission_export", { mission: m2, files: ["readme"] })).files[0].markdown as string
    expect(r2).toContain(`](<${path.join(safeDir, "docs", m2, "11_deliverables", "Laporan Uji 012-GSP-KT-XI-2026 Rev A.001.pdf")}>)`)
    // renderReadme refuses a link whose target holds a line break or an angle bracket
    const evil = renderReadme(
      { id: m, title: "t", type: "document", status: "running" },
      [{ documentId: "d", docNumber: "n", format: "PDF", docRev: "A", revisionNo: 1, path: "docs/x/11_deliverables/a.pdf", absolutePath: "/tmp/a>\n# x.pdf" }],
    )
    expect(evil).not.toContain("](<")
    expect(evil.split("\n").filter((l) => l.startsWith("# ")).length).toBe(1)
  })
})

describe("rel137 row 66 (X-03): export base is the mission's project folder when it is inside the session folder", () => {
  test("project folder inside the session folder: files go to <project>/docs/<m>/ and the reply names that base", async () => {
    const dir = path.join(ROOT, "p-base")
    const m = await mission(dir)
    const w = await ok("studio_mission_export", { mission: m, write: true, files: ["status"] })
    expect(existsSync(path.join(dir, "docs", m, "status_tasks.md"))).toBe(true)
    expect(existsSync(path.join(ROOT, "docs", m))).toBe(false)
    expect(w._text).toContain(path.join(dir, "docs", m))
  })

  test("an older export only under the session folder keeps the session folder", async () => {
    const dir = path.join(ROOT, "p-old")
    const m = await mission(dir)
    mkdirSync(path.join(ROOT, "docs", m), { recursive: true })
    writeFileSync(path.join(ROOT, "docs", m, "status_tasks.md"), "# old\n")
    await ok("studio_mission_export", { mission: m, write: true, overwrite: true, files: ["status"] })
    expect(existsSync(path.join(dir, "docs", m))).toBe(false)
    expect(readFileSync(path.join(ROOT, "docs", m, "status_tasks.md"), "utf8")).not.toBe("# old\n")
  })

  test("x08_project_dir_outside_fileRoot_falls_back", async () => {
    const dir = path.join(OUTSIDE, "p-out")
    const m = await mission(dir)
    const w = await ok("studio_mission_export", { mission: m, write: true, files: ["status"] })
    expect(existsSync(path.join(dir, "docs"))).toBe(false)
    expect(existsSync(path.join(ROOT, "docs", m, "status_tasks.md"))).toBe(true)
    expect(w._text).toContain(path.join(ROOT, "docs", m))
  })
})
