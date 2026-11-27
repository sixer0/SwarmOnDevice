// Pane action runner (1.3.5 row 36; register §2.2, §3.2-§3.4, §5.1, §7, §8.3; SEC-18..21, SEC-38).
//
// The stream reducer (`state/stream.ts`) hands over office.action.requested and
// office.action.cancelled frames of the pane's session as effects; the shell passes them to
// `request` and `cancel`. The runner:
//
// - Guard (SEC-19): a request whose `sessionID` is not the bound session is ignored silently
//   (no post, no activity), so a second pane never answers someone else's request. The bound
//   session is tied to the document url read at `bind`; when `Office.context.document.url` has
//   changed since, the bound pane posts `OFFICE_DOCUMENT_MISMATCH` and runs nothing.
// - Queue (register §3.4, AC-RT-3): FIFO, one action at a time, at most
//   `OFFICE_ACTION_QUEUE_MAX` waiting (over it: `OFFICE_ACTION_BUSY`). The sidecar publishes
//   one at a time; this queue is the pane-side busy state, separate from the user `writePort`.
// - Deadline (SEC-21): a request dequeued with less than `OFFICE_ACTION_MIN_START_MS` left gets
//   `OFFICE_DEADLINE_TOO_SHORT` and nothing runs. A request id is accepted once: a frame seen
//   again (reconnect, duplicate) is ignored, so nothing is replayed.
// - Cancel (SEC-20): a cancelled request still waiting never starts (activity `cancelled`, K14).
//   An action already inside `Word.run`/`Excel.run` cannot be stopped; its result is posted, the
//   sidecar answers 410, and a write that applied gets the activity `appliedAfterStop` (K13).
// - Results (SEC-18): every result is checked with `checkActionResult` before it is posted; an
//   executor result that fails the check is replaced by `OFFICE_API_ERROR` / `InvalidResult`.
// - Errors (SEC-38): an executor that throws gives `OFFICE_API_ERROR` whose `message` is the
//   Office error code name only (`GeneralException`, ...), never `error.message` or `debugInfo`.
//
// Executors (rows 33, 34, 38, 39, 41) implement `ActionExecutor` per action id; they return the
// result fields without the echoes (`action`, `requestID`, `callID`), which the runner adds.
// Nothing here logs args or results.
import {
  OFFICE_ACTION_ERROR_CODES,
  OFFICE_ACTION_IDS,
  OFFICE_ACTION_MIN_START_MS,
  OFFICE_ACTION_QUEUE_MAX,
  OFFICE_ACTION_RESULT_MAX_BYTES,
  OFFICE_EXCEL_ONLY_ACTION_IDS,
  OFFICE_EXCEL_WRITE_ACTION_IDS,
  OFFICE_REQUEST_ID_PATTERN,
  OFFICE_REVERT_SNAPSHOTS_MAX,
  OFFICE_VERIFY_EXCERPT_MAX_CHARS,
  OFFICE_WORD_ONLY_ACTION_IDS,
  OFFICE_WRITE_ACTION_IDS,
  type OfficeActionErrorCode,
  type OfficeActionId,
  type OfficeActionResult,
} from "../constants"
import { sheetRef } from "../excel/location"
import type { OfficeActionCancel, OfficeActionRequest } from "../state/stream"
import type { ExcelActionOutcome, ExcelActions } from "./excel"
import type { WordActions, WordWriteActions } from "./word"

/** What an executor returns: the result without the three echo fields (views/activity.tsx reads it). */
export type ActionOutcome = Omit<OfficeActionResult, "action" | "requestID" | "callID">

/** @internal test seam (executors of rows 33/34/38/39/41 read it) */
export type ActionContext = {
  /** absolute epoch ms; the sidecar answers 410 after it */
  deadline: number
  /** per-pane Excel revert snapshots (register §2.5) */
  snapshots: SnapshotStore
}

