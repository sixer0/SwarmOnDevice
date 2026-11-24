/**
 * Aparatus tabel/figur HTML (S23): caption di atas, baris SUMBER + PROVENANS
 * di bawah, baris KUNCI figur. Padanan DOCX S17/S19 (DT-15, P5-17..P5-24,
 * P4A-06/07): caption = label (peran `caption.labelRun`) + pemisah
 * (`render.caption.separator`) + teks; SUMBER = label kapital (`labelRun`
 * peran `table.source`/`figure.source`) + isi + `PROVENANS` glif bertanda.
 */
import { isPrintedMark, type Caption, type Inline, type NormBlock, type ProvenanceMark, type RenderContext, type RoleKey, type RunProps, type SourceLine } from "../../../contract";
import { snapApparatusPara } from "../../docx/blocks/rhythm";
import { apparatusLabelRunText, artifactLabelText, keyLineText, provenanceMarkLabelText, wrapperLangOf } from "../../front/texts";
import { mapKeyRowText } from "../../diagram/core/sheet";
import { KEY_ENTRY_GAP_MM, KEY_SAMPLE_GAP_MM, KEY_SAMPLE_MM } from "../../diagram/core/bands";
import type { KeyEntry, KeySample } from "../../diagram/core/key";
import { FACES, colourOf } from "../../diagram/core/tokens";
import { hatchLinesSvg } from "../../diagram/core/svg";
import { KEY_SAMPLE_H_MM, KEY_SAMPLE_LINE_RISE_MM, keySamplePaint } from "../../diagram/core/key-sample"; // row 123-C (SR-4)
import { escText } from "./escape";
import { inlineHtml, inlinePlain, paraHtml } from "./inline";
import { color, css, fontFamily, hexCss, labels, markColor, markGlyph, pBool, pNum, pStr, role, ruleCss, runCss } from "./style";

/** Label artefak: caption.label > label penomoran blok > numbering snapshot. */
export function artifactLabel(block: NormBlock, ctx: RenderContext, caption?: Caption): string {
  if (caption?.label) return caption.label;
  if (block.artifactLabel) return block.artifactLabel;
  return ctx.snapshot?.numbering?.[block.blockId] ?? "";
}

/**
 * Inline aparatus untuk tampilan: run penanda label ID ("SUMBER  ", "KUNCI  " dari compose) memakai
 * kata bahasa dokumen (S13/F-2). Dokumen ID: objek yang sama dikembalikan (HTML ID byte-sama).
 */
function localizedApparatus<T extends Inline | undefined>(x: T, ctx: RenderContext): T {
  const lang = wrapperLangOf(ctx.snapshot?.doc?.meta);
  if (lang === "ID" || !x || !("runs" in x)) return x;
  return { ...x, runs: x.runs.map((r) => ("t" in r ? { ...r, t: apparatusLabelRunText(r.t, lang) } : r)) } as T;
}

/**
 * C22b / GF-21 (R-74, opt-in): `base` = garis dasar (twip) dari pemanggil (tabel tingkat atas, figur; = DOCX
 * `apparatusParaAdjust`). Dengan `base`, jarak paragraf apparatus dikunci dan leading-nya tetap (GF-21 (a), `snapApparatusPara`,
 * sama dengan DOCX: sebelum ke kisi dengan minimum satu garis dasar, sesudah yang ditulis diganjal ke kisi) dan margin mm tetap
 * HTML (caption 2,2 mm, SUMBER 2,2 mm, KUNCI 1,6 mm) tidak dipasang agar tidak menimpa irama. Tanpa `base` = apa adanya.
 */
function snapped<T extends object>(f: T | undefined, base: number | undefined): T | undefined {
  return base === undefined ? f : (snapApparatusPara(f ?? {}, base) as T);
}

