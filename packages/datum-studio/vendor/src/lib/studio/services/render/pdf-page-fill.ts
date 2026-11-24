/**
 * Swarm 1.3.7 row 43b (controller decision C36, owner consent OQ-2 / U7): per-page fill of the printed Studio PDF,
 * the live source of the row 43 notice PAGE_NEAR_EMPTY (engine/docx/figures/page-fill.ts). DETECT and REPORT only:
 * nothing here moves content and nothing is refused (the reflow is 1.3.8).
 *
 * Source, no new dependency: the PDF bytes the render bridge printed (Chromium printToPDF, Skia/PDF), read by this
 * module with `node:zlib` (as services/images/metadata.ts), plus the same job's HTML:
 *   - the PDF gives, per page, every painted mark (text run, filled or stroked path, image) in mm from the top edge,
 *     and the text of each line (ToUnicode maps of the embedded fonts);
 *   - the HTML gives the text block (margins of the unnamed `@page` rule, the rule the PDF is printed with,
 *     engine/html/base/shell.ts) and the figure labels (`<figure data-figure>`, caption first,
 *     engine/html/tables/figure.ts).
 * Fill of a page = (lowest mark inside the text block - top of the text block) / text block height; full-page
 * backgrounds (the `@page` paper colour) and the running head / register in the margins do not count.
 * A page is followed by a figure when the first text line of the NEXT page's text block opens the page (within
 * OPENS_PAGE_MM), starts with a figure label (case-insensitive: captions may print in capitals) and a graphic (path or
 * image) starts under it within GRAPHIC_UNDER_CAPTION_MM: the caption opens the page and the picture follows (keep
 * chain, row 43). A prose line that starts with "Gambar 4.1" but has no graphic under it is not a figure.
 *
 * Why the PDF and not the DOM: the HTML is a flow document; Chromium paginates it only when printing, and page
 * boxes are not exposed to page scripts (the bridge's page images of a flow document are an approximation, row 151c).
 * The printed PDF is the paginated truth.
 *
 * The reader is deliberately small: classic-xref PDFs without object streams or encryption whose page streams are
 * unfiltered or FlateDecode, which is what Skia writes. Anything else gives `null` (UNMEASURED): the caller logs that
 * at info and reports nothing. Limits bound the work on large or hostile input; the reader never throws.
 */
import { inflateSync } from "node:zlib";

import type { RenderContext } from "../../contract";
import { logPageNearEmpty, pageNearEmptyNotices, type PageFill, type PageNearEmptyNotice } from "../../engine/docx/figures/page-fill";
import type { WrapperLang } from "../../engine/front/texts";

/** Log code when the page fill could not be measured (unsupported PDF, no `@page` margins). Info: nothing is refused. */
/** @internal test seam */
export const PAGE_FILL_UNMEASURED = "PAGE_FILL_UNMEASURED" as const;
/** Inflated bytes per stream at most. */
const PDF_FILL_MAX_STREAM_BYTES = 32 * 1024 * 1024;
/** Pages read at most; a longer PDF is UNMEASURED (the notice is advice, not worth an unbounded parse). */
const PDF_FILL_MAX_PAGES = 2000;
/** Swarm 1.3.7 row 123-D (SEC-2): input PDF bytes at most; a larger PDF is UNMEASURED without parsing. */
/** @internal test seam */
export const PDF_FILL_MAX_PDF_BYTES = 256 * 1024 * 1024;
/** Swarm 1.3.7 row 123-D (SEC-2): ToUnicode entries per CMap at most (bfchar + every bfrange code), checked before writing. */
const PDF_FILL_MAX_CMAP_ENTRIES = 1 << 20;
/** Swarm 1.3.7 row 123-D (SEC-2): the error a malformed or oversized CMap throws; readPdfPageGeometry turns it into null. */
const PDF_FILL_CMAP_LIMIT = "PDF_FILL_CMAP_LIMIT" as const;
/** Widest character code a CMap may use (4 bytes, PDF 32000-1 9.7.6.2). */
const MAX_CMAP_CODE = 0xffffffff;
/** Content operators interpreted per page at most (form XObjects included). */
const MAX_OPS_PER_PAGE = 2_000_000;
const MAX_FORM_DEPTH = 8;
const MM_PER_PT = 25.4 / 72;
/** Distance (mm) under the text block top within which a caption counts as opening the page. */
const OPENS_PAGE_MM = 15;
/** Distance (mm) under the caption line within which the figure's graphic must start. */
const GRAPHIC_UNDER_CAPTION_MM = 30;

type PdfMarkKind = "text" | "path" | "image";

