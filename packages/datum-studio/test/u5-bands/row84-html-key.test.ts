// Swarm 1.3.7 row 84 (spec F 5, F3; spec F 6.2 / owner decision OQ-4 option A): the HTML figure key draws one sample
// per entry inside the key band (the `.st-key` paragraph), with the label KETERANGAN; an authored figure title
// replaces the printed caption line. Without `keyEntries` the key is the 1.3.6 text row, byte for byte.
import { describe, expect, test } from "bun:test";
import { autoKeyEntries } from "@/lib/studio/engine/diagram/core/key";
import { KEY_SAMPLE_MM } from "@/lib/studio/engine/diagram/core/bands";
import {
  KEY_SAMPLE_H_MM,
  keyEntriesOf,
  keyRowHtml,
  keySampleHtml,
  keySampleMarkup,
  type KeyEntryHtml,
} from "@/lib/studio/engine/html/tables/apparatus";
import { figureTitleLine, renderFigureBlock } from "@/lib/studio/engine/html/tables/figure";

const K = await import("../engine-rev-a/row165a/_kit");
const R = await import("../ported/renderers/_kit");

async function idCtx() {
  return R.makeCtx(K.compose(K.loadCase("case01.json")), await K.kanonikTemplate()).ctx;
}

const node = (id: string, cls: Record<string, unknown> = {}, extra: Record<string, unknown> = {}) => ({ id, label: id, class: cls, ...extra });
const edge = (from: string, to: string, kind: string) => ({ from, to, kind, label: `${from}-${to}` });

/** Three line kinds, a secondary box, a printed mark and an author entry with an unknown symbol (sample none). */
const SPEC = {
  nodes: [node("a"), node("b"), node("c", { secondary: true }), node("d", {}, { mark: "PEMASOK" })],
  edges: [edge("a", "b", "data"), edge("b", "c", "control"), edge("c", "d", "sync")],
  legend: [{ symbol: "data", label: "video dan data IP" }, { symbol: "future", label: "rencana tahap 2" }],
};
const ENTRIES: KeyEntryHtml[] = autoKeyEntries(SPEC as never).map(({ symbol, sample, label }) => ({ symbol, sample, label }));

