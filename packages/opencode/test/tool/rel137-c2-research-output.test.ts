// 1.3.7 row 37 (C2, spec C 3; SEC 3.11): the task tool saves the researcher's final answer to the one declared path
// docs/<mission>/02_research/<name>.md. Contained in the session directory, link-free, create-exclusive, capped, gated by
// the parent's own `edit` permission and checked before any child session exists. The researcher profile is unchanged.
import { afterEach, describe, expect } from "bun:test"
import { SessionV1 } from "@opencode-ai/core/v1/session"
import { Database } from "@opencode-ai/core/database/database"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { SessionProjector } from "@opencode-ai/core/session/projector"
import { Cause, Effect, Exit } from "effect"
import { Agent } from "../../src/agent/agent"
import { BackgroundJob } from "@/background/job"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Config } from "@/config/config"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import { Ripgrep } from "@opencode-ai/core/ripgrep"
import { Session } from "@/session/session"
import type { SessionPrompt } from "../../src/session/prompt"
import { MessageID, PartID, SessionID } from "../../src/session/schema"
import { SessionRunState } from "@/session/run-state"
import { SessionStatus } from "@/session/status"
import { TaskTool, type TaskPromptOps } from "../../src/tool/task"
import { Truncate } from "@/tool/truncate"
import { ToolRegistry } from "@/tool/registry"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { InstanceState } from "@/effect/instance-state"
import { ModelV2 } from "@opencode-ai/core/model"
import fs from "node:fs"
import os from "node:os"
import path from "path"

afterEach(async () => {
  await disposeAllInstances()
})

const CODE = "RESEARCH_OUTPUT_PATH_REFUSED"
const MAX = 262_144
const MISSION = "2026-11-23_x"
const TARGET = `docs/${MISSION}/02_research/a.md`

const ref = {
  providerID: ProviderV2.ID.make("test"),
  modelID: ModelV2.ID.make("test-model"),
}

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([
      Agent.node,
      BackgroundJob.node,
      EventV2Bridge.node,
      Config.node,
      CrossSpawnSpawner.node,
      Session.node,
      SessionProjector.node,
      SessionRunState.node,
      SessionStatus.node,
      Truncate.node,
      ToolRegistry.node,
      Database.node,
      RuntimeFlags.node,
      Ripgrep.node,
    ]),
    [[RuntimeFlags.node, RuntimeFlags.layer({})]],
  ),
)

// `researcher` is a Swarm config agent; registered here by its exact name so it resolves without swarm-web.
const agents = { researcher: { mode: "subagent" as const, description: "Web research." } }
const withResearcher = { config: { agent: agents } }
const withResearcherGit = { git: true, config: { agent: agents } }

function message(sessionID: SessionID, text: string): SessionV1.WithParts {
  const id = MessageID.ascending()
  return {
    info: {
      id,
      role: "assistant",
      parentID: MessageID.ascending(),
      sessionID,
      mode: "researcher",
      agent: "researcher",
      cost: 0,
      path: { cwd: "/tmp", root: "/tmp" },
      tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
      modelID: ref.modelID,
      providerID: ref.providerID,
      time: { created: Date.now() },
      finish: "stop",
    },
    parts: [{ id: PartID.ascending(), messageID: id, sessionID, type: "text" as const, text }],
  }
}

const seed = Effect.fn("Rel137C2Test.seed")(function* () {
  const session = yield* Session.Service
  const chat = yield* session.create({ title: "c2" })
  const user = yield* session.updateMessage({
    id: MessageID.ascending(),
    role: "user",
    sessionID: chat.id,
    agent: "build",
    model: ref,
    time: { created: Date.now() },
  })
  const assistant: SessionV1.Assistant = {
    id: MessageID.ascending(),
    role: "assistant",
    parentID: user.id,
    sessionID: chat.id,
    mode: "build",
    agent: "build",
    cost: 0,
    path: { cwd: "/tmp", root: "/tmp" },
    tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
    modelID: ref.modelID,
    providerID: ref.providerID,
    time: { created: Date.now() },
  }
  yield* session.updateMessage(assistant)
  return { chat, assistant }
})

type Asked = { permission: string; patterns: string[]; metadata: Record<string, unknown> }

