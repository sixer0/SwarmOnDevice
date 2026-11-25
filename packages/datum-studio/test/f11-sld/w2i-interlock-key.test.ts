/**
 * Swarm 1.3.8 W2-I (C33, row 62 request; F11-A 3.2 rule 11): a ranked sld with `interlocks` gets one automatic key row
 * "interlok" (text-only, labelSource `standard` so DATUM-40 skips it); no interlocks -> no row; other families never.
 */
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { useStudioEnv } from "../ported/_env"
useStudioEnv()
const STUDIO = "../../vendor/src/lib/studio"
const { autoKeyEntries } = await import(`${STUDIO}/engine/diagram/core/key`)
const { buildDiagramSvg } = await import(`${STUDIO}/engine/diagram/build`)
const { lintDiagramGeometry } = await import(`${STUDIO}/engine/diagram/fit/lint`)

type J = Record<string, any>
const fixture = (name: string, w?: number): J => {
  const s = JSON.parse(readFileSync(path.join(import.meta.dir, "fixtures", `${name}.json`), "utf8")) as J
  return w ? { ...s, width_mm: w } : s
}
const interlockRows = (s: J, lang?: "ID" | "EN") => autoKeyEntries(s, lang ? { lang } : {}).filter((e: J) => e.symbol === "sld-interlock")

describe("W2-I: automatic interlok key row", () => {
  test("dg_sld_rail_pos (interlock qa1-qa2) prints one standard row after the authored rows", () => {
    const e = autoKeyEntries(fixture("dg_sld_rail_pos"))
    const rows = e.filter((x: J) => x.symbol === "sld-interlock")
    expect(rows).toEqual([{ symbol: "sld-interlock", group: "symbols", sample: { kind: "none" }, label: "interlok", labelSource: "standard", used: true }])
    expect(e[e.length - 1].symbol).toBe("sld-interlock")
    expect(interlockRows(fixture("dg_sld_rail_pos"), "EN").map((x: J) => x.label)).toEqual(["interlock"])
  })
  test("dg_sld_rail_dual (no interlocks) and an empty interlocks array print no row", () => {
    expect(interlockRows(fixture("dg_sld_rail_dual"))).toEqual([])
    expect(interlockRows({ ...fixture("dg_sld_rail_dual"), interlocks: [] })).toEqual([])
  })
  test("interlocks on a non-sld family never add the row (P1-sld refuses the field there)", () => {
    expect(interlockRows({ ...fixture("dg_sld_rail_pos"), family: "flow" })).toEqual([])
  })
  test("dg_sld_rail_pos @166 builds with the row in the key, lint zero, no DATUM-40, deterministic", () => {
    const r = buildDiagramSvg(fixture("dg_sld_rail_pos", 166), { release: true })
    expect(r.svg.split(">interlok<").length - 1).toBe(2) // the line label above qa1-qa2 and the key row
    expect(lintDiagramGeometry(r.svg).defects).toEqual([])
    expect(JSON.stringify(r.report).includes("DATUM-40")).toBe(false)
    expect(buildDiagramSvg(fixture("dg_sld_rail_pos", 166), { release: true }).svg).toBe(r.svg)
  })
})
