// Composer region (FS §9.1 items 3, 3b, 4; FR-43b, FR-58, FR-61; design §5): the first-run
// disclosure, the context tag with its permanent notice, and the prompt field with Send / Stop.
// 1.3.5 S-UI-1: the selection | whole toggle is gone; context is always the whole file plus
// the selection, so the tag is plain text (K01), not a control.
import { Show } from "solid-js"
import { useI18n } from "../i18n"
import { FirstRunNotice } from "./disclosure"
import { StopIcon } from "./icons"

const HELPER_ID = "swarm-office-prompt-helper"

export function Composer(props: {
  acknowledged: boolean
  draft: string
  busy: boolean
  canSend: boolean
  // FR-25 (M8-06): the typed text alone is over 2 MiB. Send stays disabled; Enter or a click
  // still reaches the controller, which shows office.error.tooLarge and sends nothing.
  tooLarge?: boolean
  onAcknowledge: () => void
  onDraft: (text: string) => void
  onSend: () => void
  onStop: () => void
}) {
  const { t } = useI18n()
  const send = () => {
    if (props.canSend || (props.tooLarge && !props.busy)) props.onSend()
  }
  return (
    <div class="cmp" role="form" data-part="composer">
      <Show when={!props.acknowledged}>
        <FirstRunNotice onAcknowledge={props.onAcknowledge} />
      </Show>
      <p class="notice">
        <span data-part="context">{t("office.context.tagFile")}</span>
        {" · "}
        {t("office.context.notice")}
      </p>
      <div class="ta">
        <textarea
          rows="2"
          data-control="prompt"
          placeholder={t("office.prompt.placeholder")}
          aria-label={t("office.prompt.placeholder")}
          aria-describedby={props.acknowledged ? undefined : HELPER_ID}
          value={props.draft}
          onInput={(event) => {
            props.onDraft(event.currentTarget.value)
            // 2 lines minimum, grows to 8 lines (172 px), then scrolls inside (design §5.3).
            const field = event.currentTarget
            field.style.height = "auto"
            field.style.height = `${Math.min(field.scrollHeight, 172)}px`
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && props.busy) {
              event.preventDefault()
              props.onStop()
              return
            }
            if (event.key !== "Enter" || event.shiftKey || event.isComposing) return
            event.preventDefault()
            send()
          }}
        />
        <Show
          when={props.busy}
          fallback={
            <button
              class="btn primary send"
              type="button"
              data-control="send"
              aria-disabled={props.canSend ? undefined : "true"}
              onClick={send}
            >
              {t("office.prompt.send")}
            </button>
          }
        >
          <button class="btn neutral send" type="button" data-control="stop" onClick={props.onStop}>
            <StopIcon />
            {t("office.prompt.stop")}
          </button>
        </Show>
      </div>
      <Show when={!props.acknowledged}>
        <p class="helper" id={HELPER_ID}>
          {t("office.prompt.ackFirst")}
        </p>
      </Show>
    </div>
  )
}
