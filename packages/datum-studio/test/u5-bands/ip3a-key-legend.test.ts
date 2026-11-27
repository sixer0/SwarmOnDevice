// Swarm 1.3.7 integration pass IP-3a (decisions C27, C29, C38, C41; file_ownership C47): the key/legend follow-ups of
// rows 70, 71, 84, 85, 86, 87 and 96.
// - C38: an authored legacy legend row names a line meaning by its line-pattern words too (ID garis utuh/penuh,
//   putus(-putus), titik(-titik); EN solid, dashed, dotted; ...), so the default label is not printed beside it.
// - C41: when the sampled key makes a figure refuse (DATUM-33-pita) where the text key fits, the figure prints the
//   text-only key with the notice KEY_SAMPLE_TEXT_ONLY, in build and estimate alike; DATUM-33-pita stays when even the
//   text key does not fit.
// - C38/C87-2: render/figures.ts and compose/blocks.ts set `keyEntries` through `blockKeyEntries` with the authored
//   keyRow and the document language; EN documents get KEY and the EN default labels.
// - C29: the HTML key sample centres its dash pattern on the 6 mm sample, as DOCX and SVG.
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { useStudioEnv } from "../ported/_env";
import type { StudioDiagramV1 } from "@/lib/studio/contract";
import { DIAGRAM_LAYOUTS } from "@/lib/studio/contract/dispatch";
import { buildDiagramSvg, buildDiagramSvgRaw } from "@/lib/studio/engine/diagram/build";
import { BAND_OVERFLOW_CHECK, KEY_SAMPLE_TEXT_ONLY, keySampleFallbackEntries, reserveBands, sampledKeyEntries } from "@/lib/studio/engine/diagram/core/bands";
import { estimate } from "@/lib/studio/engine/diagram/core/estimate";
import { autoKeyEntries, DEFAULT_KEY_LABEL } from "@/lib/studio/engine/diagram/core/key";
import { blockKeyEntries } from "@/lib/studio/engine/diagram/core/sheet";
import { withDiagramFit } from "@/lib/studio/engine/diagram/fit/state";
import { DiagramOverCapacity } from "@/lib/studio/engine/figure-capacity";
import { keyLineText } from "@/lib/studio/engine/front/texts";
import { keySampleMarkup } from "@/lib/studio/engine/html/tables/apparatus";
import { glyphSet, mapBlock } from "@/lib/studio/services/compose";
import { diagramApparatusOptions, diagramSpecForBlock } from "@/lib/studio/services/render/figures";

useStudioEnv();

type J = Record<string, any>;
const PKG = path.join(import.meta.dir, "../..");
const R2 = path.join(PKG, "test/st3-round2-replay/fixtures");
const TOPOLOGY: J = JSON.parse(readFileSync(path.join(PKG, "test/ported/_fixtures/tests/parity/fixtures/diagram/dg_topology.json"), "utf8"));
const ID_WORDS = { keyLabel: "KETERANGAN", keyRowText: (t: string) => keyLineText(t, "ID") };
const spec = (over: J = {}): StudioDiagramV1 => ({ ...structuredClone(TOPOLOGY), ...over }) as StudioDiagramV1;
const withKinds = (kinds: readonly string[]): J[] => TOPOLOGY.edges.map((e: J, i: number) => ({ ...e, kind: kinds[i % kinds.length] }));
const withClasses = (classes: readonly J[]): J[] => TOPOLOGY.nodes.map((n: J, i: number) => ({ ...n, class: { ...(n.class ?? {}), ...(classes[i] ?? {}) } }));

