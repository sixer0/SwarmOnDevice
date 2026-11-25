// 1.3.8 row 85 (H138-11 R-08, D-SEC-3; spec SEC 5.1, 5.3, 9): app-made Mission Control prompts carry the deny-only
// origin mark `swarmAppOrigin`; every send through the APP funnel (person and app-made) carries the per-launch desktop
// nonce so the server can set the typed mark. Person sends never carry an origin; a null nonce sends no header.
import { afterEach, describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { createApiForServer } from "@/utils/server"
import { createCompatibleApi } from "@/utils/server-compat"
import { DESKTOP_NONCE_HEADER } from "../map/session-map-model"
import {
  APP_ORIGIN_META,
  APP_ORIGINS,
  type AppOrigin,
  createCommandController,
  missionPromptInput,
  type MissionWriter,
} from "./mission-command-model"
import type { MissionDecisionVM } from "./mission-model"

const t = (key: string) => key
const plural = (key: string) => key
const MISSION = "2026-11-25_kasus"
const decision: MissionDecisionVM = {
  id: "D-1",
  question: "q",
  context: "c",
  options: [{ id: "rev-a", label: "Rev A", consequence: "", recommended: true }],
}

function controller() {
  const sent: { text: string; origin?: AppOrigin }[] = []
  const writer = {
    answer: async () => ({ ok: true, data: { decision: "U1" } }),
    instruct: async () => ({ ok: true, data: {} }),
  } as unknown as MissionWriter
  const command = createCommandController({
    writer,
    refresh: () => {},
    prompt: async (text, origin) => void sent.push({ text, origin }),
    t,
    plural: plural as never,
    onState: () => {},
  })
  return { command, sent }
}

// A fake legacy client records what each route call is given (body and request options). No network, and no
// dependency on the SDK module, which other test files replace with mock.module in the same process.
type Sent = {
  route: string
  body: { parts?: { type: string; metadata?: Record<string, unknown> }[] }
  headers: Headers
}
function setup() {
  const requests: Sent[] = []
  const record = (route: string) => async (body: Sent["body"], options?: { headers?: Record<string, string> }) =>
    void requests.push({ route, body, headers: new Headers(options?.headers) })
  const session = { promptAsync: record("prompt_async"), command: record("command") }
  const api = createCompatibleApi({
    protocol: Promise.resolve("v1"),
    current: createApiForServer({
      server: { url: "http://localhost:4096" },
      fetch: Object.assign(async () => new Response(undefined, { status: 204 }), {
        preconnect: globalThis.fetch.preconnect,
      }),
    }),
    legacy: () => ({ session }) as never,
    directory: "/repo",
  })
  return { api, requests }
}

type Bridge = { api?: { desktopNonce?: () => Promise<string | null> } }
const bridge = globalThis as Bridge
const setNonce = (value: string | null | undefined) => {
  bridge.api = value === undefined ? undefined : { desktopNonce: async () => value }
}
afterEach(() => setNonce(undefined))

const textParts = async (request: Sent) => request.body.parts?.filter((part) => part.type === "text") ?? []

describe("rel138 row 85 origin mark and typed-mark nonce", () => {
  test("rel138_r08_mc_answer_prompt_carries_origin", async () => {
    const { command, sent } = controller()
    expect(await command.answer(MISSION, decision, "rev-a")).toBe(true)
    expect(sent).toHaveLength(1)
    expect(sent[0].origin).toBe("mc-answer")
    // The mark reaches the wire on the one text part.
    const { api, requests } = setup()
    await api.session.prompt(missionPromptInput("ses_1", sent[0].text, sent[0].origin) as never)
    const parts = await textParts(requests[0])
    expect(parts).toHaveLength(1)
    expect(parts[0].metadata?.[APP_ORIGIN_META]).toBe("mc-answer")
  })

  test("rel138_r08_mc_instruction_prompt_carries_origin", async () => {
    const { command, sent } = controller()
    command.setDraft("focus on the RAB")
    expect(await command.send(MISSION)).toBe(true)
    expect(sent.map((item) => item.origin)).toEqual(["mc-instruction"])
    const { api, requests } = setup()
    await api.session.prompt(missionPromptInput("ses_1", sent[0].text, sent[0].origin) as never)
    expect((await textParts(requests[0]))[0].metadata?.[APP_ORIGIN_META]).toBe("mc-instruction")
  })

  test("rel138_r08_person_send_has_no_origin", async () => {
    // A person send (composer, queued follow-up, tell) builds no origin, so the server may mark it typed.
    expect(missionPromptInput("ses_1", "ya")).toEqual({ sessionID: "ses_1", text: "ya" })
    const { api, requests } = setup()
    await api.session.prompt({ sessionID: "ses_1", text: "ya" } as never)
    const parts = await textParts(requests[0])
    expect(parts).toHaveLength(1)
    expect(parts[0].metadata?.[APP_ORIGIN_META]).toBeUndefined()
  })

  test("rel138_r16_prompt_and_command_send_desktop_nonce", async () => {
    setNonce("nonce-1")
    const { api, requests } = setup()
    await api.session.prompt({ sessionID: "ses_1", text: "ya" } as never)
    await api.session.prompt(missionPromptInput("ses_1", "answer", "mc-answer") as never)
    await api.session.command({ sessionID: "ses_1", command: "init", arguments: "" } as never)
    expect(requests.map((request) => request.route)).toEqual(["prompt_async", "prompt_async", "command"])
    for (const request of requests) expect(request.headers.get(DESKTOP_NONCE_HEADER)).toBe("nonce-1")
  })

  test("rel138_r16_no_header_without_nonce", async () => {
    for (const value of [null, undefined]) {
      setNonce(value)
      const { api, requests } = setup()
      await api.session.prompt({ sessionID: "ses_1", text: "ya" } as never)
      await api.session.command({ sessionID: "ses_1", command: "init", arguments: "" } as never)
      for (const request of requests) expect(request.headers.has(DESKTOP_NONCE_HEADER)).toBe(false)
    }
  })

  test("rel138_r08_app_origins_equal_oc", () => {
    // OC catalog.ts pulls the server graph; compare the literal (precedent rel127-u2-deliverable-reveal.test.ts).
    const source = readFileSync(new URL("../../../../../opencode/src/mcp/catalog.ts", import.meta.url), "utf8")
    const list = /export const APP_ORIGINS[^=]*=\s*\[([^\]]*)\]/.exec(source)?.[1]
    const meta = /export const APP_ORIGIN_META\s*=\s*"([^"]+)"/.exec(source)?.[1]
    expect(list?.split(",").map((item) => item.trim().replace(/^"|"$/g, ""))).toEqual([...APP_ORIGINS])
    expect(meta).toBe(APP_ORIGIN_META)
  })
})
