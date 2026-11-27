/**
 * Swarm 1.3.8 row 62 (F11-A 3.2 rules 3, 7, 9, B-18): the `sld` decoration module, ranked mode only (a legacy sld spec
 * gets nothing here, so its bytes stay). Reads `layout.sldRanked` and `layout.routes` (rows 61a/61b).
 * - Rail: the only heavy line at its centre y (as shape "bus"), tag/label/sub at its left end, clear of the feeds.
 * - Symbol node: the library symbol on its column line, no box; conductor pieces from the box edges to the symbol's
 *   terminals; tag, label and sub beside the symbol (right, else left), clear of every route and other text. A
 *   changeover is turned 180 degrees so its common sits on the drop and its two contacts take the side feeds.
 *   Lint hooks: an unstroked `data-node` strip on the column (top/bottom ends) and one per side end.
 * - Decoration: shared trunk + bus of `splits` (conductor rules) and interlock lines (dashed hairline between the
 *   symbols at mid-height, label above).
 */
import type { DiagramNode, RoutedEdge, StudioDiagramV1 } from "../../../../contract";
import { FONT_ASCENT_EM, FONT_DESCENT_EM, measure } from "../../../chart/core/textfit";
import { symbolBody } from "../../../symbols";
import { EDGE_KINDS, LIMITS, STROKE_HAIR, STROKE_PRIMARY, colourOf, escAttr, lineSvg, pt2mm, pyNum, role, svgText } from "../../core";
import { DiagramDefect } from "../../core/defect";
import { edgeLineDash } from "../../core/svg";
import { nodeSymbolId } from "../../core/sheet";
import { capLineMm, capWidthMm, subLineMm, subWidthMm } from "../../fit/text";
import { sldRanked, type SldRankedLayout } from "../../layout-c/sld-ranked";
import type { FamilyDecor } from "../family-decor";
import type { Placement } from "../place";

type Pt = readonly [number, number];
type Box = [number, number, number, number];
type Line = { role: "caption" | "source_line" | "table_header"; text: string; w: number; size: number; pitch: number };
interface Txt { anchor: "start" | "end"; x: number; top: number; lines: Line[]; box: Box }
interface NodePlan { S: number; ax: number; my: number; txt: Txt | null; stubs: string[]; anchors: Pt[] }
interface Plan { nodes: Map<string, NodePlan>; decor: string[] }

const r2 = (v: number): string => pyNum(v, 2);
const CLEAR = 0.6;
const GAP = 1.0;
const SYMBOL_MM = 10;
const RAIL_W = STROKE_PRIMARY * 3;
/** Cell rows (of 24) where the conductor meets a symbol without top/bottom leads. */
const BODY: Readonly<Record<string, readonly [number, number]>> = {
  "iec:generator": [6, 18], "iec:motor": [6, 18], "iec:transformer": [8.6, 15.4], "iec:ct": [7.5, 16.5],
  "iec:battery": [7, 17], "iec:lamp": [7, 17], "iec:enclosure": [8, 16],
};
const isRail = (n: DiagramNode) => n.shape === "bus" || n.symbol === "iec:busbar";
const PLANS = new WeakMap<object, Plan>();

/** Symbol cell size (mm): 10 mm, more when the symbol's own text would print under the type floor. */
function cellMm(sid: string): number {
  const body = symbolBody(sid);
  const fonts = [...body.markup.matchAll(/font-size="([\d.]+)"/g)].map((m) => Number(m[1]));
  return fonts.length ? Math.max(SYMBOL_MM, (pt2mm(LIMITS.diagram_type_min_pt) / Math.min(...fonts)) * body.cellMm) : SYMBOL_MM;
}

/** Two lines at the break (`sep`) that gives the narrowest block; null when there is none. */
function split2(t: string, w: (x: string) => number, sep = " "): [string, string] | null {
  const ws = t.split(sep);
  let best: [string, string] | null = null;
  for (let i = 1; i < ws.length; i++) {
    const c: [string, string] = [ws.slice(0, i).join(sep), ws.slice(i).join(sep)];
    if (!best || Math.max(...c.map(w)) < Math.max(...best.map(w))) best = c;
  }
  return best;
}

