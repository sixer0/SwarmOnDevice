export * as Rehome from "./rehome"

// Re-home primitive (1.2.8 F-PROJ, 01d §6, N8-132): moves one mission folder `docs/<missionId>` from the Default
// Project root R into a one-level group folder G (or back, as a compensation), moves the mission's memory notes to the
// store of G (Memory.storeKey), and re-points the mission's sessions. Every step is written to a journal before it
// runs; a failure undoes the done steps in reverse, and every undo re-checks that it overwrites nothing and follows no
// symlink (SR8-18 c). The HTTP route, the desktop nonce and PERSON_ONLY_ROUTES are row 44b; this module trusts nothing
// from its caller beyond the values in `Input`.
// 1.3.7 row G-P1 (U14 item 2, U15 PD-2, C86 CD-4/CD-5; delta placement P-1..P-8, threat R-G13): a forward move also
// copies R/docs/00_register/ to G/docs/00_register/ in the step `register` (origin kept, `carry.json` written last); a
// group with its own register, or an origin holding a link, a special file or too much, keeps the move and skips the
// copy with a finding (port `finding`); the data file is copied only under the quiet-file proof (P-4).

import { createHash, randomBytes } from "node:crypto"
import { constants as fsConstants } from "node:fs"
import fs from "node:fs/promises"
import path from "node:path"
import { Global } from "@opencode-ai/core/global"
import { Flock } from "@opencode-ai/core/util/flock"
import { Project } from "@opencode-ai/schema/project"
import { ProjectMemory } from "@opencode-ai/schema/project-memory"
import { Memory } from "@/memory/memory"
import { REGISTER_FILE_READ_MAX_BYTES, RegisterPathCheck, rewriteRegisterBytes, type RegisterTextKind } from "./register-paths"

/** One folder level, at most 60 characters, no leading dot, no slash (N8-150); see `groupNameOk` for the rest. */
export const GROUP_NAME_PATTERN = /^[^./\\][^/\\]{0,59}$/
/** Child folders of R that are never a group (N8-445), compared case-insensitively (APFS default). */
export const RESERVED_GROUP_NAMES = ["docs"] as const

/** Register G P-2: a register with more files or bytes than these is not carried (`too_large`). */
export const CARRY_MAX_FILES = 2000
export const CARRY_MAX_BYTES = 2 * 1024 * 1024 * 1024
/** Register G P-4: attempts of the quiet-file proof of the data file, and the wait between them. */
export const CARRY_QUIET_ATTEMPTS = 3
export const CARRY_QUIET_WAIT_MS = 250

const REGISTER_DIR = "00_register"
const CARRY_RECORD = "carry.json"
const DATA_FILE = "data/project.sqlite"
/** Never copied (P-3): the live WAL side files, the origin's own pre-revert backups, and an origin's own carry record. */
const CARRY_EXCLUDED = new Set([`${DATA_FILE}-wal`, `${DATA_FILE}-shm`, `${DATA_FILE}-journal`, "data/backups", CARRY_RECORD])

/** `project.rehomed` (N8-131, R20-C28), published after a completed move (row 44b; the app follows it in row 44c). */
export const Event = { Rehomed: Project.Event.Rehomed }

export type GroupKind = "product" | "institution" | "theme"
const KINDS: readonly string[] = ["product", "institution", "theme"]

export type Code =
  | "REHOME_SOURCE_MISSING"
  | "REHOME_TARGET_EXISTS"
  | "REHOME_OUTSIDE_ROOT"
  | "REHOME_SYMLINK"
  | "REHOME_APPROVAL_MISSING"
  | "REHOME_BUSY"
  | "REHOME_ROLLED_BACK"
  | "REHOME_SESSION_ACTIVE"
  | "REHOME_ROLLBACK_FAILED"
  // 1.2.8 row 68f: no Default Project is known to this server (68f), and a folder the move needs is no longer on disk
  // (68g; `detail` names it relative to the Default Project, or by its last segment outside it).
  | "REHOME_ROOT_UNKNOWN"
  | "REHOME_FOLDER_MISSING"

type StepName = "backup" | "group" | "marker" | "docs" | "folder" | "register" | "memory" | "sessions"

/** Register G 12: what happened to R/docs/00_register; `none` is never sent (the reply field is then absent). */
export type RegisterResult = "carried" | "skipped" | "none"
export type RegisterReason = "target_exists" | "same_origin" | "link" | "special_file" | "too_large"
/** P-8: the finding the route records through `studio_mission_record_finding`; it picks the rows. */
export type CarryFinding = { id: string; title: string; evidence: string; status: "open" | "fixed" }

export interface Input {
  missionId: string
  from: string
  to: string
  sessions: readonly string[]
  approvalRef: string
  /**
   * 1.2.8 row 68b: the mission holding the answered request `approvalRef` (the tidy mission of a tidy list, the mission
   * itself for a placement). Request ids are per mission (D-1 in many missions), so the approval is this pair.
   */
  approvalMission?: string
  dryRun?: boolean
  compensates?: string
  groupKind?: GroupKind
}

/** `renamed` (row 44g, R-02): old id -> new id of moved notes whose id the target store already used; only when any. */
export type Moved = {
  folder: boolean
  notes: number
  sessions: number
  renamed?: Record<string, string>
  register?: RegisterResult
  registerReason?: RegisterReason
}
export type Planned = {
  folder: boolean
  notes: number
  sessions: number
  createsGroup: boolean
  register?: RegisterResult
  registerReason?: RegisterReason
}
type Refused = { refused: Code; detail?: string; step?: StepName; journal?: string }
export type Result = { journalId: string; moved: Moved; replayed?: boolean } | { planned: Planned } | Refused

type JournalState = "running" | "complete" | "rolled_back" | "rollback_failed"
type JournalStep = { name: StepName; status: "planned" | "done" | "undone"; data: Record<string, unknown> }
/** @internal test seam */
export interface Journal {
  version: 1
  journalId: string
  missionId: string
  from: string
  to: string
  approvalRef: string
  /** Row 68b: see Input.approvalMission; absent in journals of callers that did not name it. */
  approvalMission?: string
  compensates?: string
  state: JournalState
  steps: JournalStep[]
  /** Resolved at the start so recovery after a crash needs no server state. */
  root: string
  stores: { from: string; to: string }
  sessions: string[]
  moved?: Moved
  failedStep?: StepName
  warnings?: string[]
  /** G-P1: the carry findings this move recorded, so a compensation can mark them fixed. */
  findings?: CarryFinding[]
}

/** What the primitive needs from the running server; the route (row 44b) supplies the real ones, tests fake them. */
export interface Ports {
  /**
   * `SWARM_DEFAULT_PROJECT_DIR` (N8-443): this launch's Default Project path, whether or not the folder exists yet
   * (row 68f: onboarding may create it after the server started). Looked at on every call: absent -> refuses
   * REHOME_ROOT_UNKNOWN; the folder not there (yet) -> REHOME_FOLDER_MISSING.
   */
  root: string | undefined
  /** `Global.Path.data` unless given: journals go to `<data>/rehome`, stores are `<data>/memory/<key>.json`. */
  dataDir?: string
  session(id: string): Promise<{ directory: string; projectID: string; busy: boolean } | undefined>
  /** `Project.resolve(directory).id`: decides the memory store key and the MoveSession precondition. */
  projectId(directory: string): Promise<string>
  moveSession(id: string, directory: string): Promise<void>
  /**
   * Start folders of open terminals (OP20-8: the server records a pty's spawn cwd, `Pty.Info.cwd`, not where its shell
   * moved to later), so the terminal check covers terminals opened inside the mission folder only.
   */
  terminals?(): Promise<readonly string[]>
  /** `project.rehomed` (N8-131) with `{ missionId, from, to, sessions, journalId }`. */
  publish?(event: { missionId: string; from: string; to: string; sessions: string[]; journalId: string }): Promise<void>
  /** Vault mirror refresh of one store (OBS-b); derived data, a failure is a journal warning only. */
  refreshMirror?(storeKey: string): Promise<void>
  /**
   * 1.2.9 row 54 (C06, N9-067): the request `ref` of `mission` as the built-in DATUM Studio holds it (the route reads it
   * through `studio_mission_get`). Asked before a real move only; absent means the answer cannot be checked.
   */
  decision?(mission: string, ref: string): Promise<DecisionRead>
  /**
   * 1.3.7 row G-P1 (P-8): records `finding` in `mission` through the built-in DATUM Studio. Asked after a completed move
   * only; a rejection (its `code`, if any) becomes the journal warning `register finding: not recorded (<code>)`.
   */
  finding?(mission: string, finding: CarryFinding): Promise<void>
}

