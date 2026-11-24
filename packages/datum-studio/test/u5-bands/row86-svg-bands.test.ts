// Swarm 1.3.7 row 86 (owner decision U5; spec F 2.3 step 6, 2.8 and 14.2 SVG cell): the SVG draws the title, notes,
// key and source inside their reserved bands as `<g data-band>` groups, next to `<g data-band="drawing">`. Every band
// child sits inside its band's reserved lattice rows, no band box meets the drawing box, a long key wraps / grows or is
// refused (never truncated), a page figure without bands keeps its bytes, and validateSpec's DATUM-40 / DATUM-41
// REPORT entries travel as notices in `report.geometry` (C28).
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { useStudioEnv } from "../ported/_env";
import type { StudioDiagramV1 } from "@/lib/studio/contract";
import { measure } from "@/lib/studio/engine/chart/core/textfit";
import { buildDiagramSvg } from "@/lib/studio/engine/diagram/build";
import { BAND_OVERFLOW_CHECK } from "@/lib/studio/engine/diagram/core/bands";
import { LATTICE_Y, pt2mm } from "@/lib/studio/engine/diagram/core/tokens";
import { DiagramOverCapacity } from "@/lib/studio/engine/figure-capacity";

useStudioEnv();

type J = Record<string, any>;
type Box = [number, number, number, number]; // x0, y0, x1, y1
const FIX = path.join(import.meta.dir, "../ported/_fixtures/tests/parity/fixtures/diagram");
const TOPOLOGY: J = JSON.parse(readFileSync(path.join(FIX, "dg_topology.json"), "utf8"));
const spec = (over: J = {}): StudioDiagramV1 => ({ ...structuredClone(TOPOLOGY), ...over }) as StudioDiagramV1;
const LONG_NOTE =
  "Semua jalur cadangan diuji setiap bulan oleh petugas jaga dan hasilnya dicatat di buku log ruang server; jalur yang gagal uji dua kali berturut-turut diganti sebelum akhir pekan berikutnya.";
// Seven text rows of 26-28 characters (spec F 14.1 K-L labels): more than one key line at both widths.
const LONG_ROWS = [
  "jalur data video kamera IP",
  "kendali PTZ dari ruang jaga",
  "replikasi harian ke arsip",
  "alarm suhu dan kelembapan",
  "jalur utama ke server pusat",
  "perangkat milik pihak ketiga",
  "titik ukur terkalibrasi BMKG",
];

// ------------------------------------------------------------------ a small SVG geometry reader (pure TS)
interface Item {
  tag: string;
  band: string | null; // innermost data-band group, null = outside every band group
  box: Box;
  baselines: number[]; // text only
  text: string;
}

