// Swarm 1.3.7 row 99 (spec F section 11, F9c; OQ-7 accepted by U7): the register panel of a standalone A3/A1 sheet.
// Panel rows equal sheet.register.rows, at most 6 columns x 20 rows, every text at the sheet floor and inside its cell,
// wrapping without loss, no overlap with the drawing area or the title block, and DATUM-37-lembar refusals (reason
// "register") when the register cannot fit.
import { describe, expect, test } from "bun:test";
import {
  SHEET_OVERFLOW_CHECK,
  SHEET_TEXT_MIN_MM,
  buildSheetFrame,
  placeFigureOnSheet,
  type SheetRect,
  type SheetSize,
} from "@/lib/studio/engine/diagram/sheet/frame";
import { buildTitleBlock } from "@/lib/studio/engine/diagram/sheet/title-block";
import {
  REGISTER_HEADING,
  REGISTER_MAX_COLUMNS,
  REGISTER_MAX_ROWS,
  REGISTER_SOURCE_PREFIX,
  buildRegisterPanel,
  wrapRegisterText,
} from "@/lib/studio/engine/diagram/sheet/register-panel";
import { DiagramDefect } from "@/lib/studio/engine/diagram/core/defect";
import { measure } from "@/lib/studio/engine/chart/core/textfit";
import type { DiagramFramedSheetRegister, DiagramFramedSheetTitleBlock } from "@/lib/studio/contract";

const TB: DiagramFramedSheetTitleBlock = {
  judul: "Arsitektur VMS situs",
  nomor: "GSP-UJI-VSS-110",
  revisi: "A",
  tanggal: "2026-11-17",
  skala: "tanpa skala",
  pembuat: "Tim Desain",
  pemeriksa: "Penelaah Teknik",
  klasifikasi: "BIASA",
};

const REG: DiagramFramedSheetRegister = {
  columns: ["ID", "Label model", "Sumber"],
  rows: [
    ["A-s1", "Umpan kamera perimeter", "10:25"],
    ["A-c1", "Kolektor & <pengumpul> video", "10:63"],
    ["A-b1", "Pita tampilan B1"],
  ],
  source: "docs/00_register/sources.md",
};

/** 20 rows x 6 columns, cells long enough to wrap. */
const FULL_REG: DiagramFramedSheetRegister = {
  columns: ["ID", "Label model", "Pita", "Sumber", "Asal", "Status"],
  rows: Array.from({ length: REGISTER_MAX_ROWS }, (_, i) => [
    `N-${String(i + 1).padStart(2, "0")}`,
    `Simpul pengolah video nomor ${i + 1} dengan label panjang yang harus dibungkus di dalam kolom register lembar`,
    "B2",
    `10:${25 + i}`,
    "potongan",
    i % 2 ? "aktif" : "cadangan",
  ]),
  source: "docs/00_register/sources.md baris 1-20",
};

type T = { x: number; y: number; size: number; role: string; row?: number; col?: number; text: string };
const texts = (svg: string): T[] =>
  [
    ...svg.matchAll(
      /<text x="([-\d.]+)" y="([-\d.]+)"[^>]*font-size="([\d.]+)"[^>]*data-rp="([a-z]+)"(?: data-row="(\d+)")?(?: data-col="(\d+)")?>([^<]*)<\/text>/g,
    ),
  ].map((m) => ({
    x: +m[1]!,
    y: +m[2]!,
    size: +m[3]!,
    role: m[4]!,
    row: m[5] === undefined ? undefined : +m[5],
    col: m[6] === undefined ? undefined : +m[6],
    text: m[7]!,
  }));
const unescape = (s: string) =>
  s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
const overlaps = (a: SheetRect, b: SheetRect) =>
  a.x < b.x + b.width - 1e-9 && b.x < a.x + a.width - 1e-9 && a.y < b.y + b.height - 1e-9 && b.y < a.y + a.height - 1e-9;
