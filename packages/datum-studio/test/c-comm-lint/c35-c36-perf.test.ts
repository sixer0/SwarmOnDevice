// Swarm 1.3.5 CS-9a (C44; CS-7c finding): C-35 (lowercase-after-stop.ts) and C-36 (sentence-without-predicate.ts)
// are linear on one long paragraph. Before, C-35 ran a `$`-anchored regex and trim() over the whole text before every
// candidate full stop, and C-36 called C-35 and also rescanned the sentence in three regexes (quantity tail, bracket
// strip, chunk punctuation): 64 KiB of "a. " took 1.5 s per rule, "Panjang 40 km " + "." 2.4 s for C-36.
// Findings are unchanged: the digests below are the base (HEAD e50ed70b3a) output over the inputs of
// c35-c36-corpus.ts. The full base-vs-patched comparison (all texts of test/ and vendor/, 1.3 million generated
// texts) is recorded in implementation/cs9a_c35_c36_perf.md.
import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { checkText, TEXT_CHECK_MAX_BYTES } from "../../src/mcp-host/text-check"
import { buildContext, LANGUAGE_SCANNERS } from "../../vendor/src/lib/studio/engine/lint/language/checks"
import { findLowercaseAfterStop } from "../../vendor/src/lib/studio/engine/lint/language/lowercase-after-stop"
import { extractLayers } from "../../vendor/src/lib/studio/engine/lint/language/prose"
import { findSentencesWithoutPredicate, hasPredicate } from "../../vendor/src/lib/studio/engine/lint/language/sentence-without-predicate"
import { ADVERSARIAL, generatedTexts } from "./c35-c36-corpus"
import { markdownSnapshot } from "./fixture-doc"

const scan = (id: "C-35" | "C-36", text: string, lang: "ID" | "EN") => {
  const snap = markdownSnapshot(text, lang) as never
  return LANGUAGE_SCANNERS[id](buildContext(extractLayers(snap), {}, lang, snap))
}

describe("C44: C-35 and C-36 findings unchanged", () => {
  test("cores on 4 000 generated texts and the 27 adversarial texts: digest equal to the base rules", () => {
    const h = createHash("sha256")
    let c35 = 0
    let c36 = 0
    const texts = [...generatedTexts(1351, 4000), ...Object.values(ADVERSARIAL)]
    for (const t of texts) {
      const a = findLowercaseAfterStop(t)
      const b = findSentencesWithoutPredicate(t, "ID")
      const c = findSentencesWithoutPredicate(t, "EN")
      c35 += a.length
      c36 += b.length + c.length
      h.update(JSON.stringify([a, b, c, t.length <= 4096 ? [hasPredicate(t, "ID"), hasPredicate(t, "EN")] : null]) + "\n")
    }
    expect([texts.length, c35, c36, h.digest("hex")]).toEqual([4027, 42156, 806, "4a8e4ac8e6995323f6f38a128ae1ed92f06bc272d75ca70f5911072aad02b1e4"])
  })

  test("scanners on 80 generated documents x ID/EN: digest equal to the base rules", () => {
    const h = createHash("sha256")
    const gen = generatedTexts(1352, 400)
    let docs = 0
    let reports = 0
    for (let i = 0; i < gen.length; i += 5) {
      const doc = gen.slice(i, i + 5).join("\n\n")
      for (const lang of ["ID", "EN"] as const) {
        const out = [scan("C-35", doc, lang), scan("C-36", doc, lang)]
        reports += out.flat().filter((x) => x.status === "REPORT").length
        docs += 1
        h.update(JSON.stringify(out) + "\n")
      }
    }
    // F-13 (review N-5): the harness now builds its snapshot with the tool's parser, so block addresses read
    // `baris <line>` (base harness digest 095afb16…). With each address and block id replaced by its index, both
    // harnesses give ffa7ed24…: the findings are the base rules' (implementation/f13_markers_dedup_docs.md).
    expect([docs, reports, h.digest("hex")]).toEqual([160, 232, "316026c1ee8ef988127a43c845a8cae826c622936e2ceb4bf4f06e995b0b521c"])
  })

  test("readable cases (each value checked against the base rules)", () => {
    const c35: Array<[string, Array<[number, string]>]> = [
      ["Nilai naik. kemudian turun.", [[10, "kemudian"]]],
      ["Surat untuk Dr. sari dikirim.", []],
      ["Gambar 3. memuat denah.", []],
      ["Dibuat oleh A. wibowo kemarin.", []],
      ["Tegangan 5 V. lalu turun.", [[12, "lalu"]]],
      ["1.2. ruang lingkup dibahas.", []],
      ["Lihat butir 1. lalu 2. nanti.", [[13, "lalu"], [21, "nanti"]]],
      // a lone high surrogate before U+FEFF: JavaScriptCore reads the two units as one code point, as the base did
      ["x \ud835\ufeffa. organize", [[5, "organize"]]],
      ["x \ud835a. organize", []],
    ]
    for (const [t, want] of c35) expect([t, findLowercaseAfterStop(t).map((x) => [x.index, x.word])]).toEqual([t, want])
    const c36: Array<[string, boolean, string[]]> = [
      ["Panjang ruas 40 km.", true, []],
      ["Kamera gerbang utara lantai dua.", false, ["Kamera gerbang utara lantai dua."]],
      ["Kamera [gerbang utara lantai dua.", false, ["Kamera [gerbang utara lantai dua."]],
      ["Kamera gerbang ))))x utara lantai.", false, ["Kamera gerbang ))))x utara lantai."]],
      ["Kamera (gerbang) 40 km.", true, []],
    ]
    for (const [t, pred, want] of c36) {
      expect([t, hasPredicate(t, "ID"), findSentencesWithoutPredicate(t, "ID").map((x) => x.sentence)]).toEqual([t, pred, want])
    }
  })
})

