// 1.3.7 row 52 (A4 store half; SB1 section 7 as amended by REC RC-5): fan-out rows with tracked children.
// Store module only (src/store/mission/row-children.ts); mission-store / mission-tools wiring is rows 92, 100, 104.
// No server, no port: the store is opened on a temp folder; calls run inside store.transaction (one job per call).
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { CHILD_ID_RE, MISSION_ROW_CHILDREN_MAX } from "../../src/store/mission/plan-rules.ts"
import { applyChildren, checkChildrenClosed, childrenCounts, listChildren, type ChildPatch } from "../../src/store/mission/row-children.ts"

const BASE = process.env.REL137_A4_TEST_DIR ?? path.join(tmpdir(), "rel137-a4-children-test")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(path.join(BASE, "bun-"))
let tick = 1_900_000_000_000
const clock = () => ++tick

const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: clock })
afterAll(async () => {
  await store.close()
})
const M = store.missions

type S = Record<string, any>
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const U1 = { id: "U1", by: "user", date: "2026-11-23", text: "User approves the blueprint" }
let seq = 0

/** A running mission with rows 1 and 2; row 1 running unless `pending` is asked. */
async function mission(opts: { rowRunning?: boolean } = {}): Promise<string> {
  const id = `2026-11-23_a4-children-${++seq}`
  await store.transaction(async (t) => M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir: RUN }, rows: [row("1"), row("2")], decisions: [U1] } as never, { attested: true }))
  await store.transaction(async (t) => M.approve(t, id, "U1"))
  await store.transaction(async (t) => M.setStatus(t, id, "running"))
  if (opts.rowRunning !== false) await store.transaction(async (t) => M.updateRows(t, id, [{ id: "1", status: "running" } as never]))
  return id
}
const apply = (mi: string, patches: ChildPatch[], rowId = "1", evidence?: Parameters<typeof applyChildren>[5]) =>
  store.transaction(async (t) => applyChildren(t, mi, rowId, patches, "swarm", evidence))
const close = (mi: string, rowId = "1") => store.transaction(async (t) => checkChildrenClosed(t, mi, rowId))
async function refusal(p: Promise<unknown>): Promise<{ code?: string; details?: S }> {
  try {
    await p
    return {}
  } catch (e) {
    return { code: (e as S).code, details: (e as S).details }
  }
}
const kids = (mi: string, rowId = "1") => store.transaction(async (t) => listChildren(t, mi, rowId))

describe("rel137 A4 children: shape, id, cap", () => {
  test("RC-5 constants: id pattern and cap 40", () => {
    expect(MISSION_ROW_CHILDREN_MAX).toBe(40)
    expect(CHILD_ID_RE.test("F-A1")).toBe(true)
    expect(CHILD_ID_RE.test("src-012")).toBe(true)
    expect(CHILD_ID_RE.test("-a")).toBe(false)
  })

  test("a new id inserts pending, stored as given, with a row-change event {child, from: null, to}", async () => {
    const mi = await mission()
    const ch = await apply(mi, [{ id: "F-A1", label: "Figure A1", output: "figures/a1.svg" }])
    expect(ch).toEqual([{ child: "F-A1", from: null, to: "pending" }])
    const [k] = await kids(mi)
    expect([k.id, k.status, k.label, k.output]).toEqual(["F-A1", "pending", "Figure A1", "figures/a1.svg"])
    const ev = M.listEvents(mi).filter((e: S) => e.verb === "row-change" && e.detail?.child === "F-A1")
    expect(ev.length).toBe(1)
    expect(ev[0].detail).toEqual({ child: "F-A1", from: null, to: "pending" })
  })

  test("F-A1 and f-a1 are one id: the case variant is refused, no second child", async () => {
    const mi = await mission()
    await apply(mi, [{ id: "F-A1" }])
    const r = await refusal(apply(mi, [{ id: "f-a1", label: "dup" }]))
    expect(r.code).toBe("SCHEMA_INVALID")
    expect(r.details?.existing).toBe("F-A1")
    const r2 = await refusal(apply(mi, [{ id: "X-1" }, { id: "x-1" }]))
    expect(r2.code).toBe("SCHEMA_INVALID")
    expect((await kids(mi)).map((k) => k.id)).toEqual(["F-A1"])
  })

  test("bad ids, unknown fields, bad status and long text are SCHEMA_INVALID with a /children pointer", async () => {
    const mi = await mission()
    for (const p of [{ id: "-a" }, { id: "a_b" }, { id: "a b" }, { id: "x".repeat(41) }, { id: "a", op: "add" }, { id: "a", status: "closed" }, { id: "a", label: "" }, { id: "a", note: "n".repeat(4001) }]) {
      const r = await refusal(apply(mi, [p as ChildPatch]))
      expect(r.code).toBe("SCHEMA_INVALID")
      expect(String(r.details?.pointer)).toStartWith("/children")
    }
    expect(await kids(mi)).toEqual([])
  })

  test("cap 40: 41 patches in one call, and a 41st child on a row, are refused at /children", async () => {
    const mi = await mission()
    const many = (n: number, from = 0) => Array.from({ length: n }, (_, i) => ({ id: `C-${from + i}` }))
    expect((await refusal(apply(mi, many(41)))).details?.pointer).toBe("/children")
    await apply(mi, many(40))
    const r = await refusal(apply(mi, many(1, 40)))
    expect(r.code).toBe("SCHEMA_INVALID")
    expect(r.details?.pointer).toBe("/children")
    expect((await kids(mi)).length).toBe(40)
    // an existing id in another patch does not count twice
    await apply(mi, [{ id: "C-0", label: "relabel" }])
  })
})

