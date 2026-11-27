/**
 * Swarm 1.3.8 (F11-B 3.2.2 rules 2 and 4-7, Corpus Gambar 21.7): the `relmatrix`
 * render. Everything is drawn from `layout.matrix` (row 69a), never from the snapped node boxes (lattice anchors).
 *
 * - `decorSvg` (under the nodes): zebra rows in the label column, the diagonal (ink100, no value), cell fills by value
 *   class (1-3 ink200, 4-9 ink400, 10 and above ink700), marks (full = square inset 0.2 mm, half = lower-left
 *   triangle, dot = circle 0.4 x CW, forbidden = 45 degree vector hatch), the grid (hair ink200 inside, hair ink400
 *   frame), the cluster outlines on the diagonal (0.3 mm ink700) and their labels, then the cell texts (value
 *   5.6 pt mono over its mark, encoded twice, M603 Fig 36.8). Fills and marks come first and every text after the
 *   grid lines, so no fill rect sits right before a text (the lint would read it as a label knockout band).
 * - `nodeSvg`: one invisible `data-node` rect per head (row head = its label-column cell, `col` node = its header
 *   column) for the lint, the row label (5.8 pt, left-aligned, vertically centred) and the column head (5.8 pt,
 *   rotated -90 degrees about its start, reading upward, ending `HEAD_GAP_MM` above the grid).
 * - Cluster label (table_header) above the box's top-left corner when that run of cells is empty and inside the grid,
 *   else to the right of the box's top row under the same rule; otherwise it is not drawn here (F11-B 3.2.2-7 puts it
 *   in the key: core/key.ts request, row 69b).
 */
import type { DiagramBox } from "../../../../contract";
import { measure } from "../../../chart/core/textfit";
import { STROKE_HAIR, colourOf, escAttr, hatchLinesSvg, lineSvg, pt2mm, pyNum, role, svgText } from "../../core";
import type { FamilyDecor } from "../family-decor";

type Mark = "full" | "half" | "dot" | "forbidden";

/** The parts of row 69a's `layout.matrix` this module reads (layout-d/relmatrix.ts keeps the full shapes local). */
interface Head {
  readonly id: string;
  readonly label: string;
  readonly at: number;
}
interface Cell {
  readonly row: string;
  readonly col: string;
  readonly x: number;
  readonly y: number;
  readonly value?: number | string;
  readonly mark?: Mark;
  readonly fill: 0 | 1 | 2 | 3;
}
interface Cluster {
  readonly id: string;
  readonly label: string;
  readonly first: number;
  readonly last: number;
  readonly box: DiagramBox;
}
interface Matrix {
  readonly square: boolean;
  readonly labelColMm: number;
  readonly cellMm: number;
  readonly headerY: number;
  readonly headerMm: number;
  readonly grid: DiagramBox;
  readonly rows: readonly Head[];
  readonly cols: readonly Head[];
  readonly diagonal: ReadonlyArray<{ readonly id: string; readonly x: number; readonly y: number }>;
  readonly cells: readonly Cell[];
  readonly clusters: readonly Cluster[];
}

/** Head text size (Gambar 21.7: 5.8 pt), as measured by the layout. */
const HEAD_PT = 5.8;
/** Cell value size (Gambar 21.7: 5.6 pt mono). */
const VALUE_PT = 5.6;
/** Gap between a column head's end and the grid top, and between the label column and the grid (layout's). */
const HEAD_GAP_MM = 1.0;
/** Inset of a `full` mark square (F11-B 3.2.2-6). */
const FULL_INSET_MM = 0.2;
/** Dot diameter as a share of the cell side (F11-B 3.2.2-6). */
const DOT_FRAC = 0.4;
/** Cluster outline weight (F11-B 3.2.2-7: 0.3 mm ink700). */
const CLUSTER_STROKE_MM = 0.3;
/** Fill token per value class (Gambar 21.7 colours mapped to the ink scale; 0 = no fill). */
const FILL_TOKEN = ["", "ink200", "ink400", "ink700"] as const;
/** Mark ink. */
const MARK_TOKEN = "ink700";
/** Baseline below the vertical centre of a text line: (ascent - descent) / 2 of the Plex em box (lint, textfit). */
const BASELINE_EM = (1.025 - 0.275) / 2;
/** Digit height of IBM Plex Mono (figures are cap height, 698/1000), for the half-mark value slot (F126-4). */
const DIGIT_CAP_EM = 0.698;
/** Clearance of a half-mark value from the cell's top and right edges (F126-4). */
const HALF_PAD_MM = 0.3;

const n2 = (v: number): string => pyNum(v, 2);

const matrixOf = (layout: unknown): Matrix | undefined => {
  const m = (layout as { matrix?: Matrix }).matrix;
  return m && Array.isArray(m.rows) && Array.isArray(m.cols) ? m : undefined;
};

const rectSvg = (x: number, y: number, w: number, h: number, token: string): string =>
  `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" fill="${colourOf(token)}" stroke="none"/>`;

