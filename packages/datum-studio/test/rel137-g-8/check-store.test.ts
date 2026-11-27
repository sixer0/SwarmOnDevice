/**
 * Swarm 1.3.7 group G row G-8 with G-14d (ISSUE G-14d-3, controller request 2026-11-24): the check run that
 * `studio_data_check` writes is the record the S9 gate reads through the Studio store (`SqliteStudioStore.missions`,
 * reader `ProjectDataAnalysis`, C106). A clean check lets the marked `project-database:check` row close; after the
 * value changes (direct write: G-5a in flight) a re-check plants `DATA_VALUE_MISMATCH` and `done` is refused
 * `DATA_CHECK_NOT_CLEAN` naming the store's document id.
 *
 * The document row is the store's own (`getDocument` of `SqliteStudioStore`, so `document_id` is the store's
 * `document.id`); its revision snapshot is supplied by the test (a full revision row needs the compose pipeline).
 * Runs under bun with the G-6b1 Node 24 child stand-in (skipped by name without it).
 * Run: bun test test/rel137-g-8/check-store.test.ts
 */
import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { homedir, tmpdir } from "node:os"
import path from "node:path"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import type { MissionPathDeps } from "../../src/data-store/data-path.ts"
import { queryClient } from "../../src/data-store/query-client.ts"
import { childProcessTransport } from "../../src/data-store/query-child-transport.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import type { DataQueryInput } from "../../src/data-store/types.ts"
import { checkData, type DataCheckDocuments } from "../../src/mcp-host/data/check.ts"
import { queryData } from "../../src/mcp-host/data/query.ts"
import { StoreError } from "../../src/store/errors.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { MissionWriteOptions, RowPatch } from "../../src/store/mission/types.ts"
import type { StoreTx } from "../../src/store/types.ts"

const NODE = process.env.G6B1_NODE ?? path.join(homedir(), ".swarm/tools/node/v24.22.0/bin/node")
const canRun = existsSync(NODE)
const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-g8-store-"))
const RUN = path.join(BASE, "run")
const PROJECT = path.join(RUN, "project")
mkdirSync(PROJECT, { recursive: true })
const DOC = "g8doc" + "d".repeat(20)
const ROOT: MissionWriteOptions = { autonomousMode: true }
const AT = "2026-11-24T10:00:00.000Z"

const transport = canRun ? childProcessTransport({ execPath: NODE }) : null
const store = new SqliteStudioStore()
const ready = store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: () => Date.now() })
afterAll(async () => {
  transport?.close()
  await store.close()
  rmSync(BASE, { recursive: true, force: true })
})
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))

async function outcome(p: Promise<unknown>): Promise<{ code: string; details: Record<string, unknown> }> {
  try {
    await p
    return { code: "ok", details: {} }
  } catch (e) {
    if (e instanceof StoreError) return { code: e.code, details: (e.details ?? {}) as Record<string, unknown> }
    throw e
  }
}

