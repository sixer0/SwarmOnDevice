/**
 * C-33 (Swarm 1.3.5 CS-7a; spec 03_comm_spec §4.2, register §13.2): konvensi numerik.
 *
 * Peringatan saja: setiap temuan berstatus REPORT, tidak pernah FAIL (`limit: "lapor"`), jadi tidak
 * pernah menahan render atau rilis.
 *
 * Dua jenis temuan:
 *  1. Varian per kelas nilai dalam satu berkas (gspidlint I-31, I-32, I-33; P11-33
 *     `threshold.spellingVariantsPerValueClass.max`, bawaan 1). Kelas dan variannya:
 *       - pemisah ribuan: titik (1.250.000) atau koma (1,250,000);
 *       - tanda desimal di depan satuan: koma (12,5 juta) atau titik (12.5 juta);
 *       - Rupiah: "Rp 5" (berspasi), "Rp5" (rapat), "Rp." (bertitik);
 *       - persen: "18 %" (berspasi), "18%" (rapat), "18 persen"/"18 per cent" (kata).
 *     Lebih dari plafon varian dalam satu kelas = REPORT yang menyebut setiap varian dan satu
 *     tempatnya. Kelas tanggal di judul registri tidak dipindai di 1.3.5 (bentuk tanggal tidak
 *     tercantum di sumber yang diport).
 *  2. Bentuk salah menurut bahasa dokumen:
 *       - ID (I-31): titik desimal di depan satuan ("12.5 juta"), koma pemisah ribuan ("1,250,000");
 *       - EN (gspenglint U-04): angka berformat Indonesia ("1.250.000", "1.250,5", "12,5 %") dan
 *         "Rp" di teks Inggris.
 *
 * Yang dipindai: lapisan `narrative` (paragraf, butir daftar, kotak `aside`) dan teks polos blok
 * tabel (`TABLE_BLOCK_TYPES`, `textPlain`): angka di tabel ikut, seperti cakupan I-31.
 * Angka yang tidak dapat ditentukan (satu pemisah tanpa Rp atau satuan: "1.250", "3,5") tidak
 * digolongkan. Nomor versi, pasal, bab, jam dan sejenisnya dikecualikan dari kelas desimal
 * (daftar kata sebelum angka dari gspidlint `number_checks`).
 */
import type { LintIssue } from "../../../contract";
import { TABLE_BLOCK_TYPES } from "../../../contract/enums";
import type { Scanner } from "./checks";
import { numberParam } from "./params";

/** @internal test seam */
export const NUMBER_CONVENTION_ID = "C-33";

const PARAM_KEY = "threshold.spellingVariantsPerValueClass.max";
const MAX_WRONG_ISSUES = 50;

type NumberClass = "ribuan" | "desimal" | "Rupiah" | "persen";

interface NumberHit {
  start: number;
  end: number;
  cls?: NumberClass;
  variant?: string;
  /** Pesan bentuk salah menurut bahasa; tanpa ini temuan hanya ikut hitung varian. */
  wrong?: string;
}

/** Satuan di belakang angka desimal (gspidlint UNITS_DEC, ditambah bentuk Inggris yang lazim). */
const UNITS =
  "%|persen|percent|per cent|juta|miliar|triliun|ribu|million|billion|kg|km|cm|mm|m|GB|TB|MB|PB|Gbps|Mbps|kbps|MHz|GHz|Hz|kWh|kW|W|kVA|V|mA|dBm|dB|ms|detik|menit|jam|hari|bulan|tahun|°C|inci|meter|liter|ton|MP|fps|hours|days|months|years";
/** Kata sebelum angka yang menandai nomor, bukan desimal (gspidlint number_checks). */
const NOT_DECIMAL_BEFORE: ReadonlySet<string> = new Set(
  "v versi version rev revisi bab chapter pasal article tabel table gambar figure seksi section bagian butir ayat lampiran annex turunan usb hdmi pcie bluetooth http tls ssl onvif ipv ddr sata cat profile rilis release firmware pukul jam nomor no langkah step tahap subbab pp uu perpres permen sni iso iec".split(" "),
);

const NUMBER_RE = /(?<![\p{N}.,])\d+(?:[.,]\d+)*(?![\p{N}])/gu;
const UNIT_AFTER_RE = new RegExp(`^\\s?(?:${UNITS})(?![\\p{L}\\p{N}])`, "u");
const RP_BEFORE_RE = /Rp\.?\s?$/u;

function prevWord(text: string, at: number): string {
  const m = /([\p{L}\p{N}-]+)[\s.]*$/u.exec(text.slice(Math.max(0, at - 40), at));
  return m ? m[1].toLowerCase() : "";
}

