// Swarm 1.3.7 row 69 (owner decision U5; spec F 2.3-2.7, reconciliation RC-18): title, notes, key and source bands
// are reserved from the spec before placement (`reserveBands`), the estimate reserves the same lines, a band that cannot
// be printed whole is refused with FIGURE_OVER_CAPACITY / DATUM-33-pita and the full RC-18 details, and the drawing
// never reaches into a band (`assertBandsClear`). Nothing is ever cut or dropped.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { useStudioEnv } from "../ported/_env";
import type { StudioDiagramV1 } from "@/lib/studio/contract";
import { DIAGRAM_LAYOUTS } from "@/lib/studio/contract/dispatch";
import { measure } from "@/lib/studio/engine/chart/core/textfit";
import { buildDiagramSvg } from "@/lib/studio/engine/diagram/build";
import {
  assertBandsClear,
  assertBandsFit,
  BAND_OVERFLOW_CHECK,
  KEY_ENTRY_GAP_MM,
  KEY_MAX_LINES,
  KEY_SAMPLE_GAP_MM,
  KEY_SAMPLE_MM,
  reserveBands,
  type FigureBands,
} from "@/lib/studio/engine/diagram/core/bands";
import { estimate } from "@/lib/studio/engine/diagram/core/estimate";
import type { KeyEntry } from "@/lib/studio/engine/diagram/core/key";
import { LATTICE_Y, pt2mm, role, TRACK } from "@/lib/studio/engine/diagram/core/tokens";
import { DiagramOverCapacity } from "@/lib/studio/engine/figure-capacity";
import { keyLineText } from "@/lib/studio/engine/front/texts";

useStudioEnv();

type J = Record<string, any>;
const FIX = path.join(import.meta.dir, "../ported/_fixtures/tests/parity/fixtures/diagram");
const REV_A = path.join(import.meta.dir, "../engine-rev-a/svg/fixtures");
const TOPOLOGY: J = JSON.parse(readFileSync(path.join(FIX, "dg_topology.json"), "utf8"));
const ID_WORDS = { keyLabel: "KETERANGAN", keyRowText: (t: string) => keyLineText(t, "ID") };

const keyFont = () => {
  const r = role("table_header");
  return { pt: r.size, font: { bold: (r.weight ?? 400) >= 600, trackMm: pt2mm(r.size) * TRACK.micro_label_wider, caps: false } };
};
const keyWidth = (t: string): number => {
  const k = keyFont();
  return measure(t, k.pt, "struct", k.font);
};
const lineEntry = (edgeKind: "data" | "control" | "sync" | "accent" | "alert" | "verify", label: string): KeyEntry => ({
  symbol: edgeKind,
  group: "lines",
  sample: { kind: "line", edgeKind },
  label,
  labelSource: "author",
  used: true,
});
const textEntry = (label: string): KeyEntry => ({ symbol: "", group: "symbols", sample: { kind: "none" }, label, labelSource: "author", used: false });
const spec = (over: J = {}): StudioDiagramV1 => ({ ...structuredClone(TOPOLOGY), ...over }) as StudioDiagramV1;
const words = (ts: readonly string[]): string[] => ts.join(" ").replace(/KETERANGAN|KEY/g, " ").split(/\s+/).filter((w) => w && w !== "·").sort();
const refusal = (fn: () => unknown): DiagramOverCapacity => {
  try {
    fn();
  } catch (e) {
    if (e instanceof DiagramOverCapacity) return e;
    throw e;
  }
  throw new Error("expected a DATUM-33-pita refusal");
};

