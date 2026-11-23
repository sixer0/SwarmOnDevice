/**
 * 1.3.7 row 52 (A4 store half): fan-out rows with tracked children.
 * Spec: masterplan/01_specs_b_mc_integrity.md section 7, as amended by masterplan/01_specs_reconciliation.md RC-5.
 * Table: `mission_row_child` of migration 0012 (`child_id COLLATE NOCASE`, closed-mission insert trigger).
 *
 * - Patch shape (RC-5, SB1): `{id, label?, status?, output?, note?}`. A new id inserts `pending`; `status` moves it.
 *   Moves: `pending -> running -> done`, `pending | running -> dropped` (needs a note). Anything else refuses
 *   `STATUS_TRANSITION` with `details.child`. A patch to the child's current status is no move (idempotent).
 * - Id (RC-5): `CHILD_ID_RE` (letters, digits, `-`, 1-40, no leading `-`), stored as given and unique without regard
 *   to case. A patch whose id names an existing child in another case (`f-a1` for `F-A1`) is refused `SCHEMA_INVALID`
 *   with `details.existing`: the id is one id and must be written as stored, so register and narrative keep one spelling.
 * - Cap (RC-5): at most `MISSION_ROW_CHILDREN_MAX` (40) patches per call and 40 children per row; over the cap refuses
 *   `SCHEMA_INVALID` with pointer `/children`.
 * - Parent: a child is declared while its parent row is `pending` or `running`, and moves only while the parent is
 *   `running`. A parent `done` or `dropped` refuses `ROW_CLOSED`; a status move under a `pending` parent refuses
 *   `STATUS_TRANSITION` with `details.parent`.
 * - Done: a child started in the same job (same `StoreTx.id`) refuses `DONE_WITHOUT_START` (the B2 job rule). The B2
 *   output evidence check is a seam (`ApplyChildrenOptions.evidence`): row 55 writes `rowOutputEvidence`, row 100
 *   passes it in, with the child's `time_started` as `startAt`.
 * - Close rule (RC-5): `checkChildrenClosed` refuses `CHILDREN_OPEN` while a child is `pending` or `running`
 *   (`reason: "open"`), and when every child is `dropped` (`reason: "all-dropped"`: the parent should be dropped itself).
 *   A row without children passes.
 * - Events: `verb: "row-change"`, `detail: {child, from, to}` (insert: `from: null`; field-only change: `fields`). The
 *   detail carries no `fields` for a status move, so the drift read (mission-store `driftOf`) skips child events.
 *
 * Pure store module: no mission-store.ts or mission-tools.ts wiring (rows 92, 100, 104). Callers own the transaction;
 * a refusal throws and leaves rollback to the caller (the update_row savepoint, mt:603-608).
 */
import { StoreError } from "../errors.ts"
import type { StoreTx } from "../types.ts"
import type { MissionReader } from "./mission-store.ts"
import { CHILD_ID_RE, MISSION_ROW_CHILDREN_MAX } from "./plan-rules.ts"
import { assertActor } from "./validate.ts"

export const CHILD_STATUSES = ["pending", "running", "done", "dropped"] as const
export type ChildStatus = (typeof CHILD_STATUSES)[number]

/** One entry of `rowPatch.children` (RC-5). */
export interface ChildPatch {
  id: string
  label?: string
  status?: ChildStatus
  output?: string
  note?: string
}

/** A stored child (read model for `get` with `include: ["children"]`, row 100/104). */
export interface RowChild {
  id: string
  label?: string
  status: ChildStatus
  output?: string
  note?: string
  timeCreated: string
  timeUpdated: string
  timeStarted?: string
  timeFinished?: string
}

export interface ChildrenCount {
  total: number
  done: number
  dropped: number
  running: number
}

/** What the B2 evidence seam is given for a child `done` (output as stored or patched; startAt = child time_started). */
export interface ChildEvidenceInput {
  mission: string
  row: string
  child: string
  output: string
  startAt: number
}

export interface ApplyChildrenOptions {
  /** Row 55/100 seam: throws (OUTPUT_MISSING / OUTPUT_STALE) when the child's output gives no proof of work. */
  evidence?: (q: MissionReader, input: ChildEvidenceInput) => void
}

export interface ChildChange {
  child: string
  from: ChildStatus | null
  to: ChildStatus
  fields?: string[]
}

