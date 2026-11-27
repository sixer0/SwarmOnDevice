// Swarm 1.3.7 group G row G-11a (spec G section 6 line 287, delta collection rule section 7, register revision 2):
// the built-in skill text database-standard. The file is read straight from disk; G-11c registers it in the skill
// registry. Caps: at most 9 000 B and 160 lines; the registry description at most 600 characters. Every code, tool,
// marker and evidence token the text names must exist in register revision 2 (masterplan/01_specs_g_register.md),
// copied below; codes 1-48 and the 7 tool names are also checked against the G-C1 contract module in datum-studio,
// imported read-only through a non-literal specifier so the opencode typecheck stays out of that package.
import { describe, expect, test } from "bun:test"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { ProjectTrust } from "@opencode-ai/core/project/trust"
import { Skill } from "../../src/skill"
import { ConfigMarkdown } from "../../src/config/markdown"

const OC = path.join(import.meta.dir, "..", "..")
const SRC = path.join(OC, "src")
const STUDIO = path.join(OC, "..", "datum-studio", "src")
const read = (...parts: string[]) => readFileSync(path.join(...parts), "utf8")
const text = read(SRC, "skill", "database-standard.md")

const FIRST_LINE = "# Database standard: the project database for research, studies and enterprise documents\n"
const HEADINGS = [
  "## 1. When",
  "## 2. Layers",
  "## 3. Names",
  "## 4. Mandatory columns and relations",
  "## 5. The meaning dictionary: one meaning, one name",
  "## 6. Schema changes",
  "## 7. Collection: data goes into the database, notes only log it",
  "## 8. Analysis and calculation run on queries",
  "## 9. Numbers and terms in documents",
  "## 10. Conflicts between sources are findings",
  "## 11. Other refusals",
  "## 12. Talking to the person",
  "## 13. Historical data", // 1.3.8 row 83
]

/**
 * The description G-11c puts in the registry (`DATABASE_STANDARD_SKILL_DESCRIPTION`), verbatim. Checked here so the
 * 600-character cap holds before the registration lands; once it lands, the registry value must equal it.
 */
const DESCRIPTION =
  "Standard for the project database (docs/00_register/data/project.sqlite) in research, study and enterprise document work: layers, English naming patterns, mandatory columns and relations, the meaning dictionary with its one-meaning-one-name rule, project abbreviations, collection into the database with data-log lines, analysis only through queries, numbers in documents cited from queries, and source conflicts as findings. Load it when a mission creates or uses a project database (mandatory in G3 enterprise missions), holds data from more than one source, or calculates document numbers."

