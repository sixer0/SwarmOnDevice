/**
 * Swarm 1.3.7 group G row G-1c: the file inventory of `studio_data_open` (spec G 3.1 line 119; register rev 2
 * section 3.1 row 3 `meta_file` and section 5 rows 17-18; security R-G3, R-G4).
 *
 * `scanRoots` are project-relative folders (at most `SCAN_ROOTS_MAX`). The walk follows the bounded walk of
 * `computeRegister` (`register-delta.ts`, read only here: its walker reads the register's own `roots:` line and keeps
 * no byte count, so the rules are applied again on the roots the call names):
 *  - a root must be a plain project-relative path (no `.`/`..`, not absolute, no backslash), else `PATH_OUTSIDE_ROOT`;
 *  - every segment is lstat-ed; a link anywhere is counted and never followed (`INVENTORY_FOLLOW_LINKS` false);
 *  - only regular files are opened (`O_NOFOLLOW | O_NONBLOCK`; the opened file must be the one lstat saw), so a FIFO or
 *    device is never read;
 *  - caps: `INVENTORY_MAX_FILES` files, `INVENTORY_MAX_BYTES` bytes hashed, `INVENTORY_MAX_MS`; the first cap reached
 *    ends the walk with `truncated: true` (nothing is refused).
 * The project database folder `docs/00_register/data/` (the live file, its WAL and backups) is never inventoried.
 *
 * The walk is read-only and runs outside the write queue; `storeInventory` writes its result into `meta_file` inside
 * the caller's write turn. A file is never deleted from `meta_file` (R-G8): one no longer found under a fully walked
 * root becomes `obsolete`.
 */
import { createHash } from "node:crypto"
import { constants, type Stats } from "node:fs"
import { lstat, open, readdir } from "node:fs/promises"
import path from "node:path"
import type { SqliteDb } from "../../store/driver-types.ts"
import { StoreError } from "../../store/errors.ts"
import { INVENTORY_FOLLOW_LINKS, INVENTORY_MAX_BYTES, INVENTORY_MAX_FILES, INVENTORY_MAX_MS, SCAN_ROOTS_MAX } from "../../data-store/constants.ts"
import { DATA_DIR_SEGMENTS } from "../../data-store/data-path.ts"
import { isPlainRelPath } from "../mission/register-delta.ts"
import { MissionToolError } from "../mission/tool-result.ts"

/** Project-relative folder of the database itself: never part of the inventory. */
export const INVENTORY_EXCLUDED_DIR = DATA_DIR_SEGMENTS.join("/")

const OPEN_FLAGS = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
const CHUNK = 65_536

export interface InventoryLimits {
  maxFiles: number
  maxBytes: number
  maxMs: number
}

export interface InventoryFile {
  /** Project-relative, `/`-separated. */
  path: string
  sha256: string
  bytes: number
}

export interface InventoryResult {
  /** Regular files hashed, sorted by path. */
  files: InventoryFile[]
  /** Roots whose walk finished (absent roots included): only these may retire `meta_file` rows. */
  complete: string[]
  /** A cap (files, bytes or time) ended the walk. */
  truncated: boolean
  /** Links met on the way (never followed). */
  links: number
  /** FIFOs, devices, sockets and files that changed kind or could not be read. */
  skipped: number
  /** Regular files seen but not read (changed kind or unreadable): their `meta_file` rows are left as they are. */
  unread: string[]
  /** Roots that do not exist. */
  absent: string[]
}

/** Validates `scanRoots`: at most `SCAN_ROOTS_MAX`, each a plain project-relative path. Returns them deduplicated. */
export function checkScanRoots(roots: unknown): string[] {
  if (roots === undefined) return []
  if (!Array.isArray(roots)) throw new MissionToolError("SCHEMA_INVALID", "scanRoots must be an array of project-relative folders", { pointer: "/scanRoots" })
  if (roots.length > SCAN_ROOTS_MAX) throw new MissionToolError("SCHEMA_INVALID", `scanRoots takes at most ${SCAN_ROOTS_MAX} folders`, { pointer: "/scanRoots", max: SCAN_ROOTS_MAX, got: roots.length })
  const out: string[] = []
  for (const r of roots) {
    const rel = typeof r === "string" ? r.replace(/\/+$/, "") : r
    if (!isPlainRelPath(rel)) {
      throw new StoreError("PATH_OUTSIDE_ROOT", "a scanRoots entry must be a folder inside the project, written project-relative with / (no '..', not absolute)", { pointer: "/scanRoots" })
    }
    if (!out.includes(rel)) out.push(rel)
  }
  return out
}

