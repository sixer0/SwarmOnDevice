// Swarm 1.3.8 row 77c (H138-07, spec DIAG 5.2): the studio_render reply carries one PAGE_REFLOWED line per figure the
// render moved, in the existing `page fill:` block. The lines come from the render job log (render_job.engine.log),
// where render.ts writes them with logPageReflowed (row 77b). A render that moved nothing replies as before.
import { useStudioEnv } from "../ported/_env";
useStudioEnv();
import { describe, expect, test } from "bun:test";
import type { RenderLogEntry } from "@/lib/studio/contract";
import { logPageReflowed, pageReflowedNotices } from "@/lib/studio/engine/docx/figures/page-fill";
import { pageFillLines, renderVerifyWrapper } from "../../src/mcp-host/verify/render-wrapper.ts";

/** The job-log entries render.ts writes for these moves (joblog.renderLog maps them as below). */
function engineJson(moves: Parameters<typeof pageReflowedNotices>[0], lang: "ID" | "EN" = "ID", docx = false): string {
  const log: Array<Record<string, unknown>> = [{ level: "info", source: "services/render", message: "pdf printed", code: "PDF_PRINTED" }];
  logPageReflowed({ fixedDate: "2026-11-25", log: (e: RenderLogEntry) => void log.push({ level: e.level, source: "engine", message: e.message, code: e.code, address: e.address }) }, pageReflowedNotices(moves, lang, docx));
  return JSON.stringify({ errors: [], log, logDropped: 0 });
}

const MOVE = { page: 29, fill: 0.62, figure: "Gambar 5.1", address: "5.1.6", k: 3 };

function narrowStore(engine: string | null, bytes: Record<string, Uint8Array>) {
  const row = (id: string, format: string) => ({ id, document_id: "d1", revision_id: null, render_job_id: "job-1", format, role: "PRIMARY", figure_label: null, rel_path: `x/${id}`, sha256: "a".repeat(64), lint_verdict: "PASS", scope_kind: "DOCUMENT", draft: 0 });
  const get = (sql: string, params: unknown[]) => (sql.includes("FROM render_job") && params[0] === "job-1" && engine !== null ? { engine } : undefined);
  return {
    rootDir: "/rel138-r77c-store",
    transaction: async <R,>(fn: (tx: never) => Promise<R>) => fn({ get, run: () => undefined, all: () => [] } as never),
    getOutput: async (id: string) => (id === "o-pdf" ? row(id, "PDF") : id === "o-html" ? row(id, "HTML") : null),
    readOutputVerified: async (id: string) => bytes[id],
    getDocument: async () => null,
    getRevision: async () => null,
    getTemplateVersion: async () => null,
    putOutputVerification: async () => undefined,
    revisionVerification: async () => ({ outputs: [] }),
  };
}

async function renderReply(engine: string | null) {
  // A PDF the page-fill reader cannot measure: PAGE_NEAR_EMPTY is not checked, so only the reflow lines can appear.
  const bytes = { "o-pdf": new TextEncoder().encode("%PDF-1.4 broken"), "o-html": new TextEncoder().encode("<html></html>") };
  const hostLogs: string[] = [];
  const w = renderVerifyWrapper(narrowStore(engine, bytes) as never, { log: (level: string, source: string, message: string) => void hostLogs.push(`${level} ${source} ${message}`) });
  const reply = () => ({ content: [{ type: "text" as const, text: "render d1 ok" }], structuredContent: { outputs: [{ id: "o-pdf", format: "PDF", role: "PRIMARY", sha256: "a".repeat(64) }, { id: "o-html", format: "HTML", role: "PRIMARY", sha256: "a".repeat(64) }] } });
  const next = Object.assign(async () => reply(), { basis: { get: () => null, restore: () => undefined } });
  const r = await w.call({ documentId: "d1", formats: ["pdf", "html"] }, { sessionId: "s", agentId: "swarm", fileRoot: "/rel138-r77c" } as never, next as never);
  return { r, texts: (r.content ?? []).map((c) => (c.type === "text" ? c.text : "")), hostLogs };
}

describe("row 77c: PAGE_REFLOWED in the studio_render reply", () => {
  test("a reflowed render: the reply's `page fill:` block carries the PAGE_REFLOWED line in plain prose", async () => {
    const { r, texts } = await renderReply(engineJson([MOVE], "ID", true));
    expect(r.isError).toBeUndefined();
    const block = texts.find((t) => t.startsWith("page fill:"))!;
    expect(block.split("\n")).toEqual([
      "page fill: 1 figure(s) moved forward to fill a nearly empty page (PAGE_REFLOWED notice; only the rendered files changed, the Studio document did not)",
      "  PAGE_REFLOWED address=5.1.6: halaman 29: Gambar 5.1 dipindah setelah 3 paragraf agar halaman terisi 62%; urutan di dokumen Studio tidak berubah; DOCX memakai urutan yang sama, halaman Word dapat berbeda",
    ]);
    expect(texts.at(-1)).toBe(block);
    expect(Object.keys(r.structuredContent as object)).not.toContain("pageFill"); // text only, no schema change
  });

  test("an unchanged render (no PAGE_REFLOWED in the job log, or no job row): no `page fill:` block", async () => {
    for (const engine of [engineJson([]), null, "not json"]) {
      const { r, texts, hostLogs } = await renderReply(engine);
      expect(r.isError).toBeUndefined();
      expect(texts.some((t) => t.startsWith("page fill:"))).toBe(false);
      expect(texts.join("\n")).not.toContain("PAGE_REFLOWED");
      if (engine === "not json") expect(hostLogs.some((l) => l.startsWith("error studio_render.page_fill PAGE_REFLOWED notices could not be read"))).toBe(true);
    }
  });

  test("pageFillLines: one line per move (EN), unsafe text and addresses withheld, empty list = as before", () => {
    const log = () => undefined;
    const lines = pageFillLines([], null, log, "d1", [
      { message: pageReflowedNotices([MOVE], "EN")[0].message, address: "5.1.6" },
      { message: "page 4: <script> moved", address: "x <y>" },
    ])!;
    expect(lines).toEqual([
      "page fill: 2 figure(s) moved forward to fill a nearly empty page (PAGE_REFLOWED notice; only the rendered files changed, the Studio document did not)",
      "  PAGE_REFLOWED address=5.1.6: page 29: Gambar 5.1 moved after 3 paragraph(s) so the page is 62% full; the order in the Studio document is unchanged",
      "  PAGE_REFLOWED: figure moved (text withheld: not a safe token; see the render log)",
    ]);
    expect(pageFillLines([], null, log, "d1", [])).toBeNull();
    expect(pageFillLines([], null, log, "d1")).toBeNull();
  });
});
