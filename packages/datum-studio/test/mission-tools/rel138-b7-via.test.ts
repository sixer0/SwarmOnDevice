// 1.3.8 row 59 (H138-02 B7, spec MC 1.3): a refused row move keeps code STATUS_TRANSITION and its byte-identical
// message (next-call.ts parses it), and its details gain `via` = the one status in between, when exactly one exists.
// No auto-step: the row stays where it was. No server, no port: the store is opened on a temp folder.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { ROW_TRANSITIONS } from "../../src/store/mission/mission-store.ts"

const BASE = process.env.REL138_B7_TEST_DIR ?? path.join(tmpdir(), "rel138-b7-test")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(path.join(BASE, "bun-"))
let tick = 1_900_000_000_000
const clock = () => ++tick
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.8", log: () => {}, agentClock: clock })
afterAll(async () => {
  await store.close()
})
const M = store.missions

type S = Record<string, any>
const STATES = ["pending", "running", "needs-review", "blocked", "done", "dropped"] as const
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const U1 = { id: "U1", by: "user", date: "2026-11-25", text: "User approves the blueprint" }
const U2 = { id: "U2", by: "user", date: "2026-11-25", text: "User drops row 6" }
// Spec MC 1.3, derived by hand from ROW_TRANSITIONS: the 8 refused moves with exactly one step between.
const VIA: Record<string, string> = {
  "pending>needs-review": "running",
  "pending>done": "running",
  "running>dropped": "blocked",
  "needs-review>dropped": "blocked",
  "blocked>needs-review": "running",
  "blocked>done": "running",
  "done>needs-review": "running",
  "done>blocked": "running",
}
const rowOf = (mission: string, id: string) => M.get(mission)!.mission.rows!.find((r: S) => r.id === id) as S
async function refusal(p: Promise<unknown>): Promise<{ code?: string; message?: string; details?: S }> {
  try {
    await p
    return {}
  } catch (e) {
    const x = e as { code?: string; message?: string; details?: S; rincian?: S }
    return { code: x.code, message: x.message, details: x.details ?? x.rincian }
  }
}

/** One row per state: 1 pending, 2 running, 3 needs-review, 4 blocked, 5 done, 6 dropped. */
async function mission(id: string) {
  await store.transaction(async (t) => M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir: "/private/tmp/claude-501/rel138-b7" }, rows: ["1", "2", "3", "4", "5", "6"].map(row), decisions: [U1, U2] } as never, { attested: true }))
  await store.transaction(async (t) => M.approve(t, id, "U1"))
  await store.transaction(async (t) => M.updateRows(t, id, [{ id: "2", status: "running" }, { id: "3", status: "running" }, { id: "4", status: "blocked", note: "waiting on input" }, { id: "5", status: "running" }, { id: "6", status: "dropped", note: "out of scope", decision: "U2" }] as never))
  await store.transaction(async (t) => M.updateRows(t, id, [{ id: "3", status: "needs-review" }, { id: "5", status: "done", note: "tests pass: 3/3" }] as never))
  STATES.forEach((s, i) => expect(rowOf(id, String(i + 1)).status).toBe(s))
}

describe("row 59 B7: STATUS_TRANSITION carries via", () => {
  test("b7_via_table: the 8 moves carry the stated via, every other refused move none; message byte-identical", async () => {
    await mission("2026-11-25_b7-table")
    let refused = 0
    for (const [i, from] of STATES.entries()) {
      for (const to of STATES) {
        if (ROW_TRANSITIONS[from].includes(to)) continue
        refused++
        const id = String(i + 1)
        const r = await refusal(store.transaction(async (t) => M.updateRows(t, "2026-11-25_b7-table", [{ id, status: to }] as never)))
        expect(r.code).toBe("STATUS_TRANSITION")
        expect(r.message).toBe(`STATUS_TRANSITION: row ${id} ${from} -> ${to} is not allowed`)
        expect(r.details).toMatchObject({ row: id, from, to, allowed: [...ROW_TRANSITIONS[from]] })
        expect(r.details?.via).toBe(VIA[`${from}>${to}`])
        if (!VIA[`${from}>${to}`]) expect("via" in (r.details ?? {})).toBe(false)
        expect(rowOf("2026-11-25_b7-table", id).status).toBe(from)
      }
    }
    expect(refused).toBe(36 - Object.values(ROW_TRANSITIONS).reduce((n, a) => n + a.length, 0))
  })

  test("b7_pending_done_no_auto_step: pending -> done is refused with via running and the row stays pending", async () => {
    await mission("2026-11-25_b7-pd")
    const r = await refusal(store.transaction(async (t) => M.updateRows(t, "2026-11-25_b7-pd", [{ id: "1", status: "done" }] as never)))
    expect(r).toMatchObject({ code: "STATUS_TRANSITION", message: "STATUS_TRANSITION: row 1 pending -> done is not allowed", details: { row: "1", from: "pending", to: "done", via: "running" } })
    expect(rowOf("2026-11-25_b7-pd", "1").status).toBe("pending")
  })

  test("b7_done_without_start_kept: start and close in one call is still DONE_WITHOUT_START", async () => {
    await mission("2026-11-25_b7-dws")
    // The start is accepted; the close in the same call is refused on its own patch (no auto-close, row stays running).
    const out = (await store.transaction(async (t) => M.updateRows(t, "2026-11-25_b7-dws", [{ id: "1", status: "running" }, { id: "1", status: "done", note: "tests pass" }] as never))) as S
    expect(out.results.map((x: S) => [x.ok, x.code])).toEqual([[true, undefined], [false, "DONE_WITHOUT_START"]])
    expect(rowOf("2026-11-25_b7-dws", "1").status).toBe("running")
  })
})
