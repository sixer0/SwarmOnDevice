/**
 * Swarm 1.3.8 row 54a stub, filled by row 72 (F11-B 3.4.2 rules 2-7, 3.4.4; Corpus Gambar 9.3): the `scaleplan` render.
 * Everything is drawn from `layout.scaleplan` (row 71, layout-d/scaleplan.ts), the true-scale plan placement keeps off
 * the lattice (build/place.ts `placeTrueScale`, row 67).
 *
 * - `decorSvg` (under the zones, connectors and nodes): area patterns (45 / 135 degree vector hatch, dots, open) cut
 *   to each `area_m` box, the grid lines (ink100 0.18 mm) and the drawing frame (hair ink400), the grid labels (letters
 *   west to east along the top, numbers north to south along the left, cell middles), the scale bar (three alternating
 *   segments, tick labels 0, s, 2s, 3s under the segment ends; no tick strokes, which ran into the digits), the scale text (ratio part only when the layout printed it: f = 1 and no `sheet`,
 *   U28 Q9), the `crs` line of a map and the north arrow (half-filled, rotated by `north_deg`, "U" above it, "utara
 *   grid"/"utara sejati" under it on a map). The area outline and label stay with the zone drawing of build/svg.ts.
 * - `nodeSvg`: each footprint as a paper-filled outline (`data-node`, so grid lines and patterns never run through its
 *   text) with the label inside, or its callout number when the layout put the label in the key.
 *
 * The `SCALE_RATIO_DROPPED` notice (f < 1) lives in `layout.scaleplan.notice`; the report carries it (build/svg.ts).
 * Text is never scaled with `f`; the bar is drawn at the final drawing scale, so it stays true after a shrink.
 */
import type { ScalePlanGeometry, ScalePlanLayout } from "../../layout-d/scaleplan";
import { STROKE_FLOOR_MM, STROKE_HAIR, STROKE_PRIMARY, DASH_PATTERNS, colourOf, escAttr, estTextPt, hatchLinesSvg, lineSvg, pt2mm, pyNum, svgText } from "../../core";
import type { FamilyDecor } from "../family-decor";

/** Text size of every scaleplan text (9.3: 5.9 pt), as measured by the layout. */
const TEXT_PT = 5.9;
/** Baseline below the vertical centre of a text line: (ascent - descent) / 2 of the Plex em box (as relmatrix). */
const BASELINE_EM = (1.025 - 0.275) / 2;
/** Dot pattern: pitch of the hatch (core HATCH_PITCH_MM) and dot radius. */
const DOT_PITCH_MM = 1.6;
const DOT_R_MM = 0.22;
/** Area label inset from the area's top-left corner, and the paper ground's pad around it. */
const AREA_LABEL_INSET_MM = 0.8;
const GROUND_PAD_MM = 0.3;

const n2 = (v: number): string => pyNum(v, 2);

const planOf = (layout: unknown): ScalePlanGeometry | undefined => {
  const g = (layout as Partial<Pick<ScalePlanLayout, "scaleplan">>).scaleplan;
  return g && Array.isArray(g.footprints) && g.bar ? g : undefined;
};

const textOpts = (role: "caption" | "table_numerals", anchor: "start" | "middle" | "end") =>
  ({ role, sizePt: TEXT_PT, colourToken: "ink900", upper: false, anchor }) as const;

/** Dots on the global 1.6 mm lattice (cell middles) inside the box, so two builds and two boxes agree. */
function dotsSvg(x: number, y: number, w: number, h: number): string {
  const out: string[] = [];
  const i0 = Math.ceil((x + DOT_R_MM) / DOT_PITCH_MM - 0.5 - 1e-9);
  const i1 = Math.floor((x + w - DOT_R_MM) / DOT_PITCH_MM - 0.5 + 1e-9);
  const j0 = Math.ceil((y + DOT_R_MM) / DOT_PITCH_MM - 0.5 - 1e-9);
  const j1 = Math.floor((y + h - DOT_R_MM) / DOT_PITCH_MM - 0.5 + 1e-9);
  for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) out.push(`<circle cx="${n2((i + 0.5) * DOT_PITCH_MM)}" cy="${n2((j + 0.5) * DOT_PITCH_MM)}" r="${n2(DOT_R_MM)}"/>`);
  return out.length ? `<g fill="${colourOf("ink400")}" stroke="none" data-pattern="dots">${out.join("")}</g>` : "";
}

