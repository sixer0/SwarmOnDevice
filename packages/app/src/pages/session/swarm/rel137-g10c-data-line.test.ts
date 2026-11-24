// Swarm 1.3.7 G-10c (spec G §7, acceptance 8): runs rel137-g10c-data-line.render.ts in its own process (it compiles
// Solid JSX and mocks the language context, like rel1210-p3c-drift-line.test.ts does for its render file).
import { expect, test } from "bun:test"

test("G-10c: the Mission Control data line, en and id", async () => {
  const run = Bun.spawn(
    [
      process.execPath,
      "test",
      "--conditions=browser",
      "--preload",
      "./happydom.ts",
      "./src/pages/session/swarm/rel137-g10c-data-line.render.ts",
    ],
    { cwd: new URL("../../../..", import.meta.url).pathname, stdout: "pipe", stderr: "pipe" },
  )
  const [output, code] = await Promise.all([new Response(run.stderr).text(), run.exited])
  if (code !== 0) throw new Error(output)
  expect(output).toContain(" 0 fail")
  expect(output).toContain(" 11 pass")
}, 60_000)
