/**
 * Swarm 1.3.8 row 79b (H138-09, "backfill"; spec MIG 4.4, 4.5, 6.2, 12.3): the `status` action of
 * `studio_data_backfill` and the `DATA_BACKFILL_CANDIDATES` line of the `studio_data_open` reply.
 *
 * `status` needs no mission and no database. The project folder is the calling session's file root (R-G3), never an
 * argument (the closed schema has no field for it). It scans the folder (row 79a `scanBackfill`; the session-start
 * budget `BACKFILL_QUICK_SCAN_MS` only when the call's `_meta["studio/backfillQuick"]` is true, which the model never
 * controls), drops what the project database already holds (`backfillCoverage`), reads the once-per-project answer
 * record and derives one `state` (MIG 6.2):
 *
 * | state    | when                                                                                   |
 * |----------|----------------------------------------------------------------------------------------|
 * | pending  | valid `yes`, its mission `draft`, `approved`, `running` or `paused`                    |
 * | answered | valid `no`; or valid `yes` with its mission `done`, `cancelled` or gone                |
 * | blocked  | no valid answer, and the project database cannot be read (schema guard refuses it)     |
 * | ask      | no valid answer, at least one uncovered candidate                                       |
 * | unknown  | no valid answer, no candidate, the scan was cut by a cap (or the folder was unreadable) |
 * | none     | no valid answer, no candidate, the scan is complete (or the folder is refused, RC-11)   |
 *
 * A `yes` naming a mission of another project folder makes the record invalid (MIG 12.2: fail closed, so the agent
 * asks). The record is `docs/00_register/backfill.json` (data-store/backfill-record.ts), read by `readRecordView` unless
 * `BackfillStatusDeps.record` replaces it. The same tool has the `answer` and `record` actions below. `moves.unverified`:
 * every `moved` / `partial` entry is re-checked against `meta_import` (MIG 8.2), and one whose import id is missing,
 * absent from the database, or whose `file_sha256` is not the file's current hash is counted unverified, never trusted.
 *
 * Secret-named data files (U28 Q10) are never offered: `scan.flagged` counts them (no names) and they stay counted in
 * `scan.skipped` too. A mission takes at most `BACKFILL_MISSION_SOURCES_MAX` sources (MIG 7.2): `scan.followUp` counts
 * the uncovered files beyond that, for a follow-up mission.
 *
 * MIG 12.3: candidate paths are project text; they come back through `neutralizeDeep`, named in `untrustedFields`, and
 * only inside the untrusted fence of the text reply. The sentence and the counts carry no path. Log lines carry counts
 * and the state only (R-G11).
 */
import { realpathSync } from "node:fs"
import path from "node:path"
import { neutralizeDeep, untrustedBlock, untrustedFields } from "../../../vendor/scripts/studio/mcp/tool-kit"
import { backfillCoverage, BackfillCoverageReader, classifyBackfillFiles, scanBackfill } from "../../data-store/backfill-scan.ts"
import {
  BACKFILL_DOCUMENTS_MAX,
  BACKFILL_MOVES_MAX,
  BackfillImportReader,
  hashProjectFile,
  readBackfillProof,
  readBackfillRecord,
  withBackfillRecordLock,
  writeBackfillProof,
  writeBackfillRecord,
  type BackfillMove,
  type BackfillOlderFigures,
  type BackfillRecord,
} from "../../data-store/backfill-record.ts"
import { DataToolError, type DATA_BACKFILL_PERSON_ONLY_REASONS } from "../../data-store/codes.ts"
import { appendRegisterSources } from "../../data-store/register-write.ts"
import { isPlainSegment } from "../../store/mission/deliverable-path.ts"
import { CHAT_QUOTE_MIN_CHARS, chatQuoteSha256, normaliseQuote } from "../../store/mission/decision-sync.ts"
import { StoreError } from "../../store/errors.ts"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { BACKFILL_LIST_MAX, BACKFILL_MISSION_SOURCES_MAX } from "../../data-store/constants.ts"
import type { DataLogger } from "../../data-store/data-host.ts"
import type { BackfillCandidate, BackfillScanResult } from "../../data-store/types.ts"
import { MISSION_ID_PATTERN } from "../mission/schemas.ts"
import type { HostToolSession } from "../tool-table.ts"
import { dataCallPreamble, type DataMissionLookup } from "./preamble.ts"
import type { BackfillAnswerReply } from "./backfill-replies.ts"

// Row 109h (ISSUE 19): the answer reply builders live in backfill-replies.ts; existing importers keep this name.
export { backfillAnswerResult } from "./backfill-replies.ts"

/** MIG 6.2 `state` values. */
type BackfillState = "ask" | "pending" | "answered" | "none" | "unknown" | "blocked"

/** Mission statuses under which a `yes` is still pending (MIG 6.2). */
const PENDING_STATUSES: ReadonlySet<string> = new Set(["draft", "approved", "running", "paused"])
const MISSION_ID_RE = new RegExp(MISSION_ID_PATTERN)

/**
 * The once-per-project answer as row 80's reader returns it. `invalid` = the file exists but is not a valid record
 * (fail closed: the person is asked again).
 */
/** @internal test seam */
export type BackfillRecordView =
  | { state: "absent" }
  | { state: "invalid" }
  | {
      state: "valid"
      answer: "yes" | "no"
      answeredAt: string
      mission?: string
      moves?: ReadonlyArray<{ status: "moved" | "partial" | "not-moved"; path?: string; importId?: string }>
      olderFigures?: readonly unknown[]
    }

/** Reads `docs/00_register/backfill.json` of a project folder (row 80). */
export type BackfillRecordReader = (projectDir: string) => BackfillRecordView

/** The production reader of `docs/00_register/backfill.json` (no link followed; invalid fails closed). */
const readRecordView: BackfillRecordReader = (projectDir) => {
  const r = readBackfillRecord(projectDir)
  if (r.state !== "valid") return { state: r.state }
  return {
    state: "valid",
    answer: r.record.answer,
    answeredAt: r.record.answeredAt,
    ...(r.record.mission ? { mission: r.record.mission } : {}),
    moves: r.record.moves,
    olderFigures: r.record.olderFigures,
  }
}

/** @internal test seam */
export interface BackfillStatusDeps {
  missions: DataMissionLookup
  log?: DataLogger
  /** The record reader (default: `readRecordView`, the real `docs/00_register/backfill.json`). */
  record?: BackfillRecordReader
  now?: () => number
  /** Test seams of the scanner (RC-11 home folder, caps). */
  homeDir?: string
  limits?: { maxFiles?: number; maxBytes?: number; maxMs?: number }
  /** Row 81 test seam: the `meta_import` reader of the unverified re-check (default: read-only, logs through `log`). */
  imports?: BackfillImportReader
}