/** One action executor (rows 33/34/38/39/41); the pane controller wires them (row 45). */
export type ActionExecutor = (args: Record<string, unknown>, context: ActionContext) => Promise<ActionOutcome>

/** Activity for the pane log (views/activity.tsx renders K03-K17 from it). */
export type RunnerActivity =
  | { type: "result"; request: OfficeActionRequest; result: OfficeActionResult; status: number }
  | { type: "appliedAfterStop"; request: OfficeActionRequest; target: string }
  | { type: "cancelled"; request: OfficeActionRequest; target: string }

type PostResult = (sessionID: string, requestID: string, result: OfficeActionResult) => Promise<{ status: number }>

/** @internal test seam (wired into the pane shell by row 45) */
export type ActionRunnerOptions = {
  executors: Partial<Record<OfficeActionId, ActionExecutor>>
  /** `api.postActionResult` (P9) */
  post: PostResult
  /** reads `Office.context.document.url` now; never memoised */
  documentUrl: () => string | null | undefined
  now?: () => number
  onActivity?: (activity: RunnerActivity) => void
  snapshots?: SnapshotStore
}

const MESSAGE_MAX_CHARS = 300
// Bounds the seen-id set; far above the requests of one pane session.
const SEEN_MAX = 1_024
const EXCERPT_FIELDS = ["before", "after", "expected", "actual"]
const RESULT_KEYS = new Set([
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
// Fixed, content-free messages for the runner's own refusals.
const REFUSAL_TEXT: Partial<Record<OfficeActionErrorCode, string>> = {
  OFFICE_DOCUMENT_MISMATCH: "This chat belongs to another document.",
  OFFICE_DEADLINE_TOO_SHORT: "Too little time was left to start the action.",
  OFFICE_ACTION_BUSY: "Too many actions are waiting in the document pane.",
  OFFICE_WRONG_HOST: "This action does not apply to this kind of document.",
}

const isWrite = (action: string) => (OFFICE_WRITE_ACTION_IDS as readonly string[]).includes(action)

const plain = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

// Infinity when the value cannot be serialised (cycle, BigInt): such a result is refused as "size".
function byteLength(value: unknown) {
  try {
    return new TextEncoder().encode(JSON.stringify(value)).length
  } catch {
    return Number.POSITIVE_INFINITY
  }
}

/**
 * SEC-18 pane-side check (defence in depth; the sidecar applies the same schema). Returns the
 * reason a result is refused, or undefined when it may be posted. With `request`, the echoes
 * must equal the request's `requestID`, `callID` and `action`.
 * @internal test seam
 */
export function checkActionResult(result: unknown, request?: Pick<OfficeActionRequest, "requestID" | "callID" | "action">) {
  if (!plain(result)) return "not an object"
  const extra = Object.keys(result).find((key) => !RESULT_KEYS.has(key))
  if (extra !== undefined) return `unknown key ${extra}`
  if (typeof result.ok !== "boolean") return "ok"
  if (typeof result.action !== "string" || !(OFFICE_ACTION_IDS as readonly string[]).includes(result.action)) return "action"
  if (typeof result.requestID !== "string" || !OFFICE_REQUEST_ID_PATTERN.test(result.requestID)) return "requestID"
  if (typeof result.callID !== "string" || result.callID.length === 0) return "callID"
  if (request && (result.requestID !== request.requestID || result.callID !== request.callID || result.action !== request.action))
    return "echo"
  if (result.ok && result.code !== undefined) return "code on ok"
  if (!result.ok && !(OFFICE_ACTION_ERROR_CODES as readonly unknown[]).includes(result.code)) return "code"
  if (result.message !== undefined && (typeof result.message !== "string" || result.message.length > MESSAGE_MAX_CHARS))
    return "message"
  if (isWrite(result.action) ? typeof result.verified !== "boolean" : result.verified !== undefined) return "verified"
  if (result.location !== undefined && typeof result.location !== "string") return "location"
  if (result.data !== undefined && (!result.ok || !plain(result.data))) return "data"
  const data = plain(result.data) ? result.data : {}
  const long = EXCERPT_FIELDS.find(
    (key) => data[key] !== undefined && (typeof data[key] !== "string" || data[key].length > OFFICE_VERIFY_EXCERPT_MAX_CHARS),
  )
  if (long !== undefined) return `excerpt ${long}`
  const excel = (OFFICE_EXCEL_WRITE_ACTION_IDS as readonly string[]).includes(result.action)
  if (result.undoGroup !== undefined && (!excel || typeof result.undoGroup !== "boolean")) return "undoGroup"
  if (result.snapshotID !== undefined && (!excel || typeof result.snapshotID !== "string" || !/^snap-\d+$/.test(result.snapshotID)))
    return "snapshotID"
  if (result.spilled !== undefined) {
    if (result.action !== "office_excel_set_formula") return "spilled"
    if (result.spilled !== null && !(Array.isArray(result.spilled) && result.spilled.every((item) => typeof item === "string")))
      return "spilled"
  }
  if (byteLength(result) > OFFICE_ACTION_RESULT_MAX_BYTES) return "size"
  return undefined
}

/**
 * SEC-38: the Office error code name of a thrown value (`OfficeExtension.Error.code`, else the
 * error's `name`), never its message. Anything that is not a bare identifier is `UnknownError`.
 * actions/word.ts reads it.
 */
export function errorCodeName(error: unknown) {
  const identifier = (value: unknown) => (typeof value === "string" && /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(value) ? value : undefined)
  if (!plain(error) && !(error instanceof Error)) return "UnknownError"
  const fields = error as { code?: unknown; name?: unknown }
  return identifier(fields.code) ?? identifier(fields.name) ?? "UnknownError"
}

/**
 * The `{{target}}` of an action that did not run or whose result has no `location`, in the
 * register §8.3 form where the args allow it, else the action id. views/activity.tsx reads it.
 */
export function requestTarget(request: Pick<OfficeActionRequest, "action" | "args">) {
  const args = request.args
  if (typeof args.sheet === "string" && typeof args.address === "string") return `${sheetRef(args.sheet)}!${args.address}`
  if (Number.isInteger(args.paragraph)) return `paragraph ${(args.paragraph as number) + 1}`
  if (request.action === "office_word_insert_paragraph" && Number.isInteger(args.after))
    return `paragraph ${(args.after as number) + 2}`
  return request.action
}

// The request frame as the register fixes it (§3.2 office.action.requested), checked before queueing.
function wellFormed(request: OfficeActionRequest) {
  const fields = request as Partial<Record<keyof OfficeActionRequest, unknown>>
  return (
    typeof fields.requestID === "string" &&
    OFFICE_REQUEST_ID_PATTERN.test(fields.requestID) &&
    typeof fields.callID === "string" &&
    fields.callID.length > 0 &&
    typeof fields.action === "string" &&
    (OFFICE_ACTION_IDS as readonly string[]).includes(fields.action) &&
    plain(fields.args) &&
    typeof fields.deadline === "number" &&
    Number.isFinite(fields.deadline)
  )
}

/** Excel revert snapshots, rows 39/45 (actions/excel.ts reads it). */
export type SnapshotStore = {
  put: (snapshot: unknown) => string
  get: (snapshotID: string) => unknown
  drop: (snapshotID: string) => void
}

/**
 * Register §2.5 snapshot store: in memory per pane session, never persisted, never sent to the
 * model; at most `OFFICE_REVERT_SNAPSHOTS_MAX` entries, the oldest dropped first.
 * @internal test seam
 */
export function createSnapshotStore(limit = OFFICE_REVERT_SNAPSHOTS_MAX): SnapshotStore {
  const entries = new Map<string, unknown>()
  const counter = { next: 1 }
  return {
    put(snapshot) {
      const id = `snap-${counter.next++}`
      entries.set(id, snapshot)
      while (entries.size > limit) entries.delete(entries.keys().next().value as string)
      return id
    },
    get: (snapshotID) => entries.get(snapshotID),
    drop: (snapshotID) => void entries.delete(snapshotID),
  }
}

/**
 * The action sources of one pane (row 45): Word panes have the read and write executors of
 * `actions/word.ts`, Excel panes the executor of `actions/excel.ts` (including `setFormula`, row 41).
 */
export type OfficeActionSources =
  | { host: "Word"; read: WordActions; write: WordWriteActions }
  | { host: "Excel"; excel: ExcelActions }

/**
 * Executors per action id for one pane host. An id of the other host has no executor, so the
 * runner answers it with `OFFICE_WRONG_HOST`. The sources return `action` too; the runner
 * overwrites it with the request's own echo.
 */
// One host's executors: the outline plus exactly that host's ids of the register 2.1 partition
// (constants.ts); a missing or foreign id fails the typecheck.
type HostExecutors<Only extends OfficeActionId> = Record<"office_read_outline" | Only, ActionExecutor>

export function officeExecutors(sources: OfficeActionSources): Partial<Record<OfficeActionId, ActionExecutor>> {
  if (sources.host === "Word") {
    const { read, write } = sources
    return {
      office_read_outline: (args) => read.readOutline(args),
      office_word_read: (args) => read.read(args),
      office_word_replace: (args) => write.replace(args),
      office_word_insert_paragraph: (args) => write.insertParagraph(args),
      office_word_delete: (args) => write.delete(args),
    } satisfies HostExecutors<(typeof OFFICE_WORD_ONLY_ACTION_IDS)[number]>
  }
  const excel = sources.excel
  return {
    office_read_outline: (args) => excel.readOutline(args),
    office_excel_read: (args) => excel.read(args),
    office_excel_write_values: (args, context) => excel.writeValues(args, context.snapshots),
    office_excel_set_formula: (args, context) => excel.setFormula(args, context.snapshots),
  } satisfies HostExecutors<(typeof OFFICE_EXCEL_ONLY_ACTION_IDS)[number]>
}

type Entry = { request: OfficeActionRequest; cancelled: boolean }

/** The pane action runner; views/controller.ts creates one per pane host (row 45). */
export function createActionRunner(options: ActionRunnerOptions) {
  const now = options.now ?? (() => Date.now())
  const snapshots = options.snapshots ?? createSnapshotStore()
  const queue: Entry[] = []
  const seen = new Set<string>()
  const binding: { sessionID?: string; url?: string } = {}
  const state: { running?: Entry; drained: Promise<void> } = { drained: Promise.resolve() }

  const notify = (activity: RunnerActivity) => options.onActivity?.(activity)

  function remember(requestID: string) {
    seen.add(requestID)
    if (seen.size > SEEN_MAX) seen.delete(seen.values().next().value as string)
  }

  function refusal(request: OfficeActionRequest, code: OfficeActionErrorCode, message?: string): OfficeActionResult {
    return {
      ok: false,
      action: request.action,
      code,
      message: message ?? REFUSAL_TEXT[code] ?? code,
      ...(isWrite(request.action) ? { verified: false } : {}),
      requestID: request.requestID,
      callID: request.callID,
    }
  }

  async function execute(request: OfficeActionRequest): Promise<OfficeActionResult> {
    if ((options.documentUrl() ?? "") !== binding.url) return refusal(request, "OFFICE_DOCUMENT_MISMATCH")
    if (request.deadline - now() < OFFICE_ACTION_MIN_START_MS) return refusal(request, "OFFICE_DEADLINE_TOO_SHORT")
    const executor = options.executors[request.action]
    if (!executor) return refusal(request, "OFFICE_WRONG_HOST")
    const outcome = await executor(request.args, { deadline: request.deadline, snapshots }).then(
      (value) => ({ value }),
      (error: unknown) => ({ error: errorCodeName(error) }),
    )
    if ("error" in outcome) return refusal(request, "OFFICE_API_ERROR", outcome.error)
    const value: Record<string, unknown> = plain(outcome.value) ? { ...outcome.value } : {}
    // Row 45 (32a): a failure never carries `data`; the sidecar refuses such a result.
    if (value.ok === false) delete value.data
    const result = {
      ...value,
      action: request.action,
      requestID: request.requestID,
      callID: request.callID,
    }
    if (checkActionResult(result, request) !== undefined) return refusal(request, "OFFICE_API_ERROR", "InvalidResult")
    return result as OfficeActionResult
  }

  async function answer(entry: Entry, result: OfficeActionResult) {
    const { request } = entry
    const response = await options.post(request.sessionID, request.requestID, result).catch(() => ({ status: 0 }))
    notify({ type: "result", request, result, status: response.status })
    const late = response.status === 410 || entry.cancelled
    if (late && result.ok && isWrite(request.action))
      notify({ type: "appliedAfterStop", request, target: result.location ?? requestTarget(request) })
  }

  async function run(entry: Entry) {
    // Rebound to another session while waiting: the request is no longer this pane's.
    if (entry.request.sessionID !== binding.sessionID) return
    // Cancelled after it was dequeued but before the executor started: it never runs.
    if (entry.cancelled) {
      notify({ type: "cancelled", request: entry.request, target: requestTarget(entry.request) })
      return
    }
    await answer(entry, await execute(entry.request))
  }

  // Dequeues synchronously, so the head counts as running (not waiting) at once.
  function kick() {
    if (state.running) return
    const entry = queue.shift()
    if (!entry) return
    state.running = entry
    state.drained = state.drained
      .then(() => run(entry))
      // run never rejects by design; a bug there must not stop the queue.
      .catch(() => undefined)
      .finally(() => {
        state.running = undefined
        kick()
      })
  }

  return {
    /** Binds the pane to `sessionID` and the document url read now; undefined unbinds. */
    bind(sessionID: string | undefined) {
      binding.sessionID = sessionID
      binding.url = options.documentUrl() ?? ""
      // Waiting requests of another session are dropped silently.
      queue.splice(0, queue.length, ...queue.filter((entry) => entry.request.sessionID === sessionID))
    },

    request(request: OfficeActionRequest) {
      if (!binding.sessionID || request.sessionID !== binding.sessionID) return
      // SEC-18 request side (F-6, F-46a-2): a malformed request never reaches an executor and is
      // not answered (its result could not be posted); the stream already drops such frames.
      if (!wellFormed(request)) return
      if (seen.has(request.requestID)) return
      remember(request.requestID)
      const entry = { request, cancelled: false }
      if (queue.length >= OFFICE_ACTION_QUEUE_MAX) {
        void answer(entry, refusal(request, "OFFICE_ACTION_BUSY"))
        return
      }
      queue.push(entry)
      kick()
    },

    cancel(cancel: OfficeActionCancel) {
      if (!binding.sessionID || cancel.sessionID !== binding.sessionID) return
      if (state.running?.request.requestID === cancel.requestID) {
        state.running.cancelled = true
        return
      }
      const index = queue.findIndex((entry) => entry.request.requestID === cancel.requestID)
      if (index >= 0) {
        const [entry] = queue.splice(index, 1)
        notify({ type: "cancelled", request: entry.request, target: requestTarget(entry.request) })
        return
      }
      // Cancelled before its request frame arrived: the request is never run.
      remember(cancel.requestID)
    },

    /** Resolves when every queued action has been answered (tests and shutdown). */
    async idle() {
      for (let chain = state.drained; ; chain = state.drained) {
        await chain
        if (chain === state.drained && !state.running) return
      }
    },
    busy: () => state.running !== undefined || queue.length > 0,
    snapshots,
  }
}

/** Read by views/controller.ts (row 45). */
export type ActionRunner = ReturnType<typeof createActionRunner>
