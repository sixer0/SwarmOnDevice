/**
 * Swarm 1.3.7 row 29: the A5 plan-validation contract and the mission-integrity constants (no logic).
 *
 * Source: masterplan/01_specs_reconciliation.md section 1.2 ("Constants (row 29, plan-rules.ts)") and 1.3 (PV-01..PV-10
 * as SB1 2.2, PV-09 amended by RC-16), RC-5 (one child id pattern, one cap of 40), RC-23 (the three thresholds live
 * here), BC-14. Rule logic is `plan-validate.ts` (row 51); the agent guide (row 94) imports the texts.
 *
 * Layering: the store never imports `mcp-host`. `THINKER_AGENTS` and `APPROVAL_EXCLUDED_MARKS` are therefore copies, and
 * the row 29 test pins them equal to `AGENT_TIERS` (`mcp-host/mission/row-defaults.ts`) and to `DOC_REV_ISSUE_MARK` /
 * `LABELS_CHECK_MARK` (a test may import across layers).
 */
import type { RowKind } from "./types.ts"

/** Written as `detail.plan` on each `row-add` event; the B2 output gate tells 1.3.7-planned rows from 1.3.6 rows by it. */
export const PLAN_RULES_VERSION = 1

/** The agent of every `gate` row (PV-07; `fillRow` default for kind gate, I48-7). */
export const GATE_AGENT = "controller"

/** Agents that keep the thinker tier (PV-08). Equal to the `thinker` entries of `AGENT_TIERS` (test-pinned). */
export const THINKER_AGENTS = ["planner", "analyst", "architect", "verifier"] as const

/** PV-08: these model tiers are refused for a thinker agent (`thinker` and `inherit` pass). */
export const THINKER_REFUSED_TIERS = ["worker", "worker-fast"] as const

/**
 * PV-06 lexicon: lower-case whole word in a row title -> the agent the title names. A title with no role word, or with
 * words of two different agents, is not judged. "review" maps to verifier only when the row kind is not `review`
 * (`ROLE_WORD_FREE_KIND`: a review row's agent is free).
 */
export const ROLE_WORDS: Readonly<Record<string, string>> = Object.freeze({
  verifier: "verifier",
  verifikasi: "verifier",
  verify: "verifier",
  tinjau: "verifier",
  review: "verifier",
  architect: "architect",
  arsitek: "architect",
  arsitektur: "architect",
  analyst: "analyst",
  analisis: "analyst",
  analysis: "analyst",
  research: "researcher",
  riset: "researcher",
  researcher: "researcher",
  explore: "explore",
  jelajah: "explore",
  collect: "data-collector",
  kumpulkan: "data-collector",
  collector: "data-collector",
  planner: "planner",
  rencana: "planner",
  coder: "coder",
  kode: "coder",
  implement: "coder",
  implementasi: "coder",
  writer: "document-writer",
  penulis: "document-writer",
  naskah: "document-writer",
})
/** PV-06: the word "review" is not judged on a row of this kind. */
export const ROLE_WORD_FREE_KIND: RowKind = "review"

/** PV-03: a `draft` row whose title matches is a figure row. */
export const FIGURE_WORDS = /\b(figur|figure|gambar|diagram|flowchart|erd)\b/i
/**
 * FX-8 (C77 L-2): a `draft` row whose title also names the narrative ("narrative then figure per id", enterprise-mission
 * section 3 S7) writes the narrative and its figure in the same child (skill D-4), so it is not a figure row for PV-03:
 * there is no separate narrative row to pair it with. A title naming a figure only is judged as before.
 */
export const NARRATIVE_WORDS = /\b(narrative|narasi)\b/i
/** PV-03: pair key = the first match, groups 1 and 2 lower-cased and joined ("Bab 13" -> "bab13", "F-3" -> "f3"). */
export const PAIR_KEY = /\b(bab|chapter|fungsi|function|F)[\s-]?(\d+[a-z]?)\b/i

