/**
 * Swarm 1.3.7 row 51: A5 plan validation, the logic over the PV-01..PV-10 contract of `plan-rules.ts` (row 29).
 *
 * Source: masterplan/01_specs_b_mc_integrity.md section 2.1 (signature and the five rules of the call) and 2.2 (rule
 * table), as amended by masterplan/01_specs_reconciliation.md section 1.3 / RC-16 (PV-09 accepts F1R
 * `docs/00_register/...`), OQ-10 (a defaulted output warns, it is not refused) and OQ-11 (PV-05 stays warn).
 * The defects the rules target are D1-D8 and O1-O7 of docs/2026-11-23_swarm_1_3_7_plan/02_audit_enterprise_mission.md.
 *
 * Pure: no store, no clock, no file system. The store (`insertRows`, `setRow`) builds the input and throws
 * `PLAN_INVALID` once with `planInvalidDetails(...)`; the MCP host shows `planWarningLines(...)`. Not wired here.
 *
 * Back-compat (rule 1 of SB1 2.1): an issue is reported only when one of its rows was created or changed by this call
 * (`subject`), so a plan stored by 1.3.6 is never refused for rows the caller did not touch.
 */
import type { DepEdge } from "./derive.ts"
import { parseRowOutput, projectDatabaseRoles } from "./output-target.ts"
import {
  CLOSE_KINDS,
  EDIT_KINDS,
  FIGURE_WORDS,
  GATE_AGENT,
  NARRATIVE_WORDS,
  PAIR_KEY,
  PLAN_INVALID_RULES_MAX,
  PLAN_RULE_IDS,
  PLAN_RULES,
  PLAN_WARNING_LINES_MAX,
  PV11_ANALYSIS_AGENTS,
  PV11_ANALYST_TITLE,
  PV11_COLLECTION_AGENTS,
  ROLE_WORD_FREE_KIND,
  ROLE_WORDS,
  THINKER_AGENTS,
  THINKER_REFUSED_TIERS,
  type PlanIssue,
  type PlanRuleId,
} from "./plan-rules.ts"
import type { RowKind, RowOwnership, RowStatus } from "./types.ts"

/** The row fields the rules read (a stored `MissionRow` or a new `MissionRowInput` both fit). */
export interface PlanRow {
  id: string
  phase: string
  kind: RowKind
  title: string
  agent: string
  output: string
  status: RowStatus
  model?: { tier: string; reason?: string }
  ownership?: RowOwnership
  /** 1.3.7 G-14d PV-11: the row's `resources` list or its stored JSON text (project-database markers). */
  resources?: unknown
}

/** Which call is validated: `create` also judges PV-10; `set` (draft) judges only the `onSet` rules PV-06..PV-09. */
export type PlanCallMode = "create" | "add" | "set"

/** @internal test seam */
export interface PlanInput {
  /** Phase order of the mission type (`MissionTypeDoc.phases`). */
  type: { phases: ReadonlyArray<{ id: string; order: number }> }
  /**
   * 1.3.7 G-14d PV-11: `hasDatabase` = the project folder holds `docs/00_register/data/project.sqlite` (the store asks
   * its data reader, as PV-10 receives the directory). Absent or false: PV-11 is silent.
   */
  mission: { id: string; projectDir: string; hasDatabase?: boolean }
  /** Every row after the write (stored + new); `dropped` rows are skipped here. */
  rows: readonly PlanRow[]
  deps: readonly DepEdge[]
  /** Ids of rows created or changed by this call. */
  subject: ReadonlySet<string>
  /** Rows whose output was filled by the defaults normaliser (`MissionWriteOptions.planDefaults.outputs`). */
  defaulted: ReadonlySet<string>
  /** Default `add` (create and addRow share `insertRows`; the store passes `create` on create). */
  mode?: PlanCallMode
}

const EDIT = new Set<string>(EDIT_KINDS)
const CLOSE = new Set<string>(CLOSE_KINDS)
const THINKERS = new Set<string>(THINKER_AGENTS)
const REFUSED_TIERS = new Set<string>(THINKER_REFUSED_TIERS)

function fill(template: string, vars: Readonly<Record<string, string>>): string {
  return template.replace(/\{(\w+)\}/g, (all, name: string) => (name in vars ? vars[name]! : all))
}

function issue(rule: PlanRuleId, rows: string[], vars: Record<string, string>, message = "default", level = PLAN_RULES[rule].level): PlanIssue {
  return { rule, level, rows, message: fill(PLAN_RULES[rule].messages[message]!, vars) }
}

