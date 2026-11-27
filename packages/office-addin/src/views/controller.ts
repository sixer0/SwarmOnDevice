// Pane controller (plan M8-05). Holds the pane's reactive state and runs the effects of the
// connection machine (state/machine.ts, FS §8.2 T1-T17) and of the chat (api/conversation.ts).
// The views render from it; nothing here touches the DOM.
//
// Write-back (M8-07): Insert and Replace only open the preview slot (`preview`), which the App
// renders through views/preview.tsx. That block reads and writes through `writePort` below; no
// code path in this file calls a host write itself (FR-47).
//
// 1.3.5 row 45: the agent's Office actions. Stream effects `officeAction` / `officeActionCancelled`
// go to the action runner (actions/runner.ts), bound to the pane's session; its executors are the
// Office.js sources of actions/word.ts and actions/excel.ts for the pane host (`actions` dep).
// The runner's activity is kept per live turn and rendered by views/activity.tsx under it. Agent
// writes never open the preview slot (U1, AC-UI-3); in a read-only document they are refused
// before any executor runs (AC-UI-8). A turn that ends at `session.idle` without assistant text
// shows K18 and a Retry that resends the same instruction (F-132-5); a legacy session (1.3.4
// ruleset) shows K19 (AC-LEG-1).
import { batch, createSignal } from "solid-js"
import {
  OFFICE_ACTION_IDS,
  OFFICE_BODY_LIMIT_BYTES,
  OFFICE_CONTEXT_SELECTION,
  OFFICE_HOST_EXCEL,
  OFFICE_PAIR_POLL_MS,
  OFFICE_PERF_MARK_BUSY,
  OFFICE_PERF_MARK_SEND,
  OFFICE_SESSION_RULESET_LEGACY,
  OFFICE_WRITE_ACTION_IDS,
  type OfficeActionId,
  type OfficeActionResult,
} from "../constants"
import { officeExcelActions } from "../actions/excel"
import {
  createActionRunner,
  officeExecutors,
  type ActionExecutor,
  type ActionRunner,
  type OfficeActionSources,
  type RunnerActivity,
} from "../actions/runner"
import { wordActions, wordWriteActions } from "../actions/word"
import type { HistoryEntry, OfficeApi } from "../api/client"
import { createConversation } from "../api/conversation"
import { performanceMarker, type Marker } from "../api/marks"
import type { HostAdapter } from "../host/types"
import type { MessageKey, Params } from "../i18n"
import { initialState, reduce, type ConnectionEvent, type ConnectionState, type Effect } from "../state/machine"
import {
  bodyBytes,
  composePrompt,
  selectionTarget,
  sendBlocker,
  sessionTitle,
  writeText,
  type ContextScope,
  type OfficeHost,
  type OutlineRead,
} from "../state/prompt"
import { dropSession, lookupSession, recentChats, saveSession, type SessionSummary } from "../state/session"
import {
  acknowledgeDisclosure,
  deleteAllSessions,
  deleteToken,
  isDisclosureAcknowledged,
  readToken,
  writeToken,
  type PaneStore,
} from "../state/storage"
import { initialStream, replies, silentReply, type Reply, type StreamState } from "../state/stream"
import { officeSelect, type ActivityTarget, type RevertOutcome } from "./activity"

export type Timers = {
  setInterval: (fn: () => void, ms: number) => unknown
  clearInterval: (id: unknown) => void
  setTimeout: (fn: () => void, ms: number) => unknown
  clearTimeout: (id: unknown) => void
}

export const realTimers: Timers = {
  setInterval: (fn, ms) => globalThis.setInterval(fn, ms),
  clearInterval: (id) => globalThis.clearInterval(id as ReturnType<typeof setInterval>),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (id) => globalThis.clearTimeout(id as ReturnType<typeof setTimeout>),
}

type PaneDeps = {
  api: OfficeApi
  store: PaneStore
  // Built after Office.onReady for a Word or Excel host.
  adapter: (host: OfficeHost) => HostAdapter
  // Reads Office.context.document.url on every call (FR-33, never cached).
  documentUrl: () => string | null | undefined
  // `typeof Office !== "undefined"` (T2).
  officePresent: () => boolean
  now?: () => number
  timers?: Timers
  mark?: Marker
  // Clipboard write for Copy (FR-57); resolves false when refused.
  clipboard?: (text: string) => Promise<boolean>
  // Diagnostics hook. The pane has no allow-listed log route (REG §7.3), so the shell decides.
  onError?: (source: string, detail: unknown) => void
  // 1.3.5 FI-1 (register §7, §10.9): `office_read_outline` of the open document, run at Send
  // for the context part of every turn. Default: the Office.js executors of actions/.
  outline?: (host: OfficeHost) => Promise<OutlineRead>
  // 1.3.5 row 45: the executors of the agent's Office actions for the pane host. Default: the
  // Office.js sources of actions/word.ts and actions/excel.ts.
  actions?: (host: OfficeHost) => OfficeActionSources
  // 1.3.5 row 45 (AC-UI-2): a click on an activity line. Default: Office.js `officeSelect`.
  select?: (target: ActivityTarget) => unknown
}

