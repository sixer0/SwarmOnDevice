/**
 * Persiapan FigureStore untuk perakitan DOCX (S19): renderer blok DOCX bersifat
 * sinkron, sedangkan rasterisasi PNG 300 dpi lewat layanan browser (S25,
 * `rasterizeSvg`) asinkron. Perakit S20 / layanan render S51 memanggil
 * `prepareFigureStore` sekali per revisi, lalu meneruskan hasilnya sebagai
 * `ctx.figures`.
 *
 * Sumber SVG disuntikkan (`svgFor`) agar modul ini tidak mengimpor
 * chart/diagram/symbols (mencegah siklus impor dengan dispatcher D01):
 * pemanggil memetakan `chart` -> `renderChart`, `diagram` -> `buildDiagramSvg`,
 * `symbolSheet` -> `symbolSheetSvg` (beberapa lembar). Rasterisasi berurutan
 * (semafor browser = 1). Kunci = label artefak ("Gambar n.m"), lalu blockId;
 * lembar ke-n >= 2 berkunci `<kunci>#<n>`.
 */
import type { FigureStore, NormBlock, NormDocSnapshot, RenderLogEntry, ResolvedTemplate } from "../../../contract";
import { StudioEngineError } from "../../../contract/errors";
import { rasterizeSvg } from "../../browser";
import { FIGURE_PREPARE_FAILED, FIGURES_MODULE, type FigurePrepareFailure } from "./log";
import { figureStoreKeys, sheetKey } from "./figure";

/** T-15 (row 68): penanda dan tipe kegagalan figur tinggal di `./log` (dipakai juga `figure.ts`, tanpa siklus impor). */
export { FIGURE_PREPARE_FAILED, figurePrepareFailureOf, type FigurePrepareFailure } from "./log";

export interface FigureSvgSheet {
  svg: string;
  widthMm: number;
  heightMm: number;
  /**
   * Swarm 1.3.7 row 71 (spec F section 7, F5): the stand-alone figure (apparatus "figure": title band, notes, key,
   * SUMBER) drawn for the EXPORTED figure files only; HTML/DOCX keep `svg` (apparatus "page"). Absent = the exported
   * file is `svg` (charts, symbol sheets, or no figure files requested).
   */
  exportSvg?: { svg: string; widthMm: number; heightMm: number };
  /** Row 71: the stand-alone figure was refused (reason already a job error); no figure file is written for it. */
  exportRefused?: string;
}

export interface FigureStoreEntry {
  svg?: string;
  png?: Uint8Array;
  widthMm: number;
  heightMm: number;
  /** T-15: ada = figur gagal disiapkan; svg/png tidak ada. */
  failed?: FigurePrepareFailure;
  /** Row 71 (F5): stand-alone SVG of the exported figure file (preferred over `svg` by `collectFigureFiles`). */
  exportSvg?: string;
  /** Row 71 (F5): `exportSvg` rasterised at the same 300 dpi (preferred over `png` for the exported PNG file). */
  exportPng?: Uint8Array;
  /** Row 71 (F5): the stand-alone figure was refused; no figure file is written for this entry. */
  exportRefused?: string;
}

export interface PrepareFigureStoreOptions {
  /** SVG per blok figur (`chart`, `diagram`, `symbolSheet`; `image` opsional). undefined = lewati. */
  svgFor: (block: NormBlock) => FigureSvgSheet | readonly FigureSvgSheet[] | undefined | Promise<FigureSvgSheet | readonly FigureSvgSheet[] | undefined>;
  /**
   * Swarm 1.2.6 (row 68, T-15): kegagalan yang sudah ditangkap pemanggil saat `svgFor` mengembalikan undefined
   * (layanan render mencatat galat job lalu melewati figur). Ada = entri penanda FIGURE_PREPARE_FAILED, bukan lewati.
   */
  failureFor?: (block: NormBlock) => { message: string; causeCode?: string } | undefined;
  /**
   * Swarm 1.2.6 (FX-7, C19f): true = job pemanggil sendiri sudah dihentikan (aborted/timeout); galat figur saat itu
   * dilempar ulang dan menghentikan seluruh job. Keputusan dari status job, bukan dari kode galat: RENDER_TIMEOUT satu
   * operasi browser (figur lambat) tetap hanya penanda FIGURE_PREPARE_FAILED. Default: tidak pernah menghentikan.
   */
  isJobAbort?: () => boolean;
  /** Default: `rasterizeSvg` engine/browser (S25). */
  rasterize?: (svg: string, i: { widthMm: number; heightMm: number; dpi: 300; tpl?: ResolvedTemplate }) => Promise<Uint8Array>;
  /** IMPL-W4 (review 15 F4): templat dokumen; aset fon templat dipakai untuk fon tertanam raster. */
  tpl?: ResolvedTemplate;
  log: (e: RenderLogEntry) => void;
  /** Cap waktu deterministik log (meta.issueDate). */
  fixedDate?: string;
  /** Jenis blok yang dirasterisasi. Default chart, diagram, symbolSheet. */
  types?: readonly string[];
  /** Row 71 (F5): false = `exportSvg` is kept but not rasterised (only SVG figure files requested). Default true. */
  exportPng?: boolean;
}

