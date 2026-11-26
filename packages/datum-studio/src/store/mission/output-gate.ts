/**
 * Row 155: the mission rule of masterplan/01_specs_output_verification.md §7 (decisions C129, C130, C140).
 *
 * A mission row may go `done` only when every deliverable bound to it is Final (§7.2). Reads only, synchronous over
 * the reader it is given (the write job's tx in `MissionStore.transitionRow`), so the check and the status write see
 * the same committed state inside one BEGIN IMMEDIATE.
 *
 * - Deliverable of mission M (§7.1): document with `mission_folder = M`, `archived = 0`, contract kind not the work
 *   report (D-9).
 * - Bound to row R: `mission_doc_key` matches `row-<R>-<name>` (regex below, capture = R). Any other docKey is
 *   mission-level and not row-gated (L-4). A row without bound deliverables is not blocked (C129).
 * - Output set: output_file kind 'document', scope DOCUMENT, draft 0, the current revision; newest per
 *   (role, format, figure_label) by time_created DESC, rowid DESC.
 * - Verified output: a record exists, its sha equals the output's sha, state 'verified' (UNKNOWN never passes).
 * - Final: >= 1 PRIMARY output, every output verified, a verified PRIMARY PDF or HTML (layout witness).
 *
 * Row 136b (C151, review M4/M5): `revisionOutputState` below is the ONE implementation of the output set, the
 * per-output state and Final. `rowDeliverablesNotFinal` (this gate), `SqliteStudioStore.revisionVerification` (row
 * 149's async API, a thin wrapper) and mission control's G1 read (mcp-host/mission/deliverables.ts) all call it, so
 * the gate's refusal, the store API and the panel the owner sees cannot disagree.
 *
 * 1.3.3 row 66 (MC-5, U20): the row `done` gate now runs `rowCloseGate` (end of this file), which builds on
 * `revisionOutputState` but does not refuse for a missing layout witness or for a label check only a person can make.
 * "Final" (strict: `revisionOutputState`, the store API, the panel) and "may close" therefore differ in exactly those
 * two cases; a row that closed in one of them says so in its reply and, for the label check, in `awaitingHumanCheck`.
 */
import { lstatSync, readdirSync, readFileSync, type Stats } from "node:fs"
import { isAbsolute, join } from "node:path"
import { StoreError } from "../errors.ts"
import { lstatOrNull } from "../project-file-read.ts"
// 1.3.7 G-V5 (G4-4): register G rev 3 constant #49 has one definition, in data-store/constants.ts. That module imports
// nothing (its header), so this store-side read pulls in no data-store or host code; the reader stays inverted (the
// gate owns the `DataEvidenceReader` interface below, data-store implements it).
import { RAW_TABLE_ROWS_WARN } from "../../data-store/constants.ts"
import type { OutputUnverifiedReason, RevisionNotFinalReason, RevisionOutputVerification } from "../types.ts"
import { isPlainSegment, walkProjectPath } from "./deliverable-path.ts"
import { docRevAuthority, resolveMissionDocKey } from "./doc-authority.ts"
import type { MissionReader } from "./mission-store.ts"
import { PROJECT_DATABASE_MARKERS, projectDatabaseRoles, type DataEvidenceRef, type OutputTarget } from "./output-target.ts"
import { FAST_CLOSE_MS } from "./plan-rules.ts"

export const ROW_DELIVERABLE_KEY = /^row-([1-9][0-9]{0,3}[a-z]?)-[a-z0-9]+(-[a-z0-9]+)*$/
/**
 * 1.3.9 row 139 (PV09 B3/B4, register E2): the one pattern of a mission work report docKey `row-<row>` (form F2W as an
 * output). report-tools.ts uses it for DOC_KEY_MISMATCH; output-target.ts keeps a local copy of the same source (cycle).
 */
export const ROW_REPORT_KEY_RE = /^row-([1-9][0-9]{0,3}[a-z]?)$/
/** Refusal lists at most this many deliverables (spec §7.3). */
export const OUTPUT_GATE_LIST_MAX = 20

export type OutputGateReason = "NOT_CHECKED" | "CHECK_FAILED" | "CHECK_UNKNOWN" | "STALE" | "NOT_RENDERED" | "NO_LAYOUT_WITNESS"

export interface OutputGateOutput {
  outputId: string | null
  format: string | null
  state: "unverified"
  reason: OutputGateReason
  /**
   * Row 206 (1.2.3): for CHECK_FAILED / CHECK_UNKNOWN, the FAIL and UNKNOWN checks of the stored verification report
   * (output_verification.report), findings capped at OUTPUT_GATE_FINDINGS_MAX each. The mission refusal turns them
   * into client entries (mcp-host/verify/client-findings.ts). Findings are document-derived: untrusted.
   */
  checks?: OutputGateCheck[]
  /** 1.3.3 row 66: the record says verified but the stored file is not on disk (reason NOT_RENDERED). */
  fileMissing?: true
}

/** A not-passing check of a stored report, as stored (VerifyCheck subset; the store does not import the host types). */
export interface OutputGateCheck {
  id: string
  status: "FAIL" | "UNKNOWN"
  reason: string | null
  findings: Array<{ code: string; page: number | null; address: string | null; label: string | null; detail: string; amount?: number }>
  truncated: number
  /** 1.2.6 INT-1: OVERLAP_CLIP page coverage of the stored check (N-032), kept only when well-formed. */
  coverage?: { measuredPages: number; totalPages: number }
}

/** Findings kept per check in a refusal (the rest is counted in `truncated`). */
export const OUTPUT_GATE_FINDINGS_MAX = 8

/** 1.2.6 INT-1: a stored OVERLAP_CLIP coverage {measuredPages, totalPages} (integers, 0 <= m <= n), else nothing. */
function coverageOf(v: unknown): { coverage?: { measuredPages: number; totalPages: number } } {
  if (!v || typeof v !== "object") return {}
  const { measuredPages: m, totalPages: n } = v as Record<string, unknown>
  const ok = (x: unknown): x is number => typeof x === "number" && Number.isInteger(x) && x >= 0
  return ok(m) && ok(n) && m <= n ? { coverage: { measuredPages: m, totalPages: n } } : {}
}

/** The FAIL / UNKNOWN checks of a stored report (JSON text); [] when the report cannot be read. */
export function notPassingChecks(report: unknown): OutputGateCheck[] {
  let r: unknown = report
  if (typeof r === "string") {
    try {
      r = JSON.parse(r)
    } catch {
      return []
    }
  }
  const checks = r && typeof r === "object" ? (r as { checks?: unknown }).checks : null
  if (!Array.isArray(checks)) return []
  const out: OutputGateCheck[] = []
  for (const c of checks) {
    if (!c || typeof c !== "object") continue
    const k = c as Record<string, unknown>
    if ((k.status !== "FAIL" && k.status !== "UNKNOWN") || typeof k.id !== "string") continue
    const all = Array.isArray(k.findings) ? (k.findings as OutputGateCheck["findings"]).filter((f) => f && typeof f === "object" && typeof f.code === "string") : []
    out.push({
      id: k.id,
      status: k.status,
      reason: typeof k.reason === "string" ? k.reason : null,
      findings: all.slice(0, OUTPUT_GATE_FINDINGS_MAX),
      truncated: Math.max(0, all.length - OUTPUT_GATE_FINDINGS_MAX) + (typeof k.truncated === "number" ? k.truncated : 0),
      ...coverageOf(k.coverage),
    })
  }
  return out
}

export interface OutputGateDeliverable {
  documentId: string
  docKey: string
  revisionNo: number
  final: false
  outputs: OutputGateOutput[]
  /**
   * 1.3.3 row 66, facts for the refusal detail (row 67, mcp-host/verify/client-findings.ts reads them from here and
   * does not echo the raw lists): the entries of the revision's lint report `notRun` that are not "does not apply"
   * (causes could-not-run, staged, human); absent when the report carries no `notRun` list.
   */
  lintNotRun?: LintNotRunEntry[]
  /** Figure pages of the newest PRIMARY HTML without a witness image (row 58 list); information, never a refusal. */
  witness?: WitnessFacts
  /** Human checks the document still waits for (`labels_verified`); information, never a refusal. */
  awaitingHumanCheck?: string[]
}

/** Fixed order of the not-Final reasons (spec §7.1, §7.3). */
export const REVISION_REASON_ORDER: readonly RevisionNotFinalReason[] = ["NOT_RENDERED", "NO_LAYOUT_WITNESS", "NOT_CHECKED", "STALE", "CHECK_FAILED", "CHECK_UNKNOWN"]

type OutRow = { id: string; format: string; role: string; figure_label: string | null; sha256: string; v_sha: string | null; v_state: string | null; v_fail: number | null; v_unknown: number | null; v_attempt: number | null }

