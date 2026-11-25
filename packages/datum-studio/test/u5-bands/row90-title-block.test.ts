// Swarm 1.3.7 row 90 (spec F section 11, F9b; OQ-6): title strip and title block of a standalone A3/A1 sheet.
// Every field drawn, values from the spec then document metadata (never invented), SHEET_FIELD_MISSING on a missing
// field (fail at TERBIT/SERAH), the Judul length rule, and no overlap with the drawing area of row 73's frame.
import { describe, expect, test } from "bun:test";
import { buildSheetFrame, type SheetRect, type SheetSize } from "@/lib/studio/engine/diagram/sheet/frame";
import {
  SHEET_FIELD_MISSING,
  TITLE_FIELD_KEYS,
  TITLE_FIELD_LABEL,
  TITLE_JUDUL_MAX,
  buildTitleBlock,
  titleBlockFieldKeys,
} from "@/lib/studio/engine/diagram/sheet/title-block";
import { DiagramDefect } from "@/lib/studio/engine/diagram/core/defect";
import { PARAMS_FIGURE } from "@/lib/studio/params/figure";
import type { DiagramFramedSheetTitleBlock } from "@/lib/studio/contract";

const FULL: Required<DiagramFramedSheetTitleBlock> = {
  judul: "Arsitektur VMS situs",
  nomor: "GSP-UJI-VSS-110",
  revisi: "A",
  tanggal: "2026-11-17",
  skala: "tanpa skala",
  pembuat: "Tim Desain",
  pemeriksa: "Penelaah Teknik",
  klasifikasi: "BIASA",
  // 1.3.8 row 107 (H138-15, DIAG 3.3; P-D11): the three Tabel 7.3 keys; given here, so the block has 12 rows.
  penyetuju: "Manajer Proyek",
  status: "IFC · A1",
  induk: "GSP-UJI-VSS-100",
};
const META = { owner: "PT GSP", sheet: "1/6" };
// 1.3.8 row 106 (H138-15, Bab 07 l.109): the sheet prints `tanggal` in the Tabel 7.3 form, so "2026-11-17" -> "17-XI-2026".
const PRINTED: Required<DiagramFramedSheetTitleBlock> = { ...FULL, tanggal: "17-XI-2026" };

const texts = (svg: string) =>
  [...svg.matchAll(/<text x="([-\d.]+)" y="([-\d.]+)"[^>]*font-size="([\d.]+)"[^>]*data-tb="([^"]+)" data-field="([^"]+)">([^<]*)<\/text>/g)].map(
    (m) => ({ x: +m[1]!, y: +m[2]!, size: +m[3]!, role: m[4]!, field: m[5]!, text: m[6]! }),
  );
const overlaps = (a: SheetRect, b: SheetRect) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const within = (r: SheetRect, o: SheetRect) =>
  r.x >= o.x - 1e-9 && r.y >= o.y - 1e-9 && r.x + r.width <= o.x + o.width + 1e-9 && r.y + r.height <= o.y + o.height + 1e-9;

describe("row 90: fields come from P10-12 sheet.titleBlock.fields", () => {
  test("the catalogue list maps to the eight contract fields in order", () => {
    const p = PARAMS_FIGURE.find((d) => d.key === "sheet.titleBlock.fields")!;
    expect(Array.isArray(p.default)).toBe(true);
    // 1.3.8 row 107: the catalogue list is unchanged (template hashes); the three added keys follow it in TITLE_FIELD_KEYS
    expect(titleBlockFieldKeys()).toEqual(TITLE_FIELD_KEYS.slice(0, 8));
    expect(titleBlockFieldKeys(p.default as string[])).toEqual(TITLE_FIELD_KEYS.slice(0, 8));
  });
  test("an entry naming no contract field is refused", () => {
    expect(() => titleBlockFieldKeys(["judul", "warna kertas"])).toThrow(DiagramDefect);
  });
  test("a shorter list draws only those fields in the block, in the list order", () => {
    const sh = buildSheetFrame("A3");
    const tb = buildTitleBlock(sh, { titleBlock: FULL, meta: META, fields: ["skala atau tanpa skala", "judul satu kalimat"] });
    // 1.3.8 row 107 (DIAG 3.3 rule 2): the added keys a list does not name follow it when they have a value
    expect(tb.blockCells.map((c) => c.field)).toEqual(["kertas", "skala", "judul", "penyetuju", "status", "induk"]);
  });
});

