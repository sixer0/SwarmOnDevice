// Swarm 1.3.5 CS-8a (spec 03_comm_spec §4.8 AC-LNT-7, §5.2 AC-CSV-2): one timing table for every prose rule that is
// new or changed in 1.3.5, each timed alone on 64 KiB adversarial texts. New: C-30, C-33, C-38 (CS-7a), C-A4, C-16.6
// (CS-7b). Changed: C-35, C-36 (CS-9a, linear), C-37 (internal-abbreviations.json edited), and the shared context
// (sentence splitter in tokenize.ts, CS-7c step 0). Limit 200 ms per rule, as AC-LNT-7 states. The whole-tool runs
// (doc and chat, so the chat rules C-CHAT-01..06) are in text-check.test.ts.
import { describe, expect, test } from "bun:test"
import { buildContext, LANGUAGE_SCANNERS } from "../../vendor/src/lib/studio/engine/lint/language/checks"
import { extractLayers } from "../../vendor/src/lib/studio/engine/lint/language/prose"
import { markdownSnapshot } from "./fixture-doc"

const SIZE = 64 * 1024
const LIMIT_MS = 200
const RULES = ["C-30", "C-33", "C-38", "C-A4", "C-16.6", "C-35", "C-36", "C-37"] as const
const fill = (unit: string) => unit.repeat(Math.ceil(SIZE / unit.length)).slice(0, SIZE)
const INPUTS: Record<string, string> = {
  "a_": fill("a_"),
  slashes: fill("/"),
  digits: fill("1234567890"),
  punctuation: fill(".,;:!?…-"),
  "dots and spaces": fill(". "),
  "a. repeated": fill("a. "),
  "initials": fill("A. B. "),
  "one long word": fill("a"),
  "snake near miss": fill("a_b_"),
  "hex near miss": fill("0a1b2c3d4e5f"),
  "path near miss": fill("a/b.c/"),
  "file:line": fill("x.ts:1 "),
  "number classes": fill("1.000,5 Rp 5.000 Rp5 18 % 18% "),
  "long sentence": fill("kata ") + ".",
  "mixed": fill("Analisa resiko yg komprehensif Rp 5.000 dan 18 % — calc_x.py, sehingga memastikan. "),
}

describe("AC-LNT-7 every new or changed rule, alone, on 64 KiB", () => {
  test(`each rule scanner and the shared context under ${LIMIT_MS} ms, ID and EN`, () => {
    for (const lang of ["ID", "EN"] as const) {
      const snap = markdownSnapshot("Pemanasan. Kalimat kedua.", lang) as never
      const ctx = buildContext(extractLayers(snap), {}, lang, snap)
      for (const r of RULES) LANGUAGE_SCANNERS[r](ctx)
    }
    const slow: string[] = []
    const worst: Record<string, number> = {}
    for (const [name, text] of Object.entries(INPUTS)) {
      for (const lang of ["ID", "EN"] as const) {
        const snap = markdownSnapshot(text, lang) as never
        const t0 = performance.now()
        const ctx = buildContext(extractLayers(snap), {}, lang, snap)
        const tctx = performance.now() - t0
        worst.context = Math.max(worst.context ?? 0, tctx)
        if (tctx >= LIMIT_MS) slow.push(`${name}/${lang}/context ${tctx.toFixed(0)} ms`)
        for (const r of RULES) {
          const t1 = performance.now()
          LANGUAGE_SCANNERS[r](ctx)
          const ms = performance.now() - t1
          worst[r] = Math.max(worst[r] ?? 0, ms)
          if (ms >= LIMIT_MS) slow.push(`${name}/${lang}/${r} ${ms.toFixed(0)} ms`)
        }
      }
    }
    console.log(`cs8a AC-LNT-7 worst ms per rule over ${Object.keys(INPUTS).length * 2} texts: ${Object.entries(worst).map(([k, v]) => `${k} ${v.toFixed(1)}`).join(", ")}`)
    expect(slow).toEqual([])
  })
})
