// Swarm 1.3.7 row 151 (B8, spec SB2 2.6) render half. Run by rel137-b8-composer-card.test.ts in a child process
// (browser conditions + Solid JSX transform), the rel137-b8-chat-card.render.ts pattern.
// Pins: SessionComposerRegion shows the Mission Control decision card (compact) above the question dock when a linked
// mission has an open request; an answer there goes through the shared controller and locks the panel card too, and
// the card leaves when the poll drops the request; a superseded request and no request give no card.
import { plugin } from "bun"
import { afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import { createSignal } from "solid-js"
import { createComponent, render } from "solid-js/web"
import { dict as en } from "@/i18n/en"
import { buildMission, type MissionGetWire, type MissionVM } from "../swarm/mission-model"
import { fixture } from "../swarm/mission-deliverables.fixture"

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

const table: Record<string, string> = en
const translate = (key: string, params?: Record<string, string | number | boolean>) =>
  (table[key] ?? key).replace(/{{\s*(\w+)\s*}}/g, (_, name: string) => String(params?.[name] ?? ""))
const plural = (key: string, count: number, params?: Record<string, string | number | boolean>) =>
  translate(`${key}.other`, { count, ...params })
// IP-3c: locale/intl for the real MissionControl panel (header, HQ, deliverables) mounted in the last test.
mock.module("@/context/language", () => ({ useLanguage: () => ({ t: translate, plural, locale: () => "en", intl: () => "en-US" }) }))
const router = await import("@solidjs/router")
mock.module("@solidjs/router", () => ({ ...router, useParams: () => ({}) }))
// IP-3c: the real module's other exports stay (the session-ui tray in the last test reads monoFontFamily).
const settings = await import("@/context/settings")
mock.module("@/context/settings", () => ({ ...settings, useSettings: () => ({ general: { newLayoutDesigns: () => true } }) }))
// The other docks are not under test: each stub marks its place so the order can be checked.
const stub = (name: string) => () => {
  const el = document.createElement("div")
  el.setAttribute("data-stub", name)
  return el
}
mock.module("@/components/project-memory", () => ({ ProjectMemoryLine: stub("memory") }))
mock.module("@/pages/session/composer/session-permission-dock", () => ({ SessionPermissionDock: stub("permission") }))
mock.module("@/pages/session/composer/session-question-dock", () => ({ SessionQuestionDock: stub("question") }))
mock.module("@/pages/session/composer/session-followup-dock", () => ({ SessionFollowupDock: stub("followup") }))
mock.module("@/pages/session/composer/session-moved-on-dock", () => ({ SessionMovedOnDock: stub("moved-on") }))
mock.module("@/pages/session/composer/session-repeat-dock", () => ({ SessionRepeatDock: stub("repeat") }))
mock.module("@/pages/session/composer/session-revert-dock", () => ({ SessionRevertDock: stub("revert") }))
mock.module("@/pages/session/composer/session-todo-dock", () => ({ SessionTodoDock: stub("todo") }))
mock.module("@/pages/session/composer/session-trust-dock", () => ({ SessionTrustDock: stub("trust") }))

const { SessionComposerRegion } = await import("./session-composer-region")
const { MissionCommand } = await import("../swarm/mission-command")
const { chatDecisionOf, createMissionCommand } = await import("../swarm/mission-decision-card")
const { MissionControl } = await import("../swarm/mission-control")
const { createMissionControl } = await import("../swarm/mission-poll")
const { missionDecisionsWaiting, composerMarkerText } = await import("@/components/prompt-input-v2")
const { PromptInputV2 } = await import("@opencode-ai/session-ui/v2/prompt-input")
const { createPromptInputV2Controller } = await import("@opencode-ai/session-ui/v2/prompt-input/interaction")
const { createStore } = await import("solid-js/store")

const OPEN = {
  id: "D-4",
  question: "Which scope for the annex?",
  options: [
    { id: "narrow", label: "Narrow", consequence: "Only chapter 2" },
    { id: "wide", label: "Wide", consequence: "All chapters" },
  ],
  recommended: "narrow",
  status: "open" as const,
  createdAt: "2026-11-23T08:00:00Z",
}

function wire(kind: "open" | "answered" | "superseded" | "none"): MissionGetWire {
  const out = fixture()
  out.messages = []
  out.requests =
    kind === "none"
      ? []
      : kind === "superseded"
        ? [{ ...OPEN, supersededBy: "D-5" }]
        : kind === "answered"
          ? [
              {
                ...OPEN,
                status: "answered" as const,
                closedAt: "2026-11-23T08:05:00Z",
                answer: { option: "wide", by: "user" as const, decision: "U3", attested: true },
              },
            ]
          : [OPEN]
  return out
}

type Call = { mission: string; request: string; option: string }
function writer(calls: Call[]) {
  return {
    answer: async (call: Call) => {
      calls.push(call)
      return { ok: true as const, data: { decision: "U3", released: [] } }
    },
    instruct: async () => ({ ok: true as const, data: { seq: 1 } }),
  }
}

/** The region's controller as session.tsx builds it, reduced to what the region reads; `question` shows the dock. */
function controller(missions: unknown, question = true) {
  return {
    state: {
      questionRequest: () => (question ? { id: "q1" } : undefined),
      permissionRequest: () => undefined,
      permissionResponding: () => false,
      decide: () => {},
      movedOn: () => [],
      blocked: () => false,
      todos: () => [],
    },
    centered: () => false,
    todo: { collapsed: () => false, onToggle: () => {} },
    followup: () => undefined,
    revert: () => undefined,
    onResponseSubmit: () => {},
    openParent: () => {},
    setPromptRef: () => {},
    setDockRef: () => {},
    missions,
    parentID: () => undefined,
    child: () => false,
    showComposer: () => true,
    handoffPrompt: () => undefined,
    promptReady: () => true,
    dock: () => false,
    dockProgress: () => 0,
    dockHeight: () => 78,
    lift: () => 0,
    setDockBodyRef: () => {},
  }
}

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.innerHTML = ""
})
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

