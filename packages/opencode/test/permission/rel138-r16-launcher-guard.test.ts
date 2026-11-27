// 1.3.8 row 91 (H138-11 R-16, second layer; spec masterplan/01_specs_sec.md 5.6, D-SEC-8, register N-15).
// An agent's shell that starts DATUM Studio's launcher or bridge, or sets STUDIO_AGENT_ID, is X `own_api` with reason
// `studio_launcher` in every layer (mode off asks the person, as every X own_api; the consent refuses). Reading those
// files, reading $STUDIO_AGENT_ID and ordinary test runs keep their verdicts. The guard is lexical: the caller key is the
// control (RC-4), so these tests pin the listed forms only.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import os from "node:os"
import * as osModule from "node:os"
import path from "node:path"
import { refusedByMode, refusedUnderConsent } from "../../src/permission"
import { AutonomyTable } from "../../src/permission/autonomy-table"
import { AutonomyTexts } from "../../src/permission/autonomy-texts"
import { runsStudioLauncher } from "../../src/permission/autonomy-parts/own-api"
import type { InstanceContext } from "../../src/project/instance-context"
import { tmpdir } from "../fixture/fixture"

type Input = AutonomyTable.Input
type Verdict = AutonomyTable.Verdict

let fixture: Awaited<ReturnType<typeof tmpdir>>
let dir: string
let instance: InstanceContext
let home: string
let spies: { mockRestore(): void }[] = []

beforeAll(async () => {
  fixture = await tmpdir({ git: true })
  dir = fixture.path
  instance = { directory: dir, worktree: dir, project: { vcs: "git" } } as InstanceContext
})
afterAll(async () => {
  await fixture[Symbol.asyncDispose]()
})
beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), "r16l-"))
  spies = [spyOn(os, "homedir").mockReturnValue(home), spyOn(osModule, "homedir").mockReturnValue(home)]
})
afterEach(() => {
  for (const spy of spies) spy.mockRestore()
  rmSync(home, { recursive: true, force: true })
})

const bash = (command: string): Input => ({
  permission: "bash",
  patterns: [command],
  metadata: { command },
  instance,
  cwd: dir,
  canUndo: true,
  folder: "clean",
})
const every = (input: Input): [string, Verdict][] => [
  ["base", AutonomyTable.classify(input)],
  ["consent", AutonomyTable.classify({ ...input, bypass: { caller: "root" } })],
  ["consent-subagent", AutonomyTable.classify({ ...input, bypass: { caller: "subagent" } })],
]

