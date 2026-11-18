/** Office action contract, sidecar side (Swarm 1.3.5 register `docs/2026-11-18_swarm_1_3_5_patch/masterplan/00_register.md`
 *  sections 2.1, 2.2, 4, 5.1, 7, 8.2, 8.4).
 *
 *  Literal mirror of `packages/office-addin/src/constants.ts`: `packages/opencode` does not import
 *  `@swarm/office-addin` (AGENTS.md dependency direction; same rule as `session/office-profile.ts`). Register section
 *  12.3 item 4: this file and `constants.ts` change in the same commit as the register value, and the pin test
 *  `test/office/contract-mirror.test.ts` is rerun. Only the values the sidecar uses are mirrored here.
 *
 *  This module is import-free on purpose. */

/** Register 2.1: the eight action ids, in table order. Each is its tool id and its permission key. */
export const OFFICE_ACTION_IDS = [
  "office_read_outline",
  "office_word_read",
  "office_word_replace",
  "office_word_insert_paragraph",
  "office_word_delete",
  "office_excel_read",
  "office_excel_write_values",
  "office_excel_set_formula",
] as const
export type OfficeActionId = (typeof OFFICE_ACTION_IDS)[number]
export const OFFICE_READ_ACTION_IDS = ["office_read_outline", "office_word_read", "office_excel_read"] as const
export const OFFICE_WRITE_ACTION_IDS = [
  "office_word_replace",
  "office_word_insert_paragraph",
  "office_word_delete",
  "office_excel_write_values",
  "office_excel_set_formula",
] as const

/** Register 2.1 host partition (row F-10 mirror of F-11, review 47 N11): actions of one host only, and the Excel writes
 *  (the only actions whose result may carry `undoGroup` and `snapshotID`). An id in neither host list runs on both. */
export const OFFICE_WORD_ONLY_ACTION_IDS = [
  "office_word_read",
  "office_word_replace",
  "office_word_insert_paragraph",
  "office_word_delete",
] as const
export const OFFICE_EXCEL_ONLY_ACTION_IDS = ["office_excel_read", "office_excel_write_values", "office_excel_set_formula"] as const
export const OFFICE_EXCEL_WRITE_ACTION_IDS = ["office_excel_write_values", "office_excel_set_formula"] as const

/** Register 2.1 host applicability: session metadata key and its two values (REUSED from the 1.3.1 register 7.1). */
export const OFFICE_HOST_METADATA_KEY = "swarm.office.host"
export const OFFICE_HOST_WORD = "Word"
export const OFFICE_HOST_EXCEL = "Excel"

/** Register 4: the ruleset a 1.3.5 Office session carries. The registry gate (b) deep-equals the session's own
 *  `permission` against it. Seven legacy denies, then one exact allow per action id (15 rules). */
export const OFFICE_SESSION_RULESET = [
  { permission: "*", pattern: "*", action: "deny" },
  { permission: "bash", pattern: "*", action: "deny" },
  { permission: "edit", pattern: "*", action: "deny" },
  { permission: "webfetch", pattern: "*", action: "deny" },
  { permission: "websearch", pattern: "*", action: "deny" },
  { permission: "task", pattern: "*", action: "deny" },
  { permission: "external_directory", pattern: "*", action: "deny" },
  { permission: "office_read_outline", pattern: "*", action: "allow" },
  { permission: "office_word_read", pattern: "*", action: "allow" },
  { permission: "office_word_replace", pattern: "*", action: "allow" },
  { permission: "office_word_insert_paragraph", pattern: "*", action: "allow" },
  { permission: "office_word_delete", pattern: "*", action: "allow" },
  { permission: "office_excel_read", pattern: "*", action: "allow" },
  { permission: "office_excel_write_values", pattern: "*", action: "allow" },
  { permission: "office_excel_set_formula", pattern: "*", action: "allow" },
] as const

/** Register 5.1: `OfficeActionResult.code` values. */
export const OFFICE_ACTION_ERROR_CODES = [
  "OFFICE_PANE_UNAVAILABLE",
  "OFFICE_ACTION_BUSY",
  "OFFICE_ACTION_LIMIT",
  "OFFICE_WRONG_HOST",
  "OFFICE_NOT_OFFICE_SESSION",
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
  "OFFICE_REVERT_STALE",
  "OFFICE_API_ERROR",
] as const
export type OfficeActionErrorCode = (typeof OFFICE_ACTION_ERROR_CODES)[number]

/** Register 2.2: the result every action returns (from the pane, never thrown). */
export type OfficeActionResult = {
  ok: boolean
  action: OfficeActionId
  /** present only when `ok` is false */
  code?: OfficeActionErrorCode
  /** at most 300 chars; no document content beyond the location */
  message?: string
  /** write actions only: read-back equals intent */
  verified?: boolean
  /** report-form location (register 8.3) */
  location?: string
  data?: Record<string, unknown>
  /** Excel writes only */
  undoGroup?: boolean
  /** Excel writes only: `snap-<n>`, pane-local */
  snapshotID?: string
  /** required echo of the request id */
  requestID: string
  /** required echo of the tool call id */
  callID: string
  /** `office_excel_set_formula` only; null when the spill API is unavailable */
  spilled?: string[] | null
}