/** Golongkan satu angka bergrup: ribuan (dan desimalnya) atau desimal di depan satuan. */
function classifyNumber(text: string, start: number, token: string, language: "ID" | "EN"): NumberHit[] {
  const end = start + token.length;
  const seps = token.match(/[.,]/gu) ?? [];
  if (seps.length === 0) return [];
  const groups = token.split(/[.,]/u);
  const afterRp = RP_BEFORE_RE.test(text.slice(Math.max(0, start - 6), start));
  const out: NumberHit[] = [];
  const thousands = (sep: string): NumberHit => {
    const variant = sep === "." ? "titik ribuan (1.250.000)" : "koma ribuan (1,250,000)";
    const wrong =
      language === "ID" && sep === ","
        ? `pemisah ribuan memakai titik: "${token.replace(/,/gu, "#").replace(/\./gu, ",").replace(/#/gu, ".")}"`
        : language === "EN" && sep === "."
          ? `angka berformat Indonesia di teks Inggris; tulis "${token.replace(/\./gu, "#").replace(/,/gu, ".").replace(/#/gu, ",")}"`
          : undefined;
    return { start, end, cls: "ribuan", variant, ...(wrong ? { wrong } : {}) };
  };
  // Dua pemisah atau lebih, semua grup sesudah yang pertama tiga digit (kecuali desimal berbeda tanda di ujung).
  const first = seps[0] ?? ".";
  const lastSep = seps[seps.length - 1] ?? first;
  const head = groups[0] ?? "";
  const frac = groups[1] ?? "";
  const mixed = seps.some((s) => s !== first);
  if (!mixed && seps.length >= 2 && groups.slice(1).every((g) => g.length === 3) && head.length <= 3) return [thousands(first)];
  if (mixed && seps.slice(0, -1).every((s) => s === first) && lastSep !== first && groups.slice(1, -1).every((g) => g.length === 3) && head.length <= 3) {
    return [thousands(first)];
  }
  if (seps.length !== 1) return out;
  // Satu pemisah: ribuan bila sesudah Rp dan tiga digit.
  if (afterRp && frac.length === 3) return [thousands(first)];
  // Satu pemisah, 1-2 digit di belakangnya, disusul satuan: tanda desimal.
  if (frac.length <= 2 && UNIT_AFTER_RE.test(text.slice(end))) {
    const pw = prevWord(text, start);
    if (NOT_DECIMAL_BEFORE.has(pw)) return out;
    const unit = (UNIT_AFTER_RE.exec(text.slice(end))?.[0] ?? "").trim();
    if ((unit === "jam" || unit === "menit") && frac.length === 2) return out; // pukul 14.00
    const variant = first === "," ? "koma desimal (12,5)" : "titik desimal (12.5)";
    const wrong =
      language === "ID" && first === "."
        ? `desimal memakai koma: "${head},${frac} ${unit}"`
        : language === "EN" && first === ","
          ? `angka berformat Indonesia di teks Inggris; tulis "${head}.${frac} ${unit}"`
          : undefined;
    out.push({ start, end, cls: "desimal", variant, ...(wrong ? { wrong } : {}) });
  }
  return out;
}

const RP_RES: ReadonlyArray<{ re: RegExp; variant: string }> = [
  { re: /(?<![\p{L}\p{N}])Rp\.\s?\d+(?:[.,]\d+)*/gu, variant: '"Rp." bertitik' },
  { re: /(?<![\p{L}\p{N}])Rp\d+(?:[.,]\d+)*/gu, variant: '"Rp5" rapat' },
  { re: /(?<![\p{L}\p{N}])Rp[ \t ]+\d+(?:[.,]\d+)*/gu, variant: '"Rp 5" berspasi' },
];
const PCT_RES: ReadonlyArray<{ re: RegExp; variant: string }> = [
  { re: /\d%/gu, variant: '"18%" rapat' },
  { re: /\d[   ]+%/gu, variant: '"18 %" berspasi' },
  { re: /\d\s+(?:persen|percent|per cent)(?![\p{L}\p{N}])/giu, variant: '"18 persen" kata' },
];

/** Inti murni C-33: angka bergolongan dan bentuk salah di satu teks, dengan offset UTF-16. */
export function findNumberFormats(text: string, language: "ID" | "EN"): NumberHit[] {
  if (typeof text !== "string" || text === "") return [];
  const out: NumberHit[] = [];
  for (const m of text.matchAll(NUMBER_RE)) out.push(...classifyNumber(text, m.index, m[0], language));
  for (const { re, variant } of RP_RES) {
    for (const m of text.matchAll(re)) {
      const wrong = language === "EN" ? '"Rp" di teks Inggris; tulis "IDR"' : undefined;
      out.push({ start: m.index, end: m.index + m[0].length, cls: "Rupiah", variant, ...(wrong ? { wrong } : {}) });
    }
  }
  for (const { re, variant } of PCT_RES) {
    for (const m of text.matchAll(re)) out.push({ start: m.index, end: m.index + m[0].length, cls: "persen", variant });
  }
  return out.sort((a, b) => a.start - b.start);
}

