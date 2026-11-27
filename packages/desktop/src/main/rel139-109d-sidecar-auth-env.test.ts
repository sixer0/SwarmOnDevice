import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join, resolve } from "node:path"
import { createSidecarEnv } from "./sidecar-env"

// 1.3.9 row 109d (verification/01b_cli_attach.md ISSUE-1). The sidecar sets its own OPENCODE_SERVER_* pair
// (sidecar.ts prepareSidecarEnv) and then imports the server, whose swarm-defaults mirror copies every SWARM_* to
// OPENCODE_* (core swarm-defaults.ts, always overwriting). An inherited SWARM_SERVER_PASSWORD (login shell through
// preferAppEnv, or the launching process) therefore replaced the sidecar's password: "" turned auth off, any other value
// gave a 401 to the app. Adapted from the row 105 probe (verification/01b_cli_attach_harness/sidecar-order-probe.ts):
// the child gets the env the app spawns it with (createSidecarEnv), does what prepareSidecarEnv does, imports the
// server entry (src/node.ts, the virtual:opencode-server module) and reads ServerAuth.Config. No port, booleans only.

const OC = resolve(import.meta.dir, "../../../opencode")
const BUN = process.execPath
let root = ""
let child = ""

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "rel139-109d-"))
  child = join(root, "child.ts")
  writeFileSync(
    child,
    [
      `const pw = process.env.R109D_SIDECAR_PW!`,
      `delete process.env.R109D_SIDECAR_PW`,
      // Same assignment as sidecar.ts prepareSidecarEnv (the credential part), then the in-process drop it runs first.
      `const { dropInheritedServerCredentials } = await import(${JSON.stringify(join(import.meta.dir, "sidecar-env.ts"))})`,
      `if (process.env.R109D_IN_PROCESS === "1") dropInheritedServerCredentials(process.env)`,
      `Object.assign(process.env, { OPENCODE_SERVER_USERNAME: "opencode", OPENCODE_SERVER_PASSWORD: pw })`,
      `await import(${JSON.stringify(OC + "/src/node.ts")})`,
      `const { Effect } = await import(Bun.resolveSync("effect", ${JSON.stringify(OC)}))`,
      `const { ServerAuth } = await import(${JSON.stringify(OC + "/src/server/auth.ts")})`,
      `const cfg = await Effect.runPromise(ServerAuth.Config.pipe(Effect.provide(ServerAuth.Config.layer)))`,
      `const got = cfg.password._tag === "Some" ? cfg.password.value : undefined`,
      `console.log("R109D " + JSON.stringify({ authRequired: ServerAuth.required(cfg), passwordIsSidecars: got === pw, usernameIsSidecars: cfg.username === "opencode" }))`,
      `process.exit(0)`,
    ].join("\n"),
  )
})

afterAll(() => {
  if (root) rmSync(root, { recursive: true, force: true })
})

function run(base: Record<string, string>, options: { viaCreateSidecarEnv: boolean; inProcess: boolean }) {
  const home = join(root, `home-${crypto.randomUUID()}`)
  for (const dir of ["", "xdg/config", "xdg/data", "xdg/state", "xdg/cache"]) mkdirSync(join(home, dir), { recursive: true })
  const parent: Record<string, string> = {
    PATH: process.env.PATH ?? "/usr/bin:/bin",
    HOME: home,
    TMPDIR: tmpdir(),
    XDG_CONFIG_HOME: join(home, "xdg/config"),
    XDG_DATA_HOME: join(home, "xdg/data"),
    XDG_STATE_HOME: join(home, "xdg/state"),
    XDG_CACHE_HOME: join(home, "xdg/cache"),
    ...base,
  }
  const env = options.viaCreateSidecarEnv ? createSidecarEnv(parent, undefined, process.platform, null) : parent
  const sidecarPw = `sidecar-${crypto.randomUUID()}`
  const out = Bun.spawnSync([BUN, child], {
    cwd: root,
    env: { ...env, R109D_SIDECAR_PW: sidecarPw, R109D_IN_PROCESS: options.inProcess ? "1" : "0" },
    stdout: "pipe",
    stderr: "pipe",
  })
  const line = out.stdout.toString().split("\n").find((l) => l.startsWith("R109D "))
  if (!line) throw new Error(`child gave no result (exit ${out.exitCode}): ${out.stderr.toString().slice(-2000)}`)
  return JSON.parse(line.slice("R109D ".length)) as { authRequired: boolean; passwordIsSidecars: boolean; usernameIsSidecars: boolean }
}

const SIDECAR_WINS = { authRequired: true, passwordIsSidecars: true, usernameIsSidecars: true }

describe("rel139_109d inherited SWARM_SERVER_* never replaces the sidecar's own server password", () => {
  test("control: nothing inherited, the sidecar's password is the server's", () => {
    expect(run({}, { viaCreateSidecarEnv: true, inProcess: false })).toEqual(SIDECAR_WINS)
  }, 60_000)

  test("an inherited empty SWARM_SERVER_PASSWORD does not turn server auth off (spawn env)", () => {
    expect(run({ SWARM_SERVER_PASSWORD: "" }, { viaCreateSidecarEnv: true, inProcess: false })).toEqual(SIDECAR_WINS)
  }, 60_000)

  test("an inherited other SWARM_SERVER_PASSWORD/USERNAME does not replace the app's own pair (spawn env)", () => {
    const base = { SWARM_SERVER_PASSWORD: `other-${crypto.randomUUID()}`, SWARM_SERVER_USERNAME: "someone" }
    expect(run(base, { viaCreateSidecarEnv: true, inProcess: false })).toEqual(SIDECAR_WINS)
  }, 60_000)

  test("in-process layer: prepareSidecarEnv's drop also holds when the env did not come from createSidecarEnv", () => {
    expect(run({ SWARM_SERVER_PASSWORD: "" }, { viaCreateSidecarEnv: false, inProcess: true })).toEqual(SIDECAR_WINS)
    const other = { SWARM_SERVER_PASSWORD: `other-${crypto.randomUUID()}`, SWARM_SERVER_USERNAME: "someone" }
    expect(run(other, { viaCreateSidecarEnv: false, inProcess: true })).toEqual(SIDECAR_WINS)
  }, 60_000)

  test("createSidecarEnv drops every spelling of the inherited pair and nothing else", () => {
    const env = createSidecarEnv(
      { PATH: "/bin", SWARM_SERVER_PASSWORD: "", SWARM_SERVER_USERNAME: "u", swarm_server_password: "x", SWARM_SERVER_PASSWORD_HINT: "keep" },
      undefined,
      "darwin",
      null,
    )
    expect(env).toEqual({ PATH: "/bin", SWARM_SERVER_PASSWORD_HINT: "keep", OPENCODE_EXPERIMENTAL_WORKSPACES: "false" })
  })

  test("sidecar.ts drops the inherited pair before it sets its own, and before the server import", () => {
    const source = readFileSync(join(import.meta.dir, "sidecar.ts"), "utf8")
    const fn = source.slice(source.indexOf("function prepareSidecarEnv("))
    expect(fn.indexOf("dropInheritedServerCredentials(process.env)")).toBeGreaterThan(-1)
    expect(fn.indexOf("dropInheritedServerCredentials(process.env)")).toBeLessThan(fn.indexOf("Object.assign(process.env"))
  })
})
