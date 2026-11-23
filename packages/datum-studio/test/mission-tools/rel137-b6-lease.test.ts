// Swarm 1.3.7 row 59 (spec B1 section 9, B6; OQ-13 stale at 6 h; OQ-14 other roots not refused; SEC 3.5): one holder
// per mission id. lease.ts is a pure, read-only module (wiring into `create` is row 100). Real SqliteStudioStore over a
// temp folder with a controllable clock; synthetic session refs only.
// Controller ruling (file_requests line 3): studio/callerParent is the DIRECT parent (row 134), so a grandchild of the
// holder is recognised only by walking the parent chain (bounded) through an injected resolver.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync } from "node:fs"
import os from "node:os"
import { join } from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { MissionRowInput, NewMission, SessionLink } from "../../src/store/mission/index.ts"
import { MISSION_LEASE_STALE_MS } from "../../src/store/mission/plan-rules.ts"
import {
  LEASE_PARENT_MEMO_MAX,
  LEASE_PARENT_WALK_MAX,
  ParentMemo,
  buildReuseReply,
  holderStale,
  leaseOnCreate,
  matchHolder,
  readMissionHolder,
  reuseText,
} from "../../src/store/mission/lease.ts"

const BASE = join(os.tmpdir(), "rel137-b6-lease")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(join(BASE, "run-"))
const T0 = 1_900_000_000_000
let now = T0
const clock = () => now

// Well formed Swarm refs (schema: ses_ + 12 hex + 14 alphanumerics), synthetic.
const HOLDER = "ses_0123456789abSYN137HOLDER01"
const CTRL = "ses_0123456789abSYN137CTRL0001"
const CHILD = "ses_0123456789abSYN137CHILD001"
const GRAND = "ses_0123456789abSYN137GRAND001"
const OTHER = "ses_0123456789abSYN137OTHER001"
const swarm = (ref: string, role?: SessionLink["role"]): SessionLink => ({ client: "swarm", ref, ...(role ? { role } : {}) })

const row = (id: string): MissionRowInput => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const mission = (id: string): NewMission => ({ id, title: "B6 lease", type: "feature-release", owner: "master-controller", project: { dir: join(RUN, "project") }, rows: [row("1"), row("2")] })

let store: SqliteStudioStore
const M_CREATOR = "2026-11-23_b6-creator"
const M_CTRL = "2026-11-23_b6-controller"
const M_NONE = "2026-11-23_b6-no-session"

/** Everything a lease check could touch: events, session links, mission time_updated. */
async function footprint(mission: string): Promise<string> {
  return store.transaction(async (t) => {
    const ev = t.get<{ n: number; s: number | null }>("SELECT count(*) AS n, max(seq) AS s FROM mission_event WHERE mission_id = ?", [mission])
    const ses = t.all<{ c: string; r: string; role: string | null; tl: number }>("SELECT client AS c, session_ref AS r, role, time_linked AS tl FROM mission_session WHERE mission_id = ? ORDER BY 1, 2", [mission])
    const m = t.get<{ u: number; st: string }>("SELECT time_updated AS u, status AS st FROM mission WHERE id = ?", [mission])
    return JSON.stringify({ ev, ses, m })
  })
}

beforeAll(async () => {
  store = new SqliteStudioStore()
  await store.open(join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: clock })
  // Creator mission: created by HOLDER (first `session` event), later a subagent links with role NULL.
  await store.transaction(async (t) => store.missions.create(t, mission(M_CREATOR), { session: swarm(HOLDER) }))
  now += 1_000
  await store.transaction(async (t) => store.missions.linkSession(t, M_CREATOR, swarm(CHILD)))
  // Controller mission: created by HOLDER, then a controller session links later; the controller is the holder.
  now += 1_000
  await store.transaction(async (t) => store.missions.create(t, mission(M_CTRL), { session: swarm(HOLDER) }))
  now += 1_000
  await store.transaction(async (t) => store.missions.linkSession(t, M_CTRL, swarm(CTRL, "controller")))
  // A mission written by trusted code with no session at all.
  now += 1_000
  await store.transaction(async (t) => store.missions.create(t, mission(M_NONE)))
}, 30_000)
afterAll(async () => {
  await store.close()
})

