// Swarm 1.3.6 row 12 (spec A section 7.1, register 9.3 / 9.5): the built-in skill text swarm-grading.
// The file is read straight from disk, not through the skill registry (row 38 registers it). Pins: the grade decision
// line verbatim, the 10 workflow ids of register 9.5 in the type table, each named mission type one of the five
// built-in ids (register 9.6 adds design), the built-in shape (mission-control's guards), only real tool names (the
// same isRealTool check as rel128-builtin-skill-pack.test.ts), at most 9 000 B and 160 lines, no PHASES_COLLAPSED.
import { describe, expect, test } from "bun:test"
import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import { ProjectTrust } from "@opencode-ai/core/project/trust"
import { ConfigMarkdown } from "../../src/config/markdown"
import { ShellID } from "../../src/tool/shell/id"

const OC = path.join(import.meta.dir, "..", "..")
const SRC = path.join(OC, "src")
const PACKAGES = path.join(OC, "..")
const read = (...parts: string[]) => readFileSync(path.join(...parts), "utf8")
const FILE = path.join(SRC, "skill", "swarm-grading.md")
const text = read(FILE)

// --- The tools that exist in this build (copied from rel128-builtin-skill-pack.test.ts) ------------------------------
const BUILTIN_TOOLS = new Set<string>([
  ShellID.ToolID,
  ...readdirSync(path.join(SRC, "tool"))
    .filter((file) => file.endsWith(".ts"))
    .flatMap((file) => {
      const source = read(SRC, "tool", file)
      return [...source.matchAll(/Tool\.define/g)].flatMap((m) => {
        const id = /"([a-z_]+)"/.exec(source.slice(m.index! + 11, m.index! + 311))
        return id ? [id[1]] : []
      })
    }),
])
const STUDIO_SCHEMAS = read(PACKAGES, "datum-studio", "src", "mcp-host", "mission", "schemas.ts")
const STUDIO_TOOLS = new Set([...STUDIO_SCHEMAS.matchAll(/"(studio_[a-z_]+)"/g)].map((m) => m[1]))
const SWARM_WEB_TOOLS = new Set(
  [...read(PACKAGES, "setup", "src", "mcpproxy", "wiring.ts").matchAll(/"(swarm-web_[a-z_]+)"/g)].map((m) => m[1]),
)
function namedTools(source: string) {
  const web = [...source.matchAll(/\bswarm-web_[a-z_]*[a-z]\b/g)].map((m) => m[0])
  const rest = source.replace(/\bswarm-web_[a-z_]*[a-z]\b/g, " ")
  const snake = [...rest.matchAll(/(?<![\w./-])[a-z]+(?:_[a-z]+)+(?![\w/-])/g)].map((m) => m[0])
  return [...new Set([...web, ...snake])]
}
const isRealTool = (name: string) => BUILTIN_TOOLS.has(name) || STUDIO_TOOLS.has(name) || SWARM_WEB_TOOLS.has(name)

// --- Register 9.5 (workflow ids) and 9.6 (the fifth built-in mission type) ---------------------------------------------
const WORKFLOW_IDS = [
  "direct",
  "enhancement",
  "new-project",
  "refactor",
  "migration",
  "debug",
  "research",
  "design",
  "document",
  "administration",
]
const MISSION_TYPES = new Set(["feature-release", "debug", "research", "document", "design"])

/** Rows of the markdown table that follows `## 3. Workflow types`, header and separator removed. */
function typeTable() {
  const section = text.split("## 3. Workflow types")[1]?.split("\n## ")[0] ?? ""
  return section
    .split("\n")
    .filter((line) => line.startsWith("|"))
    .slice(2)
    .map((line) =>
      line
        .split("|")
        .slice(1, -1)
        .map((cell) => cell.trim()),
    )
}

describe("1.3.6 row 12 built-in skill swarm-grading", () => {
  test("size: at most 9 000 B and 160 lines", () => {
    const bytes = Buffer.byteLength(text, "utf8")
    const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0)
    expect(bytes).toBeLessThanOrEqual(9000)
    expect(lines).toBeLessThanOrEqual(160)
  })

  test("shape: built-in guards (no frontmatter, no templates, no @file, no private text)", () => {
    expect(text.split("\n")[0]).toBe("# Grading and workflow types")
    expect(ProjectTrust.isTextSkill(text)).toBe(true)
    expect(/\$(?:\d|ARGUMENTS)/.test(text)).toBe(false)
    expect(ConfigMarkdown.files(text)).toHaveLength(0)
    expect(text).not.toMatch(/alugra|iris|gsp-budi|\/Users\/|ses_[0-9a-f]|100\.102\./i)
    expect(text).not.toContain("PHASES_COLLAPSED")
    expect(text).not.toContain("004/GSP")
    expect(text).not.toContain("master-controller")
    expect(text).not.toMatch(/load[^.\n]*swarm-workflow/i)
  })

  test("grade decision line verbatim, with its example", () => {
    expect(text).toContain("\nGrade G<n> <Name>; workflow <type-id>; criteria: <short list>\n")
    expect(text).toContain(
      "Example: Grade G2 Complex; workflow debug; criteria: cause unclear, 2 areas (export, file system)",
    )
    for (const grade of ["G0 Direct", "G1 Standard", "G2 Complex", "G3 Enterprise"]) expect(text).toContain(`| ${grade} |`)
    expect(text).toContain("When in doubt, take the higher grade")
  })

  test("workflow type table lists exactly the 10 register ids, each with a built-in mission type", () => {
    const rows = typeTable()
    expect(rows.map((row) => row[0])).toEqual(WORKFLOW_IDS)
    for (const row of rows) {
      const named = [...row[2].matchAll(/[a-z]+(?:-[a-z]+)*/g)].map((m) => m[0]).filter((w) => MISSION_TYPES.has(w))
      if (row[0] === "direct") expect(row[2]).toBe("none")
      else expect(named.length > 0 ? row[0] : `no mission type for ${row[0]}`).toBe(row[0])
    }
  })

  // 1.3.6 row 50a (C29 I48-1, I48-2, I48-4; C28 I47-4).
  test("grade decision is one line; one approval; debug spec; full Studio tool names", () => {
    expect(text).toContain("Its text is one line, exactly:")
    expect(text).toContain('Optionally end that same line with "; basis <proposal or plan path>"; never add a second line')
    expect(text).not.toContain("An optional second line")
    expect(text).toContain("| one approval, after the breakdown; it covers the proposal shown with it;")
    expect(text).toContain("design gate after the HLD")
    expect(text).toContain("in G2 debug the diagnosis output is the spec and the refinement row uses kind gate")
    const bare = [...text.matchAll(/(?<![\w-])studio_[a-z_]+/g)].map((m) => m[0])
    expect(bare).toEqual([])
  })

  test("only real tool names", () => {
    const must = [
      "studio_mission_create",
      "studio_mission_record_decision",
      "studio_mission_request_decision",
      "studio_mission_set_status",
    ]
    for (const name of must) expect(text.includes(name) ? name : `text does not name ${name}`).toBe(name)
    for (const name of [...namedTools(text), ...must])
      expect(isRealTool(name) ? name : `not a registered tool: ${name}`).toBe(name)
  })
})
