// Swarm 1.3.7 row 152 (B3, SEC R-11, RC-11): a mission reopened from the person's chat words shows a feed line
// "Reopened from chat: <quote>" so the reopen is never hidden from the person.
// Model half here; the DOM half (rel137-b3-reopened.render.ts) runs in a child process (browser conditions + Solid
// JSX transform), the rel137-b8-chat-card pattern.
import { describe, expect, test } from "bun:test"
import { buildMission, type MissionGetWire } from "./mission-model"
import { fixture } from "./mission-deliverables.fixture"

const QUOTE = `please fix chapter 2 <img src=x onerror="alert(1)">`

/** A done mission reopened to draft: extension seq 1 opened by U3. `chat` = proved by the person's chat words. */
function reopened(input: { chat?: boolean; provenanceOnly?: boolean; decision?: boolean } = {}): MissionGetWire {
  const out = fixture()
  out.messages = []
  out.mission.status = "draft"
  out.mission.extensions = [
    {
      seq: 1,
      kind: "revise",
      decision: "U3",
      reason: "agent-written reason",
      ...(input.chat && !input.provenanceOnly ? { message: "msg_7" } : {}),
      outcome: "open",
      openedAt: "2026-11-23T09:00:00Z",
    },
  ]
  if (input.decision !== false) {
    out.mission.decisions = [
      {
        id: "U3",
        by: "user",
        text: `Person asked to revise the mission: "${QUOTE}"`,
        ...(input.chat ? { provenance: "chat" } : {}),
      },
    ]
  }
  return out
}

describe("rel137 row 152 (model): reopened-from-chat feed line", () => {
  test("a chat-proved reopen gives one owner line with the person's words as the quote", () => {
    const vm = buildMission(reopened({ chat: true }), "en")
    const lines = vm.feed.filter((line) => line.reopened)
    expect(lines.length).toBe(1)
    expect(lines[0]).toMatchObject({ key: "x1", from: "owner", to: "controller", quote: QUOTE, at: "2026-11-23T09:00:00Z" })
  })

  test("provenance chat alone (no message id) still counts as a chat reopen", () => {
    const vm = buildMission(reopened({ chat: true, provenanceOnly: true }), "en")
    expect(vm.feed.filter((line) => line.reopened).length).toBe(1)
  })

  test("an attested reopen (Mission Control) gives no 'from chat' line", () => {
    const vm = buildMission(reopened({ chat: false }), "en")
    expect(vm.feed.some((line) => line.reopened)).toBe(false)
  })

  test("1.3.6 data (no extensions) gives no reopened line and the same feed as before", () => {
    const plain = fixture()
    const vm = buildMission(plain, "en")
    expect(vm.feed.some((line) => line.reopened)).toBe(false)
    expect(vm.feed.some((line) => line.key.startsWith("x"))).toBe(false)
  })

  test("a decision text that does not follow the host form is shown whole, never dropped", () => {
    const w = reopened({ chat: true })
    w.mission.decisions![0]!.text = "keep going"
    expect(buildMission(w, "en").feed.find((line) => line.reopened)?.quote).toBe("keep going")
  })
})

describe("rel137 row 152 (DOM)", () => {
  test("line shows for a reopened mission, quote markup is inert, absent for 1.3.6 data", async () => {
    const run = Bun.spawn(
      [
        process.execPath,
        "test",
        "--conditions=browser",
        "--preload",
        "./happydom.ts",
        "./src/pages/session/swarm/rel137-b3-reopened.render.ts",
      ],
      { cwd: new URL("../../../../", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" },
    )
    const [output, code] = await Promise.all([new Response(run.stderr).text(), run.exited])
    if (code !== 0) throw new Error(output)
    expect(output).toContain(" 0 fail")
    expect(output).toMatch(/ [1-9][0-9]* pass/)
  }, 60_000)
})
