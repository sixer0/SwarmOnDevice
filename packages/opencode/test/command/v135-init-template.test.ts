// Swarm 1.3.5 row IN-3 (spec 05_spec_init §2.5, decisions U19, U20, C68; register §15): the /init template teaches the
// session the work workflow, Studio and Mission Control, memory and Obsidian, the knowledge library map and the person's
// language style by naming the skills that hold each topic, and it keeps everything outside its managed block as the
// person's. AC-INI-1, -9, -11, -12 (text part) and -13. Red at base 85648d380c: the old template is the upstream
// AGENTS.md generator and the description is "guided AGENTS.md setup".
// Synthetic inputs only; the global config folder is a per-test temporary folder.
import { describe, expect } from "bun:test"
import { createHash } from "node:crypto"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { Effect, Layer } from "effect"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import { Global } from "@opencode-ai/core/global"
import { ProjectMemory } from "@opencode-ai/schema/project-memory"
import { Command } from "../../src/command"
import { Config } from "../../src/config/config"
import { ConfigMarkdown } from "../../src/config/markdown"
import { Skill } from "../../src/skill"
import { RoleAlias } from "../../src/agent/role-alias"
import { provideTmpdirInstance, testInstanceStoreLayer, tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(
  Layer.mergeAll(
    LayerNode.compile(LayerNode.group([Command.node, Skill.node, Config.node])),
    LayerNode.compile(CrossSpawnSpawner.node),
    testInstanceStoreLayer,
  ),
)

type S = Record<string, any>
const OC = path.join(import.meta.dir, "..", "..")
const SRC = path.join(OC, "src")
const PACKAGES = path.join(OC, "..")
// Read-only imports from datum-studio. Non-literal specifiers keep the opencode typecheck out of that package.
const STUDIO = path.join(PACKAGES, "datum-studio", "src")
const read = (...parts: string[]) => readFileSync(path.join(...parts), "utf8")
const TEMPLATE = read(SRC, "command", "template", "initialize.txt")
const flat = TEMPLATE.replace(/\s+/g, " ")

// Register §15 (fixed by spec 05; IN-1 and IN-2 implement them).
const START = "<!-- swarm:init:start v1 -->"
const END = "<!-- swarm:init:end -->"
const DESCRIPTION = "guided Swarm setup: workflow, Studio, memory, library"
const KEYS = ["L1", "L2-alur", "L2-infra", "L2-daya", "L2-sipil", "L2-mutu"]
const REGISTER_TEXT_PATTERN = /^\[swarm-init (L1|L2-[a-z]{2,12})\] \S.*$/
const SKILLS = ["swarm-workflow", "mission-control", "datum-house-style", "gsp-document-prose", "knowledge-library", "obsidian-memory"]
// 1.3.6 row 40b (U8): the workflow skills step 4 names in addition.
const SKILLS_136 = ["swarm-grading", "analyst-roles", "architect-roles", "design-spec", "team-protocol"]
// 1.3.8 H138-01 (U20, C133): the 1.3.7 skills step 4 names in addition.
const SKILLS_137 = ["enterprise-mission", "database-standard", "project-glossary"]
const STUDIO_TOOLS = ["studio_mission_create", "studio_document_create", "studio_text_check", "studio_templates_list"]
const REFUSALS = ["INIT_BLOCK_USER_LINES", "INIT_BLOCK_OUTSIDE_CHANGED", "INIT_BLOCK_NOT_APPENDED"]
// SI-1: the library rule stays in the skill body; the template states the exception for this run only.
const LIBRARY_RULE = "Do not save it to memory unless the user asks."
const EXCEPTION =
  "Running /init is the person's request, for this run, to keep a pointer map of the knowledge library in memory."

const withGlobalConfig = <A, E, R>(self: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const config = yield* Config.Service
    const dir = yield* tmpdirScoped()
    return yield* Effect.acquireUseRelease(
      Effect.gen(function* () {
        const previous = Global.Path.config
        ;(Global.Path as { config: string }).config = dir
        yield* config.invalidate()
        return previous
      }),
      () => self,
      (previous) =>
        Effect.gen(function* () {
          ;(Global.Path as { config: string }).config = previous
          yield* config.invalidate()
        }),
    )
  })

