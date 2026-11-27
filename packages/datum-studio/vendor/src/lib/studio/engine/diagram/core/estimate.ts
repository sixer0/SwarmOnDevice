/**
 * Perkiraan geometri tanpa menulis SVG (P9 E-19; port `estimate` +
 * `render_hint` dan cek tahap-build non-rute dari `build_svg`,
 * `datum_diagram.py:1115-1202, 1424-1435`).
 *
 * Python `estimate` memanggil `build_svg` penuh. Di Studio, tata letak milik
 * S27-S29 dan rute milik S30, sedangkan modul ini tidak boleh mengimpor
 * dispatcher D01 (01_specs.md §8.3). Karena itu fungsi layout disuntikkan
 * (`DIAGRAM_LAYOUTS[spec.family]`). Cek yang butuh rute (DATUM-32) dan keluaran
 * SVG (DATUM-29/30) tidak dijalankan di sini; daftar `checksRun` jujur.
 */
import type { LayoutFn, StudioDiagramV1 } from "../../../contract";
import { DiagramDefect } from "./defect";
import { DiagramOverCapacity } from "../../figure-capacity";
import { pyFixed, pyRound0 } from "./pyfmt";
import { colourBudgetDetail, diagramColourBudget, diagramColourSources, diagramColourValues } from "./colour"; // INT-1 (row 62 twin); row 57
import { assertBandsFit, type BandProvenance, reserveBands } from "./bands"; // Swarm 1.3.7 row 69 (U5)
// Row 123-C (SR-5): the key fallback chain and band options shared with build/svg.ts (IP-3a C41, W3F-3 C51/C53).
import { keyBandOptions, withKeyFallback } from "./key-chain";
import type { KeyEntry } from "./key";
import { Sheet } from "./sheet";
import { assertValidSpec } from "./spec";
import { baselineStepMm } from "./geometry";
import { type DiagramGrid, resolveDiagramGrid } from "./grid";
import { BASELINE_PT, DIAGRAM_ROLES, LATTICE_Y, LIMITS, STROKE_FLOOR_MM, STROKE_HAIR, STROKE_PRIMARY, pt2mm, role, snapCeil } from "./tokens";

export interface DiagramEstimate {
  widthMm: number;
  heightMm: number;
  nColour: number;
  /**
   * Nilai heks yang akan dicetak, terurut, kertas dibuang. Model emisi
   * `diagramColourValues` (colour.ts) = hitungan SVG build; DEVIASI dari model
   * token Python yang tidak lengkap (IP-39b, S84 #2).
   */
  colourValues: string[];
  nNodes: number;
  nEdges: number;
  apparatus: "page" | "figure";
  family: StudioDiagramV1["family"];
  checksRun: string[];
  /** IP-3a (C41): present only when the key fell back to text (KEY_SAMPLE_TEXT_ONLY) or, W3F-3, to the 1.3.6 key (KEY_DEFAULT_ROWS_DROPPED), as in the build report. */
  notices?: Array<{ checkId: string; status: "REPORT"; detail: string; suggest: string }>;
}

/** Ordinat pesan sequence (penjumlahan berulang seperti Python). Row 63 (F11-A 4.2 rule 3): the layout's fragment rows when present. */
export function sequenceMessageYs(sheet: Sheet, nEdges: number): number[] {
  if (sheet.messageYs) return sheet.messageYs.slice(0, nEdges);
  const ys: number[] = [];
  let y = sheet.msgY ?? sheet.top;
  // D-242: tiga baseline, sama dengan layout sequence.
  const step = sheet.msgStep ?? baselineStepMm(3, { y: LATTICE_Y });
  for (let i = 0; i < nEdges; i += 1) {
    ys.push(y);
    y += step;
  }
  return ys;
}

