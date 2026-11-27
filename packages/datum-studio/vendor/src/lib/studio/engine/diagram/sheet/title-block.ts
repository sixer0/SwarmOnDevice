/**
 * Swarm 1.3.7 row 90 (spec F section 11, F9b; reconciliation 1.6 "Sheet refusals and notices"; OQ-6): the title
 * strip and the title block of a framed A3 or A1 sheet. Standalone export only, like the frame of row 73.
 *
 * Two parts, both at the bottom of the inner frame:
 * - the title strip: one row across the full frame width (prior art bingkai_lembar.py, TITLE_H 11 mm). Since 1.3.7
 *   row FX-6 (C75, F119-4) it is the register block DATUM that the owner's standard puts as the foot of the sheet
 *   under the title block (Panduan Diagram Bab 07 §7.4 "Register block DATUM menjadi kaki lembar di bawah blok
 *   judul", drawn in Gambar 7.1): `<pemilik> · <nomor gambar>`, `REV <huruf> · <tanggal>`, `LEMBAR n DARI N`, and the
 *   classification at the right in seal colour, top rule seal 0.35 mm, one mono line. It replaced the English
 *   OWNER | TITLE | DWG NO. | REV | SHEET | SCALE | CLASS cells; judul and skala stay in the title block;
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
import { PARAMS_COLOR_TYPE } from "../../../params/color-type";
import { PARAMS_FIGURE } from "../../../params/figure";
import { DiagramDefect } from "../core/defect";
import { measure } from "../../chart/core/textfit";
import { datumDate } from "../../docx/package/header-footer";
import { pyFixed } from "../core/pyfmt";
import { FACES, INTERIOR } from "../core/tokens";
import { xmlEscapeText } from "../core/xml";
import { SHEET_OVERFLOW_CHECK, SHEET_TEXT_MIN_MM, type SheetFrame, type SheetRect, type SheetSize } from "./frame";

/** Notice raised for every title-block cell that has no value. */
export const SHEET_FIELD_MISSING = "SHEET_FIELD_MISSING" as const;
/** Longest `judul` (manual p.102, ISO 7200; OQ-6). */
/** @internal test seam */
export const TITLE_JUDUL_MAX = 25;

/**
 * The title-block fields of the contract (`DiagramFramedSheetTitleBlock`): the eight P10-12 fields, then the three
 * Tabel 7.3 fields added in 1.3.8 row 107 (H138-15, DIAG 3.3, N-37..N-39), appended so the order of the eight holds.
 */
type TitleFieldKey = keyof DiagramFramedSheetTitleBlock;
/** @internal test seam */
export const TITLE_FIELD_KEYS: readonly TitleFieldKey[] = Object.freeze([
  "judul",
  "nomor",
  "revisi",
  "tanggal",
  "skala",
  "pembuat",
  "pemeriksa",
  "klasifikasi",
  "penyetuju",
  "status",
  "induk",
]);

/**
 * 1.3.8 row 107 (DIAG 3.3 rules 2-3): the three keys added after the catalogue list. The catalogue default of
 * `sheet.titleBlock.fields` is not extended (it is folded into every template's paramsSha256), so the block prints
 * these rows after the listed ones, in this order, always (blank value cell when missing; C23); a template that lists
 * one prints it in its list position instead. A missing one stays `notice` at every tier (D-4: penyetuju and status
 * have no document source, so `fail` would block every TERBIT sheet).
 */
const TITLE_FIELD_ADDED: readonly TitleFieldKey[] = Object.freeze(["penyetuju", "status", "induk"]);

/**
 * Printed label of each field in the title block (OQ-6: "JUDUL", a noun phrase, not "judul satu kalimat"). The names
 * are the field names of Bab 07 Tabel 7.3 (FX-6: "Tanggal terbit", as in Gambar 7.1 TANGGAL TERBIT).
 */
