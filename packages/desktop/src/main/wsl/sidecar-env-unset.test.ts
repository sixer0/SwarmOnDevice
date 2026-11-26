import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { join } from "node:path"

// Row 109q (ISSUE-106R-1): the generated WSL script must clear any inherited SWARM_SERVER_* before it
// exports OPENCODE_SERVER_*, or swarm-defaults in the guest CLI mirrors the profile's value over ours.
// The script is built inside spawnWslSidecar (it imports electron), so the pin reads the source order.
const source = readFileSync(join(import.meta.dir, "sidecar.ts"), "utf8")
const UNSET = '"unset SWARM_SERVER_PASSWORD SWARM_SERVER_USERNAME"'

describe("wsl sidecar script", () => {
  test("unsets SWARM_SERVER_PASSWORD and SWARM_SERVER_USERNAME", () => {
    expect(source).toContain(UNSET)
  })

  test("the unset line comes before the OPENCODE_SERVER_* exports and the exec", () => {
    const unset = source.indexOf(UNSET)
    const user = source.indexOf("export OPENCODE_SERVER_USERNAME=")
    const pass = source.indexOf("export OPENCODE_SERVER_PASSWORD=")
    const exec = source.indexOf("exec ${shellEscape(opencode)}")
    expect(unset).toBeGreaterThan(-1)
    expect(unset).toBeLessThan(user)
    expect(unset).toBeLessThan(pass)
    expect(pass).toBeLessThan(exec)
  })

  test("shellEscape is still used for the password", () => {
    expect(source).toContain("export OPENCODE_SERVER_PASSWORD=${shellEscape(password)}")
  })
})
