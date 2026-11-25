/**
 * Swarm 1.3.8 row 70b (F11-B 3.3.2 rules 1-7, GD-15-15, Corpus Gambar 15.2): the `timeline` decoration module. Draws
 * from the exact geometry the layout computed (`place.layout.timeline`, row 70a `TimelineGeometry`); the sheet's node
 * boxes are only the layout's placeholders.
 *
 * Decoration (`decorSvg`, under the connectors; plain lines without `data-mark`, read by the lint as rules):
 * - theme line per lane, 0.35 mm ink200 across the axis span (15.2 lines 31-32); the lane label is the engine's
 *   standard lane heading (laneDecorSvg), as the layout returns the lanes as `lanes`;
 * - the axis on top (spec: labels above the axis line): axis line, tick marks, tick labels above it, the caption
 *   right-aligned under it (time zone, or unit and origin);
 * - the status line: dashed signal 0.35 mm across all lanes at `status_at`, its label "status <value>" at the top;
 *   it breaks 0.8 mm clear of an item label it would cross, each run ending on a whole dash (F126-5);
 *
 * - interactions (spec 3.3.1: two points at the same time): the vertical line ink700 0.35 from marker to marker (rule
 *   7), its edge label beside the line at the first spot from the middle that touches no item label, lane rule or theme
 *   line (right of the line first). An item label that the line would cross (the lower item's label above its marker)
 *   starts 0.8 mm right of the line instead (Gambar 15.2 starts point labels right of the marker); the layout keeps a
 *   1.0 mm gap between labels of one tier, so the move cannot reach a neighbour.
 *
 * Items (`nodeSvg`, the element with `data-node` is the marker, so connector ends sit on it):
 * - point: filled circle 1.8 mm; milestone (`shape: "diamond"`): filled diamond 2.4 mm;
 * - bar (`start`+`end`): 3.0 mm high, solid ink400 (the spec's "ink300" is not a token; ink400 is the nearest tone);
 * - uncertain range: hatched bar over the possible range, hair outline (GD-15-15, 15.2 "batang berarsir");
 * - `class.accent` (critical path) draws the marker in signal;
 * - the label above (or below) at the layout's tier position, left-aligned, 5.9 pt mono as written.
 */
import type { StudioDiagramV1 } from "../../../../contract";
import { measure } from "../../../chart/core/textfit";
import { DASH_PATTERNS, colourOf, escAttr, hatchLinesSvg, lineSvg, pt2mm, pyNum, role, svgText } from "../../core";
import type { TimelineGeometry } from "../../layout-d/timeline";
import type { FamilyDecor } from "../family-decor";
import type { Placement } from "../place";
import { markerHalf, timelineGeometryOf, timelineInteractions, timelineRoute, type TimelineInteraction } from "./timeline-route";

const r2 = (v: number): string => pyNum(v, 2);

/** Theme line, axis line and status line weight (15.2 theme lines 0.35; rule 6). */
const LINE_MM = 0.35;
/** Axis line weight (15.2 axis line 0.25). */
const AXIS_MM = 0.25;
/** Outline of a marker (hairline, same tone as its fill). */
const OUTLINE_MM = 0.2;
/** Label role: 5.9 pt mono (evidence_rail size), printed as the author wrote it. */
const LABEL_ROLE = "evidence_rail";
/** Clearance between a vertical line and a text beside it (mm). */
const LINE_CLEAR_MM = 0.8;
/** Search step for the interaction label along its line (mm). */
const STEP_MM = 0.25;

type Box = readonly [number, number, number, number];
type Label = { x: number; y: number; w: number; anchor: "start" | "end" };

const text = (x: number, y: number, t: string, anchor: "start" | "end" | "middle", colourToken = "ink700") =>
  svgText(x, y, t, { role: LABEL_ROLE, colourToken, anchor, upper: false });