/** Open ids listed in a CHILDREN_OPEN refusal; the rest is counted in `more`. */
export const CHILDREN_OPEN_LIST_MAX = 20

const LABEL_MAX = 300
const TEXT_MAX = 4000
const PATCH_KEYS = new Set(["id", "label", "status", "output", "note"])
const DEFAULT_ACTOR = "swarm"

/** Allowed moves (RC-5 / SB1 7); same-status is no move and is handled before this table. */
const MOVES: Record<ChildStatus, readonly ChildStatus[]> = {
  pending: ["running", "dropped"],
  running: ["done", "dropped"],
  done: [],
  dropped: [],
}

interface ChildDbRow {
  child_id: string
  label: string | null
  status: ChildStatus
  output: string | null
  note: string | null
  time_created: number
  time_updated: number
  time_started: number | null
  time_finished: number | null
}

/** Children started per job: one job is one StoreTx (B2 DONE_WITHOUT_START, spec 4.2 applied to children). */
let startedInJob: { txId: string; keys: Set<string> } | null = null

function schemaInvalid(pointer: string, message: string, extra: Record<string, unknown> = {}): StoreError {
  return new StoreError("SCHEMA_INVALID", `children: ${message}`, { at: "children", pointer, issues: [{ path: pointer, keyword: "children", message }], ...extra })
}

function textOk(v: unknown, max: number): boolean {
  return typeof v === "string" && v.length >= 1 && v.length <= max
}

/** Shape check of the whole patch list before any write (cap, keys, id pattern, field lengths, status words). */
export function assertChildPatches(patches: unknown): asserts patches is ChildPatch[] {
  if (!Array.isArray(patches)) throw schemaInvalid("/children", "must be an array")
  if (patches.length > MISSION_ROW_CHILDREN_MAX) throw schemaInvalid("/children", `at most ${MISSION_ROW_CHILDREN_MAX} children per call`, { max: MISSION_ROW_CHILDREN_MAX })
  patches.forEach((p, i) => {
    const at = `/children/${i}`
    if (!p || typeof p !== "object" || Array.isArray(p)) throw schemaInvalid(at, "must be an object")
    const o = p as Record<string, unknown>
    for (const k of Object.keys(o)) if (!PATCH_KEYS.has(k)) throw schemaInvalid(`${at}/${k}`, `unknown field ${k}`)
    if (typeof o.id !== "string" || !CHILD_ID_RE.test(o.id)) throw schemaInvalid(`${at}/id`, `id must match ${CHILD_ID_RE.source}`)
    if (o.label !== undefined && !textOk(o.label, LABEL_MAX)) throw schemaInvalid(`${at}/label`, `label must be 1-${LABEL_MAX} characters`)
    if (o.output !== undefined && !textOk(o.output, TEXT_MAX)) throw schemaInvalid(`${at}/output`, `output must be 1-${TEXT_MAX} characters`)
    if (o.note !== undefined && !textOk(o.note, TEXT_MAX)) throw schemaInvalid(`${at}/note`, `note must be 1-${TEXT_MAX} characters`)
    if (o.status !== undefined && !(CHILD_STATUSES as readonly unknown[]).includes(o.status)) throw schemaInvalid(`${at}/status`, `status must be one of ${CHILD_STATUSES.join(", ")}`)
  })
}

function event(tx: StoreTx, mission: string, row: string, actor: string, detail: Record<string, unknown>): void {
  tx.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, from_status, to_status, decision_id, detail, time_created) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)", [
    mission,
    row,
    actor,
    "row-change",
    null,
    null,
    null,
    JSON.stringify(detail),
    tx.now,
  ])
}

function childDb(q: MissionReader, mission: string, row: string, id: string): ChildDbRow | undefined {
  // child_id is COLLATE NOCASE: '=' matches F-A1 and f-a1 alike
  return q.get<ChildDbRow>("SELECT * FROM mission_row_child WHERE mission_id = ? AND row_id = ? AND child_id = ?", [mission, row, id])
}

/**
 * Apply `rowPatch.children` to row `rowId` of `mission`, in order, inside the caller's job. Returns the changes made
 * (empty entries are not listed). Throws on the first refusal; nothing is rolled back here.
 */
