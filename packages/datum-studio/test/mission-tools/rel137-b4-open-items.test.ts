/**
 * Swarm 1.3.7 row 57 (B4, SEC R-03): the open-item register `store/mission/open-items.ts`.
 *
 * Source: masterplan/01_specs_b_mc_integrity.md section 5 (B4) and 8.1 (DDL), 01_specs_b_sync_revision.md 3.1
 * (`carried_from` on a parent-linked create), research/04_security_impact.md 3.4 R-03 (an owner item is closed only by an
 * attested caller or with a `by: user` decision whose provenance is not `chat`), 01_specs_reconciliation.md line 189.
 *
 * The module is pure (no mission-store.ts wiring; row 103 wires it). These tests drive it on a scratch store with every
 * migration applied, through a plain transaction-shaped adapter. Temp folder: REL137_B4_TEST_DIR, else the OS temp
 * folder. The live store is never opened.
 *
 * R-17: the named negatives come first and were run red before the guard was written (delegation_progress/rows/57.md).
 */
import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openSqlite } from "#sqlite"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import { isStoreError, mapSqliteError, type StoreErrorCode } from "../../src/store/errors.ts"
import { applyMigrations } from "../../src/store/migrations/index.ts"
import { pinBuiltinMissionTypes } from "../../src/store/mission/index.ts"
import {
  addOpenItem,
  carryFindings,
  carryParentItems,
  closeOpenItem,
  listOpenItems,
  OPEN_ITEMS_LINE_MAX,
  openItemsLine,
  type OpenItemTx,
} from "../../src/store/mission/open-items.ts"

const BASE = process.env.REL137_B4_TEST_DIR ?? join(tmpdir(), "rel137-b4-open-items-test")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(join(BASE, "bun-"))
let tick = 1_800_000_000_000
const clock = () => ++tick
let n = 0

/** A store with every migration and the built-in types; mission `m` (running, rows 1-3) and `p` (running, row 1). */
function store(): SqliteDb {
  const dir = join(RUN, `s${++n}`)
  mkdirSync(dir, { recursive: true })
  const db = openSqlite(join(dir, "datum-studio.sqlite"))
  db.exec("PRAGMA foreign_keys = ON")
  applyMigrations(db, { release: "1.3.7", now: clock })
  pinBuiltinMissionTypes(db, clock(), () => {})
  for (const [id, rows] of [["m", ["1", "2", "3"]], ["p", ["1"]]] as const) mission(db, id, rows)
  return db
}

function mission(db: SqliteDb, id: string, rows: readonly string[]): void {
  db.run("INSERT INTO mission (id, title, type_id, type_version, owner, project_dir, time_created, time_updated) VALUES (?, 't', 'feature-release', 1, 'master-controller', '/p', 1, 1)", [id])
  db.run("INSERT INTO mission_decision (mission_id, decision_id, by, date, text, time_created) VALUES (?, 'U1', 'user', '2026-11-23', 'approve', 2)", [id])
  db.run("UPDATE mission SET status = 'running', approval_decision_id = 'U1', time_approved = 3 WHERE id = ?", [id])
  rows.forEach((r, i) =>
    db.run(
      "INSERT INTO mission_row (mission_id, row_id, phase_id, kind, title, agent, model_tier, size, output, verification, ord, time_created, time_updated) VALUES (?, ?, 'implementation', 'implementation', ?, 'coder-execution', 'thinker', 'S', 'o', 'v', ?, 1, 1)",
      [id, r, `Row ${r}`, i + 1],
    ),
  )
}

/** A decision as the store keeps it; `provenance` 'chat' is what an unattested chat answer (B8) records. */
function decision(db: SqliteDb, mission: string, id: string, provenance: "chat" | null = null): void {
  db.run("INSERT INTO mission_decision (mission_id, decision_id, by, date, text, time_created, provenance) VALUES (?, ?, ?, '2026-11-23', 'words', 9, ?)", [
    mission,
    id,
    id.startsWith("U") ? "user" : "controller",
    provenance,
  ])
}

