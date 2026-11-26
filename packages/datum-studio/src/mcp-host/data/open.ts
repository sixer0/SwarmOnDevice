/**
 * Swarm 1.3.7 group G row G-1c: the `studio_data_open` handler (spec G 3.1 lines 116-122; register rev 2 sections 1,
 * 2.1 rows 10 and 37, 3.1 rows 2-3, 5 rows 17-18, 6; delta placement P-7; decision C102; security R-G3, R-G6, R-G11).
 *
 * One call:
 *  1. `scanRoots` checked (at most `SCAN_ROOTS_MAX`, plain project-relative folders), then the shared preamble
 *     (preamble.ts): the call writes when it has `create` or `scanRoots`; a write needs a running row, except `create`
 *     while the mission is `draft` (S0).
 *  2. The data file of the mission, resolved per call (G-P2 `openMission`); no file and no `create` ->
 *     `DATA_DB_MISSING`. `create` builds it through G-1a's open path (never over an existing file).
 *  3. A write call reads `docs/00_register/sources.md` (`parseRegister`, no link, at most 1 MiB) and walks the
 *     `scanRoots` (inventory.ts), both outside the write queue, then takes ONE queue turn: the pending system migrations
 *     (G-1b `applySystemMigrations`, which runs the store runner's own `BEGIN IMMEDIATE`), then `meta_source` synced from
 *     the register, `meta_file` from the inventory, and with `create` the generated glossary (G-7 `writeGlossary`). The
 *     host checkpoints after the turn (G-1a).
 *  4. The reply: project-relative data path, schema version, the nine counts, glossary path, with `glossaryBlock: true`
 *     the Studio glossary block (G-7 `glossaryBlockOf`; its sha256 rides in the source line, C102), `carriedFrom` when
 *     `docs/00_register/carry.json` exists and parses (G-P1 writes it), and one Indonesian sentence.
 *
 * R-G6: the glossary block (terms and meanings) and `carriedFrom.from` are text from project files, so they come back
 * through `neutralizeDeep` and are named in `untrustedFields`; the sentence carries counts only, never a file name, a
 * source id or a path read from the project. R-G11: log lines carry codes, counts and project-relative fixed paths.
 *
 * G-9a (C107, replacing G-1c's commit-and-reopen seam): the turn of step 3 is `DataStoreHost.exclusiveMission` (C105,
 * G-4b): one queue turn without a host transaction, so the runner opens its own `BEGIN IMMEDIATE` for the system
 * migrations, and the job then runs the sync in its own `BEGIN IMMEDIATE ... COMMIT`; a throw inside it is rolled back
 * by `exclusive`, and `SQLITE_BUSY` is `DATA_BUSY` there as in `write`.
 */
import path from "node:path"
import { readSmallProjectFile } from "../../store/project-file-read.ts"
import type { SqliteDb } from "../../store/driver-types.ts"
import { isStoreError } from "../../store/errors.ts"
import { DataToolError, isDataToolError } from "../../data-store/codes.ts"
import { D0001_USER_VERSION } from "../../data-store/d0001-data-init.ts"
import type { DataStoreHost } from "../../data-store/data-host.ts"
import { DATA_FILE_REL } from "../../data-store/data-path.ts"
import { GLOSSARY_REL, glossaryBlockOf, writeGlossary } from "../../data-store/glossary.ts"
import { NAME_PATTERN } from "../../data-store/names.ts"
import { applySystemMigrations } from "../../data-store/system-migrations.ts"
import type { DataCarriedFrom, DataOpenCounts, DataOpenInput, DataOpenOutput } from "../../data-store/types.ts"
import { neutralizeDeep, untrustedFields } from "../../../vendor/scripts/studio/mcp/tool-kit"
import { parseRegister, REGISTER_FILE_READ_MAX_BYTES, REGISTER_REL_PATH, SOURCES_TABLE_HEADER, type ParsedRegister } from "../mission/register-delta.ts"
import type { MissionLog } from "../mission/tool-result.ts"
import type { DataToolHandler } from "./handlers.ts"
import { checkScanRoots, scanInventory, storeInventory, type InventoryLimits, type InventoryResult, type InventoryWrite } from "./inventory.ts"
import { dataCallPreamble, type DataMissionLookup } from "./preamble.ts"
import { backfillOpenCandidates, type BackfillOpenCandidates } from "./backfill-tool.ts"

