// 1.3.7 row G-12c: threat R-G13 (the register carry follows a link or overwrites) end to end, delta placement section 4
// N-1, N-3, N-5 plus the special file of P-2 (N-6): POST /project/rehome on the real server, the real rehome module and
// the real `finding` port of handlers/project.ts, talking to a built-in DATUM Studio whose mission tools and store are
// the real ones (studio-stub.ts; only the stdio transport stands in for the bridge + host).
//
// Expected (P-2, P-8, U15 PD-2): the mission still moves, the carry is skipped with its reason, nothing is read through
// a link or written under the group's own register, and Studio records the finding `rehome-register-<journalId>` on the
// mission's first row in plan order. N-5 (a WAL that stays non-empty) rolls the move back at step `register`, the origin
// unchanged, no copy left, no finding.
//
// ISSUE G-P1-2 (delta A-1): the actor Studio records for the finding is read back from the mission's `finding` event.
//
// HOME is a fresh temp folder (os.homedir stubbed); the real Default Project, memory stores and Studio are never touched.
// Run: cd packages/opencode && bun test test/project/rel137-g-12c/carry-e2e.test.ts
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Global } from "@opencode-ai/core/global"
// The server first: its import graph settles the permission modules' load order (as in rel129-b04-rehome-renamed).
import { Server } from "../../../src/server/server"
import { DesktopNonce } from "../../../src/server/desktop-nonce"
import { setRehomeDecisionForTests } from "../../../src/server/routes/instance/httpapi/handlers/project"
import { DatumStudioMcp } from "../../../src/mcp/datum-studio"
import { Config } from "../../../src/config/config"
import { AppRuntime } from "../../../src/effect/app-runtime"
import { resetDatabase } from "../../fixture/db"
import { disposeAllInstances } from "../../fixture/fixture"

const NONCE = "g-12c-nonce-0123456789abcdefghijklmnopqrs"
const HEADER = "x-swarm-desktop-nonce"
const MISSION = "2026-11-24_g-12c-carry"
const GROUP = "Lumen"
const REG = path.join("docs", "00_register")
const LAUNCHER = path.join(import.meta.dir, "studio-stub-launcher.sh")
const DB = Buffer.concat([Buffer.from("SQLite format 3\0"), Buffer.alloc(4080, 7)])

const app = () => Server.Default().app

let home = ""
let homeSpy: ReturnType<typeof spyOn> | undefined
let currentSpy: ReturnType<typeof spyOn> | undefined
let rootEnv: string | undefined
let base = ""
let R = ""
let G = ""
let out = ""
let case_ = 0

// ISSUE G-V2F F-1 (G-V2 I-1): the global config layer is memoized process-wide (core memoMap) and caches loadGlobal
// with an infinite TTL, so DatumStudioMcp.current() is read only on the first load. In the full opencode run an earlier
// file has already loaded it with no built-in entry, the stub is never spawned and /mcp never reports "connected".
// Drop that cache once the spy is in place, and again after restoring it, so neither this file's entry nor an earlier
// file's absence of one leaks across the file boundary.
const invalidateGlobalConfig = () => AppRuntime.runPromise(Config.Service.use((config) => config.invalidate()))

beforeAll(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "rh137g12c-")))
  homeSpy = spyOn(os, "homedir").mockReturnValue(home)
  // The built-in entry is in effect (as in the app's utility process): DatumStudioMcp.entry(LAUNCHER), agent "swarm".
  currentSpy = spyOn(DatumStudioMcp, "current").mockReturnValue({ kind: "available", launcher: LAUNCHER })
  rootEnv = process.env.SWARM_DEFAULT_PROJECT_DIR
  process.env.G12C_BUN = process.execPath
  await invalidateGlobalConfig()
})
afterAll(async () => {
  homeSpy?.mockRestore()
  currentSpy?.mockRestore()
  await invalidateGlobalConfig()
  if (rootEnv === undefined) delete process.env.SWARM_DEFAULT_PROJECT_DIR
  else process.env.SWARM_DEFAULT_PROJECT_DIR = rootEnv
  for (const name of ["G12C_BUN", "G12C_STORE", "G12C_MISSION", "G12C_PROJECT", "G12C_OUT"]) delete process.env[name]
  await fs.rm(home, { recursive: true, force: true })
})

const journalDir = () => path.join(Global.Path.data, "rehome")
const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex")
const exists = (target: string) => fs.lstat(target).then(() => true, () => false)