/**
 * Spec §7.1: no record -> NOT_CHECKED; record for other bytes -> STALE; FAIL -> CHECK_FAILED; UNKNOWN -> CHECK_UNKNOWN.
 * An `unverified` record with zero FAIL and zero UNKNOWN cannot be explained by its counts; it reads CHECK_UNKNOWN,
 * never verified. Returns null only for a `verified` record of the same bytes (which the 0004 CHECK keeps at 0/0).
 */
function reasonOf(r: OutRow): OutputUnverifiedReason | null {
  if (r.v_state === null || r.v_sha === null) return "NOT_CHECKED"
  if (r.v_sha !== r.sha256) return "STALE"
  if (Number(r.v_fail) > 0) return "CHECK_FAILED"
  if (Number(r.v_unknown) > 0) return "CHECK_UNKNOWN"
  if (r.v_state !== "verified") return "CHECK_UNKNOWN"
  return null
}

/** Result of the one rule for one revision. `reasons` is empty iff `final`; `verified` = a non-empty set, all verified. */
export interface RevisionOutputState {
  final: boolean
  verified: boolean
  reasons: RevisionNotFinalReason[]
  outputs: RevisionOutputVerification[]
}

/**
 * THE rule (spec §7.1/§7.2), synchronous over any reader (a store tx or the committed reader).
 * Output set: output_file kind 'document', scope DOCUMENT, draft 0, of `revisionId`; newest per
 * (role, format, figure_label) by time_created DESC, rowid DESC. Verified output: a record exists, its sha equals the
 * output's sha, state 'verified'. Final: >= 1 PRIMARY output, every output verified, a verified PRIMARY PDF or HTML
 * (layout witness).
 */
export function revisionOutputState(q: MissionReader, documentId: string, revisionId: string): RevisionOutputState {
  const rows = q.all<OutRow>(
    `SELECT o.id, o.format, o.role, o.figure_label, o.sha256, v.output_sha256 AS v_sha, v.state AS v_state, v.fail_count AS v_fail, v.unknown_count AS v_unknown, v.attempt AS v_attempt
       FROM output_file o LEFT JOIN output_verification v ON v.output_file_id = o.id
      WHERE o.kind = 'document' AND o.scope_kind = 'DOCUMENT' AND o.draft = 0 AND o.document_id = ? AND o.revision_id = ?
      ORDER BY o.role, o.format, o.figure_label, o.time_created DESC, o.rowid DESC`,
    [documentId, revisionId],
  )
  const seen = new Set<string>()
  const outputs: RevisionOutputVerification[] = []
  for (const r of rows) {
    const key = JSON.stringify([r.role, r.format, r.figure_label])
    if (seen.has(key)) continue
    seen.add(key)
    const reason = reasonOf(r)
    outputs.push({ outputId: r.id, format: r.format, role: r.role, figureLabel: r.figure_label, sha256: r.sha256, state: reason === null ? "verified" : "unverified", reason, attempt: r.v_attempt === null ? null : Number(r.v_attempt) })
  }
  const found = new Set<RevisionNotFinalReason>()
  const primaries = outputs.filter((o) => o.role === "PRIMARY")
  if (primaries.length === 0) found.add("NOT_RENDERED")
  else if (!primaries.some((o) => (o.format === "PDF" || o.format === "HTML") && o.state === "verified")) found.add("NO_LAYOUT_WITNESS")
  for (const o of outputs) if (o.reason) found.add(o.reason)
  const reasons = REVISION_REASON_ORDER.filter((x) => found.has(x))
  return { final: reasons.length === 0, verified: outputs.length > 0 && outputs.every((o) => o.state === "verified"), reasons, outputs }
}

/**
 * 1.3.5 row RV-4 (spec 04 §1.6.2, S4-5, U17): letter `letter` of document `documentId` is ISSUED when some revision R
 * of the document has `doc_rev = letter`, is Final under the one rule above (`revisionOutputState(...).final`) and has
 * `release_status = 'PASS'` (a document of tier NOTA: `release_status <> 'FAIL'`). Returns the newest such revision,
 * or null. Reads only.
 */
export function issuedRevisionOf(q: MissionReader, documentId: string, letter: string): { revisionNo: number } | null {
  const doc = q.get<{ tier: string }>("SELECT tier FROM document WHERE id = ?", [documentId])
  if (!doc) return null
  const nota = doc.tier === "NOTA"
  const revs = q.all<{ id: string; revision_no: number; release_status: string }>(
    "SELECT id, revision_no, release_status FROM revision WHERE document_id = ? AND doc_rev = ? ORDER BY revision_no DESC",
    [documentId, letter],
  )
  for (const r of revs) {
    const released = nota ? r.release_status !== "FAIL" : r.release_status === "PASS"
    if (released && revisionOutputState(q, documentId, String(r.id)).final) return { revisionNo: Number(r.revision_no) }
  }
  return null
}

/**
 * Strict listing (rule of 1.2.1, kept for readers of "Final"; since 1.3.3 row 66 the done gate calls `rowCloseGate`).
 * The deliverables bound to `rowId` of `mission` that are NOT Final, each with its unverified outputs (and a
 * document-level entry, `outputId: null`, for NOT_RENDERED / NO_LAYOUT_WITNESS). Empty = the gate passes.
 * `total` counts every not-final deliverable; `deliverables` is capped at OUTPUT_GATE_LIST_MAX.
 */
function rowDeliverablesNotFinal(q: MissionReader, mission: string, rowId: string, workReportKind: string): { total: number; deliverables: OutputGateDeliverable[] } {
  const docs = q
    .all<{ id: string; mission_doc_key: string; revision_id: string; revision_no: number }>(
      `SELECT d.id, d.mission_doc_key, r.id AS revision_id, r.revision_no
         FROM document d JOIN revision r ON r.document_id = d.id AND r.revision_no = d.current_revision_no
        WHERE d.mission_folder = ? AND d.archived = 0 AND (d.contract_kind IS NULL OR d.contract_kind <> ?)
          AND d.mission_doc_key LIKE 'row-%'
        ORDER BY d.mission_doc_key, d.id`,
      [mission, workReportKind],
    )
    .filter((d) => ROW_DELIVERABLE_KEY.exec(d.mission_doc_key)?.[1] === rowId)
  const notFinal: OutputGateDeliverable[] = []
  for (const d of docs) {
    const state = revisionOutputState(q, d.id, d.revision_id)
    if (state.final) continue
    const outputs: OutputGateOutput[] = []
    if (state.reasons.includes("NOT_RENDERED")) outputs.push({ outputId: null, format: null, state: "unverified", reason: "NOT_RENDERED" })
    else if (state.reasons.includes("NO_LAYOUT_WITNESS")) outputs.push({ outputId: null, format: null, state: "unverified", reason: "NO_LAYOUT_WITNESS" })
    for (const o of state.outputs) {
      if (!o.reason) continue
      const entry: OutputGateOutput = { outputId: o.outputId, format: o.format, state: "unverified", reason: o.reason }
      if (o.reason === "CHECK_FAILED" || o.reason === "CHECK_UNKNOWN") {
        const rec = q.get<{ report: string }>("SELECT report FROM output_verification WHERE output_file_id = ?", [o.outputId])
        entry.checks = notPassingChecks(rec?.report ?? null)
      }
      outputs.push(entry)
    }
    notFinal.push({ documentId: d.id, docKey: d.mission_doc_key, revisionNo: Number(d.revision_no), final: false, outputs })
  }
  return { total: notFinal.length, deliverables: notFinal.slice(0, OUTPUT_GATE_LIST_MAX) }
}

// ── 1.3.3 row 66 (MC-5, U20): the row-close rule ──────────────────────────────────────────────────────────────────
//
// `revisionOutputState` above stays the strict "Final" the panel and the store API show. A row may CLOSE on a
// slightly different rule, because the strict one could not be satisfied by an agent (replay R7: u1 row 4, u3 row 2):
//
//   C1  A deliverable needs at least one PRIMARY output of the document's current revision (else NOT_RENDERED).
//   C2  Every output of the set is verified: a record exists for the same sha256, with no FAIL and no UNKNOWN check,
//       and (when the store root is known) the file is on disk. Lint is one of those checks: a lint FAIL keeps
//       CHECK_FAILED; a lint rule the tier requires that could not run keeps CHECK_UNKNOWN (LINT_PARTIAL /
//       LINT_NOT_RUN, static-checks.ts `checkLint`). Rules not run for cause `tier` or `not-applicable` never reach
//       the record as UNKNOWN, so they do not block. Staged rules (no scanner exists) do not block by themselves.
//   C3  `labels_verified` not true is NOT a refusal. Since row 60 lint reports it (`P1-labels_verified: REPORT`) and
//       does not fail; a record written before that (LINT FAIL whose only findings are D09 / P1-labels_verified)
//       counts as verified here. The row then closes with `awaitingHumanCheck` (the store writes the row field).
//   C4  No layout witness is demanded: a verified file is not refused because no verified PRIMARY PDF / HTML exists,
//       nor because figure pages have no witness image. Both are reported as information.
//   C5  (1.3.7 FX-7, C77) No render is demanded either: a revision without any checked output closes on its write
//       checks (`writeChecked`); the render and its project copy come at the render gates.
//
// The refusal lists only what an agent can act on, plus the facts row 67's detail builder turns into rule names and
// page numbers (`lintNotRun`, `witness`, `awaitingHumanCheck`, `fileMissing`).

