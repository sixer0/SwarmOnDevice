/**
 * engine/diagram/fit — lint geometri keluaran diagram (FIG-02b, audit research/18 §2.3, §6 P1-10..13).
 *
 * Port tanpa browser dari metrik harness FIG-01 (`measure.mjs`) untuk SVG diagram Garis A.
 * Kotak teks ditaksir dengan `textfit` (tabel glif IBM Plex terkalibrasi Chromium, mono 0,6 em),
 * tinggi = em box Plex (ascent 1,025 / descent 0,275) disusutkan 12 % tinggi kotak di atas/bawah,
 * seperti `getBBox` + susut harness. Teks diagram sejajar sumbu; satu-satunya teks berputar (kepala kolom relmatrix,
 * `rotate(-90 cx cy)`, 1.3.8 F11-I) diputar seperempat putaran, jadi kotaknya tetap sejajar sumbu (`rotatedTextBox`).
 *
 * Sembilan jenis cacat (nama = harness):
 * - `textOverlap`: irisan dua kotak teks > 0,2 mm² dan > 8 % kotak terkecil (per pasangan elemen);
 * - `textOutside`: sudut kotak teks di luar viewBox > 0,3 mm;
 * - `lineThroughText`: titik sampel teks kena goresan konektor (`data-mark="link"`); label tepi
 *   berpita knockout (rect kertas tepat sebelum `<text>`) dikecualikan;
 * - `textOverNode`: titik sampel teks kena garis tepi simpul (`data-mark="node"` / `data-node`);
 * - `textExceedsNode`: teks yang pusatnya di dalam kotak `data-node` tetapi lebih lebar dari kotak itu;
 * - `edgeCross`: perpotongan sejati segmen konektor berbeda, di luar 0,6 mm dari ujung konektor;
 * - `edgeCollinear`: dua konektor berimpit pada garis yang sama > 1 mm;
 * - `edgeThroughNode`: segmen konektor menembus interior simpul bukan-ujung (susut 0,3 mm);
 * - `textStraddleMark` tidak berlaku (diagram tidak punya tanda isian data) dan tidak dihitung.
 * - `labelCollision` (Swarm 1.2.8 row 57c, C71/C86/C101/C102/C116/C119): the knockout band of an edge label covers an
 *   arrowhead, crosses a node outline, or crosses a container rule (lane rule, phase separator, pool border) that no
 *   connector runs along. In `score`, so auto-fit re-places the label.
 * - Swarm 1.2.8 row 68a (C166): `edgeThroughNode` also counts a connector through the body of its own end node;
 *   `edgeOutside` (stroke past the figure box) and `edgeEndOffNode` (target end on no node outline, e.g. a zone frame)
 *   are counted and fail FIGURE_FIT, outside `score` like the T-03 kinds (`connectorEnds`).
 *
 * Murni dan deterministik. Parser hanya memahami keluaran `Sheet`/`core/svg.ts` (atribut
 * ber-kutip ganda, angka mm, tanpa transform) — bukan parser SVG umum. Satu-satunya transform yang
 * dipetakan: `translate(...)` pada `<g data-symbol>` dan grup di dalamnya (petak lembar simbol,
 * row 150c / C144); teks di grup berskala (lencana simpul) tetap dilewati.
 */
import {
  attrsOf,
  bboxOf,
  type Box,
  boxQuad,
  inkSamples,
  INK_SHRINK,
  MM_PER_PT,
  OUTSIDE_MIN_MM,
  OVERLAP_MIN_FRAC,
  OVERLAP_MIN_MM2,
  pathPolylines,
  type Pt,
  segDist,
  unescXml as unesc,
} from "../../chart/core/svgscan";
import { FONT_ASCENT_EM, FONT_DESCENT_EM, measure } from "../../chart/core/textfit";
import { LATTICE_X, LATTICE_Y } from "../core/tokens";

export type { Box } from "../../chart/core/svgscan";

export type DiagramDefectKind =
  | "textOverlap"
  | "textOutside"
  | "lineThroughText"
  | "textOverNode"
  | "textExceedsNode"
  | "edgeCross"
  | "edgeCollinear"
  | "edgeThroughNode"
  | "edgeEntryCollision"
  | "stubSegment"
  | "arrowTangent"
  | "labelCollision"
  | "frameOutside"
  | "edgeOutside"
  | "edgeEndOffNode"
  | "edgeAlongOutline"
  | "edgeOverHeader"
  | "edgeDoublesBack"
  | "edgeSharedRun";

export const DIAGRAM_DEFECT_KINDS: readonly DiagramDefectKind[] = [
  "textOverlap",
  "textOutside",
  "lineThroughText",
  "textOverNode",
  "textExceedsNode",
  "edgeCross",
  "edgeCollinear",
  "edgeThroughNode",
  "edgeEntryCollision",
  "stubSegment",
  "arrowTangent",
  "labelCollision",
  "frameOutside",
  "edgeOutside",
  "edgeEndOffNode",
  "edgeAlongOutline",
  "edgeOverHeader",
  "edgeDoublesBack",
  "edgeSharedRun",
];

/**
 * Swarm 1.2.8 row 68a (C166 (2); user item 7, Visio minimum: everything inside the figure; kind `edgeOutside`, check id
 * GEOM_EDGE_OUTSIDE): a connector whose stroke (centre line plus half its width) runs past the figure box by more than
 * this (mm). A connector drawn on the figure edge (x = 0) has half its line clipped and, with the caption above, lies in
 * the caption band.
 */
const EDGE_OUTSIDE_MIN_MM = 0.05;

/**
 * Swarm 1.2.9 row 31 (AC-A09, register N9-020, N9-023, N9-024; C12 D-1: values fixed, no tuning after the Q1 sweep).
 * `edgeAlongOutline`: a connector segment (not the segment that ends on that node) that lies on an outline segment of
 * another node (`data-node` rect, polygon, path; a circle it runs tangent to) over at least `EDGE_ALONG_MIN_MM`, within
 * the connector's half width + the node's half stroke + `EDGE_ALONG_TOL_MM`. The reader takes such a run for part of
 * the node's border (1.2.8 B1: `tidak` ran 11.89 mm down the side of Data E). Container and zone frames are not nodes.
 */
/** @internal test seam */
export const EDGE_ALONG_MIN_MM = 1.0;
/** @internal test seam */
export const EDGE_ALONG_TOL_MM = 0.1;

/**
 * Swarm 1.2.9 row 32 (AC-A10a, register N9-026, N9-029; C12 D-1: value fixed, no tuning after the Q1 sweep).
 * `edgeOverHeader`: a connector stroke (centre line plus half its width) within this distance (mm) of the box of a
 * container header text (pool, lane, phase or group title: the bold tracked `table_header` signature, centre outside
 * every node). `lineThroughText` samples an inset grid, so a run along the end of a header (1.2.8 B1 at 128 mm: x 48.0
 * against `KOLAM X` from 47.92) passes between its samples. A header `lineThroughText` already reports is not counted
 * twice; `lineThroughText` itself is not widened (it is in `score` and auto-fit's ROUTE_KINDS).
 */
/** @internal test seam */
export const HEADER_CLEAR_MM = 0.3;

/**
 * Swarm 1.2.8 row 68a (C166 (4); kind `edgeEndOffNode`, check id GEOM_EDGE_END): a connector end (start or end, with or
 * without a head) farther than this (mm, beyond the outline's half stroke) from every node outline, and not inside a
 * node, ends on nothing (a container frame, the paper). The allowance covers the path trimmed under a filled head
 * (row 57b `headTrimMm`, under 1 mm). An end under the label block of an event (`data-label-pos="below"`) belongs to it.
 */
const EDGE_END_ON_NODE_MM = 1.2;
/** Row 48: a lifeline starts on the bottom side of its actor, corners included (mm; two-decimal SVG coordinates). */
const LIFELINE_AT_NODE_MM = 0.05;

/**
 * Swarm 1.2.8 row 68a (C166 (1), (3)): `edgeThroughNode` also counts a connector that runs through the body of its OWN
 * end node (a via leg entering the node and crossing its label, a straight route from one side across the box) at more
 * than this distance (mm) from the end that attaches it; the piece next to that end is how the connector meets the node.
 */
const OWN_NODE_END_MM = 1.5;

/**
 * Swarm 1.2.8 row 55c (C133, kind `frameOutside`, check id GEOM_FRAME_OUTSIDE): a container frame (pool or lane box,
 * lane / phase / pool rule, zone or group outline: unmarked stroked `<line>` / unfilled `<rect>` outside a symbol)
 * whose centre line runs past the figure box by more than this (mm) is clipped. Measured on the centre line, so a rule
 * drawn edge to edge (x 0..W) is inside.
 */
/** @internal test seam */
export const FRAME_OUTSIDE_MIN_MM = 0.05;

/**
 * Swarm 1.2.6 T-03 (register N-008..N-010). Thresholds of the three connector-end checks:
 * - `ENTRY_COLLISION_MM`: two connector ends on the same node border closer than this (one of them an
 *   entry, i.e. a polyline end) read as one point (`edgeEntryCollision`);
 * - `STUB_SEGMENT_MIN_MM`: a visible straight connector piece shorter than this that is not anchored at
 *   both ends (source border and arrowhead) reads as a stub leading nowhere (`stubSegment`);
 * - `ARROW_TANGENT_TOL_DEG`: an arrowhead whose last piece is within this angle of the border it lands on
 *   runs along the border instead of into it (`arrowTangent`).
 */
export const ENTRY_COLLISION_MM = 1.5;
/**
 * T-03 kinds: counted and failed by the gate, not part of `score` (see `DiagramGeomLint.score`). Swarm 1.2.8 row 68a: the
 * two connector-end kinds `edgeOutside` and `edgeEndOffNode` join them (auto-fit has no move that fixes a via or a glued
 * side; the figures it keeps today keep their bytes).
 */
const T03_KINDS: ReadonlySet<DiagramDefectKind> = new Set([
  "edgeEntryCollision",
  "stubSegment",
  "arrowTangent",
  "edgeOutside",
  "edgeEndOffNode",
  // Swarm 1.2.9 row 31 (AC-A09): outside `score` and auto-fit's ROUTE_KINDS, so no figure changes bytes.
  "edgeAlongOutline",
  // Swarm 1.2.9 row 32 (AC-A10a): same reason.
  "edgeOverHeader",
  // Swarm 1.2.9 row 33 (AC-A10b): same reason.
  "edgeDoublesBack",
  // Swarm 1.3.7 FX-4 (C75, F119-1): same reason; the router avoids it (build/route.ts `tierFacingSides`).
  "edgeSharedRun",
]);
export const STUB_SEGMENT_MIN_MM = 2.0;
/** Row 53 (H-TAG): tolerance of the tag-inside-outline check (0.01 mm output grid plus float noise). */
const TAG_OUTSIDE_MIN_MM = 0.05;
export const ARROW_TANGENT_TOL_DEG = 15;

export interface DiagramGeomDefect {
  kind: DiagramDefectKind;
  /** Teks yang terdampak (atau "tepi i" untuk cacat konektor). */
  text: string;
  other?: string;
  amount?: number;
}

