/**
 * Swarm 1.3.8 row 71 (F11-B 3.4.2, 3.4.4; register section 3): the `scaleplan` layout, filling row 54a's stub.
 *
 * True-scale geometry: `mmPerM = 1000 / scale_denominator`, design size `Wd x Hd = extent_m x mmPerM`, factor
 * `f = min(1, Wa / Wd, Ha / Hd)`. Never enlarged (Bab 21:509-511, U27/U28 Q1); when shrunk (f < 1) the ratio text is
 * dropped and only the scale bar stays, which is drawn at the final drawing scale and so stays true
 * (`SCALE_RATIO_DROPPED`, Bab 07:89-91, GD-16-06). On a framed sheet (`sheet` present) the in-figure ratio is always
 * left out: the title block carries the scale (U28 Q9, F11-B 3.4.6). Text is never scaled with `f`.
 *
 * The layout returns the footprint boxes as `nodes`, the `area_m` boxes as `zones`, and the full drawing plan in
 * `scaleplan` (grid, labels, areas with patterns, callouts and key, scale bar, north arrow, scale text, notice) for
 * the render row (72, build/decor/scaleplan.ts). `trueScale` and `contentBottomMm` ask placement not to snap the
 * footprints to the Garis A lattice and to count the scale-bar rows in the sheet height (requests filed for
 * build/place.ts and core/sheet.ts; see delegation_progress/file_requests.md, row 71).
 */
import type { DiagramBox, DiagramSheet, LayoutResult, StudioDiagramV1 } from "../../../contract";
import { DiagramDefect } from "../core/defect";
import { latticeOf, sheetHeight } from "../core/geometry";
import { SCALEPLAN_MAP_MAX, SCALEPLAN_PLAN_MAX, groupedInt, isIso5455 } from "../core/spec-scaleplan";
import { LIMITS, estTextPt, pt2mm } from "../core/tokens";

/** Fit notice name (register revision 2, F11-B C14): the drawing was shrunk, the ratio text is not printed. */
export const SCALE_RATIO_DROPPED = "SCALE_RATIO_DROPPED";

/** Grid label margin outside the drawing (9.3 line 77); without `grid_m` a plain 2 mm margin (F11-B 3.4.4). */
const GRID_MARGIN_MM = 4;
const PLAIN_MARGIN_MM = 2;
/** Grid labels, tick labels, scale text, callouts and inside labels: 5.9 pt (9.3), above the 5.5 pt floor. */
const SCALEPLAN_TEXT_PT = 5.9;
/** Scale bar: three alternating segments 1.4 mm high, at most 40 percent of the drawn width (9.3 lines 150-155). */
const BAR_SEGMENTS = 3;
const BAR_HEIGHT_MM = 1.4;
const BAR_SHARE_MAX = 0.4;
/** North arrow (9.3: half-filled arrow, "U" above it), in a band above the drawing at the right. */
const NORTH_ARROW_MM = 6;
const NORTH_LABEL_GAP_MM = 0.6;
/** Smallest footprint side that still holds a callout digit after scaling (F11-B 3.4.2-3, R8). */
const SCALEPLAN_CALLOUT_MIN_MM = 2.4;
/** Pattern of each zone area in zone order, never colour alone (GD-09-05). */
const SCALEPLAN_PATTERNS = ["hatch45", "hatch135", "dots", "open"] as const;
type ScalePlanPattern = (typeof SCALEPLAN_PATTERNS)[number];
/**
 * Apparatus foot kept free below the drawing when the available height `Ha` is derived (caption and SUMBER lines,
 * two lattice rows). The layout does not see the reserved bands; the build still refuses DATUM-33 when bands make the
 * figure too tall. Hypothesis, not measured on a banded build (row 72 checks with its fixtures).
 */
const FOOT_RESERVE_ROWS = 2;

interface ScalePlanFootprint {
  id: string;
  box: DiagramBox;
  /** "inside" = label drawn in the box; "callout" = number in the box, label in the key. */
  mode: "inside" | "callout";
  callout?: number;
  label: string;
}

interface ScalePlanArea {
  id: string;
  box: DiagramBox;
  pattern: ScalePlanPattern;
  label: string;
}

interface ScalePlanTick {
  x: number;
  text: string;
  /** False when the segments are too short for every label: only 0 and the last tick are printed. */
  labelled: boolean;
}