/** @internal test seam */
export const TITLE_FIELD_LABEL: Readonly<Record<TitleFieldKey, string>> = Object.freeze({
  judul: "JUDUL",
  nomor: "NOMOR GAMBAR",
  revisi: "REVISI",
  tanggal: "TANGGAL TERBIT",
  skala: "SKALA",
  pembuat: "PEMBUAT",
  pemeriksa: "PEMERIKSA",
  klasifikasi: "KLASIFIKASI",
  penyetuju: "PENYETUJU",
  status: "STATUS",
  induk: "DOKUMEN INDUK",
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
  /** Document number (DocMeta `docNumber`): fallback for `induk` (1.3.8 row 107, N-40). */
  parentNumber?: string;
}

const META_FALLBACK: Partial<Record<TitleFieldKey, keyof TitleBlockMeta>> = {
  nomor: "number",
  revisi: "revision",
  tanggal: "date",
  klasifikasi: "classification",
  induk: "parentNumber",
};

/**
 * 1.3.8 row 106 (H138-15): `tanggal` prints in the Tabel 7.3 form `DD-<bulan Romawi>-YYYY` (Bab 07 l.109) through
 * `datumDate`. Only a real calendar date `YYYY-MM-DD` is converted; any other text (an author's "14-XI-2026", or an
 * impossible "2026-02-30") prints as given, never guessed. Up to 12 characters ("30-VIII-2026"), so the 10-character
 * cap of Tabel 7.3 is not enforced (spec DIAG 3.1).
 */
function sheetDate(v: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
  if (!m) return v;
  const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const leap = y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0);
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1];
  return days !== undefined && d >= 1 && d <= days ? datumDate(v) : v;
}

type StripField = TitleFieldKey | "owner" | "sheet";
/**
 * Register block DATUM in the strip (Bab 07 §7.4, Gambar 7.1): three segments from the left, at the shares of the
 * Gambar 7.1 generator (x 0, 44, 88 of 166 mm), each a run of label (ink400) and value (ink900, 600) on one mono line;
 * the classification ends at the right edge in seal colour. `REG_LABEL` is the printed prefix of each segment.
 */
const REG_SEGMENT_SHARE = Object.freeze([0, 44 / 166, 88 / 166]);
const REG_LABEL = Object.freeze({ rev: "REV", lembar: "LEMBAR", sep: "·", of: "DARI" });
/** Mono advance in em (Gambar 7.1 generator: len(label) * 0.6 * size). */
const ADV_MONO_EM = 0.6;
/** Seal colour of the register rule and classification (DATUM §4a; template catalogue `color.wrapper.seal`). */
const SEAL = `#${String(PARAMS_COLOR_TYPE.find((d) => d.key === "color.wrapper.seal")?.default ?? "6E1420")}`;
/** Register top rule: seal 0.35 mm (Bab 07 §7.4). */
const REG_RULE_MM = 0.35;

/** Strip height on A3 (prior art TITLE_H); A1 multiplies every size by SHEET_TEXT_MIN_MM.A1 / A3 (1.4). */
const TITLE_STRIP_MM = 11.0;
/** Title block: least width on A3 (sample 21.5: 88 mm) and greatest width (ISO 7200: 180 mm). */
const TITLE_BLOCK_MIN_WIDTH_MM = 88.0;
const TITLE_BLOCK_MAX_WIDTH_MM = 180.0;
/** Label column least width on A3 (sample 21.5: 324.0 - 303.5). */
const TITLE_BLOCK_LABEL_COL_MM = 20.5;
/** Row pitch as a multiple of the value size (sample 21.5: 5.89 mm at 2.29 mm). */
const ROW_PITCH_EM = 2.4;
/** Label size as a share of the value size (sample 21.5: 1.976 / 2.293), floored at the sheet text floor (F126-10). */
const LABEL_SHARE = 0.8;
/** Points per mm: condensed widths go through textfit `measure` (calibrated Plex Condensed table; 1.3.8 SR-14). */
const PT_PER_MM = 72 / 25.4;
/** Box stroke (sample 21.5: 0.4 ink700), row rules (0.2 ink200), strip top rule (prior art 0.5). */
const BOX_STROKE_MM = 0.4;
const RULE_STROKE_MM = 0.2;

