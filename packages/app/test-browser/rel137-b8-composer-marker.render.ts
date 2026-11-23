// Swarm 1.3.7 row 113 (B8): "N decisions waiting" in the composer's existing marker slot. The count and the words come
// from the app (prompt-input-v2.tsx); the slot is the session-ui tray, rendered here for real (no session-ui change).
import { plugin } from "bun"
import { afterEach, describe, expect, test } from "bun:test"
import { createRequire } from "node:module"
import type { PromptInputV2Autonomy, PromptInputV2PersistedState } from "@opencode-ai/session-ui/v2/prompt-input"
import { createSignal } from "solid-js"
import { createStore } from "solid-js/store"
import { createComponent, render } from "solid-js/web"
import { dict as en } from "../src/i18n/en"
import { dict as id } from "../src/i18n/id"

const viteSolid = createRequire(createRequire(import.meta.url).resolve("vite-plugin-solid"))
const babel = viteSolid("@babel/core")
const presets = [
  [viteSolid.resolve("babel-preset-solid"), { generate: "dom" }],
  [viteSolid.resolve("@babel/preset-typescript"), { isTSX: true, allExtensions: true }],
]
plugin({
  name: "solid-jsx",
  setup(build) {
    build.onLoad({ filter: /packages\/(ui|session-ui|app)\/src\/.*\.tsx$/ }, async (args) => ({
      contents: babel.transformSync(await Bun.file(args.path).text(), { filename: args.path, presets }).code,
      loader: "js",
    }))
  },
})
const { PromptInputV2 } = await import("@opencode-ai/session-ui/v2/prompt-input")
const { createPromptInputV2Controller } = await import("@opencode-ai/session-ui/v2/prompt-input/interaction")
const { missionDecisionsWaiting, composerMarkerText, composerMarkerAction } = await import(
  "../src/components/prompt-input-v2"
)

const disposers: (() => void)[] = []
afterEach(() => {
  disposers.splice(0).forEach((dispose) => dispose())
  document.body.innerHTML = ""
})

const fill = (text: string, params: Record<string, unknown>) =>
  text.replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(params[name]))
const t = (dict: Record<string, string>) => (key: string, params: Record<string, unknown> = {}) => fill(dict[key], params)

const option = (missionID: string, open: number) => ({ id: missionID, openDecisions: open })

/** The marker object as usePromptInputV2Controller builds it, over the same helpers and reactive inputs. */
function autonomyOf(input: {
  on: () => boolean
  waiting: () => number
  decisions: () => number
  sessionID?: string
  openDecisions?: () => void
  openMissionDecisions?: () => void
  dict?: Record<string, string>
}): PromptInputV2Autonomy {
  const tr = t(input.dict ?? en)
  return {
    label: "Autonomous mode",
    get on() {
      return input.on()
    },
    disabled: false,
    get marker() {
      return composerMarkerText({
        autonomy: input.on() ? tr("session.autonomy.marker", { count: input.waiting() }) : undefined,
        decisions: input.decisions(),
        t: (key, params) => tr(key, params),
      })
    },
    get onMarker() {
      return composerMarkerAction({
        notBypassed: false,
        agree: () => {},
        autonomyShown: input.on(),
        decisions: input.decisions(),
        sessionID: input.sessionID,
        openDecisions: input.openDecisions,
        openMissionDecisions: input.openMissionDecisions,
      })
    },
    onToggle: () => {},
  }
}

function renderTray(autonomy: PromptInputV2Autonomy) {
  const host = document.createElement("div")
  document.body.append(host)
  const store = createStore<PromptInputV2PersistedState>({
    prompt: [{ type: "text", content: "", start: 0, end: 0 }],
    cursor: 0,
    context: { items: [] },
  })
  const dispose = render(() => {
    const controller = createPromptInputV2Controller({
      store,
      commands: () => [],
      context: () => [],
      searchContextFiles: () => [],
      view: { submit: { stopping: () => false, working: () => false, onSubmit: () => {}, onStop: () => {} } },
    })
    return createComponent(PromptInputV2, { controller, autonomy })
  }, host)
  disposers.push(dispose)
  return host
}

const markers = () => document.querySelectorAll<HTMLButtonElement>('[data-action="prompt-autonomy-marker"]')
const marker = () => markers()[0] ?? null

