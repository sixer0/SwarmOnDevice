/**
 * Primitif SVG diagram Garis A (port `_esc`, `_svg_text`, `_shape_svg`, defs
 * arsiran/kepala panah, jalur konektor, lompatan silang, pita knockout label;
 * `datum_diagram.py:1040-1112, 1214-1231, 1271-1322, 1410-1421`).
 *
 * Teks tetap teks nyata berfon IBM Plex (tidak dikonturkan). Angka ditulis
 * seperti `"%s" % round(x, n)` Python (lihat `pyfmt.ts`). Urutan atribut =
 * urutan Python; atribut peran tanda (`data-mark`, 01_specs.md §3.5 N2)
 * ditambahkan SETELAH atribut Python pada elemen tanda: bentuk simpul
 * `data-mark="node"`, jalur konektor `data-mark="link"` + `data-series=<jenis>`.
 * Opsi `dataMarks: false` menghasilkan keluaran Python murni.
 */
import type {
  DiagramArrowSize,
  DiagramArrowType,
  DiagramEdge,
  DiagramEdgeKind,
  DiagramEdgeWeight,
  DiagramLabelAt,
  FaceRole,
  ProvenanceMark,
} from "../../../contract";
import { isPrintedMark } from "../../../contract/enums";
import { symbolBody } from "../../symbols";
import { FONT_ASCENT_EM, FONT_DESCENT_EM, measure, tspanLines } from "../../chart/core/textfit";
import { diagramFitActive } from "../fit/state";
import {
  ANNOTATION_BRACKET_MM,
  dataFoldMm,
  innerWidthMm,
  isLabelBelow,
  labelBelowOutline,
  labelBelowStrokeMm,
  nodeTextLayout,
  SHAPE_GLYPH_MM,
  SUBPROCESS_GLYPH_CLEAR_MM,
  taskRadiusMm,
  type TextBlockLayout,
} from "../fit/text";
import { type PyNumber, pyLen, pyNum, pyStr, pyStrNum } from "./pyfmt";
import type { SheetNode } from "./sheet";
import { nodeStrokeToken, nodeSymbolId } from "./sheet";
import { DiagramDefect } from "./defect";
import { xmlCommentText, xmlEscapeText } from "./xml";
import {
  ARROW_SIZES_MM,
  DASH_PATTERNS,
  DIAGRAM_TOKENS,
  EDGE_KINDS,
  EDGE_KIND_NAMES_SORTED,
  FACES,
  INK_TEXT,
  LATTICE_Y,
  LIMITS,
  MARKS,
  PAPER,
  STROKE_HAIR,
  STROKE_PRIMARY,
  WEIGHT_MM,
  colourOf,
  estTextMm,
  type DashPatternName,
  faceOf,
  pt2mm,
  role,
  roleUpper,
  snap,
} from "./tokens";

/**
 * Escape isi teks seperti `_esc` Python (&, <, >), ditambah pembuangan
 * karakter yang tidak sah di XML 1.0 (IP-39b, S84 #4; Python meneruskannya
 * sehingga SVG rusak — deviasi yang disengaja, keluaran sama untuk teks sah).
 */
export function escText(s: unknown): string {
  return xmlEscapeText(pyStr(s), false);
}

/**
 * Escape nilai atribut: `_esc` Python ditambah `"` (Python tidak meng-escape
 * kutip sehingga id berkutip menghasilkan XML rusak; selain kasus itu identik).
 */
