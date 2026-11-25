/**
 * Swarm 1.3.8 row 54a stub, filled by row 68 (F11-B 3.1.3 rules 2-7, Corpus Gambar 9.1, M603 DC-01..03): the rack
 * ELEVATION render. Everything is drawn from `layout.rack` (row 67, layout-c/rack.ts) at true scale; a legacy rack (no
 * `units`, no `layout.rack`) gets nothing from this module, so its bytes stay those of b14aa8750a (clean-svg manifest).
 *
 * - `decorSvg` (under the nodes): the hatch of every empty U run with its "kosong U<a>-U<b>" text (the hatch stops
 *   short of the text on both sides, no knockout band), the rack body frame (four primary rules), the U ruler (every U,
 *   5.5 pt mono, right-aligned in the 6 mm column, U1 at the floor), the header above the rack (table_header) and the
 *   totals line under it (caption; decimal comma, "(sebagian)", [DITURUNKAN] come from the layout's text).
 * - `nodeSvg`: a device whose label sits on a leader (every 1U, and a 2U+ whose text does not fit) is the plain node
 *   box without its inner texts, then the orthogonal leader (hair path, no mark: not a connector) and the label and
 *   sub at the layout's baselines (6 / 5.5 pt). A half-depth device gets a short-dashed rule inside the box's right
 *   side and " · ½ dalam" after its label (rule 6); an inside label that would no longer fit with the suffix takes
 *   it on the sub line instead. Any other device keeps the plain `nodeSvg` drawing (`null`).
 */
import type { DiagramNode } from "../../../../contract";
import {
  STROKE_HAIR,
  STROKE_PRIMARY,
  colourOf,
  escAttr,
  hatchLinesSvg,
  lineSvg,
  nodeSvg as plainNodeSvg,
  pt2mm,
  pyNum,
  svgText,
  type SheetNode,
} from "../../core";
import { measure } from "../../../chart/core/textfit";
import { planNodeText } from "../../fit/text";
import type { RackElevationGeom } from "../../layout-c/rack";
import type { FamilyDecor } from "../family-decor";
import type { Placement } from "../place";

/** U numbers (rule 2: 5.5 pt mono, every U) and their gap to the rack body. */
const RULER_PT = 5.5;
const RULER_GAP_MM = 0.8;
/** Leader label and sub sizes: the layout's (layout-c/rack.ts RACK_LEADER_*_PT), so the stack it measured is drawn. */
const LEADER_LABEL_PT = 6;
const LEADER_SUB_PT = 5.5;
/** Empty-run text size and the clear gap the hatch keeps on each side of it. */
const EMPTY_PT = 5.5;
const EMPTY_GAP_MM = 0.6;
/** Half-depth rule (rule 6): inset from the box's right side and its own short dash (the token dashes outrun 1U). */
const HALF_INSET_MM = 1.2;
const HALF_DASH = "0.6,0.4";
const HALF_SUFFIX = " · ½ dalam";
/** Baseline below the vertical centre of a text line: (ascent - descent) / 2 of the Plex em box (as decor/relmatrix). */
const BASELINE_EM = (1.025 - 0.275) / 2;

const n2 = (v: number): string => pyNum(v, 2);

const rackOf = (place: Placement): RackElevationGeom | undefined => {
  const g = place.layout.rack;
  return g && g.mode === "elevation" ? g : undefined;
};

