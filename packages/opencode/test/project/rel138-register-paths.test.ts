// 1.3.8 row 78.1 (H138-08, spec DATA P-10 section 3, cases P10-1..P10-13 except P10-7, which is the unchanged 1.3.7
// test rel137-g-p1-register-carry.test.ts): the carry rewrites `<group>/x` path spans of sources.md and digests/*.md to
// `x` in flight, keeps every other byte, records origin-only paths in carry.json `originOnly`, and keeps the undo and
// the compensation cleanup working because `files[].sha256` is the hash of the written bytes.
// HOME is a fresh temp folder (os.homedir stubbed); nothing here reaches the real Default Project or memory stores.
// Run: cd packages/opencode && bun test test/project/rel138-register-paths.test.ts
import { afterAll, beforeAll, beforeEach, describe, expect, spyOn, test } from "bun:test"
import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Rehome } from "../../src/project/rehome"
import {
  REGISTER_FILE_READ_MAX_BYTES,
  RegisterPathCheck,
  registerSpans,
  rewriteRegisterBytes,
  rewriteRegisterPaths,
} from "../../src/project/register-paths"
import * as DSRegister from "../../../datum-studio/src/mcp-host/mission/register-delta"
// P10-13 loads DS open.ts at run time: a static import would pull the DS vendor tree into the OC typecheck.
const OPEN_TS = ["..", "..", "..", "datum-studio", "src", "mcp-host", "data", "open.ts"].join("/")
const readCarriedFrom = async (dir: string) =>
  ((await import(OPEN_TS)) as { readCarriedFrom: (projectDir: string) => unknown }).readCarriedFrom(dir)

const M = "2026-11-25_p10-move"
const M0 = "2026-11-20_p10-earlier"
const M9 = "2026-11-21_p10-origin"
const MX = "2026-11-22_p10-nowhere"
const GROUP = "grp"
const REG = path.join("docs", "00_register")
const H = "a".repeat(64)

const sha = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex")
const exists = (target: string) => fs.lstat(target).then(() => true, () => false)

const row = (id: string, p: string, pad = " ") => `|${pad}${id}${pad}|${pad}${p}${pad}| ${H} | 1 | - | ${M} | 2026-11-25 |`
const SOURCES = [
  "# Register",
  `roots: ${GROUP}/docs/${M0}, docs/${M}`,
  "",
  "## Sources",
  "| id | path | sha256 | bytes | digest | mission | date |",
  "|---|---|---|---|---|---|---|",
  row("S1", `docs/${M}/02_research/a.md`),
  row("S2", `${GROUP}/docs/${M0}/x.md`, "   "),
  row("S3", `docs/${M0}/y.md`),
  row("S4", `docs/${M9}/z.md`),
  row("S5", `docs/${MX}/q.md`),
  "",
  "## Results",
  `| ${GROUP}/docs/${M0}/x.md | kept |`,
  "",
].join("\r\n")
const LINE_S4 = 10
const EXPECTED_SOURCES = SOURCES.replace(`roots: ${GROUP}/docs/${M0}`, `roots: docs/${M0}`).replace(
  `|   ${GROUP}/docs/${M0}/x.md`,
  `|   docs/${M0}/x.md`,
)
const DIGEST_S2 = `source: ${GROUP}/docs/${M0}/x.md sha256: ${H}\r\nbody mentions ${GROUP}/docs/${M0}/x.md\r\n`
const DIGEST_S4 = `source: docs/${M9}/z.md sha256: ${H}\nbody\n`

let home = ""
let homeSpy: ReturnType<typeof spyOn> | undefined
beforeAll(async () => {
  home = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), "rh138p10-")))
  homeSpy = spyOn(os, "homedir").mockReturnValue(home)
})
afterAll(async () => {
  homeSpy?.mockRestore()
  await fs.rm(home, { recursive: true, force: true })
})

