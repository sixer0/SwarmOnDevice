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
 *  - owner (row FX-6, C75 F119-4): the organisation short name the caller passes (the template's `org.shortName`),
 *    else the catalogue default of `org.shortName` ("GSP"), the same value the document register block prints
 *    (engine/html/base/markup.ts `registerFieldValue` "org"). Bab 07 Tabel 7.3 fixes the legal owner as the
 *    organisation (PT Gemilang Satria Perkasa), and §7.4 prints it as "GSP · <nomor>" in the register block;
 *  - sheet (row FX-6): "1/1". This input serves the stand-alone export of ONE figure, which is one sheet; the strip
 *    prints it as "LEMBAR 1 DARI 1" (Bab 07 Tabel 7.3: "3/12", register block "LEMBAR 3 DARI 12");
 *  - parentNumber (1.3.8 row 107, N-40): the document's `docNumber` when it is a non-empty string, else absent; the
 *    title block prints it as DOKUMEN INDUK when the spec gives no `induk`.
 * Pure: data in, data out.
 */
import { STUDIO_TIERS, type StudioTier } from "../../../contract/enums";
import { PARAMS_RENDER } from "../../../params/render";
import type { TitleBlockMeta } from "./title-block";

/** Catalogue default of `org.shortName` (params/render.ts P-27), "GSP". */
const ORG_SHORT_DEFAULT = String(PARAMS_RENDER.find((d) => d.key === "org.shortName")?.default ?? "GSP");
/** A stand-alone export is one sheet. */
const STANDALONE_SHEET = "1/1";

/** The title-block input of `framedSheetSvg` (FramedSheetInput: meta and tier). */
interface SheetTitleInput {
  meta: TitleBlockMeta;
  tier: StudioTier;
}

const str = (v: unknown): string | undefined => (typeof v === "string" && v.trim() !== "" ? v : undefined);
const tierOf = (v: unknown): StudioTier | undefined => ((STUDIO_TIERS as readonly unknown[]).includes(v) ? (v as StudioTier) : undefined);

/**
 * Title-block input of a framed sheet: `number` is the figure number (the stand-alone spec id), `docMeta` the document
 * metadata (any shape; only `rev`, `issueDate`, `classification`, `tier` and `docNumber` are read), `tier` the render tier when the
 * caller has one, `orgShortName` the template's `org.shortName` when the caller has the resolved template.
 */
export function sheetTitleInput(number: string, docMeta: unknown, tier?: StudioTier, orgShortName?: string): SheetTitleInput {
  const m = (docMeta !== null && typeof docMeta === "object" ? docMeta : {}) as Partial<Record<"rev" | "issueDate" | "classification" | "tier" | "docNumber", unknown>>;
  const meta: TitleBlockMeta = {
    owner: str(orgShortName)?.trim() ?? ORG_SHORT_DEFAULT,
    number,
    revision: str(m.rev),
    date: str(m.issueDate),
    classification: str(m.classification),
    sheet: STANDALONE_SHEET,
    parentNumber: str(m.docNumber),
  };
  return { meta, tier: tier ?? tierOf(m.tier) ?? "NOTA" };
}
