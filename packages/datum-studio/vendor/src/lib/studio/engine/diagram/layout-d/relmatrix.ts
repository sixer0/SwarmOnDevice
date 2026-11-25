/**
 * Swarm 1.3.8 row 54a stub, filled by row 69a (F11-B 3.2.2, register section 3): the relationship matrix (`relmatrix`)
 * layout. Rows and columns in node order (never reordered, Bab 21:296-299); square matrix (DSM) when no node carries
 * `matrix_axis`, rectangular when every node does.
 *
 * Geometry (Gambar 21.7 generator): label column `LX` 36 mm at 166 mm, 30 mm at 128 mm; square cells
 * `CW = min(6, (W - LX - 1) / ncols)`, refused below 2.4 mm (Bab 21:303-304; cannot happen under the 25-node bound);
 * column heads rotated, 5.8 pt, bottom-aligned to the grid top, header height = longest measured head plus a gap,
 * refused above 40 mm (R7, no truncation). A row label wider than the label column is refused the same way
 * (capacity hint "persingkat label baris/kolom").
 *
 * The exact geometry is in `matrix` (row tops, column lefts, diagonal, cells with fill class, clusters) for the render
 * module build/decor/relmatrix.ts (row 69b). The node boxes in `nodes` are lattice anchors only, because the sheet
 * snaps every box to the lattice (`Sheet.snapToLattice`) and a 3.9 mm cell cannot survive that: a row head (square
 * nodes and `row` nodes) is its label-column cell, a `col` node is a one-column box over the header, inside the
 * sheet. They set the sheet height (bottom anchor = grid bottom), so estimate and build measure the same height (A2).
 * The render must draw from `matrix`, not from the snapped boxes. Shapes stay module-local until row 69b reads them
 * (export guard).
 */
import type { DiagramBox, DiagramNode, DiagramSheet, LayoutResult, StudioDiagramV1 } from "../../../contract";
import { measure } from "../../chart/core/textfit";
import { DiagramOverCapacity } from "../../figure-capacity";
import { DiagramDefect } from "../core/defect";
import { latticeOf, sheetHeight, snapCeil, snapFloor } from "../core/geometry";
import { pyFixed } from "../core/pyfmt";

/** Head text size of rows and columns (Gambar 21.7: 5.8 pt). */
const HEAD_PT = 5.8;
/** Largest cell (mm): small matrices do not balloon (F11-B 3.2.2-3, derived). */
const CELL_MAX_MM = 6.0;
/** Smallest cell (mm): a two-digit 5.6 pt number (Bab 21:303-304). */
const CELL_MIN_MM = 2.4;
/** Column header ceiling (mm), R7. */
const HEADER_MAX_MM = 40;
/** Gap between a column head's end and the grid top, and between a row label and the grid (mm). */
const HEAD_GAP_MM = 1.0;
/** Right slack of the grid (the `- 1` of the 21.7 formula). */
const RIGHT_SLACK_MM = 1.0;
const SUGGESTION = "persingkat label baris/kolom atau pecah matriks per klaster";

type Mark = "full" | "half" | "dot" | "forbidden";

interface MatrixHead {
  readonly id: string;
  readonly label: string;
  /** Row: top edge of the row. Column: left edge of the column. */
  readonly at: number;
  /** Measured text length at 5.8 pt (mm). */
  readonly textMm: number;
}

interface MatrixCell {
  readonly row: string;
  readonly col: string;
  readonly x: number;
  readonly y: number;
  readonly value?: number | string;
  readonly mark?: Mark;
  /** Integer value class (21.7): 1 = 1-3, 2 = 4-9, 3 = 10 and above; 0 = no fill (0, a string, or no value). */
  readonly fill: 0 | 1 | 2 | 3;
}

interface MatrixCluster {
  readonly id: string;
  readonly label: string;
  /** First and last member index in node order (consecutive, P1-relmatrix R4). */
  readonly first: number;
  readonly last: number;
  readonly box: DiagramBox;
}