type Session = { directory: string; projectID: string; busy: boolean }
let case_ = 0
let R = ""
let G = ""
let data = ""
let sessions = new Map<string, Session>()
const approved: { mission: string; group: string }[] = []

const ports = (): Rehome.Ports => ({
  root: R,
  dataDir: data,
  session: async (id) => sessions.get(id),
  projectId: async () => "global",
  moveSession: async (id, directory) => {
    const current = sessions.get(id)
    if (!current) throw new Error("no session")
    sessions.set(id, { ...current, directory })
  },
  terminals: async () => [],
  decision: async () => ({
    status: "answered",
    topic: "project-tidy",
    option: "approve",
    by: "user",
    attested: true,
    group: undefined,
    proposal: approved,
  }),
  finding: async () => {},
})

const call = (over: Partial<Rehome.Input> = {}): Rehome.Input => {
  const input = { missionId: M, from: R, to: G, sessions: ["ses_m"], approvalRef: "D-1", approvalMission: M, ...over }
  approved.push({ mission: input.missionId, group: path.basename(input.to) })
  return input
}

const write = async (file: string, body: string | Buffer) => {
  await fs.mkdir(path.dirname(file), { recursive: true })
  await fs.writeFile(file, body)
}

async function treeHash(dir: string) {
  const lines: string[] = []
  const walk = async (current: string) => {
    for (const entry of (await fs.readdir(current, { withFileTypes: true })).toSorted((a, b) => (a.name < b.name ? -1 : 1))) {
      const full = path.join(current, entry.name)
      const rel = path.relative(dir, full)
      if (entry.isSymbolicLink()) lines.push(`L ${rel} ${await fs.readlink(full)}`)
      else if (entry.isDirectory()) {
        lines.push(`D ${rel}`)
        await walk(full)
      } else lines.push(`F ${rel} ${sha(await fs.readFile(full))}`)
    }
  }
  await walk(dir)
  return sha(lines.join("\n"))
}

const journalOf = async (id: string) =>
  JSON.parse(await fs.readFile(path.join(data, "rehome", `${id}.json`), "utf8")) as Rehome.Journal
const carryOf = async () => JSON.parse(await fs.readFile(path.join(G, REG, "carry.json"), "utf8"))

beforeEach(async () => {
  case_ += 1
  const base = path.join(home, `c${case_}`)
  R = path.join(base, "Documents", "Default Project")
  G = path.join(R, GROUP)
  data = path.join(base, "data")
  await write(path.join(R, "docs", M, "02_research", "a.md"), "a\n")
  await write(path.join(G, "docs", M0, "x.md"), "x\n")
  await write(path.join(G, "docs", M0, "y.md"), "y\n")
  await write(path.join(R, "docs", M9, "z.md"), "z\n")
  await write(
    path.join(G, ".swarm", "group.json"),
    JSON.stringify({ version: 1, name: GROUP, kind: "product", created: 1787000000000 }) + "\n",
  )
  await write(path.join(R, REG, "sources.md"), SOURCES)
  await write(path.join(R, REG, "digests", "S2.md"), DIGEST_S2)
  await write(path.join(R, REG, "digests", "S4.md"), DIGEST_S4)
  await write(path.join(R, REG, "digests", "S1.md"), "digest of S1\n")
  await fs.mkdir(data, { recursive: true })
  sessions = new Map([["ses_m", { directory: R, projectID: "global", busy: false }]])
})

