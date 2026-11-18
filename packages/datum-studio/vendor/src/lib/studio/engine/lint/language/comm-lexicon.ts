/**
 * C-A4 dan C-16.6 (Swarm 1.3.5 CS-7b; spec 03_comm_spec §4.2, register §13.2): leksikon kata.
 *
 * Peringatan saja: setiap temuan berstatus REPORT, tidak pernah FAIL (`limit: "lapor"`), jadi tidak
 * pernah menahan render atau rilis. Satu leksikon per bahasa (`meta.language` ID atau EN); dokumen EN
 * tidak pernah diperiksa dengan leksikon ID, dan sebaliknya.
 *
 *  - C-A4 "Daftar hitam batas kata A4": bentuk salah yang tetap, beserta penggantinya. ID: kata tidak
 *    baku (gspidlint I-25, subset 40), milyar/milyard (I-36), pleonasme (I-12), "hal ini" (I-10),
 *    singkatan cakapan (I-29), di/ke dan partikel pun (I-26, I-27), unsur terikat yang dipisah (I-28).
 *    EN: jamak nomina tak terhitung (gspenglint G-12), kalke (G-22, subset 25), frasa gembung (W-01).
 *    P11-23 `lexicon.blacklistA4.wordBoundary`: true = pola dicocokkan pada batas kata; false = C-A4
 *    NOT_RUN dengan nama kunci (daftar ini tidak pernah dicocokkan di tengah kata).
 *  - C-16.6 "Tujuh kelas kata terlarang" (P11-22 `lexicon.forbiddenClasses`): yang diport hanya kelas 7
 *    "kata peremeh dan kasar-metaforis" (ID: kata promosi, kiasan karangan, ciri mesin, ekor klausa,
 *    ragam cakapan, kamu/-mu; EN: frasa pengumuman, penutup ringkasan di awal kalimat, ekor klausa
 *    sesudah koma, adjektiva mutu, kata kerja dan nomina kiasan, frasa mesin) dan kelas 3 "status
 *    mesin kapital" (PASS, FAIL, ... dalam huruf kapital). Kelas lain dicakup C-30 dan C-37 atau belum
 *    diport; detail menyebut kelas yang dijalankan.
 *
 * Daftar kata ada di SATU berkas, `comm-lexicon.json` di folder ini (bahasa umum, tanpa nama atau istilah
 * internal). Syarat per kelompok: `when: "noDigit"` = hanya bila kalimatnya tanpa angka (andal, optimal,
 * robust, ...); `when: "start"` = hanya di awal kalimat. Istilah teknis yang memakai kata kiasan
 * (`termsOfArt`, mis. "landscape orientation") dinetralkan dulu untuk C-16.6.
 *
 * Kinerja: setiap kelompok menjadi satu regex alternasi literal dengan batas kata berupa lookaround;
 * satu-satunya kuantor adalah celah "…" (paling banyak tiga kata, `{0,3}?`), jadi waktu linear terhadap
 * panjang teks (AC-LNT-7). Pemisah kalimat untuk syarat di atas juga linear (jendela tetap ke belakang).
 */
import type { LintIssue, ParamMap, ParamValue } from "../../../contract";
import { PARAMS_GOVERNANCE_LANGUAGE } from "../../../params/governance-language";
import type { Scanner } from "./checks";
import rawLexicon from "./comm-lexicon.json";
import { ParamError } from "./params";
import type { TextUnit } from "./prose";
import { ABBREVIATIONS } from "./tokenize";

/** @internal test seam */
export const BLACKLIST_A4_ID = "C-A4";
/** @internal test seam */
export const FORBIDDEN_CLASSES_ID = "C-16.6";

type Lang = "ID" | "EN";
type LexiconRule = "C-A4" | "C-16.6";

const WORD_BOUNDARY_KEY = "lexicon.blacklistA4.wordBoundary";
const CLASSES_KEY = "lexicon.forbiddenClasses";
const MAX_PARAGRAPH_ISSUES = 50;
const MAX_QUOTED = 3;

