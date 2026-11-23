// Swarm 1.3.7 row 61: D2 heartbeat read model (heartbeat.ts). Spec B1 4.4 and 10, RC-7 (one waitingForPerson rule),
// RC-23 (thresholds from plan-rules.ts). Pure functions on a test clock; the store wiring is row 92.
import { describe, expect, test } from "bun:test"
import {
  deriveHeartbeat,
  fastCloseNote,
  heartbeatFlags,
  lastActivity,
  listItemWaiting,
  rowActivity,
  waitingForPerson,
  type HeartbeatRow,
} from "../../src/store/mission/heartbeat.ts"
import { FAST_CLOSE_MS, STUCK_RUNNING_MS } from "../../src/store/mission/plan-rules.ts"
import { rowDispatchedAt } from "../../src/store/mission/output-gate.ts"

const T0 = Date.parse("2026-11-19T22:27:04.000Z")

describe("row 61 waitingForPerson (RC-7 store rule)", () => {
  test("draft mission with an open request and no running row: true", () => {
    expect(waitingForPerson({ missionStatus: "draft", rows: [{ status: "pending" }], openRequests: 1 })).toBe(true)
  })

  test("approved mission with an open request: true", () => {
    expect(waitingForPerson({ missionStatus: "approved", rows: [{ status: "pending" }], openRequests: 2 })).toBe(true)
  })

  test("running mission with a running row: false, even with an open request", () => {
    expect(
      waitingForPerson({ missionStatus: "running", rows: [{ status: "running" }, { status: "pending" }], openRequests: 1 }),
    ).toBe(false)
  })

  test("running mission, no running row, uncleared awaitingHumanCheck: true", () => {
    const rows = [
      { status: "done" as const, awaitingHumanCheck: { checks: ["labels_verified" as const], since: "2026-11-19T22:00:00.000Z" } },
      { status: "pending" as const },
    ]
    expect(waitingForPerson({ missionStatus: "running", rows, openRequests: 0 })).toBe(true)
  })

  test("a cleared awaitingHumanCheck does not wait", () => {
    const rows = [
      {
        status: "done" as const,
        awaitingHumanCheck: {
          checks: ["labels_verified" as const],
          since: "2026-11-19T22:00:00.000Z",
          clearedBy: "U3",
          clearedAt: "2026-11-19T22:10:00.000Z",
        },
      },
    ]
    expect(waitingForPerson({ missionStatus: "running", rows, openRequests: 0 })).toBe(false)
  })

  test("a dropped row's uncleared check does not hold the mission waiting", () => {
    const rows = [{ status: "dropped" as const, awaitingHumanCheck: { checks: ["labels_verified" as const], since: "x" } }]
    expect(waitingForPerson({ missionStatus: "running", rows, openRequests: 0 })).toBe(false)
  })

  test("nothing open: false", () => {
    expect(waitingForPerson({ missionStatus: "running", rows: [{ status: "pending" }], openRequests: 0 })).toBe(false)
  })

  test("paused, done and cancelled missions never wait", () => {
    for (const missionStatus of ["paused", "done", "cancelled"] as const) {
      expect(waitingForPerson({ missionStatus, rows: [], openRequests: 1 })).toBe(false)
    }
  })

  test("the list item carries the flag as true or leaves it absent", () => {
    expect(listItemWaiting({ missionStatus: "draft", rows: [], openRequests: 1 })).toBe(true)
    expect(listItemWaiting({ missionStatus: "running", rows: [{ status: "running" }], openRequests: 1 })).toBeUndefined()
    const item: { waitingForPerson?: true } = {}
    const w = listItemWaiting({ missionStatus: "draft", rows: [], openRequests: 1 })
    if (w) item.waitingForPerson = w
    expect(JSON.parse(JSON.stringify(item))).toEqual({ waitingForPerson: true })
  })
})

