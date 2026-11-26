// Swarm 1.3.9 row 146 (K1-T, spec 01_specs_carried.md 3.2, A1/A2): the first render of dg_timeline_schedule at
// 128 mm places its four FS+2 dependency labels off the lane rules, so the build returns the first render (no
// AUTO_FIT) with zero geometry defects. The other timeline builds keep the SVG bytes row 87 recorded at the base
// (implementation/87_k1_probe/out.json).
import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { useStudioEnv } from "../ported/_env"
import type { StudioDiagramV1 } from "../../vendor/src/lib/studio/contract"
useStudioEnv()
const STUDIO = "../../vendor/src/lib/studio"
const { buildDiagramSvg } = await import(`${STUDIO}/engine/diagram/build`)
const { lintDiagramGeometry } = await import(`${STUDIO}/engine/diagram/fit/lint`)

const fx = (name: string): StudioDiagramV1 =>
  JSON.parse(readFileSync(join(import.meta.dir, "..", "rel138-f11b", "fixtures", `${name}.json`), "utf8"))
const at = (s: StudioDiagramV1, w: number) => ({ ...s, width_mm: w }) as StudioDiagramV1
const sha = (s: string) => createHash("sha256").update(s).digest("hex")
const autoFit = (r: { report: { geometry?: Array<{ checkId: string; detail?: string }> } }) =>
  (r.report.geometry ?? []).find((g) => g.checkId === "AUTO_FIT")

describe("row 146 K1-T: timeline dependency labels clear the lane rules in the first render", () => {
  for (const release of [true, false]) {
    test(`A1 dg_timeline_schedule at 128 mm (${release ? "release" : "draft"}): no AUTO_FIT, defects []`, () => {
      const r = buildDiagramSvg(at(fx("dg_timeline_schedule"), 128), { release })
      expect(autoFit(r)?.detail ?? null).toBeNull()
      const lint = lintDiagramGeometry(r.svg)
      expect(lint.defects).toEqual([])
      expect(lint.score).toBe(0)
      // the four FS+2 labels are still drawn
      expect((r.svg.match(/>FS\+2</g) ?? []).length).toBe(4)
    })
  }

  // Row 87 base shas (out.json `targets` / `extra`); release and draft draw the same SVG.
  const BASE: ReadonlyArray<readonly [string, number, string]> = [
    ["dg_timeline_schedule", 166, "b2046589f87d0347b7f0699592a756e5bf658dbcc47c73f1cf4f06e246550964"],
    ["dg_timeline", 128, "308d54ca36236e224dbf5919fd86595d0e8d5d2465a45ddb97236926048f2931"],
    ["dg_timeline", 166, "b9844f5833e2f9b522bf58b7d92f3aaace9affa3cf0d2b3cdab49b1c16934f48"],
  ]
  for (const [name, w, want] of BASE) {
    test(`A2 ${name} at ${w} mm keeps its base bytes and stays first-render clean`, () => {
      for (const release of [true, false]) {
        const r = buildDiagramSvg(at(fx(name), w), { release })
        expect(autoFit(r)?.detail ?? null).toBeNull()
        expect(sha(r.svg)).toBe(want)
      }
    })
  }
})