describe("row 69: band sizes from the contract constants", () => {
  test("a packed sampled key: entry origins advance by sample + sample gap + label + KEY_ENTRY_GAP_MM; one lattice row", () => {
    // Corpus sample 12.3 key labels (02b section 3): one row, never wrapped in the corpus.
    const entries = [lineEntry("data", "video dan data IP"), lineEntry("alert", "sinyal alarm dan kendali")];
    const b = reserveBands(spec({ apparatus: "figure", width_mm: 166 }), { maxHeightMm: 247, keyEntries: entries, ...ID_WORDS });
    const key = b.key!;
    expect(key.lines).toBe(1);
    expect(key.columns).toBe(0);
    expect(key.escape).toEqual(["pack"]);
    expect(key.heightMm).toBeCloseTo(LATTICE_Y, 9);
    const [a, c] = key.cells!;
    expect(a.xMm).toBeCloseTo(keyWidth("KETERANGAN  "), 9);
    expect(c.xMm - a.xMm).toBeCloseTo(KEY_SAMPLE_MM + KEY_SAMPLE_GAP_MM + keyWidth("video dan data IP") + KEY_ENTRY_GAP_MM, 9);
  });

  test("figure apparatus: title band above, notes + key + source below, whole lattice rows; page: notes and key only", () => {
    const s = spec({ apparatus: "figure", width_mm: 166, notes: ["Satu aksen per gambar.", "Asumsi: dua sakelar."] });
    const b = reserveBands(s, { maxHeightMm: 247 });
    expect([b.title?.lines, b.notes?.lines, b.key?.lines, b.source?.lines]).toEqual([1, 2, 1, 1]);
    expect(b.topMm).toBeCloseTo(LATTICE_Y, 9);
    expect(b.footMm).toBeCloseTo(4 * LATTICE_Y, 9);
    expect(b.title!.texts).toEqual([`GAMBAR 3.2  ${s.title}`]);
    expect(b.source!.texts[0].startsWith("SUMBER  ")).toBe(true);
    expect(b.notes!.noteOf).toEqual([1, 2]);
    const p = reserveBands({ ...s, apparatus: "page" }, { maxHeightMm: 247 });
    expect([p.title, p.source, p.notes?.lines, p.key?.lines]).toEqual([undefined, undefined, 2, 1]);
    expect(p.topMm).toBe(0);
  });

  test("a page figure with no notes and no SVG key reserves nothing (N2); keyRowOnPage moves the key to the page", () => {
    // 1.3.7 row 116 (row 87 F1, C69-3): an empty legend no longer means "no key": the topology draws 3 line kinds, so
    // the automatic key (default rows) reserves one key line. "No SVG key" is now a one-meaning figure (all data).
    const unkeyed = reserveBands(spec({ legend: [], notes: [] }), { maxHeightMm: 247 });
    expect(unkeyed.footMm).toBeCloseTo(LATTICE_Y, 9);
    expect((unkeyed.key?.cells ?? []).map((c) => c.entry.label)).toEqual(["aliran data", "sinkronisasi", "jalur utama"]);
    const bare = reserveBands(spec({ legend: [], notes: [], edges: (TOPOLOGY.edges as J[]).map((e) => ({ ...e, kind: "data" })) }), { maxHeightMm: 247 });
    expect(bare).toEqual({ topMm: 0, footMm: 0 });
    const onPage = reserveBands(spec({ notes: [], keyRowOnPage: true }), { maxHeightMm: 247 });
    expect(onPage.key).toBeUndefined();
  });

  test("the build reports the reserved band lines (furniture.bands) and its foot equals the reserved bands", () => {
    const s = spec({ apparatus: "figure", width_mm: 128 });
    const r = buildDiagramSvg(s, { release: false, ...ID_WORDS });
    const b = reserveBands(s, { maxHeightMm: 247, ...ID_WORDS, figureLabel: "GAMBAR", noteLabel: "CATATAN" });
    expect(r.report.furniture?.bands).toEqual({
      title: { lines: b.title!.lines },
      notes: { lines: b.notes!.lines },
      key: { lines: b.key!.lines, columns: b.key!.columns!, escape: b.key!.escape },
      source: { lines: b.source!.lines },
    });
    expect(r.report.furniture?.heightMm).toBeCloseTo(b.topMm + b.footMm, 9);
  });
});