describe("rel137 A4 children: moves", () => {
  test("pending -> running -> done in separate calls; counts follow", async () => {
    const mi = await mission()
    await apply(mi, [{ id: "a" }, { id: "b" }])
    await apply(mi, [{ id: "a", status: "running" }])
    await apply(mi, [{ id: "a", status: "done" }])
    const ks = await kids(mi)
    expect(ks.map((k) => [k.id, k.status])).toEqual([["a", "done"], ["b", "pending"]])
    expect(ks[0].timeStarted).toBeDefined()
    expect(ks[0].timeFinished).toBeDefined()
    expect(await store.transaction(async (t) => childrenCounts(t, mi))).toEqual({ "1": { total: 2, done: 1, dropped: 0, running: 0 } })
  })

  test("pending -> done, done -> running and changes to a closed child are STATUS_TRANSITION with details.child", async () => {
    const mi = await mission()
    await apply(mi, [{ id: "a" }, { id: "b", status: "running" }])
    let r = await refusal(apply(mi, [{ id: "a", status: "done" }]))
    expect([r.code, r.details?.child]).toEqual(["STATUS_TRANSITION", "a"])
    await apply(mi, [{ id: "b", status: "done" }])
    r = await refusal(apply(mi, [{ id: "b", status: "running" }]))
    expect([r.code, r.details?.child]).toEqual(["STATUS_TRANSITION", "b"])
    r = await refusal(apply(mi, [{ id: "b", label: "changed" }]))
    expect([r.code, r.details?.child]).toEqual(["STATUS_TRANSITION", "b"])
    // same status is no move
    expect(await apply(mi, [{ id: "b", status: "done" }])).toEqual([])
  })

  test("dropped needs a note", async () => {
    const mi = await mission()
    await apply(mi, [{ id: "a" }])
    const r = await refusal(apply(mi, [{ id: "a", status: "dropped" }]))
    expect([r.code, r.details?.missing]).toEqual(["STATUS_TRANSITION", "note"])
    await apply(mi, [{ id: "a", status: "dropped", note: "out of scope" }])
    expect((await kids(mi))[0]).toMatchObject({ status: "dropped", note: "out of scope" })
  })

  test("done in the same call as its start is DONE_WITHOUT_START; the whole job rolls back", async () => {
    const mi = await mission()
    await apply(mi, [{ id: "a" }])
    const r = await refusal(apply(mi, [{ id: "a", status: "running" }, { id: "a", status: "done" }]))
    expect([r.code, r.details?.row, r.details?.child]).toEqual(["DONE_WITHOUT_START", "1", "a"])
    expect((await kids(mi))[0].status).toBe("pending")
  })

  test("child moves need a running parent: pending parent STATUS_TRANSITION, done or dropped parent ROW_CLOSED", async () => {
    const mi = await mission({ rowRunning: false })
    await apply(mi, [{ id: "a" }]) // declaring under a pending parent is allowed
    const r = await refusal(apply(mi, [{ id: "a", status: "running" }]))
    expect([r.code, r.details?.parent]).toEqual(["STATUS_TRANSITION", "pending"])
    await store.transaction(async (t) => M.recordDecision(t, mi, { id: "C2", by: "controller", date: "2026-11-23", text: "drop row 2 of the test mission" } as never))
    await store.transaction(async (t) => M.updateRows(t, mi, [{ id: "2", status: "dropped", note: "not needed" } as never], { decision: "C2" }))
    const r2 = await refusal(apply(mi, [{ id: "z" }], "2"))
    expect(r2.code).toBe("ROW_CLOSED")
    expect((await refusal(apply(mi, [{ id: "z" }], "9"))).code).toBe("ROW_UNKNOWN")
  })

  test("child done runs the evidence seam with the child's output and time_started", async () => {
    const mi = await mission()
    await apply(mi, [{ id: "a", output: "out/a.md", status: "running" }])
    const seen: S[] = []
    await apply(mi, [{ id: "a", status: "done" }], "1", { evidence: (_q, i) => void seen.push(i) })
    expect(seen.length).toBe(1)
    expect(seen[0]).toMatchObject({ mission: mi, row: "1", child: "a", output: "out/a.md" })
    expect(typeof seen[0].startAt).toBe("number")
    await apply(mi, [{ id: "b", output: "out/b.md", status: "running" }])
    const r = await refusal(
      apply(mi, [{ id: "b", status: "done" }], "1", {
        evidence: () => {
          throw Object.assign(new Error("OUTPUT_MISSING"), { code: "OUTPUT_MISSING" })
        },
      }),
    )
    expect(r.code).toBe("OUTPUT_MISSING")
    expect((await kids(mi)).find((k) => k.id === "b")!.status).toBe("running")
  })
})

