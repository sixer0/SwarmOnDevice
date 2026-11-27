// Swarm 1.3.8 row 63 (H138-04 F11-A 4.2, B-19): sequence fragment rows, frame boxes and message numbering.
// Layout only; row 64 draws the frames. Upgrade switches on from spec content only (`fragments`, `number_messages`):
// specs without them keep their layout byte for byte (golden hashes below were taken from the layout before row 63).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { useStudioEnv } from "../ported/_env";
import { DIAGRAM_LAYOUTS } from "@/lib/studio/contract/dispatch";
import { buildDiagramSvgRaw } from "@/lib/studio/engine/diagram/build";
import { estimate } from "@/lib/studio/engine/diagram/core/estimate";
import { Sheet } from "@/lib/studio/engine/diagram/core/sheet";
import { layoutSequence, routeSequenceMessages, type SequenceLayout } from "@/lib/studio/engine/diagram/layout-b";

useStudioEnv();

type J = Record<string, any>;
const T = path.join(import.meta.dir, "..");
const BASE = { $schema: "studio.diagram/v1", id: "2.1", title: "Urutan uji.", classification: "TERBATAS", sources: ["Sumber uji."] };
const full = (spec: J, w: number): J => ({
  ...BASE,
  ...spec,
  id: spec.id || "2.1",
  title: spec.title || BASE.title,
  classification: spec.classification || BASE.classification,
  sources: spec.sources?.length ? spec.sources : BASE.sources,
  width_mm: w,
  apparatus: spec.apparatus ?? "page",
});
const lay = (spec: J, w = 166): SequenceLayout => layoutSequence(structuredClone(full(spec, w)) as any, new Sheet(w) as any);
/** Fixture files wrap the spec as `{ caption, source, spec }` except the parity copy. */
const readSpec = (name: string): J => {
  const raw = JSON.parse(readFileSync(path.join(T, name), "utf8"));
  return raw.family === "sequence" ? raw : raw.spec;
};
const sha = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex").slice(0, 16);
const harness = (k: number, m: number): J => ({
  family: "sequence",
  nodes: Array.from({ length: k }, (_, i) => ({ id: `p${i}`, label: `Peserta ${i + 1}`, class: { col: i } })),
  edges: Array.from({ length: m }, (_, j) => {
    const a = j % (k - 1);
    return j % 2 === 0 ? { from: `p${a}`, to: `p${a + 1}`, kind: "data", label: `m${j}` } : { from: `p${a + 1}`, to: `p${a}`, kind: "control", label: `r${j}` };
  }),
});

/** Shaped like M603 Fig 18.7 p183 within the house limit: loop 2-8 holding alt 3-6 (split at 5), then opt 9-10. */
const NESTED: J = {
  family: "sequence",
  nodes: ["Pengguna", "Gerbang", "Layanan", "Basis data"].map((label, i) => ({ id: `a${i}`, label, class: {} })),
  edges: [
    ["a0", "a1"], ["a1", "a2"], ["a2", "a3"], ["a3", "a2"], ["a2", "a2"], ["a2", "a1"], ["a1", "a2"], ["a2", "a1"], ["a1", "a0"], ["a0", "a1"],
  ].map(([from, to], i) => ({ from, to, kind: "data", label: `m${i + 1}()` })),
  fragments: [
    { op: "loop", first: 2, last: 8, guard: "untuk tiap halaman" },
    { op: "alt", first: 3, last: 6, guard: "data ada", splits: [{ at: 5, guard: "else" }] },
    { op: "opt", first: 9, last: 10, guard: "simpan sesi" },
  ],
};

