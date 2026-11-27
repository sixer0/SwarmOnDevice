// Swarm 1.3.7 row 98 (F8, spec F section 10): numbered tier-band labels with a note line, as in corpus sample 12.3
// ("Gambar 12.3 Riser Sistem Keamanan"): label `1 · LAPANGAN` (table_header, as written) with the note `perangkat ujung`
// under it (IBM Plex Mono 2.081 mm, ink400) one 3.20 mm step lower. The engine numbers a label by its tier's position
// from the top unless the label already starts with `<n> ·`; the band is sized from both lines before any node is placed,
// so neither the label nor the note reaches a node.
import { describe, expect, test } from "bun:test";
import { useStudioEnv } from "../ported/_env";
import type { StudioDiagramV1 } from "@/lib/studio/contract";
import { buildDiagramSvg } from "@/lib/studio/engine/diagram/build";
import { measure } from "@/lib/studio/engine/chart/core/textfit";
import { pt2mm, role } from "@/lib/studio/engine/diagram/core/tokens";
import {
  TIER_LABEL_CHECK,
  TIER_LABEL_ROLE,
  TIER_NOTE_ROLE,
  TIER_NOTE_STEP_MM,
  TIER_NUMBER_DROPPED,
  layoutLayered,
  numberedTierLabel,
  tierNumberingNote,
  type TierLabelLayoutExtras,
} from "@/lib/studio/engine/diagram/layout-a/layered";
import { GARIS_A_TOKENS } from "@/lib/studio/engine/diagram/core/geometry";

useStudioEnv();

type J = Record<string, any>;

/** The tiers of sample 12.3, verbatim (tier ids mapped to node `class.tier`). */
const TIERS_12_3 = [
  { tier: "t1", label: "1 · LAPANGAN", note: "perangkat ujung" },
  { tier: "t2", label: "2 · LEMARI LAPANGAN", note: "akses dan I/O" },
  { tier: "t3", label: "3 · JARINGAN INTI", note: "ruang peralatan" },
  { tier: "t4", label: "4 · SERVER", note: "rekam dan kelola" },
  { tier: "t5", label: "5 · RUANG KENDALI", note: "operator" },
];

const n = (id: string, label: string, sub: string, tier: string, extra: J = {}) => ({ id, label, sub, class: { tier, ...extra } });

/**
 * Sample 12.3 as a v1 spec. The fourth field node (`door`, Pintu Terkendali) and its link are left out: four nodes on
 * one tier right of a 3-column band exceed the tier capacity of 166 mm (row 139), which is not this row's subject.
 */
const spec123 = (tiers: J[] = TIERS_12_3, width = 166): StudioDiagramV1 => narrowTo(width, full123(tiers, width));

/** At 128 mm a tier right of a 3-column band holds 2 nodes (row 139): the PIDS chain is left out there. */
const NOT_AT_128 = new Set(["pids", "pidc"]);
function narrowTo(width: number, s: J): StudioDiagramV1 {
  if (width !== 128) return s as StudioDiagramV1;
  return {
    ...s,
    nodes: s.nodes.filter((x: J) => !NOT_AT_128.has(x.id)),
    edges: s.edges.filter((e: J) => !NOT_AT_128.has(e.from) && !NOT_AT_128.has(e.to)),
  } as unknown as StudioDiagramV1;
}