/** One painted mark, in mm from the page's top-left corner. */
interface PdfMark {
  kind: PdfMarkKind;
  x0: number;
  x1: number;
  top: number;
  bottom: number;
}

/** One text line (runs on one baseline), top-to-bottom order. Text is document text: untrusted. */
interface PdfTextLine {
  top: number;
  bottom: number;
  x0: number;
  text: string;
}

interface PdfPageGeometry {
  /** 1-based. */
  page: number;
  widthMm: number;
  heightMm: number;
  marks: PdfMark[];
  lines: PdfTextLine[];
}

// ── Object syntax ─────────────────────────────────────────────────────────────────────────────────────────────────

type Ref = { ref: number };
type Name = { name: string };
type PdfDict = { dict: Map<string, PdfValue> };
type PdfValue = number | boolean | null | string | Name | Ref | PdfDict | PdfValue[];
type Op = { op: string };

const isName = (v: unknown): v is Name => typeof v === "object" && v !== null && "name" in v;
const isRef = (v: unknown): v is Ref => typeof v === "object" && v !== null && "ref" in v;
const isDict = (v: unknown): v is PdfDict => typeof v === "object" && v !== null && "dict" in v;
const isOp = (v: unknown): v is Op => typeof v === "object" && v !== null && "op" in v;

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set(["(", ")", "<", ">", "[", "]", "{", "}", "/", "%"]);
const ESC: Readonly<Record<string, string>> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f" };

/** `a b R` inside an array or dictionary body becomes one reference. */
function foldRef(items: PdfValue[]): void {
  if (items.length < 2) return;
  const gen = items.pop();
  const n = items.pop();
  if (typeof n === "number" && typeof gen === "number") items.push({ ref: n });
}

/** Tokenizer over a latin1 string (object bodies and content streams). */
class Lexer {
  constructor(
    readonly s: string,
    public i = 0,
  ) {}

  skipWs(): void {
    const s = this.s;
    for (;;) {
      while (this.i < s.length && WS.has(s.charCodeAt(this.i))) this.i++;
      if (s[this.i] !== "%") return;
      while (this.i < s.length && s[this.i] !== "\n" && s[this.i] !== "\r") this.i++;
    }
  }

  /** Next token: a value, or an operator / closing delimiter; undefined at the end. */
  next(): PdfValue | Op | undefined {
    this.skipWs();
    const s = this.s;
    if (this.i >= s.length) return undefined;
    const c = s[this.i];
    if (c === "/") {
      let j = this.i + 1;
      while (j < s.length && !WS.has(s.charCodeAt(j)) && !DELIM.has(s[j])) j++;
      const raw = s.slice(this.i + 1, j);
      this.i = j;
      return { name: raw.replace(/#([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16))) };
    }
    if (c === "(") return this.literal();
    if (c === "<") {
      if (s[this.i + 1] === "<") {
        this.i += 2;
        return this.dictBody();
      }
      const end = s.indexOf(">", this.i);
      const hex = s.slice(this.i + 1, end < 0 ? s.length : end).replace(/[^0-9A-Fa-f]/g, "");
      this.i = end < 0 ? s.length : end + 1;
      let out = "";
      for (let k = 0; k < hex.length; k += 2) out += String.fromCharCode(parseInt(hex.slice(k, k + 2).padEnd(2, "0"), 16));
      return out;
    }
    if (c === "[") {
      this.i++;
      const arr: PdfValue[] = [];
      for (;;) {
        const t = this.next();
        if (t === undefined || (isOp(t) && t.op === "]")) return arr;
        if (isOp(t)) {
          if (t.op === "R") foldRef(arr);
          continue;
        }
        arr.push(t);
      }
    }
    if (c === "]" || c === ">" || c === ")" || c === "{" || c === "}") {
      const dbl = c === ">" && s[this.i + 1] === ">";
      this.i += dbl ? 2 : 1;
      return { op: dbl ? ">>" : c };
    }
    let j = this.i;
    while (j < s.length && !WS.has(s.charCodeAt(j)) && !DELIM.has(s[j])) j++;
    if (j === this.i) j++;
    const word = s.slice(this.i, j);
    this.i = j;
    if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(word)) return Number(word);
    if (word === "true") return true;
    if (word === "false") return false;
    if (word === "null") return null;
    return { op: word };
  }

  private literal(): string {
    const s = this.s;
    let depth = 0;
    let out = "";
    let j = this.i;
    for (; j < s.length; j++) {
      const c = s[j];
      if (c === "\\") {
        const n = s[++j] ?? "";
        if (n in ESC) out += ESC[n];
        else if (/[0-7]/.test(n)) {
          let oct = n;
          while (oct.length < 3 && /[0-7]/.test(s[j + 1] ?? "")) oct += s[++j];
          out += String.fromCharCode(parseInt(oct, 8) & 0xff);
        } else if (n === "\r") {
          if (s[j + 1] === "\n") j++;
        } else if (n !== "\n") out += n;
        continue;
      }
      if (c === "(") {
        if (depth++ === 0) continue;
      } else if (c === ")") {
        if (--depth === 0) break;
      }
      out += c;
    }
    this.i = j + 1;
    return out;
  }

  private dictBody(): PdfDict {
    const dict = new Map<string, PdfValue>();
    const items: PdfValue[] = [];
    for (;;) {
      const t = this.next();
      if (t === undefined || (isOp(t) && t.op === ">>")) break;
      if (isOp(t)) {
        if (t.op === "R") foldRef(items);
        continue;
      }
      items.push(t);
    }
    for (let k = 0; k + 1 < items.length; k += 2) {
      const key = items[k];
      if (isName(key)) dict.set(key.name, items[k + 1]);
    }
    return { dict };
  }
}

interface PdfObject {
  value: PdfValue;
  stream?: Uint8Array;
}

interface PageEntry {
  dict: Map<string, PdfValue>;
  resources?: Map<string, PdfValue>;
  mediaBox: number[];
}

/** The objects of one PDF, scanned in file order; a stream body is skipped by its /Length. */
class PdfFile {
  private readonly objects = new Map<number, PdfObject>();
  readonly root: PdfDict | undefined;
  readonly unsupported: boolean;

