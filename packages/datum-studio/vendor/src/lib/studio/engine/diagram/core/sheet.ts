/**
 * Permukaan gambar diagram dalam mm (port `class Sheet`, `_node_size`,
 * `_foot_lines`, `_foot_reserve_mm`, `node_stroke_token` dan kunci-kisi
 * DATUM-37 dari `build_svg`; `datum_diagram.py:391-449, 1127-1141, 1363-1372`).
 *
 * 1 satuan SVG = 1 mm (E-08). Kisi 10,6667 x 4,7625 mm (`LATTICE_X` = 128/12,
 * `LATTICE_Y` = 13,5 pt). Simpul disimpan dalam `Map` agar urutan sisip Python
 * (dict) terjaga, termasuk id berbentuk angka.
 *
 * Kontrak tata letak (S27-S29): fungsi layout menerima `Sheet` ini (sebagai
 * `DiagramSheet`), menempatkan simpul lewat `placeNode` dalam urutan Python,
 * mengisi `lanes`/`lifelines`/`bus`/`msgY`/`msgStep`/`gutterW`/`rackX`/`rowpack`
 * seperti atribut Python, lalu mengembalikan `sheet.toLayoutResult()`.
 */
import type { DiagramBox, DiagramNode, DiagramSheet, LayoutResult, StudioDiagramV1 } from "../../../contract";
import { diagramLegendTexts } from "../../../contract/types/diagram";
import { DiagramDefect } from "./defect";
import { pyFixed, pyNum } from "./pyfmt";
import { nodeSize as latticeNodeSize, sheetHeight } from "./geometry";
import { LATTICE_X, LATTICE_Y, pt2mm, role, snap, snapCeil, snapFloor, TRACK } from "./tokens";
import { measure, wrap } from "../../chart/core/textfit";
// Row 87: key.ts -> bands.ts -> sheet.ts is a cycle; sheet.ts uses key.ts only inside functions, so it is safe.
import { type AutoKeyOptions, autoKeyEntries, type KeySample } from "./key";

export interface SheetNode extends DiagramBox {
  id: string;
  spec: DiagramNode;
  /** Tingkat (layered) sebagai string, seperti Python. */
  tier?: string;
}

export interface SheetLane {
  name: string;
  y: number;
  h: number;
}

export interface SheetLifeline {
  x: number;
  top: number;
}

/**
 * Swarm 1.2.6 row 59 (register N-016): minimum distance (mm) between any node outline and each
 * canvas side for `graph` (any `col`, 0 included) and ranked `flow`.
 */
export const GRAPH_EDGE_INSET_MM = 2;

/**
 * Row 59 (T-02): set by a layout on the sheet to ask for the edge inset after `snapToLattice`.
 * `groupOf` maps a node id to the index named in a refusal: the graph `col` or the flow rank.
 */
export interface SheetEdgeInset {
  unit: "kolom" | "rank";
  groupOf: ReadonlyMap<string, number>;
}

export class Sheet implements DiagramSheet {
  /** Kisi horizontal (mm): `LATTICE_X` (A4) atau `grid.latticeXMm` turunan templat (D-245). */
  readonly colMm: number;
  readonly rowMm = LATTICE_Y;
  readonly widthMm: number;
  /** Simpul terpasang, urutan sisip = urutan Python `sheet.nodes`. */
  readonly nodes = new Map<string, SheetNode>();
  readonly zones: DiagramBox[] = [];
  readonly lanes: SheetLane[] = [];
  readonly lifelines: SheetLifeline[] = [];
  bus: { y: number; id: string } | null = null;
  /** Tepi atas isi (2 kisi vertikal). */
  top = LATTICE_Y * 2;
  /** Cadangan kaki apparatus (mm), diisi build/estimate. */
  foot = 0;
  /** FIG-02b2: tepi bawah rute konektor (hanya diisi saat fit bila rute menembus kaki). */
  routeBottom?: number;
  /** Atribut opsional tata letak (padanan `getattr(sheet, ...)` Python). */
  msgY?: number;
  msgStep?: number;
  msgEnd?: number | null;
  /** Swarm 1.3.8 row 63: sequence fragment rows of the layout (absent = uniform `msgY + i * msgStep`). */
  messageYs?: number[];
  /**
   * Swarm 1.3.8 F11-I (row 71 request): boxes drawn to scale (scaleplan metres, rack U); `snapToLattice` keeps them as
   * placed. `contentBottom` = lowest drawn element below the boxes (scale bar, scale text, rack totals), counted by
   * `height()`, so the estimate (applyLayout) measures what the build (place.ts) measures.
   */
  trueScale?: boolean;
  contentBottom?: number;
  gutterW?: number;
  rackX?: number;
  rowpack?: { baseline_hits: number; rounds: number; strategy: string; pitch_mm: number };
  /** Row 59 (T-02): edge inset request of the layout (graph, ranked flow); absent = no translate. */
  edgeInset?: SheetEdgeInset;
  /** Row 59: translate applied by the last `snapToLattice` (undone before a repeated snap). */
  private insetDx = 0;
  private fixedHeight?: number;
  private readonly elements: string[] = [];

