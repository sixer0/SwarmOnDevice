/**
 * Swarm 1.3.8 row 64 (F11-A 4.2 rule 5, B-19): the `sequence` decoration module. Draws the combined-fragment frames the
 * layout computed (`layout.fragmentFrames`, row 63), outer frames first, under the lifelines and messages:
 *
 * - the frame: four solid hairlines (ink700), unmarked, so the lint reads them as container rules (C-14) and a message
 *   label band that crosses a side is a `labelCollision`;
 * - the header: a pentagon tag at the frame's top-left with the operator in lower case (`alt`, `opt`, `loop`, `par`,
 *   UML 2.5.1; M603 Fig 18.7 p183), and `[guard]` right of it on the same baseline;
 * - each operand separator (`alt`, `par`): a dashed hairline across the frame, its `[guard]` under the line at the left.
 *
 * Texts use the edge-label role (`evidence_rail`, printed as the author wrote it). A spec without `fragments` has no
 * `fragmentFrames`, so this module draws nothing and every existing sequence keeps its bytes.
 */
import {
  DASH_PATTERNS,
  PAPER,
  STROKE_HAIR,
  colourOf,
  estTextMm,
  lineSvg,
  pt2mm,
  role,
  svgText,
} from "../../core";
import type { SequenceFrame, SequenceLayout } from "../../layout-b/sequence";
import type { FamilyDecor } from "../family-decor";

const n2 = (v: number): string => String(Number(v.toFixed(2)) + 0); // + 0: no "-0"

const TEXT_ROLE = "evidence_rail";
const INK = "ink700";
/** Inner left/right pad of the operator inside its tag, and the gap before a guard (mm). */
const TAG_PAD_MM = 1.0;
/** Tag height as a multiple of the text size; the cut corner as a share of the tag height. */
const TAG_H_EM = 1.6;
const TAG_CUT = 0.35;

const text = (x: number, y: number, t: string) => svgText(x, y, t, { role: TEXT_ROLE, colourToken: INK, anchor: "start" });

/** The elements of one frame: four sides, the pentagon tag with its operator and guard, the separators with theirs. */
function frameSvg(f: SequenceFrame): string[] {
  const size = pt2mm(role(TEXT_ROLE).size);
  const { x, y, w, h } = f;
  const out: string[] = [
    lineSvg(x, y, x + w, y, INK, STROKE_HAIR),
    lineSvg(x + w, y, x + w, y + h, INK, STROKE_HAIR),
    lineSvg(x + w, y + h, x, y + h, INK, STROKE_HAIR),
    lineSvg(x, y + h, x, y, INK, STROKE_HAIR),
  ];
  const th = size * TAG_H_EM;
  const cut = th * TAG_CUT;
  const tw = estTextMm(f.op, TEXT_ROLE) + 2 * TAG_PAD_MM + cut;
  out.push(
    `<path d="M ${n2(x)} ${n2(y)} L ${n2(x + tw)} ${n2(y)} L ${n2(x + tw)} ${n2(y + th - cut)} L ${n2(x + tw - cut)} ${n2(y + th)} L ${n2(x)} ${n2(y + th)} Z" ` +
      `fill="${PAPER}" stroke="${colourOf(INK)}" stroke-width="${n2(STROKE_HAIR)}" data-fragment="${f.op}"/>`,
  );
  const base = y + th / 2 + size * 0.35;
  out.push(text(x + TAG_PAD_MM, base, f.op));
  if (f.guard) out.push(text(x + tw + TAG_PAD_MM, base, `[${f.guard}]`));
  for (const sp of f.splits) {
    out.push(lineSvg(x, sp.y, x + w, sp.y, INK, STROKE_HAIR, DASH_PATTERNS.dashed));
    if (sp.guard) out.push(text(x + TAG_PAD_MM, sp.y + size * 1.1 + 0.4, `[${sp.guard}]`));
  }
  return out;
}

export const sequenceDecor: FamilyDecor = {
  decorSvg: (_s, place) => {
    const frames = (place.layout as Partial<SequenceLayout>).fragmentFrames;
    if (!Array.isArray(frames) || frames.length === 0) return [];
    return [...frames].sort((a, b) => a.depth - b.depth || a.index - b.index).flatMap(frameSvg);
  },
};
