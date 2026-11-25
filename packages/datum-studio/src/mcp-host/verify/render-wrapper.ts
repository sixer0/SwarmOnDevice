/**
 * Row 154 (decision U24 A, C130, C147): `studio_render` returns the output verification report and records the
 * verified / unverified state of every output it made (masterplan/01_specs_output_verification.md §6).
 *
 * A wrapping HostToolExtension (row 119b hook: tool-table.ts `wraps`, mcp-server.ts `next`), so the vendored
 * tools.ts stays byte-identical. One wrapper per tool; `missionHostExtension` (mission/index.ts) lists it.
 *
 * Before `next` (§6.1, D-4): an explicit `formats` with pdf or docx but no html gets `html` (the measured source,
 * F3); an explicit `figures` with png but no svg gets `svg`. Both are named in `formatsAdded`. Absent lists are left
 * alone (a missing source then reads UNKNOWN SOURCE_MISSING).
 * After `next`: an error or a result without outputs is returned unchanged. Otherwise every output row and its
 * sha256-checked bytes are read, `verifyOutputs` runs §3 over the job, and ONE store transaction writes one
 * `output_verification` record per output (row 149 `putOutputVerification`). The report goes into
 * `structuredContent.verification` (through the vendor's `neutralizeDeep`; findings listed as untrusted) and a few
 * safe-token lines are appended (vendor rule MCP-D4 L-5, tools.ts:866).
 * Failures (§6.1): if verification or its store write throws, every check is UNKNOWN VERIFY_INTERNAL, the outputs are
 * recorded unverified (newest wins, D-7), the error goes to the host JSONL, and the render result is still returned.
 * Verification never turns a successful render into `isError`.
 *
 * 1.3.3 row 68 (MC-8, U16): after the records are written, a verified whole-document render that is not a draft is
 * copied into the mission's deliverables folder (project-copy.ts path rule; 1.3.7 B9: `docs/<mission id>/11_deliverables/`
 * of the working mission, row 137 resolves which mission) and listed on the mission row (project-copy.ts). The result is
 * `structuredContent.projectCopy` plus `project copy:` text lines. A copy that is refused never changes the render
 * result: the Studio store files stay reported as they are.
 *
 * 1.3.3 row 114 (ST-8): when the request has `figures`, the reply also carries `structuredContent.figures` (one item
 * per figure file: label, blockId, format, outputId, absolute store path, sha256) and `figures:` text lines.
 *
 * 1.3.7 row 137 (B9 62a, spec D 3.4, SD-3..SD-5): two optional wrapper-only arguments, `mission` and `row`, name the
 * WORKING mission (and row) the copy is recorded on. They are listed on this wrapper's schema as bare patterned strings
 * and removed (RENDER_WRAPPER_ONLY_ARGS, one list, row 91 adds its own) before the vendored tool sees the arguments:
 * the vendored studio_render validates with additionalProperties: false. The resolver (project-copy.ts) honours a
 * named mission only when it runs and is linked to the calling session or its parent session (`callerParent`, row 135);
 * without arguments it prefers a running linked mission that owns or links the document, else the owner (1.3.6).
 * The arguments never choose a folder: the destination is still the resolved mission's stored project folder.
 *
 * 1.3.7 row 91 (C4b, spec C 5.2, SEC 3.14): two more wrapper-only arguments. `wait: false` starts `renderAndVerify`
 * (the whole path above, unchanged) in this wrapper's in-memory job table and answers at once with `jobId`
 * (`rj_` + 128 random bits) bound to the session's file root; `jobId` polls it: a bounded wait (RENDER_POLL_WAIT_MS),
 * then `running`, or the finished reply exactly as the sync call gives it plus `structuredContent.jobId`, read once.
 * An unknown id, an id of another file root, a dropped or malformed id all read `RENDER_JOB_UNKNOWN` (no existence
 * oracle). At most RENDER_JOBS_MAX jobs run per host (`RENDER_JOB_LIMIT`); a second start for a document whose job
 * runs in the same file root returns that job. The table is lost on host restart (the unknown text says so).
 * Without `wait` (or `wait: true`) the call is the 1.3.6 sync path, reply unchanged.
 *
 * 1.3.7 row 40 (C4 40a, spec C 5.3, SEC ruling d, owner consent OQ-3): after a whole-document render that is not a
 * draft, whose records were stored and whose report is verified, and after the project copy (so the row deliverable
 * entry it writes is already a reference), the wrapper asks the store's markRevisionsForRetention, at most once per
 * RETENTION_MARK_MIN_INTERVAL_MS per wrapper (one wrapper per host). The mark is SOFT (table revision_prune): nothing
 * is deleted, and the keep rule protects every rendered revision, every row deliverable and every referenced revision.
 * It runs in its own store transaction, so a failing mark never rolls back the render records; the error goes to the
 * host log (`studio_render.retention`) and the reply is then exactly the reply without a mark. A mark that ran adds one
 * `retention:` text line. This wrapper never purges: the purge stays an operator request (40b is not built).
 *
 * 1.3.7 row 43b (C36, OQ-2 / U7): when the render has a PDF and its same-job HTML, `pageFillLines` measures the printed
 * pages (V/services/render/pdf-page-fill.ts) and, only when a page before a figure page is under half full, adds one
 * `page fill:` block of PAGE_NEAR_EMPTY notices. A report, never a refusal: state, records and isError are unchanged.
 * 1.3.8 row 77c: the same block gains one PAGE_REFLOWED line per figure the render moved (from render_job.engine.log).
 *
 * The fault seam of §9 exists only through `renderVerifyWrapper(store, { seam })` in tests; the production list
 * (`missionHostExtension`) never passes it, and the returned extension says so in `faultSeam`.
 */
