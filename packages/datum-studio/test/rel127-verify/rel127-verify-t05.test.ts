// Swarm 1.2.7 row 45 (N7-114, CHAR-VERIFY): regression test committed from the row 9 engine probe
// ($T/test/probes/datum-studio/probe9_engine.test.ts). Must pass at BASE 04067a9d02 and at HEAD; no code change for
// this item. Synthetic inputs only: every figure and chart below is built in-test from filler words.
// AC-T05 (01_specs §4): the provenance glyph is inset by node shape: textOverNode 0 on five shapes.
import { useStudioEnv } from "../ported/_env"
useStudioEnv()
import { describe, expect, test } from "bun:test"
import path from "node:path"

type S = Record<string, any>
const PKG = path.resolve(import.meta.dir, "..", "..")
const D = path.join(PKG, "vendor", "src", "lib", "studio", "engine", "diagram")
const build = await import(path.join(D, "build", "index.ts"))
const lint = await import(path.join(D, "fit", "lint.ts"))

const spec = (family: string, extra: S, width = 166): S => ({ $schema: "studio.diagram/v1", family, id: "9.1", title: "Uji sintetis.", classification: "BIASA", width_mm: width, apparatus: "page", labels_verified: true, sources: ["Uji sintetis"], ...extra })

// Swarm 1.3.5 row F-19 (C74; U12, U16, spec 04 §2.3 S4-13): only PEMASOK ◇ and PUSTAKA ◫ draw a node glyph, so the
// geometry sweep runs on printed marks (the inset anchors do not depend on the mark) and must find all three glyphs;
// the internal marks of the original figure (TERUKUR, ASUMSI, DITURUNKAN) draw none and still leave no textOverNode.
const figure = (shape: string, marks: readonly [string, string, string], legend: string): S =>
  spec("graph", {
    nodes: [
      { id: "a", label: "Masukan", class: { col: 0, row: 0 }, mark: marks[0] },
      { id: "b", label: "Uji kelayakan", shape, class: { col: 1, row: 0 }, mark: marks[1] },
      { id: "c", label: "Keluaran", shape, class: { col: 2, row: 0 }, mark: marks[2] },
      { id: "z", label: "Arsip", class: { col: 3, row: 0 } },
    ],
    edges: [{ from: "a", to: "b", kind: "data", label: "isi" }, { from: "b", to: "c", kind: "data", label: "lolos" }, { from: "c", to: "z", kind: "data", label: "simpan" }],
    legend: [legend],
  })
const GLYPHS = /[■□▲△◆◇●○◈◫]/g

describe("rel127 VERIFY T-05: provenance glyph on slanted shapes", () => {
  for (const shape of ["diamond", "parallelogram", "hexagon", "circle", "cylinder"]) {
    test(`${shape} with marks: zero textOverNode in the built figure`, () => {
      const s = figure(shape, ["PEMASOK", "PUSTAKA", "PEMASOK"], "PEMASOK = data pemasok; PUSTAKA = nilai pustaka.")
      const r = build.buildDiagramSvg(structuredClone(s), { release: true })
      // all three printed glyphs are in the figure, two of them on the slanted shape, so the geometry check is not empty
      // 1.3.7 row 116 (row 96 F3): the key band now draws the PEMASOK and PUSTAKA glyph samples; count the figure's
      // glyphs outside `<g data-band="key">`, and the key's own samples separately
      const keyAt = r.svg.indexOf('<g data-band="key">')
      const keyEnd = keyAt < 0 ? r.svg.length : r.svg.indexOf("\n</g>", keyAt)
      const outside = keyAt < 0 ? r.svg : r.svg.slice(0, keyAt) + r.svg.slice(keyEnd)
      expect(outside.match(GLYPHS) ?? []).toEqual(["◇", "◫", "◇"])
      expect(r.svg.slice(Math.max(keyAt, 0), keyEnd).match(GLYPHS) ?? []).toEqual(["◇", "◫"])
      expect(lint.lintDiagramGeometry(r.svg).counts.textOverNode ?? 0).toBe(0)
    })

    test(`${shape} with internal marks: no glyph drawn, zero textOverNode`, () => {
      const s = figure(shape, ["TERUKUR", "ASUMSI", "DITURUNKAN"], "TERUKUR = nilai diukur; ASUMSI = nilai asumsi; DITURUNKAN = nilai turunan.")
      const r = build.buildDiagramSvg(structuredClone(s), { release: true })
      expect(r.svg.match(GLYPHS) ?? []).toEqual([])
      expect(lint.lintDiagramGeometry(r.svg).counts.textOverNode ?? 0).toBe(0)
    })
  }
})