/** Every path under `dir` with its kind and content hash (files), link target, or "S" (special). */
async function treeHash(dir: string) {
  const lines: string[] = []
  const walk = async (current: string) => {
    for (const entry of (await fs.readdir(current, { withFileTypes: true })).toSorted((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = path.join(current, entry.name)
      const rel = path.relative(dir, full)
      if (entry.isSymbolicLink()) lines.push(`L ${rel} ${await fs.readlink(full)}`)
      else if (entry.isDirectory()) {
        lines.push(`D ${rel}`)
        await walk(full)
      } else if (entry.isFile()) lines.push(`F ${rel} ${sha(await fs.readFile(full))}`)
      else lines.push(`S ${rel}`)
    }
  }
  await walk(dir)
  return sha(lines.join("\n"))
}

beforeEach(async () => {
  case_ += 1
  base = path.join(home, `case-${case_}`)
  R = path.join(base, "Documents", "Default Project")
  G = path.join(R, GROUP)
  await fs.mkdir(path.join(R, "docs", MISSION, "report"), { recursive: true })
  await fs.writeFile(path.join(R, "docs", MISSION, "report", "report.md"), "# Carry\n")
  const reg = path.join(R, REG)
  await fs.mkdir(path.join(reg, "digests"), { recursive: true })
  await fs.mkdir(path.join(reg, "data"), { recursive: true })
  await fs.writeFile(path.join(reg, "sources.md"), "# Sources\n")
  await fs.writeFile(path.join(reg, "digests", "s1.md"), "digest of S1\n")
  await fs.writeFile(path.join(reg, "data", "project.sqlite"), DB)
  await fs.mkdir(path.join(G, ".swarm"), { recursive: true })
  await fs.mkdir(path.join(G, "docs"), { recursive: true })
  await fs.writeFile(
    path.join(G, ".swarm", "group.json"),
    JSON.stringify({ version: 1, name: GROUP, kind: "product", created: 1787000000000 }) + "\n",
  )
  await fs.writeFile(path.join(R, "swarm.json"), JSON.stringify({ formatter: false, lsp: false }))
  // One scratch Studio store per case; the stub child of this case's instance reads these at spawn.
  out = path.join(base, "studio-calls.jsonl")
  process.env.G12C_STORE = path.join(base, "studio-store")
  process.env.G12C_MISSION = MISSION
  process.env.G12C_PROJECT = R
  process.env.G12C_OUT = out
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

const headers = () => ({ "x-opencode-directory": R, "content-type": "application/json", [HEADER]: NONCE })

/** Starts the instance's MCP state so the built-in Studio is connected before the move (the port waits 5 s at most). */
async function connectStudio() {
  const deadline = Date.now() + 20_000
  while (Date.now() < deadline) {
    const response = await app().request("/mcp", { headers: headers() })
    const status = ((await response.json()) as Record<string, { status?: string }>)[DatumStudioMcp.DATUM_STUDIO_MCP]
    if (status?.status === "connected") return
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error("built-in Studio stub did not connect")
}

const move = () =>
  app().request("/project/rehome", {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({
      missionId: MISSION,
      from: R,
      to: G,
      sessions: [],
      approvalRef: "D-1",
      approvalMission: MISSION,
    }),
  })

type Recorded = {
  args: { mission: string; finding: Record<string, unknown> }
  agentId: string
  isError: boolean
  result: Record<string, unknown>
  events: Array<Record<string, unknown>>
}
const recorded = async (): Promise<Recorded[]> =>
  (await exists(out)) ? (await fs.readFile(out, "utf8")).trim().split("\n").filter(Boolean).map((line) => JSON.parse(line)) : []

const title = (words: string) =>
  `Register proyek tidak ikut dipindah ke grup ${GROUP}: ${words}. Misi ini kini memakai docs/00_register milik grup; register asal tetap di folder asal.`

/** The move completed with the carry skipped for `reason`, and Studio holds the finding (actor read back). */
async function skippedWithFinding(reason: string, words: string) {
  await connectStudio()
  const response = await move()
  const json = (await response.json()) as { journalId: string; moved: Record<string, unknown> }
  expect(response.status).toBe(200)
  expect(json.moved).toMatchObject({ folder: true, register: "skipped", registerReason: reason })
  expect(await exists(path.join(G, "docs", MISSION, "report", "report.md"))).toBe(true)
  expect(await exists(path.join(R, "docs", MISSION))).toBe(false)
  const journal = JSON.parse(await fs.readFile(path.join(journalDir(), `${json.journalId}.json`), "utf8")) as {
    state: string
    warnings?: string[]
  }
  expect(journal.state).toBe("complete")
  expect(journal.warnings ?? []).not.toContainEqual(expect.stringMatching(/^register finding: not recorded/))
  const calls = await recorded()
  expect(calls.length).toBe(1)
  const call = calls[0]!
  expect(call.isError).toBe(false)
  expect(call.args).toEqual({
    mission: MISSION,
    finding: {
      id: `rehome-register-${json.journalId}`,
      severity: "medium",
      title: title(words),
      sourceRow: "2",
      ownerRow: "2",
      status: "open",
      evidence: `rehome journal ${json.journalId}, reason ${reason}`,
    },
  })
  expect(call.events.length).toBe(1)
  expect(call.events[0]).toMatchObject({ verb: "finding", actor: "swarm" })
  return { json, call }
}

describe("G-12c R-G13 end to end: the mission moves, the carry is skipped, Studio holds the finding", () => {
  test("N-1: R/docs/00_register is a link out of R: skipped (link), nothing read or copied through it", async () => {
    const outside = path.join(base, "outside")
    await fs.mkdir(outside)
    await fs.writeFile(path.join(outside, "secret.md"), "not for the group\n")
    const before = await treeHash(outside)
    await fs.rm(path.join(R, REG), { recursive: true })
    await fs.symlink(outside, path.join(R, REG))
    const { call } = await skippedWithFinding("link", "register asal berisi tautan")
    expect(await exists(path.join(G, REG))).toBe(false)
    expect(await treeHash(outside)).toBe(before)
    expect((await fs.lstat(path.join(R, REG))).isSymbolicLink()).toBe(true)
    // ISSUE G-P1-2 settled: the actor is the built-in agent id the OC server's client carries.
    console.log(`G-12c finding event: ${JSON.stringify(call.events[0])} (session agent ${call.agentId})`)
    expect(call.agentId).toBe("swarm")
  }, 60_000)

  test("N-3: the group has its own register (folder): skipped (target_exists), nothing written under it", async () => {
    await fs.mkdir(path.join(G, REG))
    await fs.writeFile(path.join(G, REG, "sources.md"), "# The group's own sources\n")
    const own = await treeHash(path.join(G, REG))
    const origin = await treeHash(path.join(R, REG))
    await skippedWithFinding("target_exists", "grup sudah punya register sendiri")
    expect(await treeHash(path.join(G, REG))).toBe(own)
    expect(await treeHash(path.join(R, REG))).toBe(origin)
  }, 60_000)

  test("N-3: G/docs/00_register is a link to elsewhere: skipped (target_exists), the link and its target untouched", async () => {
    const elsewhere = path.join(base, "elsewhere")
    await fs.mkdir(elsewhere)
    await fs.writeFile(path.join(elsewhere, "keep.md"), "keep\n")
    await fs.symlink(elsewhere, path.join(G, REG))
    const before = await treeHash(elsewhere)
    await skippedWithFinding("target_exists", "grup sudah punya register sendiri")
    expect(await treeHash(elsewhere)).toBe(before)
    expect((await fs.lstat(path.join(G, REG))).isSymbolicLink()).toBe(true)
  }, 60_000)

  test("special file (N-6): a FIFO in the register: skipped (special_file), never opened", async () => {
    const made = spawnSync("mkfifo", [path.join(R, REG, "digests", "pipe")])
    expect(made.status).toBe(0)
    await skippedWithFinding("special_file", "register asal berisi berkas khusus")
    expect(await exists(path.join(G, REG))).toBe(false)
    expect((await fs.lstat(path.join(R, REG, "digests", "pipe"))).isFIFO()).toBe(true)
  }, 60_000)
})

describe("G-12c R-G13 end to end: a busy data file rolls the move back", () => {
  test("N-5: project.sqlite-wal non-empty for the whole window: 409 REHOME_ROLLED_BACK, origin unchanged, no copy, no finding", async () => {
    await fs.writeFile(path.join(R, REG, "data", "project.sqlite-wal"), "pending page")
    const origin = await treeHash(path.join(R, REG))
    await connectStudio()
    const response = await move()
    const json = (await response.json()) as { data?: { code?: string } }
    expect(`${response.status} ${json.data?.code}`).toBe("409 REHOME_ROLLED_BACK")
    expect(await treeHash(path.join(R, REG))).toBe(origin)
    expect(await exists(path.join(G, REG))).toBe(false)
    expect(await exists(path.join(R, "docs", MISSION, "report", "report.md"))).toBe(true)
    expect(await exists(path.join(G, "docs", MISSION))).toBe(false)
    const journals = (await fs.readdir(journalDir())).filter((name) => name.endsWith(".json"))
    expect(journals.length).toBe(1)
    const journal = JSON.parse(await fs.readFile(path.join(journalDir(), journals[0]!), "utf8")) as {
      state: string
      warnings?: string[]
    }
    expect(journal.state).toBe("rolled_back")
    expect(journal.warnings).toContain("register: data file busy")
    expect(await recorded()).toEqual([])
  }, 60_000)
})
