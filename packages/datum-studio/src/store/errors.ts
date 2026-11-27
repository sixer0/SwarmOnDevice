/**
 * Store error codes (spec §10): new STORE_* codes plus kept Studio codes.
 * `StoreError.code` is stable; the message is for logs, never shown raw to a user.
 */
export const STORE_ERROR_CODES = [
  "STORE_LOCKED",
  "STORE_FTS5_MISSING",
  "STORE_TX_TIMEOUT",
  "STORE_TX_CLOSED",
  "STORE_NESTED_TX",
  "STORE_BUSY",
  "STORE_CLOSED",
  "STORE_ROOT_INVALID",
  "STORE_SCHEMA_NEWER",
  "STORE_MIGRATION_FAILED",
  // 1.3.3 row 81 (ST-11): revertMigration refuses (no reverse step, not the newest, data loss not accepted).
  "STORE_MIGRATION_IRREVERSIBLE",
  "TEMPLATE_READ_ONLY",
  "TEMPLATE_VERSION_CONFLICT",
  "REVISION_IMMUTABLE",
  "TEMPLATE_VERSION_IMMUTABLE",
  "DOC_BLOCK_IMMUTABLE",
  "DOC_KEY_TAKEN",
  "DOC_NUMBER_TAKEN",
  "ALREADY_EXISTS",
  "INTEGRITY_MISMATCH",
  "OUTPUT_EXISTS",
  "CONSTRAINT",
  "NOT_IMPLEMENTED",
  "BASE_CONFLICT",
  "NOT_FOUND",
  "SCHEMA_INVALID",
  "PATH_OUTSIDE_ROOT",
  // row 119a: mission contract refusals (masterplan/01_specs_mission_contract.md §6.2, §13) and the C57 entities
  "MISSION_REQUIRED",
  "MISSION_NOT_FOUND",
  "MISSION_ID_TAKEN",
  "MISSION_NOT_APPROVED",
  "MISSION_PAUSED",
  "MISSION_CLOSED",
  "MISSION_TYPE_UNKNOWN",
  "MISSION_TYPE_LOCKED",
  "MISSION_TYPE_IMMUTABLE",
  "MISSION_TYPE_CHANGED",
  "PHASE_UNKNOWN",
  "KIND_NOT_ALLOWED",
  "ROW_UNKNOWN",
  "ROW_ID_TAKEN",
  "ROW_CLOSED",
  "DOC_KEY_MISMATCH",
  "DEP_SELF",
  "DEP_UNKNOWN",
  "DEP_CYCLE",
  "DEP_DROPPED",
  "DEP_NOT_DONE",
  "STATUS_TRANSITION",
  "DECISION_REQUIRED",
  "DECISION_UNKNOWN",
  "APPROVAL_NEEDS_USER_DECISION",
  "AUTONOMOUS_MODE_OFF",
  "DECISION_ID_TAKEN",
  "DECISION_IMMUTABLE",
  "LOCK_HELD",
  "LOCK_NOT_HELD",
  "MISSION_ROWS_OPEN",
  "MISSION_EMPTY",
  "SUPERSEDE_TARGET",
  "FIELD_READ_ONLY",
  "REPORT_NOT_IN_MISSION",
  "SNAPSHOT_IMMUTABLE",
  "EVENT_IMMUTABLE",
  "DECISION_REQUEST_ID_TAKEN",
  "DECISION_REQUEST_UNKNOWN",
  "DECISION_REQUEST_CLOSED",
  "DECISION_PENDING",
  "OPTION_UNKNOWN",
  "CHECKPOINT_IMMUTABLE",
  "MESSAGE_IMMUTABLE",
  // row 149: output verification (masterplan/01_specs_output_verification.md §5, §7.3; C130). OUTPUT_UNVERIFIED is row 155's refusal.
  "VERIFY_SHA_MISMATCH",
  "VERIFY_STATE_INVALID",
  "VERIFY_REPORT_TOO_LARGE",
  "OUTPUT_UNVERIFIED",
  // row 174 (C218 F146b-3): studio_mission_update_row `retire` refused (not a live deliverable of the row, or none would stay).
  "DELIVERABLE_NOT_RETIRABLE",
  // 1.2.8 row 39 (MEM-e, N8-013): a Swarm `done` close while the project memory has no index entry for the mission.
  "MEMORY_INDEX_MISSING",
  // 1.2.8 row 45 (PROJ-b, N8-145): studio_mission_place / setProjectDir without an answered placement or tidy decision.
  "PLACE_DECISION_UNANSWERED",
  // 1.2.9 row 50 (AC-C01, S9-06, N9-001): insertDecision refuses a by: user decision without an attested request.
  "SESSION_NOT_ATTESTED",
  // 1.3.3 row 6 (register section 2): raisers are rows 70, 102, 68, 61/62.
  "DELIVERABLE_NOT_IN_PROJECT",
  "KNOWLEDGE_NOT_CONSULTED",
  "PROJECT_UNWRITABLE",
  "LABELS_VERIFIED_PERSON_ONLY",
  // 1.3.5 row 20 (T-15, register 10.2): a row whose output names its own docKey row-<id>-<name> and no document of
  // the mission carries it (needs-review and done, output gate on).
  "DELIVERABLE_NOT_BOUND",
  // 1.3.5 row RV-4 (spec 04 §1.6.1, U17): an agent write changed the issue letter (meta.rev); store-bridge/doc-rev.ts.
  "DOC_REV_PERSON_ONLY",
  // 1.3.7 row 144 (register 1.2, RC-13; specs SB1 11, SB2 5, SA 4.5): mission integrity, sync and revision refusals.
  // Details shapes: StoreErrorDetails1_3_7 below. Next-call hints are row 68; raisers are rows 29-61, 44, 83, 107.
  "PLAN_INVALID",
  "APPROVE_BY_SUBAGENT",
  "APPROVAL_REQUEST_OPEN",
  "APPROVAL_ANSWER_NOT_APPROVE",
  "DECISION_CLAIMS_PERSON",
  "DONE_WITHOUT_START",
  "OUTPUT_MISSING",
  "OUTPUT_STALE",
  "ROW_REWRITE_REFUSED",
  "DECISION_REQUEST_OVERLAP",
  "DOC_REV_TARGET_OPEN",
  "CHAPTER_INCOMPLETE",
  "EXTEND_NEEDS_USER_DECISION",
  "CHAT_ANSWER_REFUSED",
  "CHILDREN_OPEN",
  "OPEN_ITEM_CLOSED",
  "EXTENSION_CLOSED",
  // 1.3.7 FX-8 (C77, row 120 F-2 and F-4): after register 1.2, so STORE_ERROR_CODES_1_3_7 (the register pin) is unchanged.
  // GATE_UNDECIDED: a gate row's done without the person's answer to a request naming it (mission-store closeChecks).
  // SCOPE_OPEN: a second scope request (option scope-accept) without supersedes (decision-sync openRequest).
  "GATE_UNDECIDED",
  "SCOPE_OPEN",
  "DATA_COLLECTION_NOT_STORED", // 1.3.7 G-14b (C86 D-1, register G rev 2 #49): row-done refusal raised by G-14c (U16)
  "ANALYSIS_WITHOUT_QUERY", // 1.3.7 G-14b (C86 D-1, register G rev 2 #50): row-done refusal raised by G-14d (U17)
  "DATA_CHECK_NOT_CLEAN", // 1.3.7 G-14b (C86 D-1, CD-7, register G rev 2 #51): row-done refusal raised by G-14d
  // 1.3.8 row 52 (register 4.1 N-01, MC): a write to a mission held by another root session; raisers are rows 92 (store), 93 (MCP).
  "MISSION_HELD",
] as const