/**
 * 1.2.9 row 54 (C06, N9-068): what the decision port read. `unchecked`: not the built-in server, not connected, timed
 * out or unreadable. `open`: the request is absent, open or withdrawn. `answered`: the answer and what binds it to a move
 * (`group` of the chosen option for a placement, the request's `proposal` for a tidy list; `run` validates both).
 */
export type DecisionRead =
  | { unchecked: true }
  | { status: "open" }
  | {
      status: "answered"
      topic: string | undefined
      option: string
      by: string
      attested: boolean
      group: string | undefined
      proposal: unknown
    }

/** Test layer only (01d §6.3): never an environment variable or a request field. */
export interface Options {
  faultAt?: StepName
}

const APPROVAL_REF = /^D-[0-9]{1,4}$/
const MISSION_ID = new RegExp(Memory.MISSION_ID_PATTERN)

class Refusal extends Error {
  constructor(
    readonly code: Code,
    readonly detail?: string,
  ) {
    super(`${code}${detail ? `: ${detail}` : ""}`)
  }
}

const dataDir = (ports: Ports) => ports.dataDir ?? Global.Path.data
const journalDir = (ports: Ports) => path.join(dataDir(ports), "rehome")
const storeFile = (ports: Ports, key: string) => path.join(dataDir(ports), "memory", `${key}.json`)

// ---------------------------------------------------------------------------------------------------------------
// Group recognition (01d §2.1, SR8-17, R20-C35)

/** §2.1 rule 3 plus SR8-17: no format, line or paragraph separator characters, no edge white space, no trailing dot. */
export function groupNameOk(name: string) {
  if (!GROUP_NAME_PATTERN.test(name)) return false
  if (name.normalize("NFC") !== name) return false
  if (/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name)) return false
  if (name.trim() !== name || name.endsWith(".")) return false
  return !RESERVED_GROUP_NAMES.some((reserved) => reserved === name.toLowerCase())
}

async function lstatOrUndefined(target: string) {
  return fs.lstat(target).catch(() => undefined)
}

async function readMarker(folder: string): Promise<GroupKind | undefined> {
  const file = path.join(folder, ".swarm", "group.json")
  const dotSwarm = await lstatOrUndefined(path.join(folder, ".swarm"))
  if (!dotSwarm?.isDirectory()) return undefined
  const stat = await lstatOrUndefined(file)
  if (!stat?.isFile()) return undefined
  const parsed = await fs
    .readFile(file, "utf8")
    .then((text) => JSON.parse(text) as unknown)
    .catch(() => undefined)
  if (!parsed || typeof parsed !== "object") return undefined
  const marker = parsed as Record<string, unknown>
  if (marker.version !== 1 || marker.name !== path.basename(folder) || typeof marker.created !== "number") return undefined
  return typeof marker.kind === "string" && KINDS.includes(marker.kind) ? (marker.kind as GroupKind) : undefined
}

/** A marked one-level group of `realRoot` (§2.1 rules 1-4). */
async function isGroup(realRoot: string, folder: string) {
  const stat = await lstatOrUndefined(folder)
  if (!stat?.isDirectory()) return undefined
  if (!groupNameOk(path.basename(folder))) return undefined
  const real = await fs.realpath(folder).catch(() => undefined)
  if (!real || path.dirname(real) !== realRoot) return undefined
  return readMarker(folder)
}

// ---------------------------------------------------------------------------------------------------------------
// Journal (N8-133): temp file + fsync + rename, 0600 in a 0700 folder, written before and after every step.

async function writeJournal(ports: Ports, journal: Journal) {
  const dir = journalDir(ports)
  await fs.mkdir(dir, { recursive: true, mode: 0o700 })
  const target = path.join(dir, `${journal.journalId}.json`)
  await writeSynced(`${target}.${process.pid}.tmp`, target, JSON.stringify(journal, null, 2) + "\n")
}

/** Temp file (0600) + fsync + rename: the one durable writer for the journal and the memory stores (R-10, row 44g). */
async function writeSynced(temporary: string, target: string, body: string | Uint8Array) {
  // S-16 (row 44h): exclusive create (O_EXCL) under a random suffix, so a pre-placed file or symlink is never opened.
  let handle: Awaited<ReturnType<typeof fs.open>> | undefined
  let name = temporary
  for (let attempt = 0; !handle; attempt++) {
    name = `${temporary}.${randomBytes(6).toString("hex")}`
    handle = await fs.open(name, "wx", 0o600).catch((error: NodeJS.ErrnoException) => {
      if (error.code === "EEXIST" && attempt < 16) return undefined
      throw error
    })
  }
  try {
    await handle.chmod(0o600)
    await handle.writeFile(body)
    await handle.sync()
  } finally {
    await handle.close()
  }
  try {
    await fs.rename(name, target)
  } catch (error) {
    await fs.rm(name, { force: true }).catch(() => undefined)
    throw error
  }
}

async function readJournals(ports: Ports): Promise<{ file: string; journal: Journal }[]> {
  const dir = journalDir(ports)
  const names = await fs.readdir(dir).catch(() => [] as string[])
  const out: { file: string; journal: Journal }[] = []
  for (const name of names.filter((n) => /^rh-\d+-[0-9a-f]{8}\.json$/.test(n)).toSorted()) {
    const file = path.join(dir, name)
    const journal = await fs
      .readFile(file, "utf8")
      .then((text) => JSON.parse(text) as Journal)
      .catch(() => undefined)
    if (journal && journal.version === 1 && typeof journal.journalId === "string") out.push({ file, journal })
  }
  return out
}

const journalPath = (ports: Ports, journalId: string) => path.join(journalDir(ports), `${journalId}.json`)

// ---------------------------------------------------------------------------------------------------------------
// Memory stores, read and written as raw JSON so every note keeps its exact fields (ids, refs, flags).

type RawStore = { version?: number; enabled?: boolean; items: Record<string, unknown>[]; [key: string]: unknown }

async function readRaw(file: string): Promise<RawStore | undefined> {
  const text = await fs.readFile(file, "utf8").catch(() => undefined)
  if (text === undefined) return undefined
  const parsed = JSON.parse(text) as RawStore
  if (!parsed || !Array.isArray(parsed.items)) throw new Error(`memory store unreadable: ${path.basename(file)}`)
  return parsed
}

async function writeRaw(file: string, store: RawStore) {
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  await writeSynced(`${file}.${process.pid}.rehome.tmp`, file, JSON.stringify(store, null, 2) + "\n")
}

const isInside = (child: string, parent: string) => child === parent || child.startsWith(parent + path.sep)

/** Selection of §6.3 step 6: a note of the mission's sessions, its index entry, or one that refers into its folder. */
function selected(item: Record<string, unknown>, input: { missionId: string; sessions: Set<string>; from: string }) {
  if (typeof item.sessionID === "string" && input.sessions.has(item.sessionID)) return true
  if (item.kind === "index" && item.missionId === input.missionId) return true
  const refs = Array.isArray(item.refs) ? (item.refs as Record<string, unknown>[]) : []
  return refs.some((ref) => typeof ref.path === "string" && refInFolder(ref.path, input.from, input.missionId))
}

function refInFolder(ref: string, from: string, missionId: string) {
  const folder = path.join("docs", missionId)
  if (path.isAbsolute(ref)) return isInside(path.normalize(ref), path.join(from, folder))
  return isInside(path.normalize(ref), folder)
}

/** Refs inside the moved folder keep their relative path; other relative refs become absolute under `from` (F4). */
function rewriteRefs(item: Record<string, unknown>, from: string, missionId: string) {
  if (!Array.isArray(item.refs)) return item
  const refs = (item.refs as Record<string, unknown>[]).map((ref) => {
    if (typeof ref.path !== "string" || path.isAbsolute(ref.path) || refInFolder(ref.path, from, missionId)) return ref
    return { ...ref, path: path.join(from, ref.path) }
  })
  return { ...item, refs }
}

const liveIndex = (item: Record<string, unknown>) =>
  item.rolledInto === undefined && (item.kind === "index" || item.kind === "index_rollup")

// ---------------------------------------------------------------------------------------------------------------
// Preflight (§6.2, SR8-18 a)

type Plan = {
  root: string
  from: string
  to: string
  source: string
  target: string
  folder: boolean
  createsGroup: boolean
  needsMarker: boolean
  needsDocs: boolean
  groupKind?: GroupKind
  stores: { from: string; to: string }
  sessions: string[]
  notes: number
  register: RegisterPlan
}

/** G-P1 (P-2, P-3): `files` and `dirs` are relative to R/docs/00_register, parents before children. */
type RegisterPlan = {
  mode: "carry" | "skip" | "none"
  reason?: RegisterReason
  files: { path: string; bytes: number }[]
  dirs: string[]
  bytes: number
}