export function escAttr(s: unknown): string {
  return escText(s).replace(/"/g, "&quot;");
}

export interface SvgMarkOptions {
  /** Tambah atribut peran tanda (default true). */
  dataMarks?: boolean;
  /** Indeks tanda dalam gambar (`data-index`). */
  index?: number;
  /**
   * Swarm 1.2.8 row 56 (VIS-4, register N8-469, R18-2): `data-route` of a connector drawn `straight` or `curved`;
   * absent for orthogonal, so a default edge keeps its bytes (01f §3.2.4). Read by `edgePathSvg` only.
   */
  route?: "straight" | "curved";
  /**
   * Swarm 1.2.8 row 57 (VIS-7, 01f §5.2, register N8-468): the connector's arrowheads (`edgeArrowsOf`). Absent = the
   * kind's head at the end (`head-<kind>`), none at the start. Read by `edgePathSvg` only.
   */
  arrows?: EdgeArrows;
}

export interface SvgTextOptions {
  /** Peran tipografi token (`type.scale_pt`), default `caption`. */
  role?: string;
  /** Nama token warna interior (menimpa warna peran). */
  colourToken?: string;
  /** Warna heks langsung (menimpa token; di luar Garis A). */
  fill?: string;
  /** Default `middle` (Python). */
  anchor?: "start" | "middle" | "end";
  /**
   * `true` = capitals; `false` = the text as written, even for a role that prints capitals (row 43: the key row,
   * whose rows are the author's words); absent = the role decides (`roleUpper`).
   */
  upper?: boolean;
  /** Tracking em; `null`/tidak ada = tracking peran. */
  track?: number | null;
  weight?: number;
  /** Ukuran pt (menimpa ukuran peran; di luar Garis A). */
  sizePt?: number;
  /** Wajah (menimpa wajah peran; di luar Garis A). */
  faceRole?: FaceRole;
}

const FACE_ROLE_KEY: Readonly<Record<FaceRole, string>> = {
  serif: "serif",
  condensed: "condensed",
  mono: "mono",
  workbookUi: "workbook_ui",
  symbolGlyph: "mono",
};

/**
 * Swarm 1.3.3 row 43 (ST-3 item 4): the one place that decides whether a diagram text is printed in capitals.
 * An explicit `opts.upper` wins; otherwise `roleUpper(role)`: edge labels (`evidence_rail`) print as the author wrote
 * them, titles and tags (`table_header`) keep the house capitals.
 */
function printsUpper(roleName: string, opts: Pick<SvgTextOptions, "upper"> = {}): boolean {
  return opts.upper ?? roleUpper(roleName);
}

/** Teks SVG nyata berfon Plex (`_svg_text`). */
export function svgText(x: PyNumber, y: PyNumber, text: unknown, opts: SvgTextOptions = {}): string {
  const roleName = opts.role ?? "caption";
  const r = role(roleName);
  const sizePt = opts.sizePt ?? r.size;
  const size = pt2mm(sizePt);
  const face = opts.faceRole ? FACES[FACE_ROLE_KEY[opts.faceRole]] : faceOf(roleName);
  const col = opts.fill ?? colourOf(opts.colourToken || r.colour || INK_TEXT);
  let txt = pyStr(text);
  if (printsUpper(roleName, opts)) txt = txt.toUpperCase();
  let ls = "";
  const tr = opts.track !== undefined && opts.track !== null ? opts.track : r.track_em;
  if (tr) ls = ` letter-spacing="${pyNum(pt2mm(sizePt) * tr, 3)}"`;
  const w = opts.weight || r.weight || 400;
  return (
    `<text x="${pyNum(x, 2)}" y="${pyNum(y, 2)}" font-family="${escAttr(face)}" font-size="${pyNum(size, 3)}" ` +
    `font-weight="${w}" fill="${col}" text-anchor="${opts.anchor ?? "middle"}"${ls}>${escText(txt)}</text>`
  );
}

/**
 * Teks berbaris (FIG-02b): SATU `<text>` dengan `<tspan x dy>` per baris (multiset teks tetap
 * satu entri per label, D-482/D-491). Satu baris = keluaran `svgText` biasa.
 */
export function svgTextLines(b: TextBlockLayout, opts: SvgTextOptions = {}): string {
  if (b.lines.length <= 1) return svgText(b.x, b.y, b.lines[0] ?? "", opts);
  const shell = svgText(b.x, b.y, "", opts);
  const x = Number(pyNum(b.x, 2));
  const lines = printsUpper(opts.role ?? "caption", opts) ? b.lines.map((l) => l.toUpperCase()) : b.lines;
  return `${shell.slice(0, -"</text>".length)}${tspanLines(lines, x, Number(b.lineMm.toFixed(3)))}</text>`;
}

function markAttrs(kind: "node" | "link", opts: SvgMarkOptions, series?: string): string {
  if (opts.dataMarks === false) return "";
  let a = ` data-mark="${kind}"`;
  if (series !== undefined) a += ` data-series="${escAttr(series)}"`;
  if (opts.index !== undefined) a += ` data-index="${opts.index}"`;
  return a;
}

const r2 = (v: number): string => pyNum(v, 2);

/**
 * Isian simpul: arsiran 135 (sekunder) atau none. Swarm 1.3.7 row FX-5 (C75, F119-2): the accent (subject) node has no
 * fill; it is drawn as the owner standard draws it, an outline in `signal` at `ACCENT_NODE_STROKE_MM`.
 */
export function nodeFill(nd: Pick<SheetNode, "spec">): string {
  const c = nd.spec.class ?? {};
  if (c.accent) return "none";
  if (c.secondary) return "url(#datum-hatch135)";
  return "none";
}

/**
 * Swarm 1.2.8 row 53 (VIS-1b, 01f §1.1). Geometry of the three Basic Flowchart shapes that have their own outline:
 * - predefined: side bars at the `doubled` inset (1.2 mm) from the left and right sides;
 * - document: top and both sides straight, the bottom one sine period sampled into `DOCUMENT_WAVE_SEGMENTS` straight
 *   pieces (G-1: closure lint reads outlines by end points, so no `C`/`Q`/`A`), amplitude a = 0.08 h around y + h - a,
 *   crest band [y + h - 2a, y + h]; the right half bulges up, the left half down (the Visio document shape);
 * - offpage: pentagon, point down, sides straight to 0.7 h.
 * The same fractions are in `fit/text.ts` (text box) and `build/route.ts` (connection points).
 */
const PREDEFINED_BAR_MM = 1.2;
const DOCUMENT_WAVE_FRAC = 0.08;
const DOCUMENT_WAVE_SEGMENTS = 16;
const OFFPAGE_SIDE_FRAC = 0.7;

type OutlinePt = readonly [number, number];

/** Document outline, clockwise from the top-left corner (closed by `Z`). */
function documentOutline(x: number, y: number, w: number, h: number): OutlinePt[] {
  const a = h * DOCUMENT_WAVE_FRAC;
  const pts: OutlinePt[] = [[x, y], [x + w, y], [x + w, y + h - a]];
  for (let i = 1; i <= DOCUMENT_WAVE_SEGMENTS; i++) {
    const u = i / DOCUMENT_WAVE_SEGMENTS; // 0 at the right side, 1 at the left side
    pts.push([x + w - w * u, y + h - a - a * Math.sin(2 * Math.PI * u)]);
  }
  return pts;
}

/** Off-page reference outline (pentagon, point down). */
function offpageOutline(x: number, y: number, w: number, h: number): OutlinePt[] {
  return [[x, y], [x + w, y], [x + w, y + h * OFFPAGE_SIDE_FRAC], [x + w / 2, y + h], [x, y + h * OFFPAGE_SIDE_FRAC]];
}

/** `M x y L ... Z` of a closed outline (2 decimals). */
function outlineD(pts: readonly OutlinePt[]): string {
  return `${polylineD(pts)} Z`;
}

/**
 * Swarm 1.2.8 row 53b (C75 item 3, Visio minimum). `shadowed`: the offset shadow rectangle (ink200 hair, offset half a
 * lattice line) and then a paper rectangle over the node box, both before the node's hatch and outline, so the shadow
 * shows only beside and below the node. `doubled`: the inner divider lies in the free band between the text block's
 * ink bottom and the inner rectangle's bottom line, centred in it, at least `DOUBLED_DIVIDER_CLEAR_MM` from both.
 */
const DOUBLED_DIVIDER_CLEAR_MM = 0.4;
const DOUBLED_INSET_MM = 1.2;

function shadowUnderlaySvg(x: number, y: number, w: number, h: number): string {
  return shadowRectSvg(x, y, w, h) + `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" fill="${PAPER}"/>`;
}

/** Row 57c (C123 item 1): the offset shadow rectangle alone (the first element of `shadowUnderlaySvg`). */
function shadowRectSvg(x: number, y: number, w: number, h: number): string {
  const off = snap(LATTICE_Y / 2, 0.1);
  return `<rect x="${r2(x + off)}" y="${r2(y + off)}" width="${r2(w)}" height="${r2(h)}" fill="none" stroke="${colourOf("ink200")}" stroke-width="${r2(STROKE_HAIR)}"/>`;
}

/**
 * Row 57c (C123 item 1): the shadow of a `shadowed` node, drawn by the sheet before the connectors (so a connector or its
 * label leaving that side lies over the shadow); `nodeSvg` with `shadowDrawn` then draws only the paper interior. Null
 * for other shapes.
 */
export function nodeShadowSvg(nd: SheetNode, canvas?: NodeSvgOptions["canvas"]): string | null {
  if ((nd.spec.shape ?? "box") !== "shadowed") return null;
  const g = insetForStroke(nd, canvas, STROKE_PRIMARY);
  return shadowRectSvg(g.x, g.y, g.w, g.h);
}

/** Row 53b: y of the doubled divider below a text block whose ink ends at `textBottom`, or null when no band fits. */
function doubledDividerY(y: number, h: number, textBottom: number): number | null {
  const innerBottom = y + h - DOUBLED_INSET_MM;
  if (innerBottom - textBottom < 2 * DOUBLED_DIVIDER_CLEAR_MM) return null;
  return (textBottom + innerBottom) / 2;
}

/** Row 53b: ink bottom (mm) of a node's label/sub block, from the fit layout or the one-line centred texts. */
function nodeTextBottom(nd: SheetNode, fit: ReturnType<typeof nodeTextLayout>): number {
  const desc = (r: "caption" | "source_line") => FONT_DESCENT_EM * pt2mm(role(r).size);
  if (fit) {
    if (fit.sub) return fit.sub.y + (fit.sub.lines.length - 1) * fit.sub.lineMm + desc("source_line");
    const labelBottom = fit.label.y + (fit.label.lines.length - 1) * fit.label.lineMm + desc("caption");
    // nodeSvg draws a sub without a fit sub layout one caption line below the centre
    return nd.spec.sub ? Math.max(labelBottom, nd.y + nd.h / 2.0 + pt2mm(role("caption").size) + desc("source_line")) : labelBottom;
  }
  const cy = nd.y + nd.h / 2.0;
  return nd.spec.sub ? cy + pt2mm(role("caption").size) + desc("source_line") : cy + desc("caption");
}

/**
 * Bentuk simpul (`_shape_svg`): 10 bentuk P3; bentuk tak dikenal jatuh ke box.
 * Hanya `stadium` beradius. Row 53: + predefined, document, offpage (01f §1.1).
 */
export function shapeSvg(
  nd: SheetNode,
  strokeToken: string,
  fill: string,
  opts: SvgMarkOptions & { strokeW?: number; shadowUnderlay?: boolean; textBottomMm?: number } = {},
): string {
  const shape = nd.spec.shape ?? "box";
  const { x, y, w, h } = nd;
  const sw = opts.strokeW ?? STROKE_PRIMARY;
  const col = colourOf(strokeToken);
  const common = `data-node="${escAttr(nd.id)}" fill="${fill}" stroke="${col}" stroke-width="${pyStrNum(sw)}"${markAttrs("node", opts)}`;
  switch (shape) {
    case "stadium": {
      const rr = h / 2.0;
      return `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" rx="${r2(rr)}" ry="${r2(rr)}" ${common}/>`;
    }
    case "diamond": {
      const pts = `${r2(x + w / 2)},${r2(y)} ${r2(x + w)},${r2(y + h / 2)} ${r2(x + w / 2)},${r2(y + h)} ${r2(x)},${r2(y + h / 2)}`;
      return `<polygon points="${pts}" ${common}/>`;
    }
    case "parallelogram": {
      const k = w * 0.18;
      const pts = `${r2(x + k)},${r2(y)} ${r2(x + w)},${r2(y)} ${r2(x + w - k)},${r2(y + h)} ${r2(x)},${r2(y + h)}`;
      return `<polygon points="${pts}" ${common}/>`;
    }
    case "hexagon": {
      const k = w * 0.22;
      const pts =
        `${r2(x + k)},${r2(y)} ${r2(x + w - k)},${r2(y)} ${r2(x + w)},${r2(y + h / 2)} ` +
        `${r2(x + w - k)},${r2(y + h)} ${r2(x + k)},${r2(y + h)} ${r2(x)},${r2(y + h / 2)}`;
      return `<polygon points="${pts}" ${common}/>`;
    }
    case "cylinder": {
      const ry = h * 0.16;
      return (
        `<path d="M${r2(x)} ${r2(y + ry)} a${r2(w / 2)} ${r2(ry)} 0 0 0 ${r2(w)} 0 ` +
        `L${r2(x + w)} ${r2(y + h - ry)} a${r2(w / 2)} ${r2(ry)} 0 0 1 -${r2(w)} 0 Z" ${common}/>`
      );
    }
    case "circle":
      return `<circle cx="${r2(x + w / 2)}" cy="${r2(y + h / 2)}" r="${r2(Math.min(w, h) / 2)}" ${common}/>`;
    case "bus":
      // P3: rel berat, garis tebal penuh lebar (Python tidak memberi data-node).
      // Swarm row 165O (C204 item 4): stroke-only line with an explicit fill="none" (no default black fill).
      return `<line x1="${r2(x)}" y1="${r2(y + h / 2)}" x2="${r2(x + w)}" y2="${r2(y + h / 2)}" fill="none" stroke="${col}" stroke-width="${r2(STROKE_PRIMARY * 3)}"${markAttrs("node", opts)}/>`;
    case "doubled": {
      // Row 53b (C75 item 3): the divider sits in the free band below the text block (`doubledDividerY`), never at
      // h/2 through the label; no band of at least 2 x DOUBLED_DIVIDER_CLEAR_MM -> no divider (double border only).
      const dy = doubledDividerY(y, h, opts.textBottomMm ?? y + h / 2 + FONT_DESCENT_EM * pt2mm(role("caption").size));
      const divider =
        dy === null
          ? ""
          : `<line x1="${r2(x + 1.2)}" y1="${r2(dy)}" x2="${r2(x + w - 1.2)}" y2="${r2(dy)}" fill="none" stroke="${col}" stroke-width="${r2(STROKE_HAIR)}"/>`;
      return (
        `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" ${common}/>` +
        `<rect x="${r2(x + 1.2)}" y="${r2(y + 1.2)}" width="${r2(w - 2.4)}" height="${r2(h - 2.4)}" fill="none" stroke="${col}" stroke-width="${r2(STROKE_HAIR)}"/>` +
        divider
      );
    }
    case "shadowed":
      // Row 53b (C75 item 3): shadow + paper interior first (`shadowUnderlaySvg`), so the offset rectangle does not
      // show through the node or cross its tag; `nodeSvg` draws the underlay itself before the hatch.
      return (opts.shadowUnderlay === false ? "" : shadowUnderlaySvg(x, y, w, h)) + `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" ${common}/>`;
    // Swarm 1.2.8 row 53 (VIS-1b, 01f §1.1, G-1/G-2): Basic Flowchart predefined process, document, off-page reference.
    case "predefined": {
      // outline = the box; two hair side bars at the `doubled` inset (G-2: no data-node, no data-mark)
      const bar = (bx: number) =>
        `<line x1="${r2(bx)}" y1="${r2(y)}" x2="${r2(bx)}" y2="${r2(y + h)}" fill="none" stroke="${col}" stroke-width="${r2(STROKE_HAIR)}"/>`;
      return `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" ${common}/>` + bar(x + PREDEFINED_BAR_MM) + bar(x + w - PREDEFINED_BAR_MM);
    }
    case "document":
      return `<path d="${outlineD(documentOutline(x, y, w, h))}" ${common}/>`;
    case "offpage":
      return `<polygon points="${offpageOutline(x, y, w, h).map(([px, py]) => `${r2(px)},${r2(py)}`).join(" ")}" ${common}/>`;
    // Swarm 1.2.8 row 54 (VIS-3a, 01f §1.3, G-1/G-2): BPMN events; `nd` is the outline box (`labelBelowOutline`).
    case "event_start":
    case "event_intermediate":
    case "event_end": {
      const r = Math.min(w, h) / 2;
      const cx = x + w / 2;
      const cy = y + h / 2;
      const ring = `<circle cx="${r2(cx)}" cy="${r2(cy)}" r="${r2(r)}" ${common}/>`;
      const inner =
        shape === "event_intermediate"
          ? `<circle cx="${r2(cx)}" cy="${r2(cy)}" r="${r2(r - EVENT_INNER_GAP_MM)}" fill="none" stroke="${col}" stroke-width="${pyStrNum(sw)}"/>`
          : "";
      return ring + inner + eventGlyphSvg(nd.spec.event_type, cx, cy, r, col);
    }
    // Row 54: the gateway outline (diamond in its fixed square); row 54b (VIS-3b): + the marker glyph, centred.
    case "gateway_exclusive":
    case "gateway_parallel":
    case "gateway_inclusive":
    case "gateway_complex": {
      const pts = `${r2(x + w / 2)},${r2(y)} ${r2(x + w)},${r2(y + h / 2)} ${r2(x + w / 2)},${r2(y + h)} ${r2(x)},${r2(y + h / 2)}`;
      return `<polygon points="${pts}" ${common}/>` + gatewayGlyphSvg(shape, x + w / 2, y + h / 2, Math.min(w, h) / 2, col);
    }
    // Swarm 1.2.8 row 54b (VIS-3b, 01f §1.3, G-1/G-2): BPMN task, collapsed sub-process, data object, text annotation.
    case "task":
    case "subprocess": {
      const rr = taskRadiusMm(h);
      const box = `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" rx="${r2(rr)}" ry="${r2(rr)}" ${common}/>`;
      return shape === "task" ? box : box + subprocessGlyphSvg(x + w / 2, y + h, col);
    }
    case "data_object": {
      const f = dataFoldMm(w);
      const hair = `fill="none" stroke="${col}" stroke-width="${r2(STROKE_HAIR)}"`;
      return (
        `<polygon points="${dataObjectOutline(x, y, w, h).map(([px, py]) => `${r2(px)},${r2(py)}`).join(" ")}" ${common}/>` +
        `<path d="M ${r2(x + w - f)} ${r2(y)} L ${r2(x + w - f)} ${r2(y + f)} L ${r2(x + w)} ${r2(y + f)}" ${hair}/>`
      );
    }
    case "annotation":
      // the node box is an invisible rect (it carries data-node for the lint); the open bracket on the left is drawn
      return (
        `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" data-node="${escAttr(nd.id)}" fill="none" stroke="none" stroke-width="${pyStrNum(sw)}"${markAttrs("node", opts)}/>` +
        `<path d="M ${r2(x + ANNOTATION_BRACKET_MM)} ${r2(y)} L ${r2(x)} ${r2(y)} L ${r2(x)} ${r2(y + h)} L ${r2(x + ANNOTATION_BRACKET_MM)} ${r2(y + h)}" fill="none" stroke="${col}" stroke-width="${pyStrNum(sw)}"/>`
      );
    default:
      return `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" ${common}/>`;
  }
}

/** Row 54b (01f §1.3): data object outline, clockwise from the top-left corner, the top-right corner folded by f. */
function dataObjectOutline(x: number, y: number, w: number, h: number): OutlinePt[] {
  const f = dataFoldMm(w);
  return [[x, y], [x + w - f, y], [x + w, y + f], [x + w, y + h], [x, y + h]];
}

/**
 * Row 54b (VIS-3b, 01f §1.3 [+], G-2/G-3): the collapsed sub-process marker, a `SHAPE_GLYPH_MM` square with a plus, hair
 * stroke, centred on `cx`, its bottom `SUBPROCESS_GLYPH_CLEAR_MM` above the outline stroke at `bottom`.
 */
function subprocessGlyphSvg(cx: number, bottom: number, col: string): string {
  const g = SHAPE_GLYPH_MM;
  const y1 = bottom - STROKE_PRIMARY / 2 - SUBPROCESS_GLYPH_CLEAR_MM;
  const y0 = y1 - g;
  const a = g * 0.3; // half-arm of the plus
  const cy = y0 + g / 2;
  const hair = `fill="none" stroke="${col}" stroke-width="${r2(STROKE_HAIR)}"`;
  return (
    `<rect x="${r2(cx - g / 2)}" y="${r2(y0)}" width="${r2(g)}" height="${r2(g)}" ${hair}/>` +
    `<path d="M ${r2(cx - a)} ${r2(cy)} L ${r2(cx + a)} ${r2(cy)} M ${r2(cx)} ${r2(cy - a)} L ${r2(cx)} ${r2(cy + a)}" ${hair}/>`
  );
}

/**
 * Row 54b (VIS-3b, 01f §1.3, G-2): gateway marker centred on the diamond centre, primary stroke in the node colour, no
 * fill, no data-node/data-mark. Sized from the half-diagonal R of the diamond (row 54b eye check: `SHAPE_GLYPH_MM` 2.4 mm
 * and the 1.0 mm inclusive circle read as specks in the 11 mm gateway, as the event markers did in row 54): plus arms
 * `GATEWAY_GLYPH_FRAC` x R; X arms the same length on the diagonals; complex = both; inclusive circle r = 0.45 R.
 */
const GATEWAY_GLYPH_FRAC = 0.5;
function gatewayGlyphSvg(shape: string, cx: number, cy: number, R: number, col: string): string {
  const a = R * GATEWAY_GLYPH_FRAC;
  const d = a / Math.SQRT2;
  const stroke = `fill="none" stroke="${col}" stroke-width="${pyStrNum(STROKE_PRIMARY)}"`;
  const plus = `M ${r2(cx - a)} ${r2(cy)} L ${r2(cx + a)} ${r2(cy)} M ${r2(cx)} ${r2(cy - a)} L ${r2(cx)} ${r2(cy + a)}`;
  const cross = `M ${r2(cx - d)} ${r2(cy - d)} L ${r2(cx + d)} ${r2(cy + d)} M ${r2(cx - d)} ${r2(cy + d)} L ${r2(cx + d)} ${r2(cy - d)}`;
  if (shape === "gateway_exclusive") return `<path d="${cross}" ${stroke}/>`;
  if (shape === "gateway_parallel") return `<path d="${plus}" ${stroke}/>`;
  if (shape === "gateway_complex") return `<path d="${cross} ${plus}" ${stroke}/>`;
  return `<circle cx="${r2(cx)}" cy="${r2(cy)}" r="${r2(R * 0.45)}" ${stroke}/>`;
}

/** Row 54 (VIS-3a, 01f §1.3): ring distance (mm) of the intermediate event's inner circle (r - 0.6 mm). */
const EVENT_INNER_GAP_MM = 0.6;

/**
 * Row 54 (VIS-3a, 01f §1.3 event trigger, G-2): marker of an event's `event_type`, centred on the circle centre, hair
 * stroke in the node stroke colour, no fill, no data-node/data-mark. Size g = `EVENT_GLYPH_FRAC` x the circle diameter
 * (row 54 eye check: `SHAPE_GLYPH_MM` 2.4 mm read as a speck inside the 8 mm circle; the 01f G-3 band is not used by
 * events, 01_specs §5.3): message = envelope g wide, 0.7 g high, with its V flap to 0.45 of the height; timer = clock
 * face of diameter g with a hand to 12 (0.75 r) and one to 3 o'clock (0.55 r). `none` / absent = "".
 */
const EVENT_GLYPH_FRAC = 0.5;
function eventGlyphSvg(type: string | undefined, cx: number, cy: number, r: number, col: string): string {
  const g = 2 * r * EVENT_GLYPH_FRAC;
  const hair = `fill="none" stroke="${col}" stroke-width="${r2(STROKE_HAIR)}"`;
  if (type === "message") {
    const w = g;
    const h = g * 0.7;
    const x = cx - w / 2;
    const y = cy - h / 2;
    return (
      `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" ${hair}/>` +
      `<path d="M ${r2(x)} ${r2(y)} L ${r2(cx)} ${r2(y + h * 0.45)} L ${r2(x + w)} ${r2(y)}" ${hair}/>`
    );
  }
  if (type === "timer") {
    const r = g / 2;
    return (
      `<circle cx="${r2(cx)}" cy="${r2(cy)}" r="${r2(r)}" ${hair}/>` +
      `<path d="M ${r2(cx)} ${r2(cy - r * 0.75)} L ${r2(cx)} ${r2(cy)} L ${r2(cx + r * 0.55)} ${r2(cy)}" ${hair}/>`
    );
  }
  return "";
}

/**
 * Swarm patch (row 124, CP-29): colour token of each provenance mark, manual Rev A Table 7.1
 * (ID p.38; tokens.json provenance.marks): TERUKUR ink900, DITURUNKAN signal, PEMASOK ink400,
 * ASUMSI alert. The original drew all four glyphs in signal.
 */
export const MARK_COLOUR_TOKENS: Readonly<Record<ProvenanceMark, string>> = {
  TERUKUR: "ink900",
  DITURUNKAN: "signal",
  PEMASOK: "ink400",
  ASUMSI: "alert",
  // Swarm 1.3.5 (U16, spec 04 S4-7): PUSTAKA ◫, the external grey as PEMASOK.
  PUSTAKA: "ink400",
};

/**
 * Swarm 1.2.6 row 61b (T-05 follow-up, finding F61-1): ink box of the provenance glyph for an anchor
 * (text-anchor end x, baseline y), measured as the geometry lint measures text (Plex em box, 12 % shrink
 * top and bottom), and the shortest distance from that box to an outline segment.
 */
const GLYPH_INK_SHRINK = 0.12; // = svgscan INK_SHRINK (geometry lint)
type GlyphPt = readonly [number, number];

function glyphInk(mark: ProvenanceMark | undefined): { w: number; asc: number; desc: number } {
  const sizePt = role("register_block").size;
  const sizeMm = pt2mm(sizePt);
  const sh = (FONT_ASCENT_EM + FONT_DESCENT_EM) * sizeMm * GLYPH_INK_SHRINK;
  const w = mark ? measure(MARKS[mark] ?? "", sizePt, "data") : 0;
  return { w, asc: FONT_ASCENT_EM * sizeMm - sh, desc: FONT_DESCENT_EM * sizeMm - sh };
}

function pointSegDist(p: GlyphPt, a: GlyphPt, b: GlyphPt): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const L = dx * dx + dy * dy;
  const t = L > 0 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / L)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

