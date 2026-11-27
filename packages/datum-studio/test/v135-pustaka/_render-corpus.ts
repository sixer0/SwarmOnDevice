// Row PU-2 (1.3.5, spec 04 §2.6, §2.8 AC-PUS-6): re-render of the stored-fixture corpus of AC-PUS-3 (`_corpus.ts`
// CORPUS) to HTML and DOCX, in process, with the template each fixture's own suite uses. For each output it records the
// visible text (HTML: fidelity `htmlText`; DOCX: `w:t` text paragraph by paragraph), the FIDELITY check of the
// output against the fixture's own snapshot, and the sha256 of the fixture file and of the composed snapshot before
// and after the render (the render must not write back). The base values were saved by the row before any vendor
// edit (fixtures/pu2-base-text.json, written by running this module at base).
import { createHash } from "node:crypto"
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"
import { strFromU8, unzipSync } from "fflate"
import type { NormDocSnapshot, ResolvedTemplate, StudioDocV1 } from "../../vendor/src/lib/studio/contract"
import { CORPUS } from "./_corpus"

const PKG = path.resolve(import.meta.dir, "..", "..")

export interface CorpusRender {
  name: string
  fileSha: [string, string]
  snapSha: [string, string]
  html: string
  docx: string[]
  fidelity: Record<"HTML" | "DOCX", { status: string; findings: string[] }>
}

const sha = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex")

function docxParagraphs(bytes: Uint8Array): string[] {
  const { decodeEntities } = FID!
  const xml = strFromU8(unzipSync(bytes)["word/document.xml"]!)
  const out: string[] = []
  for (const p of xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? []) {
    const t = [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => decodeEntities(m[1]!)).join("")
    if (t.trim()) out.push(t)
  }
  return out
}

let FID: typeof import("../../src/mcp-host/verify/fidelity") | undefined

export async function renderCorpus(): Promise<CorpusRender[]> {
  const K = await import("../ported/renderers/_kit")
  const R = await import("../engine-rev-a/row143a/_kit")
  FID = await import("../../src/mcp-host/verify/fidelity")
  const { assembleDocxDetailed } = await import("../../vendor/src/lib/studio/engine/docx/assemble")
  const { assembleHtml } = await import("../../vendor/src/lib/studio/engine/html/assemble")
  const out: CorpusRender[] = []
  for (const c of CORPUS) {
    const file = path.join(PKG, c.rel)
    const fileBefore = sha(readFileSync(file))
    const raw = JSON.parse(readFileSync(file, "utf8")) as Record<string, any>
    let snap: NormDocSnapshot
    let tpl: ResolvedTemplate
    if (c.kind === "v2") {
      // Inline assets (dataBase64) are stored by the host before compose: written to the workspace asset root under
      // their sha256 (the path the DOCX figure reader resolves) and replaced by their assetRef, as `_corpus.ts` does.
      for (const [k, a] of Object.entries((raw.assets ?? {}) as Record<string, any>)) {
        if (typeof a?.dataBase64 !== "string") continue
        const bytes = Buffer.from(a.dataBase64, "base64")
        const hex = sha(bytes)
        const dir = path.join(process.env.STUDIO_WORKSPACE_ROOT!, "assets")
        mkdirSync(dir, { recursive: true })
        writeFileSync(path.join(dir, `${hex}.${a.mime === "image/png" ? "png" : "jpg"}`), bytes)
        raw.assets[k] = { assetRef: `sha256:${hex}` }
      }
      snap = R.compose(raw)
      tpl = await R.template()
    } else {
      // The benchmark's raster figures are pinned by a shortened sha and their bytes are not in the repository, so the
      // DOCX image reader cannot load them: its `image` blocks are left out of this corpus render (base and head alike).
      if (c.kind === "v1-bench") dropImages(raw)
      snap = K.snapshotOf(raw as StudioDocV1)
      tpl = c.kind === "v1-serah" ? await K.fixtureTemplate("doc_serah_handover") : c.kind === "v1-bench" ? await K.benchmarkTemplate() : await K.canonicalTemplate()
    }
    const snapBefore = sha(JSON.stringify(snap))
    const html = await assembleHtml(K.makeCtx(snap, tpl).ctx, { preview: false })
    const docx = (await assembleDocxDetailed(K.makeCtx(snap, tpl).ctx)).bytes
    const expected = FID.fidelityExpectationFromSnapshot(snap)
    const fh = FID.checkHtmlFidelity(html, expected)
    const fd = FID.checkDocxFidelity(docx, expected)
    const f = (v: typeof fh) => ({ status: v.status, findings: v.findings.map((x) => JSON.stringify(x)) })
    out.push({
      name: c.name,
      fileSha: [fileBefore, sha(readFileSync(file))],
      snapSha: [snapBefore, sha(JSON.stringify(snap))],
      html: FID.htmlText(FID.parseMarkup(html, "html")).replace(/\s+/g, " ").trim(),
      docx: docxParagraphs(docx),
      fidelity: { HTML: f(fh), DOCX: f(fd) },
    })
  }
  return out
}

function dropImages(o: unknown): void {
  if (Array.isArray(o)) {
    for (let i = o.length - 1; i >= 0; i--) {
      if ((o[i] as { type?: unknown } | null)?.type === "image") o.splice(i, 1)
      else dropImages(o[i])
    }
    return
  }
  if (o && typeof o === "object") for (const v of Object.values(o)) dropImages(v)
}

/** Glyphs and label words of the marks that are no longer printed (TERUKUR, DITURUNKAN, ASUMSI; ID and EN). */
export const INTERNAL_GLYPHS = "■◈△"
export const INTERNAL_LABELS = ["TERUKUR", "DITURUNKAN", "ASUMSI", "MEASURED", "DERIVED", "ASSUMED"] as const

/**
 * Normalised text for the fidelity comparison: removes only the internal mark furniture, i.e. an internal glyph with
 * its generated label and one separator (" · " or ", ") next to it, and the PROVENANS / PROVENANCE key word, then all
 * whitespace and full stops (the DOCX table SOURCE line puts ". " before the key only when the text has no stop, so a
 * stop cannot be told apart from the author's by text alone; the fidelity test bounds the stops deleted by the number
 * of keys deleted). Applied to base and head alike.
 */
export function withoutInternalMarks(s: string): string {
  const lab = INTERNAL_LABELS.join("|")
  // No word boundary after the label: a derivation cell runs the label straight into the next cell's text. The key word
  // is matched in any case: the HTML writes "Provenans" and sets it in capitals with CSS.
  const mark = `[${INTERNAL_GLYPHS}][\\s\\u00a0]*(?:${lab})?`
  return s
    .replace(new RegExp(`[\\s\\u00a0]*[·,][\\s\\u00a0]*${mark}`, "gu"), "")
    .replace(new RegExp(`${mark}[\\s\\u00a0]*[·,]?`, "gu"), "")
    .replace(/\b(?:PROVENANS|PROVENANCE)/giu, "")
    .replace(/[\s\u00a0.]+/gu, "")
}