/** Lint check id of the pending label check (vendor services/render/figures.ts `LABELS_VERIFIED_CHECK`). */
const ROW_LABELS_VERIFIED_CHECK = "P1-labels_verified"
/** Register section 1 `awaitingHumanCheck.checks` value (vendor `LABELS_VERIFIED_HUMAN_CHECK`). */
const ROW_LABELS_VERIFIED_HUMAN_CHECK = "labels_verified"
/** Lint rule ids that, before row 60, FAILED for labels a person had not checked (stored LINT findings `label`). */
const LABEL_LINT_RULES: ReadonlySet<string> = new Set(["D09", ROW_LABELS_VERIFIED_CHECK])
/** Figures named in a marker reply or a close note (the rest is counted). */
const ROW_CLOSE_FIGURES_MAX = 20
/** `notRun` entries handed to the refusal detail per deliverable. */
const ROW_CLOSE_NOT_RUN_MAX = 60
const WITNESS_MANIFEST = "witness.json" // mcp-host/verify/verify-outputs.ts VERIFY_WITNESS_MANIFEST
const WITNESS_SCHEMA = "studio.verify.witness/v1" // VERIFY_WITNESS_SCHEMA
const WITNESS_PAGES_MAX = 400

/** One entry of `LintReport.notRun` (row 64), as stored in `revision.lint_report`. */
interface LintNotRunEntry {
  id: string
  kind: "rule" | "module"
  reason: string
  cause: "tier" | "not-applicable" | "human" | "staged" | "could-not-run"
}

/** Witness facts of one revision's newest PRIMARY HTML render (row 58): pages of figures without an image. */
interface WitnessFacts {
  htmlOutputId: string
  missing: number[]
  unplaced: string[]
}

/** What the gate may read beside the database. Absent root = files are not looked at (no witness, no presence check). */
interface RowCloseFacts {
  storeRoot?: string | null
}

/** A deliverable that closes, when there is something a reader should know about it. */
export interface RowCloseNote {
  docKey: string
  documentId: string
  revisionNo: number
  /** false = no verified PRIMARY PDF or HTML exists: nobody, machine or person, has a laid-out file of this revision. */
  layoutWitness: boolean
  /** Figure pages without a witness image (cap WITNESS_PAGES_MAX). */
  witnessMissingPages?: number[]
}

interface RowCloseGate {
  /** Deliverables that refuse the close; 0 = the row may go `done`. */
  total: number
  /** The refused deliverables (cap OUTPUT_GATE_LIST_MAX), each with its not-verified outputs and the detail facts. */
  deliverables: OutputGateDeliverable[]
  /** Human checks the row's deliverables wait for (register vocabulary); not empty = close with the marker. */
  awaitingHumanCheck: string[]
  /** Block addresses of the figures whose labels wait for a person (safe tokens, cap ROW_CLOSE_FIGURES_MAX). */
  figures: string[]
  moreFigures: number
  /** Close notes of the deliverables that pass (only those with something to say). */
  notes: RowCloseNote[]
}

const SAFE_ADDRESS = /^[A-Za-z0-9][A-Za-z0-9._\-]{0,39}$/

function parseJsonText(v: unknown): unknown {
  if (typeof v !== "string") return v ?? null
  try {
    return JSON.parse(v)
  } catch {
    return null
  }
}

/**
 * The pending human checks of a lint report's `checks` (the stored `revision.lint_report.checks`): same reading as the
 * vendored `awaitingHumanCheckOf` (row 60 contract: a row `{checkId: "P1-labels_verified", status: "REPORT"}`), plus
 * the block addresses of those rows. The store does not import the render service, so the two-line rule is repeated
 * here; test/mc5-row-close-gate pins that both read alike.
 */
/** @internal test seam */
export function rowAwaitingHumanCheckOf(checks: unknown): { checks: string[]; figures: string[] } {
  if (!Array.isArray(checks)) return { checks: [], figures: [] }
  const rows = checks.filter((c): c is Record<string, unknown> => c !== null && typeof c === "object" && (c as Record<string, unknown>).checkId === ROW_LABELS_VERIFIED_CHECK && (c as Record<string, unknown>).status === "REPORT")
  if (rows.length === 0) return { checks: [], figures: [] }
  return { checks: [ROW_LABELS_VERIFIED_HUMAN_CHECK], figures: rows.map((c) => c.address).filter((a): a is string => typeof a === "string" && SAFE_ADDRESS.test(a)) }
}

/** `notRun` of a parsed lint report, defensively; null when the report has no such list (written before row 64). */
function lintNotRunOf(report: unknown): LintNotRunEntry[] | null {
  const list = report && typeof report === "object" ? (report as { notRun?: unknown }).notRun : null
  if (!Array.isArray(list)) return null
  const causes = new Set(["tier", "not-applicable", "human", "staged", "could-not-run"])
  return list.flatMap((e) => {
    if (!e || typeof e !== "object") return []
    const { id, kind, reason, cause } = e as Record<string, unknown>
    if (typeof id !== "string" || (kind !== "rule" && kind !== "module") || typeof cause !== "string" || !causes.has(cause)) return []
    return [{ id: id.slice(0, 80), kind, reason: typeof reason === "string" ? reason.slice(0, 300) : "", cause: cause as LintNotRunEntry["cause"] }]
  })
}

/**
 * True when a stored verification report is held back ONLY by the label check of a person: its not-passing checks are
 * exactly LINT with status FAIL, and every finding of it is rule D09 or P1-labels_verified, with nothing cut from the
 * list. Returns the block addresses of those findings, else null. (Records written before row 60 made the rule report.)
 */
function heldOnlyByLabelCheck(report: unknown): string[] | null {
  const r = parseJsonText(report)
  const checks = r && typeof r === "object" ? (r as { checks?: unknown }).checks : null
  if (!Array.isArray(checks)) return null
  const open = checks.filter((c): c is Record<string, unknown> => c !== null && typeof c === "object" && ((c as Record<string, unknown>).status === "FAIL" || (c as Record<string, unknown>).status === "UNKNOWN"))
  if (open.length !== 1 || open[0]!.id !== "LINT" || open[0]!.status !== "FAIL") return null
  const findings = open[0]!.findings
  if (!Array.isArray(findings) || findings.length === 0) return null
  if (typeof open[0]!.truncated === "number" && open[0]!.truncated > 0) return null
  const figures: string[] = []
  for (const f of findings) {
    if (!f || typeof f !== "object" || typeof (f as Record<string, unknown>).label !== "string" || !LABEL_LINT_RULES.has((f as { label: string }).label)) return null
    const a = (f as Record<string, unknown>).address
    if (typeof a === "string" && SAFE_ADDRESS.test(a)) figures.push(a)
  }
  return figures
}

/**
 * The witness list a render left in `<storeRoot>/verify/<htmlOutputId>/witness.json` (row 58), reduced to what the
 * gate reports: pages without an existing image, and the figures that could not be placed on a page. null = no list.
 * Same reading as the host's `readWitnessManifest` (the store does not import the host); never throws.
 */
/** @internal test seam */
export function readWitnessFacts(storeRoot: string, htmlOutputId: string): WitnessFacts | null {
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(htmlOutputId)) return null
  const dir = join(storeRoot, "verify", htmlOutputId)
  try {
    const st = lstatSync(join(dir, WITNESS_MANIFEST), { throwIfNoEntry: false })
    if (!st || !st.isFile() || st.size > 4 * 1024 * 1024) return null
    const j = JSON.parse(readFileSync(join(dir, WITNESS_MANIFEST), "utf8")) as { $schema?: unknown; pages?: unknown; missing?: unknown; unplaced?: unknown }
    if (!j || j.$schema !== WITNESS_SCHEMA || !Array.isArray(j.pages) || !Array.isArray(j.missing)) return null
    const page = (n: unknown): n is number => typeof n === "number" && Number.isInteger(n) && n >= 1
    const missing = new Set<number>(j.missing.filter(page))
    for (const p of j.pages as Array<{ page?: unknown; png?: unknown }>) {
      if (!p || !page(p.page) || typeof p.png !== "string") continue
      const name = /(?:^|[\\/])(p\d{3,6}\.png)$/.exec(p.png)?.[1]
      const f = name ? lstatSync(join(dir, name), { throwIfNoEntry: false }) : undefined
      if (!name || !f || !f.isFile()) missing.add(p.page)
    }
    return {
      htmlOutputId,
      missing: [...missing].sort((a, b) => a - b).slice(0, WITNESS_PAGES_MAX),
      unplaced: Array.isArray(j.unplaced) ? j.unplaced.filter((x): x is string => typeof x === "string").slice(0, 50).map((x) => x.slice(0, 80)) : [],
    }
  } catch {
    return null
  }
}