/** True when the cell is dark enough that its text prints in paper colour. */
const darkUnder = (c: Cell): boolean => c.mark === "full" || c.fill >= 2;

function markSvg(c: Cell, cw: number): string {
  const col = colourOf(MARK_TOKEN);
  switch (c.mark) {
    case "full":
      return rectSvg(c.x + FULL_INSET_MM, c.y + FULL_INSET_MM, cw - 2 * FULL_INSET_MM, cw - 2 * FULL_INSET_MM, MARK_TOKEN);
    case "half": // lower-left triangle ("setengah", Bab 15:228)
      return `<path d="M ${n2(c.x)} ${n2(c.y)} L ${n2(c.x)} ${n2(c.y + cw)} L ${n2(c.x + cw)} ${n2(c.y + cw)} Z" fill="${col}" stroke="none" data-cell-mark="half"/>`;
    case "dot":
      return `<circle cx="${n2(c.x + cw / 2)}" cy="${n2(c.y + cw / 2)}" r="${n2((DOT_FRAC * cw) / 2)}" fill="${col}" stroke="none" data-cell-mark="dot"/>`;
    case "forbidden":
      return hatchLinesSvg(c.x, c.y, cw, cw, 45);
    default:
      return "";
  }
}

/**
 * Value anchor (text end, baseline) for a cell with a `half` mark (F126-4): the digit box ends `HALF_PAD_MM` from the
 * cell's right edge and its digit top is `HALF_PAD_MM` under the cell's top edge. The box clears the triangle when its
 * lower-left corner lies above the diagonal, i.e. `w + cap + 2 x pad <= cw` (true for two digits from 4.2 mm cells;
 * smaller cells keep the corner placement, the closest the cell allows).
 */
function halfValueAt(c: Pick<Cell, "x" | "y">, cw: number, text: string, vMm: number): { x: number; y: number; clear: boolean } {
  const w = measure(text, VALUE_PT, "data");
  const cap = DIGIT_CAP_EM * vMm;
  return { x: c.x + cw - HALF_PAD_MM, y: c.y + HALF_PAD_MM + cap, clear: w + cap + 2 * HALF_PAD_MM <= cw + 1e-9 };
}

/**
 * Where a cluster label fits: a run of empty cells in one grid row, starting at `col0`, at least as wide as the
 * label, inside the grid. Returns the run's left edge or `undefined`.
 */
function labelRun(m: Matrix, busy: ReadonlySet<string>, row: number, col0: number, need: number): boolean {
  if (row < 0 || row >= m.rows.length || col0 < 0 || col0 + need > m.cols.length) return false;
  for (let j = col0; j < col0 + need; j++) {
    if (busy.has(`${row}\u0000${j}`)) return false;
    if (m.square && j === row) return false; // the diagonal
  }
  return true;
}

