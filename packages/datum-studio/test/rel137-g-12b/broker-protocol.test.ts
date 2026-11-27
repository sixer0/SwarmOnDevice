/**
 * Swarm 1.3.7 group G row G-12b: the desktop main query broker (DT/src/main/datum-studio-host/query-broker.ts, G-6b2)
 * driving a REAL query process: its `fork` seam starts the DS stand-in entry (`src/data-store/query-child.ts`, the same
 * `runQueryRequest` the Electron entry loads) under Node 24, so every result crosses the broker's protocol validators
 * (`isQueryProcessMessage`, `QUERY_FAILURE_CODES`) exactly as in the app. Electron's utilityProcess is the only part
 * replaced (a child_process with an IPC channel has the same message / exit / kill surface).
 *
 * C104: DATA_QUERY_NOT_READ_ONLY passes the protocol (before C104 main dropped it as malformed and the host saw a 6 s
 * DATA_QUERY_TIMEOUT). R-G9: a runaway query ends DATA_QUERY_TIMEOUT by the broker's kill, and a replacement process
 * answers the next query. R-G11: the broker's log lines carry ids, codes and ms, never SQL or params.
 *
 * bun only (imports the desktop module source, read only). Without Node 24 the tests register as skipped by name.
 * Run: bun test test/rel137-g-12b/broker-protocol.test.ts
 */
import { afterAll, describe, expect, test } from "bun:test"
import { execFileSync, fork, type ChildProcess } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { createQueryBroker, type ForkQuery, type QueryChild } from "../../../desktop/src/main/datum-studio-host/query-broker.ts"
import { QUERY_FAILURE_CODES as DT_QUERY_FAILURE_CODES, type QueryRunRequest } from "../../../desktop/src/main/datum-studio-host/protocol.ts"
import { DATA_APPLICATION_ID } from "../../src/data-store/constants.ts"
import { QUERY_FAILURE_CODES as DS_QUERY_FAILURE_CODES } from "../../src/data-store/query-process.ts"

const NODE = process.env.G6B1_NODE ?? join(homedir(), ".swarm/tools/node/v24.22.0/bin/node")
const hasNode = existsSync(NODE)
const nodeTest = (name: string, fn: () => Promise<unknown>, timeout?: number) => (hasNode ? test(name, fn, timeout) : test(`[no Node 24 at ${NODE}, skipped] ${name}`, () => undefined))
const ENTRY = join(import.meta.dir, "../../src/data-store/query-child.ts")

const BASE = realpathSync(mkdtempSync(join(tmpdir(), "g12b-broker-")))
const SECRET_SQL_MARK = "g12b_sql_marker_91c"
const SECRET_PARAM = "g12b-param-value-5d2"

/** A project database written by Node: ent_vendor (3 rows) and big_t (`bigRows` rows, for a runaway cross join). */
function fixture(bigRows: number): string {
  const dir = join(BASE, "proj", "docs", "00_register", "data")
  mkdirSync(dir, { recursive: true })
  const file = join(dir, "project.sqlite")
  const script = `const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync(process.argv[1]);
    db.exec("PRAGMA application_id = ${DATA_APPLICATION_ID}; PRAGMA journal_mode = WAL;");
    db.exec("CREATE TABLE ent_vendor (id TEXT PRIMARY KEY, name TEXT); INSERT INTO ent_vendor VALUES ('V-1','Alpha'),('V-2','Beta'),('V-3','Gamma');");
    db.exec("CREATE TABLE big_t (x INTEGER)");
    db.exec("WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM c WHERE i < ${bigRows}) INSERT INTO big_t SELECT i FROM c");
    db.close();`
  if (hasNode) execFileSync(NODE, ["-e", script, file], { stdio: "ignore" })
  return file
}
const DB = fixture(3_000)

/** Electron's utilityProcess surface over a Node child_process running the DS query entry. */
const children: ChildProcess[] = []
/** Control seam: renames a failure code on its way to main, to show what the broker does with a code it does not list. */
let renameCode: { from: string; to: string } | null = null
const realFork: ForkQuery = (_modulePath, _args, options) => {
  const c = fork(ENTRY, [], { execPath: NODE, execArgv: ["--experimental-strip-types", "--no-warnings"], cwd: BASE, env: options.env, stdio: ["ignore", "ignore", "ignore", "ipc"], serialization: "json" })
  children.push(c)
  const child: QueryChild = {
    get pid() {
      return c.pid
    },
    postMessage: (message) => void c.send(message),
    on(event: "message" | "exit", listener: (arg: never) => void) {
      if (event === "message")
        c.on("message", (m: unknown) => {
          const o = m as { code?: unknown }
          const out = renameCode && o && o.code === renameCode.from ? { ...o, code: renameCode.to } : m
          ;(listener as (m: unknown) => void)(out)
        })
      else c.on("exit", (code) => (listener as (code: number) => void)(code ?? 9))
      return child
    },
    kill: () => c.kill("SIGKILL"),
  } as QueryChild
  return child
}
afterAll(() => {
  for (const c of children) if (c.exitCode === null && c.signalCode === null) c.kill("SIGKILL")
  rmSync(BASE, { recursive: true, force: true })
})

