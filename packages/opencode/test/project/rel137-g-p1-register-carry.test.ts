// 1.3.7 row G-P1 (U14 item 2, U15 PD-2, C86 CD-4/CD-5; masterplan/01_specs_g_delta_placement.md P-1..P-8; threat
// R-G13 negatives N-1..N-8): a move from the Default Project R into a group G copies R/docs/00_register/ to
// G/docs/00_register/ in a journaled step `register` (origin kept, carry.json written last), skips the copy with a
// finding when the group has its own register or the origin holds a link, a special file or too much, skips silently
// for a later mission of the same tidy approval, copies the data file only under the quiet-file proof, and undoes the
// copy (rollback, compensation cleanup) without deleting anything that is not provably its own.
// Red before the guard: rehome.ts had no `register` step (no copy, no skip reason, no finding).
// HOME is a fresh temp folder (os.homedir stubbed); nothing here reaches the real Default Project or memory stores.
// Run: cd packages/opencode && bun test test/project/rel137-g-p1-register-carry.test.ts
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { spawnSync } from "node:child_process"
import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Rehome } from "../../src/project/rehome"

const MISSION = "2026-11-24_g-p1-carry"
const SIBLING = "2026-11-24_g-p1-sibling"
const TIDY = "2026-11-24_g-p1-tidy"
const GROUP = "Lumen"
const REG = path.join("docs", "00_register")

let home = ""
let homeSpy: ReturnType<typeof spyOn> | undefined
beforeAll(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "rh137p1-")))
  homeSpy = spyOn(os, "homedir").mockReturnValue(home)
})
afterAll(async () => {
  homeSpy?.mockRestore()
  await fs.rm(home, { recursive: true, force: true })
})

type Session = { directory: string; projectID: string; busy: boolean }
type Recorded = { mission: string; finding: Rehome.CarryFinding }
let case_ = 0
let base = ""
let R = ""
let G = ""
let data = ""
let sessions = new Map<string, Session>()
let findings: Recorded[] = []
let onTerminals: (() => Promise<void>) | undefined
let onMoveSession: (() => Promise<void>) | undefined
let findingPort: Rehome.Ports["finding"]

const approved: { mission: string; group: string }[] = []

const ports = (): Rehome.Ports => ({
  root: R,
  dataDir: data,
  session: async (id) => sessions.get(id),
  projectId: async () => "global",
  moveSession: async (id, directory) => {
    await onMoveSession?.()
    const current = sessions.get(id)
    if (!current) throw new Error("no session")
    sessions.set(id, { ...current, directory })
  },
  terminals: async () => {
    await onTerminals?.()
    return []
  },
  decision: async () => ({
    status: "answered",
    topic: "project-tidy",
    option: "approve",
    by: "user",
    attested: true,
    group: undefined,
    proposal: approved,
  }),
  finding: findingPort,
})

const call = (over: Partial<Rehome.Input> = {}): Rehome.Input => {
  const input = {
    missionId: MISSION,
    from: R,
    to: G,
    sessions: ["ses_mission"],
    approvalRef: "D-1",
    approvalMission: MISSION,
    ...over,
  }
  approved.push({ mission: input.missionId, group: path.basename(input.to) })
  return input
}

const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex")
const exists = (target: string) => fs.lstat(target).then(() => true, () => false)

