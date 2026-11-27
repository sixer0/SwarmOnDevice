/**
 * Swarm 1.3.7 group G row G-8: the core of `studio_data_check`, the verifier's data check of one Studio document
 * (spec G 3.9 lines 200-214, 5.1 and 5.2; register rev 2 sections 1 row 7, 2.1 rows 16, 34, 42, 45-48, 3.1 rows
 * 17-18, 5 #40; collection delta 5.2 and 8; decisions U17, C102 (glossary block sha in the source line), C108, CD-7).
 *
 * One call (`ok: true` with a verdict; a finding is never a refusal):
 *  1. Input: `mission`, `documentId`, optional `row` (with `row`, the G-1c row-running check, `deps.checkRow`).
 *  2. The project database of the mission (G-P2 `openMission`); no file -> `DATA_DB_MISSING`.
 *  3. The document's current revision from the Studio store (`deps.documents`); unknown document or revision ->
 *     `NOT_FOUND`. The revision snapshot (`studio.norm/v1` or `/v2`) gives the register and the blocks.
 *  4. Register entries whose `src` starts with `data:` are citations. Each distinct cited `Q-NNNN` / `v_<purpose>` is
 *     re-run once in the query process (a saved query by its stored SQL, a view by `viewQuerySql`, G-6c note):
 *     - unknown or retired saved query, missing view, malformed citation, or a re-run the guards refuse ->
 *       `DATA_REF_UNKNOWN` (the number cannot be traced);
 *     - the result is not one numeric cell, or its value differs from the entry's `v` by half a unit of `dec` or
 *       more -> `DATA_VALUE_MISMATCH`;
 *     - same value, result sha256 prefix different from the citation's hex -> `DATA_HASH_STALE`.
 *     An unavailable query process, a timeout or a busy/foreign file is a refusal (the check did not run), never a
 *     clean run: nothing is written.
 *  5. Glossary (`currentGlossary` of G-7): per `glossary` block, `GLOSSARY_BLOCK_STALE` when the block's sha256 (in
 *     its source line, C102; `x` accepted) is missing or not a prefix of the current glossary sha256; per body row,
 *     `GLOSSARY_TERM_UNKNOWN` when ISTILAH is not a dictionary term or project abbreviation, `GLOSSARY_MEANING_DIFFERS`
 *     when ARTI is not the dictionary's (`glossaryArti` / `glossaryAbbreviationArti`). Prose blocks (not tables, not
 *     figures) are scanned for registered synonyms: one `GLOSSARY_SYNONYM_USED` per synonym found, with the count and
 *     the first `GLOSSARY_SYNONYM_PLACES_MAX` places.
 *  6. With `row`: one write turn records every re-run that returned a result as a `meta_query_run` row of kind
 *     `check` and the call as one `meta_check_run` row (document id, revision number, the 7 counts, mission, row,
 *     `ran_at`) - the record G-14d's `DATA_CHECK_NOT_CLEAN` gate reads (`ProjectDataAnalysis.rowCheckRuns`).
 *
 * R-G11: log lines carry ids, codes and counts only, never SQL, values or document text. R-G6: glossary cells and
 * prose places are document text; the tool layer (`check-tool.ts`) fences them.
 *
 * Imports stay erasable TypeScript without the vendored tool kit, so the tests run under Node.
 */
import { StoreError } from "../../store/errors.ts"
import type { SqliteDb } from "../../store/driver-types.ts"
import { dataEvidenceRef } from "../../store/mission/output-target.ts"
import { DATA_FINDING_CODES, DataToolError, isDataToolError, type DataFindingCode } from "../../data-store/codes.ts"
import { GLOSSARY_SYNONYM_PLACES_MAX, RESULT_SHA_PREFIX_HEX } from "../../data-store/constants.ts"
import type { DataLogger, DataStoreHost } from "../../data-store/data-host.ts"
import type { MissionPathDeps } from "../../data-store/data-path.ts"
import {
  currentGlossary,
  GLOSSARY_ABBREVIATION_RUMAH_PREFIX,
  GLOSSARY_BLOCK_HEADS,
  GLOSSARY_BLOCK_TYPE,
  glossaryAbbreviationArti,
  glossaryArti,
  glossaryBlockSha,
  type CurrentGlossary,
} from "../../data-store/glossary.ts"
import type { QueryClient } from "../../data-store/query-client.ts"
import type { DataCheckFinding, DataCheckInput, DataCheckOutput } from "../../data-store/types.ts"
import { QUERY_ID_PATTERN, QUERY_TOKEN_PREFIX, sha256Hex, VIEW_NAME_PATTERN, viewQuerySql } from "./query.ts"