  constructor(bytes: Uint8Array) {
    const s = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength).toString("latin1");
    this.unsupported = /\/Type\s*\/ObjStm\b|\/Encrypt\b/.test(s);
    const re = /(\d+)\s+(\d+)\s+obj\b/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(s)) !== null) {
      const lx = new Lexer(s, m.index + m[0].length);
      const value = lx.next();
      if (value === undefined || isOp(value)) continue;
      const obj: PdfObject = { value };
      lx.skipWs();
      if (s.startsWith("stream", lx.i) && isDict(value)) {
        let start = lx.i + 6;
        if (s[start] === "\r") start++;
        if (s[start] === "\n") start++;
        const lenV = value.dict.get("Length");
        const len = typeof lenV === "number" ? lenV : isRef(lenV) ? lengthObject(s, lenV.ref) : -1;
        const end = len >= 0 && start + len <= s.length ? start + len : s.indexOf("endstream", start);
        if (end < 0) break;
        obj.stream = bytes.subarray(start, end);
        re.lastIndex = end;
      } else re.lastIndex = lx.i;
      this.objects.set(Number(m[1]), obj);
    }
    const tail = s.slice(Math.max(0, s.lastIndexOf("trailer")));
    const rootRef = /\/Root\s+(\d+)\s+\d+\s+R/.exec(tail);
    const rootV = rootRef ? this.get({ ref: Number(rootRef[1]) }) : undefined;
    this.root = isDict(rootV) ? rootV : undefined;
  }

  get(v: PdfValue | undefined): PdfValue | undefined {
    let x = v;
    for (let k = 0; k < 8 && isRef(x); k++) x = this.objects.get(x.ref)?.value;
    return isRef(x) ? undefined : x;
  }

  dict(v: PdfValue | undefined): Map<string, PdfValue> | undefined {
    const x = this.get(v);
    return isDict(x) ? x.dict : undefined;
  }

  numbers(v: PdfValue | undefined, n: number): number[] | undefined {
    const x = this.get(v);
    if (!Array.isArray(x) || x.length !== n) return undefined;
    const out = x.map((e) => this.get(e));
    return out.every((e): e is number => typeof e === "number" && Number.isFinite(e)) ? out : undefined;
  }

  /** Decoded stream of an indirect object; undefined when absent or not decodable (a filter other than FlateDecode). */
  stream(v: PdfValue | undefined): string | undefined {
    if (!isRef(v)) return undefined;
    const o = this.objects.get(v.ref);
    if (!o?.stream || !isDict(o.value)) return undefined;
    const f = this.get(o.value.dict.get("Filter"));
    const filters = Array.isArray(f) ? f.map((x) => this.get(x)) : f === undefined || f === null ? [] : [f];
    let data: Uint8Array = o.stream;
    for (const fl of filters) {
      if (!isName(fl) || fl.name !== "FlateDecode") return undefined;
      data = new Uint8Array(inflateSync(data, { maxOutputLength: PDF_FILL_MAX_STREAM_BYTES }));
    }
    return Buffer.from(data.buffer, data.byteOffset, data.byteLength).toString("latin1");
  }

  /** Page dictionaries in page order, with inherited Resources and MediaBox. */
  pages(): PageEntry[] {
    const out: PageEntry[] = [];
    const seen = new Set<Map<string, PdfValue>>();
    const walk = (node: PdfValue | undefined, res: Map<string, PdfValue> | undefined, box: number[] | undefined, depth: number): void => {
      const d = this.dict(node);
      if (!d || seen.has(d) || depth > 64 || out.length > PDF_FILL_MAX_PAGES) return;
      seen.add(d);
      const r = this.dict(d.get("Resources")) ?? res;
      const b = this.numbers(d.get("MediaBox"), 4) ?? box;
      const kids = this.get(d.get("Kids"));
      const type = this.get(d.get("Type"));
      if (Array.isArray(kids) && !(isName(type) && type.name === "Page")) {
        for (const k of kids) walk(k, r, b, depth + 1);
      } else if (b) out.push({ dict: d, resources: r, mediaBox: b });
    };
    walk(this.root?.dict.get("Pages"), undefined, undefined, 0);
    return out;
  }
}

