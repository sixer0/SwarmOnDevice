/**
 * Penempatan simpul untuk rakitan (S30): jalankan `LayoutFn` keluarga
 * (layout-a/b/c lewat dispatcher D01) pada `Sheet` core, pindahkan hasilnya ke
 * lembar dalam urutan sisip dict Python, lalu kunci kisi + clamp DATUM-37
 * (`Sheet.snapToLattice`, `HS/datum_diagram.py` build_svg :1124-1136).
 */
import type { DiagramFamily, DiagramNode, LayoutFn, LayoutResult, StudioDiagramV1 } from "../../../contract";
import { DiagramDefect, pyFixed, Sheet } from "../core";
import { STROKE_PRIMARY } from "../core/tokens";
import { setRouteRules } from "./lanesroute";
import { assertTierLabels } from "../layout-a/layered";
import type { RackElevationGeom } from "../layout-c/rack";

/** Medan lembar tambahan yang dikembalikan layout-b (swimlane/sequence) di atas `LayoutResult`. */
interface LayoutExtras {
  laneOrder?: string[];
  nodeLane?: Record<string, string>;
  gutterMm?: number;
  lifelines?: Array<{ x: number; top: number }>;
  msgY?: number;
  msgStep?: number;
  /** Swarm 1.3.8 row 67: rack elevation geometry (layout-c/rack.ts), read by build/decor/rack.ts. */
  rack?: RackElevationGeom;
  /** Swarm 1.3.8 rows 67, 71: boxes are drawn to scale (rack U, scaleplan metres) and never lattice-snapped. */
  trueScale?: boolean;
  /** Lowest drawn element of a true-scale layout (below its boxes: totals line, scale bar), mm. */
  contentBottomMm?: number;
}

export interface Placement {
  sheet: Sheet;
  layout: LayoutResult & LayoutExtras;
}

/** Kunci indeks larik JS: `Object.keys` mengurutkannya numerik, bukan urutan sisip. */
function isIndexKey(k: string): boolean {
  return /^(0|[1-9]\d*)$/.test(k) && Number(k) < 4294967295;
}

/** Python `str(v)` untuk kunci tingkat/lajur. */
function keyStr(v: unknown): string {
  if (v === null || v === undefined) return "None";
  if (v === true) return "True";
  if (v === false) return "False";
  return String(v);
}

function classOf(n: DiagramNode): Record<string, unknown> {
  return (n.class ?? {}) as Record<string, unknown>;
}

/**
 * Urutan sisip `sheet.nodes` Python per mesin (HS :452-799), dipakai bila id
 * simpul berbentuk bilangan bulat (urutan kunci `Record` JS tidak lagi = sisip).
 */
function pythonInsertionOrder(s: StudioDiagramV1, layout: LayoutResult & LayoutExtras): string[] {
  const nodes = s.nodes ?? [];
  const groupBy = (key: (n: DiagramNode) => string): string[] => {
    const order: string[] = [];
    const groups = new Map<string, string[]>();
    for (const n of nodes) {
      const k = key(n);
      if (!groups.has(k)) {
        groups.set(k, []);
        order.push(k);
      }
      groups.get(k)!.push(n.id);
    }
    return order.flatMap((k) => groups.get(k)!);
  };
  switch (s.family) {
    case "layered":
    case "topology":
    case "stack":
      return groupBy((n) => {
        const c = classOf(n);
        const has = (k: string) => Object.prototype.hasOwnProperty.call(c, k);
        return keyStr(has("tier") ? c.tier : has("row") ? c.row : 0);
      });
    case "swimlane": {
      const lane = layout.nodeLane;
      return groupBy((n) => (lane ? (lane[n.id] ?? "") : classOf(n).lane === undefined ? "tanpa lajur" : keyStr(classOf(n).lane)));
    }
    case "sld": {
      // layout-c menempatkan semua rel bus dulu (multi-bus INT-J/D-89), lalu cabang.
      const buses = nodes.filter((n) => n.shape === "bus");
      return [...buses, ...nodes.filter((n) => n.shape !== "bus")].map((n) => n.id);
    }
    case "rack": {
      // Swarm 1.3.8 row 67 (F11-B 3.1.3 rule 8): an elevation (`units`) is ordered by `u` descending, top of rack first.
      if (layout.rack) {
        const uOf = (n: DiagramNode) => Number((n as { u?: unknown }).u ?? 0);
        return nodes
          .map((n, i) => ({ n, i }))
          .sort((a, b) => uOf(b.n) - uOf(a.n) || a.i - b.i)
          .map((x) => x.n.id);
      }
      const rowOf = (n: DiagramNode) => Math.trunc(Number(classOf(n).row ?? 0));
      return nodes
        .map((n, i) => ({ n, i }))
        .sort((a, b) => rowOf(a.n) - rowOf(b.n) || a.i - b.i)
        .map((x) => x.n.id);
    }
    default:
      return nodes.map((n) => n.id);
  }
}

