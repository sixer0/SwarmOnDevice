// Row 158 (decision U24 B): diagram and chart engines refuse over-capacity input with
// FIGURE_OVER_CAPACITY {limit, measured, suggestion} instead of squeezing a messy result.
// At-capacity figures render byte-identical to the pre-row-158 engine (sha recorded before the
// patch at swarm HEAD 503f8651c9, implementation/112_row158_capacity_refusal.md).
import { describe, expect, it } from "bun:test";
import { createHash } from "node:crypto";
import { useStudioEnv } from "../ported/_env";
import type { StudioChartV1, StudioDiagramV1 } from "@/lib/studio/contract";
import { STUDIO_ERROR_CODES } from "@/lib/studio/contract/enums";
import { STUDIO_ERROR_HTTP, StudioEngineError } from "@/lib/studio/contract/errors";
import { renderChart } from "@/lib/studio/engine/chart/core";
import { buildDiagramSvg } from "@/lib/studio/engine/diagram/build";
import { DiagramDefect, estimate } from "@/lib/studio/engine/diagram/core";
import { DIAGRAM_LAYOUTS } from "@/lib/studio/contract/dispatch";
import { FIGURE_OVER_CAPACITY, isFigureOverCapacity } from "@/lib/studio/engine/figure-capacity";
import { AT_CAPACITY, OVER_CAPACITY, type Fixture } from "./fixtures";

useStudioEnv();

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T;
const render = (f: Fixture): string =>
  f.type === "chart" ? renderChart(clone(f.spec) as unknown as StudioChartV1).svg : buildDiagramSvg(clone(f.spec) as unknown as StudioDiagramV1, { release: true }).svg;
const caught = (fn: () => unknown): StudioEngineError => {
  try {
    fn();
  } catch (e) {
    return e as StudioEngineError;
  }
  throw new Error("expected a refusal, the figure rendered");
};
type Details = { checkId: string; figure: string; family: string; quantity: string; unit: string; limit: number | null; measured: number | null; suggestion: string };
const det = (e: StudioEngineError): Details => e.details as Details;

describe("row 158: FIGURE_OVER_CAPACITY is a registered code (like row 69a TEMPLATE_ARCHIVED)", () => {
  it("in STUDIO_ERROR_CODES (last entry) with HTTP 422", () => {
    expect(STUDIO_ERROR_CODES.at(-1)).toBe(FIGURE_OVER_CAPACITY);
    expect(STUDIO_ERROR_HTTP.FIGURE_OVER_CAPACITY).toBe(422);
  });
});

