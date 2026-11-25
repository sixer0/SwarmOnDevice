// Swarm 1.3.8 row 100 (SR-14, H138-13; spec DIAG 4.1): the title block and the register panel measure condensed text
// with textfit `measure` (calibrated IBM Plex Sans Condensed) instead of 0.52 / 0.62 em. Wide-caps fixture: a value of
// 40 x "W" is wider than the old estimate, and its measured right edge stays inside the block (or the 180 mm cap
// refuses it); never an overrun. Edges are computed with the same `measure`, not with a number taken from the spec.
import { describe, expect, test } from "bun:test";
import { buildSheetFrame, SHEET_TEXT_MIN_MM, type SheetSize } from "@/lib/studio/engine/diagram/sheet/frame";
import { buildTitleBlock } from "@/lib/studio/engine/diagram/sheet/title-block";
import { buildRegisterPanel, wrapRegisterText } from "@/lib/studio/engine/diagram/sheet/register-panel";
import { measure } from "@/lib/studio/engine/chart/core/textfit";
import { DiagramDefect } from "@/lib/studio/engine/diagram/core/defect";
import type { DiagramFramedSheetTitleBlock } from "@/lib/studio/contract";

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
const mm = (s: string, sizeMm: number, o: { bold?: boolean; caps?: boolean } = {}) => measure(s, (sizeMm * 72) / 25.4, "struct", o);
const valueText = (svg: string, field: string) => {
  const m = svg.match(new RegExp(`<text x="([\\d.]+)"[^>]*data-tb="block-value" data-field="${field}">([^<]*)</text>`));
  return m ? { x: +m[1]!, text: m[2]! } : undefined;
};

for (const size of ["A3", "A1"] as SheetSize[]) {
  describe(`row 100 SR-14: ${size} title block, wide caps`, () => {
    const t = SHEET_TEXT_MIN_MM[size];
    const k = t / SHEET_TEXT_MIN_MM.A3;
    const wide = "W".repeat(40);

    test("the measured width of 40 x W is wider than the old 0.52 em estimate", () => {
      expect(mm(wide, t)).toBeGreaterThan(40 * t * 0.52);
    });

    test("the value's measured right edge is inside the block (padding kept)", () => {
      const tb = buildTitleBlock(buildSheetFrame(size), { titleBlock: { ...TB, pemeriksa: wide } });
      const v = valueText(tb.svg, "pemeriksa")!;
      expect(v.text).toBe(wide);
      expect(v.x + mm(wide, t)).toBeLessThanOrEqual(tb.block.x + tb.block.width - 1.5 * k + 0.01);
    });

    test("the bold judul is measured in its own weight", () => {
      const tb = buildTitleBlock(buildSheetFrame(size), { titleBlock: { ...TB, judul: "WWWWWWWWWWWWWWWWWWWWWWWWW" } });
      const v = valueText(tb.svg, "judul")!;
      expect(v.x + mm(v.text, t, { bold: true })).toBeLessThanOrEqual(tb.block.x + tb.block.width - 1.5 * k + 0.01);
    });

    test("a typical sheet keeps the 88 mm least block width", () => {
      const tb = buildTitleBlock(buildSheetFrame(size), { titleBlock: TB });
      expect(tb.block.width).toBeCloseTo(88 * k, 6);
    });

    test("a value past the 180 mm cap is refused, never printed over the edge", () => {
      let err: unknown;
      try {
        buildTitleBlock(buildSheetFrame(size), { titleBlock: { ...TB, pemeriksa: "W".repeat(120) } });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(DiagramDefect);
      expect(String((err as DiagramDefect).message)).toContain("ISO 7200");
    });
  });
}

describe("row 100 SR-14: register panel, wide caps", () => {
  test("wrapped lines of W never exceed the room by measure", () => {
    const lines = wrapRegisterText(`${"W".repeat(30)} WWW WW`, 20, 2.5);
    expect(lines.length).toBeGreaterThan(1);
    expect(lines.join("").replace(/ /g, "")).toBe(`${"W".repeat(30)}WWWWW`);
    for (const l of lines) expect(mm(l, 2.5)).toBeLessThanOrEqual(20 + 1e-9);
  });

  test("a wide cell prints inside its column", () => {
    const probe = buildSheetFrame("A3");
    const tb = buildTitleBlock(probe, { titleBlock: TB, meta: { owner: "PT GSP", sheet: "1/1" } });
    const sheet = buildSheetFrame("A3", { reserveBottomMm: tb.reserveBottomMm });
    const panel = buildRegisterPanel(sheet, tb, {
      columns: ["ID", "Label"],
      rows: [["A-1", "W".repeat(60)]],
      source: "docs/register.md",
    });
    const c = panel.cells.find((x) => x.col === 1)!;
    for (const l of c.lines) expect(c.rect.x + 1.2 + mm(l, 2.5)).toBeLessThanOrEqual(c.rect.x + c.rect.width + 1e-6);
  });
});
