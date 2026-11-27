// Swarm 1.3.7 row 141 (NT, BC-10): every name the built-in skill enterprise-mission (row 28) gives an agent exists in
// code. The skill text is parsed; each refusal code, lint id, tool name, folder, constant, check token and argument or
// reply field it names is looked up in the datum-studio and opencode sources (registries imported read-only through
// non-literal specifiers, as row 28 does, so the opencode typecheck stays out of datum-studio; the rest by source scan).
// A name that does not exist is a failing case named after it; the skill is not edited here (requests go to its owner).
// A coverage test fails when the text gains a name of a checked kind that has no lookup below.
// REL137_EM_SKILL may point at another copy of the text (used once for the mutation run of the row note).
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"

const OC = path.join(import.meta.dir, "..", "..")
const PACKAGES = path.join(OC, "..")
const DS = path.join(PACKAGES, "datum-studio")
const STUDIO = path.join(DS, "src")
const VENDOR = path.join(DS, "vendor", "src")
const read = (...parts: string[]) => readFileSync(path.join(...parts), "utf8")
const text = readFileSync(process.env.REL137_EM_SKILL || path.join(OC, "src", "skill", "enterprise-mission.md"), "utf8")

type S = Record<string, any>
const load = (file: string): Promise<S> => import(file)
const studio = (rel: string) => load(path.join(STUDIO, rel))

const uniq = (xs: Iterable<string>) => [...new Set(xs)].sort()
const all = (re: RegExp, group = 0) => uniq([...text.matchAll(re)].map((m) => m[group]!))
const backticked = all(/`([^`\n]+)`/g, 1)

// --- What the text names, by kind ----------------------------------------------------------------------------------
const CODES = all(/\b[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+\b/g)
const LINT_IDS = all(/\bDATUM-\d+(?:-[a-z]+)?\b/g)
const TOOLS = all(/\bdatum-studio_(studio_[a-z_]*[a-z])\b/g, 1)
const FOLDERS = all(/(?<![\w-])\d\d_[a-z]+(?=\/)/g)

/**
 * Backticked names that are not looked up in code, with the reason. Agent-written formats and shell commands have no
 * code reader by design; option labels are free text (the scope options are checked below only for not approving).
 */
const TEXT_ONLY: Record<string, string> = {
  "# Source register": "register title line written by S1 rows; parseRegister reads only roots and ## Sources",
  "## Results": "register results table; parseRegister skips every section but ## Sources (by design)",
  "| id | kind | path | sha256 | mission | row | status |": "results table header; not read by code",
  "source: <path> sha256: <hex>": "first line of a digest file under digests/; digests are agent-written",
  "invalid: <reason>": "results-table status text; not read by code",
  "superseded by <id>": "results-table status text; not read by code",
  "find <folder> -type f": "shell command for an inventory count",
  "ls docs/": "shell command for an inventory count",
  "shasum -a 256": "shell command for a digest hash",
  "studio <docKey> integrator": "free ownership text (RowOwnership.text); no parser",
  "scope-accept": "decision option label, free text",
  "scope-revise": "decision option label, free text",
}

/** Every other backticked name maps to one lookup kind below; a new one without a lookup fails the coverage test. */
const LOOKED_UP: Record<string, string> = {
  "## Sources": "register",
  "roots: <folder>, <folder>": "register",
  "| id | path | sha256 | bytes | digest | mission | date |": "register",
  "^[A-Za-z0-9][A-Za-z0-9-]{0,39}$": "child-id",
  "; ": "output-join",
  approve: "doc-rev",
  decline: "doc-rev",
  "doc_rev_issue document=<id> from=<current> to=<target>": "doc-rev",
  "merge-check": "checks",
  "closing-chapters": "checks",
  "merge-check closing-chapters": "checks",
  "wait: false": "render",
  jobId: "render",
  // 1.3.7 FX-7 (C77): section 8 renders name the render row (wrapper args, checked by "wait and jobId ..." below) and
  // S10-2 checks each final file by its `fileId` (deliverables.ts FinalFileWire, checked below).
  mission: "render",
  row: "render",
  fileId: "reply",
  children: "mcp-update-row",
  "{id, label, output}": "child-patch",
  '{id, status: "running"}': "child-patch",
  '{id, status: "done"}': "child-patch",
  '{id, status: "dropped", note}': "child-patch",
  "{symbol, label}": "key-entry",
  '{to: "draft", extend: {kind: "revise", reason, targetRev}, quote}': "mcp-set-status",
  register: "reply",
  finalFiles: "reply",
}

// --- Source scan: quoted literals in non-test, non-guide source -----------------------------------------------------
function sourceFiles(root: string) {
  return [...new Bun.Glob("**/*.ts").scanSync({ cwd: root })]
    .filter((f) => !/\.test\.ts$|(^|\/)test\/|guide/.test(f))
    .map((f) => path.join(root, f))
}
const SOURCES = [...sourceFiles(STUDIO), ...sourceFiles(VENDOR), ...sourceFiles(path.join(OC, "src"))]
const SOURCE_TEXT = new Map(SOURCES.map((f) => [f, readFileSync(f, "utf8")]))
/** Files holding the literal "<name>" (or '<name>') as code, not only in a comment line. */
function literalIn(name: string) {
  const re = new RegExp(`["'\`]${name.replace(/[.*+?^${}()|[\]\\-]/g, "\\$&")}["'\`]`)
  return [...SOURCE_TEXT].flatMap(([file, src]) =>
    src.split("\n").some((line) => !/^\s*(\/\/|\*|\/\*)/.test(line) && re.test(line)) ? [path.relative(PACKAGES, file)] : [],
  )
}

