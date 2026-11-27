// Swarm 1.3.7 row 43 (spec F F10b, reconciliation OQ-2, owner consent U7: detection only, reflow in 1.3.8).
// (1) DOCX keep chain: caption, picture(s) and KUNCI carry keepNext + keepLines, the SUMBER line keepLines only, so the
//     source line cannot be orphaned from its figure on the next page; a template or block format cannot remove it;
//     body text gets neither. (2) PAGE_NEAR_EMPTY: a page below PAGE_FILL_MIN (0.5) before a figure page is a notice
//     (log level warn, no throw), never a refusal; at or above 0.5, or before text, nothing.
import { useStudioEnv } from "../ported/_env";
useStudioEnv();
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { NormBlock, NormDocSnapshot, RenderContext, ResolvedTemplate } from "@/lib/studio/contract";
import { assembleDocxDetailed } from "@/lib/studio/engine/docx/assemble";
import { renderDiagramFigure, renderChartFigure } from "@/lib/studio/engine/docx/figures/figure";
import { keepFigureChain } from "@/lib/studio/engine/docx/figures/defaults";
import { PAGE_FILL_MIN, PAGE_NEAR_EMPTY, logPageNearEmpty, pageNearEmptyNotices } from "@/lib/studio/engine/docx/figures/page-fill";
import { inlinePlain } from "@/lib/studio/engine/docx/package/xml";
import { canonicalTemplate, loadFixtureDoc, makeCtx, partText, snapshotOf, unzip } from "../ported/renderers/_kit";

const paragraphs = (xml: string): string[] => [...xml.matchAll(/<w:p(?:\s[^>]*)?>[\s\S]*?<\/w:p>/g)].map((m) => m[0]);
const pPr = (p: string): string => /<w:pPr>[\s\S]*?<\/w:pPr>/.exec(p)?.[0] ?? "";
const keepNext = (p: string): boolean => /<w:keepNext\/>/.test(pPr(p));
const keepLines = (p: string): boolean => /<w:keepLines\/>/.test(pPr(p));

function terbit(): NormDocSnapshot {
  return snapshotOf(JSON.parse(JSON.stringify(loadFixtureDoc("doc_terbit_report"))));
}

function blockOfType(snap: NormDocSnapshot, type: string): NormBlock {
  const b = snap.blocks.find((x) => x.type === type);
  if (!b) throw new Error(`fixture has no ${type} block`);
  return b;
}

async function figureParagraphs(type: "diagram" | "chart", tplEdit?: (t: ResolvedTemplate) => ResolvedTemplate, blockEdit?: (b: NormBlock) => void) {
  const snap = terbit();
  const block = blockOfType(snap, type);
  blockEdit?.(block);
  const base = await canonicalTemplate();
  const { ctx, logs } = makeCtx(snap, tplEdit ? tplEdit(base) : base);
  const render = type === "diagram" ? renderDiagramFigure : renderChartFigure;
  return { paras: paragraphs(render(block, ctx as RenderContext).xml), logs };
}

