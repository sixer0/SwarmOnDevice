/**
 * Swarm 1.3.7 group G row G-9a: the seven `studio_data_*` tools as one host extension (toolset `missions`, C83 CD-1),
 * registered by start.ts after the mission tools (register 1; spec G section 3).
 *
 * Binding (request lines in delegation_progress/file_requests.md addressed to G-9a):
 * - one `DataMissionLookup` over the host's mission store, shared by all seven tools (G-1c); every call runs the
 *   G-1c preamble `dataCallPreamble` first (`MISSION_NOT_FOUND`, `DATA_ROW_NOT_RUNNING`), which also yields the
 *   per-call path dependencies (the mission's stored project folder, re-read on every call, and the session root);
 *   `studio_data_open` runs the same preamble inside `openProjectData` with the same lookup;
 * - one `DataStoreHost` (G-P2) for the whole host: the instance start.ts also hands to `missionTools` (G-10a) and to
 *   the `studio_mission_place` wrapper below (`dropMission` after a successful place, C97);
 * - one `QueryClient` = `queryClient(opts.queryBroker)` (G-6b1); no broker = every query `DATA_QUERY_UNAVAILABLE`;
 * - `studio_data_migrate` runs inside `DataStoreHost.exclusiveMission` (C105, G-4b): the migration runner and
 *   `VACUUM INTO` manage their own transactions;
 * - `studio_data_upsert` uses `upsertData`'s default conflict hooks (G-5b `CONFLICT_HOOKS`);
 * - results: `dataQueryResult` / `dataCheckResult` (G-6c / G-8); import columns' `sourceLabel`, the open reply's
 *   glossary block and `carriedFrom` are source text and appear only inside the untrusted fence (R-G6), as do the
 *   refusal details `samples`, `column` and `sheetNames`.
 *
 * 1.3.8 row 79b (H138-09): an eighth tool, `studio_data_backfill`, listed after the seven; its `status` action needs no
 * mission and no database, so it runs without the preamble (backfill-tool.ts).
 *
 * Every call is checked against its full closed schema first (`SCHEMA_INVALID` with JSON pointers); tools/list carries
 * the lean listing of tool-schemas.ts. R-G11: one log line per call with tool, ids, codes, counts and time only; never
 * arguments, cell values, SQL or source text.
 */
import { randomUUID } from "node:crypto"
import Ajv, { type ErrorObject, type ValidateFunction } from "ajv"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { neutralizeDeep, neutralizeMarkers, untrustedBlock, untrustedFields } from "../../../vendor/scripts/studio/mcp/tool-kit"
import { StoreError } from "../../store/errors.ts"
import { describeAjvError } from "../../store/mission/validate.ts"
import type { MissionStore } from "../../store/mission/mission-store.ts"
import type { BackfillApprovalOutcome, MissionWriteOptions } from "../../store/mission/types.ts"
import { DataToolError, isDataToolError } from "../../data-store/codes.ts"
import { DATA_TOOLSET } from "../../data-store/constants.ts"
import type { DataLogger, DataStoreHost } from "../../data-store/data-host.ts"
import { importData } from "../../data-store/import-core.ts"
import { applyProjectMigration, revertProjectMigration, type MigrateResult } from "../../data-store/migrate.ts"
import type { QueryClient } from "../../data-store/query-client.ts"
import type {
  DataCheckInput,
  DataConceptInput,
  DataImportInput,
  DataImportOutput,
  DataMigrateInput,
  DataMigrateOutput,
  DataOpenInput,
  DataQueryInput,
  DataUpsertInput,
  DataUpsertOutput,
} from "../../data-store/types.ts"
import { upsertData } from "../../data-store/upsert.ts"
import { conflictFindingSink, type ConflictFindingStore } from "../../data-store/upsert-finding.ts"
import { writeOptions } from "../mission/mission-tools.ts"
import { errorResult, okResult, refusal, type MissionLog } from "../mission/tool-result.ts"
import { sessionLogRef, type HostToolExtension, type HostToolSession } from "../tool-table.ts"
import { checkData, type DataCheckDocuments } from "./check.ts"
import { dataCheckResult } from "./check-tool.ts"
import { conceptData } from "./concept.ts"
import { makeDataOpen, type DataOpenReply } from "./open.ts"
import { dataCallPreamble, missionLookupFromStore, type DataCallGate, type DataMissionLookup } from "./preamble.ts"
import { queryData } from "./query.ts"
import { dataQueryResult } from "./query-tool.ts"
import { BACKFILL_TOOL, DATA_TOOL_LISTING, LISTED_DATA_TOOLS, listedSchema, type ListedDataTool } from "./tool-schemas.ts"
import { backfillAnswerResult, backfillAnswerSerialised, backfillCandidatesLine, backfillRecord, backfillRecordResult, backfillStatus, type BackfillAnswerInput, type BackfillRecordInput, type BackfillRecordReader } from "./backfill-tool.ts"

