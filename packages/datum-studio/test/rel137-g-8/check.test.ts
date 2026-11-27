/**
 * Swarm 1.3.7 group G row G-8: the core of `studio_data_check` (spec G 3.9, 5.1, 5.2, acceptance 5; register rev 2
 * sections 1 row 7, 2.1 rows 16, 34, 42, 45-48, 3.1 rows 17-18; collection delta 5.2 and 8; C102, C108, CD-7).
 *
 * Verification (blueprint rev 3b): acceptance 5 - a document whose register cites `data:Q-0001#...` passes, and after
 * an upsert that changes the value (simulated by a direct write: G-5a is in flight) reports `DATA_VALUE_MISMATCH`;
 * one `meta_check_run` row per call with `row`, read back by G-14d's `ProjectDataAnalysis.rowCheckRuns`;
 * `GLOSSARY_BLOCK_STALE`; findings never refuse.
 *
 * Runs under Node (`node --experimental-strip-types`: query process in-process on node:sqlite) and under bun (the
 * G-6b1 child_process stand-in on Node 24; skipped by name without it). Fixtures live in the OS temp folder only.
 */
import { existsSync, mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import { join } from "node:path"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import type { MissionPathDeps } from "../../src/data-store/data-path.ts"
import { glossaryBlockOf } from "../../src/data-store/glossary.ts"
import { queryClient, type QueryClient, type QueryTransport } from "../../src/data-store/query-client.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import type { DataCheckInput, DataQueryInput, DataRegisterEntry } from "../../src/data-store/types.ts"
import { checkData, checkRunColumn, emptyCounts, plainText, readSnapshot, sameValue, type DataCheckDeps, type DataCheckDocuments } from "../../src/mcp-host/data/check.ts"
import { queryData } from "../../src/mcp-host/data/query.ts"
import { DATA_FINDING_CODES } from "../../src/data-store/codes.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect, afterAll } = T

const NODE = process.env.G6B1_NODE ?? join(homedir(), ".swarm/tools/node/v24.22.0/bin/node")
const canRun = !isBun || existsSync(NODE)
const qtest = (name: string, fn: () => Promise<unknown>) => (canRun ? test(name, fn, 30_000) : test(`[no Node 24 at ${NODE}, skipped] ${name}`, () => undefined))

const closers: (() => void)[] = []
async function transport(): Promise<QueryTransport> {
  if (!isBun) {
    const { runQueryRequest } = await import("../../src/data-store/query-process.ts")
    return { run: async (r) => runQueryRequest(r) }
  }
  const { childProcessTransport } = await import("../../src/data-store/query-child-transport.ts")
  const t = childProcessTransport({ execPath: NODE })
  closers.push(() => t.close())
  return t
}
afterAll(() => closers.forEach((c) => c()))

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `g8-${isBun ? "bun" : "node"}-`)))
const M = "2026-11-24_g8"
const ROW_Q = "S4-2"
const ROW_C = "S9-3"
const AT = "2026-11-24T10:00:00.000Z"
let n = 0
let client: QueryClient | undefined

const SETUP = [
  `INSERT INTO "meta_concept" ("id", "entity", "attribute", "term", "type", "unit", "description", "promoted", "status", "mission", "mission_row", "created_at", "updated_at") VALUES
     ('vendor.name', 'vendor', 'name', 'nama vendor', 'text', NULL, 'Nama dagang vendor sebagaimana terdaftar.', 1, 'active', '${M}', 'S2-1', '${AT}', '${AT}'),
     ('vendor.unit_price', 'vendor', 'unit_price', 'harga satuan', 'money', 'IDR', 'Harga satuan barang sebelum pajak dari vendor.', 1, 'active', '${M}', 'S2-1', '${AT}', '${AT}')`,
  `INSERT INTO "meta_synonym" ("concept_id", "synonym", "mission", "mission_row", "created_at") VALUES ('vendor.unit_price', 'harga per unit', '${M}', 'S2-1', '${AT}'), ('vendor.unit_price', 'harga', '${M}', 'S2-1', '${AT}')`,
  `CREATE TABLE "ent_vendor" ("id" TEXT PRIMARY KEY, "name" TEXT NOT NULL, "unit_price" REAL, "note" TEXT)`,
  `INSERT INTO "ent_vendor" VALUES ('vendor:alpha', 'Alpha', 1250.5, 'ok'), ('vendor:beta', 'Beta', 900, 'ok'), ('vendor:gamma', 'Gamma', 1100, 'ok')`,
  `CREATE VIEW "v_price_by_vendor" AS SELECT "name", "unit_price" FROM "ent_vendor"`,
  `CREATE VIEW "v_vendor_count" AS SELECT count(*) AS vendors FROM "ent_vendor"`,
]
const PRICE_SQL = `SELECT sum("unit_price") AS unit_price FROM ent_vendor`

