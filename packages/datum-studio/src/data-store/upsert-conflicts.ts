/**
 * Swarm 1.3.7 group G row G-5b: source conflicts of `studio_data_upsert` (spec G 3.6 lines 183-187; register rev 2
 * sections 2.1 row 9 `DATA_CONFLICT_UNKNOWN`, 3.1 row 15 `meta_conflict`, 4 "conflict" `CF-NNNNNN`; delta conflict
 * findings F-2, F-6; owner rule U14 item 4; request lines G-4b -> G-5b and G-5a -> G-5b).
 *
 * U14: a conflict is recorded, never blocks, and is never hidden by an overwrite or a delete.
 *
 * Open (`differing`, called by the upsert core inside the batch transaction): another source gives a value that
 * differs from the accepted one. The core has already kept the accepted value and written the new value as a
 * `candidate` `attr_value` row; this hook opens one `meta_conflict` row `CF-NNNNNN` (`status` `open`) naming the entity
 * row, the concept, the accepted value row (`NULL` when the accepted value is a promoted column), the candidate row and
 * the upsert that found it. Nothing blocks: the upsert carries on and counts it.
 *
 * Resolve (`resolve`, input `[{conflict, keep, reason}]`, in the call's first transaction before any record): every
 * entry is checked first, then applied; one bad entry refuses the whole call and nothing is written
 * (`DATA_CONFLICT_UNKNOWN`, `details.reason`): `unknown` (no such conflict), `resolved` (already closed), `entity`
 * (a conflict of another entity: resolve it in an upsert of that entity), `duplicate` (named twice in one call), `keep`
 * (keep is neither side of the conflict), `candidate-gone` (keep names the candidate, which is no longer a candidate).
 * `keep` is the conflict's candidate value id, or its accepted value id; when the accepted value is a promoted column
 * (no accepted row), the entity row id stands for it.
 *  - The concept lives in `attr_value` (not promoted): keeping the candidate makes it `active` (note `kept:<CF id>`) and
 *    marks the active values of that entity row and concept `obsolete` (note `rejected:<CF id>`); keeping the accepted
 *    value marks the candidate `obsolete` (note `rejected:<CF id>`).
 *  - The concept is a promoted column (also when it was promoted after the conflict opened: request G-4b -> G-5b, the
 *    column is then the accepted value): the column value at resolve time is first recorded as an `obsolete`
 *    `attr_value` row (source: the accepted row's, else the entity row's), so both sides stay on record. Keeping the
 *    candidate writes its value to the column; the candidate row and the record row become `obsolete` with notes
 *    `kept:<CF id>` / `rejected:<CF id>` (as G-4b's promote does, a promoted value lives in its column only). Keeping
 *    the accepted value leaves the column; the candidate is `rejected:`, the record row `kept:`.
 *  The conflict row becomes `resolved` with `kept_value_id` (the candidate, the accepted row, or the record row of a
 *  kept column), `reason`, `resolved_mission`, `resolved_mission_row`, `updated_at`. Nothing is deleted.
 *
 * A value a resolve rejected is not offered again: the upsert core does not write a new candidate when the same source
 * sends the same value that a resolve already rejected (`isRejectedRepeat`), so a re-import does not re-open settled
 * conflicts.
 *
 * Values travel as bound parameters; the only identifiers are the entity table and a promoted column, both built from
 * names already checked by the migrate tool and quoted through `quoteIdentifier` (R-G1). Messages and details name
 * conflict ids and reasons, never source values (R-G6, R-G11).
 */
import type { SqlValue, SqliteDb } from "../store/driver-types.ts"
import { DataToolError } from "./codes.ts"
import { NAME_PATTERN, quoteIdentifier } from "./names.ts"
import type { DataUpsertInput } from "./types.ts"
import type { DifferingValue, UpsertConflictHooks, UpsertWriteContext } from "./upsert.ts"
import { fromAttr, fromColumn, sameValue, sourceOfRef, toColumn, type TypedValue } from "./upsert-values.ts"

