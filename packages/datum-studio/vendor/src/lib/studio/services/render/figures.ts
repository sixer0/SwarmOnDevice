/**
 * Perakitan figur (S51): SVG per blok figur dokumen (chart S32, diagram S30,
 * lembar simbol S31) lalu PNG 300 dpi lewat `prepareFigureStore` (S19, memakai
 * `rasterizeSvg` S25) untuk DOCX; SVG yang sama dipakai HTML dan lint render.
 *
 * Spec figur boleh merujuk artefak (`{ artifactId }`): spec dibaca dari
 * StudioArtifact (sekali per job). Diagram selalu dibangun `release:false`
 * (lint tidak menahan berkas); gerbang `labels_verified` untuk tier rilis
 * dilaporkan sebagai cek lint `P1-labels_verified`.
 */
import type {
  LintIssue,
  NormBlock,
  NormDocSnapshot,
  ResolvedTemplate,
  StudioChartV1,
  StudioDiagramV1,
  StudioTier,
  SvgResult,
  SymbolDialect,
} from "../../contract";
import { StudioEngineError } from "../../contract/errors";
import { figureGrid } from "../../engine/chart/core/guards";
import type { ChartLang } from "../../engine/chart/core/lang";
import { APPARATUS_TEXT, keyLineText, wrapperLangOf, type WrapperLang } from "../../engine/front/texts";
import { type DiagramBuildOptions } from "../../engine/diagram/build";
import { blockKeyEntries, blockKeyRow, keyRowNotice } from "../../engine/diagram/core/sheet";
import { sheetTitleInput } from "../../engine/diagram/sheet/title-input";
import { FIGURE_LABELS, FIGURE_LABEL_SPACING } from "../../engine/docx/figures/defaults";
import { buildDiagramSvgAuto } from "../../engine/diagram/elk";
import { diagramLabelsUnchecked, LABELS_UNCHECKED_TEXT } from "../../engine/lint/structure/checks-d";
import { textOf } from "../../engine/lint/structure/walk";
import { rasterizeSvg, StudioBrowserError } from "../../engine/browser";
import { prepareFigureStore, type FigureSvgSheet, type PreparedFigureStore } from "../../engine/docx/figures";
import { symbolSheetSvg, type SymbolSheetOptions } from "../../engine/symbols";
import { db } from "./db";
import { assertFigureCapacity, figureBytesIssues } from "./figure-limits";
import type { RenderJobHandle } from "./job";
import { pureChartSvg } from "./pure/chart";
import { renderVegaFigure, vegaCodeOf } from "./vega-figure";
import { documentSheetNotice, framedSheetSvg, standaloneDiagramSpec, standaloneProvenance } from "./standalone";
import { assertNumberedFigure, diagramReportName } from "../compose/blocks";

// D-156: tipe opsi lembar simbol milik mesin (IP-42a); diekspor ulang untuk pemanggil lama.
export type { SymbolSheetOptions };

export const LABELS_VERIFIED_CHECK = "P1-labels_verified";

/**
 * Swarm 1.3.3 row 60 (ST-9 item 2, owner decision U20; register 03 sections 1 and 7). A diagram whose
 * `labels_verified` is not true is not a fault: the document is a DRAFT that waits for a person. The state travels as
 *  - one lint row per such diagram: `{ checkId: "P1-labels_verified", status: "REPORT" }` at every tier (PASS when the
 *    flag is true at TERBIT/SERAH, as before; never FAIL), and
 *  - `awaitingHumanCheck`: the list of human checks still open, in the vocabulary of the mission row field
 *    `awaitingHumanCheck.checks` (one value today). Not empty = the document is a draft.
 */
export const LABELS_VERIFIED_HUMAN_CHECK = "labels_verified";
export { diagramLabelsUnchecked, LABELS_UNCHECKED_TEXT };

/**
 * The reader of the awaiting state (rows 63, 65, 66): the open human checks of a lint report's `checks` (the stored
 * `revision.lint_report.checks`, a `LintReport.checks`, or `FigureBuild.extra`). `[]` = nothing waits for a person.
 * Pure; reads only `checkId` and `status`, so it works on the JSON read back from the store.
 */