  /**
   * `heightMm` opsional: bila tidak diberikan, tinggi = `height()` (Python).
   * `colMm` opsional (D-245): kisi horizontal turunan templat; bawaan `LATTICE_X`.
   */
  constructor(widthMm: number, heightMm?: number, colMm: number = LATTICE_X) {
    this.widthMm = Number(widthMm);
    this.colMm = colMm;
    if (heightMm !== undefined && Number.isFinite(heightMm) && heightMm > 0) this.fixedHeight = heightMm;
  }

  /**
   * D-290: kunci tinggi lembar hasil penyesuaian kotak pembatas (graph) agar
   * akar SVG (`rootOpenTag`) = tinggi yang dipakai kertas dan kaki aparatus.
   */
  fixHeight(heightMm: number): void {
    if (Number.isFinite(heightMm) && heightMm > 0) this.fixedHeight = heightMm;
  }

  /** Alias Python `sheet.W`. */
  get W(): number {
    return this.widthMm;
  }

  get heightMm(): number {
    return this.fixedHeight ?? this.height();
  }

  /** Tinggi lembar (Python `Sheet.height`): kunci kisi + 2 kisi + cadangan kaki. */
  height(): number {
    const nodes = this.contentBottom === undefined ? this.nodes.values() : [...this.nodes.values(), { y: this.contentBottom, h: 0 }]; // F11-I
    const h = sheetHeight({ y: LATTICE_Y, top: this.top }, nodes, this.lanes, this.msgEnd, this.foot);
    if (this.routeBottom === undefined) return h;
    // FIG-02b2: rute di bawah simpul terbawah -> kaki turun agar baris kaki tidak ditembus rute.
    const floor = snapCeil(this.routeBottom, LATTICE_Y) + LATTICE_Y;
    return Math.max(h, sheetHeight({ y: LATTICE_Y, top: this.top }, [{ y: floor, h: 0 }], [], undefined, this.foot));
  }

  /** Pasang/ganti simpul (padanan `sheet.nodes[id] = {...}`; posisi sisip lama dipertahankan). */
  placeNode(node: SheetNode): SheetNode {
    this.nodes.set(node.id, node);
    return node;
  }

  /** Tambah satu elemen SVG (string; boleh berisi beberapa tag seperti Python). */
  add(svgElement: string): void {
    this.elements.push(svgElement);
  }

  addAll(svgElements: readonly string[]): void {
    for (const e of svgElements) this.elements.push(e);
  }

  /** Elemen yang sudah ditambahkan (salinan). */
  elementList(): string[] {
    return [...this.elements];
  }

