/**
 * Modul engine/diagram/build (I20, 01_specs.md §8.2), diisi S30.
 *
 * Port `HS/datum_diagram.py` Garis A: `route_edges` (jangkar dikipas, detur
 * mengelilingi kotak tak terkait), `add_crossing_hops` (r 0,9 mm), dan
 * `build_svg` (zona, lajur/garis kehidupan, legenda baris KUNCI, apparatus
 * page/figure, laporan `checks_run`, gerbang release `labels_verified`).
 * Tata letak lewat `DIAGRAM_LAYOUTS` dispatcher D01 (layout-a/b/c); validasi
 * spek dan primitif SVG dari core (I16, S26).
 */
import type { DiagramSheet, RoutedEdge, StudioDiagramV1 } from "../../../contract";
import { DIAGRAM_LAYOUTS } from "../../../contract/dispatch";
import { Sheet, validateSpec } from "../core";
import { placeDiagram } from "./place";
import { familyLaysRoutes } from "./family-decor";
import { crossingHops, routePlaced, type HoppedEdge } from "./route";
import { buildDiagramSvgWith, routeFor, withCaptionAbove, type DiagramBuildDeps, type DiagramBuildOptions, type DiagramSvgResult } from "./svg";

export { placeDiagram, type Placement } from "./place";
export { type HoppedEdge } from "./route";
export { buildDiagramSvgWith, routeFor, withCaptionAbove, CAPTION_MARK_ATTR, type DiagramBuildDeps, type DiagramBuildOptions, type DiagramBuildReport, type DiagramSvgResult } from "./svg";

const DEFAULT_DEPS: DiagramBuildDeps = {
  validate: (s, o) => validateSpec(s, o),
  // dibaca saat dipakai: peta dispatcher dibangun malas (siklus impor aman)
  get layouts() {
    return DIAGRAM_LAYOUTS;
  },
};

/**
 * Jangkar dikipas, hindari kotak tak terkait (HS `route_edges`; sequence =
 * baris waktu `route_sequence_messages`). `Sheet` core yang sudah tertempat
 * dipakai apa adanya (selain sequence); selain itu tata letak keluarga
 * dijalankan dulu pada lembar selebar `sheet.widthMm` lalu dikunci kisi.
 */
export function routeEdges(s: StudioDiagramV1, sheet: DiagramSheet): RoutedEdge[] {
  // 1.3.8 row 54a (K-27): a spec whose routes come from its layout is placed again, like sequence.
  if (sheet instanceof Sheet && sheet.nodes.size > 0 && s.family !== "sequence" && !familyLaysRoutes(s)) return routePlaced(s, sheet);
  const placement = placeDiagram(s, new Sheet(sheet.widthMm, undefined, sheet.colMm), DIAGRAM_LAYOUTS);
  return routeFor(s, placement).paths;
}

/**
 * Lompatan persilangan r 0,9 mm (HS `add_crossing_hops`). Jalur dikembalikan
 * dengan `d` terisi dan `hops` (pusat lompatan pada lintasan horizontalnya);
 * busur digambar terpisah setelah semua jalur, seperti Python.
 */
export function addCrossingHops(paths: readonly RoutedEdge[]): HoppedEdge[] {
  return crossingHops(paths);
}

/** Memakai DIAGRAM_LAYOUTS dari contract/dispatch (D01); gerbang release labels_verified. */
export function buildDiagramSvg(s: StudioDiagramV1, opts: DiagramBuildOptions): DiagramSvgResult {
  // Swarm row 165P (C205, CP-28/48): an apparatus-figure SVG prints its caption above the drawing (`withCaptionAbove`).
  return withCaptionAbove(buildDiagramSvgWith(s, opts, DEFAULT_DEPS));
}

/**
 * Swarm row 165P: the sheet as `buildOnce` draws it (caption as the lowest foot line), for callers that lint the
 * geometry before choosing a layout (elk/index.ts `buildDiagramSvgAuto`, which moves the caption of its pick itself).
 */
export function buildDiagramSvgRaw(s: StudioDiagramV1, opts: DiagramBuildOptions): DiagramSvgResult {
  return buildDiagramSvgWith(s, opts, DEFAULT_DEPS);
}
