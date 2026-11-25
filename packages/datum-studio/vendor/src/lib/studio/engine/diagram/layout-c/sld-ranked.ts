/**
 * Swarm 1.3.8 row 61a (F11-A 3.2, B-18): the ranked single-line diagram layout. Top to bottom by level (`class.row`
 * on every node, else the longest power-edge depth), a rail alone on its level, sources above the first rail, each
 * branch a column (tidy columns of row 65a), merge nodes (two or more feeds) centred over their feeders with no column
 * of their own, control-only nodes one column at the right end of their level. Columns per section (above the first
 * rail, below each rail) are capped by `sldBranchCapacity`; over that DATUM-37-sheet. Drawing: row 62.
 * Row 61b (rules 8-9, C-12): `routes` hold each connector's own piece only, so no two share a run; shared trunks
 * and buses (`splits`) and interlock lines are layout data for row 62.
 * `sldRanked` decides the mode; a spec that does not meet it keeps the legacy layout of sld.ts byte for byte.
 */
import type { DiagramBox, DiagramEdgeKind, DiagramNode, DiagramSheet, LayoutResult, RoutedEdge, StudioDiagramV1 } from "../../../contract";
import { DiagramDefect } from "../core/defect";
import { GARIS_A_TOKENS, baselineStepMm, classGet, diagramDefect, latticeOf, nodeSize, sheetHeight, snap, snapFloor, type Lattice } from "./geometry";
import { sldBranchCapacity, sldRailWidth, type SldBus } from "./sld";
import { treeColumns } from "./tree-columns";

type Pt = readonly [number, number];
/** A parent with 2+ branches: trunk from its out terminal to the bus across their axes. */
export interface SldRankedSplit {
  readonly id: string;
  readonly trunk: readonly [Pt, Pt];
  readonly bus: readonly [Pt, Pt];
}
/** Rule 9: hairline between two adjacent switching devices at mid-height, `label` above. */
export interface SldRankedInterlock {
  readonly between: readonly [string, string];
  readonly label: string;
  readonly line: readonly [Pt, Pt];
}

/** Layout data the drawing (62) reads: `layout.sldRanked`. */
export interface SldRankedLayout {
  /** Level index (0 = top row) per node id. */
  readonly level: Readonly<Record<string, number>>;
  /** Column axis x (mm) per non-rail node: the vertical line its drops follow. */
  readonly axis: Readonly<Record<string, number>>;
  /** Rails top to bottom; `y` = centre line. */
  readonly rails: readonly SldBus[];
  /** Merge nodes and their feeders (power parents, edge order). */
  readonly merges: Readonly<Record<string, readonly string[]>>;
  /** Control-only nodes (no power edge). */
  readonly control: readonly string[];
  /** Columns used per section: [0] above the first rail, [k] below rail k-1. */
  readonly columns: readonly number[];
  readonly colW: number;
  readonly gap: number;
  readonly splits: readonly SldRankedSplit[];
  readonly interlocks: readonly SldRankedInterlock[];
}

interface SldRankedDetail {
  result: LayoutResult & { sldRanked: SldRankedLayout; routes: RoutedEdge[] };
  bus: SldBus;
  buses: SldBus[];
}

type Edge = { from: string; to: string; kind?: unknown; label?: unknown };

const isSldRail = (n: DiagramNode): boolean => n.shape === "bus" || n.symbol === "iec:busbar";
const isPower = (e: Edge): boolean => e.kind !== "control";

/**
 * F11-A 3.2 mode selection (same triggers as core/spec.ts `sldRankedMode`): `interlocks` given, a node drawn
 * `iec:busbar` without `shape: "bus"`, or an edge entering the first rail (node order) from a non-rail node.
 */
export function sldRanked(s: StudioDiagramV1): boolean {
  if ((s as { interlocks?: unknown }).interlocks !== undefined) return true;
  const nodes = s.nodes ?? [];
  if (nodes.some((n) => n.symbol === "iec:busbar" && n.shape !== "bus")) return true;
  const rails = new Set(nodes.filter(isSldRail).map((n) => n.id));
  const first = nodes.find(isSldRail);
  return !!first && (s.edges ?? []).some((e) => e.to === first.id && !rails.has(e.from));
}

const refuse43 = (why: string): DiagramDefect =>
  new DiagramDefect(`DATUM-43: ${why}; SLD dari atas ke bawah: sumber di atas, beban di bawah (GD-10-07)`, { checkId: "DATUM-43" });