/** false only when the store root is known and the output's file is not a plain file under it. */
function fileOnDisk(storeRoot: string | null | undefined, relPath: unknown): boolean {
  if (!storeRoot) return true
  if (typeof relPath !== "string" || relPath === "" || relPath.startsWith("/") || relPath.includes("\\") || relPath.includes("\u0000") || relPath.split("/").includes("..")) return false
  try {
    return lstatSync(join(storeRoot, relPath), { throwIfNoEntry: false })?.isFile() === true
  } catch {
    return false
  }
}

/**
 * The row-close rule (C1-C4 above) over the deliverables bound to `rowId`. Reads only (database through `q`, files
 * under `facts.storeRoot`), synchronous, so the done block can run it inside the status write's transaction.
 */
export function rowCloseGate(q: MissionReader, mission: string, rowId: string, workReportKind: string, facts: RowCloseFacts = {}): RowCloseGate {
  const docs = q
    .all<{ id: string; mission_doc_key: string; revision_id: string; revision_no: number; lint_report: string | null; completeness: string; release_status: string }>(
      `SELECT d.id, d.mission_doc_key, r.id AS revision_id, r.revision_no, r.lint_report, r.completeness, r.release_status
         FROM document d JOIN revision r ON r.document_id = d.id AND r.revision_no = d.current_revision_no
        WHERE d.mission_folder = ? AND d.archived = 0 AND (d.contract_kind IS NULL OR d.contract_kind <> ?)
          AND d.mission_doc_key LIKE 'row-%'
        ORDER BY d.mission_doc_key, d.id`,
      [mission, workReportKind],
    )
    .filter((d) => ROW_DELIVERABLE_KEY.exec(d.mission_doc_key)?.[1] === rowId)
  const refused: OutputGateDeliverable[] = []
  const notes: RowCloseNote[] = []
  const awaiting = new Set<string>()
  const figures = new Set<string>()
  for (const d of docs) {
    const state = revisionOutputState(q, d.id, d.revision_id)
    const lint = parseJsonText(d.lint_report)
    const fromLint = rowAwaitingHumanCheckOf(lint && typeof lint === "object" ? (lint as { checks?: unknown }).checks : null)
    const waits = new Set<string>(fromLint.checks)
    const waitFigures = new Set<string>(fromLint.figures)
    const relPaths = new Map(q.all<{ id: string; rel_path: string }>("SELECT id, rel_path FROM output_file WHERE document_id = ? AND revision_id = ?", [d.id, d.revision_id]).map((r) => [r.id, r.rel_path]))
    const outputs: OutputGateOutput[] = []
    // C1
    if (!state.outputs.some((o) => o.role === "PRIMARY")) outputs.push({ outputId: null, format: null, state: "unverified", reason: "NOT_RENDERED" })
    let layoutWitness = false
    for (const o of state.outputs) {
      let reason = o.reason
      let checks: OutputGateCheck[] | undefined
      if (reason === "CHECK_FAILED" || reason === "CHECK_UNKNOWN") {
        const rec = q.get<{ report: string }>("SELECT report FROM output_verification WHERE output_file_id = ?", [o.outputId])
        // C3: a record of before row 60, held back by the label check alone, is a verified file that waits for a person.
        const held = reason === "CHECK_FAILED" ? heldOnlyByLabelCheck(rec?.report ?? null) : null
        if (held) {
          reason = null
          waits.add(ROW_LABELS_VERIFIED_HUMAN_CHECK)
          for (const f of held) waitFigures.add(f)
        } else checks = notPassingChecks(rec?.report ?? null)
      }
      if (reason === null) {
        // C2: the bytes the record speaks of must still be there.
        if (fileOnDisk(facts.storeRoot, relPaths.get(o.outputId))) {
          if (o.role === "PRIMARY" && (o.format === "PDF" || o.format === "HTML")) layoutWitness = true
          continue
        }
        outputs.push({ outputId: o.outputId, format: o.format, state: "unverified", reason: "NOT_RENDERED", fileMissing: true })
        continue
      }
      outputs.push({ outputId: o.outputId, format: o.format, state: "unverified", reason, ...(checks ? { checks } : {}) })
    }
    // C5 (1.3.7 FX-7, C77): renders belong to the render gates (S9-1, S10-1), so a revision nobody has rendered and
    // checked yet is judged by its write checks; a render that was checked (any record) keeps C1-C4.
    if (writeChecked(state, d)) outputs.length = 0
    const html = state.outputs.find((o) => o.role === "PRIMARY" && o.format === "HTML")
    const witness = html && facts.storeRoot ? readWitnessFacts(facts.storeRoot, html.outputId) : null
    if (outputs.length > 0) {
      const notRun = lintNotRunOf(lint)?.filter((e) => e.cause !== "tier" && e.cause !== "not-applicable")
      refused.push({
        documentId: d.id,
        docKey: d.mission_doc_key,
        revisionNo: Number(d.revision_no),
        final: false,
        outputs,
        ...(notRun ? { lintNotRun: notRun.slice(0, ROW_CLOSE_NOT_RUN_MAX) } : {}),
        ...(witness && (witness.missing.length > 0 || witness.unplaced.length > 0) ? { witness } : {}),
        ...(waits.size > 0 ? { awaitingHumanCheck: [...waits] } : {}),
      })
      continue
    }
    for (const c of waits) awaiting.add(c)
    for (const f of waitFigures) figures.add(f)
    // C4: stated, never refused.
    if (!layoutWitness || (witness && witness.missing.length > 0)) {
      notes.push({ docKey: d.mission_doc_key, documentId: d.id, revisionNo: Number(d.revision_no), layoutWitness, ...(witness && witness.missing.length > 0 ? { witnessMissingPages: witness.missing } : {}) })
    }
  }
  const all = [...figures].sort((a, b) => a.localeCompare(b, "en", { numeric: true }))
  return {
    total: refused.length,
    deliverables: refused.slice(0, OUTPUT_GATE_LIST_MAX),
    awaitingHumanCheck: refused.length === 0 ? [...awaiting] : [],
    figures: refused.length === 0 ? all.slice(0, ROW_CLOSE_FIGURES_MAX) : [],
    moreFigures: refused.length === 0 ? Math.max(0, all.length - ROW_CLOSE_FIGURES_MAX) : 0,
    notes: refused.length === 0 ? notes.slice(0, OUTPUT_GATE_LIST_MAX) : [],
  }
}

/**
 * C5 (1.3.7 FX-7, decision C77 on row 120 F-1): the current revision exists and passed the write checks, and no output
 * of it carries a verification record (only NOT_CHECKED outputs, such as the DOCX studio_write makes for its own
 * read-back, or none). Write checks as the store keeps them: completeness COMPLETE (studio_write / import / edit) and
 * no failed release lint (`release_status` FAIL). A render that was checked and failed keeps its refusal.
 */
function writeChecked(state: RevisionOutputState, rev: { completeness: string; release_status: string }): boolean {
  return state.outputs.every((o) => o.reason === "NOT_CHECKED") && rev.completeness === "COMPLETE" && rev.release_status !== "FAIL"
}

// ── 1.3.7 row 55 (B2, SB1 4.1-4.4, RC-15, SEC R-12, OQ-9, OQ-12): done needs proof of work ─────────────────────────
//
// `rowOutputEvidence` is the logic of `checkOutputFresh`; row 92 calls it from `closeChecks` (after
// `checkDeliverablesInProject`, before `checkChildrenClosed`), whether or not the output gate is on. It reads only:
// the database through `q`, and files under the mission's project folder with `lstat` / `readdir` (never `open`, so a
// FIFO or a device cannot block it). Synchronous, so it runs inside the status write's transaction.
//
// Targets: row 51's `parseRowOutput` (output-target.ts) mapped by `evidenceTargetOf` into the `EvidenceTarget` shape
// below (F1 / F1R / F1L file or folder, F2 own docKey, F3 id or another row's docKey).

/**
 * One checkable output of a row (SB1 2.3). Paths are project-relative with `/`; a folder path ends with `/`.
 * 1.3.7 G-14b: `data` is an F4 token (`token` as written) and the project-database record it names.
 */
export type EvidenceTarget =
  | { kind: "file"; path: string }
  | { kind: "folder"; path: string }
  | { kind: "docKey"; key: string }
  | { kind: "document"; id: string }
  | { kind: "data"; token: string; ref: DataEvidenceRef }

// ── 1.3.7 G-14b (U16, U17; collection delta 3.2; register G rev 2 section 2.2): F4 evidence ─────────────────────────

/**
 * `OUTPUT_MISSING.details.cause` of an F4 token (register G rev 2 section 2.2; existing code, new causes). They are
 * kept here, not in errors.ts `OUTPUT_MISSING_CAUSES` (C86 D-1 lets G-14b add only the three row-done codes there).
 * - `data-record`: no project database, or no record of that kind and key (a query/view run: none with that hash).
 * - `data-foreign`: the record exists, but no record of it belongs to this mission and row.
 * - `data-unavailable`: the store has no reader (`MissionStoreHost.dataEvidence` absent) or the reader failed.
 * @internal test seam
 */
