// @ts-nocheck row 26 (T-14): fixtures are free-form contract JSON from the ported kit (itself @ts-nocheck).
// Swarm 1.3.5 row 26 (T-14, AC-T14-1, AC-T14-3): pure compose round trip, no DB, no port.
// A TERBIT/SERAH document with a control sheet and one diagram whose labels no person has checked composes its
// method statement from the template (controlSheet.methodStatement.text / controlSheet.verificationChain, compose
// front.ts:185). Before the fix those keys were not kept in the stored compose context, so composeRecomposer() from
// the stored context rebuilt a different control sheet and the D-258 guard refused the write (research/02d_t14_repro.md:
// sha 5a7b... vs cfd5...). The pins below were recorded at base 85648d380c: documents the fix must not touch
// (NOTA, TERBIT without an unchecked figure) keep the byte-identical snapshot.
import { useStudioEnv } from "../ported/_env"
useStudioEnv()
import { describe, expect, test } from "bun:test"
import { NORM_COMPOSE_PARAM_KEYS } from "../../vendor/src/lib/studio/contract/types/v2/norm"
import { COMPOSE_PARAM_KEYS, composeV2 } from "../../vendor/src/lib/studio/services/compose"
import { composeRecomposer } from "../../vendor/src/lib/studio/services/compose/register"
import { canonicalSha256 } from "../../vendor/src/lib/studio/services/revisions/canonical"
import { defaultParams, e1, merge, skeletonInput } from "../ported/structure/_kit"

const NEW_KEYS = ["controlSheet.methodStatement.text", "controlSheet.verificationChain"] as const
const t = (text: string) => ({ text })
const DIAGRAM = {
  type: "diagram",
  spec: { family: "flow", nodes: [{ id: "a", label: "Terima" }, { id: "b", label: "Periksa" }], edges: [{ from: "a", to: "b" }], labels_verified: false },
  caption: t("Alur uji."),
  source: { text: "Data uji fiktif.", provenance: ["TERUKUR"] },
}

/** E1 (kit) without the author's method statement, so the template text is what compose prints; optional diagram. */
function doc(tier: "NOTA" | "TERBIT" | "SERAH", withDiagram: boolean) {
  const d = e1()
  d.meta.tier = tier
  delete d.sections.controlSheet.methodStatement
  if (tier === "NOTA") for (const k of ["cover", "controlSheet", "signature", "toc"]) delete d.sections[k]
  if (withDiagram) d.sections.content.chapters[1].sections[0].blocks.push(structuredClone(DIAGRAM))
  return d
}

function compose(tier: "NOTA" | "TERBIT" | "SERAH", withDiagram: boolean) {
  const merged = merge(doc(tier, withDiagram), undefined, { tier }).doc
  return composeV2({ source: merged, skeleton: skeletonInput(), tier, params: defaultParams() })
}

async function recomposeSha(r: ReturnType<typeof compose>): Promise<string> {
  const rebuilt = await composeRecomposer()({ revisionId: "rev-t14", source: r.snapshot.source, stored: r.snapshot, rows: r.rows })
  return canonicalSha256(rebuilt)
}

// Recorded at base 85648d380c (before row 26) with this file's fixtures.
const BASE_SHA = {
  // 1.3.7 row 72b (SF 6.2, C23): the captioned diagram without an authored title carries `titleSource: "caption"`;
  // removing only that field gives the base sha back (row 72b scratch proof). Measured in row 116.
  notaWithDiagram: "eeb6be9a642deb1ee6a79d108f524b8fd4c6892466e85b0cdaaa2c7ced5cc93d",
  terbitNoFigure: "77e11b9596bb8fb942bd80d9a38e271637e170a4b45435205c1e7e0d9627db6c",
  serahNoFigure: "575929fe7acc8dcdd7d8d360c4e05683f7ff326a976fba442eefdf7c4c85cd19",
}

describe("T-14 compose round trip (AC-T14-1)", () => {
  for (const tier of ["TERBIT", "SERAH"] as const) {
    test(`${tier} + control sheet + unchecked diagram: recompose from the stored context gives the stored sha`, async () => {
      const r = compose(tier, true)
      const ms = r.snapshot.doc.front.controlSheet.data.methodStatement.text as string
      expect(ms.startsWith("Dokumen ini diperiksa melalui rantai verifikasi")).toBe(true)
      expect(ms).toContain("label belum diperiksa manusia")
      expect(await recomposeSha(r)).toBe(r.snapshotSha256)
    })
  }

  test("the stored context keeps both keys, even at the registry default, and its tier is the source meta tier", () => {
    const r = compose("TERBIT", true)
    const p = defaultParams()
    expect(r.snapshot.compose.tier).toBe(r.snapshot.source.meta.tier)
    for (const k of NEW_KEYS) expect(r.snapshot.compose.params[k]).toEqual(p[k])
    for (const k of NEW_KEYS) expect(r.snapshot.compose.slotParams?.controlSheet?.[k] ?? p[k]).toEqual(p[k])
  })
})

describe("T-14 no sha churn (AC-T14-3)", () => {
  test("key lists: COMPOSE_PARAM_KEYS = NORM_COMPOSE_PARAM_KEYS, same order, both new keys last", () => {
    expect([...COMPOSE_PARAM_KEYS]).toEqual([...NORM_COMPOSE_PARAM_KEYS])
    expect(COMPOSE_PARAM_KEYS.slice(-2)).toEqual([...NEW_KEYS])
  })

  test("NOTA with an unchecked diagram: snapshot byte-identical to base, keys not stored", async () => {
    const r = compose("NOTA", true)
    expect(r.snapshotSha256).toBe(BASE_SHA.notaWithDiagram)
    for (const k of NEW_KEYS) expect(Object.keys(r.snapshot.compose.params)).not.toContain(k)
    expect(await recomposeSha(r)).toBe(r.snapshotSha256)
  })

  test("TERBIT with the author's own method statement and an unchecked diagram: template keys not read, not stored, round trip holds", async () => {
    const d = doc("TERBIT", true)
    d.sections.controlSheet.methodStatement = t("Pengukuran langsung di lapangan.")
    const r = composeV2({ source: merge(d, undefined, { tier: "TERBIT" }).doc, skeleton: skeletonInput(), tier: "TERBIT", params: defaultParams() })
    expect(r.snapshot.doc.front.controlSheet.data.methodStatement.text).toBe("Pengukuran langsung di lapangan. Status: draf. label belum diperiksa manusia (1 gambar).")
    for (const k of NEW_KEYS) expect(Object.keys(r.snapshot.compose.params)).not.toContain(k)
    expect(await recomposeSha(r)).toBe(r.snapshotSha256)
  })

  test("TERBIT and SERAH without an unchecked figure: snapshot byte-identical to base, keys not stored", async () => {
    for (const [tier, pin] of [["TERBIT", BASE_SHA.terbitNoFigure], ["SERAH", BASE_SHA.serahNoFigure]] as const) {
      const r = compose(tier, false)
      expect(r.snapshotSha256, tier).toBe(pin)
      for (const k of NEW_KEYS) expect(Object.keys(r.snapshot.compose.params), tier).not.toContain(k)
      expect(await recomposeSha(r), tier).toBe(r.snapshotSha256)
    }
  })
})