describe("P-10 carry: path spans rewritten in flight (P10-1..P10-6, P10-13)", () => {
  test("p10_carry_rewrites_group_prefix_records_origin_only", async () => {
    const origin = await treeHash(path.join(R, REG))
    const result = await Rehome.make(ports()).run(call())
    if (!("journalId" in result)) throw new Error(JSON.stringify(result))
    expect(result.moved).toEqual({ folder: true, notes: 0, sessions: 1, register: "carried" })
    const copy = path.join(G, REG)
    // P10-1, P10-2, P10-3, P10-4, P10-5: only the roots entry and S2's path cell change; CRLF, padding, Results kept.
    const sources = await fs.readFile(path.join(copy, "sources.md"), "utf8")
    expect(sources).toBe(EXPECTED_SOURCES)
    // P10-6: the digest's first line only.
    expect(await fs.readFile(path.join(copy, "digests", "S2.md"), "utf8")).toBe(
      DIGEST_S2.replace(`source: ${GROUP}/`, "source: "),
    )
    expect(await fs.readFile(path.join(copy, "digests", "S4.md"), "utf8")).toBe(DIGEST_S4)
    expect(await fs.readFile(path.join(copy, "digests", "S1.md"), "utf8")).toBe("digest of S1\n")
    expect(await treeHash(path.join(R, REG))).toBe(origin)

    const record = await carryOf()
    expect(record.version).toBe(1)
    const after = DIGEST_S2.replace(`source: ${GROUP}/`, "source: ")
    expect(record.rewritten).toEqual([
      { path: "digests/S2.md", sha256Before: sha(DIGEST_S2), sha256After: sha(after) },
      { path: "sources.md", sha256Before: sha(SOURCES), sha256After: sha(EXPECTED_SOURCES) },
    ])
    expect(record.originOnly).toEqual([
      { file: "digests/S4.md", line: 1, path: `docs/${M9}/z.md` },
      { file: "sources.md", line: LINE_S4, path: `docs/${M9}/z.md` },
    ])
    expect(record.files).toContainEqual({ path: "sources.md", bytes: Buffer.byteLength(EXPECTED_SOURCES), sha256: sha(EXPECTED_SOURCES) })
    expect(record.files).toContainEqual({ path: "digests/S1.md", bytes: 13, sha256: sha("digest of S1\n") })
    expect((await journalOf(result.journalId)).warnings ?? []).toEqual([])

    // DS reads the rewritten register as the group's own: S2 now resolves in G, S4 stays missing (78.2 is separate).
    const parsed = DSRegister.parseRegister(sources)
    expect(parsed.malformed).toEqual([])
    expect(parsed.roots).toEqual([`docs/${M0}`, `docs/${M}`])
    expect(parsed.sources.map((s) => s.path)).toContain(`docs/${M0}/x.md`)

    // P10-13: the v1 reader ignores the two new fields.
    expect(await readCarriedFrom(G)).toEqual({ from: R, carriedAt: record.carriedAt, journalId: result.journalId })
  })

  test("p10_8_link_on_the_way_is_not_followed", async () => {
    // G/docs/<Mlink> is a link to a real folder holding y.md; R/docs/<Mlink>/y.md exists too, so the answer is K4.
    const LINK = "2026-11-23_p10-link"
    await write(path.join(R, "docs", M9, "y.md"), "y\n")
    await fs.symlink(path.join(R, "docs", M9), path.join(G, "docs", LINK))
    await write(path.join(R, "docs", LINK, "y.md"), "y\n")
    const text = ["## Sources", row("S1", `docs/${LINK}/y.md`), ""].join("\n")
    await write(path.join(R, REG, "sources.md"), text)
    const result = await Rehome.make(ports()).run(call())
    if (!("journalId" in result)) throw new Error(JSON.stringify(result))
    expect(await fs.readFile(path.join(G, REG, "sources.md"), "utf8")).toBe(text)
    const record = await carryOf()
    expect(record.originOnly).toContainEqual({ file: "sources.md", line: 2, path: `docs/${LINK}/y.md` })
    expect(record.rewritten).toEqual([{ path: "digests/S2.md", sha256Before: sha(DIGEST_S2), sha256After: expect.any(String) }])
  })

  test("p10_11_register_above_one_mib_is_copied_unchanged_with_a_warning", async () => {
    const big = Buffer.alloc(REGISTER_FILE_READ_MAX_BYTES + 1, 0x20)
    Buffer.from(`roots: ${GROUP}/docs/${M0}\n`).copy(big)
    await write(path.join(R, REG, "sources.md"), big)
    await fs.rm(path.join(R, REG, "digests"), { recursive: true })
    const result = await Rehome.make(ports()).run(call())
    if (!("journalId" in result)) throw new Error(JSON.stringify(result))
    expect((await fs.readFile(path.join(G, REG, "sources.md"))).equals(big)).toBe(true)
    const record = await carryOf()
    expect(record.rewritten).toBeUndefined()
    expect(record.originOnly).toBeUndefined()
    expect(record.files).toContainEqual({ path: "sources.md", bytes: big.length, sha256: sha(big) })
    expect((await journalOf(result.journalId)).warnings).toContain("register paths: sources.md not rewritten (above 1 MiB)")
  })
})