const full123 = (tiers: J[], width: number): J =>
  ({
    $schema: "studio.diagram/v1",
    id: "12.3",
    title: "Riser sistem keamanan.",
    classification: "TERBATAS",
    width_mm: width,
    sources: ["uji row 98, korpus 12.3"],
    family: "layered",
    nodes: [
      n("camp", "Kamera Perimeter", "16 unit", "t1"),
      n("camb", "Kamera Gedung", "6 unit", "t1"),
      n("pids", "Sensor PIDS", "16 zona", "t1"),
      n("fsw", "Switch PoE", "4 lemari", "t2"),
      n("pidc", "Kontroler PIDS", "16 input", "t2"),
      n("acc", "Kontroler Akses", "8 pintu", "t2"),
      n("core", "Switch Inti", "redundan", "t3", { accent: true }),
      n("ups", "UPS Keamanan", "30 menit", "t3"),
      n("vms", "Server VMS", "integrasi alarm", "t4"),
      n("nvr", "Server Rekam", "retensi 30 hari", "t4"),
      n("wall", "Video Wall", "3 × 2 layar", "t5"),
      n("ops", "Konsol Operator", "3 posisi", "t5"),
    ],
    edges: [
      { from: "camp", to: "fsw", label: "Cat6 × 16", kind: "data" },
      { from: "camb", to: "fsw", label: "Cat6 × 6", kind: "data" },
      { from: "pids", to: "pidc", label: "koaksial × 16", kind: "control" },
      { from: "fsw", to: "core", label: "FO SM 2 inti × 4", kind: "data" },
      { from: "pidc", to: "core", label: "Cat6 × 1", kind: "control" },
      { from: "acc", to: "core", label: "Cat6 × 1", kind: "control" },
      { from: "ups", to: "core", label: "catu 230 V", kind: "sync" },
      { from: "core", to: "nvr", label: "10G × 2", kind: "data" },
      { from: "core", to: "vms", label: "10G × 2", kind: "data" },
      { from: "vms", to: "ops", label: "1G × 3", kind: "data" },
      { from: "vms", to: "wall", label: "1G × 1", kind: "data" },
    ],
    tiers,
  }) as J;

const svgOf = (s: StudioDiagramV1): string => (buildDiagramSvg(s, { release: false } as never) as unknown as { svg: string }).svg;
const refusal = (s: StudioDiagramV1): J => {
  try {
    buildDiagramSvg(s, { release: false } as never);
  } catch (e) {
    return e as J;
  }
  throw new Error("expected a refusal");
};

interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
interface TextBox extends Box {
  y: number;
  dy: number;
  lines: string[];
  text: string;
  family: string;
  fill: string;
}
const attr = (el: string, name: string): string | undefined => new RegExp(`\\s${name}="([^"]*)"`).exec(el)?.[1];
const numAttr = (el: string, name: string): number => Number(attr(el, name));
const overlaps = (a: Box, b: Box): boolean => a.x0 < b.x1 - 1e-6 && b.x0 < a.x1 - 1e-6 && a.y0 < b.y1 - 1e-6 && b.y0 < a.y1 - 1e-6;

/** `<text>` elements at x 0, anchor start, with the font size of `roleName` (tier labels, or tier notes). */
function bandTexts(svg: string, roleName: string): TextBox[] {
  const r = role(roleName);
  const size = pt2mm(r.size);
  const face = roleName === TIER_NOTE_ROLE ? "data" : "struct";
  const font = { bold: (r.weight ?? 400) >= 600, trackMm: size * (r.track_em ?? 0) };
  const out: TextBox[] = [];
  // 1.3.7 row 116 (row 87 F1 / row 96 F3): sample 12.3 now prints its automatic key; the key label ("KEY", same role
  // at x = 0) sits in `<g data-band="key">` and is not a tier band text
  const keyAt = svg.indexOf('<g data-band="key">');
  const keyEnd = keyAt < 0 ? -1 : svg.indexOf("\n</g>", keyAt);
  for (const m of svg.matchAll(/<text\b[^>]*>(?:(?!<\/text>).)*<\/text>/gs)) {
    const el = m[0];
    if (keyAt >= 0 && m.index! > keyAt && m.index! < keyEnd) continue;
    if (attr(el, "text-anchor") !== "start" || Number(attr(el, "x")) !== 0 || Math.abs(numAttr(el, "font-size") - size) > 1e-3) continue;
    const spans = [...el.matchAll(/<tspan\b[^>]*>([^<]*)<\/tspan>/g)].map((s) => s[1]);
    const lines = spans.length ? spans : [/>([^<]*)<\/text>/.exec(el)![1]];
    const dy = spans.length > 1 ? Number(attr([...el.matchAll(/<tspan\b[^>]*>/g)][1][0], "dy")) : 0;
    const y = numAttr(el, "y");
    const w = Math.max(...lines.map((l) => measure(l, r.size, face, font)));
    out.push({
      x0: 0,
      x1: w,
      y0: y - size * 0.72,
      y1: y + (lines.length - 1) * dy + size * 0.25,
      y,
      dy,
      lines,
      text: lines.join(" "),
      family: attr(el, "font-family") ?? "",
      fill: attr(el, "fill") ?? "",
    });
  }
  return out;
}

