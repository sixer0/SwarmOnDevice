// Swarm 1.3.7 row 73 (spec F section 11, F9a): frame and zone grid of a standalone A3/A1 sheet, figure placement
// and scale cap, the DATUM-37-lembar text-height refusal, and the SHEET_IN_DOCUMENT notice in page mode.
import { describe, expect, test } from "bun:test";
import {
  SHEET_IN_DOCUMENT,
  SHEET_MARGIN_MM,
  SHEET_OVERFLOW_CHECK,
  SHEET_PAD_MM,
  SHEET_SCALE_MAX,
  buildSheetFrame,
  placeFigureOnSheet,
  placedFigureSvg,
  sheetModeNotice,
  type SheetFrame,
  type SheetRect,
  type SheetSize,
} from "@/lib/studio/engine/diagram/sheet/frame";
import { DiagramDefect } from "@/lib/studio/engine/diagram/core/defect";

// 1.3.8 row 109 (row 123b): minimum scaled text height of a sheet size (DATUM-37-lembar)
const SHEET_FLOOR_MM = { A3: 2.5, A1: 3.5 } as const;
const num = (s: string, attr: string): number => Number(new RegExp(`${attr}="([-\\d.]+)"`).exec(s)![1]);
const labels = (svg: string) =>
  [...svg.matchAll(/<text [^>]*data-zone="([^"]+)"[^>]*>([^<]*)<\/text>/g)].map((m) => ({
    zone: m[1]!,
    text: m[2]!,
    x: num(m[0], "x"),
    y: num(m[0], "y"),
  }));
const ticks = (svg: string) =>
  [...svg.matchAll(/<path d="M([-\d.]+) ([-\d.]+) L([-\d.]+) ([-\d.]+)"/g)].map((m) => m.slice(1, 5).map(Number));
const inside = (x: number, y: number, r: SheetRect) => x >= r.x && x <= r.x + r.width && y >= r.y && y <= r.y + r.height;
const strictlyOutside = (x: number, y: number, r: SheetRect) =>
  x < r.x || x > r.x + r.width || y < r.y || y > r.y + r.height;

const CASES: { size: SheetSize; w: number; h: number; cols: number; rows: string }[] = [
  { size: "A3", w: 420, h: 297, cols: 8, rows: "ABCDEF" },
  { size: "A1", w: 841, h: 594, cols: 16, rows: "ABCDEFGHIJKL" },
];

for (const c of CASES) {
  describe(`row 73: ${c.size} frame and zone grid`, () => {
    const s: SheetFrame = buildSheetFrame(c.size);

    test("paper landscape size, frame on the inside edge of the 5 mm zone track", () => {
      expect([s.width, s.height]).toEqual([c.w, c.h]);
      expect(s.frame).toEqual({ x: 5, y: 5, width: c.w - 10, height: c.h - 10 });
      expect(s.svg).toContain(`<rect x="0" y="0" width="${c.w}.00" height="${c.h}.00"`);
      expect(s.svg).toContain(`<rect x="5.00" y="5.00" width="${c.w - 10}.00" height="${c.h - 10}.00" fill="none" stroke="#2B3640" stroke-width="0.50"/>`);
      expect(s.svg.startsWith('<g data-sheet="frame">')).toBe(true);
      expect(s.svg.endsWith("</g>")).toBe(true);
    });

    test(`zone labels 1..${c.cols} top and bottom, ${c.rows[0]}..${c.rows.at(-1)} left and right`, () => {
      expect(s.colLabels).toEqual(Array.from({ length: c.cols }, (_, i) => String(i + 1)));
      expect(s.rowLabels.join("")).toBe(c.rows);
      const ls = labels(s.svg);
      expect(ls.length).toBe(2 * c.cols + 2 * c.rows.length);
      for (const l of ls) expect(l.text).toBe(l.zone);
      for (let i = 1; i <= c.cols; i++) {
        const ys = ls.filter((l) => l.text === String(i)).map((l) => l.y);
        expect(ys.length).toBe(2);
        expect(Math.min(...ys)).toBeLessThan(SHEET_MARGIN_MM);
        expect(Math.max(...ys)).toBeGreaterThan(c.h - SHEET_MARGIN_MM);
      }
      for (const r of c.rows) {
        const xs = ls.filter((l) => l.text === r).map((l) => l.x);
        expect(xs).toEqual([SHEET_MARGIN_MM / 2, c.w - SHEET_MARGIN_MM / 2]);
      }
      // columns evenly spaced across the frame
      const top = ls.filter((l) => /^\d+$/.test(l.text) && l.y < 5).map((l) => l.x);
      const cw = (c.w - 10) / c.cols;
      top.forEach((x, i) => expect(x).toBeCloseTo(5 + cw * (i + 0.5), 2));
    });

    test("every label and tick lies in the zone track, none in the frame interior or the drawing area", () => {
      for (const l of labels(s.svg)) {
        expect(strictlyOutside(l.x, l.y, s.frame)).toBe(true);
        expect(inside(l.x, l.y, { x: 0, y: 0, width: c.w, height: c.h })).toBe(true);
      }
      const ts = ticks(s.svg);
      expect(ts.length).toBe(2 * (c.cols - 1) + 2 * (c.rows.length - 1));
      for (const [x1, y1, x2, y2] of ts) {
        // one end on the frame, the other in the track
        expect(strictlyOutside(x2!, y2!, s.frame)).toBe(true);
        expect(strictlyOutside(x1!, y1!, s.drawingArea)).toBe(true);
        expect(strictlyOutside(x2!, y2!, s.drawingArea)).toBe(true);
      }
    });

    test("drawing area is the frame inset by PAD 2 mm", () => {
      const p = SHEET_MARGIN_MM + SHEET_PAD_MM;
      expect(s.drawingArea).toEqual({ x: p, y: p, width: c.w - 2 * p, height: c.h - 2 * p });
      const r = buildSheetFrame(c.size, { reserveBottomMm: 40 });
      expect(r.drawingArea.height).toBe(c.h - 2 * p - 40);
      expect(r.svg).toBe(s.svg);
    });

    test("figure placed inside the drawing area, centred, scale capped", () => {
      const fig = { widthMm: 166, heightMm: 120, minTextMm: 2.08 };
      const pl = placeFigureOnSheet(s, fig);
      // 1.3.8 row 109 (D1-c, row 123b): the cap is a floor now, SHEET_SCALE_MAX 1.0; text is lifted to the DATUM-37-lembar floor (A3 2.5 mm, A1 3.5 mm)
      expect(pl.scale).toBeCloseTo(SHEET_FLOOR_MM[c.size] / 2.08, 9);
      const a = s.drawingArea;
      expect(pl.x).toBeGreaterThanOrEqual(a.x);
      expect(pl.y).toBeGreaterThanOrEqual(a.y);
      expect(pl.x + pl.width).toBeLessThanOrEqual(a.x + a.width + 1e-9);
      expect(pl.y + pl.height).toBeLessThanOrEqual(a.y + a.height + 1e-9);
      expect(pl.x - a.x).toBeCloseTo(a.x + a.width - (pl.x + pl.width), 9);
      const frag = placedFigureSvg(pl, fig, "<g/>");
      expect(frag).toContain('data-sheet="drawing"');
      expect(frag).toContain('viewBox="0.00 0.00 166.00 120.00"');
      expect(num(frag, "x")).toBeGreaterThanOrEqual(a.x);
    });
  });
}