/** Row id order: numeric part, then the letter suffix ("2" < "10" < "10a"). */
function byRowId(a: string, b: string): number {
  const na = parseInt(a, 10)
  const nb = parseInt(b, 10)
  if (na !== nb && !Number.isNaN(na) && !Number.isNaN(nb)) return na - nb
  return a < b ? -1 : a > b ? 1 : 0
}

interface Graph {
  live: Map<string, PlanRow>
  /** dep -> rows that depend on it by :B (forward). */
  dependents: Map<string, string[]>
  /** row -> its :B deps. */
  bDeps: Map<string, string[]>
  /** row -> its deps with kind. */
  deps: Map<string, DepEdge[]>
}

function graphOf(input: PlanInput): Graph {
  const live = new Map<string, PlanRow>()
  for (const r of input.rows) if (r.status !== "dropped") live.set(r.id, r)
  const dependents = new Map<string, string[]>()
  const bDeps = new Map<string, string[]>()
  const deps = new Map<string, DepEdge[]>()
  for (const d of input.deps) {
    if (!live.has(d.row) || !live.has(d.dep)) continue
    deps.set(d.row, [...(deps.get(d.row) ?? []), d])
    if (d.kind !== "B") continue
    dependents.set(d.dep, [...(dependents.get(d.dep) ?? []), d.row])
    bDeps.set(d.row, [...(bDeps.get(d.row) ?? []), d.dep])
  }
  return { live, dependents, bDeps, deps }
}

/** Every row reachable from `start` along `next` (start excluded unless on a cycle). */
function reach(start: string, next: ReadonlyMap<string, string[]>): Set<string> {
  const seen = new Set<string>()
  const stack = [...(next.get(start) ?? [])]
  while (stack.length > 0) {
    const id = stack.pop()!
    if (seen.has(id)) continue
    seen.add(id)
    for (const n of next.get(id) ?? []) if (!seen.has(n)) stack.push(n)
  }
  return seen
}

// PV-01 (D1, D2): rows before the last phase that reach no close-kind row along :B edges taken forward.
function pv01(input: PlanInput, g: Graph): PlanIssue[] {
  const order = new Map(input.type.phases.map((p) => [p.id, p.order]))
  let last = -Infinity
  for (const r of g.live.values()) {
    const o = order.get(r.phase)
    if (o !== undefined && o > last) last = o
  }
  const lost: string[] = []
  for (const r of g.live.values()) {
    const o = order.get(r.phase)
    if (o === undefined || o >= last || CLOSE.has(r.kind)) continue
    const reached = reach(r.id, g.dependents)
    if (![...reached].some((id) => CLOSE.has(g.live.get(id)!.kind))) lost.push(r.id)
  }
  return listIssue("PV-01", lost, input.subject)
}

/** A rule whose one issue lists many rows: report the subject rows only (a 1.3.6 plan's old rows stay quiet). */
function listIssue(rule: "PV-01" | "PV-05", rows: string[], subject: ReadonlySet<string>): PlanIssue[] {
  const mine = rows.filter((id) => subject.has(id)).sort(byRowId)
  return mine.length === 0 ? [] : [issue(rule, mine, { rows: mine.join(", ") })]
}

// PV-02 (D3): a synthesis row with a :C dependency on a row that is not a spec row.
function pv02(g: Graph): PlanIssue[] {
  const out: PlanIssue[] = []
  for (const r of g.live.values()) {
    if (r.kind !== "synthesis") continue
    for (const d of g.deps.get(r.id) ?? []) {
      if (d.kind !== "C") continue
      const dep = g.live.get(d.dep)!
      if (dep.kind !== "spec") out.push(issue("PV-02", [r.id], { row: r.id, dep: dep.id, kind: dep.kind }))
    }
  }
  return out
}

function pairKey(title: string): string | null {
  const m = PAIR_KEY.exec(title)
  return m ? `${m[1]}${m[2]}`.toLowerCase() : null
}

/** A draft row that draws a figure; a combined narrative-and-figure row (FX-8, L-2, skill D-4) is not one. */
function isFigureRow(r: PlanRow): boolean {
  return r.kind === "draft" && FIGURE_WORDS.test(r.title) && !NARRATIVE_WORDS.test(r.title)
}

// PV-03 (D5): a figure row needs a :B dependency on the narrative row of the same chapter or function.
function pv03(g: Graph): PlanIssue[] {
  const out: PlanIssue[] = []
  for (const r of g.live.values()) {
    if (!isFigureRow(r)) continue
    const key = pairKey(r.title)
    if (key === null) {
      out.push(issue("PV-03", [r.id], { row: r.id }, "noKey"))
      continue
    }
    const paired = (g.bDeps.get(r.id) ?? []).some((id) => {
      const dep = g.live.get(id)!
      return dep.kind === "draft" && !FIGURE_WORDS.test(dep.title) && pairKey(dep.title) === key
    })
    if (!paired) out.push(issue("PV-03", [r.id], { row: r.id, key }))
  }
  return out
}