export const DATA_EVIDENCE_CAUSES = ["data-record", "data-foreign", "data-unavailable"] as const
type DataEvidenceCause = (typeof DATA_EVIDENCE_CAUSES)[number]

/**
 * What the project database says about one F4 record (`DataEvidenceReader.facts`). `records`: `own` = the newest
 * time (ms) of a record of this mission and row, null when none; `foreign` = a matching record of another mission or
 * row exists. `no-database`: no `docs/00_register/data/project.sqlite` (regular file, no link) under the project.
 */
export type DataEvidenceFacts = { state: "no-database" } | { state: "unavailable" } | { state: "records"; own: number | null; foreign: boolean }

/** The data-store reader the mission store gets as `MissionStoreHost.dataEvidence` (data-store/data-evidence.ts). */
export interface DataEvidenceReader {
  /** Read-only, bounded, synchronous (it runs inside the status write's transaction). Never throws for data reasons. */
  facts(projectDir: string, ref: DataEvidenceRef, mission: string, row: string): DataEvidenceFacts
  /** True when the project folder holds the project database (the G-14c/G-14d "database project" test). */
  hasDatabase(projectDir: string): boolean
  /**
   * 1.3.7 G-14c (collection delta 4.1, 4.2): how many `meta_import`, `meta_upsert` and `meta_query_run` records of this
   * mission and row were written at or after `since` (ms). Read-only, bounded, synchronous, never throws for data
   * reasons. Optional so a G-14b-only reader still type-checks; absent = the rule is off, as in a project without a
   * database (no reader wired = no data store wired; C129). A reader that is present but fails answers `unavailable`,
   * and a marked collection row is then refused (fail closed).
   */
  rowInputs?(projectDir: string, mission: string, row: string, since: number): DataRowInputs
  /**
   * 1.3.7 G-14c (collection delta 4.2): GFM pipe-table body rows of the Markdown output `rel` (project-relative), read
   * bounded (`RAW_TABLE_READ_MAX_BYTES`, data-store/raw-table.ts); null = not readable. Absent = no raw-table line.
   */
  rawTableRows?(projectDir: string, rel: string): number | null
  /**
   * 1.3.7 G-14d (collection delta 5.2, CD-7; register G rev 2 #51, table 18): the newest `meta_check_run` of this mission
   * and row per checked document. Read-only, bounded, synchronous, never throws for data reasons. Optional so an older
   * reader still type-checks; absent = the S9 check rule is off (as G-14c's rule without `rowInputs`).
   */
  rowCheckRuns?(projectDir: string, mission: string, row: string): DataCheckRuns
}

/** One document's newest check run of a row (`DataEvidenceReader.rowCheckRuns`); only the two blocking counts. */
export interface DataCheckRun {
  documentId: string
  revisionNo: number
  dataValueMismatch: number
  dataRefUnknown: number
  /** ms; 0 when unreadable. */
  ranAt: number
}

/** What the project database says about one row's check runs (`DataEvidenceReader.rowCheckRuns`). */
export type DataCheckRuns = { state: "no-database" } | { state: "unavailable" } | { state: "records"; runs: DataCheckRun[] }

/** What the project database says about one row's inputs since its start (`DataEvidenceReader.rowInputs`). */
export type DataRowInputs = { state: "no-database" } | { state: "unavailable" } | { state: "records"; imports: number; upserts: number; queryRuns: number }

/** The mission as the gate needs it. `projectDir` is the native disk path: the caller applies `nativeProjectDir`. */
interface EvidenceMission {
  id: string
  projectDir: string | null
}

export interface EvidenceRow {
  id: string
  kind: string
}

/** @internal test seam */
export type OutputEvidence =
  | {
      ok: true
      /** Targets checked (0 for a gate, a 1.3.6-planned row, or a row with no checkable output). */
      checked: number
      /** The close comes less than FAST_CLOSE_MS after the dispatch (a flag, never a refusal). */
      fastClose: boolean
      /** `row <id> closed <s> s after it started (flagged fastClose)`, for `RowPatchResult.message`. */
      message?: string
      unresolved?: "planned-before-1.3.7" | "no-target"
      /** The `closed` line of the reply (`OUTPUT_UNRESOLVED: ...`). */
      closed?: string
      /** The row closes unproven: `transitionRow` writes `detail.unproven: true` on the done event. */
      unproven?: true
    }
  | { ok: false; error: StoreError }

/** A declared folder is searched this deep below it (its own entries are depth 1). */
/** @internal test seam */
export const OUTPUT_EVIDENCE_FOLDER_MAX_DEPTH = 3
/** At most this many entries of a declared folder are looked at. */
/** @internal test seam */
export const OUTPUT_EVIDENCE_FOLDER_MAX_ENTRIES = 500
/** @internal test seam */
export const OUTPUT_UNRESOLVED_PLANNED_BEFORE = "OUTPUT_UNRESOLVED: row planned before 1.3.7; output not checked"

/**
 * OQ-12: a close less than FAST_CLOSE_MS (10 s) after the dispatch (`startAt`, OQ-9). The derived `fastClose` and
 * `stuckRunning` (STUCK_RUNNING_MS, 30 min) lists of `studio_mission_get` are row 61's (heartbeat.ts); this is the
 * close-time judgement only, for the done reply.
 * @internal test seam
 */
export function closedFast(startAt: number, finishedAt: number): boolean {
  return finishedAt - startAt < FAST_CLOSE_MS
}

/** The reply line of a fast close (same wording as heartbeat.ts `fastCloseNote`); undefined when not fast. */
/** @internal test seam */
export function closedFastNote(rowId: string, startAt: number, finishedAt: number): string | undefined {
  if (!closedFast(startAt, finishedAt)) return undefined
  const s = (finishedAt - startAt) / 1000
  return `row ${rowId} closed ${Number.isInteger(s) ? s : s.toFixed(1)} s after it started (flagged fastClose)`
}

/**
 * Row 51's parsed output (output-target.ts `OutputTarget`) as the gate checks it. F1, F1R and F1L paths are files or
 * folders under the project folder; F2 and docKey F3 are docKeys; F3 by id is a document id. null = nothing to check.
 */
export function evidenceTargetOf(t: OutputTarget): EvidenceTarget | null {
  if ((t.kind === "file" || t.kind === "folder") && typeof t.path === "string") return { kind: t.kind, path: t.path }
  if (t.kind === "document" && typeof t.docKey === "string") return { kind: "docKey", key: t.docKey }
  if (t.kind === "document" && typeof t.documentId === "string") return { kind: "document", id: t.documentId }
  if (t.kind === "data" && t.data !== undefined) return { kind: "data", token: t.raw, ref: t.data }
  return null
}

/**
 * G-14b check of one F4 token at done (collection delta 3.2), after the F1-F3 targets in output order:
 * 1. no reader -> `data-unavailable` (fail closed); no project folder or database, or no record -> `data-record`;
 * 2. no record of this mission and row, but another's -> `data-foreign`;
 * 3. this row's newest record older than `startAt` (the latest move to running) -> `OUTPUT_STALE`.
 */
function dataEvidence(m: EvidenceMission, rowId: string, t: { token: string; ref: DataEvidenceRef }, startAt: number, data: DataEvidenceReader | null | undefined): EvidenceFail | null {
  const missing = (cause: DataEvidenceCause): EvidenceFail => ({ code: "OUTPUT_MISSING", details: { row: rowId, evidence: t.token, cause } })
  if (!data) return missing("data-unavailable")
  if (!m.projectDir || !isAbsolute(m.projectDir)) return missing("data-record")
  const f = data.facts(m.projectDir, t.ref, m.id, rowId)
  if (f.state === "unavailable") return missing("data-unavailable")
  if (f.state === "no-database") return missing("data-record")
  if (f.own === null) return missing(f.foreign ? "data-foreign" : "data-record")
  if (f.own < startAt) return { code: "OUTPUT_STALE", details: { row: rowId, evidence: t.token, recordedAt: f.own, startedAt: startAt } }
  return null
}

/**
 * OQ-9 (C-SB1-1): "dispatch" is the row's LATEST move to `running`: `time_created` of its newest `row-status` event
 * with `to_status = 'running'` (the anchor `consultedSinceStart` uses). null = the row never ran.
 */
export function rowDispatchedAt(q: MissionReader, mission: string, rowId: string): number | null {
  const e = q.get<{ t: number | null }>(
    "SELECT time_created AS t FROM mission_event WHERE mission_id = ? AND row_id = ? AND verb = 'row-status' AND to_status = 'running' ORDER BY seq DESC LIMIT 1",
    [mission, rowId],
  )
  return e?.t == null ? null : Number(e.t)
}

