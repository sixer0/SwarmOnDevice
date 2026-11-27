// Stream reducer for GET /swarm/event (FS FR-38, FR-38a, FR-40, FR-42; REG §7.7 rev 3;
// D5a-D5d, D9 of C22). Evidence of the shapes: test/evidence/m0/14_s4_capture_thinker.txt
// and test/spikes/sp_s4.md.
//
// - D5a: text arrives as `message.part.delta` {sessionID, messageID, partID, field, delta}
//   with field "text", keyed by partID. The part type comes from `message.part.updated`
//   (`part.type`), the role from `message.updated` (`info.role`).
// - D5b: only `text` parts of `assistant` messages are rendered. Reasoning, step-*, tool
//   parts and the user's own echoed text part are never rendered. Type and role may
//   arrive after a delta; the delta is kept and rendered once both are known.
// - D5c: every other event type is ignored before any other work.
// - D5d: frames for a session id not yet known are buffered until `sessionKnown`, then
//   replayed if they match. Nothing is dropped because the id was not known yet.
// - D9: the effect `firstText` is emitted once per turn, when the rendered assistant
//   text first grows (the first assistant `text` delta), never on the user echo.
//
// - 1.3.5 row 36 (register §3.2): office.action.requested and office.action.cancelled
//   are consumed for the bound session only and handed to the action runner as effects
//   (`actions/runner.ts`). They are never buffered before `sessionKnown` and never replayed
//   (SEC-21): a request that arrives before the pane knows its session is dropped, and the
//   sidecar ends it by deadline. A malformed request frame is ignored.
//
// Frames are wire JSON and are narrowed at runtime; nothing here trusts their shape.
import { OFFICE_ACTION_IDS, OFFICE_PERF_MARK_FIRST_TEXT, OFFICE_REQUEST_ID_PATTERN, type OfficeActionId } from "../constants"

type PartEntry = { messageID: string; type?: string; text: string }
type MessageEntry = { role?: string; providerID?: string; modelID?: string; completed: boolean }

export type StreamState = {
  sessionID?: string
  buffer: unknown[]
  messages: Record<string, MessageEntry>
  parts: Record<string, PartEntry>
  status: "idle" | "busy" | "error"
  firstText: boolean
  // Rendered length when the current turn started (D9 baseline).
  baseline: number
}

// Register §3.2 office.action.requested, narrowed (`deadline` absolute epoch ms).
export type OfficeActionRequest = {
  sessionID: string
  requestID: string
  callID: string
  action: OfficeActionId
  args: Record<string, unknown>
  deadline: number
}

export type OfficeActionCancel = { sessionID: string; requestID: string; reason: "aborted" | "deadline" }

export type StreamEffect =
  | { type: "mark"; name: typeof OFFICE_PERF_MARK_FIRST_TEXT }
  | { type: "idle" }
  | { type: "error"; key: "office.error.generic" }
  | { type: "officeAction"; request: OfficeActionRequest }
  | { type: "officeActionCancelled"; cancel: OfficeActionCancel }

export type StreamEvent =
  | { type: "frame"; frame: unknown }
  // POST /swarm/session returned (or a restored session was selected).
  | { type: "sessionKnown"; sessionID: string }
  // Send clicked on the known session: busy, and a new firstText mark is due.
  | { type: "beginTurn" }

// Bounds memory if the create call never returns; far above one prompt's traffic.
const STREAM_BUFFER_LIMIT = 10_000

const CONSUMED = new Set([
  "message.updated",
  "message.part.updated",
  "message.part.delta",
  "session.idle",
  "session.error",
  "session.created",
])

// Register §3.2 event types. The i18n parity scan (`i18n/i18n.test.ts`, U-I18N-01) skips
// these two names, so they are spelled as literals.
const ACTION_REQUESTED = "office.action.requested"
const ACTION_CANCELLED = "office.action.cancelled"
const ACTION_FRAMES = new Set([ACTION_REQUESTED, ACTION_CANCELLED])
for (const type of ACTION_FRAMES) CONSUMED.add(type)

export function initialStream(): StreamState {
  return { buffer: [], messages: dict(), parts: dict(), status: "idle", firstText: true, baseline: 0 }
}

