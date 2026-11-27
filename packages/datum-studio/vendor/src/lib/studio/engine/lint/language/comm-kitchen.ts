/**
 * C-30 (Swarm 1.3.5 CS-7a; spec 03_comm_spec §4.2, register §13.2): identifier skema dalam prosa.
 *
 * Peringatan saja: setiap temuan berstatus REPORT, tidak pernah FAIL (`limit: "lapor"`), jadi tidak
 * pernah menahan render atau rilis. Berlaku untuk teks Indonesia dan Inggris (polanya sama).
 *
 * "Bahasa dapur" yang tidak dibaca orang di luar tim penulis. Yang dilaporkan di prosa:
 *  - path berkas (`/home/x/y`, `~/x/`, `./x/`, `C:\x`) dan nama berkas berekstensi kode atau data
 *    (`.md .py .ts .json .csv .yaml ...`), termasuk penunjuk baris `nama.ts:123`
 *    (gspidlint I-44; gspenglint R-06, C-02 "file:line", CR-19);
 *  - identifier snake_case dua segmen atau lebih (`nilai_basis`, `MAX_BYTES`, juga huruf campuran `U_seg`,
 *    Swarm 1.3.5 BK-G2 CS-8a) (I-44, CR-19);
 *  - deret heksadesimal 12 karakter atau lebih yang memuat angka dan huruf: hash (C-02; checker 8+,
 *    di sini 12+ demi ketepatan);
 *  - tanda bagian `§` disusul angka (CR-19);
 *  - glif provenans internal (■ ◈ △), label tanda internal dalam huruf kapital (TERUKUR, DITURUNKAN,
 *    ASUMSI), dan digraf Admiralty yang menempel padanya `[TERUKUR, B2]`, `[■ B2]` (C-07; Manual
 *    Penulisan Rev B: tanda internal adalah data register, bukan teks pembaca).
 *    Swarm 1.3.5 BK-G2 (U12, spec 04 §2.4): tanda sumber luar yang dicetak untuk pembaca (`isPrintedMark`:
 *    ◇ PEMASOK, ◫ PUSTAKA), digraf yang menempel padanya (`[PEMASOK, B2]`, `[◫ A2]`) dan digraf sendiri
 *    (`[B2]`, nilai Admiralty sumber luar) tidak lagi dilaporkan: pembaca memang melihatnya.
 * Ambang: `threshold.schemaIdentifiersInProse.max` (P11-31, bawaan 0); cacah > ambang = REPORT.
 *
 * Tidak dilaporkan: URL (`https://...`, `www....`) dan alamat surel, dokumen berekstensi `.docx`,
 * `.xlsx`, `.pdf` (judul dokumen boleh disebut, CR-19), nama produk `Node.js` dan sejenisnya, glif dan label
 * tanda di paragraf kunci atau legenda ("Key: ■ ...", "Keterangan: ..."), kurung sumber biasa `[Datasheet C3]`.
 * Kode aturan dan kode register (`SG-L3-02`, `[RK-43]`) belum diport (spec §4.2 tidak memuatnya).
 * Yang dipindai: lapisan `prose` (lihat `prose.ts`); backtick sudah dilepas, jadi isi kode sebaris
 * tetap dihitung. Semua pola berjangkar batas token dan linear (tanpa kuantor bersarang ambigu).
 */
import type { LintIssue } from "../../../contract";
import { isPrintedMark, PROVENANCE_GLYPHS, PROVENANCE_MARKS } from "../../../contract/enums";
import type { Scanner } from "./checks";
import { numberParam } from "./params";
import type { TextUnit } from "./prose";

/** @internal test seam */
export const SCHEMA_IDENTIFIER_ID = "C-30";

const PARAM_KEY = "threshold.schemaIdentifiersInProse.max";
const MAX_PARAGRAPH_ISSUES = 50;
const MAX_QUOTED = 3;

type KitchenKind = "path" | "berkas" | "snake_case" | "hash" | "tanda bagian" | "glif provenans" | "label tanda" | "digraf";

interface KitchenHit {
  start: number;
  end: number;
  kind: KitchenKind;
  message: string;
}