interface MatrixGeometry {
  readonly square: boolean;
  /** Label column width (mm). */
  readonly labelColMm: number;
  /** Cell side (mm). */
  readonly cellMm: number;
  /** Header band: top and height (mm); column heads end `HEAD_GAP_MM` above the grid. */
  readonly headerY: number;
  readonly headerMm: number;
  /** Grid frame. */
  readonly grid: DiagramBox;
  readonly rows: readonly MatrixHead[];
  readonly cols: readonly MatrixHead[];
  /** Square only: top-left corners of the diagonal cells (ink100, no value). */
  readonly diagonal: ReadonlyArray<{ readonly id: string; readonly x: number; readonly y: number }>;
  readonly cells: readonly MatrixCell[];
  readonly clusters: readonly MatrixCluster[];
}

interface RelMatrixLayout extends LayoutResult {
  readonly matrix: MatrixGeometry;
}

const fillOf = (v: unknown): 0 | 1 | 2 | 3 => {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1) return 0;
  return v <= 3 ? 1 : v <= 9 ? 2 : 3;
};

const labelOf = (n: DiagramNode): string => String(n.label ?? n.id);

function overCapacity(s: StudioDiagramV1, W: number, base: string, quantity: string, unit: string, limit: number, measured: number, pointer?: string): never {
  throw new DiagramOverCapacity(`DATUM-37-sheet: ${base} (P8)`, {
    checkId: "DATUM-37-sheet",
    family: String(s.family),
    quantity,
    unit,
    limit,
    measured,
    suggestion: `${SUGGESTION} (lebar ${W} mm)`,
    ...(pointer !== undefined ? { pointer } : {}),
  });
}

const refuse = (msg: string, pointer?: string): never => {
  throw new DiagramDefect(`P1-relmatrix: ${msg}`, { checkId: "P1-relmatrix", ...(pointer !== undefined ? { pointer } : {}) });
};

