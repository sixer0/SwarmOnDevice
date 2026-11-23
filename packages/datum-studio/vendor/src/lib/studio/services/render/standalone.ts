/**
 * Swarm 1.3.7 row 71 (spec F section 7, F5): the ONE builder of the stand-alone figure (apparatus "figure"), shared
 * by the figure preview (`studio_figure_preview standalone`, DS route figure-preview-figure.ts) and the exported
 * figure files of a document render (`buildFigures` -> `exportSvg`/`exportPng`, `collectFigureFiles`).
 *
 * A document diagram block is drawn with apparatus "page": the page prints the caption, the key row and SUMBER, so
 * the SVG used by HTML/DOCX carries none of them. An exported SVG/PNG has no page around it, so it is drawn here with
 * apparatus "figure": the SVG itself carries the title band (`GAMBAR <n.m>  <title>`), the notes, the key and SUMBER
 * (with its PROVENANS part).
 *
 * Moved verbatim from the DS route (row 165C, F56-3; row 165P, C205) with three 1.3.7 changes:
 *  - F4 (row 72): an authored `spec.title` is the printed title; the caption is used only when the title came from
 *    the caption (`titleSource: "caption"`) or is absent;
 *  - the internal compose signals (`titleSource`, `unnumbered`, `keyRowOnPage`) are removed from the output: they are
 *    never part of a stand-alone spec or of an exported file (request row 72 -> row 71);
 *  - an `unnumbered` spec is refused before its id is read (request row 72b -> row 71, hardening).
 */
import type { NormBlock, StudioDiagramV1 } from "../../contract";
import { isPrintedMark } from "../../contract/enums";
import { StudioEngineError } from "../../contract/errors";
import type { ChartLang } from "../../engine/chart/core/lang";
import type { DiagramBuildOptions } from "../../engine/diagram/build";
import { APPARATUS_TEXT, provenanceMarkLabelText } from "../../engine/front/texts";
import { inlineText } from "./naming";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);

/** Internal signals a composed spec may carry; none of them may reach a stand-alone spec or an exported file. */
export const STANDALONE_STRIPPED_SIGNALS = ["keyRowOnPage", "titleSource", "unnumbered"] as const;

/** Refusal text of a stand-alone figure without a figure number (unchanged from row 165C). */
export const STANDALONE_NO_NUMBER = "Gambar mandiri butuh nomor gambar (blok tanpa label Gambar n.m)";

/** Row 165C (F56-3): figure number of a block label (`Gambar 4.1` / `Figure 4.1` -> `4.1`), null when it has none. */
export function figureNumberOf(label: string | null | undefined): string | null {
  const m = typeof label === "string" ? /(\d+(?:\.\d+)+)\s*$/.exec(label.trim()) : null;
  return m ? m[1] : null;
}

function noNumber(): never {
  throw new StudioEngineError("SCHEMA_INVALID", STANDALONE_NO_NUMBER, [{ pointer: "/standalone", keyword: "required", message: "figure number" }]);
}

/**
 * The stand-alone figure spec of a document diagram block: `apparatus: "figure"`, `id` = the figure number (the engine
 * adds the GAMBAR/FIGURE word), `title` = the authored `spec.title` (F4) else the block caption, the key drawn in the
 * SVG (`keyRowOnPage` dropped), internal signals removed. The v2 block schema still forbids `apparatus`/`id` in a
 * block (forbidden.ts DF-37): they are derived here, never sent by the agent. Pure.
 */
export function standaloneDiagramSpec(spec: StudioDiagramV1, block: NormBlock & { pid?: string }): StudioDiagramV1 {
  const signals = spec as StudioDiagramV1 & { titleSource?: unknown; unnumbered?: unknown };
  if (signals.unnumbered === true) noNumber();
  const c = isRec(block.content) ? block.content : {};
  const id = figureNumberOf(block.artifactLabel) ?? figureNumberOf(typeof spec.id === "string" ? spec.id : null);
  if (id === null) noNumber();
  const cap = inlineText(c.caption as Parameters<typeof inlineText>[0]).trim();
  const own = typeof spec.title === "string" ? spec.title.trim() : "";
  // F4: an authored title (no `titleSource` mark) is printed as written; a caption-derived title yields to the caption.
  const title = own !== "" && signals.titleSource !== "caption" ? own : cap || own;
  const out: StudioDiagramV1 & Record<string, unknown> = { ...spec, apparatus: "figure", id: id as string, title: /[.!?]$/.test(title) ? title : `${title}.` };
  for (const k of STANDALONE_STRIPPED_SIGNALS) delete out[k];
  return out;
}

// Swarm 1.3.5 (U16, spec 04 §2.2): PUSTAKA appended last, as in PROVENANCE_MARKS.
const PROVENANCE_MARK_ORDER = ["TERUKUR", "DITURUNKAN", "PEMASOK", "ASUMSI", "PUSTAKA"] as const;

/**
 * Swarm row 165P (C205, CP-28/48): the marks of the stand-alone figure's PROVENANS part. The block's own SUMBER marks
 * (`source.provenance`, what the page apparatus prints, html/tables/apparatus.ts `sourceInner`) when it has any, else
 * the marks its nodes carry, in the Table 7.1 order. Labels in the document language (`provenanceMarkLabelText`);
 * none = undefined (SUMBER as before).
 */
export function standaloneProvenance(spec: StudioDiagramV1, block: NormBlock, lang: ChartLang | undefined): DiagramBuildOptions["provenance"] {
  const c = isRec(block.content) ? block.content : {};
  const src = isRec(c.source) && Array.isArray(c.source.provenance) ? c.source.provenance : [];
  const nodeMarks = (Array.isArray(spec.nodes) ? spec.nodes : []).map((n) => (isRec(n) ? n.mark : undefined));
  const given = (src.length > 0 ? src : nodeMarks).filter((m): m is (typeof PROVENANCE_MARK_ORDER)[number] => PROVENANCE_MARK_ORDER.includes(m as never));
  // Swarm 1.3.5 row PU-2 (U12, U16, spec 04 §2.3 S4-13): only PEMASOK and PUSTAKA are printed in the PROVENANS part;
  // none left = SUMBER as before (no key), as the page apparatus does (html/tables/apparatus.ts `sourceInner`).
  const marks = PROVENANCE_MARK_ORDER.filter((m) => given.includes(m) && isPrintedMark(m));
  if (marks.length === 0) return undefined;
  const wl = lang === "EN" ? "EN" : "ID";
  return { label: APPARATUS_TEXT.provenance[wl].toUpperCase(), marks: marks.map((mark) => ({ mark, text: provenanceMarkLabelText(mark, wl) })) };
}