import { randomBytes } from "node:crypto"
import { statSync } from "node:fs"
import path from "node:path"
import { McpError, type CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { renderTimeoutHint, TOOLS } from "../../../vendor/scripts/studio/mcp/tools"
import { neutralizeDeep } from "../../../vendor/scripts/studio/mcp/tool-kit"
import { McpToolError } from "../../../vendor/scripts/studio/mcp/safety"
import { renderLintLimitsFor } from "../../../vendor/src/lib/studio/services/render/lint"
import { pdfPageFills } from "../../../vendor/src/lib/studio/services/render/pdf-page-fill"
import { pageNearEmptyNotices } from "../../../vendor/src/lib/studio/engine/docx/figures/page-fill"
import { wrapperLangOf } from "../../../vendor/src/lib/studio/engine/front/texts"
import type { StoreTx } from "../../store/index.ts"
import { RETENTION_SOFT_WINDOW_DAYS, type MarkResult } from "../../store/revision-retention.ts"
import type { MissionLog } from "../mission/tool-result.ts"
import type { HostToolExtension, HostToolNext, HostToolSession } from "../tool-table.ts"
import type { VerifyFormat } from "./static-checks.ts"
import type { OutputVerificationReport, VerifiedOutput } from "./types.ts"
import { clientEntries, clientFindingsBlock } from "./client-findings.ts"
import { fidelityExpectationFromSnapshot, figureBlockFor } from "./fidelity.ts"
import { overlapCoverageText } from "./overlap-clip.ts"
import { projectCopyAfterRender, projectCopyLines, projectCopySkipped, WORKING_ROW_PATTERN, type ProjectCopyCaller, type ProjectCopyReply, type ProjectCopyStore, type ProjectCopyTarget } from "./project-copy.ts"
import { MISSION_ID_PATTERN } from "../mission/schemas.ts"
import { SAFE_PATH_LONG } from "../safe-path.ts"
import { allUnknownOutput, isVerifyFormat, outputState, verifyOutputs, type VerifyOptions, type VerifyOutputFile } from "./verify-outputs.ts"

export const RENDER_VERIFY_TOOL = "studio_render"
// 1.2.7 row 35 for row 41 (T-18, N7-074, K7-08): the D22 figure-quota sentence lives here, not in the byte-pinned V tools.ts.
export const RENDER_VERIFY_DESCRIPTION_SUFFIX =
  "Returns a verification report; each output is verified or unverified (U24). Read it before you report the work. Kuota gambar: cek D22; pengecualian: admin, agen tanya orang (figure.quota.exceptionReason, REPORT)."
// 1.3.7 row 91: spec C 5.1's " Render at gates; wait:false returns a jobId to poll." is NOT appended: the host description
// would be 502 characters, over the 450 cap of rel129-a13 (HOST_DESCRIPTION_MAX). The sentence lives in the mission guide
// (row 94) and the enterprise-mission skill (row 28); the wait:false reply itself says how to poll.
const SAFE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,99}$/
const SHA256 = /^[0-9a-f]{64}$/
/** 1.2.7 row 35 (N-4, N7-064): why an added format is in the outputs. */
const FORMATS_ADDED_WHY = "(measured source for verification; not a deliverable)"
/** 1.2.7 row 35 (N-5, N7-140): page images are witnesses of the layout, not deliverables. */
export const PAGE_WITNESS_LINE = "  pages are witness images (approximation of the printed page; not a deliverable)"

/**
 * 1.2.7 row 35 (M-03/M-08, N7-065): FAIL count per check id over all outputs. n per failing output is the listed
 * findings plus the truncated ones, at least 1; sorted by n desc, then id. `-` when no check fails.
 */
export function failPerCodeLine(r: OutputVerificationReport): string {
  const n = new Map<string, number>()
  for (const v of r.outputs)
    for (const c of v.checks)
      if (c.status === "FAIL") n.set(c.id, (n.get(c.id) ?? 0) + Math.max(1, (Array.isArray(c.findings) ? c.findings.length : 0) + (Number.isFinite(c.truncated) ? c.truncated : 0)))
  const parts = [...n.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)).map(([id, k]) => `${SAFE.test(id) ? id : "?"}=${k}`)
  // 1.2.7 row 48b (M2-05): n is summed over outputs (one empty slot in html and pdf = 2); the label says so (N-3).
  return `  fail per code (summed over outputs): ${parts.join(", ") || "-"}`
}

/** The store calls the wrapper needs (SqliteStudioStore; row 149 for the verification records). */
export interface RenderVerifyStore {
  readonly rootDir: string
  transaction<T>(fn: (tx: StoreTx) => Promise<T>): Promise<T>
  getOutput(id: string): Promise<{
    id: string
    document_id: string | null
    revision_id: string | null
    render_job_id: string | null
    format: string
    role: string
    figure_label: string | null
    rel_path: string
    sha256: string
    lint_verdict: string
    scope_kind: string
    draft: number
  } | null>
  readOutputVerified(id: string): Promise<Uint8Array>
  getDocument(id: string): Promise<{ document: { tier: string } } | null>
  getRevision(documentId: string, n: number): Promise<{ revision: { snapshot: unknown; lint_report: unknown; completeness: string; completeness_report: unknown }; template: { slug: string; version_no: number } } | null>
  getTemplateVersion(slug: string, versionNo?: number): Promise<{ resolved_params?: unknown } | null>
  putOutputVerification(tx: StoreTx, rec: { outputFileId: string; outputSha256: string; renderJobId?: string | null; state: "verified" | "unverified"; checksVersion: number; failCount: number; unknownCount: number; report: Record<string, unknown>; verifiedBy: string }): Promise<unknown>
  revisionVerification(documentId: string, revisionNo: number | "latest"): Promise<{ outputs: Array<{ format: string; role: string; state: string }> }>
  /** 1.3.3 row 68: the mission store (row 5 setters) of the installed store; absent in narrow test stores, then the copy is not recorded on a row. */
  readonly missions?: ProjectCopyStore["missions"]
  /** 1.3.7 row 40: the soft retention mark (SqliteStudioStore); absent in narrow test stores, then nothing is marked. */
  markRevisionsForRetention?(): Promise<MarkResult>
}

export interface RenderVerifyOptions {
  log: MissionLog
  /** TEST ONLY (§9): the fault seam and bridge stubs of `verifyOutputs`, and B13's "do not add html". Never set in production. */
  seam?: VerifyOptions & { addFormats?: false }
  /** TEST ONLY (row 91): shorter job limits. Production uses RENDER_JOBS_MAX, RENDER_POLL_WAIT_MS, RENDER_JOB_KEEP_MS. */
  jobLimits?: { max?: number; pollWaitMs?: number; keepMs?: number }
  /** TEST ONLY (row 40): the clock of the retention-mark throttle. Production uses Date.now. */
  retentionClock?: () => number
}

/** 1.3.7 row 40 (C4 40a): the shortest time between two retention marks of one wrapper (one per host). */
/** @internal test seam */
export const RETENTION_MARK_MIN_INTERVAL_MS = 600_000

