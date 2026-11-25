/**
 * Swarm 1.3.7 row 99 (spec F section 11, F9c; OQ-7 accepted by U7; reconciliation 1.6 "Sheet refusals and notices"):
 * the register panel of a framed A3 or A1 sheet. Standalone export only, like the frame (row 73) and the title block
 * (row 90).
 *
 * The panel prints `spec.sheet.register` as a table: a REGISTER heading, the column headings, one row per register row,
 * and the source line "Sumber: <register.source>". The agent copies the rows from the document's register; this
 * builder prints them as given (escaped), pads a short row with blank cells and never invents a value.
 *
 * Placement (owner sample Gambar 21.5, "register kanan"): a column at the right of the frame, standing above the title
 * block and starting at its left edge (sample: register and block both at x 302..390 on a 400 mm sheet). The drawing
 * area of row 73 already stops above the title block (full-width `reserveBottomMm`); this builder narrows it on the
 * right so the figure never meets the panel, and returns the narrowed area for `placeFigureOnSheet`. The table look
 * (heading in small capitals ink400, hairline rules ink200 between rows) follows Gambar 20.6 "Plate G1 Ringkasan
 * Register".
 *
 * Limits: at most 6 columns x 20 rows, 120 characters a cell (contract row 31, FIGURE_BOUNDS.sheetRegister). Every text
 * prints at the sheet text floor (2.5 mm A3, 3.5 mm A1, GD-06-16/17). A cell wraps at spaces inside its column; a word
 * longer than the column is broken between characters, so nothing is cut. When the panel cannot fit (columns wider than
 * the widest panel, rows taller than the room above the title block, or the drawing area would lose more than half its
 * width) the sheet is refused: `FIGURE_OVER_CAPACITY`, checkId `DATUM-37-lembar`, reason `register` (the message
 * starts with "register:"). Malformed data (a row with more cells than columns, an empty source) is refused with
 * `SCHEMA_INVALID` and the same checkId and reason.
 *
 * Pure and deterministic: data in, string out; not wired into the build yet.
 */
import type { DiagramFramedSheetRegister } from "../../../contract";
import { FIGURE_BOUNDS } from "../../../contract/schema/figure-bounds";
import { DiagramDefect } from "../core/defect";
import { measure } from "../../chart/core/textfit";
import { pyFixed } from "../core/pyfmt";
import { FACES, INTERIOR } from "../core/tokens";
import { xmlEscapeText } from "../core/xml";
import { SHEET_OVERFLOW_CHECK, SHEET_PAD_MM, SHEET_TEXT_MIN_MM, type SheetFrame, type SheetRect, type SheetSize } from "./frame";
import type { SheetTitleBlock } from "./title-block";

/** Reason carried by every register refusal (spec F 11, F9c: `DATUM-37-lembar` reason "register"). */
const REGISTER_REFUSAL_REASON = "register" as const;
/** Contract limits (row 31). */
/** @internal test seam */
export const REGISTER_MAX_COLUMNS = FIGURE_BOUNDS.sheetRegister.columns;
/** @internal test seam */
export const REGISTER_MAX_ROWS = FIGURE_BOUNDS.sheetRegister.rows;
const REGISTER_MAX_CELL = FIGURE_BOUNDS.sheetRegister.cell;
/** Widest panel on A3 (ISO 7200 block width, as the title block of row 90); A1 scales by 1.4. */
const REGISTER_PANEL_MAX_WIDTH_MM = 180.0;
/** Share of the drawing-area width the figure keeps at least. */
const REGISTER_DRAWING_MIN_SHARE = 0.5;
/** Printed heading of the panel and the prefix of the source line. */
/** @internal test seam */
export const REGISTER_HEADING = "REGISTER";
/** @internal test seam */
export const REGISTER_SOURCE_PREFIX = "Sumber: ";

/** Points per mm: every width goes through textfit `measure` (calibrated Plex Condensed table; 1.3.8 SR-14). */
const PT_PER_MM = 72 / 25.4;
/** Line pitch and row padding as multiples of the text size. A text spans baseline - 0.8 em .. baseline + 0.2 em. */
const LINE_EM = 1.3;
const ROW_PAD_EM = 0.4;
const BASELINE_EM = 0.95;
/** A column is never narrowed below this (A3 mm, before padding) nor below its longest word up to 24 characters. */
const COL_MIN_MM = 8.0;
const COL_WORD_CHARS = 24;
const HEAD_RULE_MM = 0.4;
const ROW_RULE_MM = 0.2;

interface RegisterPanelColumn {
  heading: string;
  /** Heading as printed (wrapped). */
  lines: string[];
  x: number;
  width: number;
}

