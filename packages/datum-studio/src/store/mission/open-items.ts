/**
 * Swarm 1.3.7 row 57 (B4): the mission-level open-item register, table `mission_open_item` (migration 0012).
 *
 * Sources: masterplan/01_specs_b_mc_integrity.md section 5 (B4: `addOpenItem`, `closeOpenItem`, `carryFindings`,
 * `listOpenItems`, the reply line of 5.2) and 8.1 (DDL); 01_specs_b_sync_revision.md 3.1 (`carried_from`: a
 * parent-linked create copies the parent's open items); research/04_security_impact.md 3.4 **R-03** and
 * 01_specs_reconciliation.md line 189: an `owner` item (a to-do of the person) is closed only by an attested caller
 * (`opts.attested === true`, set by the host per request) or with a `by: user` decision whose provenance is NULL (an
 * attested Mission Control answer). A chat-provenance decision (B8, unattested) or a controller decision is refused
 * SESSION_NOT_ATTESTED.
 *
 * Pure module: every function takes the caller's transaction (`OpenItemTx`, a structural subset of `StoreTx`) and
 * writes only `mission_open_item` and `mission_event` (verb `finding`, no new verb). It is not wired into
 * mission-store.ts here: row 103 calls `carryFindings` in `setStatus` (to done, before the status UPDATE) and
 * `carryParentItems` in `create` with a parent; row 106 exposes add/close through `studio_mission_record_finding`.
 */
import { StoreError, type StoreErrorCode } from "../errors.ts"
import type { SqlParam } from "../driver-types.ts"
import type { MissionOpenItem, OpenItemOwner } from "./types.ts"

/** What the module needs of a transaction: `StoreTx` satisfies it. */
/** @internal test seam */
export interface OpenItemTx {
  readonly now: number
  run(sql: string, params?: readonly SqlParam[]): unknown
  get<T = Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): T | undefined
  all<T = Record<string, unknown>>(sql: string, params?: readonly SqlParam[]): T[]
}
type OpenItemReader = Pick<OpenItemTx, "get" | "all">

interface OpenItemWriteOptions {
  /** event actor; default `swarm` (the store's DEFAULT_ACTOR) */
  actor?: string
  /** set by the host per request from the attested Mission Control session, never from tool arguments */
  attested?: boolean
}

export interface NewOpenItem {
  text: string
  owner: OpenItemOwner
  /** required when `owner` is `row`; must be a row of the mission */
  row?: string
  /** a finding of the mission the item stands for */
  finding?: string
}

export interface OpenItemClose {
  /** 1-4000 characters */
  note: string
  /** a decision of the mission; for an `owner` item without attestation it must be `by: user` with NULL provenance */
  decision?: string
}

const OPEN_ITEM_TEXT_MAX = 1000
const OPEN_ITEM_NOTE_MAX = 4000
/** Items named in the reply line of spec B1 5.2 before the rest is given as a count. */
/** @internal test seam */
export const OPEN_ITEMS_LINE_MAX = 5
/** `I-<n>` with n >= 1 and at most 7 characters in all (DDL CHECK). */
const ITEM_ID_RE = /^I-[1-9][0-9]{0,4}$/
const DEFAULT_ACTOR = "swarm"

interface ItemDbRow {
  mission_id: string
  item_id: string
  text: string
  owner_party: OpenItemOwner
  source_row: string | null
  source_finding: string | null
  carried_from: string | null
  status: "open" | "closed"
  close_note: string | null
  decision_id: string | null
  time_created: number
  time_closed: number | null
}

const iso = (ms: number): string => new Date(Number(ms)).toISOString()

function err(code: StoreErrorCode, message: string, details?: Record<string, unknown>): StoreError {
  return new StoreError(code, message, details)
}

function toItem(r: ItemDbRow): MissionOpenItem {
  const out: MissionOpenItem = { id: r.item_id, text: r.text, owner: r.owner_party, status: r.status, createdAt: iso(r.time_created) }
  if (r.source_row !== null) out.row = r.source_row
  if (r.source_finding !== null) out.finding = r.source_finding
  if (r.close_note !== null) out.note = r.close_note
  if (r.decision_id !== null) out.decision = r.decision_id
  if (r.carried_from !== null) out.carriedFrom = r.carried_from
  if (r.time_closed !== null) out.closedAt = iso(r.time_closed)
  return out
}

function missionStatus(q: OpenItemReader, mission: string): string {
  const m = q.get<{ status: string }>("SELECT status FROM mission WHERE id = ?", [mission])
  if (!m) throw err("MISSION_NOT_FOUND", "unknown mission", { mission })
  return m.status
}

function requireOpenMission(q: OpenItemReader, mission: string): void {
  const status = missionStatus(q, mission)
  if (status === "done" || status === "cancelled") throw err("MISSION_CLOSED", `mission is ${status}`, { mission, status })
}

