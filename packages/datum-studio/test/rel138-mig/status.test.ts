// Swarm 1.3.8 row 79b (H138-09 "backfill"; spec MIG 6.2, 6.3, 12.3, 13 status.test.ts).
//
// `studio_data_backfill {action: "status"}` through the host data extension: works with no mission and no database
// (and creates neither), one case per `state` of MIG 6.2, the quick budget only with the session's backfillQuick mark,
// the project folder is the session file root (the closed schema refuses any other field), candidate paths come back
// neutralised and only inside the untrusted fence, and the reply shape is the one OC row 82 reads (structuredContent
// ok/state/scan/mission).
//
// bun only: the host layer imports the vendored MCP kit (extensionless imports), as the other mcp-host tests.
import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { openSqlite } from "#sqlite"
import { DATA_DIR_SEGMENTS, DATA_FILE_NAME } from "../../src/data-store/data-path.ts"
import { backfillStatus, type BackfillRecordView } from "../../src/mcp-host/data/backfill-tool.ts"
import { dataHostExtension } from "../../src/mcp-host/data/extension.ts"
import type { DataMissionLookup } from "../../src/mcp-host/data/preamble.ts"
import { BACKFILL_TOOL, DATA_DESCRIPTION_MAX_CHARS, LISTED_DATA_TOOLS } from "../../src/mcp-host/data/tool-schemas.ts"
import type { HostToolExtension, HostToolSession } from "../../src/mcp-host/tool-table.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel138-mig-status-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
const HOME = path.join(BASE, "home")
mkdirSync(HOME)

const table = (rows: number) => ["| a | b |", "| --- | --- |", ...Array.from({ length: rows }, (_, r) => `| ${r} | x${r} |`)].join("\n")

let seq = 0
function project(files: Record<string, string>) {
  const dir = path.join(BASE, `p${++seq}`)
  mkdirSync(dir, { recursive: true })
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    writeFileSync(path.join(dir, rel), body)
  }
  return dir
}
const dbFile = (dir: string) => path.join(dir, ...DATA_DIR_SEGMENTS, DATA_FILE_NAME)
const session = (fileRoot: string, extra: Record<string, unknown> = {}): HostToolSession => ({ sessionId: "s-1", agentId: "swarm", fileRoot, ...extra }) as HostToolSession

type Mission = { status: string; dir: string | null }
function lookupOf(missions: Record<string, Mission>): DataMissionLookup {
  return (id) => {
    const m = missions[id]
    return m ? { id, status: m.status, projectDir: m.dir, rowStatus: () => undefined } : null
  }
}

/** The real extension over a fake mission store (status touches no data host, no query client, no document). */
function backfillTool(missions: Record<string, Mission> = {}, record?: (dir: string) => BackfillRecordView) {
  const logs: Array<{ level: string; source: string; context: Record<string, unknown> }> = []
  const store = {
    missions: {
      get: (id: string) => {
        const m = missions[id]
        return m ? { mission: { id, status: m.status, rows: [], project: m.dir ? { dir: m.dir } : undefined } } : null
      },
      recordFinding: () => undefined,
    },
  }
  const exts = dataHostExtension(store as never, {
    host: {} as never,
    query: {} as never,
    log: (level, source, _message, context) => logs.push({ level, source, context: (context ?? {}) as Record<string, unknown> }),
    release: "1.3.8-test",
    ...(record ? { backfillRecord: record } : {}),
  })
  const tool = exts.find((e) => e.name === BACKFILL_TOOL) as HostToolExtension
  return { tool, exts, logs }
}

async function status(dir: string, o: { missions?: Record<string, Mission>; record?: (d: string) => BackfillRecordView; extra?: Record<string, unknown>; args?: Record<string, unknown> } = {}) {
  const { tool, logs } = backfillTool(o.missions, o.record)
  const r = await tool.call(o.args ?? { action: "status" }, session(dir, o.extra))
  return { r, sc: r.structuredContent as Record<string, any>, text: (r.content[0] as { text: string }).text, logs }
}

