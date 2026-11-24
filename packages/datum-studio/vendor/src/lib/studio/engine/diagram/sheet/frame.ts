/**
 * Swarm 1.3.7 row 73 (spec F section 11, F9a; reconciliation 1.6 "Sheet refusals and notices"): the frame and
 * zone grid of a framed A3 or A1 sheet. Standalone export only: a figure inside an A4 document gets no frame
 * (manual p.101-102), so in a document render the `sheet` field is ignored with the notice `SHEET_IN_DOCUMENT`.
 *
 * Geometry (landscape, mm, viewBox in mm like every Studio figure):
 * - paper 420 x 297 (A3) or 841 x 594 (A1);
 * - a 5 mm zone track on all four sides, the inner frame on its inside edge (prior art bingkai_lembar.py:39-44,
 *   MARGIN 5.0, PAD 2.0); zone numbers 1..n at the top and bottom of the track, letters A.. at the left and right;
 * - zone grid 8 columns x 6 rows on A3, 16 x 12 on A1; the boundary ticks sit in the track (outward from the
 *   frame, prior art) so nothing of the grid enters the drawing area;
 * - the drawing area is the frame inset by PAD 2 mm, minus an optional bottom reserve (the title block, row 90);
 * - the standalone figure (with its U5 bands) is placed in the drawing area unchanged, centred, scaled by
 *   s = min(fit, 1.414 on A3, 2.0 on A1); when its smallest text after scaling is under 2.5 mm (A3) or 3.5 mm (A1)
 *   (GD-06-16/17) the sheet is refused: `FIGURE_OVER_CAPACITY`, checkId `DATUM-37-lembar`.
 *
 * Visual conventions follow the owner's sample Gambar 21.5 (frame stroke 0.5 ink700, zone labels 6 pt Plex Sans
 * Condensed ink400, ticks 0.25). Pure and deterministic: string in, string out; not wired into the build yet.
 */
import type { DiagramFramedSheet } from "../../../contract";
import { DiagramDefect } from "../core/defect";
import { pyFixed } from "../core/pyfmt";
import { FACES, INTERIOR } from "../core/tokens";

export type SheetSize = DiagramFramedSheet["size"];

/** Paper size, landscape, in mm. */
const SHEET_PAPER_MM: Readonly<Record<SheetSize, { readonly width: number; readonly height: number }>> =
  Object.freeze({
    A3: Object.freeze({ width: 420, height: 297 }),
    A1: Object.freeze({ width: 841, height: 594 }),
  });

/** Zone grid: number columns x letter rows. */
const SHEET_ZONES: Readonly<Record<SheetSize, { readonly cols: number; readonly rows: number }>> = Object.freeze({
  A3: Object.freeze({ cols: 8, rows: 6 }),
  A1: Object.freeze({ cols: 16, rows: 12 }),
});

/** Upper bound of the figure scale on the sheet (spec F 11, F9a). */
/** @internal test seam */
export const SHEET_SCALE_MAX: Readonly<Record<SheetSize, number>> = Object.freeze({ A3: 1.414, A1: 2.0 });

/** Smallest text height allowed after scaling, mm (GD-06-16/17). */
export const SHEET_TEXT_MIN_MM: Readonly<Record<SheetSize, number>> = Object.freeze({ A3: 2.5, A1: 3.5 });

/** Zone track width on every side; the frame sits on its inside edge (prior art MARGIN 5.0). */
/** @internal test seam */
export const SHEET_MARGIN_MM = 5.0;
/** Gap from the frame to the drawing area (prior art PAD 2.0). */
export const SHEET_PAD_MM = 2.0;
/** Frame stroke (prior art and sample 21.5). */
const SHEET_FRAME_STROKE_MM = 0.5;
/** Zone boundary tick: length (in the track, outward from the frame) and stroke (sample 21.5). */
const SHEET_TICK_MM = 1.2;
const SHEET_TICK_STROKE_MM = 0.25;
/** Zone label size: 6 pt (sample 21.5 font-size 2.117). */
const SHEET_ZONE_LABEL_MM = (6 * 25.4) / 72;

/** checkId of a sheet refusal (wire code `FIGURE_OVER_CAPACITY`). */
export const SHEET_OVERFLOW_CHECK = "DATUM-37-lembar" as const;
/** Notice raised when a document render meets a `sheet` field (the field is ignored). */
export const SHEET_IN_DOCUMENT = "SHEET_IN_DOCUMENT" as const;

export interface SheetRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface SheetFrameOptions {
  /** mm taken from the bottom of the drawing area (the title block of row 90). Default 0. */
  reserveBottomMm?: number;
}

