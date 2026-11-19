/**
 * Tokenisasi bahasa Indonesia sederhana untuk pemindai grup C (S47).
 *
 * Definisi (terdokumentasi, deterministik, tanpa kamus morfologi):
 *  - Kata: deret huruf/angka Unicode (`\p{L}\p{N}`), boleh tersambung oleh
 *    `-`, `'`, `’`, `.`, `,`, `/` bila diapit huruf/angka. Jadi reduplikasi
 *    (`anak-anak`), angka Indonesia (`1.250`, `3,5`), dan URL/DOI dihitung
 *    satu kata; tanda baca tidak dihitung.
 *  - Kalimat: berakhir pada `.`, `!`, `?`, `…` (boleh diikuti kutip/kurung
 *    tutup) yang disusul spasi atau akhir teks, dan pada batas paragraf.
 *    Titik BUKAN akhir kalimat bila: (a) kata sebelumnya singkatan umum
 *    (`ABBREVIATIONS`), (b) kata sebelumnya satu huruf (inisial nama),
 *    kecuali huruf itu didahului kata rujukan (`Lampiran A.`, `Tabel B.`,
 *    `Profile S.`; `REFERENCE_NOUNS`, ID dan EN),
 *    (c) karakter non-spasi berikutnya huruf kecil (kalimat Indonesia
 *    diawali kapital), (d) titik menutup penanda butir di awal kalimat
 *    (`1.`, `12.` dalam enumerasi sebaris "1. Setiap ... 2. Setiap ..."):
 *    penanda butir bukan kalimat satu kata (FIX-L, F-062).
 *  - Koma: koma desimal (digit,digit) tidak dihitung sebagai koma kalimat.
 *  - Pembuka kalimat: kata pertama kalimat, huruf kecil.
 */