/** Register 8.2: the untrusted-data envelope tag. */
export const OFFICE_DATA_TAG = "swarm-office-data"

/** Register 7: the caps and timeouts the sidecar enforces (starting values, tuned only through register 12.3). */
export const OFFICE_DATA_ID_HEX_CHARS = 16
export const OFFICE_ACTION_RESULT_MAX_BYTES = 262_144
export const OFFICE_ACTION_POST_MAX_BYTES = 266_240
export const OFFICE_WORD_FIND_MAX_CHARS = 255
export const OFFICE_WORD_EDIT_TEXT_MAX_CHARS = 32_000
export const OFFICE_WRITES_PER_TURN_MAX = 40
export const OFFICE_READS_PER_TURN_MAX = 80
export const OFFICE_ACTION_READ_TIMEOUT_MS = 30_000
export const OFFICE_ACTION_WRITE_TIMEOUT_MS = 45_000
export const OFFICE_PANE_UNAVAILABLE_GRACE_MS = 2_000
export const OFFICE_ACTION_QUEUE_MAX = 8

/** Register 7 pane caps the sidecar result check (`office/pending.ts`, SEC-18 "excerpts and arrays bounded") applies
 *  too (1.3.5 row F-1, C17): the pane enforces them first; the sidecar refuses a result that exceeds them. */
export const OFFICE_VERIFY_EXCERPT_MAX_CHARS = 500
export const OFFICE_WORD_READ_MAX_PARAGRAPHS = 200
export const OFFICE_EXCEL_READ_MAX_CELLS = 10_000
export const OFFICE_EXCEL_FULLTEXT_MAX_CELLS = 2_000
export const OFFICE_EXCEL_WRITE_CELLS_MAX = 2_000

/** Register 8.4 (SEC-1, TH-17): the fixed sentence after `Not done: <code> — ` in a failed tool output. Shipped
 *  literals only: the line never carries the pane's `message` or `location`. `{seconds}` in the
 *  `OFFICE_PANE_UNAVAILABLE` sentence is replaced with the action's timeout in whole seconds. */
export const OFFICE_ACTION_ERROR_TEXT: Readonly<Record<OfficeActionErrorCode, string>> = {
  OFFICE_PANE_UNAVAILABLE:
    "no answer from the document pane within {seconds} s. The action may still have been applied; read the location back before you retry.",
  OFFICE_ACTION_BUSY: "too many Office actions are waiting in this session. Wait for the earlier ones to finish.",
  OFFICE_ACTION_LIMIT: "this turn reached its limit of Office actions. Stop and report what was done.",
  OFFICE_WRONG_HOST: "this action belongs to the other Office application and cannot run on this document.",
  OFFICE_NOT_OFFICE_SESSION: "Office actions are only available in a session started from the Office add-in.",
  OFFICE_INVALID_ARGS: "the arguments do not match the action's schema or limits.",
  OFFICE_DEADLINE_TOO_SHORT: "the document pane received the action too late to run it safely. Nothing was changed.",
  OFFICE_DOCUMENT_MISMATCH: "the document pane is bound to a different session. Nothing was changed.",
  OFFICE_DOCUMENT_READ_ONLY: "the document is read-only or protected. Nothing was changed.",
  OFFICE_PARAGRAPH_OUT_OF_RANGE: "the paragraph index is outside the document. Read the outline again.",
  OFFICE_ANCHOR_NOT_FOUND: "the text to change was not found in that paragraph. Read the paragraph again.",
  OFFICE_ANCHOR_AMBIGUOUS: "the text to change appears more than once in that paragraph. Give an occurrence.",
  OFFICE_STYLE_NOT_FOUND: "the style does not exist in this document.",
  OFFICE_TRACKING_UNAVAILABLE: "Word could not record the edit as a tracked change. Nothing was changed.",
  OFFICE_SHEET_NOT_FOUND: "no worksheet has that name. Read the outline again.",
  OFFICE_ADDRESS_INVALID: "the address is not one contiguous range on that sheet.",
  OFFICE_SHAPE_MISMATCH: "the shape of the values does not match the address.",
  OFFICE_RANGE_TOO_LARGE: "the range is larger than one action may write. Nothing was changed.",
  OFFICE_WOULD_OVERWRITE_FORMULA: "the target cells hold formulas. Nothing was changed.",
  OFFICE_FORMULA_REFUSED: "the formula reaches outside this workbook or uses a refused function. Nothing was changed.",
  OFFICE_REVERT_STALE: "the cells changed after the write. Nothing was reverted.",
  OFFICE_API_ERROR: "Office reported an error while running the action.",
}
