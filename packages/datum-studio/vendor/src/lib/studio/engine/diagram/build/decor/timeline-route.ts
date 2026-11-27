/**
 * Swarm 1.3.8 row 70b (F11-B 3.3.1 "Edges", 3.3.2 rule 7, C11c): timeline edges, family-owned (never `routePlaced`).
 * The geometry comes from the layout (`place.layout.timeline`, row 70a `TimelineGeometry`), so a placed sheet alone
 * cannot route a timeline (`laysRoutes`).
 *
 * An edge is told apart by its two items (spec 3.3.1):
 * - **Interaction**: both items are points (`at`: point or milestone) at the same time, on different lanes. Rule 7
 *   fixes its look (a straight vertical line, ink700 0.35, whatever the edge kind), so it is family decoration drawn by
 *   decor/timeline.ts from `timelineInteractions`, with its label beside the line (Bab 15:212-213; Gambar 15.2 draws
 *   the line from marker to marker). It is not a routed connector.
 * - **Dependency**: every other edge, finish-to-start (M603 Fig 29.6), a routed connector in the kind's style and
 *   arrowhead. From the source item's right end, 1.2 mm right, vertical to the target lane, then right into the
 *   target's start. When the target starts left of that vertical (zero lag: x0 <= x1 + 1.2) and is a bar, the vertical
 *   ends on the bar's top or bottom edge (entered from the lane side, as schedule tools draw it); otherwise (a backward
 *   link, or a point too close) the connector turns in the half row beside the target and enters its start from the
 *   left.
 *
 * Every connector end lies on the item's outline (circle edge, diamond tip, bar side), so the lint's end check holds.
 */
import type { DiagramEdge, RoutedEdge, StudioDiagramV1 } from "../../../../contract";
import { polylineD } from "../../core";
import { LATTICE_Y } from "../../core/tokens";
import type { TimelineGeometry } from "../../layout-d/timeline";
import type { Placement } from "../place";

type Pt = readonly [number, number];
type Item = TimelineGeometry["items"][string];

/** Rule 7: the dependency's first run to the right of the source item (mm). */
const DEPENDENCY_RUN_MM = 1.2;
/** Shortest last run into the target from the left, room for the arrowhead (mm). */
const ENTRY_MIN_MM = 2.0;

/** One interaction: the vertical line from the upper marker's edge to the lower marker's edge, and its edge. */
export interface TimelineInteraction {
  edge: DiagramEdge;
  x: number;
  y0: number;
  y1: number;
  /** The item at the lower end (its label above the marker lies on the line's path). */
  lower: Item;
  upper: Item;
}

/** The layout's timeline geometry, or undefined for a placement that did not come from `layoutTimeline`. */
export function timelineGeometryOf(place: Placement): TimelineGeometry | undefined {
  const t = (place.layout as { timeline?: TimelineGeometry }).timeline;
  return t && typeof t === "object" && t.items ? t : undefined;
}

/** Half extent of an item's marker across x and y (point circle, milestone diamond, bar). */
export function markerHalf(t: TimelineGeometry, it: Item): { hx: number; hy: number } {
  if (it.kind === "point") return { hx: t.marks.pointMm / 2, hy: t.marks.pointMm / 2 };
  if (it.kind === "milestone") return { hx: t.marks.diamondMm / 2, hy: t.marks.diamondMm / 2 };
  return { hx: 0, hy: t.marks.barMm / 2 };
}

const isPoint = (it: Item): boolean => it.kind === "point" || it.kind === "milestone";

/** Spec 3.3.1: an interaction joins two points at the same time on different lanes; every other edge is a dependency. */
function isInteraction(a: Item, b: Item): boolean {
  return isPoint(a) && isPoint(b) && Math.abs(a.x0 - b.x0) < 1e-6 && Math.abs(a.lineY - b.lineY) > 1e-6;
}

/** The interactions of the spec, in spec order. */
export function timelineInteractions(s: StudioDiagramV1, t: TimelineGeometry): TimelineInteraction[] {
  return (s.edges ?? []).flatMap((edge) => {
    const a = t.items[String(edge.from)];
    const b = t.items[String(edge.to)];
    if (!a || !b || !isInteraction(a, b)) return [];
    const [upper, lower] = a.lineY < b.lineY ? [a, b] : [b, a];
    return [{ edge, x: a.x0, y0: upper.lineY + markerHalf(t, upper).hy, y1: lower.lineY - markerHalf(t, lower).hy, lower, upper }];
  });
}

/** The dependency connectors, in spec order; `null` when the layout has no timeline geometry. */
export function timelineRoute(s: StudioDiagramV1, place: Placement): RoutedEdge[] | null {
  const t = timelineGeometryOf(place);
  if (!t) return null;
  return (s.edges ?? []).flatMap((e) => {
    const a = t.items[String(e.from)];
    const b = t.items[String(e.to)];
    if (!a || !b || isInteraction(a, b)) return []; // dangling edges are refused (P2) before a build
    const points = dependencyPoints(t, a, b);
    return [{ from: e.from, to: e.to, kind: e.kind, label: e.label, points, d: polylineD(points) }];
  });
}

function dependencyPoints(t: TimelineGeometry, a: Item, b: Item): Pt[] {
  const sb = markerHalf(t, b);
  const start: Pt = [a.x1 + markerHalf(t, a).hx, a.lineY];
  const xv = start[0] + DEPENDENCY_RUN_MM;
  const left = b.x0 - sb.hx;
  const down = b.lineY > a.lineY;
  if (left >= xv + ENTRY_MIN_MM || Math.abs(b.lineY - a.lineY) < 1e-6) return clean([start, [xv, a.lineY], [xv, b.lineY], [left, b.lineY]]);
  if (!isPoint(b) && xv >= left - 1e-9 && xv <= b.x1 + 1e-9) return clean([start, [xv, a.lineY], [xv, b.lineY + (down ? -sb.hy : sb.hy)]]);
  const gapY = b.lineY + (down ? -LATTICE_Y / 2 : LATTICE_Y / 2);
  const xe = left - ENTRY_MIN_MM;
  return clean([start, [xv, a.lineY], [xv, gapY], [xe, gapY], [xe, b.lineY], [left, b.lineY]]);
}

/** Drop repeated points and middle points of a straight run, so the polyline has no stub. */
function clean(pts: Pt[]): Pt[] {
  const same = (p: Pt, q: Pt) => Math.abs(p[0] - q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9;
  const out = pts.filter((p, i) => i === 0 || !same(p, pts[i - 1]));
  return out.filter((p, i) => {
    if (i === 0 || i === out.length - 1) return true;
    const a = out[i - 1];
    const c = out[i + 1];
    return !((Math.abs(a[0] - p[0]) < 1e-9 && Math.abs(c[0] - p[0]) < 1e-9) || (Math.abs(a[1] - p[1]) < 1e-9 && Math.abs(c[1] - p[1]) < 1e-9));
  });
}