function decorOf(s: StudioDiagramV1, place: Placement, t: TimelineGeometry): string[] {
  const out: string[] = [];
  for (const lane of t.lanes) out.push(lineSvg(t.left, lane.lineY, t.right, lane.lineY, "ink200", LINE_MM));
  out.push(lineSvg(t.left, t.axisY, t.right, t.axisY, "ink700", AXIS_MM));
  for (const k of t.ticks) {
    out.push(lineSvg(k.x, t.axisY, k.x, t.axisY + t.marks.tickMm / 2, "ink700", AXIS_MM));
    // the first label starts at the axis start, the last one ends at the axis end, the others are centred on the tick
    const anchor = Math.abs(k.x - t.left) < 1e-6 ? "start" : Math.abs(k.x - t.right) < 1e-6 ? "end" : "middle";
    out.push(text(k.x, t.tickLabelY, k.text, anchor, "ink400"));
  }
  out.push(text(t.caption.x, t.caption.y, t.caption.text, "end", "ink400"));
  const inter = timelineInteractions(s, t);
  const labels = itemLabels(s, place, t);
  const taken: Box[] = Object.values(labels).map(labelBox);
  if (t.status) {
    const st = t.status;
    // the status line breaks around every item label it would cross (F126-5, row 130i): LINE_CLEAR_MM clear of the
    // text box, and a run that stops at a label ends on a whole dash, so no dash stub reaches into the label
    const gaps = taken.filter((b) => b[0] - LINE_CLEAR_MM < st.x && st.x < b[2] + LINE_CLEAR_MM).map((b) => [b[1] - LINE_CLEAR_MM, b[3] + LINE_CLEAR_MM] as const);
    let y = st.top;
    for (const [g0, g1] of [...gaps].sort((a, b) => a[0] - b[0])) {
      const end = wholeDashEnd(y, Math.min(g0, st.bottom));
      if (end > y) out.push(lineSvg(st.x, y, st.x, end, "signal", LINE_MM, DASH_PATTERNS.dashed));
      y = Math.max(y, g1);
    }
    if (y < st.bottom) out.push(lineSvg(st.x, y, st.x, st.bottom, "signal", LINE_MM, DASH_PATTERNS.dashed));
    const anchor = st.x - t.left < (t.right - t.left) / 2 ? "start" : "end";
    out.push(text(st.x, st.labelY, st.text, anchor, "signal"));
  }
  for (const k of inter) {
    out.push(lineSvg(k.x, k.y0, k.x, k.y1, "ink700", LINE_MM));
    const at = interactionLabel(t, k, taken);
    taken.push(labelBox(at));
    out.push(text(at.anchor === "start" ? at.x : at.x + at.w, at.y, String(k.edge.label), at.anchor));
  }
  return out;
}

const fontMm = (): number => pt2mm(role(LABEL_ROLE).size);

/**
 * The end of a dashed run from `y0` toward `y1` cut back to the end of its last whole dash (dash pattern restarts at
 * `y0`). A run shorter than one dash keeps its length (a short stub is better than no line between two labels).
 */
function wholeDashEnd(y0: number, y1: number): number {
  const [dash, gap] = (DASH_PATTERNS.dashed ?? "").split(",").map(Number);
  const len = y1 - y0;
  if (!(dash > 0) || len <= dash) return y1;
  const n = Math.floor((len + gap) / (dash + gap) + 1e-9);
  return y0 + n * (dash + gap) - gap;
}

/** The text box of a label (start x, baseline): ascent 1.0 em above, descent 0.3 em below. */
function labelBox(l: Label): Box {
  const f = fontMm();
  return [l.x, l.y - f, l.x + l.w, l.y + 0.3 * f];
}

/** A vertical run of an interaction line or a dependency connector (x, y range). */
type Run = readonly [number, number, number];

/**
 * The vertical runs drawn over the lanes that start near an item: interaction lines and the dependency connectors'
 * vertical pieces. The status line is not one (it can cross any label anywhere; it pauses behind labels instead).
 */
function verticalRuns(s: StudioDiagramV1, place: Placement, inter: readonly TimelineInteraction[]): Run[] {
  const deps = (timelineRoute(s, place) ?? []).flatMap((e) =>
    e.points.slice(1).flatMap((p, i): Run[] => {
      const q = e.points[i];
      return Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) > 1e-9 ? [[p[0], Math.min(p[1], q[1]), Math.max(p[1], q[1])]] : [];
    }),
  );
  return [...inter.map((k): Run => [k.x, k.y0, k.y1]), ...deps];
}

/**
 * Every item label at its drawn place: the layout's, or, when a vertical run crosses its text box, started 0.8 mm right
 * of the rightmost such run (Gambar 15.2 starts point labels right of the marker). The move is kept only when the label
 * stays inside the sheet and clear of every other label; else the layout place stays (the lint reports a crossing).
 */
function itemLabels(s: StudioDiagramV1, place: Placement, t: TimelineGeometry): Record<string, Label> {
  const runs = verticalRuns(s, place, timelineInteractions(s, t));
  const base: Record<string, Label> = {};
  for (const [id, it] of Object.entries(t.items)) if (it.label.text) base[id] = { x: it.label.x, y: it.label.y, w: it.label.w, anchor: "start" };
  const out: Record<string, Label> = { ...base };
  for (const [id, l] of Object.entries(base)) {
    const b = labelBox(l);
    const xs = runs.filter((r) => b[0] - LINE_CLEAR_MM < r[0] && r[0] < b[2] + LINE_CLEAR_MM && r[1] < b[3] && b[1] < r[2]).map((r) => r[0]);
    if (!xs.length) continue;
    const moved: Label = { ...l, x: Math.max(...xs) + LINE_CLEAR_MM };
    const mb = labelBox(moved);
    const clear = Object.entries(out).every(([o, ol]) => o === id || !overlaps(mb, labelBox(ol)));
    const crossed = runs.some((r) => mb[0] - LINE_CLEAR_MM < r[0] && r[0] < mb[2] + LINE_CLEAR_MM && r[1] < mb[3] && mb[1] < r[2]);
    if (clear && !crossed && mb[2] <= Number(t.right) + 4) out[id] = moved;
  }
  return out;
}

