// Swarm 1.3.8 row 92a (H138-12, spec MC 2.3; RC-9): the pure `leaseOnWrite` decision and the proven-only parent memo.
// Real SqliteStudioStore over a temp folder with a controllable clock; synthetic session refs only. The wiring into
// mission-store.ts (refusal on every write, link rules, handover events) is row 92b and is not tested here.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync } from "node:fs"
import os from "node:os"
import { join } from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { MissionRowInput, MissionWriteOptions, NewMission, SessionLink } from "../../src/store/mission/index.ts"
import { MISSION_LEASE_STALE_MS } from "../../src/store/mission/plan-rules.ts"
import { ParentMemo, leaseOnWrite, observeProvenCaller } from "../../src/store/mission/lease.ts"

const BASE = join(os.tmpdir(), "rel138-lease-on-write")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(join(BASE, "run-"))
const T0 = 1_900_000_000_000
let now = T0
const clock = () => now

const HOLDER = "ses_0123456789abSYN138HOLDER01"
const CHILD = "ses_0123456789abSYN138CHILD001"
const GRAND = "ses_0123456789abSYN138GRAND001"
const OTHER = "ses_0123456789abSYN138OTHER001"
const CLAUDE = "claude-session-syn138"
const swarm = (ref: string, role?: SessionLink["role"]): SessionLink => ({ client: "swarm", ref, ...(role ? { role } : {}) })

const row = (id: string): MissionRowInput => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const mission = (id: string): NewMission => ({ id, title: "H138-12 lease", type: "feature-release", owner: "master-controller", project: { dir: join(RUN, "project") }, rows: [row("1")] })

const M = "2026-11-25_lease-held"
const M_CLAUDE = "2026-11-25_lease-claude"
const M_NONE = "2026-11-25_lease-none"
const M_DONE = "2026-11-25_lease-done"
let store: SqliteStudioStore
let seenAt = 0

const decide = (mission: string, opts: MissionWriteOptions | undefined, extra: { parentOf?: (s: string) => string | undefined; handoverRequestFor?: string; openRequest?: string; at?: number } = {}) =>
  store.transaction(async (t) => leaseOnWrite(t, { mission, now: extra.at ?? now, opts, parentOf: extra.parentOf, handoverRequestFor: extra.handoverRequestFor, openRequest: extra.openRequest }))
const proven = (ref: string, parent?: string): MissionWriteOptions => ({ session: swarm(ref), callerProven: true, ...(parent ? { callerParent: parent } : {}) })

beforeAll(async () => {
  store = new SqliteStudioStore()
  await store.open(join(RUN, "store"), { release: "1.3.8", log: () => {}, agentClock: clock })
  await store.transaction(async (t) => store.missions.create(t, mission(M), { session: swarm(HOLDER, "controller") }))
  await store.transaction(async (t) => store.missions.create(t, mission(M_CLAUDE), { session: { client: "claude", ref: CLAUDE, role: "controller" } }))
  await store.transaction(async (t) => store.missions.create(t, mission(M_NONE)))
  await store.transaction(async (t) => store.missions.create(t, mission(M_DONE), { session: swarm(HOLDER, "controller") }))
  await store.transaction(async (t) => t.run("UPDATE mission SET status = 'cancelled', time_closed = ? WHERE id = ?", [t.now, M_DONE]))
  seenAt = now
  now += 60_000
}, 30_000)
afterAll(async () => {
  await store.close()
})

describe("leaseOnWrite rules 1-3 (no lease effect)", () => {
  test("rule 1: trusted code (opts undefined, callerProven undefined) is accepted", async () => {
    expect(await decide(M, undefined)).toMatchObject({ kind: "accept", effect: "trusted", link: "as-sent" })
    expect(await decide(M, { session: swarm(OTHER) })).toMatchObject({ kind: "accept", effect: "trusted" })
  })
  test("rule 2: attested Mission Control is accepted and never becomes holder", async () => {
    expect(await decide(M, { attested: true, callerProven: false })).toMatchObject({ kind: "accept", effect: "attested", link: "no-controller" })
  })
  test("rule 3: not held (no holder, claude holder, closed mission, unknown mission)", async () => {
    expect(await decide(M_NONE, proven(OTHER))).toMatchObject({ kind: "accept", effect: "unheld", link: "as-sent" })
    expect(await decide(M_CLAUDE, proven(OTHER))).toMatchObject({ kind: "accept", effect: "unheld" })
    expect(await decide(M_CLAUDE, { session: { client: "claude", ref: "claude-other" }, callerProven: false })).toMatchObject({ kind: "accept", effect: "unheld" })
    expect(await decide(M_DONE, proven(OTHER))).toMatchObject({ kind: "accept", effect: "unheld" })
    expect(await decide("2026-11-25_lease-missing", proven(OTHER))).toMatchObject({ kind: "accept", effect: "unheld", holder: null })
  })
})

