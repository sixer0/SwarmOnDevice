// G-6b2 (C85, delta Q 3.2, 3.5): query messages and their validators; host-runner routing of `query-result` and the
// parent-port `queryBroker` transport; lifecycle routing of `query-run` through main's broker (fake forks, no Electron).
import { afterAll, describe, expect, test } from "bun:test"
import { EventEmitter } from "node:events"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { runStudioHost, type ParentPortLike } from "./host-runner"
import { studioDescriptorPath } from "./descriptor"
import { studioStoreRoot, type StudioLayout } from "./layout"
import { startStudioHost, type ForkHost, type HostChild } from "./lifecycle"
import {
  clampQueryLimits,
  isHostCommand,
  isHostMessage,
  isQueryProcessMessage,
  QUERY_LIMITS_MAX,
  type HostMessage,
  type HostServerStartOptions,
  type QueryBroker,
  type QueryRunRequest,
  type StudioHostModule,
} from "./protocol"
import type { ForkQuery, QueryChild } from "./query-broker"

const BASE = mkdtempSync(join(tmpdir(), "g6b2-protocol-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))

const LIMITS = { rows: 200, hashRows: 100_000, resultBytes: 524_288, cellBytes: 4_096, timeoutMs: 5_000 }
const RUN = { type: "query-run", id: "0123456789abcdef", dbPath: "/p/docs/00_register/data/project.sqlite", sql: "select 1", params: [1, "a", null], limits: LIMITS }
const OK = { type: "query-result", id: "0123456789abcdef", ok: true, columns: ["a"], rows: [[1]], rowCount: 1, truncated: false, resultSha256: "c".repeat(64), ms: 3 }
const FAIL = { type: "query-result", id: "0123456789abcdef", ok: false, code: "DATA_QUERY_UNAVAILABLE", message: "x", details: { reason: "queue" } }

describe("G-6b2 protocol validators", () => {
  test("isHostMessage accepts a fully typed query-run and refuses malformed ones", () => {
    expect(isHostMessage(RUN)).toBe(true)
    const bad: Record<string, unknown>[] = [
      { id: "0123456789ABCDEF" },
      { id: "short" },
      { dbPath: "relative/project.sqlite" },
      { dbPath: "/p/\0/project.sqlite" },
      { sql: "" },
      { sql: "s".repeat(20_001) },
      { params: Array.from({ length: 51 }, () => 1) },
      { params: [{ a: 1 }] },
      { params: [Number.NaN] },
      { params: "1" },
      { limits: undefined },
      { limits: { ...LIMITS, rows: 0 } },
      { limits: { ...LIMITS, timeoutMs: 1.5 } },
      { limits: { ...LIMITS, cellBytes: "4096" } },
    ]
    for (const over of bad) expect(isHostMessage({ ...RUN, ...over })).toBe(false)
    expect(isHostMessage({ ...RUN, sql: "s".repeat(20_000), params: Array.from({ length: 50 }, () => null) })).toBe(true)
  })

  test("isHostCommand accepts query-result ok and fail and refuses malformed ones", () => {
    expect(isHostCommand(OK)).toBe(true)
    expect(isHostCommand(FAIL)).toBe(true)
    const bad: Record<string, unknown>[] = [
      { ...OK, id: undefined },
      { ...OK, resultSha256: "nothex" },
      { ...OK, rows: [[1, 2]] },
      { ...OK, rows: [[{}]] },
      { ...OK, rows: Array.from({ length: QUERY_LIMITS_MAX.rows + 1 }, () => [1]) },
      { ...OK, ok: "true" },
      { ...OK, ms: -1 },
      { ...FAIL, code: "HOST_BAD_COMMAND" },
      { ...FAIL, details: [] },
      { ...FAIL, message: 1 },
    ]
    for (const v of bad) expect(isHostCommand(v)).toBe(false)
  })

  test("query process messages and the limit clamp (never raised)", () => {
    expect(isQueryProcessMessage({ type: "ready" })).toBe(true)
    expect(isQueryProcessMessage({ ...OK, type: "result" })).toBe(true)
    expect(isQueryProcessMessage({ ...OK, type: "result", id: 7 })).toBe(false)
    expect(isQueryProcessMessage({ type: "run" })).toBe(false)
    expect(clampQueryLimits({ rows: 10, hashRows: 10, resultBytes: 10, cellBytes: 10, timeoutMs: 10 })).toEqual({ rows: 10, hashRows: 10, resultBytes: 10, cellBytes: 10, timeoutMs: 10 })
    expect(clampQueryLimits({ rows: 1e6, hashRows: 1e9, resultBytes: 1e9, cellBytes: 1e9, timeoutMs: 1e9 })).toEqual({ ...QUERY_LIMITS_MAX })
  })
})

describe("G-6b2 host-runner query routing", () => {
  function harness() {
    const posted: HostMessage[] = []
    let listener: ((event: { data: unknown }) => void) | undefined
    const port: ParentPortLike = { postMessage: (m) => void posted.push(m), on: (_e, l) => void (listener = l) }
    let broker: QueryBroker | undefined
    const mod: StudioHostModule = {
      openHostStore: async () => ({ close: async () => {} }),
      closeHostStore: async () => {},
      configureTemplateSource: () => {},
      startStudioHostServer: async (o: HostServerStartOptions) => {
        broker = o.queryBroker
        return { url: "http://127.0.0.1:1/mcp", close: async () => {} }
      },
    }
    runStudioHost(port, async () => mod, { onStopped: () => {} })
    const send = (data: unknown) => listener!({ data })
    return { posted, send, broker: () => broker!, settle: () => new Promise((r) => setTimeout(r, 10)) }
  }
  const START = { type: "start", token: "a".repeat(64), hostname: "127.0.0.1", storeRoot: "/s", storeLogFile: "/s/l", templatesDir: "/t", assetRepoRoot: "/a", release: "1.3.7" }

  test("startStudioHostServer gets queryBroker; run posts query-run and resolves on main's query-result; no HOST_BAD_COMMAND", async () => {
    const h = harness()
    h.send(START)
    await h.settle()
    const { type: _t, ...request } = RUN
    const pending = h.broker().run(request as QueryRunRequest)
    expect(h.posted.at(-1)).toEqual(RUN as HostMessage)
    h.send(OK)
    const { type: _o, ...ok } = OK
    expect(await pending).toEqual(ok as never)
    h.send({ ...OK, id: "ffffffffffffffff" })
    h.send({ ...OK, rows: "bad" })
    const codes = h.posted.filter((m) => m.type === "error").map((m) => (m.type === "error" ? m.error.code : ""))
    expect(codes).toEqual(["HOST_BAD_COMMAND"])
    expect(h.posted.some((m) => m.type === "log" && m.message === "query-result with an unknown id dropped")).toBe(true)
  })

  test("a malformed request is refused without posting; stop answers pending queries stopped", async () => {
    const h = harness()
    h.send(START)
    await h.settle()
    const before = h.posted.length
    expect(await h.broker().run({ ...(RUN as unknown as QueryRunRequest), sql: "" })).toMatchObject({ ok: false, code: "DATA_QUERY_INVALID" })
    expect(h.posted.length).toBe(before)
    const { type: _t, ...request } = RUN
    const pending = h.broker().run(request as QueryRunRequest)
    h.send({ type: "stop" })
    expect(await pending).toMatchObject({ ok: false, code: "DATA_QUERY_UNAVAILABLE", details: { reason: "stopped" } })
  })
})

describe("G-6b2 lifecycle routes query-run through main's broker", () => {
  class FakeProc extends EventEmitter {
    readonly pid = 4242
    readonly sent: unknown[] = []
    killed = false
    postMessage(m: unknown) {
      this.sent.push(m)
      this.emit("posted", m)
    }
    kill() {
      this.killed = true
      setTimeout(() => this.emit("exit", 0), 1)
      return true
    }
  }

  test("query-run from the host reaches the warm query process; the answer comes back as query-result; stop kills it", async () => {
    const root = mkdtempSync(join(BASE, "life-"))
    const home = join(root, "home")
    const res = join(root, "Swarm.app", "Contents", "Resources")
    const studio = join(res, "datum-studio")
    for (const dir of [home, join(studio, "assets"), join(studio, "templates"), join(root, "state")]) mkdirSync(dir, { recursive: true })
    const env = { HOME: home, PATH: "/usr/bin:/bin", XDG_DATA_HOME: join(home, ".local", "share"), XDG_STATE_HOME: join(root, "state"), FIXTURE_SECRET: "nope" }
    const layout: StudioLayout = { root: studio, assetsRoot: join(studio, "assets"), templatesDir: join(studio, "templates"), vendorRoot: studio, assetRepoRoot: studio, kind: "packaged" }
    const outMain = join(root, "out", "main")
    mkdirSync(outMain, { recursive: true })
    writeFileSync(join(outMain, "datum-query.js"), "// fixture entry")
    const data = join(root, "proj", "docs", "00_register", "data")
    mkdirSync(data, { recursive: true })
    const dbPath = join(data, "project.sqlite")
    writeFileSync(dbPath, "x")

    const host = new FakeProc()
    host.on("posted", (m: { type: string }) => {
      if (m.type === "start") setTimeout(() => host.emit("message", { type: "ready", url: "http://127.0.0.1:9/mcp", pid: 4242, cwd: studio }), 1)
      if (m.type === "stop") setTimeout(() => host.emit("exit", 0), 1)
    })
    const queries: { path: string; options: Parameters<ForkQuery>[2]; proc: FakeProc }[] = []
    const forkQuery: ForkQuery = (path, _a, options) => {
      const proc = new FakeProc()
      proc.on("posted", (m: { type: string; id: string }) => {
        if (m.type === "run") setTimeout(() => proc.emit("message", { type: "result", id: m.id, ok: true, columns: ["n"], rows: [[2]], rowCount: 1, truncated: false, resultSha256: "d".repeat(64), ms: 1 }), 1)
      })
      setTimeout(() => proc.emit("message", { type: "ready" }), 1)
      queries.push({ path, options, proc })
      return proc as unknown as QueryChild
    }
    const logs: string[] = []
    const handle = await startStudioHost({
      fork: (() => host as unknown as HostChild) as ForkHost,
      forkQuery,
      entryPath: join(outMain, "datum-studio-host.js"),
      layout,
      storeRoot: studioStoreRoot(env, home),
      descriptorPath: studioDescriptorPath(env.XDG_STATE_HOME),
      mainPid: process.pid,
      home,
      resourcesPath: res,
      baseEnv: env,
      renderEnv: { DATUM_RENDER_SOCKET: join(root, "render.sock"), DATUM_RENDER_TOKEN: "f".repeat(64) },
      log: (level, source, message, context) => logs.push(JSON.stringify({ level, source, message, context })),
      readyTimeoutMs: 2_000,
      stopTimeoutMs: 500,
    })
    expect(queries).toHaveLength(1)
    expect(queries[0]!.path).toBe(join(outMain, "datum-query.js"))
    expect(queries[0]!.options.serviceName).toBe("datum-query")
    expect(queries[0]!.options.cwd).toBe(studio)
    // Allow-list env only: no render socket/token, no shell secret.
    expect(queries[0]!.options.env).toEqual({ HOME: home, PATH: "/usr/bin:/bin", XDG_DATA_HOME: env.XDG_DATA_HOME, XDG_STATE_HOME: env.XDG_STATE_HOME })

    host.emit("message", { ...RUN, dbPath, sql: "select secret_sql_text" })
    const ok = (m: unknown) => (m as { type?: string }).type === "query-result"
    const end = Date.now() + 2_000
    while (!host.sent.some(ok) && Date.now() < end) await new Promise((r) => setTimeout(r, 5))
    expect(host.sent.find(ok)).toEqual({ type: "query-result", id: RUN.id, ok: true, columns: ["n"], rows: [[2]], rowCount: 1, truncated: false, resultSha256: "d".repeat(64), ms: 1 })
    // Main never forwards the endpoint token or the mission key to the query process.
    const run = queries[0]!.proc.sent[0] as Record<string, unknown>
    expect(Object.keys(run).sort()).toEqual(["dbPath", "id", "limits", "params", "sql", "type"])
    expect(logs.join("\n")).not.toContain("secret_sql_text")

    await handle.stop()
    expect(queries[0]!.proc.killed).toBe(true)
  })
})
