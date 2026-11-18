/**
 * C-38 (Swarm 1.3.5 CS-7a; spec 03_comm_spec §4.2, register §13.2): panjang kalimat.
 *
 * Peringatan saja: setiap temuan berstatus REPORT, tidak pernah FAIL (`limit: "lapor"`), jadi tidak
 * pernah menahan render atau rilis. Berlaku untuk teks Indonesia dan Inggris.
 *
 * Dua temuan:
 *  - satu kalimat lebih panjang dari `LONGEST_SENTENCE_WORDS[language]` kata (32 ID, 35 EN);
 *  - rata-rata kata per kalimat seluruh prosa di atas `MEAN_SENTENCE_WORDS_MAX` (20), bila ada
 *    sedikitnya `MEAN_MIN_SENTENCES` (5) kalimat yang diukur.
 * Ambang adalah plafon kelas pembaca luar (external), karena grup C hanya berjalan di TERBIT dan
 * SERAH. Sumber: gspidlint `MEANS["external"] = (20, 26)`, `LONGEST["external"] = 32`, syarat
 * `nsent >= 5` (I-01, I-03); gspenglint RevD `CAPS["external"]` rata-rata 20,0 dan terpanjang 35
 * (S-01). Ambang konstanta di berkas ini, bukan parameter templat (spec S-5; tunda ke 1.3.6).
 *
 * Yang diukur: lapisan `prose` (paragraf berperan prosa dan badan `aside`; lihat `prose.ts`).
 * Judul, butir daftar, sel tabel dan blok kode tidak ada di lapisan itu. Di dalam paragraf,
 * kalimat dikecualikan bila kurang dari `MIN_COUNTED_WORDS` kata, atau berbentuk label-nilai
 * ("Lokasi: gudang timur.") dengan paling banyak `LABEL_VALUE_MAX_WORDS` kata (gspidlint
 * `LABEL_VALUE`, gspenglint S-01 "label-value lines").
 *
 * Batas kalimat dan cacah kata: `splitSentences` dan `countWords` (tokenize.ts), sama dengan
 * pemindai grup C lain. `sentenceSpans` memetakan kalimat itu kembali ke offset teks asal, supaya
 * alat teks bebas (`studio_text_check`) bisa menunjuk tempatnya.
 */
import type { LintIssue } from "../../../contract";
import type { Scanner } from "./checks";
import type { TextUnit } from "./prose";
import { countWords, splitSentences } from "./tokenize";

/** @internal test seam */
export const SENTENCE_LENGTH_ID = "C-38";

/** Plafon rata-rata kata per kalimat (gspidlint MEANS external 20; gspenglint CAPS external 20,0). */
const MEAN_SENTENCE_WORDS_MAX = 20;
/** Rata-rata hanya dinilai dari sekian kalimat terukur (gspidlint I-01 `nsent >= 5`). */
const MEAN_MIN_SENTENCES = 5;
/** Plafon satu kalimat per bahasa (gspidlint LONGEST external 32; gspenglint CAPS external 35). */
const LONGEST_SENTENCE_WORDS: Readonly<Record<"ID" | "EN", number>> = { ID: 32, EN: 35 };
/** Kalimat di bawah ini tidak diukur (gspidlint: `n < 3` dilewati). */
const MIN_COUNTED_WORDS = 3;
/** Baris label-nilai tidak diukur bila paling banyak sekian kata (gspidlint LABEL_VALUE, `n <= 14`). */
const LABEL_VALUE_MAX_WORDS = 14;
/** Label-nilai: kapital, label paling banyak 31 karakter, titik dua, spasi, isi (gspidlint `LABEL_VALUE`). */
const LABEL_VALUE_RE = /^\p{Lu}[\p{L}\p{N}_ /().&-]{0,30}\s?:\s+\S/u;
/** Plafon isu per paragraf dan panjang kutipan kalimat di detail. */
const MAX_PARAGRAPH_ISSUES = 50;
const MAX_QUOTE_CHARS = 120;

interface SentenceSpan {
  start: number;
  end: number;
  words: number;
}

interface SentenceLengthHit {
  start: number;
  end: number;
  words: number;
  message: string;
}

/**
 * Kalimat `splitSentences` beserta offset UTF-16 di teks asal. Teks dinormalkan seperti
 * `splitSentences` (deret spasi menjadi satu, dipangkas), lalu setiap posisi dipetakan balik.
 */
/** @internal test seam */
export function sentenceSpans(text: string): SentenceSpan[] {
  const map: number[] = [];
  let norm = "";
  let pendingSpace = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (/\s/u.test(ch)) {
      pendingSpace = norm.length > 0;
      continue;
    }
    if (pendingSpace) {
      norm += " ";
      map.push(i - 1);
      pendingSpace = false;
    }
    norm += ch;
    map.push(i);
  }
  const out: SentenceSpan[] = [];
  let cursor = 0;
  for (const s of splitSentences(norm)) {
    const at = norm.indexOf(s, cursor);
    if (at < 0) continue;
    const endNorm = at + s.length;
    cursor = endNorm;
    out.push({ start: map[at], end: map[endNorm - 1] + 1, words: countWords(s) });
  }
  return out;
}

