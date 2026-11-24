// Swarm 1.3.7 row 123-C (decision C69; senior findings SR-5 and SR-4). Pure refactor, output byte-identical.
// - SR-5: the key fallback chain (sampled key -> text-only key, C41 -> 1.3.6 key without the default rows, C51/C53/U8)
//   and the band options exist once (core/key-chain.ts) and both build/svg.ts and core/estimate.ts run them, so the
//   build and the estimate take the same step for the same figure (the hand-synced copies caused F102-1, C57).
// - SR-4: the key-sample paint (dash phase, colour tokens, hatch, glyph size) exists once (core/key-sample.ts) and the
//   SVG, HTML and DOCX keys read it.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { useStudioEnv } from "../ported/_env";
import type { StudioDiagramV1 } from "@/lib/studio/contract";
import { DIAGRAM_LAYOUTS } from "@/lib/studio/contract/dispatch";
import { buildDiagramSvg } from "@/lib/studio/engine/diagram/build";
import { DEFAULT_FIGURE_LABEL } from "@/lib/studio/engine/diagram/build/svg";
import {
  BAND_DEFAULT_LABELS,
  BAND_OVERFLOW_CHECK,
  KEY_DEFAULT_ROWS_DROPPED,
  KEY_SAMPLE_TEXT_ONLY,
  sampledKeyEntries,
} from "@/lib/studio/engine/diagram/core/bands";
import { estimate } from "@/lib/studio/engine/diagram/core/estimate";
import type { KeyEntry } from "@/lib/studio/engine/diagram/core/key";
import { keyBandOptions, withKeyFallback } from "@/lib/studio/engine/diagram/core/key-chain";
import { KEY_SAMPLE_H_MM, keySamplePaint } from "@/lib/studio/engine/diagram/core/key-sample";
import { EDGE_KINDS } from "@/lib/studio/engine/diagram/core/tokens";
import { KEY_SAMPLE_HEIGHT_MM, keySamplePng } from "@/lib/studio/engine/docx/figures/figure";
import { keySampleMarkup } from "@/lib/studio/engine/html/tables/apparatus";
import { DiagramOverCapacity } from "@/lib/studio/engine/figure-capacity";
import { diagramApparatusOptions } from "@/lib/studio/services/render/figures";

useStudioEnv();

type J = Record<string, any>;
const V = path.join(import.meta.dir, "../../vendor/src/lib/studio/engine");
const ID = { release: false, ...diagramApparatusOptions("ID") } as const;

/** The C53 shape (row 102, W3F-3/W3F-5): a 10-row graph, data/control edges, no legend; prints only with the 1.3.6 key. */
function c53(cols: number): StudioDiagramV1 {
  const nodes: J[] = [];
  const edges: J[] = [];
  for (let r = 0; r < 10; r++)
    for (let c = 0; c < cols; c++) {
      nodes.push({ id: `r${r}c${c}`, label: `R${r}C${c}`, class: { col: c, row: r } });
      if (r > 0) edges.push({ from: `r${r - 1}c${c}`, to: `r${r}c${c}`, kind: (r + c) % 2 === 0 ? "data" : "control", label: `${r}-${c}` });
    }
  return {
    $schema: "studio.diagram/v1",
    id: "5.1",
    classification: "TERBATAS",
    sources: ["Data rekaan untuk pengujian R123-C."],
    family: "graph",
    title: "Sepuluh baris perangkat.",
    nodes,
    edges,
    width_mm: 166,
    apparatus: "figure",
  } as unknown as StudioDiagramV1;
}

/** A key-band height refusal, as `bandRefusal` (core/bands.ts) throws it. */
const heightRefusal = (): DiagramOverCapacity =>
  new DiagramOverCapacity(`${BAND_OVERFLOW_CHECK}: pita key tidak muat`, {
    checkId: BAND_OVERFLOW_CHECK,
    family: "graph",
    quantity: "tinggi gambar",
    unit: "mm",
    limit: 247,
    measured: 252.41,
    suggestion: "x",
    ...({ band: "key", reason: "height", escape: ["refuse"] } as J),
  });

const step = (k: readonly KeyEntry[] | undefined): string =>
  k === undefined ? "sampled" : k.every((e) => e.sample.kind === "none") ? `text:${k.length}` : `other:${k.length}`;