/** `/Length n 0 R` read before the object table is complete: the number in object n. */
function lengthObject(s: string, n: number): number {
  const m = new RegExp(`(?:^|[^0-9])${n}\\s+0\\s+obj\\s+(\\d+)`).exec(s);
  return m ? Number(m[1]) : -1;
}

// ── Content interpretation ────────────────────────────────────────────────────────────────────────────────────────

type M = [number, number, number, number, number, number];
const ID: M = [1, 0, 0, 1, 0, 0];
/** a x b (PDF row-vector convention: point x M). */
const mul = (a: M, b: M): M => [
  a[0] * b[0] + a[1] * b[2],
  a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2],
  a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4],
  a[4] * b[1] + a[5] * b[3] + b[5],
];
const apply = (m: M, x: number, y: number): [number, number] => [x * m[0] + y * m[2] + m[4], x * m[1] + y * m[3] + m[5]];

interface FontInfo {
  /** Bytes per character code (2 for Type0 / Identity-H, else 1). */
  width: 1 | 2;
  map: Map<number, string>;
}

const NO_FONT: FontInfo = { width: 1, map: new Map() };

/**
 * bfchar / bfrange entries of a ToUnicode CMap. Swarm 1.3.7 row 123-D (SEC-2, CWE-835): a code that is not a safe
 * integer of at most 32 bits, or a CMap of more than PDF_FILL_MAX_CMAP_ENTRIES entries, throws PDF_FILL_CMAP_LIMIT
 * before any loop runs (a code at or above 2^53 never advanced `c++` and hung the host). The caller treats it as
 * an unreadable PDF (null, UNMEASURED).
 */
/** @internal test seam */
export function parseToUnicode(cmap: string): Map<number, string> {
  const map = new Map<number, string>();
  let entries = 0;
  const code = (h: string): number => {
    const n = parseInt(h, 16);
    if (!Number.isSafeInteger(n) || n < 0 || n > MAX_CMAP_CODE) throw new Error(PDF_FILL_CMAP_LIMIT);
    return n;
  };
  const take = (n: number): void => {
    entries += n;
    if (entries > PDF_FILL_MAX_CMAP_ENTRIES) throw new Error(PDF_FILL_CMAP_LIMIT);
  };
  const utf16 = (h: string): string => {
    if (h.length <= 2) return h === "" ? "" : String.fromCharCode(parseInt(h, 16));
    let o = "";
    for (let k = 0; k + 4 <= h.length; k += 4) o += String.fromCharCode(parseInt(h.slice(k, k + 4), 16));
    return o;
  };
  for (const block of cmap.matchAll(/beginbfchar([\s\S]*?)endbfchar/g)) {
    for (const m of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]*)>/g)) {
      take(1);
      map.set(code(m[1]), utf16(m[2]));
    }
  }
  for (const block of cmap.matchAll(/beginbfrange([\s\S]*?)endbfrange/g)) {
    for (const m of block[1].matchAll(/<([0-9A-Fa-f]+)>\s*<([0-9A-Fa-f]+)>\s*(<[0-9A-Fa-f]*>|\[[^\]]*\])/g)) {
      const lo = code(m[1]);
      const hi = Math.min(code(m[2]), lo + 0xffff);
      if (m[3].startsWith("[")) {
        const items = [...m[3].matchAll(/<([0-9A-Fa-f]*)>/g)].map((x) => utf16(x[1]));
        take(Math.max(0, Math.min(hi - lo + 1, items.length)));
        for (let c = lo; c <= hi && c - lo < items.length; c++) map.set(c, items[c - lo]);
      } else {
        const base = m[3].slice(1, -1);
        if (base.length < 4) continue;
        const head = utf16(base.slice(0, -4));
        const last = parseInt(base.slice(-4), 16);
        take(Math.max(0, hi - lo + 1));
        for (let c = lo; c <= hi; c++) map.set(c, head + String.fromCharCode((last + (c - lo)) & 0xffff));
      }
    }
  }
  return map;
}