interface RegisterPanelCell {
  /** 0-based register row and column. */
  row: number;
  col: number;
  /** The value as given ("" for a padded blank cell). */
  text: string;
  /** The value as printed, wrapped; joined with spaces or directly (broken words) it gives `text` back. */
  lines: string[];
  rect: SheetRect;
}

export interface SheetRegisterPanel {
  size: SheetSize;
  /** The panel rectangle (heading to source line). */
  panel: SheetRect;
  /** The drawing area of the frame narrowed on the right: pass it to `placeFigureOnSheet` instead of the frame's. */
  drawingArea: SheetRect;
  columns: RegisterPanelColumn[];
  /** The register rows as printed, each padded to the column count with "". */
  rows: string[][];
  cells: RegisterPanelCell[];
  source: string;
  sourceLines: string[];
  /** Text size of every panel text, mm (the sheet floor). */
  textMm: number;
  /** `<g data-sheet="register">` fragment. */
  svg: string;
}

const f2 = (x: number): string => pyFixed(x, 2);
const chars = (s: string): string[] => [...s];
const len = (s: string): number => chars(s).length;
/** Printed width; column headings (`caps`) print in 600 and are measured as capitals, so never narrower than printed. */
const widthMm = (s: string, sizeMm: number, caps = false): number =>
  measure(s, sizeMm * PT_PER_MM, "struct", { bold: caps, caps });

function refuse(message: string, pointer: string, code: "FIGURE_OVER_CAPACITY" | "SCHEMA_INVALID"): never {
  throw new DiagramDefect(`${REGISTER_REFUSAL_REASON}: ${message}`, { checkId: SHEET_OVERFLOW_CHECK, pointer, code });
}

function clean(v: unknown): string {
  return typeof v === "string" ? v.replace(/\s+/g, " ").trim() : "";
}

/**
 * Wrap at spaces inside `room` mm. A word wider than `room` is broken between characters (never cut). Deterministic.
 */
