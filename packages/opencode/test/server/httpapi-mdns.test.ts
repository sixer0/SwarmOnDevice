import { afterEach, describe, expect, mock, test } from "bun:test"
import { withTimeout } from "../../src/util/timeout"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances } from "../fixture/fixture"

type Event = { kind: "publish"; port: number; name: string } | { kind: "unpublishAll" } | { kind: "destroy" }
const events: Event[] = []

void mock.module("bonjour-service", () => ({
  Bonjour: class {
    publish(opts: { port: number; name: string }) {
      events.push({ kind: "publish", port: opts.port, name: opts.name })
      return { on: () => {} }
    }
    unpublishAll() {
      events.push({ kind: "unpublishAll" })
    }
    destroy() {
      events.push({ kind: "destroy" })
    }
  },
}))

// Import Server AFTER the mock so the MDNS module picks up the stub.
const { Server } = await import("../../src/server/server")

const original = {
  OPENCODE_SERVER_PASSWORD: process.env.OPENCODE_SERVER_PASSWORD,
  OPENCODE_SERVER_USERNAME: process.env.OPENCODE_SERVER_USERNAME,
}
function setServerEnv(key: "OPENCODE_SERVER_PASSWORD" | "OPENCODE_SERVER_USERNAME", value: string | undefined) {
  if (value === undefined) delete process.env[key]
  else process.env[key] = value
}

afterEach(async () => {
  events.length = 0
  setServerEnv("OPENCODE_SERVER_PASSWORD", original.OPENCODE_SERVER_PASSWORD)
  setServerEnv("OPENCODE_SERVER_USERNAME", original.OPENCODE_SERVER_USERNAME)
  await disposeAllInstances()
  await resetDatabase()
})

describe("HttpApi Server.listen mDNS", () => {
  test("skips publish for loopback hostnames", async () => {
    process.env.OPENCODE_SERVER_PASSWORD = "mdns-secret"
    process.env.OPENCODE_SERVER_USERNAME = "opencode"
    const listener = await Server.listen({ hostname: "127.0.0.1", port: 0, mdns: true })
    try {
      expect(events.filter((e) => e.kind === "publish")).toEqual([])
    } finally {
      await withTimeout(listener.stop(true), 10_000, "timed out stopping loopback mdns listener")
    }
    expect(events.filter((e) => e.kind === "publish")).toEqual([])
  })

  test("publishes for non-loopback hostnames and unpublishes on stop", async () => {
    process.env.OPENCODE_SERVER_PASSWORD = "mdns-secret"
    process.env.OPENCODE_SERVER_USERNAME = "opencode"
    const listener = await Server.listen({ hostname: "0.0.0.0", port: 0, mdns: true })
    try {
      const published = events.filter((e) => e.kind === "publish")
      expect(published.length).toBe(1)
      expect(published[0]!.port).toBe(listener.port)
      expect(published[0]!.name).toBe(`swarm-${listener.port}`)
    } finally {
      await withTimeout(listener.stop(true), 10_000, "timed out stopping mdns listener")
    }
    expect(events.some((e) => e.kind === "unpublishAll")).toBe(true)
    expect(events.some((e) => e.kind === "destroy")).toBe(true)
  })

  test("scope finalizer unpublishes even if stop() is not called for force-close", async () => {
    process.env.OPENCODE_SERVER_PASSWORD = "mdns-secret"
    process.env.OPENCODE_SERVER_USERNAME = "opencode"
    const listener = await Server.listen({ hostname: "0.0.0.0", port: 0, mdns: true })
    expect(events.filter((e) => e.kind === "publish").length).toBe(1)
    // Plain (graceful) stop without close=true should still unpublish.
    await withTimeout(listener.stop(), 10_000, "timed out stopping graceful mdns listener")
    expect(events.some((e) => e.kind === "unpublishAll")).toBe(true)
  })
})
