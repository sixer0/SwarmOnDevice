/** Office actions as agent tools, sidecar side (Swarm 1.3.5 row 32b; register 2.1-2.4, 4, 5.1, 7, 8.2, 8.4; 01b SEC-1,
 *  SEC-2, SEC-5 a, SEC-7, SEC-8, SEC-10, SEC-12, SEC-22, SEC-34, SEC-36, SEC-37).
 *
 *  One tool per `OFFICE_ACTION_IDS` value; the tool id is the permission key. A call goes through, in order:
 *  1. the session gate (`officeGate`, register 4 (a)-(c)) re-checked at call time: `OFFICE_NOT_OFFICE_SESSION`;
 *  2. host applicability (`swarm.office.host`): `OFFICE_WRONG_HOST`;
 *  3. the exact-key argument check of register 2.3/2.4 and the sidecar caps of register 7: `OFFICE_INVALID_ARGS`;
 *  4. the repeat guard (row BK-C1, 05c F7-1): the sixth identical call in a row with identical results
 *     (`OFFICE_REPEAT_LIMIT`) is refused with `OFFICE_ACTION_LIMIT`, because the processor's doom_loop ask runs while
 *     the SDK already runs `execute`;
 *  5. the per-turn caps (`OFFICE_WRITES_PER_TURN_MAX`, `OFFICE_READS_PER_TURN_MAX`), counted per session from the turn's
 *     first call until `session.idle`, whatever steps, continuations or compactions happen in between:
 *     `OFFICE_ACTION_LIMIT`;
 *  and only then reaches the pending-call service (`office/pending.ts`), which publishes the action to the pane. Every
 *  refusal above returns before any event is published.
 *
 *  Output (register 8.4, SEC-1, SEC-2): the JSON result inside one `swarm-office-data` envelope whose `n` is fresh CSPRNG
 *  hex. Every character of the JSON that folds (NFKC) to `<` is written as a JSON `\u` escape, so no document-derived
 *  text can open or close an envelope. A failed result gets one plain line first, `Not done: <code> — <fixed text>`,
 *  from shipped literals only: never the pane's `message` or `location`.
 *
 *  This module never asks a person anything, never uses the human prompt services, makes no network call, spawns no
 *  process and touches no file (SEC-10, SEC-22, SEC-37). Logs carry ids, the action and the code only (SEC-36). */

import { SessionStatusEvent } from "@opencode-ai/schema/session-status-event"
import type { SessionV1 } from "@opencode-ai/core/v1/session"
import type { JSONSchema7 } from "@ai-sdk/provider"
import { Effect, Schema } from "effect"
import { EventV2Bridge } from "@/event-v2-bridge"
import { OfficePending } from "@/office/pending"
import {
  OFFICE_ACTION_ERROR_CODES,
  OFFICE_ACTION_ERROR_TEXT,
  OFFICE_ACTION_IDS,
  OFFICE_ACTION_READ_TIMEOUT_MS,
  OFFICE_ACTION_WRITE_TIMEOUT_MS,
  OFFICE_DATA_ID_HEX_CHARS,
  OFFICE_DATA_TAG,
  OFFICE_EXCEL_ONLY_ACTION_IDS,
  OFFICE_HOST_EXCEL,
  OFFICE_HOST_METADATA_KEY,
  OFFICE_HOST_WORD,
  OFFICE_READS_PER_TURN_MAX,
  OFFICE_SESSION_RULESET,
  OFFICE_WORD_EDIT_TEXT_MAX_CHARS,
  OFFICE_WORD_FIND_MAX_CHARS,
  OFFICE_WORD_ONLY_ACTION_IDS,
  OFFICE_WRITE_ACTION_IDS,
  OFFICE_WRITES_PER_TURN_MAX,
  type OfficeActionErrorCode,
  type OfficeActionId,
  type OfficeActionResult,
} from "@/office/contract"
import { OfficeProfile } from "@/session/office-profile"
import { Session } from "@/session/session"
import type { SessionID } from "@/session/schema"
import * as Tool from "./tool"

