/**
 * Swarm 1.3.7 group G row G-2d: project abbreviations with a recorded decision.
 *
 * Sources: delta abbreviation (G-S2) sections 2-5 and 7; register revision 2 rows 2.1 #1-3
 * (`DATA_ABBREVIATION_DECISION`, `_LIMIT`, `_TAKEN`), 3.1 #11 (`meta_abbreviation`), 5 #31
 * (`ABBREVIATION_MAX_PER_PROJECT`); owner U14 (3) and U15 PD-1 (an agent may record the decision, recorded and
 * auditable); C95 (the release list holds 36 abbreviations, so the owner's domain terms need no decision).
 *
 * A project abbreviation is accepted when it passes the name rules (`checkAbbreviationName`, `checkExpansion` of G-2a),
 * is not on the release list, carries an Indonesian description of 20-500 chars, and names a decision that counts
 * (delta section 2): recorded in THIS call's mission, not superseded by a decision of that mission, and naming the
 * abbreviation in its text as a whole word (case-insensitive). Who recorded it (`user`, `controller`, autonomous, chat
 * provenance) does not matter (PD-1); it is copied into the row so a reader sees whether the person or an agent decided.
 *
 * Threat R-G14 (an abbreviation added without a valid decision): the decision is read from the mission store through
 * `MissionStore.get(mission)` (its public read; no store change), never from caller text. Every entry of a call is
 * validated before the first insert, so a refusal writes nothing even outside a transaction; the host's write job
 * (`DataStoreHost.write`, one `BEGIN IMMEDIATE ... COMMIT`) is where `addProjectAbbreviations` runs.
 *
 * Abbreviations are never changed or removed in 1.3.7 (the table refuses DELETE; names built on one would break).
 *
 * Consumers: G-2c calls `addProjectAbbreviations` first in a concept call, then passes `readProjectAbbreviations`
 * (abbreviation -> expansion) to the normaliser and guard (G-2b) and `projectAbbreviationSet` to `checkName` (G-2a);
 * G-7 renders `listProjectAbbreviations` as the glossary section "Singkatan".
 */
import type { SqliteDb } from "../store/driver-types.ts"
import type { MissionDecision } from "../store/mission/types.ts"
import { DataToolError, type AbbreviationDecisionReason } from "./codes.ts"
import type { ProjectAbbreviations } from "./concept-guard.ts"
import { ABBREVIATION_MAX_PER_PROJECT, CONCEPT_DESCRIPTION_MAX, CONCEPT_DESCRIPTION_MIN } from "./constants.ts"
import { RELEASE_ABBREVIATIONS, checkAbbreviationName, checkExpansion } from "./names.ts"
import type { DataAbbreviationInput } from "./types.ts"

// ---- Inputs and outputs ----

/** The mission store's public read (`MissionStore.get`, mission-store.ts) narrowed to what the check needs. */
export interface AbbreviationDecisionSource {
  get(mission: string): { mission: { decisions?: readonly MissionDecision[] } } | null
}

/** @internal test seam */
export interface AbbreviationAddContext {
  /** The call's mission: the only mission whose decisions count (delta section 2 #1). */
  mission: string
  /** The running row that adds the abbreviation (`meta_abbreviation.mission_row`). */
  row: string
  /** Epoch ms; `created_at` is its ISO 8601 UTC form. */
  now: () => number
  decisions: AbbreviationDecisionSource
}

interface AbbreviationAddResult {
  /** Abbreviations written by this call, in input order. */
  added: string[]
  /** Already in the project with the same expansion: nothing written (reply says "sudah ada"). */
  unchanged: string[]
  /** The project's list after the call (abbreviation -> expansion), for the rest of the same call. */
  abbreviations: Map<string, string>
}

/** One `meta_abbreviation` row (delta section 4), for the glossary (G-7) and the check (G-8). */
interface ProjectAbbreviationRecord {
  abbreviation: string
  expansion: string
  description: string
  decisionId: string
  decisionBy: "user" | "controller"
  decisionAutonomous: boolean
  mission: string
  missionRow: string
  createdAt: string
}

// ---- Reads ----

/** The project's abbreviations (abbreviation -> expansion), read once per call. */
export function readProjectAbbreviations(db: SqliteDb): Map<string, string> {
  const rows = db.all<{ abbreviation: string; expansion: string }>('SELECT "abbreviation", "expansion" FROM "meta_abbreviation" ORDER BY "abbreviation"')
  return new Map(rows.map((r) => [r.abbreviation, r.expansion]))
}

