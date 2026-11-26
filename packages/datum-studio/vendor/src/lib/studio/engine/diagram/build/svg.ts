/**
 * Rakitan SVG diagram (S30): port `build_svg` (`HS/datum_diagram.py`
 * :1115-1360) dan `_label_pos`/`_mid_label` (:1375-1407) di atas primitif
 * core S26 (Sheet, nodeSvg, edgePathSvg, hopSvg, edgeLabelSvg, diagramDefs,
 * svgText, lineSvg, diagramColourValues, tokenFloorChecks).
 *
 * Urutan elemen = Python: deklarasi, root mm, komentar generator, komentar
 * apparatus (page), defs, kertas, lajur, garis kehidupan, zona, semua jalur
 * konektor, busur lompatan, pita knockout + label tepi, simpul, kaki apparatus
 * (caption/KEY/SUMBER). Atribut `data-mark` (node/link) ditambahkan core
 * setelah atribut Python. Deterministik: tanpa jam, acak, atau I/O.
 */
import type { DiagramFamily, LayoutFn, LintIssue, RoutedEdge, StudioDiagramV1, SvgResult } from "../../../contract";
import {
  APPARATUS_REQUIRED_COMMENT,
  captionSvg,
  checksRunOf,
  nodeSymbolId,
  DASH_PATTERNS,
  DiagramDefect,
  diagramDefs,
  snapCeil,
  EDGE_KINDS,
  edgeLabelSvg,
  edgePathSvg,
  escText,
  estTextMm,
  generatorComment,
  hopSvg,
  LATTICE_Y,
  LIMITS,
  lineSvg,
  nodeSvg,
  paperRectSvg,
  polylineD,
  pt2mm,
  pyFixed,
  pyInt,
  pyNum,
  role,
  Sheet,
  STROKE_HAIR,
  STROKE_PRIMARY,
  pyStr,
  svgColourValues,
  svgText,
  svgTextLines,
  tokenFloorChecks,
  TRACK,
  colourOf,
  MARKS,
  MARK_COLOUR_TOKENS,
  type DiagramGrid,
  resolveDiagramGrid,
  type SheetNode,
  type ValidateSpecOptions,
} from "../core";
import { diagramFitActive, diagramFitNote, diagramFitRoute } from "../fit/state";
// Swarm 1.3.7 row 69 (U5): bands reserved before placement; caption/SUMBER wrap (footwrap.ts rule) and note rows live there.
import {
  assertBandsClear,
  assertBandsFit,
  type BandEscape,
  type BandOptions,
  figureSourceText,
  type FigureBands,
  keyLayoutNote,
  noteBandLines,
  reserveBands,
} from "../core/bands";
// Row 123-C (SR-5): the key fallback chain (IP-3a C41, W3F-3 C51/C53) and band options shared with core/estimate.ts.
import { keyBandOptions, withKeyFallback } from "../core/key-chain";
import type { KeyEntry } from "../core/key";
import { routeSequenceMessages, type SequenceLayout } from "../layout-b";
import { sequenceLabelSpot } from "../layout-b/sequence"; // row 130h (F126-1/2)
import { flowDirectionOf, flowSerialisedNote } from "../layout-a/flow";
import { tierLabelSvgs, tierNumberingNote, type TierLabelLayoutExtras } from "../layout-a/layered"; // row 69: 98b notice
import { autoFitDiagram, type DiagramGeometryIssue } from "./autofit";
import type { EdgeLabelPlan } from "../fit/labels";
import { fitEdgeLabels, noteRows, planBands, shiftPlan, zoneClearOn, zoneGeom } from "./fitlabels";
import { placeDiagram, type Placement } from "./place";
import { familyDecorSvg, familyNodeSvg, familyRoute } from "./family-decor"; // 1.3.8 row 54a (F11, K-27): the three hooks
import { poolFlowCrossesNotes, type SwimFrame, type SwimPool } from "../layout-b/swimlane";
import { reorderPlaced } from "./order";
import { capacityRetry, isCapacityReject, withAction } from "./capacity";
import { crossingHops, routePlaced, routeStyleOfPath, type HoppedEdge } from "./route";
import { canonicalSymbolId } from "../../symbols";
// Swarm 1.3.7 row 96 (F3): key samples in the key band.
import { BAND_DEFAULT_LABELS, type KeyCell, KEY_SAMPLE_GAP_MM, KEY_SAMPLE_MM } from "../core/bands";
import { escAttr, FACES, hatchLinesSvg } from "../core";
import type { KeySample } from "../core/key";
import { KEY_SAMPLE_LINE_RISE_MM, keySamplePaint } from "../core/key-sample"; // row 123-C (SR-4): the one sample paint
import { colourBudgetDetail, diagramColourSources, svgColourBudget } from "../core/colour"; // row 62 (T-06); 1.3.3 row 57 (ST-6)
import { edgeArrowsOfPaths, edgeLineDash, nodeShadowSvg, type EdgeArrows } from "../core/svg"; // row 57 (VIS-7); row 57b: shared path-edge matching; row 57c: node shadow; 1.2.9 row 27: edgeLineDash
import { labelAtBaseline, ruleCrosses, runOrder, spotClear, type ContainerRule } from "../fit/labels"; // row 57b (VIS-9); row 57c: runOrder, spotClear; 1.3.9 row 146: ruleCrosses
import { decorationOf, sequenceMessageEndDefects, type HeadSize } from "../fit/lint"; // row 57c; row 130h: message-end check; 1.3.9 row 146: decorationOf
import { ARROW_SIZES_MM } from "../core/tokens"; // row 57c

/**
 * Laporan rakitan (HS `report`) di atas `SvgResult.report`.
 *
 * Basis tiap id di `checksRun` (S84 #14): DATUM-25 dan DATUM-37-lebar diukur
 * pada keluaran (SVG terpancar / geometri ter-snap); DATUM-32 ditegakkan detur
 * rute; DATUM-27/28 adalah cek KONSTRUKSI atas konstanta token (bukan pemindaian
 * keluaran); DATUM-29/30 dan DATUM-36 memeriksa string yang baru dipancarkan
 * fungsi ini sendiri (cek konstruksi, nyaris tautologis). Id `checksRun` tetap
 * = Python demi paritas laporan.
 */
export interface DiagramBuildReport {
  checksRun: string[];
  issues: LintIssue[];
  colourValues: string[];
  nColour: number;
  nHops: number;
  nNodes: number;
  nEdges: number;
  apparatus: "page" | "figure";
  family: DiagramFamily;
  /**
   * FIG-02b: temuan lint geometri dan catatan tata letak otomatis (selalu REPORT, tidak pernah
   * FAIL), masing-masing dengan `suggest`. Absen bila render pertama lint-bersih. Sengaja tidak
   * digabung ke `issues` (uji kontrak `issues == []` per fixture; keputusan controller).
   */
  geometry?: DiagramGeometryIssue[];
  /**
   * Swarm 1.2.7 row 36b (T-12, N7-138): apparatus furniture the SVG draws itself, only for apparatus "figure":
   * KUNCI lines, SUMBER lines (after wrapping) and the furniture height in mm (caption, KUNCI, SUMBER).
   * Report only; the SVG bytes are unchanged.
   */
  furniture?: {
    keyLines: number;
    sourceLines: number;
    heightMm: number;
    noteLines?: number;
    /** Swarm 1.3.7 row 69 (U5): lines of each reserved band; the key adds its columns and escape steps. */
    bands?: {
      title?: { lines: number };
      notes?: { lines: number };
      key?: { lines: number; columns: number; escape: BandEscape[] };
      source?: { lines: number };
    };
  };
}

export interface DiagramSvgResult extends SvgResult {
  report: DiagramBuildReport;
}

/**
 * Opsi rakit. `grid` (D-245) = nilai turunan templat (`grid.allowedFigureWidthsMm`,
 * `grid.textBlockHeightMm`, `grid.latticeXMm`); absen = A4 128/166/247.
 */
export interface DiagramBuildOptions {
  release: boolean;
  grid?: DiagramGrid;
  /**
   * Swarm patch (row 124, CP-28/48): caption label word of an `apparatus: "figure"` SVG, printed
   * bold before the number (DT-15 ID p.41). Default `GAMBAR` (Indonesian edition); an English
   * document passes `FIGURE`.
   */
  figureLabel?: string;
  /**
   * Row 124: first word of the key line drawn inside the SVG. Default `KEY` (the original word, so
   * output is unchanged); the key language itself is CP-35 (row 123), which can pass `KUNCI` here
   * without editing this file.
   */
  keyLabel?: string;
  /**
   * Row 124b (CP-35, C69; ID p.13, p.67 Tabel 10.4): wording of each key row in the document
   * language, applied before the rows are packed into lines (an Indonesian document passes
   * `keyLineText(row, "ID")`: DATA -> PENUH, CONTROL -> PUTUS-PUTUS, SYNC -> TITIK-TITIK). Absent =
   * rows as written (output unchanged).
   */
  keyRowText?: (row: string) => string;
  /**
   * Swarm row 165P (C205, CP-28/48; ID p.41 DT-15 "baris SUMBER yang diakhiri PROVENANS untuk tabel data", p.57): the
   * PROVENANS part an `apparatus: "figure"` SVG prints after its SUMBER text, as the page apparatus does
   * (html/tables/apparatus.ts `sourceInner`: label, then glyph + label per mark joined by " · "). `label` = the
   * document-language word (PROVENANS / PROVENANCE), `marks` = the figure's marks with their label text. Absent or no
   * mark = SUMBER as before.
   */
  provenance?: { label: string; marks: ReadonlyArray<{ mark: keyof typeof MARKS; text: string }> };
  /**
   * Swarm 1.3.3 row 54 (ST-5): label word of the note rows printed from `spec.notes[]`. Default `CATATAN`
   * (`DEFAULT_NOTE_LABEL`), written like KUNCI and SUMBER; an English document can pass `NOTE`.
   */
  noteLabel?: string;
  /**
   * Swarm 1.3.7 row 86 (request row 97 -> render callers): the document block caption of this figure, passed to
   * `validateSpec` so DATUM-41 (authored title vs caption, REPORT only) runs and travels in `report.geometry`. Absent =
   * DATUM-41 does not run (direct diagram tools, raw v1 specs), so their reports are unchanged.
   */
  caption?: string;
  /**
   * Swarm 1.3.7 IP-3a (C38/C87-2): language of the automatic key's default labels ("data flow" in an English document,
   * "aliran data" in an Indonesian one). Absent = "ID" (output unchanged).
   */
  keyLang?: "ID" | "EN";
}

/** Row 54 (ST-5): default label word of an author note row (row 123-C: the bands' default, one value). */
const DEFAULT_NOTE_LABEL = BAND_DEFAULT_LABELS.note;
/** Row 54: attribute on every line of an author note row; its value is the 1-based index of the entry in `notes[]`. */
const NOTE_MARK_ATTR = "data-st-note";

/**
 * Swarm 1.3.3 row 54 (ST-5, gap matrix section 5 #5): the lines of the author's `notes[]`, top to bottom. One entry =
 * one row `LABEL  text` in role `source_line` (not capitalised: the author's letter case is printed), wrapped to the
 * sheet width `W` when it is wider (continuation lines carry no label). Wrapping does not depend on the fit pass, so
 * the first render and the fitted render print the same lines. A blank entry prints nothing. The text is never cut:
 * when the wrap would lose or change a character, or a word has no place to break, the entry stays one line.
 * These are the AUTHOR's notes; the numbered edge-label notes the engine makes itself are `noteRows` (fitlabels.ts).
 */
function specNoteLines(s: Pick<StudioDiagramV1, "notes">, W: number, label: string): Array<{ text: string; note: number }> {
  // Swarm 1.3.7 row 69: the lines are made by core/bands.ts `noteBandLines` (moved there unchanged), so the notes band
  // reserved before placement and the lines drawn here are the same function.
  return noteBandLines(s, W, label);
}

/** Row 124 (CP-28/48): default caption label word (manual Rev A ID edition, DT-15); row 123-C: the bands' default. */
export const DEFAULT_FIGURE_LABEL = BAND_DEFAULT_LABELS.figure;