for (const size of ["A3", "A1"] as SheetSize[]) {
  describe(`row 90: ${size} title strip and block`, () => {
    const sheet = buildSheetFrame(size);
    const tb = buildTitleBlock(sheet, { titleBlock: FULL, meta: META, tier: "SERAH" });
    const t = texts(tb.svg);

    test("every field is drawn with its label and its value", () => {
      for (const k of TITLE_FIELD_KEYS) {
        expect(t.some((x) => x.role === "block-label" && x.field === k && x.text === TITLE_FIELD_LABEL[k])).toBe(true);
        expect(t.some((x) => x.role === "block-value" && x.field === k && x.text === PRINTED[k])).toBe(true);
      }
      expect(t.some((x) => x.role === "block-label" && x.text === "KERTAS")).toBe(true);
      expect(t.some((x) => x.role === "block-value" && x.text === `${size} lanskap`)).toBe(true);
      // FX-6 (C75, F119-4): the strip is the register block DATUM of Bab 07 §7.4 / Gambar 7.1, in Indonesian:
      // `<pemilik> · <nomor>`, `REV <huruf> · <tanggal>`, `LEMBAR n DARI N`, classification (no English labels).
      const strip = t.filter((x) => x.role === "strip-label").map((x) => x.text);
      expect(strip).toEqual(["·", "REV", "·", "LEMBAR"]);
      expect(tb.svg).not.toMatch(/>(OWNER|TITLE|DWG NO\.|SHEET|SCALE|CLASS)</);
      expect(tb.stripCells.map((c) => c.field)).toEqual(["owner", "nomor", "revisi", "tanggal", "sheet", "klasifikasi"]);
      for (const [f, v] of [
        ["owner", "PT GSP"],
        ["nomor", FULL.nomor],
        ["revisi", FULL.revisi],
        ["tanggal", PRINTED.tanggal],
        ["sheet", "1 DARI 6"],
        ["klasifikasi", FULL.klasifikasi],
      ]) {
        expect(t.some((x) => x.role === "strip-value" && x.field === f && x.text === v)).toBe(true);
      }
      expect(tb.notices).toEqual([]);
      expect(tb.blockCells.every((c) => c.source === "spec" || c.source === "derived")).toBe(true);
    });

    test("strip spans the frame at the bottom; block stands on it at the right edge", () => {
      const fr = sheet.frame;
      expect(tb.strip.x).toBeCloseTo(fr.x, 9);
      expect(tb.strip.width).toBeCloseTo(fr.width, 9);
      expect(tb.strip.y + tb.strip.height).toBeCloseTo(fr.y + fr.height, 9);
      expect(tb.block.x + tb.block.width).toBeCloseTo(fr.x + fr.width, 9);
      expect(tb.block.y + tb.block.height).toBeCloseTo(tb.strip.y, 9);
      const cells = tb.stripCells;
      expect(cells[cells.length - 1]!.rect.x + cells[cells.length - 1]!.rect.width).toBeCloseTo(fr.x + fr.width, 9);
      for (const c of [...tb.stripCells, ...tb.blockCells]) expect(within(c.rect, fr)).toBe(true);
      expect(tb.block.width).toBeGreaterThanOrEqual((size === "A3" ? 88 : 88 * 1.4) - 1e-9);
      expect(tb.block.width).toBeLessThanOrEqual((size === "A3" ? 180 : 180 * 1.4) + 1e-9);
    });

    test("every text sits inside its own cell; values at the sheet text floor", () => {
      const floor = size === "A3" ? 2.5 : 3.5;
      for (const x of t) {
        const cells = x.role.startsWith("strip") ? tb.stripCells : tb.blockCells;
        const host = cells.find((c) => c.field === x.field || (x.field === "kertas" && c.field === "kertas"))!;
        expect(x.x).toBeGreaterThan(host.rect.x);
        expect(x.x).toBeLessThan(host.rect.x + host.rect.width);
        expect(x.y).toBeGreaterThan(host.rect.y);
        expect(x.y).toBeLessThan(host.rect.y + host.rect.height);
        if (x.role.endsWith("value")) expect(x.size).toBeCloseTo(floor, 3);
      }
    });

    test("with reserveBottomMm the drawing area meets neither the strip nor the block", () => {
      const framed = buildSheetFrame(size, { reserveBottomMm: tb.reserveBottomMm });
      expect(overlaps(framed.drawingArea, tb.strip)).toBe(false);
      expect(overlaps(framed.drawingArea, tb.block)).toBe(false);
      // and the drawing area keeps the pad above the block
      expect(tb.block.y - (framed.drawingArea.y + framed.drawingArea.height)).toBeGreaterThanOrEqual(2 - 1e-9);
      // without the reserve it would overlap: the reserve is what keeps them apart
      expect(overlaps(sheet.drawingArea, tb.block)).toBe(true);
    });

    test("deterministic", () => {
      expect(buildTitleBlock(sheet, { titleBlock: FULL, meta: META, tier: "SERAH" }).svg).toBe(tb.svg);
    });
  });
}

