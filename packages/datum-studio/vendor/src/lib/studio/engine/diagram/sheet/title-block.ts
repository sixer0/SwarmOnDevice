/**
 * Swarm 1.3.7 row 90 (spec F section 11, F9b; reconciliation 1.6 "Sheet refusals and notices"; OQ-6): the title
 * strip and the title block of a framed A3 or A1 sheet. Standalone export only, like the frame of row 73.
 *
 * Two parts, both at the bottom of the inner frame:
 * - the title strip: one row across the full frame width (prior art bingkai_lembar.py, TITLE_H 11 mm), cells
 *   OWNER | TITLE | DWG NO. | REV | SHEET | SCALE | CLASS (the ISO 7200 identification row);
 * - the title block: a box of labelled rows on the right, standing on the strip (owner sample Gambar 21.5: label
 *   column in small capitals ink400, value column ink900, hairline rules between rows). Its rows are KERTAS
 *   (derived from `sheet.size`) and then the fields of the template parameter `sheet.titleBlock.fields`
 *   (P10-12, params/figure.ts) in that order.
 *
 * Values come from `spec.sheet.titleBlock`, then from the document metadata the caller passes (number, revision,
 * date, classification, owner, sheet), and are never invented: a missing value leaves the cell blank and raises a
 * REPORT notice `SHEET_FIELD_MISSING` naming the field; for the eight P10-12 fields the notice becomes `fail` at the
 * TERBIT and SERAH tiers. `judul` is a noun phrase of at most 25 characters (manual p.102, ISO 7200; OQ-6): the
 * schema refuses a longer one (row 31) and this builder refuses it again so a caller that skipped the schema cannot
 * print it.
 *
 * The caller reserves `reserveBottomMm` in `buildSheetFrame(size, { reserveBottomMm })` (row 73) so the drawing area
 * never meets the strip or the block. Pure and deterministic: data in, string out; not wired into the build yet.
 */
import type { DiagramFramedSheetTitleBlock } from "../../../contract";
import type { StudioTier } from "../../../contract/enums";
import { PARAMS_FIGURE } from "../../../params/figure";
import { DiagramDefect } from "../core/defect";
import { pyFixed } from "../core/pyfmt";
import { FACES, INTERIOR } from "../core/tokens";
import { xmlEscapeText } from "../core/xml";
import { SHEET_OVERFLOW_CHECK, SHEET_TEXT_MIN_MM, type SheetFrame, type SheetRect, type SheetSize } from "./frame";

/** Notice raised for every title-block cell that has no value. */
export const SHEET_FIELD_MISSING = "SHEET_FIELD_MISSING" as const;
/** Longest `judul` (manual p.102, ISO 7200; OQ-6). */
export const TITLE_JUDUL_MAX = 25;

/** The eight title-block fields of the contract (`DiagramFramedSheetTitleBlock`). */
export type TitleFieldKey = keyof DiagramFramedSheetTitleBlock;
export const TITLE_FIELD_KEYS: readonly TitleFieldKey[] = Object.freeze([
  "judul",
  "nomor",
  "revisi",
  "tanggal",
  "skala",
  "pembuat",
  "pemeriksa",
  "klasifikasi",
]);

/** Printed label of each field in the title block (OQ-6: "JUDUL", a noun phrase, not "judul satu kalimat"). */
export const TITLE_FIELD_LABEL: Readonly<Record<TitleFieldKey, string>> = Object.freeze({
  judul: "JUDUL",
  nomor: "NOMOR GAMBAR",
  revisi: "REVISI",
  tanggal: "TANGGAL",
  skala: "SKALA",
  pembuat: "PEMBUAT",
  pemeriksa: "PEMERIKSA",
  klasifikasi: "KLASIFIKASI",
});

