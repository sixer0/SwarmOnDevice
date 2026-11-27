// 1.3.5 row 32a (register 3.1, 3.3, 3.4, 5.2, 7; 01b T-SEC-16, T-SEC-17, T-SEC-18, T-SEC-21 U-side, T-SEC-36 static;
// AC-RT-3 sidecar, AC-RT-5 sidecar, AC-RT-7, AC-PERM-6 queue): the sidecar's pending-call service. The HTTP layer of the
// same rules (status codes, identical 404 body, body limits) is in test/server/rel135-office-action-route.test.ts.
//
// Run targeted: cd packages/opencode && bun test test/office/pending.test.ts

import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { OfficeActionEvent } from "@opencode-ai/schema/office-action-event"
import { Clock, Effect, Exit, Fiber, Queue } from "effect"
import * as TestClock from "effect/testing/TestClock"
import { EventV2Bridge } from "../../src/event-v2-bridge"
import { Identifier } from "../../src/id/id"
import {
  OFFICE_ACTION_QUEUE_MAX,
  OFFICE_ACTION_READ_TIMEOUT_MS,
  OFFICE_ACTION_RESULT_MAX_BYTES,
  OFFICE_ACTION_WRITE_TIMEOUT_MS,
  OFFICE_PANE_UNAVAILABLE_GRACE_MS,
  type OfficeActionId,
} from "../../src/office/contract"
import { OfficePending } from "../../src/office/pending"
import { testEffect } from "../lib/effect"

const it = testEffect(LayerNode.compile(LayerNode.group([OfficePending.node, EventV2Bridge.node, CrossSpawnSpawner.node])))

const REQUEST_ID = /^ofa_[0-9A-Za-z]{26}$/
const SESSION = "ses_0000000000000000000000000A"
const OTHER = "ses_0000000000000000000000000B"

type Requested = (typeof OfficeActionEvent.Requested.Type)["data"]
type Cancelled = (typeof OfficeActionEvent.Cancelled.Type)["data"]

/** Collects the two Office events; `next` waits for the next requested one. */
const watch = Effect.gen(function* () {
  const events = yield* EventV2Bridge.Service
  const requested = yield* Queue.unbounded<Requested>()
  const cancelled: Cancelled[] = []
  const all: Requested[] = []
  const off = yield* events.listen((event) =>
    Effect.sync(() => {
      if (event.type === OfficeActionEvent.Requested.type) {
        all.push(event.data as Requested)
        Queue.offerUnsafe(requested, event.data as Requested)
      }
      if (event.type === OfficeActionEvent.Cancelled.type) cancelled.push(event.data as Cancelled)
    }),
  )
  yield* Effect.addFinalizer(() => off)
  return { next: Queue.take(requested), cancelled, all }
})

const ask = (action: OfficeActionId, input: { sessionID?: string; callID?: string } = {}) =>
  OfficePending.Service.use((svc) =>
    svc.request({
      sessionID: input.sessionID ?? SESSION,
      callID: input.callID ?? "call_1",
      action,
      args: action === "office_word_replace" ? { paragraph: 1, find: "a", replace: "b" } : {},
    }),
  ).pipe(Effect.forkChild)

const post = (input: { sessionID?: string; requestID: string; result: unknown }) =>
  OfficePending.Service.use((svc) =>
    svc.resolve({ sessionID: input.sessionID ?? SESSION, requestID: input.requestID, result: input.result }),
  ).pipe(
    Effect.as("accepted" as const),
    Effect.catchTag("OfficePending.ResultRefused", (error) => Effect.succeed(error.reason)),
  )

const readResult = (event: Requested, extra: Record<string, unknown> = {}) => ({
  ok: true,
  action: event.action,
  requestID: event.requestID,
  callID: event.callID,
  location: "outline",
  data: { paragraphCount: 3, charCount: 40, headings: [], tables: [], readOnly: false, truncated: false },
  ...extra,
})

const writeResult = (event: Requested, extra: Record<string, unknown> = {}) => ({
  ok: true,
  action: event.action,
  requestID: event.requestID,
  callID: event.callID,
  verified: true,
  location: "paragraph 2",
  data: { before: "a", after: "b", paragraph: 1, revisionCount: 1 },
  ...extra,
})

