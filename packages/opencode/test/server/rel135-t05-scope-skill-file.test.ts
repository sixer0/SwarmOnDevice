// 1.3.5 row 24 (T-05, AC-T05-1..4; register 10.5): approving a replacement draft of a saved project skill whose name
// is taken in discovery by another entry (a user-level skill of the same name, or a project duplicate). The scope's
// file on disk is the truth for approve, PUT, source, DELETE and the drafts' `replaces` flag (`scopeSkillFile`), not
// the one entry `skill.all()` keeps per name. Red at BASE: approve answers 409 SKILL_CHANGED on every try, source and
// DELETE answer SKILL_NOT_FOUND and the drafts list shows `replaces: false`.
//
// Run targeted: cd packages/opencode && bun test test/server/rel135-t05-scope-skill-file.test.ts

import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import { existsSync, readFileSync } from "node:fs"
import path from "node:path"
import { createHash } from "node:crypto"
import { Global } from "@opencode-ai/core/global"
import { ProjectTrust } from "@opencode-ai/core/project/trust"
import { Server } from "../../src/server/server"
import { DesktopNonce } from "../../src/server/desktop-nonce"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"

const NONCE = "t05-nonce-0123456789abcdefghijklmnopqrstu"
const HEADER = "x-swarm-desktop-nonce"
const APPROVALS = path.join(Global.Path.data, "skill-approvals.jsonl")
const NAME = "t05-demo"
const GLOBAL_COPY = path.join(Global.Path.config, "skills", NAME)
const LOG = path.join(Global.Path.log, "opencode.log")

const app = () => Server.Default().app
const sha = (text: string) => createHash("sha256").update(text).digest("hex")
const skillText = (description: string, body = "Do the check.") =>
  `---\nname: ${NAME}\ndescription: ${description}\n---\n\n${body}\n`

const V1 = skillText("Project version one")
const V2 = skillText("Project version two")
const SHADOW = skillText("User-level copy")

async function call(dir: string, method: string, url: string, options: { body?: unknown; nonce?: string | null } = {}) {
  const headers: Record<string, string> = { "x-opencode-directory": dir }
  if (options.nonce !== null) headers[HEADER] = options.nonce ?? NONCE
  if (options.body !== undefined) headers["content-type"] = "application/json"
  const response = await app().request(url, {
    method,
    headers,
    ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
  })
  const text = await response.text()
  return { status: response.status, text, json: () => JSON.parse(text) as any }
}

const projectFile = (dir: string) => path.join(dir, ".swarm", "skills", NAME, "SKILL.md")

async function writeSkill(file: string, content: string) {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, content)
}

async function writeDraft(dir: string, content: string) {
  const folder = path.join(dir, ".swarm", "skill-drafts", NAME)
  await fs.mkdir(folder, { recursive: true })
  await fs.writeFile(path.join(folder, "SKILL.md"), content)
  await fs.writeFile(
    path.join(folder, "draft.json"),
    JSON.stringify({ time: Date.now(), untrusted: false, runsCommands: false }),
  )
}

async function listedDraft(dir: string) {
  const list = (await call(dir, "GET", "/skill/drafts", { nonce: null })).json() as any[]
  return list.find((item) => item.name === NAME)
}

const approve = (dir: string, draftTime: number) =>
  call(dir, "POST", `/skill/drafts/${NAME}/approve`, { body: { scope: "project", draftTime } })

const logSize = () =>
  fs.stat(LOG).then(
    (stat) => stat.size,
    () => 0,
  )

// The file logger writes in batches; the new tail is polled for a short while.
async function logTail(from: number, needle: string) {
  for (let attempt = 0; attempt < 40; attempt++) {
    const text = await fs.readFile(LOG, "utf8").then(
      (all) => all.slice(from),
      () => "",
    )
    if (text.includes(needle)) return text
    await Bun.sleep(100)
  }
  return await fs.readFile(LOG, "utf8").then(
    (all) => all.slice(from),
    () => "",
  )
}