function itemRow(q: OpenItemReader, mission: string, id: string): ItemDbRow | undefined {
  return q.get<ItemDbRow>("SELECT * FROM mission_open_item WHERE mission_id = ? AND item_id = ?", [mission, id])
}

/** Next `I-<n>`: one past the highest number of the mission (numeric, so I-10 follows I-9). */
function nextId(q: OpenItemReader, mission: string): string {
  const r = q.get<{ n: number | null }>("SELECT max(CAST(substr(item_id, 3) AS INTEGER)) AS n FROM mission_open_item WHERE mission_id = ?", [mission])
  return `I-${(r?.n ?? 0) + 1}`
}

function text(value: unknown, max: number, field: string, mission: string): string {
  if (typeof value !== "string" || value.trim().length === 0 || value.length > max) throw err("SCHEMA_INVALID", `${field} must be 1-${max} characters`, { mission, field })
  return value
}

function event(tx: OpenItemTx, mission: string, actor: string | undefined, decision: string | null, detail: Record<string, unknown>): void {
  tx.run("INSERT INTO mission_event (mission_id, row_id, actor, verb, from_status, to_status, decision_id, detail, time_created) VALUES (?, NULL, ?, 'finding', NULL, NULL, ?, ?, ?)", [
    mission,
    actor ?? DEFAULT_ACTOR,
    decision,
    JSON.stringify(detail),
    tx.now,
  ])
}

/** Inserts one item (no checks beyond the DDL); the callers check. */
function insert(tx: OpenItemTx, mission: string, v: { text: string; owner: OpenItemOwner; row?: string; finding?: string; carriedFrom?: string }, opts?: OpenItemWriteOptions): MissionOpenItem {
  const id = nextId(tx, mission)
  tx.run(
    "INSERT INTO mission_open_item (mission_id, item_id, text, owner_party, source_row, source_finding, carried_from, status, time_created) VALUES (?, ?, ?, ?, ?, ?, ?, 'open', ?)",
    [mission, id, v.text, v.owner, v.row ?? null, v.finding ?? null, v.carriedFrom ?? null, tx.now],
  )
  const detail: Record<string, unknown> = { openItem: id, action: "open", owner: v.owner }
  if (v.row !== undefined) detail.row = v.row
  if (v.finding !== undefined) detail.finding = v.finding
  if (v.carriedFrom !== undefined) detail.carriedFrom = v.carriedFrom
  event(tx, mission, opts?.actor, null, detail)
  return toItem(itemRow(tx, mission, id)!)
}

/** Opens an item on an open mission (spec B1 5.1). */
export function addOpenItem(tx: OpenItemTx, mission: string, input: NewOpenItem, opts?: OpenItemWriteOptions): MissionOpenItem {
  requireOpenMission(tx, mission)
  const body = text(input.text, OPEN_ITEM_TEXT_MAX, "text", mission)
  if (input.owner !== "row" && input.owner !== "owner") throw err("SCHEMA_INVALID", "owner must be row or owner", { mission, field: "owner" })
  if (input.owner === "row" && (typeof input.row !== "string" || input.row.length === 0)) throw err("SCHEMA_INVALID", "a row item names its row", { mission, field: "row" })
  if (input.row !== undefined && !tx.get("SELECT 1 AS x FROM mission_row WHERE mission_id = ? AND row_id = ?", [mission, input.row])) {
    throw err("ROW_UNKNOWN", "unknown row", { mission, row: input.row })
  }
  if (input.finding !== undefined && !tx.get("SELECT 1 AS x FROM mission_finding WHERE mission_id = ? AND finding_id = ?", [mission, input.finding])) {
    throw err("NOT_FOUND", "unknown finding", { mission, finding: input.finding })
  }
  return insert(tx, mission, { text: body, owner: input.owner, row: input.row, finding: input.finding }, opts)
}

/**
 * Closes an item. Works on a done mission (an owner to-do outlives the mission), so only the mission's existence is
 * checked. A closed item is refused OPEN_ITEM_CLOSED (the 0012 trigger is the backstop).
 */