/** True when `rel` is `root` or below it. */
export function underRoot(rel: string, root: string): boolean {
  return rel === root || rel.startsWith(`${root}/`)
}

function excluded(rel: string): boolean {
  return underRoot(rel, INVENTORY_EXCLUDED_DIR)
}

type Lookup = { kind: "file"; st: Stats } | { kind: "dir" } | { kind: "absent" } | { kind: "link" } | { kind: "other" }

/** lstat each segment of `rel` under `base`; never follows a link. */
async function lookup(base: string, rel: string): Promise<Lookup> {
  const parts = rel.split("/")
  for (let i = 0; i < parts.length; i++) {
    let st: Stats
    try {
      st = await lstat(path.join(base, ...parts.slice(0, i + 1)))
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code
      return code === "ENOENT" || code === "ENOTDIR" ? { kind: "absent" } : { kind: "other" }
    }
    if (st.isSymbolicLink() && !INVENTORY_FOLLOW_LINKS) return { kind: "link" }
    if (i < parts.length - 1) {
      if (!st.isDirectory()) return { kind: "absent" }
      continue
    }
    if (st.isFile()) return { kind: "file", st }
    if (st.isDirectory()) return { kind: "dir" }
    return { kind: "other" }
  }
  return { kind: "absent" }
}

class Stop extends Error {}

/** sha256 of one regular file, streamed within the budget; null when it changed kind or cannot be read. */
async function hashFile(abs: string, seen: Stats, budget: { bytes: number; maxBytes: number; over: () => boolean }): Promise<{ sha256: string; bytes: number } | null> {
  let fh
  try {
    fh = await open(abs, OPEN_FLAGS)
  } catch {
    return null
  }
  try {
    const st = await fh.stat()
    if (!st.isFile() || st.ino !== seen.ino || st.dev !== seen.dev) return null
    const h = createHash("sha256")
    const buf = Buffer.allocUnsafe(CHUNK)
    let bytes = 0
    for (;;) {
      if (budget.over()) throw new Stop()
      const { bytesRead } = await fh.read(buf, 0, CHUNK, null)
      if (bytesRead === 0) break
      bytes += bytesRead
      budget.bytes += bytesRead
      if (budget.bytes > budget.maxBytes) throw new Stop()
      h.update(buf.subarray(0, bytesRead))
    }
    return { sha256: h.digest("hex"), bytes }
  } catch (e) {
    if (e instanceof Stop) throw e
    return null
  } finally {
    await fh.close().catch(() => {})
  }
}

/**
 * The bounded inventory of `roots` under `projectDir` (a real folder inside the session root, from `resolveDataPath`).
 * Never throws for what it finds: links, odd files and caps are counted. `roots` must have passed `checkScanRoots`.
 */
