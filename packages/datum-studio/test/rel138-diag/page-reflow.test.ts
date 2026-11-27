// Swarm 1.3.8 row 77a (H138-07, U7 OQ-2; spec DIAG 5.5 F-RF1..F-RF4): the pure page reflow planner.
// No Chromium, no print: fills and layout metrics are written by hand in the shapes pdfPageFills and measureLayout give.
import { describe, expect, test } from "bun:test";
import type { LayoutMetrics, NormDocSnapshot } from "@/lib/studio/contract";
import type { PageFill } from "@/lib/studio/engine/docx/figures/page-fill";
import {
  PAGE_REFLOW_MAX_BLOCKS,
  applyPageReflow,
  planPageReflow,
  type PageReflowBlock,
} from "@/lib/studio/services/render/page-reflow";

type B = PageReflowBlock & { textPlain: string; contentSha256: string };

function blk(ordinal: number, type: string, address: string | null, content: Record<string, unknown> = {}, artifactLabel?: string): B {
  return { blockId: `b${ordinal}`, address, unitKey: "5", type, ordinal, content: { type, ...content }, textPlain: "", contentSha256: "x", ...(artifactLabel ? { artifactLabel } : {}) };
}

/** Section 5.1 with Gambar 5.1 at 5.1.2 and the blocks given after it. */
function doc(after: B[]): B[] {
  return [blk(1, "chapter", "5"), blk(2, "section", "5.1"), blk(3, "paragraph", "5.1.1"), blk(4, "diagram", "5.1.2", { caption: {} }, "Gambar 5.1"), ...after];
}

/** Stacked text elements (no gaps) starting at y = 20 mm, one per height. */
function layout(entries: Array<[string, number]>): Pick<LayoutMetrics, "elements"> {
  let y = 20;
  return {
    elements: entries.map(([address, h]) => {
      const e = { kind: "text", address, xMm: 25, yMm: y, widthMm: 128, heightMm: h };
      y += h;
      return e;
    }),
  };
}

const near: PageFill[] = [{ page: 1, fill: 0.14, nextFigure: { label: "Gambar 5.1", address: "5.1.2" } }];

