/**
 * Swarm 1.3.7 group G row G-1a: where the project database lives (spec G 2.1; register rev 2 section 6 "Data file").
 *
 * Resolution: mission -> stored `project_dir` -> `nativeProjectDir` -> `PATH_OUTSIDE_ROOT` unless
 * `projectDirOutsideRoot(dir, fileRoot)` is null (the M1 rule of `exportBase`, mission-tools.ts). The path is computed
 * from stored data only; no tool argument takes part (R-G3).
 *
 * Folders `docs`, `docs/00_register`, `docs/00_register/data` are created one level at a time; each must be a real
 * folder, never a link, and its real path must equal the computed one (as `ensureChildDir`, project-copy.ts). The
 * project folder itself is never created here. Mission folders and `11_deliverables` are not touched.
 *
 * Codes: the store's existing `PATH_OUTSIDE_ROOT` (a link, or a path that leaves the session root) and
 * `PROJECT_UNWRITABLE` (missing project folder, a segment that is not a folder, mkdir failure). No new code.
 */
import { lstatSync, mkdirSync, realpathSync } from "node:fs"
import path from "node:path"
import { StoreError } from "../store/errors.ts"
import { projectDirOutsideRoot } from "../store/mission/deliverable-path.ts"
import { nativeProjectDir } from "../store/mission/mission-store.ts"

export const DATA_DIR_SEGMENTS = ["docs", "00_register", "data"] as const
export const DATA_FILE_NAME = "project.sqlite"
/** Register rev 2 section 6: `docs/00_register/data/project.sqlite` (+ `-wal`, `-shm`). */
export const DATA_FILE_REL = [...DATA_DIR_SEGMENTS, DATA_FILE_NAME].join("/")
/** Files SQLite opens beside the data file; each must be absent or a regular file, never a link (R-G3). */
export const DATA_SIDE_SUFFIXES = ["-wal", "-shm", "-journal"] as const

export interface DataPath {
  /** The real project folder (inside the session root). */
  projectDir: string
  /** `<projectDir>/docs/00_register/data` */
  dir: string
  /** `<dir>/project.sqlite`; the handle and queue key of the host. */
  file: string
}

function errnoOf(e: unknown): string {
  return (e as { code?: string } | null)?.code ?? "UNKNOWN"
}

/** The data path of a stored project dir; throws StoreError PATH_OUTSIDE_ROOT or PROJECT_UNWRITABLE. */
export function resolveDataPath(storedProjectDir: string, fileRoot: string, platform: NodeJS.Platform = process.platform): DataPath {
  const native = typeof storedProjectDir === "string" ? nativeProjectDir(storedProjectDir, platform) : storedProjectDir
  const outside = projectDirOutsideRoot(native, fileRoot)
  if (outside !== null) throw new StoreError("PATH_OUTSIDE_ROOT", `the project database is refused: ${outside}`, { projectDir: storedProjectDir, sessionFolder: fileRoot })
  let projectDir: string
  try {
    projectDir = realpathSync(native)
  } catch (e) {
    throw new StoreError("PROJECT_UNWRITABLE", `${errnoOf(e)}: the project folder does not exist`, { projectDir: storedProjectDir })
  }
  // Re-check on the real path: the folder now exists, so a link anywhere on it is resolved (M1 judged a prefix).
  if (projectDirOutsideRoot(projectDir, fileRoot) !== null) throw new StoreError("PATH_OUTSIDE_ROOT", "the project folder resolves outside the session folder", { projectDir: storedProjectDir, sessionFolder: fileRoot })
  const dir = path.join(projectDir, ...DATA_DIR_SEGMENTS)
  return { projectDir, dir, file: path.join(dir, DATA_FILE_NAME) }
}

export interface MissionPathDeps {
  projectDirOf(mission: string): string | null | undefined
  fileRoot: string
}

export function dataPathForMission(mission: string, deps: MissionPathDeps): DataPath {
  const dir = deps.projectDirOf(mission)
  if (typeof dir !== "string") throw new StoreError("MISSION_NOT_FOUND", "unknown mission", { mission })
  return resolveDataPath(dir, deps.fileRoot)
}

/**
 * One segment below `parent`: absent -> created (when `create`), then it must be a real folder whose real path is
 * `parent/child`. Returns null when absent and not created.
 */
function childDir(parent: string, child: string, create: boolean): string | null {
  const dir = path.join(parent, child)
  if (create) {
    try {
      mkdirSync(dir)
    } catch (e) {
      if (errnoOf(e) !== "EEXIST") throw new StoreError("PROJECT_UNWRITABLE", `${errnoOf(e)}: cannot create the folder ${child}`, { folder: dir })
    }
  }
  const st = lstatSync(dir, { throwIfNoEntry: false })
  if (!st) {
    if (create) throw new StoreError("PROJECT_UNWRITABLE", `the folder ${child} could not be created`, { folder: dir })
    return null
  }
  if (st.isSymbolicLink()) throw new StoreError("PATH_OUTSIDE_ROOT", `${child} is a symbolic link; the project database is only kept in real folders of the project`, { folder: dir })
  if (!st.isDirectory()) throw new StoreError("PROJECT_UNWRITABLE", `${child} exists and is not a folder`, { folder: dir })
  if (realpathSync(dir) !== dir) throw new StoreError("PATH_OUTSIDE_ROOT", `${child} does not resolve inside the project folder`, { folder: dir })
  return dir
}

/** Create `docs/00_register/data` one level at a time (real folders only) and return it. */
export function ensureDataDir(p: DataPath): string {
  let cur = p.projectDir
  for (const seg of DATA_DIR_SEGMENTS) cur = childDir(cur, seg, true)!
  if (cur !== p.dir) throw new StoreError("PATH_OUTSIDE_ROOT", "the data folder does not resolve to its computed path", { folder: cur })
  return cur
}

/** The same checks without creating anything: true when `docs/00_register/data` exists as real folders. */
export function dataDirPresent(p: DataPath): boolean {
  let cur: string | null = p.projectDir
  for (const seg of DATA_DIR_SEGMENTS) {
    cur = childDir(cur, seg, false)
    if (cur === null) return false
  }
  return true
}
