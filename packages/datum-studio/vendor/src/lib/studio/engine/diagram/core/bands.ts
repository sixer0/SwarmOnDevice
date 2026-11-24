/**
 * Swarm 1.3.7 row 32 (owner decision U5; spec F section 2, reconciliation 1.6 and RC-18): the reserved-band
 * contract of a figure. Title, notes, key and source each get their own band, reserved before nodes and edges
 * are placed and never drawn over the drawing. A band that does not fit escapes in one fixed order (pack,
 * columns, wrap, grow) and is otherwise refused with `FIGURE_OVER_CAPACITY` / checkId `DATUM-33-pita`.
 *
 * Row 32 landed the types and constants. Row 69 adds the logic: `reserveBands` (pure, from the spec alone, called
 * by build/svg.ts BEFORE placement and by core/estimate.ts with the same options, so preview and build reserve the
 * same lines), `assertBandsFit` (grow or refuse after placement) and `assertBandsClear` (the y-interval guard that
 * the drawing never reaches into a band; a violation is an engine bug).
 */
import type { StudioDiagramV1 } from "../../../contract";
import { measure, wrap } from "../../chart/core/textfit";
import { DiagramOverCapacity } from "../../figure-capacity";
import { DiagramDefect } from "./defect";
import { type KeyEntry, autoKeyEntries, keyGroupRefusal } from "./key"; // key.ts reads bands.ts constants only inside functions: the cycle is safe
import { KEY_ROW_SEP, drawsSvgKeyRow, legendRows } from "./sheet";
import { LATTICE_Y, MARKS, TRACK, pt2mm, role } from "./tokens";

/** Band kinds. Draw order in the figure: title, drawing, notes, key, source (the drawing is not a band). */
/** @internal test seam */
export type BandKind = "title" | "notes" | "key" | "source";

/** The bands in draw order (the drawing sits between `title` and `notes`). */
/** @internal test seam */
export const BAND_ORDER: readonly BandKind[] = Object.freeze(["title", "notes", "key", "source"] as const);

/**
 * Escape steps, in the only order they may be taken (U5): one packed line, more columns (key only), word wrap
 * into more rows, grow the figure height, refuse. Nothing is ever cut or dropped.
 */
export type BandEscape = "pack" | "columns" | "wrap" | "grow" | "refuse";

/** The full escape order (the key band). */
/** @internal test seam */
export const BAND_ESCAPE_ORDER: readonly BandEscape[] = Object.freeze(["pack", "columns", "wrap", "grow", "refuse"] as const);

/** Escape order per band: title, notes and source skip `columns` (RC-18; spec F 2.5 last paragraph). */
/** @internal test seam */
export const BAND_ESCAPES: Readonly<Record<BandKind, readonly BandEscape[]>> = Object.freeze({
  title: Object.freeze(["pack", "wrap", "grow", "refuse"] as const),
  notes: Object.freeze(["pack", "wrap", "grow", "refuse"] as const),
  key: BAND_ESCAPE_ORDER,
  source: Object.freeze(["pack", "wrap", "grow", "refuse"] as const),
});

/** checkId of a band refusal (wire code stays `FIGURE_OVER_CAPACITY`, HTTP 422; no new enum member). */
export const BAND_OVERFLOW_CHECK = "DATUM-33-pita" as const;

/** Why a band was refused (RC-18: `details.reason`). */
type BandRefusalReason = "entries" | "lines" | "word" | "height";

/** @internal test seam */
export const BAND_REFUSAL_REASONS: readonly BandRefusalReason[] = Object.freeze(["entries", "lines", "word", "height"] as const);

/** `details` of a `DATUM-33-pita` refusal (RC-18 final shape; REG's `details.band` is the subset). */
export interface BandRefusalDetails {
  band: BandKind;
  reason: BandRefusalReason;
  quantity: string;
  unit: string;
  limit: number;
  measured: number;
  escape: BandEscape[];
  suggestion: string;
}

/** Title band line ceiling; equals `FOOT_MAX_LINES` (build/footwrap.ts) so no 1.3.6 caption that printed is refused. */
/** @internal test seam */
export const TITLE_MAX_LINES = 4;
/** Key band line ceiling (guard against an unreadable key). */
/** @internal test seam */
export const KEY_MAX_LINES = 6;
/** At most 7 distinct entries per key group: lines, boxes, symbols, marks (GD-02-12, manual p.22). */
export const KEY_GROUP_MAX = 7;
/** Key sample line length (corpus 02b section 3: every entry sample is 6.00 mm). */
export const KEY_SAMPLE_MM = 6.0;
/** Gap from the sample to its label (corpus: label x = sample x + 7.20). */
export const KEY_SAMPLE_GAP_MM = 1.2;
/**
 * Gap from the end of one entry label to the next entry sample, measured by row 32 on the corpus key rows:
 * entry advance minus sample, sample gap and the label width (calibrated Plex Sans Condensed table, weight 400,
 * at the corpus font size 2.081 mm). Five entries over samples 12.3, 18.2 and 20.4: 6.07 .. 6.63 mm, mean 6.26,
 * rounded to 0.1 mm. Evidence: docs/2026-11-23_swarm_1_3_7_patch/implementation/32_band_contract.md.
 */