async function realRoot(ports: Ports) {
  const value = ports.root
  if (!value || !path.isAbsolute(value)) throw new Refusal("REHOME_ROOT_UNKNOWN", "no Default Project root")
  const given = path.resolve(value)
  // Row 68h (S-21): the Default Project itself must be a real folder, looked at without following links when the person
  // acts. A link planted there (also a dangling one that a later folder fills) would otherwise become the root and send
  // an approved move outside Documents. The detail is the last segment only.
  if ((await lstatOrUndefined(given))?.isSymbolicLink()) throw new Refusal("REHOME_SYMLINK", path.basename(given))
  // 1.2.9 row 58 (AC-C10a, C7(d)): its parent too (`~/Documents` linked elsewhere, also a dangling link), one level up
  // only: macOS /var and /tmp and a linked home folder sit further up and must keep working. The detail names no path.
  const parentDir = path.dirname(given)
  const parentDetail = path.basename(parentDir) === "Documents" ? "Documents" : "parent folder"
  if ((await lstatOrUndefined(parentDir))?.isSymbolicLink()) throw new Refusal("REHOME_SYMLINK", parentDetail)
  const real = await fs.realpath(given).catch(() => undefined)
  // Row 68f: the first launch's onboarding creates the folder after the server started; until then it is missing.
  if (!real) throw new Refusal("REHOME_FOLDER_MISSING", path.basename(value))
  const stat = await lstatOrUndefined(real)
  if (!stat?.isDirectory()) throw new Refusal("REHOME_OUTSIDE_ROOT", "no Default Project root")
  // Row 68h: and it resolves inside its own parent (a link swapped in between the two looks above resolves elsewhere).
  const parent = await fs.realpath(path.dirname(given)).catch(() => undefined)
  if (!parent || real !== path.join(parent, path.basename(given))) throw new Refusal("REHOME_SYMLINK", path.basename(given))
  // Row 58: and the parent resolves inside its own parent (a parent swapped for a link after the lstat above).
  const grandparent = await fs.realpath(path.dirname(parentDir)).catch(() => undefined)
  if (!grandparent || parent !== path.join(grandparent, path.basename(parentDir)))
    throw new Refusal("REHOME_SYMLINK", parentDetail)
  return { real, given }
}

/** Row 68h (S-21): a root of the move (`from`, a group) given as a symlink is refused by its last segment only. */
async function notLinked(folder: string) {
  // 1.2.9 row 58b (AC-C11, S-31): `lstat` of "Alias/" follows the link, so look at the resolved path; it drops a
  // trailing separator, and the check and the detail then name the same string.
  const resolved = path.resolve(folder)
  if ((await lstatOrUndefined(resolved))?.isSymbolicLink()) throw new Refusal("REHOME_SYMLINK", path.basename(resolved))
}

/** Row 68g: a folder named for the person without its absolute part: relative to R inside it, else its last segment. */
function shownFolder(folder: string, root: { real: string; given: string }) {
  const resolved = path.resolve(folder)
  for (const base of [root.given, root.real])
    if (resolved !== base && isInside(resolved, base)) return path.relative(base, resolved)
  return path.basename(resolved)
}

/** One child level of R, lexically and after realpath of the parent; `to === R` and `R/docs` never. */
async function childOfRoot(target: string, root: { real: string; given: string }) {
  if (!path.isAbsolute(target) || path.normalize(target) !== target || target.endsWith(path.sep))
    throw new Refusal("REHOME_OUTSIDE_ROOT", "not a normalised absolute path")
  if (target.split(path.sep).some((part) => part === ".." || part === "."))
    throw new Refusal("REHOME_OUTSIDE_ROOT", "dot segment")
  const parent = path.dirname(target)
  if (parent !== root.real && parent !== root.given) throw new Refusal("REHOME_OUTSIDE_ROOT", "not one level below R")
  if ((await fs.realpath(parent).catch(() => undefined)) !== root.real)
    throw new Refusal("REHOME_OUTSIDE_ROOT", "parent is not R")
  if (!groupNameOk(path.basename(target))) throw new Refusal("REHOME_OUTSIDE_ROOT", "group name")
}

/** No symlink anywhere inside the mission folder that points outside it (links inside are moved as links). */
async function linksStayInside(folder: string): Promise<boolean> {
  const real = await fs.realpath(folder)
  const walk = async (dir: string): Promise<boolean> => {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isSymbolicLink()) {
        const link = await fs.readlink(full)
        const resolved = path.resolve(path.dirname(full), link)
        if (!isInside(resolved, folder)) return false
        const pointed = await fs.realpath(full).catch(() => resolved)
        if (!isInside(pointed, real) && !isInside(pointed, folder)) return false
        continue
      }
      if (entry.isDirectory() && !(await walk(full))) return false
    }
    return true
  }
  return walk(folder)
}