function decorSvg(g: RackElevationGeom): string[] {
  const out: string[] = [];
  const left = g.rackX;
  const right = g.rackX + g.rackW;
  // 1. empty U runs: hatch left and right of the text, then the text (rule 5, DC-02)
  const eMm = pt2mm(EMPTY_PT);
  for (const e of g.empty) {
    const tw = measure(e.text, EMPTY_PT, "struct");
    const cx = left + g.rackW / 2;
    const t0 = cx - tw / 2 - EMPTY_GAP_MM;
    const t1 = cx + tw / 2 + EMPTY_GAP_MM;
    const fits = tw + 2 * EMPTY_GAP_MM <= g.rackW && eMm <= e.h;
    if (fits) {
      out.push(hatchLinesSvg(left, e.y, t0 - left, e.h, 45), hatchLinesSvg(t1, e.y, right - t1, e.h, 45));
      out.push(svgText(cx, e.y + e.h / 2 + BASELINE_EM * eMm, e.text, { role: "caption", sizePt: EMPTY_PT, colourToken: "ink700", anchor: "middle", upper: false }));
    } else {
      out.push(hatchLinesSvg(left, e.y, g.rackW, e.h, 45));
    }
  }
  // 2. rack body frame (the node outlines lie on it; empty runs show it)
  out.push(
    lineSvg(left, g.rackTop, right, g.rackTop, "ink700", STROKE_PRIMARY),
    lineSvg(right, g.rackTop, right, g.rackBottom, "ink700", STROKE_PRIMARY),
    lineSvg(right, g.rackBottom, left, g.rackBottom, "ink700", STROKE_PRIMARY),
    lineSvg(left, g.rackBottom, left, g.rackTop, "ink700", STROKE_PRIMARY),
  );
  // 3. U ruler: U1 at the floor (rule 1), every U, right-aligned against the rack body
  const rMm = pt2mm(RULER_PT);
  for (let u = 1; u <= g.units; u++) {
    const cy = g.rackBottom - (u - 0.5) * g.uMm;
    out.push(svgText(left - RULER_GAP_MM, cy + BASELINE_EM * rMm, String(u), { role: "table_numerals", sizePt: RULER_PT, colourToken: "ink400", anchor: "end" }));
  }
  // 4. header (rule 3: face, height, numbering direction) and 5. totals (rule 7)
  out.push(svgText(g.rulerX, g.headerBaseline, g.headerText, { role: "table_header", colourToken: "ink700", anchor: "start" }));
  if (g.totals) out.push(svgText(g.rulerX, g.totals.baseline, g.totals.text, { role: "caption", colourToken: "ink700", anchor: "start", upper: false }));
  return out.filter((e) => e !== "");
}

/** The half-depth rule inside the box's right side (rule 6). */
const halfRuleSvg = (b: { x: number; y: number; w: number; h: number }): string =>
  lineSvg(b.x + b.w - HALF_INSET_MM, b.y + 0.4, b.x + b.w - HALF_INSET_MM, b.y + b.h - 0.4, "ink400", STROKE_HAIR, HALF_DASH);

function nodeSvg(g: RackElevationGeom, nd: SheetNode, place: Placement): string[] | null {
  const dev = g.devices.find((d) => d.id === nd.id);
  if (!dev) return null;
  const leader = g.leaders.find((l) => l.id === nd.id);
  if (!leader && !dev.halfDepth) return null; // inside label, full depth: the plain drawing
  const index = [...place.sheet.nodes.keys()].indexOf(nd.id);
  const opts = index >= 0 ? { index } : {};
  const box = { x: nd.x, y: nd.y, w: nd.w, h: nd.h };
  if (!leader) {
    // inside label, half depth: suffix on the label line when it still fits, else on the sub line
    const spec = nd.spec as DiagramNode;
    const lab = `${spec.label ?? ""}${HALF_SUFFIX}`;
    const fitsLabel = (() => {
      const p = planNodeText({ ...spec, label: lab }, nd.w, nd.h);
      return !p.overflow && p.needH <= nd.h + 1e-9;
    })();
    const withSuffix = fitsLabel ? { ...spec, label: lab } : { ...spec, sub: `${spec.sub ? `${spec.sub}` : ""}${HALF_SUFFIX}`.replace(/^ · /, "") };
    return [...plainNodeSvg({ ...nd, spec: withSuffix }, opts), halfRuleSvg(box)];
  }
  const out = plainNodeSvg(nd, opts).filter((e) => !e.startsWith("<text"));
  if (dev.halfDepth) out.push(halfRuleSvg(box));
  const d = leader.points.map(([x, y], i) => `${i ? "L" : "M"} ${n2(x)} ${n2(y)}`).join(" ");
  out.push(`<path d="${d}" fill="none" stroke="${colourOf("ink400")}" stroke-width="${n2(STROKE_HAIR)}" data-leader="${escAttr(nd.id)}"/>`);
  const label = dev.halfDepth ? `${leader.label}${HALF_SUFFIX}` : leader.label;
  out.push(svgText(leader.textX, leader.labelBaseline, label, { role: "caption", sizePt: LEADER_LABEL_PT, colourToken: "ink900", anchor: "start", upper: false }));
  if (leader.sub && leader.subBaseline !== undefined) {
    out.push(svgText(leader.textX, leader.subBaseline, leader.sub, { role: "caption", sizePt: LEADER_SUB_PT, colourToken: "ink400", anchor: "start", upper: false }));
  }
  return out;
}

export const rackDecor: FamilyDecor = {
  decorSvg: (_s, place) => {
    const g = rackOf(place);
    return g ? decorSvg(g) : [];
  },
  nodeSvg: (_s, nd, place) => {
    const g = rackOf(place);
    return g ? nodeSvg(g, nd, place) : null;
  },
};