/**
 * 1.3.7 row 40 (C4 40a): the throttled soft mark after a verified render. Returns the reply line, or null when the store
 * has no mark, the last attempt is younger than RETENTION_MARK_MIN_INTERVAL_MS, or the mark failed (logged, never thrown).
 * The throttle counts attempts, so a failing store is not asked again on every render.
 */
/** @internal test seam */
export function retentionMarker(store: Pick<RenderVerifyStore, "markRevisionsForRetention">, log: MissionLog, clock: () => number = Date.now): () => Promise<string | null> {
  let last: number | null = null
  return async () => {
    if (typeof store.markRevisionsForRetention !== "function") return null
    const now = clock()
    if (last !== null && now - last < RETENTION_MARK_MIN_INTERVAL_MS) return null
    last = now
    try {
      const r = await store.markRevisionsForRetention()
      log("info", "studio_render.retention", "superseded revisions marked (soft; nothing deleted)", { newlyMarked: r.newlyMarked, unmarked: r.unmarked, marked: r.marked, kept: r.kept, ruleVersion: r.ruleVersion })
      return `retention: ${r.newlyMarked} revision(s) marked, ${r.unmarked} unmarked; nothing deleted (purge only by an operator, after ${RETENTION_SOFT_WINDOW_DAYS} days)`
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e))
      log("error", "studio_render.retention", "retention mark failed; render result unchanged, nothing marked", { message: err.message, stack_trace: err.stack })
      return null
    }
  }
}

/** 1.3.7 row 91 (C4b): background renders per host, the longest wait of one poll call (inside the 600 s MCP ceiling), and how long an unread finished job is kept. */
/** @internal test seam */
export const RENDER_JOBS_MAX = 4
/** @internal test seam */
export const RENDER_POLL_WAIT_MS = 120_000
/** @internal test seam */
export const RENDER_JOB_KEEP_MS = 1_800_000
/** @internal test seam */
export const RENDER_JOB_ID_PATTERN = "^rj_[0-9a-f]{32}$"
const JOB_ID_RE = new RegExp(RENDER_JOB_ID_PATTERN)

type Sc = Record<string, unknown>
const isRec = (v: unknown): v is Sc => typeof v === "object" && v !== null && !Array.isArray(v)
const strList = (v: unknown): string[] | null => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : null)

/**
 * 1.3.7 row 137 (B9 62a; row 91 appends `wait`, `jobId`): arguments of the wrapper only. Stripped in one place
 * (`stripWrapperOnlyArgs`) before `next`, because the vendored studio_render refuses unknown properties.
 * @internal test seam
 */
export const RENDER_WRAPPER_ONLY_ARGS: readonly string[] = ["mission", "row", "wait", "jobId"]

/** The wrapper's schema: the vendored one plus the wrapper-only properties, bare (no description: tools/list bytes). */
function wrapperInputSchema(vendored: Record<string, unknown>): Record<string, unknown> {
  const s = structuredClone(vendored)
  const props = isRec(s.properties) ? s.properties : {}
  s.properties = {
    ...props,
    mission: { type: "string", pattern: MISSION_ID_PATTERN },
    row: { type: "string", pattern: WORKING_ROW_PATTERN },
    wait: { type: "boolean", default: true }, // row 91
    jobId: { type: "string", pattern: RENDER_JOB_ID_PATTERN }, // row 91
  }
  return s
}

/** A copy of `args` without the wrapper-only keys (the caller's object is not changed). */
function stripWrapperOnlyArgs(args: Sc): Sc {
  const a: Sc = { ...(args ?? {}) }
  for (const k of RENDER_WRAPPER_ONLY_ARGS) delete a[k]
  return a
}

/** Row 137: the named working mission/row as given (the resolver judges shape and authority), and who calls. */
function workingTarget(args: Sc): ProjectCopyTarget {
  return { ...(args?.mission !== undefined ? { mission: args.mission } : {}), ...(args?.row !== undefined ? { row: args.row } : {}) } as ProjectCopyTarget
}
function callerOf(s: HostToolSession): ProjectCopyCaller {
  return { client: s.agentId, ...(typeof s.callerSession === "string" ? { session: s.callerSession } : {}), ...(typeof s.callerParent === "string" ? { parent: s.callerParent } : {}) }
}

/** §6.1 before `next`: add html / svg when the measured source is missing from an explicit list. */
export function addMeasuredSources(args: Sc): { args: Sc; formatsAdded: Array<"html" | "svg"> } {
  const a: Sc = structuredClone(args ?? {})
  const formatsAdded: Array<"html" | "svg"> = []
  const formats = strList(a.formats)
  if (formats && formats.length < 3 && (formats.includes("pdf") || formats.includes("docx")) && !formats.includes("html")) {
    a.formats = [...formats, "html"]
    formatsAdded.push("html")
  }
  const figures = strList(a.figures)
  if (figures && figures.length < 2 && figures.includes("png") && !figures.includes("svg")) {
    a.figures = [...figures, "svg"]
    formatsAdded.push("svg")
  }
  return { args: a, formatsAdded }
}

/** Counts the store cross-checks (row 149 R149-1): FAIL and UNKNOWN statuses of the output's checks. */
function counts(v: VerifiedOutput): { failCount: number; unknownCount: number } {
  return { failCount: v.checks.filter((c) => c.status === "FAIL").length, unknownCount: v.checks.filter((c) => c.status === "UNKNOWN").length }
}

/** The stored record's report: the output plus the report header fields (§5). */
function recordReport(r: OutputVerificationReport, v: VerifiedOutput): Record<string, unknown> {
  return { $schema: r.$schema, checksVersion: r.checksVersion, documentId: r.documentId, revisionNo: r.revisionNo, renderJobId: r.renderJobId, scope: r.scope, draft: r.draft, layout: r.layout, ...v }
}

/**
 * Safe-token text lines of §6.2. `formatsAdded` defaults to the report's own list (1.2.7 row 35, N-4: the unit
 * case passes it explicitly).
 */
