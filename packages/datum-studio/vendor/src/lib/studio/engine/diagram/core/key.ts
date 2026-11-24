/**
 * Swarm 1.3.7 row 70 (spec F section 3, F1; owner decision U5; reconciliation register "Auto key"): the automatic
 * key of a figure. `autoKeyEntries(spec)` reads the spec ONLY (edge kinds, node classes, node symbols, printed
 * provenance marks and `legend[]`), so the key is fully known before placement and the band contract (row 69,
 * `core/bands.ts`) can reserve it before any node is placed.
 *
 * Pure and deterministic: no I/O, no clock, no layout. Wiring into `core/sheet.ts` (`legendRows` becomes a thin
 * wrapper) is row 87; the SVG/HTML samples are rows 84/96; lint DATUM-40 is row 89; the band refusal itself
 * (`FIGURE_OVER_CAPACITY` / `DATUM-33-pita`) is thrown by row 69 from `keyGroupRefusal` (OQ-8: refuse).
 *
 * Rules (spec F 3.2 - 3.4):
 * - Detected meanings, printed in this order: lines (data, control, sync, accent, alert, verify), boxes
 *   (accent-box, secondary, external), symbols (node order), marks (PEMASOK, PUSTAKA in node order).
 * - A key is printed when there are two or more meanings, OR `legend[]` is non-empty, OR a node symbol or a printed
 *   mark is used. Otherwise the result is [] (one meaning reads by direct label; 1.3.6 drew no key).
 * - Merge with `legend[]`: an object `{symbol,label}` naming a detected meaning gives it the author label; a legacy
 *   string naming a detected meaning by word gives it the whole string; an object naming a known meaning the figure
 *   does not use is printed text-only with `used: false`; an object with an unknown symbol is printed with sample
 *   `none`; then unmatched legacy strings, in the author's order. Nothing is dropped; identical repeats collapse.
 */
import type { DiagramEdgeKind, StudioDiagramV1 } from "../../../contract";
import { isPrintedMark } from "../../../contract/enums";
import { symbolLegendName } from "../../symbols/sheet-fit";
import { type BandRefusalDetails, BAND_OVERFLOW_CHECK, KEY_GROUP_MAX } from "./bands";
import { MARKS } from "./tokens";

/** Key groups (GD-02-12: at most `KEY_GROUP_MAX` distinct symbols per group). */
type KeyGroup = "lines" | "boxes" | "symbols" | "marks";

/** What is drawn left of the label. `none` = text-only entry (legacy string row, unknown or unused symbol). */
export type KeySample =
  | { kind: "line"; edgeKind: DiagramEdgeKind }
  | { kind: "box"; style: "accent" | "secondary" | "external" }
  | { kind: "glyph"; symbol: string }
  | { kind: "none" };

/**
 * One printed key entry. `symbol` = the meaning id (`data`, `accent-box`, `iec:battery`, `PEMASOK`), the author's
 * symbol for an unknown object entry, or "" for a legacy string row that named no detected meaning.
 * `used` = the meaning is drawn in this figure.
 */
export interface KeyEntry {
  symbol: string;
  group: KeyGroup;
  sample: KeySample;
  label: string;
  labelSource: "author" | "default";
  used: boolean;
}

/** Line meanings in printed order (spec F 3.4: data, control, sync, accent, alert, verify). */
/** @internal test seam */
export const KEY_LINE_ORDER: readonly DiagramEdgeKind[] = Object.freeze(["data", "control", "sync", "accent", "alert", "verify"] as const);

/** Box meanings in printed order. */
const KEY_BOX_ORDER = Object.freeze(["accent-box", "secondary", "external"] as const);
type BoxSymbol = (typeof KEY_BOX_ORDER)[number];
const BOX_STYLE: Readonly<Record<BoxSymbol, "accent" | "secondary" | "external">> = {
  "accent-box": "accent",
  secondary: "secondary",
  external: "external",
};

/** Default labels for a detected meaning the author did not label (spec F 3.4 rule 5). */
/** @internal test seam */
export const DEFAULT_KEY_LABEL: Readonly<Record<"ID" | "EN", Readonly<Record<string, string>>>> = Object.freeze({
  ID: Object.freeze({
    data: "aliran data",
    control: "kendali",
    sync: "sinkronisasi",
    accent: "jalur utama",
    alert: "peringatan",
    verify: "verifikasi",
    "accent-box": "subjek utama",
    secondary: "sekunder",
    external: "di luar lingkup",
  }),
  EN: Object.freeze({
    data: "data flow",
    control: "control",
    sync: "synchronisation",
    accent: "main path",
    alert: "alert",
    verify: "verification",
    "accent-box": "main subject",
    secondary: "secondary",
    external: "out of scope",
  }),
});

