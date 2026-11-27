import { expect, test } from "bun:test"

// Swarm 1.3.7 row 113 (B8). Separate process: the render registers a Solid JSX loader for app/src .tsx files, which
// would otherwise reach every other file in this run.
test("composer marker: N decisions waiting in the existing slot, hidden at zero, superseded not counted", async () => {
  const run = Bun.spawn(
    [
      process.execPath,
      "test",
      "--conditions=browser",
      "--preload",
      "./happydom.ts",
      "./test-browser/rel137-b8-composer-marker.render.ts",
    ],
    { cwd: new URL("..", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" },
  )
  const [output, code] = await Promise.all([new Response(run.stderr).text(), run.exited])
  if (code !== 0) throw new Error(output)
  expect(output).toContain(" 0 fail")
}, 60_000)

test("session-ui is not edited for the marker: the slot is still the 1.3.6 autonomy marker", async () => {
  const tray = await Bun.file(
    new URL("../../session-ui/src/v2/components/prompt-input/index.tsx", import.meta.url),
  ).text()
  expect(tray).toContain('data-action="prompt-autonomy-marker"')
  expect(tray).not.toContain("missionDecisions")
})
