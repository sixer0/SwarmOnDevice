// 1.3.8 row 117 (H138-02 B7, spec MC 1.4): pending -> done without a note is corrected to the start alone (P-25
// moved), the per-patch correction still parses the byte-identical store message (next-call.ts regex) now that the
// store's details carry `via`, and next-call's own `via` agrees with the store's for all 36 row moves.
// No server, no port: the store is opened on a temp folder.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { ROW_TRANSITIONS } from "../../src/store/mission/mission-store.ts"
import { correctionFor, patchCorrection } from "../../src/mcp-host/mission/next-call.ts"

type S = Record<string, any>
const UR = "studio_mission_update_row"
const BASE = process.env.REL138_B7C_TEST_DIR ?? path.join(tmpdir(), "rel138-b7c-test")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(path.join(BASE, "bun-"))
let tick = 1_900_000_000_000
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.8", log: () => {}, agentClock: () => ++tick })
afterAll(async () => {
  await store.close()
})
const M = store.missions
const STATES = ["pending", "running", "needs-review", "blocked", "done", "dropped"] as const
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const U1 = { id: "U1", by: "user", date: "2026-11-25", text: "User approves the blueprint" }
const U2 = { id: "U2", by: "user", date: "2026-11-25", text: "User drops row 6" }
const LATER = "row 1 starts now; when its output exists, close it in a later call with done and a note (the check you ran and its result)"

async function refusal(p: Promise<unknown>): Promise<{ code?: string; message?: string; details?: S }> {
  try {
    await p
    return {}
  } catch (e) {
    const x = e as { code?: string; message?: string; details?: S }
    return { code: x.code, message: x.message, details: x.details }
  }
}

/** One row per state: 1 pending, 2 running, 3 needs-review, 4 blocked, 5 done, 6 dropped (rows 7 and 8 pending). */
async function mission(id: string) {
  await store.transaction(async (t) => M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir: "/private/tmp/claude-501/rel138-b7c" }, rows: ["1", "2", "3", "4", "5", "6", "7", "8"].map(row), decisions: [U1, U2] } as never, { attested: true }))
  await store.transaction(async (t) => M.approve(t, id, "U1"))
  await store.transaction(async (t) => M.updateRows(t, id, [{ id: "2", status: "running" }, { id: "3", status: "running" }, { id: "4", status: "blocked", note: "waiting on input" }, { id: "5", status: "running" }, { id: "6", status: "dropped", note: "out of scope", decision: "U2" }] as never))
  await store.transaction(async (t) => M.updateRows(t, id, [{ id: "3", status: "needs-review" }, { id: "5", status: "done", note: "tests pass: 3/3" }] as never))
}

