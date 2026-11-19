// Row PU-2 (Swarm 1.3.5; spec 04 §2.6, AC-PUS-6): fidelity for stored documents. Each fixture of the AC-PUS-3 corpus
// is re-rendered to HTML and DOCX and compared with the base text the row saved before any vendor edit
// (fixtures/pu2-base-text.json, `_render-corpus.ts` at base 47a4b2d2ee + PU-1):
//  1. after removing only the internal mark furniture (an internal glyph with its generated label and one separator,
//     and the PROVENANS key word), the head text equals the base text, in both formats;
//  2. the head text is the base text with characters deleted only (no character added or changed), and every deleted
//     character belongs to that furniture (internal glyphs, label letters, separators, the PROVENANS key);
//  3. the FIDELITY check gives the base status with 0 findings;
//  4. the fixture file and the composed snapshot read back unchanged (sha256 before and after the render);
//  5. the release verdicts and the DATUM-11/22/C-31 statuses equal the PU-1 base (fixtures/pu1-base-lint.json).
import { beforeAll, describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { useStudioEnv } from "../ported/_env"
import { lintCorpus } from "./_corpus"
import { type CorpusRender, INTERNAL_GLYPHS, renderCorpus, withoutInternalMarks } from "./_render-corpus"

useStudioEnv()

const BASE = JSON.parse(readFileSync(path.join(import.meta.dir, "fixtures", "pu2-base-text.json"), "utf8")) as CorpusRender[]
const BASE_LINT = JSON.parse(readFileSync(path.join(import.meta.dir, "fixtures", "pu1-base-lint.json"), "utf8")) as Array<{ name: string }>
const FURNITURE = new Set([...INTERNAL_GLYPHS, ..."·,.", ..."TERUKURDITURUNKANASUMSIMEASUREDDERIVEDASSUMED", ..."PROVENANSPROVENANCEprovenansprovenance"])

/** Greedy check that `head` is `base` with characters deleted only; returns the deleted characters. */
function deletedChars(base: string, head: string): string[] | null {
  const out: string[] = []
  let j = 0
  for (const c of base) {
    if (j < head.length && head[j] === c) j++
    else out.push(c)
  }
  return j === head.length ? out : null
}

const squash = (s: string) => s.replace(/[\s ]+/gu, "")

describe("PU-2 stored-document fidelity (AC-PUS-6)", () => {
  let head: CorpusRender[]
  beforeAll(async () => {
    head = await renderCorpus()
  }, 120_000)

  test("the corpus is the AC-PUS-3 corpus, rendered in the same order as the base", () => {
    expect(head.map((h) => h.name)).toEqual(BASE.map((b) => b.name))
  })

  for (const b of BASE) {
    test(`${b.name}: text equals base after removing only the internal mark furniture (HTML and DOCX)`, () => {
      const h = head.find((x) => x.name === b.name)!
      expect(withoutInternalMarks(h.html)).toBe(withoutInternalMarks(b.html))
      expect(withoutInternalMarks(h.docx.join("\n"))).toBe(withoutInternalMarks(b.docx.join("\n")))
      for (const [base, now] of [[b.html, h.html], [b.docx.join(""), h.docx.join("")]] as const) {
        const gone = deletedChars(squash(base), squash(now))
        expect(gone).not.toBeNull()
        expect(gone!.filter((c) => !FURNITURE.has(c))).toEqual([])
        const keys = (x: string) => (x.match(/PROVENAN(?:S|CE)/giu) ?? []).length
        expect(gone!.filter((c) => c === ".").length).toBeLessThanOrEqual(keys(base) - keys(now))
      }
      const count = (s: string) => [...s].filter((c) => INTERNAL_GLYPHS.includes(c)).length
      console.log(`[AC-PUS-6] ${b.name}: internal glyphs HTML ${count(b.html)} -> ${count(h.html)}, DOCX ${count(b.docx.join(""))} -> ${count(h.docx.join(""))}; text deleted HTML ${squash(b.html).length - squash(h.html).length}, DOCX ${squash(b.docx.join("")).length - squash(h.docx.join("")).length} chars`)
    })

    test(`${b.name}: FIDELITY check as base with 0 findings; fixture and snapshot unchanged`, () => {
      const h = head.find((x) => x.name === b.name)!
      expect(h.fidelity).toEqual(b.fidelity)
      expect(h.fidelity.HTML.findings).toEqual([])
      expect(h.fidelity.DOCX.findings).toEqual([])
      expect(h.fileSha[0]).toBe(h.fileSha[1])
      expect(h.fileSha[0]).toBe(b.fileSha[0])
      expect(h.snapSha[0]).toBe(h.snapSha[1])
      expect(h.snapSha[0]).toBe(b.snapSha[0])
    })
  }

  // The detail texts of C-31 and DATUM-22 PASS lines name ◫ / PUSTAKA since PU-1 (its own AC-PUS-3 compares the same
  // way): the verdicts, every check id:status per tier and the statuses of the three tracked rules are compared.
  test("release verdicts and DATUM-11/22/C-31 statuses equal the PU-1 base", async () => {
    // C-30 is left out of `all`: row BK-G2 changes what it reports (spec 04 §2.4, report-only, no verdict can move).
    const shape = (v: any) => ({ name: v.name, tier: v.tier, release: v.release, all: Object.fromEntries(Object.entries(v.all).map(([t, xs]) => [t, (xs as string[]).filter((x) => !x.startsWith("C-30:"))])), checks: Object.fromEntries(Object.entries(v.checks).map(([k, xs]) => [k, (xs as string[]).map((x) => x.split(" ")[0])])) })
    const now = await lintCorpus()
    expect(now.map(shape)).toEqual(BASE_LINT.map(shape))
    for (const v of now) console.log(`[AC-PUS-6] ${v.name}: NOTA ${v.release.NOTA}, TERBIT ${v.release.TERBIT}`)
  }, 120_000)
})
