// Swarm 1.3.8 row 92b (H138-12, spec MC 2.3-2.5, 2.8; RC-7, RC-9): the write lease wired into mission-store.ts.
// Real SqliteStudioStore over a temp folder with a controllable clock; synthetic session refs only.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync } from "node:fs"
import os from "node:os"
import { join } from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { MissionRowInput, MissionWriteOptions, NewMission, SessionLink } from "../../src/store/mission/index.ts"
import { MISSION_LEASE_STALE_MS } from "../../src/store/mission/plan-rules.ts"
import { readMissionHolder } from "../../src/store/mission/lease.ts"

const BASE = join(os.tmpdir(), "rel138-lease-write")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(join(BASE, "run-"))
let now = 1_900_000_000_000
const clock = () => now

const HOLDER = "ses_0123456789abSYN138HOLDER01"
const CHILD = "ses_0123456789abSYN138CHILD001"
const CHILD2 = "ses_0123456789abSYN138CHILD002"
const GRAND = "ses_0123456789abSYN138GRAND001"
const OTHER = "ses_0123456789abSYN138OTHER001"
const swarm = (ref: string, role?: SessionLink["role"]): SessionLink => ({ client: "swarm", ref, ...(role ? { role } : {}) })
const proven = (ref: string, parent?: string, role?: SessionLink["role"]): MissionWriteOptions => ({ session: swarm(ref, role), callerProven: true, ...(parent ? { callerParent: parent } : {}) })
const claude: MissionWriteOptions = { session: { client: "claude", ref: "claude-session-syn138" }, callerProven: false }

const row = (id: string): MissionRowInput => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const mission = (id: string): NewMission => ({ id, title: "H138-12 lease", type: "feature-release", owner: "master-controller", project: { dir: join(RUN, "project") }, rows: [row("1")] })
const finding = (id: string) => ({ id, severity: "low", title: "seen", sourceRow: "1", ownerRow: "1", status: "open" }) as never

let store: SqliteStudioStore
const M = () => store.missions
const tx = <T>(fn: (t: Parameters<Parameters<SqliteStudioStore["transaction"]>[0]>[0]) => T) => store.transaction(async (t) => fn(t))
const outcome = async (p: Promise<unknown>): Promise<{ code: string; message: string; details: Record<string, any> }> => {
  try {
    await p
    return { code: "ok", message: "", details: {} }
  } catch (e) {
    const x = e as { code?: string; message: string; details?: Record<string, any> }
    return { code: x.code ?? "throw", message: x.message, details: x.details ?? {} }
  }
}
const footprint = (m: string) =>
  tx((t) => ({
    events: t.get<{ n: number }>("SELECT count(*) AS n FROM mission_event WHERE mission_id = ?", [m])!.n,
    sessions: t.all("SELECT client, session_ref, role, time_linked FROM mission_session WHERE mission_id = ? ORDER BY session_ref", [m]),
    updated: t.get<{ u: number }>("SELECT time_updated AS u FROM mission WHERE id = ?", [m])!.u,
    rows: t.all("SELECT row_id, status, note FROM mission_row WHERE mission_id = ? ORDER BY row_id", [m]),
    findings: t.get<{ n: number }>("SELECT count(*) AS n FROM mission_finding WHERE mission_id = ?", [m])!.n,
  }))
const holderOf = (m: string) => tx((t) => readMissionHolder(t, m))
const roleOf = (m: string, ref: string) => tx((t) => t.get<{ role: string | null }>("SELECT role FROM mission_session WHERE mission_id = ? AND session_ref = ?", [m, ref])?.role)

let n = 0
const held = async (): Promise<string> => {
  const id = `2026-11-25_lease-w${++n}`
  await tx((t) => M().create(t, mission(id), { session: swarm(HOLDER, "controller") }))
  now += 1000
  return id
}

beforeAll(async () => {
  store = new SqliteStudioStore()
  await store.open(join(RUN, "store"), { release: "1.3.8", log: () => {}, agentClock: clock })
}, 30_000)
afterAll(async () => {
  await store.close()
})