const WORD_RE = /[\p{L}\p{N}]+(?:[-‐'’.,/][\p{L}\p{N}]+)*/gu;

/**
 * Akhir kalimat kandidat: tanda akhir + penutup opsional, disusul spasi/akhir, yaitu regex
 * `/[.!?…]+["'”’)\]]*(?=\s|$)/gu`; dijalankan oleh `nextEnd` (linear, CS-7c C43).
 */

/**
 * Singkatan yang tidak pernah mengakhiri kalimat (gelar, sapaan, penunjuk),
 * huruf kecil tanpa titik akhir. Singkatan yang lazim menutup kalimat
 * (`dll.`, `dsb.`, `dst.`, `dkk.`, `Tbk.`) sengaja tidak dimuat: batasnya
 * diputus aturan (c) — kapital berikutnya berarti kalimat baru.
 */
export const ABBREVIATIONS: ReadonlySet<string> = new Set([
  "yth", "mis", "no", "hlm", "hal", "bpk", "sdr", "sdri", "ir", "dr", "drs", "dra", "prof",
  "pt", "cv", "jl", "jln", "kab", "kec", "kel", "prov", "telp", "tel", "tgl", "vol", "ed", "rev",
  "cf", "vs", "a.n", "u.p", "s.t", "m.t", "s.h", "m.m", "s.e", "s.kom", "e.g", "i.e", "ttd",
  "lamp", "nmr", "s.d", "ref",
]);

/** Penanda butir enumerasi sebaris: hanya numeral 1-3 digit sebelum titik (FIX-L). */
const ENUM_MARKER = /^\d{1,3}$/u;

/**
 * Kata rujukan yang lazim diikuti satu huruf penanda (bukan inisial nama). Swarm 1.3.5 BK-G2 (C42): padanan
 * Inggris ditambahkan, juga `profile` ("ONVIF Profile S." mengakhiri kalimat); heuristik kapital tidak dipakai
 * karena akan memecah "John S. Smith".
 */
const REFERENCE_NOUNS: ReadonlySet<string> = new Set([
  "lampiran", "bagian", "tabel", "gambar", "huruf", "kolom", "baris", "tipe", "kelas", "seri", "revisi", "blok", "zona",
  "appendix", "section", "part", "table", "figure", "letter", "column", "row", "type", "class", "series", "revision",
  "block", "zone", "profile",
]);

export function words(text: string): string[] {
  return text.match(WORD_RE) ?? [];
}

export function countWords(text: string): number {
  return words(text).length;
}

/*
 * Swarm 1.3.5 CS-7c (C43): look-back terbatas. Dulu kedua pembantu di bawah menjalankan regex
 * berjangkar `$` atas `text.slice(0, end)` untuk setiap titik kandidat, sehingga `splitSentences`
 * kuadratik (64 KiB ". " = 0,9 s; "a. " = 2,2 s). Sekarang keduanya memindai mundur dari `end`
 * per titik kode dan berhenti pada karakter pertama di luar kelasnya: jangkauannya dibatasi oleh
 * token itu sendiri, hasilnya sama persis dengan regex lama (run maksimal yang berakhir di `end`).
 * Jendela tetap (mis. 64 karakter) tidak dipakai karena bisa memotong kata ("xlampiran" menjadi
 * "lampiran") dan mengubah aturan inisial.
 */
const TOKEN_CP = /^[\p{L}\p{N}.]$/u;
const WORD_CP = /^[\p{L}\p{N}]$/u;

/**
 * Lebar (1 atau 2 unit UTF-16) titik kode yang berakhir tepat sebelum `i`. Pasangan hanya high + low surrogate
 * (U+DC00..U+DFFF); surrogate tunggal bukan bagian token, sengaja (BK-G2 N-2, dipatok di uji).
 */
function cpWidthBefore(text: string, i: number): number {
  const c = text.charCodeAt(i - 1);
  if (c >= 0xdc00 && c <= 0xdfff && i >= 2) {
    const h = text.charCodeAt(i - 2);
    if (h >= 0xd800 && h <= 0xdbff) return 2;
  }
  return 1;
}

/** Awal run maksimal titik kode yang `inClass` dan berakhir di `end` (= `end` bila kosong). */
function runStartBefore(text: string, end: number, inClass: (cp: string) => boolean): number {
  let i = end;
  while (i > 0) {
    const w = cpWidthBefore(text, i);
    if (!inClass(text.slice(i - w, i))) break;
    i -= w;
  }
  return i;
}

const isTokenCp = (cp: string): boolean => TOKEN_CP.test(cp);
const isWordCp = (cp: string): boolean => WORD_CP.test(cp);
const isSepCp = (cp: string): boolean => !WORD_CP.test(cp);

/** Kata terakhir (huruf kecil, termasuk titik dalam singkatan seperti `a.n`) sebelum posisi `end`. */
function lastTokenBefore(text: string, end: number): string {
  const s = runStartBefore(text, end, isTokenCp);
  return s < end ? text.slice(s, end).replace(/\.+$/u, "").toLowerCase() : "";
}

/** Kata sebelum token terakhir (huruf kecil), untuk aturan inisial. */
function wordBefore(text: string, end: number): string {
  const lastStart = runStartBefore(text, end, isWordCp);
  if (lastStart === end) return "";
  const sepStart = runStartBefore(text, lastStart, isSepCp);
  if (sepStart === lastStart) return "";
  const wordStart = runStartBefore(text, sepStart, isWordCp);
  return wordStart < sepStart ? text.slice(wordStart, sepStart).toLowerCase() : "";
}

const END_CHARS = /^[.!?…]$/u;
const CLOSE_CHARS = /^["'”’)\]]$/u;
const SPACE_CHAR = /^\s$/u;

/**
 * Akhir kalimat kandidat berikutnya mulai `from`, sama dengan regex akhir kalimat di
 * atas: run tanda akhir maksimal, run penutup maksimal, lalu spasi atau akhir teks. Bila satu
 * run gagal, setiap posisi di dalamnya juga gagal (akhir run sama), jadi pemindaian lompat ke akhir
 * run. Linear; `exec` regex itu kuadratik pada deret panjang tanda akhir tanpa spasi (C43).
 */
function nextEnd(text: string, from: number): { index: number; end: number } | null {
  const n = text.length;
  let i = from;
  while (i < n) {
    if (!END_CHARS.test(text[i])) {
      i++;
      continue;
    }
    let j = i;
    while (j < n && END_CHARS.test(text[j])) j++;
    let k = j;
    while (k < n && CLOSE_CHARS.test(text[k])) k++;
    if (k === n || SPACE_CHAR.test(text[k])) return { index: i, end: k };
    i = k;
  }
  return null;
}

/** Memecah satu paragraf menjadi kalimat (lihat definisi di kepala berkas). */
export function splitSentences(paragraph: string): string[] {
  const text = paragraph.replace(/\s+/gu, " ").trim();
  if (text === "") return [];
  const out: string[] = [];
  let start = 0;
  for (let m = nextEnd(text, 0); m !== null; m = nextEnd(text, m.end)) {
    const endIdx = m.end;
    const mark = text.slice(m.index, endIdx);
    const isDotOnly = /^\.+["'”’)\]]*$/u.test(mark) && !mark.startsWith("..");
    if (isDotOnly) {
      const prev = lastTokenBefore(text, m.index);
      let ni = endIdx;
      while (ni < text.length && SPACE_CHAR.test(text[ni])) ni++;
      const next = text.charAt(ni);
      if (ABBREVIATIONS.has(prev)) continue;
      if (/^\p{L}$/u.test(prev) && !REFERENCE_NOUNS.has(wordBefore(text, m.index))) continue; // inisial nama
      if (next !== "" && /\p{Ll}/u.test(next)) continue;
      if (next !== "" && ENUM_MARKER.test(text.slice(start, m.index).trim())) continue; // penanda butir (d)
    }
    const s = text.slice(start, endIdx).trim();
    if (countWords(s) > 0) out.push(s);
    start = endIdx;
  }
  const tail = text.slice(start).trim();
  if (countWords(tail) > 0) out.push(tail);
  return out;
}

/** Koma kalimat: koma yang tidak diapit dua digit (koma desimal dikecualikan). */
export function countSentenceCommas(sentence: string): number {
  return (sentence.match(/(?<!\p{N}),|,(?!\p{N})/gu) ?? []).length;
}

export function countSemicolons(text: string): number {
  return (text.match(/;/gu) ?? []).length;
}

/** Kata pertama kalimat (huruf kecil), atau "" bila tidak ada kata. */
export function opener(sentence: string): string {
  const w = words(sentence)[0];
  return w ? w.toLowerCase() : "";
}

/** Regex kata utuh Unicode (pengganti `\b` yang hanya ASCII). */
export function wholeWordRe(word: string, flags = "giu"): RegExp {
  const esc = word.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&");
  return new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, flags);
}
