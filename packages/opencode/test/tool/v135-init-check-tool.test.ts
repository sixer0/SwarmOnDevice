// Swarm 1.3.5 row IN-5 (decisions U21, C71; U20 binding): the /init check end to end on a fixture project. A person's
// persona (AGENTS.md outside the block) and a person's memory note overlap topics /init wrote; the init_check tool
// reports them, lists /init's own duplicate line under Drop, and after the /init session removes that line through the
// block guard the person's text and notes are byte- and deep-identical. Also: the tool is offered to init-check only, and
// the task list does not offer the hidden agent. Red at base: no init_check tool, no init-check agent.
// Synthetic inputs only; HOME is a mkdtemp folder and os.homedir is stubbed to it for the whole file.
import { afterAll, afterEach, beforeAll, describe, expect, spyOn, test } from "bun:test"
import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect, Layer } from "effect"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { LayerNodePlatform } from "@opencode-ai/core/effect/app-node-platform"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { ModelV2 } from "@opencode-ai/core/model"
import { Memory } from "../../src/memory/memory"
import { Provider } from "../../src/provider/provider"
import { InitCheckTool } from "../../src/tool/init-check"
import { InitBlock } from "../../src/command/init-block"
import { InitCheck } from "../../src/command/init-check"
import * as Truncate from "../../src/tool/truncate"
import { Agent } from "@/agent/agent"
import type { Tool } from "@/tool/tool"
import { ToolRegistry } from "@/tool/registry"
import { Config } from "@/config/config"
import { InstanceState } from "@/effect/instance-state"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { InstanceStore } from "@/project/instance-store"
import { InstanceBootstrap } from "@/project/bootstrap"
import { SessionID, MessageID } from "../../src/session/schema"
import { disposeAllInstances, provideTmpdirInstance } from "../fixture/fixture"
import { TestConfig } from "../fixture/config"
import { testEffect } from "../lib/effect"

let home = ""
let restore: (() => void) | undefined
beforeAll(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "in5-"))
  const spy = spyOn(os, "homedir").mockReturnValue(home)
  restore = () => spy.mockRestore()
})
afterAll(async () => {
  restore?.()
  await fs.rm(home, { recursive: true, force: true })
})

const providerLayer = Layer.succeed(
  Provider.Service,
  Provider.Service.of({ getProvider: () => Effect.succeed({ options: {} }) } as unknown as Provider.Interface),
)

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Memory.node, CrossSpawnSpawner.node, LayerNodePlatform.filesystem, InstanceStore.node]),
    [
      [Provider.node, providerLayer],
      [
        InstanceBootstrap.node,
        Layer.succeed(InstanceBootstrap.Service, InstanceBootstrap.Service.of({ run: Effect.void })),
      ],
    ],
  ),
)

const build = Effect.gen(function* () {
  const info = yield* InitCheckTool.pipe(
    Effect.provideService(
      Truncate.Service,
      Truncate.Service.of({ output: (text: string) => Effect.succeed({ content: text, truncated: false }) } as unknown as Truncate.Interface),
    ),
    Effect.provideService(Agent.Service, Agent.Service.of({ get: () => Effect.succeed(undefined) } as unknown as Agent.Interface)),
  )
  return yield* info.init()
})
const ctx = () =>
  ({
    sessionID: SessionID.make("ses_in5"),
    messageID: MessageID.make("msg_in5"),
    callID: "",
    agent: "init-check",
    abort: AbortSignal.any([]),
    messages: [],
    metadata: () => Effect.void,
    ask: () => Effect.void,
    extra: {},
  }) as unknown as Tool.Context

const sha = (text: string) => createHash("sha256").update(text).digest("hex")

// The person's persona, CRLF and trailing spaces on purpose: the bytes must survive exactly.
const PERSONA = [
  "# Project persona",
  "",
  "You help the field team write site reports.  ",
  "Reply in English.",
  "",
  "## Testing",
  "Run tests with bun test from packages/app.",
  "",
].join("\r\n")
// What /init wrote: one line repeats the persona (R1, dropped), one contradicts it (C1), one is near a person's memory
// note (R2), a heading repeats the person's topic (R3), and one line is the person's, kept by /init in step 2.
const BLOCK = [
  "<!-- swarm:init:start v1 -->",
  "## Swarm (managed by /init)",
  "### Testing",
  "Run tests with bun test from packages/app.",
  "Reply in Indonesian; text for people follows gsp-document-prose.",
  "Studio documents follow datum-house-style and the Studio text check.",
  "Mission Control is ready (checked 2026-11-19).",
  "Team rule: name every site by its code.",
  "<!-- swarm:init:end -->",
  "",
].join("\n")
const KEPT = "Team rule: name every site by its code."
const DUP = "Run tests with bun test from packages/app."