describe("lease_other_root_refused", () => {
  test("a proven other root is refused MISSION_HELD other-root-session on every write kind; nothing changes", async () => {
    const m = await held()
    const before = await footprint(m)
    const o = proven(OTHER)
    const writes: Array<[string, Promise<unknown>]> = [
      ["update_row", tx((t) => M().updateRows(t, m, [{ id: "1", note: "hijack" } as never], {}, o))],
      ["set_status", tx((t) => M().setStatus(t, m, "cancelled", { decision: "C1" }, o))],
      ["record_decision", tx((t) => M().recordDecision(t, m, { id: "C9", by: "controller", date: "2026-11-25", text: "x" }, o))],
      ["record_finding", tx((t) => M().recordFinding(t, m, finding("F-9"), o))],
      ["link_session", tx((t) => M().linkSession(t, m, swarm(OTHER, "controller"), o))],
      ["report", tx((t) => M().linkReport(t, { documentId: "doc_missing", mission: m, kind: "row", row: "1" }, o))],
      ["checkpoint", tx((t) => M().recordCheckpoint(t, m, "1", { n: 1, m: 2 }, o))],
      ["message", tx((t) => M().postMessage(t, m, { from: "agent", to: "controller", kind: "report", text: "x" }, o))],
      ["open_item", tx((t) => M().addOpenItem(t, m, { text: "x" } as never, o))],
      ["request_decision", tx((t) => M().requestDecision(t, m, { id: "D-1", question: "q", options: [{ id: "a", label: "A", consequence: "a" }, { id: "b", label: "B", consequence: "b" }] }, o))],
    ]
    for (const [name, p] of writes) {
      const r = await outcome(p)
      expect({ name, code: r.code, reason: r.details.reason, handover: r.details.handover }).toEqual({ name, code: "MISSION_HELD", reason: "other-root-session", handover: "card" })
    }
    expect(await footprint(m)).toEqual(before)
  })

  test("details and plain message (spec MC 2.8)", async () => {
    const m = await held()
    const h = (await holderOf(m))!
    const r = await outcome(tx((t) => M().recordFinding(t, m, finding("F-1"), proven(OTHER))))
    expect(r.details).toEqual({
      mission: m,
      holder: { session: HOLDER, lastSeen: new Date(h.seenAt).toISOString(), stale: false },
      reason: "other-root-session",
      handover: "card",
      staleAt: new Date(h.seenAt + MISSION_LEASE_STALE_MS).toISOString(),
    })
    expect(r.message).toBe(
      `MISSION_HELD: mission ${m} is held by another session (${HOLDER}, last active ${new Date(h.seenAt).toISOString()}); this session may not write to it. Ask the person to hand it over on the card, or wait: after 6 hours without activity (from ${new Date(h.seenAt + MISSION_LEASE_STALE_MS).toISOString()}) the next session that writes takes it over`,
    )
  })

  test("lease_rehome_finding_on_held_mission_warns (RC-7): the rehome finding write is refused with the code the journal names", async () => {
    const m = await held()
    const r = await outcome(tx((t) => M().recordFinding(t, m, finding("F-rehome"), proven(OTHER))))
    expect(r.code).toBe("MISSION_HELD")
    expect((await footprint(m)).findings).toBe(0)
  })
})

describe("lease_holder_and_children_accepted", () => {
  test("the holder writes; a proven child and grandchild write; a child's write refreshes the holder's time_linked", async () => {
    const m = await held()
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-1"), proven(HOLDER))))).code).toBe("ok")
    now += 5000
    const before = (await holderOf(m))!.seenAt
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-2"), proven(CHILD, HOLDER))))).code).toBe("ok")
    const after = (await holderOf(m))!
    expect(after.session).toBe(HOLDER)
    expect(after.seenAt).toBe(now)
    expect(after.seenAt).toBeGreaterThan(before)
    // the grandchild is recognised through the proven child's memoised parent
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-3"), proven(GRAND, CHILD))))).code).toBe("ok")
  })

  test("lease_child_cannot_become_controller: a child's controller link is stored as driver and noted", async () => {
    const m = await held()
    const notes = await tx((t) => {
      M().recordFinding(t, m, finding("F-1"), proven(CHILD, HOLDER, "controller"))
      return M().leaseNoticesOf(t)
    })
    expect(await roleOf(m, CHILD)).toBe("driver")
    expect(notes).toEqual([{ mission: m, action: "role-replaced", session: CHILD, from: "controller", to: "driver" }])
    expect((await holderOf(m))!.session).toBe(HOLDER)
    await tx((t) => M().linkSession(t, m, swarm(CHILD2, "controller"), proven(CHILD, HOLDER)))
    expect(await roleOf(m, CHILD2)).toBe("driver")
    expect((await holderOf(m))!.session).toBe(HOLDER)
  })

  test("lease_holder_role_not_lowered: the holder's own link with another role keeps controller", async () => {
    const m = await held()
    await tx((t) => M().recordFinding(t, m, finding("F-1"), proven(HOLDER, undefined, "viewer")))
    expect(await roleOf(m, HOLDER)).toBe("controller")
    await tx((t) => M().linkSession(t, m, swarm(HOLDER, "driver"), proven(CHILD, HOLDER)))
    expect(await roleOf(m, HOLDER)).toBe("controller")
    expect((await holderOf(m))!.session).toBe(HOLDER)
  })
})

