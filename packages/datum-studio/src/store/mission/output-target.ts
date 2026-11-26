/**
 * Swarm 1.3.7 row 51: the row-output parser shared by PV-09 (plan-validate.ts) and the B2 done gate (row 55).
 *
 * Source: masterplan/01_specs_b_mc_integrity.md section 2.3 (forms F1, F1L, F2, F3, gate exempt) as amended by
 * masterplan/01_specs_reconciliation.md RC-16 (form F1R `docs/00_register/<rest>`, the project register of SA O-5).
 *
 * Pure: no store, no file system. Whether a target exists (the lstat walk under `project_dir`, the document lookup) is
 * decided at done by row 55; here a string either names a checkable target in an accepted form or it does not.
 *
 * Accepted forms (whole tokens; a token is split on white space, `,`, `;`, `+`, backticks and parentheses):
 * - F1   `docs/<missionId>/NN_<name>/<rest>`, or absolute `<projectDir>/docs/<missionId>/...` (only when it lies under the
 *        given project dir), or relative `NN_<name>/<rest>` read as `docs/<missionId>/NN_<name>/<rest>`.
 * - F1R  `docs/00_register/<rest>` (or absolute under the project dir). RC-16: the register is outside every mission
 *        folder, and `00_register` cannot match the mission id pattern, so it is not "another mission's folder".
 * - F1L  `deliverables/<missionId>/[<name>]` (legacy) or `docs/<missionId>/11_deliverables/<name>` (B9, also F1-shaped;
 *        reported as F1L).
 * - F2   this row's docKey `row-<rowId>-<name>` (`ROW_DELIVERABLE_KEY`).
 * - F2W  (1.3.9 H139-05, E-A) this row's own work report docKey `row-<rowId>` (`ROW_REPORT_KEY_RE`); another row's
 *        `row-<R>` is no target (that report is the other row's evidence).
 * - F3   a Studio document id (`^[a-z0-9]{25}$`) or another row's docKey `row-<R>-<name>`.
 * - F4   (1.3.7 G-14b, U16/U17, collection delta 3.2) a project-database record: `data:import:I-NNNNNN`,
 *        `data:upsert:U-NNNNNN`, `data:Q-NNNN#<16 hex>` or `data:v_<purpose>#<16 hex>`. Whether the record exists, is
 *        this row's and is newer than the row start is decided at done from the database (output-gate.ts).
 * A path into another mission's docs or deliverables folder is never a target (O5 of the enterprise-mission audit).
 */
// 1.3.8 SR-7 (row 94): the path segment rule and the folder names come from the one deliverable path module (it
// imports only types.ts and the vendored revision label, so there is no cycle).
import { isPlainSegment, MISSION_DELIVERABLES_FOLDER, MISSION_DOCS_DIR, PROJECT_DELIVERABLES_DIR } from "./deliverable-path.ts"

/** Forms of SB1 2.3 plus F1R (RC-16), F4 (G-14b) and F2W (1.3.9 E-A). */
/** @internal test seam */
export type OutputForm = "F1" | "F1R" | "F1L" | "F2" | "F2W" | "F3" | "F4"

/** The project-database record an F4 token names (collection delta 3.2). `hash` = the first 16 hex of `result_sha256`. */
export type DataEvidenceRef =
  | { kind: "import"; id: string }
  | { kind: "upsert"; id: string }
  | { kind: "query"; queryId: string; hash: string }
  | { kind: "view"; view: string; hash: string }

export interface OutputTarget {
  form: OutputForm
  /** `file` / `folder` for paths (folder when the token ends with `/`); `document` for F2 / F2W / F3; `data` for F4. */
  kind: "file" | "folder" | "document" | "data"
  /** The token as written in the output. */
  raw: string
  /** Paths: relative to `project_dir`, always `docs/...` or `deliverables/...`, `/`-separated, no trailing `/`. */
  path?: string
  /** F2, F2W and docKey F3: the docKey; `ownerRow` is the row id inside it. */
  docKey?: string
  ownerRow?: string
  /** F3 by id. */
  documentId?: string
  /** F4: the record the token names. */
  data?: DataEvidenceRef
}

// ── 1.3.7 G-14b: F4 tokens and the row markers of the collection and analysis rules (register G rev 2 section 6) ──

/** Hex characters of `result_sha256` in a `data:Q-...#` / `data:v_...#` token (register G #39, `RESULT_SHA_PREFIX_HEX`). */
const DATA_HASH_HEX = 16
const DATA_IMPORT_RE = /^data:import:(I-[0-9]{6})$/
const DATA_UPSERT_RE = /^data:upsert:(U-[0-9]{6})$/
const DATA_QUERY_RE = new RegExp(`^data:(Q-[0-9]{4})#([0-9a-f]{${DATA_HASH_HEX}})$`)
/** `v_<purpose>`: purpose follows the name rule of data-store/names.ts (`NAME_PATTERN`, at most 30 characters). */
const DATA_VIEW_RE = new RegExp(`^data:(v_[a-z][a-z0-9]*(?:_[a-z0-9]+)*)#([0-9a-f]{${DATA_HASH_HEX}})$`)
const DATA_PURPOSE_MAX = 30

