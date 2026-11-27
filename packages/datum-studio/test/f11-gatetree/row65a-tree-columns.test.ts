// Swarm 1.3.8 row 65a (F11-A 3.2 rule 4, 5.2 rule 6): the tidy tree columns helper shared by rows 61a and 65b.
// Leaf counts, parents centred over their children, and the comb fallback signal at the gatetree capacities (3 at
// 128 mm, 4 at 166 mm, from gatetreeColumnCapacity).
import { describe, expect, it } from "bun:test";
import { gatetreeColumnCapacity } from "@/lib/studio/engine/diagram/layout-c/gatetree";
import { treeColumns } from "@/lib/studio/engine/diagram/layout-c/tree-columns";

const kidsOf = (t: Record<string, string[]>) => (id: string) => t[id] ?? [];
const span = (r: ReturnType<typeof treeColumns>, id: string) => r.span.get(id);

// dg_gatetree structure (F11-A 5.6): OR root G0, four AND gates, two leaves each.
const fig223: Record<string, string[]> = {
  G0: ["A1", "A2", "A3", "A4"],
  A1: ["l1", "l2"],
  A2: ["l3", "l4"],
  A3: ["l5", "l6"],
  A4: ["l7", "l8"],
};
// dg_gatetree_small: OR root, two AND gates, one with an OR sub-gate.
const small: Record<string, string[]> = { R: ["A", "B"], A: ["a1", "a2"], B: ["b1", "S"], S: ["s1", "s2"] };

describe("row 65a tree columns: leaf counts", () => {
  it("a single node is one column", () => {
    const r = treeColumns(["x"], kidsOf({}), 3);
    expect([r.cols, r.leaves, r.comb, r.fits]).toEqual([1, 1, false, true]);
    expect(span(r, "x")).toEqual({ first: 0, count: 1, centre: 0.5 });
  });

  it("a parent spans as many columns as it has leaf ends", () => {
    const r = treeColumns(["R"], kidsOf(small), 8);
    expect(r.cols).toBe(5);
    expect(span(r, "R")?.count).toBe(5);
    expect(span(r, "A")).toMatchObject({ first: 0, count: 2 });
    expect(span(r, "B")).toMatchObject({ first: 2, count: 3 });
    expect(span(r, "S")).toMatchObject({ first: 3, count: 2 });
  });

  it("a forest places roots left to right (sld rail branches)", () => {
    const r = treeColumns(["q1", "q2", "q3"], kidsOf({ q1: ["l1"], q2: ["l2", "l3"] }), 4);
    expect(r.cols).toBe(4);
    expect([span(r, "q1")?.first, span(r, "q2")?.first, span(r, "q3")?.first]).toEqual([0, 1, 3]);
  });

  it("a shared child or a cycle stays with its first parent; duplicate roots count once", () => {
    const r = treeColumns(["a", "b", "a"], kidsOf({ a: ["c", "c"], b: ["c", "a"], c: ["a"] }), 4);
    expect(r.cols).toBe(2);
    expect(span(r, "c")).toMatchObject({ first: 0, count: 1 });
    expect(span(r, "b")).toMatchObject({ first: 1, count: 1 });
  });
});

describe("row 65a tree columns: centring", () => {
  it("a parent is centred over its first and last child", () => {
    const r = treeColumns(["R"], kidsOf(small), 8);
    expect(span(r, "A")?.centre).toBe(1);
    expect(span(r, "S")?.centre).toBe(4);
    expect(span(r, "B")?.centre).toBe((2.5 + 4) / 2);
    expect(span(r, "R")?.centre).toBe((1 + 3.25) / 2);
  });

  it("is deterministic", () => {
    const a = treeColumns(["G0"], kidsOf(fig223), 4);
    const b = treeColumns(["G0"], kidsOf(fig223), 4);
    expect([...a.span]).toEqual([...b.span]);
  });
});

describe("row 65a tree columns: comb fallback", () => {
  const LX = 128 / 12; // lattice column, as row139-tiered-capacity.test.ts
  const c128 = gatetreeColumnCapacity(128, LX);
  const c166 = gatetreeColumnCapacity(166, LX);

  it("capacities are 3 at 128 mm and 4 at 166 mm", () => {
    expect([c128, c166]).toEqual([3, 4]);
  });

  it("row mode when the leaves fit: no comb, combed empty", () => {
    const four: Record<string, string[]> = { R: ["A", "B"], A: ["a1", "a2"], B: ["b1", "b2"] };
    const r = treeColumns(["R"], kidsOf(four), c166);
    expect([r.leaves, r.cols, r.comb, r.fits, r.combed]).toEqual([4, 4, false, true, []]);
    expect(span(r, "R")).toEqual({ first: 0, count: 4, centre: 2 });
  });

  it("the comb only stacks parents whose children are all leaves (5-leaf small tree at 166 mm)", () => {
    const r = treeColumns(["R"], kidsOf(small), c166);
    expect([r.leaves, r.cols, r.comb, r.fits, r.combed]).toEqual([5, 3, true, true, ["A", "S"]]);
    expect(span(r, "B")).toMatchObject({ first: 1, count: 2 });
  });

  it("dg_gatetree combs to 4 columns at 166 mm", () => {
    const r = treeColumns(["G0"], kidsOf(fig223), c166);
    expect([r.leaves, r.cols, r.comb, r.fits]).toEqual([8, 4, true, true]);
    expect(r.combed).toEqual(["A1", "A2", "A3", "A4"]);
    expect(span(r, "A3")).toEqual({ first: 2, count: 1, centre: 2.5 });
    expect(span(r, "l6")).toEqual(span(r, "A3"));
    expect(span(r, "G0")).toEqual({ first: 0, count: 4, centre: 2 });
  });

  it("dg_gatetree still exceeds 3 columns at 128 mm: fits is false (caller refuses DATUM-37-sheet)", () => {
    const r = treeColumns(["G0"], kidsOf(fig223), c128);
    expect([r.cols, r.comb, r.fits]).toEqual([4, true, false]);
  });

  it("leaves directly under the root stack in one column", () => {
    const leaves = Array.from({ length: 16 }, (_, i) => `l${i}`);
    const r = treeColumns(["G"], kidsOf({ G: leaves }), c128);
    expect([r.leaves, r.cols, r.fits, r.combed]).toEqual([16, 1, true, ["G"]]);
  });
});