interface TitleBlockCell {
  /** Contract field, or `owner` / `sheet` (document metadata), or `kertas` (derived from the size). */
  field: string;
  label: string;
  /** The printed value; empty when missing (strip `sheet`: "n DARI N"). */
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

interface TitleBlockInput {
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
/** Printed width: mono runs at 0.6 em (as textfit's mono), condensed runs measured with the weight they print in. */
const widthMm = (s: string, sizeMm: number, caps = false, mono = false, bold = false): number =>
  mono ? len(s) * sizeMm * ADV_MONO_EM : measure(s, sizeMm * PT_PER_MM, "struct", { bold, caps });

function catalogueFields(): readonly string[] {
  const p = PARAMS_FIGURE.find((d) => d.key === "sheet.titleBlock.fields");
  return Array.isArray(p?.default) ? (p.default as string[]) : [...TITLE_FIELD_KEYS];
}

/**
 * Map the P10-12 entries ("judul satu kalimat", "nomor gambar", "skala atau tanpa skala", ...) to contract fields by
 * their first word. An entry that names no contract field is refused: the parameter and the contract disagree.
 */
/** @internal test seam */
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
    const form = k === "tanggal" ? sheetDate : (v: string) => v;
    const specValue = form(clean(tb[k]));
    const metaKey = META_FALLBACK[k];
    const fromMeta = metaKey ? form(clean(meta[metaKey])) : "";
    resolved.set(
      k,
      specValue
        ? { value: specValue, source: "spec" }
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
  // F126-10 (row 130i): a label is sheet text too, so it never prints under the GD-06-17 floor (Bab 06 l.390); the
  // sample's 0.8 share would give 2.0 mm on A3 and 2.8 mm on A1. Labels stay apart from values by ink400 and capitals.
  const labelMm = Math.max(LABEL_SHARE * valueMm, SHEET_TEXT_MIN_MM[size]);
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
      `stroke="${SEAL}" stroke-width="${f2(REG_RULE_MM)}"/>`,
  );
  // Register block DATUM (Bab 07 §7.4): `<pemilik> · <nomor>`, `REV <huruf> · <tanggal>`, `LEMBAR n DARI N`, then
  // the classification at the right. Runs on one mono baseline; a missing value prints nothing (and its notice below).
  const base = strip.y + stripH / 2 + 0.35 * valueMm;
  const val = (f: StripField) => resolved.get(f)!.value;
  const sheetText = (v: string) => {
    const m = /^(\d+)\s*\/\s*(\d+)$/.exec(v);
    return m ? `${m[1]} ${REG_LABEL.of} ${m[2]}` : v;
  };
  type Run = { text: string; field: StripField; value: boolean };
  const segments: { runs: Run[]; fields: StripField[] }[] = [
    {
      fields: ["owner", "nomor"],
      runs: [
        { text: val("owner"), field: "owner", value: true },
        ...(val("owner") && val("nomor") ? [{ text: REG_LABEL.sep, field: "nomor" as const, value: false }] : []),
        { text: val("nomor"), field: "nomor", value: true },
      ],
    },
    {
      fields: ["revisi", "tanggal"],
      runs: [
        { text: REG_LABEL.rev, field: "revisi", value: false },
        { text: val("revisi"), field: "revisi", value: true },
        ...(val("revisi") && val("tanggal") ? [{ text: REG_LABEL.sep, field: "tanggal" as const, value: false }] : []),
        { text: val("tanggal"), field: "tanggal", value: true },
      ],
    },
    {
      fields: ["sheet"],
      runs: [
        { text: REG_LABEL.lembar, field: "sheet", value: false },
        { text: sheetText(val("sheet")), field: "sheet", value: true },
      ],
    },
  ];
  const kelas = val("klasifikasi");
  const kelasW = widthMm(kelas, valueMm, false, true);
  const kelasRect: SheetRect = { x: frameRight - kelasW - 2 * padX, y: strip.y, width: kelasW + 2 * padX, height: stripH };
  segments.forEach((s, i) => {
    const x0 = strip.x + strip.width * REG_SEGMENT_SHARE[i]!;
    const x1 = i + 1 < segments.length ? strip.x + strip.width * REG_SEGMENT_SHARE[i + 1]! : kelasRect.x;
    const rect: SheetRect = { x: x0, y: strip.y, width: x1 - x0, height: stripH };
    let x = x0 + padX;
    for (const r of s.runs.filter((r) => r.text)) {
      // The owner prints in the label colour, as "GSP · " in Gambar 7.1; values in ink900 600.
      const ink = r.value && r.field !== "owner" ? INTERIOR.ink900 : INTERIOR.ink400;
      const role = r.value ? "strip-value" : "strip-label";
      out.push(textEl(x, base, r.text, valueMm, ink, r.value && r.field !== "owner" ? 600 : 400, role, r.field, FACES.mono));
      x += widthMm(r.text + " ", valueMm, false, true);
    }
    if (x - widthMm(" ", valueMm, false, true) > x1 - padX + 1e-9) {
      throw new DiagramDefect(
        `segmen register '${s.fields.join(" + ")}' tidak muat di strip judul; persingkat nilainya (Bab 07 §7.4)`,
        {
          checkId: SHEET_OVERFLOW_CHECK,
          pointer: s.fields.some((f) => f === "owner" || f === "sheet") ? "/sheet" : `/sheet/titleBlock/${s.fields[0]}`,
          code: "FIGURE_OVER_CAPACITY",
        },
      );
    }
    for (const f of s.fields) {
      const label = f === "revisi" ? REG_LABEL.rev : f === "sheet" ? REG_LABEL.lembar : "";
      const value = f === "sheet" ? sheetText(val(f)) : val(f);
      stripCells.push({ field: f, label, value, source: resolved.get(f)!.source, rect });
    }
  });
  if (kelas) {
    out.push(
      `<text x="${f2(frameRight - padX)}" y="${f2(base)}" font-family="${FACES.mono}" font-weight="600" ` +
        `font-size="${pyFixed(valueMm, 3)}" fill="${SEAL}" text-anchor="end" data-tb="strip-value" ` +
        `data-field="klasifikasi">${xmlEscapeText(kelas)}</text>`,
    );
  }
  stripCells.push({ field: "klasifikasi", label: "", value: kelas, source: resolved.get("klasifikasi")!.source, rect: kelasRect });