/** Document metadata used when the spec leaves a field out (never a source of invented text). */
export interface TitleBlockMeta {
  owner?: string;
  /** Document number: fallback for `nomor`. */
  number?: string;
  /** Document revision: fallback for `revisi`. */
  revision?: string;
  /** Document date: fallback for `tanggal`. */
  date?: string;
  /** Document classification: fallback for `klasifikasi`. */
  classification?: string;
  /** Sheet of the set, e.g. "1/6". */
  sheet?: string;
}

const META_FALLBACK: Partial<Record<TitleFieldKey, keyof TitleBlockMeta>> = {
  nomor: "number",
  revisi: "revision",
  tanggal: "date",
  klasifikasi: "classification",
};

/** Strip cells: label, source field and width share (prior art bingkai_lembar.py). */
type StripField = TitleFieldKey | "owner" | "sheet";
const STRIP_CELLS: readonly { label: string; field: StripField; share: number }[] = Object.freeze([
  { label: "OWNER", field: "owner", share: 0.1 },
  { label: "TITLE", field: "judul", share: 0.4 },
  { label: "DWG NO.", field: "nomor", share: 0.18 },
  { label: "REV", field: "revisi", share: 0.06 },
  { label: "SHEET", field: "sheet", share: 0.08 },
  { label: "SCALE", field: "skala", share: 0.07 },
  { label: "CLASS", field: "klasifikasi", share: 0.11 },
]);

/** Strip height on A3 (prior art TITLE_H); A1 multiplies every size by SHEET_TEXT_MIN_MM.A1 / A3 (1.4). */
export const TITLE_STRIP_MM = 11.0;
/** Title block: least width on A3 (sample 21.5: 88 mm) and greatest width (ISO 7200: 180 mm). */
export const TITLE_BLOCK_MIN_WIDTH_MM = 88.0;
export const TITLE_BLOCK_MAX_WIDTH_MM = 180.0;
/** Label column least width on A3 (sample 21.5: 324.0 - 303.5). */
export const TITLE_BLOCK_LABEL_COL_MM = 20.5;
/** Row pitch as a multiple of the value size (sample 21.5: 5.89 mm at 2.29 mm). */
const ROW_PITCH_EM = 2.4;
/** Label size as a share of the value size (sample 21.5: 1.976 / 2.293). */
const LABEL_SHARE = 0.8;
/** Average advance of a glyph, in em (condensed face): mixed case, and capitals for the labels. */
const ADV_EM = 0.52;
const ADV_CAPS_EM = 0.62;
/** Box stroke (sample 21.5: 0.4 ink700), row rules (0.2 ink200), strip top rule (prior art 0.5). */
const BOX_STROKE_MM = 0.4;
const RULE_STROKE_MM = 0.2;
const STRIP_RULE_MM = 0.5;
const CELL_RULE_MM = 0.25;

export interface TitleBlockCell {
  /** Contract field, or `owner` / `sheet` (document metadata), or `kertas` (derived from the size). */
  field: string;
  label: string;
  /** The printed value; empty when missing. In the strip a value may print on two lines. */
  value: string;
  source: "spec" | "document" | "derived" | "missing";
  rect: SheetRect;
}

export interface SheetFieldNotice {
  code: typeof SHEET_FIELD_MISSING;
  /** `fail` for a P10-12 field at TERBIT or SERAH; otherwise `notice`. */
  level: "notice" | "fail";
  field: string;
  pointer: string;
  message: string;
}

export interface TitleBlockInput {
  titleBlock?: DiagramFramedSheetTitleBlock;
  meta?: TitleBlockMeta;
  /** Delivery tier of the document; TERBIT and SERAH turn a missing P10-12 field into `fail`. */
  tier?: StudioTier;
  /** The P10-12 list; default the catalogue value of `sheet.titleBlock.fields`. */
  fields?: readonly string[];
}

export interface SheetTitleBlock {
  size: SheetSize;
  /** Full-width identification row at the bottom of the frame. */
  strip: SheetRect;
  /** Labelled box on the right, standing on the strip. */
  block: SheetRect;
  /** Height to pass to `buildSheetFrame(size, { reserveBottomMm })`: the drawing area then stops above both. */
  reserveBottomMm: number;
  stripCells: TitleBlockCell[];
  blockCells: TitleBlockCell[];
  notices: SheetFieldNotice[];
  /** `<g data-sheet="title-block">` fragment. */
  svg: string;
}

