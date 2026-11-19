// 1.3.5 BK-B2 (CS-2 bridge side): the `start` command carries the optional per-launch desktop nonce, handled like the
// password (SC-34). A malformed value is refused at the wire check; the builder copies it only when present.
import { describe, expect, test } from "bun:test"
import { buildStartCommand, isBridgeCommand, type BridgeStartConfig } from "./protocol"

const NONCE = "A".repeat(43)
const config: BridgeStartConfig = {
  serverUrl: "http://127.0.0.1:4096",
  username: "opencode",
  password: "pw",
  userDataDir: "/tmp/u",
  resourcesDir: "/tmp/r",
  port: 47317,
  cert: "CERT",
  key: "KEY",
}

describe("BK-B2 start command desktop nonce", () => {
  test("a start without a nonce is valid and has no nonce key (serve mode)", () => {
    const command = buildStartCommand(config)
    expect(isBridgeCommand(command)).toBe(true)
    expect(command).not.toHaveProperty("desktopNonce")
  })

  test("a well-formed nonce is copied into start and accepted", () => {
    const command = buildStartCommand({ ...config, desktopNonce: NONCE })
    expect(command.desktopNonce).toBe(NONCE)
    expect(isBridgeCommand(command)).toBe(true)
    expect(isBridgeCommand({ ...command, desktopNonce: "x".repeat(128) })).toBe(true)
  })

  test.each([
    ["too short", "a".repeat(31)],
    ["too long", "a".repeat(129)],
    ["bad character", "a".repeat(42) + "="],
    ["space", "a".repeat(40) + " ab"],
    ["empty", ""],
    ["number", 42],
    ["null", null],
  ])("a malformed nonce (%s) is refused", (_name, value) => {
    expect(isBridgeCommand({ ...buildStartCommand(config), desktopNonce: value })).toBe(false)
  })
})