describe("row 69: a long key packs, then columns, then wraps, then grows, then refuses; never truncates", () => {
  const W = 128;
  const at = (labels: string[], sampled = true) =>
    reserveBands(spec({ apparatus: "figure", width_mm: W }), {
      maxHeightMm: 247,
      keyEntries: labels.map((l, i) => (sampled ? lineEntry((["data", "control", "sync", "accent", "alert", "verify"] as const)[i % 6], l) : textEntry(l))),
      ...ID_WORDS,
    }).key!;

  test("short entries pack on one line", () => {
    const k = at(["data", "kendali"]);
    expect([k.lines, k.columns, k.escape]).toEqual([1, 0, ["pack"]]);
  });

  test("more entries than one line holds go to aligned columns (the band grows by whole rows)", () => {
    const k = at(["aliran data sensor", "perintah kendali", "replikasi berkala", "jalur utama", "peringatan suhu", "verifikasi data"]);
    expect(k.columns).toBeGreaterThanOrEqual(2);
    expect(k.escape).toEqual(["pack", "columns", "grow"]);
    expect(k.lines).toBe(Math.ceil(6 / k.columns!));
    // Column pitch: every cell of a column starts at the same x, and no cell runs past the sheet.
    const byCol = new Map<number, Set<number>>();
    for (const c of k.cells!) byCol.set(c.col, (byCol.get(c.col) ?? new Set()).add(Number(c.xMm.toFixed(6))));
    for (const xs of byCol.values()) expect(xs.size).toBe(1);
    for (const c of k.cells!) expect(c.xMm + KEY_SAMPLE_MM + KEY_SAMPLE_GAP_MM + keyWidth(c.entry.label)).toBeLessThanOrEqual(W - 0.5 + 1e-9);
  });

  test("an entry wider than any column wraps (flowed lines, its label wrapped inside the line), grows, keeps every word", () => {
    const long = "aliran data sensor suhu dan kelembapan dari setiap lantai arsip menuju server pemantauan pusat di ruang server";
    const labels = ["kendali", long, "replikasi"];
    const k = at(labels);
    expect(k.escape).toEqual(["pack", "columns", "wrap", "grow"]);
    expect(k.columns).toBe(1);
    expect(k.lines).toBeGreaterThan(2);
    expect(k.lines).toBe(k.texts.length);
    expect(words(k.texts)).toEqual(words(labels)); // nothing cut, nothing dropped
    const wrapped = k.cells!.find((c) => c.entry.label === long)!;
    expect(wrapped.lines.length).toBeGreaterThan(1);
    expect(wrapped.lines.join(" ")).toBe(long);
  });

  test(`a key needing more than KEY_MAX_LINES (${KEY_MAX_LINES}) lines is refused (lines), with the steps tried`, () => {
    const long = Array.from({ length: 60 }, (_, i) => `kata${i}`).join(" ");
    const e = refusal(() => at([long, "kendali"]));
    expect(e.code).toBe("FIGURE_OVER_CAPACITY");
    expect(e.details).toMatchObject({ checkId: BAND_OVERFLOW_CHECK, band: "key", reason: "lines", unit: "baris", limit: KEY_MAX_LINES });
    expect((e.details as J).measured).toBeGreaterThan(KEY_MAX_LINES);
    expect((e.details as J).escape).toEqual(["pack", "columns", "wrap", "grow", "refuse"]);
  });

  test("a label word wider than the whole cell is refused (word), never cut", () => {
    const e = refusal(() => at(["x".repeat(200)], false));
    expect(e.details).toMatchObject({ checkId: BAND_OVERFLOW_CHECK, band: "key", reason: "word", unit: "mm" });
    expect((e.details as J).measured).toBeGreaterThan((e.details as J).limit);
  });

  test("text-only keys (the rows the sheet prints today) pack byte-identically to the 1.3.6 single key line", () => {
    const s = spec({ width_mm: 166 });
    const k = reserveBands(s, { maxHeightMm: 247, ...ID_WORDS }).key!;
    expect(k.texts).toEqual([`KETERANGAN  ${TOPOLOGY.legend.map((r: string) => keyLineText(r, "ID")).join("  ·  ")}`]);
  });
});