// --- Register revision 2 (masterplan/01_specs_g_register.md) ---------------------------------------------------------
/** Section 2.1, codes 1-48 (G contract module). */
const REGISTER_CONTRACT_CODES = [
  "DATA_ABBREVIATION_DECISION", "DATA_ABBREVIATION_LIMIT", "DATA_ABBREVIATION_TAKEN", "DATA_BACKFILL_PERSON_ONLY", "DATA_BACKFILL_RECORD_INVALID", "DATA_BUSY",
  "DATA_COLUMN_UNKNOWN", "DATA_CONCEPT_DUPLICATE", "DATA_CONCEPT_SIMILAR", "DATA_CONCEPT_UNKNOWN",
  "DATA_CONFLICT_UNKNOWN", "DATA_DB_MISSING", "DATA_DESCRIPTION_MISSING", "DATA_ENTITY_UNKNOWN",
  "DATA_FILE_FOREIGN", "DATA_FILE_INVALID", "DATA_GLOSSARY_HANDWRITTEN", "DATA_HASH_STALE",
  "DATA_IMPORT_FORMAT", "DATA_IMPORT_TOO_LARGE", "DATA_MAPPING_MISSING", "DATA_MAP_TYPE",
  "DATA_MAP_UNIT", "DATA_MIGRATION_FAILED", "DATA_NAME_ABBREVIATION", "DATA_NAME_INVALID",
  "DATA_NAME_TAKEN", "DATA_PROMOTE_PREMATURE", "DATA_QUERY_DENIED", "DATA_QUERY_INVALID",
  "DATA_QUERY_MULTI", "DATA_QUERY_NOT_READ_ONLY", "DATA_QUERY_TIMEOUT", "DATA_QUERY_UNAVAILABLE",
  "DATA_QUERY_UNKNOWN", "DATA_REF_UNKNOWN", "DATA_REVERT_DATA_LOSS", "DATA_REVERT_NOT_LATEST",
  "DATA_ROW_NOT_RUNNING", "DATA_SOURCE_REF_INVALID", "DATA_SOURCE_UNKNOWN", "DATA_SYNONYM_TAKEN",
  "DATA_TYPE_INVALID", "DATA_VALUE_MISMATCH", "DATA_VIEW_INVALID", "DATA_VIEW_READS_RAW",
  "GLOSSARY_BLOCK_STALE", "GLOSSARY_MEANING_DIFFERS", "GLOSSARY_SYNONYM_USED", "GLOSSARY_TERM_UNKNOWN",
]
/** Section 2.2, codes 49-51: mission-store row-done refusals, landed in STORE_ERROR_CODES by G-14b. */
const REGISTER_STORE_CODES = ["DATA_COLLECTION_NOT_STORED", "ANALYSIS_WITHOUT_QUERY", "DATA_CHECK_NOT_CLEAN"]
/** Section 2.3: a reply line and a plan rule, not codes. */
const REGISTER_LINES = ["DATA_RAW_IN_MARKDOWN", "PV-11"]
/** Section 1. */
const REGISTER_TOOLS = [
  "studio_data_open", "studio_data_import", "studio_data_concept", "studio_data_migrate",
  "studio_data_upsert", "studio_data_query", "studio_data_check",
  "studio_data_backfill", // 1.3.8 row 79b
]
/** Section 4: row markers, F4 tokens, the data-log line, the release abbreviation list. */
const REGISTER_MARKERS = ["project-database:collect", "project-database:analyse", "project-database:check"]
const F4_TOKEN = [
  /^data:import:I-(?:NNNNNN|\d{6})$/,
  /^data:upsert:U-(?:NNNNNN|\d{6})$/,
  /^data:Q-(?:NNNN|\d{4})#(?:<16 hex>|[0-9a-f]{16})$/,
  /^data:v_(?:<purpose>|[a-z][a-z0-9]*(?:_[a-z0-9]+)*)#(?:<16 hex>|[0-9a-f]{16})$/,
]
const DATA_LOG_LINE = "data-log: <tool> <evidence token> <what> | <counts> | sources <ids> | <mission>/<row>"
const RELEASE_ABBREVIATIONS = "id, ref, url, qty, pct, avg, min, max, no, sku, iso, api, gps, nib, npwp"
const MANDATORY_COLUMNS = ["id", "source_ref", "mission", "mission_row", "created_at", "updated_at", "status"]

type S = Record<string, any>
/** The G-C1 module: `DS/src/data-store/` (moved there by the controller), else the first folder `DS/src/mcp-host/data/`. */
function contract(file: string): Promise<S> {
  const where = [path.join(STUDIO, "data-store", file), path.join(STUDIO, "mcp-host", "data", file)].find(existsSync)
  if (!where) throw new Error(`G-C1 contract module ${file} not found under ${STUDIO}`)
  return import(where)
}

const namedCodes = () => [...new Set(text.match(/\b(?:DATA|GLOSSARY|ANALYSIS)_[A-Z0-9_]*[A-Z0-9]\b/g) ?? [])]
const namedTools = () => [...new Set(text.match(/\bstudio_[a-z]+(?:_[a-z]+)+\b/g) ?? [])]

