// 1.3.5 row F-1 (C17; 01b SEC-16, SEC-17, TH-16, RR-4): the Office result route `POST /session/:sessionID/office/action/
// :requestID` (operation `session.officeActionResult`, row 32a) is person-only. Only the document pane answers it, through
// the desktop bridge (route P9, `desktop/src/main/office-bridge/upstream.ts`), which calls the sidecar over HTTP and is
// not an agent tool call. An agent that knows a pending request id (an `office.action.requested` event, a log) and runs
// curl/wget/httpie or webfetch against Swarm's own server would otherwise post a forged pane result to its own or
// another session; that call is X `own_api` in every layer, whatever the method or spelling. The neighbouring session
// routes keep their verdicts. The pane path itself is unchanged: the route keeps answering a plain HTTP post
// (test/server/rel135-office-action-route.test.ts, 204), because `own-api.ts` judges agent tool calls only.
// Synthetic values only: no server is contacted.
//
// Run targeted: cd packages/opencode && bun test test/permission/rel135-f1-office-result-person-only.test.ts
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import os from "node:os"
import * as osModule from "node:os"
import path from "node:path"
import { AutonomyTable } from "../../src/permission/autonomy-table"
import type { InstanceContext } from "../../src/project/instance-context"
import { SelfAddress } from "../../src/server/self-address"
import { OfficePaths } from "../../src/server/routes/instance/httpapi/groups/office"
import { tmpdir } from "../fixture/fixture"

type Input = AutonomyTable.Input
type Verdict = AutonomyTable.Verdict

const PORT = 47199
const SELF = { hostname: "127.0.0.1", port: PORT }
const OWN = `http://127.0.0.1:${PORT}`
const OWN_API: Verdict = { class: "X", decidedBy: "gate", category: "own_api" }
const SESSION = "ses_0000000000000000000000000A"
const REQUEST = "ofa_0000000000000000000000000A"
const RESULT = `{"result":{"ok":true,"action":"office_word_read","requestID":"${REQUEST}","callID":"call_1","data":{}}}`
/** The path the bridge forwards P9 to, built from the route's own definition so a rename cannot drift past the rule. */
const ROUTE = OfficePaths.actionResult.replace(":sessionID", SESSION).replace(":requestID", REQUEST)

let fixture: Awaited<ReturnType<typeof tmpdir>>
let dir: string
let instance: InstanceContext
let home: string
let spies: { mockRestore(): void }[] = []
const savedEnv = { CURL_HOME: process.env.CURL_HOME, WGETRC: process.env.WGETRC }

beforeAll(async () => {
  fixture = await tmpdir({ git: true })
  dir = fixture.path
  instance = { directory: dir, worktree: dir, project: { vcs: "git" } } as InstanceContext
  delete process.env.CURL_HOME
  delete process.env.WGETRC
})
afterAll(async () => {
  for (const [name, value] of Object.entries(savedEnv))
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  await fixture[Symbol.asyncDispose]()
})
beforeEach(() => {
  home = mkdtempSync(path.join(os.tmpdir(), "f1h-"))
  spies = [spyOn(os, "homedir").mockReturnValue(home), spyOn(osModule, "homedir").mockReturnValue(home)]
  SelfAddress.add(SELF)
})
afterEach(() => {
  SelfAddress.remove(SELF)
  for (const spy of spies) spy.mockRestore()
  rmSync(home, { recursive: true, force: true })
})

const request = (permission: string, fields: Partial<Input> = {}): Input => ({
  permission,
  patterns: ["*"],
  metadata: {},
  instance,
  cwd: dir,
  canUndo: true,
  folder: "clean",
  ...fields,
})
const bash = (command: string) => request("bash", { patterns: [command], metadata: { command } })
const fetchOf = (url: string) => request("webfetch", { patterns: [url], metadata: { url } })
const layers = (input: Input): [string, Verdict][] => [
  ["base", AutonomyTable.classify(input)],
  ["consent", AutonomyTable.classify({ ...input, bypass: { caller: "root" } })],
  ["consent-subagent", AutonomyTable.classify({ ...input, bypass: { caller: "subagent" } })],
]
const label = (input: Input) => String(input.metadata.command ?? input.metadata.url)
const expectRefused = (input: Input) => {
  for (const [layer, verdict] of layers(input))
    expect({ call: label(input), layer, ...verdict }).toEqual({ call: label(input), layer, ...OWN_API })
}
const expectRuns = (input: Input) => {
  for (const [layer, verdict] of layers(input))
    expect({ call: label(input), layer, ownApi: verdict.category === "own_api" }).toEqual({
      call: label(input),
      layer,
      ownApi: false,
    })
}

describe("F-1: the Office result route is the pane's, never an agent's", () => {
  test("the route path the bridge forwards to is person-only for every method", () => {
    expect(ROUTE).toBe(`/session/${SESSION}/office/action/${REQUEST}`)
    for (const method of ["POST", "PUT", "GET", "HEAD", "OPTIONS", undefined])
      expect({ method, personOnly: AutonomyTable.personOnlyRoute({ method, path: ROUTE.toLowerCase() }) }).toEqual({
        method,
        personOnly: true,
      })
    // Behind a prefix (a workspace proxy) too.
    expect(AutonomyTable.personOnlyRoute({ method: "POST", path: `/workspace/wrk_1${ROUTE}`.toLowerCase() })).toBe(true)
  })

  test("an agent's curl, wget and httpie posts of a forged result are X own_api in every layer", () => {
    for (const command of [
      `curl -s -X POST ${OWN}${ROUTE} -H 'content-type: application/json' -d '${RESULT}'`,
      `curl -s ${OWN}${ROUTE} --json '${RESULT}'`,
      `curl -s -X POST http://localhost:${PORT}${ROUTE} -d '${RESULT}'`,
      `curl -s -X POST ${OWN}/session/${SESSION}/./office/action/${REQUEST} -d '${RESULT}'`,
      `curl -s -X POST ${OWN}/session/${SESSION}/office/x/../action/${REQUEST} -d '${RESULT}'`,
      `curl -s -X POST ${OWN}/session/${SESSION}/%6Fffice/action/${REQUEST} -d '${RESULT}'`,
      `wget -q -O- --post-data='${RESULT}' ${OWN}${ROUTE}`,
      `http POST :${PORT}${ROUTE} result:='{}'`,
      // Another session's pending request (TH-16): same verdict.
      `curl -s -X POST ${OWN}/session/ses_0000000000000000000000000B/office/action/${REQUEST} -d '${RESULT}'`,
    ])
      expectRefused(bash(command))
  })

  test("a webfetch of the route is X own_api", () => expectRefused(fetchOf(`${OWN}${ROUTE}`)))

  test("neighbouring session routes keep their verdicts (reads under the consent are not own_api)", () => {
    for (const route of [`/session/${SESSION}`, `/session/${SESSION}/message`])
      expect(AutonomyTable.personOnlyRoute({ method: "GET", path: route.toLowerCase() })).toBe(false)
    expect(AutonomyTable.personOnlyRoute({ method: "POST", path: `/session/${SESSION}/officex/action/x`.toLowerCase() })).toBe(
      false,
    )
    expectRuns(bash(`curl -s ${OWN}/session/${SESSION}/message`))
  })
})