/** @internal test seam */
export function awaitingHumanCheckOf(checks: ReadonlyArray<{ checkId?: unknown; status?: unknown }> | null | undefined): string[] {
  if (!Array.isArray(checks)) return [];
  return checks.some((c) => c !== null && typeof c === "object" && c.checkId === LABELS_VERIFIED_CHECK && c.status === "REPORT") ? [LABELS_VERIFIED_HUMAN_CHECK] : [];
}

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isArtifactRef(v: unknown): v is { artifactId: string } {
  return isRecord(v) && typeof v.artifactId === "string" && !("$schema" in v);
}

/** Pembaca spec artefak dengan cache per job. */
export class ArtifactSpecReader {
  private readonly cache = new Map<string, Promise<{ kind: string; spec: unknown }>>();

  read(artifactId: string): Promise<{ kind: string; spec: unknown }> {
    let p = this.cache.get(artifactId);
    if (!p) {
      // Swarm patch (row 109, Prisma cut; store spec M07 DROP, 01_specs_studio.md §1.2 site 1):
      // the DATUM Studio store has no standalone artifacts, so an `artifactId` reference is unknown
      // (figures are read from their inline specs only).
      p = db().then(() => {
        throw new StudioEngineError("ARTIFACT_NOT_FOUND", `artifact ${artifactId} not found`, { artifactId });
      });
      this.cache.set(artifactId, p);
    }
    return p;
  }

  async chart(spec: unknown): Promise<StudioChartV1> {
    if (isArtifactRef(spec)) {
      const a = await this.read(spec.artifactId);
      if (a.kind !== "CHART") throw new StudioEngineError("REGISTRY_KIND_UNKNOWN", `artifact ${spec.artifactId} is ${a.kind}, not CHART`);
      return a.spec as StudioChartV1;
    }
    return spec as StudioChartV1;
  }

  async diagram(spec: unknown): Promise<StudioDiagramV1> {
    if (isArtifactRef(spec)) {
      const a = await this.read(spec.artifactId);
      if (a.kind !== "DIAGRAM") throw new StudioEngineError("REGISTRY_KIND_UNKNOWN", `artifact ${spec.artifactId} is ${a.kind}, not DIAGRAM`);
      return a.spec as StudioDiagramV1;
    }
    return spec as StudioDiagramV1;
  }
}

/**
 * FIX-F C6 (D-313; aturan D-288 satu aparatus, D-145/RQ-10): blok diagram yang MERUJUK artefak
 * (`{ artifactId }`) dan membawa `keyRow` dicetak halaman dengan baris KUNCI, jadi mesin diagram tidak
 * menggambar baris KEY di SVG, sama dengan spec inline yang ditandai compose (`compose/blocks.ts`).
 * Sinyal dipasang pada salinan spec saat build (bukan medan spec artefak tersimpan, IP-80); artefak
 * mandiri (R09, `render/artifact.ts`) tidak punya baris KUNCI halaman sehingga tetap menggambar KEY.
 */
export function diagramSpecForBlock(spec: StudioDiagramV1, content: Readonly<Record<string, unknown>>, lang?: WrapperLang): StudioDiagramV1 {
  if (!isArtifactRef(content.spec) || spec.keyRowOnPage === true) return spec;
  // Swarm 1.3.3 row 45 (ST-3.6, one key row form): an artefact with key rows prints them as the page row of
  // this block (same rule and text as an inline spec in compose), so the block of this build gets the row.
  // Only the in-memory block content of the job is written, never the stored artefact or revision; content
  // that cannot be written keeps the earlier behaviour (key drawn inside the SVG, same text).
  // IP-3a (C38, request row 87): the authored keyRow is read BEFORE `content.keyRow` is overwritten below.
  const authored = keyRowPlain(content.keyRow);
  const key = artifactBlockKeyRow(spec, content, lang);
  if (key) {
    if (!Object.isExtensible(content) || Object.isFrozen(content)) return spec;
    (content as Record<string, unknown>).keyRow = key;
    // Swarm 1.3.7 row 71 (request row 84, spec F 5.1): the key entries with their samples travel on the block, as
    // compose writes them for an inline spec; the HTML page reads them (`keyEntriesOf`). Never written when present.
    // IP-3a (C38): `blockKeyEntries` with the authored keyRow (C87-1: [] when the author's sentence stays the key) and
    // the document language (EN documents get EN default labels).
    const entries = blockKeyEntries(spec, { ...(authored !== undefined ? { authored } : {}), ...(lang ? { lang } : {}) });
    if (entries.length > 0 && content.keyEntries === undefined) (content as Record<string, unknown>).keyEntries = entries;
  }
  if (!content.keyRow) return spec;
  return { ...spec, keyRowOnPage: true };
}