/**
 * A register `src` that cites the project database: `data:Q-NNNN#<16 hex>` or `data:v_<purpose>#<16 hex>` (register 4)
 * -> the cited query id or view name and the hex; null otherwise (`DATA_REF_UNKNOWN` reason `malformed`). 1.3.7 G-V5
 * (G4-5): parsed by the done gate's F4 parser (`dataEvidenceRef`), so the check and the gate accept the same citations
 * (the view purpose under the name rule, at most 30 characters). Import and upsert tokens are not citations.
 * @internal test seam
 */
export function dataCitationRef(src: string): { ref: string; hex: string } | null {
  const r = dataEvidenceRef(src)
  if (r?.kind === "query") return { ref: r.queryId, hex: r.hash }
  if (r?.kind === "view") return { ref: r.view, hex: r.hash }
  return null
}
/** documentId length accepted by the core (Studio ids are short; the closed schema of the tool layer repeats it). */
export const CHECK_DOCUMENT_ID_MAX = 200

/** Table-family block types (`V/contract/enums.ts` `TABLE_BLOCK_TYPES`) and figure types: not prose for the synonym scan. */
const NOT_PROSE: ReadonlySet<string> = new Set([
  "table", "specTable", "registerTable", "exampleWrongRight", "ruleTable", "checklist", "glossary", "sourceRegister", "ruleIndex",
  "referenceScale", "financialTable", "chart", "diagram", "symbolSheet", "image",
])

/** Query-process codes that mean "the check could not run" (refusal), not "the citation is wrong" (finding). */
const RUN_REFUSALS: ReadonlySet<string> = new Set(["DATA_QUERY_UNAVAILABLE", "DATA_QUERY_TIMEOUT", "DATA_BUSY", "DATA_FILE_FOREIGN", "DATA_FILE_INVALID"])

/** What `studio_data_check` reads from the Studio store (`StudioStore` satisfies it). */
export interface DataCheckDocuments {
  getDocument(id: string): Promise<{ document: { id: string; current_revision_no: number } } | null>
  getRevision(id: string, n: number): Promise<{ revision: { revision_no: number; snapshot: unknown } } | null>
}

/** @internal test seam */
export interface DataCheckDeps {
  host: DataStoreHost
  paths: MissionPathDeps
  query: QueryClient
  documents: DataCheckDocuments
  /** G-1c preamble (bound by G-9a): refuses `DATA_ROW_NOT_RUNNING` unless `row` is running. Called only with `row`. */
  checkRow?: (mission: string, row: string) => void | Promise<void>
  now?: () => Date
  log?: DataLogger
}

/** The `meta_check_run` column of a finding code (D0001: the code in lower case). */
/** @internal test seam */
export function checkRunColumn(code: DataFindingCode): string {
  return code.toLowerCase()
}

export function emptyCounts(): Record<DataFindingCode, number> {
  return Object.fromEntries(DATA_FINDING_CODES.map((c) => [c, 0])) as Record<DataFindingCode, number>
}

// ---- snapshot reading ----

interface SnapshotBlock {
  blockId: string
  address: string | null
  type: string
  content: unknown
  textPlain: string
}

interface Snapshot {
  register: Record<string, { v?: unknown; dec?: unknown; unit?: unknown; src?: unknown }>
  blocks: SnapshotBlock[]
}