export interface SheetFrame {
  size: SheetSize;
  width: number;
  height: number;
  /** The inner frame rectangle. */
  frame: SheetRect;
  /** Where the figure may be drawn: frame inset by PAD, minus the bottom reserve. */
  drawingArea: SheetRect;
  /** Zone column labels ("1".."n") and row labels ("A".."F" / "A".."L"). */
  colLabels: string[];
  rowLabels: string[];
  /** `<g data-sheet="frame">` fragment: paper, frame, ticks and zone labels. */
  svg: string;
}

const f2 = (x: number): string => pyFixed(x, 2);

function paper(size: SheetSize): { width: number; height: number } {
  const p = (SHEET_PAPER_MM as Record<string, { width: number; height: number } | undefined>)[size];
  if (!p) {
    throw new DiagramDefect(`ukuran lembar '${String(size)}' tidak dikenal; pakai A3 atau A1`, {
      checkId: SHEET_OVERFLOW_CHECK,
      pointer: "/sheet/size",
      code: "FIGURE_OVER_CAPACITY",
    });
  }
  return p;
}

function label(x: number, y: number, text: string, zone: string): string {
  return (
    `<text x="${f2(x)}" y="${f2(y)}" font-family="${FACES.condensed}" font-weight="400" ` +
    `font-size="${pyFixed(SHEET_ZONE_LABEL_MM, 3)}" fill="${INTERIOR.ink400}" text-anchor="middle" ` +
    `data-zone="${zone}">${text}</text>`
  );
}

function tick(x1: number, y1: number, x2: number, y2: number): string {
  return (
    `<path d="M${f2(x1)} ${f2(y1)} L${f2(x2)} ${f2(y2)}" fill="none" stroke="${INTERIOR.ink400}" ` +
    `stroke-width="${f2(SHEET_TICK_STROKE_MM)}"/>`
  );
}

/** Frame and zone grid of a standalone A3 or A1 sheet. */
export function buildSheetFrame(size: SheetSize, opts: SheetFrameOptions = {}): SheetFrame {
  const { width: W, height: H } = paper(size);
  const { cols, rows } = SHEET_ZONES[size];
  const M = SHEET_MARGIN_MM;
  const frame: SheetRect = { x: M, y: M, width: W - 2 * M, height: H - 2 * M };
  const inner = M + SHEET_PAD_MM;
  const fullH = H - 2 * inner;
  const reserve = opts.reserveBottomMm ?? 0;
  if (!Number.isFinite(reserve) || reserve < 0 || reserve >= fullH) {
    throw new DiagramDefect(`cadangan bawah lembar ${String(reserve)} mm di luar 0..${f2(fullH)} mm`, {
      checkId: SHEET_OVERFLOW_CHECK,
      pointer: "/sheet",
      code: "FIGURE_OVER_CAPACITY",
    });
  }
  const drawingArea: SheetRect = { x: inner, y: inner, width: W - 2 * inner, height: fullH - reserve };

  const colLabels = Array.from({ length: cols }, (_, i) => String(i + 1));
  const rowLabels = Array.from({ length: rows }, (_, j) => String.fromCharCode(65 + j));
  const cw = frame.width / cols;
  const rh = frame.height / rows;
  // Baselines: numbers centred in the track (glyph about 0.7 of the size above the baseline); letters lowered by
  // 0.35 of the size so the glyph centre meets the row centre.
  const sz = SHEET_ZONE_LABEL_MM;
  const topY = M / 2 + 0.35 * sz;
  const botY = H - M / 2 + 0.35 * sz;

  const out: string[] = [`<g data-sheet="frame">`];
  out.push(`<rect x="0" y="0" width="${f2(W)}" height="${f2(H)}" fill="${INTERIOR.paper}"/>`);
  out.push(
    `<rect x="${f2(frame.x)}" y="${f2(frame.y)}" width="${f2(frame.width)}" height="${f2(frame.height)}" ` +
      `fill="none" stroke="${INTERIOR.ink700}" stroke-width="${f2(SHEET_FRAME_STROKE_MM)}"/>`,
  );
  for (let i = 0; i < cols; i++) {
    const cx = frame.x + cw * (i + 0.5);
    out.push(label(cx, topY, colLabels[i]!, colLabels[i]!));
    out.push(label(cx, botY, colLabels[i]!, colLabels[i]!));
    if (i) {
      const xx = frame.x + cw * i;
      out.push(tick(xx, frame.y, xx, frame.y - SHEET_TICK_MM));
      out.push(tick(xx, frame.y + frame.height, xx, frame.y + frame.height + SHEET_TICK_MM));
    }
  }
  for (let j = 0; j < rows; j++) {
    const cy = frame.y + rh * (j + 0.5) + 0.35 * sz;
    out.push(label(M / 2, cy, rowLabels[j]!, rowLabels[j]!));
    out.push(label(W - M / 2, cy, rowLabels[j]!, rowLabels[j]!));
    if (j) {
      const yy = frame.y + rh * j;
      out.push(tick(frame.x, yy, frame.x - SHEET_TICK_MM, yy));
      out.push(tick(frame.x + frame.width, yy, frame.x + frame.width + SHEET_TICK_MM, yy));
    }
  }
  out.push(`</g>`);
  return { size, width: W, height: H, frame, drawingArea, colLabels, rowLabels, svg: out.join("\n") };
}