// Maps keyed by server ids (message and part ids) are null-prototype objects, so an id
// such as "__proto__" or "constructor" is an ordinary own key and never reads or
// writes Object.prototype (CP-M8 F-7). `put` copies; the state is never mutated.
function dict<T>(): Record<string, T> {
  return Object.create(null)
}

const put = <T>(entries: Record<string, T>, id: string, value: T) =>
  Object.assign(dict<T>(), entries, { [id]: value })

const own = <T>(entries: Record<string, T>, id: string) =>
  Object.prototype.hasOwnProperty.call(entries, id) ? entries[id] : undefined

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? Object.fromEntries(Object.entries(value)) : undefined

const text = (value: unknown) => (typeof value === "string" ? value : undefined)

// Frame type and session id, or undefined for a frame this reducer never consumes.
function header(frame: unknown) {
  const body = record(frame)
  const type = text(body?.type)
  if (!type || !CONSUMED.has(type)) return undefined
  const properties = record(body?.properties)
  const sessionID = text(properties?.sessionID)
  if (!properties || !sessionID) return undefined
  return { type, properties, sessionID }
}

const isActionId = (value: unknown): value is OfficeActionId =>
  typeof value === "string" && (OFFICE_ACTION_IDS as readonly string[]).includes(value)

// Register §2.2/§3.1 `OFFICE_REQUEST_ID_PATTERN` (constants.ts). A frame with any other id is
// dropped before it can run (F-6, F-46a-2): its result could never be posted, so a write would
// stand while reported failed.

// One office.action.* frame of the bound session as a runner effect, or none when malformed.
function actionEffect(frame: { type: string; properties: Record<string, unknown>; sessionID: string }): StreamEffect[] {
  const requestID = text(frame.properties.requestID)
  if (!requestID || !OFFICE_REQUEST_ID_PATTERN.test(requestID)) return []
  if (frame.type === ACTION_CANCELLED) {
    const reason = frame.properties.reason
    if (reason !== "aborted" && reason !== "deadline") return []
    return [{ type: "officeActionCancelled", cancel: { sessionID: frame.sessionID, requestID, reason } }]
  }
  const callID = text(frame.properties.callID)
  const action = frame.properties.action
  const args = record(frame.properties.args)
  const deadline = frame.properties.deadline
  if (!callID || !isActionId(action) || !args || typeof deadline !== "number" || !Number.isFinite(deadline)) return []
  return [{ type: "officeAction", request: { sessionID: frame.sessionID, requestID, callID, action, args, deadline } }]
}

const rendered = (state: StreamState, part: PartEntry) =>
  part.type === "text" && own(state.messages, part.messageID)?.role === "assistant"

function renderedLength(state: StreamState) {
  return Object.values(state.parts)
    .filter((part) => rendered(state, part))
    .reduce((sum, part) => sum + part.text.length, 0)
}

function apply(state: StreamState, frame: { type: string; properties: Record<string, unknown> }): StreamState {
  if (frame.type === "message.updated") {
    const info = record(frame.properties.info)
    const id = text(info?.id)
    if (!info || !id) return state
    const time = record(info.time)
    const previous = own(state.messages, id)
    return {
      ...state,
      messages: put(state.messages, id, {
        role: text(info.role) ?? previous?.role,
        providerID: text(info.providerID) ?? previous?.providerID,
        modelID: text(info.modelID) ?? previous?.modelID,
        completed: typeof time?.completed === "number" || previous?.completed === true,
      }),
    }
  }

  if (frame.type === "message.part.updated") {
    const part = record(frame.properties.part)
    const id = text(part?.id)
    const messageID = text(part?.messageID)
    if (!part || !id || !messageID) return state
    const previous = own(state.parts, id) ?? { messageID, text: "" }
    const full = text(part.text)
    // A full `text` snapshot only replaces the accumulated deltas when it extends them.
    const next = full !== undefined && full.length > previous.text.length && full.startsWith(previous.text) ? full : previous.text
    return {
      ...state,
      parts: put(state.parts, id, { messageID, type: text(part.type) ?? previous.type, text: next }),
    }
  }

  if (frame.type === "message.part.delta") {
    const id = text(frame.properties.partID)
    const messageID = text(frame.properties.messageID)
    const delta = text(frame.properties.delta)
    if (frame.properties.field !== "text" || !id || !messageID || delta === undefined) return state
    const previous = own(state.parts, id) ?? { messageID, text: "" }
    return { ...state, parts: put(state.parts, id, { ...previous, text: previous.text + delta }) }
  }

  if (frame.type === "session.idle") return { ...state, status: "idle" }
  if (frame.type === "session.error") return { ...state, status: aborted(frame) ? "idle" : "error" }
  // session.created: only used to match buffered frames (REG §7.7 rev 3).
  return state
}

