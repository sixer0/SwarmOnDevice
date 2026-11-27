// 1.3.9 row 77 (spec masterplan/01_specs_cli.md change B, AC-5..AC-8; register G4): `swarm run` says what the app
// server answered when a session create or lookup fails, instead of "Session not found", exits 1, and never prints
// the password or the Authorization header.
//
// AC-5 is a pure unit test of createFailureText. AC-6..AC-8 spawn `bun src/index.ts run --attach <stub>` against an
// in-test Bun.serve stub, so they bind a local port (in the agent sandbox they fail with EPERM; the controller runs them).
import { afterEach, describe, expect, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { createFailureText } from "../../../src/cli/cmd/run"

const TEXT_401 = "The app server answered 401 (credentials refused or missing)"
const LOCATION_BODY = JSON.stringify({
  name: "LocationNotFolderError",
  data: { code: "LOCATION_NOT_FOLDER", message: "location is not a folder" },
})

describe("createFailureText (AC-5)", () => {
  test("401 has its own text, whatever the body", () => {
    expect(createFailureText(401, "")).toBe(TEXT_401)
    expect(createFailureText(401, {})).toBe(TEXT_401)
  })

  test("a NamedError body is rendered by its data.message, as a string or as the parsed object", () => {
    expect(createFailureText(400, LOCATION_BODY)).toBe("The app server answered 400: location is not a folder")
    expect(createFailureText(400, JSON.parse(LOCATION_BODY))).toBe(
      "The app server answered 400: location is not a folder",
    )
  })

  test("a plain body follows the status; message is used when data.message is missing", () => {
    expect(createFailureText(500, "x")).toBe("The app server answered 500: x")
    expect(createFailureText(500, "  x  ")).toBe("The app server answered 500: x")
    expect(createFailureText(500, { message: "boom" })).toBe("The app server answered 500: boom")
    expect(createFailureText(502, { code: 7 })).toBe('The app server answered 502: {"code":7}')
  })

  test("an empty body (empty string, empty object as the SDK reports it, undefined) gives the short form", () => {
    expect(createFailureText(503, "")).toBe("The app server answered 503")
    expect(createFailureText(503, {})).toBe("The app server answered 503")
    expect(createFailureText(503, undefined)).toBe("The app server answered 503")
  })

  test("a 500-character body is cut at 200 characters plus ...", () => {
    const body = "a".repeat(500)
    expect(createFailureText(500, body)).toBe(`The app server answered 500: ${"a".repeat(200)}...`)
    expect(createFailureText(500, "b".repeat(200))).toBe(`The app server answered 500: ${"b".repeat(200)}`)
  })
})

// 1.3.9 row 109e (ISSUE-106-4): with `run --attach <url>` the server picks the body, so terminal control text is
// dropped before printing: ESC/CSI/OSC sequences, C0 except tab and newline, DEL, C1, and bidi controls.
describe("createFailureText strips control characters from the server body (ISSUE-106-4)", () => {
  test("an SGR colour and an OSC window-title sequence are removed with their parameters", () => {
    const text = createFailureText(500, "\x1b[31mred\x1b[0m and \x1b]0;x\x07title")
    expect(text).toBe("The app server answered 500: red and title")
    expect(text).not.toContain("\x1b")
    expect(text).not.toContain("\x07")
  })

  test("an OSC ended by ST, a bare ESC pair and a C1 CSI are removed", () => {
    expect(createFailureText(500, "a\x1b]8;;http://x\x1b\\b\x1bcc\x9b2Jd")).toBe("The app server answered 500: abc2Jd")
  })

  // row 109n (ISSUE-106R-5): the newline now becomes one space instead of staying; the bidi code points are escapes
  // (107R R1), same characters as before.
  test("C0 (except tab and newline), DEL, C1 and bidi controls are removed; tab stays, newline becomes a space", () => {
    const body = "a\x00b\x08c\rd\x7fe\x85f\u202eg\u2066h\u2069i\u200fj\u061ck\tl\nm"
    expect(createFailureText(500, body)).toBe("The app server answered 500: abcdefghijk\tl m")
  })

  test("control text inside a JSON message is stripped too, and the 200-character cut counts the clean text", () => {
    expect(createFailureText(400, JSON.stringify({ data: { message: "\x1b[2Jgone\x1b[H" } }))).toBe(
      "The app server answered 400: gone",
    )
    const body = "\x1b[31m".repeat(50) + "a".repeat(200)
    expect(createFailureText(500, body)).toBe(`The app server answered 500: ${"a".repeat(200)}`)
  })

  test("a body that is only control text gives the short form", () => {
    expect(createFailureText(503, "\x1b[0m\x07\u202e")).toBe("The app server answered 503")
  })
})

// 1.3.9 row 109n (ISSUE-106R-5): a hostile `--attach` server must not add lines to the failure text, so every line
// break (LF, CRLF, U+2028, U+2029) and the spaces or tabs around a run of them become one space.
describe("createFailureText prints the server body on one line (ISSUE-106R-5)", () => {
  test("LF and CRLF become a single space", () => {
    const text = createFailureText(500, "first\nsecond\r\nthird")
    expect(text).toBe("The app server answered 500: first second third")
    expect(text).not.toContain("\n")
    expect(text).not.toContain("\r")
  })

  test("a run of breaks with blanks around it, and U+2028/U+2029, become one space", () => {
    expect(createFailureText(500, "a \r\n\r\n\t b\u2028c\u2029\u2029d")).toBe("The app server answered 500: a b c d")
  })

  test("a fake second line inside a JSON message stays on the first line", () => {
    const text = createFailureText(400, JSON.stringify({ data: { message: "bad\nError: Session not found" } }))
    expect(text).toBe("The app server answered 400: bad Error: Session not found")
    expect(text.split(/\r?\n/)).toHaveLength(1)
  })

  test("leading and trailing breaks are trimmed, and a body of breaks only gives the short form", () => {
    expect(createFailureText(500, "\r\n x \n")).toBe("The app server answered 500: x")
    expect(createFailureText(503, "\n\r\n\u2028")).toBe("The app server answered 503")
  })
})

// ---- subprocess: port-bind, controller to run in the sandbox ----

const cliEntry = path.resolve(import.meta.dir, "../../../src/index.ts")
const PASSWORD = "row77-throwaway-password-5b1f"
const ANSI = /\x1b\[[0-9;]*m/g

type Stub = (req: Request) => Response | Promise<Response>
type Result = { exitCode: number; output: string; seenAuth: boolean }

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn()
})