/** Every path under `dir` with its kind and content hash (files), link target, or "fifo". */
async function treeHash(dir: string) {
  const lines: string[] = []
  const walk = async (current: string) => {
    for (const entry of (await fs.readdir(current, { withFileTypes: true })).toSorted((a, b) =>
      a.name < b.name ? -1 : 1,
    )) {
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

const journalOf = async (id: string) =>
  JSON.parse(await fs.readFile(path.join(data, "rehome", `${id}.json`), "utf8")) as Rehome.Journal
const onlyJournal = async () => {
  const names = (await fs.readdir(path.join(data, "rehome"))).filter((n) => /^rh-\d+-[0-9a-f]{8}\.json$/.test(n))
  expect(names.length).toBe(1)
  return JSON.parse(await fs.readFile(path.join(data, "rehome", names[0]!), "utf8")) as Rehome.Journal
}

const DB = Buffer.concat([Buffer.from("SQLite format 3\0"), Buffer.alloc(4080, 7)])

beforeEach(async () => {
  case_ += 1
  base = path.join(home, `c${case_}`)
  R = path.join(base, "Documents", "Default Project")
  G = path.join(R, GROUP)
  data = path.join(base, "data")
  await fs.mkdir(path.join(R, "docs", MISSION, "report"), { recursive: true })
  await fs.writeFile(path.join(R, "docs", MISSION, "report", "report.md"), "# Carry\n")
  await fs.mkdir(path.join(R, "docs", SIBLING), { recursive: true })
  await fs.writeFile(path.join(R, "docs", SIBLING, "notes.md"), "sibling\n")
  await fs.mkdir(path.join(G, ".swarm"), { recursive: true })
  await fs.mkdir(path.join(G, "docs"), { recursive: true })
  await fs.writeFile(
    path.join(G, ".swarm", "group.json"),
    JSON.stringify({ version: 1, name: GROUP, kind: "product", created: 1787000000000 }) + "\n",
  )
  const reg = path.join(R, REG)
  await fs.mkdir(path.join(reg, "digests"), { recursive: true })
  await fs.mkdir(path.join(reg, "data", "backups"), { recursive: true })
  await fs.writeFile(path.join(reg, "sources.md"), "# Sources\n- S1 docs/2026-11-24_g-p1-carry/report/report.md\n")
  await fs.writeFile(path.join(reg, "digests", "s1.md"), "digest of S1\n")
  await fs.writeFile(path.join(reg, "data", "project.sqlite"), DB)
  await fs.writeFile(path.join(reg, "data", "project.sqlite-wal"), "")
  await fs.writeFile(path.join(reg, "data", "project.sqlite-shm"), Buffer.alloc(32768, 1))
  await fs.writeFile(path.join(reg, "data", "backups", "project-0001.sqlite"), DB)
  await fs.mkdir(data, { recursive: true })
  sessions = new Map([["ses_mission", { directory: R, projectID: "global", busy: false }]])
  findings = []
  onTerminals = undefined
  onMoveSession = undefined
  findingPort = async (mission, finding) => {
    findings.push({ mission, finding })
  }
})

describe("G-P1 carry: the register is copied, the origin stays (P-1, P-3)", () => {
  test("a move copies the register (no -wal, -shm or backups), writes carry.json last, keeps the origin", async () => {
    const origin = await treeHash(path.join(R, REG))
    const result = await Rehome.make(ports()).run(call())
    if (!("journalId" in result)) throw new Error(JSON.stringify(result))
    expect(result.moved).toEqual({ folder: true, notes: 0, sessions: 1, register: "carried" })
    const copy = path.join(G, REG)
    expect(await fs.readFile(path.join(copy, "sources.md"), "utf8")).toContain("# Sources")
    expect(await fs.readFile(path.join(copy, "digests", "s1.md"), "utf8")).toBe("digest of S1\n")
    expect(await fs.readFile(path.join(copy, "data", "project.sqlite"))).toEqual(DB)
    for (const left of ["project.sqlite-wal", "project.sqlite-shm", "backups"])
      expect(await exists(path.join(copy, "data", left))).toBe(false)
    expect(await treeHash(path.join(R, REG))).toBe(origin)

    const record = JSON.parse(await fs.readFile(path.join(copy, "carry.json"), "utf8"))
    expect(record).toMatchObject({
      version: 1,
      from: R,
      to: G,
      journalId: result.journalId,
      missionId: MISSION,
      approvalRef: "D-1",
      approvalMission: MISSION,
    })
    expect(new Date(record.carriedAt).toISOString()).toBe(record.carriedAt)
    expect(record.files).toContainEqual({ path: "data/project.sqlite", bytes: DB.length, sha256: sha(DB) })
    expect(record.files.map((f: { path: string }) => f.path).toSorted()).toEqual(
      ["data/project.sqlite", "digests/s1.md", "sources.md"].toSorted(),
    )

    const journal = await journalOf(result.journalId)
    const names = journal.steps.map((s) => s.name)
    expect(names.indexOf("register")).toBe(names.indexOf("folder") + 1)
    expect(names.indexOf("memory")).toBe(names.indexOf("register") + 1)
    expect(findings).toEqual([])
  })

  test("the dry run says the register will be carried and changes nothing", async () => {
    const tree = await treeHash(R)
    expect(await Rehome.make(ports()).run(call({ dryRun: true }))).toEqual({
      planned: { folder: true, notes: 0, sessions: 1, createsGroup: false, register: "carried" },
    })
    expect(await treeHash(R)).toBe(tree)
  })

  test("no register in R: nothing to carry, no reply field, no finding", async () => {
    await fs.rm(path.join(R, REG), { recursive: true })
    const result = await Rehome.make(ports()).run(call())
    if (!("journalId" in result)) throw new Error(JSON.stringify(result))
    expect(result.moved).toEqual({ folder: true, notes: 0, sessions: 1 })
    expect(await exists(path.join(G, REG))).toBe(false)
    expect(findings).toEqual([])
  })

  test("a WAL busy at first and quiet before the retry window ends is carried", async () => {
    await fs.writeFile(path.join(R, REG, "data", "project.sqlite-wal"), "pending page")
    setTimeout(() => void fs.truncate(path.join(R, REG, "data", "project.sqlite-wal"), 0), 100)
    const result = await Rehome.make(ports()).run(call())
    if (!("journalId" in result)) throw new Error(JSON.stringify(result))
    expect(result.moved.register).toBe("carried")
    expect(await fs.readFile(path.join(G, REG, "data", "project.sqlite"))).toEqual(DB)
  })
})

describe("G-P1 skip rules (P-2, U15 PD-2, CD-4) and the finding (P-8)", () => {
  test("N-1: R/docs/00_register is a link out of R: skipped (link), nothing read, mission moves, finding", async () => {
    const outside = path.join(base, "outside")
    await fs.mkdir(outside)
    await fs.writeFile(path.join(outside, "secret.md"), "not for the group\n")
    await fs.rm(path.join(R, REG), { recursive: true })
    await fs.symlink(outside, path.join(R, REG))
    const result = await Rehome.make(ports()).run(call())
    if (!("journalId" in result)) throw new Error(JSON.stringify(result))
    expect(result.moved).toMatchObject({ folder: true, register: "skipped", registerReason: "link" })
    expect(await exists(path.join(G, REG))).toBe(false)
    expect(await exists(path.join(G, "docs", MISSION, "report", "report.md"))).toBe(true)
    expect(findings).toEqual([
      {
        mission: MISSION,
        finding: {
          id: `rehome-register-${result.journalId}`,
          status: "open",
          title: `Register proyek tidak ikut dipindah ke grup ${GROUP}: register asal berisi tautan. Misi ini kini memakai docs/00_register milik grup; register asal tetap di folder asal.`,
          evidence: `rehome journal ${result.journalId}, reason link`,
        },
      },
    ])
  })

  test("N-2: a link inside R/docs/00_register/data: skipped (link), finding", async () => {
    const outside = path.join(base, "elsewhere.sqlite")
    await fs.writeFile(outside, DB)
    await fs.symlink(outside, path.join(R, REG, "data", "other.sqlite"))
    const result = await Rehome.make(ports()).run(call())
    if (!("journalId" in result)) throw new Error(JSON.stringify(result))
    expect(result.moved).toMatchObject({ register: "skipped", registerReason: "link" })
    expect(await exists(path.join(G, REG))).toBe(false)
    expect(findings.length).toBe(1)
  })

  test("N-3: the group has its own register (folder): skipped (target_exists), nothing written under it, finding", async () => {
    await fs.mkdir(path.join(G, REG))
    await fs.writeFile(path.join(G, REG, "sources.md"), "# The group's own sources\n")
    const own = await treeHash(path.join(G, REG))
    const result = await Rehome.make(ports()).run(call())
    if (!("journalId" in result)) throw new Error(JSON.stringify(result))
    expect(result.moved).toMatchObject({ folder: true, register: "skipped", registerReason: "target_exists" })
    expect(await treeHash(path.join(G, REG))).toBe(own)
    expect(findings.map((f) => f.finding.title)).toEqual([
      `Register proyek tidak ikut dipindah ke grup ${GROUP}: grup sudah punya register sendiri. Misi ini kini memakai docs/00_register milik grup; register asal tetap di folder asal.`,
    ])
    expect(findings[0]?.finding.evidence).toBe(`rehome journal ${result.journalId}, reason target_exists`)
  })

  test("N-3: G/docs/00_register is a link to elsewhere: skipped (target_exists), the link target untouched", async () => {
    const elsewhere = path.join(base, "elsewhere")
    await fs.mkdir(elsewhere)
    await fs.writeFile(path.join(elsewhere, "keep.md"), "keep\n")
    await fs.symlink(elsewhere, path.join(G, REG))
    const before = await treeHash(elsewhere)
    const result = await Rehome.make(ports()).run(call())
    if (!("journalId" in result)) throw new Error(JSON.stringify(result))
    expect(result.moved).toMatchObject({ register: "skipped", registerReason: "target_exists" })
    expect(await treeHash(elsewhere)).toBe(before)
    expect((await fs.lstat(path.join(G, REG))).isSymbolicLink()).toBe(true)
    expect(findings.length).toBe(1)
  })

  test("N-4: a register planted in the group after preflight: the step fails, the move is undone, the plant stays", async () => {
    onTerminals = async () => {
      await fs.mkdir(path.join(G, REG))
      await fs.writeFile(path.join(G, REG, "sources.md"), "planted\n")
    }
    const origin = await treeHash(path.join(R, REG))
    const result = await Rehome.make(ports()).run(call())
    expect(result).toMatchObject({ refused: "REHOME_ROLLED_BACK", step: "register" })
    expect(await fs.readFile(path.join(G, REG, "sources.md"), "utf8")).toBe("planted\n")
    expect((await fs.readdir(path.join(G, REG))).toSorted()).toEqual(["sources.md"])
    expect(await exists(path.join(R, "docs", MISSION, "report", "report.md"))).toBe(true)
    expect(await exists(path.join(G, "docs", MISSION))).toBe(false)
    expect(await treeHash(path.join(R, REG))).toBe(origin)
    expect((await onlyJournal()).state).toBe("rolled_back")
  })

  test("N-5: a WAL that stays non-empty: REHOME_ROLLED_BACK at register, origin unchanged, no copy left", async () => {
    await fs.writeFile(path.join(R, REG, "data", "project.sqlite-wal"), "pending page")
    const origin = await treeHash(path.join(R, REG))
    const started = Date.now()
    const result = await Rehome.make(ports()).run(call())
    expect(result).toMatchObject({ refused: "REHOME_ROLLED_BACK", step: "register" })
    expect(Date.now() - started).toBeGreaterThanOrEqual((Rehome.CARRY_QUIET_ATTEMPTS - 1) * Rehome.CARRY_QUIET_WAIT_MS)
    expect(await treeHash(path.join(R, REG))).toBe(origin)
    expect(await exists(path.join(G, REG))).toBe(false)
    expect(await exists(path.join(R, "docs", MISSION, "report", "report.md"))).toBe(true)
    const journal = await onlyJournal()
    expect(journal.state).toBe("rolled_back")
    expect(journal.warnings).toContain("register: data file busy")
  })

  test("N-6: a FIFO in the register: skipped (special_file), never opened, finding", async () => {
    const made = spawnSync("mkfifo", [path.join(R, REG, "digests", "pipe")])
    expect(made.status).toBe(0)
    const result = await Rehome.make(ports()).run(call())
    if (!("journalId" in result)) throw new Error(JSON.stringify(result))
    expect(result.moved).toMatchObject({ register: "skipped", registerReason: "special_file" })
    expect(await exists(path.join(G, REG))).toBe(false)
    expect(findings[0]?.finding.title).toContain("register asal berisi berkas khusus")
  })

  test("more than CARRY_MAX_FILES files: skipped (too_large), finding", async () => {
    expect(Rehome.CARRY_MAX_FILES).toBe(2000)
    expect(Rehome.CARRY_MAX_BYTES).toBe(2 * 1024 * 1024 * 1024)
    const many = path.join(R, REG, "digests", "many")
    await fs.mkdir(many)
    for (let i = 0; i < Rehome.CARRY_MAX_FILES; i++) await fs.writeFile(path.join(many, `d${i}.md`), "")
    const result = await Rehome.make(ports()).run(call())
    if (!("journalId" in result)) throw new Error(JSON.stringify(result))
    expect(result.moved).toMatchObject({ register: "skipped", registerReason: "too_large" })
    expect(await exists(path.join(G, REG))).toBe(false)
    expect(findings[0]?.finding.title).toContain("register asal melebihi 2 000 berkas atau 2 GiB")
  })

  test("CD-4: a later mission of the same tidy approval skips silently (same_origin); another approval records", async () => {
    const rehome = Rehome.make(ports())
    sessions.set("ses_sibling", { directory: R, projectID: "global", busy: false })
    const first = await rehome.run(call({ approvalMission: TIDY }))
    if (!("journalId" in first)) throw new Error(JSON.stringify(first))
    expect(first.moved.register).toBe("carried")
    const second = await rehome.run(call({ missionId: SIBLING, sessions: ["ses_sibling"], approvalMission: TIDY }))
    if (!("journalId" in second)) throw new Error(JSON.stringify(second))
    expect(second.moved).toMatchObject({ register: "skipped", registerReason: "same_origin" })
    expect(findings).toEqual([])
    await fs.mkdir(path.join(R, "docs", "2026-11-24_g-p1-third"))
    const third = await rehome.run(call({ missionId: "2026-11-24_g-p1-third", sessions: [], approvalRef: "D-2", approvalMission: TIDY }))
    if (!("journalId" in third)) throw new Error(JSON.stringify(third))
    expect(third.moved).toMatchObject({ register: "skipped", registerReason: "target_exists" })
    expect(findings.length).toBe(1)
  })

  test("a finding the port cannot record is a journal warning; the move stays complete", async () => {
    await fs.mkdir(path.join(G, REG))
    findingPort = async () => {
      throw Object.assign(new Error("closed"), { code: "MISSION_CLOSED" })
    }
    const result = await Rehome.make(ports()).run(call())
    if (!("journalId" in result)) throw new Error(JSON.stringify(result))
    const journal = await journalOf(result.journalId)
    expect(journal.state).toBe("complete")
    expect(journal.warnings).toContain("register finding: not recorded (MISSION_CLOSED)")
  })
})

describe("G-P1 undo (P-6)", () => {
  test("a later step fails: the copy, its folders and carry.json go; both folders are as before", async () => {
    const r = await treeHash(R)
    const result = await Rehome.make(ports(), { faultAt: "sessions" }).run(call())
    expect(result).toMatchObject({ refused: "REHOME_ROLLED_BACK", step: "sessions" })
    expect(await treeHash(R)).toBe(r)
    expect(await exists(path.join(G, REG))).toBe(false)
    expect((await onlyJournal()).state).toBe("rolled_back")
  })

  test("N-7: a copied file changed before the undo is kept; rollback_failed names register", async () => {
    onMoveSession = async () => {
      await fs.writeFile(path.join(G, REG, "sources.md"), "changed by a data call\n")
      throw new Error("session move failed")
    }
    const result = await Rehome.make(ports()).run(call())
    expect(result).toMatchObject({ refused: "REHOME_ROLLBACK_FAILED", step: "sessions" })
    expect(await fs.readFile(path.join(G, REG, "sources.md"), "utf8")).toBe("changed by a data call\n")
    const journal = await onlyJournal()
    expect(journal.state).toBe("rollback_failed")
    expect(journal.warnings).toContain("undo register: register copy changed")
  })

  test("compensation removes an unchanged copy entirely", async () => {
    const rehome = Rehome.make(ports())
    const moved = await rehome.run(call())
    if (!("journalId" in moved)) throw new Error(JSON.stringify(moved))
    const back = await rehome.run(call({ from: G, to: R, compensates: moved.journalId }))
    if (!("journalId" in back)) throw new Error(JSON.stringify(back))
    expect(await exists(path.join(G, REG))).toBe(false)
    expect(await exists(path.join(R, "docs", MISSION, "report", "report.md"))).toBe(true)
    expect((await journalOf(back.journalId)).warnings ?? []).toEqual([])
  })

  test("N-8: compensation after a data call wrote the copy keeps the changed file and warns", async () => {
    const rehome = Rehome.make(ports())
    const moved = await rehome.run(call())
    if (!("journalId" in moved)) throw new Error(JSON.stringify(moved))
    await fs.writeFile(path.join(G, REG, "data", "project.sqlite"), "written after the move")
    const back = await rehome.run(call({ from: G, to: R, compensates: moved.journalId }))
    if (!("journalId" in back)) throw new Error(JSON.stringify(back))
    expect(await fs.readFile(path.join(G, REG, "data", "project.sqlite"), "utf8")).toBe("written after the move")
    expect(await exists(path.join(G, REG, "sources.md"))).toBe(false)
    expect(await exists(path.join(G, REG, "digests"))).toBe(false)
    expect(await exists(path.join(G, REG, "carry.json"))).toBe(false)
    const journal = await journalOf(back.journalId)
    expect(journal.state).toBe("complete")
    expect(journal.warnings?.some((w) => w.startsWith("register cleanup:") && w.includes("data/project.sqlite"))).toBe(true)
  })

  test("compensation of a move whose carry was skipped marks its finding fixed", async () => {
    await fs.mkdir(path.join(G, REG))
    const rehome = Rehome.make(ports())
    const moved = await rehome.run(call())
    if (!("journalId" in moved)) throw new Error(JSON.stringify(moved))
    await rehome.run(call({ from: G, to: R, compensates: moved.journalId }))
    expect(findings.map((f) => [f.finding.id, f.finding.status])).toEqual([
      [`rehome-register-${moved.journalId}`, "open"],
      [`rehome-register-${moved.journalId}`, "fixed"],
    ])
    expect(await exists(path.join(G, REG))).toBe(true)
  })
})
