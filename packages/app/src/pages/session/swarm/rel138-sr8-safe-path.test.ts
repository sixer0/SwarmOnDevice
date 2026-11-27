// Swarm 1.3.8 row 96 (SR-8 app half, register N-49): the app's safe-path regex equals Studio's one definition
// `SAFE_REL_PATH` (row 95), so the two cannot drift apart again.
import { describe, expect, test } from "bun:test"
import { FINAL_PATH_SAFE } from "./mission-alerts"

// Loaded by a computed path: the app's tsconfig project does not include datum-studio sources (TS6307), and the app
// never imports datum-studio at run time; only this pin test reads the DS module (same method as
// v135-revision-label-copy.test.ts).
const DS_SAFE_PATH = new URL("../../../../../datum-studio/src/mcp-host/safe-path.ts", import.meta.url).pathname
const ds = (await import(DS_SAFE_PATH)) as { SAFE_REL_PATH: RegExp }

describe("SR-8: app FINAL_PATH_SAFE equals DS SAFE_REL_PATH", () => {
  test("same source and flags", () => {
    expect(ds.SAFE_REL_PATH).toBeInstanceOf(RegExp)
    expect(FINAL_PATH_SAFE.source).toBe(ds.SAFE_REL_PATH.source)
    expect(FINAL_PATH_SAFE.flags).toBe(ds.SAFE_REL_PATH.flags)
  })

  test("same verdicts at the edges", () => {
    const cases = [
      "/Users/a/Report (final).pdf",
      "C:\\Docs\\a-b_c,1@2.docx",
      "a".repeat(512),
      "a".repeat(513),
      "",
      "a\nb",
      "a<b>",
      "a`b",
      "a|b",
      "[x]",
    ]
    for (const c of cases) expect(FINAL_PATH_SAFE.test(c)).toBe(ds.SAFE_REL_PATH.test(c))
  })
})