function nodeOrder(s: StudioDiagramV1, layout: LayoutResult & LayoutExtras): string[] {
  const keys = Object.keys(layout.nodes);
  if (!keys.some(isIndexKey)) return keys;
  const seen = new Set<string>();
  const out: string[] = [];
  for (const id of [...pythonInsertionOrder(s, layout), ...keys]) {
    if (Object.prototype.hasOwnProperty.call(layout.nodes, id) && !seen.has(id)) {
      seen.add(id);
      out.push(id);
    }
  }
  return out;
}

/**
 * Tata letak keluarga lalu kunci kisi. Bila `LayoutFn` sudah memasang simpul
 * lewat `Sheet.placeNode`, urutan lembar itu dipakai apa adanya.
 */
export function placeDiagram(s: StudioDiagramV1, sheet: Sheet, layouts: Readonly<Record<DiagramFamily, LayoutFn>>): Placement {
  const fn = layouts[s.family];
  if (typeof fn !== "function") {
    throw new DiagramDefect(`family '${String(s.family)}' tidak punya mesin tata letak (P2)`, { checkId: "P1-family" });
  }
  assertTierLabels(s); // Swarm 1.3.3 row 56 (ST-5): `tiers[]` is printed (layered, topology) or refused, never ignored
  const layout = fn(s, sheet) as LayoutResult & LayoutExtras;

  if (sheet.nodes.size === 0) {
    const specById = new Map<string, DiagramNode>();
    for (const n of s.nodes ?? []) if (!specById.has(n.id)) specById.set(n.id, n);
    for (const id of nodeOrder(s, layout)) {
      const spec = specById.get(id);
      if (!spec) throw new DiagramDefect(`tata letak mengembalikan simpul tak dikenal '${id}'`, { checkId: "P1-nodes+P3-shapes" });
      const b = layout.nodes[id];
      sheet.placeNode({ id, spec, x: b.x, y: b.y, w: b.w, h: b.h });
    }
  }
  if (sheet.lanes.length === 0 && layout.lanes) {
    for (const name of layout.laneOrder ?? Object.keys(layout.lanes)) {
      const b = layout.lanes[name];
      if (b) sheet.lanes.push({ name, y: b.y, h: b.h });
    }
  }
  if (sheet.lifelines.length === 0 && Array.isArray(layout.lifelines)) {
    for (const l of layout.lifelines) sheet.lifelines.push({ x: l.x, top: l.top });
  }
  if (sheet.gutterW === undefined && typeof layout.gutterMm === "number") sheet.gutterW = layout.gutterMm;
  if (sheet.msgY === undefined && typeof layout.msgY === "number") sheet.msgY = layout.msgY;
  if (sheet.msgStep === undefined && typeof layout.msgStep === "number") sheet.msgStep = layout.msgStep;

  // Swarm 1.3.8 rows 67 and 71: a true-scale layout (rack elevation, scaleplan) keeps its boxes off the lattice.
  if (layout.trueScale === true) placeTrueScale(sheet, layout);
  else sheet.snapToLattice();
  // Swarm 1.2.8 row 56d (C134 G3-07): the router keeps connector runs off the swimlane frame's rules.
  setRouteRules(sheet, (layout as { frame?: Parameters<typeof setRouteRules>[1] }).frame, sheet.lanes, sheet.widthMm, STROKE_PRIMARY / 2);
  return { sheet, layout };
}

/**
 * Swarm 1.3.8 rows 67 and 71 (F11-B 3.1.3 rule 1, 3.4): a true-scale layout (rack elevation at 2.85 mm per U, scaleplan
 * in metres) is not lattice-locked; the layout's boxes stay as placed. The width refusal of `Sheet.snapToLattice` is
 * kept (same check id and text), and the lowest drawn element (`contentBottomMm`: rack totals line, scale bar) goes into
 * `msgEnd`, so `Sheet.height()` holds what lies below the boxes. Legacy layouts never set `trueScale`.
 */
function placeTrueScale(sheet: Sheet, layout: LayoutResult & LayoutExtras): void {
  for (const nd of sheet.nodes.values()) {
    if (nd.x < -1e-6 || nd.x >= sheet.widthMm || nd.w <= 0 || nd.x + nd.w > sheet.widthMm + 1e-6) {
      throw new DiagramDefect(
        `DATUM-37-sheet: simpul ${nd.id} keluar lebar lembar (${pyFixed(nd.x, 3)}..${pyFixed(nd.x + nd.w, 3)} dari ${pyFixed(sheet.widthMm, 1)} mm) (P8)`,
        { checkId: "DATUM-37-sheet" },
      );
    }
  }
  if (typeof layout.contentBottomMm === "number") sheet.msgEnd = Math.max(sheet.msgEnd ?? 0, layout.contentBottomMm);
  if (layout.rack) sheet.rackX = layout.rack.rackX;
}