/** Register 4 "conflict" id. */
export const CONFLICT_ID_PATTERN = /^CF-[0-9]{6}$/
/** Notes written on the two sides of a resolved conflict (`attr_value.note`, newest first). */
export const KEPT_NOTE_PREFIX = "kept:"
export const REJECTED_NOTE_PREFIX = "rejected:"
/** Characters kept of a resolve `reason` (as an `obsolete` reason). */
export const RESOLVE_REASON_MAX = 500
/** Characters of `keep` (an `attr_value` id or an entity row id). */
export const RESOLVE_KEEP_MAX = 130

type ResolveEntry = NonNullable<DataUpsertInput["resolve"]>[number]

/** The real hooks (G-5b); `upsertData` uses them unless a test passes others. */
export const CONFLICT_HOOKS: UpsertConflictHooks = {
  differing: openConflict,
  resolve: resolveConflicts,
}

/** Checks the shape of the `resolve` input (before anything is opened); refuses `DATA_CONFLICT_UNKNOWN` `input`. */
export function checkResolveInput(list: unknown): void {
  const form = `resolve is a list of {conflict, keep, reason}: conflict CF-NNNNNN, keep the value id to keep (the candidate or the accepted value; the row id when the accepted value is a promoted column), reason 1-${RESOLVE_REASON_MAX} characters.`
  if (!Array.isArray(list)) throw new DataToolError("DATA_CONFLICT_UNKNOWN", form, { reason: "input" })
  list.forEach((e, i) => {
    const ok =
      typeof e === "object" &&
      e !== null &&
      !Array.isArray(e) &&
      typeof e.conflict === "string" &&
      CONFLICT_ID_PATTERN.test(e.conflict) &&
      typeof e.keep === "string" &&
      e.keep.length >= 1 &&
      e.keep.length <= RESOLVE_KEEP_MAX &&
      typeof e.reason === "string" &&
      e.reason.trim().length >= 1 &&
      e.reason.length <= RESOLVE_REASON_MAX
    if (!ok) throw new DataToolError("DATA_CONFLICT_UNKNOWN", `resolve entry ${i}: ${form}`, { reason: "input", entry: i })
  })
}

/**
 * True when `source` already sent value `v` for this entity row and concept and a resolve rejected it (an `obsolete`
 * row whose newest note is `rejected:CF-...`). The upsert core then writes no new candidate.
 */
export function isRejectedRepeat(db: SqliteDb, entityId: string, conceptId: string, type: string, source: string, v: TypedValue): boolean {
  return db
    .all<{ value_text: unknown; value_num: unknown; source_ref: string }>(
      `SELECT "value_text", "value_num", "source_ref" FROM "attr_value" WHERE "entity_id" = ? AND "concept_id" = ? AND "status" = 'obsolete' AND "note" LIKE 'rejected:CF-%'`,
      [entityId, conceptId],
    )
    .some((a) => sourceOfRef(a.source_ref) === source && sameValue(fromAttr(type, a), v))
}

function nextConflictId(db: SqliteDb): string {
  const last = db.get<{ id: string }>(`SELECT "id" FROM "meta_conflict" ORDER BY "id" DESC LIMIT 1`)
  const n = last ? Number(last.id.slice(3)) + 1 : 1
  if (n > 999_999) throw new Error("G-5b: the project database holds 999 999 conflicts, the most a conflict id can number")
  return `CF-${String(n).padStart(6, "0")}`
}

function openConflict(ctx: UpsertWriteContext, d: DifferingValue): boolean {
  ctx.db.run(
    `INSERT INTO "meta_conflict" ("id", "entity", "entity_id", "concept_id", "accepted_value_id", "candidate_value_id", "upsert_id", "status", "mission", "mission_row", "created_at", "updated_at") VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`,
    [nextConflictId(ctx.db), ctx.entity, d.entityId, d.conceptId, d.acceptedValueId, d.candidateValueId, ctx.upsertId, ctx.mission, ctx.row, ctx.at, ctx.at],
  )
  return true
}

interface ConflictRow {
  id: string
  entity: string
  entity_id: string
  concept_id: string
  accepted_value_id: string | null
  candidate_value_id: string
  status: string
}

interface AttrRow {
  id: string
  value_text: unknown
  value_num: unknown
  unit: string | null
  source_ref: string
  status: string
}

interface Checked {
  entry: ResolveEntry
  conflict: ConflictRow
  keepCandidate: boolean
}