describe("rel137 row 113: count", () => {
  test("sums open requests across linked missions", () => {
    expect(missionDecisionsWaiting({ options: [option("m-1", 2), option("m-2", 1), option("m-3", 0)], mission: null })).toBe(3)
  })

  test("the loaded mission's count wins for its row: a superseded request is not counted", () => {
    // The list still carries D-2 (host open ids); the read model already dropped it as superseded (row 150).
    const state = { options: [option("m-1", 2), option("m-2", 1)], mission: { id: "m-1", openDecisions: 1 } }
    expect(missionDecisionsWaiting(state)).toBe(2)
    // The superseded one was the only one: the mission adds nothing.
    expect(missionDecisionsWaiting({ options: [option("m-1", 1)], mission: { id: "m-1", openDecisions: 0 } })).toBe(0)
  })

  test("no state, no options, or nothing open give zero", () => {
    expect(missionDecisionsWaiting(undefined)).toBe(0)
    expect(missionDecisionsWaiting({ options: [], mission: null })).toBe(0)
    expect(missionDecisionsWaiting({ options: [option("m-1", 0)], mission: { id: "m-1", openDecisions: 0 } })).toBe(0)
  })
})

describe("rel137 row 113: marker in the existing slot", () => {
  test("shows N decisions waiting with autonomy off, in the reused key, and the click opens the decision", () => {
    let opened = 0
    let autonomyOpened = 0
    renderTray(
      autonomyOf({
        on: () => false,
        waiting: () => 0,
        decisions: () => missionDecisionsWaiting({ options: [option("m-1", 2), option("m-2", 1)], mission: null }),
        sessionID: "ses_a",
        openDecisions: () => autonomyOpened++,
        openMissionDecisions: () => opened++,
      }),
    )
    expect(markers().length).toBe(1)
    expect(marker()?.textContent).toBe("Decisions: 3")
    expect(marker()?.disabled).toBe(false)
    marker()?.click()
    expect(opened).toBe(1)
    expect(autonomyOpened).toBe(0)
  })

  test("hidden at zero (autonomy off), and leaves when the count drops to zero", () => {
    const [count, setCount] = createSignal(0)
    renderTray(autonomyOf({ on: () => false, waiting: () => 0, decisions: count, sessionID: "ses_a" }))
    expect(marker()).toBeNull()
    setCount(1)
    expect(marker()?.textContent).toBe("Decisions: 1")
    setCount(0)
    expect(marker()).toBeNull()
  })

  test("coexists with the autonomy marker: one slot, autonomy first, the 1.3.6 click kept", () => {
    let autonomyOpened = 0
    let opened = 0
    const [count, setCount] = createSignal(2)
    renderTray(
      autonomyOf({
        on: () => true,
        waiting: () => 1,
        decisions: count,
        sessionID: "ses_a",
        openDecisions: () => autonomyOpened++,
        openMissionDecisions: () => opened++,
      }),
    )
    expect(markers().length).toBe(1)
    expect(marker()?.textContent).toBe("Autonomous, waiting: 1 · Decisions: 2")
    marker()?.click()
    expect(autonomyOpened).toBe(1)
    expect(opened).toBe(0)
    // At zero the autonomy marker reads exactly as in 1.3.6.
    setCount(0)
    expect(marker()?.textContent).toBe("Autonomous, waiting: 1")
  })

  test("a superseded request is not counted in the rendered marker", () => {
    renderTray(
      autonomyOf({
        on: () => false,
        waiting: () => 0,
        decisions: () => missionDecisionsWaiting({ options: [option("m-1", 1)], mission: { id: "m-1", openDecisions: 0 } }),
        sessionID: "ses_a",
      }),
    )
    expect(marker()).toBeNull()
  })

  test("a draft (no session) only reads; Indonesian uses the existing key", () => {
    renderTray(autonomyOf({ on: () => false, waiting: () => 0, decisions: () => 4, dict: id, openMissionDecisions: () => {} }))
    expect(marker()?.textContent).toBe("Keputusan: 4")
    expect(marker()?.disabled).toBe(true)
  })
})

describe("rel137 row 113: click precedence", () => {
  test("re-consent first, then autonomy, then the mission decision; nothing to open at zero", () => {
    const agree = () => {}
    const a = () => {}
    const m = () => {}
    const base = { notBypassed: false, agree, autonomyShown: false, decisions: 0, sessionID: "ses_a", openDecisions: a, openMissionDecisions: m }
    expect(composerMarkerAction({ ...base, notBypassed: true, decisions: 3 })).toBe(agree)
    expect(composerMarkerAction({ ...base, autonomyShown: true, decisions: 3 })).toBe(a)
    expect(composerMarkerAction({ ...base, decisions: 3 })).toBe(m)
    expect(composerMarkerAction({ ...base, decisions: 3, openMissionDecisions: undefined })).toBe(a)
    expect(composerMarkerAction(base)).toBeUndefined()
  })
})