export const KEY_ENTRY_GAP_MM = 6.3;

/**
 * Measured corpus band geometry (02b section 3; samples 12.3, 18.2, 20.4, identical constants). These are visual
 * targets with a tolerance of one lattice row per band, NOT layout inputs: bands are whole lattice rows.
 */
/** @internal test seam */
export const CORPUS_BAND_MM = Object.freeze({
  titleBaseline: 2.68,
  titlePitch: 3.89,
  titleToDrawing1: 10.85,
  titleToDrawing2: 14.74,
  drawingToKeyBaseline: 6.67,
  keyBaselineToRule: 4.74,
  ruleToSource: 2.4,
  sourcePitch: 3.49,
  bottomPad: 5.4,
} as const);

// ------------------------------------------------------------------ row 69: plans, options and logic

/** One key entry placed in the key band: column, row (first printed line of the entry) and its label lines. */
export interface KeyCell {
  entry: KeyEntry;
  col: number;
  row: number;
  /** x of the entry (sample start, or label start for a text-only entry), from the sheet's left edge. */
  xMm: number;
  lines: string[];
}

/** A reserved band: whole lattice rows (`heightMm = lines * LATTICE_Y`). */
interface BandPlan {
  kind: BandKind;
  lines: number;
  heightMm: number;
  /** Title, notes, source: the printed lines. Key: one text per printed line (the text-only form of the cells). */
  texts: string[];
  cells?: KeyCell[];
  /** Key only: 0 = packed on one line, 1 = wrapped (entries flow line by line, hanging at x0), 2..6 = columns. */
  columns?: number;
  /** Escape steps taken, in order. */
  escape: BandEscape[];
  /** Notes only: the 1-based `notes[]` index of each line in `texts` (the build's `data-st-note` marker). */
  noteOf?: number[];
}

export interface FigureBands {
  title?: BandPlan;
  notes?: BandPlan;
  key?: BandPlan;
  source?: BandPlan;
  /** Height above the drawing (the title band). */
  topMm: number;
  /** Height below the drawing (notes, key and source bands). */
  footMm: number;
}

/** The PROVENANS part a figure SVG prints after SUMBER (build option `provenance`, row 165P). */
export interface BandProvenance {
  label: string;
  marks: ReadonlyArray<{ mark: keyof typeof MARKS; text: string }>;
}

export interface BandOptions {
  /** Absent = the spec's `apparatus` (absent there = "page"). */
  apparatus?: "page" | "figure";
  /** Absent = `spec.width_mm`. */
  widthMm?: number;
  maxHeightMm: number;
  figureLabel?: string;
  keyLabel?: string;
  noteLabel?: string;
  keyRowText?: (row: string) => string;
  provenance?: BandProvenance;
  /**
   * The key entries to reserve. Absent = the automatic key with its samples (`sampledKeyEntries`: `autoKeyEntries`,
   * labels worded by `keyRowText`, only when `drawsSvgKeyRow`; row 96, C37), which build/svg.ts draws and
   * core/estimate.ts reserves through this same default. [] = no key band.
   */
  keyEntries?: readonly KeyEntry[];
  /** IP-3a (C38/C87-2): language of the automatic key's default labels; absent = "ID". */
  keyLang?: "ID" | "EN";
}

/** Label words the build uses when its caller passes none (build/svg.ts defaults; `KEY` = `keyLineTexts` default). */
export const BAND_DEFAULT_LABELS = Object.freeze({ figure: "GAMBAR", key: "KEY", note: "CATATAN" } as const);

/** Source band line ceiling (= `FOOT_MAX_LINES`, build/footwrap.ts; unchanged from 1.3.6). */
const SOURCE_MAX_LINES = 4;
/** Row 54: a note is never cut; this only bounds the wrap search. */
const NOTE_MAX_LINES = 40;
/** Wrap search bound when measuring how many lines a refused text would need. */
const NEED_MAX_LINES = 40;

const SUGGEST = Object.freeze({
  key: "persingkat label kunci (maks. ~28 karakter, GD-04-13) atau pakai lebar penuh 166 mm",
  title: "persingkat judul",
  notes: "pindahkan catatan panjang ke teks atau tabel di bawah gambar",
  source: "persingkat SUMBER atau pindahkan rincian sumber ke teks",
} as const satisfies Record<BandKind, string>);