export function closeOpenItem(tx: OpenItemTx, mission: string, id: string, input: OpenItemClose, opts?: OpenItemWriteOptions): MissionOpenItem {
  missionStatus(tx, mission)
  const cur = ITEM_ID_RE.test(id) ? itemRow(tx, mission, id) : undefined
  if (!cur) throw err("NOT_FOUND", "unknown open item", { mission, item: id })
  if (cur.status !== "open") throw err("OPEN_ITEM_CLOSED", "the item is already closed", { mission, item: id })
  const note = text(input.note, OPEN_ITEM_NOTE_MAX, "note", mission)
  let dec: { by: string; provenance: string | null } | undefined
  if (input.decision !== undefined) {
    dec = tx.get<{ by: string; provenance: string | null }>("SELECT by, provenance FROM mission_decision WHERE mission_id = ? AND decision_id = ?", [mission, input.decision])
    if (!dec) throw err("DECISION_UNKNOWN", "decision is not recorded in this mission", { mission, decision: input.decision })
  }
  const attested = opts?.attested === true
  if (cur.owner_party === "owner" && !attested) {
    // SEC R-03: without attestation only a by: user decision of NULL provenance (an attested Mission Control answer)
    // proves the person closed their own to-do. A chat answer (provenance 'chat') or a controller decision does not.
    const reason = !dec ? "not-attested" : dec.by !== "user" ? "decision-not-user" : dec.provenance !== null ? `decision-${dec.provenance}` : undefined
    if (reason !== undefined) {
      throw err("SESSION_NOT_ATTESTED", "an owner item is closed only from Mission Control in the Swarm app (attested session) or with the person's attested decision", {
        mission,
        item: id,
        ...(input.decision !== undefined ? { decision: input.decision } : {}),
        reason,
      })
    }
  }
  tx.run("UPDATE mission_open_item SET status = 'closed', close_note = ?, decision_id = ?, time_closed = ? WHERE mission_id = ? AND item_id = ?", [
    note,
    input.decision ?? null,
    tx.now,
    mission,
    id,
  ])
  event(tx, mission, opts?.actor, input.decision ?? null, { openItem: id, action: "close", owner: cur.owner_party, attested })
  return toItem(itemRow(tx, mission, id)!)
}

/**
 * At `set_status done`, before the status UPDATE (the closed-mission insert trigger refuses after): every finding with
 * status `open` or `deferred` that has no open item yet becomes a row item (`row = owner_row ?? source_row`, text = the
 * finding title). Returns the items it opened.
 */
export function carryFindings(tx: OpenItemTx, mission: string, opts?: OpenItemWriteOptions): MissionOpenItem[] {
  requireOpenMission(tx, mission)
  const findings = tx.all<{ finding_id: string; title: string; source_row: string; owner_row: string | null }>(
    `SELECT f.finding_id, f.title, f.source_row, f.owner_row FROM mission_finding f
     WHERE f.mission_id = ? AND f.status IN ('open','deferred')
       AND NOT EXISTS (SELECT 1 FROM mission_open_item i WHERE i.mission_id = f.mission_id AND i.source_finding = f.finding_id AND i.status = 'open')
     ORDER BY f.time_created, f.finding_id`,
    [mission],
  )
  return findings.map((f) =>
    insert(tx, mission, { text: f.title.slice(0, OPEN_ITEM_TEXT_MAX) || f.finding_id, owner: "row", row: f.owner_row ?? f.source_row, finding: f.finding_id }, opts),
  )
}

/**
 * Spec B2 3.1: a create with `parent` copies the parent's open items into the (open) child with
 * `carried_from = <parent>/<item id>`. Owner, text and row are kept; the row names the parent's row (no foreign key, the
 * item text and `carried_from` say where it came from). The parent is not changed. Returns the new child items.
 */
export function carryParentItems(tx: OpenItemTx, mission: string, parent: string, opts?: OpenItemWriteOptions): MissionOpenItem[] {
  if (parent === mission) throw err("SCHEMA_INVALID", "a mission is not its own parent", { mission, field: "parent" })
  requireOpenMission(tx, mission)
  missionStatus(tx, parent)
  return listOpenItems(tx, parent, { status: "open" }).map((p) =>
    insert(tx, mission, { text: p.text, owner: p.owner, row: p.row, carriedFrom: `${parent}/${p.id}` }, opts),
  )
}

/** Items of a mission in id order (numeric), optionally of one status. */
export function listOpenItems(q: OpenItemReader, mission: string, f: { status?: "open" | "closed" } = {}): MissionOpenItem[] {
  const rows =
    f.status === undefined
      ? q.all<ItemDbRow>("SELECT * FROM mission_open_item WHERE mission_id = ? ORDER BY CAST(substr(item_id, 3) AS INTEGER)", [mission])
      : q.all<ItemDbRow>("SELECT * FROM mission_open_item WHERE mission_id = ? AND status = ? ORDER BY CAST(substr(item_id, 3) AS INTEGER)", [mission, f.status])
  return rows.map(toItem)
}

/** Spec B1 5.2 reply text: `open items: I-1 (owner), I-2 (row 7)`, at most OPEN_ITEMS_LINE_MAX, then `and N more`. */
export function openItemsLine(items: readonly Pick<MissionOpenItem, "id" | "owner" | "row">[]): string {
  if (items.length === 0) return ""
  const named = items.slice(0, OPEN_ITEMS_LINE_MAX).map((i) => `${i.id} (${i.owner === "owner" ? "owner" : `row ${i.row ?? "?"}`})`)
  const rest = items.length - named.length
  return `open items: ${named.join(", ")}${rest > 0 ? ` and ${rest} more` : ""}`
}
