// 1.3.7 row 109 (spec SB2 2.5, B8): mission facts for the turn-facts block of a root session.
//
// Every person message in a root session gets one `Open decision requests` line when a mission linked to the session
// (or to one of its child sessions) has open decision requests, so the agent can link a free-text chat answer to the
// request (`studio_mission_answer_decision {via: "chat", ...}`) or withdraw / supersede it. The line carries mission and
// request ids only, never agent- or person-written text, so the facts carry nothing injectable. One Studio list call
// per person message, bounded by STUDIO_FACTS_TIMEOUT_MS; any failure gives no line (reconciliation 2.x: "every root
// turn makes one Studio list call, 1.5 s timeout, no line on failure"). Row 110 adds the rev-ask half to this module.
import { isDeepStrictEqual } from "node:util"
import { Config } from "@/config/config"
import { MCP } from "@/mcp"
import { McpCatalog } from "@/mcp/catalog"
import { DatumStudioMcp } from "@/mcp/datum-studio"
import { SessionV1 } from "@opencode-ai/core/v1/session"
import { PersonPart } from "./person-part"
import { Effect } from "effect"

/** @internal test seam */
export const STUDIO_FACTS_TIMEOUT_MS = 1_500

/** The list's `sessions` filter takes at most 50 refs (DS schemas.ts studio_mission_list). */
const MAX_FACT_SESSIONS = 50
/** Missions read per turn (`take`). */
/** @internal test seam */
export const MAX_FACT_MISSIONS = 20
/** Request ids named per mission; the rest are counted. */
const MAX_FACT_REQUESTS_PER_MISSION = 8
/** Upper bound of the whole line, instruction included. */
/** @internal test seam */
export const MAX_FACT_LINE_CHARS = 1_200

/** Mission statuses that can hold an open request the person may still answer. */
const FACT_MISSION_STATUSES = ["draft", "approved", "running", "paused"] as const

/** Same shape as DS MISSION_ID_PATTERN (schemas.ts:11); anything else is dropped, never written into the facts. */
const MISSION_ID_RE = /^\d{4}-\d{2}-\d{2}[_-][a-z0-9][a-z0-9_-]{0,80}$/
/** A decision request id (`D-<n>`). */
const REQUEST_ID_RE = /^D-[1-9]\d{0,5}$/

/** @internal test seam */
export const OPEN_DECISIONS_INSTRUCTION =
  `If the person's newest message answers one, record it: studio_mission_answer_decision {via: "chat", quote: "<their exact words>"}; ` +
  `if it changes the question, withdraw it or open a new request with supersedes.`

/** @internal test seam */
export type StudioCallResult =
  /** the tool answered `ok: true`; `data` is its structured content */
  | { ok: true; data: Record<string, unknown> }
  /**
   * unchecked: no trusted built-in Studio (missing, redefined by a config, not connected);
   * refused: the host answered `ok: false` with `code`; timeout; failed: the call threw; malformed: no structured content.
   */
  | { ok: false; reason: "unchecked" | "refused" | "timeout" | "failed" | "malformed"; code?: string }

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

/** Maps an MCP `callTool` result (DS host: structuredContent `{ok, ...data}` or `{ok: false, code}`). */
export function resultOf(result: unknown): StudioCallResult {
  if (!isRecord(result) || !isRecord(result.structuredContent)) return { ok: false, reason: "malformed" }
  const content = result.structuredContent
  if (result.isError === true || content.ok === false)
    return typeof content.code === "string"
      ? { ok: false, reason: "refused", code: content.code }
      : { ok: false, reason: "malformed" }
  if (content.ok !== true) return { ok: false, reason: "malformed" }
  return { ok: true, data: content }
}

/**
 * Server-internal read through the built-in datum-studio client, same identity check as project.ts studioDecision
 * (:270-300): the entry in effect must equal the built-in entry (a project config that redefines `datum-studio` is
 * never called), the server must be connected, and the whole read (waiting for MCP state included) ends within
 * `timeoutMs`. It does not pass agent permissions or the tool registry and no agent sees the call. Never fails.
 */