describe("IN-5 instruction file list", () => {
  test("the tool's list equals instructionFiles in session/instruction.ts, in order", async () => {
    const { PROJECT_INSTRUCTION_FILES } = await import("../../src/session/instruction")
    const source = await fs.readFile(path.join(import.meta.dir, "../../src/session/instruction.ts"), "utf8")
    const body = source.slice(source.indexOf("const instructionFiles"), source.indexOf("const state"))
    expect([...body.matchAll(/"([A-Z]+\.md)"/g)].map((match) => match[1])).toEqual([...PROJECT_INSTRUCTION_FILES])
  })
})

describe("IN-5 fixture project", () => {
  it.live("the check reports overlaps, drops /init's duplicate only, and the person's text stays byte-identical", () =>
    provideTmpdirInstance((dir) =>
      Effect.gen(function* () {
        const file = path.join(dir, "AGENTS.md")
        const first = InitBlock.checkWrite(PERSONA, PERSONA + "\n" + BLOCK)
        if (!first.ok) throw new Error(first.message)
        yield* Effect.promise(() => fs.writeFile(file, first.text))

        const memory = yield* Memory.Service
        yield* memory.add({ text: "Studio documents follow datum-house-style; run the Studio text check before sending", source: "user" })
        yield* memory.add({ text: "[swarm-init L2-infra] my own short map of the network domains", source: "user", kind: "init" })
        yield* memory.add({ text: "[swarm-init L1] stages to library areas", source: "agent", kind: "init", body: "identification: 1 Workflow/INDEKS.md" })
        yield* memory.add({ text: "the build uses a cache folder", source: "agent" })
        const notesBefore = (yield* memory.get()).items.filter((item) => item.source === "user")

        const tool = yield* build
        const result = yield* tool.execute({ kept: [KEPT] }, ctx())
        expect(result.output).toContain("File: AGENTS.md (has the /init block)")
        // Drop: exactly /init's duplicate line.
        expect(result.metadata).toMatchObject({ file: "AGENTS.md", drop: 1 })
        const dropPart = result.output.slice(result.output.indexOf("Drop ("), result.output.indexOf("Report ("))
        expect(dropPart).toContain(`\n- ${DUP}\n`)
        expect(dropPart).toContain("the person's line: AGENTS.md line 7")
        // Report: conflict with the persona, near-duplicate of the person's note, same heading, the person's init key.
        const report = result.output.slice(result.output.indexOf("Report ("))
        expect(report).toContain('- C1: AGENTS.md line 13 (/init\'s block) "Reply in Indonesian; text for people follows gsp-document-prose."')
        expect(report).toContain('AGENTS.md line 4 "Reply in English."')
        expect(report).toMatch(/- R2: AGENTS\.md line 14 \(\/init's block\) "Studio documents follow datum-house-style and the Studio text check\." \/ memory note [0-9a-f]+ /)
        expect(report).toContain('- R3: AGENTS.md line 11 (/init\'s block) "### Testing" / AGENTS.md line 6 "## Testing"')
        expect(report).toMatch(/- R4: memory note [0-9a-f]+ "\[swarm-init L2-infra\]"/)
        // The kept line is the person's: never listed as /init's.
        expect(result.output).not.toContain(`/init's block) "${KEPT}"`)
        // The ordinary agent note is neither the person's nor /init's.
        expect(result.output).not.toContain("cache folder")

        // The /init session removes the Drop line through the block guard, as the edit tool does.
        const before = yield* Effect.promise(() => fs.readFile(file, "utf8"))
        const split = InitBlock.split(before)!
        const findings = InitCheck.compare(InitCheck.collect({ name: "AGENTS.md", text: before }, (yield* memory.get()).items, [KEPT]))
        const body = InitCheck.apply(split.body, findings)
        const after = InitBlock.guard(before, split.before + "<!-- swarm:init:start v1 -->\n" + body + "<!-- swarm:init:end -->" + split.after, "AGENTS.md")
        yield* Effect.promise(() => fs.writeFile(file, after))

        const written = yield* Effect.promise(() => fs.readFile(file, "utf8"))
        expect(written.startsWith(PERSONA)).toBe(true)
        expect(sha(InitBlock.split(written)!.before)).toBe(sha(split.before))
        expect(sha(InitBlock.split(written)!.after)).toBe(sha(split.after))
        expect(InitBlock.split(written)!.body.split("\n")).not.toContain(DUP)
        expect(InitBlock.split(written)!.body).toContain(KEPT)
        expect(InitBlock.split(written)!.edited).toBe(false)
        // The person's line that /init's duplicate repeated is still there, once, outside the block.
        expect(written.split(DUP).length).toBe(2)
        expect((yield* memory.get()).items.filter((item) => item.source === "user")).toEqual(notesBefore)

        // A second check finds nothing left to drop; the reports stay for the person.
        const again = yield* tool.execute({ kept: [KEPT] }, ctx())
        expect(again.metadata).toMatchObject({ drop: 0 })
        expect(again.output).toContain("- C1:")
      }),
    ),
  )

  it.live("no instruction file and memory off: the tool says so and finds nothing", () =>
    provideTmpdirInstance(() =>
      Effect.gen(function* () {
        const memory = yield* Memory.Service
        yield* memory.add({ text: "a person's note about the build cache", source: "user" })
        yield* memory.setEnabled(false)
        const result = yield* (yield* build).execute({}, ctx())
        expect(result.output).toContain("File: none of SWARM.md, AGENTS.md, CLAUDE.md, CONTEXT.md exists")
        expect(result.output).toContain("Memory: off, notes not compared")
        expect(result.metadata).toMatchObject({ drop: 0, report: 0 })
      }),
    ),
  )

  it.live("SWARM.md with the block wins over AGENTS.md without one", () =>
    provideTmpdirInstance((dir) =>
      Effect.gen(function* () {
        yield* Effect.promise(() => fs.writeFile(path.join(dir, "AGENTS.md"), "Run tests with bun test from packages/app.\n"))
        const stamped = InitBlock.checkWrite(undefined, BLOCK)
        if (!stamped.ok) throw new Error(stamped.message)
        yield* Effect.promise(() => fs.writeFile(path.join(dir, "SWARM.md"), stamped.text))
        const result = yield* (yield* build).execute({}, ctx())
        expect(result.output).toContain("File: SWARM.md (has the /init block)")
      }),
    ),
  )

  it.live("a device-only note of the person is not sent to a model off this device", () =>
    provideTmpdirInstance((dir) =>
      Effect.gen(function* () {
        const stamped = InitBlock.checkWrite(undefined, BLOCK)
        if (!stamped.ok) throw new Error(stamped.message)
        yield* Effect.promise(() => fs.writeFile(path.join(dir, "AGENTS.md"), stamped.text))
        const memory = yield* Memory.Service
        yield* memory.add({ text: "Studio documents follow datum-house-style; run the Studio text check before sending", source: "user", deviceOnly: true })
        const result = yield* (yield* build).execute({}, ctx())
        expect(result.output).toContain("1 device-only notes were not compared")
        expect(result.output).not.toContain("before sending")
      }),
    ),
  )
})

// The tool is offered to the init-check subagent only; the task list never offers the hidden agent.
const registry = testEffect(
  LayerNode.compile(LayerNode.group([ToolRegistry.node, Agent.node]), [
    [Config.node, TestConfig.layer({ directories: () => InstanceState.directory.pipe(Effect.map((dir) => [path.join(dir, ".opencode")])) })],
    [RuntimeFlags.node, RuntimeFlags.layer()],
  ]),
)

describe("IN-5 registry", () => {
  afterEach(async () => {
    await disposeAllInstances()
  })

  registry.instance("init_check is in init-check's tools only, and describeTask leaves the hidden agent out", () =>
    Effect.gen(function* () {
      const tools = yield* ToolRegistry.Service
      const agents = yield* Agent.Service
      const ids = (agent: Agent.Info) =>
        tools
          .tools({ providerID: ProviderV2.ID.opencode, modelID: ModelV2.ID.make("test"), agent })
          .pipe(Effect.map((list) => list.map((tool) => tool.id)))
      const check = (yield* agents.get(InitCheck.AGENT))!
      expect(yield* ids(check)).toContain("init_check")
      for (const name of ["build", "general", "explore", "verifier"]) expect(yield* ids((yield* agents.get(name))!)).not.toContain("init_check")
      const list = yield* tools.tools({ providerID: ProviderV2.ID.opencode, modelID: ModelV2.ID.make("test"), agent: (yield* agents.get("build"))! })
      const description = list.find((tool) => tool.id === "task")?.description ?? ""
      expect(description).not.toContain("init-check")
      expect(description).toContain("- verifier:")
    }),
  )
})
