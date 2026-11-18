import { describe, expect, test } from "bun:test"
import {
  OFFICE_ACTION_QUEUE_MAX,
  OFFICE_ACTION_RESULT_MAX_BYTES,
  OFFICE_REVERT_SNAPSHOTS_MAX,
  type OfficeActionResult,
} from "../constants"
import { createOfficeApi } from "../api/client"
import { openEventStream } from "../api/events"
import { actionCancelled, actionRequested, fakeBridge, type Route } from "../api/fake-bridge"
import { memoryExcelWorkbook, memoryWordEditActions } from "../host/memory"
import { initialStream, reduceStream, type OfficeActionRequest } from "../state/stream"
import {
  checkActionResult,
  createActionRunner,
  createSnapshotStore,
  errorCodeName,
  officeExecutors,
  requestTarget,
  type ActionExecutor,
  type RunnerActivity,
} from "./runner"

// 1.3.5 row 36: pane action runner (AC-RT-3, AC-RT-5, AC-RT-8, AC-SEC-18..21, AC-SEC-38).
const SES_A = "ses_aaaaaaaaaaaaaaaaaaaaaaaaaa"
const SES_B = "ses_bbbbbbbbbbbbbbbbbbbbbbbbbb"
const TOKEN = "swo1_" + "c".repeat(43)
const NOW = 1_000_000
const rid = (n: number) => "ofa_" + String(n).padStart(26, "0")
const CANARY = "CANARY-7f3e-secret-paragraph-text"