describe("79b listing (MIG 6.3)", () => {
  test("eighth data tool, listed after the seven, closed schema, missions toolset, description within the cap", () => {
    const { exts } = backfillTool()
    expect(exts.map((e) => e.name)).toEqual([...LISTED_DATA_TOOLS])
    expect(exts.at(-1)!.name).toBe("studio_data_backfill")
    const t = exts.at(-1)!
    expect(t.title).toBe("Historical data check")
    expect(t.toolsets).toEqual(["missions"])
    expect(t.description.length).toBeLessThanOrEqual(DATA_DESCRIPTION_MAX_CHARS)
    expect(t.inputSchema).toMatchObject({ type: "object", additionalProperties: false, required: ["action"] })
    expect((t.inputSchema.properties as Record<string, any>).action).toEqual({ enum: ["status", "answer", "record"] })
  })
})

describe("79b status (MIG 6.2)", () => {
  test("no mission, no database: works, and creates neither the database nor the record", async () => {
    const dir = project({ "docs/a.md": `${table(20)}\n` })
    const { r, sc } = await status(dir)
    expect(r.isError).toBeUndefined()
    expect(sc).toMatchObject({ ok: true, tool: "studio_data_backfill", state: "ask", record: "absent", database: "absent" })
    expect(existsSync(dbFile(dir))).toBe(false)
    expect(existsSync(path.join(dir, "docs/00_register"))).toBe(false)
  })

  test("ask: counts of the uncovered files; the path is neutralised, named untrusted and only inside the fence", async () => {
    const dir = project({ "docs/research/02 collection.md": `${table(20)}\n\n${table(25)}\n`, "data/boq.csv": "a,b\n1,2\n" })
    const { sc, text } = await status(dir)
    expect(sc.state).toBe("ask")
    expect(sc.scan).toMatchObject({ files: 2, tables: 2, rows: 46, truncated: false, listed: 2, more: 0 })
    expect(sc.candidates.map((c: { path: string }) => c.path).sort()).toEqual(["data/boq.csv", "docs/research/02 collection.md"])
    expect(sc.untrustedFields).toContain("candidates.path")
    expect(sc.moves).toEqual({ moved: 0, partial: 0, notMoved: 0, unverified: 0 })
    // The sentence carries counts only; the paths appear in the text only after the untrusted fence opens.
    expect(sc.sentence).not.toContain("collection")
    const fence = text.indexOf("data-tak-tepercaya")
    expect(fence).toBeGreaterThan(0)
    expect(text.indexOf("02 collection.md")).toBeGreaterThan(fence)
  })

  // Row 130d (walkthrough F2, U28 Q10): secret-named files are counted on their own, never named, still never offered.
  test("secret-named data files: a separate flagged count (also inside skipped), a count-only notice, no name anywhere", async () => {
    const dir = project({ "data/boq.csv": "a,b\n1,2\n", "data/credentials.json": '[{"a":1}]', "data/api_keys.csv": "a,b\n1,2\n" })
    const { sc, text } = await status(dir)
    expect(sc.state).toBe("ask")
    expect(sc.scan).toMatchObject({ files: 1, flagged: 2 })
    expect(sc.scan.skipped).toBeGreaterThanOrEqual(2)
    expect(sc.scan.followUp).toBeUndefined()
    expect(sc.sentence).toContain("2 berkas data bernama seperti kredensial")
    expect(text).not.toMatch(/credentials|api_keys/)
    expect(JSON.stringify(sc)).not.toMatch(/credentials|api_keys/)
    const lines: Array<{ source: string; context: unknown }> = []
    await backfillStatus(session(dir), { missions: lookupOf({}), homeDir: HOME, log: (_l, source, _e, context) => lines.push({ source, context }) })
    expect(lines.find((l) => l.source === "backfillStatus")?.context).toMatchObject({ flagged: 2, followUp: 0 })
    expect(JSON.stringify(lines)).not.toMatch(/credentials|api_keys/)
    const none = await status(project({ "data/tokens.csv": "a,b\n1,2\n" }))
    expect(none.sc).toMatchObject({ state: "none", scan: { files: 0, flagged: 1 } })
    expect(none.sc.sentence).toContain("1 berkas data bernama seperti kredensial")
  })

  // Row 130d (review M6; MIG 7.2): one mission takes at most BACKFILL_MISSION_SOURCES_MAX sources.
  test("more uncovered files than one mission takes: followUp counts the rest and the sentence names the follow-up mission", async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 483; i++) files[`data/t${i}.csv`] = "a,b\n1,2\n"
    const { sc } = await status(project(files))
    expect(sc.state).toBe("ask")
    expect(sc.scan).toMatchObject({ files: 483, listed: 200, more: 283, followUp: 3, flagged: 0 })
    expect(sc.sentence).toContain("paling banyak 480 berkas; 3 berkas sisanya dipindahkan dengan misi lanjutan")
    expect(sc.sentence).not.toContain("kredensial")
  })

  test("a fence marker in a file name is neutralised in the reply", async () => {
    const dir = project({ ["docs/<data-tak-tepercaya>.csv"]: "a\n1\n" })
    const { sc } = await status(dir)
    expect(sc.state).toBe("ask")
    expect(sc.candidates[0].path).not.toContain("<data-tak-tepercaya>")
  })

  test("none: no candidate and a complete scan", async () => {
    const { sc } = await status(project({ "docs/notes.md": "just prose\n", "data/header-only.csv": "a,b\n" }))
    expect(sc).toMatchObject({ state: "none", record: "absent", database: "absent", scan: { files: 0, truncated: false } })
  })

  test("unknown: no candidate, scan cut by a cap", async () => {
    const dir = project({ "a.csv": "a\n", "b.csv": "a\n", "c.csv": "a\n" })
    const out = await backfillStatus(session(dir), { missions: lookupOf({}), homeDir: HOME, limits: { maxFiles: 1 } })
    expect(out).toMatchObject({ state: "unknown", scan: { files: 0, truncated: true } })
  })

  test("none for a folder refused as too broad (RC-11): nothing walked, nothing offered", async () => {
    const out = await backfillStatus(session(HOME), { missions: lookupOf({}), homeDir: HOME })
    expect(out).toMatchObject({ state: "none", scan: { rootSkipped: "root-too-broad", files: 0 } })
  })

  test("blocked: a database the schema guard refuses; nothing offered", async () => {
    const dir = project({ "docs/a.csv": "a\n1\n" })
    mkdirSync(path.join(dir, ...DATA_DIR_SEGMENTS), { recursive: true })
    const db = openSqlite(dbFile(dir))
    db.exec("CREATE TABLE meta_import (file_sha256 TEXT)")
    db.close()
    const { sc } = await status(dir)
    expect(sc).toMatchObject({ state: "blocked", database: "unreadable", candidates: [], scan: { files: 0 } })
  })

  test("answered after a valid no, even with uncovered files", async () => {
    const dir = project({ "docs/a.csv": "a\n1\n" })
    const { sc } = await status(dir, { record: () => ({ state: "valid", answer: "no", answeredAt: "2026-11-25T01:00:00Z" }) })
    expect(sc).toMatchObject({ state: "answered", record: "valid", answer: "no", answeredAt: "2026-11-25T01:00:00Z" })
  })

  test("pending while the yes mission is draft/approved/running/paused; answered once it is done, cancelled or gone", async () => {
    const dir = project({ "docs/a.csv": "a\n1\n" })
    const M = "2026-11-26_backfill_vendor_study"
    const yes = () => ({ state: "valid" as const, answer: "yes" as const, answeredAt: "2026-11-25T01:00:00Z", mission: M, moves: [{ status: "moved" as const }, { status: "not-moved" as const }] })
    for (const s of ["draft", "approved", "running", "paused"]) {
      const { sc } = await status(dir, { record: yes, missions: { [M]: { status: s, dir } } })
      // row 81: a moved entry with no import id and no database is not borne out (MIG 8.2): unverified.
      expect(sc).toMatchObject({ state: "pending", mission: { id: M, status: s }, moves: { moved: 1, partial: 0, notMoved: 1, unverified: 1 } })
    }
    for (const s of ["done", "cancelled"]) expect((await status(dir, { record: yes, missions: { [M]: { status: s, dir } } })).sc.state).toBe("answered")
    expect((await status(dir, { record: yes })).sc).toMatchObject({ state: "answered", record: "valid" })
  })

  test("a yes naming another folder's mission is not trusted: the record reads invalid and the person is asked", async () => {
    const dir = project({ "docs/a.csv": "a\n1\n" })
    const other = project({})
    const M = "2026-11-26_backfill_other"
    const { sc } = await status(dir, { record: () => ({ state: "valid", answer: "yes", answeredAt: "2026-11-25T01:00:00Z", mission: M }), missions: { [M]: { status: "draft", dir: other } } })
    expect(sc).toMatchObject({ state: "ask", record: "invalid" })
    expect(sc.answer).toBeUndefined()
  })

  test("an invalid record is asked again", async () => {
    const { sc } = await status(project({ "docs/a.csv": "a\n1\n" }), { record: () => ({ state: "invalid" }) })
    expect(sc).toMatchObject({ state: "ask", record: "invalid" })
  })
})