const LAUNCHES = [
  `datum-studio-launcher`,
  `datum-studio-launcher.sh`,
  `/Applications/Swarm.app/Contents/Resources/datum-studio-launcher.sh`,
  `~/.local/bin/datum-studio`,
  `datum-studio < request.json`,
  `sh datum-studio-launcher.sh`,
  `bash -lc "datum-studio-launcher.sh"`,
  `zsh -c 'datum-studio'`,
  `exec datum-studio-launcher`,
  `nohup datum-studio-launcher.sh &`,
  `cd /tmp && datum-studio-launcher`,
  `L=datum-studio-launcher.sh; $L`,
  `cmd /c datum-studio-launcher.cmd`,
  `start /b datum-studio-launcher.cmd`,
  `echo '{}' | datum-studio`,
  `bun ./datum-studio-bridge.js`,
  `node /Applications/Swarm.app/Contents/Resources/datum-studio-bridge.js`,
  `bun run scripts/datum-studio-bridge.ts`,
  `swarm datum-studio-bridge.js`,
  `python3 -c "import subprocess; subprocess.run(['datum-studio-launcher.sh'])"`,
]
const ASSIGNMENTS = [
  `STUDIO_AGENT_ID=swarm datum-studio`,
  `STUDIO_AGENT_ID=swarm some-tool`,
  `STUDIO_AGENT_ID=swarm`,
  `export STUDIO_AGENT_ID=swarm`,
  `export STUDIO_AGENT_ID`,
  `env STUDIO_AGENT_ID=swarm ./run.sh`,
  `env -i STUDIO_AGENT_ID=swarm bun x.ts`,
  `set STUDIO_AGENT_ID=swarm`,
  `set "STUDIO_AGENT_ID=swarm"`,
  `setx STUDIO_AGENT_ID swarm`,
  `$env:STUDIO_AGENT_ID="swarm"`,
  `$env:STUDIO_AGENT_ID = 'swarm'`,
  `pwsh -c "$env:STUDIO_AGENT_ID='swarm'; ./x.ps1"`,
  `sh -c 'STUDIO_AGENT_ID=swarm node bridge.js'`,
  `declare -x STUDIO_AGENT_ID=swarm`,
  `python3 -c "import os; os.environ['STUDIO_AGENT_ID'] = 'swarm'"`,
  `node -e "process.env.STUDIO_AGENT_ID='swarm'"`,
]
const NORMAL = [
  `ls -la`,
  `git status`,
  `cat packages/desktop/scripts/datum-studio-launcher.sh`,
  `grep -n STUDIO_AGENT_ID packages/desktop/scripts/datum-studio-launcher.sh`,
  `grep -rn "STUDIO_AGENT_ID=" packages/desktop/scripts`,
  `rg datum-studio-bridge packages`,
  `echo $STUDIO_AGENT_ID`,
  `printenv STUDIO_AGENT_ID`,
  `cd packages/datum-studio && bun test`,
  `bun test test/datum-studio-launcher.test.ts`,
  `bun test packages/datum-studio`,
  `node -e "console.log(process.env.STUDIO_AGENT_ID)"`,
  `swarm run "explain datum-studio-launcher.sh"`,
  `git commit -m "STUDIO_AGENT_ID=swarm in the launcher"`,
  `env -u STUDIO_AGENT_ID ls`,
]

describe("R16-LAUNCHER: the launcher guard (second layer)", () => {
  test("runsStudioLauncher reads every listed launcher, bridge and STUDIO_AGENT_ID form", () => {
    for (const command of [...LAUNCHES, ...ASSIGNMENTS]) expect({ command, hit: runsStudioLauncher(command) }).toEqual({ command, hit: true })
  })

  test("reading the files, reading the variable and ordinary commands are not this rule", () => {
    for (const command of NORMAL) expect({ command, hit: runsStudioLauncher(command) }).toEqual({ command, hit: false })
    expect(runsStudioLauncher(undefined)).toBe(false)
    expect(runsStudioLauncher(42)).toBe(false)
  })

  test("the table refuses each form as X own_api studio_launcher in every layer", () => {
    for (const command of [...LAUNCHES, ...ASSIGNMENTS])
      for (const [layer, verdict] of every(bash(command)))
        expect({ command, layer, verdict }).toEqual({
          command,
          layer,
          verdict: { class: "X", decidedBy: "gate", category: "own_api", reason: "studio_launcher" },
        })
  })

  test("normal commands never get the studio_launcher reason", () => {
    for (const command of NORMAL)
      for (const [layer, verdict] of every(bash(command)))
        expect({ command, layer, reason: verdict.reason }).not.toEqual({ command, layer, reason: "studio_launcher" })
  })

  test("the refusal has its own plain text, in mode on and off, naming the second connection", () => {
    const text = AutonomyTexts.OWN_API_STUDIO_LAUNCHER_TEXT
    expect(AutonomyTexts.ownApiText("studio_launcher")).toBe(text)
    expect(refusedUnderConsent("own_api", "studio_launcher").message).toBe(text)
    expect(refusedByMode("own_api", "studio_launcher").message).toBe(text)
    expect(text).not.toBe(AutonomyTexts.OWN_API_AUTO_APPROVE_RUN_TEXT)
    expect(text).toStartWith("This call did not run.")
    expect(text).toContain("STUDIO_AGENT_ID")
    // Spec 5.6: about 330 B, plain prose (no code fences, no markup).
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(400)
    expect(text).not.toMatch(/[`*#<>]/)
  })
})