/**
 * U5: reserve the title, notes, key and source bands of a figure from the spec alone, before any node is placed.
 * Pure (W3F-4: no longer reads the fit switch; title and source wrap in every render); build and estimate call it with the same options. Throws
 * `DiagramOverCapacity` (`DATUM-33-pita`) when a band cannot be printed whole: a key group over 7 symbols, a key
 * over 6 lines, a label word wider than its cell, a title over 4 lines. Never cuts or drops text.
 */
export function reserveBands(spec: StudioDiagramV1, o: BandOptions): FigureBands {
  const W = o.widthMm ?? Number(spec.width_mm);
  const family = String(spec.family);
  const figure = (o.apparatus ?? spec.apparatus ?? "page") === "figure";
  const title = figure ? textBand("title", figureCaptionText(spec, o.figureLabel), "caption", W, TITLE_MAX_LINES, family) : undefined;
  const notes = notesBand(spec, W, o.noteLabel ?? BAND_DEFAULT_LABELS.note);
  const key = keyBand(o.keyEntries ?? sampledKeyEntries(spec, o.keyRowText, o.keyLang), o.keyLabel ?? BAND_DEFAULT_LABELS.key, W, family);
  const source = figure ? textBand("source", figureSourceText(spec, o.provenance), "source_line", W, SOURCE_MAX_LINES, family) : undefined;
  return {
    ...(title ? { title } : {}),
    ...(notes ? { notes } : {}),
    ...(key ? { key } : {}),
    ...(source ? { source } : {}),
    topMm: (title?.lines ?? 0) * LATTICE_Y,
    footMm: ((notes?.lines ?? 0) + (key?.lines ?? 0) + (source?.lines ?? 0)) * LATTICE_Y,
  };
}

/**
 * U5 grow-or-refuse after placement: the figure grows by its bands (already in `topMm`/`footMm`); when the sheet
 * with its bands is taller than `maxHeightMm` while the drawing alone is not, the band that weighs most is refused
 * (`DATUM-33-pita`, reason `height`). A drawing that alone is too tall is left to the plain DATUM-33 check.
 */
export function assertBandsFit(bands: FigureBands, drawingHeightMm: number, o: Pick<BandOptions, "maxHeightMm"> & { family?: string }): void {
  const total = drawingHeightMm + bands.topMm + bands.footMm;
  if (total <= o.maxHeightMm + 1e-6 || drawingHeightMm > o.maxHeightMm + 1e-6) return;
  const heaviest = BAND_ORDER.flatMap((k) => (bands[k] ? [bands[k]] : [])).reduce((a, b) => (b.heightMm > a.heightMm + 1e-9 ? b : a));
  throw bandRefusal(
    {
      band: heaviest.kind,
      reason: "height",
      quantity: "tinggi gambar dengan pita",
      unit: "mm",
      limit: Math.round(o.maxHeightMm * 10) / 10,
      measured: Math.round(total * 100) / 100,
      escape: [...heaviest.escape, "refuse"],
      suggestion: SUGGEST[heaviest.kind],
    },
    o.family ?? "diagram",
    bands.topMm + bands.footMm,
  );
}

/**
 * U5 overlap guard (spec F 2.7): the drawing's y-extent must stay inside the space between the bottom of the title
 * band and the top of the first foot band (clearance >= 0). A violation is an engine bug, not an author error:
 * `DiagramDefect` (BY_CONSTRUCTION_FAILED) naming the element and the band.
 */
export function assertBandsClear(bandsY: { titleBottomMm?: number; footTopMm?: number }, drawingYMax: number, drawingYMin: number, element = "gambar"): void {
  if (bandsY.footTopMm !== undefined && drawingYMax > bandsY.footTopMm + 1e-6) {
    throw new DiagramDefect(
      `U5-bands-clear: ${element} turun sampai y ${drawingYMax.toFixed(2)} mm, masuk pita kaki yang mulai di y ${bandsY.footTopMm.toFixed(2)} mm (cacat mesin, bukan cacat spek)`,
      { checkId: "U5-bands-clear" },
    );
  }
  if (bandsY.titleBottomMm !== undefined && drawingYMin < bandsY.titleBottomMm - 1e-6) {
    throw new DiagramDefect(
      `U5-bands-clear: ${element} naik sampai y ${drawingYMin.toFixed(2)} mm, masuk pita judul yang berakhir di y ${bandsY.titleBottomMm.toFixed(2)} mm (cacat mesin, bukan cacat spek)`,
      { checkId: "U5-bands-clear" },
    );
  }
}

