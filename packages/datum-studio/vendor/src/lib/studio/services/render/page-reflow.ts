/**
 * Swarm 1.3.8 row 77a (H138-07, owner consent U7 OQ-2; spec DIAG section 5): near-empty page reflow PLANNER.
 *
 * Pure functions, no rendering side effects. Row 77b wires them into services/render/pure/render.ts (second print,
 * accept or revert, DOCX re-assembly); this file only plans and reorders a copy.
 *
 * - `planPageReflow(fills, layout, blocks)`: for each page under `PAGE_FILL_MIN` that is followed by a figure page
 *   (`PageFill.nextFigure`, from pdf-page-fill.ts `pdfPageFills`), move that figure (one block: its keep chain caption,
 *   picture, KUNCI, SUMBER renders as one unit) forward past the largest k (1..`PAGE_REFLOW_MAX_BLOCKS`) body
 *   paragraphs directly after it in the same section whose measured heights fit the gap less one baseline. The move
 *   stops before anything that is not a plain body paragraph (heading, list, table, other figure, spacer, page break,
 *   section/chapter boundary, end of unit), so figure and table numbering never changes. A figure with k = 0 is not
 *   planned.
 * - `applyPageReflow(snapshot, plan)`: a reordered COPY of the snapshot. The figure and its k paragraphs swap ordinals
 *   (the same ordinal set, so ordinals stay unique integers); addresses, blockIds, numbering and every other field are
 *   unchanged. The input snapshot is never mutated, and the stored document is never touched.
 *
 * Height source (row 77a spike, recorded in implementation/77a_page_reflow_plan.md): Chromium `measureLayout(html)`
 * (V/engine/browser/index.ts, script V/engine/browser/measure.ts step 3) lists every block with a direct text node as
 * kind "text" with `address` taken from the nearest `data-address` ancestor, and the HTML block renderer puts
 * `data-address` on every addressed paragraph (V/engine/html/blocks/common.ts `el`). A paragraph whose text sits only
 * inside inline runs has no "text" element of its own; the `estimateMm` option is the seam for a textfit estimate, and
 * without it such a paragraph stops the move (it cannot be shown to fit). Accept or revert in row 77b checks the real
 * print, so the height only has to be a fair estimate.
 */
import type { LayoutMetrics, NormBlock, NormDocSnapshot } from "../../contract";
import { FIGURE_BLOCK_TYPES } from "../../contract/enums";
import { LATTICE_Y, LIMITS } from "../../engine/diagram/core/tokens";
import { PAGE_FILL_MIN, type PageFill } from "../../engine/docx/figures/page-fill";

/**
 * Most body paragraphs one figure may move past (spec DIAG 5.2 limit 2; register K-20).
 * @internal test seam (row 77b imports it)
 */
export const PAGE_REFLOW_MAX_BLOCKS = 8;

/**
 * One planned move: the figure at `figureAddress` is placed after the paragraph at `afterAddress`, the k-th paragraph
 * after it. `page` is the near-empty page of the first print; `predictedFill` is its fill if the moved paragraphs
 * land there (an estimate; the second print decides).
 * @internal test seam (row 77b imports it)
 */
export interface PageReflowStep {
  figureAddress: string;
  afterAddress: string;
  k: number;
  page: number;
  figure: string;
  fill: number;
  predictedFill: number;
}

/**
 * The block fields the planner reads (a `NormBlock` satisfies it).
 * @internal test seam (row 77b imports it)
 */
export type PageReflowBlock = Pick<NormBlock, "blockId" | "address" | "unitKey" | "type" | "ordinal" | "content"> & {
  artifactLabel?: string;
};

/**
 * Planner options. Defaults: the 247 mm text block and the 13.5 pt baseline (4.7625 mm) of the house grid.
 * @internal test seam (row 77b imports it)
 */
export interface PageReflowOptions {
  textBlockMm?: number;
  baselineMm?: number;
  maxBlocks?: number;
  /** Fallback height (mm) of a paragraph that has no measured "text" element; undefined = unknown (stops the move). */
  estimateMm?: (block: PageReflowBlock) => number | undefined;
}

/** Paragraph roles that read as headings or front matter: the move stops before them. */
const HEADING_ROLES: ReadonlySet<string> = new Set(["subheading", "kicker", "pageTitle", "blockHeading", "title", "standfirst"]);
const FIGURE_TYPES: ReadonlySet<string> = new Set<string>(FIGURE_BLOCK_TYPES);
/** Element kinds that are not a block's own box. */
const NOT_A_BLOCK: ReadonlySet<string> = new Set(["page", "document", "overflow", "clip"]);

const norm = (s: string) => s.replace(/\s+/g, " ").trim().toUpperCase();

function movable(b: PageReflowBlock): boolean {
  if (b.type !== "paragraph" || b.address === null) return false;
  const c = (b.content ?? {}) as { role?: unknown; format?: { pageBreakBefore?: unknown } };
  if (typeof c.role === "string" && HEADING_ROLES.has(c.role)) return false;
  return c.format?.pageBreakBefore !== true;
}

/** Blocks of one unit after `from` in render order (ordinal, then blockId, as assembleBody sorts). */
function following<T extends PageReflowBlock>(blocks: readonly T[], from: PageReflowBlock): T[] {
  return blocks
    .filter((b) => b.unitKey === from.unitKey && b.ordinal > from.ordinal)
    .sort((a, b) => a.ordinal - b.ordinal || (a.blockId < b.blockId ? -1 : a.blockId > b.blockId ? 1 : 0));
}

interface Extent {
  top: number;
  bottom: number;
  page?: number;
}