  /** Tag root SVG Garis A (mm, E-08). */
  rootOpenTag(heightMm: number = this.heightMm): string {
    const w = pyNum(this.widthMm, 3);
    const h = pyNum(heightMm, 3);
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}mm" height="${h}mm" viewBox="0 0 ${w} ${h}" version="1.1">`;
  }

  /**
   * Dokumen SVG: deklarasi XML, root mm, elemen sesuai urutan `add`, `</svg>`,
   * digabung "\n" plus "\n" akhir (sama dengan `"\n".join(out) + "\n"`).
   */
  toSvg(): string {
    const out = ['<?xml version="1.0" encoding="UTF-8"?>', this.rootOpenTag(), ...this.elements, "</svg>"];
    return `${out.join("\n")}\n`;
  }

  /**
   * Kunci kisi + clamp lebar + DATUM-37 (blok `build_svg` 1127-1141). Rel bus
   * memang selebar lembar. Mengembalikan id cek `DATUM-37-lebar`.
   */
  snapToLattice(): "DATUM-37-lebar" {
    const lx = this.colMm;
    // Swarm 1.2.6 row 59 (T-02): a repeated snap starts from the lattice positions, not the inset ones.
    if (this.insetDx !== 0) {
      for (const nd of this.nodes.values()) if (nd.spec.shape !== "bus") nd.x -= this.insetDx;
      this.insetDx = 0;
    }
    for (const nd of this.nodes.values()) {
      if (!this.trueScale) {
        nd.x = snap(nd.x, lx);
        nd.y = snap(nd.y, LATTICE_Y);
        nd.w = snap(nd.w, lx);
        nd.h = snap(nd.h, LATTICE_Y);
      }
      if (nd.spec.shape !== "bus" && !this.trueScale) {
        const avail = snapFloor(this.widthMm - nd.x, lx);
        if (nd.w > avail) nd.w = avail;
      }
      if (nd.x < -1e-6 || nd.x >= this.widthMm || nd.w <= 0 || nd.x + nd.w > this.widthMm + 1e-6) {
        throw new DiagramDefect(
          `DATUM-37-sheet: simpul ${nd.id} keluar lebar lembar (${pyFixed(nd.x, 3)}..${pyFixed(nd.x + nd.w, 3)} dari ${pyFixed(this.widthMm, 1)} mm) (P8)`,
          { checkId: "DATUM-37-sheet" },
        );
      }
    }
    this.applyEdgeInset();
    return "DATUM-37-lebar";
  }

  /**
   * Swarm 1.2.6 row 59 (T-02, register N-016, 01_specs 4.R1): for a sheet whose layout set
   * `edgeInset` (graph; ranked flow), every node outline keeps `GRAPH_EDGE_INSET_MM` to both canvas
   * sides. Realised as ONE uniform translate of the whole placed content after the lattice snap
   * (lattice spacing unchanged): content already inside the inset is left untouched (byte-identical),
   * otherwise it is centred. Content wider than W - 2 x inset is refused `DATUM-37-lebar` naming the
   * column (graph) or rank (flow) index with the measured width and the numeric limit.
   */
  private applyEdgeInset(): void {
    const ei = this.edgeInset;
    if (!ei) return;
    const nodes = [...this.nodes.values()].filter((nd) => nd.spec.shape !== "bus");
    if (nodes.length === 0) return;
    const inset = GRAPH_EDGE_INSET_MM;
    const W = this.widthMm;
    const limit = W - 2 * inset;
    let minX = Infinity;
    let maxR = -Infinity;
    let rightmost = nodes[0];
    const extent = new Map<number, [number, number]>();
    for (const nd of nodes) {
      minX = Math.min(minX, nd.x);
      if (nd.x + nd.w > maxR) {
        maxR = nd.x + nd.w;
        rightmost = nd;
      }
      const g = ei.groupOf.get(nd.id);
      if (g === undefined) continue;
      const e = extent.get(g);
      extent.set(g, e ? [Math.min(e[0], nd.x), Math.max(e[1], nd.x + nd.w)] : [nd.x, nd.x + nd.w]);
    }
    const content = maxR - minX;
    if (content > limit + 1e-6) {
      // The group that alone is too wide (a crowded rank) is named first; else the group whose node
      // reaches furthest right (the column that pushes the graph past the limit).
      let idx = ei.groupOf.get(rightmost.id);
      let widest = limit + 1e-6;
      for (const [g, [a, b]] of extent) {
        if (b - a > widest) {
          widest = b - a;
          idx = g;
        }
      }
      const what = ei.unit === "kolom" ? "kolom graph" : "rank";
      throw new DiagramDefect(
        `DATUM-37: ${what} ${idx ?? "?"} melewati inset tepi ${inset} mm: isi ${pyFixed(content, 3)} mm > batas ${pyFixed(limit, 3)} mm ` +
          `(lebar ${pyFixed(W, 1)} mm - 2 x ${inset} mm) — kurangi ${ei.unit === "kolom" ? "kolom" : "simpul per rank"} atau persempit label (P8, T-02)`,
        { checkId: "DATUM-37-lebar" },
      );
    }
    if (minX >= inset - 1e-6 && maxR <= W - inset + 1e-6) return;
    const dx = (W - content) / 2 - minX;
    for (const nd of nodes) nd.x += dx;
    this.insetDx = dx;
  }

  /** Ringkasan kontrak `LayoutResult` dari keadaan lembar. */
  toLayoutResult(): LayoutResult {
    const nodes: Record<string, DiagramBox> = {};
    for (const n of this.nodes.values()) nodes[n.id] = { x: n.x, y: n.y, w: n.w, h: n.h };
    const res: LayoutResult = { nodes, widthMm: this.widthMm, heightMm: this.height() };
    if (this.lanes.length > 0) {
      const lanes: Record<string, DiagramBox> = {};
      for (const l of this.lanes) lanes[l.name] = { x: 0, y: l.y, w: this.widthMm, h: l.h };
      res.lanes = lanes;
    }
    return res;
  }

  /**
   * Isi lembar dari `LayoutResult` bila fungsi layout tidak memasang simpul
   * lewat `placeNode`. Urutan simpul = urutan kunci objek hasil. Data samping
   * tata letak (urutan lajur, garis kehidupan, parit, baris waktu sequence)
   * disalin seperti `build/place.ts` agar `estimate` = build (IP-39b: tanpa
   * ini estimate sequence tanpa garis kehidupan ink200 dan tinggi salah).
   */
  applyLayout(res: LayoutResult, spec: StudioDiagramV1): void {
    const r = res as LayoutResult & {
      laneOrder?: string[];
      lifelines?: Array<{ x: number; top: number }>;
      gutterMm?: number;
      msgY?: number;
      msgStep?: number;
      messageYs?: number[];
    };
    if (this.nodes.size === 0) {
      const byId = new Map<string, DiagramNode>();
      for (const n of spec.nodes ?? []) byId.set(String(n.id), n);
      for (const [id, b] of Object.entries(r.nodes ?? {})) {
        const sn = byId.get(id);
        if (!sn) continue;
        this.placeNode({ id, spec: sn, x: b.x, y: b.y, w: b.w, h: b.h });
      }
    }
    if (this.lanes.length === 0 && r.lanes) {
      const lanes = r.lanes;
      for (const name of r.laneOrder ?? Object.keys(lanes)) {
        const b = lanes[name];
        if (b) this.lanes.push({ name, y: b.y, h: b.h });
      }
    }
    if (this.lifelines.length === 0 && Array.isArray(r.lifelines)) {
      for (const l of r.lifelines) this.lifelines.push({ x: l.x, top: l.top });
    }
    if (this.gutterW === undefined && typeof r.gutterMm === "number") this.gutterW = r.gutterMm;
    if (this.msgY === undefined && typeof r.msgY === "number") this.msgY = r.msgY;
    if (this.msgStep === undefined && typeof r.msgStep === "number") this.msgStep = r.msgStep;
    if (this.messageYs === undefined && Array.isArray(r.messageYs)) this.messageYs = [...r.messageYs]; // row 63
    const ts = r as { trueScale?: unknown; contentBottomMm?: unknown }; // F11-I (row 71): scaleplan, rack elevation
    if (ts.trueScale === true) this.trueScale = true;
    if (this.contentBottom === undefined && typeof ts.contentBottomMm === "number") this.contentBottom = ts.contentBottomMm;
  }
}

