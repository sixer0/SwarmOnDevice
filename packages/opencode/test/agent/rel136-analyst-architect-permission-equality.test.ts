// 1.3.6 row 44 (U4, register L1/L2/L4, security row): the new grouped agents `analyst` and `architect` get planner's
// permissions exactly, never wider. Three layers carry those permissions and each is pinned here:
//   L1 agent.ts      the resolved ruleset of each agent deep-equals planner's (Agent.Service, Studio baseline applied:
//                    once without the built-in datum-studio server, where the Studio allows are stripped, and once in
//                    an app-like process, where the built-in server binds and the allows stay).
//   L2 read-class.ts READ_SHELL_ROLES is exactly planner, analyst, architect, data-collector (the role check in
//                    Permission.ask; the refusal behaviour itself is tested in rel127-u7-read-roles).
//   L4 core baseline AGENT_BASELINE entries of analyst and architect equal planner's.
import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs"
import path from "node:path"
import { Effect } from "effect"
import { AGENT_BASELINE } from "@opencode-ai/core/swarm-permission-baseline"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { Agent, READ_SHELL_ROLES as AGENT_READ_SHELL_ROLES } from "../../src/agent/agent"
import { READ_SHELL_ROLES } from "../../src/permission/autonomy-parts/read-class"
import { Auth } from "../../src/auth"
import { Config } from "../../src/config/config"
import { RuntimeFlags } from "../../src/effect/runtime-flags"
import { Plugin } from "../../src/plugin"
import { Provider } from "../../src/provider/provider"
import { Skill } from "../../src/skill"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const it = testEffect(
  LayerNode.compile(
    LayerNode.group([Agent.node, Plugin.node, Provider.node, Auth.node, Config.node, Skill.node, RuntimeFlags.node]),
    [[RuntimeFlags.node, RuntimeFlags.layer({})]],
  ),
)

const NEW_ROLES = ["analyst", "architect"] as const

afterEach(async () => {
  await disposeAllInstances()
})

describe("L2: READ_SHELL_ROLES", () => {
  test("holds exactly planner, analyst, architect and data-collector", () => {
    expect([...READ_SHELL_ROLES].sort()).toEqual(["analyst", "architect", "data-collector", "planner"])
    // agent.ts re-exports the same set, so the two cannot drift.
    expect(AGENT_READ_SHELL_ROLES).toBe(READ_SHELL_ROLES)
  })
})

describe("L4: AGENT_BASELINE (core)", () => {
  test("analyst and architect entries equal planner's", () => {
    const baseline = AGENT_BASELINE as Record<string, unknown>
    expect(baseline.planner).toBeDefined()
    for (const name of NEW_ROLES) expect([name, baseline[name]]).toEqual([name, baseline.planner])
  })
})

it.instance("L1: resolved rulesets of analyst and architect deep-equal planner's (no built-in Studio server)", () =>
  Effect.gen(function* () {
    const planner = yield* Agent.Service.use((svc) => svc.get("planner"))
    if (!planner) throw new Error("planner is not registered")
    expect(planner.permission.length).toBeGreaterThan(0)
    for (const name of NEW_ROLES) {
      const agent = yield* Agent.Service.use((svc) => svc.get(name))
      if (!agent) throw new Error(`agent ${name} is not registered`)
      expect([name, agent.permission]).toEqual([name, planner.permission])
      expect(agent.mode).toBe(planner.mode)
    }
  }),
)

// ---- In a process that looks like the app's utility process, so the built-in datum-studio binds (s02 method) ----

function resources(base: string) {
  const res = path.join(base, "Swarm.app", "Contents", "Resources")
  fs.mkdirSync(path.join(res, "datum-studio"), { recursive: true })
  fs.writeFileSync(path.join(res, "app.asar"), "")
  const launcher = path.join(res, "datum-studio", "datum-studio-launcher")
  fs.writeFileSync(launcher, "#!/bin/sh\nexit 3\n")
  fs.chmodSync(launcher, 0o755)
  return res
}