export interface DiagramGeomLint {
  widthMm: number;
  heightMm: number;
  counts: Record<DiagramDefectKind, number>;
  defects: DiagramGeomDefect[];
  /**
   * Jumlah cacat tata letak (0 = bersih) yang dibandingkan auto-fit. T-03 (Swarm 1.2.6): the
   * connector-end kinds (`T03_KINDS`) are in `counts` and `defects` (the FIGURE_FIT gate fails them)
   * but not in `score`, so figures the engine builds today keep their auto-fit path byte for byte (U3).
   */
  score: number;
}

interface TextEl {
  text: string;
  box: Box;
  area: number;
  knock: boolean;
  samples: Pt[];
  /** Row 53 (H-TAG): anchor point (x, baseline) of a requirement-tag-like text (start or middle, bold, tracked). */
  tagAt?: Pt;
  /**
   * Swarm 1.2.8 row 54 (VIS-3a, §5.3, N8-480): index in `nodes` of the outline a text is the label block of (text inside
   * `<g data-label-pos="below">`, which follows its node's outline element).
   */
  belowOf?: number;
}

interface NodeShape {
  id: string | null;
  /** Garis tepi (polilinear tertutup atau terbuka) dan setengah tebal goresan. */
  outline: Pt[][];
  circle?: { cx: number; cy: number; r: number };
  /** Row 53 (H-TAG): corner radius of a rounded `<rect>` (stadium), read only by the tag containment check. */
  rx?: number;
  half: number;
  box: Box;
  /** Swarm 1.2.9 row 31: drawn with `stroke="none"` (the annotation's lint box); no visible outline to run along. */
  hidden?: boolean;
}

function onPolylines(p: Pt, pls: readonly (readonly Pt[])[], half: number): boolean {
  for (const pl of pls) for (let k = 0; k + 1 < pl.length; k++) if (segDist(p, pl[k], pl[k + 1]) <= half + 1e-9) return true;
  return false;
}

/** Sampel 7 x 3 di dalam kotak teks (inset seperti harness; primitif bersama `svgscan`). */
function samplesOf(b: Box): Pt[] {
  return inkSamples(boxQuad(b));
}

/** Kotak satu elemen `<text>` (gabungan semua baris tspan, seperti `getBBox`). */
export function textBlockBox(
  lines: ReadonlyArray<{ x: number; y: number; s: string; segs?: ReadonlyArray<{ s: string; bold: boolean }> }>,
  sizeMm: number,
  anchor: string,
  face: "struct" | "data",
  bold: boolean,
  trackMm: number,
): Box | null {
  const pt = sizeMm / MM_PER_PT;
  let x0 = Infinity;
  let x1 = -Infinity;
  let top = Infinity;
  let bot = -Infinity;
  let any = false;
  for (const ln of lines) {
    if (!ln.s.trim()) continue;
    any = true;
    // Row 124: a line made of inline runs (bold caption label + sentence) is measured run by run.
    const w = ln.segs ? ln.segs.reduce((sum, g) => sum + measure(g.s, pt, face, { bold: g.bold, trackMm }), 0) : measure(ln.s, pt, face, { bold, trackMm });
    const lx = anchor === "middle" ? ln.x - w / 2 : anchor === "end" ? ln.x - w : ln.x;
    x0 = Math.min(x0, lx);
    x1 = Math.max(x1, lx + w);
    top = Math.min(top, ln.y - FONT_ASCENT_EM * sizeMm);
    bot = Math.max(bot, ln.y + FONT_DESCENT_EM * sizeMm);
  }
  if (!any) return null;
  const sh = (bot - top) * INK_SHRINK;
  return [x0, top + sh, x1, bot - sh];
}

/**
 * Swarm 1.3.8 F11-I (row 69b request): the box of a text drawn with `transform="rotate(a cx cy)"`, a = -90 or 90 (the
 * relmatrix column heads, `data-rotate="-90"`): the axis-aligned box turned a quarter about (cx, cy), so it stays axis
 * aligned. Any other transform (or none) returns the box unchanged, as before.
 */
/** @internal test seam */
export function rotatedTextBox(b: Box, tr: string | undefined): Box {
  const m = tr && /^\s*rotate\(\s*(-?90)\s*[\s,]\s*([-+]?[\d.]+)\s*[\s,]\s*([-+]?[\d.]+)\s*\)\s*$/.exec(tr);
  if (!m) return b;
  const [cx, cy] = [Number(m[2]), Number(m[3])];
  const [x0, y0, x1, y1] = b;
  return m[1] === "-90"
    ? [cx + (y0 - cy), cy - (x1 - cx), cx + (y1 - cy), cy - (x0 - cx)]
    : [cx - (y1 - cy), cy + (x0 - cx), cx - (y0 - cy), cy + (x1 - cx)];
}

/**
 * Row 150c: offset of a transform that is only `translate(x[, y])` (absent = no offset); null for any
 * other transform (scale, matrix, rotate, a chain), whose coordinates the lint does not map.
 */
export function translateOnly(tr: string | undefined): [number, number] | null {
  if (tr === undefined || !tr.trim()) return [0, 0];
  const m = /^\s*translate\(\s*([-+]?[\d.]+(?:e[-+]?\d+)?)(?:\s*[\s,]\s*([-+]?[\d.]+(?:e[-+]?\d+)?))?\s*\)\s*$/i.exec(tr);
  if (!m) return null;
  const x = Number(m[1]);
  const y = m[2] !== undefined ? Number(m[2]) : 0;
  return Number.isFinite(x) && Number.isFinite(y) ? [x, y] : null;
}

interface Scan {
  W: number;
  H: number;
  texts: TextEl[];
  nodes: NodeShape[];
  links: Pt[][];
  linkHalf: number[];
  /** T-03: document order of each link (a knockout band drawn later hides it). */
  linkOrder: number[];
  /** Swarm 1.2.8 row 56 (VIS-4, OP-18-6): true for a link drawn with `data-route="curved"` (sampled Bezier). */
  linkCurved: boolean[];
  /** Swarm 1.2.8 row 57 (VIS-7, 01f §7 (a)): true for a link drawn with a `marker-start` head. */
  linkStart: boolean[];
  /** T-03: label knockout bands (paper rect right before a `<text>`) with their document order. */
  bands: { box: Box; order: number; text?: string }[];
  /** Row 57c: arrowhead of each link at its end / start (marker size in mm), null without a head. */
  linkHeads: Array<{ end: HeadSize | null; start: HeadSize | null }>;
  /** Row 57c: container rules (solid unmarked `<line>` / stroked unfilled `<rect>` sides: lane rules, phase separators, pool borders). */
  rules: Array<{ a: Pt; b: Pt; half: number }>;
  /**
   * Swarm 1.3.3 row 135 (ST-3 item 3): the four sides of each zone / group frame (dashed unfilled `<rect>` without mark or
   * node id) of a figure that draws its zone labels after the frames. Kept apart from `rules`: they are strict (no
   * "a connector runs along it" exemption) and `decorationOf` does not hand them on.
   */
  zoneRules: Array<{ a: Pt; b: Pt; half: number }>;
  /** Row 55c: container frames (also dashed zone / group outlines) as centre-line boxes, for `frameOutside`. */
  frames: Box[];
}

/** Row 57c: length and width (mm) of an arrowhead marker (`markerWidth` / `markerHeight` minus the 1 mm margins). */
export interface HeadSize {
  L: number;
  W: number;
}

