/**
 * Swarm 1.3.8 row 54a (F11-B 3.4, register section 3): the `scaleplan` layout. Contract stub: it refuses with
 * `DIAGRAM_FAMILY_NOT_BUILT` (N-F1) until its layout row fills this file.
 */
import type { DiagramSheet, LayoutResult, StudioDiagramV1 } from "../../../contract";
import { DiagramDefect } from "../core/defect";

export function layoutScalePlan(s: StudioDiagramV1, _sheet: DiagramSheet): LayoutResult {
  throw new DiagramDefect(`DIAGRAM_FAMILY_NOT_BUILT: family '${s.family}' belum dibangun`, {
    checkId: "DIAGRAM_FAMILY_NOT_BUILT",
    pointer: "/family",
  });
}