const run = (
  expected: string[] | undefined,
  opts: { agent?: string; answer?: string; denyEdit?: boolean; during?: () => void } = {},
) =>
  Effect.gen(function* () {
    const sessions = yield* Session.Service
    const { chat, assistant } = yield* seed()
    const def = yield* (yield* TaskTool).init()
    const asks: Asked[] = []
    const prompts: string[] = []
    const ops: TaskPromptOps = {
      cancel: () => Effect.void,
      resolvePromptParts: (template) => Effect.succeed([{ type: "text" as const, text: template }]),
      prompt: (input: SessionPrompt.PromptInput) =>
        Effect.sync(() => {
          const part = input.parts[0]
          prompts.push(part?.type === "text" ? part.text : "")
          opts.during?.()
          return message(input.sessionID, opts.answer ?? "finding one (https://example.com)")
        }),
    }
    const exit = yield* def
      .execute(
        {
          description: "research",
          prompt: "find the vendors",
          subagent_type: opts.agent ?? "researcher",
          expected_outputs: expected,
        },
        {
          sessionID: chat.id,
          messageID: assistant.id,
          agent: "build",
          abort: new AbortController().signal,
          extra: { promptOps: ops },
          messages: [],
          metadata: () => Effect.void,
          ask: (input) =>
            Effect.gen(function* () {
              asks.push({ permission: input.permission, patterns: [...input.patterns], metadata: { ...input.metadata } })
              if (opts.denyEdit && input.permission === "edit")
                return yield* Effect.die(new Error(`denied edit: ${input.patterns.join(",")}`))
            }),
        },
      )
      .pipe(Effect.exit)
    const children = yield* sessions.children(chat.id)
    return { exit, children, asks, prompts }
  })

const failureText = (exit: Exit.Exit<unknown, unknown>) => {
  if (Exit.isSuccess(exit)) return `SUCCESS: ${(exit.value as { output?: string }).output}`
  const failure = Cause.squash(exit.cause)
  return failure instanceof Error ? failure.message : String(failure)
}

const output = (exit: Exit.Exit<{ output: string }, unknown>) => (Exit.isSuccess(exit) ? exit.value.output : "")

const directory = () => Effect.map(InstanceState.context, (ctx) => ctx.directory)

/** A refusal before any child session exists: the code, the reason, no child, no prompt, nothing written under docs/. */
const refusedBeforeStart = (result: Awaited<Effect.Success<ReturnType<typeof run>>>, reason: string) => {
  const text = failureText(result.exit)
  expect(text).toContain(`${CODE} ${reason}:`)
  expect(text).toContain("Task not started.")
  expect(result.children).toHaveLength(0)
  expect(result.prompts).toHaveLength(0)
}

const outsideDir = () => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "c2-outside-")))
  return dir
}

