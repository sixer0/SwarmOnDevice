// Decision card + command channel (row 131; masterplan/01_specs_mission_control_ui.md §6 items 20-31, V6:140-147, :362-384).
// All mission text is agent-written: rendered as text nodes only (§12). Logic lives in mission-command-model.ts.
import { useLanguage } from "@/context/language"
import { showToast } from "@/utils/toast"
import { ButtonV2 } from "@opencode-ai/ui/v2/button-v2"
import { createMemo, For, Show } from "solid-js"
import { commandHead, feedWho, type MissionWriter, type Translate } from "./mission-command-model"
import { activityAgeMs, FEED_VISIBLE_ROWS, FROM_CHAT_KEY, type MissionVM } from "./mission-model"
import { MissionDeliverableLinksFor } from "./mission-deliverables"
import { createMissionCommand, MissionDecisionCard, type SharedMissionCommand } from "./mission-decision-card"
import { formatDuration } from "../map/session-map-model"

// 1.2.7 U-4 (C6, R-5): about FEED_VISIBLE_ROWS feed entries show, the rest scroll. An entry is two text lines (who,
// text) plus the 0.25rem gap; `lh` is the line height of the list.
const FEED_MAX_HEIGHT = `max-height: calc(${FEED_VISIBLE_ROWS} * (2lh + 0.25rem))`
// 1.2.7 row 58a (F-2): the floor the feed keeps when the panel is too short for everything; below it the panel
// itself scrolls. At most two entries, so a short feed adds no empty space.
const FEED_FLOOR_ROWS = 2
const feedStyle = (entries: number) =>
  `${FEED_MAX_HEIGHT}; min-height: calc(${Math.min(entries, FEED_FLOOR_ROWS)} * (2lh + 0.25rem))`

// 1.2.7 row 58a (F-2, F-3) layout contract. `[data-mission-command]` and `[data-mission-command-card]` are
// `display: contents`, so the decision card, the feed and the rows around them are direct flex items of the side
// panel (`[data-mission-side]`, a column with a definite height in both layouts). Then the panel's own flex sizing
// does the work: the feed is the one shrinkable list (ONE scroll container, max FEED_VISIBLE_ROWS entries, the rest
// of the panel's height when shorter) and the panel only scrolls when the fixed rows alone do not fit. The decision
// card is capped at the panel height (`max-h-full`); inside it the bounded body shrinks first and the actions,
// outside the body (U-5, C6), keep their height and wrap, so they stay inside the panel.

