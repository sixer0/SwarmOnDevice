// Swarm 1.3.7 row 28 (spec A section 1, checks EM-T1..EM-T14; reconciliation RC-3, RC-5, RC-8; OQ-19/20/21; spec F
// section 9.4 figure gate): the built-in skill text enterprise-mission. The file is read straight from disk, not through
// the skill registry (row 77 registers it). Its own caps: the text at most 10 800 B, 11 264 B since FX-7 (spec A 1.3 target, checked here so a
// longer text is cut, not the cap raised), the test cap 12 000 B and 200 lines. datum-studio sources are imported
// read-only through non-literal specifiers, so the opencode typecheck stays out of that package. The new 1.3.7 refusal
// codes it names are checked against the store by the separate names test (row NT), which lands after their rows.
import { describe, expect, test } from "bun:test"
import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import { ProjectTrust } from "@opencode-ai/core/project/trust"
import { Skill } from "../../src/skill"
import { ConfigMarkdown } from "../../src/config/markdown"
import { ShellID } from "../../src/tool/shell/id"

const OC = path.join(import.meta.dir, "..", "..")
const SRC = path.join(OC, "src")
const PACKAGES = path.join(OC, "..")
const STUDIO = path.join(PACKAGES, "datum-studio", "src")
const read = (...parts: string[]) => readFileSync(path.join(...parts), "utf8")
const text = read(SRC, "skill", "enterprise-mission.md")

type S = Record<string, any>
const studio = (rel: string): Promise<S> => import(path.join(STUDIO, rel))

const FIRST_LINE = "# Enterprise mission: one scoped mission from inventory to issue (S0-S10)\n"
const HEADINGS = [
  "## 1. Stage S0: scope contract and inventory",
  "## 2. Plan size from the inventory",
  "## 3. Stages S0-S10",
  "## 4. Dependency rules",
  "## 5. Ownership rules",
  "## 6. Fan-out rows",
  "## 7. Figure gate",
  "## 8. Render at gates and issue",
  "## 9. Revisions and the source register",
  "## 10. Closing chapters",
]
/** Spec A 2.1: the inventory header, byte-equal in architect-roles once row 49 lands. */
const INVENTORY_HEADER = "| inventory | symbol | count | source |"
/** Spec A 3.1: every symbol of the formula. */
const SYMBOLS = ["Src", "d", "r", "u_RP", "a", "u_UI", "u_data", "F", "I", "Ch", "Sc", "K"]
/**
 * Codes new in 1.3.7 (reconciliation 1.2, spec C 2): not in the store before their rows land. The names test (row NT)
 * proves them in STORE_ERROR_CODES or the tool layer; here they are only allowed.
 */
const NEW_137_CODES = new Set([
  "PLAN_INVALID",
  "CHAPTER_INCOMPLETE",
  "DOC_REV_TARGET_OPEN",
  "OUTPUT_MISSING",
  "OUTPUT_STALE",
  "DONE_WITHOUT_START",
  "CHILDREN_OPEN",
  "RESEARCH_OUTPUT_PATH_REFUSED",
])
/** Snake-case ids that are not tools: the issue-letter mark (EM-T8) and the formula symbol u_data (spec A 3.1). */
const SNAKE_ALLOWED = new Set(["doc_rev_issue", "u_data"])

/** The text of one `## ` section, up to the next level-2 heading. */
function section(heading: string) {
  return text.split(heading + "\n")[1]?.split("\n## ")[0] ?? ""
}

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
const STUDIO_TOOLS = new Set(
  [...read(STUDIO, "mcp-host", "mission", "schemas.ts").matchAll(/"(studio_[a-z_]+)"/g)].map((m) => m[1]),
)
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

/** Every quoted UPPER_SNAKE literal in the datum-studio sources (store and tool-layer codes that exist today). */
function studioCodeLiterals() {
  const glob = new Bun.Glob("**/*.ts")
  return new Set(
    [...glob.scanSync({ cwd: STUDIO })].flatMap((file) =>
      [...read(STUDIO, file).matchAll(/"([A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+)"/g)].map((m) => m[1]!),
    ),
  )
}

