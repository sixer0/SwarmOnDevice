// Swarm 1.3.8 row 54c (F11-A 3.3, 4.3, 5.3; F11-B 4, C9; reconciliation K-07): the F11 spec checks of the contract row.
// Each DATUM code 42..48 fires on its bad fixture and stays silent on the good one; each P1-<kind> field check refuses
// its field on another family; DATUM-49 is REPORT only (never in `ran`); the parity specs keep their `ran` list; the
// lint registry, the explanation table and the notice hint map know every F11 code.
import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { useStudioEnv } from "../ported/_env"
import type { StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"
useStudioEnv()
const core = await import("../../vendor/src/lib/studio/engine/diagram/core/spec")
const { getLintDef } = await import("../../vendor/src/lib/studio/registry/lint")
const { lintRuleExplanation } = await import("../../vendor/src/lib/studio/registry/lint-explain")

type J = Record<string, any>
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))
const PARITY = join(import.meta.dir, "../ported/_fixtures/tests/parity/fixtures/diagram")

function base(family: string, nodes: J[], edges: J[], extra: J = {}): StudioDiagramV1 {
  return {
    family,
    id: "4.1",
    title: "Gambar uji kontrak F11 tetap satu kalimat simpulan.",
    classification: "BIASA",
    width_mm: 166,
    labels_verified: true,
    sources: ["S"],
    nodes,
    edges,
    ...extra,
  } as unknown as StudioDiagramV1
}
const issues = (s: StudioDiagramV1) => core.validateSpec(clone(s))
const fails = (s: StudioDiagramV1, id: string) => issues(s).filter((i) => i.checkId === id && i.status === "FAIL")
const ran = (s: StudioDiagramV1) => core.checksRunOf(issues(s))

// sld: source -> qa1/qa2 (level 1) -> rail (level 2) -> loads (level 3); ranked by interlocks.
const sldNodes = (): J[] => [
  { id: "src", label: "Catu PLN", class: { row: 0 } },
  { id: "qa1", label: "Pemutus 1", symbol: "iec:breaker", class: { row: 1 } },
  { id: "qa2", label: "Pemutus 2", symbol: "iec:breaker", class: { row: 1 } },
  { id: "bus", label: "Rel 380 V", shape: "bus", class: { row: 2 } },
  { id: "l1", label: "Beban 1", class: { row: 3 } },
]
const sldEdges = (): J[] => [
  { from: "src", to: "qa1", kind: "data", label: "kabel 1" },
  { from: "src", to: "qa2", kind: "data", label: "kabel 2" },
  { from: "qa1", to: "bus", kind: "data", label: "kabel 3" },
  { from: "qa2", to: "bus", kind: "data", label: "kabel 4" },
  { from: "bus", to: "l1", kind: "data", label: "kabel 5" },
]
const sld = (extra: J = {}, nodes = sldNodes(), edges = sldEdges()) => base("sld", nodes, edges, { interlocks: [{ between: ["qa1", "qa2"] }], ...extra })

// sequence: 3 lifelines, 6 messages.
const seqNodes = (): J[] => ["a", "b", "c"].map((id) => ({ id, label: `Peserta ${id}`, class: { lane: id } }))
const seqEdges = (): J[] =>
  [1, 2, 3, 4, 5, 6].map((i) => ({ from: i % 2 ? "a" : "b", to: i % 2 ? "b" : "c", kind: "data", label: `pesan${i}()` }))
const seq = (fragments: J[], extra: J = {}) => base("sequence", seqNodes(), seqEdges(), { fragments, ...extra })

// gatetree: OR root over two AND gates, each with two leaves.
const gtNodes = (): J[] => [
  { id: "g", label: "Tujuan penyerang", gate_type: "or", class: {} },
  { id: "a1", label: "Jalur 1", gate_type: "and", class: {} },
  { id: "a2", label: "Jalur 2", gate_type: "and", class: {} },
  { id: "l1", label: "Daun 1", prob: 0.1, class: {} },
  { id: "l2", label: "Daun 2", prob: 0.2, class: {} },
  { id: "l3", label: "Daun 3", prob: 0.3, class: {} },
  { id: "l4", label: "Daun 4", prob: 0.4, class: {} },
]
const gtEdges = (): J[] =>
  [
    ["g", "a1"],
    ["g", "a2"],
    ["a1", "l1"],
    ["a1", "l2"],
    ["a2", "l3"],
    ["a2", "l4"],
  ].map(([from, to]) => ({ from, to, kind: "data", label: "" }))
const gt = (nodes = gtNodes(), edges = gtEdges()) => base("gatetree", nodes, edges)