/** True when the row's newest `row-add` event carries `detail.plan` (planned under the 1.3.7 plan rules). */
function plannedUnderRules(q: MissionReader, mission: string, rowId: string): boolean {
  const e = q.get<{ detail: string | null }>("SELECT detail FROM mission_event WHERE mission_id = ? AND row_id = ? AND verb = 'row-add' ORDER BY seq DESC LIMIT 1", [mission, rowId])
  const d = parseJsonText(e?.detail ?? null)
  return !!d && typeof d === "object" && (d as { plan?: unknown }).plan != null
}

type EvidenceFail = { code: "OUTPUT_MISSING"; details: Record<string, unknown> } | { code: "OUTPUT_STALE"; details: Record<string, unknown> }

/**
 * The plain segments of a project-relative path, or null (absolute, `\`, control character, empty, `.` or `..`).
 * 1.3.8 SR-7 (row 94): each segment is judged by deliverable-path.ts `isPlainSegment`, the one segment rule.
 */
function plainSegments(rel: string): string[] | null {
  if (typeof rel !== "string" || rel === "" || isAbsolute(rel) || rel.startsWith("/")) return null
  const parts = rel.split("/")
  return parts.every(isPlainSegment) ? parts : null
}

/**
 * The lstat walk, an adapter over deliverable-path.ts `walkProjectPath` (1.3.8 SR-7, row 94): every segment below the
 * project folder is looked at; a symbolic link at any of them is `link`, a parent that is not a folder is `not-file`.
 * Returns the final entry's stats, or the failing cause.
 * b2_output_parent_dir_symlink_refused: a link at any segment, the output's parents included, is never followed.
 */
function walk(projectDir: string, parts: string[]): { st: Stats; abs: string } | { cause: "missing" | "link" | "not-file" } {
  const w = walkProjectPath(projectDir, parts)
  if (w.kind === "entry") return { st: w.st, abs: w.abs }
  return { cause: w.kind === "absent" ? "missing" : w.kind === "link" ? "link" : "not-file" }
}

function fileEvidence(projectDir: string | null, rowId: string, rel: string, startAt: number): EvidenceFail | null {
  const missing = (cause: string): EvidenceFail => ({ code: "OUTPUT_MISSING", details: { row: rowId, path: rel, cause } })
  const parts = plainSegments(rel)
  if (!projectDir || !isAbsolute(projectDir) || !parts) return missing("missing")
  const w = walk(projectDir, parts)
  if ("cause" in w) return missing(w.cause)
  // b2_output_fifo_not_opened: a FIFO, socket, device or folder is `not-file` from lstat alone; nothing is opened.
  if (!w.st.isFile()) return missing("not-file")
  if (w.st.size === 0) return missing("empty")
  if (w.st.mtimeMs < startAt) return { code: "OUTPUT_STALE", details: { row: rowId, path: rel, modifiedAt: Math.trunc(w.st.mtimeMs), startedAt: startAt } }
  return null
}

function folderEvidence(projectDir: string | null, rowId: string, rel: string, startAt: number): EvidenceFail | null {
  const missing = (cause: string): EvidenceFail => ({ code: "OUTPUT_MISSING", details: { row: rowId, path: rel, cause } })
  const parts = plainSegments(rel.replace(/\/$/, ""))
  if (!projectDir || !isAbsolute(projectDir) || !parts) return missing("missing")
  const w = walk(projectDir, parts)
  if ("cause" in w) return missing(w.cause)
  if (!w.st.isDirectory()) return missing("not-file")
  let seen = 0
  let newest: number | null = null
  const queue: Array<{ dir: string; depth: number }> = [{ dir: w.abs, depth: 1 }]
  while (queue.length > 0 && seen < OUTPUT_EVIDENCE_FOLDER_MAX_ENTRIES) {
    const { dir, depth } = queue.shift()!
    let names: string[]
    try {
      names = readdirSync(dir).sort()
    } catch {
      continue
    }
    for (const name of names) {
      if (++seen > OUTPUT_EVIDENCE_FOLDER_MAX_ENTRIES) break
      const st = lstatOrNull(join(dir, name))
      if (!st || st.isSymbolicLink()) continue
      if (st.isDirectory()) {
        if (depth < OUTPUT_EVIDENCE_FOLDER_MAX_DEPTH) queue.push({ dir: join(dir, name), depth: depth + 1 })
        continue
      }
      if (!st.isFile() || st.size === 0) continue
      if (st.mtimeMs >= startAt) return null
      newest = Math.max(newest ?? 0, Math.trunc(st.mtimeMs))
    }
  }
  if (newest === null) return missing("empty")
  return { code: "OUTPUT_STALE", details: { row: rowId, path: rel, modifiedAt: newest, startedAt: startAt } }
}

/**
 * 1.3.7 FX-7 (decision C77, row 120 F-1): a folder output is fresh when a render recorded for THIS row after `startAt`
 * produced or reused files in it. The record is the project copy's (project-copy.ts `projectCopyAfterRender`, B9): it
 * writes the row's `deliverables` (a host-only field no row patch sets) on every recorded render, a reused same-sha
 * file included, and that write is a `row-change` event with `fields: ["deliverables"]`. A render of a revision already
 * copied keeps the old file and its mtime, so file times alone cannot tell. At least one recorded latest item must
 * lie under the folder and be a plain file there (lstat walk, no link). Reads only.
 */
function renderRecorded(q: MissionReader, m: EvidenceMission, rowId: string, folder: string, startAt: number): boolean {
  const prefix = plainSegments(folder.replace(/\/$/, ""))
  if (!m.projectDir || !isAbsolute(m.projectDir) || !prefix) return false
  const recorded = q.get<{ x: number }>(
    `SELECT 1 AS x FROM mission_event e WHERE e.mission_id = ? AND e.row_id = ? AND e.verb = 'row-change' AND e.time_created >= ?
        AND EXISTS (SELECT 1 FROM json_each(e.detail, '$.fields') f WHERE f.value = 'deliverables') LIMIT 1`,
    [m.id, rowId, startAt],
  )
  if (!recorded) return false
  const raw = q.get<{ deliverables: string | null }>("SELECT deliverables FROM mission_row WHERE mission_id = ? AND row_id = ?", [m.id, rowId])?.deliverables ?? null
  const items = parseJsonText(raw)
  if (!Array.isArray(items)) return false
  return items.some((it) => {
    const parts = it && typeof it === "object" && (it as { latest?: unknown }).latest === true ? plainSegments(String((it as { path?: unknown }).path ?? "")) : null
    if (!parts || parts.length <= prefix.length || !prefix.every((s, i) => parts[i] === s)) return false
    const w = walk(m.projectDir!, parts)
    return !("cause" in w) && w.st.isFile() && w.st.size > 0
  })
}

/** The document a docKey or id target names for this mission, with the R-12 verdict. */
function documentOf(q: MissionReader, mission: string, t: { kind: "docKey"; key: string } | { kind: "document"; id: string }): { documentId: string } | { cause: "document" | "document-foreign" | "work-report"; documentId: string } {
  if (t.kind === "docKey") {
    const r = resolveMissionDocKey(q, mission, t.key)
    // 1.3.9 row 139 (PV09 B3): a missing `row-<row>` (F2W) is the row's own work report; the cause names that fix.
    return r ? { documentId: r.documentId } : { cause: ROW_REPORT_KEY_RE.test(t.key) ? "work-report" : "document", documentId: t.key }
  }
  if (!q.get("SELECT 1 AS x FROM document WHERE id = ?", [t.id])) return { cause: "document", documentId: t.id }
  // SEC R-12 (b2_f3_foreign_document_refused): a document id is evidence only under owner, linked or parent authority.
  if (docRevAuthority(q, mission, t.id) === null) return { cause: "document-foreign", documentId: t.id }
  return { documentId: t.id }
}

/** `mission_row.start_revision` (host-only JSON `{docId: revisionNo}`, captured at the move to running), defensively. */
function capturedStartRevisions(q: MissionReader, mission: string, rowId: string): Record<string, number> {
  const raw = q.get<{ start_revision: string | null }>("SELECT start_revision FROM mission_row WHERE mission_id = ? AND row_id = ?", [mission, rowId])?.start_revision
  const v = parseJsonText(raw ?? null)
  if (!v || typeof v !== "object" || Array.isArray(v)) return {}
  const out: Record<string, number> = {}
  for (const [k, n] of Object.entries(v as Record<string, unknown>)) if (typeof n === "number" && Number.isInteger(n) && n >= 0) out[k] = n
  return out
}

function documentEvidence(q: MissionReader, mission: string, rowId: string, t: { kind: "docKey"; key: string } | { kind: "document"; id: string }, startAt: number, captured: Record<string, number>): EvidenceFail | null {
  const d = documentOf(q, mission, t)
  if ("cause" in d) return { code: "OUTPUT_MISSING", details: { row: rowId, documentId: d.documentId, cause: d.cause } }
  const current = Number(q.get<{ n: number }>("SELECT current_revision_no AS n FROM document WHERE id = ?", [d.documentId])?.n ?? 0)
  // SB1 4.3 step 4: the captured start revision, else the newest revision made before the dispatch (0 when none).
  const start = captured[d.documentId] ?? Number(q.get<{ n: number | null }>("SELECT max(revision_no) AS n FROM revision WHERE document_id = ? AND time_created < ?", [d.documentId, startAt])?.n ?? 0)
  if (current <= start) return { code: "OUTPUT_STALE", details: { row: rowId, documentId: d.documentId, revisionNo: current, startRevision: start } }
  return null
}