describe("AC-LNT-7 shape for C-35 and C-36 (C44)", () => {
  test("each rule, core and scanner, finishes each 64 KiB adversarial text in under 200 ms (ID and EN)", () => {
    scan("C-35", "Pemanasan. lalu.", "ID")
    scan("C-36", "Pemanasan. lalu.", "ID")
    const slow: string[] = []
    let max = 0
    const time = (label: string, f: () => unknown) => {
      const t0 = performance.now()
      f()
      const ms = performance.now() - t0
      max = Math.max(max, ms)
      if (ms >= 200) slow.push(`${label} ${ms.toFixed(1)} ms`)
    }
    for (const [name, text] of Object.entries(ADVERSARIAL)) {
      time(`${name}/C-35 core`, () => findLowercaseAfterStop(text))
      for (const lang of ["ID", "EN"] as const) {
        time(`${name}/C-36 core ${lang}`, () => findSentencesWithoutPredicate(text, lang))
        time(`${name}/C-35 scanner ${lang}`, () => scan("C-35", text, lang))
        time(`${name}/C-36 scanner ${lang}`, () => scan("C-36", text, lang))
      }
    }
    console.log(`cs9a C-35/C-36 max ${max.toFixed(1)} ms over ${Object.keys(ADVERSARIAL).length * 7} runs`)
    expect(slow).toEqual([])
  }, 30_000)

  test("studio_text_check, doc and chat x ID and EN, each adversarial text (\"a. \" included) in under 1 s", () => {
    checkText("Pemanasan.", "ID", "doc")
    const slow: string[] = []
    let max = 0
    let runs = 0
    for (const [name, full] of Object.entries(ADVERSARIAL)) {
      let text = full
      while (Buffer.byteLength(text) > TEXT_CHECK_MAX_BYTES) text = text.slice(0, text.length - 1024)
      for (const lang of ["ID", "EN"] as const) {
        for (const mode of ["doc", "chat"] as const) {
          const t0 = performance.now()
          const r = checkText(text, lang, mode)
          const ms = performance.now() - t0
          runs += 1
          max = Math.max(max, ms)
          expect([name, r.ok]).toEqual([name, true])
          if (ms >= 1000) slow.push(`${name}/${lang}/${mode} ${ms.toFixed(0)} ms`)
        }
      }
    }
    console.log(`cs9a text check max ${max.toFixed(0)} ms over ${runs} runs`)
    expect(slow).toEqual([])
  }, 60_000)
})