interface BackfillScanSummary {
  files: number
  tables: number
  rows: number
  truncated: boolean
  /** Files not considered (unreadable, JSON over the read cap, not regular, ...) plus secret-named data files. */
  skipped: number
  /** Secret-named data files (U28 Q10): never read, never offered; also inside `skipped`. Names are never returned. */
  flagged: number
  /** MIG 7.2: uncovered files beyond `BACKFILL_MISSION_SOURCES_MAX`, left for a follow-up mission (only when > 0). */
  followUp?: number
  listed: number
  more: number
  links: number
  /** RC-11: the folder was not walked at all. */
  rootSkipped?: string
}

interface BackfillStatusReply {
  state: BackfillState
  record: "absent" | "valid" | "invalid"
  answer?: "yes" | "no"
  answeredAt?: string
  mission?: { id: string; status: string }
  database: "absent" | "present" | "unreadable"
  scan: BackfillScanSummary
  candidates: BackfillCandidate[]
  moves: { moved: number; partial: number; notMoved: number; unverified: number }
  olderFigures: unknown[]
  sentence: string
  untrusted?: true
  untrustedFields?: string[]
  untrustedNote?: string
}

/** The session's `_meta["studio/backfillQuick"]` mark (set by sessionForCall once tool-table.ts carries it, K-41). */
function quickOf(session: HostToolSession): boolean {
  return (session as HostToolSession & { backfillQuick?: unknown }).backfillQuick === true
}

function realOrResolved(dir: string): string {
  try {
    return realpathSync(dir)
  } catch {
    return path.resolve(dir)
  }
}

/** Totals over a candidate list, by the scanner's own rule (row 79a `totals`): tables = Markdown parts. */
function totalsOf(candidates: readonly BackfillCandidate[]) {
  return {
    files: candidates.length,
    tables: candidates.reduce((n, c) => n + (c.kind === "md" ? c.parts.length : 0), 0),
    rows: candidates.reduce((n, c) => n + (c.rows ?? 0), 0),
  }
}

const skippedOf = (s: BackfillScanResult) => Object.values(s.skipped).reduce((n, v) => n + (v ?? 0), 0) + s.flagged.length

/**
 * The status sentence plus two notices: the follow-up mission when the files exceed one mission (MIG 7.2), and the
 * count of secret-named files held back (U28 Q10) where files are offered or looked for. Counts only, never a name.
 */
function statusSentence(r: Omit<BackfillStatusReply, "sentence">): string {
  const parts = [stateSentence(r)]
  const { followUp, flagged } = r.scan
  if (followUp && (r.state === "ask" || r.state === "pending")) {
    parts.push(`Satu misi memuat paling banyak ${BACKFILL_MISSION_SOURCES_MAX} berkas; ${followUp} berkas sisanya dipindahkan dengan misi lanjutan setelah misi ini selesai.`)
  }
  if (flagged > 0 && (r.state === "ask" || r.state === "none" || r.state === "unknown")) {
    parts.push(`${flagged} berkas data bernama seperti kredensial tidak dibaca dan tidak ditawarkan; sampaikan jumlahnya saja kepada pengguna.`)
  }
  return parts.join(" ")
}

/** One plain Indonesian sentence per state: counts, the answer and a pattern-checked mission id only, never a path. */
function stateSentence(r: Omit<BackfillStatusReply, "sentence">): string {
  const { files, tables, rows } = r.scan
  switch (r.state) {
    case "ask":
      return `Ada ${files} berkas berisi data mentah lama (${tables} tabel, sekitar ${rows} baris) yang belum ada di basis data proyek; tanyakan sekali kepada pengguna dalam balasan Anda, bukan dengan kotak pertanyaan, apakah semuanya dipindahkan, lalu akhiri giliran Anda; catat jawaban yang diketik pengguna dengan action "answer" dan quote berisi kata-katanya persis. Jangan menjawab atas nama pengguna.`
    case "pending":
      return `Misi migrasi data ${r.mission!.id} berstatus ${r.mission!.status}; lanjutkan misi itu, atau sampaikan bahwa misi menunggu persetujuan pengguna di kartu misi.`
    case "answered":
      return r.answer === "no"
        ? "Pengguna sudah menjawab tidak; jangan tanyakan lagi untuk proyek ini."
        : "Pengguna sudah menjawab ya dan misi migrasinya sudah selesai, dibatalkan atau tidak ada lagi; tidak ada yang perlu ditanyakan."
    case "blocked":
      return "Basis data proyek tidak dapat dibaca (pemeriksaan skema menolaknya); hentikan, laporkan kepada pengguna, dan jangan memperbaikinya sendiri."
    case "unknown":
      return r.scan.rootSkipped
        ? "Folder proyek tidak dapat dibaca, jadi pemeriksaan data lama belum selesai."
        : "Pemeriksaan berhenti pada batas jumlah berkas, ukuran atau waktu sebelum menemukan data mentah; panggil status lagi tanpa batas cepat sebelum pekerjaan misi."
    case "none":
      return r.scan.rootSkipped
        ? "Folder ini terlalu luas untuk diperiksa (folder rumah, akar disk atau volume), jadi tidak ada data lama yang ditawarkan."
        : "Tidak ada data mentah lama di luar basis data proyek."
  }
}

/**
 * `studio_data_backfill {action: "status"}` for the session's project folder (MIG 6.2). Read-only: writes nothing,
 * opens the database read-only, never creates it.
 */