describe("row 32a: request ids", () => {
  test("officeAction ids are ofa_<26> and ascend", () => {
    const a = Identifier.ascending("officeAction")
    const b = Identifier.ascending("officeAction")
    expect(a).toMatch(REQUEST_ID)
    expect(b).toMatch(REQUEST_ID)
    expect(a < b).toBe(true)
  })
})

describe("row 32a: publish and resolve", () => {
  it.effect("the requested event carries exactly the register 3.2 fields and an absolute read deadline", () =>
    Effect.gen(function* () {
      const seen = yield* watch
      const now = yield* Clock.currentTimeMillis
      const fiber = yield* ask("office_read_outline")
      const event = yield* seen.next
      expect(Object.keys(event).sort()).toEqual(["action", "args", "callID", "deadline", "requestID", "sessionID"])
      expect(event.requestID).toMatch(REQUEST_ID)
      expect(event).toMatchObject({ sessionID: SESSION, callID: "call_1", action: "office_read_outline", args: {} })
      expect(event.deadline).toBe(now + OFFICE_ACTION_READ_TIMEOUT_MS)
      expect(yield* post({ requestID: event.requestID, result: readResult(event) })).toBe("accepted")
      expect(yield* Fiber.join(fiber)).toEqual(readResult(event) as never)
    }),
  )

  it.effect("a write's deadline is publish time + the write timeout", () =>
    Effect.gen(function* () {
      const seen = yield* watch
      const now = yield* Clock.currentTimeMillis
      const fiber = yield* ask("office_word_replace")
      const event = yield* seen.next
      expect(event.deadline).toBe(now + OFFICE_ACTION_WRITE_TIMEOUT_MS)
      expect(event.args).toEqual({ paragraph: 1, find: "a", replace: "b" })
      yield* post({ requestID: event.requestID, result: writeResult(event) })
      expect((yield* Fiber.join(fiber)).verified).toBe(true)
    }),
  )
})

describe("row 32a T-SEC-16: a result is bound to its exact request", () => {
  it.effect("wrong callID, requestID or action: invalid and still pending; then the right result resolves", () =>
    Effect.gen(function* () {
      const seen = yield* watch
      const fiber = yield* ask("office_word_replace", { callID: "call_right" })
      const event = yield* seen.next
      expect(yield* post({ requestID: event.requestID, result: writeResult(event, { callID: "call_wrong" }) })).toBe(
        "invalid",
      )
      expect(
        yield* post({
          requestID: event.requestID,
          result: writeResult(event, { requestID: Identifier.ascending("officeAction") }),
        }),
      ).toBe("invalid")
      expect(
        yield* post({ requestID: event.requestID, result: writeResult(event, { action: "office_word_delete" }) }),
      ).toBe("invalid")
      expect(fiber.pollUnsafe()).toBeUndefined()
      expect(yield* post({ requestID: event.requestID, result: writeResult(event) })).toBe("accepted")
      expect((yield* Fiber.join(fiber)).callID).toBe("call_right")
    }),
  )

  it.effect("another session's path and an unknown id give the same refusal; the entry stays pending", () =>
    Effect.gen(function* () {
      const seen = yield* watch
      const fiber = yield* ask("office_read_outline")
      const event = yield* seen.next
      expect(yield* post({ sessionID: OTHER, requestID: event.requestID, result: readResult(event) })).toBe(
        "notPending",
      )
      expect(yield* post({ requestID: Identifier.ascending("officeAction"), result: readResult(event) })).toBe(
        "notPending",
      )
      expect(yield* post({ requestID: event.requestID, result: readResult(event) })).toBe("accepted")
      yield* Fiber.join(fiber)
    }),
  )
})

