// Swarm 1.3.6 row 14: text pins for the NEW built-in skill analyst-roles (spec B section 6; register 9.2 aliases,
// 9.3 caps 14 000 B / 220 lines). Seven role sections, each with the six card labels; the team rules (network, own
// files for parallel analysts, data-analyst as default synthesis owner, issues through team-protocol); only real
// tool names. Registration in skill/index.ts is row 38; this test reads the source file from disk.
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
const TEXT = read(SRC, "skill", "analyst-roles.md")

// Register 9.2: the seven aliases that point at the analyst agent, in card order.
const ROLES = [
  "data-analyst",
  "product-analyst",
  "business-analyst",
  "system-analyst",
  "market-analyst",
  "document-analyst",
  "pm-analyst",
]
const LABELS = ["When:", "Inputs:", "Steps:", "Output:", "Quality bar:", "Hand-off:"]

// Real tool ids, derived as in rel128-builtin-skill-pack.test.ts.
const BUILTIN_TOOLS = new Set<string>([
  ShellID.ToolID,
  ...readdirSync(path.join(SRC, "tool"))
    .filter((file) => file.endsWith(".ts"))
    .flatMap((file) => {
      const text = read(SRC, "tool", file)
      return [...text.matchAll(/Tool\.define/g)].flatMap((m) => {
        const id = /"([a-z_]+)"/.exec(text.slice(m.index! + 11, m.index! + 311))
        return id ? [id[1]] : []
      })
    }),
])
const STUDIO_TOOLS = new Set([
  ...[...read(PACKAGES, "datum-studio", "src", "mcp-host", "mission", "schemas.ts").matchAll(/"(studio_[a-z_]+)"/g)].map(
    (m) => m[1],
  ),
  // 1.3.7 G-14f (C90): the seven data tools the host registers since G-9a (keys of DATA_TOOL_LISTING).
  ...[...read(PACKAGES, "datum-studio", "src", "mcp-host", "data", "tool-schemas.ts").matchAll(/^  (studio_data_[a-z]+): \{/gm)].map(
    (m) => m[1],
  ),
])
const SWARM_WEB_TOOLS = new Set(
  [...read(PACKAGES, "setup", "src", "mcpproxy", "wiring.ts").matchAll(/"(swarm-web_[a-z_]+)"/g)].map((m) => m[1]),
)
function namedTools(text: string) {
  const web = [...text.matchAll(/\bswarm-web_[a-z_]*[a-z]\b/g)].map((m) => m[0])
  const rest = text.replace(/\bswarm-web_[a-z_]*[a-z]\b/g, " ").replace(/\bdatum-studio_[a-z_]*[a-z]\b/g, " ")
  const snake = [...rest.matchAll(/(?<![\w./-])[a-z]+(?:_[a-z]+)+(?![\w/-])/g)].map((m) => m[0])
  return [...new Set([...web, ...snake])]
}
const isRealTool = (name: string) => BUILTIN_TOOLS.has(name) || STUDIO_TOOLS.has(name) || SWARM_WEB_TOOLS.has(name)

/** The text of one `## Role: <alias>` section, up to the next `## ` heading. */
function section(alias: string) {
  const start = TEXT.indexOf(`\n## Role: ${alias}\n`)
  expect(start).toBeGreaterThanOrEqual(0)
  const next = TEXT.indexOf("\n## ", start + 1)
  return TEXT.slice(start, next < 0 ? undefined : next)
}

describe("1.3.6 row 14 analyst-roles built-in skill text", () => {
  test("built-in shape: title on line 1, no frontmatter, no template or @file, no private text", () => {
    expect(TEXT.startsWith("# Analyst roles: cards for the analyst agent\n")).toBe(true)
    expect(ProjectTrust.isTextSkill(TEXT)).toBe(true)
    expect(/\$(?:\d|ARGUMENTS)/.test(TEXT)).toBe(false)
    expect(ConfigMarkdown.files(TEXT)).toHaveLength(0)
    expect(TEXT).not.toMatch(/alugra|iris|gsp-budi|\/Users\/|ses_[0-9a-f]|100\.102\.|004\/GSP/i)
  })

  test("caps (register 9.3): at most 14 000 B and 220 lines", () => {
    expect(Buffer.byteLength(TEXT, "utf8")).toBeLessThanOrEqual(14000)
    expect(TEXT.split("\n").length).toBeLessThanOrEqual(220)
  })

  test("exactly the seven analyst role sections of register 9.2, in order, each with the six card labels", () => {
    const headings = [...TEXT.matchAll(/^## Role: (.+)$/gm)].map((m) => m[1])
    expect(headings).toEqual(ROLES)
    for (const alias of ROLES) {
      const body = section(alias)
      for (const label of LABELS) {
        const lines = body.split("\n").filter((line) => line.startsWith(label))
        expect(lines.length === 1 ? label : `${alias} has ${lines.length} lines starting ${label}`).toBe(label)
      }
      expect(body).toMatch(/^1\. /m)
    }
  })

  test("team rules: feed direction, own files, synthesis owner data-analyst, conflicts table, issues via team-protocol", () => {
    const rules = TEXT.slice(TEXT.indexOf("\n## 1. Team rules\n"), TEXT.indexOf("\n## Role: "))
    expect(rules.length).toBeGreaterThan(100)
    expect(rules).toContain("Collection feeds analysis; analysis feeds design.")
    expect(rules).toContain("a researcher row for public facts")
    expect(rules).toContain("Parallel analysts each write only their own file: 02_research/03_<role>.md.")
    expect(rules).toContain("Never edit another analyst's file")
    expect(rules).toContain("data-analyst unless the blueprint names another role")
    expect(rules).toContain("02_research/04_analysis.md")
    expect(rules).toContain("a conflicts table")
    expect(rules).toContain("It never picks a side silently.")
    expect(rules).toContain("HIGH, MEDIUM, LOW")
    expect(rules).toContain("as team-protocol says")
    expect(TEXT).toContain("the issue chain lives in the skill team-protocol")
    expect(section("data-analyst")).toContain("Default synthesis owner.")
    expect(section("market-analyst")).toContain("you have no web tools")
  })

  test("only real tool names; Studio tools only as datum-studio_studio_*; never requested_role", () => {
    for (const name of namedTools(TEXT)) expect(isRealTool(name) ? name : `not a registered tool: ${name}`).toBe(name)
    for (const m of TEXT.matchAll(/\bdatum-studio_(studio_[a-z_]*[a-z])\b/g))
      expect(STUDIO_TOOLS.has(m[1]) ? m[0] : `not a Studio tool: ${m[0]}`).toBe(m[0])
    expect(TEXT).not.toMatch(/(?<![\w-])studio_[a-z_]+/)
    expect(TEXT).not.toContain("requested_role")
    expect(TEXT).not.toContain("PHASES_COLLAPSED")
    expect(TEXT).not.toContain("master-controller")
    expect(TEXT).not.toMatch(/load (?:the skill )?swarm-workflow/i)
  })
})
