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
import type { DiagramFramedSheet, NormBlock, StudioDiagramV1 } from "../../contract";
import { isPrintedMark, type StudioTier } from "../../contract/enums";
import { StudioEngineError } from "../../contract/errors";
import type { ChartLang } from "../../engine/chart/core/lang";
import type { DiagramBuildOptions } from "../../engine/diagram/build";
import { DiagramDefect } from "../../engine/diagram/core/defect";
import { groupedInt } from "../../engine/diagram/core/spec-scaleplan";
import { pyFixed } from "../../engine/diagram/core/pyfmt";
import {
  buildSheetFrame,
  placedFigureSvg,
  placeFigureOnSheet,
  SHEET_OVERFLOW_CHECK,
  sheetModeNotice,
  sheetScaleRatioNotice,
  type SheetFigure,
  type SheetFrame,
  type SheetNotice,
  type SheetPlacement,
} from "../../engine/diagram/sheet/frame";
import { buildRegisterPanel, type SheetRegisterPanel } from "../../engine/diagram/sheet/register-panel";
import { buildTitleBlock, type SheetFieldNotice, type SheetTitleBlock, type TitleBlockMeta } from "../../engine/diagram/sheet/title-block";
import { APPARATUS_TEXT, provenanceMarkLabelText } from "../../engine/front/texts";
import { inlineText } from "./naming";

type Rec = Record<string, unknown>;
const isRec = (v: unknown): v is Rec => typeof v === "object" && v !== null && !Array.isArray(v);

/** Internal signals a composed spec may carry; none of them may reach a stand-alone spec or an exported file. */
/** @internal test seam */
export const STANDALONE_STRIPPED_SIGNALS = ["keyRowOnPage", "titleSource", "unnumbered"] as const;

/** Refusal text of a stand-alone figure without a figure number (unchanged from row 165C). */
const STANDALONE_NO_NUMBER = "Gambar mandiri butuh nomor gambar (blok tanpa label Gambar n.m)";