/** 1.3.7 FX-8 (C77): store codes added after register 1.2; reason tokens of GATE_UNDECIDED. */
/** @internal test seam */
export const STORE_ERROR_CODES_FX8 = ["GATE_UNDECIDED", "SCOPE_OPEN"] as const
export const GATE_UNDECIDED_REASONS = ["no-request", "request-open", "not-answered-by-person"] as const

/** 1.3.8 row 52 (register 4.1 N-04): the store codes new in 1.3.8, in register order (pinned by rel138-store-error-codes). */
/** @internal test seam */
export const STORE_ERROR_CODES_1_3_8 = ["MISSION_HELD"] as const satisfies readonly StoreErrorCode[]

/** 1.3.8 row 52 (register 4.1 N-02): `details.reason` of MISSION_HELD. */
/** @internal test seam */
export const MISSION_HELD_REASONS = ["other-root-session", "caller-unproven"] as const

/** 1.3.7 row 144: the store codes new in 1.3.7, in register 1.2 order (the row 144 test pins this list). */
/** @internal test seam */
export const STORE_ERROR_CODES_1_3_7 = [
  "PLAN_INVALID",
  "APPROVE_BY_SUBAGENT",
  "APPROVAL_REQUEST_OPEN",
  "APPROVAL_ANSWER_NOT_APPROVE",
  "DECISION_CLAIMS_PERSON",
  "DONE_WITHOUT_START",
  "OUTPUT_MISSING",
  "OUTPUT_STALE",
  "ROW_REWRITE_REFUSED",
  "DECISION_REQUEST_OVERLAP",
  "DOC_REV_TARGET_OPEN",
  "CHAPTER_INCOMPLETE",
  "EXTEND_NEEDS_USER_DECISION",
  "CHAT_ANSWER_REFUSED",
  "CHILDREN_OPEN",
  "OPEN_ITEM_CLOSED",
  "EXTENSION_CLOSED",
] as const satisfies readonly StoreErrorCode[]