describe("row 32a T-SEC-17: single use, no replay", () => {
  it.effect("replay after acceptance is notPending", () =>
    Effect.gen(function* () {
      const seen = yield* watch
      const fiber = yield* ask("office_read_outline")
      const event = yield* seen.next
      expect(yield* post({ requestID: event.requestID, result: readResult(event) })).toBe("accepted")
      expect(yield* post({ requestID: event.requestID, result: readResult(event) })).toBe("notPending")
      yield* Fiber.join(fiber)
    }),
  )

  it.effect("two posts in the same tick: one accepted, one notPending, and the tool gets the first", () =>
    Effect.gen(function* () {
      const seen = yield* watch
      const fiber = yield* ask("office_read_outline")
      const event = yield* seen.next
      const first = readResult(event, { location: "first" })
      const second = readResult(event, { location: "second" })
      const outcomes = yield* Effect.all(
        [post({ requestID: event.requestID, result: first }), post({ requestID: event.requestID, result: second })],
        { concurrency: "unbounded" },
      )
      expect(outcomes).toEqual(["accepted", "notPending"])
      expect((yield* Fiber.join(fiber)).location).toBe("first")
    }),
  )

  it.effect("Stop: cancelled(aborted) is published and a late post is closed (AC-RT-3 sidecar)", () =>
    Effect.gen(function* () {
      const seen = yield* watch
      const fiber = yield* ask("office_word_replace")
      const event = yield* seen.next
      yield* Fiber.interrupt(fiber)
      expect(seen.cancelled).toEqual([{ sessionID: SESSION, requestID: event.requestID, reason: "aborted" }])
      expect(yield* post({ requestID: event.requestID, result: writeResult(event) })).toBe("closed")
      // The closed id is no oracle for another session.
      expect(yield* post({ sessionID: OTHER, requestID: event.requestID, result: writeResult(event) })).toBe(
        "notPending",
      )
    }),
  )

  it.effect("deadline: OFFICE_PANE_UNAVAILABLE at the deadline, cancelled(deadline), late post closed (T-SEC-21)", () =>
    Effect.gen(function* () {
      const seen = yield* watch
      const fiber = yield* ask("office_read_outline", { callID: "call_t" })
      const event = yield* seen.next
      yield* TestClock.adjust(OFFICE_ACTION_READ_TIMEOUT_MS - 1)
      expect(fiber.pollUnsafe()).toBeUndefined()
      yield* TestClock.adjust(1 + OFFICE_PANE_UNAVAILABLE_GRACE_MS - 1)
      const result = yield* Fiber.join(fiber)
      expect(result).toEqual({
        ok: false,
        action: "office_read_outline",
        code: "OFFICE_PANE_UNAVAILABLE",
        requestID: event.requestID,
        callID: "call_t",
      })
      expect(seen.cancelled).toEqual([{ sessionID: SESSION, requestID: event.requestID, reason: "deadline" }])
      expect(yield* post({ requestID: event.requestID, result: readResult(event) })).toBe("closed")
    }),
  )

  it.effect("cancelSession closes the published action and drops the queued one", () =>
    Effect.gen(function* () {
      const seen = yield* watch
      const head = yield* ask("office_read_outline")
      const event = yield* seen.next
      const queued = yield* ask("office_word_read")
      yield* Effect.yieldNow
      yield* OfficePending.Service.use((svc) => svc.cancelSession(SESSION))
      expect(Exit.hasInterrupts(yield* Fiber.await(head))).toBe(true)
      expect(Exit.hasInterrupts(yield* Fiber.await(queued))).toBe(true)
      expect(seen.cancelled).toEqual([{ sessionID: SESSION, requestID: event.requestID, reason: "aborted" }])
      expect(seen.all).toHaveLength(1)
      expect(yield* post({ requestID: event.requestID, result: readResult(event) })).toBe("closed")
    }),
  )
})