describe("row 54c: SPEC_CHECK_IDS", () => {
  test("the F11 ids follow P1-containers in order; P3-diamond-exits stays last", () => {
    const ids = [...core.SPEC_CHECK_IDS] as string[]
    const at = ids.indexOf("P1-containers")
    expect(ids.slice(at + 1, at + 16)).toEqual([
      "P1-sld", "DATUM-42", "DATUM-43", "P1-fragments", "DATUM-44", "DATUM-45", "DATUM-46",
      "P1-gatetree", "DATUM-47", "DATUM-48", "P1-rack", "DATUM-49", "P1-relmatrix", "P1-timeline", "P1-scaleplan",
    ])
    expect(ids[at + 16]).toBe("DATUM-35")
    expect(ids[ids.length - 1]).toBe("P3-diamond-exits")
  })
})

describe("row 54c: sld (P1-sld, DATUM-42, DATUM-43)", () => {
  test("good ranked sld: no FAIL, the three checks in `ran`", () => {
    expect(issues(sld()).filter((i) => i.status === "FAIL")).toEqual([])
    expect(ran(sld())).toEqual(expect.arrayContaining(["P1-sld", "DATUM-42", "DATUM-43"]))
  })
  test("P1-sld: interlocks on another family", () => {
    const s = base("layered", [{ id: "a", label: "A", class: { tier: 0 } }], [], { interlocks: [{ between: ["a", "a"] }] })
    expect(fails(s, "P1-sld").length).toBe(1)
    expect(fails(s, "DATUM-42")).toEqual([])
  })
  test("DATUM-42: interlock on a load (not a switching device)", () => {
    const f = fails(sld({ interlocks: [{ between: ["qa1", "src"] }] }), "DATUM-42")
    expect(f.length).toBe(1)
    expect(f[0].detail).toContain("bukan perangkat hubung")
    expect(f[0].pointer).toBe("/interlocks/0")
  })
  test("DATUM-42: interlock across levels, unknown id, same id twice, pair twice, not adjacent", () => {
    const nodes = sldNodes()
    nodes[3] = { ...nodes[3] }
    nodes.splice(2, 0, { id: "kf", label: "Kendali", class: { row: 1 } })
    expect(fails(sld({ interlocks: [{ between: ["qa1", "qa2"] }] }, nodes), "DATUM-42")[0].detail).toContain("ada simpul di antara")
    const across = sldNodes()
    across[2] = { ...across[2], class: { row: 3 } }
    const acrossEdges = sldEdges().filter((e) => e.to !== "qa2" && e.from !== "qa2").concat([{ from: "bus", to: "qa2", kind: "data", label: "k" }])
    expect(fails(sld({}, across, acrossEdges), "DATUM-42")[0].detail).toContain("tingkat berbeda")
    expect(fails(sld({ interlocks: [{ between: ["qa1", "zz"] }] }), "DATUM-42")[0].detail).toContain("bukan simpul")
    expect(fails(sld({ interlocks: [{ between: ["qa1", "qa1"] }] }), "DATUM-42")[0].detail).toContain("dua kali")
    expect(fails(sld({ interlocks: [{ between: ["qa1", "qa2"] }, { between: ["qa2", "qa1"] }] }), "DATUM-42").length).toBe(1)
  })
  test("DATUM-43: upward power edge, partial class.row, rail sharing its level", () => {
    const up = sldEdges().concat([{ from: "l1", to: "src", kind: "data", label: "balik" }])
    expect(fails(sld({}, sldNodes(), up), "DATUM-43")[0].detail).toContain("naik atau mendatar")
    const partial = sldNodes()
    partial[4] = { id: "l1", label: "Beban 1", class: {} }
    expect(fails(sld({}, partial), "DATUM-43")[0].detail).toContain("sebagian simpul")
    const shared = sldNodes().concat([{ id: "x", label: "Panel", class: { row: 2 } }])
    expect(fails(sld({}, shared), "DATUM-43")[0].detail).toContain("berbagi tingkat")
  })
  test("a control edge may go up (power rules only)", () => {
    const e = sldEdges().concat([{ from: "l1", to: "qa1", kind: "control", label: "trip" }])
    expect(fails(sld({}, sldNodes(), e), "DATUM-43")).toEqual([])
  })
})

