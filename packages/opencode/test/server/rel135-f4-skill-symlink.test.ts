// 1.3.5 follow-up F-4 (review 30 N4, decision C27): a project skill reached through a link. Discovery lists it
// (GET /skill), and since row 24 (`scopeSkillFile`, `SkillManage.pathSafe`) the skill routes never read, write or
// archive through a link. Before F-4 they said so dishonestly: source and DELETE answered 404 SKILL_NOT_FOUND "That
// skill is no longer there." for a listed skill, the drafts list showed `replaces: false` for a name the scope holds,
// and approve / PUT refused with a generic SKILL_PATH_UNSAFE. Now every route answers 400 SKILL_PATH_UNSAFE naming the
// link, `replaces` is true, and nothing on either side of the link changes.
//
// Run targeted: cd packages/opencode && bun test test/server/rel135-f4-skill-symlink.test.ts

import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import { existsSync, lstatSync, readFileSync } from "node:fs"
import path from "node:path"
import { Global } from "@opencode-ai/core/global"
import { ProjectTrust } from "@opencode-ai/core/project/trust"
import { Server } from "../../src/server/server"
import { DesktopNonce } from "../../src/server/desktop-nonce"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"

const NONCE = "f4-nonce-0123456789abcdefghijklmnopqrstuv"
const HEADER = "x-swarm-desktop-nonce"
const APPROVALS = path.join(Global.Path.data, "skill-approvals.jsonl")
const NAME = "f4-linked"

const app = () => Server.Default().app
const skillText = (description: string) => `---\nname: ${NAME}\ndescription: ${description}\n---\n\nDo the check.\n`
const V1 = skillText("Linked version one")
const V2 = skillText("Draft version two")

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

const UNSAFE = (link: string) => ({
  code: "SKILL_PATH_UNSAFE",
  message: `The skill .swarm/skills/${NAME}/SKILL.md is reached through the link ${link}; Swarm does not read, change or archive a skill through a link. Edit it where the link points.`,
})

async function writeDraft(dir: string, content: string) {
  const folder = path.join(dir, ".swarm", "skill-drafts", NAME)
  await fs.mkdir(folder, { recursive: true })
  await fs.writeFile(path.join(folder, "SKILL.md"), content)
  await fs.writeFile(
    path.join(folder, "draft.json"),
    JSON.stringify({ time: Date.now(), untrusted: false, runsCommands: false }),
  )
}

/** The two link shapes: the skill's folder is a link, or its SKILL.md is. Returns the real file and the link. */
const shapes = {
  "the skill folder is a link": async (project: string, outside: string) => {
    const real = path.join(outside, "real-skill")
    await fs.mkdir(real, { recursive: true })
    await fs.writeFile(path.join(real, "SKILL.md"), V1)
    await fs.mkdir(path.join(project, ".swarm", "skills"), { recursive: true })
    await fs.symlink(real, path.join(project, ".swarm", "skills", NAME))
    return { realFile: path.join(real, "SKILL.md"), link: `.swarm/skills/${NAME}` }
  },
  "the SKILL.md is a link": async (project: string, outside: string) => {
    const realFile = path.join(outside, "SKILL.md")
    await fs.writeFile(realFile, V1)
    await fs.mkdir(path.join(project, ".swarm", "skills", NAME), { recursive: true })
    await fs.symlink(realFile, path.join(project, ".swarm", "skills", NAME, "SKILL.md"))
    return { realFile, link: `.swarm/skills/${NAME}/SKILL.md` }
  },
}

beforeEach(async () => {
  DesktopNonce.set(NONCE)
  await fs.rm(APPROVALS, { force: true })
})
afterEach(async () => {
  DesktopNonce.set(undefined)
  ProjectTrust.assumeTrustedForTests(true)
  await fs.rm(APPROVALS, { force: true })
  await disposeAllInstances()
  await resetDatabase()
})

for (const [shape, setup] of Object.entries(shapes)) {
  describe(`F-4 N4: ${shape}`, () => {
    test("listed by GET /skill; source answers SKILL_PATH_UNSAFE naming the link", async () => {
      await using tmp = await tmpdir({ git: true, config: { formatter: false, lsp: false } })
      await using outside = await tmpdir()
      const { link } = await setup(tmp.path, outside.path)

      const listed = ((await call(tmp.path, "GET", "/skill", { nonce: null })).json() as any[]).find(
        (item) => item.name === NAME,
      )
      expect(listed).toBeDefined()

      const source = await call(tmp.path, "GET", `/skill/source?scope=project&name=${NAME}`, { nonce: null })
      expect(source.status).toBe(400)
      expect(source.json().data).toEqual(UNSAFE(link))
    })

    test("DELETE answers SKILL_PATH_UNSAFE; nothing is archived or recorded, the link and its target stay", async () => {
      await using tmp = await tmpdir({ git: true, config: { formatter: false, lsp: false } })
      await using outside = await tmpdir()
      const { realFile, link } = await setup(tmp.path, outside.path)

      const removed = await call(tmp.path, "DELETE", `/skill?scope=project&name=${NAME}`)
      expect(removed.status).toBe(400)
      expect(removed.json().data).toEqual(UNSAFE(link))
      expect(lstatSync(path.join(tmp.path, link)).isSymbolicLink()).toBe(true)
      expect(readFileSync(realFile, "utf8")).toBe(V1)
      expect(existsSync(path.join(tmp.path, ".swarm", "archive"))).toBe(false)
      expect(existsSync(APPROVALS)).toBe(false)
    })

    test("drafts show replaces: true; approve answers SKILL_PATH_UNSAFE naming the link and the draft stays", async () => {
      await using tmp = await tmpdir({ git: true, config: { formatter: false, lsp: false } })
      await using outside = await tmpdir()
      const { realFile, link } = await setup(tmp.path, outside.path)
      await writeDraft(tmp.path, V2)

      const draft = ((await call(tmp.path, "GET", "/skill/drafts", { nonce: null })).json() as any[]).find(
        (item) => item.name === NAME,
      )
      expect(draft.replaces).toBe(true)

      const approved = await call(tmp.path, "POST", `/skill/drafts/${NAME}/approve`, {
        body: { scope: "project", draftTime: draft.time },
      })
      expect(approved.status).toBe(400)
      expect(approved.json().data).toEqual(UNSAFE(link))
      expect(readFileSync(realFile, "utf8")).toBe(V1)
      expect(existsSync(path.join(tmp.path, ".swarm", "skill-drafts", NAME, "SKILL.md"))).toBe(true)
      expect(existsSync(APPROVALS)).toBe(false)
    })

    test("PUT answers SKILL_PATH_UNSAFE naming the link and writes nothing through it", async () => {
      await using tmp = await tmpdir({ git: true, config: { formatter: false, lsp: false } })
      await using outside = await tmpdir()
      const { realFile, link } = await setup(tmp.path, outside.path)

      const saved = await call(tmp.path, "PUT", "/skill", { body: { scope: "project", name: NAME, content: V2 } })
      expect(saved.status).toBe(400)
      expect(saved.json().data).toEqual(UNSAFE(link))
      expect(readFileSync(realFile, "utf8")).toBe(V1)
      expect(existsSync(APPROVALS)).toBe(false)
    })
  })
}
