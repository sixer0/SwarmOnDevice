/**
 * Swarm 1.3.7 row 43 (spec F F10b, reconciliation OQ-2, owner consent U7): near-empty page DETECTION only.
 *
 * A page that ends early because the next page opens with a tall figure (whose keep chain caption -> picture -> KUNCI
 * -> SUMBER, `keepFigureChain`, cannot split) is reported with the notice `PAGE_NEAR_EMPTY` when its fill is below
 * `PAGE_FILL_MIN` of the text block. The notice names the figure and gives advice; it is a notice, never a refusal,
 * and nothing here moves content: the automatic reflow is deferred to 1.3.8 (U7).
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