/** A round-2 block as a full figure spec (row 41's reading of the replay files). */
function r2(name: string, width: number): StudioDiagramV1 {
  const raw = (JSON.parse(readFileSync(path.join(R2, `${name}.json`), "utf8")) as J);
  const b = raw.diagram ?? raw;
  const text = (v: any): string => (typeof v === "string" ? v : v.text);
  return { $schema: "studio.diagram/v1", id: "2.1", title: text(b.caption), classification: "TERBATAS", width_mm: width, sources: [text(b.source)], ...structuredClone(b.spec), apparatus: "figure" } as StudioDiagramV1;
}
const MODES = ["auto", "fit"] as const;
const build = (s: StudioDiagramV1, mode: (typeof MODES)[number], words: J = {}) =>
  mode === "auto" ? buildDiagramSvg(s, { release: false, ...words }) : withDiagramFit({ notes: [] } as any, () => buildDiagramSvgRaw(s, { release: false, ...words }));
const est = (s: StudioDiagramV1, mode: (typeof MODES)[number], words: J = {}) => {
  const run = () => estimate(s, DIAGRAM_LAYOUTS[s.family], { apparatus: words });
  return mode === "auto" ? run() : withDiagramFit({ notes: [] } as any, run);
};
const geometryIds = (r: { report: { geometry?: Array<{ checkId: string }> } }): string[] => (r.report.geometry ?? []).map((g) => g.checkId);
const sampleCount = (svg: string): number => (svg.match(/data-key-sample=/g) ?? []).length;

describe("IP-3a C38: line-pattern words name a line meaning in an authored legend row", () => {
  test('"garis utuh: video" on a figure with data edges gives one entry, not the default beside it', () => {
    const s = spec({ edges: withKinds(["data", "control"]), legend: ["garis utuh: video"] });
    const e = autoKeyEntries(s);
    expect(e.map((x) => [x.symbol, x.label])).toEqual([
      ["data", "garis utuh: video"],
      ["control", "kendali"],
    ]);
    expect(e.filter((x) => x.label.includes("video")).length).toBe(1);
  });

  test("ID and EN pattern words: utuh/penuh/solid -> data, putus/dashed -> control, titik/dotted -> sync", () => {
    const kinds = ["data", "control", "sync"];
    for (const legend of [
      ["garis penuh: video", "garis putus-putus: kendali", "garis titik-titik: arsip"],
      ["garis utuh: video", "garis putus: kendali", "garis titik: arsip"],
      ["solid video", "dashed validation", "dotted archive"],
    ]) {
      const e = autoKeyEntries(spec({ edges: withKinds(kinds), legend }));
      expect(e.map((x) => x.symbol)).toEqual(kinds);
      expect(e.map((x) => x.label)).toEqual(legend);
      expect(e.every((x) => x.labelSource === "author")).toBe(true);
    }
  });

  test("the longest pattern word wins: 'putus panjang' is alert, 'penuh tebal' is accent, 'dash-dot' is verify", () => {
    const e = autoKeyEntries(spec({ edges: withKinds(["data", "control", "accent", "alert", "verify"]), legend: ["garis putus panjang: alarm", "garis penuh tebal: jalur WAN", "dash-dot jejak"] }));
    const by = Object.fromEntries(e.map((x) => [x.symbol, x.label]));
    expect(by.alert).toBe("garis putus panjang: alarm");
    expect(by.accent).toBe("garis penuh tebal: jalur WAN");
    expect(by.verify).toBe("dash-dot jejak");
    expect(by.data).toBe("aliran data");
    expect(by.control).toBe("kendali");
    expect(e.length).toBe(5);
  });

  test("the kind id word still wins over a pattern word; a pattern word for an unused kind stays a text row", () => {
    const e = autoKeyEntries(spec({ edges: withKinds(["data", "control"]), legend: ["control = garis utuh di gambar lama", "garis titik: arsip"] }));
    expect(e.map((x) => [x.symbol, x.label])).toEqual([
      ["data", "aliran data"],
      ["control", "control = garis utuh di gambar lama"],
      ["", "garis titik: arsip"],
    ]);
  });

  test("round-2 r2_u1_1: its three prose rows label data, control and accent (3 entries, as 1.3.6 printed 3 rows)", () => {
    const e = autoKeyEntries(r2("r2_u1_1", 128));
    expect(e.map((x) => [x.symbol, x.label])).toEqual([
      ["data", "garis utuh: video"],
      ["control", "garis putus: kontrol"],
      ["accent", "aksen amber: jalur yang disebut caption"],
    ]);
  });
});

