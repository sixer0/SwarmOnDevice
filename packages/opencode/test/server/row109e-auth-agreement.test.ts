// 1.3.9 row 109e (ISSUE-106-5, verification/02_security.md): two readers decide whether the server needs a password.
// The start guards (serve, web, acp, tui worker) call serverPasswordSet(), which reads the live env and lets
// SWARM_SERVER_PASSWORD win over OPENCODE_SERVER_PASSWORD. The auth layer reads OPENCODE_SERVER_PASSWORD through
// Effect Config (ServerAuth.Config). If they disagree, a guard can pass while the listener comes up with auth off.
// Server.listen now refuses to start when ServerAuth.required(config) differs from serverPasswordSet(), and the
// refusal text never carries the password.
//
// The unit cases build the auth config from a ConfigProvider (no env involved), the same way httpapi-cors passes the
// password. The Server.listen cases set the env after the server module has loaded, so the SWARM_* -> OPENCODE_*
// mirror (core/src/swarm-defaults.ts, evaluated on import) does not copy it: that is the disagreement a later
// start-order change could produce. The refusal cases bind no port with the guard in place; the control case binds
// one (port-bind: sandbox off).
import { afterEach, describe, expect, test } from "bun:test"
import { ConfigProvider, Effect } from "effect"
import { ServerAuth } from "../../src/server/auth"
import { Server, authAgreementRefusal } from "../../src/server/server"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances } from "../fixture/fixture"

const CANARY = "row109e-throwaway-password-7c2d"
const NAMES = ["SWARM_SERVER_PASSWORD", "OPENCODE_SERVER_PASSWORD"] as const
const original = Object.fromEntries(NAMES.map((name) => [name, process.env[name]]))

function setEnv(values: Partial<Record<(typeof NAMES)[number], string>>) {
  for (const name of NAMES) {
    const value = values[name]
    if (value === undefined) delete process.env[name]
    else process.env[name] = value
  }
}

afterEach(async () => {
  for (const name of NAMES) {
    if (original[name] === undefined) delete process.env[name]
    else process.env[name] = original[name]
  }
  await disposeAllInstances()
  await resetDatabase()
})

function authConfig(values: Record<string, string>) {
  return Effect.runPromise(
    Effect.gen(function* () {
      return yield* ServerAuth.Config
    }).pipe(
      Effect.provide(ServerAuth.Config.layer),
      Effect.provide(ConfigProvider.layer(ConfigProvider.fromUnknown(values))),
    ),
  )
}

describe("authAgreementRefusal (ISSUE-106-5)", () => {
  test("a ConfigProvider with no password while the env has one is refused, without the password", async () => {
    setEnv({ OPENCODE_SERVER_PASSWORD: CANARY })
    const refusal = authAgreementRefusal(await authConfig({}))
    expect(refusal).toBeString()
    expect(refusal).toContain("refusing to start")
    expect(refusal).not.toContain(CANARY)
  })

  test("a ConfigProvider with a password while the env has none is refused, without the password", async () => {
    setEnv({})
    const refusal = authAgreementRefusal(await authConfig({ OPENCODE_SERVER_PASSWORD: CANARY }))
    expect(refusal).toBeString()
    expect(refusal).toContain("refusing to start")
    expect(refusal).not.toContain(CANARY)
  })

  test("agreement passes: both set, or both unset (an empty value counts as unset on both sides)", async () => {
    setEnv({ OPENCODE_SERVER_PASSWORD: CANARY })
    expect(authAgreementRefusal(await authConfig({ OPENCODE_SERVER_PASSWORD: CANARY }))).toBeUndefined()
    setEnv({})
    expect(authAgreementRefusal(await authConfig({}))).toBeUndefined()
    setEnv({ OPENCODE_SERVER_PASSWORD: "" })
    expect(authAgreementRefusal(await authConfig({ OPENCODE_SERVER_PASSWORD: "" }))).toBeUndefined()
  })
})

describe("Server.listen refuses a disagreement (ISSUE-106-5)", () => {
  // Today's red shape: the guards see SWARM_SERVER_PASSWORD, the auth layer sees no OPENCODE_SERVER_PASSWORD, and
  // the listener would answer anonymously.
  test("SWARM_SERVER_PASSWORD set without its OPENCODE_SERVER_PASSWORD mirror: refused, auth would be off", async () => {
    setEnv({ SWARM_SERVER_PASSWORD: CANARY })
    const error = await Server.listen({ hostname: "127.0.0.1", port: 0 }).then(
      async (listener) => {
        await listener.stop(true)
        return undefined
      },
      (cause: unknown) => cause,
    )
    expect(error).toBeInstanceOf(Error)
    expect(String((error as Error).message)).toContain("refusing to start")
    expect(String((error as Error).message)).not.toContain(CANARY)
  })

  test('SWARM_SERVER_PASSWORD="" with OPENCODE_SERVER_PASSWORD set: refused, the guards would see no password', async () => {
    setEnv({ SWARM_SERVER_PASSWORD: "", OPENCODE_SERVER_PASSWORD: CANARY })
    const error = await Server.listen({ hostname: "127.0.0.1", port: 0 }).then(
      async (listener) => {
        await listener.stop(true)
        return undefined
      },
      (cause: unknown) => cause,
    )
    expect(error).toBeInstanceOf(Error)
    expect(String((error as Error).message)).toContain("refusing to start")
    expect(String((error as Error).message)).not.toContain(CANARY)
  })

  test("control (port-bind): OPENCODE_SERVER_PASSWORD set alone still starts", async () => {
    setEnv({ OPENCODE_SERVER_PASSWORD: CANARY })
    const listener = await Server.listen({ hostname: "127.0.0.1", port: 0 })
    try {
      expect(listener.port).toBeGreaterThan(0)
    } finally {
      await listener.stop(true)
    }
  })
})