export interface AutoKeyOptions {
  /** Language of the default labels; absent = "ID" (the house language). */
  lang?: "ID" | "EN";
}

/** Read-only view of the spec fields the key reads (the spec may be unvalidated: every field is read defensively). */
type KeySpec = Pick<StudioDiagramV1, "legend"> & { nodes?: readonly object[]; edges?: readonly object[] };

/**
 * Node symbol id, trimmed and lower-cased. Same rule as `nodeSymbolId` in core/sheet.ts:333; kept local so this
 * module does not import sheet.ts (row 87 makes sheet.ts import this module).
 */
function symbolOf(n: object): string | undefined {
  const v = (n as { symbol?: unknown }).symbol;
  return typeof v === "string" && v.trim() !== "" ? v.trim().toLowerCase() : undefined;
}

function symbolLabel(id: string, lang: "ID" | "EN"): string | undefined {
  const info = symbolLegendName(id);
  if (!info) return undefined;
  if (info.house) return lang === "EN" ? `${id} = ${info.name}, not a standard symbol` : `${id} = ${info.name}, bukan simbol standar`;
  return `${id} = ${info.name} (${info.standard})`;
}

const EDGE_KIND_SET: ReadonlySet<string> = new Set(KEY_LINE_ORDER);

/**
 * True when `symbol` names a meaning the key can draw a sample for: an edge kind, a box class, a printed mark or a
 * registered library symbol. Used by DATUM-40 (row 89) to tell "listed but unused" from "no sample exists".
 */
export function isKnownKeySymbol(symbol: string): boolean {
  const s = symbol.trim();
  if (EDGE_KIND_SET.has(s.toLowerCase())) return true;
  if ((KEY_BOX_ORDER as readonly string[]).includes(s.toLowerCase())) return true;
  if (isPrintedMark(s.toUpperCase())) return true;
  return symbolLegendName(s.toLowerCase()) !== null;
}

