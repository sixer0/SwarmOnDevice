// Swarm 1.3.8 row 93 (H138-12, spec MC 2.3, 2.6 (c), 2.8; RC-2): the lease refusal through the MCP tools.
// `lease_mcp_reply`: code MISSION_HELD, details reason and handover, plain message, `next`, N-12 log line.
// `lease_mcp_call_never_trusted_code` (RC-2): writeOptions passes callerProven === true only; a truthy non-boolean or an
// absent flag is refused caller-unproven. Plus the handover reply line and the replaced-role session note.
// No server, no port: store on a temp folder, tools called through missionTools(); synthetic session refs only.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync } from "node:fs"
import os from "node:os"
import { join } from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { SessionLink } from "../../src/store/mission/index.ts"
import { MISSION_LEASE_STALE_MS } from "../../src/store/mission/plan-rules.ts"
import { readMissionHolder } from "../../src/store/mission/lease.ts"
import { missionTools, writeOptions } from "../../src/mcp-host/mission/mission-tools.ts"
import type { HostToolSession } from "../../src/mcp-host/tool-table.ts"

const BASE = join(os.tmpdir(), "rel138-lease-mcp")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(join(BASE, "run-"))
let now = 1_900_000_000_000
const ROOT = join(RUN, "project")

const HOLDER = "ses_0123456789abSYN138HOLDER01"
const CHILD = "ses_0123456789abSYN138CHILD001"
const OTHER = "ses_0123456789abSYN138OTHER001"

type S = Record<string, any>
type Line = { level: string; source: string; message: string; context?: Record<string, unknown> }
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const finding = (id: string) => ({ id, severity: "low", title: "seen", sourceRow: "1", ownerRow: "1", status: "open" })
const swarmCall = (ref: string, extra: Partial<HostToolSession> | Record<string, unknown> = {}) => ({ sessionId: `mcp-${ref.slice(-6)}`, agentId: "swarm", callerSession: ref, fileRoot: ROOT, ...extra }) as unknown as HostToolSession
const proven = (ref: string, parent?: string) => swarmCall(ref, { callerProven: true, ...(parent ? { callerParent: parent } : {}) })

let store: SqliteStudioStore
const lines: Line[] = []
const tools = () => missionTools(store, { log: (level, source, message, context) => lines.push({ level, source, message, context }) })
const call = (name: string, args: S, s: HostToolSession) => tools().find((t) => t.name === name)!.call(args, s)
const tx = <T>(fn: (t: Parameters<Parameters<SqliteStudioStore["transaction"]>[0]>[0]) => T) => store.transaction(async (t) => fn(t))
const holderOf = async (m: string) => (await tx((t) => readMissionHolder(t, m)))!
const footprint = (m: string) =>
  tx((t) => ({
    events: t.get<{ n: number }>("SELECT count(*) AS n FROM mission_event WHERE mission_id = ?", [m])!.n,
    sessions: t.all("SELECT client, session_ref, role, time_linked FROM mission_session WHERE mission_id = ? ORDER BY session_ref", [m]),
    updated: t.get<{ u: number }>("SELECT time_updated AS u FROM mission WHERE id = ?", [m])!.u,
    findings: t.get<{ n: number }>("SELECT count(*) AS n FROM mission_finding WHERE mission_id = ?", [m])!.n,
  }))

let n = 0
const held = async (): Promise<string> => {
  const id = `2026-11-25_lease-mcp${++n}`
  const holder: SessionLink = { client: "swarm", ref: HOLDER, role: "controller" }
  await tx((t) => store.missions.create(t, { id, title: "H138-12 lease reply", type: "feature-release", owner: "master-controller", project: { dir: ROOT }, rows: [row("1")] } as never, { session: holder }))
  now += 1000
  return id
}
const refusalLines = (m: string) => lines.filter((l) => l.message === "mission write refused" && l.context?.mission === m)

beforeAll(async () => {
  mkdirSync(ROOT, { recursive: true })
  store = new SqliteStudioStore()
  await store.open(join(RUN, "store"), { release: "1.3.8", log: () => {}, agentClock: () => now })
}, 30_000)
afterAll(async () => {
  await store.close()
})