/** Register 1.2 reason tokens (SEC R-04/R-05/R-06/R-10/R-12, RC-5). */
/** @internal test seam */
export const CHAT_ANSWER_REFUSED_REASONS = [
  "subagent",
  "quote-not-verified",
  "quote-mismatch",
  "quote-before-request",
  "person-only-request",
  "approval-by-chat",
  "gate-by-chat",
  "quote-ambiguous",
  "quote-reused",
] as const
/** @internal test seam */
export const EXTEND_NEEDS_USER_DECISION_REASONS = [
  "subagent",
  "no-person-proof",
  "quote-mismatch",
  "quote-before-close",
  "quote-too-short",
  "not-linked",
  "quote-reused", // Swarm 1.3.7 IP-4 (C48): row 106 refuseReusedQuote; next-call hint added by row 66
] as const
/** @internal test seam */
export const DOC_REV_TARGET_OPEN_REASONS = ["no-request", "request-open", "not-issued"] as const
/** @internal test seam */
export const OUTPUT_MISSING_CAUSES = ["missing", "link", "not-file", "empty", "document", "document-foreign"] as const
/** @internal test seam */
export const CHILDREN_OPEN_REASONS = ["open", "all-dropped"] as const

/**
 * `details` of each 1.3.7 code, as the raisers build them (SB1 2-7, SB2 2.3/4.3/5, SA 4.5). Type aliases, not
 * interfaces, so each shape stays assignable to the `Record<string, unknown>` that StoreError takes.
 * OPEN_ITEM_CLOSED and EXTENSION_CLOSED come from a trigger and carry no details.
 * @internal test seam
 */
export type StoreErrorDetails1_3_7 = {
  PLAN_INVALID: { rules: { rule: string; rows: string[]; message: string }[]; more?: number }
  APPROVE_BY_SUBAGENT: { mission?: string; decision?: string }
  APPROVAL_REQUEST_OPEN: { requests: string[] }
  APPROVAL_ANSWER_NOT_APPROVE: { request: string; option: string; latest?: true; mission?: string; decision?: string; reason?: "not-an-approval-request" | "not-host-card" }
  DECISION_CLAIMS_PERSON: { decision: string; requests: string[] }
  DONE_WITHOUT_START: { row: string }
  // 1.3.7 G-14d (C103 ISSUE-2): an F4 `data:` token (output-gate.ts `dataEvidence`) names `evidence` and one of the
  // G-14b causes (`DATA_EVIDENCE_CAUSES` there, spelled here so this module imports nothing from the gate).
  OUTPUT_MISSING:
    | { row: string; path?: string; documentId?: string; cause: (typeof OUTPUT_MISSING_CAUSES)[number] }
    | { row: string; evidence: string; cause: "data-record" | "data-foreign" | "data-unavailable" }
  OUTPUT_STALE:
    | { row: string; path: string; modifiedAt: number; startedAt: number }
    | { row: string; documentId: string; revisionNo: number; startRevision: number }
    | { row: string; evidence: string; recordedAt: number; startedAt: number }
  ROW_REWRITE_REFUSED: { row: string; fields: string[] }
  DECISION_REQUEST_OVERLAP: { mission: string; request: string; overlap: string[]; fix: "supersedes" }
  DOC_REV_TARGET_OPEN: {
    mission: string
    target: string
    document?: string
    letter?: string
    reason: (typeof DOC_REV_TARGET_OPEN_REASONS)[number]
    request?: string
  }
  CHAPTER_INCOMPLETE: { chapters: { chapter: string; rule: string }[] }
  EXTEND_NEEDS_USER_DECISION: { reason: (typeof EXTEND_NEEDS_USER_DECISION_REASONS)[number]; mission?: string }
  CHAT_ANSWER_REFUSED: { reason: (typeof CHAT_ANSWER_REFUSED_REASONS)[number]; request?: string }
  CHILDREN_OPEN: { row: string; open: string[]; more?: number; reason?: (typeof CHILDREN_OPEN_REASONS)[number] }
  OPEN_ITEM_CLOSED: undefined
  EXTENSION_CLOSED: undefined
}

