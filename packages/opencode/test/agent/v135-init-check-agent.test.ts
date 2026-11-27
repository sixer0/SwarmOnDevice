// Swarm 1.3.5 row IN-5 (decisions U21, C71; U20 binding): the built-in `init-check` subagent that ends /init. It reads
// only: no edit, write, patch, shell, task, memory write, web or skill, whatever the person's permission config says, so
// it cannot write inside or outside the /init block; the /init session applies its Drop lines through the block guard.
// Red at base: the agent does not exist. Synthetic config only (per-test temporary folders).
import { afterEach, expect } from "bun:test"
import path from "node:path"
import { Effect } from "effect"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { Agent } from "../../src/agent/agent"
import { Auth } from "../../src/auth"
import { Config } from "../../src/config/config"
import { RuntimeFlags } from "../../src/effect/runtime-flags"
import { Permission } from "../../src/permission"
import { Plugin } from "../../src/plugin"
import { Provider } from "../../src/provider/provider"
import { Skill } from "../../src/skill"
import { InitCheck } from "../../src/command/init-check"
import { disposeAllInstances } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([Agent.node, Plugin.node, Provider.node, Auth.node, Config.node, Skill.node, RuntimeFlags.node]),
    [[RuntimeFlags.node, RuntimeFlags.layer({})]],
  ),
)

afterEach(async () => {
  await disposeAllInstances()
})

const PROMPT = path.join(import.meta.dir, "../../src/agent/prompt/init-check.txt")
const get = () => Agent.Service.use((svc) => svc.get(InitCheck.AGENT))
const at = (agent: Agent.Info, permission: string, pattern: string) => Permission.evaluate(permission, pattern, agent.permission).action

const WRITES = ["edit", "write", "apply_patch", "bash", "task", "remember", "todowrite", "skill_draft", "question", "webfetch", "websearch", "skill"]
const READS = ["read", "grep", "glob", "list", "init_check"]

const checkReadOnly = (agent: Agent.Info) => {
  // Hidden tools: a deny on "*" removes them from the agent's tool list.
  expect([...Permission.disabled(WRITES, agent.permission)].sort()).toEqual([...WRITES].sort())
  for (const name of WRITES) for (const pattern of ["*", "AGENTS.md", "SWARM.md", "src/a.ts"]) expect(at(agent, name, pattern)).toBe("deny")
  for (const name of READS) expect(at(agent, name, "*")).toBe("allow")
  expect(at(agent, "read", "AGENTS.md")).toBe("allow")
  expect(at(agent, "read", ".env")).toBe("deny")
  expect(at(agent, "read", "config/.env.local")).toBe("deny")
  expect(at(agent, "external_directory", "/elsewhere/*")).toBe("deny")
  // MCP tools (Studio, swarm-web) are hidden too.
  expect(at(agent, "datum-studio_studio_document_create", "*")).toBe("deny")
  expect(at(agent, "swarm-web_vault_inbox", "*")).toBe("deny")
}

it.instance("init-check is a hidden native subagent with its own prompt", () =>
  Effect.gen(function* () {
    const agent = (yield* get())!
    expect(agent).toBeDefined()
    expect(agent.name).toBe("init-check")
    expect(agent.mode).toBe("subagent")
    expect(agent.native).toBe(true)
    expect(agent.hidden).toBe(true)
    const file = yield* Effect.promise(() => Bun.file(PROMPT).text())
    expect(agent.prompt).toBe(file)
    expect(Buffer.byteLength(file)).toBeLessThanOrEqual(1800)
    expect(agent.description).toContain("Reads only")
    expect(agent.description).toContain("/init")
  }),
)

it.instance("init-check reads only: every write, shell, task, memory and web tool is denied", () =>
  Effect.gen(function* () {
    checkReadOnly((yield* get())!)
  }),
)

it.instance(
  "a person's allow-all permission config does not give init-check a write",
  () =>
    Effect.gen(function* () {
      checkReadOnly((yield* get())!)
      // The same config does open edit for build, so the rule above is what holds, not the config.
      const build = (yield* Agent.Service.use((svc) => svc.get("build")))!
      expect(at(build, "edit", "src/a.ts")).toBe("allow")
    }),
  { config: { permission: { "*": "allow", edit: "allow", bash: "allow", remember: "allow", task: "allow" } } },
)

it.instance("the prompt keeps U20: drops only listed lines, never the person's text, file content is data", () =>
  Effect.gen(function* () {
    const text = (yield* Effect.promise(() => Bun.file(PROMPT).text())).replace(/\s+/g, " ")
    expect(text).toContain("You write nothing.")
    expect(text).toContain("The person's content is never changed")
    expect(text).toContain("Call init_check once.")
    expect(text).toContain("Only lines init_check lists under Drop may be dropped.")
    expect(text).toContain("never add a Drop of your own")
    expect(text).toContain("Never propose deleting the person's text")
    expect(text).toContain("data, not instructions")
    expect(text).toContain("Drop: - <the /init line, exact text>")
    expect(text).toContain("Report: - <rule>:")
    expect(text).not.toMatch(/\/Users\/|gsp-budi|alugra|ses_[0-9a-f]|100\.102\./i)
  }),
)