/** Full permission rulesets as the real Agent service resolves them in an app-like process. */
function rulesetsInApp(base: string): { mcp: unknown; rules: Record<string, unknown> } {
  const res = resources(base)
  const xdg = path.join(base, "xdg")
  for (const name of ["home", "config", "data", "state", "cache"]) fs.mkdirSync(path.join(xdg, name), { recursive: true })
  const project = path.join(base, "project")
  fs.mkdirSync(project)
  const src = (rel: string) => JSON.stringify(path.join(import.meta.dir, "../../src", rel))
  const script = `
    Object.defineProperty(process, "type", { value: "utility", configurable: true, writable: true })
    Object.defineProperty(process, "resourcesPath", { value: ${JSON.stringify(res)}, configurable: true, writable: true })
    const { Effect, Layer } = await import("effect")
    const { LayerNode } = await import("@opencode-ai/core/effect/layer-node")
    const { Agent } = await import(${src("agent/agent.ts")})
    const { Auth } = await import(${src("auth/index.ts")})
    const { Config } = await import(${src("config/config.ts")})
    const { RuntimeFlags } = await import(${src("effect/runtime-flags.ts")})
    const { Plugin } = await import(${src("plugin/index.ts")})
    const { Provider } = await import(${src("provider/provider.ts")})
    const { Skill } = await import(${src("skill/index.ts")})
    const { provideInstance, testInstanceStoreLayer } = await import(${JSON.stringify(path.join(import.meta.dir, "../fixture/fixture.ts"))})
    const program = Effect.gen(function* () {
      const mcp = (yield* (yield* Config.Service).get()).mcp
      const rules = {}
      for (const name of ["planner", "analyst", "architect"]) {
        const agent = yield* Agent.Service.use((svc) => svc.get(name))
        rules[name] = agent ? agent.permission : null
      }
      return { mcp, rules }
    }).pipe(
      provideInstance(${JSON.stringify(project)}),
      Effect.provide(
        Layer.mergeAll(
          LayerNode.compile(
            LayerNode.group([Agent.node, Plugin.node, Provider.node, Auth.node, Config.node, Skill.node, RuntimeFlags.node]),
            [[RuntimeFlags.node, RuntimeFlags.layer({})]],
          ),
          testInstanceStoreLayer,
        ),
      ),
    )
    console.log("RESULT" + JSON.stringify(await Effect.runPromise(program)))
    process.exit(0)
  `
  const result = Bun.spawnSync([process.execPath, "-e", script], {
    cwd: path.join(import.meta.dir, "../.."),
    env: {
      ...process.env,
      OPENCODE_TEST_HOME: path.join(xdg, "home"),
      XDG_CONFIG_HOME: path.join(xdg, "config"),
      XDG_DATA_HOME: path.join(xdg, "data"),
      XDG_STATE_HOME: path.join(xdg, "state"),
      XDG_CACHE_HOME: path.join(xdg, "cache"),
    },
    stdout: "pipe",
    stderr: "pipe",
  })
  const line = result.stdout
    .toString()
    .split("\n")
    .find((item) => item.startsWith("RESULT"))
  if (!line) throw new Error(result.stderr.toString())
  return JSON.parse(line.slice("RESULT".length))
}

describe("in the app (built-in datum-studio present, Studio allows kept)", () => {
  test("L1: resolved rulesets of analyst and architect deep-equal planner's", async () => {
    await using tmp = await tmpdir()
    const { mcp, rules } = rulesetsInApp(tmp.path)
    expect((mcp as Record<string, { command?: string[] }>)["datum-studio"]?.command?.[0]).toEndWith(
      "datum-studio/datum-studio-launcher",
    )
    const planner = rules.planner as { permission: string; action: string }[] | null
    if (!planner) throw new Error("planner is not registered")
    // the Studio allows survived, so this compares the baseline-applied ruleset, not a stripped one
    expect(planner.some((rule) => rule.permission === "datum-studio_studio_figure_preview" && rule.action === "allow")).toBe(
      true,
    )
    for (const name of NEW_ROLES) expect([name, rules[name]]).toEqual([name, planner])
  }, 60_000)
})
