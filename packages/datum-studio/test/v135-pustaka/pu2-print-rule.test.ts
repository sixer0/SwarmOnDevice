// Row PU-2 (Swarm 1.3.5; owner decisions U12, U16; spec 04 §2.3, AC-PUS-5): the print rule. Only external marks are
// printed, PEMASOK ◇ (EN VENDOR) and PUSTAKA ◫ (EN PUBLISHED), with their glyph and label; TERUKUR, DITURUNKAN and
// ASUMSI stay in the data and print no glyph and no generated label. HTML and DOCX twins are checked on one document
// that carries a rail line of each of the five marks, an internal mark line with its own text, a rail of internal
// marks only, a SOURCE line with all five, a SOURCE line with internal marks only, a derivation with internal and
// external marks, and an assumption. Diagram node glyphs follow the same rule. Pure render path, no store, no browser.
import { beforeAll, describe, expect, it } from "bun:test"
import { strFromU8, unzipSync } from "fflate"
import { useStudioEnv } from "../ported/_env"
import type { NormDocSnapshot, ResolvedTemplate, StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"

useStudioEnv()
const { PROVENANCE_MARKS } = await import("../../vendor/src/lib/studio/contract/enums")
const { assembleDocxDetailed } = await import("../../vendor/src/lib/studio/engine/docx/assemble")
const { assembleHtml } = await import("../../vendor/src/lib/studio/engine/html/assemble")
const { composeV2 } = await import("../../vendor/src/lib/studio/services/compose")
const { buildDiagramSvgRaw } = await import("../../vendor/src/lib/studio/engine/diagram/build")
const S = await import("../ported/structure/_kit")
const K = await import("../ported/renderers/_kit")
const FID = await import("../../src/mcp-host/verify/fidelity")

const INTERNAL_GLYPHS = /[■◈△]/u
const LABELS = {
  ID: { printed: ["PEMASOK", "PUSTAKA"], internal: ["TERUKUR", "DITURUNKAN", "ASUMSI"] },
  EN: { printed: ["VENDOR", "PUBLISHED"], internal: ["MEASURED", "DERIVED", "ASSUMED"] },
} as const
const t = (text: string) => ({ text })

function printDoc(lang: "ID" | "EN"): Record<string, any> {
  const d = S.e1()
  d.meta = { ...d.meta, language: lang }
  d.register = {
    p1: { v: 5, dec: 1, unit: "kW", mark: "DITURUNKAN", src: "Meter log" },
  }
  d.sections.content.chapters[1].sections[0].blocks = [
    { type: "paragraph", text: "The rail lists every mark.", rail: PROVENANCE_MARKS.map((mark) => ({ kind: "mark", mark })) },
    { type: "paragraph", text: "An internal mark line with its own text.", rail: [{ kind: "mark", mark: "TERUKUR", text: "Field log 2026-10-20" }] },
    { type: "paragraph", text: "Only internal marks in this rail.", rail: [{ kind: "mark", mark: "TERUKUR" }, { kind: "mark", mark: "ASUMSI" }] },
    { type: "assumptionInline", asmId: "ASM-FAS-01", text: "Sixteen operating hours per day.", impact: "The interval shortens." },
    {
      type: "table",
      caption: t("Transformer oil temperature"),
      columns: [{ role: "text" }, { role: "numeral", unit: "°C" }],
      rows: [{ kind: "header", cells: [t("Unit"), t("Temperature")] }, { cells: [t("TD-1"), t("68")] }],
      source: { text: "All five marks", provenance: [...PROVENANCE_MARKS] },
    },
    {
      type: "table",
      caption: t("Transformer load"),
      columns: [{ role: "text" }, { role: "numeral", unit: "kW" }],
      rows: [{ kind: "header", cells: [t("Unit"), t("Load")] }, { cells: [t("TD-1"), t("5")] }],
      source: { text: "Internal marks only", provenance: ["TERUKUR", "DITURUNKAN"] },
    },
    {
      type: "derivation",
      title: t("Load check"),
      lines: [
        { label: t("Current"), value: t("100 A"), mark: "TERUKUR" },
        { label: t("Rated power"), value: t("6 kW"), mark: "PUSTAKA" },
      ],
      result: { label: t("Power"), expr: "p1", registerKey: "p1" },
      verdict: { label: t("Status"), registerKey: "p1", limit: 10 },
      closing: t("If the current changes, recompute the power."),
    },
  ]
  return d
}

function compose(lang: "ID" | "EN"): NormDocSnapshot {
  const slots = S.datumSlots()
  return composeV2({ source: S.merge(printDoc(lang), undefined, { slots }).doc, skeleton: S.skeletonInput(slots), params: S.defaultParams() }).snapshot as unknown as NormDocSnapshot
}

const docxParas = (xml: string) =>
  (xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) ?? []).map((p) => ({ xml: p, text: [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("") }))
const present = (text: string, labels: readonly string[]) => labels.filter((l) => new RegExp(`(?<![\\p{L}\\p{N}])${l}(?![\\p{L}\\p{N}])`, "u").test(text))

describe("PU-2 print rule (AC-PUS-5), HTML and DOCX twins", () => {
  let tpl: ResolvedTemplate
  const out = {} as Record<"ID" | "EN", { html: string; htmlText: string; xml: string; docxText: string }>
  beforeAll(async () => {
    tpl = await K.canonicalTemplate()
    for (const lang of ["ID", "EN"] as const) {
      const snap = compose(lang)
      const html = await assembleHtml(K.makeCtx(snap, tpl).ctx, { preview: false })
      const xml = strFromU8(unzipSync((await assembleDocxDetailed(K.makeCtx(snap, tpl).ctx)).bytes)["word/document.xml"]!)
      out[lang] = { html, htmlText: FID.htmlText(FID.parseMarkup(html, "html")), xml, docxText: docxParas(xml).map((p) => p.text).join("\n") }
    }
  }, 120_000)

  for (const lang of ["ID", "EN"] as const) {
    it(`${lang}: ◇ and ◫ with their labels print; no ■ ◈ △ glyph and no internal label in HTML or DOCX`, () => {
      for (const text of [out[lang].htmlText, out[lang].docxText]) {
        expect(text).toContain("◇")
        expect(text).toContain("◫")
        expect(present(text, LABELS[lang].printed)).toEqual([...LABELS[lang].printed])
        expect(text).not.toMatch(INTERNAL_GLYPHS)
        expect(present(text, LABELS[lang].internal)).toEqual([])
      }
    })

    it(`${lang}: the assumption keeps its ID and impact lines; an internal mark line keeps its own text`, () => {
      for (const text of [out[lang].htmlText, out[lang].docxText]) {
        expect(text).toContain("ASM-FAS-01")
        expect(text).toContain("The interval shortens.")
        expect(text).toContain("Field log 2026-10-20")
      }
    })

    it(`${lang}: a SOURCE line with internal marks only has no PROVENANS key`, () => {
      const key = lang === "EN" ? /PROVENANCE/i : /PROVENANS/i
      const html = out[lang].htmlText.replace(/\s+/g, " ")
      const htmlAfter = html.slice(html.indexOf("Internal marks only"))
      expect(htmlAfter.slice(0, 60)).not.toMatch(key)
      const docxLine = docxParas(out[lang].xml).find((p) => p.text.includes("Internal marks only"))!
      expect(docxLine.text).not.toMatch(key)
      const allFive = docxParas(out[lang].xml).find((p) => p.text.includes("All five marks"))!
      expect(allFive.text).toMatch(key)
    })
  }

  it("no empty rail line: every HTML rail line and every DOCX framePr chip has text", () => {
    for (const lang of ["ID", "EN"] as const) {
      for (const m of out[lang].html.matchAll(/<p\b[^>]*class="[^"]*st-rail-line[^"]*"[^>]*>([\s\S]*?)<\/p>/g)) {
        expect(m[1]!.replace(/<[^>]+>/g, "").trim().length).toBeGreaterThan(0)
      }
      for (const p of docxParas(out[lang].xml).filter((x) => x.xml.includes("<w:framePr "))) expect(p.text.trim().length).toBeGreaterThan(0)
    }
  })

  it("a rail whose lines are all internal renders as no rail (plain host, HTML and DOCX)", () => {
    const { html, xml } = out.ID
    const at = html.indexOf("Only internal marks in this rail.")
    const before = html.slice(html.lastIndexOf("<", html.lastIndexOf("<p", at)), at)
    expect(before).toContain("data-block")
    expect(html.slice(at, html.indexOf("</p>", at) + 40)).not.toContain("st-rail")
    const paras = docxParas(xml)
    const host = paras.findIndex((p) => p.text === "Only internal marks in this rail.")
    expect(host).toBeGreaterThanOrEqual(0)
    expect(paras[host + 1]!.xml).not.toContain("<w:framePr ")
  })

  it("the rail glyph of PUSTAKA takes ink400 #6B7783 in both twins (no marks.pustaka.colour param)", () => {
    const span = /<span\b[^>]*\bst-rail-glyph\b[^>]*data-mark="PUSTAKA"[^>]*>/.exec(out.ID.html)?.[0] ?? ""
    expect(span.toLowerCase()).toContain("color:#6b7783")
    const run = /<w:r><w:rPr>(?:(?!<\/w:r>).)*?<\/w:rPr><w:t[^>]*>◫<\/w:t><\/w:r>/s.exec(out.ID.xml)?.[0] ?? ""
    expect(run).toContain('<w:color w:val="6B7783"/>')
  })

  it("the stored marks stay in the snapshot (data unchanged)", () => {
    const json = JSON.stringify(compose("ID"))
    for (const m of PROVENANCE_MARKS) expect(json).toContain(`"${m}"`)
  })
})

describe("PU-2 diagram node glyphs (S4-13)", () => {
  const spec = (marks: string[]): StudioDiagramV1 =>
    ({
      $schema: "studio.diagram/v1",
      family: "graph",
      id: "9.1",
      title: "Uji glif asal.",
      classification: "BIASA",
      width_mm: 128,
      apparatus: "page",
      labels_verified: true,
      sources: ["Uji"],
      legend: marks,
      nodes: marks.map((mark, i) => ({ id: `n${i}`, label: `Simpul ${i}`, class: { col: i % 3, row: Math.floor(i / 3) }, mark })),
      edges: marks.slice(1).map((_, i) => ({ from: `n${i}`, to: `n${i + 1}`, kind: "data", label: "data" })),
    }) as unknown as StudioDiagramV1

  it("only PEMASOK ◇ and PUSTAKA ◫ are drawn; the nodes keep their data-mark", () => {
    const svg = buildDiagramSvgRaw(spec(["TERUKUR", "DITURUNKAN", "PEMASOK", "ASUMSI", "PUSTAKA"]), { release: false }).svg
    const glyphs = [...svg.matchAll(/<text\b[^>]*text-anchor="end"[^>]*>([■◈◇△◫])<\/text>/g)].map((m) => m[1])
    expect(glyphs.sort()).toEqual(["◇", "◫"])
    expect((svg.match(/data-node="n\d"/g) ?? []).length).toBe(5)
  })
})