/** Distance from the axis-aligned box [x0, y0, x1, y1] to segment ab (0 when they touch). */
function boxSegDist(b: readonly [number, number, number, number], a: GlyphPt, c: GlyphPt): number {
  const inside = (p: GlyphPt) => p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3];
  if (inside(a) || inside(c)) return 0;
  const corners: GlyphPt[] = [[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]];
  const cross = (p: GlyphPt, q: GlyphPt, r: GlyphPt) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);
  let d = Infinity;
  for (let i = 0; i < 4; i++) {
    const p = corners[i];
    const q = corners[(i + 1) % 4];
    if (cross(p, q, a) * cross(p, q, c) < 0 && cross(a, c, p) * cross(a, c, q) < 0) return 0;
    d = Math.min(d, pointSegDist(p, a, c), pointSegDist(a, p, q), pointSegDist(c, p, q));
  }
  return d;
}

/** Lower (front) half of the ellipse centred (cx, cy), radii rx, ry, as a polyline left to right. */
function frontArc(cx: number, cy: number, rx: number, ry: number): GlyphPt[] {
  const n = 48;
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = Math.PI - (Math.PI * i) / n;
    return [cx + rx * Math.cos(t), cy + ry * Math.sin(t)] as GlyphPt;
  });
}

/**
 * Swarm 1.2.6 row 61b (T-05 follow-up, finding F61-1, GEOM_TEXT_NODE): glyph anchor of a hexagon, cylinder,
 * circle or bus node. The box anchor is kept whenever the glyph's ink already clears the outline (outline
 * stroke half + 1.5 pt), so every output that was clean stays byte-identical; otherwise:
 * - hexagon: inside, same baseline, moved left until the ink clears both right sides (perpendicular);
 * - circle: inside, at the top right of the circle's own square (baseline = square top + caption size), moved
 *   left until the ink's outer corners clear the rim; centred on the rim's centre line when the top is too tight;
 * - cylinder: inside the body, at the right edge (box x), lowered until the ink clears the front rim of the top
 *   ellipse; centred between the two rims when the body is too short for the full clearance;
 * - bus: the rail is a line at mid-height, so the glyph rises until its ink clears the heavy rail.
 */
