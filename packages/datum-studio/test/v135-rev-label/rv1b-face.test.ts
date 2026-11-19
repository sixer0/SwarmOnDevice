// Swarm 1.3.5 row RV-1b (spec 04 §1.3, S4-3; AC-REV-4): the document face prints the revision code `<letter>.<NNN>`
// after the label word the furniture already prints, drawn at render time from the stored revision number
// (`RenderContext.revisionNo`). Sites: cover control row REVISI, spine, HTML register foot, DOCX footer register,
// DOCX core description. The HTML meta `studio:revision` keeps the letter (machine field). A render without a
// revision number prints the letter only; its bytes equal base (measured in the row report against the tree with the
// RV-1b edits reverted: implementation/rv1b_base_face_sha.json), and here the two renders differ only in the code.
//
// Pure engine, canonical profile, engine-rev-a fixtures. No store, no Chromium, no network.
import { describe, expect, test } from "bun:test";
import type { RenderContext, StudioDocV1 } from "../../vendor/src/lib/studio/contract";
import { formatRevisionCode } from "../../vendor/src/lib/studio/contract/revision-label";
import { corePropsXml } from "../../vendor/src/lib/studio/engine/docx/package/parts";
import { faceRevisionCode, faceRevisionCodeOf } from "../../vendor/src/lib/studio/engine/front/revision-face";
import { spineTextOf } from "../../vendor/src/lib/studio/engine/front/texts";
import { registerFaceMeta } from "../../vendor/src/lib/studio/engine/html/base/markup";
import * as H from "../engine-rev-a/html/_kit";
import * as X from "../engine-rev-a/docx/_kit";
import { FACE_CORPUS, renderFaceDocx, renderFaceHtml } from "./_face_corpus";

/** The DOCX fixture with letter C and no written cover control block (the engine builds the REVISI row). */
function docC(): StudioDocV1 {
  const d = structuredClone(X.loadFixture()) as StudioDocV1 & { front: { cover: { data: Record<string, unknown> } } };
  d.meta.rev = "C";
  delete d.front.cover.data.control;
  return d;
}

async function renderBoth(doc: StudioDocV1, revisionNo?: number): Promise<{ html: string; part: (n: string) => string; parts: Record<string, string> }> {
  const tpl = await X.canonicalTemplate();
  const extra = revisionNo === undefined ? {} : { revisionNo };
  const hctx: RenderContext = { ...H.makeCtx(H.snapshotOf(structuredClone(doc)), tpl).ctx, ...extra };
  const dctx: RenderContext = { ...X.makeCtx(X.snapshotOf(structuredClone(doc)), tpl).ctx, ...extra };
  const html = await H.assemble.assembleHtml(hctx, { preview: false });
  const { bytes } = await X.assemble.assembleDocx(dctx);
  const { unzipSync } = await import("fflate");
  const files = unzipSync(bytes);
  const dec = new TextDecoder();
  const parts: Record<string, string> = {};
  for (const [k, v] of Object.entries(files)) if (/\.xml$|\.rels$/.test(k)) parts[k] = dec.decode(v);
  return { html, parts, part: (n) => parts[n] ?? "" };
}

const NBSP = /\u00a0/g;
const wText = (xml: string): string => [...xml.matchAll(/<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>/g)].map((m) => m[1]).join("").replace(NBSP, " ");
const footers = (parts: Record<string, string>): string =>
  Object.keys(parts)
    .filter((k) => /^word\/footer\d*\.xml$/.test(k))
    .sort()
    .map((k) => wText(parts[k]))
    .join("\n");
const htmlText = (h: string): string => H.textOf(h).replace(NBSP, " ");

describe("RV-1b helper: faceRevisionCode", () => {
  test("code only with a stored number and a revision letter; otherwise undefined (callers keep today's value)", () => {
    expect(faceRevisionCodeOf("C", 12)).toBe("C.012");
    expect(faceRevisionCodeOf("C", 1000)).toBe("C.1000");
    expect(faceRevisionCodeOf("AA", 7)).toBe("AA.007");
    expect(faceRevisionCodeOf("C", undefined)).toBeUndefined();
    expect(faceRevisionCodeOf("1", 12)).toBeUndefined(); // legacy stored value: the face prints it as before
    expect(faceRevisionCodeOf("C", 1_000_000)).toBeUndefined(); // out of the C51 range: never breaks a render
    expect(faceRevisionCodeOf("C", 12)).toBe(formatRevisionCode("C", 12));
    const ctx = { snapshot: { doc: { meta: { rev: "C" } } } };
    expect(faceRevisionCode(ctx)).toBeUndefined();
    expect(faceRevisionCode({ ...ctx, revisionNo: 12 })).toBe("C.012");
  });

  test("spine, core description and HTML register meta: code with a number, letter without", () => {
    const meta = { title: "T", docNumber: "012/GSP/KT/XI/2026", rev: "C", typeCode: "KT", language: "ID", issueDate: "2026-11-06", classification: "TERBATAS" };
    expect(spineTextOf(meta as never, {}, "C.012")).toBe("KT · ID · REV C.012 · XI · 2026");
    expect(spineTextOf(meta as never, {})).toBe("KT · ID · REV C · XI · 2026");
    expect(corePropsXml(meta as never, 12)).toContain("<dc:description>012/GSP/KT/XI/2026 · REV C.012 · TERBATAS</dc:description>");
    expect(corePropsXml(meta as never)).toContain("<dc:description>012/GSP/KT/XI/2026 · REV C · TERBATAS</dc:description>");
    expect(registerFaceMeta(meta as never, 12).rev).toBe("C.012");
    expect(registerFaceMeta(meta as never)).toBe(meta as never); // same object: byte-identical furniture
    expect(meta.rev).toBe("C"); // the stored meta is never written
  });
});