function closeMission(db: SqliteDb, id: string): void {
  db.run("UPDATE mission SET status = 'done', time_closed = 99 WHERE id = ?", [id])
}

/** The StoreTx shape the module takes: run/get/all on the db plus the transaction clock. */
function tx(db: SqliteDb): OpenItemTx {
  return {
    now: clock(),
    run: (sql, params) => {
      try {
        return db.run(sql, params)
      } catch (e) {
        throw mapSqliteError(e)
      }
    },
    get: (sql, params) => db.get(sql, params),
    all: (sql, params) => db.all(sql, params),
  }
}

function refused(fn: () => unknown, code: StoreErrorCode): Record<string, unknown> {
  try {
    fn()
  } catch (e) {
    if (!isStoreError(e, code)) throw new Error(`expected ${code}, got ${e instanceof Error ? e.message : String(e)}`)
    return e.details ?? {}
  }
  throw new Error(`expected ${code}, nothing thrown`)
}

const item = (db: SqliteDb, mission: string, id: string) =>
  db.get<{ status: string; close_note: string | null; decision_id: string | null; time_closed: number | null }>(
    "SELECT status, close_note, decision_id, time_closed FROM mission_open_item WHERE mission_id = ? AND item_id = ?",
    [mission, id],
  )
const events = (db: SqliteDb, mission: string) =>
  db
    .all<{ verb: string; actor: string; decision_id: string | null; detail: string }>("SELECT verb, actor, decision_id, detail FROM mission_event WHERE mission_id = ? ORDER BY seq", [mission])
    .map((e) => ({ ...e, detail: JSON.parse(e.detail) as Record<string, unknown> }))

/** An owner to-do on a mission that is then closed: the state in which R-03 matters most. */
function ownerItemOnDoneMission(): SqliteDb {
  const db = store()
  addOpenItem(tx(db), "m", { text: "renew the signing certificate", owner: "owner" })
  closeMission(db, "m")
  return db
}

// ── R-03 named negatives (red before the guard) ───────────────────────────────────────────────────────────────────

describe("row 57 R-03: an owner item is closed only by an attested caller or an attested by: user decision", () => {
  test("b4_owner_item_close_refuses_chat_decision", () => {
    const db = store()
    addOpenItem(tx(db), "m", { text: "renew the signing certificate", owner: "owner" })
    decision(db, "m", "U2", "chat")
    closeMission(db, "m")
    const d = refused(() => closeOpenItem(tx(db), "m", "I-1", { note: "done in chat", decision: "U2" }, { attested: false }), "SESSION_NOT_ATTESTED")
    expect(d).toMatchObject({ mission: "m", item: "I-1", decision: "U2", reason: "decision-chat" })
    expect(item(db, "m", "I-1")?.status).toBe("open")
  })

  test("b4_owner_item_close_refuses_chat_decision also without opts (agent path sets no attestation)", () => {
    const db = store()
    addOpenItem(tx(db), "m", { text: "sign the release", owner: "owner" })
    decision(db, "m", "U2", "chat")
    refused(() => closeOpenItem(tx(db), "m", "I-1", { note: "ok", decision: "U2" }), "SESSION_NOT_ATTESTED")
    expect(item(db, "m", "I-1")?.status).toBe("open")
  })

  test("b4_owner_item_close_refuses_unattested_without_decision", () => {
    const db = ownerItemOnDoneMission()
    const d = refused(() => closeOpenItem(tx(db), "m", "I-1", { note: "I did it" }, { attested: false }), "SESSION_NOT_ATTESTED")
    expect(d.reason).toBe("not-attested")
    expect(item(db, "m", "I-1")?.status).toBe("open")
  })

  test("b4_owner_item_close_refuses_controller_decision", () => {
    const db = store()
    addOpenItem(tx(db), "m", { text: "approve the budget", owner: "owner" })
    decision(db, "m", "C1")
    const d = refused(() => closeOpenItem(tx(db), "m", "I-1", { note: "controller says done", decision: "C1" }), "SESSION_NOT_ATTESTED")
    expect(d.reason).toBe("decision-not-user")
    expect(item(db, "m", "I-1")?.status).toBe("open")
  })

  test("b4_owner_item_close_refuses_attested_truthy_non_boolean", () => {
    const db = ownerItemOnDoneMission()
    refused(() => closeOpenItem(tx(db), "m", "I-1", { note: "x" }, { attested: "true" as unknown as boolean }), "SESSION_NOT_ATTESTED")
  })

  test("b4_closed_item_refuses_OPEN_ITEM_CLOSED (module and trigger)", () => {
    const db = ownerItemOnDoneMission()
    closeOpenItem(tx(db), "m", "I-1", { note: "renewed" }, { attested: true })
    refused(() => closeOpenItem(tx(db), "m", "I-1", { note: "again" }, { attested: true }), "OPEN_ITEM_CLOSED")
    refused(() => tx(db).run("UPDATE mission_open_item SET close_note = 'rewritten' WHERE mission_id = 'm' AND item_id = 'I-1'"), "OPEN_ITEM_CLOSED")
    expect(item(db, "m", "I-1")?.close_note).toBe("renewed")
  })

  test("b4_refused_close_writes_no_event", () => {
    const db = ownerItemOnDoneMission()
    const before = events(db, "m").length
    refused(() => closeOpenItem(tx(db), "m", "I-1", { note: "x" }), "SESSION_NOT_ATTESTED")
    expect(events(db, "m").length).toBe(before)
  })
})