describe("rel137 A4 children: close rule", () => {
  test("no children: the row may close", async () => {
    const mi = await mission()
    await close(mi)
  })

  test("open children refuse CHILDREN_OPEN reason open with the open ids", async () => {
    const mi = await mission()
    await apply(mi, [{ id: "a" }, { id: "b" }, { id: "c" }])
    await apply(mi, [{ id: "a", status: "running" }, { id: "c", status: "dropped", note: "n/a" }])
    const r = await refusal(close(mi))
    expect(r.code).toBe("CHILDREN_OPEN")
    expect(r.details).toEqual({ row: "1", open: ["a", "b"], reason: "open" })
  })

  test("open list is capped at 20 with more", async () => {
    const mi = await mission()
    await apply(mi, Array.from({ length: 25 }, (_, i) => ({ id: `K-${String(i).padStart(2, "0")}` })))
    const r = await refusal(close(mi))
    expect(r.details?.open.length).toBe(20)
    expect(r.details?.more).toBe(5)
  })

  test("all children dropped refuses CHILDREN_OPEN reason all-dropped", async () => {
    const mi = await mission()
    await apply(mi, [{ id: "a" }, { id: "b" }])
    await apply(mi, [{ id: "a", status: "dropped", note: "x" }, { id: "b", status: "dropped", note: "y" }])
    const r = await refusal(close(mi))
    expect(r.code).toBe("CHILDREN_OPEN")
    expect(r.details).toEqual({ row: "1", open: [], reason: "all-dropped" })
  })

  test("every child done or dropped and at least one done: the row may close", async () => {
    const mi = await mission()
    await apply(mi, [{ id: "a", status: "running" }, { id: "b" }])
    await apply(mi, [{ id: "a", status: "done" }, { id: "b", status: "dropped", note: "merged into a" }])
    await close(mi)
  })
})

describe("rel137 A4 children: closed mission", () => {
  test("applyChildren on a cancelled mission is MISSION_CLOSED; a raw insert hits the 0012 trigger", async () => {
    const mi = await mission()
    await store.transaction(async (t) => M.recordDecision(t, mi, { id: "C1", by: "controller", date: "2026-11-23", text: "cancel the test mission" } as never))
    await store.transaction(async (t) => M.setStatus(t, mi, "cancelled", { decision: "C1" }))
    expect((await refusal(apply(mi, [{ id: "a" }]))).code).toBe("MISSION_CLOSED")
    const r = await refusal(
      store.transaction(async (t) => {
        t.run("INSERT INTO mission_row_child (mission_id, row_id, child_id, status, time_created, time_updated) VALUES (?, '1', 'raw', 'pending', ?, ?)", [mi, t.now, t.now])
      }),
    )
    expect(r.code).toBe("MISSION_CLOSED")
  })
})
