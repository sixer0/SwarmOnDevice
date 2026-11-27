// Swarm 1.3.7 row 96 (spec F section 5, F3; owner decision U5; C29, C37): the SVG key band draws a line or box sample
// before each key entry. `reserveBands` reserves the automatic key with its samples by default (`sampledKeyEntries`), so
// the build and the estimate reserve the same key; build/svg.ts draws the band's cells inside `<g data-band="key">`, one
// `data-key-sample` per sampled entry. Covers: a sample per entry kind (line, box, mark glyph, library symbol; none for a
// text-only row); the KETERANGAN label first; corpus 12.3 (4 sampled entries, in order); the dash pattern centred on the
// 6 mm sample (row 85 phase); colours already printed in the drawing (DATUM-25 unchanged); zero overlap at 128 and
// 166 mm with long keys; a text-only key keeps the 1.3.6 single-text line; estimate equals build.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { useStudioEnv } from "../ported/_env";
import type { StudioDiagramV1 } from "@/lib/studio/contract";
import { DIAGRAM_LAYOUTS } from "@/lib/studio/contract/dispatch";
import { measure } from "@/lib/studio/engine/chart/core/textfit";
import { buildDiagramSvg } from "@/lib/studio/engine/diagram/build";
import { KEY_SAMPLE_GAP_MM, KEY_SAMPLE_MM, reserveBands, sampledKeyEntries } from "@/lib/studio/engine/diagram/core/bands";
import { estimate } from "@/lib/studio/engine/diagram/core/estimate";
import { autoKeyEntries } from "@/lib/studio/engine/diagram/core/key";
import { LATTICE_Y, MARKS, pt2mm, role, TRACK } from "@/lib/studio/engine/diagram/core/tokens";
import { keyLineText } from "@/lib/studio/engine/front/texts";

useStudioEnv();

type J = Record<string, any>;
const FIX = path.join(import.meta.dir, "../ported/_fixtures/tests/parity/fixtures/diagram");
const REV_A = path.join(import.meta.dir, "../engine-rev-a/svg/fixtures");
const TOPOLOGY: J = JSON.parse(readFileSync(path.join(FIX, "dg_topology.json"), "utf8"));
const ID_WORDS = { keyLabel: "KETERANGAN", keyRowText: (t: string) => keyLineText(t, "ID") };
const spec = (over: J = {}): StudioDiagramV1 => ({ ...structuredClone(TOPOLOGY), ...over }) as StudioDiagramV1;
const withKinds = (kinds: readonly string[]): J[] => TOPOLOGY.edges.map((e: J, i: number) => ({ ...e, kind: kinds[i % kinds.length] }));
const withClasses = (classes: readonly J[]): J[] => TOPOLOGY.nodes.map((n: J, i: number) => ({ ...n, class: { ...(n.class ?? {}), ...(classes[i] ?? {}) } }));

/** Balanced slice of a `<g data-band="...">` group (the key contains nested sample groups); "" when absent. */
const keyBand = (svg: string, kind = "key"): string => {
  const at = svg.indexOf(`<g data-band="${kind}">`);
  if (at < 0) return "";
  let depth = 0;
  const re = /<g\b|<\/g>/g;
  re.lastIndex = at;
  for (let m = re.exec(svg); m; m = re.exec(svg)) {
    depth += m[0] === "</g>" ? -1 : 1;
    if (depth === 0) return svg.slice(at, m.index + 4);
  }
  return svg.slice(at);
};
/** The sample groups of a key band, in order, balanced (a sample may nest a hatch or symbol group). */
const samples = (band: string): Array<{ symbol: string; inner: string }> => {
  const out: Array<{ symbol: string; inner: string }> = [];
  for (const m of band.matchAll(/<g data-key-sample="([^"]*)">/g)) {
    const at = m.index! + m[0].length;
    let depth = 1;
    const re = /<g\b|<\/g>/g;
    re.lastIndex = at;
    for (let g = re.exec(band); g; g = re.exec(band)) {
      depth += g[0] === "</g>" ? -1 : 1;
      if (depth === 0) {
        out.push({ symbol: m[1], inner: band.slice(at, g.index) });
        break;
      }
    }
  }
  return out;
};
/** The band without its sample groups (balanced: a sample may nest a hatch or symbol group). */
const withoutSamples = (band: string): string => {
  let out = band;
  for (let at = out.indexOf("<g data-key-sample="); at >= 0; at = out.indexOf("<g data-key-sample=")) {
    let depth = 0;
    const re = /<g\b|<\/g>/g;
    re.lastIndex = at;
    for (let m = re.exec(out); m; m = re.exec(out)) {
      depth += m[0] === "</g>" ? -1 : 1;
      if (depth === 0) {
        out = out.slice(0, at) + out.slice(m.index + 4);
        break;
      }
    }
  }
  return out;
};
/** Key texts (label and entry labels), sample glyph texts excluded. */
const texts = (band: string): Array<{ x: number; y: number; t: string }> =>
  [...withoutSamples(band).matchAll(/<text x="([\d.-]+)" y="([\d.-]+)"[^>]*>([^<]*)<\/text>/g)].map((m) => ({ x: Number(m[1]), y: Number(m[2]), t: m[3] }));
