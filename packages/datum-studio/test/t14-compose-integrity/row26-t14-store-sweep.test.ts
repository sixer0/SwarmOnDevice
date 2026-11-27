// @ts-nocheck row 26 (T-14): submissions are free-form contract JSON.
// Swarm 1.3.5 row 26 (T-14, AC-T14-1, AC-T14-3): the real vendored submit pipeline on a temp SqliteStudioStore (no port).
// 1. datum-gsp at TERBIT with cover, control sheet and signature, then the saved studio_edit diagram of the live finding
//    (fixtures/input_studio_edit_1303.json, built into a v2 block by the MCP client's chapterOf) appended by a chapter
//    submit: at base the D-258 guard refuses it (research/02d_t14_repro.md E3); fixed, it is stored and the stored
//    revision reconstructs (composeRecomposer from the stored context, `verifyReconstruction`).
// 2. Parity sweep: every builtin template x NOTA, TERBIT, SERAH, with one unchecked diagram and one chart: the create
//    passes the guard (compose then recompose from the stored context gives the same sha), the stored revision
//    reconstructs, and an appended chapter with a second unchecked diagram passes too. This catches the next key that
//    compose reads but the stored context does not keep.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, readdirSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"

const PKG = path.resolve(import.meta.dir, "..", "..")
const VENDOR = path.join(PKG, "vendor")
const V = path.join(VENDOR, "src", "lib", "studio")
const TEMPLATES = path.join(PKG, "templates")
const WORK = realpathSync(mkdtempSync(path.join(tmpdir(), "row26-t14-")))
const ROOT = path.join(WORK, "datum-studio")
const ENV_KEYS = ["STUDIO_WORKSPACE_ROOT", "STUDIO_ASSETS_ROOT"] as const
const ENV_BEFORE = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]))
process.env.STUDIO_WORKSPACE_ROOT = ROOT
process.env.STUDIO_ASSETS_ROOT = path.join(V, "assets")

const INPUT = JSON.parse(readFileSync(path.join(import.meta.dir, "fixtures", "input_studio_edit_1303.json"), "utf8"))
const caller = { kind: "INTERNAL_AGENT", requester: "agent:row26-t14", agentId: "row26-t14", canWriteClassK: false } as const
const CHANGE = { what: "Menambah blok diagram swimlane.", why: "Uji T-14.", impact: "Gambar uji masuk ke bab 1." }
const t = (text: string) => ({ text })
const SOURCE = { text: "Data uji fiktif.", provenance: ["TERUKUR"] }
const CHART = { type: "chart", code: "P-01", data: { shape: "categorical", points: [{ label: "A", value: 3 }, { label: "B", value: 5 }] }, caption: t("Nilai per lokasi."), source: SOURCE }
const DIAGRAM = { type: "diagram", spec: { family: "flow", nodes: [{ id: "a", label: "Terima" }, { id: "b", label: "Periksa" }], edges: [{ from: "a", to: "b", label: "lalu" }], labels_verified: false }, caption: t("Alur uji."), source: SOURCE }
const FRONT = {
  cover: { type: "cover" },
  controlSheet: { type: "controlSheet", revisionHistory: [{ rev: "A", date: "2026-11-18", what: "Terbit pertama", by: "Uji" }], verificationChain: [{ layer: "1", role: "Penyusun", name: "Uji" }] },
  signature: { type: "signatureBlock", roles: [{ role: t("Disusun"), holder: t("Uji"), date: t("2026-11-18") }] },
}

let store: { requireReader(): { get<T>(s: string, p?: unknown[]): T } }
let closeHostStore: (s: unknown) => Promise<void>
let submit: Record<string, (...a: unknown[]) => Promise<any>>
let verifyReconstruction: (revisionId: string) => Promise<{ matches: boolean; recomposed: boolean; expectedSha256: string; actualSha256: string }>
let chapterOf: (...a: unknown[]) => Record<string, any> | null

beforeAll(async () => {
  ;(await import(path.join(V, "contract", "env.ts"))).resetStudioEnvCache()
  const bridge = await import(path.join(PKG, "src", "store-bridge", "index.ts"))
  closeHostStore = bridge.closeHostStore
  store = await bridge.openHostStore(ROOT, { release: "1.3.5", logFile: path.join(WORK, "logs", "store.jsonl") })
  ;(await import(path.join(V, "services", "templates", "index.ts"))).configureTemplateSource({ templatesDir: TEMPLATES, assetRepoRoot: VENDOR, release: "1.3.5" })
  submit = await import(path.join(V, "services", "submit", "index.ts"))
  verifyReconstruction = (await import(path.join(V, "services", "structure", "index.ts"))).verifyReconstruction
  chapterOf = (await import(path.join(VENDOR, "scripts", "studio", "mcp", "write-client.ts"))).chapterOf
}, 60_000)

afterAll(async () => {
  if (store) await closeHostStore(store)
  for (const k of ENV_KEYS) {
    if (ENV_BEFORE[k] === undefined) delete process.env[k]
    else process.env[k] = ENV_BEFORE[k]
  }
  ;(await import(path.join(V, "contract", "env.ts"))).resetStudioEnvCache()
})

function slotKeysOf(slug: string): Set<string> {
  const tpl = JSON.parse(readFileSync(path.join(TEMPLATES, `${slug}.json`), "utf8"))
  return new Set((tpl.skeleton?.slots ?? []).map((s: { slotKey: string }) => s.slotKey))
}