describe("row 54c: sequence (P1-fragments, DATUM-44..46)", () => {
  const alt = { op: "alt", first: 2, last: 4, guard: "diizinkan", splits: [{ at: 4, guard: "ditolak" }] }
  test("good fragments: no FAIL", () => {
    const s = seq([alt, { op: "opt", first: 3, last: 3, guard: "cache" }, { op: "par", first: 5, last: 6 }], { number_messages: true })
    expect(issues(s).filter((i) => i.status === "FAIL")).toEqual([])
    expect(ran(s)).toEqual(expect.arrayContaining(["P1-fragments", "DATUM-44", "DATUM-45", "DATUM-46"]))
  })
  test("P1-fragments: fragments on flow; number_messages not boolean", () => {
    const flow = base("flow", seqNodes(), seqEdges(), { fragments: [alt] })
    expect(fails(flow, "P1-fragments").length).toBe(1)
    expect(fails(flow, "DATUM-44")).toEqual([])
    expect(fails(seq([], { number_messages: "yes" }), "P1-fragments").length).toBe(1)
  })
  test("DATUM-44: last before first, outside 1..n, split on opt, split outside (first, last]", () => {
    expect(fails(seq([{ op: "loop", first: 4, last: 2, guard: "x" }]), "DATUM-44")[0].detail).toContain("sebelum first")
    expect(fails(seq([{ op: "loop", first: 1, last: 7, guard: "x" }]), "DATUM-44")[0].detail).toContain("1..6")
    expect(fails(seq([{ op: "opt", first: 1, last: 3, guard: "x", splits: [{ at: 2 }] }]), "DATUM-44")[0].detail).toContain("hanya untuk alt dan par")
    expect(fails(seq([{ op: "par", first: 2, last: 4, splits: [{ at: 2 }] }]), "DATUM-44").length).toBe(1)
  })
  test("DATUM-45: partial overlap; nesting deeper than 3", () => {
    expect(fails(seq([{ op: "par", first: 1, last: 3 }, { op: "par", first: 2, last: 5 }]), "DATUM-45")[0].detail).toContain("bertumpuk sebagian")
    const deep = [[1, 6], [2, 5], [3, 4], [3, 4]].map(([first, last]) => ({ op: "par", first, last })) // equal ranges nest in list order
    expect(fails(seq(deep), "DATUM-45").map((i) => i.detail).join(" ")).toContain("4 tingkat")
    expect(fails(seq(deep.slice(0, 3)), "DATUM-45")).toEqual([])
  })
  test("DATUM-46: alt operand without guard; loop without guard; par needs none", () => {
    expect(fails(seq([{ ...alt, splits: [{ at: 4 }] }]), "DATUM-46")[0].pointer).toBe("/fragments/0/splits/0/guard")
    expect(fails(seq([{ op: "loop", first: 1, last: 2 }]), "DATUM-46").length).toBe(1)
    expect(fails(seq([{ op: "par", first: 1, last: 2, splits: [{ at: 2 }] }]), "DATUM-46")).toEqual([])
  })
})

describe("row 54c: gatetree (P1-gatetree, DATUM-47, DATUM-48)", () => {
  test("good tree: empty edge labels pass DATUM-24, no FAIL", () => {
    expect(issues(gt()).filter((i) => i.status === "FAIL")).toEqual([])
    expect(ran(gt())).toEqual(expect.arrayContaining(["P1-gatetree", "DATUM-47", "DATUM-48", "DATUM-24"]))
  })
  test("an empty edge label is still refused by DATUM-24 outside gatetree", () => {
    const s = base("layered", [{ id: "a", label: "A", class: { tier: 0 } }, { id: "b", label: "B", class: { tier: 1 } }], [{ from: "a", to: "b", kind: "data", label: "" }])
    expect(fails(s, "DATUM-24").length).toBe(1)
  })
  test("P1-gatetree: gate_type on layered", () => {
    const s = base("layered", [{ id: "a", label: "A", gate_type: "and", class: { tier: 0 } }], [])
    expect(fails(s, "P1-gatetree").length).toBe(1)
  })
  test("DATUM-47: two roots; labelled edge; two parents", () => {
    expect(fails(gt(gtNodes(), gtEdges().slice(1)), "DATUM-47").map((i) => i.detail).join(" ")).toContain("2 akar")
    const labelled = gtEdges()
    labelled[0] = { ...labelled[0], label: "p 0.1" }
    expect(fails(gt(gtNodes(), labelled), "DATUM-47")[0].pointer).toBe("/edges/0/label")
    const twoParents = gtEdges().concat([{ from: "a2", to: "l1", kind: "data", label: "" }])
    expect(fails(gt(gtNodes(), twoParents), "DATUM-47")[0].detail).toContain("2 induk")
  })
  test("DATUM-47: cycle (one root, the rest one parent each, but a loop off the root)", () => {
    const nodes = gtNodes().slice(0, 3).map((n) => ({ ...n, gate_type: undefined }))
    const edges = [
      { from: "a1", to: "a2", kind: "data", label: "" },
      { from: "a2", to: "a1", kind: "data", label: "" },
    ]
    expect(fails(gt(nodes as J[], edges), "DATUM-47").map((i) => i.detail).join(" ")).toContain("siklus")
  })
  test("DATUM-48: gate without gate_type; prob on a gate; prob on some leaves only; gate_type on a leaf", () => {
    const noGate = gtNodes()
    delete noGate[1].gate_type
    expect(fails(gt(noGate), "DATUM-48")[0].detail).toContain("tanpa gate_type")
    const probGate = gtNodes()
    probGate[1].prob = 0.5
    expect(fails(gt(probGate), "DATUM-48")[0].detail).toContain("simpul gerbang")
    const someLeaves = gtNodes()
    delete someLeaves[3].prob
    expect(fails(gt(someLeaves), "DATUM-48")[0].detail).toContain("3 dari 4 daun")
    const leafGate = gtNodes()
    leafGate[4].gate_type = "or"
    expect(fails(gt(leafGate), "DATUM-48")[0].pointer).toBe("/nodes/4/gate_type")
  })
})

