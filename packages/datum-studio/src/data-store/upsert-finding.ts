/**
 * Swarm 1.3.7 group G row G-5c: new source conflicts of one `studio_data_upsert` call become ONE mission finding
 * (delta conflict findings F-1..F-9; owner rule U14 item 4; register rev 2 section 5: finding id
 * `data-conflict-<upsert id>`, `CONFLICT_FINDING_SEVERITY`, reply field `finding`; request line G-5b -> G-5c).
 *
 * After the upsert's data transactions committed (F-4: two databases never share a transaction), the core calls
 * `recordConflictFindings`:
 *  - Open (F-1..F-3): the call opened `n >= 1` conflicts (`meta_conflict.upsert_id` = this call) -> one finding
 *    `data-conflict-U-NNNNNN`, severity `medium`, status `open`, `sourceRow` = `ownerRow` = the calling row, an
 *    Indonesian title with counts and the evidence `data:upsert:U-n conflicts CF-a..CF-b in <data file>` (section 3).
 *    `n = 0` writes nothing. A partial call and each resume are separate calls (own `U-` id, own finding).
 *  - Fixed (F-7): the call's `resolve` closed the last open conflict of an earlier upsert `U-n` -> finding
 *    `data-conflict-U-n` is upserted with status `fixed` (same title, rebuilt from the same `meta_conflict` rows, and
 *    the rows of `U-n`), evidence `resolved by data:upsert:U-m`. Only when `U-n` belongs to the calling mission;
 *    otherwise nothing is written and the reply says `finding <id> of <mission> not updated`. A closed mission refuses
 *    the write (MISSION_CLOSED), which is reported the same way. Partly resolved: nothing is written (stays `open`).
 *  - Never fails the upsert (F-5): every error (the data read, the store, MISSION_CLOSED, ROW_UNKNOWN, schema) is caught,
 *    the reply says `not recorded (<code>)`, one log line carries the code and counts only (R-G11). The conflicts stay
 *    in `meta_conflict`, so the Mission Control data line still counts them.
 *  - No block (F-6): nothing here refuses; no gate reads these findings or `meta_conflict` (G-14d's S9 check rule
 *    reads check runs only), and at mission `done` an open finding becomes an open item through `carryFindings`.
 *  - Dry run (F-8): `studio_data_upsert` has no dry-run input (register rev 2), so every finding follows a commit.
 *
 * The finding is written through the existing `MissionStore.recordFinding` path, in its own store transaction, with
 * the calling agent's write options (G-9a binds `conflictFindingSink` with `writeOptions(args, session)`). Texts carry
 * counts, ids and names the tool built (validated entity and concept names), never a source value (R-G6, R-G11).
 */
import type { SqliteDb } from "../store/driver-types.ts"
import type { MissionStore } from "../store/mission/mission-store.ts"
import type { MissionFinding, MissionWriteOptions } from "../store/mission/types.ts"
import type { StoreTx } from "../store/types.ts"
import type { DataLogger, DataStoreHost } from "./data-host.ts"
import { DATA_FILE_REL, type MissionPathDeps } from "./data-path.ts"
import { groupedId, upsertToken } from "./upsert-values.ts"

/** Register rev 2 section 5 (delta conflict findings F-3): a conflict is a question, not a defect. */
export const CONFLICT_FINDING_SEVERITY = "medium" as const

const FINDING_ID_PREFIX = "data-conflict-"

/** `data-conflict-<upsert id>` (F-2), e.g. `data-conflict-U-000034`. */
export function conflictFindingId(upsertId: string): string {
  return `${FINDING_ID_PREFIX}${upsertId}`
}

/** Where a conflict finding is written: one upsert of one finding of `mission` (MissionStore.recordFinding). */
export interface ConflictFindingSink {
  record(mission: string, finding: MissionFinding): Promise<unknown> | unknown
}

/** The store side G-9a binds: `recordFinding` in its own transaction, with the calling agent's write options. */
export interface ConflictFindingStore {
  transaction<T>(fn: (tx: StoreTx) => Promise<T>): Promise<T>
  readonly missions: Pick<MissionStore, "recordFinding">
}

/** G-9a: `findings: conflictFindingSink(store, writeOptions(args, ctx.session))` in the `studio_data_upsert` deps. */
export function conflictFindingSink(store: ConflictFindingStore, opts?: MissionWriteOptions): ConflictFindingSink {
  return {
    record: (mission, finding) => store.transaction(async (tx) => store.missions.recordFinding(tx, mission, finding, opts)),
  }
}

/** What the reply adds (F-5, F-7). */
export interface ConflictFindingResult {
  /** `data-conflict-U-n` when recorded; `not recorded (<code>)` when the write failed; absent when none was due. */
  finding?: string
  /** One line per finding the call's `resolve` would close: `finding <id> fixed` or `finding <id> of <mission> not updated`. */
  findingNotes: string[]
  /** One Indonesian clause per outcome for the person-facing sentence. */
  sentences: string[]
}

export interface ConflictFindingCall {
  mission: string
  row: string
  upsertId: string
  conflictsOpened: number
  /** The conflict ids this call's `resolve` closed (empty when none). */
  resolved: readonly string[]
}

export interface ConflictFindingDeps {
  host: DataStoreHost
  paths: MissionPathDeps
  findings: ConflictFindingSink
  log?: DataLogger
}

interface ConflictFacts {
  entity: string
  /** Rows of the upsert that opened the conflicts. */
  mission: string
  row: string
  ids: string[]
  concepts: string[]
}

