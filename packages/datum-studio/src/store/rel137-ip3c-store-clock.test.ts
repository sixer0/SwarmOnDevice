// 1.3.7 IP-3c (C30, row 92 request): the Studio store hands its own clock to the mission store, so the derived
// heartbeat flags (stuckRunning, rowActivity, waitingForPerson) of `store.missions.get` follow the store clock
// (`agentClock` in tests) instead of Date.now(). Driven only through SqliteStudioStore; no second MissionStore.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "./index.ts"
import type { StoreTx } from "./types.ts"
import type { MissionWriteOptions } from "./mission/types.ts"
import { STUCK_RUNNING_MS } from "./mission/plan-rules.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-ip3c-"))
const PROJECT = path.join(RUN, "project")
mkdirSync(PROJECT, { recursive: true })

// A store clock that starts at the wall clock and only moves when the test moves it.
const START = Date.now()
const clock = { now: START }
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: () => clock.now })
afterAll(async () => {
  await store.close()
})

const ROOT: MissionWriteOptions = { autonomousMode: true }
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })

describe("IP-3c: derived mission flags use the store clock", () => {
  test("rel137_ip3c_stuck_running_follows_store_clock", async () => {
    const M = store.missions
    const m = "2026-11-23_ip3c-clock"
    await tx((t) => M.create(t, { id: m, title: "Clock mission", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1"), row("2")] } as never, ROOT))
    await tx((t) => M.recordDecision(t, m, { id: "C1", by: "controller", date: "2026-11-23", text: "blueprint self-approved", autonomous: true } as never, ROOT))
    await tx((t) => M.approve(t, m, "C1", ROOT))
    await tx((t) => M.updateRows(t, m, [{ id: "1", status: "running" }], {}, ROOT))

    // rowActivity is written at the store clock
    expect(Date.parse(M.get(m)!.derived.rowActivity!["1"]!)).toBe(START)
    expect(M.get(m)!.derived.flags!.stuckRunning).toEqual([])

    // only the store clock moves past the stuck threshold; the wall clock has moved by milliseconds
    clock.now = START + STUCK_RUNNING_MS + 1
    expect(M.get(m)!.derived.flags!.stuckRunning).toEqual(["1"])

    // and back inside the threshold the flag clears again (the flag is derived on read, never stored)
    clock.now = START + 1000
    expect(M.get(m)!.derived.flags!.stuckRunning).toEqual([])
  })
})