async function preflight(ports: Ports, input: Input): Promise<Plan> {
  const root = await realRoot(ports)
  const compensating = input.compensates !== undefined
  let original: Journal | undefined

  // Direction: root -> group, or (compensation, §7.4) the group -> root reverse of a completed move.
  if (!path.isAbsolute(input.from)) throw new Refusal("REHOME_OUTSIDE_ROOT", "from")
  await notLinked(input.from)
  const fromReal = await fs.realpath(input.from).catch(() => undefined)
  if (!fromReal) throw new Refusal("REHOME_SOURCE_MISSING", "from")
  if (compensating) {
    await childOfRoot(input.from, root)
    if (!(await isGroup(root.real, input.from))) throw new Refusal("REHOME_OUTSIDE_ROOT", "from is not a group")
    if (input.to !== root.real && input.to !== root.given) throw new Refusal("REHOME_OUTSIDE_ROOT", "to is not R")
    original = (await readJournals(ports)).find((j) => j.journal.journalId === input.compensates)?.journal
    if (!original || original.state !== "complete" || original.to !== input.from || original.from !== input.to)
      throw new Refusal("REHOME_APPROVAL_MISSING", "compensates")
  } else {
    if (fromReal !== root.real) throw new Refusal("REHOME_OUTSIDE_ROOT", "from is not R")
    await childOfRoot(input.to, root)
  }

  const from = input.from
  const to = input.to
  const toStat = await lstatOrUndefined(to)
  if (toStat?.isSymbolicLink() || (toStat && !toStat.isDirectory())) throw new Refusal("REHOME_SYMLINK", "to")
  let createsGroup = false
  let needsMarker = false
  if (!compensating) {
    if (toStat) {
      // SR8-18(a): `join` names a marked group; an existing unmarked folder is never adopted (R20-C29).
      if (!(await isGroup(root.real, to))) throw new Refusal("REHOME_TARGET_EXISTS", "unmarked folder")
    } else {
      if (!input.groupKind || !KINDS.includes(input.groupKind))
        throw new Refusal("REHOME_APPROVAL_MISSING", "groupKind")
      createsGroup = true
      needsMarker = true
    }
  }

  const fromDocs = path.join(from, "docs")
  const source = path.join(fromDocs, input.missionId)
  const toDocs = path.join(to, "docs")
  const target = path.join(toDocs, input.missionId)
  const fromDocsStat = await lstatOrUndefined(fromDocs)
  if (fromDocsStat?.isSymbolicLink()) throw new Refusal("REHOME_SYMLINK", "from/docs")
  const sourceStat = await lstatOrUndefined(source)
  if (sourceStat?.isSymbolicLink() || (sourceStat && !sourceStat.isDirectory()))
    throw new Refusal("REHOME_SYMLINK", "mission folder")
  if (sourceStat && !(await linksStayInside(source))) throw new Refusal("REHOME_SYMLINK", "link out of the mission folder")
  const toDocsStat = toStat ? await lstatOrUndefined(toDocs) : undefined
  if (toDocsStat?.isSymbolicLink() || (toDocsStat && !toDocsStat.isDirectory()))
    throw new Refusal("REHOME_SYMLINK", "to/docs")
  if (toStat && (await lstatOrUndefined(target))) throw new Refusal("REHOME_TARGET_EXISTS", "to/docs/<missionId>")
  // G-P1: decided here, before sessions and terminals are read; the step checks again (N-4).
  const register = compensating
    ? NO_REGISTER
    : await planRegister(input, fromDocs, toDocsStat ? path.join(toDocs, REGISTER_DIR) : undefined)
  if (sourceStat) {
    const device = (await fs.stat(fromDocs)).dev
    const targetDevice = (await fs.stat(toStat ? to : root.real)).dev
    if (device !== targetDevice) throw new Refusal("REHOME_OUTSIDE_ROOT", "other volume")
  }

  // Sessions: present, idle, at `from`; no terminal started inside the mission folder; same project as `to` (F8).
  // 1.2.8 row 51c (LP-4): one session may run several missions. When a move of the SAME approval (one tidy list) already
  // took such a shared session from this root into a group, it stays there: the later moves of that approval leave it
  // out instead of refusing. Every other session that is not at `from` still refuses, and a busy one always refuses.
  // A compensation (§7.4) moves back only the sessions its original move moved.
  // 1.2.8 row 68b (row 68 FAIL 24b): "the same approval" is the request AND the mission holding it. Request ids are per
  // mission, so two tidy missions both ask D-1; comparing the id alone let tidy B treat a session tidy A had moved away
  // as its own and move the mission without it. A caller that does not name the holding mission never matches.
  const toProject = await ports.projectId(toStat ? to : root.real)
  let completed: Journal[] | undefined
  const movedByThisApproval = async (id: string, directory: string) => {
    completed ??= (await readJournals(ports)).map((j) => j.journal).filter((j) => j.state === "complete")
    const done = completed
    return done.some(
      (j) =>
        !j.compensates &&
        j.approvalRef === input.approvalRef &&
        input.approvalMission !== undefined &&
        j.approvalMission === input.approvalMission &&
        j.missionId !== input.missionId &&
        path.resolve(j.from) === path.resolve(from) &&
        path.resolve(j.to) === path.resolve(directory) &&
        j.sessions.includes(id) &&
        !done.some((back) => back.compensates === j.journalId),
    )
  }
  const moving: string[] = []
  for (const id of new Set(input.sessions)) {
    if (original && !original.sessions.includes(id)) continue
    const session = await ports.session(id)
    if (!session) throw new Refusal("REHOME_SESSION_ACTIVE", `session ${id} not found`)
    if (session.busy) throw new Refusal("REHOME_SESSION_ACTIVE", `session ${id} busy`)
    if (path.resolve(session.directory) !== path.resolve(from)) {
      if (!compensating && (await movedByThisApproval(id, session.directory))) continue
      // Row 68g: the session's folder was deleted or renamed while Swarm had it open.
      if (!(await lstatOrUndefined(session.directory)))
        throw new Refusal("REHOME_FOLDER_MISSING", shownFolder(session.directory, root))
      throw new Refusal("REHOME_SESSION_ACTIVE", `session ${id} lives in another folder`)
    }
    if (session.projectID !== toProject) throw new Refusal("REHOME_OUTSIDE_ROOT", "project boundary")
    moving.push(id)
  }
  if (sourceStat && ports.terminals) {
    const realSource = await fs.realpath(source)
    // 1.2.9 row 53 (C05): a port that cannot list the terminals fails closed with its path-free detail (N9-009),
    // returned as a refusal like the checks above; any other error still propagates as before.
    const cwds = await ports.terminals().catch((error: unknown) => {
      const failed = error as { code?: unknown; detail?: unknown } | undefined
      if (failed?.code !== "REHOME_SESSION_ACTIVE") throw error
      throw new Refusal("REHOME_SESSION_ACTIVE", typeof failed.detail === "string" ? failed.detail : undefined)
    })
    for (const cwd of cwds) {
      const resolved = await fs.realpath(cwd).catch(() => path.resolve(cwd))
      if (isInside(resolved, realSource) || isInside(path.resolve(cwd), source))
        throw new Refusal("REHOME_SESSION_ACTIVE", "terminal inside the mission folder")
    }
  }

  // Store keys. For a new group the folder does not exist yet: its project is R's (one level, same volume, no git).
  const fromProject = await ports.projectId(from)
  const stores = { from: Memory.storeKey(fromProject, from), to: Memory.storeKey(toProject, to) }
  const sessionSet = new Set(moving)
  const sourceStore = await readRaw(storeFile(ports, stores.from)).catch(() => undefined)
  const notes =
    stores.from === stores.to
      ? 0
      : (sourceStore?.items ?? []).filter((item) => selected(item, { missionId: input.missionId, sessions: sessionSet, from }))
          .length

  return {
    root: root.real,
    from,
    to,
    source,
    target,
    folder: !!sourceStat,
    createsGroup,
    needsMarker,
    needsDocs: !toDocsStat,
    groupKind: input.groupKind,
    stores,
    sessions: moving,
    notes,
    register,
  }
}

const NO_REGISTER: RegisterPlan = { mode: "none", files: [], dirs: [], bytes: 0 }
const skipRegister = (reason: RegisterReason): RegisterPlan => ({ ...NO_REGISTER, mode: "skip", reason })

/**
 * P-2: carry only a real R/docs/00_register into a group without one. Nothing is followed: a link (the folder itself or
 * anything inside), a special file or a set above the caps skips the copy; the move goes ahead either way (U15 PD-2).
 * `target` is G/docs/00_register when G/docs exists (else nothing can sit there).
 */
async function planRegister(input: Input, fromDocs: string, target: string | undefined): Promise<RegisterPlan> {
  const source = path.join(fromDocs, REGISTER_DIR)
  const stat = await lstatOrUndefined(source)
  if (!stat) return NO_REGISTER
  if (target && (await lstatOrUndefined(target)))
    return skipRegister((await sameOrigin(target, input)) ? "same_origin" : "target_exists")
  if (stat.isSymbolicLink()) return skipRegister("link")
  if (!stat.isDirectory()) return skipRegister("special_file")
  const plan: RegisterPlan = { mode: "carry", files: [], dirs: [], bytes: 0 }
  const walk = async (rel: string): Promise<RegisterReason | undefined> => {
    const entries = (await fs.readdir(path.join(source, rel), { withFileTypes: true })).toSorted((a, b) =>
      a.name < b.name ? -1 : 1,
    )
    for (const entry of entries) {
      const item = rel ? `${rel}/${entry.name}` : entry.name
      if (CARRY_EXCLUDED.has(item)) continue
      if (entry.isSymbolicLink()) return "link"
      if (entry.isDirectory()) {
        plan.dirs.push(item)
        const found = await walk(item)
        if (found) return found
        continue
      }
      if (!entry.isFile()) return "special_file"
      const bytes = (await fs.lstat(path.join(source, item))).size
      plan.files.push({ path: item, bytes })
      plan.bytes += bytes
      if (plan.files.length > CARRY_MAX_FILES || plan.bytes > CARRY_MAX_BYTES) return "too_large"
    }
    return undefined
  }
  const reason = await walk("")
  return reason ? skipRegister(reason) : plan
}

/** CD-4: the group's register is the copy a move of this same approval (one tidy list) made from this same root. */
async function sameOrigin(target: string, input: Input) {
  if (input.approvalMission === undefined) return false
  const record = await readCarryRecord(path.join(target, CARRY_RECORD))
  return (
    record?.from === input.from &&
    record.approvalRef === input.approvalRef &&
    record.approvalMission === input.approvalMission
  )
}

/** A regular `carry.json` (never through a link) that parses as an object; anything else is `undefined`. */
async function readCarryRecord(file: string) {
  const stat = await lstatOrUndefined(file)
  if (!stat?.isFile()) return undefined
  const parsed = await fs
    .readFile(file, "utf8")
    .then((text) => JSON.parse(text) as unknown)
    .catch(() => undefined)
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return undefined
  return parsed as Record<string, unknown>
}

// ---------------------------------------------------------------------------------------------------------------
// Steps and their undo (§6.3). Every undo is idempotent and re-checks no-overwrite and no-symlink (SR8-18 c).

class UndoRefused extends Error {}

/**
 * What a step will create, recorded in the journal BEFORE it runs: a crash between the action and the next journal
 * write still leaves the undo knowing the path. Only paths preflight saw absent are recorded, so they are ours.
 */
function prepare(step: JournalStep, plan: Plan) {
  if (step.name === "group") step.data.created = plan.to
  if (step.name === "marker")
    step.data.created = [path.join(plan.to, ".swarm"), path.join(plan.to, ".swarm", "group.json")]
  if (step.name === "docs") step.data.created = path.join(plan.to, "docs")
}