/** KEY_LAYOUT notice (REPORT): the key needed more than one line (columns or wrap). Undefined for a packed key. */
export function keyLayoutNote(key: BandPlan | undefined): { checkId: "KEY_LAYOUT"; status: "REPORT"; detail: string; suggest: string } | undefined {
  if (!key || key.lines <= 1) return undefined;
  return {
    checkId: "KEY_LAYOUT",
    status: "REPORT",
    detail: `kunci dicetak ${key.lines} baris, ${key.columns === 1 ? "entri mengalir per baris" : `${key.columns} kolom`} (${key.escape.join(" > ")}); gambar bertambah tinggi, tidak ada entri yang dipotong`,
    suggest: SUGGEST.key,
  };
}

/** The caption line of an `apparatus: "figure"` SVG: `<LABEL> <id>  <title>` (row 124). */
function figureCaptionText(spec: Pick<StudioDiagramV1, "id" | "title">, figureLabel?: string): string {
  return `${figureLabel ?? BAND_DEFAULT_LABELS.figure} ${spec.id}  ${spec.title}`;
}

/** The SUMBER line of an `apparatus: "figure"` SVG, with the PROVENANS part when the figure has marks (row 165P). */
export function figureSourceText(spec: Pick<StudioDiagramV1, "sources" | "source">, prov?: BandProvenance): string {
  const list = sourcesOf(spec);
  if (list.length) list[0] = stripSourceLead(list[0]);
  const provText = prov && prov.marks.length > 0 ? `    ${prov.label}  ${prov.marks.map((m) => `${MARKS[m.mark]} ${m.text}`).join(" · ")}` : "";
  return "SUMBER  " + list.join("; ") + provText;
}

/**
 * Row 55 (ST-5), moved here by row 69 so the estimate builds the same SUMBER line: the engine prints the label
 * "SUMBER" itself. When the author's first source text already starts with that word (SUMBER, Sumber, sumber,
 * Source; "Sources" too), strip the word and its separator so the label prints once; the rest stays verbatim. With a
 * colon or dash any case counts; without a separator only the all-capitals word does.
 */
/** @internal test seam */
export function stripSourceLead(text: string): string {
  const m = /^\s*(?:(?:sumber|sources?)\s*[:–—-]+\s*|(?:SUMBER|SOURCES?)(?=\s|$)\s*)/i.exec(text);
  if (!m) return text;
  const bare = !/[:–—-]/.test(m[0]);
  if (bare && !/^\s*(?:SUMBER|SOURCES?)/.test(m[0])) return text;
  return text.slice(m[0].length);
}

function sourcesOf(s: Pick<StudioDiagramV1, "sources" | "source">): string[] {
  if (Array.isArray(s.sources) && s.sources.length) return s.sources.map(String);
  const src: unknown = s.source;
  if (src === undefined || src === null) return [];
  return Array.isArray(src) ? src.map(String) : [String(src)];
}

/**
 * The key rows the sheet prints (row 124/45: `legendRows`, worded by `keyRowText`) as text-only entries; [] when the
 * SVG draws no key (D-288: the page prints it, or there is no row).
 */
function printedKeyEntries(spec: Pick<StudioDiagramV1, "legend"> & { nodes?: readonly object[] }, keyRowText?: (row: string) => string): KeyEntry[] {
  if (!drawsSvgKeyRow(spec)) return [];
  return legendRows(spec).map((row) => ({
    symbol: "",
    group: "symbols" as const,
    sample: { kind: "none" as const },
    label: keyRowText ? keyRowText(row) : row,
    labelSource: "author" as const,
    used: false,
  }));
}

/**
 * Swarm 1.3.7 row 96 (F3, C37; request line 81): the key entries the SVG draws, with their samples: the automatic key
 * (`autoKeyEntries`, row 70; the same entries and order as `legendRows`, so the label texts are the 1.3.6 rows), each
 * label worded by `keyRowText` as the text row is; [] when the SVG draws no key (D-288). Default of
 * `BandOptions.keyEntries`, so build and estimate reserve the same sampled key.
 */
/** @internal test seam */
export function sampledKeyEntries(
  spec: Pick<StudioDiagramV1, "legend"> & { nodes?: readonly object[]; edges?: readonly object[] },
  keyRowText?: (row: string) => string,
  lang?: "ID" | "EN",
): KeyEntry[] {
  if (!drawsSvgKeyRow(spec)) return [];
  return autoKeyEntries(spec, lang ? { lang } : {}).map((e) => (keyRowText ? { ...e, label: keyRowText(e.label) } : e));
}