export interface PreparedFigureStore extends FigureStore {
  /** Entri terurut kunci (untuk penulisan berkas figur S52 dan uji). */
  entries(): ReadonlyArray<readonly [string, FigureStoreEntry]>;
}

const DEFAULT_TYPES: readonly string[] = ["chart", "diagram", "symbolSheet"];

/** FigureStore dari peta siap pakai (mis. PNG yang sudah ada di penyimpanan). */
export function figureStoreFromMap(map: ReadonlyMap<string, FigureStoreEntry>): PreparedFigureStore {
  const frozen = new Map(map);
  return {
    get: (label) => frozen.get(label),
    entries: () => [...frozen.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  };
}

/**
 * Swarm 1.3.7 row WS-2 (request WS-1, C64): a framed A3/A1 sheet (services/render/standalone.ts `framedSheetSvg`) carries
 * `data-sheet-size` on its ROOT `<svg>`. Only the root tag is read; the nested figure body never decides.
 */
/** @internal test seam */
export function isFramedSheetSvg(svg: string): boolean {
  const open = /<svg\b[^>]*>/.exec(svg);
  return open !== null && /\sdata-sheet-size="/.test(open[0]);
}

function widthOf(block: NormBlock): number | undefined {
  const c = block.content as { widthMm?: unknown } | null;
  return c && typeof c.widthMm === "number" ? c.widthMm : undefined;
}

export async function prepareFigureStore(snapshot: NormDocSnapshot, opts: PrepareFigureStoreOptions): Promise<PreparedFigureStore> {
  const rasterize = opts.rasterize ?? rasterizeSvg;
  const types = opts.types ?? DEFAULT_TYPES;
  const map = new Map<string, FigureStoreEntry>();

  for (const block of snapshot.blocks) {
    if (!types.includes(block.type)) continue;
    const address = block.address ?? undefined;
    const keys = figureStoreKeys(block, snapshot.numbering);
    const key = keys[0];
    // Lebar terpasang blok menang (128/166 mm); tinggi diskalakan proporsional.
    const placedW = widthOf(block);
    let sheetsSet = 0;
    // T-15 (row 68): figur ini menjadi penanda; figur lain tetap utuh dan perakitan berlanjut.
    const markFailed = (cause: string, causeCode: string | undefined): void => {
      const message = `${FIGURES_MODULE}: figur ${key} gagal disiapkan${causeCode ? ` (${causeCode})` : ""}: ${cause}`;
      opts.log({ level: "error", message, code: FIGURE_PREPARE_FAILED, address, at: opts.fixedDate });
      for (let n = 1; n <= sheetsSet; n++) map.delete(sheetKey(key, n));
      map.set(sheetKey(key, 1), { widthMm: placedW ?? 0, heightMm: 0, failed: { code: FIGURE_PREPARE_FAILED, message, ...(causeCode ? { causeCode } : {}) } });
    };
    try {
      const got = await opts.svgFor(block);
      if (!got) {
        const f = opts.failureFor?.(block);
        if (f) markFailed(f.message, f.causeCode);
        continue;
      }
      const sheets: readonly FigureSvgSheet[] = Array.isArray(got) ? got : [got as FigureSvgSheet];
      for (let i = 0; i < sheets.length; i++) {
        const s = sheets[i];
        const widthMm = placedW ?? s.widthMm;
        const heightMm = (s.heightMm * widthMm) / s.widthMm;
        const png = await rasterize(s.svg, { widthMm, heightMm, dpi: 300, ...(opts.tpl ? { tpl: opts.tpl } : {}) });
        const entry: FigureStoreEntry = { svg: s.svg, png, widthMm, heightMm };
        // Row 71 (F5): the exported file's stand-alone SVG, rasterised at the same 300 dpi and placed width.
        if (s.exportSvg) {
          entry.exportSvg = s.exportSvg.svg;
          if (opts.exportPng !== false) {
            // Row WS-2: a framed sheet is a paper drawing (A3 420 x 297, A1 841 x 594 mm) and is rasterised at its paper
            // size, so the 2.5 / 3.5 mm sheet text floor holds in the PNG; any other figure keeps the placed page width.
            const ew = isFramedSheetSvg(s.exportSvg.svg) ? s.exportSvg.widthMm : (placedW ?? s.exportSvg.widthMm);
            const eh = (s.exportSvg.heightMm * ew) / s.exportSvg.widthMm;
            entry.exportPng = await rasterize(s.exportSvg.svg, { widthMm: ew, heightMm: eh, dpi: 300, ...(opts.tpl ? { tpl: opts.tpl } : {}) });
          }
        }
        if (s.exportRefused !== undefined) entry.exportRefused = s.exportRefused;
        map.set(sheetKey(key, i + 1), entry);
        sheetsSet = i + 1;
      }
    } catch (e) {
      const causeCode = e instanceof StudioEngineError ? e.code : undefined;
      const cause = e instanceof Error ? e.message : String(e);
      if (opts.isJobAbort?.() === true) {
        opts.log({ level: "error", message: `${FIGURES_MODULE}: figur ${key} gagal disiapkan: ${cause}`, code: causeCode, address, at: opts.fixedDate });
        throw e;
      }
      markFailed(cause, causeCode);
    }
  }
  return figureStoreFromMap(map);
}