function officeSources(host: OfficeHost): OfficeActionSources {
  return host === OFFICE_HOST_EXCEL
    ? { host: "Excel", excel: officeExcelActions() }
    : { host: "Word", read: wordActions(), write: wordWriteActions() }
}

// AC-LEG-1: a session created before 1.3.5 carries the frozen seven-rule ruleset.
function legacyRuleset(permission: unknown) {
  const legacy = OFFICE_SESSION_RULESET_LEGACY
  if (!Array.isArray(permission) || permission.length !== legacy.length) return false
  return legacy.every((rule, index) => {
    const other = permission[index] as Record<string, unknown> | null
    return (
      typeof other === "object" &&
      other !== null &&
      other.permission === rule.permission &&
      other.pattern === rule.pattern &&
      other.action === rule.action
    )
  })
}

const isWriteAction = (action: string) => (OFFICE_WRITE_ACTION_IDS as readonly string[]).includes(action)

// The Office.js outline read; a synchronous throw (no Office.js) becomes a refusal.
function officeOutline(host: OfficeHost): Promise<OutlineRead> {
  return Promise.resolve()
    .then(() => (host === OFFICE_HOST_EXCEL ? officeExcelActions() : wordActions()).readOutline({}))
    .catch(() => ({ ok: false, code: "OFFICE_API_ERROR" }))
}

export type Toast = { key: MessageKey; params?: Params; tone: "error" | "success" }

// Context tag of a sent user turn (FR-58). 1.3.5 (AC-FI1-2): `file` is K01, or K02 with the
// selection `target`. The other kinds are restored from turns sent before 1.3.5 (AC-CTX-4).
export type TurnTag =
  | { kind: "file"; target?: string }
  | { kind: "none" }
  | { kind: "chars"; scope: ContextScope; count: number }
  | { kind: "cells"; scope: ContextScope; address: string; rows: number; cols: number }
  | { kind: "scope"; scope: ContextScope }

export type TurnEnd = "stopped" | "interrupted"

// `idle`: session.idle arrived for this turn (F-132-5). `activity`: the runner's entries of the
// actions run during this turn (row 45).
type LiveTurn = {
  id: number
  text: string
  tag?: TurnTag
  replyStart: number
  end?: TurnEnd
  idle?: boolean
  activity: RunnerActivity[]
}

export type HistoryItem =
  | { kind: "user"; id: string; text: string; tag?: TurnTag }
  | { kind: "reply"; reply: Reply }
  // A restored turn whose assistant messages hold no text (F-132-5): K18, no Retry.
  | { kind: "empty"; id: string }
  // BK-E (C25b, U18 O-7): the restored turn's Office actions, read-only (no snapshotID, no Revert).
  | { kind: "activity"; id: string; entries: RunnerActivity[] }

// `empty`: K18; `turn` set = the Retry button resends that live turn's instruction.
export type ThreadItem =
  | { kind: "user"; key: string; text: string; tag?: TurnTag }
  | { kind: "reply"; key: string; reply: Reply; streaming: boolean; end?: TurnEnd }
  | { kind: "waiting"; key: string }
  | { kind: "end"; key: string; end: TurnEnd }
  | { kind: "activity"; key: string; entries: RunnerActivity[] }
  | { kind: "empty"; key: string; turn?: number }

export type PreviewRequest = { messageID: string; action: "insert" | "replace"; text: string }

// Register §8.4: the 1.3.5 tags `[Office context: Word document]` / `[Office context: Excel
// workbook]` and the legacy `[Office context: <Host> selection|whole]` (AC-CTX-4).
const CONTEXT_PREFIX = /^\[Office context: (\w+) (selection|whole|document|workbook)\]\n/
// The selection envelope of a 1.3.5 context part; its `n` closes it (register §8.2).
const SELECTION_ENVELOPE =
  /<swarm-office-data source="(word|excel)" kind="selection" n="([0-9a-f]{16})">\n([\s\S]*?)\n<\/swarm-office-data n="\2">/

// K02 target of a restored 1.3.5 turn, made as composePrompt made it.
function restoredTarget(context: string) {
  const match = SELECTION_ENVELOPE.exec(context)
  return match ? selectionTarget(match[1] as "word" | "excel", match[3]!) : undefined
}

