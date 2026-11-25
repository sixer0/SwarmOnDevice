/**
 * Port `layout_rack` (`HS/datum_diagram.py:605-617`): elevasi rak, posisi U
 * menanggung beban (P2 rack).
 *
 * Swarm 1.3.8 row 67 (F11-B 3.1): a spec with `units` is a rack ELEVATION (node `u` = lowest U, `size` = height in U,
 * U1 at the floor). Without `units` the legacy path below runs unchanged (byte-identical output, F11-B 3.1.6).
 */
import type { DiagramBox, DiagramNode, DiagramSheet, LayoutResult, StudioDiagramV1 } from "../../../contract";
import { FONT_ASCENT_EM, LINE_HEIGHT_EM, measure } from "../../chart/core/textfit";
import { DiagramOverCapacity } from "../../figure-capacity";
import { rackEmptyRuns, rackSpans } from "../core/spec-rack";
import { pt2mm, role, roleUpper } from "../core/tokens";
import { planNodeText } from "../fit/text";
import { classGet, latticeOf, nodeGet, pyInt, sheetHeight, snap } from "./geometry";

export interface RackDetail {
  result: LayoutResult;
  /** Padanan `sheet.rack_x` Python: tepi kiri kolom rak. */
  rackX: number;
}

export function layoutRackDetail(s: StudioDiagramV1, sheet: DiagramSheet): RackDetail {
  if (isRackElevation(s)) {
    const result = layoutRackElevation(s, sheet);
    return { result, rackX: result.rack.rackX };
  }
  const L = latticeOf(sheet);
  const colw = snap(L.x * 8, L.x);
  const x = snap((L.W - colw) / 2.0, L.x);
  // `sorted(..., key=int(row))`: kunci dihitung untuk semua simpul dulu; sort JS stabil seperti Python.
  const keyed = s.nodes.map((n) => ({ n, k: pyInt(classGet(n, "row", 0), `simpul ${n.id}: class.row`) }));
  keyed.sort((a, b) => a.k - b.k);
  const nodes: Record<string, DiagramBox> = {};
  let y = L.top;
  for (const { n } of keyed) {
    const u = pyInt(nodeGet(n, "u", 1), `simpul ${n.id}: u`);
    const nh = snap(u * L.y * 2, L.y);
    nodes[n.id] = { x, y, w: colw, h: nh };
    y += nh;
  }
  return { result: { nodes, widthMm: L.W, heightMm: sheetHeight(L, Object.values(nodes)) }, rackX: x };
}

export function layoutRack(s: StudioDiagramV1, sheet: DiagramSheet): LayoutResult {
  return layoutRackDetail(s, sheet).result;
}

// ---------------------------------------------------------------------------------------------------------------
// Rack elevation (F11-B 3.1.3). Geometry only: the drawing of ruler, header, hatch, leaders, half-depth rule and totals
// is build/decor/rack.ts (row 68), which reads `layout.rack` below. Boxes are NOT lattice-locked: one U is
// `u_height_mm` (2.85 mm) exactly; the layout sets `trueScale`, so build/place.ts never lattice-snaps them.
// ---------------------------------------------------------------------------------------------------------------

/** F11-B 3.1.2: one U on paper (Bab 09:420-422, 2.85 mm chosen on purpose). */
const RACK_U_HEIGHT_MM = 2.85;
/** F11-B 3.1.3 rule 2: width of the U ruler column left of the rack body. */
const RACK_RULER_MM = 6;
/** F11-B 3.1.2: rack body width at the full span (corpus 9.1); other widths scale in proportion (48 mm at 128 mm). */
const RACK_WIDTH_FULL_MM = 62;
/** F11-B 3.1.3 rule 4: leader label and sub sizes (pt) and the block leading (label + sub ~4.4 mm). */
const RACK_LEADER_LABEL_PT = 6;
const RACK_LEADER_SUB_PT = 5.5;
const RACK_LEADER_LEADING = 1.08;
/** Leader run: first horizontal from the box side to the first jog, the step between jogs, and the gap before the text. */
const LEADER_FIRST_MM = 2.0;
const LEADER_JOG_STEP_MM = 1.2;
const LEADER_TEXT_GAP_MM = 1.5;
/** Gap under the header line and above the totals line. */
const BAND_GAP_MM = 1.2;
/** F11-B 3.1.3 rule 6: suffix the decor prints after a half-depth device's label (same text as build/decor/rack.ts). */
const RACK_HALF_SUFFIX = " · ½ dalam";
/** F11-B 6: the capacity hint of an elevation rack (same words as build/capacity.ts F11_CAPACITY_HINT.rack). */
const RACK_ELEVATION_HINT = "kurangi perangkat 1U berlabel penunjuk, persingkat sub, atau pecah per muka rak";