export function studioCall(
  name: string,
  args: Record<string, unknown>,
  meta?: Record<string, unknown>,
  timeoutMs: number = STUDIO_FACTS_TIMEOUT_MS,
): Effect.Effect<StudioCallResult, never, MCP.Service | Config.Service> {
  const read = Effect.gen(function* () {
    const mcp = yield* MCP.Service
    const config = yield* Config.Service
    const builtin = DatumStudioMcp.builtin(DatumStudioMcp.current())[DatumStudioMcp.DATUM_STUDIO_MCP]
    const effective = (yield* config.get()).mcp?.[DatumStudioMcp.DATUM_STUDIO_MCP]
    if (!builtin || !isRecord(effective)) return { ok: false, reason: "unchecked" } as const
    if (!isDeepStrictEqual(McpCatalog.serverIdentity(effective), McpCatalog.serverIdentity(builtin)))
      return { ok: false, reason: "unchecked" } as const
    if ((yield* mcp.status())[DatumStudioMcp.DATUM_STUDIO_MCP]?.status !== "connected")
      return { ok: false, reason: "unchecked" } as const
    const client = (yield* mcp.clients())[DatumStudioMcp.DATUM_STUDIO_MCP]
    if (!client) return { ok: false, reason: "unchecked" } as const
    const result = yield* Effect.tryPromise((signal) =>
      client.callTool({ name, arguments: args, ...(meta ? { _meta: meta } : {}) }, undefined, {
        signal,
        timeout: timeoutMs,
      }),
    )
    return resultOf(result)
  })
  return read.pipe(
    Effect.timeoutOption(timeoutMs),
    Effect.map((found): StudioCallResult => (found._tag === "Some" ? found.value : { ok: false, reason: "timeout" })),
    Effect.catchCause(() => Effect.succeed<StudioCallResult>({ ok: false, reason: "failed" })),
  )
}

/** One mission of the list as this module reads it. */
interface FactMission {
  id: string
  status: string
  openRequests: string[]
}

/**
 * The turn-facts line for missions with open requests, or `undefined` when none has one. Ids only; an id of any other
 * shape is dropped. Bounded: MAX_FACT_REQUESTS_PER_MISSION ids per mission and MAX_FACT_LINE_CHARS for the line.
 */
/** @internal test seam */
export function openDecisionsLine(items: ReadonlyArray<FactMission>): string | undefined {
  const statuses: readonly string[] = FACT_MISSION_STATUSES
  const parts: string[] = []
  const seen = new Set<string>()
  for (const item of items) {
    if (!MISSION_ID_RE.test(item.id) || !statuses.includes(item.status) || seen.has(item.id)) continue
    const ids = [...new Set(item.openRequests.filter((id) => REQUEST_ID_RE.test(id)))]
    if (ids.length === 0) continue
    seen.add(item.id)
    const named = ids.slice(0, MAX_FACT_REQUESTS_PER_MISSION).join(", ")
    const more = ids.length - MAX_FACT_REQUESTS_PER_MISSION
    parts.push(more > 0 ? `${item.id} ${named} (+${more} more)` : `${item.id} ${named}`)
  }
  if (parts.length === 0) return undefined
  const head = "Open decision requests: "
  const tail = `. ${OPEN_DECISIONS_INSTRUCTION}`
  const kept: string[] = []
  for (const [index, part] of parts.entries()) {
    const left = parts.length - index - 1
    const suffix = left > 0 ? `; (+${left} more missions)` : ""
    if (head.length + [...kept, part].join("; ").length + suffix.length + tail.length > MAX_FACT_LINE_CHARS) {
      // The first mission always fits (ids are short); past it, count the rest instead of writing them.
      return `${head}${kept.join("; ")}; (+${parts.length - kept.length} more missions)${tail}`
    }
    kept.push(part)
  }
  return `${head}${kept.join("; ")}${tail}`
}

/** Reads `studio_mission_list` items into FactMission, dropping any item of another shape. */
function factMissionsOf(data: Record<string, unknown>): FactMission[] {
  if (!Array.isArray(data.items)) return []
  return data.items.flatMap((item) =>
    isRecord(item) &&
    typeof item.id === "string" &&
    typeof item.status === "string" &&
    Array.isArray(item.openRequests) &&
    item.openRequests.every((id) => typeof id === "string")
      ? [{ id: item.id, status: item.status, openRequests: item.openRequests as string[] }]
      : [],
  )
}

/**
 * The open-requests fact of a root session: one `studio_mission_list` call over the root and its child sessions.
 * `call` is studioCall with its services provided (a stub in tests). Failure, timeout or no open request: undefined.
 */