/** Raw levels (rule 1): `class.row` on all, or derived power depth; partial rows and power cycles refused. */
function rawLevels(nodes: readonly DiagramNode[], edges: readonly Edge[]): Map<string, number> {
  const ids = new Set(nodes.map((n) => n.id));
  const power = edges.filter((e) => isPower(e) && ids.has(e.from) && ids.has(e.to));
  const rows = nodes.map((n) => classGet(n, "row", undefined));
  const given = rows.filter((r) => r !== undefined && r !== null).length;
  if (given === nodes.length) return new Map(nodes.map((n, i) => [n.id, Number(rows[i])]));
  if (given > 0) throw refuse43("class.row ada pada sebagian simpul saja (semua atau tidak satu pun)");
  const level = new Map<string, number>();
  const visiting = new Set<string>();
  const depth = (id: string): number => {
    const known = level.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) throw refuse43(`konektor daya membentuk siklus lewat ${id}`);
    visiting.add(id);
    const d = Math.max(0, ...power.filter((e) => e.to === id).map((e) => depth(e.from) + 1));
    visiting.delete(id);
    level.set(id, d);
    return d;
  };
  nodes.forEach((n) => depth(n.id));
  // A control-only node takes the level of its first control neighbour (derived levels only).
  const touched = new Set(power.flatMap((e) => [e.from, e.to]));
  for (const n of nodes) {
    if (touched.has(n.id)) continue;
    const e = edges.find((x) => !isPower(x) && (x.from === n.id || x.to === n.id) && ids.has(x.from) && ids.has(x.to));
    if (e) level.set(n.id, level.get(e.from === n.id ? e.to : e.from)!);
  }
  return level;
}

