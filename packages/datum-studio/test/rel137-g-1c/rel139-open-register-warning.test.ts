/**
 * Swarm 1.3.9 row 60 (spec DATA B2, names register W3, W4, W5, D1): `studio_data_open` with a sync call warns when
 * sources.md has no `## Sources` heading (W4) or has source-like lines outside it (W5); a valid register gives neither.
 * Both texts are constants plus a count (R-G6). Fixture pattern of `open.test.ts`; OS temp folder only, no port.
 */
import { describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import { openProjectData, REGISTER_LINES_IGNORED_TEXT, REGISTER_NO_SOURCES_SECTION_TEXT, type DataOpenDeps, type DataOpenReply } from "../../src/mcp-host/data/open.ts"
import type { DataMissionLookup, DataMissionState } from "../../src/mcp-host/data/preamble.ts"
import type { DataOpenInput } from "../../src/data-store/types.ts"
import { SOURCES_TABLE_HEADER } from "../../src/mcp-host/mission/register-delta.ts"

const BASE = realpathSync(mkdtempSync(join(tmpdir(), "rel139-open-reg-")))
const M = "2026-11-26_r60"
let n = 0

function fixture() {
  const root = join(BASE, `s${++n}`)
  const proj = join(root, "proj")
  mkdirSync(proj, { recursive: true })
  const lookup: DataMissionLookup = (id) => (id === M ? ({ id, status: "draft", projectDir: proj, rowStatus: () => undefined } satisfies DataMissionState) : null)
  const logs: Array<{ level: string; message: string; context?: Record<string, unknown> }> = []
  const deps: DataOpenDeps = { host: new DataStoreHost(), missions: lookup, release: "1.3.9-test", now: () => 1_764_000_000_000 }
  return {
    logs,
    open: (i: Partial<DataOpenInput> = { create: true }): Promise<DataOpenReply> =>
      openProjectData({ mission: M, ...i } as DataOpenInput, deps, { fileRoot: root, correlationId: "cid", log: (level, _s, message, context) => logs.push({ level, message, context }) }),
    reg: (body: string) => {
      mkdirSync(join(proj, "docs/00_register"), { recursive: true })
      writeFileSync(join(proj, "docs/00_register/sources.md"), body)
    },
  }
}

const H = "c".repeat(64)
const ROW = (id: string, p: string) => `| ${id} | ${p} | ${H} | 10 | - | ${M} | 2026-11-26 |`
const VALID = ["# Source register", "roots: sources", "", "Satu baris per berkas.", "", "## Sources", "", SOURCES_TABLE_HEADER, "|---|---|---|---|---|---|---|", ROW("SRC-001", "sources/a.csv"), ROW("SRC-002", "sources/b.csv"), "", "## Results", "", "| id | path |", "|---|---|", "| RES-1 | out/x.csv |", ""].join("\n")
const LIST = ["# Sources", "", "- SRC-001 docs/a.csv", "- SRC-002 docs/b.csv", ""].join("\n")
const W4 = 'sources.md tidak punya judul "## Sources" (tepat begitu), jadi tidak ada sumber yang dibaca; tulis tiap sumber sebagai baris tabel di bawah judul itu: | id | path | sha256 | bytes | digest | mission | date |'

describe("1.3.9 row 60 DATA B2: open warns about the register", () => {
  test("W4 and W5 texts equal the spec (W4 interpolates D1)", () => {
    expect(REGISTER_NO_SOURCES_SECTION_TEXT).toBe(W4)
    expect(REGISTER_LINES_IGNORED_TEXT(2)).toBe(', 2 baris sources.md di luar "## Sources" diabaikan')
  })

  test("A2.1 list register: count text then `; ` and W4 with the D1 header", async () => {
    const f = fixture()
    f.reg(LIST)
    const r = await f.open()
    expect(r.sentence).toContain(`daftar sumber: 0 baru, 0 diperbarui, 0 tidak lagi terdaftar; ${W4}`)
    expect(r.sentence).toContain(SOURCES_TABLE_HEADER)
    expect(r.sentence).not.toContain("diabaikan")
    const info = f.logs.find((l) => l.message === "project database opened")
    expect(info?.context?.sources).toEqual({ added: 0, updated: 0, retired: 0, malformed: 0, sourcesSection: false, ignored: 2 })
  })

  test("W4 also for an empty register file", async () => {
    const f = fixture()
    f.reg("")
    expect((await f.open()).sentence).toContain(`0 tidak lagi terdaftar; ${W4}`)
  })

  test("A2.2 valid section plus two list lines under `## Catatan`: W5 with the count", async () => {
    const f = fixture()
    f.reg(`${VALID}\n## Catatan\n\n- SRC-009 docs/z.csv\n- SRC-010 docs/y.csv\n`)
    const r = await f.open()
    expect(r.sentence).toContain('daftar sumber: 2 baru, 0 diperbarui, 0 tidak lagi terdaftar, 2 baris sources.md di luar "## Sources" diabaikan')
    expect(r.sentence).not.toContain("tidak punya judul")
  })

  test("W5 comes after the malformed part", async () => {
    const f = fixture()
    f.reg(VALID.replace("## Results", "| bad | row |\n\n## Results").concat("\n## Catatan\n- SRC-009 docs/z.csv\n"))
    expect((await f.open()).sentence).toContain('1 baris sources.md tidak terbaca, 1 baris sources.md di luar "## Sources" diabaikan')
  })

  test("A2.3 valid register: no warning", async () => {
    const f = fixture()
    f.reg(VALID)
    const r = await f.open()
    expect(r.sentence).toContain("daftar sumber: 2 baru, 0 diperbarui, 0 tidak lagi terdaftar")
    expect(r.sentence).not.toContain("diabaikan")
    expect(r.sentence).not.toContain("tidak punya judul")
  })

  test("A2.4 good register replaced by a wrong-format file: sources retired and W4 shown", async () => {
    const f = fixture()
    f.reg(VALID)
    await f.open()
    f.reg(LIST)
    const r = await f.open()
    expect(r.sentence).toContain(`daftar sumber: 0 baru, 0 diperbarui, 2 tidak lagi terdaftar; ${W4}`)
  })

  test("read-only open (no create, no scanRoots) stays silent about the register", async () => {
    const f = fixture()
    f.reg(LIST)
    await f.open()
    const r = await f.open({})
    expect(r.sentence).not.toContain("daftar sumber")
    expect(r.sentence).not.toContain("tidak punya judul")
  })
})