describe("row 73: fit below the cap and the DATUM-37-lembar refusal", () => {
  // 1.3.8 row 109 (D1-c, row 123b): the scale grows to the floor factor 2.5 / 2.4, not to fit
  test("a tall figure grows to the floor factor, not to fit", () => {
    const s = buildSheetFrame("A3");
    const pl = placeFigureOnSheet(s, { widthMm: 166, heightMm: 250, minTextMm: 2.4 });
    expect(pl.scale).toBeCloseTo(2.5 / 2.4, 9);
    expect(pl.scale).toBeGreaterThan(SHEET_SCALE_MAX.A3);
    expect(pl.height).toBeLessThan(s.drawingArea.height);
  });

  test("scaled text under 2.5 mm on A3 is refused FIGURE_OVER_CAPACITY / DATUM-37-lembar", () => {
    const s = buildSheetFrame("A3");
    let err: unknown;
    try {
      placeFigureOnSheet(s, { widthMm: 166, heightMm: 250, minTextMm: 2.08 });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DiagramDefect);
    expect((err as DiagramDefect).code).toBe("FIGURE_OVER_CAPACITY");
    expect((err as DiagramDefect).checkId).toBe(SHEET_OVERFLOW_CHECK);
    expect(SHEET_OVERFLOW_CHECK).toBe("DATUM-37-lembar");
  });

  // 1.3.8 row 109 (D1-c, P-D8, row 123b): 2.08 mm text is lifted to 3.5 mm (x1.6827); 1.7 mm no longer refused, lifted x2.0588
  test("A1 needs 3.5 mm: 2.08 mm text is lifted by 3.5 / 2.08, 1.7 mm by 3.5 / 1.7", () => {
    const s = buildSheetFrame("A1");
    expect(placeFigureOnSheet(s, { widthMm: 166, heightMm: 120, minTextMm: 2.08 }).scale).toBeCloseTo(3.5 / 2.08, 9);
    expect(placeFigureOnSheet(s, { widthMm: 166, heightMm: 120, minTextMm: 1.7 }).scale).toBeCloseTo(3.5 / 1.7, 9);
  });

  test("unknown size and impossible reserve are refused", () => {
    expect(() => buildSheetFrame("A4" as SheetSize)).toThrow(DiagramDefect);
    expect(() => buildSheetFrame("A3", { reserveBottomMm: 500 })).toThrow(DiagramDefect);
    expect(() => buildSheetFrame("A3", { reserveBottomMm: -1 })).toThrow(DiagramDefect);
  });

  test("deterministic output", () => {
    expect(buildSheetFrame("A1").svg).toBe(buildSheetFrame("A1").svg);
  });
});

describe("row 73: SHEET_IN_DOCUMENT notice", () => {
  test("page mode with a sheet field returns the notice; figure mode and no sheet return null", () => {
    const n = sheetModeNotice({ size: "A3" }, "page");
    expect(n).not.toBeNull();
    expect(n!.code).toBe(SHEET_IN_DOCUMENT);
    expect(n!.code).toBe("SHEET_IN_DOCUMENT");
    expect(n!.level).toBe("notice");
    expect(n!.pointer).toBe("/sheet");
    expect(sheetModeNotice({ size: "A1" }, "figure")).toBeNull();
    expect(sheetModeNotice(undefined, "page")).toBeNull();
  });
});