/**
 * Swarm patch (row 124, CP-45; SM-01 / SM-04, ID p.66): every node symbol must be a library symbol
 * (unknown id = SCHEMA_INVALID from `canonicalSymbolId`) and one figure uses one symbol dialect.
 */
function assertNodeSymbols(s: StudioDiagramV1): void {
  const dialects = new Set<string>();
  for (const n of s.nodes ?? []) {
    const sid = nodeSymbolId(n);
    if (!sid) continue;
    dialects.add(canonicalSymbolId(sid).split(":", 1)[0]);
  }
  if (dialects.size > 1) {
    throw new DiagramDefect(`SM-04: satu dialek simbol per gambar; spec memakai ${[...dialects].sort().join(", ")} (lint 35)`, { checkId: "SM-04" });
  }
}

/** Ketergantungan rakitan (disuntik untuk uji; bawaan = `validateSpec` core I16 + `DIAGRAM_LAYOUTS` D01). */
export interface DiagramBuildDeps {
  validate: (s: StudioDiagramV1, opts: ValidateSpecOptions) => LintIssue[];
  layouts: Readonly<Record<DiagramFamily, LayoutFn>>;
}

// ------------------------------------------------------------- label tepi
type Seg = readonly [readonly [number, number], readonly [number, number]];
const segLen = (s: Seg): number => Math.hypot(s[1][0] - s[0][0], s[1][1] - s[0][1]);

function segsOf(pts: RoutedEdge["points"]): Seg[] {
  const out: Seg[] = [];
  for (let i = 0; i + 1 < pts.length; i++) out.push([pts[i], pts[i + 1]]);
  return out;
}

/** HS `_mid_label`: titik tengah segmen terpanjang (maks pertama). */
function midLabel(pts: RoutedEdge["points"]): [number, number] {
  const segs = segsOf(pts);
  if (!segs.length) return [0, 0];
  let best = segs[0];
  for (const s of segs.slice(1)) if (segLen(s) > segLen(best)) best = s;
  return [(best[0][0] + best[1][0]) / 2.0, (best[0][1] + best[1][1]) / 2.0];
}

/**
 * HS `_label_pos`: titik tengah tiap segmen (terpanjang dulu, urut stabil),
 * pilih yang pertama di luar kotak simpul mana pun (diperbesar setengah kotak
 * label); semua bertabrakan = titik tengah terpanjang.
 */
function labelPos(
  pts: RoutedEdge["points"],
  nodes: readonly SheetNode[],
  lw: number,
  lh: number,
  heads?: LabelHeads,
  dash?: readonly number[],
  lanes?: LabelLanes,
): [number, number] {
  const segs = segsOf(pts);
  if (!segs.length) return [0.0, 0.0];
  const order = segs.map((_, i) => i).sort((a, b) => segLen(segs[b]) - segLen(segs[a]) || a - b);
  const padX = lw / 2.0 + 0.8;
  const padY = lh / 2.0 + 0.4;
  const hit = (mx: number, my: number) => nodes.some((nd) => nd.x - padX <= mx && mx <= nd.x + nd.w + padX && nd.y - padY <= my && my <= nd.y + nd.h + padY);
  let first: [number, number] | null = null;
  for (const i of order) {
    const [[ax, ay], [bx, by]] = segs[i];
    const mx = (ax + bx) / 2.0;
    const my = (ay + by) / 2.0;
    if (!hit(mx, my)) {
      first = [mx, my];
      break;
    }
  }
  if (!first) return midLabel(pts);
  if (!heads) return first;
  // Row 57c (C71/C101/C102): the band (`labelKnockoutSvg`: lw + 1.6 wide, baseline = point - 1.2 pt) must keep the
  // connector's own heads visible and leave no stray piece; else the nearest spot that does, on the longest segment
  // run first (straight runs, `runOrder`; 0.25 mm steps out from the midpoint). None: the spot above (auto-fit then
  // re-places it).
  const rail = pt2mm(role("evidence_rail").size);
  const band = (x: number, y: number): [number, number, number, number] => {
    const base = y - pt2mm(1.2);
    return [x - (lw + 1.6) / 2, base - rail * 1.15, x + (lw + 1.6) / 2, base + rail * 0.55];
  };
  // the band also stays 0.3 mm off every node box (the point test above only pads by half the label height)
  // Swarm 1.2.9 row 27 (AC-A04): `dash` = the drawn pattern, so the first render leaves no dash fragment beside the band
  // (the auto-fit path already passes it, build/fitlabels.ts); solid connectors pass none.
  const clear = (x: number, y: number) => {
    const b = band(x, y);
    if (!spotClear(pts, heads, b, dash) || nodes.some((nd) => b[0] < nd.x + nd.w + 0.3 && b[2] > nd.x - 0.3 && b[1] < nd.y + nd.h + 0.3 && b[3] > nd.y - 0.3)) return false;
    // Swarm 1.3.9 row 146 (K1-T): no container rule shows inside the band (lint `labelCollision` "garis wadah"); the band
    // is shrunk by the lint's 0.05 mm (`LABEL_COLLISION_EPS_MM`), so exactly the spots the lint reports are rejected.
    if (!lanes) return true;
    const s: [number, number, number, number] = [b[0] + 0.05, b[1] + 0.05, b[2] - 0.05, b[3] - 0.05];
    return !lanes.rules.some((r) => ruleCrosses(r, s, lanes.lines));
  };
  if (clear(first[0], first[1])) return first;
  for (const run of runOrder(pts)) {
    const [[ax, ay], [bx, by]] = run;
    const len = Math.hypot(bx - ax, by - ay);
    const n = Math.max(1, Math.floor(len / 2 / 0.25));
    for (let k = 0; k <= n; k++) {
      for (const sgn of k === 0 ? [1] : [-1, 1]) {
        const t = 0.5 + (sgn * k * 0.25) / Math.max(len, 1e-9);
        if (t < 0 || t > 1) continue;
        const mx = ax + (bx - ax) * t;
        const my = ay + (by - ay) * t;
        if (!hit(mx, my) && clear(mx, my)) return [mx, my];
      }
    }
  }
  return first;
}

/** Row 57c: marker sizes of a connector's heads (core/svg.ts `arrowMarkerSvg`: L by size, W = 0.89 L). */
type LabelHeads = { end?: HeadSize | null; start?: HeadSize | null };

/** Swarm 1.3.9 row 146 (K1-T): container rules of the lane decoration and every drawn connector, for `labelPos`. */
type LabelLanes = { rules: readonly ContainerRule[]; lines: ReadonlyArray<{ points: RoutedEdge["points"] }> };

function headSizeOf(h: EdgeArrows["end"] | EdgeArrows["start"]): HeadSize | null {
  if (!h) return null;
  const L = ARROW_SIZES_MM[h === "kind" ? "m" : h.size];
  return { L, W: 0.89 * L };
}

/** Row 57c: the drawn heads of each routed connector, for `labelPos`. */
function labelHeadsOf(s: StudioDiagramV1, paths: readonly RoutedEdge[]): LabelHeads[] {
  return edgeArrowsOfPaths(s.edges ?? [], paths).map((a) => ({ end: headSizeOf(a.end), start: headSizeOf(a.start) }));
}

/**
 * Swarm 1.2.9 row 27 (AC-A04): the drawn dash pattern of each routed connector in mm, for `labelPos` (as
 * build/fitlabels.ts builds it for auto-fit); undefined = solid. A legacy flow (family `flow` without `direction`) is
 * frozen at its 1.2.5 bytes (01e A15, C10(a), C12): it gets no dash here, so its first render stays as before.
 */
function labelDashOf(s: StudioDiagramV1, paths: readonly RoutedEdge[]): Array<number[] | undefined> {
  if (s.family === "flow" && !flowDirectionOf(s as StudioDiagramV1 & { direction?: unknown })) return paths.map(() => undefined);
  return edgeArrowsOfPaths(s.edges ?? [], paths).map((a, i) => {
    const dash = edgeLineDash(paths[i].kind, a.line)?.split(",").map(Number).filter((v) => Number.isFinite(v));
    return dash?.length ? dash : undefined;
  });
}

// ------------------------------------------------------- D-290 lembar graph
/**
 * D-290 (FIX-B2 siklus 3): keluarga graph memakai margin lembar = kotak pembatas
 * SEMUA unsur + rem tetap `GRAPH_SHEET_PAD_BASELINES` baseline, bukan tepi tetap
 * Garis A (atas 2 kisi, bawah 2 kisi). Unsur: simpul (termasuk tag di dalamnya),
 * titik rute konektor, pita knockout label konektor (posisi = `labelPos`),
 * zona kepercayaan (+/- 2 kisi seperti gambar zona), lalu kaki aparatus (KEY /
 * caption / SUMBER) di bawah isi. Isi digeser vertikal kelipatan kisi (simpul
 * tetap di kisi); geser negatif = turun (mis. zona di tepi atas). Rem 1 baseline
 * = satu langkah kisi vertikal: menampung setengah tebal garis, busur lompatan
 * r 0,9 mm, dan kepala/ekor glif teks di tepi. Acuan: BM Gambar 3.1 (g31) tanpa
 * tepi atas dan sekitar 2 mm di bawah isi.
 */
export const GRAPH_SHEET_PAD_BASELINES = 1;

interface GraphFit {
  paths: RoutedEdge[];
  /** Geser vertikal isi (mm; positif = naik). */
  dy: number;
  /** Tepi bawah isi setelah geser (kelipatan kisi ke atas). */
  contentBottom: number;
  pad: number;
}

function graphFit(s: StudioDiagramV1, sheet: Sheet, paths: readonly RoutedEdge[], bands?: ReadonlyArray<readonly [number, number]>): GraphFit {
  const pad = LATTICE_Y * GRAPH_SHEET_PAD_BASELINES;
  const nodes = [...sheet.nodes.values()];
  const ys: number[] = [];
  for (const nd of nodes) ys.push(nd.y, nd.y + nd.h);
  const railMm = pt2mm(role("evidence_rail").size);
  const fixedAt = edgeArrowsOfPaths(s.edges ?? [], paths).map((a) => a.labelAt); // row 57b (VIS-9)
  const heads = labelHeadsOf(s, paths); // row 57c
  const dashes = labelDashOf(s, paths); // 1.2.9 row 27 (AC-A04)
  paths.forEach((p, i) => {
    for (const [, y] of p.points) ys.push(y);
    if (bands) {
      ys.push(bands[i][0], bands[i][1]); // FIG-02b: rentang label hasil penempatan fit
      return;
    }
    // pita knockout `labelKnockoutSvg`: y = my - 1,15 size, tinggi 1,7 size; my = labelPos - pt2mm(1,2)
    // Row 57b (VIS-9): a `label_at` label sits at its fixed baseline (`labelAtBaseline`), no lift.
    const at = fixedAt[i];
    const my = at ? labelAtBaseline(p.points, at)[1] : labelPos(p.points, nodes, estTextMm(p.label, "evidence_rail"), railMm * 1.4, heads[i], dashes[i])[1] - pt2mm(1.2);
    ys.push(my - railMm * 1.15, my - railMm * 1.15 + railMm * 1.7);
  });
  for (const z of s.zones ?? []) {
    const members = (z.members ?? []).map((m) => sheet.nodes.get(m)).filter((m): m is SheetNode => m !== undefined);
    if (!members.length) continue; // zona tanpa anggota = cacat P5 saat digambar
    ys.push(Math.min(...members.map((m) => m.y)) - LATTICE_Y * 2, Math.max(...members.map((m) => m.y + m.h)) + LATTICE_Y * 2);
  }
  const minY = ys.length ? Math.min(...ys) : sheet.top;
  const maxY = ys.length ? Math.max(...ys) : sheet.top;
  const dy = Math.floor((minY - pad) / LATTICE_Y + 1e-9) * LATTICE_Y;
  for (const nd of nodes) nd.y -= dy;
  const shifted = paths.map((p) => {
    const points = p.points.map(([x, y]) => [x, y - dy] as [number, number]);
    return { ...p, points, d: polylineD(points) };
  });
  return { paths: shifted, dy, contentBottom: snapCeil(maxY - dy - 1e-9, LATTICE_Y), pad };
}