/** Notice code (REPORT) of a figure whose key is printed without samples because the sampled key did not fit (C41). */
export const KEY_SAMPLE_TEXT_ONLY = "KEY_SAMPLE_TEXT_ONLY" as const;

/**
 * Swarm 1.3.7 IP-3a (decision C41; same principle as C21): key samples must not reduce 1.3.6 capacity. When the
 * reservation or the grow-or-refuse step refused a figure (`DATUM-33-pita`) whose automatic key carries samples, this
 * returns the same entries text-only (the 1.3.6 key text, packed as the 1.3.6 key line) for one more try; build/svg.ts
 * and core/estimate.ts both call it, so both reserve the same key. Undefined = no fallback: the caller fixed
 * `keyEntries`, the refusal is not a band refusal, it is the OQ-8 group cap (`entries`: a split, not a fit, question),
 * it concerns another band without the height reason, or the key has no sample. When the text key does not fit either,
 * the retry throws its own `DATUM-33-pita`.
 */
export function keySampleFallbackEntries(spec: StudioDiagramV1, o: BandOptions, err: unknown): KeyEntry[] | undefined {
  if (!keyFallbackApplies(o, err)) return undefined;
  const entries = sampledKeyEntries(spec, o.keyRowText, o.keyLang);
  if (!entries.some((e) => e.sample.kind !== "none")) return undefined;
  return entries.map((e) => (e.sample.kind === "none" ? e : { ...e, sample: { kind: "none" as const } }));
}

/** C41: the REPORT notice of a figure printed with the text-only key fallback (`keySampleFallbackEntries`). */
export function keySampleTextOnlyNote(err: DiagramOverCapacity): { checkId: typeof KEY_SAMPLE_TEXT_ONLY; status: "REPORT"; detail: string; suggest: string } {
  const d = err.details as { band?: string; reason?: string; measured?: number; limit?: number };
  return {
    checkId: KEY_SAMPLE_TEXT_ONLY,
    status: "REPORT",
    detail: `kunci dicetak tanpa contoh garis/kotak: dengan contoh, pita ${d.band ?? "kunci"} tidak muat (${d.reason ?? "?"}: ${d.measured ?? "?"} > ${d.limit ?? "?"}); teks kunci tetap utuh`,
    suggest: SUGGEST.key,
  };
}

/** The gate both key fallbacks share: a band refusal (not the OQ-8 group cap) of the key, or of any band for height. */
function keyFallbackApplies(o: BandOptions, err: unknown): err is DiagramOverCapacity {
  if (o.keyEntries !== undefined || !(err instanceof DiagramOverCapacity)) return false;
  const d = err.details as { checkId?: string; band?: string; reason?: string };
  if (d.checkId !== BAND_OVERFLOW_CHECK || d.reason === "entries") return false;
  return d.band === "key" || d.reason === "height";
}

/** Notice code (REPORT) of a figure whose automatic default key rows were left out so the 1.3.6 key fits (W3F-3). */
/** @internal test seam */
export const KEY_DEFAULT_ROWS_DROPPED = "KEY_DEFAULT_ROWS_DROPPED" as const;

/** The key rows 1.3.6 printed (`legendRows` 1.3.6: author rows plus library symbol rows), text-only. */
function legacyKeyEntries(entries: readonly KeyEntry[]): KeyEntry[] {
  return entries
    .filter((e) => e.labelSource === "author" || e.group === "symbols")
    .map((e) => (e.sample.kind === "none" ? e : { ...e, sample: { kind: "none" as const } }));
}

/**
 * Swarm 1.3.7 W3F-3 (decision C51, principle C21/C41: the automatic key must not reduce 1.3.6 capacity). The row 87
 * automatic key adds default rows (line, box and mark meanings the author did not label) that 1.3.6 never printed, and
 * each costs a whole lattice row: a figure that filled its height in 1.3.6 (e.g. a 10-row graph at 242.89 mm against
 * 247 mm) was refused `DATUM-33-pita` even with the text-only key. When the text-only fallback (`keySampleFallbackEntries`)
 * is refused too, or does not apply, this returns the 1.3.6 key for one last try: the author's rows and the library
 * symbol rows, text-only, without the default rows ([] = no key band when 1.3.6 printed none). Undefined = no fallback
 * (same gate as C41, or nothing would be left out). build/svg.ts and core/estimate.ts both call it, so estimate == build.
 */
export function keyLegacyFallbackEntries(spec: StudioDiagramV1, o: BandOptions, err: unknown): KeyEntry[] | undefined {
  if (!keyFallbackApplies(o, err)) return undefined;
  const entries = sampledKeyEntries(spec, o.keyRowText, o.keyLang);
  const kept = legacyKeyEntries(entries);
  return kept.length < entries.length ? kept : undefined;
}

