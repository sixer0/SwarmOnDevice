/** Office pane round trip, sidecar half (Swarm 1.3.5 row 32a; register 3.1, 3.3, 3.4, 5.1, 5.2, 7; 01b SEC-16, SEC-17,
 *  SEC-18, SEC-21, SEC-36).
 *
 *  An Office tool (`tool/office.ts`, row 32b) calls `request`: the action waits its turn in a per-session FIFO, is
 *  published as `office.action.requested` with an absolute `deadline`, and the tool fiber waits for the pane's result.
 *  The pane answers through `POST /session/:sessionID/office/action/:requestID` (`handlers/office.ts`), which calls
 *  `resolve`. Every way out ends the entry exactly once:
 *  - result accepted: `resolve` removes the entry and completes the wait (a second post finds nothing: 404);
 *  - deadline: the entry is closed, `office.action.cancelled` (`deadline`) is published and the tool gets
 *    `OFFICE_PANE_UNAVAILABLE` (a late post: 410);
 *  - Stop: the tool fiber is interrupted; a published entry is closed and `office.action.cancelled` (`aborted`) is
 *    published (a late post: 410); a queued entry was never seen by a pane and simply leaves the queue;
 *  - session idle: `cancelSession`, called by the Office tools' `session.idle` listener (`tool/office.ts`, row BK-C1,
 *    review 47 N9), closes whatever of that session is still open the same way as Stop.
 *
 *  Binding (SEC-16): a result is accepted only for a published entry of the path's session and only when it echoes the
 *  entry's `requestID`, `callID` and `action`. A mismatch or a malformed result is refused (400) and the entry stays
 *  pending, so the right pane can still answer. Unknown id, another session's id and an answered id share one 404.
 *
 *  Logging (SEC-36, register 3.4): ids, action id, byte sizes, outcome code and duration only. Never the arguments, the
 *  result or anything inside them. */

import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { OfficeActionEvent } from "@opencode-ai/schema/office-action-event"
import { Clock, Context, Deferred, Effect, Layer, Option, Schema } from "effect"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Identifier } from "@/id/id"
import {
  OFFICE_ACTION_IDS,
  OFFICE_ACTION_QUEUE_MAX,
  OFFICE_ACTION_READ_TIMEOUT_MS,
  OFFICE_ACTION_RESULT_MAX_BYTES,
  OFFICE_ACTION_WRITE_TIMEOUT_MS,
  OFFICE_EXCEL_FULLTEXT_MAX_CELLS,
  OFFICE_EXCEL_READ_MAX_CELLS,
  OFFICE_EXCEL_WRITE_ACTION_IDS,
  OFFICE_EXCEL_WRITE_CELLS_MAX,
  OFFICE_VERIFY_EXCERPT_MAX_CHARS,
  OFFICE_WORD_READ_MAX_PARAGRAPHS,
  OFFICE_WRITE_ACTION_IDS,
  type OfficeActionErrorCode,
  type OfficeActionId,
  type OfficeActionResult,
} from "./contract"

// Row F-10 (review 47 B1): the export guard (`script/swarm/check-exports.ts`, no module resolution) binds `X.A` on any
// `export * as X` namespace to every export named `A`, so `OfficeActionEvent.Cancelled` made the unrelated
// `effect/runner.ts Cancelled` baseline entry look read. The alias reads the same event without that member form.
const { Cancelled: ActionCancelled } = OfficeActionEvent

// Register 7 pane caps the result check applies too (SEC-18 "excerpts and arrays bounded") come from the
// `contract.ts` mirror (row F-1, C17).
/** Register 2.2: `message` is at most 300 chars. */
const MESSAGE_MAX_CHARS = 300
/** How many closed (cancelled or timed-out) ids are remembered, so a late post gets 410 rather than 404. */
const CLOSED_REMEMBERED = 1_024