export interface ScalePlanGeometry {
  scaleDenominator: number;
  view: "plan" | "map";
  mmPerM: number;
  /** Factor applied to the design size (1 = design size, never above 1). */
  f: number;
  /** Design size in mm and the drawn box (left-aligned in the space). */
  designMm: { w: number; h: number };
  drawing: DiagramBox;
  marginMm: number;
  grid?: {
    stepM: number;
    /** Line positions in sheet mm, the frame edges included. */
    xs: number[];
    ys: number[];
    /** Column letters along the top (west to east), row numbers along the left (north to south), cell middles. */
    columns: Array<{ x: number; y: number; text: string }>;
    rows: Array<{ x: number; y: number; text: string }>;
  };
  footprints: ScalePlanFootprint[];
  areas: ScalePlanArea[];
  /** Key rows in order: areas (pattern + label) then callouts ("1 = label"). */
  key: Array<{ mark: string; text: string }>;
  bar: {
    x: number;
    y: number;
    h: number;
    /** Segment length in metres and in mm on the sheet (= segmentM x mmPerM x f). */
    segmentM: number;
    segmentMm: number;
    lengthMm: number;
    unit: "m" | "km";
    ticks: ScalePlanTick[];
    tickBaseline: number;
  };
  north: { cx: number; cy: number; sizeMm: number; rotateDeg: number; label: "U"; labelY: number; ref?: string; refY?: number };
  /** Scale text line under the bar ("m · grid 600 mm · skala 1:100 pada lebar 166 mm"); ratio part only at f = 1, no sheet. */
  scaleText: { x: number; baseline: number; text: string };
  ratioPrinted: boolean;
  crsText?: { x: number; baseline: number; text: string };
  /** `SCALE_RATIO_DROPPED` when f < 1, else undefined. */
  notice?: { checkId: string; detail: string; suggest: string };
  contentBottomMm: number;
}

export interface ScalePlanLayout extends LayoutResult {
  family: "scaleplan";
  trueScale: true;
  contentBottomMm: number;
  scaleplan: ScalePlanGeometry;
}

const textMm = (t: string): number => estTextPt(t, SCALEPLAN_TEXT_PT);
const textH = (): number => pt2mm(SCALEPLAN_TEXT_PT);

/** "1,5" (Indonesian decimal comma), at most 6 significant digits, no trailing zeros. */
function decimalId(v: number): string {
  const r = Number(v.toPrecision(6));
  return String(r).replace(".", ",");
}

