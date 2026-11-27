// Swarm 1.2.6 row 97 (G-01, W-01, W-02, W-14, T-11 guide line): the working norms in studio://skema/diagram.
// GUIDE pins: each norm appears exactly once, the numbers come from the engine constants, no 1.2.5 workaround
// survives, and the text names no project.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { diagramGuideText, diagramKindsGuideText } from "../../src/mcp-host/diagram-guide.ts"
// Namespace imports: at 1.2.5 some constants do not exist yet, so the red run fails on assertions, not on a link error.
import * as sheet from "../../vendor/src/lib/studio/engine/diagram/core/sheet.ts"
import * as tokens from "../../vendor/src/lib/studio/engine/diagram/core/tokens.ts"
import * as flow from "../../vendor/src/lib/studio/engine/diagram/layout-a/flow.ts"
import * as route from "../../vendor/src/lib/studio/engine/diagram/build/route.ts"
import * as bounds from "../../vendor/src/lib/studio/contract/schema/figure-bounds.ts"

const t = diagramGuideText()
const count = (s: string) => t.split(s).length - 1
const K = { cap: 100, inset: 2, fan: 4, tb128: 4, tb166: 5, lrPar: 6, lr128: 3, lr166: 4 }

describe("row 97: diagram resource norms (G-01)", () => {
  const NORMS: Array<[string, string]> = [
    ["W-02 dual gate (FX-10, C19a)", "Figure gate: machine gate = the inline preview (the standalone preview is not the gate)"],
    ["W-01 caption", `Studio prints the label, so never start with it; at most ${K.cap} characters`],
    ["labels ~20/~40 + sub (FX-10, C19b: the engine hints)", "edge fits its line (LABEL_* say how long), node ~40; more in `sub`"],
    ["one accent", "One accent per drawing"],
    // 1.2.8 row 35c (AT-HT06, INTENT): the line names the spec check DATUM-25L that now enforces it. 1.3.3 row 37: max 6, by pattern; DATUM-25 counts fill and accent colours only.
    ["line kinds with glyphs", "Edge kinds max 6, by pattern; DATUM-25 counts fill and accent colours only (DATUM-25L)"],
    ["col 0 + inset", `\`col: 0\` is valid; Studio keeps a ${K.inset} mm sheet-edge inset`],
    ["fan-out + split", `Fan-out of ${K.fan}+ edges is sub-ranked; over a rank max, split it`],
    ["graph delta (W-05)", "Read FIGURE_GRAPH_DELTA after each revision"],
    // Swarm 1.3.7 row 75 (SF 9.3, F7): title, key label, both legend forms and notes in one line.
    ["title, key, legend, notes (F7)", "- title: one conclusion sentence (DATUM-41). Key KETERANGAN is automatic; legend (string or {symbol,label}) names its meanings (DATUM-40). notes: ASUMSI, open questions. Key, notes: own bands."],
  ]
  for (const [name, pin] of NORMS) test(`${name} appears exactly once`, () => expect(count(pin)).toBe(1))

  // Swarm 1.3.7 row 75 (SF 9.3, BC-42): W-04 and W-12 moved out of the 3000 B resource into gsp-diagram-standard
  // SKILL.md 11.6 (row 74); they are pinned there now, once each, and are gone from the resource.
  const SKILL_MD = readFileSync(path.resolve(import.meta.dir, "..", "..", "..", "desktop", "datum", "gsp-diagram-standard", "SKILL.md"), "utf8")
  const MOVED: Array<[string, string]> = [
    ["measure first (W-04)", "Preview a shape before promising it"],
    ["randomise (W-12)", "randomise sides before a judge sees them"],
  ]
  for (const [name, pin] of MOVED)
    test(`${name} moved: once in SKILL.md, absent from the resource`, () => {
      expect(SKILL_MD.split(pin).length - 1).toBe(1)
      expect(count(pin)).toBe(0)
    })

  test("F7: the old string-only legend line and the print-only mark note are gone", () => {
    expect(t).not.toContain("legend, notes, sources: strings")
    expect(t).not.toContain("other marks data only")
  })

  // FX-10 (C19a, F9): one gate sentence shared with the five other gate texts; the defect list is figure.defects.
  test("W-02: machine gate and an eye check of the rendered PNG; notices are not defects", () => {
    expect(count("a figure is done only after the machine gate AND an eye check of the rendered PNG")).toBe(1)
    expect(t).toMatch(/Defects \(figure\.defects: any FAIL, GEOM_\*, [^)]*\) must reach zero; notices are information/)
  })

  // FX-10 (C19a): the standalone rule now lives in the shared gate sentence.
  test("W-14: the inline preview is the machine gate; standalone is not the gate", () => {
    expect(count("machine gate = the inline preview (the standalone preview is not the gate)")).toBe(1)
  })

  test("T-11 guide line: direction, capacities from the flow constants, legacy flow and FLOW_SERIALISED", () => {
    const { tb128, tb166, lr128, lr166, lrPar } = K
    // 1.3.8 row 75a: the flow direction line moved verbatim to studio://skema/diagram-kinds to hold the 3000 B pin
    const kt = diagramKindsGuideText()
    expect(kt.split('- direction (flow only): "TB" or "LR"; ranks by edges, parallel branches side by side').length - 1).toBe(1)
    expect(kt).toContain(`Rank max: TB ${tb128} @128 mm, ${tb166} @166 mm; LR ${lrPar}. LR max ${lr128} ranks @128 mm, ${lr166} @166 mm.`)
    expect(kt).toContain("Without it: list order (per_row), FLOW_SERIALISED if branches serialise.")
  })

  test("the pinned numbers are the engine constants (the guide generates them, never types them)", () => {
    const lx = (tokens as any).LATTICE_X
    const f = flow as any
    expect([(bounds as any).CAPTION_GUIDE_MAX_CHARS, (sheet as any).GRAPH_EDGE_INSET_MM, (route as any).FANOUT_SPLIT_MIN]).toEqual([K.cap, K.inset, K.fan])
    expect(typeof f.flowTbMaxPerRank).toBe("function")
    expect([f.flowTbMaxPerRank(128, lx), f.flowTbMaxPerRank(166, lx), f.FLOW_LR_MAX_PARALLEL, f.flowLrMaxRanks(128, lx), f.flowLrMaxRanks(166, lx)]).toEqual([K.tb128, K.tb166, K.lrPar, K.lr128, K.lr166])
  })

  test("no 1.2.5 workaround and no project-specific text", () => {
    for (const bad of [/must be (a )?box/i, /col(umn)?s? (start|from) (at )?1/i, /start col at 1/i, /\bgraph \+ col\/row\b/, /14 char/i, /arah ditolak/i, /\b1[0-9]\.[0-9]\b/, /\bGambar \d/, /\bGAMBAR \d/, /\brev ?\d{2,}/i, /\bloop \d/i])
      expect(t).not.toMatch(bad)
  })

  test("still a compact resource", () => {
    // 1.3.7 row 75: 2966 B measured after the F7 rewrite (3013 B before it); the cap is unchanged.
    expect(Buffer.byteLength(t)).toBeLessThan(3000)
  })
})
