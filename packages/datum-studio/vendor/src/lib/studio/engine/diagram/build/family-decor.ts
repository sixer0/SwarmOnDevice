/**
 * Swarm 1.3.8 row 54a (F11, reconciliation K-27): the family decoration registry, one module for the three hooks of
 * build/svg.ts and build/index.ts. Each family that draws more than boxes and routed connectors has one module under
 * build/decor/<kind>.ts; the render rows fill those modules and leave this file alone.
 *
 * - `familyDecorSvg`: decoration drawn inside `laneDecorSvg` (under the lifelines and connectors), so label fitting
 *   sees it and the lint reads it as container rules (F11-A C-14, 4.5).
 * - `familyNodeSvg`: tried before `nodeSvg`; `null` keeps the plain node drawing.
 * - `familyRoute`: routes a layout supplies (`layout.routes`, F11-A C-12) or a family module computes; `null` keeps
 *   the router. `familyLaysRoutes` tells `routeEdges` that a placed sheet alone cannot route this spec.
 *
 * A family without a module, and every stub below, returns nothing, so the drawing of every family is unchanged.
 */
import type { DiagramFamily, RoutedEdge, StudioDiagramV1 } from "../../../contract";
import { polylineD, type Sheet, type SheetNode } from "../core";
import type { Placement } from "./place";
import { gatetreeDecor } from "./decor/gatetree";
import { rackDecor } from "./decor/rack";
import { relmatrixDecor } from "./decor/relmatrix";
import { scaleplanDecor } from "./decor/scaleplan";
import { sequenceDecor } from "./decor/sequence";
import { sldDecor } from "./decor/sld";
import { timelineDecor } from "./decor/timeline";

export interface FamilyDecor {
  /** Decoration elements in drawing order; `[]` = none. */
  decorSvg?: (s: StudioDiagramV1, place: Placement, sheet: Sheet, W: number) => string[];
  /** The node's elements, or `null` for the plain `nodeSvg` drawing. */
  nodeSvg?: (s: StudioDiagramV1, nd: SheetNode, place: Placement) => string[] | null;
  /** The connector routes, or `null` for the router. */
  route?: (s: StudioDiagramV1, place: Placement) => RoutedEdge[] | null;
  /** True when this spec's routes come from its layout (a placed sheet alone cannot route it). */
  laysRoutes?: (s: StudioDiagramV1) => boolean;
}

const DECOR: Partial<Record<DiagramFamily, FamilyDecor>> = {
  sld: sldDecor,
  sequence: sequenceDecor,
  rack: rackDecor,
  gatetree: gatetreeDecor,
  relmatrix: relmatrixDecor,
  timeline: timelineDecor,
  scaleplan: scaleplanDecor,
};

export function familyDecorSvg(s: StudioDiagramV1, place: Placement, sheet: Sheet, W: number): string[] {
  return DECOR[s.family]?.decorSvg?.(s, place, sheet, W) ?? [];
}

export function familyNodeSvg(s: StudioDiagramV1, nd: SheetNode, place: Placement): string[] | null {
  return DECOR[s.family]?.nodeSvg?.(s, nd, place) ?? null;
}

export function familyRoute(s: StudioDiagramV1, place: Placement): RoutedEdge[] | null {
  const own = (place.layout as { routes?: RoutedEdge[] }).routes;
  if (Array.isArray(own)) return own.map((e) => ({ ...e, d: e.d ?? polylineD(e.points) }));
  return DECOR[s.family]?.route?.(s, place) ?? null;
}

export function familyLaysRoutes(s: StudioDiagramV1): boolean {
  return DECOR[s.family]?.laysRoutes?.(s) ?? false;
}