/** Delta placement P-3: the carry record G-P1 writes last into the group's register folder. */
const CARRY_REL_PATH = "docs/00_register/carry.json"
/** G-P1 journal ids (`rehome.ts`: `rh-<ms>-<8 hex>`). */
const JOURNAL_ID_RE = /^rh-\d+-[0-9a-f]{8}$/
const ISO_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/
const LOG_SOURCE = "datum-studio-host.data.studio_data_open"

/** @internal test seam */
export interface DataOpenDeps {
  /** The host's one data store (G-P2). */
  host: DataStoreHost
  missions: DataMissionLookup
  /** Release recorded by the runner in `store_meta.created_by_release`. */
  release: string
  now?: () => number
  /** Test seam: smaller inventory caps. Default register 5 #18. */
  inventoryLimits?: Partial<InventoryLimits>
}

interface DataOpenCallContext {
  /** The calling session's file root (`HostToolSession.fileRoot`). */
  fileRoot: string
  log?: MissionLog
  correlationId?: string
}

/** The reply, with the vendor's untrusted-field markers when it carries project text (R-G6). */
export type DataOpenReply = DataOpenOutput & {
  untrusted?: true
  untrustedFields?: string[]
  untrustedNote?: string
  /** 1.3.8 row 79b (MIG 4.5): uncovered raw-data files among those just inventoried (counts only); absent when none. */
  backfillCandidates?: BackfillOpenCandidates
}

// ---- small project files: no link on the way, regular file, bounded ----
// 1.3.8 row 80 (MIG 5.4): `readSmallProjectFile` lives in store/project-file-read.ts (shared with backfill.json).

/**
 * `carriedFrom` (delta placement P-7): from `docs/00_register/carry.json` when it is a regular file that parses as the
 * P-3 record (`version` 1, `from`, `carriedAt`, `journalId`). Anything else is undefined (the reply then has no field).
 * @internal test seam
 */
export function readCarriedFrom(projectDir: string): DataCarriedFrom | undefined {
  const f = readSmallProjectFile(projectDir, CARRY_REL_PATH, REGISTER_FILE_READ_MAX_BYTES)
  if (!("text" in f)) return undefined
  let rec: unknown
  try {
    rec = JSON.parse(f.text)
  } catch {
    return undefined
  }
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return undefined
  const r = rec as Record<string, unknown>
  if (r.version !== 1) return undefined
  if (typeof r.from !== "string" || r.from === "" || r.from.length > 4096) return undefined
  if (typeof r.carriedAt !== "string" || !ISO_RE.test(r.carriedAt)) return undefined
  if (typeof r.journalId !== "string" || !JOURNAL_ID_RE.test(r.journalId)) return undefined
  return { from: r.from, carriedAt: r.carriedAt, journalId: r.journalId }
}

// ---- meta_source ----

interface SourceSync {
  added: number
  updated: number
  retired: number
  /** Register lines that are not valid Sources rows (counted only). */
  malformed: number
  /** 1.3.9 W3: the register has a `## Sources` heading, and how many source-like lines lie outside it. */
  sourcesSection: boolean
  ignored: number
}

/** 1.3.9 W4 (spec DATA B2.2): the register has no `## Sources` heading; the row format comes from D1. */
/** @internal test seam */
export const REGISTER_NO_SOURCES_SECTION_TEXT = `sources.md tidak punya judul "## Sources" (tepat begitu), jadi tidak ada sumber yang dibaca; tulis tiap sumber sebagai baris tabel di bawah judul itu: ${SOURCES_TABLE_HEADER}`
/** 1.3.9 W5 (spec DATA B2.3): source-like lines outside `## Sources`, appended after the malformed part. */
/** @internal test seam */
export const REGISTER_LINES_IGNORED_TEXT = (n: number): string => `, ${n} baris sources.md di luar "## Sources" diabaikan`

/**
 * `meta_source` synced from the parsed register inside the caller's write turn: listed sources inserted or updated
 * (and made active again), active rows no longer listed become `obsolete` (never deleted, R-G8). Bound parameters only.
 */
