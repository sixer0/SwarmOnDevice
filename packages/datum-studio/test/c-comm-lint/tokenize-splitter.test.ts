// Swarm 1.3.5 CS-7c step 0 (C43; CS-7b finding, AC-LNT-7): splitSentences in tokenize.ts is linear. Before, the two
// helpers lastTokenBefore / wordBefore ran a `$`-anchored regex over the whole prefix for every full stop, and the end
// regex rescanned long runs of end marks: 64 KiB of ". " took 0.9 s, "a. " 2.2 s, "!?" 3.5 s.
// Boundaries are unchanged: the digest below is the base (pre-CS-7c) output over the CS-7a/CS-7b fixture paragraphs,
// and the cases pin the rules of the header of tokenize.ts. The full base-vs-patched comparison (fixtures, JSON
// strings and string literals of test/ and vendor/, plus fuzz) is recorded in implementation/cs7c_text_check.md.
import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { buildContext, LANGUAGE_SCANNERS } from "../../vendor/src/lib/studio/engine/lint/language/checks"
import { extractLayers } from "../../vendor/src/lib/studio/engine/lint/language/prose"
import { findLongSentences, sentenceSpans } from "../../vendor/src/lib/studio/engine/lint/language/sentence-length"
import { splitSentences } from "../../vendor/src/lib/studio/engine/lint/language/tokenize"
import { listFixtures, markdownSnapshot, readFixture } from "./fixture-doc"

/** Fixtures added by CS-7c (chat rules); the digest covers the set CS-7a and CS-7b shipped. */
const CS7C_FIXTURES = new Set([
  "id/bad/B15_chat_pembuka.md",
  "id/bad/B17_chat_panjang.md",
  "en/bad/B58_chat_praise_we_labels.md",
  "en/bad/B60_chat_long_semicolon_dash.md",
  "en/bad/B61_chat_bahasa_warmup.md",
  "en/bad/B62_chat_bahasa_slang_kita.md",
  "en/bad/B63_chat_shape_emoji.md",
  "en/bad/B64_chat_restate_agree.md",
  "en/bad/B66_chat_comma_openers_id.md",
])
/** sha256 of the base splitter output (tokenize.ts sha256 e65acf70…, before CS-7c) over the paragraphs below. */
// 1.3.5 CS-9b (C44): digest re-pinned after the e-mail addresses in G02/G10/G29 became staff@example.com (counts unchanged: 306 / 591)
// 1.3.5 F-12 (C49): digest re-pinned after fixture organisation, person and system names (incl. embassy and agency in G02) were replaced by neutral ones (counts unchanged: 306 / 591)
// 1.3.5 BK-G2 (C42, deliberate): English reference nouns joined REFERENCE_NOUNS, so en/good/G03 "ONVIF Profile S." now ends a sentence; that
// paragraph is the only one that moves (1 -> 2 sentences, 591 -> 592), checked against the HEAD splitter over every fixture paragraph.
// Then F14 (same row): neutral acronyms and place in id/good/G02 and en/good/G24 change those paragraphs' text only (counts unchanged)
const BASE_DIGEST = "c82e05db9817b5eff4ff8814dcf4908eb245a1c977fae8d9c44c1d147daa8bf3"

