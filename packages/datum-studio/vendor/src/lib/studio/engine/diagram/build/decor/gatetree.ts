/**
 * Swarm 1.3.8 row 66a (F11-A 5.2 rules 4-5, B-20): the `gatetree` decoration module. Draws, per gate of the layout
 * (`layout.gates`, row 65b), the AND/OR glyph under the parent box and the shared lines (trunk, bus, comb spine); the
 * connectors' own pieces come from `layout.routes` (C-12), so `laysRoutes` makes `routeEdges` re-place the sheet.
 *
 * - AND: flat base, dome toward the parent (half-disc); OR: shield, concave base, pointed top (M603 Fig 22.3 notation).
 *   Both `data-gate="and|or"`, stroke only, no `data-mark`: the lint skips the glyph path and reads the plain lines as
 *   container rules (C-14), so the shared lines never count as a connector run (no `GEOM_EDGE_SHARED`).
 * - Colour and weight of the lines are the connector's (the gate's first child edge kind; `data` by default).
 * - A gate without `gate_type` (refused DATUM-48 before a build) draws its lines but no glyph.
 * Row 66b p values print as node sub lines; no text here.
 */
import type { DiagramEdgeKind } from "../../../../contract";
import { EDGE_KINDS, STROKE_PRIMARY, colourOf, lineSvg } from "../../core";
import type { GateTreeGate, GateTreeLayout } from "../../layout-c/gatetree";
import type { FamilyDecor } from "../family-decor";

type Pt = readonly [number, number];

const n2 = (v: number): string => String(Number(v.toFixed(2)) + 0); // + 0: no "-0"

/** Depth of the OR glyph's concave base, as a share of the glyph height. */
const OR_BASE_DIP = 0.3;

/** The glyph path of one gate: AND half-disc on a flat base, OR shield with a concave base. */
function glyphD(g: GateTreeGate): string {
  const { x, y, w, h } = g.glyph;
  const r = w / 2;
  if (g.gate === "and") {
    const ry = Math.min(r, h);
    return `M ${n2(x)} ${n2(y + h)} L ${n2(x)} ${n2(y + ry)} A ${n2(r)} ${n2(ry)} 0 0 1 ${n2(x + w)} ${n2(y + ry)} L ${n2(x + w)} ${n2(y + h)} Z`;
  }
  const dip = h * OR_BASE_DIP;
  return (
    `M ${n2(x)} ${n2(y + h)} Q ${n2(x + r)} ${n2(y + h - dip)} ${n2(x + w)} ${n2(y + h)} ` +
    `Q ${n2(x + w)} ${n2(y + h * 0.4)} ${n2(x + r)} ${n2(y)} Q ${n2(x)} ${n2(y + h * 0.4)} ${n2(x)} ${n2(y + h)} Z`
  );
}

export const gatetreeDecor: FamilyDecor = {
  laysRoutes: () => true,
  decorSvg: (s, place) => {
    const gates = (place.layout as Partial<GateTreeLayout>).gates;
    if (!Array.isArray(gates)) return [];
    const out: string[] = [];
    for (const g of gates) {
      const e = (s.edges ?? []).find((x) => x.from === g.id);
      const kind: DiagramEdgeKind = e && e.kind in EDGE_KINDS ? e.kind : "data";
      const colour = EDGE_KINDS[kind].colour;
      const line = (a: Pt, b: Pt) => {
        if (Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6) return;
        out.push(lineSvg(a[0], a[1], b[0], b[1], colour, STROKE_PRIMARY));
      };
      if (g.gate) {
        out.push(`<path d="${glyphD(g)}" fill="none" stroke="${colourOf(colour)}" stroke-width="${n2(STROKE_PRIMARY)}" data-gate="${g.gate}"/>`);
      }
      // OR: the trunk starts at the middle of the concave base (half the curve's control dip), so no gap shows.
      const top: Pt = g.gate === "or" ? [g.trunk[0][0], g.trunk[0][1] - (g.glyph.h * OR_BASE_DIP) / 2] : g.trunk[0];
      line(top, g.trunk[1]);
      line(g.bus[0], g.bus[1]);
      if (g.spine) line(g.spine[0], g.spine[1]);
    }
    return out;
  },
};