/** True bila kalimat ini diukur (cukup panjang dan bukan baris label-nilai). */
function counted(sentence: string, words: number): boolean {
  if (words < MIN_COUNTED_WORDS) return false;
  if (words <= LABEL_VALUE_MAX_WORDS && LABEL_VALUE_RE.test(sentence)) return false;
  return true;
}

/** Kalimat terukur sebuah paragraf (offset ke teks paragraf). */
/** @internal test seam */
export function measuredSentences(text: string): SentenceSpan[] {
  return sentenceSpans(text).filter((s) => counted(text.slice(s.start, s.end), s.words));
}

/** Kalimat yang melebihi plafon bahasa (offset ke teks paragraf). */
/** @internal test seam */
export function findLongSentences(text: string, language: "ID" | "EN"): SentenceLengthHit[] {
  const cap = LONGEST_SENTENCE_WORDS[language];
  return measuredSentences(text)
    .filter((s) => s.words > cap)
    .map((s) => ({ ...s, message: `kalimat ${s.words} kata; plafon ${cap} kata. Pecah menjadi dua kalimat atau pindahkan rincian ke tabel` }));
}

interface MeanSentenceLength {
  sentences: number;
  words: number;
  mean: number;
  /** True bila rata-rata melewati plafon dan kalimat terukur cukup banyak. */
  over: boolean;
  message?: string;
}

/** Rata-rata kata per kalimat terukur atas beberapa paragraf. */
/** @internal test seam */
export function meanSentenceLength(paragraphs: readonly string[]): MeanSentenceLength {
  let sentences = 0;
  let words = 0;
  for (const p of paragraphs) {
    for (const s of measuredSentences(p)) {
      sentences += 1;
      words += s.words;
    }
  }
  const mean = sentences ? Math.round((words / sentences) * 10) / 10 : 0;
  const over = sentences >= MEAN_MIN_SENTENCES && mean > MEAN_SENTENCE_WORDS_MAX;
  return {
    sentences,
    words,
    mean,
    over,
    ...(over
      ? { message: `rata-rata ${String(mean).replace(".", ",")} kata per kalimat dari ${sentences} kalimat; plafon ${MEAN_SENTENCE_WORDS_MAX}. Pecah kalimat terpanjang` }
      : {}),
  };
}

function quoted(sentence: string): string {
  const s = sentence.replace(/\s+/gu, " ").trim();
  return s.length <= MAX_QUOTE_CHARS ? s : `${s.slice(0, MAX_QUOTE_CHARS - 1).trimEnd()}…`;
}

/** Pemindai C-38: satu isu REPORT per paragraf berkalimat panjang, satu untuk rata-rata; PASS bila bersih. */
export const sentenceLength: Scanner = (ctx) => {
  const id = SENTENCE_LENGTH_ID;
  const prose = Array.isArray(ctx?.layers?.prose) ? ctx.layers.prose.filter((u): u is TextUnit => typeof u === "object" && u !== null) : [];
  const texts = prose.map((u) => (typeof u.text === "string" ? u.text : ""));
  const found = prose
    .map((unit, i) => ({ unit, text: texts[i], hits: findLongSentences(texts[i], ctx.language) }))
    .filter((x) => x.hits.length > 0);
  const mean = meanSentenceLength(texts);
  if (found.length === 0 && !mean.over) {
    return [
      {
        checkId: id,
        status: "PASS",
        detail: `${mean.sentences} kalimat prosa terukur, rata-rata ${String(mean.mean).replace(".", ",")} kata; tidak ada kalimat di atas ${LONGEST_SENTENCE_WORDS[ctx.language]} kata`,
      },
    ];
  }
  const out: LintIssue[] = found.slice(0, MAX_PARAGRAPH_ISSUES).map(({ unit, text, hits }) => {
    const first = hits[0];
    const more = hits.length > 1 ? `; dan ${hits.length - 1} kalimat panjang lagi di paragraf ini` : "";
    return {
      checkId: id,
      status: "REPORT",
      detail: `${unit.address ?? `blok ${unit.blockId}`}: ${first.message}: "${quoted(text.slice(first.start, first.end))}"${more} (peringatan)`,
      ...(unit.address ? { address: unit.address } : {}),
    };
  });
  if (found.length > MAX_PARAGRAPH_ISSUES) {
    const rest = found.slice(MAX_PARAGRAPH_ISSUES).reduce((a, x) => a + x.hits.length, 0);
    out.push({ checkId: id, status: "REPORT", detail: `dan ${rest} kalimat panjang di ${found.length - MAX_PARAGRAPH_ISSUES} paragraf lain tidak dirinci (peringatan)` });
  }
  if (mean.over) out.push({ checkId: id, status: "REPORT", detail: `dokumen: ${mean.message} (peringatan)` });
  return out;
};