// PV-04 (D6): a publish row follows every edit row and at least one release or test row by :B.
function pv04(g: Graph): PlanIssue[] {
  const out: PlanIssue[] = []
  const edits = [...g.live.values()].filter((r) => EDIT.has(r.kind)).map((r) => r.id)
  for (const r of g.live.values()) {
    if (r.kind !== "publish") continue
    const before = reach(r.id, g.bDeps)
    // 1.3.8 row 110 (L-2): edit rows are seeded by the publish row's own :B links; past them a :C link counts too.
    const seeds = g.bDeps.get(r.id) ?? []
    const anyDep = new Map<string, string[]>([...g.deps].map(([k, es]) => [k, es.map((e) => e.dep)]))
    const edited = new Set(seeds)
    for (const s of seeds) for (const id of reach(s, anyDep)) edited.add(id)
    const missing = edits.filter((id) => id !== r.id && !edited.has(id)).sort(byRowId)
    const noRelease = ![...before].some((id) => {
      const k = g.live.get(id)!.kind
      return k === "release" || k === "test"
    })
    if (missing.length === 0 && !noRelease) continue
    const named = [...missing, ...(noRelease ? ["a release or test row"] : [])]
    out.push(issue("PV-04", [r.id, ...missing], { row: r.id, rows: named.join(", ") }))
  }
  return out
}

/** O1: "-" (the audit's empty Ownership column) is no ownership. */
function hasOwnership(o: RowOwnership | undefined): boolean {
  if (!o) return false
  if ((o.paths?.length ?? 0) > 0) return true
  return o.text.replace(/[-\s]/g, "").length > 0
}

// PV-05 (O1): edit rows that declare no ownership.
function pv05(input: PlanInput, g: Graph): PlanIssue[] {
  const rows = [...g.live.values()].filter((r) => EDIT.has(r.kind) && !hasOwnership(r.ownership)).map((r) => r.id)
  return listIssue("PV-05", rows, input.subject)
}

/** PV-06: the one agent a title names, or null when it names none or two different ones. */
export function titleRole(title: string, kind: RowKind): { word: string; agent: string } | null {
  let found: { word: string; agent: string } | null = null
  for (const w of title.toLowerCase().match(/\p{L}+/gu) ?? []) {
    const agent = ROLE_WORDS[w]
    if (agent === undefined) continue
    if (w === "review" && kind === ROLE_WORD_FREE_KIND) continue
    if (found && found.agent !== agent) return null
    found ??= { word: w, agent }
  }
  return found
}

// PV-06 (O2): the role the title names differs from the row's agent.
function pv06(g: Graph): PlanIssue[] {
  const out: PlanIssue[] = []
  for (const r of g.live.values()) {
    const role = titleRole(r.title, r.kind)
    if (role && role.agent !== r.agent) {
      out.push(issue("PV-06", [r.id], { row: r.id, word: role.word, expected: role.agent, agent: r.agent }))
    }
  }
  return out
}

// PV-07 (O3): a gate row belongs to the controller.
function pv07(g: Graph): PlanIssue[] {
  const out: PlanIssue[] = []
  for (const r of g.live.values()) {
    if (r.kind === "gate" && r.agent !== GATE_AGENT) out.push(issue("PV-07", [r.id], { row: r.id, agent: r.agent }))
  }
  return out
}

// PV-08 (O3, O4): a thinker agent on a worker tier.
function pv08(g: Graph): PlanIssue[] {
  const out: PlanIssue[] = []
  for (const r of g.live.values()) {
    const tier = r.model?.tier
    if (THINKERS.has(r.agent) && tier !== undefined && REFUSED_TIERS.has(tier)) {
      out.push(issue("PV-08", [r.id], { row: r.id, agent: r.agent, tier }))
    }
  }
  return out
}

// PV-09 (O5): the output names a target this mission can check (F1, F1R, F1L, F2, F2W own work report key row-<id>, F3, F4); gate rows are exempt.
function pv09(input: PlanInput, g: Graph): PlanIssue[] {
  const out: PlanIssue[] = []
  const { id: mission, projectDir } = input.mission
  for (const r of g.live.values()) {
    if (r.kind === "gate") continue
    if (parseRowOutput(r.output ?? "", mission, r.id, projectDir).length > 0) continue
    if (input.defaulted.has(r.id)) out.push(issue("PV-09", [r.id], { row: r.id }, "defaulted", PLAN_RULES["PV-09"].defaultedLevel!))
    else out.push(issue("PV-09", [r.id], { row: r.id, mission }))
  }
  return out
}