function syncSources(db: SqliteDb, reg: ParsedRegister, who: { mission: string; row: string | null; at: string }): SourceSync {
  const res: SourceSync = { added: 0, updated: 0, retired: 0, malformed: reg.malformed.length, sourcesSection: reg.sourcesSection, ignored: reg.ignored.length }
  const have = new Map(
    db.all<{ id: string; path: string; sha256: string; register_line: number; status: string }>(`SELECT "id", "path", "sha256", "register_line", "status" FROM "meta_source"`).map((r) => [r.id, r]),
  )
  const listed = new Set<string>()
  for (const s of reg.sources) {
    listed.add(s.id)
    const old = have.get(s.id)
    if (!old) {
      db.run(`INSERT INTO "meta_source" ("id", "path", "sha256", "register_line", "status", "mission", "mission_row", "created_at", "updated_at") VALUES (?, ?, ?, ?, 'active', ?, ?, ?, ?)`, [
        s.id,
        s.path,
        s.sha256,
        s.line,
        who.mission,
        who.row,
        who.at,
        who.at,
      ])
      res.added++
    } else if (old.path !== s.path || old.sha256 !== s.sha256 || Number(old.register_line) !== s.line || old.status !== "active") {
      db.run(`UPDATE "meta_source" SET "path" = ?, "sha256" = ?, "register_line" = ?, "status" = 'active', "mission" = ?, "mission_row" = ?, "updated_at" = ? WHERE "id" = ?`, [
        s.path,
        s.sha256,
        s.line,
        who.mission,
        who.row,
        who.at,
        s.id,
      ])
      res.updated++
    }
  }
  for (const [id, old] of have) {
    if (old.status !== "active" || listed.has(id)) continue
    db.run(`UPDATE "meta_source" SET "status" = 'obsolete', "mission" = ?, "mission_row" = ?, "updated_at" = ? WHERE "id" = ?`, [who.mission, who.row, who.at, id])
    res.retired++
  }
  return res
}

// ---- counts ----

const ZERO_COUNTS: DataOpenCounts = { sources: 0, datasets: 0, entities: 0, rows: 0, concepts: 0, promoted: 0, views: 0, openConflicts: 0, unmappedColumns: 0 }

/** The nine counts of the reply (spec 3.1); zero before D0001. The six shared with G-10a use the same SQL. */
function countOpenData(db: SqliteDb): DataOpenCounts {
  const version = Number(db.get<{ user_version: number }>("PRAGMA user_version")?.user_version ?? 0)
  if (version < D0001_USER_VERSION) return { ...ZERO_COUNTS }
  const one = (sql: string) => Number(db.get<{ n: number }>(sql)?.n ?? 0)
  const out: DataOpenCounts = {
    sources: one(`SELECT COUNT(*) AS n FROM "meta_source" WHERE "status" = 'active'`),
    datasets: one(`SELECT COUNT(*) AS n FROM "meta_dataset" WHERE "status" = 'active'`),
    entities: one(`SELECT COUNT(*) AS n FROM "meta_table" WHERE "kind" = 'entity' AND "status" = 'active'`),
    rows: 0,
    concepts: one(`SELECT COUNT(*) AS n FROM "meta_concept" WHERE "status" = 'active'`),
    promoted: one(`SELECT COUNT(*) AS n FROM "meta_concept" WHERE "status" = 'active' AND "promoted" = 1`),
    views: one(`SELECT COUNT(*) AS n FROM "meta_table" WHERE "kind" = 'view' AND "status" = 'active'`),
    openConflicts: one(`SELECT COUNT(*) AS n FROM "meta_conflict" WHERE "status" = 'open'`),
    unmappedColumns: one(
      `SELECT COUNT(*) AS n FROM "meta_column" c JOIN "meta_dataset" d ON d."name" = c."dataset" AND d."status" = 'active' WHERE NOT EXISTS (SELECT 1 FROM "meta_mapping" m WHERE m."dataset" = c."dataset" AND m."column_name" = c."column_name" AND m."status" = 'active')`,
    ),
  }
  const tables = db
    .all<{ name: string }>(`SELECT DISTINCT t."name" AS name FROM "meta_table" t JOIN "sqlite_master" s ON s."type" = 'table' AND s."name" = t."name" WHERE t."kind" = 'entity' AND t."status" = 'active' ORDER BY t."name"`)
    .map((r) => r.name)
    // spliced into SQL only as an `ent_` name of the naming standard (4.2), double-quoted (R-G1)
    .filter((name) => typeof name === "string" && name.startsWith("ent_") && NAME_PATTERN.test(name.slice(4)))
  for (const name of tables) out.rows += one(`SELECT COUNT(*) AS n FROM "${name}" WHERE "status" = 'active'`)
  return out
}

// ---- sentence ----

type RegisterOutcome = { sync: SourceSync } | { reason: "absent" | "not-file" | "too-large" | "unreadable" } | null

function mib(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1).replace(".", ",")
}

