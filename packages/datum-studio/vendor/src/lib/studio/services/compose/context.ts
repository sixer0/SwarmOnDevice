/**
 * Konteks compose yang disimpan di snapshot norm/v2 (`snapshot.compose`) agar
 * rekonstruksi M14-M18 -> compose ulang -> sha sama (register §4.6, SC-5) dapat
 * dijalankan tanpa DB templat: kerangka, tier, dan HANYA kunci parameter yang
 * dibaca compose (`COMPOSE_PARAM_KEYS`). Medan ini tambahan (+) atas T2-54;
 * diajukan ke SR-04 lewat file_requests (tipe lokal sampai diratifikasi).
 */
import type { NormDocSnapshotV2, ParamMap, ParamValue, StudioTier, TemplateSlotDef } from "../../contract";
import { isFullWrapperTier } from "../../engine/front/texts";
import { PARAMS_BY_KEY } from "../../params";
import { uncheckedFigureCount } from "./front";
import { slotLayout } from "./structure";
import type { ComposeAssetInfo, ComposeInput, SkeletonInput } from "./types";

/** Satu-satunya kunci parameter yang dibaca compose (tingkat dokumen dan slot). */
export const COMPOSE_PARAM_KEYS = [
  "render.run.symbolGlyphs",
  "chart.output.widthMm",
  "diagram.widthMm",
  "grid.textColumnMm",
  "grid.allowedFigureWidthsMm",
  "render.table.columnProfiles",
  "chart.composite.columns",
  "chart.composite.gapMm",
  "slot.setup",
  "slot.placement",
  "slot.placeholderText",
  // RQ-8 (DF-58, RK-10): diajukan ke NORM_COMPOSE_PARAM_KEYS (contract/types/v2/norm.ts) lewat file_requests.
  "render.toc.title",
  "render.toc.note",
  "image.widthMm",
  "symbolSheet.widthMm",
  // C10 (CS-11, spike research/35 C-5): opt-in kolom manual lembar kendali; dibuang dari konteks bila absen/null/bawaan.
  "controlSheet.columns.form",
  // C27 (CV-15, research/38 K-6): unit penyusun pada blok kendali eksplisit sampul; dibuang bila absen/null/bawaan "".
  "cover.controlBlock.preparerUnit",
  // Swarm 1.3.5 row 26 (T-14): read by compose for the control sheet method statement (front.ts controlSheetFront ->
  // texts.ts templateMethodStatementText) only for a TERBIT/SERAH document with an unchecked figure; stored only then
  // (CONTROL_SHEET_TEMPLATE_KEYS), never elided at the default.
  "controlSheet.methodStatement.text",
  "controlSheet.verificationChain",
] as const;

/**
 * Swarm 1.3.5 row 26 (T-14): keys compose reads only when `templateMethodStatementText` is used, i.e. the source meta
 * tier is a full wrapper (TERBIT/SERAH, `isFullWrapperTier`) and at least one figure has unchecked labels
 * (`uncheckedFigureCount`), unless every control sheet has its own plain method statement (`authorMethodEverywhere`).
 * Kept in the stored context exactly then, even when equal to the registry default:
 * `controlSheetTemplateData` has no default fallback (absent = no layers = no text), so eliding the default would
 * recreate the D-258 refusal. Any other document keeps a byte-identical context (and snapshot sha).
 */
const CONTROL_SHEET_TEMPLATE_KEYS: ReadonlySet<string> = new Set(["controlSheet.methodStatement.text", "controlSheet.verificationChain"]);

/**
 * C-5 (research/35 §5): kunci compose opt-in yang dibuang dari konteks tersimpan bila nilainya absen, null, atau sama
 * dengan bawaan registri, agar snapshot templat lama (dan sha-nya) tidak berubah. Nilai bawaan kunci ini skalar.
 */
const ELIDED_WHEN_DEFAULT: ReadonlySet<string> = new Set(["controlSheet.columns.form", "cover.controlBlock.preparerUnit"]);

function elided(key: string, v: ParamValue): boolean {
  return ELIDED_WHEN_DEFAULT.has(key) && (v === null || v === PARAMS_BY_KEY.get(key)?.default);
}

export interface ComposeContextRecord {
  v: 1;
  skeleton: SkeletonInput;
  tier: StudioTier;
  params: Record<string, ParamValue>;
  slotParams?: Record<string, Record<string, ParamValue>>;
  assets?: Record<string, ComposeAssetInfo>;
  /** Jenis kontrak templat (DC-10); hanya ditulis bila diberikan pemanggil (sha dokumen lain tetap). */
  contractKind?: string;
}

/** Snapshot norm/v2 dengan konteks compose (+). */
export type ComposedSnapshotV2 = NormDocSnapshotV2 & { compose?: ComposeContextRecord };