function docOf(slug: string, tier: string, folder: string, blocks: unknown[]) {
  const slots = slotKeysOf(slug)
  const sections: Record<string, unknown> = {}
  if (tier !== "NOTA") for (const [k, v] of Object.entries(FRONT)) if (slots.has(k)) sections[k] = structuredClone(v)
  sections.content = {
    type: "chapter",
    chapters: [
      { key: "1", title: t("Pendahuluan"), sections: [{ title: t("Ringkasan hasil uji"), blocks: [{ type: "paragraph", text: "Paragraf uji pertama tersimpan." }, ...structuredClone(blocks)] }] },
      { key: "2", title: t("Penutup"), sections: [{ title: t("Simpulan"), blocks: [{ type: "paragraph", text: "Uji selesai." }] }] },
    ],
  }
  return { $schema: "studio.doc/v2", template: { slug }, meta: { title: `Uji T-14 ${slug} ${tier}`, author: "Uji T14", source: "Data uji fiktif.", tier }, mission: { folder }, sections }
}

function revisionId(documentId: string, revisionNo: number): string {
  return store.requireReader().get<{ id: string }>("SELECT id FROM revision WHERE document_id = ? AND revision_no = ?", [documentId, revisionNo]).id
}

async function reconstructs(documentId: string, revisionNo: number): Promise<void> {
  const r = await verifyReconstruction(revisionId(documentId, revisionNo))
  expect(r.recomposed).toBe(true)
  expect(r.actualSha256).toBe(r.expectedSha256)
}

/** The diagram block exactly as studio_edit builds it from the saved input (write-client chapterOf). */
function savedDiagram(): Record<string, any> {
  const ch = chapterOf({ heading: "Ringkasan hasil uji", blocks: [INPUT.edits[0].append[0]] }, "1", "Pendahuluan", null, () => {}, "row26")
  const all = [...(ch?.sections ?? []).flatMap((s: { blocks: unknown[] }) => s.blocks), ...(ch?.blocks ?? []), ...(ch?.intro ?? [])]
  const d = all.find((b: { type?: string }) => b.type === "diagram")
  if (!d) throw new Error("chapterOf built no diagram block")
  return d
}

describe("T-14 datum-gsp TERBIT + control sheet + saved diagram (AC-T14-1)", () => {
  test("the chapter submit with the saved diagram is stored and the new revision reconstructs", async () => {
    const created = await submit.submitDocumentV2(caller, docOf("datum-gsp", "TERBIT", "2026-11-18_row26-gsp", [CHART]))
    const documentId = created.document.id
    expect(created.document.tier).toBe("TERBIT")
    const diagram = savedDiagram()
    expect(diagram.spec.labels_verified === true).toBe(false)
    const res = await submit.submitChapter(caller, {
      $schema: "studio.chapter/v2",
      target: { documentId },
      baseRevisionNo: 1,
      chapter: { key: "1", title: t("Pendahuluan"), sections: [{ title: t("Ringkasan hasil uji"), blocks: [{ type: "paragraph", text: "Paragraf uji pertama tersimpan." }, structuredClone(CHART), diagram] }] },
      change: CHANGE,
    })
    expect(res.revision.revisionNo).toBe(2)
    await reconstructs(documentId, 2)
    const snap = JSON.parse(store.requireReader().get<{ snapshot: string }>("SELECT snapshot FROM revision WHERE id = ?", [revisionId(documentId, 2)]).snapshot)
    expect(snap.doc.front.controlSheet.data.methodStatement.text).toContain("label belum diperiksa manusia")
    expect(Object.keys(snap.compose.params)).toContain("controlSheet.verificationChain")
  }, 60_000)
})

const SLUGS = readdirSync(TEMPLATES)
  .filter((f) => f.endsWith(".json") && !f.includes("preset") && f !== "catalog.json" && f !== "version-lock.json")
  .map((f) => f.replace(/\.json$/, ""))
  .sort()

describe("T-14 parity sweep: every template x tier, one unchecked diagram and one chart (AC-T14-3)", () => {
  test("the template list is the builtin set", () => {
    expect(SLUGS.length).toBeGreaterThanOrEqual(12)
    expect(SLUGS).toContain("datum-gsp")
  })
  for (const slug of SLUGS) {
    for (const tier of ["NOTA", "TERBIT", "SERAH"]) {
      test(`${slug} ${tier}: create and append pass the guard and reconstruct`, async () => {
        const folder = `2026-11-18_row26-${slug}-${tier.toLowerCase()}`
        const created = await submit.submitDocumentV2(caller, docOf(slug, tier, folder, [CHART, DIAGRAM]))
        const documentId = created.document.id
        expect(created.document.tier).toBe(tier)
        await reconstructs(documentId, 1)
        const res = await submit.submitChapter(caller, {
          $schema: "studio.chapter/v2",
          target: { documentId },
          baseRevisionNo: 1,
          chapter: { key: "2", title: t("Penutup"), sections: [{ title: t("Simpulan"), blocks: [{ type: "paragraph", text: "Uji selesai." }, structuredClone(DIAGRAM)] }] },
          change: CHANGE,
        })
        expect(res.revision.revisionNo).toBe(2)
        await reconstructs(documentId, 2)
      }, 60_000)
    }
  }
})