interface Run {
  x: number;
  baseline: number;
  top: number;
  bottom: number;
  text: string;
}

/** Interprets the content of one page (and the form XObjects it draws) into marks and text runs. */
class PageReader {
  readonly marks: PdfMark[] = [];
  readonly runs: Run[] = [];
  private ops = 0;
  private readonly fonts = new Map<Map<string, PdfValue>, FontInfo>();

  constructor(
    private readonly pdf: PdfFile,
    /** Top edge of the media box in user space (pt): y distances are measured down from it. */
    private readonly topPt: number,
    private readonly leftPt: number,
  ) {}

  private font(res: Map<string, PdfValue> | undefined, name: string): FontInfo {
    const fd = this.pdf.dict(this.pdf.dict(res?.get("Font"))?.get(name));
    if (!fd) return NO_FONT;
    const cached = this.fonts.get(fd);
    if (cached) return cached;
    const sub = this.pdf.get(fd.get("Subtype"));
    const cmap = this.pdf.stream(fd.get("ToUnicode"));
    const info: FontInfo = { width: isName(sub) && sub.name === "Type0" ? 2 : 1, map: cmap ? parseToUnicode(cmap) : new Map() };
    this.fonts.set(fd, info);
    return info;
  }

  /** User-space points -> one mark in mm from the top-left corner of the media box. */
  private mark(kind: PdfMarkKind, pts: Array<[number, number]>): PdfMark | undefined {
    const xs = pts.map((p) => p[0]);
    const ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs);
    const x1 = Math.max(...xs);
    const y0 = Math.min(...ys);
    const y1 = Math.max(...ys);
    if (![x0, x1, y0, y1].every(Number.isFinite)) return undefined;
    const mk: PdfMark = { kind, x0: (x0 - this.leftPt) * MM_PER_PT, x1: (x1 - this.leftPt) * MM_PER_PT, top: (this.topPt - y1) * MM_PER_PT, bottom: (this.topPt - y0) * MM_PER_PT };
    this.marks.push(mk);
    return mk;
  }

  private unitSquare(ctm: M): void {
    this.mark("image", [apply(ctm, 0, 0), apply(ctm, 1, 0), apply(ctm, 0, 1), apply(ctm, 1, 1)]);
  }

  run(content: string, res: Map<string, PdfValue> | undefined, ctm0: M, depth: number): void {
    const lx = new Lexer(content);
    const stack: Array<PdfValue> = [];
    const saved: M[] = [];
    let ctm = ctm0;
    let tm: M = ID;
    let tlm: M = ID;
    let fontSize = 0;
    let font = NO_FONT;
    let leading = 0;
    let hScale = 1;
    let rise = 0;
    let path: Array<[number, number]> = [];
    const pushPt = (x: number, y: number) => path.push(apply(ctm, x, y));
    const nums = (n: number): number[] | null => {
      if (stack.length < n) return null;
      const a = stack.slice(-n);
      return a.every((x) => typeof x === "number") ? (a as number[]) : null;
    };
    const show = (str: string): void => {
      let text = "";
      let count = 0;
      for (let k = 0; k + font.width <= str.length; k += font.width) {
        const code = font.width === 2 ? (str.charCodeAt(k) << 8) | str.charCodeAt(k + 1) : str.charCodeAt(k);
        text += font.map.get(code) ?? "";
        count++;
      }
      if (count === 0) return;
      // Glyph widths are not read: half an em per glyph is enough for the vertical extent and the left-to-right order
      // (Skia places every glyph with its own Td anyway).
      const adv = 0.5 * count;
      const trm = mul([fontSize * hScale, 0, 0, fontSize, 0, rise], mul(tm, ctm));
      const mk = this.mark("text", [apply(trm, 0, -0.25), apply(trm, adv, -0.25), apply(trm, 0, 0.85), apply(trm, adv, 0.85)]);
      const base = apply(trm, 0, 0);
      if (mk) this.runs.push({ x: (base[0] - this.leftPt) * MM_PER_PT, baseline: (this.topPt - base[1]) * MM_PER_PT, top: mk.top, bottom: mk.bottom, text });
      tm = mul([1, 0, 0, 1, adv * fontSize * hScale, 0], tm);
    };
    const nextLine = () => {
      tm = tlm = mul([1, 0, 0, 1, 0, -leading], tlm);
    };
    for (;;) {
      if (++this.ops > MAX_OPS_PER_PAGE) throw new Error("PDF_FILL_OPS_LIMIT");
      const t = lx.next();
      if (t === undefined) break;
      if (!isOp(t)) {
        stack.push(t);
        continue;
      }
      switch (t.op) {
        case "q":
          saved.push(ctm);
          break;
        case "Q":
          ctm = saved.pop() ?? ctm;
          break;
        case "cm": {
          const a = nums(6);
          if (a) ctm = mul(a as M, ctm);
          break;
        }
        case "BT":
          tm = tlm = ID;
          break;
        case "Tf": {
          const sz = stack[stack.length - 1];
          const nm = stack[stack.length - 2];
          if (typeof sz === "number") fontSize = sz;
          if (isName(nm)) font = this.font(res, nm.name);
          break;
        }
        case "TL": {
          const a = nums(1);
          if (a) leading = a[0];
          break;
        }
        case "Tz": {
          const a = nums(1);
          if (a) hScale = a[0] / 100;
          break;
        }
        case "Ts": {
          const a = nums(1);
          if (a) rise = a[0];
          break;
        }
        case "Tm": {
          const a = nums(6);
          if (a) tm = tlm = a as M;
          break;
        }
        case "Td":
        case "TD": {
          const a = nums(2);
          if (a) {
            if (t.op === "TD") leading = -a[1];
            tm = tlm = mul([1, 0, 0, 1, a[0], a[1]], tlm);
          }
          break;
        }
        case "T*":
          nextLine();
          break;
        case "Tj": {
          const s = stack[stack.length - 1];
          if (typeof s === "string") show(s);
          break;
        }
        case "'":
        case '"': {
          nextLine();
          const s = stack[stack.length - 1];
          if (typeof s === "string") show(s);
          break;
        }
        case "TJ": {
          const a = stack[stack.length - 1];
          if (Array.isArray(a)) {
            for (const item of a) {
              if (typeof item === "string") show(item);
              else if (typeof item === "number") tm = mul([1, 0, 0, 1, (-item / 1000) * fontSize * hScale, 0], tm);
            }
          }
          break;
        }
        case "re": {
          const a = nums(4);
          if (a) {
            const [x, y, w, h] = a;
            pushPt(x, y);
            pushPt(x + w, y);
            pushPt(x, y + h);
            pushPt(x + w, y + h);
          }
          break;
        }
        case "m":
        case "l": {
          const a = nums(2);
          if (a) pushPt(a[0], a[1]);
          break;
        }
        case "c": {
          const a = nums(6);
          if (a) for (let k = 0; k < 6; k += 2) pushPt(a[k], a[k + 1]);
          break;
        }
        case "v":
        case "y": {
          const a = nums(4);
          if (a) for (let k = 0; k < 4; k += 2) pushPt(a[k], a[k + 1]);
          break;
        }
        case "f":
        case "F":
        case "f*":
        case "B":
        case "B*":
        case "b":
        case "b*":
        case "S":
        case "s":
          if (path.length > 0) this.mark("path", path);
          path = [];
          break;
        case "n":
          path = [];
          break;
        case "Do": {
          const nm = stack[stack.length - 1];
          if (isName(nm)) this.xobject(res, nm.name, ctm, depth);
          break;
        }
        case "BI": {
          // Inline image: its data runs to the first EI that stands alone; the image is the unit square of the CTM.
          const re = /\sEI(?=[\s]|$)/g;
          const at = content.indexOf("ID", lx.i);
          re.lastIndex = at < 0 ? content.length : at + 2;
          const end = at < 0 ? null : re.exec(content);
          lx.i = end ? end.index + 3 : content.length;
          this.unitSquare(ctm);
          break;
        }
        default:
          break;
      }
      stack.length = 0;
    }
  }

  private xobject(res: Map<string, PdfValue> | undefined, name: string, ctm: M, depth: number): void {
    const ref = this.pdf.dict(res?.get("XObject"))?.get(name);
    const d = this.pdf.dict(ref);
    if (!d) return;
    const sub = this.pdf.get(d.get("Subtype"));
    if (isName(sub) && sub.name === "Image") return this.unitSquare(ctm);
    if (!isName(sub) || sub.name !== "Form" || depth >= MAX_FORM_DEPTH) return;
    const fm = (this.pdf.numbers(d.get("Matrix"), 6) as M | undefined) ?? ID;
    const content = this.pdf.stream(ref);
    if (content === undefined) return;
    this.run(content, this.pdf.dict(d.get("Resources")) ?? res, mul(fm, ctm), depth + 1);
  }
}

