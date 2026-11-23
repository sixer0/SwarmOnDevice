// 1.3.7 row 112 (B8; masterplan/01_specs_b_sync_revision.md 2.6): the decision card, extracted unchanged from
// MissionCommand so the chat session can show the same card (owner: keep the UI simple, no new panel).
// Both surfaces share one command controller (`createMissionCommand`): an answer on either one locks the request on
// both until the next poll drops it, and goes through the same attested Mission Control answer path plus the same
// synthetic prompt. All mission text is agent-written: rendered as text nodes only (§12).
import { useLanguage } from "@/context/language"
import { createMemo, For, Show } from "solid-js"
import { createStore, reconcile } from "solid-js/store"
import {
  createCommandController,
  decisionOptions,
  emptyCommandState,
  isPlacement,
  isTidy,
  tidyLines,
  type CommandController,
  type MissionCommandState,
  type MissionWriter,
  type Translate,
} from "./mission-command-model"
import type { MissionDecisionVM, MissionVM } from "./mission-model"
import { decisionDocumentIds } from "./mission-deliverables-model"
import { MissionDeliverableLinksFor } from "./mission-deliverables"

/** One controller and its reactive state, shared by every surface that shows a mission's decision card. */
export type SharedMissionCommand = { command: CommandController; state: MissionCommandState }

/**
 * The controller of one session page (spec B2 2.6, two-way close). MissionCommand creates its own when no shared one
 * is passed (the 1.3.6 behaviour); the session page creates one and passes it to the panel and the chat card.
 */
export function createMissionCommand(input: Omit<Parameters<typeof createCommandController>[0], "onState">): SharedMissionCommand {
  const [state, setState] = createStore(emptyCommandState())
  const command = createCommandController({ ...input, onState: (next) => setState(reconcile(next)) })
  return { command, state }
}

/**
 * The card for the chat session: the oldest open request of the first linked mission that has one (list order; the
 * view model carries no request time across missions). Nothing while the side panel already shows its card, so the
 * person never sees two cards. Superseded requests never reach here: buildMission drops them from `decision`.
 */
export function chatDecisionOf(models: ReadonlyArray<MissionVM>, panelShowsCard: boolean) {
  if (panelShowsCard) return undefined
  const model = models.find((item) => item.decision)
  return model?.decision ? { model, decision: model.decision } : undefined
}