interface RackDevice {
  id: string;
  u: number;
  size: number;
  /** Highest U (`u + size - 1`). */
  top: number;
  /** Box (mm), same as `layout.nodes[id]`. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** Label and sub drawn inside the box (size >= 2 and the node text fits); otherwise a leader label. */
  inside: boolean;
  halfDepth: boolean;
}

interface RackLeader {
  id: string;
  label: string;
  sub: string;
  /** Device centre height where the leader leaves the box's right side. */
  anchorY: number;
  /** Label block top and height (label line + sub line), and the label baseline. */
  blockTop: number;
  blockH: number;
  labelBaseline: number;
  /** Sub baseline (absent when the node has no sub). */
  subBaseline?: number;
  /** Text start x (anchor start). */
  textX: number;
  /** Orthogonal leader: box side -> jog x at anchorY -> jog x at block centre -> text. */
  points: Array<[number, number]>;
}

interface RackEmptyRun {
  from: number;
  to: number;
  y: number;
  h: number;
  text: string;
}

interface RackTotals {
  kw?: number;
  kg?: number;
  kwPartial: boolean;
  kgPartial: boolean;
  text: string;
  baseline: number;
}

export interface RackElevationGeom {
  mode: "elevation";
  units: number;
  face: "front" | "rear";
  uMm: number;
  rulerX: number;
  rulerW: number;
  rackX: number;
  rackW: number;
  /** Header (table_header role) baseline and text; the numbering direction is always printed (GD-09-07). */
  headerBaseline: number;
  headerText: string;
  rackTop: number;
  rackBottom: number;
  /** Lowest drawn element (rack bottom or totals line), also the layout's `contentBottomMm` (placement height). */
  contentBottom: number;
  /** Devices top of rack first. */
  devices: RackDevice[];
  leaders: RackLeader[];
  empty: RackEmptyRun[];
  totals?: RackTotals;
}

type RackElevationLayout = LayoutResult & { rack: RackElevationGeom; trueScale: true; contentBottomMm: number };

/** F11-B 3.1.1: elevation mode only when `units` is present. */
function isRackElevation(s: Pick<StudioDiagramV1, "family"> & { units?: unknown }): boolean {
  return s.units !== undefined && s.units !== null;
}

/** Rack body width (mm) at figure width `W` (F11-B 3.1.2: 62 at 166, 48 at 128). */
function rackBodyWidthMm(s: { rack_width_mm?: number }, W: number): number {
  return typeof s.rack_width_mm === "number" ? s.rack_width_mm : Math.round((RACK_WIDTH_FULL_MM * W) / 166);
}

const textOf = (v: unknown): string => (v === undefined || v === null || v === false ? "" : String(v));

/** Indonesian decimal comma, at most two decimals, no trailing zeros (21,4; 360). */
function idNum(v: number): string {
  const r = Math.round(v * 100) / 100;
  return String(r).replace(".", ",");
}

function totalsOf(nodes: readonly DiagramNode[]): Omit<RackTotals, "baseline"> | undefined {
  const kws = nodes.map((n) => n.kw).filter((v): v is number => typeof v === "number");
  const kgs = nodes.map((n) => n.kg).filter((v): v is number => typeof v === "number");
  if (kws.length === 0 && kgs.length === 0) return undefined;
  const sum = (a: number[]) => a.reduce((t, v) => t + v, 0);
  const kwPartial = kws.length > 0 && kws.length < nodes.length;
  const kgPartial = kgs.length > 0 && kgs.length < nodes.length;
  const parts: string[] = [];
  if (kws.length) parts.push(`${idNum(sum(kws))} kW${kwPartial ? " (sebagian)" : ""}`);
  if (kgs.length) parts.push(`${idNum(sum(kgs))} kg${kgPartial ? " (sebagian)" : ""}`);
  return {
    ...(kws.length ? { kw: Math.round(sum(kws) * 100) / 100 } : {}),
    ...(kgs.length ? { kg: Math.round(sum(kgs) * 100) / 100 } : {}),
    kwPartial,
    kgPartial,
    text: `Total ${parts.join(" · ")} [DITURUNKAN]`,
  };
}

/** The P1-rack R9 refusal (F11-B 3.1.4): a capacity refusal with the rack hint; nothing is cut. */
function rackOverCapacity(message: string, quantity: string, measured: number, limit: number, W: number): DiagramOverCapacity {
  return new DiagramOverCapacity(`P1-rack: ${message}`, {
    checkId: "P1-rack",
    family: "rack",
    quantity,
    unit: "mm",
    measured: Math.round(measured * 10) / 10,
    limit: Math.round(limit * 10) / 10,
    suggestion: `${RACK_ELEVATION_HINT} (lebar ${W} mm)`,
  });
}