/** Node outlines (`<rect data-node>`). */
function nodeBoxes(svg: string): Array<Box & { id: string }> {
  const out: Array<Box & { id: string }> = [];
  for (const m of svg.matchAll(/<rect\b[^>]*\bdata-node="([^"]*)"[^>]*\/>/g)) {
    const el = m[0];
    const x = numAttr(el, "x");
    const y = numAttr(el, "y");
    out.push({ id: m[1], x0: x, y0: y, x1: x + numAttr(el, "width"), y1: y + numAttr(el, "height") });
  }
  return out;
}

describe("row 98: numbered tier-band labels with a note line (F8, sample 12.3)", () => {
  test("numbering rule: <n> · prefix unless the label already starts with a number and ·", () => {
    expect(numberedTierLabel("LAPANGAN", 1)).toBe("1 · LAPANGAN");
    expect(numberedTierLabel("lapisan Polres", 3)).toBe("3 · lapisan Polres");
    expect(numberedTierLabel("1 · LAPANGAN", 4)).toBe("1 · LAPANGAN");
    expect(numberedTierLabel("12· INTI", 2)).toBe("12· INTI");
    expect(numberedTierLabel("Tier 2 · Polda", 2)).toBe("2 · Tier 2 · Polda"); // starts with a word, not a number
  });

  for (const width of [166, 128]) {
    test(`${width} mm: the 12.3 labels print once each, unrenumbered, with their notes at the measured step`, () => {
      const svg = svgOf(spec123(TIERS_12_3, width));
      const labels = bandTexts(svg, TIER_LABEL_ROLE);
      const notes = bandTexts(svg, TIER_NOTE_ROLE);
      expect(labels.map((l) => l.text)).toEqual(TIERS_12_3.map((t) => t.label));
      expect(notes.map((l) => l.text)).toEqual(TIERS_12_3.map((t) => t.note));
      for (const nt of notes) {
        expect(nt.family).toContain("IBM Plex Mono");
        expect(nt.fill.toUpperCase()).toBe(labels[0].fill.toUpperCase()); // ink400, as the label (sample 12.3: #6B7783)
      }
      // note baseline = last label baseline + 3.20 mm (sample 12.3: 14.29 -> 17.49)
      labels.forEach((l, i) => {
        const lastBase = l.y + (l.lines.length - 1) * l.dy;
        expect(Math.abs(notes[i].y - lastBase - TIER_NOTE_STEP_MM)).toBeLessThan(0.011);
      });
    });

    test(`${width} mm: no label or note box overlaps a node, and every node starts right of the band text`, () => {
      const svg = svgOf(spec123(TIERS_12_3, width));
      const band = [...bandTexts(svg, TIER_LABEL_ROLE), ...bandTexts(svg, TIER_NOTE_ROLE)];
      const nodes = nodeBoxes(svg);
      expect(nodes.length).toBe(width === 128 ? 10 : 12);
      expect(band.length).toBe(10);
      const minNodeX = Math.min(...nodes.map((b) => b.x0));
      for (const t of band) {
        expect(t.x1).toBeLessThan(minNodeX);
        for (const nd of nodes) expect({ text: t.text, node: nd.id, overlaps: overlaps(t, nd) }).toEqual({ text: t.text, node: nd.id, overlaps: false });
      }
    });
  }

  test("unnumbered labels are numbered by tier position from the top (not by tiers[] order)", () => {
    const tiers = [
      { tier: "t3", label: "JARINGAN INTI" },
      { tier: "t1", label: "LAPANGAN" },
      { tier: "t5", label: "5 · RUANG KENDALI" },
    ];
    const labels = bandTexts(svgOf(spec123(tiers)), TIER_LABEL_ROLE).map((l) => l.text);
    expect(labels).toEqual(["3 · JARINGAN INTI", "1 · LAPANGAN", "5 · RUANG KENDALI"]);
  });

  test("a note line is printed only for a tier whose entry sets note", () => {
    const tiers = TIERS_12_3.map((t, i) => (i % 2 === 0 ? t : { tier: t.tier, label: t.label }));
    const svg = svgOf(spec123(tiers));
    expect(bandTexts(svg, TIER_LABEL_ROLE).length).toBe(5);
    expect(bandTexts(svg, TIER_NOTE_ROLE).map((t) => t.text)).toEqual(["perangkat ujung", "ruang peralatan", "operator"]);
    const none = svgOf(spec123(TIERS_12_3.map((t) => ({ tier: t.tier, label: t.label }))));
    expect(bandTexts(none, TIER_NOTE_ROLE)).toEqual([]);
    for (const note of ["perangkat ujung", "akses dan I/O", "rekam dan kelola"]) expect(none.includes(note)).toBe(false);
  });

  test("a note wider than the band wraps (at most 2 lines) and still clears every node", () => {
    const tiers = [{ ...TIERS_12_3[0], note: "perangkat ujung pagar keliling" }, ...TIERS_12_3.slice(1)];
    const svg = svgOf(spec123(tiers, 128));
    const first = bandTexts(svg, TIER_NOTE_ROLE)[0];
    expect(first.lines.length).toBe(2);
    expect(first.text).toBe(tiers[0].note);
    expect(Math.abs(first.dy - TIER_NOTE_STEP_MM)).toBeLessThan(0.011);
    const nodes = nodeBoxes(svg);
    for (const nd of nodes) expect(overlaps(first, nd)).toBe(false);
  });

  test("a note that does not fit 2 lines of the band is refused P1-tiers with its pointer", () => {
    const tiers = [{ ...TIERS_12_3[0], note: "x".repeat(32) }, ...TIERS_12_3.slice(1)];
    const e = refusal(spec123(tiers, 128));
    expect(e.checkId ?? e.details?.checkId).toBe(TIER_LABEL_CHECK);
    expect(String(e.message)).toContain("catatan tingkat terlalu panjang");
    expect(e.pointer ?? e.details?.pointer).toBe("/tiers/0/note");
  });
});