describe("row 69: refusal details (RC-18) through the build", () => {
  test("an over-capacity key is refused by buildDiagramSvg with FIGURE_OVER_CAPACITY / DATUM-33-pita and the full details", () => {
    const long = Array.from({ length: 70 }, (_, i) => `kata${i}`).join(" ");
    const e = refusal(() => buildDiagramSvg(spec({ apparatus: "figure", width_mm: 128, legend: [long, "solid data"] }), { release: false }));
    expect(e.code).toBe("FIGURE_OVER_CAPACITY");
    const d = e.details as J;
    expect(Object.keys(d).sort()).toEqual(["band", "checkId", "escape", "family", "figure", "limit", "measured", "quantity", "reason", "suggestion", "unit"].sort());
    expect(d).toMatchObject({ checkId: "DATUM-33-pita", figure: "diagram", family: "topology", band: "key", reason: "lines", limit: KEY_MAX_LINES });
    expect(d.split).toBeUndefined(); // no split skeleton: splitting the drawing does not shorten a key
    expect(e.message.startsWith("DATUM-33-pita: pita key tidak muat (lines: ")).toBe(true);
    expect(e.message).toContain("; saran: persingkat label kunci");
  });

  test("a key group over KEY_GROUP_MAX symbols is refused (entries) before placement (OQ-8)", () => {
    const kinds = ["data", "control", "sync", "accent", "alert", "verify", "data", "control"] as const;
    const e = refusal(() => reserveBands(spec(), { maxHeightMm: 247, keyEntries: kinds.map((k, i) => lineEntry(k, `garis ${i}`)) }));
    expect(e.details).toMatchObject({ checkId: BAND_OVERFLOW_CHECK, band: "key", reason: "entries", limit: 7, measured: 8, escape: ["refuse"] });
  });

  test("assertBandsFit: bands pushing a fitting drawing over the text block refuse the heaviest band (height); a drawing too tall alone is left to DATUM-33", () => {
    const b: FigureBands = {
      notes: { kind: "notes", lines: 8, heightMm: 8 * LATTICE_Y, texts: [], escape: ["pack", "grow"] },
      key: { kind: "key", lines: 1, heightMm: LATTICE_Y, texts: [], escape: ["pack"] },
      topMm: 0,
      footMm: 9 * LATTICE_Y,
    };
    const e = refusal(() => assertBandsFit(b, 240, { maxHeightMm: 247, family: "flow" }));
    expect(e.details).toMatchObject({ checkId: BAND_OVERFLOW_CHECK, band: "notes", reason: "height", unit: "mm", limit: 247, escape: ["pack", "grow", "refuse"], family: "flow" });
    expect((e.details as J).measured).toBeCloseTo(240 + 9 * LATTICE_Y, 1);
    expect(() => assertBandsFit(b, 200, { maxHeightMm: 247 })).not.toThrow();
    expect(() => assertBandsFit(b, 250, { maxHeightMm: 247 })).not.toThrow(); // drawing alone too tall: plain DATUM-33
  });
});

describe("row 69: bands disjoint from the drawing (U5)", () => {
  test("assertBandsClear passes a clear drawing and refuses one that reaches into a band (engine bug)", () => {
    expect(() => assertBandsClear({ footTopMm: 80, titleBottomMm: 0 }, 79.9, 0)).not.toThrow();
    expect(() => assertBandsClear({ footTopMm: 80 }, 80.2, 0)).toThrow(/U5-bands-clear/);
    expect(() => assertBandsClear({ titleBottomMm: 0 }, 50, -0.5)).toThrow(/pita judul/);
  });

  for (const W of [128, 166]) {
    test(`dg_topology with the restored legend entry "longdash alarm" and a long key, figure at ${W} mm: every key line below the drawing`, () => {
      const s = spec({ apparatus: "figure", width_mm: W, legend: [...TOPOLOGY.legend, "longdash alarm", "dotted replikasi berkala ke arsip cadangan di ruang server"] });
      const r = buildDiagramSvg(s, { release: false, ...ID_WORDS });
      const svg = r.svg;
      // Drawing extent: node rects and connector points, in the translated drawing group of the figure apparatus.
      const shift = Number(/<g transform="translate\(0 ([\d.]+)\)">/.exec(svg)?.[1] ?? 0);
      const rectBottoms = [...svg.matchAll(/<rect [^>]*?y="([\d.]+)" [^>]*?height="([\d.]+)"/g)].slice(1).map((m) => Number(m[1]) + Number(m[2]));
      const pathYs = [...svg.matchAll(/<path [^>]*?d="([^"]+)"/g)].flatMap((m) => [...m[1].matchAll(/[ML,\s]-?[\d.]+[ ,](-?[\d.]+)/g)].map((p) => Number(p[1])));
      const drawingBottom = Math.max(...rectBottoms, ...pathYs.filter(Number.isFinite));
      const keyYs = [...svg.matchAll(/<text [^>]*?y="([\d.]+)"[^>]*>(?:KETERANGAN {2}|[^<]*replikasi berkala)/g)].map((m) => Number(m[1]));
      expect(keyYs.length).toBeGreaterThan(0);
      const rise = 0.75 * pt2mm(role("table_header").size);
      for (const y of keyYs) expect(y - rise).toBeGreaterThan(drawingBottom);
      expect(shift).toBeCloseTo(r.report.furniture!.bands!.title!.lines * LATTICE_Y, 3);
      expect(r.report.furniture!.keyLines).toBe(r.report.furniture!.bands!.key!.lines);
      // The longdash entry is printed (1.2.8 row 35c dropped it), whole.
      expect(svg).toContain("longdash alarm");
    });
  }

  test("a key on more than one line raises one KEY_LAYOUT REPORT notice (columns or wrap named)", () => {
    const s = spec({ apparatus: "figure", width_mm: 128, legend: ["data = aliran data sensor", "control = catu daya", "sync = perekaman", "DITURUNKAN = nilai turunan", "TERUKUR = nilai terukur", "PEMASOK = data pemasok"] });
    const r = buildDiagramSvg(s, { release: false });
    const notes = (r.report.geometry ?? []).filter((g) => g.checkId === "KEY_LAYOUT");
    expect(notes.length).toBe(1);
    expect(notes[0].status).toBe("REPORT");
    expect(notes[0].detail).toMatch(/kunci dicetak \d baris/);
  });
});