/** Plain text of a composed key row inline without its structural label run ("KUNCI  "). */
function keyRowPlain(keyRow: unknown): string | undefined {
  if (!isRecord(keyRow)) return undefined;
  if (typeof keyRow.text === "string") return keyRow.text;
  if (!Array.isArray(keyRow.runs)) return undefined;
  const label = FIGURE_LABELS.key + FIGURE_LABEL_SPACING.keyAfter;
  const texts = keyRow.runs.map((r) => (isRecord(r) && typeof r.t === "string" ? r.t : ""));
  return (texts[0] === label ? texts.slice(1) : texts).join("");
}

/**
 * Swarm 1.3.7 IP-4 (C49, request row 97 line 74): the diagram build option `caption` of a composed document block =
 * the plain text of its caption inline, read as the document check DATUM-41 reads it (checks-a.ts `a41`:
 * `textOf(caption.inline)`), so the figure report and the document lint judge the same text. Only for the page
 * figure (its spec keeps `titleSource`); the stand-alone export prints a derived title and gets no caption.
 * `{}` when the block has no caption (DATUM-41 then does not run, as before).
 */
/** @internal test seam */
export function diagramCaptionOption(content: Readonly<Record<string, unknown>>): { caption?: string } {
  const cap = content.caption;
  if (!isRecord(cap) || !isRecord(cap.inline)) return {};
  return { caption: textOf(cap.inline as Parameters<typeof textOf>[0]) };
}

/**
 * Swarm 1.3.3 row 45 (ST-3.6): the key row of a diagram block that REFERS to an artefact. Compose cannot
 * read the artefact spec, so the rule compose applies to an inline spec (`compose/blocks.ts` `diagram()`,
 * `blockKeyRow`) is applied when the spec is read: the artefact's own rows (`legend[]` plus symbol rows)
 * are the key, in the block form compose writes (label run + one text run). Undefined when the block is
 * not an artefact reference or the artefact has no row (an authored `keyRow` then stays as written). Pure.
 */
/** @internal test seam */
export function artifactBlockKeyRow(spec: StudioDiagramV1, content: Readonly<Record<string, unknown>>, lang?: WrapperLang): { runs: { t: string }[] } | undefined {
  if (!isArtifactRef(content.spec)) return undefined;
  // IP-4 (C49): default labels of the key text in the document language (absent = ID), as compose does for inline specs.
  const key = blockKeyRow(spec, keyRowPlain(content.keyRow), lang ? { lang } : undefined);
  if (key.source !== "legend") return undefined;
  return { runs: [{ t: FIGURE_LABELS.key + FIGURE_LABEL_SPACING.keyAfter }, { t: key.text }] };
}

/**
 * Chart tunggal (templat dokumen) atau komposit (templat bawaan eksplisit
 * `COMPOSITE_CHART_TEMPLATE`). Satu sumber dengan orkestrator murni (D-155). `lang` = bahasa dokumen (label KUNCI/KEY).
 */
export function chartSvg(spec: StudioChartV1, tpl: ResolvedTemplate, lang?: ChartLang): SvgResult {
  return pureChartSvg(spec, tpl, lang);
}