describe("B6 holder rule (spec B1 9)", () => {
  test("no controller link: the holder is the first `session` event (the creator), lastSeen = its time_linked", async () => {
    const h = await store.transaction(async (t) => readMissionHolder(t, M_CREATOR))
    expect(h).toEqual({ client: "swarm", session: HOLDER, lastSeen: T0, source: "creator" })
  })
  test("a controller link wins over the creator", async () => {
    const h = await store.transaction(async (t) => readMissionHolder(t, M_CTRL))
    expect(h?.session).toBe(CTRL)
    expect(h?.source).toBe("controller")
    expect(h?.role).toBe("controller")
  })
  test("lastSeen follows time_linked, refreshed by every write that carries the session", async () => {
    now += 5_000
    const at = now
    await store.transaction(async (t) => store.missions.linkSession(t, M_CREATOR, swarm(HOLDER)))
    const h = await store.transaction(async (t) => readMissionHolder(t, M_CREATOR))
    expect(h?.lastSeen).toBe(at)
  })
  test("a mission with no session link has no holder", async () => {
    expect(await store.transaction(async (t) => readMissionHolder(t, M_NONE))).toBeNull()
  })
  test("an unknown mission has no holder", async () => {
    expect(await store.transaction(async (t) => readMissionHolder(t, "2026-11-23_b6-missing"))).toBeNull()
  })
})

describe("B6 caller match (direct parent, bounded parent walk)", () => {
  const holder = { client: "swarm" as const, session: HOLDER, lastSeen: T0, source: "creator" as const }
  test("same session", () => {
    expect(matchHolder(holder, { callerSession: swarm(HOLDER) })).toEqual({ own: true, via: "session", depth: 0 })
  })
  test("child: callerParent = holder", () => {
    expect(matchHolder(holder, { callerSession: swarm(CHILD), callerParent: HOLDER })).toEqual({ own: true, via: "parent", depth: 1 })
  })
  test("grandchild: callerParent = child, the resolver knows child -> holder", () => {
    const parentOf = (s: string) => (s === CHILD ? HOLDER : undefined)
    expect(matchHolder(holder, { callerSession: swarm(GRAND), callerParent: CHILD, parentOf })).toEqual({ own: true, via: "ancestor", depth: 2 })
  })
  test("grandchild without a resolver is not the holder's (the direct parent alone does not match)", () => {
    expect(matchHolder(holder, { callerSession: swarm(GRAND), callerParent: CHILD }).own).toBe(false)
  })
  test("the walk stops at LEASE_PARENT_WALK_MAX", () => {
    // chain: p1 -> p2 -> ... -> pN -> HOLDER; p1 is depth 1.
    const chain = (n: number) => Array.from({ length: n }, (_, i) => `ses_chain_${i + 1}`)
    const resolver = (ids: string[]) => (s: string) => {
      const i = ids.indexOf(s)
      return i < 0 ? undefined : i === ids.length - 1 ? HOLDER : ids[i + 1]
    }
    const inside = chain(LEASE_PARENT_WALK_MAX - 1) // HOLDER reached at depth MAX
    expect(matchHolder(holder, { callerSession: swarm(GRAND), callerParent: inside[0], parentOf: resolver(inside) })).toEqual({ own: true, via: "ancestor", depth: LEASE_PARENT_WALK_MAX })
    const outside = chain(LEASE_PARENT_WALK_MAX) // HOLDER would be depth MAX + 1
    expect(matchHolder(holder, { callerSession: swarm(GRAND), callerParent: outside[0], parentOf: resolver(outside) }).own).toBe(false)
  })
  test("a parent cycle terminates and does not match", () => {
    let calls = 0
    const parentOf = (s: string) => {
      calls++
      return s === "ses_a" ? "ses_b" : s === "ses_b" ? "ses_a" : undefined
    }
    expect(matchHolder(holder, { callerSession: swarm(GRAND), callerParent: "ses_a", parentOf }).own).toBe(false)
    expect(calls).toBeLessThanOrEqual(LEASE_PARENT_WALK_MAX)
  })
  test("a resolver that throws is treated as unknown (no match, no throw)", () => {
    const parentOf = () => {
      throw new Error("boom")
    }
    expect(matchHolder(holder, { callerSession: swarm(GRAND), callerParent: CHILD, parentOf }).own).toBe(false)
  })
  test("same ref under the other client is not the holder", () => {
    expect(matchHolder(holder, { callerSession: { client: "claude", ref: HOLDER } }).own).toBe(false)
  })
  test("callerParent never matches a claude-client holder (it is a Swarm meta)", () => {
    expect(matchHolder({ ...holder, client: "claude" }, { callerSession: swarm(CHILD), callerParent: HOLDER }).own).toBe(false)
  })
  test("caller unknown", () => {
    expect(matchHolder(holder, {})).toEqual({ own: false, via: null, depth: 0 })
  })
  test("no holder", () => {
    expect(matchHolder(null, { callerSession: swarm(HOLDER), callerParent: HOLDER }).own).toBe(false)
  })
})