const f2 = (x: number): string => pyFixed(x, 2);
const len = (s: string): number => [...s].length;
const widthMm = (s: string, sizeMm: number, caps = false): number => len(s) * sizeMm * (caps ? ADV_CAPS_EM : ADV_EM);

function catalogueFields(): readonly string[] {
  const p = PARAMS_FIGURE.find((d) => d.key === "sheet.titleBlock.fields");
  return Array.isArray(p?.default) ? (p.default as string[]) : [...TITLE_FIELD_KEYS];
}

/**
 * Map the P10-12 entries ("judul satu kalimat", "nomor gambar", "skala atau tanpa skala", ...) to contract fields by
 * their first word. An entry that names no contract field is refused: the parameter and the contract disagree.
 */
export function titleBlockFieldKeys(fields: readonly string[] = catalogueFields()): TitleFieldKey[] {
  const out: TitleFieldKey[] = [];
  for (const entry of fields) {
    const head = String(entry).trim().split(/\s+/)[0]!.toLowerCase() as TitleFieldKey;
    if (!TITLE_FIELD_KEYS.includes(head)) {
      throw new DiagramDefect(
        `isi blok judul '${String(entry)}' (sheet.titleBlock.fields) bukan medan kontrak; pakai ${TITLE_FIELD_KEYS.join(", ")}`,
        { checkId: SHEET_OVERFLOW_CHECK, pointer: "/sheet/titleBlock" },
      );
    }
    if (!out.includes(head)) out.push(head);
  }
  return out;
}

function clean(v: unknown): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
}