describe("row 43: DOCX figure keep chain (F10b)", () => {
  for (const type of ["diagram", "chart"] as const) {
    test(`${type}: caption, picture and key keepNext + keepLines; SUMBER keepLines only`, async () => {
      const { paras } = await figureParagraphs(type);
      expect(paras.length).toBeGreaterThanOrEqual(3);
      const last = paras[paras.length - 1];
      expect(last).toContain("SUMBER");
      for (const p of paras.slice(0, -1)) {
        expect(keepNext(p)).toBe(true);
        expect(keepLines(p)).toBe(true);
      }
      expect(paras.some((p) => p.includes("<w:drawing>"))).toBe(true);
      expect(keepLines(last)).toBe(true);
      expect(keepNext(last)).toBe(false);
    });
  }

  test("a template that writes the role `para` whole without keepNext cannot break the chain", async () => {
    const strip = (t: ResolvedTemplate): ResolvedTemplate => ({
      ...t,
      roleFormats: {
        ...t.roleFormats,
        caption: { para: { spacingBeforeTw: 120, keepNext: false } },
        "figure.paragraph": { para: { spacingBeforeTw: 0, keepNext: false } },
        "figure.keyRow": { para: { spacingBeforeTw: 0 } },
        "figure.source": { para: { spacingBeforeTw: 0 } },
      },
    });
    const { paras } = await figureParagraphs("diagram", strip);
    for (const p of paras.slice(0, -1)) expect(keepNext(p)).toBe(true);
    expect(keepNext(paras[paras.length - 1])).toBe(false);
    expect(keepLines(paras[paras.length - 1])).toBe(true);
  });

  test("a block paragraph format with keepNext false does not detach the picture from its source", async () => {
    const { paras } = await figureParagraphs("diagram", undefined, (b) => {
      (b.content as unknown as { paragraphFormat: unknown }).paragraphFormat = { keepNext: false };
    });
    const pic = paras.find((p) => p.includes("<w:drawing>"))!;
    expect(keepNext(pic)).toBe(true);
  });

  test("keepFigureChain: chain paragraphs get both, the last one keepLines only, other attributes kept", () => {
    expect(keepFigureChain({ spacingAfterTw: 48 }, false)).toEqual({ spacingAfterTw: 48, keepNext: true, keepLines: true });
    expect(keepFigureChain({ spacingAfterTw: 0 }, true)).toEqual({ spacingAfterTw: 0, keepLines: true });
    expect(keepFigureChain(undefined, true)).toEqual({ keepLines: true });
  });

  test("assembled DOCX: body text paragraphs carry neither keepNext nor keepLines; SUMBER lines never keepNext", async () => {
    const snap = terbit();
    const { ctx } = makeCtx(snap, await canonicalTemplate());
    const doc = partText(unzip((await assembleDocxDetailed(ctx)).bytes), "word/document.xml");
    const all = paragraphs(doc);
    const bodies = snap.blocks
      .filter((b) => b.type === "paragraph")
      .filter((b) => !(b.content as unknown as { role?: string }).role)
      .map((b) => inlinePlain(b.content as unknown as Parameters<typeof inlinePlain>[0]).slice(0, 24))
      .filter((t) => t.trim().length > 8);
    expect(bodies.length).toBeGreaterThan(0);
    const textOf = (p: string) => [...p.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("");
    for (const t of bodies) {
      const p = all.find((x) => textOf(x).includes(t.replace(/&/g, "&amp;")));
      expect(p, `body paragraph "${t}"`).toBeDefined();
      expect(keepNext(p!)).toBe(false);
      expect(keepLines(p!)).toBe(false);
    }
    // Figure SUMBER lines: the paragraph before is the picture or the key row (table source lines are not row 43's).
    const sources = all.filter(
      (p, i) => textOf(p).startsWith("SUMBER") && i > 0 && (all[i - 1].includes("<w:drawing>") || /^(KETERANGAN|KUNCI)/.test(textOf(all[i - 1]))),
    );
    expect(sources.length).toBeGreaterThanOrEqual(3);
    for (const s of sources) {
      expect(keepNext(s)).toBe(false);
      expect(keepLines(s)).toBe(true);
    }
  });
});

describe("row 43: PAGE_NEAR_EMPTY notice (detection only)", () => {
  const fig = { label: "Gambar 2.1", address: "D-2.1" };

  test("PAGE_FILL_MIN is 0.5", () => {
    expect(PAGE_FILL_MIN).toBe(0.5);
  });

  test("fires below 0.5 before a figure page, names the figure and gives advice", () => {
    const n = pageNearEmptyNotices([{ page: 3, fill: 0.31, nextFigure: fig }, { page: 4, fill: 0.9 }]);
    expect(n).toHaveLength(1);
    expect(n[0]).toMatchObject({ code: PAGE_NEAR_EMPTY, severity: "notice", page: 3, figure: "Gambar 2.1", address: "D-2.1" });
    expect(n[0].message).toContain("Gambar 2.1");
    expect(n[0].message).toContain("pindahkan gambar setelah paragraf berikutnya atau pakai lebar teks 128 mm");
    expect(pageNearEmptyNotices([{ page: 3, fill: 0.31, nextFigure: fig }], "EN")[0].message).toContain("128 mm text width");
  });

  test("silent at or above 0.5, before text, and for invalid fills", () => {
    expect(pageNearEmptyNotices([{ page: 1, fill: 0.5, nextFigure: fig }])).toEqual([]);
    expect(pageNearEmptyNotices([{ page: 1, fill: 0.8, nextFigure: fig }])).toEqual([]);
    expect(pageNearEmptyNotices([{ page: 1, fill: 0.1 }])).toEqual([]);
    expect(pageNearEmptyNotices([{ page: 1, fill: Number.NaN, nextFigure: fig }])).toEqual([]);
    expect(pageNearEmptyNotices([{ page: 1, fill: -1, nextFigure: fig }])).toEqual([]);
  });

  test("is a notice, not a refusal: logged at warn, never thrown, nothing at error level", () => {
    const logs: Array<{ level: string; code?: string; address?: string }> = [];
    const notices = pageNearEmptyNotices([{ page: 2, fill: 0.2, nextFigure: fig }]);
    expect(() => logPageNearEmpty({ log: (e) => logs.push(e), fixedDate: "2026-11-23" }, notices)).not.toThrow();
    expect(logs).toEqual([expect.objectContaining({ level: "warn", code: PAGE_NEAR_EMPTY, address: "D-2.1" })]);
    expect(logs.some((l) => l.level === "error")).toBe(false);
  });

  test("no reflow code path: the detection module and the figure renderer do not move content", () => {
    const dir = path.resolve(import.meta.dir, "../../vendor/src/lib/studio/engine/docx/figures");
    const src = readdirSync(dir)
      .filter((f) => f.endsWith(".ts"))
      .map((f) => readFileSync(path.join(dir, f), "utf8"))
      .join("\n");
    expect(/\breflow[A-Za-z]*\s*\(/.test(src)).toBe(false);
    expect(/pageBreakBefore/.test(src)).toBe(false);
  });
});
