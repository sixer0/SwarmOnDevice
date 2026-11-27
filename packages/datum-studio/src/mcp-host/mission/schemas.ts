/**
 * Row 119b: input schemas of the 11 `studio_mission_*` tools (mission contract §8.3 + C57/C71) and the extra
 * arguments of the wrapped `studio_report_*` tools (§8.2).
 *
 * The tool layer checks the top level only (`additionalProperties: false`, types, enums, sizes). The records
 * themselves (`MissionDoc`, `Row`, `Decision`, `Finding`, `SessionLink`) are validated by the store against
 * `studio.mission/v1#/$defs/...` (row 119a, src/store/mission/validate.ts), whose issues come back as
 * `SCHEMA_INVALID {def, issues}`; the C57 records are checked in code by the store (row 119a D2).
 */
import { CHILD_ID_RE, MISSION_ROW_CHILDREN_MAX } from "../../store/mission/plan-rules.ts"
import { CHILD_STATUSES } from "../../store/mission/row-children.ts"

import { MISSION_ID_PATTERN } from "../../data-store/constants.ts"

// The single definition lives in data-store/constants.ts (the store layer must not import mcp-host); re-exported here.
export { MISSION_ID_PATTERN }
export const ROW_ID_PATTERN = "^[1-9][0-9]{0,3}[a-z]?$"
export const ACTOR_PATTERN = "^[a-z0-9][a-z0-9._-]{0,63}$"
const DECISION_ID_PATTERN = "^[UC][1-9][0-9]{0,3}$"
const REQUEST_ID_PATTERN = "^D-[0-9]{1,4}$"

type Schema = Record<string, unknown>

const missionId: Schema = { type: "string", pattern: MISSION_ID_PATTERN, description: "Mission id = the mission folder name, e.g. 2026-11-06_swarm_1_2_0_datum_installer." }
const rowId: Schema = { type: "string", pattern: ROW_ID_PATTERN }
const session: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["ref"],
  properties: {
    client: { type: "string", enum: ["swarm", "claude"], description: "Defaults to this MCP session's agent; another value is refused." },
    ref: { type: "string", minLength: 1, maxLength: 128, description: "Swarm session id (ses_..., 30 characters) or an opaque Claude session ref." },
    role: { type: "string", enum: ["controller", "driver", "viewer"] },
  },
  // 1.2.8 row 31 (H-N12): the agent omits it; an explicit ref other than the calling session is never linked.
  description: "Omit it: Swarm links the calling session itself. Another ref is replaced by the calling one, or SESSION_UNKNOWN.",
}
const actor: Schema = { type: "string", pattern: ACTOR_PATTERN, description: "Declared actor recorded in the event trail (not authenticated, limit L2). Default: this session's agent." }
const dryRun: Schema = { type: "boolean", default: false, description: "Validate and run the write, then roll it back (nothing is stored)." }

/** Arguments every write tool accepts (§8.3). */
const writeCommon: Record<string, Schema> = { session, actor, dryRun }

function obj(properties: Record<string, Schema>, required: string[] = []): Schema {
  return { type: "object", additionalProperties: false, properties, ...(required.length > 0 ? { required } : {}) }
}

// Row 126 (spec mission control §8 G1): + "deliverables". 1.3.7 row 104 (spec B1 7): + "children" (fan-out rows).
const GET_INCLUDE = ["rows", "decisions", "findings", "locks", "reports", "events", "snapshots", "requests", "checkpoints", "messages", "deliverables", "children"] as const
export type GetInclude = (typeof GET_INCLUDE)[number]
// 1.3.7 row 66 (spec D X-04): + "readme" (README.md with the final files by absolute path).
export const EXPORT_FILES = ["blueprint", "status", "decisions", "delegation", "readme"] as const
export type ExportFile = (typeof EXPORT_FILES)[number]

const checkpoint: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["n", "m"],
  properties: { n: { type: "integer", minimum: 0, maximum: 10000 }, m: { type: "integer", minimum: 1, maximum: 10000 }, label: { type: "string", maxLength: 200 } },
  description: "C57 (b): row checkpoint n of m (the agent bar), separate from mission progress (rows done / total).",
}

/**
 * 1.3.7 row 104 (spec B1 7 as amended by RC-5): the tracked children of a fan-out row. Shape and the per-call cap are
 * checked here; the per-row cap (40 over existing + new), moves, NOCASE ids and the evidence check stay in the store
 * (row-children.ts), which refuses them SCHEMA_INVALID at /children or with its own codes.
 */