export async function backfillStatus(session: HostToolSession, deps: BackfillStatusDeps): Promise<BackfillStatusReply> {
  const projectDir = session.fileRoot
  const quick = quickOf(session)
  const scan = await scanBackfill(projectDir, {
    quick,
    ...(deps.now ? { now: deps.now } : {}),
    ...(deps.homeDir ? { homeDir: deps.homeDir } : {}),
    ...(deps.limits ? { limits: deps.limits } : {}),
  })
  const coverage = backfillCoverage(projectDir, scan.candidates, new BackfillCoverageReader(deps.log ? { log: deps.log } : {}))

  // The record (row 80), then the mission it names: a `yes` of another folder's mission is not trusted (MIG 12.2).
  let view = (deps.record ?? readRecordView)(projectDir)
  let mission: { id: string; status: string } | null | undefined
  if (view.state === "valid" && view.answer === "yes") {
    const id = view.mission
    const found = typeof id === "string" && MISSION_ID_RE.test(id) ? deps.missions(id) : undefined
    if (found === undefined) view = { state: "invalid" }
    else if (found && found.projectDir !== null && realOrResolved(found.projectDir) !== realOrResolved(projectDir)) view = { state: "invalid" }
    else if (found && found.projectDir === null) view = { state: "invalid" }
    else mission = found ? { id: found.id, status: found.status } : null
  }

  const uncovered = coverage.uncovered
  const listed = uncovered.slice(0, BACKFILL_LIST_MAX)
  const summary: BackfillScanSummary = {
    ...totalsOf(uncovered),
    truncated: scan.truncated,
    skipped: skippedOf(scan),
    flagged: scan.flagged.length,
    listed: listed.length,
    more: uncovered.length - listed.length,
    links: scan.links,
    ...(scan.rootSkipped ? { rootSkipped: scan.rootSkipped } : {}),
    ...(uncovered.length > BACKFILL_MISSION_SOURCES_MAX ? { followUp: uncovered.length - BACKFILL_MISSION_SOURCES_MAX } : {}),
  }

  let state: BackfillState
  if (view.state === "valid") state = view.answer === "no" || !mission || !PENDING_STATUSES.has(mission.status) ? "answered" : "pending"
  else if (coverage.database === "unreadable") state = "blocked"
  else if (uncovered.length > 0) state = "ask"
  else if (scan.truncated || scan.rootSkipped === "root-unreadable") state = "unknown"
  else state = "none"

  const moves = { moved: 0, partial: 0, notMoved: 0, unverified: 0 }
  if (view.state === "valid") {
    for (const m of view.moves ?? []) {
      if (m.status === "moved") moves.moved++
      else if (m.status === "partial") moves.partial++
      else if (m.status === "not-moved") moves.notMoved++
    }
    const known = new Map(scan.candidates.flatMap((c) => (c.sha256 ? [[c.path, c.sha256] as const] : [])))
    moves.unverified = unverifiedMoves(projectDir, view.moves ?? [], known, deps.imports ?? new BackfillImportReader(deps.log ? { log: deps.log } : {}))
  }

  const base: Omit<BackfillStatusReply, "sentence"> = {
    state,
    record: view.state,
    ...(view.state === "valid" ? { answer: view.answer, answeredAt: view.answeredAt } : {}),
    ...(mission ? { mission } : {}),
    database: coverage.database,
    scan: summary,
    candidates: neutralizeDeep(listed) as BackfillCandidate[],
    moves,
    olderFigures: view.state === "valid" ? (neutralizeDeep([...(view.olderFigures ?? [])]) as unknown[]) : [],
  }
  const reply: BackfillStatusReply = { ...base, sentence: statusSentence(base) }
  const fenced = [...(listed.length > 0 ? ["candidates.path"] : []), ...(reply.olderFigures.length > 0 ? ["olderFigures"] : [])]
  if (fenced.length > 0) Object.assign(reply, untrustedFields(fenced))
  deps.log?.("info", "backfillStatus", null, {
    state,
    record: view.state,
    database: coverage.database,
    quick,
    files: summary.files,
    tables: summary.tables,
    rows: summary.rows,
    truncated: summary.truncated,
    skipped: summary.skipped,
    flagged: summary.flagged,
    followUp: summary.followUp ?? 0,
    links: summary.links,
    rootSkipped: summary.rootSkipped ?? null,
  })
  return reply
}

/** MIG 4.5: what the open reply reports about the files its inventory just hashed. */
export interface BackfillOpenCandidates {
  files: number
  tables: number
  rows: number
}

/**
 * MIG 4.5: the uncovered raw-data files among those the `studio_data_open` inventory just hashed (their sha256 is
 * reused, no extra walk), or null when there are none. Never throws: a failure is logged and reads as none, because
 * the line is informational and the open call must not fail on it.
 */
export async function backfillOpenCandidates(
  projectDir: string,
  files: ReadonlyArray<{ path: string; sha256: string }>,
  o: { log?: DataLogger; now?: () => number; homeDir?: string } = {},
): Promise<BackfillOpenCandidates | null> {
  if (files.length === 0) return null
  try {
    const found = await classifyBackfillFiles(
      projectDir,
      files.map((f) => ({ path: f.path, sha256: f.sha256 })),
      { ...(o.now ? { now: o.now } : {}), ...(o.homeDir ? { homeDir: o.homeDir } : {}) },
    )
    if (found.candidates.length === 0) return null
    const coverage = backfillCoverage(projectDir, found.candidates, new BackfillCoverageReader(o.log ? { log: o.log } : {}))
    if (coverage.uncovered.length === 0) return null
    return totalsOf(coverage.uncovered)
  } catch (e) {
    o.log?.("warn", "backfillOpenCandidates", e, { files: files.length })
    return null
  }
}

/** The `DATA_BACKFILL_CANDIDATES` reply line (MIG 4.5, register N-05): a line, never a refusal, not in `DATA_CODES`. */
export function backfillCandidatesLine(c: BackfillOpenCandidates): string {
  return `DATA_BACKFILL_CANDIDATES: ${c.files} files under the scanned folders hold raw data (${c.tables} tables, about ${c.rows} rows) that is not in the project database; studio_data_backfill {action: "status"} lists them`
}

// ---- row 80: the `answer` action (MIG 5.3-5.6, 6.2 answer rules, 12.1, 12.5; RC-10) ----

/** @internal test seam */
export interface BackfillAnswerInput {
  action: "answer"
  answer?: "yes" | "no"
  mission?: string
  /** 1.3.9 (CONSENT B1, F1): the person's exact typed words; checked against the host's `userQuote` hash, never stored. */
  quote?: string
  row?: string
  move?: unknown
  document?: unknown
}

/** @internal test seam */
export interface BackfillAnswerDeps {
  /** Read-only: `answer` looks the mission up and never writes to it (MIG 6.2 rule 6, ruling (c)). */
  missions: DataMissionLookup
  log?: DataLogger
  now?: () => number
  /**
   * 1.3.9 row 59 (DATA B5 step 1.2, names register DATA 11): the pre-scanned candidates of an accepted yes, from
   * `backfillRegisterCandidates`. Absent: no `sources.md` write and the 1.3.8 reply (direct callers, existing tests).
   */
  registerCandidates?: BackfillRegisterCandidates
}

/** DATA B5 step 1.2: what the handler scanned for a yes that passed the person checks (counts and hashes, no reads later). */
interface BackfillRegisterCandidates {
  /** The coverage's `uncovered` list (what the mission migrates). */
  candidates: readonly Pick<BackfillCandidate, "path" | "bytes" | "sha256">[]
  /** `scan.flagged.length`: secret-named files, a count only. */
  flagged: number
  truncated: boolean
  database: "absent" | "present" | "unreadable"
  /** Every `meta_source.id`, all statuses (`BackfillCoverageReader.sourceIds`). */
  sourceIds: readonly string[]
}

/** @internal test seam */
export interface BackfillRegisterDeps extends BackfillAnswerDeps {
  /** Test seams of the scanner (RC-11 home folder, caps) and the scan itself (spy for A5.15). */
  homeDir?: string
  limits?: { maxFiles?: number; maxBytes?: number; maxMs?: number }
  scan?: typeof scanBackfill
}

const CLOSED_STATUSES: ReadonlySet<string> = new Set(["done", "cancelled"])

// ---- 1.3.9 row 71: the typed-by-person guard (CONSENT B1, B2 as amended by C-07, B6 T4 with R7; S1; RC-A; RC-G) ----

/** Row 109h (ISSUE 9): the one list of reasons is `DATA_BACKFILL_PERSON_ONLY_REASONS` (codes.ts). */
type PersonOnlyReason = (typeof DATA_BACKFILL_PERSON_ONLY_REASONS)[number]