/**
 * Swarm 1.3.3 row 40 (ST-3.1): rise of a foot row above its baseline, in em of the largest foot text (the key row,
 * role `table_header`): cap height 0.70 em plus a stroke margin. A foot row "starts" at baseline minus this rise.
 */
const FOOT_ROW_RISE_EM = 0.75;

/**
 * Row 40 (ST-3.1): how far the foot block (edge-label notes, KUNCI, SUMBER, caption) moves down so that its first row
 * starts below every drawn element. The first foot baseline sits one lattice row below `contentBottom`, which the
 * sheet derives from the nodes (graph: from nodes, routes, label bands and nominal zones). `bottoms` are the lower
 * edges of everything else that is drawn: container frames, lifelines, lane and pool frames, connector points and
 * edge-label bands. Whole lattice rows; 0 when the first row is already clear (a figure without containers or
 * lifelines keeps its bytes).
 */
function footDropMm(contentBottom: number, bottoms: readonly number[]): number {
  if (!bottoms.length) return 0;
  const rise = FOOT_ROW_RISE_EM * pt2mm(role("table_header").size);
  const over = Math.max(...bottoms) + rise - (contentBottom + LATTICE_Y);
  return over > 1e-6 ? Math.ceil(over / LATTICE_Y - 1e-9) * LATTICE_Y : 0;
}

/** Row 40: lower edge of the swimlane frame and of its pool boxes (a pool spans y only on a horizontal frame). */
function frameBottoms(s: StudioDiagramV1, place: Placement): number[] {
  const frame = s.family === "swimlane" ? (place.layout as { frame?: SwimFrame }).frame : undefined;
  if (!frame) return [];
  return [frame.bottom, ...(frame.orientation === "horizontal" ? (frame.pools ?? []).map((p) => p.hi) : [])];
}

/**
 * Row 40: lower edge of each edge-label band as it is drawn: the placed plan when the fit placement ran (`planBands`,
 * leaders included), else the default position (`orig`) or the fixed `label_at` baseline; band = knockout of
 * `labelKnockoutSvg` (baseline + 0.55 size). An edge without label text draws no band.
 */
function labelBottoms(
  s: StudioDiagramV1,
  paths: readonly HoppedEdge[],
  plan: EdgeLabelPlan | undefined,
  origOf: (ps: readonly RoutedEdge[]) => Array<[number, number]>,
): number[] {
  if (plan) return planBands(plan).flatMap(([, hi], i) => (String(paths[i]?.label ?? "") ? [hi] : []));
  const rail = pt2mm(role("evidence_rail").size);
  const fixedAt = edgeArrowsOfPaths(s.edges ?? [], paths).map((a) => a.labelAt);
  const orig = origOf(paths);
  return paths.flatMap((p, i) => {
    if (!String(p.label ?? "")) return [];
    const at = fixedAt[i];
    return [(at ? labelAtBaseline(p.points, at)[1] : orig[i][1]) + rail * 0.55];
  });
}

/**
 * Swarm 1.2.6 row 67 (T-12): tolerance of the D-290 sheet check. Coordinates are printed to at most 0.01 mm
 * (`pyNum(v, 2)`; the paper rect to 0.001 mm), so a value on the sheet edge reads up to half that unit beyond the
 * unrounded height H. The rev-198 stand-alone figure was refused for its own paper rect (height printed 100.013 against
 * H 100.0125): a print rounding, not an element outside the sheet.
 */
const SHEET_EDGE_TOLERANCE_MM = 0.005 + 1e-6;

/**
 * D-290: cek otomatis, semua koordinat y yang dipancarkan berada di [0, H] (graph).
 * Swarm 1.2.6 row 67 (T-12, register N-019): the refusal names the apparatus furniture height (caption, KUNCI and
 * SUMBER lines, `furnitureMm`) apart from the sheet height, so the over-capacity details report it separately.
 */
function assertInsideSheet(svg: string, H: number, furnitureMm: number): void {
  const bad: string[] = [];
  const check = (v: number, what: string) => {
    if (v < -SHEET_EDGE_TOLERANCE_MM || v > H + SHEET_EDGE_TOLERANCE_MM) bad.push(`${what}=${pyFixed(v, 3)}`);
  };
  for (const m of svg.matchAll(/\s(y|y1|y2|cy)="(-?[\d.]+)"/g)) check(Number(m[2]), m[1]);
  for (const m of svg.matchAll(/<rect [^>]*?\sy="(-?[\d.]+)"[^>]*?\sheight="([\d.]+)"/g)) check(Number(m[1]) + Number(m[2]), "rect bawah");
  // titik M/L jalur (busur lompatan A r 0,9 mm berpusat di jalur dan sudah tercakup rem)
  for (const m of svg.matchAll(/\sd="([^"]+)"/g)) {
    for (const q of m[1].matchAll(/[ML]\s*(-?[\d.]+)[\s,]+(-?[\d.]+)/g)) check(Number(q[2]), "path y");
  }
  if (bad.length) {
    throw new DiagramDefect(`DATUM-37-tinggi: unsur keluar lembar graph (tinggi ${pyFixed(H, 3)} mm, kaki aparatus ${pyFixed(furnitureMm, 3)} mm): ${bad.slice(0, 5).join(", ")} (P8, D-290)`, {
      checkId: "DATUM-37-tinggi",
    });
  }
}

/**
 * Swarm 1.2.8 row 57c: the swimlane decoration in drawing order (frame, pools, plain lanes with their gutter rule), the
 * elements the sheet draws under the connectors. Empty for other families.
 */
function laneDecorSvg(s: StudioDiagramV1, place: Placement, sheet: Sheet, W: number): string[] {
  const out: string[] = [];
  const gutter = sheet.gutterW ?? 0;
  // Swarm 1.2.8 row 55 (VIS-2a, 01f §2.3): fase dan lajur vertikal dari bingkai layout-b; tanpa bingkai = lama.
  const frame = s.family === "swimlane" ? (place.layout as { frame?: SwimFrame }).frame : undefined;
  if (frame) out.push(...swimFrameSvg(frame, W));
  // Row 55b (VIS-2b): kolam menggambar lajurnya sendiri (strip kepala kolam + kolom label lajur).
  if (frame?.pools) out.push(...swimPoolsSvg(frame, frame.pools, W));
  for (const lane of frame?.orientation === "vertical" || frame?.pools ? [] : sheet.lanes) {
    out.push(lineSvg(pyInt(0), lane.y, W, lane.y, "ink200", STROKE_HAIR));
    out.push(
      svgText(0.5, lane.y + pt2mm(role("table_header").size) + LATTICE_Y / 2.0, lane.name, {
        role: "table_header",
        colourToken: "ink400",
        anchor: "start",
      }),
    );
    if (gutter) out.push(lineSvg(gutter, lane.y, gutter, lane.y + lane.h, "ink200", STROKE_HAIR));
  }
  // 1.3.8 row 54a (K-27): family decoration (sld, sequence frames, gatetree glyphs, ...) from layout data; [] elsewhere.
  out.push(...familyDecorSvg(s, place, sheet, W));
  return out;
}

/**
 * Swarm 1.2.8 row 55 (VIS-2a, 01f §2.3): dekorasi bingkai swimlane, tanpa data-mark (G-2). Pemisah = garis rambut
 * ink200 (aturan garis lajur); teks kepala memakai peran label lajur (table_header, ink400, DATUM-28), lewat `svgText`
 * yang meloloskan XML (SR8-23). Horizontal: fase = kepala di baris atas (tengah pita) + pemisah tegak; garis dan label
 * lajur tetap digambar jalur lama. Vertikal (transpos): lajur = kolom dengan kepala di baris atas, garis tegak di kiri
 * tiap kolom; fase = kepala di kolom kiri + pemisah mendatar selebar lembar.
 */
function swimFrameSvg(f: SwimFrame, W: number): string[] {
  const hdr = pt2mm(role("table_header").size) + LATTICE_Y / 2.0;
  const text = (x: number, y: number, label: string, anchor: "start" | "middle") =>
    svgText(x, y, label, { role: "table_header", colourToken: "ink400", anchor });
  const out: string[] = [];
  if (f.orientation === "horizontal") {
    f.phases.forEach((p, i) => {
      if (i > 0) out.push(lineSvg(p.lo, f.top, p.lo, f.bottom, "ink200", STROKE_HAIR));
      out.push(text((p.lo + p.hi) / 2.0, f.top + hdr, p.label, "middle"));
    });
    return out;
  }
  for (const ln of f.pools ? [] : f.lanes) {
    // row 55b: with pools the lanes are drawn per pool (swimPoolsSvg)
    if (ln.lo > 1e-6) out.push(lineSvg(ln.lo, f.top, ln.lo, f.bottom, "ink200", STROKE_HAIR));
    out.push(lineSvg(ln.lo, f.headBottom, ln.hi, f.headBottom, "ink200", STROKE_HAIR));
    out.push(text((ln.lo + ln.hi) / 2.0, f.top + hdr, ln.label, "middle"));
  }
  f.phases.forEach((p, i) => {
    if (i > 0) out.push(lineSvg(pyInt(0), p.lo, W, p.lo, "ink200", STROKE_HAIR));
    out.push(text(0.5, p.lo + hdr, p.label, "start"));
  });
  return out;
}

type RoutedPaths = Parameters<typeof crossingHops>[0];
type PathPt = RoutedPaths[number]["points"][number];

/** Row 55c: a polyline without repeated vertices and without straight-through vertices of an axis-parallel run. */
function straightRuns(pts: readonly PathPt[]): PathPt[] {
  const out: PathPt[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (q && Math.abs(q[0] - p[0]) < 1e-9 && Math.abs(q[1] - p[1]) < 1e-9) continue;
    const o = out[out.length - 2];
    // q lies between o and p on one vertical or horizontal line: q is no bend
    if (o && q) {
      const vert = Math.abs(o[0] - q[0]) < 1e-9 && Math.abs(q[0] - p[0]) < 1e-9 && (q[1] - o[1]) * (p[1] - q[1]) > 0;
      const hor = Math.abs(o[1] - q[1]) < 1e-9 && Math.abs(q[1] - p[1]) < 1e-9 && (q[0] - o[0]) * (p[0] - q[0]) > 0;
      if (vert || hor) out.pop();
    }
    out.push(p);
  }
  return out;
}

/**
 * Swarm 1.2.8 row 55c (C133, VIS-9 jumps, 01f §3.3): line jumps as Visio draws them. `crossingHops` (HS port) tests a
 * crossing strictly inside one segment of each path, so a crossing on a vertex where the router left a repeated or
 * straight-through point (vis9's crossing at 128 mm: the horizontal link has the vertex x = 64.0 twice, right on the
 * vertical link) drew no hop. The hop test now runs on the straight runs of each path; the drawn paths are unchanged.
 * A real bend at a crossing is an overlap (orthogonal legs), never a hop. A hop whose arc would reach past a bend of its
 * run (centre closer than the hop radius) moves along the run so the arc stays on the straight piece (still over the
 * crossing); a run shorter than the arc takes it at its middle. Paths without such vertices keep their hops byte for byte.
 */
/** @internal test seam */
export function jumpHops(paths: RoutedPaths): HoppedEdge[] {
  const runs = paths.map((p) => ({ ...p, points: straightRuns(p.points) }));
  const found = crossingHops(runs);
  const r = LIMITS.hop_radius_mm;
  return paths.map((p, i) => {
    const pts = runs[i].points;
    const hops = found[i].hops.map(([hx, hy]): readonly [number, number] => {
      for (let u = 0; u + 1 < pts.length; u++) {
        const [ax, ay] = pts[u];
        const [bx, by] = pts[u + 1];
        if (Math.abs(ay - by) >= 1e-9 || Math.abs(ay - hy) >= 1e-9) continue;
        const lo = Math.min(ax, bx);
        const hi = Math.max(ax, bx);
        if (!(lo < hx && hx < hi)) continue;
        // a run end is a bend unless it is the path's own end (node border)
        const loBend = ax < bx ? u > 0 : u + 2 < pts.length;
        const hiBend = ax < bx ? u + 2 < pts.length : u > 0;
        const min = loBend ? lo + r : -Infinity;
        const max = hiBend ? hi - r : Infinity;
        if (min > max) return [(lo + hi) / 2, hy];
        return [Math.min(Math.max(hx, min), max), hy];
      }
      return [hx, hy];
    });
    return { ...p, d: p.d ?? polylineD(p.points), hops };
  });
}

