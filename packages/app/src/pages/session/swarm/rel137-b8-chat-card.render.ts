// Swarm 1.3.7 row 112 (B8, SEC R-09) render half. Run by rel137-b8-chat-card.test.ts in a child process (browser
// conditions + Solid JSX transform), the rel127-f1f3-feed-decision.render.ts pattern.
// Pins: the decision card in the chat session reuses the Mission Control card body and answers through the same
// writer; one shared controller hides the card on both surfaces; superseded requests give no card; a chat answer reads
// "Answered in chat" with the quote as plain text; row 95's "Last activity" line in the agent detail.
import { plugin } from "bun"
import { afterEach, describe, expect, mock, test } from "bun:test"
import { createRequire } from "node:module"
import { createComponent, render } from "solid-js/web"
import { dict as en } from "@/i18n/en"
import { buildMission, type MissionGetWire } from "./mission-model"
import { fixture } from "./mission-deliverables.fixture"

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
mock.module("@/context/language", () => ({ useLanguage: () => ({ t: translate, plural }) }))

const { MissionCommand } = await import("./mission-command")

const QUOTE = `narrow it <img src=x onerror="alert(1)"><b>now</b> & keep "Rev A"`
const OPEN = {
  id: "D-4",
  question: "Which scope for the annex?",
  context: "Row 4 waits for this.",
  options: [
    { id: "narrow", label: "Narrow", consequence: "Only chapter 2" },
    { id: "wide", label: "Wide", consequence: "All chapters" },
  ],
  recommended: "narrow",
  status: "open" as const,
  createdAt: "2026-11-23T08:00:00Z",
}

/** An open request D-4, optionally with an older superseded D-3 and a chat-answered D-2 (quote in U2). */
function wire(input: { open?: boolean; superseded?: boolean; chat?: boolean; activity?: "fresh" | "stale" } = {}): MissionGetWire {
  const out = fixture()
  out.messages = []
  out.requests = [
    ...(input.open === false ? [] : [OPEN]),
    ...(input.superseded
      ? [{ ...OPEN, id: "D-3", question: "Old scope question", status: "open" as const, createdAt: "2026-11-23T07:00:00Z", supersededBy: "D-4" }]
      : []),
    ...(input.chat
      ? [
          {
            ...OPEN,
            id: "D-2",
            question: "Keep Rev A?",
            status: "answered" as const,
            createdAt: "2026-11-23T06:00:00Z",
            closedAt: "2026-11-23T06:30:00Z",
            answer: { option: "narrow", by: "user" as const, decision: "U2", via: "chat", attested: false, message: "msg_9" },
          },
        ]
      : []),
  ]
  if (input.chat) out.mission.decisions = [{ id: "U2", by: "user", text: QUOTE, provenance: "chat" }]
  if (input.activity) {
    out.derived.rowActivity = { "3": new Date(Date.now() - 125_000).toISOString() }
    out.derived.flags = { stuckRunning: input.activity === "stale" ? ["3"] : [] }
  }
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

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.innerHTML = ""
})

function mountCommand(model: ReturnType<typeof buildMission>, extra: Record<string, unknown> = {}) {
  const panel = document.createElement("aside")
  panel.setAttribute("data-mission-side", "")
  document.body.append(panel)
  dispose = render(
    () =>
      createComponent(MissionCommand, {
        model,
        writer: writer([]) as never,
        refresh: () => {},
        prompt: async () => undefined,
        ...extra,
      }),
    panel,
  )
  return panel
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))

describe("rel137 row 112: chat answers in the feed (SEC R-09)", () => {
  test("rel137_b8_chat_card_quote_is_text: the quote is plain text, never markup", () => {
    const panel = mountCommand(buildMission(wire({ open: false, chat: true }), "en"))
    const quote = panel.querySelector("[data-mission-quote]")
    expect(quote).not.toBeNull()
    expect(quote!.textContent).toBe(QUOTE)
    // no element was created from the quote's markup
    const feed = panel.querySelector("[data-mission-feed]")!
    expect(feed.querySelector("img")).toBeNull()
    expect(feed.querySelector("b")).toBeNull()
    expect(quote!.children.length).toBe(0)
  })

  test("a chat answer reads 'Answered in chat', not the unattested label", () => {
    const panel = mountCommand(buildMission(wire({ open: false, chat: true }), "en"))
    const label = panel.querySelector("[data-mission-from-chat]")
    expect(label?.textContent).toBe(en["session.mission.decision.fromChat"])
    expect(label?.textContent).toBe("Answered in chat")
    expect(panel.querySelector("[data-mission-unattested]")).toBeNull()
  })

  test("an unattested answer that is not from chat keeps the unattested label", () => {
    const w = wire({ open: false, chat: true })
    w.requests![0]!.answer!.via = undefined
    w.mission.decisions = [{ id: "U2", by: "user", text: "agent text" }]
    const panel = mountCommand(buildMission(w, "en"))
    expect(panel.querySelector("[data-mission-from-chat]")).toBeNull()
    expect(panel.querySelector("[data-mission-quote]")).toBeNull()
    expect(panel.querySelector("[data-mission-unattested]")?.textContent).toBe(en["session.mission.decision.unattested"])
  })
})

