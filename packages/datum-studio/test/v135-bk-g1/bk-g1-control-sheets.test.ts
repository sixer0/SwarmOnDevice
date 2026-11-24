// @ts-nocheck BK-G1: fixtures are free-form contract JSON from the ported kit (itself @ts-nocheck).
// Swarm 1.3.5 BK-G1 (research/05c §D "C19 / N-3" and "C19b"; verification/03_code_review.md N-3): pure compose round
// trips, no DB, no port.
//
// 1. N-3. `controlSheet` is not single per skeleton (registry/slots.ts:67) and a non-INPUT control sheet without a
//    payload still renders (snapshot.ts willHaveUnit). Such a sheet reads the template method statement when a figure
//    is unchecked (front.ts controlSheetFront). Row 26 decided "author text everywhere" from `source.sections` only, so
//    a second sheet with the author's own text dropped the template keys and the D-258 guard refused the write.
// 2. C19b. Compose forwards non-default `chart.kind.<code>.*` template values into the chart spec (blocks.ts
//    kindTemplateParams), but the stored compose context did not keep them, so recompose rebuilt a different chart.
// Both tests fail at base 47a4b2d2ee (recompose sha differs) and pass after the fix. The pins at the end keep every
// other document's stored context unchanged.
import { useStudioEnv } from "../ported/_env"
useStudioEnv()
import { describe, expect, test } from "bun:test"
import { composeV2 } from "../../vendor/src/lib/studio/services/compose"
import { composeRecomposer } from "../../vendor/src/lib/studio/services/compose/register"
import { canonicalSha256 } from "../../vendor/src/lib/studio/services/revisions/canonical"
import { datumSlots, defaultParams, e1, merge, skeletonInput } from "../ported/structure/_kit"

const CS_KEYS = ["controlSheet.methodStatement.text", "controlSheet.verificationChain"] as const
const SORT = "chart.kind.P-01.sort"
const t = (text: string) => ({ text })
const SOURCE = { text: "Data uji fiktif.", provenance: ["TERUKUR"] }
const DIAGRAM = {
  type: "diagram",
  spec: { family: "flow", nodes: [{ id: "a", label: "Terima" }, { id: "b", label: "Periksa" }], edges: [{ from: "a", to: "b" }], labels_verified: false },
  caption: t("Alur uji."),
  source: SOURCE,
}
const CHART = { type: "chart", code: "P-01", data: { shape: "categorical", points: [{ label: "A", value: 3 }, { label: "B", value: 5 }] }, caption: t("Nilai per lokasi."), source: SOURCE }

/** DATUM skeleton plus a second control sheet "controlSheetPre" (MIXED, so it renders without a payload) before the first. */
function twoSheetSlots() {
  const slots = datumSlots().map((s) => ({ ...s, position: s.position + 1 }))
  const pre = { ...slots.find((s) => s.slotKey === "controlSheet"), slotKey: "controlSheetPre", label: "Lembar Kendali Awal", position: 1, contentMode: "MIXED" }
  const cover = slots.find((s) => s.slotKey === "cover")
  cover.position = 0
  return [cover, pre, ...slots.filter((s) => s.slotKey !== "cover")].map((s, i) => ({ ...s, position: i + 1 }))
}

/** E1 (kit, the author's plain method statement on `controlSheet`) at TERBIT; optional blocks appended to chapter 2. */
function compose(opts: { slots?: ReturnType<typeof datumSlots>; blocks?: unknown[]; params?: Record<string, unknown>; slotParams?: Record<string, Record<string, unknown>>; tier?: "TERBIT" | "SERAH" | "NOTA" }) {
  const tier = opts.tier ?? "TERBIT"
  const d = e1()
  d.meta.tier = tier
  if (tier === "NOTA") for (const k of ["cover", "controlSheet", "signature", "toc"]) delete d.sections[k]
  for (const b of opts.blocks ?? []) d.sections.content.chapters[1].sections[0].blocks.push(structuredClone(b))
  const merged = merge(d, undefined, { tier, slots: opts.slots }).doc
  return composeV2({ source: merged, skeleton: skeletonInput(opts.slots), tier, params: { ...defaultParams(), ...opts.params }, slotParams: opts.slotParams })
}

async function recomposeSha(r: ReturnType<typeof compose>): Promise<string> {
  const rebuilt = await composeRecomposer()({ revisionId: "rev-bk-g1", source: r.snapshot.source, stored: r.snapshot, rows: r.rows })
  return canonicalSha256(rebuilt)
}