describe("P-10 undo keeps working on rewritten copies (P10-9, P10-10)", () => {
  test("p10_9_rollback_removes_rewritten_files", async () => {
    const r = await treeHash(R)
    const result = await Rehome.make(ports(), { faultAt: "sessions" }).run(call())
    expect(result).toMatchObject({ refused: "REHOME_ROLLED_BACK", step: "sessions" })
    expect(await exists(path.join(G, REG))).toBe(false)
    expect(await treeHash(R)).toBe(r)
    const names = (await fs.readdir(path.join(data, "rehome"))).filter((n) => /^rh-\d+-[0-9a-f]{8}\.json$/.test(n))
    expect(names.length).toBe(1)
    expect((await journalOf(names[0]!.replace(/\.json$/, ""))).state).toBe("rolled_back")
  })

  test("p10_10_compensation_cleanup_removes_rewritten_copies", async () => {
    const rehome = Rehome.make(ports())
    const moved = await rehome.run(call())
    if (!("journalId" in moved)) throw new Error(JSON.stringify(moved))
    expect((await carryOf()).rewritten?.length).toBe(2)
    const back = await rehome.run(call({ from: G, to: R, compensates: moved.journalId }))
    if (!("journalId" in back)) throw new Error(JSON.stringify(back))
    expect(await exists(path.join(G, REG))).toBe(false)
    expect((await journalOf(back.journalId)).warnings ?? []).toEqual([])
  })
})

describe("P-10 rewriter, pure (rule set P10-K)", () => {
  const ctx = (over: Partial<Parameters<typeof rewriteRegisterPaths>[2]> = {}) => ({
    missionId: M,
    group: GROUP,
    groupPrefix: true,
    inGroup: () => false,
    inOrigin: () => false,
    ...over,
  })

  test("p10_k_no_group_prefix_when_the_group_is_not_the_origins_child", () => {
    const text = `roots: ${GROUP}/docs/${M0}\n`
    expect(rewriteRegisterPaths(text, "sources", ctx({ groupPrefix: false }))).toEqual({ text, changed: 0, originOnly: [] })
  })

  test("p10_k_rewrite_that_would_duplicate_another_row_is_kept", () => {
    const text = ["## Sources", row("S1", `${GROUP}/docs/${M0}/x.md`), row("S2", `docs/${M0}/x.md`), ""].join("\n")
    expect(rewriteRegisterPaths(text, "sources", ctx()).changed).toBe(0)
  })

  test("p10_k_exact_case_group_only_and_k1_paths_never_checked", () => {
    const asked: string[] = []
    const text = ["## Sources", row("S1", `GRP/docs/${M0}/x.md`), row("S2", `docs/${M}/a.md`), row("S3", "docs/00_register/sources.md"), ""].join("\n")
    const out = rewriteRegisterPaths(text, "sources", ctx({ inGroup: (p) => (asked.push(p), false) }))
    expect(out.changed).toBe(0)
    expect(asked).toEqual([`GRP/docs/${M0}/x.md`])
  })

  test("p10_k_invalid_utf8_is_copied_unchanged", async () => {
    const bytes = Buffer.concat([Buffer.from(`roots: ${GROUP}/docs/${M0}\n`), Buffer.from([0xff, 0xfe])])
    const out = await rewriteRegisterBytes(bytes, "sources", ctx(), new RegisterPathCheck(G, R, 10))
    expect(out.bytes).toBe(bytes)
    expect(out.changed).toBe(0)
  })

  test("p10_k_paths_past_the_cap_stay_unchecked", async () => {
    const check = new RegisterPathCheck(G, R, 1)
    await check.add(`docs/${M0}/y.md`)
    await check.add(`docs/${M9}/z.md`)
    expect(check.inGroup(`docs/${M0}/y.md`)).toBe(true)
    expect(check.inOrigin(`docs/${M9}/z.md`)).toBe(false)
    expect([...check.unchecked]).toEqual([`docs/${M9}/z.md`])
  })

  test("p10_k_read_cap_mirrors_datum_studio", () => {
    expect(REGISTER_FILE_READ_MAX_BYTES).toBe(DSRegister.REGISTER_FILE_READ_MAX_BYTES)
  })
})

