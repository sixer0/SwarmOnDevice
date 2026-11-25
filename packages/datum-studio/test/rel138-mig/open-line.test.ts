// Swarm 1.3.8 row 79b (H138-09 "backfill"; spec MIG 4.5, 13 open-line.test.ts).
//
// `studio_data_open {scanRoots}` adds the `DATA_BACKFILL_CANDIDATES` line (counts only) when the files it just
// inventoried hold raw data that is not in the project database, and never otherwise; it is never a refusal. Driven
// through the real host data extension with a real DataStoreHost and a fake mission store.
//
// bun only: the host layer imports the vendored MCP kit (extensionless imports), as the other mcp-host tests.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { tmpdir } from "node:os"
import path from "node:path"
import { openSqlite } from "#sqlite"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import { DATA_DIR_SEGMENTS, DATA_FILE_NAME } from "../../src/data-store/data-path.ts"
import { backfillCandidatesLine } from "../../src/mcp-host/data/backfill-tool.ts"
import { dataHostExtension } from "../../src/mcp-host/data/extension.ts"
import type { HostToolExtension, HostToolSession } from "../../src/mcp-host/tool-table.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel138-mig-open-"))
const hosts: DataStoreHost[] = []
afterAll(async () => {
  for (const h of hosts) await (h as unknown as { close?: () => Promise<void> | void }).close?.()
  rmSync(BASE, { recursive: true, force: true })
})

const M = "2026-11-25_backfill_open"
const table = (rows: number) => ["| a | b |", "| --- | --- |", ...Array.from({ length: rows }, (_, r) => `| ${r} | x${r} |`)].join("\n")
const sha = (s: string) => createHash("sha256").update(s).digest("hex")

let seq = 0
function fixture(files: Record<string, string>) {
  const root = path.join(BASE, `s${++seq}`)
  const proj = path.join(root, "proj")
  mkdirSync(proj, { recursive: true })
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(proj, rel)), { recursive: true })
    writeFileSync(path.join(proj, rel), body)
  }
  const store = {
    missions: {
      get: (id: string) => (id === M ? { mission: { id, status: "running", rows: [{ id: "1", status: "running" }], project: { dir: proj } } } : null),
      recordFinding: () => undefined,
    },
  }
  const host = new DataStoreHost()
  hosts.push(host)
  const logs: Array<{ level: string; source: string; message: string }> = []
  const exts = dataHostExtension(store as never, { host, query: {} as never, log: (level, source, message) => logs.push({ level, source, message }), release: "1.3.8-test" })
  const open = exts.find((e) => e.name === "studio_data_open") as HostToolExtension
  const session = { sessionId: "s-1", agentId: "swarm", fileRoot: root } as HostToolSession
  const call = async (args: Record<string, unknown>) => {
    const r = await open.call({ mission: M, row: "1", ...args }, session)
    return { r, sc: r.structuredContent as Record<string, any>, text: (r.content[0] as { text: string }).text }
  }
  return { root, proj, call, logs }
}

describe("79b DATA_BACKFILL_CANDIDATES open line (MIG 4.5)", () => {
  test("uncovered raw data among the inventoried files: one line with counts, no path; not a refusal", async () => {
    const f = fixture({ "docs/research/notes.md": `${table(20)}\n\n${table(30)}\n`, "docs/data/boq.csv": "a,b\n1,2\n", "docs/prose.md": "just text\n" })
    const { r, sc, text } = await f.call({ create: true, scanRoots: ["docs"] })
    expect(r.isError).toBeUndefined()
    expect(sc.ok).toBe(true)
    expect(sc.backfillCandidates).toEqual({ files: 2, tables: 2, rows: 51 })
    const line = backfillCandidatesLine({ files: 2, tables: 2, rows: 51 })
    expect(line).toBe(
      'DATA_BACKFILL_CANDIDATES: 2 files under the scanned folders hold raw data (2 tables, about 51 rows) that is not in the project database; studio_data_backfill {action: "status"} lists them',
    )
    expect(text.split("\n")).toContain(line)
    expect(line).not.toContain("notes.md")
  })

  test("no line when the inventoried files hold no raw data", async () => {
    const f = fixture({ "docs/prose.md": "just text\n", "docs/small.md": `${table(19)}\n`, "docs/header.csv": "a,b\n" })
    const { sc, text } = await f.call({ create: true, scanRoots: ["docs"] })
    expect(sc.ok).toBe(true)
    expect(sc.backfillCandidates).toBeUndefined()
    expect(text).not.toContain("DATA_BACKFILL_CANDIDATES")
  })

  test("no line once the database holds the file (same sha256), and again a line after the file changes", async () => {
    const body = "a,b\n1,2\n"
    const f = fixture({ "docs/boq.csv": body })
    expect((await f.call({ create: true, scanRoots: ["docs"] })).sc.backfillCandidates).toEqual({ files: 1, tables: 0, rows: 1 })
    const db = openSqlite(path.join(f.proj, ...DATA_DIR_SEGMENTS, DATA_FILE_NAME))
    db.exec("PRAGMA foreign_keys = OFF")
    db.run(
      `INSERT INTO meta_import (id, source, dataset, file_sha256, rows, table_index, json_pointer, mission, mission_row, created_at) VALUES ('I-000001', 'SRC-001', 'ds', ?, 1, NULL, NULL, ?, '1', '2026-11-25T00:00:00.000Z')`,
      [sha(body), M],
    )
    db.close()
    const covered = await f.call({ scanRoots: ["docs"] })
    expect(covered.sc.backfillCandidates).toBeUndefined()
    expect(covered.text).not.toContain("DATA_BACKFILL_CANDIDATES")
    writeFileSync(path.join(f.proj, "docs/boq.csv"), "a,b\n1,2\n3,4\n")
    expect((await f.call({ scanRoots: ["docs"] })).sc.backfillCandidates).toEqual({ files: 1, tables: 0, rows: 2 })
  })

  test("an open without scanRoots never computes the line", async () => {
    const f = fixture({ "docs/boq.csv": "a,b\n1,2\n" })
    await f.call({ create: true })
    const { sc, text } = await f.call({})
    expect(sc.ok).toBe(true)
    expect(sc.backfillCandidates).toBeUndefined()
    expect(text).not.toContain("DATA_BACKFILL_CANDIDATES")
  })
})