/** CONSENT B6 T4, one message per `details.reason` (`no-person-proof` as amended by R7, C-15: where to type). */
const PERSON_ONLY_TEXT: Readonly<Record<PersonOnlyReason, string>> = {
  subagent: "only the root session records the historical-data answer; a subagent cannot",
  "no-person-proof":
    "no proof that the person typed this answer: ask them in your reply, end your turn, then send their exact words as quote; only words typed in the Swarm chat window count (not the Office pane, a question box, Mission Control or the CLI)",
  "quote-mismatch": "the quote is not the person's verified words: send their exact words from their latest message",
  "quote-too-short": "the quote needs at least 2 characters of the person's own words",
  answered: "the person already answered for this project; their answer stands and is not asked again",
}

function personOnly(reason: PersonOnlyReason): never {
  throw new DataToolError("DATA_BACKFILL_PERSON_ONLY", PERSON_ONLY_TEXT[reason], { reason })
}

/**
 * S1 (04a, reconciliation 3.2): closed polarity lists. A quote under `SHORT_QUOTE_CHARS` code points is the person's
 * whole message (OC `chatQuoteProof` matches a short quote only against the whole message, `catalog.ts`
 * `CHAT_QUOTE_SHORT_CHARS` = 12); when it is on the opposite list it contradicts the answer.
 */
const BACKFILL_NO_WORDS: ReadonlySet<string> = new Set(["tidak", "no", "jangan", "nggak", "gak", "enggak", "bukan", "batal"])
const BACKFILL_YES_WORDS: ReadonlySet<string> = new Set(["ya", "yes", "iya", "boleh", "oke", "ok", "setuju"])
const SHORT_QUOTE_CHARS = 12
const USER_QUOTE_ID_RE = /^[A-Za-z0-9_]{1,128}$/
const USER_QUOTE_SHA_RE = /^[0-9a-f]{64}$/

/** What proved the person's answer: their typed chat message (its id from the host meta), or an attested session. */
type BackfillPersonProof = { kind: "chat"; messageID: string } | { kind: "attested" }

/**
 * Reconciliation section 1 step 4 (CONSENT B1 steps 2-6, S1; R3): the person checks of an `answer` call, pure (no read,
 * no write). Step 2 (subagent) is repeated here so a direct caller is guarded too. Throws DATA_BACKFILL_PERSON_ONLY.
 * `backfillAnswer` calls it before any write; row 59's `backfillRegisterCandidates` (this file) runs the scan only after
 * it passed, so its production readers sit in this file and the export serves the tests.
 * @internal test seam
 */
export function backfillAnswerPreCheck(input: Pick<BackfillAnswerInput, "answer" | "quote"> & { action?: string }, session: HostToolSession): BackfillPersonProof {
  if (session.callerParent !== undefined) personOnly("subagent")
  if (session.attested === true) return { kind: "attested" }
  const m = session.userQuote
  const wellFormed =
    m !== undefined && typeof m.messageID === "string" && USER_QUOTE_ID_RE.test(m.messageID) && Number.isInteger(m.time) && m.time > 0 && typeof m.sha256 === "string" && USER_QUOTE_SHA_RE.test(m.sha256)
  if (!wellFormed || typeof input.quote !== "string" || input.quote.length === 0) personOnly("no-person-proof")
  if (chatQuoteSha256(input.quote!) !== m!.sha256) personOnly("quote-mismatch")
  const q = normaliseQuote(input.quote!)
  const chars = [...q].length
  if (chars < CHAT_QUOTE_MIN_CHARS) personOnly("quote-too-short")
  if (chars < SHORT_QUOTE_CHARS) {
    const word = q.toLowerCase().replace(/^[\s.,!?;:]+|[\s.,!?;:]+$/gu, "")
    if ((input.answer === "yes" && BACKFILL_NO_WORDS.has(word)) || (input.answer === "no" && BACKFILL_YES_WORDS.has(word))) personOnly("quote-mismatch")
  }
  return { kind: "chat", messageID: m!.messageID }
}

/** The one verdict of an `answer` call that passed every read-only check (row 109h, ISSUE 4). */
type BackfillAnswerVerdict =
  | { kind: "repeat"; mission: { id: string; status: string }; record: BackfillRecord; proof: "chat" | "attested" }
  | { kind: "first-yes"; mission: { id: string; status: string }; proven: BackfillPersonProof }
  | { kind: "no"; proven: BackfillPersonProof }

/**
 * 1.3.9 row 109h (code review ISSUE 4; reconciliation section 1 steps 1-4, R3): the read-only checks of an `answer`
 * call, in the binding order, shared by `backfillAnswer` and its pre-scan `backfillRegisterCandidates` so the two can
 * never drift. Throws the refusal; otherwise returns `repeat`, `first-yes` or `no`. (1) shape and mission, a yes
 * binding only a draft mission (RC-A) unless it is an identical repeat; (2) subagent; (3) the identical repeat;
 * (4) `backfillAnswerPreCheck`; then finality (C-07): any other valid record refuses `answered` here too, so a refused
 * answer never scans. `backfillAnswer` repeats the finality test inside the record lock (the scan runs in between).
 * `log` undefined: the pre-scan logs nothing, because `backfillAnswer` logs the same refusal.
 */
function answerVerdict(input: BackfillAnswerInput, session: HostToolSession, missions: DataMissionLookup, log: DataLogger | undefined): BackfillAnswerVerdict {
  const projectDir = session.fileRoot
  const found = answerMission(input, projectDir, missions)
  const prev = readBackfillRecord(projectDir)
  const repeat = session.callerParent === undefined ? identicalRepeat(input, prev, projectDir, log) : null
  // Step 1, RC-A: a yes binds only a draft mission. An identical repeat is exempt, so a repeat after the person
  // approved reaches the card step (row 68 answers `not-draft`); a subagent is not, so its order stays step 1 first.
  if (found && found.status !== "draft" && !repeat) {
    throw new StoreError("MISSION_CLOSED", `the mission is ${found.status}; a backfill yes binds only a draft mission: draft a new backfill mission, then answer`, {
      mission: found.id,
      status: found.status,
      reason: "not-draft",
    })
  }
  if (session.callerParent !== undefined) personOnly("subagent")
  if (repeat) return { kind: "repeat", mission: found!, ...repeat }
  let proven: BackfillPersonProof
  try {
    proven = backfillAnswerPreCheck(input, session)
  } catch (e) {
    log?.("warn", "backfillAnswer", null, { refused: "DATA_BACKFILL_PERSON_ONLY", reason: (e as DataToolError).details?.reason ?? null, answer: input.answer })
    throw e
  }
  if (prev.state === "valid") refuseAnswered(input, log)
  return found ? { kind: "first-yes", mission: found, proven } : { kind: "no", proven }
}

/** Step 6, C-07: any valid record, typed or not, is final for the data tool (CONSENT B2.2 dropped, R8). */
function refuseAnswered(input: BackfillAnswerInput, log: DataLogger | undefined): never {
  log?.("warn", "backfillAnswer", null, { refused: "DATA_BACKFILL_PERSON_ONLY", reason: "answered", answer: input.answer })
  return personOnly("answered")
}

