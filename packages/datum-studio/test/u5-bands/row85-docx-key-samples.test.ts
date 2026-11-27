// Swarm 1.3.7 row 85 (spec F section 5, F3; reconciliation BC-47; row 142 key label KETERANGAN): the DOCX figure
// apparatus draws one sample per key entry (6 x 3 mm decorative inline picture for lines and boxes, the mark glyph for
// printed provenance marks) when the block carries compose's internal `keyEntries`; an entry whose sample cannot be
// drawn in Word prints as text only and the job log gets KEY_SAMPLE_TEXT_ONLY. Without `keyEntries` the key row is the
// text row of 1.3.6 (no picture, no new media).
import { useStudioEnv } from "../ported/_env";
useStudioEnv();
import { describe, expect, test } from "bun:test";
import { inflateSync } from "node:zlib";
import type { NormBlock, NormDocSnapshot, RenderContext } from "@/lib/studio/contract";
import { assembleDocxDetailed } from "@/lib/studio/engine/docx/assemble";
import { decorativeName } from "@/lib/studio/engine/docx/blocks/media";
import {
  KEY_SAMPLE_HEIGHT_MM,
  KEY_SAMPLE_TEXT_ONLY,
  blockKeyEntries,
  keySamplePng,
  renderDiagramFigure,
  type PageKeyEntry,
} from "@/lib/studio/engine/docx/figures/figure";
import { KEY_SAMPLE_MM } from "@/lib/studio/engine/diagram/core/bands";
import { canonicalTemplate, loadFixtureDoc, makeCtx, partText, pngInfo, snapshotOf, unzip } from "../ported/renderers/_kit";

const ENTRIES: PageKeyEntry[] = [
  { symbol: "data", sample: { kind: "line", edgeKind: "data" }, label: "aliran data" },
  { symbol: "control", sample: { kind: "line", edgeKind: "control" }, label: "kendali" },
  { symbol: "accent-box", sample: { kind: "box", style: "accent" }, label: "subjek utama" },
  { symbol: "secondary", sample: { kind: "box", style: "secondary" }, label: "sekunder" },
];

const textOf = (xml: string): string =>
  [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("").replace(/&amp;/g, "&");
const paragraphs = (xml: string): string[] => [...xml.matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)].map((m) => m[0]);
const keyParagraph = (xml: string, label = "KETERANGAN"): string => {
  const p = paragraphs(xml).find((x) => textOf(x).startsWith(`${label}  `));
  if (!p) throw new Error(`no key paragraph starting with ${label}`);
  return p;
};
const sampleDrawings = (xml: string, lang: "ID" | "EN" = "ID"): string[] =>
  [...xml.matchAll(/<w:drawing>[\s\S]*?<\/w:drawing>/g)].map((m) => m[0]).filter((d) => d.includes(`name="${decorativeName("keySample", lang)}"`));

function terbit(lang: "ID" | "EN" = "ID"): NormDocSnapshot {
  const doc = JSON.parse(JSON.stringify(loadFixtureDoc("doc_terbit_report")));
  doc.meta.language = lang;
  return snapshotOf(doc);
}

function firstDiagram(snap: NormDocSnapshot): NormBlock {
  const b = snap.blocks.find((x) => x.type === "diagram");
  if (!b) throw new Error("fixture has no diagram block");
  return b;
}

async function fragmentWith(entries: unknown, lang: "ID" | "EN" = "ID") {
  const snap = terbit(lang);
  const block = firstDiagram(snap);
  if (entries !== undefined) (block.content as unknown as { keyEntries: unknown }).keyEntries = entries;
  const { ctx, logs } = makeCtx(snap, await canonicalTemplate());
  const frag = renderDiagramFigure(block, ctx as RenderContext);
  return { frag, logs };
}