/** Cek token DATUM-28 (tipe >= 5,5 pt) dan DATUM-27 (garis >= lantai fotokopi). */
export function tokenFloorChecks(): ["DATUM-28", "DATUM-27"] {
  for (const rname of DIAGRAM_ROLES) {
    const size = role(rname).size;
    if (size < LIMITS.diagram_type_min_pt) {
      throw new DiagramDefect(
        `DATUM-28: peran ${rname} mencetak ${pyFixed(size, 2)} pt di bawah ambang ${pyFixed(LIMITS.diagram_type_min_pt, 1)} pt (P8)`,
        { checkId: "DATUM-28" },
      );
    }
  }
  for (const sw of [STROKE_PRIMARY, STROKE_HAIR, STROKE_PRIMARY * 3]) {
    if (sw < STROKE_FLOOR_MM - 1e-9) {
      throw new DiagramDefect(
        `DATUM-27: garis ${pyFixed(sw, 3)} mm di bawah lantai fotokopi ${pyFixed(STROKE_FLOOR_MM, 3)} mm (T rules_mm, P8)`,
        { checkId: "DATUM-27" },
      );
    }
  }
  return ["DATUM-28", "DATUM-27"];
}

/**
 * Perkirakan lebar, tinggi, dan jumlah nilai warna. `layout` = fungsi tata
 * letak keluarga spek (wajib; mis. `DIAGRAM_LAYOUTS[spec.family]`). Melempar
 * `DiagramDefect` untuk cacat yang juga dilempar Python sebelum rute.
 */
export function estimate(s: StudioDiagramV1, layout?: LayoutFn, opts: { grid?: DiagramGrid; apparatus?: EstimateApparatusWords } = {}): DiagramEstimate {
  // Swarm 1.3.7 IP-3a (C41) / W3F-3 (C51): the build's key fallback chain (text-only key, then the 1.3.6 key); since
  // row 123-C (SR-5) one shared function (core/key-chain.ts), so estimate == build by construction.
  return withKeyFallback(
    s,
    () => bandOptionsOf(s, opts),
    (keyEntries) => estimateWith(s, layout, opts, keyEntries),
    (r, notice) => ({ ...r, notices: [notice] }),
  );
}

/** Row 69 / IP-3a: the band options the estimate reserves with (core/key-chain.ts `keyBandOptions`, as the build). */
function bandOptionsOf(s: StudioDiagramV1, opts: { grid?: DiagramGrid; apparatus?: EstimateApparatusWords }, keyEntries?: readonly KeyEntry[]) {
  return keyBandOptions(s, opts.apparatus ?? {}, resolveDiagramGrid(opts.grid).maxHeightMm, keyEntries);
}