describe("row 32a register 3.4: per-session FIFO queue (AC-PERM-6 queue part)", () => {
  it.effect("one published at a time; 8 held, the 9th OFFICE_ACTION_BUSY without an event", () =>
    Effect.gen(function* () {
      const seen = yield* watch
      const fibers = []
      for (let i = 0; i < OFFICE_ACTION_QUEUE_MAX; i++) fibers.push(yield* ask("office_read_outline", { callID: `c${i}` }))
      const first = yield* seen.next
      const busy = yield* ask("office_read_outline", { callID: "c_busy" })
      const refused = yield* Fiber.join(busy)
      expect(refused).toMatchObject({ ok: false, code: "OFFICE_ACTION_BUSY", callID: "c_busy" })
      expect(refused.requestID).toMatch(REQUEST_ID)
      expect(seen.all).toHaveLength(1)
      // Another session is not held up by this one.
      const other = yield* ask("office_read_outline", { sessionID: OTHER, callID: "o1" })
      const otherEvent = yield* seen.next
      expect(otherEvent.sessionID).toBe(OTHER)
      yield* post({ sessionID: OTHER, requestID: otherEvent.requestID, result: readResult(otherEvent) })
      yield* Fiber.join(other)
      // FIFO, and each deadline is counted from its own publish.
      yield* TestClock.adjust(10_000)
      yield* post({ requestID: first.requestID, result: readResult(first) })
      expect((yield* Fiber.join(fibers[0]!)).callID).toBe("c0")
      const second = yield* seen.next
      expect(second.callID).toBe("c1")
      expect(second.deadline).toBe((yield* Clock.currentTimeMillis) + OFFICE_ACTION_READ_TIMEOUT_MS)
      // A queued action's result cannot be posted before it is published.
      for (const fiber of fibers.slice(2)) expect(fiber.pollUnsafe()).toBeUndefined()
      yield* Effect.forEach(fibers.slice(1), (fiber) => Fiber.interrupt(fiber), { discard: true })
    }),
  )

  it.effect("Stop on a queued action publishes nothing; Stop on the head lets the next one publish", () =>
    Effect.gen(function* () {
      const seen = yield* watch
      const head = yield* ask("office_read_outline", { callID: "h" })
      const first = yield* seen.next
      const middle = yield* ask("office_read_outline", { callID: "m" })
      const last = yield* ask("office_read_outline", { callID: "l" })
      yield* Effect.yieldNow
      yield* Fiber.interrupt(middle)
      expect(seen.cancelled).toEqual([])
      yield* Fiber.interrupt(head)
      expect(seen.cancelled).toEqual([{ sessionID: SESSION, requestID: first.requestID, reason: "aborted" }])
      const next = yield* seen.next
      expect(next.callID).toBe("l")
      yield* post({ requestID: next.requestID, result: readResult(next) })
      yield* Fiber.join(last)
    }),
  )
})