/** Kelas P11-22 yang diport di 1.3.5 (spec §4.2). */
const PORTED_CLASSES: readonly string[] = ["status mesin kapital", "kata peremeh dan kasar-metaforis"];
/** Kelas P11-22 yang dicakup pemeriksaan lain (spec §4.2: C-30 dan C-37). */
const COVERED_ELSEWHERE: Readonly<Record<string, string>> = {
  "nama proses atau alat internal": "C-37",
  "kode mentah dan sidik jari": "C-30",
  "jejak alamat berkas dan markup": "C-30",
};

interface LexiconHit {
  start: number;
  end: number;
  rule: LexiconRule;
  cls: string;
  kind: string;
  fix?: string;
  message: string;
}

interface Entry {
  pattern: string;
  fix?: string;
}

interface Group {
  cls: string;
  kind: string;
  fix?: string;
  when?: "noDigit" | "start";
  exact: boolean;
  re: RegExp;
  byText: ReadonlyMap<string, Entry>;
  gaps: ReadonlyArray<{ entry: Entry; re: RegExp }>;
}

interface Compiled {
  groups: Readonly<Record<LexiconRule, Readonly<Record<Lang, readonly Group[]>>>>;
  terms: Readonly<Record<Lang, RegExp | null>>;
}

// ── Kompilasi leksikon (sekali, malas; galat menjadi NOT_RUN lewat lintLanguage) ──

const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;
const BEFORE = "(?<![\\p{L}\\p{N}_-])";
const AFTER = "(?![\\p{L}\\p{N}_-])";
const GAP = "(?:\\s+[\\p{L}\\p{N}-]+){0,3}?\\s+";

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function nonEmpty(v: unknown): v is string {
  return typeof v === "string" && v.trim() !== "";
}

