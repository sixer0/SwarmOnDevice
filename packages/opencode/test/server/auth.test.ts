import { afterEach, describe, expect, test } from "bun:test"
import { Option, Redacted } from "effect"
// Flag is imported before ServerAuth on purpose: AC-1 reproduces the compiled-binary order,
// where the Flag snapshot is taken before the env is filled (1.3.9 row 78).
import { Flag } from "@opencode-ai/core/flag/flag"
import { ServerAuth } from "../../src/server/auth"

const KEYS = ["OPENCODE_SERVER_PASSWORD", "OPENCODE_SERVER_USERNAME"] as const
const original = Object.fromEntries(KEYS.map((key) => [key, process.env[key]])) as Record<
  (typeof KEYS)[number],
  string | undefined
>

// Assigning undefined to process.env stores the string "undefined": delete instead.
function setEnv(key: (typeof KEYS)[number], value: string | undefined) {
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}

afterEach(() => {
  for (const key of KEYS) setEnv(key, original[key])
})

describe("ServerAuth", () => {
  test("reads the password from the environment at call time, after Flag has loaded", () => {
    expect(Flag).toBeDefined()
    setEnv("OPENCODE_SERVER_USERNAME", undefined)
    setEnv("OPENCODE_SERVER_PASSWORD", "late-secret")

    expect(ServerAuth.header()).toBe(`Basic ${Buffer.from("opencode:late-secret").toString("base64")}`)
  })

  test("does not emit auth headers without a password", () => {
    setEnv("OPENCODE_SERVER_PASSWORD", undefined)
    setEnv("OPENCODE_SERVER_USERNAME", "alice")

    expect(ServerAuth.header()).toBeUndefined()
    expect(ServerAuth.headers()).toBeUndefined()
  })

  test("treats an empty password as no password", () => {
    setEnv("OPENCODE_SERVER_PASSWORD", "")
    setEnv("OPENCODE_SERVER_USERNAME", "alice")

    expect(ServerAuth.header()).toBeUndefined()
    expect(ServerAuth.headers()).toBeUndefined()
  })

  test("defaults to the opencode username", () => {
    setEnv("OPENCODE_SERVER_PASSWORD", "secret")
    setEnv("OPENCODE_SERVER_USERNAME", undefined)

    expect(ServerAuth.headers()).toEqual({
      Authorization: `Basic ${Buffer.from("opencode:secret").toString("base64")}`,
    })
  })

  test("uses the configured username", () => {
    setEnv("OPENCODE_SERVER_PASSWORD", "secret")
    setEnv("OPENCODE_SERVER_USERNAME", "alice")

    expect(ServerAuth.headers()).toEqual({
      Authorization: `Basic ${Buffer.from("alice:secret").toString("base64")}`,
    })
  })

  test("prefers explicit credentials", () => {
    setEnv("OPENCODE_SERVER_PASSWORD", "secret")
    setEnv("OPENCODE_SERVER_USERNAME", "alice")

    expect(ServerAuth.headers({ password: "cli-secret", username: "bob" })).toEqual({
      Authorization: `Basic ${Buffer.from("bob:cli-secret").toString("base64")}`,
    })
  })

  test("validates decoded credentials against effect config", () => {
    const config = { password: Option.some("secret"), username: "alice" }

    expect(ServerAuth.required(config)).toBe(true)
    expect(ServerAuth.authorized({ username: "alice", password: Redacted.make("secret") }, config)).toBe(true)
    expect(ServerAuth.authorized({ username: "opencode", password: Redacted.make("secret") }, config)).toBe(false)
  })
})