/** W3F-3: the REPORT notice of a figure printed with the 1.3.6 key (`keyLegacyFallbackEntries`), naming the rows left out. */
export function keyDefaultRowsDroppedNote(
  spec: StudioDiagramV1,
  o: BandOptions,
  err: DiagramOverCapacity,
): { checkId: typeof KEY_DEFAULT_ROWS_DROPPED; status: "REPORT"; detail: string; suggest: string } {
  const d = err.details as { reason?: string; measured?: number; limit?: number };
  const entries = sampledKeyEntries(spec, o.keyRowText, o.keyLang);
  const kept = new Set(legacyKeyEntries(entries).map((e) => e.label));
  const left = entries.filter((e) => !kept.has(e.label)).map((e) => e.label);
  return {
    checkId: KEY_DEFAULT_ROWS_DROPPED,
    status: "REPORT",
    detail: `baris kunci otomatis tidak dicetak, makna yang hilang: ${left.join(", ")}; dengan baris itu gambar tidak muat (${d.reason ?? "?"}: ${d.measured ?? "?"} > ${d.limit ?? "?"}); baris kunci penulis dan simbol tetap utuh (kapasitas 1.3.6)`,
    // W3F-5 (owner decision U9): the agent must decide; the drop is not accepted by default.
    suggest:
      `putuskan langkah berikut: bila makna ${left.join(", ")} penting bagi pembaca, gambar ulang dengan salah satu: ` +
      "(1) tulis entri legend[] {symbol, label} untuk makna itu, (2) perpendek label, " +
      "(3) pecah gambar menjadi ikhtisar + rinci, (4) pakai lembar lebar 166 mm; " +
      "bila memang tidak penting, tulis alasannya di catatan baris",
  };
}

/**
 * Row 54 (ST-5) note lines, moved here by row 69 so build and estimate count the same lines: one row `LABEL  text`
 * per non-blank `notes[]` entry, wrapped to the sheet width when wider (continuation lines carry no label); when the
 * wrap would lose a character or a word cannot break, the entry stays one line (1.3.6 behaviour kept).
 */
export function noteBandLines(s: Pick<StudioDiagramV1, "notes">, W: number, label: string): Array<{ text: string; note: number }> {
  const out: Array<{ text: string; note: number }> = [];
  const pt = role("source_line").size;
  const maxW = W - 0.5 - measure(" ", pt); // the label keeps its two spaces; the wrap counts one
  (s.notes ?? []).forEach((entry, i) => {
    if (typeof entry !== "string" || entry.trim() === "") return;
    const one = `${label}  ${entry}`;
    let lines = [one];
    if (measure(one, pt) > W - 0.5) {
      const r = wrap(`${label} ${entry}`, maxW, NOTE_MAX_LINES, { pt });
      const head = `${label} `;
      if (r.lines.length > 1 && r.lines[0].startsWith(head) && squash(r.lines.join("")) === squash(one)) {
        lines = [`${label}  ${r.lines[0].slice(head.length)}`, ...r.lines.slice(1)];
      }
    }
    for (const text of lines) out.push({ text, note: i + 1 });
  });
  return out;
}

function squash(t: string): string {
  return t.replace(/\s+/g, "");
}

function plan(kind: BandKind, texts: string[], escape: BandEscape[], extra: Partial<BandPlan> = {}): BandPlan {
  return { kind, lines: texts.length, heightMm: texts.length * LATTICE_Y, texts, escape, ...extra };
}

function grown(escape: BandEscape[], lines: number): BandEscape[] {
  return lines > 1 ? [...escape, "grow"] : escape;
}

function notesBand(s: Pick<StudioDiagramV1, "notes">, W: number, label: string): BandPlan | undefined {
  const lines = noteBandLines(s, W, label);
  if (!lines.length) return undefined;
  const wrapped = new Set(lines.map((l) => l.note)).size < lines.length;
  return plan("notes", lines.map((l) => l.text), grown(wrapped ? ["pack", "wrap"] : ["pack"], lines.length), { noteOf: lines.map((l) => l.note) });
}

/**
 * Title and source: one line; a line wider than the sheet wraps to at most `maxLines` lines, else it is refused
 * (`lines`, or `word` when one word is wider than the sheet). W3F-4 (C57, owner decision U5 "wrap, then grow, then
 * refuse; never cut"; finding F102-2; controller ruling W3F4-1 for the source) wraps in every render, fit pass or not.
 * Before, the wrap ran only in the fit pass (as `footLines`, build/footwrap.ts): a fit pass that was refused
 * (DATUM-33-pita) left build/autofit.ts with the first render, whose one-line title or SUMBER ran past the sheet edge
 * and was clipped by the viewBox (only GEOM_TEXT_OUTSIDE). Now the first render already carries the wrapped lines, so
 * the figure either grows to hold them or is refused (`assertBandsFit`, reason height). A line that fits is unchanged.
 */