const WRITE_IDS: ReadonlySet<string> = new Set(OFFICE_WRITE_ACTION_IDS)
const ACTION_IDS: ReadonlySet<string> = new Set(OFFICE_ACTION_IDS)
// Row F-10 (review 47 N11): from the pinned contract mirror, not a local copy.
const EXCEL_WRITE_IDS: ReadonlySet<string> = new Set(OFFICE_EXCEL_WRITE_ACTION_IDS)

/** Codes a pane may return (register 5.1 "Raised by" pane). Sidecar-only codes and `OFFICE_REVERT_STALE` (pane-only,
 *  never a tool result) are refused, so a pane cannot pose as the sidecar to the model.
 *  Row F-10 (review 47 N2): `OFFICE_WRONG_HOST` and `OFFICE_ACTION_BUSY` are sidecar codes first, but the pane runner
 *  raises them too (`office-addin/src/actions/runner.ts`: an action with no executor on this host; a full pane queue).
 *  Both are refusals that wrote nothing, so accepting them cannot make the model believe a write happened; refusing
 *  them left the entry pending until the deadline and turned an exact answer into `OFFICE_PANE_UNAVAILABLE`. The
 *  sidecar-only codes that would claim a sidecar decision (`OFFICE_NOT_OFFICE_SESSION`, `OFFICE_ACTION_LIMIT`,
 *  `OFFICE_PANE_UNAVAILABLE`) stay refused. */
const PANE_CODES: ReadonlySet<OfficeActionErrorCode> = new Set<OfficeActionErrorCode>([
  "OFFICE_WRONG_HOST",
  "OFFICE_ACTION_BUSY",
  "OFFICE_INVALID_ARGS",
  "OFFICE_DEADLINE_TOO_SHORT",
  "OFFICE_DOCUMENT_MISMATCH",
  "OFFICE_DOCUMENT_READ_ONLY",
  "OFFICE_PARAGRAPH_OUT_OF_RANGE",
  "OFFICE_ANCHOR_NOT_FOUND",
  "OFFICE_ANCHOR_AMBIGUOUS",
  "OFFICE_STYLE_NOT_FOUND",
  "OFFICE_TRACKING_UNAVAILABLE",
  "OFFICE_SHEET_NOT_FOUND",
  "OFFICE_ADDRESS_INVALID",
  "OFFICE_SHAPE_MISMATCH",
  "OFFICE_RANGE_TOO_LARGE",
  "OFFICE_WOULD_OVERWRITE_FORMULA",
  "OFFICE_FORMULA_REFUSED",
  "OFFICE_API_ERROR",
])

const RESULT_KEYS: ReadonlySet<string> = new Set([
  "ok",
  "action",
  "code",
  "message",
  "verified",
  "location",
  "data",
  "undoGroup",
  "snapshotID",
  "requestID",
  "callID",
  "spilled",
])

type FieldKind = "int" | "bool" | "excerpt" | "string" | "list" | "trackingMode"
/** `nullable`: the pane sends `null` when the Office API set that reports the value is missing (row F-10, B2). */
type FieldRule = { kind: FieldKind; max?: number; nullable?: true }
const EXCERPT: FieldRule = { kind: "excerpt" }
const VERIFY = { expected: EXCERPT, actual: EXCERPT }
const A1_LIST: FieldRule = { kind: "list", max: OFFICE_EXCEL_WRITE_CELLS_MAX }

/** Register 2.3, 2.4: the `data` keys of each action on success (`office_read_outline` holds the Word and the Excel
 *  shape; `expected`/`actual` are the verify excerpts of register 2.6). Nested items are bounded by the result size. */