/** Row 165C (F56-3): figure number of a block label (`Gambar 4.1` / `Figure 4.1` -> `4.1`), null when it has none. */
export function figureNumberFromLabel(label: string | null | undefined): string | null {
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
  const id = figureNumberFromLabel(block.artifactLabel) ?? figureNumberFromLabel(typeof spec.id === "string" ? spec.id : null);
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

// ---------------------------------------------------------------------------------------------------------------------
// Swarm 1.3.7 row WS-1 (controller decision C62; spec F section 11, F9): the framed A3/A1 sheet around the stand-alone
// figure. Manual p.101-102: a figure inside an A4 document gets no frame or title block; frame, zone grid, title block
// and register panel belong to standalone A3/A1 sheets. So:
//  - a document render (page figure) ignores `spec.sheet` and reports SHEET_IN_DOCUMENT (`documentSheetNotice`);
//  - the stand-alone export of a spec that carries `sheet` is composed here (`framedSheetSvg`): frame + zone grid
//    (row 73), title strip and title block (row 90), optional register panel (row 99), and the figure itself, built
//    with its U5 bands by the engine and placed UNCHANGED (nested <svg>) in the drawing area left after the title
//    block reserve and the register narrowing. The bands rule therefore still holds inside the figure, and the figure,
//    title block and register panel never overlap (the drawing area is clear of both by construction, 2 mm pad).
// ---------------------------------------------------------------------------------------------------------------------

/** The figure SVG as the engine returned it (root `<svg>` with a mm viewBox). */
interface StandaloneFigureSvg {
  svg: string;
  widthMm: number;
  heightMm: number;
}

/** What the framed sheet needs besides the spec: document metadata for the title block fallback, and the tier. */
interface FramedSheetInput {
  meta?: TitleBlockMeta;
  tier?: StudioTier;
  /** 1.3.8 F11-I (K-44): the figure's family, for the scaleplan SCALE_RATIO_DROPPED notice. */
  family?: string;
}

interface FramedSheetResult {
  svg: string;
  widthMm: number;
  heightMm: number;
  frame: SheetFrame;
  titleBlock: SheetTitleBlock;
  register?: SheetRegisterPanel;
  placement: SheetPlacement;
  /** SHEET_FIELD_MISSING per missing title-block field (level notice, or fail at TERBIT/SERAH for the P10-12 fields). */
  notices: Array<SheetFieldNotice | NonNullable<ReturnType<typeof sheetScaleRatioNotice>>>;
}

const fmm = (x: number): string => pyFixed(x, 2);

function sheetRefusal(message: string): never {
  throw new DiagramDefect(message, { checkId: SHEET_OVERFLOW_CHECK, pointer: "/sheet", code: "FIGURE_OVER_CAPACITY" });
}

/**
 * The figure as the sheet measures it: viewBox origin and size (mm), smallest text size (mm, before scaling) and the
 * body between the root `<svg>` tags. The body is engine output (already escaped), never user text. Pure.
 */
/** @internal test seam */
export function sheetFigureOf(fig: StandaloneFigureSvg): SheetFigure & { body: string } {
  const open = /<svg\b[^>]*>/.exec(fig.svg);
  const close = fig.svg.lastIndexOf("</svg>");
  if (!open || close < open.index) sheetRefusal("gambar mandiri tanpa elemen <svg> akar; lembar tidak dapat disusun");
  const vb = /\bviewBox="\s*([-\d.]+)[\s,]+([-\d.]+)[\s,]+([-\d.]+)[\s,]+([-\d.]+)\s*"/.exec(open[0]);
  const minX = vb ? Number(vb[1]) : 0;
  const minY = vb ? Number(vb[2]) : 0;
  const widthMm = vb ? Number(vb[3]) : fig.widthMm;
  const heightMm = vb ? Number(vb[4]) : fig.heightMm;
  const sizes = [...fig.svg.matchAll(/font-size\s*(?:=\s*"|:\s*)([\d.]+)/g)].map((m) => Number(m[1])).filter((n) => Number.isFinite(n) && n > 0);
  // A figure with no text at all has nothing the text floor could refuse; the floor itself stands in.
  const minTextMm = sizes.length ? Math.min(...sizes) : Number.POSITIVE_INFINITY;
  return { minX, minY, widthMm, heightMm, minTextMm, body: fig.svg.slice(open.index + open[0].length, close) };
}

/**
 * 1.3.8 row 130j (owner U30 "True ratio (1:83)"; F126-3, GD-16-06, GEO-04): a scaleplan placed on a framed sheet at a
 * scale other than 1.0 (D1-c: shrunk to fit, or enlarged to the text floor) no longer has the author's ratio, so the
 * title block prints the TRUE ratio of the drawing as placed: 1:round(D / placement scale), D the denominator of the
 * figure as built. Rules:
 *  - D is the author's `sheet.titleBlock.skala` ("1:100", "1:1.000") when the figure's own scale bar agrees with it
 *    within RATIO_MATCH_REL (the bar prints to 0.01 mm); otherwise (the figure was shrunk inside its own build, f < 1,
 *    or the author's value is not the plan's) D is read from the bar itself, which is true by construction (row 72);
 *    no bar found: the author's value (brief formula). A missing `skala` is filled from the bar.
 *  - nearest whole denominator (half up), at least 1; never snapped to the ISO 5455 series (the true ratio is not one);
 *    thousands grouped with "." as the plan's own scale text ("1:1.667").
 *  - an author value that is not a ratio ("tanpa skala") is kept as written; another family: unchanged; at scale 1.0
 *    only an author ratio the bar contradicts by more than RATIO_MATCH_REL is corrected (controller ruling).
 * Null when nothing is to be printed instead of the author's value.
 */
const RATIO_MATCH_REL = 0.005;

function sheetTrueRatio(family: unknown, authorSkala: unknown, figSvg: string, p: Pick<SheetPlacement, "scale">): { printed: string; author?: string } | undefined {
  if (family !== "scaleplan") return undefined;
  const unit = Math.abs(p.scale - 1) <= 1e-9;
  const author = typeof authorSkala === "string" ? authorSkala.replace(/\s+/g, " ").trim() : "";
  const m = /^1\s*:\s*(\d{1,3}(?:\.\d{3})+|\d+)$/.exec(author);
  if (author && !m) return undefined;
  const a = m ? Number(m[1]!.replace(/\./g, "")) : undefined;
  const bar = figureBarDenominator(figSvg);
  const agrees = a !== undefined && a > 0 && (bar === null || Math.abs(bar - a) <= RATIO_MATCH_REL * a);
  // Controller ruling on 130j: at sheet scale 1.0 only an author ratio the bar contradicts (a plan shrunk inside its own
  // build) is corrected; an agreeing bar, or a missing skala, leaves the sheet byte-identical.
  if (unit && (agrees || a === undefined)) return undefined;
  const base = agrees ? a : bar;
  if (base === null || !(base > 0)) return undefined;
  const den = Math.max(1, Math.round(base / p.scale));
  return { printed: `1:${groupedInt(den, ".")}`, ...(author ? { author } : {}) };
}

/**
 * Denominator of the figure as built, read from its scale bar (decor/scaleplan.ts): bar length in mm from the first
 * `data-scale-bar` rect to the end of the last, the metres from the end tick label (decimal comma) and the unit that
 * opens the scale text under it ("m" / "km"). Null when the figure has no readable bar.
 */
function figureBarDenominator(svg: string): number | null {
  const at = (tag: string, a: string): number => {
    const v = new RegExp(`\\s${a}="([-\\d.]+)"`).exec(tag);
    return v ? Number(v[1]) : Number.NaN;
  };
  const bars = [...svg.matchAll(/<rect\b[^>]*\bdata-scale-bar="(\d+)"[^>]*>/g)].sort((x, y) => Number(x[1]) - Number(y[1]));
  if (!bars.length) return null;
  const first = bars[0]![0];
  const last = bars[bars.length - 1]![0];
  const x0 = at(first, "x");
  const x1 = at(last, "x") + at(last, "width");
  const yb = at(first, "y") + at(first, "height");
  const texts = [...svg.matchAll(/<text\b([^>]*)>([^<]*)<\/text>/g)].map((t) => ({ x: at(t[1]!, "x"), y: at(t[1]!, "y"), mid: /text-anchor="middle"/.test(t[1]!), s: t[2]!.trim() }));
  const near = (u: number, v: number) => Math.abs(u - v) <= 0.011;
  const end = texts.find((t) => t.mid && near(t.x, x1) && t.y > yb && t.y < yb + 8);
  const unit = end ? texts.find((t) => !t.mid && near(t.x, x0) && t.y > end.y && /^k?m(\s|$)/.test(t.s)) : undefined;
  if (!end || !unit) return null;
  const metres = Number(end.s.replace(",", ".")) * (unit.s.startsWith("km") ? 1000 : 1);
  const len = x1 - x0;
  return metres > 0 && len > 0 ? (metres * 1000) / len : null;
}

/**
 * Compose the framed A3/A1 sheet of a stand-alone figure: frame + zone grid, title strip and block, optional register
 * panel, and the figure placed in the remaining drawing area at s = min(fit, max(1.0, floor / smallest text)) (1.3.8 D1-c:
 * enlarged only to the text floor, never to fill). Refusals come from the
 * builders (FIGURE_OVER_CAPACITY / SCHEMA_INVALID, checkId DATUM-37-lembar): judul over 25 characters, text under the
 * sheet floor after scaling, a register that does not fit. Pure and deterministic.
 */
export function framedSheetSvg(sheet: DiagramFramedSheet, fig: StandaloneFigureSvg, input: FramedSheetInput = {}): FramedSheetResult {
  // The title block needs only the frame rectangle, which does not depend on the bottom reserve; the frame is then
  // rebuilt with the block's reserve so the drawing area stops above the strip and block.
  const bare = buildSheetFrame(sheet.size);
  const { body, ...figure } = sheetFigureOf(fig);
  // 1.3.8 row 130j (U30): `skala` given = the title block prints that value instead of the author's (true ratio).
  const compose = (skala?: string) => {
    const tb = skala === undefined ? sheet.titleBlock : { ...(sheet.titleBlock ?? {}), skala };
    const titleBlock = buildTitleBlock(bare, { titleBlock: tb, meta: input.meta, tier: input.tier });
    const frame = buildSheetFrame(sheet.size, { reserveBottomMm: titleBlock.reserveBottomMm });
    const register = sheet.register !== undefined ? buildRegisterPanel(frame, titleBlock, sheet.register) : undefined;
    const area: SheetFrame = register ? { ...frame, drawingArea: register.drawingArea } : frame;
    return { titleBlock, frame, register, area, placement: placeFigureOnSheet(area, figure) };
  };
  let c = compose();
  let ratio = sheetTrueRatio(input.family, sheet.titleBlock?.skala, fig.svg, c.placement);
  // The printed value can widen the block, which moves a register panel and so the placement: re-place until the
  // printed ratio is the one of the final placement (one extra pass in practice; the bound only stops a cycle).
  for (let pass = 0; ratio; pass++) {
    if (pass === 3) sheetRefusal(`skala benar lembar tidak stabil (${ratio.printed}); persingkat isi blok judul atau lepas panel register`);
    const next = compose(ratio.printed);
    const again = sheetTrueRatio(input.family, sheet.titleBlock?.skala, fig.svg, next.placement);
    if (again?.printed === ratio.printed) {
      c = next;
      break;
    }
    ratio = again;
  }
  const { titleBlock, frame, register, area, placement } = c;
  const scaleNotice = sheetScaleRatioNotice(input.family, placement, ratio); // F11-I (K-44); row 130j corrected text
  const W = frame.width;
  const H = frame.height;
  const svg = [
    `<?xml version="1.0" encoding="UTF-8"?>`,
    `<svg xmlns="http://www.w3.org/2000/svg" width="${fmm(W)}mm" height="${fmm(H)}mm" viewBox="0 0 ${fmm(W)} ${fmm(H)}" version="1.1" data-sheet-size="${sheet.size}">`,
    frame.svg,
    placedFigureSvg(placement, figure, body),
    ...(register ? [register.svg] : []),
    titleBlock.svg,
    `</svg>`,
  ].join("\n");
  return { svg, widthMm: W, heightMm: H, frame: area, titleBlock, ...(register ? { register } : {}), placement, notices: [...titleBlock.notices, ...(scaleNotice ? [scaleNotice] : [])] };
}

/** The SHEET_IN_DOCUMENT notice of a page (document) figure whose spec carries `sheet`; null when it carries none. */
export function documentSheetNotice(spec: Pick<StudioDiagramV1, "sheet">): SheetNotice | null {
  return sheetModeNotice(spec.sheet, "page");
}