/** Runs on one baseline (within 1 mm) become one line, ordered left to right; lines top to bottom. */
function linesOf(runs: readonly Run[]): PdfTextLine[] {
  const sorted = [...runs].sort((a, b) => a.baseline - b.baseline || a.x - b.x);
  const groups: Array<{ baseline: number; runs: Run[] }> = [];
  for (const r of sorted) {
    const last = groups[groups.length - 1];
    if (last && Math.abs(last.baseline - r.baseline) <= 1) last.runs.push(r);
    else groups.push({ baseline: r.baseline, runs: [r] });
  }
  return groups
    .map((g) => {
      const rs = g.runs.sort((a, b) => a.x - b.x);
      return {
        top: Math.min(...rs.map((r) => r.top)),
        bottom: Math.max(...rs.map((r) => r.bottom)),
        x0: rs[0].x,
        text: rs.map((r) => r.text).join("").replace(/\s+/g, " ").trim(),
      };
    })
    .filter((l) => l.text !== "");
}

/**
 * Per-page marks and text lines of a PDF, or null when this reader cannot read it (not a PDF, object streams,
 * encryption, a page stream with another filter, over the limits). Never throws.
 */
/** @internal test seam */
export function readPdfPageGeometry(pdf: Uint8Array): PdfPageGeometry[] | null {
  try {
    // Row 123-D (SEC-2): an input over the size cap is unknown, never parsed.
    if (pdf.byteLength < 8 || pdf.byteLength > PDF_FILL_MAX_PDF_BYTES || Buffer.from(pdf.subarray(0, 5)).toString("latin1") !== "%PDF-") return null;
    const file = new PdfFile(pdf);
    if (file.unsupported) return null;
    const pages = file.pages();
    if (pages.length === 0 || pages.length > PDF_FILL_MAX_PAGES) return null;
    return pages.map((p, i) => {
      const [ax, ay, bx, by] = p.mediaBox;
      const reader = new PageReader(file, Math.max(ay, by), Math.min(ax, bx));
      const raw = p.dict.get("Contents");
      const refs = Array.isArray(raw) ? raw : Array.isArray(file.get(raw)) ? (file.get(raw) as PdfValue[]) : raw === undefined ? [] : [raw];
      const parts: string[] = [];
      for (const r of refs) {
        const s = file.stream(r);
        if (s === undefined) throw new Error("PDF_FILL_STREAM_UNREADABLE");
        parts.push(s);
      }
      reader.run(parts.join("\n"), p.resources, ID, 0);
      return { page: i + 1, widthMm: Math.abs(bx - ax) * MM_PER_PT, heightMm: Math.abs(by - ay) * MM_PER_PT, marks: reader.marks, lines: linesOf(reader.runs) };
    });
  } catch {
    return null;
  }
}

