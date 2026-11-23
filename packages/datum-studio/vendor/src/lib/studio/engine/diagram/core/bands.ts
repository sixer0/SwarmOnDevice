/**
 * Swarm 1.3.7 row 32 (owner decision U5; spec F section 2, reconciliation 1.6 and RC-18): the reserved-band
 * contract of a figure. Title, notes, key and source each get their own band, reserved before nodes and edges
 * are placed and never drawn over the drawing. A band that does not fit escapes in one fixed order (pack,
 * columns, wrap, grow) and is otherwise refused with `FIGURE_OVER_CAPACITY` / checkId `DATUM-33-pita`.
 *
 * This module holds the TYPES AND CONSTANTS ONLY. The logic (`reserveBands`, `assertBandsFit`,
 * `assertBandsClear`), the plan and cell shapes that depend on the key entries, and the wiring into the build
 * and the estimate land in row 69 (with row 70 for the key entries). Nothing here is read by the layout yet.
 */

/** Band kinds. Draw order in the figure: title, drawing, notes, key, source (the drawing is not a band). */
export type BandKind = "title" | "notes" | "key" | "source";

/** The bands in draw order (the drawing sits between `title` and `notes`). */
export const BAND_ORDER: readonly BandKind[] = Object.freeze(["title", "notes", "key", "source"] as const);

/**
 * Escape steps, in the only order they may be taken (U5): one packed line, more columns (key only), word wrap
 * into more rows, grow the figure height, refuse. Nothing is ever cut or dropped.
 */
export type BandEscape = "pack" | "columns" | "wrap" | "grow" | "refuse";

/** The full escape order (the key band). */
export const BAND_ESCAPE_ORDER: readonly BandEscape[] = Object.freeze(["pack", "columns", "wrap", "grow", "refuse"] as const);

/** Escape order per band: title, notes and source skip `columns` (RC-18; spec F 2.5 last paragraph). */
export const BAND_ESCAPES: Readonly<Record<BandKind, readonly BandEscape[]>> = Object.freeze({
  title: Object.freeze(["pack", "wrap", "grow", "refuse"] as const),
  notes: Object.freeze(["pack", "wrap", "grow", "refuse"] as const),
  key: BAND_ESCAPE_ORDER,
  source: Object.freeze(["pack", "wrap", "grow", "refuse"] as const),
});

/** checkId of a band refusal (wire code stays `FIGURE_OVER_CAPACITY`, HTTP 422; no new enum member). */
export const BAND_OVERFLOW_CHECK = "DATUM-33-pita" as const;

/** Why a band was refused (RC-18: `details.reason`). */
export type BandRefusalReason = "entries" | "lines" | "word" | "height";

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
export const TITLE_MAX_LINES = 4;
/** Key band line ceiling (guard against an unreadable key). */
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