async function runAgainst(stub: Stub, extraArgs: string[] = []): Promise<Result> {
  let seenAuth = false
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    fetch(req) {
      if (req.headers.get("authorization")) seenAuth = true
      return stub(req)
    },
  })
  cleanups.push(() => server.stop(true))
  const home = await fs.mkdtemp(path.join(os.tmpdir(), "row77-"))
  cleanups.push(() => fs.rm(home, { recursive: true, force: true }))

  const proc = Bun.spawn(
    [process.execPath, "run", cliEntry, "run", "--attach", `http://127.0.0.1:${server.port}`, ...extraArgs, "say ok"],
    {
      cwd: home,
      env: {
        ...process.env,
        OPENCODE_TEST_HOME: home,
        HOME: home,
        XDG_CONFIG_HOME: path.join(home, ".config"),
        XDG_DATA_HOME: path.join(home, ".local/share"),
        XDG_STATE_HOME: path.join(home, ".local/state"),
        XDG_CACHE_HOME: path.join(home, ".cache"),
        OPENCODE_DISABLE_PROJECT_CONFIG: "1",
        OPENCODE_PURE: "1",
        OPENCODE_DISABLE_AUTOUPDATE: "1",
        OPENCODE_DISABLE_MODELS_FETCH: "1",
        OPENCODE_SERVER_USERNAME: "opencode",
        OPENCODE_SERVER_PASSWORD: PASSWORD,
      },
      stdin: "ignore",
      stdout: "pipe",
      stderr: "pipe",
    },
  )
  const [stdout, stderr, exitCode] = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
    proc.exited,
  ])
  return { exitCode, output: (stdout + stderr).replace(ANSI, ""), seenAuth }
}

function expectNoSecret(result: Result) {
  expect(result.output).not.toContain(PASSWORD)
  expect(result.output).not.toContain(Buffer.from(`opencode:${PASSWORD}`).toString("base64"))
  expect(result.output).not.toContain("Authorization")
}

describe("swarm run --attach on a failed create or lookup (AC-6..AC-8, port-bind)", () => {
  test(
    "AC-6: a 401 on create prints the 401 line, exits 1, and never prints the password",
    async () => {
      const result = await runAgainst(() => new Response(null, { status: 401 }))
      expect(result.output).toContain(`Error: ${TEXT_401}`)
      expect(result.output).not.toContain("Session not found")
      expect(result.exitCode).toBe(1)
      expect(result.seenAuth).toBe(true)
      expectNoSecret(result)
    },
    60_000,
  )

  test(
    "AC-7: --session with a 404 keeps 'Session not found'",
    async () => {
      const result = await runAgainst(
        () =>
          Response.json(
            { name: "NotFoundError", data: { message: "Session not found: ses_row77" } },
            { status: 404 },
          ),
        ["--session", "ses_row77"],
      )
      expect(result.output).toContain("Error: Session not found")
      expect(result.output).not.toContain("The app server answered")
      expect(result.exitCode).toBe(1)
      expectNoSecret(result)
    },
    60_000,
  )

  test(
    "AC-7: --session with a 401 prints the 401 line",
    async () => {
      const result = await runAgainst(() => new Response(null, { status: 401 }), ["--session", "ses_row77"])
      expect(result.output).toContain(`Error: ${TEXT_401}`)
      expect(result.output).not.toContain("Session not found")
      expect(result.exitCode).toBe(1)
      expectNoSecret(result)
    },
    60_000,
  )

  test(
    "AC-8: a 400 LocationNotFolderError on create prints the 400 line with the server message",
    async () => {
      const result = await runAgainst(
        () => new Response(LOCATION_BODY, { status: 400, headers: { "content-type": "application/json" } }),
      )
      expect(result.output).toContain("Error: The app server answered 400: location is not a folder")
      expect(result.output).not.toContain("Session not found")
      expect(result.exitCode).toBe(1)
      expectNoSecret(result)
    },
    60_000,
  )
})