async function doStep(ports: Ports, journal: Journal, step: JournalStep, plan: Plan) {
  const data = step.data
  switch (step.name) {
    case "backup": {
      for (const side of ["from", "to"] as const) {
        const key = journal.stores[side]
        if (side === "to" && key === journal.stores.from) continue
        const file = storeFile(ports, key)
        const backup = `${file}.rehome-${journal.journalId}`
        const exists = await lstatOrUndefined(file)
        if (!exists) {
          data[side] = "absent"
          continue
        }
        await fs.copyFile(file, backup, fsConstants.COPYFILE_EXCL)
        await fs.chmod(backup, 0o600)
        data[side] = backup
      }
      return
    }
    case "group": {
      await fs.mkdir(plan.to, { mode: 0o755 })
      return
    }
    case "marker": {
      const dotSwarm = path.join(plan.to, ".swarm")
      await fs.mkdir(dotSwarm, { mode: 0o755 })
      const body = { version: 1, name: path.basename(plan.to), kind: plan.groupKind, created: Date.now() }
      await fs.writeFile(path.join(dotSwarm, "group.json"), JSON.stringify(body, null, 2) + "\n", { flag: "wx", mode: 0o644 })
      return
    }
    case "docs": {
      await fs.mkdir(path.join(plan.to, "docs"), { mode: 0o755 })
      return
    }
    case "folder": {
      if (await lstatOrUndefined(plan.target)) throw new Error("target appeared")
      await fs.rename(plan.source, plan.target)
      data.renamed = true
      // SR8-18(b): the moved folder must really sit at realpath(to)/docs/<missionId>.
      const real = await fs.realpath(plan.target).catch(() => undefined)
      const realTo = await fs.realpath(plan.to)
      const expected = path.join(realTo, "docs", journal.missionId)
      if (real !== expected) throw new Error("moved folder is not where it should be")
      // Row 68h (S-21): `to` is still R or one of its groups. A group swapped for a link after preflight resolves outside
      // R; the step fails and the rollback moves the folder back.
      if (realTo !== plan.root && path.dirname(realTo) !== plan.root) throw new Error("moved folder left the Default Project")
      return
    }
    case "register":
      return carryRegister(ports, journal, step, plan)
    case "memory": {
      if (journal.stores.from === journal.stores.to) return
      const keys = [journal.stores.from, journal.stores.to].toSorted()
      await Flock.withLock(`memory:${keys[0]}.json`, () =>
        Flock.withLock(`memory:${keys[1]}.json`, async () => {
          const sourceFile = storeFile(ports, journal.stores.from)
          const targetFile = storeFile(ports, journal.stores.to)
          const source = await readRaw(sourceFile)
          if (!source) {
            data.notes = 0
            return
          }
          const sessions = new Set(journal.sessions)
          const pick = source.items.filter((item) =>
            selected(item, { missionId: journal.missionId, sessions, from: plan.from }),
          )
          if (!pick.length) {
            data.notes = 0
            return
          }
          const target = (await readRaw(targetFile)) ?? { version: 2, enabled: true, items: [] }
          const used = new Set(target.items.map((item) => String(item.id)))
          const fresh = (): string => {
            const id = randomBytes(3).toString("hex")
            if (used.has(id)) return fresh()
            used.add(id)
            return id
          }
          // R-02 (row 44g): a picked note whose id the target store already uses gets a fresh id there; text, refs and
          // every other field stay. Ids are reserved for the whole pick first, so a fresh id never takes a later note's id.
          for (const item of pick) used.add(String(item.id))
          const renamed = new Map<string, string>()
          const taken = new Set(target.items.map((item) => String(item.id)))
          for (const item of pick) if (taken.has(String(item.id))) renamed.set(String(item.id), fresh())
          let items = [...target.items]
          const written = new Set<Record<string, unknown>>()
          for (const item of pick) {
            // A full index rolls up first, exactly as a new entry written by the store would (MEM-b, N8-003).
            if (item.kind === "index" && items.filter(liveIndex).length >= ProjectMemory.INDEX_LIMITS.entries) {
              const rolled = Memory.rollUp(items as unknown as Memory.Item[], {
                date: String(item.text ?? "").slice(0, 10),
                time: Date.now(),
                id: fresh,
              })
              if ("refused" in rolled) throw new Error("target index full")
              items = rolled.items as unknown as Record<string, unknown>[]
            }
            const id = renamed.get(String(item.id))
            const into = typeof item.rolledInto === "string" ? renamed.get(item.rolledInto) : undefined
            items.push(
              rewriteRefs(
                { ...item, ...(id ? { id } : {}), ...(into ? { rolledInto: into } : {}) },
                plan.from,
                journal.missionId,
              ),
            )
            written.add(item)
          }
          // Same JSON shape as before; fromEntries defines own properties, so a key like __proto__ stays data.
          if (renamed.size) data.renamed = Object.fromEntries(renamed)
          await writeRaw(targetFile, { ...target, items })
          if (options(journal).faultAt === "memory") throw new Error("fault injected at memory")
          // Only the notes actually written to the target leave the source (by object, not by id: ids may repeat).
          await writeRaw(sourceFile, { ...source, items: source.items.filter((item) => !written.has(item)) })
          data.notes = written.size
        }),
      )
      return
    }
    case "sessions": {
      const moved: string[] = []
      data.moved = moved
      for (const id of journal.sessions) {
        await ports.moveSession(id, plan.to)
        moved.push(id)
      }
      return
    }
  }
}