/** Vertical extent per address over the block's own elements (text, figure, table, image, svgText). */
function extents(layout: Pick<LayoutMetrics, "elements"> | null | undefined): Map<string, Extent> {
  const out = new Map<string, Extent>();
  for (const e of layout?.elements ?? []) {
    if (!e.address || NOT_A_BLOCK.has(e.kind)) continue;
    if (!Number.isFinite(e.yMm) || !Number.isFinite(e.heightMm) || e.heightMm < 0) continue;
    const cur = out.get(e.address);
    if (!cur) out.set(e.address, { top: e.yMm, bottom: e.yMm + e.heightMm, page: e.page });
    else if (cur.page === e.page) {
      cur.top = Math.min(cur.top, e.yMm);
      cur.bottom = Math.max(cur.bottom, e.yMm + e.heightMm);
    }
  }
  return out;
}

/**
 * Height a paragraph takes in the flow: from its top to the top of the next block when both are measured on the same
 * page (this includes paragraph spacing), never less than its own box; else its own box; else the estimate.
 */
function heightOf(b: PageReflowBlock, next: PageReflowBlock | undefined, ext: Map<string, Extent>, opts: PageReflowOptions): number | undefined {
  const own = b.address ? ext.get(b.address) : undefined;
  if (!own) {
    const est = opts.estimateMm?.(b);
    return est !== undefined && Number.isFinite(est) && est > 0 ? est : undefined;
  }
  const box = own.bottom - own.top;
  const nx = next?.address ? ext.get(next.address) : undefined;
  if (nx && nx.page === own.page && nx.top >= own.top) return Math.max(box, nx.top - own.top);
  return box;
}

function findFigure(blocks: readonly PageReflowBlock[], next: NonNullable<PageFill["nextFigure"]>): PageReflowBlock | undefined {
  const figs = blocks.filter((b) => FIGURE_TYPES.has(b.type) && b.address !== null);
  if (next.address) return figs.find((b) => b.address === next.address);
  const label = norm(next.label);
  const hits = figs.filter((b) => b.artifactLabel !== undefined && norm(b.artifactLabel) === label);
  return hits.length === 1 ? hits[0] : undefined;
}

/**
 * The reflow plan for one first print: one step per near-empty page whose figure can move past at least one paragraph.
 * Pure: the same fills, layout and blocks give the same plan (sorted by page). An empty plan means "do not reprint".
 * @internal test seam (row 77b imports it)
 */
export function planPageReflow(
  fills: readonly PageFill[] | null | undefined,
  layout: Pick<LayoutMetrics, "elements"> | null | undefined,
  blocks: readonly PageReflowBlock[],
  opts: PageReflowOptions = {},
): PageReflowStep[] {
  const textBlockMm = opts.textBlockMm ?? LIMITS.text_block_max_mm;
  const baselineMm = opts.baselineMm ?? LATTICE_Y;
  const maxBlocks = Math.max(0, Math.min(Math.trunc(opts.maxBlocks ?? PAGE_REFLOW_MAX_BLOCKS), PAGE_REFLOW_MAX_BLOCKS));
  if (!fills || !(textBlockMm > 0) || maxBlocks === 0) return [];
  const ext = extents(layout);
  const used = new Set<string>();
  const plan: PageReflowStep[] = [];
  for (const p of [...fills].sort((a, b) => a.page - b.page)) {
    if (!p.nextFigure || !Number.isFinite(p.fill) || p.fill < 0 || p.fill >= PAGE_FILL_MIN) continue;
    const fig = findFigure(blocks, p.nextFigure);
    if (!fig || fig.address === null || used.has(fig.address)) continue;
    const gap = (1 - p.fill) * textBlockMm - baselineMm;
    if (!(gap > 0)) continue;
    const after = following(blocks, fig);
    let sum = 0;
    let k = 0;
    for (let i = 0; i < after.length && k < maxBlocks; i++) {
      const b = after[i];
      if (!movable(b)) break;
      const h = heightOf(b, after[i + 1], ext, opts);
      if (h === undefined || sum + h > gap + 1e-9) break;
      sum += h;
      k += 1;
    }
    if (k === 0) continue;
    used.add(fig.address);
    plan.push({
      figureAddress: fig.address,
      afterAddress: after[k - 1].address as string,
      k,
      page: p.page,
      figure: p.nextFigure.label,
      fill: p.fill,
      predictedFill: Math.min(1, p.fill + sum / textBlockMm),
    });
  }
  return plan;
}

/**
 * A copy of the snapshot with every planned figure placed after its k paragraphs. A step that no longer matches the
 * snapshot (figure missing, fewer than k movable paragraphs, `afterAddress` not the k-th) is skipped. The input is
 * not mutated; blocks are copied, and the moved run also swaps array slots so array order and ordinals agree.
 * @internal test seam (row 77b imports it)
 */
export function applyPageReflow<S extends Pick<NormDocSnapshot, "blocks">>(snapshot: S, plan: readonly PageReflowStep[]): S {
  const blocks = snapshot.blocks.map((b) => ({ ...b }));
  for (const step of plan) {
    const fig = blocks.find((b) => b.address === step.figureAddress && FIGURE_TYPES.has(b.type));
    if (!fig || !Number.isInteger(step.k) || step.k < 1) continue;
    const run = following(blocks, fig).slice(0, step.k);
    if (run.length !== step.k || !run.every(movable) || run[step.k - 1].address !== step.afterAddress) continue;
    const old = [fig, ...run];
    const ords = old.map((b) => b.ordinal);
    const slots = old.map((b) => blocks.indexOf(b)).sort((a, b) => a - b);
    const moved = [...run, fig];
    moved.forEach((b, i) => {
      b.ordinal = ords[i];
      blocks[slots[i]] = b;
    });
  }
  return { ...snapshot, blocks };
}