export function openDecisionsFact(input: {
  rootID: string
  childIDs: readonly string[]
  call: (name: string, args: Record<string, unknown>) => Effect.Effect<StudioCallResult>
}): Effect.Effect<string | undefined> {
  return Effect.gen(function* () {
    const sessions = [...new Set([input.rootID, ...input.childIDs])].slice(0, MAX_FACT_SESSIONS)
    const result = yield* input.call("studio_mission_list", {
      sessions,
      status: [...FACT_MISSION_STATUSES],
      take: MAX_FACT_MISSIONS,
    })
    if (!result.ok) {
      yield* Effect.logDebug("open decision requests not read", { reason: result.reason, code: result.code })
      return undefined
    }
    return openDecisionsLine(factMissionsOf(result.data))
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// 1.3.7 row 110 (spec SB2 4.1, B10): the person asks for Rev B / Rev C in chat.
//
// On the newest person message of a root session (non-synthetic text only: turn facts, file reads, auto-continue,
// compaction replays and the app's answer prompt never count, SEC 3.8), `revAskOf` looks for an explicit ask. When one
// is found the host files ONE issue-letter request through the DS shorthand `request.docRevIssue {letter}` (DS resolves
// the document and builds question and options from a fixed template; a second ask reuses the open request). The
// request is only a proposal: the person still answers it on the card, and the letter writer stays person-only. The
// turn-facts line reports the outcome with ids, letters and codes only, never text written by the agent or the person.

/** The host call that files the issue-letter request (SB2 4.1 step 3). */
/** @internal test seam */
export const REV_ASK_TIMEOUT_MS = 3_000

// A letter B-Z after rev / rev. / revisi / revision / huruf (terbit) / issue letter, not part of a revision label (Rev A.104).
export const REV_LETTER_RE =
  /(?:^|[^\p{L}\p{N}])(?:rev(?:isi|ision)?\.?|huruf(?:\s+terbit)?|issue\s+letter)\s*([B-Z])(?![\p{L}\p{N}]|\.\d)/iu
// A verb asking for a change, in the same sentence.
const REV_VERB_RE =
  /(?:^|[^\p{L}])(naik(?:kan)?|terbitkan|ubah|ganti|jadikan|pindah(?:kan)?|lanjut(?:kan)?|issue|raise|bump|move|make|go|upgrade|switch)(?![\p{L}])/iu
/**
 * Row 110 addition (R-B10-1, false positives): a sentence that says NOT to change the letter is no ask. Plain "tidak"
 * is left out on purpose: "bisa tidak naikkan ke Rev B?" is a polite Indonesian ask.
 */
const REV_NEGATION_RE =
  /(?:^|[^\p{L}])(?:jangan|jgn|(?:tidak|tak|gak|ga|nggak|ngga)\s+(?:usah|perlu)|don'?t|do\s+not|never|not)(?![\p{L}])/iu

/** Sentence ends: `!`, `?`, a line break, or a `.` that is neither before a digit (Rev A.104) nor right after "rev". */
const SENTENCE_SPLIT_RE = /[!?\n]|(?<!(?:^|[^\p{L}\p{N}])rev)\.(?!\d)/iu

/**
 * The letter the person asks for, or null. Quoted lines (`>`), fenced code blocks and inline code are dropped first;
 * the first sentence with both a letter match and a verb match (and no negation) gives the letter, upper case.
 */
export function revAskOf(text: string): { letter: string } | null {
  const kept = text
    // A fence to its closing fence, or to the end when it is never closed.
    .replace(/(^|\n)[ \t]*(```|~~~)[\s\S]*?(\n[ \t]*\2[^\n]*(?=\n|$)|$)/g, "$1")
    .split("\n")
    .filter((line) => !/^\s*>/.test(line))
    .join("\n")
    .replace(/`[^`\n]*`/g, " ")
  for (const sentence of kept.split(SENTENCE_SPLIT_RE)) {
    const letter = REV_LETTER_RE.exec(sentence)?.[1]
    if (!letter || !REV_VERB_RE.test(sentence) || REV_NEGATION_RE.test(sentence)) continue
    return { letter: letter.toUpperCase() }
  }
  return null
}

/** The person's own words in a user message: non-synthetic, non-ignored text parts; replays and app prompts excluded. */
export function personTextOf(message: SessionV1.WithParts | undefined): string | undefined {
  if (!message || message.info.role !== "user") return undefined
  const own = message.parts.filter(
    (part): part is SessionV1.TextPart =>
      // 1.3.8 row 86a (SEC 5.2): the proof's predicate without the typed mark (late answers, command templates and
      // app-made parts are not the person's words).
      PersonPart.personPart(part, { requireTyped: false }) &&
      // A compaction replay of an older message (SEC R-07, T-12) is not a new ask.
      !(part.metadata !== undefined && McpCatalog.CHAT_QUOTE_REPLAY_OF in part.metadata),
  )
  const text = own.map((part) => part.text).join("\n")
  if (text.trim() === "") return undefined
  if (McpCatalog.MC_ANSWER_PROMPT_PREFIXES.some((prefix) => text.trimStart().startsWith(prefix))) return undefined
  return text
}

const LETTER_RE = /^[A-Z]$/
const DOC_ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const CODE_RE = /^[A-Z][A-Z0-9_]{1,63}$/
/** Ids named in a rev-ask line; the rest are counted. */
const MAX_REV_IDS = 8

const idList = (ids: readonly string[]) =>
  ids.length > MAX_REV_IDS
    ? `${ids.slice(0, MAX_REV_IDS).join(", ")} (+${ids.length - MAX_REV_IDS} more)`
    : ids.join(", ")

const fileCall = (letter: string, document?: boolean) =>
  `studio_mission_request_decision with request.docRevIssue {letter: "${letter}"${document ? ", document" : ""}}`

const reopenCall = (letter: string) =>
  `studio_mission_set_status {to: "draft", extend: {kind: "revise", reason, targetRev: "${letter}"}, quote: "<their exact words>"}`

/** What the rev ask came to, as the turn-facts line reads it. */
/** @internal test seam */
export type RevAskOutcome =
  | { kind: "no-mission"; letter: string }
  | { kind: "several"; letter: string; missions: string[]; done: boolean }
  | { kind: "reply"; letter: string; mission: string; result: StudioCallResult }

/** The turn-facts line of a rev ask (SB2 4.1 step 4): ids, letters and codes only. */
/** @internal test seam */
export function revAskLine(outcome: RevAskOutcome): string | undefined {
  const L = outcome.letter
  if (!LETTER_RE.test(L)) return undefined
  const head = `Revision letter ${L} asked: `
  if (outcome.kind === "no-mission")
    return `${head}name the mission and document, then file ${fileCall(L, true)}.`
  if (outcome.kind === "several") {
    const ids = outcome.missions.filter((id) => MISSION_ID_RE.test(id))
    if (ids.length === 0) return `${head}name the mission and document, then file ${fileCall(L, true)}.`
    return outcome.done
      ? `${head}missions ${idList(ids)} are done; ask the person which one to revise, reopen it with ${reopenCall(L)}, then file ${fileCall(L)}.`
      : `${head}several open missions (${idList(ids)}); name the mission and document, then file ${fileCall(L, true)}.`
  }
  const { mission, result } = outcome
  if (!MISSION_ID_RE.test(mission)) return undefined
  if (!result.ok) {
    if (result.reason === "unchecked") return undefined
    if (result.reason !== "refused" || !result.code || !CODE_RE.test(result.code))
      return `${head}not filed (Studio did not answer); file ${fileCall(L)} for mission ${mission}.`
    if (result.code === "MISSION_CLOSED")
      return `${head}not filed: MISSION_CLOSED; mission ${mission} is closed: ask the person, reopen it with ${reopenCall(L)}, then file ${fileCall(L)}.`
    return `${head}not filed: ${result.code}; read the refusal's next step, then file ${fileCall(L, true)} from a mission that owns, links or is a child of the document's mission.`
  }
  const r = isRecord(result.data.docRevIssue) ? result.data.docRevIssue : undefined
  if (!r) return `${head}not filed (no reply); file ${fileCall(L)} for mission ${mission}.`
  const documentId = typeof r.documentId === "string" && DOC_ID_RE.test(r.documentId) ? r.documentId : undefined
  const from = typeof r.from === "string" && LETTER_RE.test(r.from) ? r.from : undefined
  const to = typeof r.to === "string" && LETTER_RE.test(r.to) ? r.to : undefined
  if (r.filed === true) {
    const request = isRecord(r.request) && typeof r.request.id === "string" ? r.request.id : undefined
    if (!request || !REQUEST_ID_RE.test(request) || !documentId || !from || !to)
      return `${head}filed in mission ${mission}; the person answers it on the card.`
    const step = `(document ${documentId}, ${from} -> ${to})`
    const what = r.reused === true ? `already open as ${request} ${step}` : `opened ${request} ${step}`
    const ahead = L > to ? `; Rev ${L} needs ${to} issued first` : ""
    return `${head}${what} in mission ${mission}; the person answers it on the card${ahead}.`
  }
  switch (r.reason) {
    case "no-document":
      return `${head}not filed: no-document; mission ${mission} has no document it owns, links or inherits: name it with ${fileCall(L, true)}.`
    case "document-ambiguous": {
      const candidates = Array.isArray(r.candidates)
        ? r.candidates.filter((id): id is string => typeof id === "string" && DOC_ID_RE.test(id))
        : []
      return `${head}not filed: document-ambiguous${candidates.length ? ` (candidates ${idList(candidates)})` : ""}; ask the person which document, then file ${fileCall(L, true)}.`
    }
    case "already-at-letter":
      return `${head}not filed: already-at-letter; the document${documentId ? ` ${documentId}` : ""} is at Rev ${from ?? "?"} or later, nothing to file.`
    case "DOC_REV_NOT_ISSUED":
      return `${head}not filed: DOC_REV_NOT_ISSUED; render and verify the whole document${documentId ? ` ${documentId}` : ""} (Final, release PASS), then file ${fileCall(L)}.`
    default:
      return `${head}not filed; file ${fileCall(L, true)} for mission ${mission}.`
  }
}

/** The call port of the rev ask: studioCall with its services provided (a stub in tests). */
/** @internal test seam */
export type RevAskCall = (
  name: string,
  args: Record<string, unknown>,
  meta: Record<string, unknown> | undefined,
  timeoutMs: number,
) => Effect.Effect<StudioCallResult>

const OPEN_STATUSES: readonly string[] = FACT_MISSION_STATUSES

/**
 * The rev-ask fact of a root session (SB2 4.1 flow), or undefined when the message holds no ask or Studio is not the
 * trusted built-in. Mission: the session's bound mission, else the one mission listed for the root and its children
 * (open first; with none open, a single done one, which DS refuses MISSION_CLOSED so the line names the reopen call).
 * At most one list call and one request call; the request is filed or reused by DS, never built here.
 */
export function revAskFact(input: {
  text: string | undefined
  rootID: string
  childIDs: readonly string[]
  /** `MissionBinding.get(rootID)?.missionID` */
  boundMission?: string
  call: RevAskCall
}): Effect.Effect<string | undefined> {
  return Effect.gen(function* () {
    const ask = input.text === undefined ? null : revAskOf(input.text)
    if (!ask) return undefined
    const letter = ask.letter
    let mission = input.boundMission !== undefined && MISSION_ID_RE.test(input.boundMission) ? input.boundMission : undefined
    if (!mission) {
      const sessions = [...new Set([input.rootID, ...input.childIDs])].slice(0, MAX_FACT_SESSIONS)
      const listed = yield* input.call(
        "studio_mission_list",
        { sessions, status: [...FACT_MISSION_STATUSES, "done"], take: MAX_FACT_MISSIONS },
        undefined,
        STUDIO_FACTS_TIMEOUT_MS,
      )
      if (!listed.ok) {
        yield* Effect.logDebug("rev ask: missions not read", { reason: listed.reason, code: listed.code })
        return listed.reason === "unchecked" ? undefined : revAskLine({ kind: "no-mission", letter })
      }
      const items = factMissionsOf(listed.data).filter((item) => MISSION_ID_RE.test(item.id))
      const open = [...new Set(items.filter((item) => OPEN_STATUSES.includes(item.status)).map((item) => item.id))]
      const done = [...new Set(items.filter((item) => item.status === "done").map((item) => item.id))]
      const pool = open.length > 0 ? open : done
      if (pool.length === 0) return revAskLine({ kind: "no-mission", letter })
      if (pool.length > 1) return revAskLine({ kind: "several", letter, missions: pool, done: open.length === 0 })
      mission = pool[0]!
    }
    const result = yield* input.call(
      "studio_mission_request_decision",
      { mission, request: { docRevIssue: { letter } } },
      McpCatalog.callerSessionMeta(input.rootID),
      REV_ASK_TIMEOUT_MS,
    )
    yield* Effect.logInfo("rev ask", {
      mission,
      letter,
      ok: result.ok,
      ...(result.ok ? {} : { reason: result.reason, code: result.code }),
    })
    return revAskLine({ kind: "reply", letter, mission, result })
  })
}

// ---------------------------------------------------------------------------------------------------------------------
// 1.3.8 row 82 (H138-09, U23; spec MIG section 10): the session-start historical-data check.
//
// A root session asks DS `studio_data_backfill {action: "status"}` (quick scan budget through `_meta`, which the model
// never controls) and states the answer as the turn-facts `Volatile` key `backfill`: written on the first turn and
// again only when it changes, so "asked once" holds and the prompt.ts `extra` source pins stay as they were. The line
// carries counts, a mission id and a status only, never a path or text written by a person or an agent.

/** MIG 10.4: longer than STUDIO_FACTS_TIMEOUT_MS because the status call walks the disk. */
/** @internal test seam */
export const BACKFILL_FACT_TIMEOUT_MS = 2_500
/** `_meta` key that selects the DS quick scan budget (BACKFILL_QUICK_SCAN_MS); only this host call sets it. */
/** @internal test seam */
export const BACKFILL_QUICK_META = "studio/backfillQuick"
/** Root sessions remembered by the producer (MIG 10.3); the oldest is dropped past this. */
const BACKFILL_SESSIONS_MAX = 500
/** Failures in a row after which the producer stops calling for the session (MIG 10.3). */
/** @internal test seam */
export const BACKFILL_FAILURES_MAX = 3
/** The largest count written; 7 digits keep the ask line at most 459 B (MIG 10.2; 380 B before CONSENT T2 +82 B). */
const BACKFILL_COUNT_MAX = 9_999_999
/** The six mission statuses (MIG 10.2: `<status>` is written only when it is one of them). */
const MISSION_STATUSES: readonly string[] = ["draft", "approved", "running", "paused", "done", "cancelled"]

/** The `state` values of `studio_data_backfill` status (MIG 6.2). */
type BackfillState = "ask" | "pending" | "answered" | "none" | "unknown" | "blocked"
const BACKFILL_STATES: readonly string[] = ["ask", "pending", "answered", "none", "unknown", "blocked"]
/** States after which the session needs no further call. */
const BACKFILL_SETTLED: readonly string[] = ["answered", "none", "blocked"]

const ASK_HEAD = "Historical data: "
const ASK_BODY = " files in this project hold raw data ("

/**
 * 1.3.9 row 136 (CONSENT 8, 04a R1): true when `line` is a historical-data ask line (starts with ASK_HEAD and holds
 * ASK_BODY). The one check the producer and the newest-ask-line anchor of `chatQuoteMeta` (row 72) share.
 */
/** @internal test seam */
export function isBackfillAskLine(line: unknown): line is string {
  return typeof line === "string" && line.startsWith(ASK_HEAD) && line.includes(ASK_BODY)
}

/** @internal test seam */
export const BACKFILL_UNKNOWN_LINE = `Historical data: the check did not finish; call studio_data_backfill {action: "status"} before any mission work.`

const countOf = (value: unknown) =>
  typeof value === "number" && Number.isSafeInteger(value) && value >= 0 ? Math.min(value, BACKFILL_COUNT_MAX) : undefined

/** The turn-facts line of one status reply (MIG 10.2), or undefined when the state writes none or a field is off-shape. */
/** @internal test seam */
export function backfillLine(data: Record<string, unknown>): string | undefined {
  if (data.state === "unknown") return BACKFILL_UNKNOWN_LINE
  if (data.state === "ask") {
    const scan = isRecord(data.scan) ? data.scan : {}
    const files = countOf(scan.files)
    const tables = countOf(scan.tables)
    const rows = countOf(scan.rows)
    if (files === undefined || tables === undefined || rows === undefined || files < 1) return undefined
    return (
      `${ASK_HEAD}${files}${ASK_BODY}${tables} tables, about ${rows} rows) that is not in the project database. ` +
      // CONSENT T2 (1.3.9 row 136): ask in the reply and end the turn; the answer carries the person's own words.
      `Before any mission work, ask the person once, in your reply and in plain words, whether to move all of it into the database, ` +
      `and end your turn. Record their reply with studio_data_backfill {action: "answer", quote: their exact words}; never answer for them. ` +
      `A yes only drafts the mission; the person approves it on the card.`
    )
  }
  if (data.state === "pending") {
    const mission = isRecord(data.mission) ? data.mission : {}
    if (typeof mission.id !== "string" || !MISSION_ID_RE.test(mission.id)) return undefined
    if (typeof mission.status !== "string" || !MISSION_STATUSES.includes(mission.status)) return undefined
    return (
      `Historical data: migration mission ${mission.id} is ${mission.status}. ` +
      `Before other mission work, continue it, or tell the person it waits for approval on the card.`
    )
  }
  return undefined
}

interface BackfillMemory {
  state?: BackfillState
  line?: string
  failures: number
  /** settled: no further call, nothing to state; failed: no further call, keep what was stated */
  stopped?: "settled" | "failed"
}
const backfillMemory = new Map<string, BackfillMemory>()

/** @internal test seam */
export function backfillReset() {
  backfillMemory.clear()
}

/**
 * 1.3.9 row 136 (CONSENT B5.1, O-11 option b): true when the producer's last read status for this root session was
 * `ask` (a later failed read keeps it). Read-only: no Studio call, no change to the memory or its order.
 */
export function backfillAsking(sessionID: string): boolean {
  return backfillMemory.get(sessionID)?.state === "ask"
}

const remember = (sessionID: string, entry: BackfillMemory) => {
  backfillMemory.delete(sessionID)
  backfillMemory.set(sessionID, entry)
  while (backfillMemory.size > BACKFILL_SESSIONS_MAX) {
    const oldest = backfillMemory.keys().next().value
    if (oldest === undefined) break
    backfillMemory.delete(oldest)
  }
}

/**
 * The `backfill` value of a root session's turn facts (MIG 10.3). `seen` is the value stated in view
 * (`TurnFacts.seen(msgs).backfill`); `call` is studioCall with its services provided (a stub in tests).
 * - Calls status every person message while the state is ask, pending or unknown; stops after answered, none or
 *   blocked (value undefined, so a stated line turns into the gone text once).
 * - A failure, timeout or unchecked Studio keeps the stated value, so a hiccup never prints the gone text; after
 *   BACKFILL_FAILURES_MAX in a row it stops calling for the session.
 * - An ask result reuses the first ask line of the session (or the one in view), so a count that drifts does not
 *   rewrite the block every turn. A pending line is rebuilt, because its mission status is news (draft -> running).
 */
export function backfillFact(input: {
  sessionID: string
  seen: string | null | undefined
  call: RevAskCall
}): Effect.Effect<string | undefined> {
  return Effect.gen(function* () {
    const stated = typeof input.seen === "string" ? input.seen : undefined
    const memory = backfillMemory.get(input.sessionID) ?? { failures: 0 }
    if (memory.stopped === "settled") return undefined
    if (memory.stopped === "failed") return stated
    const result = yield* input.call(
      "studio_data_backfill",
      { action: "status" },
      { [BACKFILL_QUICK_META]: true },
      BACKFILL_FACT_TIMEOUT_MS,
    )
    const state = result.ok && BACKFILL_STATES.includes(result.data.state as string) ? (result.data.state as BackfillState) : undefined
    if (!result.ok || !state) {
      const failures = memory.failures + 1
      yield* Effect.logDebug("historical data check not read", {
        reason: result.ok ? "malformed" : result.reason,
        code: result.ok ? undefined : result.code,
        failures,
      })
      remember(input.sessionID, { ...memory, failures, stopped: failures >= BACKFILL_FAILURES_MAX ? "failed" : undefined })
      return stated
    }
    if (BACKFILL_SETTLED.includes(state)) {
      remember(input.sessionID, { state, failures: 0, stopped: "settled" })
      return undefined
    }
    const reused =
      state === "ask"
        ? memory.state === "ask" && memory.line
          ? memory.line
          : isBackfillAskLine(stated)
            ? stated
            : undefined
        : undefined
    const line = reused ?? backfillLine(result.data)
    remember(input.sessionID, { state, line, failures: 0 })
    return line
  })
}

export * as MissionFacts from "./mission-facts"