describe("row 63: no-fragment specs keep their layout (F11-A 4.2 rule 1, 4.4)", () => {
  const GOLDEN: Record<string, string> = {
    "ported/_fixtures/tests/parity/fixtures/diagram/dg_sequence.json@128": "534473d19c27e789",
    "ported/_fixtures/tests/parity/fixtures/diagram/dg_sequence.json@166": "298fee008f54be64",
    "sk1-reference-specs/fixtures/spec_6_rag_sequence.json@128": "0338812d3ba1d269",
    "sk1-reference-specs/fixtures/spec_6_rag_sequence.json@166": "c34da6e5bc44b154",
    "st3-lifeline-message-ends/fixtures/r2_u2_6_sequence.json@128": "1a6cbdae39d766f6",
    "st3-lifeline-message-ends/fixtures/r2_u2_6_sequence.json@166": "022dca0660d7380a",
    "st3-lifeline-message-ends/fixtures/r2_u2_7_sequence.json@128": "41801bac341d1f0f",
    "st3-lifeline-message-ends/fixtures/r2_u2_7_sequence.json@166": "5cbaa719746209cf",
    "st3-lifeline-message-ends/fixtures/r2_u2_8_sequence.json@128": "cb2db86ccec19fc0",
    "st3-lifeline-message-ends/fixtures/r2_u2_8_sequence.json@166": "1dcb586ea102b488",
    "st3-lifeline-message-ends/fixtures/r2_u2_9_sequence.json@128": "2f212679338107af",
    "st3-lifeline-message-ends/fixtures/r2_u2_9_sequence.json@166": "a5cf1ae82f3c632c",
    "st3-lifeline-message-ends/fixtures/r3_p4_18_2_sequence.json@128": "2c7d27a2ed053148",
    "st3-lifeline-message-ends/fixtures/r3_p4_18_2_sequence.json@166": "77b3d020184ab15f",
    "harness_3_4@128": "9ea2a9f429c9fe53",
    "harness_3_4@166": "83cd4452f19f1b4d",
    "harness_5_15@128": "8562d54241be8744",
    "harness_5_15@166": "088901c1af064b60",
    "harness_8_4@166": "bfc9ce7d86e2cbc8",
  };
  for (const [key, want] of Object.entries(GOLDEN)) {
    test(key, () => {
      const [name, w] = key.split("@");
      const m = /^harness_(\d+)_(\d+)$/.exec(name);
      const spec = m ? harness(Number(m[1]), Number(m[2])) : readSpec(name);
      const layout = lay(spec, Number(w));
      expect(sha(layout)).toBe(want);
      expect("messageYs" in layout || "fragmentFrames" in layout).toBe(false);
      // An empty fragments list and number_messages false are the same as absent.
      expect(sha(lay({ ...spec, fragments: [], number_messages: false }, Number(w)))).toBe(want);
    });
  }
});

