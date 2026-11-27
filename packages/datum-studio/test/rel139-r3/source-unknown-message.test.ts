/**
 * Swarm 1.3.9 row 129 (spec DATA 5 B4, A4.1 and A4.2): the DATA_SOURCE_UNKNOWN unknown and obsolete messages carry the
 * `## Sources` heading rule and the 7-column row (D1). Codes and `details.reason` values do not change.
 */
import { closeSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import type { MissionPathDeps } from "../../src/data-store/data-path.ts"
import { importData } from "../../src/data-store/import-core.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import type { DataImportInput } from "../../src/data-store/types.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect } = T

const H = "| id | path | sha256 | bytes | digest | mission | date |"
const M = "2026-11-26_r3"
const AT = "2026-11-26T10:00:00.000Z"

async function run(source: string): Promise<{ code?: string; message?: string; details?: Record<string, unknown> }> {
  const root = realpathSync(mkdtempSync(join(tmpdir(), "r3-")))
  const proj = join(root, "proj")
  mkdirSync(proj, { recursive: true })
  writeFileSync(join(proj, "v.csv"), "name,city\na,b\n")
  const deps: MissionPathDeps = { projectDirOf: (m) => (m === M ? proj : undefined), fileRoot: root }
  const host = new DataStoreHost()
  host.openMission(M, deps, { create: true })
  host.readMission(M, deps, (db) => applySystemMigrations(db, { release: "1.3.9-test", now: () => 1_764_000_000_000 }))
  await host.writeMission(M, deps, (db) => {
    db.run(`INSERT INTO "meta_source" ("id", "path", "sha256", "register_line", "status", "mission", "mission_row", "created_at", "updated_at") VALUES (?, ?, ?, ?, ?, ?, NULL, ?, ?)`, [
      "SRC-098",
      "sources/SRC-098.csv",
      "b".repeat(64),
      5,
      "obsolete",
      M,
      AT,
      AT,
    ])
  })
  try {
    await importData({ mission: M, row: "S1", source, dataset: "vendor_list", path: "v.csv" } as DataImportInput, { host, paths: deps, now: () => new Date(AT), log: () => {} })
    return {}
  } catch (e) {
    return e as never
  } finally {
    host.closeAll()
  }
}

describe("row 129: DATA_SOURCE_UNKNOWN row format", () => {
  test("A4.1 unknown source", async () => {
    const e = await run("SRC-099")
    expect(e.code).toBe("DATA_SOURCE_UNKNOWN")
    expect(e.details?.reason).toBe("unknown")
    expect(e.message).toBe(
      `source SRC-099 is not in the project's source register. Add it as a row under the heading "## Sources" of docs/00_register/sources.md: ${H} (sha256 = the file's 64 lower-case hex; digest may be -), run studio_data_open with row and scanRoots to sync, then import.`,
    )
  })
  test("A4.2 obsolete source", async () => {
    const e = await run("SRC-098")
    expect(e.code).toBe("DATA_SOURCE_UNKNOWN")
    expect(e.details?.reason).toBe("obsolete")
    expect(e.message).toBe(
      `source SRC-098 is no longer in docs/00_register/sources.md (status obsolete); put its row back under "## Sources" (${H}), run studio_data_open with row and scanRoots to sync, then import.`,
    )
  })
})
