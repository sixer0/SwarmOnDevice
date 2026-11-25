// Swarm 1.3.7 row 89 (spec F 3.5, F1; OQ-5 / decision U1-U7: notices): lint DATUM-40 "Makna gambar tanpa label kunci".
// A REPORT (the notice status; there is no WARN) when (a) two or more drawn meanings keep the default key label, (b) an
// author `{symbol, label}` entry names a known meaning the figure does not draw, (c) an entry names a symbol with no
// sample. Never a FAIL: the spec is not refused and the build does not throw. Plus the DATUM-34 change (a printed mark
// is keyed by the automatic key) and the registry row (group A, "lapor", default enforcement report).
import { describe, expect, test } from "bun:test"
import { useStudioEnv } from "../ported/_env"
import type { StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"
useStudioEnv()
const core = await import("../../vendor/src/lib/studio/engine/diagram/core/spec")
const { buildDiagramSvg } = await import("../../vendor/src/lib/studio/engine/diagram/build")
const { autoKeyEntries } = await import("../../vendor/src/lib/studio/engine/diagram/core/key")
const { getLintDef, LINT_REGISTRY } = await import("../../vendor/src/lib/studio/registry/lint")
const { defaultEnforcement } = await import("../../vendor/src/lib/studio/engine/lint/structure/enforcement")

type J = Record<string, unknown>
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v))

/** a -> b -> c with the given edge kinds; nodes may carry a mark. */
function fig(kinds: string[], legend: unknown[] | undefined, marks: Array<string | undefined> = []): StudioDiagramV1 {
  const ids = ["a", "b", "c", "d"].slice(0, kinds.length + 1)
  return {
    family: "layered",
    id: "1.1",
    title: "Uji kunci gambar.",
    classification: "BIASA",
    width_mm: 128,
    labels_verified: true,
    sources: ["S"],
    nodes: ids.map((id, i) => ({ id, label: `Simpul ${i}`, class: { tier: i }, ...(marks[i] ? { mark: marks[i] } : {}) })),
    edges: kinds.map((kind, i) => ({ from: ids[i], to: ids[i + 1], kind, label: `tautan ${i}` })),
    ...(legend !== undefined ? { legend } : {}),
  } as unknown as StudioDiagramV1
}
const run = (s: StudioDiagramV1) => core.validateSpec(clone(s)) as Array<J & { checkId: string; status: string; detail?: string }>
const d40 = (s: StudioDiagramV1) => run(s).filter((i) => i.checkId === "DATUM-40")

describe("row 89 DATUM-40 fires as a notice, never a defect", () => {
  test("unkeyed multi-kind figure (data + control, no legend): one REPORT naming both meanings", () => {
    const s = fig(["data", "control"], undefined)
    const r = d40(s)
    expect(r.map((i) => i.status)).toEqual(["REPORT"])
    expect(r[0]!.detail).toBe(
      "DATUM-40: 2 makna gambar tanpa label kunci penulis: data, control; isi legend[] {symbol, label} untuk setiap makna (GD-06-22)",
    )
    expect(r[0]!.pointer).toBe("/legend")
    expect(run(s).filter((i) => i.status === "FAIL")).toEqual([])
  })

  test("not a defect: assertValidSpec does not throw, `ran` does not list DATUM-40, the build succeeds", () => {
    const s = fig(["data", "control"], undefined)
    const ran = core.assertValidSpec(clone(s))
    expect(ran).not.toContain("DATUM-40")
    expect(core.checksRunOf(core.validateSpec(clone(s)))).toEqual(ran)
    const built = buildDiagramSvg(clone(s), { release: true })
    expect(built.svg.length).toBeGreaterThan(0)
    expect(built.report.issues.filter((i) => i.status === "FAIL")).toEqual([])
  })

  test("SPEC_CHECK_IDS lists DATUM-40 right before DATUM-34; DATUM-25L stays right after DATUM-34", () => {
    const ids = [...core.SPEC_CHECK_IDS] as string[]
    expect(ids.indexOf("DATUM-40")).toBe(ids.indexOf("DATUM-34") - 1)
    expect(ids.indexOf("DATUM-25L")).toBe(ids.indexOf("DATUM-34") + 1)
    expect(ids[ids.length - 1]).toBe("P3-diamond-exits")
  })
})