/**
 * Swarm 1.3.5 BK-G1 (C19b): compose forwards every `chart.kind.<code>.*` value that differs from the registry default
 * into the chart spec (blocks.ts `kindTemplateParams`), so the stored context keeps exactly those keys, by the same
 * test (absent, null, unregistered or equal to the default = not forwarded = not stored). Sorted for determinism. No
 * shipped template sets one (research/03a T-14), so no stored context changes; such documents were refused before.
 */
function chartKindParams(params: ParamMap): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const k of Object.keys(params).filter((key) => key.startsWith("chart.kind.")).sort()) {
    const v = params[k];
    const def = PARAMS_BY_KEY.get(k);
    if (v === undefined || v === null || !def || JSON.stringify(v) === JSON.stringify(def.default)) continue;
    out[k] = v;
  }
  return out;
}

function pick(params: ParamMap, controlSheetTemplate: boolean): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const k of COMPOSE_PARAM_KEYS) {
    if (!controlSheetTemplate && CONTROL_SHEET_TEMPLATE_KEYS.has(k)) continue;
    const v = params[k];
    if (v !== undefined && !elided(k, v)) out[k] = v;
  }
  return { ...out, ...chartKindParams(params) };
}

/**
 * Swarm 1.3.5 BK-G1 (N-3): the one rule for "this slot renders a unit", shared with `composeV2` (snapshot.ts): a slot
 * with a payload, or any slot whose content mode is not INPUT (an INPUT slot without a payload is a placeholder at
 * most). A rendered control sheet without a payload reads the template method statement like any other.
 */
export function slotRendersUnit(slot: Pick<TemplateSlotDef, "slotKey" | "contentMode">, sections: Readonly<Record<string, unknown>> | undefined): boolean {
  return sections?.[slot.slotKey] !== undefined || slot.contentMode !== "INPUT";
}

function plainAuthorMethod(payload: unknown): boolean {
  const m = (payload as { methodStatement?: { text?: unknown } } | undefined)?.methodStatement;
  return typeof m?.text === "string" && m.text.trim() !== "";
}

/**
 * T-14: true when the source has at least one control sheet and every one carries a plain, non-empty author method
 * statement (`{ text }`, which `mapInline` keeps as is): then `controlSheetFront` appends the draft remark to the
 * author's text and never reads the template keys, so they are not stored (no sha churn for such documents). Any
 * other shape (runs, no statement, no control sheet payload) counts as "may read the template" and the keys are kept.
 */
function authorMethodEverywhere(sections: Readonly<Record<string, unknown>> | undefined, renderedSheets: readonly TemplateSlotDef[]): boolean {
  const sheets = Object.values(sections ?? {}).filter((p) => (p as { type?: unknown } | null)?.type === "controlSheet");
  // BK-G1 (N-3, research/05c §D): a payload count alone missed a rendered control sheet that has no payload (a MIXED
  // slot, `slotRendersUnit`); that sheet reads the template, so every rendered sheet must carry the author's text too.
  // Only a "true" of the row-26 rule can turn "false" here, i.e. only the case the D-258 guard refused changes.
  return sheets.length > 0 && sheets.every(plainAuthorMethod) && renderedSheets.every((s) => plainAuthorMethod(sections?.[s.slotKey]));
}

/** Proyeksi masukan compose ke konteks tersimpan (deterministik). */
export function composeContextOf(input: ComposeInput, tier: StudioTier): ComposeContextRecord {
  // T-14: the same condition compose applies (snapshot.ts passes src.meta.tier and uncheckedFigureCount(src.sections)
  // to controlSheetFront); recompose sees the same source, so the projection is symmetric.
  // BK-G1: the rendered control sheets are the ones composeV2 emits (same layout call, same tier, same predicate).
  const renderedSheets = () => slotLayout(input.skeleton, tier, input.source.structure).ordered.filter((s) => s.sectionType === "controlSheet" && slotRendersUnit(s, input.source.sections));
  const cst = isFullWrapperTier(input.source.meta) && uncheckedFigureCount(input.source.sections) > 0 && !authorMethodEverywhere(input.source.sections, renderedSheets());
  const ctx: ComposeContextRecord = { v: 1, skeleton: input.skeleton, tier, params: pick(input.params, cst) };
  if (input.slotParams) {
    ctx.slotParams = {};
    for (const [k, p] of Object.entries(input.slotParams)) ctx.slotParams[k] = pick(p, cst);
  }
  if (input.assets) ctx.assets = { ...input.assets };
  if (input.contractKind !== undefined) ctx.contractKind = input.contractKind;
  return ctx;
}

/** Konteks tersimpan di snapshot, atau undefined (snapshot norm/v1 / sebelum SR-08). */
export function storedComposeContext(snapshot: unknown): ComposeContextRecord | undefined {
  const c = (snapshot as ComposedSnapshotV2 | null)?.compose;
  return c && c.v === 1 && c.skeleton && typeof c.tier === "string" && c.params ? c : undefined;
}