const within = (r: SheetRect, o: SheetRect) =>
  r.x >= o.x - 1e-6 && r.y >= o.y - 1e-6 && r.x + r.width <= o.x + o.width + 1e-6 && r.y + r.height <= o.y + o.height + 1e-6;
/**
 * Text box with the measured width the builder uses (1.3.8 SR-14, P-D15: textfit `measure`, headings 600 as capitals;
 * was 0.52 / 0.62 em), 0.8 em up, 0.2 em down.
 */
const measuredMm = (s: string, sizeMm: number, header = false): number =>
  measure(s, (sizeMm * 72) / 25.4, "struct", { bold: header, caps: header });
const box = (t: T): SheetRect => {
  return { x: t.x, y: t.y - 0.8 * t.size, width: measuredMm(unescape(t.text), t.size, t.role === "header"), height: t.size };
};

function sheetWith(size: SheetSize, reg: DiagramFramedSheetRegister | undefined) {
  const probe = buildSheetFrame(size);
  const tb = buildTitleBlock(probe, { titleBlock: TB, meta: { owner: "PT GSP", sheet: "1/1" } });
  const sheet = buildSheetFrame(size, { reserveBottomMm: tb.reserveBottomMm });
  return { sheet, tb, panel: buildRegisterPanel(sheet, tb, reg) };
}

function refusal(fn: () => unknown): DiagramDefect {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(DiagramDefect);
    return e as DiagramDefect;
  }
  throw new Error("expected a refusal");
}