/** North arrow (9.3): a point up the axis, the left half filled, the right half open; rotated by `north_deg`. */
function northSvg(n: ScalePlanGeometry["north"]): string[] {
  const a = (n.rotateDeg * Math.PI) / 180;
  const r = n.sizeMm / 2;
  // unrotated: tip (0, -r), base corners (-0.6 r, r) and (0.6 r, r), notch (0, 0.45 r); sheet y down, clockwise turn
  const rot = (px: number, py: number): string => `${n2(n.cx + px * Math.cos(a) - py * Math.sin(a))} ${n2(n.cy + px * Math.sin(a) + py * Math.cos(a))}`;
  const tip = rot(0, -r);
  const notch = rot(0, 0.45 * r);
  const left = rot(-0.6 * r, r);
  const right = rot(0.6 * r, r);
  const ink = colourOf("ink900");
  const out = [
    `<path d="M ${tip} L ${left} L ${notch} Z" fill="${ink}" stroke="none" data-north="${n2(n.rotateDeg)}"/>`,
    `<path d="M ${tip} L ${left} L ${notch} L ${right} Z" fill="none" stroke="${ink}" stroke-width="${n2(STROKE_HAIR)}" stroke-linejoin="miter"/>`,
    svgText(n.cx, n.labelY, n.label, textOpts("caption", "middle")),
  ];
  if (n.ref && n.refY !== undefined) out.push(svgText(n.cx, n.refY, n.ref, textOpts("caption", "middle")));
  return out;
}

