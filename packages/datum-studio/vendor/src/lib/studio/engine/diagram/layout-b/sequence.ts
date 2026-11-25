/**
 * Tata letak sequence (S28, I18): port persis HS `layout_sequence`
 * (`datum_diagram.py:565-579`) dan `route_sequence_messages` (:912-927).
 * Waktu memiliki sumbu vertikal (P2 sequence): aktor = kolom, pesan = baris waktu.
 *
 * Nilai simpul adalah keadaan lembar Python setelah mesin layout (sebelum
 * lintasan snap/clamp `build_svg` :1124-1136, milik S30).
 */
import type { DiagramBox, DiagramSheet, LayoutResult, RoutedEdge, StudioDiagramV1 } from "../../../contract";
import { StudioEngineError } from "../../../contract/errors";
import { baselineStepMm, latticeOf, nodeSize, sheetHeight, snap, type Lattice } from "./geometry";
import { snapFloor } from "../core/geometry";
import { ARROW_SIZES_MM, estTextMm, pt2mm, role } from "../core/tokens";
import { edgeArrowsOfPaths, edgeLineDash, type EdgeArrows } from "../core/svg";
import { runOrder, spotClear } from "../fit/labels";

export interface Lifeline {
  /** Id aktor (simpul) pemilik garis kehidupan. */
  id: string;
  /** x garis kehidupan (sudah di kisi, HS :576). */
  x: number;
  /** y awal garis = `top + head_h`; ujung bawah digambar build pada `H - LATTICE_Y`. */
  top: number;
}

export interface SequenceLayout extends LayoutResult {
  family: "sequence";
  lifelines: Lifeline[];
  /** `sheet.msg_y`: baris waktu pesan pertama. */
  msgY: number;
  /** `sheet.msg_step`: langkah baris waktu per pesan. */
  msgStep: number;
  /** `sheet.msg_end` (HS :1145): y pesan terakhir, atau `msgY` bila tanpa pesan. */
  msgEnd: number;
  /** Kisi yang dipakai (untuk `routeSequenceMessages`). */
  latticeXMm: number;
  /**
   * Swarm 1.3.8 row 63 (F11-A 4.2 rule 2): per-message rows, present only when the spec has `fragments`; absent keeps
   * the uniform `msgY + i * msgStep` rows (rule 1). `msgEnd` then includes the last bottom margin.
   */
  messageYs?: number[];
  /** Row 63 (F11-A 4.2 rules 4-5): one frame per valid fragment, in spec order; present with `messageYs`. Row 64 draws them. */
  fragmentFrames?: SequenceFrame[];
}

/** Row 63: a combined-fragment frame (mm). `y`/`h` span the header row to the bottom margin; x from rule 4. Row 64 exports it
 * for its reader, build/decor/sequence.ts. */
export interface SequenceFrame {
  /** Index in `spec.fragments`. */
  index: number;
  op: "alt" | "opt" | "loop" | "par";
  guard?: string;
  first: number;
  last: number;
  /** 0 = outermost; inner frames sit inside outer ones. */
  depth: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Row of the header (operator tag and `[guard]`), on the message-row grid. */
  headerY: number;
  /** Operand separators: dashed line at `y`, its `[guard]` on the row `rowY` under it. */
  splits: Array<{ at: number; guard?: string; y: number; rowY: number }>;
}

interface MessageRun {
  paths: RoutedEdge[];
  msgEnd: number;
}

type Fragment = NonNullable<StudioDiagramV1["fragments"]>[number];
interface FrameRow extends Omit<SequenceFrame, "x" | "w"> {}

/**
 * Row 63 (F11-A 4.2 rule 2): message rows with fragments, walking messages 1..n. Before message i: one `msgStep` per
 * split with `at` = i (outer fragment first; the separator closes the previous operand, so it precedes any fragment
 * opening inside the new operand), then one per fragment with `first` = i (outer first). After message i: half a
 * `msgStep` per fragment with `last` = i (inner first). Invalid fragments (refused earlier by DATUM-44/45) are skipped.
 * Returns null when the spec carries no fragments, so existing specs keep today's rows exactly.
 */
