// Row F-17 (Swarm 1.3.5; decision C65; spec 04 §2.3-§2.6): the two PU-2 leftovers. Only PEMASOK ◇ and PUSTAKA ◫
// print; TERUKUR, DITURUNKAN and ASUMSI stay data. (1) DATUM-34 asks a legend row only for a printed mark that a
// diagram node carries: the spec validator (diagram/core/spec.ts) and the document lint (lint/structure a34). An
// internal mark draws no glyph, so it needs no key row. (2) HTML table3col (Manual 000 profile): a paragraph whose
// rail holds only content-only internal mark lines renders as a plain host (PU-2), so it gets no `spacer.afterBlock`
// either, as in DOCX, where the spacer follows only a fragment that ends in the 1x3 rail table.
import { beforeAll, describe, expect, it } from "bun:test"
import { strFromU8, unzipSync } from "fflate"
import { readFileSync } from "node:fs"
import path from "node:path"
import { useStudioEnv } from "../ported/_env"
import type { NormDocSnapshot, ResolvedTemplate, StudioDiagramV1, StudioDocV1 } from "../../vendor/src/lib/studio/contract"

useStudioEnv()
const { validateSpec } = await import("../../vendor/src/lib/studio/engine/diagram/core")
const { lintStructure } = await import("../../vendor/src/lib/studio/engine/lint/structure")
const { assembleDocxDetailed } = await import("../../vendor/src/lib/studio/engine/docx/assemble")
const { assembleHtml } = await import("../../vendor/src/lib/studio/engine/html/assemble")
const { composeV2 } = await import("../../vendor/src/lib/studio/services/compose")
const S = await import("../ported/structure/_kit")
const K = await import("../ported/renderers/_kit")

const PKG = path.resolve(import.meta.dir, "..", "..")
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T

// ── (1a) DATUM-34 in the diagram spec validator ────────────────────────────────────────────────────────────────────

function spec(marks: Array<string | undefined>, legend: string[]): StudioDiagramV1 {
  return {
    family: "layered",
    id: "1.5",
    title: "Tanda pada simpul.",
    classification: "BIASA",
    width_mm: 128,
    labels_verified: true,
    sources: ["S"],
    nodes: marks.map((mark, i) => ({ id: `n${i}`, label: `N${i}`, ...(mark ? { mark } : {}), class: { tier: i } })),
    edges: marks.slice(1).map((_, i) => ({ from: `n${i}`, to: `n${i + 1}`, kind: "data", label: `tautan ${i}` })),
    legend,
  } as unknown as StudioDiagramV1
}
const d34 = (s: StudioDiagramV1) => validateSpec(s).filter((x) => x.checkId === "DATUM-34" && x.status === "FAIL")

describe("F-17 DATUM-34 spec validator: legend row only for printed marks", () => {
  it("internal marks only (TERUKUR, DITURUNKAN, ASUMSI) with no key row for them: no DATUM-34 failure", () => {
    expect(d34(spec(["TERUKUR", "DITURUNKAN", "ASUMSI"], ["solid data"]))).toEqual([])
  })

  // Swarm 1.3.7 row 89 (spec F 3.5, INTENT): the automatic key (core/key.ts) prints every printed mark with its glyph,
  // so a printed mark without an author key row no longer FAILs DATUM-34 (was: one FAIL naming the mark). Where two or
  // more drawn meanings keep the default label, DATUM-40 REPORTs it instead; here `solid data` labels the data line,
  // so only the mark keeps its default label and DATUM-40 stays silent.
  it("a printed mark without a key row passes (the auto key prints it); DATUM-40 reports two default labels", () => {
    expect(d34(spec(["PEMASOK", "TERUKUR", "ASUMSI"], ["solid data"]))).toEqual([])
    expect(d34(spec(["PUSTAKA"], ["solid data"]))).toEqual([])
    const all = validateSpec(spec(["PEMASOK", "TERUKUR", "ASUMSI"], ["solid data"]))
    expect(all.filter((x) => x.checkId === "DATUM-34").map((x) => x.status)).toEqual(["PASS"])
    expect(all.filter((x) => x.checkId === "DATUM-40")).toEqual([])
    const bare = validateSpec(spec(["PEMASOK", "TERUKUR", "ASUMSI"], []))
    expect(bare.filter((x) => x.checkId === "DATUM-34").map((x) => x.status)).toEqual(["PASS"])
    const d40 = bare.filter((x) => x.checkId === "DATUM-40")
    expect(d40.map((x) => x.status)).toEqual(["REPORT"])
    expect(d40[0]!.detail).toContain("data, PEMASOK")
    expect(JSON.stringify(d40[0])).not.toMatch(/TERUKUR|ASUMSI/)
  })

  it("a key row for each printed mark passes even when internal marks have none", () => {
    expect(d34(spec(["PEMASOK", "PUSTAKA", "TERUKUR"], ["◇ = klaim pemasok", "◫ = pustaka terbit"]))).toEqual([])
  })

  it("DATUM-34 stays in the list of checks run (pass entry) for internal-only specs", () => {
    const ran = validateSpec(spec(["ASUMSI"], ["solid data"])).filter((x) => x.checkId === "DATUM-34")
    expect(ran.map((x) => x.status)).toEqual(["PASS"])
  })
})

// ── (1b) DATUM-34 in the document lint (a34) ───────────────────────────────────────────────────────────────────────