/** B1: an option id that approves (`approve`, `approve-b`, `approve-full`, `approve-defaults`). */
export const APPROVE_OPTION_RE = /^approve/
/**
 * FX-8 (C77 F-4): the option id that marks a decision request as the S0 scope question (enterprise-mission section 1:
 * options `scope-accept` and `scope-revise`). One such request may be open per mission (SCOPE_OPEN).
 */
export const SCOPE_ACCEPT_OPTION = "scope-accept"
/** B1: a topic-NULL request whose context starts with one of these is not an approval request (carrier requests). */
/** 1.3.8 row 92b (spec MC 2.7, K-17): context prefix of a mission handover request (`mission_handover session=<id>`). */
export const MISSION_HANDOVER_MARK = "mission_handover "
export const APPROVAL_EXCLUDED_MARKS = ["doc_rev_issue ", "labels_verified ", MISSION_HANDOVER_MARK] as const

/** B5: after approval a row set holding one of these fields is refused (`ROW_REWRITE_REFUSED`); `retire-add.ts` imports it. */
export const REWRITE_LOCKED_FIELDS = ["agent", "title", "output", "phase", "kind"] as const
export type RewriteLockedField = (typeof REWRITE_LOCKED_FIELDS)[number]

/** A4 / RC-5: a fan-out child id, stored as given, unique case-insensitively (0012 `COLLATE NOCASE`). */
export const CHILD_ID_RE = /^[A-Za-z0-9][A-Za-z0-9-]{0,39}$/
/** RC-5: children per row (tool array maxItems; over the cap: SCHEMA_INVALID at /children). A HYPOTHESIS value. */
export const MISSION_ROW_CHILDREN_MAX = 40

/** D2 flag `fastClose`: a row closed done less than this after it started (10 s). */
export const FAST_CLOSE_MS = 10_000
/** D2 flag `stuckRunning`: a running row with no activity for longer than this (30 min). */
export const STUCK_RUNNING_MS = 1_800_000
/** B6: a mission holder whose `lastSeen` is older than this is reported `stale` (6 h, a design value); 1.3.8 row 92b: then the next root session that writes takes the mission over. */
export const MISSION_LEASE_STALE_MS = 21_600_000

/** A5 rule kinds. Edit kinds write files or documents; close kinds check or merge work. */
export const EDIT_KINDS = ["draft", "fix", "implementation", "spec", "synthesis"] as const satisfies readonly RowKind[]
export const CLOSE_KINDS = ["gate", "synthesis", "release", "publish"] as const satisfies readonly RowKind[]

/** The store code thrown once for all refuse-level issues of one call (row 33 adds it to `STORE_ERROR_CODES`). */
/** @internal test seam */
export const PLAN_INVALID = "PLAN_INVALID"
/** `PLAN_INVALID.details.rules` holds at most this many entries, then `details.more`. */
export const PLAN_INVALID_RULES_MAX = 20
/** Reply text: at most this many warning lines, then "N more (data.planWarnings)". */
export const PLAN_WARNING_LINES_MAX = 6

export const PLAN_RULE_IDS = ["PV-01", "PV-02", "PV-03", "PV-04", "PV-05", "PV-06", "PV-07", "PV-08", "PV-09", "PV-10", "PV-11"] as const

/** 1.3.7 G-14d PV-11 (collection delta 6): agents whose rows look like collection work. */
export const PV11_COLLECTION_AGENTS = ["data-collector", "researcher", "vendor-crawler-specialist"] as const
/** PV-11: agents whose rows look like analysis work; `analyst` only with a PV11_ANALYST_TITLE role word in the title. */
export const PV11_ANALYSIS_AGENTS = ["data-analyst", "market-analyst"] as const
export const PV11_ANALYST_TITLE = /\b(data|market)[- ]analyst\b/i
export type PlanRuleId = (typeof PLAN_RULE_IDS)[number]
type PlanRuleLevel = "refuse" | "warn"

export interface PlanIssue {
  rule: PlanRuleId
  level: PlanRuleLevel
  rows: string[]
  message: string
}