const KEY_P = /<p class="st-key"[^>]*>[\s\S]*?<\/p>/g;
const SAMPLE_RE = /<svg class="st-key-sample"[\s\S]*?<\/svg>/g;
const count = (s: string, re: RegExp) => (s.match(re) ?? []).length;
const htmlText = (h: string): string => h.replace(/<svg[\s\S]*?<\/svg>/g, "").replace(/<[^>]+>/g, "").replace(/&#160;|&nbsp;/g, " ").replace(/&amp;/g, "&");

/** Every x/y/width/height number of a sample's drawn elements lies inside the 6 x 3 mm sample box. */
function insideBox(svg: string): boolean {
  const inner = svg.replace(/^<svg[^>]*>/, "").replace(/<\/svg>$/, "");
  if (/<g transform/.test(inner)) return /translate\(1\.5 0\) scale\(0\.125\)/.test(inner); // a 24 mm cell scaled to 3 mm at x 1.5
  for (const m of inner.matchAll(/\b(x1|x2|x|y1|y2|y)="(-?[\d.]+)"/g)) {
    const v = Number(m[2]);
    const max = m[1].startsWith("x") ? KEY_SAMPLE_MM : KEY_SAMPLE_H_MM;
    if (v < 0 || v > max) return false;
  }
  for (const m of inner.matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"/g)) {
    if (Number(m[1]) + Number(m[3]) > KEY_SAMPLE_MM || Number(m[2]) + Number(m[4]) > KEY_SAMPLE_H_MM) return false;
  }
  return true;
}

describe("row 84: one sample per entry kind (keySampleMarkup)", () => {
  test("line samples carry the connector's dash pattern, colour and weight", () => {
    const data = keySampleMarkup({ kind: "line", edgeKind: "data" });
    const control = keySampleMarkup({ kind: "line", edgeKind: "control" });
    const sync = keySampleMarkup({ kind: "line", edgeKind: "sync" });
    const accent = keySampleMarkup({ kind: "line", edgeKind: "accent" });
    expect(data).toMatch(/^<line x1="0" y1="1.5" x2="6" y2="1.5" /);
    expect(data).not.toContain("stroke-dasharray");
    expect(control).toContain('stroke-dasharray="3.2,1.6"');
    expect(sync).toContain('stroke-dasharray="0.2,1.1"');
    expect(Number(/stroke-width="([\d.]+)"/.exec(accent)![1])).toBeGreaterThan(Number(/stroke-width="([\d.]+)"/.exec(data)![1]));
    expect(/stroke="(#[0-9A-Fa-f]{6})"/.exec(data)![1]).not.toBe(/stroke="(#[0-9A-Fa-f]{6})"/.exec(sync)![1]);
  });
  test("box samples: 6 x 3 mm rect, hatch 135 for secondary, accent outline-only at 1.6x stroke (1.3.7 FX-5/FX-9, C75), none for external", () => {
    const sec = keySampleMarkup({ kind: "box", style: "secondary" });
    expect(sec).toContain('data-hatch="135"');
    expect(sec).toMatch(/<rect x="[\d.]+" y="[\d.]+" width="[\d.]+" height="[\d.]+" fill="none"/);
    // 1.3.7 FX-9 (C75/C78, F119-2): the "subjek utama" sample is the outline the accent node now is: no hatch, 0.72 mm (1.6 x 0.45).
    const acc = keySampleMarkup({ kind: "box", style: "accent" });
    expect(acc).not.toContain("data-hatch");
    expect(acc).toMatch(/^<rect [^>]*fill="none"/);
    expect(Number(/stroke-width="([\d.]+)"/.exec(acc)![1])).toBeCloseTo(0.45 * 1.6, 2);
    expect(Number(/stroke-width="([\d.]+)"/.exec(acc)![1])).toBeGreaterThan(Number(/stroke-width="([\d.]+)"/.exec(sec.slice(sec.indexOf("<rect")))![1]));
    expect(keySampleMarkup({ kind: "box", style: "external" })).not.toContain("data-hatch");
  });
  test("glyph samples: printed mark glyph text; node symbol scaled library cell; unknown symbol and none draw nothing", () => {
    expect(keySampleMarkup({ kind: "glyph", symbol: "PEMASOK" })).toMatch(/^<text [^>]*text-anchor="middle">[^<]+<\/text>$/);
    expect(keySampleMarkup({ kind: "glyph", symbol: "iec:battery" })).toMatch(/^<g transform="translate\(1\.5 0\) scale\(0\.125\)">/);
    expect(keySampleMarkup({ kind: "glyph", symbol: "zz:not-a-symbol" })).toBe("");
    expect(keySampleMarkup({ kind: "none" })).toBe("");
  });
  test("every drawn sample stays inside its 6 x 3 mm box", () => {
    const samples: KeyEntryHtml[] = [
      ...(["data", "control", "sync", "accent", "alert", "verify"] as const).map((k) => ({ symbol: k, label: k, sample: { kind: "line" as const, edgeKind: k } })),
      ...(["accent", "secondary", "external"] as const).map((s) => ({ symbol: s, label: s, sample: { kind: "box" as const, style: s } })),
      { symbol: "PEMASOK", label: "pemasok", sample: { kind: "glyph", symbol: "PEMASOK" } },
      { symbol: "iec:battery", label: "baterai", sample: { kind: "glyph", symbol: "iec:battery" } },
    ];
    for (const e of samples) {
      const svg = keySampleHtml(e);
      expect(svg).toContain(`data-key-sample="${e.symbol}"`);
      expect(svg).toContain('viewBox="0 0 6 3"');
      expect(svg).toContain('width="6mm" height="3mm"');
      expect(insideBox(svg)).toBe(true);
    }
  });
});

describe("row 84: the page key row with samples (keyRowHtml + keyEntries)", () => {
  test("label KETERANGAN, one sample per entry with a sample, none outside the key band", async () => {
    const ctx = await idCtx();
    expect(ENTRIES.map((e) => [e.symbol, e.sample.kind])).toEqual([
      ["data", "line"],
      ["control", "line"],
      ["sync", "line"],
      ["secondary", "box"],
      ["PEMASOK", "glyph"],
      ["future", "none"],
    ]);
    const html = keyRowHtml(undefined, ctx, undefined, ENTRIES);
    const paras = html.match(KEY_P) ?? [];
    expect(paras.length).toBe(1);
    expect(paras[0]).toBe(html); // the whole output is the one key paragraph (the band)
    expect(html).toMatch(/<span class="st-key-label" style="[^"]*">Keterangan<\/span>/); // printed in capitals by CSS caps (row 142)
    expect(html).toMatch(/style="[^"]*text-transform:uppercase/);
    expect(count(html, SAMPLE_RE)).toBe(ENTRIES.filter((e) => e.sample.kind !== "none").length);
    expect(count(html, /<span class="st-key-entry"/g)).toBe(ENTRIES.length);
    for (const e of ENTRIES) if (e.sample.kind !== "none") expect(html).toContain(`data-key-sample="${e.symbol}"`);
    expect(html).not.toContain('data-key-sample="future"');
    expect(html).toContain("display:flex;flex-wrap:wrap");
    expect(htmlText(html)).toContain("video dan data IP");
    expect(htmlText(html)).toContain("rencana tahap 2");
  });
  test("without entries the text row is printed byte-identical to 1.3.6", async () => {
    const ctx = await idCtx();
    const row = { text: "DATA = aliran data  ·  CONTROL = kendali" };
    expect(keyRowHtml(row, ctx, undefined, [])).toBe(keyRowHtml(row, ctx));
    expect(keyRowHtml(row, ctx, undefined, undefined)).toBe(keyRowHtml(row, ctx));
    expect(keyRowHtml(row, ctx)).not.toContain("st-key-sample");
  });
  test("keyEntriesOf keeps valid entries only; a malformed sample prints text-only", () => {
    expect(keyEntriesOf({})).toEqual([]);
    expect(keyEntriesOf({ keyEntries: "x" })).toEqual([]);
    expect(keyEntriesOf({ keyEntries: [null, { label: " " }, { symbol: "data", label: "a", sample: 3 }, ENTRIES[0]] })).toEqual([
      { symbol: "data", label: "a", sample: { kind: "none" } },
      ENTRIES[0],
    ]);
  });
});

