// 1.3.6 row 13: text pins for the NEW built-in skill planner-roles (02_structured.md R-1, R-3, register 9.4a;
// content from 01_specs_a section 7.2 wrapped in the six card labels of 01_specs_b section 9).
// Registration in skill/index.ts is row 38; this test reads the source file from disk.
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
const TEXT = read(SRC, "skill", "planner-roles.md")

// The same real-tool check as rel128-builtin-skill-pack.test.ts.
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
  const rest = text.replace(/\bswarm-web_[a-z_]*[a-z]\b/g, " ")
  const snake = [...rest.matchAll(/(?<![\w./-])[a-z]+(?:_[a-z]+)+(?![\w/-])/g)].map((m) => m[0])
  return [...new Set([...web, ...snake])]
}
const isRealTool = (name: string) => BUILTIN_TOOLS.has(name) || STUDIO_TOOLS.has(name) || SWARM_WEB_TOOLS.has(name)

const ROLES = ["request-translator", "project-planner"]
const LABELS = ["When:", "Inputs:", "Steps:", "Output:", "Quality bar:", "Hand-off:"]
const section = (role: string) => {
  const start = TEXT.indexOf(`\n## Role: ${role}\n`)
  expect(start).toBeGreaterThan(0)
  const next = TEXT.indexOf("\n## ", start + 1)
  return TEXT.slice(start, next < 0 ? undefined : next)
}

describe("1.3.6 row 13 planner-roles built-in skill text", () => {
  test("built-in shape: title line, no frontmatter, no argument template, no @file, no private text", () => {
    expect(TEXT.startsWith("# Planner roles: request translator and project planner\n")).toBe(true)
    expect(ProjectTrust.isTextSkill(TEXT)).toBe(true)
    expect(/\$(?:\d|ARGUMENTS)/.test(TEXT)).toBe(false)
    expect(ConfigMarkdown.files(TEXT)).toHaveLength(0)
    expect(TEXT).not.toMatch(/alugra|iris|gsp-budi|\/Users\/|ses_[0-9a-f]|100\.102\./i)
  })

  test("exactly two role sections, request-translator then project-planner", () => {
    const headings = [...TEXT.matchAll(/^## Role: (.+)$/gm)].map((m) => m[1])
    expect(headings).toEqual(ROLES)
  })

  test("each role section carries the six card labels once, at line start, in order", () => {
    for (const role of ROLES) {
      const body = section(role)
      const at = LABELS.map((label) => {
        const hits = [...body.matchAll(new RegExp(`^${label}`, "gm"))]
        expect(hits.length ? `${role} ${label} ${hits.length}` : `${role} missing ${label}`).toBe(`${role} ${label} 1`)
        return hits[0]!.index!
      })
      expect([...at].sort((a, b) => a - b)).toEqual(at)
    }
  })

  test("project-planner carries the register 9.4a threshold; pm-planner shares the section", () => {
    const body = section("project-planner")
    expect(body).toContain(
      "a G3 mission gets a planner: project-planner row when its breakdown has more than 12 rows or more than 3 waves (waves computed from B dependencies). Otherwise the role is optional: administration work, document work, or on request.",
    )
    expect(body).toContain("pm-planner is the same role.")
    expect(body).toContain("pending, running, needs-review, blocked, done, dropped")
  })

  test("request-translator never asks the person (R-1 rejects spec B step 2) and keeps the decision line form", () => {
    const body = section("request-translator")
    expect(body).toContain("you never ask the person yourself: you return questions for the controller")
    expect(body).not.toContain("ask before proposing")
    expect(body).toContain("Grade G<n> <Name>; workflow <type-id>; criteria: <short list>")
  })

  // 1.3.6 row 50a (C28 I47-1/I47-2, C29 I48-2): role line without a section, narrowed role, one approval.
  test("role line without a section is followed as is; narrowed role; one approval after the breakdown", () => {
    expect(TEXT).toContain("if it names a role with no section here, follow that role line itself")
    expect(TEXT).toContain("You turn a request into intent, a mission proposal or a tracked plan; you never change code.")
    expect(TEXT).not.toContain("plan and analyse")
    expect(section("request-translator")).toContain(
      "the person approves once, after the breakdown, and that approval covers this proposal shown with it",
    )
    expect(TEXT).not.toContain("to the person for approval, then to task-architect")
  })

  test("no requested_role, no PHASES_COLLAPSED, no master-controller", () => {
    expect(TEXT).not.toContain("requested_role")
    expect(TEXT).not.toContain("PHASES_COLLAPSED")
    expect(TEXT).not.toContain("master-controller")
  })

  test("every tool-shaped name is a registered tool", () => {
    expect(BUILTIN_TOOLS.size).toBeGreaterThan(5)
    for (const name of namedTools(TEXT)) expect(isRealTool(name) ? name : `not a registered tool: ${name}`).toBe(name)
  })

  test("caps: at most 6 000 B and 120 lines", () => {
    expect(Buffer.byteLength(TEXT, "utf8")).toBeLessThanOrEqual(6000)
    expect(TEXT.split("\n").length).toBeLessThanOrEqual(120)
  })
})