describe("row 90: missing fields are blank, never invented", () => {
  const sheet = buildSheetFrame("A3");

  test("missing value: blank cell, SHEET_FIELD_MISSING naming the field, notice at NOTA", () => {
    const { pemeriksa: _p, skala: _s, ...partial } = FULL;
    const tb = buildTitleBlock(sheet, { titleBlock: partial, meta: META, tier: "NOTA" });
    const t = texts(tb.svg);
    expect(t.some((x) => x.role === "block-label" && x.field === "pemeriksa")).toBe(true);
    expect(t.some((x) => x.role.endsWith("value") && (x.field === "pemeriksa" || x.field === "skala"))).toBe(false);
    expect(tb.blockCells.find((c) => c.field === "pemeriksa")).toMatchObject({ value: "", source: "missing" });
    expect(tb.blockCells.find((c) => c.field === "skala")).toMatchObject({ value: "", source: "missing" });
    expect(tb.notices.map((n) => [n.code, n.field, n.level, n.pointer])).toEqual([
      [SHEET_FIELD_MISSING, "skala", "notice", "/sheet/titleBlock/skala"],
      [SHEET_FIELD_MISSING, "pemeriksa", "notice", "/sheet/titleBlock/pemeriksa"],
    ]);
    // no stand-in text anywhere ("NTS", "-", "TBD" ...)
    expect(tb.svg).not.toMatch(/>(NTS|-|TBD|n\/a)</);
  });

  test("at TERBIT and SERAH a missing contract field fails; owner and sheet stay notices", () => {
    for (const tier of ["TERBIT", "SERAH"] as const) {
      const tb = buildTitleBlock(sheet, { titleBlock: { judul: "Denah" }, tier });
      const byField = Object.fromEntries(tb.notices.map((n) => [n.field, n.level]));
      for (const k of TITLE_FIELD_KEYS.slice(1, 8)) expect(byField[k]).toBe("fail");
      // 1.3.8 row 107 (D-4): penyetuju, status, induk stay notices at every tier
      for (const k of TITLE_FIELD_KEYS.slice(8)) expect(byField[k]).toBe("notice");
      expect(byField.owner).toBe("notice");
      expect(byField.sheet).toBe("notice");
      expect(byField.judul).toBeUndefined();
      // one notice per field even when it is printed in strip and block
      expect(tb.notices.length).toBe(new Set(tb.notices.map((n) => n.field)).size);
    }
  });

  test("no spec, no metadata: every cell blank, eight contract notices plus owner and sheet", () => {
    const tb = buildTitleBlock(sheet, {});
    expect(texts(tb.svg).filter((x) => x.role.endsWith("value")).map((x) => x.text)).toEqual(["A3 lanskap"]);
    expect(tb.notices.map((n) => n.field).sort()).toEqual([...TITLE_FIELD_KEYS, "owner", "sheet"].sort());
  });

  test("document metadata fills nomor, revisi, tanggal, klasifikasi; the spec wins over it", () => {
    const meta = { number: "DOC-7", revision: "B", date: "2026-11-23", classification: "TERBATAS", owner: "PT GSP", sheet: "2/6" };
    const tb = buildTitleBlock(sheet, { titleBlock: { judul: "Denah", revisi: "C" }, meta });
    const block = Object.fromEntries(tb.blockCells.map((c) => [c.field, [c.value, c.source]]));
    expect(block.nomor).toEqual(["DOC-7", "document"]);
    expect(block.revisi).toEqual(["C", "spec"]);
    expect(block.tanggal).toEqual(["23-XI-2026", "document"]); // row 106: Tabel 7.3 form from the document date too
    expect(block.klasifikasi).toEqual(["TERBATAS", "document"]);
    // metadata never fills the fields it has no source for
    expect(block.pembuat).toEqual(["", "missing"]);
    expect(block.skala).toEqual(["", "missing"]);
  });

  test("whitespace-only value counts as missing", () => {
    const tb = buildTitleBlock(sheet, { titleBlock: { ...FULL, pembuat: "   " }, meta: META });
    expect(tb.notices.map((n) => n.field)).toEqual(["pembuat"]);
  });
});

