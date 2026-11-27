// Swarm 1.3.6 row 17: the built-in skill team-protocol (spec C section 7.1).
// Text pins only; the file is read from disk because registration in skill/index.ts is row 38.
// - the five issue states with their owners, the five mediation verbs, the ISSUE and HEAL line formats,
//   the verifier evidence ranks E1-E4 and the retry limits;
// - every tool it names is a registered one (rel128-builtin-skill-pack scan); Studio tools are written with the
//   MCP prefix `datum-studio_studio_*` and the part after the prefix must be a Studio schema tool;
// - built-in shape (mission-control's guards) and the register 9.3 caps: at most 10 000 B and 180 lines.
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

const FILE = path.join(SRC, "skill", "team-protocol.md")
const TEXT = readFileSync(FILE, "utf8")
const BYTES = readFileSync(FILE).byteLength
const LINES = TEXT.split("\n").length - (TEXT.endsWith("\n") ? 1 : 0)

// --- The tools that exist in this build (same derivation as rel128-builtin-skill-pack.test.ts) ----------------------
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
const STUDIO_SCHEMAS = read(PACKAGES, "datum-studio", "src", "mcp-host", "mission", "schemas.ts")
const STUDIO_TOOLS = new Set([...STUDIO_SCHEMAS.matchAll(/"(studio_[a-z_]+)"/g)].map((m) => m[1]))
const SWARM_WEB_TOOLS = new Set(
  [...read(PACKAGES, "setup", "src", "mcpproxy", "wiring.ts").matchAll(/"(swarm-web_[a-z_]+)"/g)].map((m) => m[1]),
)
const isRealTool = (name: string) => BUILTIN_TOOLS.has(name) || STUDIO_TOOLS.has(name) || SWARM_WEB_TOOLS.has(name)

/** Every tool-shaped name: swarm-web_*, datum-studio_studio_* (prefix stripped) and bare snake_case ids. */
function namedTools(text: string) {
  const web = [...text.matchAll(/\bswarm-web_[a-z_]*[a-z]\b/g)].map((m) => m[0])
  const studio = [...text.matchAll(/\bdatum-studio_(studio_[a-z_]*[a-z])\b/g)].map((m) => m[1])
  const rest = text.replace(/\bswarm-web_[a-z_]*[a-z]\b/g, " ").replace(/\bdatum-studio_studio_[a-z_]*[a-z]\b/g, " ")
  const snake = [...rest.matchAll(/(?<![\w./-])[a-z]+(?:_[a-z]+)+(?![\w/-])/g)].map((m) => m[0])
  return [...new Set([...web, ...studio, ...snake])]
}

describe("row 17: built-in skill team-protocol", () => {
  test("the file exists, has the built-in shape and stays within 10 000 B and 180 lines", () => {
    expect(TEXT.startsWith("# Team protocol")).toBe(true)
    expect(ProjectTrust.isTextSkill(TEXT)).toBe(true)
    expect(/\$(?:\d|ARGUMENTS)/.test(TEXT)).toBe(false)
    expect(ConfigMarkdown.files(TEXT)).toHaveLength(0)
    expect(TEXT).not.toMatch(/alugra|iris|gsp-budi|\/Users\/|ses_[0-9a-f]|100\.102\./i)
    expect(TEXT.startsWith("---")).toBe(false)
    expect(BYTES).toBeLessThanOrEqual(10_000)
    expect(LINES).toBeLessThanOrEqual(180)
  })

  test("no collapsed-phases marker and no pointer to skills the coder cannot load", () => {
    expect(TEXT).not.toContain("PHASES_COLLAPSED")
    expect(TEXT).not.toContain("master-controller")
    expect(TEXT).not.toContain("swarm-workflow")
  })

  test("the five issue states, each with its owner, in the issue-chain table", () => {
    const rows: Array<[string, string]> = [
      ["raised", "the subagent that found it"],
      ["recorded", "main agent"],
      ["mediated", "main agent"],
      ["resolved", "the owner row's agent does the work; the main agent closes it"],
      ["escalated", "the person"],
    ]
    for (const [state, owner] of rows) expect(TEXT).toContain(`| ${state} | ${owner} |`)
    expect(TEXT).toContain("An issue never skips recorded.")
  })

  test("the five mediation verbs and the Mediate decision prefix", () => {
    expect(TEXT).toContain("### Mediate: five verbs")
    for (const verb of ["fix-now", "new-row", "accept", "defer", "ask-person"]) expect(TEXT).toContain(`- ${verb}: `)
    expect(TEXT).toContain("`Mediate I<row>-<n>: <verb>;`")
  })

  test("the ISSUE and HEAL line formats", () => {
    const lines = TEXT.split("\n")
    expect(lines).toContain(
      "ISSUE I<row>-<n> | <severity> | <title> | <evidence> | <proposed owner> | blocking yes or no",
    )
    expect(lines).toContain("HEAL <finding-id> | <cause> | <fix> | <agent> | <rerun check> | attempt <n>/3")
    expect(TEXT).toContain("severity: critical, high, medium, low or info.")
  })

  test("the verifier evidence ranks E1-E4 in order, and the grade words", () => {
    const at = ["| E1 | Real run", "| E2 | Visual", "| E3 | Tests", "| E4 | Static"].map((row) => TEXT.indexOf(row))
    for (const index of at) expect(index).toBeGreaterThan(-1)
    expect([...at].sort((a, b) => a - b)).toEqual(at)
    expect(TEXT).toContain('"E1 not possible: <reason>"')
    for (const grade of ["- PASS: ", "- PASS-WITH-FINDINGS: ", "- FAIL: "]) expect(TEXT).toContain(grade)
    expect(TEXT).toContain("It never applies a fix.")
  })

  test("the retry limits: 3 inside the row, 3 send-backs per check, missing outputs sent back once", () => {
    expect(TEXT).toContain("fixes and reruns a failing check at most 3 times")
    expect(TEXT).toContain("reruns the check at most 3 times per check")
    expect(TEXT).toContain("is sent back once with the missing paths")
    expect(TEXT).toContain("write no HEAL line: write the ISSUE line with blocking yes and propose ask-person")
  })

  test("only registered tools are named; Studio tools carry the datum-studio_ prefix", () => {
    const names = namedTools(TEXT)
    for (const name of names) expect(isRealTool(name) ? name : `not a registered tool: ${name}`).toBe(name)
    for (const name of [
      "studio_mission_record_finding",
      "studio_mission_record_decision",
      "studio_mission_request_decision",
      "studio_mission_answer_decision",
    ]) {
      expect(names).toContain(name)
      expect(TEXT).toContain(`datum-studio_${name}`)
    }
    // A Studio tool without its MCP prefix would not be callable by an agent.
    const unprefixed = TEXT.replace(/\bdatum-studio_studio_[a-z_]*[a-z]\b/g, " ")
    expect(unprefixed.match(/\bstudio_[a-z_]+/g) ?? []).toEqual([])
  })
})
