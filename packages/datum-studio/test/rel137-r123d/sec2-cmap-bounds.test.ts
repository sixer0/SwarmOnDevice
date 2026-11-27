// Swarm 1.3.7 row 123-D (C67 SEC-2, verification/02_security.md item 6, CWE-835): the ToUnicode CMap reader of the PDF
// page-fill check (V/services/render/pdf-page-fill.ts `parseToUnicode`) looped forever on a bfrange code at or above
// 2^53 (`c++` does not advance an unsafe integer). Bounds now: codes must be safe integers no wider than 32 bits,
// the CMap holds at most PDF_FILL_MAX_CMAP_ENTRIES entries, the input PDF at most PDF_FILL_MAX_PDF_BYTES. Malformed
// input is "unknown": the reader returns null, the render logs PAGE_FILL_UNMEASURED and no PAGE_NEAR_EMPTY verdict.
// The hostile input runs in a child process under a timeout, so a regression fails this test instead of hanging it.
import { describe, expect, test } from "bun:test";
import path from "node:path";

const CHILD = path.join(import.meta.dir, "sec2-cmap-child.ts");
const SPAWN_TIMEOUT_MS = 15_000;
const TEST_TIMEOUT_MS = 30_000;

type Run = { threw: boolean; message?: string; value?: unknown; ms: number };
type Out = Record<"hostile" | "many" | "normal" | "normalPdf" | "hostilePdf" | "hostileFill" | "oversize", Run> & { logs: Array<{ code?: string; level: string }>; unmeasured: string };
type Child = { out: Out | null; timedOut: boolean; stderr: string };

function spawnChild(): Child {
  const r = Bun.spawnSync([process.execPath, CHILD], { cwd: path.join(import.meta.dir, "..", ".."), timeout: SPAWN_TIMEOUT_MS, stdout: "pipe", stderr: "pipe" });
  const text = r.stdout.toString().trim().split("\n").pop() ?? "";
  let out: Out | null = null;
  try {
    out = JSON.parse(text) as Out;
  } catch {
    out = null;
  }
  return { out, timedOut: r.exitCode === null || (r.signalCode ?? null) !== null, stderr: r.stderr.toString().slice(-2000) };
}
let cached: Child | undefined;
const child = (): Child => (cached ??= spawnChild());

describe("SEC-2: hostile ToUnicode CMap and PDF size are bounded", () => {
  test(
    "sec2_cmap_unsafe_integer_range_returns_unknown_not_hang",
    () => {
      const r = child();
      expect({ timedOut: r.timedOut, stderr: r.out ? "" : r.stderr }).toEqual({ timedOut: false, stderr: "" });
      const o = r.out!;
      // the probe of the security review: a 14-hex-digit bfrange code is refused at once
      expect(o.hostile.threw).toBe(true);
      expect(o.hostile.message).toBe("PDF_FILL_CMAP_LIMIT");
      expect(o.hostile.ms).toBeLessThan(1000);
      // the reader treats it as unreadable (unknown), and the render check reports nothing but UNMEASURED
      expect(o.hostilePdf).toMatchObject({ threw: false, value: null });
      expect(o.hostileFill).toMatchObject({ threw: false, value: null });
      expect(o.logs).toEqual([{ code: o.unmeasured, level: "info" }]);
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "sec2_cmap_entry_cap_and_pdf_size_cap",
    () => {
      const o = child().out!;
      // 64 full ranges = 4 194 304 entries: over the cap, refused before any entry is written
      expect(o.many).toMatchObject({ threw: true, message: "PDF_FILL_CMAP_LIMIT" });
      expect(o.many.ms).toBeLessThan(1000);
      // one byte over the PDF size cap: unknown without parsing
      expect(o.oversize).toMatchObject({ threw: false, value: null });
    },
    TEST_TIMEOUT_MS,
  );

  test(
    "sec2_normal_cmap_and_pdf_still_read",
    () => {
      const o = child().out!;
      expect(o.normal).toMatchObject({ threw: false, value: 3 });
      expect(o.normalPdf).toMatchObject({ threw: false, value: 1 });
    },
    TEST_TIMEOUT_MS,
  );
});