function textLines(n: DiagramNode, wrap = false): Line[] {
  const h = role("table_header");
  const out: Line[] = [];
  const tag = String(n.tag ?? "");
  if (tag) out.push({ role: "table_header", text: tag, size: pt2mm(h.size), pitch: subLineMm(), w: measure(tag, h.size, "struct", { bold: true, caps: true, trackMm: pt2mm(h.size) * (h.track_em ?? 0) }) });
  const lab = String(n.label ?? "");
  for (const t of (wrap && split2(lab, capWidthMm)) || [lab]) out.push({ role: "caption", text: t, size: pt2mm(role("caption").size), pitch: capLineMm(), w: capWidthMm(t) });
  const sub = n.sub ? String(n.sub) : "";
  if (sub) for (const t of (wrap && split2(sub, subWidthMm, " · ")) || [sub]) out.push({ role: "source_line", text: t, size: pt2mm(role("source_line").size), pitch: subLineMm(), w: subWidthMm(t) });
  return out;
}

function txtAt(lines: Line[], anchor: "start" | "end", x: number, top: number): Txt {
  const w = Math.max(...lines.map((l) => l.w));
  const h = lines.reduce((a, l) => a + l.pitch, 0);
  return { anchor, x, top, lines, box: [anchor === "start" ? x : x - w, top, anchor === "start" ? x + w : x, top + h] };
}

/** Segment p-q against box b grown by CLEAR (Liang-Barsky). */
function hits(p: Pt, q: Pt, b: Box): boolean {
  let t0 = 0;
  let t1 = 1;
  const d = [q[0] - p[0], q[1] - p[1]];
  const lim: Array<[number, number]> = [[-d[0], p[0] - (b[0] - CLEAR)], [d[0], b[2] + CLEAR - p[0]], [-d[1], p[1] - (b[1] - CLEAR)], [d[1], b[3] + CLEAR - p[1]]];
  for (const [pp, qq] of lim) {
    if (Math.abs(pp) < 1e-12) {
      if (qq < 0) return false;
    } else if (pp < 0) t0 = Math.max(t0, qq / pp);
    else t1 = Math.min(t1, qq / pp);
  }
  return t0 <= t1;
}
const overlap = (a: Box, b: Box) => a[0] < b[2] + CLEAR && b[0] < a[2] + CLEAR && a[1] < b[3] + CLEAR && b[1] < a[3] + CLEAR;