/** Paragraf caption (di atas objek). Label tampil berbahasa dokumen (D-3); alamat tetap. */
export function captionHtml(caption: Caption | undefined, rawLabel: string, ctx: RenderContext, extra?: string, base?: number): string {
  if (!caption) return "";
  const label = artifactLabelText(rawLabel, wrapperLangOf(ctx.snapshot?.doc?.meta));
  const p = ctx.tpl.params;
  const rf = role(ctx, "caption");
  // Row 123 (C40 FIX CP-28, ID p.41 DT-15 "Label caption selalu kapital tebal dengan nomor"): the label is always bold
  // capitals, as DOCX row 122; neither the template role nor labelProps can turn it off (row 98: label not bold).
  const labelRun: RunProps = { ...(rf.labelRun ?? rf.run ?? {}), ...(caption.labelProps ?? {}), b: true, caps: true };
  const sep = caption.separator ?? pStr(p, "render.caption.separator", " ");
  let inner = "";
  if (label) inner += `<span class="st-caption-label" style="${escText(runCss(labelRun, p))}">${escText(label)}</span>`;
  if (label && sep) inner += sep === "\t" ? `<span style="display:inline-block;min-width:3mm">&#9;</span>` : escText(sep);
  inner += inlineHtml(caption.inline, rf.run ?? {}, p, "caption");
  return paraHtml(inner, snapped(caption.format ?? rf.para, base), css("break-after:avoid", base === undefined ? extra : undefined), "st-caption");
}

/**
 * Row 123 (C40 FIX CP-26, ID p.51 DT-10a "Tidak ada unsur yang lebih lebar dari 166 mm"): a SUMBER line stays inside
 * the text span: no wider than 166 mm and broken anywhere rather than run past the edge (row 98: 190.4 mm).
 */
export const SOURCE_SPAN_CSS = "max-width:166mm;overflow-wrap:anywhere";

/**
 * Row 123 (C40 FIX CP-26 + CP-37): CSS of a SUMBER paragraph: the 166 mm span, and the paragraph's own font size =
 * the SUMBER text run, so the separating spaces between the label, text and PROVENANS do not carry the inherited
 * 9.5 pt body size (their line box overlapped the next line by 0.7 mm in the Chromium 1234 print).
 */
export function sourceParagraphCss(ctx: RenderContext, roleKey: RoleKey): string {
  const sz = role(ctx, roleKey).run?.szHalfPt;
  return css(SOURCE_SPAN_CSS, typeof sz === "number" && sz > 0 ? `font-size:${sz / 2}pt` : undefined);
}

// Swarm 1.3.7 row 31b (for row 142): the ID key label is now KETERANGAN; KUNCI stays for legacy content.
const LABEL_LEAD_RE = /^\s*(sumber|source|keterangan|kunci|key)\b/i;

/**
 * Daftar tanda provenans ber-glif: `◇ PEMASOK · ◫ PUSTAKA`. Swarm 1.3.5 row PU-2 (U12, U16, spec 04 §2.3): only the
 * printed marks (`isPrintedMark`); TERUKUR, DITURUNKAN and ASUMSI are data and print nothing (DOCX twins
 * tables/render.ts `sourceRuns`, figures/figure.ts `provenanceMarksXml`, figures/derivation.ts `glyphXml`).
 */
export function provenanceHtml(marks: readonly ProvenanceMark[], ctx: RenderContext, textRun: RunProps): string {
  const p = ctx.tpl.params;
  const rail = role(ctx, "rail.mark");
  const parts: string[] = [];
  for (const m of marks.filter(isPrintedMark)) {
    const glyphRun: RunProps = { faceRole: "symbolGlyph", ...(rail.glyphRun?.[m] ?? {}) };
    const glyphStyle = css(
      `font-family:${fontFamily(glyphRun, p) ?? "sans-serif"}`,
      // Row 123 (C40 FIX CP-37, ID p.52 Tabel 8.3): the glyph takes the size of its label run. Before, it inherited the
      // body size (9.5 pt in a 6.5 pt SUMBER line), so the SUMBER and PROVENANS lines overlapped by 1.8 pt.
      textRun.szHalfPt !== undefined ? `font-size:${textRun.szHalfPt / 2}pt` : undefined,
      `color:${hexCss(glyphRun.color) ?? markColor(ctx.tpl, m)}`,
      "font-style:normal",
    );
    parts.push(
      `<span class="st-mark" data-mark="${escText(m)}"><span style="${escText(glyphStyle)}">${escText(markGlyph(p, m))}</span>` +
        `&#160;<span style="${escText(runCss(textRun, p))}">${escText(provenanceMarkLabelText(m, wrapperLangOf(ctx.snapshot?.doc?.meta)))}</span></span>`,
    );
  }
  return parts.join(" · ");
}