/** The standalone figure as measured by its own build (its viewBox and smallest text). */
export interface SheetFigure {
  minX?: number;
  minY?: number;
  widthMm: number;
  heightMm: number;
  /** Smallest text size in the figure, mm, before scaling. */
  minTextMm: number;
}

export interface SheetPlacement extends SheetRect {
  scale: number;
}

/**
 * Place the figure centred in the drawing area at s = min(fit, SHEET_SCALE_MAX). Refuses with
 * `FIGURE_OVER_CAPACITY` / `DATUM-37-lembar` when the scaled text is under SHEET_TEXT_MIN_MM.
 */
export function placeFigureOnSheet(sheet: SheetFrame, fig: SheetFigure): SheetPlacement {
  const a = sheet.drawingArea;
  if (!(fig.widthMm > 0) || !(fig.heightMm > 0) || !(fig.minTextMm > 0)) {
    throw new DiagramDefect("ukuran gambar untuk lembar harus positif", {
      checkId: SHEET_OVERFLOW_CHECK,
      pointer: "/sheet",
      code: "FIGURE_OVER_CAPACITY",
    });
  }
  const fit = Math.min(a.width / fig.widthMm, a.height / fig.heightMm);
  const scale = Math.min(fit, SHEET_SCALE_MAX[sheet.size]);
  const scaledText = fig.minTextMm * scale;
  const floor = SHEET_TEXT_MIN_MM[sheet.size];
  if (scaledText < floor) {
    throw new DiagramDefect(
      `teks terkecil gambar ${f2(scaledText)} mm di lembar ${sheet.size} (skala ${pyFixed(scale, 3)}) di bawah ` +
        `${f2(floor)} mm; pecah gambar atau pakai lembar lebih besar`,
      { checkId: SHEET_OVERFLOW_CHECK, pointer: "/sheet/size", code: "FIGURE_OVER_CAPACITY" },
    );
  }
  const width = fig.widthMm * scale;
  const height = fig.heightMm * scale;
  return { x: a.x + (a.width - width) / 2, y: a.y + (a.height - height) / 2, width, height, scale };
}

/**
 * The figure body nested at its placement, unchanged (prior art: the Studio SVG is inserted as is). `body` is
 * engine output (already escaped), never user text.
 */
export function placedFigureSvg(p: SheetPlacement, fig: SheetFigure, body: string): string {
  return (
    `<svg data-sheet="drawing" x="${f2(p.x)}" y="${f2(p.y)}" width="${f2(p.width)}" height="${f2(p.height)}" ` +
    `viewBox="${f2(fig.minX ?? 0)} ${f2(fig.minY ?? 0)} ${f2(fig.widthMm)} ${f2(fig.heightMm)}">${body}</svg>`
  );
}

export interface SheetNotice {
  code: typeof SHEET_IN_DOCUMENT;
  level: "notice";
  pointer: "/sheet";
  message: string;
}

/**
 * Render mode decides whether the sheet applies: `figure` (standalone export) draws it; `page` (a document
 * render) ignores it and returns the `SHEET_IN_DOCUMENT` notice. No sheet field: no notice.
 */
export function sheetModeNotice(sheet: DiagramFramedSheet | undefined, mode: "page" | "figure"): SheetNotice | null {
  if (!sheet || mode !== "page") return null;
  return {
    code: SHEET_IN_DOCUMENT,
    level: "notice",
    pointer: "/sheet",
    message:
      `lembar ${sheet.size} diabaikan di dalam dokumen: bingkai dan blok judul hanya untuk ekspor mandiri A3/A1 ` +
      `(manual hlm. 101-102)`,
  };
}
