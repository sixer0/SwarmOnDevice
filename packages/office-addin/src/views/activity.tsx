// Activity log of one turn (1.3.5 row 45a; register §2.5, §8.3, §9 K03-K17, K27-K28; spec §5.3
// AC-UI-1, AC-UI-2, AC-UI-5, AC-TRK-3, AC-VER-4, AC-XV-8, AC-XF-6, AC-RT-3, AC-F1325-2, AC-REP-2;
// SEC-6 c, SEC-20, SEC-45).
//
// PROPS CONTRACT (row 45 mounts this under each assistant turn; RK-18):
//
//   <ActivityLog entries={...} onSelect={...} onRevert={...} />
//
//   entries   readonly RunnerActivity[] (actions/runner.ts `onActivity`), in arrival order, for
//             THIS turn only. Pass them as they come: a `result` and a later `appliedAfterStop`
//             of the same requestID are merged into one line here (K13 replaces the write verb).
//             Nothing in the log comes from model text (SEC-6 c): only the pane's own requests
//             and results. An empty list renders nothing (no label).
//   onSelect  optional (target: ActivityTarget) => unknown. Called when a line is clicked
//             (AC-UI-2). `officeSelect` below is the Office.js implementation; a harness passes
//             a recorder. Without it the lines are plain text.
//   onRevert  optional (snapshotID: string) => Promise<RevertOutcome>. Wire it to
//             `excelActions.revert(snapshotID, runner.snapshots)` (actions/excel.ts). The K15
//             button shows only on an Excel write whose result carries `snapshotID`. The outcome
//             line (K16 / K17 / K12) is kept in this component's own state, so keep the component
//             mounted for the life of the turn (a remount forgets the outcome, not the snapshot).
//
// Rendering is text only (SEC-45, AC-UI-7): every string, including locations and error codes,
// is a JSX text child; no HTML sink, no links, no images.
import { createSignal, For, Show } from "solid-js"
import { requestTarget, type ActionOutcome, type RunnerActivity } from "../actions/runner"
import { OFFICE_WRITE_ACTION_IDS, type OfficeActionResult } from "../constants"
import type { OfficeActionRequest } from "../state/stream"
import { useI18n, type Translate } from "../i18n"

/** Where a click on an activity line goes (AC-UI-2). views/controller.ts and views/thread.tsx read it. */
export type ActivityTarget =
  | { host: "Word"; paragraph: number }
  | { host: "Excel"; sheet: string; address: string }

/** What `onRevert` resolves to: the revert executor's outcome (`ok`, `code`). views/controller.ts and views/thread.tsx read it. */
export type RevertOutcome = Pick<ActionOutcome, "ok" | "code">

/** @internal test seam (row 45 mounts the component with it) */
export type ActivityProps = {
  entries: readonly RunnerActivity[]
  onSelect?: (target: ActivityTarget) => unknown
  onRevert?: (snapshotID: string) => Promise<RevertOutcome>
}

type LineKind = "read" | "wordEdited" | "excelWritten" | "formulaSet" | "refused" | "appliedAfterStop" | "cancelled"

/** One rendered line. @internal test seam */
export type ActivityLine = {
  requestID: string
  kind: LineKind
  /** the location: `result.location`, else `requestTarget` (AC-REP-2: same string as the result) */
  target: string
  /** main text: K04-K07, K12, K13 or K14 */
  text: string
  /** short qualifiers after the main text: K08, K10/K11, K27, K28 */
  details: string[]
  /** a separate warning line: K09 */
  warning?: string
  select?: ActivityTarget
  /** Excel writes that took a snapshot: the K15 button */
  snapshotID?: string
}

// Register §9 mapping for K12 `{{reason}}` (AC-UI-5).
const REASONS = {
  OFFICE_FORMULA_REFUSED: "office.reason.formulaRefused",
  OFFICE_WOULD_OVERWRITE_FORMULA: "office.reason.wouldOverwriteFormula",
  OFFICE_ANCHOR_NOT_FOUND: "office.reason.anchorNotFound",
  OFFICE_ANCHOR_AMBIGUOUS: "office.reason.anchorAmbiguous",
  OFFICE_TRACKING_UNAVAILABLE: "office.reason.trackingUnavailable",
  OFFICE_DOCUMENT_READ_ONLY: "office.reason.readOnly",
} as const

/**
 * K12 `{{reason}}` for a result code: K20-K25 for the six mapped codes, else K26 with the code.
 * @internal test seam (row 45 may reuse it for the read-only banner reason)
 */
export function refusalReason(code: string | undefined, t: Translate) {
  const key = code !== undefined && Object.hasOwn(REASONS, code) ? REASONS[code as keyof typeof REASONS] : undefined
  return key ? t(key) : t("office.reason.other", { code: code ?? "OFFICE_API_ERROR" })
}