async function undoStep(ports: Ports, journal: Journal, step: JournalStep) {
  const data = step.data
  switch (step.name) {
    case "backup":
      return // backups are kept (OP-16-5)
    case "group": {
      const created = typeof data.created === "string" ? data.created : undefined
      if (!created) return
      const stat = await lstatOrUndefined(created)
      if (!stat) return
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new UndoRefused("group folder changed")
      // Only empty: whatever the later steps created was undone before; anything else is not ours to delete.
      if ((await fs.readdir(created)).length) throw new UndoRefused("group folder is not empty")
      await fs.rmdir(created)
      return
    }
    case "marker": {
      const created = Array.isArray(data.created) ? (data.created as string[]) : []
      for (const item of created.toReversed()) {
        const stat = await lstatOrUndefined(item)
        if (!stat) continue
        if (stat.isSymbolicLink()) throw new UndoRefused("marker path is a link")
        if (stat.isDirectory()) {
          if ((await fs.readdir(item)).length) throw new UndoRefused(".swarm is not empty")
          await fs.rmdir(item)
        } else await fs.unlink(item)
      }
      return
    }
    case "docs": {
      const created = typeof data.created === "string" ? data.created : undefined
      if (!created) return
      const stat = await lstatOrUndefined(created)
      if (!stat) return
      if (stat.isSymbolicLink() || !stat.isDirectory()) throw new UndoRefused("docs changed")
      if ((await fs.readdir(created)).length) throw new UndoRefused("docs is not empty")
      await fs.rmdir(created)
      return
    }
    case "folder": {
      const source = path.join(journal.from, "docs", journal.missionId)
      const target = path.join(journal.to, "docs", journal.missionId)
      const at = await lstatOrUndefined(target)
      const back = await lstatOrUndefined(source)
      if (!at && back?.isDirectory() && !back.isSymbolicLink()) return // never moved, or already back
      if (!at) throw new UndoRefused("moved folder is gone")
      if (at.isSymbolicLink() || !at.isDirectory()) throw new UndoRefused("moved folder is not a real folder")
      if (back) throw new UndoRefused("something sits at the source again")
      for (const parent of [journal.from, path.join(journal.from, "docs")]) {
        const stat = await lstatOrUndefined(parent)
        if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) throw new UndoRefused("source parent changed")
      }
      await fs.rename(target, source)
      return
    }
    case "register": {
      const changed = await removeCarry(journal, step.data, false)
      if (changed.length) throw new UndoRefused("register copy changed")
      return
    }
    case "memory": {
      if (journal.stores.from === journal.stores.to) return
      const backupStep = journal.steps.find((s) => s.name === "backup")
      // The memory step starts only after the backup step is recorded done: before that no store was touched.
      if (backupStep?.status !== "done") return
      const backup = backupStep.data
      const keys = [journal.stores.from, journal.stores.to].toSorted()
      await Flock.withLock(`memory:${keys[0]}.json`, () =>
        Flock.withLock(`memory:${keys[1]}.json`, async () => {
          for (const side of ["to", "from"] as const) {
            const file = storeFile(ports, journal.stores[side])
            const saved = backup[side]
            const stat = await lstatOrUndefined(file)
            if (stat?.isSymbolicLink()) throw new UndoRefused("store is a link")
            if (saved === "absent") {
              if (stat) await fs.unlink(file)
              continue
            }
            if (typeof saved !== "string") throw new UndoRefused("no backup recorded")
            const savedStat = await lstatOrUndefined(saved)
            if (!savedStat?.isFile()) throw new UndoRefused("backup missing")
            await writeSynced(`${file}.${process.pid}.rehome.tmp`, file, await fs.readFile(saved))
          }
        }),
      )
      return
    }
    case "sessions": {
      const moved = Array.isArray(data.moved) ? (data.moved as string[]) : journal.sessions
      for (const id of moved.toReversed()) {
        const session = await ports.session(id)
        if (!session) throw new UndoRefused(`session ${id} is gone`)
        if (path.resolve(session.directory) === path.resolve(journal.from)) continue
        await ports.moveSession(id, journal.from)
      }
      return
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// 1.3.7 row G-P1: the register carry (delta placement P-3, P-4, P-6). Nothing is followed and nothing is overwritten:
// sources open with O_NOFOLLOW (O_NONBLOCK so a FIFO swapped in never blocks), targets with O_EXCL; every folder and
// file is in the journal before it exists, and the undo deletes only what still has the recorded hash.

type CopiedFile = { file: string; bytes: number; sha256: string }

const READ_NO_FOLLOW = fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK
const CHUNK = 1024 * 1024

async function carryRegister(ports: Ports, journal: Journal, step: JournalStep, plan: Plan) {
  const source = path.join(plan.from, "docs", REGISTER_DIR)
  const target = path.join(plan.to, "docs", REGISTER_DIR)
  const created: string[] = []
  const copied: CopiedFile[] = []
  step.data.created = created
  step.data.copied = copied
  const save = () => writeJournal(ports, journal)
  // Again at the step: the origin is still a real folder and G/docs is the real docs folder of the group.
  const origin = await lstatOrUndefined(source)
  if (!origin?.isDirectory() || origin.isSymbolicLink()) throw new Error("register origin changed")
  if ((await fs.realpath(path.join(plan.to, "docs"))) !== path.join(await fs.realpath(plan.to), "docs"))
    throw new Error("group docs is a link")
  for (const dir of [target, ...plan.register.dirs.map((item) => path.join(target, item))]) {
    created.push(dir)
    await save()
    // N-4: a folder planted since preflight is not ours; it leaves the journal before the step fails.
    await fs.mkdir(dir, { mode: 0o755 }).catch(async (error: unknown) => {
      created.pop()
      await save()
      throw error
    })
  }
  // 1.3.8 row 78.1 (P-10): sources.md and digests/*.md are rewritten in flight, so `copied[]` holds the written bytes.
  const paths: CarryPaths = {
    ctx: {
      missionId: journal.missionId,
      group: path.basename(plan.to),
      groupPrefix: path.dirname(path.resolve(plan.to)) === path.resolve(plan.from),
    },
    check: new RegisterPathCheck(plan.to, plan.from, CARRY_MAX_FILES),
    rewritten: [],
    originOnly: [],
    warnings: [],
  }
  for (const file of plan.register.files.filter((item) => item.path !== DATA_FILE)) {
    const kind = file.path === "sources.md" ? "sources" : /^digests\/[^/]+\.md$/.test(file.path) ? "digest" : undefined
    const from = path.join(source, file.path)
    const to = path.join(target, file.path)
    if (kind) await copyRewritten(from, to, file.path, kind, paths, step.data, copied, save)
    else await copyOne(from, to, step.data, copied, save)
  }
  if (paths.check.unchecked.size) paths.warnings.push(`register paths: ${paths.check.unchecked.size} not checked`)
  if (paths.warnings.length) journal.warnings = [...(journal.warnings ?? []), ...paths.warnings]
  if (plan.register.files.some((item) => item.path === DATA_FILE))
    await carryDataFile(path.join(source, DATA_FILE), path.join(target, DATA_FILE), step.data, copied, save)

  const record = path.join(target, CARRY_RECORD)
  step.data.record = record
  await save()
  const body = {
    version: 1,
    from: plan.from,
    to: plan.to,
    journalId: journal.journalId,
    missionId: journal.missionId,
    approvalRef: journal.approvalRef,
    ...(journal.approvalMission ? { approvalMission: journal.approvalMission } : {}),
    carriedAt: new Date().toISOString(),
    files: copied.map((item) => ({ path: path.relative(target, item.file), bytes: item.bytes, sha256: item.sha256 })),
    // P-10 M-3: optional, version stays 1 (D-2); `files[].sha256` is the hash of the bytes in G.
    ...(paths.rewritten.length ? { rewritten: paths.rewritten } : {}),
    ...(paths.originOnly.length ? { originOnly: paths.originOnly } : {}),
  }
  await writeSynced(`${record}.${process.pid}.tmp`, record, JSON.stringify(body, null, 2) + "\n")
}

/** One file: the target is in the journal (`writing`) before it is created, and leaves it if it was not ours. */
async function copyOne(
  from: string,
  to: string,
  data: Record<string, unknown>,
  copied: CopiedFile[],
  save: () => Promise<void>,
) {
  data.writing = to
  await save()
  const output = await fs.open(to, "wx", 0o644).catch(async (error: unknown) => {
    delete data.writing
    await save()
    throw error
  })
  const hash = createHash("sha256")
  let bytes = 0
  try {
    const input = await fs.open(from, READ_NO_FOLLOW)
    try {
      if (!(await input.stat()).isFile()) throw new Error("register origin changed")
      const buffer = Buffer.alloc(CHUNK)
      for (;;) {
        const read = await input.read(buffer, 0, CHUNK, null)
        if (!read.bytesRead) break
        hash.update(buffer.subarray(0, read.bytesRead))
        await output.write(buffer, 0, read.bytesRead)
        bytes += read.bytesRead
      }
    } finally {
      await input.close()
    }
    await output.sync()
  } finally {
    await output.close()
  }
  const entry = { file: to, bytes, sha256: hash.digest("hex") }
  copied.push(entry)
  delete data.writing
  await save()
  return entry
}

type CarryPaths = {
  ctx: { missionId: string; group: string; groupPrefix: boolean }
  check: RegisterPathCheck
  rewritten: { path: string; sha256Before: string; sha256After: string }[]
  originOnly: { file: string; line: number; path: string }[]
  warnings: string[]
}

/**
 * P-10 M-2: `copyOne` with the path spans rewritten (register-paths.ts). Same journal protocol (`writing` before the
 * `wx` create, source opened without following, fstat re-check). Read bounded: a file above 1 MiB is copied unchanged
 * by `copyOne`, with a warning. The recorded hash and size are those of the bytes written.
 */
async function copyRewritten(
  from: string,
  to: string,
  rel: string,
  kind: RegisterTextKind,
  paths: CarryPaths,
  data: Record<string, unknown>,
  copied: CopiedFile[],
  save: () => Promise<void>,
) {
  const input = await fs.open(from, READ_NO_FOLLOW)
  let before: Buffer | undefined
  try {
    const stat = await input.stat()
    if (!stat.isFile()) throw new Error("register origin changed")
    if (stat.size <= REGISTER_FILE_READ_MAX_BYTES) {
      const buffer = Buffer.alloc(REGISTER_FILE_READ_MAX_BYTES + 1)
      let length = 0
      for (;;) {
        const read = await input.read(buffer, length, buffer.length - length, null)
        if (!read.bytesRead) break
        length += read.bytesRead
        if (length === buffer.length) break
      }
      if (length <= REGISTER_FILE_READ_MAX_BYTES) before = buffer.subarray(0, length)
    }
  } finally {
    await input.close()
  }
  if (!before) {
    paths.warnings.push(`register paths: ${rel} not rewritten (above 1 MiB)`)
    return copyOne(from, to, data, copied, save)
  }
  const result = await rewriteRegisterBytes(before, kind, paths.ctx, paths.check)
  data.writing = to
  await save()
  const output = await fs.open(to, "wx", 0o644).catch(async (error: unknown) => {
    delete data.writing
    await save()
    throw error
  })
  try {
    await output.writeFile(result.bytes)
    await output.sync()
  } finally {
    await output.close()
  }
  const sha256 = createHash("sha256").update(result.bytes).digest("hex")
  copied.push({ file: to, bytes: result.bytes.length, sha256 })
  if (result.changed)
    paths.rewritten.push({ path: rel, sha256Before: createHash("sha256").update(before).digest("hex"), sha256After: sha256 })
  for (const item of result.originOnly) paths.originOnly.push({ file: rel, ...item })
  delete data.writing
  await save()
}

/**
 * P-4 quiet-file proof: the data file is copied only while its WAL is empty and no rollback journal exists, and kept
 * only when the main file kept its identity, size and mtime and a second read hashes the same. Else our copy goes and
 * the proof is retried; after CARRY_QUIET_ATTEMPTS the step fails and the move is undone (REHOME_ROLLED_BACK).
 */
async function carryDataFile(
  from: string,
  to: string,
  data: Record<string, unknown>,
  copied: CopiedFile[],
  save: () => Promise<void>,
) {
  for (let attempt = 1; ; attempt++) {
    const before = await quietData(from)
    if (before) {
      const entry = await copyOne(from, to, data, copied, save)
      const after = await quietData(from)
      const again = await hashFile(from).catch(() => undefined)
      if (
        after &&
        after.dev === before.dev &&
        after.ino === before.ino &&
        after.size === before.size &&
        after.mtimeNs === before.mtimeNs &&
        again === entry.sha256
      )
        return
      await fs.unlink(to)
      copied.splice(copied.indexOf(entry), 1)
      await save()
    }
    if (attempt >= CARRY_QUIET_ATTEMPTS) throw new Error("data file busy")
    await new Promise((resolve) => setTimeout(resolve, CARRY_QUIET_WAIT_MS))
  }
}

/** The main file's stat when it is quiet: `-wal` absent or empty, no `-journal`; else `undefined`. */
async function quietData(file: string) {
  const main = await fs.lstat(file, { bigint: true }).catch(() => undefined)
  if (!main?.isFile()) return undefined
  const wal = await fs.lstat(`${file}-wal`, { bigint: true }).catch(() => undefined)
  if (wal && (!wal.isFile() || wal.size !== 0n)) return undefined
  if (await lstatOrUndefined(`${file}-journal`)) return undefined
  return main
}

async function hashFile(file: string) {
  const handle = await fs.open(file, READ_NO_FOLLOW)
  try {
    if (!(await handle.stat()).isFile()) throw new Error("not a regular file")
    const hash = createHash("sha256")
    const buffer = Buffer.alloc(CHUNK)
    for (;;) {
      const read = await handle.read(buffer, 0, CHUNK, null)
      if (!read.bytesRead) return hash.digest("hex")
      hash.update(buffer.subarray(0, read.bytesRead))
    }
  } finally {
    await handle.close()
  }
}

/**
 * P-6: removes what `journal`'s register step wrote: its own `carry.json`, the copies that still hash as recorded, a
 * half-written file, then the folders it created that are empty. Returns what it had to keep, relative to the register
 * folder. `keepChanged` false (rollback): anything changed keeps everything, the caller refuses the undo. True
 * (compensation cleanup): the unchanged part goes, the changed part stays.
 */
async function removeCarry(journal: Journal, data: Record<string, unknown>, keepChanged: boolean) {
  const root = path.join(journal.to, "docs", REGISTER_DIR)
  const created = Array.isArray(data.created) ? (data.created as unknown[]).filter((x) => typeof x === "string") : []
  const copied = Array.isArray(data.copied) ? (data.copied as CopiedFile[]) : []
  const changed: string[] = []
  const gone: string[] = []
  const record = typeof data.record === "string" ? data.record : undefined
  if (record && (await lstatOrUndefined(record))) {
    if ((await readCarryRecord(record))?.journalId === journal.journalId) gone.push(record)
    else changed.push(record)
  }
  const writing = typeof data.writing === "string" ? data.writing : undefined
  const half = writing && !copied.some((item) => item.file === writing) ? await lstatOrUndefined(writing) : undefined
  if (writing && half) {
    if (half.isFile()) gone.push(writing)
    else changed.push(writing)
  }
  for (const item of copied) {
    const stat = await lstatOrUndefined(item.file)
    if (!stat) continue
    const same =
      stat.isFile() && stat.size === item.bytes && (await hashFile(item.file).catch(() => undefined)) === item.sha256
    if (same) gone.push(item.file)
    else changed.push(item.file)
  }
  if (changed.length && !keepChanged) return changed.map((file) => path.relative(root, file))
  for (const file of gone) await fs.unlink(file)
  for (const dir of created.toReversed()) {
    const stat = await lstatOrUndefined(dir)
    if (!stat) continue
    if (stat.isSymbolicLink() || !stat.isDirectory() || (await fs.readdir(dir)).length) {
      if (!keepChanged) changed.push(dir)
      continue
    }
    await fs.rmdir(dir)
  }
  return changed.map((file) => path.relative(root, file) || REGISTER_DIR)
}

const REASON_WORDS: Record<Exclude<RegisterReason, "same_origin">, string> = {
  target_exists: "grup sudah punya register sendiri",
  link: "register asal berisi tautan",
  special_file: "register asal berisi berkas khusus",
  too_large: "register asal melebihi 2 000 berkas atau 2 GiB",
}

function registerFields(register: RegisterPlan): Pick<Moved, "register" | "registerReason"> {
  if (register.mode === "carry") return { register: "carried" }
  if (register.mode === "skip") return { register: "skipped", ...(register.reason ? { registerReason: register.reason } : {}) }
  return {}
}

/** P-8: one finding per finding-worthy skip, written through the port; a failure is a journal warning. */
async function recordCarryFinding(ports: Ports, journal: Journal, finding: CarryFinding) {
  try {
    if (!ports.finding) throw Object.assign(new Error("no finding port"), { code: "unavailable" })
    await ports.finding(journal.missionId, finding)
    return true
  } catch (error) {
    const code = (error as { code?: unknown } | undefined)?.code
    journal.warnings = [
      ...(journal.warnings ?? []),
      `register finding: not recorded (${typeof code === "string" ? code : "unavailable"})`,
    ]
    await writeJournal(ports, journal)
    return false
  }
}

/**
 * P-6 row 3: after a compensation completed, the original move's copy goes (unchanged files, then empty folders it
 * created, then its carry.json) unless a later move of the same tidy approval uses it (CD-4); its findings are fixed.
 * Derived: never undoes the compensation; what it keeps is a journal warning.
 */
async function cleanupCarry(ports: Ports, journal: Journal) {
  const all = (await readJournals(ports)).map((item) => item.journal)
  const original = all.find((item) => item.journalId === journal.compensates)
  if (!original) return
  const step = original.steps.find((item) => item.name === "register" && item.status === "done")
  const warn = async (line: string) => {
    journal.warnings = [...(journal.warnings ?? []), line]
    await writeJournal(ports, journal)
  }
  if (step) {
    const users = all.filter(
      (item) =>
        item.state === "complete" &&
        !item.compensates &&
        item.journalId !== original.journalId &&
        item.to === original.to &&
        item.moved?.registerReason === "same_origin" &&
        !all.some((back) => back.state === "complete" && back.compensates === item.journalId),
    )
    const kept = users.length ? [] : await removeCarry(original, step.data, true)
    if (users.length) await warn(`register cleanup: kept, used by ${users.map((item) => item.missionId).join(", ")}`)
    if (kept.length) await warn(`register cleanup: kept changed ${kept.join(", ")}`)
  }
  for (const finding of original.findings ?? []) await recordCarryFinding(ports, journal, { ...finding, status: "fixed" })
}

const faults = new WeakMap<Journal, Options>()
const options = (journal: Journal) => faults.get(journal) ?? {}

/** Reverse undo of every step that ran or may have run; the journal ends `rolled_back` or `rollback_failed`. */
async function rollback(ports: Ports, journal: Journal) {
  for (const step of journal.steps.toReversed()) {
    if (step.status === "undone") continue
    try {
      await undoStep(ports, journal, step)
      step.status = "undone"
      await writeJournal(ports, journal)
    } catch (error) {
      journal.state = "rollback_failed"
      journal.warnings = [...(journal.warnings ?? []), `undo ${step.name}: ${String((error as Error)?.message ?? error)}`]
      await writeJournal(ports, journal)
      return false
    }
  }
  journal.state = "rolled_back"
  await writeJournal(ports, journal)
  return true
}

// ---------------------------------------------------------------------------------------------------------------
// Entry points

export interface Rehome {
  run(input: Input): Promise<Result>
  recover(): Promise<{ journalId: string; state: JournalState }[]>
}

/** Builds the primitive over the server's ports. `options.faultAt` exists for the test layer only. */
export function make(ports: Ports, opts: Options = {}): Rehome {
  return {
    run: (input) => run(ports, input, opts),
    recover: () => recover(ports),
  }
}

async function run(ports: Ports, input: Input, opts: Options): Promise<Result> {
  if (!APPROVAL_REF.test(input.approvalRef) || !MISSION_ID.test(input.missionId))
    return { refused: "REHOME_APPROVAL_MISSING" }
  if (input.approvalMission !== undefined && (typeof input.approvalMission !== "string" || !MISSION_ID.test(input.approvalMission)))
    return { refused: "REHOME_APPROVAL_MISSING", detail: "approvalMission" }
  if (!Array.isArray(input.sessions) || input.sessions.some((id) => typeof id !== "string"))
    return { refused: "REHOME_APPROVAL_MISSING", detail: "sessions" }

  const journals = await readJournals(ports)
  const blocked = journals.find((j) => j.journal.missionId === input.missionId && j.journal.state === "rollback_failed")
  if (blocked) return { refused: "REHOME_ROLLBACK_FAILED", journal: blocked.file }

  if (input.dryRun) {
    try {
      const plan = await preflight(ports, input)
      return {
        planned: {
          folder: plan.folder,
          notes: plan.notes,
          sessions: plan.sessions.length,
          createsGroup: plan.createsGroup,
          ...registerFields(plan.register),
        },
      }
    } catch (error) {
      if (error instanceof Refusal) return { refused: error.code, detail: error.detail }
      throw error
    }
  }

  // 1.2.9 row 54 (C06): before the lease, so a slow read never holds the move lock; the request record is append-only.
  const unapproved = await decisionRefusal(ports, input)
  if (unapproved) return unapproved

  const lease = await Flock.acquire("rehome", { timeoutMs: 0 }).catch(() => undefined)
  if (!lease) return { refused: "REHOME_BUSY" }
  try {
    // Idempotency (§6.2): the same completed call returns its result and changes nothing.
    // 1.2.8 row 68c: "the same call" is the same approval as in row 68b: the request id AND the mission holding it
    // (request ids are per mission, so D-1 of tidy B is not D-1 of tidy A), plus the moved mission, from, to and the
    // compensated journal. A journal without approvalMission never matches a call that has one, and the reverse.
    // A legacy call (no approvalMission) cannot prove which mission holds its request, so it matches a legacy journal
    // only when that journal moved the mission folder. Every replay also requires the folder to be where that journal
    // put it (at `to`, gone from `from`): a replay never no-ops a mission that has to move (e.g. after a compensation
    // moved it back, a same-numbered request of another holder, or a legacy caller), which then goes through preflight.
    const placed = async (j: Journal) => {
      const at = (dir: string) =>
        fs.lstat(path.join(dir, "docs", j.missionId)).then((s) => s.isDirectory(), () => false)
      return (await at(j.to)) && !(await at(j.from))
    }
    const candidates = journals.filter(
      (j) =>
        j.journal.state === "complete" &&
        j.journal.missionId === input.missionId &&
        j.journal.from === input.from &&
        j.journal.to === input.to &&
        j.journal.approvalRef === input.approvalRef &&
        j.journal.compensates === input.compensates &&
        j.journal.approvalMission === input.approvalMission &&
        (input.approvalMission !== undefined || j.journal.moved?.folder === true),
    )
    let done: (typeof journals)[number] | undefined
    for (const j of candidates) {
      if (j.journal.moved?.folder !== true || (await placed(j.journal))) {
        done = j
        break
      }
    }
    if (done) return { journalId: done.journal.journalId, moved: done.journal.moved ?? emptyMoved, replayed: true }

    let plan: Plan
    try {
      plan = await preflight(ports, input)
    } catch (error) {
      if (error instanceof Refusal) return { refused: error.code, detail: error.detail }
      throw error
    }

    const journal: Journal = {
      version: 1,
      journalId: `rh-${Date.now()}-${randomBytes(4).toString("hex")}`,
      missionId: input.missionId,
      from: input.from,
      to: input.to,
      approvalRef: input.approvalRef,
      ...(input.approvalMission ? { approvalMission: input.approvalMission } : {}),
      ...(input.compensates ? { compensates: input.compensates } : {}),
      state: "running",
      root: plan.root,
      stores: plan.stores,
      sessions: plan.sessions,
      steps: [],
    }
    faults.set(journal, opts)
    const names: StepName[] = [
      "backup",
      ...(plan.createsGroup ? (["group"] as const) : []),
      ...(plan.needsMarker ? (["marker"] as const) : []),
      ...(plan.needsDocs ? (["docs"] as const) : []),
      ...(plan.folder ? (["folder"] as const) : []),
      // G-P1 (P-3): after `folder` (a failed move never leaves a copy behind), undone before `docs` (empty again).
      ...(plan.register.mode === "carry" ? (["register"] as const) : []),
      "memory",
      ...(plan.sessions.length ? (["sessions"] as const) : []),
    ]
    journal.steps = names.map((name) => ({ name, status: "planned", data: {} }))
    await writeJournal(ports, journal)

    for (const step of journal.steps) {
      try {
        prepare(step, plan)
        await writeJournal(ports, journal)
        await doStep(ports, journal, step, plan)
        if (opts.faultAt === step.name && step.name !== "memory") throw new Error(`fault injected at ${step.name}`)
        step.status = "done"
        await writeJournal(ports, journal)
      } catch (error) {
        journal.failedStep = step.name
        journal.warnings = [...(journal.warnings ?? []), `${step.name}: ${String((error as Error)?.message ?? error)}`]
        // The failing step may have half run: its undo is idempotent, so it is undone with the done ones.
        const steps = journal.steps.filter((s) => s.status === "done" || s === step)
        const pending = journal.steps.filter((s) => !steps.includes(s))
        for (const s of pending) s.status = "undone"
        const ok = await rollback(ports, journal)
        const file = journalPath(ports, journal.journalId)
        return ok
          ? { refused: "REHOME_ROLLED_BACK", step: step.name, journal: file }
          : { refused: "REHOME_ROLLBACK_FAILED", step: step.name, journal: file }
      }
    }

    const memoryStep = journal.steps.find((s) => s.name === "memory")
    journal.moved = {
      folder: plan.folder,
      notes: typeof memoryStep?.data.notes === "number" ? memoryStep.data.notes : 0,
      sessions: plan.sessions.length,
      ...(memoryStep?.data.renamed ? { renamed: memoryStep.data.renamed as Record<string, string> } : {}),
      ...registerFields(plan.register),
    }
    journal.state = "complete"
    await writeJournal(ports, journal)

    // Steps 8-9 never undo the move: the event and the mirror are derived; a failure is a journal warning.
    const warn = async (what: string, work: () => Promise<void> | undefined) => {
      try {
        await work()
      } catch (error) {
        journal.warnings = [...(journal.warnings ?? []), `${what}: ${String((error as Error)?.message ?? error)}`]
        await writeJournal(ports, journal)
      }
    }
    await warn("publish", () =>
      ports.publish?.({
        missionId: journal.missionId,
        from: journal.from,
        to: journal.to,
        sessions: journal.sessions,
        journalId: journal.journalId,
      }),
    )
    for (const key of new Set([journal.stores.from, journal.stores.to]))
      await warn(`mirror ${key}`, () => ports.refreshMirror?.(key))
    // G-P1 (P-8, P-6): derived like the event and the mirror; they never undo the move.
    const skipped = plan.register.mode === "skip" ? plan.register.reason : undefined
    if (skipped && skipped !== "same_origin") {
      const finding: CarryFinding = {
        id: `rehome-register-${journal.journalId}`,
        title: `Register proyek tidak ikut dipindah ke grup ${path.basename(journal.to)}: ${REASON_WORDS[skipped]}. Misi ini kini memakai docs/00_register milik grup; register asal tetap di folder asal.`,
        evidence: `rehome journal ${journal.journalId}, reason ${skipped}`,
        status: "open",
      }
      if (await recordCarryFinding(ports, journal, finding)) {
        journal.findings = [finding]
        await writeJournal(ports, journal)
      }
    }
    if (journal.compensates) await warn("register cleanup", () => cleanupCarry(ports, journal))

    return { journalId: journal.journalId, moved: journal.moved }
  } finally {
    await lease.release()
  }
}

/**
 * 1.2.9 row 54 (C06, 01c section 3.6): a real move goes ahead only on the person's answer, read from DATUM Studio and
 * bound to this move. A dry run runs before the person answers; a compensation undoes a move that already passed (its
 * preflight requires the completed journal it reverses). Fails closed: no port, or a read it could not make, refuses.
 */
async function decisionRefusal(ports: Ports, input: Input): Promise<Refused | undefined> {
  if (input.dryRun || input.compensates !== undefined) return undefined
  const decision: Refused = { refused: "REHOME_APPROVAL_MISSING", detail: "decision" }
  const unchecked: Refused = { refused: "REHOME_APPROVAL_MISSING", detail: "decision unchecked" }
  // A legacy call does not name the mission holding its request, so the answer cannot be bound to this move.
  if (input.approvalMission === undefined) return decision
  if (!ports.decision) return unchecked
  const read = await ports.decision(input.approvalMission, input.approvalRef).catch((): DecisionRead => ({ unchecked: true }))
  if ("unchecked" in read) return unchecked
  if (read.status !== "answered" || read.by !== "user" || read.attested !== true) return decision
  const group = path.basename(input.to)
  if (read.topic === "project-placement")
    return input.approvalMission === input.missionId && (read.option === "join" || read.option === "new") && read.group === group
      ? undefined
      : decision
  if (read.topic === "project-tidy")
    return read.option === "approve" &&
      Array.isArray(read.proposal) &&
      read.proposal.some(
        (item) =>
          typeof item === "object" && item !== null && item.mission === input.missionId && item.group === group,
      )
      ? undefined
      : decision
  return decision
}

const emptyMoved: Moved = { folder: false, notes: 0, sessions: 0 }

/** Server start (§6.3): a journal still `running` never completed, so it is rolled back with every re-check. */
async function recover(ports: Ports) {
  const out: { journalId: string; state: JournalState }[] = []
  for (const { journal } of await readJournals(ports)) {
    if (journal.state !== "running") continue
    await rollback(ports, journal)
    out.push({ journalId: journal.journalId, state: journal.state })
  }
  return out
}