export function MissionDecisionCard(props: {
  decision: MissionDecisionVM
  model: MissionVM
  writer: MissionWriter
  shared: SharedMissionCommand
  sessionBusy?: (sessions: string[]) => boolean
  directory?: string
  /** the chat-session variant: no panel height to cap against, so the card caps itself */
  compact?: boolean
}) {
  const language = useLanguage()
  const t = language.t as Translate
  const command = () => props.shared.command
  const state = () => props.shared.state
  const options = createMemo(() => decisionOptions(props.decision, t, language.plural))
  const placement = () => isPlacement(props.decision)
  // 1.2.8 row 46b (01d §5): the tidy list renders in the same card; approve waits like join/new.
  const tidy = () => isTidy(props.decision)
  const lines = createMemo(() => (tidy() ? tidyLines(props.decision, t) : []))
  const waitIdle = () => (placement() || tidy()) && !!props.sessionBusy?.(props.model.sessions ?? [])
  const answerLocked = () => {
    state().busy
    state().answered.length
    return !command().canAnswer(props.model.id, props.decision.id)
  }

  return (
    <section
      data-mission-decision
      data-mission-decision-compact={props.compact ? "" : undefined}
      class="mb-0.5 flex min-w-0 shrink-0 flex-col gap-1.5 overflow-y-auto rounded-[8px] p-2 [box-shadow:inset_0_0_0_1px_var(--v2-border-border-strong)]"
      classList={{ "max-h-full": !props.compact, "max-h-[50vh]": !!props.compact }}
    >
      {/* 1.2.7 U-5 (C6, D-11): the question and its context scroll in a bounded body; the options stay outside it.
          1.2.8 row 51d (L1-R12): the body shrinks no lower than about 3 lines of the question (or its whole
          content when shorter), so many long options cannot squeeze it to 0 px; the card then scrolls. */}
      <div data-mission-decision-body class="flex max-h-[min(40vh,240px)] min-h-0 [min-height:calc-size(fit-content,min(size,4lh))]! shrink flex-col gap-1.5 overflow-y-auto overscroll-contain">
        <div class="flex items-baseline justify-between gap-2">
          <h2 data-mission-question class="min-w-0 [overflow-wrap:anywhere] text-v2-text-text-base [font-weight:500]">
            {placement() ? t("session.mission.placement.title") : tidy() ? t("session.mission.tidy.title") : props.decision.question}
          </h2>
          <span class="shrink-0 text-v2-text-text-faint">{props.decision.id}</span>
        </div>
        <Show when={props.decision.context}>
          {(context) => <p data-mission-context class="min-w-0 [overflow-wrap:anywhere] text-v2-text-text-muted">{context()}</p>}
        </Show>
        {/* 1.3.3 row 73 (MC-8): the revision under review of the documents this request blocks; nothing without a copy. */}
        <For each={decisionDocumentIds(props.model)}>
          {(documentId) => (
            <MissionDeliverableLinksFor mission={props.model} documentId={documentId} directory={props.directory} latestOnly />
          )}
        </For>
        {/* 1.2.8 row 46b: the tidy description (N8-160) and one line per listed mission (N8-161 / N8-162). */}
        <Show when={tidy()}>
          <p data-mission-tidy-description class="text-v2-text-text-muted">{t("session.mission.tidy.description")}</p>
          <ul data-mission-tidy-list class="flex min-w-0 flex-col gap-0.5">
            <For each={lines()}>
              {(line) => (
                <li data-mission-tidy-line data-stays={line.stays ? "" : undefined} class="flex min-w-0 flex-wrap items-center gap-1.5 [overflow-wrap:anywhere] text-v2-text-text-base">
                  {line.text}
                  <Show when={line.kind}>
                    {(kind) => (
                      <span data-mission-group-kind class="rounded-[4px] px-1 text-v2-text-text-muted [font-weight:440]">
                        {kind()}
                      </span>
                    )}
                  </Show>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </div>
      <div data-mission-decision-actions class="flex min-w-0 shrink-0 flex-wrap gap-1.5">
        <For each={options()}>
          {(option) => (
            <button
              type="button"
              data-mission-option={option.id}
              data-recommended={option.tag ? "" : undefined}
              data-mission-moves={option.moves ? "" : undefined}
              disabled={answerLocked() || (option.moves === true && (waitIdle() || !props.writer.place))}
              class="flex min-w-0 flex-[1_1_8rem] flex-col items-stretch gap-0.5 rounded-[6px] bg-v2-overlay-simple-overlay-hover px-2 py-1.5 text-left disabled:opacity-60"
              onClick={() =>
                void (option.moves
                  ? command().place(props.model.id, props.decision, option.id)
                  : command().answer(props.model.id, props.decision, option.id))
              }
            >
              <span class="flex min-w-0 flex-wrap items-center gap-1.5 [overflow-wrap:anywhere] text-v2-text-text-base [font-weight:500]">
                {option.label}
                <Show when={option.kind}>
                  {(kind) => (
                    <span data-mission-group-kind class="rounded-[4px] px-1 text-v2-text-text-muted [font-weight:440]">
                      {kind()}
                    </span>
                  )}
                </Show>
                <Show when={option.tag}>
                  {(tag) => (
                    <span data-mission-recommended class="rounded-[4px] px-1 text-v2-state-fg-success [font-weight:440]">
                      {tag()}
                    </span>
                  )}
                </Show>
              </span>
              <Show when={option.consequence}>
                <span data-mission-consequence class="min-w-0 [overflow-wrap:anywhere] text-v2-text-text-muted">{option.consequence}</span>
              </Show>
            </button>
          )}
        </For>
      </div>
      {/* 1.2.8 row 46 (01d §4): the placement note (N8-155) and, while a linked session works, the wait hint (N8-453). */}
      <Show when={placement()}>
        <p data-mission-placement-note class="text-v2-text-text-muted">{t("session.mission.placement.note")}</p>
      </Show>
      <Show when={waitIdle()}>
        <p data-mission-placement-wait class="text-v2-text-text-faint">{t("session.mission.placement.waitIdle")}</p>
      </Show>
      <Show when={state().moving}>
        {(moving) => (
          <p data-mission-tidy-progress class="text-v2-text-text-muted">
            {t("session.mission.tidy.progress", { done: moving().done, total: moving().total })}
          </p>
        )}
      </Show>
      <Show when={props.model.openDecisions > 1}>
        <div class="text-v2-text-text-faint">
          {t("session.mission.decision.more", { count: props.model.openDecisions - 1 })}
        </div>
      </Show>
      <Show when={state().decisionError}>
        {(error) => (
          <div role="alert" data-mission-decision-error class="text-v2-state-fg-danger">
            {error()}
          </div>
        )}
      </Show>
    </section>
  )
}