// Swarm 1.3.7 row 98b (controller decision C21): numbering must not reduce the 1.3.6 tier capacity. When the
// `<n> · ` prefix would need a wider band (or more label lines) than the labels as written, the numbers are left out
// of the whole figure and a TIER_NUMBER_DROPPED REPORT line is raised (a notice, the figure is drawn).
describe("row 98b: tier numbering never costs capacity (C21)", () => {
  /** The band `layoutLayered` reserved for `s` on a Garis A sheet of the spec's width. */
  const bandOf = (s: StudioDiagramV1) => {
    const sheet = { widthMm: Number((s as J).width_mm), heightMm: 999, colMm: GARIS_A_TOKENS.textColumnMm / 12, rowMm: (GARIS_A_TOKENS.baselinePt * 25.4) / 72 };
    return (layoutLayered(s, sheet as never) as TierLabelLayoutExtras).tierBand;
  };
  const noteOf = (s: StudioDiagramV1) => tierNumberingNote(bandOf(s));
  const node = (id: string, label: string, tier: number) => ({ id, label, class: { tier } });
  /** Row 56 capacity fixture: one root on tier 0 and `per` nodes on tier 1, both tiers labelled `labels`. */
  const row = (family: string, width: number, per: number, labels: [string, string]): StudioDiagramV1 =>
    ({
      $schema: "studio.diagram/v1",
      id: "2.1",
      title: "Tingkat berlabel.",
      classification: "TERBATAS",
      width_mm: width,
      sources: ["uji row 98b"],
      family,
      nodes: [node("r", "Simpul 0", 0), ...Array.from({ length: per }, (_, i) => node(`n${i}`, `Simpul ${i + 1}`, 1))],
      edges: Array.from({ length: per }, (_, i) => ({ from: "r", to: `n${i}`, kind: "data", label: "data" })),
      tiers: [
        { tier: 0, label: labels[0] },
        { tier: 1, label: labels[1] },
      ],
    }) as unknown as StudioDiagramV1;

  test("numbered when the prefix fits the band the labels as written need: no notice", () => {
    const tiers = TIERS_12_3.map((t) => ({ ...t, label: t.label.replace(/^\d+ · /, "") }));
    const s = spec123(tiers);
    expect(bandTexts(svgOf(s), TIER_LABEL_ROLE).map((l) => l.text)).toEqual(TIERS_12_3.map((t) => t.label));
    expect(bandOf(s)!.numberingDropped).toBeUndefined();
    expect(noteOf(s)).toBeUndefined();
  });

  for (const family of ["layered", "topology"]) {
    test(`${family}: one-letter labels at 128 mm keep 3 nodes per tier; numbers dropped on every tier, with a notice`, () => {
      const s = row(family, 128, 3, ["A", "B"]);
      const svg = svgOf(s); // passes (1.3.6 capacity: 1-column band), no DATUM-37-sheet
      expect(bandTexts(svg, TIER_LABEL_ROLE).map((l) => l.text)).toEqual(["A", "B"]);
      expect(nodeBoxes(svg).length).toBe(4);
      expect(bandOf(s)!.widthMm).toBeCloseTo(GARIS_A_TOKENS.textColumnMm / 12, 6); // one lattice column, as in 1.3.6
      const note = noteOf(s)!;
      expect(note.checkId).toBe(TIER_NUMBER_DROPPED);
      expect(note.status).toBe("REPORT");
      expect(note.detail).toContain("tidak dicetak");
      expect(note.suggest.length).toBeGreaterThan(0);
    });
  }

  test("dropping is per figure: a tier whose own number would fit the band is printed unnumbered too", () => {
    // As written: "LAPANGAN" (13.3 mm) sets a 2-column band. Numbered: "2 · LAPANGAN" (17.2 mm) needs 3 columns, while
    // "1 · A" (5.6 mm) alone would fit the 2-column band. The numbers go from both tiers.
    const s = row("layered", 166, 3, ["A", "LAPANGAN"]);
    expect(bandTexts(svgOf(s), TIER_LABEL_ROLE).map((l) => l.text)).toEqual(["A", "LAPANGAN"]);
    expect(bandOf(s)!.widthMm).toBeCloseTo((2 * GARIS_A_TOKENS.textColumnMm) / 12, 6);
    expect(noteOf(s)?.checkId).toBe(TIER_NUMBER_DROPPED);
  });

  test("a number that makes a label row taller than its node row is dropped at layout time (same band), with the notice", () => {
    // "Direktorat Reserse Kriminal Khusus" is 2 lines in the 3-column band, numbered 3 lines. With a note, 3 lines + note
    // (10.9 mm) exceed a 9.0 mm node row (row lattice 3.0 mm), 2 lines + note (7.9 mm) do not; on the Garis A row
    // lattice (14.3 mm node rows) both fit and the number stays.
    const s = { ...(row("layered", 166, 1, ["Direktorat Reserse Kriminal Khusus", "B"]) as J), tiers: [{ tier: 0, label: "Direktorat Reserse Kriminal Khusus", note: "catatan" }] } as unknown as StudioDiagramV1;
    const at = (rowMm: number) =>
      (layoutLayered(s, { widthMm: 166, heightMm: 999, colMm: GARIS_A_TOKENS.textColumnMm / 12, rowMm } as never) as TierLabelLayoutExtras).tierBand!;
    const garis = at((GARIS_A_TOKENS.baselinePt * 25.4) / 72);
    expect(garis.labels[0].lines).toEqual(["1 · Direktorat", "Reserse", "Kriminal Khusus"]);
    expect(tierNumberingNote(garis)).toBeUndefined();
    const fine = at(3);
    expect(fine.labels[0].lines).toEqual(["Direktorat Reserse", "Kriminal Khusus"]);
    expect(fine.widthMm).toBe(garis.widthMm);
    expect(tierNumberingNote(fine)?.checkId).toBe(TIER_NUMBER_DROPPED);
  });

  test("pre-numbered labels never raise the notice (nothing to drop); no tiers = no band = no notice", () => {
    const pre = row("layered", 128, 3, ["1·A", "2·B"]);
    expect(bandTexts(svgOf(pre), TIER_LABEL_ROLE).map((l) => l.text)).toEqual(["1·A", "2·B"]);
    expect(noteOf(pre)).toBeUndefined();
    expect(noteOf(spec123(TIERS_12_3, 128))).toBeUndefined();
    expect(tierNumberingNote(undefined)).toBeUndefined();
  });
});