/** Log source of the extension (the cores log under their own function names, prefixed the same way). */
const DATA_LOG_SOURCE = "datum-studio-host.data"

/** Refusal detail keys that carry source or caller text (G-2c: samples, column; G-3b: sheetNames): fenced (R-G6). */
const DATA_UNTRUSTED_DETAIL_KEYS = ["samples", "column", "sheetNames"] as const

/** What the data tools read from the Studio store: the mission store (lookup, abbreviation decisions) and documents. */
/** 1.3.9 row 68: `openBackfillApproval` (row 131) is optional; a store without it gives the card `not-opened` INTERNAL_ERROR. */
export type DataExtensionStore = { missions: Pick<MissionStore, "get" | "recordFinding"> & Partial<Pick<MissionStore, "openBackfillApproval">> } & DataCheckDocuments & Pick<ConflictFindingStore, "transaction">

/**
 * 1.3.9 row 68 (spec MC B1, reconciliation section 1 step 7 and C-05; 04b RC-G): the card step of an accepted yes, in
 * its own store transaction with the calling agent's write options. It runs after the record and register write of a
 * first yes, and alone for an identical repeat yes (RC-G: only this step reruns). MISSION_HELD comes back from the store
 * as `not-opened`; any other store error is thrown there (the transaction rolls back) and becomes `not-opened` with its
 * code here; an unexpected error, or a store without the method, is `not-opened` INTERNAL_ERROR (logged with its stack).
 * The person's answer is never undone (F-5). A `not-opened` logs one line with the code and the mission id only (MC 6).
 */
async function openBackfillCard(store: DataExtensionStore, mission: string, optsOf: () => MissionWriteOptions, dlog: DataLogger): Promise<BackfillApprovalOutcome> {
  let out: BackfillApprovalOutcome
  let err: unknown = null
  try {
    const open = store.missions.openBackfillApproval
    if (typeof open !== "function") throw new Error("the mission store has no openBackfillApproval")
    const opts = optsOf()
    out = await store.transaction(async (tx) => open.call(store.missions, tx, mission, opts))
  } catch (e) {
    err = e
    out = { outcome: "not-opened", code: e instanceof StoreError ? e.code : "INTERNAL_ERROR" }
  }
  if (out.outcome === "not-opened") {
    const internal = out.code === "INTERNAL_ERROR"
    dlog(internal ? "error" : "warn", "backfillCard", internal ? err : null, { code: out.code, mission })
  } else if (out.outcome === "opened") {
    dlog("info", "backfillCard", null, { mission, request: out.request, superseded: out.superseded.length })
  }
  return out
}

interface DataExtensionOptions {
  /** The host's one data store (G-P2); start.ts passes the same instance to missionTools and the place wrapper. */
  host: DataStoreHost
  /** `queryClient(opts.queryBroker, { log })` (G-6b1). */
  query: QueryClient
  /** The host's persistent log (start.ts `write`). */
  log: MissionLog
  /** Release recorded by system and project migrations (`meta_migration.release`). */
  release: string
  /** Test seam: clock. */
  now?: () => Date
  /** 1.3.8 row 80 binds the `docs/00_register/backfill.json` reader here (default: no project has an answer yet). */
  backfillRecord?: BackfillRecordReader
}

/** The `DataLogger` of the cores on the host log: ids, codes and counts as given; an unexpected error keeps its stack. */
export function dataLoggerOf(log: MissionLog): DataLogger {
  return (level, source, err, context) => {
    const e = err instanceof Error ? err : err == null ? null : new Error(String(err))
    try {
      log(level, `${DATA_LOG_SOURCE}.${source}`, e ? e.message.slice(0, 300) : String(context.code ?? source), e ? { ...context, stack_trace: e.stack } : context)
    } catch {
      // a failing log sink never breaks a call
    }
  }
}

// strictRequired off: the migrate `oneOf` / upsert `not` name top-level properties in `required` alone (by design).
const ajv = new Ajv({ allErrors: true, strict: true, strictRequired: false, allowUnionTypes: true })
const VALIDATORS = new Map<ListedDataTool, ValidateFunction>(LISTED_DATA_TOOLS.map((n) => [n, ajv.compile(DATA_TOOL_LISTING[n].inputSchema)]))