describe("lease_forged_caller_refused and claude callers", () => {
  test("callerProven false naming the holder (and its parent) is refused caller-unproven, also when the holder is stale", async () => {
    const m = await held()
    const forged: MissionWriteOptions = { session: swarm(HOLDER), callerProven: false }
    const r = await outcome(tx((t) => M().recordFinding(t, m, finding("F-1"), forged)))
    expect({ code: r.code, reason: r.details.reason, handover: r.details.handover }).toEqual({ code: "MISSION_HELD", reason: "caller-unproven", handover: null })
    expect(r.message).toBe(`MISSION_HELD: mission ${m} is held by a Swarm session and this call carries no valid caller proof, so Studio cannot tell it comes from that session; the write is refused`)
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-1"), { session: swarm(CHILD), callerParent: HOLDER, callerProven: false })))).details.reason).toBe("caller-unproven")
    now += MISSION_LEASE_STALE_MS + 60_000
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-1"), { session: swarm(OTHER), callerProven: false })))).details.reason).toBe("caller-unproven")
    expect((await holderOf(m))!.session).toBe(HOLDER)
  })

  test("lease_claude_caller_refused_on_swarm_mission: refused caller-unproven and never takes it over, even when stale", async () => {
    const m = await held()
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-1"), claude)))).details.reason).toBe("caller-unproven")
    // a claude session flagged proven is still unproven (C-4)
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-1"), { ...claude, callerProven: true })))).details.reason).toBe("caller-unproven")
    now += MISSION_LEASE_STALE_MS + 60_000
    const before = await footprint(m)
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-1"), { ...claude, callerProven: true })))).code).toBe("MISSION_HELD")
    expect(await footprint(m)).toEqual(before)
    expect((await holderOf(m))!.session).toBe(HOLDER)
  })

  test("lease_claude_holder_unchanged: a claude-held mission accepts other writers (R-MC-1)", async () => {
    const m = "2026-11-25_lease-claude-held"
    await tx((t) => M().create(t, mission(m), { session: { client: "claude", ref: "claude-holder-syn138", role: "controller" } }))
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-1"), proven(OTHER))))).code).toBe("ok")
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-2"), claude)))).code).toBe("ok")
  })
})

describe("lease_trusted_and_attested_exempt", () => {
  test("opts undefined and attested writes are accepted and never change the holder", async () => {
    const m = await held()
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-1")))))).toMatchObject({ code: "ok" })
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-2"), { session: swarm(OTHER, "controller") }))))).toMatchObject({ code: "ok" })
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-3"), { attested: true, callerProven: false, session: swarm(CHILD2, "controller") }))))).toMatchObject({ code: "ok" })
    expect(await roleOf(m, CHILD2)).toBe("driver")
  })
})

describe("lease_memo_proven_only (RC-9)", () => {
  test("an unproven parent is never memoised; a proven one is", async () => {
    const m = await held()
    const G2 = "ses_0123456789abSYN138GRAND002"
    const C3 = "ses_0123456789abSYN138CHILD003"
    // unproven write by C3 naming the holder as parent: refused, and it plants nothing
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-1"), { session: swarm(C3), callerParent: HOLDER, callerProven: false })))).code).toBe("MISSION_HELD")
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-2"), proven(G2, C3))))).details.reason).toBe("other-root-session")
    // trusted code does not feed the memo either
    await tx((t) => M().recordFinding(t, m, finding("F-3"), { session: swarm(C3), callerParent: HOLDER }))
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-4"), proven(G2, C3))))).code).toBe("MISSION_HELD")
    // a proven write by C3 is remembered
    await tx((t) => M().recordFinding(t, m, finding("F-5"), proven(C3, HOLDER)))
    expect((await outcome(tx((t) => M().recordFinding(t, m, finding("F-6"), proven(G2, C3))))).code).toBe("ok")
  })
})

describe("lease_every_write_guarded", () => {
  test("every public MissionStore method with a MissionWriteOptions parameter calls the lease (directly or by delegation)", () => {
    const src = readFileSync(join(import.meta.dir, "../../src/store/mission/mission-store.ts"), "utf8")
    const cls = src.slice(src.indexOf("export class MissionStore"))
    // the signature runs from the method name to its first body line (indent 4 after a line ending in "{")
    const methods = [...cls.matchAll(/^  ([a-z][A-Za-z]*)\(/gm)]
      .map((x) => ({ name: x[1]!, at: x.index!, sig: cls.slice(x.index!, cls.indexOf("{\n    ", x.index!)) }))
      .filter((x) => /MissionWriteOptions/.test(x.sig))
    const body = (at: number) => {
      const next = cls.slice(at + 1).search(/^  (?:private |static |get )?[a-zA-Z]+\(/m)
      return cls.slice(at, next === -1 ? undefined : at + 1 + next)
    }
    const delegates: Record<string, string> = { create: "leaseOnCreate", recordReport: "this.linkReport(", ownerInstruction: "this.postMessage(" }
    const missing = methods.filter((x) => !body(x.at).includes(delegates[x.name] ?? "this.leaseGuard(")).map((x) => x.name)
    expect(methods.length).toBeGreaterThanOrEqual(20)
    expect(missing).toEqual([])
    expect(body(cls.indexOf("  private afterWrite(")).includes("this.leaseGuard(")).toBe(true)
  })
})
