/**
 * Swarm 1.3.3 row 147 (senior review S9, security review M1): the ONE deliverable path rule.
 *
 * Before this module the rule lived in three places with three strictnesses (the copier `mcp-host/verify/project-copy.ts`,
 * the gate `deliverable-gate.ts`, the panel `mcp-host/mission/deliverables.ts`); the gate passed a hand-made symbolic
 * link at `deliverables/` or `deliverables/<mission>/`. The store may not import mcp-host, so the rule sits here and
 * mcp-host imports it.
 *
 * - Folder (1.3.7 row 30, B9, spec D 3.1): `<mission.project_dir>/docs/<mission id>/11_deliverables/<name>`. The 1.3.6
 *   folder `<project>/deliverables/<mission id>/` (register section 5) stays valid wherever a stored path is read; new
 *   copies never go there.
 * - File name: `<doc number with / as -> Rev <letter>.<NNN>.<ext>` (1.3.5 RV-2, register section 14.1; before 1.3.5
 *   `Rev<letter> rev<N>`, and that form is still built for a stored letter outside `^[A-Z]{1,2}$`; copies made earlier
 *   keep their stored paths and stay valid). The copier also checks the name against the vendored DATUM name rule and
 *   refuses a document number for which the two would differ.
 * - Row `deliverables` JSON: one parser.
 * - Containment: a stored path is `docs/<mission id>/11_deliverables/<name...>` or the legacy
 *   `deliverables/<mission id>/<name...>`, of plain segments (no `.`, `..`, empty segment, backslash or control
 *   character), and every segment below the project folder is looked at with lstat: a symbolic link at any of them, or a parent that is not a folder, is refused.
 *   The project folder itself may be reached through a link (row 68 resolves it).
 * - M1: a mission's project folder is the calling session's folder or a folder inside it, judged on real paths (the
 *   deepest existing ancestor is resolved, so a link inside the session folder pointing out is outside).
 *
 * Reads only; synchronous; never throws for a file problem.
 */
import { lstatSync, realpathSync, type Stats } from "node:fs"
import path from "node:path"
import { formatRevisionLabel, isRevisionLetter } from "../../../vendor/src/lib/studio/contract/revision-label.ts"
import type { RowDeliverable } from "./types.ts"

/** Legacy, read only (before 1.3.7): register section 5's one folder per project for all missions. Never written again. */
export const PROJECT_DELIVERABLES_DIR = "deliverables"

/** 1.3.7 row 30 (B9): the first segment of a new deliverable path, the project's `docs/` folder. */
export const MISSION_DOCS_DIR = "docs"

/** 1.3.7 row 30 (B9): the mission's final-files folder, `docs/<mission>/11_deliverables/` (export/render.ts imports it). */
export const MISSION_DELIVERABLES_FOLDER = "11_deliverables"

/** C0 controls and DEL: never part of a stored or built deliverable path (security review 3.9, p14). */
const CONTROL_CHAR = /[\u0000-\u001f\u007f]/

/**
 * One plain path segment: not empty, not `.` or `..`, no `/`, no `\`, no control character.
 * 1.3.8 SR-7 (row 94): exported so output-gate.ts and output-target.ts judge segments with this one rule.
 */
export function isPlainSegment(s: unknown): s is string {
  return typeof s === "string" && s !== "" && s !== "." && s !== ".." && !s.includes("/") && !s.includes("\\") && !CONTROL_CHAR.test(s)
}

/**
 * 1.3.7 row 30 (security review 3.9, p13/p14): true when `name` can be the last segment of a new deliverable path
 * (one plain segment). The DATUM name comes from document metadata; a format or number that would smuggle a separator,
 * a `..` or a control character into it is refused here before any path is built.
 * @internal test seam
 */
export function isSafeDeliverableName(name: string): boolean {
  return isPlainSegment(name)
}