const logs: Array<{ level: string; source: string; message: string; context?: Record<string, unknown> }> = []
function broker() {
  const b = createQueryBroker({
    fork: realFork,
    entryPath: ENTRY,
    cwd: BASE,
    env: { HOME: BASE },
    log: (level, source, message, context) => void logs.push({ level, source, message, context }),
  })
  b.start()
  return b
}

let seq = 0
function request(sql: string, timeoutMs = 5_000, params: QueryRunRequest["params"] = []): QueryRunRequest {
  seq += 1
  return { id: (0xa000 + seq).toString(16).padStart(16, "0"), dbPath: DB, sql, params, limits: { rows: 200, hashRows: 100_000, resultBytes: 524_288, cellBytes: 4_096, timeoutMs } }
}

describe("G-12b C104: DATA_QUERY_NOT_READ_ONLY through the desktop broker protocol", () => {
  test("C104: the desktop protocol carries every failure code the query process returns", () => {
    for (const code of DS_QUERY_FAILURE_CODES) expect(DT_QUERY_FAILURE_CODES).toContain(code)
    expect(DT_QUERY_FAILURE_CODES).toContain("DATA_QUERY_NOT_READ_ONLY")
  })

  nodeTest("C104: EXPLAIN through the broker and the real query process ends DATA_QUERY_NOT_READ_ONLY at once (not a 6 s timeout); the same process answers the next query", async () => {
    const b = broker()
    try {
      const t0 = Date.now()
      const r = await b.run(request(`EXPLAIN SELECT 1 /* ${SECRET_SQL_MARK} */`))
      expect(r.ok ? "ok" : r.code).toBe("DATA_QUERY_NOT_READ_ONLY")
      expect(Date.now() - t0).toBeLessThan(3_000)
      expect(logs.some((l) => /malformed/.test(l.message))).toBe(false)
      const pid = b.pid
      const next = await b.run(request("SELECT name FROM ent_vendor WHERE id = ?", 5_000, [SECRET_PARAM]))
      expect(next.ok ? next.rowCount : next.code).toBe(0)
      expect(b.pid).toBe(pid)
    } finally {
      b.stop()
    }
  }, 20_000)

  nodeTest("C104 control: a failure code missing from the protocol list is dropped as malformed and surfaces only as DATA_QUERY_TIMEOUT (the pre-C104 failure this suite catches)", async () => {
    const b = broker()
    renameCode = { from: "DATA_QUERY_NOT_READ_ONLY", to: "DATA_QUERY_NOT_LISTED" }
    try {
      const r = await b.run(request("EXPLAIN SELECT 1", 800))
      expect(r.ok ? "ok" : r.code).toBe("DATA_QUERY_TIMEOUT")
      expect(logs.some((l) => /malformed/.test(l.message))).toBe(true)
    } finally {
      renameCode = null
      b.stop()
    }
  }, 20_000)
})

describe("G-12b R-G9 runaway query through the desktop broker", () => {
  nodeTest("R-G9: a runaway cross join is killed at its timeout (DATA_QUERY_TIMEOUT), a replacement process answers the next query", async () => {
    const b = broker()
    try {
      // warm process first, so the timing below is the query's, not the fork's
      expect((await b.run(request("SELECT count(*) AS n FROM ent_vendor"))).ok).toBe(true)
      const first = b.pid
      const t0 = Date.now()
      const r = await b.run(request(`SELECT count(*) AS n FROM big_t a, big_t b, big_t c /* ${SECRET_SQL_MARK} */`, 1_500))
      const wall = Date.now() - t0
      expect(r.ok ? "ok" : r.code).toBe("DATA_QUERY_TIMEOUT")
      expect(wall).toBeGreaterThanOrEqual(1_400)
      expect(wall).toBeLessThan(4_000)
      const next = await b.run(request("SELECT id FROM ent_vendor ORDER BY id"))
      expect(next.ok ? next.rows : next.code).toEqual([["V-1"], ["V-2"], ["V-3"]])
      expect(b.pid).not.toBe(first)
      expect(b.state).toBe("on")
    } finally {
      b.stop()
    }
  }, 30_000)

  nodeTest("R-G11: the broker's log lines carry ids, codes and ms only; never SQL text or params", async () => {
    expect(logs.length).toBeGreaterThan(0)
    const text = JSON.stringify(logs)
    for (const secret of [SECRET_SQL_MARK, SECRET_PARAM, "big_t", "ent_vendor", "EXPLAIN"]) expect(text).not.toContain(secret)
    expect(logs.some((l) => l.context?.code === "DATA_QUERY_TIMEOUT")).toBe(true)
    expect(logs.some((l) => l.context?.code === "DATA_QUERY_NOT_READ_ONLY")).toBe(true)
  })
})