// ── positive paths ────────────────────────────────────────────────────────────────────────────────────────────────

describe("row 57: closing items", () => {
  test("an attested close works on a done mission and records note, time and event", () => {
    const db = ownerItemOnDoneMission()
    const out = closeOpenItem(tx(db), "m", "I-1", { note: "renewed on 23 Nov" }, { attested: true, actor: "owner" })
    expect(out).toMatchObject({ id: "I-1", owner: "owner", status: "closed", note: "renewed on 23 Nov" })
    expect(out.closedAt).toBeString()
    expect(item(db, "m", "I-1")).toMatchObject({ status: "closed", close_note: "renewed on 23 Nov", decision_id: null })
    const last = events(db, "m").at(-1)!
    expect(last).toMatchObject({ verb: "finding", actor: "owner", detail: { openItem: "I-1", action: "close", owner: "owner", attested: true } })
  })

  test("an unattested close with a by: user decision of NULL provenance works on a done mission", () => {
    const db = store()
    addOpenItem(tx(db), "m", { text: "sign the release", owner: "owner" })
    decision(db, "m", "U2") // recorded through Mission Control (attested), provenance NULL
    closeMission(db, "m")
    const out = closeOpenItem(tx(db), "m", "I-1", { note: "signed", decision: "U2" })
    expect(out).toMatchObject({ status: "closed", decision: "U2" })
    expect(events(db, "m").at(-1)).toMatchObject({ verb: "finding", decision_id: "U2", detail: { action: "close", attested: false } })
  })

  test("an attested caller may also name a chat decision (attestation is the proof)", () => {
    const db = store()
    addOpenItem(tx(db), "m", { text: "sign the release", owner: "owner" })
    decision(db, "m", "U2", "chat")
    expect(closeOpenItem(tx(db), "m", "I-1", { note: "signed", decision: "U2" }, { attested: true }).status).toBe("closed")
  })

  test("a row item is closed by the agent without attestation", () => {
    const db = store()
    addOpenItem(tx(db), "m", { text: "flaky test", owner: "row", row: "2" })
    expect(closeOpenItem(tx(db), "m", "I-1", { note: "fixed in row 2" }).status).toBe("closed")
  })

  test("refusals: unknown item, unknown mission, unknown decision, empty or long note", () => {
    const db = store()
    addOpenItem(tx(db), "m", { text: "flaky test", owner: "row", row: "2" })
    expect(refused(() => closeOpenItem(tx(db), "m", "I-9", { note: "x" }), "NOT_FOUND")).toMatchObject({ mission: "m", item: "I-9" })
    refused(() => closeOpenItem(tx(db), "nope", "I-1", { note: "x" }), "MISSION_NOT_FOUND")
    refused(() => closeOpenItem(tx(db), "m", "I-1", { note: "x", decision: "U7" }), "DECISION_UNKNOWN")
    refused(() => closeOpenItem(tx(db), "m", "I-1", { note: "" }), "SCHEMA_INVALID")
    refused(() => closeOpenItem(tx(db), "m", "I-1", { note: "x".repeat(4001) }), "SCHEMA_INVALID")
    expect(item(db, "m", "I-1")?.status).toBe("open")
  })
})