describe("C43: sentence boundaries unchanged", () => {
  test("fixture paragraphs: 306 paragraphs, 592 sentences, digest equal to the base splitter plus the C42 split", () => {
    const h = createHash("sha256")
    let paragraphs = 0
    let sentences = 0
    for (const f of listFixtures().filter((x) => !CS7C_FIXTURES.has(x))) {
      for (const para of readFixture(f).body.split(/\n\s*\n/)) {
        const out = splitSentences(para)
        paragraphs += 1
        sentences += out.length
        h.update(JSON.stringify(out))
        h.update("\n")
      }
    }
    expect([paragraphs, sentences, h.digest("hex")]).toEqual([306, 592, BASE_DIGEST])
  })

  test("the rules of the tokenize.ts header (abbreviation, initial, reference noun, lower case, item marker, closers)", () => {
    const cases: Array<[string, string[]]> = [
      ["Surat dikirim ke Dr. Sari kemarin. Balasan datang hari ini.", ["Surat dikirim ke Dr. Sari kemarin.", "Balasan datang hari ini."]],
      ["Dokumen ditandatangani A. Wibowo. Tim menerima salinan.", ["Dokumen ditandatangani A. Wibowo.", "Tim menerima salinan."]],
      ["Lihat Lampiran A. Tabel itu memuat harga.", ["Lihat Lampiran A.", "Tabel itu memuat harga."]],
      ["Lihat xlampiran A. Tabel itu memuat harga.", ["Lihat xlampiran A. Tabel itu memuat harga."]],
      ["Lihat Lampiran --- A. Tabel itu memuat harga.", ["Lihat Lampiran --- A.", "Tabel itu memuat harga."]],
      ["Nilai naik. kemudian turun.", ["Nilai naik. kemudian turun."]],
      ["1. Setiap kamera direkam. 2. Setiap rekaman disimpan.", ["1. Setiap kamera direkam.", "2. Setiap rekaman disimpan."]],
      ["Ia berkata, \"Selesai.\" Lalu pergi.", ["Ia berkata, \"Selesai.\"", "Lalu pergi."]],
      ["Benarkah?! Ya. Tunggu... Oke", ["Benarkah?!", "Ya.", "Tunggu...", "Oke"]],
      ["Kata 𝐀. Tabel 𝐁. Selesai.", ["Kata 𝐀. Tabel 𝐁.", "Selesai."]], // astral initial (surrogate pair)
      ["Huruf 𝐀. Tabel 𝐁. Selesai.", ["Huruf 𝐀.", "Tabel 𝐁.", "Selesai."]],
      ["a.n. Kepala. Surat ini sah.", ["a.n. Kepala.", "Surat ini sah."]],
      ["Titik.).x lalu. Akhir", ["Titik.).x lalu.", "Akhir"]],
    ]
    // Every expected value was checked against the base splitter (same output).
    for (const [text, want] of cases) expect([text, splitSentences(text)]).toEqual([text, want])
  })
})

describe("AC-LNT-7 for the splitter and C-38 (C43)", () => {
  const SIZE = 64 * 1024
  const fill = (unit: string) => unit.repeat(Math.ceil(SIZE / unit.length)).slice(0, SIZE)
  const inputs: Record<string, string> = {
    "dots and spaces": fill(". "),
    "a dot": fill("a. "),
    initials: fill("A. B. "),
    "Ab. B": fill("Ab. B "),
    "dots, no space": fill(".") + "x",
    "bangs and questions": fill("!?") + "x",
    closers: fill(".)") + "x",
    "one long word": fill("a") + ". ",
    "a_": fill("a_"),
    slashes: fill("/"),
    digits: fill("1234567890"),
    punctuation: fill(".,;:!?…-"),
    "item markers": fill("1. Setiap 2. "),
    "reference noun and dashes": fill(`Lampiran ${"-".repeat(100)} A. `),
  }
  test("splitSentences, sentenceSpans and the C-38 core and scanner finish each 64 KiB input in under 200 ms", () => {
    splitSentences("Pemanasan. Selesai.")
    const slow: string[] = []
    const times: string[] = []
    const time = (label: string, f: () => unknown) => {
      const t0 = performance.now()
      f()
      const ms = performance.now() - t0
      times.push(`${label} ${ms.toFixed(1)}`)
      if (ms >= 200) slow.push(`${label} ${ms.toFixed(1)} ms`)
    }
    for (const [name, text] of Object.entries(inputs)) {
      time(`${name}/split`, () => splitSentences(text))
      time(`${name}/spans`, () => sentenceSpans(text))
      for (const lang of ["ID", "EN"] as const) {
        time(`${name}/C-38 core ${lang}`, () => findLongSentences(text, lang))
        time(`${name}/C-38 scanner ${lang}`, () => {
          const snap = markdownSnapshot(text, lang) as never
          return LANGUAGE_SCANNERS["C-38"](buildContext(extractLayers(snap), {}, lang, snap))
        })
      }
    }
    console.log(`cs7c splitter timings (ms): max ${Math.max(...times.map((t) => Number(t.split(" ").pop()))).toFixed(1)}`)
    expect(slow).toEqual([])
  })
})
