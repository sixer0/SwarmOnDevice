/**
 * Swarm 1.3.8 row 70a (F11-B 3.3.2, register section 3): the `timeline` layout. Axis band on top (status label row when
 * `status_at` is given, tick labels above the axis line, the caption under it), then one lane per distinct `class.lane`
 * in order of first use. Items: `at` = point (or milestone for `shape: "diamond"`), `start`+`end` = bar, `uncertain` =
 * hatched range. Item labels sit above the marker, left-aligned at its start; a label that would touch a neighbour in
 * the same lane moves to the next tier (below, then a second tier above); a fourth tier refuses (R7, capacity).
 *
 * Every band is whole lattice rows, so `Sheet.snapToLattice` leaves lanes and label bands where they are; the exact
 * geometry (marker x, bar ends, tiers, ticks, status line) travels in `timeline` for the render row (70b, decor and
 * routes). Row 70c: a node box is the item's drawn marker (point circle, milestone diamond, bar or hatched range at
 * `barMm` tall), so connector labels can sit beside the markers on the first render (a label-band box reached the
 * theme line and blocked every segment of a dependency). The layout sets `trueScale` so placement and the estimate
 * keep these boxes as drawn (no lattice snap); the bands stay whole lattice rows. The lanes are returned as `lanes`,
 * so the sheet height, the estimate and the foot bands all see the last lane bottom (assumption A2: no estimate.ts
 * branch).
 */
import type { DiagramBox, DiagramNode, LayoutResult, StudioDiagramV1 } from "../../../contract";
import { measure } from "../../chart/core/textfit";
import { DiagramOverCapacity } from "../../figure-capacity";
import { DiagramDefect } from "../core/defect";
import type { Sheet } from "../core/sheet";
import { timeValueMinutes } from "../core/spec-timeline";
import { LATTICE_Y, pt2mm, role } from "../core/tokens";
import { timelineAxisLeft, timelineAxisOf, timelineCaption, timelineTicks, timelineX } from "./timeline-axis";

type Sheetish = Pick<Sheet, "widthMm" | "colMm"> & { top?: number };

/** Item label and tick text size (pt): the 5.9 pt of 15.2 (`evidence_rail` size, mono like 15.2's labels). */
const LABEL_PT = 5.9;
/** Minimum gap between two labels of one tier (mm). */
const LABEL_GAP_MM = 1.0;
/** Right margin of the axis (rule 1: `W - 4`). */
const AXIS_RIGHT_MARGIN_MM = 4;
/** Baseline of a text inside one lattice row, from the row top. */
const BASELINE_IN_ROW = 0.7;
/** Marker sizes (rule 4): point diameter, milestone diamond, bar height. */
const MARKS = { pointMm: 1.8, diamondMm: 2.4, barMm: 3.0, tickMm: 1.4 } as const;
/** Tier order (rule 5): above, below, second above. */
const TIERS = [1, 2, 3] as const;

type TimelineItemKind = "point" | "milestone" | "bar" | "range";

interface TimelineItem {
  id: string;
  lane: string;
  kind: TimelineItemKind;
  accent: boolean;
  /** Marker x (point, milestone) or bar ends (mm). */
  x0: number;
  x1: number;
  /** Theme line y of the lane (marker centre). */
  lineY: number;
  tier: 1 | 2 | 3;
  label: { text: string; x: number; y: number; w: number; top: number; h: number };
}

/** The exact timeline geometry for the render row (70b reads it from `place.layout.timeline`). */
export interface TimelineGeometry {
  left: number;
  right: number;
  axisY: number;
  ticks: Array<{ x: number; text: string }>;
  tickLabelY: number;
  caption: { x: number; y: number; text: string };
  status?: { x: number; labelY: number; top: number; bottom: number; text: string };
  lanes: Array<{ name: string; y: number; h: number; lineY: number }>;
  items: Record<string, TimelineItem>;
  labelPt: number;
  marks: typeof MARKS;
}

const LY = LATTICE_Y;
const laneOf = (n: DiagramNode): string | undefined => {
  const v = (n.class as Record<string, unknown> | undefined)?.lane;
  return typeof v === "string" || typeof v === "number" ? String(v) : undefined;
};