function issues(errors: ErrorObject[] | null | undefined) {
  return (errors ?? []).slice(0, 50).map((e) => ({ pointer: e.instancePath || "/", keyword: e.keyword, message: describeAjvError(e) }))
}

/** The full closed schema of `tool`: `SCHEMA_INVALID` (a store code, the mission envelope's refusal) with pointers. */
function assertDataInput(tool: ListedDataTool, input: unknown): void {
  const v = VALIDATORS.get(tool)!
  if (!v(input)) throw new StoreError("SCHEMA_INVALID", "arguments do not match the tool input schema", { def: `${tool} input`, issues: issues(v.errors) })
}

/** A data refusal: the mission envelope, with source-text details only inside the untrusted fence (R-G6). */
/** @internal test seam */
export function dataRefusal(tool: string, e: DataToolError, args?: Record<string, unknown>): CallToolResult {
  const details: Record<string, unknown> = { ...e.details }
  const fenced: Record<string, unknown> = {}
  for (const k of DATA_UNTRUSTED_DETAIL_KEYS) {
    if (k in details) {
      fenced[k] = neutralizeDeep(details[k])
      delete details[k]
    }
  }
  const r = refusal(tool, e.code, neutralizeMarkers(e.message), neutralizeDeep(details) as Record<string, unknown>, args)
  const keys = Object.keys(fenced)
  if (keys.length === 0) return r
  const sc = r.structuredContent as Record<string, unknown> & { error: { details: Record<string, unknown> } }
  sc.error = { ...sc.error, details: { ...sc.error.details, ...fenced } }
  Object.assign(sc, untrustedFields(keys.map((k) => `error.details.${k}`)))
  const first = r.content[0] as { type: "text"; text: string }
  first.text = `${first.text}\n${untrustedBlock(JSON.stringify(fenced), { sumber: "data-proyek" })}`
  return r
}

const line = (s: string) => neutralizeMarkers(s)

function openResult(tool: string, out: DataOpenReply): CallToolResult {
  const head = [
    `${tool}: ${out.sentence}`,
    `path: ${out.path}; schemaVersion: ${out.schemaVersion}; created: ${out.created}`,
    `counts: ${JSON.stringify(out.counts)}`,
    `glossary: ${out.glossaryPath}`,
    // 1.3.8 row 79b (MIG 4.5): counts only; a reply line, never a refusal.
    ...(out.backfillCandidates ? [backfillCandidatesLine(out.backfillCandidates)] : []),
  ].map(line)
  // glossaryBlock and carriedFrom are already neutralised and named in untrustedFields by openProjectData (R-G6).
  const fenced = { ...(out.glossaryBlock ? { glossaryBlock: out.glossaryBlock } : {}), ...(out.carriedFrom ? { carriedFrom: out.carriedFrom } : {}) }
  const body = Object.keys(fenced).length > 0 ? `\n${untrustedBlock(JSON.stringify(fenced), { sumber: "data-proyek" })}` : ""
  return { content: [{ type: "text", text: `${head.join("\n")}${body}` }], structuredContent: { ok: true, tool, ...(out as unknown as Record<string, unknown>) } }
}

function importResult(tool: string, out: DataImportOutput): CallToolResult {
  const columns = neutralizeDeep(out.columns) as DataImportOutput["columns"]
  const head = [
    `${tool}: ${out.sentence}`,
    `table: ${out.table}; importId: ${out.importId}; rows: ${out.rows}; columns: ${columns.length}; unchanged: ${out.unchanged}; obsoleted: ${out.obsoleted}`,
    ...(out.reusedFrom ? [`reusedFrom: ${out.reusedFrom}`] : []),
    ...(out.formulas ? [`formulas: ${out.formulas.count} (without cached value: ${out.formulas.withoutValue})`] : []),
    `evidence: ${out.evidence}`,
    out.dataLog,
  ].map(line)
  return {
    content: [{ type: "text", text: `${head.join("\n")}\n${untrustedBlock(JSON.stringify(columns), { sumber: "data-proyek" })}` }],
    structuredContent: { ok: true, tool, ...(out as unknown as Record<string, unknown>), columns, ...untrustedFields(["columns.sourceLabel"]) },
  }
}

