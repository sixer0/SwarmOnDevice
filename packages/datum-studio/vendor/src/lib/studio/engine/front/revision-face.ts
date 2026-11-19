/**
 * Swarm 1.3.5 row RV-1b (U14, C53, C54; spec 04 §1.3, S4-3): the revision code printed on the document face.
 *
 * The face prints `<letter>.<NNN>` (`C.012`) after the label word the furniture already prints ("REV", "REVISI"):
 * cover control row REVISI, spine, HTML and DOCX register block, DOCX core description. The code is drawn at render
 * time from the stored revision number (`RenderContext.revisionNo`, set by the pure render from `naming.revisionNo`);
 * nothing is stored and no template parameter changes. Without a stored number (previews, pure renders) or with a
 * stored letter outside `^[A-Z]{1,2}$` the helpers return `undefined` and every caller keeps the value it printed
 * before 1.3.5 (the letter, or the DOCX control-sheet revision cell).
 *
 * The HTML meta `studio:revision` and the control-sheet revision table are not face sites (machine field / submitted
 * content) and keep the letter and the agent text.
 */
import { formatRevisionCode, isRevisionLetter } from "../../contract/revision-label";

/** `C.012` for (`C`, 12); `undefined` when `revisionNo` is absent or the letter/number cannot be formatted. */
export function faceRevisionCodeOf(letter: string | undefined, revisionNo: number | undefined): string | undefined {
  if (revisionNo === undefined || letter === undefined || !isRevisionLetter(letter)) return undefined;
  try {
    return formatRevisionCode(letter, revisionNo);
  } catch {
    // A stored number outside 0..999999 is not a face value: keep today's letter (no render ever breaks on the face).
    return undefined;
  }
}

/** The face code of a render context (`meta.rev` + `ctx.revisionNo`), or `undefined` (callers keep today's value). */
export function faceRevisionCode(ctx: { snapshot: { doc: { meta: { rev: string } } }; revisionNo?: number }): string | undefined {
  return faceRevisionCodeOf(ctx.snapshot.doc.meta.rev, ctx.revisionNo);
}