describe("row 61 fastClose (T3 fixture t3_rows_done_no_proof, lanjutan)", () => {
  // 02a T3: lanjutan rows 12-15, 38, 39, 41, 45-47, 49-51 closed under 10 s; row 12 took 7.7 s, the rest 0 ms
  // (running and done in one update_row, same ms). v2 row 81 took 226 s and is not a fast close.
  const fast = ["13", "14", "15", "38", "39", "41", "45", "46", "47", "49", "50", "51"]
  const rows: HeartbeatRow[] = [
    { id: "12", status: "done", startedAt: T0, finishedAt: T0 + 7_700 },
    ...fast.map((id) => ({ id, status: "done" as const, startedAt: T0, finishedAt: T0 })),
    { id: "81", status: "done", startedAt: T0, finishedAt: T0 + 226_000 },
  ]

  test("all 13 lanjutan rows are flagged, the 226 s row is not", () => {
    const flags = heartbeatFlags(rows, T0 + 60_000)
    expect(flags.fastClose).toEqual(["12", ...fast])
    expect(flags.fastClose).toHaveLength(13)
    expect(flags.stuckRunning).toEqual([])
    expect(flags.unproven).toEqual([])
  })

  test("boundary: exactly FAST_CLOSE_MS is not fast, one ms less is", () => {
    const f = heartbeatFlags(
      [
        { id: "a", status: "done", startedAt: T0, finishedAt: T0 + FAST_CLOSE_MS },
        { id: "b", status: "done", startedAt: T0, finishedAt: T0 + FAST_CLOSE_MS - 1 },
      ],
      T0,
    )
    expect(f.fastClose).toEqual(["b"])
  })

  test("only done rows with both times are judged; ISO instants work like ms", () => {
    const f = heartbeatFlags(
      [
        { id: "nostart", status: "done", finishedAt: T0 },
        { id: "running", status: "running", startedAt: T0, finishedAt: T0, updatedAt: T0 },
        { id: "iso", status: "done", startedAt: "2026-11-19T22:27:04.000Z", finishedAt: "2026-11-19T22:27:07.000Z" },
      ],
      T0,
    )
    expect(f.fastClose).toEqual(["iso"])
  })

  test("IP-2 / OQ-9: a re-run row is timed from its latest dispatch, not its first start", () => {
    // First run started at T0, row went back to pending and was dispatched again an hour later (rowDispatchedAt).
    const redispatch = T0 + 3_600_000
    const reader = {
      get: <T,>(sql: string, params?: readonly unknown[]): T | undefined =>
        (sql.includes("to_status = 'running'") && params?.[1] === "9" ? { t: redispatch } : undefined) as T | undefined,
      all: <T,>(): T[] => [],
    }
    const dispatchedAt = rowDispatchedAt(reader, "2026-11-23_syn137-ip2", "9")
    expect(dispatchedAt).toBe(redispatch)
    const f = heartbeatFlags(
      [
        // re-run closed 4 s after its re-dispatch: fast, although an hour after the first start
        { id: "9", status: "done", startedAt: T0, dispatchedAt, finishedAt: redispatch + 4_000 },
        // first run only, closed 4 s after it started but dispatch recorded long before: not fast by dispatch
        { id: "10", status: "done", startedAt: redispatch, dispatchedAt: T0, finishedAt: redispatch + 4_000 },
        // no dispatch event known: falls back to time_started
        { id: "11", status: "done", startedAt: T0, dispatchedAt: null, finishedAt: T0 + 2_000 },
      ],
      redispatch,
    )
    expect(f.fastClose).toEqual(["9", "11"])
    expect(fastCloseNote("9", dispatchedAt, redispatch + 4_000)).toBe("row 9 closed 4 s after it started (flagged fastClose)")
  })

  test("reply line (T3-4 shape: closed 3 s after start)", () => {
    expect(fastCloseNote("46", T0, T0 + 3_000)).toBe("row 46 closed 3 s after it started (flagged fastClose)")
    expect(fastCloseNote("12", T0, T0 + 7_700)).toBe("row 12 closed 7.7 s after it started (flagged fastClose)")
    expect(fastCloseNote("81", T0, T0 + 226_000)).toBeUndefined()
    expect(fastCloseNote("x", undefined, T0)).toBeUndefined()
  })
})

describe("row 61 stuckRunning and rowActivity (T3-11)", () => {
  const running: HeartbeatRow = { id: "7", status: "running", startedAt: T0, updatedAt: T0 }

  test("flagged at STUCK_RUNNING_MS + 1 on a test clock, not at STUCK_RUNNING_MS", () => {
    expect(heartbeatFlags([running], T0 + STUCK_RUNNING_MS).stuckRunning).toEqual([])
    expect(heartbeatFlags([running], T0 + STUCK_RUNNING_MS + 1).stuckRunning).toEqual(["7"])
  })

  test("a checkpoint clears it", () => {
    const now = T0 + STUCK_RUNNING_MS + 1
    const withCheckpoint = { ...running, lastCheckpointAt: now - 60_000 }
    expect(heartbeatFlags([withCheckpoint], now).stuckRunning).toEqual([])
  })

  test("a child update or a row event also counts as activity", () => {
    const now = T0 + STUCK_RUNNING_MS + 1
    expect(heartbeatFlags([{ ...running, lastChildUpdatedAt: now - 1 }], now).stuckRunning).toEqual([])
    expect(heartbeatFlags([{ ...running, lastEventAt: now - 1 }], now).stuckRunning).toEqual([])
  })

  test("lastActivity is the newest known time, falling back to the start", () => {
    expect(lastActivity({ id: "a", status: "running", updatedAt: T0, lastCheckpointAt: T0 + 5, lastEventAt: T0 + 2 })).toBe(T0 + 5)
    expect(lastActivity({ id: "a", status: "running", startedAt: T0 })).toBe(T0)
    expect(lastActivity({ id: "a", status: "running" })).toBeUndefined()
    expect(heartbeatFlags([{ id: "a", status: "running" }], T0).stuckRunning).toEqual([])
  })

  test("rowActivity lists running rows only, as ISO instants", () => {
    const act = rowActivity([
      { ...running, lastCheckpointAt: T0 + 1_000 },
      { id: "8", status: "done", startedAt: T0, finishedAt: T0, updatedAt: T0 },
      { id: "9", status: "pending", updatedAt: T0 },
    ])
    expect(act).toEqual({ "7": "2026-11-19T22:27:05.000Z" })
  })
})

describe("row 61 unproven and deriveHeartbeat", () => {
  test("done rows closed with OUTPUT_UNRESOLVED are listed unproven; other statuses are not", () => {
    const f = heartbeatFlags(
      [
        { id: "1", status: "done", startedAt: T0, finishedAt: T0 + 60_000, unproven: true },
        { id: "2", status: "done", startedAt: T0, finishedAt: T0 + 60_000 },
        { id: "3", status: "running", updatedAt: T0, unproven: true },
      ],
      T0 + 60_000,
    )
    expect(f.unproven).toEqual(["1"])
  })

  test("deriveHeartbeat returns all three D2 keys", () => {
    const now = T0 + STUCK_RUNNING_MS + 1
    const d = deriveHeartbeat({
      missionStatus: "running",
      openRequests: 1,
      now,
      rows: [
        { id: "46", status: "done", startedAt: T0, finishedAt: T0 },
        { id: "47", status: "running", startedAt: T0, updatedAt: T0 },
      ],
    })
    expect(d).toEqual({
      flags: { fastClose: ["46"], stuckRunning: ["47"], unproven: [] },
      waitingForPerson: false,
      rowActivity: { "47": "2026-11-19T22:27:04.000Z" },
    })
  })
})