describe("B6 leaseOnCreate", () => {
  test("same session reuses and writes nothing", async () => {
    const before = await footprint(M_CREATOR)
    const r = await store.transaction(async (t) => leaseOnCreate(t, { mission: M_CREATOR, callerSession: swarm(HOLDER), now }))
    expect(r.kind).toBe("reuse")
    expect(await footprint(M_CREATOR)).toBe(before)
  })
  test("a child reuses", async () => {
    const r = await store.transaction(async (t) => leaseOnCreate(t, { mission: M_CREATOR, callerSession: swarm(CHILD), callerParent: HOLDER, now }))
    expect(r).toMatchObject({ kind: "reuse", via: "parent" })
  })
  test("a grandchild reuses through the resolver", async () => {
    const memo = new ParentMemo()
    memo.observe(CHILD, HOLDER)
    memo.observe(GRAND, CHILD)
    const r = await store.transaction(async (t) => leaseOnCreate(t, { mission: M_CREATOR, callerSession: swarm(GRAND), callerParent: CHILD, parentOf: memo.parentOf, now }))
    expect(r).toMatchObject({ kind: "reuse", via: "ancestor", depth: 2 })
  })
  test("another root session is refused with details.holder (not stale)", async () => {
    const r = await store.transaction(async (t) => leaseOnCreate(t, { mission: M_CTRL, callerSession: swarm(OTHER), now }))
    expect(r.kind).toBe("taken")
    if (r.kind !== "taken") return
    expect(r.code).toBe("MISSION_ID_TAKEN")
    expect(r.details.mission).toBe(M_CTRL)
    expect(r.details.holder?.session).toBe(CTRL)
    expect(r.details.holder?.stale).toBe(false)
    expect(r.details.holder?.lastSeen).toMatch(/^\d{4}-\d\d-\d\dT/)
  })
  test("the creator of a mission that now has a controller is no longer its holder", async () => {
    const r = await store.transaction(async (t) => leaseOnCreate(t, { mission: M_CTRL, callerSession: swarm(HOLDER), now }))
    expect(r.kind).toBe("taken")
  })
  test("caller unknown is refused", async () => {
    const r = await store.transaction(async (t) => leaseOnCreate(t, { mission: M_CTRL, now }))
    expect(r.kind).toBe("taken")
  })
  test("no holder at all: refused with holder null", async () => {
    const r = await store.transaction(async (t) => leaseOnCreate(t, { mission: M_NONE, callerSession: swarm(OTHER), now }))
    expect(r).toMatchObject({ kind: "taken", details: { mission: M_NONE, holder: null } })
  })
  test("stale flips with the clock at 6 h (OQ-13), strictly greater", async () => {
    const h = (await store.transaction(async (t) => readMissionHolder(t, M_CTRL)))!
    expect(MISSION_LEASE_STALE_MS).toBe(21_600_000)
    expect(holderStale(h, h.lastSeen + MISSION_LEASE_STALE_MS)).toBe(false)
    expect(holderStale(h, h.lastSeen + MISSION_LEASE_STALE_MS + 1)).toBe(true)
    const r = await store.transaction(async (t) => leaseOnCreate(t, { mission: M_CTRL, callerSession: swarm(OTHER), now: h.lastSeen + MISSION_LEASE_STALE_MS + 1 }))
    expect(r.kind === "taken" && r.details.holder?.stale).toBe(true)
  })
  test("stale is display only: a stale holder still reuses its own mission", async () => {
    const h = (await store.transaction(async (t) => readMissionHolder(t, M_CTRL)))!
    const r = await store.transaction(async (t) => leaseOnCreate(t, { mission: M_CTRL, callerSession: swarm(CTRL), now: h.lastSeen + 10 * MISSION_LEASE_STALE_MS }))
    expect(r.kind).toBe("reuse")
  })
})