const WRITE_VERB = {
  office_word_replace: ["wordEdited", "office.activity.wordEdited"],
  office_word_insert_paragraph: ["wordEdited", "office.activity.wordEdited"],
  office_word_delete: ["wordEdited", "office.activity.wordEdited"],
  office_excel_write_values: ["excelWritten", "office.activity.excelWritten"],
  office_excel_set_formula: ["formulaSet", "office.activity.formulaSet"],
} as const

const isWrite = (action: string): action is keyof typeof WRITE_VERB =>
  (OFFICE_WRITE_ACTION_IDS as readonly string[]).includes(action)

const index = (value: unknown) => (Number.isInteger(value) && (value as number) >= 0 ? (value as number) : undefined)

/**
 * The location a click selects. Word: the post-edit paragraph of a write (`data.paragraph`), else
 * the paragraph the args name (`paragraph`, `after + 1`, `from`). Excel: `args.sheet` +
 * `args.address`. The outline has no location.
 * @internal test seam
 */
export function selectTarget(request: Pick<OfficeActionRequest, "action" | "args">, result?: OfficeActionResult) {
  const args = request.args
  if (request.action.startsWith("office_excel_")) {
    if (typeof args.sheet !== "string" || typeof args.address !== "string") return undefined
    return { host: "Excel", sheet: args.sheet, address: args.address } satisfies ActivityTarget
  }
  if (!request.action.startsWith("office_word_")) return undefined
  const data = result?.ok ? result.data : undefined
  const after = index(Number.isInteger(args.after) ? (args.after as number) + 1 : undefined)
  const paragraph = index(data?.paragraph) ?? index(args.paragraph) ?? after ?? index(args.from)
  return paragraph === undefined ? undefined : ({ host: "Word", paragraph } satisfies ActivityTarget)
}

function fromResult(request: OfficeActionRequest, result: OfficeActionResult, t: Translate): ActivityLine {
  // Same rule as the runner's K13 target, so a merged line keeps one location string.
  const target = result.location ?? requestTarget(request)
  const base = { requestID: request.requestID, target, select: selectTarget(request, result), details: [] as string[] }
  if (!result.ok)
    return { ...base, kind: "refused", text: t("office.activity.refused", { reason: refusalReason(result.code, t) }) }
  if (!isWrite(request.action)) return { ...base, kind: "read", text: t("office.activity.read", { target }) }
  const [kind, key] = WRITE_VERB[request.action]
  const data = result.data ?? {}
  const details: string[] = []
  if (result.verified === true) details.push(t("office.activity.verified"))
  const overwritten = Array.isArray(data.overwritten) ? data.overwritten.length : 0
  if (overwritten > 0) details.push(t("office.activity.overwritten", { count: overwritten }))
  if (request.action === "office_excel_set_formula") {
    if (result.spilled === null) details.push(t("office.activity.spillUnknown"))
    else if (Array.isArray(result.spilled) && result.spilled.length > 0)
      details.push(t("office.activity.spilled", { target: result.spilled.join(", ") }))
  }
  return {
    ...base,
    kind,
    text: t(key, { target }),
    details,
    warning: result.verified === false ? t("office.activity.notVerified", { target }) : undefined,
    snapshotID: request.action.startsWith("office_excel_") ? result.snapshotID : undefined,
  }
}

/**
 * Folds the runner activity of one turn into lines, one per request, in first-seen order
 * (AC-UI-1). `appliedAfterStop` turns the write line of the same request into K13 (SEC-20);
 * without an earlier result it makes its own K13 line.
 * @internal test seam
 */
export function activityLines(entries: readonly RunnerActivity[], t: Translate): ActivityLine[] {
  const lines = new Map<string, ActivityLine>()
  for (const entry of entries) {
    const id = entry.request.requestID
    if (entry.type === "result") {
      lines.set(id, fromResult(entry.request, entry.result, t))
      continue
    }
    if (entry.type === "cancelled") {
      lines.set(id, {
        requestID: id,
        kind: "cancelled",
        target: entry.target,
        text: t("office.activity.cancelled", { target: entry.target }),
        details: [],
        select: selectTarget(entry.request),
      })
      continue
    }
    const known = lines.get(id)
    const late = { kind: "appliedAfterStop" as const, text: t("office.activity.appliedAfterStop", { target: entry.target }) }
    lines.set(
      id,
      known
        ? { ...known, ...late }
        : { requestID: id, target: entry.target, details: [], select: selectTarget(entry.request), ...late },
    )
  }
  return [...lines.values()]
}

type RevertState = { state: "running" } | { state: "reverted" } | { state: "stale" } | { state: "failed"; code?: string }