for (const size of ["A3", "A1"] as SheetSize[]) {
  for (const [name, reg] of [
    ["small register", REG],
    ["full 20 x 6 register", FULL_REG],
  ] as const) {
    describe(`row 99: ${size} ${name}`, () => {
      const { sheet, tb, panel } = sheetWith(size, reg);
      const t = texts(panel.svg);

      test("panel rows equal sheet.register.rows (short rows padded with blank cells)", () => {
        const n = reg.columns.length;
        expect(panel.rows).toEqual(reg.rows.map((r) => Array.from({ length: n }, (_, j) => r[j] ?? "")));
        expect(panel.columns.map((c) => c.heading)).toEqual(reg.columns);
        expect(panel.cells).toHaveLength(reg.rows.length * n);
        // Printed text per cell, joined back, gives the value (nothing cut, nothing invented).
        for (const c of panel.cells) {
          const printed = t.filter((x) => x.role === "cell" && x.row === c.row && x.col === c.col).map((x) => unescape(x.text));
          expect(printed).toEqual(c.lines);
          expect(printed.join("").replace(/ /g, "")).toBe(c.text.replace(/ /g, ""));
        }
        for (const [j, col] of panel.columns.entries()) {
          const printed = t.filter((x) => x.role === "header" && x.col === j).map((x) => unescape(x.text));
          expect(printed.join("").replace(/ /g, "")).toBe(col.heading.replace(/ /g, ""));
        }
        expect(t.filter((x) => x.role === "title").map((x) => x.text)).toEqual([REGISTER_HEADING]);
        const src = t.filter((x) => x.role === "source").map((x) => unescape(x.text)).join(" ");
        expect(src.replace(/ /g, "")).toBe(`${REGISTER_SOURCE_PREFIX}${reg.source}`.replace(/ /g, ""));
      });

      test("columns stay within the contract limit and tile the panel width", () => {
        expect(panel.columns.length).toBeLessThanOrEqual(REGISTER_MAX_COLUMNS);
        expect(panel.rows.length).toBeLessThanOrEqual(REGISTER_MAX_ROWS);
        expect(panel.columns[0]!.x).toBeCloseTo(panel.panel.x, 6);
        const last = panel.columns.at(-1)!;
        expect(last.x + last.width).toBeCloseTo(panel.panel.x + panel.panel.width, 6);
        for (let j = 1; j < panel.columns.length; j++) {
          const a = panel.columns[j - 1]!;
          expect(panel.columns[j]!.x).toBeCloseTo(a.x + a.width, 6);
        }
      });

      test("every text prints at the sheet floor and fits inside its cell (or the panel)", () => {
        expect(panel.textMm).toBe(SHEET_TEXT_MIN_MM[size]);
        for (const x of t) expect(x.size).toBeCloseTo(SHEET_TEXT_MIN_MM[size], 3);
        for (const x of t.filter((x) => x.role === "cell")) {
          const cell = panel.cells.find((c) => c.row === x.row && c.col === x.col)!;
          expect(within(box(x), cell.rect)).toBe(true);
        }
        for (const x of t.filter((x) => x.role === "header")) {
          const c = panel.columns[x.col!]!;
          expect(box(x).x + box(x).width).toBeLessThanOrEqual(c.x + c.width + 1e-6);
        }
        for (const x of t) expect(within(box(x), panel.panel)).toBe(true);
      });

      test("the panel sits inside the frame, above the title block, clear of the drawing area", () => {
        expect(within(panel.panel, sheet.frame)).toBe(true);
        expect(overlaps(panel.panel, tb.block)).toBe(false);
        expect(overlaps(panel.panel, tb.strip)).toBe(false);
        expect(overlaps(panel.panel, panel.drawingArea)).toBe(false);
        expect(panel.panel.y + panel.panel.height).toBeLessThanOrEqual(tb.block.y);
        // Sample 21.5: the register column starts at the left edge of the title block when the data fits that width.
        if (name === "small register") expect(panel.panel.x).toBeCloseTo(tb.block.x, 6);
        // Narrowed drawing area: same top, left and height, keeps the 2 mm pad to the panel, and the figure placed
        // in it stays clear of the panel and the title block.
        expect(panel.drawingArea.x).toBe(sheet.drawingArea.x);
        expect(panel.drawingArea.y).toBe(sheet.drawingArea.y);
        expect(panel.drawingArea.height).toBe(sheet.drawingArea.height);
        expect(panel.panel.x - (panel.drawingArea.x + panel.drawingArea.width)).toBeCloseTo(2, 6);
        expect(panel.drawingArea.width).toBeGreaterThanOrEqual(sheet.drawingArea.width / 2);
        const placed = placeFigureOnSheet({ ...sheet, drawingArea: panel.drawingArea }, { widthMm: 166, heightMm: 120, minTextMm: 2.5 });
        expect(overlaps(placed, panel.panel)).toBe(false);
        expect(overlaps(placed, tb.block)).toBe(false);
        expect(within(placed, panel.drawingArea)).toBe(true);
      });

      test("user text is escaped", () => {
        if (name !== "small register") return;
        expect(panel.svg).toContain("Kolektor &amp; &lt;pengumpul&gt;");
        expect(panel.svg).not.toContain("<pengumpul>");
      });

      test("deterministic", () => {
        expect(sheetWith(size, reg).panel.svg).toBe(panel.svg);
      });
    });
  }
}

describe("row 99: wrapping", () => {
  test("a long cell wraps to several lines in a narrow column and no line is wider than the column", () => {
    // 1.3.8 SR-14 (P-D15): with measured widths FULL_REG's 102-character cell fits a 162 mm panel on one line, so
    // this case uses cells at the contract limit (120 characters), which still overrun the 180 mm panel and wrap.
    const long = `${FULL_REG.rows[0]![1]!} ${FULL_REG.rows[0]![1]!}`.slice(0, 120);
    const { panel } = sheetWith("A3", { ...FULL_REG, rows: FULL_REG.rows.map((r) => [r[0]!, long, ...r.slice(2)]) });
    const c = panel.cells.find((x) => x.row === 0 && x.col === 1)!;
    expect(c.lines.length).toBeGreaterThan(1);
    const w = panel.columns[1]!.width;
    for (const l of c.lines) expect(measuredMm(l, 2.5) + 2 * 1.2).toBeLessThanOrEqual(w + 1e-9);
  });
  test("a word longer than the room is broken between characters, never cut", () => {
    const lines = wrapRegisterText("SRC-0123456789-ABCDEFGHIJ pendek", 10, 2.5);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join("").replace(/ /g, "")).toBe("SRC-0123456789-ABCDEFGHIJpendek");
    for (const l of lines) expect(measuredMm(l, 2.5)).toBeLessThanOrEqual(10 + 1e-9);
  });
  test("empty text gives no line", () => {
    expect(wrapRegisterText("", 20, 2.5)).toEqual([]);
  });
});

