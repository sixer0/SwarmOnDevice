// 1.3.8 row 95 (SR-8, H138-13 DS half; spec DATA 4.2, register N-49, K-21).
//
// The safe-path character class is defined once, in src/mcp-host/safe-path.ts. project-copy.ts, deliverables.ts and
// export/render.ts read `SAFE_REL_PATH` (512); render-wrapper.ts reads `SAFE_PATH_LONG` (1024). No other file under
// src/ writes the class again. The app copy (mission-alerts.ts `FINAL_PATH_SAFE`) is held equal by row 96.
import { describe, expect, test } from "bun:test"
import { readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { SAFE_PATH_LONG, SAFE_REL_PATH } from "../../src/mcp-host/safe-path.ts"
import { finalFileLines } from "../../src/mcp-host/mission/deliverables.ts"
import { projectCopyLines } from "../../src/mcp-host/verify/project-copy.ts"
import { figureLines } from "../../src/mcp-host/verify/render-wrapper.ts"

const SRC = path.join(import.meta.dir, "../../src")
const CLASS_TEXT = "A-Za-z0-9 _.,()@:/"

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? sourceFiles(path.join(dir, e.name)) : /\.tsx?$/.test(e.name) ? [path.join(dir, e.name)] : [],
  )
}

describe("SR-8: one safe-path definition in DS", () => {
  test("the character class is written in exactly one place under src/ (safe-path.ts)", () => {
    const hits = sourceFiles(SRC).flatMap((f) =>
      readFileSync(f, "utf8")
        .split("\n")
        .flatMap((line, i) => (line.includes(CLASS_TEXT) ? [`${path.relative(SRC, f)}:${i + 1}`] : [])),
    )
    expect(hits).toEqual(["mcp-host/safe-path.ts:13"])
  })

  test("the four readers import the shared module and no longer declare their own copy", () => {
    const readers: Array<[string, string]> = [
      ["mcp-host/verify/project-copy.ts", "SAFE_REL_PATH"],
      ["mcp-host/mission/deliverables.ts", "SAFE_REL_PATH"],
      ["mcp-host/mission/export/render.ts", "SAFE_REL_PATH"],
      ["mcp-host/verify/render-wrapper.ts", "SAFE_PATH_LONG"],
    ]
    for (const [file, name] of readers) {
      const text = readFileSync(path.join(SRC, file), "utf8")
      expect(text).toMatch(new RegExp(`import \\{ ${name} \\} from "(\\.\\./)+safe-path\\.ts"`))
      expect(text).not.toMatch(/\b(SAFE_PATH|FINAL_FILE_SAFE_PATH|FIGURE_PATH_SAFE)\s*=/)
    }
  })

  test("the two regexes keep the 1.3.7 sources (no behaviour change)", () => {
    expect(SAFE_REL_PATH.source).toBe(/^[A-Za-z0-9 _.,()@:/\\-]{1,512}$/.source)
    expect(SAFE_PATH_LONG.source).toBe(/^[A-Za-z0-9 _.,()@:/\\-]{1,1024}$/.source)
    expect(SAFE_REL_PATH.flags).toBe("")
    expect(SAFE_PATH_LONG.flags).toBe("")
  })

  test("lengths and characters: 512 vs 1024, markup and line breaks refused", () => {
    const p512 = "/" + "a".repeat(511)
    const p513 = "/" + "a".repeat(512)
    expect(SAFE_REL_PATH.test(p512)).toBe(true)
    expect(SAFE_REL_PATH.test(p513)).toBe(false)
    expect(SAFE_PATH_LONG.test(p513)).toBe(true)
    expect(SAFE_PATH_LONG.test("/" + "a".repeat(1024))).toBe(false)
    expect(SAFE_REL_PATH.test("C:\\Users\\x\\Report (1)-v2.pdf")).toBe(true)
    for (const bad of ["a<b", "a>b", "a[b]", "a`b", "a|b", "a\nb", ""]) expect(SAFE_REL_PATH.test(bad)).toBe(false)
  })

  test("readers still filter through the shared regex", () => {
    const wire = (absolutePath: string) => ({ absolutePath }) as Parameters<typeof finalFileLines>[0][number]
    expect(finalFileLines([wire("/p/deliverables/A.pdf"), wire("/p/<x>.pdf")])).toEqual(["  final file: /p/deliverables/A.pdf"])
    const figs = figureLines({
      items: [{ format: "SVG", label: null, blockId: "b1", path: "/s/" + "f".repeat(600) + ".svg", sha256: "x" }],
      truncated: 0,
    } as Parameters<typeof figureLines>[0])
    expect(figs[1]).toContain("/s/" + "f".repeat(600) + ".svg")
    const lines = projectCopyLines({
      ok: true,
      files: [{ format: "PDF", path: "/p/deliverables/a|b.pdf", sha256: "x", latest: true }],
      dir: "/p/deliverables",
      recorded: false,
      row: null,
      note: null,
    } as unknown as Parameters<typeof projectCopyLines>[0])
    expect(lines.some((l) => l.includes("a|b.pdf"))).toBe(false)
    expect(lines).toContain("  folder: /p/deliverables")
  })
})