/** One plain Indonesian sentence (spec 3 common rules): counts and fixed words only, never project text (R-G6). */
function openSentence(o: {
  created: boolean
  counts: DataOpenCounts
  register: RegisterOutcome
  inventory: { result: InventoryResult; write: InventoryWrite } | null
  carried: boolean
  glossaryHandwritten: boolean
}): string {
  const c = o.counts
  const parts: string[] = []
  parts.push(o.created ? "Basis data proyek dibuat" : "Basis data proyek dibuka")
  let what = `${c.sources} sumber, ${c.datasets} dataset, ${c.entities} entitas dengan ${c.rows} baris, ${c.concepts} konsep`
  if (c.openConflicts > 0) what += `, ${c.openConflicts} konflik terbuka`
  if (c.unmappedColumns > 0) what += `, ${c.unmappedColumns} kolom belum dipetakan`
  parts.push(what)
  if (o.register) {
    if ("sync" in o.register) {
      const s = o.register.sync
      let t = `daftar sumber: ${s.added} baru, ${s.updated} diperbarui, ${s.retired} tidak lagi terdaftar`
      if (s.malformed > 0) t += `, ${s.malformed} baris sources.md tidak terbaca`
      // 1.3.9 W4/W5: fixed words plus a count (R-G6); W4 already says nothing was read, so W5 only with the heading.
      if (!s.sourcesSection) t += `; ${REGISTER_NO_SOURCES_SECTION_TEXT}`
      else if (s.ignored > 0) t += REGISTER_LINES_IGNORED_TEXT(s.ignored)
      parts.push(t)
    } else if (o.register.reason === "absent") parts.push("sources.md belum ada, jadi daftar sumber belum diisi")
    else parts.push("sources.md tidak dibaca (bukan berkas biasa atau terlalu besar), daftar sumber tidak diubah")
  }
  if (o.inventory) {
    const r = o.inventory.result
    const total = r.files.reduce((a, f) => a + f.bytes, 0)
    let t = `inventaris ${r.files.length} berkas (${mib(total)} MiB; ${o.inventory.write.added} baru, ${o.inventory.write.updated} berubah, ${o.inventory.write.retired} hilang)`
    if (r.truncated) t += ", terpotong pada batas 2 000 berkas, 64 MiB atau 10 detik"
    if (r.links > 0) t += `, ${r.links} tautan dilewati`
    parts.push(t)
  }
  if (o.carried) parts.push("basis data ini salinan dari folder asal proyek")
  if (o.glossaryHandwritten) parts.push("glossary.md ditulis tangan sehingga tidak ditimpa")
  return `${parts.join("; ")}.`
}

// ---- the handler ----