export function verificationLines(
  r: OutputVerificationReport,
  pageImages: { made: number; reason: string | null; note?: string | null },
  formatsAdded: ReadonlyArray<string> = Array.isArray(r.formatsAdded) ? r.formatsAdded : [],
): string[] {
  const ok = r.outputs.filter((v) => v.state === "verified").length
  const tok = (s: string) => (SAFE.test(s) ? s : "?")
  // 1.2.6 row 77 (M-07, N-039/N-040): the page verdict is labelled RENDER_VERIFIED(U24) / RENDER_UNVERIFIED(U24), never a
  // bare VERIFIED, so it is not read as the file-level FILE_VERIFIED(sha256) check of studio_file_verify.
  const lines = [`verification: ${r.overall === "verified" ? "RENDER_VERIFIED(U24)" : "RENDER_UNVERIFIED(U24)"} (${ok}/${r.outputs.length} outputs verified)`]
  // 1.2.7 row 35 (N-4, C3, N7-064): an html/svg the wrapper added is kept (measured source, layout witness) and said.
  for (const f of ["html", "svg"] as const) if (formatsAdded.includes(f)) lines.push(`  formats added: ${f} ${FORMATS_ADDED_WHY}`)
  // 1.2.7 row 35 (M-03/M-08, N7-065): the full sha256 of the output closes each output line (only a well-formed one).
  const sha = (v: VerifiedOutput) => (typeof v.sha256 === "string" && SHA256.test(v.sha256) ? ` sha256=${v.sha256}` : "")
  // 1.2.6 row 30 (T-13, N-032): OVERLAP_CLIP coverage on its own line under the output line ("diukur m/n halaman"),
  // so the summary lines keep their shape; the UNKNOWN reason (MEASURE_TRUNCATED) stays in unknown= unchanged.
  const coverageLine = (v: VerifiedOutput) => {
    const c = v.checks.find((x) => x.id === "OVERLAP_CLIP")
    const text = c ? overlapCoverageText(c) : null
    return text ? `    OVERLAP_CLIP ${c!.status}${c!.status === "UNKNOWN" ? `:${c!.reason ?? "?"}` : ""} ${text}` : null
  }
  for (const v of r.outputs) {
    if (v.state === "verified") {
      lines.push(`  ${v.format} ${tok(v.outputId)} RENDER_VERIFIED(U24)${sha(v)}`)
    } else {
      const fail = v.checks.filter((c) => c.status === "FAIL").map((c) => c.id)
      const unknown = v.checks.filter((c) => c.status === "UNKNOWN").map((c) => `${c.id}:${c.reason ?? "?"}`)
      lines.push(`  ${v.format} ${tok(v.outputId)} RENDER_UNVERIFIED(U24) fail=${fail.join(",") || "-"} unknown=${unknown.join(",") || "-"}${sha(v)}`)
    }
    const cov = coverageLine(v)
    if (cov) lines.push(cov)
  }
  lines.push(failPerCodeLine(r))
  if (r.scope === "DOCUMENT" && !r.layoutWitness) lines.push("  layout witness: none (a verified PDF or HTML of this revision is needed)")
  const pngs = [...new Set(r.outputs.flatMap((v) => v.pages.map((p) => p.png)).filter((p): p is string => typeof p === "string"))]
  if (pngs.length > 0) {
    lines.push(`  pages: ${pngs.join(" ")}`)
    lines.push(PAGE_WITNESS_LINE) // 1.2.7 row 35 (N-5, N7-140)
    // Row 151c (DEFECT-157-1): a listed page without an image, or approximate images, is said, never silent.
    if (pageImages.note && /^[A-Za-z0-9 _.,:;()@'-]{1,400}$/.test(pageImages.note)) lines.push(`  pages note: ${pageImages.note}`)
  } else if (r.outputs.some((v) => v.format === "HTML" || v.format === "PDF")) {
    const why = pageImages.reason && /^[A-Za-z0-9 _.,:()-]{1,120}$/.test(pageImages.reason) ? pageImages.reason : "not made"
    lines.push(`  pages: none imaged (${why}); open the PDF or HTML output and look at every page`)
  }
  // Row 206 (1.2.3, AC-2): the checks of every unverified output, in the text (short MCP clients never see
  // structuredContent). One fenced block; document-derived parts stay inside it (MCP-D4).
  const block = clientFindingsBlock(
    r.outputs.filter((v) => v.state !== "verified").map((v) => ({ format: v.format, outputId: SAFE.test(v.outputId) ? v.outputId : null, ...clientEntries(v.checks) })),
    { documentId: SAFE.test(r.documentId) ? r.documentId : "" },
  )
  if (block) lines.push("  checks (per unverified output: check, verdict, page, address, measured, expected, rule, message):", block)
  if (r.overall !== "verified") lines.push("  next: fix the source at the page/address of each check above, look at the pages, render again (DATUM skill §15); full report: structuredContent.verification")
  return lines
}

/** The `studio_render` wrapper (§6.1). Production: `renderVerifyWrapper(store, { log })` only. */
export function renderVerifyWrapper(store: RenderVerifyStore, opts: RenderVerifyOptions): HostToolExtension & { readonly faultSeam: boolean } {
  const def = TOOLS.find((t) => t.name === RENDER_VERIFY_TOOL)
  if (!def) throw new Error("vendored MCP tool studio_render is missing")
  const seam = opts.seam
  const log = opts.log
  const jobs = renderJobTable(log, opts.jobLimits)
  const markRetention = retentionMarker(store, log, opts.retentionClock) // row 40
  /** The sync studio_render path (1.3.6 body, unchanged; row 91 names it so a job can run it in the background). */
  const renderAndVerify = async (args: Record<string, unknown>, session: HostToolSession, next: HostToolNext): Promise<CallToolResult> => {
      // Row 137: the wrapper-only arguments are read here and never reach the vendored tool.
      const target = workingTarget(args)
      const vendorArgs = stripWrapperOnlyArgs(args)
      const pre = seam?.addFormats === false ? { args: structuredClone(vendorArgs), formatsAdded: [] as Array<"html" | "svg"> } : addMeasuredSources(vendorArgs)
      const out = await next(pre.args)
      const sc = out.structuredContent as Sc | undefined
      const listed = isRec(sc) && Array.isArray(sc.outputs) ? sc.outputs.filter(isRec) : []
      if (out.isError === true || !isRec(sc) || listed.length === 0) return out
      const documentId = typeof args?.documentId === "string" ? args.documentId : ""
      const scope = (String(args?.scope ?? "document").toUpperCase() as OutputVerificationReport["scope"])
      const verifiedBy = `studio_render/${SAFE.test(session.agentId) ? session.agentId : "agent"}`
      const ids = listed.map((o) => o.id).filter((x): x is string => typeof x === "string")

      let report: OutputVerificationReport | null = null
      let pageImages = { made: 0, reason: null as string | null }
      let files: VerifyOutputFile[] = []
      let recorded = false
      let snapshot: unknown = null
      let base: { revisionNo: number; renderJobId: string | null; draft: boolean } = { revisionNo: 0, renderJobId: null, draft: scope !== "DOCUMENT" }
      try {
        const rows = (await Promise.all(ids.map((id) => store.getOutput(id)))).filter((r): r is NonNullable<typeof r> => r !== null)
        files = await Promise.all(
          rows
            .filter((r) => isVerifyFormat(r.format))
            .map(async (r) => ({
              id: r.id,
              format: r.format as VerifyFormat,
              role: r.role === "FIGURE" ? ("FIGURE" as const) : ("PRIMARY" as const),
              figureLabel: r.figure_label,
              sha256: r.sha256,
              lintVerdict: r.lint_verdict ?? null,
              bytes: await store.readOutputVerified(r.id).catch(() => null),
              absPath: path.join(store.rootDir, r.rel_path),
            })),
        )
        const revisionId = rows.find((r) => r.revision_id)?.revision_id ?? null
        const revisionNo = revisionId
          ? await store.transaction(async (tx) => tx.get<{ revision_no: number }>("SELECT revision_no FROM revision WHERE id = ?", [revisionId])?.revision_no ?? 0)
          : 0
        base = { revisionNo, renderJobId: rows.find((r) => r.render_job_id)?.render_job_id ?? null, draft: rows.some((r) => r.draft === 1) || scope !== "DOCUMENT" }
        const rev = revisionNo > 0 ? await store.getRevision(documentId, revisionNo) : null
        snapshot = rev?.revision.snapshot ?? null
        const doc = await store.getDocument(documentId)
        const tv = rev ? await store.getTemplateVersion(rev.template.slug, rev.template.version_no) : null
        const params = tv && isRec(tv.resolved_params) ? tv.resolved_params : undefined
        const limits = renderLintLimitsFor({ warn: (m: string) => log("warn", "studio_render.verify", m, { documentId }) }, params as never)
        let priorLayoutWitness = false
        if (scope === "DOCUMENT" && revisionNo > 0) {
          const set = await store.revisionVerification(documentId, revisionNo).catch(() => null)
          priorLayoutWitness = !!set?.outputs.some((o) => o.role === "PRIMARY" && (o.format === "PDF" || o.format === "HTML") && o.state === "verified" && !ids.includes((o as { outputId?: string }).outputId ?? ""))
        }
        const res = await verifyOutputs(
          {
            documentId,
            revisionNo,
            renderJobId: base.renderJobId,
            scope,
            draft: base.draft,
            formatsAdded: pre.formatsAdded,
            tier: doc?.document.tier ?? null,
            lintReport: rev?.revision.lint_report ?? null,
            completeness: rev?.revision.completeness ?? null,
            completenessReport: rev?.revision.completeness_report ?? null,
            snapshot: rev?.revision.snapshot ?? null,
            limits,
            outputs: files,
            storeRoot: store.rootDir,
            priorLayoutWitness,
          },
          seam ?? {},
        )
        report = res.report
        pageImages = res.pageImages
        await writeRecords(store, report, verifiedBy)
        recorded = true
      } catch (e) {
        const err = e instanceof Error ? e : new Error(String(e))
        log("error", "studio_render.verify", "output verification failed; outputs recorded unverified (VERIFY_INTERNAL)", { documentId, outputs: ids, message: err.message, stack_trace: err.stack })
        report = internalReport(documentId, base, scope, pre.formatsAdded, files.length > 0 ? files : listedFiles(listed))
        try {
          await writeRecords(store, report, verifiedBy)
        } catch (e2) {
          const err2 = e2 instanceof Error ? e2 : new Error(String(e2))
          log("error", "studio_render.verify", "unverified records could not be stored", { documentId, outputs: ids, message: err2.message, stack_trace: err2.stack })
        }
      }
      log("info", "studio_render.verify", `verification ${report.overall}`, {
        documentId,
        renderJobId: report.renderJobId,
        outputs: report.outputs.map((v) => ({ id: v.outputId, format: v.format, state: v.state })),
        bridgeJobs: report.bridgeJobs,
        ms: report.ms,
      })
      // 1.3.3 row 68 (MC-8): the project copy. Only a whole-document render that is not a draft, whose every output
      // verified and whose records were stored; the destination comes from the store, never from `args`.
      const projectCopy: ProjectCopyReply =
        scope !== "DOCUMENT" || base.draft
          ? projectCopySkipped("draft", "only a whole-document render that is not a draft is copied to the project")
          : !recorded || report.overall !== "verified"
            ? projectCopySkipped("not-verified", "only a verified render is copied to the project")
            : await projectCopyAfterRender(store, { documentId, revisionNo: base.revisionNo, outputs: files }, log, session.fileRoot, target, callerOf(session)) // row 147 (M1); row 137 working mission
      // 1.3.7 row 40 (C4 40a): soft retention mark, after the copy, only for a verified whole-document non-draft render.
      const retention = scope === "DOCUMENT" && !base.draft && recorded && report.overall === "verified" ? await markRetention() : null
      // 1.3.3 row 114 (ST-8): only when the request asked for figure files; otherwise the reply is as before.
      const figures = (strList(args?.figures) ?? []).length > 0 ? figureFiles(files.length > 0 ? files : listedFiles(listed), snapshot) : null
      // 1.3.7 row 43b (C36, OQ-2/U7): PAGE_NEAR_EMPTY of the printed PDF, one REPORT block only when a notice exists.
      // 1.3.8 row 77c (H138-07): the PAGE_REFLOWED notices the render logged (render_job.engine) join the same block.
      const pageFill = pageFillLines(files, snapshot, log, documentId, await reflowedOf(store, base.renderJobId, log, documentId))
      const untrusted = Array.isArray(sc.untrustedFields) ? [...(sc.untrustedFields as string[])] : []
      untrusted.push("verification.outputs[].checks[].findings")
      if (figures) untrusted.push("figures[].label")
      return {
        ...out,
        content: [
          ...(out.content ?? []),
          { type: "text", text: verificationLines(report, pageImages).join("\n") },
          { type: "text", text: projectCopyLines(projectCopy).join("\n") },
          ...(figures ? [{ type: "text" as const, text: figureLines(figures).join("\n") }] : []),
          ...(retention ? [{ type: "text" as const, text: retention }] : []),
          ...(pageFill ? [{ type: "text" as const, text: pageFill.join("\n") }] : []),
        ],
        structuredContent: {
          ...sc,
          verification: neutralizeDeep(report),
          projectCopy: neutralizeDeep(projectCopy),
          ...(figures ? { figures: neutralizeDeep(figures.items), ...(figures.truncated > 0 ? { figuresTruncated: figures.truncated } : {}) } : {}),
          untrustedFields: untrusted,
        },
      }
  }
  return {
    name: RENDER_VERIFY_TOOL,
    title: def.annotations && typeof def.annotations.title === "string" ? def.annotations.title : RENDER_VERIFY_TOOL,
    description: `${def.description} ${RENDER_VERIFY_DESCRIPTION_SUFFIX}`,
    inputSchema: wrapperInputSchema(def.inputSchema as Record<string, unknown>), // row 137: + mission, row; row 91: + wait, jobId
    ...(def.annotations ? { annotations: def.annotations as unknown as Record<string, unknown> } : {}),
    toolsets: def.toolsets,
    wraps: true,
    faultSeam: seam?.fault !== undefined,
    async call(args: Record<string, unknown>, session: HostToolSession, next?: HostToolNext): Promise<CallToolResult> {
      if (!next) throw new Error("studio_render: wrapper called without the vendored tool")
      // Row 91 (C4b): a poll never renders; `wait: false` starts a job; otherwise the sync path, reply unchanged.
      if (args?.jobId !== undefined) return jobs.poll(args.jobId, session)
      if (args?.wait === false) return jobs.start(typeof args.documentId === "string" ? args.documentId : "", session, () => renderAndVerify(args, session, next))
      return renderAndVerify(args, session, next)
    },
  }
}

interface RenderJob {
  documentId: string
  fileRoot: string
  startedAt: number
  /** Set when the render finished (result or error result); `doneAt` starts the keep time. */
  result: CallToolResult | null
  doneAt: number
  /** Settles (never rejects) when the job is done. */
  settled: Promise<void>
}

/**
 * Row 91 (C4b): the in-memory job table of one wrapper (one per host). Jobs are bound to the file root that started
 * them; every reply that would tell a caller of another file root anything about a job reads as unknown.
 */
function renderJobTable(log: MissionLog, limits: RenderVerifyOptions["jobLimits"] = {}) {
  const max = limits.max ?? RENDER_JOBS_MAX
  const pollWaitMs = limits.pollWaitMs ?? RENDER_POLL_WAIT_MS
  const keepMs = limits.keepMs ?? RENDER_JOB_KEEP_MS
  const jobs = new Map<string, RenderJob>()
  const docTok = (d: string) => (SAFE.test(d) ? d : "?")
  const drop = () => {
    const now = Date.now()
    for (const [id, j] of jobs) if (j.result && now - j.doneAt > keepMs) jobs.delete(id)
  }
  const running = (jobId: string, j: RenderJob, text: string, extra: Sc = {}): CallToolResult => ({
    content: [{ type: "text", text }],
    structuredContent: { jobId, state: "running", documentId: SAFE.test(j.documentId) ? j.documentId : null, ...extra },
  })
  const unknown = (jobId: string | null): CallToolResult => ({
    isError: true,
    content: [{ type: "text", text: `RENDER_JOB_UNKNOWN: job ${jobId ?? "?"} is not known here (unknown, another project, or lost when Studio restarted). Check studio_document_status, then studio_file_verify; do not render again blind.` }],
    structuredContent: { code: "RENDER_JOB_UNKNOWN", jobId },
  })

  return {
    start(documentId: string, session: HostToolSession, run: () => Promise<CallToolResult>): CallToolResult {
      drop()
      const live = [...jobs.entries()].filter(([, j]) => j.result === null)
      // One document renders once at a time (the vendor would refuse RENDER_IN_PROGRESS); only within the same file root.
      const same = live.find(([, j]) => j.documentId === documentId && j.fileRoot === session.fileRoot)
      if (same) return running(same[0], same[1], `render ${docTok(documentId)} is already rendering as job ${same[0]}; poll with jobId after about 30 s.`, { pollAfterS: 30 })
      if (live.length >= max)
        return {
          isError: true,
          content: [{ type: "text", text: `RENDER_JOB_LIMIT: ${max} renders are already running on this Studio host. Poll one of yours with jobId, or render later; do not start the same render again.` }],
          structuredContent: { code: "RENDER_JOB_LIMIT", max },
        }
      const jobId = `rj_${randomBytes(16).toString("hex")}`
      const job: RenderJob = { documentId, fileRoot: session.fileRoot, startedAt: Date.now(), result: null, doneAt: 0, settled: Promise.resolve() }
      job.settled = run()
        .catch((e: unknown) => jobErrorResult(e, documentId, log))
        .then((r) => {
          job.result = r
          job.doneAt = Date.now()
          log(r.isError === true ? "warn" : "info", "studio_render.job", `render job finished${r.isError === true ? " with an error" : ""}`, { jobId, documentId: docTok(documentId), ms: job.doneAt - job.startedAt })
        })
      jobs.set(jobId, job)
      log("info", "studio_render.job", "render job started", { jobId, documentId: docTok(documentId) })
      return running(jobId, job, `render ${docTok(documentId)} started as job ${jobId}; poll with studio_render {documentId, jobId} after about 30 s.`, { pollAfterS: 30 })
    },

    async poll(raw: unknown, session: HostToolSession): Promise<CallToolResult> {
      drop()
      const jobId = typeof raw === "string" && JOB_ID_RE.test(raw) ? raw : null
      const job = jobId ? jobs.get(jobId) : undefined
      if (!jobId || !job || job.fileRoot !== session.fileRoot) return unknown(jobId) // SEC 3.14: same reply as an unknown id
      if (!job.result) {
        let timer: ReturnType<typeof setTimeout> | undefined
        await Promise.race([job.settled, new Promise<void>((r) => (timer = setTimeout(r, pollWaitMs)))])
        clearTimeout(timer)
      }
      // A second poll may have read it while this one waited.
      if (jobs.get(jobId) !== job) return unknown(jobId)
      if (!job.result) return running(jobId, job, `render job ${jobId}: still rendering; poll again with jobId.`, { elapsedS: Math.round((Date.now() - job.startedAt) / 1000) })
      jobs.delete(jobId) // read once
      const sc = isRec(job.result.structuredContent) ? job.result.structuredContent : {}
      return { ...job.result, structuredContent: { ...sc, jobId } }
    },
  }
}

/**
 * Row 91: a job whose render threw. The text is what the sync path would have shown: a vendored tool error (with the
 * 540 s timeout hint of tools.ts) or the host's McpError message; anything else is "galat internal" and is logged.
 */
function jobErrorResult(e: unknown, documentId: string, log: MissionLog): CallToolResult {
  const hinted = renderTimeoutHint(e, documentId)
  const known = hinted instanceof McpToolError || hinted instanceof McpError
  const err = e instanceof Error ? e : new Error(String(e))
  log("error", "studio_render.job", "render job failed", { documentId: SAFE.test(documentId) ? documentId : "?", message: err.message, stack_trace: err.stack })
  return { isError: true, content: [{ type: "text", text: known ? (hinted as Error).message : "galat internal" }] }
}

/** ONE transaction: one record per output (§6.1). Throws on any refusal, which rolls all of them back. */
async function writeRecords(store: RenderVerifyStore, report: OutputVerificationReport, verifiedBy: string): Promise<void> {
  await store.transaction(async (tx) => {
    for (const v of report.outputs) {
      await store.putOutputVerification(tx, {
        outputFileId: v.outputId,
        outputSha256: v.sha256,
        renderJobId: report.renderJobId,
        state: v.state,
        checksVersion: report.checksVersion,
        ...counts(v),
        report: recordReport(report, v),
        verifiedBy,
      })
    }
  })
}

/**
 * 1.3.3 row 114 (ST-8): one item of the `figures` reply field. `path` is the ABSOLUTE path of the stored figure file
 * in the Studio store (as row 59's witness PNGs), checked to be a regular file when the reply is made; null when it is
 * not there (never a guessed path). Figure files are NOT copied into the project: the project copy of row 68 holds the
 * document deliverables only (decision of row 114, reported to the controller).
 */
interface RenderFigureFile {
  /** Printed figure number ("Gambar 1.2"), or the block id/address the engine keyed the file by. Document text: untrusted. */
  label: string | null
  /** The figure block's id in the revision snapshot; null when the snapshot does not name it. */
  blockId: string | null
  format: "SVG" | "PNG"
  outputId: string
  path: string | null
  sha256: string
}

/** Items in the reply at most; the rest are counted in `figuresTruncated` (the files stay in the store). */
/** @internal test seam */
export const RENDER_FIGURES_MAX = 200

/** The `figures` reply: one item per FIGURE file of the render, in output (document) order. */
/** @internal test seam */
export function figureFiles(files: ReadonlyArray<VerifyOutputFile>, snapshot: unknown): { items: RenderFigureFile[]; truncated: number } {
  const all = files.filter((f) => f.role === "FIGURE" && (f.format === "SVG" || f.format === "PNG"))
  // The reply must never fail on these lookups: an unreadable snapshot gives null block ids, an unreadable path null.
  const expected = (() => {
    try {
      return snapshot ? fidelityExpectationFromSnapshot(snapshot) : null
    } catch {
      return null
    }
  })()
  const items = all.slice(0, RENDER_FIGURES_MAX).map((f) => ({
    label: f.figureLabel,
    blockId: expected ? (figureBlockFor(expected, f.figureLabel)?.blockId ?? null) : null,
    format: f.format as "SVG" | "PNG",
    outputId: f.id,
    path: f.absPath && isRegularFile(f.absPath) ? f.absPath : null,
    sha256: f.sha256,
  }))
  return { items, truncated: all.length - items.length }
}

function isRegularFile(p: string): boolean {
  try {
    return statSync(p, { throwIfNoEntry: false })?.isFile() === true
  } catch {
    return false
  }
}

/** Reply text of `figures` (safe tokens only, MCP-D4): a label shows only when it is a safe token. */
/** @internal test seam */
export function figureLines(r: { items: RenderFigureFile[]; truncated: number }): string[] {
  const tok = (s: string | null) => (s && SAFE.test(s) ? s : "?")
  // A printed label has a space ("Gambar 1.2"); quoted, letters, digits and . _ : - only.
  const label = (s: string | null) => (s && /^[A-Za-z0-9][A-Za-z0-9 _.:-]{0,79}$/.test(s) ? `"${s}"` : "?")
  return [
    `figures: ${r.items.length} files (absolute paths in the Studio store; open them read-only, copy before you change one)`,
    ...r.items.map((f) => `  ${f.format} ${label(f.label)} block=${tok(f.blockId)} ${f.path && SAFE_PATH_LONG.test(f.path) ? f.path : f.path ? "path=structuredContent.figures" : "path=none (file not in the store)"} sha256=${SHA256.test(f.sha256) ? f.sha256 : "?"}`),
    ...(r.truncated > 0 ? [`  ${r.truncated} more figure files not listed (reply cap ${RENDER_FIGURES_MAX}); render one chapter to list them`] : []),
  ]
}

/** A printed figure label shown in a reply line ("Gambar 5.1"); anything else prints as "?" (document text, MCP-D4). */
const PAGE_FILL_LABEL = /^[A-Za-z0-9][A-Za-z0-9 _.:-]{0,79}$/

/**
 * 1.3.7 row 43b (controller decision C36, owner consent OQ-2 / U7): the PAGE_NEAR_EMPTY notices of this render, read
 * from the stored PDF and the same job's HTML (V/services/render/pdf-page-fill.ts `pdfPageFills`, row 43
 * `pageNearEmptyNotices`). A REPORT: the lines are added to the reply, the verification state, the records and
 * `isError` are not touched, nothing is refused or moved (reflow is 1.3.8). Null (no line, reply as before) when the
 * render has no PDF + HTML pair, when no page is nearly empty, when the PDF cannot be measured (logged at info) or
 * when the check fails (logged at error with the stack). Labels and addresses print only as safe tokens.
 */
/** @internal test seam */
export function pageFillLines(files: ReadonlyArray<VerifyOutputFile>, snapshot: unknown, log: MissionLog, documentId: string, reflowed: ReadonlyArray<ReflowedNote> = []): string[] | null {
  const near = nearEmptyLines(files, snapshot, log, documentId, reflowed.length > 0)
  // 1.3.8 row 77c: one line per figure the render moved (kept reflow); none when nothing moved, so the block is as before.
  const moved = reflowed.length === 0 ? [] : [
    `page fill: ${reflowed.length} figure(s) moved forward to fill a nearly empty page (PAGE_REFLOWED notice; only the rendered files changed, the Studio document did not)`,
    ...reflowed.map((n) => `  PAGE_REFLOWED${n.address && SAFE.test(n.address) ? ` address=${n.address}` : ""}: ${REFLOWED_TEXT.test(n.message) ? n.message : "figure moved (text withheld: not a safe token; see the render log)"}`),
  ]
  const lines = [...(near ?? []), ...moved]
  return lines.length > 0 ? lines : null
}

/** One PAGE_REFLOWED entry of the render log: its prose (already in the document language) and the figure address. */
type ReflowedNote = { message: string; address?: string }

/** Reflow prose prints only in this character set (figure labels are document text, MCP-D4); anything else is withheld. */
const REFLOWED_TEXT = /^[\p{L}\p{N} .,:;%()/-]{1,400}$/u

/**
 * 1.3.8 row 77c (H138-07): the PAGE_REFLOWED entries render.ts wrote to the job log (row 77b `logPageReflowed`), read
 * from `render_job.engine.log` of this render. Empty when the job is unknown, nothing moved or the read fails (logged).
 */
async function reflowedOf(store: RenderVerifyStore, renderJobId: string | null, log: MissionLog, documentId: string): Promise<ReflowedNote[]> {
  if (!renderJobId) return []
  try {
    const row = await store.transaction(async (tx) => tx.get<{ engine: string | null }>("SELECT engine FROM render_job WHERE id = ?", [renderJobId]))
    const engine: unknown = row?.engine ? JSON.parse(row.engine) : null
    const entries = isRec(engine) && Array.isArray(engine.log) ? engine.log.filter(isRec) : []
    return entries
      .filter((e) => e.code === "PAGE_REFLOWED" && typeof e.message === "string")
      .map((e) => ({ message: (e.message as string).replace(/^engine\/docx\/figures: /, ""), ...(typeof e.address === "string" ? { address: e.address } : {}) }))
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e))
    log("error", "studio_render.page_fill", "PAGE_REFLOWED notices could not be read; none reported", { documentId, renderJobId, message: err.message, stack_trace: err.stack })
    return []
  }
}