/**
 * The `start_revision` map `transitionRow` stores when a row moves to `running` (SB1 4.3): `{docId: current_revision_no}`
 * for each F2/F3 target that resolves under this mission's authority at that moment. Files are not recorded.
 */
export function rowStartRevisions(q: MissionReader, mission: string, targets: readonly EvidenceTarget[]): Record<string, number> {
  const out: Record<string, number> = {}
  for (const t of targets) {
    if (t.kind !== "docKey" && t.kind !== "document") continue
    const d = documentOf(q, mission, t)
    if ("cause" in d) continue
    const n = q.get<{ n: number }>("SELECT current_revision_no AS n FROM document WHERE id = ?", [d.documentId])?.n
    if (n != null) out[d.documentId] = Number(n)
  }
  return out
}

/** G-14b reply texts of an F4 token (agent-facing; the cause names the fix). */
const DATA_MISSING_TEXT: Record<DataEvidenceCause, string> = {
  "data-record": "the project database holds no such record (or the project has no database); name the token the data tool's reply gave this row",
  "data-foreign": "that record was written by another mission or row, so it is no evidence of this row's work; run the data tool with this row and name its token",
  "data-unavailable": "the project database could not be read to check it; the row stays open (fail closed), report it and retry later",
}

const EVIDENCE_MESSAGES: Record<EvidenceFail["code"], (d: Record<string, unknown>) => string> = {
  OUTPUT_MISSING: (d) =>
    d.evidence !== undefined
      ? `row ${d.row} names ${d.evidence} as its output, but ${DATA_MISSING_TEXT[d.cause as DataEvidenceCause]}`
      : d.path !== undefined
      ? `row ${d.row} declares ${d.path} as its output, but it is ${d.cause === "missing" ? "not there" : d.cause === "empty" ? "empty" : d.cause === "link" ? "reached through a symbolic link" : "not a regular file"}; write the output, then close the row`
      : d.cause === "work-report"
      ? `row ${d.row} names its work report ${d.documentId} as its output, but this mission has no document with that docKey; submit the work report with studio_report_submit`
      : `row ${d.row} names document ${d.documentId} as its output, but ${d.cause === "document-foreign" ? "this mission does not own it, is not linked to it, and it is not its parent's" : "no such document exists for this mission"}`,
  OUTPUT_STALE: (d) =>
    d.evidence !== undefined
      ? `row ${d.row} output ${d.evidence} was recorded before the row started (the row's latest move to running); run the data tool again for this run and name the new token, then close the row`
      : d.path !== undefined
      ? `row ${d.row} output ${d.path} was last changed before the row started (the row's latest move to running); write the output for this run, then close the row`
      : `row ${d.row} document ${d.documentId} has no revision after the row started (revision ${d.revisionNo}, start ${d.startRevision}); save the work as a new revision, then close the row`,
}

/**
 * SB1 4.3 `checkOutputFresh`: may `row` of `m` close now? `startAt` = `rowDispatchedAt` (OQ-9), `now` = the close time.
 * Step 0: a gate row, or a row planned by 1.3.6 (no `detail.plan` on its row-add event), is not checked. Step 1: no
 * target -> closes unproven. Steps 2-4: each target in output order; the first failure refuses (step 5).
 * 1.3.7 G-14b: `data` is the store host's F4 reader (`MissionStoreHost.dataEvidence`); absent, an F4 token refuses
 * `data-unavailable` (fail closed). Rows without F4 tokens never touch it.
 */
export function rowOutputEvidence(q: MissionReader, m: EvidenceMission, row: EvidenceRow, startAt: number, now: number, targets: readonly EvidenceTarget[] | null, data?: DataEvidenceReader | null): OutputEvidence {
  const fastClose = closedFast(startAt, now)
  const note = closedFastNote(row.id, startAt, now)
  const flag = note ? { message: note } : {}
  if (row.kind === "gate") return { ok: true, checked: 0, fastClose, ...flag }
  if (!plannedUnderRules(q, m.id, row.id)) return { ok: true, checked: 0, fastClose, ...flag, unresolved: "planned-before-1.3.7", closed: OUTPUT_UNRESOLVED_PLANNED_BEFORE }
  if (!targets || targets.length === 0) {
    return { ok: true, checked: 0, fastClose, ...flag, unresolved: "no-target", closed: `OUTPUT_UNRESOLVED: row ${row.id} declares no file or document this mission can check; closed unproven`, unproven: true }
  }
  const captured = capturedStartRevisions(q, m.id, row.id)
  for (const t of targets) {
    const fail =
      t.kind === "file"
        ? fileEvidence(m.projectDir, row.id, t.path, startAt)
        : t.kind === "folder"
          ? renderRecorded(q, m, row.id, t.path, startAt) ? null : folderEvidence(m.projectDir, row.id, t.path, startAt)
          : t.kind === "data"
            ? dataEvidence(m, row.id, t, startAt, data)
            : documentEvidence(q, m.id, row.id, t, startAt, captured)
    if (fail) return { ok: false, error: new StoreError(fail.code, EVIDENCE_MESSAGES[fail.code](fail.details), fail.details) }
  }
  return { ok: true, checked: targets.length, fastClose, ...flag }
}

// ── 1.3.7 G-14c: collection rows store their data (U16; collection delta 4.1, 4.2) ─────────────────────────────

/** The row as the collection check needs it: `resources` is the stored JSON text or the list (row markers). */
interface DataCollectionRow extends EvidenceRow {
  resources: unknown
}

/** @internal test seam */
export type DataCollectionVerdict = { ok: true; lines: string[] } | { ok: false; error: StoreError }

/**
 * G-14c, after `rowOutputEvidence` passed: may `row` close as far as the project database is concerned?
 * - Off (no lines, no refusal): a gate row, a row planned before 1.3.7, a mission without an absolute project folder,
 *   a project without `docs/00_register/data/project.sqlite` (the no-database exemption).
 * - `DATA_COLLECTION_NOT_STORED`: the row carries `project-database:collect` and the database holds no `meta_import`
 *   or `meta_upsert` of this mission and row at or after `startAt` (its output tokens do not matter). A database that
 *   cannot be read refuses too (`details.cause` `data-unavailable`, fail closed).
 * - `DATA_RAW_IN_MARKDOWN` reply line (never a refusal): the row names Markdown file outputs holding at least
 *   `RAW_TABLE_ROWS_WARN` table body rows in total and wrote no import, upsert or query run since its start.
 * Rows without the collect marker and without a `.md` file output never reach the reader.
 */
export function rowDataCollection(q: MissionReader, m: EvidenceMission, row: DataCollectionRow, startAt: number, targets: readonly EvidenceTarget[] | null, data?: DataEvidenceReader | null): DataCollectionVerdict {
  const off: DataCollectionVerdict = { ok: true, lines: [] }
  // A host without a collection-capable reader (no reader, or G-14b's reader without `rowInputs`) cannot tell what the
  // row stored: the rule is off there, as it is in a project without a database. The Studio store wires the G-14c
  // reader (data-store/data-collection.ts `ProjectDataCollection`).
  if (row.kind === "gate" || !data || typeof data.rowInputs !== "function") return off
  const collect = projectDatabaseRoles(row.resources).has("collect")
  const markdown = (targets ?? []).flatMap((t) => (t.kind === "file" && /\.md$/i.test(t.path) ? [t.path] : []))
  if (!collect && markdown.length === 0) return off
  if (!dataRuleApplies(q, m, row, data)) return off
  const projectDir = m.projectDir as string
  const inputs = data.rowInputs(projectDir, m.id, row.id, startAt)
  if (inputs.state === "no-database") return off
  if (collect && (inputs.state === "unavailable" || inputs.imports + inputs.upserts === 0)) {
    const details: Record<string, unknown> =
      inputs.state === "unavailable" ? { mission: m.id, row: row.id, startedAt: startAt, cause: "data-unavailable" satisfies DataEvidenceCause } : { mission: m.id, row: row.id, startedAt: startAt, imports: 0, upserts: 0 }
    const why =
      inputs.state === "unavailable"
        ? "the project database could not be read to check what this row stored; the row stays open (fail closed), report it and retry later"
        : "this row imported or upserted nothing since it started; put the sources and records into the project database for this row (studio_data_import, studio_data_upsert), keep the note to data-log lines, then close the row"
    return { ok: false, error: new StoreError("DATA_COLLECTION_NOT_STORED", `row ${row.id} is a collection row (resource ${PROJECT_DATABASE_MARKERS.collect}) of a project with a database, but ${why}`, details) }
  }
  if (inputs.state !== "records" || inputs.imports + inputs.upserts + inputs.queryRuns > 0 || markdown.length === 0 || typeof data.rawTableRows !== "function") return off
  let rows = 0
  const named: string[] = []
  for (const rel of markdown) {
    const n = data.rawTableRows(projectDir, rel)
    if (n === null || n <= 0) continue
    rows += n
    named.push(rel)
  }
  if (rows < RAW_TABLE_ROWS_WARN) return off
  return {
    ok: true,
    lines: [`DATA_RAW_IN_MARKDOWN: row ${row.id} output ${named.join(", ")} holds ${rows} table rows and nothing went into the project database; import the data (studio_data_import) and keep the note to narrative and log lines`],
  }
}