describe("rel137 row 112: the decision card in the chat session (B8)", () => {
  test("the card shows the open request's question and options, with the same body as Mission Control", async () => {
    const { MissionDecisionCard, createMissionCommand } = await import("./mission-decision-card")
    const model = buildMission(wire(), "en")
    const host = document.createElement("div")
    document.body.append(host)
    dispose = render(() => {
      const shared = createMissionCommand({ writer: writer([]), refresh: () => {}, prompt: async () => undefined, t: translate, plural })
      return createComponent(MissionDecisionCard, {
        decision: model.decision!,
        model,
        writer: writer([]),
        shared,
        compact: true,
      })
    }, host)
    const card = host.querySelector("[data-mission-decision]")!
    expect(card).not.toBeNull()
    expect(card.hasAttribute("data-mission-decision-compact")).toBe(true)
    expect(card.querySelector("[data-mission-question]")?.textContent).toBe("Which scope for the annex?")
    expect(card.querySelector("[data-mission-context]")?.textContent).toBe("Row 4 waits for this.")
    expect([...card.querySelectorAll("[data-mission-option]")].map((b) => b.getAttribute("data-mission-option"))).toEqual(["narrow", "wide"])
    expect(card.querySelector("[data-mission-recommended]")?.closest("[data-mission-option]")?.getAttribute("data-mission-option")).toBe("narrow")
    // the same body structure as the panel card
    expect(card.querySelector("[data-mission-decision-body]")).not.toBeNull()
    expect(card.querySelector("[data-mission-decision-actions]")?.parentElement === card).toBe(true)
  })

  test("answering on the chat card calls the Mission Control answer path and hides the card on both surfaces", async () => {
    const { MissionDecisionCard, createMissionCommand } = await import("./mission-decision-card")
    const calls: Call[] = []
    const prompts: string[] = []
    const model = buildMission(wire(), "en")
    const w = writer(calls)
    const panel = document.createElement("aside")
    const chat = document.createElement("div")
    document.body.append(panel, chat)
    let shared: ReturnType<typeof createMissionCommand> | undefined
    const d1 = render(() => {
      shared = createMissionCommand({
        writer: w,
        refresh: () => {},
        prompt: async (text) => void prompts.push(text),
        t: translate,
        plural,
      })
      return createComponent(MissionCommand, { model, writer: w as never, refresh: () => {}, prompt: async () => undefined, shared })
    }, panel)
    const d2 = render(() => createComponent(MissionDecisionCard, { decision: model.decision!, model, writer: w, shared: shared!, compact: true }), chat)
    dispose = () => {
      d1()
      d2()
    }
    chat.querySelector<HTMLButtonElement>('[data-mission-option="wide"]')!.click()
    await tick()
    await tick()
    expect(calls).toEqual([{ mission: "m-doc-1", request: "D-4", option: "wide" }])
    // the agent learns of it exactly as of a panel answer (the existing synthetic prompt, ids only)
    expect(prompts.length).toBe(1)
    expect(prompts[0]).toBe(translate("session.mission.prompt.answer", { request: "D-4", option: "wide", decision: "U3", mission: "m-doc-1" }))
    // both surfaces lock the request until the next poll drops it
    for (const root of [panel, chat])
      for (const button of root.querySelectorAll<HTMLButtonElement>("[data-mission-option]")) expect(button.disabled).toBe(true)
  })

  test("superseded requests give no card: only the replacement is shown, and the count ignores the old one", async () => {
    const { chatDecisionOf } = await import("./mission-decision-card")
    const model = buildMission(wire({ superseded: true }), "en")
    expect(model.decision?.id).toBe("D-4")
    expect(model.openDecisions).toBe(1)
    const panel = mountCommand(model)
    expect([...panel.querySelectorAll("[data-mission-question]")].map((q) => q.textContent)).toEqual(["Which scope for the annex?"])
    expect(panel.textContent).not.toContain("Old scope question")
    expect(panel.textContent).not.toContain(translate("session.mission.decision.more", { count: 1 }))
    // only the superseded request open: no card anywhere
    const onlyOld = wire({ open: false, superseded: true })
    const none = buildMission(onlyOld, "en")
    expect(none.decision).toBeNull()
    expect(chatDecisionOf([none], false)).toBeUndefined()
  })

  test("chatDecisionOf: first linked mission with an open request; nothing while the panel already shows it", async () => {
    const { chatDecisionOf } = await import("./mission-decision-card")
    const quiet = buildMission(wire({ open: false }), "en")
    const waiting = buildMission(wire(), "en")
    const picked = chatDecisionOf([quiet, waiting], false)
    expect(picked?.model.id).toBe("m-doc-1")
    expect(picked?.decision.id).toBe("D-4")
    expect(chatDecisionOf([quiet, waiting], true)).toBeUndefined()
    expect(chatDecisionOf([quiet], false)).toBeUndefined()
  })
})

describe("rel137 row 95 -> row 112: last activity in the agent detail", () => {
  test("a running row shows 'Last activity {{age}} ago' with formatDuration; normal tone when fresh", () => {
    const panel = mountCommand(buildMission(wire({ open: false, activity: "fresh" }), "en"), { selected: "3" })
    const line = panel.querySelector("[data-mission-last-activity]")
    expect(line).not.toBeNull()
    expect(line!.textContent).toMatch(/^Last activity 2m [0-9]+s ago$/)
    expect(line!.classList.contains("text-v2-state-fg-warning")).toBe(false)
  })

  test("a stale running row uses the warning tone", () => {
    const panel = mountCommand(buildMission(wire({ open: false, activity: "stale" }), "en"), { selected: "3" })
    expect(panel.querySelector("[data-mission-last-activity]")!.classList.contains("text-v2-state-fg-warning")).toBe(true)
  })

  test("no activity, no line", () => {
    const panel = mountCommand(buildMission(wire({ open: false }), "en"), { selected: "1" })
    expect(panel.querySelector("[data-mission-detail]")).not.toBeNull()
    expect(panel.querySelector("[data-mission-last-activity]")).toBeNull()
  })
})