/**
 * Swarm 1.2.8 row 55b (VIS-2b, 01f §2.3): kolam dan lajurnya, tanpa data-mark (G-2). Tepi kolam = kotak garis utama
 * (STROKE_PRIMARY) berwarna garis tepi simpul (ink700, tanpa warna baru); strip kepala kolam dibatasi garis utama yang
 * sama. Horizontal: strip kiri selebar parit (label kolam), lalu kolom label lajur (parit kedua, garis rambut), garis
 * rambut ink200 di antara lajur satu kolam. Vertikal: baris kepala kolam di atas baris kepala lajur, garis rambut di
 * antara kolom lajur satu kolam. Label kolam dan lajur memakai peran label lajur (table_header, ink400) lewat
 * `svgText`; label kolam yang lebih lebar dari stripnya dibungkus per kata.
 */
function swimPoolsSvg(f: SwimFrame, pools: readonly SwimPool[], W: number): string[] {
  const hdr = pt2mm(role("table_header").size) + LATTICE_Y / 2.0;
  const opt = { role: "table_header", colourToken: "ink400" } as const;
  const edge = (x1: number, y1: number, x2: number, y2: number) => lineSvg(x1, y1, x2, y2, "ink700", STROKE_PRIMARY);
  const box = (x: number, y: number, w: number, h: number) =>
    `<rect x="${pyNum(x, 2)}" y="${pyNum(y, 2)}" width="${pyNum(w, 2)}" height="${pyNum(h, 2)}" fill="none" stroke="${colourOf("ink700")}" stroke-width="${pyNum(STROKE_PRIMARY, 2)}"/>`;
  const label = (x: number, y: number, text: string, width: number, anchor: "start" | "middle") => {
    const lines = wrapHeader(text, width);
    return svgTextLines({ x, y, lines, lineMm: pt2mm(role("table_header").size) * 1.25 }, { ...opt, anchor });
  };
  const out: string[] = [];
  const half = STROKE_PRIMARY / 2;
  if (f.orientation === "horizontal") {
    const strip = f.poolHead ?? 0;
    const laneHead = f.gutter;
    for (const p of pools) {
      out.push(box(half, p.lo, W - STROKE_PRIMARY, p.hi - p.lo));
      out.push(edge(strip, p.lo, strip, p.hi));
      out.push(lineSvg(laneHead, p.lo, laneHead, p.hi, "ink200", STROKE_HAIR));
      out.push(label(0.5 + half, p.lo + LATTICE_Y / 2.0 + hdr, p.label, strip - 1.0 - half, "start"));
      p.lanes.forEach((li, j) => {
        const ln = f.lanes[li];
        if (j > 0) {
          const y = (f.lanes[p.lanes[j - 1]].hi + ln.lo) / 2.0;
          out.push(lineSvg(strip, y, W, y, "ink200", STROKE_HAIR));
        }
        if (ln.label) out.push(svgText(strip + 0.5, ln.lo + hdr, ln.label, { ...opt, anchor: "start" }));
      });
    }
    return out;
  }
  const head = f.poolHead ?? f.top;
  for (const p of pools) {
    out.push(box(p.lo, f.top + half, p.hi - p.lo, f.bottom - f.top - half));
    out.push(edge(p.lo, head, p.hi, head));
    out.push(label((p.lo + p.hi) / 2.0, f.top + hdr, p.label, p.hi - p.lo - 1.0, "middle"));
    p.lanes.forEach((li, j) => {
      const ln = f.lanes[li];
      if (j > 0) out.push(lineSvg(ln.lo, head, ln.lo, f.bottom, "ink200", STROKE_HAIR));
      // row 55c (G3-15): no lane header row when no lane is named (headBottom = pool header rule)
      if (f.headBottom > head + 1e-6) out.push(lineSvg(ln.lo, f.headBottom, ln.hi, f.headBottom, "ink200", STROKE_HAIR));
      if (ln.label) out.push(svgText((ln.lo + ln.hi) / 2.0, head + hdr, ln.label, { ...opt, anchor: "middle" }));
    });
  }
  return out;
}

/** Row 55b: kata-kata label kepala (huruf besar, peran table_header) dibungkus ke lebar `width` mm; >= 1 baris. */
function wrapHeader(text: string, width: number): string[] {
  const lines: string[] = [];
  for (const w of pyStr(text).split(/\s+/).filter(Boolean)) {
    const cur = lines.length ? `${lines[lines.length - 1]} ${w}` : w;
    if (lines.length && estTextMm(cur.toUpperCase(), "table_header") <= width) lines[lines.length - 1] = cur;
    else lines.push(w);
  }
  return lines.length ? lines : [""];
}

/** 1.3.8 row 66a (F11-A 5.2, DATUM-47): a gatetree edge label is "" by rule; no empty knockout band is drawn for it. */
const noEmptyLabel = (s: StudioDiagramV1, label: unknown): boolean => s.family === "gatetree" && String(label ?? "") === "";

/**
 * 1.3.8 F11-I (row 71 request, F11-B 3.4 rule 4): a scaleplan zone with `area_m` is a patterned area the family decor
 * draws from `layout.scaleplan.areas` (its box is `layout.zones[id]`); `members: []` is allowed, so it is neither a
 * trust-zone frame nor a P5-zone defect.
 */
const isAreaZone = (s: StudioDiagramV1, z: object): boolean => s.family === "scaleplan" && Array.isArray((z as { area_m?: unknown }).area_m);

/** 1.3.8 F11-I (row 69b request, F11-B 3.2.2-7): relmatrix clusters are drawn by its decor (outline on the diagonal). */
const decorDrawsZones = (s: StudioDiagramV1): boolean => s.family === "relmatrix";

// ------------------------------------------------------------------ rute
/** Rute keluarga: sequence = baris waktu (layout-b `routeSequenceMessages`), lainnya = `route_edges`. */
export function routeFor(s: StudioDiagramV1, p: Placement): { paths: RoutedEdge[]; msgEnd?: number } {
  if (s.family === "sequence") {
    const lay = p.layout as SequenceLayout;
    if (!Array.isArray(lay.lifelines) || typeof lay.msgY !== "number") {
      throw new DiagramDefect("tata letak sequence tanpa garis kehidupan/baris waktu (P2)", { checkId: "P2-sequence-time-vertical" });
    }
    const run = routeSequenceMessages(s, lay);
    return { paths: run.paths.map((e) => ({ ...e, d: e.d ?? polylineD(e.points) })), msgEnd: run.msgEnd };
  }
  // 1.3.8 row 54a (F11-A C-12, F11-B C11c): routes a layout or family module supplies; null keeps the router.
  const own = familyRoute(s, p);
  if (own) return { paths: own };
  return { paths: routePlaced(s, p.sheet) };
}

/**
 * Row 55 (ST-5) `stripSourceLead` and the SUMBER line now live in core/bands.ts (row 69), so the estimate builds the
 * same source band; re-exported here for the row 55 test seam.
 */
export { stripSourceLead } from "../core/bands";

/**
 * Swarm 1.3.7 row 69: the band options of a build (same words as the drawing). Row 123-C (SR-5): built by the one
 * `keyBandOptions` (core/key-chain.ts) that core/estimate.ts uses too.
 */
function bandOptionsOf(s: StudioDiagramV1, opts: DiagramBuildOptions, grid: DiagramGrid, keyEntries?: readonly KeyEntry[]): BandOptions {
  return keyBandOptions(s, opts, grid.maxHeightMm, keyEntries);
}

// ------------------------------------------------------------------ Swarm row 165P: figure apparatus order
/** Swarm row 165P: attribute on each caption line of an `apparatus: "figure"` SVG (moved by `withCaptionAbove`). */
export const CAPTION_MARK_ATTR = 'data-st-caption="1"';

/**
 * Swarm 1.3.7 row 86 (U5, spec F 2.3 step 6 / 2.8 register): the group that holds one band of a figure, or the drawing.
 * The attribute carries no style, so a reader that ignores groups sees the same texts in the same order.
 */
type BandGroup = "title" | "drawing" | "notes" | "key" | "source";
function bandOpen(kind: BandGroup): string {
  return `<g data-band="${kind}">`;
}
const BAND_CLOSE = "</g>";

/**
 * Swarm row 165P (C205, CP-29/CP-48): in a SUMBER line that ends with the PROVENANS part, the label is set SemiBold and
 * each mark glyph in its Table 7.1 colour (`MARK_COLOUR_TOKENS`, the node glyph colours: ◈ signal), as the page prints
 * them; the text stays one `<text>` element (the fit lint reads its tspans).
 */
function provenanceTspans(el: string, prov: NonNullable<DiagramBuildOptions["provenance"]>): string {
  const label = escText(prov.label);
  const at = el.indexOf(label, el.indexOf(">") + 1);
  if (at < 0) return el;
  let tail = el.slice(at + label.length);
  for (const m of prov.marks) {
    const g = MARKS[m.mark];
    tail = tail.split(g).join(`<tspan fill="${colourOf(MARK_COLOUR_TOKENS[m.mark] ?? "signal")}">${g}</tspan>`);
  }
  return `${el.slice(0, at)}<tspan font-weight="600">${label}</tspan>${tail}`;
}

/**
 * Swarm row 165P (C205, CP-28/48; ID p.41 DT-15 "Caption satu kalimat ... di atas gambar", research/14 CP-28 "A
 * one-sentence caption ... above the figure"; the page apparatus prints it above, html/tables/figure.ts): an
 * `apparatus: "figure"` SVG prints its caption ABOVE the drawing. `buildOnce` draws the caption as the lowest foot line
 * (lint, DATUM-29/30 and every size check run on that sheet, unchanged); this moves it: the caption lines go to the top
 * band (one lattice line each), and everything after the paper rect is drawn one band lower in a `translate` group. The
 * band the caption left at the foot takes the shift exactly, so the sheet height is unchanged. Idempotent; an SVG
 * without marked caption lines (apparatus page) is returned as is.
 */
