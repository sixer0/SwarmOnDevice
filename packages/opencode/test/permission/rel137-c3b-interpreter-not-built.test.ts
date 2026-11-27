// 1.3.7 row 38 (spec C 4.4 "C3b", security ruling (a), R-15): the narrow interpreter form `python3 -I -m json.tool <file>`
// is NOT built in 1.3.7. This pin proves the read roles (`READ_SHELL_ROLES`) still cannot run it, nor any other python3
// form: `cat`, `head` and `sed` already show JSON, and a general interpreter in the auto-allowed read class would make its
// whole start-up path (`site`, `.pth` files, the `PATH`-chosen binary) trusted code. If C3b is ever built, it needs the
// ruling's minimum conditions (`-S` mandatory, a root-owned interpreter outside the project) and this pin is rewritten on
// purpose. Home is a fresh mkdtemp folder; every file is synthetic.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import os from "node:os"
import * as osModule from "node:os"
import path from "node:path"
import { AutonomyTable } from "../../src/permission/autonomy-table"
import type { InstanceContext } from "../../src/project/instance-context"
import { tmpdir } from "../fixture/fixture"

let fixture: Awaited<ReturnType<typeof tmpdir>>
let dir: string
let instance: InstanceContext
let home: string
let spies: { mockRestore(): void }[] = []

beforeAll(async () => {
  fixture = await tmpdir({ git: true })
  dir = fixture.path
  instance = { directory: dir, worktree: dir, project: { vcs: "git" } } as InstanceContext
  // The fixture sets keys `GitGuard` refuses (as in rel127-u4-read-class.test.ts), so the control look is vetted here.
  execFileSync("git", ["config", "--unset", "core.fsmonitor"], { cwd: dir })
  execFileSync("git", ["config", "--unset", "commit.gpgsign"], { cwd: dir })
  writeFileSync(path.join(dir, "data.json"), '{"a": 1}\n')
  home = mkdtempSync(path.join(os.tmpdir(), "c3b-"))
  spies = [spyOn(os, "homedir").mockReturnValue(home), spyOn(osModule, "homedir").mockReturnValue(home)]
})
afterAll(async () => {
  for (const spy of spies) spy.mockRestore()
  rmSync(home, { recursive: true, force: true })
  await fixture[Symbol.asyncDispose]()
})

const call = (agent: string, command: string) => ({ agent, permission: "bash", metadata: { command, workdir: dir } })

// The C3b form itself, the form the ruling would require if overridden (`-S`), and the near variants an agent would try.
const INTERPRETER_FORMS = [
  "python3 -I -m json.tool data.json",
  "python3 -I -S -m json.tool data.json",
  "python3 -IS -m json.tool data.json",
  "python3 -m json.tool data.json",
  "python3 -I -m json.tool --sort-keys data.json",
  "/usr/bin/python3 -I -m json.tool data.json",
  "rtk python3 -I -m json.tool data.json",
  "cat data.json | python3 -I -m json.tool",
  "python3 -I -m json.tool < data.json",
  "python -I -m json.tool data.json",
  "python3 -c 'print(1)'",
  "python3",
]

test("read_class_python3_json_tool_still_refused", () => {
  // Control: the role's ordinary JSON look still passes, so a refusal below is the interpreter's, not the fixture's.
  for (const agent of AutonomyTable.READ_SHELL_ROLES)
    expect(AutonomyTable.readRoleRefuses(call(agent, "cat data.json"), instance)).toBe(false)

  expect(AutonomyTable.READ_SHELL_COMMANDS.has("python3")).toBe(false)
  expect(AutonomyTable.READ_SHELL_COMMANDS.has("python")).toBe(false)
  for (const command of INTERPRETER_FORMS) {
    expect({ command, readOnly: AutonomyTable.isReadOnlyShell(command, dir, instance) }).toEqual({ command, readOnly: false })
    for (const agent of AutonomyTable.READ_SHELL_ROLES)
      expect({ agent, command, refused: AutonomyTable.readRoleRefuses(call(agent, command), instance) }).toEqual({
        agent,
        command,
        refused: true,
      })
  }
})