interface PlanRuleDef {
  id: PlanRuleId
  /** Level for a sent value. */
  level: PlanRuleLevel
  /** Store code when the level is refuse; warnings carry none (they land in `planWarnings[]`). */
  code: typeof PLAN_INVALID | null
  /** PV-09: level when the row's output was filled by the defaults normaliser. */
  defaultedLevel?: PlanRuleLevel
  /** PV-10: judged on create only. */
  createOnly?: true
  /** Re-checked on `set` of the subject row while the mission is draft (SB1 2.1). */
  onSet: boolean
  /** Agent-facing message templates; `{name}` is filled in by plan-validate. */
  messages: Readonly<Record<string, string>>
}

const refuse = { level: "refuse", code: PLAN_INVALID } as const
const warn = { level: "warn", code: null } as const

/** PV-01..PV-10 (SB1 2.2, REC 1.3). Refuse: PV-02, PV-07, PV-08, PV-09 (sent output); all others warn. */
export const PLAN_RULES: Readonly<Record<PlanRuleId, PlanRuleDef>> = Object.freeze({
  "PV-01": {
    id: "PV-01",
    ...warn,
    onSet: false,
    messages: { default: "rows {rows} lead to no gate, synthesis, release or publish row (no :B path); their work is never checked or merged. Add a :B dependency from a gate or synthesis row." },
  },
  "PV-02": {
    id: "PV-02",
    ...refuse,
    onSet: false,
    messages: { default: "row {row} (synthesis) depends :C on row {dep} ({kind}); a synthesis row merges finished work, so its dependencies are :B, or :C on a spec row only." },
  },
  "PV-03": {
    id: "PV-03",
    ...warn,
    onSet: false,
    messages: {
      default: "figure row {row} has no :B dependency on the narrative row of the same chapter or function ({key}); draw the figure after the text it illustrates.",
      noKey: "figure row {row} names no chapter or function (bab N / F-N); it cannot be paired with its narrative row.",
    },
  },
  "PV-04": {
    id: "PV-04",
    ...warn,
    onSet: false,
    messages: { default: "publish row {row} does not follow {rows} by :B; a publish must come after the last edit and its render or release row." },
  },
  "PV-05": {
    id: "PV-05",
    ...warn,
    onSet: false,
    messages: { default: "rows {rows} write files or documents but declare no ownership; two writers may meet in one wave." },
  },
  "PV-06": {
    id: "PV-06",
    ...warn,
    onSet: true,
    messages: { default: 'row {row} title says "{word}" ({expected}) but agent is {agent}; assign the agent the title names, or retitle the row.' },
  },
  "PV-07": {
    id: "PV-07",
    ...refuse,
    onSet: true,
    messages: { default: "row {row} is a gate (a person's approval point); its agent is controller, not {agent}. Gates are opened with studio_mission_request_decision by the controller." },
  },
  "PV-08": {
    id: "PV-08",
    ...refuse,
    onSet: true,
    messages: { default: "row {row}: {agent} works on the thinker tier (design, analysis and verification keep their tier); model.tier {tier} is refused. Omit model to get the default." },
  },
  "PV-09": {
    id: "PV-09",
    ...refuse,
    defaultedLevel: "warn",
    onSet: true,
    messages: {
      default: "row {row} output names no file or document this mission can check: give docs/{mission}/NN_<folder>/<file>, a docKey row-{row}-<name>, the work report docKey row-{row}, a register file docs/00_register/<file>, or a Studio document id; prose is not checkable at done.",
      defaulted: "row {row} has no declared output; done will close on a note only and is flagged unproven.",
    },
  },
  "PV-10": {
    id: "PV-10",
    ...warn,
    createOnly: true,
    onSet: false,
    messages: { default: "project.dir {dir} is inside a docs folder; mission files will land in docs/.../docs/{mission}/. Use the project root as project.dir." },
  },
  // 1.3.7 G-14d (U16, U17; collection delta 6; register G rev 2): warning only, never a refusal; on create and add.
  "PV-11": {
    id: "PV-11",
    ...warn,
    onSet: false,
    messages: { default: "row {row} looks like {work} work in a project with a database; add resource project-database:{marker}, or ignore if the row is narrative only" },
  },
})