/** The `meta_conflict` rows an upsert opened, and that upsert's mission, row and entity. */
function factsOf(db: SqliteDb, upsertId: string): ConflictFacts | undefined {
  const up = db.get<{ entity: string; mission: string; mission_row: string }>(`SELECT "entity", "mission", "mission_row" FROM "meta_upsert" WHERE "id" = ?`, [upsertId])
  if (!up) return undefined
  const rows = db.all<{ id: string; concept_id: string }>(`SELECT "id", "concept_id" FROM "meta_conflict" WHERE "upsert_id" = ? ORDER BY "id"`, [upsertId])
  if (rows.length === 0) return undefined
  return { entity: up.entity, mission: up.mission, row: up.mission_row, ids: rows.map((r) => r.id), concepts: [...new Set(rows.map((r) => r.concept_id))].sort() }
}

/** Section 3 title (Indonesian, plain). Identical for open and fixed: it is rebuilt from the same rows. */
function titleOf(f: ConflictFacts): string {
  return `Data proyek: ${groupedId(f.ids.length)} konflik nilai baru antar sumber di entitas ${f.entity} (${groupedId(f.concepts.length)} konsep, contoh ${f.concepts[0]}). Selesaikan dengan studio_data_upsert resolve; konflik tidak menahan S9 atau S10.`
}

function evidenceOf(upsertId: string, f: ConflictFacts): string {
  const first = f.ids[0]!
  const last = f.ids[f.ids.length - 1]!
  return `${upsertToken(upsertId)} conflicts ${first === last ? first : `${first}..${last}`} in ${DATA_FILE_REL}`
}

function codeOf(e: unknown): string {
  const code = (e as { code?: unknown } | null)?.code
  return typeof code === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(code) ? code : "INTERNAL"
}

/**
 * F-1..F-8, after the upsert committed. Never throws (F-5). Without conflicts opened or resolved it reads nothing.
 */
export async function recordConflictFindings(call: ConflictFindingCall, deps: ConflictFindingDeps): Promise<ConflictFindingResult> {
  const out: ConflictFindingResult = { findingNotes: [], sentences: [] }
  if (call.conflictsOpened <= 0 && call.resolved.length === 0) return out
  const warn = (stage: string, code: string, extra: Record<string, unknown>) =>
    deps.log?.("warn", "upsertConflictFinding", null, { mission: call.mission, row: call.row, upsertId: call.upsertId, stage, code, ...extra })

  let opened: ConflictFacts | undefined
  let closed: { upsertId: string; facts: ConflictFacts }[] = []
  try {
    const read = deps.host.readMission(call.mission, deps.paths, (db) => {
      const own = call.conflictsOpened > 0 ? factsOf(db, call.upsertId) : undefined
      const done: { upsertId: string; facts: ConflictFacts }[] = []
      if (call.resolved.length > 0) {
        const marks = call.resolved.map(() => "?").join(", ")
        const owners = db.all<{ upsert_id: string }>(`SELECT DISTINCT "upsert_id" FROM "meta_conflict" WHERE "id" IN (${marks}) ORDER BY "upsert_id"`, [...call.resolved])
        for (const { upsert_id } of owners) {
          const open = db.get<{ n: number }>(`SELECT count(*) AS "n" FROM "meta_conflict" WHERE "upsert_id" = ? AND "status" = 'open'`, [upsert_id])
          if (Number(open?.n ?? 0) > 0) continue // partly resolved: the finding stays open, untouched (F-7)
          const facts = factsOf(db, upsert_id)
          if (facts) done.push({ upsertId: upsert_id, facts })
        }
      }
      return { own, done }
    })
    opened = read.own
    closed = read.done
  } catch (e) {
    const code = codeOf(e)
    warn("read", code, { conflictsOpened: call.conflictsOpened, resolved: call.resolved.length })
    if (call.conflictsOpened > 0) {
      out.finding = `not recorded (${code})`
      out.sentences.push(`temuan konflik belum tercatat di misi (${code}); konfliknya tetap tersimpan di basis data proyek`)
    }
    return out
  }

  if (call.conflictsOpened > 0) {
    const id = conflictFindingId(call.upsertId)
    try {
      if (!opened) throw Object.assign(new Error("no meta_conflict row names this upsert"), { code: "INTERNAL" })
      await deps.findings.record(call.mission, {
        id,
        severity: CONFLICT_FINDING_SEVERITY,
        title: titleOf(opened),
        sourceRow: call.row,
        ownerRow: call.row,
        status: "open",
        evidence: evidenceOf(call.upsertId, opened),
      })
      out.finding = id
      out.sentences.push(`temuan ${id} dicatat di misi`)
    } catch (e) {
      const code = codeOf(e)
      warn("open", code, { finding: id, conflicts: opened?.ids.length ?? call.conflictsOpened })
      out.finding = `not recorded (${code})`
      out.sentences.push(`temuan konflik belum tercatat di misi (${code}); konfliknya tetap tersimpan di basis data proyek`)
    }
  }

  for (const c of closed) {
    const id = conflictFindingId(c.upsertId)
    if (c.facts.mission !== call.mission) {
      out.findingNotes.push(`finding ${id} of ${c.facts.mission} not updated`)
      continue
    }
    try {
      await deps.findings.record(call.mission, {
        id,
        severity: CONFLICT_FINDING_SEVERITY,
        title: titleOf(c.facts),
        sourceRow: c.facts.row,
        ownerRow: c.facts.row,
        status: "fixed",
        evidence: `resolved by ${upsertToken(call.upsertId)}`,
      })
      out.findingNotes.push(`finding ${id} fixed`)
      out.sentences.push(`temuan ${id} selesai`)
    } catch (e) {
      const code = codeOf(e)
      warn("fixed", code, { finding: id, conflicts: c.facts.ids.length })
      out.findingNotes.push(`finding ${id} of ${call.mission} not updated (${code})`)
    }
  }
  return out
}
