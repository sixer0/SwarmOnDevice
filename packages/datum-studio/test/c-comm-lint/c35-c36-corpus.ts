// Swarm 1.3.5 CS-9a (C44): inputs for the C-35 / C-36 equivalence pins and timing test (c35-c36-perf.test.ts).
// The digests in that test were computed with these inputs on the base rule files (release/1.3.5 HEAD e50ed70b3a:
// lowercase-after-stop.ts sha256 ec0190d3..., sentence-without-predicate.ts sha256 3b250b6c...).

const SIZE = 64 * 1024
const fill = (unit: string) => unit.repeat(Math.ceil(SIZE / unit.length)).slice(0, SIZE)

/** 64 KiB single-paragraph texts that were quadratic (or near it) in the base rules, and controls. */
export const ADVERSARIAL: Record<string, string> = {
  "a. ": fill("a. "),
  ". ": fill(". "),
  "A. B. ": fill("A. B. "),
  "Kata. kata ": fill("Kata. kata "),
  "1. a ": fill("1. a "),
  "ii. a ": fill("ii. a "),
  "1.2. a ": fill("1.2. a "),
  "9 a. b ": fill("9 a. b "),
  "Gambar 3. a ": fill("Gambar 3. a "),
  "Lampiran A. b ": fill("Lampiran A. b "),
  "dll. dan ": fill("dll. dan "),
  "a.b. c ": fill("a.b. c "),
  "x. h = ": fill("x. h = "),
  "astral 𝐀. 𝐛 ": fill("𝐀. 𝐛 "),
  "quote a. b": fill('"a. b'),
  "code `a` b. c": fill("`a` b. c "),
  "nouns, closed": fill("kata benda rumah ") + ".",
  "quantity tail": fill("Panjang 40 km ") + ".",
  "open brackets": fill("[") + " a b c d.",
  "close parens chunk": fill(")") + "x a b c d.",
  "close brackets chunk": "a " + fill("]") + "x b c d.",
  "digit run": "a " + fill("1.") + " km.",
  "a_": fill("a_"),
  slashes: fill("/"),
  digits: fill("1234567890"),
  punctuation: fill(".,;:!?…-"),
  "bangs and questions": fill("!?") + "x",
}

const ATOMS = [
  "a", "b", "x", "h", "A", "B", "Dr", "dr", "dll", "dsb", "Tbk", "e.g", "a.n", "U.S", "S.Kom", "etc", "no", "ii", "iv", "xv",
  "1", "2", "12", "1.2", "1.2.3", "3,5", "40", "Gambar", "gambar", "Tabel", "Table", "Figure", "fig", "Lampiran", "lampiran", "xlampiran",
  "ſection", "Section", "Step", "part", "KM", "km", "kW", "mm", "pH", "η", "µ", "Ω", "°", "²", "%", "‰", "=", "≥", "+", "−", "±", "×", "^",
  "menulis", "dibuat", "berjalan", "terlihat", "kebijakan", "laporkan", "adalah", "bukan", "akan", "sangat", "lebih", "hasilnya", "rumahnya",
  "ini", "itu", "kami", "hanya", "untuk", "tentang", "kata", "rumah", "data", "sistem", "kamera", "is", "the", "cats", "monitor", "monitors",
  "it's", "don't", "created", "organize", "they", "of", "and", "verify", "A-28", "L01", "rev2", "spek.md", "file.ts:12", "src/lib/x", "a_b",
  "x@y.id", "http://a.b", "www.a.id", "~/x", "./x", "a\\b", "Kata", "Kalimat", "Nilai", "naik", "turun", "𝐀", "𝐛", "𝟏",
  // lone surrogates, and a lone high surrogate before U+DC00..U+FFFF units (read as one code point by JavaScriptCore)
  "\ud835", "\udc00", "\ud835\ufeff", "\ufeff", "\ud835\uff01", "\ud835\ud835", "\ue000", "\ud835 ",
  "|", "`kode`", "`", "*", "**tebal**", "…", "...", ". . .", "'", '"', "“", "”", "‘", "’", "«", "»", "(", ")", "[", "]", "(a)", "a)", "1)",
  "1.", "a.", "-", "‐", "/", ":", ";", ",", "!", "?", "?!", ".", "..", "kVA", "iOS", "m12", "v1.3.3", "h=48", "Ł", "ǅ", "Ⅻ", "٣",
]
const SEPS = [" ", " ", " ", " ", "  ", ". ", ". ", ".  ", "! ", "? ", ", ", ": ", "; ", "\n", "\n\n", "\t", "\u00a0", "", ".", " (", ") ", " [", "] ", '" ', ' "', "\u2028", "\ufeff"]

const NOUNS = ["kata", "rumah", "data", "Panjang", "ruas", "kamera", "x", "b", "𝐀", "\ud835", "Ω", "cats", "the", "of", "ab", "kantor", "lantai"]
const INSERTS = ["(", ")", "[", "]", "[x]", "(y)", "( z )", ":", "x)", "(a", '"', "'", "“", "”", ")))", "]]", "[[", "-", "/", "=", "×", "1.2", "A1"]
const SIGNS = ["", "", "+", "−", "≈", "~", "≤", "<", "±"]
const NUMBERS = ["4", "40", "1.5", "12,04", "1.2.3", "3,", "0.", "9.9.9", "²"]
const GAPS = ["", " ", "  ", "\t", "\u00a0"]
const UNITS = ["km", "kVA", "%", "‰", "°C", "m/s", "µm", "Ω", "x", "kata", "abcdefghijklm", "²", "²³", "a1", "/", "km)"]
const ENDS = [".", "!", "?", " .", ". ", "", ".)", "…"]

/**
 * Deterministic texts: half free mixes of the atoms above (C-35 paths), half sentences of plain nouns with
 * brackets, colons and a number-and-unit tail (C-36 label, bracket, chunk and quantity paths).
 */
export function generatedTexts(seed: number, count: number): string[] {
  let state = seed >>> 0
  const pick = <T>(list: readonly T[]) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0
    return list[(state >>> 8) % list.length]
  }
  const below = (n: number) => pick(Array.from({ length: n }, (_, i) => i))
  return Array.from({ length: count }, (_, i) => {
    if (i % 2 === 0) {
      const lead = below(4) === 0 ? " " : ""
      return lead + Array.from({ length: below(40) }, () => pick(ATOMS) + pick(SEPS)).join("")
    }
    const words = Array.from({ length: below(9) }, () => (below(3) === 0 ? pick(INSERTS) : pick(NOUNS))).join(below(5) === 0 ? "" : " ")
    const tail = below(4) === 0 ? "" : pick(GAPS) + pick(SIGNS) + pick(NUMBERS) + pick(GAPS) + pick(UNITS) + pick(GAPS)
    return words + tail + pick(ENDS)
  })
}