export function MissionCommand(props: {
  model: MissionVM
  writer: MissionWriter
  /** row 129 controller `refresh` */
  refresh: () => void
  /** normal prompt to the open session's root (§2) */
  prompt: (text: string) => Promise<unknown>
  /** row id of the selected agent (row 130 selection), for the detail line */
  selected?: string
  /**
   * 1.2.8 row 46 (01d §4): true while a session linked to the mission is busy; the placement's join/new then wait
   * (N8-453). Absent = not known (the rehome route still refuses an active session).
   */
  sessionBusy?: (sessions: string[]) => boolean
  /** 1.2.8 row 46: the placement success toast (N8-168); default the app toast. 1.2.8 row 46b: tidy done / stopped */
  toast?: (text: string, variant?: "success" | "error") => void
  /** 1.3.3 row 73: the mission's project folder when it is not the session's (mission-control `deliverablesFolder`) */
  directory?: string
  /** 1.3.7 row 112 (B8): the session page's controller, shared with the chat card; absent = this view's own */
  shared?: SharedMissionCommand
}) {
  const language = useLanguage()
  const t = language.t as Translate
  // 1.3.7 row 112 (B8): the session page's shared controller when given (read once at mount), so an answer on the
  // chat card locks this card too; else this view's own, as in 1.3.6.
  const shared =
    props.shared ??
    createMissionCommand({
      writer: props.writer,
      refresh: () => props.refresh(),
      prompt: (text) => props.prompt(text),
      t,
      // 1.2.9 row 24a (AC-C04): the tidy result through the plural lookup (PluralKey N9-043)
      plural: language.plural,
      toast: (text, variant = "success") => (props.toast ? props.toast(text, variant) : showToast({ title: text, variant })),
    })
  const command = shared.command
  const state = shared.state

  // 1.2.8 row 46b (C98): an answered placement whose move did not finish, shown when no request is open.
  const unplaced = () => (props.model.decision ? undefined : props.model.unplaced)
  const answerLockedFor = (request: string) => {
    state.busy
    state.answered.length
    return !command.canAnswer(props.model.id, request)
  }
  const waitIdleAny = () => !!props.sessionBusy?.(props.model.sessions ?? [])
  const feed = createMemo(() => {
    state.local.length
    state.localMission
    return command.feed(props.model)
  })
  const agent = () => (props.selected ? props.model.agents[props.selected] : undefined)
  const deliverable = () => {
    const id = agent()?.deliverableId
    return id ? props.model.deliverables.find((item) => item.documentId === id) : undefined
  }
  const canSend = () => {
    state.draft
    state.busy
    return command.canSend()
  }

  return (
    <div data-mission-command class="contents">
      {/* 1.2.7 row 58g (C101): only an open decision has a card. An answered one leaves the side panel; its answer
          is the feed entry "<id>: <option>" (mission-model.ts), so nothing lingers to push the feed out.
          1.3.7 row 112 (B8): the card body lives in mission-decision-card.tsx, shared with the chat session. */}
      <Show
        when={props.model.decision}
      >
        {(decision) => (
          <MissionDecisionCard
            decision={decision()}
            model={props.model}
            writer={props.writer}
            shared={shared}
            sessionBusy={props.sessionBusy}
            directory={props.directory}
          />
        )}
      </Show>

      {/* 1.2.8 row 46b (C98): the same decision card for an answered placement whose move did not finish. */}
      <Show when={unplaced()}>
        {(item) => (
          <section
            data-mission-decision
            data-mission-retry-card
            class="mb-0.5 flex max-h-full min-w-0 shrink-0 flex-col gap-1.5 overflow-y-auto rounded-[8px] p-2 [box-shadow:inset_0_0_0_1px_var(--v2-border-border-strong)]"
          >
            <div class="flex items-baseline justify-between gap-2">
              <p data-mission-unplaced class="min-w-0 [overflow-wrap:anywhere] text-v2-text-text-base">
                {t("session.mission.placement.unplaced")}
              </p>
              <span class="shrink-0 text-v2-text-text-faint">{item().id}</span>
            </div>
            <div class="flex min-w-0 shrink-0 flex-wrap gap-1.5">
              <button
                type="button"
                data-mission-retry
                disabled={answerLockedFor(item().id) || waitIdleAny() || !props.writer.place}
                class="flex min-w-0 flex-[1_1_8rem] flex-col items-stretch gap-0.5 rounded-[6px] bg-v2-overlay-simple-overlay-hover px-2 py-1.5 text-left text-v2-text-text-base [font-weight:500] disabled:opacity-60"
                onClick={() => void command.retry(props.model.id, item())}
              >
                {t("session.mission.placement.retry", { group: item().group })}
              </button>
            </div>
            <Show when={waitIdleAny()}>
              <p data-mission-placement-wait class="text-v2-text-text-faint">{t("session.mission.placement.waitIdle")}</p>
            </Show>
            <Show when={state.decisionError}>
              {(error) => (
                <div role="alert" data-mission-decision-error class="text-v2-state-fg-danger">
                  {error()}
                </div>
              )}
            </Show>
          </section>
        )}
      </Show>

      <section data-mission-command-card class="contents">
        <div class="flex items-baseline justify-between gap-2">
          <h2 data-mission-command-head class="text-v2-text-text-base [font-weight:500]">
            {commandHead(props.model, t)}
          </h2>
          <span class="text-v2-text-text-faint">{t("session.mission.command")}</span>
        </div>
        <ul
          data-mission-feed
          class="flex min-h-0 shrink flex-col gap-1 overflow-y-auto overscroll-contain"
          style={feedStyle(feed().length)}
        >
          <For each={feed()}>
            {(line) => (
              <li class="flex min-w-0 flex-col" data-local={line.local ? "" : undefined}>
                <span class="text-v2-text-text-faint">{feedWho(line, t)}</span>
                {/* 1.3.7 row 152 (B3, SEC R-11): a reopen from the person's chat words, with the words as plain text
                    (one text node, never markup). */}
                <Show when={line.reopened} fallback={<span class="break-words text-v2-text-text-base">{line.text}</span>}>
                  <span data-mission-reopened class="break-words text-v2-text-text-base">
                    {t("session.mission.extension.reopenedFromChat", { quote: line.quote ?? "" })}
                  </span>
                </Show>
                {/* 1.2.8 row 46 (SR8-05, N8-462): a by-user answer recorded from a session that was not attested.
                    1.3.7 row 112 (B8, SEC R-09): an answer from the person's verified chat words reads "Answered in
                    chat" instead, with the stored quote as plain text (a text node, never markup). */}
                <Show
                  when={line.fromChat}
                  fallback={
                    <Show when={line.unattested}>
                      <span data-mission-unattested class="text-v2-state-fg-warning">{t("session.mission.decision.unattested")}</span>
                    </Show>
                  }
                >
                  <span data-mission-from-chat class="text-v2-text-text-faint">{t(FROM_CHAT_KEY)}</span>
                  <Show when={line.quote}>
                    {(quote) => <span data-mission-quote class="break-words text-v2-text-text-muted">{quote()}</span>}
                  </Show>
                </Show>
              </li>
            )}
          </For>
        </ul>
        <Show when={agent()}>
          {(item) => (
            <div data-mission-detail class="flex flex-col gap-0.5 rounded-[6px] bg-v2-overlay-simple-overlay-hover p-2">
              <b class="text-v2-text-text-base [font-weight:500]">{item().title}</b>
              <span class="text-v2-text-text-faint">
                {[
                  item().agent,
                  item().wave === null ? undefined : `W${item().wave}`,
                  t(`session.mission.agent.${item().status}`),
                  item().checkpoint ? `${item().checkpoint!.n}/${item().checkpoint!.m}` : undefined,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
              {/* 1.3.7 row 95 (SD I-04/I-05): the running row's heartbeat age; the warning tone once the store calls it stuck. */}
              <Show when={item().activity}>
                {(activity) => (
                  <span
                    data-mission-last-activity
                    class={activity().stale ? "text-v2-state-fg-warning" : "text-v2-text-text-faint"}
                  >
                    {t("session.mission.row.lastActivity", { age: formatDuration(activityAgeMs(activity(), Date.now())) })}
                  </span>
                )}
              </Show>
              {/* 1.3.3 row 155 (S7): a closed row whose figure labels still need a person's check. */}
              <Show when={item().awaitingCheck}>
                {(check) => {
                  const n = () => check().figures.length
                  const text = () =>
                    n() === 0
                      ? t("session.mission.row.awaitingCheckNoCount")
                      : n() === 1
                        ? t("session.mission.row.awaitingCheckOne")
                        : t("session.mission.row.awaitingCheck", { count: n() })
                  return (
                    <>
                      <Show
                        when={check().requestId}
                        fallback={<span data-mission-awaiting-check class="text-v2-state-fg-warning">{text()}</span>}
                      >
                        <button
                          type="button"
                          data-mission-awaiting-check
                          data-mission-awaiting-check-link={check().requestId}
                          class="w-fit text-left text-v2-state-fg-warning underline"
                          onClick={() =>
                            document.querySelector("[data-mission-decision]")?.scrollIntoView?.({ block: "nearest" })
                          }
                        >
                          {text()}
                        </button>
                      </Show>
                      <Show when={n() > 0}>
                        <span data-mission-awaiting-check-figures class="break-words text-v2-text-text-faint">
                          {t("session.mission.row.awaitingCheckFigures", { figures: check().figures.join(", ") })}
                        </span>
                      </Show>
                    </>
                  )
                }}
              </Show>
              <Show when={deliverable()}>
                {(doc) => (
                  <span class="text-v2-text-text-faint">
                    {t("session.mission.detail.deliverable", {
                      name: doc().title,
                      formats: doc().formats.join(" + "),
                      status: t(`session.mission.deliverable.${doc().status}`),
                    })}
                  </span>
                )}
              </Show>
              {/* 1.3.3 row 73 (MC-8): the links of this row's deliverables (latest, older revisions folded). */}
              <MissionDeliverableLinksFor mission={props.model} rowId={item().rowId} directory={props.directory} />
            </div>
          )}
        </Show>
        <div class="flex flex-wrap gap-1.5">
          <ButtonV2 type="button" variant="outline" data-mission-why onClick={() => command.why(props.model)}>
            {t("session.mission.chip.why")}
          </ButtonV2>
          <ButtonV2
            type="button"
            variant="outline"
            data-mission-unblock
            disabled={state.busy}
            onClick={() => void command.unblock(props.model.id)}
          >
            {t("session.mission.chip.unblock")}
          </ButtonV2>
        </div>
        <form
          class="flex items-center gap-1.5"
          onSubmit={(event) => {
            event.preventDefault()
            void command.send(props.model.id)
          }}
        >
          <input
            data-mission-input
            type="text"
            autocomplete="off"
            value={state.draft}
            placeholder={t("session.mission.input.placeholder")}
            aria-label={t("session.mission.input.aria")}
            aria-invalid={state.inputError ? "true" : undefined}
            class="h-7 min-w-0 flex-1 text-ellipsis rounded-[6px] border-0 bg-v2-overlay-simple-overlay-hover px-2 text-v2-text-text-base outline-none [font-weight:440] placeholder:text-v2-text-text-faint focus-visible:[box-shadow:inset_0_0_0_1px_var(--v2-border-border-strong)]"
            onInput={(event) => command.setDraft(event.currentTarget.value)}
          />
          <ButtonV2 type="submit" variant="contrast" data-mission-send disabled={!canSend()}>
            {t("session.mission.input.send")}
          </ButtonV2>
        </form>
        <Show when={state.inputError}>
          {(error) => (
            <div role="alert" data-mission-input-error class="text-v2-state-fg-danger">
              {error()}
            </div>
          )}
        </Show>
      </section>
    </div>
  )
}