function unknownConflict(reason: string, message: string, details: Record<string, unknown> = {}): DataToolError {
  return new DataToolError("DATA_CONFLICT_UNKNOWN", message, { reason, ...details })
}

function resolveConflicts(ctx: UpsertWriteContext, list: readonly ResolveEntry[]): number {
  checkResolveInput(list)
  const checked = list.map((entry, i) => checkEntry(ctx, entry, i, list))
  for (const c of checked) applyResolution(ctx, c)
  return checked.length
}

/** Every entry is checked before the first is applied, so one bad entry writes nothing. */
function checkEntry(ctx: UpsertWriteContext, entry: ResolveEntry, i: number, list: readonly ResolveEntry[]): Checked {
  if (list.findIndex((e) => e.conflict === entry.conflict) !== i) {
    throw unknownConflict("duplicate", `resolve names conflict ${entry.conflict} twice; name each conflict once.`, { conflict: entry.conflict, entry: i })
  }
  const conflict = ctx.db.get<ConflictRow>(
    `SELECT "id", "entity", "entity_id", "concept_id", "accepted_value_id", "candidate_value_id", "status" FROM "meta_conflict" WHERE "id" = ?`,
    [entry.conflict],
  )
  if (!conflict) throw unknownConflict("unknown", `conflict ${entry.conflict} is not a conflict of this project database; studio_data_open lists the open conflicts.`, { conflict: entry.conflict, entry: i })
  if (conflict.status !== "open") throw unknownConflict("resolved", `conflict ${entry.conflict} is already resolved; nothing to do.`, { conflict: entry.conflict, entry: i })
  if (conflict.entity !== ctx.entity) {
    throw unknownConflict("entity", `conflict ${entry.conflict} belongs to entity ${conflict.entity}; resolve it in a studio_data_upsert call for entity ${conflict.entity}.`, {
      conflict: entry.conflict,
      entity: conflict.entity,
      entry: i,
    })
  }
  const keepCandidate = entry.keep === conflict.candidate_value_id
  const keepAccepted = entry.keep === conflict.accepted_value_id || (conflict.accepted_value_id === null && entry.keep === conflict.entity_id)
  if (!keepCandidate && !keepAccepted) {
    throw unknownConflict(
      "keep",
      `keep of conflict ${entry.conflict} is ${conflict.candidate_value_id} (the candidate) or ${conflict.accepted_value_id ?? `${conflict.entity_id} (the promoted column)`}${conflict.accepted_value_id !== null ? " (the accepted value)" : ""}.`,
      { conflict: entry.conflict, entry: i, candidate: conflict.candidate_value_id, accepted: conflict.accepted_value_id ?? conflict.entity_id },
    )
  }
  if (keepCandidate) {
    const status = ctx.db.get<{ status: string }>(`SELECT "status" FROM "attr_value" WHERE "id" = ?`, [conflict.candidate_value_id])?.status
    if (status !== "candidate") {
      throw unknownConflict("candidate-gone", `the candidate of conflict ${entry.conflict} is no longer a candidate (it is ${status ?? "missing"}); keep the accepted value, or upsert the value again.`, {
        conflict: entry.conflict,
        entry: i,
      })
    }
  }
  return { entry, conflict, keepCandidate }
}

function note(db: SqliteDb, id: string, text: string, at: string): void {
  db.run(`UPDATE "attr_value" SET "status" = 'obsolete', "note" = CASE WHEN "note" IS NULL THEN ? ELSE ? || char(10) || "note" END, "updated_at" = ? WHERE "id" = ?`, [text, text, at, id])
}