/** The Indonesian sentence of a migrate reply (counts and names of the objects only, R-G11). */
function migrateSentence(r: MigrateResult): string {
  const objects = r.objects.length > 0 ? ` (${r.objects.join(", ")})` : ""
  if (r.action === "applied") return `Migrasi ${r.id} diterapkan; ${r.objects.length} objek dibuat${objects}; versi skema ${r.schemaVersion}.`
  const lost = r.rowsLost ? `; ${r.rowsLost} baris dibuang` : ""
  const backup = r.backup ? `; cadangan di ${r.backup}` : ""
  return `Migrasi ${r.id} dibatalkan; ${r.objects.length} objek dihapus${objects}${lost}${backup}; versi skema ${r.schemaVersion}.`
}

function upsertResult(tool: string, out: DataUpsertOutput): CallToolResult {
  const head = [
    `${tool}: ${out.sentence}`,
    `upsertId: ${out.upsertId}; inserted: ${out.inserted}; updated: ${out.updated}; skipped: ${JSON.stringify(out.skipped)}; conflictsOpened: ${out.conflictsOpened}; conflictsResolved: ${out.conflictsResolved}; obsoleted: ${out.obsoleted}; partial: ${out.partial}${out.cursor ? `; cursor: ${out.cursor}` : ""}`,
    `evidence: ${out.evidence}`,
    out.dataLog,
    ...(out.finding ? [`finding: ${out.finding}`] : []),
    // G-5c: F-7 / F-5 notes (ids and codes only), passed through unchanged.
    ...(out.findingNotes ?? []).map((n) => `finding: ${n}`),
  ].map(line)
  return okResult(tool, head.join("\n"), out as unknown as Record<string, unknown>)
}

/** The refusal code of a thrown error, for the call log line (never its message). */
function codeOf(e: unknown): string {
  const c = (e as { code?: unknown } | null)?.code
  return typeof c === "string" && /^[A-Z][A-Z0-9_]{1,63}$/.test(c) ? c : "INTERNAL_ERROR"
}

/** Counts of a success, for the call log line (R-G11). */
function countsOf(tool: ListedDataTool, sc: Record<string, unknown>): Record<string, unknown> {
  const pick = (...k: string[]) => Object.fromEntries(k.filter((x) => typeof sc[x] === "number" || typeof sc[x] === "boolean").map((x) => [x, sc[x]]))
  switch (tool) {
    case "studio_data_open":
      return { ...pick("schemaVersion", "created"), counts: sc.counts }
    case "studio_data_import":
      return { ...pick("rows", "unchanged", "obsoleted"), importId: sc.importId }
    case "studio_data_concept":
      return { mapped: sc.mapped }
    case "studio_data_migrate":
      return { ...pick("schemaVersion", "rowsLost"), id: sc.id, action: sc.action }
    case "studio_data_upsert":
      return { ...pick("inserted", "updated", "conflictsOpened", "conflictsResolved", "obsoleted", "partial"), upsertId: sc.upsertId }
    case "studio_data_query":
      return { ...pick("rowCount", "truncated"), queryId: sc.queryId ?? null, runId: sc.runId ?? null }
    case "studio_data_check":
      return { verdict: sc.verdict, runId: sc.runId ?? null }
    case "studio_data_backfill": {
      const scan = (sc.scan ?? {}) as Record<string, unknown>
      return { state: sc.state, record: sc.record, files: scan.files ?? null, truncated: scan.truncated ?? null }
    }
  }
}

/**
 * The seven data tools. `store` is the installed StudioStore (its mission store and document reads); `opts.host` is
 * the host's one DataStoreHost.
 */