export async function scanInventory(projectDir: string, roots: readonly string[], o: { now?: () => number; limits?: Partial<InventoryLimits> } = {}): Promise<InventoryResult> {
  const now = o.now ?? Date.now
  const lim: InventoryLimits = {
    maxFiles: o.limits?.maxFiles ?? INVENTORY_MAX_FILES,
    maxBytes: o.limits?.maxBytes ?? INVENTORY_MAX_BYTES,
    maxMs: o.limits?.maxMs ?? INVENTORY_MAX_MS,
  }
  const deadline = now() + lim.maxMs
  const budget = { bytes: 0, maxBytes: lim.maxBytes, over: () => now() >= deadline }
  const out: InventoryResult = { files: [], complete: [], truncated: false, links: 0, skipped: 0, unread: [], absent: [] }
  const seen = new Set<string>()

  walk: for (const root of roots) {
    if (excluded(root)) {
      out.complete.push(root)
      continue
    }
    const at = await lookup(projectDir, root)
    if (at.kind === "absent") {
      out.absent.push(root)
      out.complete.push(root)
      continue
    }
    if (at.kind === "link") {
      out.links++
      continue
    }
    if (at.kind === "other") {
      out.skipped++
      continue
    }
    const candidates: Array<{ rel: string; st: Stats }> = []
    let listFull = false
    if (at.kind === "file") candidates.push({ rel: root, st: at.st })
    else {
      const queue = [root]
      while (queue.length > 0) {
        if (budget.over()) {
          out.truncated = true
          break walk
        }
        const dir = queue.shift()!
        let entries
        try {
          entries = await readdir(path.join(projectDir, dir), { withFileTypes: true })
        } catch {
          out.skipped++
          continue
        }
        entries.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
        for (const e of entries) {
          const rel = `${dir}/${e.name}`
          if (excluded(rel)) continue
          if (e.isSymbolicLink()) {
            out.links++
            continue
          }
          if (e.isDirectory()) {
            queue.push(rel)
            continue
          }
          if (!e.isFile()) {
            out.skipped++
            continue
          }
          if (seen.size + candidates.length >= lim.maxFiles) {
            // the file cap is reached while listing: hash what is listed, then stop (truncated)
            listFull = true
            queue.length = 0
            break
          }
          const f = await lookup(projectDir, rel)
          if (f.kind === "link") out.links++
          else if (f.kind === "file") candidates.push({ rel, st: f.st })
          else if (f.kind !== "absent") out.skipped++
        }
      }
    }
    for (const c of candidates) {
      if (seen.has(c.rel)) continue
      if (seen.size >= lim.maxFiles || budget.over() || budget.bytes + c.st.size > budget.maxBytes) {
        out.truncated = true
        break walk
      }
      let h: { sha256: string; bytes: number } | null
      try {
        h = await hashFile(path.join(projectDir, c.rel), c.st, budget)
      } catch {
        out.truncated = true
        break walk
      }
      seen.add(c.rel)
      if (h === null) {
        out.skipped++
        out.unread.push(c.rel)
      } else out.files.push({ path: c.rel, sha256: h.sha256, bytes: h.bytes })
    }
    if (listFull) {
      out.truncated = true
      break
    }
    out.complete.push(root)
  }
  out.files.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  return out
}

export interface InventoryWrite {
  added: number
  updated: number
  retired: number
}

/**
 * Writes an inventory into `meta_file` inside the caller's write turn: new paths inserted, changed ones updated (and
 * made active again), unchanged ones left alone. When the walk was not truncated, an active row under a completed root
 * whose file was not found becomes `obsolete` (never deleted, R-G8). Bound parameters only.
 */
export function storeInventory(db: SqliteDb, inv: InventoryResult, who: { mission: string; row: string | null; at: string }): InventoryWrite {
  const res: InventoryWrite = { added: 0, updated: 0, retired: 0 }
  const have = new Map(db.all<{ path: string; sha256: string; bytes: number; status: string }>(`SELECT "path", "sha256", "bytes", "status" FROM "meta_file"`).map((r) => [r.path, r]))
  const found = new Set<string>(inv.unread)
  for (const f of inv.files) {
    found.add(f.path)
    const old = have.get(f.path)
    if (!old) {
      db.run(`INSERT INTO "meta_file" ("path", "sha256", "bytes", "status", "mission", "mission_row", "created_at", "updated_at") VALUES (?, ?, ?, 'active', ?, ?, ?, ?)`, [
        f.path,
        f.sha256,
        f.bytes,
        who.mission,
        who.row,
        who.at,
        who.at,
      ])
      res.added++
    } else if (old.sha256 !== f.sha256 || Number(old.bytes) !== f.bytes || old.status !== "active") {
      db.run(`UPDATE "meta_file" SET "sha256" = ?, "bytes" = ?, "status" = 'active', "mission" = ?, "mission_row" = ?, "updated_at" = ? WHERE "path" = ?`, [
        f.sha256,
        f.bytes,
        who.mission,
        who.row,
        who.at,
        f.path,
      ])
      res.updated++
    }
  }
  if (!inv.truncated) {
    for (const [p, old] of have) {
      if (old.status !== "active" || found.has(p)) continue
      if (!inv.complete.some((root) => underRoot(p, root))) continue
      db.run(`UPDATE "meta_file" SET "status" = 'obsolete', "mission" = ?, "mission_row" = ?, "updated_at" = ? WHERE "path" = ?`, [who.mission, who.row, who.at, p])
      res.retired++
    }
  }
  return res
}