/** Ekstensi kode dan data (gspidlint I-44, gspenglint FILE_NAME_RE/CHAT_TECH_FILE, tanpa dokumen .docx/.xlsx/.pdf). */
const CODE_EXTENSIONS = "md|py|ts|tsx|js|mjs|cjs|json|jsonl|csv|tsv|ya?ml|toml|cfg|sh|sql|xml|ipynb|log|txt";
/** Nama produk berakhiran `.js` yang bukan nama berkas. */
const JS_PRODUCTS: ReadonlySet<string> = new Set(["node", "vue", "next", "nuxt", "three", "chart", "d3", "express", "react", "angular", "ember", "deno"]);

const URL_RE = /(?<![\p{L}\p{N}])(?:https?:\/\/|www\.)[^\s<>"'`)\]]+/giu;
const EMAIL_RE = /(?<![\p{L}\p{N}_.+-])[\p{L}\p{N}_.+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;

/** Tanda internal (tidak dicetak untuk pembaca), BK-G2 spec 04 §2.4: ■ ◈ △, TERUKUR, DITURUNKAN, ASUMSI. */
const INTERNAL_MARKS = PROVENANCE_MARKS.filter((m) => !isPrintedMark(m));
const INTERNAL_LABELS = INTERNAL_MARKS.join("|");
const INTERNAL_GLYPHS = INTERNAL_MARKS.map((m) => PROVENANCE_GLYPHS[m]).join("");

const PATTERNS: ReadonlyArray<{ kind: KitchenKind; re: RegExp }> = [
  { kind: "path", re: /(?<![^\s(\[`"'“‘])(?:~|\.{1,2})?\/(?:[\p{L}\p{N}_.-]+\/)+[\p{L}\p{N}_.-]*/gu },
  { kind: "path", re: /(?<![\p{L}\p{N}])[A-Za-z]:\\[\p{L}\p{N}_.\\-]+/gu },
  {
    kind: "berkas",
    re: new RegExp(`(?<![\\p{L}\\p{N}_./-])[\\p{L}\\p{N}_-]+(?:[./][\\p{L}\\p{N}_-]+)*\\.(?:${CODE_EXTENSIONS})(?::\\d{1,6}(?:[-–]\\d{1,6})?)?(?![\\p{L}\\p{N}_])`, "giu"),
  },
  { kind: "snake_case", re: /(?<![\p{L}\p{N}_])[a-z][a-z0-9]*(?:_[a-z0-9]+)+(?![\p{L}\p{N}_])/gu },
  { kind: "snake_case", re: /(?<![\p{L}\p{N}_])[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+(?![\p{L}\p{N}_])/gu },
  // BK-G2 CS-8a: huruf campuran ASCII (`U_seg`, `Nilai_Basis`); tumpang tindih dengan dua pola di atas diselesaikan
  // aturan "lebih awal dan lebih panjang" di bawah. Tidak bila disusul `.x`: judul dokumen `Laporan_Akhir.docx`
  // boleh disebut (CR-19), dan nama berkas kode sudah ditangkap pola "berkas".
  { kind: "snake_case", re: /(?<![\p{L}\p{N}_])[A-Za-z][A-Za-z0-9]*(?:_[A-Za-z0-9]+)+(?![\p{L}\p{N}_]|\.[\p{L}\p{N}])/gu },
  { kind: "hash", re: /(?<![\p{L}\p{N}_])[0-9a-fA-F]{12,}(?![\p{L}\p{N}_])/gu },
  { kind: "tanda bagian", re: /§\s?\d+/gu },
  { kind: "glif provenans", re: new RegExp(`[${INTERNAL_GLYPHS}]`, "gu") },
  { kind: "label tanda", re: new RegExp(`(?<![\\p{L}\\p{N}])(?:${INTERNAL_LABELS})(?![\\p{L}\\p{N}])`, "gu") },
  // Digraf sesudah label atau glif tanda internal `[TERUKUR, B2]`, `[■ B2]`; bukan `[B2]` sendiri, `[PEMASOK, B2]`,
  // `[◫ A2]` (tanda sumber luar yang dicetak, BK-G2) atau `[Datasheet C3]`.
  {
    kind: "digraf",
    re: new RegExp(`\\[(?:${INTERNAL_LABELS}|[${INTERNAL_GLYPHS}])[,;]?\\s?[A-F][1-6]\\]`, "gu"),
  },
];

/** Paragraf kunci atau legenda ("Key: ■ diukur ...") boleh menjelaskan glif dan label tanda. */
const LEGEND_RE = /^\s*(?:key|legend|keterangan|kunci|legenda)\s*:/iu;
const LEGEND_KINDS: ReadonlySet<KitchenKind> = new Set(["glif provenans", "label tanda", "digraf"]);

function accept(kind: KitchenKind, token: string): boolean {
  if (kind === "hash") return /\d/u.test(token) && /[a-f]/iu.test(token);
  if (kind === "berkas") {
    const m = /^(.*)\.js$/iu.exec(token);
    if (m && JS_PRODUCTS.has(m[1].toLowerCase())) return false;
  }
  return true;
}

/** Inti murni C-30: identifier skema di satu teks, dengan offset UTF-16 (alat teks bebas memakai offset ini). */
export function findSchemaIdentifiers(text: string): KitchenHit[] {
  if (typeof text !== "string" || text === "") return [];
  const masked: Array<[number, number]> = [];
  for (const re of [URL_RE, EMAIL_RE]) for (const m of text.matchAll(re)) masked.push([m.index, m.index + m[0].length]);
  const inMask = (s: number, e: number) => masked.some(([a, b]) => s < b && e > a);
  const raw: KitchenHit[] = [];
  const legend = LEGEND_RE.test(text);
  for (const { kind, re } of PATTERNS) {
    if (legend && LEGEND_KINDS.has(kind)) continue;
    for (const m of text.matchAll(re)) {
      const start = m.index;
      // Titik atau koma penutup kalimat bukan bagian path (`/home/x/y.`).
      const token = kind === "path" ? m[0].replace(/[.,]+$/u, "") : m[0];
      const end = start + token.length;
      if (token === "" || inMask(start, end) || !accept(kind, token)) continue;
      raw.push({ start, end, kind, message: `${kind} "${token}" di prosa; tulis dengan kata biasa untuk pembaca` });
    }
  }
  // Satu token satu temuan: yang lebih awal dan lebih panjang menang (nama berkas snake_case dihitung sekali).
  raw.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: KitchenHit[] = [];
  for (const h of raw) {
    const last = out[out.length - 1];
    if (last && h.start < last.end) continue;
    out.push(h);
  }
  return out;
}

/** Pemindai C-30: satu isu REPORT per paragraf bertemuan bila cacah melewati ambang; PASS bila tidak. */
export const schemaIdentifiers: Scanner = (ctx) => {
  const id = SCHEMA_IDENTIFIER_ID;
  const max = numberParam(ctx.params, PARAM_KEY);
  const prose = Array.isArray(ctx?.layers?.prose) ? ctx.layers.prose.filter((u): u is TextUnit => typeof u === "object" && u !== null) : [];
  const found = prose
    .map((unit) => ({ unit, text: typeof unit.text === "string" ? unit.text : "", hits: findSchemaIdentifiers(typeof unit.text === "string" ? unit.text : "") }))
    .filter((x) => x.hits.length > 0);
  const total = found.reduce((a, x) => a + x.hits.length, 0);
  if (total <= max) {
    return [{ checkId: id, status: "PASS", detail: `${total} identifier skema di ${prose.length} paragraf prosa; plafon ${max} (${PARAM_KEY})` }];
  }
  const out: LintIssue[] = found.slice(0, MAX_PARAGRAPH_ISSUES).map(({ unit, text, hits }) => {
    const shown = hits
      .slice(0, MAX_QUOTED)
      .map((h) => `"${text.slice(h.start, h.end)}" (${h.kind})`)
      .join(", ");
    const more = hits.length > MAX_QUOTED ? `, dan ${hits.length - MAX_QUOTED} lagi` : "";
    return {
      checkId: id,
      status: "REPORT",
      detail: `${unit.address ?? `blok ${unit.blockId}`}: ${hits.length} identifier skema di prosa: ${shown}${more}; tulis dengan kata biasa untuk pembaca (${PARAM_KEY} = ${max}; peringatan)`,
      ...(unit.address ? { address: unit.address } : {}),
    };
  });
  if (found.length > MAX_PARAGRAPH_ISSUES) {
    const rest = found.slice(MAX_PARAGRAPH_ISSUES).reduce((a, x) => a + x.hits.length, 0);
    out.push({ checkId: id, status: "REPORT", detail: `dan ${rest} identifier skema di ${found.length - MAX_PARAGRAPH_ISSUES} paragraf lain tidak dirinci (peringatan)` });
  }
  return out;
};
