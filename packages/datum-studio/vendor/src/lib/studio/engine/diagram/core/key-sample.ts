/**
 * Swarm 1.3.7 row 123-C (senior finding SR-4, decision C69; spec F 5, U5): the ONE paint of a key sample, format
 * neutral. The SVG key (build/svg.ts `keySampleSvg`, row 96), the HTML key (html/tables/apparatus.ts `keySampleMarkup`,
 * row 84) and the DOCX key picture (docx/figures/figure.ts `samplePaints`, row 85) all read their numbers, colour tokens,
 * dash phase, hatch angle and glyph size from `keySamplePaint`, and keep only their own markup, number formatting and
 * placement. A sample is drawn as the connector or node the drawing prints, so DATUM-25 counts no new colour.
 */
import { symbolBody } from "../../symbols";
import { KEY_SAMPLE_MM } from "./bands";
import type { KeySample } from "./key";
import { ACCENT_NODE_STROKE_MM, MARK_COLOUR_TOKENS, edgeDash, edgeStrokeWidth } from "./svg";
import { EDGE_KINDS, MARKS, STROKE_PRIMARY, pt2mm, role } from "./tokens";

/** Height (mm) of one key sample; the width is `KEY_SAMPLE_MM` (spec F 5: 6.0 x 3.0 mm, corpus 6 x 3 mm). */
export const KEY_SAMPLE_H_MM = 3.0;
/** Corpus 12.3: a line sample lies 0.70 mm above the label baseline (label y 221.44, line y 220.74). */
export const KEY_SAMPLE_LINE_RISE_MM = 0.7;

type BoxStyle = "accent" | "secondary" | "external";
/** Box stroke token per node style, as `nodeStrokeToken` (core/sheet.ts) draws those nodes. */
const KEY_BOX_TOKEN: Readonly<Record<BoxStyle, string>> = { accent: "signal", secondary: "ink700", external: "ink400" };
/**
 * Hatch angle per node style (row 165C vector hatch, `hatchLinesSvg`); null = no hatch. Row FX-5 (C75, F119-2): the
 * accent ("subjek utama") sample is an outline with no hatch, as `nodeHatchAngle` now draws the accent node.
 */
const KEY_BOX_HATCH: Readonly<Record<BoxStyle, 45 | 135 | null>> = { accent: null, secondary: 135, external: null };
/** Row FX-5: outline weight per node style, as `nodeOutlineStrokeMm` draws those nodes. */
const KEY_BOX_STROKE_MM: Readonly<Record<BoxStyle, number>> = { accent: ACCENT_NODE_STROKE_MM, secondary: STROKE_PRIMARY, external: STROKE_PRIMARY };

/** The paint of one sample: sizes in mm, colours as diagram tokens (each renderer resolves and formats them). */
export type KeySamplePaint =
  | {
      kind: "line";
      widthMm: number;
      heightMm: number;
      /** The connector dash array attribute (`edgeDash`), null = solid. */
      dash: string | null;
      /** The dash array as numbers (mm) and its period; [] and 0 for a solid line. */
      pattern: number[];
      periodMm: number;
      /**
       * Row 85 / C29: the pattern is centred on the sample, phase `d0 - (W - (period - d0)) / 2`, so the 7.1 mm dashes of
       * alert and verify still show a gap. `phaseMm` is that value as computed; `dashOffsetMm` is it normalised to
       * [0, period) for `stroke-dashoffset`. 0 for a solid line.
       */
      phaseMm: number;
      dashOffsetMm: number;
      colourToken: string;
      strokeWidthMm: number;
    }
  | {
      kind: "box";
      widthMm: number;
      heightMm: number;
      /** Undefined only for a malformed style (no such node style). */
      strokeToken: string | undefined;
      hatchAngle: 45 | 135 | null | undefined;
      strokeWidthMm: number;
    }
  | { kind: "mark"; widthMm: number; heightMm: number; glyph: string; fillToken: string; sizeMm: number }
  | { kind: "symbol"; widthMm: number; heightMm: number; markup: string; cellMm: number; scale: number };

/**
 * The paint of `sample`; undefined = no sample (`none`). Throws as the drawing does for an unknown edge kind or library
 * symbol (the HTML key catches and prints the entry text-only; the build refused those ids earlier).
 */
export function keySamplePaint(sample: KeySample): KeySamplePaint | undefined {
  const W = KEY_SAMPLE_MM;
  const H = KEY_SAMPLE_H_MM;
  if (sample.kind === "line") {
    const dash = edgeDash(sample.edgeKind);
    const pattern = (dash ?? "").split(",").filter((t) => t !== "").map(Number);
    const periodMm = pattern.reduce((a, b) => a + b, 0);
    const phaseMm = periodMm > 0 ? pattern[0] - (W - (periodMm - pattern[0])) / 2 : 0;
    const dashOffsetMm = periodMm > 0 ? ((phaseMm % periodMm) + periodMm) % periodMm : 0;
    const colourToken = EDGE_KINDS[sample.edgeKind].colour;
    return { kind: "line", widthMm: W, heightMm: H, dash, pattern, periodMm, phaseMm, dashOffsetMm, colourToken, strokeWidthMm: edgeStrokeWidth(sample.edgeKind) };
  }
  if (sample.kind === "box") {
    const style = sample.style as BoxStyle;
    return { kind: "box", widthMm: W, heightMm: H, strokeToken: KEY_BOX_TOKEN[style], hatchAngle: KEY_BOX_HATCH[style], strokeWidthMm: KEY_BOX_STROKE_MM[style] ?? STROKE_PRIMARY };
  }
  if (sample.kind !== "glyph") return undefined;
  // A printed mark: the key carries the glyph itself ("◇"); the mark name ("PEMASOK") is accepted too.
  const mark = (Object.keys(MARKS) as Array<keyof typeof MARKS>).find((k) => k === sample.symbol || MARKS[k] === sample.symbol);
  if (mark !== undefined) {
    return {
      kind: "mark",
      widthMm: W,
      heightMm: H,
      glyph: String(MARKS[mark]),
      fillToken: MARK_COLOUR_TOKENS[mark as keyof typeof MARK_COLOUR_TOKENS] ?? "signal",
      sizeMm: Math.min(H * 0.8, pt2mm(role("register_block").size) * 1.2),
    };
  }
  // A library symbol (row 124): its cell scaled into an H x H square in the middle of the sample (`scale`); a renderer
  // divides each stroke width by the scale, so every line keeps its library weight (as `nodeSymbolSvg`).
  const body = symbolBody(sample.symbol);
  return { kind: "symbol", widthMm: W, heightMm: H, markup: body.markup, cellMm: body.cellMm, scale: H / body.cellMm };
}
