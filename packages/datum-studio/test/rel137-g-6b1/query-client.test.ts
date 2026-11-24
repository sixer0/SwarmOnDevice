/**
 * Swarm 1.3.7 group G row G-6b1: the host-side query client (delta query process 3.5; register rev 2 section 2.1
 * #31-32, section 5 #7-8) and the `queryBroker` option of `startStudioHostServer`. Transports are plain objects here;
 * the real child_process stand-in is exercised in query-stand-in.test.ts. Runs under bun (`bun test`).
 */
import { describe, expect, test } from "bun:test"
import { QUERY_GRACE_MS } from "../../src/data-store/constants.ts"
import { queryClient, type QueryTransport } from "../../src/data-store/query-client.ts"
import type { QueryResultPayload, QueryRunRequest } from "../../src/data-store/query-process.ts"
import { HostConfigError, startStudioHostServer } from "../../src/mcp-host/start.ts"

const DB = "/tmp/p/docs/00_register/data/project.sqlite"
const HASH = "a".repeat(64)

function recording(answer: (r: QueryRunRequest) => QueryResultPayload | Promise<QueryResultPayload>) {
  const seen: QueryRunRequest[] = []
  const transport: QueryTransport = {
    run: async (r) => {
      seen.push(r)
      return answer(r)
    },
  }
  return { seen, transport }
}

const okFor = (r: QueryRunRequest): QueryResultPayload => ({ id: r.id, ok: true, columns: ["n"], rows: [[1]], rowCount: 1, truncated: false, resultSha256: HASH, ms: 1 })

describe("G-6b1 queryClient", () => {
  test("no transport -> DATA_QUERY_UNAVAILABLE reason no-broker; nothing runs in the host", async () => {
    for (const t of [undefined, null, {} as QueryTransport]) {
      const r = await queryClient(t).run({ dbPath: DB, sql: "SELECT 1" })
      expect(r.ok ? "ok" : `${r.code}/${r.details?.reason}`).toBe("DATA_QUERY_UNAVAILABLE/no-broker")
      expect(r.id).toMatch(/^[0-9a-f]{16}$/)
    }
  })

  test("sends one well-formed request: 16-hex id, default limits (rows 200, timeout 5 s), limits clamped never raised", async () => {
    const { seen, transport } = recording(okFor)
    const client = queryClient(transport)
    const r = await client.run({ dbPath: DB, sql: "SELECT 1", params: ["a", 2, null] })
    expect(r.ok).toBe(true)
    expect(seen[0].id).toMatch(/^[0-9a-f]{16}$/)
    expect(seen[0].id).toBe(r.id)
    expect(seen[0].params).toEqual(["a", 2, null])
    expect(seen[0].limits).toEqual({ rows: 200, hashRows: 100_000, resultBytes: 524_288, cellBytes: 4_096, timeoutMs: 5_000 })
    await client.run({ dbPath: DB, sql: "SELECT 1", limits: { rows: 5_000, timeoutMs: 60_000, cellBytes: 100 } })
    expect(seen[1].limits).toEqual({ rows: 1_000, hashRows: 100_000, resultBytes: 524_288, cellBytes: 100, timeoutMs: 5_000 })
    expect(seen[1].id).not.toBe(seen[0].id)
  })

  test("bad input is DATA_QUERY_INVALID before the transport is called (sql > 20 000 chars, > 50 params)", async () => {
    const { seen, transport } = recording(okFor)
    const client = queryClient(transport)
    const long = await client.run({ dbPath: DB, sql: "s".repeat(20_001) })
    const many = await client.run({ dbPath: DB, sql: "SELECT 1", params: new Array(51).fill(0) })
    expect([long, many].map((r) => (r.ok ? "ok" : r.code))).toEqual(["DATA_QUERY_INVALID", "DATA_QUERY_INVALID"])
    expect(seen.length).toBe(0)
  })

  test("host deadline: no answer by timeoutMs + QUERY_GRACE_MS -> DATA_QUERY_TIMEOUT; the late answer is dropped", async () => {
    expect(QUERY_GRACE_MS).toBe(1_000)
    let late: (v: QueryResultPayload) => void = () => undefined
    let lateRequest: QueryRunRequest | undefined
    const logs: string[] = []
    const transport: QueryTransport = {
      run: (r) => {
        lateRequest = r
        return new Promise((resolve) => (late = resolve))
      },
    }
    const t0 = Date.now()
    const r = await queryClient(transport, { log: (_l, _s, m) => logs.push(m) }).run({ dbPath: DB, sql: "SELECT 1", limits: { timeoutMs: 100 } })
    const waited = Date.now() - t0
    expect(r.ok ? "ok" : r.code).toBe("DATA_QUERY_TIMEOUT")
    expect(waited).toBeGreaterThanOrEqual(1_050)
    expect(waited).toBeLessThan(2_000)
    late(okFor(lateRequest as QueryRunRequest))
    await Bun.sleep(5)
    expect(logs).toContain("late query answer dropped")
  })

  test("a malformed or foreign answer and a rejecting transport -> DATA_QUERY_UNAVAILABLE reason crashed", async () => {
    const wrongId = await queryClient({ run: async (r) => ({ ...okFor(r), id: "ffffffffffffffff" }) }).run({ dbPath: DB, sql: "SELECT 1" })
    const badHash = await queryClient({ run: async (r) => ({ ...okFor(r), resultSha256: "x" }) }).run({ dbPath: DB, sql: "SELECT 1" })
    const badCode = await queryClient({ run: async (r) => ({ id: r.id, ok: false, code: "NOPE", message: "m" }) as unknown as QueryResultPayload }).run({ dbPath: DB, sql: "SELECT 1" })
    const rejects = await queryClient({ run: () => Promise.reject(new Error("boom")) }).run({ dbPath: DB, sql: "SELECT 1" })
    const throws = await queryClient({ run: () => { throw new Error("boom") } }).run({ dbPath: DB, sql: "SELECT 1" })
    for (const r of [wrongId, badHash, badCode, rejects, throws]) expect(r.ok ? "ok" : `${r.code}/${r.details?.reason}`).toBe("DATA_QUERY_UNAVAILABLE/crashed")
  })

  test("a refusal from the process passes through unchanged (code, message, details)", async () => {
    const r = await queryClient({ run: async (q) => ({ id: q.id, ok: false, code: "DATA_QUERY_DENIED", message: "m", details: { action: "SQLITE_RECURSIVE" } }) }).run({ dbPath: DB, sql: "SELECT 1" })
    expect(r.ok ? null : [r.code, r.details?.action]).toEqual(["DATA_QUERY_DENIED", "SQLITE_RECURSIVE"])
  })
})

describe("G-6b1 startStudioHostServer option queryBroker", () => {
  test("a queryBroker without run(request) is refused CONFIG_INVALID before anything starts", async () => {
    const base = { store: {} as never, token: "a".repeat(64), hostname: "127.0.0.1" as const, port: 0, log: () => undefined }
    const e = await startStudioHostServer({ ...base, queryBroker: {} as unknown as QueryTransport }).catch((x: unknown) => x)
    expect(e).toBeInstanceOf(HostConfigError)
    expect((e as Error).message).toMatch(/queryBroker/)
    // a valid broker passes this check (the call then stops at the store check, which runs later)
    const later = await startStudioHostServer({ ...base, queryBroker: { run: async (r) => okFor(r) } }).catch((x: unknown) => x)
    expect((later as Error).message).not.toMatch(/queryBroker/)
  })
})