const record = (value: unknown): Record<string, unknown> | undefined =>
  typeof value === "object" && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined

const isActionId = (value: unknown): value is OfficeActionId =>
  typeof value === "string" && (OFFICE_ACTION_IDS as readonly string[]).includes(value)

// BK-E (C25b, U18 O-7; register §2.5): a finished Office tool part of a restored message as a
// runner activity entry, so views/activity.tsx draws the same line a live turn drew. Built from
// `tool`, `state.status`, `state.input` and `metadata.ok/code` (tool/office.ts toOutput) only;
// the output text is never parsed. No `snapshotID` and no `data`, so no Revert and no details:
// the snapshot store is pane memory and is gone after a reload. The location comes from the
// input (`requestTarget`), so a click still selects it. Running or pending parts are skipped.
function restoredActivity(sessionID: string, part: unknown): RunnerActivity[] {
  const tool = record(part)
  const state = record(tool?.state)
  const callID = typeof tool?.callID === "string" ? tool.callID : undefined
  if (tool?.type !== "tool" || !isActionId(tool.tool) || !state || !callID) return []
  if (state.status !== "completed" && state.status !== "error") return []
  const action = tool.tool
  const args = record(state.input) ?? {}
  const metadata = record(state.metadata)
  const ok = state.status === "completed" && metadata?.ok === true
  const code = typeof metadata?.code === "string" ? metadata.code : undefined
  const request = { sessionID, requestID: callID, callID, action, args, deadline: 0 }
  const result = {
    ok,
    action,
    requestID: callID,
    callID,
    ...(ok ? {} : { code: (code ?? "OFFICE_API_ERROR") as OfficeActionResult["code"] }),
  }
  return [{ type: "result", request, result, status: 204 }]
}

// History (P5) to plain thread items: user turns show the instruction (the last text part) and
// a tag from the context part; assistant turns show their `text` parts only (FR-40, D5b). A
// legacy turn without a context part restores without a tag (AC-CTX-4). Row 45 (F-132-5):
// assistant messages without a text part (tool steps, reasoning only) are not shown; a user turn
// answered only by such messages gets the K18 notice instead of an empty bubble. BK-E: a message
// whose text parts are all blank counts as no text (C25a); the Office tool parts of a turn's
// answers are listed read-only under its user item (C25b), as the live turn showed them.
function historyItems(entries: HistoryEntry[]): HistoryItem[] {
  type Parsed = HistoryItem | { kind: "reply"; reply: Reply; activity: RunnerActivity[] }
  const items = entries.flatMap((entry): Parsed[] => {
    const texts = entry.parts.flatMap((part) => (part.type === "text" && !part.synthetic ? [part.text] : []))
    if (entry.info.role === "user") {
      const context = texts.length > 1 ? texts[0] : undefined
      const match = context ? CONTEXT_PREFIX.exec(context) : null
      const text = texts.at(-1) ?? ""
      if (!context) return [{ kind: "user", id: entry.info.id, text }]
      if (match && (match[2] === "document" || match[2] === "workbook")) {
        const target = restoredTarget(context)
        return [{ kind: "user", id: entry.info.id, text, tag: target ? { kind: "file", target } : { kind: "file" } }]
      }
      const scope = match?.[2] === "whole" ? "whole" : OFFICE_CONTEXT_SELECTION
      const tag: TurnTag =
        match && match[1] !== OFFICE_HOST_EXCEL
          ? { kind: "chars", scope, count: context.length - match[0].length }
          : { kind: "scope", scope }
      return [{ kind: "user", id: entry.info.id, text, tag }]
    }
    const info = entry.info
    return [
      {
        kind: "reply",
        reply: {
          messageID: info.id,
          text: texts.join(""),
          providerID: info.providerID,
          modelID: info.modelID,
          completed: true,
          ...(silentReply(texts, true) ? { noText: true } : {}),
        },
        activity: entry.parts.flatMap((part) => restoredActivity(info.sessionID, part)),
      },
    ]
  })
  const firstUser = items.findIndex((item) => item.kind === "user")
  const activityOf = (list: Parsed[]) => list.flatMap((item) => ("activity" in item ? item.activity : []))
  const log = (id: string, entries: RunnerActivity[]): HistoryItem[] =>
    entries.length > 0 ? [{ kind: "activity", id, entries }] : []
  return items.flatMap((item, index): HistoryItem[] => {
    if (item.kind !== "user") {
      if (item.kind !== "reply") return [item]
      const shown: HistoryItem[] = item.reply.noText ? [] : [{ kind: "reply", reply: item.reply }]
      // Answers before any user turn keep their own log in place.
      return firstUser < 0 || index < firstUser ? [...log(item.reply.messageID, activityOf([item])), ...shown] : shown
    }
    const next = items.findIndex((other, at) => at > index && other.kind === "user")
    const answers = items.slice(index + 1, next < 0 ? items.length : next)
    const silent = answers.length > 0 && answers.every((other) => other.kind === "reply" && other.reply.noText)
    const head = [item, ...log(item.id, activityOf(answers))]
    return silent ? [...head, { kind: "empty", id: item.id }] : head
  })
}