describe("row 85: sample raster (keySamplePng)", () => {
  test("line and box samples are 6 x 3 mm PNGs at the given dpi; glyph and none give undefined", () => {
    for (const e of ENTRIES) {
      const png = keySamplePng(e.sample, 300)!;
      const info = pngInfo(png)!;
      expect(info.width).toBe(Math.round((KEY_SAMPLE_MM * 300) / 25.4));
      expect(info.height).toBe(Math.round((KEY_SAMPLE_HEIGHT_MM * 300) / 25.4));
    }
    expect(keySamplePng({ kind: "glyph", symbol: "iec:battery" }, 300)).toBeUndefined();
    expect(keySamplePng({ kind: "none" }, 300)).toBeUndefined();
    expect(keySamplePng({ kind: "line", edgeKind: "bogus" as never }, 300)).toBeUndefined();
  });

  test("every line pattern shows in 6 mm: solid kinds have no gap on the centre row, patterned kinds do", () => {
    const gapsOnCentreRow = (png: Uint8Array): number => {
      const { width, height } = pngInfo(png)!;
      // IDAT of the engine encoder: one chunk, filter 0 per row (encodePngRgba).
      const at = Buffer.from(png).indexOf("IDAT") + 4;
      const len = Buffer.from(png).readUInt32BE(at - 8);
      const raw = inflateSync(Buffer.from(png.subarray(at, at + len)));
      const y = Math.floor(height / 2);
      let gaps = 0;
      for (let x = 0; x < width; x++) if (raw[y * (width * 4 + 1) + 1 + x * 4 + 3] === 0) gaps++;
      return gaps;
    };
    for (const k of ["data", "accent"] as const) expect(gapsOnCentreRow(keySamplePng({ kind: "line", edgeKind: k }, 600)!)).toBe(0);
    for (const k of ["control", "sync", "alert", "verify"] as const) expect(gapsOnCentreRow(keySamplePng({ kind: "line", edgeKind: k }, 600)!)).toBeGreaterThan(0);
  });

  test("different samples differ, the same sample is byte-identical (content-addressed media)", () => {
    const a = keySamplePng(ENTRIES[0].sample, 300)!;
    const b = keySamplePng(ENTRIES[1].sample, 300)!;
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(false);
    expect(Buffer.from(keySamplePng(ENTRIES[0].sample, 300)!).equals(Buffer.from(a))).toBe(true);
  });

  test("blockKeyEntries reads entries as the HTML twin keyEntriesOf: label required, bad sample = none", () => {
    expect(blockKeyEntries({})).toBeUndefined();
    expect(blockKeyEntries({ keyEntries: [] })).toBeUndefined();
    expect(blockKeyEntries({ keyEntries: [{ label: " " }, null, "row", { symbol: "data" }] })).toBeUndefined();
    expect(blockKeyEntries({ keyEntries: [ENTRIES[0], { label: "x" }, { symbol: "s", sample: 3, label: "y" }] })).toEqual([
      ENTRIES[0],
      { symbol: "", sample: { kind: "none" }, label: "x" },
      { symbol: "s", sample: { kind: "none" }, label: "y" },
    ]);
  });
});

describe("row 85: DOCX figure fragment with keyEntries", () => {
  test("key paragraph: label KETERANGAN, one decorative sample per entry, every label printed in order", async () => {
    const { frag, logs } = await fragmentWith(ENTRIES);
    const key = keyParagraph(frag.xml);
    expect(textOf(key)).toBe("KETERANGAN   aliran data  ·   kendali  ·   subjek utama  ·   sekunder");
    const drawings = sampleDrawings(key);
    expect(drawings).toHaveLength(ENTRIES.length);
    for (const d of drawings) {
      expect(d).toContain("<wp:inline");
      expect(d).not.toContain("<wp:anchor");
      expect(d).toMatch(/<adec:decorative [^>]*val="1"/);
      expect(d).toContain('descr=""');
      expect(d).toMatch(/r:embed="rIdFig[0-9a-f]{32}"/);
      expect(d).toContain(`cx="${Math.round(KEY_SAMPLE_MM * 36000)}"`);
      expect(d).toContain(`cy="${Math.round(KEY_SAMPLE_HEIGHT_MM * 36000)}"`);
    }
    // Every sample's part is in the fragment media (figure PNG + 4 distinct samples).
    for (const d of drawings) {
      const hex = /rIdFig([0-9a-f]{32})/.exec(d)![1];
      expect(frag.media!.some((m) => m.name === `fig-${hex}.png`)).toBe(true);
    }
    expect(frag.media!.length).toBe(1 + ENTRIES.length);
    expect(logs.filter((l) => l.code === KEY_SAMPLE_TEXT_ONLY)).toHaveLength(0);
    // The figure picture itself is not a key sample (it keeps its alt text).
    expect(sampleDrawings(frag.xml)).toHaveLength(ENTRIES.length);
  });

  test("equal samples share one media part", async () => {
    const twice = [ENTRIES[0], { ...ENTRIES[0], label: "aliran data lain" }];
    const { frag } = await fragmentWith(twice);
    expect(sampleDrawings(keyParagraph(frag.xml))).toHaveLength(2);
    expect(frag.media!.length).toBe(2);
  });

  test("EN document: label KEY and the EN decorative name", async () => {
    const { frag } = await fragmentWith(ENTRIES, "EN");
    const key = keyParagraph(frag.xml, "KEY");
    expect(sampleDrawings(key, "EN")).toHaveLength(ENTRIES.length);
  });

  test("fallback: a library glyph or an unknown line style prints text only and logs KEY_SAMPLE_TEXT_ONLY", async () => {
    const entries: PageKeyEntry[] = [
      ENTRIES[0],
      { symbol: "iec:battery", sample: { kind: "glyph", symbol: "iec:battery" }, label: "iec:battery = baterai (IEC 60617)" },
      { symbol: "odd", sample: { kind: "line", edgeKind: "bogus" as never }, label: "garis lain" },
    ];
    const { frag, logs } = await fragmentWith(entries);
    const key = keyParagraph(frag.xml);
    expect(sampleDrawings(key)).toHaveLength(1);
    expect(textOf(key)).toBe("KETERANGAN   aliran data  ·  iec:battery = baterai (IEC 60617)  ·  garis lain");
    const warns = logs.filter((l) => l.code === KEY_SAMPLE_TEXT_ONLY);
    expect(warns).toHaveLength(1);
    expect(warns[0].level).toBe("warn");
    expect(warns[0].message).toContain("iec:battery");
    expect(warns[0].message).toContain("odd");
  });

  test("text-only entries by design (sample none) and mark glyphs log nothing; the mark glyph is printed", async () => {
    const entries: PageKeyEntry[] = [
      { symbol: "PEMASOK", sample: { kind: "glyph", symbol: "◇" }, label: "PEMASOK" },
      { symbol: "", sample: { kind: "none" }, label: "baris penulis" },
    ];
    const { frag, logs } = await fragmentWith(entries);
    const key = keyParagraph(frag.xml);
    expect(sampleDrawings(key)).toHaveLength(0);
    expect(textOf(key)).toBe("KETERANGAN  ◇ PEMASOK  ·  baris penulis");
    expect(logs.filter((l) => l.code === KEY_SAMPLE_TEXT_ONLY)).toHaveLength(0);
  });

  test("a mark given by glyph only (sample symbol) is found too", async () => {
    const { frag } = await fragmentWith([{ symbol: "", sample: { kind: "glyph", symbol: "◫" }, label: "pustaka" }]);
    expect(textOf(keyParagraph(frag.xml))).toBe("KETERANGAN  ◫ pustaka");
  });

  test("without keyEntries the key row is the 1.3.6 text row: no sample, only the figure media", async () => {
    const { frag } = await fragmentWith(undefined);
    expect(sampleDrawings(frag.xml)).toHaveLength(0);
    expect(frag.media!.length).toBe(1);
  });
});

