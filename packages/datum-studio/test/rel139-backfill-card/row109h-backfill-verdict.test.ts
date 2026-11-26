// Swarm 1.3.9 row 109h (code review 107 ISSUE 4; security R3 / A5.15): `backfillAnswer` and the handler's pre-scan
// `backfillRegisterCandidates` take one shared verdict. Both entry points run over the same matrix of answer calls:
// the cases backfillAnswer refuses are exactly the cases the pre-scan leaves unscanned (with the repeat and the no),
// and the pre-scan scans only the first yes that backfillAnswer then records. A refused answer never scans.
// OS temp folder only; no port, no store.
import { afterAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { scanBackfill } from "../../src/data-store/backfill-scan.ts"
import { isDataToolError } from "../../src/data-store/codes.ts"
import { backfillAnswer, backfillRegisterCandidates, type BackfillAnswerInput } from "../../src/mcp-host/data/backfill-tool.ts"
import type { DataMissionLookup } from "../../src/mcp-host/data/preamble.ts"
import type { HostToolSession } from "../../src/mcp-host/tool-table.ts"
import { isStoreError } from "../../src/store/errors.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel139-r109h-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
const HOME = path.join(BASE, "home")
mkdirSync(HOME)
const MID = "2026-11-26_backfill_r109h"
const OTHER = "2026-11-26_backfill_r109h_other"
const now = () => Date.parse("2026-11-26T02:14:09.123Z")
const sha = (s: string) => createHash("sha256").update(s.normalize("NFC").replace(/\s+/gu, " ").trim(), "utf8").digest("hex")
const WORDS = "ya, pindahkan semua data lama"

let seq = 0
function project() {
  const dir = path.join(BASE, `p${++seq}`)
  mkdirSync(path.join(dir, "data"), { recursive: true })
  writeFileSync(path.join(dir, "data", "a.csv"), "a,b\n1,2\n3,4\n")
  return dir
}

const attested = (fileRoot: string): HostToolSession => ({ sessionId: "s-1", agentId: "swarm", fileRoot, attested: true }) as HostToolSession
const chat = (fileRoot: string, words?: string): HostToolSession =>
  ({ sessionId: "s-1", agentId: "swarm", fileRoot, callerProven: true, ...(words !== undefined ? { userQuote: { messageID: "msg_person_2", time: 1_900_000_000_000, sha256: sha(words) } } : {}) }) as HostToolSession

type Missions = Record<string, { status: string; dir: string | null }>
const lookupOf = (missions: Missions): DataMissionLookup => (id) => {
  const m = missions[id]
  return m ? Object.freeze({ id, status: m.status, projectDir: m.dir, rowStatus: () => undefined }) : null
}

type Outcome = { kind: "refuse"; code: string; reason?: unknown } | { kind: "first-yes" } | { kind: "repeat" } | { kind: "no" }

interface Case {
  name: string
  input: BackfillAnswerInput
  /** The session for the answer call (the project folder is passed in). */
  session: (dir: string) => HostToolSession
  missions: (dir: string) => Missions
  /** Earlier answers recorded before the call (attested, so they always pass). */
  before?: (dir: string) => void
  expect: Outcome
}

const YES: BackfillAnswerInput = { action: "answer", answer: "yes", mission: MID, quote: WORDS }
const draft = (dir: string): Missions => ({ [MID]: { status: "draft", dir }, [OTHER]: { status: "draft", dir } })
const recordAnswer = (input: BackfillAnswerInput, missions: (dir: string) => Missions) => (dir: string) => {
  backfillAnswer(input, attested(dir), { missions: lookupOf(missions(dir)), now })
}

const CASES: Case[] = [
  { name: "row field on answer", input: { ...YES, row: "R1" }, session: attested, missions: draft, expect: { kind: "refuse", code: "SCHEMA_INVALID" } },
  { name: "answer missing", input: { action: "answer", mission: MID }, session: attested, missions: draft, expect: { kind: "refuse", code: "SCHEMA_INVALID" } },
  { name: "yes without mission", input: { action: "answer", answer: "yes" }, session: attested, missions: draft, expect: { kind: "refuse", code: "SCHEMA_INVALID" } },
  { name: "no naming a mission", input: { action: "answer", answer: "no", mission: MID }, session: attested, missions: draft, expect: { kind: "refuse", code: "SCHEMA_INVALID" } },
  { name: "unknown mission", input: { ...YES, mission: "2026-11-26_no_such" }, session: attested, missions: draft, expect: { kind: "refuse", code: "MISSION_NOT_FOUND" } },
  { name: "mission of another folder", input: YES, session: attested, missions: () => ({ [MID]: { status: "draft", dir: path.join(BASE, "elsewhere") } }), expect: { kind: "refuse", code: "PATH_OUTSIDE_ROOT" } },
  { name: "mission done", input: YES, session: attested, missions: (dir) => ({ [MID]: { status: "done", dir } }), expect: { kind: "refuse", code: "MISSION_CLOSED" } },
  { name: "mission approved (not draft)", input: YES, session: attested, missions: (dir) => ({ [MID]: { status: "approved", dir } }), expect: { kind: "refuse", code: "MISSION_CLOSED" } },
  { name: "subagent", input: YES, session: (dir) => ({ ...attested(dir), callerParent: "ses_parent" }) as HostToolSession, missions: draft, expect: { kind: "refuse", code: "DATA_BACKFILL_PERSON_ONLY", reason: "subagent" } },
  { name: "no person proof", input: YES, session: (dir) => chat(dir), missions: draft, expect: { kind: "refuse", code: "DATA_BACKFILL_PERSON_ONLY", reason: "no-person-proof" } },
  { name: "quote missing", input: { action: "answer", answer: "yes", mission: MID }, session: (dir) => chat(dir, WORDS), missions: draft, expect: { kind: "refuse", code: "DATA_BACKFILL_PERSON_ONLY", reason: "no-person-proof" } },
  { name: "quote mismatch", input: { ...YES, quote: "pindahkan yang lain saja" }, session: (dir) => chat(dir, WORDS), missions: draft, expect: { kind: "refuse", code: "DATA_BACKFILL_PERSON_ONLY", reason: "quote-mismatch" } },
  { name: "short quote of the opposite polarity", input: { ...YES, quote: "tidak" }, session: (dir) => chat(dir, "tidak"), missions: draft, expect: { kind: "refuse", code: "DATA_BACKFILL_PERSON_ONLY", reason: "quote-mismatch" } },
  { name: "quote too short", input: { ...YES, quote: "y" }, session: (dir) => chat(dir, "y"), missions: draft, expect: { kind: "refuse", code: "DATA_BACKFILL_PERSON_ONLY", reason: "quote-too-short" } },
  {
    name: "already answered no, then a typed yes",
    input: YES,
    session: (dir) => chat(dir, WORDS),
    missions: draft,
    before: recordAnswer({ action: "answer", answer: "no" }, draft),
    expect: { kind: "refuse", code: "DATA_BACKFILL_PERSON_ONLY", reason: "answered" },
  },
  {
    name: "already answered yes for another mission, then a typed yes",
    input: YES,
    session: (dir) => chat(dir, WORDS),
    missions: draft,
    before: recordAnswer({ action: "answer", answer: "yes", mission: OTHER }, draft),
    expect: { kind: "refuse", code: "DATA_BACKFILL_PERSON_ONLY", reason: "answered" },
  },
  {
    name: "already answered no, then a no",
    input: { action: "answer", answer: "no", quote: "tidak usah dipindahkan" },
    session: (dir) => chat(dir, "tidak usah dipindahkan"),
    missions: draft,
    before: recordAnswer({ action: "answer", answer: "no" }, draft),
    expect: { kind: "refuse", code: "DATA_BACKFILL_PERSON_ONLY", reason: "answered" },
  },
  { name: "first typed yes", input: YES, session: (dir) => chat(dir, WORDS), missions: draft, expect: { kind: "first-yes" } },
  { name: "first attested yes", input: YES, session: attested, missions: draft, expect: { kind: "first-yes" } },
  { name: "first typed no", input: { action: "answer", answer: "no", quote: "tidak usah dipindahkan" }, session: (dir) => chat(dir, "tidak usah dipindahkan"), missions: draft, expect: { kind: "no" } },
  { name: "identical repeat yes", input: { action: "answer", answer: "yes", mission: MID }, session: attested, missions: draft, before: recordAnswer(YES, draft), expect: { kind: "repeat" } },
  {
    name: "identical repeat yes after the person approved",
    input: { action: "answer", answer: "yes", mission: MID },
    session: attested,
    missions: (dir) => ({ [MID]: { status: "approved", dir } }),
    before: recordAnswer(YES, draft),
    expect: { kind: "repeat" },
  },
]

/** Runs one case through both entry points, in the handler's order: the pre-scan, then the answer. */
async function run(c: Case) {
  const dir = project()
  c.before?.(dir)
  const calls = { scans: 0 }
  const scan: typeof scanBackfill = (d, o) => (calls.scans++, scanBackfill(d, o))
  const deps = { missions: lookupOf(c.missions(dir)), now, homeDir: HOME, scan }
  const candidates = await backfillRegisterCandidates(c.input, c.session(dir), deps)
  let answer: Outcome
  try {
    const out = backfillAnswer(c.input, c.session(dir), { ...deps, ...(candidates ? { registerCandidates: candidates } : {}) })
    answer = out.repeat ? { kind: "repeat" } : out.answer === "no" ? { kind: "no" } : { kind: "first-yes" }
  } catch (e) {
    if (!isStoreError(e) && !isDataToolError(e)) throw e
    answer = { kind: "refuse", code: e.code, ...(e.details?.reason !== undefined && e.code === "DATA_BACKFILL_PERSON_ONLY" ? { reason: e.details.reason } : {}) }
  }
  return { answer, scans: calls.scans, candidates }
}

describe("row 109h: one verdict for backfillAnswer and backfillRegisterCandidates (ISSUE 4, R3, A5.15)", () => {
  for (const c of CASES) {
    test(`${c.name}: answer ${c.expect.kind}${c.expect.kind === "refuse" ? ` ${c.expect.code}` : ""}; pre-scan ${c.expect.kind === "first-yes" ? "scans once" : "never scans"}`, async () => {
      const r = await run(c)
      expect(r.answer).toEqual(c.expect)
      expect(r.scans).toBe(c.expect.kind === "first-yes" ? 1 : 0)
      expect(r.candidates === undefined).toBe(c.expect.kind !== "first-yes")
    })
  }

  test("the cases backfillAnswer refuses are exactly the refusal cases the pre-scan leaves unscanned", async () => {
    const refusedByAnswer: string[] = []
    const unscannedByPreScan: string[] = []
    for (const c of CASES) {
      const r = await run(c)
      if (r.answer.kind === "refuse") refusedByAnswer.push(c.name)
      // A pre-scan that does not scan a yes-shaped call that is neither a repeat nor a no is a refusal.
      if (r.scans === 0 && r.answer.kind !== "repeat" && r.answer.kind !== "no") unscannedByPreScan.push(c.name)
    }
    expect(refusedByAnswer.length).toBe(CASES.filter((c) => c.expect.kind === "refuse").length)
    expect(unscannedByPreScan).toEqual(refusedByAnswer)
  })
})