/**
 * Ukuran simpul (`_node_size`) pada kisi inti: lebar kelipatan kisi, satu lebar
 * per tingkat bila `tierNodes` diberikan; tinggi kelipatan baseline (3 unit +
 * sub + tag). Implementasi tunggal di `geometry.ts` (S84 #7).
 */
export function nodeSize(n: DiagramNode, tierNodes?: readonly DiagramNode[]): [number, number] {
  return latticeNodeSize(n, { x: LATTICE_X, y: LATTICE_Y }, tierNodes);
}

/**
 * D-288 (FIX-B2 lanjutan; satu aparatus, D-145/RQ-10): sinyal compose bahwa
 * HALAMAN mencetak baris KUNCI figur ini (blok punya `keyRow`). Medan ini
 * dipasang `services/compose/blocks.ts` pada spec terkomposisi, di luar kontrak
 * `studio.diagram/v1` (dibaca defensif, seperti `sld.multiBus` sebelum
 * kontrak); agen tidak pernah mengirimnya.
 */
export interface DiagramPageKeySignal {
  keyRowOnPage?: boolean;
}

/** Halaman mencetak baris KUNCI figur ini (sinyal compose `keyRowOnPage === true`). */
export function keyRowOnPage(spec: object): boolean {
  return (spec as DiagramPageKeySignal).keyRowOnPage === true;
}