const attrs = (s: string): Record<string, string> => Object.fromEntries([...s.matchAll(/([\w:-]+)="([^"]*)"/g)].map((m) => [m[1], m[2]]));
const num = (v: string | undefined): number => Number(v ?? 0);

function pathBox(d: string): Box {
  // Absolute and relative M/L/H/V/C/Q/A/Z; an arc's bulge is covered by its radii (conservative).
  const toks = d.match(/[a-zA-Z]|-?\d*\.?\d+(?:e-?\d+)?/g) ?? [];
  let i = 0;
  let cmd = "M";
  let x = 0;
  let y = 0;
  const xs: number[] = [];
  const ys: number[] = [];
  const n = (): number => Number(toks[i++]);
  const push = (px: number, py: number): void => {
    xs.push(px);
    ys.push(py);
  };
  while (i < toks.length) {
    if (/[a-zA-Z]/.test(toks[i])) cmd = toks[i++];
    const rel = cmd === cmd.toLowerCase();
    switch (cmd.toUpperCase()) {
      case "M":
      case "L": {
        const a = n();
        const b = n();
        x = rel ? x + a : a;
        y = rel ? y + b : b;
        push(x, y);
        break;
      }
      case "H":
        x = rel ? x + n() : n();
        push(x, y);
        break;
      case "V":
        y = rel ? y + n() : n();
        push(x, y);
        break;
      case "C":
      case "Q": {
        const k = cmd.toUpperCase() === "C" ? 3 : 2;
        for (let j = 0; j < k; j++) {
          const a = n();
          const b = n();
          push(rel ? x + a : a, rel ? y + b : b);
          if (j === k - 1) {
            x = rel ? x + a : a;
            y = rel ? y + b : b;
          }
        }
        break;
      }
      case "A": {
        const rx = n();
        const ry = n();
        i += 3;
        const a = n();
        const b = n();
        const x1 = rel ? x + a : a;
        const y1 = rel ? y + b : b;
        push(Math.min(x, x1) - 0, Math.min(y, y1) - ry);
        push(Math.max(x, x1) + 0, Math.max(y, y1) + ry);
        void rx;
        x = x1;
        y = y1;
        break;
      }
      case "Z":
        break;
      default:
        i++;
    }
  }
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

function textItem(a: Record<string, string>, inner: string, dx: number, dy: number): Omit<Item, "band" | "tag"> {
  const size = num(a["font-size"]);
  const pt = size / pt2mm(1);
  const bold = num(a["font-weight"] ?? "400") >= 600;
  const face = /mono/i.test(a["font-family"] ?? "") ? "data" : "struct";
  const trackMm = num(a["letter-spacing"]);
  const spans = [...inner.matchAll(/<tspan\b([^>]*)>([\s\S]*?)<\/tspan>/g)];
  const x = num(a.x) + dx;
  let y = num(a.y) + dy;
  const lines: Array<{ y: number; t: string }> = [];
  if (spans.length && spans.some((s) => /\bdy=/.test(s[1]))) {
    for (const s of spans) {
      y += num(attrs(s[1]).dy);
      lines.push({ y, t: s[2].replace(/<[^>]+>/g, "") });
    }
  } else lines.push({ y, t: inner.replace(/<[^>]+>/g, "") });
  const unesc = (t: string): string => t.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&amp;/g, "&");
  const w = Math.max(...lines.map((l) => measure(unesc(l.t), pt, face, { bold, trackMm })));
  const anchor = a["text-anchor"] ?? "start";
  const x0 = anchor === "middle" ? x - w / 2 : anchor === "end" ? x - w : x;
  return {
    box: [x0, Math.min(...lines.map((l) => l.y)) - 0.75 * size, x0 + w, Math.max(...lines.map((l) => l.y)) + 0.25 * size],
    baselines: lines.map((l) => l.y),
    text: unesc(lines.map((l) => l.t).join(" ")),
  };
}

/** Every drawn element with its absolute box (translate groups applied) and its innermost data-band group. */
function readSvg(svg: string): Item[] {
  const out: Item[] = [];
  const stack: Array<{ band: string | null; dx: number; dy: number; skip: boolean }> = [{ band: null, dx: 0, dy: 0, skip: false }];
  const re = /<text\b([^>]*)>([\s\S]*?)<\/text>|<(\/?)([a-zA-Z]+)\b([^>]*?)(\/?)>/g;
  let defs = 0;
  for (let m = re.exec(svg); m; m = re.exec(svg)) {
    const top = stack[stack.length - 1];
    if (m[1] !== undefined) {
      if (defs || top.skip) continue;
      const a = attrs(m[1]);
      if (!(num(a["font-size"]) > 0)) continue;
      out.push({ tag: "text", band: top.band, ...textItem(a, m[2], top.dx, top.dy) });
      continue;
    }
    const [closing, tag, raw, self] = [m[3] === "/", m[4], m[5], m[6] === "/"];
    if (["defs", "clipPath", "marker", "pattern"].includes(tag)) {
      if (closing) defs--;
      else if (!self) defs++;
      continue;
    }
    if (tag === "g") {
      if (closing) stack.pop();
      else if (!self) {
        const a = attrs(raw);
        const t = /translate\(\s*(-?[\d.]+)[\s,]+(-?[\d.]+)\s*\)/.exec(a.transform ?? "");
        stack.push({
          band: a["data-band"] ?? top.band,
          dx: top.dx + (t ? Number(t[1]) : 0),
          dy: top.dy + (t ? Number(t[2]) : 0),
          skip: top.skip || /scale\(/.test(a.transform ?? ""), // a scaled symbol badge is drawn inside its node
        });
      }
      continue;
    }
    if (closing || defs || top.skip || tag === "svg" || tag === "tspan" || tag === "title") continue;
    const a = attrs(raw);
    let box: Box | null = null;
    if (tag === "rect") box = [num(a.x), num(a.y), num(a.x) + num(a.width), num(a.y) + num(a.height)];
    else if (tag === "line") box = [Math.min(num(a.x1), num(a.x2)), Math.min(num(a.y1), num(a.y2)), Math.max(num(a.x1), num(a.x2)), Math.max(num(a.y1), num(a.y2))];
    else if (tag === "circle") box = [num(a.cx) - num(a.r), num(a.cy) - num(a.r), num(a.cx) + num(a.r), num(a.cy) + num(a.r)];
    else if (tag === "ellipse") box = [num(a.cx) - num(a.rx), num(a.cy) - num(a.ry), num(a.cx) + num(a.rx), num(a.cy) + num(a.ry)];
    else if (tag === "path" && a.d) box = pathBox(a.d);
    else if ((tag === "polyline" || tag === "polygon") && a.points) {
      const p = a.points.trim().split(/[\s,]+/).map(Number);
      const xs = p.filter((_, k) => k % 2 === 0);
      const ys = p.filter((_, k) => k % 2 === 1);
      box = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
    }
    if (!box) continue;
    out.push({ tag, band: top.band, box: [box[0] + top.dx, box[1] + top.dy, box[2] + top.dx, box[3] + top.dy], baselines: [], text: "" });
  }
  return out;
}

const union = (bs: Box[]): Box => [Math.min(...bs.map((b) => b[0])), Math.min(...bs.map((b) => b[1])), Math.max(...bs.map((b) => b[2])), Math.max(...bs.map((b) => b[3]))];
const area = (a: Box, b: Box): number => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]));
const BANDS = ["title", "notes", "key", "source"] as const;
const groupsOf = (svg: string): string[] => [...svg.matchAll(/<g data-band="(\w+)">/g)].map((m) => m[1]);
const words = (t: string): string[] => t.split(/\s+/).filter((w) => w && w !== "·").sort();