/**
 * F-SG2-2 (live SP-S5): Stop aborts the turn and the sidecar reports that as `session.error` named MessageAbortedError.
 * That is the outcome the person asked for (FR-39: Stop keeps the text so far), not a failure, so no error banner.
 */
function aborted(frame: { properties: Record<string, unknown> }) {
  const error = frame.properties.error
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "MessageAbortedError"
}

function step(state: StreamState, frame: { type: string; properties: Record<string, unknown> }) {
  const next = apply(state, frame)
  const effects: StreamEffect[] = []
  if (frame.type === "session.idle") effects.push({ type: "idle" })
  if (frame.type === "session.error" && !aborted(frame)) effects.push({ type: "error", key: "office.error.generic" })
  if (next.firstText || renderedLength(next) <= next.baseline) return { state: next, effects }
  return {
    state: { ...next, firstText: true },
    effects: [{ type: "mark", name: OFFICE_PERF_MARK_FIRST_TEXT } as const, ...effects],
  }
}

export function reduceStream(state: StreamState, event: StreamEvent): { state: StreamState; effects: StreamEffect[] } {
  if (event.type === "beginTurn") {
    return { state: { ...state, status: "busy", firstText: false, baseline: renderedLength(state) }, effects: [] }
  }

  if (event.type === "sessionKnown") {
    const start: StreamState = { ...state, sessionID: event.sessionID, buffer: [] }
    return state.buffer
      .flatMap((raw) => {
        const frame = header(raw)
        return frame && frame.sessionID === event.sessionID && !ACTION_FRAMES.has(frame.type) ? [frame] : []
      })
      .reduce(
        (acc, frame) => {
          const result = step(acc.state, frame)
          return { state: result.state, effects: [...acc.effects, ...result.effects] }
        },
        { state: start, effects: [] as StreamEffect[] } as { state: StreamState; effects: StreamEffect[] },
      )
  }

  const frame = header(event.frame)
  if (!frame) return { state, effects: [] }
  if (!state.sessionID) {
    // SEC-21: Office action frames are live only; never buffered for a later replay.
    if (ACTION_FRAMES.has(frame.type)) return { state, effects: [] }
    const buffer = [...state.buffer, event.frame]
    return { state: { ...state, buffer: buffer.slice(-STREAM_BUFFER_LIMIT) }, effects: [] }
  }
  if (frame.sessionID !== state.sessionID) return { state, effects: [] }
  if (ACTION_FRAMES.has(frame.type)) return { state, effects: actionEffect(frame) }
  return step(state, frame)
}

export type Reply = {
  messageID: string
  text: string
  providerID?: string
  modelID?: string
  completed: boolean
  // 1.3.5 row 45 (F-132-5): the message has no `text` part at all (reasoning only, a tool
  // step). The thread never shows such a message as a bubble. BK-E (C25a): also a completed
  // message whose text parts are all blank; while it streams it keeps its bubble (AC-UI-4).
  noText?: boolean
}

/** BK-E (C25a): no answer = no text part, or a completed message whose text parts are all blank. */
export function silentReply(texts: readonly string[], completed: boolean) {
  return texts.length === 0 || (completed && texts.every((text) => text.trim() === ""))
}

// FR-40: one reply per assistant message, its `text` parts concatenated in arrival order.
export function replies(state: StreamState): Reply[] {
  return Object.entries(state.messages)
    .filter((entry) => entry[1].role === "assistant")
    .map((entry) => {
      const texts = Object.values(state.parts).filter((part) => part.messageID === entry[0] && part.type === "text")
      return {
        messageID: entry[0],
        text: texts.map((part) => part.text).join(""),
        providerID: entry[1].providerID,
        modelID: entry[1].modelID,
        completed: entry[1].completed,
        ...(silentReply(
          texts.map((part) => part.text),
          entry[1].completed,
        )
          ? { noText: true }
          : {}),
      }
    })
}