describe("row 158: over-capacity diagrams are refused with limit, measured and suggestion", () => {
  it("graph with 7 columns at 166 mm: measured 7 kolom > limit 5, split suggestion", () => {
    const e = caught(() => render(OVER_CAPACITY.graph7));
    expect(e.code).toBe(FIGURE_OVER_CAPACITY);
    expect(e.httpStatus).toBe(422);
    expect(e).toBeInstanceOf(DiagramDefect);
    expect(det(e)).toMatchObject({ figure: "diagram", family: "graph", quantity: "kolom graph", unit: "kolom", measured: 7, limit: 5 });
    expect(det(e).checkId).toMatch(/^DATUM-37/);
    expect(det(e).suggestion).toMatch(/maks 5 kolom pada 166 mm; bagi menjadi dua gambar/);
    expect(e.message).toContain("batas: kolom graph maks 5 kolom, terukur 7 kolom");
    expect(e.message).toContain("saran: maks 5 kolom pada 166 mm");
  });

  it("layered with 10 tiers: measured height > 247 mm text block", () => {
    const e = caught(() => render(OVER_CAPACITY.layered10));
    expect(e.code).toBe(FIGURE_OVER_CAPACITY);
    expect(det(e)).toMatchObject({ checkId: "DATUM-33", quantity: "tinggi gambar", unit: "mm", limit: 247 });
    expect(det(e).measured!).toBeGreaterThan(247);
    expect(det(e).suggestion).toContain("pecah menjadi 2 diagram (10 simpul, 9 konektor");
    expect(e.message).toMatch(/melewati blok teks 247/);
  });

  it("diagram estimate() refuses the same height with the same code", () => {
    const s = clone(OVER_CAPACITY.layered10.spec) as unknown as StudioDiagramV1;
    const e = caught(() => estimate(s, DIAGRAM_LAYOUTS[s.family]));
    expect(e.code).toBe(FIGURE_OVER_CAPACITY);
    expect(det(e)).toMatchObject({ checkId: "DATUM-33", limit: 247, unit: "mm" });
    expect(det(e).measured!).toBeGreaterThan(247);
  });

  it("swimlane with 6 steps per lane: busiest lane vs the 3 a lane row holds", () => {
    const e = caught(() => render(OVER_CAPACITY.swimlane12));
    expect(e.code).toBe(FIGURE_OVER_CAPACITY);
    expect(det(e)).toMatchObject({ family: "swimlane", quantity: "simpul per baris lajur", unit: "simpul", measured: 6, limit: 3 });
    expect(det(e).suggestion).toMatch(/^kurangi simpul per lajur, bagi lajur, atau pecah menjadi 2 diagram/);
  });

  // Swarm 1.3.7 TM-1c (C42, row 42c option a): the snake-wise pack wrap (swimcap.ts packCol) makes swimlaneMessy's pack
  // layout clean (score 0), so the unchanged row 158 clean rule (U24 B) accepts it. The refusal case moves to
  // swimlane12, whose time AND pack capacity layouts both stay unclean; swimlaneMessy keeps a positive case below.
  // Before: swimlaneMessy refused, measured 4 / limit 3, "dicoba: time: 1 (ditolak: tidak bersih)" (1.2.8 row 57c).
  it("swimlane whose capacity layout is not clean (crossings) is refused, not squeezed (rendered before row 158)", () => {
    const e = caught(() => render(OVER_CAPACITY.swimlane12));
    expect(e.code).toBe(FIGURE_OVER_CAPACITY);
    expect(det(e)).toMatchObject({ family: "swimlane", measured: 6, limit: 3 });
    expect(e.message).toContain("tata letak kapasitas tidak bersih (dicoba: time: 30 (ditolak: tidak bersih); pack: 28 (ditolak: tidak bersih)");
  });

  it("swimlane whose pack layout is clean (swimlaneMessy) renders wrapped, with no issue and an AUTO_FIT note (row 42c)", () => {
    const r = buildDiagramSvg(clone(OVER_CAPACITY.swimlaneMessy.spec) as unknown as StudioDiagramV1, { release: true });
    expect(r.report.issues).toEqual([]);
    expect(r.report).toMatchObject({ nNodes: 5, nEdges: 4 });
    const autoFit = r.report.geometry?.find((g) => g.checkId === "AUTO_FIT");
    expect(autoFit?.detail).toContain("tata letak kapasitas -> sisa 0; dicoba: time: 1 (ditolak: tidak bersih); pack: 0");
    expect(r.report.geometry?.some((g) => g.checkId === "CAPACITY_ADAPT" && g.detail?.includes("maks 3 simpul per baris"))).toBe(true);
  });
});

describe("row 158: over-capacity charts are refused with limit, measured and suggestion", () => {
  it("60 horizontal bars: estimated height 438 mm > 247 mm", () => {
    const e = caught(() => render(OVER_CAPACITY.bars60));
    expect(e.code).toBe(FIGURE_OVER_CAPACITY);
    expect(det(e)).toMatchObject({ figure: "chart", family: "P-01", checkId: "DATUM-33", quantity: "tinggi taksiran", unit: "mm", limit: 247, measured: 438 });
    expect(det(e).suggestion).toContain("(60 kategori)");
    expect(det(e).suggestion).toContain("topN: 8");
    expect(det(e).suggestion).toContain("pisah menjadi dua gambar");
  });

  it("20 long column labels kept vertical: refused instead of ~100 overlapping labels (rendered before row 158)", () => {
    const e = caught(() => render(OVER_CAPACITY.columns20Vertical));
    expect(e.code).toBe(FIGURE_OVER_CAPACITY);
    expect(det(e)).toMatchObject({ figure: "chart", family: "P-02", checkId: "CAPACITY-LABELS", quantity: "kategori sebagai kolom", unit: "kategori", measured: 20 });
    expect(det(e).limit!).toBeGreaterThan(0);
    expect(det(e).limit!).toBeLessThan(20);
    expect(det(e).suggestion).toContain(`kurangi menjadi maks ${det(e).limit} kategori pada 128 mm`);
    expect(det(e).suggestion).toContain("persingkat label (labelShort");
    expect(isFigureOverCapacity(e)).toBe(true);
  });
});