function textBand(kind: "title" | "source", text: string, roleName: "caption" | "source_line", W: number, maxLines: number, family: string): BandPlan {
  const pt = role(roleName).size;
  const maxW = W - 0.5;
  if (measure(text, pt) <= maxW) return plan(kind, [text], ["pack"]);
  const tried: BandEscape[] = ["pack", "wrap", "grow", "refuse"];
  const wide = text.split(/\s+/).find((w) => measure(w, pt) > maxW + 1e-9);
  if (wide !== undefined) {
    const measured = Math.round(measure(wide, pt) * 10) / 10;
    throw bandRefusal({ band: kind, reason: "word", quantity: `kata terlebar ${kind}`, unit: "mm", limit: Math.round(maxW * 10) / 10, measured, escape: tried, suggestion: SUGGEST[kind] }, family);
  }
  const r = wrap(text, maxW, maxLines, { pt });
  if (!r.fits) {
    const need = wrap(text, maxW, NEED_MAX_LINES, { pt }).lines.length;
    throw bandRefusal({ band: kind, reason: "lines", quantity: `baris ${kind}`, unit: "baris", limit: maxLines, measured: need, escape: tried, suggestion: SUGGEST[kind] }, family);
  }
  if (squash(r.lines.join("")) !== squash(text)) {
    throw new DiagramDefect(`U5-bands-text: pita ${kind} kehilangan teks saat dibungkus (cacat mesin)`, { checkId: "U5-bands-text" });
  }
  return plan(kind, r.lines, grown(["pack", "wrap"], r.lines.length));
}

/**
 * The key band (spec F 2.5): pack, columns (largest c from min(N, 6) to 2 where every entry plus the entry gap fits
 * its column), wrap (one entry per row, a label wider than its cell wraps inside the cell), grow, refuse. A key made of
 * text-only entries packs exactly as the 1.3.6 single key line (`label  row · row`), so its text stays byte-identical.
 */
