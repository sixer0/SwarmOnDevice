// Swarm 1.3.7 row 42b (C39): corpus measurement report. Opt-in (ROW42_REPORT=1): prints pass / defect / refused per
// family and per spec at 166 mm (and 128 mm when ROW42_REPORT_128=1), the numbers rows/42b.md quotes before and after
// the layered.ts tier compaction. It asserts nothing; the corpus guard test lives in row42-density.test.ts.
import { describe, test } from "bun:test"
import { existsSync } from "node:fs"
import { useStudioEnv } from "../ported/_env"
import { CORPUS_DIR, corpusSpecs } from "./corpus-adapter"
import { buildOutcome } from "./measure-corpus"

useStudioEnv()

describe.skipIf(!process.env.ROW42_REPORT || !existsSync(CORPUS_DIR))("row 42b: corpus report (opt-in)", () => {
  for (const width of process.env.ROW42_REPORT_128 ? [166, 128] : [166]) {
    test(`corpus at ${width} mm`, async () => {
      const out = await Promise.all(corpusSpecs(width).map((a) => buildOutcome(a)))
      const fam = new Map<string, Record<string, number>>()
      for (const o of out) {
        const row = fam.get(o.family) ?? { pass: 0, defect: 0, refused: 0 }
        row[o.result]++
        fam.set(o.family, row)
      }
      const total = { pass: 0, defect: 0, refused: 0 }
      const lines = [...fam].sort().map(([f, r]) => {
        total.pass += r.pass
        total.defect += r.defect
        total.refused += r.refused
        return `| ${f} | ${r.pass} | ${r.defect} | ${r.refused} |`
      })
      console.log(`\n## ${width} mm\n| family | pass | defect | refused |\n|---|---|---|---|\n${lines.join("\n")}\n| total | ${total.pass} | ${total.defect} | ${total.refused} |`)
      for (const o of out.sort((a, b) => a.name.localeCompare(b.name)))
        console.log(`${width} | ${o.name} | ${o.family} | ${o.result} | ${o.result === "refused" ? `${o.checkId} ${process.env.ROW42_REPORT_MSG ? o.message : ""}` : (o.defects ?? []).join(",")}`)
    }, 300_000)
  }
})