/**
 * The record an F4 token names, or null when the token is not one of the four F4 shapes (then it is no target).
 * 1.3.7 G-V5 (G4-5): the one parser of the `data:` token grammar. `studio_data_check` (mcp-host/data/check.ts) reads
 * register citations with it too, so a citation the check accepts is one the done gate accepts (the store layer owns
 * the grammar; mcp-host may import the store, never the reverse).
 */
export function dataEvidenceRef(token: string): DataEvidenceRef | null {
  if (!token.startsWith("data:")) return null
  let m = DATA_IMPORT_RE.exec(token)
  if (m) return { kind: "import", id: m[1]! }
  m = DATA_UPSERT_RE.exec(token)
  if (m) return { kind: "upsert", id: m[1]! }
  m = DATA_QUERY_RE.exec(token)
  if (m) return { kind: "query", queryId: m[1]!, hash: m[2]! }
  m = DATA_VIEW_RE.exec(token)
  if (m && m[1]!.length - 2 <= DATA_PURPOSE_MAX) return { kind: "view", view: m[1]!, hash: m[2]! }
  return null
}

/**
 * Row markers in the row's `resources` list (CD-6, C86): the plan declares a row a collection (`collect`), analysis
 * (`analyse`) or S9 database check (`check`) row. A row without a marker is never judged by the G-14c/G-14d rules.
 */
export const PROJECT_DATABASE_MARKERS = {
  collect: "project-database:collect",
  analyse: "project-database:analyse",
  check: "project-database:check",
} as const
type ProjectDatabaseRole = keyof typeof PROJECT_DATABASE_MARKERS

/**
 * The markers a row carries. `resources` is the row's list, or its stored JSON text (`mission_row.resources`); an
 * entry counts only when it equals a marker after trimming (no prefix or substring match). Malformed input -> none.
 */
export function projectDatabaseRoles(resources: unknown): Set<ProjectDatabaseRole> {
  let list: unknown = resources
  if (typeof resources === "string") {
    try {
      list = JSON.parse(resources)
    } catch {
      return new Set()
    }
  }
  const out = new Set<ProjectDatabaseRole>()
  if (!Array.isArray(list)) return out
  for (const entry of list) {
    if (typeof entry !== "string") continue
    const v = entry.trim()
    for (const [role, marker] of Object.entries(PROJECT_DATABASE_MARKERS) as [ProjectDatabaseRole, string][]) if (v === marker) out.add(role)
  }
  return out
}

/** Same pattern as `output-gate.ts` ROW_DELIVERABLE_KEY. Kept local (SR-7 7-4): output-gate.ts imports this module, so importing it back would be a cycle. */
const DOC_KEY_RE = /^row-([1-9][0-9]{0,3}[a-z]?)-[a-z0-9]+(-[a-z0-9]+)*$/
/** 1.3.9 E-A (F2W): same pattern as `output-gate.ts` ROW_REPORT_KEY_RE (the work report docKey). Kept local for the same cycle reason. */
const ROW_REPORT_KEY_RE = /^row-([1-9][0-9]{0,3}[a-z]?)$/
const DOCUMENT_ID_RE = /^[a-z0-9]{25}$/
const NN_FOLDER_RE = /^\d\d_[a-z0-9_]+$/
/** Mission id pattern of the mission schema (`$defs/MissionId`). Kept local (SR-7 7-4): its store twin, validate.ts, pulls in Ajv. */
const MISSION_ID_RE = /^\d{4}-\d{2}-\d{2}[_-][a-z0-9][a-z0-9_-]{0,80}$/
/** @internal test seam */
export const REGISTER_FOLDER = "00_register"
/** @internal test seam (1.3.8 SR-7, row 94: the one value is deliverable-path.ts `MISSION_DELIVERABLES_FOLDER`) */
export const DELIVERABLES_FOLDER = MISSION_DELIVERABLES_FOLDER

