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
 * - F3   a Studio document id (`^[a-z0-9]{25}$`) or another row's docKey `row-<R>-<name>`.
 * A path into another mission's docs or deliverables folder is never a target (O5 of the enterprise-mission audit).
 */

/** Forms of SB1 2.3 plus F1R (RC-16). */
export type OutputForm = "F1" | "F1R" | "F1L" | "F2" | "F3"

export interface OutputTarget {
  form: OutputForm
  /** `file` / `folder` for paths (folder when the token ends with `/`); `document` for F2 / F3. */
  kind: "file" | "folder" | "document"
  /** The token as written in the output. */
  raw: string
  /** Paths: relative to `project_dir`, always `docs/...` or `deliverables/...`, `/`-separated, no trailing `/`. */
  path?: string
  /** F2 and docKey F3: the docKey; `ownerRow` is the row id inside it. */
  docKey?: string
  ownerRow?: string
  /** F3 by id. */
  documentId?: string
}

/** Same pattern as `output-gate.ts` ROW_DELIVERABLE_KEY (kept local so this module stays dependency-free). */
const DOC_KEY_RE = /^row-([1-9][0-9]{0,3}[a-z]?)-[a-z0-9]+(-[a-z0-9]+)*$/
const DOCUMENT_ID_RE = /^[a-z0-9]{25}$/
const NN_FOLDER_RE = /^\d\d_[a-z0-9_]+$/
/** Mission id pattern of the mission schema (`$defs/MissionId`). */
const MISSION_ID_RE = /^\d{4}-\d{2}-\d{2}[_-][a-z0-9][a-z0-9_-]{0,80}$/
export const REGISTER_FOLDER = "00_register"
export const DELIVERABLES_FOLDER = "11_deliverables"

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

/** `<rest>` rules (F1, F1R, F1L): no `..`, no empty segment, no backslash; a trailing `/` marks a folder. */
function restOk(segments: readonly string[]): boolean {
  if (segments.length === 0) return false
  return segments.every((s) => s.length > 0 && s !== ".." && s !== "." && !s.includes("\\"))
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
  if (root === "docs") {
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
  if (root === "deliverables") {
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
  if (DOCUMENT_ID_RE.test(token)) return { form: "F3", kind: "document", raw: token, documentId: token }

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
 */
export function foreignMissionPaths(output: string, missionId: string): string[] {
  const out: string[] = []
  for (const token of outputTokens(output)) {
    const m = /^(?:\/.*\/)?(?:docs|deliverables)\/([^/]+)\//.exec(token)
    if (m && m[1] !== missionId && m[1] !== REGISTER_FOLDER && MISSION_ID_RE.test(m[1]!)) out.push(token)
  }
  return out
}