describe("1.3.7 row 28 built-in skill enterprise-mission", () => {
  test("EM-T1 size: text at most 11 776 B (row close); test cap 12 000 B and 200 lines", () => {
    const bytes = Buffer.byteLength(text, "utf8")
    const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0)
    // 1.3.7 FX-7 (C77, row 120 F-1/L-3/L-4): 10 800 -> 11 264 B (11 KiB). Section 8 names the render row and the
    // final-file id, R-5 the edit after an issued letter: guidance the walk proved missing (owner rule: our own fence,
    // raised when the growth is explained). Text 11 162 B at the raise (with the FX-8 O-3 gate line).
    // 1.3.7 G-11d (U12, project database): 11 264 -> 11 776 B = FX-7 cap + measured delta 284 B (11 162 -> 11 446 B),
    // rounded up to the next 256 B. S0 opens the project database, companions database-standard and project-glossary,
    // O-5 names the data tools.
    expect(bytes).toBeLessThanOrEqual(11_776)
    expect(bytes).toBeLessThanOrEqual(12_000)
    expect(lines).toBeLessThanOrEqual(200)
  })

  test("EM-T2 built-in shape: title on line 1, no frontmatter, no argument template, no @file, no private text", () => {
    expect(text.startsWith(FIRST_LINE)).toBe(true)
    expect(text.startsWith("---")).toBe(false)
    expect(ProjectTrust.isTextSkill(text)).toBe(true)
    expect(/\$(?:\d|ARGUMENTS)/.test(text)).toBe(false)
    expect(text.includes("!`")).toBe(false)
    expect(ConfigMarkdown.files(text)).toHaveLength(0)
    expect(text).not.toMatch(/alugra|iris|gsp-budi|\/Users\/|ses_[0-9a-f]|100\.102\./i)
  })

  test("EM-T3 headings: the ten section headings of spec A 1.4, verbatim and in order", () => {
    expect(text.split("\n").filter((line) => line.startsWith("## "))).toEqual(HEADINGS)
  })

  test("intro: G3 only, type design, revisions extend, no row cap, the companion skills", () => {
    const intro = text.slice(FIRST_LINE.length).split("\n## ")[0]!
    expect(intro).toContain("G3 Enterprise")
    expect(intro).toContain("not for G0-G2")
    expect(intro).toContain("One mission, type design")
    expect(intro).toContain("a revision extends it")
    expect(intro).toContain("SR-1 to SR-8")
  })

  test("EM-T4 stage table: S0..S10 once each, in order, 4 columns", () => {
    const body = section(HEADINGS[2]!)
    expect(body).toContain("| Stage | Rows (role: step) | Phase / kind | Depends on |")
    const rows = body.split("\n").filter((line) => /^\| S\d+ /.test(line))
    expect(rows.map((line) => line.split(" ")[1])).toEqual(Array.from({ length: 11 }, (_, i) => `S${i}`))
    for (const row of rows) expect(row.split(" | ").length).toBe(4)
    // S0 is pre-approval work and has no rows (spec A A1-D2).
    expect(rows[0]).toContain("no rows")
    expect(rows[0]).toContain("before approval")
  })

  test("EM-T5 rule ids: D-1..D-6, O-1..O-6, FG-1..FG-6, R-1..R-6 once each at line start, in order in their section", () => {
    const lists = [
      { prefix: "D", heading: HEADINGS[3]! },
      { prefix: "O", heading: HEADINGS[4]! },
      { prefix: "FG", heading: HEADINGS[6]! },
      { prefix: "R", heading: HEADINGS[8]! },
    ]
    for (const list of lists) {
      const expected = Array.from({ length: 6 }, (_, i) => `${list.prefix}-${i + 1}`)
      const ids = section(list.heading)
        .split("\n")
        .filter((line) => new RegExp(`^- ${list.prefix}-\\d+ `).test(line))
        .map((line) => line.split(" ")[1])
      expect(ids).toEqual(expected)
      for (const id of expected) expect(text.split(`\n- ${id} `).length - 1).toBe(1)
    }
  })

  test("EM-T6 closing chapters: RENCANA IMPLEMENTASI and SPESIFIKASI verbatim in section 10", () => {
    const body = section(HEADINGS[9]!)
    expect(body).toContain("RENCANA IMPLEMENTASI")
    expect(body).toContain("SPESIFIKASI")
    expect(body).toContain("headed exactly")
  })

  test("EM-T7 tool names: every studio tool carries the server prefix and is a mission or kept host tool", async () => {
    const schemas = await studio("mcp-host/mission/schemas.ts")
    const table = await studio("mcp-host/tool-table.ts")
    // 1.3.7 G-11d: the data tools of the G contract (register section 1, toolset missions); S0 names studio_data_open.
    const data = await studio("data-store/constants.ts")
    const known = new Set<string>([...schemas.MISSION_TOOL_NAMES, ...table.HOST_KEPT_TOOLS, ...data.DATA_TOOL_NAMES])
    const found = [...text.matchAll(/(datum-studio_)?(studio_[a-z_]*[a-z])\b/g)]
    expect(found.length).toBeGreaterThan(0)
    for (const m of found) expect(m[1] ? "prefixed" : `no server prefix on ${m[2]}`).toBe("prefixed")
    for (const name of new Set(found.map((m) => m[2]!)))
      expect(known.has(name) ? name : `unknown tool ${name}`).toBe(name)
    expect(text).not.toContain("studio_witness_list")
    // The calls the stages rely on are named.
    for (const name of [
      "studio_mission_request_decision",
      "studio_mission_update_row",
      "studio_mission_set_status",
      "studio_render",
      "studio_document_status",
      "studio_figure_preview",
      "studio_file_verify",
    ])
      expect(text).toContain(`datum-studio_${name}`)
  })

  test("EM-T8 snake ids: every snake_case id is a real tool or allowed; doc_rev_issue equals the host mark", async () => {
    for (const name of namedTools(text))
      expect(isRealTool(name) || SNAKE_ALLOWED.has(name) ? name : `not a registered tool: ${name}`).toBe(name)
    const issue = await studio("mcp-host/mission/doc-rev-issue.ts")
    expect(issue.DOC_REV_ISSUE_MARK).toBe("doc_rev_issue")
  })

  test("EM-T9 issue line: the R-5 line with placeholders filled parses to a naming", async () => {
    const issue = await studio("mcp-host/mission/doc-rev-issue.ts")
    const line = /`(doc_rev_issue document=<id> from=<current> to=<target>)`/.exec(text)?.[1]
    expect(line).toBeDefined()
    const filled = line!.replace("<id>", "DOC1").replace("<current>", "A").replace("<target>", "B")
    const parsed = issue.docRevIssueOf({ context: filled })
    expect(parsed?.malformed).toBeUndefined()
    expect(parsed?.naming).toEqual({ documentId: "DOC1", from: "A", to: "B" })
    // The options are exactly the host's approve and decline.
    expect(section(HEADINGS[8]!)).toContain("options `approve`, `decline`")
  })

  test("EM-T10 skill names: every skill named is a reserved built-in or enterprise-mission itself", () => {
    const companions = /^Skills used with it: (.+)\.$/m.exec(text)?.[1]
    expect(companions).toBeDefined()
    const listed = companions!.replace(/ \([^)]*\)/g, "").split(", ")
    const inline = [...text.matchAll(/\bskills? ([a-z]+(?:-[a-z]+)+)/g)].map((m) => m[1]!)
    const names = new Set([...listed, ...inline])
    expect(names.size).toBeGreaterThanOrEqual(6)
    for (const name of names)
      expect(
        Skill.RESERVED_SKILL_NAMES.has(name) || name === "enterprise-mission" ? name : `not a built-in skill: ${name}`,
      ).toBe(name)
  })

  test("EM-T11 no cap: the no-cap sentence; no 15-row cap and no PHASES_COLLAPSED", () => {
    expect(text).toContain("There is no row cap at G3")
    expect(text).toContain("a brief that caps the row count is wrong: report it as an issue")
    for (const banned of ["<= 15", "<=15", "15 rows", "PHASES_COLLAPSED", "master-controller"])
      expect(text).not.toContain(banned)
  })

  test("EM-T12 formula: rows and children lines name every symbol; constants of OQ-21", () => {
    const body = section(HEADINGS[1]!)
    const formula = body.split("\n").filter((line) => /^(Rows R|Children N|N_id) = /.test(line))
    expect(formula.length).toBe(3)
    const joined = formula.join(" ")
    for (const symbol of SYMBOLS)
      expect(new RegExp(`(?<![A-Za-z_])${symbol}(?![A-Za-z_])`).test(joined) ? symbol : `missing ${symbol}`).toBe(symbol)
    expect(joined).toContain("S9 (9)")
    expect(joined).toContain("K = 40")
    expect(joined).toContain("ceil(Sc / 6)")
    expect(joined).toContain("ceil(Ch_total / 3)")
    expect(joined).toContain("ceil((N_id + Ch) / 10)")
    expect(body).toContain("The breakdown equals the formula or names each difference with its reason.")
  })

  test("EM-T13 type fit: mission type design; every phase/kind pair of the stage table is allowed by design", async () => {
    expect(text).toContain("type design")
    const types = await studio("store/mission/builtin-types.ts")
    const design = (types.BUILTIN_MISSION_TYPES as S[]).find((t) => t.id === "design")!
    const allowed = new Set<string>(
      (design.phases as S[]).flatMap((phase) => (phase.kinds as string[]).map((kind) => `${phase.id}/${kind}`)),
    )
    const rows = section(HEADINGS[2]!)
      .split("\n")
      .filter((line) => /^\| S([1-9]|10) /.test(line))
    expect(rows.length).toBe(10)
    for (const row of rows) {
      const pairs = row.split(" | ")[2]!.split(", ")
      for (const pair of pairs) expect(allowed.has(pair) ? pair : `not allowed in design: ${pair}`).toBe(pair)
    }
  })

  test("EM-T14 codes: every UPPER_SNAKE code exists in datum-studio today or is a listed 1.3.7 code", async () => {
    const errors = await studio("store/errors.ts")
    const known = new Set<string>([...errors.STORE_ERROR_CODES, ...studioCodeLiterals()])
    const codes = new Set([...text.matchAll(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g)].map((m) => m[0]))
    expect(codes.size).toBeGreaterThan(0)
    for (const code of codes)
      expect(known.has(code) || NEW_137_CODES.has(code) ? code : `unknown code ${code}`).toBe(code)
  })

  test("S0 scope gate (OQ-19): options, no breakdown before scope-accept, autonomous C decision", () => {
    const body = section(HEADINGS[0]!)
    expect(body).toContain(INVENTORY_HEADER)
    expect(body).toContain("options `scope-accept` and `scope-revise`")
    expect(body).toContain("No breakdown before the person's scope-accept.")
    expect(body).toContain('record a C decision "Scope accepted (autonomous): <layers>; inventory <counts>"')
    expect(body).toContain("The scope answer never approves the plan.")
    for (const layer of Array.from({ length: 10 }, (_, i) => `L${i + 1} `)) expect(body).toContain(layer)
    // RC-1: scope options never match the approval option pattern.
    for (const option of ["scope-accept", "scope-revise"]) expect(/^approve/.test(option)).toBe(false)
  })

  test("RC-5 fan-out: the SB1 child patch shape, id pattern, cap 40 and the close rule", () => {
    const body = section(HEADINGS[5]!)
    expect(body).toContain("`children`")
    expect(body).toContain("`{id, label, output}` adds a pending child")
    expect(body).toContain('`{id, status: "running"}`')
    expect(body).toContain('`{id, status: "done"}`')
    expect(body).toContain('`{id, status: "dropped", note}`')
    expect(body).toContain("`^[A-Za-z0-9][A-Za-z0-9-]{0,39}$`")
    expect(body).toContain("unique ignoring case")
    expect(body).toContain("Over 40 children is SCHEMA_INVALID")
    expect(body).toContain("all children are done or dropped and one is done, else CHILDREN_OPEN")
    expect(body).toContain("`merge-check`")
    expect(body).toContain("`closing-chapters`")
    // The superseded SA verbs never appear (RC-3).
    expect(text).not.toMatch(/\bop: "(add|start|done|drop)"/)
    expect(text).not.toContain("FANOUT_MAX_CHILDREN")
  })

  test("RC-8 reopen: done goes back to draft with extend kind revise and a quote; re-approved on the card", () => {
    const body = section(HEADINGS[8]!)
    expect(body).toContain(
      'datum-studio_studio_mission_set_status `{to: "draft", extend: {kind: "revise", reason, targetRev}, quote}`',
    )
    expect(body).toContain("re-approves the extended plan on the card")
    expect(text).not.toMatch(/extend \{reason, targetRev\}/)
  })

  test("F7 figure gate and section 8: preview, status, PNG by eye, render only at gates, final files", () => {
    const gate = section(HEADINGS[6]!)
    for (const code of ["DATUM-41", "DATUM-40", "DATUM-34", "DATUM-30", "DATUM-33-pita"]) expect(gate).toContain(code)
    for (const word of ["SUMBER", "ASUMSI", "PERTANYAAN TERBUKA", "{symbol, label}", "exported PNG"])
      expect(gate).toContain(word)
    const render = section(HEADINGS[7]!)
    expect(render).toContain("Render only in S9-1 and S10-1")
    expect(render).toContain("`wait: false`")
    expect(render).toContain("`jobId`")
    expect(render).toContain("docs/<mission>/11_deliverables/")
    expect(render).toContain("`finalFiles`")
    expect(render).toContain("An edit after the final render voids S10-1.")
  })

  test("A6 register: location, digest first line and the two table headers of spec A 6.1", () => {
    const body = section(HEADINGS[8]!)
    expect(body).toContain("docs/00_register/sources.md")
    expect(body).toContain("`source: <path> sha256: <hex>`")
    expect(body).toContain("`# Source register`")
    expect(body).toContain("`## Sources`")
    expect(body).toContain("`## Results`")
    expect(body).toContain("| id | path | sha256 | bytes | digest | mission | date |")
    expect(body).toContain("| id | kind | path | sha256 | mission | row | status |")
  })
})
