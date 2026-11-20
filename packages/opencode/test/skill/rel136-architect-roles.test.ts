// Swarm 1.3.6 row 15 (reconciliation R-2; spec B section 7, spec A section 7.3): the built-in skill text architect-roles.
// The file is read straight from disk, not through the skill registry (row 38 registers it). Pins: three role sections
// (task-architect, solution-architect, system-designer) each with the six card labels, the 11-column breakdown header
// of spec A 7.3 verbatim, spec B's synthesis-row and MAJOR/MINOR steps inside the task-architect card, the built-in
// shape (mission-control's guards), only real tool names (the same isRealTool check as rel128-builtin-skill-pack.test.ts),
// at most 9 000 B and 160 lines, no PHASES_COLLAPSED.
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
const FILE = path.join(SRC, "skill", "architect-roles.md")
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

const ROLES = ["task-architect", "solution-architect", "system-designer"]
const LABELS = ["When:", "Inputs:", "Steps:", "Output:", "Quality bar:", "Hand-off:"]
const HEADER_11 =
  "| id | title (role: step) | phase | kind | agent | model tier (reason) | deps | size | output | verification | ownership |"

/** The text of one `## Role: <alias>` section, up to the next level-2 heading. */
function section(alias: string) {
  const start = text.indexOf(`\n## Role: ${alias}\n`)
  if (start < 0) return ""
  const next = text.indexOf("\n## ", start + 1)
  return text.slice(start, next < 0 ? undefined : next)
}

describe("row 15: built-in skill architect-roles (R-2)", () => {
  test("built-in shape: title line, text skill, no template or file reference, no private text", () => {
    expect(text.startsWith("# Architect roles: cards for the architect agent\n")).toBe(true)
    expect(ProjectTrust.isTextSkill(text)).toBe(true)
    expect(/\$(?:\d|ARGUMENTS)/.test(text)).toBe(false)
    expect(ConfigMarkdown.files(text)).toHaveLength(0)
    expect(text).not.toMatch(/alugra|iris|gsp-budi|\/Users\/|ses_[0-9a-f]|100\.102\./i)
  })

  test("exactly three role sections, task-architect first, each with the six card labels", () => {
    const headings = [...text.matchAll(/^## Role: (.+)$/gm)].map((m) => m[1])
    expect(headings).toEqual(ROLES)
    for (const alias of ROLES) {
      const body = section(alias)
      for (const label of LABELS)
        expect(new RegExp(`^${label}`, "m").test(body) ? `${alias} ${label}` : `${alias} lacks ${label}`).toBe(
          `${alias} ${label}`,
        )
    }
  })

  test("task-architect carries the 11-column header of spec A 7.3 and the two spec B steps", () => {
    const body = section("task-architect")
    expect(body).toContain(`\n${HEADER_11}\n|---|---|---|---|---|---|---|---|---|---|---|\n`)
    expect(HEADER_11.split("|").slice(1, -1)).toHaveLength(11)
    expect(body).toContain("add one synthesis row that depends on all of them")
    expect(body).toContain("classify the change MAJOR or MINOR with its reason; MAJOR goes back to the person")
    expect(body).toContain("Self-check, by counting:")
  })

  // 1.3.6 row 50a (C29 I48-2, C28 I47-3): one approval after the breakdown; the LLD set does not share 02_ with 02_plan.md.
  test("one approval after the breakdown; LLD files numbered 03 to 05", () => {
    expect(section("task-architect")).toContain(
      "before the person's one approval, which covers the proposal and your breakdown together",
    )
    expect(text).not.toContain("after the person approves the request translator's proposal")
    expect(section("system-designer")).toContain(
      "Output: 03_masterplan/03_lld.md, 03_masterplan/04_blueprint.md, 03_masterplan/05_workflow.md.",
    )
    expect(text).not.toContain("02_lld")
  })

  test("only real tool names; never the requested role tag; no master-controller or swarm-workflow load", () => {
    for (const name of namedTools(text)) expect(isRealTool(name) ? name : `not a registered tool: ${name}`).toBe(name)
    expect(text).not.toContain("requested_role")
    expect(text).not.toContain("master-controller")
    expect(text).not.toContain("swarm-workflow")
  })

  test("caps: at most 9 000 B and 160 lines; no PHASES_COLLAPSED", () => {
    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(9000)
    expect(text.split("\n").length).toBeLessThanOrEqual(160)
    expect(text).not.toContain("PHASES_COLLAPSED")
  })
})