const name = "a clean check closes the S9 check row; a planted mismatch refuses it DATA_CHECK_NOT_CLEAN"
;(canRun ? test : test.skip)(canRun ? name : `[no Node 24 at ${NODE}, skipped] ${name}`, async () => {
  await ready
  const m = "2026-11-24_g8-store-check"
  const outOf = (id: string) => `docs/${m}/09_verification/check_${id}.md`
  const note = (id: string) => {
    mkdirSync(path.dirname(path.join(PROJECT, outOf(id))), { recursive: true })
    writeFileSync(path.join(PROJECT, outOf(id)), "checked\n")
  }
  const M2 = store.missions
  const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Check numbers ${id}`, agent: "verifier", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", verification: "v", output: outOf(id), resources: ["project-database:check"] })
  const rows = [row("1"), row("2")]
  await tx((t) => M2.create(t, { id: m, title: "G-8 wired", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows } as never, ROOT))
  await tx((t) => M2.recordDecision(t, m, { id: "C1", by: "controller", date: "2026-11-24", text: "self-approved", autonomous: true } as never, ROOT))
  await tx((t) => M2.approve(t, m, "C1", ROOT))
  const patch = (p: RowPatch[]) => tx((t) => M2.updateRows(t, m, p, {}, ROOT))
  const status = (id: string) => tx((t) => M2.get(m, t)!.mission.rows.find((r) => r.id === id)!.status)
  await tx((t) => {
    t.run("INSERT INTO template (id, slug, origin, name, kind, latest_version_no, created_by, time_created, time_updated) VALUES ('tplg8', 'g8-nota', 'builtin', 'Nota', 'DOCUMENT', 1, 'swarm', 1, 1)")
    t.run(
      "INSERT INTO document (id, doc_number, doc_number_safe, number_source, title, type_code, classification, tier, template_id, current_revision_no, created_by, time_created, time_updated) VALUES (?, '008/GSP/KT/XI/2026', '008-GSP-KT-XI-2026', 'AGENT', 'Kajian', 'KT', 'TERBATAS', 'NOTA', 'tplg8', 2, 'swarm', 1, 1)",
      [DOC],
    )
  })

  // The project database: one saved query whose single number the document cites.
  const paths: MissionPathDeps = { projectDirOf: (id) => (id === m ? PROJECT : undefined), fileRoot: RUN }
  const host = new DataStoreHost()
  host.openMission(m, paths, { create: true })
  host.readMission(m, paths, (db) => applySystemMigrations(db, { release: "1.3.7-test", now: () => 1_764_000_000_000 }))
  await host.writeMission(m, paths, (db) => {
    db.exec(`CREATE TABLE "ent_vendor" ("id" TEXT PRIMARY KEY, "unit_price" REAL)`)
    db.exec(`INSERT INTO "ent_vendor" VALUES ('vendor:a', 1000), ('vendor:b', 250.5)`)
  })
  const client = queryClient(transport)
  await patch([{ id: "1", status: "running" }])
  const saved = await queryData({ mission: m, row: "1", sql: `SELECT sum("unit_price") AS total FROM ent_vendor`, save: { purpose: "total_price" } } as DataQueryInput, { host, paths, query: client, now: () => new Date(AT) })
  const entry = { v: 1250.5, dec: 1, unit: "IDR", mark: "DITURUNKAN", src: saved.evidence! }

  // Studio's own document row; the revision snapshot is the test's (current revision 2).
  const documents: DataCheckDocuments = {
    getDocument: (id) => store.getDocument(id),
    getRevision: async (_id, n) => ({ revision: { revision_no: n, snapshot: { schema: "studio.norm/v2", register: { total: entry }, blocks: [] } } }),
  }
  let tick = Date.now()
  const check = (r: string) => checkData({ mission: m, documentId: DOC, row: r }, { host, paths, query: client, documents, now: () => new Date((tick += 1000)) })
  note("1")

  const clean = await check("1")
  expect(clean.verdict).toBe("clean")
  expect(clean.documentId).toBe(DOC)
  await host.settled()
  expect(await outcome(patch([{ id: "1", status: "done", note: "checked" }]))).toEqual({ code: "ok", details: {} })
  expect(await status("1")).toBe("done")

  // Second check row (a done row reopens only with a decision): the value changed, its check plants the mismatch.
  await patch([{ id: "2", status: "running" }])
  await host.writeMission(m, paths, (db) => db.exec(`UPDATE ent_vendor SET unit_price = 400 WHERE id = 'vendor:b'`))
  note("2")
  const dirty = await check("2")
  expect(dirty.counts.DATA_VALUE_MISMATCH).toBe(1)
  await host.settled()
  const refused = await outcome(patch([{ id: "2", status: "done", note: "checked" }]))
  expect(refused.code).toBe("DATA_CHECK_NOT_CLEAN")
  expect(refused.details).toMatchObject({ documentId: DOC, revisionNo: 2, currentRevisionNo: 2, dataValueMismatch: 1, dataRefUnknown: 0 })
  expect(await status("2")).toBe("running")
  await host.dropMission(m)
}, 30_000)

describe("G-8 store wiring", () => {
  test("SqliteStudioStore satisfies DataCheckDocuments (type-level, checked by typecheck)", () => {
    const d: DataCheckDocuments = store
    expect(typeof d.getDocument).toBe("function")
  })
})