describe("P10-12 parser parity with DS parseRegister", () => {
  const corpus = [
    SOURCES,
    SOURCES.replaceAll("\r\n", "\n"),
    "",
    "# Sources\n- S1 docs/x/report.md\n",
    "roots: a, b ,  c d , ,e\n## Sources\n",
    "ROOTS:   docs/a,docs/b\n",
    "  roots: docs/a  \nroots: docs/b\n",
    "## Notes\nroots: docs/late\n",
    ["## Sources", row("S1", "docs/a.md"), row("s1", "docs/b.md"), ""].join("\n"),
    ["## Sources", row("S1", "docs/a.md"), row("S2", "docs/a.md"), ""].join("\n"),
    ["## Sources", row("S1", "/abs/a.md"), row("S2", "docs/../a.md"), row("S3", "docs\\a.md"), ""].join("\n"),
    ["## Sources", `| S1 | docs/a.md | ${H} | 1 |`, `| S2 | docs/b.md | nothex | 1 | - | m | d |`, ""].join("\n"),
    ["## Sources", "S1 docs/a.md", "", row("S2", "docs/my file.md"), ""].join("\n"),
    ["## Sources", `S1 | docs/a.md | ${H} | 1 | - | m | d |`, `   ${row("S2", "docs/b.md")}   `, ""].join("\n"),
    ["## Sources", `| S1 | docs/a.md | ${H} | 1 | - | m | d`, `S2 | docs/c.md | ${H} | 1 | - | m | d |`].join("\r\n"),
    ["## Sources", row("S1", "docs/a.md"), "## Results", row("S2", "docs/b.md"), "## sources", row("S3", "docs/c.md")].join("\n"),
    ["roots: grp/x", "## Sources", "| id | path |", "|:--|--:|", row("S1", "grp/docs/a.md", "\t"), ""].join("\n"),
    ["﻿roots: docs/a", "##Sources", row("S1", "docs/a.md")].join("\n"),
    ["roots: docs/a\r", "## Sources\r", row("-S1", "docs/a.md"), row("S2", ""), row("S3", "docs/./a.md")].join("\n"),
    ["roots:", "## Sources", row("S".repeat(41), "docs/a.md"), row("S2", "docs/été.md"), " " + row("S3", "docs/n.md")].join("\n"),
  ]

  test("p10_12_span_set_equals_parseRegister_on_20_texts", () => {
    expect(corpus.length).toBe(20)
    for (const text of corpus) {
      const parsed = DSRegister.parseRegister(text)
      const spans = registerSpans(text, "sources")
      expect(spans.filter((s) => s.kind === "root").map((s) => s.path)).toEqual(parsed.roots)
      expect(spans.filter((s) => s.kind === "source").map((s) => [s.line, s.path])).toEqual(
        parsed.sources.map((s) => [s.line, s.path]),
      )
      for (const span of spans) expect(text.slice(span.start, span.start + span.path.length)).toBe(span.path)
    }
  })
})