/**
 * Reconciliation section 1 step 3 (RC-G, R5): the current record and its proof, read-only. An identical repeat is a
 * yes naming the record's mission while the record is a valid yes whose proof binds (CONSENT B3.1). A proof that is
 * absent, unreadable or unbound is logged by fault name only (B3.3) and gives no repeat.
 */
function identicalRepeat(
  input: BackfillAnswerInput,
  r: ReturnType<typeof readBackfillRecord>,
  projectDir: string,
  log: DataLogger | undefined,
): { record: BackfillRecord; proof: "chat" | "attested" } | null {
  if (input.answer !== "yes" || input.mission === undefined) return null
  if (r.state !== "valid" || r.record.answer !== "yes" || r.record.mission !== input.mission) return null
  const p = readBackfillProof(projectDir, { answer: "yes", answeredAt: r.record.answeredAt, mission: r.record.mission })
  if (p.state !== "valid") {
    log?.("info", "backfillAnswer", null, { repeat: false, proof: p.state === "none" ? p.fault : "absent" })
    return null
  }
  return { record: r.record, proof: p.proof.kind }
}

/**
 * `studio_data_backfill {action: "answer"}`: records the person's yes or no once for the session's project folder.
 * A `no` writes only the record: no database, no mission, no source (MIG 5.5). A `yes` needs the drafted mission of
 * this folder and approves nothing: the mission is read, never written; the person approves it on the card (12.1).
 *
 * 1.3.9 row 71, in the binding order of reconciliation section 1: (1) shape and mission, a yes binding only a draft
 * mission (RC-A); (2) subagent; (3) an identical repeat yes writes nothing; (4) `backfillAnswerPreCheck`; (5) the scan,
 * yes only (row 59); (6) inside the record lock: finality (C-07: any valid record refuses `answered`), then the proof,
 * then the record. The quote is never stored, logged or echoed. Row 109p: the handler reaches it through
 * `backfillAnswerSerialised` (one turn per project); the export serves the tests.
 * @internal test seam
 */
export function backfillAnswer(input: BackfillAnswerInput, session: HostToolSession, deps: BackfillAnswerDeps): BackfillAnswerReply {
  const projectDir = session.fileRoot
  const verdict = answerVerdict(input, session, deps.missions, deps.log)
  if (verdict.kind === "repeat") {
    // Step 3: no quote needed, nothing written (no record, no proof, no sources.md), no scan; the card step (row 68) follows.
    const rec = verdict.record
    const m = verdict.mission
    deps.log?.("info", "backfillAnswer", null, { answer: "yes", mission: rec.mission ?? null, repeat: true, proof: verdict.proof })
    return {
      answer: "yes",
      answeredAt: rec.answeredAt,
      mission: m,
      record: "valid",
      replaced: "valid",
      bak: false,
      history: rec.history.length,
      proof: verdict.proof,
      repeat: true,
      // Reconciliation 8.3: a repeat reads like a first yes; the card step's sentence replaces this (row 67).
      sentence: `Jawaban ya sudah dicatat untuk misi ${m.id} (status ${m.status}); jawaban ini tidak menyetujui misi: pengguna menyetujuinya di kartu misi.`,
    }
  }
  const mission = verdict.kind === "first-yes" ? verdict.mission : null
  const proven = verdict.proven
  // Step 5 (row 59): the handler ran the scan and read the source ids before this call, for a yes only and only after
  // the same verdict passed (`backfillRegisterCandidates`, R3); they arrive as `deps.registerCandidates`.
  const at = new Date((deps.now ?? Date.now)()).toISOString().replace(/\.\d{3}Z$/, "Z")
  const out = withBackfillRecordLock(projectDir, () => {
    const prev = readBackfillRecord(projectDir)
    // Step 6, C-07, again under the lock: a record written after the verdict is final too.
    if (prev.state === "valid") refuseAnswered(input, deps.log)
    const record: BackfillRecord = {
      version: 1,
      answer: input.answer!,
      answeredAt: at,
      ...(mission ? { mission: mission.id } : {}),
      history: [],
      moves: [],
      olderFigures: [],
    }
    // CONSENT B3.2: the proof first (C-14 keys only), then the record; a crash between them leaves a proof that does
    // not bind, which is harmless. A failed proof write throws before the record is touched.
    writeBackfillProof(projectDir, {
      version: 1,
      ...(mission ? { answer: "yes" as const, mission: mission.id } : { answer: "no" as const }),
      answeredAt: at,
      ...(proven.kind === "chat" ? { kind: "chat" as const, messageID: proven.messageID } : { kind: "attested" as const }),
    } as Parameters<typeof writeBackfillProof>[1])
    // An invalid file is kept as .bak first (MIG 5.4); a link or a non-regular file there is refused, never followed.
    const w = writeBackfillRecord(projectDir, record, { keepOld: prev.state === "invalid" })
    // DATA B5 step 1.3 (row 59): only after the record write succeeded, still inside the one lock turn; never throws
    // and never undoes the answer (reconciliation section 1 step 6).
    const rc = mission ? deps.registerCandidates : undefined
    const register = rc ? registerSources(projectDir, rc, mission!.id, at, deps.log) : undefined
    return { replaced: prev.state, bak: w.bak, history: 0, ...register }
  })
  const reply: BackfillAnswerReply = {
    answer: input.answer!,
    answeredAt: at,
    ...(mission ? { mission } : {}),
    record: "valid",
    ...out,
    proof: proven.kind,
    repeat: false,
    sentence:
      input.answer === "no"
        ? "Jawaban tidak sudah dicatat; tidak ada basis data, misi atau sumber yang dibuat, dan proyek ini tidak akan ditanya lagi."
        : `Jawaban ya sudah dicatat untuk misi ${mission!.id} (status ${mission!.status}); jawaban ini tidak menyetujui misi: pengguna menyetujuinya di kartu misi.`,
  }
  deps.log?.("info", "backfillAnswer", null, {
    answer: reply.answer,
    mission: mission?.id ?? null,
    proof: proven.kind,
    replaced: out.replaced,
    bak: out.bak,
    history: out.history,
    ...(out.registered !== undefined ? { registered: out.registered, skipped: out.skipped, registerReason: out.registerReason ?? null, scanTruncated: out.scanTruncated === true } : {}),
  })
  return reply
}

/**
 * 1.3.9 row 59 (DATA B5 step 1.2; reconciliation section 1 steps 1-5, C-06, R3): the handler's pre-scan for the
 * `answer` call. It runs the same `answerVerdict` as `backfillAnswer` (row 109h) and scans only for a `first-yes`;
 * a refusal, a repeat or a no returns undefined without scanning, and `backfillAnswer` then raises (and logs) the
 * refusal, or gives the repeat or the no, from the same verdict. The verdict is read again there on purpose: the scan
 * is async, so the mission and the record may change in between. The full scan (not quick), the coverage and every
 * `meta_source.id` are read here, outside the record lock. Row 109p: the handler reaches it through
 * `backfillAnswerSerialised`, inside the project's answer turn; the export serves the tests.
 * @internal test seam
 */