/** Draw the title strip and title block for a sheet whose frame came from `buildSheetFrame`. */
export function buildTitleBlock(sheet: Pick<SheetFrame, "size" | "frame">, input: TitleBlockInput = {}): SheetTitleBlock {
  const size = sheet.size;
  const tb = input.titleBlock ?? {};
  const meta = input.meta ?? {};
  const strictTier = input.tier === "TERBIT" || input.tier === "SERAH";
  const keys = titleBlockFieldKeys(input.fields ?? catalogueFields());

  const judul = clean(tb.judul);
  if (len(judul) > TITLE_JUDUL_MAX) {
    throw new DiagramDefect(
      `judul blok judul ${len(judul)} karakter, maks. ${TITLE_JUDUL_MAX}: tulis frasa benda pendek (manual hlm. 102, ` +
        `ISO 7200); simpulan panjang masuk judul gambar, bukan blok judul`,
      { checkId: SHEET_OVERFLOW_CHECK, pointer: "/sheet/titleBlock/judul", code: "SCHEMA_INVALID" },
    );
  }

  // Resolve every value once: spec, then document metadata, else missing.
  const resolved = new Map<StripField, { value: string; source: TitleBlockCell["source"] }>();
  for (const k of TITLE_FIELD_KEYS) {
    const fromSpec = clean(tb[k]);
    const metaKey = META_FALLBACK[k];
    const fromMeta = metaKey ? clean(meta[metaKey]) : "";
    resolved.set(
      k,
      fromSpec
        ? { value: fromSpec, source: "spec" }
        : fromMeta
          ? { value: fromMeta, source: "document" }
          : { value: "", source: "missing" },
    );
  }
  for (const k of ["owner", "sheet"] as const) {
    const v = clean(meta[k]);
    resolved.set(k, v ? { value: v, source: "document" } : { value: "", source: "missing" });
  }

  // Sizes: A3 is the reference; A1 scales by the text floor ratio so the values stay at the floor.
  const k = SHEET_TEXT_MIN_MM[size] / SHEET_TEXT_MIN_MM.A3;
  const valueMm = SHEET_TEXT_MIN_MM[size];
  const labelMm = LABEL_SHARE * valueMm;
  const padX = 1.5 * k;
  const fr = sheet.frame;
  const frameBottom = fr.y + fr.height;
  const frameRight = fr.x + fr.width;

  // ---- strip ----
  const stripH = TITLE_STRIP_MM * k;
  const strip: SheetRect = { x: fr.x, y: frameBottom - stripH, width: fr.width, height: stripH };
  const stripCells: TitleBlockCell[] = [];
  const out: string[] = [`<g data-sheet="title-block">`];
  out.push(
    `<path d="M${f2(strip.x)} ${f2(strip.y)} L${f2(frameRight)} ${f2(strip.y)}" fill="none" ` +
      `stroke="${INTERIOR.ink700}" stroke-width="${f2(STRIP_RULE_MM)}"/>`,
  );
  let cx = strip.x;
  STRIP_CELLS.forEach((c, i) => {
    // The last cell takes the remainder so the cells meet the frame exactly.
    const w = i === STRIP_CELLS.length - 1 ? frameRight - cx : strip.width * c.share;
    const rect: SheetRect = { x: cx, y: strip.y, width: w, height: stripH };
    const r = resolved.get(c.field)!;
    if (i) {
      out.push(
        `<path d="M${f2(cx)} ${f2(strip.y)} L${f2(cx)} ${f2(frameBottom)}" fill="none" ` +
          `stroke="${INTERIOR.ink700}" stroke-width="${f2(CELL_RULE_MM)}"/>`,
      );
    }
    out.push(textEl(cx + padX, strip.y + 3.0 * k, c.label, labelMm, INTERIOR.ink400, 400, `strip-label`, c.field));
    const lines = r.value ? fitLines(r.value, w - 2 * padX, valueMm, c.label, c.field) : [];
    const weight = c.field === "nomor" || c.field === "klasifikasi" ? 600 : 400;
    if (lines.length === 1) {
      out.push(textEl(cx + padX, strip.y + 8.0 * k, lines[0]!, valueMm, INTERIOR.ink900, weight, "strip-value", c.field));
    } else if (lines.length === 2) {
      out.push(textEl(cx + padX, strip.y + 6.2 * k, lines[0]!, valueMm, INTERIOR.ink900, weight, "strip-value", c.field));
      out.push(textEl(cx + padX, strip.y + 9.4 * k, lines[1]!, valueMm, INTERIOR.ink900, weight, "strip-value", c.field));
    }
    stripCells.push({ field: c.field, label: c.label, value: lines.join(" "), source: r.source, rect });
    cx += w;
  });

  // ---- block ----
  const rows: { field: string; label: string; value: string; source: TitleBlockCell["source"] }[] = [
    { field: "kertas", label: "KERTAS", value: `${size} lanskap`, source: "derived" },
  ];
  for (const key of keys) {
    const r = resolved.get(key)!;
    rows.push({ field: key, label: TITLE_FIELD_LABEL[key], value: r.value, source: r.source });
  }
  const pitch = ROW_PITCH_EM * valueMm;
  const labelCol = Math.max(
    TITLE_BLOCK_LABEL_COL_MM * k,
    Math.max(...rows.map((r) => widthMm(r.label, labelMm, true))) + 2 * padX,
  );
  const valueCol = Math.max(...rows.map((r) => widthMm(r.value, valueMm))) + 2 * padX;
  const blockW = Math.max(TITLE_BLOCK_MIN_WIDTH_MM * k, labelCol + valueCol);
  if (blockW > TITLE_BLOCK_MAX_WIDTH_MM * k + 1e-9) {
    throw new DiagramDefect(
      `blok judul ${f2(blockW)} mm melewati lebar ${f2(TITLE_BLOCK_MAX_WIDTH_MM * k)} mm (ISO 7200); persingkat isi medan`,
      { checkId: SHEET_OVERFLOW_CHECK, pointer: "/sheet/titleBlock", code: "FIGURE_OVER_CAPACITY" },
    );
  }
  const blockH = rows.length * pitch;
  const block: SheetRect = { x: frameRight - blockW, y: strip.y - blockH, width: blockW, height: blockH };
  out.push(
    `<rect x="${f2(block.x)}" y="${f2(block.y)}" width="${f2(block.width)}" height="${f2(block.height)}" ` +
      `fill="none" stroke="${INTERIOR.ink700}" stroke-width="${f2(BOX_STROKE_MM)}"/>`,
  );
  const blockCells: TitleBlockCell[] = [];
  rows.forEach((r, i) => {
    const top = block.y + i * pitch;
    const base = top + pitch / 2 + 0.35 * valueMm;
    if (i) {
      out.push(
        `<path d="M${f2(block.x)} ${f2(top)} L${f2(frameRight)} ${f2(top)}" fill="none" ` +
          `stroke="${INTERIOR.ink200}" stroke-width="${f2(RULE_STROKE_MM)}"/>`,
      );
    }
    out.push(textEl(block.x + padX, base, r.label, labelMm, INTERIOR.ink400, 400, "block-label", r.field));
    if (r.value) {
      const weight = r.field === "judul" ? 600 : 400;
      out.push(textEl(block.x + labelCol, base, r.value, valueMm, INTERIOR.ink900, weight, "block-value", r.field));
    }
    blockCells.push({ ...r, rect: { x: block.x, y: top, width: blockW, height: pitch } });
  });
  out.push(`</g>`);

  // ---- notices: one per missing field, in print order (strip first, then block) ----
  const notices: SheetFieldNotice[] = [];
  const seen = new Set<string>();
  for (const c of [...stripCells, ...blockCells]) {
    if (c.source !== "missing" || seen.has(c.field)) continue;
    seen.add(c.field);
    const contractField = (TITLE_FIELD_KEYS as readonly string[]).includes(c.field);
    notices.push({
      code: SHEET_FIELD_MISSING,
      level: contractField && strictTier ? "fail" : "notice",
      field: c.field,
      pointer: contractField ? `/sheet/titleBlock/${c.field}` : "/sheet",
      message: contractField
        ? `medan blok judul '${c.field}' kosong: isi sheet.titleBlock.${c.field} atau metadata dokumen; nilai tidak dikarang`
        : `medan strip judul '${c.field}' kosong: isi dari metadata dokumen; nilai tidak dikarang`,
    });
  }

  return {
    size,
    strip,
    block,
    reserveBottomMm: stripH + blockH,
    stripCells,
    blockCells,
    notices,
    svg: out.join("\n"),
  };
}