export function applyChildren(tx: StoreTx, mission: string, rowId: string, patches: readonly ChildPatch[], actor: string = DEFAULT_ACTOR, opts: ApplyChildrenOptions = {}): ChildChange[] {
  assertActor(actor)
  assertChildPatches(patches)
  const m = tx.get<{ status: string }>("SELECT status FROM mission WHERE id = ?", [mission])
  if (!m) throw new StoreError("MISSION_NOT_FOUND", "unknown mission", { mission })
  if (m.status === "done" || m.status === "cancelled") throw new StoreError("MISSION_CLOSED", `mission is ${m.status}`, { mission, status: m.status })
  const parent = tx.get<{ status: string }>("SELECT status FROM mission_row WHERE mission_id = ? AND row_id = ?", [mission, rowId])
  if (!parent) throw new StoreError("ROW_UNKNOWN", "unknown row", { mission, row: rowId })
  if (parent.status === "done" || parent.status === "dropped") throw new StoreError("ROW_CLOSED", `row is ${parent.status}; its children are closed`, { mission, row: rowId, status: parent.status })

  // cap over the row: existing children plus new distinct ids (case-insensitive)
  const existing = tx.all<{ child_id: string }>("SELECT child_id FROM mission_row_child WHERE mission_id = ? AND row_id = ?", [mission, rowId]).map((c) => c.child_id.toLowerCase())
  const total = new Set([...existing, ...patches.map((p) => p.id.toLowerCase())]).size
  if (total > MISSION_ROW_CHILDREN_MAX) throw schemaInvalid("/children", `at most ${MISSION_ROW_CHILDREN_MAX} children per row (would be ${total})`, { max: MISSION_ROW_CHILDREN_MAX, row: rowId })

  if (!startedInJob || startedInJob.txId !== tx.id) startedInJob = { txId: tx.id, keys: new Set() }
  const jobKey = (child: string) => `${mission}\u0000${rowId}\u0000${child.toLowerCase()}`
  const changes: ChildChange[] = []

  patches.forEach((p, i) => {
    let c = childDb(tx, mission, rowId, p.id)
    if (c && c.child_id !== p.id) throw schemaInvalid(`/children/${i}/id`, `id ${p.id} is child ${c.child_id} of row ${rowId}; write it as stored`, { row: rowId, child: p.id, existing: c.child_id })
    if (!c) {
      tx.run("INSERT INTO mission_row_child (mission_id, row_id, child_id, label, status, output, note, time_created, time_updated) VALUES (?, ?, ?, ?, 'pending', ?, ?, ?, ?)", [mission, rowId, p.id, p.label ?? null, p.output ?? null, p.note ?? null, tx.now, tx.now])
      event(tx, mission, rowId, actor, { child: p.id, from: null, to: "pending" })
      changes.push({ child: p.id, from: null, to: "pending" })
      c = childDb(tx, mission, rowId, p.id)!
    } else {
      const fields = (["label", "output", "note"] as const).filter((f) => p[f] !== undefined && p[f] !== c![f])
      if (fields.length) {
        if (c.status === "done" || c.status === "dropped") throw new StoreError("STATUS_TRANSITION", `child ${c.child_id} is ${c.status}; it does not change`, { mission, row: rowId, child: c.child_id, from: c.status, fields })
        tx.run(`UPDATE mission_row_child SET ${fields.map((f) => `${f} = ?`).join(", ")}, time_updated = ? WHERE mission_id = ? AND row_id = ? AND child_id = ?`, [...fields.map((f) => p[f]!), tx.now, mission, rowId, c.child_id])
        event(tx, mission, rowId, actor, { child: c.child_id, from: c.status, to: c.status, fields })
        changes.push({ child: c.child_id, from: c.status, to: c.status, fields })
        c = childDb(tx, mission, rowId, c.child_id)!
      }
    }

    const to = p.status
    if (to === undefined || to === c.status) return
    const from = c.status
    if (parent.status !== "running") throw new StoreError("STATUS_TRANSITION", `row ${rowId} is ${parent.status}; children move only while their row is running`, { mission, row: rowId, child: c.child_id, parent: parent.status, from, to })
    if (!MOVES[from].includes(to)) throw new StoreError("STATUS_TRANSITION", `child ${c.child_id}: ${from} -> ${to} is not allowed`, { mission, row: rowId, child: c.child_id, from, to })
    if (to === "dropped" && p.note === undefined) throw new StoreError("STATUS_TRANSITION", `child ${c.child_id}: dropped needs a note`, { mission, row: rowId, child: c.child_id, from, to, missing: "note" })
    if (to === "done") {
      if (startedInJob!.keys.has(jobKey(c.child_id))) throw new StoreError("DONE_WITHOUT_START", `child ${c.child_id} started in this same call: close it with done in a later call, after its output exists`, { row: rowId, child: c.child_id })
      if (opts.evidence && c.output !== null && c.time_started !== null) opts.evidence(tx, { mission, row: rowId, child: c.child_id, output: c.output, startAt: c.time_started })
    }
    const started = to === "running" ? tx.now : c.time_started
    const finished = to === "done" || to === "dropped" ? tx.now : null
    tx.run("UPDATE mission_row_child SET status = ?, time_started = ?, time_finished = ?, time_updated = ? WHERE mission_id = ? AND row_id = ? AND child_id = ?", [to, started, finished, tx.now, mission, rowId, c.child_id])
    if (to === "running") startedInJob!.keys.add(jobKey(c.child_id))
    event(tx, mission, rowId, actor, { child: c.child_id, from, to })
    changes.push({ child: c.child_id, from, to })
  })

  if (changes.length) tx.run("UPDATE mission SET time_updated = ? WHERE id = ?", [tx.now, mission])
  return changes
}