function diagramBlock(content: Record<string, unknown>) {
  return { blockId: "fig-84", address: "1.1", type: "diagram", ordinal: 1, artifactLabel: "Gambar 1.1", content: { type: "diagram", ...content } } as never;
}
const CAPTION = { label: "Gambar 1.1", inline: { text: "Riser sistem keamanan" } };
const SOURCE = { inline: { text: "Contoh ilustrasi GSP." } };
const TITLE = "Riser menyatukan video, alarm dan catu daya pada satu jalur tulang punggung.";
const captionP = (html: string) => /<p class="st-caption"[^>]*>[\s\S]*?<\/p>/.exec(html)?.[0] ?? "";

describe("row 84: title line replaces the caption line when authored (OQ-4 A)", () => {
  test("authored spec.title prints as `<label> <title>`; alt text keeps the caption", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 166 40"><rect x="1" y="1" width="10" height="10"/></svg>';
    const figures = { get: () => ({ svg, widthMm: 166, heightMm: 40 }) };
    const ctx = R.makeCtx(K.compose(K.loadCase("case01.json")), await K.kanonikTemplate(), { figures } as never).ctx;
    const html = renderFigureBlock(diagramBlock({ caption: CAPTION, source: SOURCE, widthMm: 166, spec: { ...SPEC, title: TITLE } }), ctx);
    expect(html).toContain('data-graphic-source="store"');
    const cap = htmlText(captionP(html));
    expect(cap).toContain(TITLE);
    expect(cap).not.toContain("Riser sistem keamanan");
    expect(cap).toMatch(/^GAMBAR 1\.1|^Gambar 1\.1/);
    expect(html).toContain("Riser sistem keamanan"); // alt text (aria) still from the caption
  });
  test("titleSource caption, a title equal to the caption, and an artifact reference keep the caption", async () => {
    const ctx = await idCtx();
    const plain = renderFigureBlock(diagramBlock({ caption: CAPTION, source: SOURCE, widthMm: 166, spec: { ...SPEC } }), ctx);
    const marked = renderFigureBlock(diagramBlock({ caption: CAPTION, source: SOURCE, widthMm: 166, spec: { ...SPEC, title: "Riser sistem keamanan", titleSource: "caption" } }), ctx);
    const same = renderFigureBlock(diagramBlock({ caption: CAPTION, source: SOURCE, widthMm: 166, spec: { ...SPEC, title: " Riser sistem keamanan " } }), ctx);
    expect(captionP(marked)).toBe(captionP(plain));
    expect(captionP(same)).toBe(captionP(plain));
    expect(figureTitleLine({ type: "diagram", caption: CAPTION, spec: { artifactId: "a1", title: TITLE } } as never)).toBeUndefined();
    expect(figureTitleLine({ type: "diagram", caption: CAPTION, spec: { ...SPEC, title: TITLE, titleSource: "caption" } } as never)).toBeUndefined();
  });
  test("the internal titleLine field is read before the spec title", () => {
    expect(figureTitleLine({ type: "diagram", caption: CAPTION, titleLine: "Dari kolom internal.", spec: { ...SPEC, title: TITLE } } as never)).toEqual({ text: "Dari kolom internal." });
    expect(figureTitleLine({ type: "chart", caption: CAPTION, titleLine: { runs: [{ t: "Garis." }] } } as never)).toEqual({ runs: [{ t: "Garis." }] });
  });
});

describe("row 84: the figure prints its samples in the key band only", () => {
  test("caption, graphic, key with samples, source in order; no sample outside the key paragraph", async () => {
    const ctx = await idCtx();
    const html = renderFigureBlock(diagramBlock({ caption: CAPTION, source: SOURCE, widthMm: 166, spec: { ...SPEC }, keyRow: { text: "x" }, keyEntries: ENTRIES }), ctx);
    const key = (html.match(KEY_P) ?? [])[0] ?? "";
    expect(key).not.toBe("");
    const n = ENTRIES.filter((e) => e.sample.kind !== "none").length;
    expect(count(key, SAMPLE_RE)).toBe(n);
    expect(count(html, SAMPLE_RE)).toBe(n); // every sample of the figure is in the key band
    const at = (s: string) => html.indexOf(s);
    expect(at('class="st-caption"')).toBeLessThan(at('class="st-figure-graphic"'));
    expect(at('class="st-figure-graphic"')).toBeLessThan(at('class="st-key"'));
    expect(at('class="st-key"')).toBeLessThan(at('class="st-source"'));
  });
});