function plan(s: StudioDiagramV1, place: Placement): Plan | null {
  const lay = place.layout as { sldRanked?: SldRankedLayout; routes?: RoutedEdge[]; nodes: Record<string, { x: number; y: number; w: number; h: number }>; widthMm: number };
  const k = lay.sldRanked;
  if (!k || !sldRanked(s)) return null;
  const known = PLANS.get(lay);
  if (known) return known;
  const nodes = s.nodes ?? [];
  const B = lay.nodes;
  const W = lay.widthMm;
  const routes = lay.routes ?? [];
  const kindOf = (id: string) => (s.edges ?? []).find((e) => e.to === id && e.kind !== "control")?.kind ?? "data";
  const segs: Array<[Pt, Pt]> = routes.flatMap((r) => r.points.slice(1).map((q, i) => [r.points[i], q] as [Pt, Pt]));
  for (const sp of k.splits) segs.push(sp.trunk as [Pt, Pt], sp.bus as [Pt, Pt]);
  const busy: Box[] = [];
  const out: Plan = { nodes: new Map(), decor: [] };
  // pass 1: geometry (strips, rails, box nodes) so every text sees all of it
  for (const n of nodes) {
    const b = B[n.id];
    if (!b) continue;
    const sid = isRail(n) ? null : nodeSymbolId(n);
    if (isRail(n)) busy.push([b.x, b.y + b.h / 2 - RAIL_W / 2, b.x + b.w, b.y + b.h / 2 + RAIL_W / 2]);
    else if (!sid) busy.push([b.x, b.y, b.x + b.w, b.y + b.h]);
    else {
      const S = cellMm(sid);
      if (S > b.h) throw new DiagramDefect(`CP-45: simbol ${sid} pada simpul '${n.id}' tidak muat terbaca (perlu ${r2(S)} mm, tinggi ${r2(b.h)} mm) (SM-01)`, { checkId: "CP-45" });
      const ax = k.axis[n.id] ?? b.x + b.w / 2;
      out.nodes.set(n.id, { S, ax, my: b.y + b.h / 2, txt: null, stubs: [], anchors: [] });
      busy.push([ax - S / 2, b.y, ax + S / 2, b.y + b.h]);
    }
  }
  // interlocks: between the symbols at mid-height, label above
  for (const il of k.interlocks) {
    const [a, c] = il.between.map((id) => out.nodes.get(id));
    const y = il.line[0][1];
    const x0 = a && c ? Math.min(a.ax + a.S / 2, c.ax + c.S / 2) : il.line[0][0];
    const x1 = a && c ? Math.max(a.ax - a.S / 2, c.ax - c.S / 2) : il.line[1][0];
    segs.push([[x0, y], [x1, y]]);
    out.decor.push(lineSvg(x0, y, x1, y, "ink700", STROKE_HAIR, edgeLineDash("control")).replace("/>", ` data-interlock="${escAttr(il.between.join(" "))}"/>`));
    const t = txtAt([{ role: "source_line", text: il.label, size: pt2mm(role("source_line").size), pitch: subLineMm(), w: subWidthMm(il.label) }], "start", 0, 0);
    const lx = (x0 + x1) / 2;
    const base = y - CLEAR - FONT_DESCENT_EM * t.lines[0].size;
    out.decor.push(svgText(lx, base, il.label, { role: "source_line", colourToken: "ink700" }));
    busy.push([lx - t.lines[0].w / 2, base - FONT_ASCENT_EM * t.lines[0].size, lx + t.lines[0].w / 2, base + FONT_DESCENT_EM * t.lines[0].size]);
  }
  for (const sp of k.splits) {
    const c = EDGE_KINDS[kindOf(sp.id) as keyof typeof EDGE_KINDS]?.colour ?? "ink900";
    for (const [p, q] of [sp.trunk, sp.bus]) if (Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-6) out.decor.push(lineSvg(p[0], p[1], q[0], q[1], c, STROKE_PRIMARY));
  }
  // pass 2: conductor pieces of each symbol node (geometry the texts must clear)
  const cands = new Map<string, Txt[]>();
  for (const n of nodes) {
    const b = B[n.id];
    const np = out.nodes.get(n.id);
    if (!b) continue;
    if (isRail(n)) {
      const cy = b.y + b.h / 2;
      const ls = textLines(n);
      const H = ls.reduce((a, l) => a + l.pitch, 0);
      const [up, dn] = [cy - RAIL_W / 2 - CLEAR - H, cy + RAIL_W / 2 + CLEAR];
      out.nodes.set(n.id, { S: 0, ax: 0, my: cy, txt: null, stubs: [], anchors: [] });
      cands.set(n.id, [txtAt(ls, "start", b.x, up), txtAt(ls, "start", b.x, dn), txtAt(ls, "end", b.x + b.w, up), txtAt(ls, "end", b.x + b.w, dn)]);
      continue;
    }
    if (!np) continue;
    const { S, ax, my } = np;
    const sid = nodeSymbolId(n)!;
    const co = sid === "iec:changeover";
    const cx = (u: number) => ax - S / 2 + (u * S) / 24;
    const cyy = (v: number) => my - S / 2 + (v * S) / 24;
    const path = (pts: Pt[], kind: string = kindOf(n.id)) => {
      const dash = edgeLineDash(kind as keyof typeof EDGE_KINDS);
      const c = colourOf(EDGE_KINDS[kind as keyof typeof EDGE_KINDS]?.colour ?? "ink900");
      np.stubs.push(`<path d="M ${pts.map((p) => `${r2(p[0])} ${r2(p[1])}`).join(" L ")}" fill="none" stroke="${c}" stroke-width="${r2(STROKE_PRIMARY)}"${dash ? ` stroke-dasharray="${dash}"` : ""}/>`);
      for (let i = 1; i < pts.length; i++) segs.push([pts[i - 1], pts[i]]);
    };
    const [vt, vb] = BODY[sid] ?? [0, 24];
    const eps = 1e-6;
    let top = false;
    let bot = k.splits.some((x) => x.id === n.id);
    for (const r of routes) {
      for (const p of [...(r.from === n.id ? [r.points[0]] : []), ...(r.to === n.id ? [r.points[r.points.length - 1]] : [])]) {
        const atTop = Math.abs(p[1] - b.y) < eps;
        if (atTop || Math.abs(p[1] - b.y - b.h) < eps) {
          // a top or bottom end off the column line jogs to it halfway to the symbol
          if (atTop) top = true;
          else bot = true;
          const jy = atTop ? (b.y + cyy(vt)) / 2 : (b.y + b.h + cyy(vb)) / 2;
          if (Math.abs(p[0] - ax) > eps) path([p, [p[0], jy], [ax, jy]], r.kind);
          continue;
        }
        // a side end: to the strip edge; a changeover's side feed on to its contact (turned cell: contacts at u 7 / 17)
        const right = p[0] > ax;
        np.anchors.push(p);
        if (co && r.kind !== "control" && Math.abs(p[1] - my) < eps) path([p, [cx(right ? 17 : 7), my], [cx(right ? 17 : 7), cyy(7.9)]], r.kind);
        else path([p, [ax + ((right ? 1 : -1) * S) / 2, p[1]]], r.kind);
      }
    }
    if (top && !co) path([[ax, b.y], [ax, cyy(vt)]]);
    if (bot) path([[ax, cyy(co ? 24 : vb)], [ax, b.y + b.h]]);
    // beside the symbol: right, left; centred, top, bottom of the box; then the same with the label on two lines
    const xs: Array<["start" | "end", number]> = [["start", ax + S / 2 + GAP], ["end", ax - S / 2 - GAP]];
    cands.set(n.id, [textLines(n), textLines(n, true)].flatMap((ls) => {
      const H = ls.reduce((a, l) => a + l.pitch, 0);
      return [my - H / 2, b.y, b.y + b.h - H].flatMap((t) => xs.map(([a, x]) => txtAt(ls, a, x, t)));
    }));
  }
  // pass 3: texts in node order, first free candidate; a text with none moves one earlier text that blocks it
  const placed = new Map<string, Txt>();
  const free = (t: Txt, skip?: string) =>
    t.box[0] >= 0 && t.box[2] <= W && !segs.some(([p, q]) => hits(p, q, t.box)) && !busy.some((o) => overlap(o, t.box)) &&
    ![...placed].some(([id, o]) => id !== skip && overlap(o.box, t.box));
  for (const [id, cs] of cands) {
    let t = cs.find((c) => free(c));
    for (const c of t ? [] : cs) {
      const block = [...placed].filter(([, o]) => overlap(o.box, c.box));
      const geo = !(c.box[0] >= 0 && c.box[2] <= W && !segs.some(([p, q]) => hits(p, q, c.box)) && !busy.some((o) => overlap(o, c.box)));
      if (geo || block.length !== 1) continue;
      const [bid] = block[0];
      const alt = cands.get(bid)!.find((o) => !overlap(o.box, c.box) && free(o, bid));
      if (!alt) continue;
      placed.set(bid, alt);
      t = c;
      break;
    }
    placed.set(id, t ?? cs[0]);
  }
  for (const [id, t] of placed) out.nodes.get(id)!.txt = t;
  PLANS.set(lay, out);
  return out;
}

