/**
 * Swarm 1.3.7 group G row G-6b1: the child_process stand-in for the `datum-query` utility process (C85; delta query
 * process 3.5 and 4, R-G9) driven through the host-side client: `queryClient(childProcessTransport({execPath}))`.
 *
 * The query process runs under Node 24 (bun has no node:sqlite): `execPath` is G6B1_NODE when set, else this Mac's
 * pinned private Node (~/.swarm/tools/node/v24.22.0/bin/node). Without one the tests register as skipped by name.
 * Fixture databases are written with Node too (a short `node -e`), so the file is a real node:sqlite WAL file.
 * Run: bun test test/rel137-g-6b1/query-stand-in.test.ts
 */
import { afterAll, describe, expect, test } from "bun:test"
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { DATA_APPLICATION_ID } from "../../src/data-store/constants.ts"
import { childProcessTransport } from "../../src/data-store/query-child-transport.ts"
import { queryClient } from "../../src/data-store/query-client.ts"
import type { QueryResultPayload } from "../../src/data-store/query-process.ts"

const NODE = process.env.G6B1_NODE ?? join(homedir(), ".swarm/tools/node/v24.22.0/bin/node")
const hasNode = existsSync(NODE)
const nodeTest = (name: string, fn: () => Promise<unknown>, timeout?: number) => (hasNode ? test(name, fn, timeout) : test(`[no Node 24 at ${NODE}, skipped] ${name}`, () => undefined))

const BASE = realpathSync(mkdtempSync(join(tmpdir(), "g6b1-standin-")))
let n = 0

/** A project database with ent_vendor (3 rows) and big_t (`bigRows` rows, for a runaway cross join). */
function fixture(bigRows = 0): string {
  const dir = join(BASE, `s${++n}`, "docs", "00_register", "data")
  mkdirSync(dir, { recursive: true })
  const file = join(dir, "project.sqlite")
  const script = `const {DatabaseSync}=require("node:sqlite");const db=new DatabaseSync(process.argv[1]);
    db.exec("PRAGMA application_id = ${DATA_APPLICATION_ID}; PRAGMA journal_mode = WAL;");
    db.exec("CREATE TABLE ent_vendor (id TEXT PRIMARY KEY, name TEXT); INSERT INTO ent_vendor VALUES ('V-1','Alpha'),('V-2','Beta'),('V-3','Gamma');");
    db.exec("CREATE TABLE big_t (x INTEGER)");
    db.exec("WITH RECURSIVE c(i) AS (SELECT 1 UNION ALL SELECT i+1 FROM c WHERE i < ${bigRows}) INSERT INTO big_t SELECT i FROM c WHERE ${bigRows} > 0");
    db.close();`
  execFileSync(NODE, ["-e", script, file], { stdio: "ignore" })
  return file
}

const transports: { close(): void }[] = []
function standIn() {
  const t = childProcessTransport({ execPath: NODE })
  transports.push(t)
  return t
}
afterAll(() => transports.forEach((t) => t.close()))

const outcome = (r: QueryResultPayload) => (r.ok ? "ok" : r.details?.reason ? `${r.code}/${r.details.reason}` : r.code)
const RUNAWAY = "SELECT count(*) AS n FROM big_t a, big_t b, big_t c"