function scan(svg: string): Scan {
  const root = /<svg\b[^>]*viewBox="([^"]+)"/.exec(svg);
  const vb = root ? root[1].trim().split(/[\s,]+/).map(Number) : [0, 0, 0, 0];
  const W = vb[2] ?? 0;
  const H = vb[3] ?? 0;
  const texts: TextEl[] = [];
  const nodes: NodeShape[] = [];
  const links: Pt[][] = [];
  const linkHalf: number[] = [];
  const linkOrder: number[] = [];
  const linkCurved: boolean[] = [];
  const linkStart: boolean[] = [];
  const bands: { box: Box; order: number; text?: string }[] = [];
  let pendingBand: { box: Box; order: number; text?: string } | null = null;
  const markers = new Map<string, HeadSize>();
  const linkHeads: Scan["linkHeads"] = [];
  const rules: Scan["rules"] = [];
  const zoneRules: Scan["zoneRules"] = [];
  // Row 135: a zone frame followed at once by its label text is a legacy flow (build/svg.ts draws frame, label per zone
  // only when `zoneClearOn` is false); those are frozen at their 1.2.5 bytes and reports (C10(a), C12), so no rule.
  let lastWasZoneFrame = false;
  const frames: Box[] = [];
  // Row 57c: a leader line is drawn right before its label band; it is not a container rule.
  let lastWasRule = false;
  let lastWasFrameLine = false;
  let inDefs = 0;
  // Row 150c (C144 A): one frame per open <g> inside a `data-symbol` group. A group whose transform is
  // only translate(...) (symbol-sheet cell, symbols/index.ts, sheet-fit.ts) prints at 1:1, so its text
  // (cell labels, letters drawn in the symbol) is read with the accumulated offset. A scaled group (node
  // badge, diagram/core/svg.ts nodeSymbolSvg) is cell units: its text stays skipped, as in row 124.
  const symStack: { read: boolean; dx: number; dy: number }[] = [];
  let prevKnock = false;
  // Row 54 (VIS-3a): node index of the open `<g data-label-pos="below">` (it holds only texts, so the next `</g>` closes it).
  let belowOf: number | null = null;
  const re = /<text\b([^>]*)>([\s\S]*?)<\/text>|<(\/?)([a-zA-Z]+)\b([^>]*?)(\/?)>/g;
  for (let k = re.exec(svg); k; k = re.exec(svg)) {
    if (k[1] !== undefined) {
      const knock = prevKnock;
      prevKnock = false;
      if (lastWasZoneFrame) zoneRules.splice(-4);
      lastWasZoneFrame = false;
      if (knock && pendingBand && !inDefs && !symStack.length) bands.push({ ...pendingBand, text: unesc(k[2].replace(/<[^>]+>/g, "")) });
      pendingBand = null;
      if (inDefs) continue;
      const sym = symStack.length ? symStack[symStack.length - 1] : null;
      if (sym && !sym.read) continue; // row 124: text of a scaled node symbol badge is symbol geometry
      const a = attrsOf(k[1]);
      const sizeMm = Number(a["font-size"] ?? 0);
      if (!(sizeMm > 0)) continue;
      const face = /mono/i.test(a["font-family"] ?? "") ? "data" : "struct";
      const bold = Number(a["font-weight"] ?? 400) >= 600;
      const track = Number(a["letter-spacing"] ?? 0) || 0;
      const anchor = a["text-anchor"] ?? "start";
      const body = k[2].replace(/<title>[\s\S]*?<\/title>/g, "");
      const ox = sym ? sym.dx : 0;
      const oy = sym ? sym.dy : 0;
      const x0 = Number(a.x ?? 0) + ox;
      const y0 = Number(a.y ?? 0) + oy;
      const spans = [...body.matchAll(/<tspan\b([^>]*)>([\s\S]*?)<\/tspan>/g)];
      const lines: { x: number; y: number; s: string; segs?: { s: string; bold: boolean }[] }[] = [];
      // Row 124 (CP-28/48): tspans without x, y and dy are inline runs of ONE line (the bold label of
      // a figure caption); the whole body is that line, measured run by run.
      const inline = spans.length > 0 && spans.every((sp) => {
        const sa = attrsOf(sp[1]);
        return sa.x === undefined && sa.y === undefined && sa.dy === undefined;
      });
      if (inline) {
        const segs: { s: string; bold: boolean }[] = [];
        let at = 0;
        for (const sp of spans) {
          const i = sp.index ?? 0;
          if (i > at) segs.push({ s: unesc(body.slice(at, i).replace(/<[^>]+>/g, "")), bold });
          segs.push({ s: unesc(sp[2].replace(/<[^>]+>/g, "")), bold: Number(attrsOf(sp[1])["font-weight"] ?? (bold ? 600 : 400)) >= 600 });
          at = i + sp[0].length;
        }
        if (at < body.length) segs.push({ s: unesc(body.slice(at).replace(/<[^>]+>/g, "")), bold });
        lines.push({ x: x0, y: y0, s: segs.map((g) => g.s).join(""), segs });
      } else if (spans.length) {
        let cy = y0;
        for (const sp of spans) {
          const sa = attrsOf(sp[1]);
          cy += Number(sa.dy ?? 0) || 0;
          lines.push({ x: sa.x !== undefined ? Number(sa.x) + ox : x0, y: sa.y !== undefined ? Number(sa.y) + oy : cy, s: unesc(sp[2]) });
        }
      } else lines.push({ x: x0, y: y0, s: unesc(body.replace(/<[^>]+>/g, "")) });
      const flat = textBlockBox(lines, sizeMm, anchor, face, bold, track);
      if (!flat) continue;
      const box = rotatedTextBox(flat, a.transform); // 1.3.8 F11-I: relmatrix column heads, rotate(-90 cx cy)
      // Row 53 (H-TAG): the tag (role table_header: weight 600, tracked) is the only bold tracked text a node draws.
      const tagLike = bold && track > 0 && (anchor === "start" || anchor === "middle") && lines.length === 1;
      texts.push({
        text: lines.map((l) => l.s).join(" "),
        box,
        area: Math.max(1e-9, (box[2] - box[0]) * (box[3] - box[1])),
        knock,
        samples: samplesOf(box),
        ...(tagLike ? { tagAt: [x0, y0] as Pt } : {}),
        ...(belowOf !== null ? { belowOf } : {}),
      });
      continue;
    }
    const closing = k[3] === "/";
    const tag = k[4];
    const selfClose = k[6] === "/";
    if (closing) {
      if (tag === "g" && belowOf !== null && !symStack.length) belowOf = null;
      if (tag === "defs") inDefs = Math.max(0, inDefs - 1);
      if (tag === "g" && symStack.length) symStack.pop();
      continue;
    }
    // Row 124 (CP-45): a node symbol badge (`<g data-symbol>`, scaled cell) is drawn inside its node;
    // its shapes are neither nodes nor connectors and its coordinates are cell units.
    // Row 150c: shapes stay skipped; texts are read when every group up to the symbol group is translate-only.
    if (tag === "g" && !selfClose && (symStack.length || /\bdata-symbol="/.test(k[5]))) {
      const parent = symStack.length ? symStack[symStack.length - 1] : { read: true, dx: 0, dy: 0 };
      const t = translateOnly(attrsOf(k[5]).transform);
      symStack.push(parent.read && t ? { read: true, dx: parent.dx + t[0], dy: parent.dy + t[1] } : { read: false, dx: 0, dy: 0 });
      continue;
    }
    if (symStack.length) continue;
    if (tag === "g" && !selfClose && /\bdata-label-pos="below"/.test(k[5]) && nodes.length) {
      belowOf = nodes.length - 1;
      continue;
    }
    if (tag === "defs" && !selfClose) {
      inDefs++;
      prevKnock = false;
      continue;
    }
    if (inDefs && tag === "marker") {
      // Row 57c: arrowhead size of each marker id (core/svg.ts arrowMarkerSvg: width L + 2, height W + 2).
      const ma = attrsOf(k[5]);
      const mw = Number(ma.markerWidth ?? NaN);
      const mh = Number(ma.markerHeight ?? NaN);
      if (ma.id && Number.isFinite(mw) && Number.isFinite(mh)) markers.set(ma.id, { L: Math.max(0, mw - 2), W: Math.max(0, mh - 2) });
    }
    if (inDefs || tag === "svg" || tag === "g" || tag === "title" || tag === "tspan") continue;
    const a = attrsOf(k[5]);
    const wasRule = lastWasRule;
    lastWasRule = false;
    const wasFrameLine = lastWasFrameLine;
    lastWasFrameLine = false;
    lastWasZoneFrame = false;
    // pita knockout: rect berisi tanpa goresan/tanda tepat sebelum <text> (core/svg labelKnockoutSvg)
    prevKnock =
      tag === "rect" &&
      a["data-mark"] === undefined &&
      a["data-node"] === undefined &&
      a.stroke === undefined &&
      a.fill !== undefined &&
      a.fill !== "none" &&
      !(Number(a.x ?? 0) === 0 && Number(a.y ?? 0) === 0 && Math.abs(Number(a.width ?? 0) - W) < 1e-6);
    pendingBand = prevKnock
      ? { box: [Number(a.x ?? 0), Number(a.y ?? 0), Number(a.x ?? 0) + Number(a.width ?? 0), Number(a.y ?? 0) + Number(a.height ?? 0)], order: k.index }
      : null;
    if (prevKnock && wasRule) rules.pop(); // row 57c: the line before a band is its leader
    if (prevKnock && wasFrameLine) frames.pop(); // row 55c: same leader, not a frame
    const mark = a["data-mark"];
    const nodeId = a["data-node"];
    // Row 55c: container frames, dashed or solid. A hair solid rect is a node's offset shadow, not a frame.
    if (mark === undefined && nodeId === undefined && a.stroke !== undefined && a.stroke !== "none") {
      const sw = Number(a["stroke-width"] ?? 0) || 0;
      if (tag === "line") {
        const x1 = Number(a.x1 ?? 0), y1 = Number(a.y1 ?? 0), x2 = Number(a.x2 ?? 0), y2 = Number(a.y2 ?? 0);
        frames.push([Math.min(x1, x2), Math.min(y1, y2), Math.max(x1, x2), Math.max(y1, y2)]);
        lastWasFrameLine = true;
      } else if (tag === "rect" && (a.fill === undefined || a.fill === "none") && (sw > 0.3 || a["stroke-dasharray"] !== undefined)) {
        const x = Number(a.x ?? 0), y = Number(a.y ?? 0);
        frames.push([x, y, x + Number(a.width ?? 0), y + Number(a.height ?? 0)]);
        // Row 135: a dashed frame is a zone or group outline (build/svg.ts zone loop); a band on one of its sides is a
        // `labelCollision`, so the default pipeline enters the fit pass, where row 42's `zoneFrameRules` moves the label.
        if (a["stroke-dasharray"] !== undefined) {
          const c: Pt[] = [[x, y], [x + Number(a.width ?? 0), y], [x + Number(a.width ?? 0), y + Number(a.height ?? 0)], [x, y + Number(a.height ?? 0)]];
          for (let i = 0; i < 4; i++) zoneRules.push({ a: c[i], b: c[(i + 1) % 4], half: sw / 2 });
          lastWasZoneFrame = true;
        }
      }
    }
    // Row 57c: container rules = solid decoration without a mark (lane rules, phase separators, pool borders).
    if (mark === undefined && nodeId === undefined && a.stroke !== undefined && a.stroke !== "none" && a["stroke-dasharray"] === undefined) {
      const half = (Number(a["stroke-width"] ?? 0) || 0) / 2;
      if (tag === "line") {
        rules.push({ a: [Number(a.x1 ?? 0), Number(a.y1 ?? 0)], b: [Number(a.x2 ?? 0), Number(a.y2 ?? 0)], half });
        lastWasRule = true;
        continue;
      }
      // a pool border is a primary-stroke rect; a hair rect (the `shadowed` node's offset shadow) is not a rule
      if (tag === "rect" && (a.fill === undefined || a.fill === "none") && half * 2 > 0.3) {
        const x = Number(a.x ?? 0);
        const y = Number(a.y ?? 0);
        const w = Number(a.width ?? 0);
        const h = Number(a.height ?? 0);
        const c: Pt[] = [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
        for (let i = 0; i < 4; i++) rules.push({ a: c[i], b: c[(i + 1) % 4], half });
        continue;
      }
    }
    if (mark === "link" && tag === "path") {
      const pl = pathPolylines(a.d ?? "");
      if (pl.length && pl[0].length >= 2) {
        links.push(pl[0].map((p) => [p[0], p[1]] as Pt));
        linkHalf.push((Number(a["stroke-width"] ?? 0) || 0) / 2);
        linkOrder.push(k.index);
        linkCurved.push(a["data-route"] === "curved");
        linkStart.push(a["marker-start"] !== undefined);
        const head = (v: string | undefined): HeadSize | null => {
          const m = v ? /url\(#([^)]+)\)/.exec(v) : null;
          return m ? (markers.get(m[1]) ?? null) : null;
        };
        linkHeads.push({ end: head(a["marker-end"]), start: head(a["marker-start"]) });
      }
      continue;
    }
    if (mark !== "node" && nodeId === undefined) continue;
    const half = (Number(a["stroke-width"] ?? 0) || 0) / 2;
    let outline: Pt[][] = [];
    let circle: NodeShape["circle"];
    let rx: number | undefined;
    if (tag === "rect") {
      const x = Number(a.x ?? 0);
      const y = Number(a.y ?? 0);
      const w = Number(a.width ?? 0);
      const h = Number(a.height ?? 0);
      outline = [[[x, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y]]];
      if (Number(a.rx ?? 0) > 0) rx = Math.min(Number(a.rx), w / 2, h / 2);
    } else if (tag === "polygon") {
      const v = (a.points ?? "").trim().split(/[\s,]+/).map(Number);
      const pts: Pt[] = [];
      for (let i = 0; i + 1 < v.length; i += 2) pts.push([v[i], v[i + 1]]);
      if (pts.length) outline = [[...pts, pts[0]]];
    } else if (tag === "path") {
      outline = pathPolylines(a.d ?? "").map((pl) => pl.map((p) => [p[0], p[1]] as Pt));
    } else if (tag === "circle") {
      circle = { cx: Number(a.cx ?? 0), cy: Number(a.cy ?? 0), r: Number(a.r ?? 0) };
    } else if (tag === "line") {
      outline = [[[Number(a.x1 ?? 0), Number(a.y1 ?? 0)], [Number(a.x2 ?? 0), Number(a.y2 ?? 0)]]];
    } else continue;
    const box: Box = circle
      ? [circle.cx - circle.r, circle.cy - circle.r, circle.cx + circle.r, circle.cy + circle.r]
      : bboxOf(outline.flat());
    if (!Number.isFinite(box[0])) continue;
    nodes.push({ id: nodeId ?? null, outline, circle, ...(rx !== undefined ? { rx } : {}), half, box, ...(a.stroke === "none" ? { hidden: true } : {}) });
  }
  return { W, H, texts, nodes, links, linkHalf, linkOrder, linkCurved, linkStart, bands, linkHeads, rules, zoneRules, frames };
}

function segX(a: Pt, b: Pt, c: Pt, d: Pt): Pt | null {
  const den = (b[0] - a[0]) * (d[1] - c[1]) - (b[1] - a[1]) * (d[0] - c[0]);
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c[0] - a[0]) * (d[1] - c[1]) - (c[1] - a[1]) * (d[0] - c[0])) / den;
  const u = ((c[0] - a[0]) * (b[1] - a[1]) - (c[1] - a[1]) * (b[0] - a[0])) / den;
  if (t <= 1e-6 || t >= 1 - 1e-6 || u <= 1e-6 || u >= 1 - 1e-6) return null;
  return [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])];
}