interface VariantSample<W> {
  where: W;
  sample: string;
  /** Offset UTF-16 contoh di teks masukannya. */
  start: number;
  end: number;
}

interface VariantFinding<W> {
  cls: NumberClass;
  variants: Array<{ variant: string } & VariantSample<W>>;
}

/**
 * Kelas yang memakai lebih dari `max` varian, dengan contoh pertama per varian (urutan kemunculan) beserta offsetnya.
 * Masukan: teks berlabel tempat (alamat blok di pemindai C-33, rentang teks di alat teks bebas `studio_text_check`).
 */
export function numberVariants<W>(texts: ReadonlyArray<{ where: W; text: string }>, language: "ID" | "EN", max: number): VariantFinding<W>[] {
  const seen = new Map<NumberClass, Map<string, VariantSample<W>>>();
  for (const { where, text } of texts) {
    for (const h of findNumberFormats(text, language)) {
      if (!h.cls || !h.variant) continue;
      const byVariant = seen.get(h.cls) ?? new Map<string, VariantSample<W>>();
      if (!byVariant.has(h.variant)) byVariant.set(h.variant, { where, sample: text.slice(h.start, h.end), start: h.start, end: h.end });
      seen.set(h.cls, byVariant);
    }
  }
  const out: VariantFinding<W>[] = [];
  for (const [cls, byVariant] of seen) {
    if (byVariant.size > max) out.push({ cls, variants: [...byVariant].map(([variant, v]) => ({ variant, ...v })) });
  }
  return out;
}

interface Located {
  where: string;
  address?: string;
  text: string;
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** Pemindai C-33: REPORT per kelas bervarian lebih dari plafon dan per tempat berbentuk salah; PASS bila bersih. */
export const numberConventions: Scanner = (ctx) => {
  const id = NUMBER_CONVENTION_ID;
  const max = numberParam(ctx.params, PARAM_KEY);
  const units: Located[] = [];
  for (const u of Array.isArray(ctx?.layers?.narrative) ? ctx.layers.narrative : []) {
    if (!isRecord(u) || typeof u.text !== "string") continue;
    units.push({ where: u.address ?? `blok ${u.blockId}`, ...(u.address ? { address: u.address } : {}), text: u.text });
  }
  const blocks = Array.isArray(ctx.snapshot?.blocks) ? ctx.snapshot.blocks : [];
  for (const b of blocks) {
    if (!isRecord(b) || !(TABLE_BLOCK_TYPES as readonly string[]).includes(String(b.type)) || typeof b.textPlain !== "string") continue;
    const address = typeof b.address === "string" ? b.address : undefined;
    units.push({ where: address ?? `tabel ${String(b.blockId)}`, ...(address ? { address } : {}), text: b.textPlain });
  }
  const out: LintIssue[] = [];
  for (const f of numberVariants(units, ctx.language, max)) {
    const list = f.variants.map((v) => `${v.variant}, mis. "${v.sample}" di ${v.where}`).join("; ");
    out.push({ checkId: id, status: "REPORT", detail: `kelas ${f.cls}: ${f.variants.length} varian dalam satu berkas (${list}); pilih satu bentuk (${PARAM_KEY} = ${max}; peringatan)` });
  }
  let wrongCount = 0;
  for (const u of units) {
    const wrong = findNumberFormats(u.text, ctx.language).filter((h) => h.wrong);
    if (wrong.length === 0) continue;
    wrongCount += 1;
    if (wrongCount > MAX_WRONG_ISSUES) continue;
    const shown = wrong.slice(0, 3).map((h) => h.wrong).join("; ");
    const more = wrong.length > 3 ? `; dan ${wrong.length - 3} lagi` : "";
    out.push({ checkId: id, status: "REPORT", detail: `${u.where}: ${shown}${more} (peringatan)`, ...(u.address ? { address: u.address } : {}) });
  }
  if (wrongCount > MAX_WRONG_ISSUES) {
    out.push({ checkId: id, status: "REPORT", detail: `dan ${wrongCount - MAX_WRONG_ISSUES} tempat lain berformat angka salah tidak dirinci (peringatan)` });
  }
  if (out.length === 0) {
    return [{ checkId: id, status: "PASS", detail: `${units.length} teks dan tabel: paling banyak ${max} varian per kelas angka; format sesuai bahasa ${ctx.language}` }];
  }
  return out;
};
