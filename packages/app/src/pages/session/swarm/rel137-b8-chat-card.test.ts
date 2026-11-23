// Swarm 1.3.7 row 112 (B8, SEC R-09): the decision card in the chat session.
// Model half here; the DOM half (rel137-b8-chat-card.render.ts) runs in a child process (browser conditions + Solid
// JSX transform), the rel127-f1f3-feed-decision pattern.
import { describe, expect, test } from "bun:test"
import { createCommandController } from "./mission-command-model"
import { buildMission, FROM_CHAT_KEY, type MissionGetWire } from "./mission-model"
import { fixture } from "./mission-deliverables.fixture"

const translate = (key: string, params?: Record<string, string | number | boolean>) =>
  `${key}${params ? JSON.stringify(params) : ""}`

function wire(status: "open" | "answered", supersededBy?: string): MissionGetWire {
  const out = fixture()
  out.requests = [
    {
      id: "D-4",
      question: "Which scope?",
      options: [
        { id: "narrow", label: "Narrow", consequence: "" },
        { id: "wide", label: "Wide", consequence: "" },
      ],
      status,
      createdAt: "2026-11-23T08:00:00Z",
      ...(supersededBy ? { supersededBy } : {}),
      ...(status === "answered"
        ? { closedAt: "2026-11-23T08:05:00Z", answer: { option: "wide", by: "user" as const, decision: "U3", attested: true } }
        : {}),
    },
  ]
  return out
}

describe("rel137 row 112 (model): an answer on the chat card closes the Mission Control request", () => {
  test("the card answer is the panel answer: writer.answer with mission/request/option, then refresh and the prompt", async () => {
    const calls: unknown[] = []
    let refreshed = 0
    const prompts: string[] = []
    const command = createCommandController({
      writer: {
        answer: async (input) => {
          calls.push(input)
          return { ok: true, data: { decision: "U3", released: ["4"] } }
        },
        instruct: async () => ({ ok: true, data: { seq: 1 } }),
      },
      refresh: () => void refreshed++,
      prompt: async (text) => void prompts.push(text),
      t: translate,
      plural: (key, count) => `${key}:${count}`,
      onState: () => {},
    })
    const open = buildMission(wire("open"), "en")
    expect(open.decision?.id).toBe("D-4")
    expect(await command.answer(open.id, open.decision!, "wide")).toBe(true)
    expect(calls).toEqual([{ mission: "m-doc-1", request: "D-4", option: "wide" }])
    expect(refreshed).toBe(1)
    expect(prompts).toEqual([translate("session.mission.prompt.answer", { request: "D-4", option: "wide", decision: "U3", mission: "m-doc-1" })])
    // a second answer of the same request (the other surface) is refused locally
    expect(command.canAnswer(open.id, "D-4")).toBe(false)
    expect(await command.answer(open.id, open.decision!, "narrow")).toBe(false)
    expect(calls.length).toBe(1)
    // after the poll the request is answered: no card on any surface, the answer is a feed line
    const after = buildMission(wire("answered"), "en")
    expect(after.decision).toBeNull()
    expect(after.openDecisions).toBe(0)
    expect(after.feed.find((line) => line.key === "aD-4")?.text).toBe("D-4: Wide")
  })

  test("an open request that carries supersededBy never gives a card", () => {
    const vm = buildMission(wire("open", "D-5"), "en")
    expect(vm.decision).toBeNull()
    expect(vm.openDecisions).toBe(0)
  })

  test("the label key is the row 34 key", () => {
    expect(FROM_CHAT_KEY).toBe("session.mission.decision.fromChat")
  })
})

describe("rel137 row 112 (DOM)", () => {
  test("chat card, shared answer path, superseded, Answered in chat, quote as text, last activity", async () => {
    const run = Bun.spawn(
      [
        process.execPath,
        "test",
        "--conditions=browser",
        "--preload",
        "./happydom.ts",
        "./src/pages/session/swarm/rel137-b8-chat-card.render.ts",
      ],
      { cwd: new URL("../../../../", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" },
    )
    const [output, code] = await Promise.all([new Response(run.stderr).text(), run.exited])
    if (code !== 0) throw new Error(output)
    expect(output).toContain(" 0 fail")
    expect(output).toMatch(/ [1-9][0-9]* pass/)
  }, 60_000)
})