export function withCaptionAbove(r: DiagramSvgResult): DiagramSvgResult {
  if (r.report.apparatus !== "figure" || !r.svg.includes(CAPTION_MARK_ATTR)) return r;
  const found: Array<{ el: string; y: number }> = [];
  const body = r.svg.replace(new RegExp(`<text ${CAPTION_MARK_ATTR} [\\s\\S]*?</text>\\n?`, "g"), (m) => {
    found.push({ el: m.trimEnd(), y: Number(/ y="(-?[\d.]+)"/.exec(m)?.[1] ?? 0) });
    return "";
  });
  // Swarm 1.2.6 row 67 (BUG routed from row 28): `buildOnce` draws the caption lines bottom-up (last line first), so
  // their emission order is reversed; the reading order is their order on the sheet (top line = the GAMBAR label line).
  const caps = found.sort((a, b) => a.y - b.y).map((c) => c.el);
  const paper = paperRectSvg(r.widthMm, r.heightMm);
  const paperAt = body.indexOf(paper);
  const paperEnd = paperAt < 0 ? -1 : paperAt + paper.length - 2;
  const close = body.lastIndexOf("</svg>");
  if (paperEnd < 0 || close < 0 || caps.length === 0) return r;
  const band = caps.length * LATTICE_Y;
  // Baseline of caption line i: 0.8 lattice line into its band (the caption 7.6 pt ascends ~2.7 mm, so the first line
  // clears the sheet top; the drawing below starts one band lower than before).
  const moved = caps.map((c, i) => c.replace(CAPTION_MARK_ATTR, "data-caption-above=\"1\"").replace(/ y="[^"]*"/, ` y="${pyNum((i + 0.8) * LATTICE_Y, 2)}"`));
  const head = body.slice(0, paperEnd + 2);
  const rest = body.slice(paperEnd + 2, close).replace(/^\n/, "");
  // Swarm 1.3.7 row 86 (U5): the moved lines are the title band (`data-band="title"`), above the translated drawing.
  const svg = `${head}\n${bandOpen("title")}\n${moved.join("\n")}\n${BAND_CLOSE}\n<g transform="translate(0 ${pyNum(band, 3)})">\n${rest}</g>\n${body.slice(close)}`;
  return { ...r, svg };
}

// ------------------------------------------------------------------ rakit
/**
 * Rakit diagram (FIG-02b): render apa adanya; bila lint geometri menemukan cacat, rakit ulang
 * dengan tata letak otomatis dan pakai hasilnya hanya bila cacatnya lebih sedikit
 * (`./autofit.ts`). Render lint-bersih dikembalikan byte-identik.
 */
export function buildDiagramSvgWith(s: StudioDiagramV1, opts: DiagramBuildOptions, deps: DiagramBuildDeps): DiagramSvgResult {
  // Swarm 1.3.7 row 69: each render's own notices (KEY_LAYOUT, TIER_NUMBER_DROPPED) are kept by SVG, because the fit
  // pass rebuilds `report.geometry`; `withRenderNotices` puts the chosen render's notices back.
  const notices = new Map<string, DiagramGeometryIssue[]>();
  const once = (): DiagramSvgResult => {
    const r = buildOnce(s, opts, deps);
    notices.set(r.svg, r.report.geometry ?? []);
    return r;
  };
  let first: DiagramSvgResult;
  try {
    first = once();
  } catch (e) {
    // FIG-02b2 P1-14: penolakan kapasitas -> coba tata letak adaptif; selain itu saran aksi konkret.
    if (isCapacityReject(e, s)) return withPoolNotes(s, withRenderNotices(capacityRetry(s, e, once), notices));
    throw withAction(e, s);
  }
  const out = withRenderNotices(autoFitDiagram(first, once), notices);
  // Swarm 1.2.6 row 47 (T-11, 01e §4.4, N-160): a legacy flow that serialises parallel branches
  // gets one FLOW_SERIALISED REPORT line; layout and SVG bytes unchanged (U3).
  const serial = flowSerialisedNote(s);
  return withPoolNotes(s, serial ? { ...out, report: { ...out.report, geometry: [...(out.report.geometry ?? []), serial] } } : out);
}

/** Row 69: append the chosen render's own notices to `report.geometry` when the fit pass dropped them (no duplicates). */
function withRenderNotices(r: DiagramSvgResult, notices: ReadonlyMap<string, DiagramGeometryIssue[]>): DiagramSvgResult {
  const have = r.report.geometry ?? [];
  const add = (notices.get(r.svg) ?? []).filter((n) => !have.some((h) => h.checkId === n.checkId && h.detail === n.detail));
  return add.length ? { ...r, report: { ...r.report, geometry: [...have, ...add] } } : r;
}

/**
 * Swarm 1.2.8 row 55b (C12 OP-18-5, N8-481): one POOL_FLOW_CROSSES REPORT line per non-control edge across pools,
 * appended to `report.geometry` (a warning: the figure is drawn, the SVG bytes are unchanged). No pools = as before.
 */
function withPoolNotes(s: StudioDiagramV1, r: DiagramSvgResult): DiagramSvgResult {
  const notes = poolFlowCrossesNotes(s);
  return notes.length ? { ...r, report: { ...r.report, geometry: [...(r.report.geometry ?? []), ...notes] } } : r;
}

/**
 * Swarm 1.3.7 IP-3a (decision C41): one render; when the sampled key makes the figure refuse (`DATUM-33-pita`) and the
 * text-only key may fit, render once more with the text-only key and add the KEY_SAMPLE_TEXT_ONLY notice. A refusal of
 * the retry (the text key does not fit either) is the figure's refusal. core/estimate.ts applies the same fallback.
 * W3F-3 (C51, principle C21/C41): when the text key is refused too (or there is no text fallback), one last render with
 * the 1.3.6 key (author and symbol rows, without the automatic default rows; `keyLegacyFallbackEntries`) and the
 * KEY_DEFAULT_ROWS_DROPPED notice, so a figure that fitted in 1.3.6 still fits. Its refusal is the figure's refusal.
 * Row 123-C (SR-5): the chain is the one `withKeyFallback` (core/key-chain.ts) that core/estimate.ts runs too.
 */
function buildOnce(s: StudioDiagramV1, opts: DiagramBuildOptions, deps: DiagramBuildDeps): DiagramSvgResult {
  return withKeyFallback(
    s,
    () => bandOptionsOf(s, opts, resolveDiagramGrid(opts.grid)),
    (keyEntries) => buildOnceWith(s, opts, deps, keyEntries),
    (r, note) => ({ ...r, report: { ...r.report, geometry: [...(r.report.geometry ?? []), note] } }),
  );
}

function buildOnceWith(s: StudioDiagramV1, opts: DiagramBuildOptions, deps: DiagramBuildDeps, keyEntries?: readonly KeyEntry[]): DiagramSvgResult {
  // D-245: grid turunan templat (lebar sah, tinggi maks, kisi X); absen = A4.
  const grid = resolveDiagramGrid(opts.grid);
  // validate_spec + gerbang rilis (I16): pelanggaran pertama = cacat, seperti Python.
  const vIssues = deps.validate(s, {
    release: opts.release,
    ...(opts.grid ? { grid: opts.grid } : {}),
    ...(opts.caption !== undefined ? { caption: opts.caption } : {}), // row 86: DATUM-41 runs only with the caption
  });
  const fail = vIssues.find((i) => i.status === "FAIL");
  if (fail) throw new DiagramDefect(fail.detail ?? fail.checkId, { checkId: fail.checkId, pointer: fail.pointer });
  const ran = checksRunOf(vIssues);
  assertNodeSymbols(s); // row 124 (CP-45)
  const issues: LintIssue[] = [];
  if (!opts.release && s.labels_verified !== true) {
    issues.push({ checkId: "P1-labels_verified", status: "NOT_RUN", detail: "draft: release=false, gerbang labels_verified tidak dijalankan" });
  }

  // Swarm 1.3.7 row 69 (U5, spec F 2.3 step 1): title, notes, key and source bands are reserved from the spec alone,
  // BEFORE any node is placed (core/estimate.ts calls the same function with the same options). A band that cannot be
  // printed whole is refused here (DATUM-33-pita); nothing is cut or dropped.
  const bandOpts = bandOptionsOf(s, opts, grid, keyEntries);
  const bands = reserveBands(s, bandOpts);

  const sheet = new Sheet(Number(s.width_mm), undefined, grid.latticeXMm);
  const place = placeDiagram(s, sheet, deps.layouts);
  if (diagramFitActive()) reorderPlaced(s, sheet); // FIG-02b2 P1-11: hanya bila persilangan terukur
  ran.push("DATUM-37-lebar");
  const W = sheet.widthMm;

  const { paths, msgEnd } = routeFor(s, place);
  if (s.family === "sequence") {
    sheet.msgEnd = msgEnd;
    ran.push("P2-sequence-time-vertical");
    // Row 130h (F126-1): every message ends on its own target lifeline (a self-message on its sender's); refused if not.
    const off = sequenceMessageEndDefects(s.edges ?? [], (place.layout as SequenceLayout).lifelines, paths);
    if (off.length) {
      throw new DiagramDefect(`DIAGRAM DEFECT: GEOM_EDGE_END: ${off.map((d) => `${d.text} ${d.other}`).join("; ")} (P2)`, { checkId: "GEOM_EDGE_END" });
    }
  }
  // Row 57c: the lane / phase / pool decoration is built once, before the labels: the fit placement keeps label bands
  // off its rules and header texts (`fitEdgeLabels` decoration), and the sheet draws the same elements below.
  const laneDecor = laneDecorSvg(s, place, sheet, W);
  // FIG-02b: saat fit, label tepi ditempatkan tanpa tabrakan (posisi bawaan = `labelPos`).
  const fitOn = diagramFitActive();
  if (fitOn && s.family !== "graph" && s.family !== "sequence" && diagramFitRoute("lineThroughText")) {
    // FIG-02b2: rute yang turun di bawah simpul terbawah (mis. sld "ke beban") mendorong kaki ke bawah.
    const nb = Math.max(...[...sheet.nodes.values()].map((n) => n.y + n.h));
    const rb = Math.max(...paths.flatMap((p) => p.points.map(([, y]) => y)));
    if (Number.isFinite(rb) && rb > nb + 1e-6) sheet.routeBottom = rb;
  }
  const rail = pt2mm(role("evidence_rail").size);
  const origOf = (ps: readonly RoutedEdge[]): Array<[number, number]> => {
    const heads = labelHeadsOf(s, ps); // row 57c
    const dashes = labelDashOf(s, ps); // 1.2.9 row 27 (AC-A04)
    return ps.map((p, i) => {
      const lw = estTextMm(p.label, "evidence_rail");
      const [mx, my] = labelPos(p.points, [...sheet.nodes.values()], lw, rail * 1.4, heads[i], dashes[i]);
      // Row 130h (F126-1/2): a sequence self-loop or a label that would hide its sender sits above its message.
      return (s.family === "sequence" ? sequenceLabelSpot(p.points, mx, lw, heads[i], W) : null) ?? [mx, my - pt2mm(1.2)];
    });
  };
  let plan: EdgeLabelPlan | undefined;
  if (fitOn && s.family === "graph") {
    // Lembar graph (D-290) pas isi: label dijaga di dalam rentang y isi bawaan (simpul, rute,
    // pita label bawaan, zona) agar tepi atas dan tinggi lembar tidak bergeser karena label.
    const orig = origOf(paths);
    const ys: number[] = [];
    for (const nd of sheet.nodes.values()) ys.push(nd.y, nd.y + nd.h);
    for (const p of paths) for (const [, y] of p.points) ys.push(y);
    for (const [, by] of orig) ys.push(by - rail * 1.15, by + rail * 0.55);
    for (const z of s.zones ?? []) {
      const ms = (z.members ?? []).map((m) => sheet.nodes.get(m)).filter((m): m is SheetNode => m !== undefined);
      if (ms.length) ys.push(Math.min(...ms.map((m) => m.y)) - LATTICE_Y * 2, Math.max(...ms.map((m) => m.y + m.h)) + LATTICE_Y * 2);
    }
    plan = fitEdgeLabels({ s, sheet, nodes: [...sheet.nodes.values()], paths, orig, yMin: Math.min(...ys), yMax: Math.max(...ys), decoration: laneDecor });
  }
  // D-290: graph = lembar pas kotak pembatas semua unsur + rem tetap.
  const fit = s.family === "graph" ? graphFit(s, sheet, paths, plan ? planBands(plan) : undefined) : undefined;
  if (plan && fit) plan = shiftPlan(plan, fit.dy);
  // Row 57b (VIS-9, 01f §3.3, N8-266): `jumps: "off"` draws no hop; "on" or absent = today's crossingHops.
  // Row 55c (C133): a crossing on a collinear vertex of a run (vis9 at 128 mm) also hops (`jumpHops`).
  const hopped: HoppedEdge[] = jumpHops(fit ? fit.paths : paths).map((p) => (s.jumps === "off" ? { ...p, hops: [] } : p));
  const arrows = arrowsOfPaths(s, hopped); // row 57 (VIS-7): heads per drawn connector
  ran.push("DATUM-32"); // ditegakkan detur rute (gagal = lempar)

  ran.push(...tokenFloorChecks()); // DATUM-28, DATUM-27

  // Swarm 1.3.7 row 69 (U5, spec F 2.3 step 2): the foot is the reserved bands, nothing else: title (drawn as the lowest
  // foot line until `withCaptionAbove` moves it up, so its band sits in `sheet.foot` here), notes, key and source. This
  // replaces row 124's `footReserveMm`, the CAPTION_WRAP extra rows and row 54's note rows (same lines, one function).
  sheet.foot = bands.topMm + bands.footMm;
  // Row 124 (CP-28/48): the caption starts with the bold label "GAMBAR n.m" (DT-15 ID p.41).
  const capLabel = `${opts.figureLabel ?? DEFAULT_FIGURE_LABEL} ${s.id}`;
  const captionText = `${capLabel}  ${s.title}`;
  // Swarm row 165P (C205, CP-28/48): the figure's PROVENANS part after its SUMBER text (page apparatus form).
  const prov = (s.apparatus ?? "page") === "figure" && opts.provenance && opts.provenance.marks.length > 0 ? opts.provenance : undefined;
  // Row 69: title and SUMBER lines come from their bands (FIG-02b2 P2-15 wrap, fit pass only; the band holds the rows).
  const capLines = bands.title?.texts ?? [captionText];
  const srcLines = bands.source?.texts ?? [figureSourceText(s, prov)];
  if (capLines.length + srcLines.length > 2) {
    diagramFitNote("CAPTION_WRAP", `caption ${capLines.length} baris, SUMBER ${srcLines.length} baris (dibungkus ke lebar ${W} mm)`, "persingkat judul gambar (maks ~100 karakter)");
  }
  // Swarm 1.3.3 row 54 (ST-5): the author's `notes[]` are foot rows, one lattice row per printed line, in both
  // apparatus modes. Row 69: reserved in the notes band before placement (same lines, `noteBandLines`).
  const noteLines = specNoteLines(s, W, opts.noteLabel ?? DEFAULT_NOTE_LABEL);
  // Swarm 1.2.6 row 67 (T-12, N-019): apparatus furniture (caption, CATATAN, KUNCI, SUMBER lines), before edge-label notes.
  const furnitureMm = sheet.foot;
  let H = fit ? fit.contentBottom + sheet.foot + fit.pad : sheet.height();
  let notes: ReturnType<typeof noteRows> | undefined;
  let notesY0 = 0;
  if (fitOn) {
    if (!fit) {
      const nFoot = Math.round(sheet.foot / LATTICE_Y);
      const yMax = nFoot > 0 ? H - LATTICE_Y * 2 - (nFoot - 1) * LATTICE_Y - 3.0 : H;
      plan = fitEdgeLabels({ s, sheet, nodes: [...sheet.nodes.values()], paths: hopped, orig: origOf(hopped), yMax, decoration: laneDecor });
    }
    if (plan && plan.numbered.length) {
      // Baris catatan menempati posisi kaki lama; kaki turun sebanyak baris catatan.
      notes = noteRows(plan, W);
      notesY0 = (fit ? fit.contentBottom : H - LATTICE_Y * 2 - sheet.foot) + LATTICE_Y;
      sheet.foot += notes.rows * LATTICE_Y;
      H = fit ? fit.contentBottom + sheet.foot + fit.pad : sheet.height();
    }
  }
  // Swarm 1.3.3 row 40 (ST-3.1): the foot rows start below every drawn element, not only below the lowest node.
  // `zoneGeoms` is measured once here (it can add a ZONE_LABEL_CLAMP note) and drawn from below.
  const zoneGeoms = (s.zones ?? []).map((z) => {
    if (isAreaZone(s, z) || decorDrawsZones(s)) return undefined; // F11-I: an area, not a frame (bottom counted from the layout below)
    const members = (z.members ?? []).map((m) => sheet.nodes.get(m)).filter((m): m is SheetNode => m !== undefined);
    return members.length ? zoneGeom(z, members, sheet, fitOn, zoneClearOn(s)) : undefined;
  });
  const contentBottom = fit ? fit.contentBottom : H - LATTICE_Y * 2 - sheet.foot;
  // A lifeline ends one lattice row below the content, where it ended on a sheet without foot rows.
  const lifelineEnd = contentBottom + LATTICE_Y;
  // Row 69: the same lower edges feed the U5 overlap guard (`assertBandsClear`) below.
  const areaBoxes = (place.layout as { zones?: Record<string, { y: number; h: number }> }).zones ?? {}; // F11-I
  const drawnBottoms = [
    ...zoneGeoms.flatMap((g) => (g ? [g.y + g.h] : [])),
    ...(s.zones ?? []).flatMap((z) => (isAreaZone(s, z) && areaBoxes[String(z.id)] ? [areaBoxes[String(z.id)].y + areaBoxes[String(z.id)].h] : [])),
    ...(sheet.lifelines.length ? [lifelineEnd] : []),
    ...sheet.lanes.map((lane) => lane.y + lane.h),
    ...frameBottoms(s, place),
    ...hopped.flatMap((p) => p.points.map(([, y]) => y)),
    ...labelBottoms(s, hopped, plan, origOf),
  ];
  const footDrop = sheet.foot > 0 ? footDropMm(contentBottom, drawnBottoms) : 0;
  H += footDrop;
  notesY0 += footDrop;
  // Swarm 1.3.7 row 69 (U5, spec F 2.3 step 5): grow or refuse. The bands are already in H; when they push a drawing
  // that fits on its own over the text block, the heaviest band is refused (DATUM-33-pita). A drawing that is too
  // tall by itself keeps the plain DATUM-33 below.
  assertBandsFit(bands, H - furnitureMm, { maxHeightMm: grid.maxHeightMm, family: String(s.family) });
  if (H > grid.maxHeightMm + 1e-6) {
    throw new DiagramDefect(`DATUM-33: tinggi gambar ${pyFixed(H, 2)} mm melewati blok teks ${pyFixed(grid.maxHeightMm, 1)} mm (kaki aparatus ${pyFixed(furnitureMm, 2)} mm) (P8)`, {
      checkId: "DATUM-33",
    });
  }
  ran.push("DATUM-33");

  const apparatus = s.apparatus ?? "page";
  const nodes = [...sheet.nodes.values()];
  sheet.add(generatorComment(String(s.family)));
  if (apparatus === "page") sheet.add(APPARATUS_REQUIRED_COMMENT);
  // Row 124 (CP-43 / C23 check 25): define only the hatches and arrow heads this figure uses.
  // Row 165C (F113-10, CP-47): hatches are vector lines drawn with each node (core/svg.ts hatchLinesSvg), so no
  // `<pattern>` is defined any more (Chromium printed the pattern fill into the PDF as a raster image).
  sheet.addAll(
    diagramDefs({
      kinds: hopped.map((p) => p.kind),
      arrows,
      hatch45: false,
      hatch135: false,
    }),
  );
  sheet.add(paperRectSvg(W, H));
  // Swarm 1.3.7 row 86 (U5, spec F 2.3 step 6): when the SVG draws any band (title, notes, key, source), the drawing
  // and each band are their own groups: `<g data-band="drawing">` (everything after the paper rect up to the numbered
  // label notes), then `data-band="notes"`, `"key"`, `"source"`; `withCaptionAbove` puts the title lines in
  // `data-band="title"`. A figure without bands (page apparatus, no notes, no SVG key) is drawn as before, byte for byte.
  const banded = bands.title !== undefined || bands.notes !== undefined || bands.key !== undefined || bands.source !== undefined;
  if (banded) sheet.add(bandOpen("drawing"));

  // lajur akuntabilitas + pemisah rambut (P2 swimlane), urutan kemunculan lajur (row 57c: built before the labels)
  sheet.addAll(laneDecor);
  for (const ll of sheet.lifelines) {
    sheet.add(lineSvg(ll.x, ll.top, ll.x, lifelineEnd, "ink200", STROKE_HAIR, DASH_PATTERNS.dashed)); // row 40: ends above the foot rows
  }

  // zona kepercayaan: penutupan garis putus + tab label, tanpa isian (P5)
  // Swarm 1.3.3 row 42 request (drawn by row 40): every zone frame first, then per zone the plain ground of its label
  // and the label, so no frame runs through a label. A legacy flow has no ground and keeps its order (frame, label per
  // zone; frozen at its 1.2.5 bytes, C10(a), C12).
  const zoneLabels: string[] = [];
  for (const [zi, z] of (s.zones ?? []).entries()) {
    const geom = zoneGeoms[zi];
    if (isAreaZone(s, z) || decorDrawsZones(s)) continue; // F11-I: drawn by the scaleplan decor
    if (!geom) throw new DiagramDefect(`zona '${String(z.id)}' tanpa anggota dikenal (P5 trust zone)`, { checkId: "P5-zone" });
    // P2-16: label dijepit saat fit. 1.2.9 row 29 (AC-A06): pads keep ZONE_CLEAR_MM off non-members (not legacy flows).
    const { x: zx, y: zy, w: zw, h: zh, lx, ly } = geom; // row 40: measured once above (`zoneGeoms`)
    // Swarm 1.2.8 row 55b (VIS-2b, 01f §1 Group, N8-252): style "group" = BPMN group, rounded (rx 1.6 mm) dashdot;
    // absent or "zone" = today's dashed rect, byte-identical.
    const group = (z as { style?: unknown }).style === "group";
    // Swarm 1.2.8 row 55c (C133): a member on the sheet edge put the zone half a column past it (dg_topology x -5.33);
    // the rect is clipped to the figure box, half a stroke inside, only where it ran outside (others byte-identical).
    const inset = STROKE_HAIR / 2;
    const zx0 = zx < 0 ? inset : zx;
    const zy0 = zy < 0 ? inset : zy;
    const zx1 = zx + zw > W ? W - inset : zx + zw;
    const zy1 = zy + zh;
    sheet.add(
      `<rect x="${pyNum(zx0, 2)}" y="${pyNum(zy0, 2)}" width="${pyNum(zx0 === zx && zx1 === zx + zw ? zw : zx1 - zx0, 2)}" height="${pyNum(zy0 === zy ? zh : zy1 - zy0, 2)}" ${group ? 'rx="1.6" ry="1.6" ' : ""}fill="none" ` +
        `stroke="${colourOf("ink400")}" stroke-width="${pyNum(STROKE_HAIR, 2)}" stroke-dasharray="${group ? DASH_PATTERNS.dashdot : DASH_PATTERNS.dashed}"/>`,
    );
    const label = z.label !== undefined ? z.label : z.id !== undefined ? z.id : "zona";
    // row 55b: a group label sits 0.8 mm lower so its capitals clear the rounded top edge (zones: unchanged)
    const labelSvg = svgText(lx, group ? ly + 0.8 : ly, label, { role: "table_header", colourToken: "ink400", anchor: "start" });
    if (!zoneClearOn(s)) {
      sheet.add(labelSvg);
      continue;
    }
    if (geom.ground) zoneLabels.push(geom.ground);
    zoneLabels.push(labelSvg);
  }
  sheet.addAll(zoneLabels);
  // Swarm 1.3.3 row 56 (ST-5): tier labels in the band the layout reserved at the left edge (none without `tiers[]`).
  sheet.addAll(tierLabelSvgs(s, (place.layout as TierLabelLayoutExtras).tierBand, nodes));

  // Row 57c (C123 item 1): shadows of `shadowed` nodes before the connectors (a connector and its label lie over them).
  const canvas = { widthMm: W, heightMm: H };
  const shadows = nodes.map((nd) => nodeShadowSvg(nd, canvas));
  for (const sh of shadows) if (sh) sheet.add(sh);
  // konektor: semua jalur + busur dulu, baru pita knockout dan label (garis tak menimpa teks)
  const labels: Array<[number, number, string, RoutedEdge["kind"]]> = [];
  const railMm = pt2mm(role("evidence_rail").size);
  if (plan) {
    const placed = plan.placed;
    hopped.forEach((p, i) => sheet.add(edgePathSvg(p.points, p.kind, { index: i, route: routeStyleOfPath(p), arrows: arrows[i] })));
    hopped.forEach((p, i) => p.hops.forEach(([hx, hy]) => sheet.add(hopSvg(hx, hy, p.kind, arrows[i])))); // row 57b: hop stroke = weight
    hopped.forEach((p, i) => {
      const pl = placed[i];
      if (pl.leader) sheet.add(lineSvg(pl.leader[0], pl.leader[1], pl.leader[2], pl.leader[3], EDGE_KINDS[p.kind].colour, STROKE_HAIR));
      if (!noEmptyLabel(s, p.label)) sheet.addAll(edgeLabelSvg(pl.x, pl.y, pl.text, p.kind, W, pl.kw));
    });
  } else {
    const heads = labelHeadsOf(s, hopped); // row 57c
    const dashes = labelDashOf(s, hopped); // 1.2.9 row 27 (AC-A04)
    // Swarm 1.3.9 row 146 (K1-T): timeline only (its routed paths are the dependency edges): the label spot also
    // clears the lane rules. Every other family passes nothing and keeps its spot.
    const lanes: LabelLanes | undefined = s.family === "timeline" ? { rules: decorationOf(laneDecor, W).rules, lines: hopped } : undefined;
    hopped.forEach((p, i) => {
      sheet.add(edgePathSvg(p.points, p.kind, { index: i, route: routeStyleOfPath(p), arrows: arrows[i] }));
      const lw = estTextMm(p.label, "evidence_rail");
      // Row 57b (VIS-9, 01f §3.4): `label_at` = fixed centre at LABEL_AT_FRACTION of the path (no lift, never moved).
      const at = arrows[i].labelAt;
      if (at) {
        const [ax, ay] = labelAtBaseline(p.points, at);
        labels.push([ax, ay, p.label, p.kind]);
        return;
      }
      const [mx, my] = labelPos(p.points, nodes, lw, railMm * 1.4, heads[i], dashes[i], lanes);
      const [lx, ly] = (s.family === "sequence" ? sequenceLabelSpot(p.points, mx, lw, heads[i], W) : null) ?? [mx, my - pt2mm(1.2)]; // row 130h
      labels.push([lx, ly, p.label, p.kind]);
    });
    hopped.forEach((p, i) => p.hops.forEach(([hx, hy]) => sheet.add(hopSvg(hx, hy, p.kind, arrows[i])))); // row 57b: hop stroke = weight
    for (const [mx, my, lab, kind] of labels) if (!noEmptyLabel(s, lab)) sheet.addAll(edgeLabelSvg(mx, my, lab, kind, W));
  }

  // simpul + label + glif asal + tag
  // Row 165C (F113-9, CP-37): the sheet size lets nodeSvg keep every outline stroke inside the canvas.
  // 1.2.9 row 66a (gate 66 F1): a marked circle gets the connector ends, so its mark stays off a connector's axis.
  // `zoneClearOn` is false for a legacy flow (family `flow` without `direction`), frozen at its 1.2.5 bytes (C10(a), C12).
  // Each end pairs with the nearest point that differs from it (a route can repeat a vertex), so the end has a direction.
  const markEnds = zoneClearOn(s)
    ? hopped.flatMap((p) =>
        [p.points, [...p.points].reverse()].flatMap((pts) => {
          const outer = pts.find((q) => Math.hypot(q[0] - pts[0][0], q[1] - pts[0][1]) > 1e-6);
          return outer ? [[outer, pts[0]] as const] : [];
        }),
      )
    : [];
  nodes.forEach((nd, i) =>
    sheet.addAll(
      // 1.3.8 row 54a (F11-B C11b): a family node drawing first; null = the plain node.
      familyNodeSvg(s, nd, place) ??
        nodeSvg(nd, {
          index: i,
          canvas,
          ...(shadows[i] ? { shadowDrawn: true } : {}),
          ...(markEnds.length && nd.spec.mark && nd.spec.shape === "circle" ? { markEnds } : {}),
          ...(s.family === "sequence" ? { wrapOverflow: true } : {}), // 1.3.9 row 147 (K1-S-H): head label wraps when it overruns
        }),
    ),
  );

  // apparatus figure: SVG memikul caption, baris KUNCI dan SUMBER sendiri (P6)
  // D-288: baris KEY tidak digambar bila halaman mencetak baris KUNCI figur ini (satu aparatus).
  // Swarm 1.3.7 row 69 (U5): the key lines are the reserved key band's lines (pack, columns, wrap), so the drawn key
  // has exactly the rows reserved before placement. Row 86 draws the band's cells (samples, columns) in its own group.
  const hasLegend = bands.key !== undefined;
  // Row 124 (CP-46, CP-45): key = legend rows plus symbol rows; the lines are drawn top to bottom ending on `y`.
  const keyTexts = bands.key?.texts ?? [];
  const keyTextOpts = {
    role: "table_header",
    upper: false, // Swarm 1.3.3 row 43 request (ST-3.4), applied by row 54: the key prints `legend[]` as written; the label arrives in capitals
    colourToken: "ink400",
    anchor: "start",
    track: TRACK.micro_label_wider,
  } as const;
  // Swarm 1.3.7 row 96 (F3): a key with at least one sample is drawn from the band's cells (the positions reserved
  // before placement): the label, then per entry its sample (`data-key-sample`) and its label lines. A text-only key
  // keeps the single-text lines of 1.3.6, byte for byte.
  const keyCells = bands.key?.cells ?? [];
  const keyLine = (y: number): string =>
    keyCells.some((c) => c.entry.sample.kind !== "none")
      ? keyCellsSvg(keyCells, opts.keyLabel ?? BAND_DEFAULT_LABELS.key, y - (keyTexts.length - 1) * LATTICE_Y, keyTextOpts)
      : keyTexts.map((t, i) => svgText(pyInt(0), y - (keyTexts.length - 1 - i) * LATTICE_Y, t, keyTextOpts)).join("");
  // Baris kaki terbawah = tepi isi + cadangan kaki (= H - 2 kisi pada lembar Garis A).
  // Row 40: `footDrop` (already in H and notesY0) moves the whole foot block down past containers and lifelines. The
  // rows are drawn bottom-up from `foot`; a new kind of foot row adds its height to `sheet.foot` before H is computed
  // (as CAPTION_WRAP does) and takes its place in this chain. The clearance needs no change: it places the first row.
  if (notes) sheet.addAll(notes.svg(notesY0)); // FIG-02b: catatan label tepi bernomor
  if (banded) sheet.add(BAND_CLOSE); // row 86: the numbered label notes are the last part of the drawing (spec F 2.3 step 6)
  let foot = fit ? fit.contentBottom + footDrop + sheet.foot : H - LATTICE_Y * 2;
  // Swarm 1.3.3 row 54 (ST-5): the author's note rows, above the key (gap matrix line 65: "a note line above the key
  // row") and below the engine-made label notes. Order top to bottom: numbered label notes, CATATAN, KUNCI, SUMBER
  // (then the caption, which `withCaptionAbove` moves above the drawing). They are added to the sheet before the rows
  // below them, so the key lines stay the last texts of the document (readers take "the key line and what follows").
  if (noteLines.length) {
    const below = (apparatus === "figure" ? capLines.length + srcLines.length : 0) + (hasLegend ? keyTexts.length : 0);
    const last = foot - below * LATTICE_Y; // baseline of the last note line
    sheet.add(bandOpen("notes")); // row 86
    noteLines.forEach((line, i) => {
      const el = svgText(pyInt(0), last - (noteLines.length - 1 - i) * LATTICE_Y, line.text, { role: "source_line", upper: false, colourToken: "ink400", anchor: "start" }); // as written
      sheet.add(el.replace(/^<text /, `<text ${NOTE_MARK_ATTR}="${line.note}" `));
    });
    sheet.add(BAND_CLOSE);
  }
  if (apparatus === "figure") {
    for (let i = capLines.length - 1; i >= 0; i--) {
      const capOpts = { role: "caption", colourToken: "ink700", anchor: "start" } as const;
      // Swarm row 165P: caption lines are marked so `withCaptionAbove` can move them above the drawing.
      const el = i === 0 ? captionSvg(pyInt(0), foot, capLines[i], capLabel, capOpts) : svgText(pyInt(0), foot, capLines[i], capOpts);
      sheet.add(el.replace(/^<text /, `<text ${CAPTION_MARK_ATTR} `));
      foot -= LATTICE_Y;
    }
    // Swarm row 165P (C205, CP-28/48): the page apparatus order under the drawing, KUNCI then SUMBER/PROVENANS
    // (html/tables/figure.ts "Caption di atas, baris KUNCI lalu SUMBER/PROVENANS di bawah"): SUMBER is the lowest line
    // once the caption has moved above the drawing (`withCaptionAbove`); before, SUMBER sat above the key.
    sheet.add(bandOpen("source")); // row 86
    srcLines.forEach((line, i) => {
      const el = svgText(pyInt(0), foot - (srcLines.length - 1 - i) * LATTICE_Y, line, { role: "source_line", colourToken: "ink400", anchor: "start" });
      sheet.add(prov ? provenanceTspans(el, prov) : el);
    });
    sheet.add(BAND_CLOSE);
    foot -= LATTICE_Y * srcLines.length;
    if (hasLegend) sheet.addAll([bandOpen("key"), keyLine(foot), BAND_CLOSE]); // row 86: the key lines stay the last texts
  } else if (hasLegend) {
    sheet.addAll([bandOpen("key"), keyLine(foot), BAND_CLOSE]);
  }
  if (fit || footDrop > 0) sheet.fixHeight(H); // akar SVG memakai tinggi lembar pas (D-290); row 40: or the lowered foot
  // Swarm 1.3.7 row 69 (U5, spec F 2.7): y-interval guard before the SVG is written. The first band row sits
  // `furnitureMm / LY` rows above the lowest foot baseline; its text top is FOOT_ROW_RISE_EM above that baseline. The
  // drawing (nodes, connectors, label bands, zones, lanes, frames, lifelines, numbered label notes) must end above it;
  // in a figure the drawing starts at y >= 0 (the title band above it is added by `withCaptionAbove`).
  if (furnitureMm > 0) {
    const lowest = fit ? fit.contentBottom + footDrop + sheet.foot : H - LATTICE_Y * 2;
    const footTopMm = lowest - (Math.round(furnitureMm / LATTICE_Y) - 1) * LATTICE_Y - FOOT_ROW_RISE_EM * pt2mm(role("table_header").size);
    const ys = [...nodes.flatMap((n) => [n.y, n.y + n.h]), ...hopped.flatMap((p) => p.points.map(([, y]) => y))];
    const yMax = Math.max(...ys, ...drawnBottoms, ...(notes && notes.rows > 0 ? [notesY0 + (notes.rows - 1) * LATTICE_Y] : []));
    assertBandsClear({ footTopMm, ...(bands.title ? { titleBottomMm: 0 } : {}) }, yMax, ys.length ? Math.min(...ys) : 0);
  }
  const svg = sheet.toSvg();
  if (fit) assertInsideSheet(svg, H, furnitureMm);

  // DATUM-25 dari SVG NYATA (IP-39b, S84 #2): semua fill/stroke tercetak di luar
  // <defs> + definisi yang dirujuk, kertas dibuang. DEVIASI SENGAJA dari Garis A,
  // yang menghitung dari model token tidak lengkap (label ink900 dan garis luar
  // shadowed ink200 tak terhitung) sehingga 6 warna bisa lulus batas 5.
  // Swarm 1.3.3 row 57 (ST-6): the count is the colour budget of the printed values: fill and accent colours once each,
  // the neutral ink once (line patterns in ink are not colours), value-origin marks not counted.
  const used = svgColourValues(svg); // printed values, reported as before (`colourValues`, `nColour`)
  const budget = svgColourBudget(svg);
  if (budget.count > LIMITS.max_colour_values) {
    throw new DiagramDefect(
      // Swarm 1.2.6 row 62 (T-06): name each counted value, its sources and the remainder.
      `DATUM-25: ${budget.count} nilai warna dalam satu gambar, maksimum ${LIMITS.max_colour_values} (temuan E-16: plafon ini nyata) (P5/P8); ${colourBudgetDetail(budget, diagramColourSources(s, sheet), LIMITS.max_colour_values)}`,
      { checkId: "DATUM-25" },
    );
  }
  ran.push("DATUM-25");

  // DATUM-29/30 pada keluaran sendiri; caption dibandingkan dalam bentuk ter-escape.
  if (apparatus === "figure") {
    // Row 124: the caption label sits in its own <tspan>; compare against the text without tspan tags.
    const plain = svg.replace(/<\/?tspan\b[^>]*>/g, "");
    if (!svg.includes("SUMBER") || !capLines.every((l) => plain.includes(escText(l)))) {
      throw new DiagramDefect("DATUM-29/30: apparatus figure tanpa caption bernomor atau baris SUMBER di SVG (P6/P8)", { checkId: "DATUM-29/30" });
    }
  } else if (!svg.includes("DATUM-APPARATUS-REQUIRED")) {
    throw new DiagramDefect("DATUM-36 kewajiban apparatus tidak tercatat pada apparatus page (P6)", { checkId: "DATUM-36" });
  }
  ran.push("DATUM-29/30");

  return {
    svg,
    widthMm: W,
    heightMm: H,
    report: {
      checksRun: ran,
      issues,
      colourValues: used,
      nColour: used.length,
      nHops: hopped.reduce((a, p) => a + p.hops.length, 0),
      nNodes: nodes.length,
      nEdges: paths.length,
      apparatus,
      family: s.family,
      // Swarm 1.2.7 row 36b (T-12, N7-138): furniture counts for the stand-alone figure (feeds N7-068).
      // Row 54: `noteLines` only when the spec has printed notes, so a report without notes is unchanged.
      ...(apparatus === "figure"
        ? { furniture: { keyLines: keyTexts.length, sourceLines: srcLines.length, heightMm: furnitureMm, ...(noteLines.length ? { noteLines: noteLines.length } : {}), bands: furnitureBands(bands) } }
        : {}),
      // Swarm 1.3.7 row 69: notices of this render (KEY_LAYOUT, TIER_NUMBER_DROPPED); `buildDiagramSvgWith` carries them
      // past the fit pass into `report.geometry`.
      // Row 86: plus validateSpec's DATUM-40/41 REPORT entries (C28).
      // W3F-4 (C57): plus CAPTION_WRAP when the title wrapped outside the fit pass (`captionWrapNote`).
      ...(buildNotices(bands, place, vIssues, fitOn ? undefined : captionWrapNote(capLines.length, srcLines.length, W)).length
        ? { geometry: buildNotices(bands, place, vIssues, fitOn ? undefined : captionWrapNote(capLines.length, srcLines.length, W)) }
        : {}),
    },
  };
}

/**
 * Swarm 1.3.7 W3F-4 (C57, F102-2): the title band now wraps in every render (core/bands.ts `textBand`), so a long title
 * no longer needs the fit pass, whose `diagramFitNote("CAPTION_WRAP", ...)` is the only place the notice was written.
 * Outside the fit pass the render carries the same REPORT itself (same checkId, detail and suggest, so a fit render's
 * note and this one are one entry); undefined when caption and SUMBER are one line each, as before.
 */
function captionWrapNote(capLines: number, srcLines: number, W: number): DiagramGeometryIssue | undefined {
  if (capLines + srcLines <= 2) return undefined;
  const suggest = "persingkat judul gambar (maks ~100 karakter)";
  const detail = `caption ${capLines} baris, SUMBER ${srcLines} baris (dibungkus ke lebar ${W} mm)`;
  return { checkId: "CAPTION_WRAP", status: "REPORT", detail: `${detail}; saran: ${suggest}`, suggest };
}

/**
 * Swarm 1.3.7 row 96 (F3, spec F section 5): the key band drawn from its cells. `y0` = baseline of the first key line.
 * The label (KETERANGAN / KEY) starts the first line; each cell prints its sample at `xMm` and its label lines
 * `KEY_SAMPLE_MM + KEY_SAMPLE_GAP_MM` to the right (a text-only entry prints its label at `xMm`). Positions and widths
 * are the ones `reserveBands` measured, so the entries cannot overlap each other or the sheet edge.
 */
function keyCellsSvg(cells: readonly KeyCell[], label: string, y0: number, textOpts: Parameters<typeof svgText>[3]): string {
  const out = [svgText(pyInt(0), y0, label, textOpts)];
  for (const c of cells) {
    const sample = keySampleSvg(c.entry.sample, c.xMm, y0 + c.row * LATTICE_Y);
    if (sample) out.push(`<g data-key-sample="${escAttr(c.entry.symbol)}">${sample}</g>`);
    const lx = sample ? c.xMm + KEY_SAMPLE_MM + KEY_SAMPLE_GAP_MM : c.xMm;
    c.lines.forEach((t, k) => out.push(svgText(lx, y0 + (c.row + k) * LATTICE_Y, t, textOpts)));
  }
  return out.join("");
}

/**
 * Row 96 (F3): one 6 mm sample at `x`, on the key line with baseline `base`, in the colours the drawing already prints
 * (connector kind colour and dash, node stroke token and hatch, mark colour, library symbol), so DATUM-25 is unchanged.
 * A line sits 0.70 mm above the baseline, its dash pattern centred on the sample (row 85 / C29: the DOCX phase
 * `d0 - (6 - (period - d0)) / 2`, so the 7.1 mm dashes of alert and verify still show a gap). A box or glyph is 3 mm high
 * and starts at the key text's cap rise (`FOOT_ROW_RISE_EM` of the role), so it never reaches above the key line into
 * the drawing (row 40 clearance; decision R96-2). "" = no sample (text-only entry, or an unknown symbol).
 * Row 123-C (SR-4): the numbers, tokens, dash phase, hatch and glyph size come from core/key-sample.ts `keySamplePaint`
 * (shared with the HTML and DOCX keys); this function only places and serialises them.
 */
function keySampleSvg(sample: KeySample, x: number, base: number): string {
  const p = keySamplePaint(sample);
  if (!p) return "";
  const W = p.widthMm;
  const H = p.heightMm;
  const top = base - FOOT_ROW_RISE_EM * pt2mm(role("table_header").size);
  if (p.kind === "line") {
    const y = pyNum(base - KEY_SAMPLE_LINE_RISE_MM, 2);
    const dashAttr = p.dash ? ` stroke-dasharray="${p.dash}" stroke-dashoffset="${pyNum(p.dashOffsetMm, 2)}"` : "";
    return `<line x1="${pyNum(x, 2)}" y1="${y}" x2="${pyNum(x + W, 2)}" y2="${y}" fill="none" stroke="${colourOf(p.colourToken)}" stroke-width="${pyNum(p.strokeWidthMm, 2)}"${dashAttr}/>`;
  }
  if (p.kind === "box") {
    const sw = p.strokeWidthMm;
    const hatch = p.hatchAngle === null ? "" : hatchLinesSvg(x + sw, top + sw, W - 2 * sw, H - 2 * sw, p.hatchAngle as 45 | 135);
    return `${hatch}<rect x="${pyNum(x + sw / 2, 2)}" y="${pyNum(top + sw / 2, 2)}" width="${pyNum(W - sw, 2)}" height="${pyNum(H - sw, 2)}" fill="none" stroke="${colourOf(p.strokeToken as string)}" stroke-width="${pyNum(sw, 2)}"/>`;
  }
  if (p.kind === "mark") {
    return `<text x="${pyNum(x + W / 2, 2)}" y="${pyNum(top + H / 2 + p.sizeMm * 0.35, 2)}" font-family="${escAttr(String(FACES.mono))}" font-size="${pyNum(p.sizeMm, 3)}" fill="${colourOf(p.fillToken)}" text-anchor="middle">${escText(p.glyph)}</text>`;
  }
  // A library symbol (row 124); the build refused unknown ids earlier.
  const markup = p.markup.replace(/stroke-width="([\d.]+)"/g, (_m, w: string) => `stroke-width="${pyNum(Number(w) / p.scale, 3)}"`);
  return `<g transform="translate(${pyNum(x + (W - H) / 2, 2)} ${pyNum(top, 2)}) scale(${Math.round(p.scale * 10000) / 10000})">${markup}</g>`;
}

/** Swarm 1.3.7 row 69 (spec F 2.3 step 7): the band line counts in the furniture report (figure apparatus). */
function furnitureBands(b: FigureBands): NonNullable<NonNullable<DiagramBuildReport["furniture"]>["bands"]> {
  return {
    ...(b.title ? { title: { lines: b.title.lines } } : {}),
    ...(b.notes ? { notes: { lines: b.notes.lines } } : {}),
    ...(b.key ? { key: { lines: b.key.lines, columns: b.key.columns ?? 0, escape: b.key.escape } } : {}),
    ...(b.source ? { source: { lines: b.source.lines } } : {}),
  };
}

/** Row 69: REPORT notices of one render: KEY_LAYOUT (key on more than one line) and row 98b's TIER_NUMBER_DROPPED. */
function buildNotices(b: FigureBands, place: Placement, vIssues: readonly LintIssue[] = [], captionWrap?: DiagramGeometryIssue): DiagramGeometryIssue[] {
  // 1.3.8 F11-I (row 72 request, F11-B 3.4.4): a shrunk scaleplan's SCALE_RATIO_DROPPED (built by layout-d/scaleplan.ts).
  const sp = (place.layout as { scaleplan?: { notice?: { checkId: string; detail: string; suggest: string } } }).scaleplan?.notice;
  const scaleNote = sp ? ({ checkId: sp.checkId, status: "REPORT", detail: sp.detail, suggest: sp.suggest } as DiagramGeometryIssue) : undefined;
  return [captionWrap, keyLayoutNote(b.key), tierNumberingNote((place.layout as TierLabelLayoutExtras).tierBand), scaleNote]
    .flatMap((n): DiagramGeometryIssue[] => (n ? [n] : []))
    .concat(specNotices(vIssues));
}

/**
 * Swarm 1.3.7 row 86 (requests row 89 / C28 and row 97): validateSpec's DATUM-40 (key labels) and DATUM-41 (title)
 * REPORT entries travel as notices in `report.geometry`, NOT in `issues` (the contract `issues == []` per fixture), so the
 * preview shows them; the figure is drawn and its SVG bytes do not depend on them.
 */
const SPEC_NOTICE_SUGGEST: Readonly<Record<string, string>> = Object.freeze({
  "DATUM-40": "isi legend[] dengan {symbol, label} untuk setiap makna yang dipakai gambar (GD-06-22)",
  "DATUM-41": "tulis judul sebagai satu kalimat simpulan yang dibaca pembaca dari gambar (GD-02-01)",
  // Swarm 1.3.8 row 54c (F11-A C-17): one hint per F11 code. 42-48 are refusals (their FAIL text carries the same hint;
  // listed so every DATUM code has its text here); 49 is a REPORT and travels as a notice like 40 and 41.
  "DATUM-42": "beri interlok hanya antara dua perangkat hubung bersebelahan pada satu tingkat (GD-10-04)",
  "DATUM-43": "susun SLD dari atas ke bawah: sumber di atas, rel sendirian pada tingkatnya, beban di bawah (GD-10-07)",
  "DATUM-44": "tulis first, last dan splits[].at sebagai nomor pesan 1..n; splits hanya untuk alt dan par",
  "DATUM-45": "buat fragmen bersarang atau terpisah, paling dalam 3 tingkat",
  "DATUM-46": "beri guard pada setiap operan alt, pada opt dan pada loop",
  "DATUM-47": "buat satu akar, tiap simpul lain tepat satu induk, konektor induk -> anak dengan label kosong",
  "DATUM-48": "beri gate_type pada setiap simpul dengan 2 anak atau lebih; prob pada semua daun atau tidak satu pun",
  "DATUM-49": "isi setiap U kosong dengan simpul Panel penutup (GD-09-09)",
});
function specNotices(vIssues: readonly LintIssue[]): DiagramGeometryIssue[] {
  return vIssues
    .filter((i) => i.status === "REPORT" && SPEC_NOTICE_SUGGEST[i.checkId] !== undefined)
    .map((i) => ({ ...i, suggest: SPEC_NOTICE_SUGGEST[i.checkId] }));
}

/**
 * Swarm 1.2.8 row 57 (VIS-7, 01f §5.2): the arrowheads of each drawn connector from its spec edge. Routers keep the
 * spec order; a path whose ends differ from the edge at its index (a router that reorders) takes the first unused edge
 * with the same ends and kind. No match = the kind head (today's drawing).
 */
function arrowsOfPaths(s: StudioDiagramV1, paths: readonly HoppedEdge[]): EdgeArrows[] {
  // Row 57b: the matching lives in core/svg.ts `edgeArrowsOfPaths` (shared with the label placement).
  return edgeArrowsOfPaths(s.edges ?? [], paths);
}