function fragmentRows(s: StudioDiagramV1, msgY: number, msgStep: number): { messageYs: number[]; rows: FrameRow[]; end: number } | null {
  const list = s.fragments;
  if (!Array.isArray(list) || list.length === 0) return null;
  const n = (s.edges ?? []).length;
  const ok = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= n;
  const frags = list
    .map((f: Fragment, index) => ({ f, index }))
    .filter(({ f }) => f && ok(f.first) && ok(f.last) && f.last >= f.first);
  // Containment as DATUM-45 (spec.ts): equal ranges nest in list order.
  const inside = (a: (typeof frags)[number], b: (typeof frags)[number]) =>
    a !== b && a.f.first <= b.f.first && b.f.last <= a.f.last && (a.f.first !== b.f.first || a.f.last !== b.f.last || a.index < b.index);
  const rows: FrameRow[] = frags.map((x) => ({
    index: x.index,
    op: x.f.op,
    ...(x.f.guard !== undefined ? { guard: x.f.guard } : {}),
    first: x.f.first,
    last: x.f.last,
    depth: frags.filter((o) => inside(o, x)).length,
    y: 0,
    h: 0,
    headerY: 0,
    splits: [],
  }));
  const byDepth = (a: FrameRow, b: FrameRow) => a.depth - b.depth || a.index - b.index;
  const messageYs: number[] = [];
  let y = msgY;
  let end = msgY;
  for (let i = 1; i <= n; i += 1) {
    for (const r of [...rows].sort(byDepth)) {
      if (r.op !== "alt" && r.op !== "par") continue;
      for (const sp of list[r.index].splits ?? []) {
        if (sp?.at !== i || i <= r.first || i > r.last) continue;
        r.splits.push({ at: i, ...(sp.guard !== undefined ? { guard: sp.guard } : {}), y: y - msgStep / 2, rowY: y });
        y += msgStep;
      }
    }
    for (const r of rows.filter((q) => q.first === i).sort(byDepth)) {
      r.headerY = y;
      r.y = y - msgStep / 2;
      y += msgStep;
    }
    messageYs.push(y);
    end = y;
    let margin = y;
    for (const r of rows.filter((q) => q.last === i).sort((a, b) => byDepth(b, a))) {
      margin += msgStep / 2;
      r.h = margin - r.y;
      end = margin;
    }
    y = margin + msgStep;
  }
  return { messageYs, rows, end };
}

/**
 * Row 63 (F11-A 4.2 rule 4): frame x from the lifelines the covered messages use, padded by depth, kept on the sheet.
 * Row 63b (C29): the frame also encloses each covered message's label band plus LABEL_GAP_MM, so a label wider than its
 * lifeline gap no longer crosses a frame side in the first render; an outer frame keeps 1.5 mm outside every frame it
 * holds (depth inset). Runs only with fragments, so sequences without them keep their bytes.
 */
const LABEL_GAP_MM = 1.5;
function fragmentFrames(s: StudioDiagramV1, rows: readonly FrameRow[], paths: readonly RoutedEdge[], L: Pick<Lattice, "x" | "W">): SequenceFrame[] {
  const span = new Map<FrameRow, [number, number]>();
  const bands = messageLabelBands(s, paths, L.W);
  for (const r of [...rows].sort((a, b) => b.depth - a.depth)) {
    const covered = paths.slice(r.first - 1, r.last);
    const xs = covered.flatMap((p) => p.points.map((pt) => pt[0]));
    const pad = L.x / 2 - 1.5 * r.depth;
    let lo = Math.min(...xs) - pad;
    let hi = Math.max(...xs) + pad;
    for (const b of bands.slice(r.first - 1, r.last)) {
      if (!b) continue;
      lo = Math.min(lo, b[0] - LABEL_GAP_MM);
      hi = Math.max(hi, b[1] + LABEL_GAP_MM);
    }
    for (const [q, [qlo, qhi]] of span) {
      if (q.depth <= r.depth || q.first < r.first || q.last > r.last) continue;
      lo = Math.min(lo, qlo - 1.5);
      hi = Math.max(hi, qhi + 1.5);
    }
    span.set(r, [lo, hi]);
  }
  return rows.map((r) => {
    const [lo, hi] = span.get(r)!;
    const x0 = Math.max(0, lo);
    const x1 = Math.min(L.W, hi);
    return { ...r, x: x0, w: x1 - x0 };
  });
}

