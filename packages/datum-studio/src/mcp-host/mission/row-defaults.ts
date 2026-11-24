/**
 * 1.3.3 row 16 (MC-4 item 1, register 1.1): server-side defaults, so a mission is created from id, title, type and a
 * list of step titles. Runs on the tool arguments BEFORE validation, for `studio_mission_create` (mission.owner and
 * mission.rows[]) and for a row added later (`studio_mission_update_row` rows[].add).
 *
 * Rules: only an ABSENT field is filled. Any value the caller sent (null, a wrong type, a model without the reason
 * its tier needs) stays as sent and is judged by the schema. The result names every field that was filled, so the
 * reply can say so. Input that does not have the expected shape is left alone for the schema check.
 */
import type { RowModel, MissionTypeDoc } from "../../store/mission/types.ts"
import { ROW_DELIVERABLE_KEY } from "../../store/mission/output-gate.ts"
import { GATE_AGENT } from "../../store/mission/plan-rules.ts"

/**
 * Mission owner: the store's own name for the orchestrating role (decisions `by: controller`, messages
 * `from: controller`). True for any client; a skill name would misname a mission made outside that skill.
 */
/** @internal test seam */
export const OWNER_DEFAULT = "controller"
/**
 * Row agent: Swarm's own fallback agent for an unnamed or unknown role (opencode agent/role-alias.ts
 * UNKNOWN_ROLE_AGENT). It claims no specialist, so the mission never says a planner or verifier did a step nobody
 * assigned to one.
 */
/** @internal test seam */
export const AGENT_DEFAULT = "general"
/** Row output: says that nothing was named. Not a path, so nothing reads it as a document or a promised file. */
/** @internal test seam */
export const OUTPUT_DEFAULT = "no output named for this step"
/** 1.3.5 row 20 (T-15, register 10.2): the name part of a draft row's default docKey `row-<id>-doc`. */
const ROW_DOC_KEY_SUFFIX = "doc"
/**
 * 1.3.5 row 20 (T-15, register 10.2): the default output of a row of mission type `document` whose kind is `draft`. It
 * names the row's own docKey, so the store's DELIVERABLE_NOT_BOUND gate holds the row until a document of the mission
 * carries that key (then MC-5 and MC-8 hold the render and the project copy). No `/` in the text: it is not a path.
 */
/** @internal test seam */
export function documentOutputDefault(id: string): string {
  return `Studio document, docKey row-${id}-${ROW_DOC_KEY_SUFFIX}: write it with mission and this docKey, then studio_render (it copies the verified file into docs/<mission>/11_deliverables/)`
}
/** The output default of a filled row: the docKey text for a draft row of a `document` mission with a valid id, else OUTPUT_DEFAULT. */
function outputDefaultFor(row: Rec, type: MissionTypeDoc | null): string {
  const id = row.id
  if (type?.id !== "document" || row.kind !== "draft" || typeof id !== "string" || !ROW_DELIVERABLE_KEY.test(`row-${id}-${ROW_DOC_KEY_SUFFIX}`)) return OUTPUT_DEFAULT
  return documentOutputDefault(id)
}
/** Row verification: points at the rule that still holds (running -> done needs a note with the check and its result). */
/** @internal test seam */
export const VERIFICATION_DEFAULT = "the done note names the check that was run and its result"

/** The shipped Swarm tier map (skill mission-control step 2, swarm-workflow agent table). */
/** @internal test seam */
export const AGENT_TIERS: Readonly<Record<string, RowModel>> = {
  planner: { tier: "thinker" },
  analyst: { tier: "thinker" },
  architect: { tier: "thinker" },
  verifier: { tier: "thinker" },
  coder: { tier: "worker", reason: "Swarm tier map: coder runs on worker" },
  "document-writer": { tier: "worker", reason: "Swarm tier map: document-writer runs on worker" },
  "data-collector": { tier: "worker-fast", reason: "Swarm tier map: data-collector runs on worker-fast" },
  explore: { tier: "worker-fast", reason: "Swarm tier map: explore runs on worker-fast" },
  researcher: { tier: "inherit", reason: "runs on the session model" },
}

/** model for an agent: its tier in the map, else `inherit` (the session's model: no tier is claimed for an unmapped agent). */
export function modelForAgent(agent: unknown): RowModel {
  return { ...((typeof agent === "string" && Object.hasOwn(AGENT_TIERS, agent) ? AGENT_TIERS[agent] : undefined) ?? { tier: "inherit" }) }
}

export interface MissionTypeLookup {
  /** The newest pinned version of a type, or that version. */
  type(id: string, version?: number): MissionTypeDoc | null
  /** The pinned type of an existing mission. */
  typeOfMission(mission: string): MissionTypeDoc | null
}