/** The set form `checkName`, `classifyToken` and `checkExpansion` (G-2a) take. */
export function projectAbbreviationSet(project: ProjectAbbreviations): ReadonlySet<string> {
  return new Set(project.keys())
}

/** Every project abbreviation with its decision, sorted by abbreviation (the glossary order, delta section 6). */
/** @internal test seam */
export function listProjectAbbreviations(db: SqliteDb): ProjectAbbreviationRecord[] {
  const rows = db.all<Record<string, unknown>>('SELECT * FROM "meta_abbreviation" ORDER BY "abbreviation"')
  return rows.map((r) => ({
    abbreviation: String(r.abbreviation),
    expansion: String(r.expansion),
    description: String(r.description),
    decisionId: String(r.decision_id),
    decisionBy: r.decision_by === "user" ? "user" : "controller",
    decisionAutonomous: Number(r.decision_autonomous) === 1,
    mission: String(r.mission),
    missionRow: String(r.mission_row),
    createdAt: String(r.created_at),
  }))
}

// ---- Decision check (delta section 2) ----

/** Condition 3: the text names the abbreviation as a whole word, case-insensitive. `abbreviation` is pattern-checked. */
/** @internal test seam */
export function decisionNamesAbbreviation(text: string, abbreviation: string): boolean {
  if (typeof text !== "string" || !/^[a-z0-9]+$/.test(abbreviation)) return false
  return new RegExp(`\\b${abbreviation}\\b`, "i").test(text)
}

function decisionRefusal(reason: AbbreviationDecisionReason, abbreviation: string, decision: string, mission: string, extra: Record<string, unknown> = {}): DataToolError {
  const why =
    reason === "unknown"
      ? `decision ${JSON.stringify(decision)} is not recorded in this mission (${mission}); a decision of another mission does not count`
      : reason === "superseded"
        ? `decision ${decision} is superseded by ${String((extra.supersededBy as string[] | undefined)?.join(", "))}`
        : `the text of decision ${decision} does not name "${abbreviation}"`
  return new DataToolError(
    "DATA_ABBREVIATION_DECISION",
    `Abbreviation "${abbreviation}" needs a recorded decision: ${why}. Record a decision in this mission whose text names "${abbreviation}" (studio_mission_record_decision), then pass its id as decision.`,
    { reason, abbreviation, decision, mission, ...extra },
  )
}

/**
 * Conditions 1-4 of delta section 2 on the decisions of the call's mission. Returns the decision that counts; throws
 * `DATA_ABBREVIATION_DECISION` with `details.reason` `unknown | superseded | not_named`. A malformed id is simply not
 * found (`unknown`); the tool schema (G-2c) refuses it earlier with `SCHEMA_INVALID`.
 */
/** @internal test seam */
export function checkAbbreviationDecision(decisions: readonly MissionDecision[], decisionId: string, abbreviation: string, mission: string): MissionDecision {
  const found = decisions.find((d) => d.id === decisionId)
  if (found === undefined) throw decisionRefusal("unknown", abbreviation, decisionId, mission)
  const supersededBy = decisions.filter((d) => d.supersedes?.includes(decisionId)).map((d) => d.id)
  if (supersededBy.length > 0) throw decisionRefusal("superseded", abbreviation, decisionId, mission, { supersededBy })
  if (!decisionNamesAbbreviation(found.text, abbreviation)) throw decisionRefusal("not_named", abbreviation, decisionId, mission)
  // Condition 4: `by` is user or controller, autonomous and chat provenance included (U15 PD-1); a stored decision
  // always meets it. Checked anyway so a foreign value never reaches the table's CHECK.
  if (found.by !== "user" && found.by !== "controller") throw decisionRefusal("unknown", abbreviation, decisionId, mission)
  return found
}

// ---- Write ----

const RELEASE_SET: ReadonlySet<string> = new Set(RELEASE_ABBREVIATIONS)

function descriptionRefusal(abbreviation: string, length: number): DataToolError {
  return new DataToolError(
    "DATA_DESCRIPTION_MISSING",
    `Abbreviation "${abbreviation}" needs a description in Indonesian of ${CONCEPT_DESCRIPTION_MIN}-${CONCEPT_DESCRIPTION_MAX} characters saying what it stands for.`,
    { abbreviation, length, min: CONCEPT_DESCRIPTION_MIN, max: CONCEPT_DESCRIPTION_MAX },
  )
}

