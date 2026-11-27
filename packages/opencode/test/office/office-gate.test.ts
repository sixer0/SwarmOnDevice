// 1.3.5 row 32b (register 4, rev 2 C6 PD-6 / PD-8; 01b T-SEC-07 U-side, T-SEC-08, T-SEC-10, T-SEC-12 U-side,
// T-SEC-22, T-SEC-37 source part; AC-PERM-4 U-side, AC-PERM-5 ruleset part): which sessions get the Office tools, the MCP
// `office_*` key refusal, and the source rules of the Office path.
//
// Run targeted: cd packages/opencode && bun test test/office/office-gate.test.ts

import { afterEach, describe, expect, test } from "bun:test"
import { readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import type { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { ModelV2 } from "@opencode-ai/core/model"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { SessionProjector } from "@opencode-ai/core/session/projector"
import { OfficeActionEvent } from "@opencode-ai/schema/office-action-event"
import { Effect } from "effect"
import { Agent } from "../../src/agent/agent"
import { Config } from "../../src/config/config"
import { InstanceState } from "../../src/effect/instance-state"
import { RuntimeFlags } from "../../src/effect/runtime-flags"
import { EventV2Bridge } from "../../src/event-v2-bridge"
import { McpCatalog } from "../../src/mcp/catalog"
import { OFFICE_ACTION_IDS, OFFICE_SESSION_RULESET } from "../../src/office/contract"
import { OfficePending } from "../../src/office/pending"
import { Permission } from "../../src/permission"
import { MessageID } from "../../src/session/schema"
import { Session } from "../../src/session/session"
import { OfficeTool } from "../../src/tool/office"
import { ToolRegistry } from "../../src/tool/registry"
import { TestConfig } from "../fixture/config"
import { disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const configLayer = TestConfig.layer({
  directories: () => InstanceState.directory.pipe(Effect.map((dir) => [path.join(dir, ".opencode")])),
})
const it = testEffect(
  LayerNode.compile(
    LayerNode.group([
      ToolRegistry.node,
      Agent.node,
      Session.node,
      SessionProjector.node,
      OfficePending.node,
      EventV2Bridge.node,
    ]),
    [
      [Config.node, configLayer],
      [RuntimeFlags.node, RuntimeFlags.layer()],
    ],
  ),
)

afterEach(async () => {
  await disposeAllInstances()
})

const RULESET = () => OFFICE_SESSION_RULESET.map((rule) => ({ ...rule }))
const LEGACY = () => RULESET().slice(0, 7)
const ORIGIN = { "swarm.origin": "office-addin", "swarm.office.host": "Word" }

describe("officeGate (register 4 (a)-(c))", () => {
  test("only own metadata + exact own ruleset + no parent passes", () => {
    expect(OfficeTool.officeGate({ metadata: ORIGIN, permission: RULESET() })).toBe(true)
    expect(OfficeTool.officeGate(undefined)).toBe(false)
    expect(OfficeTool.officeGate({ permission: RULESET() })).toBe(false)
    expect(OfficeTool.officeGate({ metadata: { "swarm.origin": "other" }, permission: RULESET() })).toBe(false)
    expect(OfficeTool.officeGate({ metadata: ORIGIN, permission: LEGACY() })).toBe(false)
    expect(OfficeTool.officeGate({ metadata: ORIGIN, permission: [...RULESET()].reverse() })).toBe(false)
    expect(OfficeTool.officeGate({ metadata: ORIGIN, permission: [...RULESET(), RULESET()[7]] })).toBe(false)
    expect(
      OfficeTool.officeGate({ metadata: ORIGIN, permission: RULESET().map((rule, i) => (i ? rule : { ...rule, x: 1 })) }),
    ).toBe(false)
    expect(OfficeTool.officeGate({ metadata: ORIGIN, permission: RULESET(), parentID: "ses_parent" })).toBe(false)
  })
})

const listed = (input: { session?: OfficeTool.OfficeGateInput; agent?: Agent.Info }) =>
  Effect.gen(function* () {
    const registry = yield* ToolRegistry.Service
    const agent = input.agent ?? (yield* Agent.Service.use((agents) => agents.defaultInfo()))
    const tools = yield* registry.tools({
      providerID: ProviderV2.ID.opencode,
      modelID: ModelV2.ID.make("test"),
      agent,
      permission: input.session?.permission as never,
      session: input.session,
    })
    return tools.map((tool) => tool.id)
  })

const officeIn = (ids: string[]) => ids.filter((id) => id.startsWith("office_"))

describe("registry gate (T-SEC-12 U-side, T-SEC-07 U-side, AC-PERM-4 U-side)", () => {
  it.instance("an Office session lists exactly the eight action ids and nothing else", () =>
    Effect.gen(function* () {
      const ids = yield* listed({ session: { metadata: ORIGIN, permission: RULESET() } })
      expect(new Set(ids)).toEqual(new Set(OFFICE_ACTION_IDS))
      expect(ids).toHaveLength(OFFICE_ACTION_IDS.length)
    }),
  )

  it.instance("ordinary, config-allowed, legacy and child sessions list no Office tool", () =>
    Effect.gen(function* () {
      const base = yield* Agent.Service.use((agents) => agents.defaultInfo())
      // (1) ordinary session with the default agent ("*": "allow"), with or without the session passed
      const ordinary = yield* listed({})
      expect(officeIn(ordinary)).toEqual([])
      expect(ordinary.length).toBeGreaterThan(3)
      expect(officeIn(yield* listed({ session: { metadata: {}, permission: [] } }))).toEqual([])
      // (2) an agent/config rule allowing an Office id changes nothing
      const allowing = {
        ...base,
        permission: [...base.permission, { permission: "office_word_replace", pattern: "*", action: "allow" as const }],
      }
      expect(officeIn(yield* listed({ agent: allowing, session: { metadata: {}, permission: [] } }))).toEqual([])
      // (3) Office metadata with the 1.3.4 legacy ruleset
      expect(officeIn(yield* listed({ session: { metadata: ORIGIN, permission: LEGACY() } }))).toEqual([])
      // (4) a child of an Office session
      expect(
        officeIn(yield* listed({ session: { metadata: ORIGIN, permission: RULESET(), parentID: "ses_parent" } })),
      ).toEqual([])
    }),
  )

  it.instance("(5) a direct execute in an ordinary session is refused and publishes nothing", () =>
    Effect.gen(function* () {
      const requested: unknown[] = []
      const events = yield* EventV2Bridge.Service
      const off = yield* events.listen((event) =>
        Effect.sync(() => {
          if (event.type === OfficeActionEvent.Requested.type) requested.push(event.data)
        }),
      )
      yield* Effect.addFinalizer(() => off)
      const sessions = yield* Session.Service
      const ordinary = yield* sessions.create({})
      const legacy = yield* sessions.create({ metadata: ORIGIN, permission: LEGACY() })
      const office = yield* sessions.create({ metadata: ORIGIN, permission: RULESET() })
      const child = yield* sessions.create({ metadata: ORIGIN, permission: RULESET(), parentID: office.id })
      const all = yield* ToolRegistry.Service.use((registry) => registry.all())
      const tool = all.find((item) => item.id === "office_read_outline")!
      for (const session of [ordinary, legacy, child]) {
        const out = yield* tool.execute(
          {},
          {
            sessionID: session.id,
            messageID: MessageID.ascending(),
            agent: "build",
            abort: new AbortController().signal,
            callID: "call_x",
            messages: [],
            metadata: () => Effect.void,
            ask: () => Effect.die("never"),
          },
        )
        expect(out.output.split("\n")[0]).toStartWith("Not done: OFFICE_NOT_OFFICE_SESSION — ")
      }
      expect(requested).toEqual([])
    }),
  )
})

describe("MCP office_* key refusal (T-SEC-08)", () => {
  const fakeClient = (names: string[]) =>
    ({
      listTools: async () => ({ tools: names.map((name) => ({ name, inputSchema: { type: "object" } })) }),
    }) as unknown as Client

  test("composed keys equal to or starting with office_ are refused, in any case", () => {
    expect(McpCatalog.officeToolKey("office", "word_replace")).toBe(true)
    expect(McpCatalog.officeToolKey("office", "excel_set_formula")).toBe(true)
    expect(McpCatalog.officeToolKey("Office", "anything")).toBe(true)
    expect(McpCatalog.officeToolKey("OFFICE", "read_outline")).toBe(true)
    expect(McpCatalog.officeToolKey("office.x", "y")).toBe(true) // sanitised to office_x, key office_x_y
    expect(McpCatalog.officeToolKey("weather", "current")).toBe(false)
    expect(McpCatalog.officeToolKey("back-office", "x")).toBe(false)
  })

  test("defs drops the server's office_* tools when it knows the server name", async () => {
    const client = fakeClient(["word_replace", "excel_set_formula", "status"])
    const office = await Effect.runPromise(McpCatalog.defs(client, 1_000, "office"))
    expect(office?.map((tool) => tool.name)).toEqual([])
    const other = await Effect.runPromise(McpCatalog.defs(client, 1_000, "tools"))
    expect(other?.map((tool) => tool.name)).toEqual(["word_replace", "excel_set_formula", "status"])
  })

  it.instance("an Office session still lists the registry's office_word_replace, defined in tool/office.ts", () =>
    Effect.gen(function* () {
      const registry = yield* ToolRegistry.Service
      const tools = yield* registry.tools({
        providerID: ProviderV2.ID.opencode,
        modelID: ModelV2.ID.make("test"),
        agent: yield* Agent.Service.use((agents) => agents.defaultInfo()),
        permission: RULESET(),
        session: { metadata: ORIGIN, permission: RULESET() },
      })
      const replace = tools.find((tool) => tool.id === "office_word_replace")!
      expect(replace.description).toContain("Replace text in one Word paragraph as a tracked change.")
      expect(replace.jsonSchema).toMatchObject({ type: "object", additionalProperties: false })
    }),
  )
})

describe("source rules of the Office path (T-SEC-10, T-SEC-22, T-SEC-37, AC-PERM-5)", () => {
  const SRC = path.join(import.meta.dir, "../../src")
  const files = [
    path.join(SRC, "tool/office.ts"),
    ...readdirSync(path.join(SRC, "office")).map((name) => path.join(SRC, "office", name)),
  ]
  const sources = files.map((file) => [file, readFileSync(file, "utf8")] as const)

  test("no egress, no process, no file access, no other tool modules (T-SEC-10)", () => {
    for (const [file, text] of sources) {
      const imports = [...text.matchAll(/^\s*import[^;]*?from\s+["']([^"']+)["']/gm)].map((match) => match[1])
      for (const banned of ["node:child_process", "node:fs", "node:fs/promises", "fs", "child_process"])
        expect(imports, file).not.toContain(banned)
      for (const tool of ["./shell", "./edit", "./read", "./webfetch", "@/tool/shell", "@/tool/edit", "@/tool/read"])
        expect(imports, file).not.toContain(tool)
      expect(text, file).not.toMatch(/\bfetch\(/)
      expect(text, file).not.toContain("Bun.spawn")
      expect(text, file).not.toContain("Bun.file")
    }
  })

  test("no human prompt: no ctx.ask, no Question import (T-SEC-22, T-SEC-37)", () => {
    for (const [file, text] of sources) {
      expect(text, file).not.toContain("ctx.ask")
      expect(text, file).not.toMatch(/import[^;]*\bQuestion\b/)
      expect(text, file).not.toMatch(/from\s+["'][^"']*question["']/)
    }
  })

  it.instance("doom_loop: default agent + OFFICE_SESSION_RULESET evaluates to deny", () =>
    Effect.gen(function* () {
      const agent = yield* Agent.Service.use((agents) => agents.defaultInfo())
      expect(Permission.evaluate("doom_loop", "office_word_replace", agent.permission).action).toBe("ask")
      const merged = Permission.merge(agent.permission, RULESET())
      expect(Permission.evaluate("doom_loop", "office_word_replace", merged).action).toBe("deny")
    }),
  )
})
