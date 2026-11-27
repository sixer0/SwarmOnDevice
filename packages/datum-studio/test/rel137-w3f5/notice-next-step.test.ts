// Swarm 1.3.7 row W3F-5 (owner decision U9, addition to U8): after the KEY_DEFAULT_ROWS_DROPPED notice the agent must
// decide the next step. If the dropped meanings matter for the reader it redraws (legend entry, shorter labels, split
// into overview + detail, or the 166 mm sheet); if they do not, it says why in its row note. The notice names the
// dropped meanings and the four options, in the build and in the estimate; the skill and the mission guide carry the
// same rule (enterprise-mission.md is at its 10 800 B cap, so the figure gate rule lives in mission-guide.ts).
import { useStudioEnv } from "../ported/_env"
useStudioEnv()
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import type { StudioDiagramV1 } from "@/lib/studio/contract"
import { buildDiagramSvg } from "@/lib/studio/engine/diagram/build"
import { KEY_DEFAULT_ROWS_DROPPED, sampledKeyEntries } from "@/lib/studio/engine/diagram/core/bands"
import { estimate } from "@/lib/studio/engine/diagram/core/estimate"
import { DIAGRAM_LAYOUTS } from "@/lib/studio/contract/dispatch"
import { diagramApparatusOptions } from "@/lib/studio/services/render/figures"
import { missionGuideText } from "../../src/mcp-host/mission/mission-guide"

type J = Record<string, any>
const OPTS = { release: false, ...diagramApparatusOptions("ID") } as const

/** The C53 shape of row 102: a 10-row graph with data/control edges and no legend; renders only without the default rows. */
function c53(width: number, cols = 3): StudioDiagramV1 {
  const nodes: J[] = []
  const edges: J[] = []
  for (let r = 0; r < 10; r++)
    for (let c = 0; c < cols; c++) {
      nodes.push({ id: `r${r}c${c}`, label: `R${r}C${c}`, class: { col: c, row: r } })
      if (r > 0) edges.push({ from: `r${r - 1}c${c}`, to: `r${r}c${c}`, kind: (r + c) % 2 === 0 ? "data" : "control", label: `${r}-${c}` })
    }
  return {
    $schema: "studio.diagram/v1",
    id: "5.1",
    classification: "TERBATAS",
    sources: ["Data rekaan untuk pengujian W3F-5."],
    family: "graph",
    title: "Sepuluh baris perangkat.",
    nodes,
    edges,
    width_mm: width,
    apparatus: "figure",
  } as unknown as StudioDiagramV1
}

const OPTIONS = [/legend\[\]/, /\{symbol, label\}/, /perpendek label/, /pecah gambar menjadi ikhtisar \+ rinci/, /166 mm/]

function droppedLabels(s: StudioDiagramV1): string[] {
  return sampledKeyEntries(s, OPTS.keyRowText, OPTS.keyLang)
    .filter((e) => e.labelSource === "default" && e.group !== "symbols")
    .map((e) => e.label)
}

function expectNextStep(note: J | undefined, dropped: string[]) {
  expect(note).toBeDefined()
  expect(note!.status).toBe("REPORT")
  expect(dropped.length).toBeGreaterThan(0)
  for (const label of dropped) {
    expect(note!.detail).toContain(label)
    expect(note!.suggest).toContain(label)
  }
  expect(note!.detail).toContain("makna yang hilang")
  for (const re of OPTIONS) expect(note!.suggest).toMatch(re)
  // the decision rule both ways
  expect(note!.suggest).toMatch(/^putuskan langkah berikut: bila makna .+ penting bagi pembaca, gambar ulang/)
  expect(note!.suggest).toContain("bila memang tidak penting, tulis alasannya di catatan baris")
}

describe("W3F-5: KEY_DEFAULT_ROWS_DROPPED tells the agent what to decide", () => {
  for (const W of [128, 166] as const) {
    test(`build @ ${W} mm: the notice names the dropped meanings and the four options`, () => {
      const s = c53(W)
      const r = buildDiagramSvg(s, OPTS)
      const note = (r.report.geometry ?? []).find((n: J) => n.checkId === KEY_DEFAULT_ROWS_DROPPED) as J | undefined
      expectNextStep(note, droppedLabels(s))
    })

    test(`estimate @ ${W} mm: the same notice text as the build`, () => {
      const s = c53(W)
      const r = buildDiagramSvg(s, OPTS)
      const e = estimate(s, DIAGRAM_LAYOUTS.graph)
      const fromBuild = (r.report.geometry ?? []).find((n: J) => n.checkId === KEY_DEFAULT_ROWS_DROPPED) as J
      const fromEst = (e.notices ?? []).find((n: J) => n.checkId === KEY_DEFAULT_ROWS_DROPPED) as J | undefined
      expectNextStep(fromEst, droppedLabels(s))
      expect(fromEst!.suggest).toBe(fromBuild.suggest)
    })
  }
})

describe("W3F-5: the skill and the mission guide carry the same decision rule", () => {
  const SKILL = readFileSync(path.join(import.meta.dir, "../../../desktop/datum/gsp-diagram-standard/SKILL.md"), "utf8")

  test("gsp-diagram-standard SKILL.md: one paragraph under the key guidance with the rule and an example", () => {
    const at = SKILL.indexOf("**Bila baris kunci otomatis tidak dicetak (`KEY_DEFAULT_ROWS_DROPPED`).**")
    expect(at).toBeGreaterThan(SKILL.indexOf("**Baris kunci (GRM-09, GD-06-22).**"))
    expect(SKILL.split("KEY_DEFAULT_ROWS_DROPPED").length - 1).toBe(1)
    const para = SKILL.slice(at, SKILL.indexOf("\n", at))
    for (const s of ["`legend[]`", "`{symbol, label}`", "perpendek label", "pecah gambar menjadi ikhtisar dan rinci", "166 mm", "tulis alasannya di catatan baris", "Contoh:"])
      expect(para).toContain(s)
  })

  test("mission guide: one line, figure gate does not pass until the agent decides", () => {
    const lines = missionGuideText().split("\n").filter((l) => l.includes("KEY_DEFAULT_ROWS_DROPPED"))
    expect(lines.length).toBe(1)
    for (const s of ["figure gate", "legend {symbol, label}", "shorten labels", "overview + detail", "166 mm sheet", "say why in the row note"])
      expect(lines[0]).toContain(s)
  })

  test("enterprise-mission.md stays at or under its 11 776 B target (the FG rule lives in the mission guide)", () => {
    const em = readFileSync(path.join(import.meta.dir, "../../../opencode/src/skill/enterprise-mission.md"))
    // 1.3.7 FX-7 (C77): 10 800 -> 11 264 B with the OC cap (rel137-enterprise-mission-skill.test.ts EM-T1, same reason).
    // 1.3.7 G-11d (U12): 11 264 -> 11 776 B, measured delta 284 B rounded up to 256 B (same reason as OC EM-T1).
    expect(em.byteLength).toBeLessThanOrEqual(11_776)
  })
})