describe("row 63: fragment rows (F11-A 4.2 rule 2) and estimate (rule 3)", () => {
  const plain = lay({ ...NESTED, fragments: undefined });
  const L = lay(NESTED);
  const { msgY: y0, msgStep: d } = plain;

  test("message rows walk 1..n: headers, split, half-step margins", () => {
    // m1 | loop hdr | m2 | alt hdr | m3 m4 | split | m5 m6 | alt margin | m7 m8 | loop margin | opt hdr | m9 m10 | opt margin
    expect(L.messageYs).toHaveLength(10);
    const rows: number[] = [];
    let r = y0;
    for (let i = 1; i <= 10; i += 1) {
      if (i === 5) r += d; // split of alt
      if (i === 2) r += d; // loop header
      if (i === 3) r += d; // alt header
      if (i === 9) r += d; // opt header
      rows.push(r);
      if (i === 6) r += d / 2; // alt margin
      if (i === 8) r += d / 2; // loop margin
      if (i === 10) r += d / 2; // opt margin
      r += d;
    }
    expect(L.messageYs!.map((v) => +v.toFixed(6))).toEqual(rows.map((v) => +v.toFixed(6)));
    expect(L.msgEnd).toBeCloseTo(rows[9] + d / 2, 9);
    expect(L.heightMm).toBeGreaterThan(plain.heightMm);
    // Messages are drawn on those rows.
    const run = routeSequenceMessages(full(NESTED, 166) as any, L);
    expect(run.paths.map((p) => p.points[0][1])).toEqual(L.messageYs!);
    expect(run.msgEnd).toBe(L.msgEnd);
  });

  test("frames: header row, nesting depth and inset, split line, bottom margin, on the sheet", () => {
    const [loop, alt, opt] = L.fragmentFrames!;
    expect([loop.op, alt.op, opt.op]).toEqual(["loop", "alt", "opt"]);
    expect([loop.depth, alt.depth, opt.depth]).toEqual([0, 1, 0]);
    const ys = L.messageYs!;
    expect(loop.headerY).toBeCloseTo(ys[1] - d, 9);
    expect(alt.headerY).toBeCloseTo(ys[2] - d, 9);
    expect(loop.y).toBeCloseTo(loop.headerY - d / 2, 9);
    expect(alt.splits.map((x) => [x.at, x.guard])).toEqual([[5, "else"]]);
    expect(alt.splits[0].rowY).toBeCloseTo(ys[4] - d, 9);
    expect(alt.splits[0].y).toBeCloseTo(ys[4] - d - d / 2, 9);
    expect(alt.y + alt.h).toBeCloseTo(ys[5] + d / 2, 9);
    expect(loop.y + loop.h).toBeCloseTo(ys[7] + d / 2, 9);
    // Inner inside outer, strictly, on every side.
    expect(alt.x).toBeGreaterThan(loop.x);
    expect(alt.x + alt.w).toBeLessThan(loop.x + loop.w);
    expect(alt.y).toBeGreaterThan(loop.y);
    expect(alt.y + alt.h).toBeLessThan(loop.y + loop.h);
    // Rule 4: lifeline span padded by L.x/2 - 1.5 mm x depth; the self-message fold of m5 counts.
    const xs = L.lifelines.map((l) => l.x);
    const pad0 = L.latticeXMm / 2;
    expect(loop.x).toBeCloseTo(xs[1] - pad0, 9);
    expect(alt.x + alt.w).toBeCloseTo(Math.max(xs[3], xs[2] + L.latticeXMm * 2) + pad0 - 1.5, 9);
    for (const f of L.fragmentFrames!) {
      expect(f.x).toBeGreaterThanOrEqual(0);
      expect(f.x + f.w).toBeLessThanOrEqual(L.widthMm + 1e-9);
      expect(f.y).toBeGreaterThan(Math.max(...Object.values(L.nodes).map((b) => b.y + b.h)));
    }
  });

  test("estimate reads the layout rows: preview height = build height", () => {
    // Eight messages: NESTED (ten messages, three headers, a split) measures 247.65 mm and is refused DATUM-33 by
    // preview and build alike (msgStep 14.29 mm; see the row 63 report for the row 64 fixture).
    const SMALL = { ...NESTED, edges: NESTED.edges.slice(0, 8), fragments: [
      { op: "loop", first: 2, last: 6, guard: "untuk tiap halaman" },
      { op: "alt", first: 3, last: 5, guard: "data ada", splits: [{ at: 4, guard: "else" }] },
      { op: "opt", first: 7, last: 8, guard: "simpan sesi" },
    ] };
    for (const w of [128, 166]) {
      const s = full(SMALL, w);
      const est = estimate(structuredClone(s) as any, DIAGRAM_LAYOUTS.sequence);
      const svg = buildDiagramSvgRaw(structuredClone(s) as any, { release: false, keyLabel: "KUNCI" }).svg;
      const h = Number(/<svg\b[^>]*\bheight="([\d.]+)mm"/.exec(svg)?.[1] ?? /viewBox="0 0 [\d.]+ ([\d.]+)"/.exec(svg)![1]);
      expect(est.heightMm).toBeCloseTo(h, 2);
      const noFrag = estimate(structuredClone(full({ ...SMALL, fragments: undefined }, w)) as any, DIAGRAM_LAYOUTS.sequence);
      expect(est.heightMm).toBeGreaterThan(noFrag.heightMm);
    }
  });

  test("a par fragment needs no guard and equal ranges nest in list order", () => {
    const s = { ...NESTED, fragments: [{ op: "par", first: 3, last: 4 }, { op: "opt", first: 3, last: 4, guard: "g" }] };
    const f = lay(s).fragmentFrames!;
    expect(f.map((x) => x.depth)).toEqual([0, 1]);
    expect("guard" in f[0]).toBe(false);
  });
});