describe("lease_mcp_reply", () => {
  test("other-root-session: record_finding and update_row from a proven other root get MISSION_HELD with reason, holder, handover card, staleAt, a plain message, next and one N-12 line; nothing is written", async () => {
    const m = await held()
    const seen = (await holderOf(m)).seenAt
    const before = await footprint(m)
    for (const [name, args] of [
      ["studio_mission_record_finding", { mission: m, finding: finding("F-1") }],
      ["studio_mission_update_row", { mission: m, rows: [{ id: "1", note: "from another root" }] }],
    ] as const) {
      const res = await call(name, args, proven(OTHER))
      const sc = res.structuredContent as S
      const text = (res.content[0] as { text: string }).text
      console.log(`[row93] ${name} other-root reply: ${text.slice(0, 300)}`)
      expect(res.isError).toBe(true)
      expect(sc.code).toBe("MISSION_HELD")
      expect(sc.error.details).toMatchObject({ mission: m, reason: "other-root-session", handover: "card", holder: { session: HOLDER, stale: false }, staleAt: new Date(seen + MISSION_LEASE_STALE_MS).toISOString() })
      expect(sc.error.message).toBe(`mission ${m} is held by another session (${HOLDER}, last active ${new Date(seen).toISOString()}); this session may not write to it. Ask the person to hand it over on the card, or wait: after 6 hours without activity (from ${new Date(seen + MISSION_LEASE_STALE_MS).toISOString()}) the next session that writes takes it over`)
      expect(text.startsWith(`ditolak MISSION_HELD: mission ${m} is held by another session`)).toBe(true)
      expect(text).toContain(`"reason":"other-root-session"`)
      expect(text).toContain(`"handover":"card"`)
      expect(typeof sc.next).toBe("string")
      expect(text).toContain("\nnext: ")
    }
    expect(await footprint(m)).toEqual(before)
    expect(refusalLines(m).map((l) => ({ level: l.level, context: l.context }))).toEqual([
      { level: "warn", context: { mission: m, code: "MISSION_HELD", agent: "swarm" } },
      { level: "warn", context: { mission: m, code: "MISSION_HELD", agent: "swarm" } },
    ])
  })

  test("caller-unproven: an unproven Swarm call naming the holder's own session is refused with handover null and the plain reason", async () => {
    const m = await held()
    const res = await call("studio_mission_record_finding", { mission: m, finding: finding("F-1") }, swarmCall(HOLDER, { callerProven: false }))
    const sc = res.structuredContent as S
    expect(sc.code).toBe("MISSION_HELD")
    expect(sc.error.details).toMatchObject({ mission: m, reason: "caller-unproven", handover: null, holder: { session: HOLDER } })
    expect(sc.error.message).toBe(`mission ${m} is held by a Swarm session and this call carries no valid caller proof, so Studio cannot tell it comes from that session; the write is refused`)
    expect((res.content[0] as { text: string }).text).toContain(`"reason":"caller-unproven"`)
    expect(refusalLines(m).map((l) => l.context?.code)).toEqual(["MISSION_HELD"])
  })

  test("the holder (proven) and its proven child write through the tools", async () => {
    const m = await held()
    expect((await call("studio_mission_record_finding", { mission: m, finding: finding("F-1") }, proven(HOLDER))).isError).toBeFalsy()
    expect((await call("studio_mission_record_finding", { mission: m, finding: finding("F-2") }, proven(CHILD, HOLDER))).isError).toBeFalsy()
    expect(refusalLines(m)).toEqual([])
  })

  test("a claude caller on a Swarm-held mission is refused caller-unproven", async () => {
    const m = await held()
    const res = await call("studio_mission_record_finding", { mission: m, finding: finding("F-1") }, { sessionId: "mcp-claude", agentId: "claude", fileRoot: ROOT } as unknown as HostToolSession)
    expect((res.structuredContent as S).error.details.reason).toBe("caller-unproven")
  })
})