describe("RV-1b face, stored revision 12 letter C (AC-REV-4)", () => {
  test("HTML: cover REVISI row, register foot, spine print C.012; studio:revision stays C", async () => {
    const r = await renderBoth(docC(), 12);
    const text = htmlText(r.html);
    expect(text).toContain("C.012 · 6 November 2026"); // cover control row REVISI (engine-built)
    expect(/"REV[ \u00a0]" "C\.012"/.test(r.html)).toBe(true); // paged register boxes (@page margin content)
    expect(text).toContain("REV C.012 · 06-XI-2026"); // screen register foot
    expect(text).toContain("KT · ID · REV C.012 · XI · 2026"); // spine
    expect(r.html.includes('<meta name="studio:revision" content="C">')).toBe(true);
    expect(/REV[ \u00a0]C(?!\.012)\b/.test(r.html)).toBe(false);
  });

  test("DOCX: footer register, spine, cover REVISI and core description print C.012", async () => {
    const r = await renderBoth(docC(), 12);
    expect(footers(r.parts)).toContain("REV C.012 · 06-XI-2026");
    const body = wText(r.part("word/document.xml"));
    expect(body).toContain("KT · ID · REV C.012 · XI · 2026");
    expect(body).toContain("C.012 · 6 November 2026");
    expect(r.part("docProps/core.xml")).toContain("<dc:description>012/GSP/KT/XI/2026 · REV C.012 · TERBATAS</dc:description>");
  });

  test("twins agree: with a control-sheet revision table (last row A) both formats print the formatter's C.012", async () => {
    const r = await renderBoth(docC(), 12);
    // Without a number the DOCX footer prints the control-sheet cell (A) and the HTML foot the letter (C): the
    // 1.3.4 twin mismatch (spec 04 §1.1). With a number both print the formatter's value.
    expect(footers(r.parts)).not.toMatch(/REV A\b/);
    const base = await renderBoth(docC());
    expect(footers(base.parts)).toMatch(/REV A · 06-XI-2026/);
    expect(htmlText(base.html)).toContain("REV C · 06-XI-2026");
  });

  test("the written cover control block keeps the writer's REVISI words (submitted content)", async () => {
    const d = structuredClone(X.loadFixture()) as StudioDocV1;
    const r = await renderBoth(d, 12);
    expect(wText(r.part("word/document.xml"))).toContain("A · 6 November 2026");
    expect(htmlText(r.html)).toContain("A · 6 November 2026");
  });
});

describe("RV-1b without a revision number (previews, pure renders)", () => {
  test("letter only: no face code anywhere; core description REV C; spine REV C", async () => {
    const r = await renderBoth(docC());
    expect(/\bC\.\d{3}\b/.test(r.html)).toBe(false);
    for (const [k, v] of Object.entries(r.parts)) expect({ k, hit: /\bC\.\d{3}\b/.test(v) }).toEqual({ k, hit: false });
    expect(r.part("docProps/core.xml")).toContain("· REV C ·");
    expect(htmlText(r.html)).toContain("KT · ID · REV C · XI · 2026");
  });

  test("engine-rev-a fixtures: the numbered render differs from the plain one only in the face code", async () => {
    for (const [fixture, format] of FACE_CORPUS) {
      if (format === "html") {
        const plain = await renderFaceHtml(fixture);
        const numbered = await renderFaceHtml(fixture, 12);
        expect(numbered === plain).toBe(false);
        // The paged register boxes align their cells with NBSP padding computed from the value widths
        // (html/base/shell.ts register boxes), so the longer code also shortens the padding next to it.
        const pad = (h: string): string => h.replace(/\u00a0+/g, "\u00a0");
        expect(pad(numbered.replace(/\bA\.012\b/g, "A")) === pad(plain)).toBe(true);
      } else {
        const plain = await renderFaceDocx(fixture);
        const numbered = await renderFaceDocx(fixture, 12);
        expect(Object.keys(numbered.files).sort()).toEqual(Object.keys(plain.files).sort());
        const changed: string[] = [];
        for (const name of Object.keys(plain.files)) {
          const a = plain.part(name);
          const b = numbered.part(name);
          if (a !== b) changed.push(name);
          // The spine cell is sized to its text (exact row height), so the longer spine string also moves that one
          // `w:trHeight` value; nothing else differs.
          const h = (x: string): string => x.replace(/<w:trHeight w:val="\d+" w:hRule="exact"\/>/g, "<w:trHeight/>");
          expect({ name, same: h(b.replace(/\bA\.012\b/g, "A")) === h(a) }).toEqual({ name, same: true });
        }
        expect(changed.sort()).toEqual(["docProps/core.xml", "word/document.xml", "word/footer4.xml"]);
      }
    }
  });

  test("two plain renders are byte-identical (determinism kept)", async () => {
    const a = await renderFaceDocx("terbit_rev_a");
    const b = await renderFaceDocx("terbit_rev_a");
    expect(Buffer.from(a.bytes).equals(Buffer.from(b.bytes))).toBe(true);
    const c = await renderFaceDocx("terbit_rev_a", 12);
    const d = await renderFaceDocx("terbit_rev_a", 12);
    expect(Buffer.from(c.bytes).equals(Buffer.from(d.bytes))).toBe(true);
  });
});