describe("row 117 B7: corrected start for pending -> done", () => {
  test("b7_pending_done_no_note_corrected: the store's refusal (with via) gives corrected = the start alone", async () => {
    const m = "2026-11-25_b7c-whole"
    await mission(m)
    const r = await refusal(store.transaction(async (t) => M.updateRows(t, m, [{ id: "1", status: "done" }] as never)))
    expect(r.code).toBe("STATUS_TRANSITION")
    expect(r.details?.via).toBe("running")
    const c = correctionFor(UR, "STATUS_TRANSITION", r.message!, r.details!, { mission: m, rows: [{ id: "1", status: "done" }] })
    expect(c.corrected?.arguments).toEqual({ mission: m, rows: [{ id: "1", status: "running" }] })
    expect(c.corrected?.changed).toBe(`${LATER}.`)
    expect(c.corrected?.changed).toContain("a later call with done and a note")
    expect(c.fields).toBeUndefined()
  })

  test("with a note the 1.3.7 shape stays: the start, then the note as its own patch (DONE_WITHOUT_START)", () => {
    const details = { row: "1", from: "pending", to: "done", allowed: [...ROW_TRANSITIONS.pending], via: "running" }
    const c = correctionFor(UR, "STATUS_TRANSITION", "row 1 pending -> done is not allowed", details, { mission: "2026-11-25_b7c-unit", rows: [{ id: "1", status: "done", note: "tests pass" }] })
    expect(c.corrected?.arguments.rows).toEqual([{ id: "1", status: "running" }, { id: "1", note: "tests pass" }])
    expect(c.corrected?.changed).toContain("(DONE_WITHOUT_START)")
  })

  test("blocked -> done without a note is not corrected (only pending -> done moves, spec MC 1.4)", () => {
    const details = { row: "4", from: "blocked", to: "done", allowed: [...ROW_TRANSITIONS.blocked], via: "running" }
    const c = correctionFor(UR, "STATUS_TRANSITION", "row 4 blocked -> done is not allowed", details, { mission: "2026-11-25_b7c-unit", rows: [{ id: "4", status: "done" }] })
    expect(c.corrected).toBeUndefined()
    expect(c.fields?.map((f) => f.field)).toEqual(["/rows/0/status", "/rows/0/note"])
  })

  test("the per-patch correction still parses the store message (regex next-call.ts) and gives the same start", async () => {
    const m = "2026-11-25_b7c-patch"
    await mission(m)
    const r = await refusal(store.transaction(async (t) => M.updateRows(t, m, [{ id: "1", status: "done" }] as never)))
    // The message is byte-identical to 1.3.7 (spec MC 1.3 item 2); the store prefixes the code, the per-patch result does not.
    const message = r.message!.replace(/^STATUS_TRANSITION: /, "")
    expect(message).toBe("row 1 pending -> done is not allowed")
    const c = patchCorrection(m, undefined, { id: "1", status: "done" }, "STATUS_TRANSITION", message)
    expect(c.corrected?.arguments).toEqual({ mission: m, rows: [{ id: "1", status: "running" }] })
    expect(c.corrected?.changed).toBe(`${LATER}.`)
  })
})

describe("row 117 B7: next-call's via equals the store's", () => {
  test("b7_via_equals_next_call: for all 36 pairs a start patch is built exactly where the store names via running", async () => {
    const m = "2026-11-25_b7c-via"
    await mission(m)
    let pairs = 0
    let viaRunning = 0
    for (const [i, from] of STATES.entries()) {
      for (const to of STATES) {
        pairs++
        const id = String(i + 1)
        if (ROW_TRANSITIONS[from].includes(to)) continue
        const r = await refusal(store.transaction(async (t) => M.updateRows(t, m, [{ id, status: to }] as never)))
        expect(r.code).toBe("STATUS_TRANSITION")
        // The local computation next-call keeps (next-call.ts fixRows) and the store's details must agree.
        const local = (ROW_TRANSITIONS[from] ?? []).filter((x) => (ROW_TRANSITIONS[x] ?? []).includes(to))
        expect(r.details?.via).toBe(from !== to && local.length === 1 ? local[0] : undefined)
        // Observed behaviour: with a note, next-call builds a start patch only where the store's via is running.
        const patch = { id, status: to, note: "the check and its result" }
        const whole = correctionFor(UR, "STATUS_TRANSITION", r.message!, r.details!, { mission: m, rows: [patch] })
        const each = patchCorrection(m, undefined, patch, "STATUS_TRANSITION", r.message!.replace(/^STATUS_TRANSITION: /, ""))
        const starts = (c: { corrected?: { arguments: S } }) => (c.corrected?.arguments.rows ?? []).some((p: S) => p.id === id && p.status === "running")
        expect(starts(whole)).toBe(r.details?.via === "running")
        // The per-patch path reads no details (only the message) and reaches the same correction.
        expect(each.corrected?.arguments).toEqual(whole.corrected?.arguments)
        if (r.details?.via === "running") viaRunning++
      }
    }
    expect(pairs).toBe(36)
    expect(viaRunning).toBe(6)
  })
})