export function dataHostExtension(store: DataExtensionStore, opts: DataExtensionOptions): HostToolExtension[] {
  const lookup: DataMissionLookup = missionLookupFromStore(store.missions)
  const dlog = dataLoggerOf(opts.log)
  const now = opts.now ?? (() => new Date())
  const open = makeDataOpen({ host: opts.host, missions: lookup, release: opts.release, now: () => now().getTime() })
  const gate = (input: { mission: string; row?: string }, write: boolean, session: HostToolSession): DataCallGate =>
    dataCallPreamble(lookup, input, { write, fileRoot: session.fileRoot })

  type Run = (input: never, session: HostToolSession, cid: string, args: Record<string, unknown>) => Promise<CallToolResult>
  const run: Record<ListedDataTool, Run> = {
    studio_data_open: async (input: DataOpenInput, session, cid) =>
      openResult("studio_data_open", (await open(input, { tool: "studio_data_open", session, log: opts.log, correlationId: cid })) as DataOpenReply),

    studio_data_import: async (input: DataImportInput, session) => {
      const g = gate(input, true, session)
      return importResult("studio_data_import", await importData(input, { host: opts.host, paths: g.paths, log: dlog, now }))
    },

    studio_data_concept: async (input: DataConceptInput, session) => {
      const g = gate(input, true, session)
      const out = await conceptData(input, { host: opts.host, paths: g.paths, decisions: store.missions, log: dlog, now })
      return okResult("studio_data_concept", [`studio_data_concept: ${out.sentence}`, `glossary: ${out.glossary.path} (${out.glossary.terms} terms)`].map(line).join("\n"), out as unknown as Record<string, unknown>)
    },

    studio_data_migrate: async (input: DataMigrateInput, session) => {
      const g = gate(input, true, session)
      const p = opts.host.pathFor(input.mission, g.paths)
      const ctx = { mission: input.mission, row: input.row, release: opts.release, now: () => now().getTime() }
      const turn = await opts.host.exclusiveMission(
        input.mission,
        g.paths,
        (db) => (input.migration ? applyProjectMigration(db, p, input.migration, ctx) : revertProjectMigration(db, p, input.revert!, ctx)),
        { row: input.row },
      )
      const r = turn.value
      dlog("info", "migrateData", null, { mission: input.mission, row: input.row, id: r.id, action: r.action, schemaVersion: r.schemaVersion, objects: r.objects, rowsLost: r.rowsLost ?? 0 })
      const out: DataMigrateOutput = {
        id: r.id,
        action: r.action,
        schemaVersion: r.schemaVersion,
        ...(r.backup !== undefined ? { backup: r.backup } : {}),
        ...(r.rowsLost !== undefined ? { rowsLost: r.rowsLost } : {}),
        sentence: migrateSentence(r),
      }
      return okResult("studio_data_migrate", [`studio_data_migrate: ${out.sentence}`, `id: ${out.id}; action: ${out.action}; schemaVersion: ${out.schemaVersion}`].map(line).join("\n"), out as unknown as Record<string, unknown>)
    },

    studio_data_upsert: async (input: DataUpsertInput, session, _cid, args) => {
      const g = gate(input, true, session)
      // Conflict hooks: upsertData's default (G-5b CONFLICT_HOOKS). G-5c: the call's new conflicts become one mission
      // finding, written with the calling agent's write options after the data commits (never fails the upsert).
      const findings = conflictFindingSink(store, writeOptions(args, session))
      return upsertResult("studio_data_upsert", await upsertData(input, { host: opts.host, paths: g.paths, log: dlog, now, findings }))
    },

    studio_data_query: async (input: DataQueryInput, session) => {
      // A query with `row` writes meta_query_run, so the row must be running; without `row` it is a read.
      const g = gate(input, input.row !== undefined, session)
      return dataQueryResult(await queryData(input, { host: opts.host, paths: g.paths, query: opts.query, log: dlog, now }))
    },

    studio_data_check: async (input: DataCheckInput, session) => {
      const g = gate(input, input.row !== undefined, session)
      return dataCheckResult(await checkData(input, { host: opts.host, paths: g.paths, query: opts.query, documents: store, log: dlog, now }))
    },

    // 1.3.8 row 79b (MIG 6.2): no mission and no database for status, so no preamble; the folder is the session's
    // file root. Row 80: answer writes only the record (approves nothing). Row 81: record needs a running row (preamble).
    studio_data_backfill: async (input: { action: "status" | "answer" | "record" }, session, _cid, args) => {
      if (input.action === "answer") {
        // 1.3.9 row 59 (DATA B5, reconciliation section 1): a first yes that passes the person checks is scanned here,
        // before the record lock; the answer then registers those candidates in sources.md after the record write.
        // 1.3.9 row 109p (106R-3): both steps run as one turn per project, so a parallel second answer waits and is
        // refused `answered` before any scan.
        const deps = { missions: lookup, log: dlog, now: () => now().getTime() }
        const out = await backfillAnswerSerialised(input as BackfillAnswerInput, session, deps)
        // 1.3.9 row 68 (section 1 step 7): a yes, first or identical repeat, opens the host card; a no opens nothing.
        // The outcome rides on the reply as `card` (structuredContent.card); row 67 writes its sentence and line.
        if (out.answer !== "yes" || !out.mission) return backfillAnswerResult(out)
        const card = await openBackfillCard(store, out.mission.id, () => writeOptions(args, session), dlog)
        return backfillAnswerResult(Object.assign(out, { card }))
      }
      if (input.action === "record") return backfillRecordResult(backfillRecord(input as BackfillRecordInput, session, { missions: lookup, log: dlog, now: () => now().getTime() }))
      if (input.action !== "status") {
        throw new StoreError("SCHEMA_INVALID", `action ${input.action} is not available in this build; use action status`, { field: "action", reason: "not-built" })
      }
      const out = await backfillStatus(session, { missions: lookup, log: dlog, now: () => now().getTime(), ...(opts.backfillRecord ? { record: opts.backfillRecord } : {}) })
      const head = [
        `${BACKFILL_TOOL}: ${out.sentence}`,
        `state: ${out.state}; record: ${out.record}; database: ${out.database}${out.mission ? `; mission: ${out.mission.id} (${out.mission.status})` : ""}`,
        `scan: ${JSON.stringify(out.scan)}`,
        `moves: ${JSON.stringify(out.moves)}`,
      ].map(line)
      // Candidate paths and older figures are project text: inside the untrusted fence only (MIG 12.3, R-G6).
      const fenced = { ...(out.candidates.length > 0 ? { candidates: out.candidates } : {}), ...(out.olderFigures.length > 0 ? { olderFigures: out.olderFigures } : {}) }
      const body = Object.keys(fenced).length > 0 ? `\n${untrustedBlock(JSON.stringify(fenced), { sumber: "data-proyek" })}` : ""
      return { content: [{ type: "text", text: `${head.join("\n")}${body}` }], structuredContent: { ok: true, tool: BACKFILL_TOOL, ...(out as unknown as Record<string, unknown>) } }
    },
  }

  return LISTED_DATA_TOOLS.map((tool): HostToolExtension => {
    const listing = DATA_TOOL_LISTING[tool]
    return {
      name: tool,
      title: listing.title,
      description: listing.description,
      inputSchema: listedSchema(listing.inputSchema),
      toolsets: [DATA_TOOLSET],
      async call(args: Record<string, unknown>, session: HostToolSession): Promise<CallToolResult> {
        const cid = randomUUID()
        const t0 = Date.now()
        const a = (args !== null && typeof args === "object" && !Array.isArray(args) ? args : {}) as Record<string, unknown>
        const ids = {
          correlationId: cid,
          tool,
          ...sessionLogRef(session),
          mission: typeof a.mission === "string" ? a.mission.slice(0, 100) : null,
          row: typeof a.row === "string" ? a.row.slice(0, 10) : null,
        }
        try {
          assertDataInput(tool, a)
          const r = await run[tool](a as never, session, cid, a)
          opts.log("info", DATA_LOG_SOURCE, "data tool call", { ...ids, ok: true, ms: Date.now() - t0, ...countsOf(tool, (r.structuredContent ?? {}) as Record<string, unknown>) })
          return r
        } catch (e) {
          const code = codeOf(e)
          if (code !== "INTERNAL_ERROR") opts.log("warn", DATA_LOG_SOURCE, "data tool refused", { ...ids, ok: false, code, ms: Date.now() - t0 })
          if (isDataToolError(e)) return dataRefusal(tool, e, a)
          // StoreError / MissionToolError -> the mission envelope; anything else is logged with its stack (INTERNAL_ERROR).
          return errorResult(tool, e, opts.log, ids, a)
        }
      },
    }
  })
}

/**
 * C97 (G-P2): after `studio_mission_place` succeeded, the mission's data handle is dropped, so the next data call
 * opens the file at the new project folder. The wrapper keeps the tool's slot and listing; a refused place drops
 * nothing. A failing drop is logged and never turns the place into a refusal (the next call rebinds anyway).
 */
export function dropDataOnPlace(exts: readonly HostToolExtension[], host: Pick<DataStoreHost, "dropMission">, log: MissionLog): HostToolExtension[] {
  return exts.map((e) => {
    if (e.name !== "studio_mission_place" || e.wraps === true) return e
    const inner = e.call.bind(e)
    return {
      ...e,
      async call(args, session, next) {
        const r = await inner(args, session, next)
        const mission = (args as { mission?: unknown } | null)?.mission
        if (r.isError !== true && typeof mission === "string") {
          try {
            await host.dropMission(mission)
          } catch (err) {
            log("warn", `${DATA_LOG_SOURCE}.place`, "data handle not dropped after place", { mission, stack_trace: err instanceof Error ? err.stack : String(err) })
          }
        }
        return r
      },
    }
  })
}