const children: Schema = {
  type: "array",
  maxItems: MISSION_ROW_CHILDREN_MAX,
  items: {
    type: "object",
    additionalProperties: false,
    required: ["id"],
    properties: {
      id: { type: "string", pattern: CHILD_ID_RE.source },
      label: { type: "string", minLength: 1, maxLength: 300 },
      status: { type: "string", enum: [...CHILD_STATUSES] },
      output: { type: "string", minLength: 1, maxLength: 4000 },
      note: { type: "string", minLength: 1, maxLength: 4000 },
    },
  },
  description: `Fan-out children of this row {id, label?, status?, output?, note?}, at most ${MISSION_ROW_CHILDREN_MAX} per row; applied after the row patch. The row closes done only when every child is done or dropped (CHILDREN_OPEN).`,
}

const rowPatch: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["id"],
  properties: {
    id: rowId,
    add: { type: "object", description: "A new row (studio.mission/v1#/$defs/Row). After approval it needs `decision`." },
    // 1.3.7 row 101 (B5, spec B1 6): re-plan by retire plus add; the store checks it names a row of this mission (row 92).
    replaces: { ...rowId, description: "With add: the row this new row replaces (re-plan after approval; drop the old one)." },
    set: { type: "object", description: "Row fields to change. Structural fields after approval need `decision` (§4.4)." },
    status: { type: "string", enum: ["pending", "running", "needs-review", "blocked", "done", "dropped"] },
    note: { type: "string", maxLength: 4000 },
    // 1.3.3 row 5 (register section 1, C7 item 5): contract only; row 102 gives it its effect (knowledge.reason).
    knowledgeReason: { type: "string", minLength: 1, maxLength: 300, pattern: "^[^\\u0000-\\u001f]+$", description: "One line (1-300 characters): why this row closes without reading the matched library file; stored as the row's knowledge.reason." },
    acquire: { type: "array", maxItems: 16, items: { type: "string", maxLength: 80 }, description: "Shared-resource locks to take (one holder across all missions, §5.4)." },
    release: { type: "array", maxItems: 16, items: { type: "string", maxLength: 80 } },
    retire: {
      type: "array",
      minItems: 1,
      maxItems: 16,
      uniqueItems: true,
      items: { type: "string", minLength: 1, maxLength: 64 },
      description: "Document ids linked to this row (docKey row-<id>-<name>) that it no longer delivers, e.g. an abandoned draft; archived, so the done gate and Deliverables judge only the current ones. Needs note; one live deliverable must stay.",
    },
    checkpoint,
    children,
    // Row 81 (1.2.6, MC-03): a per-patch decision, so one call can add several rows each with its own decision.
    decision: { type: "string", pattern: DECISION_ID_PATTERN, description: "This patch's decision; overrides the call-level decision for this patch only." },
  },
}

const message: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["from", "to", "kind", "text"],
  properties: {
    from: { type: "string", enum: ["controller", "agent", "owner"] },
    to: { type: "string", enum: ["controller", "agent", "owner"] },
    kind: { type: "string", enum: ["report", "instruction", "question"] },
    text: { type: "string", minLength: 1, maxLength: 8000 },
    row: rowId,
  },
  description:
    "C57 (c) message log entry. An owner instruction (C57 d) is {from: owner, to: controller, kind: instruction}: stored as a message, never executed by the store.",
}

/** 1.3.7 row 106 (spec B2 3.1-3.2; store checks: mission-extend.ts assertExtendArgs, row 56). */
const extend: Schema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "reason"],
  properties: {
    kind: { type: "string", enum: ["revise", "extend", "heal"] },
    reason: { type: "string", minLength: 1, maxLength: 1000 },
    targetRev: { type: "string", pattern: "^[B-Z]$" },
    findings: { type: "array", minItems: 1, maxItems: 40, uniqueItems: true, items: { type: "string", minLength: 1, maxLength: 64 }, description: "heal only: the finding ids this heal fixes." },
  },
  description: "Reopen a done mission to draft (with to: draft): revise, extend or heal; targetRev sets the target letter.",
}

/** 1.3.7 row 106 (spec B1 5.3): open `{text, owner, row?, finding?}` or close `{id, status: closed, note, decision?}`. */
const openItem: Schema = {
  type: "object",
  additionalProperties: false,
  properties: {
    text: { type: "string", minLength: 1, maxLength: 1000 },
    owner: { type: "string", enum: ["row", "owner"] },
    row: rowId,
    finding: { type: "string", minLength: 1, maxLength: 64 },
    id: { type: "string", pattern: "^I-[1-9][0-9]{0,4}$" },
    status: { type: "string", enum: ["closed"] },
    note: { type: "string", minLength: 1, maxLength: 4000 },
    decision: { type: "string", pattern: DECISION_ID_PATTERN },
  },
  description: "B4 open item instead of finding: open {text, owner: row|owner, row?, finding?} or close {id, status: closed, note, decision?}. An owner item is closed by the person.",
}

