/**
 * Swarm 1.3.8 row 65b (F11-A 5.2): the AND/OR tree (`gatetree`) layout. Root on top, level = depth; columns from
 * `treeColumns` (row 65a); over `gatetreeColumnCapacity` all-leaf gates stack their leaves (comb); a comb that still
 * does not fit is refused `DATUM-37-sheet`. Column width as `placeBranchRow` (3..8 lattice columns, never widened).
 * `routes` (C-12) hold each connector's own piece only (bus drop, comb entry, single-child run), so no two overlap;
 * the shared parts (glyph, trunk, bus, spine) are in `gates` for the decor (row 66a), each inside its own column span.
 * The two shapes below are read by the decor module build/decor/gatetree.ts (row 66a).
 * Row 66b (rule 7): with `prob` on every leaf, each node prints "p 0.022" under its label.
 */
import type { DiagramBox, DiagramNode, DiagramSheet, LayoutResult, RoutedEdge, StudioDiagramV1 } from "../../../contract";
import type { SheetNode } from "../core/sheet";
import { DiagramDefect } from "../core/defect";
import { baselineStepMm, latticeOf, nodeSize, sheetHeight, snap, snapFloor } from "./geometry";
import { sldBranchCapacity, sldRailWidth } from "./sld";
import { treeColumns } from "./tree-columns";

type Pt = readonly [number, number];

/** One gate (a parent with 2+ children): what the decor draws between the parent box and its children. */
export interface GateTreeGate {
  readonly id: string;
  /** `gate_type` (`null` when absent; DATUM-48 refuses that before a build). */
  readonly gate: "and" | "or" | null;
  /** Under the parent box, centred, one two-baseline step high. */
  readonly glyph: DiagramBox;
  /** Glyph base down to the bus. */
  readonly trunk: readonly [Pt, Pt];
  /** At the trunk foot: across the children's centres (row) or to the spine (comb). */
  readonly bus: readonly [Pt, Pt];
  /** Comb only: bus down to the last leaf's entry. */
  readonly spine?: readonly [Pt, Pt];
}

export interface GateTreeLayout extends LayoutResult {
  readonly routes: RoutedEdge[];
  readonly gates: GateTreeGate[];
  readonly comb: boolean;
  readonly columns: number;
  /** Row 66b: node values; absent without `prob`. */
  readonly prob?: Readonly<Record<string, number>>;
}

/** F11-A 5.2 rule 6: most tree columns at `widthMm`, the sld rail-row rule (C-4): 3 at 128 mm, 4 at 166 mm. */
export function gatetreeColumnCapacity(widthMm: number, latX: number): number {
  return sldBranchCapacity(widthMm, latX);
}

/** Row 66b: node values if every leaf has `prob` (AND product, OR 1 - prod(1 - p)), else null. */
function gateProb(roots: string[], ch: (id: string) => string[], byId: ReadonlyMap<string, DiagramNode>) {
  const p = new Map<string, number>();
  let ok = true;
  const val = (id: string): number => {
    const c = ch(id).map(val), n = byId.get(id)!, and = n.gate_type === "and";
    if (c.length > 1) ok &&= and || n.gate_type === "or";
    else if (!c.length) ok &&= typeof n.prob === "number";
    const v = c.length === 1 ? c[0] : c.length ? (and ? c.reduce((x, y) => x * y) : 1 - c.reduce((x, y) => x * (1 - y), 1)) : Number(n.prob);
    p.set(id, Math.min(1, Math.max(0, v)));
    return p.get(id)!;
  };
  roots.forEach(val);
  return ok ? p : null;
}

/** Row 66b: three decimals, half up; "p < 0.001" / "p > 0.999" where rounding would hide it. */
function probText(v: number): string {
  const r = Math.round(v * 1000 + 1e-9) / 1000;
  return r === 0 && v > 0 ? "p < 0.001" : r === 1 && v < 1 ? "p > 0.999" : `p ${r.toFixed(3)}`;
}

