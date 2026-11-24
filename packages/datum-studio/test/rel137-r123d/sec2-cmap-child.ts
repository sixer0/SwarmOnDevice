// Swarm 1.3.7 row 123-D (C67 SEC-2): child process of sec2-cmap-bounds.test.ts. Runs the PDF reader on hostile input
// and prints one JSON line. It runs in its own process so that a regression (an endless loop) is killed by the parent's
// timeout instead of hanging the test runner.
import { deflateSync } from "node:zlib";
import * as P from "../../vendor/src/lib/studio/services/render/pdf-page-fill";

const { notePageFill, PAGE_FILL_UNMEASURED, parseToUnicode, readPdfPageGeometry } = P;
// Namespace read: the probe also runs against a reader without the size cap (red step of R-17).
const PDF_FILL_MAX_PDF_BYTES = (P as { PDF_FILL_MAX_PDF_BYTES?: number }).PDF_FILL_MAX_PDF_BYTES ?? 64 * 1024 * 1024;

const HOSTILE = "beginbfrange\n<FFFFFFFFFFFFFF> <FFFFFFFFFFFFFF> <0041>\nendbfrange";
const MANY = `beginbfrange\n${Array.from({ length: 64 }, () => "<0000> <FFFF> <0041>").join("\n")}\nendbfrange`;
const NORMAL = "beginbfrange\n<0000> <0002> <0041>\nendbfrange";

/** Runs `f` and reports whether it threw, its message and the time taken. */
function run<T>(f: () => T): { threw: boolean; message?: string; value?: T; ms: number } {
  const t = Date.now();
  try {
    const value = f();
    return { threw: false, value, ms: Date.now() - t };
  } catch (err) {
    return { threw: true, message: err instanceof Error ? err.message : String(err), ms: Date.now() - t };
  }
}

/** One-page PDF (classic xref, FlateDecode) whose Type0 font carries the given ToUnicode CMap. */
function pdfWithCmap(cmap: string): Uint8Array {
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
  emit(Buffer.from("%PDF-1.4\n", "latin1"));
  obj(1, "<</Type /Catalog\n/Pages 2 0 R>>");
  obj(3, "<</Type /Font\n/Subtype /Type0\n/BaseFont /AAAAAA+IBMPlexSans\n/Encoding /Identity-H\n/ToUnicode 4 0 R>>");
  obj(4, "<</Filter /FlateDecode>>", deflateSync(Buffer.from(cmap, "latin1")));
  obj(10, "<</Type /Page\n/Resources <</Font <</F4 3 0 R>>>>\n/MediaBox [0 0 594.96 841.92]\n/Contents 11 0 R\n/Parent 2 0 R>>");
  obj(11, "<</Filter /FlateDecode>>", deflateSync(Buffer.from("BT\n/F4 12 Tf\n1 0 0 1 72 700 Tm\n<0041> Tj\nET", "latin1")));
  obj(2, "<</Type /Pages\n/Count 1\n/Kids [10 0 R]>>");
  const xref = size;
  let x = "xref\n0 12\n0000000000 65535 f \n";
  for (let n = 1; n <= 11; n++) x += offsets[n] === undefined ? "0000000000 65535 f \n" : `${String(offsets[n]).padStart(10, "0")} 00000 n \n`;
  emit(Buffer.from(`${x}trailer\n<</Size 12\n/Root 1 0 R>>\nstartxref\n${xref}\n%%EOF`, "latin1"));
  return new Uint8Array(Buffer.concat(chunks));
}

const HTML = "<html><head><style>@page { size: A4; margin: 25mm 20mm 25mm 20mm; }</style></head><body><p>x</p></body></html>";
const logs: Array<{ code?: string; level: string }> = [];
const ctx = { log: (e: { code?: string; level: string }) => void logs.push({ code: e.code, level: e.level }), fixedDate: undefined } as never;

const out = {
  hostile: run(() => parseToUnicode(HOSTILE).size),
  many: run(() => parseToUnicode(MANY).size),
  normal: run(() => parseToUnicode(NORMAL).size),
  normalPdf: run(() => readPdfPageGeometry(pdfWithCmap(NORMAL))?.length ?? null),
  hostilePdf: run(() => readPdfPageGeometry(pdfWithCmap(HOSTILE))),
  hostileFill: run(() => notePageFill(ctx, pdfWithCmap(HOSTILE), HTML)),
  oversize: run(() => {
    // Zero-filled (lazily mapped) buffer one byte over the cap, with a valid header: refused before any parse.
    const big = new Uint8Array(PDF_FILL_MAX_PDF_BYTES + 1);
    big.set(Buffer.from("%PDF-1.4\n", "latin1"));
    return readPdfPageGeometry(big);
  }),
};
console.log(JSON.stringify({ ...out, logs, unmeasured: PAGE_FILL_UNMEASURED }));