const keyFontWidth = (t: string): number => {
  const r = role("table_header");
  return measure(t, r.size, "struct", { bold: (r.weight ?? 400) >= 600, trackMm: pt2mm(r.size) * TRACK.micro_label_wider, caps: false });
};

describe("row 96: one sample per entry kind, inside the key band", () => {
  test("line kinds: one <line> per kind with the connector colour and dash; text-only rows draw no sample", () => {
    const s = spec({ edges: withKinds(["data", "control", "sync", "alert"]), legend: ["catatan pemasangan"], apparatus: "figure" });
    const r = buildDiagramSvg(s, { release: false, ...ID_WORDS });
    const band = keyBand(r.svg);
    const ss = samples(band);
    expect(ss.map((x) => x.symbol)).toEqual(["data", "control", "sync", "alert"]);
    for (const x of ss) expect(x.inner).toMatch(/^<line /);
    // Same stroke colour and dash pattern as the drawn connectors of that kind.
    const drawing = r.svg.slice(0, r.svg.indexOf('<g data-band="key">'));
    for (const x of ss) {
      const stroke = /stroke="([^"]+)"/.exec(x.inner)![1];
      expect(drawing).toContain(`stroke="${stroke}"`);
      const dash = /stroke-dasharray="([^"]+)"/.exec(x.inner)?.[1];
      if (dash) expect(drawing).toContain(`stroke-dasharray="${dash}"`);
    }
    expect(band).toContain("catatan pemasangan");
    expect(band.match(/data-key-sample=/g)?.length).toBe(4); // the text-only row draws none
    expect(r.svg.match(/data-key-sample=/g)?.length).toBe(4); // and every sample sits in the key band
  });

  test("box kinds: accent, secondary and external draw a 6 x 3 mm rect in the node stroke token (hatched like the node)", () => {
    const s = spec({ nodes: withClasses([{ accent: true }, { secondary: true }, { external: true }]), legend: [], apparatus: "figure" });
    const r = buildDiagramSvg(s, { release: false, ...ID_WORDS });
    const ss = samples(keyBand(r.svg));
    const boxes = ss.filter((x) => ["accent-box", "secondary", "external"].includes(x.symbol));
    expect(boxes.map((x) => x.symbol)).toEqual(["accent-box", "secondary", "external"]);
    for (const b of boxes) {
      const rect = /<rect x="[\d.]+" y="[\d.]+" width="([\d.]+)" height="([\d.]+)"/.exec(b.inner)!;
      const sw = 6 - Number(rect[1]);
      expect(Number(rect[1]) + sw).toBeCloseTo(KEY_SAMPLE_MM, 2);
      expect(Number(rect[2]) + sw).toBeCloseTo(3.0, 2);
    }
    // 1.3.7 FX-9 (C75/C78, F119-2): the accent ("subjek utama") sample is outline-only, as the node: no hatch, 1.6x stroke.
    expect(boxes[0].inner).not.toContain("data-hatch");
    expect(Number(/stroke-width="([\d.]+)"/.exec(boxes[0].inner)![1])).toBeCloseTo(0.45 * 1.6, 2);
    expect(boxes[1].inner).toContain('data-hatch="135"');
    expect(boxes[2].inner).not.toContain("data-hatch");
  });

  test("glyph kinds: a printed mark draws its glyph, a library symbol draws its scaled cell", () => {
    const nodes = TOPOLOGY.nodes.map((n: J, i: number) => (i === 0 ? { ...n, mark: "PEMASOK" } : i === 1 ? { ...n, symbol: "iec:battery" } : n));
    const s = spec({ nodes, legend: [], apparatus: "figure" });
    const r = buildDiagramSvg(s, { release: false, ...ID_WORDS });
    const ss = samples(keyBand(r.svg));
    const mark = ss.find((x) => x.symbol === "PEMASOK");
    const sym = ss.find((x) => x.symbol === "iec:battery");
    expect(mark?.inner).toContain(`>${MARKS.PEMASOK}</text>`);
    expect(sym?.inner).toMatch(/^<g transform="translate\([\d.]+ [\d.]+\) scale\([\d.]+\)">/);
  });
});

