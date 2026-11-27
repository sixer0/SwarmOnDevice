// Swarm 1.3.7 row 43b (controller decision C36, owner consent OQ-2 / U7: DETECT and REPORT, reflow in 1.3.8).
// The live source of PAGE_NEAR_EMPTY: the printed PDF (read with V/services/render/pdf-page-fill.ts, node:zlib only)
// plus the same job's HTML (@page margins, <figure data-figure>). The render path logs the notices (notePageFill, called
// by services/render/pure/render.ts after the PDF print); the studio_render wrapper adds one `page fill:` block to its
// reply (pageFillLines). Never a refusal.
// Fixtures: PDFs written here in the form Skia/PDF (Chromium printToPDF) writes them: classic xref, FlateDecode page
// streams, px-to-pt flip matrix, Type0 fonts with a ToUnicode CMap, one Td per glyph, a full-page background fill,
// running head and register in the margins. Real Chromium cannot run under bun; the real-sample test at the end reads
// Studio renders printed by Swarm's Electron bridge (docs/2026-11-17 guided test) when they are on disk.
import { useStudioEnv } from "../ported/_env";
useStudioEnv();
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { deflateSync } from "node:zlib";
import type { RenderLogEntry } from "@/lib/studio/contract";
import { PAGE_NEAR_EMPTY } from "@/lib/studio/engine/docx/figures/page-fill";
import {
  htmlFigures,
  notePageFill,
  PAGE_FILL_UNMEASURED,
  pageMarginsMm,
  pdfPageFills,
  readPdfPageGeometry,
} from "@/lib/studio/services/render/pdf-page-fill";
import { pageFillLines, renderVerifyWrapper } from "../../src/mcp-host/verify/render-wrapper.ts";

// ── Skia-like PDF writer ─────────────────────────────────────────────────────────────────────────────────────────

const PX = 96 / 25.4; // CSS px per mm (the content stream works in CSS px, as Skia's does)
type Line = { yMm: number; text: string; sizePx?: number };
type Box = { yMm: number; hMm: number; xMm?: number; wMm?: number };
type Page = { lines?: Line[]; boxes?: Box[] };

const hex4 = (c: number) => c.toString(16).toUpperCase().padStart(4, "0");

/** One glyph per Tj with a Td advance, Type0 2-byte codes = Unicode code points (the ToUnicode maps them back). */
function textOps(x: number, l: Line, font = "F4"): string {
  const size = l.sizePx ?? 14.67;
  const parts = [`BT`, `/${font} ${size} Tf`, `1 0 0 -1 ${x.toFixed(3)} ${(l.yMm * PX).toFixed(3)} Tm`];
  [...l.text].forEach((ch, i) => parts.push(`${i === 0 ? "" : `${(size * 0.55).toFixed(4)} 0 Td `}<${hex4(ch.codePointAt(0)!)}> Tj`));
  parts.push("ET");
  return parts.join("\n");
}

function pageContent(p: Page): string {
  const out = [".23999999 0 0 -.23999999 0 841.91998 cm", "q", "3.125 0 0 3.125 0 0 cm", ".9882 .9882 .9843 rg", "0 0 794 1123 re", "f"];
  // running head (text + rule) and register in the margins: never part of the fill
  out.push(textOps(91, { yMm: 15.3, text: "PT CONTOH · LAP", sizePx: 8.66 }), "91 60 612 1 re", "f");
  out.push(textOps(91, { yMm: 279.4, text: "LEMBAR 1 DARI 3", sizePx: 8 }));
  for (const b of p.boxes ?? []) out.push(".2 .3 .4 rg", `${((b.xMm ?? 30) * PX).toFixed(2)} ${(b.yMm * PX).toFixed(2)} ${((b.wMm ?? 120) * PX).toFixed(2)} ${(b.hMm * PX).toFixed(2)} re`, "f");
  for (const l of p.lines ?? []) out.push(".06 .08 .09 rg", textOps(91, l));
  out.push("Q");
  return out.join("\n");
}