/**
 * Swarm patch (row 124, CP-45; manual Rev A Table 10.1 and SM-01/03/04, ID p.63, 66): symbol id a
 * node asks to be drawn with (`symbol`, e.g. `iec:battery`). Row 124b added the optional field to
 * `studio.diagram/v1` (`DiagramNode.symbol`); still read defensively (engine callers may pass
 * unvalidated specs), and the value is only trusted after `canonicalSymbolId` in the build.
 */
export function nodeSymbolId(n: object): string | undefined {
  const v = (n as { symbol?: unknown }).symbol;
  return typeof v === "string" && v.trim() !== "" ? v.trim().toLowerCase() : undefined;
}

/**
 * Swarm 1.3.7 row 87 (spec F 3.4 last paragraph, F1): the key rows the figure prints = the label texts of the
 * automatic key (`autoKeyEntries`, core/key.ts, row 70): detected meanings first (lines, boxes, symbols, marks),
 * each labelled by the author (`{symbol,label}` or a legacy string naming it by word, printed whole) or by its
 * default label, then unmatched author objects, then unmatched legacy strings in the author's order. A symbol row
 * reads as in row 124 ("<id> = <nama> (<standar>)", house `sec:` "<id> = <nama>, bukan simbol standar"). An object
 * legend item prints its `label` (row 31 request: never "[object Object]"). [] when the figure prints no key
 * (spec F 3.3: one meaning, no legend, no symbol, no printed mark). Thin wrapper, so `keyRowTextOf`, `blockKeyRow`,
 * `keyLineTexts` and the band reservation keep one source (row 45). `edges` is read for the line meanings.
 */
export function legendRows(spec: KeyRowSpec, opts?: AutoKeyOptions): string[] {
  return autoKeyEntries(spec, opts).map((e) => e.label);
}

/** The spec fields the key reads (row 87): `legend`, `nodes`, and `edges` for the line meanings. */
type KeyRowSpec = Pick<StudioDiagramV1, "legend"> & { nodes?: readonly object[]; edges?: readonly object[] };

/** Row 87 (spec F 5.1): one key entry as the internal block field `keyEntries` carries it. */
export interface BlockKeyEntry {
  symbol: string;
  sample: KeySample;
  label: string;
}

/**
 * Row 87 (spec F 5.1, seam for compose `services/compose/blocks.ts` `diagram()` and `services/render/figures.ts`): the
 * key entries with their samples that travel on a diagram block as the internal field `keyEntries` beside `keyRow`
 * (never agent input). Same entries and order as `legendRows`, so `keyRow` text and the sampled key agree; [] =
 * no key. The labels are not worded here: the page words them (`keyLineText`) as it words the text row. Pass the
 * block's authored `keyRow` text as `authored`: when that text is the block key (`blockKeyRow(...).source` is not
 * `legend`, decision C87-1) there are no entries, so the page prints the authored row and not the defaults.
 */
export function blockKeyEntries(spec: KeyRowSpec, opts: AutoKeyOptions & { authored?: string } = {}): BlockKeyEntry[] {
  if (blockKeyRow(spec, opts.authored).source !== "legend") return [];
  return autoKeyEntries(spec, opts).map((e) => ({ symbol: e.symbol, sample: e.sample, label: e.label }));
}

/**
 * Baris KEY digambar DI DALAM SVG: ada legenda DAN halaman tidak mencetak
 * baris KUNCI-nya sendiri (D-288). Tanpa keyRow halaman = perilaku lama
 * (legenda tetap digambar). Legenda tetap di spec untuk DATUM-34.
 */
export function drawsSvgKeyRow(spec: Pick<StudioDiagramV1, "legend"> & { nodes?: readonly object[] }): boolean {
  const hasLegend = legendRows(spec).length > 0;
  return hasLegend && !keyRowOnPage(spec);
}

/** Separator between key rows on one key line (unchanged from the original single line). */
export const KEY_ROW_SEP = "  ·  ";

/**
 * Swarm 1.3.3 row 45 (ST-3.6, "satu bentuk baris kunci"; GSP manual GRM-09: the legend is one row at the
 * foot of the figure, filled from `legend[]`): THE key row text of a figure, without its label. It is
 * `legendRows(spec)` (author rows plus symbol rows), each row worded by `rowText` when given, joined by
 * `KEY_ROW_SEP`. Every producer prints this string: the SVG key line (`keyLineTexts`, label + this text,
 * wrapped only when it does not fit), the page row (HTML `keyRowHtml`, DOCX `keyRowXml`) and the composed
 * block field `keyRow` (`blockKeyRow`). No rows = "".
 */