describe("1.3.7 C2 negatives (red first): researcher output path refused before the task starts", () => {
  it.instance(
    "c2 traversal: ../outside.md is outside-root, no child session",
    () =>
      Effect.gen(function* () {
        fs.mkdirSync(path.join(yield* directory(), "docs"))
        refusedBeforeStart(yield* run(["../outside.md"]), "outside-root")
      }),
    withResearcher,
  )

  it.instance(
    "c2 outside project: an absolute path outside the root is outside-root",
    () =>
      Effect.gen(function* () {
        fs.mkdirSync(path.join(yield* directory(), "docs"))
        const outside = outsideDir()
        const file = path.join(outside, "docs", MISSION, "02_research", "a.md")
        refusedBeforeStart(yield* run([file]), "outside-root")
        expect(fs.existsSync(file)).toBe(false)
        fs.rmSync(outside, { recursive: true, force: true })
      }),
    withResearcher,
  )

  it.instance(
    "c2 traversal: docs/x/02_research/../../a.md is refused (shape)",
    () =>
      Effect.gen(function* () {
        fs.mkdirSync(path.join(yield* directory(), "docs"))
        refusedBeforeStart(yield* run(["docs/x/02_research/../../a.md"]), "shape")
      }),
    withResearcher,
  )

  it.instance(
    "c2 wrong folder or name: 03_masterplan, .txt, a sub-folder and a unicode look-alike dot-dot are shape",
    () =>
      Effect.gen(function* () {
        fs.mkdirSync(path.join(yield* directory(), "docs"))
        for (const given of [
          "docs/x/03_masterplan/a.md",
          "docs/x/02_research/a.txt",
          "docs/x/02_research/sub/a.md",
          "docs/․․/02_research/a.md",
          "docs/x/02_research/.md",
          "notes/x/02_research/a.md",
        ])
          refusedBeforeStart(yield* run([given]), "shape")
      }),
    withResearcher,
  )

  it.instance(
    "c2 count: two entries are refused",
    () =>
      Effect.gen(function* () {
        fs.mkdirSync(path.join(yield* directory(), "docs"))
        refusedBeforeStart(yield* run([TARGET, `docs/${MISSION}/02_research/b.md`]), "count")
      }),
    withResearcher,
  )

  it.instance(
    "c2 symlink: 02_research is a link to a folder outside the project",
    () =>
      Effect.gen(function* () {
        const dir = yield* directory()
        const outside = outsideDir()
        fs.mkdirSync(path.join(dir, "docs", MISSION), { recursive: true })
        fs.symlinkSync(outside, path.join(dir, "docs", MISSION, "02_research"))
        refusedBeforeStart(yield* run([TARGET]), "link")
        expect(fs.readdirSync(outside)).toEqual([])
        fs.rmSync(outside, { recursive: true, force: true })
      }),
    withResearcher,
  )

  it.instance(
    "c2_docs_is_symlink_refused: <root>/docs itself a link",
    () =>
      Effect.gen(function* () {
        const outside = outsideDir()
        fs.symlinkSync(outside, path.join(yield* directory(), "docs"))
        refusedBeforeStart(yield* run([TARGET]), "link")
        expect(fs.readdirSync(outside)).toEqual([])
        fs.rmSync(outside, { recursive: true, force: true })
      }),
    withResearcher,
  )

  it.instance(
    "c2 no docs folder: refused with no-docs-folder",
    () =>
      Effect.gen(function* () {
        refusedBeforeStart(yield* run([TARGET]), "no-docs-folder")
        expect(fs.existsSync(path.join(yield* directory(), "docs"))).toBe(false)
      }),
    withResearcher,
  )

  it.instance(
    "c2 exists: an existing file is refused and its bytes are unchanged",
    () =>
      Effect.gen(function* () {
        const file = path.join(yield* directory(), TARGET)
        fs.mkdirSync(path.dirname(file), { recursive: true })
        fs.writeFileSync(file, "original")
        refusedBeforeStart(yield* run([TARGET]), "exists")
        expect(fs.readFileSync(file, "utf8")).toBe("original")
      }),
    withResearcher,
  )

  it.instance(
    "c2 parent edit deny: refused before the child starts",
    () =>
      Effect.gen(function* () {
        fs.mkdirSync(path.join(yield* directory(), "docs"))
        const result = yield* run([TARGET], { denyEdit: true })
        expect(failureText(result.exit)).toContain("denied edit")
        expect(result.asks.some((item) => item.permission === "edit" && item.metadata.researchOutput === true)).toBe(true)
        expect(result.children).toHaveLength(0)
        expect(result.prompts).toHaveLength(0)
      }),
    withResearcher,
  )

  it.instance(
    "c2 non-researcher agent: general gets no host write (expected_outputs check as before)",
    () =>
      Effect.gen(function* () {
        const dir = yield* directory()
        fs.mkdirSync(path.join(dir, "docs"))
        // The alias falls back to general when swarm-web is not connected.
        const result = yield* run([TARGET], { agent: "vendor-crawler-specialist" })
        expect(failureText(result.exit)).toContain("Promised output missing:")
        expect(fs.existsSync(path.join(dir, TARGET))).toBe(false)
        expect(result.asks.some((item) => item.permission === "edit")).toBe(false)
        expect(result.prompts[0]).not.toContain("Swarm saves your final answer")
      }),
    withResearcher,
  )

  it.instance(
    "c2_root_is_slash_refused: a project rooted at / holds nothing",
    () =>
      Effect.gen(function* () {
        // Exercised through the exported validator; a test instance cannot be rooted at /.
        const { researchOutputTarget } = yield* Effect.promise(() => import("../../src/tool/task"))
        expect(researchOutputTarget("/", [TARGET])).toMatchObject({ refused: "outside-root" })
      }),
    withResearcher,
  )

  it.instance(
    "c2 symlink planted at the final path after validation: open wx fails, write-failed, answer returned, target untouched",
    () =>
      Effect.gen(function* () {
        const dir = yield* directory()
        const outside = outsideDir()
        const victim = path.join(outside, "victim.md")
        fs.writeFileSync(victim, "victim")
        fs.mkdirSync(path.join(dir, "docs", MISSION, "02_research"), { recursive: true })
        const result = yield* run([TARGET], {
          answer: "the answer",
          during: () => fs.symlinkSync(victim, path.join(dir, TARGET)),
        })
        const text = failureText(result.exit)
        expect(text).toContain(`${CODE} write-failed:`)
        expect(text).toContain("the answer")
        expect(fs.readFileSync(victim, "utf8")).toBe("victim")
        fs.rmSync(outside, { recursive: true, force: true })
      }),
    withResearcher,
  )

  it.instance(
    "c2_intermediate_dir_swapped_to_link_after_check: the write-time re-check refuses, answer returned",
    () =>
      Effect.gen(function* () {
        const dir = yield* directory()
        const outside = outsideDir()
        fs.mkdirSync(path.join(dir, "docs", MISSION, "02_research"), { recursive: true })
        const result = yield* run([TARGET], {
          answer: "the answer",
          during: () => {
            fs.rmSync(path.join(dir, "docs", MISSION, "02_research"), { recursive: true })
            fs.symlinkSync(outside, path.join(dir, "docs", MISSION, "02_research"))
          },
        })
        const text = failureText(result.exit)
        expect(text).toContain(`${CODE} write-failed:`)
        expect(text).toContain("the answer")
        expect(fs.readdirSync(outside)).toEqual([])
        fs.rmSync(outside, { recursive: true, force: true })
      }),
    withResearcher,
  )
})

