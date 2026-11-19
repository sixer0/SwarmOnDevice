// Swarm 1.3.5 row BK-G2 (research/05c §5 G2: C42, CS-8a, N-2; spec 04 §2.4 and AC-PUS-7).
// - C42: the splitter read "Profile S." as a name initial, because REFERENCE_NOUNS were Indonesian only. The English
//   counterparts and "profile" now count as reference nouns, so "ONVIF Profile S. The ..." is two sentences.
// - CS-8a: C-30 reported all-lower and all-upper snake_case only; a mixed-case identifier such as "U_seg" now counts.
// - C-30 per spec 04 §2.4 (U12): the marks a reader sees printed (PEMASOK ◇, PUSTAKA ◫, from isPrintedMark) and a
//   digraph attached to them or standing alone are no longer reported in prose; the internal marks (■ ◈ △, TERUKUR,
//   DITURUNKAN, ASUMSI) and a digraph attached to them still are. Report only, as before.
// - N-2: the linear splitter of CS-7c pairs a high surrogate only with U+DC00..U+DFFF. A lone high surrogate before
//   U+FC00..U+FFFF is therefore not part of the token, and the intended reading below is two sentences (the pre-CS-7c
//   regex read the pair as one code point and gave one sentence; 03_code_review N-2).
import { describe, expect, test } from "bun:test"
import { findSchemaIdentifiers } from "../../vendor/src/lib/studio/engine/lint/language/comm-kitchen"
import { splitSentences } from "../../vendor/src/lib/studio/engine/lint/language/tokenize"
import { lintLanguage } from "../../vendor/src/lib/studio/engine/lint/language"
import { markdownSnapshot } from "./fixture-doc"

const tokens = (t: string) => findSchemaIdentifiers(t).map((h) => t.slice(h.start, h.end))

describe("C42: English reference nouns end a sentence after a single capital", () => {
  test("the 05c probe gives two sentences", () => {
    expect(splitSentences("The cameras support ONVIF Profile S. The recorder keeps 30 days.")).toEqual([
      "The cameras support ONVIF Profile S.",
      "The recorder keeps 30 days.",
    ])
  })
  test("each English reference noun splits; a name initial still does not", () => {
    for (const noun of ["Appendix", "Section", "Part", "Table", "Figure", "Letter", "Column", "Row", "Type", "Class", "Series", "Revision", "Block", "Zone", "Profile"]) {
      expect([noun, splitSentences(`See ${noun} B. The list follows.`).length]).toEqual([noun, 2])
    }
    expect(splitSentences("The letter was signed by John S. Smith yesterday.")).toEqual(["The letter was signed by John S. Smith yesterday."])
    expect(splitSentences("Dokumen ditandatangani A. Wibowo. Tim menerima salinan.")).toEqual(["Dokumen ditandatangani A. Wibowo.", "Tim menerima salinan."])
  })
})

describe("CS-8a: mixed-case snake_case identifiers", () => {
  test("the 05c probe reports U_seg and nilai_basis", () => {
    const t = "The U_seg value and nilai_basis."
    expect(findSchemaIdentifiers(t).map((h) => [t.slice(h.start, h.end), h.kind])).toEqual([
      ["U_seg", "snake_case"],
      ["nilai_basis", "snake_case"],
    ])
  })
  test("other mixed forms count once each; plain words, URLs and e-mail stay quiet", () => {
    expect(tokens("Isi Nilai_Basis, maxBytes_total, P_in2 dan MAX_BYTES; calc_Storage.py:12.")).toEqual([
      "Nilai_Basis",
      "maxBytes_total",
      "P_in2",
      "MAX_BYTES",
      "calc_Storage.py:12",
    ])
    expect(tokens("Unduh https://contoh.id/U_seg dan kirim ke Tim_A@contoh.id; kata _awal dan akhir_ bukan identifier.")).toEqual([])
  })
})

describe("AC-PUS-7: C-30 and the provenance marks (spec 04 §2.4)", () => {
  test("internal marks, their labels and their digraphs are reported", () => {
    expect(tokens("Nilai ■ dari uji.")).toEqual(["■"])
    expect(tokens("Nilai ◈ dan △ di sini.")).toEqual(["◈", "△"])
    expect(tokens("Angka TERUKUR, DITURUNKAN dan ASUMSI.")).toEqual(["TERUKUR", "DITURUNKAN", "ASUMSI"])
    expect(tokens("Daya 57 W [TERUKUR, B2] dan [■ B2].")).toEqual(["[TERUKUR, B2]", "[■ B2]"])
  })
  test("printed marks, their digraphs and a bare digraph are not reported", () => {
    expect(tokens("Harga ◇ PEMASOK [C3] dan kurva ◫ PUSTAKA [B2].")).toEqual([])
    expect(tokens("Nilai [B2], [PEMASOK, B2], [PUSTAKA; A1] dan [◫ A2], [◇ C3].")).toEqual([])
  })
  test("a mixed paragraph reports only the internal ones, at their offsets", () => {
    const t = "Harga ◇ PEMASOK [C3] dan daya ■ TERUKUR [TERUKUR, B2]; kurva ◫ PUSTAKA [B2]."
    expect(tokens(t)).toEqual(["■", "TERUKUR", "[TERUKUR, B2]"])
  })
  test("document lint: C-30 stays REPORT-only and never reports the printed marks", () => {
    const quiet = lintLanguage(markdownSnapshot("# Bab\n\nHarga kamera ◇ PEMASOK [C3] dan kurva ◫ PUSTAKA [B2] dipakai.\n", "ID") as never, {})
    expect(quiet.filter((i) => i.checkId === "C-30").map((i) => i.status)).toEqual(["PASS"])
    const loud = lintLanguage(markdownSnapshot("# Bab\n\nDaya sensor ■ TERUKUR [TERUKUR, B2] dipakai.\n", "ID") as never, {})
    const c30 = loud.filter((i) => i.checkId === "C-30")
    expect(c30.map((i) => i.status)).toEqual(["REPORT"])
    expect(c30[0].detail).toContain("3 identifier skema")
  })
})

describe("N-2: malformed surrogates (intended reading pinned)", () => {
  test("a lone high surrogate before U+FC89 is not part of the token: 'ﲉDr.' is not the abbreviation 'Dr.'", () => {
    expect(splitSentences("Kata \udbffﲉDr. ﲑ akhir")).toHaveLength(2)
  })
})

describe("AC-LNT-7: C-30 core on the new pattern's adversarial inputs", () => {
  test("64 KiB of mixed-case near misses in under 200 ms", () => {
    const SIZE = 64 * 1024
    const fill = (u: string) => u.repeat(Math.ceil(SIZE / u.length)).slice(0, SIZE)
    findSchemaIdentifiers("Pemanasan U_seg.")
    const slow: string[] = []
    for (const [name, text] of Object.entries({ "Ab_": fill("Ab_"), "aB_c_": fill("aB_c_"), "A_b ": fill("A_b "), "[TERUKUR, B": fill("[TERUKUR, B"), "◫◇[B2]": fill("◫◇[B2]") })) {
      const t0 = performance.now()
      findSchemaIdentifiers(text)
      const ms = performance.now() - t0
      if (ms >= 200) slow.push(`${name} ${ms.toFixed(1)} ms`)
    }
    expect(slow).toEqual([])
  })
})