/**
 * Isi baris SUMBER (tanpa elemen pembungkus). Label `SUMBER` ditambahkan bila
 * teks sumber belum diawali kata itu (benchmark kadang menulisnya literal).
 */
export function sourceInner(source: SourceLine, ctx: RenderContext, roleKey: RoleKey): string {
  const src: SourceLine = { ...source, inline: localizedApparatus(source.inline, ctx) };
  const p = ctx.tpl.params;
  const rf = role(ctx, roleKey);
  const L = labels(ctx);
  const textRun = rf.run ?? {};
  const labelRun: RunProps = { ...(rf.labelRun ?? textRun), caps: true, b: rf.labelRun?.b ?? true };
  let inner = "";
  if (!LABEL_LEAD_RE.test(inlinePlain(src.inline))) {
    inner += `<span class="st-source-label" style="${escText(runCss(labelRun, p))}">${escText(L.source)}</span>&#160;&#160;`;
  }
  inner += inlineHtml(src.inline, textRun, p, roleKey);
  // PU-2: when no printed mark remains, the PROVENANS key and its spacer are omitted.
  const marks = (src.provenance ?? []).filter(isPrintedMark);
  if (marks.length > 0 && pBool(p, "source.glyphKey.include", true)) {
    inner +=
      `<span style="display:inline-block;min-width:4mm"></span>` +
      `<span class="st-source-label" style="${escText(runCss(labelRun, p))}">${escText(L.provenance)}</span>&#160;&#160;` +
      provenanceHtml(marks, ctx, textRun);
  }
  return inner;
}

/** Paragraf SUMBER di bawah objek (garis rambut di atas, pola RL `.src`). */
export function sourceParagraphHtml(src: SourceLine | undefined, ctx: RenderContext, roleKey: RoleKey, ruleAbove: boolean, base?: number): string {
  if (!src) return "";
  const p = ctx.tpl.params;
  const rf = role(ctx, roleKey);
  const hair = ruleAbove ? `border-top:${ruleCss(pNum(p, "rules.hairMm", 0.2), color(ctx.tpl, "rules.hair.colour", "ink200"))};padding-top:1.6mm` : "";
  return paraHtml(sourceInner(src, ctx, roleKey), snapped(src.format ?? rf.para, base), css(base === undefined ? "margin-top:2.2mm" : undefined, hair, "break-before:avoid", sourceParagraphCss(ctx, roleKey)), "st-source");
}

/**
 * Row 123 (C40 FIX CP-35, ID p.13, p.67 Tabel 10.4): an Indonesian document prints its key line in Indonesian: the
 * label KUNCI and the edge kinds named by their line pattern (`keyLineText`); other languages unchanged.
 */
function idKeyLine<T extends Inline | undefined>(x: T, ctx: RenderContext): T {
  const lang = wrapperLangOf(ctx.snapshot?.doc?.meta);
  if (lang !== "ID" || !x) return x;
  // Swarm 1.3.3 row 45 (ST-3.6): worded row by row with the function the SVG key line uses
  // (`diagramApparatusOptions().keyRowText`), so the page row and the SVG key read the same.
  const word = (t: string): string => mapKeyRowText(t, (row) => keyLineText(row, lang));
  if ("text" in x) return { ...x, text: word(x.text) } as T;
  return { ...x, runs: x.runs.map((r) => ("t" in r ? { ...r, t: word(r.t) } : r)) } as T;
}

// ------------------------------------------------------------------ Swarm 1.3.7 row 84 (spec F 5, F3)
/** Height (mm) of one key sample box; the width is `KEY_SAMPLE_MM` (spec F 5: 6.0 x 3.0 mm). Row 123-C: core value. */
export { KEY_SAMPLE_H_MM };
/** Corpus 12.3: the sample line lies 0.70 mm above the label baseline (row 123-C: core/key-sample.ts value). */
const KEY_SAMPLE_RISE_MM = KEY_SAMPLE_LINE_RISE_MM;
/** Corpus 12.3 (row 32 note): gap from the KETERANGAN label to the first entry, about 1.75 mm. */
const KEY_LABEL_GAP_MM = 1.75;
/** Distance from the sample's bottom edge down to the baseline, so the line midline sits `KEY_SAMPLE_RISE_MM` above it. */
const KEY_SAMPLE_DROP_MM = KEY_SAMPLE_H_MM / 2 - KEY_SAMPLE_RISE_MM;

