// Swarm 1.3.6 row 16 (spec B section 8, acceptance 2, 3 and 6 of spec B section 11; U5 location rule): the built-in
// skill text design-spec. The file is read straight from disk, not through the skill registry (row 38 registers it).
// Pins: every checklist id C1-C8, H1-H13, L1-L13, D1-D10, W1-W12 present once, in order, each marked M or S; the
// verdict sentence; the location rule (docs Markdown source, Studio copy by a document-writer row) and the `design`
// mission type for G3 design work; the built-in shape (mission-control's guards); only real tool names (the same
// isRealTool check as rel128-builtin-skill-pack.test.ts); at most 10 000 B and 180 lines; no PHASES_COLLAPSED.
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
const FILE = path.join(SRC, "skill", "design-spec.md")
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

// --- Spec B section 8: the five checklists, their sections and id ranges ---------------------------------------------
const LISTS = [
  { prefix: "C", last: 8, section: "## 1. Common bar (every design document)" },
  { prefix: "H", last: 13, section: "## 2. HLD bar" },
  { prefix: "L", last: 13, section: "## 3. LLD bar" },
  { prefix: "D", last: 10, section: "## 4. Blueprint diagram bar" },
  { prefix: "W", last: 12, section: "## 5. Workflow spec bar" },
] as const

/** The checklist lines (`- <id> <M|S> <text>`) of one `## ` section. */
function items(section: string) {
  const body = text.split(section + "\n")[1]?.split("\n## ")[0] ?? ""
  return body.split("\n").filter((line) => /^- [A-Z]\d+ /.test(line))
}

describe("1.3.6 row 16 built-in skill design-spec", () => {
  test("size: at most 10 000 B and 180 lines", () => {
    const bytes = Buffer.byteLength(text, "utf8")
    const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0)
    expect(bytes).toBeLessThanOrEqual(10000)
    expect(lines).toBeLessThanOrEqual(180)
  })

  test("built-in shape: unique title on line 1, no frontmatter, no argument template, no @file, no private text", () => {
    expect(text.startsWith("# Design spec: HLD, LLD, blueprint diagram and workflow spec\n")).toBe(true)
    expect(text.startsWith("---")).toBe(false)
    expect(ProjectTrust.isTextSkill(text)).toBe(true)
    expect(/\$(?:\d|ARGUMENTS)/.test(text)).toBe(false)
    expect(ConfigMarkdown.files(text)).toHaveLength(0)
    expect(text).not.toMatch(/alugra|iris|gsp-budi|\/Users\/|ses_[0-9a-f]|100\.102\./i)
  })

  for (const list of LISTS) {
    test(`${list.prefix}1-${list.prefix}${list.last}: every id once, in order, each marked M or S`, () => {
      const lines = items(list.section)
      const expected = Array.from({ length: list.last }, (_, i) => `${list.prefix}${i + 1}`)
      expect(lines.map((line) => line.split(" ")[1])).toEqual(expected)
      for (const line of lines) expect(line).toMatch(new RegExp(`^- ${list.prefix}\\d+ [MS] \\S`))
      // Each id occurs as a checklist item exactly once in the whole text.
      for (const id of expected) expect(text.split(`\n- ${id} `).length - 1).toBe(1)
    })
  }

  test("M/S marks as written in spec B section 8: the last item of each list is S, all others M", () => {
    for (const list of LISTS) {
      const marks = items(list.section).map((line) => line.split(" ")[2])
      expect(marks).toEqual([...Array(list.last - 1).fill("M"), "S"])
    }
  })

  test("verdict sentence: any failed M is FAIL; failed S items are findings (PASS-WITH-FINDINGS)", () => {
    expect(text).toContain("M is must, S is should.")
    expect(text).toContain(
      "Any failed M item makes the verdict FAIL; failed S items are findings (PASS-WITH-FINDINGS).",
    )
    expect(text).toContain("the verifier applies it item by item and quotes the place in the document for each pass")
  })

  test("location rule (U5): docs Markdown is the source, Studio copy through a document-writer draft row", () => {
    const where = text.split("## 6. Where design documents live\n")[1]?.split("\n## ")[0] ?? ""
    expect(where).toContain("Working spec, always: Markdown in the task folder")
    expect(where).toContain("docKey row-<row>-hld or row-<row>-lld")
    expect(where).toContain("A separate draft row, owned by document-writer and depending on the design row, makes it")
    expect(where).toContain("the architect and analyst never call Studio write tools")
    expect(where).toContain("If it is not, the Markdown is the deliverable")
    expect(where).toContain("The Markdown stays the source.")
    // 1.3.6 row 50a (C28 I47-3): the LLD set is numbered 03 to 05 so it never shares 02_ with the plan.
    expect(where).toContain(
      "LLD 03_masterplan/03_lld.md, blueprint diagrams 03_masterplan/04_blueprint.md, workflow spec 03_masterplan/05_workflow.md (02_plan.md is the project plan)",
    )
    expect(text).not.toContain("02_lld")
  })

  test("design missions: G3 design work uses the design mission type with its five phases", () => {
    const missions = text.split("## 7. Design missions\n")[1] ?? ""
    expect(missions).toContain("Use the mission type design for G3 work whose main output is design")
    for (const phase of ["identification", "analysis", "hld", "lld", "review"])
      expect(missions).toContain(`\n- ${phase}: `)
    expect(missions).toContain("runs a design mission first, then a feature-release mission linked by a decision")
  })

  test("tool names: every snake_case token is a real tool; no PHASES_COLLAPSED or banned names", () => {
    for (const name of namedTools(text))
      expect(isRealTool(name) ? name : `not a registered tool: ${name}`).toBe(name)
    expect(text).not.toContain("PHASES_COLLAPSED")
    expect(text).not.toContain("requested_role")
    expect(text).not.toContain("master-controller")
    expect(text).not.toMatch(/load[^.\n]*swarm-workflow/i)
  })
})