interface Fx {
  proj: string
  paths: MissionPathDeps
  host: DataStoreHost
  logs: { level: string; context: Record<string, unknown> }[]
  /** Document "doc-1": the current revision's snapshot is whatever `setSnapshot` last put. */
  setSnapshot: (s: unknown) => void
  documents: DataCheckDocuments
  check: (i?: Partial<DataCheckInput>, extra?: Partial<DataCheckDeps>) => ReturnType<typeof checkData>
  saveQuery: () => Promise<DataRegisterEntry>
  exec: (sql: string) => Promise<void>
  q: <R = Record<string, unknown>>(sql: string, p?: (string | number)[]) => R[]
}

async function fixture(o: { db?: boolean } = {}): Promise<Fx> {
  const root = join(BASE, `s${++n}`)
  const proj = join(root, "proj")
  mkdirSync(proj, { recursive: true })
  const paths: MissionPathDeps = { projectDirOf: (m) => (m === M ? proj : undefined), fileRoot: root }
  const host = new DataStoreHost()
  if (o.db !== false) {
    host.openMission(M, paths, { create: true })
    host.readMission(M, paths, (db) => applySystemMigrations(db, { release: "1.3.7-test", now: () => 1_764_000_000_000 }))
    await host.writeMission(M, paths, (db) => SETUP.forEach((s) => db.exec(s)))
  }
  client ??= queryClient(await transport())
  let snapshot: unknown = { schema: "studio.norm/v2", register: {}, blocks: [] }
  let revisionNo = 1
  const documents: DataCheckDocuments = {
    getDocument: async (id) => (id === "doc-1" ? { document: { id, current_revision_no: revisionNo } } : null),
    getRevision: async (id, r) => (id === "doc-1" && r === revisionNo ? { revision: { revision_no: r, snapshot } } : null),
  }
  const logs: Fx["logs"] = []
  let tick = 0
  const deps = (): DataCheckDeps => ({
    host,
    paths,
    query: client!,
    documents,
    now: () => new Date(Date.parse("2026-11-24T12:00:00.000Z") + ++tick * 1000),
    log: (level, _s, _e, context) => logs.push({ level, context }),
  })
  return {
    proj,
    paths,
    host,
    logs,
    documents,
    setSnapshot: (s) => {
      snapshot = s
      revisionNo++
    },
    check: (i = {}, extra = {}) => checkData({ mission: M, documentId: "doc-1", ...i } as DataCheckInput, { ...deps(), ...extra }),
    saveQuery: async () => {
      const out = await queryData({ mission: M, row: ROW_Q, sql: PRICE_SQL, save: { purpose: "total_unit_price" } } as DataQueryInput, { host, paths, query: client!, now: () => new Date(AT) })
      return out.registerEntry!
    },
    exec: async (sql) => {
      await host.writeMission(M, paths, (db) => db.exec(sql))
    },
    q: (sql, p = []) => host.readMission(M, paths, (db) => db.all(sql, p)) as never,
  }
}

const para = (id: string, text: string) => ({ blockId: id, address: `1.${id}`, ordinal: 1, unitKey: "c1", type: "paragraph", content: { text }, textPlain: text, contentSha256: "x" })
const snap = (register: Record<string, unknown>, blocks: unknown[] = []) => ({ schema: "studio.norm/v2", doc: {}, register, blocks })

/** Partial match that the Node harness lacks (`toMatchObject`): `actual` projected on the keys of `expected`. */
function pick(a: unknown, e: unknown): unknown {
  if (Array.isArray(e)) return Array.isArray(a) && a.length === e.length ? e.map((x, i) => pick(a[i], x)) : a
  if (e && typeof e === "object") {
    if (!a || typeof a !== "object") return a
    return Object.fromEntries(Object.keys(e).map((k) => [k, pick((a as Record<string, unknown>)[k], (e as Record<string, unknown>)[k])]))
  }
  return a
}
const like = (a: unknown, e: unknown) => expect(pick(a, e)).toEqual(e)

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p
    return "resolved"
  } catch (e) {
    return (e as { code?: string }).code ?? "no-code"
  }
}