interface DefaultsFilled {
  /** Mission fields filled (today: owner). */
  mission: string[]
  /** Per row that got at least one default: its id and the field names, in row field order. */
  rows: Array<{ row: string; fields: string[] }>
}

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => v !== null && typeof v === "object" && !Array.isArray(v)

/**
 * FX-8 (C77 L-1): the agent each row really got (controller for a gate, else AGENT_DEFAULT), kept beside the result so
 * the reply sentence names it. Held outside `DefaultsFilled` so `data.defaulted` keeps its shape.
 */
const filledAgents = new WeakMap<DefaultsFilled, Map<string, string>>()

export function fillMissionDefaults(tool: string, args: Rec, lookup: MissionTypeLookup): DefaultsFilled {
  const filled: DefaultsFilled = { mission: [], rows: [] }
  if (tool === "studio_mission_create" && isRec(args.mission)) {
    const m = args.mission
    if (m.owner === undefined) {
      m.owner = OWNER_DEFAULT
      filled.mission.push("owner")
    }
    if (!Array.isArray(m.rows)) return filled
    const type = typeof m.type === "string" ? lookup.type(m.type, typeof m.typeVersion === "number" ? m.typeVersion : undefined) : null
    m.rows.forEach((row, i) => {
      if (isRec(row)) fillRow(row, String(i + 1), type, filled)
    })
  }
  if (tool === "studio_mission_update_row" && Array.isArray(args.rows)) {
    const adds = args.rows.filter((p): p is Rec & { add: Rec } => isRec(p) && isRec(p.add))
    if (adds.length === 0) return filled
    const type = typeof args.mission === "string" ? lookup.typeOfMission(args.mission) : null
    for (const p of adds) fillRow(p.add, typeof p.id === "string" ? p.id : undefined, type, filled)
  }
  return filled
}

function fillRow(row: Rec, id: string | undefined, type: MissionTypeDoc | null, filled: DefaultsFilled): void {
  const fields: string[] = []
  const fill = (field: string, value: unknown) => {
    if (row[field] !== undefined || value === undefined) return
    row[field] = value
    fields.push(field)
  }
  fill("id", id)
  const phases = type ? [...type.phases].sort((a, b) => a.order - b.order) : []
  // A sent kind picks the first phase that allows it, so `{kind: "test"}` is not refused KIND_NOT_ALLOWED by a default.
  fill("phase", (phases.find((p) => row.kind === undefined || (p.kinds as readonly unknown[]).includes(row.kind)) ?? phases[0])?.id)
  fill("kind", phases.find((p) => p.id === row.phase)?.kinds[0])
  // 1.3.7 row 147 (I48-7, PV-07): a gate row is the person's decision, not a delegable step, so it defaults to the controller.
  fill("agent", row.kind === "gate" ? GATE_AGENT : AGENT_DEFAULT)
  fill("model", modelForAgent(row.agent))
  fill("deps", [])
  fill("size", "S")
  fill("status", "pending")
  fill("output", outputDefaultFor(row, type))
  fill("verification", VERIFICATION_DEFAULT)
  if (fields.length === 0) return
  const rowId = typeof row.id === "string" ? row.id : (id ?? "?")
  filled.rows.push({ row: rowId, fields })
  if (fields.includes("agent") && typeof row.agent === "string") {
    const agents = filledAgents.get(filled) ?? new Map<string, string>()
    agents.set(rowId, row.agent)
    filledAgents.set(filled, agents)
  }
}

/** 1.3.5 row 19 (T-02, register 10.1): every non-dropped row of a create landed in one phase that a default chose. */
interface PhaseCollapseWarning {
  code: "PHASES_COLLAPSED"
  /** The one phase every row is in. */
  phase: string
  /** The ids of those rows, in row order. */
  rows: string[]
  /** The type's phase ids, in order. */
  phases: string[]
}

/**
 * 1.3.5 row 19 (T-02): a warning, never a refusal, for `studio_mission_create` (dryRun and real) when the type has two
 * or more phases, two or more non-dropped rows all end in the same phase, and at least one of them got its phase from
 * the default. A one-row mission, rows that spread, or rows whose sender chose the one phase explicitly get none (a
 * value you send is never replaced, and never second-guessed). Call after `fillMissionDefaults` on the same args.
 */
