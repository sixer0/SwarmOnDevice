// 1.3.7 row G-P1 (delta placement P-8): the rehome route answers `moved.register` / `planned.register` and
// `registerReason` (declared in ProjectRehomeMoved / ProjectRehomePlanned; undeclared, the encoder drops them, as
// `renamed` in 1.2.9 row 43), and the route's `finding` port fails closed when the built-in DATUM Studio is not
// connected (journal warning, the move stays complete).
// HOME is a fresh temp folder (os.homedir stubbed); the real Default Project and memory stores are never touched.
// Run: cd packages/opencode && bun test test/project/rel137-g-p1-register-carry-route.test.ts
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Global } from "@opencode-ai/core/global"
// The server first: its import graph settles the permission modules' load order (as in rel129-b04-rehome-renamed).
import { Server } from "../../src/server/server"
import { DesktopNonce } from "../../src/server/desktop-nonce"
import { setRehomeDecisionForTests } from "../../src/server/routes/instance/httpapi/handlers/project"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances } from "../fixture/fixture"

const NONCE = "g-p1-nonce-0123456789abcdefghijklmnopqrst"
const HEADER = "x-swarm-desktop-nonce"
const MISSION = "2026-11-24_g-p1-route"
const GROUP = "Lumen"

const app = () => Server.Default().app

let home = ""
let homeSpy: ReturnType<typeof spyOn> | undefined
let rootEnv: string | undefined
let R = ""
let case_ = 0

beforeAll(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "rh137p1r-")))
  homeSpy = spyOn(os, "homedir").mockReturnValue(home)
  rootEnv = process.env.SWARM_DEFAULT_PROJECT_DIR
})
afterAll(async () => {
  homeSpy?.mockRestore()
  if (rootEnv === undefined) delete process.env.SWARM_DEFAULT_PROJECT_DIR
  else process.env.SWARM_DEFAULT_PROJECT_DIR = rootEnv
  await fs.rm(home, { recursive: true, force: true })
})

const journalDir = () => path.join(Global.Path.data, "rehome")

beforeEach(async () => {
  case_ += 1
  R = path.join(home, `case-${case_}`, "Documents", "Default Project")
  await fs.mkdir(path.join(R, "docs", MISSION, "report"), { recursive: true })
  await fs.writeFile(path.join(R, "docs", MISSION, "report", "report.md"), "# Route\n")
  await fs.mkdir(path.join(R, "docs", "00_register", "digests"), { recursive: true })
  await fs.writeFile(path.join(R, "docs", "00_register", "sources.md"), "# Sources\n")
  await fs.mkdir(path.join(R, GROUP, ".swarm"), { recursive: true })
  await fs.mkdir(path.join(R, GROUP, "docs"), { recursive: true })
  await fs.writeFile(
    path.join(R, GROUP, ".swarm", "group.json"),
    JSON.stringify({ version: 1, name: GROUP, kind: "product", created: 1787000000000 }) + "\n",
  )
  await fs.writeFile(path.join(R, "swarm.json"), JSON.stringify({ formatter: false, lsp: false }))
  process.env.SWARM_DEFAULT_PROJECT_DIR = R
  DesktopNonce.set(NONCE)
  setRehomeDecisionForTests(async () => ({
    status: "answered",
    topic: "project-placement",
    option: "join",
    by: "user",
    attested: true,
    group: GROUP,
    proposal: undefined,
  }))
})
afterEach(async () => {
  DesktopNonce.set(undefined)
  setRehomeDecisionForTests(undefined)
  await fs.rm(journalDir(), { recursive: true, force: true })
  await disposeAllInstances()
  await resetDatabase()
})

const move = (extra: Record<string, unknown> = {}) =>
  app().request("/project/rehome", {
    method: "POST",
    headers: { "x-opencode-directory": R, "content-type": "application/json", [HEADER]: NONCE },
    body: JSON.stringify({
      missionId: MISSION,
      from: R,
      to: path.join(R, GROUP),
      sessions: [],
      approvalRef: "D-1",
      approvalMission: MISSION,
      ...extra,
    }),
  })

describe("G-P1 rehome route: register reply fields", () => {
  test("the dry run answers planned.register and the move answers moved.register carried", async () => {
    const dry = await move({ dryRun: true })
    expect(dry.status).toBe(200)
    expect(((await dry.json()) as { planned: Record<string, unknown> }).planned.register).toBe("carried")
    const response = await move()
    expect(response.status).toBe(200)
    const json = (await response.json()) as { journalId: string; moved: Record<string, unknown> }
    expect(json.moved).toEqual({ folder: true, notes: 0, sessions: 0, register: "carried" })
    expect(await fs.readFile(path.join(R, GROUP, "docs", "00_register", "sources.md"), "utf8")).toBe("# Sources\n")
  })

  test("a group with its own register: skipped target_exists; no Studio, so the finding is a journal warning", async () => {
    await fs.mkdir(path.join(R, GROUP, "docs", "00_register"))
    const response = await move()
    expect(response.status).toBe(200)
    const json = (await response.json()) as { journalId: string; moved: Record<string, unknown> }
    expect(json.moved).toMatchObject({ register: "skipped", registerReason: "target_exists" })
    const journal = JSON.parse(await fs.readFile(path.join(journalDir(), `${json.journalId}.json`), "utf8")) as {
      state: string
      warnings?: string[]
    }
    expect(journal.state).toBe("complete")
    expect(journal.warnings?.some((line) => line.startsWith("register finding: not recorded ("))).toBe(true)
  }, 15000)
})
