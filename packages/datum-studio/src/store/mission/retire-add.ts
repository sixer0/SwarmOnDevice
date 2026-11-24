/**
 * Swarm 1.3.7 row 58: B5, re-plan by retire plus add (masterplan/01_specs_b_mc_integrity.md section 6, REC 1.2 / BC-14).
 *
 * After approval a row's agent, title, output, phase and kind are locked: a `set` holding one of them is refused
 * `ROW_REWRITE_REFUSED {row, fields}`, with or without a decision. The row is replaced instead, in one update_row call
 * with a decision: add the new row with `replaces: <old>`, repoint each live `:B` dependent of the old row, drop the old
 * row with a note. `deps`, `verification`, `size`, `model`, `ownership`, `resources`, `checks`, `review` and `note`
 * stay settable as in 1.3.6 (structural ones still need a decision; that check stays in `setRow`).
 *
 * Why (audit 02_audit_enterprise_mission.md O2, fixture T3): in rev-b the title of rows 7, 10, 11 and 13 named one role
 * while agent and output named another, and rows 3, 4, 6 were rewritten in place after approval (events 3051-3054). An
 * in-place rewrite lets title, agent and output drift apart with no trace in `derived.drift`; a replacement row is
 * judged whole by PV-06..PV-09 on add (plan-validate, row 51) and shows in drift with `replaces`.
 *
 * Pure: no store, no tx, no I/O. Store wiring (`setRow` after the FIELD_READ_ONLY check, the `replaces` patch key, the
 * `row-add` event detail, `driftOf`) is row 100; the agent guide text is row 94; next-call hints are row 68.
 */
import { StoreError } from "../errors.ts"
import { parseDep } from "./derive.ts"
import { REWRITE_LOCKED_FIELDS, type RewriteLockedField } from "./plan-rules.ts"
import type { MissionRowInput, MissionStatus, RowPatch } from "./types.ts"

export { REWRITE_LOCKED_FIELDS, type RewriteLockedField }

/** SB1 11 next-call text of `ROW_REWRITE_REFUSED` (row 68 carries it as the hint). */
/** @internal test seam */
export const ROW_REWRITE_REFUSED_TEXT =
  "after approval a row is not rewritten: add a new row with replaces: <old id>, point dependents' deps at it, then drop the old row with a note (one call, with a decision)"

/** The mission facts the guards read. */
interface RetireAddMission {
  status: MissionStatus
}

/** A stored row as the re-plan check reads it. */
/** @internal test seam */
export type RetireAddRow = Pick<MissionRowInput, "id" | "status" | "deps">

/** The locked fields a `set` holds (value not undefined, as `setRow` judges STRUCTURAL_FIELDS), in lock-list order. */
/** @internal test seam */
export function lockedFieldsIn(set: Readonly<Record<string, unknown>> | null | undefined): RewriteLockedField[] {
  if (!set || typeof set !== "object") return []
  return REWRITE_LOCKED_FIELDS.filter((f) => Object.prototype.hasOwnProperty.call(set, f) && set[f] !== undefined)
}

/**
 * B5 guard for `setRow`: null when the set may proceed, else the `ROW_REWRITE_REFUSED` error to throw. A draft mission
 * is free (PV-06..09 re-run on the row there). Any other status refuses a locked field, even when the value sent equals
 * the stored one: the spec judges what the set holds, and a no-op rewrite is no reason to send the field.
 * @internal test seam
 */
export function rewriteRefusal(m: RetireAddMission, rowId: string, set: Readonly<Record<string, unknown>> | null | undefined): StoreError | null {
  if (m.status === "draft") return null
  const fields = lockedFieldsIn(set)
  if (fields.length === 0) return null
  return new StoreError("ROW_REWRITE_REFUSED", `row ${rowId}: ${fields.join(", ")} locked after approval; ${ROW_REWRITE_REFUSED_TEXT}`, { row: rowId, fields })
}