const REPORT = path.join(PKG, "test/ported/_fixtures/tests/parity/fixtures/doc/doc_terbit_report.json")

async function lintWithTopology(marks: string[], legend: string[] | undefined) {
  const doc = clone(JSON.parse(readFileSync(REPORT, "utf8"))) as any
  const sp = doc.chapters[0].sections[1].blocks[1].spec
  sp.nodes.forEach((n: any, i: number) => {
    delete n.mark
    if (marks[i]) n.mark = marks[i]
  })
  if (legend === undefined) delete sp.legend
  else sp.legend = legend
  const issues = lintStructure(K.snapshotOf(doc as StudioDocV1), await K.canonicalTemplate(), "TERBIT")
  return issues.filter((i: { checkId: string }) => i.checkId === "DATUM-34")
}

describe("F-17 DATUM-34 document lint (a34): printed marks only", () => {
  it("nodes with internal marks only and no legend: PASS", async () => {
    const r = await lintWithTopology(["TERUKUR", "DITURUNKAN", "ASUMSI"], undefined)
    expect(r.map((x: { status: string }) => x.status)).toEqual(["PASS"])
  })

  // 1.3.7 row 116 (IP-3b, C28): a printed mark the automatic key draws with its glyph counts as keyed (same rule as
  // the spec-level DATUM-34 of row 89); PEMASOK and PUSTAKA are both sampled, so the case is now a PASS (was FAIL
  // "2 simpul bertanda rumah tanpa legenda"). The FAIL path is left only for a printed mark the key does not draw.
  it("a PEMASOK or PUSTAKA node with no legend: PASS, keyed by the automatic key", async () => {
    const r = await lintWithTopology(["PEMASOK", "TERUKUR", "PUSTAKA"], undefined)
    expect(r.map((x: { status: string }) => x.status)).toEqual(["PASS"])
    expect(r[0].detail ?? "").not.toContain("tanpa legenda")
  })

  it("a printed node with a legend: PASS", async () => {
    const r = await lintWithTopology(["PEMASOK"], ["◇ = klaim pemasok"])
    expect(r.map((x: { status: string }) => x.status)).toEqual(["PASS"])
  })
})

// ── (2) HTML table3col: no spacer after a rail that prints nothing (DOCX parity) ──────────────────────────────────

function railDoc(): Record<string, any> {
  const d = S.e1()
  d.sections.content.chapters[1].sections[0].blocks = [
    { type: "paragraph", text: "Printed rail host.", rail: [{ kind: "mark", mark: "PEMASOK" }] },
    { type: "paragraph", text: "After the printed host." },
    { type: "paragraph", text: "Internal-only rail host.", rail: [{ kind: "mark", mark: "TERUKUR" }, { kind: "mark", mark: "ASUMSI" }] },
    { type: "paragraph", text: "After the internal host." },
    { type: "paragraph", text: "Internal line with own text.", rail: [{ kind: "mark", mark: "TERUKUR", text: "Field log 2026-10-20" }] },
    { type: "paragraph", text: "After the own-text host." },
  ]
  return d
}

describe("F-17 table3col margin column: internal-only rail collapses like an empty rail (HTML = DOCX)", () => {
  let html = ""
  let xml = ""
  beforeAll(async () => {
    const slots = S.datumSlots()
    const snap = composeV2({ source: S.merge(railDoc(), undefined, { slots }).doc, skeleton: S.skeletonInput(slots), params: S.defaultParams() })
      .snapshot as unknown as NormDocSnapshot
    const tpl: ResolvedTemplate = await K.benchmarkTemplate()
    expect((tpl.params as Record<string, unknown>)["render.rail.renderer"]).toBe("table3col")
    html = await assembleHtml(K.makeCtx(snap, tpl).ctx, { preview: false })
    xml = strFromU8(unzipSync((await assembleDocxDetailed(K.makeCtx(snap, tpl).ctx)).bytes)["word/document.xml"]!)
  }, 120_000)

  /** HTML between the host text and the next block's text. */
  const htmlGap = (host: string, next: string) => html.slice(html.indexOf(host), html.indexOf(next))
  /** DOCX between the host text and the next block's text. */
  const docxGap = (host: string, next: string) => xml.slice(xml.indexOf(host), xml.indexOf(next))
  const htmlSpacer = (s: string) => /data-spacer="auto"/.test(s)
  const docxRailTable = (s: string) => /<\/w:tbl>/.test(s)

  it("printed rail: rail table in DOCX and the auto spacer in HTML (unchanged)", () => {
    expect(docxRailTable(docxGap("Printed rail host.", "After the printed host."))).toBe(true)
    expect(htmlSpacer(htmlGap("Printed rail host.", "After the printed host."))).toBe(true)
  })

  it("internal-only rail: plain host in DOCX (no table) and no auto spacer in HTML", () => {
    expect(docxRailTable(docxGap("Internal-only rail host.", "After the internal host."))).toBe(false)
    const gap = htmlGap("Internal-only rail host.", "After the internal host.")
    expect(gap).not.toContain("st-rail")
    expect(htmlSpacer(gap)).toBe(false)
  })

  it("internal line with its own text still prints, so it keeps the rail table and the spacer", () => {
    expect(docxRailTable(docxGap("Internal line with own text.", "After the own-text host."))).toBe(true)
    expect(htmlSpacer(htmlGap("Internal line with own text.", "After the own-text host."))).toBe(true)
  })
})