/**
 * Row 63b (C29): x span of each message's first-render label band, as build/svg.ts `labelPos` places it for a straight
 * message: knockout lw + 1.6 wide, at the midpoint, else the nearest 0.25 mm step along the run where the band clears
 * the drawn heads and leaves no stray dash piece (`spotClear`). The actor-box test of `labelPos` is left out: message
 * rows start two baselines under the actor heads. Empty label = null.
 */
function messageLabelBands(s: StudioDiagramV1, paths: readonly RoutedEdge[], W: number): Array<[number, number] | null> {
  const arrows = edgeArrowsOfPaths(s.edges ?? [], paths);
  const rail = pt2mm(role("evidence_rail").size);
  const head = (h: EdgeArrows["end"] | EdgeArrows["start"]) => {
    if (!h) return null;
    const len = ARROW_SIZES_MM[h === "kind" ? "m" : h.size];
    return { L: len, W: 0.89 * len };
  };
  return paths.map((p, i) => {
    if (!p.label) return null;
    const half = (estTextMm(p.label, "evidence_rail") + 1.6) / 2;
    const heads = { end: head(arrows[i].end), start: head(arrows[i].start) };
    const dash = edgeLineDash(p.kind, arrows[i].line)?.split(",").map(Number).filter((v) => Number.isFinite(v));
    const clear = (x: number, y: number) => {
      const base = y - pt2mm(1.2);
      return spotClear(p.points, heads, [x - half, base - rail * 1.15, x + half, base + rail * 0.55], dash?.length ? dash : undefined);
    };
    // Row 130h: a self-loop or a label that would hide its sender sits where `sequenceLabelSpot` puts it.
    const band = (x: number): [number, number] => {
      const spot = sequenceLabelSpot(p.points, x, half * 2 - 1.6, heads, W);
      const cx = spot ? spot[0] : x;
      return [cx - half, cx + half];
    };
    if (isSelfLoop(p.points)) return band(p.points[0][0]);
    const [[ax, ay], [bx, by]] = [p.points[0], p.points[p.points.length - 1]];
    const mid = (ax + bx) / 2;
    if (clear(mid, (ay + by) / 2)) return band(mid);
    for (const [[rx, ry], [qx, qy]] of runOrder(p.points)) {
      const len = Math.hypot(qx - rx, qy - ry);
      const n = Math.max(1, Math.floor(len / 2 / 0.25));
      for (let k = 0; k <= n; k++) {
        for (const sgn of k === 0 ? [1] : [-1, 1]) {
          const t = 0.5 + (sgn * k * 0.25) / Math.max(len, 1e-9);
          if (t < 0 || t > 1) continue;
          const x = rx + (qx - rx) * t;
          if (clear(x, ry + (qy - ry) * t)) return band(x);
        }
      }
    }
    return band(mid);
  });
}

/** Row 130h (F126-1): self-loop width as a share of the lattice column (stays inside half the actor pitch, which is at
 * least two columns) and its height as a share of the message step (clear of the next message and its label). */
const SELF_LOOP_W_LATTICE = 0.75;
const SELF_LOOP_H_STEP = 1 / 3;
/** Row 130h (F126-2): a label hides its message when the sender end shows less than this much drawn line (mm). */
const SENDER_VISIBLE_MIN_MM = 1.0;
/** Row 130h: clearance between a lifted label's knockout band and the message's heads (mm). */
const LIFT_GAP_MM = 0.4;

type HeadBox = { L: number; W: number } | null | undefined;

/** True when the message is a self-loop (row 130h): it starts and ends on the same lifeline. */
function isSelfLoop(pts: RoutedEdge["points"]): boolean {
  return pts.length === 4 && Math.abs(pts[0][0] - pts[3][0]) < 1e-9;
}

/**
 * Row 130h (F126-1, F126-2): where a sequence message label goes when the default spot would not serve it; the centre x
 * and the baseline (mm), or null to keep the default spot (`labelPos` in build/svg.ts, mirrored by `messageLabelBands`).
 *
 * - A self-loop: above its top run, starting just right of its own lifeline (UML), so the loop stays drawn.
 * - A straight message whose knockout band at the default centre `defaultX` leaves less than SENDER_VISIBLE_MIN_MM of
 *   the line at the sender end (the band then hides who sends: M603 p183 prints labels above a fully drawn line):
 *   above the line, centred on the span, the band bottom LIFT_GAP_MM over the larger head.
 * Every other message keeps its spot, so sequences whose labels leave the sender visible keep their bytes.
 * `lw` = label text width (`estTextMm`, evidence_rail); `W` = sheet width (the band stays on the sheet).
 */