function takenRefusal(abbreviation: string, list: "release" | "project", expansion?: string): DataToolError {
  const why =
    list === "release"
      ? "it is on the release abbreviation list and may be used in names as it is"
      : `the project already uses it for "${expansion}"; an abbreviation is never changed in 1.3.7, choose another one`
  return new DataToolError("DATA_ABBREVIATION_TAKEN", `Abbreviation "${abbreviation}" is taken: ${why}.`, {
    abbreviation,
    list,
    ...(expansion !== undefined ? { expansion } : {}),
  })
}

/**
 * Adds the call's abbreviations (delta sections 2-4). Run it inside the host's write job, before `register` and `map`
 * of the same call. Validation of every entry comes first; nothing is written when one entry is refused.
 *
 * Per entry, in order: name rules (`DATA_NAME_INVALID`), release list (`DATA_ABBREVIATION_TAKEN`), description
 * (`DATA_DESCRIPTION_MISSING`), expansion rules against the project list plus this call's abbreviations
 * (`DATA_NAME_INVALID` reason `abbreviation`), the decision (`DATA_ABBREVIATION_DECISION`), then the project list
 * (same expansion: unchanged; another: `DATA_ABBREVIATION_TAKEN`). Last, the project cap (`DATA_ABBREVIATION_LIMIT`).
 */
export function addProjectAbbreviations(db: SqliteDb, entries: readonly DataAbbreviationInput[], ctx: AbbreviationAddContext): AbbreviationAddResult {
  const existing = readProjectAbbreviations(db)
  // Words of an expansion may not be an abbreviation of the project or of this call (delta section 3).
  const known = new Set<string>([...existing.keys()])
  for (const e of entries) if (typeof e?.abbreviation === "string") known.add(e.abbreviation)

  let decisions: readonly MissionDecision[] | undefined
  const decisionsOfMission = (): readonly MissionDecision[] => {
    if (decisions === undefined) decisions = ctx.decisions.get(ctx.mission)?.mission.decisions ?? []
    return decisions
  }

  const toAdd: { input: DataAbbreviationInput; decision: MissionDecision }[] = []
  const unchanged: string[] = []
  const inCall = new Map<string, string>()

  for (const e of entries) {
    const abbreviation = e?.abbreviation
    checkAbbreviationName(abbreviation)
    if (RELEASE_SET.has(abbreviation)) throw takenRefusal(abbreviation, "release")
    const description = typeof e.description === "string" ? e.description.trim() : ""
    if (description.length < CONCEPT_DESCRIPTION_MIN || description.length > CONCEPT_DESCRIPTION_MAX) throw descriptionRefusal(abbreviation, description.length)
    checkExpansion(e.expansion, known)
    const decision = checkAbbreviationDecision(decisionsOfMission(), typeof e.decision === "string" ? e.decision : String(e.decision), abbreviation, ctx.mission)

    const before = inCall.get(abbreviation) ?? existing.get(abbreviation)
    if (before !== undefined && before !== e.expansion) throw takenRefusal(abbreviation, "project", before)
    if (inCall.has(abbreviation)) continue
    if (existing.has(abbreviation)) {
      if (!unchanged.includes(abbreviation)) unchanged.push(abbreviation)
      continue
    }
    inCall.set(abbreviation, e.expansion)
    toAdd.push({ input: { ...e, description }, decision })
  }

  if (existing.size + toAdd.length > ABBREVIATION_MAX_PER_PROJECT) {
    throw new DataToolError(
      "DATA_ABBREVIATION_LIMIT",
      `The project would hold ${existing.size + toAdd.length} abbreviations; at most ${ABBREVIATION_MAX_PER_PROJECT} are allowed. Spell the word out in names instead.`,
      { max: ABBREVIATION_MAX_PER_PROJECT, current: existing.size, adding: toAdd.length },
    )
  }

  const createdAt = new Date(ctx.now()).toISOString()
  for (const { input, decision } of toAdd) {
    db.run(
      'INSERT INTO "meta_abbreviation" ("abbreviation", "expansion", "description", "decision_id", "decision_by", "decision_autonomous", "mission", "mission_row", "created_at") VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [input.abbreviation, input.expansion, input.description, decision.id, decision.by, decision.autonomous === true ? 1 : 0, ctx.mission, ctx.row, createdAt],
    )
  }

  const abbreviations = new Map(existing)
  for (const { input } of toAdd) abbreviations.set(input.abbreviation, input.expansion)
  return { added: toAdd.map((a) => a.input.abbreviation), unchanged, abbreviations }
}
