// Swarm 1.3.7 row 152 (B3, SEC R-11, RC-11) render half. Run by rel137-b3-reopened.test.ts in a child process
// (browser conditions + Solid JSX transform), the rel137-b8-chat-card.render.ts pattern.
// Pins: a mission reopened from chat shows "Reopened from chat: <quote>" in the feed as plain text; markup in the
// quote creates no element; 1.3.6 data shows no such line.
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

const QUOTE = `fix chapter 2 <img src=x onerror="alert(1)"><b>now</b> & keep "Rev A"`

function reopened(chat = true): MissionGetWire {
  const out = fixture()
  out.messages = []
  out.mission.status = "draft"
  out.mission.extensions = [
    { seq: 1, kind: "revise", decision: "U3", reason: "agent reason", ...(chat ? { message: "msg_7" } : {}), outcome: "open", openedAt: "2026-11-23T09:00:00Z" },
  ]
  out.mission.decisions = [
    { id: "U3", by: "user", text: `Person asked to revise the mission: "${QUOTE}"`, ...(chat ? { provenance: "chat" } : {}) },
  ]
  return out
}

let dispose: (() => void) | undefined
afterEach(() => {
  dispose?.()
  dispose = undefined
  document.body.innerHTML = ""
})

function mount(model: ReturnType<typeof buildMission>) {
  const panel = document.createElement("aside")
  panel.setAttribute("data-mission-side", "")
  document.body.append(panel)
  dispose = render(
    () =>
      createComponent(MissionCommand, {
        model,
        writer: { answer: async () => ({ ok: true, data: { decision: "U9", released: [] } }), instruct: async () => ({ ok: true, data: { seq: 1 } }) } as never,
        refresh: () => {},
        prompt: async () => undefined,
      }),
    panel,
  )
  return panel
}

describe("rel137 row 152: reopened-from-chat feed line (SEC R-11)", () => {
  test("the line shows for a mission reopened from chat", () => {
    const panel = mount(buildMission(reopened(), "en"))
    const line = panel.querySelector("[data-mission-feed] [data-mission-reopened]")
    expect(line).not.toBeNull()
    expect(line!.textContent).toBe(`Reopened from chat: ${QUOTE}`)
    expect(en["session.mission.extension.reopenedFromChat"]).toBe("Reopened from chat: {{quote}}")
  })

  test("rel137_b3_feed_reopened_quote_is_text: markup in the quote renders as text, never as elements", () => {
    const panel = mount(buildMission(reopened(), "en"))
    const line = panel.querySelector("[data-mission-reopened]")!
    expect(line.textContent).toContain(`<img src=x onerror="alert(1)"><b>now</b>`)
    expect(line.children.length).toBe(0)
    const feed = panel.querySelector("[data-mission-feed]")!
    expect(feed.querySelector("img")).toBeNull()
    expect(feed.querySelector("b")).toBeNull()
  })

  test("no line for 1.3.6 data (no extensions) or an attested reopen", () => {
    const plain = mount(buildMission(fixture(), "en"))
    expect(plain.querySelector("[data-mission-reopened]")).toBeNull()
    dispose?.()
    document.body.innerHTML = ""
    const attested = mount(buildMission(reopened(false), "en"))
    expect(attested.querySelector("[data-mission-reopened]")).toBeNull()
  })
})