function decorSvg(m: Matrix): string[] {
  const cw = m.cellMm;
  const { x: gx, y: gy, w: gw, h: gh } = m.grid;
  const out: string[] = [];
  // 1. fills: zebra rows (even rows, 1-based) in the label column, diagonal, value classes, marks
  m.rows.forEach((r, i) => {
    if (i % 2 === 1) out.push(rectSvg(0, r.at, m.labelColMm - HEAD_GAP_MM, cw, "ink100"));
  });
  for (const d of m.diagonal) out.push(`<rect x="${n2(d.x)}" y="${n2(d.y)}" width="${n2(cw)}" height="${n2(cw)}" fill="${colourOf("ink100")}" stroke="none" data-diagonal="${escAttr(d.id)}"/>`);
  for (const c of m.cells) if (c.fill > 0) out.push(`<rect x="${n2(c.x)}" y="${n2(c.y)}" width="${n2(cw)}" height="${n2(cw)}" fill="${colourOf(FILL_TOKEN[c.fill])}" stroke="none" data-cell-fill="${c.fill}"/>`);
  for (const c of m.cells) {
    const s = markSvg(c, cw);
    if (s) out.push(s);
  }
  // 2. grid: hair ink200 inside, hair ink400 frame (lines: plain rules for the lint)
  for (let i = 1; i < m.rows.length; i++) out.push(lineSvg(gx, gy + i * cw, gx + gw, gy + i * cw, "ink200", STROKE_HAIR));
  for (let j = 1; j < m.cols.length; j++) out.push(lineSvg(gx + j * cw, gy, gx + j * cw, gy + gh, "ink200", STROKE_HAIR));
  out.push(lineSvg(gx, gy, gx + gw, gy, "ink400", STROKE_HAIR));
  out.push(lineSvg(gx, gy + gh, gx + gw, gy + gh, "ink400", STROKE_HAIR));
  out.push(lineSvg(gx, gy, gx, gy + gh, "ink400", STROKE_HAIR));
  out.push(lineSvg(gx + gw, gy, gx + gw, gy + gh, "ink400", STROKE_HAIR));
  // 3. cluster outlines on the diagonal (Gambar 21.7 `c.kotak`)
  for (const k of m.clusters) {
    const { x, y, w, h } = k.box;
    out.push(lineSvg(x, y, x + w, y, "ink700", CLUSTER_STROKE_MM));
    out.push(lineSvg(x + w, y, x + w, y + h, "ink700", CLUSTER_STROKE_MM));
    out.push(lineSvg(x + w, y + h, x, y + h, "ink700", CLUSTER_STROKE_MM));
    out.push(lineSvg(x, y + h, x, y, "ink700", CLUSTER_STROKE_MM));
  }
  // 4. texts: cluster labels where an empty run takes them, then cell values
  const rowIx = new Map(m.rows.map((r, i) => [r.id, i] as const));
  const colIx = new Map(m.cols.map((c, j) => [c.id, j] as const));
  const busy = new Set(m.cells.map((c) => `${rowIx.get(c.row)}\u0000${colIx.get(c.col)}`));
  const tag = role("table_header");
  const tagMm = pt2mm(tag.size);
  for (const k of m.clusters) {
    if (!k.label) continue;
    const w = measure(k.label.toUpperCase(), tag.size, "struct", { bold: true, trackMm: tagMm * (tag.track_em ?? 0) });
    const need = Math.ceil((w + 0.4) / cw - 1e-9); // 0.2 mm clear of the grid line on both sides
    const spot = labelRun(m, busy, k.first - 1, k.first, need) ? ([k.first - 1, k.first] as const) : labelRun(m, busy, k.first, k.last + 1, need) ? ([k.first, k.last + 1] as const) : undefined;
    if (!spot) continue;
    const [row, col0] = spot;
    for (let j = col0; j < col0 + need; j++) busy.add(`${row}\u0000${j}`);
    const cy = gy + row * cw + cw / 2;
    out.push(svgText(gx + col0 * cw + 0.2, cy + BASELINE_EM * tagMm, k.label, { role: "table_header", colourToken: "ink700", anchor: "start" }));
  }
  const vMm = pt2mm(VALUE_PT);
  for (const c of m.cells) {
    if (c.value === undefined) continue;
    const text = String(c.value);
    const opts = { role: "table_numerals", sizePt: VALUE_PT, colourToken: darkUnder(c) ? "paper" : "ink900" } as const;
    if (c.mark === "half") {
      // F126-4 (row 130i): the half mark fills the lower-left triangle, so the value sits in the free upper-right
      // corner, right-aligned and hung from the top (paper colour only over a dark value fill).
      const at = halfValueAt(c, cw, text, vMm);
      out.push(svgText(at.x, at.y, text, { ...opts, anchor: "end" }).replace("<text ", `<text data-half-value="${at.clear ? "clear" : "corner"}" `));
      continue;
    }
    out.push(svgText(c.x + cw / 2, c.y + cw / 2 + BASELINE_EM * vMm, text, { ...opts, anchor: "middle" }));
  }
  return out;
}

function nodeSvg(m: Matrix, id: string): string[] | null {
  const ri = m.rows.findIndex((r) => r.id === id);
  const cj = m.cols.findIndex((c) => c.id === id);
  if (ri < 0 && cj < 0) return null;
  const cw = m.cellMm;
  const hMm = pt2mm(HEAD_PT);
  const out: string[] = [];
  const opts = { role: "caption", sizePt: HEAD_PT, colourToken: "ink900", upper: false } as const;
  if (ri >= 0) {
    const r = m.rows[ri];
    out.push(`<rect x="0" y="${n2(r.at)}" width="${n2(m.labelColMm - HEAD_GAP_MM)}" height="${n2(cw)}" data-node="${escAttr(id)}" fill="none" stroke="none" stroke-width="0"/>`);
    out.push(svgText(0, r.at + cw / 2 + BASELINE_EM * hMm, r.label, { ...opts, anchor: "start" }));
  } else {
    const c = m.cols[cj];
    out.push(`<rect x="${n2(c.at)}" y="${n2(m.headerY)}" width="${n2(cw)}" height="${n2(m.headerMm)}" data-node="${escAttr(id)}" fill="none" stroke="none" stroke-width="0"/>`);
  }
  if (cj >= 0) {
    // rotate(-90) about the start: the text reads upward and its em box lies left of the baseline, so the baseline
    // sits BASELINE_EM right of the column centre.
    const c = m.cols[cj];
    const x = c.at + cw / 2 + BASELINE_EM * hMm;
    const y = m.grid.y - HEAD_GAP_MM;
    const t = svgText(x, y, c.label, { ...opts, anchor: "start" });
    out.push(t.replace("<text ", `<text transform="rotate(-90 ${n2(x)} ${n2(y)})" data-rotate="-90" `));
  }
  return out;
}

export const relmatrixDecor: FamilyDecor = {
  decorSvg: (_s, place) => {
    const m = matrixOf(place.layout);
    return m ? decorSvg(m) : [];
  },
  nodeSvg: (_s, nd, place) => {
    const m = matrixOf(place.layout);
    return m ? nodeSvg(m, nd.id) : null;
  },
};
