// Swarm 1.3.7 row 32 (owner decision U5; spec F section 2.1/2.6/2.8, reconciliation 1.6 and RC-18): the reserved-band
// contract lands as types and constants only. These pins equal the register (REC 1.6); row 69 adds the logic.
import { describe, expect, test } from "bun:test";
import {
  BAND_ESCAPE_ORDER,
  BAND_ESCAPES,
  BAND_ORDER,
  BAND_OVERFLOW_CHECK,
  BAND_REFUSAL_REASONS,
  CORPUS_BAND_MM,
  KEY_ENTRY_GAP_MM,
  KEY_GROUP_MAX,
  KEY_MAX_LINES,
  KEY_SAMPLE_GAP_MM,
  KEY_SAMPLE_MM,
  TITLE_MAX_LINES,
  type BandEscape,
  type BandKind,
  type BandRefusalDetails,
} from "@/lib/studio/engine/diagram/core/bands";
import { FOOT_MAX_LINES } from "@/lib/studio/engine/diagram/build/footwrap";
import { measure } from "@/lib/studio/engine/chart/core/textfit";

describe("row 32: band kinds and order", () => {
  test("BAND_ORDER is title, notes, key, source (drawing sits between title and notes)", () => {
    expect([...BAND_ORDER]).toEqual(["title", "notes", "key", "source"]);
    expect(Object.isFrozen(BAND_ORDER)).toBe(true);
  });

  test("BandKind admits exactly the four kinds", () => {
    const all: Record<BandKind, true> = { title: true, notes: true, key: true, source: true };
    expect(Object.keys(all).sort()).toEqual([...BAND_ORDER].sort());
  });
});

describe("row 32: escape order (RC-18)", () => {
  test("key escapes pack, columns, wrap, grow, refuse", () => {
    expect([...BAND_ESCAPE_ORDER]).toEqual(["pack", "columns", "wrap", "grow", "refuse"]);
    expect([...BAND_ESCAPES.key]).toEqual([...BAND_ESCAPE_ORDER]);
  });

  test("title, notes and source skip columns and keep the same relative order", () => {
    for (const k of ["title", "notes", "source"] as const) {
      expect([...BAND_ESCAPES[k]]).toEqual(["pack", "wrap", "grow", "refuse"]);
      const idx = BAND_ESCAPES[k].map((e: BandEscape) => BAND_ESCAPE_ORDER.indexOf(e));
      expect(idx).toEqual([...idx].sort((a, b) => a - b));
    }
    expect(Object.keys(BAND_ESCAPES).sort()).toEqual([...BAND_ORDER].sort());
  });
});

describe("row 32: refusal register", () => {
  test("checkId is DATUM-33-pita and stays in the DATUM-33 family (capacity.ts prefix)", () => {
    expect(BAND_OVERFLOW_CHECK).toBe("DATUM-33-pita");
    expect(BAND_OVERFLOW_CHECK.startsWith("DATUM-33")).toBe(true);
    expect(BAND_OVERFLOW_CHECK.startsWith("DATUM-37")).toBe(false); // never an adaptive-retry reject
  });

  test("details carry the RC-18 shape", () => {
    expect([...BAND_REFUSAL_REASONS]).toEqual(["entries", "lines", "word", "height"]);
    const d: BandRefusalDetails = {
      band: "key",
      reason: "lines",
      quantity: "key lines",
      unit: "lines",
      limit: KEY_MAX_LINES,
      measured: KEY_MAX_LINES + 1,
      escape: ["pack", "columns", "wrap", "grow", "refuse"],
      suggestion: "persingkat label kunci",
    };
    expect(Object.keys(d).sort()).toEqual(
      ["band", "escape", "limit", "measured", "quantity", "reason", "suggestion", "unit"],
    );
  });
});

describe("row 32: band constants equal REC 1.6", () => {
  test("line ceilings and key geometry", () => {
    expect(TITLE_MAX_LINES).toBe(4);
    expect(TITLE_MAX_LINES).toBe(FOOT_MAX_LINES);
    expect(KEY_MAX_LINES).toBe(6);
    expect(KEY_GROUP_MAX).toBe(7);
    expect(KEY_SAMPLE_MM).toBe(6.0);
    expect(KEY_SAMPLE_GAP_MM).toBe(1.2);
    expect(KEY_ENTRY_GAP_MM).toBe(6.3);
  });

  test("corpus band geometry (02b section 3)", () => {
    expect({ ...CORPUS_BAND_MM }).toEqual({
      titleBaseline: 2.68,
      titlePitch: 3.89,
      titleToDrawing1: 10.85,
      titleToDrawing2: 14.74,
      drawingToKeyBaseline: 6.67,
      keyBaselineToRule: 4.74,
      ruleToSource: 2.4,
      sourcePitch: 3.49,
      bottomPad: 5.4,
    });
    expect(Object.isFrozen(CORPUS_BAND_MM)).toBe(true);
    // one extra title line adds one title pitch
    expect(CORPUS_BAND_MM.titleToDrawing2 - CORPUS_BAND_MM.titleToDrawing1).toBeCloseTo(CORPUS_BAND_MM.titlePitch, 2);
    // fixed overhead of one title line + one key row + one SUMBER line (02b: 30.06 mm)
    const c = CORPUS_BAND_MM;
    expect(c.titleToDrawing1 + c.drawingToKeyBaseline + c.keyBaselineToRule + c.ruleToSource + c.bottomPad).toBeCloseTo(30.06, 2);
  });

  test("KEY_ENTRY_GAP_MM reproduces the corpus entry origins within 0.4 mm", () => {
    // Corpus key rows: label at font 2.081 mm, weight 400; origin of next entry = origin + sample + gap + label + entry gap.
    const pt = (2.081 * 72) / 25.4;
    const rows: [string, number, number][] = [
      ["video dan data IP", 16.07, 44.05], // 12.3
      ["sinyal alarm dan kendali", 44.05, 78.31], // 12.3
      ["sequence flow", 16.07, 41.82], // 18.2
      ["aliran utama", 16.07, 39.93], // 20.4
      ["cabang tata kelola", 39.93, 68.78], // 20.4
    ];
    const gaps = rows.map(([label, a, b]) => b - a - KEY_SAMPLE_MM - KEY_SAMPLE_GAP_MM - measure(label, pt, "struct", {}));
    for (const g of gaps) expect(Math.abs(g - KEY_ENTRY_GAP_MM)).toBeLessThanOrEqual(0.4);
    const mean = gaps.reduce((s, g) => s + g, 0) / gaps.length;
    expect(Math.round(mean * 10) / 10).toBe(KEY_ENTRY_GAP_MM);
  });
});