describe("row 90: Judul length rule (OQ-6, manual p.102)", () => {
  const sheet = buildSheetFrame("A3");
  test(`${TITLE_JUDUL_MAX} characters accepted, ${TITLE_JUDUL_MAX + 1} refused with the noun-phrase hint`, () => {
    const ok = "x".repeat(TITLE_JUDUL_MAX);
    expect(buildTitleBlock(sheet, { titleBlock: { ...FULL, judul: ok }, meta: META }).notices).toEqual([]);
    let err: unknown;
    try {
      buildTitleBlock(sheet, { titleBlock: { ...FULL, judul: "Keluarga A satu struktur bersambung" }, meta: META });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DiagramDefect);
    expect((err as DiagramDefect).pointer).toBe("/sheet/titleBlock/judul");
    expect((err as DiagramDefect).checkId).toBe("DATUM-37-lembar");
    expect((err as DiagramDefect).message).toContain("frasa benda");
  });
  test("length counts characters (code points), like the schema", () => {
    const j = "é".repeat(TITLE_JUDUL_MAX);
    expect(() => buildTitleBlock(sheet, { titleBlock: { ...FULL, judul: j }, meta: META })).not.toThrow();
  });
});

describe("row 90: long values and escaping", () => {
  const sheet = buildSheetFrame("A3");
  test("a longer revision still prints on the register line, in full", () => {
    const tb = buildTitleBlock(sheet, { titleBlock: { ...FULL, revisi: "Rev A 14 November 2026" }, meta: META });
    const rev = texts(tb.svg).filter((x) => x.role === "strip-value" && x.field === "revisi");
    expect(rev.map((x) => x.text)).toEqual(["Rev A 14 November 2026"]);
  });
  test("a register segment that does not fit its slot is refused, not truncated", () => {
    expect(() =>
      buildTitleBlock(sheet, { titleBlock: { ...FULL, revisi: "Revisi-A-empat-belas-November-2026-dan-catatan-panjang" }, meta: META }),
    ).toThrow(/tidak muat di strip judul/);
  });
  test("a 64-character field widens the block within 180 mm", () => {
    const tb = buildTitleBlock(sheet, { titleBlock: { ...FULL, pemeriksa: "P".repeat(30) + " " + "Q".repeat(33) }, meta: META });
    expect(tb.block.width).toBeGreaterThan(88);
    expect(tb.block.width).toBeLessThanOrEqual(180);
  });
  test("user text is escaped", () => {
    const tb = buildTitleBlock(sheet, { titleBlock: { ...FULL, pembuat: "A & B <x>" }, meta: META });
    expect(tb.svg).toContain("A &amp; B &lt;x&gt;");
    expect(tb.svg).not.toContain("<x>");
  });
});

// 1.3.8 row 130i (F126-10, GD-06-17 Bab 06 l.390): every title-block text, labels included, prints at or above the
// sheet text floor (2.5 mm A3, 3.5 mm A1); the sample's 0.8 label share would print 2.0 / 2.8 mm.
describe("row 130i: title-block labels at the sheet text floor", () => {
  for (const [size, floor] of [["A3", 2.5], ["A1", 3.5]] as const) {
    test(`${size}: no title-block text under ${floor} mm`, () => {
      const t = texts(buildTitleBlock(buildSheetFrame(size), { titleBlock: FULL, meta: META }).svg);
      expect(t.filter((x) => x.role === "block-label").length).toBe(12);
      for (const x of t) expect(x.size).toBeGreaterThanOrEqual(floor - 1e-9);
    });
  }
});
