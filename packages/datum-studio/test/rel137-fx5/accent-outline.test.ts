// Swarm 1.3.7 row FX-5 (decision C75, finding F119-2). The highlighted ("subjek utama") box is drawn as the owner
// standard draws it: a paper box with a `signal` outline heavier than the other nodes, no hatch. The corpus (Gambar 12.3
// and every corpus figure with an accent node) prints `fill="#FCFCFB" stroke="#B45309" stroke-width="0.50"` against
// 0.30 for the other nodes; datum_diagram.py draws `STROKE_ACCENT if n.accent else STROKE_NODE`. The 45 degree hatch
// (from the 1.2.0 vendor import) ran under the label "Switch Inti / redundan". The key sample for that meaning comes
// from one paint (core/key-sample.ts) and the SVG, HTML and DOCX keys follow it.
import { describe, expect, test } from "bun:test";
import { inflateSync } from "node:zlib";
import { useStudioEnv } from "../ported/_env";
import type { StudioDiagramV1 } from "@/lib/studio/contract";
import { buildDiagramSvg } from "@/lib/studio/engine/diagram/build";
import { ACCENT_NODE_STROKE_MM, nodeFill, nodeHatchAngle, nodeOutlineStrokeMm } from "@/lib/studio/engine/diagram/core/svg";
import { keySamplePaint } from "@/lib/studio/engine/diagram/core/key-sample";
import { INTERIOR, STROKE_PRIMARY } from "@/lib/studio/engine/diagram/core/tokens";
import { edgeStrokeWidth } from "@/lib/studio/engine/diagram/core/svg";
import { keySamplePng } from "@/lib/studio/engine/docx/figures/figure";
import { keySampleMarkup } from "@/lib/studio/engine/html/tables/apparatus";
import { diagramApparatusOptions } from "@/lib/studio/services/render/figures";
import { SAMPLES, sampleSpec } from "../rel137-row42/corpus-adapter";

useStudioEnv();

type J = Record<string, any>;
const ID = { release: false, ...diagramApparatusOptions("ID") } as const;

/** Corpus sample `i` (0 = 12.3 riser, 2 = 20.4 plate B2) as a v1 spec at width W, as the row 119 harness builds it. */
function corpus(i: number, W: number): StudioDiagramV1 {
  const s: J = structuredClone(sampleSpec(SAMPLES[i], 166).spec);
  for (const k of ["$schema", "id", "width_mm", "apparatus", "classification", "sources"]) delete s[k];
  return { $schema: "studio.diagram/v1", id: "5.1", classification: "TERBATAS", sources: ["Data rekaan, row FX-5."], ...s, width_mm: W, apparatus: "figure" } as never;
}

const num = (s: string, a: string): number => Number(new RegExp(`${a}="([\\d.]+)"`).exec(s)![1]);

