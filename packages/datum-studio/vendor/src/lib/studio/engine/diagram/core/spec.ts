/**
 * Baca dan validasi diagram-spec (port `datum_diagram.py:250-387`).
 *
 * - `loadSpec`: tolak Mermaid (DATUM-31, 422), parse JSON, cerminkan
 *   `source`/`sources`.
 * - `validateSpec`: SEMUA cek kontrak P1 + cek tahap-build P8 yang bisa diputus
 *   dari spek saja, dengan id cek identik dengan daftar `ran` Python. Satu entri
 *   PASS per cek yang lolos; satu entri FAIL per pelanggaran (pesan = teks Python).
 *   Urutan entri = urutan eksekusi Python, sehingga FAIL pertama = cacat yang
 *   dilempar Python.
 * - `assertValidSpec`: perilaku Python persis (lempar `DiagramDefect` pada FAIL
 *   pertama, kembalikan daftar `ran`), dipakai build (S30) dan `estimate`.
 */
import type { DiagramEdgeKind, LintIssue, ProvenanceMark, StudioDiagramV1 } from "../../../contract";
import {
  DIAGRAM_ARROW_SIZES,
  DIAGRAM_ARROW_TYPES,
  DIAGRAM_EDGE_DASHES,
  DIAGRAM_EDGE_ROUTES,
  DIAGRAM_EDGE_SIDES,
  DIAGRAM_EDGE_WEIGHTS,
  DIAGRAM_EVENT_TYPES,
  DIAGRAM_JUMPS,
  DIAGRAM_LABEL_AT,
  DIAGRAM_LANE_ORIENTATIONS,
  isPrintedMark,
} from "../../../contract/enums";
import { diagramLegendTexts } from "../../../contract/types/diagram";
import { DiagramDefect } from "./defect";
import { type DiagramGrid, resolveDiagramGrid, widthLabel } from "./grid";
import { autoKeyEntries, isKnownKeySymbol, type KeyEntry } from "./key";
import { pyRepr, pyReprFloat, pyStr } from "./pyfmt";
import { rackEmptyUnitReports, rackSpecIssues } from "./spec-rack";
import { relmatrixSpecIssues } from "./spec-relmatrix";
import { scaleplanSpecIssues } from "./spec-scaleplan";
import { timelineSpecIssues } from "./spec-timeline";
import {
  EDGE_KINDS,
  EDGE_KIND_NAMES_SORTED,
  FAMILIES,
  FAMILY_NAMES_SORTED,
  LIMITS,
  MARKS,
  MARK_NAMES_SORTED,
  NEUTRAL_INK_TOKENS,
  SHAPES,
  SHAPE_NAMES_SORTED,
} from "./tokens";

/**
 * Penanda teks Mermaid (P7, `datum_diagram.py:251`). Daftar ini kini hanya
 * label pesan/dokumentasi; pencocokan memakai `MERMAID_FENCE` dan
 * `MERMAID_HEADER_LINE` (IP-39b, S84 #6, menantang D-50).
 */
export const MERMAID_TELL = [
  "```mermaid",
  "graph TD",
  "graph LR",
  "flowchart TD",
  "flowchart LR",
  "sequenceDiagram",
  "stateDiagram",
] as const;