type StatusTone = "grey" | "red" | "amber" | "green"
export type Status = { tone: StatusTone; pulse: boolean; label?: MessageKey }

// Header status (FR-55). Mapping: T2 (Office.js missing) keeps `loading` but stops the pulse (mockup S2).
export function statusOf(state: ConnectionState): Status {
  if (state.name === "loading") return { tone: "grey", pulse: !state.officeJsMissing, label: "office.status.loading" }
  if (state.name === "unavailable") return { tone: "red", pulse: false, label: "office.status.unreachable" }
  if (state.name === "unpaired") return { tone: "grey", pulse: false, label: "office.status.notConnected" }
  if (state.name === "pairing") return { tone: "amber", pulse: false, label: "office.status.waiting" }
  if (state.name === "denied") return { tone: "red", pulse: false, label: "office.status.declined" }
  if (state.name === "connected") return { tone: "green", pulse: false, label: "office.status.connected" }
  return { tone: "grey", pulse: false }
}

// FR-25 on the typed text alone (M8-06): Send is disabled once the instruction by itself would
// make the body exceed 2 MiB. A UTF-8 character is at most 3 bytes per UTF-16 unit (JSON escapes
// of control characters can reach 6), so short drafts skip the encode on every keystroke.
/** @internal test seam */
export function draftTooLarge(draft: string) {
  if (draft.length * 6 + 64 <= OFFICE_BODY_LIMIT_BYTES) return false
  return bodyBytes({ parts: [{ type: "text", text: draft }] }) > OFFICE_BODY_LIMIT_BYTES
}

// Copy label time (design §4.2): "Copied" for 2 s.
const COPIED_MS = 2000