/**
 * Register section 14.1 (1.3.5 RV-2, U14, C53): `<doc number> Rev <letter>.<NNN>.<ext>` from stored document metadata
 * (`/` in the number -> `-`; NNN = the Studio revision number padded to 3 digits, full width above 999), e.g.
 * `012-GSP-KT-XI-2026 Rev D.256.pdf`. It is exactly the vendored `datumFileName("", number, letter, ext, revisionNo)`
 * (project-copy.ts checks that equality). A stored letter outside `^[A-Z]{1,2}$`, or a number outside 0..999999, keeps
 * the 1.3.4 form `<doc number> Rev<letter> rev<N>.<ext>`, so a stored value never makes this throw (the gate reads it).
 */
export function deliverableFileName(docNumber: string, docRev: string, revisionNo: number, format: string): string {
  const num = docNumber.trim().replace(/\//g, "-")
  const ext = format.toLowerCase()
  const inRange = Number.isInteger(revisionNo) && revisionNo >= 0 && revisionNo <= 999999
  if (inRange && isRevisionLetter(docRev)) return `${num} ${formatRevisionLabel(docRev, revisionNo)}.${ext}`
  return `${num} Rev${String(docRev ?? "").trim().replace(/^rev\s*/i, "")} rev${revisionNo}.${ext}`
}

/** Legacy form (before 1.3.7): `deliverables/<mission id>/<name>`. New copies use `missionDeliverableRelPath`. */
/** @internal test seam */
export function deliverableRelPath(mission: string, name: string): string {
  return `${PROJECT_DELIVERABLES_DIR}/${mission}/${name}`
}

/**
 * 1.3.7 row 30 (B9): the project-relative path every new copy is stored under, and every path the gate expects:
 * `docs/<mission id>/11_deliverables/<name>`. Throws when the mission id or the name is not one plain segment
 * (p13/p14), so an unsafe path is never built.
 */
export function missionDeliverableRelPath(mission: string, name: string): string {
  if (!isPlainSegment(mission)) throw new Error("the mission id is not one plain path segment")
  if (!isSafeDeliverableName(name)) throw new Error("the deliverable file name is not one plain path segment (no /, \\, .., or control character)")
  return `${MISSION_DOCS_DIR}/${mission}/${MISSION_DELIVERABLES_FOLDER}/${name}`
}

/**
 * 1.3.7 row 30 (B9): the one prefix test for a stored deliverable path of `mission` — true when `rel` starts with
 * `docs/<mission>/11_deliverables/` or the legacy `deliverables/<mission>/`. A prefix test only; containment is
 * `deliverablePath`'s job.
 */
export function isMissionDeliverablePath(mission: string, rel: string): boolean {
  if (typeof mission !== "string" || typeof rel !== "string") return false
  return rel.startsWith(`${MISSION_DOCS_DIR}/${mission}/${MISSION_DELIVERABLES_FOLDER}/`) || rel.startsWith(`${PROJECT_DELIVERABLES_DIR}/${mission}/`)
}

/** A row's stored `deliverables` JSON as items (anything unreadable, or an item without a path, is left out). */
export function parseRowDeliverables(raw: string | null | undefined): RowDeliverable[] {
  if (typeof raw !== "string") return []
  try {
    const v: unknown = JSON.parse(raw)
    return Array.isArray(v) ? v.filter((x): x is RowDeliverable => !!x && typeof x === "object" && typeof (x as RowDeliverable).path === "string") : []
  } catch {
    return []
  }
}

/**
 * Where a stored deliverable path is on disk.
 * - `ok: true, present: true`: a regular file, reached through real folders only.
 * - `ok: true, present: false`: inside the folder but not there (or a segment could not be read).
 * - `ok: false`: `outside` (not a plain `docs/<mission>/11_deliverables/...` or legacy `deliverables/<mission>/...`
 *   path), `link` (a symbolic link at `at`, a
 *   project-relative path) or `not-file` (a parent that is not a folder, or a final entry that is not a regular file;
 *   still inside the folder, so `abs` is given).
 */
type DeliverablePath = { ok: true; abs: string; present: boolean } | { ok: false; reason: "outside" | "link"; at?: string } | { ok: false; reason: "not-file"; at: string; abs: string }

export function deliverablePath(projectDir: string, mission: string, rel: string): DeliverablePath {
  const parts = rel.split("/")
  if (!path.isAbsolute(projectDir) || rel.includes("\\") || rel.includes("\u0000") || parts.length < 3) return { ok: false, reason: "outside" }
  // 1.3.7 row 30 (spec D 3.2): the new shape `docs/<m>/11_deliverables/<name...>` or the legacy `deliverables/<m>/<name...>`.
  const legacy = parts[0] === PROJECT_DELIVERABLES_DIR && parts[1] === mission && parts.length >= 3
  const current = parts[0] === MISSION_DOCS_DIR && parts[1] === mission && parts[2] === MISSION_DELIVERABLES_FOLDER && parts.length >= 4
  if ((!legacy && !current) || !parts.every(isPlainSegment)) return { ok: false, reason: "outside" }
  const abs = path.join(projectDir, ...parts)
  const w = walkProjectPath(projectDir, parts)
  if (w.kind === "absent") return { ok: true, abs, present: false }
  if (w.kind === "link") return { ok: false, reason: "link", at: w.at }
  if (w.kind === "not-dir") return { ok: false, reason: "not-file", at: w.at, abs }
  if (!w.st.isFile()) return { ok: false, reason: "not-file", at: parts.join("/"), abs }
  return { ok: true, abs, present: true }
}

/**
 * The result of `walkProjectPath`: `absent` (a segment is not there, or lstat failed on it), `link` (a symbolic link at
 * `at`), `not-dir` (a parent at `at` that is not a folder), or `entry` (the final entry's lstat, any type, and its path).
 * `at` is project-relative (`/`-joined segments).
 */
type ProjectPathWalk = { kind: "absent" } | { kind: "link"; at: string } | { kind: "not-dir"; at: string } | { kind: "entry"; st: Stats; abs: string }

/**
 * 1.3.8 SR-7 (row 94): the one lstat walk below a project folder. Every segment of `parts` is looked at with lstat, in
 * order; a symbolic link at any of them (the parents included) is never followed, and a parent that is not a folder
 * stops the walk. The caller checks `parts` first (`isPlainSegment`); an empty `parts` is `absent`. Never throws.
 * Used by `deliverablePath` and by output-gate.ts (`walk`).
 */
export function walkProjectPath(projectDir: string, parts: readonly string[]): ProjectPathWalk {
  for (const i of parts.keys()) {
    const abs = path.join(projectDir, ...parts.slice(0, i + 1))
    const st = lstatOf(abs)
    if (st === "error" || st === undefined) return { kind: "absent" }
    const at = parts.slice(0, i + 1).join("/")
    if (st.isSymbolicLink()) return { kind: "link", at }
    if (i === parts.length - 1) return { kind: "entry", st, abs }
    if (!st.isDirectory()) return { kind: "not-dir", at }
  }
  return { kind: "absent" }
}

/**
 * M1: null when `projectDir` is `root` or a folder inside it, on real paths; otherwise why not. A folder that does not
 * exist yet is judged by its deepest existing ancestor (resolved), so a link that leaves `root` is caught before the
 * folder is made. Both must be absolute disk paths.
 */
export function projectDirOutsideRoot(projectDir: string, root: string): string | null {
  if (typeof root !== "string" || !path.isAbsolute(root)) return "the calling session has no folder to hold a project folder"
  if (typeof projectDir !== "string" || !path.isAbsolute(projectDir) || projectDir.includes("\u0000")) return "the project folder is not an absolute path"
  const realRoot = realOf(path.resolve(root))
  const realProject = realOf(path.resolve(projectDir))
  if (realProject === realRoot || realProject.startsWith(realRoot.endsWith(path.sep) ? realRoot : realRoot + path.sep)) return null
  return `${projectDir} is not the session folder ${root} or a folder inside it`
}

/** The real path of `p`: its deepest existing ancestor resolved, the rest appended as written. */
function realOf(p: string): string {
  const rest: string[] = []
  for (let cur = p; ; cur = path.dirname(cur)) {
    try {
      return path.join(realpathSync(cur), ...rest.reverse())
    } catch {
      if (path.dirname(cur) === cur) return p
      rest.push(path.basename(cur))
    }
  }
}

function lstatOf(p: string): Stats | undefined | "error" {
  try {
    return lstatSync(p, { throwIfNoEntry: false })
  } catch {
    return "error"
  }
}