export async function backfillRegisterCandidates(input: BackfillAnswerInput, session: HostToolSession, deps: BackfillRegisterDeps): Promise<BackfillRegisterCandidates | undefined> {
  const projectDir = session.fileRoot
  if (input.answer !== "yes") return undefined
  try {
    if (answerVerdict(input, session, deps.missions, undefined).kind !== "first-yes") return undefined
  } catch (e) {
    // A refused call never scans (R3, A5.15); backfillAnswer raises and logs the same refusal from the same verdict.
    if (e instanceof StoreError || e instanceof DataToolError) return undefined
    deps.log?.("error", "backfillRegisterCandidates", e, { answer: input.answer })
    throw e
  }
  const scan = await (deps.scan ?? scanBackfill)(projectDir, {
    ...(deps.now ? { now: deps.now } : {}),
    ...(deps.homeDir ? { homeDir: deps.homeDir } : {}),
    ...(deps.limits ? { limits: deps.limits } : {}),
  })
  const reader = new BackfillCoverageReader(deps.log ? { log: deps.log } : {})
  const coverage = backfillCoverage(projectDir, scan.candidates, reader)
  const ids = coverage.database === "present" ? reader.sourceIds(projectDir) : undefined
  return {
    candidates: coverage.uncovered,
    flagged: scan.flagged.length,
    truncated: scan.truncated,
    database: ids?.state === "unavailable" ? "unreadable" : coverage.database,
    sourceIds: ids?.state === "ids" ? ids.ids : [],
  }
}

/**
 * 1.3.9 row 109p (security 106R-3): the `studio_data_backfill {action: "answer"}` handler's two steps, the pre-scan
 * then the answer, as one turn per project folder. A second parallel answer waits for the first turn to end, then its
 * verdict (refused `answered` once the first recorded) runs before any scan. The turn is an in-process promise chain
 * keyed by the resolved project root; it is released in `finally` and never holds across different projects.
 */
export async function backfillAnswerSerialised(input: BackfillAnswerInput, session: HostToolSession, deps: BackfillRegisterDeps): Promise<BackfillAnswerReply> {
  return withAnswerTurn(realOrResolved(session.fileRoot), async () => {
    const registerCandidates = await backfillRegisterCandidates(input, session, deps)
    return backfillAnswer(input, session, { ...deps, ...(registerCandidates ? { registerCandidates } : {}) })
  })
}

/** Row 109p: the tail of each project's answer chain. Every tail only resolves, so a waiter never sees a rejection. */
const answerTurns = new Map<string, Promise<void>>()

async function withAnswerTurn<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const prev = answerTurns.get(key) ?? Promise.resolve()
  let release!: () => void
  const mine = new Promise<void>((r) => (release = r))
  const tail = prev.then(() => mine)
  answerTurns.set(key, tail)
  await prev
  try {
    return await fn()
  } finally {
    release()
    // The last turn of a project removes its entry, so the map holds only projects with a turn in flight.
    if (answerTurns.get(key) === tail) answerTurns.delete(key)
  }
}

/** DATA B5 steps 2-6 inside the record lock: a database the coverage reader refused lists nothing and writes nothing. */
function registerSources(projectDir: string, rc: BackfillRegisterCandidates, mission: string, answeredAt: string, log: DataLogger | undefined) {
  const r =
    rc.database === "unreadable"
      ? { registered: 0, skipped: { tooLarge: 0, alreadyListed: 0, unsafePath: 0, registerFull: 0, secretName: rc.flagged }, registerReason: "database-unreadable" as const }
      : appendRegisterSources(projectDir, { candidates: rc.candidates, takenIds: rc.sourceIds, mission, date: answeredAt.slice(0, 10), secretName: rc.flagged, ...(log ? { log } : {}) })
  if (r.registerReason) log?.("warn", "backfillAnswer.register", null, { mission, registerReason: r.registerReason, candidates: rc.candidates.length })
  return { ...r, ...(rc.truncated ? { scanTruncated: true as const } : {}) }
}

/**
 * MIG 6.2 answer rules 1-5: the mission a `yes` names, checked read-only; null for a `no`. `done` and `cancelled`
 * keep their 1.3.8 refusal; the draft-only rule (RC-A) is applied by the caller, after the repeat test.
 */
function answerMission(input: BackfillAnswerInput, projectDir: string, missions: DataMissionLookup): { id: string; status: string } | null {
  for (const k of ["row", "move", "document"] as const) {
    if (input[k] !== undefined) throw new StoreError("SCHEMA_INVALID", `${k} belongs to action record, not answer`, { field: k, reason: "not-for-answer" })
  }
  if (input.answer !== "yes" && input.answer !== "no") throw new StoreError("SCHEMA_INVALID", "action answer needs answer: yes or no", { field: "answer", reason: "required" })
  if (input.answer === "no") {
    if (input.mission !== undefined) throw new StoreError("SCHEMA_INVALID", "a no names no mission; drop mission", { field: "mission", reason: "forbidden-with-no" })
    return null
  }
  if (input.mission === undefined) {
    throw new StoreError("SCHEMA_INVALID", "a yes needs the drafted mission: draft it first (studio_mission_create), then answer", { field: "mission", reason: "required-with-yes" })
  }
  const found = MISSION_ID_RE.test(input.mission) ? missions(input.mission) : null
  if (!found) throw new StoreError("MISSION_NOT_FOUND", "unknown mission; draft it with studio_mission_create, then answer", { mission: input.mission })
  if (found.projectDir === null || realOrResolved(found.projectDir) !== realOrResolved(projectDir)) {
    throw new StoreError("PATH_OUTSIDE_ROOT", "the mission belongs to another project folder; draft the backfill mission in this project", { field: "mission" })
  }
  if (CLOSED_STATUSES.has(found.status)) throw new StoreError("MISSION_CLOSED", `the mission is ${found.status}; draft a new backfill mission, then answer`, { mission: found.id, status: found.status })
  return { id: found.id, status: found.status }
}

// ---- row 81: the `record` action (MIG 6.2 record rules, 8, 9; U28 Q3) ----

/**
 * MIG 8.2: how many `moved` / `partial` entries the database does not bear out. An entry is unverified when it has no
 * import id, when there is no readable project database, when `meta_import` has no such id, or when that import's
 * `file_sha256` is not the current hash of the entry's file (a changed, missing or linked file included). `known` holds
 * the hashes the scan just computed; any other file is hashed once by the bounded no-link reader.
 */