export function phaseCollapse(args: Rec, filled: DefaultsFilled, lookup: MissionTypeLookup): PhaseCollapseWarning | undefined {
  const m = args.mission
  if (!isRec(m) || !Array.isArray(m.rows) || typeof m.type !== "string") return undefined
  const type = lookup.type(m.type, typeof m.typeVersion === "number" ? m.typeVersion : undefined)
  if (!type || type.phases.length < 2) return undefined
  const rows = m.rows.filter((r): r is Rec => isRec(r) && r.status !== "dropped")
  if (rows.length < 2 || !rows.every((r) => typeof r.phase === "string" && typeof r.id === "string")) return undefined
  const phase = rows[0].phase as string
  if (!rows.every((r) => r.phase === phase)) return undefined
  const defaulted = new Set(filled.rows.filter((r) => r.fields.includes("phase")).map((r) => r.row))
  if (!rows.some((r) => defaulted.has(r.id as string))) return undefined
  const phases = [...type.phases].sort((a, b) => a.order - b.order).map((p) => p.id)
  return { code: "PHASES_COLLAPSED", phase, rows: rows.map((r) => r.id as string), phases }
}

/** The one text line for a PHASES_COLLAPSED warning (register 10.1 wording). */
function phaseCollapseLine(w: PhaseCollapseWarning, type: string): string {
  // The register sentence says "the first phase"; a sent kind can default every row into a later phase instead.
  const where = w.phase === w.phases[0] ? `the first phase of type "${type}"` : `the first phase of type "${type}" that allows the kind sent`
  return `warning PHASES_COLLAPSED: all ${w.rows.length} rows fell into phase "${w.phase}" (${where}); send phase and kind per row (phases: ${w.phases.join(" > ")}). dryRun shows this before anything is stored.`
}

/** The tool reply with the warning: one more text line and `data.warnings`; unchanged when there is none. */
export function withPhaseCollapseNamed<T extends { text: string; data: Record<string, unknown> }>(out: T, warning: PhaseCollapseWarning | undefined, args: Rec): T {
  if (warning === undefined) return out
  const type = isRec(args.mission) && typeof args.mission.type === "string" ? args.mission.type : "?"
  return { ...out, text: `${out.text}\n${phaseCollapseLine(warning, type)}`, data: { ...out.data, warnings: [warning] } }
}

const MAX_GROUPS = 6

/** One line for the reply, or undefined when nothing was filled. Rows with the same filled fields are named together. */
/** @internal test seam */
export function defaultsSentence(filled: DefaultsFilled): string | undefined {
  if (filled.mission.length === 0 && filled.rows.length === 0) return undefined
  // FX-8 (C77 L-1): the agent named is the one filled (a gate row gets controller), so rows are grouped by it too.
  const agents = filledAgents.get(filled)
  const groups = new Map<string, string[]>()
  for (const r of filled.rows) {
    const fields = r.fields.join(", ")
    const key = fields.replace(/\bagent\b/, `agent "${agents?.get(r.row) ?? AGENT_DEFAULT}"`)
    groups.set(key, [...(groups.get(key) ?? []), r.row])
  }
  const shown = [...groups].slice(0, MAX_GROUPS).map(([fields, rows]) => `${rows.length === 1 ? "row" : "rows"} ${rowList(rows)}: ${fields}`)
  const more = [...groups].slice(MAX_GROUPS).reduce((n, [, rows]) => n + rows.length, 0)
  const parts = [...filled.mission.map((f) => (f === "owner" ? `mission owner "${OWNER_DEFAULT}"` : `mission ${f}`)), ...shown, ...(more > 0 ? [`${more} more rows (data.defaulted)`] : [])]
  return `defaults filled (a value you send is never replaced): ${parts.join("; ")}.`
}

/** "1-3, 5, 2a": runs of consecutive plain numbers become a range; at most 8 entries are printed. */
function rowList(rows: string[]): string {
  const out: string[] = []
  let start = 0
  rows.forEach((row, i) => {
    const next = rows[i + 1]
    if (next !== undefined && /^\d+$/.test(row) && /^\d+$/.test(next) && Number(next) === Number(row) + 1) return
    out.push(i === start ? row : i === start + 1 ? `${rows[start]}, ${row}` : `${rows[start]}-${row}`)
    start = i + 1
  })
  return out.length > 8 ? `${out.slice(0, 8).join(", ")} and ${out.length - 8} more` : out.join(", ")
}

/** The tool reply with the defaults named: one more text line and `data.defaulted`; unchanged when nothing was filled. */
export function withDefaultsNamed<T extends { text: string; data: Record<string, unknown> }>(out: T, filled: DefaultsFilled): T {
  const sentence = defaultsSentence(filled)
  return sentence === undefined ? out : { ...out, text: `${out.text}\n${sentence}`, data: { ...out.data, defaulted: filled } }
}
