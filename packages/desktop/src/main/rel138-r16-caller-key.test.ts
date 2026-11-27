// 1.3.8 row 88 (H138-11 R-16, spec SEC 5.4, names N-19): the per-launch caller key is made once in DT main and travels
// only in the sidecar and datum-studio-host start messages. Never in an environment (sidecar env, host env, query env),
// the descriptor (datum-studio.env), a log line, the Keychain or an IPC reply to the renderer. RC-5: one value per launch.
import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { studioDescriptorPath } from "./datum-studio-host/descriptor"
import { runStudioHost, type ParentPortLike } from "./datum-studio-host/host-runner"
import { startStudioHost } from "./datum-studio-host/lifecycle"
import { isHostCommand, type HostMessage, type HostServerStartOptions, type HostStartCommand } from "./datum-studio-host/protocol"
import { createSidecarEnv } from "./sidecar-env"
import { buildStartMessage, createCallerKey, listenWithNonce, parseSidecarCommand } from "./sidecar-start"

const source = (file: string) => readFileSync(join(import.meta.dir, file), "utf8")
const KEY_RE = /^[0-9a-f]{64}$/
const BASE = { hostname: "127.0.0.1", port: 4096, password: "pw", userDataPath: "/u" }

type Launch = { starts: Record<string, unknown>[]; envs: Record<string, string>[]; logs: unknown[]; descriptors: string[] }

/** Starts and stops the host lifecycle against an in-memory child, `times` times, with the given caller key. */
async function launchHost(callerKey: string | undefined, times = 1): Promise<Launch> {
  const root = mkdtempSync(join(tmpdir(), "rel138-r16-"))
  const studio = join(root, "Res", "datum-studio")
  const home = join(root, "home")
  const state = join(root, "state")
  for (const d of [join(studio, "assets"), join(studio, "templates"), home, state]) mkdirSync(d, { recursive: true })
  const layout = { root: studio, assetsRoot: join(studio, "assets"), templatesDir: join(studio, "templates"), vendorRoot: studio, assetRepoRoot: studio, kind: "packaged" as const }
  const baseEnv = { HOME: home, PATH: "/usr/bin:/bin", XDG_STATE_HOME: state, XDG_DATA_HOME: join(home, ".local", "share") }
  const descriptorPath = studioDescriptorPath(state)
  const out: Launch = { starts: [], envs: [], logs: [], descriptors: [] }
  const fork = ((_path: string, _args: string[], options: { env: Record<string, string> }) => {
    out.envs.push(options.env)
    const listeners = { message: new Set<(m: unknown) => void>(), exit: new Set<(c: number) => void>() }
    return {
      pid: 4242,
      postMessage(message: Record<string, unknown>) {
        if (message.type === "start") {
          out.starts.push(message)
          queueMicrotask(() => listeners.message.forEach((l) => l({ type: "ready", url: "http://127.0.0.1:47999/mcp", pid: 4242, cwd: studio })))
        } else if (message.type === "stop") {
          queueMicrotask(() => {
            listeners.message.forEach((l) => l({ type: "stopped" }))
            listeners.exit.forEach((l) => l(0))
          })
        }
      },
      on(event: "message" | "exit", l: (v: never) => void) {
        ;(listeners[event] as Set<unknown>).add(l)
      },
      off(event: "message" | "exit", l: (v: never) => void) {
        ;(listeners[event] as Set<unknown>).delete(l)
      },
      kill: () => true,
    }
  }) as unknown as Parameters<typeof startStudioHost>[0]["fork"]
  for (let i = 0; i < times; i++) {
    const handle = await startStudioHost({
      fork,
      forkQuery: fork as never,
      queryEntryPath: null,
      entryPath: join(root, "entry.js"),
      layout,
      storeRoot: join(home, ".local", "share", "swarm", "datum-studio"),
      descriptorPath,
      mainPid: process.pid,
      home,
      baseEnv,
      callerKey,
      log: (...a) => void out.logs.push(a),
      missionCallerCwd: join(root, "mc-cwd"),
    })
    out.descriptors.push(readFileSync(descriptorPath, "utf8"))
    await handle.stop()
  }
  return out
}