const TOKEN_SPLIT = /[\s,;+`()]+/
/** Sentence punctuation that may trail a token in prose ("lihat 02_research/01_a.md."). */
const TRAILING_PUNCT = /[.:!?"']+$/
const LEADING_PUNCT = /^["']+/

/** The tokens the parser judges. */
export function outputTokens(output: string): string[] {
  return output
    .split(TOKEN_SPLIT)
    .map((t) => t.replace(LEADING_PUNCT, "").replace(TRAILING_PUNCT, ""))
    .filter((t) => t.length > 0)
}

/**
 * `<rest>` rules (F1, F1R, F1L): every segment plain (deliverable-path.ts `isPlainSegment`: no `.`, `..`, empty
 * segment, backslash or control character); a trailing `/` marks a folder. 1.3.8 SR-7 D-3 (row 94): a control
 * character now stops the path being a target here, as `..` does, instead of the gate refusing it later.
 */
function restOk(segments: readonly string[]): boolean {
  return segments.length > 0 && segments.every(isPlainSegment)
}

function splitPath(p: string): { segments: string[]; folder: boolean } {
  const folder = p.endsWith("/")
  const body = folder ? p.slice(0, -1) : p
  return { segments: body.split("/"), folder }
}

function trimSlashes(dir: string): string {
  return dir.replace(/\/+$/, "")
}

/**
 * Judge a project-relative path (`docs/...` or `deliverables/...`). Returns the target, or null when the path is not an
 * accepted form (including another mission's folder).
 */
function projectPathTarget(rel: string, raw: string, missionId: string): OutputTarget | null {
  if (rel.includes("\\")) return null
  const { segments, folder } = splitPath(rel)
  const kind = folder ? "folder" : "file"
  const [root, second, ...rest] = segments
  if (root === MISSION_DOCS_DIR) {
    if (second === REGISTER_FOLDER) {
      if (rest.length === 0 ? !folder : !restOk(rest)) return null
      return { form: "F1R", kind, raw, path: segments.join("/") }
    }
    if (second !== missionId) return null // another mission's folder, or not a mission folder at all
    const [folderName, ...tail] = rest
    if (folderName === undefined || !NN_FOLDER_RE.test(folderName)) return null
    // `docs/<m>/NN_<name>/` alone names that folder; otherwise `<rest>` follows the rules.
    if (tail.length === 0 ? !folder : !restOk(tail)) return null
    const form: OutputForm = folderName === DELIVERABLES_FOLDER ? "F1L" : "F1"
    return { form, kind, raw, path: segments.join("/") }
  }
  if (root === PROJECT_DELIVERABLES_DIR) {
    if (second !== missionId) return null
    // Legacy copy folder: the bare `deliverables/<mission>/` names the folder; a name below it names a file or folder.
    if (rest.length === 0) return folder ? { form: "F1L", kind: "folder", raw, path: `deliverables/${missionId}` } : null
    if (!restOk(rest)) return null
    return { form: "F1L", kind, raw, path: segments.join("/") }
  }
  return null
}

function tokenTarget(token: string, missionId: string, rowId: string, projectDir: string | undefined): OutputTarget | null {
  const key = DOC_KEY_RE.exec(token)
  if (key) {
    const ownerRow = key[1]!
    return { form: ownerRow === rowId ? "F2" : "F3", kind: "document", raw: token, docKey: token, ownerRow }
  }
  // F2W: only this row's own report key; another row's `row-<R>` is not a target (prose naming a row must not pass).
  if (ROW_REPORT_KEY_RE.exec(token)?.[1] === rowId) return { form: "F2W", kind: "document", raw: token, docKey: token, ownerRow: rowId }
  if (DOCUMENT_ID_RE.test(token)) return { form: "F3", kind: "document", raw: token, documentId: token }
  const data = dataEvidenceRef(token)
  if (data) return { form: "F4", kind: "data", raw: token, data }

  if (token.startsWith("/")) {
    // Absolute: accepted only under the given project dir (never on its own, the store cannot judge it otherwise).
    if (!projectDir) return null
    const base = trimSlashes(projectDir)
    if (!base.startsWith("/") || !token.startsWith(base + "/")) return null
    return projectPathTarget(token.slice(base.length + 1), token, missionId)
  }
  if (token.startsWith("docs/") || token.startsWith("deliverables/")) return projectPathTarget(token, token, missionId)

  // Relative `NN_<name>/<rest>` -> `docs/<missionId>/NN_<name>/<rest>`.
  const slash = token.indexOf("/")
  if (slash > 0 && NN_FOLDER_RE.test(token.slice(0, slash))) {
    return projectPathTarget(`docs/${missionId}/${token}`, token, missionId)
  }
  return null
}

/**
 * Every accepted target named in a row output, in token order, duplicates removed (by raw token). An empty result
 * means the output is prose (PV-09; at done `OUTPUT_UNRESOLVED`). `projectDir` enables the absolute F1 / F1R form.
 */
export function parseRowOutput(output: string, missionId: string, rowId: string, projectDir?: string): OutputTarget[] {
  const out: OutputTarget[] = []
  const seen = new Set<string>()
  for (const token of outputTokens(output)) {
    if (seen.has(token)) continue
    const t = tokenTarget(token, missionId, rowId, projectDir)
    if (!t) continue
    seen.add(token)
    out.push(t)
  }
  return out
}

/**
 * Tokens that point into another mission's `docs/<id>/` or `deliverables/<id>/` folder (audit O5). Not targets; the
 * done gate and messages may cite them.
 * @internal test seam
 */
export function foreignMissionPaths(output: string, missionId: string): string[] {
  const out: string[] = []
  for (const token of outputTokens(output)) {
    const m = /^(?:\/.*\/)?(?:docs|deliverables)\/([^/]+)\//.exec(token)
    if (m && m[1] !== missionId && m[1] !== REGISTER_FOLDER && MISSION_ID_RE.test(m[1]!)) out.push(token)
  }
  return out
}