/** The register and blocks of a `studio.norm/v1` or `/v2` snapshot (stored parsed, or as JSON text). */
export function readSnapshot(raw: unknown): Snapshot {
  let s = raw
  if (typeof s === "string") {
    try {
      s = JSON.parse(s)
    } catch {
      s = null
    }
  }
  const o = (s && typeof s === "object" ? s : {}) as { register?: unknown; blocks?: unknown; doc?: { register?: unknown } }
  const reg = o.register && typeof o.register === "object" ? o.register : o.doc?.register && typeof o.doc.register === "object" ? o.doc.register : {}
  const blocks = Array.isArray(o.blocks)
    ? o.blocks
        .filter((b): b is Record<string, unknown> => !!b && typeof b === "object")
        .map((b) => ({
          blockId: typeof b.blockId === "string" ? b.blockId : "",
          address: typeof b.address === "string" ? b.address : null,
          type: typeof b.type === "string" ? b.type : "",
          content: b.content,
          textPlain: typeof b.textPlain === "string" ? b.textPlain : "",
        }))
    : []
  return { register: reg as Snapshot["register"], blocks }
}

/** Visible text of a cell, an Inline (`{text}` / `{runs}`), a source line (`{inline}`) or cell paragraphs. */
export function plainText(v: unknown): string {
  if (typeof v === "string") return v
  if (!v || typeof v !== "object") return ""
  if (Array.isArray(v)) return v.map(plainText).join("")
  const o = v as Record<string, unknown>
  if (typeof o.t === "string") return o.t
  if (o.tab === true || o.br !== undefined) return " "
  if (typeof o.text === "string") return o.text
  if (Array.isArray(o.runs)) return o.runs.map(plainText).join("")
  if (o.inline !== undefined) return plainText(o.inline)
  if (Array.isArray(o.paragraphs)) return o.paragraphs.map(plainText).join(" ")
  return ""
}