/** Jumlah persilangan sejati dan pasangan segmen berimpit di antara polilinear konektor. */
export function edgeConflicts(polys: ReadonlyArray<ReadonlyArray<Pt>>): { cross: number; collinear: number } {
  let cross = 0;
  let collinear = 0;
  const near = (p: Pt, q: Pt) => Math.hypot(p[0] - q[0], p[1] - q[1]) < 0.6;
  for (let i = 0; i < polys.length; i++) {
    for (let j = i + 1; j < polys.length; j++) {
      const P = polys[i];
      const Q = polys[j];
      const ends = [P[0], P[P.length - 1], Q[0], Q[Q.length - 1]];
      for (let a = 0; a + 1 < P.length; a++) {
        for (let b = 0; b + 1 < Q.length; b++) {
          const x = segX(P[a], P[a + 1], Q[b], Q[b + 1]);
          if (x && !ends.some((e) => near(e, x))) cross++;
          const A = P[a];
          const B = P[a + 1];
          const C = Q[b];
          const D = Q[b + 1];
          const hor = Math.abs(A[1] - B[1]) < 1e-6 && Math.abs(C[1] - D[1]) < 1e-6 && Math.abs(A[1] - C[1]) < 0.15;
          const ver = Math.abs(A[0] - B[0]) < 1e-6 && Math.abs(C[0] - D[0]) < 1e-6 && Math.abs(A[0] - C[0]) < 0.15;
          if (hor || ver) {
            const k = hor ? 0 : 1;
            const lo = Math.max(Math.min(A[k], B[k]), Math.min(C[k], D[k]));
            const hi = Math.min(Math.max(A[k], B[k]), Math.max(C[k], D[k]));
            if (hi - lo > 1.0) collinear++;
          }
        }
      }
    }
  }
  return { cross, collinear };
}

// ── T-03 (Swarm 1.2.6): connector ends ─────────────────────────────────────

/** Bend angle below which two consecutive polyline steps count as one straight piece (sampled curves). */
const STRAIGHT_TURN_DEG = 20;
/** A visible piece shorter than this is a sliver under a band edge, not a mark the reader sees. */
const SLIVER_MM = 0.25;
/** A connector end farther than this (plus half the node stroke) from every node outline is not on a border. */
const ON_BORDER_MM = 0.6;