export const MISSION_TOOL_SCHEMAS: Record<string, Schema> = {
  studio_mission_create: obj(
    {
      mission: { type: "object", description: "studio.mission/v1#/$defs/MissionDoc, status draft, no host fields; may include rows, decisions, findings, sessions." },
      ...writeCommon,
    },
    ["mission"],
  ),
  studio_mission_get: obj(
    {
      mission: missionId,
      include: { type: "array", uniqueItems: true, items: { type: "string", enum: [...GET_INCLUDE] }, description: "Default: the whole MissionDoc (rows with reports, decisions, findings, locks)." },
      // Row 126 (spec mission control §8 G3).
      messagesTail: { type: "integer", minimum: 1, maximum: 50, description: "Return `messages` as the newest N messages (ascending seq) instead of the oldest 200." },
      // 1.2.8 row 31 (H-N14, N8-204).
      detail: { type: "boolean", default: false, description: "true: the text also lists every row and its reports." },
    },
    ["mission"],
  ),
  studio_mission_list: obj({
    session: { type: "object", additionalProperties: false, required: ["ref"], properties: { client: { type: "string", enum: ["swarm", "claude"] }, ref: { type: "string", minLength: 1, maxLength: 128 } } },
    status: { type: "array", uniqueItems: true, items: { type: "string", enum: ["draft", "approved", "running", "paused", "done", "cancelled"] } },
    type: { type: "string", maxLength: 64 },
    projectDir: { type: "string", maxLength: 4096 },
    // Row 183 (L36): session refs of this MCP session's client; their linked missions are listed too (union with projectDir).
    sessions: { type: "array", maxItems: 50, uniqueItems: true, items: { type: "string", minLength: 1, maxLength: 128 }, description: "Also list the missions linked to any of these sessions of this agent's client (union with projectDir)." },
    q: { type: "string", minLength: 1, maxLength: 500 },
    take: { type: "integer", minimum: 1, maximum: 200, default: 50 },
    cursor: { type: "string", maxLength: 512 },
  }),
  studio_mission_approve: obj({ mission: missionId, decision: { type: "string", pattern: DECISION_ID_PATTERN, description: "A decision recorded by: user (§2.3)." }, ...writeCommon }, ["mission", "decision"]),
  studio_mission_set_status: obj(
    {
      mission: missionId,
      // 1.3.7 row 106 (spec B2 3.2, RC-8): `draft` only with `extend` (reopen a done mission); the pairing is checked in code.
      to: { type: "string", enum: ["running", "paused", "done", "cancelled", "draft"] },
      decision: { type: "string", pattern: DECISION_ID_PATTERN, description: "Required for cancelled." },
      supersededBy: missionId,
      note: { type: "string", maxLength: 4000 },
      extend,
      quote: { type: "string", minLength: 1, maxLength: 500, description: "With extend: the person's exact chat words that ask for the reopen (at least 12 characters)." },
      ...writeCommon,
    },
    ["mission", "to"],
  ),
  studio_mission_update_row: {
    ...obj({
      mission: missionId,
      rows: { type: "array", minItems: 1, maxItems: 200, items: rowPatch, description: "1-200 row patches applied in order in one job; each patch applies or is refused on its own (results)." },
      messages: { type: "array", minItems: 1, maxItems: 50, items: message, description: "C57 (c)/(d): messages appended after the row patches, in the same job." },
      decision: { type: "string", pattern: DECISION_ID_PATTERN },
      ...writeCommon,
    }),
    required: ["mission"],
    // strictRequired: each branch declares the property it requires
    anyOf: [
      { properties: { rows: { type: "array" } }, required: ["rows"] },
      { properties: { messages: { type: "array" } }, required: ["messages"] },
    ],
  },
  // Row 80 (1.2.6, MC-02): `autonomous` is also accepted at the top level and stored as decision.autonomous.
  studio_mission_record_decision: obj({ mission: missionId, decision: { type: "object", description: "studio.mission/v1#/$defs/Decision {id, by, date, text, rows?, supersedes?, autonomous?}; append-only." }, autonomous: { type: "boolean", description: "Same as decision.autonomous (stored there); if both are given they must be equal (SCHEMA_INVALID /decision/autonomous otherwise)." }, ...writeCommon }, [
    "mission",
    "decision",
  ]),
  // 1.3.7 row 106 (spec B1 5.3): exactly one of `finding` (unchanged) or `item` (B4 open item); the shape is checked in code.
  studio_mission_record_finding: {
    ...obj({ mission: missionId, finding: { type: "object", description: "studio.mission/v1#/$defs/Finding; upsert by id." }, item: openItem, ...writeCommon }, ["mission"]),
    oneOf: [
      { properties: { finding: { type: "object" } }, required: ["finding"] },
      { properties: { item: { type: "object" } }, required: ["item"] },
    ],
  },
  studio_mission_export: obj(
    {
      mission: missionId,
      files: { type: "array", uniqueItems: true, minItems: 1, items: { type: "string", enum: [...EXPORT_FILES] }, description: "Default: all five (§9; readme = README.md linking the final files)." },
      write: { type: "boolean", default: false, description: "Write under <session root>/docs/<mission>/ (studio spec §9.4)." },
      overwrite: { type: "boolean", default: false, description: "Replace existing files (a .bak copy is made first)." },
    },
    ["mission"],
  ),
  studio_mission_request_decision: obj(
    {
      mission: missionId,
      request: {
        type: "object",
        description: "C57 (a): {id D-<n>, question, context? (one line), options[2-8]{id, label, consequence}, recommended?, blockingRows?[], topic?, proposal?, supersedes?[D-<n>]} or {docRevIssue: {letter, document?}} alone. Blocking rows cannot start while it is open.",
        // 1.3.7 row 107 (spec B2 2.4): the two new fields are shaped here; every other field is checked by the store.
        properties: {
          supersedes: { type: "array", minItems: 1, maxItems: 8, uniqueItems: true, items: { type: "string", pattern: REQUEST_ID_PATTERN }, description: "Open requests this one replaces (withdrawn in the same call)." },
          docRevIssue: {
            type: "object",
            additionalProperties: false,
            required: ["letter"],
            properties: {
              letter: { type: "string", pattern: "^[B-Z]$", description: "The issue letter the person asked for." },
              document: { type: "string", pattern: "^[A-Za-z0-9_-]{1,64}$", description: "Document id; omit when the mission has one document." },
            },
            description: "B10 shorthand: Studio builds the issue-letter request (A -> B) and raises the mission's target letter.",
          },
        },
      },
      ...writeCommon,
    },
    ["mission", "request"],
  ),
  studio_mission_answer_decision: obj(
    {
      mission: missionId,
      request: { type: "string", pattern: REQUEST_ID_PATTERN },
      option: { type: "string", maxLength: 32 },
      by: { type: "string", enum: ["user", "controller"] },
      decisionId: { type: "string", pattern: DECISION_ID_PATTERN, description: "The decision to record: U<n> for the user, C<n> for the controller." },
      date: { type: "string", pattern: "^\\d{4}-\\d{2}-\\d{2}$" },
      text: { type: "string", maxLength: 8000 },
      withdraw: { type: "boolean", default: false, description: "Withdraw the open request instead of answering it." },
      // 1.3.7 row 107 (spec B2 2.3-2.4): a person's chat answer linked by the root agent, and a withdraw reason.
      via: { type: "string", enum: ["chat"], description: "chat: the person answered in chat; with by user and quote, no decisionId." },
      quote: { type: "string", minLength: 1, maxLength: 500, description: "The person's exact words from their message (via chat only)." },
      reason: { type: "string", minLength: 1, maxLength: 300, description: "One line: why the request is withdrawn (withdraw only)." },
      ...writeCommon,
    },
    ["mission", "request"],
  ),
  // 1.2.8 row 45 (PROJ-b, N8-143, N8-455): person-only (PERSON_ONLY_MCP_TOOLS hides it from Swarm agents).
  studio_mission_place: obj(
    {
      mission: { type: "string", pattern: MISSION_ID_PATTERN },
      projectDir: { type: "string", maxLength: 4096 },
      decision: { type: "string", pattern: REQUEST_ID_PATTERN },
      tidyMission: { type: "string", pattern: MISSION_ID_PATTERN },
    },
    ["mission", "projectDir", "decision"],
  ),
}

