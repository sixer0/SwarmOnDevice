/**
 * Swarm 1.3.7 row 43 (spec F F10b, reconciliation OQ-2, owner consent U7): near-empty page DETECTION only.
 *
 * A page that ends early because the next page opens with a tall figure (whose keep chain caption -> picture -> KUNCI
 * -> SUMBER, `keepFigureChain`, cannot split) is reported with the notice `PAGE_NEAR_EMPTY` when its fill is below
 * `PAGE_FILL_MIN` of the text block. The notice names the figure and gives advice; it is a notice, never a refusal,
 * and nothing here moves content: the automatic reflow is 1.3.8 (U7; row 77b, `PAGE_REFLOWED` below).
 *
 * Page geometry is input, not computed here: the DOCX engine has no layout. Row 43b: the pages are measured from the
 * printed PDF and the same job's HTML (services/render/pdf-page-fill.ts `pdfPageFills`); the render path calls
 * `notePageFill` after the PDF print (services/render/pure/render.ts) and the studio_render wrapper reports the
 * notices in its reply (src/mcp-host/verify/render-wrapper.ts).
 */
import type { RenderContext } from "../../../contract";
import type { WrapperLang } from "../../front/texts";
import { FIGURES_MODULE } from "./log";

/** @internal test seam */
export const PAGE_NEAR_EMPTY = "PAGE_NEAR_EMPTY" as const;

/** Fill of the text block (0..1) under which a page before a figure page is reported (SF 12.2). */
/** @internal test seam */
export const PAGE_FILL_MIN = 0.5;

/** One laid-out page: its fill of the text block, and the figure that opens the NEXT page, if any. */
export interface PageFill {
  /** 1-based page number. */
  page: number;
  /** Used height of the text block divided by its height, 0..1. */
  fill: number;
  /** The figure whose caption begins the following page. */
  nextFigure?: { label: string; address?: string };
}

export interface PageNearEmptyNotice {
  code: typeof PAGE_NEAR_EMPTY;
  severity: "notice";
  page: number;
  fill: number;
  figure: string;
  address?: string;
  message: string;
}

const ADVICE: Readonly<Record<WrapperLang, string>> = {
  ID: "pindahkan gambar setelah paragraf berikutnya atau pakai lebar teks 128 mm",
  EN: "move the figure after the next paragraph or use the 128 mm text width",
};

/**
 * Pages below `PAGE_FILL_MIN` that are followed by a figure page. The last page, pages followed by text, and pages
 * with an invalid fill are not reported (a short closing page or a chapter end is not a layout fault).
 */
export function pageNearEmptyNotices(pages: readonly PageFill[], lang: WrapperLang = "ID"): PageNearEmptyNotice[] {
  return pages.flatMap((p) => {
    if (!p.nextFigure || !Number.isFinite(p.fill) || p.fill < 0 || p.fill >= PAGE_FILL_MIN) return [];
    const pct = Math.round(p.fill * 100);
    const message =
      lang === "ID"
        ? `halaman ${p.page} terisi ${pct}% (< ${PAGE_FILL_MIN * 100}%) sebelum ${p.nextFigure.label}: ${ADVICE.ID}`
        : `page ${p.page} is ${pct}% full (< ${PAGE_FILL_MIN * 100}%) before ${p.nextFigure.label}: ${ADVICE.EN}`;
    return [{ code: PAGE_NEAR_EMPTY, severity: "notice" as const, page: p.page, fill: p.fill, figure: p.nextFigure.label, address: p.nextFigure.address, message }];
  });
}

/** Writes the notices to the render log at level `warn` (a notice: the render goes on, nothing is refused). */
export function logPageNearEmpty(ctx: Pick<RenderContext, "log" | "fixedDate">, notices: readonly PageNearEmptyNotice[]): void {
  for (const n of notices) {
    ctx.log({ level: "warn", message: `${FIGURES_MODULE}: ${n.message}`, code: PAGE_NEAR_EMPTY, address: n.address, at: ctx.fixedDate });
  }
}

/**
 * Swarm 1.3.8 row 77b (H138-07, U7 OQ-2; spec DIAG 5.2, register N-41): the notice for a figure the render moved
 * forward past k body paragraphs to fill a near-empty page (services/render/page-reflow.ts plans the move;
 * services/render/pure/render.ts reprints and keeps the move only when the new print passes). A notice, never a refusal;
 * the stored Studio document is unchanged.
 * @internal test seam
 */
export const PAGE_REFLOWED = "PAGE_REFLOWED" as const;

/** One kept move: the page now before the figure, its new fill, the figure and how many paragraphs it moved past. */
export interface PageReflowedMove {
  page: number;
  fill: number;
  figure: string;
  address?: string;
  k: number;
}

interface PageReflowedNotice extends PageReflowedMove {
  code: typeof PAGE_REFLOWED;
  severity: "notice";
  message: string;
}

/** `docx`: the render also produced DOCX (re-assembled in the same order; Word may still paginate differently). */
export function pageReflowedNotices(moves: readonly PageReflowedMove[], lang: WrapperLang = "ID", docx = false): PageReflowedNotice[] {
  return moves.map((m) => {
    const pct = Math.round(m.fill * 100);
    const message =
      lang === "ID"
        ? `halaman ${m.page}: ${m.figure} dipindah setelah ${m.k} paragraf agar halaman terisi ${pct}%; urutan di dokumen Studio tidak berubah` +
          (docx ? "; DOCX memakai urutan yang sama, halaman Word dapat berbeda" : "")
        : `page ${m.page}: ${m.figure} moved after ${m.k} paragraph(s) so the page is ${pct}% full; the order in the Studio document is unchanged` +
          (docx ? "; the DOCX uses the same order, Word may paginate differently" : "");
    return { code: PAGE_REFLOWED, severity: "notice" as const, ...m, message };
  });
}

/** Writes the PAGE_REFLOWED notices to the render log at `warn`, as `logPageNearEmpty` does. */
export function logPageReflowed(ctx: Pick<RenderContext, "log" | "fixedDate">, notices: readonly PageReflowedNotice[]): void {
  for (const n of notices) {
    ctx.log({ level: "warn", message: `${FIGURES_MODULE}: ${n.message}`, code: PAGE_REFLOWED, address: n.address, at: ctx.fixedDate });
  }
}