describe("B6 security (SEC 3.5)", () => {
  test("b6_forged_callerParent_reuse_writes_nothing", async () => {
    // A root session forging callerParent = holder (F-0: the meta is an honest-client signal) can at most turn create
    // into a no-op reply: no event, no session link, no time_updated, no status change.
    const beforeA = await footprint(M_CREATOR)
    const beforeB = await footprint(M_CTRL)
    const r1 = await store.transaction(async (t) => leaseOnCreate(t, { mission: M_CREATOR, callerSession: swarm(OTHER), callerParent: HOLDER, now: now + 1 }))
    const memo = new ParentMemo()
    memo.observe("ses_forged_mid", CTRL)
    const r2 = await store.transaction(async (t) => leaseOnCreate(t, { mission: M_CTRL, callerSession: swarm(OTHER), callerParent: "ses_forged_mid", parentOf: memo.parentOf, now: now + 2 }))
    expect(r1.kind).toBe("reuse")
    expect(r2.kind).toBe("reuse")
    expect(await footprint(M_CREATOR)).toBe(beforeA)
    expect(await footprint(M_CTRL)).toBe(beforeB)
    // The reuse result carries data only: no function a caller could use to write.
    for (const r of [r1, r2]) for (const v of Object.values(r)) expect(typeof v).not.toBe("function")
  })
})

describe("B6 reuse reply and ParentMemo", () => {
  test("reuse reply and text (spec B1 9)", () => {
    const reply = buildReuseReply({ id: M_CREATOR, status: "running", rows: 2, waves: [{ wave: 1, rows: ["1", "2"] }], input: { title: "x", id: M_CREATOR, rows: [], type: "feature-release" } })
    expect(reply).toEqual({ id: M_CREATOR, status: "running", rows: 2, waves: [{ wave: 1, rows: ["1", "2"] }], reused: true, ignored: ["id", "rows", "title", "type"] })
    expect(reuseText(M_CREATOR, "running")).toBe(`mission ${M_CREATOR} exists and is yours (running); nothing was changed. Continue with studio_mission_get, add rows with studio_mission_update_row.`)
  })
  test("reuse result carries the live row count and status from the store", async () => {
    const r = await store.transaction(async (t) => leaseOnCreate(t, { mission: M_CREATOR, callerSession: swarm(HOLDER), now }))
    expect(r).toMatchObject({ kind: "reuse", status: "draft", rows: 2 })
  })
  test("ParentMemo: first observation wins, self-parent and empty ids ignored, bounded", () => {
    const m = new ParentMemo(3)
    m.observe(CHILD, HOLDER)
    m.observe(CHILD, OTHER)
    expect(m.parentOf(CHILD)).toBe(HOLDER)
    m.observe(GRAND, GRAND)
    m.observe("", HOLDER)
    m.observe(GRAND, "")
    expect(m.parentOf(GRAND)).toBeUndefined()
    m.observe("s1", "p1")
    m.observe("s2", "p2")
    m.observe("s3", "p3") // evicts the oldest (CHILD)
    expect(m.size).toBe(3)
    expect(m.parentOf(CHILD)).toBeUndefined()
    expect(m.parentOf("s3")).toBe("p3")
    expect(LEASE_PARENT_MEMO_MAX).toBeGreaterThan(0)
  })
})