/** Where a 1.3.7 surface field that does not exist yet should land (spec rows), for the failure message. */
const OWED_BY: Record<string, string> = {
  children: "row 100/101/104 (MCP update_row `children`, RC-5)",
  extend: "row 106 (MCP set_status `extend`)",
  quote: "row 106 (MCP set_status `quote`)",
  draft: "row 106 (MCP set_status to draft for an extension)",
  finalFiles: "row 66 (finalFiles in studio_mission_get and set_status done)",
}
const missing = (kind: string, name: string) => `${kind} ${name} not found in code${OWED_BY[name] ? `; owed by ${OWED_BY[name]}` : ""}`

describe("1.3.7 row 141 enterprise-mission names exist in code", () => {
  test("coverage: every backticked name is looked up or listed text-only with a reason", () => {
    const unknown = backticked.filter((name) => !(name in TEXT_ONLY) && !(name in LOOKED_UP))
    expect(unknown).toEqual([])
    // Each listed name is still in the text, so the lists do not outlive the skill.
    const stale = [...Object.keys(TEXT_ONLY), ...Object.keys(LOOKED_UP)].filter((name) => !backticked.includes(name))
    expect(stale).toEqual([])
    // The text names at least the kinds this test was written for.
    expect(CODES.length).toBeGreaterThan(0)
    expect(LINT_IDS.length).toBeGreaterThan(0)
    expect(TOOLS.length).toBeGreaterThan(0)
    expect(FOLDERS.length).toBeGreaterThan(0)
  })

  describe("refusal codes", () => {
    for (const code of CODES)
      test(`code ${code} is raised by code (STORE_ERROR_CODES or a source literal)`, async () => {
        const errors = await studio("store/errors.ts")
        const where = (errors.STORE_ERROR_CODES as readonly string[]).includes(code) ? ["store/errors.ts STORE_ERROR_CODES"] : literalIn(code)
        expect(where.length > 0 ? "found" : missing("code", code)).toBe("found")
      })

    test("the store refusals the skill relies on are StoreError codes", async () => {
      const errors = await studio("store/errors.ts")
      const codes = errors.STORE_ERROR_CODES as readonly string[]
      for (const code of ["SCHEMA_INVALID", "CHILDREN_OPEN", "CHAPTER_INCOMPLETE", "DOC_REV_TARGET_OPEN"].filter((c) => CODES.includes(c)))
        expect(codes.includes(code) ? "store code" : `${code} not in STORE_ERROR_CODES`).toBe("store code")
      expect(CODES).toContain("CHILDREN_OPEN")
    })

    test("RESEARCH_OUTPUT_PATH_REFUSED is the opencode task tool constant", async () => {
      if (!CODES.includes("RESEARCH_OUTPUT_PATH_REFUSED")) return
      const task = read(OC, "src", "tool", "task.ts")
      expect(task).toContain('export const RESEARCH_OUTPUT_PATH_REFUSED = "RESEARCH_OUTPUT_PATH_REFUSED"')
    })
  })

  describe("lint ids and check ids", () => {
    for (const id of LINT_IDS)
      test(`lint ${id} exists in the lint registry or as a figure check id`, async () => {
        const lint = await load(path.join(VENDOR, "lib", "studio", "registry", "lint.ts"))
        const base = /^DATUM-\d+$/.test(id) ? id : id.replace(/-[a-z]+$/, "")
        expect(lint.getLintDef(base) ? "registered" : missing("lint", base)).toBe("registered")
        if (id !== base) expect(literalIn(id).length > 0 ? "found" : missing("check id", id)).toBe("found")
      })

    test("DATUM-33-pita is the band overflow check of the diagram engine", () => {
      if (!LINT_IDS.includes("DATUM-33-pita")) return
      const bands = read(VENDOR, "lib", "studio", "engine", "diagram", "core", "bands.ts")
      expect(bands).toContain('export const BAND_OVERFLOW_CHECK = "DATUM-33-pita"')
    })
  })

  describe("tool names", () => {
    for (const tool of TOOLS)
      test(`tool datum-studio_${tool} is a mission or kept host tool`, async () => {
        const schemas = await studio("mcp-host/mission/schemas.ts")
        const table = await studio("mcp-host/tool-table.ts")
        // 1.3.7 G-11d: S0 names studio_data_open, a data tool of the G contract (register section 1, toolset missions).
        const data = await studio("data-store/constants.ts")
        const known = new Set<string>([...schemas.MISSION_TOOL_NAMES, ...table.HOST_KEPT_TOOLS, ...data.DATA_TOOL_NAMES])
        expect(known.has(tool) ? "known" : missing("tool", tool)).toBe("known")
      })
  })

  describe("folders and paths", () => {
    test("every NN_ folder the text names is a mission doc folder or the register folder", async () => {
      const render = read(STUDIO, "mcp-host", "mission", "export", "render.ts")
      const target = await studio("store/mission/output-target.ts")
      const deliverable = read(STUDIO, "store", "mission", "deliverable-path.ts")
      const docFolders = new Set([...render.matchAll(/^\s*"(\d\d_[a-z]+)",/gm)].map((m) => m[1]!))
      const deliverables = /export const MISSION_DELIVERABLES_FOLDER = "(\d\d_[a-z]+)"/.exec(deliverable)?.[1]
      if (deliverables) docFolders.add(deliverables)
      for (const folder of FOLDERS) {
        const ok = docFolders.has(folder) || folder === target.REGISTER_FOLDER
        expect(ok ? "folder" : missing("folder", folder)).toBe("folder")
      }
      expect(target.DELIVERABLES_FOLDER).toBe(deliverables)
    })

    test("docs/00_register/sources.md is the register path the delta reads", () => {
      expect(text).toContain("docs/00_register/sources.md")
      // 1.3.9 IP6 (C31): row 109j (107 ISSUE 12) moved the defining line to data-store/register-parse.ts; register-delta.ts
      // re-exports that constant. Same pin, followed to where the value is defined, plus the re-export the delta reads.
      expect(read(STUDIO, "data-store", "register-parse.ts")).toContain('export const REGISTER_REL_PATH = "docs/00_register/sources.md"')
      expect(read(STUDIO, "mcp-host", "mission", "register-delta.ts")).toMatch(/^export \{[^}]*\bREGISTER_REL_PATH\b[^}]*\} from "\.\.\/\.\.\/data-store\/register-parse\.ts"$/m)
    })

    test("02_research/<name>.md is the research path the opencode task tool accepts", () => {
      expect(text).toContain("docs/<mission>/02_research/")
      expect(read(OC, "src", "tool", "task.ts")).toContain('segments[2] !== "02_research"')
    })

    test("the register format of section 9 parses: roots, ## Sources header, no malformed line", async () => {
      const delta = await studio("mcp-host/mission/register-delta.ts")
      const sources = backticked.find((b) => b.startsWith("| id | path |"))!
      const roots = backticked.find((b) => b.startsWith("roots:"))!.replaceAll("<folder>", "src")
      const parsed = delta.parseRegister(["# Source register", roots, "", "## Sources", sources, "", "## Results"].join("\n"))
      expect(parsed.roots).toEqual(["src", "src"])
      expect(parsed.malformed).toEqual([])
      expect(sources.split("|").slice(1, -1).length).toBe(7)
    })
  })

  describe("constants", () => {
    test("child id pattern equals CHILD_ID_RE", async () => {
      const rules = await studio("store/mission/plan-rules.ts")
      const pattern = backticked.find((b) => b.startsWith("^"))!
      expect(rules.CHILD_ID_RE.source).toBe(pattern)
    })

    test("K = 40 children per parent and the over-40 refusal equal MISSION_ROW_CHILDREN_MAX", async () => {
      const rules = await studio("store/mission/plan-rules.ts")
      expect(text).toContain(`K = ${rules.MISSION_ROW_CHILDREN_MAX} children per parent`)
      expect(text).toContain(`Over ${rules.MISSION_ROW_CHILDREN_MAX} children is SCHEMA_INVALID`)
    })

    test("a narrative-and-figure child joined with '; ' splits into two output tokens", async () => {
      const target = await studio("store/mission/output-target.ts")
      expect(target.outputTokens("02_research/a.md; 02_research/b.md")).toEqual(["02_research/a.md", "02_research/b.md"])
    })

    test("child statuses and patch fields exist in the store child patch", async () => {
      const children = await studio("store/mission/row-children.ts")
      const src = read(STUDIO, "store", "mission", "row-children.ts")
      const patches = backticked.filter((b) => LOOKED_UP[b] === "child-patch")
      for (const p of patches) {
        for (const status of [...p.matchAll(/status: "([a-z]+)"/g)].map((m) => m[1]!))
          expect(children.CHILD_STATUSES).toContain(status)
        for (const field of p.replace(/status: "[a-z]+"/, "status").replace(/[{}]/g, "").split(",").map((f) => f.trim()))
          expect(new RegExp(`\\b${field}\\??: `).test(src.split("export interface ChildPatch")[1]!.split("}")[0]!) ? field : `ChildPatch has no ${field}`).toBe(field)
      }
    })

    test("figure key entries carry {symbol, label} (KeyEntry)", () => {
      const key = read(VENDOR, "lib", "studio", "engine", "diagram", "core", "key.ts").split("export interface KeyEntry")[1]!.split("}")[0]!
      expect(key).toMatch(/\bsymbol: string/)
      expect(key).toMatch(/\blabel: string/)
    })
  })

  describe("check tokens, issue letter and render arguments", () => {
    test("merge-check and closing-chapters are the merge-check tokens; section 10 headings are CLOSING_CHAPTER_TERMS", async () => {
      const mc = await studio("mcp-host/verify/merge-check.ts")
      expect(mc.MERGE_CHECK_TOKEN).toBe("merge-check")
      expect(mc.CLOSING_CHAPTERS_TOKEN).toBe("closing-chapters")
      expect(mc.mergeCheckTrigger("merge-check closing-chapters")).toEqual({ mergeCheck: true, closingChapters: true })
      expect(text).toContain("headed exactly")
      for (const term of mc.CLOSING_CHAPTER_TERMS) expect(text).toContain(term)
    })

    test("doc_rev_issue context line and approve/decline options match doc-rev-line and doc-rev-issue", async () => {
      const line = await studio("store/mission/doc-rev-line.ts")
      expect(line.DOC_REV_ISSUE_MARK).toBe("doc_rev_issue")
      // The skill's form with its placeholders filled in.
      const form = backticked.find((b) => b.startsWith("doc_rev_issue "))!
      const filled = form.replace("<id>", "cmdoc0001").replace("<current>", "A").replace("<target>", "B")
      const parsed = line.docRevIssueOf({ context: filled })
      expect(parsed?.naming ? "parsed" : `doc_rev_issue line ${filled} not accepted by docRevIssueOf`).toBe("parsed")
      expect(parsed.naming).toEqual({ documentId: "cmdoc0001", from: "A", to: "B" })
      const issue = read(STUDIO, "mcp-host", "mission", "doc-rev-issue.ts")
      expect(issue).toContain('const APPROVE = "approve"')
      expect(issue).toContain('const DECLINE = "decline"')
    })

    test("scope options do not approve a plan (APPROVE_OPTION_RE)", async () => {
      const rules = await studio("store/mission/plan-rules.ts")
      for (const option of ["scope-accept", "scope-revise"]) expect(rules.APPROVE_OPTION_RE.test(option)).toBe(false)
    })

    test("wait and jobId are render wrapper arguments", () => {
      const wrapper = read(STUDIO, "mcp-host", "verify", "render-wrapper.ts")
      expect(wrapper).toContain('RENDER_WRAPPER_ONLY_ARGS: readonly string[] = ["mission", "row", "wait", "jobId"]')
    })
  })

  describe("MCP arguments and reply fields", () => {
    const schemaJson = async (tool: string) => JSON.stringify((await studio("mcp-host/mission/schemas.ts")).MISSION_TOOL_SCHEMAS[tool])
    const mcpSource = () => read(STUDIO, "mcp-host", "mission", "mission-tools.ts") + read(STUDIO, "mcp-host", "mission", "schemas.ts")

    test("update_row takes `children` on the row patch", async () => {
      const json = await schemaJson("studio_mission_update_row")
      expect(json.includes('"children"') ? "argument" : missing("update_row argument", "children")).toBe("argument")
    })

    test("the store extension takes {kind: revise, reason, targetRev} (EXTEND_KINDS, ExtendArgs)", async () => {
      const types = await studio("store/mission/types.ts")
      expect(types.EXTEND_KINDS).toContain("revise")
      const extendSrc = read(STUDIO, "store", "mission", "mission-extend.ts")
      expect(extendSrc).toMatch(/\btargetRev\?: string/)
      expect(extendSrc).toMatch(/\breason: string/)
    })

    const setStatusProps = async (): Promise<S> =>
      (await studio("mcp-host/mission/schemas.ts")).MISSION_TOOL_SCHEMAS.studio_mission_set_status?.properties ?? {}
    for (const arg of ["extend", "quote"])
      test(`set_status takes \`${arg}\``, async () => {
        expect(arg in (await setStatusProps()) ? "argument" : missing("set_status argument", arg)).toBe("argument")
      })

    test("set_status takes `to: draft` (the extension reopens to draft)", async () => {
      const to: string[] = (await setStatusProps()).to?.enum ?? []
      expect(to.includes("draft") ? "target" : missing("set_status target", "draft")).toBe("target")
    })

    test("the reply `register` block exists (register delta)", () => {
      expect(read(STUDIO, "mcp-host", "mission", "register-delta.ts")).toMatch(/\{ register: RegisterReply;/)
    })

    test("the close reply lists `finalFiles`", () => {
      expect(/\bfinalFiles\b/.test(mcpSource()) ? "reply field" : missing("reply field", "finalFiles")).toBe("reply field")
    })

    test("a `finalFiles` entry carries `fileId` (FX-7, L-4)", () => {
      expect(read(STUDIO, "mcp-host", "mission", "deliverables.ts")).toMatch(/export type FinalFileWire = \{[^}]*\bfileId\?: string/)
    })
  })
})