  // ---- block ----
  const rows: { field: string; label: string; value: string; source: TitleBlockCell["source"] }[] = [
    { field: "kertas", label: "KERTAS", value: `${size} lanskap`, source: "derived" },
  ];
  // Row 107 (C23): the listed fields, then every added key the list does not name, blank when missing.
  for (const key of [...keys, ...TITLE_FIELD_ADDED.filter((key) => !keys.includes(key))]) {
    const r = resolved.get(key)!;
    rows.push({ field: key, label: TITLE_FIELD_LABEL[key], value: r.value, source: r.source });
  }
  const pitch = ROW_PITCH_EM * valueMm;
  const labelCol = Math.max(
    TITLE_BLOCK_LABEL_COL_MM * k,
    Math.max(...rows.map((r) => widthMm(r.label, labelMm, true))) + 2 * padX,
  );
  const valueCol = Math.max(...rows.map((r) => widthMm(r.value, valueMm, false, false, r.field === "judul"))) + 2 * padX;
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
      level: contractField && strictTier && !TITLE_FIELD_ADDED.includes(c.field as TitleFieldKey) ? "fail" : "notice",
      field: c.field,
      pointer: contractField ? `/sheet/titleBlock/${c.field}` : "/sheet",
      message: contractField
        ? `medan blok judul '${c.field}' kosong: isi sheet.titleBlock.${c.field} atau metadata dokumen; nilai tidak dikarang`
        : `medan register '${c.field}' (${c.field === "owner" ? "pemilik sah" : "lembar"}) kosong: isi dari metadata ` +
          `dokumen; nilai tidak dikarang`,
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
  face: string = FACES.condensed,
): string {
  return (
    `<text x="${f2(x)}" y="${f2(y)}" font-family="${face}" font-weight="${weight}" ` +
    `font-size="${pyFixed(sizeMm, 3)}" fill="${fill}" text-anchor="start" data-tb="${role}" ` +
    `data-field="${field}">${xmlEscapeText(text)}</text>`
  );
}