describe("R123-C SR-5: one key fallback chain for build and estimate", () => {
  for (const cols of [2, 3]) {
    test(`C53 ${cols} columns: build and estimate both fall back to the 1.3.6 key with the same notice`, () => {
      const s = c53(cols);
      const built = buildDiagramSvg(s, ID);
      const est = estimate(s, DIAGRAM_LAYOUTS[s.family], { apparatus: ID });
      const fromBuild = (built.report.geometry ?? []).filter((n: J) => n.checkId === KEY_DEFAULT_ROWS_DROPPED || n.checkId === KEY_SAMPLE_TEXT_ONLY);
      expect(fromBuild).toHaveLength(1);
      expect(fromBuild[0].checkId).toBe(KEY_DEFAULT_ROWS_DROPPED);
      expect(est.notices).toEqual([fromBuild[0] as never]);
    });
  }

  test("the chain steps: sampled, then text-only, then the 1.3.6 key; the last notice is KEY_DEFAULT_ROWS_DROPPED", () => {
    const s = c53(3);
    const all = sampledKeyEntries(s, ID.keyRowText, ID.keyLang);
    const calls: string[] = [];
    const r = withKeyFallback(
      s,
      () => keyBandOptions(s, ID, 247),
      (k) => {
        calls.push(step(k));
        if (calls.length < 3) throw heightRefusal();
        return { k };
      },
      (x, notice) => ({ ...x, notice }),
    ) as J;
    expect(calls).toEqual(["sampled", `text:${all.length}`, `text:${r.k.length}`]);
    expect(r.k.length).toBeLessThan(all.length);
    expect(r.notice.checkId).toBe(KEY_DEFAULT_ROWS_DROPPED);
  });

  test("a text-only key that fits stops the chain with KEY_SAMPLE_TEXT_ONLY; other errors pass through unchanged", () => {
    const s = c53(3);
    const calls: string[] = [];
    const r = withKeyFallback(
      s,
      () => keyBandOptions(s, ID, 247),
      (k) => {
        calls.push(step(k));
        if (calls.length < 2) throw heightRefusal();
        return {};
      },
      (x, notice) => ({ ...x, notice }),
    ) as J;
    expect(calls).toHaveLength(2);
    expect(r.notice.checkId).toBe(KEY_SAMPLE_TEXT_ONLY);
    const other = new Error("not a band refusal");
    let n = 0;
    expect(() =>
      withKeyFallback(
        s,
        () => keyBandOptions(s, ID, 247),
        () => {
          n++;
          throw other;
        },
        (x) => x,
      ),
    ).toThrow(other);
    expect(n).toBe(1);
  });

  test("band options: one builder, the build's default words equal the band defaults", () => {
    expect(DEFAULT_FIGURE_LABEL).toBe(BAND_DEFAULT_LABELS.figure);
    const o = keyBandOptions(c53(2), {}, 247);
    expect(o.figureLabel).toBe(BAND_DEFAULT_LABELS.figure);
    expect(o.noteLabel).toBe(BAND_DEFAULT_LABELS.note);
    expect("keyLabel" in o).toBe(false); // reserveBands then prints BAND_DEFAULT_LABELS.key
    const sources: Array<[string, string]> = [
      ["diagram/build/svg.ts", 'from "../core/key-chain"'],
      ["diagram/core/estimate.ts", 'from "./key-chain"'],
    ];
    for (const [file, from] of sources) {
      const src = readFileSync(path.join(V, file), "utf8");
      expect(src).toContain(from);
      expect(src).toContain("withKeyFallback(");
      expect(src).not.toContain("keyLegacyFallbackEntries(");
      expect(src).not.toContain("keySampleFallbackEntries(");
    }
  });
});

describe("R123-C SR-4: one key-sample paint for SVG, HTML and DOCX", () => {
  test("one sample height, and the three renderers no longer keep their own tables", async () => {
    const apparatus = await import("@/lib/studio/engine/html/tables/apparatus");
    expect(apparatus.KEY_SAMPLE_H_MM).toBe(KEY_SAMPLE_H_MM);
    expect(KEY_SAMPLE_HEIGHT_MM).toBe(KEY_SAMPLE_H_MM);
    for (const f of ["diagram/build/svg.ts", "html/tables/apparatus.ts", "docx/figures/figure.ts"]) {
      const src = readFileSync(path.join(V, f), "utf8");
      expect(src).toContain("keySamplePaint(");
      expect(src).not.toMatch(/\(W - \(period - /);
      expect(src).not.toMatch(/BOX_TOKEN|BOX_HATCH/);
    }
    expect(readFileSync(path.join(V, "html/tables/apparatus.ts"), "utf8")).not.toContain("Shared with the DOCX (row 85) and SVG (row 96) key forms");
  });

  test("the HTML and SVG keys print the paint's dash offset and colour for every connector kind", () => {
    const topo: J = JSON.parse(readFileSync(path.join(import.meta.dir, "../ported/_fixtures/tests/parity/fixtures/diagram/dg_topology.json"), "utf8"));
    // The patterned kinds (row 96's figure: legend [] so the automatic key samples every kind drawn).
    const kinds = ["control", "sync", "alert", "verify"] as const;
    const s = { ...topo, legend: [], apparatus: "figure", edges: topo.edges.map((e: J, i: number) => ({ ...e, kind: kinds[i % kinds.length] })) } as unknown as StudioDiagramV1;
    const svg = buildDiagramSvg(s, ID).svg;
    for (const kind of Object.keys(EDGE_KINDS) as Array<keyof typeof EDGE_KINDS>) {
      const p = keySamplePaint({ kind: "line", edgeKind: kind });
      if (p?.kind !== "line") throw new Error("line paint expected");
      const html = keySampleMarkup({ kind: "line", edgeKind: kind });
      const offsets = [...`${html}${svg}`.matchAll(/stroke-dasharray="([^"]+)" stroke-dashoffset="([^"]+)"/g)].filter((m) => m[1] === p.dash);
      if (p.dash) {
        expect(offsets.length).toBeGreaterThanOrEqual(2); // the HTML sample and the SVG key sample
        expect(svg).toContain(`data-key-sample="${kind}"`);
        for (const m of offsets) expect(Number(m[2])).toBeCloseTo(p.dashOffsetMm, 2);
      }
      // The DOCX picture is painted from the same paint: a drawable line sample gives a PNG.
      expect(keySamplePng({ kind: "line", edgeKind: kind }, 300)).toBeInstanceOf(Uint8Array);
    }
  });
});