function refuseWidth(message: string, W: number, measured: number, limit: number, quantity: string): never {
  throw new DiagramOverCapacity(`DATUM-37-lebar: ${message}`, {
    checkId: "DATUM-37-lebar",
    family: "timeline",
    quantity,
    unit: quantity === "tingkat label" ? "tingkat" : "mm",
    measured: Math.round(measured * 100) / 100,
    limit: Math.round(limit * 100) / 100,
    suggestion: `persingkat label peristiwa, sebar ke garis tema lain, atau pecah per fase (lebar ${W} mm)`,
  });
}

interface Draft {
  n: DiagramNode;
  lane: string;
  kind: TimelineItemKind;
  x0: number;
  x1: number;
  text: string;
  lx: number;
  w: number;
  tier?: 1 | 2 | 3;
}

/** Rule 5: greedy tiers per lane, items in start order (spec order on a tie). */
function assignTiers(drafts: Draft[], W: number): void {
  const byLane = new Map<string, Draft[]>();
  for (const d of drafts) byLane.set(d.lane, [...(byLane.get(d.lane) ?? []), d]);
  for (const [lane, ds] of byLane) {
    const used: Record<number, Array<[number, number]>> = { 1: [], 2: [], 3: [] };
    for (const d of [...ds].sort((a, b) => a.x0 - b.x0)) {
      const span: [number, number] = [Math.min(d.lx, d.x0), Math.max(d.lx + d.w, d.x1)];
      const free = TIERS.find((t) => used[t].every(([a, b]) => span[1] + LABEL_GAP_MM <= a || b + LABEL_GAP_MM <= span[0]));
      if (free === undefined) refuseWidth(`garis tema '${lane}' butuh lebih dari 3 tingkat label (simpul ${d.n.id})`, W, 4, 3, "tingkat label");
      used[free].push(span);
      d.tier = free;
    }
  }
}

/** Row 70c: the box of what decor/timeline.ts draws for an item (marker or bar), inside the sheet, never 0 wide. */
function markerBox(d: Draft, lineY: number, W: number): DiagramBox {
  const half = d.kind === "point" ? MARKS.pointMm / 2 : d.kind === "milestone" ? MARKS.diamondMm / 2 : 0;
  const hy = d.kind === "point" || d.kind === "milestone" ? half : MARKS.barMm / 2;
  const x = Math.max(0, d.x0 - half);
  const r = Math.min(W, Math.max(d.x1 + half, x + 0.1));
  return { x, y: lineY - hy, w: r - x, h: 2 * hy };
}