describe("row 57: opening items", () => {
  test("ids I-1, I-2 ... per mission; event verb finding with action open", () => {
    const db = store()
    expect(addOpenItem(tx(db), "m", { text: "a", owner: "owner" }).id).toBe("I-1")
    expect(addOpenItem(tx(db), "m", { text: "b", owner: "row", row: "3" })).toMatchObject({ id: "I-2", owner: "row", row: "3", status: "open" })
    expect(addOpenItem(tx(db), "p", { text: "c", owner: "owner" }).id).toBe("I-1")
    expect(events(db, "m").map((e) => e.detail)).toEqual([
      { openItem: "I-1", action: "open", owner: "owner" },
      { openItem: "I-2", action: "open", owner: "row", row: "3" },
    ])
  })

  test("refusals: row owner without row, unknown row, unknown finding, bad text, closed mission", () => {
    const db = store()
    refused(() => addOpenItem(tx(db), "m", { text: "a", owner: "row" }), "SCHEMA_INVALID")
    refused(() => addOpenItem(tx(db), "m", { text: "a", owner: "row", row: "9" }), "ROW_UNKNOWN")
    refused(() => addOpenItem(tx(db), "m", { text: "a", owner: "row", row: "1", finding: "F-9" }), "NOT_FOUND")
    refused(() => addOpenItem(tx(db), "m", { text: "", owner: "owner" }), "SCHEMA_INVALID")
    refused(() => addOpenItem(tx(db), "m", { text: "x".repeat(1001), owner: "owner" }), "SCHEMA_INVALID")
    refused(() => addOpenItem(tx(db), "m", { text: "a", owner: "person" as "owner" }), "SCHEMA_INVALID")
    closeMission(db, "m")
    refused(() => addOpenItem(tx(db), "m", { text: "a", owner: "owner" }), "MISSION_CLOSED")
    expect(listOpenItems(tx(db), "m")).toEqual([])
  })

  test("listOpenItems filters by status and keeps id order (I-2 before I-10)", () => {
    const db = store()
    for (let i = 1; i <= 10; i++) addOpenItem(tx(db), "m", { text: `t${i}`, owner: "owner" })
    closeOpenItem(tx(db), "m", "I-3", { note: "done" }, { attested: true })
    expect(listOpenItems(tx(db), "m").map((x) => x.id)).toEqual(["I-1", "I-2", "I-3", "I-4", "I-5", "I-6", "I-7", "I-8", "I-9", "I-10"])
    expect(listOpenItems(tx(db), "m", { status: "open" })).toHaveLength(9)
    expect(listOpenItems(tx(db), "m", { status: "closed" }).map((x) => x.id)).toEqual(["I-3"])
    expect(addOpenItem(tx(db), "m", { text: "t11", owner: "owner" }).id).toBe("I-11")
  })
})