interface BandGeometry {
  items: Item[];
  drawing: Box;
  band: Partial<Record<(typeof BANDS)[number], { box: Box; rows: Box; baselines: number[]; text: string }>>;
}

/** Band text boxes, the band's reserved rows (one lattice row per printed line, baseline 0.8 row down) and the drawing box. */
function geometry(svg: string, W: number): BandGeometry {
  const items = readSvg(svg);
  const drawing = union(items.filter((i) => i.band === "drawing").map((i) => i.box));
  const band: BandGeometry["band"] = {};
  for (const k of BANDS) {
    const its = items.filter((i) => i.band === k);
    if (!its.length) continue;
    const baselines = [...new Set(its.flatMap((i) => i.baselines.map((b) => Math.round(b * 1000) / 1000)))].sort((a, b) => a - b);
    const rows: Box = [0, baselines[0] - 0.8 * LATTICE_Y, W, baselines[baselines.length - 1] + 0.2 * LATTICE_Y];
    band[k] = { box: union(its.map((i) => i.box)), rows, baselines, text: its.map((i) => i.text).join(" ") };
  }
  return { items, drawing, band };
}

/** The U5 assertions of the SVG cell (spec F 14.2) for one built figure. */
function assertBands(r: { svg: string; widthMm: number; heightMm: number; report: J }, expected: readonly string[]): BandGeometry {
  const W = r.widthMm;
  const g = geometry(r.svg, W);
  expect(Object.keys(g.band).sort()).toEqual([...expected].sort());
  // Every band child (its text box) inside its band's reserved rows and inside the sheet.
  for (const k of BANDS) {
    const b = g.band[k];
    if (!b) continue;
    for (const it of g.items.filter((i) => i.band === k)) {
      expect(it.box[1]).toBeGreaterThanOrEqual(b.rows[1] - 1e-6);
      expect(it.box[3]).toBeLessThanOrEqual(b.rows[3] + 1e-6);
      expect(it.box[0]).toBeGreaterThanOrEqual(-1e-6);
      expect(it.box[2]).toBeLessThanOrEqual(W + 0.05);
    }
    expect(b.rows[1]).toBeGreaterThanOrEqual(-1e-6);
    expect(b.rows[3]).toBeLessThanOrEqual(r.heightMm + 1e-6);
    // Whole lattice rows: consecutive baselines one LATTICE_Y apart, as many as the band reserved.
    b.baselines.slice(1).forEach((y, i) => expect(y - b.baselines[i]).toBeCloseTo(LATTICE_Y, 1)); // SVG coordinates carry 2 decimals
    const reserved = r.report.furniture?.bands?.[k]?.lines;
    if (reserved !== undefined) expect(b.baselines.length).toBe(reserved);
    // Nothing drawn over the drawing: zero intersection area with the drawing box.
    expect(area(b.box, g.drawing)).toBe(0);
  }
  // Draw order top to bottom: title, drawing, notes, key, source; no two bands share a row.
  const order = [g.band.title?.rows, g.drawing, g.band.notes?.rows, g.band.key?.rows, g.band.source?.rows].filter((b): b is Box => b !== undefined);
  for (let i = 1; i < order.length; i++) expect(order[i][1]).toBeGreaterThanOrEqual(order[i - 1][3] - 0.01); // 2-decimal SVG rounding
  return g;
}