describe("row 77a page reflow planner (F-RF1..F-RF4)", () => {
  test("F-RF1: three following paragraphs of 30, 40, 60 mm fit the 212 mm gap: k = 3", () => {
    const blocks = doc([blk(5, "paragraph", "5.1.3"), blk(6, "paragraph", "5.1.4"), blk(7, "paragraph", "5.1.5")]);
    const plan = planPageReflow(near, layout([["5.1.3", 30], ["5.1.4", 40], ["5.1.5", 60]]), blocks);
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ figureAddress: "5.1.2", afterAddress: "5.1.5", k: 3, page: 1, figure: "Gambar 5.1", fill: 0.14 });
    expect(plan[0].predictedFill).toBeCloseTo(0.14 + 130 / 247, 6);
  });

  test("F-RF1b: only the paragraphs that fit move (largest k), and the gap keeps one baseline free", () => {
    const blocks = doc([blk(5, "paragraph", "5.1.3"), blk(6, "paragraph", "5.1.4")]);
    // gap = 0.86 * 247 - 4.7625 = 207.66; 200 fits, 200 + 10 does not.
    expect(planPageReflow(near, layout([["5.1.3", 200], ["5.1.4", 10]]), blocks)[0].k).toBe(1);
    expect(planPageReflow(near, layout([["5.1.3", 210], ["5.1.4", 10]]), blocks)).toEqual([]);
  });

  test("F-RF2: the next block after the figure is a heading (section or subheading): plan empty", () => {
    expect(planPageReflow(near, layout([["5.2", 8], ["5.2.1", 20]]), doc([blk(5, "section", "5.2"), blk(6, "paragraph", "5.2.1")]))).toEqual([]);
    expect(planPageReflow(near, layout([["5.1.3", 8]]), doc([blk(5, "paragraph", "5.1.3", { role: "subheading" })]))).toEqual([]);
  });

  test("F-RF2b: the move stops before a list, table, other figure, spacer or page break", () => {
    const stops: B[] = [
      blk(6, "list", "5.1.4"),
      blk(6, "table", "5.1.4", { caption: {} }, "Tabel 5.1"),
      blk(6, "image", "5.1.4", { caption: {} }, "Gambar 5.2"),
      blk(6, "spacer", null),
      blk(6, "paragraph", "5.1.4", { format: { pageBreakBefore: true } }),
    ];
    for (const s of stops) {
      const plan = planPageReflow(near, layout([["5.1.3", 20], ["5.1.4", 20]]), doc([blk(5, "paragraph", "5.1.3"), s, blk(7, "paragraph", "5.1.5")]));
      expect(plan.map((p) => p.k)).toEqual([1]);
    }
  });

  test("F-RF3: nine small paragraphs: k is capped at PAGE_REFLOW_MAX_BLOCKS = 8", () => {
    expect(PAGE_REFLOW_MAX_BLOCKS).toBe(8);
    const after = Array.from({ length: 9 }, (_, i) => blk(5 + i, "paragraph", `5.1.${3 + i}`));
    const plan = planPageReflow(near, layout(after.map((b) => [b.address as string, 5] as [string, number])), doc(after));
    expect(plan[0].k).toBe(8);
    expect(plan[0].afterAddress).toBe("5.1.10");
  });

  test("no move without a near-empty page, without a measured height, or for an unknown figure", () => {
    const blocks = doc([blk(5, "paragraph", "5.1.3")]);
    const lay = layout([["5.1.3", 20]]);
    expect(planPageReflow([{ ...near[0], fill: 0.5 }], lay, blocks)).toEqual([]);
    expect(planPageReflow([{ page: 1, fill: 0.1 }], lay, blocks)).toEqual([]);
    expect(planPageReflow(null, lay, blocks)).toEqual([]);
    expect(planPageReflow(near, { elements: [] }, blocks)).toEqual([]);
    expect(planPageReflow([{ page: 1, fill: 0.1, nextFigure: { label: "Gambar 9.9", address: "9.9.9" } }], lay, blocks)).toEqual([]);
    // The estimate seam stands in for a paragraph with no text element of its own.
    expect(planPageReflow(near, { elements: [] }, blocks, { estimateMm: () => 30 })[0].k).toBe(1);
  });

  test("figure found by caption label when the fill has no address; pitch to the next block counts spacing", () => {
    const blocks = doc([blk(5, "paragraph", "5.1.3"), blk(6, "paragraph", "5.1.4")]);
    const lay = { elements: [
      { kind: "text", address: "5.1.3", xMm: 25, yMm: 20, widthMm: 128, heightMm: 100 },
      { kind: "text", address: "5.1.4", xMm: 25, yMm: 125, widthMm: 128, heightMm: 100 },
    ] };
    // 105 (100 + 5 mm spacing) + 100 = 205 <= 207.66: both fit; with 10 mm spacing (110 + 100) only one.
    expect(planPageReflow([{ page: 3, fill: 0.14, nextFigure: { label: "GAMBAR 5.1" } }], lay, blocks)[0]).toMatchObject({ k: 2, page: 3 });
    lay.elements[1].yMm = 130;
    expect(planPageReflow(near, lay, blocks)[0].k).toBe(1);
  });

  test("deterministic: same input gives the same plan, sorted by page", () => {
    const blocks = [...doc([blk(5, "paragraph", "5.1.3")]), blk(8, "image", "5.1.6", { caption: {} }, "Gambar 5.2"), blk(9, "paragraph", "5.1.7")];
    const fills: PageFill[] = [{ page: 4, fill: 0.2, nextFigure: { label: "Gambar 5.2", address: "5.1.6" } }, near[0]];
    const lay = layout([["5.1.3", 20], ["5.1.7", 20]]);
    const a = planPageReflow(fills, lay, blocks);
    expect(a.map((s) => s.page)).toEqual([1, 4]);
    expect(planPageReflow(fills, lay, blocks)).toEqual(a);
  });

  test("F-RF4: applyPageReflow moves the figure after k paragraphs in a copy; numbering, addresses and input unchanged", () => {
    const blocks = doc([blk(5, "paragraph", "5.1.3"), blk(6, "paragraph", "5.1.4"), blk(7, "paragraph", "5.1.5"), blk(8, "table", "5.1.6", { caption: {} }, "Tabel 5.1")]);
    const snap = { schema: "studio.norm/v1", blocks, units: [], numbering: { b4: "Gambar 5.1", b8: "Tabel 5.1" }, register: {} } as unknown as NormDocSnapshot;
    const before = structuredClone(snap);
    const plan = planPageReflow(near, layout([["5.1.3", 30], ["5.1.4", 40], ["5.1.5", 60]]), blocks);
    const out = applyPageReflow(snap, plan);

    expect(snap).toEqual(before);
    expect(out).not.toBe(snap);
    const order = [...out.blocks].sort((a, b) => a.ordinal - b.ordinal).map((b) => b.address);
    expect(order).toEqual(["5", "5.1", "5.1.1", "5.1.3", "5.1.4", "5.1.5", "5.1.2", "5.1.6"]);
    expect(out.blocks.map((b) => b.address)).toEqual(order);
    expect(out.numbering).toEqual(before.numbering);
    expect(out.blocks.map((b) => b.artifactLabel ?? null).filter(Boolean)).toEqual(["Gambar 5.1", "Tabel 5.1"]);
    expect(new Set(out.blocks.map((b) => b.ordinal))).toEqual(new Set(before.blocks.map((b) => b.ordinal)));
    expect(out.blocks.map((b) => b.blockId).sort()).toEqual(before.blocks.map((b) => b.blockId).sort());
  });

  test("F-RF4b: a step that no longer matches the snapshot is skipped, and an empty plan returns an equal copy", () => {
    const blocks = doc([blk(5, "paragraph", "5.1.3")]);
    const snap = { blocks } as Pick<NormDocSnapshot, "blocks">;
    const stale = [{ figureAddress: "5.1.2", afterAddress: "5.1.9", k: 1, page: 1, figure: "Gambar 5.1", fill: 0.1, predictedFill: 0.2 }];
    expect(applyPageReflow(snap, stale).blocks).toEqual(blocks);
    expect(applyPageReflow(snap, [{ ...stale[0], afterAddress: "5.1.3", k: 2 }]).blocks).toEqual(blocks);
    expect(applyPageReflow(snap, []).blocks).toEqual(blocks);
  });
});