export function layoutRelMatrix(s: StudioDiagramV1, sheet: DiagramSheet): RelMatrixLayout {
  const L = latticeOf(sheet);
  const W = L.W;
  const specNodes = s.nodes ?? [];
  const rect = specNodes.some((n) => n.matrix_axis !== undefined);
  const rowNodes = rect ? specNodes.filter((n) => n.matrix_axis === "row") : specNodes;
  const colNodes = rect ? specNodes.filter((n) => n.matrix_axis === "col") : specNodes;
  if (rowNodes.length === 0 || colNodes.length === 0) refuse("matrix_axis: semua simpul atau tidak satu pun", "/nodes");

  const LX = W >= 166 ? 36 : 30;
  const free = W - LX - RIGHT_SLACK_MM;
  const CW = Math.min(CELL_MAX_MM, free / colNodes.length);
  if (CW < CELL_MIN_MM) {
    overCapacity(s, W, `sel matriks ${pyFixed(CW, 2)} mm < ${pyFixed(CELL_MIN_MM, 1)} mm pada ${W} mm`, "kolom matriks", "kolom", Math.floor(free / CELL_MIN_MM), colNodes.length, "/nodes");
  }

  // R7: column heads read upward; the longest sets the header, never above 40 mm. Row labels fit the label column.
  const cols0 = colNodes.map((n) => ({ id: n.id, label: labelOf(n), textMm: measure(labelOf(n), HEAD_PT) }));
  const rows0 = rowNodes.map((n) => ({ id: n.id, label: labelOf(n), textMm: measure(labelOf(n), HEAD_PT) }));
  const longCol = cols0.reduce((a, c) => (c.textMm > a.textMm ? c : a), cols0[0]);
  const headerMm = longCol.textMm + HEAD_GAP_MM;
  if (headerMm > HEADER_MAX_MM + 1e-9) {
    const i = specNodes.findIndex((n) => n.id === longCol.id);
    overCapacity(s, W, `kepala kolom '${longCol.id.slice(0, 64)}' butuh ${pyFixed(headerMm, 2)} mm`, "tinggi kepala kolom relmatrix", "mm", HEADER_MAX_MM, Number(headerMm.toFixed(2)), `/nodes/${i}/label`);
  }
  const rowMax = LX - HEAD_GAP_MM;
  const longRow = rows0.reduce((a, r) => (r.textMm > a.textMm ? r : a), rows0[0]);
  if (longRow.textMm > rowMax + 1e-9) {
    const i = specNodes.findIndex((n) => n.id === longRow.id);
    overCapacity(s, W, `label baris '${longRow.id.slice(0, 64)}' butuh ${pyFixed(longRow.textMm, 2)} mm`, "lebar label baris relmatrix", "mm", rowMax, Number(longRow.textMm.toFixed(2)), `/nodes/${i}/label`);
  }

  // Grid: top on the lattice below the header, so the anchors' snap moves rows as little as it can.
  const gx = LX;
  const gy = snapCeil(L.top + headerMm, L.y);
  const headerY = gy - headerMm;
  const rows: MatrixHead[] = rows0.map((r, i) => ({ ...r, at: gy + i * CW }));
  const cols: MatrixHead[] = cols0.map((c, j) => ({ ...c, at: gx + j * CW }));
  const grid: DiagramBox = { x: gx, y: gy, w: cols.length * CW, h: rows.length * CW };
  const rowAt = new Map(rows.map((r, i) => [r.id, i] as const));
  const colAt = new Map(cols.map((c, j) => [c.id, j] as const));

  const diagonal = rect ? [] : rows.map((r, i) => ({ id: r.id, x: gx + i * CW, y: r.at }));
  const cells: MatrixCell[] = (s.cells ?? []).map((c, k) => {
    const i = rowAt.get(c.row);
    const j = colAt.get(c.col);
    if (i === undefined || j === undefined) return refuse(`sel ${k + 1}: row/col harus id simpul (sumbu row/col)`, `/cells/${k}`);
    return {
      row: c.row,
      col: c.col,
      x: gx + j * CW,
      y: gy + i * CW,
      ...(c.value !== undefined ? { value: c.value } : {}),
      ...(c.mark !== undefined ? { mark: c.mark } : {}),
      fill: fillOf(c.value),
    };
  });

  // Clusters: a square outline on the diagonal around consecutive members (square matrix only, R4).
  const clusters: MatrixCluster[] = [];
  const zones: Record<string, DiagramBox> = {};
  if (!rect) {
    for (const [zi, z] of (s.zones ?? []).entries()) {
      const at = (z.members ?? []).map((m) => rowAt.get(m)).filter((v): v is number => v !== undefined);
      if (at.length === 0) continue;
      const first = Math.min(...at);
      const last = Math.max(...at);
      const box = { x: gx + first * CW, y: gy + first * CW, w: (last - first + 1) * CW, h: (last - first + 1) * CW };
      const id = String(z.id ?? zi + 1);
      clusters.push({ id, label: String(z.label ?? ""), first, last, box });
      zones[id] = box;
    }
  }

  // Lattice anchors (see header): row heads in the label column, `col` nodes over the header, inside the sheet.
  const nodes: Record<string, DiagramBox> = {};
  const headW = Math.max(L.x, snapFloor(LX - HEAD_GAP_MM, L.x));
  for (const r of rows) nodes[r.id] = { x: 0, y: r.at, w: headW, h: CW };
  if (rect) {
    const xMax = snapFloor(W - L.x, L.x);
    for (const c of cols) nodes[c.id] = { x: Math.min(snapFloor(c.at, L.x), xMax), y: headerY, w: L.x, h: headerMm };
  }
  const ordered: Record<string, DiagramBox> = {};
  for (const n of specNodes) if (nodes[n.id]) ordered[n.id] = nodes[n.id];

  const matrix: MatrixGeometry = { square: !rect, labelColMm: LX, cellMm: CW, headerY, headerMm, grid, rows, cols, diagonal, cells, clusters };
  return {
    nodes: ordered,
    ...(clusters.length > 0 ? { zones } : {}),
    widthMm: W,
    heightMm: sheetHeight(L, [...Object.values(ordered), grid]),
    family: "relmatrix",
    matrix,
  };
}