/** The ids as a set, for the registry filter and the MCP key check. */
export const OFFICE_TOOL_IDS: ReadonlySet<string> = new Set(OFFICE_ACTION_IDS)
const WRITE_IDS: ReadonlySet<string> = new Set(OFFICE_WRITE_ACTION_IDS)
// Register 2.1 host partition from the pinned contract mirror (row F-10, review 47 N11).
const WORD_ONLY: ReadonlySet<string> = new Set(OFFICE_WORD_ONLY_ACTION_IDS)
const EXCEL_ONLY: ReadonlySet<string> = new Set(OFFICE_EXCEL_ONLY_ACTION_IDS)
const ERROR_CODES: ReadonlySet<string> = new Set(OFFICE_ACTION_ERROR_CODES)

/** Excel's documented limit for an address string (03b finding 2, 02a line 143); a longer one cannot be a range. */
const ADDRESS_MAX_CHARS = 8_192
/** Longest sheet or style name the sidecar passes on (register 7 outline name cap); Excel's own sheet limit is lower. */
const NAME_MAX_CHARS = 255
/** Longest location carried in the tool title, which the UI shows; the full location stays inside the envelope. */
const TITLE_LOCATION_MAX_CHARS = 120
const EXCEL_INCLUDE: ReadonlySet<string> = new Set(["values", "formulas", "numberFormat"])

/** The session fields the gate reads. Row F-10 (review 47 B1): named `OfficeGateInput`, not `GateInput`, because the
 *  export guard binds the member read `OfficeTool.GateInput` to every export named `GateInput` (an unrelated
 *  datum-studio baseline entry). */
export type OfficeGateInput = {
  readonly metadata?: Readonly<Record<string, unknown>>
  readonly permission?: ReadonlyArray<unknown>
  readonly parentID?: string
}

const RULE_KEYS = ["action", "pattern", "permission"] as const

function sameRule(value: unknown, rule: (typeof OFFICE_SESSION_RULESET)[number]) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false
  const keys = Object.keys(value).sort()
  if (keys.length !== RULE_KEYS.length || keys.some((key, index) => key !== RULE_KEYS[index])) return false
  const item = value as Record<string, unknown>
  return item.permission === rule.permission && item.pattern === rule.pattern && item.action === rule.action
}

/** Register 4 registry gate (rev 2, C6 PD-6, SEC-12): true only when (a) the session's metadata `swarm.origin` is
 *  `office-addin`, (b) the session's own `permission` deep-equals `OFFICE_SESSION_RULESET` (same rules, same order, no
 *  extra keys) and (c) the session has no parent. Agent and config rules play no part. A missing session is false. */
export function officeGate(session: OfficeGateInput | undefined): boolean {
  if (!session) return false
  if (session.parentID) return false
  if (!OfficeProfile.isOfficeSession(session)) return false
  const own = session.permission
  if (!Array.isArray(own) || own.length !== OFFICE_SESSION_RULESET.length) return false
  return OFFICE_SESSION_RULESET.every((rule, index) => sameRule(own[index], rule))
}

/** Register 2.1 host applicability: which host value of `swarm.office.host` may run the action. */
function hostAllows(action: OfficeActionId, host: unknown) {
  if (WORD_ONLY.has(action)) return host === OFFICE_HOST_WORD
  if (EXCEL_ONLY.has(action)) return host === OFFICE_HOST_EXCEL
  return host === OFFICE_HOST_WORD || host === OFFICE_HOST_EXCEL
}

// ---------------------------------------------------------------------------------------------------------------------
// Argument check (register 2.3, 2.4; AC-W-5). Exact keys; every refusal is `OFFICE_INVALID_ARGS` before any event.

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)
const isInt = (value: unknown, min: number) => Number.isInteger(value) && (value as number) >= min
const isText = (value: unknown, min: number, max: number) =>
  typeof value === "string" && value.length >= min && value.length <= max