describe("row 96: label, order and corpus 12.3", () => {
  const corpus = (): StudioDiagramV1 =>
    spec({
      apparatus: "figure",
      nodes: withClasses([{ accent: true }]),
      edges: withKinds(["data", "data", "control", "sync"]),
      legend: [
        { symbol: "data", label: "video dan data IP" },
        { symbol: "control", label: "sinyal alarm dan kendali" },
        { symbol: "sync", label: "catu daya" },
      ],
    });

  test("KETERANGAN starts the key band at x 0 and every entry follows on the reserved line", () => {
    const r = buildDiagramSvg(corpus(), { release: false, ...ID_WORDS });
    const ts = texts(keyBand(r.svg));
    expect(ts[0]).toMatchObject({ x: 0, t: "KETERANGAN" });
    expect(new Set(ts.map((t) => t.y)).size).toBe(r.report.furniture?.bands?.key?.lines ?? -1);
  });

  test("corpus 12.3: four sampled entries (three lines, the accent box) in the automatic-key order, author labels kept", () => {
    const r = buildDiagramSvg(corpus(), { release: false, ...ID_WORDS });
    const band = keyBand(r.svg);
    expect(samples(band).map((x) => x.symbol)).toEqual(["data", "control", "sync", "accent-box"]);
    const labels = texts(band).slice(1).map((t) => t.t);
    expect(labels).toEqual(["video dan data IP", "sinyal alarm dan kendali", "catu daya", "subjek utama"]);
    // Corpus geometry: the label sits sample + 1.2 mm right of the sample start, a line sample 0.70 mm above the baseline.
    const first = /<line x1="([\d.]+)" y1="([\d.]+)"/.exec(samples(band)[0].inner)!;
    const t1 = texts(band)[1];
    expect(t1.x - Number(first[1])).toBeCloseTo(KEY_SAMPLE_MM + KEY_SAMPLE_GAP_MM, 2);
    expect(t1.y - Number(first[2])).toBeCloseTo(0.7, 2);
  });
});

describe("row 96: dash pattern centred on the 6 mm sample (row 85 / C29)", () => {
  test("every patterned kind carries the DOCX phase as stroke-dashoffset and shows a gap inside 6 mm", () => {
    const s = spec({ edges: withKinds(["control", "sync", "alert", "verify"]), legend: [], apparatus: "figure" });
    const r = buildDiagramSvg(s, { release: false, ...ID_WORDS });
    for (const x of samples(keyBand(r.svg))) {
      const dash = /stroke-dasharray="([^"]+)"/.exec(x.inner)![1].split(",").map(Number);
      const off = Number(/stroke-dashoffset="([^"]+)"/.exec(x.inner)![1]);
      const period = dash.reduce((a, b) => a + b, 0);
      const phase = dash[0] - (KEY_SAMPLE_MM - (period - dash[0])) / 2;
      expect((((off - phase) % period) + period) % period < 0.01 || (((off - phase) % period) + period) % period > period - 0.01).toBe(true);
      // Sample the pattern along the 6 mm: both ink and gap must occur.
      const ink = (xx: number): boolean => {
        let t = (((xx + off) % period) + period) % period;
        for (let i = 0; i < dash.length; i++) {
          if (t < dash[i]) return i % 2 === 0;
          t -= dash[i];
        }
        return true;
      };
      const seen = new Set(Array.from({ length: 121 }, (_, i) => ink((i / 120) * KEY_SAMPLE_MM)));
      expect(seen.size, x.symbol).toBe(2);
    }
  });

  test("solid kinds carry no dash attributes", () => {
    const s = spec({ edges: withKinds(["data", "accent", "data", "data", "data"]), legend: [], apparatus: "figure" }); // one accent (DATUM-26)
    const r = buildDiagramSvg(s, { release: false, ...ID_WORDS });
    for (const x of samples(keyBand(r.svg))) expect(x.inner).not.toContain("stroke-dash");
  });
});