/** PV-10: a `docs` segment in project.dir (split on `/` and `\`). */
/** @internal test seam */
export function projectDirInDocs(dir: string): boolean {
  return dir.split(/[/\\]/).some((s) => s === "docs")
}

// PV-10: create only; a mission-level warning (no rows, so the subject filter does not apply).
function pv10(input: PlanInput): PlanIssue[] {
  const { id: mission, projectDir: dir } = input.mission
  return projectDirInDocs(dir) ? [issue("PV-10", [], { dir, mission })] : []
}

/** PV-11: `collection`, `analysis` or null for one row by its agent (and, for `analyst`, a role word in its title). */
function dataWorkOf(agent: string, title: string): "collection" | "analysis" | null {
  if ((PV11_COLLECTION_AGENTS as readonly string[]).includes(agent)) return "collection"
  if ((PV11_ANALYSIS_AGENTS as readonly string[]).includes(agent)) return "analysis"
  if (agent === "analyst" && PV11_ANALYST_TITLE.test(title)) return "analysis"
  return null
}

// PV-11 (G-14d, U16/U17): in a database project, a collection- or analysis-looking row with no project-database marker.
function pv11(input: PlanInput, g: Graph): PlanIssue[] {
  if (input.mission.hasDatabase !== true) return []
  const out: PlanIssue[] = []
  for (const r of g.live.values()) {
    if (r.kind === "gate") continue
    const work = dataWorkOf(r.agent, r.title)
    if (work === null || projectDatabaseRoles(r.resources).size > 0) continue
    out.push(issue("PV-11", [r.id], { row: r.id, work, marker: work === "collection" ? "collect" : "analyse" }))
  }
  return out
}

const RULE_FNS: Record<PlanRuleId, (input: PlanInput, g: Graph) => PlanIssue[]> = {
  "PV-01": pv01,
  "PV-02": (_i, g) => pv02(g),
  "PV-03": (_i, g) => pv03(g),
  "PV-04": (_i, g) => pv04(g),
  "PV-05": pv05,
  "PV-06": (_i, g) => pv06(g),
  "PV-07": (_i, g) => pv07(g),
  "PV-08": (_i, g) => pv08(g),
  "PV-09": pv09,
  "PV-10": (i) => pv10(i),
  "PV-11": pv11,
}

/** The rules a call judges: `set` only the onSet rules; PV-10 only on create. */
/** @internal test seam */
export function rulesFor(mode: PlanCallMode): PlanRuleId[] {
  return PLAN_RULE_IDS.filter((id) => {
    const def = PLAN_RULES[id]
    if (mode === "set") return def.onSet
    if (def.createOnly) return mode === "create"
    return true
  })
}

/**
 * All issues of a call, in rule order. An issue with rows is kept only when one of its rows is in `subject`; PV-10
 * (no rows) is kept on create. The caller throws `PLAN_INVALID` when `planRefusals(issues)` is not empty.
 */
export function planIssues(input: PlanInput): PlanIssue[] {
  const g = graphOf(input)
  const out: PlanIssue[] = []
  for (const rule of rulesFor(input.mode ?? "add")) {
    for (const i of RULE_FNS[rule](input, g)) {
      if (i.rows.length === 0 || i.rows.some((id) => input.subject.has(id))) out.push(i)
    }
  }
  return out
}

export function planRefusals(issues: readonly PlanIssue[]): PlanIssue[] {
  return issues.filter((i) => i.level === "refuse")
}

export function planWarnings(issues: readonly PlanIssue[]): PlanIssue[] {
  return issues.filter((i) => i.level === "warn")
}

/** `PLAN_INVALID.details`: at most `PLAN_INVALID_RULES_MAX` entries, then `more` (SB1 2.1 rule 2). */
export function planInvalidDetails(issues: readonly PlanIssue[]): { rules: Array<Pick<PlanIssue, "rule" | "rows" | "message">>; more?: number } {
  const refusals = planRefusals(issues)
  const rules = refusals.slice(0, PLAN_INVALID_RULES_MAX).map(({ rule, rows, message }) => ({ rule, rows, message }))
  const more = refusals.length - rules.length
  return more > 0 ? { rules, more } : { rules }
}

/** Reply text lines for warnings: at most `PLAN_WARNING_LINES_MAX`, then "N more (data.planWarnings)". */
export function planWarningLines(issues: readonly PlanIssue[]): string[] {
  const warns = planWarnings(issues)
  const lines = warns.slice(0, PLAN_WARNING_LINES_MAX).map((w) => `${w.rule}: ${w.message}`)
  const more = warns.length - lines.length
  if (more > 0) lines.push(`${more} more (data.planWarnings)`)
  return lines
}