describe("lease_mcp_call_never_trusted_code (RC-2)", () => {
  test("writeOptions sets callerProven to an explicit boolean, true only for exactly true", () => {
    for (const [v, want] of [
      [true, true],
      [false, false],
      [undefined, false],
      [1, false],
      ["true", false],
      [{}, false],
    ] as const) {
      const o = writeOptions({}, swarmCall(HOLDER, v === undefined ? {} : { callerProven: v }))
      expect("callerProven" in o).toBe(true)
      expect(o.callerProven).toBe(want)
    }
  })

  test("a truthy non-boolean callerProven (1, \"true\") naming the holder does not pass: refused caller-unproven", async () => {
    const m = await held()
    for (const v of [1, "true"]) {
      const res = await call("studio_mission_record_finding", { mission: m, finding: finding("F-1") }, swarmCall(HOLDER, { callerProven: v }))
      expect({ code: (res.structuredContent as S).code, reason: (res.structuredContent as S).error?.details?.reason }).toEqual({ code: "MISSION_HELD", reason: "caller-unproven" })
    }
  })

  test("an MCP call without callerProven is never trusted code: refused caller-unproven", async () => {
    const m = await held()
    const res = await call("studio_mission_update_row", { mission: m, rows: [{ id: "1", note: "no flag" }] }, swarmCall(HOLDER))
    expect((res.structuredContent as S).error.details.reason).toBe("caller-unproven")
  })
})

describe("lease notices in the reply", () => {
  test("stale handover: the proven root's reply says the mission is now held by this session (data.lease); a dry run hands nothing over", async () => {
    const m = await held()
    now = (await holderOf(m)).seenAt + MISSION_LEASE_STALE_MS + 1
    const dry = await call("studio_mission_record_finding", { mission: m, dryRun: true, finding: finding("F-1") }, proven(OTHER))
    expect((dry.content[0] as { text: string }).text).not.toContain("is now held by this session")
    expect((dry.structuredContent as S).lease).toBeUndefined()
    expect((await holderOf(m)).session).toBe(HOLDER)
    const res = await call("studio_mission_record_finding", { mission: m, finding: finding("F-1") }, proven(OTHER))
    const text = (res.content[0] as { text: string }).text
    console.log(`[row93] stale handover reply: ${text}`)
    expect(res.isError).toBeFalsy()
    expect(text).toContain(`\nmission ${m} was idle for more than 6 hours and is now held by this session`)
    expect((res.structuredContent as S).lease).toEqual([{ mission: m, action: "handover", via: "stale", from: HOLDER, to: OTHER, idleMs: MISSION_LEASE_STALE_MS + 1 }])
    expect((await holderOf(m)).session).toBe(OTHER)
    now += 1000
  })

  test("a child that links as controller gets a session note that it is linked as driver", async () => {
    const m = await held()
    const res = await call("studio_mission_update_row", { mission: m, session: { client: "swarm", ref: CHILD, role: "controller" }, rows: [{ id: "1", note: "child work" }] }, proven(CHILD, HOLDER))
    const sc = res.structuredContent as S
    console.log(`[row93] role-replaced reply: ${(res.content[0] as { text: string }).text}`)
    expect(res.isError).toBeFalsy()
    const want = `mission.sessions: session ${CHILD} is linked as driver, not controller; the mission is held by the session that started it, and only that session is its controller`
    expect(sc.sessionNotes).toContain(want)
    expect((res.content[0] as { text: string }).text).toContain(want)
    expect(sc.lease).toEqual([{ mission: m, action: "role-replaced", session: CHILD, from: "controller", to: "driver" }])
    expect((await holderOf(m)).session).toBe(HOLDER)
  })

  test("a call with no lease effect carries no lease key and no extra line", async () => {
    const m = await held()
    const res = await call("studio_mission_record_finding", { mission: m, finding: finding("F-1") }, proven(HOLDER))
    expect((res.structuredContent as S).lease).toBeUndefined()
    expect((res.content[0] as { text: string }).text).not.toContain("now held")
  })
})