beforeEach(async () => {
  DesktopNonce.set(NONCE)
  await fs.rm(APPROVALS, { force: true })
})
afterEach(async () => {
  DesktopNonce.set(undefined)
  ProjectTrust.assumeTrustedForTests(true)
  await fs.rm(APPROVALS, { force: true })
  await fs.rm(GLOBAL_COPY, { recursive: true, force: true })
  await disposeAllInstances()
  await resetDatabase()
})

describe("AC-T05-1/2 H1: a user-level skill of the same name wins discovery", () => {
  test("drafts show replaces: true; approve with draftTime -> 200 and the project file holds v2; source reads it; DELETE archives it", async () => {
    await using tmp = await tmpdir({ git: true, config: { formatter: false, lsp: false } })
    await writeSkill(projectFile(tmp.path), V1)
    await writeSkill(path.join(GLOBAL_COPY, "SKILL.md"), SHADOW)
    await writeDraft(tmp.path, V2)

    // The setup is the defect's: discovery keeps the user-level entry for the name, not the project file.
    const listed = ((await call(tmp.path, "GET", "/skill", { nonce: null })).json() as any[]).find(
      (item) => item.name === NAME,
    )
    expect(listed.location).toBe(path.join(GLOBAL_COPY, "SKILL.md"))

    // AC-T05-2: the person is told the draft replaces the saved project skill.
    const draft = await listedDraft(tmp.path)
    expect(draft.replaces).toBe(true)

    // AC-T05-2: source answers with the project file before the approve.
    const before = await call(tmp.path, "GET", `/skill/source?scope=project&name=${NAME}`, { nonce: null })
    expect(before.status).toBe(200)
    expect(before.json()).toEqual({ location: projectFile(tmp.path), scope: "project", content: V1, hash: sha(V1) })

    // AC-T05-1 and AC-T05-4: the approve succeeds and logs the shadow once.
    const from = await logSize()
    const approved = await approve(tmp.path, draft.time)
    expect(`${approved.status} ${approved.text}`).toStartWith("200")
    expect(approved.json()).toMatchObject({ location: projectFile(tmp.path), hash: sha(V2) })
    expect(readFileSync(projectFile(tmp.path), "utf8")).toBe(V2)
    expect(readFileSync(path.join(GLOBAL_COPY, "SKILL.md"), "utf8")).toBe(SHADOW)
    expect(existsSync(path.join(tmp.path, ".swarm", "skill-drafts", NAME))).toBe(false)
    const tail = await logTail(from, "skill approved but loaded from")
    expect(tail.split("\n").filter((line) => line.includes("skill approved but loaded from")).length).toBe(1)

    const after = await call(tmp.path, "GET", `/skill/source?scope=project&name=${NAME}`, { nonce: null })
    expect(after.status).toBe(200)
    expect(after.json()).toMatchObject({ location: projectFile(tmp.path), content: V2, hash: sha(V2) })

    // AC-T05-2: DELETE moves the project folder to the archive; the user-level copy stays.
    const removed = await call(tmp.path, "DELETE", `/skill?scope=project&name=${NAME}`)
    expect(`${removed.status} ${removed.text}`).toStartWith("200")
    expect(existsSync(path.dirname(projectFile(tmp.path)))).toBe(false)
    const archive = path.join(tmp.path, ".swarm", removed.json().archive)
    const archived = await fs.readdir(archive, { recursive: true })
    expect(archived.some((entry) => String(entry).endsWith(path.join(NAME, "SKILL.md")))).toBe(true)
    expect(readFileSync(path.join(GLOBAL_COPY, "SKILL.md"), "utf8")).toBe(SHADOW)
  })

  test("PUT with the hash from source writes the project file, not the user-level copy", async () => {
    await using tmp = await tmpdir({ git: true, config: { formatter: false, lsp: false } })
    await writeSkill(projectFile(tmp.path), V1)
    await writeSkill(path.join(GLOBAL_COPY, "SKILL.md"), SHADOW)
    const source = (await call(tmp.path, "GET", `/skill/source?scope=project&name=${NAME}`, { nonce: null })).json()
    const saved = await call(tmp.path, "PUT", "/skill", {
      body: { scope: "project", name: NAME, content: V2, baseHash: source.hash },
    })
    expect(`${saved.status} ${saved.text}`).toStartWith("200")
    expect(readFileSync(projectFile(tmp.path), "utf8")).toBe(V2)
    expect(readFileSync(path.join(GLOBAL_COPY, "SKILL.md"), "utf8")).toBe(SHADOW)
  })
})