/**
 * Stack the leader label blocks top to bottom, each as close to its device centre as the blocks above and below allow
 * (F11-B 3.1.3 rule 4). Returns the block tops, or null when the blocks do not fit between `lo` and `hi`.
 * @internal test seam
 */
export function stackLeaderBlocks(targets: readonly number[], heights: readonly number[], lo: number, hi: number): number[] | null {
  const n = targets.length;
  const need = heights.reduce((t, h) => t + h, 0);
  if (need > hi - lo + 1e-9) return null;
  const top = targets.map((t, i) => t - heights[i] / 2);
  for (let i = 0; i < n; i++) top[i] = Math.max(top[i], i === 0 ? lo : top[i - 1] + heights[i - 1]);
  for (let i = n - 1; i >= 0; i--) top[i] = Math.min(top[i], i === n - 1 ? hi - heights[i] : top[i + 1] - heights[i]);
  return top;
}

/** Rack elevation layout (F11-B 3.1.3); `layoutRackDetail` dispatches to it. @internal test seam */
export function layoutRackElevation(s: StudioDiagramV1, sheet: DiagramSheet): RackElevationLayout {
  const L = latticeOf(sheet);
  const W = L.W;
  const units = Number(s.units);
  const uMm = typeof s.u_height_mm === "number" ? s.u_height_mm : RACK_U_HEIGHT_MM;
  const face = s.rack_face === "rear" ? "rear" : "front";
  const rulerX = 0;
  const rackX = rulerX + RACK_RULER_MM;
  const rackW = rackBodyWidthMm(s, W);
  const rackRight = rackX + rackW;

  // Rule 3: header above the rack.
  const head = role("table_header");
  const headMm = pt2mm(head.size);
  const top = L.top;
  const headerBaseline = top + FONT_ASCENT_EM * headMm;
  const rackTop = top + headMm * LINE_HEIGHT_EM + BAND_GAP_MM;
  const rackBottom = rackTop + units * uMm;
  const headerText = `${face === "rear" ? "MUKA BELAKANG" : "MUKA DEPAN"} · ${units}U · U dihitung dari bawah`;

  // Rule 1: boxes from u/size (U1 at the bottom); rule 8: top of rack first.
  const specNodes = s.nodes ?? [];
  const byIndex = new Map(rackSpans(s as unknown as Record<string, unknown>).map((sp) => [sp.index, sp] as const));
  const devices: RackDevice[] = [];
  specNodes.forEach((n, i) => {
    const sp = byIndex.get(i);
    if (!sp) return; // refused by P1-rack R3 before the layout runs
    const size = sp.top - sp.u + 1;
    const y = rackTop + (units - sp.top) * uMm;
    const h = size * uMm;
    let inside = false;
    if (size >= 2) {
      const plan = planNodeText(n, rackW, h);
      inside = !plan.overflow && plan.needH <= h + 1e-9;
    }
    devices.push({ id: n.id, u: sp.u, size, top: sp.top, x: rackX, y, w: rackW, h, inside, halfDepth: n.half_depth === true });
  });
  devices.sort((a, b) => b.u - a.u);
  const nodes: Record<string, DiagramBox> = {};
  for (const d of devices) nodes[d.id] = { x: d.x, y: d.y, w: d.w, h: d.h };

  // Rule 4: leader labels, stacked between the header top and the rack bottom. Row 67b (row 68 request a): when the
  // header (measured as svgText prints it: caps, tracked, weight) reaches the first jog x, a block in the header band
  // would overlap it (8U, six 1U leaders at 128 mm), so the stack then starts at the rack top; R9 follows that limit.
  const headerRight = rulerX + measure(headerText, head.size, "struct", { bold: (head.weight ?? 400) >= 600, trackMm: head.track_em ? headMm * head.track_em : 0, caps: roleUpper("table_header") });
  const headerClash = headerRight > rackRight + LEADER_FIRST_MM - 0.5;
  const lo = headerClash ? rackTop : top;
  const labMm = pt2mm(RACK_LEADER_LABEL_PT);
  const subMm = pt2mm(RACK_LEADER_SUB_PT);
  const byId = new Map(specNodes.map((n) => [n.id, n] as const));
  const lead = devices.filter((d) => !d.inside);
  const texts = lead.map((d) => ({ label: textOf(byId.get(d.id)?.label), sub: textOf(byId.get(d.id)?.sub) }));
  const heights = texts.map((t) => (labMm + (t.sub ? subMm : 0)) * RACK_LEADER_LEADING);
  const anchors = lead.map((d) => d.y + d.h / 2);
  const tops = stackLeaderBlocks(anchors, heights, lo, rackBottom);
  if (!tops) {
    const need = heights.reduce((t, h) => t + h, 0);
    throw rackOverCapacity(
      `${lead.length} label penunjuk butuh ${need.toFixed(1)} mm, ${headerClash ? "rak" : "rak dan kepala"} hanya ${(rackBottom - lo).toFixed(1)} mm`,
      "tinggi tumpukan label penunjuk",
      need,
      rackBottom - lo,
      W,
    );
  }
  // Jogs: a chain of leaders shifted the same way gets distinct jog x, so no leader crosses another (the leader whose
  // label moved furthest from its device jogs nearest the text).
  const centre = tops.map((t, i) => t + heights[i] / 2);
  const delta = centre.map((c, i) => c - anchors[i]);
  const rank = lead.map(() => 0);
  const span = (i: number): [number, number] => [Math.min(anchors[i], centre[i]), Math.max(anchors[i], centre[i])];
  const overlap = (i: number, j: number) => span(i)[0] < span(j)[1] + 1e-9 && span(j)[0] < span(i)[1] + 1e-9;
  for (let i = 0; i < lead.length; i++) {
    if (Math.abs(delta[i]) < 1e-9) continue;
    const down = delta[i] > 0;
    // down: count the chain below; up: count the chain above.
    for (let j = down ? i + 1 : i - 1; j >= 0 && j < lead.length; j += down ? 1 : -1) {
      if (Math.abs(delta[j]) < 1e-9 || delta[j] > 0 !== down || !overlap(down ? j - 1 : j + 1, j)) break;
      rank[i]++;
    }
  }
  const maxRank = Math.max(0, ...rank);
  const textX = rackRight + LEADER_FIRST_MM + maxRank * LEADER_JOG_STEP_MM + LEADER_TEXT_GAP_MM;
  const avail = W - textX;
  const widest = Math.max(
    0,
    // Row 67b (row 68 request b): a half-depth leader label is drawn with RACK_HALF_SUFFIX (decor rule 6); measure that.
    ...texts.map((t, i) =>
      Math.max(
        measure(lead[i].halfDepth ? t.label + RACK_HALF_SUFFIX : t.label, RACK_LEADER_LABEL_PT, "struct"),
        t.sub ? measure(t.sub, RACK_LEADER_SUB_PT, "struct") : 0,
      ),
    ),
  );
  if (widest > avail + 1e-9) {
    throw rackOverCapacity(`label penunjuk ${widest.toFixed(1)} mm lebih lebar dari kolom label ${avail.toFixed(1)} mm`, "lebar label penunjuk", widest, avail, W);
  }
  const leaders: RackLeader[] = lead.map((d, i) => {
    const jogX = rackRight + LEADER_FIRST_MM + rank[i] * LEADER_JOG_STEP_MM;
    const labelBaseline = tops[i] + FONT_ASCENT_EM * labMm * RACK_LEADER_LEADING;
    const points: Array<[number, number]> =
      Math.abs(delta[i]) < 1e-9
        ? [
            [rackRight, anchors[i]],
            [textX - 0.6, anchors[i]],
          ]
        : [
            [rackRight, anchors[i]],
            [jogX, anchors[i]],
            [jogX, centre[i]],
            [textX - 0.6, centre[i]],
          ];
    return {
      id: d.id,
      label: texts[i].label,
      sub: texts[i].sub,
      anchorY: anchors[i],
      blockTop: tops[i],
      blockH: heights[i],
      labelBaseline,
      ...(texts[i].sub ? { subBaseline: labelBaseline + subMm * RACK_LEADER_LEADING } : {}),
      textX,
      points,
    };
  });

  // Rule 5: empty U runs (hatched and labelled by the decor; DATUM-49 reports them).
  const empty: RackEmptyRun[] = rackEmptyRuns(units, rackSpans(s as unknown as Record<string, unknown>)).map((r) => ({
    from: r.from,
    to: r.to,
    y: rackTop + (units - r.to) * uMm,
    h: (r.to - r.from + 1) * uMm,
    text: `kosong U${r.from}-U${r.to}`,
  }));

  // Rule 7: totals line under the rack.
  const t = totalsOf(specNodes);
  const capMm = pt2mm(role("caption").size);
  const totals = t ? { ...t, baseline: rackBottom + BAND_GAP_MM + FONT_ASCENT_EM * capMm } : undefined;
  const contentBottom = totals ? rackBottom + BAND_GAP_MM + capMm * LINE_HEIGHT_EM : rackBottom;

  const rack: RackElevationGeom = {
    mode: "elevation",
    units,
    face,
    uMm,
    rulerX,
    rulerW: RACK_RULER_MM,
    rackX,
    rackW,
    headerBaseline,
    headerText,
    rackTop,
    rackBottom,
    contentBottom,
    devices,
    leaders,
    empty,
    ...(totals ? { totals } : {}),
  };
  return { nodes, widthMm: W, heightMm: sheetHeight(L, Object.values(nodes), [], contentBottom), trueScale: true, contentBottomMm: contentBottom, rack };
}