export function layoutSldRanked(s: StudioDiagramV1, sheet: DiagramSheet): SldRankedDetail {
  const L: Lattice = latticeOf(sheet);
  const nodes = s.nodes ?? [];
  const edges = ((s.edges ?? []) as Edge[]).filter((e) => nodes.some((n) => n.id === e.from) && nodes.some((n) => n.id === e.to));
  const rails = nodes.filter(isSldRail);
  if (rails.length === 0) throw diagramDefect("E-17: keluarga sld butuh rel bus (shape bus atau symbol iec:busbar) (P6/register E-17)", "E-17");
  const raw = rawLevels(nodes, edges);
  const values = [...new Set(raw.values())].sort((a, b) => a - b);
  const level = new Map([...raw].map(([id, v]) => [id, values.indexOf(v)]));
  for (const e of edges) {
    if (isPower(e) && level.get(e.from)! >= level.get(e.to)!) throw refuse43(`konektor daya ${e.from}->${e.to} naik atau mendatar`);
  }
  for (const r of rails) {
    const others = nodes.filter((n) => n !== r && level.get(n.id) === level.get(r.id));
    if (others.length > 0) throw refuse43(`rel ${r.id} berbagi tingkat dengan ${others.map((n) => n.id).join(", ")}`);
  }
  rails.sort((a, b) => level.get(a.id)! - level.get(b.id)!);
  const railIds = new Set(rails.map((r) => r.id));
  const sectionOf = (id: string): number => rails.filter((r) => level.get(r.id)! < level.get(id)!).length;
  // Rule 10 (FIX-B2): every further rail is fed from a branch (non-rail node) below an earlier rail.
  rails.slice(1).forEach((r, i) => {
    if (!edges.some((e) => isPower(e) && e.to === r.id && !railIds.has(e.from) && sectionOf(e.from) >= 1 && sectionOf(e.from) <= i + 1)) {
      throw diagramDefect(
        `E-17/MULTI-BUS: rel '${r.id}' tidak dicatu cabang rel sebelumnya (edge cabang -> ${r.id}), jadi bukan rel hilir; ` +
          "pecah menjadi satu spec per sistem rel, atau catu rel hilir dari cabang rel di atasnya",
        "E-17/MULTI-BUS",
      );
    }
  });

  const parents = (id: string) => [...new Set(edges.filter((e) => isPower(e) && e.to === id && !railIds.has(e.from)).map((e) => e.from))];
  const powerTouched = new Set(edges.filter(isPower).flatMap((e) => [e.from, e.to]));
  const body = nodes.filter((n) => !railIds.has(n.id));
  const control = body.filter((n) => !powerTouched.has(n.id)).map((n) => n.id);
  const merges = new Map(body.filter((n) => parents(n.id).length >= 2).map((n) => [n.id, parents(n.id)]));
  const kids = (id: string): string[] => [
    ...new Set(edges.filter((e) => isPower(e) && e.from === id && !railIds.has(e.to) && !merges.has(e.to) && sectionOf(e.to) === sectionOf(id)).map((e) => e.to)),
  ];

  // Columns per section (rules 4-6): rail branches first (edge order), then other roots (node order).
  const cap = sldBranchCapacity(L.W, L.x);
  const span = sldRailWidth(L);
  const trees = Array.from({ length: rails.length + 1 }, (_, k) => {
    const inSection = body.filter((n) => sectionOf(n.id) === k && !merges.has(n.id) && !control.includes(n.id));
    const own = new Set(inSection.map((n) => n.id));
    const fed = k === 0 ? [] : edges.filter((e) => isPower(e) && e.from === rails[k - 1].id && own.has(e.to)).map((e) => e.to);
    const roots = [...new Set([...fed, ...inSection.filter((n) => parents(n.id).every((p) => sectionOf(p) !== k)).map((n) => n.id)])];
    const t = treeColumns(roots, kids, Number.POSITIVE_INFINITY);
    const perLevel = new Map<number, string[]>();
    for (const id of control.filter((c) => sectionOf(c) === k)) perLevel.set(level.get(id)!, [...(perLevel.get(level.get(id)!) ?? []), id]);
    const cols = t.cols + Math.max(0, ...[...perLevel.values()].map((v) => v.length));
    return { t, perLevel, cols };
  });
  trees.forEach(({ cols }, k) => {
    if (cols <= cap) return;
    const where = k === 0 ? `di atas rel ${rails[0].id}` : `di bawah rel ${rails[k - 1].id}`;
    throw new DiagramDefect(
      `DATUM-37-sheet: SLD ${where} memuat ${cols} kolom cabang, maks ${cap} cabang per tingkat pada ${L.W} mm (rentang rel ${span.toFixed(1)} mm) (P8)`,
      { checkId: "DATUM-37-sheet" },
    );
  });

  // Column width as legacy `placeBranchRow` for the widest section (3..8 lattice columns, never widened to fill).
  const gap = L.x;
  const m = Math.max(1, ...trees.map((t) => t.cols));
  const colW = Math.max(Math.min(snap((span - (m - 1) * gap) / m, L.x), L.x * 8), L.x * 3);
  const axis = new Map<string, number>();
  const atCol = (off: number, c: number) => off + (c - 0.5) * (colW + gap) + colW / 2;
  const offFor = (cols: number) => snapFloor(Math.max(0, (span - (cols * colW + (cols - 1) * gap)) / 2), L.x);
  trees.forEach(({ t, perLevel, cols }) => {
    const off = offFor(cols);
    for (const [id, sp] of t.span) axis.set(id, atCol(off, sp.centre));
    for (const ids of perLevel.values()) ids.forEach((id, i) => axis.set(id, atCol(off, t.cols + i + 0.5)));
  });
  // Merge nodes (rule 5): centred over their feeders, in level order; a merge's own children hang centred under it.
  for (const id of [...merges.keys()].sort((a, b) => level.get(a)! - level.get(b)!)) {
    const xs = merges.get(id)!.map((p) => axis.get(p)).filter((x): x is number => x !== undefined);
    const c = xs.length > 0 ? (Math.min(...xs) + Math.max(...xs)) / 2 : span / 2;
    axis.set(id, c);
    const sub = treeColumns(kids(id), kids, Number.POSITIVE_INFINITY);
    const off = c - (sub.cols * colW + (sub.cols - 1) * gap) / 2;
    for (const [k, sp] of sub.span) axis.set(k, atCol(off, sp.centre));
  }

  // Rows: one per level, top aligned, two baselines apart (legacy step); a rail row is the rail height.
  const out: Record<string, DiagramBox> = {};
  const bh = snap(2 * L.y, L.y);
  const step = baselineStepMm(2, L);
  const placedRails: SldBus[] = [];
  let y = L.top;
  const top: number[] = [];
  const bot: number[] = [];
  for (let lv = 0; lv < values.length; lv++) {
    const row = nodes.filter((n) => level.get(n.id) === lv);
    top.push(y);
    const boxes: Array<[string, DiagramBox]> = [];
    let h = 0;
    for (const n of row) {
      if (railIds.has(n.id)) {
        out[n.id] = { x: 0.0, y, w: span, h: bh };
        placedRails.push({ y: y + bh / 2, id: n.id });
        h = Math.max(h, bh);
        continue;
      }
      const [w0, nh] = nodeSize(n, L);
      const c = axis.get(n.id) ?? span / 2;
      let nw = Math.min(w0, colW);
      // centre the box on its axis (61b: a merge axis may sit mid-lattice), never wider than the column
      if ((Math.round(nw / L.x) + Math.round((2 * c) / L.x)) % 2 === 1) nw += nw + L.x > colW + 1e-6 ? -L.x : L.x;
      const box = { x: snap(c - nw / 2, L.x), y, w: nw, h: nh };
      out[n.id] = box;
      boxes.push([n.id, box]);
      h = Math.max(h, nh);
    }
    boxes.sort((a, b) => a[1].x - b[1].x);
    for (let i = 1; i < boxes.length; i++) {
      const [pa, a] = boxes[i - 1];
      const [pb, b] = boxes[i];
      if (a.x + a.w > b.x + 1e-6) {
        throw new DiagramDefect(`DATUM-37-sheet: SLD tingkat ${lv}: ${pa} dan ${pb} bertumpuk (cabang gabungan terlalu lebar); pecah gambar (P8)`, {
          checkId: "DATUM-37-sheet",
        });
      }
    }
    bot.push(y + h);
    if (row.length > 0) y += h + step;
  }

  // Row 61b (rule 8): routes in edge order; a gap's upper third holds branch buses, the rest merge feeds.
  const eq = (a: number, b: number) => Math.abs(a - b) < 1e-6;
  const clean = (p: Pt[]): Pt[] =>
    p.filter((q, i) => {
      const a = p[i - 1];
      const b = p[i + 1];
      if (!a) return true;
      if (eq(q[0], a[0]) && eq(q[1], a[1])) return false;
      return !b || !((eq(a[0], q[0]) && eq(q[0], b[0])) || (eq(a[1], q[1]) && eq(q[1], b[1])));
    });
  const ax = (id: string) => axis.get(id) ?? span / 2;
  const lv = (id: string) => level.get(id)!;
  const gapUnder = (l: number) => (top[l + 1] ?? bot[l] + step) - bot[l];
  const splitY = (id: string) => bot[lv(id)] + gapUnder(lv(id)) / 3;
  const railY = (id: string) => placedRails.find((r) => r.id === id)!.y;
  const isCo = (id: string) => nodes.some((n) => n.id === id && n.symbol === "iec:changeover");
  const feeds = new Map<string, Pt[]>();
  for (const [m, fs] of merges) {
    const b = out[m];
    const cx = b.x + b.w / 2;
    const g = top[lv(m)] - bot[lv(m) - 1];
    // Outer feeders first per side; a changeover takes the outermost on its left/right port.
    const sides = [fs.filter((p) => ax(p) < cx).sort((p, q) => ax(p) - ax(q)), fs.filter((p) => ax(p) >= cx).sort((p, q) => ax(q) - ax(p))];
    const ports = new Map<string, number>();
    if (isCo(m)) {
      if (sides[0].length > 0 && ax(sides[0][0]) < b.x) ports.set(sides[0].shift()!, b.x);
      if (sides[1].length > 0 && ax(sides[1][0]) > b.x + b.w) ports.set(sides[1].shift()!, b.x + b.w);
    }
    const slotted = [...sides[0], ...sides[1]].sort((p, q) => ax(p) - ax(q));
    for (const p of fs) {
      const pb = out[p].y + out[p].h;
      const port = ports.get(p);
      if (port !== undefined) {
        feeds.set(`${p}>${m}`, [[ax(p), pb], [ax(p), b.y + b.h / 2], [port, b.y + b.h / 2]]);
        continue;
      }
      const side = sides[ax(p) < cx ? 0 : 1];
      const ty = top[lv(m)] - ((2 * g) / 3) * ((side.indexOf(p) + 1) / (side.length + 1));
      const sx = b.x + (b.w * (slotted.indexOf(p) + 1)) / (slotted.length + 1);
      feeds.set(`${p}>${m}`, [[ax(p), pb], [ax(p), ty], [sx, ty], [sx, b.y]]);
    }
  }
  const routes: RoutedEdge[] = [];
  for (const e of edges) {
    const p = out[e.from];
    const k = out[e.to];
    const [px, kx] = [ax(e.from), ax(e.to)];
    let pts: Pt[];
    if (!isPower(e)) {
      // Control: via the gap column next to the source, into the facing side (below a changeover port).
      const gx = px + ((kx >= px ? 1 : -1) * (colW + gap)) / 2;
      const y0 = p.y + p.h / 2;
      const y1 = k.y + k.h * (isCo(e.to) && merges.has(e.to) ? 0.75 : 0.5);
      pts = [[gx > p.x ? p.x + p.w : p.x, y0], [gx, y0], [gx, y1], [gx > k.x ? k.x + k.w : k.x, y1]];
    } else if (feeds.has(`${e.from}>${e.to}`)) pts = feeds.get(`${e.from}>${e.to}`)!;
    else if (railIds.has(e.from)) pts = [[kx, railY(e.from)], [kx, k.y]];
    else if (railIds.has(e.to)) {
      // A feed in line with a rail drop reads as one wire: jog to the gap column.
      const hit = edges.some((d) => isPower(d) && d.from === e.to && Math.abs(ax(d.to) - px) < gap);
      const jx = px + (px + colW + gap > span ? -1 : 1) * ((colW + gap) / 2);
      const jy = (p.y + p.h + top[lv(e.to)]) / 2;
      pts = hit ? [[px, p.y + p.h], [px, jy], [jx, jy], [jx, railY(e.to)]] : [[px, p.y + p.h], [px, railY(e.to)]];
    } else {
      const sib = kids(e.from);
      const sy = sib.includes(e.to) ? splitY(e.from) : top[lv(e.to)] - gapUnder(lv(e.to) - 1) / 2;
      pts = sib.length >= 2 && sib.includes(e.to) ? [[kx, sy], [kx, k.y]] : [[px, p.y + p.h], [px, sy], [kx, sy], [kx, k.y]];
    }
    routes.push({ from: e.from, to: e.to, kind: e.kind as DiagramEdgeKind, label: String(e.label ?? ""), points: clean(pts) });
  }
  const splits: SldRankedSplit[] = body
    .filter((n) => kids(n.id).length >= 2)
    .map((n) => {
      const [px, sy, xs] = [ax(n.id), splitY(n.id), kids(n.id).map(ax)];
      return { id: n.id, trunk: [[px, out[n.id].y + out[n.id].h], [px, sy]], bus: [[Math.min(px, ...xs), sy], [Math.max(px, ...xs), sy]] };
    });
  // Rule 9 (DATUM-42, also a spec check): same level, no box between.
  const given = (s as { interlocks?: Array<{ between: [string, string]; label?: string }> }).interlocks ?? [];
  const interlocks: SldRankedInterlock[] = given.map(({ between, label }) => {
    const [A, B] = between.map((id) => out[id]).sort((a, b) => (a?.x ?? 0) - (b?.x ?? 0));
    const inside = (id: string) => out[id] !== A && out[id] !== B && out[id].x > A.x && out[id].x < B.x;
    if (!A || !B || lv(between[0]) !== lv(between[1]) || nodes.some((n) => lv(n.id) === lv(between[0]) && inside(n.id))) {
      const why = "hanya antara dua perangkat hubung bersebelahan pada satu tingkat (GD-10-04)";
      throw new DiagramDefect(`DATUM-42: interlok ${between.join("-")}: ${why}`, { checkId: "DATUM-42" });
    }
    const my = A.y + Math.min(A.h, B.h) / 2;
    return { between, label: label ?? "interlok", line: [[A.x + A.w, my], [B.x, my]] };
  });
  const ranked: SldRankedLayout = {
    level: Object.fromEntries(level),
    axis: Object.fromEntries(axis),
    rails: placedRails,
    merges: Object.fromEntries(merges),
    control,
    columns: trees.map((t) => t.cols),
    colW,
    gap,
    splits,
    interlocks,
  };
  return {
    result: { nodes: out, widthMm: L.W, heightMm: sheetHeight(L, Object.values(out)), sldRanked: ranked, routes },
    bus: placedRails[0],
    buses: placedRails,
  };
}

/** Capacity (row 139 seam): the fullest ranked section, named by its rail; null when the levels cannot be read. */
export function sldRankedLoad(s: StudioDiagramV1): { bus: string; count: number } | null {
  try {
    const d = layoutSldRanked(s, { widthMm: 1e6, heightMm: 0, colMm: GARIS_A_TOKENS.textColumnMm / 12, rowMm: (GARIS_A_TOKENS.baselinePt * 25.4) / 72 } as unknown as DiagramSheet);
    const cols = d.result.sldRanked.columns;
    const k = cols.reduce((best, c, i) => (c > cols[best] ? i : best), 0);
    return { bus: d.buses[Math.max(0, k - 1)].id, count: cols[k] };
  } catch {
    return null;
  }
}
