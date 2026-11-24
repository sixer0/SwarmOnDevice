/**
 * Swarm 1.3.7 row G-V5 V5-D, security finding L-1 (verification/06_g_security.md): the query process caps the bytes
 * of row JSON it keeps for `resultSha256` at QUERY_HASH_INPUT_MAX_BYTES (64 MiB), so memory held for hashing stays
 * bounded; below the cap `resultSha256` (register 5 #39) and therefore every `data:` token stay unchanged.
 *
 * Golden values were computed with the HEAD (e8b678c912) query-process.ts before this change; the second one is the
 * walkthrough's step 21 token `data:Q-0001#725d8ff860bc6e4a` (verification/08_g_walkthrough.md:75).
 *
 * Two lanes (as G-6b1): Node runs everything against a real file
 *   node --experimental-strip-types --no-warnings test/rel137-g-v5d/query-hash-cap.test.ts
 * bun runs the pure parts.
 */
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { openSqlite } from "#sqlite"
import { DATA_APPLICATION_ID } from "../../src/data-store/constants.ts"
import { QUERY_HASH_INPUT_MAX_BYTES, QUERY_LIMITS_DEFAULT, resultSha256, runQueryRequest, type QueryResultOk, type QueryResultPayload } from "../../src/data-store/query-process.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect } = T
const nodeTest = (name: string, fn: () => unknown) => (isBun ? test(`[node lane, skipped under bun] ${name}`, () => undefined) : test(name, fn))

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `gv5d-hash-${isBun ? "bun" : "node"}-`)))
let n = 0
function fixture(): string {
  const dir = join(BASE, `s${++n}`, "docs", "00_register", "data")
  mkdirSync(dir, { recursive: true })
  const file = join(dir, "project.sqlite")
  const db = openSqlite(file)
  db.exec(`PRAGMA application_id = ${DATA_APPLICATION_ID}; PRAGMA journal_mode = WAL;
    CREATE TABLE ent_vendor (id TEXT PRIMARY KEY);
    INSERT INTO ent_vendor VALUES ('V-1'), ('V-2'), ('V-3');
    CREATE TABLE ent_big (v TEXT);
    INSERT INTO ent_big VALUES (hex(zeroblob(500000)));`)
  db.close()
  return file
}
const ID = "0123456789abcdef"
const ok = (r: QueryResultPayload): QueryResultOk => {
  if (!r.ok) throw new Error(`${r.code}: ${r.message}`)
  return r
}

describe("G-V5 L-1: resultSha256 unchanged for existing inputs", () => {
  test("golden hashes computed by the pre-change algorithm", () => {
    expect(resultSha256(["id", "n", "note"], [["V-2", 250, "b"], ["V-1", 100, null], ["V-3", 75, "ünï €"], ["V-0", 1.5, "x'00ff'"]])).toBe(
      "b3c0ee9e1e925be0852ddb90f1b5e4190479490b3ddd7ccd8e2ae054aa7b94f0",
    )
    expect(resultSha256(["price"], [[10400000]])).toBe("725d8ff860bc6e4a270295fcd083e14360b637a560998f7e64b54b67cdca8ff9")
  })

  test("the cap is 64 MiB and is not a wire limit", () => {
    expect(QUERY_HASH_INPUT_MAX_BYTES).toBe(67_108_864)
    expect(Object.keys(QUERY_LIMITS_DEFAULT).sort()).toEqual(["cellBytes", "hashRows", "resultBytes", "rows", "timeoutMs"])
  })

  nodeTest("a real run keeps the walkthrough token: SELECT 10400000 AS price -> data:Q-0001#725d8ff860bc6e4a", () => {
    const r = ok(runQueryRequest({ id: ID, dbPath: fixture(), sql: "SELECT 10400000 AS price", params: [], limits: QUERY_LIMITS_DEFAULT }))
    expect(r.resultSha256.slice(0, 16)).toBe("725d8ff860bc6e4a")
    expect(r.truncated).toBe(false)
  })
})

describe("G-V5 L-1: hash input byte cap (Node lane)", () => {
  nodeTest("81 rows of 1 000 000-byte cells: stepping stops at the 64 MiB hash input, truncated, hash over the rows kept", () => {
    // each row's JSON is ["<1 000 000 zeros>"] = 1 000 004 bytes, plus one comma between rows:
    // 67 rows = 67 000 334 bytes <= 67 108 864 < 68 rows = 68 000 339 bytes
    const sql = "SELECT x.v AS big FROM ent_big x, ent_vendor a, ent_vendor b, ent_vendor c, ent_vendor d"
    const r = ok(runQueryRequest({ id: ID, dbPath: fixture(), sql, params: [], limits: QUERY_LIMITS_DEFAULT }))
    expect(r.rowCount).toBe(67)
    expect(r.truncated).toBe(true)
    const cell = "0".repeat(1_000_000)
    expect(r.resultSha256).toBe(resultSha256(["big"], Array.from({ length: 67 }, () => [cell])))
  })

  nodeTest("below the cap nothing changes: 3 rows of the same cells are all hashed, not truncated by the hash cap", () => {
    const r = ok(runQueryRequest({ id: ID, dbPath: fixture(), sql: "SELECT x.v AS big FROM ent_big x, ent_vendor a", params: [], limits: QUERY_LIMITS_DEFAULT }))
    expect(r.rowCount).toBe(3)
    const cell = "0".repeat(1_000_000)
    expect(r.resultSha256).toBe(resultSha256(["big"], [[cell], [cell], [cell]]))
  })
})
