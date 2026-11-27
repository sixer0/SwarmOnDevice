/**
 * Swarm 1.3.5 row RV-1a (U14, C53, C55; spec 04 §1.2, register §14.1): the one revision label.
 *
 * A Studio revision carries two separate values: the issue letter (`meta.rev`, stored as `revision.doc_rev`; the
 * person's issue, U17) and the revision number (`revision.revision_no`, cumulative per document, +1 on every write).
 * Before 1.3.5 they were printed side by side as `RevD rev256`, which reads as the word revision twice. This module
 * prints them as one label: `Rev <letter>.<NNN>`, NNN = the revision number zero-padded to three digits and printed in
 * full above 999 (`Rev C.012`, `Rev C.1000`). Without a stored number the label is `Rev <letter>`.
 *
 * Pure and safe for client and server (no node import). The app holds a verbatim copy of the two format functions
 * (packages/app/src/pages/session/swarm/mission-deliverables-model.ts) pinned by a test against this file.
 */

/** The stored letter schema (V/contract/schema/doc.schema.ts `meta.rev`): one or two capital letters (S4-1).
 * @internal test seam */
export const REV_LETTER_PATTERN = "^[A-Z]{1,2}$";

const REV_LETTER_RE = new RegExp(REV_LETTER_PATTERN);
/** Same range as C51 `rev(0|[1-9][0-9]{0,5})` and `datumFileName`. */
const REVISION_NO_MAX = 999999;
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";

function labelInvalid(message: string, field: "rev" | "revisionNo"): Error {
  return Object.assign(new Error(message), { code: "REV_LABEL_INVALID" as const, details: { field } });
}

/** A leading `rev` (any case, optional spaces) is not part of the letter: `RevC` and `rev C` give `C`. */
function stripRevWord(letter: string): string {
  return String(letter ?? "").trim().replace(/^rev\s*/i, "");
}

/** True when `s` (after stripping a leading `rev`) is a letter the label can print. */
export function isRevisionLetter(s: string): boolean {
  return REV_LETTER_RE.test(stripRevWord(s));
}

/**
 * `"C.012"` for (`C`, 12); `"C.1000"` for (`C`, 1000); `"C"` when `revisionNo` is undefined. Throws an Error with
 * `code: "REV_LABEL_INVALID"` when the letter is not `^[A-Z]{1,2}$` after stripping a leading `rev`, or the number is
 * not an integer 0..999999. Read by the document face (`engine/front/revision-face.ts`, RV-1b).
 */
export function formatRevisionCode(letter: string, revisionNo?: number): string {
  const l = stripRevWord(letter);
  if (!REV_LETTER_RE.test(l)) throw labelInvalid("Invalid revision letter", "rev");
  if (revisionNo === undefined) return l;
  if (!(Number.isInteger(revisionNo) && revisionNo >= 0 && revisionNo <= REVISION_NO_MAX)) {
    throw labelInvalid("Invalid revision number", "revisionNo");
  }
  return `${l}.${String(revisionNo).padStart(3, "0")}`;
}

/** `"Rev C.012"`; `"Rev C"` without a number. Same refusals as `formatRevisionCode`. */
export function formatRevisionLabel(letter: string, revisionNo?: number): string {
  return `Rev ${formatRevisionCode(letter, revisionNo)}`;
}

/**
 * The next issue letter: `A`..`Y` give the following letter; `Z`, a two-letter value or anything that is not a
 * revision letter give `null` (S4-1: past Z the owner issues a new document number). Read by the person path of the
 * issue letter (datum-studio src/mcp-host/mission/doc-rev-issue.ts, row RV-4).
 */
export function nextIssueLetter(letter: string): string | null {
  const l = stripRevWord(letter);
  if (l.length !== 1) return null;
  const i = ALPHABET.indexOf(l);
  return i >= 0 && i < ALPHABET.length - 1 ? ALPHABET[i + 1]! : null;
}