export function keyRowTextOf(
  spec: Pick<StudioDiagramV1, "legend"> & { nodes?: readonly object[] },
  rowText?: (row: string) => string,
  // Swarm 1.3.7 IP-4 (C49, request IP-3a): the default labels in the document language; absent = ID (unchanged).
  opts?: AutoKeyOptions,
): string {
  const rows = legendRows(spec, opts);
  return (rowText ? rows.map(rowText) : rows).join(KEY_ROW_SEP);
}

/**
 * Row 45: word a printed key text row by row (the page side of `keyLineTexts`' `keyRowText` option), so
 * the page and the SVG pass exactly the same rows to the same wording function. Text without the
 * separator is one row.
 */
export function mapKeyRowText(text: string, rowText: (row: string) => string): string {
  return text.split(KEY_ROW_SEP).map(rowText).join(KEY_ROW_SEP);
}

/** Row 45: what a composed diagram block carries as its key row (`blockKeyRow`). */
export interface BlockKeyRow {
  /** Key text without label; "" = the block prints no key row. */
  text: string;
  /** `legend` = `keyRowTextOf(spec)`; `authored` = the block's own `keyRow` text (spec has no key rows). */
  source: "legend" | "authored" | "none";
  /** The block wrote a `keyRow` that is not printed because the spec's own rows are the key (one form). */
  authoredSuperseded: boolean;
}

/** Row 53: a notice in the shape of a compose warning (`ComposeWarning`: `{ code, message }`). */
interface KeyRowNotice {
  code: "KEYROW_SUPERSEDED";
  message: string;
}

/** Row 53: the message of the `KEYROW_SUPERSEDED` notice. */
/** @internal test seam */
export const KEYROW_SUPERSEDED_MESSAGE =
  "keyRow tulisan penulis tidak dicetak karena spec memiliki baris legend[]; baris legend[] adalah satu-satunya baris kunci (kosongkan legend[] bila kalimat keyRow yang dikehendaki)";

/**
 * Row 45 (seam for `services/compose/blocks.ts` `diagram()`): the one key row of a diagram block. The
 * spec's rows (`legend[]` and symbol rows) are the single source, because they are the only key every
 * producer can read (a stand-alone SVG never sees the block field); the block's authored `keyRow` text
 * is the key only when the spec yields no row. With a non-empty result compose sets the block `keyRow`
 * to this text and marks the spec `keyRowOnPage`, so in a document the page prints the row and the SVG
 * does not draw a second one in another form.
 */
export function blockKeyRow(spec: KeyRowSpec, authored?: string, opts?: AutoKeyOptions): BlockKeyRow {
  const written = (authored ?? "").trim();
  // Row 87 (decision C87-1): an authored block keyRow on a figure whose key would be only automatic default line/box
  // rows (no legend[] text, no symbol, no printed mark) stays the key, as in 1.3.6: the author's sentence already
  // explains the lines, and the automatic defaults would replace it with generic words.
  // IP-4 (C49): `opts.lang` words the default labels of the page key text in the document language, as
  // `blockKeyEntries` does for the samples (EN documents: "data flow", not "aliran data"). Absent = ID.
  const own = written !== "" && onlyDefaultLineBoxKey(spec) ? "" : keyRowTextOf(spec, undefined, opts);
  if (own !== "") return { text: own, source: "legend", authoredSuperseded: written !== "" && written !== own };
  if (written !== "") return { text: written, source: "authored", authoredSuperseded: false };
  return { text: "", source: "none", authoredSuperseded: false };
}

/** Row 87: the spec's key would hold only automatic line/box entries (no author legend text, no symbol, no mark). */
function onlyDefaultLineBoxKey(spec: KeyRowSpec): boolean {
  if (diagramLegendTexts(spec.legend).some((t) => t.trim() !== "")) return false;
  return autoKeyEntries(spec).every((e) => e.group === "lines" || e.group === "boxes");
}

/**
 * Row 53: the one notice for a `blockKeyRow` result whose authored key row was not printed because the spec has
 * legend rows (`authoredSuperseded`), or `undefined`. The compose call sites push it to the compose warnings, so
 * the authored sentence is never dropped silently. `BlockKeyRow` itself is unchanged (row 45 pins its shape).
 */