describe("row 63: message numbering (F11-A 4.2 rule 7)", () => {
  const spec = readSpec("sk1-reference-specs/fixtures/spec_6_rag_sequence.json");
  test("number_messages true prints 01..n before each label; geometry unchanged", () => {
    const on = { ...spec, number_messages: true };
    const L = lay(on);
    expect(L).toEqual(lay(spec)); // prefix only, no geometry change
    const labels = routeSequenceMessages(full(on, 166) as any, L).paths.map((p) => p.label);
    const n = spec.edges.length;
    expect(labels).toEqual(spec.edges.map((e: J, i: number) => (e.label ? `${String(i + 1).padStart(2, "0")} ${e.label}` : String(i + 1).padStart(2, "0"))));
    expect(labels[n - 1].startsWith(String(n).padStart(2, "0"))).toBe(true);
    const svg = buildDiagramSvgRaw(structuredClone(full(on, 166)) as any, { release: false, keyLabel: "KUNCI" }).svg;
    expect(svg).toContain(">01 ");
  });
  test("absent or false keeps the labels as written", () => {
    for (const s of [spec, { ...spec, number_messages: false }]) {
      const labels = routeSequenceMessages(full(s, 166) as any, lay(s)).paths.map((p) => p.label);
      expect(labels).toEqual(spec.edges.map((e: J) => e.label));
    }
  });
});

// Row 63b (C29): a frame encloses the label bands of the messages it covers, so dg_sequence_frag_rag at 166 mm (alt over
// two messages between neighbouring lifelines, label "04 8 chunk + sumber" slid off its arrowhead past the frame side)
// renders clean the first time: no AUTO_FIT note. At 128 mm it is clean too since 1.3.9 row 147 (K1-S-H, block below).
describe("row 63b: frames enclose the covered message labels", () => {
  const fix = (name: string): J => JSON.parse(readFileSync(path.join(import.meta.dir, "fixtures", `${name}.json`), "utf8"));
  test("dg_sequence_frag_rag @166: first render clean, each covered label inside its frame", async () => {
    const { buildDiagramSvg } = await import("@/lib/studio/engine/diagram/build");
    const { estTextMm } = await import("@/lib/studio/engine/diagram/core/tokens");
    const s = { ...fix("dg_sequence_frag_rag"), width_mm: 166 };
    const r = buildDiagramSvg(structuredClone(s) as any, { release: true });
    expect((r.report.geometry ?? []).map((g: J) => g.checkId)).not.toContain("AUTO_FIT");
    const L = layoutSequence(structuredClone(s) as any, new Sheet(166) as any);
    const labels = routeSequenceMessages(structuredClone(s) as any, L).paths.map((p) => p.label);
    for (const f of L.fragmentFrames!) {
      for (let i = f.first - 1; i < f.last; i++) {
        const m = new RegExp(`<text x="([\\d.]+)"[^>]*>${labels[i].replace(/[+()]/g, "\\$&")}</text>`).exec(r.svg)!;
        const half = (estTextMm(labels[i], "evidence_rail") + 1.6) / 2;
        expect(Number(m[1]) - half).toBeGreaterThan(f.x);
        expect(Number(m[1]) + half).toBeLessThan(f.x + f.w);
      }
    }
  });
  test("nested fixture keeps its frames and a clean first render at 128 and 166", async () => {
    const { buildDiagramSvg } = await import("@/lib/studio/engine/diagram/build");
    for (const w of [128, 166]) {
      const s = { ...fix("dg_sequence_frag_nested"), width_mm: w };
      expect((buildDiagramSvg(structuredClone(s) as any, { release: true }).report.geometry ?? []).map((g: J) => g.checkId)).not.toContain("AUTO_FIT");
      const L = layoutSequence(structuredClone(s) as any, new Sheet(w) as any);
      const [loop, alt] = L.fragmentFrames!;
      expect(alt.x).toBeGreaterThan(loop.x);
      expect(alt.x + alt.w).toBeLessThan(loop.x + loop.w);
    }
  });
});