const request = (n: number, overrides: Partial<OfficeActionRequest> = {}): OfficeActionRequest => ({
  sessionID: SES_A,
  requestID: rid(n),
  callID: `call_${n}`,
  action: "office_word_read",
  args: { from: 0, count: 1 },
  deadline: NOW + 30_000,
  ...overrides,
})

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
async function until(condition: () => boolean, label: string) {
  for (let i = 0; i < 400; i++) {
    if (condition()) return
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
  throw new Error(`timed out waiting for ${label}`)
}

type Posted = { sessionID: string; requestID: string; result: OfficeActionResult }

// Runner with an in-test post; `status` decides the P9 answer per request.
function harness(
  options: {
    executors?: Partial<Record<string, ActionExecutor>>
    url?: () => string | null | undefined
    status?: (requestID: string) => number
    now?: () => number
  } = {},
) {
  const posted: Posted[] = []
  const activity: RunnerActivity[] = []
  const runner = createActionRunner({
    executors: options.executors ?? { office_word_read: async () => ({ ok: true, location: "paragraph 1", data: { paragraphs: [] } }) },
    post: async (sessionID, requestID, result) => {
      posted.push({ sessionID, requestID, result })
      return { status: options.status?.(requestID) ?? 204 }
    },
    documentUrl: options.url ?? (() => "/Users/x/report.docx"),
    now: options.now ?? (() => NOW),
    onActivity: (entry) => activity.push(entry),
  })
  runner.bind(SES_A)
  return { runner, posted, activity }
}

const write = (location: string, delay?: Promise<void>): ActionExecutor =>
  async () => {
    await delay
    return { ok: true, verified: true, location, data: { before: "a", after: "b", paragraph: 2, revisionCount: 1 } }
  }

describe("row 36 runner: queue and execution (register §3.4)", () => {
  test("a valid request runs once and posts the result with the three echoes", async () => {
    const { runner, posted } = harness()
    runner.request(request(1))
    await runner.idle()
    expect(posted).toHaveLength(1)
    expect(posted[0]).toEqual({
      sessionID: SES_A,
      requestID: rid(1),
      result: { ok: true, location: "paragraph 1", data: { paragraphs: [] }, action: "office_word_read", requestID: rid(1), callID: "call_1" },
    })
  })

  test("FIFO, one action at a time", async () => {
    const order: string[] = []
    const live = { now: 0, max: 0 }
    const slow: ActionExecutor = async (args) => {
      live.now++
      live.max = Math.max(live.max, live.now)
      order.push(String(args.from))
      await tick()
      live.now--
      return { ok: true, data: {} }
    }
    const { runner, posted } = harness({ executors: { office_word_read: slow } })
    for (const n of [1, 2, 3]) runner.request(request(n, { args: { from: n } }))
    expect(runner.busy()).toBe(true)
    await runner.idle()
    expect(order).toEqual(["1", "2", "3"])
    expect(live.max).toBe(1)
    expect(posted.map((entry) => entry.requestID)).toEqual([rid(1), rid(2), rid(3)])
    expect(runner.busy()).toBe(false)
  })

  test(`more than OFFICE_ACTION_QUEUE_MAX (${OFFICE_ACTION_QUEUE_MAX}) waiting -> OFFICE_ACTION_BUSY, nothing run for it`, async () => {
    const gate = Promise.withResolvers<void>()
    const ran: unknown[] = []
    const held: ActionExecutor = async (args) => {
      ran.push(args.from)
      await gate.promise
      return { ok: true, data: {} }
    }
    const { runner, posted } = harness({ executors: { office_word_read: held } })
    // 1 running + QUEUE_MAX waiting fit; the next one is refused.
    for (let n = 1; n <= OFFICE_ACTION_QUEUE_MAX + 2; n++) runner.request(request(n, { args: { from: n } }))
    await until(() => posted.length === 1, "busy refusal")
    expect(posted[0].requestID).toBe(rid(OFFICE_ACTION_QUEUE_MAX + 2))
    expect(posted[0].result).toMatchObject({ ok: false, code: "OFFICE_ACTION_BUSY" })
    gate.resolve()
    await runner.idle()
    expect(ran).toHaveLength(OFFICE_ACTION_QUEUE_MAX + 1)
    expect(ran).not.toContain(OFFICE_ACTION_QUEUE_MAX + 2)
  })

  test("an action with no executor in this pane -> OFFICE_WRONG_HOST; write failures carry verified:false", async () => {
    const { runner, posted } = harness()
    runner.request(request(1, { action: "office_excel_write_values", args: { sheet: "S", address: "A1", values: [[1]] } }))
    await runner.idle()
    expect(posted[0].result).toMatchObject({ ok: false, code: "OFFICE_WRONG_HOST", verified: false })
    expect(checkActionResult(posted[0].result)).toBeUndefined()
  })
})

describe("row 36 T-SEC-21 deadlines bound every action (AC-RT-5)", () => {
  test("dequeued with 4 s left -> OFFICE_DEADLINE_TOO_SHORT and nothing runs", async () => {
    const ran: unknown[] = []
    const { runner, posted } = harness({
      executors: {
        office_word_read: async () => {
          ran.push(1)
          return { ok: true, data: {} }
        },
      },
    })
    runner.request(request(1, { deadline: NOW + 4_000 }))
    await runner.idle()
    expect(ran).toHaveLength(0)
    expect(posted[0].result).toMatchObject({ ok: false, code: "OFFICE_DEADLINE_TOO_SHORT", requestID: rid(1), callID: "call_1" })
  })

  test("the deadline is checked at dequeue time, not at arrival", async () => {
    const clock = { now: NOW }
    const gate = Promise.withResolvers<void>()
    const ran: unknown[] = []
    const { runner, posted } = harness({
      now: () => clock.now,
      executors: {
        office_word_read: async (args) => {
          ran.push(args.from)
          if (args.from === 1) await gate.promise
          return { ok: true, data: {} }
        },
      },
    })
    runner.request(request(1, { args: { from: 1 } }))
    runner.request(request(2, { args: { from: 2 }, deadline: NOW + 10_000 }))
    clock.now = NOW + 6_000 // request 2 now has 4 s left
    gate.resolve()
    await runner.idle()
    expect(ran).toEqual([1])
    expect(posted[1].result).toMatchObject({ code: "OFFICE_DEADLINE_TOO_SHORT" })
  })

  test("a request id seen again (duplicate or replayed frame) is never run twice", async () => {
    const ran: unknown[] = []
    const { runner, posted } = harness({
      executors: {
        office_word_read: async () => {
          ran.push(1)
          return { ok: true, data: {} }
        },
      },
    })
    runner.request(request(1))
    await runner.idle()
    runner.request(request(1))
    await runner.idle()
    expect(ran).toHaveLength(1)
    expect(posted).toHaveLength(1)
  })
})

describe("row 36 T-SEC-20 / AC-RT-3 cancel and late results", () => {
  test("cancel during a write with delayed completion: posted, 410, activity appliedAfterStop names the location", async () => {
    const gate = Promise.withResolvers<void>()
    const closed = new Set<string>()
    const { runner, posted, activity } = harness({
      executors: { office_word_replace: write("paragraph 3 (\"Scope\")", gate.promise) },
      status: (id) => (closed.has(id) ? 410 : 204),
    })
    runner.request(request(1, { action: "office_word_replace", args: { paragraph: 2, find: "a", replace: "b" }, deadline: NOW + 45_000 }))
    await tick()
    expect(runner.busy()).toBe(true)
    closed.add(rid(1))
    runner.cancel({ sessionID: SES_A, requestID: rid(1), reason: "aborted" })
    gate.resolve()
    await runner.idle()
    expect(posted).toHaveLength(1)
    expect(posted[0].result).toMatchObject({ ok: true, verified: true })
    expect(activity.find((entry) => entry.type === "result")).toMatchObject({ status: 410 })
    expect(activity.filter((entry) => entry.type === "appliedAfterStop")).toEqual([
      expect.objectContaining({ type: "appliedAfterStop", target: "paragraph 3 (\"Scope\")" }),
    ])
  })

  test("a 410 for a write that completed after its deadline also shows appliedAfterStop; a read never does", async () => {
    const { runner, activity } = harness({
      executors: {
        office_excel_write_values: async () => ({ ok: true, verified: true, location: "'My Sheet'!B4:B9", data: {}, snapshotID: "snap-1", undoGroup: true }),
        office_excel_read: async () => ({ ok: true, location: "S!A1", data: {} }),
      },
      status: () => 410,
    })
    runner.request(request(1, { action: "office_excel_write_values", args: { sheet: "My Sheet", address: "B4:B9", values: [] } }))
    runner.request(request(2, { action: "office_excel_read", args: { sheet: "S", address: "A1" } }))
    await runner.idle()
    expect(activity.filter((entry) => entry.type === "appliedAfterStop").map((entry) => entry.type === "appliedAfterStop" && entry.target)).toEqual([
      "'My Sheet'!B4:B9",
    ])
  })

  test("a queued action that is cancelled never starts and shows activity cancelled (K14) with its target", async () => {
    const gate = Promise.withResolvers<void>()
    const ran: string[] = []
    const { runner, posted, activity } = harness({
      executors: {
        office_word_read: async () => {
          ran.push("read")
          await gate.promise
          return { ok: true, data: {} }
        },
        office_excel_write_values: async () => {
          ran.push("write")
          return { ok: true, verified: true, data: {} }
        },
      },
    })
    runner.request(request(1))
    runner.request(request(2, { action: "office_excel_write_values", args: { sheet: "Q1 Budget", address: "C2:C4", values: [] } }))
    await tick()
    runner.cancel({ sessionID: SES_A, requestID: rid(2), reason: "aborted" })
    gate.resolve()
    await runner.idle()
    expect(ran).toEqual(["read"])
    expect(posted.map((entry) => entry.requestID)).toEqual([rid(1)])
    expect(activity.filter((entry) => entry.type === "cancelled")).toEqual([
      expect.objectContaining({ type: "cancelled", target: "'Q1 Budget'!C2:C4" }),
    ])
  })

  test("a cancel that arrives before its request frame: the request is never run", async () => {
    const { runner, posted } = harness()
    runner.cancel({ sessionID: SES_A, requestID: rid(9), reason: "deadline" })
    runner.request(request(9))
    await runner.idle()
    expect(posted).toHaveLength(0)
  })

  test("a cancel for another session is ignored", async () => {
    const gate = Promise.withResolvers<void>()
    const { runner, posted } = harness({
      executors: {
        office_word_read: async () => {
          await gate.promise
          return { ok: true, data: {} }
        },
      },
    })
    runner.request(request(1))
    runner.request(request(2))
    runner.cancel({ sessionID: SES_B, requestID: rid(2), reason: "aborted" })
    gate.resolve()
    await runner.idle()
    expect(posted.map((entry) => entry.requestID)).toEqual([rid(1), rid(2)])
  })
})

describe("row 36 T-SEC-18 pane-side result check (defence in depth)", () => {
  const valid: OfficeActionResult = {
    ok: true,
    action: "office_word_replace",
    verified: true,
    location: "paragraph 2",
    data: { before: "x", after: "y", paragraph: 1, revisionCount: 1 },
    requestID: rid(1),
    callID: "call_1",
  }
  const echo = { requestID: rid(1), callID: "call_1", action: "office_word_replace" as const }

  test("a valid result passes", () => {
    expect(checkActionResult(valid, echo)).toBeUndefined()
    expect(checkActionResult({ ok: false, action: "office_word_read", code: "OFFICE_ANCHOR_NOT_FOUND", requestID: rid(1), callID: "c" })).toBeUndefined()
  })

  const cases: [string, unknown][] = [
    ["extra key", { ...valid, extra: 1 }],
    ["missing verified on a write", { ...valid, verified: undefined }],
    ["ok:false without code", { ...valid, ok: false }],
    ["unknown code", { ...valid, ok: false, code: "OFFICE_NOPE" }],
    ["301-char message", { ...valid, message: "m".repeat(301) }],
    ["262 145-byte result", { ...valid, location: "x".repeat(OFFICE_ACTION_RESULT_MAX_BYTES) }],
    ["code on ok:true", { ...valid, code: "OFFICE_API_ERROR" }],
    ["excerpt over 500 chars", { ...valid, data: { before: "b".repeat(501) } }],
    ["requestID not ofa_ form", { ...valid, requestID: "req_1" }],
    ["callID echo mismatch", { ...valid, callID: "call_2" }],
    ["action echo mismatch", { ...valid, action: "office_word_delete" }],
    ["snapshotID on a Word write", { ...valid, snapshotID: "snap-1" }],
    ["spilled outside set_formula", { ...valid, spilled: null }],
    ["verified on a read", { ...valid, action: "office_word_read" }],
  ]
  for (const [name, result] of cases) {
    test(`refused: ${name}`, () => {
      expect(checkActionResult(result, echo)).toBeDefined()
    })
  }

  test("the size case is exactly over OFFICE_ACTION_RESULT_MAX_BYTES", () => {
    const base = { ...valid, location: "" }
    const room = OFFICE_ACTION_RESULT_MAX_BYTES - new TextEncoder().encode(JSON.stringify(base)).length
    expect(checkActionResult({ ...base, location: "x".repeat(room) }, echo)).toBeUndefined()
    expect(checkActionResult({ ...base, location: "x".repeat(room + 1) }, echo)).toBe("size")
  })

  test("an executor result that fails the check is posted as OFFICE_API_ERROR InvalidResult", async () => {
    const { runner, posted } = harness({
      executors: { office_word_replace: async () => ({ ok: true, location: "paragraph 1", data: {} }) },
    })
    runner.request(request(1, { action: "office_word_replace", args: {} }))
    await runner.idle()
    expect(posted[0].result).toEqual({
      ok: false,
      action: "office_word_replace",
      code: "OFFICE_API_ERROR",
      message: "InvalidResult",
      verified: false,
      requestID: rid(1),
      callID: "call_1",
    })
  })
})

describe("row 36 robustness", () => {
  test("an unserialisable executor result is refused, and the queue keeps going", async () => {
    const cyclic: Record<string, unknown> = {}
    cyclic.self = cyclic
    const { runner, posted } = harness({
      executors: {
        office_word_read: async (args) => (args.from === 1 ? { ok: true, data: cyclic } : { ok: true, data: {} }),
      },
    })
    runner.request(request(1, { args: { from: 1 } }))
    runner.request(request(2, { args: { from: 2 } }))
    await runner.idle()
    expect(posted.map((entry) => entry.result.ok)).toEqual([false, true])
    expect(posted[0].result).toMatchObject({ code: "OFFICE_API_ERROR", message: "InvalidResult" })
  })

  test("rebinding to another session drops its waiting requests silently", async () => {
    const gate = Promise.withResolvers<void>()
    const { runner, posted, activity } = harness({
      executors: {
        office_word_read: async () => {
          await gate.promise
          return { ok: true, data: {} }
        },
      },
    })
    runner.request(request(1))
    runner.request(request(2))
    await tick() // 1 is inside its executor now
    runner.bind(SES_B)
    runner.request(request(3))
    gate.resolve()
    await runner.idle()
    // 1 was already running and is answered; 2 is dropped; 3 belonged to the old session.
    expect(posted.map((entry) => entry.requestID)).toEqual([rid(1)])
    expect(activity.filter((entry) => entry.type === "cancelled")).toEqual([])
  })
})

describe("row 36 T-SEC-38 error text carries codes, not content", () => {
  test("a thrown Office error with the canary in its message posts the code name only", async () => {
    const fault = Object.assign(new Error(`Paragraph "${CANARY}" failed`), {
      name: "RichApi.Error",
      code: "GeneralException",
      debugInfo: { message: CANARY, errorLocation: CANARY },
    })
    const { runner, posted, activity } = harness({
      executors: {
        office_word_replace: async () => {
          throw fault
        },
      },
    })
    runner.request(request(1, { action: "office_word_replace", args: {} }))
    await runner.idle()
    expect(posted[0].result).toMatchObject({ ok: false, code: "OFFICE_API_ERROR", message: "GeneralException" })
    expect(JSON.stringify(posted)).not.toContain(CANARY)
    expect(JSON.stringify(activity)).not.toContain(CANARY)
  })

  test("errorCodeName: code, else name, else UnknownError; never message text", () => {
    expect(errorCodeName(Object.assign(new Error(CANARY), { code: "InvalidSelection" }))).toBe("InvalidSelection")
    expect(errorCodeName(new TypeError(CANARY))).toBe("TypeError")
    expect(errorCodeName(Object.assign(new Error(CANARY), { code: CANARY + " x", name: "has space" }))).toBe("UnknownError")
    expect(errorCodeName(CANARY)).toBe("UnknownError")
    expect(errorCodeName(undefined)).toBe("UnknownError")
  })
})

describe("row 36 targets and snapshots", () => {
  test("requestTarget follows register §8.3", () => {
    expect(requestTarget({ action: "office_excel_write_values", args: { sheet: "Sheet1", address: "A1:B2" } })).toBe("Sheet1!A1:B2")
    expect(requestTarget({ action: "office_excel_write_values", args: { sheet: "Bob's data", address: "B4" } })).toBe("'Bob''s data'!B4")
    expect(requestTarget({ action: "office_word_replace", args: { paragraph: 0 } })).toBe("paragraph 1")
    expect(requestTarget({ action: "office_word_insert_paragraph", args: { after: -1 } })).toBe("paragraph 1")
    expect(requestTarget({ action: "office_read_outline", args: {} })).toBe("office_read_outline")
  })

  test(`snapshot store keeps at most OFFICE_REVERT_SNAPSHOTS_MAX (${OFFICE_REVERT_SNAPSHOTS_MAX}), oldest dropped`, () => {
    const store = createSnapshotStore()
    const ids = Array.from({ length: OFFICE_REVERT_SNAPSHOTS_MAX + 1 }, (_, i) => store.put({ i }))
    expect(ids[0]).toBe("snap-1")
    expect(store.get("snap-1")).toBeUndefined()
    expect(store.get(ids.at(-1)!)).toEqual({ i: OFFICE_REVERT_SNAPSHOTS_MAX })
    store.drop(ids.at(-1)!)
    expect(store.get(ids.at(-1)!)).toBeUndefined()
  })
})

// A pane wired as the shell will be (row 45): P8 stream -> reducer -> runner -> P9 client.
function pane(bridge: ReturnType<typeof fakeBridge>, sessionID: string, url: { value: string }, executors: Partial<Record<string, ActionExecutor>>) {
  const api = createOfficeApi({ token: () => TOKEN, fetch: bridge.fetch })
  const runner = createActionRunner({
    executors,
    post: (session, requestID, result) => api.postActionResult(session, requestID, result),
    documentUrl: () => url.value,
  })
  const holder = { state: reduceStream(initialStream(), { type: "sessionKnown", sessionID }).state }
  runner.bind(sessionID)
  const onFrame = (frame: unknown) => {
    const next = reduceStream(holder.state, { type: "frame", frame })
    holder.state = next.state
    for (const effect of next.effects) {
      if (effect.type === "officeAction") runner.request(effect.request)
      if (effect.type === "officeActionCancelled") runner.cancel(effect.cancel)
    }
  }
  const open = () => openEventStream(api, onFrame)
  return { api, runner, open }
}

describe("row 36 T-SEC-19 / AC-RT-8 two panes, one stream, fake bridge", () => {
  test("only the bound pane runs and answers; rebinding to another document -> OFFICE_DOCUMENT_MISMATCH", async () => {
    const bridge = fakeBridge()
    const ran: string[] = []
    const reader = (name: string): ActionExecutor => async () => {
      ran.push(name)
      return { ok: true, location: "paragraph 1", data: {} }
    }
    const urlA = { value: "/Users/x/a.docx" }
    const a = pane(bridge, SES_A, urlA, { office_word_read: reader("A") })
    const b = pane(bridge, SES_B, { value: "/Users/x/b.docx" }, { office_word_read: reader("B") })
    const streamA = a.open()
    const streamB = b.open()
    await bridge.streamOpened
    bridge.push({ type: "server.connected", properties: {} })
    expect(await streamA.ready).toBe(true)
    expect(await streamB.ready).toBe(true)

    bridge.push(actionRequested({ ...request(1), deadline: Date.now() + 30_000 }))
    await until(() => bridge.actionPosts().length === 1, "pane A post")
    await a.runner.idle()
    await b.runner.idle()
    expect(ran).toEqual(["A"])
    const [post] = bridge.actionPosts()
    expect(post.path).toBe(`/swarm/session/${SES_A}/office/action/${rid(1)}`)
    expect(Object.keys(post.body as object)).toEqual(["result"])
    expect(post.body).toMatchObject({ result: { ok: true, requestID: rid(1), callID: "call_1", action: "office_word_read" } })

    // Save As: the document url under pane A changes while the session stays bound.
    urlA.value = "/Users/x/a-copy.docx"
    bridge.push(actionRequested({ ...request(2), deadline: Date.now() + 30_000 }))
    await until(() => bridge.actionPosts().length === 2, "mismatch post")
    expect(ran).toEqual(["A"])
    expect(bridge.actionPosts()[1].body).toMatchObject({ result: { ok: false, code: "OFFICE_DOCUMENT_MISMATCH", requestID: rid(2) } })
    expect(bridge.actionPosts().every((entry) => entry.path.includes(SES_A))).toBe(true)
    streamA.close()
    streamB.close()
  })

  test("T-SEC-21 reconnect after a request: the request is not executed (no replay)", async () => {
    const bridge = fakeBridge()
    const ran: string[] = []
    const url = { value: "/Users/x/a.docx" }
    const a = pane(bridge, SES_A, url, {
      office_word_read: async () => {
        ran.push("A")
        return { ok: true, data: {} }
      },
    })
    const first = a.open()
    await bridge.streamOpened
    bridge.push({ type: "server.connected", properties: {} })
    await first.ready
    first.close()
    bridge.end()
    await first.closed
    // Published while the pane is disconnected; the relay keeps no history.
    bridge.push(actionRequested({ ...request(3), deadline: Date.now() + 30_000 }))
    const second = a.open()
    await until(() => bridge.requests.filter((entry) => entry.path === "/swarm/event").length === 2, "reconnect")
    bridge.push({ type: "server.connected", properties: {} })
    expect(await second.ready).toBe(true)
    await a.runner.idle()
    expect(ran).toHaveLength(0)
    expect(bridge.actionPosts()).toHaveLength(0)
    second.close()
  })

  test("a cancelled frame over the stream reaches the runner (queued action never starts)", async () => {
    const bridge = fakeBridge({
      handler: (entry): Route | undefined => (entry.path.includes(rid(5)) ? { status: 410, body: { error: "OFFICE_REQUEST_CLOSED" } } : undefined),
    })
    const gate = Promise.withResolvers<void>()
    const ran: string[] = []
    const a = pane(bridge, SES_A, { value: "/Users/x/a.docx" }, {
      office_word_read: async (args) => {
        ran.push(String(args.from))
        await gate.promise
        return { ok: true, data: {} }
      },
    })
    const stream = a.open()
    await bridge.streamOpened
    bridge.push({ type: "server.connected", properties: {} })
    await stream.ready
    bridge.push(actionRequested({ ...request(4, { args: { from: 4 } }), deadline: Date.now() + 30_000 }))
    bridge.push(actionRequested({ ...request(5, { args: { from: 5 } }), deadline: Date.now() + 30_000 }))
    await until(() => ran.length === 1, "first action running")
    bridge.push(actionCancelled({ sessionID: SES_A, requestID: rid(5), reason: "aborted" }))
    // SSE delivery is asynchronous; give the cancel frame time to arrive while 4 still runs.
    await new Promise((resolve) => setTimeout(resolve, 30))
    gate.resolve()
    await a.runner.idle()
    expect(ran).toEqual(["4"])
    expect(bridge.actionPosts().map((entry) => entry.path.split("/").at(-1))).toEqual([rid(4)])
    stream.close()
  })
})

// ---------- row 45: wiring to the real executors (34, 38, 39, 41) and the 32a data rule ----------

describe("row 45 runner: a failure never carries data (32a sidecar rule)", () => {
  test("an ok:false executor outcome with data is posted without data", async () => {
    const { runner, posted } = harness({
      executors: {
        office_word_read: async () =>
          ({ ok: false, code: "OFFICE_INVALID_ARGS", message: "bad", data: { paragraphs: [] } }) as never,
      },
    })
    runner.request(request(1))
    await runner.idle()
    expect(posted).toHaveLength(1)
    expect(posted[0]!.result).toEqual({
      ok: false,
      action: "office_word_read",
      code: "OFFICE_INVALID_ARGS",
      message: "bad",
      requestID: rid(1),
      callID: "call_1",
    })
    expect("data" in posted[0]!.result).toBe(false)
  })

  test("checkActionResult refuses data on ok:false", () => {
    expect(
      checkActionResult({
        ok: false,
        action: "office_word_read",
        code: "OFFICE_INVALID_ARGS",
        data: {},
        requestID: rid(1),
        callID: "c",
      }),
    ).toBe("data")
  })
})

describe("row 45 officeExecutors: the runner reaches the real executors with the id echo", () => {
  test("Word pane: outline, read and the three writes reach the twin; Excel ids are OFFICE_WRONG_HOST", async () => {
    const twin = memoryWordEditActions({
      paragraphs: [
        { text: "Growth was 5 percent.", style: "Normal", level: null, tableLevel: 0 },
        { text: "Closing words.", style: "Normal", level: null, tableLevel: 0 },
      ],
    })
    const { runner, posted } = harness({ executors: officeExecutors({ host: "Word", read: twin, write: twin }) })
    runner.request(request(1, { action: "office_read_outline", args: {} }))
    runner.request(request(2, { action: "office_word_read", args: { from: 0, to: 1 } }))
    runner.request(request(3, { action: "office_word_replace", args: { paragraph: 0, find: "5 percent", replace: "7 percent" } }))
    runner.request(request(4, { action: "office_word_insert_paragraph", args: { after: 1, text: "New line." } }))
    runner.request(request(5, { action: "office_word_delete", args: { paragraph: 1, whole: true, expect: "Closing words." } }))
    runner.request(request(6, { action: "office_excel_read", args: { sheet: "S", address: "A1" } }))
    await runner.idle()
    expect(posted.map((entry) => [entry.result.requestID, entry.result.callID, entry.result.action, entry.result.ok])).toEqual([
      [rid(1), "call_1", "office_read_outline", true],
      [rid(2), "call_2", "office_word_read", true],
      [rid(3), "call_3", "office_word_replace", true],
      [rid(4), "call_4", "office_word_insert_paragraph", true],
      [rid(5), "call_5", "office_word_delete", true],
      [rid(6), "call_6", "office_excel_read", false],
    ])
    expect(posted[5]!.result.code).toBe("OFFICE_WRONG_HOST")
    expect(twin.doc.paragraphs[0]!.text).toBe("Growth was 7 percent.")
    expect(twin.doc.paragraphs.map((p) => p.text)).toContain("New line.")
    for (const entry of posted) expect(checkActionResult(entry.result)).toBeUndefined()
  })

  test("Excel pane: outline, read and write values reach the twin, snapshot in the runner store; Word ids refused", async () => {
    const book = memoryExcelWorkbook({ sheets: [{ name: "Sheet1", cells: { A1: { value: 1 } } }] })
    const { runner, posted } = harness({ executors: officeExecutors({ host: "Excel", excel: book }) })
    runner.request(request(1, { action: "office_read_outline", args: {} }))
    runner.request(request(2, { action: "office_excel_read", args: { sheet: "Sheet1", address: "A1" } }))
    runner.request(request(3, { action: "office_excel_write_values", args: { sheet: "Sheet1", address: "B2", values: [[42]] } }))
    runner.request(request(4, { action: "office_word_replace", args: { paragraph: 0, find: "a", replace: "b" } }))
    await runner.idle()
    expect(posted.map((entry) => [entry.result.requestID, entry.result.action, entry.result.ok])).toEqual([
      [rid(1), "office_read_outline", true],
      [rid(2), "office_excel_read", true],
      [rid(3), "office_excel_write_values", true],
      [rid(4), "office_word_replace", false],
    ])
    expect(posted[3]!.result.code).toBe("OFFICE_WRONG_HOST")
    const snapshotID = posted[2]!.result.snapshotID
    expect(snapshotID).toMatch(/^snap-\d+$/)
    expect(runner.snapshots.get(snapshotID!)).toBeDefined()
    expect(book.book.sheets[0]!.cells.B2).toMatchObject({ value: 42 })
  })

  test("set-formula is registered only when the Excel source carries it (row 41)", async () => {
    const book = memoryExcelWorkbook({ sheets: [{ name: "Sheet1", cells: {} }] })
    expect(officeExecutors({ host: "Excel", excel: book }).office_excel_set_formula === undefined).toBe(
      !("setFormula" in book),
    )
    const calls: unknown[] = []
    const withFormula = {
      ...book,
      setFormula: async (args: unknown, snapshots: unknown) => {
        calls.push([args, snapshots !== undefined])
        return { ok: true as const, action: "office_excel_set_formula" as const, verified: true, location: "Sheet1!A1", spilled: null }
      },
    }
    const { runner, posted } = harness({ executors: officeExecutors({ host: "Excel", excel: withFormula }) })
    runner.request(request(1, { action: "office_excel_set_formula", args: { sheet: "Sheet1", address: "A1", formula: "=1+1" } }))
    await runner.idle()
    expect(calls).toEqual([[{ sheet: "Sheet1", address: "A1", formula: "=1+1" }, true]])
    expect(posted[0]!.result).toMatchObject({ ok: true, requestID: rid(1), callID: "call_1", action: "office_excel_set_formula" })
  })
})