const figure = (over: J = {}, width = 166): StudioDiagramV1 => spec({ apparatus: "figure", width_mm: width, notes: ["satu catatan pendek"], ...over });

describe("row 86: standalone figure bands as data-band groups", () => {
  for (const width of [128, 166]) {
    test(`${width} mm: the four band groups title, notes, key and source plus the drawing group`, () => {
      const r = buildDiagramSvg(figure({}, width), { release: false, keyLabel: "KETERANGAN" });
      expect(groupsOf(r.svg).sort()).toEqual(["drawing", "key", "notes", "source", "title"]);
      expect(r.svg.match(/data-band="title"/g)?.length).toBe(1);
      assertBands(r, BANDS);
    });

    test(`${width} mm: long title, long note and a seven-row key: wrap and grow, every word kept, no overlap`, () => {
      const title = "Jaringan pemantauan menghubungkan sensor lantai ke server pusat lewat dua sakelar dan satu jalur cadangan yang diuji bulanan oleh petugas jaga.";
      const s = figure({ title, notes: ["satu catatan pendek", LONG_NOTE], legend: LONG_ROWS }, width);
      const short = buildDiagramSvg(figure({ title }, width), { release: false });
      const r = buildDiagramSvg(s, { release: false });
      const g = assertBands(r, BANDS);
      const bands: J = r.report.furniture?.bands ?? {};
      const shortBands: J = short.report.furniture?.bands ?? {};
      const key = bands.key;
      expect(key.lines).toBeGreaterThan(1);
      expect(key.lines).toBeLessThanOrEqual(6);
      expect(key.escape).toContain("grow");
      // Never truncated: every row's words are printed in the key group; the long note in the notes group.
      const printed = words(g.band.key!.text);
      for (const row of LONG_ROWS) for (const w of row.split(" ")) expect(printed).toContain(w);
      expect(words(g.band.notes!.text)).toEqual(words(`CATATAN satu catatan pendek CATATAN ${LONG_NOTE}`));
      expect(words(g.band.title!.text.replace(/^GAMBAR \S+/, ""))).toEqual(words(title));
      // Grow: the sheet is taller by the extra key and note lines (the drawing is the same).
      const extra = (key.lines - shortBands.key.lines + (bands.notes.lines - shortBands.notes.lines)) * LATTICE_Y;
      expect(r.heightMm - short.heightMm).toBeCloseTo(extra, 1);
      expect((r.report.geometry ?? []).some((n: J) => n.checkId === "KEY_LAYOUT")).toBe(true);
    });

    test(`${width} mm: a key over six lines is refused (DATUM-33-pita, band key), never cut`, () => {
      const rows = Array.from({ length: 30 }, (_, i) => `${LONG_ROWS[i % LONG_ROWS.length]} ${i + 1}`);
      let err: unknown;
      try {
        buildDiagramSvg(figure({ legend: rows }, width), { release: false });
      } catch (e) {
        err = e;
      }
      expect(err).toBeInstanceOf(DiagramOverCapacity);
      const e = err as DiagramOverCapacity & { details?: J };
      expect(e.message).toContain(BAND_OVERFLOW_CHECK);
      expect(e.details?.band).toBe("key");
      expect(e.details?.reason).toBe("lines");
    });
  }

  test("the key lines stay the last texts of the SVG and the caption is the only title line", () => {
    const r = buildDiagramSvg(figure(), { release: false });
    const texts = readSvg(r.svg).filter((i) => i.tag === "text");
    expect(texts[texts.length - 1].band).toBe("key");
    expect(texts[0].band).toBe("title");
    expect(texts[0].text.startsWith("GAMBAR ")).toBe(true);
  });
});