describe("1.3.7 row G-11a built-in skill database-standard", () => {
  // Cap 9 000 -> 9 400 B, reason U16 (G-14f, C90/C110): section 7 names the collection tools and carries the XLSX
  // formula line (formulas without a cached value import empty; never filled by hand). Measured 9 283 B.
  // 9 400 -> 10 630 B: 1.3.8 row 83 (section 13, historical data); 9 400 + 974 measured + 256 = 10 630. Measured 10 257 B, 102 lines.
  // 10 630 -> 12 502 B: 1.3.9 row 99 (O4).
  test("caps: at most 12 502 B and 160 lines (spec G line 287, register section 7; raised for U16 in G-14f)", () => {
    const bytes = Buffer.byteLength(text, "utf8")
    const lines = text.split("\n").length - (text.endsWith("\n") ? 1 : 0)
    expect(bytes).toBeLessThanOrEqual(12_502) // row 99: 10_630 -> 12_502 (O4)
    expect(lines).toBeLessThanOrEqual(160)
  })

  test("built-in shape: title on line 1, no frontmatter, no argument template, no @file, no private text", () => {
    expect(text.startsWith(FIRST_LINE)).toBe(true)
    expect(text.startsWith("---")).toBe(false)
    expect(ProjectTrust.isTextSkill(text)).toBe(true)
    expect(/\$(?:\d|ARGUMENTS)/.test(text)).toBe(false)
    expect(text.includes("!`")).toBe(false)
    expect(ConfigMarkdown.files(text)).toHaveLength(0)
    expect(text).not.toMatch(/alugra|iris|gsp-budi|\/Users\/|ses_[0-9a-f]|100\.102\./i)
  })

  test("headings: thirteen sections in order, with Collection (U16) and Analysis (U17)", () => {
    expect(text.split("\n").filter((line) => line.startsWith("## "))).toEqual(HEADINGS)
  })

  test("description: at most 600 characters, says when to load; the registry value equals it once G-11c lands", () => {
    expect(DESCRIPTION.length).toBeLessThanOrEqual(600)
    expect(DESCRIPTION).toContain("Load it when")
    const registered = (Skill as unknown as Record<string, string | undefined>).DATABASE_STANDARD_SKILL_DESCRIPTION
    if (registered !== undefined) {
      expect(registered.length).toBeLessThanOrEqual(600)
      expect(registered).toBe(DESCRIPTION)
    }
  })

  test("codes: every code and line named is in register 2.1, 2.2 or 2.3; codes 1-48 are in the G-C1 module", async () => {
    const allowed = new Set([...REGISTER_CONTRACT_CODES, ...REGISTER_STORE_CODES, ...REGISTER_LINES])
    expect(REGISTER_CONTRACT_CODES).toHaveLength(50) // 48 + 2: 1.3.8 row 79b DATA_BACKFILL_RECORD_INVALID, 1.3.9 row 99 (O5) DATA_BACKFILL_PERSON_ONLY
    const named = namedCodes()
    expect(named.length).toBeGreaterThanOrEqual(25)
    expect(named.filter((code) => !allowed.has(code))).toEqual([])
    const { DATA_CODES } = await contract("codes.ts")
    expect(Object.keys(DATA_CODES).sort()).toEqual([...REGISTER_CONTRACT_CODES].sort())
    for (const code of named.filter((c) => !REGISTER_STORE_CODES.includes(c) && !REGISTER_LINES.includes(c)))
      expect(Object.keys(DATA_CODES)).toContain(code)
    // The row-done refusals and the plan rule the Collection and Analysis sections must name.
    for (const name of [...REGISTER_STORE_CODES, ...REGISTER_LINES]) expect(text).toContain(name)
  })

  test("tools: the seven data tools named are register section 1 and the G-C1 tool names; mission tools exist", async () => {
    const tools = namedTools()
    const data = tools.filter((t) => t.startsWith("studio_data_"))
    expect([...data].sort()).toEqual([...REGISTER_TOOLS].sort())
    // 1.3.8 C35: the host lists LISTED_DATA_TOOLS (8, with studio_data_backfill); DATA_TOOL_NAMES stays the seven.
    const { LISTED_DATA_TOOLS } = await import(path.join(STUDIO, "mcp-host", "data", "tool-schemas.ts"))
    expect([...LISTED_DATA_TOOLS].sort()).toEqual([...REGISTER_TOOLS].sort())
    const studio = new Set(
      [...read(STUDIO, "mcp-host", "mission", "schemas.ts").matchAll(/"(studio_[a-z_]+)"/g)].map((m) => m[1]),
    )
    for (const tool of tools.filter((t) => !t.startsWith("studio_data_"))) expect(studio.has(tool)).toBe(true)
  })

  test("markers and tokens: every project-database marker and data: token matches register section 4", () => {
    const markers = [...new Set(text.match(/project-database:[a-z]+/g) ?? [])]
    expect([...markers].sort()).toEqual([...REGISTER_MARKERS].sort())
    const tokens = [...new Set(text.match(/\bdata:[A-Za-z0-9_:<>#-]+(?: hex>)?/g) ?? [])]
    expect(tokens.length).toBeGreaterThanOrEqual(4)
    for (const token of tokens) expect(F4_TOKEN.some((shape) => shape.test(token))).toBe(true)
    for (const shape of F4_TOKEN) expect(tokens.some((token) => shape.test(token))).toBe(true)
  })

  test("Collection (U16): data goes to the database, notes carry only the data-log line", () => {
    const body = text.split(HEADINGS[6] + "\n")[1]!.split("\n## ")[0]!
    expect(body).toContain("`" + DATA_LOG_LINE + "`")
    expect(body).toContain("never the data or SQL")
    expect(body).toContain("DATA_COLLECTION_NOT_STORED")
    expect(body).toContain("sources.md")
    const example = /`(data-log: import [^`]+)`/.exec(body)?.[1]
    expect(example).toMatch(/^data-log: import data:import:I-\d{6} src_\w+ \| [^|]+ \| sources [A-Z0-9-]+ \| \S+\/\S+$/)
  })

  test("Analysis (U17): numbers come from queries, never from Markdown; tokens cited; S9 check blocks", () => {
    const body = text.split(HEADINGS[7] + "\n")[1]!.split("\n## ")[0]!
    expect(body).toContain("Never take numbers from Markdown tables")
    expect(body).toContain("ANALYSIS_WITHOUT_QUERY")
    expect(body).toContain("PV-11")
    const documents = text.split(HEADINGS[8] + "\n")[1]!.split("\n## ")[0]!
    expect(documents).toContain("DITURUNKAN")
    expect(documents).toContain("DATA_CHECK_NOT_CLEAN")
    expect(documents).toContain("glossaryBlock")
  })

  test("owner rules: names, release abbreviations, mandatory columns, one meaning one name, conflicts never block", () => {
    expect(text).toContain("`^[a-z][a-z0-9]*(_[a-z0-9]+)*$`, at most 30 characters")
    expect(text).toContain("Identifiers are English")
    expect(text).toContain("`" + RELEASE_ABBREVIATIONS + "`")
    expect(text).toContain("`^[a-z][a-z0-9]{1,9}$`")
    const columns = text.split(HEADINGS[3] + "\n")[1]!.split("\n## ")[0]!
    for (const column of MANDATORY_COLUMNS) expect(columns).toContain("`" + column + "`")
    expect(columns).toContain("Nothing is deleted")
    expect(text).toContain("One meaning has one name")
    for (const code of ["DATA_CONCEPT_DUPLICATE", "DATA_CONCEPT_SIMILAR", "DATA_SYNONYM_TAKEN"]) expect(text).toContain(code)
    const conflicts = text.split(HEADINGS[9] + "\n")[1]!.split("\n## ")[0]!
    expect(conflicts).toContain("Nothing blocks")
    expect(conflicts).toContain("data-conflict-<upsert id>")
    for (const p of ["docs/00_register/data/project.sqlite", "docs/00_register/glossary.md", "docs/00_register/sources.md"])
      expect(text).toContain(p)
  })
})
