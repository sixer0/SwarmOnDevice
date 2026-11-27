// Swarm 1.3.5 row RV-1b: the render corpus of AC-REV-4 "byte-identical to base without a revision number".
// Renders the engine-rev-a fixtures (HTML fixture, DOCX fixture) to HTML and DOCX with the canonical profile, with no
// revision number on the context, and returns the sha256 of each output. The base values were saved by running this
// file before the RV-1b vendor edits were active (fixtures/rv1b-base-face-sha.json).
import { createHash } from "node:crypto";
import { unzipSync } from "fflate";
import type { RenderContext } from "../../vendor/src/lib/studio/contract";
import * as H from "../engine-rev-a/html/_kit";
import * as X from "../engine-rev-a/docx/_kit";

const sha = (b: Uint8Array | string): string => createHash("sha256").update(b).digest("hex");

export type FaceFormat = "html" | "docx";

/** (fixture, format): each engine-rev-a fixture in the format its suite renders, plus the DOCX fixture as HTML. */
export const FACE_CORPUS: ReadonlyArray<readonly [string, FaceFormat]> = [
  ["terbit_rev_a_html", "html"],
  ["terbit_rev_a", "docx"],
  ["terbit_rev_a", "html"],
];

const loadDoc = (fixture: string) => (fixture.endsWith("_html") ? H.loadFixture(fixture) : X.loadFixture(fixture));

/** Render one engine-rev-a fixture to HTML; `revisionNo` set on the context when given. */
export async function renderFaceHtml(fixture: string, revisionNo?: number): Promise<string> {
  const tpl = await H.canonicalTemplate();
  const ctx: RenderContext = { ...H.makeCtx(H.snapshotOf(structuredClone(loadDoc(fixture))), tpl).ctx, ...(revisionNo === undefined ? {} : { revisionNo }) };
  return H.assemble.assembleHtml(ctx, { preview: false });
}

/** Render one engine-rev-a fixture to DOCX bytes and its unzipped parts. */
export async function renderFaceDocx(fixture: string, revisionNo?: number): Promise<{ bytes: Uint8Array; part: (name: string) => string; files: Record<string, Uint8Array> }> {
  const tpl = await X.canonicalTemplate();
  const ctx: RenderContext = { ...X.makeCtx(X.snapshotOf(structuredClone(loadDoc(fixture))), tpl).ctx, ...(revisionNo === undefined ? {} : { revisionNo }) };
  const { bytes } = await X.assemble.assembleDocx(ctx);
  const files = unzipSync(bytes);
  const dec = new TextDecoder();
  return { bytes, files, part: (name) => (files[name] ? dec.decode(files[name]) : "") };
}

/** sha256 per fixture and format, no revision number (the AC-REV-4 base comparison). */
export async function faceCorpusSha(revisionNo?: number): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  for (const [fixture, format] of FACE_CORPUS) {
    out[`${fixture}.${format}`] = format === "html" ? sha(await renderFaceHtml(fixture, revisionNo)) : sha((await renderFaceDocx(fixture, revisionNo)).bytes);
  }
  return out;
}