describe("row 86: page apparatus", () => {
  test("a page figure with notes and an SVG key draws drawing, notes and key groups only (no title, no source)", () => {
    const r = buildDiagramSvg(spec({ apparatus: "page", width_mm: 128, notes: ["satu catatan pendek"] }), { release: false });
    expect(groupsOf(r.svg).sort()).toEqual(["drawing", "key", "notes"]);
    assertBands(r, ["notes", "key"]);
  });

  test("a single-meaning page figure without notes reserves no band and draws no data-band group (bytes as before)", () => {
    // The parity flow fixture with one meaning: no legend rows, no notes, every connector a data line.
    const flow: J = JSON.parse(readFileSync(path.join(FIX, "dg_flow.json"), "utf8"));
    const s = { ...flow, legend: [], notes: [], edges: flow.edges.map((e: J) => ({ ...e, kind: "data" })) } as unknown as StudioDiagramV1;
    const r = buildDiagramSvg(s, { release: false });
    expect(r.svg).not.toContain("data-band");
    expect(r.report.furniture).toBeUndefined();
  });
});

describe("row 86: DATUM-40 and DATUM-41 notices in report.geometry (C28)", () => {
  test("DATUM-40 (default key labels) is a REPORT notice in geometry, not an issue", () => {
    // 1.3.7 row 116 (IP-3a, C38): the topology legend now labels every meaning ("dotted replikasi" = sync, "aksen
    // jalur utama" = accent), so DATUM-40 is silent on figure(); an empty legend leaves 3 meanings on default labels
    const r = buildDiagramSvg(figure({ legend: [] }), { release: false });
    const n = (r.report.geometry ?? []).filter((g: J) => g.checkId === "DATUM-40");
    expect(n.length).toBeGreaterThan(0);
    expect(n.every((g: J) => g.status === "REPORT" && typeof g.suggest === "string" && g.suggest.length > 0)).toBe(true);
    expect(r.report.issues.some((i) => i.checkId === "DATUM-40")).toBe(false);
  });

  test("DATUM-41 runs only when the caller passes the block caption; the SVG bytes do not change", () => {
    const s = figure({ title: "Jaringan pemantauan." }); // two words: not a conclusion sentence (DATUM-41 REPORT)
    const without = buildDiagramSvg(s, { release: false });
    expect((without.report.geometry ?? []).some((g: J) => g.checkId === "DATUM-41")).toBe(false);
    const withCap = buildDiagramSvg(s, { release: false, caption: "Topologi jaringan pemantauan gedung" });
    const n = (withCap.report.geometry ?? []).filter((g: J) => g.checkId === "DATUM-41");
    expect(n.length).toBeGreaterThan(0);
    expect(n.every((g: J) => g.status === "REPORT")).toBe(true);
    expect(withCap.svg).toBe(without.svg);
  });
});
