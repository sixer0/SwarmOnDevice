/**
 * Swarm 1.3.7 row 123-C (senior finding SR-5, decision C69): the ONE key fallback chain and the ONE band-options
 * builder, used by build/svg.ts `buildOnce` and core/estimate.ts `estimate`, so the build and the estimate cannot drift
 * apart (the hand-synced copies of these two functions caused F102-1, C57; spec F 14.2 and W3F-4: estimate == build).
 *
 * The chain (decisions C41, C51/C53, U8): render with the sampled automatic key; when that refuses `DATUM-33-pita` and a
 * text-only key exists, render with the text-only key (notice KEY_SAMPLE_TEXT_ONLY); when the text key is refused too,
 * or there is no text fallback, render once more with the 1.3.6 key, without the automatic default rows (notice
 * KEY_DEFAULT_ROWS_DROPPED). The last refusal is the figure's refusal. Pure: no clock, no I/O.
 */
import type { StudioDiagramV1 } from "../../../contract";
import { DiagramOverCapacity } from "../../figure-capacity";
import {
  BAND_DEFAULT_LABELS,
  type BandOptions,
  type BandProvenance,
  keyDefaultRowsDroppedNote,
  keyLegacyFallbackEntries,
  keySampleFallbackEntries,
  keySampleTextOnlyNote,
} from "./bands";
import type { KeyEntry } from "./key";

/** The apparatus words the bands are measured with (build options of the same names; estimate `opts.apparatus`). */
export interface KeyBandWords {
  figureLabel?: string;
  keyLabel?: string;
  noteLabel?: string;
  keyRowText?: (row: string) => string;
  provenance?: BandProvenance;
  /** IP-3a (C38): language of the automatic key's default labels. */
  keyLang?: "ID" | "EN";
}

/**
 * Row 69 / IP-3a: the band options of one render. `keyEntries` absent = the automatic key with its samples; a fallback
 * passes the text-only or the 1.3.6 entries. Absent words take the build defaults (`BAND_DEFAULT_LABELS`).
 */
export function keyBandOptions(s: StudioDiagramV1, words: KeyBandWords, maxHeightMm: number, keyEntries?: readonly KeyEntry[]): BandOptions {
  return {
    ...(keyEntries !== undefined ? { keyEntries } : {}), // IP-3a (C41): the text-only (or W3F-3 1.3.6) fallback key
    ...(words.keyLang !== undefined ? { keyLang: words.keyLang } : {}),
    apparatus: s.apparatus ?? "page",
    widthMm: Number(s.width_mm),
    maxHeightMm,
    figureLabel: words.figureLabel ?? BAND_DEFAULT_LABELS.figure,
    ...(words.keyLabel !== undefined ? { keyLabel: words.keyLabel } : {}), // absent = BAND_DEFAULT_LABELS.key in reserveBands
    noteLabel: words.noteLabel ?? BAND_DEFAULT_LABELS.note,
    ...(words.keyRowText ? { keyRowText: words.keyRowText } : {}),
    ...(words.provenance ? { provenance: words.provenance } : {}),
  };
}

/** The REPORT notice a fallback render carries (KEY_SAMPLE_TEXT_ONLY or KEY_DEFAULT_ROWS_DROPPED). */
export type KeyFallbackNotice = ReturnType<typeof keySampleTextOnlyNote> | ReturnType<typeof keyDefaultRowsDroppedNote>;

/**
 * The key fallback chain. `run(undefined)` renders with the automatic sampled key; `run(entries)` with the fallback
 * entries. `options` gives the band options of the first render (read only after a refusal); `withNotice` attaches the
 * fallback's notice to the caller's result. Errors that are not a key/height band refusal are rethrown unchanged.
 */
export function withKeyFallback<R>(
  spec: StudioDiagramV1,
  options: () => BandOptions,
  run: (keyEntries?: readonly KeyEntry[]) => R,
  withNotice: (r: R, notice: KeyFallbackNotice) => R,
): R {
  try {
    return run();
  } catch (e) {
    const o = options();
    const legacy = (err: unknown): R => {
      const entries = keyLegacyFallbackEntries(spec, o, err);
      if (!entries || !(err instanceof DiagramOverCapacity)) throw err;
      return withNotice(run(entries), keyDefaultRowsDroppedNote(spec, o, err));
    };
    const textOnly = keySampleFallbackEntries(spec, o, e);
    if (!textOnly || !(e instanceof DiagramOverCapacity)) return legacy(e);
    let r: R;
    try {
      r = run(textOnly);
    } catch (e2) {
      return legacy(e2);
    }
    return withNotice(r, keySampleTextOnlyNote(e));
  }
}