describe("row 32a T-SEC-18: strict result check", () => {
  const write = "office_word_replace" as const
  const base = {
    ok: true,
    action: write,
    requestID: "ofa_0000000000000000000000000A",
    callID: "call_1",
    verified: true,
    location: "paragraph 2",
    data: { before: "a", after: "b", paragraph: 1, revisionCount: 1 },
  }
  const cases: [string, unknown, OfficePending.ResultCheck extends infer _ ? number : never][] = [
    ["extra key", { ...base, extra: 1 }, 400],
    ["missing verified on a write", { ...base, verified: undefined }, 400],
    ["ok:false without code", { ...base, ok: false, verified: undefined, data: undefined }, 400],
    ["unknown code", { ...base, ok: false, code: "OFFICE_NOPE", data: undefined }, 400],
    ["sidecar-only code from a pane", { ...base, ok: false, code: "OFFICE_PANE_UNAVAILABLE", data: undefined }, 400],
    ["code on ok:true", { ...base, code: "OFFICE_API_ERROR" }, 400],
    ["301-char message", { ...base, message: "m".repeat(301) }, 400],
    ["excerpt over 500 chars", { ...base, data: { ...base.data, before: "x".repeat(501) } }, 400],
    ["data key of another action", { ...base, data: { ...base.data, cells: [] } }, 400],
    ["data on ok:false", { ...base, ok: false, code: "OFFICE_API_ERROR" }, 400],
    ["undoGroup on a Word write", { ...base, undoGroup: true }, 400],
    ["spilled outside set_formula", { ...base, spilled: null }, 400],
    ["not an object", ["x"], 400],
    ["missing callID", { ...base, callID: undefined }, 400],
    ["262 145-byte result", { ...base, location: "" }, 413],
  ]
  // Pad the last case to exactly OFFICE_ACTION_RESULT_MAX_BYTES + 1 serialised bytes.
  const big = cases.at(-1)!
  const size = Buffer.byteLength(JSON.stringify(big[1]), "utf8")
  ;(big[1] as { location: string }).location = "l".repeat(OFFICE_ACTION_RESULT_MAX_BYTES + 1 - size)

  for (const [name, value, status] of cases)
    test(`${name} -> ${status}`, () => {
      const check = OfficePending.checkResult(JSON.parse(JSON.stringify(value)), write)
      expect(check.ok).toBe(false)
      if (!check.ok) expect(check.status).toBe(status as 400 | 413)
    })

  test("exactly OFFICE_ACTION_RESULT_MAX_BYTES passes; valid results of each shape pass", () => {
    const edge = { ...base, location: "" }
    edge.location = "l".repeat(OFFICE_ACTION_RESULT_MAX_BYTES - Buffer.byteLength(JSON.stringify(edge), "utf8"))
    expect(OfficePending.checkResult(edge, write).ok).toBe(true)
    expect(OfficePending.checkResult(base, write).ok).toBe(true)
    expect(
      OfficePending.checkResult(
        { ok: false, action: write, code: "OFFICE_ANCHOR_NOT_FOUND", message: "not found", requestID: "r", callID: "c" },
        write,
      ).ok,
    ).toBe(true)
    expect(
      OfficePending.checkResult(
        {
          ok: true,
          action: "office_excel_set_formula",
          requestID: "r",
          callID: "c",
          verified: false,
          undoGroup: true,
          snapshotID: "snap-3",
          spilled: null,
          data: { changed: ["A1"], errors: [{ a1: "A1", error: "#NAME?" }], expected: "=SUM(B1:B2)", actual: "#NAME?" },
        },
        "office_excel_set_formula",
      ).ok,
    ).toBe(true)
    expect(
      OfficePending.checkResult(
        {
          ok: true,
          action: "office_read_outline",
          requestID: "r",
          callID: "c",
          data: { sheets: [], tables: [], names: [], readOnly: false, truncated: false },
        },
        "office_read_outline",
      ).ok,
    ).toBe(true)
    // Row 36 (controller broadcast): a failed write from the pane carries `verified: false` with `ok: false`.
    expect(
      OfficePending.checkResult(
        { ok: false, action: write, code: "OFFICE_TRACKING_UNAVAILABLE", verified: false, requestID: "r", callID: "c" },
        write,
      ).ok,
    ).toBe(true)
    // A read carries no `verified`.
    expect(
      OfficePending.checkResult({ ok: true, action: "office_word_read", requestID: "r", callID: "c", verified: true }, "office_word_read")
        .ok,
    ).toBe(false)
    // Array caps: 201 paragraphs refused, 200 accepted.
    const paragraphs = (n: number) => ({
      ok: true,
      action: "office_word_read",
      requestID: "r",
      callID: "c",
      data: { paragraphs: Array.from({ length: n }, (_, index) => ({ index, style: "Normal", text: "" })) },
    })
    expect(OfficePending.checkResult(paragraphs(200), "office_word_read").ok).toBe(true)
    expect(OfficePending.checkResult(paragraphs(201), "office_word_read").ok).toBe(false)
  })

  it.effect("an invalid result does not consume the entry (SEC-16 rev 2)", () =>
    Effect.gen(function* () {
      const seen = yield* watch
      const fiber = yield* ask("office_word_replace")
      const event = yield* seen.next
      expect(yield* post({ requestID: event.requestID, result: writeResult(event, { extra: true }) })).toBe("invalid")
      expect(
        yield* post({
          requestID: event.requestID,
          result: writeResult(event, { location: "l".repeat(OFFICE_ACTION_RESULT_MAX_BYTES) }),
        }),
      ).toBe("tooLarge")
      expect(yield* post({ requestID: event.requestID, result: writeResult(event) })).toBe("accepted")
      yield* Fiber.join(fiber)
    }),
  )
})

describe("row 32a T-SEC-36 static: no log call carries document content", () => {
  const root = path.join(import.meta.dir, "../../src")
  const files = [
    path.join(root, "office/pending.ts"),
    path.join(root, "server/routes/instance/httpapi/handlers/office.ts"),
  ]
  const FORBIDDEN = /\b(args|result|data|values|formulas|text|body|message|location)\b/

  for (const file of files)
    test(`${path.relative(root, file)}: log annotations hold ids, sizes and outcomes only`, () => {
      const source = readFileSync(file, "utf8")
      const calls = [...source.matchAll(/Effect\.log\w*\(/g)]
      for (const call of calls) {
        // The call's argument text up to its closing parenthesis, string literals blanked.
        let depth = 0
        let end = call.index! + call[0].length - 1
        for (; end < source.length; end++) {
          if (source[end] === "(") depth++
          if (source[end] === ")" && --depth === 0) break
        }
        const text = source.slice(call.index!, end + 1).replace(/"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, '""')
        expect({ file: path.basename(file), call: text, leaks: FORBIDDEN.test(text.replace(/^Effect\.log\w*\(/, "")) }).toEqual({
          file: path.basename(file),
          call: text,
          leaks: false,
        })
      }
      if (file.endsWith("pending.ts")) expect(calls.length).toBeGreaterThan(3)
    })
})