/** Pagar blok kode Mermaid (```mermaid / ~~~mermaid), di mana pun, tanpa beda huruf. */
export const MERMAID_FENCE = /(?:```|~~~)[ \t]*mermaid\b/i;

/**
 * Baris kepala diagram Mermaid NYATA: di awal baris (boleh diawali spasi),
 * kata kunci kepala lalu arah, dan baris itu tidak memuat teks lain kecuali
 * pernyataan Mermaid setelah ";" (bentuk satu baris `graph TD; A-->B`).
 * Tanpa beda huruf (niat D-50 dipertahankan), tetapi terikat posisi + batas kata.
 * Positif: "graph TD", "  flowchart LR", "graph TD; A-->B", "sequenceDiagram",
 * "stateDiagram-v2". Negatif: "Alur data paragraph TD-3.", "graph TD-3 rev",
 * "Diagram sequenceDiagram lama", "Telegraph LR".
 */
export const MERMAID_HEADER_LINE =
  /^[ \t]*(?:(?:graph|flowchart)[ \t]+(?:TD|TB|BT|LR|RL)|sequenceDiagram|stateDiagram(?:-v2)?)[ \t]*(?:;.*)?$/im;

/** Penanda Mermaid yang cocok pada satu teks, atau null. */
export function mermaidTellOf(text: string): string | null {
  const fence = MERMAID_FENCE.exec(text);
  if (fence) return fence[0];
  const head = MERMAID_HEADER_LINE.exec(text);
  return head ? head[0].trim() : null;
}

function* stringValues(v: unknown): Generator<string> {
  if (typeof v === "string") yield v;
  else if (Array.isArray(v)) for (const x of v) yield* stringValues(x);
  else if (isObj(v)) for (const x of Object.values(v)) yield* stringValues(x);
}

/** Urutan id cek validasi spek Garis A (`ran` dari validate_spec). */
export const SPEC_CHECK_IDS = [
  // Swarm 1.3.3 row 52 (ST-5): first, and listed in `ran` only when it fails (a spec without a token keeps its report).
  "PLACEHOLDER_UNFILLED",
  "P1-family",
  "P1-id",
  "P1-title",
  // Swarm 1.3.7 row 97 (spec F 6.3, OQ-5): title vs caption. REPORT only (never in `ran`), and only when the caller
  // passes the block caption (`ValidateSpecOptions.caption`); runs right after P1-title.
  "DATUM-41",
  "P1-classification",
  "P1-width_mm",
  "P1-apparatus",
  "P1-sources",
  "P1-direction",
  "P1-nodes+P3-shapes",
  // Swarm 1.2.8 row 52c (01f §1.5, §2.2, §3.3, §3.6; N8-267..N8-271): run only when the spec carries the field.
  "P1-event_type",
  "P1-containers",
  // Swarm 1.3.8 row 54c (F11-A 3.3, 4.3, 5.3; F11-B 4; inserted after P1-containers, F11-B F7): the seven kinds'
  // checks. Each runs (and enters `ran`) only for its family or when the spec carries one of its fields (C-16), so a
  // spec without the 1.3.8 fields keeps its `ran` list. DATUM-49 is REPORT only (never in `ran`).
  "P1-sld",
  "DATUM-42",
  "DATUM-43",
  "P1-fragments",
  "DATUM-44",
  "DATUM-45",
  "DATUM-46",
  "P1-gatetree",
  "DATUM-47",
  "DATUM-48",
  "P1-rack",
  "DATUM-49",
  "P1-relmatrix",
  "P1-timeline",
  "P1-scaleplan",
  "DATUM-35",
  "DATUM-24",
  "DATUM-26",
  "P1-edge-style",
  "P1-via",
  "P3-via-family",
  // Swarm 1.3.7 row 89 (spec F 3.5, OQ-5): key labels. REPORT only, never PASS or FAIL, so it is never in `ran` and
  // never refuses a build; listed before DATUM-34 (it runs just before it) so DATUM-25L stays right after DATUM-34.
  "DATUM-40",
  "DATUM-34",
  // Swarm 1.2.8 row 35c (H-T06, D-H1, N8-212): line-style budget; runs only above LINE_STYLE_MAX_WITH_MARK styles.
  "DATUM-25L",
  "P3-diamond-exits",
] as const;
export const RELEASE_CHECK_ID = "P1-labels_verified";

type Json = Record<string, unknown>;

/**
 * Swarm 1.3.3 row 52 (ST-5, register 03 s2 and s7): id of the refusal for an unfilled `{{key}}` in a diagram spec.
 * The same string is the spec check id (build of preview and render) and the lint registry id (document lint).
 */
/** @internal test seam */
export const PLACEHOLDER_CHECK_ID = "PLACEHOLDER_UNFILLED";

/**
 * The placeholder form of the register: `{{key}}` with `key` = `[A-Za-z0-9_.-]{1,64}`; spaces or tabs between the
 * braces and the key are allowed (`{{ key }}` is the same unfilled slot). Anything else in braces is text and is
 * printed as written: `{nama}`, `{{a b}}`, `{{#each x}}`, `{{ .Values.x | quote }}`. A literal bare key in double
 * braces is written with a space between the braces: `{ {kunci} }` (no escape sequence, so what is printed is what
 * was written and no print path has to undo anything).
 */
const PLACEHOLDER_TOKEN = /\{\{[ \t]*([A-Za-z0-9_.-]{1,64})[ \t]*\}\}/g;

/** Itemised tokens in one refusal message; the rest are counted. */
const PLACEHOLDER_DETAIL_MAX = 8;
/** Depth bound of the walk (a diagram spec is at most 5 deep; the bound only stops a hostile input). */
const PLACEHOLDER_DEPTH_MAX = 16;

interface UnfilledPlaceholder {
  /** JSON pointer to the string that holds the token, relative to the spec. */
  pointer: string;
  /** The token as written, braces included. */
  token: string;
  key: string;
}

/**
 * Every unfilled `{{key}}` in a diagram spec, in document order. Every string value at any depth is read: a string
 * of a diagram spec is either printed (labels, sub lines, tags, titles, key, source and note rows, zone, lane, phase
 * and pool labels) or used as a reference (`id`, `from`, `to`, `members`, `ref.figure`, `ref.key`), and the remaining
 * ones are closed enums that a token breaks anyway. Property names are not read. Pure; never throws.
 */
export function unfilledPlaceholders(spec: unknown): UnfilledPlaceholder[] {
  const out: UnfilledPlaceholder[] = [];
  const walk = (v: unknown, pointer: string, depth: number): void => {
    if (typeof v === "string") {
      for (const m of v.matchAll(PLACEHOLDER_TOKEN)) out.push({ pointer, token: m[0], key: m[1] });
      return;
    }
    if (depth >= PLACEHOLDER_DEPTH_MAX) return;
    if (Array.isArray(v)) {
      v.forEach((x, i) => walk(x, `${pointer}/${i}`, depth + 1));
      return;
    }
    if (!isObj(v)) return;
    for (const k of Object.keys(v)) walk(v[k], `${pointer}/${k.replaceAll("~", "~0").replaceAll("/", "~1")}`, depth + 1);
  };
  if (isObj(spec)) walk(spec, "", 0);
  return out;
}

/** One refusal text for all tokens of a spec: each token with its field, then what to do. */
function unfilledPlaceholderDetail(found: readonly UnfilledPlaceholder[]): string {
  const shown = found.slice(0, PLACEHOLDER_DETAIL_MAX).map((u) => `${u.token} di ${u.pointer}`);
  const rest = found.length - shown.length;
  return (
    `${PLACEHOLDER_CHECK_ID}: ${found.length} penanda {{kunci}} belum terisi: ${shown.join("; ")}${rest > 0 ? `; dan ${rest} lagi` : ""}. ` +
    "Ganti setiap penanda dengan nilainya; penanda tidak pernah dicetak apa adanya. " +
    "Kurung ganda yang memang teks ditulis berjarak: { {kunci} }"
  );
}

function isObj(v: unknown): v is Json {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function has(o: Json, k: string): boolean {
  return Object.prototype.hasOwnProperty.call(o, k);
}

/** `x or []` Python untuk medan larik. */
function listOf(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

/** Python truthiness untuk nilai JSON. */
function truthy(v: unknown): boolean {
  if (v === null || v === undefined || v === false || v === 0 || v === "") return false;
  if (Array.isArray(v)) return v.length > 0;
  if (isObj(v)) return Object.keys(v).length > 0;
  return true;
}

/** `%r` Python atas nilai JSON (pesan cacat identik dengan Garis A). */
const reprish = pyRepr;

/** `float(x)` Python yang toleran (string angka diterima; selain itu NaN). */
function pyFloat(v: unknown): number {
  if (typeof v === "number") return v;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "string" && v.trim() !== "") {
    const n = Number(v.trim());
    return n;
  }
  return Number.NaN;
}

/** P1/Tabel 6.1 SOURCE: cerminkan `source` <-> `sources[]` (memutasi objek). */
export function mirrorSource<T extends Json>(spec: T): T {
  const s = spec as Json;
  if (has(s, "source") && !has(s, "sources")) {
    s.sources = Array.isArray(s.source) ? s.source : [s.source];
  } else if (has(s, "sources") && !has(s, "source")) {
    s.source = s.sources;
  }
  return spec;
}

export interface LoadSpecOptions {
  /** Nama berkas asal (ekstensi `.mmd`/`.mermaid` ditolak). */
  fileName?: string;
}

/**
 * Baca spek dari teks JSON, byte UTF-8, atau objek. Objek disalin dalam
 * (masukan pemanggil tidak dimutasi). Mermaid ditolak 422 `DATUM-31`.
 *
 * Aturan DATUM-31 (IP-39b, S84 #6; menggantikan substring D-50): Mermaid
 * terdeteksi bila (a) ada pagar ```mermaid/~~~mermaid, atau (b) ada BARIS yang
 * merupakan kepala diagram Mermaid (`MERMAID_HEADER_LINE`). Diperiksa pada teks
 * mentah (sebelum parse; menangkap sumber .mmd yang ditempel) dan pada setiap
 * nilai string spek hasil parse (baris di dalam label/judul berbaris ganda).
 * Kata biasa yang kebetulan berakhir "graph" (paragraph, telegraph) diikuti
 * TD/LR di tengah kalimat tidak lagi ditolak. Tanpa beda huruf seperti D-50
 * (Garis A hanya pernah mencocokkan "```mermaid").
 */
export function loadSpec(input: unknown, opts: LoadSpecOptions = {}): StudioDiagramV1 {
  const name = opts.fileName ?? "";
  const lowName = name.toLowerCase();
  if (lowName.endsWith(".mmd") || lowName.endsWith(".mermaid")) {
    throw new DiagramDefect(`DATUM-31: sumber Mermaid (${name}) dilarang dalam keluaran (P7)`, {
      checkId: "DATUM-31",
      code: "DATUM-31",
    });
  }
  let raw: string;
  if (typeof input === "string") raw = input;
  else if (input instanceof Uint8Array) raw = new TextDecoder("utf-8").decode(input);
  else if (isObj(input)) raw = JSON.stringify(input);
  else {
    throw new DiagramDefect("diagram-spec harus objek JSON", { code: "SCHEMA_INVALID" });
  }
  if (raw.charCodeAt(0) === 0xfeff) raw = raw.slice(1);
  const mermaid = (tell: string): DiagramDefect =>
    new DiagramDefect(
      `DATUM-31: sumber Mermaid terdeteksi ('${tell}') — gambar dibangun dari diagram-spec.json, bukan Mermaid (P7)`,
      { checkId: "DATUM-31", code: "DATUM-31" },
    );
  const rawTell = mermaidTellOf(raw);
  if (rawTell !== null) throw mermaid(rawTell);
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (ex) {
    const msg = ex instanceof Error ? ex.message : String(ex);
    throw new DiagramDefect(`diagram-spec bukan JSON valid: ${msg}`, { code: "JSON_MALFORMED" });
  }
  if (!isObj(parsed)) {
    throw new DiagramDefect("diagram-spec harus objek JSON", { code: "SCHEMA_INVALID" });
  }
  for (const v of stringValues(parsed)) {
    const tell = mermaidTellOf(v);
    if (tell !== null) throw mermaid(tell);
  }
  return mirrorSource(parsed) as unknown as StudioDiagramV1;
}

export interface ValidateSpecOptions {
  /** Gerbang rilis: `labels_verified` wajib true (cek `P1-labels_verified`). */
  release?: boolean;
  /** D-245: grid turunan templat (lebar sah `P1-width_mm`); absen = A4 128/166. */
  grid?: DiagramGrid;
  /**
   * Swarm 1.3.7 row 97 (spec F 6.3): the document block caption of this figure. Given -> DATUM-41 compares the
   * authored title with it (REPORT only). Absent (direct diagram tools, raw v1 specs where `title` is required and
   * not an authored conclusion field) -> DATUM-41 does not run, so their reports and `ran` lists are unchanged.
   */
  caption?: string;
}

/** Swarm 1.2.6 row 45 (T-11, N-109): values of the ranked flow `direction` (schema enum, mirrored here). */
const DIRECTION_VALUES: ReadonlySet<unknown> = new Set(["TB", "LR"]);

/**
 * Swarm 1.2.6 row 45 (T-11, N-159, 01e §6.3-6.4): the `P1-direction` defect of a diagram spec, or null.
 * One text for `validateSpec` (build/preview) and the by-construction gate at submit (D-271 pattern).
 * `pointer` is relative to the spec. Absent `direction` = legacy flow = null (no change for stored figures).
 * A value outside TB/LR is refused here too (defence in depth behind the schema enum, SEC-23), so a spec that
 * bypassed the schema never reaches a layout or ELK option with it.
 */
export function directionIssue(spec: unknown): { detail: string; pointer: string } | null {
  if (!isObj(spec) || !has(spec, "direction") || spec.direction === undefined) return null;
  const v = spec.direction;
  if (!DIRECTION_VALUES.has(v)) {
    const shown = typeof v === "string" ? JSON.stringify(v.slice(0, 16)) : typeof v;
    return { detail: `direction ${shown} harus "TB" atau "LR" (arah kanan-ke-kiri atau bawah-ke-atas tidak didukung)`, pointer: "/direction" };
  }
  const fam = typeof spec.family === "string" ? spec.family : pyStr(spec.family);
  if (fam !== "flow") {
    const hint =
      fam === "layered" || fam === "topology" || fam === "stack"
        ? `arah tingkat (class.tier) tetap atas-bawah; untuk alur kiri-kanan pakai family flow + direction "LR", atau graph + class.col/row`
        : fam === "graph"
          ? "kolom diatur class.col/row; hapus direction"
          : "hapus direction";
    return { detail: `direction hanya untuk family flow (family '${fam.slice(0, 32)}'); ${hint}`, pointer: "/direction" };
  }
  if (has(spec, "per_row") && spec.per_row !== undefined) {
    return { detail: "per_row membungkus urutan daftar, direction menata menurut konektor; pakai salah satu", pointer: "/per_row" };
  }
  return null;
}

/**
 * Swarm 1.2.8 row 53a (H-D35, 01f §1.4): DATUM-35 message entries, each dialect once with one example node, in node
 * order: `ISO 5807 (n1: stadium); BPMN (n4: task)`. Single-dialect nodes name the dialects; a multi-dialect node
 * (diamond) is listed only when none of its dialects is already named, as `ISO 5807 / BPMN (n2: diamond)`.
 */
function notationEntries(nodes: ReadonlyArray<{ id: string; shape: string; set: readonly string[] }>): string {
  const covered = new Set<string>();
  const entries: Array<{ at: number; text: string }> = [];
  const add = (i: number) => {
    const n = nodes[i];
    if (n.set.some((d) => covered.has(d))) return;
    n.set.forEach((d) => covered.add(d));
    entries.push({ at: i, text: `${n.set.join(" / ")} (${n.id}: ${n.shape})` });
  };
  nodes.forEach((n, i) => n.set.length === 1 && add(i));
  nodes.forEach((n, i) => n.set.length > 1 && add(i));
  return entries
    .sort((a, b) => a.at - b.at)
    .map((e) => e.text)
    .join("; ");
}

// ---------------------------------------------------------------------------------------------------------------
// Swarm 1.2.8 row 52c (contributor to AC-VIS2a, VIS3a, VIS3b, VIS4, VIS5, VIS6, VIS7; plan P-20, P-24): the M3
// field-level spec checks. Each runs (and is listed in `ran`) only when the spec carries one of its fields, the
// P1-direction pattern, so a spec without the 1.2.8 fields keeps its report byte-for-byte. The contract refuses most
// bad values first (SCHEMA_INVALID); these repeat the rules for v1 artefacts and specs that bypass the schema.
// ---------------------------------------------------------------------------------------------------------------

/** 01f §1.5 (N8-271): shapes that may carry `event_type`. */
const EVENT_SHAPES: ReadonlySet<string> = new Set(["event_start", "event_intermediate", "event_end"]);
/** 01f §1.5: decision shapes checked by `P3-diamond-exits` (diamond + the four BPMN gateways). */
const DECISION_SHAPES: ReadonlySet<string> = new Set([
  "diamond",
  "gateway_exclusive",
  "gateway_parallel",
  "gateway_inclusive",
  "gateway_complex",
]);
/** 01f §3.1: edge fields whose values or combinations `P1-edge-style` checks (`via` is `P1-via`). */
const EDGE_STYLE_ENUMS: ReadonlyArray<readonly [string, readonly string[]]> = [
  ["route", DIAGRAM_EDGE_ROUTES],
  ["from_side", DIAGRAM_EDGE_SIDES],
  ["to_side", DIAGRAM_EDGE_SIDES],
  ["arrow_start", DIAGRAM_ARROW_TYPES],
  ["arrow_end", DIAGRAM_ARROW_TYPES],
  ["arrow_start_size", DIAGRAM_ARROW_SIZES],
  ["arrow_end_size", DIAGRAM_ARROW_SIZES],
  ["dash", DIAGRAM_EDGE_DASHES],
  ["weight", DIAGRAM_EDGE_WEIGHTS],
  ["label_at", DIAGRAM_LABEL_AT],
];
const EDGE_STYLE_FIELDS: readonly string[] = [...EDGE_STYLE_ENUMS.map(([k]) => k), "from_slot", "to_slot"];
/**
 * Swarm 1.2.8 row 57b (AC-VIS8, 01f §3.5, N8-212): DATUM-25L line-style key of one edge = (kind, effective dash,
 * effective weight). The kind's own pattern and width are the absent fields (`normal` on a non-accent kind; on `accent`
 * absent = its 1.6 x width, `normal` = 0.45 mm, a style of its own). Shown as the kind alone when both are the kind's,
 * else `kind/dash/weight` with the effective values.
 */
function lineStyleKey(kind: DiagramEdgeKind, dash: unknown, weight: unknown): string {
  const meta = EDGE_KINDS[kind];
  const d = typeof dash === "string" ? dash : meta.pattern;
  const w = typeof weight === "string" && !(weight === "normal" && kind !== "accent") ? weight : kind === "accent" ? "accent" : "normal";
  return d === meta.pattern && w === (kind === "accent" ? "accent" : "normal") ? kind : `${kind}/${d}/${w}`;
}

/** Row 57 (ST-6): DATUM-25L is listed in `ran` above this many styles (the former lower limit; 52c rule). */
const LINE_STYLES_LISTED_ABOVE = 3;
/** Row 57 (ST-6, C23): the budget before 1.3.3 (1.2.8 row 35c); within it every verdict stays as it was. */
const FORMER_LINE_STYLE_MAX = 4;
const FORMER_LINE_STYLE_MAX_WITH_MARK = 3;

/**
 * Swarm 1.3.3 row 57 (ST-6, C23): how a line style prints: `pola <dash>, warna <tinta|token>, tebal <weight>`. The
 * neutral ink greys are one colour (`NEUTRAL_INK_TOKENS`), as DATUM-25 counts them.
 */
function lineStyleLook(kind: DiagramEdgeKind, dash: unknown, weight: unknown): string {
  const meta = EDGE_KINDS[kind];
  const d = typeof dash === "string" ? dash : meta.pattern;
  const w = typeof weight === "string" && !(weight === "normal" && kind !== "accent") ? weight : kind === "accent" ? "aksen" : "normal";
  const c = (NEUTRAL_INK_TOKENS as readonly string[]).includes(meta.colour) ? "tinta" : meta.colour;
  return `pola ${d}, warna ${c}, tebal ${w}`;
}

/** 01f §3.3 (D-V3): families where an author may place bend points (`flow` only without `direction`). */
const VIA_FAMILIES = "flow tanpa direction, graph, swimlane";

/** Present and not `undefined` (JSON has no undefined; an object literal may). */
function given(o: Json, k: string): boolean {
  return has(o, k) && o[k] !== undefined;
}

/** Short quoted form of a refused value for a message (no long user text echoed). */
function shown(v: unknown): string {
  return typeof v === "string" ? JSON.stringify(v.slice(0, 32)) : pyStr(v).slice(0, 32);
}

// ---------------------------------------------------------------------------------------------------------------
// Swarm 1.3.8 row 54c (F11-A 3.3, 4.3, 5.3; F11-B 3.x.3, 4, C9): spec checks of the seven F11 kinds. Field checks
// (P1-sld, P1-fragments, P1-gatetree, P1-rack, P1-relmatrix, P1-timeline, P1-scaleplan) run when the spec carries a
// field of the kind, and refuse it on another family; the kind rules run only on their family. Nothing here runs for
// a spec without the 1.3.8 fields, except DATUM-47/48 and the three new families, which had no spec before. The
// layout-dependent parts (derived-level cycle of a ranked sld, capacity) stay with the layout rows.
// ---------------------------------------------------------------------------------------------------------------

type FailFn = (checkId: string, detail: string, pointer?: string) => void;
type PassFn = (checkId: string, before: number) => void;

/** F11-A 3.2 rule 9 (C-6): the switching symbols an interlock may join. */
const SLD_SWITCHING: ReadonlySet<unknown> = new Set(["iec:breaker", "iec:changeover", "iec:contactor", "iec:disconnector", "iec:switch"]);
const DATUM_42_HINT = "interlok hanya antara dua perangkat hubung bersebelahan pada satu tingkat (GD-10-04)";
const DATUM_43_HINT = "SLD dari atas ke bawah: sumber di atas, beban di bawah (GD-10-07)";
/** F11-A 4.2 rule 6: fragment nesting levels allowed (outermost = 1). */
const FRAGMENT_DEPTH_MAX = 3;

/** F11-B kinds: spec, node and zone fields each P1-<kind> check owns (names as the schema, row 54b). */
const F11B_KIND_FIELDS: ReadonlyArray<{
  family: string;
  checkId: string;
  spec: readonly string[];
  node: readonly string[];
  zone: readonly string[];
  run: (spec: Readonly<Record<string, unknown>>) => Array<{ detail: string; pointer?: string }>;
}> = [
  { family: "rack", checkId: "P1-rack", spec: ["units", "rack_face", "u_height_mm", "rack_width_mm"], node: ["size", "half_depth", "kw", "kg"], zone: [], run: rackSpecIssues },
  { family: "relmatrix", checkId: "P1-relmatrix", spec: ["cells"], node: ["matrix_axis"], zone: [], run: relmatrixSpecIssues },
  { family: "timeline", checkId: "P1-timeline", spec: ["time_axis", "status_at"], node: ["at", "start", "end", "uncertain"], zone: [], run: timelineSpecIssues },
  {
    family: "scaleplan",
    checkId: "P1-scaleplan",
    spec: ["scale_denominator", "extent_m", "view", "north_deg", "north_ref", "crs", "grid_m"],
    node: ["at_m", "size_m"],
    zone: ["area_m"],
    run: scaleplanSpecIssues,
  },
];

function isPowerEdge(e: Json): boolean {
  return e.kind !== "control";
}

function isRailNode(n: Json): boolean {
  return n.shape === "bus" || n.symbol === "iec:busbar";
}

/**
 * F11-A 3.2 mode selection: ranked sld when the spec has `interlocks`, a node draws `iec:busbar` without `shape: "bus"`,
 * or an edge enters the first rail (node order) from a non-rail node. Same triggers as the layout's `sldRanked` (row 61a).
 */
function sldRankedMode(spec: Json, nodes: readonly Json[], edges: readonly Json[]): boolean {
  if (given(spec, "interlocks")) return true;
  if (nodes.some((n) => n.symbol === "iec:busbar" && n.shape !== "bus")) return true;
  const first = nodes.find(isRailNode);
  if (!first) return false;
  const rail = new Set(nodes.filter(isRailNode).map((n) => n.id));
  return edges.some((e) => e.to === first.id && !rail.has(e.from));
}

/**
 * F11-A 3.2 rule 1: sld levels. `class.row` on every node -> those; on none -> longest power-edge depth from the nodes
 * without an incoming power edge; on some -> "partial". A power cycle in the derived case -> null (the layout refuses it).
 */
function sldLevels(nodes: readonly Json[], edges: readonly Json[]): Map<unknown, number> | "partial" | null {
  const rowOf = (n: Json): unknown => (isObj(n.class) ? n.class.row : undefined);
  const withRow = nodes.filter((n) => rowOf(n) !== undefined && rowOf(n) !== null).length;
  if (withRow === nodes.length) return new Map(nodes.map((n) => [n.id, pyFloat(rowOf(n))]));
  if (withRow > 0) return "partial";
  const ids = new Set(nodes.map((n) => n.id));
  const power = edges.filter((e) => isPowerEdge(e) && ids.has(e.from) && ids.has(e.to));
  const level = new Map<unknown, number>();
  const visiting = new Set<unknown>();
  let cyclic = false;
  const depth = (id: unknown): number => {
    const known = level.get(id);
    if (known !== undefined) return known;
    if (visiting.has(id)) {
      cyclic = true;
      return 0;
    }
    visiting.add(id);
    const parents = power.filter((e) => e.to === id);
    const d = parents.length === 0 ? 0 : Math.max(...parents.map((e) => depth(e.from) + 1));
    visiting.delete(id);
    level.set(id, d);
    return d;
  };
  for (const n of nodes) depth(n.id);
  return cyclic ? null : level;
}

function sldChecks(spec: Json, fam: unknown, nodes: readonly Json[], edges: readonly Json[], out: LintIssue[], fail: FailFn, pass: PassFn): void {
  let mark = out.length;
  // P1-sld: `interlocks` only on family sld.
  if (given(spec, "interlocks")) {
    if (fam !== "sld") fail("P1-sld", `interlocks hanya untuk family sld (family '${pyStr(fam).slice(0, 32)}')`, "/interlocks");
    else if (!Array.isArray(spec.interlocks)) fail("P1-sld", "interlocks harus larik [{between: [id, id], label}]", "/interlocks");
    pass("P1-sld", mark);
  }
  if (fam !== "sld") return;
  const ranked = sldRankedMode(spec, nodes, edges);
  const levels = sldLevels(nodes, edges);
  // DATUM-42: interlocks between two adjacent switching devices on one level.
  if (Array.isArray(spec.interlocks)) {
    mark = out.length;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const pairs = new Set<string>();
    spec.interlocks.forEach((raw, i) => {
      const ptr = `/interlocks/${i}`;
      const bad = (why: string): void => fail("DATUM-42", `DATUM-42: interlok ${i + 1}: ${why}; ${DATUM_42_HINT}`, ptr);
      const between = isObj(raw) && Array.isArray(raw.between) ? raw.between : [];
      if (between.length !== 2) return bad("between harus tepat dua id simpul");
      const [a, b] = between;
      const unknown = between.filter((id) => !byId.has(id));
      if (unknown.length > 0) return bad(`id ${unknown.map(shown).join(", ")} bukan simpul`);
      if (a === b) return bad(`between menyebut ${shown(a)} dua kali`);
      const key = [pyStr(a), pyStr(b)].sort().join("\u0000");
      if (pairs.has(key)) return bad(`pasangan ${shown(a)}-${shown(b)} sudah diberi interlok`);
      pairs.add(key);
      const notSwitching = between.filter((id) => !SLD_SWITCHING.has(byId.get(id)?.symbol));
      if (notSwitching.length > 0) return bad(`${notSwitching.map(shown).join(", ")} bukan perangkat hubung (${[...SLD_SWITCHING].join("/")})`);
      if (!(levels instanceof Map)) return; // partial class.row: DATUM-43; derived cycle: the layout
      if (levels.get(a) !== levels.get(b)) return bad(`${shown(a)} dan ${shown(b)} pada tingkat berbeda`);
      const row = nodes.filter((n) => levels.get(n.id) === levels.get(a)).map((n) => n.id);
      if (Math.abs(row.indexOf(a) - row.indexOf(b)) !== 1) return bad(`ada simpul di antara ${shown(a)} dan ${shown(b)}`);
    });
    pass("DATUM-42", mark);
  }
  // DATUM-43 (ranked mode only, so a legacy sld keeps its `ran`): row and power-edge rules.
  if (ranked) {
    mark = out.length;
    if (levels === "partial") {
      fail("DATUM-43", `DATUM-43: class.row ada pada sebagian simpul saja (semua atau tidak satu pun); ${DATUM_43_HINT}`, "/nodes");
    } else if (levels instanceof Map) {
      edges.forEach((e, i) => {
        if (!isPowerEdge(e) || !levels.has(e.from) || !levels.has(e.to)) return;
        if ((levels.get(e.from) as number) >= (levels.get(e.to) as number)) {
          fail("DATUM-43", `DATUM-43: konektor daya ${pyStr(e.from).slice(0, 64)}->${pyStr(e.to).slice(0, 64)} naik atau mendatar; ${DATUM_43_HINT}`, `/edges/${i}`);
        }
      });
      nodes.forEach((n, i) => {
        if (!isRailNode(n)) return;
        const others = nodes.filter((m) => m !== n && levels.get(m.id) === levels.get(n.id));
        if (others.length > 0) {
          fail("DATUM-43", `DATUM-43: rel ${pyStr(n.id).slice(0, 64)} berbagi tingkat dengan ${others.map((m) => pyStr(m.id).slice(0, 64)).join(", ")}; rel sendirian pada tingkatnya; ${DATUM_43_HINT}`, `/nodes/${i}`);
        }
      });
    }
    pass("DATUM-43", mark);
  }
}

/** Integer message number in 1..n, else null. */
function messageNo(v: unknown, n: number): number | null {
  return typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= n ? v : null;
}

function guardMissing(v: unknown): boolean {
  return typeof v !== "string" || v.trim() === "";
}

function sequenceChecks(spec: Json, fam: unknown, edges: readonly Json[], out: LintIssue[], fail: FailFn, pass: PassFn): void {
  let mark = out.length;
  // P1-fragments: `fragments` / `number_messages` only on family sequence.
  if (given(spec, "fragments") || given(spec, "number_messages")) {
    for (const k of ["fragments", "number_messages"]) {
      if (given(spec, k) && fam !== "sequence") fail("P1-fragments", `${k} hanya untuk family sequence (family '${pyStr(fam).slice(0, 32)}')`, `/${k}`);
    }
    if (given(spec, "number_messages") && typeof spec.number_messages !== "boolean") fail("P1-fragments", "number_messages harus true atau false", "/number_messages");
    if (given(spec, "fragments") && !Array.isArray(spec.fragments)) fail("P1-fragments", "fragments harus larik [{op, first, last, guard, splits}]", "/fragments");
    pass("P1-fragments", mark);
  }
  if (fam !== "sequence" || !Array.isArray(spec.fragments)) return;
  const n = edges.length;
  const frags = spec.fragments.map((f) => (isObj(f) ? f : {}));
  // DATUM-44: message numbers inside 1..n, last >= first, splits only on alt/par and inside (first, last].
  mark = out.length;
  const ranges: Array<{ j: number; first: number; last: number } | null> = frags.map((f, j) => {
    const ptr = `/fragments/${j}`;
    const first = messageNo(f.first, n);
    const last = messageNo(f.last, n);
    let ok = true;
    if (first === null || last === null) {
      fail("DATUM-44", `DATUM-44: fragmen ${j + 1}: first ${shown(f.first)} dan last ${shown(f.last)} harus nomor pesan 1..${n}`, ptr);
      ok = false;
    } else if (last < first) {
      fail("DATUM-44", `DATUM-44: fragmen ${j + 1}: last ${last} sebelum first ${first}`, ptr);
      ok = false;
    }
    if (given(f, "splits")) {
      if (f.op === "opt" || f.op === "loop") {
        fail("DATUM-44", `DATUM-44: fragmen ${j + 1}: splits hanya untuk alt dan par (op ${shown(f.op)})`, `${ptr}/splits`);
      } else if (ok && first !== null && last !== null) {
        listOf(f.splits).forEach((sp, k) => {
          const at = isObj(sp) ? sp.at : undefined;
          if (typeof at !== "number" || !Number.isInteger(at) || at <= first || at > last) {
            fail("DATUM-44", `DATUM-44: fragmen ${j + 1} split ${k + 1}: at ${shown(at)} harus di antara ${first} (tidak termasuk) dan ${last}`, `${ptr}/splits/${k}/at`);
          }
        });
      }
    }
    return ok && first !== null && last !== null ? { j, first, last } : null;
  });
  pass("DATUM-44", mark);
  // DATUM-45: fragments nest or stay apart; at most FRAGMENT_DEPTH_MAX levels. Equal ranges nest in list order.
  mark = out.length;
  const valid = ranges.filter((r): r is { j: number; first: number; last: number } => r !== null);
  const contains = (a: (typeof valid)[number], b: (typeof valid)[number]): boolean =>
    a.first <= b.first && b.last <= a.last && (a.first !== b.first || a.last !== b.last || a.j < b.j);
  valid.forEach((a, x) => {
    valid.slice(x + 1).forEach((b) => {
      const meet = a.first <= b.last && b.first <= a.last;
      if (meet && !contains(a, b) && !contains(b, a)) {
        fail("DATUM-45", `DATUM-45: fragmen ${a.j + 1} (${a.first}-${a.last}) dan ${b.j + 1} (${b.first}-${b.last}) bertumpuk sebagian; fragmen bersarang atau terpisah`, `/fragments/${b.j}`);
      }
    });
    const levels = 1 + valid.filter((o) => o !== a && contains(o, a)).length;
    if (levels > FRAGMENT_DEPTH_MAX) {
      fail("DATUM-45", `DATUM-45: fragmen ${a.j + 1} bersarang ${levels} tingkat, maksimum ${FRAGMENT_DEPTH_MAX}`, `/fragments/${a.j}`);
    }
  });
  pass("DATUM-45", mark);
  // DATUM-46: a guard on every alt operand (first operand and each split), on opt and on loop; par needs none.
  mark = out.length;
  frags.forEach((f, j) => {
    const ptr = `/fragments/${j}`;
    if ((f.op === "alt" || f.op === "opt" || f.op === "loop") && guardMissing(f.guard)) {
      fail("DATUM-46", `DATUM-46: fragmen ${j + 1} (${pyStr(f.op)}) tanpa guard; tulis kondisinya, dicetak [guard]`, `${ptr}/guard`);
    }
    if (f.op === "alt") {
      listOf(f.splits).forEach((sp, k) => {
        if (guardMissing(isObj(sp) ? sp.guard : undefined)) {
          fail("DATUM-46", `DATUM-46: fragmen ${j + 1} split ${k + 1} (operan alt) tanpa guard; tulis kondisinya atau "else"`, `${ptr}/splits/${k}/guard`);
        }
      });
    }
  });
  pass("DATUM-46", mark);
}

function gatetreeChecks(fam: unknown, nodes: readonly Json[], edges: readonly Json[], out: LintIssue[], fail: FailFn, pass: PassFn): void {
  let mark = out.length;
  // P1-gatetree: `gate_type` / `prob` only on family gatetree, values and/or and 0..1.
  if (nodes.some((n) => given(n, "gate_type") || given(n, "prob"))) {
    nodes.forEach((n, i) => {
      for (const k of ["gate_type", "prob"]) {
        if (!given(n, k)) continue;
        const ptr = `/nodes/${i}/${k}`;
        if (fam !== "gatetree") fail("P1-gatetree", `${k} hanya untuk family gatetree (simpul '${pyStr(n.id).slice(0, 64)}', family '${pyStr(fam).slice(0, 32)}')`, ptr);
        else if (k === "gate_type" && n.gate_type !== "and" && n.gate_type !== "or") fail("P1-gatetree", `gate_type ${shown(n.gate_type)} harus and atau or`, ptr);
        else if (k === "prob" && (typeof n.prob !== "number" || !(n.prob >= 0 && n.prob <= 1))) fail("P1-gatetree", `prob ${shown(n.prob)} harus angka 0..1`, ptr);
      }
    });
    pass("P1-gatetree", mark);
  }
  if (fam !== "gatetree") return;
  const ids = new Set(nodes.map((n) => n.id));
  const tree = edges.filter((e) => ids.has(e.from) && ids.has(e.to));
  // DATUM-47: one root, one parent per other node, no cycle, edges between known nodes, edge labels empty.
  mark = out.length;
  edges.forEach((e, i) => {
    if (!ids.has(e.from) || !ids.has(e.to)) fail("DATUM-47", `DATUM-47: konektor ${pyStr(e.from).slice(0, 64)}->${pyStr(e.to).slice(0, 64)} merujuk simpul tak dikenal`, `/edges/${i}`);
    if (has(e, "label") && e.label !== "") fail("DATUM-47", `DATUM-47: konektor ${pyStr(e.from).slice(0, 64)}->${pyStr(e.to).slice(0, 64)} berlabel; label "" (nilai p ditulis pada simpul)`, `/edges/${i}/label`);
  });
  const parents = new Map<unknown, number>(nodes.map((n) => [n.id, 0]));
  for (const e of tree) parents.set(e.to, (parents.get(e.to) ?? 0) + 1);
  nodes.forEach((n, i) => {
    if ((parents.get(n.id) ?? 0) > 1) fail("DATUM-47", `DATUM-47: simpul '${pyStr(n.id).slice(0, 64)}' punya ${parents.get(n.id)} induk; tiap simpul tepat satu induk`, `/nodes/${i}`);
  });
  const roots = nodes.filter((n) => parents.get(n.id) === 0);
  if (roots.length !== 1) {
    fail("DATUM-47", `DATUM-47: ${roots.length} akar (${roots.map((n) => pyStr(n.id).slice(0, 64)).join(", ") || "-"}); pohon tepat satu akar di atas`, "/nodes");
  } else {
    const seen = new Set<unknown>([roots[0].id]);
    const queue: unknown[] = [roots[0].id];
    while (queue.length > 0) {
      const id = queue.shift();
      for (const e of tree) if (e.from === id && !seen.has(e.to)) (seen.add(e.to), queue.push(e.to));
    }
    const lost = nodes.filter((n) => !seen.has(n.id));
    if (lost.length > 0) fail("DATUM-47", `DATUM-47: siklus: ${lost.map((n) => pyStr(n.id).slice(0, 64)).join(", ")} tidak tercapai dari akar`, "/edges");
  }
  pass("DATUM-47", mark);
  // DATUM-48: gate_type exactly on nodes with 2+ children; prob on all leaves or none, never on a gate node.
  mark = out.length;
  const children = new Map<unknown, number>(nodes.map((n) => [n.id, 0]));
  for (const e of tree) children.set(e.from, (children.get(e.from) ?? 0) + 1);
  nodes.forEach((n, i) => {
    const c = children.get(n.id) ?? 0;
    const id = pyStr(n.id).slice(0, 64);
    if (c >= 2 && !given(n, "gate_type")) fail("DATUM-48", `DATUM-48: simpul '${id}' punya ${c} anak tanpa gate_type (and/or)`, `/nodes/${i}`);
    if (c < 2 && given(n, "gate_type")) fail("DATUM-48", `DATUM-48: gate_type pada simpul '${id}' dengan ${c} anak; gerbang butuh 2 anak atau lebih`, `/nodes/${i}/gate_type`);
    if (c > 0 && given(n, "prob")) fail("DATUM-48", `DATUM-48: prob pada simpul gerbang '${id}'; nilai gerbang dihitung dari daun`, `/nodes/${i}/prob`);
  });
  const leaves = nodes.filter((n) => (children.get(n.id) ?? 0) === 0);
  const withProb = leaves.filter((n) => given(n, "prob")).length;
  if (withProb > 0 && withProb < leaves.length) {
    fail("DATUM-48", `DATUM-48: prob pada ${withProb} dari ${leaves.length} daun; isi semua daun atau tidak satu pun`, "/nodes");
  }
  pass("DATUM-48", mark);
}

function f11bChecks(spec: Json, fam: unknown, nodes: readonly Json[], out: LintIssue[], fail: FailFn, pass: PassFn): void {
  const zones = listOf(spec.zones).map((z) => (isObj(z) ? z : {}));
  for (const kind of F11B_KIND_FIELDS) {
    const carried =
      kind.spec.some((k) => given(spec, k)) || nodes.some((n) => kind.node.some((k) => given(n, k))) || zones.some((z) => kind.zone.some((k) => given(z, k)));
    // rack existed before 1.3.8: its check runs only with an F11 rack field, so a legacy rack keeps its `ran`.
    const runs = kind.family === "rack" ? carried : fam === kind.family || carried;
    if (runs) {
      const mark = out.length;
      if (fam !== kind.family) {
        const owner = `hanya untuk family ${kind.family} (family '${pyStr(fam).slice(0, 32)}')`;
        for (const k of kind.spec) if (given(spec, k)) fail(kind.checkId, `${k} ${owner}`, `/${k}`);
        nodes.forEach((n, i) => kind.node.forEach((k) => given(n, k) && fail(kind.checkId, `${k} pada simpul '${pyStr(n.id).slice(0, 64)}' ${owner}`, `/nodes/${i}/${k}`)));
        zones.forEach((z, i) => kind.zone.forEach((k) => given(z, k) && fail(kind.checkId, `${k} pada zona ${i + 1} ${owner}`, `/zones/${i}/${k}`)));
      } else {
        for (const r of kind.run(spec)) fail(kind.checkId, r.detail, r.pointer);
      }
      pass(kind.checkId, mark);
    }
    // DATUM-49 (REPORT only, F11-B 4): empty U runs of an elevation rack, right after the rack check.
    if (kind.family === "rack" && fam === "rack" && given(spec, "units")) {
      for (const r of rackEmptyUnitReports(spec)) out.push({ checkId: "DATUM-49", status: "REPORT", detail: r.detail, ...(r.pointer !== undefined ? { pointer: r.pointer } : {}) });
    }
  }
}

/** Row 54c: the F11 kind checks in SPEC_CHECK_IDS order (sld, sequence, gatetree, then the F11-B kinds). */
function f11KindChecks(spec: Json, fam: unknown, nodes: readonly Json[], out: LintIssue[], fail: FailFn, pass: PassFn): void {
  const edges = listOf(spec.edges).map((e) => (isObj(e) ? e : {}));
  sldChecks(spec, fam, nodes, edges, out, fail, pass);
  sequenceChecks(spec, fam, edges, out, fail, pass);
  gatetreeChecks(fam, nodes, edges, out, fail, pass);
  f11bChecks(spec, fam, nodes, out, fail, pass);
}

/**
 * Validasi penuh spek. Mengembalikan entri per cek (PASS) atau per pelanggaran
 * (FAIL, `detail` = pesan Python, `pointer` = JSON pointer medan).
 */
export function validateSpec(s: StudioDiagramV1, opts: ValidateSpecOptions = {}): LintIssue[] {
  const spec = (isObj(s) ? s : {}) as Json;
  const out: LintIssue[] = [];
  const fail = (checkId: string, detail: string, pointer?: string): void => {
    out.push(pointer === undefined ? { checkId, status: "FAIL", detail } : { checkId, status: "FAIL", detail, pointer });
  };
  const pass = (checkId: string, before: number): void => {
    if (!out.slice(before).some((i) => i.checkId === checkId && i.status === "FAIL")) {
      out.push({ checkId, status: "PASS" });
    }
  };
  let mark = 0;

  // PLACEHOLDER_UNFILLED (Swarm 1.3.3 row 52, ST-5): before every other check, so the unfilled token is the named
  // defect even where it also breaks another rule (`id`, `title`, `ref.figure`). One entry lists every token. No
  // PASS entry: a spec without a token keeps the `ran` list and the report bytes it had.
  const unfilled = unfilledPlaceholders(spec);
  if (unfilled.length > 0) fail(PLACEHOLDER_CHECK_ID, unfilledPlaceholderDetail(unfilled), unfilled[0].pointer);

  // P1-family
  mark = out.length;
  const fam = spec.family;
  if (typeof fam !== "string" || !has(FAMILIES, fam)) {
    fail("P1-family", `family '${pyStr(fam)}' bukan salah satu dari ${FAMILY_NAMES_SORTED.join("/")} (P1/P2)`, "/family");
  }
  pass("P1-family", mark);

  // P1-id
  mark = out.length;
  const fid = pyStr(has(spec, "id") ? spec.id : "");
  if (!/\d+\.\d+/.test(fid)) fail("P1-id", `id '${fid}' bukan nomor berawalan bab seperti 4.2 (P1)`, "/id");
  pass("P1-id", mark);

  // P1-title
  mark = out.length;
  const title = pyStr(has(spec, "title") ? spec.title : "").trim();
  if (!title.endsWith(".")) fail("P1-title", `title harus satu kalimat berakhir titik (P1): '${title}'`, "/title");
  pass("P1-title", mark);

  // DATUM-41 (Swarm 1.3.7 row 97, spec F 6.3, OQ-5 notice): REPORT entries only (no PASS, no FAIL). Runs only with the
  // block caption, and not on a title compose filled from the caption (`titleSource: "caption"`, row 72).
  if (opts.caption !== undefined && spec.titleSource !== "caption" && has(spec, "title")) {
    for (const r of titleCaptionReports(pyStr(spec.title), opts.caption)) out.push({ checkId: "DATUM-41", status: "REPORT", detail: r, pointer: "/title" });
  }

  // P1-classification
  mark = out.length;
  if (!pyStr(has(spec, "classification") ? spec.classification : "").trim()) {
    fail("P1-classification", "classification wajib diputuskan bersama dokumen induk (P1)", "/classification");
  }
  pass("P1-classification", mark);

  // P1-width_mm
  mark = out.length;
  const w = pyFloat(has(spec, "width_mm") ? spec.width_mm : 0);
  // D-245: lebar sah = turunan templat (`grid.allowedFigureWidthsMm`); A4 = 128/166 (pesan identik).
  const allowed = resolveDiagramGrid(opts.grid).allowedWidthsMm;
  if (!allowed.some((a) => Math.abs(w - a) < 1e-6)) {
    const labels = allowed.map(widthLabel);
    fail(
      "P1-width_mm",
      `width_mm ${pyReprFloat(w)} harus salah satu dari [${labels.join(", ")}] (P1: ${labels.join(" atau ")}, jangan di antaranya)`,
      "/width_mm",
    );
  }
  pass("P1-width_mm", mark);

  // P1-apparatus (P9 E-20: default page)
  mark = out.length;
  const apparatus = has(spec, "apparatus") ? spec.apparatus : "page";
  if (apparatus !== "page" && apparatus !== "figure") {
    fail("P1-apparatus", `apparatus '${pyStr(apparatus)}' harus page atau figure (P1/P9-E-20)`, "/apparatus");
  }
  pass("P1-apparatus", mark);

  // P1-sources
  mark = out.length;
  const srcs = spec.sources;
  if (!Array.isArray(srcs) || srcs.length === 0) {
    fail("P1-sources", "sumber wajib: minimal satu dokumen+klausul (P1 sources[])", "/sources");
  }
  pass("P1-sources", mark);

  // P1-direction (Swarm 1.2.6 row 45, T-11, N-159): flow only, never with per_row, value TB or LR. Runs (and is
  // listed in `ran`) only when the spec carries `direction`, so a legacy spec keeps its 1.2.5 report unchanged.
  if (has(spec, "direction")) {
    mark = out.length;
    const dir = directionIssue(spec);
    if (dir) fail("P1-direction", dir.detail, dir.pointer);
    pass("P1-direction", mark);
  }

  // P1-nodes+P3-shapes
  mark = out.length;
  const nodes = listOf(spec.nodes);
  const ids = new Set<unknown>();
  // Swarm 1.2.8 row 53a (H-D35, D-V1, N8-245): node id + notation_set of every non-universal node, in node order.
  const notations: Array<{ id: string; shape: string; set: readonly string[] }> = [];
  const marksUsed = new Set<ProvenanceMark>();
  if (nodes.length === 0) {
    fail("P1-nodes+P3-shapes", "nodes[] kosong — gambar tanpa komponen nyata melanggar MAT-09 (P8)", "/nodes");
  }
  nodes.forEach((raw, i) => {
    const ptr = `/nodes/${i}`;
    const n = isObj(raw) ? raw : {};
    const nid = n.id;
    if (!truthy(nid) || !pyStr(has(n, "label") ? n.label : "").trim()) {
      fail("P1-nodes+P3-shapes", `simpul wajib id dan label (P1 nodes[]): ${reprish(raw)}`, ptr);
      return;
    }
    if (ids.has(nid)) {
      fail("P1-nodes+P3-shapes", `id simpul ganda: ${pyStr(nid)}`, `${ptr}/id`);
      return;
    }
    ids.add(nid);
    const shp = has(n, "shape") ? n.shape : "box";
    if (typeof shp !== "string" || !has(SHAPES, shp)) {
      fail("P1-nodes+P3-shapes", `bentuk '${pyStr(shp)}' bukan salah satu dari ${SHAPE_NAMES_SORTED.join("/")} (P3)`, `${ptr}/shape`);
      return;
    }
    if (!isObj(n.class)) {
      fail("P1-nodes+P3-shapes", `simpul ${pyStr(nid)} wajib class (tier/lane/col/row) (P1)`, `${ptr}/class`);
      return;
    }
    const set = SHAPES[shp as keyof typeof SHAPES].notation_set;
    if (set.length) notations.push({ id: pyStr(nid), shape: shp, set });
    const mk = n.mark;
    if (mk !== undefined && mk !== null) {
      if (typeof mk !== "string" || !has(MARKS, mk)) {
        fail("P1-nodes+P3-shapes", `glif asal '${pyStr(mk)}' bukan glif rumah ${MARK_NAMES_SORTED.join("/")} (T marks)`, `${ptr}/mark`);
        return;
      }
      marksUsed.add(mk as ProvenanceMark);
    }
  });
  pass("P1-nodes+P3-shapes", mark);
  const nodeObjs = nodes.map((raw) => (isObj(raw) ? raw : {}));
  const shapeOf = new Map<unknown, unknown>(nodeObjs.map((n) => [n.id, has(n, "shape") ? n.shape : "box"]));

  // P1-event_type (row 52c, 01f §1.5, N8-271): only on event_* shapes, value none/message/timer.
  if (nodeObjs.some((n) => given(n, "event_type"))) {
    mark = out.length;
    nodeObjs.forEach((n, i) => {
      if (!given(n, "event_type")) return;
      const ptr = `/nodes/${i}/event_type`;
      if (typeof n.shape !== "string" || !EVENT_SHAPES.has(n.shape)) {
        fail(
          "P1-event_type",
          `event_type hanya untuk event_start/event_intermediate/event_end (simpul '${pyStr(n.id).slice(0, 64)}': ${shown(has(n, "shape") ? n.shape : "box")})`,
          ptr,
        );
      } else if (!(DIAGRAM_EVENT_TYPES as readonly unknown[]).includes(n.event_type)) {
        fail("P1-event_type", `event_type ${shown(n.event_type)} bukan salah satu dari ${DIAGRAM_EVENT_TYPES.join("/")}`, ptr);
      }
    });
    pass("P1-event_type", mark);
  }

  // P1-containers (row 52c, 01f §2.2, N8-270): phases, pools, lane_orientation of the swimlane family.
  const classOf = (n: Json): Json => (isObj(n.class) ? n.class : {});
  if (
    ["phases", "pools", "lane_orientation"].some((k) => given(spec, k)) ||
    nodeObjs.some((n) => given(classOf(n), "phase") || given(classOf(n), "pool"))
  ) {
    mark = out.length;
    for (const k of ["phases", "pools", "lane_orientation"]) {
      // Cause 1: a container field outside the swimlane family.
      if (given(spec, k) && fam !== "swimlane") {
        fail("P1-containers", `${k} hanya untuk family swimlane (family '${pyStr(fam).slice(0, 32)}')`, `/${k}`);
      }
    }
    if (given(spec, "lane_orientation") && !(DIAGRAM_LANE_ORIENTATIONS as readonly unknown[]).includes(spec.lane_orientation)) {
      fail("P1-containers", `lane_orientation ${shown(spec.lane_orientation)} harus ${DIAGRAM_LANE_ORIENTATIONS.join(" atau ")}`, "/lane_orientation");
    }
    for (const [list, key, max] of [
      ["phases", "phase", LIMITS.max_phases],
      ["pools", "pool", LIMITS.max_pools],
    ] as const) {
      const declared = new Set<string>();
      if (given(spec, list)) {
        const items = spec[list];
        if (!Array.isArray(items) || items.length === 0) {
          fail("P1-containers", `${list} harus larik [{id, label}] berisi 1..${max} entri`, `/${list}`);
        } else {
          // Cause 5: over PHASES_MAX / POOLS_MAX.
          if (items.length > max) fail("P1-containers", `${list}: ${items.length} entri, maksimum ${max}`, `/${list}`);
          items.forEach((it, j) => {
            const id = isObj(it) ? it.id : undefined;
            if (typeof id !== "string" || id.length < 1 || id.length > 64 || !pyStr(isObj(it) ? it.label : "").trim()) {
              fail("P1-containers", `${list}[${j}] wajib id (1..64 karakter) dan label`, `/${list}/${j}`);
              return;
            }
            // Cause 2: duplicate id.
            if (declared.has(id)) fail("P1-containers", `id ${key} ganda: ${shown(id)}`, `/${list}/${j}/id`);
            declared.add(id);
          });
        }
      }
      nodeObjs.forEach((n, i) => {
        const c = classOf(n);
        if (given(c, key)) {
          // Cause 3: class.phase / class.pool naming an unknown id.
          if (typeof c[key] !== "string" || !declared.has(c[key] as string)) {
            fail("P1-containers", `class.${key} ${shown(c[key])} pada simpul '${pyStr(n.id).slice(0, 64)}' bukan id di ${list}[]`, `/nodes/${i}/class/${key}`);
          }
        } else if (given(spec, list)) {
          // Cause 4: all-or-nothing, every node names its phase / pool when the list is present.
          fail("P1-containers", `${list} ada tetapi simpul '${pyStr(n.id).slice(0, 64)}' tanpa class.${key} (semua atau tidak sama sekali)`, `/nodes/${i}/class`);
        }
      });
    }
    // Cause 6 (01f §2.2): a pool whose nodes carry no class.lane, and a lane name repeated across pools, are allowed.
    pass("P1-containers", mark);
  }

  // Swarm 1.3.8 row 54c: P1-sld .. P1-scaleplan, DATUM-42..49 (the F11 kinds), in SPEC_CHECK_IDS order.
  f11KindChecks(spec, fam, nodeObjs, out, fail, pass);

  // DATUM-35: satu dialek simbol per gambar (universal boleh berdampingan). Swarm 1.2.8 row 53a (H-D35, D-V1, 01f §1.4):
  // sah bila irisan notation_set semua simpul non-universal tidak kosong (diamond = {ISO 5807, BPMN} cocok dengan
  // keduanya). Pesan: setiap dialek sekali dengan satu simpul contoh, pemisah "; " (dulu join koma atas string berkoma).
  mark = out.length;
  const common = notations.reduce<readonly string[] | null>((acc, n) => (acc === null ? n.set : acc.filter((d) => n.set.includes(d))), null);
  if (common !== null && common.length === 0) {
    fail("DATUM-35", `DATUM-35: notasi bentuk tidak dapat digabung: ${notationEntries(notations)} — satu notasi per gambar (P3/P5)`, "/nodes");
  }
  pass("DATUM-35", mark);

  // DATUM-24 + DATUM-26
  mark = out.length;
  const edges = listOf(spec.edges);
  let accented = 0;
  edges.forEach((raw, i) => {
    const ptr = `/edges/${i}`;
    const e = isObj(raw) ? raw : {};
    for (const key of ["from", "to", "kind", "label"]) {
      // Swarm 1.3.8 row 54c (F11-A 5.1): a gatetree edge carries `label: ""` (the key is required, the text must be
      // empty, DATUM-47), so only there an empty label is not a missing field. Every other family is unchanged.
      if (key === "label" && fam === "gatetree" && e.label === "") continue;
      if (!has(e, key) || e[key] === null || e[key] === "") {
        fail("DATUM-24", `DATUM-24: konektor wajib keempat bidang from/to/kind/label (P1/P8): ${reprish(raw)}`, `${ptr}/${key}`);
        return;
      }
    }
    if (!ids.has(e.from) || !ids.has(e.to)) {
      fail("DATUM-24", `konektor merujuk simpul tak dikenal: ${pyStr(e.from)}->${pyStr(e.to)}`, ptr);
    }
    if (typeof e.kind !== "string" || !has(EDGE_KINDS, e.kind)) {
      fail("DATUM-24", `jenis konektor '${pyStr(e.kind)}' bukan salah satu dari ${EDGE_KIND_NAMES_SORTED.join("/")} (P4)`, `${ptr}/kind`);
      return;
    }
    if ((e.kind as DiagramEdgeKind) === "accent") accented += 1;
  });
  pass("DATUM-24", mark);
  mark = out.length;
  if (accented > LIMITS.max_accented_subjects) {
    fail("DATUM-26", `DATUM-26: ${accented} subjek beraksen, maksimum ${LIMITS.max_accented_subjects} per gambar (P5/P8)`, "/edges");
  }
  pass("DATUM-26", mark);

  const edgeObjs = edges.map((raw) => (isObj(raw) ? raw : {}));
  // P1-edge-style (row 52c, 01f §3.6, N8-267). Pointer /edges/<i>/<field>.
  if (edgeObjs.some((e) => EDGE_STYLE_FIELDS.some((k) => given(e, k))) || given(spec, "jumps")) {
    mark = out.length;
    if (given(spec, "jumps") && !(DIAGRAM_JUMPS as readonly unknown[]).includes(spec.jumps)) {
      fail("P1-edge-style", `jumps ${shown(spec.jumps)} harus ${DIAGRAM_JUMPS.join(" atau ")}`, "/jumps");
    }
    edgeObjs.forEach((e, i) => {
      const ptr = `/edges/${i}`;
      // Cause 6: an unknown enum value (the contract refuses it first with SCHEMA_INVALID).
      for (const [k, allowed] of EDGE_STYLE_ENUMS) {
        if (given(e, k) && !(allowed as readonly unknown[]).includes(e[k])) {
          fail("P1-edge-style", `${k} ${shown(e[k])} bukan salah satu dari ${allowed.join("/")}`, `${ptr}/${k}`);
        }
      }
      for (const end of ["from", "to"] as const) {
        const slotKey = `${end}_slot`;
        const sideKey = `${end}_side`;
        if (!given(e, slotKey)) continue;
        const v = e[slotKey];
        // Cause 2: a slot outside (0, 1).
        if (typeof v !== "number" || !Number.isFinite(v) || v <= 0 || v >= 1) {
          fail("P1-edge-style", `${slotKey} ${shown(v)} harus angka di antara 0 dan 1 (tidak termasuk)`, `${ptr}/${slotKey}`);
        }
        // Cause 1: a slot needs its side (not absent, not "auto").
        if (!given(e, sideKey) || e[sideKey] === "auto") {
          fail("P1-edge-style", `${slotKey} perlu ${sideKey} selain auto (titik sambung diukur sepanjang sisi itu)`, `${ptr}/${slotKey}`);
        }
      }
      // Cause 3: a head size without a head. Start: absent = none; end: absent = the kind head, only "none" refuses.
      if (given(e, "arrow_start_size") && (!given(e, "arrow_start") || e.arrow_start === "none")) {
        fail("P1-edge-style", "arrow_start_size tanpa arrow_start (kepala awal tidak ada)", `${ptr}/arrow_start_size`);
      }
      if (given(e, "arrow_end_size") && e.arrow_end === "none") {
        fail("P1-edge-style", 'arrow_end_size dengan arrow_end "none" (kepala akhir tidak ada)', `${ptr}/arrow_end_size`);
      }
      // Cause 4: curved + via (a curve has no bend points; P-24 moved this refusal here from row 56).
      if (e.route === "curved" && given(e, "via")) {
        fail("P1-edge-style", 'route "curved" tidak dapat digabung dengan via; pakai orthogonal atau straight', `${ptr}/via`);
      }
      // Cause 5: an explicit side on an edge touching a bus node (bus taps are fixed, route.ts).
      if (shapeOf.get(e.from) === "bus" || shapeOf.get(e.to) === "bus") {
        for (const sideKey of ["from_side", "to_side"]) {
          if (given(e, sideKey) && e[sideKey] !== "auto") {
            fail("P1-edge-style", `${sideKey} tidak boleh pada konektor ke/dari simpul bus (titik tap bus tetap)`, `${ptr}/${sideKey}`);
          }
        }
      }
    });
    pass("P1-edge-style", mark);
  }

  // P1-via + P3-via-family (row 52c, 01f §3.3, N8-268, N8-269, D-V3).
  if (edgeObjs.some((e) => given(e, "via"))) {
    mark = out.length;
    const hint = "titik via = {col,row} kisi; lihat figure.lattice pada pratinjau";
    edgeObjs.forEach((e, i) => {
      if (!given(e, "via")) return;
      const ptr = `/edges/${i}/via`;
      const via = e.via;
      if (!Array.isArray(via) || via.length === 0) {
        fail("P1-via", `via harus larik 1..${LIMITS.max_via} titik {col,row}; ${hint}`, ptr);
        return;
      }
      if (via.length > LIMITS.max_via) {
        fail("P1-via", `via: ${via.length} titik, maksimum ${LIMITS.max_via}; ${hint}`, ptr);
      }
      via.forEach((p, j) => {
        const ok =
          isObj(p) &&
          ["col", "row"].every((k) => typeof p[k] === "number" && Number.isInteger(p[k]) && (p[k] as number) >= 0);
        if (!ok) fail("P1-via", `via[${j}] ${reprish(p).slice(0, 64)} bukan bilangan bulat col,row >= 0; ${hint}`, `${ptr}/${j}`);
      });
    });
    pass("P1-via", mark);

    mark = out.length;
    const ranked = fam === "flow" && given(spec, "direction");
    if (!(fam === "graph" || fam === "swimlane" || (fam === "flow" && !ranked))) {
      const first = edgeObjs.findIndex((e) => given(e, "via"));
      const named = ranked ? "flow + direction" : pyStr(fam).slice(0, 32);
      fail("P3-via-family", `via tidak berlaku pada family '${named}' (tata letak otomatis); via hanya untuk ${VIA_FAMILIES}`, `/edges/${first}/via`);
    }
    pass("P3-via-family", mark);
  }

  // DATUM-40 (Swarm 1.3.7 row 89, spec F 3.5, OQ-5 notice): the automatic key (core/key.ts) prints every meaning;
  // this reports where its labels are not the author's. REPORT entries only (no PASS, no FAIL).
  const keyEntries = autoKeyEntries(spec as unknown as Parameters<typeof autoKeyEntries>[0]);
  for (const r of keyLabelReports(keyEntries)) out.push({ checkId: "DATUM-40", status: "REPORT", detail: r, pointer: "/legend" });

  // DATUM-34: glif rumah wajib baris kunci terbit. Swarm 1.3.5 F-17 (C65, spec 04 §2.3): hanya tanda yang DICETAK
  // (PEMASOK, PUSTAKA) menggambar glif, jadi hanya tanda itu yang wajib baris kunci; tanda internal tetap data.
  // Swarm 1.3.7 row 89 (spec F 3.5): a mark the automatic key prints with its glyph counts as keyed, so a printed
  // mark without an author legend row no longer fails (the key prints it; DATUM-40 reports a default label).
  mark = out.length;
  const printedUsed = [...marksUsed].filter((m) => isPrintedMark(m));
  if (printedUsed.length > 0) {
    // Swarm 1.3.7 row 31 request (row 89): a `{symbol, label}` item reads by its label, never "[object Object]".
    const legendText = diagramLegendTexts(spec.legend).join(" ");
    const keyed = new Set(keyEntries.filter((e) => e.used && e.sample.kind !== "none").map((e) => e.symbol));
    const missing = printedUsed
      .sort()
      .filter((m) => !keyed.has(m) && !legendText.includes(m) && !legendText.includes(MARKS[m]));
    if (missing.length > 0) {
      fail("DATUM-34", `DATUM-34: glif rumah ${missing.join(", ")} dipakai tanpa baris kunci terbit (P5/P8)`, "/legend");
    }
  }
  pass("DATUM-34", mark);

  // DATUM-25L (Swarm 1.2.8 row 35c, H-T06, D-H1, N8-212/N8-213): distinct line styles <= LINE_STYLE_MAX (4), <= 3 when
  // a node carries a mark. Not the closure DATUM-25 (colours). Runs and is listed in `ran` only above the lower limit,
  // so a spec within 3 styles keeps its verdict and check list (52c rule).
  // Row 57b (AC-VIS8, 01f §3.5): the style key is (kind, effective dash, effective weight); a style that only differs
  // from its kind by a non-default dash or weight is named `kind/dash/weight`, so a kind-only spec keeps its message.
  // Swarm 1.3.3 row 57 (ST-6, C23): the limit is 6 with or without a mark (the manual's six kinds, pattern first; a mark
  // is no longer a colour). Legibility: above the former budget (4, or 3 with a mark; every such figure was refused
  // before) two styles that print the same pattern, colour (the neutral ink greys count as one) and weight cannot be
  // told apart and are refused. Within the former budget the verdict is unchanged. Listed in `ran` above 3 styles.
  const styled = edgeObjs
    .filter((e) => typeof e.kind === "string" && has(EDGE_KINDS, e.kind))
    .map((e) => ({ key: lineStyleKey(e.kind as DiagramEdgeKind, e.dash, e.weight), look: lineStyleLook(e.kind as DiagramEdgeKind, e.dash, e.weight) }));
  const lineStyles = new Set(styled.map((x) => x.key));
  const looks = new Map<string, Set<string>>();
  for (const x of styled) looks.set(x.look, (looks.get(x.look) ?? new Set<string>()).add(x.key));
  const formerMax = marksUsed.size > 0 ? FORMER_LINE_STYLE_MAX_WITH_MARK : FORMER_LINE_STYLE_MAX;
  const clashes = lineStyles.size > formerMax ? [...looks].filter(([, keys]) => keys.size > 1) : [];
  if (lineStyles.size > LINE_STYLES_LISTED_ABOVE) {
    mark = out.length;
    const max = marksUsed.size > 0 ? LIMITS.max_line_styles_with_mark : LIMITS.max_line_styles;
    if (lineStyles.size > max) {
      fail("DATUM-25L", `DATUM-25L: ${lineStyles.size} gaya garis (${[...lineStyles].sort().join(", ")}), maksimum ${max} (P5)`, "/edges");
    }
    for (const [look, keys] of clashes) {
      fail("DATUM-25L", `DATUM-25L: gaya garis ${[...keys].sort().join(" dan ")} tidak terbedakan (${look}); beri pola garis lain (P5)`, "/edges");
    }
    pass("DATUM-25L", mark);
  }

  // P3-diamond-exits: keputusan wajib keluaran berlabel. Swarm 1.2.8 row 52c (01f §1.5): also the four BPMN
  // gateways; the diamond text is unchanged, a gateway message names its shape.
  mark = out.length;
  nodes.forEach((raw, i) => {
    const n = isObj(raw) ? raw : {};
    // Swarm 1.3.8 row 70a (F11-B 3.3.1): on a timeline `shape: "diamond"` is a milestone, not a decision.
    if (typeof n.shape === "string" && DECISION_SHAPES.has(n.shape) && !(fam === "timeline" && n.shape === "diamond")) {
      const outs = edges.filter((e) => isObj(e) && e.from === n.id);
      if (outs.length === 0) {
        const what = n.shape === "diamond" ? "keputusan" : `keputusan ${n.shape}`;
        fail("P3-diamond-exits", `${what} '${pyStr(n.id)}' tanpa keluaran berlabel (P3: every exit labelled)`, `/nodes/${i}`);
      }
    }
  });
  pass("P3-diamond-exits", mark);

  if (opts.release) {
    mark = out.length;
    if (spec.labels_verified !== true) {
      fail(
        RELEASE_CHECK_ID,
        "labels_verified bukan true: gambar adalah draft, render dan tinjau, jangan kirim (P1)",
        "/labels_verified",
      );
    }
    pass(RELEASE_CHECK_ID, mark);
  }
  return out;
}

/**
 * Swarm 1.3.7 row 89 (spec F 3.5): DATUM-40 report texts for the printed key entries, in this order:
 * (a) two or more drawn meanings still carry the default label (one text naming them all);
 * (b) an author `{symbol, label}` entry names a known meaning this figure does not draw (one text each);
 * (c) an author `{symbol, label}` entry names a symbol no sample exists for (one text each).
 * Legacy string rows that name no meaning are free text and are not reported. [] = silent.
 * @internal exported for the row 89 test
 */
export function keyLabelReports(entries: readonly KeyEntry[]): string[] {
  const out: string[] = [];
  const defaults = entries.filter((e) => e.used && e.labelSource === "default");
  if (defaults.length >= 2) {
    out.push(
      `DATUM-40: ${defaults.length} makna gambar tanpa label kunci penulis: ${defaults.map((e) => e.symbol).join(", ")}; ` +
        "isi legend[] {symbol, label} untuk setiap makna (GD-06-22)",
    );
  }
  for (const e of entries) {
    if (e.labelSource !== "author" || e.used || e.symbol === "" || e.sample.kind !== "none") continue;
    if (isKnownKeySymbol(e.symbol)) {
      out.push(`DATUM-40: legend[] menyebut '${e.symbol}' ("${e.label}") yang tidak dipakai gambar ini; hapus atau pakai maknanya (GD-06-22)`);
    } else {
      out.push(`DATUM-40: simbol kunci '${e.symbol}' tidak dikenal, tidak ada contoh untuk digambar; label "${e.label}" dicetak apa adanya`);
    }
  }
  return out;
}

/** Row 97: lower case, no leading "gambar|figure n.m", punctuation to spaces, spaces collapsed (spec F 6.3). */
function titleWords(text: string): string[] {
  const s = text
    .toLowerCase()
    .replace(/^\s*(?:gambar|figure|fig\.?)\s+\d+(?:[.\-]\d+)*\s*[.:\-–—]?\s*/u, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ");
  return s.split(/\s+/).filter((w) => w !== "");
}

/** Row 97 (spec F 6.3 (d)): a title with fewer words than this is a label, not a conclusion sentence. */
const TITLE_MIN_WORDS = 6;

/**
 * Swarm 1.3.7 row 97 (spec F 6.3, GD-02-01 / GD-06-24): DATUM-41 report texts for an authored figure title against
 * its block caption, in this order: (a) equal after normalisation, or (b) one contains the other and the longer adds
 * fewer than 3 words; (c) the title does not end with "."; (d) the title has fewer than TITLE_MIN_WORDS words.
 * Silent ([]) when the title is the caption text verbatim (decision C15: a converted v1 document carries its v1 title
 * as both caption and title, without a titleSource mark) and when the title is empty. Without a caption only (c), (d).
 * Exported for the document-level check (structure/checks-a.ts) and the row 97 test.
 */
export function titleCaptionReports(title: string, caption?: string): string[] {
  const t = title.trim();
  if (t === "" || (caption !== undefined && t === caption.trim())) return [];
  const out: string[] = [];
  const tw = titleWords(t);
  if (caption !== undefined) {
    const cw = titleWords(caption);
    const tj = ` ${tw.join(" ")} `;
    const cj = ` ${cw.join(" ")} `;
    if (cw.length > 0 && tj === cj) {
      out.push("DATUM-41: judul mengulang caption; tulis simpulan yang dibaca pembaca dari gambar (GD-02-01)");
    } else if (cw.length > 0 && tw.length > 0 && (tj.includes(cj) || cj.includes(tj)) && Math.abs(tw.length - cw.length) < 3) {
      out.push("DATUM-41: judul hampir sama dengan caption (beda kurang dari 3 kata); tulis simpulan yang dibaca pembaca (GD-02-01)");
    }
  }
  if (!t.endsWith(".")) out.push("DATUM-41: judul bukan satu kalimat simpulan berakhir titik (GD-02-01, GD-06-24)");
  if (tw.length < TITLE_MIN_WORDS) {
    out.push(`DATUM-41: judul ${tw.length} kata, label bukan simpulan; tulis satu kalimat simpulan minimal ${TITLE_MIN_WORDS} kata (GD-02-01)`);
  }
  return out;
}

/** Id cek yang dijalankan dan lolos, urutan Python (`ran`). */
export function checksRunOf(issues: readonly LintIssue[]): string[] {
  const ran: string[] = [];
  for (const i of issues) if (i.status === "PASS" && !ran.includes(i.checkId)) ran.push(i.checkId);
  return ran;
}

/**
 * Perilaku `validate_spec` Python persis: lempar `DiagramDefect` pada
 * pelanggaran pertama; bila lolos kembalikan daftar `ran` (13 id, +1 rilis).
 */
export function assertValidSpec(s: StudioDiagramV1, opts: ValidateSpecOptions = {}): string[] {
  const issues = validateSpec(s, opts);
  const first = issues.find((i) => i.status === "FAIL");
  if (first) {
    throw new DiagramDefect(first.detail ?? first.checkId, { checkId: first.checkId, pointer: first.pointer });
  }
  return checksRunOf(issues);
}