describe("row 54c: F11-B field checks (P1-rack, P1-relmatrix, P1-timeline, P1-scaleplan) and DATUM-49", () => {
  test("each kind's field on another family is refused by its P1 check", () => {
    const n = (extra: J) => [{ id: "a", label: "A", class: { tier: 0 }, ...extra }]
    expect(fails(base("layered", n({}), [], { units: 42 }), "P1-rack").length).toBe(1)
    expect(fails(base("layered", n({ kw: 1 }), []), "P1-rack").length).toBe(1)
    expect(fails(base("layered", n({}), [], { cells: [] }), "P1-relmatrix").length).toBe(1)
    expect(fails(base("layered", n({ at: 3 }), []), "P1-timeline").length).toBe(1)
    expect(fails(base("layered", n({}), [], { zones: [{ id: "z", label: "Z", members: ["a"], area_m: [0, 0, 1, 1] }] }), "P1-scaleplan").length).toBe(1)
  })
  // 1.3.8 row 123b: the kind checks are filled (rows 69a, 70a, 71), so a bare spec is refused and the failing check leaves `ran`.
  test("in-family: the filled kind checks refuse a bare spec; a failing check is not in `ran`", () => {
    for (const fam of ["relmatrix", "timeline", "scaleplan"]) {
      const s = base(fam, [{ id: "a", label: "A", class: {} }], [])
      expect(fails(s, `P1-${fam}`).length).toBeGreaterThan(0)
      expect(ran(s)).not.toContain(`P1-${fam}`)
    }
  })
  test("rack: a legacy rack does not list P1-rack; an elevation rack does; DATUM-49 never enters `ran`", () => {
    const legacy = JSON.parse(readFileSync(join(PARITY, "dg_rack.json"), "utf8"))
    expect(ran(legacy)).not.toContain("P1-rack")
    // 1.3.8 row 123b: `{...legacy, units: 12}` keeps class.row and u-as-height, so P1-rack (rows 67, R2/R5) refuses it; use the elevation-shaped fixture.
    const elev = JSON.parse(readFileSync(join(import.meta.dir, "..", "rel138-f11b", "fixtures", "dg_rack_elev_gpu.json"), "utf8"))
    expect(fails(clone(legacy), "P1-rack")).toEqual([])
    expect(fails({ ...clone(legacy), units: 12 } as never, "P1-rack").length).toBeGreaterThan(0)
    expect(ran(elev)).toContain("P1-rack")
    expect(ran(elev)).not.toContain("DATUM-49")
    expect(issues(elev).filter((i) => i.checkId === "DATUM-49" && i.status !== "REPORT")).toEqual([])
  })
})

describe("row 54c: legacy invariant and registry", () => {
  test("parity specs: no F11 id in `ran`, no F11 entry at all", () => {
    const f11 = new Set(["P1-sld", "DATUM-42", "DATUM-43", "P1-fragments", "DATUM-44", "DATUM-45", "DATUM-46", "P1-gatetree", "DATUM-47", "DATUM-48", "P1-rack", "DATUM-49", "P1-relmatrix", "P1-timeline", "P1-scaleplan"])
    const files = readdirSync(PARITY).filter((f) => f.endsWith(".json"))
    expect(files.length).toBeGreaterThanOrEqual(11)
    for (const f of files) {
      const s = JSON.parse(readFileSync(join(PARITY, f), "utf8"))
      expect(issues(s).filter((i) => f11.has(i.checkId)), f).toEqual([])
    }
  })
  test("every F11 DATUM code has a registry entry and an explanation", () => {
    for (let n = 42; n <= 49; n++) {
      const id = `DATUM-${n}`
      const def = getLintDef(id)
      expect(def?.group, id).toBe("A")
      expect(def?.stage, id).toBe("build")
      expect(def?.blocksIngest, id).toBe(n !== 49)
      expect(lintRuleExplanation(id), id).toContain("Fix:")
    }
    expect(getLintDef("DATUM-49")?.limit).toBe("lapor")
    expect(getLintDef("DATUM-50")).toBeUndefined()
  })
})