describe("rel138 R-16 caller key (row 88)", () => {
  test("rel138_r16_caller_key_in_start_messages_only", async () => {
    const key = createCallerKey()
    expect(key).toMatch(KEY_RE)

    // Sidecar: the start message carries it and parses back with it.
    const message = buildStartMessage({ ...BASE, desktopNonce: "n".repeat(43), callerKey: key })
    expect(message.callerKey).toBe(key)
    const parsed = parseSidecarCommand(JSON.parse(JSON.stringify(message)))
    expect(parsed).toMatchObject({ type: "start", callerKey: key })

    // The sidecar hands it to the server module before listen, and process.env is untouched.
    const calls: string[] = []
    const envBefore = JSON.stringify(process.env)
    await listenWithNonce(parsed as Extract<typeof parsed, { type: "start" }>, {
      DesktopNonce: { set: () => void calls.push("nonce") },
      CallerKey: { set: (value) => void calls.push(`key:${value === key}`) },
      RunLease: { host: () => void calls.push("host") },
      Server: { listen: async () => (calls.push("listen"), { stop() {} }) },
    })
    expect(calls).toEqual(["nonce", "key:true", "host", "listen"])
    expect(JSON.stringify(process.env)).toBe(envBefore)
    expect(Object.values(process.env)).not.toContain(key)
    // The sidecar env is built from process.env only (the key is never an input to it).
    expect(JSON.stringify(createSidecarEnv(process.env))).not.toContain(key)
    // sidecar.ts never gives the key to prepareSidecarEnv (the only process.env write there).
    const sidecar = source("sidecar.ts")
    expect(sidecar).toContain("prepareSidecarEnv(command.password, command.userDataPath)")
    expect(sidecar).not.toMatch(/callerKey/)

    // Host: the start message carries it; the host env, the query env, the descriptor and the logs never do.
    const run = await launchHost(key)
    expect(run.starts).toHaveLength(1)
    expect(run.starts[0]!.callerKey).toBe(key)
    expect(isHostCommand(run.starts[0])).toBe(true)
    expect(JSON.stringify(run.envs) + run.descriptors.join("") + JSON.stringify(run.logs)).not.toContain(key)
  })

  test("rel138_r16_caller_key_distinct_from_token_and_mc_key", async () => {
    const key = createCallerKey()
    const run = await launchHost(key)
    const start = run.starts[0]!
    expect(start.callerKey).toBe(key)
    expect(start.callerKey).not.toBe(start.token)
    expect(start.callerKey).not.toBe(start.missionControlKey)
    // A start whose caller key equals the token or the Mission Control key is refused by the host-command check.
    expect(isHostCommand({ ...start, callerKey: start.token })).toBe(false)
    expect(isHostCommand({ ...start, callerKey: start.missionControlKey })).toBe(false)
    // Two keys are never the same (fresh random per launch).
    expect(createCallerKey()).not.toBe(createCallerKey())
  })

  test("rel138_r16_caller_key_same_across_host_restart (RC-5)", async () => {
    const key = createCallerKey()
    const run = await launchHost(key, 2)
    expect(run.starts).toHaveLength(2)
    expect(run.starts.map((s) => s.callerKey)).toEqual([key, key])
    // Token and Mission Control key are still fresh per host start.
    expect(run.starts[0]!.token).not.toBe(run.starts[1]!.token)
    // index.ts makes it exactly once per launch, outside the sidecar spawn and the host start.
    const index = source("index.ts")
    expect(index.match(/createCallerKey\(/g)).toHaveLength(1)
    expect(index.indexOf("callerKey = createCallerKey()")).toBeLessThan(index.indexOf("createDatumStudio({"))
    expect(index.indexOf("callerKey = createCallerKey()")).toBeLessThan(index.indexOf("spawnLocalServer(hostname"))
  })

  test("rel138_r16_parse_start_rejects_bad_caller_key", async () => {
    const good = createCallerKey()
    for (const bad of [5, "", "a".repeat(63), "A".repeat(64), `${good}0`, "g".repeat(64)]) {
      expect(parseSidecarCommand({ type: "start", ...BASE, callerKey: bad })).toBeUndefined()
    }
    expect(parseSidecarCommand({ type: "start", ...BASE })).toEqual({ type: "start", ...BASE, desktopNonce: undefined })
    // Host side: a malformed key fails the host-command check; the lifecycle drops one and logs without the value.
    const start: HostStartCommand = {
      type: "start",
      token: "a".repeat(64),
      hostname: "127.0.0.1",
      storeRoot: "/s",
      storeLogFile: "/s/l",
      templatesDir: "/t",
      assetRepoRoot: "/r",
      release: "1.3.9",
    }
    expect(isHostCommand({ ...start, callerKey: good })).toBe(true)
    expect(isHostCommand({ ...start, callerKey: "short" })).toBe(false)
    expect(isHostCommand({ ...start, callerKey: 7 })).toBe(false)
    const bad = "Z".repeat(64)
    const run = await launchHost(bad)
    expect(run.starts[0]!.callerKey).toBeUndefined()
    expect(isHostCommand(run.starts[0])).toBe(true)
    expect(JSON.stringify(run.logs)).toContain("caller key malformed")
    expect(JSON.stringify(run.logs)).not.toContain(bad)
    // A generator that does not give a key throws (index.ts then runs with none).
    expect(() => createCallerKey(() => Buffer.alloc(31))).toThrow("caller key generation failed")
  })

  test("rel138_r16_caller_key_host_runner_passes_it_to_the_server_only", async () => {
    const key = createCallerKey()
    const seen: HostServerStartOptions[] = []
    const posted: HostMessage[] = []
    let listener: ((event: { data: unknown }) => void) | undefined
    const port: ParentPortLike = { postMessage: (m) => void posted.push(m), on: (_e, l) => void (listener = l) }
    runStudioHost(port, async () => ({
      openHostStore: async () => ({ close: async () => {} }),
      closeHostStore: async () => {},
      configureTemplateSource: () => {},
      startStudioHostServer: async (o) => (seen.push(o), { url: "http://127.0.0.1:1/mcp", close: async () => {} }),
    }))
    listener!({
      data: { type: "start", token: "a".repeat(64), hostname: "127.0.0.1", storeRoot: "/s", storeLogFile: "/s/l", templatesDir: "/t", assetRepoRoot: "/r", release: "1.3.8", callerKey: key },
    })
    await new Promise((r) => setTimeout(r, 10))
    expect(seen).toHaveLength(1)
    expect(seen[0]!.callerKey).toBe(key)
    expect(JSON.stringify(posted)).not.toContain(key)
  })

  test("rel138_r16_caller_key_not_keychain", () => {
    // The creating module imports nothing but node:crypto: no keychain.ts, key-custody.ts, safeStorage or `security`.
    // Code only: comments may say "no keychain" in prose.
    const creator = source("sidecar-start.ts")
      .split("\n")
      .filter((line) => !/^\s*(\/\/|\/\*\*|\*)/.test(line))
      .join("\n")
    const imports = creator.split("\n").filter((line) => /^\s*import\b/.test(line))
    expect(imports).toEqual(['import { randomBytes } from "node:crypto"'])
    for (const banned of [/keychain/i, /key-custody/, /safeStorage/, /["']security["']/, /execFile|spawn\(/]) expect(creator).not.toMatch(banned)
    // In index.ts the key never sits near a Keychain/safeStorage call: no line names both.
    for (const line of source("index.ts").split("\n")) {
      if (/callerKey/.test(line)) expect(line).not.toMatch(/safeStorage|keychain|setPassword|security/i)
    }
  })

  test("rel138_r16_caller_key_not_sent_to_renderer", () => {
    // No IPC handler, preload bridge or renderer-facing type names the key.
    const files = ["ipc.ts", ...readdirSync(join(import.meta.dir, "..", "preload")).map((f) => join("..", "preload", f))]
    for (const file of files) {
      if (statSync(join(import.meta.dir, file)).isDirectory()) continue
      expect(source(file)).not.toMatch(/callerKey|caller-key|CALLER_KEY/)
    }
    // The registerIpcHandlers deps in index.ts do not receive it.
    const index = source("index.ts")
    const start = index.indexOf("registerIpcHandlers({")
    const block = index.slice(start, index.indexOf("\n  })", start))
    expect(start).toBeGreaterThan(0)
    expect(block).not.toMatch(/callerKey/)
    // And no log call in the touched files names it.
    for (const file of ["index.ts", "sidecar-start.ts", "datum-studio-host/lifecycle.ts", "datum-studio-host/host-runner.ts"]) {
      for (const line of source(file).split("\n").filter((l) => /\blog(ger)?\.(log|warn|error)\(|opts\.log\(|console\./.test(l)))
        expect(line.slice(line.search(/log(ger)?\.(log|warn|error)\(|opts\.log\(|console\./))).not.toMatch(/callerKey/)
    }
  })
})