function estimateWith(
  s: StudioDiagramV1,
  layout: LayoutFn | undefined,
  opts: { grid?: DiagramGrid; apparatus?: EstimateApparatusWords },
  keyEntries?: readonly KeyEntry[],
): DiagramEstimate {
  const grid = resolveDiagramGrid(opts.grid);
  const ran = assertValidSpec(s, opts.grid ? { grid: opts.grid } : {});
  if (!layout) {
    throw new DiagramDefect(
      `estimate: fungsi tata letak keluarga '${s.family}' wajib disuntikkan (DIAGRAM_LAYOUTS, 01_specs.md §8.3)`,
      { checkId: "P2-layout" },
    );
  }
  // Swarm 1.3.7 row 69 (U5, spec F 2.3): the same band reservation as build/svg.ts, before placement, with the build's
  // default words unless the caller passes the document's (`opts.apparatus`), so preview and build measure one text.
  const bands = reserveBands(s, bandOptionsOf(s, opts, keyEntries));
  const sheet = new Sheet(Number(s.width_mm), undefined, grid.latticeXMm);
  const res = layout(s, sheet);
  if (res) sheet.applyLayout(res, s);
  ran.push(sheet.snapToLattice());

  const nEdges = (s.edges ?? []).length;
  if (s.family === "sequence") {
    const ys = sequenceMessageYs(sheet, nEdges);
    sheet.msgEnd = ys.length > 0 ? Math.max(...ys) : (sheet.msgY ?? sheet.top);
    // Row 63: with fragment rows msgEnd includes the last bottom margin, as the layout and the build (routeFor).
    if (sheet.messageYs && typeof res?.msgEnd === "number") sheet.msgEnd = Math.max(sheet.msgEnd, res.msgEnd);
    ran.push("P2-sequence-time-vertical");
  }
  ran.push(...tokenFloorChecks());

  // Row 69: the foot is the reserved bands (title, notes, key, source; the caption/SUMBER wrap rows that the 1.3.6
  // estimate missed are in them), then row 40's drop of the foot below zone frames, lifelines, lanes and pools.
  sheet.foot = bands.topMm + bands.footMm;
  const H0 = sheet.height();
  const gfit = s.family === "graph" ? graphFitMm(s, sheet) : undefined; // W3F-4 (C57, F102-1): the build's D-290 sheet
  const H = gfit
    ? gfit.contentBottom + sheet.foot + gfit.pad
    : H0 + (sheet.foot > 0 ? footDropMm(H0 - LATTICE_Y * 2 - sheet.foot, footBottoms(s, sheet, res)) : 0);
  assertBandsFit(bands, H - bands.topMm - bands.footMm, { maxHeightMm: grid.maxHeightMm, family: String(s.family) }); // row 69: as the build
  if (H > grid.maxHeightMm + 1e-6) {
    // Swarm patch (row 158, U24 B): over-capacity refusal with the measured height and the limit.
    throw new DiagramOverCapacity(`DATUM-33: tinggi gambar ${pyFixed(H, 2)} mm melewati blok teks ${pyFixed(grid.maxHeightMm, 1)} mm (P8)`, {
      checkId: "DATUM-33",
      family: String(s.family),
      quantity: "tinggi gambar",
      unit: "mm",
      limit: Math.round(grid.maxHeightMm * 10) / 10,
      measured: Math.round(H * 100) / 100,
      suggestion: `kurangi simpul/pesan per gambar atau pecah menjadi 2 diagram (${(s.nodes ?? []).length} simpul, ${nEdges} konektor dalam gambar ini)`,
    });
  }
  ran.push("DATUM-33");

  const colourValues = diagramColourValues(s, sheet);
  const budget = diagramColourBudget(s, sheet); // Swarm 1.3.3 row 57 (ST-6): twin of the build count
  if (budget.count > LIMITS.max_colour_values) {
    throw new DiagramDefect(
      // Swarm 1.2.6 INT-1 (twin of build/svg.ts row 62, T-06): name each counted value, its sources and the remainder.
      `DATUM-25: ${budget.count} nilai warna dalam satu gambar, maksimum ${LIMITS.max_colour_values} (temuan E-16: plafon ini nyata) (P5/P8); ${colourBudgetDetail(budget, diagramColourSources(s, sheet), LIMITS.max_colour_values)}`,
      { checkId: "DATUM-25" },
    );
  }
  ran.push("DATUM-25");

  return {
    widthMm: sheet.widthMm,
    heightMm: H,
    nColour: colourValues.length,
    colourValues,
    nNodes: sheet.nodes.size,
    nEdges,
    apparatus: s.apparatus ?? "page",
    family: s.family,
    checksRun: ran,
  };
}

/**
 * Swarm 1.3.7 row 69: the words the build prints in the apparatus (build options of the same names). Absent = the
 * build defaults (`BAND_DEFAULT_LABELS`). Row 57's `noteLineCount` is replaced by the notes band (`noteBandLines`).
 */
interface EstimateApparatusWords {
  figureLabel?: string;
  keyLabel?: string;
  noteLabel?: string;
  keyRowText?: (row: string) => string;
  provenance?: BandProvenance;
  /** IP-3a (C38): language of the automatic key's default labels (build option `keyLang`). */
  keyLang?: "ID" | "EN";
}

/** W3F-4: build/svg.ts `ESTIMATE_SHEET_PAD_BASELINES` (D-290; core does not import build). */
const ESTIMATE_SHEET_PAD_BASELINES = 1;

/**
 * Swarm 1.3.7 W3F-4 (decision C57, finding F102-1): the graph sheet of build/svg.ts `graphFit` (D-290: the sheet fits the
 * bounding box of its content plus one fixed pad row, instead of `Sheet.height`'s top margin and two rows below). The
 * 1.3.6 estimate used `Sheet.height` for every family, so a graph ran two lattice rows (9.53 mm) above the build: at the
 * 247 mm limit it refused figures the build prints (the C53 10-row figure: 252.41 against 242.89). Same box as the build
 * without the router: nodes and nominal zone frames. Connector points and edge-label bands need the routes and are not
 * mirrored, so a label or detour drawn outside the node box makes the build taller than this estimate (spec F 14.2:
 * estimate <= build). A graph's foot never drops (`footDropMm`): its zone frames are inside the box.
 */