function unverifiedMoves(
  projectDir: string,
  moves: ReadonlyArray<{ status: string; path?: string; importId?: string }>,
  known: ReadonlyMap<string, string>,
  reader: BackfillImportReader,
): number {
  const claimed = moves.filter((m) => m.status === "moved" || m.status === "partial")
  if (claimed.length === 0) return 0
  const ids = claimed.flatMap((m) => (typeof m.importId === "string" ? [m.importId] : []))
  const r = ids.length > 0 ? reader.imports(projectDir, ids) : null
  if (r === null || r.state !== "imports") return claimed.length
  const hashes = new Map(known)
  const shaOf = (rel: string): string | null => {
    if (!hashes.has(rel)) {
      const plain = rel.split("/").every(isPlainSegment)
      const h = plain ? hashProjectFile(projectDir, rel) : { reason: "absent" as const }
      hashes.set(rel, "sha256" in h ? h.sha256 : "")
    }
    return hashes.get(rel) || null
  }
  let n = 0
  for (const m of claimed) {
    const facts = typeof m.importId === "string" ? r.found.get(m.importId) : undefined
    const sha = typeof m.path === "string" ? shaOf(m.path) : null
    if (!facts || sha === null || facts.fileSha256 !== sha) n++
  }
  return n
}

interface BackfillMoveInput {
  path: string
  tableIndex?: number
  sheet?: string
  jsonPointer?: string
  source?: string
  status: "moved" | "partial" | "not-moved"
  importId?: string
  upsertId?: string
  rows?: number
  reason?: string
  limit?: string
}

interface BackfillDocumentInput {
  documentId: string
  revisionNo: number
  /** The listing (row 79b) takes the cited figures as a list; the record keeps their count (MIG 5.2 `figures`). */
  figures?: readonly string[]
  linked?: boolean
}

/** @internal test seam */
export interface BackfillRecordInput {
  action: "record"
  answer?: unknown
  mission?: string
  row?: string
  move?: BackfillMoveInput
  document?: BackfillDocumentInput
}

/** @internal test seam */
export interface BackfillRecordDeps {
  missions: DataMissionLookup
  log?: DataLogger
  now?: () => number
  /** Test seam: the `meta_import` reader (default: read-only, logs through `log`). */
  imports?: BackfillImportReader
}

interface BackfillRecordReply {
  kind: "move" | "document"
  /** The entry as stored (paths are project text: fenced by the tool reply). */
  entry: BackfillMove | BackfillOlderFigures
  /** True when an entry of the same key (path + part, or documentId) was replaced. */
  replaced: boolean
  moves: { moved: number; partial: number; notMoved: number }
  olderFigures: number
  sentence: string
}

const invalid = (field: string, reason: string, extra: Record<string, unknown> = {}, message?: string): never => {
  throw new StoreError("SCHEMA_INVALID", message ?? `record: ${field} ${reason}`, { field, reason, ...extra })
}

/** A second record of the same key replaces the first (MIG 5.2): path + tableIndex / sheet / jsonPointer. */
const sameMoveKey = (a: BackfillMove, b: BackfillMove) => a.path === b.path && a.tableIndex === b.tableIndex && a.sheet === b.sheet && a.jsonPointer === b.jsonPointer

/** MIG 6.2: `moved` / `partial` need an import of the calling mission whose file hash is the file's current hash. */
function checkMoveImport(projectDir: string, mission: string, move: BackfillMoveInput, reader: BackfillImportReader): number {
  if (move.importId === undefined) invalid("importId", "required", {}, `a ${move.status} source needs importId: the id studio_data_import returned`)
  const r = reader.imports(projectDir, [move.importId!])
  if (r.state === "no-database") invalid("importId", "no-database", {}, "there is no project database yet, so no import can be checked; import the source first")
  if (r.state !== "imports") invalid("importId", "database-unreadable", {}, "the project database cannot be read, so the import cannot be checked; report it, do not repair it")
  const facts = (r as { found: Map<string, { mission: string; fileSha256: string; rows: number; tableIndex: number | null; sheet: string | null; jsonPointer: string | null }> }).found.get(move.importId!)
  if (!facts) invalid("importId", "not-found", {}, "the project database has no such import; name the importId studio_data_import returned")
  if (facts!.mission !== mission) invalid("importId", "other-mission", {}, "that import was written by another mission; only this mission's own imports can be recorded")
  const h = hashProjectFile(projectDir, move.path)
  if (!("sha256" in h)) invalid("importId", "file-unreadable", { file: h.reason }, "the source file cannot be read as a plain file inside the project (missing, a link, or too large); nothing was recorded")
  if ((h as { sha256: string }).sha256 !== facts!.fileSha256) invalid("importId", "file-changed", {}, "the file changed after that import (its hash differs); import it again, then record the new importId")
  // The part named by the move must be the part the import took.
  if (
    (move.tableIndex !== undefined && move.tableIndex !== facts!.tableIndex) ||
    (move.sheet !== undefined && move.sheet !== facts!.sheet) ||
    (move.jsonPointer !== undefined && move.jsonPointer !== facts!.jsonPointer)
  ) {
    invalid("importId", "part-mismatch", {}, "that import took another table, sheet or JSON part of the file; record the importId of this part")
  }
  if (move.rows !== undefined && move.rows > facts!.rows) invalid("rows", "exceeds-import", { limit: facts!.rows }, "rows is larger than the rows the import recorded")
  return facts!.rows
}

/**
 * `studio_data_backfill {action: "record"}`: notes what one source moved (`move`) or that a finished document cites
 * figures that are now older (`document`; the document itself is never edited, U28 Q3 / default (c)). Needs a running
 * row of the calling mission (the data preamble, `write: true`); the mission must belong to the session's folder.
 * Writes only the record file; the database is read, never written.
 */