describe("G-8 helpers", () => {
  test("counts cover the 7 finding codes; columns are the D0001 names", () => {
    expect(Object.keys(emptyCounts()).sort()).toEqual([...DATA_FINDING_CODES].sort())
    expect(DATA_FINDING_CODES.map(checkRunColumn)).toEqual([
      "data_hash_stale",
      "data_ref_unknown",
      "data_value_mismatch",
      "glossary_block_stale",
      "glossary_meaning_differs",
      "glossary_synonym_used",
      "glossary_term_unknown",
    ])
  })
  test("sameValue honours dec; plainText reads text, runs, inline and paragraphs; readSnapshot reads JSON text", () => {
    expect(sameValue(3250.5, 3250.5, 1)).toBe(true)
    expect(sameValue(3250.5, 3250.52, 1)).toBe(true)
    expect(sameValue(3250.5, 3300.5, 1)).toBe(false)
    expect(sameValue(3251, 3250.5, 0)).toBe(false)
    expect(sameValue(3251, 3250.6, 0)).toBe(true)
    expect(plainText({ inline: { runs: [{ t: "a" }, { tab: true }, { t: "b" }] } })).toBe("a b")
    expect(plainText({ paragraphs: [{ text: "x" }, { runs: [{ t: "y" }] }] })).toBe("x y")
    expect(readSnapshot(JSON.stringify(snap({ k: { v: 1, src: "data:Q-0001#0123456789abcdef" } }))).register.k?.v).toBe(1)
    expect(readSnapshot(null)).toEqual({ register: {}, blocks: [] })
  })
})