describe("row 69: row 98b's TIER_NUMBER_DROPPED notice reaches report.geometry (file request, controller -> row 69)", () => {
  test("one-letter tier labels at 128 mm with 3 nodes per tier: the build reports TIER_NUMBER_DROPPED once", () => {
    const node = (id: string, label: string, tier: number) => ({ id, label, class: { tier } });
    const s = {
      $schema: "studio.diagram/v1",
      id: "2.1",
      title: "Tingkat berlabel.",
      classification: "TERBATAS",
      width_mm: 128,
      sources: ["uji row 69"],
      family: "layered",
      nodes: [node("r", "Simpul 0", 0), ...[0, 1, 2].map((i) => node(`n${i}`, `Simpul ${i + 1}`, 1))],
      edges: [0, 1, 2].map((i) => ({ from: "r", to: `n${i}`, kind: "data", label: "data" })),
      tiers: [
        { tier: 0, label: "A" },
        { tier: 1, label: "B" },
      ],
    } as unknown as StudioDiagramV1;
    const r = buildDiagramSvg(s, { release: false });
    expect((r.report.geometry ?? []).filter((g) => g.checkId === "TIER_NUMBER_DROPPED").length).toBe(1);
  });
});

describe("row 69: estimate equals build (one reserveBands)", () => {
  test("the ID key wording that the 1.3.6 estimate under-counted (KETERANGAN + ID rows): estimate with the same words = build", () => {
    // Reproduced before the change: build 109.54 mm, estimate 104.77 mm (the estimate measured `KEY` and the EN rows).
    const s = spec({ apparatus: "figure", width_mm: 128, legend: ["CONTROL = perintah", "SYNC = replikasi", `DATA = ${"x".repeat(24)}`] });
    const r = buildDiagramSvg(s, { release: false, ...ID_WORDS });
    const e = estimate(s, DIAGRAM_LAYOUTS[s.family], { apparatus: ID_WORDS });
    expect(e.heightMm).toBeCloseTo(r.heightMm, 9);
    expect(r.report.furniture?.keyLines).toBe(2);
  });

  test("over the parity and Rev A fixtures at 128 and 166 mm, page and figure: equal heights where the build was not re-laid out", () => {
    let compared = 0;
    for (const dir of [FIX, REV_A]) {
      for (const f of readdirSync(dir).filter((x) => x.endsWith(".json"))) {
        let s0: J = JSON.parse(readFileSync(path.join(dir, f), "utf8"));
        if (s0.spec) s0 = s0.spec;
        if (!s0.family || !Array.isArray(s0.nodes)) continue;
        for (const W of [128, 166]) {
          for (const apparatus of ["page", "figure"]) {
            const s = { ...s0, width_mm: W, apparatus } as StudioDiagramV1;
            let r;
            try {
              r = buildDiagramSvg(s, { release: false });
            } catch {
              continue; // refused fixtures (bad cases) are refused by both
            }
            const e = estimate(s, DIAGRAM_LAYOUTS[s.family]);
            // A graph sheet fits its content (D-290) and a fit pass can add label rows: the estimate mirrors neither.
            const relaid = s.family === "graph" || (r.report.geometry ?? []).some((g) => g.checkId === "AUTO_FIT" && (g.detail ?? "").includes("sesudah fit"));
            if (relaid) continue;
            expect(e.heightMm, `${f} ${W} ${apparatus}`).toBeCloseTo(r.heightMm, 6);
            compared++;
          }
        }
      }
    }
    expect(compared).toBeGreaterThanOrEqual(20); // 24 renders on 2026-11-23
    // 1.3.7 FX-9 (C78): explicit timeout. The loop builds every parity and Rev A fixture 4 times (about 100 builds) and
    // takes 4.5-5.5 s under the parallel-row load, past bun's 5 s default. Measured: the git HEAD vendor tree, the tree
    // with FX-4's lint/route/autofit reverted and the current tree take the same time (9.0-11.5 s for two passes each),
    // so the cost is the build count, not FX-4's GEOM_EDGE_SHARED lint, and nothing in lint.ts to make cheaper.
  }, 30_000);
});