const DATA_RULES: Readonly<Record<OfficeActionId, Readonly<Record<string, FieldRule>>>> = {
  office_read_outline: {
    paragraphCount: { kind: "int" },
    charCount: { kind: "int" },
    headings: { kind: "list" },
    tables: { kind: "list" },
    // Row F-10 (review 47 B2, register 2.3 rev 4): `null` without WordApi 1.6 (count) or 1.4 (mode), as the pane's
    // `buildWordOutline` reports them (`office-addin/src/actions/word.ts` WordSnapshot).
    trackedChangeCount: { kind: "int", nullable: true },
    trackingMode: { kind: "trackingMode", nullable: true },
    readOnly: { kind: "bool" },
    truncated: { kind: "bool" },
    fullText: { kind: "string" },
    sheets: { kind: "list" },
    names: { kind: "list" },
    cells: { kind: "list", max: OFFICE_EXCEL_FULLTEXT_MAX_CELLS },
  },
  office_word_read: {
    paragraphs: { kind: "list", max: OFFICE_WORD_READ_MAX_PARAGRAPHS },
    nextFrom: { kind: "int" },
    // Row F-10 (review 47 B2, register 2.3 rev 4): one paragraph longer than the read character cap comes back cut to
    // the cap with `truncated: true` (row 33 decision 4).
    truncated: { kind: "bool" },
  },
  office_word_replace: { before: EXCERPT, after: EXCERPT, paragraph: { kind: "int" }, revisionCount: { kind: "int" }, ...VERIFY },
  office_word_insert_paragraph: { paragraph: { kind: "int" }, revisionCount: { kind: "int" }, ...VERIFY },
  office_word_delete: { before: EXCERPT, paragraph: { kind: "int" }, revisionCount: { kind: "int" }, ...VERIFY },
  office_excel_read: {
    cells: { kind: "list", max: OFFICE_EXCEL_READ_MAX_CELLS },
    nextAddress: { kind: "string" },
    // F-2 (C15, D-34-2, register 2.4): the pane marks a read of a Hidden or VeryHidden sheet; the envelope labels it.
    hidden: { kind: "bool" },
  },
  office_excel_write_values: { changed: A1_LIST, overwritten: A1_LIST, forcedText: A1_LIST, ...VERIFY },
  office_excel_set_formula: { changed: A1_LIST, errors: A1_LIST, ...VERIFY },
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

function fieldOk(rule: FieldRule, value: unknown) {
  if (value === null && rule.nullable) return true
  switch (rule.kind) {
    case "int":
      return Number.isInteger(value)
    case "bool":
      return typeof value === "boolean"
    case "string":
      return typeof value === "string"
    case "excerpt":
      return typeof value === "string" && value.length <= OFFICE_VERIFY_EXCERPT_MAX_CHARS
    case "trackingMode":
      return value === "off" || value === "trackAll" || value === "trackMineOnly"
    case "list":
      return Array.isArray(value) && (rule.max === undefined || value.length <= rule.max)
  }
}

/** The outcome of the SEC-18 check. `field` names the rule that failed (a fixed word, never a value from the result).
 *  @internal test seam */
export type ResultCheck =
  | { readonly ok: true; readonly result: OfficeActionResult }
  | { readonly ok: false; readonly status: 400 | 413; readonly field: string }

/** SEC-18: the strict check of one posted result against the action of its pending entry (register 2.2-2.6). Exact
 *  keys; `ok`, ids and (a write that ran) `verified` present; `code` only when `ok` is false and only a pane code;
 *  `message` at most 300 chars; Excel write fields only on Excel writes; `data` only on success, with the action's own
 *  keys, excerpts and arrays within their caps; the serialised result within `OFFICE_ACTION_RESULT_MAX_BYTES` (413).
 *  @internal test seam */
export function checkResult(value: unknown, action: OfficeActionId): ResultCheck {
  const bad = (field: string): ResultCheck => ({ ok: false, status: 400, field })
  if (!isRecord(value)) return bad("result")
  const bytes = Buffer.byteLength(JSON.stringify(value), "utf8")
  if (bytes > OFFICE_ACTION_RESULT_MAX_BYTES) return { ok: false, status: 413, field: "size" }
  for (const key of Object.keys(value)) if (!RESULT_KEYS.has(key)) return bad("unknownKey")
  if (typeof value.ok !== "boolean") return bad("ok")
  if (typeof value.action !== "string" || !ACTION_IDS.has(value.action)) return bad("action")
  if (typeof value.requestID !== "string") return bad("requestID")
  if (typeof value.callID !== "string") return bad("callID")
  if (value.ok) {
    if (value.code !== undefined) return bad("code")
  } else if (typeof value.code !== "string" || !PANE_CODES.has(value.code as OfficeActionErrorCode)) return bad("code")
  if (value.message !== undefined && (typeof value.message !== "string" || value.message.length > MESSAGE_MAX_CHARS))
    return bad("message")
  if (value.location !== undefined && typeof value.location !== "string") return bad("location")
  const write = WRITE_IDS.has(action)
  if (value.verified !== undefined && (!write || typeof value.verified !== "boolean")) return bad("verified")
  if (write && value.ok && value.verified === undefined) return bad("verified")
  const excelWrite = EXCEL_WRITE_IDS.has(action)
  if (value.undoGroup !== undefined && (!excelWrite || typeof value.undoGroup !== "boolean")) return bad("undoGroup")
  if (
    value.snapshotID !== undefined &&
    (!excelWrite || typeof value.snapshotID !== "string" || !/^snap-\d{1,9}$/.test(value.snapshotID))
  )
    return bad("snapshotID")
  if (value.spilled !== undefined) {
    if (action !== "office_excel_set_formula") return bad("spilled")
    if (value.spilled !== null && !fieldOk(A1_LIST, value.spilled)) return bad("spilled")
    if (Array.isArray(value.spilled) && value.spilled.some((item) => typeof item !== "string")) return bad("spilled")
  }
  if (value.data !== undefined) {
    if (!value.ok || !isRecord(value.data)) return bad("data")
    const rules = DATA_RULES[action]
    for (const [key, item] of Object.entries(value.data)) {
      const rule = rules[key]
      if (!rule || !fieldOk(rule, item)) return bad("data")
    }
  }
  return { ok: true, result: value as unknown as OfficeActionResult }
}

/** Register 5.2: why a posted result was not accepted. The handler maps each to its HTTP status and code. */
export class ResultRefused extends Schema.TaggedErrorClass<ResultRefused>()("OfficePending.ResultRefused", {
  reason: Schema.Literals(["notPending", "closed", "invalid", "tooLarge"]),
}) {}

interface Entry {
  readonly requestID: string
  readonly sessionID: string
  readonly callID: string
  readonly action: OfficeActionId
  readonly args: Record<string, unknown>
  readonly argBytes: number
  readonly result: Deferred.Deferred<OfficeActionResult>
  /** Completed when the entry reaches the head of its session's queue. */
  readonly turn: Deferred.Deferred<void>
  published: boolean
  publishedAt: number
}

export interface Interface {
  /** Queue, publish and wait for one pane action. Always returns a result: the pane's, or one the sidecar made
   *  (`OFFICE_ACTION_BUSY` when the queue is full, `OFFICE_PANE_UNAVAILABLE` at the deadline). Interrupting the
   *  caller (Stop) cancels the action. Never asks a person anything (TH-13). */
  readonly request: (input: {
    sessionID: string
    callID: string
    action: OfficeActionId
    args: Record<string, unknown>
  }) => Effect.Effect<OfficeActionResult>
  /** Accept the pane's result for `requestID` in `sessionID` (`result` is the parsed, unchecked `result` member of the
   *  body). Fails with `ResultRefused`; on `invalid` and `tooLarge` the entry stays pending. */
  readonly resolve: (input: {
    sessionID: string
    requestID: string
    result: unknown
  }) => Effect.Effect<void, ResultRefused>
  /** Cancel every action of a session: a published one is closed (late post: 410) with `office.action.cancelled`
   *  (`aborted`), a queued one leaves the queue; their callers are interrupted. Called on `session.idle` by
   *  `tool/office.ts`. */
  readonly cancelSession: (sessionID: string) => Effect.Effect<void>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/OfficePending") {}

/** Register 7: reads 30 s, writes 45 s, counted from publish. */
const timeoutFor = (action: OfficeActionId) =>
  WRITE_IDS.has(action) ? OFFICE_ACTION_WRITE_TIMEOUT_MS : OFFICE_ACTION_READ_TIMEOUT_MS

const made = (entry: { requestID: string; callID: string; action: OfficeActionId }, code: OfficeActionErrorCode) =>
  ({ ok: false, action: entry.action, code, requestID: entry.requestID, callID: entry.callID }) satisfies OfficeActionResult

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const events = yield* EventV2Bridge.Service
    const pending = new Map<string, Entry>()
    const queues = new Map<string, Entry[]>()
    /** requestID -> sessionID of entries closed by Stop or deadline (insertion order, oldest dropped first). */
    const closed = new Map<string, string>()

    const remember = (entry: Entry) => {
      closed.set(entry.requestID, entry.sessionID)
      while (closed.size > CLOSED_REMEMBERED) closed.delete(closed.keys().next().value!)
    }

    /** Remove the entry from the map; true when this call removed it (so exactly one path ends an entry). */
    const take = (entry: Entry) => pending.get(entry.requestID) === entry && pending.delete(entry.requestID)

    /** Leave the session queue; returns the entry whose turn it now is, if this one was at the head. */
    const leave = (entry: Entry): Entry | undefined => {
      const queue = queues.get(entry.sessionID)
      if (!queue) return undefined
      const index = queue.indexOf(entry)
      if (index < 0) return undefined
      queue.splice(index, 1)
      if (queue.length === 0) queues.delete(entry.sessionID)
      return index === 0 ? queue[0] : undefined
    }

    const cancelled = (entry: Entry, reason: "aborted" | "deadline") =>
      events.publish(ActionCancelled, {
        sessionID: entry.sessionID,
        requestID: entry.requestID,
        reason,
      })

    const request: Interface["request"] = Effect.fn("OfficePending.request")(function* (input) {
      const queue = queues.get(input.sessionID) ?? []
      const requestID = Identifier.ascending("officeAction")
      if (queue.length >= OFFICE_ACTION_QUEUE_MAX) {
        yield* Effect.logWarning("office action refused", {
          requestID,
          sessionID: input.sessionID,
          callID: input.callID,
          action: input.action,
          outcome: "OFFICE_ACTION_BUSY",
        })
        return made({ requestID, callID: input.callID, action: input.action }, "OFFICE_ACTION_BUSY")
      }
      const entry: Entry = {
        requestID,
        sessionID: input.sessionID,
        callID: input.callID,
        action: input.action,
        args: input.args,
        argBytes: Buffer.byteLength(JSON.stringify(input.args), "utf8"),
        result: yield* Deferred.make<OfficeActionResult>(),
        turn: yield* Deferred.make<void>(),
        published: false,
        publishedAt: 0,
      }
      queue.push(entry)
      queues.set(input.sessionID, queue)
      pending.set(requestID, entry)
      if (queue[0] === entry) yield* Deferred.succeed(entry.turn, undefined)

      const run = Effect.gen(function* () {
        yield* Deferred.await(entry.turn)
        // Cancelled while it waited for its turn: never published.
        if (pending.get(entry.requestID) !== entry) return yield* Effect.interrupt
        const timeout = timeoutFor(entry.action)
        entry.publishedAt = yield* Clock.currentTimeMillis
        entry.published = true
        yield* events.publish(OfficeActionEvent.Requested, {
          sessionID: entry.sessionID,
          requestID: entry.requestID,
          callID: entry.callID,
          action: entry.action,
          args: entry.args as Record<string, Schema.Json>,
          deadline: entry.publishedAt + timeout,
        })
        yield* Effect.logInfo("office action published", {
          requestID: entry.requestID,
          sessionID: entry.sessionID,
          callID: entry.callID,
          action: entry.action,
          argBytes: entry.argBytes,
        })
        const answer = yield* Deferred.await(entry.result).pipe(Effect.timeoutOption(timeout))
        if (Option.isSome(answer)) return answer.value
        // Answered in the same tick as the deadline: the answer wins, it is already removed.
        if (!take(entry)) return yield* Deferred.await(entry.result)
        remember(entry)
        yield* cancelled(entry, "deadline")
        yield* Effect.logWarning("office action timed out", {
          requestID: entry.requestID,
          sessionID: entry.sessionID,
          action: entry.action,
          outcome: "OFFICE_PANE_UNAVAILABLE",
          durationMs: timeout,
        })
        return made(entry, "OFFICE_PANE_UNAVAILABLE")
      })

      return yield* run.pipe(
        Effect.onInterrupt(() =>
          Effect.gen(function* () {
            if (!take(entry)) return
            if (!entry.published) return
            remember(entry)
            yield* cancelled(entry, "aborted")
            yield* Effect.logInfo("office action cancelled", {
              requestID: entry.requestID,
              sessionID: entry.sessionID,
              action: entry.action,
              outcome: "aborted",
            })
          }),
        ),
        Effect.ensuring(
          Effect.gen(function* () {
            take(entry)
            const next = leave(entry)
            if (next) yield* Deferred.succeed(next.turn, undefined)
          }),
        ),
      )
    })

    const resolve: Interface["resolve"] = Effect.fn("OfficePending.resolve")(function* (input) {
      const entry = pending.get(input.requestID)
      if (!entry || entry.sessionID !== input.sessionID || !entry.published) {
        const reason = closed.get(input.requestID) === input.sessionID ? "closed" : "notPending"
        yield* Effect.logWarning("office result refused", { requestID: input.requestID, outcome: reason })
        return yield* new ResultRefused({ reason })
      }
      const check = checkResult(input.result, entry.action)
      const echo = !check.ok
        ? undefined
        : check.result.requestID !== entry.requestID
          ? "requestID"
          : check.result.callID !== entry.callID
            ? "callID"
            : check.result.action !== entry.action
              ? "action"
              : undefined
      if (!check.ok || echo) {
        const field = check.ok ? echo! : check.field
        yield* Effect.logWarning("office result refused", {
          requestID: entry.requestID,
          sessionID: entry.sessionID,
          action: entry.action,
          field,
          outcome: !check.ok && check.status === 413 ? "tooLarge" : "invalid",
        })
        return yield* new ResultRefused({ reason: !check.ok && check.status === 413 ? "tooLarge" : "invalid" })
      }
      // Single use (SEC-17): removed before anything can yield, so a second post in the same tick finds nothing.
      if (!take(entry)) return yield* new ResultRefused({ reason: "notPending" })
      const now = yield* Clock.currentTimeMillis
      const answered = check.result
      const resultBytes = Buffer.byteLength(JSON.stringify(answered), "utf8")
      const outcome = answered.ok ? "ok" : answered.code
      yield* Effect.logInfo("office action answered", {
        requestID: entry.requestID,
        sessionID: entry.sessionID,
        action: entry.action,
        argBytes: entry.argBytes,
        resultBytes,
        outcome,
        durationMs: now - entry.publishedAt,
      })
      yield* Deferred.succeed(entry.result, check.result)
    })

    const cancelSession: Interface["cancelSession"] = Effect.fn("OfficePending.cancelSession")(function* (sessionID) {
      // All entries are taken before anything yields, so none of them can reach its turn and publish meanwhile.
      const entries = [...(queues.get(sessionID) ?? [])].filter(take)
      for (const entry of entries) {
        if (!entry.published) continue
        remember(entry)
        yield* cancelled(entry, "aborted")
      }
      for (const entry of entries) {
        yield* Deferred.interrupt(entry.result)
        yield* Deferred.interrupt(entry.turn)
      }
      if (entries.length > 0) yield* Effect.logInfo("office session cancelled", { sessionID, count: entries.length })
    })

    return Service.of({ request, resolve, cancelSession })
  }),
)

export const node = LayerNode.make({ service: Service, layer, deps: [EventV2Bridge.node] })

export * as OfficePending from "./pending"