function graphFitMm(s: StudioDiagramV1, sheet: Sheet): { contentBottom: number; pad: number } {
  const pad = LATTICE_Y * ESTIMATE_SHEET_PAD_BASELINES;
  const ys: number[] = [];
  for (const nd of sheet.nodes.values()) ys.push(nd.y, nd.y + nd.h);
  for (const z of s.zones ?? []) {
    const ms = (z.members ?? []).map((m) => sheet.nodes.get(m)).filter((m) => m !== undefined);
    if (ms.length) ys.push(Math.min(...ms.map((m) => m.y)) - LATTICE_Y * 2, Math.max(...ms.map((m) => m.y + m.h)) + LATTICE_Y * 2);
  }
  const minY = ys.length ? Math.min(...ys) : sheet.top;
  const maxY = ys.length ? Math.max(...ys) : sheet.top;
  const dy = Math.floor((minY - pad) / LATTICE_Y + 1e-9) * LATTICE_Y;
  return { contentBottom: snapCeil(maxY - dy - 1e-9, LATTICE_Y), pad };
}

/** Row 57: build/svg.ts `FOOT_ROW_RISE_EM` (row 40). */
const FOOT_ROW_RISE_EM = 0.75;

/** Row 57: build/svg.ts `footDropMm` (row 40): whole lattice rows that put the first foot row below every bottom. */
function footDropMm(contentBottom: number, bottoms: readonly number[]): number {
  if (!bottoms.length) return 0;
  const over = Math.max(...bottoms) + FOOT_ROW_RISE_EM * pt2mm(role("table_header").size) - (contentBottom + LATTICE_Y);
  return over > 1e-6 ? Math.ceil(over / LATTICE_Y - 1e-9) * LATTICE_Y : 0;
}

/**
 * Row 57: the lower edges build/svg.ts passes to `footDropMm` that exist without routing: zone frames (members' box plus
 * the Garis A pad of two rows; a pad that `zonePads` caps lies above a node, hence above the content bottom, and cannot
 * move the foot), the lifeline end, lanes and the swimlane frame with its pools. Connector points and edge-label bands
 * need the router and are not mirrored: a connector or label drawn below the lowest node makes the build taller.
 */
function footBottoms(s: StudioDiagramV1, sheet: Sheet, res: unknown): number[] {
  const contentBottom = sheet.height() - LATTICE_Y * 2 - sheet.foot;
  const areaBoxes = res && typeof res === "object" ? ((res as { zones?: Record<string, { y: number; h: number }> }).zones ?? {}) : {};
  const zones = (s.zones ?? []).flatMap((z) => {
    if (s.family === "relmatrix") return []; // 1.3.8 F11-I: clusters are decor, as build/svg.ts `decorDrawsZones`
    // 1.3.8 F11-I: a scaleplan `area_m` zone is an area (layout box), as build/svg.ts `isAreaZone` counts it.
    if (s.family === "scaleplan" && Array.isArray((z as { area_m?: unknown }).area_m)) {
      const b = areaBoxes[String(z.id)];
      return b ? [b.y + b.h] : [];
    }
    const members = (z.members ?? []).map((m) => sheet.nodes.get(m)).filter((m) => m !== undefined);
    return members.length ? [Math.max(...members.map((m) => m.y + m.h)) + LATTICE_Y * 2] : [];
  });
  type Frame = { orientation: string; bottom: number; pools?: Array<{ hi: number }> };
  const frame = s.family === "swimlane" && res && typeof res === "object" ? (res as { frame?: Frame }).frame : undefined;
  return [
    ...zones,
    ...(sheet.lifelines.length ? [contentBottom + LATTICE_Y] : []),
    ...sheet.lanes.map((lane) => lane.y + lane.h),
    ...(frame ? [frame.bottom, ...(frame.orientation === "horizontal" ? (frame.pools ?? []).map((p) => p.hi) : [])] : []),
  ];
}

/** P6: piksel PNG 300 dpi dari lebar/tinggi mm (`render_hint`). */
export function renderHint(rep: { widthMm: number; heightMm: number }): {
  dpi: 300;
  widthPx: number;
  heightPx: number;
  note: string;
} {
  const dpi = 300;
  const px = (mm: number): number => pyRound0((mm / 25.4) * dpi);
  return {
    dpi,
    widthPx: px(rep.widthMm),
    heightPx: px(rep.heightMm),
    note: `PNG dihasilkan datum_render.py (DHS-RB-05); helper .docx melepas spasi baris ${BASELINE_PT} pt (P6)`,
  };
}
