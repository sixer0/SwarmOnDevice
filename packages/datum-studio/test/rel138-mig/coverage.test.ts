// Swarm 1.3.8 row 79a (H138-09 "backfill"; spec MIG 4.4, 13 coverage.test.ts).
//
// Coverage against a real migrated project database: a part is covered when `meta_import` holds the file's current
// sha256 and the same part (Markdown table_index, JSON json_pointer; CSV and XLSX any row of that hash). A changed file
// is uncovered again; no database leaves everything uncovered; a foreign database is `unreadable` (state blocked).
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { openSqlite } from "#sqlite"
import { BackfillCoverageReader, backfillCoverage, scanBackfill } from "../../src/data-store/backfill-scan.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { DATA_DIR_SEGMENTS, DATA_FILE_NAME, resolveDataPath } from "../../src/data-store/data-path.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel138-mig-cov-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
const HOME = path.join(BASE, "home")
mkdirSync(HOME)
let tick = 1_900_000_000_000
const clock = () => (tick += 1000)

const table = (rows: number) => ["| a | b |", "| --- | --- |", ...Array.from({ length: rows }, (_, r) => `| ${r} | x${r} |`)].join("\n")
const objs = (n: number) => Array.from({ length: n }, (_, i) => ({ id: i }))

let seq = 0
function project(files: Record<string, string>) {
  const root = path.join(BASE, `s${++seq}`)
  const dir = path.join(root, "project")
  mkdirSync(dir, { recursive: true })
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, rel)), { recursive: true })
    writeFileSync(path.join(dir, rel), body)
  }
  return { root, dir }
}

/** The project database through G-1a/G-1b, with `meta_import` rows (foreign keys off: no source/dataset rows needed). */
function database(dir: string, root: string, imports: Array<{ sha: string; tableIndex?: number; jsonPointer?: string }>) {
  const r = openDataFile(resolveDataPath(dir, root), { create: true })
  if ("missing" in r) throw new Error("fixture: data file not created")
  try {
    applySystemMigrations(r.db, { release: "1.3.8", now: clock })
    r.db.exec("PRAGMA foreign_keys = OFF")
    imports.forEach((x, i) =>
      r.db.run(
        `INSERT INTO meta_import (id, source, dataset, file_sha256, rows, table_index, json_pointer, mission, mission_row, created_at) VALUES (?, 'SRC-001', 'ds', ?, 1, ?, ?, 'm', '1', '2026-11-25T00:00:00.000Z')`,
        [`I-${String(i + 1).padStart(6, "0")}`, x.sha, x.tableIndex ?? null, x.jsonPointer ?? null],
      ),
    )
  } finally {
    r.db.close()
  }
}

const scan = (dir: string) => scanBackfill(dir, { homeDir: HOME })
const shaOf = async (dir: string, rel: string) => (await scan(dir)).candidates.find((c) => c.path === rel)!.sha256!

describe("79a coverage (MIG 4.4)", () => {
  test("no database: every candidate is uncovered", async () => {
    const p = project({ "docs/a.csv": "a\n1\n" })
    const s = await scan(p.dir)
    expect(backfillCoverage(p.dir, s.candidates)).toEqual({ database: "absent", uncovered: s.candidates })
  })

  test("an imported Markdown table is covered, another table of the same file is not", async () => {
    const p = project({ "docs/two.md": `${table(20)}\n\n${table(30)}\n` })
    const sha = await shaOf(p.dir, "docs/two.md")
    database(p.dir, p.root, [{ sha, tableIndex: 1 }])
    const c = backfillCoverage(p.dir, (await scan(p.dir)).candidates)
    expect(c.database).toBe("present")
    expect(c.uncovered).toHaveLength(1)
    expect(c.uncovered[0]).toMatchObject({ path: "docs/two.md", parts: [{ tableIndex: 2, rows: 30 }], rows: 30 })
  })

  test("a changed file is uncovered again", async () => {
    const p = project({ "docs/one.md": `${table(20)}\n` })
    database(p.dir, p.root, [{ sha: await shaOf(p.dir, "docs/one.md"), tableIndex: 1 }])
    expect(backfillCoverage(p.dir, (await scan(p.dir)).candidates).uncovered).toEqual([])
    writeFileSync(path.join(p.dir, "docs/one.md"), `${table(21)}\n`)
    expect(backfillCoverage(p.dir, (await scan(p.dir)).candidates).uncovered.map((c) => c.path)).toEqual(["docs/one.md"])
  })

  test("CSV and XLSX are covered by their hash; JSON by its pointer", async () => {
    const p = project({
      "data/a.csv": "a\n1\n",
      "data/b.xlsx": "PK fake",
      "data/c.csv": "a\n2\n",
      "data/d.json": JSON.stringify({ x: objs(20), y: objs(25) }),
    })
    const s = await scan(p.dir)
    const sha = (rel: string) => s.candidates.find((c) => c.path === rel)!.sha256!
    database(p.dir, p.root, [{ sha: sha("data/a.csv") }, { sha: sha("data/b.xlsx") }, { sha: sha("data/d.json"), jsonPointer: "/y" }])
    const c = backfillCoverage(p.dir, s.candidates)
    expect(c.uncovered.map((x) => [x.path, x.parts])).toEqual([
      ["data/c.csv", []],
      ["data/d.json", [{ jsonPointer: "/x", rows: 20 }]],
    ])
  })

  test("a foreign database is unreadable (state blocked): nothing offered", async () => {
    const p = project({ "docs/a.csv": "a\n1\n" })
    mkdirSync(path.join(p.dir, ...DATA_DIR_SEGMENTS), { recursive: true })
    const db = openSqlite(path.join(p.dir, ...DATA_DIR_SEGMENTS, DATA_FILE_NAME))
    db.exec("CREATE TABLE meta_import (file_sha256 TEXT)")
    db.close()
    const logs: string[] = []
    const s = await scan(p.dir)
    expect(backfillCoverage(p.dir, s.candidates, new BackfillCoverageReader({ log: (_l, src, _e, ctx) => logs.push(`${src}:${String(ctx.why)}`) }))).toEqual({ database: "unreadable", uncovered: [] })
    expect(logs).toEqual(["BackfillCoverageReader.importedParts:application_id"])
  })
})