/** Polyline without repeated points and with nearly straight steps merged (bends only). */
function straightPieces(pl: readonly Pt[]): Pt[] {
  const pts: Pt[] = [];
  for (const p of pl) {
    const q = pts[pts.length - 1];
    if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) pts.push(p);
  }
  if (pts.length < 3) return pts;
  const out: Pt[] = [pts[0]];
  for (let i = 1; i + 1 < pts.length; i++) {
    const a = out[out.length - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const turn = Math.abs(angleDeg(b[0] - a[0], b[1] - a[1], c[0] - b[0], c[1] - b[1]));
    if (turn >= STRAIGHT_TURN_DEG) out.push(b);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Unsigned angle between two direction vectors, 0..180 degrees. */
function angleDeg(ax: number, ay: number, bx: number, by: number): number {
  const la = Math.hypot(ax, ay);
  const lb = Math.hypot(bx, by);
  if (la < 1e-9 || lb < 1e-9) return 0;
  const c = Math.max(-1, Math.min(1, (ax * bx + ay * by) / (la * lb)));
  return (Math.acos(c) * 180) / Math.PI;
}

/** Parameter interval [t0, t1] of segment a-b inside box b (Liang-Barsky), or null. */
function clipT(a: Pt, b: Pt, box: Box): [number, number] | null {
  let t0 = 0;
  let t1 = 1;
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const ps = [-dx, dx, -dy, dy];
  const qs = [a[0] - box[0], box[2] - a[0], a[1] - box[1], box[3] - a[1]];
  for (let i = 0; i < 4; i++) {
    if (Math.abs(ps[i]) < 1e-12) {
      if (qs[i] < 0) return null;
      continue;
    }
    const r = qs[i] / ps[i];
    if (ps[i] < 0) t0 = Math.max(t0, r);
    else t1 = Math.min(t1, r);
    if (t0 > t1) return null;
  }
  return t1 - t0 > 1e-9 ? [t0, t1] : null;
}

/** Visible sub-intervals of [0, 1] after removing the covered intervals. */
function visibleT(covered: [number, number][]): [number, number][] {
  const c = [...covered].sort((p, q) => p[0] - q[0]);
  const out: [number, number][] = [];
  let at = 0;
  for (const [s, e] of c) {
    if (s > at) out.push([at, s]);
    at = Math.max(at, e);
  }
  if (at < 1) out.push([at, 1]);
  return out;
}

/** Distance from p to the nearest outline of node n (circle: to its rim). */
function borderDist(p: Pt, n: NodeShape): number {
  if (n.circle) return Math.abs(Math.hypot(p[0] - n.circle.cx, p[1] - n.circle.cy) - n.circle.r);
  let d = Infinity;
  for (const pl of n.outline) for (let k = 0; k + 1 < pl.length; k++) d = Math.min(d, segDist(p, pl[k], pl[k + 1]));
  return d;
}

/** Node whose border carries p (nearest within tolerance), or -1. */
function borderNodeOf(p: Pt, nodes: readonly NodeShape[]): number {
  let best = -1;
  let bd = Infinity;
  nodes.forEach((n, i) => {
    if (p[0] < n.box[0] - 2 || p[0] > n.box[2] + 2 || p[1] < n.box[1] - 2 || p[1] > n.box[3] + 2) return;
    const d = borderDist(p, n);
    if (d <= n.half + ON_BORDER_MM && d < bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}

/**
 * T-03 `edgeEntryCollision`: two connector ends on the border of the same node closer than
 * `ENTRY_COLLISION_MM`, at least one of them an entry (polyline end). Two exits sharing one port
 * (a fan-out) are not counted.
 */
function entryCollisions(links: ReadonlyArray<ReadonlyArray<Pt>>, nodes: readonly NodeShape[]): Array<{ a: number; b: number; node: number; gap: number }> {
  const ends: { p: Pt; link: number; entry: boolean; node: number }[] = [];
  links.forEach((pl, i) => {
    if (pl.length < 2) return;
    for (const [p, entry] of [[pl[pl.length - 1], true], [pl[0], false]] as const) {
      const node = borderNodeOf(p, nodes);
      if (node >= 0) ends.push({ p, link: i, entry, node });
    }
  });
  const out: Array<{ a: number; b: number; node: number; gap: number }> = [];
  for (let i = 0; i < ends.length; i++) {
    for (let j = i + 1; j < ends.length; j++) {
      const A = ends[i];
      const B = ends[j];
      if (A.link === B.link || A.node !== B.node || !(A.entry || B.entry)) continue;
      const gap = Math.hypot(A.p[0] - B.p[0], A.p[1] - B.p[1]);
      if (gap < ENTRY_COLLISION_MM) out.push({ a: A.link, b: B.link, node: A.node, gap });
    }
  }
  return out;
}

/**
 * T-03 `stubSegment`: short connector pieces that lead nowhere. The connector is cut into visible
 * straight pieces (bends of the polyline and label knockout bands drawn over it end a piece). A piece
 * is a stub when it is shorter than `STUB_SEGMENT_MIN_MM` and
 *  (a) it is a jog: a polyline step between two bends;
 *  (b) it floats: both of its ends are under label bands;
 *  (c) it is a tick: one end on the source border or the arrowhead, the other under a band, and it is
 *      shorter than half the threshold;
 *  (d) it is detached: it leaves the source border into a band and the connector comes out of the band
 *      turned or displaced sideways by more than half a lattice column (`LATTICE_X` / 2), so the reader cannot
 *      join the two. A label sitting on a straight or half-column jog (the accepted rev 210 figure,
 *      fixture t03_n1) is not a stub.
 * Calibration (row 25): F1 fixtures t03_k1..k7 each give at least one stub; t03_n1/n2 give none.
 * Swarm 1.2.8 row 56 (VIS-4, 01f §7 (b), OP-18-6): on a link with `data-route="curved"` only the first and the last
 * straight piece are checked. Its `CURVE_SAMPLES` steps merge into pieces of about `STRAIGHT_TURN_DEG`, whose length
 * is the sampling of one smooth curve, not a routing stub.
 */
function stubSegments(
  links: ReadonlyArray<ReadonlyArray<Pt>>,
  bandsOver: ReadonlyArray<ReadonlyArray<Box>>,
  curved: ReadonlyArray<boolean> = [],
): Array<{ link: number; length: number }> {
  type End = "src" | "head" | "bend" | "cut";
  interface Piece { a: Pt; b: Pt; st: End; en: End; jog: boolean; len: number }
  const out: Array<{ link: number; length: number }> = [];
  links.forEach((raw, li) => {
    const pl = straightPieces(raw);
    const pieces: Piece[] = [];
    for (let s = 0; s + 1 < pl.length; s++) {
      if (curved[li] && s > 0 && s + 2 < pl.length) continue; // row 56: interior piece of a sampled curve
      const a = pl[s];
      const b = pl[s + 1];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-9) continue;
      const covered: [number, number][] = [];
      for (const box of bandsOver[li] ?? []) {
        const t = clipT(a, b, box);
        if (t) covered.push(t);
      }
      const jog = s > 0 && s + 2 < pl.length;
      for (const [t0, t1] of visibleT(covered)) {
        const at = (t: number): Pt => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
        pieces.push({
          a: at(t0),
          b: at(t1),
          st: t0 < 1e-9 ? (s === 0 ? "src" : "bend") : "cut",
          en: t1 > 1 - 1e-9 ? (s + 2 === pl.length ? "head" : "bend") : "cut",
          jog: jog && t0 < 1e-9 && t1 > 1 - 1e-9,
          len: (t1 - t0) * len,
        });
      }
    }
    pieces.forEach((p, k) => {
      if (p.len < SLIVER_MM || p.len >= STUB_SEGMENT_MIN_MM) return;
      const anchored = (e: End) => e === "src" || e === "head";
      let stub = p.jog || (p.st === "cut" && p.en === "cut");
      if (!stub && ((anchored(p.st) && p.en === "cut") || (p.st === "cut" && anchored(p.en)))) stub = p.len < STUB_SEGMENT_MIN_MM / 2;
      if (!stub && p.st === "src" && p.en === "cut" && k + 1 < pieces.length) {
        const n = pieces[k + 1];
        const ux = (p.b[0] - p.a[0]) / p.len;
        const uy = (p.b[1] - p.a[1]) / p.len;
        const turned = angleDeg(ux, uy, n.b[0] - n.a[0], n.b[1] - n.a[1]) >= STRAIGHT_TURN_DEG;
        const side = Math.abs(ux * (n.a[1] - p.b[1]) - uy * (n.a[0] - p.b[0]));
        stub = turned || side > LATTICE_X / 2 + 0.1;
      }
      if (stub) out.push({ link: li, length: p.len });
    });
  });
  return out;
}

/**
 * T-03 `arrowTangent`: a connector whose last straight piece lands on a node border within
 * `ARROW_TANGENT_TOL_DEG` of that border's direction (it runs along the border, or into a corner
 * along the next side, instead of meeting the border head-on).
 * Swarm 1.2.8 row 57 (VIS-7, 01f §7 (a)): a link with a start head (`marker-start`) is checked at its first piece too,
 * read from the start backwards (a second entry for the same link when both ends graze a border).
 */
function arrowTangents(
  links: ReadonlyArray<ReadonlyArray<Pt>>,
  nodes: readonly NodeShape[],
  starts: ReadonlyArray<boolean> = [],
): Array<{ link: number; node: number; deg: number }> {
  const out: Array<{ link: number; node: number; deg: number }> = [];
  const ends = links.flatMap((raw, li) => (starts[li] ? [{ raw, li }, { raw: [...raw].reverse(), li }] : [{ raw, li }]));
  ends.forEach(({ raw, li }) => {
    const pl = straightPieces(raw);
    if (pl.length < 2) return;
    const e = pl[pl.length - 1];
    const p = pl[pl.length - 2];
    const dx = e[0] - p[0];
    const dy = e[1] - p[1];
    const ni = borderNodeOf(e, nodes);
    if (ni < 0) return;
    const n = nodes[ni];
    const tol = n.half + ON_BORDER_MM;
    let worst = Infinity;
    if (n.circle) {
      // tangent of a circle at e is normal to the radius
      worst = 90 - angleDeg(dx, dy, e[0] - n.circle.cx, e[1] - n.circle.cy);
      worst = Math.abs(worst);
    } else {
      for (const ol of n.outline) {
        for (let k = 0; k + 1 < ol.length; k++) {
          if (segDist(e, ol[k], ol[k + 1]) > tol) continue;
          const sx = ol[k + 1][0] - ol[k][0];
          const sy = ol[k + 1][1] - ol[k][1];
          if (Math.hypot(sx, sy) < 1e-9) continue;
          const d = angleDeg(dx, dy, sx, sy);
          worst = Math.min(worst, Math.min(d, 180 - d));
        }
      }
    }
    if (worst <= ARROW_TANGENT_TOL_DEG) out.push({ link: li, node: ni, deg: worst });
  });
  return out;
}

/** Row 53 (H-TAG): ray-cast point-in-polygon on a closed ring (the last point may repeat the first). */
function inRing(p: Pt, ring: readonly Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/**
 * Row 53 (H-TAG, 01f §5.4): how far (mm) the point lies outside the region the node outline encloses (0 inside), or
 * null when the outline encloses no area (bus rail, open path). Circle and rounded rect exact; else the outline ring.
 */
function outsideRegion(p: Pt, n: NodeShape): number | null {
  if (n.circle) return Math.max(0, Math.hypot(p[0] - n.circle.cx, p[1] - n.circle.cy) - n.circle.r);
  if (n.rx !== undefined) {
    const [x0, y0, x1, y1] = n.box;
    const r = n.rx;
    const qx = Math.max(x0 + r - p[0], 0, p[0] - (x1 - r));
    const qy = Math.max(y0 + r - p[1], 0, p[1] - (y1 - r));
    return Math.max(0, Math.hypot(qx, qy) - r);
  }
  const ring = n.outline[0];
  if (!ring || n.outline.length !== 1 || ring.length < 4) return null;
  const distinct = new Set(ring.map((q) => `${q[0]},${q[1]}`));
  if (distinct.size < 3) return null;
  if (inRing(p, ring)) return 0;
  let d = Infinity;
  for (let k = 0; k < ring.length; k++) d = Math.min(d, segDist(p, ring[k], ring[(k + 1) % ring.length]));
  return d;
}

/**
 * Row 68a (C166): connector checks that read the ends.
 * - `edgeEndOffNode`: the target end (and a start with a head) farther than `EDGE_END_ON_NODE_MM` from every node
 *   outline, not inside a node, not under an event's label block and not on a sequence lifeline;
 * - `edgeThroughNode` (other = the end node): a sample of the connector strictly inside the body of a node it ends on, more
 *   than `OWN_NODE_END_MM` from that end (other nodes are checked in `lintDiagramGeometry`);
 * - `edgeOutside`: the stroke past the figure box by more than `EDGE_OUTSIDE_MIN_MM`.
 */
function connectorEnds(
  W: number,
  H: number,
  links: ReadonlyArray<ReadonlyArray<Pt>>,
  linkHalf: readonly number[],
  linkStart: readonly boolean[],
  nodes: readonly NodeShape[],
  texts: readonly TextEl[],
  frames: readonly Box[],
): DiagramGeomDefect[] {
  const out: DiagramGeomDefect[] = [];
  // a sequence lifeline (unmarked vertical line hanging from a node's bottom) carries the messages that end on it.
  // Swarm 1.3.3 row 48 (ST-3 item 8): the node's own x extent counts, edges included. The sequence layout snaps the
  // actor box and the lifeline to the lattice separately, so with 4 actors on 128 mm or 5 on 166 mm the lifeline hangs
  // from a bottom corner of its actor (x = box edge); the strict test dropped those lifelines and every message end on
  // them was refused as `edgeEndOffNode`. A vertical line beside a node (not touching its bottom side) is still none.
  const lifelines = frames.filter(
    (f) =>
      Math.abs(f[2] - f[0]) < 1e-6 &&
      f[3] > f[1] &&
      nodes.some((n) => n.id !== null && Math.abs(f[1] - n.box[3]) < 0.1 && f[0] >= n.box[0] - LIFELINE_AT_NODE_MM && f[0] <= n.box[2] + LIFELINE_AT_NODE_MM),
  );
  const onLifeline = (p: Pt) => lifelines.some((f) => Math.abs(p[0] - f[0]) <= EDGE_END_ON_NODE_MM && p[1] >= f[1] - 1e-6 && p[1] <= f[3] + 1e-6);
  // an event's label block (texts after its outline in `<g data-label-pos="below">`) extends the node downwards
  const ext = nodes.map((n): Box => [...n.box] as Box);
  for (const t of texts) {
    if (t.belowOf === undefined || !ext[t.belowOf]) continue;
    const b = ext[t.belowOf];
    ext[t.belowOf] = [Math.min(b[0], t.box[0]), b[1], Math.max(b[2], t.box[2]), Math.max(b[3], t.box[3])];
  }
  const named = nodes.map((n, i) => ({ n, i })).filter(({ n }) => n.id !== null);
  const deep = (p: Pt, n: NodeShape): boolean => {
    if (p[0] <= n.box[0] || p[0] >= n.box[2] || p[1] <= n.box[1] || p[1] >= n.box[3]) return false;
    const o = outsideRegion(p, n);
    if (o === null) return p[0] > n.box[0] + 0.3 && p[0] < n.box[2] - 0.3 && p[1] > n.box[1] + 0.3 && p[1] < n.box[3] - 0.3;
    return o === 0 && borderDist(p, n) > n.half + 0.3;
  };
  /** Index (in `nodes`) of the node an end attaches to, or -1. */
  const attach = (p: Pt): number => {
    const own = attachTo(p, named);
    // a node part without an id (a bus rail, an inner line) still carries the end
    return own >= 0 ? own : attachTo(p, nodes.map((n, i) => ({ n, i })).filter(({ n }) => n.id === null));
  };
  const attachTo = (p: Pt, cands: ReadonlyArray<{ n: NodeShape; i: number }>): number => {
    let best = -1;
    let bd = Infinity;
    for (const { n, i } of cands) {
      const e = ext[i];
      const tol = n.half + EDGE_END_ON_NODE_MM;
      const below = e[3] > n.box[3] + 1e-6 ? LATTICE_Y : 0;
      if (p[0] < e[0] - tol || p[0] > e[2] + tol || p[1] < e[1] - tol || p[1] > e[3] + below + tol) continue;
      let d = borderDist(p, n);
      if (outsideRegion(p, n) === 0) d = 0;
      // under the label block of an event / gateway: the end sits on its cell bottom, within one lattice row of the block
      if (e[3] > n.box[3] + 1e-6 && p[0] >= e[0] - tol && p[0] <= e[2] + tol && p[1] >= n.box[3] && p[1] <= e[3] + LATTICE_Y + tol) d = Math.min(d, 0);
      if (d <= tol && d < bd) {
        bd = d;
        best = i;
      }
    }
    return best;
  };
  links.forEach((P, li) => {
    if (P.length < 2) return;
    const name = `konektor ${li}`;
    const ends: Array<[Pt, number]> = [[P[0], attach(P[0])], [P[P.length - 1], attach(P[P.length - 1])]];
    // the target end (and a start that carries a head) must sit on a node
    for (const [p, ni] of linkStart[li] ? ends : ends.slice(1)) {
      if (ni < 0 && !onLifeline(p)) out.push({ kind: "edgeEndOffNode", text: name, other: `${p[0].toFixed(2)}, ${p[1].toFixed(2)}` });
    }
    // through its own end node(s)
    const own = [...new Set(ends.map(([, ni]) => ni).filter((ni) => ni >= 0))];
    for (const ni of own) {
      const n = nodes[ni];
      const near = ends.filter(([, k]) => k === ni).map(([p]) => p);
      let hit = false;
      for (let a = 0; a + 1 < P.length && !hit; a++) {
        for (let q = 0; q <= 24; q++) {
          const t = q / 24;
          const s: Pt = [P[a][0] + (P[a + 1][0] - P[a][0]) * t, P[a][1] + (P[a + 1][1] - P[a][1]) * t];
          if (near.some((e) => Math.hypot(s[0] - e[0], s[1] - e[1]) <= OWN_NODE_END_MM)) continue;
          if (deep(s, n)) {
            hit = true;
            break;
          }
        }
      }
      if (hit) out.push({ kind: "edgeThroughNode", text: name, other: n.id ?? "" });
    }
    // outside the figure box
    const hw = linkHalf[li] ?? 0;
    let over = 0;
    for (const p of P) over = Math.max(over, -p[0] + hw, p[0] + hw - W, -p[1] + hw, p[1] + hw - H);
    if (over > EDGE_OUTSIDE_MIN_MM) out.push({ kind: "edgeOutside", text: name, other: `lembar ${W.toFixed(1)} x ${H.toFixed(1)}`, amount: Number(over.toFixed(2)) });
  });
  return out;
}

// ── Row 57c (Swarm 1.2.8, C71/C86/C101/C102/C116/C119): edge label placement ──────────────────────────

/**
 * Row 57c: rules and text boxes of SVG decoration fragments (frame lines, headers), read by the lint's own scanner so the
 * label placement and the check agree on what a container rule is.
 */
export function decorationOf(parts: readonly string[], widthMm: number): { rules: Array<{ a: Pt; b: Pt; half: number }>; texts: Box[] } {
  const sc = scan(`<svg viewBox="0 0 ${widthMm} 10000">${parts.join("")}</svg>`);
  return { rules: sc.rules, texts: sc.texts.map((t) => t.box) };
}

/** Row 57c: a band edge closer than this to an obstacle is not counted (0.01 mm output grid plus float noise). */
const LABEL_COLLISION_EPS_MM = 0.05;

/**
 * Row 57c: the region an arrowhead covers: a quadrilateral from just past the tip back `L` along the last piece, `W` wide
 * (plus 0.1 mm), for the head at the end of `pl` (reverse `pl` for a start head). Null for a zero-length polyline.
 */
export function headQuad(pl: readonly Pt[], head: HeadSize): Pt[] | null {
  const e = pl[pl.length - 1];
  let p: Pt | undefined;
  for (let i = pl.length - 2; i >= 0; i--) {
    if (Math.hypot(pl[i][0] - e[0], pl[i][1] - e[1]) > 1e-6) {
      p = pl[i];
      break;
    }
  }
  if (!p) return null;
  const len = Math.hypot(e[0] - p[0], e[1] - p[1]);
  const ux = (e[0] - p[0]) / len;
  const uy = (e[1] - p[1]) / len;
  const hw = head.W / 2 + 0.1;
  const tip: Pt = [e[0] + ux * 0.2, e[1] + uy * 0.2];
  const base: Pt = [e[0] - ux * head.L, e[1] - uy * head.L];
  return [
    [tip[0] - uy * hw, tip[1] + ux * hw],
    [tip[0] + uy * hw, tip[1] - ux * hw],
    [base[0] + uy * hw, base[1] - ux * hw],
    [base[0] - uy * hw, base[1] + ux * hw],
  ];
}

/** Row 57c: a convex polygon and an axis-aligned box overlap (separating axis test). */
export function polyHitsBox(poly: readonly Pt[], b: Box): boolean {
  const xs = poly.map((q) => q[0]);
  const ys = poly.map((q) => q[1]);
  if (Math.max(...xs) <= b[0] || Math.min(...xs) >= b[2] || Math.max(...ys) <= b[1] || Math.min(...ys) >= b[3]) return false;
  const corners: Pt[] = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const c = poly[(i + 1) % poly.length];
    const nx = -(c[1] - a[1]);
    const ny = c[0] - a[0];
    const pp = poly.map((q) => q[0] * nx + q[1] * ny);
    const bp = corners.map((q) => q[0] * nx + q[1] * ny);
    if (Math.max(...pp) <= Math.min(...bp) + 1e-9 || Math.max(...bp) <= Math.min(...pp) + 1e-9) return false;
  }
  return true;
}

/** Row 57c: segment a-b, thickened by `half`, crosses the inside of box `b`. */
function segInBox(a: Pt, c: Pt, half: number, b: Box): boolean {
  return clipT(a, c, [b[0] - half, b[1] - half, b[2] + half, b[3] + half]) !== null;
}

/** Row 57c: the rim of circle (cx, cy, r) thickened by `half` passes through box `b`. */
function circleInBox(cx: number, cy: number, r: number, half: number, b: Box): boolean {
  const nx = Math.min(Math.max(cx, b[0]), b[2]);
  const ny = Math.min(Math.max(cy, b[1]), b[3]);
  const near = Math.hypot(nx - cx, ny - cy);
  const far = Math.max(...[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(([x, y]) => Math.hypot(x - cx, y - cy)));
  return near < r + half && far > r - half;
}

/**
 * Row 57c: the part of an axis-aligned rule inside a band that is NOT under a connector running along it (a label on a
 * connector that follows a lane rule hides only what the connector already covers). Non-axis rules always count.
 */
function ruleVisibleInBand(r: { a: Pt; b: Pt; half: number }, band: Box, links: ReadonlyArray<ReadonlyArray<Pt>>): boolean {
  const t = clipT(r.a, r.b, [band[0] - r.half, band[1] - r.half, band[2] + r.half, band[3] + r.half]);
  if (!t) return false;
  const hor = Math.abs(r.a[1] - r.b[1]) < 1e-6;
  const ver = Math.abs(r.a[0] - r.b[0]) < 1e-6;
  if (!hor && !ver) return true;
  const k = hor ? 0 : 1;
  const at = (u: number) => r.a[k] + (r.b[k] - r.a[k]) * u;
  const lo = Math.min(at(t[0]), at(t[1]));
  const hi = Math.max(at(t[0]), at(t[1]));
  const line = hor ? r.a[1] : r.a[0];
  const cover: [number, number][] = [];
  for (const pl of links) {
    for (let i = 0; i + 1 < pl.length; i++) {
      const p = pl[i];
      const q = pl[i + 1];
      const along = hor ? Math.abs(p[1] - q[1]) < 1e-6 && Math.abs(p[1] - line) < 0.3 : Math.abs(p[0] - q[0]) < 1e-6 && Math.abs(p[0] - line) < 0.3;
      if (along) cover.push([Math.min(p[k], q[k]), Math.max(p[k], q[k])]);
    }
  }
  cover.sort((x, y) => x[0] - y[0]);
  let at0 = lo;
  for (const [s, e] of cover) {
    if (s > at0 + LABEL_COLLISION_EPS_MM) break;
    at0 = Math.max(at0, e);
  }
  return at0 < hi - LABEL_COLLISION_EPS_MM;
}

/**
 * Row 57c (N8 request, `GEOM_LABEL_COLLISION`): for every edge-label knockout band (shrunk by `LABEL_COLLISION_EPS_MM`):
 * an arrowhead it covers (`headQuad`), the first node outline it crosses, the first container rule visible inside it.
 */
function labelCollisions(
  bands: ReadonlyArray<{ box: Box; text?: string }>,
  links: ReadonlyArray<ReadonlyArray<Pt>>,
  heads: ReadonlyArray<{ end: HeadSize | null; start: HeadSize | null }>,
  nodes: readonly NodeShape[],
  rules: ReadonlyArray<{ a: Pt; b: Pt; half: number }>,
  zoneRules: ReadonlyArray<{ a: Pt; b: Pt; half: number }>,
): Array<{ text: string; other: string }> {
  const out: Array<{ text: string; other: string }> = [];
  const e = LABEL_COLLISION_EPS_MM;
  const quads: Array<{ q: Pt[]; link: number }> = [];
  links.forEach((pl, i) => {
    const h = heads[i];
    if (!h) return;
    if (h.end) {
      const q = headQuad(pl, h.end);
      if (q) quads.push({ q, link: i });
    }
    if (h.start) {
      const q = headQuad([...pl].reverse(), h.start);
      if (q) quads.push({ q, link: i });
    }
  });
  for (const band of bands) {
    const b: Box = [band.box[0] + e, band.box[1] + e, band.box[2] - e, band.box[3] - e];
    if (b[2] <= b[0] || b[3] <= b[1]) continue;
    const text = band.text ?? "";
    const head = quads.find((h) => polyHitsBox(h.q, b));
    if (head) out.push({ text, other: `kepala panah konektor ${head.link}` });
    const node = nodes.find((n) => {
      if (n.box[2] + n.half < b[0] || n.box[0] - n.half > b[2] || n.box[3] + n.half < b[1] || n.box[1] - n.half > b[3]) return false;
      if (n.circle) return circleInBox(n.circle.cx, n.circle.cy, n.circle.r, n.half, b);
      return n.outline.some((pl) => pl.some((p, k) => k + 1 < pl.length && segInBox(p, pl[k + 1], n.half, b)));
    });
    if (node) out.push({ text, other: node.id ?? "garis tepi simpul" });
    // Row 135: a zone frame side counts wherever it meets the band, also under a connector that follows it (as the
    // placement's strict rule, fit/labels.ts `ruleCrosses`); one finding per band.
    if (rules.some((r) => ruleVisibleInBand(r, b, links)) || zoneRules.some((r) => clipT(r.a, r.b, [b[0] - r.half, b[1] - r.half, b[2] + r.half, b[3] + r.half]) !== null))
      out.push({ text, other: "garis wadah" });
  }
  return out;
}

/**
 * Swarm 1.2.9 row 31 (AC-A09, N9-020): length (mm) of segment a-b that lies along the outline of node n, within `tol`
 * of it. Polyline outlines: per outline segment, the part of a-b whose projection falls on it and whose two ends are
 * within `tol` of it (distance to a segment is convex along a line, so the whole part is); the parts are joined.
 * Circle: the part of a-b within `tol` of the rim (a connector tangent to the circle), sampled every 0.05 mm.
 */
function alongLength(a: Pt, b: Pt, n: NodeShape, tol: number): number {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (L < 1e-9) return 0;
  const ux = (b[0] - a[0]) / L;
  const uy = (b[1] - a[1]) / L;
  const at = (t: number): Pt => [a[0] + ux * t, a[1] + uy * t];
  if (n.circle) {
    const c = n.circle;
    const steps = Math.max(1, Math.ceil(L / 0.05));
    let len = 0;
    for (let i = 0; i < steps; i++) {
      const p = at(((i + 0.5) * L) / steps);
      if (Math.abs(Math.hypot(p[0] - c.cx, p[1] - c.cy) - c.r) <= tol) len += L / steps;
    }
    return len;
  }
  const parts: [number, number][] = [];
  for (const ol of n.outline) {
    for (let k = 0; k + 1 < ol.length; k++) {
      const c = ol[k];
      const d = ol[k + 1];
      const tc = (c[0] - a[0]) * ux + (c[1] - a[1]) * uy;
      const td = (d[0] - a[0]) * ux + (d[1] - a[1]) * uy;
      const t0 = Math.max(0, Math.min(tc, td));
      const t1 = Math.min(L, Math.max(tc, td));
      if (t1 - t0 < 1e-9) continue;
      if (segDist(at(t0), c, d) <= tol && segDist(at(t1), c, d) <= tol) parts.push([t0, t1]);
    }
  }
  parts.sort((p, q) => p[0] - q[0]);
  let len = 0;
  let end = -Infinity;
  for (const [s, e] of parts) {
    if (e <= end) continue;
    len += e - Math.max(s, end);
    end = e;
  }
  return len;
}

/**
 * Swarm 1.2.9 row 31 (AC-A09, N9-020): connectors that run along the outline of another node (see `EDGE_ALONG_MIN_MM`).
 * Each straight step of a connector is measured against each visible `data-node` outline; the first step is not
 * measured against the node its start lies on, the last step not against the node its end lies on (box grown by
 * `EDGE_END_ON_NODE_MM`; how a connector meets its own end node is `arrowTangent`). One entry per connector and node,
 * with the longest run.
 */
function edgesAlongOutlines(
  links: ReadonlyArray<ReadonlyArray<Pt>>,
  linkHalf: readonly number[],
  nodes: readonly NodeShape[],
): Array<{ link: number; node: number; length: number }> {
  const out: Array<{ link: number; node: number; length: number }> = [];
  const on = (p: Pt, n: NodeShape) =>
    p[0] >= n.box[0] - EDGE_END_ON_NODE_MM && p[0] <= n.box[2] + EDGE_END_ON_NODE_MM && p[1] >= n.box[1] - EDGE_END_ON_NODE_MM && p[1] <= n.box[3] + EDGE_END_ON_NODE_MM;
  links.forEach((raw, li) => {
    const pts: Pt[] = [];
    for (const p of raw) {
      const q = pts[pts.length - 1];
      if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) pts.push(p);
    }
    if (pts.length < 2) return;
    const lb = bboxOf(pts);
    nodes.forEach((n, ni) => {
      if (n.id === null || n.hidden) return;
      const tol = (linkHalf[li] ?? 0) + n.half + EDGE_ALONG_TOL_MM;
      if (lb[2] + tol < n.box[0] || lb[0] - tol > n.box[2] || lb[3] + tol < n.box[1] || lb[1] - tol > n.box[3]) return;
      const fromHere = on(pts[0], n);
      const toHere = on(pts[pts.length - 1], n);
      let best = 0;
      for (let k = 0; k + 1 < pts.length; k++) {
        if ((k === 0 && fromHere) || (k + 2 === pts.length && toHere)) continue;
        best = Math.max(best, alongLength(pts[k], pts[k + 1], n, tol));
      }
      if (best >= EDGE_ALONG_MIN_MM - 1e-9) out.push({ link: li, node: ni, length: best });
    });
  });
  return out;
}

/**
 * Swarm 1.2.9 row 32 (AC-A10a, N9-026): connectors over or at the edge of a container header text (see
 * `HEADER_CLEAR_MM`). A header is a bold tracked one-line text (`tagAt`, the `table_header` signature) without a knockout
 * band whose box centre lies in no node box (a requirement tag inside a node is not a header). Headers in `skip` (already
 * reported by `lineThroughText`) are left out. One entry per header and connector.
 */
function edgesOverHeaders(
  texts: readonly TextEl[],
  links: ReadonlyArray<ReadonlyArray<Pt>>,
  linkHalf: readonly number[],
  nodes: readonly NodeShape[],
  skip: ReadonlySet<number>,
): Array<{ text: number; link: number }> {
  const out: Array<{ text: number; link: number }> = [];
  texts.forEach((t, ti) => {
    if (!t.tagAt || t.knock || skip.has(ti)) return;
    const b = t.box;
    const cx = (b[0] + b[2]) / 2;
    const cy = (b[1] + b[3]) / 2;
    if (nodes.some((n) => n.id !== null && cx > n.box[0] && cx < n.box[2] && cy > n.box[1] && cy < n.box[3])) return;
    links.forEach((pl, li) => {
      const grow = HEADER_CLEAR_MM + (linkHalf[li] ?? 0);
      for (let k = 0; k + 1 < pl.length; k++) {
        if (segInBox(pl[k], pl[k + 1], grow, b)) {
          out.push({ text: ti, link: li });
          return;
        }
      }
    });
  });
  return out;
}

/**
 * Swarm 1.2.9 row 33 (AC-A10b, N9-031): connectors that double back on themselves. After repeated vertices are removed,
 * two consecutive segments that are collinear (sine of the angle between them at most 1e-3, the 0.01 mm output grid)
 * and point in opposite directions, of any length. 1.2.8 B4: a via clamped at the figure edge sends `masuk` up to
 * y 2.38 and straight back down over its own stroke. An SVG-side predicate: the router's `doublesBack` (build/route.ts)
 * is not imported across the engine boundary. One entry per connector (the first reversal): the turning point and the
 * shorter of the two legs (the spur).
 */
function edgesDoublingBack(links: ReadonlyArray<ReadonlyArray<Pt>>): Array<{ link: number; at: Pt; length: number }> {
  const out: Array<{ link: number; at: Pt; length: number }> = [];
  links.forEach((raw, li) => {
    const pts: Pt[] = [];
    for (const p of raw) {
      const q = pts[pts.length - 1];
      if (!q || Math.hypot(p[0] - q[0], p[1] - q[1]) > 1e-6) pts.push(p);
    }
    for (let k = 1; k + 1 < pts.length; k++) {
      const ux = pts[k][0] - pts[k - 1][0];
      const uy = pts[k][1] - pts[k - 1][1];
      const vx = pts[k + 1][0] - pts[k][0];
      const vy = pts[k + 1][1] - pts[k][1];
      const lu = Math.hypot(ux, uy);
      const lv = Math.hypot(vx, vy);
      if (ux * vx + uy * vy < 0 && Math.abs(ux * vy - uy * vx) <= 1e-3 * lu * lv) {
        out.push({ link: li, at: pts[k], length: Math.min(lu, lv) });
        return;
      }
    }
  });
  return out;
}

/**
 * Swarm 1.3.7 FX-4 (C75, F119-1; kind `edgeSharedRun`, check id GEOM_EDGE_SHARED). Two different connectors whose
 * straight axis-parallel pieces lie on one line (centre lines within `SHARED_RUN_AXIS_MM`) and meet end to end or
 * overlap by at most `SHARED_RUN_OVERLAP_MM` (a longer overlap is `edgeCollinear`), with a gap of at most
 * `SHARED_RUN_GAP_MM`, read as ONE line: 12.3 at 166 mm drew `core -> nvr` down x 101.33 to y 147.64 and `vms -> ops`
 * on from there, so the picture said VMS -> Rekam and Inti -> Konsol. Each piece is at least `SHARED_RUN_PIECE_MM`.
 * Exempt: a bundle (the two connectors start at the same node or end at the same node: the joined line still names
 * the right ends) and a meeting point on a node (inside its box grown by `SHARED_RUN_NODE_MM`: `edgeEntryCollision`
 * owns ends that meet on a border). `ends` = start and end node key per connector (undefined = unknown, never a
 * bundle); `onNode` = meeting-point test (absent = none). One entry per connector pair: the meeting point and the
 * length of the line the reader sees (both pieces). Shared by the lint and the router (build/route.ts).
 */
/** @internal test seam */
export const SHARED_RUN_AXIS_MM = 0.15;
/** @internal test seam */
export const SHARED_RUN_GAP_MM = 0.6;
/** @internal test seam */
export const SHARED_RUN_OVERLAP_MM = 1.0;
/** @internal test seam */
export const SHARED_RUN_PIECE_MM = 1.0;
const SHARED_RUN_NODE_MM = 1.2;

export function sharedRuns(
  links: ReadonlyArray<ReadonlyArray<Pt>>,
  ends?: ReadonlyArray<readonly [string | undefined, string | undefined] | undefined>,
  onNode?: (p: Pt) => boolean,
): Array<{ a: number; b: number; at: Pt; length: number }> {
  type Piece = { vertical: boolean; c: number; lo: number; hi: number };
  const pieces = links.map((pl) => {
    const P = straightPieces(pl);
    const out: Piece[] = [];
    for (let k = 0; k + 1 < P.length; k++) {
      const dx = Math.abs(P[k + 1][0] - P[k][0]);
      const dy = Math.abs(P[k + 1][1] - P[k][1]);
      const vertical = dx <= SHARED_RUN_AXIS_MM && dy >= SHARED_RUN_PIECE_MM;
      if (!vertical && !(dy <= SHARED_RUN_AXIS_MM && dx >= SHARED_RUN_PIECE_MM)) continue;
      const ax = vertical ? 1 : 0;
      out.push({ vertical, c: (P[k][1 - ax] + P[k + 1][1 - ax]) / 2, lo: Math.min(P[k][ax], P[k + 1][ax]), hi: Math.max(P[k][ax], P[k + 1][ax]) });
    }
    return out;
  });
  const out: Array<{ a: number; b: number; at: Pt; length: number }> = [];
  for (let i = 0; i < links.length; i++) {
    for (let j = i + 1; j < links.length; j++) {
      const ei = ends?.[i];
      const ej = ends?.[j];
      if (ei && ej && ((ei[0] !== undefined && ei[0] === ej[0]) || (ei[1] !== undefined && ei[1] === ej[1]))) continue;
      let hit: { at: Pt; length: number } | undefined;
      for (const p of pieces[i]) {
        for (const q of pieces[j]) {
          if (p.vertical !== q.vertical || Math.abs(p.c - q.c) > SHARED_RUN_AXIS_MM) continue;
          const gap = Math.max(p.lo, q.lo) - Math.min(p.hi, q.hi); // < 0: overlap
          if (gap > SHARED_RUN_GAP_MM || -gap > SHARED_RUN_OVERLAP_MM) continue;
          const m = (Math.max(p.lo, q.lo) + Math.min(p.hi, q.hi)) / 2;
          const at: Pt = p.vertical ? [p.c, m] : [m, p.c];
          if (onNode?.(at)) continue;
          hit = { at, length: Math.max(p.hi, q.hi) - Math.min(p.lo, q.lo) };
          break;
        }
        if (hit) break;
      }
      if (hit) out.push({ a: i, b: j, at: [Number(hit.at[0].toFixed(2)), Number(hit.at[1].toFixed(2))], length: hit.length });
    }
  }
  return out;
}

function emptyCounts(): Record<DiagramDefectKind, number> {
  return {
    textOverlap: 0,
    textOutside: 0,
    lineThroughText: 0,
    textOverNode: 0,
    textExceedsNode: 0,
    edgeCross: 0,
    edgeCollinear: 0,
    edgeThroughNode: 0,
    edgeEntryCollision: 0,
    stubSegment: 0,
    arrowTangent: 0,
    labelCollision: 0,
    frameOutside: 0,
    edgeOutside: 0,
    edgeEndOffNode: 0,
    edgeAlongOutline: 0,
    edgeOverHeader: 0,
    edgeDoublesBack: 0,
    edgeSharedRun: 0,
  };
}

/** Lint geometri SVG diagram (tanpa browser). `score` = jumlah semua cacat. */
export function lintDiagramGeometry(svg: string): DiagramGeomLint {
  const { W, H, texts, nodes, links, linkHalf, linkOrder, linkCurved, linkStart, bands, linkHeads, rules, zoneRules, frames } = scan(svg);
  const defects: DiagramGeomDefect[] = [];
  // teks-teks
  for (let i = 0; i < texts.length; i++) {
    for (let j = i + 1; j < texts.length; j++) {
      const A = texts[i].box;
      const B = texts[j].box;
      const w = Math.min(A[2], B[2]) - Math.max(A[0], B[0]);
      const h = Math.min(A[3], B[3]) - Math.max(A[1], B[1]);
      if (w <= 0 || h <= 0) continue;
      const inter = w * h;
      if (inter > OVERLAP_MIN_MM2 && inter > OVERLAP_MIN_FRAC * Math.min(texts[i].area, texts[j].area)) {
        defects.push({ kind: "textOverlap", text: texts[i].text, other: texts[j].text, amount: Number(inter.toFixed(2)) });
      }
    }
  }
  for (const t of texts) {
    const [x0, y0, x1, y1] = t.box;
    const over = Math.max(0, -x0, x1 - W, -y0, y1 - H);
    if (over > OUTSIDE_MIN_MM) defects.push({ kind: "textOutside", text: t.text, amount: Number(over.toFixed(2)) });
    // Row 53 (H-TAG, 01f §5.4): a requirement tag whose anchor lies in a node's box must have its ink inside that
    // node's outline (stadium corner, diamond side, cylinder lid); else `textOutside` naming the node.
    const at = t.tagAt;
    if (!at || over > OUTSIDE_MIN_MM) continue;
    const host = nodes.find((n) => n.id !== null && at[0] > n.box[0] && at[0] < n.box[2] && at[1] > n.box[1] && at[1] < n.box[3]);
    if (!host) continue;
    const corners: Pt[] = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    const out = corners.map((c) => outsideRegion(c, host));
    if (out.some((v) => v === null)) continue;
    const worst = Math.max(...(out as number[]));
    if (worst > TAG_OUTSIDE_MIN_MM) defects.push({ kind: "textOutside", text: t.text, other: host.id ?? "", amount: Number(worst.toFixed(2)) });
  }
  // teks x konektor / garis tepi simpul
  const throughText = new Set<number>(); // Swarm 1.2.9 row 32: texts `lineThroughText` reports
  for (const [ti, t] of texts.entries()) {
    const b = t.box;
    if (!t.knock) {
      const hit = links.some((pl, li) => {
        const hw = linkHalf[li];
        const bb = bboxOf(pl);
        if (bb[2] + hw < b[0] || bb[0] - hw > b[2] || bb[3] + hw < b[1] || bb[1] - hw > b[3]) return false;
        return t.samples.some((p) => onPolylines(p, [pl], hw));
      });
      if (hit) {
        defects.push({ kind: "lineThroughText", text: t.text });
        throughText.add(ti);
      }
    }
    const overNode = nodes.find((n) => {
      if (n.box[2] + n.half < b[0] || n.box[0] - n.half > b[2] || n.box[3] + n.half < b[1] || n.box[1] - n.half > b[3]) return false;
      if (n.circle) {
        const c = n.circle;
        return t.samples.some((p) => Math.abs(Math.hypot(p[0] - c.cx, p[1] - c.cy) - c.r) <= n.half + 1e-9);
      }
      return t.samples.some((p) => onPolylines(p, n.outline, n.half));
    });
    const over = overNode !== undefined;
    // Row 54 (VIS-3a): a label-below text names the node whose outline it touches.
    if (over) defects.push({ kind: "textOverNode", text: t.text, ...(t.belowOf !== undefined ? { other: overNode.id ?? "" } : {}) });
    // Row 54 (VIS-3a, §5.3): a label-below block lies wholly under its own outline (stroke included) and inside no
    // other node; else `textOverNode` naming the node it overlaps. Its host is the cell, not the outline box, so the
    // `textExceedsNode` test below (centre inside a node box) does not apply to it.
    if (t.belowOf !== undefined) {
      const own = nodes[t.belowOf];
      // Row 57c (C86): a block wholly right of its outline (label beside the circle) is placed, not overlapping.
      const beside = own !== undefined && b[0] >= own.box[2] + own.half - 1e-6;
      if (own && !over && !beside && b[1] < own.box[3] + own.half - 1e-6 && b[0] < own.box[2] + own.half && b[2] > own.box[0] - own.half) {
        defects.push({ kind: "textOverNode", text: t.text, other: own.id ?? "" });
      }
      const hit = nodes.find((n, ni) => ni !== t.belowOf && n.id !== null && b[0] < n.box[2] + n.half && b[2] > n.box[0] - n.half && b[1] < n.box[3] + n.half && b[3] > n.box[1] - n.half);
      if (hit) defects.push({ kind: "textOverNode", text: t.text, other: hit.id ?? "" });
      continue;
    }
    const cx = (b[0] + b[2]) / 2;
    const cy = (b[1] + b[3]) / 2;
    const host = nodes.find((n) => n.id !== null && cx > n.box[0] && cx < n.box[2] && cy > n.box[1] && cy < n.box[3]);
    if (host) {
      const ex = Math.max(0, host.box[0] - b[0], b[2] - host.box[2]);
      if (ex > 0.3) defects.push({ kind: "textExceedsNode", text: t.text, amount: Number(ex.toFixed(2)) });
    }
  }
  // konektor
  const { cross, collinear } = edgeConflicts(links);
  for (let k = 0; k < cross; k++) defects.push({ kind: "edgeCross", text: "konektor" });
  for (let k = 0; k < collinear; k++) defects.push({ kind: "edgeCollinear", text: "konektor" });
  const rects = nodes.filter((n) => n.id !== null);
  links.forEach((P, i) => {
    const s = P[0];
    const e = P[P.length - 1];
    for (const r of rects) {
      const inf = 1.2;
      const isEnd = [s, e].some((p) => p[0] >= r.box[0] - inf && p[0] <= r.box[2] + inf && p[1] >= r.box[1] - inf && p[1] <= r.box[3] + inf);
      if (isEnd) continue;
      const x0 = r.box[0] + 0.3;
      const y0 = r.box[1] + 0.3;
      const x1 = r.box[2] - 0.3;
      const y1 = r.box[3] - 0.3;
      let hit = false;
      for (let a = 0; a + 1 < P.length && !hit; a++) {
        for (let q = 0; q <= 24; q++) {
          const t = q / 24;
          const x = P[a][0] + (P[a + 1][0] - P[a][0]) * t;
          const y = P[a][1] + (P[a + 1][1] - P[a][1]) * t;
          if (x > x0 && x < x1 && y > y0 && y < y1) {
            hit = true;
            break;
          }
        }
      }
      if (hit) defects.push({ kind: "edgeThroughNode", text: `konektor ${i}`, other: r.id ?? "" });
    }
  });
  // T-03 (Swarm 1.2.6): connector ends
  const nodeName = (i: number) => nodes[i]?.id ?? `simpul ${i}`;
  for (const c of entryCollisions(links, nodes)) {
    defects.push({ kind: "edgeEntryCollision", text: `konektor ${c.a}`, other: `konektor ${c.b} @ ${nodeName(c.node)}`, amount: Number(c.gap.toFixed(2)) });
  }
  const bandsOver = links.map((_, i) => bands.filter((b) => b.order > linkOrder[i]).map((b) => b.box));
  for (const s of stubSegments(links, bandsOver, linkCurved)) {
    defects.push({ kind: "stubSegment", text: `konektor ${s.link}`, amount: Number(s.length.toFixed(2)) });
  }
  for (const t of arrowTangents(links, nodes, linkStart)) {
    defects.push({ kind: "arrowTangent", text: `konektor ${t.link}`, other: nodeName(t.node), amount: Number(t.deg.toFixed(1)) });
  }
  // Row 57c: label bands against arrowheads, node outlines and container rules.
  for (const c of labelCollisions(bands, links, linkHeads, nodes, rules, zoneRules)) {
    defects.push({ kind: "labelCollision", text: c.text, other: c.other });
  }
  // Row 55c (C133): a container frame clipped by the figure box (pool past the edge at 128 mm).
  for (const f of frames) {
    const over = Math.max(-f[0], f[2] - W, -f[1], f[3] - H);
    if (over > FRAME_OUTSIDE_MIN_MM) {
      const at = `x ${f[0].toFixed(2)}..${f[2].toFixed(2)}, y ${f[1].toFixed(2)}..${f[3].toFixed(2)} (lembar ${W.toFixed(1)} x ${H.toFixed(1)})`;
      defects.push({ kind: "frameOutside", text: "bingkai wadah", other: at, amount: Number(over.toFixed(2)) });
    }
  }
  // Row 68a (C166): connector ends on their nodes, never through their own node, and inside the figure.
  for (const d of connectorEnds(W, H, links, linkHalf, linkStart, nodes, texts, frames)) defects.push(d);
  // Swarm 1.2.9 row 31 (AC-A09): a connector running along another node's outline.
  for (const a of edgesAlongOutlines(links, linkHalf, nodes)) {
    defects.push({ kind: "edgeAlongOutline", text: `konektor ${a.link}`, other: nodeName(a.node), amount: Number(a.length.toFixed(2)) });
  }
  // Swarm 1.2.9 row 32 (AC-A10a): a connector over or at the edge of a pool, lane, phase or group header text.
  for (const h of edgesOverHeaders(texts, links, linkHalf, nodes, throughText)) {
    defects.push({ kind: "edgeOverHeader", text: texts[h.text].text, other: `konektor ${h.link}` });
  }
  // Swarm 1.2.9 row 33 (AC-A10b): a connector that doubles back on itself (e.g. a via clamped at the figure edge).
  for (const r of edgesDoublingBack(links)) {
    defects.push({ kind: "edgeDoublesBack", text: `konektor ${r.link}`, other: `x ${r.at[0].toFixed(2)}, y ${r.at[1].toFixed(2)}`, amount: Number(r.length.toFixed(2)) });
  }
  // Swarm 1.3.7 FX-4 (C75, F119-1): two different connectors drawn as one line (collinear pieces that meet or barely
  // overlap). A connector's start and end node is the first node whose box (grown 1.2 mm) holds that end.
  {
    const keyed = nodes.map((n, ni) => ({ n, key: n.id ?? `#${ni}` })).filter((x) => x.n.id !== null && !x.n.hidden);
    const inBox = (p: Pt, b: Box, g: number) => p[0] >= b[0] - g && p[0] <= b[2] + g && p[1] >= b[1] - g && p[1] <= b[3] + g;
    const endKey = (p: Pt | undefined) => (p ? keyed.find((x) => inBox(p, x.n.box, SHARED_RUN_NODE_MM))?.key : undefined);
    const ends = links.map((pl, li) => (linkCurved[li] ? undefined : ([endKey(pl[0]), endKey(pl[pl.length - 1])] as const)));
    const straight = links.map((pl, li) => (linkCurved[li] ? [] : pl));
    for (const r of sharedRuns(straight, ends, (p) => keyed.some((x) => inBox(p, x.n.box, SHARED_RUN_NODE_MM)))) {
      defects.push({ kind: "edgeSharedRun", text: `konektor ${r.a}`, other: `konektor ${r.b} @ x ${r.at[0].toFixed(2)}, y ${r.at[1].toFixed(2)}`, amount: Number(r.length.toFixed(2)) });
    }
  }
  const counts = emptyCounts();
  for (const d of defects) counts[d.kind]++;
  return { widthMm: W, heightMm: H, counts, defects, score: defects.filter((d) => !T03_KINDS.has(d.kind)).length };
}

/**
 * Swarm 1.3.8 row 130h (F126-1): the sequence message ends, read against the spec. The SVG lint above sees a message
 * that ends on the WRONG lifeline as a valid end (1.3.7 drew `k3 -> k3` as an arrow onto the next lifeline, lint 0), so
 * this check pairs each routed message with its spec edge (same order, `edges[]`): the start must lie on the sender's
 * lifeline x and the end on the target's (a self-message on its own), within `EDGE_END_ON_NODE_MM`. Each miss is an
 * `edgeEndOffNode` naming the message and the lifeline it should end on; build/svg.ts refuses the figure (GEOM_EDGE_END).
 */
export function sequenceMessageEndDefects(
  edges: ReadonlyArray<{ from: string; to: string }>,
  lifelines: ReadonlyArray<{ id: string; x: number }>,
  paths: ReadonlyArray<{ points: ReadonlyArray<readonly [number, number]> }>,
): DiagramGeomDefect[] {
  const xOf = new Map(lifelines.map((l) => [l.id, l.x]));
  return paths.flatMap((p, i): DiagramGeomDefect[] => {
    const e = edges[i];
    const a = p.points[0];
    const b = p.points[p.points.length - 1];
    if (!e || !a || !b) return [];
    const off = (pt: readonly [number, number], id: string) => {
      const x = xOf.get(id);
      return x === undefined || Math.abs(pt[0] - x) > EDGE_END_ON_NODE_MM;
    };
    if (!off(a, e.from) && !off(b, e.to)) return [];
    return [{ kind: "edgeEndOffNode", text: `pesan ${i + 1} (${e.from} -> ${e.to})`, other: `ujung ${b[0].toFixed(2)}, ${b[1].toFixed(2)} bukan pada garis kehidupan ${e.to}` }];
  });
}
