/**
 * Swarm 1.3.8 row 78.2 (H138-08, spec DATA 3.5 and 3.6 P10-14 / P10-15, owner item O-DATA-1 approved in U28 q10).
 *
 * A register carried into a group project by a rehome keeps the paths that resolve only in the original project as
 * written (rule K4) and lists them in `docs/00_register/carry.json` `originOnly` (row 78.1, OC rehome.ts). The register
 * reply moves those entries out of `missing` into `inOrigin`, judged at read time: once the file is in the group, the
 * entry is neither. DS reads carry.json as JSON only (no OC import). The carry itself is OC code; here its result (the
 * rewritten sources.md and the carry record) is written by hand as the fixture.
 *
 * bun only (the P10-15 case imports the host layer, which imports the vendored MCP kit). Fixtures in the OS temp folder.
 */
import { afterAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { computeRegister, REGISTER_REL_PATH } from "../src/mcp-host/mission/register-delta.ts"
import { DataStoreHost } from "../src/data-store/data-host.ts"
import { openProjectData } from "../src/mcp-host/data/open.ts"
import type { DataMissionLookup } from "../src/mcp-host/data/preamble.ts"
import type { DataOpenInput } from "../src/data-store/types.ts"

const BASE = realpathSync(mkdtempSync(join(tmpdir(), "rel138-in-origin-")))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))

const sha = (s: string) => createHash("sha256").update(s).digest("hex")
const CARRY = "docs/00_register/carry.json"
const M = "2026-11-25_m"
let n = 0

const register = (rows: string[], roots = "docs/M") =>
  ["# Source register", `roots: ${roots}`, "", "## Sources", "| id | path | sha256 | bytes | digest | mission | date |", "|---|---|---|---|---|---|---|", ...rows, ""].join("\n")
const row = (id: string, p: string, h: string) => `| ${id} | ${p} | ${h} | 1 | digests/${id}.md | ${M} | 2026-11-25 |`

/** G = <root>/grp, the group project (the file root is <root>). */
function group(): { root: string; g: string; w: (rel: string, body: string) => void } {
  const root = join(BASE, `r${++n}`)
  const g = join(root, "grp")
  mkdirSync(g, { recursive: true })
  const w = (rel: string, body: string) => {
    mkdirSync(join(g, rel, ".."), { recursive: true })
    writeFileSync(join(g, rel), body)
  }
  return { root, g, w }
}

const carry = (originOnly: unknown, extra: Record<string, unknown> = {}) =>
  JSON.stringify({ version: 1, from: "/r", carriedAt: "2026-11-25T00:00:00.000Z", journalId: "rh-1764000000000-0a1b2c3d", files: [], originOnly, ...extra })

/** The P10-4 / P10-5 set-up: z exists only in R (K4, recorded), q nowhere (K5), y in G. */
function p10Group() {
  const fx = group()
  fx.w("docs/M/y.md", "y")
  fx.w(
    REGISTER_REL_PATH,
    register([row("SRC-1", "docs/M/y.md", sha("y")), row("SRC-2", "docs/M9/z.md", sha("z")), row("SRC-3", "docs/MX/q.md", sha("q"))]),
  )
  return fx
}

async function reply(fx: { root: string; g: string }, limits?: { registerMaxBytes: number }) {
  const r = await computeRegister({ projectDir: fx.g, fileRoot: fx.root, ...(limits ? { limits } : {}) })
  expect(r.registerReason).toBeUndefined()
  return r.register!
}