/** §8.1 tool order of the `missions` toolset (9 of §8.3) + the two C57 decision tools (C71). */
export const MISSION_TOOL_NAMES = [
  "studio_mission_create",
  "studio_mission_get",
  "studio_mission_list",
  "studio_mission_approve",
  "studio_mission_set_status",
  "studio_mission_update_row",
  "studio_mission_record_decision",
  "studio_mission_record_finding",
  "studio_mission_export",
  "studio_mission_request_decision",
  "studio_mission_answer_decision",
  "studio_mission_place",
] as const

/** §8.2: arguments the wrappers add to the vendored report tools (stripped before the vendored call). */
export const REPORT_EXTRA_PROPERTIES: Record<string, Record<string, Schema>> = {
  studio_report_template: { row: { ...rowId, description: "Mission row: fills mission:, docKey: row-<row>, TaskRef: <row> and Owner: <row agent>. Needs mission." } },
  studio_report_check: { row: { ...rowId, description: "Mission row (docKey row-<row>); the mission checks of §6.2 are reported as issues." } },
  studio_report_submit: {
    row: { ...rowId, description: "Mission row: docKey defaults to row-<row>; both given must agree. TaskRef must equal the row id." },
    session,
  },
  studio_report_update: { session },
  studio_report_refresh: {},
}