describe("leaseOnWrite rules 4-9 on a Swarm-held mission", () => {
  test("rule 5: the holder is accepted; its role is kept", async () => {
    expect(await decide(M, proven(HOLDER))).toMatchObject({ kind: "accept", effect: "holder", link: "holder-keeps", refreshHolder: false })
  })
  test("rule 6: a proven child and grandchild are accepted, never controller, and refresh the holder", async () => {
    expect(await decide(M, proven(CHILD, HOLDER))).toMatchObject({ kind: "accept", effect: "descendant", link: "no-controller", refreshHolder: true })
    const parentOf = (s: string) => (s === CHILD ? HOLDER : undefined)
    expect(await decide(M, proven(GRAND, CHILD), { parentOf })).toMatchObject({ kind: "accept", effect: "descendant", refreshHolder: true })
  })
  test("rule 4: unproven caller naming the holder's session and parent is refused caller-unproven, even when stale", async () => {
    const at = seenAt + MISSION_LEASE_STALE_MS + 1
    for (const opts of [{ session: swarm(HOLDER), callerProven: false }, { session: swarm(CHILD), callerParent: HOLDER, callerProven: false }] as MissionWriteOptions[]) {
      const r = await decide(M, opts, { at })
      expect(r.kind).toBe("refuse")
      if (r.kind !== "refuse") continue
      expect(r.code).toBe("MISSION_HELD")
      expect(r.details).toEqual({
        mission: M,
        holder: { session: HOLDER, lastSeen: new Date(seenAt).toISOString(), stale: true },
        reason: "caller-unproven",
        handover: null,
        staleAt: new Date(seenAt + MISSION_LEASE_STALE_MS).toISOString(),
      })
    }
  })
  test("rule 4: proven flag without a caller session, and a claude caller, are caller-unproven", async () => {
    expect(await decide(M, { callerProven: true })).toMatchObject({ kind: "refuse", details: { reason: "caller-unproven" } })
    expect(await decide(M, { session: { client: "claude", ref: CLAUDE }, callerProven: true })).toMatchObject({ kind: "refuse", details: { reason: "caller-unproven" } })
  })
  test("rule 9: another proven root is refused other-root-session with the card handover", async () => {
    const r = await decide(M, proven(OTHER))
    expect(r).toMatchObject({ kind: "refuse", code: "MISSION_HELD", details: { reason: "other-root-session", handover: "card", holder: { session: HOLDER, stale: false } } })
  })
  test("rule 9: a proven subagent of another root is refused (its chain does not reach the holder)", async () => {
    expect(await decide(M, proven(GRAND, OTHER))).toMatchObject({ kind: "refuse", details: { reason: "other-root-session" } })
  })
  test("rule 7: stale handover at seenAt + 6 h + 1 ms; refused at exactly + 6 h; a stale child of another root is refused", async () => {
    expect(await decide(M, proven(OTHER), { at: seenAt + MISSION_LEASE_STALE_MS })).toMatchObject({ kind: "refuse", details: { reason: "other-root-session" } })
    expect(await decide(M, proven(OTHER), { at: seenAt + MISSION_LEASE_STALE_MS + 1 })).toMatchObject({ kind: "accept", effect: "stale-handover", link: "force-controller", idleMs: MISSION_LEASE_STALE_MS + 1 })
    expect(await decide(M, proven(GRAND, OTHER), { at: seenAt + MISSION_LEASE_STALE_MS + 1 })).toMatchObject({ kind: "refuse", details: { reason: "other-root-session" } })
  })
  test("rule 8: the caller's own handover request from a proven root is accepted unlinked", async () => {
    expect(await decide(M, proven(OTHER), { handoverRequestFor: OTHER })).toMatchObject({ kind: "accept", effect: "handover-request", link: "unlinked" })
  })
  test("rule 8: a request naming another session, from a subagent, or with one already open is refused", async () => {
    expect(await decide(M, proven(OTHER), { handoverRequestFor: CHILD })).toMatchObject({ kind: "refuse", details: { reason: "other-root-session" } })
    expect(await decide(M, proven(GRAND, OTHER), { handoverRequestFor: GRAND })).toMatchObject({ kind: "refuse", details: { reason: "other-root-session" } })
    expect(await decide(M, proven(OTHER), { handoverRequestFor: OTHER, openRequest: "D-7" })).toMatchObject({ kind: "refuse", details: { reason: "other-root-session", request: "D-7" } })
  })
  test("reads only: the decision writes nothing", async () => {
    const fp = () => store.transaction(async (t) => JSON.stringify([t.all("SELECT * FROM mission_session WHERE mission_id = ? ORDER BY 1, 2, 3", [M]), t.get("SELECT count(*) AS n FROM mission_event WHERE mission_id = ?", [M])]))
    const before = await fp()
    await decide(M, proven(OTHER), { at: seenAt + MISSION_LEASE_STALE_MS + 1 })
    await decide(M, proven(CHILD, HOLDER))
    expect(await fp()).toBe(before)
  })
})

describe("RC-9 proven-only parent memo", () => {
  test("lease_unproven_parent_not_memoised: an unproven or trusted call never feeds the memo; a proven one does", () => {
    const memo = new ParentMemo()
    observeProvenCaller(memo, { session: swarm(CHILD), callerParent: OTHER, callerProven: false })
    observeProvenCaller(memo, { session: swarm(CHILD), callerParent: OTHER })
    observeProvenCaller(memo, undefined)
    observeProvenCaller(memo, { session: { client: "claude", ref: CLAUDE }, callerParent: OTHER, callerProven: true })
    expect(memo.size).toBe(0)
    observeProvenCaller(memo, { session: swarm(CHILD), callerParent: HOLDER, callerProven: true })
    expect(memo.parentOf(CHILD)).toBe(HOLDER)
  })
  test("a forged parent cannot pre-empt the real one, so the real grandchild still matches", async () => {
    const memo = new ParentMemo()
    observeProvenCaller(memo, { session: swarm(CHILD), callerParent: OTHER, callerProven: false })
    observeProvenCaller(memo, { session: swarm(CHILD), callerParent: HOLDER, callerProven: true })
    expect(await decide(M, proven(GRAND, CHILD), { parentOf: memo.parentOf })).toMatchObject({ kind: "accept", effect: "descendant" })
  })
})