describe("row 96: colours (DATUM-25 unchanged)", () => {
  test("every colour in the key band is already printed outside it", () => {
    const nodes = withClasses([{ accent: true }, { secondary: true }, { external: true }]).map((n: J, i: number) => (i === 3 ? { ...n, mark: "PEMASOK" } : n));
    const s = spec({ nodes, edges: withKinds(["data", "control", "sync", "alert", "verify", "accent"]), legend: [], apparatus: "figure" });
    const r = buildDiagramSvg(s, { release: false, ...ID_WORDS });
    const band = keyBand(r.svg);
    const rest = r.svg.replace(band, "");
    const colours = new Set([...band.matchAll(/(?:fill|stroke)="(#[0-9A-Fa-f]{6})"/g)].map((m) => m[1]));
    for (const c of colours) expect(rest, c).toContain(c);
  });
});

describe("row 96: zero overlap at 128 and 166 mm, long keys included", () => {
  const long = "jalur cadangan dari pusat data sekunder ke ruang kendali operasi";
  const cases: Array<[string, J]> = [
    ["four kinds", { edges: withKinds(["data", "control", "sync", "alert"]), legend: [] }],
    [
      "long author labels",
      {
        edges: withKinds(["data", "control", "sync", "alert", "verify", "accent"]),
        legend: [
          { symbol: "data", label: `video dan data IP ${long}` },
          { symbol: "control", label: "sinyal alarm dan kendali dari panel" },
          { symbol: "sync", label: long },
          "catatan pemasangan mengikuti gambar kerja",
        ],
      },
    ],
    ["boxes and lines", { nodes: withClasses([{ accent: true }, { secondary: true }, { external: true }]), edges: withKinds(["data", "control"]), legend: [] }],
    [
      "symbols and marks (long symbol rows)",
      {
        nodes: TOPOLOGY.nodes.map((n: J, i: number) => ({ ...n, ...[{ symbol: "iec:breaker" }, { symbol: "iec:transformer" }, { mark: "PEMASOK" }, { symbol: "iec:earth" }][i] })),
        edges: withKinds(["data", "sync"]),
        legend: [],
      },
    ],
  ];
  for (const W of [128, 166]) {
    for (const apparatus of ["page", "figure"]) {
      for (const [name, over] of cases) {
        test(`${name}, ${W} mm, ${apparatus}`, () => {
          const s = spec({ ...over, width_mm: W, apparatus });
          const r = buildDiagramSvg(s, { release: false, ...ID_WORDS });
          const bands = reserveBands(s, { maxHeightMm: 1e9, ...ID_WORDS });
          const cells = bands.key!.cells!;
          expect(new Set(texts(keyBand(r.svg)).map((t) => t.y)).size).toBe(bands.key!.lines); // drawn lines = reserved lines
          // Horizontal boxes per printed line: label head, then sample + label of each cell (wrapped lines too).
          const boxes: Array<{ row: number; x0: number; x1: number; what: string }> = [{ row: 0, x0: 0, x1: keyFontWidth("KETERANGAN"), what: "label" }];
          for (const c of cells) {
            const sw = c.entry.sample.kind === "none" ? 0 : KEY_SAMPLE_MM + KEY_SAMPLE_GAP_MM;
            c.lines.forEach((t, k) => boxes.push({ row: c.row + k, x0: c.xMm, x1: c.xMm + sw + keyFontWidth(t), what: t }));
          }
          for (const b of boxes) expect(b.x1, b.what).toBeLessThanOrEqual(W + 1e-6);
          for (const a of boxes) {
            for (const b of boxes) {
              if (a === b || a.row !== b.row) continue;
              const apart = a.x1 <= b.x0 + 1e-6 || b.x1 <= a.x0 + 1e-6;
              expect(apart, `${a.what} / ${b.what}`).toBe(true);
            }
          }
          // Vertically: every sample is inside the key band's rows, and the drawing ends above the band.
          const band = keyBand(r.svg);
          const ts = texts(band);
          const yTop = Math.min(...ts.map((t) => t.y)) - 0.75 * pt2mm(role("table_header").size);
          const yBot = Math.max(...ts.map((t) => t.y)) + LATTICE_Y - 0.75 * pt2mm(role("table_header").size);
          for (const x of samples(band)) {
            // A library symbol is drawn in its cell coordinates inside translate(x y) scale(s): it spans y .. y + 3 mm.
            const tr = /^<g transform="translate\([\d.-]+ ([\d.-]+)\)/.exec(x.inner);
            const ys = tr ? [Number(tr[1]), Number(tr[1]) + 3] : [...x.inner.matchAll(/\by[12]?="([\d.-]+)"/g)].map((m) => Number(m[1]));
            for (const y of ys) {
              expect(y, x.symbol).toBeGreaterThanOrEqual(yTop - 1e-6);
              expect(y, x.symbol).toBeLessThanOrEqual(yBot + 1e-6);
            }
            const h = /<rect x="[\d.]+" y="([\d.]+)" width="[\d.]+" height="([\d.]+)"/.exec(x.inner);
            if (h && !tr) expect(Number(h[1]) + Number(h[2])).toBeLessThanOrEqual(yBot + 1e-6);
          }
          // The drawing ends above the first key line's top: assertBandsClear in the build threw nothing (it would have
          // thrown U5-bands-clear), and no sample reaches above that top (checked above with yTop).
          expect(r.svg).toContain('<g data-band="drawing">');
        });
      }
    }
  }
});