function Line(props: { line: ActivityLine; onSelect?: ActivityProps["onSelect"]; onRevert?: ActivityProps["onRevert"] }) {
  const { t } = useI18n()
  const [revert, setRevert] = createSignal<RevertState>()
  const main = () => (
    <>
      <span data-part="activity-text">{props.line.text}</span>
      <For each={props.line.details}>{(detail) => <span data-part="activity-detail">{` · ${detail}`}</span>}</For>
    </>
  )
  const doRevert = async () => {
    const id = props.line.snapshotID
    if (!id || !props.onRevert || revert()) return
    setRevert({ state: "running" })
    const outcome = await props.onRevert(id).catch((): RevertOutcome => ({ ok: false, code: "OFFICE_API_ERROR" }))
    if (outcome.ok) setRevert({ state: "reverted" })
    else if (outcome.code === "OFFICE_REVERT_STALE") setRevert({ state: "stale" })
    else setRevert({ state: "failed", code: outcome.code })
  }
  const outcome = () => {
    const state = revert()
    if (state?.state === "reverted") return t("office.activity.reverted", { target: props.line.target })
    if (state?.state === "stale") return t("office.activity.revertStale")
    if (state?.state === "failed") return t("office.activity.refused", { reason: refusalReason(state.code, t) })
    return undefined
  }
  return (
    <li class="act-line" data-part="activity-line" data-kind={props.line.kind} data-request={props.line.requestID}>
      <Show when={props.line.kind === "refused"}>
        <span data-part="activity-target">{`${props.line.target} · `}</span>
      </Show>
      <Show when={props.onSelect && props.line.select} fallback={main()}>
        <button
          type="button"
          class="act-select"
          data-part="activity-select"
          title={props.line.target}
          onClick={() => {
            const target = props.line.select
            if (target) void Promise.resolve(props.onSelect?.(target)).catch(() => undefined)
          }}
        >
          {main()}
        </button>
      </Show>
      <Show when={props.line.warning}>
        {(warning) => (
          <div class="rtag bad" role="status" data-part="activity-warning">
            {warning()}
          </div>
        )}
      </Show>
      <Show when={props.line.snapshotID && props.onRevert && (!revert() || revert()?.state === "running")}>
        <div class="acts">
          <button
            type="button"
            class="btn sm neutral"
            data-control="activity-revert"
            aria-disabled={revert()?.state === "running" ? "true" : "false"}
            onClick={() => void doRevert()}
          >
            {t("office.activity.revert")}
          </button>
        </div>
      </Show>
      <Show when={outcome()}>
        {(text) => (
          <div class={revert()?.state === "reverted" ? "rtag" : "rtag bad"} role="status" data-part="activity-revert-outcome">
            {text()}
          </div>
        )}
      </Show>
    </li>
  )
}

/** The K03 activity log of one turn (views/thread.tsx mounts it). */
export function ActivityLog(props: ActivityProps) {
  const { t } = useI18n()
  const lines = () => activityLines(props.entries, t)
  return (
    <Show when={lines().length > 0}>
      <section class="act" data-part="activity" aria-label={t("office.activity.label")}>
        <div class="act-label" data-part="activity-label">
          {t("office.activity.label")}
        </div>
        <ul class="act-list">
          <For each={lines()}>{(line) => <Line line={line} onSelect={props.onSelect} onRevert={props.onRevert} />}</For>
        </ul>
      </section>
    </Show>
  )
}

/**
 * Office.js `onSelect` (AC-UI-2): Word selects paragraph `paragraph` of `body.paragraphs`; Excel
 * runs `range.select()` on the named sheet (as FR-18 does for the user path). Resolves false when
 * the location no longer exists or Office refuses; never throws (a failed select changes nothing).
 * Residual (row 38 open item): after a tracked whole-paragraph delete, `body.paragraphs` may still
 * list the deleted paragraph, so the index can be one off until the change is accepted.
 * views/controller.ts passes it as the default `select`.
 */
export async function officeSelect(target: ActivityTarget): Promise<boolean> {
  try {
    if (target.host === "Excel")
      return await Excel.run(async (context) => {
        const sheet = context.workbook.worksheets.getItemOrNullObject(target.sheet)
        await context.sync()
        if (sheet.isNullObject) return false
        sheet.getRange(target.address).select()
        await context.sync()
        return true
      })
    return await Word.run(async (context) => {
      const paragraphs = context.document.body.paragraphs
      paragraphs.load("items")
      await context.sync()
      const paragraph = paragraphs.items[target.paragraph]
      if (!paragraph) return false
      paragraph.select()
      await context.sync()
      return true
    })
  } catch {
    return false
  }
}
