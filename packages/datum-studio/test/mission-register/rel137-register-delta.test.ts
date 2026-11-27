// Swarm 1.3.7 row 53 (spec A 6.1 and 6.3, reconciliation RC-14, security review R-14).
//
// The source register `docs/00_register/sources.md` of a project and its delta against the files on disk:
// - registerDelta (pure): changed, missing, new, unchanged (a count: unchanged digests are reused, not listed),
//   malformed line numbers; never throws on bad lines.
// - computeRegister (async, read-only): M1 on project_dir (R-14 a), regular files only opened O_NOFOLLOW with links,
//   FIFOs and devices listed as notFile and never read (R-14 b), a time budget, a byte cap and a file cap that give
//   `truncated: true`, the register file itself capped at 1 MiB (R-14 c).
// The five R-14 negatives carry the names of reconciliation section 3 (reg_*). No store, no port, no render engine.
import { afterAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { closeSync, constants, mkdirSync, mkdtempSync, openSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { spawnSync } from "node:child_process"
import {
  computeRegister,
  parseRegister,
  registerDelta,
  REGISTER_FILE_READ_MAX_BYTES,
  REGISTER_MAX_BYTES,
  REGISTER_MAX_FILES,
  REGISTER_REL_PATH,
  REGISTER_TIME_BUDGET_MS,
} from "../../src/mcp-host/mission/register-delta.ts"

const BASE = mkdtempSync(join(tmpdir(), "rel137-register-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))

const sha = (s: string | Buffer) => createHash("sha256").update(s).digest("hex")
const ZERO = "0".repeat(64)

function registerText(rows: string[], roots = "sources"): string {
  return [
    "# Source register",
    `roots: ${roots}`,
    "",
    "## Sources",
    "| id | path | sha256 | bytes | digest | mission | date |",
    "|---|---|---|---|---|---|---|",
    ...rows,
    "",
    "## Results",
    "| id | kind | path | sha256 | mission | row | status |",
    "|---|---|---|---|---|---|---|",
    "| RES-1 | research | docs/m/02_research/01.md | " + ZERO + " | 2026-11-23_m | 3 | current |",
    "",
  ].join("\n")
}
const srcRow = (id: string, path: string, hex: string) => `| ${id} | ${path} | ${hex} | 10 | docs/00_register/digests/${id}.md | 2026-11-23_m | 2026-11-23 |`

let n = 0
/** A fresh session folder with a project folder inside it and the register written. */
function project(rows: string[], files: Record<string, string>, roots = "sources"): { root: string; dir: string } {
  const root = join(BASE, `session-${++n}`)
  const dir = join(root, "proj")
  mkdirSync(join(dir, "docs", "00_register"), { recursive: true })
  for (const [rel, body] of Object.entries(files)) {
    mkdirSync(join(dir, rel, ".."), { recursive: true })
    writeFileSync(join(dir, rel), body)
  }
  writeFileSync(join(dir, REGISTER_REL_PATH), registerText(rows, roots))
  return { root, dir }
}

describe("constants (RC-14)", () => {
  test("values are the reconciled ones, not SA 6.3's", () => {
    expect(REGISTER_MAX_FILES).toBe(2000)
    expect(REGISTER_MAX_BYTES).toBe(67_108_864)
    expect(REGISTER_TIME_BUDGET_MS).toBe(10_000)
    expect(REGISTER_FILE_READ_MAX_BYTES).toBe(1_048_576)
    expect(REGISTER_REL_PATH).toBe("docs/00_register/sources.md")
  })
})

describe("parseRegister and registerDelta (pure)", () => {
  test("parses the 6.1 format: roots, Sources rows, Results ignored", () => {
    const p = parseRegister(registerText([srcRow("SRC-001", "sources/a.md", sha("a"))], "sources, refs/std"))
    expect(p.roots).toEqual(["sources", "refs/std"])
    expect(p.sources).toEqual([{ id: "SRC-001", path: "sources/a.md", sha256: sha("a"), line: 7 }])
    expect(p.malformed).toEqual([])
  })

  test("one changed, one new, one unchanged, one missing", () => {
    const text = registerText([
      srcRow("SRC-001", "sources/a.md", sha("a")),
      srcRow("SRC-002", "sources/b.md", sha("b-old")),
      srcRow("SRC-003", "sources/gone.md", sha("gone")),
    ])
    const d = registerDelta(text, [
      { path: "sources/a.md", sha256: sha("a") },
      { path: "sources/b.md", sha256: sha("b-new") },
      { path: "sources/c.md", sha256: sha("c") },
    ])
    expect(d.changed).toEqual([{ id: "SRC-002", path: "sources/b.md", old: sha("b-old"), new: sha("b-new") }])
    expect(d.missing).toEqual([{ id: "SRC-003", path: "sources/gone.md" }])
    expect(d.new).toEqual([{ path: "sources/c.md", sha256: sha("c") }])
    expect(d.unchanged).toBe(1)
    expect(d.malformed).toEqual([])
  })

  test("unchanged sha digests are skipped: counted, never listed (three sources, one changed -> one to redo)", () => {
    const text = registerText([srcRow("SRC-1", "sources/1.md", sha("1")), srcRow("SRC-2", "sources/2.md", sha("2")), srcRow("SRC-3", "sources/3.md", sha("3"))])
    const d = registerDelta(text, [
      { path: "sources/1.md", sha256: sha("1") },
      { path: "sources/2.md", sha256: sha("2*") },
      { path: "sources/3.md", sha256: sha("3") },
    ])
    expect(d.unchanged).toBe(2)
    expect(d.changed.map((c) => c.id)).toEqual(["SRC-2"])
    expect(JSON.stringify(d)).not.toContain("SRC-1")
    expect(JSON.stringify(d)).not.toContain("SRC-3")
  })

  test("malformed lines are listed by number, not thrown", () => {
    const text = registerText([
      srcRow("SRC-1", "sources/a.md", sha("a")),
      "| SRC-2 | sources/b.md | NOT-HEX | 1 | x | m | d |",
      "| SRC-3 | only three | cells |",
      srcRow("bad id!", "sources/c.md", sha("c")),
      srcRow("SRC-1", "sources/dup.md", sha("dup")),
      srcRow("SRC-5", "../escape.md", sha("e")),
      srcRow("SRC-6", "/abs/path.md", sha("e")),
      srcRow("SRC-7", "sources\\win.md", sha("e")),
      "garbage line inside the table",
    ])
    let d: ReturnType<typeof registerDelta> | undefined
    expect(() => (d = registerDelta(text, [{ path: "sources/a.md", sha256: sha("a") }]))).not.toThrow()
    expect(d!.malformed).toEqual([8, 9, 10, 11, 12, 13, 14, 15])
    expect(d!.unchanged).toBe(1)
  })

  test("non-string or empty input does not throw", () => {
    expect(() => registerDelta(undefined as unknown as string, [])).not.toThrow()
    expect(registerDelta("", []).unchanged).toBe(0)
  })
})

describe("computeRegister (read-only, bounded)", () => {
  test("happy path: changed, new, unchanged, missing from disk", async () => {
    const { root, dir } = project(
      [srcRow("SRC-001", "sources/a.md", sha("a")), srcRow("SRC-002", "sources/b.md", sha("b-old")), srcRow("SRC-003", "sources/gone.md", sha("x"))],
      { "sources/a.md": "a", "sources/b.md": "b-new", "sources/c.md": "c" },
    )
    const r = await computeRegister({ projectDir: dir, fileRoot: root })
    expect(r.register).not.toBeNull()
    const reg = r.register!
    expect(reg.path).toBe(REGISTER_REL_PATH)
    expect(reg.changed).toEqual([{ id: "SRC-002", path: "sources/b.md", old: sha("b-old"), new: sha("b-new") }])
    expect(reg.missing).toEqual([{ id: "SRC-003", path: "sources/gone.md" }])
    expect(reg.new).toEqual([{ path: "sources/c.md", sha256: sha("c") }])
    expect(reg.unchanged).toBe(1)
    expect(reg.notFile).toEqual([])
    expect(reg.outside).toEqual([])
    expect(reg.truncated).toBeUndefined()
  })

  test("absent register: null with registerReason", async () => {
    const root = join(BASE, `session-${++n}`)
    const dir = join(root, "proj")
    mkdirSync(dir, { recursive: true })
    const r = await computeRegister({ projectDir: dir, fileRoot: root })
    expect(r).toEqual({ register: null, registerReason: "register-absent" })
  })

  test("a listed path with .. is outside and not hashed", async () => {
    const { root, dir } = project([srcRow("SRC-1", "sources/../../secret.md", sha("s"))], { "sources/a.md": "a" })
    writeFileSync(join(root, "secret.md"), "s")
    const r = await computeRegister({ projectDir: dir, fileRoot: root })
    // `..` is a malformed register path; it is never resolved, never read, and never reported as changed or missing
    expect(r.register!.malformed).toEqual([7])
    expect(r.register!.changed).toEqual([])
    expect(r.register!.missing).toEqual([])
  })

  test("a root that is not a plain project-relative folder is outside and not walked", async () => {
    const { root, dir } = project([], { "sources/a.md": "a" }, "sources, ../.., /etc")
    const r = await computeRegister({ projectDir: dir, fileRoot: root })
    expect(r.register!.outside.map((o) => o.path)).toEqual(["../..", "/etc"])
    expect(r.register!.new).toEqual([{ path: "sources/a.md", sha256: sha("a") }])
  })

  test("reg_project_dir_outside_fileRoot_no_hash", async () => {
    const { dir } = project([srcRow("SRC-1", "sources/a.md", sha("a"))], { "sources/a.md": "a" })
    const otherRoot = join(BASE, `other-session-${++n}`)
    mkdirSync(otherRoot, { recursive: true })
    const r = await computeRegister({ projectDir: dir, fileRoot: otherRoot })
    expect(r).toEqual({ register: null, registerReason: "project-outside-root" })
  })

  test("reg_fifo_listed_not_read", async () => {
    const { root, dir } = project([srcRow("SRC-1", "sources/pipe", sha("p"))], { "sources/a.md": "a" })
    const mk = spawnSync("mkfifo", [join(dir, "sources", "pipe")])
    expect(mk.status).toBe(0)
    // a FIFO with no writer blocks a plain open forever; the budget below fails the test instead of hanging the run
    const r = await Promise.race([
      computeRegister({ projectDir: dir, fileRoot: root }),
      new Promise<"hung">((res) => setTimeout(() => res("hung"), 3000)),
    ])
    if (r === "hung") {
      // release a reader stuck in open() so the run can end, then fail
      try {
        closeSync(openSync(join(dir, "sources", "pipe"), constants.O_WRONLY | constants.O_NONBLOCK))
      } catch {}
    }
    expect(r).not.toBe("hung")
    const reg = (r as Awaited<ReturnType<typeof computeRegister>>).register!
    expect(reg.notFile).toContainEqual({ path: "sources/pipe", kind: "fifo" })
    expect(reg.missing).toEqual([])
    expect(reg.changed).toEqual([])
    expect(reg.new).toEqual([{ path: "sources/a.md", sha256: sha("a") }])
  }, 10_000)

  test("reg_symlink_listed_not_followed", async () => {
    const { root, dir } = project([srcRow("SRC-1", "sources/link.md", sha("secret"))], { "sources/a.md": "a" })
    writeFileSync(join(root, "secret.md"), "secret")
    symlinkSync(join(root, "secret.md"), join(dir, "sources", "link.md"))
    // a link to a folder outside the project, inside a root: listed, not walked
    mkdirSync(join(root, "outside-dir"))
    writeFileSync(join(root, "outside-dir", "x.md"), "x")
    symlinkSync(join(root, "outside-dir"), join(dir, "sources", "dirlink"))
    const r = await computeRegister({ projectDir: dir, fileRoot: root })
    const reg = r.register!
    expect(reg.notFile).toContainEqual({ path: "sources/link.md", kind: "link" })
    expect(reg.notFile).toContainEqual({ path: "sources/dirlink", kind: "link" })
    // the link target's hash equals the registered sha: following it would have counted it unchanged
    expect(reg.unchanged).toBe(0)
    expect(reg.changed).toEqual([])
    expect(reg.missing).toEqual([])
    expect(JSON.stringify(reg)).not.toContain("x.md")
  })

  test("a link in a parent folder of a listed path is not followed", async () => {
    const { root, dir } = project([srcRow("SRC-1", "linked/secret.md", sha("secret"))], {}, "sources")
    mkdirSync(join(root, "elsewhere"))
    writeFileSync(join(root, "elsewhere", "secret.md"), "secret")
    symlinkSync(join(root, "elsewhere"), join(dir, "linked"))
    const reg = (await computeRegister({ projectDir: dir, fileRoot: root })).register!
    expect(reg.notFile).toContainEqual({ path: "linked/secret.md", kind: "link" })
    expect(reg.unchanged).toBe(0)
  })

  test("reg_time_budget_truncates", async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 5; i++) files[`sources/f${i}.md`] = `body ${i}`
    const { root, dir } = project([], files)
    let t = 0
    // every clock read moves 4 s: the 10 s budget runs out after a couple of files
    const r = await computeRegister({ projectDir: dir, fileRoot: root, now: () => (t += 4000) })
    const reg = r.register!
    expect(reg.truncated).toBe(true)
    expect(reg.new.length).toBeLessThan(5)
  })

  test("over the byte cap gives truncated", async () => {
    const { root, dir } = project([], { "sources/a.md": "a".repeat(600), "sources/b.md": "b".repeat(600) })
    const reg = (await computeRegister({ projectDir: dir, fileRoot: root, limits: { maxBytes: 1000 } })).register!
    expect(reg.truncated).toBe(true)
    expect(reg.new.length).toBe(1)
  })

  test("over the file cap gives truncated", async () => {
    const files: Record<string, string> = {}
    for (let i = 0; i < 6; i++) files[`sources/f${i}.md`] = `${i}`
    const { root, dir } = project([], files)
    const reg = (await computeRegister({ projectDir: dir, fileRoot: root, limits: { maxFiles: 3 } })).register!
    expect(reg.truncated).toBe(true)
    expect(reg.new.length).toBe(3)
  })

  test("a listed source not reached before truncation is not reported missing", async () => {
    const { root, dir } = project([srcRow("SRC-1", "sources/a.md", sha("a")), srcRow("SRC-2", "sources/b.md", sha("b"))], { "sources/a.md": "a", "sources/b.md": "b" })
    const reg = (await computeRegister({ projectDir: dir, fileRoot: root, limits: { maxFiles: 1 } })).register!
    expect(reg.truncated).toBe(true)
    expect(reg.missing).toEqual([])
  })

  test("reg_register_over_1MiB_refused", async () => {
    const { root, dir } = project([], { "sources/a.md": "a" })
    writeFileSync(join(dir, REGISTER_REL_PATH), registerText([]) + "x".repeat(REGISTER_FILE_READ_MAX_BYTES))
    const r = await computeRegister({ projectDir: dir, fileRoot: root })
    expect(r).toEqual({ register: null, registerReason: "register-too-large" })
  })

  test("the register file itself as a link is refused, not followed", async () => {
    const { root, dir } = project([], {})
    const real = join(root, "real-sources.md")
    writeFileSync(real, registerText([srcRow("SRC-1", "sources/a.md", sha("a"))]))
    rmSync(join(dir, REGISTER_REL_PATH))
    symlinkSync(real, join(dir, REGISTER_REL_PATH))
    const r = await computeRegister({ projectDir: dir, fileRoot: root })
    expect(r).toEqual({ register: null, registerReason: "register-not-file" })
  })
})