describe("BK-G1 N-3: two control sheets, one rendered without a payload (C19)", () => {
  for (const tier of ["TERBIT", "SERAH"] as const) {
    test(`${tier}: sheet A (MIXED, no payload) + sheet B (author text) + unchecked diagram: keys kept, recompose gives the stored sha`, async () => {
      const r = compose({ slots: twoSheetSlots(), blocks: [DIAGRAM], tier })
      const units = r.snapshot.units.filter((u) => u.kind === "controlSheet").map((u) => u.key)
      expect(units).toEqual(["F:controlSheetPre", "F:controlSheet"])
      const pre = r.snapshot.blocks.find((b) => b.address === "F:controlSheetPre")
      expect(pre.content.data.methodStatement.text.startsWith("Dokumen ini diperiksa melalui rantai verifikasi")).toBe(true)
      expect(await recomposeSha(r)).toBe(r.snapshotSha256)
      for (const k of CS_KEYS) expect(Object.keys(r.snapshot.compose.params)).toContain(k)
    })
  }

  test("both rendered sheets carry the author's text: template keys not read, not stored, round trip holds", async () => {
    const slots = twoSheetSlots()
    const d = e1()
    d.sections.controlSheetPre = { type: "controlSheet", methodStatement: t("Metode lembar awal.") }
    for (const b of [DIAGRAM]) d.sections.content.chapters[1].sections[0].blocks.push(structuredClone(b))
    const r = composeV2({ source: merge(d, undefined, { tier: "TERBIT", slots }).doc, skeleton: skeletonInput(slots), tier: "TERBIT", params: defaultParams() })
    for (const k of CS_KEYS) expect(Object.keys(r.snapshot.compose.params)).not.toContain(k)
    expect(await recomposeSha(r)).toBe(r.snapshotSha256)
  })

  test("sheet A as INPUT without a payload renders a placeholder only: keys not stored, round trip holds", async () => {
    const slots = twoSheetSlots().map((s) => (s.slotKey === "controlSheetPre" ? { ...s, contentMode: "INPUT", required: false } : s))
    const r = compose({ slots, blocks: [DIAGRAM] })
    expect(r.snapshot.units.filter((u) => u.kind === "controlSheet").map((u) => u.key)).toEqual(["F:controlSheet"])
    for (const k of CS_KEYS) expect(Object.keys(r.snapshot.compose.params)).not.toContain(k)
    expect(await recomposeSha(r)).toBe(r.snapshotSha256)
  })
})

describe("BK-G1 C19b: non-default chart.kind.* template values are stored like the T-14 keys", () => {
  test("document param chart.kind.P-01.sort = natural (default valueDesc): stored, and recompose equals compose", async () => {
    expect(defaultParams()[SORT]).not.toBe("natural")
    const r = compose({ blocks: [CHART], params: { [SORT]: "natural" } })
    const chart = r.snapshot.blocks.find((b) => b.type === "chart")
    expect(chart.content.spec.params?.[SORT]).toBe("natural")
    expect(await recomposeSha(r)).toBe(r.snapshotSha256)
    expect(r.snapshot.compose.params[SORT]).toBe("natural")
  })

  test("slot param chart.kind.P-01.sort = natural on the content slot: stored in slotParams, recompose equals compose", async () => {
    const r = compose({ blocks: [CHART], slotParams: { content: { ...defaultParams(), [SORT]: "natural" } } })
    expect(await recomposeSha(r)).toBe(r.snapshotSha256)
    expect(r.snapshot.compose.slotParams.content[SORT]).toBe("natural")
    expect(r.snapshot.compose.params[SORT]).toBeUndefined()
  })

  test("chart.kind.* at the registry default (every registered one): nothing stored", () => {
    const r = compose({ blocks: [CHART, DIAGRAM] })
    expect(Object.keys(r.snapshot.compose.params).filter((k) => k.startsWith("chart.kind."))).toEqual([])
    expect(Object.keys(defaultParams()).filter((k) => k.startsWith("chart.kind.")).length).toBeGreaterThan(100)
  })
})

// Recorded at base 47a4b2d2ee (before BK-G1) with this file's fixtures: documents the fix must not touch keep the
// byte-identical snapshot (AC-BKL-4: no stored compose context changes outside the refused cases).
const BASE_SHA = {
  // 1.3.7 row 72b (SF 6.2, C23): captioned diagram without an authored title -> `titleSource: "caption"`; stripping
  // only that field restores both base shas (row 72b scratch proof). Measured in row 116.
  terbitChartDiagram: "dbb9394b2a083ca72ab3dede5e6c9b353fecada343ef03c9c3aca7a997a15a31",
  notaChartDiagram: "83fe43a2988d58441a12e06df7d377c1f470b338c6bb0f4a600e6008c1d62969",
  twoSheetsNoFigure: "da552c6a7e4207648ec75a70dc8979a918f47b087d63a4778b6328ced672e16b",
}

describe("BK-G1 no sha churn (AC-BKL-4)", () => {
  test("TERBIT (author text, one sheet) and NOTA with a chart and an unchecked diagram: byte-identical to base", () => {
    expect(compose({ blocks: [CHART, DIAGRAM] }).snapshotSha256).toBe(BASE_SHA.terbitChartDiagram)
    expect(compose({ blocks: [CHART, DIAGRAM], tier: "NOTA" }).snapshotSha256).toBe(BASE_SHA.notaChartDiagram)
  })

  test("two control sheets without an unchecked figure: byte-identical to base, keys not stored", () => {
    const r = compose({ slots: twoSheetSlots(), blocks: [CHART] })
    expect(r.snapshotSha256).toBe(BASE_SHA.twoSheetsNoFigure)
    for (const k of CS_KEYS) expect(Object.keys(r.snapshot.compose.params)).not.toContain(k)
  })
})