describe("IP-3a C41: text-only key fallback when the sampled key does not fit", () => {
  // 1.3.6 key line counts measured with tools/release_1_3_6 `keyLineTexts` (figure apparatus): r2_u1_1 1 line at 128 and
  // 166 mm (KEY and KETERANGAN); r2_u2_1 3 lines (KEY) / 4 lines (KETERANGAN, ID wording) at 128 mm, 3 at 166 mm.
  test("r2_u1_1 renders at 128 mm on both build paths, ID and EN words, with its 1.3.6 key line count (1)", () => {
    for (const mode of MODES) for (const words of [{}, ID_WORDS]) {
      const r = build(r2("r2_u1_1", 128), mode, words);
      expect(r.report.furniture?.bands?.key?.lines).toBe(1);
      expect(geometryIds(r)).toContain(KEY_SAMPLE_TEXT_ONLY);
      expect(sampleCount(r.svg)).toBe(0);
      expect(r.heightMm).toBeLessThanOrEqual(247 + 1e-6);
    }
  });

  test("r2_u1_1 at 166 mm keeps the sampled key (1 line, 3 samples, no notice)", () => {
    const r = build(r2("r2_u1_1", 166), "auto", ID_WORDS);
    expect(r.report.furniture?.bands?.key?.lines).toBe(1);
    expect(sampleCount(r.svg)).toBe(3);
    expect(geometryIds(r)).not.toContain(KEY_SAMPLE_TEXT_ONLY);
  });

  test("r2_u2_1 renders at 128 mm (text-only key, notice) and estimate == build there, both with the notice", () => {
    for (const mode of MODES) for (const words of [{}, ID_WORDS]) {
      const s = r2("r2_u2_1", 128);
      const r = build(s, mode, words);
      expect(geometryIds(r)).toContain(KEY_SAMPLE_TEXT_ONLY);
      expect(sampleCount(r.svg)).toBe(0);
      const e = est(s, mode, words);
      expect(e.heightMm).toBeCloseTo(r.heightMm, 6);
      expect(e.notices?.map((n) => n.checkId)).toEqual([KEY_SAMPLE_TEXT_ONLY]);
    }
  });

  // Open (needs-review, see rows/ip_3a.md): r2_u2_1 prints 11 key entries in 1.3.7 (3 automatic defaults aliran data,
  // verifikasi, subjek utama that its prose rows do not name by kind id or pattern word, plus 4 symbol and 4 text rows)
  // against 8 rows in 1.3.6, so its key is 4 lines (KEY) / 5 (KETERANGAN) at 128 mm and 4 at 166 mm, one more than 1.3.6.
  test.todo("r2_u2_1 keeps its 1.3.6 key line count (3 KEY / 4 KETERANGAN at 128 mm; 3 at 166 mm) - controller decision", () => {});

  test("the fallback entries are the sampled entries text-only; none for a fixed key, a group cap or a non-band refusal", () => {
    const s = r2("r2_u2_1", 128);
    const o = { maxHeightMm: 247, apparatus: "figure" as const };
    const height = new DiagramOverCapacity("x", { checkId: BAND_OVERFLOW_CHECK, family: "layered", band: "key", reason: "height", quantity: "q", unit: "mm", limit: 247, measured: 248, escape: ["refuse"], suggestion: "s" } as any);
    const t = keySampleFallbackEntries(s, o, height)!;
    expect(t.map((x) => x.label)).toEqual(sampledKeyEntries(s).map((x) => x.label));
    expect(t.every((x) => x.sample.kind === "none")).toBe(true);
    expect(keySampleFallbackEntries(s, { ...o, keyEntries: t }, height)).toBeUndefined();
    const entries = new DiagramOverCapacity("x", { checkId: BAND_OVERFLOW_CHECK, family: "layered", band: "key", reason: "entries", quantity: "q", unit: "entri", limit: 7, measured: 8, escape: ["refuse"], suggestion: "s" } as any);
    expect(keySampleFallbackEntries(s, o, entries)).toBeUndefined();
    const plain = new DiagramOverCapacity("x", { checkId: "DATUM-33", family: "layered", quantity: "q", unit: "mm", limit: 247, measured: 260, suggestion: "s" } as any);
    expect(keySampleFallbackEntries(s, o, plain)).toBeUndefined();
    expect(keySampleFallbackEntries(s, o, new Error("x"))).toBeUndefined();
  });

  test("DATUM-33-pita stays when even the text key does not fit (key over 6 lines at 128 mm)", () => {
    const legend = Array.from({ length: 40 }, (_, i) => `baris kunci panjang nomor ${i + 1} untuk uji pita`);
    const s = spec({ apparatus: "figure", width_mm: 128, edges: withKinds(["data", "control"]), legend });
    let err: unknown;
    try {
      withDiagramFit({ notes: [] } as any, () => buildDiagramSvgRaw(s, { release: false }));
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(DiagramOverCapacity);
    expect((err as DiagramOverCapacity).details.checkId).toBe(BAND_OVERFLOW_CHECK);
    expect(() => withDiagramFit({ notes: [] } as any, () => reserveBands(s, { maxHeightMm: 247, keyEntries: sampledKeyEntries(s).map((e) => ({ ...e, sample: { kind: "none" as const } })) }))).toThrow(BAND_OVERFLOW_CHECK);
  });

  test("corpus 12.3 still shows 4 sampled entries at 166 mm, no fallback notice", () => {
    const s = spec({
      apparatus: "figure",
      nodes: withClasses([{ accent: true }]),
      edges: withKinds(["data", "data", "control", "sync"]),
      legend: [
        { symbol: "data", label: "video dan data IP" },
        { symbol: "control", label: "sinyal alarm dan kendali" },
        { symbol: "sync", label: "catu daya" },
      ],
    });
    const r = buildDiagramSvg(s, { release: false, ...ID_WORDS });
    expect(sampleCount(r.svg)).toBe(4);
    expect(geometryIds(r)).not.toContain(KEY_SAMPLE_TEXT_ONLY);
    expect(est(s, "auto", ID_WORDS).heightMm).toBeCloseTo(r.heightMm, 6);
  });
});

describe("IP-3a C38/C27: keyEntries on document blocks via blockKeyEntries, in the document language", () => {
  const art = (): StudioDiagramV1 => spec({ edges: withKinds(["data", "control"]), legend: [] });

  test("EN apparatus options carry keyLang EN: the SVG prints KEY and the EN default labels", () => {
    const o = diagramApparatusOptions("EN");
    expect(o.keyLabel).toBe("KEY");
    expect(o.keyLang).toBe("EN");
    expect(diagramApparatusOptions("ID").keyLang).toBeUndefined();
    const svg = buildDiagramSvg(spec({ apparatus: "figure", edges: withKinds(["data", "control"]), legend: [] }), { release: false, ...o }).svg;
    expect(svg).toContain(">KEY<");
    expect(svg).toContain(`>${DEFAULT_KEY_LABEL.EN.data}<`);
    expect(svg).not.toContain(DEFAULT_KEY_LABEL.ID.data);
  });

  test("artefact reference without an authored keyRow: keyEntries with EN labels in an EN document", () => {
    const content: J = { spec: { artifactId: "art-1" } };
    diagramSpecForBlock(art(), content, "EN");
    expect(content.keyEntries.map((e: J) => e.label)).toEqual([DEFAULT_KEY_LABEL.EN.data, DEFAULT_KEY_LABEL.EN.control]);
    const id: J = { spec: { artifactId: "art-1" } };
    diagramSpecForBlock(art(), id);
    expect(id.keyEntries.map((e: J) => e.label)).toEqual([DEFAULT_KEY_LABEL.ID.data, DEFAULT_KEY_LABEL.ID.control]);
  });

  test("C87-1 kept: an authored keyRow over only default line rows stays the key and gets no default-label samples", () => {
    const content: J = { spec: { artifactId: "art-1" }, keyRow: { text: "garis utuh = video, garis putus = kendali" } };
    diagramSpecForBlock(art(), content, "EN");
    expect(content.keyEntries).toBeUndefined();
    expect(blockKeyEntries(art(), { authored: "garis utuh = video, garis putus = kendali" })).toEqual([]);
  });

  test("compose: an inline diagram block carries keyEntries; ctx.lang EN gives EN labels, absent gives ID", () => {
    const CASE04: J = JSON.parse(readFileSync(path.join(PKG, "test/engine-rev-a/row165c/fixtures/row165c_case04_block.json"), "utf8"));
    const block = (): J => ({ ...structuredClone(CASE04), spec: { ...structuredClone(CASE04.spec), legend: [] } });
    const ctx = { glyphs: glyphSet(undefined), params: {}, classification: "TERBATAS", artifactLabel: "Gambar 4.1" };
    const en = mapBlock(block() as any, "fig-1", { ...ctx, lang: "EN" }) as J;
    const id = mapBlock(block() as any, "fig-1", ctx) as J;
    // the fixture also has an accent node and a PEMASOK mark: line entries first, then the box, then the mark
    const symbols = ["data", "control", "sync", "accent-box"];
    expect(en.keyEntries.map((e: J) => e.symbol)).toEqual([...symbols, "PEMASOK"]);
    expect(en.keyEntries.slice(0, 4).map((e: J) => e.label)).toEqual(symbols.map((k) => DEFAULT_KEY_LABEL.EN[k]));
    expect(id.keyEntries.slice(0, 4).map((e: J) => e.label)).toEqual(symbols.map((k) => DEFAULT_KEY_LABEL.ID[k]));
    expect(en.keyEntries.every((e: J) => Object.keys(e).sort().join() === "label,sample,symbol")).toBe(true);
  });

  test("compose: an authored keyRow kept by C87-1 gets no keyEntries", () => {
    const CASE04: J = JSON.parse(readFileSync(path.join(PKG, "test/engine-rev-a/row165c/fixtures/row165c_case04_block.json"), "utf8"));
    const b: J = { ...structuredClone(CASE04), spec: { ...structuredClone(CASE04.spec), legend: [], nodes: CASE04.spec.nodes.map((n: J) => ({ ...n, mark: undefined })) }, keyRow: { text: "garis utuh = sensor" } };
    const out = mapBlock(b as any, "fig-1", { glyphs: glyphSet(undefined), params: {}, classification: "TERBATAS", artifactLabel: "Gambar 4.1", lang: "EN" }) as J;
    expect(out.keyEntries).toBeUndefined();
  });
});

describe("IP-3a C29: HTML key sample dash centred on the 6 mm sample", () => {
  test("patterned kinds carry stroke-dashoffset = the DOCX/SVG phase; solid kinds carry none", () => {
    for (const kind of ["control", "sync", "alert", "verify"] as const) {
      const m = keySampleMarkup({ kind: "line", edgeKind: kind });
      const dash = /stroke-dasharray="([^"]+)"/.exec(m)![1].split(",").map(Number);
      const period = dash.reduce((a, b) => a + b, 0);
      const phase = (((dash[0] - (6 - (period - dash[0])) / 2) % period) + period) % period;
      expect(Number(/stroke-dashoffset="([^"]+)"/.exec(m)![1])).toBeCloseTo(phase, 2);
    }
    for (const kind of ["data", "accent"] as const) expect(keySampleMarkup({ kind: "line", edgeKind: kind })).not.toContain("stroke-dash");
  });
});