export function layoutTimeline(
  s: StudioDiagramV1,
  sheet: Sheetish,
): LayoutResult & { laneOrder: string[]; timeline: TimelineGeometry; trueScale: true } {
  const W = Number(sheet.widthMm);
  const ax = s.time_axis;
  const a = timelineAxisOf(ax);
  if (!ax || !a) throw new DiagramDefect("P1-timeline: timeline butuh time_axis (start, end, zone atau unit+origin)", { checkId: "P1-timeline", pointer: "/time_axis" });
  const left = timelineAxisLeft(W);
  const right = W - AXIS_RIGHT_MARGIN_MM;
  const X = (v: unknown): number => {
    const t = timeValueMinutes(v, a.kind);
    if (t === undefined) throw new DiagramDefect(`P1-timeline: waktu '${String(v)}' tidak terbaca`, { checkId: "P1-timeline" });
    return timelineX(a, t, left, right);
  };

  // Lanes in order of first use; their labels print in the generic lane head (table_header) inside the label column.
  const laneOrder: string[] = [];
  const head = role("table_header");
  for (const n of s.nodes ?? []) {
    const lane = laneOf(n);
    if (lane === undefined) throw new DiagramDefect(`P1-timeline: simpul ${n.id}: class.lane = garis tema/baris`, { checkId: "P1-timeline" });
    if (laneOrder.includes(lane)) continue;
    laneOrder.push(lane);
    const w = measure(lane, head.size, "struct", { bold: true, caps: true, trackMm: (head.track_em ?? 0) * pt2mm(head.size) }) + 0.5;
    if (w > left - LABEL_GAP_MM) refuseWidth(`label garis tema '${lane}' ${w.toFixed(1)} mm, maks ${(left - LABEL_GAP_MM).toFixed(1)} mm`, W, w, left - LABEL_GAP_MM, "lebar label garis tema");
  }

  // Items and their labels (rule 4, rule 5).
  const avail = W - left;
  const drafts: Draft[] = (s.nodes ?? []).map((n) => {
    const isRange = n.at === undefined;
    const x0 = isRange ? X(n.start) : X(n.at);
    const x1 = isRange ? X(n.end) : x0;
    const kind: TimelineItemKind = isRange ? (n.uncertain === true ? "range" : "bar") : n.shape === "diamond" ? "milestone" : "point";
    const text = n.label === undefined || n.label === null ? "" : String(n.label);
    const w = measure(text, LABEL_PT, "data");
    if (w > avail) refuseWidth(`label simpul ${n.id} ${w.toFixed(1)} mm, maks ${avail.toFixed(1)} mm`, W, w, avail, "lebar label peristiwa");
    return { n, lane: laneOf(n)!, kind, x0, x1, text, lx: Math.max(left, Math.min(x0, W - w)), w };
  });
  assignTiers(drafts, W);

  // Axis band (whole lattice rows from the sheet top): [status label] [tick labels] axis line [caption].
  let y = sheet.top ?? LY * 2;
  const statusRow = s.status_at !== undefined ? y : undefined;
  if (statusRow !== undefined) y += LY;
  const tickLabelY = y + LY - LABEL_GAP_MM;
  const axisY = y + LY;
  const captionY = axisY + LY * BASELINE_IN_ROW + 0.4;
  y = axisY + LY;
  const ticks = timelineTicks(a).map((t) => ({ x: timelineX(a, t.t, left, right), text: t.text }));

  // Lanes: rows = tiers above (1 or 2) + the line row + a below row when used; at least 2 rows (8 mm minimum, rule 3).
  const lanes: Record<string, DiagramBox> = {};
  const laneGeo: TimelineGeometry["lanes"] = [];
  const lineYOf = new Map<string, number>();
  for (const lane of laneOrder) {
    const tiers = drafts.filter((d) => d.lane === lane).map((d) => d.tier!);
    const above = tiers.includes(3) ? 2 : 1;
    const below = tiers.includes(2) ? 1 : 0;
    const h = (above + 1 + below) * LY;
    const lineY = y + above * LY + LY / 2;
    lanes[lane] = { x: 0, y, w: W, h };
    laneGeo.push({ name: lane, y, h, lineY });
    lineYOf.set(lane, lineY);
    y += h;
  }
  const bottom = y;

  const nodes: Record<string, DiagramBox> = {};
  const items: Record<string, TimelineItem> = {};
  for (const d of drafts) {
    const lineY = lineYOf.get(d.lane)!;
    const top = d.tier === 2 ? lineY + LY / 2 : d.tier === 1 ? lineY - LY / 2 - LY : lineY - LY / 2 - 2 * LY;
    const id = String(d.n.id);
    items[id] = {
      id,
      lane: d.lane,
      kind: d.kind,
      accent: Boolean((d.n.class as Record<string, unknown> | undefined)?.accent),
      x0: d.x0,
      x1: d.x1,
      lineY,
      tier: d.tier!,
      label: { text: d.text, x: d.lx, y: top + LY * BASELINE_IN_ROW, w: d.w, top, h: LY },
    };
    nodes[id] = markerBox(d, lineY, W);
  }

  const st = s.status_at;
  const status =
    st !== undefined && statusRow !== undefined
      ? { x: X(st), labelY: statusRow + LY * BASELINE_IN_ROW, top: statusRow + LY, bottom, text: `status ${String(st)}` }
      : undefined;

  return {
    family: "timeline",
    trueScale: true, // row 70c: marker boxes stay as drawn (place.ts placeTrueScale, Sheet.applyLayout for the estimate)
    nodes,
    lanes,
    laneOrder,
    widthMm: W,
    heightMm: bottom,
    timeline: {
      left,
      right,
      axisY,
      ticks,
      tickLabelY,
      caption: { x: right, y: captionY, text: timelineCaption(ax, a) },
      ...(status ? { status } : {}),
      lanes: laneGeo,
      items,
      labelPt: LABEL_PT,
      marks: MARKS,
    },
  };
}