const norm = (s: string) => s.replace(/\s+/g, " ").trim()
/** Compare form of a glossary cell: one line, single spaces, the R-G5 apostrophe dropped. */
const cellKey = (s: string) => norm(s).replace(/^'(?=[=+\-@])/, "")
const place = (b: SnapshotBlock) => b.address ?? b.blockId ?? "?"

// ---- findings ----

interface Citation {
  key: string
  src: string
  v: unknown
  dec: number
}

type Resolved = { kind: "unknown"; reason: string } | { kind: "sql"; sql: string; sqlSha256: string; queryId?: string; view?: string }

interface Rerun {
  ref: string
  resolved: Extract<Resolved, { kind: "sql" }>
  /** null = the re-run was refused by the guards (a finding, `DATA_REF_UNKNOWN`). */
  ok: { columns: string[]; rows: unknown[][]; rowCount: number; resultSha256: string } | null
  refusal?: string
}

function finding(code: DataFindingCode, message: string, details: Record<string, unknown>): DataCheckFinding {
  return { code, message, details }
}

function resolveRef(db: SqliteDb, ref: string): Resolved {
  if (QUERY_ID_PATTERN.test(ref)) {
    const q = db.get<{ id: string; sql: string; sql_sha256: string }>(`SELECT "id", "sql", "sql_sha256" FROM "meta_query" WHERE "id" = ? AND "status" = 'active'`, [ref])
    return q ? { kind: "sql", sql: q.sql, sqlSha256: q.sql_sha256, queryId: q.id } : { kind: "unknown", reason: "query" }
  }
  if (VIEW_NAME_PATTERN.test(ref)) {
    const v = db.get(`SELECT 1 AS x FROM sqlite_master WHERE type = 'view' AND name = ?`, [ref])
    if (!v) return { kind: "unknown", reason: "view" }
    const sql = viewQuerySql(ref)
    return { kind: "sql", sql, sqlSha256: sha256Hex(sql), view: ref }
  }
  return { kind: "unknown", reason: "malformed" }
}

/** Data citations of the register, in key order. */
function registerCitations(register: Snapshot["register"]): Citation[] {
  return Object.keys(register)
    .sort()
    .map((key) => ({ key, e: register[key] }))
    .filter((x) => !!x.e && typeof x.e === "object" && typeof x.e.src === "string" && x.e.src.startsWith(QUERY_TOKEN_PREFIX))
    .map((x) => ({ key: x.key, src: x.e!.src as string, v: x.e!.v, dec: typeof x.e!.dec === "number" && Number.isInteger(x.e!.dec) ? Math.min(3, Math.max(0, x.e!.dec)) : 0 }))
}

/** True when `actual` shows as `v` at `dec` places (difference under half a unit of the last place). */
export function sameValue(v: number, actual: number, dec: number): boolean {
  return Math.abs(v - actual) < 0.5 * 10 ** -dec - 1e-12 * Math.max(1, Math.abs(v))
}

function citationFindings(c: Citation, runs: Map<string, Rerun | Extract<Resolved, { kind: "unknown" }>>): DataCheckFinding[] {
  const m = dataCitationRef(c.src)
  if (!m) {
    return [finding("DATA_REF_UNKNOWN", `register entry ${c.key}: the source is not a database citation (data:Q-NNNN#<16 hex> or data:v_<purpose>#<16 hex>).`, { key: c.key, src: c.src.slice(0, 120), reason: "malformed" })]
  }
  const { ref, hex } = m
  const r = runs.get(ref)!
  if ("reason" in r) {
    const what = r.reason === "view" ? "is not a view of the project database" : "is not an active saved query of the project database"
    return [finding("DATA_REF_UNKNOWN", `register entry ${c.key}: ${ref} ${what}.`, { key: c.key, ref, reason: r.reason })]
  }
  if (!r.ok) {
    return [finding("DATA_REF_UNKNOWN", `register entry ${c.key}: ${ref} no longer runs (${r.refusal}); the number cannot be traced.`, { key: c.key, ref, reason: "query-failed", code: r.refusal })]
  }
  const ok = r.ok
  const cell = ok.columns.length === 1 && ok.rowCount === 1 && ok.rows.length === 1 ? ok.rows[0]![0] : undefined
  if (typeof cell !== "number" || typeof c.v !== "number") {
    return [finding("DATA_VALUE_MISMATCH", `register entry ${c.key}: ${ref} no longer gives one number (${ok.rowCount} rows, ${ok.columns.length} columns).`, { key: c.key, ref, reason: "not-one-number", rows: ok.rowCount, columns: ok.columns.length })]
  }
  if (!sameValue(c.v, cell, c.dec)) {
    return [finding("DATA_VALUE_MISMATCH", `register entry ${c.key}: the document says ${c.v}, ${ref} now gives ${cell}.`, { key: c.key, ref, documentValue: c.v, dec: c.dec, currentValue: cell, currentHash: ok.resultSha256.slice(0, RESULT_SHA_PREFIX_HEX) })]
  }
  const current = ok.resultSha256.slice(0, RESULT_SHA_PREFIX_HEX)
  if (current !== hex) {
    return [finding("DATA_HASH_STALE", `register entry ${c.key}: same value, but the data behind ${ref} changed (cited #${hex}, now #${current}).`, { key: c.key, ref, citedHash: hex, currentHash: current })]
  }
  return []
}

interface GlossaryRowFinding {
  term: string
  rumah: string
}

function glossaryFindings(blocks: SnapshotBlock[], g: CurrentGlossary): DataCheckFinding[] {
  const out: DataCheckFinding[] = []
  const byTerm = new Map(g.model.concepts.map((c) => [cellKey(c.term).toLowerCase(), c]))
  const byAbbr = new Map(g.model.abbreviations.map((a) => [a.abbreviation.toLowerCase(), a]))
  const heads = GLOSSARY_BLOCK_HEADS.join("|")
  for (const b of blocks) {
    if (b.type !== GLOSSARY_BLOCK_TYPE) continue
    const content = (b.content && typeof b.content === "object" ? b.content : {}) as { x?: unknown; source?: unknown; rows?: unknown }
    const sha = glossaryBlockSha({ x: content.x, source: { text: plainText(content.source) } })
    if (sha === null || !g.sha256.startsWith(sha)) {
      out.push(
        finding("GLOSSARY_BLOCK_STALE", `glossary block ${place(b)}: ${sha === null ? "carries no glossary sha256" : `was pasted from glossary sha256 ${sha.slice(0, 16)}`}; the current glossary is ${g.sha256.slice(0, 16)}. Paste studio_data_open glossaryBlock again.`, {
          place: place(b),
          blockSha: sha === null ? null : sha.slice(0, 16),
          currentSha: g.sha256.slice(0, 16),
        }),
      )
    }
    const rows = Array.isArray(content.rows) ? content.rows : []
    for (const r of rows) {
      const row = (r && typeof r === "object" ? r : {}) as { kind?: unknown; cells?: unknown }
      const cells = Array.isArray(row.cells) ? row.cells.map((c) => cellKey(plainText(c))) : []
      if (row.kind === "header" || cells.join("|") === heads) continue
      const [istilah = "", arti = "", rumah = ""] = cells
      if (istilah === "" && arti === "" && rumah === "") continue
      const who: GlossaryRowFinding = { term: istilah.slice(0, 120), rumah: rumah.slice(0, 120) }
      const abbr = rumah.startsWith(GLOSSARY_ABBREVIATION_RUMAH_PREFIX) ? byAbbr.get(rumah.slice(GLOSSARY_ABBREVIATION_RUMAH_PREFIX.length).toLowerCase()) : undefined
      const concept = byTerm.get(istilah.toLowerCase())
      const abbreviation = abbr ?? (concept ? undefined : byAbbr.get(istilah.toLowerCase()))
      if (!concept && !abbreviation) {
        out.push(finding("GLOSSARY_TERM_UNKNOWN", `glossary block ${place(b)}: "${who.term}" is not a term of the project dictionary.`, { place: place(b), ...who }))
        continue
      }
      const expected = abbreviation ? glossaryAbbreviationArti(abbreviation) : glossaryArti(concept!)
      if (cellKey(expected) !== arti) {
        out.push(
          finding("GLOSSARY_MEANING_DIFFERS", `glossary block ${place(b)}: the meaning of "${who.term}" differs from the project dictionary.`, {
            place: place(b),
            ...who,
            ...(abbreviation ? { abbreviation: abbreviation.abbreviation } : { concept: concept!.id }),
          }),
        )
      }
    }
  }
  return out
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")
const wordRe = (s: string) => new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRe(norm(s)).replace(/ /g, "\\s+")}(?![\\p{L}\\p{N}_])`, "giu")

function synonymFindings(blocks: SnapshotBlock[], g: CurrentGlossary): DataCheckFinding[] {
  const terms = g.model.concepts.map((c) => norm(c.term)).filter((t) => t.length > 0)
  const termSet = new Set(terms.map((t) => t.toLowerCase()))
  // Preferred terms are masked first (longest first), so a synonym inside a term ("harga" in "harga satuan") is not counted.
  const masks = [...terms].sort((a, b) => b.length - a.length).map(wordRe)
  const prose = blocks
    .filter((b) => !NOT_PROSE.has(b.type) && b.textPlain.length > 0)
    .map((b) => ({ place: place(b), text: masks.reduce((t, re) => t.replace(re, (m) => " ".repeat(m.length)), b.textPlain) }))
  const out: DataCheckFinding[] = []
  // Longest synonym first, each one masked after it is counted: "harga" inside "harga per unit" is not counted twice.
  const pairs = g.model.concepts
    .flatMap((c) => c.synonyms.map((syn) => ({ c, s: norm(syn) })))
    .filter((p) => p.s.length > 0 && !termSet.has(p.s.toLowerCase()))
    .sort((a, b) => b.s.length - a.s.length || (a.s < b.s ? -1 : a.s > b.s ? 1 : 0))
  for (const { c, s } of pairs) {
    const re = wordRe(s)
    let count = 0
    const places: string[] = []
    for (const p of prose) {
      const n = p.text.match(re)?.length ?? 0
      if (n === 0) continue
      count += n
      if (places.length < GLOSSARY_SYNONYM_PLACES_MAX && !places.includes(p.place)) places.push(p.place)
      p.text = p.text.replace(re, (m) => " ".repeat(m.length))
    }
    if (count === 0) continue
    out.push(
      finding("GLOSSARY_SYNONYM_USED", `the prose uses "${s.slice(0, 60)}" ${count} time(s) where the term "${norm(c.term).slice(0, 60)}" is required.`, {
        synonym: s.slice(0, 120),
        term: norm(c.term).slice(0, 120),
        concept: c.id,
        count,
        places,
      }),
    )
  }
  return out
}

// ---- the call ----

function checkInput(input: DataCheckInput): void {
  const raw = (input && typeof input === "object" ? input : {}) as unknown as Record<string, unknown>
  const bad = (field: string, message: string) => new StoreError("SCHEMA_INVALID", message, { field })
  if (typeof raw.mission !== "string" || raw.mission.length === 0) throw bad("mission", "mission is required.")
  if (typeof raw.documentId !== "string" || raw.documentId.length === 0 || raw.documentId.length > CHECK_DOCUMENT_ID_MAX) throw bad("documentId", "documentId is the id of a Studio document.")
  if (raw.row !== undefined && (typeof raw.row !== "string" || raw.row.length === 0)) throw bad("row", "row must be a non-empty string.")
}

/**
 * `studio_data_check`. Throws only when the check cannot run: `StoreError` (SCHEMA_INVALID, NOT_FOUND,
 * PATH_OUTSIDE_ROOT, MISSION_NOT_FOUND) or `DataToolError` (DATA_DB_MISSING, DATA_ROW_NOT_RUNNING,
 * DATA_QUERY_UNAVAILABLE, DATA_QUERY_TIMEOUT, DATA_BUSY, DATA_FILE_FOREIGN, DATA_FILE_INVALID); nothing is written
 * then. Every finding is returned with `ok: true`.
 */
export async function checkData(input: DataCheckInput, deps: DataCheckDeps): Promise<DataCheckOutput> {
  const ctx = { mission: input?.mission, row: input?.row, documentId: input?.documentId }
  try {
    return await runCheck(input, deps)
  } catch (e) {
    const code = (e as { code?: string }).code ?? "INTERNAL"
    const known = isDataToolError(e) || e instanceof StoreError
    deps.log?.(known ? "warn" : "error", "checkData", known ? null : e, { ...ctx, code })
    throw e
  }
}

async function runCheck(input: DataCheckInput, deps: DataCheckDeps): Promise<DataCheckOutput> {
  checkInput(input)
  const { mission, row } = input
  const now = deps.now ?? (() => new Date())
  if (row !== undefined) await deps.checkRow?.(mission, row)

  const opened = deps.host.openMission(mission, deps.paths, { create: false })
  if ("missing" in opened) {
    throw new DataToolError("DATA_DB_MISSING", "the project has no database yet; run studio_data_open with create: true first.", { mission })
  }
  const dbPath = deps.host.pathFor(mission, deps.paths).file

  const doc = await deps.documents.getDocument(input.documentId)
  if (!doc) throw new StoreError("NOT_FOUND", "document not found", { documentId: input.documentId })
  // The record names the store's own document.id (the id the row output names and G-14d's gate looks up, ISSUE
  // G-14d-3), never the caller's spelling.
  const documentId = String(doc.document.id)
  const revisionNo = Number(doc.document.current_revision_no)
  const rev = await deps.documents.getRevision(documentId, revisionNo)
  if (!rev) throw new StoreError("NOT_FOUND", "revision not found", { documentId, revisionNo })
  const snap = readSnapshot(rev.revision.snapshot)

  // Step 4: resolve every distinct cited ref once, then re-run it.
  const citations = registerCitations(snap.register)
  const refs = [...new Set(citations.map((c) => dataCitationRef(c.src)?.ref).filter((r): r is string => r !== undefined))]
  const { resolved, glossary } = deps.host.readMission(mission, deps.paths, (db) => ({
    resolved: new Map(refs.map((ref) => [ref, resolveRef(db, ref)] as const)),
    glossary: currentGlossary(db),
  }))
  const runs = new Map<string, Rerun | Extract<Resolved, { kind: "unknown" }>>()
  for (const ref of refs) {
    const r = resolved.get(ref)!
    if (r.kind === "unknown") {
      runs.set(ref, r)
      continue
    }
    const result = await deps.query.run({ dbPath, sql: r.sql, params: [], limits: { rows: 2 } })
    if (!result.ok) {
      if (RUN_REFUSALS.has(result.code)) throw new DataToolError(result.code, result.message, result.details ?? {})
      runs.set(ref, { ref, resolved: r, ok: null, refusal: result.code })
      continue
    }
    runs.set(ref, { ref, resolved: r, ok: { columns: result.columns, rows: result.rows, rowCount: result.rowCount, resultSha256: result.resultSha256 } })
  }

  const findings: DataCheckFinding[] = [...citations.flatMap((c) => citationFindings(c, runs)), ...glossaryFindings(snap.blocks, glossary), ...synonymFindings(snap.blocks, glossary)]
  const counts = emptyCounts()
  for (const f of findings) counts[f.code]++

  // Step 6: the record G-14d reads.
  let runId: string | undefined
  if (row !== undefined) {
    const at = now().toISOString()
    const { value } = await deps.host.writeMission(
      mission,
      deps.paths,
      (db) => {
        for (const r of runs.values()) {
          if ("reason" in r || !r.ok) continue
          db.run(
            `INSERT INTO "meta_query_run" ("id", "kind", "query_id", "view", "sql_sha256", "result_sha256", "row_count", "mission", "mission_row", "ran_at") VALUES (?, 'check', ?, ?, ?, ?, ?, ?, ?, ?)`,
            [nextRunId(db), r.resolved.queryId ?? null, r.resolved.view ?? null, r.resolved.sqlSha256, r.ok.resultSha256, r.ok.rowCount, mission, row, at],
          )
        }
        const cols = DATA_FINDING_CODES.map((c) => `"${checkRunColumn(c)}"`).join(", ")
        const res = db.run(
          `INSERT INTO "meta_check_run" ("document_id", "revision_no", ${cols}, "mission", "mission_row", "ran_at") VALUES (?, ?, ${DATA_FINDING_CODES.map(() => "?").join(", ")}, ?, ?, ?)`,
          [documentId, revisionNo, ...DATA_FINDING_CODES.map((c) => counts[c]), mission, row, at],
        )
        return String(res.lastInsertRowid)
      },
      { row },
    )
    runId = value
  }

  const verdict = findings.length === 0 ? "clean" : "findings"
  deps.log?.("info", "checkData", null, { mission, row: row ?? null, documentId, revisionNo, citations: citations.length, reruns: refs.length, runId: runId ?? null, ...counts })
  return {
    documentId,
    revisionNo,
    verdict,
    findings,
    counts,
    ...(runId !== undefined ? { runId } : {}),
    sentence: sentence({ documentId, revisionNo, citations: citations.length, findings: findings.length, blocking: counts.DATA_VALUE_MISMATCH + counts.DATA_REF_UNKNOWN, runId, row }),
  }
}

function nextRunId(db: SqliteDb): string {
  const last = db.get<{ id: string }>(`SELECT "id" FROM "meta_query_run" ORDER BY "id" DESC LIMIT 1`)
  const n = last ? Number(last.id.slice(2)) + 1 : 1
  if (n > 999_999) throw new DataToolError("DATA_QUERY_INVALID", "the project database holds 999 999 query runs, the most a run id can number.", { limit: "runs" })
  return `R-${String(n).padStart(6, "0")}`
}

function sentence(o: { documentId: string; revisionNo: number; citations: number; findings: number; blocking: number; runId?: string; row?: string }): string {
  const head = `Pemeriksaan data dokumen ${o.documentId} revisi ${o.revisionNo} (${o.citations} angka berasal dari basis data)`
  const body =
    o.findings === 0
      ? "bersih"
      : `${o.findings} temuan${o.blocking > 0 ? `, ${o.blocking} di antaranya angka yang tidak cocok atau tidak dapat dilacak` : ""}`
  const logged = o.runId ? `; tercatat untuk baris ${o.row}` : ""
  return `${head}: ${body}${logged}.`
}