/** One page key entry as compose carries it (`keyEntries`, spec F 5.1, internal block field). */
/** @internal test seam */
export type KeyEntryHtml = Pick<KeyEntry, "symbol" | "sample" | "label">;

const f2 = (v: number): string => String(Math.round(v * 100) / 100);

/**
 * Inner markup (user units = mm, box 0..KEY_SAMPLE_MM x 0..KEY_SAMPLE_H_MM) of one key sample, drawn with the values the
 * drawing prints (spec F 5: same dash pattern, colour token and weight as the connector; node stroke token and hatch
 * for a box; the symbol or mark glyph), so DATUM-25 counts no new colour. "" = no sample (`none`, unknown symbol).
 * Every element lies inside the sample box. Row 123-C (SR-4): the paint (numbers, tokens, the C29 centred dash phase,
 * hatch, glyph size) is core/key-sample.ts `keySamplePaint`, which the SVG key (build/svg.ts `keySampleSvg`, row 96) and
 * the DOCX key picture (docx/figures/figure.ts `keySamplePng`, row 85) read too; this function only writes the HTML form.
 */
/** @internal test seam */
export function keySampleMarkup(sample: KeySample): string {
  try {
    const p = keySamplePaint(sample);
    if (!p) return "";
    const W = p.widthMm;
    const H = p.heightMm;
    if (p.kind === "line") {
      const y = f2(H / 2);
      const dashAttr = p.dash ? ` stroke-dasharray="${escText(p.dash)}" stroke-dashoffset="${f2(p.dashOffsetMm)}"` : "";
      return `<line x1="0" y1="${y}" x2="${f2(W)}" y2="${y}" stroke="${colourOf(p.colourToken)}" stroke-width="${f2(p.strokeWidthMm)}"${dashAttr}/>`;
    }
    if (p.kind === "box") {
      const sw = p.strokeWidthMm;
      const hatch = p.hatchAngle === null ? "" : hatchLinesSvg(sw, sw, W - 2 * sw, H - 2 * sw, p.hatchAngle as 45 | 135);
      return `${hatch}<rect x="${f2(sw / 2)}" y="${f2(sw / 2)}" width="${f2(W - sw)}" height="${f2(H - sw)}" fill="none" stroke="${colourOf(p.strokeToken as string)}" stroke-width="${f2(sw)}"/>`;
    }
    if (p.kind === "mark") {
      return `<text x="${f2(W / 2)}" y="${f2(H / 2 + p.sizeMm * 0.35)}" font-family="${escText(String(FACES.mono))}" font-size="${f2(p.sizeMm)}" fill="${colourOf(p.fillToken)}" text-anchor="middle">${escText(p.glyph)}</text>`;
    }
    const markup = p.markup.replace(/stroke-width="([\d.]+)"/g, (_m, w: string) => `stroke-width="${f2(Number(w) / p.scale)}"`);
    return `<g transform="translate(${f2((W - H) / 2)} 0) scale(${Math.round(p.scale * 10000) / 10000})">${markup}</g>`;
  } catch {
    return ""; // unknown symbol or token: the entry prints text-only, as a `none` sample
  }
}

/** Inline `<svg class="st-key-sample">` of one entry (6 x 3 mm), "" when the entry has no sample. */
/** @internal test seam */
export function keySampleHtml(entry: KeyEntryHtml): string {
  const inner = keySampleMarkup(entry.sample);
  if (!inner) return "";
  const style = css(`vertical-align:-${f2(KEY_SAMPLE_DROP_MM)}mm`, `margin-right:${f2(KEY_SAMPLE_GAP_MM)}mm`, "overflow:hidden", "flex:none");
  return (
    `<svg class="st-key-sample" data-key-sample="${escText(entry.symbol)}" width="${f2(KEY_SAMPLE_MM)}mm" height="${f2(KEY_SAMPLE_H_MM)}mm" ` +
    `viewBox="0 0 ${f2(KEY_SAMPLE_MM)} ${f2(KEY_SAMPLE_H_MM)}" aria-hidden="true" focusable="false" style="${escText(style)}">${inner}</svg>`
  );
}