const refuse = (msg: string, checkId: string): never => {
  throw new DiagramDefect(msg, { checkId });
};

export function layoutGateTree(s: StudioDiagramV1, sheet: DiagramSheet): GateTreeLayout {
  const L = latticeOf(sheet);
  const specNodes = s.nodes ?? [];
  const byId = new Map(specNodes.map((n) => [n.id, n] as const));
  const edges = (s.edges ?? []).filter((e) => byId.has(e.from) && byId.has(e.to));
  const out = new Map<string, string[]>();
  const hasParent = new Set<string>();
  for (const e of edges) {
    const list = out.get(e.from) ?? (out.set(e.from, []), out.get(e.from)!);
    if (!list.includes(e.to)) list.push(e.to);
    hasParent.add(e.to);
  }
  const roots = specNodes.filter((n) => !hasParent.has(n.id)).map((n) => n.id);
  // Ownership as treeColumns walks it (first parent wins), with depth.
  const kids = new Map<string, string[]>();
  const depth = new Map<string, number>();
  const walk = (id: string, d: number): void => {
    depth.set(id, d);
    const c: string[] = [];
    for (const k of out.get(id) ?? []) if (!depth.has(k)) (depth.set(k, d + 1), c.push(k));
    kids.set(id, c);
    c.forEach((k) => walk(k, d + 1));
  };
  roots.forEach((r) => depth.has(r) || walk(r, 0));
  if (roots.length === 0 || depth.size < specNodes.length) {
    refuse(`DATUM-47: pohon gatetree butuh satu akar dan setiap simpul tercapai dari akar (${roots.length} akar, ${specNodes.length - depth.size} simpul tak tercapai)`, "DATUM-47");
  }
  const ch = (id: string): string[] => kids.get(id) ?? [];
  // Row 66b: the value line leads the sub, so sizes, fitting, drawing and lint read one text.
  const prob = gateProb(roots, ch, byId);
  const shown = prob
    ? specNodes.map((n) => {
        const line = probText(prob.get(n.id)!);
        return { ...n, sub: n.sub ? `${line}, ${String(n.sub)}` : line };
      })
    : specNodes;

  const cap = gatetreeColumnCapacity(L.W, L.x);
  const tc = treeColumns(roots, ch, cap);
  if (!tc.fits) {
    refuse(
      `DATUM-37-sheet: pohon gatetree butuh ${tc.cols} kolom (daun ditumpuk), maks ${cap} kolom pada ${L.W} mm (P8); ` +
        "pakai width full, atau pindahkan subpohon ke gambar kedua dengan konektor offpage",
      "DATUM-37-sheet",
    );
  }

  // Columns: legacy placeBranchRow width, centred on the rail span.
  const span = sldRailWidth(L);
  const gap = L.x;
  const m = Math.max(1, tc.cols);
  const w = Math.max(Math.min(snap((span - (m - 1) * gap) / m, L.x), L.x * 8), L.x * 3);
  const x0 = Math.max(0, snapFloor((span - (m * w + (m - 1) * gap)) / 2, L.x));
  const colX = (u: number) => x0 + u * (w + gap) - gap / 2; // centre in column units -> mm
  const combed = new Set(tc.combed);
  const stacked = (id: string) => [...combed].some((g) => ch(g).includes(id));

  // Level = tallest box (stacked leaves excluded), then glyph, trunk and drop.
  const g = baselineStepMm(2, L);
  const sizes = new Map(shown.map((n) => [n.id, nodeSize(n, L)] as const));
  const levels = Math.max(...depth.values()) + 1;
  const tall = Array.from({ length: levels }, () => 0);
  for (const [id, d] of depth) if (!stacked(id)) tall[d] = Math.max(tall[d], sizes.get(id)![1]);
  const top: number[] = [L.top];
  for (let d = 1; d < levels; d++) top.push(top[d - 1] + tall[d - 1] + g + 2 * L.y);
  const busY = (d: number) => top[d] + tall[d] + g + L.y;

  const boxes = new Map<string, DiagramBox>();
  for (const [id, d] of depth) {
    if (stacked(id)) continue;
    const [nw0, nh] = sizes.get(id)!;
    const nw = Math.min(nw0, w);
    boxes.set(id, { x: snap(colX(tc.span.get(id)!.centre) - nw / 2, L.x), y: top[d], w: nw, h: nh });
  }
  for (const gid of tc.combed) {
    const col = x0 + tc.span.get(gid)!.first * (w + gap);
    let y = top[depth.get(gid)! + 1];
    for (const k of ch(gid)) {
      const nh = sizes.get(k)![1];
      boxes.set(k, { x: col + L.x, y, w: w - L.x, h: nh });
      y = snap(y + nh + L.y, L.y);
    }
  }

  const edgeOf = (a: string, b: string) => edges.find((e) => e.from === a && e.to === b)!;
  const routes: RoutedEdge[] = [];
  const gates: GateTreeGate[] = [];
  const cx = (b: DiagramBox) => b.x + b.w / 2;
  const route = (a: string, b: string, points: Pt[]) => {
    const e = edgeOf(a, b);
    routes.push({ from: a, to: b, kind: e.kind, label: e.label, points });
  };
  const order = (r: RoutedEdge) => edges.indexOf(edgeOf(r.from, r.to));
  for (const [id, d] of depth) {
    const c = ch(id);
    if (c.length === 0) continue;
    const p = boxes.get(id)!;
    const px = cx(p);
    const by = busY(d);
    if (c.length === 1) {
      const k = boxes.get(c[0])!;
      const kx = cx(k);
      route(id, c[0], Math.abs(px - kx) < 1e-6 ? [[px, p.y + p.h], [kx, k.y]] : [[px, p.y + p.h], [px, by], [kx, by], [kx, k.y]]);
      continue;
    }
    const base = p.y + p.h + g;
    const gate = byId.get(id)!.gate_type;
    const head = {
      id,
      gate: gate === "and" || gate === "or" ? gate : null,
      glyph: { x: px - L.x / 2, y: p.y + p.h, w: L.x, h: g },
      trunk: [[px, base], [px, by]] as const,
    };
    if (combed.has(id)) {
      const spineX = x0 + tc.span.get(id)!.first * (w + gap) + L.x / 2;
      let last = by;
      for (const k of c) {
        const b = boxes.get(k)!;
        last = b.y + b.h / 2;
        route(id, k, [[spineX, last], [b.x, last]]);
      }
      gates.push({ ...head, bus: [[Math.min(spineX, px), by], [Math.max(spineX, px), by]], spine: [[spineX, by], [spineX, last]] });
      continue;
    }
    const xs = c.map((k) => cx(boxes.get(k)!));
    c.forEach((k, i) => route(id, k, [[xs[i], by], [xs[i], boxes.get(k)!.y]]));
    gates.push({ ...head, bus: [[Math.min(px, ...xs), by], [Math.max(px, ...xs), by]] });
  }

  const nodes: Record<string, DiagramBox> = {};
  for (const n of specNodes) nodes[n.id] = boxes.get(n.id)!;
  routes.sort((a, b) => order(a) - order(b)); // drawing order = edge order, as the router keeps it
  const res: GateTreeLayout = { nodes, widthMm: L.W, heightMm: sheetHeight(L, Object.values(nodes)), routes, gates, comb: tc.comb, columns: tc.cols };
  if (!prob) return res;
  // Row 66b: pre-placed nodes carry the value line (placeDiagram and applyLayout keep them).
  const placeNode = (sheet as Partial<{ placeNode(n: SheetNode): unknown }>).placeNode;
  if (typeof placeNode === "function") for (const n of shown) placeNode.call(sheet, { id: n.id, spec: n, ...nodes[n.id] });
  return { ...res, prob: Object.fromEntries(prob) };
}