describe("row 85: printed title line (D-F4, OQ-4 A; HTML twin row 84 figureTitleLine)", () => {
  async function captionWith(mutate: (content: Record<string, any>) => void) {
    const snap = terbit("ID");
    const block = firstDiagram(snap);
    const content = block.content as unknown as Record<string, any>;
    mutate(content);
    const { ctx } = makeCtx(snap, await canonicalTemplate());
    const frag = renderDiagramFigure(block, ctx as RenderContext);
    return { caption: textOf(paragraphs(frag.xml)[0]), frag };
  }
  // The fixture's first diagram: spec.title equals the caption sentence (a 1.3.6 snapshot).
  const SENTENCE = "Jaringan pemantauan menghubungkan sensor lantai ke server pusat lewat dua sakelar.";
  const TITLE = "Jaringan pemantauan lantai 3 dan server pusat.";

  test("an authored spec title replaces the printed caption sentence; label, separator and alt text stay", async () => {
    const before = await captionWith(() => {});
    expect(before.caption.endsWith(SENTENCE)).toBe(true);
    const after = await captionWith((c) => {
      c.spec.title = TITLE;
    });
    const lead = before.caption.slice(0, -SENTENCE.length);
    expect(after.caption).toBe(lead + TITLE);
    // The picture's alt text still comes from the caption (block caption stays the list-of-figures entry).
    expect(after.frag.xml).toContain(SENTENCE);
    // The internal `titleLine` field wins as on the HTML page.
    const own = await captionWith((c) => {
      c.titleLine = "Baris judul internal.";
    });
    expect(own.caption).toBe(lead + "Baris judul internal.");
  });

  test("a title equal to the caption, no title, or titleSource caption: caption fragment byte-identical", async () => {
    const base = await captionWith(() => {});
    const noTitle = await captionWith((c) => {
      delete c.spec.title;
    });
    expect(noTitle.frag.xml).toBe(base.frag.xml);
    const fromCaption = await captionWith((c) => {
      c.spec.title = TITLE;
      c.spec.titleSource = "caption";
    });
    expect(fromCaption.frag.xml).toBe(base.frag.xml);
  });
});

describe("row 85: assembled DOCX", () => {
  test("word/document.xml has one sample per entry; parts and relationships exist; ids renumbered unique", async () => {
    const snap = terbit("ID");
    (firstDiagram(snap).content as unknown as { keyEntries: unknown }).keyEntries = ENTRIES;
    const { ctx } = makeCtx(snap, await canonicalTemplate());
    const detail = await assembleDocxDetailed(ctx);
    const parts = unzip(detail.bytes);
    const doc = partText(parts, "word/document.xml");
    const key = keyParagraph(doc);
    const drawings = sampleDrawings(key);
    expect(drawings).toHaveLength(ENTRIES.length);
    const rels = partText(parts, "word/_rels/document.xml.rels");
    for (const d of drawings) {
      const hex = /rIdFig([0-9a-f]{32})/.exec(d)![1];
      expect(Object.keys(parts)).toContain(`word/media/fig-${hex}.png`);
      expect(rels).toContain(`Id="rIdFig${hex}"`);
    }
    const ids = [...doc.matchAll(/<wp:docPr\b[^>]*\sid="(\d+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(ids.length);
  });
});