describe("row 99: refusals carry DATUM-37-lembar and reason register", () => {
  const sh = () => {
    const probe = buildSheetFrame("A3");
    const tb = buildTitleBlock(probe, { titleBlock: TB });
    return { sheet: buildSheetFrame("A3", { reserveBottomMm: tb.reserveBottomMm }), tb };
  };
  const expectRefusal = (
    reg: DiagramFramedSheetRegister | undefined,
    code: "FIGURE_OVER_CAPACITY" | "SCHEMA_INVALID",
    pointer: string,
  ) => {
    const { sheet, tb } = sh();
    const e = refusal(() => buildRegisterPanel(sheet, tb, reg));
    expect(e.checkId).toBe(SHEET_OVERFLOW_CHECK);
    expect(e.code).toBe(code);
    expect(e.pointer).toBe(pointer);
    expect(e.message.startsWith("register:")).toBe(true);
  };

  test("more than 6 columns", () => {
    expectRefusal({ columns: ["a", "b", "c", "d", "e", "f", "g"], rows: [["1"]], source: "s" }, "FIGURE_OVER_CAPACITY", "/sheet/register/columns");
  });
  test("more than 20 rows", () => {
    expectRefusal(
      { columns: ["a"], rows: Array.from({ length: 21 }, (_, i) => [String(i)]), source: "s" },
      "FIGURE_OVER_CAPACITY",
      "/sheet/register/rows",
    );
  });
  test("a cell over 120 characters", () => {
    expectRefusal({ columns: ["a", "b"], rows: [["1", "x".repeat(121)]], source: "s" }, "FIGURE_OVER_CAPACITY", "/sheet/register/rows/0/1");
  });
  test("a row with more cells than columns", () => {
    expectRefusal({ columns: ["a"], rows: [["1", "2"]], source: "s" }, "SCHEMA_INVALID", "/sheet/register/rows/0");
  });
  test("no data, no rows, an empty heading, an empty source", () => {
    expectRefusal(undefined, "SCHEMA_INVALID", "/sheet/register");
    expectRefusal({ columns: ["a"], rows: [], source: "s" }, "SCHEMA_INVALID", "/sheet/register/rows");
    expectRefusal({ columns: ["a", " "], rows: [["1"]], source: "s" }, "SCHEMA_INVALID", "/sheet/register/columns");
    expectRefusal({ columns: ["a"], rows: [["1"]], source: "  " }, "SCHEMA_INVALID", "/sheet/register/source");
  });
  test("rows taller than the room above the title block", () => {
    // 20 rows of 120-character cells in 6 columns: every cell wraps to many lines.
    const words = "kata ".repeat(24).trim();
    expectRefusal(
      { columns: ["a", "b", "c", "d", "e", "f"], rows: Array.from({ length: 20 }, () => Array(6).fill(words)), source: "s" },
      "FIGURE_OVER_CAPACITY",
      "/sheet/register/rows",
    );
  });
  test("columns whose words cannot fit the widest panel", () => {
    const w = "W".repeat(24);
    expectRefusal(
      { columns: [w, w, w, w, w, w], rows: [[w, w, w, w, w, w]], source: "s" },
      "FIGURE_OVER_CAPACITY",
      "/sheet/register/columns",
    );
  });
  test("a frame built without the title-block reserve is refused rather than drawn over", () => {
    const { tb } = sh();
    const e = refusal(() => buildRegisterPanel(buildSheetFrame("A3"), tb, REG));
    expect(e.checkId).toBe(SHEET_OVERFLOW_CHECK);
    expect(e.message.startsWith("register:")).toBe(true);
  });
});