describe("IN-3: /init template", () => {
  it.live("AC-INI-1: the registered command carries the new description and the template with the worktree filled in", () =>
    withGlobalConfig(
      provideTmpdirInstance(
        (dir) =>
          Effect.gen(function* () {
            const command = yield* Command.Service
            const init = yield* command.get(Command.Default.INIT)
            expect(init?.description).toBe(DESCRIPTION)
            expect(init?.hints).toEqual(["$ARGUMENTS"])
            const text = yield* Effect.promise(async () => init!.template)
            expect(text).not.toContain("${path}")
            expect(text).toContain(`\`CONTEXT.md\` in ${dir}.`)
          }),
        { git: true },
      ),
    ),
  )

  it.live("AC-INI-1: placeholders, markers, skills, tools, kind, keys and the SI-1 sentence", () =>
    Effect.sync(() => {
      // IN-5 (U21, C71): cap raised from 6144 to 6656 B for step 10 (the init-check subagent) and the Changed / Not done
      // reply form. The check's rules live in the agent prompt and in command/init-check.ts, not in the template.
      // 1.3.6 row 40b (U8, C24): the cap stays 6656 B; the 1.3.6 workflow text was paid for by compressing wording.
      // 6656 -> 7278 B: 1.3.8 row 57 (H138-01); 6656 + 366 measured + 256 = 7278. Measured 7013 B (base 6647).
      // 7278 -> 7878 B: 1.3.8 row IW (U22/U23): step 5 backfill status line; 7278 + 344 measured + 256. Measured 7357 B.
      expect(Buffer.byteLength(TEMPLATE)).toBeLessThanOrEqual(7878)
      expect(TEMPLATE.split("$ARGUMENTS").length).toBe(2)
      // The getter replaces the first ${path} only (command/index.ts), so the template holds exactly one.
      expect(TEMPLATE.split("${path}").length).toBe(2)
      expect(TEMPLATE).toContain(START)
      expect(TEMPLATE).toContain(END)
      expect(TEMPLATE.indexOf(START)).toBeLessThan(TEMPLATE.indexOf(END))
      for (const name of SKILLS) expect(flat).toContain(name)
      for (const name of STUDIO_TOOLS) expect(flat).toContain(`datum-studio_${name}`)
      expect(flat).toContain("swarm-web_vault_inbox")
      expect(flat).toContain("with remember, kind \"init\"")
      expect(flat).toContain('memory notes of kind "init"')
      for (const key of KEYS) expect(flat).toContain(`[swarm-init ${key}]`)
      expect(flat).toContain(EXCEPTION)
      expect(flat).toContain(`the knowledge-library rule "${LIBRARY_RULE}" for this run only`)
      // U20: the old "improve it in place" rewrite instruction is gone; the person's text stays.
      expect(flat).not.toContain("improve it in place")
      expect(flat).toContain("Everything else belongs to the person and stays as it is, byte for byte.")
      for (const code of REFUSALS) expect(flat).toContain(code)
    }),
  )

  it.live("AC-INI-1: each note key fits the register pattern, and the schema's pattern once IN-2 exports it", () =>
    Effect.sync(() => {
      const exported = (ProjectMemory as unknown as S).INIT_TEXT_PATTERN as RegExp | undefined
      for (const key of KEYS) {
        const line = `[swarm-init ${key}] indeks pustaka`
        expect(REGISTER_TEXT_PATTERN.test(line)).toBe(true)
        if (exported) expect(exported.test(line)).toBe(true)
      }
    }),
  )

  it.live("AC-INI-1: every skill named is a built-in, every tool named exists", () =>
    Effect.promise(async () => {
      for (const name of SKILLS) expect(Skill.RESERVED_SKILL_NAMES.has(name) ? name : `not built in: ${name}`).toBe(name)
      // Studio tools: host kept tools, mission tools, the text check host extension and (1.3.8 H138-01) the data tools
      // (read-only imports).
      const table: S = await import(path.join(STUDIO, "mcp-host/tool-table.ts"))
      const schemas: S = await import(path.join(STUDIO, "mcp-host/mission/schemas.ts"))
      const textCheck: S = await import(path.join(STUDIO, "mcp-host/text-check.ts"))
      const data: S = await import(path.join(STUDIO, "data-store/constants.ts"))
      // 1.3.8 row IW: the backfill tool (not one of the 7 data tools) that step 5 calls with action "status".
      const dataSchemas: S = await import(path.join(STUDIO, "mcp-host/data/tool-schemas.ts"))
      const known = new Set<string>([
        ...table.HOST_KEPT_TOOLS,
        ...schemas.MISSION_TOOL_NAMES,
        textCheck.TEXT_CHECK_TOOL,
        ...data.DATA_TOOL_NAMES,
        dataSchemas.BACKFILL_TOOL,
      ])
      const named = new Set([...flat.matchAll(/(datum-studio_)?(studio_[a-z_]*[a-z])\b/g)].map((m) => {
        expect(m[1] ? "prefixed" : `no server prefix on ${m[2]}`).toBe("prefixed")
        return m[2]!
      }))
      for (const name of named) expect(known.has(name) ? name : `unknown tool ${name}`).toBe(name)
      for (const name of STUDIO_TOOLS) expect(named.has(name)).toBe(true)
      // The vault tool is the swarm-web proxy's; the researcher baseline grants it by this exact name.
      expect(read(PACKAGES, "core", "src", "swarm-permission-baseline.ts")).toContain('"swarm-web_vault_inbox"')
      // remember and question are opencode built-in tools.
      expect(read(SRC, "tool", "remember.ts")).toMatch(/Tool\.define<[^>]*>\(\s*"remember"/)
      expect(read(SRC, "tool", "question.ts")).toMatch(/Tool\.define[^(]*\(\s*"question"/)
    }),
  )

  it.live("contract with IN-1: the refusal names the template uses are the guard's, once init-block.ts exists", () =>
    Effect.sync(() => {
      const file = path.join(SRC, "command", "init-block.ts")
      if (!existsSync(file)) return
      const source = readFileSync(file, "utf8")
      for (const code of REFUSALS) expect(source).toContain(code)
      expect(source).toContain("swarm:init:start")
      expect(source).toContain(END)
    }),
  )

  it.live("AC-INI-11: the instruction file order equals Instruction's instructionFiles", () =>
    Effect.sync(() => {
      const source = read(SRC, "session", "instruction.ts")
      const block = /const instructionFiles = \(compat: boolean\) => \[([\s\S]*?)\]\n/.exec(source)
      expect(block).not.toBeNull()
      const names = [...block![1]!.matchAll(/"([A-Z]+\.md)"/g)].map((m) => m[1]!)
      expect(names).toEqual(["SWARM.md", "AGENTS.md", "CLAUDE.md", "CONTEXT.md"])
      const step = flat.slice(flat.indexOf("1. Instruction file."), flat.indexOf("2. Existing block."))
      const at = names.map((name) => step.indexOf(`\`${name}\``))
      for (const index of at) expect(index).toBeGreaterThan(-1)
      expect([...at].sort((a, b) => a - b)).toEqual(at)
      expect(step).toContain("`CLAUDE.md` (only with claude_compat on)")
      expect(step).toContain("If none exists, create `AGENTS.md` holding only the block.")
    }),
  )

  it.live("AC-INI-12: the fallbacks are written in the template", () =>
    Effect.sync(() => {
      // Knowledge library or remember not available.
      expect(flat).toContain("If it is not available, or remember is not in your tool list, write that in the block and go to step 8.")
      // Studio and Mission Control missing or not answering (SI-9), and no mission for /init.
      expect(flat).toContain("then call datum-studio_studio_templates_list once.")
      expect(flat).toContain("If they are missing or the call fails, write that Studio and Mission Control need the Swarm desktop app")
      expect(flat).toContain("Do not create a mission for /init.")
      // Vault note only when asked and when the tool is there (SI-10); never into swarm-memory/.
      expect(flat).toContain("Write a vault note now only if the focus above asks for one and swarm-web_vault_inbox is in your tool list")
      expect(flat).toContain("`swarm-init-<YYYY-MM-DD>.md`, tag `swarm-memory/init`")
      expect(flat).toContain("If the tool is missing, say so.")
      expect(flat).toContain("Never write into the vault folder `swarm-memory/`")
      // Autonomous mode asks nothing.
      expect(flat).toContain("In autonomous mode ask nothing, take these defaults and say so.")
    }),
  )

  // IN-5 (U21, C71; U20): the last step starts the read-only init-check subagent, removes only the lines it lists
  // under Drop, and reports the rest as proposals in the Changed / Not done form.
  it.live("IN-5: the final step runs init-check and the reply carries its result", () =>
    Effect.sync(() => {
      const check = flat.slice(flat.indexOf("10. Check."), flat.indexOf("11. Reply"))
      expect(check).toContain("Start the subagent init-check with the task tool")
      expect(check).toContain("the person's lines you kept in the block")
      expect(check).toContain("Remove only the lines it lists under Drop, from your block or your init notes.")
      expect(check).toContain("change nothing of the person's without their yes")
      const reply = flat.slice(flat.indexOf("11. Reply"))
      expect(reply).toContain('then "Changed:" and "Not done:", one line per item')
      expect(reply).toContain("lines the check dropped")
      expect(reply).toContain("the check's Report items")
      // The step comes after every write step and is the last but one; the reply is the last step.
      expect(flat.indexOf("10. Check.")).toBeGreaterThan(flat.indexOf("9. Questions."))
      expect(flat.trimEnd().split(/ (?=\d+\. [A-Z])/).at(-1)).toMatch(/^11\. Reply/)
      // The named agent is a registered built-in name.
      expect(read(SRC, "command", "init-check.ts")).toContain('export const AGENT = "init-check"')
    }),
  )

  // 1.3.6 row 40b (U8, C24): step 4 teaches the 1.3.6 workflow (grading, translator proposal, architect breakdown,
  // analyst and architect roles, design-spec, team-protocol) and the L1 note gains the grading and analysis stages.
  it.live("1.3.6 40b: step 4 teaches grading, the proposal and breakdown, the roles and team-protocol", () =>
    Effect.sync(() => {
      const step = flat.slice(flat.indexOf("4. Workflow."), flat.indexOf("5. Studio and Mission Control."))
      expect(step).toContain("Load the skills swarm-workflow and swarm-grading.")
      expect(step).toContain("grade each request first (G0 to G3, in doubt the higher; G0 works directly)")
      expect(step).toContain("for G2 and G3 the planner (request-translator) proposes the mission with grade and workflow type")
      expect(step).toContain("the architect builds the breakdown from an initial analysis")
      expect(step).toContain("analyst-roles, architect-roles (analyst, architect agents)")
      expect(step).toContain("design-spec (HLD, LLD, blueprint; mission type design)")
      expect(step).toContain("team-protocol (issues go to the main agent, who mediates;")
      expect(step).toContain("implementers read rules, needs and goals first, no shortcuts;")
      expect(step).toContain("verifier: real run and visual check before tests and lint, HEAL proposals)")
      for (const name of SKILLS) expect(step).toContain(name)
      for (const name of SKILLS_136) {
        expect(step).toContain(name)
        expect(Skill.RESERVED_SKILL_NAMES.has(name) ? name : `not built in: ${name}`).toBe(name)
      }
      // The names match the shipped role register and mission types.
      expect(RoleAlias.ROLE_ALIASES["request-translator"]).toBe("planner")
      expect(RoleAlias.ROLE_ALIASES["task-architect"]).toBe("architect")
      expect(read(PACKAGES, "datum-studio", "src", "store", "mission", "builtin-types.ts")).toContain('"design"')
      // L1 work stages (U8: adjusted because 1.3.6 adds grading and analysis/design).
      expect(flat).toContain(
        "one line per stage (grading, identification, plan, analysis and design, mission rows and research, calculation and criteria, verification, documents, close)",
      )
      // U20 stays: improve, never replace.
      expect(flat).toContain("/init strengthens the person's instructions; it never replaces them.")
    }),
  )

  // 1.3.8 H138-01 (U20, C133): step 4 names the 1.3.7 skills; step 5 checks the data tool and says the project
  // database is optional, before the "no mission" sentence.
  it.live("1.3.8 H138-01: step 4 names the 1.3.7 skills, step 5 checks data_open and the optional database", () =>
    Effect.sync(() => {
      const step = flat.slice(flat.indexOf("4. Workflow."), flat.indexOf("5. Studio and Mission Control."))
      for (const name of SKILLS_137) {
        expect(step).toContain(name)
        expect(Skill.RESERVED_SKILL_NAMES.has(name) ? name : `not built in: ${name}`).toBe(name)
      }
      const step5 = flat.slice(flat.indexOf("5. Studio and Mission Control."), flat.indexOf("6. Memory and Obsidian."))
      expect(step5).toContain("datum-studio_studio_data_open")
      expect(step5).toContain("The project database `docs/00_register/data/project.sqlite` is optional")
      expect(flat.indexOf("is optional")).toBeGreaterThan(-1)
      expect(flat.indexOf("is optional")).toBeLessThan(flat.indexOf("Do not create a mission for /init."))
    }),
  )

  // 1.3.8 row IW (U22, U23): step 5 asks the backfill tool for its status only, writes the result and never answers or
  // migrates; the person decides at session start. The line sits before the "no mission" sentence.
  it.live("1.3.8 IW: step 5 calls studio_data_backfill status once and leaves the decision to the person", () =>
    Effect.sync(() => {
      const step5 = flat.slice(flat.indexOf("5. Studio and Mission Control."), flat.indexOf("6. Memory and Obsidian."))
      expect(step5).toContain('If datum-studio_studio_data_backfill is listed, call it once with action "status" (no mission, no database needed)')
      expect(step5).toContain("historical raw data sits only in Markdown, CSV, XLSX or JSON files")
      expect(step5).toContain("whether the person was already asked (`docs/00_register/backfill.json`)")
      expect(step5).toContain("Never answer or migrate here: the person decides at session start.")
      expect(step5.indexOf("studio_data_backfill")).toBeLessThan(step5.indexOf("Do not create a mission for /init."))
    }),
  )

  it.live("AC-INI-13: no private content and nothing the command expander would run or attach", () =>
    Effect.sync(() => {
      expect(TEMPLATE).not.toMatch(/\/Users\/|[A-Za-z]:\\Users\\|gsp-budi|alugra|100\.102\./i)
      expect(TEMPLATE).not.toMatch(/[\w.+-]+@[\w-]+\.[\w.]+/)
      expect(TEMPLATE).not.toMatch(/ses_[0-9A-Za-z]/)
      expect(TEMPLATE).not.toContain("PHASES_COLLAPSED")
      // No document numbers (spec 04 R4-19 DOCNUM trap) and no internal library abbreviation.
      expect(TEMPLATE).not.toMatch(/\b\d{1,4}\/[A-Z]{2,}[\w./-]*\/\d{4}\b/)
      expect(TEMPLATE).not.toMatch(/\bekas\b/i)
      expect(TEMPLATE.includes("!`")).toBe(false)
      expect(/\$\d/.test(TEMPLATE)).toBe(false)
      expect(ConfigMarkdown.files(TEMPLATE)).toEqual([])
      expect(ConfigMarkdown.shell(TEMPLATE)).toEqual([])
    }),
  )

  it.live("AC-INI-9: the knowledge-library body is byte-identical to base for the row-97 roots (SI-1)", () =>
    Effect.sync(() => {
      const user = "u".repeat(20)
      // sha256 and byte count of Skill.knowledgeLibraryEntry at base 85648d380c (the body constants in skill/index.ts
      // are unchanged since base); the root list is row 97's.
      const BASE: [string, string, number][] = [
        [`C:\\Users\\${user}\\AppData\\Local\\Programs\\Swarm\\resources\\knowledge-library`, "092f6ac5bffe45d0d1baf095fb29e61994e781c600c6dbdbd355cf4c6545b9b0", 3967],
        [`/Users/${user}/Applications/Swarm.app/Contents/Resources/knowledge-library`, "64e5d052b0940bb4d662aa9e1d25421edac4db17fc5e72655f3061329f1eec08", 3968],
        ["/Applications/Swarm.app/Contents/Resources/knowledge-library", "6ab81cf44d63484b8cde9179a12cb42a5906ff47f455dee559e5fa2004b2a68b", 3941],
        ["/" + "r".repeat(149), "cc70e85121400b39170996bfacd52cdd82f934990e6a4dd1108402941980988d", 4031],
        ["/" + "r".repeat(199), "1adb5de9bc90b2839075279945df10a37c3cd244aba24ca8199392fd0b5b7dbe", 4081],
      ]
      for (const [root, sha, bytes] of BASE) {
        const entry = Skill.knowledgeLibraryEntry(root)!
        expect(Buffer.byteLength(entry)).toBe(bytes)
        expect(createHash("sha256").update(entry).digest("hex")).toBe(sha)
        expect(entry).toContain(LIBRARY_RULE)
        expect(entry).not.toContain("/init")
      }
      // The remember tool text (IN-2) limits kind init to /init once it names the kind.
      const remember = read(SRC, "tool", "remember.txt")
      if (/kind:? ?"?init\b/.test(remember)) expect(remember).toContain("/init")
    }),
  )
})