/** A, B, ... Z, AA, AB, ... (bijective base 26). */
/** @internal test seam */
export function gridColumnName(i: number): string {
  let n = i + 1;
  let s = "";
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

/** Scale-bar segment: the largest {1, 2, 5} x 10^k metres with 3 segments <= 40 percent of the extent width. */
/** @internal test seam */
export function scaleBarSegmentM(extentWidthM: number): number {
  const limit = (BAR_SHARE_MAX * extentWidthM) / BAR_SEGMENTS;
  let k = Math.floor(Math.log10(limit)) + 1;
  for (; k > -12; k--) {
    for (const m of [5, 2, 1]) {
      const v = m * 10 ** k;
      const s = Number(v.toPrecision(12));
      if (s <= limit * (1 + 1e-12)) return s;
    }
  }
  return 10 ** -12;
}

/** Next ISO 5455 values after `n` (1-2-5 pattern) up to `max`. */
function seriesAfter(n: number, max: number): number[] {
  const out: number[] = [];
  for (let k = 0; 10 ** k <= max; k++) for (const m of [1, 2, 5]) {
    const v = m * 10 ** k;
    if (v > n && v <= max && isIso5455(v)) out.push(v);
  }
  return out.sort((a, b) => a - b);
}

function refuse(message: string, checkId: string, pointer?: string): never {
  throw new DiagramDefect(message, { checkId, ...(pointer ? { pointer } : {}) });
}

function pair(v: unknown, what: string, pointer: string): [number, number] {
  if (!Array.isArray(v) || v.length !== 2 || !v.every((x) => typeof x === "number" && Number.isFinite(x))) refuse(`${what} harus [angka, angka] (P1-scaleplan)`, "P1-scaleplan", pointer);
  return [v[0] as number, v[1] as number];
}

/** Grid line positions in metres from 0 along an axis of `len` metres, the far edge included. */
function gridSteps(len: number, step: number): number[] {
  const xs: number[] = [];
  const n = Math.floor(len / step + 1e-9);
  for (let i = 0; i <= n; i++) xs.push(Number((i * step).toPrecision(12)));
  if (len - xs[xs.length - 1] > 1e-9) xs.push(len);
  return xs;
}

/**
 * The full plan. `maxHeightMm` is the text block height (247 mm on A4); the layout does not know the reserved bands,
 * so `Ha` keeps `FOOT_RESERVE_ROWS` lattice rows free (see the constant).
 */
/** @internal test seam */
export function scalePlanGeometry(s: StudioDiagramV1, sheet: DiagramSheet, maxHeightMm: number = LIMITS.text_block_max_mm): ScalePlanGeometry {
  const L = latticeOf(sheet);
  const W = L.W;
  const N = s.scale_denominator;
  const view = s.view === "map" ? "map" : "plan";
  if (typeof N !== "number" || !isIso5455(N) || N > (view === "map" ? SCALEPLAN_MAP_MAX : SCALEPLAN_PLAN_MAX)) {
    refuse(`skala 1:${String(N)} bukan deret ISO 5455 (P1-scaleplan)`, "P1-scaleplan", "/scale_denominator");
  }
  const [ew, eh] = pair(s.extent_m, "extent_m", "/extent_m");
  if (!(ew > 0) || !(eh > 0)) refuse("extent_m harus > 0 (P1-scaleplan)", "P1-scaleplan", "/extent_m");
  const northDeg = typeof s.north_deg === "number" && Number.isFinite(s.north_deg) ? s.north_deg : refuse("scaleplan butuh north_deg (P1-scaleplan)", "P1-scaleplan", "/north_deg");
  const gridM = typeof s.grid_m === "number" && s.grid_m > 0 ? s.grid_m : undefined;
  const m = gridM ? GRID_MARGIN_MM : PLAIN_MARGIN_MM;
  const mmPerM = 1000 / N;
  const Wd = ew * mmPerM;
  const Hd = eh * mmPerM;

  // Vertical plan: north band, top margin (column labels), drawing, bottom margin, bar, tick labels, scale text, crs.
  const th = textH();
  const northBand = NORTH_ARROW_MM + NORTH_LABEL_GAP_MM + th + (view === "map" ? th * 1.2 : 0);
  const drawTop = L.top + northBand + m;
  const barRows = m + BAR_HEIGHT_MM + th * 1.2 + th * 1.2 + (view === "map" && s.crs ? th * 1.2 : 0);
  const Wa = W - 2 * m;
  const Ha = maxHeightMm - drawTop - barRows - L.y * (2 + FOOT_RESERVE_ROWS);
  if (!(Ha > 0)) refuse(`DATUM-33: tidak ada tinggi tersisa untuk denah (blok teks ${maxHeightMm} mm)`, "DATUM-33");
  const f = Math.min(1, Wa / Wd, Ha / Hd);
  const k = mmPerM * f;
  const drawing: DiagramBox = { x: m, y: drawTop, w: Wd * f, h: Hd * f };
  const X = (xm: number): number => drawing.x + xm * k;
  const Y = (ym: number): number => drawing.y + (eh - ym) * k; // y flipped: metres north, sheet mm down

  // Grid (F11-B 3.4.2-2): lines on multiples of grid_m from the origin; labels in cell middles, never on a line.
  let grid: ScalePlanGeometry["grid"];
  if (gridM) {
    const gx = gridSteps(ew, gridM);
    const gy = gridSteps(eh, gridM);
    const cellMm = gridM * k;
    const nRows = gy.length - 1;
    const rowDigits = Math.max(2, String(nRows).length);
    const widest = Math.max(textMm(gridColumnName(gx.length - 2)), textMm("0".repeat(rowDigits)));
    if (cellMm < Math.max(widest, th) + 0.4) {
      refuse(
        `DATUM-37-scaleplan: sel grid ${decimalId(gridM)} m tergambar ${decimalId(Number(cellMm.toFixed(2)))} mm, label grid butuh ${decimalId(Number((Math.max(widest, th) + 0.4).toFixed(2)))} mm (lebar ${W} mm)`,
        "DATUM-37-scaleplan",
        "/grid_m",
      );
    }
    const columns = gx.slice(0, -1).map((x0, i) => ({ x: X((x0 + gx[i + 1]) / 2), y: drawing.y - m / 2 + th * 0.35, text: gridColumnName(i) }));
    // rows numbered from the north edge: row 1 is the top cell (between eh and the highest line below it)
    const desc = [...gy].reverse();
    const rows = desc.slice(0, -1).map((y0, i) => ({ x: m / 2, y: Y((y0 + desc[i + 1]) / 2) + th * 0.35, text: String(i + 1).padStart(rowDigits, "0") }));
    grid = { stepM: gridM, xs: gx.map(X), ys: gy.map(Y), columns, rows };
  }

  // Areas under the footprints, one pattern per zone in order (F11-B 3.4.2-4).
  const areas: ScalePlanArea[] = [];
  (s.zones ?? []).forEach((z, i) => {
    const a = (z as { area_m?: unknown }).area_m;
    if (a === undefined) return;
    if (!Array.isArray(a) || a.length !== 4 || !a.every((v) => typeof v === "number" && Number.isFinite(v))) refuse(`zona ${z.id}: area_m harus [x, y, w, h]`, "P1-scaleplan", `/zones/${i}/area_m`);
    const [ax, ay, aw, ah] = a as number[];
    areas.push({ id: String(z.id), box: { x: X(ax), y: Y(ay + ah), w: aw * k, h: ah * k }, pattern: SCALEPLAN_PATTERNS[areas.length % SCALEPLAN_PATTERNS.length], label: String(z.label ?? z.id) });
  });

  // Footprints (F11-B 3.4.2-3): label inside when it fits at 5.9 pt, else a callout number and a key row; R8 refusal.
  const footprints: ScalePlanFootprint[] = [];
  const nodes: Record<string, DiagramBox> = {};
  let callouts = 0;
  s.nodes.forEach((n, i) => {
    const [x, y] = pair(n.at_m, `simpul ${n.id}: at_m`, `/nodes/${i}/at_m`);
    const [w, h] = pair(n.size_m, `simpul ${n.id}: size_m`, `/nodes/${i}/size_m`);
    const box: DiagramBox = { x: X(x), y: Y(y + h), w: w * k, h: h * k };
    const label = String(n.label ?? n.id);
    nodes[n.id] = box;
    if (textMm(label) + 0.8 <= box.w && th * 1.2 <= box.h) {
      footprints.push({ id: n.id, box, mode: "inside", label });
      return;
    }
    const num = callouts + 1;
    const need = Math.max(SCALEPLAN_CALLOUT_MIN_MM, textMm(String(num)) + 0.4);
    if (box.w < need || box.h < SCALEPLAN_CALLOUT_MIN_MM) {
      refuse(
        `DATUM-37-scaleplan: tapak ${n.id} tergambar ${decimalId(Number(box.w.toFixed(2)))} x ${decimalId(Number(box.h.toFixed(2)))} mm, nomor penunjuk butuh ${decimalId(Number(need.toFixed(2)))} x ${decimalId(SCALEPLAN_CALLOUT_MIN_MM)} mm (lebar ${W} mm)`,
        "DATUM-37-scaleplan",
        `/nodes/${i}/size_m`,
      );
    }
    callouts = num;
    footprints.push({ id: n.id, box, mode: "callout", callout: num, label });
  });
  const key = [
    ...areas.map((a) => ({ mark: a.pattern, text: a.label })),
    ...footprints.filter((p) => p.mode === "callout").map((p) => ({ mark: String(p.callout), text: `${p.callout} = ${p.label}` })),
  ];

  // Scale bar (F11-B 3.4.2-6): true at the final drawing scale.
  const segmentM = scaleBarSegmentM(ew);
  const km = BAR_SEGMENTS * segmentM >= 1000;
  const unit: "m" | "km" = km ? "km" : "m";
  const segmentMm = segmentM * k;
  const barY = drawing.y + drawing.h + m;
  const tickText = (i: number): string => decimalId((i * segmentM) / (km ? 1000 : 1));
  const labelW = Math.max(...[0, 1, 2, 3].map((i) => textMm(tickText(i))));
  const allFit = segmentMm >= labelW + 0.6;
  const ticks = [0, 1, 2, 3].map((i) => ({ x: drawing.x + i * segmentMm, text: tickText(i), labelled: allFit || i === 0 || i === BAR_SEGMENTS }));
  const tickBaseline = barY + BAR_HEIGHT_MM + th * 1.2 - th * 0.25;
  const bar = { x: drawing.x, y: barY, h: BAR_HEIGHT_MM, segmentM, segmentMm, lengthMm: BAR_SEGMENTS * segmentMm, unit, ticks, tickBaseline };

  // Scale text: unit, grid step, ratio only at design size and without a framed sheet (GD-16-06, U28 Q9).
  const framed = (s as { sheet?: unknown }).sheet !== undefined;
  const ratioPrinted = f >= 1 - 1e-12 && !framed;
  const gridText = gridM ? (gridM < 1 ? `grid ${decimalId(gridM * 1000)} mm` : gridM >= 1000 ? `grid ${decimalId(gridM / 1000)} km` : `grid ${decimalId(gridM)} m`) : undefined;
  const ratio = ratioPrinted ? `skala 1:${groupedInt(N, ".")} pada lebar ${decimalId(W)} mm` : undefined;
  const scaleText = { x: drawing.x, baseline: tickBaseline + th * 1.2, text: [unit, gridText, ratio].filter((t): t is string => !!t).join(" · ") };
  const crsText = view === "map" && s.crs ? { x: drawing.x, baseline: scaleText.baseline + th * 1.2, text: String(s.crs) } : undefined;

  // North arrow (F11-B 3.4.2-5): top-right, rotated by north_deg; map names grid or true north.
  const cx = W - m - NORTH_ARROW_MM / 2;
  const labelY = L.top + th * 0.75;
  const cy = labelY + NORTH_LABEL_GAP_MM + NORTH_ARROW_MM / 2;
  const ref = view === "map" ? (s.north_ref === "true" ? "utara sejati" : "utara grid") : undefined;
  const north = { cx, cy, sizeMm: NORTH_ARROW_MM, rotateDeg: northDeg, label: "U" as const, labelY, ...(ref ? { ref, refY: cy + NORTH_ARROW_MM / 2 + th } : {}) };

  // Notice (F11-B 3.4.4): shrunk -> no ratio; name the smallest series denominator that fits without shrinking.
  let notice: ScalePlanGeometry["notice"];
  if (f < 1 - 1e-12) {
    const fits = seriesAfter(N, view === "map" ? SCALEPLAN_MAP_MAX : SCALEPLAN_PLAN_MAX).find((M) => (ew * 1000) / M <= Wa + 1e-9 && (eh * 1000) / M <= Ha + 1e-9);
    const tail = fits ? `Penyebut ISO 5455 yang muat tanpa diperkecil: 1:${groupedInt(fits, ".")}` : "tidak ada penyebut ISO 5455 yang muat tanpa diperkecil";
    notice = {
      checkId: SCALE_RATIO_DROPPED,
      detail: `gambar diperkecil ${Math.round(f * 100)} %: skala angka tidak dicetak; batang skala tetap benar. ${tail}`,
      suggest: fits ? `pakai scale_denominator ${fits} atau pecah denah per bagian` : "pecah denah per bagian",
    };
  }
  const contentBottomMm = (crsText ? crsText.baseline : scaleText.baseline) + th * 0.3;
  return {
    scaleDenominator: N,
    view,
    mmPerM,
    f,
    designMm: { w: Wd, h: Hd },
    drawing,
    marginMm: m,
    ...(grid ? { grid } : {}),
    footprints,
    areas,
    key,
    bar,
    north,
    scaleText,
    ratioPrinted,
    ...(crsText ? { crsText } : {}),
    ...(notice ? { notice } : {}),
    contentBottomMm,
  };
}

export function layoutScalePlan(s: StudioDiagramV1, sheet: DiagramSheet): LayoutResult {
  const g = scalePlanGeometry(s, sheet);
  const L = latticeOf(sheet);
  const nodes: Record<string, DiagramBox> = {};
  for (const p of g.footprints) nodes[p.id] = p.box;
  const zones: Record<string, DiagramBox> = {};
  for (const a of g.areas) zones[a.id] = a.box;
  // Height (F11-B 3.4.2-8): everything down to the last scale-text row, then the usual two lattice rows.
  const heightMm = sheetHeight(L, [{ y: g.contentBottomMm, h: 0 }]);
  const out: ScalePlanLayout = { nodes, zones, widthMm: L.W, heightMm, family: "scaleplan", trueScale: true, contentBottomMm: g.contentBottomMm, scaleplan: g };
  return out;
}