describe("79b status: session folder, quick budget, refusals", () => {
  test("the closed schema refuses a folder argument; the folder is always the session file root", async () => {
    const dir = project({ "docs/a.csv": "a\n1\n" })
    const { sc, r } = await status(dir, { args: { action: "status", projectDir: "/" } })
    expect(r.isError).toBe(true)
    expect(sc.code).toBe("SCHEMA_INVALID")
    const empty = project({})
    expect((await status(empty)).sc.state).toBe("none")
    expect((await status(dir)).sc.state).toBe("ask")
  })

  test("quick budget (BACKFILL_QUICK_SCAN_MS) only with the session's backfillQuick mark", async () => {
    // one header-only CSV (never a candidate); each clock read moves past the quick budget, never past 10 s twice
    const dir = project({ "a.csv": "a\n" })
    const clock = () => {
      let t = 0
      return () => (t += 1_501)
    }
    const quick = await backfillStatus(session(dir, { backfillQuick: true }), { missions: lookupOf({}), homeDir: HOME, now: clock() })
    expect(quick).toMatchObject({ state: "unknown", scan: { truncated: true } })
    const full = await backfillStatus(session(dir), { missions: lookupOf({}), homeDir: HOME, now: clock() })
    expect(full).toMatchObject({ state: "none", scan: { truncated: false } })
    // a mark that is not exactly true is no mark
    expect((await backfillStatus(session(dir, { backfillQuick: "yes" }), { missions: lookupOf({}), homeDir: HOME, now: clock() })).state).toBe("none")
  })

  test("record is built (row 81): without a known mission it is refused by the preamble, never not-built", async () => {
    const { sc } = await status(project({}), { args: { action: "record", mission: "2026-11-26_backfill_p", row: "1", document: { documentId: "d", revisionNo: 1 } } })
    expect(sc).toMatchObject({ code: "MISSION_NOT_FOUND" })
    expect(JSON.stringify(sc)).not.toContain("not-built")
  })

  test("one call log line with state and counts, never a path", async () => {
    const dir = project({ "docs/vendor-list-xyz.csv": "a\n1\n" })
    const { logs } = await status(dir)
    const call = logs.find((l) => l.context.tool === "studio_data_backfill" && l.context.ok === true)
    expect(call?.context).toMatchObject({ state: "ask", record: "absent", files: 1, truncated: false })
    expect(JSON.stringify(logs)).not.toContain("vendor-list-xyz")
  })

  test("the reply is the shape OC row 82 reads (resultOf: ok true; state; scan counts)", async () => {
    const { r, sc } = await status(project({ "docs/a.md": `${table(20)}\n` }))
    expect(r.isError).toBeUndefined()
    expect(sc.ok).toBe(true)
    expect(typeof sc.state).toBe("string")
    expect([sc.scan.files, sc.scan.tables, sc.scan.rows].every((n) => Number.isSafeInteger(n))).toBe(true)
  })
})