function onlyKeys(args: Record<string, unknown>, required: readonly string[], optional: readonly string[] = []) {
  const allowed = new Set([...required, ...optional])
  return required.every((key) => key in args) && Object.keys(args).every((key) => allowed.has(key))
}

/** W-IDX+ANCHOR: `paragraph` plus either `find` (optional `occurrence`) or `whole: true` plus `expect`. */
function wordAnchor(args: Record<string, unknown>, extra: readonly string[]) {
  if (!isInt(args.paragraph, 0)) return false
  if (args.whole !== undefined) {
    return (
      onlyKeys(args, ["paragraph", "whole", "expect", ...extra]) &&
      args.whole === true &&
      isText(args.expect, 0, OFFICE_WORD_EDIT_TEXT_MAX_CHARS)
    )
  }
  return (
    onlyKeys(args, ["paragraph", "find", ...extra], ["occurrence"]) &&
    isText(args.find, 1, OFFICE_WORD_FIND_MAX_CHARS) &&
    (args.occurrence === undefined || isInt(args.occurrence, 1))
  )
}

/** X-SHEET+A1: an explicit sheet name and one A1 address string (the pane resolves and checks the range itself). */
function excelTarget(args: Record<string, unknown>) {
  return isText(args.sheet, 1, NAME_MAX_CHARS) && isText(args.address, 1, ADDRESS_MAX_CHARS)
}

/** A rectangular, non-empty 2-D array whose cells pass `cell`. */
function grid(value: unknown, cell: (item: unknown) => boolean) {
  if (!Array.isArray(value) || value.length === 0) return false
  const width = Array.isArray(value[0]) ? value[0].length : 0
  if (width === 0) return false
  return value.every((row) => Array.isArray(row) && row.length === width && row.every(cell))
}

const valueCell = (item: unknown) =>
  item === null ||
  typeof item === "boolean" ||
  typeof item === "string" ||
  (typeof item === "number" && Number.isFinite(item))
// Row F-10 (review 47 N6): any string passes the shape check; a string not led by an ASCII `=` is refused next, by
// `formulaRuleF8`, with the code and rule id the pane's formula guard gives it (row 41 D-41-1). A non-string is
// `OFFICE_INVALID_ARGS` on both sides.
const formulaCell = (item: unknown) => typeof item === "string"

/** Register 6.4 F-8 at the sidecar, for `office_excel_set_formula` arguments that passed `argsValid`: the message of
 *  the first entry not led by an ASCII `=` (a fullwidth `＝`, a sentence, a value), or undefined when every entry is a
 *  formula. Never normalised: a fullwidth `＝` is not turned into `=`, so reply-like text never becomes a formula
 *  (C16, SEC-32), and the refusal happens before any event. The message is shipped text plus two integers (SEC-36:
 *  no argument text in it).
 *  @internal test seam */
export function formulaRuleF8(args: Record<string, unknown>): string | undefined {
  const rows = args.formulas as string[][]
  for (const [r, row] of rows.entries())
    for (const [c, formula] of row.entries())
      if (!formula.startsWith("="))
        return `Nothing was written: formulas row ${r + 1}, column ${c + 1} F-8 formula: a formula must start with an ASCII =.`
  return undefined
}

/** True when `args` is exactly one of the shapes register 2.3/2.4 allows for `action`.
 *  @internal test seam */