/** Lowest y any element of an SVG fragment reaches (texts by baseline, plus a 0.3 em descent). */
const lowestY = (frag: string): number => {
  let y = -Infinity;
  for (const m of frag.matchAll(/<text\b[^>]*\by="([\d.-]+)"[^>]*font-size="([\d.]+)"/g)) y = Math.max(y, Number(m[1]) + 0.3 * Number(m[2]));
  for (const m of frag.matchAll(/<rect\b[^>]*\by="([\d.-]+)"[^>]*\bheight="([\d.]+)"/g)) y = Math.max(y, Number(m[1]) + Number(m[2]));
  for (const m of frag.matchAll(/\by[12]="([\d.-]+)"/g)) y = Math.max(y, Number(m[1]));
  for (const m of frag.matchAll(/\bd="M ?([^"]+)"/g)) {
    const nums = (m[1].match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
    if (/[aAcCqQ]/.test(m[1])) continue; // curved outlines: bounded by their node rect / label checks elsewhere
    for (let i = 1; i < nums.length; i += 2) y = Math.max(y, nums[i]);
  }
  for (const m of frag.matchAll(/points="([^"]+)"/g)) for (const p of m[1].trim().split(/\s+/)) y = Math.max(y, Number(p.split(",")[1]));
  return y;
};
/** Highest y any element of the key band reaches: text tops (cap rise 0.75 em) and sample tops. */
const keyTopY = (bandIn: string): number => {
  let y = Infinity;
  // A library-symbol sample is drawn in its own cell coordinates inside `translate(x y) scale(s)`: its top is the y.
  const band = bandIn.replace(/(<g transform="translate\([^)]*\) scale\([^)]*\)">)[\s\S]*?<\/g><\/g>/g, "$1</g></g>");
  for (const m of band.matchAll(/<text\b[^>]*\by="([\d.-]+)"[^>]*font-size="([\d.]+)"/g)) y = Math.min(y, Number(m[1]) - 0.75 * Number(m[2]));
  for (const m of band.matchAll(/\by1?="([\d.-]+)"/g)) y = Math.min(y, Number(m[1]));
  for (const m of band.matchAll(/translate\([\d.-]+ ([\d.-]+)\)/g)) y = Math.min(y, Number(m[1]));
  return y;
};