describe("row 89 DATUM-40 silent when the key labels cover the meanings", () => {
  test("object entries {symbol, label} for every meaning: silent", () => {
    expect(d40(fig(["data", "control"], [{ symbol: "data", label: "aliran video" }, { symbol: "control", label: "sinyal alarm" }]))).toEqual([])
  })
  test("legacy string rows naming every meaning: silent", () => {
    expect(d40(fig(["data", "control"], ["data = aliran video", "control = sinyal alarm"]))).toEqual([])
  })
  test("one meaning only (no key is printed): silent", () => {
    expect(autoKeyEntries(fig(["data", "data"], undefined) as never)).toEqual([])
    expect(d40(fig(["data", "data"], undefined))).toEqual([])
  })
  test("only one meaning left on its default label: silent (rule is two or more)", () => {
    expect(d40(fig(["data", "control"], [{ symbol: "data", label: "aliran video" }]))).toEqual([])
  })
  test("free-text legacy row that names no meaning is not reported", () => {
    expect(d40(fig(["data", "control"], ["data = aliran video", "control = sinyal", "Catatan: semua tautan serat"]))).toEqual([])
  })
})

describe("row 89 DATUM-40 author entries the key cannot draw", () => {
  test("unknown symbol: REPORT that no sample exists, label printed as written", () => {
    const s = fig(["data", "control"], [{ symbol: "data", label: "aliran" }, { symbol: "control", label: "kendali" }, { symbol: "future", label: "rencana tahap 2" }])
    const r = d40(s)
    expect(r.map((i) => i.status)).toEqual(["REPORT"])
    expect(r[0]!.detail).toBe(`DATUM-40: simbol kunci 'future' tidak dikenal, tidak ada contoh untuk digambar; label "rencana tahap 2" dicetak apa adanya`)
    expect(run(s).filter((i) => i.status === "FAIL")).toEqual([])
  })
  test("known meaning the figure does not draw: REPORT listed but unused", () => {
    const r = d40(fig(["data", "control"], [{ symbol: "data", label: "aliran" }, { symbol: "control", label: "kendali" }, { symbol: "alert", label: "alarm" }]))
    expect(r.map((i) => i.detail)).toEqual([
      `DATUM-40: legend[] menyebut 'alert' ("alarm") yang tidak dipakai gambar ini; hapus atau pakai maknanya (GD-06-22)`,
    ])
  })
  test("defaults and author problems together: (a) first, then one per entry in legend order", () => {
    const r = d40(fig(["data", "control", "sync"], [{ symbol: "tentative", label: "sementara" }, { symbol: "verify", label: "cek" }]))
    expect(r).toHaveLength(3)
    expect(r[0]!.detail).toStartWith("DATUM-40: 3 makna gambar tanpa label kunci penulis: data, control, sync;")
    expect(r[1]!.detail).toStartWith("DATUM-40: simbol kunci 'tentative' tidak dikenal")
    expect(r[2]!.detail).toStartWith("DATUM-40: legend[] menyebut 'verify' (\"cek\")")
  })
})

describe("row 89 DATUM-34 counts the automatic key", () => {
  test("printed mark without any legend: DATUM-34 PASS; DATUM-40 reports data and PEMASOK on default labels", () => {
    const s = fig(["data"], undefined, ["PEMASOK"])
    expect(run(s).filter((i) => i.checkId === "DATUM-34").map((i) => i.status)).toEqual(["PASS"])
    expect(d40(s)[0]!.detail).toContain("data, PEMASOK")
  })
  test("{symbol, label} legend for the mark: DATUM-34 PASS, DATUM-40 silent, no [object Object]", () => {
    const s = fig(["data"], [{ symbol: "PEMASOK", label: "klaim pemasok" }, { symbol: "data", label: "aliran" }], ["PEMASOK"])
    const all = run(s)
    expect(all.filter((i) => i.checkId === "DATUM-34").map((i) => i.status)).toEqual(["PASS"])
    expect(d40(s)).toEqual([])
    expect(JSON.stringify(all)).not.toContain("[object Object]")
  })
})

describe("row 89 registry row DATUM-40", () => {
  test("group A, lapor, build, S, GD-06-22, structure; default enforcement report (not block)", () => {
    const d = getLintDef("DATUM-40")!
    expect([d.group, d.title, d.limit, d.stage, [...d.hqMode], d.ruleRef, d.module, d.blocksIngest]).toEqual([
      "A",
      "Makna gambar tanpa label kunci",
      "lapor",
      "build",
      ["S"],
      "GD-06-22",
      "structure",
      false,
    ])
    expect(defaultEnforcement(d)).toBe("report")
    expect(LINT_REGISTRY.filter((x) => x.id === "DATUM-40")).toHaveLength(1)
    expect(LINT_REGISTRY.filter((x) => x.group === "A")).toHaveLength(49) // 1.3.8 row 54c: + DATUM-42..49 (F11 kind codes) 41 -> 49; 1.3.7 row 97: + DATUM-41 (group A, last row) 40 -> 41
  })
})