export function sequenceLabelSpot(
  pts: RoutedEdge["points"],
  defaultX: number,
  lw: number,
  heads: { end?: HeadBox; start?: HeadBox } | undefined,
  W: number,
): [number, number] | null {
  if (pts.length < 2) return null;
  const half = (lw + 1.6) / 2;
  const rail = pt2mm(role("evidence_rail").size);
  const headHalf = Math.max(0.3, (heads?.end?.W ?? 0) / 2, (heads?.start?.W ?? 0) / 2);
  const [xa, y] = pts[0];
  const base = y - headHalf - LIFT_GAP_MM - rail * 0.55;
  const onSheet = (cx: number) => Math.max(half, Math.min(W - half, cx));
  if (isSelfLoop(pts)) return [onSheet(xa + LIFT_GAP_MM + half), base];
  if (pts.length !== 2) return null;
  const xb = pts[1][0];
  const sender = xa < xb ? defaultX - half - xa : xa - (defaultX + half);
  if (sender >= SENDER_VISIBLE_MIN_MM) return null;
  return [onSheet((xa + xb) / 2), base];
}

/** Row 63 (F11-A 4.2 rule 7): `01 label` when `number_messages` is true; the label alone otherwise. */
function numbered(s: StudioDiagramV1, i: number, label: string): string {
  if (s.number_messages !== true) return label;
  const no = String(i + 1).padStart(2, "0");
  return label ? `${no} ${label}` : no;
}

function routeOn(
  s: StudioDiagramV1,
  lifelines: readonly Lifeline[],
  msgY: number,
  msgStep: number,
  L: Pick<Lattice, "x">,
  messageYs?: readonly number[],
): MessageRun {
  const order = new Map<string, number>();
  (s.nodes ?? []).forEach((n, i) => order.set(n.id, i));
  const xs = lifelines.map((ll) => ll.x);
  const paths: RoutedEdge[] = [];
  let y = msgY;
  // Python membaca spec["edges"] (KeyError bila tidak ada); di sini tanpa edges = tanpa pesan.
  for (const [i, e] of (s.edges ?? []).entries()) {
    if (messageYs) y = messageYs[i]; // row 63: fragment rows
    const a = order.get(e.from);
    const b = order.get(e.to);
    if (a === undefined || b === undefined) {
      throw new StudioEngineError(
        "BY_CONSTRUCTION_FAILED",
        `DIAGRAM DEFECT: DATUM-24: konektor ${e.from} -> ${e.to} merujuk simpul yang tidak ada (P1/P8)`,
      );
    }
    const xa = xs[a];
    const xb = xs[b];
    // Row 130h (F126-1): a message to oneself folds out and back on its own lifeline (UML self-message): right by
    // SELF_LOOP_W_LATTICE of a lattice column, down SELF_LOOP_H_STEP of a message step, back left to the lifeline, where
    // the head lands. Until 1.3.8 it ran straight two lattice columns to the right and ended on the next lifeline.
    const points: RoutedEdge["points"] =
      a === b
        ? [[xa, y], [xa + L.x * SELF_LOOP_W_LATTICE, y], [xa + L.x * SELF_LOOP_W_LATTICE, y + msgStep * SELF_LOOP_H_STEP], [xa, y + msgStep * SELF_LOOP_H_STEP]]
        : [[xa, y], [xb, y]];
    paths.push({ from: e.from, to: e.to, kind: e.kind, label: numbered(s, i, e.label), points });
    y += msgStep;
  }
  // Row 130h: the lowest point of each message (a self-loop ends below its row); a straight message is its row.
  const msgEnd = paths.length ? Math.max(...paths.map((p) => Math.max(...p.points.map((q) => q[1])))) : msgY;
  return { paths, msgEnd };
}

