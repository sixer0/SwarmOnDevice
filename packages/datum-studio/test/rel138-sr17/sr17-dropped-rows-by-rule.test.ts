// Swarm 1.3.8 row 102 (SR-17, H138-13; spec masterplan/01_specs_diag.md 4.2): the KEY_DEFAULT_ROWS_DROPPED notice
// names the rows it drops by the same rule that drops them (author rows and library symbol rows are kept), not by
// label. Before, `kept` was a Set of labels: a default row whose label equalled an author row's label was dropped
// but not named in the notice (`left` = []).
import { useStudioEnv } from "../ported/_env"
useStudioEnv()
import { describe, expect, test } from "bun:test"
import type { StudioDiagramV1 } from "@/lib/studio/contract"
import {
  KEY_DEFAULT_ROWS_DROPPED,
  keyDefaultRowsDroppedNote,
  keyLegacyFallbackEntries,
  sampledKeyEntries,
} from "@/lib/studio/engine/diagram/core/bands"
import { DiagramOverCapacity } from "@/lib/studio/engine/figure-capacity"
import { diagramApparatusOptions } from "@/lib/studio/services/render/figures"

type J = Record<string, any>
const OPTS = { release: false, ...diagramApparatusOptions("ID") } as const
/** Band options for the direct calls (the height cap only matters to the build, not to the notice text). */
const BAND = { ...OPTS, maxHeightMm: 247 }

/** The W3F-5 C53 shape (10-row graph, data + control edges) with an optional legend. */
function c53(legend?: unknown[], width = 128): StudioDiagramV1 {
  const nodes: J[] = []
  const edges: J[] = []
  for (let r = 0; r < 10; r++)
    for (let c = 0; c < 3; c++) {
      nodes.push({ id: `r${r}c${c}`, label: `R${r}C${c}`, class: { col: c, row: r } })
      if (r > 0) edges.push({ from: `r${r - 1}c${c}`, to: `r${r}c${c}`, kind: (r + c) % 2 === 0 ? "data" : "control", label: `${r}-${c}` })
    }
  return {
    $schema: "studio.diagram/v1",
    id: "5.1",
    classification: "TERBATAS",
    sources: ["Data rekaan untuk pengujian SR-17."],
    family: "graph",
    title: "Sepuluh baris perangkat.",
    nodes,
    edges,
    ...(legend ? { legend } : {}),
    width_mm: width,
    apparatus: "figure",
  } as unknown as StudioDiagramV1
}

/** A spec whose author row (control) carries exactly the printed label of the default `data` row. */
function duplicateLabelSpec(): { spec: StudioDiagramV1; dataLabel: string } {
  const plain = sampledKeyEntries(c53(), OPTS.keyRowText, OPTS.keyLang)
  const data = plain.find((e) => e.symbol === "data")!
  expect(data.labelSource).toBe("default")
  // The author label goes through keyRowText too; use the raw default (before keyRowText) only if it maps to itself.
  const raw = sampledKeyEntries(c53()).find((e) => e.symbol === "data")!.label
  expect(OPTS.keyRowText ? OPTS.keyRowText(raw) : raw).toBe(data.label)
  return { spec: c53([{ symbol: "control", label: raw }]), dataLabel: data.label }
}

const heightErr = () =>
  new DiagramOverCapacity("uji SR-17", {
    checkId: "DATUM-33-pita",
    band: "key",
    reason: "height",
    measured: 250,
    limit: 247,
  } as never)

describe("SR-17: dropped key rows are named by rule, not by label", () => {
  test("precondition: the author row and the dropped default row share one printed label", () => {
    const { spec, dataLabel } = duplicateLabelSpec()
    const entries = sampledKeyEntries(spec, OPTS.keyRowText, OPTS.keyLang)
    const data = entries.find((e) => e.symbol === "data")!
    const control = entries.find((e) => e.symbol === "control")!
    expect(data.labelSource).toBe("default")
    expect(control.labelSource).toBe("author")
    expect(control.label).toBe(dataLabel)
    expect(data.label).toBe(dataLabel)
  })

  test("the notice names the default row even when an author row has the same label (old code: left = [])", () => {
    const { spec, dataLabel } = duplicateLabelSpec()
    const note = keyDefaultRowsDroppedNote(spec, BAND, heightErr())
    expect(note.checkId).toBe(KEY_DEFAULT_ROWS_DROPPED)
    // the detail lists exactly the dropped row; the old label Set listed nothing after "makna yang hilang: "
    expect(note.detail).toContain(`makna yang hilang: ${dataLabel};`)
    expect(note.suggest).toContain(`bila makna ${dataLabel} penting`)
  })

  test("the notice names exactly the rows the fallback drops (same rule both sides)", () => {
    const { spec } = duplicateLabelSpec()
    const entries = sampledKeyEntries(spec, OPTS.keyRowText, OPTS.keyLang)
    const kept = keyLegacyFallbackEntries(spec, BAND, heightErr())
    expect(kept).toBeDefined()
    const keptSymbols = new Set(kept!.map((e) => e.symbol))
    const dropped = entries.filter((e) => !keptSymbols.has(e.symbol)).map((e) => e.label)
    expect(dropped.length).toBe(entries.length - kept!.length)
    const note = keyDefaultRowsDroppedNote(spec, BAND, heightErr())
    expect(note.detail).toContain(`makna yang hilang: ${dropped.join(", ")};`)
  })

  test("no duplicate label: wording and order unchanged (C53 shape without legend)", () => {
    const s = c53()
    const entries = sampledKeyEntries(s, OPTS.keyRowText, OPTS.keyLang)
    const dropped = entries.filter((e) => e.labelSource === "default" && e.group !== "symbols").map((e) => e.label)
    const note = keyDefaultRowsDroppedNote(s, BAND, heightErr())
    expect(note.detail).toContain(`makna yang hilang: ${dropped.join(", ")};`)
  })
  // No build-path case: with the author row the 1.3.6 key gains a row, and the C53 shape is then refused at 8-10 rows
  // at 128 and 166 mm (probe 2026-11-25), so the fallback is reached only through the functions build/svg.ts calls.
})