function nearEmptyLines(files: ReadonlyArray<VerifyOutputFile>, snapshot: unknown, log: MissionLog, documentId: string, moved: boolean): string[] | null {
  const pdf = files.find((f) => f.role === "PRIMARY" && f.format === "PDF" && f.bytes && f.bytes.byteLength > 0)
  const html = files.find((f) => f.role === "PRIMARY" && f.format === "HTML" && f.bytes && f.bytes.byteLength > 0)
  if (!pdf?.bytes || !html?.bytes) return null
  try {
    const fills = pdfPageFills(pdf.bytes, Buffer.from(html.bytes.buffer, html.bytes.byteOffset, html.bytes.byteLength).toString("utf8"))
    if (fills === null) {
      log("info", "studio_render.page_fill", "page fill not measured (PAGE_FILL_UNMEASURED); PAGE_NEAR_EMPTY not checked", { documentId, outputId: pdf.id })
      return null
    }
    const meta = isRec(snapshot) && isRec(snapshot.doc) && isRec(snapshot.doc.meta) ? (snapshot.doc.meta as { language?: "ID" | "EN" }) : undefined
    const shown = fills.map((f) => (f.nextFigure ? { ...f, nextFigure: { label: PAGE_FILL_LABEL.test(f.nextFigure.label) ? f.nextFigure.label : "?", address: f.nextFigure.address } } : f))
    const notices = pageNearEmptyNotices(shown, wrapperLangOf(meta))
    if (notices.length === 0) return null
    log("warn", "studio_render.page_fill", `PAGE_NEAR_EMPTY on ${notices.length} page(s)`, { documentId, outputId: pdf.id, pages: notices.map((n) => n.page) })
    return [
      `page fill: ${notices.length} page(s) nearly empty before a figure (PAGE_NEAR_EMPTY notice; nothing refused, ${moved ? "these pages not moved" : "nothing moved"})`,
      ...notices.map((n) => `  PAGE_NEAR_EMPTY page ${n.page}${n.address && SAFE.test(n.address) ? ` address=${n.address}` : ""}: ${n.message}`),
    ]
  } catch (e) {
    const err = e instanceof Error ? e : new Error(String(e))
    log("error", "studio_render.page_fill", "page fill check failed; no PAGE_NEAR_EMPTY reported", { documentId, outputId: pdf.id, message: err.message, stack_trace: err.stack })
    return null
  }
}