export function backfillRecord(input: BackfillRecordInput, session: HostToolSession, deps: BackfillRecordDeps): BackfillRecordReply {
  const projectDir = session.fileRoot
  if (input.answer !== undefined) invalid("answer", "not-for-record", {}, "answer belongs to action answer, not record")
  if ((input.move === undefined) === (input.document === undefined)) invalid("move", "one-of-move-or-document", {}, "record needs exactly one of move or document")
  if (typeof input.mission !== "string") invalid("mission", "required", {}, "record needs mission and a running row of that mission")
  const gate = dataCallPreamble(deps.missions, { mission: input.mission!, ...(input.row !== undefined ? { row: input.row } : {}) }, { write: true, fileRoot: projectDir })
  if (gate.mission.projectDir === null || realOrResolved(gate.mission.projectDir) !== realOrResolved(projectDir)) {
    throw new StoreError("PATH_OUTSIDE_ROOT", "the mission belongs to another project folder; record from a mission of this project", { field: "mission" })
  }
  const move = input.move
  if (move) {
    if (!move.path.split("/").every(isPlainSegment)) {
      throw new StoreError("PATH_OUTSIDE_ROOT", "move.path must be a file inside the project, written project-relative with / (no '..', not absolute)", { field: "move.path" })
    }
    if (move.status === "not-moved") {
      if (move.reason === undefined) invalid("reason", "required-with-not-moved", {}, "a not-moved source needs reason: the refusal code (and limit: its details.limit or details.reason)")
      if (move.importId !== undefined || move.upsertId !== undefined) invalid("importId", "not-with-not-moved", {}, "a not-moved source has no import or upsert id")
    } else if (move.limit !== undefined || (move.status === "moved" && move.reason !== undefined)) {
      invalid(move.limit !== undefined ? "limit" : "reason", `not-with-${move.status}`, {}, "reason and limit belong to not-moved (a partial source may name the upsert refusal in reason)")
    }
  }
  const imports = deps.imports ?? new BackfillImportReader(deps.log ? { log: deps.log } : {})
  const at = new Date((deps.now ?? Date.now)()).toISOString().replace(/\.\d{3}Z$/, "Z")

  const out = withBackfillRecordLock(projectDir, () => {
    const prev = readBackfillRecord(projectDir)
    if (prev.state === "invalid") {
      throw new DataToolError(
        "DATA_BACKFILL_RECORD_INVALID",
        "docs/00_register/backfill.json is not a valid record; record the answer again with studio_data_backfill answer (the old file is kept as backfill.json.bak)",
        { reason: prev.fault },
      )
    }
    if (prev.state === "absent") invalid("action", "no-answer-recorded", {}, "no answer is recorded for this project yet: record the person's answer with action answer first")
    const rec = (prev as { record: BackfillRecord }).record
    let entry: BackfillMove | BackfillOlderFigures
    let replaced: boolean
    let moves = rec.moves
    let olderFigures = rec.olderFigures
    if (move) {
      if (rec.answer !== "yes" || rec.mission !== gate.mission.id) {
        invalid("mission", "not-the-backfill-mission", {}, "only the mission named in the recorded yes may record moves")
      }
      // rows defaults to the rows the import recorded (cross-checked: never more than that).
      const importRows = move.status === "not-moved" ? undefined : checkMoveImport(projectDir, gate.mission.id, move, imports)
      const rows = move.rows ?? importRows
      const m: BackfillMove = {
        path: move.path,
        ...(move.tableIndex !== undefined ? { tableIndex: move.tableIndex } : {}),
        ...(move.sheet !== undefined ? { sheet: move.sheet } : {}),
        ...(move.jsonPointer !== undefined ? { jsonPointer: move.jsonPointer } : {}),
        ...(move.source !== undefined ? { source: move.source } : {}),
        status: move.status,
        ...(move.importId !== undefined ? { importId: move.importId } : {}),
        ...(move.upsertId !== undefined ? { upsertId: move.upsertId } : {}),
        ...(rows !== undefined ? { rows } : {}),
        ...(move.reason !== undefined ? { reason: move.reason } : {}),
        ...(move.limit !== undefined ? { limit: move.limit } : {}),
        mission: gate.mission.id,
        row: gate.row!,
        at,
      }
      const i = moves.findIndex((x) => sameMoveKey(x, m))
      replaced = i >= 0
      if (!replaced && moves.length >= BACKFILL_MOVES_MAX) invalid("move", "moves-full", { limit: BACKFILL_MOVES_MAX }, "the record holds the most moves it can; nothing was recorded")
      // MIG 7.2: one mission takes at most BACKFILL_MISSION_SOURCES_MAX source files (a file with several parts counts once).
      if (!replaced) {
        const own = new Set(moves.filter((x) => x.mission === m.mission).map((x) => x.path))
        if (!own.has(m.path) && own.size >= BACKFILL_MISSION_SOURCES_MAX) {
          invalid("move", "mission-sources-full", { limit: BACKFILL_MISSION_SOURCES_MAX }, `this mission already records ${BACKFILL_MISSION_SOURCES_MAX} source files, the most one mission takes; nothing was recorded. Move the rest with a follow-up mission after this one is done`)
        }
      }
      moves = replaced ? moves.map((x, k) => (k === i ? m : x)) : [...moves, m]
      entry = m
    } else {
      const d = input.document!
      const old = olderFigures.find((x) => x.documentId === d.documentId)
      const figures = d.figures !== undefined ? d.figures.length : old?.figures
      // linked: true marks the figures as re-cited from queries at this revision (MIG 9.3); a new listing resets it.
      const linkedAt = d.linked === true ? at : old && old.revisionNo === d.revisionNo && d.linked === undefined ? old.linkedAt : null
      const f: BackfillOlderFigures = { documentId: d.documentId, revisionNo: d.revisionNo, ...(figures !== undefined ? { figures } : {}), linkedAt }
      replaced = old !== undefined
      if (!replaced && olderFigures.length >= BACKFILL_DOCUMENTS_MAX) invalid("document", "documents-full", { limit: BACKFILL_DOCUMENTS_MAX }, "the record holds the most documents it can; nothing was recorded")
      olderFigures = replaced ? olderFigures.map((x) => (x.documentId === f.documentId ? f : x)) : [...olderFigures, f]
      entry = f
    }
    writeBackfillRecord(projectDir, { ...rec, moves, olderFigures })
    return { entry, replaced, moves, olderFigures }
  })

  const counts = { moved: 0, partial: 0, notMoved: 0 }
  for (const m of out.moves) {
    if (m.status === "moved") counts.moved++
    else if (m.status === "partial") counts.partial++
    else counts.notMoved++
  }
  const kind = move ? "move" : "document"
  const sentence =
    kind === "move"
      ? move!.status === "moved"
        ? "Sumber ini dicatat sudah dipindahkan ke basis data proyek."
        : move!.status === "partial"
          ? "Sumber ini dicatat dipindahkan sebagian; sebutkan kolom yang belum terpetakan di catatan baris."
          : `Sumber ini dicatat tidak dipindahkan (${move!.reason}); gugurkan barisnya dengan kode itu di catatan.`
      : input.document!.linked === true
        ? "Angka dokumen ini dicatat sudah ditautkan ke kueri basis data pada revisi ini."
        : "Dokumen ini dicatat memuat angka lama; dokumennya tidak diubah, angkanya dikutip dari kueri pada revisi berikutnya."
  deps.log?.("info", "backfillRecord", null, {
    mission: gate.mission.id,
    row: gate.row,
    kind,
    status: move?.status ?? null,
    replaced: out.replaced,
    moved: counts.moved,
    partial: counts.partial,
    notMoved: counts.notMoved,
    olderFigures: out.olderFigures.length,
  })
  return { kind, entry: out.entry, replaced: out.replaced, moves: counts, olderFigures: out.olderFigures.length, sentence }
}

/** The tool reply of `record`: counts and the sentence in clear; the entry (a path, a document id) only inside the fence. */
export function backfillRecordResult(out: BackfillRecordReply): CallToolResult {
  const entry = neutralizeDeep(out.entry)
  const text = [
    `studio_data_backfill: ${out.sentence}`,
    `recorded: ${out.kind}${out.replaced ? " (replaced the earlier entry)" : ""}; moves: ${JSON.stringify(out.moves)}; olderFigures: ${out.olderFigures}`,
    untrustedBlock(JSON.stringify({ entry }), { sumber: "data-proyek" }),
  ].join("\n")
  return {
    content: [{ type: "text", text }],
    structuredContent: { ok: true, tool: "studio_data_backfill", action: "record", ...(out as unknown as Record<string, unknown>), entry, ...untrustedFields(["entry"]) },
  }
}