function num(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const n = Number.parseFloat(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Ukuran mm SVG dari atribut akar `width/height` ber-`mm`, lalu viewBox (diasumsikan mm). */
export function svgSizeMm(svg: string, fallbackWidthMm = 128): { widthMm: number; heightMm: number } {
  const head = /<svg\b[^>]*>/i.exec(svg)?.[0] ?? "";
  const attr = (name: string): string | undefined => new RegExp(`\\s${name}\\s*=\\s*["']([^"']+)["']`, "i").exec(head)?.[1];
  const w = attr("width");
  const h = attr("height");
  if (w && h && /mm\s*$/i.test(w) && /mm\s*$/i.test(h)) {
    const wm = num(w);
    const hm = num(h);
    if (wm && hm) return { widthMm: wm, heightMm: hm };
  }
  const vb = attr("viewBox")?.trim().split(/[\s,]+/).map(Number);
  if (vb && vb.length === 4 && vb[2] > 0 && vb[3] > 0) return { widthMm: vb[2], heightMm: vb[3] };
  return { widthMm: fallbackWidthMm, heightMm: fallbackWidthMm * 0.75 };
}

/**
 * Parameter templat lembar simbol isi-pas (D-137 opsi B, IP-42): tampilan
 * milik templat, bukan medan konten (D-139). Bawaan false = lembar blok 247 mm
 * (paritas HS Garis A); true = tinggi mengikuti isi (RL Garis B `--sheet`).
 */
export const PARAM_SYMBOL_SHEET_FIT = "symbol.sheet.fit";

/**
 * Opsi lembar simbol efektif untuk satu blok: kolom dari konten, `fit` dari templat;
 * ukuran lembar TURUNAN (D-245 H1): lebar = lebar figur blok (kelas templat, compose),
 * tinggi = `grid.textBlockHeightMm` efektif. Nilai absen = bawaan registri di mesin simbol.
 */
export function symbolSheetOptions(content: Record<string, unknown>, tpl: Pick<ResolvedTemplate, "params">): {
  dialect: SymbolDialect;
  cols: number | undefined;
  widthMm: number;
  opts: SymbolSheetOptions;
} {
  const blockWidth = typeof content.widthMm === "number" && content.widthMm > 0 ? content.widthMm : undefined;
  const blockHeight = tpl.params["grid.textBlockHeightMm"];
  const opts: SymbolSheetOptions = { fit: tpl.params[PARAM_SYMBOL_SHEET_FIT] === true };
  if (blockWidth !== undefined) opts.widthMm = blockWidth;
  if (typeof blockHeight === "number" && blockHeight > 0) opts.heightMm = blockHeight;
  return {
    dialect: content.dialect as SymbolDialect,
    cols: typeof content.cols === "number" ? content.cols : undefined,
    widthMm: blockWidth ?? 128,
    opts,
  };
}

/** SVG lembar simbol (satu per halaman) beserta ukuran mm tiap lembar. */
export function symbolSheetFigures(content: Record<string, unknown>, tpl: Pick<ResolvedTemplate, "params">): FigureSvgSheet[] {
  const o = symbolSheetOptions(content, tpl);
  return symbolSheetSvg(o.dialect, o.cols, o.opts).map((svg) => ({ svg, ...svgSizeMm(svg, o.widthMm) }));
}

export interface FigureBuild {
  store: PreparedFigureStore;
  /** Laporan SVG mesin per figur (urutan blok). */
  svgs: SvgResult[];
  /** Cek tambahan (keadaan labels_verified: PASS pada tier rilis, REPORT = menunggu pemeriksa manusia). */
  extra: LintIssue[];
  /** Row 60 (ST-9): human checks still open for this build (`awaitingHumanCheckOf(extra)`); not empty = draft. */
  awaitingHumanCheck: string[];
}

const FIGURE_TYPES: readonly string[] = ["chart", "diagram", "symbolSheet"];

/** Row 56 (row 50 request): words appended to a render job error whose capacity refusal carries `details.split`. */
/** @internal test seam */
export const RENDER_SPLIT_NOTE = "Kerangka pecahan dua spec ada di details.split galat ini (sama dengan pratinjau studio_figure_preview).";

/** Row 56: the split skeleton of a capacity refusal (`details.split`, row 51), or undefined. */
function capacitySplitOf(err: unknown): unknown {
  if (!(err instanceof StudioEngineError) || !isRecord(err.details)) return undefined;
  return err.details.split ?? undefined;
}

/**
 * Swarm 1.3.7 row FX-9 (FX-6 request, C75/C78, F119-4): the template's `org.shortName` for the framed-sheet title block
 * and register strip ("GSP · <nomor>", Bab 07 §7.4). Blank or absent = undefined, so `sheetTitleInput` falls back to the
 * catalogue default, as the document register block does (`registerFieldValue("org")`). The export (`buildFigures`) and
 * the preview (`figure-preview-figure.ts`) both use it, so WS-2 byte identity holds for any template.
 */
export function templateOrgShortName(tpl: Pick<ResolvedTemplate, "params"> | undefined): string | undefined {
  const v = (tpl?.params as Record<string, unknown> | undefined)?.["org.shortName"];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

/**
 * Swarm patch (row 124b, CP-35 / C69; ID p.13, p.41, p.67 Tabel 10.4): apparatus words a diagram
 * SVG draws itself, in the document language: caption label (GAMBAR / FIGURE) and key line (ID:
 * KUNCI with edge kinds by line pattern, as the HTML key row of row 123; EN: KEY as written).
 */
export function diagramApparatusOptions(lang: WrapperLang): Pick<DiagramBuildOptions, "figureLabel" | "keyLabel" | "keyRowText" | "keyLang"> {
  const words = { figureLabel: APPARATUS_TEXT.figure[lang].toUpperCase(), keyLabel: APPARATUS_TEXT.key[lang].toUpperCase() };
  // IP-3a (C38/C87-2): an English document's automatic key prints the EN default labels; ID stays the build default.
  if (lang !== "ID") return { ...words, keyLang: "EN" };
  return { ...words, keyRowText: (row: string) => keyLineText(row, "ID") };
}

/**
 * Bangun FigureStore untuk satu revisi. Galat per figur dicatat sebagai galat
 * job (figur dilewati; renderer DOCX/HTML melaporkan figur yang hilang).
 * Swarm 1.2.6 (row 68, T-15): galat SVG dan rasterisasi satu figur dicatat sebagai galat job (job PARTIAL), dan
 * `prepareFigureStore` menyimpan penanda FIGURE_PREPARE_FAILED untuk figur itu (`failureFor`, atau galat raster yang
 * dilempar ulang): DOCX mencetak placeholder berpenanda, HTML placeholder, verifikasi UNVERIFIED.
 * FX-7 (C19f): seluruh job berhenti hanya bila job itu sendiri sudah dihentikan (`job.aborted`, batas waktu job);
 * RENDER_TIMEOUT satu operasi browser (figur lambat) hanya menjadi penanda figur itu. Jembatan render yang mati
 * (handshake gagal: LAUNCH_FAILED / SANDBOX_UNAVAILABLE) dicoba sekali per job; figur berikutnya langsung ditandai.
 */
export async function buildFigures(i: {
  snapshot: NormDocSnapshot;
  tpl: ResolvedTemplate;
  tier: StudioTier;
  job: RenderJobHandle;
  reader: ArtifactSpecReader;
  /**
   * Swarm 1.3.7 row 71 (spec F section 7, F5): the figure files the job asked for. Either true = each diagram is also
   * drawn stand-alone (apparatus "figure": title, notes, key, SUMBER) for its exported file; `png` = that SVG is also
   * rasterised. Absent = no figure files, no extra build (HTML/DOCX/PDF only).
   */
  figureFiles?: { svg: boolean; png: boolean };
  /** @internal test seam: raster in place of the render bridge (`rasterizeSvg`). */
  rasterizeSvg?: typeof rasterizeSvg;
}): Promise<FigureBuild> {
  const rasterizeWith = i.rasterizeSvg ?? rasterizeSvg;
  const exportFiles = i.figureFiles !== undefined && (i.figureFiles.svg || i.figureFiles.png);
  const svgs: SvgResult[] = [];
  const extra: LintIssue[] = [];
  const releaseTier = i.tier === "TERBIT" || i.tier === "SERAH";

  const failures = new Map<string, { message: string; causeCode?: string }>();
  // FX-7 (M3 N5): label of the figure being prepared (prepareFigureStore is sequential), named in raster job errors.
  let current = "";
  // Swarm 1.3.7 row 71 (spec F section 7, F5): the exported file of a diagram is the stand-alone figure, built with the
  // same builder as `studio_figure_preview standalone` (services/render/standalone.ts) and the same apparatus options
  // as the page figure, plus the PROVENANS part of SUMBER. The page SVG (HTML/DOCX, lint) is unchanged. A refusal of the
  // stand-alone figure (e.g. its bands do not fit) is a named job error and no figure file is written for it: the page
  // SVG is never shipped in its place, since it carries no title, key or SUMBER.
  const standaloneExport = async (spec: StudioDiagramV1, block: NormBlock, o: DiagramBuildOptions): Promise<Pick<FigureSvgSheet, "exportSvg" | "exportRefused">> => {
    try {
      const solo = standaloneDiagramSpec(spec, block);
      const provenance = standaloneProvenance(solo, block, wrapperLangOf(i.snapshot.doc.meta));
      const r = await buildDiagramSvgAuto(solo, { ...o, ...(provenance ? { provenance } : {}) });
      // Swarm 1.3.7 row WS-1 (C62, spec F 11 / F9): a spec that asks for an A3/A1 sheet is exported as the framed sheet
      // (frame, zone grid, title block, optional register) around this figure, placed unchanged. A sheet refusal
      // (judul > 25, text under the sheet floor, register overflow) takes the catch below: no file, a named job error.
      if (solo.sheet !== undefined) {
        // Row 123-D (SR-10): the title-block fallbacks come from the one shared helper the preview also uses.
        // Row FX-9 (FX-6 request): the template's org.shortName is the legal owner on the title block and strip.
        // 1.3.8 F11-I (K-44): the family travels so a scaleplan placed at a scale other than 1.0 reports SCALE_RATIO_DROPPED.
        const framed = framedSheetSvg(solo.sheet, r, { ...sheetTitleInput(solo.id, i.snapshot.doc.meta, i.tier, templateOrgShortName(i.tpl)), family: String(solo.family) });
        for (const n of framed.notices) {
          extra.push({ checkId: n.code, status: n.level === "fail" ? "FAIL" : "REPORT", detail: `diagram ${current}: ${n.message}`, address: block.address ?? undefined });
        }
        return { exportSvg: { svg: framed.svg, widthMm: framed.widthMm, heightMm: framed.heightMm } };
      }
      return { exportSvg: { svg: r.svg, widthMm: r.widthMm, heightMm: r.heightMm } };
    } catch (err) {
      const code = err instanceof StudioEngineError ? err.code : "RENDER_FAILED";
      const message = `figure ${current} stand-alone export failed: ${err instanceof Error ? err.message : String(err)}`;
      i.job.addError(code, message, undefined, err);
      return { exportRefused: message };
    }
  };
  const svgFor = async (block: NormBlock): Promise<FigureSvgSheet | readonly FigureSvgSheet[] | undefined> => {
    i.job.checkAborted("figures");
    current = block.artifactLabel ?? i.snapshot.numbering[block.blockId] ?? block.blockId;
    const c = isRecord(block.content) ? block.content : {};
    const address = block.address ?? undefined;
    try {
      if (block.type === "chart") {
        const spec = await i.reader.chart(c.spec);
        // Swarm patch (row 163b, C155): V-01..V-08 (or a DF code vegaChartFor maps) -> the Vega family (async). Same
        // limits as below first; the family then applies its input limits (C8) and capacity (FIGURE_OVER_CAPACITY).
        const vega = vegaCodeOf(spec.kind);
        if (vega !== null) {
          assertFigureCapacity("chart", spec, figureBytesIssues(block.content, "/content"));
          const r = await renderVegaFigure(spec, vega, i.tpl, wrapperLangOf(i.snapshot.doc.meta));
          svgs.push(r);
          return { svg: r.svg, widthMm: r.widthMm, heightMm: r.heightMm };
        }
        // SEC-FIX / SEC-FIX2 (D-505, D-506): batas yang sama dengan rute pratinjau (spec + byte blok) SEBELUM render, agar
        // figur tersimpan sebelum batas ada (atau rujukan artefak) tidak membekukan proses HQ. Gagal -> galat figur di job.
        assertFigureCapacity("chart", spec, figureBytesIssues(block.content, "/content"));
        const r = chartSvg(spec, i.tpl, wrapperLangOf(i.snapshot.doc.meta));
        svgs.push(r);
        return { svg: r.svg, widthMm: r.widthMm, heightMm: r.heightMm };
      }
      if (block.type === "diagram") {
        // Swarm 1.3.7 row 71 (request row 88, SF 8 / F6; C23/C24): a composed diagram without a figure number is
        // refused here (DATUM-30, BY_CONSTRUCTION_FAILED), before drawing; the catch below makes it the figure's job
        // error and FIGURE_PREPARE_FAILED marker. Only the inline spec carries the signal; the preview route does not
        // come through here, so a preview of the same block still draws.
        assertNumberedFigure(c.spec);
        const read = await i.reader.diagram(c.spec);
        // Swarm 1.3.3 row 56 (row 53 request): an artefact-reference block whose authored keyRow is superseded by the
        // artefact's legend[] gets the KEYROW_SUPERSEDED notice here (compose cannot read the artefact; an inline spec
        // got it from compose). It travels as a REPORT row of the figure lint (beside P1-labels_verified) and the job log.
        const superseded = isArtifactRef(c.spec) ? keyRowNotice(blockKeyRow(read, keyRowPlain(c.keyRow), { lang: wrapperLangOf(i.snapshot.doc.meta) })) : undefined;
        if (superseded) {
          extra.push({ checkId: superseded.code, status: "REPORT", detail: `diagram ${current}: ${superseded.message}`, address });
          i.job.log.warn(`figure ${current}: ${superseded.message}`, { code: superseded.code });
        }
        const spec = diagramSpecForBlock(read, c, wrapperLangOf(i.snapshot.doc.meta)); // IP-3a (C38): document language
        assertFigureCapacity("diagram", spec, figureBytesIssues(block.content, "/content"));
        // D-245/D-252: grid turunan kertas (lebar sah, blok teks, kisi X) dari templat efektif.
        // Row 124b (CP-35): caption label and key words drawn inside the SVG follow the document language.
        const apparatusOptions = { release: false, grid: figureGrid(i.tpl.params), ...diagramApparatusOptions(wrapperLangOf(i.snapshot.doc.meta)) };
        // IP-4 (C49): the block caption rides on the page build only, so DATUM-41 travels in the figure report.
        const r = await buildDiagramSvgAuto(spec, { ...apparatusOptions, ...diagramCaptionOption(c) });
        svgs.push(r);
        // Swarm 1.3.7 row WS-1 (C62, spec F 11, manual p.101-102): a figure inside the document gets no frame or title
        // block; the page figure ignores `sheet` and the render reports SHEET_IN_DOCUMENT (REPORT, preview class notice).
        const inDocument = documentSheetNotice(spec);
        if (inDocument) {
          extra.push({ checkId: inDocument.code, status: "REPORT", detail: `diagram ${current}: ${inDocument.message}`, address });
          i.job.log.warn(`figure ${current}: ${inDocument.message}`, { code: inDocument.code });
        }
        // Row 60 (ST-9 item 2): not true = REPORT at every tier (awaiting a person, the document is a draft), never
        // FAIL; true keeps the earlier rows (PASS at TERBIT/SERAH, nothing at NOTA).
        const unchecked = diagramLabelsUnchecked(spec);
        if (releaseTier || unchecked) {
          extra.push({
            checkId: LABELS_VERIFIED_CHECK,
            status: unchecked ? "REPORT" : "PASS",
            // Row 71 (request row 88 / row 72b): "diagram tanpa nomor" in place of the internal placeholder id.
            detail: unchecked ? `${diagramReportName(spec)}: ${LABELS_UNCHECKED_TEXT.ID} (labels_verified bukan true); dokumen berstatus draf` : undefined,
            address,
          });
        }
        if (!exportFiles) return { svg: r.svg, widthMm: r.widthMm, heightMm: r.heightMm };
        return { svg: r.svg, widthMm: r.widthMm, heightMm: r.heightMm, ...(await standaloneExport(spec, block, apparatusOptions)) };
      }
      if (block.type === "symbolSheet") {
        return symbolSheetFigures(c, i.tpl);
      }
      return undefined;
    } catch (err) {
      const code = err instanceof StudioEngineError ? err.code : "RENDER_FAILED";
      const label = block.artifactLabel ?? i.snapshot.numbering[block.blockId] ?? block.blockId;
      // Swarm 1.3.3 row 56 (row 50 request): a capacity refusal that carries the split skeleton (`details.split`, row 51)
      // keeps it at render: the message names it and the job error carries `details.split`, as the preview reply does.
      const split = code === "FIGURE_OVER_CAPACITY" ? capacitySplitOf(err) : undefined;
      i.job.addError(code, `figure ${label}${address ? ` (${address})` : ""} failed: ${err instanceof Error ? err.message : String(err)}${split ? ` ${RENDER_SPLIT_NOTE}` : ""}`, undefined, err);
      if (split) Object.assign(i.job.errors[i.job.errors.length - 1], { details: { split } });
      // Swarm 1.2.6 (row 68, T-15): remembered so `prepareFigureStore` records the FIGURE_PREPARE_FAILED marker
      // (`failureFor`) and the DOCX prints a marked placeholder for this figure instead of aborting; the job stays
      // PARTIAL through the error above.
      failures.set(block.blockId, { message: `figure ${label} failed: ${err instanceof Error ? err.message : String(err)}`, causeCode: code });
      return undefined;
    }
  };

  // T-15 (row 68): a raster failure of one figure is recorded as a job error (PARTIAL) and rethrown to the store.
  // FX-7 (C19f): after a render bridge handshake failure the remaining figures are not tried again in this job (a
  // dead bridge cost one handshake per figure); each is still a named job error and a FIGURE_PREPARE_FAILED marker.
  // Once the job itself is aborted the failure is rethrown without a figure error (the abort is reported once).
  let bridgeDown: StudioBrowserError | undefined;
  const rasterize: NonNullable<Parameters<typeof prepareFigureStore>[1]["rasterize"]> = async (svg, o) => {
    try {
      if (bridgeDown) {
        throw new StudioBrowserError(bridgeDown.reason, bridgeDown.op, `render bridge unavailable earlier in this job; figure not retried (${bridgeDown.message})`);
      }
      return await rasterizeWith(svg, o);
    } catch (err) {
      if (i.job.aborted) {
        i.job.checkAborted("figures"); // the job's own RENDER_TIMEOUT, not the late figure error
        throw err;
      }
      if (!bridgeDown && err instanceof StudioBrowserError && (err.reason === "LAUNCH_FAILED" || err.reason === "SANDBOX_UNAVAILABLE")) bridgeDown = err;
      const code = err instanceof StudioEngineError ? err.code : "RENDER_FAILED";
      i.job.addError(code, `figure ${current} raster failed: ${err instanceof Error ? err.message : String(err)}`, undefined, err);
      throw err;
    }
  };

  const store = await prepareFigureStore(i.snapshot, {
    svgFor,
    failureFor: (block) => failures.get(block.blockId),
    isJobAbort: () => i.job.aborted,
    rasterize,
    tpl: i.tpl,
    log: i.job.log.renderLog,
    fixedDate: i.snapshot.doc.meta.issueDate,
    types: FIGURE_TYPES,
    // Row 71 (F5): the stand-alone SVG is rasterised only when a PNG figure file was asked for.
    exportPng: i.figureFiles?.png === true,
  });
  return { store, svgs, extra, awaitingHumanCheck: awaitingHumanCheckOf(extra) };
}