describe("row 78.2 inOrigin in the register reply", () => {
  test("P10-14: an originOnly path absent in G leaves missing for inOrigin; once it is in G it is neither", async () => {
    const fx = p10Group()
    fx.w(CARRY, carry([{ file: "sources.md", line: 7, path: "docs/M9/z.md" }]))
    const r1 = await reply(fx)
    expect(r1.missing).toEqual([{ id: "SRC-3", path: "docs/MX/q.md" }])
    expect(r1.inOrigin).toEqual([{ id: "SRC-2", path: "docs/M9/z.md" }])
    expect(r1.unchanged).toBe(1)

    fx.w("docs/M9/z.md", "z")
    const r2 = await reply(fx)
    expect(r2.missing).toEqual([{ id: "SRC-3", path: "docs/MX/q.md" }])
    expect(r2.inOrigin).toBeUndefined()
    expect(r2.unchanged).toBe(2)
  })

  test("P10-5 and 1.3.7 behaviour: no carry.json, or nothing missing, gives no inOrigin field", async () => {
    const fx = p10Group()
    const r = await reply(fx)
    expect(r.missing.map((m) => m.id)).toEqual(["SRC-2", "SRC-3"])
    expect("inOrigin" in r).toBe(false)

    const full = group()
    full.w("docs/M/y.md", "y")
    full.w(REGISTER_REL_PATH, register([row("SRC-1", "docs/M/y.md", sha("y"))]))
    full.w(CARRY, carry([{ file: "sources.md", line: 7, path: "docs/M/y.md" }]))
    const r2 = await reply(full)
    expect(r2.missing).toEqual([])
    expect("inOrigin" in r2).toBe(false)
  })

  test("a carry record that is not a plain version 1 record is ignored (reply as in 1.3.7)", async () => {
    const bad: Array<[string, (fx: ReturnType<typeof group>) => void]> = [
      ["not JSON", (fx) => fx.w(CARRY, "{ version: 1")],
      ["version 2", (fx) => fx.w(CARRY, carry([{ file: "sources.md", line: 7, path: "docs/M9/z.md" }], { version: 2 }))],
      ["array", (fx) => fx.w(CARRY, "[]")],
      ["originOnly not a list", (fx) => fx.w(CARRY, carry({ path: "docs/M9/z.md" }))],
      ["entry path not plain", (fx) => fx.w(CARRY, carry([{ file: "sources.md", line: 7, path: "docs/M9/../M9/z.md" }, { path: "/docs/M9/z.md" }, "docs/M9/z.md", null]))],
      [
        "carry.json is a link",
        (fx) => {
          const real = join(fx.root, "elsewhere.json")
          writeFileSync(real, carry([{ file: "sources.md", line: 7, path: "docs/M9/z.md" }]))
          symlinkSync(real, join(fx.g, CARRY))
        },
      ],
      ["carry.json is a folder", (fx) => mkdirSync(join(fx.g, CARRY), { recursive: true })],
    ]
    for (const [name, make] of bad) {
      const fx = p10Group()
      make(fx)
      const r = await reply(fx)
      expect([name, r.missing.map((m) => m.id)]).toEqual([name, ["SRC-2", "SRC-3"]])
      expect([name, "inOrigin" in r]).toEqual([name, false])
    }
  })

  test("carry.json above the register's own read cap is not read", async () => {
    const fx = p10Group()
    const body = carry([{ file: "sources.md", line: 7, path: "docs/M9/z.md" }])
    fx.w(CARRY, body)
    const cap = Buffer.byteLength(register([row("SRC-1", "docs/M/y.md", sha("y")), row("SRC-2", "docs/M9/z.md", sha("z")), row("SRC-3", "docs/MX/q.md", sha("q"))]))
    expect(Buffer.byteLength(body)).toBeLessThan(cap)
    expect((await reply(fx, { registerMaxBytes: cap })).inOrigin).toEqual([{ id: "SRC-2", path: "docs/M9/z.md" }])
    fx.w(CARRY, body + " ".repeat(cap))
    const r = await reply(fx, { registerMaxBytes: cap })
    expect("inOrigin" in r).toBe(false)
    expect(r.missing.map((m) => m.id)).toEqual(["SRC-2", "SRC-3"])
  })

  test("an originOnly path that is a link or a folder in G stays in notFile, never in inOrigin", async () => {
    const fx = p10Group()
    fx.w(CARRY, carry([{ file: "sources.md", line: 7, path: "docs/M9/z.md" }, { file: "sources.md", line: 8, path: "docs/MX/q.md" }]))
    writeFileSync(join(fx.root, "z-real.md"), "z")
    mkdirSync(join(fx.g, "docs/M9"), { recursive: true })
    symlinkSync(join(fx.root, "z-real.md"), join(fx.g, "docs/M9/z.md"))
    mkdirSync(join(fx.g, "docs/MX/q.md"), { recursive: true })
    const r = await reply(fx)
    expect(r.notFile).toEqual([
      { path: "docs/M9/z.md", kind: "link" },
      { path: "docs/MX/q.md", kind: "directory" },
    ])
    expect(r.missing).toEqual([])
    expect("inOrigin" in r).toBe(false)
  })
})

describe("row 78.2 P10-15: the project database follows the rewritten register", () => {
  test("after the carry rewrote grp/docs/M0/x.md to docs/M0/x.md, studio_data_open updates meta_source.path once", async () => {
    const fx = group()
    const host = new DataStoreHost()
    const lookup: DataMissionLookup = (id) => (id === M ? { id, status: "draft", projectDir: fx.g, rowStatus: () => undefined } : null)
    const open = () =>
      openProjectData({ mission: M, create: true } as DataOpenInput, { host, missions: lookup, release: "1.3.8-test", now: () => 1_764_000_000_000 }, { fileRoot: fx.root, correlationId: "cid-782" })
    const q = <R,>(sql: string) => host.readMission(M, { projectDirOf: () => fx.g, fileRoot: fx.root }, (db) => db.all(sql, [])) as R[]

    // Before the move: the database (copied by the carry) knows the origin's text.
    const h = sha("x")
    fx.w(REGISTER_REL_PATH, register([row("SRC-1", "grp/docs/M0/x.md", h), row("SRC-2", "docs/M9/z.md", sha("z"))], "grp/docs/M0, docs/M"))
    await open()
    expect(q<{ id: string; path: string }>(`SELECT id, path FROM meta_source ORDER BY id`)).toEqual([
      { id: "SRC-1", path: "grp/docs/M0/x.md" },
      { id: "SRC-2", path: "docs/M9/z.md" },
    ])

    // The carry's result in G: the K2 row rewritten (same line), the K4 row kept and recorded in carry.json.
    fx.w(REGISTER_REL_PATH, register([row("SRC-1", "docs/M0/x.md", h), row("SRC-2", "docs/M9/z.md", sha("z"))], "docs/M0, docs/M"))
    fx.w(CARRY, carry([{ file: "sources.md", line: 7, path: "docs/M9/z.md" }], { rewritten: [{ path: "sources.md", sha256Before: "a".repeat(64), sha256After: "b".repeat(64) }] }))
    fx.w("docs/M0/x.md", "x")
    const r = await open()
    expect(r.sentence).toContain("0 baru, 1 diperbarui, 0 tidak lagi terdaftar")
    expect(r.carriedFrom?.journalId).toBe("rh-1764000000000-0a1b2c3d")
    expect(q<{ id: string; path: string; status: string }>(`SELECT id, path, status FROM meta_source ORDER BY id`)).toEqual([
      { id: "SRC-1", path: "docs/M0/x.md", status: "active" },
      { id: "SRC-2", path: "docs/M9/z.md", status: "active" },
    ])
    const reg = await reply(fx)
    expect(reg.unchanged).toBe(1)
    expect(reg.missing).toEqual([])
    expect(reg.inOrigin).toEqual([{ id: "SRC-2", path: "docs/M9/z.md" }])
  })
})