function decorSvg(g: ScalePlanGeometry): string[] {
  const out: string[] = [];
  const d = g.drawing;
  // 1. area patterns, under everything else (never colour alone, GD-09-05)
  for (const a of g.areas) {
    const { x, y, w, h } = a.box;
    if (a.pattern === "hatch45") out.push(hatchLinesSvg(x, y, w, h, 45));
    else if (a.pattern === "hatch135") out.push(hatchLinesSvg(x, y, w, h, 135));
    else if (a.pattern === "dots") out.push(dotsSvg(x, y, w, h));
  }
  // area outlines (hair ink400, dashed like a zone frame); build/svg.ts leaves `area_m` zones to this module (F11-I)
  for (const a of g.areas) {
    const { x, y, w, h } = a.box;
    out.push(`<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" fill="none" stroke="${colourOf("ink400")}" stroke-width="${n2(STROKE_HAIR)}" stroke-dasharray="${DASH_PATTERNS.dashed}" data-area="${escAttr(a.id)}"/>`);
  }
  // 2. grid lines inside the drawing (ink100 0.18 mm), then the drawing frame (hair ink400)
  if (g.grid) {
    for (const x of g.grid.xs.slice(1, -1)) out.push(lineSvg(x, d.y, x, d.y + d.h, "ink100", STROKE_FLOOR_MM));
    for (const y of g.grid.ys.slice(1, -1)) out.push(lineSvg(d.x, y, d.x + d.w, y, "ink100", STROKE_FLOOR_MM));
  }
  out.push(lineSvg(d.x, d.y, d.x + d.w, d.y, "ink400", STROKE_HAIR));
  out.push(lineSvg(d.x + d.w, d.y, d.x + d.w, d.y + d.h, "ink400", STROKE_HAIR));
  out.push(lineSvg(d.x + d.w, d.y + d.h, d.x, d.y + d.h, "ink400", STROKE_HAIR));
  out.push(lineSvg(d.x, d.y + d.h, d.x, d.y, "ink400", STROKE_HAIR));
  // 3. scale bar: three segments alternating filled / open, 1.4 mm high, true at the final scale
  const b = g.bar;
  const ink = colourOf("ink900");
  for (let i = 0; i < b.ticks.length - 1; i++) {
    const x = b.x + i * b.segmentMm;
    out.push(
      `<rect x="${n2(x)}" y="${n2(b.y)}" width="${n2(b.segmentMm)}" height="${n2(b.h)}" fill="${i % 2 === 0 ? ink : colourOf("paper")}" stroke="${ink}" stroke-width="${n2(STROKE_HAIR)}" data-scale-bar="${i}"/>`,
    );
  }
  // 4. texts last: area labels (top-left inside, on a paper ground over the pattern; an area too small for its label
  //    leaves it to the key), grid labels, tick labels, scale text, crs, north arrow
  const th = pt2mm(TEXT_PT);
  for (const a of g.areas) {
    const { x, y, w, h } = a.box;
    const tw = estTextPt(a.label, TEXT_PT);
    if (tw + 2 * AREA_LABEL_INSET_MM > w || th + 2 * AREA_LABEL_INSET_MM > h) continue;
    const gx = x + AREA_LABEL_INSET_MM - GROUND_PAD_MM;
    const gy = y + AREA_LABEL_INSET_MM - GROUND_PAD_MM;
    out.push(`<g data-text-ground="1"><rect x="${n2(gx)}" y="${n2(gy)}" width="${n2(tw + 2 * GROUND_PAD_MM)}" height="${n2(th + 2 * GROUND_PAD_MM)}" fill="${colourOf("paper")}" stroke="none"/></g>`);
    out.push(svgText(x + AREA_LABEL_INSET_MM, y + AREA_LABEL_INSET_MM + th / 2 + BASELINE_EM * th, a.label, { ...textOpts("caption", "start"), colourToken: "ink700" }));
  }
  if (g.grid) {
    for (const c of g.grid.columns) out.push(svgText(c.x, c.y, c.text, textOpts("table_numerals", "middle")));
    for (const r of g.grid.rows) out.push(svgText(r.x, r.y, r.text, textOpts("table_numerals", "middle")));
  }
  for (const t of b.ticks) if (t.labelled) out.push(svgText(t.x, b.tickBaseline, t.text, textOpts("table_numerals", "middle")));
  out.push(svgText(g.scaleText.x, g.scaleText.baseline, g.scaleText.text, textOpts("caption", "start")));
  if (g.crsText) out.push(svgText(g.crsText.x, g.crsText.baseline, g.crsText.text, textOpts("caption", "start")));
  out.push(...northSvg(g.north));
  return out;
}

function nodeSvg(g: ScalePlanGeometry, id: string): string[] | null {
  const p = g.footprints.find((f) => f.id === id);
  if (!p) return null;
  const { x, y, w, h } = p.box;
  const sw = STROKE_PRIMARY;
  const out = [
    `<rect x="${n2(x)}" y="${n2(y)}" width="${n2(w)}" height="${n2(h)}" data-node="${escAttr(id)}" fill="${colourOf("paper")}" stroke="${colourOf("ink900")}" stroke-width="${n2(sw)}"/>`,
  ];
  const by = y + h / 2 + BASELINE_EM * pt2mm(TEXT_PT);
  if (p.mode === "inside") out.push(svgText(x + w / 2, by, p.label, textOpts("caption", "middle")));
  else out.push(svgText(x + w / 2, by, String(p.callout), textOpts("table_numerals", "middle")));
  return out;
}

export const scaleplanDecor: FamilyDecor = {
  decorSvg: (_s, place) => {
    const g = planOf(place.layout);
    return g ? decorSvg(g) : [];
  },
  nodeSvg: (_s, nd, place) => {
    const g = planOf(place.layout);
    return g ? nodeSvg(g, nd.id) : null;
  },
};