describe("AC-T05-3: a project duplicate under .agents/skills", () => {
  test("approve succeeds whichever entry wins discovery", async () => {
    for (let run = 0; run < 3; run++) {
      await using tmp = await tmpdir({ git: true, config: { formatter: false, lsp: false } })
      await writeSkill(projectFile(tmp.path), V1)
      await writeSkill(path.join(tmp.path, ".agents", "skills", NAME, "SKILL.md"), skillText("Agents copy"))
      await writeDraft(tmp.path, V2)
      const draft = await listedDraft(tmp.path)
      expect(draft.replaces).toBe(true)
      const approved = await approve(tmp.path, draft.time)
      expect(`${approved.status} ${approved.text}`).toStartWith("200")
      expect(readFileSync(projectFile(tmp.path), "utf8")).toBe(V2)
      await disposeAllInstances()
    }
  })

  test("H2: the project reached through a symlinked folder; approve succeeds", async () => {
    await using real = await tmpdir({ git: true, config: { formatter: false, lsp: false } })
    await using holder = await tmpdir()
    const linked = path.join(holder.path, "linked-project")
    await fs.symlink(real.path, linked)
    await writeSkill(projectFile(real.path), V1)
    await writeDraft(real.path, V2)
    const draft = await listedDraft(linked)
    expect(draft.replaces).toBe(true)
    const approved = await approve(linked, draft.time)
    expect(`${approved.status} ${approved.text}`).toStartWith("200")
    expect(readFileSync(projectFile(real.path), "utf8")).toBe(V2)
  })
})

describe("AC-T05-4: a real change on disk is still refused, and the message names the file", () => {
  test("PUT with a stale hash over a shadowed project skill -> 409 SKILL_CHANGED naming .swarm/skills/<name>/SKILL.md", async () => {
    await using tmp = await tmpdir({ git: true, config: { formatter: false, lsp: false } })
    await writeSkill(projectFile(tmp.path), V1)
    await writeSkill(path.join(GLOBAL_COPY, "SKILL.md"), SHADOW)
    const stale = await call(tmp.path, "PUT", "/skill", {
      body: { scope: "project", name: NAME, content: V2, baseHash: sha("other") },
    })
    expect(stale.status).toBe(409)
    expect(stale.json().data).toEqual({
      code: "SKILL_CHANGED",
      message: `The skill .swarm/skills/${NAME}/SKILL.md changed on disk after it was opened.`,
    })
    expect(readFileSync(projectFile(tmp.path), "utf8")).toBe(V1)
  })

  test("the same refusal without a shadow (the discovered project skill)", async () => {
    await using tmp = await tmpdir({ git: true, config: { formatter: false, lsp: false } })
    await writeSkill(projectFile(tmp.path), V1)
    const blind = await call(tmp.path, "PUT", "/skill", { body: { scope: "project", name: NAME, content: V2 } })
    expect(blind.status).toBe(409)
    expect(blind.json().data.message).toBe(
      `The skill .swarm/skills/${NAME}/SKILL.md changed on disk after it was opened.`,
    )
    expect(readFileSync(projectFile(tmp.path), "utf8")).toBe(V1)
  })
})