export function createPaneController(deps: PaneDeps) {
  const now = deps.now ?? (() => Date.now())
  const timers = deps.timers ?? realTimers
  const mark = deps.mark ?? performanceMarker()
  const report = (source: string, detail: unknown) => deps.onError?.(source, detail)

  const [conn, setConn] = createSignal<ConnectionState>(initialState(now()))
  const [readOnly, setReadOnly] = createSignal(false)
  const [toast, setToast] = createSignal<Toast>()
  const [announcement, setAnnouncement] = createSignal("")
  const [stream, setStream] = createSignal<StreamState>(initialStream())
  const [history, setHistory] = createSignal<HistoryItem[]>([])
  const [turns, setTurns] = createSignal<LiveTurn[]>([])
  const [sending, setSending] = createSignal(false)
  const [draft, setDraft] = createSignal("")
  const [acknowledged, setAcknowledged] = createSignal(isDisclosureAcknowledged(deps.store))
  const [title, setTitle] = createSignal<string>()
  const [recent, setRecent] = createSignal<SessionSummary[]>([])
  const [preview, setPreview] = createSignal<PreviewRequest>()
  // messageID of the reply whose Copy label reads "Copied" (FR-57); one at a time.
  const [copied, setCopied] = createSignal<string>()
  // M8-07 (FR-48): true while the one confirmed write runs; Insert, Replace, Write and Send are
  // disabled meanwhile, Copy is not.
  const [writing, setWriting] = createSignal(false)
  // AC-LEG-1: the open session was created with the 1.3.4 ruleset (no Office tools).
  const [legacy, setLegacy] = createSignal(false)

  const live = {
    adapter: undefined as HostAdapter | undefined,
    poll: undefined as unknown,
    toast: undefined as unknown,
    copy: undefined as unknown,
    runner: undefined as ActionRunner | undefined,
    sources: undefined as OfficeActionSources | undefined,
    bound: undefined as string | undefined,
  }
  const counter = { turn: 0 }
  const restored = { id: undefined as string | undefined }

  const conversation = createConversation({
    api: deps.api,
    mark,
    onChange: (state) => {
      setStream(state)
      bindRunner(state.sessionID)
    },
    onEffect: (effect) => {
      if (effect.type === "idle") {
        markIdle()
        announce("office.reply.done")
      }
      if (effect.type === "error") showToast({ key: effect.key, tone: "error" })
      if (effect.type === "officeAction") live.runner?.request(effect.request)
      if (effect.type === "officeActionCancelled") live.runner?.cancel(effect.cancel)
    },
    onClose: (close) => {
      // T16: one immediate reconnect; a second failure is `streamLost`.
      if (conn().name !== "connected") return
      if (close.status === 401) return dispatch({ type: "apiError", status: 401 })
      conversation.connect().then((ok) => {
        if (!ok) dispatch({ type: "streamLost" })
      })
    },
  })

  // ---------- agent actions (row 45) ----------

  // SEC-19: the runner answers only the session the pane shows, for the document open now.
  function bindRunner(sessionID: string | undefined) {
    if (!live.runner || live.bound === sessionID) return
    live.bound = sessionID
    live.runner.bind(sessionID)
  }

  // AC-UI-8: in a read-only document a write is refused before any executor runs.
  function guarded(executors: Partial<Record<OfficeActionId, ActionExecutor>>) {
    return Object.fromEntries(
      Object.entries(executors).map(([action, executor]): [string, ActionExecutor] => [
        action,
        isWriteAction(action)
          ? (args, context) =>
              readOnly()
                ? Promise.resolve({
                    ok: false,
                    code: "OFFICE_DOCUMENT_READ_ONLY",
                    message: "The document is read-only.",
                    verified: false,
                  })
                : executor!(args, context)
          : executor!,
      ]),
    ) as Partial<Record<OfficeActionId, ActionExecutor>>
  }

  function startRunner(host: OfficeHost) {
    const sources = (deps.actions ?? officeSources)(host)
    live.sources = sources
    live.bound = undefined
    live.runner = createActionRunner({
      executors: guarded(officeExecutors(sources)),
      post: (sessionID, requestID, result) => deps.api.postActionResult(sessionID, requestID, result),
      documentUrl: deps.documentUrl,
      now,
      onActivity: (entry) => {
        if (entry.type === "result" && entry.status !== 204) report("action", entry.status)
        addActivity(entry)
      },
    })
    bindRunner(stream().sessionID)
  }

  // The activity of an action belongs to the live turn running now (the last one).
  function addActivity(entry: RunnerActivity) {
    setTurns((list) =>
      list.map((turn, index) => (index === list.length - 1 ? { ...turn, activity: [...turn.activity, entry] } : turn)),
    )
  }

  function markIdle() {
    setTurns((list) => list.map((turn, index) => (index === list.length - 1 ? { ...turn, idle: true } : turn)))
  }

  // ---------- small helpers ----------

  const translateLater = { t: undefined as ((key: MessageKey, params?: Params) => string) | undefined }

  function announce(key: MessageKey, params?: Params) {
    const text = translateLater.t ? translateLater.t(key, params) : ""
    setAnnouncement("")
    setAnnouncement(text)
  }

  function showToast(next: Toast) {
    if (live.toast !== undefined) timers.clearTimeout(live.toast)
    live.toast = undefined
    setToast(next)
    // Errors stay until dismissed; success leaves after 4 s (design §7 S14).
    if (next.tone === "success") live.toast = timers.setTimeout(() => setToast(undefined), 4000)
  }

  function stopPolling() {
    if (live.poll !== undefined) timers.clearInterval(live.poll)
    live.poll = undefined
  }

  const lastTurn = () => turns().at(-1)
  const busy = () => sending() || (stream().status === "busy" && lastTurn()?.end === undefined)

  function endLastTurn(end: TurnEnd) {
    setTurns((list) => list.map((turn, index) => (index === list.length - 1 && !turn.end ? { ...turn, end } : turn)))
  }

  function clearChat() {
    batch(() => {
      conversation.select(undefined)
      setHistory([])
      setTurns([])
      setTitle(undefined)
      setPreview(undefined)
      setSending(false)
      setLegacy(false)
    })
    restored.id = undefined
  }

  // ---------- connection machine ----------

  function dispatch(event: ConnectionEvent) {
    const before = conn().name
    const step = reduce(conn(), event, now())
    setConn(step.state)
    const label = statusOf(step.state).label
    if (step.state.name !== before && label) announce(label)
    step.effects.forEach(run)
  }

  function run(effect: Effect) {
    if (effect.type === "startOfficeTimer") return
    if (effect.type === "checkHealth") {
      deps.api.health().then((health) => dispatch({ type: "health", ready: health.ready, token: !!readToken(deps.store) }))
      return
    }
    if (effect.type === "verifyToken") {
      deps.api.pairVerify().then((result) => dispatch({ type: "verify", status: result.status }))
      return
    }
    if (effect.type === "pairRequest") {
      deps.api
        .pairRequest(effect.host)
        .then((result) =>
          dispatch({ type: "pairResponse", status: result.status, requestId: result.requestId, code: result.code }),
        )
      return
    }
    if (effect.type === "startPolling") {
      stopPolling()
      const requestId = effect.requestId
      live.poll = timers.setInterval(() => {
        deps.api.pairStatus(requestId).then((result) => {
          if (result.state) dispatch({ type: "pairStatus", state: result.state, token: result.token })
        })
      }, effect.ms || OFFICE_PAIR_POLL_MS)
      return
    }
    if (effect.type === "stopPolling") return stopPolling()
    if (effect.type === "storeToken") {
      writeToken(deps.store, effect.token)
      return
    }
    if (effect.type === "deleteToken") return deleteToken(deps.store)
    if (effect.type === "deleteAllSessions") {
      deleteAllSessions(deps.store)
      clearChat()
      return
    }
    if (effect.type === "dropCurrentSession") {
      dropSession({ ...deps.store, documentUrl: deps.documentUrl })
      clearChat()
      return
    }
    if (effect.type === "restoreChat") {
      restoreChat()
      return
    }
    if (effect.type === "markInterrupted") {
      if (busy()) endLastTurn("interrupted")
      setSending(false)
      return
    }
    if (effect.type === "toast") showToast({ key: effect.key, tone: "error" })
  }

  // ---------- chats (FR-33..FR-35) ----------

  async function loadRecent() {
    const host = conn().host
    if (!host) return
    const result = await deps.api.listSessions()
    if (!result.ok) return report("listSessions", result)
    setRecent(recentChats(result.data, host))
  }

  async function open(sessionID: string, stored: boolean) {
    const session = await deps.api.getSession(sessionID)
    if (!session.ok) {
      dispatch({ type: "apiError", status: session.status, code: session.code, storedSession: stored })
      return false
    }
    const messages = await deps.api.messages(sessionID)
    if (!messages.ok) {
      dispatch({ type: "apiError", status: messages.status, code: messages.code, storedSession: stored })
      return false
    }
    batch(() => {
      clearChat()
      conversation.select(sessionID)
      setHistory(historyItems(messages.data))
      setTitle(session.data.title)
      setLegacy(legacyRuleset((session.data as { permission?: unknown }).permission))
    })
    restored.id = stored ? sessionID : undefined
    return true
  }

  async function restoreChat() {
    loadRecent()
    const sessionID = await lookupSession({ ...deps.store, documentUrl: deps.documentUrl })
    if (!sessionID) return
    await open(sessionID, true)
  }

  // Send and Retry: one user turn with `instruction`. `fromDraft`: the text came from the
  // prompt field, which is cleared now and given back when the send fails.
  async function submit(instruction: string, fromDraft: boolean) {
    const host = conn().host
    const adapter = live.adapter
    if (!host || !adapter || conn().name !== "connected" || busy() || writing()) return
    if (sendBlocker({ instruction, acknowledged: acknowledged(), body: { parts: [] } }) !== undefined) return
    // FR-25 / design §5.3: above 2 MiB the toast shows and nothing is sent.
    if (draftTooLarge(instruction)) return showToast({ key: "office.error.tooLarge", tone: "error" })
    mark(OFFICE_PERF_MARK_SEND)
    const id = ++counter.turn
    batch(() => {
      setTurns((list) => [...list, { id, text: instruction, replyStart: replies(stream()).length, activity: [] }])
      setSending(true)
      if (fromDraft) setDraft("")
      setPreview(undefined)
    })
    mark(OFFICE_PERF_MARK_BUSY)

    const fail = (toastKey?: MessageKey) => {
      batch(() => {
        setTurns((list) => list.filter((turn) => turn.id !== id))
        setSending(false)
        if (fromDraft) setDraft(instruction)
      })
      if (toastKey) showToast({ key: toastKey, tone: "error" })
    }

    // FI-1 (register §7, §10.9): the selection is a reference; the outline is always sent.
    const read = await adapter.read(OFFICE_CONTEXT_SELECTION)
    if (!read.ok) {
      report("read", read.detail)
      return fail(read.code)
    }
    const outline = await (deps.outline ?? officeOutline)(host)
    if (!outline.ok) report("outline", outline.code)
    const selection =
      read.host === "Excel"
        ? { host: read.host, address: read.address, values: read.values }
        : { host: read.host, text: read.text }
    const prompt = composePrompt({ host, outline, selection, instruction })
    const blocker = sendBlocker({ instruction, acknowledged: acknowledged(), body: prompt.body })
    if (blocker === "office.error.tooLarge") return fail(blocker)
    if (blocker) return fail()
    const tag: TurnTag = prompt.tag
    setTurns((list) => list.map((turn) => (turn.id === id ? { ...turn, tag } : turn)))

    const result = await conversation.send({ title: sessionTitle(instruction), host, parts: prompt.body.parts })
    setSending(false)
    if (!result.ok) {
      fail()
      dispatch({
        type: "apiError",
        status: result.status,
        code: result.code,
        storedSession: result.stage === "prompt" && restored.id !== undefined,
      })
      return
    }
    if (result.created) {
      setTitle(sessionTitle(instruction))
      await saveSession({ ...deps.store, documentUrl: deps.documentUrl }, result.sessionID)
      loadRecent()
    }
  }

  // ---------- public actions ----------

  return {
    conn,
    readOnly,
    toast,
    announcement,
    stream,
    history,
    turns,
    busy,
    draft,
    setDraft,
    acknowledged,
    title,
    recent,
    preview,
    sending,
    copied,
    writing,
    legacy,

    // M8-07 write port, used only by views/preview.tsx: the adapter for the user-initiated
    // preview read and the confirmed write, a single-write guard (FR-48) and the pane feedback.
    writePort: {
      adapter: () => live.adapter,
      // false when a write already runs, a reply streams or the document is read-only.
      begin() {
        if (writing() || busy() || readOnly()) return false
        setWriting(true)
        return true
      },
      end: () => setWriting(false),
      toast: (next: Toast) => showToast(next),
      announce: (key: MessageKey, params?: Params) => announce(key, params),
      report: (source: string, detail: unknown) => report(source, detail),
    },

    // The shell passes the active translator so announcements are already localised.
    useTranslate(t: (key: MessageKey, params?: Params) => string) {
      translateLater.t = t
    },

    // T1: page loaded; the shell starts the 1 s clock for T2 and the T13 clock half.
    start() {
      dispatch({ type: "load" })
      const clock = timers.setInterval(() => dispatch({ type: "tick", officePresent: deps.officePresent() }), 1000)
      return () => {
        timers.clearInterval(clock)
        stopPolling()
        conversation.close()
      }
    },

    // Office.onReady (T3). `readOnly` from Office.context.document.mode (FR-60, H-UI-2).
    officeReady(info: { host: string; readOnly: boolean }) {
      const known = info.host === "Word" || info.host === "Excel"
      const adapter = known ? deps.adapter(info.host as OfficeHost) : undefined
      live.adapter = adapter
      setReadOnly(info.readOnly)
      if (adapter) startRunner(info.host as OfficeHost)
      dispatch({ type: "officeReady", host: info.host, supported: adapter?.supported() === true })
    },

    retry: () => dispatch({ type: "retry" }),
    connect: () => dispatch({ type: "connect" }),
    dismissToast: () => setToast(undefined),

    acknowledge() {
      acknowledgeDisclosure(deps.store)
      setAcknowledged(true)
    },

    tooLarge: () => draftTooLarge(draft()),

    canSend: () =>
      conn().name === "connected" &&
      acknowledged() &&
      draft().trim() !== "" &&
      !busy() &&
      !writing() &&
      !draftTooLarge(draft()),

    // FR-34
    newChat() {
      if (busy()) return
      dropSession({ ...deps.store, documentUrl: deps.documentUrl })
      clearChat()
    },

    // FR-35: picking a recent chat behaves like FR-33 and becomes this document's chat.
    async pick(sessionID: string) {
      if (busy()) return
      const ok = await open(sessionID, false)
      if (ok) await saveSession({ ...deps.store, documentUrl: deps.documentUrl }, sessionID)
    },

    // Send (FR-23..FR-27, FR-38, AC-15): the user turn and the waiting text appear in the same
    // tick as the click; the context read runs after, at the user's action (FR-01).
    send: () => submit(draft(), true),

    // F-132-5 (AC-F1325-1): Retry on the K18 notice resends that turn's instruction as a new
    // turn; the context is read again at this click (FR-01). The draft is left alone.
    retryTurn(turnID: number) {
      const turn = turns().find((item) => item.id === turnID)
      if (!turn) return Promise.resolve()
      return submit(turn.text, false)
    },

    // AC-UI-2: a click on an activity line selects that location in the document.
    selectTarget: (target: ActivityTarget) => (deps.select ?? officeSelect)(target),

    // K15 Revert of an agent Excel write (register §2.5): one write at a time (FR-48), never in a
    // read-only document, never while the agent's actions run.
    async revert(snapshotID: string): Promise<RevertOutcome> {
      const sources = live.sources
      const runner = live.runner
      if (!sources || sources.host !== "Excel" || !runner) return { ok: false, code: "OFFICE_WRONG_HOST" }
      if (readOnly()) return { ok: false, code: "OFFICE_DOCUMENT_READ_ONLY" }
      if (runner.busy() || writing() || busy()) return { ok: false, code: "OFFICE_ACTION_BUSY" }
      setWriting(true)
      try {
        const outcome = await sources.excel.revert(snapshotID, runner.snapshots)
        return { ok: outcome.ok, ...(outcome.code ? { code: outcome.code } : {}) }
      } catch (error) {
        report("revert", error)
        return { ok: false, code: "OFFICE_API_ERROR" }
      } finally {
        setWriting(false)
      }
    },

    // FR-39: Stop keeps the text so far.
    async stop() {
      if (!busy()) return
      endLastTurn("stopped")
      setSending(false)
      const result = await conversation.abort()
      if (!result.ok) dispatch({ type: "apiError", status: result.status, code: result.code })
    },

    // FR-57: clipboard only, never the document. The label reads "Copied" for 2 s on the
    // injected timers (design §4.2).
    // M8-02b: Copy takes the same trimmed text as Insert/Replace (writeText).
    async copy(reply: { messageID: string; text: string }) {
      const text = writeText(reply.text)
      if (text === "") return false
      const ok = deps.clipboard ? await deps.clipboard(text) : false
      if (!ok) {
        report("copy", "clipboard refused")
        return false
      }
      if (live.copy !== undefined) timers.clearTimeout(live.copy)
      setCopied(reply.messageID)
      live.copy = timers.setTimeout(() => {
        live.copy = undefined
        setCopied(undefined)
      }, COPIED_MS)
      return true
    },

    // Records which reply and action asked for a preview; one at a time (FR-63). The preview block
    // (views/preview.tsx) makes the read. No write here.
    openPreview(request: PreviewRequest) {
      if (busy() || readOnly() || writing()) return
      setPreview(request)
    },
    closePreview: () => setPreview(undefined),

    // Thread = restored history, then the live turns with their replies (FR-38, FR-40, FR-64).
    // Row 45: each live turn shows its activity log under the instruction; assistant messages
    // without a text part (tool steps, reasoning only) are never shown as bubbles; a turn that reached
    // `session.idle` with no text shows K18, with Retry on the last turn (F-132-5).
    thread(): ThreadItem[] {
      const past: ThreadItem[] = history().map((item): ThreadItem => {
        if (item.kind === "user") return { kind: "user", key: `h-${item.id}`, text: item.text, tag: item.tag }
        if (item.kind === "empty") return { kind: "empty", key: `he-${item.id}` }
        if (item.kind === "activity") return { kind: "activity", key: `ha-${item.id}`, entries: item.entries }
        return { kind: "reply", key: `h-${item.reply.messageID}`, reply: item.reply, streaming: false }
      })
      const seen = new Set(history().flatMap((item) => (item.kind === "reply" ? [item.reply.messageID] : [])))
      const all = replies(stream()).filter((reply) => !seen.has(reply.messageID))
      const list = turns()
      const working = busy()
      const present = list.flatMap((turn, index): ThreadItem[] => {
        const last = index === list.length - 1
        const mine = all
          .slice(turn.replyStart, list[index + 1]?.replyStart ?? all.length)
          .filter((reply) => !reply.noText)
        const user: ThreadItem = { kind: "user", key: `t-${turn.id}`, text: turn.text, tag: turn.tag }
        const head: ThreadItem[] =
          turn.activity.length > 0 ? [user, { kind: "activity", key: `a-${turn.id}`, entries: turn.activity }] : [user]
        const items = mine.map(
          (reply, at): ThreadItem => ({
            kind: "reply",
            key: `r-${reply.messageID}`,
            reply,
            streaming: last && working && at === mine.length - 1,
            end: at === mine.length - 1 ? turn.end : undefined,
          }),
        )
        // FR-64: "Thinking" with the caret until the first assistant text of this turn.
        const texted = mine.some((reply) => reply.text !== "")
        if (last && working && !texted) return [...head, { kind: "waiting", key: `w-${turn.id}` }]
        if (turn.end && mine.length === 0) return [...head, { kind: "end", key: `e-${turn.id}`, end: turn.end }]
        if (turn.idle && mine.length === 0)
          return [...head, { kind: "empty", key: `x-${turn.id}`, ...(last && !working ? { turn: turn.id } : {}) }]
        return [...head, ...items]
      })
      return [...past, ...present]
    },
  }
}

export type PaneController = ReturnType<typeof createPaneController>