describe("row 158: at-capacity figures render unchanged (sha256 before the patch)", () => {
  const BEFORE: Record<keyof typeof AT_CAPACITY, string> = {
    // Row 165O consequence edit (C204 item 4, C23 recorded diff): the 4 lane lines (lineSvg) now carry fill="none";
    // removing that attribute gives the before bytes exactly. Before: 6d9b0b5f257a9f70...
    // Swarm 1.2.8 row 57 (AC-HARW INTENT, C10 OP13-5 / C12 OP-18-2): the arrowhead markers are drawn in mm
    // (userSpaceOnUse, 3.2 mm); only the <marker> elements changed, the bytes outside them are equal (sha256 without
    // markers f5ce6c1c902c7fd4... before and after). Before: 2da10275ebe1460c...
    // Swarm 1.2.8 row 57c (C71/C123, INTENT): edge labels off arrowheads, outlines and lane rules (one leader, AUTO_FIT
    // 0 defects; the old figure had 3: labels over 4 heads and a stub). Before: d380829ffd2c726b...
    // Swarm 1.2.8 row 55c (C133 item 2, INTENT): the wrap connector crosses the two short links on a straight-through
    // vertex; both crossings now get their hop arc (two <path ... A 0.9 ...> lines added, nothing else changed).
    // Before: 35fc58a4b53635a5...
    // Swarm 1.2.9 row 26 (AC-A02, INTENT): connector paths no longer repeat a vertex (repeated points dropped, nothing
    // else changed; PNG pixel-identical). Before: ce07445b3a6fc7ba...
    // Swarm 1.3.3 row 43 (ST-3.4, INTENT): edge labels print in the letter case of the spec; the five labels
    // "LANJUT" are now "lanjut" as the fixture writes them, nothing else changed. Before: b61154c5ab8278dc...
    swimlane6: "d5ab743a4c27a93f99b63a86affe70b5150849e0105542639cccd8b730f6b055",
    // Row 165C (F113-9, C23 recorded diff): node g0 sits on the sheet edge, its outline is now drawn half a stroke
    // inside (x 0.0 -> 0.23, width 21.33 -> 21.1); the only changed line. Before: 28b63edf50ac499f...
    // Swarm 1.2.6 row 59 (T-02, N-016, controller ruling): the compacted block (x0 = 0) is translated inside the
    // 2 mm edge inset (centred, lattice spacing kept). Before: cd9dc8569bbc20b8...
    // Swarm 1.2.8 row 57 (AC-HARW INTENT): <marker> elements only (sha256 without markers fd07a1a3f0e509c3... before
    // and after). Before: d53b6de116c453f1...
    // Swarm 1.2.8 row 57c (C71, INTENT): the four DATA labels sit above their lines, clear of the heads they covered.
    // Before: 83560e3921069988...
    // Swarm 1.2.9 row 26 (AC-A02, INTENT): connector paths no longer repeat a vertex (repeated points dropped, nothing
    // else changed; PNG pixel-identical). Before: 48a7d3cd8534b2c7...
    // Swarm 1.3.3 row 43 (ST-3.4, INTENT): the four edge labels "DATA" are now "data" as written, nothing else
    // changed. Before: cded02f4d77f76f4...
    graph5: "e7f838c7012620d390f1e222460b48875dc76a39415e0051154cdc600c95e5e5",
    bars30: "4c083a8330ada122686d85bce992ef43590e83479b0261f0c01eca1bb956390f",
    columns12: "1060e9b9d8043480cde380c532614a7f5ec3331e64590f5e20217cc19f90a107",
    // Swarm 1.2.6 row 66 (T-10, N-030, controller ruling): the 20 long labels now wrap to two lines under the
    // 0.30 W gutter cap (no cut text); gutter 47.3 -> 25.0 mm, bars longer. Before: 319d26993d5eeb70...
    columns20: "e6f8851a42e53232cc4fd82d9816ab71dcb33caffebb548c8e9fb6831a7d27b5",
  };
  for (const [name, f] of Object.entries(AT_CAPACITY)) {
    it(`${name}: sha256 unchanged`, () => {
      expect(createHash("sha256").update(render(f)).digest("hex")).toBe(BEFORE[name as keyof typeof AT_CAPACITY]);
    });
  }
});