const overlaps = (a: Box, o: Box, gap = 0.3): boolean => a[0] < o[2] + gap && o[0] < a[2] + gap && a[1] < o[3] + gap && o[1] < a[3] + gap;

/**
 * The interaction label beside its line: right of the line first, then left, at the first baseline out from the middle
 * whose box touches no taken box (labels), lane rule or theme line. None: right of the middle (the lint reports it).
 */
function interactionLabel(t: TimelineGeometry, k: TimelineInteraction, taken: readonly Box[]): Label {
  const f = fontMm();
  const w = measure(String(k.edge.label), t.labelPt, "data"); // the layout measures item labels the same way
  const rules = t.lanes.flatMap((ln) => [ln.y, ln.lineY]);
  const mid = (k.y0 + k.y1) / 2 + 0.35 * f;
  const n = Math.floor((k.y1 - k.y0) / 2 / STEP_MM);
  const sides: Array<Label["anchor"]> = ["start", "end"];
  for (let i = 0; i <= n; i++) {
    for (const dy of i === 0 ? [0] : [i * STEP_MM, -i * STEP_MM]) {
      for (const anchor of sides) {
        const l: Label = { x: anchor === "start" ? k.x + LINE_CLEAR_MM : k.x - LINE_CLEAR_MM - w, y: mid + dy, w, anchor };
        const b = labelBox(l);
        if (b[1] < k.y0 || b[3] > k.y1 || b[0] < t.left || b[2] > t.right + 4) continue;
        if (rules.some((y) => b[1] - 0.2 < y && y < b[3] + 0.2)) continue;
        if (taken.some((o) => overlaps(b, o))) continue;
        return l;
      }
    }
  }
  return { x: k.x + LINE_CLEAR_MM, y: mid, w, anchor: "start" };
}

function itemSvg(s: StudioDiagramV1, place: Placement, t: TimelineGeometry, id: string): string[] | null {
  const it = t.items[id];
  if (!it) return null;
  const tone = colourOf(it.accent ? "signal" : "ink400");
  const node = `data-node="${escAttr(id)}" data-mark="node"`;
  const out: string[] = [];
  const { hx, hy } = markerHalf(t, it);
  if (it.kind === "point") {
    const ink = colourOf(it.accent ? "signal" : "ink900");
    out.push(`<circle cx="${r2(it.x0)}" cy="${r2(it.lineY)}" r="${r2(hx)}" ${node} fill="${ink}" stroke="${ink}" stroke-width="${r2(OUTLINE_MM)}"/>`);
  } else if (it.kind === "milestone") {
    const ink = colourOf(it.accent ? "signal" : "ink900");
    const [x, y] = [it.x0, it.lineY];
    const pts = `${r2(x)},${r2(y - hy)} ${r2(x + hx)},${r2(y)} ${r2(x)},${r2(y + hy)} ${r2(x - hx)},${r2(y)}`;
    out.push(`<polygon points="${pts}" ${node} fill="${ink}" stroke="${ink}" stroke-width="${r2(OUTLINE_MM)}"/>`);
  } else {
    const [x, y, w, h] = [it.x0, it.lineY - hy, Math.max(it.x1 - it.x0, OUTLINE_MM), 2 * hy];
    if (it.kind === "range") {
      const hatch = hatchLinesSvg(x, y, w, h, 45);
      if (hatch) out.push(hatch);
      out.push(`<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" ${node} fill="none" stroke="${tone}" stroke-width="${r2(OUTLINE_MM)}" data-range="uncertain"/>`);
    } else {
      out.push(`<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" ${node} fill="${tone}" stroke="${tone}" stroke-width="${r2(OUTLINE_MM)}"/>`);
    }
  }
  const l = itemLabels(s, place, t)[id];
  if (l) out.push(text(l.x, l.y, it.label.text, "start", "ink900"));
  return out;
}

export const timelineDecor: FamilyDecor = {
  decorSvg: (s, place) => {
    const t = timelineGeometryOf(place);
    return t ? decorOf(s, place, t) : [];
  },
  nodeSvg: (s, nd, place) => {
    const t = timelineGeometryOf(place);
    return t ? itemSvg(s, place, t, String(nd.id)) : null;
  },
  route: timelineRoute,
  laysRoutes: (s) => s.family === "timeline",
};