// Swarm 1.3.9 row 147 (K1-S-H, 01_specs_carried.md 3.3, A3-A5): at 128 mm a head box is 10.67 mm wide, so "Gerbang API",
// "Layanan RAG", "Vector Store" and "Server Inferensi" overran it on one line in the first render (4 textExceedsNode and
// 3 textOverNode, row 87; C17). The first render of a sequence now wraps such a head label inside its box, as the fit
// pass did, so the build returns the first render with zero defects, with and without `fragments`.
describe("row 147 K1-S-H: sequence head labels wrap in the first render", () => {
  const fix = (name: string): J => JSON.parse(readFileSync(path.join(import.meta.dir, "fixtures", `${name}.json`), "utf8"));
  const MM_PER_PT = 25.4 / 72;
  const variants = (): Array<[string, J]> => {
    const s: J = { ...fix("dg_sequence_frag_rag"), width_mm: 128 };
    const { fragments: _f, ...bare } = s;
    return [["fragments", s], ["no fragments", bare]];
  };
  for (const release of [true, false]) {
    for (const [name, s] of variants()) {
      test(`A3/A4 dg_sequence_frag_rag @128 ${name} (${release ? "release" : "draft"}): no AUTO_FIT, defects [], heads inside boxes`, async () => {
        const { buildDiagramSvg } = await import("@/lib/studio/engine/diagram/build");
        const { lintDiagramGeometry } = await import("@/lib/studio/engine/diagram/fit/lint");
        const { measure } = await import("@/lib/studio/engine/chart/core/textfit");
        const r = buildDiagramSvg(structuredClone(s) as any, { release });
        expect((r.report.geometry ?? []).find((g: J) => g.checkId === "AUTO_FIT")?.detail ?? null).toBeNull();
        expect(lintDiagramGeometry(r.svg).defects).toEqual([]);
        // A4: every head label line lies inside its head box plus 0.3 mm; "Analis" stays one plain line.
        for (const nd of s.nodes as J[]) {
          const rect = new RegExp(`<rect x="([\\d.]+)" y="[\\d.]+" width="([\\d.]+)"[^>]*data-node="${nd.id}"`).exec(r.svg)!;
          expect(rect).not.toBeNull();
          const [bx, bw] = [Number(rect[1]), Number(rect[2])];
          const text = /<text x="([\d.]+)"[^>]*font-size="([\d.]+)" font-weight="(\d+)"[^>]*>(.*?)<\/text>/.exec(r.svg.slice(rect.index))!;
          const lines = text[4].includes("<tspan") ? [...text[4].matchAll(/<tspan[^>]*>([^<]*)<\/tspan>/g)].map((m) => m[1]) : [text[4]];
          expect(lines.join(" ")).toBe(nd.label);
          if (nd.label === "Analis") expect(text[4]).toBe("Analis");
          else expect(lines.length).toBeGreaterThan(1);
          const cx = Number(text[1]);
          for (const ln of lines) {
            const w = measure(ln, Number(text[2]) / MM_PER_PT, "struct", { bold: Number(text[3]) >= 600 });
            expect(cx - w / 2).toBeGreaterThanOrEqual(bx - 0.3);
            expect(cx + w / 2).toBeLessThanOrEqual(bx + bw + 0.3);
          }
        }
      });
    }
  }
  test("A5 dg_sequence_frag_rag @128: each covered message label inside its frame", async () => {
    const { buildDiagramSvg } = await import("@/lib/studio/engine/diagram/build");
    const { estTextMm } = await import("@/lib/studio/engine/diagram/core/tokens");
    const s = { ...fix("dg_sequence_frag_rag"), width_mm: 128 };
    const r = buildDiagramSvg(structuredClone(s) as any, { release: true });
    const L = layoutSequence(structuredClone(s) as any, new Sheet(128) as any);
    const labels = routeSequenceMessages(structuredClone(s) as any, L).paths.map((p) => p.label);
    expect(L.fragmentFrames!.length).toBeGreaterThan(0);
    for (const f of L.fragmentFrames!) {
      for (let i = f.first - 1; i < f.last; i++) {
        const m = new RegExp(`<text x="([\\d.]+)"[^>]*>${labels[i].replace(/[+()]/g, "\\$&")}</text>`).exec(r.svg)!;
        const half = (estTextMm(labels[i], "evidence_rail") + 1.6) / 2;
        expect(Number(m[1]) - half).toBeGreaterThan(f.x);
        expect(Number(m[1]) + half).toBeLessThan(f.x + f.w);
      }
    }
  });
});
