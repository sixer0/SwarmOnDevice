// Swarm 1.3.7 row 151 (B8, spec SB2 2.6): the Mission Control decision card in the chat composer region.
// The DOM half (rel137-b8-composer-card.render.ts) runs in a child process (browser conditions + Solid JSX transform),
// the rel137-b8-chat-card pattern. This half pins the session page wiring: one shared controller, mounted after the
// row 80 alerts mount, handed to the composer region controller, which passes it through to the region.
import { describe, expect, test } from "bun:test"

const read = (path: string) => Bun.file(new URL(path, import.meta.url)).text()

describe("rel137 row 151 (wiring)", () => {
  test("session.tsx creates one decision controller per page, after the alerts mount, and gives it to the composer", async () => {
    const page = await read("../../session.tsx")
    expect(page.match(/createMissionCommand\(/g)?.length).toBe(1)
    const alerts = page.indexOf("useMissionAlerts({")
    const shared = page.indexOf("createMissionCommand(")
    expect(alerts).toBeGreaterThan(0)
    expect(shared).toBeGreaterThan(alerts)
    // the card reads the linked mission the poll holds, and stays away while the Agents view shows the panel card
    expect(page).toContain('sessionMap.opened() && sessionMap.view.filter === "agents",')
    expect(page).toContain("chatDecisionOf(")
    expect(page.match(/missions: composerMissions,/g)?.length).toBe(1)
    // IP-3c (C46), 1.3.8 row 103 (SR-18): the panel mount and the composer get the same controller at construction,
    // never by assigning to the props object afterwards (MissionCommand reads it once)
    expect(page).not.toContain("missions.shared =")
    const passed = [...page.matchAll(/shared: missionShared,/g)].map((m) => m.index ?? -1)
    expect(passed.length).toBe(2)
    for (const at of passed) expect(at).toBeGreaterThan(shared)
    const mc = await read("../swarm/mission-control.tsx")
    expect(mc).toContain("shared?: SharedMissionCommand")
    expect(mc).toContain("shared={props.shared}")
    // IP-3c (row 113 request): the composer marker counts the linked missions' open requests and opens the Agents view
    expect(page).toContain("missionDecisions: () => (missionControl.available ? missionDecisionsWaiting(missionControl.state) : 0),")
    const open = page.indexOf("openMissionDecisions: () => {")
    expect(open).toBeGreaterThan(0)
    expect(page.slice(open, open + 120)).toContain('sessionMap.setFilter("agents")')
  })

  test("the region controller passes `missions` through and the region renders the compact card above the question dock", async () => {
    const controller = await read("./session-composer-region-controller.ts")
    expect(controller).toContain("missions?: SessionComposerMissions")
    expect(controller).toContain("missions: input.missions,")
    const region = await read("./session-composer-region.tsx")
    expect(region.match(/<MissionDecisionCard/g)?.length).toBe(1)
    expect(region.indexOf("<MissionDecisionCard")).toBeLessThan(region.indexOf("<SessionQuestionDock"))
    expect(region).toContain("compact")
  })
})

describe("rel137 row 151 (DOM)", () => {
  test("card shown above the question dock, shared answer locks the panel, superseded and no request give none", async () => {
    const run = Bun.spawn(
      [
        process.execPath,
        "test",
        "--conditions=browser",
        "--preload",
        "./happydom.ts",
        "./src/pages/session/composer/rel137-b8-composer-card.render.ts",
      ],
      { cwd: new URL("../../../../", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" },
    )
    const [output, code] = await Promise.all([new Response(run.stderr).text(), run.exited])
    if (code !== 0) throw new Error(output)
    expect(output).toContain(" 0 fail")
    expect(output).toMatch(/ [1-9][0-9]* pass/)
  }, 60_000)
})