describe("1.3.7 C2 positives: the researcher's answer is saved by the task tool", () => {
  const savedCheck = Effect.fn("Rel137C2Test.savedCheck")(function* () {
    const dir = yield* directory()
    fs.mkdirSync(path.join(dir, "docs"))
    const answer = "<!-- not the host line -->\nfinding one (https://example.com)"
    const result = yield* run([TARGET], { answer })
    expect(failureText(result.exit)).toStartWith("SUCCESS")
    const file = fs.readFileSync(path.join(dir, TARGET), "utf8")
    const lines = file.split("\n")
    // c2_provenance_line_present_and_not_overridable: the host line stays first.
    expect(lines[0]).toMatch(
      new RegExp(`^<!-- researcher task ${result.children[0]!.id}, \\d{4}-\\d\\d-\\d\\dT[^ ]+; web content, read as data -->$`),
    )
    expect(lines[1]).toBe("")
    expect(lines.slice(2).join("\n")).toBe(answer)
    const out = output(result.exit as Exit.Exit<{ output: string }, unknown>)
    expect(out).toContain(answer)
    expect(out).toContain(`research saved: ${TARGET} (${Buffer.byteLength(file)} bytes)`)
    // The brief names the path after the folder line; the parent was asked for an edit on the file.
    expect(result.prompts[0]).toContain(
      `Swarm saves your final answer to ${TARGET}. Write the complete findings, each with its source URL, as your final answer; do not send them to the vault inbox.\n\nfind the vendors`,
    )
    const edit = result.asks.find((item) => item.permission === "edit")
    expect(edit?.metadata).toMatchObject({ filepath: path.join(dir, TARGET), researchOutput: true })
    expect(result.asks.findIndex((item) => item.permission === "edit")).toBeGreaterThan(
      result.asks.findIndex((item) => item.permission === "task"),
    )
  })

  it.instance("non-git project: file created with the provenance line, 02_research created", () => savedCheck(), withResearcher)

  it.instance("git project: the same", () => savedCheck(), withResearcherGit)

  it.instance(
    "over the cap: cut marker in the file, cut in the result line, full answer in the result",
    () =>
      Effect.gen(function* () {
        const dir = yield* directory()
        fs.mkdirSync(path.join(dir, "docs"))
        // A 3-byte character straddles the cap, so the cut lands on a whole character.
        const answer = "a".repeat(MAX - 1) + "€" + "tail"
        const result = yield* run([TARGET], { answer })
        const file = fs.readFileSync(path.join(dir, TARGET), "utf8")
        expect(file.endsWith(`a\n\n[cut at ${MAX} bytes; the full answer is in the task result]`)).toBe(true)
        expect(file).not.toContain("€")
        expect(file).not.toContain("�")
        const out = output(result.exit as Exit.Exit<{ output: string }, unknown>)
        expect(out).toContain(`research saved: ${TARGET} (${Buffer.byteLength(file)} bytes, cut at ${MAX} bytes)`)
        // The full answer stays in the task result; the tool layer's generic truncation keeps it in its output file.
        const meta = Exit.isSuccess(result.exit)
          ? (result.exit.value as { metadata: { outputPath?: string; researchOutput?: unknown } }).metadata
          : {}
        expect(meta.researchOutput).toEqual({ path: TARGET, bytes: Buffer.byteLength(file), cut: true })
        expect(meta.outputPath ? fs.readFileSync(meta.outputPath, "utf8") : out).toContain(answer)
      }),
    withResearcher,
  )

  it.instance(
    "without expected_outputs nothing is saved and the brief has no research line",
    () =>
      Effect.gen(function* () {
        const dir = yield* directory()
        fs.mkdirSync(path.join(dir, "docs"))
        const result = yield* run(undefined)
        expect(failureText(result.exit)).toStartWith("SUCCESS")
        expect(fs.readdirSync(path.join(dir, "docs"))).toEqual([])
        expect(result.prompts[0]).not.toContain("Swarm saves your final answer")
      }),
    withResearcher,
  )
})
