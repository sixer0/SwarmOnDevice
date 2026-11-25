// Swarm 1.3.8 row 77b (H138-07, U7 OQ-2; spec DIAG 5.2 limits 4-5, 5.5 F-RF5/F-RF6): the reflow wiring in
// services/render/pure/render.ts. Chromium cannot run under bun, so the print is stubbed with synthetic Skia-like PDFs
// (the same form as row 43b's writer) and HTML assembly is stubbed to record the reordered snapshot it is given.
import { useStudioEnv } from "../ported/_env";
useStudioEnv();
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";
import type { LayoutMetrics, NormDocSnapshot, RenderLogEntry } from "@/lib/studio/contract";
import { PAGE_NEAR_EMPTY, PAGE_REFLOWED, logPageReflowed, pageReflowedNotices } from "@/lib/studio/engine/docx/figures/page-fill";
import { notePageFill } from "@/lib/studio/services/render/pdf-page-fill";
import type { HtmlPdfResult } from "@/lib/studio/services/render/pdf";
import { createDetachedJob } from "@/lib/studio/services/render/pure/job";
import { reflowNearEmptyPages } from "@/lib/studio/services/render/pure/render";

// ── Skia-like PDF writer (row 43b form, trimmed) ────────────────────────────────────────────────────────────────
const PX = 96 / 25.4;
type Line = { yMm: number; text: string };
type Page = { lines?: Line[]; boxes?: Array<{ yMm: number; hMm: number }> };
const hex4 = (c: number) => c.toString(16).toUpperCase().padStart(4, "0");
function textOps(l: Line, size = 14.67): string {
  const parts = ["BT", `/F4 ${size} Tf`, `1 0 0 -1 91 ${(l.yMm * PX).toFixed(3)} Tm`];
  [...l.text].forEach((ch, i) => parts.push(`${i === 0 ? "" : `${(size * 0.55).toFixed(4)} 0 Td `}<${hex4(ch.codePointAt(0)!)}> Tj`));
  parts.push("ET");
  return parts.join("\n");
}
function pageContent(p: Page): string {
  const out = [".23999999 0 0 -.23999999 0 841.91998 cm", "q", "3.125 0 0 3.125 0 0 cm", ".9882 .9882 .9843 rg", "0 0 794 1123 re", "f"];
  for (const b of p.boxes ?? []) out.push(".2 .3 .4 rg", `${(30 * PX).toFixed(2)} ${(b.yMm * PX).toFixed(2)} ${(120 * PX).toFixed(2)} ${(b.hMm * PX).toFixed(2)} re`, "f");
  for (const l of p.lines ?? []) out.push(".06 .08 .09 rg", textOps(l));
  out.push("Q");
  return out.join("\n");
}
function skiaPdf(pages: Page[]): Uint8Array {
  const chunks: Buffer[] = [];
  const offsets: number[] = [];
  let size = 0;
  const emit = (b: Buffer) => void (chunks.push(b), (size += b.length));
  const obj = (n: number, body: string, stream?: Buffer) => {
    offsets[n] = size;
    if (!stream) return emit(Buffer.from(`${n} 0 obj\n${body}\nendobj\n`, "latin1"));
    emit(Buffer.from(`${n} 0 obj\n${body.replace(">>", `\n/Length ${stream.length}>>`)} stream\n`, "latin1"));
    emit(stream);
    emit(Buffer.from("\nendstream\nendobj\n", "latin1"));
  };
  emit(Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1"));
  const cmap = "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n1 beginbfrange\n<0020> <007E> <0020>\nendbfrange\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend";
  obj(1, "<</Type /Catalog\n/Pages 2 0 R>>");
  obj(3, "<</Type /Font\n/Subtype /Type0\n/BaseFont /AAAAAA+IBMPlexSans\n/Encoding /Identity-H\n/ToUnicode 4 0 R>>");
  obj(4, "<</Filter /FlateDecode>>", deflateSync(Buffer.from(cmap, "latin1")));
  const kids: number[] = [];
  pages.forEach((p, i) => {
    const n = 10 + i * 2;
    kids.push(n);
    obj(n, `<</Type /Page\n/Resources <</ProcSet [/PDF /Text]\n/Font <</F4 3 0 R>>>>\n/MediaBox [0 0 594.95996 841.91998]\n/Contents ${n + 1} 0 R\n/Parent 2 0 R>>`);
    obj(n + 1, "<</Filter /FlateDecode>>", deflateSync(Buffer.from(pageContent(p), "latin1")));
  });
  obj(2, `<</Type /Pages\n/Count ${pages.length}\n/Kids [${kids.map((k) => `${k} 0 R`).join(" ")}]>>`);
  const xref = size;
  const max = Math.max(...Object.keys(offsets).map(Number));
  let x = `xref\n0 ${max + 1}\n0000000000 65535 f \n`;
  for (let n = 1; n <= max; n++) x += offsets[n] === undefined ? "0000000000 65535 f \n" : `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  emit(Buffer.from(`${x}trailer\n<</Size ${max + 1}\n/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`, "latin1"));
  return new Uint8Array(Buffer.concat(chunks));
}
const prose = (fromMm: number, toMm: number): Line[] => {
  const out: Line[] = [];
  for (let y = fromMm + 3.6; y + 1.2 <= toMm; y += 4.8) out.push({ yMm: y, text: `Teks isi paragraf ${out.length + 1}` });
  return out;
};
const FIG_PAGE: Page = { lines: [{ yMm: 29.6, text: "GAMBAR 5.1 Diagram utama" }, { yMm: 263, text: "SUMBER Data uji" }], boxes: [{ yMm: 36, hMm: 220 }] };
/** First print: page 1 is about 15 % full before Gambar 5.1 (page 2), page 3 text. */
const FIRST = [{ lines: prose(26, 64) }, FIG_PAGE, { lines: prose(26, 272) }];
/** Second print, kept: page 1 about 60 % full, same page count. */
const FILLED = [{ lines: prose(26, 175) }, FIG_PAGE, { lines: prose(26, 200) }];
/** Second print, reverted: one page more. */
const LONGER = [{ lines: prose(26, 175) }, FIG_PAGE, { lines: prose(26, 272) }, { lines: prose(26, 60) }];
/** Second print, reverted: page 1 still under half. */
const STILL = [{ lines: prose(26, 100) }, FIG_PAGE, { lines: prose(26, 272) }];

const HTML = (tag: string) =>
  `<!doctype html><html><head><style>@page{size:210mm 297mm;margin:25.9997mm 20.0025mm 24.0065mm 24.0065mm}</style></head><body data-tag="${tag}"><section class="st-unit">` +
  `<p>teks</p><figure class="st-figure st-figure-diagram" data-address="5.1.6" data-block-type="diagram" data-figure="Gambar 5.1" style="margin:0;break-inside:avoid"></figure>` +
  `</section></body></html>`;

const pdfResult = (pages: Page[]): HtmlPdfResult => ({ pdf: skiaPdf(pages), pageCount: pages.length, durationMs: 1 });

function blk(ordinal: number, type: string, address: string, extra: Record<string, unknown> = {}) {
  return { blockId: `b${ordinal}`, address, unitKey: "5", type, ordinal, content: { type }, textPlain: "", contentSha256: "x", ...extra };
}
/** Section 5.1: paragraph, Gambar 5.1 at 5.1.6, three paragraphs, then a heading-like section. */
const SNAP = {
  blocks: [
    blk(1, "section", "5.1"),
    blk(2, "paragraph", "5.1.5"),
    blk(3, "diagram", "5.1.6", { artifactLabel: "Gambar 5.1" }),
    blk(4, "paragraph", "5.1.7", { textPlain: "a".repeat(150) }),
    blk(5, "paragraph", "5.1.8", { textPlain: "b".repeat(150) }),
    blk(6, "paragraph", "5.1.9", { textPlain: "c".repeat(9000) }),
    blk(7, "section", "5.2"),
  ],
} as unknown as NormDocSnapshot;

/** measureLayout-shaped heights: 30 and 40 mm fit the gap, 200 mm does not -> k = 2. */
const LAYOUT: Pick<LayoutMetrics, "elements"> = {
  elements: [
    ["5.1.7", 20, 30],
    ["5.1.8", 50, 40],
    ["5.1.9", 90, 200],
  ].map(([address, y, h]) => ({ kind: "text", address: address as string, xMm: 25, yMm: y as number, widthMm: 128, heightMm: h as number })),
};

function rig(second: Page[] | Error, o: { measure?: "ok" | "throw" | "none" } = {}) {
  const calls = { print: 0, measure: 0, assembled: [] as NormDocSnapshot[] };
  const deps = {
    print: async (_h: string) => {
      calls.print++;
      if (second instanceof Error) throw second;
      return pdfResult(second);
    },
    measure:
      o.measure === "none"
        ? undefined
        : async (_h: string) => {
            calls.measure++;
            if (o.measure === "throw") throw new Error("no chromium");
            return LAYOUT;
          },
    assemble: async (s: NormDocSnapshot) => {
      calls.assembled.push(s);
      return HTML("second");
    },
  };
  const job = createDetachedJob(["PDF"]);
  const messages = () => job.log.snapshot().entries.map((e) => e.message);
  return { calls, deps, job, messages };
}
const first = () => ({ html: HTML("first"), r: pdfResult(FIRST) });
const order = (s: NormDocSnapshot) => [...s.blocks].sort((a, b) => a.ordinal - b.ordinal).map((b) => b.address);
function capture() {
  const entries: RenderLogEntry[] = [];
  return { entries, ctx: { log: (e: RenderLogEntry) => void entries.push(e), fixedDate: "2026-11-25" } };
}

describe("row 77b: page reflow wiring (accept or revert)", () => {
  test("F-RF5 accept: the second print fills page 1 to about 60 %, same page count -> reflowed pair kept, PAGE_REFLOWED, no PAGE_NEAR_EMPTY", async () => {
    const { calls, deps, job, messages } = rig(FILLED);
    const out = await reflowNearEmptyPages(first(), SNAP, deps, job.log);
    expect(calls.print).toBe(1);
    expect(calls.measure).toBe(1);
    expect(out.html).toBe(HTML("second"));
    expect(out.r.pageCount).toBe(3);
    expect(out.reflowed).toBeDefined();
    expect(order(out.reflowed!)).toEqual(["5.1", "5.1.5", "5.1.7", "5.1.8", "5.1.6", "5.1.9", "5.2"]);
    expect(order(SNAP)).toEqual(["5.1", "5.1.5", "5.1.6", "5.1.7", "5.1.8", "5.1.9", "5.2"]); // input untouched
    expect(out.moves.map((m) => [m.page, m.figure, m.k, m.address])).toEqual([[1, "Gambar 5.1", 2, "5.1.6"]]);
    expect(out.moves[0].fill).toBeGreaterThanOrEqual(0.5);
    expect(messages().some((m) => m.startsWith("page reflow kept: 1 figure(s) moved"))).toBe(true);
    // what render.ts then does with the kept pair
    const { entries, ctx } = capture();
    expect(notePageFill(ctx, out.r.pdf, out.html, "ID")).toEqual([]);
    logPageReflowed(ctx, pageReflowedNotices(out.moves, "ID", true));
    expect(entries.map((e) => e.code)).toEqual([PAGE_REFLOWED]);
    expect(entries[0].level).toBe("warn");
    expect(entries[0].address).toBe("5.1.6");
    expect(entries[0].message).toMatch(/halaman 1: Gambar 5\.1 dipindah setelah 2 paragraf agar halaman terisi \d+%; urutan di dokumen Studio tidak berubah; DOCX memakai urutan yang sama/);
  });

  test("F-RF6 revert: the second print adds a page -> first pair kept, PAGE_NEAR_EMPTY reported as in 1.3.7", async () => {
    const f = first();
    const { calls, deps, job, messages } = rig(LONGER);
    const out = await reflowNearEmptyPages(f, SNAP, deps, job.log);
    expect(calls.print).toBe(1);
    expect(out.html).toBe(f.html);
    expect(out.r).toBe(f.r);
    expect(out.reflowed).toBeUndefined();
    expect(out.moves).toEqual([]);
    expect(messages().some((m) => m.includes("page reflow reverted: the page count rose from 3 to 4"))).toBe(true);
    const { entries, ctx } = capture();
    const n = notePageFill(ctx, out.r.pdf, out.html, "ID")!;
    expect(n.map((x) => [x.page, x.figure])).toEqual([[1, "Gambar 5.1"]]);
    expect(entries.map((e) => e.code)).toEqual([PAGE_NEAR_EMPTY]);
  });

  test("revert: the planned page is still under half full", async () => {
    const f = first();
    const { deps, job, messages } = rig(STILL);
    const out = await reflowNearEmptyPages(f, SNAP, deps, job.log);
    expect(out.r).toBe(f.r);
    expect(out.moves).toEqual([]);
    expect(messages().some((m) => m.includes("still or newly near-empty before GAMBAR 5.1"))).toBe(true);
  });

  test("revert: a failing second print keeps the first pair and never throws", async () => {
    const f = first();
    const { deps, job, messages } = rig(new Error("bridge gone"));
    const out = await reflowNearEmptyPages(f, SNAP, deps, job.log);
    expect(out.r).toBe(f.r);
    expect(out.reflowed).toBeUndefined();
    expect(messages().some((m) => m.includes("page reflow reverted: bridge gone"))).toBe(true);
  });

  test("no near-empty page: no measure, no assembly, no second print", async () => {
    const { calls, deps, job } = rig(FILLED);
    const f = { html: HTML("first"), r: pdfResult(FILLED) };
    const out = await reflowNearEmptyPages(f, SNAP, deps, job.log);
    expect([calls.measure, calls.assembled.length, calls.print]).toEqual([0, 0, 0]);
    expect(out.r).toBe(f.r);
  });

  test("measure fails or is off: the textPlain estimate plans the move (row 77a caveat seam)", async () => {
    for (const measure of ["throw", "none"] as const) {
      const { calls, deps, job } = rig(FILLED, { measure });
      const out = await reflowNearEmptyPages(first(), SNAP, deps, job.log);
      expect(calls.print).toBe(1);
      expect(out.moves.map((m) => m.k)).toEqual([2]);
    }
  });

  test("EN notice text, without DOCX", () => {
    const [n] = pageReflowedNotices([{ page: 4, fill: 0.62, figure: "Figure 2.1", k: 3 }], "EN");
    expect(n.code).toBe(PAGE_REFLOWED);
    expect(n.severity).toBe("notice");
    expect(n.message).toBe("page 4: Figure 2.1 moved after 3 paragraph(s) so the page is 62% full; the order in the Studio document is unchanged");
  });

  test("render.ts wiring: reflow runs before the pair is pushed; the row 43b pin lines keep their text", () => {
    const render = readFileSync(path.resolve(import.meta.dir, "../../vendor/src/lib/studio/services/render/pure/render.ts"), "utf8");
    const flow = render.indexOf("const flow = await reflowNearEmptyPages(");
    const push = render.indexOf('push("PDF", r.pdf);');
    const note = render.indexOf("notePageFill(ctx, r.pdf, html, wrapperLangOf(meta));", push);
    expect(flow).toBeGreaterThan(0);
    expect(push).toBeGreaterThan(flow);
    expect(note).toBeGreaterThan(push);
    expect(render.indexOf("logPageReflowed(ctx, pageReflowedNotices(flow.moves", note)).toBeGreaterThan(note);
  });
});
