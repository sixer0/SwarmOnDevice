/**
 * Swarm 1.3.7 row 123-D (C68 SR-10): the ONE place that turns a document's metadata into the title-block input of a
 * framed A3/A1 sheet (`framedSheetSvg(sheet, fig, input)`, services/render/standalone.ts). The exported figure file
 * (services/render/figures.ts `standaloneExport`) and the figure preview (DS mcp-host/local-api/routes/
 * figure-preview-figure.ts) both call it, so the fallbacks cannot drift apart:
 *  - number: the stand-alone figure's id (the figure number);
 *  - revision, date, classification: the document's `rev`, `issueDate`, `classification` when they are non-empty
 *    strings, else absent (the title block leaves the cell blank and raises SHEET_FIELD_MISSING; never invented);
 *  - tier: the tier the caller names (the render job's tier), else the document's `tier` when it is a Studio tier,
 *    else NOTA. This is the render's own rule (services/render/pure/render.ts: `opts.tier ?? meta.tier ?? "NOTA"`), so
 *    a preview of a document gets the tier its render gets when the render is not given another tier explicitly.
 * Pure: data in, data out.
 */
import { STUDIO_TIERS, type StudioTier } from "../../../contract/enums";
import type { TitleBlockMeta } from "./title-block";

/** The title-block input of `framedSheetSvg` (FramedSheetInput: meta and tier). */
export interface SheetTitleInput {
  meta: TitleBlockMeta;
  tier: StudioTier;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v : undefined);
const tierOf = (v: unknown): StudioTier | undefined => ((STUDIO_TIERS as readonly unknown[]).includes(v) ? (v as StudioTier) : undefined);

/**
 * Title-block input of a framed sheet: `number` is the figure number (the stand-alone spec id), `docMeta` the document
 * metadata (any shape; only `rev`, `issueDate`, `classification` and `tier` are read), `tier` the render tier when the
 * caller has one.
 */
export function sheetTitleInput(number: string, docMeta: unknown, tier?: StudioTier): SheetTitleInput {
  const m = (docMeta !== null && typeof docMeta === "object" ? docMeta : {}) as Partial<Record<"rev" | "issueDate" | "classification" | "tier", unknown>>;
  const meta: TitleBlockMeta = { number, revision: str(m.rev), date: str(m.issueDate), classification: str(m.classification) };
  return { meta, tier: tier ?? tierOf(m.tier) ?? "NOTA" };
}