function escapeToken(t: string): string {
  return t.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&").replace(/['’]/gu, "['’]");
}

/** Sumber regex satu pola: spasi = `\s+`, "…" = celah sampai tiga kata, batas kata di ujung huruf/angka. */
function patternSource(pattern: string, leading = true): string {
  const parts = pattern.trim().split(/\s+/u);
  let src = "";
  parts.forEach((p, i) => {
    if (p === "…") return;
    if (i > 0) src += parts[i - 1] === "…" ? GAP : "\\s+";
    src += escapeToken(p);
  });
  const first = pattern.trim().charAt(0);
  const last = pattern.trim().slice(-1);
  return `${leading && LETTER_OR_DIGIT.test(first) ? BEFORE : ""}${src}${LETTER_OR_DIGIT.test(last) ? AFTER : ""}`;
}

/**
 * Alternasi satu kelompok. Batas kata depan ditulis sekali di luar alternasi (bukan di depan setiap pola),
 * supaya mesin regex menyaring posisi awal dengan karakter pertama literal; pola yang diawali tanda baca
 * (", memastikan") berada di cabang tersendiri tanpa batas depan.
 */
function alternationSource(patterns: readonly string[]): string {
  const byLength = (a: string, b: string) => b.length - a.length;
  const word = patterns.filter((p) => LETTER_OR_DIGIT.test(p.trim().charAt(0))).map((p) => patternSource(p, false)).sort(byLength);
  const other = patterns.filter((p) => !LETTER_OR_DIGIT.test(p.trim().charAt(0))).map((p) => patternSource(p)).sort(byLength);
  return [...(word.length ? [`${BEFORE}(?:${word.join("|")})`] : []), ...other].join("|");
}

function normal(text: string, exact: boolean): string {
  const t = text.replace(/\s+/gu, " ").replace(/’/gu, "'").trim();
  return exact ? t : t.toLowerCase();
}

function compileGroup(raw: unknown, where: string): Group {
  if (!isRecord(raw)) throw new Error(`comm-lexicon.json: ${where} bukan objek`);
  if (!nonEmpty(raw.cls)) throw new Error(`comm-lexicon.json: ${where}.cls kosong`);
  if (raw.when !== undefined && raw.when !== "noDigit" && raw.when !== "start") throw new Error(`comm-lexicon.json: ${where}.when tidak dikenal`);
  if (!Array.isArray(raw.entries) || raw.entries.length === 0) throw new Error(`comm-lexicon.json: ${where}.entries kosong`);
  const exact = raw.exact === true;
  const entries: Entry[] = raw.entries.map((e, i) => {
    if (nonEmpty(e)) return { pattern: e };
    if (isRecord(e) && nonEmpty(e.pattern)) return { pattern: e.pattern, ...(nonEmpty(e.fix) ? { fix: e.fix } : {}) };
    throw new Error(`comm-lexicon.json: ${where}.entries[${i}] tidak sah`);
  });
  const byText = new Map<string, Entry>();
  const gaps: Array<{ entry: Entry; re: RegExp }> = [];
  for (const entry of entries) {
    if (entry.pattern.includes("…")) gaps.push({ entry, re: new RegExp(`^${patternSource(entry.pattern)}$`, exact ? "u" : "iu") });
    else byText.set(normal(entry.pattern, exact), entry);
  }
  const alternation = alternationSource(entries.map((e) => e.pattern));
  return {
    cls: raw.cls,
    kind: nonEmpty(raw.kind) ? raw.kind : raw.cls,
    ...(nonEmpty(raw.fix) ? { fix: raw.fix } : {}),
    ...(raw.when ? { when: raw.when as "noDigit" | "start" } : {}),
    exact,
    re: new RegExp(`(?:${alternation})`, exact ? "gu" : "giu"),
    byText,
    gaps,
  };
}

function compileTerms(raw: unknown, lang: Lang): RegExp | null {
  if (raw === undefined) return null;
  if (!Array.isArray(raw) || !raw.every(nonEmpty)) throw new Error(`comm-lexicon.json: termsOfArt.${lang} tidak sah`);
  if (raw.length === 0) return null;
  return new RegExp(`(?:${alternationSource(raw)})`, "giu");
}

let compiled: Compiled | undefined;

function lexicon(): Compiled {
  if (compiled) return compiled;
  const raw: unknown = rawLexicon;
  if (!isRecord(raw)) throw new Error("comm-lexicon.json: bukan objek");
  if (raw.version !== 1) throw new Error(`comm-lexicon.json: version ${String(raw.version)} tidak dikenal (harus 1)`);
  const groups = {} as Record<LexiconRule, Record<Lang, Group[]>>;
  for (const rule of ["C-A4", "C-16.6"] as const) {
    const r = raw[rule];
    if (!isRecord(r)) throw new Error(`comm-lexicon.json: ${rule} tidak ada`);
    groups[rule] = { ID: [], EN: [] };
    for (const lang of ["ID", "EN"] as const) {
      const list = r[lang];
      if (!Array.isArray(list) || list.length === 0) throw new Error(`comm-lexicon.json: ${rule}.${lang} kosong`);
      groups[rule][lang] = list.map((g, i) => compileGroup(g, `${rule}.${lang}[${i}]`));
    }
  }
  const t = isRecord(raw.termsOfArt) ? raw.termsOfArt : {};
  compiled = { groups, terms: { ID: compileTerms(t.ID, "ID"), EN: compileTerms(t.EN, "EN") } };
  return compiled;
}

// ── Kalimat (untuk syarat noDigit dan start) ──────────────────────────────────

const END_RE = /[.!?…]+["'”’)\]]*(?=\s|$)/gu;
const LAST_TOKEN = /([\p{L}\p{N}]+)\.*$/u;
const OPENERS = /^[\s"'“‘([]*/u;

/**
 * Rentang kalimat [mulai, akhir) sebuah paragraf. Linear: setiap akhir kandidat melihat paling banyak
 * 24 karakter ke belakang (singkatan, inisial) dan satu karakter non-spasi ke depan (huruf kecil = bukan akhir).
 */
function sentenceRanges(text: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  let start = 0;
  END_RE.lastIndex = 0;
  for (let m = END_RE.exec(text); m !== null; m = END_RE.exec(text)) {
    const end = m.index + m[0].length;
    if (m[0].startsWith(".") && !m[0].startsWith("..")) {
      const prev = LAST_TOKEN.exec(text.slice(Math.max(start, m.index - 24), m.index));
      const token = prev ? prev[1].toLowerCase() : "";
      if (ABBREVIATIONS.has(token) || /^\p{L}$/u.test(token)) continue;
      const next = /\S/u.exec(text.slice(end, end + 64));
      if (next && /\p{Ll}/u.test(next[0])) continue;
    }
    out.push([start, end]);
    start = end;
  }
  if (start < text.length) out.push([start, text.length]);
  return out;
}

// ── Inti murni ────────────────────────────────────────────────────────────────

/**
 * Inti murni C-A4 dan C-16.6: temuan leksikon di satu teks, dengan offset UTF-16 (alat teks bebas memakai
 * offset ini). `classes` membatasi kelas C-16.6 yang dijalankan (bawaan: kedua kelas yang diport).
 */
/** @internal test seam */
export function findLexiconHits(text: string, language: Lang, rule: LexiconRule, classes?: ReadonlySet<string>): LexiconHit[] {
  if (typeof text !== "string" || text === "") return [];
  const lang: Lang = language === "EN" ? "EN" : "ID";
  const lex = lexicon();
  const masks: Array<[number, number]> = [];
  const terms = lex.terms[lang];
  if (rule === "C-16.6" && terms) {
    terms.lastIndex = 0;
    for (const m of text.matchAll(terms)) masks.push([m.index, m.index + m[0].length]);
  }
  const inMask = (s: number, e: number) => masks.some(([a, b]) => s < b && e > a);
  let ranges: Array<[number, number]> | undefined;
  const sentenceOf = (pos: number): [number, number] => {
    ranges ??= sentenceRanges(text);
    for (const r of ranges) if (pos < r[1]) return r;
    return [0, text.length];
  };
  const raw: LexiconHit[] = [];
  for (const g of lex.groups[rule][lang]) {
    if (rule === "C-16.6" && classes && !classes.has(g.cls)) continue;
    g.re.lastIndex = 0;
    for (const m of text.matchAll(g.re)) {
      const start = m.index;
      const end = start + m[0].length;
      if (inMask(start, end)) continue;
      if (g.when) {
        const [s, e] = sentenceOf(start);
        if (g.when === "noDigit" && /\p{N}/u.test(text.slice(s, e))) continue;
        if (g.when === "start" && start !== s + (OPENERS.exec(text.slice(s, e))?.[0].length ?? 0)) continue;
      }
      const entry = g.byText.get(normal(m[0], g.exact)) ?? g.gaps.find((x) => x.re.test(m[0]))?.entry;
      const fix = entry?.fix ?? g.fix;
      const token = m[0].replace(/\s+/gu, " ").replace(/^,\s*/u, "");
      raw.push({
        start,
        end,
        rule,
        cls: g.cls,
        kind: g.kind,
        ...(fix ? { fix } : {}),
        message: `${g.kind} "${token}"${fix ? `; ${fix}` : ""}`,
      });
    }
  }
  // Satu tempat satu temuan: yang lebih awal dan lebih panjang menang ("garda terdepan" sekali, bukan dua).
  raw.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: LexiconHit[] = [];
  for (const h of raw) {
    const last = out[out.length - 1];
    if (last && h.start < last.end) continue;
    out.push(h);
  }
  return out;
}

// ── Parameter ─────────────────────────────────────────────────────────────────

const DEFAULTS: ReadonlyMap<string, ParamValue> = new Map(PARAMS_GOVERNANCE_LANGUAGE.map((p) => [p.key, p.default]));

function paramValue(params: ParamMap, key: string): ParamValue | undefined {
  const v = params?.[key];
  return v !== undefined && v !== null ? v : DEFAULTS.get(key) ?? undefined;
}

// ── Pemindai ──────────────────────────────────────────────────────────────────

function proseUnits(ctx: Parameters<Scanner>[0]): TextUnit[] {
  return Array.isArray(ctx?.layers?.prose) ? ctx.layers.prose.filter((u): u is TextUnit => typeof u === "object" && u !== null) : [];
}

function report(
  id: LexiconRule,
  units: readonly TextUnit[],
  hitsOf: (text: string) => LexiconHit[],
  passDetail: (n: number) => string,
  note: string,
): LintIssue[] {
  const found = units
    .map((unit) => {
      const text = typeof unit.text === "string" ? unit.text : "";
      return { unit, text, hits: hitsOf(text) };
    })
    .filter((x) => x.hits.length > 0);
  if (found.length === 0) return [{ checkId: id, status: "PASS", detail: passDetail(units.length) }];
  const out: LintIssue[] = found.slice(0, MAX_PARAGRAPH_ISSUES).map(({ unit, text, hits }) => {
    const shown = hits
      .slice(0, MAX_QUOTED)
      .map((h) => `"${text.slice(h.start, h.end).replace(/\s+/gu, " ")}" (${h.kind}${h.fix ? `: ${h.fix}` : ""})`)
      .join(", ");
    const more = hits.length > MAX_QUOTED ? `, dan ${hits.length - MAX_QUOTED} lagi` : "";
    return {
      checkId: id,
      status: "REPORT",
      detail: `${unit.address ?? `blok ${unit.blockId}`}: ${hits.length} temuan: ${shown}${more} (${note}; peringatan)`,
      ...(unit.address ? { address: unit.address } : {}),
    };
  });
  if (found.length > MAX_PARAGRAPH_ISSUES) {
    const rest = found.slice(MAX_PARAGRAPH_ISSUES).reduce((a, x) => a + x.hits.length, 0);
    out.push({ checkId: id, status: "REPORT", detail: `dan ${rest} temuan di ${found.length - MAX_PARAGRAPH_ISSUES} paragraf lain tidak dirinci (peringatan)` });
  }
  return out;
}

/** Pemindai C-A4: bentuk salah dari daftar hitam bahasa dokumen; REPORT per paragraf bertemuan. */
export const blacklistA4: Scanner = (ctx) => {
  const id = BLACKLIST_A4_ID;
  const wb = paramValue(ctx.params, WORD_BOUNDARY_KEY);
  if (typeof wb !== "boolean") throw new ParamError(WORD_BOUNDARY_KEY, "true atau false", wb);
  if (!wb) {
    return [
      {
        checkId: id,
        status: "NOT_RUN",
        detail: `${WORD_BOUNDARY_KEY} = false: daftar hitam A4 hanya dicocokkan pada batas kata (P11-23); pemeriksaan tidak dijalankan`,
      },
    ];
  }
  const lang: Lang = ctx.language === "EN" ? "EN" : "ID";
  const units = proseUnits(ctx);
  return report(
    id,
    units,
    (t) => findLexiconHits(t, lang, "C-A4"),
    (n) => `0 bentuk dari daftar hitam A4 (${lang}) di ${n} paragraf prosa (${WORD_BOUNDARY_KEY} = true)`,
    `daftar hitam A4 ${lang}, batas kata`,
  );
};

/** Pemindai C-16.6: kelas 3 dan 7 dari tujuh kelas kata terlarang; detail menyebut kelas yang dijalankan. */
export const forbiddenClasses: Scanner = (ctx) => {
  const id = FORBIDDEN_CLASSES_ID;
  const listed = paramValue(ctx.params, CLASSES_KEY);
  if (!Array.isArray(listed) || !listed.every((c) => typeof c === "string")) throw new ParamError(CLASSES_KEY, "daftar nama kelas", listed);
  const names = (listed as string[]).map((c) => c.trim());
  const run = PORTED_CLASSES.filter((c) => names.includes(c));
  const elsewhere = names.filter((c) => COVERED_ELSEWHERE[c]).map((c) => `${c} (${COVERED_ELSEWHERE[c]})`);
  const unported = names.filter((c) => !PORTED_CLASSES.includes(c) && !COVERED_ELSEWHERE[c]);
  const lang: Lang = ctx.language === "EN" ? "EN" : "ID";
  const note =
    `kelas dijalankan (${lang}): ${run.length ? run.join(", ") : "tidak ada"}` +
    (elsewhere.length ? `; dicakup pemeriksaan lain: ${elsewhere.join(", ")}` : "") +
    (unported.length ? `; belum diport: ${unported.join(", ")}` : "") +
    ` (${CLASSES_KEY})`;
  const units = proseUnits(ctx);
  if (run.length === 0) return [{ checkId: id, status: "PASS", detail: `tidak ada kelas yang diport di ${CLASSES_KEY}; ${note}` }];
  const set = new Set(run);
  return report(id, units, (t) => findLexiconHits(t, lang, "C-16.6", set), (n) => `0 kata terlarang di ${n} paragraf prosa; ${note}`, note);
};