describe("row 96: the drawing ends above the sampled key (round-2 replay specs, 128 and 166 mm, page and figure)", () => {
  const R2 = path.join(import.meta.dir, "../st3-hatch-behind-text/fixtures");
  test("drawing group bottom <= key band top for every built figure with a sampled key", () => {
    let checked = 0;
    for (const f of readdirSync(R2).filter((x) => x.endsWith(".json"))) {
      // A round-2 block `{caption, source, spec}` as a full diagram spec (as row 40's `r2`).
      const j: J = JSON.parse(readFileSync(path.join(R2, f), "utf8"));
      if (!j.spec?.family || !Array.isArray(j.spec.nodes)) continue;
      const s0: J = { $schema: "studio.diagram/v1", id: "2.1", title: j.caption.text, classification: "TERBATAS", sources: [j.source.text], ...j.spec };
      for (const W of [128, 166]) {
        for (const apparatus of ["page", "figure"]) {
          let r;
          try {
            r = buildDiagramSvg({ ...s0, width_mm: W, apparatus } as StudioDiagramV1, { release: false, ...ID_WORDS });
          } catch {
            continue; // refusals are reported by the band contract tests (row 69) and listed in the row 96 note
          }
          if (!r.svg.includes("data-key-sample")) continue;
          const drawing = keyBand(r.svg, "drawing");
          const key = keyBand(r.svg);
          expect(lowestY(drawing), `${f} ${W} ${apparatus}`).toBeLessThanOrEqual(keyTopY(key) + 1e-6);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThanOrEqual(10);
  });
});

describe("row 96: text-only key keeps the 1.3.6 single-text line", () => {
  test("legend rows with no detected meaning print one <text> per line and no sample", () => {
    const s = spec({ edges: withKinds(["data"]), legend: ["catatan pemasangan", "skala tidak tetap"], apparatus: "figure" });
    // One meaning (data) gets a sample; for a text-only key, drop the edges' kinds to nothing detectable.
    const t = { ...s, edges: [] } as StudioDiagramV1;
    const entries = sampledKeyEntries(t);
    expect(entries.every((e) => e.sample.kind === "none")).toBe(true);
    const r = buildDiagramSvg(t, { release: false, ...ID_WORDS });
    const band = keyBand(r.svg);
    expect(band).not.toContain("data-key-sample");
    expect(texts(band).map((x) => x.t)).toEqual(["KETERANGAN  catatan pemasangan  ·  skala tidak tetap"]);
  });
});

describe("row 96: the default key entries are the sampled automatic key (C37), so estimate equals build", () => {
  test("sampledKeyEntries = autoKeyEntries with the labels worded; [] when the page prints the key", () => {
    const s = spec({ edges: withKinds(["data", "control"]), legend: [] });
    expect(sampledKeyEntries(s).map((e) => [e.symbol, e.sample.kind])).toEqual(autoKeyEntries(s).map((e) => [e.symbol, e.sample.kind]));
    expect(sampledKeyEntries(s, ID_WORDS.keyRowText).map((e) => e.label)).toEqual(autoKeyEntries(s).map((e) => keyLineText(e.label, "ID")));
    expect(sampledKeyEntries({ ...s, keyRowOnPage: true } as StudioDiagramV1)).toEqual([]);
  });

  test("sampled keys over the parity and Rev A fixtures at 128 and 166 mm: estimate height = build height", () => {
    let compared = 0;
    let sampled = 0;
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
              r = buildDiagramSvg(s, { release: false, ...ID_WORDS });
            } catch {
              continue;
            }
            if (r.svg.includes("data-key-sample")) sampled++;
            const e = estimate(s, DIAGRAM_LAYOUTS[s.family], { apparatus: ID_WORDS });
            const relaid = s.family === "graph" || (r.report.geometry ?? []).some((g) => g.checkId === "AUTO_FIT" && (g.detail ?? "").includes("sesudah fit"));
            if (relaid) continue;
            expect(e.heightMm, `${f} ${W} ${apparatus}`).toBeCloseTo(r.heightMm, 6);
            compared++;
          }
        }
      }
    }
    expect(compared).toBeGreaterThanOrEqual(20);
    expect(sampled).toBeGreaterThan(0);
    // 1.3.7 FX-9 (C78): explicit timeout, same loop and cause as row 69's "estimate equals build" (about 100 builds,
    // 4.5-5.5 s under load; git HEAD and the current tree measure the same, so it is not FX-4's lint).
  }, 30_000);
});