describe("FX-5: the accent node is an outline, never a hatch", () => {
  test("the paint helpers: accent has no fill and no hatch angle, outline 1.6 x primary (the accent connector weight)", () => {
    const accent = { spec: { class: { accent: true } } } as never;
    const both = { spec: { class: { accent: true, secondary: true } } } as never;
    const secondary = { spec: { class: { secondary: true } } } as never;
    expect(nodeHatchAngle(accent)).toBeNull();
    expect(nodeHatchAngle(both)).toBeNull();
    expect(nodeFill(accent)).toBe("none");
    expect(nodeHatchAngle(secondary)).toBe(135);
    expect(ACCENT_NODE_STROKE_MM).toBeCloseTo(edgeStrokeWidth("accent"), 9);
    expect(nodeOutlineStrokeMm(accent)).toBe(ACCENT_NODE_STROKE_MM);
    expect(nodeOutlineStrokeMm(secondary)).toBe(STROKE_PRIMARY);
    // The owner's ratio (0.50 / 0.30) is kept within a tenth.
    expect(Math.abs(ACCENT_NODE_STROKE_MM / STROKE_PRIMARY - 0.5 / 0.3)).toBeLessThan(0.1);
  });

  for (const [i, name, nodeId] of [[0, "12.3", "core"], [2, "20.4", undefined]] as const) {
    test(`corpus ${name} @166: the accent node has a signal outline at the accent weight, no hatch line and no text ground`, () => {
      const r = buildDiagramSvg(corpus(i, 166), ID);
      expect(r.svg).not.toContain('data-hatch="45"');
      expect(r.svg).not.toContain("url(#datum-hatch45)");
      const accentRects = [...r.svg.matchAll(/<(?:rect|path|polygon|ellipse)[^>]*data-node="([^"]+)"[^>]*>/g)].filter((m) => m[0].includes(`stroke="${INTERIOR.signal}"`));
      expect(accentRects).toHaveLength(1);
      if (nodeId) expect(accentRects[0][1]).toBe(nodeId);
      expect(num(accentRects[0][0], "stroke-width")).toBeCloseTo(Number(ACCENT_NODE_STROKE_MM.toFixed(2)), 2);
      expect(accentRects[0][0]).toContain('fill="none"');
      // Every other node outline keeps the primary weight.
      const others = [...r.svg.matchAll(/<(?:rect|path|polygon|ellipse)[^>]*data-mark="node"[^>]*>/g)].map((m) => m[0]).filter((s) => !s.includes(`stroke="${INTERIOR.signal}"`));
      expect(others.length).toBeGreaterThan(3);
      for (const s of others) if (/stroke-width="/.test(s)) expect(num(s, "stroke-width")).toBeCloseTo(STROKE_PRIMARY, 2);
      // No hatch at all in these figures (no secondary node), so no paper text ground either.
      expect(r.svg).not.toContain("data-hatch=");
      expect(r.svg).not.toContain('data-text-ground="1"');
    });
  }

  test("a secondary node keeps its 135 degree hatch and the paper ground behind its text (row 165J unchanged)", () => {
    const spec = corpus(0, 166) as J;
    const n = (spec.nodes as J[]).find((x) => x.id === "ups")!;
    n.class = { ...(n.class ?? {}), secondary: true };
    const r = buildDiagramSvg(spec as never, ID);
    expect(r.svg).toContain('data-hatch="135"');
    expect(r.svg).toContain('data-text-ground="1"');
    expect(r.svg).not.toContain('data-hatch="45"');
  });
});

describe("FX-5: the key sample for the accent meaning is the same outline in SVG, HTML and DOCX", () => {
  test("one paint: signal outline at the accent weight, no hatch; secondary keeps 135", () => {
    const p = keySamplePaint({ kind: "box", style: "accent" })!;
    expect(p).toMatchObject({ kind: "box", strokeToken: "signal", hatchAngle: null });
    expect((p as J).strokeWidthMm).toBe(ACCENT_NODE_STROKE_MM);
    expect(keySamplePaint({ kind: "box", style: "secondary" })).toMatchObject({ hatchAngle: 135, strokeWidthMm: STROKE_PRIMARY });
    expect(keySamplePaint({ kind: "box", style: "external" })).toMatchObject({ hatchAngle: null, strokeWidthMm: STROKE_PRIMARY });
  });

  test("HTML key: the accent sample is one signal rect, no hatch lines", () => {
    const html = keySampleMarkup({ kind: "box", style: "accent" });
    expect(html).not.toContain("data-hatch");
    expect(html).toContain(`stroke="${INTERIOR.signal}"`);
    expect(num(html, "stroke-width")).toBeCloseTo(Number(ACCENT_NODE_STROKE_MM.toFixed(2)), 2);
  });

  test("SVG key in the built figure: the 'subjek utama' sample is a signal rect at the accent weight, no hatch", () => {
    const r = buildDiagramSvg(corpus(0, 166), ID);
    const keyRects = [...r.svg.matchAll(/<rect [^>]*stroke="#B45309"[^>]*\/>/g)].map((m) => m[0]).filter((s) => !s.includes("data-node"));
    expect(keyRects).toHaveLength(1);
    expect(num(keyRects[0], "width")).toBeLessThan(7);
    expect(num(keyRects[0], "stroke-width")).toBeCloseTo(Number(ACCENT_NODE_STROKE_MM.toFixed(2)), 2);
    expect(r.svg).toContain("subjek utama");
  });

  test("DOCX key picture: accent sample has a transparent interior and a signal border; secondary interior has hatch ink", () => {
    const decode = (png: Uint8Array) => {
      const b = Buffer.from(png);
      const width = b.readUInt32BE(16);
      const height = b.readUInt32BE(20);
      const at = b.indexOf("IDAT") + 4;
      const raw = inflateSync(b.subarray(at, at + b.readUInt32BE(at - 8)));
      const px = (x: number, y: number) => raw.subarray(y * (width * 4 + 1) + 1 + x * 4, y * (width * 4 + 1) + 1 + x * 4 + 4);
      return { width, height, px };
    };
    const a = decode(keySamplePng({ kind: "box", style: "accent" }, 600)!);
    // Interior (inside the border) is empty.
    const borderPx = Math.ceil((ACCENT_NODE_STROKE_MM * 600) / 25.4) + 2;
    let inked = 0;
    for (let y = borderPx; y < a.height - borderPx; y++) for (let x = borderPx; x < a.width - borderPx; x++) if (a.px(x, y)[3] !== 0) inked++;
    expect(inked).toBe(0);
    const edge = a.px(Math.floor(a.width / 2), 1);
    expect([edge[0], edge[1], edge[2], edge[3]]).toEqual([0xb4, 0x53, 0x09, 255]);
    const s = decode(keySamplePng({ kind: "box", style: "secondary" }, 600)!);
    let hatch = 0;
    for (let y = borderPx; y < s.height - borderPx; y++) for (let x = borderPx; x < s.width - borderPx; x++) if (s.px(x, y)[3] !== 0) hatch++;
    expect(hatch).toBeGreaterThan(0);
  });
});