// ── Studio HTML facts ─────────────────────────────────────────────────────────────────────────────────────────────

const LENGTH_MM: Readonly<Record<string, number>> = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, px: 25.4 / 96 };

/** Margins (mm) of the HTML's first unnamed `@page` rule that sets `margin` (shell.ts writes it). */
/** @internal test seam */
export function pageMarginsMm(html: string): { top: number; right: number; bottom: number; left: number } | null {
  for (const m of html.matchAll(/@page\s*\{([^{}]*)\}/g)) {
    const mg = /(?:^|;)\s*margin\s*:\s*([^;]+)/.exec(m[1]);
    if (!mg) continue;
    const v = mg[1]
      .trim()
      .split(/\s+/)
      .map((x) => {
        const n = /^([0-9]*\.?[0-9]+)(mm|cm|in|pt|px)?$/.exec(x);
        if (!n) return Number.NaN;
        if (n[2] === undefined) return Number(n[1]) === 0 ? 0 : Number.NaN;
        return Number(n[1]) * LENGTH_MM[n[2]];
      });
    if (v.length < 1 || v.length > 4 || !v.every(Number.isFinite)) continue;
    const [t, r = t, b = t, l = r] = v;
    return { top: t, right: r, bottom: b, left: l };
  }
  return null;
}