/** `studio_data_open` (spec 3.1). Refusals: `DATA_DB_MISSING`, `DATA_ROW_NOT_RUNNING`, G-1a's file codes, `PATH_OUTSIDE_ROOT`. */
/** @internal test seam */
export async function openProjectData(input: DataOpenInput, deps: DataOpenDeps, ctx: DataOpenCallContext): Promise<DataOpenReply> {
  const log = ctx.log ?? (() => {})
  const now = deps.now ?? Date.now
  const base = { mission: input.mission, correlationId: ctx.correlationId ?? null }
  try {
    const roots = checkScanRoots(input.scanRoots)
    const create = input.create === true
    const write = create || roots.length > 0
    const gate = dataCallPreamble(deps.missions, input, { write, draftCreate: create, fileRoot: ctx.fileRoot })
    const opened = deps.host.openMission(input.mission, gate.paths, { create })
    if ("missing" in opened) {
      throw new DataToolError(
        "DATA_DB_MISSING",
        "this project folder has no project database yet; call studio_data_open with create true first (S0 creates it, also while the mission is draft)",
        { mission: input.mission, path: DATA_FILE_REL },
      )
    }
    const p = deps.host.pathFor(input.mission, gate.paths)

    let register: RegisterOutcome = null
    let inventory: { result: InventoryResult; write: InventoryWrite } | null = null
    let glossaryHandwritten = false
    if (write) {
      // Read the project files outside the write queue (bounded); write their results in one turn.
      const regFile = readSmallProjectFile(p.projectDir, REGISTER_REL_PATH, REGISTER_FILE_READ_MAX_BYTES)
      const parsed = "text" in regFile ? parseRegister(regFile.text) : null
      const inv = roots.length > 0 ? await scanInventory(p.projectDir, roots, { now, ...(deps.inventoryLimits ? { limits: deps.inventoryLimits } : {}) }) : null
      const at = new Date(now()).toISOString()
      const who = { mission: input.mission, row: gate.row, at }
      const turn = await deps.host.exclusiveMission(
        input.mission,
        gate.paths,
        (db) => {
          // C107: no host transaction in this turn; the runner runs its own, then the sync runs in one of its own.
          applySystemMigrations(db, { release: deps.release, now })
          db.exec("BEGIN IMMEDIATE")
          const sync = parsed ? syncSources(db, parsed, who) : null
          const invWrite = inv ? storeInventory(db, inv, who) : null
          let handwritten = false
          if (create) {
            try {
              writeGlossary(p, db)
            } catch (e) {
              // A hand-written glossary.md is never overwritten (G-7); the create itself still stands.
              if (isDataToolError(e) && e.code === "DATA_GLOSSARY_HANDWRITTEN") handwritten = true
              else throw e
            }
          }
          db.exec("COMMIT")
          return { sync, invWrite, handwritten }
        },
        gate.row ? { row: gate.row } : {},
      )
      register = turn.value.sync ? { sync: turn.value.sync } : "reason" in regFile ? { reason: regFile.reason } : null
      inventory = inv && turn.value.invWrite ? { result: inv, write: turn.value.invWrite } : null
      glossaryHandwritten = turn.value.handwritten
    }

    const read = deps.host.readMission(input.mission, gate.paths, (db) => {
      const schemaVersion = Number(db.get<{ user_version: number }>("PRAGMA user_version")?.user_version ?? 0)
      const counts = countOpenData(db)
      const block = input.glossaryBlock === true && schemaVersion >= D0001_USER_VERSION ? glossaryBlockOf(db) : undefined
      return { schemaVersion, counts, block }
    })
    const carriedFrom = readCarriedFrom(p.projectDir)
    // 1.3.8 row 79b (MIG 4.5): the files just inventoried, reusing their sha256 (no extra walk); never a refusal.
    const backfill = inventory
      ? await backfillOpenCandidates(p.projectDir, inventory.result.files, {
          now,
          log: (level, source, err, context) =>
            log(level, `${LOG_SOURCE}.${source}`, err instanceof Error ? err.message.slice(0, 300) : source, err instanceof Error ? { ...base, ...context, stack_trace: err.stack } : { ...base, ...context }),
        })
      : null

    const reply: DataOpenReply = {
      path: DATA_FILE_REL,
      schemaVersion: read.schemaVersion,
      created: opened.created,
      counts: read.counts,
      glossaryPath: GLOSSARY_REL,
      sentence: openSentence({ created: opened.created, counts: read.counts, register, inventory, carried: carriedFrom !== undefined, glossaryHandwritten }),
    }
    const fenced: string[] = []
    if (read.block) {
      reply.glossaryBlock = neutralizeDeep(read.block) as Record<string, unknown>
      fenced.push("glossaryBlock")
    }
    if (carriedFrom) {
      reply.carriedFrom = neutralizeDeep(carriedFrom) as DataCarriedFrom
      fenced.push("carriedFrom.from")
    }
    if (fenced.length > 0) Object.assign(reply, untrustedFields(fenced))
    if (backfill) reply.backfillCandidates = backfill

    log("info", LOG_SOURCE, "project database opened", {
      ...base,
      row: gate.row,
      created: opened.created,
      schemaVersion: read.schemaVersion,
      counts: read.counts,
      sources: register && "sync" in register ? register.sync : register ? { reason: register.reason } : null,
      inventory: inventory ? { files: inventory.result.files.length, truncated: inventory.result.truncated, links: inventory.result.links, skipped: inventory.result.skipped, ...inventory.write } : null,
      carried: carriedFrom !== undefined,
      glossaryBlock: read.block !== undefined,
      backfillCandidates: backfill,
    })
    return reply
  } catch (e) {
    const code = isDataToolError(e) || isStoreError(e) ? e.code : ((e as { code?: unknown } | null)?.code as string | undefined)
    // A known refusal is logged by code only (R-G11); an unexpected error keeps its stack.
    if (typeof code === "string") log("warn", LOG_SOURCE, `refused: ${code}`, { ...base, code })
    else log("error", LOG_SOURCE, "studio_data_open failed", { ...base, code: "UNEXPECTED", stack: e instanceof Error ? e.stack : String(e) })
    throw e
  }
}

/** The handler G-9a binds: `makeDataOpen({ host, missions, release })`. */
export function makeDataOpen(deps: DataOpenDeps): DataToolHandler<"studio_data_open"> {
  return (input, ctx) => openProjectData(input, deps, { fileRoot: ctx.session.fileRoot, log: ctx.log, correlationId: ctx.correlationId })
}