/** Canonical form of a meaning id: marks upper-case, everything else lower-case. */
function canonicalSymbol(symbol: string): string {
  const s = symbol.trim();
  return isPrintedMark(s.toUpperCase()) ? s.toUpperCase() : s.toLowerCase();
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Spec F 3.4 rule 2: whole-word, case-insensitive match (tighter than the 1.3.6 `includes`). */
function namesMeaning(row: string, symbol: string): boolean {
  return new RegExp(`(^|[^\\w-])${escapeRegExp(symbol)}([^\\w-]|$)`, "i").test(row);
}

/**
 * Swarm 1.3.7 IP-3a (decision C38, request row 87 -> row 70): line-pattern words that also name a line meaning in a
 * legacy row, beside the kind id word, so an authored prose row ("garis utuh: video", "dashed validasi") labels its
 * meaning and the default is not printed beside it. ID words as the house key prints them (`KEY_EDGE_KIND_TEXT_ID`,
 * front/texts.ts: PENUH, PUTUS-PUTUS, TITIK-TITIK, PENUH TEBAL, PUTUS PANJANG, TITIK-GARIS) plus the short forms authors
 * write (utuh, putus, titik, aksen, amber, tebal); EN: solid, dashed, dotted, thick, long-dash, dash-dot. Matched whole
 * word, case-insensitive; when several kinds match one row the longest word wins ("putus panjang" is alert, not control).
 */
const KEY_LINE_PATTERN_WORDS: Readonly<Record<DiagramEdgeKind, readonly string[]>> = Object.freeze({
  data: Object.freeze(["utuh", "penuh", "garis utuh", "garis penuh", "solid"]),
  control: Object.freeze(["putus", "putus-putus", "garis putus", "garis putus-putus", "dashed"]),
  sync: Object.freeze(["titik", "titik-titik", "garis titik", "garis titik-titik", "dotted"]),
  accent: Object.freeze(["aksen", "amber", "tebal", "penuh tebal", "garis tebal", "garis penuh tebal", "thick"]),
  alert: Object.freeze(["putus panjang", "garis putus panjang", "long-dash", "long dash"]),
  verify: Object.freeze(["titik-garis", "garis titik-garis", "dash-dot"]),
} as Record<DiagramEdgeKind, readonly string[]>);

/** C38: length of the longest pattern word of `m` the row names (0 = none; only line meanings have pattern words). */
function patternMatchLength(row: string, m: Meaning): number {
  if (m.group !== "lines") return 0;
  const words = KEY_LINE_PATTERN_WORDS[m.symbol as DiagramEdgeKind] ?? [];
  return words.reduce((best, w) => (w.length > best && namesMeaning(row, w) ? w.length : best), 0);
}

interface Meaning {
  symbol: string;
  group: KeyGroup;
  sample: KeySample;
  defaultLabel: string;
  /** Extra text that also names this meaning in a legacy row (the printed mark glyph, as DATUM-34 accepts). */
  alias?: string;
}

function knownMeaning(symbol: string, lang: "ID" | "EN"): Meaning | undefined {
  const lc = symbol.toLowerCase();
  if (EDGE_KIND_SET.has(lc)) {
    return { symbol: lc, group: "lines", sample: { kind: "line", edgeKind: lc as DiagramEdgeKind }, defaultLabel: DEFAULT_KEY_LABEL[lang][lc] };
  }
  if ((KEY_BOX_ORDER as readonly string[]).includes(lc)) {
    const b = lc as BoxSymbol;
    return { symbol: b, group: "boxes", sample: { kind: "box", style: BOX_STYLE[b] }, defaultLabel: DEFAULT_KEY_LABEL[lang][b] };
  }
  const up = symbol.toUpperCase();
  if (isPrintedMark(up)) return { symbol: up, group: "marks", sample: { kind: "glyph", symbol: MARKS[up] }, defaultLabel: up, alias: MARKS[up] };
  const label = symbolLabel(lc, lang);
  if (label !== undefined) return { symbol: lc, group: "symbols", sample: { kind: "glyph", symbol: lc }, defaultLabel: label };
  return undefined;
}

/** Meanings the figure draws, in printed order (spec F 3.2). */
function detectMeanings(spec: KeySpec, lang: "ID" | "EN"): { meanings: Meaning[]; needsKey: boolean } {
  const isObj = (x: unknown): x is object => x !== null && typeof x === "object";
  const edges = Array.isArray(spec.edges) ? spec.edges.filter(isObj) : [];
  const nodes = Array.isArray(spec.nodes) ? spec.nodes.filter(isObj) : [];
  const kinds = new Set<string>();
  for (const e of edges) {
    const k = (e as { kind?: unknown }).kind;
    if (typeof k === "string" && EDGE_KIND_SET.has(k)) kinds.add(k);
  }
  const boxes = new Set<BoxSymbol>();
  const symbols: string[] = [];
  const marks: string[] = [];
  for (const n of nodes) {
    const nd = n as { class?: unknown; external?: unknown; shape?: unknown; mark?: unknown };
    const c = (nd.class !== null && typeof nd.class === "object" ? nd.class : {}) as { accent?: unknown; secondary?: unknown; external?: unknown };
    if (c.accent === true) boxes.add("accent-box");
    if (c.secondary === true) boxes.add("secondary");
    // Same reading as nodeStrokeToken (core/sheet.ts:513-517): the node-level `external` wins over `class.external`.
    const external = typeof nd.external === "boolean" ? nd.external : c.external === true;
    if (external || nd.shape === "shadowed") boxes.add("external");
    const id = symbolOf(n);
    if (id && !symbols.includes(id) && symbolLegendName(id)) symbols.push(id); // unknown id: refused by the build
    if (isPrintedMark(nd.mark) && !marks.includes(nd.mark)) marks.push(nd.mark);
  }
  const meanings: Meaning[] = [];
  for (const k of KEY_LINE_ORDER) if (kinds.has(k)) meanings.push(knownMeaning(k, lang)!);
  for (const b of KEY_BOX_ORDER) if (boxes.has(b)) meanings.push(knownMeaning(b, lang)!);
  for (const s of symbols) meanings.push(knownMeaning(s, lang)!);
  for (const m of marks) meanings.push(knownMeaning(m, lang)!);
  return { meanings, needsKey: meanings.length >= 2 || symbols.length > 0 || marks.length > 0 };
}

/**
 * The printed key entries of a figure (spec F 3). [] when the figure prints no key (spec F 3.3).
 * Labels are the author's or the defaults; ID wording of the key label itself (`keyRowText`) is applied by the
 * caller, not here.
 */
export function autoKeyEntries(spec: KeySpec, opts: AutoKeyOptions = {}): KeyEntry[] {
  const lang = opts.lang === "EN" ? "EN" : "ID";
  const legend: readonly unknown[] = Array.isArray(spec.legend) ? spec.legend : [];
  const { meanings, needsKey } = detectMeanings(spec, lang);
  if (!needsKey && legend.length === 0) return [];

  const authored = new Map<string, string>(); // meaning symbol -> author label
  const extraObjects: KeyEntry[] = [];
  const looseRows: string[] = [];
  const seenObjects = new Set<string>();
  const seenRows = new Set<string>();
  const detected = new Map(meanings.map((m) => [m.symbol, m]));

  // Object entries first (rules 1, 3, 4), so an explicit `{symbol,label}` wins over a legacy row naming the same meaning.
  for (const item of legend) {
    if (item === null || typeof item !== "object") continue;
    const { symbol, label } = item as { symbol?: unknown; label?: unknown };
    if (typeof symbol !== "string" || typeof label !== "string" || symbol.trim() === "") continue;
    const key = `${canonicalSymbol(symbol)}\u0000${label}`;
    if (seenObjects.has(key)) continue; // identical repeat
    seenObjects.add(key);
    const sym = canonicalSymbol(symbol);
    if (detected.has(sym) && !authored.has(sym)) {
      authored.set(sym, label);
      continue;
    }
    const known = knownMeaning(sym, lang);
    if (known) {
      // Rule 3 (known but not drawn) or a second label for a meaning already labelled: text-only, nothing dropped.
      extraObjects.push({ symbol: known.symbol, group: known.group, sample: { kind: "none" }, label, labelSource: "author", used: detected.has(known.symbol) });
    } else {
      // Rule 4: unknown symbol (corpus: future, hidden, tentative, rp_cp, rp_up), printed as written.
      extraObjects.push({ symbol: symbol.trim(), group: "symbols", sample: { kind: "none" }, label, labelSource: "author", used: false });
    }
  }

  // Legacy string rows (rule 2): the first detected, still unlabelled meaning the row names takes the whole string.
  for (const item of legend) {
    if (typeof item !== "string") continue;
    if (seenRows.has(item)) continue; // identical repeat
    seenRows.add(item);
    const open = meanings.filter((x) => !authored.has(x.symbol));
    // C38: the kind id word (or mark glyph) first, as before; else the line meaning whose pattern word the row names
    // (longest word wins, then printed order).
    const m =
      open.find((x) => namesMeaning(item, x.symbol) || (x.alias !== undefined && item.includes(x.alias))) ??
      open.reduce<{ m?: Meaning; n: number }>((best, x) => {
        const n = patternMatchLength(item, x);
        return n > best.n ? { m: x, n } : best;
      }, { n: 0 }).m;
    if (m) authored.set(m.symbol, item);
    else looseRows.push(item);
  }

  const out: KeyEntry[] = meanings.map((m) => {
    const author = authored.get(m.symbol);
    return {
      symbol: m.symbol,
      group: m.group,
      sample: m.sample,
      label: author ?? m.defaultLabel,
      labelSource: author !== undefined ? "author" : "default",
      used: true,
    };
  });
  out.push(...extraObjects);
  for (const row of looseRows) out.push({ symbol: "", group: "symbols", sample: { kind: "none" }, label: row, labelSource: "author", used: false });
  return out;
}

/**
 * OQ-8 (default accepted, U1-U7): a key group with more than `KEY_GROUP_MAX` (7) distinct drawn symbols refuses the
 * figure (split it), GD-02-12. Only entries with a sample count (a text-only row draws no symbol), so a 1.3.6 figure
 * with a long text legend is not newly refused. Returns the `DATUM-33-pita` details of the first group over the
 * limit, or null. Row 69 throws it as `FIGURE_OVER_CAPACITY` (checkId `BAND_OVERFLOW_CHECK`).
 */
export function keyGroupRefusal(entries: readonly KeyEntry[]): (BandRefusalDetails & { checkId: typeof BAND_OVERFLOW_CHECK; group: KeyGroup }) | null {
  const counts = new Map<KeyGroup, number>();
  for (const e of entries) if (e.sample.kind !== "none") counts.set(e.group, (counts.get(e.group) ?? 0) + 1);
  for (const group of ["lines", "boxes", "symbols", "marks"] as const) {
    const n = counts.get(group) ?? 0;
    if (n > KEY_GROUP_MAX) {
      return {
        checkId: BAND_OVERFLOW_CHECK,
        group,
        band: "key",
        reason: "entries",
        quantity: `entri kunci grup ${group}`,
        unit: "entri",
        limit: KEY_GROUP_MAX,
        measured: n,
        escape: ["refuse"],
        suggestion: `pecah gambar: grup kunci ${group} memuat ${n} simbol, maksimum ${KEY_GROUP_MAX} (GD-02-12)`,
      };
    }
  }
  return null;
}
