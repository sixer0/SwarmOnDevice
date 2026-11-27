// G-6b2 (C85, delta Q 3.3, R-G9): the main-side query broker against a fake fork. Checks: the 5 s bound kills the
// process and a replacement answers the next query; queue cap QUERY_QUEUE_MAX; crash limit QUERY_RESTARTS_MAX per 60 s;
// dbPath rule (suffix, regular file, no link); host stop; log lines without SQL or values (R-G11).
import { afterAll, describe, expect, test } from "bun:test"
import { EventEmitter } from "node:events"
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { QUERY_QUEUE_MAX, QUERY_RESTARTS_MAX, type QueryProcessCommand, type QueryProcessMessage, type QueryResultPayload, type QueryRunRequest } from "./protocol"
import { createQueryBroker, runQueryProcess, type ForkQuery, type QueryChild } from "./query-broker"

const BASE = mkdtempSync(join(tmpdir(), "g6b2-broker-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))

function projectDb(name: string) {
  const data = join(BASE, name, "docs", "00_register", "data")
  mkdirSync(data, { recursive: true })
  const file = join(data, "project.sqlite")
  writeFileSync(file, "fixture")
  return file
}
const DB = projectDb("proj")
const SECRET_SQL = "select secret_column_xyz from t where v = ?"

let seq = 0
function request(over: Partial<QueryRunRequest> = {}): QueryRunRequest {
  seq += 1
  return {
    id: seq.toString(16).padStart(16, "0"),
    dbPath: DB,
    sql: SECRET_SQL,
    params: ["value-must-not-be-logged"],
    limits: { rows: 200, hashRows: 100_000, resultBytes: 524_288, cellBytes: 4_096, timeoutMs: 5_000 },
    ...over,
  }
}

class FakeChild extends EventEmitter implements QueryChild {
  static next = 1000
  readonly pid = FakeChild.next++
  readonly sent: QueryProcessCommand[] = []
  killed = false
  constructor(readonly options: Parameters<ForkQuery>[2], readonly modulePath: string) {
    super()
  }
  postMessage(message: QueryProcessCommand) {
    this.sent.push(message)
  }
  kill() {
    this.killed = true
    setTimeout(() => this.emit("exit", 9), 1)
    return true
  }
  reply(message: QueryProcessMessage) {
    this.emit("message", message)
  }
  answer(id: string) {
    this.reply({ type: "result", id, ok: true, columns: ["n"], rows: [[1]], rowCount: 1, truncated: false, resultSha256: "a".repeat(64), ms: 1 })
  }
  crash(code = 1) {
    this.emit("exit", code)
  }
}

function harness(over: { autoReady?: boolean; exists?: boolean; now?: () => number } = {}) {
  const children: FakeChild[] = []
  const logs: { level: string; source: string; message: string; context?: Record<string, unknown> }[] = []
  const fork: ForkQuery = (modulePath, _args, options) => {
    const child = new FakeChild(options, modulePath)
    children.push(child)
    if (over.autoReady !== false) setTimeout(() => child.reply({ type: "ready" }), 1)
    return child
  }
  const broker = createQueryBroker({
    fork,
    entryPath: "/fixture/out/main/datum-query.js",
    cwd: "/fixture/Res/datum-studio",
    env: { HOME: "/fixture/home" },
    log: (level, source, message, context) => logs.push({ level, source, message, context }),
    exists: () => over.exists !== false,
    ...(over.now ? { now: over.now } : {}),
  })
  return { broker, children, logs, current: () => children.at(-1)! }
}

const tick = (ms = 5) => new Promise((r) => setTimeout(r, ms))
const waitFor = async (check: () => boolean, ms = 2000) => {
  const end = Date.now() + ms
  while (!check() && Date.now() < end) await tick(2)
  return check()
}

describe("G-6b2 query broker (R-G9)", () => {
  test("warm start forks datum-query once; run is sent after ready with clamped limits; the result is relayed", async () => {
    const h = harness()
    h.broker.start()
    expect(h.children).toHaveLength(1)
    expect(h.children[0]!.options).toEqual({ cwd: "/fixture/Res/datum-studio", env: { HOME: "/fixture/home" }, serviceName: "datum-query", stdio: "pipe" })
    expect(h.children[0]!.modulePath).toBe("/fixture/out/main/datum-query.js")
    const req = request({ limits: { rows: 5_000, hashRows: 9_999_999, resultBytes: 9_999_999, cellBytes: 99_999, timeoutMs: 60_000 } })
    const pending = h.broker.run(req)
    expect(await waitFor(() => h.current().sent.length === 1)).toBe(true)
    const sent = h.current().sent[0]!
    expect(sent.type).toBe("run")
    expect(sent.limits).toEqual({ rows: 1_000, hashRows: 100_000, resultBytes: 524_288, cellBytes: 4_096, timeoutMs: 5_000 })
    // Smaller values are kept (never raised).
    expect(h.broker.state).toBe("on")
    h.current().answer(req.id)
    const result = await pending
    expect(result).toEqual({ id: req.id, ok: true, columns: ["n"], rows: [[1]], rowCount: 1, truncated: false, resultSha256: "a".repeat(64), ms: 1 })
    expect(h.children).toHaveLength(1)
    h.broker.stop()
  })

  test("R-G9: a query past timeoutMs ends DATA_QUERY_TIMEOUT, the process is killed and a replacement answers the next query", async () => {
    const h = harness()
    h.broker.start()
    const slow = request({ limits: { rows: 200, hashRows: 100_000, resultBytes: 524_288, cellBytes: 4_096, timeoutMs: 60 } })
    const started = Date.now()
    const timedOut = await h.broker.run(slow)
    expect(timedOut.ok).toBe(false)
    expect(timedOut).toMatchObject({ id: slow.id, ok: false, code: "DATA_QUERY_TIMEOUT" })
    expect(Date.now() - started).toBeLessThan(1_000)
    const first = h.children[0]!
    expect(first.killed).toBe(true)
    expect(h.children).toHaveLength(2)
    // A late answer from the killed process is ignored.
    first.answer(slow.id)
    const next = request()
    const pending = h.broker.run(next)
    expect(await waitFor(() => h.children[1]!.sent.length === 1)).toBe(true)
    h.children[1]!.answer(next.id)
    expect((await pending).ok).toBe(true)
    expect(h.broker.state).toBe("on")
    h.broker.stop()
  })

  test("queue cap: one running plus QUERY_QUEUE_MAX waiting; the next is DATA_QUERY_UNAVAILABLE reason queue", async () => {
    const h = harness()
    h.broker.start()
    await waitFor(() => h.broker.pid !== undefined)
    const running = h.broker.run(request())
    await waitFor(() => h.current().sent.length === 1)
    const waiting = Array.from({ length: QUERY_QUEUE_MAX }, () => h.broker.run(request()))
    const over = await h.broker.run(request())
    expect(over).toMatchObject({ ok: false, code: "DATA_QUERY_UNAVAILABLE", details: { reason: "queue" } })
    h.broker.stop()
    for (const r of await Promise.all([running, ...waiting])) expect(r).toMatchObject({ ok: false, code: "DATA_QUERY_UNAVAILABLE", details: { reason: "stopped" } })
  })

  test("crash: the in-flight query is crashed and the process respawns; more than QUERY_RESTARTS_MAX in 60 s turns the broker off", async () => {
    let clock = 1_000_000
    const h = harness({ now: () => clock })
    h.broker.start()
    for (let i = 0; i < QUERY_RESTARTS_MAX; i++) {
      await waitFor(() => h.children.length === i + 1)
      const pending = h.broker.run(request())
      await waitFor(() => h.current().sent.length === 1)
      h.current().crash()
      expect(await pending).toMatchObject({ ok: false, code: "DATA_QUERY_UNAVAILABLE", details: { reason: "crashed" } })
      clock += 1_000
    }
    expect(h.children).toHaveLength(QUERY_RESTARTS_MAX + 1)
    expect(h.broker.state).toBe("on")
    h.current().crash()
    expect(h.broker.state).toBe("off")
    expect(h.children).toHaveLength(QUERY_RESTARTS_MAX + 1)
    expect(await h.broker.run(request())).toMatchObject({ ok: false, code: "DATA_QUERY_UNAVAILABLE", details: { reason: "stopped" } })
    expect(h.logs.some((l) => l.level === "error" && l.message === "query broker off until the host restarts")).toBe(true)
  })

  test("crash window: exits more than 60 s apart never turn the broker off; a deliberate timeout kill is not counted", async () => {
    let clock = 1_000_000
    const h = harness({ now: () => clock })
    h.broker.start()
    for (let i = 0; i < QUERY_RESTARTS_MAX + 3; i++) {
      await waitFor(() => h.children.length === i + 1)
      h.current().crash()
      clock += 61_000
    }
    expect(h.broker.state).toBe("on")
    const before = h.children.length
    for (let i = 0; i < QUERY_RESTARTS_MAX + 2; i++) {
      const r = await h.broker.run(request({ limits: { rows: 1, hashRows: 1, resultBytes: 1, cellBytes: 1, timeoutMs: 20 } }))
      expect(r).toMatchObject({ ok: false, code: "DATA_QUERY_TIMEOUT" })
    }
    expect(h.children.length).toBe(before + QUERY_RESTARTS_MAX + 2)
    expect(h.broker.state).toBe("on")
    h.broker.stop()
  })

  test("a fresh process that never sends ready is killed and counted as a crash", async () => {
    const h = harness({ autoReady: false })
    const b = createQueryBroker({
      fork: (m, a, o) => {
        const c = new FakeChild(o, m)
        h.children.push(c)
        return c
      },
      entryPath: "/x/datum-query.js",
      cwd: "/x",
      env: {},
      log: () => {},
      exists: () => true,
      readyTimeoutMs: 20,
    })
    b.start()
    expect(await waitFor(() => h.children.length >= 2)).toBe(true)
    expect(h.children[0]!.killed).toBe(true)
    expect(await waitFor(() => b.state === "off")).toBe(true)
    expect(h.children).toHaveLength(QUERY_RESTARTS_MAX + 1)
  })

  test("dbPath rule: wrong suffix, missing file, a link and a non-normalised path are DATA_QUERY_UNAVAILABLE reason path", async () => {
    const h = harness()
    h.broker.start()
    const other = join(BASE, "proj", "docs", "00_register", "data", "other.sqlite")
    writeFileSync(other, "x")
    const linkDir = join(BASE, "linked", "docs", "00_register", "data")
    mkdirSync(linkDir, { recursive: true })
    symlinkSync(DB, join(linkDir, "project.sqlite"))
    const cases = [other, join(BASE, "missing", "docs", "00_register", "data", "project.sqlite"), join(linkDir, "project.sqlite"), `${BASE}/proj/docs/../docs/00_register/data/project.sqlite`]
    for (const dbPath of cases) expect(await h.broker.run(request({ dbPath }))).toMatchObject({ ok: false, code: "DATA_QUERY_UNAVAILABLE", details: { reason: "path" } })
    // Relative paths never pass the validator.
    expect(await h.broker.run(request({ dbPath: "docs/00_register/data/project.sqlite" }))).toMatchObject({ ok: false, code: "DATA_QUERY_INVALID" })
    expect(h.children[0]!.sent).toHaveLength(0)
    h.broker.stop()
  })

  test("host stop kills the process and answers everything pending stopped; a missing entry turns the broker off", async () => {
    const h = harness({ autoReady: false })
    h.broker.start()
    const pending = h.broker.run(request())
    h.broker.stop()
    expect(h.children[0]!.killed).toBe(true)
    expect(await pending).toMatchObject({ ok: false, code: "DATA_QUERY_UNAVAILABLE", details: { reason: "stopped" } })

    const missing = harness({ exists: false })
    missing.broker.start()
    expect(missing.children).toHaveLength(0)
    expect(missing.broker.state).toBe("off")
    expect(await missing.broker.run(request())).toMatchObject({ ok: false, code: "DATA_QUERY_UNAVAILABLE", details: { reason: "stopped" } })
  })

  test("R-G11: unknown ids and malformed messages are dropped; no log line carries SQL, params or the database path", async () => {
    const h = harness()
    h.broker.start()
    const req = request()
    const pending = h.broker.run(req)
    await waitFor(() => h.current().sent.length === 1)
    h.current().answer("ffffffffffffffff")
    h.current().reply({ type: "result", id: req.id, ok: true } as unknown as QueryProcessMessage)
    h.current().answer(req.id)
    expect((await pending).ok).toBe(true)
    expect(h.logs.some((l) => l.message === "result with an unknown id dropped")).toBe(true)
    expect(h.logs.some((l) => l.message === "malformed message from the query process dropped")).toBe(true)
    const all = JSON.stringify(h.logs)
    for (const secret of [SECRET_SQL, "value-must-not-be-logged", DB, "secret_column_xyz"]) expect(all).not.toContain(secret)
    h.broker.stop()
  })
})

describe("G-6b2 query process runner (datum-query entry)", () => {
  function port() {
    const posted: QueryProcessMessage[] = []
    let listener: ((e: { data: unknown }) => void) | undefined
    return { posted, send: (data: unknown) => listener!({ data }), port: { postMessage: (m: QueryProcessMessage) => void posted.push(m), on: (_e: "message", l: (e: { data: unknown }) => void) => void (listener = l) } }
  }

  test("posts ready once, answers each valid run with its id, maps thrown codes, ignores malformed runs", async () => {
    const p = port()
    const seen: string[] = []
    await runQueryProcess(p.port, async () => ({
      runQueryRequest: (r): QueryResultPayload => {
        seen.push(r.id)
        if (r.sql === "throw-known") throw Object.assign(new Error("two statements"), { code: "DATA_QUERY_MULTI" })
        if (r.sql === "throw-other") throw new Error("boom")
        return { id: "0000000000000000", ok: true, columns: [], rows: [], rowCount: 0, truncated: false, resultSha256: "b".repeat(64), ms: 0 }
      },
    }))
    expect(p.posted).toEqual([{ type: "ready" }])
    const a = request()
    p.send({ type: "run", ...a })
    p.send({ type: "run", ...request({ sql: "throw-known" }) })
    p.send({ type: "run", ...request({ sql: "throw-other" }) })
    p.send({ type: "run", id: "nothex", sql: "x" })
    p.send({ type: "stop" })
    await tick()
    expect(seen).toHaveLength(3)
    expect(p.posted).toHaveLength(4)
    // The reply id is the request's, whatever the module returned.
    expect(p.posted[1]).toMatchObject({ type: "result", id: a.id, ok: true })
    expect(p.posted[2]).toMatchObject({ type: "result", ok: false, code: "DATA_QUERY_MULTI" })
    expect(p.posted[3]).toMatchObject({ type: "result", ok: false, code: "DATA_QUERY_INVALID" })
  })

  test("a module that fails to load exits the process without ready", async () => {
    const p = port()
    const exits: number[] = []
    await runQueryProcess(p.port, async () => Promise.reject(new Error("no node:sqlite")), { exit: (c) => void exits.push(c) })
    expect(exits).toEqual([1])
    expect(p.posted).toEqual([])
  })
})