/** Entries a block carries in `keyEntries` (internal), validated; [] when absent or malformed. */
export function keyEntriesOf(content: unknown): KeyEntryHtml[] {
  const raw = content && typeof content === "object" ? (content as { keyEntries?: unknown }).keyEntries : undefined;
  if (!Array.isArray(raw)) return [];
  const out: KeyEntryHtml[] = [];
  for (const e of raw) {
    if (!e || typeof e !== "object") continue;
    const { symbol, sample, label } = e as Partial<KeyEntryHtml>;
    if (typeof label !== "string" || label.trim() === "") continue;
    const ok = sample && typeof sample === "object" && typeof (sample as { kind?: unknown }).kind === "string";
    out.push({ symbol: typeof symbol === "string" ? symbol : "", sample: ok ? (sample as KeySample) : { kind: "none" }, label });
  }
  return out;
}

/**
 * Row 84 (spec F 5, F3): the key row with samples. Label KETERANGAN/KEY, then per entry the sample and its label,
 * in a flex row that wraps (an entry never breaks inside). Every sample sits inside this paragraph (the key band).
 * Indonesian documents word each label as the text row does (`keyLineText`).
 */
function keyEntriesHtml(entries: readonly KeyEntryHtml[], ctx: RenderContext, base?: number): string {
  const p = ctx.tpl.params;
  const rf = role(ctx, "figure.keyRow");
  const textRun = rf.run ?? {};
  const labelRun: RunProps = { ...(rf.labelRun ?? textRun), caps: true, b: rf.labelRun?.b ?? true };
  const lang = wrapperLangOf(ctx.snapshot?.doc?.meta);
  const word = (t: string): string => (lang === "ID" ? mapKeyRowText(t, (row) => keyLineText(row, lang)) : t);
  let inner = `<span class="st-key-label" style="${escText(css(runCss(labelRun, p), `margin-right:${f2(KEY_LABEL_GAP_MM - KEY_ENTRY_GAP_MM)}mm`))}">${escText(labels(ctx).key)}</span>`;
  for (const e of entries) {
    inner +=
      `<span class="st-key-entry" data-key-entry="${escText(e.symbol)}" style="white-space:nowrap">` +
      keySampleHtml(e) +
      inlineHtml({ text: word(e.label) }, textRun, p, "figure.keyRow") +
      `</span>`;
  }
  const flex = css("display:flex", "flex-wrap:wrap", "align-items:baseline", `column-gap:${f2(KEY_ENTRY_GAP_MM)}mm`);
  return paraHtml(inner, snapped(rf.para, base), css(base === undefined ? "margin-top:1.6mm" : undefined, flex), "st-key");
}

/**
 * Baris KUNCI figur (peran `figure.keyRow`). Row 84: with `entries` (the block's `keyEntries`) the key prints its
 * samples (`keyEntriesHtml`); without them the text form is printed as before (byte-identical).
 */
export function keyRowHtml(keyRowIn: Parameters<typeof inlineHtml>[0], ctx: RenderContext, base?: number, entries?: readonly KeyEntryHtml[]): string {
  if (entries && entries.length > 0) return keyEntriesHtml(entries, ctx, base);
  const keyRow = idKeyLine(localizedApparatus(keyRowIn, ctx), ctx);
  if (!keyRow) return "";
  const p = ctx.tpl.params;
  const rf = role(ctx, "figure.keyRow");
  const textRun = rf.run ?? {};
  const labelRun: RunProps = { ...(rf.labelRun ?? textRun), caps: true, b: rf.labelRun?.b ?? true };
  let inner = "";
  if (!LABEL_LEAD_RE.test(inlinePlain(keyRow))) {
    inner += `<span class="st-key-label" style="${escText(runCss(labelRun, p))}">${escText(labels(ctx).key)}</span>&#160;&#160;`;
  }
  inner += inlineHtml(keyRow, textRun, p, "figure.keyRow");
  return paraHtml(inner, snapped(rf.para, base), base === undefined ? "margin-top:1.6mm" : undefined, "st-key");
}