// ── 1.3.7 G-14d: analysis rows query, S9 check rows are clean (U17, CD-7; collection delta 5.1, 5.2) ──────────────

type DataAnalysisVerdict = { ok: true } | { ok: false; error: StoreError }

/**
 * G-14d, after `rowOutputEvidence` and `rowDataCollection` passed: may `row` close as far as U17 is concerned?
 * - Off: a gate row, a row without the `analyse` or `check` marker (narrative rows), a row planned before 1.3.7, a
 *   mission without an absolute project folder, a project without the database (no-database exemption), no reader.
 * - `ANALYSIS_WITHOUT_QUERY` (marker `project-database:analyse`, register #50): passes when the output names an F4
 *   `data:Q-...#hex` / `data:v_...#hex` token that holds (same check as `rowOutputEvidence`), or the database holds a
 *   `meta_query_run` of this mission and row at or after `startAt`. A reader that cannot count runs (`rowInputs` absent)
 *   leaves the rule off, as G-14c's; one that fails refuses (`details.cause` `data-unavailable`, fail closed).
 * - `DATA_CHECK_NOT_CLEAN` (marker `project-database:check`, register #51, CD-7): the row's newest `meta_check_run` of
 *   each checked document must be on the document's current revision (`document.current_revision_no`) with zero
 *   `data_value_mismatch` and zero `data_ref_unknown`; no run at all refuses. Hash-stale and glossary counts and source
 *   conflicts are never read here (findings only; U14 (4)). Reader without `rowCheckRuns`: off; failing: refused.
 */
export function rowDataAnalysis(q: MissionReader, m: EvidenceMission, row: DataCollectionRow, startAt: number, targets: readonly EvidenceTarget[] | null, data?: DataEvidenceReader | null): DataAnalysisVerdict {
  const ok: DataAnalysisVerdict = { ok: true }
  const roles = projectDatabaseRoles(row.resources)
  const analyse = roles.has("analyse")
  const check = roles.has("check")
  if (!analyse && !check) return ok
  if (!dataRuleApplies(q, m, row, data)) return ok
  const projectDir = m.projectDir as string
  if (analyse) {
    const refusal = analysisRefusal(m, row.id, projectDir, startAt, targets, data)
    if (refusal) return { ok: false, error: refusal }
  }
  if (check) {
    const refusal = checkRefusal(q, m, row.id, projectDir, data)
    if (refusal) return { ok: false, error: refusal }
  }
  return ok
}

/**
 * 1.3.8 H138-06 (N-48, data spec S-5): the shared preamble of `rowDataCollection` and `rowDataAnalysis`. True when the
 * row is not a gate row, a reader is present, the mission has an absolute project folder, the row was planned under
 * the 1.3.7 rules and that folder holds the project database. Every test is a pure read, so the callers' order of
 * their own off-returns before it does not change a verdict (assumption A-3, rel138-data-reader T-1).
 */
function dataRuleApplies(q: MissionReader, m: EvidenceMission, row: EvidenceRow, data: DataEvidenceReader | null | undefined): data is DataEvidenceReader {
  if (row.kind === "gate" || !data) return false
  const projectDir = m.projectDir
  if (!projectDir || !isAbsolute(projectDir)) return false
  if (!plannedUnderRules(q, m.id, row.id)) return false
  return data.hasDatabase(projectDir)
}

function analysisRefusal(m: EvidenceMission, rowId: string, projectDir: string, startAt: number, targets: readonly EvidenceTarget[] | null, data: DataEvidenceReader): StoreError | null {
  for (const t of targets ?? []) {
    if (t.kind === "data" && (t.ref.kind === "query" || t.ref.kind === "view") && dataEvidence(m, rowId, t, startAt, data) === null) return null
  }
  if (typeof data.rowInputs !== "function") return null
  const inputs = data.rowInputs(projectDir, m.id, rowId, startAt)
  if (inputs.state === "no-database") return null
  if (inputs.state === "records" && inputs.queryRuns > 0) return null
  const fix = `run studio_data_query with row: ${rowId} (save it to cite it), name data:Q-NNNN#<hex> in the output, then close the row`
  if (inputs.state === "unavailable") {
    return new StoreError(
      "ANALYSIS_WITHOUT_QUERY",
      `row ${rowId} is an analysis row (resource ${PROJECT_DATABASE_MARKERS.analyse}) of a project with a database, but the project database could not be read to find its query runs; the row stays open (fail closed), report it and retry later`,
      { mission: m.id, row: rowId, startedAt: startAt, cause: "data-unavailable" satisfies DataEvidenceCause },
    )
  }
  // 1.3.7 G-V5 (G-13b-2): a row that ran studio_data_check (its re-runs are `meta_query_run` rows of kind `check`) is
  // told that those runs are not analysis (C114), instead of only "it ran no query".
  const checks = typeof data.rowCheckRuns === "function" ? data.rowCheckRuns(projectDir, m.id, rowId) : null
  const checkRuns = checks?.state === "records" ? checks.runs.length : 0
  if (checkRuns > 0) {
    return new StoreError(
      "ANALYSIS_WITHOUT_QUERY",
      `row ${rowId} is an analysis row of a project with a database, but it ran no query: its studio_data_check runs (${checkRuns} checked document(s)) re-run cited queries to verify a document and do not count as analysis (C114); ${fix}`,
      { mission: m.id, row: rowId, startedAt: startAt, queryRuns: 0, checkRuns },
    )
  }
  return new StoreError("ANALYSIS_WITHOUT_QUERY", `row ${rowId} is an analysis row of a project with a database, but it ran no query; ${fix}`, { mission: m.id, row: rowId, startedAt: startAt, queryRuns: 0 })
}

function checkRefusal(q: MissionReader, m: EvidenceMission, rowId: string, projectDir: string, data: DataEvidenceReader): StoreError | null {
  if (typeof data.rowCheckRuns !== "function") return null
  const res = data.rowCheckRuns(projectDir, m.id, rowId)
  if (res.state === "no-database") return null
  const head = `row ${rowId} is the S9 check row (resource ${PROJECT_DATABASE_MARKERS.check}) of a project with a database`
  const rerun = `run studio_data_check with row: ${rowId} on the document's current revision, fix every DATA_VALUE_MISMATCH and DATA_REF_UNKNOWN (cite the number's query; correct the number), check again, then close the row`
  if (res.state === "unavailable") {
    return new StoreError("DATA_CHECK_NOT_CLEAN", `${head}, but the project database could not be read to find its check runs; the row stays open (fail closed), report it and retry later`, {
      mission: m.id,
      row: rowId,
      cause: "data-unavailable" satisfies DataEvidenceCause,
    })
  }
  if (res.runs.length === 0) return new StoreError("DATA_CHECK_NOT_CLEAN", `${head}, but it ran no check; ${rerun}`, { mission: m.id, row: rowId, checkRuns: 0 })
  for (const r of res.runs) {
    const doc = q.get<{ n: number }>("SELECT current_revision_no AS n FROM document WHERE id = ?", [r.documentId])
    const current = doc ? Number(doc.n) : null
    const counts = { dataValueMismatch: r.dataValueMismatch, dataRefUnknown: r.dataRefUnknown }
    const details = { mission: m.id, row: rowId, documentId: r.documentId, revisionNo: r.revisionNo, currentRevisionNo: current, ...counts, checkRuns: res.runs.length }
    if (current === null || r.revisionNo !== current) {
      const why = current === null ? `document ${r.documentId} of its newest check is not a document of this store` : `its newest check of document ${r.documentId} is on revision ${r.revisionNo}, the current revision is ${current}`
      return new StoreError("DATA_CHECK_NOT_CLEAN", `${head}, but ${why}; ${rerun}`, details)
    }
    if (r.dataValueMismatch > 0 || r.dataRefUnknown > 0) {
      return new StoreError(
        "DATA_CHECK_NOT_CLEAN",
        `${head}, but its newest check of document ${r.documentId} revision ${r.revisionNo} found ${r.dataValueMismatch} DATA_VALUE_MISMATCH and ${r.dataRefUnknown} DATA_REF_UNKNOWN; ${rerun}`,
        details,
      )
    }
  }
  return null
}
