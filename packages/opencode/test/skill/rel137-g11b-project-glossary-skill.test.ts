// Swarm 1.3.7 group G row G-11b (spec G section 6 line 288; register revision 2 sections 6 and 7; delta abbreviation
// section 6; decisions U12, U13): the built-in skill text project-glossary. The file is read straight from disk; G-11c
// registers it in the skill registry, so the description check below runs once that export exists. Its cap: the text
// at most 4 000 B (register 7). The G contract module (datum-studio src/data-store, row G-C1) is imported read-only
// through a non-literal specifier, so the opencode typecheck stays out of that package.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { ProjectTrust } from "@opencode-ai/core/project/trust"
import { Skill } from "../../src/skill"
import { ConfigMarkdown } from "../../src/config/markdown"

const OC = path.join(import.meta.dir, "..", "..")
const SRC = path.join(OC, "src")
const DATA_STORE = path.join(OC, "..", "datum-studio", "src", "data-store")
const text = readFileSync(path.join(SRC, "skill", "project-glossary.md"), "utf8")
const flat = text.replace(/\s+/g, " ")

type S = Record<string, any>
const contract = (file: string): Promise<S> => import(path.join(DATA_STORE, file))

const FIRST_LINE = "# Project glossary: generated from the project database, never edited\n"
const HEADINGS = ["## Rules", "## Document glossary", "## Check before issue (verifier)"]
/** Register 6: the glossary path and its first line, verbatim. */
const GLOSSARY_PATH = "docs/00_register/glossary.md"
const MARKER = "<!-- swarm:glossary generated; do not edit -->"
/** The callable prefix Swarm composes for the built-in Studio server (row 13 MC-3). */
const PREFIX = "datum-studio_"
const s = Skill as unknown as Record<string, unknown>
const description = s.PROJECT_GLOSSARY_SKILL_DESCRIPTION as string | undefined

describe("1.3.7 row G-11b built-in skill project-glossary", () => {
  test("size: text at most 4 000 B (register 7)", () => {
    expect(Buffer.byteLength(text, "utf8")).toBeLessThanOrEqual(4_000)
  })

  test("built-in shape: title on line 1, no frontmatter, no argument template, no @file, no private text", () => {
    expect(text.startsWith(FIRST_LINE)).toBe(true)
    expect(text.startsWith("---")).toBe(false)
    expect(ProjectTrust.isTextSkill(text)).toBe(true)
    expect(/\$(?:\d|ARGUMENTS)/.test(text)).toBe(false)
    expect(text.includes("!`")).toBe(false)
    expect(ConfigMarkdown.files(text)).toHaveLength(0)
    expect(text).not.toMatch(/alugra|iris|gsp-budi|\/Users\/|ses_[0-9a-f]|100\.102\./i)
    // Row 13 MC-3: no call written as text.
    expect(text).not.toMatch(/studio_\w+ \{/)
  })

  test("headings: the three sections, in order", () => {
    expect(text.split("\n").filter((line) => line.startsWith("## "))).toEqual(HEADINGS)
  })

  test("generated, never edited: path, marker verbatim, regenerated in the same call, hand-written refusal", () => {
    expect(text).toContain(GLOSSARY_PATH)
    expect(text).toContain("`" + MARKER + "`")
    expect(flat).toContain("is generated from the meaning dictionary of the project database")
    expect(flat).toContain("in the same call after every dictionary change")
    expect(flat).toContain("Never edit, rewrite, copy over or delete glossary.md, by hand or by script.")
    expect(flat).toContain("DATA_GLOSSARY_HANDWRITTEN")
    expect(flat).toContain("To change a term, change the dictionary")
  })

  test("read before planning; reports and documents use the preferred terms; synonym rule", () => {
    expect(flat).toContain("Read glossary.md before planning")
    expect(flat).toContain("Use the preferred term everywhere: plans, row notes, work reports and documents.")
    expect(flat).toContain("A synonym is a search aid, never the word you write.")
    expect(flat).toContain("do not invent a meaning")
  })

  test("U13: meanings in Indonesian prose, identifiers in English", () => {
    expect(flat).toContain("meanings and descriptions are Indonesian prose")
    expect(flat).toContain("concept ids, tables and columns are English identifiers")
  })

  test("document glossary: paste glossaryBlock, never typed; S25 columns; abbr: RUMAH (delta abbreviation 6)", () => {
    expect(flat).toContain("is pasted, never typed")
    expect(flat).toContain(`call ${PREFIX}studio_data_open with glossaryBlock true`)
    expect(flat).toContain('section "Glosarium", columns ISTILAH, ARTI, RUMAH')
    expect(flat).toContain("abbr:<abbreviation>")
    expect(flat).toContain("(singkatan dari <expansion>)")
    expect(flat).toContain('"Singkatan"')
    expect(flat).toContain("Do not add, drop or reword rows.")
  })

  test("every tool named is a G data tool with the callable prefix", async () => {
    const { DATA_TOOL_NAMES } = await contract("constants.ts")
    const named = [...text.matchAll(/(?<![\w-])([a-z-]*_?)studio_data_[a-z]+/g)].map((m) => m[0])
    expect(named.length).toBeGreaterThan(0)
    for (const name of named) {
      expect(name.startsWith(PREFIX)).toBe(true)
      expect(DATA_TOOL_NAMES).toContain(name.slice(PREFIX.length))
    }
    expect(new Set(named.map((n) => n.slice(PREFIX.length)))).toEqual(
      new Set(["studio_data_open", "studio_data_concept", "studio_data_migrate", "studio_data_check"]),
    )
  })

  test("every code named exists in the G contract module with its register kind", async () => {
    const { DATA_CODES } = await contract("codes.ts")
    const codes = [...new Set([...text.matchAll(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g)].map((m) => m[0]))]
    expect(codes.sort()).toEqual(
      [
        "DATA_GLOSSARY_HANDWRITTEN",
        "GLOSSARY_BLOCK_STALE",
        "GLOSSARY_MEANING_DIFFERS",
        "GLOSSARY_SYNONYM_USED",
        "GLOSSARY_TERM_UNKNOWN",
      ].sort(),
    )
    expect(DATA_CODES.DATA_GLOSSARY_HANDWRITTEN.kind).toBe("R")
    // The four glossary findings of studio_data_check (register 2.1 rows 45-48): each has a row in the check table.
    for (const code of codes.filter((c) => c.startsWith("GLOSSARY_"))) {
      expect(DATA_CODES[code].kind).toBe("F")
      expect(text).toMatch(new RegExp(`^\\| ${code} \\|`, "m"))
    }
    expect(flat).toContain("returns findings, never refusals")
  })

  test("companion skill database-standard is named", () => {
    expect(flat).toContain("Companion skill: database-standard.")
  })

  // G-11c exports the registry entry; until it lands the export is absent and this check is skipped, not passed.
  test.skipIf(description === undefined)("registry description (G-11c): at most 600 chars, Load it when", () => {
    expect(s.PROJECT_GLOSSARY_SKILL_NAME).toBe("project-glossary")
    expect(description!.length).toBeLessThanOrEqual(600)
    expect(description).toContain("Load it when")
    expect(s.PROJECT_GLOSSARY_SKILL_CONTENT).toBe(text)
  })
})