function textEl(
  x: number,
  y: number,
  text: string,
  sizeMm: number,
  fill: string,
  weight: 400 | 600,
  role: string,
  field: string,
): string {
  return (
    `<text x="${f2(x)}" y="${f2(y)}" font-family="${FACES.condensed}" font-weight="${weight}" ` +
    `font-size="${pyFixed(sizeMm, 3)}" fill="${fill}" text-anchor="start" data-tb="${role}" ` +
    `data-field="${field}">${xmlEscapeText(text)}</text>`
  );
}

/** One line, or two split at a space; longer is refused (prior art: never truncate a register value). */
function fitLines(value: string, room: number, sizeMm: number, label: string, field: string): string[] {
  if (widthMm(value, sizeMm) <= room) return [value];
  const words = value.split(" ");
  for (let i = words.length - 1; i > 0; i--) {
    const a = words.slice(0, i).join(" ");
    const b = words.slice(i).join(" ");
    if (widthMm(a, sizeMm) <= room) {
      if (widthMm(b, sizeMm) <= room) return [a, b];
      break;
    }
  }
  throw new DiagramDefect(
    `nilai sel ${label} (${len(value)} karakter) tidak muat dua baris di strip judul; persingkat nilainya`,
    {
      checkId: SHEET_OVERFLOW_CHECK,
      pointer: field === "owner" || field === "sheet" ? "/sheet" : `/sheet/titleBlock/${field}`,
      code: "FIGURE_OVER_CAPACITY",
    },
  );
}