/*
 * 1.3.9 detail shapes (reconciliation 7.3, names register addendum): no new code, only detail fields.
 * `reason: "backfill"` and `requests` (open approval request ids of the current draft period) ride on the
 * refusals of a draft backfill mission (MC B5); `not-draft` is RC-A; `reserved` is RC-B.
 * The fields, all optional (row 109b, 107 ISSUE 2: the former `StoreErrorDetails1_3_9` type had no reader and
 * typed no raiser, so it is kept as text, not as an unchecked export):
 * - APPROVAL_NEEDS_USER_DECISION: mission, decision, by, requests (string[]),
 *   reason "person-asked" | "unattested" | "extension" | "stale-decision" | "backfill"
 * - DECISION_REQUIRED, SESSION_NOT_ATTESTED: mission, reason "backfill", requests
 * - MISSION_NOT_APPROVED: mission, row, reason "backfill", requests
 * - MISSION_CLOSED: mission, status, reason "not-draft"
 * - SCHEMA_INVALID: field, reason "reserved"
 */

export type StoreErrorCode = (typeof STORE_ERROR_CODES)[number]

export class StoreError extends Error {
  readonly code: StoreErrorCode
  readonly details: Record<string, unknown> | undefined
  constructor(code: StoreErrorCode, message: string, details?: Record<string, unknown>, cause?: unknown) {
    super(`${code}: ${message}`, cause === undefined ? undefined : { cause })
    this.name = "StoreError"
    this.code = code
    this.details = details
  }
}

export function isStoreError(e: unknown, code?: StoreErrorCode): e is StoreError {
  return e instanceof StoreError && (code === undefined || e.code === code)
}

/** Trigger messages of migration 0003; longer names first so no code matches inside another. */
const MISSION_TRIGGER_CODES: readonly StoreErrorCode[] = [
  "DECISION_REQUEST_CLOSED",
  "MISSION_TYPE_IMMUTABLE",
  "MISSION_TYPE_LOCKED",
  "CHECKPOINT_IMMUTABLE",
  "DECISION_IMMUTABLE",
  "SNAPSHOT_IMMUTABLE",
  "MESSAGE_IMMUTABLE",
  "EVENT_IMMUTABLE",
  // 1.3.7 row 144: RAISE(ABORT, '<CODE>') of the migration 0012 triggers (SB1 8.1, SB2 7, RC-13)
  "OPEN_ITEM_CLOSED",
  "EXTENSION_CLOSED",
  "KIND_NOT_ALLOWED",
  "MISSION_CLOSED",
  "PHASE_UNKNOWN",
]

/** Map a raw SQLite error (bun SQLiteError or node:sqlite Error) to a StoreError. */
export function mapSqliteError(e: unknown): unknown {
  if (e instanceof StoreError) return e
  const msg = e instanceof Error ? e.message : String(e)
  const pick = (code: StoreErrorCode) => new StoreError(code, msg, undefined, e)
  if (msg.includes("REVISION_IMMUTABLE")) return pick("REVISION_IMMUTABLE")
  if (msg.includes("TEMPLATE_VERSION_IMMUTABLE")) return pick("TEMPLATE_VERSION_IMMUTABLE")
  if (msg.includes("DOC_BLOCK_IMMUTABLE")) return pick("DOC_BLOCK_IMMUTABLE")
  // row 119a: RAISE(ABORT, '<CODE>') messages of migration 0003 triggers
  for (const code of MISSION_TRIGGER_CODES) if (msg.includes(code)) return pick(code)
  if (msg.includes("UNIQUE constraint failed: mission.id")) return pick("MISSION_ID_TAKEN")
  if (msg.includes("UNIQUE constraint failed: mission_row.mission_id, mission_row.row_id")) return pick("ROW_ID_TAKEN")
  if (msg.includes("UNIQUE constraint failed: mission_decision.mission_id, mission_decision.decision_id")) return pick("DECISION_ID_TAKEN")
  if (msg.includes("UNIQUE constraint failed: mission_decision_request.mission_id")) return pick("DECISION_REQUEST_ID_TAKEN")
  if (msg.includes("UNIQUE constraint failed: mission_lock.resource")) return pick("LOCK_HELD")
  if (/database is locked|SQLITE_BUSY/i.test(msg)) return pick("STORE_BUSY")
  // row 149: the 0004 table CHECK (a verified record with any FAIL/UNKNOWN), before the generic CHECK mapping
  if (msg.includes("CHECK constraint failed") && msg.includes("state = 'unverified'")) return pick("VERIFY_STATE_INVALID")
  if (msg.includes("UNIQUE constraint failed: document.mission_folder, document.mission_doc_key")) return pick("DOC_KEY_TAKEN")
  if (msg.includes("UNIQUE constraint failed: document.doc_number")) return pick("DOC_NUMBER_TAKEN")
  if (msg.includes("UNIQUE constraint failed")) return pick("ALREADY_EXISTS")
  if (msg.includes("CHECK constraint failed") || msg.includes("NOT NULL constraint failed")) return pick("SCHEMA_INVALID")
  if (msg.includes("FOREIGN KEY constraint failed")) return pick("CONSTRAINT")
  return e
}