function listedFiles(listed: Sc[]): VerifyOutputFile[] {
  return listed
    .filter((o) => typeof o.id === "string" && isVerifyFormat(o.format) && typeof o.sha256 === "string")
    .map((o) => ({ id: o.id as string, format: o.format as VerifyFormat, role: o.role === "FIGURE" ? "FIGURE" : "PRIMARY", figureLabel: null, sha256: o.sha256 as string, lintVerdict: null, bytes: null, absPath: null }))
}

function internalReport(
  documentId: string,
  base: { revisionNo: number; renderJobId: string | null; draft: boolean },
  scope: OutputVerificationReport["scope"],
  formatsAdded: OutputVerificationReport["formatsAdded"],
  files: VerifyOutputFile[],
): OutputVerificationReport {
  const outputs = files.map((f) => allUnknownOutput(f, "VERIFY_INTERNAL"))
  return {
    $schema: "studio.output-verification/v1",
    checksVersion: 1,
    documentId,
    revisionNo: base.revisionNo,
    renderJobId: base.renderJobId,
    scope,
    draft: base.draft,
    layout: "none",
    formatsAdded,
    layoutWitness: false,
    overall: outputs.length > 0 && outputs.every((v) => outputState(v.checks) === "verified") ? "verified" : "unverified",
    outputs,
    bridgeJobs: 0,
    ms: 0,
  }
}