function curvedGlyphAnchor(
  nd: Pick<SheetNode, "x" | "y" | "w" | "h" | "spec">,
  shape: "hexagon" | "cylinder" | "circle" | "bus",
  boxX: number,
  boxY: number,
  pad: number,
  capMm: number,
): { x: number; y: number } {
  const { x, y, w, h } = nd;
  if (!(w > 0 && h > 0)) return { x: boxX, y: boxY };
  const ink = glyphInk(nd.spec.mark);
  const half = (shape === "bus" ? STROKE_PRIMARY * 3 : STROKE_PRIMARY) / 2;
  const need = pad + half;
  const inkBox = (ax: number, ay: number) => [ax - ink.w, ay - ink.asc, ax, ay + ink.desc] as const;
  const cx = x + w / 2;
  const cy = y + h / 2;
  const segs: [GlyphPt, GlyphPt][] = [];
  const poly = (pts: GlyphPt[], closed: boolean) => {
    for (let i = 0; i + 1 < pts.length; i++) segs.push([pts[i], pts[i + 1]]);
    if (closed) segs.push([pts[pts.length - 1], pts[0]]);
  };
  const ry = h * 0.16; // as in shapeSvg
  const r = Math.min(w, h) / 2;
  const topRim = frontArc(cx, y + ry, w / 2, ry);
  const botRim = frontArc(cx, y + h - ry, w / 2, ry);
  if (shape === "hexagon") {
    const k = w * 0.22;
    poly([[x + k, y], [x + w - k, y], [x + w, cy], [x + w - k, y + h], [x + k, y + h], [x, cy]], true);
  } else if (shape === "cylinder") {
    poly(topRim, false);
    poly(botRim, false);
    segs.push([[x, y + ry], [x, y + h - ry]], [[x + w, y + ry], [x + w, y + h - ry]]);
  } else if (shape === "bus") {
    segs.push([[x, cy], [x + w, cy]]);
  }
  const clearance = (ax: number, ay: number) => {
    const b = inkBox(ax, ay);
    if (shape === "circle") {
      const far = Math.max(...[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(([px, py]) => Math.hypot(px - cx, py - cy)));
      const near = Math.hypot(Math.max(b[0] - cx, 0, cx - b[2]), Math.max(b[1] - cy, 0, cy - b[3]));
      return far <= r ? r - far : near >= r ? near - r : 0;
    }
    return Math.min(...segs.map(([a, c]) => boxSegDist(b, a, c)));
  };
  if (clearance(boxX, boxY) >= need) return { x: boxX, y: boxY };
  if (shape === "bus") return { x: boxX, y: Math.min(boxY, cy - need - ink.desc) };
  if (shape === "hexagon") {
    const k = w * 0.22;
    const off = (need * Math.hypot(h / 2, k)) / (h / 2);
    const right = (yy: number) => x + w - (k * Math.abs(yy - cy)) / (h / 2) - off;
    return { x: Math.min(boxX, right(boxY - ink.asc), right(boxY + ink.desc)), y: boxY };
  }
  if (shape === "circle") {
    const rIn = r - need;
    let ay = Math.max(boxY, cy - r + capMm);
    let dy = Math.max(Math.abs(ay - ink.asc - cy), Math.abs(ay + ink.desc - cy));
    if (dy > rIn) {
      ay = cy + (ink.asc - ink.desc) / 2; // ink centred on the rim's centre line
      dy = (ink.asc + ink.desc) / 2;
    }
    return { x: Math.min(boxX, cx + Math.sqrt(Math.max(0, rIn * rIn - dy * dy))), y: ay };
  }
  // cylinder: the ink top must clear every point of the top front rim by `need`, its bottom the bottom rim.
  const x0 = boxX - ink.w;
  const gap = (u: number) => Math.max(0, x0 - u, u - boxX);
  let topMin = -Infinity;
  for (const p of topRim) {
    const dx = gap(p[0]);
    if (dx < need) topMin = Math.max(topMin, p[1] + Math.sqrt(need * need - dx * dx));
  }
  let botMax = Infinity;
  for (const p of botRim) {
    const dx = gap(p[0]);
    if (dx < need) botMax = Math.min(botMax, p[1] - Math.sqrt(need * need - dx * dx));
  }
  const lo = topMin + ink.asc;
  const hi = botMax - ink.desc;
  return { x: boxX, y: lo <= hi ? Math.max(boxY, lo) : (lo + hi) / 2 };
}

/**
 * Swarm 1.2.9 row 66a (gate 66 finding F1, C77): a circle's mark is moved off the axis of every connector end that
 * meets the circle; a glyph on that axis just inside the rim reads as a junction dot (dg_topology s1 under the ETHERNET
 * connector after row 28). `ends` holds [outer point, end point] of each connector end (build/svg.ts passes them for
 * non-legacy figures only); an end within `need` of the rim has an axis: its end segment continued 2 r into the circle.
 * When the ink of `at` (the row 28 / 61b inside-circle anchor) comes within 1.5 pt of such an axis, the glyph moves
 * sideways until its ink clears that axis by 1.5 pt, right of it first, then left, lowered only as far as the rim
 * needs. A place is taken only when its ink stays inside the rim by the row 61b clearance (so within a lattice step
 * of the outline), clears every axis and stays above the label by 1.5 pt; otherwise `at` is kept. A node with a tag
 * keeps `at`. Nothing changes for a circle whose mark is already clear of every axis.
 */
function markOffAxis(
  nd: Pick<SheetNode, "x" | "y" | "w" | "h" | "spec">,
  at: { x: number; y: number },
  ends: ReadonlyArray<readonly [GlyphPt, GlyphPt]>,
  pad: number,
  capMm: number,
): { x: number; y: number } {
  if (nd.spec.tag !== undefined && nd.spec.tag !== null && nd.spec.tag !== "") return at;
  const ink = glyphInk(nd.spec.mark);
  const r = Math.min(nd.w, nd.h) / 2;
  const cx = nd.x + nd.w / 2;
  const cy = nd.y + nd.h / 2;
  const need = pad + STROKE_PRIMARY / 2;
  const rIn = r - need;
  const inkBox = (ax: number, ay: number) => [ax - ink.w, ay - ink.asc, ax, ay + ink.desc] as const;
  const axes: [GlyphPt, GlyphPt][] = [];
  for (const [o, e] of ends) {
    const L = Math.hypot(e[0] - o[0], e[1] - o[1]);
    if (!(L > 1e-6) || Math.abs(Math.hypot(e[0] - cx, e[1] - cy) - r) > need) continue;
    axes.push([o, [e[0] + ((e[0] - o[0]) / L) * 2 * r, e[1] + ((e[1] - o[1]) / L) * 2 * r]]);
  }
  const clear = (ax: number, ay: number) => axes.every(([a, c]) => boxSegDist(inkBox(ax, ay), a, c) >= pad - 1e-9);
  const farOf = (ax: number, ay: number) => {
    const b = inkBox(ax, ay);
    return Math.max(...[[b[0], b[1]], [b[2], b[1]], [b[2], b[3]], [b[0], b[3]]].map(([px, py]) => Math.hypot(px - cx, py - cy)));
  };
  const inside = (ax: number, ay: number) => farOf(ax, ay) <= rIn + 1e-9 && r - farOf(ax, ay) <= LATTICE_Y;
  // Only a glyph inside the rim moves; row 61b keeps a glyph outside it only in a square slot's corner, off the circle.
  if (clear(at.x, at.y) || !(farOf(at.x, at.y) < r)) return at;
  const fit = diagramFitActive() ? nodeTextLayout(nd as SheetNode) : null; // as nodeSvg draws a circle's label
  const labelTop = (fit ? fit.label.y : cy) - FONT_ASCENT_EM * capMm;
  const blocking = axes.filter(([a, c]) => boxSegDist(inkBox(at.x, at.y), a, c) < pad - 1e-9);
  const xs = [
    ...blocking.map(([a, c]) => Math.max(a[0], c[0]) + pad + ink.w),
    ...blocking.map(([a, c]) => Math.min(a[0], c[0]) - pad),
  ];
  for (const ax of xs) {
    const dx = Math.max(Math.abs(ax - ink.w - cx), Math.abs(ax - cx));
    if (dx >= rIn) continue;
    const ay = Math.max(at.y, cy - Math.sqrt(rIn * rIn - dx * dx) + ink.asc);
    if (inside(ax, ay) && clear(ax, ay) && ay + ink.desc + pad <= labelTop) return { x: ax, y: ay };
  }
  return at;
}

/**
 * Swarm 1.2.6 row 61 (T-05, rev 183/184 GEOM_TEXT_NODE): anchor (text-anchor="end" x, baseline y) of the
 * provenance glyph. Every shape keeps the box anchor (right edge - 1.5 pt, top + caption size), except the two
 * shapes whose top-right corner is cut by a slanted side, where the glyph's ink touched the outline:
 * - parallelogram: the glyph stays inside and moves left by the slant at the glyph's bottom, plus the 1.5 pt
 *   clearance measured perpendicular to the slanted side;
 * - diamond: the glyph stays in the top-right corner of the box, outside the outline, and rises (never drops)
 *   until its bottom-left corner clears the upper-right side by the same perpendicular 1.5 pt.
 */
export function markGlyphAnchor(
  nd: Pick<SheetNode, "x" | "y" | "w" | "h" | "spec">,
  ends?: ReadonlyArray<readonly [GlyphPt, GlyphPt]>,
): { x: number; y: number } {
  const pad = pt2mm(1.5);
  const capMm = pt2mm(role("caption").size);
  const boxX = nd.x + nd.w - pad;
  const boxY = nd.y + capMm;
  const shape = nd.spec.shape;
  // Swarm 1.2.8 row 54 (VIS-3a): beside a label-below outline (event/gateway), outside it at its top right, inside the cell.
  if (isLabelBelow(shape)) {
    const o = labelBelowOutline(nd);
    const glyphW = nd.spec.mark ? measure(MARKS[nd.spec.mark] ?? "", role("register_block").size, "data") : 0;
    return { x: o.x + o.w + labelBelowStrokeMm(shape) / 2 + pad + glyphW, y: boxY };
  }
  // Swarm 1.2.8 row 53 (VIS-1b): on a predefined process the glyph sits inside the right side bar.
  if (shape === "predefined") return { x: boxX - PREDEFINED_BAR_MM, y: boxY };
  if (shape === "circle" && nd.w > 0 && nd.h > 0) {
    // Swarm 1.2.9 row 28 (AC-A05, B9-A05): a circle is drawn in the middle of its slot, so the slot's top-right corner
    // can lie far from the circle (dg_topology s1: slot 74.44 mm wide, mark 29.55 mm right of the rim). The box anchor
    // is taken from the circle's own square; the slot anchor is kept only when it lies inside that square (a square
    // slot: unchanged bytes). `curvedGlyphAnchor` then moves the glyph inside the rim when its ink touches it.
    const r = Math.min(nd.w, nd.h) / 2;
    const cx = nd.x + nd.w / 2;
    const cy = nd.y + nd.h / 2;
    const inSquare = boxX >= cx - r && boxX <= cx + r && boxY >= cy - r && boxY <= cy + r;
    const at = curvedGlyphAnchor(nd, shape, inSquare ? boxX : cx + r - pad, inSquare ? boxY : cy - r + capMm, pad, capMm);
    return ends?.length ? markOffAxis(nd, at, ends, pad, capMm) : at; // 1.2.9 row 66a
  }
  if (shape === "hexagon" || shape === "cylinder" || shape === "circle" || shape === "bus") {
    return curvedGlyphAnchor(nd, shape, boxX, boxY, pad, capMm);
  }
  if (shape !== "parallelogram" && shape !== "diamond") return { x: boxX, y: boxY };
  const { x, y, w, h } = nd;
  if (!(w > 0 && h > 0)) return { x: boxX, y: boxY };
  const sizeMm = pt2mm(role("register_block").size);
  const descMm = FONT_DESCENT_EM * sizeMm;
  if (shape === "parallelogram") {
    // right side: (x + w, y) -> (x + w - k, y + h), k as in shapeSvg
    const k = w * 0.18;
    const t = Math.min(1, (capMm + descMm) / h);
    return { x: boxX - k * t - pad * (Math.hypot(h, k) / h - 1), y: boxY };
  }
  // diamond, upper-right side: (x + w/2, y) -> (x + w, y + h/2), slope h / w
  const mk = nd.spec.mark;
  const glyphW = mk ? measure(MARKS[mk] ?? "", role("register_block").size, "data") : 0;
  const left = boxX - glyphW;
  const sideY = y + (h * Math.max(0, left - (x + w / 2))) / w;
  const bottom = sideY - (pad * Math.hypot(w, h)) / w;
  return { x: boxX, y: Math.min(boxY, bottom - descMm) };
}

/**
 * Glif asal (mono; pitfall warisan: jangan tukar wajah). Row 124: warna per tanda (Tabel 7.1). Swarm 1.3.5 row PU-2
 * (U12, U16, spec 04 §2.3 S4-13): only PEMASOK and PUSTAKA are drawn; an internal mark (TERUKUR, DITURUNKAN, ASUMSI)
 * stays in the spec and the node's `data-mark`, and draws no glyph. Layout space is unchanged.
 */
export function markGlyphSvg(nd: SheetNode, ends?: ReadonlyArray<readonly [GlyphPt, GlyphPt]>): string {
  const mk = nd.spec.mark;
  if (!isPrintedMark(mk)) return "";
  const glyph = mk ? MARKS[mk] : "";
  const fill = colourOf(mk ? (MARK_COLOUR_TOKENS[mk] ?? "signal") : "signal");
  const at = markGlyphAnchor(nd, ends); // 1.2.9 row 66a: connector ends of a circle (non-legacy figures)
  return (
    `<text x="${r2(at.x)}" y="${r2(at.y)}" ` +
    `font-family="${escAttr(FACES.mono)}" font-size="${pyNum(pt2mm(role("register_block").size), 3)}" ` +
    `fill="${fill}" text-anchor="end">${escText(glyph)}</text>`
  );
}

/** Row 124 (CP-45): largest and smallest badge (mm) of a node symbol, and its inset from the box. */
const SYMBOL_BADGE_MAX_MM = 10;
const SYMBOL_BADGE_MIN_MM = 7;
const SYMBOL_INSET_X_MM = 0.6;
const SYMBOL_INSET_Y_MM = 0.4;

/**
 * Swarm patch (row 124, CP-45; manual Rev A Table 10.1 nodes[], SM-01, ID p.63, 66): draw the
 * library symbol a node specifies (e.g. `iec:battery` on the UPS) as a badge inside the box:
 * top-left, or bottom-left when the top-left corner holds the requirement tag. The 24 mm library
 * cell is scaled into the badge; stroke widths are divided by the scale so every printed line
 * keeps its library width (>= 0.18 mm photocopy floor, DT-11a), and a symbol whose own text would
 * print below 5.5 pt at that scale is refused (DATUM-28). `data-symbol` names the symbol,
 * `data-symbol-of` the node (not `data-node`: the badge is not a second node shape).
 * Empty string when the node names no symbol.
 */
/**
 * Swarm 1.3.3 row 41 (ST-3 item 2): place of a node's symbol badge, shared by `nodeSymbolSvg` (the drawing) and
 * `nodeSymbolGroundRect` (the paper ground under it on a hatched node). null = the node asks for no symbol. Throws
 * CP-45 when the symbol does not fit readably, as `nodeSymbolSvg` always did.
 */
function nodeSymbolBadge(nd: SheetNode): { body: ReturnType<typeof symbolBody>; x: number; y: number; size: number; sc: number } | null {
  const sid = nodeSymbolId(nd.spec);
  if (!sid) return null;
  const body = symbolBody(sid);
  const avail = Math.min(nd.h - 2 * SYMBOL_INSET_Y_MM, nd.w * 0.4);
  const want = Math.min(SYMBOL_BADGE_MAX_MM, Math.max(SYMBOL_BADGE_MIN_MM, nd.h * 0.5));
  let size = Math.min(want, avail);
  const fonts = [...body.markup.matchAll(/font-size="([\d.]+)"/g)].map((m) => Number(m[1]));
  const minFont = fonts.length ? Math.min(...fonts) : Infinity;
  const floorMm = pt2mm(LIMITS.diagram_type_min_pt);
  if (Number.isFinite(minFont)) size = Math.max(size, (floorMm / minFont) * body.cellMm);
  if (size > avail + 1e-9 || size <= 0) {
    throw new DiagramDefect(
      `CP-45: simbol ${body.id} pada simpul '${nd.id}' tidak muat terbaca (perlu ${pyNum(size, 2)} mm, tersedia ${pyNum(avail, 2)} mm); perbesar simpul atau pakai kotak bernama (SM-01)`,
      { checkId: "CP-45" },
    );
  }
  const x = nd.x + SYMBOL_INSET_X_MM;
  const y = nd.spec.tag ? nd.y + nd.h - size - SYMBOL_INSET_Y_MM : nd.y + SYMBOL_INSET_Y_MM;
  return { body, x, y, size, sc: size / body.cellMm };
}

export function nodeSymbolSvg(nd: SheetNode): string {
  const b = nodeSymbolBadge(nd);
  if (!b) return "";
  const markup = b.body.markup.replace(/stroke-width="([\d.]+)"/g, (_, w: string) => `stroke-width="${pyNum(Number(w) / b.sc, 4)}"`);
  return (
    `<g data-symbol="${escAttr(b.body.id)}" data-symbol-of="${escAttr(nd.id)}" ` +
    `transform="translate(${r2(b.x)} ${r2(b.y)}) scale(${pyNum(b.sc, 4)})">${markup}</g>`
  );
}

/**
 * Semua elemen satu simpul, urutan `build_svg`: bentuk, label (caption ink900),
 * sub (source_line), glif asal, tag (table_header ink400 rata kiri).
 */
// ---------------------------------------------------------------- row 165C
/** Row 165C (F113-10): spacing and weight of the hatch lines, as the original `<pattern>` declared them. */
export const HATCH_PITCH_MM = 1.6;
export const HATCH_STROKE_MM = 0.3;

/**
 * Swarm 1.3.7 row FX-5 (C75, F119-2): outline weight of the accent (subject) node. The owner standard draws the subject
 * box as a paper box with a `signal` outline heavier than the other nodes (corpus Gambar 12.3 and every corpus figure:
 * 0.50 mm against 0.30 mm; datum_diagram.py `STROKE_ACCENT if n.accent else STROKE_NODE`; Bab 06 tabel 6.2), never a
 * hatch: the hatch ran under the label. The same 1.6 ratio as the accent connector (`edgeStrokeWidth`), so the sheet
 * gains no new line weight, and the subject still reads in a black-and-white copy by weight (Bab 06 aturan 5, GD-06-21).
 */
// Row FX-9: rounded to the 0.01 mm grid; `shapeSvg` prints the weight as given, and 0.45 * 1.6 printed 0.7200000000000001.
export const ACCENT_NODE_STROKE_MM = Math.round(STROKE_PRIMARY * 1.6 * 100) / 100;

/** Row FX-5: outline weight of a box-like node (`nodeSvg`): `ACCENT_NODE_STROKE_MM` for the accent node, else primary. */
/** @internal test seam */
export function nodeOutlineStrokeMm(nd: Pick<SheetNode, "spec">): number {
  return nd.spec.class?.accent ? ACCENT_NODE_STROKE_MM : STROKE_PRIMARY;
}

/**
 * Swarm 1.3.7 row FX-9 (C78, after FX-5 / F119-2): font weight of the subject (accent) node's label. The owner corpus
 * prints the subject label at 600 (datum_diagram.py and Gambar 12.3: the Switch Inti label is semibold); every other
 * node label stays at the caption weight (400).
 */
/** @internal test seam */
export const SUBJECT_LABEL_WEIGHT = 600;

/**
 * Row FX-9: the label weight of node `nd` for the printed label `lines`; undefined = the caption weight. Layout is
 * unchanged: lines and positions are planned at 400 (`fit/text.ts`), so the semibold weight is used only when every
 * line, measured semibold, still fits the width the planner allows a 400 line (`fitsOneLine`: inner + half the caption
 * pad). Otherwise the label keeps 400 (the outline still marks the subject), so a bold label never runs out of its box.
 */
/** @internal test seam */
export function nodeLabelWeight(nd: Pick<SheetNode, "spec" | "w" | "h">, lines: ReadonlyArray<string>): number | undefined {
  if (!nd.spec.class?.accent) return undefined;
  const pt = role("caption").size;
  const limit = innerWidthMm(nd.spec.shape, nd.w, nd.h) + pt2mm(pt) * 1.2 * 0.5;
  const fits = lines.every((l) => measure(pyStr(l), pt, "struct", { bold: true }) <= limit + 1e-9);
  return fits ? SUBJECT_LABEL_WEIGHT : undefined;
}

/**
 * Row 165C (F113-10): hatch angle of a node (135 secondary, as `nodeFill`), null = no hatch. Row FX-5 (C75, F119-2):
 * the accent node is never hatched (it was 45 since the 1.2.0 vendor import); accent wins over secondary.
 */
export function nodeHatchAngle(nd: Pick<SheetNode, "spec">): 45 | 135 | null {
  const c = nd.spec.class ?? {};
  if (c.accent) return null;
  if (c.secondary) return 135;
  return null;
}

/**
 * Swarm patch (row 165C, F113-10, CP-47): hatch as plain vector `<line>`s instead of an SVG `<pattern>` fill.
 * Chromium prints a pattern fill into the PDF as a raster image (measured: a 363 x 554 px image block under the
 * whole figure, PyMuPDF get_image_info), so the figure was not fully vector. The lines lie where the pattern put
 * them (pattern space x = 0 mod 1.6 mm, rotated by `angle` about the origin: x cos a + y sin a = 1.6 k) and are
 * cut to the box `x, y, w, h` here (Liang-Barsky on the box); a non-rectangular node also gets a `clipPath`
 * (`clipSvg`). Weight 0.3 mm = the declared pattern line (the pattern tile showed only half of it, 0.15 mm,
 * below the 0.18 mm photocopy floor of tokens.json).
 */
export function hatchLinesSvg(x: number, y: number, w: number, h: number, angle: 45 | 135, clip?: { id: string; shape: string }): string {
  if (!(w > 0) || !(h > 0)) return "";
  const a = (angle * Math.PI) / 180;
  const cos = Math.cos(a);
  const sin = Math.sin(a);
  const us = [x * cos + y * sin, (x + w) * cos + y * sin, x * cos + (y + h) * sin, (x + w) * cos + (y + h) * sin];
  const kMin = Math.ceil(Math.min(...us) / HATCH_PITCH_MM - 1e-9);
  const kMax = Math.floor(Math.max(...us) / HATCH_PITCH_MM + 1e-9);
  const dx = -sin;
  const dy = cos;
  const lines: string[] = [];
  for (let k = kMin; k <= kMax; k++) {
    const c = k * HATCH_PITCH_MM;
    const px = c * cos;
    const py = c * sin;
    // t-range where (px + t dx, py + t dy) lies in the box.
    const tx = [(x - px) / dx, (x + w - px) / dx].sort((p, q) => p - q);
    const ty = [(y - py) / dy, (y + h - py) / dy].sort((p, q) => p - q);
    const t0 = Math.max(tx[0], ty[0]);
    const t1 = Math.min(tx[1], ty[1]);
    if (t1 - t0 < 0.05) continue; // shorter than 0.05 mm: a corner touch, nothing to print
    lines.push(`<line x1="${r2(px + t0 * dx)}" y1="${r2(py + t0 * dy)}" x2="${r2(px + t1 * dx)}" y2="${r2(py + t1 * dy)}"/>`);
  }
  if (!lines.length) return "";
  // Swarm row 165O (C204 item 4, F-Y3): explicit fill="none". Without it the group's lines inherit the SVG default fill
  // (black) and Chromium writes a #000000 fill colour into the PDF figure page, although a line has no area.
  const g = `fill="none" stroke="${colourOf("ink400")}" stroke-width="${pyStrNum(HATCH_STROKE_MM)}" data-hatch="${angle}"`;
  if (!clip) return `<g ${g}>${lines.join("")}</g>`;
  return `<clipPath id="${escAttr(clip.id)}">${clip.shape}</clipPath><g ${g} clip-path="url(#${escAttr(clip.id)})">${lines.join("")}</g>`;
}

/** Row 165C: shapes whose outline is the box itself (hatch cut to the box exactly, no clipPath). */
const BOX_SHAPES: ReadonlySet<string> = new Set(["box", "shadowed", "doubled", "predefined"]); // row 53: + predefined

/** Row 165C: outline of a non-box node as a bare clip element (same geometry as `shapeSvg`), null = box/unknown/bus. */
function clipShapeSvg(shape: string, x: number, y: number, w: number, h: number): string | null {
  switch (shape) {
    case "stadium":
      return `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" rx="${r2(h / 2)}" ry="${r2(h / 2)}"/>`;
    case "diamond":
      return `<polygon points="${r2(x + w / 2)},${r2(y)} ${r2(x + w)},${r2(y + h / 2)} ${r2(x + w / 2)},${r2(y + h)} ${r2(x)},${r2(y + h / 2)}"/>`;
    case "parallelogram": {
      const k = w * 0.18;
      return `<polygon points="${r2(x + k)},${r2(y)} ${r2(x + w)},${r2(y)} ${r2(x + w - k)},${r2(y + h)} ${r2(x)},${r2(y + h)}"/>`;
    }
    case "hexagon": {
      const k = w * 0.22;
      return `<polygon points="${r2(x + k)},${r2(y)} ${r2(x + w - k)},${r2(y)} ${r2(x + w)},${r2(y + h / 2)} ${r2(x + w - k)},${r2(y + h)} ${r2(x + k)},${r2(y + h)} ${r2(x)},${r2(y + h / 2)}"/>`;
    }
    case "cylinder": {
      const ry = h * 0.16;
      return `<path d="M${r2(x)} ${r2(y + ry)} a${r2(w / 2)} ${r2(ry)} 0 0 0 ${r2(w)} 0 L${r2(x + w)} ${r2(y + h - ry)} a${r2(w / 2)} ${r2(ry)} 0 0 1 -${r2(w)} 0 Z"/>`;
    }
    case "circle":
    case "event_start": // row 54 (VIS-3a): x, y, w, h = the outline box
    case "event_intermediate":
    case "event_end":
      return `<circle cx="${r2(x + w / 2)}" cy="${r2(y + h / 2)}" r="${r2(Math.min(w, h) / 2)}"/>`;
    case "gateway_exclusive":
    case "gateway_parallel":
    case "gateway_inclusive":
    case "gateway_complex":
      return `<polygon points="${r2(x + w / 2)},${r2(y)} ${r2(x + w)},${r2(y + h / 2)} ${r2(x + w / 2)},${r2(y + h)} ${r2(x)},${r2(y + h / 2)}"/>`;
    case "document": // row 53 (VIS-1b)
      return `<path d="${outlineD(documentOutline(x, y, w, h))}"/>`;
    case "task": // row 54b (VIS-3b)
    case "subprocess":
      return `<rect x="${r2(x)}" y="${r2(y)}" width="${r2(w)}" height="${r2(h)}" rx="${r2(taskRadiusMm(h))}" ry="${r2(taskRadiusMm(h))}"/>`;
    case "data_object":
      return `<polygon points="${dataObjectOutline(x, y, w, h).map(([px, py]) => `${r2(px)},${r2(py)}`).join(" ")}"/>`;
    case "offpage":
      return `<polygon points="${offpageOutline(x, y, w, h).map(([px, py]) => `${r2(px)},${r2(py)}`).join(" ")}"/>`;
    default:
      return null;
  }
}

/**
 * Swarm patch (row 165C, F113-9, CP-37): a node outline that lies on the sheet edge (x = 0 or x + w = W, the same
 * for y) had half of its stroke outside the canvas, so the PNG/SVG cut it. The DRAWN outline is moved inside by
 * half a stroke on the sides that would cross the edge; layout, routes and texts keep the placed geometry.
 */
export function insetForStroke<T extends Pick<SheetNode, "x" | "y" | "w" | "h">>(nd: T, canvas: { widthMm: number; heightMm: number } | undefined, sw: number): T {
  if (!canvas) return nd;
  // Limits on the 0.01 mm grid the SVG numbers are written on (r2), rounded inward, so rounding never puts the
  // stroke back across the edge.
  const lo = Math.ceil((sw / 2) * 100 - 1e-9) / 100;
  const hiX = Math.floor((canvas.widthMm - sw / 2) * 100 + 1e-9) / 100;
  const hiY = Math.floor((canvas.heightMm - sw / 2) * 100 + 1e-9) / 100;
  const x0 = Math.max(nd.x, lo);
  const y0 = Math.max(nd.y, lo);
  const x1 = Math.min(nd.x + nd.w, hiX);
  const y1 = Math.min(nd.y + nd.h, hiY);
  if (x0 === nd.x && y0 === nd.y && x1 === nd.x + nd.w && y1 === nd.y + nd.h) return nd;
  if (x1 <= x0 || y1 <= y0) return nd;
  return { ...nd, x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// ---------------------------------------------------------------- row 53 (H-TAG)
/**
 * Swarm 1.2.8 row 53 (H-TAG, register N8-218, values R20-C37 / 01f §5.4): left inset (mm) of the requirement tag from
 * the node box, per shape, so the tag's ink lies inside the drawn outline. `TAG_INSET_MM.fixed` = 1.5 pt (0.53 mm), the
 * inset every shape had before; `TAG_INSET_MM.bar` = the inner line of `doubled` / side bar of `predefined`;
 * `TAG_INSET_MM.skew` = the slant of parallelogram and hexagon (fraction of w, as in `shapeSvg`). Stadium: the corner
 * radius h/2. Doubled: also 1.2 mm down (inside the inner rectangle). Cylinder: baseline lowered by the lid (2 ry = 0.32 h). Diamond and circle: centred one tag line above
 * the label block. Shapes not listed (box, shadowed, document, offpage, bus and the BPMN tokens until row 54 draws
 * them) keep the fixed inset; the bus tag stays at the top-left of its box, above the rail (OP-18-10, row 53).
 */
/** @internal test seam */
export const TAG_INSET_MM = {
  fixed: pt2mm(1.5),
  bar: PREDEFINED_BAR_MM,
  skew: { parallelogram: 0.18, hexagon: 0.22 },
  cylinderLidFrac: 0.32,
} as const;

/** Row 53 (H-TAG): anchor of the tag text of a node (x, baseline, text-anchor), from the shape and the label layout. */
/** @internal test seam */
export function tagAnchor(
  nd: Pick<SheetNode, "x" | "y" | "w" | "h" | "spec">,
  fit: ReturnType<typeof nodeTextLayout>,
): { x: number; y: number; anchor: "start" | "middle" } {
  const { x, y, w, h } = nd;
  const capMm = pt2mm(role("caption").size);
  const P = TAG_INSET_MM.fixed;
  switch (nd.spec.shape) {
    case "doubled": // inside the inner rectangle (its top line is 1.2 mm down too)
      return { x: x + TAG_INSET_MM.bar + P, y: y + TAG_INSET_MM.bar + capMm, anchor: "start" };
    case "predefined": // between the side bars
      return { x: x + TAG_INSET_MM.bar + P, y: y + capMm, anchor: "start" };
    case "stadium":
      return { x: x + h / 2, y: y + capMm, anchor: "start" };
    case "task": // row 54b (VIS-3b, 01f §5.4, R20-C37): x + rx + 0.53
    case "subprocess":
      return { x: x + taskRadiusMm(h) + P, y: y + capMm, anchor: "start" };
    case "parallelogram":
    case "hexagon":
      return { x: x + w * TAG_INSET_MM.skew[nd.spec.shape] + P, y: y + capMm, anchor: "start" };
    case "cylinder":
      return { x: x + P, y: y + capMm + h * TAG_INSET_MM.cylinderLidFrac, anchor: "start" };
    case "diamond":
    case "circle":
    // row 54 (VIS-3a, §5.3, R20-C37): label-below shapes carry the tag in their label block, one line above the label
    case "event_start":
    case "event_intermediate":
    case "event_end":
    case "gateway_exclusive":
    case "gateway_parallel":
    case "gateway_inclusive":
    case "gateway_complex": {
      // centred above the label block: first label baseline (fit layout, else the one-line label at the centre)
      // minus one tag line (`tagH` of fit/text.ts, caption x 1.2)
      const first = fit ? fit.label.y : y + h / 2;
      return { x: x + w / 2, y: first - capMm * 1.2, anchor: "middle" };
    }
    default:
      return { x: x + P, y: y + capMm, anchor: "start" };
  }
}

// ---------------------------------------------------------------- row 165J
/** Row 165J (F165H-2): paper margin around a text line on a hatched node (mm): beside the glyphs and above/below. */
export const TEXT_GROUND_PAD_X_MM = 0.5;
export const TEXT_GROUND_PAD_Y_MM = 0.3;
/** Row 165J: cap height and descender of IBM Plex (em) the ground covers; the line box (1.025/0.275 em) is not needed. */
const GROUND_ASCENT_EM = 0.78;
const GROUND_DESCENT_EM = 0.24;

/**
 * Swarm 1.3.3 row 41 (ST-3 item 2; round-2 replay u2-listrik-urutan/5, node fa1): the symbol badge of a hatched node
 * was drawn straight on the hatch, so the hatch ran through the symbol's strokes and through the letters some symbols
 * carry ("UPS", "M", "G"). The badge gets the same paper ground as the text lines: its cell (rounded outward to the
 * printed 0.01 mm) plus `TEXT_GROUND_PAD_Y_MM`, cut to the inside of the drawn outline `g` (half a stroke of
 * `strokeMm` in). Returns "" when the node has no symbol or nothing of the badge lies inside the outline.
 */
function nodeSymbolGroundRect(nd: SheetNode, g: Pick<SheetNode, "x" | "y" | "w" | "h">, strokeMm: number): string {
  const b = nodeSymbolBadge(nd);
  if (!b) return "";
  const half = strokeMm / 2;
  const pad = TEXT_GROUND_PAD_Y_MM + 0.005;
  const x0 = Math.max(g.x + half, b.x - pad);
  const y0 = Math.max(g.y + half, b.y - pad);
  const x1 = Math.min(g.x + g.w - half, b.x + b.size + pad);
  const y1 = Math.min(g.y + g.h - half, b.y + b.size + pad);
  if (x1 - x0 < 0.05 || y1 - y0 < 0.05) return "";
  return `<rect x="${r2(x0)}" y="${r2(y0)}" width="${r2(x1 - x0)}" height="${r2(y1 - y0)}" fill="${PAPER}"/>`;
}

interface GroundLine {
  x: number;
  y: number;
  s: string;
  role: string;
  anchor: "start" | "middle" | "end";
  face?: "struct" | "data";
  sizePt?: number;
}

/**
 * Swarm patch (row 165J, F165H-2; C191 ruling 1, verification/25 §5.3): on a hatched node the hatch (ink400, 0.3 mm)
 * ran through the node texts, and the sub-label and the requirement tag ARE ink400, so they were hard to read at print
 * size. Every text line of a hatched node (label, sub-label, tag, mark glyph) gets a `<rect>` in the paper colour
 * behind it: the glyph width (`measure`, the fit metric of the condensed face; mono for the mark glyph) plus
 * `TEXT_GROUND_PAD_X_MM`, from the cap height to the descender plus `TEXT_GROUND_PAD_Y_MM`. Each rect is cut to the
 * inside of the drawn outline (half a stroke in), and a non-box node clips the rects with its own outline clip, so no
 * ground reaches outside the node. Colours: paper only (already the figure ground), so CP-43 / DATUM-25 count no new
 * colour. Rects, not a paint-order stroke halo: Word's SVG renderer does not honour paint-order, and a paper stroke
 * painted over the glyphs would erode them. Returns "" when the node has no text.
 */
export function nodeTextGroundSvg(
  nd: SheetNode,
  g: Pick<SheetNode, "x" | "y" | "w" | "h">,
  fit: ReturnType<typeof nodeTextLayout>,
  clipId: string | null,
  ends?: ReadonlyArray<readonly [GlyphPt, GlyphPt]>,
): string {
  const n = nd.spec;
  const cx = nd.x + nd.w / 2.0;
  const cy = nd.y + nd.h / 2.0;
  const capMm = pt2mm(role("caption").size);
  const lines: GroundLine[] = [];
  const block = (b: TextBlockLayout, roleName: string) => b.lines.forEach((s, i) => lines.push({ x: b.x, y: b.y + i * b.lineMm, s, role: roleName, anchor: "middle" }));
  if (fit) {
    block(fit.label, "caption");
    if (fit.sub) block(fit.sub, "source_line");
    else if (n.sub) lines.push({ x: cx, y: cy + capMm, s: pyStr(n.sub), role: "source_line", anchor: "middle" });
  } else {
    lines.push({ x: cx, y: cy, s: pyStr(n.label), role: "caption", anchor: "middle" });
    if (n.sub) lines.push({ x: cx, y: cy + capMm, s: pyStr(n.sub), role: "source_line", anchor: "middle" });
  }
  if (isPrintedMark(n.mark)) {
    // PU-2: the paper ground follows the drawn glyph, so an internal mark gets none.
    const glyph = MARKS[n.mark] ?? "";
    const at = markGlyphAnchor(nd, ends);
    lines.push({ x: at.x, y: at.y, s: glyph, role: "register_block", anchor: "end", face: "data" });
  }
  if (n.tag) {
    const at = tagAnchor(nd, fit); // row 53 (H-TAG): drawn outline (sheet-edge inset)
    lines.push({ x: at.x, y: at.y, s: pyStr(n.tag), role: "table_header", anchor: at.anchor });
  }
  const half = STROKE_PRIMARY / 2;
  const bx0 = g.x + half;
  const by0 = g.y + half;
  const bx1 = g.x + g.w - half;
  const by1 = g.y + g.h - half;
  const rects: string[] = [];
  for (const ln of lines) {
    if (!ln.s.trim()) continue;
    const r = role(ln.role);
    const pt = ln.sizePt ?? r.size;
    const sizeMm = pt2mm(pt);
    const upper = roleUpper(ln.role); // row 43: measured in the case `svgText` prints
    const trackMm = r.track_em ? sizeMm * r.track_em : 0;
    const w = measure(ln.s, pt, ln.face ?? "struct", { bold: (r.weight ?? 400) >= 600, trackMm, caps: upper });
    const lx = ln.anchor === "middle" ? ln.x - w / 2 : ln.anchor === "end" ? ln.x - w : ln.x;
    const x0 = Math.max(bx0, lx - TEXT_GROUND_PAD_X_MM);
    const x1 = Math.min(bx1, lx + w + TEXT_GROUND_PAD_X_MM);
    const y0 = Math.max(by0, ln.y - GROUND_ASCENT_EM * sizeMm - TEXT_GROUND_PAD_Y_MM);
    const y1 = Math.min(by1, ln.y + GROUND_DESCENT_EM * sizeMm + TEXT_GROUND_PAD_Y_MM);
    if (x1 - x0 < 0.05 || y1 - y0 < 0.05) continue;
    rects.push(`<rect x="${r2(x0)}" y="${r2(y0)}" width="${r2(x1 - x0)}" height="${r2(y1 - y0)}" fill="${PAPER}"/>`);
  }
  // Row 41 (1.3.3): the symbol badge lies on the hatch as the texts do; its ground comes last (no symbol = no rect).
  const symGround = nodeSymbolGroundRect(nd, g, STROKE_PRIMARY);
  if (symGround) rects.push(symGround);
  if (!rects.length) return "";
  const clip = clipId !== null ? ` clip-path="url(#${escAttr(clipId)})"` : "";
  return `<g data-text-ground="1"${clip}>${rects.join("")}</g>`;
}

/**
 * Swarm 1.2.8 row 53 (VIS-1b, H-TAG): shapes whose text box is not centred on the node box get their text layout in the
 * first render as well (outside fit the label is otherwise drawn at the centre): document (above the wave), offpage
 * (top 0.7 h) and a cylinder with a tag (below the lid and the tag line). Every other node: null (unchanged output).
 */
function firstRenderLayout(nd: SheetNode): ReturnType<typeof nodeTextLayout> {
  const shape = nd.spec.shape;
  const tagged = nd.spec.tag !== undefined && nd.spec.tag !== null && nd.spec.tag !== "";
  // row 54b (VIS-3b): a sub-process keeps its text above the [+] band
  if (shape === "document" || shape === "offpage" || shape === "subprocess" || (shape === "cylinder" && tagged) || isLabelBelow(shape)) return nodeTextLayout(nd);
  // Swarm 1.2.8 row 57c (C119): an untagged cylinder whose centred label would cross the lid's front rim gets the layout
  // below the lid (nodeTextLayout is null when the centred label clears the lid, so those bytes are unchanged)
  if (shape === "cylinder") return nodeTextLayout(nd);
  return null;
}

/** Row 165C: options of `nodeSvg` (sheet size for the half-stroke inset of F113-9). */
export interface NodeSvgOptions extends SvgMarkOptions {
  canvas?: { widthMm: number; heightMm: number };
  /** Row 57c (C123): the sheet drew this node's shadow already (`nodeShadowSvg`); only the paper interior is drawn here. */
  shadowDrawn?: boolean;
  /**
   * Swarm 1.2.9 row 66a (gate 66 F1): [outer point, end point] of each connector end of the figure, so a circle's mark
   * stays off the axis of a connector that meets the circle (`markGlyphAnchor`). build/svg.ts passes it for a marked
   * circle of a non-legacy figure only; absent = the anchor as before.
   */
  markEnds?: ReadonlyArray<readonly [readonly [number, number], readonly [number, number]]>;
  /**
   * Swarm 1.3.9 row 147 (K1-S-H): in the first render, a label whose single line overruns the drawn box by more than
   * the lint's 0.3 mm a side (`textExceedsNode`) gets the fit-pass layout (`nodeTextLayout`, wrapped inside the box).
   * build/svg.ts sets it for a sequence only; absent = the first-render layout as before.
   */
  wrapOverflow?: boolean;
}

/** Row 147: the one-line label overruns the drawn box `g` by more than 0.3 mm a side, measured as the lint does. */
function labelOverruns(nd: SheetNode, g: { x: number; w: number }): boolean {
  const pt = role("caption").size;
  const w = measure(pyStr(nd.spec.label), pt, "struct", { bold: (nodeLabelWeight(nd, [pyStr(nd.spec.label)]) ?? 400) >= 600 });
  const cx = nd.x + nd.w / 2.0;
  return Math.max(0, g.x - (cx - w / 2), cx + w / 2 - (g.x + g.w)) > 0.3;
}

export function nodeSvg(nd: SheetNode, opts: NodeSvgOptions = {}): string[] {
  if (isLabelBelow(nd.spec.shape)) return labelBelowNodeSvg(nd, opts);
  const n = nd.spec;
  // Row 165C (F113-9/F113-10): outline inset at the sheet edge; hatch drawn as vector lines under the outline.
  const { canvas, shadowDrawn, markEnds, wrapOverflow, ...markOpts } = opts;
  // Row FX-5 (C75, F119-2): the accent node's outline is heavier (a bus rail keeps its own weight).
  const sw = (n.shape ?? "box") === "bus" ? STROKE_PRIMARY : nodeOutlineStrokeMm(nd);
  const g = insetForStroke(nd, canvas, sw);
  const angle = (n.shape ?? "box") === "bus" ? null : nodeHatchAngle(nd);
  const out: string[] = [];
  const cx = nd.x + nd.w / 2.0;
  const cy = nd.y + nd.h / 2.0;
  const capMm = pt2mm(role("caption").size);
  // FIG-02b: hanya saat fit dan hanya bila label tidak muat satu baris (atau rel bus).
  const fit = diagramFitActive() || (wrapOverflow && labelOverruns(nd, g)) ? nodeTextLayout(nd) : firstRenderLayout(nd);
  // Row 53b (C75 item 3): a shadowed node's shadow and paper interior go first, under the hatch and the outline.
  const shadowed = (n.shape ?? "box") === "shadowed";
  if (shadowed) out.push(shadowDrawn ? `<rect x="${r2(g.x)}" y="${r2(g.y)}" width="${r2(g.w)}" height="${r2(g.h)}" fill="${PAPER}"/>` : shadowUnderlaySvg(g.x, g.y, g.w, g.h));
  if (angle !== null) {
    const shape = n.shape ?? "box";
    const clipShape = BOX_SHAPES.has(shape) ? null : clipShapeSvg(shape, g.x, g.y, g.w, g.h);
    const clipId = `datum-hatch-clip-${opts.index ?? escAttr(nd.id).replace(/[^A-Za-z0-9_-]/g, "_")}`;
    const hatch = hatchLinesSvg(g.x, g.y, g.w, g.h, angle, clipShape !== null ? { id: clipId, shape: clipShape } : undefined);
    if (hatch) {
      out.push(hatch);
      // Row 165J (F165H-2): a paper ground behind every text line of a hatched node, so no hatch line runs through
      // a glyph (the sub-label and the ID were the hatch colour, ink400). Drawn after the hatch and before the outline.
      const ground = nodeTextGroundSvg(nd, g, fit, clipShape !== null ? clipId : null, markEnds);
      if (ground) out.push(ground);
    }
  }
  out.push(shapeSvg(g, nodeStrokeToken(nd), "none", { ...markOpts, strokeW: sw, shadowUnderlay: !shadowed, textBottomMm: nodeTextBottom(nd, fit) }));
  const sym = nodeSymbolSvg(nd); // row 124 (CP-45): specified symbol, drawn before the texts
  if (sym) out.push(sym);
  if (fit) {
    out.push(svgTextLines(fit.label, { role: "caption", colourToken: "ink900", weight: nodeLabelWeight(nd, fit.label.lines) })); // FX-9
    if (fit.sub) out.push(svgTextLines(fit.sub, { role: "source_line" }));
    else if (n.sub) out.push(svgText(cx, cy + capMm, n.sub, { role: "source_line" }));
  } else {
    out.push(svgText(cx, cy, n.label, { role: "caption", colourToken: "ink900", weight: nodeLabelWeight(nd, [pyStr(n.label)]) })); // FX-9
    if (n.sub) out.push(svgText(cx, cy + capMm, n.sub, { role: "source_line" }));
  }
  if (n.mark) out.push(markGlyphSvg(nd, markEnds));
  if (n.tag) {
    const at = tagAnchor(nd, fit); // row 53 (H-TAG, N8-218): inset per shape, from the drawn outline (F113-9 sheet-edge inset)
    out.push(svgText(at.x, at.y, n.tag, { role: "table_header", colourToken: "ink400", anchor: at.anchor }));
  }
  return out;
}

/**
 * Swarm 1.2.8 row 54 (VIS-3a, C12 OP-18-4, 01_specs.md §5.3, register N8-477..N8-480): a BPMN event or gateway. The
 * outline (the element with `data-node`, G-1) is drawn at its fixed size at the top centre of the layout cell; the hatch
 * fills only the outline; the label block (tag, label, sub) is one `<g data-label-pos="below">` under it, inside the cell.
 * Texts never lie on the hatch, so no paper ground is drawn for them (row 41: a symbol badge can, and gets one). The mark glyph sits beside the outline (`markGlyphAnchor`).
 */
function labelBelowNodeSvg(nd: SheetNode, opts: NodeSvgOptions): string[] {
  const n = nd.spec;
  const { canvas, ...markOpts } = opts;
  const shape = n.shape ?? "box";
  const sw = labelBelowStrokeMm(shape);
  const g = insetForStroke({ ...nd, ...labelBelowOutline(nd) }, canvas, sw);
  const fit = nodeTextLayout(nd);
  const out: string[] = [];
  const angle = nodeHatchAngle(nd);
  if (angle !== null) {
    const clipId = `datum-hatch-clip-${opts.index ?? escAttr(nd.id).replace(/[^A-Za-z0-9_-]/g, "_")}`;
    const clipShape = clipShapeSvg(shape, g.x, g.y, g.w, g.h);
    const hatch = hatchLinesSvg(g.x, g.y, g.w, g.h, angle, clipShape !== null ? { id: clipId, shape: clipShape } : undefined);
    if (hatch) {
      out.push(hatch);
      // Row 41 (1.3.3): the texts of a label-below shape lie under the outline, off the hatch; a symbol badge does not
      // (it sits at the cell's corner and can reach over the hatched outline), so it alone gets a ground here.
      // The outline clip cuts the rect to the shape, so it runs to the box of the hatch (no half-stroke inset).
      const symGround = nodeSymbolGroundRect(nd, g, clipShape !== null ? 0 : sw);
      if (symGround) out.push(`<g data-text-ground="1"${clipShape !== null ? ` clip-path="url(#${escAttr(clipId)})"` : ""}>${symGround}</g>`);
    }
  }
  out.push(shapeSvg(g, nodeStrokeToken(nd), "none", { ...markOpts, strokeW: sw }));
  const sym = nodeSymbolSvg(nd);
  if (sym) out.push(sym);
  const texts: string[] = [];
  if (n.tag) {
    const at = tagAnchor(nd, fit);
    texts.push(svgText(at.x, at.y, n.tag, { role: "table_header", colourToken: "ink400", anchor: at.anchor }));
  }
  if (fit) {
    texts.push(svgTextLines(fit.label, { role: "caption", colourToken: "ink900", weight: nodeLabelWeight(nd, fit.label.lines) })); // FX-9
    if (fit.sub) texts.push(svgTextLines(fit.sub, { role: "source_line" }));
  }
  out.push(`<g data-label-pos="below">${texts.join("")}</g>`);
  if (n.mark) out.push(markGlyphSvg(nd));
  return out;
}

/** Pola garis per jenis konektor (`stroke-dasharray` atau null untuk solid). */
export function edgeDash(kind: DiagramEdgeKind): string | null {
  return DASH_PATTERNS[EDGE_KINDS[kind].pattern];
}

/** Tebal garis konektor: aksen 1,6x primer. */
export function edgeStrokeWidth(kind: DiagramEdgeKind): number {
  return kind === "accent" ? STROKE_PRIMARY * 1.6 : STROKE_PRIMARY;
}

/** Atribut `d` polilinear "M x y L x y ..." (dibulatkan 2 desimal). */
export function polylineD(pts: ReadonlyArray<readonly [number, number]>): string {
  return `M ${pts.map(([px, py]) => `${r2(px)} ${r2(py)}`).join(" L ")}`;
}

/**
 * Swarm 1.2.9 row 26 (AC-A02, C12): point lists whose link path keeps its repeated vertices. `routePlaced` marks the
 * routes of a legacy flow (family `flow` without `direction`), whose bytes are frozen at 1.2.5 (01e A15).
 */
const KEEP_REPEATS = new WeakSet<object>();

/** Swarm 1.2.9 row 26 (AC-A02, C12): draw this point list as it is, repeated vertices included (legacy flows). */
export function keepLinkRepeats(pts: ReadonlyArray<readonly [number, number]>): void {
  KEEP_REPEATS.add(pts);
}

/**
 * Swarm 1.2.9 row 26 (AC-A02): `polylineD` without a vertex equal (after rounding) to the one before it. A repeated
 * vertex draws nothing, so the drawn length and the dash phase stay; the last non-zero piece keeps the marker's
 * direction. A path that would keep fewer than two vertices is drawn as before.
 */
function linkPathD(pts: ReadonlyArray<readonly [number, number]>): string {
  const out: string[] = [];
  for (const [px, py] of pts) {
    const v = `${r2(px)} ${r2(py)}`;
    if (v !== out[out.length - 1]) out.push(v);
  }
  return out.length >= 2 ? `M ${out.join(" L ")}` : polylineD(pts);
}

/** Jalur konektor (6 jenis, pola garis ISO 128-2, kepala panah per jenis). */
export function edgePathSvg(
  pts: ReadonlyArray<readonly [number, number]>,
  kind: DiagramEdgeKind,
  opts: SvgMarkOptions = {},
): string {
  const meta = EDGE_KINDS[kind];
  // Row 57b (VIS-8, 01f §3.1): the effective dash and weight (`edgeArrowsOf` keeps only values other than the kind's).
  const arrows = opts.arrows ?? DEFAULT_ARROWS;
  const dash = edgeLineDash(kind, arrows.line);
  let attrs = `fill="none" stroke="${colourOf(meta.colour)}" stroke-width="${r2(edgeLineWidth(kind, arrows.line))}"`;
  if (dash) attrs += ` stroke-dasharray="${dash}"`;
  const route = opts.route === "straight" || opts.route === "curved" ? ` data-route="${opts.route}"` : "";
  // Row 57 (VIS-7, 01f §3.2.4): `marker-start` only with a start head; no `marker-end` for `arrow_end: "none"`.
  const start = arrows.start ? ` marker-start="url(#${edgeMarkerId(kind, arrows.start, "start", arrows.line)})"` : "";
  const end = arrows.end ? ` marker-end="url(#${edgeMarkerId(kind, arrows.end, "end", arrows.line)})"` : "";
  // Row 57b (C111, C119): under a filled head on a line wider than STROKE_PRIMARY the drawn path stops inside the head
  // (`headTrimMm`), so its square end no longer shows beside the tip; the marker's refX keeps the tip where it was.
  let drawn = pts;
  const tEnd = arrows.end ? headTrimMm(kind, arrows.end, arrows.line) : 0;
  const tStart = arrows.start ? headTrimMm(kind, arrows.start, arrows.line) : 0;
  if (tEnd > 0) drawn = trimPolyline(drawn, tEnd);
  if (tStart > 0) drawn = trimPolyline([...drawn].reverse(), tStart).reverse();
  // Swarm 1.2.9 row 26 (AC-A02): repeated vertices are dropped, except on a legacy flow's route (C12).
  const d = KEEP_REPEATS.has(pts) ? polylineD(drawn) : linkPathD(drawn);
  return `<path d="${d}" ${attrs}${start}${end}${markAttrs("link", opts, kind)}${route}/>`;
}

/** Swarm 1.2.8 row 57 (VIS-7, D-V4, 01f §5.2): one drawn arrowhead (type other than `none`, size key). */
interface EdgeHead {
  type: Exclude<DiagramArrowType, "none">;
  size: DiagramArrowSize;
}

/**
 * Swarm 1.2.8 row 57b (VIS-8, 01f §3.1, register N8-262 / N8-263): a connector's line style other than its kind's.
 * `dash` only when it differs from the kind pattern, `weight` only when it differs from the kind width (`normal` on a
 * non-accent kind is the absent field; `normal` on `accent` draws 0.45 mm instead of 0.72 mm), so the explicit default
 * renders byte-identical to the absent field (01f §3.2.2).
 */
interface EdgeLine {
  dash?: DashPatternName;
  weight?: DiagramEdgeWeight;
}

/**
 * Row 57: the heads of one connector; null = no head at that end.
 * Row 57b (VIS-8, VIS-9): plus its line style (`line`, absent = the kind's) and its fixed label position (`labelAt`,
 * register N8-265; absent = the computed placement). Read by `edgePathSvg`, `diagramDefs`, `hopSvg` and the label
 * placement of `build/svg.ts` / `build/fitlabels.ts`.
 */
export interface EdgeArrows {
  start: EdgeHead | null;
  end: EdgeHead | "kind" | null;
  line?: EdgeLine;
  labelAt?: DiagramLabelAt;
}

/** Row 57b (VIS-8): stroke width (mm) of a connector: `WEIGHT_MM[weight]` when set, else the kind width. */
function edgeLineWidth(kind: DiagramEdgeKind, line?: EdgeLine): number {
  return line?.weight ? WEIGHT_MM[line.weight] : edgeStrokeWidth(kind);
}

/** Row 57b (VIS-8): `stroke-dasharray` of a connector: the `dash` pattern when set, else the kind pattern; null = solid. */
export function edgeLineDash(kind: DiagramEdgeKind, line?: EdgeLine): string | null {
  return DASH_PATTERNS[line?.dash ?? EDGE_KINDS[kind].pattern];
}

/** Today's connector: the kind's head at the end (`head-<kind>`), nothing at the start. */
const DEFAULT_ARROWS: EdgeArrows = { start: null, end: "kind" };

/** Row 57: the end-head type a kind draws when `arrow_end` is absent (EDGE_KINDS head: solid = triangle, open). */
function kindHeadType(kind: DiagramEdgeKind): EdgeHead["type"] {
  return EDGE_KINDS[kind].head === "solid" ? "triangle" : "open";
}

/**
 * Row 57 (VIS-7, 01f §3.2.2 "explicit default = absent"): the heads of an edge from its `arrow_*` fields. An end head
 * equal to the kind's default type at size `m` is the kind head (`head-<kind>`), so a spec that writes the defaults
 * renders byte-identical to one that omits them.
 */
function edgeArrowsOf(
  e: Pick<DiagramEdge, "kind" | "arrow_start" | "arrow_end" | "arrow_start_size" | "arrow_end_size"> &
    Partial<Pick<DiagramEdge, "dash" | "weight" | "label_at">>,
): EdgeArrows {
  const startType = e.arrow_start ?? "none";
  const endType = e.arrow_end ?? kindHeadType(e.kind);
  const endSize = e.arrow_end_size ?? "m";
  const out: EdgeArrows = {
    start: startType === "none" ? null : { type: startType, size: e.arrow_start_size ?? "m" },
    end: endType === "none" ? null : endType === kindHeadType(e.kind) && endSize === "m" ? "kind" : { type: endType, size: endSize },
  };
  // Row 57b (VIS-8, 01f §3.2.2): only values other than the kind's enter `line`, so explicit defaults are absent.
  const line = edgeLineOf(e);
  if (line) out.line = line;
  if (e.label_at !== undefined) out.labelAt = e.label_at;
  return out;
}

/**
 * Row 57b (VIS-8, VIS-9): `edgeArrowsOf` per drawn connector, from its spec edge (the matching of row 57's
 * `build/svg.ts arrowsOfPaths`, shared so label placement reads the same edge). Routers keep the spec order; a path
 * whose ends differ from the edge at its index takes the first unused edge with the same ends and kind. No match =
 * the kind's defaults.
 */
export function edgeArrowsOfPaths(
  edges: ReadonlyArray<Parameters<typeof edgeArrowsOf>[0] & Pick<DiagramEdge, "from" | "to">>,
  paths: ReadonlyArray<{ from: string; to: string; kind: DiagramEdgeKind }>,
): EdgeArrows[] {
  const used = new Set<number>();
  const same = (i: number, p: (typeof paths)[number]) => !used.has(i) && edges[i].from === p.from && edges[i].to === p.to && edges[i].kind === p.kind;
  return paths.map((p, i) => {
    const j = i < edges.length && same(i, p) ? i : edges.findIndex((_, k) => same(k, p));
    if (j < 0) return edgeArrowsOf({ kind: p.kind });
    used.add(j);
    return edgeArrowsOf(edges[j]);
  });
}

/**
 * Row 57b (C111, C119; 01f §5.2): how far (mm) the drawn path end is pulled back under a filled (triangle) head so the
 * line's square end lies where the head is at least as wide as the line: distance from the tip >= w L / W. Only for a
 * line wider than STROKE_PRIMARY (accent 0.72 mm, weight thick 0.70 mm); 0 otherwise, so other figures keep their bytes.
 * The head's refX moves back by the same amount (`arrowMarkerSvg`), so the tip does not move.
 */
/** @internal test seam */
export function headTrimMm(kind: DiagramEdgeKind, head: EdgeHead | "kind", line?: EdgeLine): number {
  const type = head === "kind" ? kindHeadType(kind) : head.type;
  const sw = edgeLineWidth(kind, line);
  if (type !== "triangle" || sw <= STROKE_PRIMARY + 1e-9) return 0;
  const L = ARROW_SIZES_MM[head === "kind" ? "m" : head.size];
  return Math.max(0, (sw * L) / (0.89 * L) - L / 18);
}

/** Row 57b: a polyline shortened by `d` mm at its end (zero-length pieces at the end are dropped first). */
function trimPolyline(pts: ReadonlyArray<readonly [number, number]>, d: number): Array<readonly [number, number]> {
  const out = [...pts];
  let rest = d;
  while (out.length >= 2) {
    const b = out[out.length - 1];
    const a = out[out.length - 2];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (len > rest + 1e-9) {
      out[out.length - 1] = [b[0] - ((b[0] - a[0]) * rest) / len, b[1] - ((b[1] - a[1]) * rest) / len];
      return out;
    }
    out.pop();
    rest -= len;
  }
  return out;
}

/** Row 57b (VIS-8): the non-default line style of an edge (`EdgeLine`); undefined = the kind's dash and width. */
function edgeLineOf(e: Pick<DiagramEdge, "kind"> & Partial<Pick<DiagramEdge, "dash" | "weight">>): EdgeLine | undefined {
  const line: EdgeLine = {};
  if (e.dash !== undefined && e.dash !== EDGE_KINDS[e.kind].pattern) line.dash = e.dash;
  if (e.weight !== undefined && !(e.weight === "normal" && e.kind !== "accent")) line.weight = e.weight;
  return line.dash || line.weight ? line : undefined;
}

/**
 * Row 57 (register N8-468): `head-<kind>` for the kind head, else `arrow-<end>-<type>-<size>-<kind>`.
 * Row 57b (C111): a connector with a `weight` other than its kind's gets `-<weight>` appended (`head-data-thick`,
 * `arrow-end-open-m-control-thin`), because the head's stroke follows the line width; a thick edge never reuses the
 * normal head. `dash` does not enter the id (heads are drawn solid).
 */
function edgeMarkerId(kind: DiagramEdgeKind, head: EdgeHead | "kind", at: "start" | "end", line?: EdgeLine): string {
  const w = line?.weight ? `-${line.weight}` : "";
  if (head === "kind") return `head-${kind}${w}`;
  return `arrow-${at}-${head.type}-${head.size}-${kind}${w}`;
}

/**
 * Kepala panah satu jenis (P4: solid terisi, open bergaris).
 * Swarm 1.2.8 row 57 (H-ARW, AC-HARW, 01f §5.3): drawn in `markerUnits="userSpaceOnUse"` mm at size `m` (3.2 mm),
 * no longer in stroke-width units (a 0.45 mm `control` edge drew a 1.62 mm head, under `ARROW_HEAD_MIN_MM`).
 */
export function edgeMarkerSvg(kind: DiagramEdgeKind): string {
  return arrowMarkerSvg(kind, "kind", "end");
}

/**
 * Row 57 (VIS-7, 01f §5.2): one arrowhead marker in mm. Length L = `ARROW_SIZES_MM[size]`, width W = 0.89 L; the
 * shape is drawn inside a 1 mm margin (P) so a stroked head is not clipped by the marker viewport. Shapes: triangle
 * filled in the kind colour; open = the triangle's two sides stroked at the edge width (>= 0.30 mm); diamond and
 * circle hollow (paper fill, kind-colour stroke). The outermost point of the head lies L/18 past the path end, as
 * the original `refX="3.4"` of 3.6 did, so the tip meets the node outline inside its stroke. Start markers are
 * separate definitions with the shape mirrored (tip towards the source); `orient="auto-start-reverse"` is not used
 * (support in the DOCX/PDF chain unverified, 01f risk R3).
 */
function arrowMarkerSvg(kind: DiagramEdgeKind, head: EdgeHead | "kind", at: "start" | "end", line?: EdgeLine): string {
  const type = head === "kind" ? kindHeadType(kind) : head.type;
  const L = ARROW_SIZES_MM[head === "kind" ? "m" : head.size];
  const W = 0.89 * L;
  const P = 1;
  // Row 57b (C111): the head's stroke follows the connector's effective width (>= 0.30 mm).
  const sw = Math.max(0.3, edgeLineWidth(kind, line));
  const col = colourOf(EDGE_KINDS[kind].colour);
  const mir = at === "start";
  // x of a point of the end-pointing shape (tip at x = L), mirrored for a start head, shifted by the margin
  const X = (x: number) => r2(P + (mir ? L - x : x));
  const Y = (y: number) => r2(P + y);
  // how far the drawn outline reaches past its geometric tip: the miter of a stroked vertex, half the stroke of a circle
  const reach = type === "triangle" ? 0 : type === "open" ? sw / 2 / Math.sin(Math.atan(W / 2 / L)) : type === "diamond" ? sw / 2 / Math.sin(Math.atan(W / L)) : sw / 2;
  const tip = type === "circle" ? L / 2 + W / 2 : L;
  // Row 57b (C119): the path stops `headTrimMm` before its geometric end under a filled head on a wide line.
  const ref = tip + reach - L / 18 - headTrimMm(kind, head, line);
  const body =
    type === "triangle"
      ? `<path d="M${X(0)},${Y(0)} L${X(L)},${Y(W / 2)} L${X(0)},${Y(W)} Z" fill="${col}"/>`
      : type === "open"
        ? `<path d="M${X(0)},${Y(0)} L${X(L)},${Y(W / 2)} L${X(0)},${Y(W)}" fill="none" stroke="${col}" stroke-width="${r2(sw)}"/>`
        : type === "diamond"
          ? `<path d="M${X(0)},${Y(W / 2)} L${X(L / 2)},${Y(0)} L${X(L)},${Y(W / 2)} L${X(L / 2)},${Y(W)} Z" fill="${PAPER}" stroke="${col}" stroke-width="${r2(sw)}"/>`
          : `<circle cx="${X(L / 2)}" cy="${Y(W / 2)}" r="${r2(W / 2)}" fill="${PAPER}" stroke="${col}" stroke-width="${r2(sw)}"/>`;
  return (
    `<marker id="${edgeMarkerId(kind, head, at, line)}" markerUnits="userSpaceOnUse" markerWidth="${r2(L + 2 * P)}" ` +
    `markerHeight="${r2(W + 2 * P)}" refX="${X(ref)}" refY="${Y(W / 2)}" orient="auto">${body}</marker>`
  );
}

/** Pola arsiran 45/135 derajat (isian diagram tahan fotokopi). */
export function hatchPatternSvg(angle: 45 | 135): string {
  return (
    `<pattern id="datum-hatch${angle}" width="1.6" height="1.6" patternUnits="userSpaceOnUse" ` +
    `patternTransform="rotate(${angle})"><line x1="0" y1="0" x2="0" y2="1.6" stroke="${colourOf("ink400")}" stroke-width="0.3"/></pattern>`
  );
}

/** Row 124: what a figure actually draws from `<defs>`. */
export interface DiagramDefsUse {
  kinds: Iterable<DiagramEdgeKind>;
  hatch45: boolean;
  hatch135: boolean;
  /**
   * Swarm 1.2.8 row 57 (VIS-7): the heads of each connector, in the order of `kinds` (`edgeArrowsOf`). Absent = every
   * connector draws its kind head. A kind head is defined only when a connector draws it.
   */
  arrows?: ReadonlyArray<EdgeArrows>;
}

/**
 * Blok `<defs>` sebagai baris-baris terpisah (urutan Python: arsiran, kepala panah terurut).
 * Swarm patch (row 124, CP-43 / C23 check 25; DT-06 ID p.48): with `use`, only the hatch patterns
 * and arrow heads the figure references are defined, so no unused colour (the alert and verd
 * heads of the original) is printed into the file. Without `use` = the original full block.
 */
export function diagramDefs(use?: DiagramDefsUse): string[] {
  if (!use) return ["<defs>", hatchPatternSvg(45), hatchPatternSvg(135), ...EDGE_KIND_NAMES_SORTED.map(edgeMarkerSvg), "</defs>"];
  const all = [...use.kinds];
  const arrows = all.map((_, i) => use.arrows?.[i] ?? DEFAULT_ARROWS);
  // Row 57b (C111): a kind head drawn with a non-default weight is its own definition (`head-<kind>-<weight>`).
  const kinds = new Set(all.filter((_, i) => arrows[i].end === "kind" && !arrows[i].line?.weight));
  const out: string[] = [];
  if (use.hatch45) out.push(hatchPatternSvg(45));
  if (use.hatch135) out.push(hatchPatternSvg(135));
  out.push(...EDGE_KIND_NAMES_SORTED.filter((k) => kinds.has(k)).map(edgeMarkerSvg));
  // Row 57 (VIS-7): the other heads after the kind heads, one definition per id, sorted by id (stable bytes).
  const extra = new Map<string, string>();
  all.forEach((k, i) => {
    const a = arrows[i];
    const ln = a.line?.weight ? a.line : undefined;
    if (a.start) extra.set(edgeMarkerId(k, a.start, "start", ln), arrowMarkerSvg(k, a.start, "start", ln));
    if (a.end && (a.end !== "kind" || ln)) extra.set(edgeMarkerId(k, a.end, "end", ln), arrowMarkerSvg(k, a.end, "end", ln));
  });
  out.push(...[...extra.keys()].sort().map((id) => extra.get(id)!));
  return out.length ? ["<defs>", ...out, "</defs>"] : [];
}

/**
 * Swarm patch (row 124, CP-28/CP-48; DT-15 ID p.41, 9.5 p.57): figure caption line. When the line
 * starts with the label (`GAMBAR 4.1`), the label is set in a SemiBold `<tspan>` and the sentence
 * follows at the caption weight, in the same `<text>` (one caption element, as before).
 */
export function captionSvg(x: PyNumber, y: PyNumber, line: string, label: string, opts: SvgTextOptions = {}): string {
  const shell = svgText(x, y, "", opts);
  if (!label || !line.startsWith(label)) return svgText(x, y, line, opts);
  const head = shell.slice(0, -"</text>".length);
  return `${head}<tspan font-weight="600">${escText(label)}</tspan>${escText(line.slice(label.length))}</text>`;
}

/**
 * Komentar generator (padanan baris komentar Python; bukan elemen). Nilai yang
 * disisipkan lewat `xmlCommentText`: tidak pernah memuat "--" (S84 #3), walau
 * `family` di jalur build sudah tervalidasi ke enum keluarga.
 */
export function generatorComment(family: string): string {
  const fam = xmlCommentText(escText(family));
  const tok = xmlCommentText(escText(DIAGRAM_TOKENS.sourceName));
  return `<!-- generator studio engine/diagram (port datum_diagram.py v2.0.0 Garis A, rebuild DHS-RB-04) | family=${fam} | token=${tok} -->`;
}

/** Komentar kewajiban apparatus page (P6, dilaporkan lint cek 36). */
export const APPARATUS_REQUIRED_COMMENT =
  "<!-- DATUM-APPARATUS-REQUIRED: caption, source dan baris kunci dicetak oleh halaman, bukan oleh SVG ini (P6, lint cek 36) -->";

/** Latar kertas penuh lembar. */
export function paperRectSvg(widthMm: number, heightMm: number): string {
  return `<rect x="0" y="0" width="${pyNum(widthMm, 3)}" height="${pyNum(heightMm, 3)}" fill="${PAPER}"/>`;
}

/** Garis lurus bertoken (pemisah lajur, parit, garis kehidupan). */
export function lineSvg(
  x1: PyNumber,
  y1: PyNumber,
  x2: PyNumber,
  y2: PyNumber,
  colourToken: string,
  strokeW: number,
  dash?: string | null,
): string {
  const d = dash ? ` stroke-dasharray="${dash}"` : "";
  // Swarm row 165O (C204 item 4): explicit fill="none" on a stroke-only line.
  return `<line x1="${pyNum(x1, 2)}" y1="${pyNum(y1, 2)}" x2="${pyNum(x2, 2)}" y2="${pyNum(y2, 2)}" fill="none" stroke="${colourOf(colourToken)}" stroke-width="${r2(strokeW)}"${d}/>`;
}

/**
 * Lompatan silang pada lintasan horizontal (r = 0,9 mm).
 * Swarm 1.2.8 row 57b (VIS-9, 01f §3.3 Jumps): with `arrows` (the connector's `edgeArrowsOf`), the hop stroke is the
 * connector's `weight` when set, else today's `STROKE_PRIMARY` (also for `accent`).
 */
export function hopSvg(hx: number, hy: number, kind: DiagramEdgeKind, arrows?: EdgeArrows): string {
  const r = LIMITS.hop_radius_mm;
  const sw = arrows?.line?.weight ? WEIGHT_MM[arrows.line.weight] : STROKE_PRIMARY;
  return (
    `<path d="M ${r2(hx - r)} ${r2(hy)} A ${r2(r)} ${r2(r)} 0 0 1 ${r2(hx + r)} ${r2(hy)}" ` +
    `fill="none" stroke="${colourOf(EDGE_KINDS[kind].colour)}" stroke-width="${r2(sw)}"/>`
  );
}

/** Pita kertas pemutus garis di belakang label tepi (`_label_knockout`; my = garis dasar). */
export function labelKnockoutSvg(mx: number, my: number, text: unknown, sheetW: number, kwMm?: number): string {
  const r = role("evidence_rail");
  const size = pt2mm(r.size);
  const tr = r.track_em;
  // Python memakai pt2mm(size) atas size yang sudah mm (dipertahankan untuk paritas).
  const lw = estTextMm(text, "evidence_rail") + (tr ? pt2mm(size) * tr * pyLen(pyStr(text)) : 0.0);
  // FIG-02b: saat fit, lebar pita = lebar mono terukur 0,6 em + 1,6 (`fit/labels.ts knockWidthMm`).
  const kw = kwMm ?? lw + 1.6;
  const kh = size * 1.7;
  const kx = Math.min(Math.max(mx - kw / 2.0, 0.0), Math.max(0.0, sheetW - kw));
  const ky = my - size * 1.15;
  return `<rect x="${r2(kx)}" y="${r2(ky)}" width="${r2(kw)}" height="${r2(kh)}" fill="${PAPER}"/>`;
}

/** Label konektor: pita knockout lalu teks evidence_rail berwarna jenis. */
export function edgeLabelSvg(mx: number, my: number, label: unknown, kind: DiagramEdgeKind, sheetW: number, kwMm?: number): string[] {
  return [
    labelKnockoutSvg(mx, my, label, sheetW, kwMm),
    svgText(mx, my, label, { role: "evidence_rail", colourToken: EDGE_KINDS[kind].colour, anchor: "middle" }),
  ];
}