/** @internal test seam */
export function wrapRegisterText(text: string, room: number, sizeMm: number, caps = false): string[] {
  if (!text) return [];
  const fits = (s: string): boolean => widthMm(s, sizeMm, caps) <= room + 1e-9;
  const pieces: { s: string; glued: boolean }[] = [];
  for (const word of text.split(" ")) {
    if (fits(word)) {
      pieces.push({ s: word, glued: false });
      continue;
    }
    // Break between characters at the measured room; at least one character a piece.
    let piece = "";
    let glued = false;
    for (const c of chars(word)) {
      if (piece && !fits(piece + c)) {
        pieces.push({ s: piece, glued });
        piece = "";
        glued = true;
      }
      piece += c;
    }
    if (piece) pieces.push({ s: piece, glued });
  }
  const lines: string[] = [];
  let cur = "";
  for (const p of pieces) {
    if (!cur) {
      cur = p.s;
    } else if (!p.glued && fits(`${cur} ${p.s}`)) {
      cur = `${cur} ${p.s}`;
    } else {
      lines.push(cur);
      cur = p.s;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/** Validate and normalise the register data; refuses anything over the contract limits. */
function normalise(reg: DiagramFramedSheetRegister | undefined): { columns: string[]; rows: string[][]; source: string } {
  if (!reg || !Array.isArray(reg.columns) || !Array.isArray(reg.rows)) {
    refuse("data register tidak ada; isi sheet.register {columns, rows, source}", "/sheet/register", "SCHEMA_INVALID");
  }
  const columns = reg.columns.map(clean);
  if (columns.length < 1 || columns.some((c) => !c)) {
    refuse("setiap kolom register butuh judul kolom", "/sheet/register/columns", "SCHEMA_INVALID");
  }
  if (columns.length > REGISTER_MAX_COLUMNS) {
    refuse(
      `${columns.length} kolom, maks. ${REGISTER_MAX_COLUMNS}; pecah register ke lembar lain`,
      "/sheet/register/columns",
      "FIGURE_OVER_CAPACITY",
    );
  }
  if (reg.rows.length < 1) refuse("register tanpa baris", "/sheet/register/rows", "SCHEMA_INVALID");
  if (reg.rows.length > REGISTER_MAX_ROWS) {
    refuse(
      `${reg.rows.length} baris, maks. ${REGISTER_MAX_ROWS}; pecah register ke lembar lain`,
      "/sheet/register/rows",
      "FIGURE_OVER_CAPACITY",
    );
  }
  const all = [...columns];
  const rows = reg.rows.map((row, i) => {
    if (!Array.isArray(row) || row.length < 1) refuse(`baris ${i + 1} kosong`, `/sheet/register/rows/${i}`, "SCHEMA_INVALID");
    if (row.length > columns.length) {
      refuse(
        `baris ${i + 1} punya ${row.length} sel untuk ${columns.length} kolom`,
        `/sheet/register/rows/${i}`,
        "SCHEMA_INVALID",
      );
    }
    const cells = columns.map((_, j) => clean(row[j]));
    all.push(...cells);
    return cells;
  });
  all.forEach((s, n) => {
    if (len(s) > REGISTER_MAX_CELL) {
      const pointer =
        n < columns.length
          ? `/sheet/register/columns/${n}`
          : `/sheet/register/rows/${Math.floor((n - columns.length) / columns.length)}/${(n - columns.length) % columns.length}`;
      refuse(`sel ${len(s)} karakter, maks. ${REGISTER_MAX_CELL}; persingkat isinya`, pointer, "FIGURE_OVER_CAPACITY");
    }
  });
  const source = clean(reg.source);
  if (!source) refuse("sumber register kosong; sebut register dokumen asal di sheet.register.source", "/sheet/register/source", "SCHEMA_INVALID");
  return { columns, rows, source };
}

/**
 * Draw the register panel for a sheet whose frame came from `buildSheetFrame(size, { reserveBottomMm })` with the
 * reserve of the title block `tb` (row 90).
 */
export function buildRegisterPanel(
  sheet: Pick<SheetFrame, "size" | "frame" | "drawingArea">,
  tb: Pick<SheetTitleBlock, "block">,
  register: DiagramFramedSheetRegister | undefined,
): SheetRegisterPanel {
  const size = sheet.size;
  const { columns, rows, source } = normalise(register);

  const da = sheet.drawingArea;
  const block = tb.block;
  const pad = SHEET_PAD_MM;
  if (da.y + da.height > block.y + 1e-9) {
    throw new DiagramDefect(
      `${REGISTER_REFUSAL_REASON}: bidang gambar menimpa blok judul; bangun bingkai dengan reserveBottomMm blok judul`,
      { checkId: SHEET_OVERFLOW_CHECK, pointer: "/sheet" },
    );
  }

  const k = SHEET_TEXT_MIN_MM[size] / SHEET_TEXT_MIN_MM.A3;
  const t = SHEET_TEXT_MIN_MM[size];
  const padX = 1.2 * k;
  const lineH = LINE_EM * t;
  const rowPad = ROW_PAD_EM * t;
  const frameRight = sheet.frame.x + sheet.frame.width;
  const right = frameRight - pad;

  // ---- column widths ----
  const ncol = columns.length;
  const natural: number[] = [];
  const least: number[] = [];
  for (let j = 0; j < ncol; j++) {
    const texts = [columns[j]!, ...rows.map((r) => r[j]!)];
    const nat = Math.max(widthMm(columns[j]!, t, true), ...rows.map((r) => widthMm(r[j]!, t))) + 2 * padX;
    const longestWord = Math.max(
      ...texts.flatMap((s, n) => s.split(" ").map((w) => widthMm(chars(w).slice(0, COL_WORD_CHARS).join(""), t, n === 0))),
    );
    natural.push(nat);
    least.push(Math.min(nat, Math.max(COL_MIN_MM * k, longestWord) + 2 * padX));
  }
  const sum = (a: number[]) => a.reduce((p, q) => p + q, 0);
  const baseW = right - block.x;
  const maxW = Math.max(baseW, REGISTER_PANEL_MAX_WIDTH_MM * k);
  let panelW: number;
  let widths: number[];
  if (sum(natural) <= baseW) {
    panelW = baseW;
    const extra = baseW - sum(natural);
    widths = natural.map((w) => w + (extra * w) / sum(natural));
  } else if (sum(natural) <= maxW) {
    panelW = sum(natural);
    widths = [...natural];
  } else {
    if (sum(least) > maxW + 1e-9) {
      refuse(
        `kolom register butuh ${f2(sum(least))} mm, lebar panel maks. ${f2(maxW)} mm di ${size}; kurangi kolom atau persingkat kata`,
        "/sheet/register/columns",
        "FIGURE_OVER_CAPACITY",
      );
    }
    panelW = maxW;
    const slack = natural.map((w, j) => w - least[j]!);
    const room = maxW - sum(least);
    widths = least.map((w, j) => w + (sum(slack) > 0 ? (room * slack[j]!) / sum(slack) : 0));
  }
  // The last column takes the remainder so the table meets the right edge exactly.
  const panelX = right - panelW;
  const colX: number[] = [];
  let acc = panelX;
  widths.forEach((w, j) => {
    colX.push(acc);
    if (j === ncol - 1) widths[j] = right - acc;
    acc += w;
  });

  // ---- narrowed drawing area ----
  const drawingArea: SheetRect = { x: da.x, y: da.y, width: panelX - pad - da.x, height: da.height };
  if (drawingArea.width < REGISTER_DRAWING_MIN_SHARE * da.width - 1e-9) {
    refuse(
      `panel register ${f2(panelW)} mm menyisakan bidang gambar ${f2(drawingArea.width)} mm, kurang dari separuh; ` +
        `pindahkan register ke lembar sendiri`,
      "/sheet/register",
      "FIGURE_OVER_CAPACITY",
    );
  }

  // ---- wrap and stack ----
  const colLines = columns.map((c, j) => wrapRegisterText(c, widths[j]! - 2 * padX, t, true));
  const rowLines = rows.map((r) => r.map((c, j) => wrapRegisterText(c, widths[j]! - 2 * padX, t)));
  const rowHeight = (lines: string[][]) => 2 * rowPad + Math.max(1, ...lines.map((l) => l.length)) * lineH;
  const sourceLines = wrapRegisterText(`${REGISTER_SOURCE_PREFIX}${source}`, panelW - 2 * padX, t);
  const titleH = 2 * rowPad + lineH;
  const headH = rowHeight(colLines);
  const bodyH = sum(rowLines.map(rowHeight));
  const sourceH = 2 * rowPad + sourceLines.length * lineH;
  const totalH = titleH + headH + bodyH + sourceH;
  const top = da.y;
  const roomH = block.y - pad - top;
  if (totalH > roomH + 1e-9) {
    refuse(
      `panel register ${f2(totalH)} mm tinggi, ruang di atas blok judul ${f2(roomH)} mm di ${size}; ` +
        `kurangi baris atau persingkat isi sel`,
      "/sheet/register/rows",
      "FIGURE_OVER_CAPACITY",
    );
  }
  const panel: SheetRect = { x: panelX, y: top, width: panelW, height: totalH };

  // ---- svg ----
  const out: string[] = [`<g data-sheet="register" data-source="${xmlEscapeText(source)}">`];
  const text = (x: number, y: number, s: string, weight: 400 | 600, fill: string, attrs: string): string =>
    `<text x="${f2(x)}" y="${f2(y)}" font-family="${FACES.condensed}" font-weight="${weight}" ` +
    `font-size="${pyFixed(t, 3)}" fill="${fill}" text-anchor="start" ${attrs}>${xmlEscapeText(s)}</text>`;
  const rule = (y: number, stroke: string, w: number): string =>
    `<path d="M${f2(panelX)} ${f2(y)} L${f2(right)} ${f2(y)}" fill="none" stroke="${stroke}" stroke-width="${f2(w)}"/>`;
  const lineY = (rowTop: number, i: number) => rowTop + rowPad + i * lineH + BASELINE_EM * t;

  let y = top;
  out.push(text(panelX + padX, lineY(y, 0), REGISTER_HEADING, 600, INTERIOR.ink900, `data-rp="title"`));
  y += titleH;
  out.push(rule(y, INTERIOR.ink700, HEAD_RULE_MM));
  const columnsOut: RegisterPanelColumn[] = [];
  colLines.forEach((lines, j) => {
    lines.forEach((l, i) =>
      out.push(text(colX[j]! + padX, lineY(y, i), l, 600, INTERIOR.ink400, `data-rp="header" data-col="${j}"`)),
    );
    columnsOut.push({ heading: columns[j]!, lines, x: colX[j]!, width: widths[j]! });
  });
  y += headH;
  out.push(rule(y, INTERIOR.ink700, ROW_RULE_MM));
  const cells: RegisterPanelCell[] = [];
  rowLines.forEach((lines, r) => {
    const h = rowHeight(lines);
    if (r) out.push(rule(y, INTERIOR.ink200, ROW_RULE_MM));
    lines.forEach((cl, j) => {
      cl.forEach((l, i) =>
        out.push(
          text(colX[j]! + padX, lineY(y, i), l, 400, INTERIOR.ink900, `data-rp="cell" data-row="${r}" data-col="${j}"`),
        ),
      );
      cells.push({ row: r, col: j, text: rows[r]![j]!, lines: cl, rect: { x: colX[j]!, y, width: widths[j]!, height: h } });
    });
    y += h;
  });
  out.push(rule(y, INTERIOR.ink700, HEAD_RULE_MM));
  sourceLines.forEach((l, i) => out.push(text(panelX + padX, lineY(y, i), l, 400, INTERIOR.ink400, `data-rp="source"`)));
  out.push(`</g>`);

  return {
    size,
    panel,
    drawingArea,
    columns: columnsOut,
    rows,
    cells,
    source,
    sourceLines,
    textMm: t,
    svg: out.join("\n"),
  };
}