describe("row 57: carryFindings at done", () => {
  function withFindings(): SqliteDb {
    const db = store()
    decision(db, "m", "C1")
    const f = "INSERT INTO mission_finding (mission_id, finding_id, severity, title, source_row, owner_row, status, decision_id, time_created, time_updated) VALUES ('m', ?, 'medium', ?, ?, ?, ?, ?, 1, 1)"
    db.run(f, ["F-1", "open finding", "1", "2", "open", null])
    db.run(f, ["F-2", "deferred finding", "3", null, "deferred", "C1"])
    db.run(f, ["F-3", "fixed finding", "1", null, "fixed", null])
    db.run(f, ["F-4", "accepted finding", "1", null, "accepted", "C1"])
    return db
  }

  test("open and deferred findings become row items (row = owner_row ?? source_row); fixed and accepted do not", () => {
    const db = withFindings()
    const out = carryFindings(tx(db), "m")
    expect(out.map((x) => [x.id, x.row, x.finding, x.text, x.owner])).toEqual([
      ["I-1", "2", "F-1", "open finding", "row"],
      ["I-2", "3", "F-2", "deferred finding", "row"],
    ])
  })

  test("a second carry adds nothing while the items are open; a closed item of a still-open finding is carried again", () => {
    const db = withFindings()
    carryFindings(tx(db), "m")
    expect(carryFindings(tx(db), "m")).toEqual([])
    closeOpenItem(tx(db), "m", "I-1", { note: "handled" })
    expect(carryFindings(tx(db), "m").map((x) => [x.id, x.finding])).toEqual([["I-3", "F-1"]])
  })

  test("carry on a closed mission is refused MISSION_CLOSED (it runs before the status update)", () => {
    const db = withFindings()
    closeMission(db, "m")
    refused(() => carryFindings(tx(db), "m"), "MISSION_CLOSED")
  })
})

describe("row 57: carried_from on a parent-linked create (spec B2 3.1)", () => {
  test("the parent's open items are copied with carried_from = <parent>/<item id>; closed ones are not", () => {
    const db = store()
    addOpenItem(tx(db), "p", { text: "owner to-do", owner: "owner" })
    addOpenItem(tx(db), "p", { text: "closed one", owner: "owner" })
    addOpenItem(tx(db), "p", { text: "row debt", owner: "row", row: "1" })
    closeOpenItem(tx(db), "p", "I-2", { note: "done" }, { attested: true })
    addOpenItem(tx(db), "m", { text: "own item", owner: "owner" })
    const out = carryParentItems(tx(db), "m", "p")
    expect(out.map((x) => [x.id, x.text, x.owner, x.row, x.carriedFrom])).toEqual([
      ["I-2", "owner to-do", "owner", undefined, "p/I-1"],
      ["I-3", "row debt", "row", "1", "p/I-3"],
    ])
    expect(listOpenItems(tx(db), "p", { status: "open" })).toHaveLength(2) // parent unchanged
    expect(events(db, "m").at(-1)!.detail).toMatchObject({ action: "open", carriedFrom: "p/I-3" })
  })

  test("a carried owner item keeps the R-03 rule in the child", () => {
    const db = store()
    addOpenItem(tx(db), "p", { text: "owner to-do", owner: "owner" })
    carryParentItems(tx(db), "m", "p")
    refused(() => closeOpenItem(tx(db), "m", "I-1", { note: "x" }), "SESSION_NOT_ATTESTED")
  })

  test("refusals: unknown parent, parent equal to child, closed child", () => {
    const db = store()
    refused(() => carryParentItems(tx(db), "m", "nope"), "MISSION_NOT_FOUND")
    refused(() => carryParentItems(tx(db), "m", "m"), "SCHEMA_INVALID")
    closeMission(db, "m")
    refused(() => carryParentItems(tx(db), "m", "p"), "MISSION_CLOSED")
  })
})

describe("row 57: the reply line of spec B1 5.2", () => {
  const mk = (i: number, owner: "row" | "owner", row?: string) => ({ id: `I-${i}`, text: "t", owner, row, status: "open" as const, createdAt: "x" })

  test("lists at most OPEN_ITEMS_LINE_MAX items, then a count", () => {
    expect(OPEN_ITEMS_LINE_MAX).toBe(5)
    expect(openItemsLine([])).toBe("")
    expect(openItemsLine([mk(1, "owner"), mk(2, "row", "7")])).toBe("open items: I-1 (owner), I-2 (row 7)")
    const seven = Array.from({ length: 7 }, (_, i) => mk(i + 1, "owner"))
    expect(openItemsLine(seven)).toBe("open items: I-1 (owner), I-2 (owner), I-3 (owner), I-4 (owner), I-5 (owner) and 2 more")
  })
})