describe("G-6b1 stand-in through the client (R-G9)", () => {
  nodeTest("a query answers from the Node query process", async () => {
    const client = queryClient(standIn())
    const r = await client.run({ dbPath: fixture(), sql: "SELECT id, name FROM ent_vendor ORDER BY id" })
    expect(r.ok ? r.rows : outcome(r)).toEqual([["V-1", "Alpha"], ["V-2", "Beta"], ["V-3", "Gamma"]])
  }, 15_000)

  nodeTest("R-G9: a runaway non-recursive cross join ends DATA_QUERY_TIMEOUT within 6 s (5 s kill), the next query answers from a replacement", async () => {
    const t = standIn()
    const client = queryClient(t)
    const file = fixture(3_000)
    expect(outcome(await client.run({ dbPath: file, sql: "SELECT 1 AS n" }))).toBe("ok")
    const before = t.pid()
    const t0 = Date.now()
    const r = await client.run({ dbPath: file, sql: RUNAWAY })
    const took = Date.now() - t0
    expect(outcome(r)).toBe("DATA_QUERY_TIMEOUT")
    expect(took).toBeGreaterThanOrEqual(4_900)
    expect(took).toBeLessThan(6_000)
    const next = await client.run({ dbPath: file, sql: "SELECT count(*) AS n FROM ent_vendor" })
    expect(next.ok ? next.rows : outcome(next)).toEqual([[3]])
    expect(t.pid()).not.toBe(before)
  }, 20_000)

  nodeTest("hash equal for reordered rows through the process", async () => {
    const client = queryClient(standIn())
    const file = fixture()
    const a = await client.run({ dbPath: file, sql: "SELECT id, name FROM ent_vendor ORDER BY id ASC" })
    const b = await client.run({ dbPath: file, sql: "SELECT id, name FROM ent_vendor ORDER BY id DESC" })
    expect(a.ok && b.ok ? a.rows[0][0] !== b.rows[0][0] && a.resultSha256 === b.resultSha256 : outcome(a)).toBe(true)
  }, 15_000)

  nodeTest("guards hold in the process: multi, recursive, printf past the length limit", async () => {
    const client = queryClient(standIn())
    const file = fixture()
    const codes = await Promise.all(
      ["SELECT 1; DELETE FROM ent_vendor", "WITH RECURSIVE c(x) AS (SELECT 1 UNION ALL SELECT x + 1 FROM c) SELECT x FROM c", "SELECT length(printf('%.*c', 2000000, 'x')) AS n"].map(async (sql) => outcome(await client.run({ dbPath: file, sql }))),
    )
    expect(codes).toEqual(["DATA_QUERY_MULTI", "DATA_QUERY_DENIED", "DATA_QUERY_INVALID"])
  }, 15_000)

  nodeTest("a crash of the query process mid-query -> DATA_QUERY_UNAVAILABLE reason crashed, then a respawn answers", async () => {
    const t = standIn()
    const client = queryClient(t)
    const file = fixture(3_000)
    expect(outcome(await client.run({ dbPath: file, sql: "SELECT 1 AS n" }))).toBe("ok")
    const pending = client.run({ dbPath: file, sql: RUNAWAY })
    await Bun.sleep(300)
    process.kill(t.pid() as number, "SIGKILL")
    expect(outcome(await pending)).toBe("DATA_QUERY_UNAVAILABLE/crashed")
    expect(outcome(await client.run({ dbPath: file, sql: "SELECT 1 AS n" }))).toBe("ok")
  }, 15_000)

  nodeTest("path rule, queue cap and close: reason path, queue, stopped", async () => {
    const t = standIn()
    const client = queryClient(t)
    expect(outcome(await client.run({ dbPath: join(BASE, "elsewhere.sqlite"), sql: "SELECT 1" }))).toBe("DATA_QUERY_UNAVAILABLE/path")
    expect(outcome(await client.run({ dbPath: "docs/00_register/data/project.sqlite", sql: "SELECT 1" }))).toBe("DATA_QUERY_UNAVAILABLE/path")
    const file = fixture(3_000)
    // warm first, so the first flooded query goes in flight at once and the queue holds the next QUERY_QUEUE_MAX
    expect(outcome(await client.run({ dbPath: file, sql: "SELECT 1 AS n" }))).toBe("ok")
    const flood =Array.from({ length: 10 }, () => client.run({ dbPath: file, sql: RUNAWAY, limits: { timeoutMs: 1_000 } }))
    await Bun.sleep(50)
    t.close()
    const results = (await Promise.all(flood)).map(outcome)
    expect(results.filter((x) => x === "DATA_QUERY_UNAVAILABLE/queue").length).toBe(1)
    expect(results.filter((x) => x === "DATA_QUERY_UNAVAILABLE/stopped").length).toBe(9)
    expect(outcome(await client.run({ dbPath: file, sql: "SELECT 1" }))).toBe("DATA_QUERY_UNAVAILABLE/stopped")
  }, 15_000)
})