function keyBand(entries: readonly KeyEntry[], label: string, W: number, family: string): BandPlan | undefined {
  if (!entries.length) return undefined;
  const group = keyGroupRefusal(entries);
  if (group) throw bandRefusal(group, family);
  const r = role("table_header");
  const pt = r.size;
  const font = { bold: (r.weight ?? 400) >= 600, trackMm: pt2mm(pt) * TRACK.micro_label_wider, caps: false };
  const mw = (t: string): number => measure(t, pt, "struct", font);
  const head = `${label}  `;
  const x0 = mw(head);
  const maxW = W - 0.5;
  const sampleW = (e: KeyEntry): number => (e.sample.kind === "none" ? 0 : KEY_SAMPLE_MM + KEY_SAMPLE_GAP_MM);
  const widths = entries.map((e) => sampleW(e) + mw(e.label));
  const labels = entries.map((e) => e.label);
  const textOnly = entries.every((e) => e.sample.kind === "none");
  const one = head + labels.join(KEY_ROW_SEP);

  // 1. pack
  const packs = textOnly ? mw(one) <= maxW : x0 + widths.reduce((a, b) => a + b, 0) + (entries.length - 1) * KEY_ENTRY_GAP_MM <= maxW;
  if (packs) {
    const cells = entries.map((entry, i) => ({
      entry,
      col: i,
      row: 0,
      xMm: textOnly ? (i === 0 ? x0 : mw(head + labels.slice(0, i).join(KEY_ROW_SEP) + KEY_ROW_SEP)) : x0 + widths.slice(0, i).reduce((a, b) => a + b + KEY_ENTRY_GAP_MM, 0),
      lines: [entry.label],
    }));
    return plan("key", [one], ["pack"], { cells, columns: 0 });
  }

  // 3. wrap (computed first so that columns are only taken when they cost no extra line): entries flow left to right
  // under the first entry (hanging at x0), a line breaks between entries, and a label wider than the line wraps inside
  // it, every word kept. Decision C69-1 (row 69 note): one entry per row, the literal reading of spec F 2.5 step 3,
  // doubled the key of real round-2 figures (6 rows at 128 mm: 3 lines in 1.3.6, 6 lines) and refused one of them.
  const gap = textOnly ? mw(KEY_ROW_SEP) : KEY_ENTRY_GAP_MM;
  const tried: BandEscape[] = entries.length >= 2 ? ["pack", "columns", "wrap"] : ["pack", "wrap"];
  const flow: KeyCell[] = [];
  let row = 0;
  let x = x0;
  let col = 0;
  for (const [i, entry] of entries.entries()) {
    if (x > x0 && x + gap + widths[i] <= maxW + 1e-9) {
      flow.push({ entry, col, row, xMm: x + gap, lines: [entry.label] });
      x += gap + widths[i];
      col += 1;
      continue;
    }
    if (x > x0) row += 1;
    const lines = widths[i] <= maxW - x0 + 1e-9 ? [entry.label] : wrapKeyLabel(entry.label, maxW - x0 - sampleW(entry), pt, font, tried, family);
    flow.push({ entry, col: 0, row, xMm: x0, lines });
    row += lines.length - 1;
    x = lines.length > 1 ? maxW + 1 : x0 + widths[i]; // after a wrapped entry the next one starts a new line
    col = 1;
  }
  const flowLines = row + 1;

  // 2. columns: the largest c (6..2) whose column pitch holds every entry plus the entry gap (c - 1 gaps, so the last
  // column ends at the right edge), taken when it needs no more lines than the flowed wrap.
  for (let c = Math.min(entries.length, 6); c >= 2; c--) {
    const cw = (maxW - x0 + KEY_ENTRY_GAP_MM) / c;
    if (!widths.every((w) => w + KEY_ENTRY_GAP_MM <= cw + 1e-9)) continue;
    const rows = Math.ceil(entries.length / c);
    if (rows > flowLines) break;
    const escape = grown(["pack", "columns"], rows);
    if (rows > KEY_MAX_LINES) throw keyLinesRefusal(rows, escape, family);
    const cells = entries.map((entry, i) => ({ entry, col: i % c, row: Math.floor(i / c), xMm: x0 + (i % c) * cw, lines: [entry.label] }));
    const texts = Array.from({ length: rows }, (_, r) => (r === 0 ? head : "") + labels.slice(r * c, r * c + c).join(KEY_ROW_SEP));
    return plan("key", texts, escape, { cells, columns: c });
  }

  if (flowLines > KEY_MAX_LINES) throw keyLinesRefusal(flowLines, grown(tried, flowLines), family);
  const texts = Array.from({ length: flowLines }, (_, r) =>
    flow.flatMap((c) => (c.row === r ? [c.lines[0]] : r > c.row && r < c.row + c.lines.length ? [c.lines[r - c.row]] : [])).join(KEY_ROW_SEP),
  ).map((t, r) => (r === 0 ? head + t : t));
  return plan("key", texts, grown(tried, flowLines), { cells: flow, columns: 1 });
}

function wrapKeyLabel(label: string, avail: number, pt: number, font: { bold: boolean; trackMm: number; caps: boolean }, tried: BandEscape[], family: string): string[] {
  const mw = (t: string): number => measure(t, pt, "struct", font);
  const wide = label.split(/\s+/).find((w) => mw(w) > avail + 1e-9);
  if (wide !== undefined) {
    throw bandRefusal(
      {
        band: "key",
        reason: "word",
        quantity: "kata terlebar label kunci",
        unit: "mm",
        limit: Math.round(avail * 10) / 10,
        measured: Math.round(mw(wide) * 10) / 10,
        escape: [...tried, "refuse"],
        suggestion: SUGGEST.key,
      },
      family,
    );
  }
  const w = wrap(label, avail, NEED_MAX_LINES, { pt, face: "struct", ...font });
  if (squash(w.lines.join("")) !== squash(label)) {
    throw new DiagramDefect("U5-bands-text: label kunci kehilangan teks saat dibungkus (cacat mesin)", { checkId: "U5-bands-text" });
  }
  return w.lines;
}

function keyLinesRefusal(lines: number, escape: BandEscape[], family: string): DiagramOverCapacity {
  return bandRefusal(
    { band: "key", reason: "lines", quantity: "baris kunci", unit: "baris", limit: KEY_MAX_LINES, measured: lines, escape: [...escape, "refuse"], suggestion: SUGGEST.key },
    family,
  );
}

/** `FIGURE_OVER_CAPACITY` / `DATUM-33-pita` with the RC-18 details (spec F 2.6 message). */
function bandRefusal(d: BandRefusalDetails, family: string, furnitureMm?: number): DiagramOverCapacity {
  const base = `${BAND_OVERFLOW_CHECK}: pita ${d.band} tidak muat (${d.reason}: ${d.measured} > ${d.limit}); sudah dicoba ${d.escape.join(", ")}; saran: ${d.suggestion} (P8)`;
  const details = { ...d, checkId: BAND_OVERFLOW_CHECK, family, ...(furnitureMm !== undefined ? { furnitureMm } : {}) };
  return new DiagramOverCapacity(base, details);
}