/** Throwing form of `rewriteRefusal`, for the call at the top of `setRow`. */
export function assertNoRewrite(m: RetireAddMission, rowId: string, set: Readonly<Record<string, unknown>> | null | undefined): void {
  const e = rewriteRefusal(m, rowId, set)
  if (e) throw e
}

/**
 * Checks the `replaces` patch field (SB1 6 step 1): only with `add`, a non-empty string, not the new row itself, naming
 * an existing row of this mission. Null when the patch carries no `replaces` or it is valid.
 */
export function replacesRefusal(rows: readonly Pick<RetireAddRow, "id">[], patch: Pick<RowPatch, "id" | "add" | "replaces">): StoreError | null {
  if (patch.replaces === undefined) return null
  const r: unknown = patch.replaces
  if (typeof r !== "string" || r.length === 0) return new StoreError("SCHEMA_INVALID", "replaces must name a row id", { row: patch.id, fields: ["replaces"] })
  if (!patch.add) return new StoreError("SCHEMA_INVALID", "replaces goes with add (the new row)", { row: patch.id, fields: ["replaces"] })
  if (r === patch.id) return new StoreError("SCHEMA_INVALID", "a row does not replace itself", { row: patch.id, fields: ["replaces"] })
  if (!rows.some((x) => x.id === r)) return new StoreError("ROW_UNKNOWN", `replaces names no row of this mission: ${r}`, { row: r })
  return null
}

/** `row-add` event detail addition (ms:536): `{replaces}` when the patch carries one, else nothing. */
export function replacesDetail(patch: Pick<RowPatch, "replaces">): { replaces?: string } {
  return typeof patch.replaces === "string" && patch.replaces.length > 0 ? { replaces: patch.replaces } : {}
}

/** One replacement in a call and what it still leaves open. */
interface ReplanGap {
  /** The new row. */
  row: string
  /** The row it replaces. */
  replaces: string
  /** Live rows (not done, not dropped) whose deps after this call still hold `<replaces>:B`. */
  unrepointed: string[]
  /** True when the same call moves the old row to `dropped`. */
  oldDropped: boolean
}

/**
 * Guidance check over one update_row call (SB1 6 steps 2 and 3): for every `add` with `replaces`, which live `:B`
 * dependents of the old row are not repointed and whether the old row is dropped. The store does not refuse on this
 * (DEP_DROPPED already refuses dropping a row with live `:B` dependents); the reply and guide use it to name the step.
 * @internal test seam
 */
export function replanGaps(rows: readonly RetireAddRow[], patches: readonly Pick<RowPatch, "id" | "add" | "set" | "status" | "replaces">[]): ReplanGap[] {
  const depsAfter = new Map<string, readonly string[]>()
  const statusAfter = new Map<string, string>()
  for (const r of rows) {
    depsAfter.set(r.id, r.deps ?? [])
    statusAfter.set(r.id, r.status)
  }
  for (const p of patches) {
    if (p.add) {
      depsAfter.set(p.id, p.add.deps ?? [])
      statusAfter.set(p.id, p.add.status)
    }
    if (p.set?.deps !== undefined) depsAfter.set(p.id, p.set.deps)
    if (p.status !== undefined) statusAfter.set(p.id, p.status)
  }
  const out: ReplanGap[] = []
  for (const p of patches) {
    if (!p.add || typeof p.replaces !== "string" || p.replaces.length === 0) continue
    const old = p.replaces
    const unrepointed: string[] = []
    for (const [id, deps] of depsAfter) {
      if (id === old) continue
      const st = statusAfter.get(id)
      if (st === "done" || st === "dropped") continue
      if (deps.some((d) => d.includes(":") && parseDep(d).row === old && parseDep(d).kind === "B")) unrepointed.push(id)
    }
    out.push({ row: p.id, replaces: old, unrepointed, oldDropped: statusAfter.get(old) === "dropped" })
  }
  return out
}