/** A classic-xref PDF with FlateDecode page streams, as Skia/PDF writes it. */
function skiaPdf(pages: Page[], o: { objStm?: boolean } = {}): Uint8Array {
  const chunks: Buffer[] = [];
  const offsets: number[] = [];
  let size = 0;
  const emit = (b: Buffer) => {
    chunks.push(b);
    size += b.length;
  };
  const obj = (n: number, body: string, stream?: Buffer) => {
    offsets[n] = size;
    if (stream) {
      emit(Buffer.from(`${n} 0 obj\n${body.replace(">>", `\n/Length ${stream.length}>>`)} stream\n`, "latin1"));
      emit(stream);
      emit(Buffer.from("\nendstream\nendobj\n", "latin1"));
    } else emit(Buffer.from(`${n} 0 obj\n${body}\nendobj\n`, "latin1"));
  };
  emit(Buffer.from("%PDF-1.4\n%\xe2\xe3\xcf\xd3\n", "latin1"));
  const cmap = "/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n1 begincodespacerange\n<0000> <FFFF>\nendcodespacerange\n2 beginbfrange\n<0020> <007E> <0020>\n<00A0> <00FF> <00A0>\nendbfrange\n1 beginbfchar\n<00B7> <00B7>\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend";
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
  if (o.objStm) obj(90, "<</Type /ObjStm\n/N 0\n/First 0>>", deflateSync(Buffer.from("", "latin1")));
  const xref = size;
  const max = Math.max(...Object.keys(offsets).map(Number));
  let x = `xref\n0 ${max + 1}\n0000000000 65535 f \n`;
  for (let n = 1; n <= max; n++) x += offsets[n] === undefined ? "0000000000 65535 f \n" : `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  emit(Buffer.from(`${x}trailer\n<</Size ${max + 1}\n/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`, "latin1"));
  return new Uint8Array(Buffer.concat(chunks));
}

/** Text lines every 4.8 mm from `fromMm` while they end above `toMm`. */
const prose = (fromMm: number, toMm: number, word = "Teks isi paragraf yang mengalir"): Line[] => {
  const out: Line[] = [];
  for (let y = fromMm + 3.6; y + 1.2 <= toMm; y += 4.8) out.push({ yMm: y, text: `${word} ${out.length + 1}` });
  return out;
};

const HTML = (figs: Array<{ label: string; address?: string }>) =>
  `<!doctype html><html><head><style>@page{size:210mm 297mm;margin:25.9997mm 20.0025mm 24.0065mm 24.0065mm}` +
  `@page{background:#FCFCFB;@top-left{content:"PT CONTOH"}}</style></head><body><section class="st-unit">` +
  figs.map((f) => `<p>teks</p><figure class="st-figure st-figure-diagram"${f.address ? ` data-address="${f.address}"` : ""} data-block-type="diagram" data-figure="${f.label}" style="margin:0;break-inside:avoid"></figure>`).join("") +
  `</section></body></html>`;

const FIG_PAGE: Page = {
  lines: [{ yMm: 29.6, text: "GAMBAR 5.1 Diagram utama arsitektur" }, { yMm: 263, text: "SUMBER Data uji" }],
  boxes: [{ yMm: 36, hMm: 220 }],
};
/** Page 1 stops at 63 mm (the figure did not fit), page 2 is the figure, page 3 text. */
const NEAR_EMPTY_DOC = [{ lines: prose(26, 64) }, FIG_PAGE, { lines: prose(26, 272) }];
/** Page 1 full, page 2 figure, page 3 a short last page (not followed by a figure). */
const NORMAL_DOC = [{ lines: prose(26, 272) }, FIG_PAGE, { lines: prose(26, 120) }];
const FIGS = [{ label: "Gambar 5.1", address: "5.1.6" }];

function capture() {
  const entries: RenderLogEntry[] = [];
  return { entries, ctx: { log: (e: RenderLogEntry) => void entries.push(e), fixedDate: "2026-11-23" } };
}

describe("row 43b: PAGE_NEAR_EMPTY from the printed PDF (detection and report only)", () => {
  test("the reader: pages, text lines (ToUnicode), marks in mm from the top; furniture outside the text block", () => {
    const g = readPdfPageGeometry(skiaPdf(NEAR_EMPTY_DOC))!;
    expect(g.length).toBe(3);
    expect(g[0].widthMm).toBeCloseTo(209.9, 0);
    expect(g[0].heightMm).toBeCloseTo(297, 0);
    expect(g[1].lines.map((l) => l.text)).toContain("GAMBAR 5.1 Diagram utama arsitektur");
    const fig = g[1].marks.find((m) => m.kind === "path" && m.bottom - m.top > 200 && m.bottom - m.top < 290)!;
    expect(fig.top).toBeCloseTo(36, 1);
    expect(fig.bottom).toBeCloseTo(256, 1);
    // the background fill is read (and ignored by the fill rule), the head sits above the 26 mm text block
    expect(g[0].marks.some((m) => m.kind === "path" && m.bottom - m.top > 290)).toBe(true);
    expect(g[0].lines[0].text).toBe("PT CONTOH · LAP");
    expect(g[0].lines[0].bottom).toBeLessThan(26);
    expect(pageMarginsMm(HTML(FIGS))).toEqual({ top: 25.9997, right: 20.0025, bottom: 24.0065, left: 24.0065 });
    expect(htmlFigures(HTML(FIGS))).toEqual([{ label: "Gambar 5.1", address: "5.1.6" }]);
  });

  test("a figure that pushes the next page nearly empty yields ONE PAGE_NEAR_EMPTY notice naming the page and the figure", () => {
    const fills = pdfPageFills(skiaPdf(NEAR_EMPTY_DOC), HTML(FIGS))!;
    expect(fills.map((f) => f.page)).toEqual([1, 2, 3]);
    expect(fills[0].fill).toBeGreaterThan(0.1);
    expect(fills[0].fill).toBeLessThan(0.2);
    expect(fills[0].nextFigure).toEqual({ label: "Gambar 5.1", address: "5.1.6" });
    const { entries, ctx } = capture();
    const notices = notePageFill(ctx, skiaPdf(NEAR_EMPTY_DOC), HTML(FIGS), "ID")!;
    expect(notices.length).toBe(1);
    expect(notices[0]).toMatchObject({ code: PAGE_NEAR_EMPTY, severity: "notice", page: 1, figure: "Gambar 5.1", address: "5.1.6" });
    // 7 lines, last baseline 58.4 mm + descent: (59.4 - 26) / 247 = 14%
    expect(notices[0].message).toStartWith("halaman 1 terisi 14% (< 50%) sebelum Gambar 5.1: pindahkan gambar");
    // logged once at warn (a notice, never an error, never a throw)
    expect(entries).toEqual([{ level: "warn", message: `engine/docx/figures: ${notices[0].message}`, code: PAGE_NEAR_EMPTY, address: "5.1.6", at: "2026-11-23" }]);
  });

  test("a normal document yields none (full page before the figure; a short LAST page is not a fault)", () => {
    const fills = pdfPageFills(skiaPdf(NORMAL_DOC), HTML(FIGS))!;
    expect(fills[0].fill).toBeGreaterThan(0.95);
    expect(fills[0].nextFigure?.label).toBe("Gambar 5.1");
    expect(fills[2].fill).toBeLessThan(0.5);
    const { entries, ctx } = capture();
    expect(notePageFill(ctx, skiaPdf(NORMAL_DOC), HTML(FIGS), "ID")).toEqual([]);
    expect(entries).toEqual([]);
  });

  test("not a figure page: a longer label (Gambar 5.10), prose that starts with the label but has no graphic, a caption far down", () => {
    const longer: Page = { ...FIG_PAGE, lines: [{ yMm: 29.6, text: "GAMBAR 5.10 Lain" }] };
    expect(pdfPageFills(skiaPdf([{ lines: prose(26, 64) }, longer]), HTML(FIGS))![0].nextFigure).toBeUndefined();
    const proseOnly: Page = { lines: [{ yMm: 29.6, text: "Gambar 5.1 menunjukkan susunan" }, ...prose(32, 272)] };
    expect(pdfPageFills(skiaPdf([{ lines: prose(26, 64) }, proseOnly]), HTML(FIGS))![0].nextFigure).toBeUndefined();
    const lowCaption: Page = { lines: [...prose(26, 120), { yMm: 130, text: "GAMBAR 5.1 Diagram" }], boxes: [{ yMm: 136, hMm: 100 }] };
    expect(pdfPageFills(skiaPdf([{ lines: prose(26, 64) }, lowCaption]), HTML(FIGS))![0].nextFigure).toBeUndefined();
    // the longer label is matched when the HTML has it (longest label first)
    const both = [{ label: "Gambar 5.1" }, { label: "Gambar 5.10" }];
    const ten: Page = { ...FIG_PAGE, lines: [{ yMm: 29.6, text: "GAMBAR 5.10 Lain" }] };
    expect(pdfPageFills(skiaPdf([{ lines: prose(26, 64) }, ten]), HTML(both))![0].nextFigure).toEqual({ label: "Gambar 5.10" });
  });

  test("at or above half full before a figure page: no notice (strict < PAGE_FILL_MIN)", () => {
    const { ctx } = capture();
    expect(notePageFill(ctx, skiaPdf([{ lines: prose(26, 160) }, FIG_PAGE]), HTML(FIGS), "EN")).toEqual([]);
    const n = notePageFill(ctx, skiaPdf([{ lines: prose(26, 140) }, FIG_PAGE]), HTML(FIGS), "EN")!;
    expect(n.length).toBe(1);
    expect(n[0].message).toMatch(/^page 1 is 4\d% full \(< 50%\) before Gambar 5\.1: move the figure/);
  });

  test("UNMEASURED, never a refusal: not a PDF, object streams, no @page margins, a broken stream -> null and one info line", () => {
    const cases: Array<[Uint8Array, string]> = [
      [new TextEncoder().encode("not a pdf at all"), HTML(FIGS)],
      [skiaPdf(NEAR_EMPTY_DOC, { objStm: true }), HTML(FIGS)],
      [skiaPdf(NEAR_EMPTY_DOC), "<html><body><figure data-figure=\"Gambar 5.1\"></figure></body></html>"],
      [(() => {
        const b = skiaPdf(NEAR_EMPTY_DOC);
        const s = Buffer.from(b).toString("latin1");
        const at = s.indexOf("stream\n", s.indexOf("11 0 obj")) + 7;
        const c = Buffer.from(b);
        for (let k = at; k < at + 12; k++) c[k] = 0x41; // corrupt the first page stream
        return new Uint8Array(c);
      })(), HTML(FIGS)],
    ];
    for (const [pdf, html] of cases) {
      expect(pdfPageFills(pdf, html)).toBeNull();
      const { entries, ctx } = capture();
      expect(notePageFill(ctx, pdf, html)).toBeNull();
      expect(entries.length).toBe(1);
      expect(entries[0]).toMatchObject({ level: "info", code: PAGE_FILL_UNMEASURED });
    }
  });

  test("studio_render reply (pageFillLines): one `page fill:` block with the notice; none for a normal document or without HTML", () => {
    const logs: Array<{ level: string; source: string; message: string; context?: Record<string, unknown> }> = [];
    const log = (level: "info" | "warn" | "error", source: string, message: string, context?: Record<string, unknown>) => void logs.push({ level, source, message, context });
    const file = (id: string, format: "PDF" | "HTML", bytes: Uint8Array) => ({ id, format, role: "PRIMARY" as const, figureLabel: null, sha256: "a".repeat(64), lintVerdict: null, bytes, absPath: null });
    const html = (figs = FIGS) => new TextEncoder().encode(HTML(figs));
    const lines = pageFillLines([file("o-pdf", "PDF", skiaPdf(NEAR_EMPTY_DOC)), file("o-html", "HTML", html())], { doc: { meta: { language: "EN" } } }, log, "doc-1")!
    expect(lines).toEqual([
      "page fill: 1 page(s) nearly empty before a figure (PAGE_NEAR_EMPTY notice; nothing refused, nothing moved)",
      "  PAGE_NEAR_EMPTY page 1 address=5.1.6: page 1 is 14% full (< 50%) before Gambar 5.1: move the figure after the next paragraph or use the 128 mm text width",
    ]);
    expect(logs).toEqual([{ level: "warn", source: "studio_render.page_fill", message: "PAGE_NEAR_EMPTY on 1 page(s)", context: { documentId: "doc-1", outputId: "o-pdf", pages: [1] } }]);
    expect(pageFillLines([file("o-pdf", "PDF", skiaPdf(NORMAL_DOC)), file("o-html", "HTML", html())], null, log, "doc-1")).toBeNull();
    expect(pageFillLines([file("o-pdf", "PDF", skiaPdf(NEAR_EMPTY_DOC))], null, log, "doc-1")).toBeNull();
    // document text that is not a safe token never reaches the reply text
    // (an attribute value is escaped in Studio HTML; unescaped it is "5.1.6 <x>", not a safe token)
    const odd = [{ label: "Gambar 5.1", address: "5.1.6 &lt;x&gt;" }];
    const oddLines = pageFillLines([file("o-pdf", "PDF", skiaPdf(NEAR_EMPTY_DOC)), file("o-html", "HTML", html(odd))], null, log, "doc-1")!;
    expect(oddLines[1]).toStartWith("  PAGE_NEAR_EMPTY page 1: halaman 1 terisi 14%");
    // unmeasured: info in the host log, no reply line
    logs.length = 0;
    expect(pageFillLines([file("o-pdf", "PDF", new TextEncoder().encode("%PDF-1.4 broken")), file("o-html", "HTML", html())], null, log, "doc-1")).toBeNull();
    expect(logs.map((l) => [l.level, l.source])).toEqual([["info", "studio_render.page_fill"]]);
  });

  test("through wrapper.call: the reply carries the `page fill:` block, verification and isError are as without it", async () => {
    const bytes: Record<string, Uint8Array> = { "o-pdf": skiaPdf(NEAR_EMPTY_DOC), "o-html": new TextEncoder().encode(HTML(FIGS)) };
    const row = (id: string, format: string) => ({ id, document_id: "d1", revision_id: null, render_job_id: "job-1", format, role: "PRIMARY", figure_label: null, rel_path: `x/${id}`, sha256: "a".repeat(64), lint_verdict: "PASS", scope_kind: "DOCUMENT", draft: 0 });
    const narrow = {
      rootDir: "/rel137-r43b-store",
      transaction: async <R,>(fn: (tx: never) => Promise<R>) => fn({ get: () => undefined, run: () => undefined, all: () => [] } as never),
      getOutput: async (id: string) => (id === "o-pdf" ? row(id, "PDF") : id === "o-html" ? row(id, "HTML") : null),
      readOutputVerified: async (id: string) => bytes[id],
      getDocument: async () => null,
      getRevision: async () => null,
      getTemplateVersion: async () => null,
      putOutputVerification: async () => undefined,
      revisionVerification: async () => ({ outputs: [] }),
    };
    const hostLogs: string[] = [];
    const w = renderVerifyWrapper(narrow as never, { log: (level: string, source: string, message: string) => void hostLogs.push(`${level} ${source} ${message}`) });
    const reply = () => ({ content: [{ type: "text" as const, text: "render d1 ok" }], structuredContent: { outputs: [{ id: "o-pdf", format: "PDF", role: "PRIMARY", sha256: "a".repeat(64) }, { id: "o-html", format: "HTML", role: "PRIMARY", sha256: "a".repeat(64) }] } });
    const next = Object.assign(async () => reply(), { basis: { get: () => null, restore: () => undefined } });
    const r = await w.call({ documentId: "d1", formats: ["pdf", "html"] }, { sessionId: "s", agentId: "swarm", fileRoot: "/rel137-r43b" } as never, next as never);
    expect(r.isError).toBeUndefined();
    const texts = (r.content ?? []).map((c) => (c.type === "text" ? c.text : ""));
    const block = texts.find((t) => t.startsWith("page fill:"))!;
    expect(block.split("\n")[1]).toStartWith("  PAGE_NEAR_EMPTY page 1 address=5.1.6: halaman 1 terisi 14% (< 50%) sebelum Gambar 5.1");
    expect(texts.at(-1)).toBe(block); // last block; every earlier block is unchanged
    expect(Object.keys(r.structuredContent as object)).not.toContain("pageFill"); // text only: no schema change
    expect(hostLogs).toContain("warn studio_render.page_fill PAGE_NEAR_EMPTY on 1 page(s)");
  });

  test("wiring: the render path calls notePageFill after the PDF print; no dependency beyond node:zlib", () => {
    const studio = path.resolve(import.meta.dir, "../../vendor/src/lib/studio");
    const render = readFileSync(path.join(studio, "services/render/pure/render.ts"), "utf8");
    const at = render.indexOf('push("PDF", r.pdf);');
    expect(at).toBeGreaterThan(0);
    expect(render.indexOf("notePageFill(ctx, r.pdf, html, wrapperLangOf(meta));", at)).toBeGreaterThan(at);
    const src = readFileSync(path.join(studio, "services/render/pdf-page-fill.ts"), "utf8");
    const imports = [...src.matchAll(/^import [^;]*? from "([^"]+)";/gm)].map((m) => m[1]);
    expect(imports.filter((m) => !m.startsWith("."))).toEqual(["node:zlib"]);
    // detection only: nothing in the module moves content or refuses
    expect(src).not.toMatch(/pageBreakBefore|throw new StudioEngineError|reflow\(/);
  });
});

// Real renders printed by Swarm's Electron bridge (Skia/PDF m148) with their same-job HTML: the 2026-11-17 guided test.
const RENDERS = path.resolve(import.meta.dir, "../../../../../../docs/2026-11-17_swarm_studio_mc_guidance/test/renders");
const real = (n: string) => [path.join(RENDERS, `${n}.pdf`), path.join(RENDERS, `${n}.html`)] as const;
const haveReal = existsSync(real("Kajian_Pusdalops_rev134")[0]) && existsSync(real("kajian_rev44")[1]);

describe.skipIf(!haveReal)("row 43b on real Studio renders (skipped when the guided-test renders are not on disk)", () => {
  test("rev134: page 29 is 15% full before Gambar 5.1 (the figure fills page 30); rev44: no notice", () => {
    const [pdf, html] = real("Kajian_Pusdalops_rev134");
    const { entries, ctx } = capture();
    const n = notePageFill(ctx, new Uint8Array(readFileSync(pdf)), readFileSync(html, "utf8"), "ID")!;
    expect(n.map((x) => [x.page, Math.round(x.fill * 100), x.figure])).toEqual([[29, 15, "Gambar 5.1"]]);
    expect(entries.length).toBe(1);
    const [pdf44, html44] = real("kajian_rev44");
    expect(notePageFill(capture().ctx, new Uint8Array(readFileSync(pdf44)), readFileSync(html44, "utf8"))).toEqual([]);
  });
});
