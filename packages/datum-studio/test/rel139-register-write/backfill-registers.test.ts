// Swarm 1.3.9 row 59 (spec DATA B5 with reconciliation section 1 and C-06; acceptance A5.8-A5.13, A5.15): the
// accepted backfill yes registers its own candidate sources in docs/00_register/sources.md, after the person
// pre-check and after the record write; a refused or repeated answer scans nothing and writes nothing. Also the IO
// wrapper appendRegisterSources (re-lstat before rename, link in path) and the SRC id length edge (row 127 residual).
// OS temp folder only; no port, no store.
import { afterAll, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { scanBackfill } from "../../src/data-store/backfill-scan.ts"
import { isDataToolError } from "../../src/data-store/codes.ts"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import { appendRegisterSources, planRegisterAppend } from "../../src/data-store/register-write.ts"
import { parseRegister } from "../../src/data-store/register-parse.ts"
import { backfillAnswer, backfillAnswerResult, backfillRegisterCandidates, type BackfillAnswerInput } from "../../src/mcp-host/data/backfill-tool.ts"
import { dataHostExtension } from "../../src/mcp-host/data/extension.ts"
import { openProjectData, type DataOpenDeps } from "../../src/mcp-host/data/open.ts"
import type { DataMissionLookup, DataMissionState } from "../../src/mcp-host/data/preamble.ts"
import type { HostToolExtension, HostToolSession } from "../../src/mcp-host/tool-table.ts"
import type { DataOpenInput } from "../../src/data-store/types.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel139-r59-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
const HOME = path.join(BASE, "home")
mkdirSync(HOME)
const MID = "2026-11-26_backfill_r59"
const REG = "docs/00_register/sources.md"
const now = () => Date.parse("2026-11-26T02:14:09.123Z")
const sha = (n: number) => n.toString(16).padStart(64, "0")

let seq = 0
function project() {
  const root = path.join(BASE, `p${++seq}`)
  const dir = path.join(root, "proj")
  mkdirSync(path.join(dir, "data"), { recursive: true })
  writeFileSync(path.join(dir, "data", "a.csv"), "a,b\n1,2\n3,4\n")
  writeFileSync(path.join(dir, "data", "b.csv"), "x,y\n5,6\n")
  writeFileSync(path.join(dir, "data", "secret_keys.csv"), "k,v\nkey,value\n")
  return { root, dir }
}
const attested = (fileRoot: string): HostToolSession => ({ sessionId: "s-1", agentId: "swarm", fileRoot, attested: true }) as HostToolSession
const unproven = (fileRoot: string): HostToolSession => ({ sessionId: "s-1", agentId: "swarm", fileRoot }) as HostToolSession

function lookupOf(dir: string, status = "draft", rows: Record<string, string> = {}): DataMissionLookup {
  return (id) => (id === MID ? (Object.freeze({ id, status, projectDir: dir, rowStatus: (r: string) => rows[r] }) satisfies DataMissionState) : null)
}
function spyScan() {
  const spy: { calls: number; scan: typeof scanBackfill } = { calls: 0, scan: (dir, o) => (spy.calls++, scanBackfill(dir, o)) }
  return spy
}
const YES: BackfillAnswerInput = { action: "answer", answer: "yes", mission: MID }
const regText = (dir: string) => readFileSync(path.join(dir, REG), "utf8")

async function answerWithRegister(input: BackfillAnswerInput, session: HostToolSession, missions: DataMissionLookup, spy = spyScan()) {
  const deps = { missions, now, homeDir: HOME, scan: spy.scan }
  const registerCandidates = await backfillRegisterCandidates(input, session, deps)
  return { out: backfillAnswer(input, session, { ...deps, ...(registerCandidates ? { registerCandidates } : {}) }), registerCandidates, spy }
}

function refusal(fn: () => unknown): { code?: string; reason?: unknown } {
  try {
    fn()
  } catch (e) {
    if (isDataToolError(e)) return { code: e.code, reason: e.details?.reason }
    throw e
  }
  return {}
}

describe("row 59 A5.8 integration: a yes registers the candidates, then open with scanRoots sees them", () => {
  test("two CSV files registered, the secret-named one counted only; open reports `daftar sumber: 2 baru`", async () => {
    const { root, dir } = project()
    const { out, spy } = await answerWithRegister(YES, attested(dir), lookupOf(dir))
    expect(spy.calls).toBe(1)
    expect(out).toMatchObject({ answer: "yes", repeat: false, registered: 2, idRange: { first: "SRC-001", last: "SRC-002" } })
    expect(out.skipped).toEqual({ tooLarge: 0, alreadyListed: 0, unsafePath: 0, registerFull: 0, secretName: 1 })
    expect(out.registerReason).toBeUndefined()
    expect(out.scanTruncated).toBeUndefined()
    const text = regText(dir)
    expect(text).not.toContain("secret_keys")
    const parsed = parseRegister(text)
    expect(parsed.sources.map((s) => s.path).sort()).toEqual(["data/a.csv", "data/b.csv"])
    expect(parsed.malformed).toEqual([])
    expect(text).toContain(`| - | ${MID} | 2026-11-26 |`)

    const deps: DataOpenDeps = { host: new DataStoreHost(), missions: lookupOf(dir, "running", { R1: "running" }), release: "1.3.9-test", now }
    const r = await openProjectData({ mission: MID, create: true, row: "R1", scanRoots: ["data"] } as DataOpenInput, deps, { fileRoot: root, correlationId: "cid", log: () => {} })
    expect(r.sentence).toContain("daftar sumber: 2 baru")
  })

  test("the register line and the reply carry counts and host ids only (A5.13: no scanned path)", async () => {
    const { dir } = project()
    const { out } = await answerWithRegister(YES, attested(dir), lookupOf(dir))
    const res = backfillAnswerResult(out)
    const all = JSON.stringify(res)
    for (const p of ["data/a.csv", "data/b.csv", "data/secret_keys.csv", "a.csv", "secret_keys"]) expect(all).not.toContain(p)
    const t = (res.content[0] as { text: string }).text
    expect(t).toContain("register: 2 added to docs/00_register/sources.md (SRC-001..SRC-002); skipped: tooLarge 0, alreadyListed 0, unsafePath 0, registerFull 0, secretName 1")
    expect(res.structuredContent).toMatchObject({ registered: 2, idRange: { first: "SRC-001", last: "SRC-002" } })
  })
})

describe("row 59 refused, no and repeat answers scan nothing and write nothing (A5.9, A5.10, A5.15, R3)", () => {
  test("A5.9 a no: no scan, no sources.md", async () => {
    const { dir } = project()
    const { out, spy, registerCandidates } = await answerWithRegister({ action: "answer", answer: "no" }, attested(dir), lookupOf(dir))
    expect(out.answer).toBe("no")
    expect(spy.calls).toBe(0)
    expect(registerCandidates).toBeUndefined()
    expect(out.registered).toBeUndefined()
    expect(existsSync(path.join(dir, REG))).toBe(false)
  })

  test("A5.10 / A5.15 an answer refused by backfillAnswerPreCheck calls scanBackfill zero times and leaves sources.md untouched", async () => {
    const { dir } = project()
    mkdirSync(path.join(dir, "docs/00_register"), { recursive: true })
    writeFileSync(path.join(dir, REG), "# Source register\n\nowner text\n")
    const before = statSync(path.join(dir, REG))
    const spy = spyScan()
    const deps = { missions: lookupOf(dir), now, homeDir: HOME, scan: spy.scan }
    expect(await backfillRegisterCandidates(YES, unproven(dir), deps)).toBeUndefined()
    expect(spy.calls).toBe(0)
    expect(refusal(() => backfillAnswer(YES, unproven(dir), deps))).toEqual({ code: "DATA_BACKFILL_PERSON_ONLY", reason: "no-person-proof" })
    expect(regText(dir)).toBe("# Source register\n\nowner text\n")
    expect(statSync(path.join(dir, REG)).mtimeMs).toBe(before.mtimeMs)
    expect(existsSync(path.join(dir, "docs/00_register/backfill.json"))).toBe(false)
  })

  test("a subagent and a yes on a non-draft mission scan nothing either", async () => {
    const { dir } = project()
    const spy = spyScan()
    const sub = { ...attested(dir), callerParent: "ses_parent" } as HostToolSession
    expect(await backfillRegisterCandidates(YES, sub, { missions: lookupOf(dir), now, homeDir: HOME, scan: spy.scan })).toBeUndefined()
    expect(await backfillRegisterCandidates(YES, attested(dir), { missions: lookupOf(dir, "approved"), now, homeDir: HOME, scan: spy.scan })).toBeUndefined()
    expect(spy.calls).toBe(0)
  })

  test("an identical repeat yes runs no scan and leaves sources.md byte-identical", async () => {
    const { dir } = project()
    await answerWithRegister(YES, attested(dir), lookupOf(dir))
    const first = regText(dir)
    const { out, spy } = await answerWithRegister(YES, attested(dir), lookupOf(dir))
    expect(out.repeat).toBe(true)
    expect(spy.calls).toBe(0)
    expect(out.registered).toBeUndefined()
    expect(regText(dir)).toBe(first)
  })

  test("without registerCandidates a yes keeps the 1.3.8 reply (no register fields, no sources.md)", () => {
    const { dir } = project()
    const out = backfillAnswer(YES, attested(dir), { missions: lookupOf(dir), now })
    expect(out.registered).toBeUndefined()
    expect(existsSync(path.join(dir, REG))).toBe(false)
    expect((backfillAnswerResult(out).content[0] as { text: string }).text).not.toContain("register:")
  })

  test("database-unreadable: nothing written, the answer recorded, registerReason set", () => {
    const { dir } = project()
    const out = backfillAnswer(YES, attested(dir), {
      missions: lookupOf(dir),
      now,
      registerCandidates: { candidates: [{ path: "data/a.csv", bytes: 12, sha256: sha(1) }], flagged: 0, truncated: false, database: "unreadable", sourceIds: [] },
    })
    expect(out).toMatchObject({ answer: "yes", registered: 0, registerReason: "database-unreadable" })
    expect(existsSync(path.join(dir, REG))).toBe(false)
    expect(existsSync(path.join(dir, "docs/00_register/backfill.json"))).toBe(true)
    expect((backfillAnswerResult(out).content[0] as { text: string }).text).toContain("register: not written (database-unreadable)")
  })
})

describe("row 59 appendRegisterSources IO (A5.11, A5.12, DATA B5 steps 5-6)", () => {
  const input = { candidates: [{ path: "data/a.csv", bytes: 12, sha256: sha(1) }], mission: MID, date: "2026-11-26" }

  test("absent file is created; a second run adds 0 rows and does not rewrite the file", () => {
    const { dir } = project()
    expect(appendRegisterSources(dir, input)).toMatchObject({ registered: 1, idRange: { first: "SRC-001", last: "SRC-001" } })
    const st = statSync(path.join(dir, REG))
    const again = appendRegisterSources(dir, input)
    expect(again.registered).toBe(0)
    expect(again.skipped.alreadyListed).toBe(1)
    expect(statSync(path.join(dir, REG)).mtimeMs).toBe(st.mtimeMs)
    expect(statSync(path.join(dir, REG)).ino).toBe(st.ino)
  })

  test("A5.11 the file changes between read and rename: register-changed, the change kept, no temp file left", () => {
    const { dir } = project()
    mkdirSync(path.join(dir, "docs/00_register"), { recursive: true })
    writeFileSync(path.join(dir, REG), "# Source register\n")
    const out = appendRegisterSources(dir, input, { beforeRename: () => writeFileSync(path.join(dir, REG), "# Source register\nagent edit\n") })
    expect(out).toMatchObject({ registered: 0, registerReason: "register-changed" })
    expect(regText(dir)).toBe("# Source register\nagent edit\n")
    expect(readdirSync(path.join(dir, "docs/00_register"))).toEqual(["sources.md"])
  })

  test("A5.11 a file created between read and rename (absent at read) is not overwritten", () => {
    const { dir } = project()
    const out = appendRegisterSources(dir, input, { beforeRename: () => writeFileSync(path.join(dir, REG), "owner\n") })
    expect(out.registerReason).toBe("register-changed")
    expect(regText(dir)).toBe("owner\n")
  })

  test("A5.12 docs/00_register is a link: link-in-path, nothing written through it", () => {
    const { root, dir } = project()
    const elsewhere = path.join(root, "elsewhere")
    mkdirSync(elsewhere)
    mkdirSync(path.join(dir, "docs"))
    symlinkSync(elsewhere, path.join(dir, "docs/00_register"))
    expect(appendRegisterSources(dir, input)).toMatchObject({ registered: 0, registerReason: "link-in-path" })
    expect(readdirSync(elsewhere)).toEqual([])
  })

  test("sources.md that is a link or a folder: register-not-file; over the cap: register-too-large", () => {
    const { root, dir } = project()
    mkdirSync(path.join(dir, "docs/00_register"), { recursive: true })
    writeFileSync(path.join(root, "target.md"), "x\n")
    symlinkSync(path.join(root, "target.md"), path.join(dir, REG))
    expect(appendRegisterSources(dir, input).registerReason).toBe("register-not-file")
    expect(readFileSync(path.join(root, "target.md"), "utf8")).toBe("x\n")
    const p2 = project()
    mkdirSync(path.join(p2.dir, REG), { recursive: true })
    expect(appendRegisterSources(p2.dir, input).registerReason).toBe("register-not-file")
    const p3 = project()
    mkdirSync(path.join(p3.dir, "docs/00_register"), { recursive: true })
    writeFileSync(path.join(p3.dir, REG), "x".repeat(1_048_577))
    expect(appendRegisterSources(p3.dir, input).registerReason).toBe("register-too-large")
  })
})

describe("row 59 SRC id length edge (row 127 residual): an id never exceeds the 40-character id pattern", () => {
  test("highest id of 36 digits: the next would be 41 characters, so nothing is added and the rows count as registerFull", () => {
    const top = "9".repeat(36)
    const text = `## Sources\n\n| id | path | sha256 | bytes | digest | mission | date |\n|---|---|---|---|---|---|---|\n| SRC-${top} | data/z.csv | ${sha(9)} | 1 | - | m | 2026-01-01 |\n`
    expect(parseRegister(text).malformed).toEqual([])
    const plan = planRegisterAppend({ text, candidates: [{ path: "data/a.csv", bytes: 1, sha256: sha(1) }], mission: MID, date: "2026-11-26" })
    expect(plan).toMatchObject({ changed: false, registered: 0, text })
    expect(plan.skipped.registerFull).toBe(1)
  })

  test("a token too long to be an id (37+ digits) cannot collide with an id and does not move the next number", () => {
    const text = `# Source register\n\nnote SRC-${"1".repeat(37)}\n`
    const plan = planRegisterAppend({ text, candidates: [{ path: "data/a.csv", bytes: 1, sha256: sha(1) }], mission: MID, date: "2026-11-26" })
    expect(plan.idRange).toEqual({ first: "SRC-001", last: "SRC-001" })
    expect(parseRegister(plan.text!).malformed).toEqual([])
  })

  test("35 digits still gives a valid 40-character id", () => {
    const text = `note SRC-${"9".repeat(35)}\n`
    const plan = planRegisterAppend({ text, candidates: [{ path: "data/a.csv", bytes: 1, sha256: sha(1) }], mission: MID, date: "2026-11-26" })
    expect(plan.idRange?.first).toBe(`SRC-1${"0".repeat(35)}`)
    expect(plan.idRange!.first.length).toBe(40)
    expect(parseRegister(plan.text!).sources.length).toBe(1)
  })
})

describe("row 59 handler wiring (extension.ts studio_data_backfill answer)", () => {
  function tool(dir: string) {
    const store = {
      missions: {
        get: (id: string) => (id === MID ? { mission: { id, status: "draft", rows: [], project: { dir } } } : null),
        recordFinding: () => undefined,
      },
    }
    const exts = dataHostExtension(store as never, { host: {} as never, query: {} as never, log: () => {}, release: "1.3.9-test" })
    return exts.find((e) => e.name === "studio_data_backfill") as HostToolExtension
  }

  test("a proven yes through the handler registers the sources; an unproven one is refused and writes nothing", async () => {
    const a = project()
    const r = await tool(a.dir).call({ action: "answer", answer: "yes", mission: MID }, attested(a.dir))
    expect(r.structuredContent).toMatchObject({ ok: true, answer: "yes", registered: 2, idRange: { first: "SRC-001", last: "SRC-002" } })
    expect(parseRegister(regText(a.dir)).sources.length).toBe(2)
    const b = project()
    const refused = await tool(b.dir).call({ action: "answer", answer: "yes", mission: MID }, unproven(b.dir))
    expect(refused.isError).toBe(true)
    expect(existsSync(path.join(b.dir, REG))).toBe(false)
    expect(existsSync(path.join(b.dir, "docs/00_register/backfill.json"))).toBe(false)
  })
})