export function keyRowNotice(key: Pick<BlockKeyRow, "authoredSuperseded">): KeyRowNotice | undefined {
  return key.authoredSuperseded ? { code: "KEYROW_SUPERSEDED", message: KEYROW_SUPERSEDED_MESSAGE } : undefined;
}

/**
 * Swarm patch (row 124, CP-46; ID p.63, 80 check 37): the key text broken into lines that fit
 * the sheet width `W` (measured with the calibrated Plex glyph table, caps, SemiBold, tracking of
 * the `table_header` role, as the geometry lint measures). Rows are kept whole where they fit; a
 * single row wider than the sheet is word-wrapped. A key that fits is one line, byte-identical to
 * the original. Nothing is cut.
 */
export function keyLineTexts(
  spec: Pick<StudioDiagramV1, "legend"> & { nodes?: readonly object[] },
  W: number,
  keyLabel = "KEY",
  keyRowText?: (row: string) => string,
): string[] {
  // Row 124b (CP-35, C69): the caller words each row in the document language (ID edge kinds by line
  // pattern) before the rows are packed, so the measured width is the printed width.
  const rows = keyRowText ? legendRows(spec).map(keyRowText) : legendRows(spec);
  const first = `${keyLabel}  `;
  // Row 45: the one-line key is the label plus the single key row text (`keyRowTextOf` above).
  const one = first + keyRowTextOf(spec, keyRowText);
  const r = role("table_header");
  const pt = r.size;
  const font = { bold: (r.weight ?? 400) >= 600, trackMm: pt2mm(pt) * TRACK.micro_label_wider, caps: false };
  const maxW = W - 0.5;
  const fits = (t: string) => measure(t, pt, "struct", font) <= maxW;
  if (fits(one)) return [one];
  const lines: string[] = [];
  let cur = "";
  for (const row of rows) {
    const cand = cur === "" ? first + row : cur + KEY_ROW_SEP + row;
    if (fits(cand)) {
      cur = cand;
      continue;
    }
    if (cur !== "") lines.push(cur);
    const head = cur === "" ? first + row : row;
    if (fits(head)) {
      cur = head;
      continue;
    }
    const w = wrap(head, maxW, 8, { pt, face: "struct", ...font });
    lines.push(...w.lines.slice(0, -1));
    cur = w.lines[w.lines.length - 1] ?? "";
  }
  if (cur !== "") lines.push(cur);
  return lines;
}

/**
 * Jumlah baris teks kaki apparatus (`_foot_lines`; baris KEY menurut `drawsSvgKeyRow`).
 * Row 124: with the sheet width `W`, a key that wraps counts all its lines (CP-46).
 */
export function footLines(
  spec: Pick<StudioDiagramV1, "apparatus" | "legend"> & { nodes?: readonly object[] },
  W?: number,
  keyLabel?: string,
  keyRowText?: (row: string) => string,
): number {
  const hasLegend = drawsSvgKeyRow(spec);
  const keyN = hasLegend ? (W !== undefined ? keyLineTexts(spec, W, keyLabel, keyRowText).length : 1) : 0;
  if ((spec.apparatus ?? "page") === "figure") return 2 + keyN;
  return keyN;
}

/** Tinggi cadangan kaki apparatus (`_foot_reserve_mm`); row 124: `W` counts a wrapped key. */
export function footReserveMm(
  spec: Pick<StudioDiagramV1, "apparatus" | "legend"> & { nodes?: readonly object[] },
  W?: number,
  keyLabel?: string,
  keyRowText?: (row: string) => string,
): number {
  return footLines(spec, W, keyLabel, keyRowText) * LATTICE_Y;
}

/** Kelas simpul -> nama token warna garis (`node_stroke_token`). */
export function nodeStrokeToken(nd: Pick<SheetNode, "spec">): string {
  const c = nd.spec.class ?? {};
  if (c.accent) return "signal";
  // Row 53: `external` may sit on the node or in `class`; both mean the same. When both are present and disagree,
  // the node-level value wins (it is the more specific one).
  const external = typeof nd.spec.external === "boolean" ? nd.spec.external : c.external;
  if (external || nd.spec.shape === "shadowed") return "ink400";
  if (nd.spec.shape === "bus") return "ink900";
  return "ink700";
}