export function layoutSequence(s: StudioDiagramV1, sheet: DiagramSheet): SequenceLayout {
  const L = latticeOf(sheet);
  const actors = s.nodes ?? [];
  if (!actors.length) {
    // Python: max() atas urutan kosong -> ValueError; validate_spec menolak nodes kosong lebih dulu.
    throw new StudioEngineError("BY_CONSTRUCTION_FAILED", "DIAGRAM DEFECT: sequence tanpa aktor (P1 nodes[])");
  }
  const m = Math.max(1, actors.length);
  const headH = Math.max(...actors.map((n) => nodeSize(n, L)[1]));

  // HS: column pitch = sheet width / actors, rounded to the lattice. Swarm 1.3.3 row 142 (E2): rounding UP can push
  // the last actor past the sheet edge (6 actors on 166 mm: 27.67 -> 32 mm, actor p5 at 170.67 mm, refused
  // DATUM-37-sheet while 7 and 8 actors, whose pitch rounds down, pass). Only when the rounded pitch starts an actor
  // box less than one lattice column before the sheet edge (the sheet's clamp, `Sheet.snapToLattice`, then has no
  // width left for it) or puts a lifeline outside the sheet, the pitch is rounded DOWN instead; m * pitch <= W then
  // holds, and every box (at most pitch - one lattice wide, centred and snapped) ends inside its own column. Layouts
  // that the sheet accepted with the rounded pitch are unchanged (4 actors on 166 mm keep their clamped last box), and
  // so is the refusal when the rounded-down pitch leaves no width for a box (7 on 128 mm, 9 on 166 mm).
  const place = (colw: number) => {
    const nodes: Record<string, DiagramBox> = {};
    const lifelines: Lifeline[] = [];
    let inside = true;
    actors.forEach((n, i) => {
      let [nw] = nodeSize(n, L);
      nw = Math.min(nw, colw - L.x);
      const box = { x: snap(i * colw + (colw - nw) / 2.0, L.x), y: L.top, w: nw, h: headH };
      const lx = snap(i * colw + colw / 2.0, L.x);
      if (box.x + L.x > L.W + 1e-6 || lx > L.W + 1e-6) inside = false;
      nodes[n.id] = box;
      lifelines.push({ id: n.id, x: lx, top: L.top + headH });
    });
    return { nodes, lifelines, inside };
  };
  let placed = place(snap(L.W / m, L.x));
  if (!placed.inside) {
    const down = snapFloor(L.W / m, L.x);
    if (down - L.x > 1e-6) placed = place(down);
  }
  const { nodes, lifelines } = placed;
  // D-242: dua dan tiga baseline (Python: BASELINE_PT * k dibaca mm).
  const msgY = L.top + headH + baselineStepMm(2, L);
  const msgStep = baselineStepMm(3, L);
  const rows = fragmentRows(s, msgY, msgStep); // row 63: null without fragments (rule 1)
  const run = routeOn(s, lifelines, msgY, msgStep, L, rows?.messageYs);
  const msgEnd = rows ? Math.max(run.msgEnd, rows.end) : run.msgEnd;
  const extra = rows ? { messageYs: rows.messageYs, fragmentFrames: fragmentFrames(s, rows.rows, run.paths, L) } : {};

  return {
    family: "sequence",
    nodes,
    lifelines,
    msgY,
    msgStep,
    msgEnd,
    latticeXMm: L.x,
    ...extra,
    widthMm: L.W,
    // HS Sheet.height() dengan msg_end (build :1145) dan foot = 0.
    heightMm: sheetHeight(L, Object.values(nodes), [], msgEnd),
  };
}

/**
 * HS `route_sequence_messages` (:912-927): pesan = garis horizontal pada
 * baris waktu bertingkat, satu langkah per pesan, urutan `edges[]`.
 * Untuk dipakai `routeEdges` (S30) pada keluarga sequence.
 */
export function routeSequenceMessages(s: StudioDiagramV1, layout: SequenceLayout): MessageRun {
  const run = routeOn(s, layout.lifelines, layout.msgY, layout.msgStep, { x: layout.latticeXMm }, layout.messageYs);
  // Row 63: with fragment rows the layout's msgEnd carries the last bottom margin (build = estimate = layout).
  return layout.messageYs ? { paths: run.paths, msgEnd: Math.max(run.msgEnd, layout.msgEnd) } : run;
}