export function argsValid(action: OfficeActionId, args: unknown): args is Record<string, unknown> {
  if (!isRecord(args)) return false
  switch (action) {
    case "office_read_outline":
      return Object.keys(args).length === 0
    case "office_word_read":
      return onlyKeys(args, ["from", "to"]) && isInt(args.from, 0) && isInt(args.to, args.from as number)
    case "office_word_replace":
      return wordAnchor(args, ["replace"]) && isText(args.replace, 0, OFFICE_WORD_EDIT_TEXT_MAX_CHARS)
    case "office_word_insert_paragraph":
      return (
        onlyKeys(args, ["after", "text"], ["style"]) &&
        isInt(args.after, -1) &&
        isText(args.text, 1, OFFICE_WORD_EDIT_TEXT_MAX_CHARS) &&
        (args.style === undefined || isText(args.style, 1, NAME_MAX_CHARS))
      )
    case "office_word_delete":
      return wordAnchor(args, [])
    case "office_excel_read": {
      if (!onlyKeys(args, ["sheet", "address"], ["include"]) || !excelTarget(args)) return false
      if (args.include === undefined) return true
      const include = args.include
      return (
        Array.isArray(include) &&
        include.length > 0 &&
        include.every((item) => typeof item === "string" && EXCEL_INCLUDE.has(item)) &&
        new Set(include).size === include.length
      )
    }
    case "office_excel_write_values":
      return (
        onlyKeys(args, ["sheet", "address", "values"], ["overwriteFormulas", "numberFormat"]) &&
        excelTarget(args) &&
        grid(args.values, valueCell) &&
        (args.overwriteFormulas === undefined || typeof args.overwriteFormulas === "boolean") &&
        (args.numberFormat === undefined || isText(args.numberFormat, 1, NAME_MAX_CHARS))
      )
    case "office_excel_set_formula":
      return onlyKeys(args, ["sheet", "address", "formulas"]) && excelTarget(args) && grid(args.formulas, formulaCell)
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Envelope and output (register 8.2, 8.4; SEC-1, SEC-2, SEC-5 a).

/** A JSON `\u` escape for every character whose NFKC form contains `<` (`<`, fullwidth `＜`, small `﹤`, ...). JSON
 *  stays valid and means the same, and the text can no longer spell an opening or closing envelope tag in any case
 *  or width. */
function escapeAngles(json: string) {
  let out = ""
  for (const char of json) {
    const folds = char === "<" || (char.charCodeAt(0) > 0x7f && char.normalize("NFKC").includes("<"))
    if (!folds) {
      out += char
      continue
    }
    for (let index = 0; index < char.length; index++)
      out += "\\u" + char.charCodeAt(index).toString(16).padStart(4, "0")
  }
  return out
}

function freshID() {
  const bytes = new Uint8Array(OFFICE_DATA_ID_HEX_CHARS / 2)
  globalThis.crypto.getRandomValues(bytes)
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("")
}

/** The result as tool output, without the pane's echo ids being required (a refusal made before any request has no
 *  request id).
 *  @internal test seam */
export type ToolResult = Omit<OfficeActionResult, "requestID"> & { requestID?: string }

const KIND: Readonly<Record<OfficeActionId, "outline" | "read" | "result">> = {
  office_read_outline: "outline",
  office_word_read: "read",
  office_word_replace: "result",
  office_word_insert_paragraph: "result",
  office_word_delete: "result",
  office_excel_read: "read",
  office_excel_write_values: "result",
  office_excel_set_formula: "result",
}

/** Register 8.2: one envelope around the JSON result. `hidden="true"` on an `office_excel_read` result whose
 *  `data.hidden` is true (a Hidden or VeryHidden sheet; SEC-5 a, row 34 D-34-2).
 *  @internal test seam */
export function envelope(result: ToolResult, host: "word" | "excel") {
  const n = freshID()
  const hidden =
    result.action === "office_excel_read" && isRecord(result.data) && result.data.hidden === true ? ' hidden="true"' : ""
  return (
    `<${OFFICE_DATA_TAG} source="${host}" kind="${KIND[result.action]}" n="${n}"${hidden}>\n` +
    escapeAngles(JSON.stringify(result)) +
    `\n</${OFFICE_DATA_TAG} n="${n}">`
  )
}

/** The envelope `envelope()` writes, as `withoutCallEchoes` reads it back: open tag up to ` n="…"`, the rest of the open
 *  tag, one line of JSON, the closing tag. Keep the two in step: this is the only parser of the format. */
const ENVELOPE_FORM = new RegExp(
  `(<${OFFICE_DATA_TAG} [^>\\n]*?) n="[0-9a-f]+"([^>\\n]*>)\\n([^\\n]*)\\n</${OFFICE_DATA_TAG} n="[0-9a-f]+">`,
  "g",
)

/** Row F-7 (finding F46-1, SEC-22), moved here by row F-10 (review 47 N4): an Office tool output without its per-call
 *  values, for the doom_loop comparison in `session/processor.ts`. Every envelope's `n` is fresh (SEC-2) and its JSON
 *  echoes the call's own `requestID` and `callID`, so two identical Office calls never had identical output. Those
 *  three are dropped; everything else (ok, code, message, data, location, `hidden`, the `Not done` line) still has to
 *  match. A body that is not a JSON object is left as it is. */
export function withoutCallEchoes(output: string) {
  return output.replace(ENVELOPE_FORM, (whole, open: string, rest: string, body: string) => {
    const parsed: unknown = (() => {
      try {
        return JSON.parse(body)
      } catch {
        return undefined
      }
    })()
    if (!isRecord(parsed)) return whole
    const { requestID: _requestID, callID: _callID, ...result } = parsed
    return `${open}${rest}\n${JSON.stringify(result)}\n</${OFFICE_DATA_TAG}>`
  })
}

/** Row BK-C1 (05c F7-1 / C31, U18 O-1 safe version): identical Office calls before this tool refuses the next one. It
 *  is the processor's `DOOM_LOOP_THRESHOLD` (processor.ts imports this module, so the value is repeated here and a
 *  parity test pins the two together).
 *  @internal test seam */
export const OFFICE_REPEAT_LIMIT = 5
/** Messages read for the count: the processor's doom_loop window. */
const OFFICE_REPEAT_WINDOW = OFFICE_REPEAT_LIMIT * 2 + 2

/** The `identicalCalls` count of `session/processor.ts`, kept here because processor.ts imports this module: how many
 *  finished tool calls in a row, newest first, match the newest one (same tool, same input, same result, Office results
 *  without their per-call echoes). It skips `skipCallID`, crosses step messages and stops at the person's last
 *  non-synthetic text. A parity test compares the two on generated sequences.
 *  @internal test seam */
export function repeatedCalls(messages: SessionV1.WithParts[], skipCallID?: string) {
  const newestFirst = messages.toReversed().flatMap((message) => {
    if (message.info.role === "user" && message.parts.some((part) => part.type === "text" && !part.synthetic)) return [null]
    return message.parts
      .filter((part): part is SessionV1.ToolPart => part.type === "tool" && part.callID !== skipCallID)
      .toReversed()
  })
  const end = newestFirst.indexOf(null)
  const calls = (end === -1 ? newestFirst : newestFirst.slice(0, end)).filter((part) => part !== null)
  const finished = calls.filter((part) => part.state.status === "completed" || part.state.status === "error")
  const newest = finished[0]
  if (!newest) return { count: 0 }
  const key = repeatKey(newest)
  const mismatch = finished.findIndex((part) => repeatKey(part) !== key)
  return { count: mismatch === -1 ? finished.length : mismatch, tool: newest.tool, input: newest.state.input }
}

function repeatKey(part: SessionV1.ToolPart) {
  const state = part.state
  const result = state.status === "completed" ? state.output : state.status === "error" ? state.error : ""
  return JSON.stringify([part.tool, state.input, OFFICE_TOOL_IDS.has(part.tool) ? withoutCallEchoes(result) : result])
}

/** Register 8.4: the plain line before the envelope of a failed result. Shipped text only. */
function notDoneLine(action: OfficeActionId, code: string) {
  const known = ERROR_CODES.has(code) ? (code as OfficeActionErrorCode) : "OFFICE_API_ERROR"
  const seconds = Math.round(
    (WRITE_IDS.has(action) ? OFFICE_ACTION_WRITE_TIMEOUT_MS : OFFICE_ACTION_READ_TIMEOUT_MS) / 1000,
  )
  return `Not done: ${known} — ${OFFICE_ACTION_ERROR_TEXT[known].replace("{seconds}", String(seconds))}`
}

/** C0 and C1 controls plus the two Unicode line terminators (U+2028, U+2029). */
const CONTROL_CHARS = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g

/** Register 8.4 tool title `<action id> <location>`; the location is cut and its control characters dropped, because
 *  the title is shown outside the envelope. */
function title(result: ToolResult) {
  if (typeof result.location !== "string" || result.location === "") return result.action
  const location = result.location.replace(CONTROL_CHARS, " ").trim()
  if (location === "") return result.action
  const cut =
    location.length > TITLE_LOCATION_MAX_CHARS ? location.slice(0, TITLE_LOCATION_MAX_CHARS - 1) + "…" : location
  return `${result.action} ${cut}`
}

type Metadata = { truncated: false; ok: boolean; code?: string }

/** The tool's answer. `truncated: false` keeps the framework from writing an over-long output to a file (SEC-10): a
 *  result is already bounded by `OFFICE_ACTION_RESULT_MAX_BYTES`.
 *  @internal test seam */
export function toOutput(result: ToolResult, host: "word" | "excel"): Tool.ExecuteResult<Metadata> {
  const body = envelope(result, host)
  return {
    title: title(result),
    output: result.ok ? body : `${notDoneLine(result.action, result.code ?? "OFFICE_API_ERROR")}\n${body}`,
    metadata: { truncated: false, ok: result.ok, ...(result.ok ? {} : { code: result.code }) },
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Tool descriptions and the JSON Schemas the model sees. The sidecar check above is the authority; these only guide.

const INT = { type: "integer" } as const
const STR = { type: "string" } as const
const ANCHOR_HELP =
  "Address a paragraph by its 0-based index from office_read_outline or office_word_read AND a text anchor inside it: either `find` (exact text, at most 255 characters; add `occurrence` when it appears more than once) or `whole: true` with `expect` (the exact current paragraph text)."

const SPEC: Readonly<Record<OfficeActionId, { description: string; schema: JSONSchema7 }>> = {
  office_read_outline: {
    description:
      "Read the outline of the open document: Word headings, tables, paragraph and character counts, tracking mode; Excel sheets with used ranges, tables and defined names. Small files include the full text or cells. Call this first. Takes no arguments.",
    schema: { type: "object", properties: {}, additionalProperties: false },
  },
  office_word_read: {
    description:
      "Read Word paragraphs `from` to `to` (0-based, inclusive). Long reads stop early and return `nextFrom` to continue.",
    schema: {
      type: "object",
      properties: { from: { ...INT, minimum: 0 }, to: { ...INT, minimum: 0 } },
      required: ["from", "to"],
      additionalProperties: false,
    },
  },
  office_word_replace: {
    description: `Replace text in one Word paragraph as a tracked change. ${ANCHOR_HELP} \`replace\` is the new text (empty string allowed).`,
    schema: {
      type: "object",
      properties: {
        paragraph: { ...INT, minimum: 0 },
        find: { ...STR, minLength: 1, maxLength: OFFICE_WORD_FIND_MAX_CHARS },
        occurrence: { ...INT, minimum: 1 },
        whole: { type: "boolean", enum: [true] },
        expect: STR,
        replace: { ...STR, maxLength: OFFICE_WORD_EDIT_TEXT_MAX_CHARS },
      },
      required: ["paragraph", "replace"],
      additionalProperties: false,
    },
  },
  office_word_insert_paragraph: {
    description:
      "Insert a new Word paragraph as a tracked change after paragraph `after` (0-based; -1 inserts at the start). `style` must be a style that already exists in the document.",
    schema: {
      type: "object",
      properties: {
        after: { ...INT, minimum: -1 },
        text: { ...STR, minLength: 1, maxLength: OFFICE_WORD_EDIT_TEXT_MAX_CHARS },
        style: STR,
      },
      required: ["after", "text"],
      additionalProperties: false,
    },
  },
  office_word_delete: {
    description: `Delete text from one Word paragraph as a tracked change. ${ANCHOR_HELP} With \`whole: true\` the whole paragraph is deleted. At most one paragraph per call.`,
    schema: {
      type: "object",
      properties: {
        paragraph: { ...INT, minimum: 0 },
        find: { ...STR, minLength: 1, maxLength: OFFICE_WORD_FIND_MAX_CHARS },
        occurrence: { ...INT, minimum: 1 },
        whole: { type: "boolean", enum: [true] },
        expect: STR,
      },
      required: ["paragraph"],
      additionalProperties: false,
    },
  },
  office_excel_read: {
    description:
      "Read one contiguous A1 range on a named sheet (never the active sheet). `include` picks values, formulas and numberFormat (default values and formulas). Large reads stop early and return `nextAddress`.",
    schema: {
      type: "object",
      properties: {
        sheet: STR,
        address: STR,
        include: { type: "array", items: { type: "string", enum: ["values", "formulas", "numberFormat"] } },
      },
      required: ["sheet", "address"],
      additionalProperties: false,
    },
  },
  office_excel_write_values: {
    description:
      "Write values into one contiguous A1 range on a named sheet. `values` is a 2-D array with exactly the range's shape. Send numbers and booleans as JSON numbers and booleans; text that starts like a formula is stored as text. null leaves a cell unchanged, \"\" clears it. Cells holding formulas are refused unless `overwriteFormulas` is true. `numberFormat` only when the user asked for a format. To write a formula use office_excel_set_formula.",
    schema: {
      type: "object",
      properties: {
        sheet: STR,
        address: STR,
        values: { type: "array", items: { type: "array", items: { type: ["string", "number", "boolean", "null"] } } },
        overwriteFormulas: { type: "boolean" },
        numberFormat: STR,
      },
      required: ["sheet", "address", "values"],
      additionalProperties: false,
    },
  },
  office_excel_set_formula: {
    description:
      "Set formulas in one contiguous A1 range on a named sheet. `formulas` is a 2-D array with the range's shape; every entry starts with `=` and uses en-US syntax (comma separators). Functions that reach outside the workbook are refused.",
    schema: {
      type: "object",
      properties: {
        sheet: STR,
        address: STR,
        formulas: { type: "array", items: { type: "array", items: { type: "string" } } },
      },
      required: ["sheet", "address", "formulas"],
      additionalProperties: false,
    },
  },
}

// ---------------------------------------------------------------------------------------------------------------------
// The tools.

/** Accepts anything: the exact-key check runs inside `execute`, so a bad call returns `OFFICE_INVALID_ARGS` rather
 *  than the framework's generic invalid-arguments error. */
const Parameters = Schema.Unknown

/** Per session, the Office calls of the running turn. Dropped at `session.idle`, which ends the turn. */
type Turn = { reads: number; writes: number }

/** The eight Office tools, sharing one per-turn counter. Needs the pending-call service, sessions and the event bus;
 *  the registry provides them. */
export const OfficeTools = Effect.gen(function* () {
  const pending = yield* OfficePending.Service
  const sessions = yield* Session.Service
  const events = yield* EventV2Bridge.Service
  const turns = new Map<string, Turn>()
  const unsubscribe = yield* events.listen((event) =>
    Effect.gen(function* () {
      if (event.type !== SessionStatusEvent.Idle.type) return
      const sessionID = (event.data as { sessionID?: unknown } | undefined)?.sessionID
      if (typeof sessionID !== "string") return
      turns.delete(sessionID)
      // Row BK-C1 (review 47 N9): the run is over, so no Office action of this session can still be wanted. Stop's
      // interruption normally closed them already; this closes whatever is left (`aborted`) instead of letting it wait
      // for its deadline.
      yield* pending.cancelSession(sessionID)
    }),
  )
  yield* Effect.addFinalizer(() => unsubscribe)

  const refuse = (
    action: OfficeActionId,
    code: OfficeActionErrorCode,
    callID: string,
    sessionID: SessionID,
    message?: string,
  ) =>
    Effect.logWarning("office tool refused", { sessionID, callID, action, outcome: code }).pipe(
      Effect.as({ ok: false, action, code, callID, ...(message === undefined ? {} : { message }) } satisfies ToolResult),
    )

  const define = (action: OfficeActionId) =>
    Tool.define(
      action,
      Effect.succeed({
        description: SPEC[action].description,
        parameters: Parameters,
        jsonSchema: SPEC[action].schema,
        execute: (args: unknown, ctx: Tool.Context) =>
          Effect.gen(function* () {
            const callID = ctx.callID ?? ""
            const session = yield* sessions.get(ctx.sessionID).pipe(Effect.catchCause(() => Effect.succeed(undefined)))
            const host = session?.metadata?.[OFFICE_HOST_METADATA_KEY]
            const source = host === OFFICE_HOST_EXCEL ? "excel" : "word"
            // SEC-12 (5): the gate holds at call time too, so a direct call in any other session is refused unseen.
            if (!officeGate(session))
              return toOutput(yield* refuse(action, "OFFICE_NOT_OFFICE_SESSION", callID, ctx.sessionID), source)
            if (!hostAllows(action, host))
              return toOutput(yield* refuse(action, "OFFICE_WRONG_HOST", callID, ctx.sessionID), source)
            if (!argsValid(action, args))
              return toOutput(yield* refuse(action, "OFFICE_INVALID_ARGS", callID, ctx.sessionID), source)
            const f8 = action === "office_excel_set_formula" ? formulaRuleF8(args) : undefined
            if (f8 !== undefined)
              return toOutput(yield* refuse(action, "OFFICE_FORMULA_REFUSED", callID, ctx.sessionID, f8), source)
            // Row BK-C1 (F7-1): the processor asks about a doom loop only after the SDK started this call, so the
            // sixth identical call would reach the pane before the ask ends the turn. Refuse it here, unpublished.
            const recent = yield* sessions.messages({ sessionID: ctx.sessionID, limit: OFFICE_REPEAT_WINDOW }).pipe(
              // SEC-36: ids and the action only. The per-turn caps still bound a run whose history cannot be read.
              Effect.catchCause(() =>
                Effect.logWarning("office repeat count unavailable", { sessionID: ctx.sessionID, callID, action }).pipe(
                  Effect.as([] as SessionV1.WithParts[]),
                ),
              ),
            )
            const repeated = repeatedCalls(recent, callID)
            if (
              repeated.count >= OFFICE_REPEAT_LIMIT &&
              repeated.tool === action &&
              JSON.stringify(repeated.input) === JSON.stringify(args)
            )
              return toOutput(yield* refuse(action, "OFFICE_ACTION_LIMIT", callID, ctx.sessionID), source)
            const turn = turns.get(ctx.sessionID) ?? { reads: 0, writes: 0 }
            turns.set(ctx.sessionID, turn)
            const write = WRITE_IDS.has(action)
            if (write ? turn.writes >= OFFICE_WRITES_PER_TURN_MAX : turn.reads >= OFFICE_READS_PER_TURN_MAX)
              return toOutput(yield* refuse(action, "OFFICE_ACTION_LIMIT", callID, ctx.sessionID), source)
            if (write) turn.writes++
            else turn.reads++
            const result = yield* pending.request({ sessionID: ctx.sessionID, callID, action, args })
            return toOutput(result, source)
          }),
      }),
    )

  const tools: Tool.Info<typeof Parameters, Metadata>[] = []
  for (const action of OFFICE_ACTION_IDS) tools.push(yield* define(action))
  return tools
})

export * as OfficeTool from "./office"