const ENTITY: Readonly<Record<string, string>> = { amp: "&", lt: "<", gt: ">", quot: '"', "#39": "'", apos: "'" };
const unescapeAttr = (s: string) => s.replace(/&(amp|lt|gt|quot|#39|apos);/g, (_, e: string) => ENTITY[e]);

/** Figures of the HTML in document order: printed label (`data-figure`) and block address. Document text: untrusted. */
/** @internal test seam */
export function htmlFigures(html: string): Array<{ label: string; address?: string }> {
  const out: Array<{ label: string; address?: string }> = [];
  for (const m of html.matchAll(/<figure\b[^>]*>/g)) {
    const label = /\sdata-figure="([^"]*)"/.exec(m[0])?.[1];
    if (!label) continue;
    const address = /\sdata-address="([^"]*)"/.exec(m[0])?.[1];
    out.push({ label: unescapeAttr(label).trim(), ...(address ? { address: unescapeAttr(address) } : {}) });
  }
  return out;
}

/** Captions may print in capitals (text-transform), so labels compare case-insensitively. */
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toUpperCase();

/**
 * Per-page fill of the text block and the figure that opens the next page, from the printed PDF and the same job's
 * HTML. Null when either source cannot be read (UNMEASURED).
 */
export function pdfPageFills(pdf: Uint8Array, html: string): PageFill[] | null {
  const pages = readPdfPageGeometry(pdf);
  const margins = pageMarginsMm(html);
  if (!pages || !margins) return null;
  // Longest label first, so "Gambar 4.10" is tried before "Gambar 4.1".
  const figures = [...new Map(htmlFigures(html).map((f) => [norm(f.label), f])).entries()].filter(([k]) => k !== "").sort((a, b) => b[0].length - a[0].length);
  const block = (p: PdfPageGeometry) => ({ top: margins.top, bottom: p.heightMm - margins.bottom });
  const inBlock = (p: PdfPageGeometry, m: { top: number; bottom: number }) => {
    const b = block(p);
    return m.bottom > b.top + 0.1 && m.top < b.bottom - 0.1;
  };
  const background = (p: PdfPageGeometry, m: PdfMark) => m.x1 - m.x0 >= p.widthMm * 0.9 && m.bottom - m.top >= p.heightMm * 0.9;
  const opensWithFigure = (p: PdfPageGeometry): { label: string; address?: string } | undefined => {
    const first = p.lines.find((l) => inBlock(p, l));
    if (!first || first.top - block(p).top > OPENS_PAGE_MM) return undefined;
    const text = norm(first.text);
    const hit = figures.find(([k]) => text.startsWith(k) && !/^[0-9A-Z]/.test(text.slice(k.length)));
    if (!hit) return undefined;
    const graphic = p.marks.some(
      (m) => m.kind !== "text" && !background(p, m) && inBlock(p, m) && m.top >= first.top - 0.5 && m.top - first.bottom <= GRAPHIC_UNDER_CAPTION_MM,
    );
    return graphic ? hit[1] : undefined;
  };
  return pages.map((p, i) => {
    const b = block(p);
    const height = b.bottom - b.top;
    let low = b.top;
    for (const m of p.marks) if (!background(p, m) && inBlock(p, m)) low = Math.max(low, Math.min(m.bottom, b.bottom));
    const fill = height > 0 ? Math.min(1, Math.max(0, (low - b.top) / height)) : Number.NaN;
    const next = pages[i + 1];
    const fig = next ? opensWithFigure(next) : undefined;
    return { page: p.page, fill, ...(fig ? { nextFigure: { label: fig.label, ...(fig.address ? { address: fig.address } : {}) } } : {}) };
  });
}

/**
 * The render path's call (services/render/pure/render.ts, after the PDF print): measure the fill, write the
 * PAGE_NEAR_EMPTY notices to the render log at warn (row 43 `logPageNearEmpty`), or one PAGE_FILL_UNMEASURED info
 * line. Returns the notices (null = unmeasured). Never throws: a failure is logged at warn and reads as unmeasured.
 */
export function notePageFill(ctx: Pick<RenderContext, "log" | "fixedDate">, pdf: Uint8Array, html: string, lang: WrapperLang = "ID"): PageNearEmptyNotice[] | null {
  try {
    const fills = pdfPageFills(pdf, html);
    if (fills === null) {
      ctx.log({ level: "info", message: "services/render: page fill not measured (PDF form or @page margins not readable); PAGE_NEAR_EMPTY not checked", code: PAGE_FILL_UNMEASURED, at: ctx.fixedDate });
      return null;
    }
    const notices = pageNearEmptyNotices(fills, lang);
    logPageNearEmpty(ctx, notices);
    return notices;
  } catch (err) {
    ctx.log({ level: "warn", message: `services/render: page fill check failed: ${err instanceof Error ? err.message : String(err)}`, code: PAGE_FILL_UNMEASURED, at: ctx.fixedDate });
    return null;
  }
}