/** Mounts the composer region with the session page's wiring: one shared controller, models from the poll. */
function mount(initial: MissionVM[], panelShowsCard = () => false) {
  const calls: Call[] = []
  const prompts: string[] = []
  const w = writer(calls)
  const [models, setModels] = createSignal(initial)
  const host = document.createElement("div")
  document.body.append(host)
  let shared!: ReturnType<typeof createMissionCommand>
  dispose = render(() => {
    shared = createMissionCommand({ writer: w, refresh: () => {}, prompt: async (text) => void prompts.push(text), t: translate, plural })
    const missions = { writer: w, shared, decision: () => chatDecisionOf(models(), panelShowsCard()) }
    return createComponent(SessionComposerRegion, {
      controller: controller(missions) as never,
      promptInput: document.createElement("textarea"),
    })
  }, host)
  return { host, calls, prompts, setModels, shared: () => shared, writer: w }
}

describe("rel137 row 151: the decision card in the chat composer region (B8)", () => {
  test("an open request in a linked mission shows the compact card above the question dock", () => {
    const { host } = mount([buildMission(wire("none"), "en"), buildMission(wire("open"), "en")])
    const wrap = host.querySelector("[data-session-mission-decision]")
    expect(wrap).not.toBeNull()
    const card = wrap!.querySelector("[data-mission-decision]")!
    expect(card.hasAttribute("data-mission-decision-compact")).toBe(true)
    expect(card.classList.contains("max-h-[50vh]")).toBe(true)
    expect(card.querySelector("[data-mission-question]")?.textContent).toBe("Which scope for the annex?")
    expect([...card.querySelectorAll("[data-mission-option]")].map((b) => b.getAttribute("data-mission-option"))).toEqual(["narrow", "wide"])
    // above the question dock, inside the composer region, one card only
    const dock = host.querySelector('[data-component="session-prompt-dock"]')!
    expect(dock.contains(card)).toBe(true)
    const question = host.querySelector('[data-stub="question"]')!
    expect(question).not.toBeNull()
    expect(card.compareDocumentPosition(question) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(host.querySelectorAll("[data-mission-decision]").length).toBe(1)
  })

  test("answering in chat locks the panel card too, then the request closes on the next poll", async () => {
    const open = buildMission(wire("open"), "en")
    const { host, calls, prompts, setModels, shared, writer: w } = mount([open])
    // the Mission Control panel card on the same page controller
    const panel = document.createElement("aside")
    document.body.append(panel)
    const d2 = render(
      () => createComponent(MissionCommand, { model: open, writer: w as never, refresh: () => {}, prompt: async () => undefined, shared: shared() }),
      panel,
    )
    const d1 = dispose!
    dispose = () => {
      d1()
      d2()
    }
    host.querySelector<HTMLButtonElement>('[data-session-mission-decision] [data-mission-option="wide"]')!.click()
    await tick()
    await tick()
    expect(calls).toEqual([{ mission: "m-doc-1", request: "D-4", option: "wide" }])
    expect(prompts).toEqual([translate("session.mission.prompt.answer", { request: "D-4", option: "wide", decision: "U3", mission: "m-doc-1" })])
    for (const root of [host, panel])
      for (const button of root.querySelectorAll<HTMLButtonElement>("[data-mission-option]")) expect(button.disabled).toBe(true)
    // a second click on the panel does not answer again
    panel.querySelector<HTMLButtonElement>('[data-mission-option="narrow"]')!.click()
    await tick()
    expect(calls.length).toBe(1)
    // the poll brings the answered request: the chat card leaves
    setModels([buildMission(wire("answered"), "en")])
    expect(host.querySelector("[data-session-mission-decision]")).toBeNull()
    expect(host.querySelector("[data-mission-decision]")).toBeNull()
  })

  test("a superseded request disappears; the card goes when the poll supersedes the shown one", () => {
    const { host, setModels } = mount([buildMission(wire("open"), "en")])
    expect(host.querySelector("[data-mission-decision]")).not.toBeNull()
    setModels([buildMission(wire("superseded"), "en")])
    expect(host.querySelector("[data-mission-decision]")).toBeNull()
    expect(host.querySelector("[data-session-mission-decision]")).toBeNull()
  })

  test("nothing shows with no open request, with no Mission Control, or while the panel shows its card", () => {
    const quiet = mount([buildMission(wire("none"), "en"), buildMission(wire("answered"), "en")])
    expect(quiet.host.querySelector("[data-session-mission-decision]")).toBeNull()
    dispose?.()
    dispose = undefined
    document.body.innerHTML = ""

    const host = document.createElement("div")
    document.body.append(host)
    dispose = render(
      () => createComponent(SessionComposerRegion, { controller: controller(undefined) as never, promptInput: document.createElement("textarea") }),
      host,
    )
    expect(host.querySelector("[data-mission-decision]")).toBeNull()
    expect(host.querySelector('[data-stub="question"]')).not.toBeNull()
    dispose()
    dispose = undefined
    document.body.innerHTML = ""

    const panelOpen = mount([buildMission(wire("open"), "en")], () => true)
    expect(panelOpen.host.querySelector("[data-mission-decision]")).toBeNull()
  })

  // IP-3c (C46): the real MissionControl panel, given `shared` through its mount object as session.tsx does
  // (`missions.shared = composerMissions.shared`), locks the moment the chat card is answered: the write is still in
  // flight when the panel buttons are checked.
  test("IP-3c: answering on the chat card disables the MissionControl panel card at once (shared mount prop)", async () => {
    const calls: Call[] = []
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const w = {
      answer: async (call: Call) => {
        calls.push(call)
        await gate
        return { ok: true as const, data: { decision: "U3", released: [] } }
      },
      instruct: async () => ({ ok: true as const, data: { seq: 1 } }),
    }
    const open = wire("open")
    const source = {
      list: async () => ({
        ok: true as const,
        data: {
          items: [
            {
              id: open.mission.id,
              title: open.mission.title,
              type: open.mission.type,
              status: open.mission.status,
              progress: open.derived.progress,
              openRequests: ["D-4"],
              updatedAt: "t1",
            },
          ],
        },
      }),
      get: async () => ({ ok: true as const, data: wire("open") }),
    }
    const composerHost = document.createElement("div")
    const panelHost = document.createElement("aside")
    document.body.append(composerHost, panelHost)
    const prompt = async () => undefined
    let mountObject!: { control: ReturnType<typeof createMissionControl>; writer: typeof w; prompt: typeof prompt; shared?: ReturnType<typeof createMissionCommand> }
    const d1 = render(() => {
      const control = createMissionControl({
        source: source as never,
        directory: () => "/repo",
        sessions: () => ["ses_ip3c0001"],
        lang: () => "en",
        watching: () => true,
        mapOpen: () => true,
      })
      mountObject = { control, writer: w, prompt }
      const shared = createMissionCommand({ writer: w, refresh: () => {}, prompt, t: translate, plural })
      // session.tsx IP-3c line: the panel mount gets the page controller before the panel mounts
      mountObject.shared = shared
      const missions = { writer: w, shared, decision: () => chatDecisionOf([buildMission(open, "en")], false) }
      return createComponent(SessionComposerRegion, { controller: controller(missions) as never, promptInput: document.createElement("textarea") })
    }, composerHost)
    const d2 = render(() => createComponent(MissionControl, { ...mountObject, width: 1280 } as never), panelHost)
    dispose = () => {
      d1()
      d2()
    }
    const end = Date.now() + 3000
    while (!panelHost.querySelector('[data-mission-decision] [data-mission-option="narrow"]')) {
      if (Date.now() > end) throw new Error("panel card did not render")
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    const panelButtons = () => [...panelHost.querySelectorAll<HTMLButtonElement>("[data-mission-decision] [data-mission-option]")]
    expect(panelButtons().map((b) => b.disabled)).toEqual([false, false])

    composerHost.querySelector<HTMLButtonElement>('[data-session-mission-decision] [data-mission-option="wide"]')!.click()
    // the write has not returned yet: the panel is already locked
    expect(calls).toEqual([{ mission: "m-doc-1", request: "D-4", option: "wide" }])
    expect(panelButtons().map((b) => b.disabled)).toEqual([true, true])
    panelButtons()[0]!.click()
    await tick()
    expect(calls.length).toBe(1)
    release()
    await tick()
    await tick()
    expect(panelButtons().every((b) => b.disabled)).toBe(true)
    expect(calls.length).toBe(1)
  })

  // IP-3c (row 113 request): the composer marker reads "Decisions: N" for a linked mission with N open requests. The
  // count comes from the real poll state through session.tsx's expression
  // (`missionControl.available ? missionDecisionsWaiting(missionControl.state) : 0`) into the real session-ui tray.
  test("IP-3c: the composer marker shows Decisions: 2 for a linked mission with two open requests", async () => {
    const two = wire("open")
    two.requests = [...(two.requests ?? []), { ...OPEN, id: "D-5", question: "Which reviewer?" }]
    const source = {
      list: async () => ({
        ok: true as const,
        data: {
          items: [
            {
              id: two.mission.id,
              title: two.mission.title,
              type: two.mission.type,
              status: two.mission.status,
              progress: two.derived.progress,
              openRequests: ["D-4", "D-5"],
              updatedAt: "t1",
            },
          ],
        },
      }),
      get: async () => ({ ok: true as const, data: two }),
    }
    const host = document.createElement("div")
    document.body.append(host)
    let control!: ReturnType<typeof createMissionControl>
    dispose = render(() => {
      control = createMissionControl({
        source: source as never,
        directory: () => "/repo",
        sessions: () => ["ses_ip3c0002"],
        lang: () => "en",
        watching: () => true,
        mapOpen: () => false,
      })
      const missionDecisions = () => (control.available ? missionDecisionsWaiting(control.state) : 0)
      const store = createStore({ prompt: [{ type: "text" as const, content: "", start: 0, end: 0 }], cursor: 0, context: { items: [] } })
      const tray = createPromptInputV2Controller({
        store: store as never,
        commands: () => [],
        context: () => [],
        searchContextFiles: () => [],
        view: { submit: { stopping: () => false, working: () => false, onSubmit: () => {}, onStop: () => {} } },
      })
      return createComponent(PromptInputV2, {
        controller: tray,
        autonomy: {
          label: "Autonomous mode",
          on: false,
          disabled: false,
          get marker() {
            return composerMarkerText({ decisions: missionDecisions(), t: (key, params) => translate(key, params) })
          },
          onMarker: undefined,
          onToggle: () => {},
        } as never,
      })
    }, host)
    const marker = () => host.querySelector<HTMLElement>('[data-action="prompt-autonomy-marker"]')
    const end = Date.now() + 3000
    while (marker()?.textContent?.trim() !== "Decisions: 2") {
      if (Date.now() > end) throw new Error(`marker read "${marker()?.textContent ?? "(none)"}"`)
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    expect(control.available).toBe(true)
    expect(missionDecisionsWaiting(control.state)).toBe(2)
    expect(marker()!.textContent!.trim()).toBe("Decisions: 2")
  })
})
