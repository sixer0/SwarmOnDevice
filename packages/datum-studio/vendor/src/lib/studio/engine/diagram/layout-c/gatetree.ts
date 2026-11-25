/**
 * Swarm 1.3.8 row 54a (F11-A 5, register section 3): the AND/OR tree (`gatetree`) layout. Contract stub: the layout
 * refuses with `DIAGRAM_FAMILY_NOT_BUILT` (N-F1) until row 65b fills it; `gatetreeColumnCapacity` is final.
 */
import type { DiagramSheet, LayoutResult, StudioDiagramV1 } from "../../../contract";
import { DiagramDefect } from "../core/defect";
import { sldBranchCapacity } from "./sld";

/**
 * F11-A 5.2 rule 6: the most tree columns at figure width `widthMm`, the same lattice rule as the sld rail row
 * (`sldBranchCapacity`, C-4): 3 at 128 mm, 4 at 166 mm. No new number.
 */
export function gatetreeColumnCapacity(widthMm: number, latX: number): number {
  return sldBranchCapacity(widthMm, latX);
}

export function layoutGateTree(s: StudioDiagramV1, _sheet: DiagramSheet): LayoutResult {
  throw new DiagramDefect(`DIAGRAM_FAMILY_NOT_BUILT: family '${s.family}' belum dibangun (row 65b)`, {
    checkId: "DIAGRAM_FAMILY_NOT_BUILT",
    pointer: "/family",
  });
}