/**
 * Close check for row `rowId` (closeChecks order: after checkOutputFresh, before checkKnowledgeConsulted; wired by
 * row 92/100). No children: passes. Any child pending or running: CHILDREN_OPEN reason "open". Every child dropped:
 * CHILDREN_OPEN reason "all-dropped".
 */
export function checkChildrenClosed(q: MissionReader, mission: string, rowId: string): void {
  const kids = q.all<{ child_id: string; status: ChildStatus }>("SELECT child_id, status FROM mission_row_child WHERE mission_id = ? AND row_id = ? ORDER BY time_created, child_id", [mission, rowId])
  if (kids.length === 0) return
  const open = kids.filter((k) => k.status === "pending" || k.status === "running").map((k) => k.child_id)
  if (open.length) {
    const listed = open.slice(0, CHILDREN_OPEN_LIST_MAX)
    throw new StoreError("CHILDREN_OPEN", `row ${rowId} has ${open.length} open children: close or drop each one, then retry done`, {
      row: rowId,
      open: listed,
      ...(open.length > listed.length ? { more: open.length - listed.length } : {}),
      reason: "open",
    })
  }
  if (!kids.some((k) => k.status === "done")) throw new StoreError("CHILDREN_OPEN", `every child of row ${rowId} is dropped: drop the row itself instead of closing it done`, { row: rowId, open: [], reason: "all-dropped" })
}

const iso = (ms: number | null): string | undefined => (ms === null ? undefined : new Date(Number(ms)).toISOString())

/** Children of one row, in declaration order (for `get` with `include: ["children"]`). */
export function listChildren(q: MissionReader, mission: string, rowId: string): RowChild[] {
  return q.all<ChildDbRow>("SELECT * FROM mission_row_child WHERE mission_id = ? AND row_id = ? ORDER BY time_created, child_id", [mission, rowId]).map((c) => {
    const out: RowChild = { id: c.child_id, status: c.status, timeCreated: iso(c.time_created)!, timeUpdated: iso(c.time_updated)! }
    if (c.label !== null) out.label = c.label
    if (c.output !== null) out.output = c.output
    if (c.note !== null) out.note = c.note
    if (c.time_started !== null) out.timeStarted = iso(c.time_started)
    if (c.time_finished !== null) out.timeFinished = iso(c.time_finished)
    return out
  })
}

/** `derived.children`: counts per row that has children (rows without children are absent). */
export function childrenCounts(q: MissionReader, mission: string): Record<string, ChildrenCount> {
  const out: Record<string, ChildrenCount> = {}
  for (const r of q.all<{ row_id: string; total: number; done: number; dropped: number; running: number }>(
    `SELECT row_id, count(*) AS total, sum(status = 'done') AS done, sum(status = 'dropped') AS dropped, sum(status = 'running') AS running
       FROM mission_row_child WHERE mission_id = ? GROUP BY row_id ORDER BY row_id`,
    [mission],
  ))
    out[r.row_id] = { total: Number(r.total), done: Number(r.done), dropped: Number(r.dropped), running: Number(r.running) }
  return out
}