describe("G-8 acceptance 5: passes, then DATA_VALUE_MISMATCH after the value changes", () => {
  qtest("clean with row -> meta_check_run + kind check run; direct upsert-like write -> mismatch, newest run read by G-14d", async () => {
    const fx = await fixture()
    const entry = await fx.saveQuery()
    expect(entry.src).toMatch(/^data:Q-0001#[0-9a-f]{16}$/)
    fx.setSnapshot(snap({ total: entry }, [para("p1", "Total harga satuan tiga vendor.")]))

    const a = await fx.check({ row: ROW_C })
    expect(a.verdict).toBe("clean")
    expect(a.findings).toEqual([])
    expect(a.revisionNo).toBe(2)
    expect(a.runId).toBe("1")
    const runs1 = fx.q(`SELECT * FROM meta_check_run`)
    expect(runs1.length).toBe(1)
    like(runs1[0], { document_id: "doc-1", revision_no: 2, data_value_mismatch: 0, data_ref_unknown: 0, mission: M, mission_row: ROW_C })
    const checkRuns = fx.q<{ kind: string; query_id: string; mission_row: string }>(`SELECT kind, query_id, mission_row FROM meta_query_run WHERE kind = 'check'`)
    expect(checkRuns).toEqual([{ kind: "check", query_id: "Q-0001", mission_row: ROW_C }])

    // G-5a not landed: a direct write stands in for the upsert that changes the value (C108 acceptance 5).
    await fx.exec(`UPDATE ent_vendor SET unit_price = 1400 WHERE id = 'vendor:beta'`)
    const b = await fx.check({ row: ROW_C })
    expect(b.verdict).toBe("findings")
    expect(b.counts.DATA_VALUE_MISMATCH).toBe(1)
    like(b.findings[0], { code: "DATA_VALUE_MISMATCH", details: { key: "total", ref: "Q-0001", documentValue: 3250.5, currentValue: 3750.5 } })
    expect(b.runId).toBe("2")
    expect(fx.q(`SELECT data_value_mismatch FROM meta_check_run ORDER BY id`)).toEqual([{ data_value_mismatch: 0 }, { data_value_mismatch: 1 }])

    // Agreement with G-14d (check-run shape of D0001, register 3.1 row 18): the reader sees the newest run.
    const { ProjectDataAnalysis } = await import("../../src/data-store/data-analysis.ts")
    const read = new ProjectDataAnalysis().rowCheckRuns(fx.proj, M, ROW_C)
    like(read, { state: "records", runs: [{ documentId: "doc-1", revisionNo: 2, dataValueMismatch: 1, dataRefUnknown: 0 }] })
  })
})

describe("G-8 data findings", () => {
  qtest("DATA_HASH_STALE: same value at dec, the result changed", async () => {
    const fx = await fixture()
    const entry = await fx.saveQuery()
    fx.setSnapshot(snap({ total: entry }))
    await fx.exec(`UPDATE ent_vendor SET unit_price = 900.02 WHERE id = 'vendor:beta'`)
    const r = await fx.check()
    expect(r.findings.map((f) => f.code)).toEqual(["DATA_HASH_STALE"])
    expect(r.counts.DATA_VALUE_MISMATCH).toBe(0)
  })

  qtest("DATA_REF_UNKNOWN: unknown query, missing view, malformed citation; a view citation with one number passes", async () => {
    const fx = await fixture()
    const okView = await queryData({ mission: M, row: ROW_Q, view: "v_vendor_count" } as DataQueryInput, { host: fx.host, paths: fx.paths, query: client! })
    const hex = okView.resultSha256.slice(0, 16)
    fx.setSnapshot(
      snap({
        a: { v: 1, dec: 0, unit: "x", mark: "DITURUNKAN", src: "data:Q-0099#0123456789abcdef" },
        b: { v: 1, dec: 0, unit: "x", mark: "DITURUNKAN", src: "data:v_missing#0123456789abcdef" },
        c: { v: 1, dec: 0, unit: "x", mark: "DITURUNKAN", src: "data:Q-1#zz" },
        d: { v: 3, dec: 0, unit: "vendor", mark: "DITURUNKAN", src: `data:v_vendor_count#${hex}` },
        e: { v: 3, dec: 0, unit: "x", mark: "TERUKUR", src: "SRC-013#p=4" },
      }),
    )
    const r = await fx.check({ row: ROW_C })
    expect(r.findings.map((f) => [f.code, f.details.key, f.details.reason])).toEqual([
      ["DATA_REF_UNKNOWN", "a", "query"],
      ["DATA_REF_UNKNOWN", "b", "view"],
      ["DATA_REF_UNKNOWN", "c", "malformed"],
    ])
    expect(fx.q(`SELECT data_ref_unknown FROM meta_check_run`)).toEqual([{ data_ref_unknown: 3 }])
  })

  qtest("a view of many rows cited as a number is a mismatch (not-one-number)", async () => {
    const fx = await fixture()
    fx.setSnapshot(snap({ p: { v: 900, dec: 0, unit: "IDR", mark: "DITURUNKAN", src: "data:v_price_by_vendor#0123456789abcdef" } }))
    const r = await fx.check()
    like(r.findings[0], { code: "DATA_VALUE_MISMATCH", details: { reason: "not-one-number", rows: 3 } })
  })
})

describe("G-8 glossary findings", () => {
  qtest("pasted block is clean; after a dictionary change: BLOCK_STALE and MEANING_DIFFERS; unknown term; synonym in prose", async () => {
    const fx = await fixture()
    const block = fx.host.readMission(M, fx.paths, (db) => glossaryBlockOf(db))
    // Studio normalises a v2 source line to {inline}; both forms carry the sha.
    const content = { ...block, source: { inline: { text: block.source.text } } }
    const gl = { blockId: "g1", address: "L.1", ordinal: 9, unitKey: "a", type: "glossary", content, textPlain: "", contentSha256: "x" }
    fx.setSnapshot(snap({}, [gl, para("p1", "Harga satuan dan nama vendor.")]))
    expect((await fx.check()).verdict).toBe("clean")

    await fx.exec(`UPDATE meta_concept SET description = 'Harga satuan barang termasuk pajak dari vendor.' WHERE id = 'vendor.unit_price'`)
    const rows = [...content.rows, { cells: [{ text: "istilah palsu" }, { text: "tidak ada" }, { text: "vendor.fake" }] }]
    fx.setSnapshot(snap({}, [{ ...gl, content: { ...content, rows } }, para("p1", "Harga per unit naik; harga per unit turun. Harga satuan tetap."), para("p2", "HARGA PER UNIT lagi.")]))
    const r = await fx.check({ row: ROW_C })
    const codes = r.findings.map((f) => f.code)
    expect(codes).toEqual(["GLOSSARY_BLOCK_STALE", "GLOSSARY_MEANING_DIFFERS", "GLOSSARY_TERM_UNKNOWN", "GLOSSARY_SYNONYM_USED"])
    const syn = r.findings.find((f) => f.code === "GLOSSARY_SYNONYM_USED")!
    // "harga" alone is a synonym too, but inside "harga satuan" (the term) it is masked; "harga per unit" counts 3 times.
    like(syn.details, { synonym: "harga per unit", term: "harga satuan", count: 3, places: ["1.p1", "1.p2"] })
    // Findings never refuse; glossary findings never block (G-14d reads only mismatch and unknown ref).
    expect(fx.q(`SELECT data_value_mismatch, data_ref_unknown, glossary_block_stale, glossary_meaning_differs, glossary_term_unknown, glossary_synonym_used FROM meta_check_run`)).toEqual([
      { data_value_mismatch: 0, data_ref_unknown: 0, glossary_block_stale: 1, glossary_meaning_differs: 1, glossary_term_unknown: 1, glossary_synonym_used: 1 },
    ])
  })

  qtest("a glossary block without a sha is stale", async () => {
    const fx = await fixture()
    const block = fx.host.readMission(M, fx.paths, (db) => glossaryBlockOf(db))
    fx.setSnapshot(snap({}, [{ blockId: "g1", address: null, type: "glossary", content: { ...block, source: { text: "Sumber: tulisan tangan." } }, textPlain: "" }]))
    const r = await fx.check()
    like(r.findings, [{ code: "GLOSSARY_BLOCK_STALE", details: { blockSha: null, place: "g1" } }])
  })
})

describe("G-8 refusals (the check did not run) and nothing written", () => {
  qtest("without row nothing is written; no database; unknown document; row not running; query process unavailable", async () => {
    const fx = await fixture()
    const entry = await fx.saveQuery()
    fx.setSnapshot(snap({ total: entry }))
    const plain = await fx.check()
    expect(plain.runId).toBe(undefined)
    expect(fx.q(`SELECT count(*) AS n FROM meta_check_run`)).toEqual([{ n: 0 }])
    expect(fx.q(`SELECT count(*) AS n FROM meta_query_run WHERE kind = 'check'`)).toEqual([{ n: 0 }])

    expect(await codeOf(fx.check({ documentId: "nope" }))).toBe("NOT_FOUND")
    expect(await codeOf(fx.check({ documentId: "" }))).toBe("SCHEMA_INVALID")
    const notRunning = Object.assign(new Error("row not running"), { code: "DATA_ROW_NOT_RUNNING" })
    expect(
      await codeOf(
        fx.check({ row: ROW_C }, {
          checkRow: () => {
            throw notRunning
          },
        }),
      ),
    ).toBe("DATA_ROW_NOT_RUNNING")
    const down: QueryClient = { run: async () => ({ id: "0", ok: false, code: "DATA_QUERY_UNAVAILABLE", message: "no broker", details: { reason: "no-broker" } }) }
    expect(await codeOf(fx.check({ row: ROW_C }, { query: down }))).toBe("DATA_QUERY_UNAVAILABLE")
    expect(fx.q(`SELECT count(*) AS n FROM meta_check_run`)).toEqual([{ n: 0 }])
    expect(fx.logs.some((l) => l.level === "warn" && l.context.code === "DATA_QUERY_UNAVAILABLE")).toBe(true)
    // R-G11: no log line carries a value or SQL.
    expect(JSON.stringify(fx.logs)).not.toContain("3250.5")
    expect(JSON.stringify(fx.logs)).not.toContain("SELECT")

    const nodb = await fixture({ db: false })
    expect(await codeOf(nodb.check())).toBe("DATA_DB_MISSING")
  })

  qtest("a guard refusal of the re-run is a finding (DATA_REF_UNKNOWN query-failed), not a refusal", async () => {
    const fx = await fixture()
    const entry = await fx.saveQuery()
    fx.setSnapshot(snap({ total: entry }))
    const denied: QueryClient = { run: async () => ({ id: "0", ok: false, code: "DATA_QUERY_DENIED", message: "denied", details: {} }) }
    const r = await fx.check({ row: ROW_C }, { query: denied })
    like(r.findings[0], { code: "DATA_REF_UNKNOWN", details: { reason: "query-failed", code: "DATA_QUERY_DENIED" } })
    expect(fx.q(`SELECT data_ref_unknown FROM meta_check_run`)).toEqual([{ data_ref_unknown: 1 }])
    expect(fx.q(`SELECT count(*) AS n FROM meta_query_run WHERE kind = 'check'`)).toEqual([{ n: 0 }])
  })
})