function applyResolution(ctx: UpsertWriteContext, c: Checked): void {
  const { db, at } = ctx
  const cf = c.conflict
  const kept = `${KEPT_NOTE_PREFIX}${cf.id}`
  const rejected = `${REJECTED_NOTE_PREFIX}${cf.id}`
  const concept = db.get<{ attribute: string; type: string; unit: string | null; promoted: number }>(`SELECT "attribute", "type", "unit", "promoted" FROM "meta_concept" WHERE "id" = ?`, [cf.concept_id])
  const table = `ent_${cf.entity}`
  const column =
    concept !== undefined &&
    Number(concept.promoted) === 1 &&
    NAME_PATTERN.test(cf.entity) &&
    db.all<{ name: string }>(`SELECT name FROM pragma_table_info(?)`, [table]).some((r) => r.name === concept.attribute)
  let keptValueId: string
  if (column) {
    keptValueId = resolveColumn(ctx, c, { table, attribute: concept.attribute, type: concept.type, unit: concept.unit }, kept, rejected)
  } else if (c.keepCandidate) {
    db.run(`UPDATE "attr_value" SET "status" = 'active', "note" = CASE WHEN "note" IS NULL THEN ? ELSE ? || char(10) || "note" END, "mission" = ?, "mission_row" = ?, "updated_at" = ? WHERE "id" = ?`, [
      kept,
      kept,
      ctx.mission,
      ctx.row,
      at,
      cf.candidate_value_id,
    ])
    for (const a of db.all<{ id: string }>(`SELECT "id" FROM "attr_value" WHERE "entity_id" = ? AND "concept_id" = ? AND "status" = 'active' AND "id" <> ?`, [cf.entity_id, cf.concept_id, cf.candidate_value_id])) {
      note(db, a.id, rejected, at)
    }
    keptValueId = cf.candidate_value_id
  } else {
    note(db, cf.candidate_value_id, rejected, at)
    keptValueId = c.entry.keep
  }
  db.run(`UPDATE "meta_conflict" SET "status" = 'resolved', "kept_value_id" = ?, "reason" = ?, "resolved_mission" = ?, "resolved_mission_row" = ?, "updated_at" = ? WHERE "id" = ?`, [
    keptValueId,
    c.entry.reason.trim(),
    ctx.mission,
    ctx.row,
    at,
    cf.id,
  ])
}

/** A promoted concept: the column value is recorded as an `obsolete` row, then the kept side is in the column. */
function resolveColumn(ctx: UpsertWriteContext, c: Checked, col: { table: string; attribute: string; type: string; unit: string | null }, kept: string, rejected: string): string {
  const { db, at } = ctx
  const cf = c.conflict
  const t = quoteIdentifier(col.table)
  const ent = db.get<Record<string, unknown>>(`SELECT ${quoteIdentifier(col.attribute)} AS "v", "source_ref" FROM ${t} WHERE "id" = ?`, [cf.entity_id])
  const accepted = cf.accepted_value_id === null ? undefined : db.get<{ source_ref: string }>(`SELECT "source_ref" FROM "attr_value" WHERE "id" = ?`, [cf.accepted_value_id])
  const current = fromColumn(col.type, ent?.v)
  const numeric = col.type === "integer" || col.type === "number" || col.type === "money"
  const recordId = ctx.nextValueId()
  db.run(
    `INSERT INTO "attr_value" ("id", "entity", "entity_id", "concept_id", "value_text", "value_num", "unit", "source_ref", "note", "mission", "mission_row", "created_at", "updated_at", "status") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'obsolete')`,
    [
      recordId,
      cf.entity,
      cf.entity_id,
      cf.concept_id,
      numeric ? null : (current?.text ?? null),
      numeric ? (current?.num ?? null) : null,
      numeric ? col.unit : null,
      accepted?.source_ref ?? String(ent?.source_ref ?? cf.entity),
      c.keepCandidate ? rejected : kept,
      ctx.mission,
      ctx.row,
      at,
      at,
    ],
  )
  if (!c.keepCandidate) {
    note(db, cf.candidate_value_id, rejected, at)
    return recordId
  }
  const cand = db.get<AttrRow>(`SELECT "id", "value_text", "value_num", "unit", "source_ref", "status" FROM "attr_value" WHERE "id" = ?`, [cf.candidate_value_id])!
  const value: SqlValue = toColumn(col.type, fromAttr(col.type, cand))
  db.run(`UPDATE ${t} SET ${quoteIdentifier(col.attribute)} = ?, "mission" = ?, "mission_row" = ?, "updated_at" = ? WHERE "id" = ?`, [value, ctx.mission, ctx.row, at, cf.entity_id])
  note(db, cf.candidate_value_id, kept, at)
  return cf.candidate_value_id
}