function textSvg(t: Txt): string[] {
  let y = t.top;
  return t.lines.map((l) => {
    const base = y + FONT_ASCENT_EM * l.size;
    y += l.pitch;
    const c = l.role === "caption" ? "ink900" : l.role === "table_header" ? "ink400" : undefined;
    return svgText(t.x, base, l.text, { role: l.role, anchor: t.anchor, ...(c ? { colourToken: c } : {}) });
  });
}

const hidden = (x: number, y: number, w: number, h: number, id: string) =>
  `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" data-node="${escAttr(id)}" fill="none" stroke="none" stroke-width="0"/>`;

export const sldDecor: FamilyDecor = {
  laysRoutes: (s) => sldRanked(s),
  decorSvg: (s, place) => plan(s, place)?.decor ?? [],
  nodeSvg: (s, nd, place) => {
    const p = plan(s, place);
    const np = p?.nodes.get(nd.id);
    if (!p || !np) return null;
    const b = (place.layout as { nodes: Record<string, { x: number; y: number; w: number; h: number }> }).nodes[nd.id];
    if (isRail(nd.spec)) {
      const y = r2(np.my);
      const bar = `<line x1="${r2(b.x)}" y1="${y}" x2="${r2(b.x + b.w)}" y2="${y}" fill="none" stroke="${colourOf("ink900")}" stroke-width="${r2(RAIL_W)}" data-mark="node"/>`;
      return [bar, ...(np.txt ? textSvg(np.txt) : [])];
    }
    const sid = nodeSymbolId(nd.spec)!;
    const body = symbolBody(sid);
    const sc = np.S / body.cellMm;
    const markup = body.markup.replace(/stroke-width="([\d.]+)"/g, (_, w: string) => `stroke-width="${pyNum(Number(w) / sc, 4)}"`);
    const turn = sid === "iec:changeover" ? ` rotate(180 ${body.cellMm / 2} ${body.cellMm / 2})` : "";
    return [
      hidden(np.ax - np.S / 2, b.y, np.S, b.h, nd.id),
      ...np.anchors.map((a) => `<line x1="${r2(a[0])}" y1="${r2(a[1] - 1)}" x2="${r2(a[0])}" y2="${r2(a[1] + 1)}" data-node="${escAttr(nd.id)}" fill="none" stroke="none" stroke-width="0"/>`),
      ...np.stubs,
      `<g data-symbol="${escAttr(body.id)}" data-symbol-of="${escAttr(nd.id)}" transform="translate(${r2(np.ax - np.S / 2)} ${r2(np.my - np.S / 2)}) scale(${pyNum(sc, 4)})${turn}">${markup}</g>`,
      ...(np.txt ? textSvg(np.txt) : []),
    ];
  },
};
