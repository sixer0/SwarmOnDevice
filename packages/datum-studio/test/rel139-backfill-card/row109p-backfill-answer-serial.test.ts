// Swarm 1.3.9 row 109p (security 106R-3; code review 107R R5): the backfill `answer` handler's two steps, the pre-scan
// (`backfillRegisterCandidates`) and the answer (`backfillAnswer`), run as one turn per project folder
// (`backfillAnswerSerialised`). Two parallel yes answers on one project scan once: the second waits, then gets its
// verdict (refused `answered`) before any scan. A record written between the verdict and the record lock is refused
// `answered` under the lock. Turns of different projects do not wait on each other, and a failed turn releases the
// next one. OS temp folder only; no port, no store.
import { afterAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { scanBackfill } from "../../src/data-store/backfill-scan.ts"
import { isDataToolError } from "../../src/data-store/codes.ts"
import type { DataLogger } from "../../src/data-store/data-host.ts"
import { backfillAnswer, backfillAnswerSerialised, type BackfillAnswerInput } from "../../src/mcp-host/data/backfill-tool.ts"
import type { DataMissionLookup } from "../../src/mcp-host/data/preamble.ts"
import type { HostToolSession } from "../../src/mcp-host/tool-table.ts"

const BASE = mkdtempSync(path.join(realpathSync(tmpdir()), "rel139-r109p-"))
afterAll(() => rmSync(BASE, { recursive: true, force: true }))
const HOME = path.join(BASE, "home")
mkdirSync(HOME)
const MID = "2026-11-26_backfill_r109p"
const MID2 = "2026-11-26_backfill_r109p_two"
const now = () => Date.parse("2026-11-26T03:10:00.000Z")
const sha = (s: string) => createHash("sha256").update(s.normalize("NFC").replace(/\s+/gu, " ").trim(), "utf8").digest("hex")
const WORDS = "ya, pindahkan semua data lama"
const YES: BackfillAnswerInput = { action: "answer", answer: "yes", mission: MID, quote: WORDS }

let seq = 0
function project() {
  const dir = path.join(BASE, `p${++seq}`)
  mkdirSync(path.join(dir, "data"), { recursive: true })
  writeFileSync(path.join(dir, "data", "a.csv"), "a,b\n1,2\n3,4\n")
  return dir
}

const attested = (fileRoot: string): HostToolSession => ({ sessionId: "s-1", agentId: "swarm", fileRoot, attested: true }) as HostToolSession
const chat = (fileRoot: string): HostToolSession =>
  ({ sessionId: "s-1", agentId: "swarm", fileRoot, callerProven: true, userQuote: { messageID: "msg_person_9", time: 1_900_000_000_000, sha256: sha(WORDS) } }) as HostToolSession
const lookup = (dir: string): DataMissionLookup => (id) => (id === MID || id === MID2 ? Object.freeze({ id, status: "draft", projectDir: dir, rowStatus: () => undefined }) : null)
const tick = () => new Promise<void>((r) => setTimeout(r, 15))

type Settled = { kind: "ok"; repeat: boolean } | { kind: "refuse"; code: string; reason: unknown }
async function settle(p: Promise<{ repeat: boolean }>): Promise<Settled> {
  try {
    const out = await p
    return { kind: "ok", repeat: out.repeat }
  } catch (e) {
    if (!isDataToolError(e)) throw e
    return { kind: "refuse", code: e.code, reason: e.details?.reason }
  }
}

describe("row 109p: backfill answers are serialised per project (106R-3, R5)", () => {
  test("two parallel typed yes answers on one project: one scan, one success, one `answered`", async () => {
    const dir = project()
    const calls = { scans: 0 }
    // The scan yields to the event loop, so without a per-project turn both calls would pass the verdict first.
    const scan: typeof scanBackfill = async (d, o) => (calls.scans++, await tick(), scanBackfill(d, o))
    const deps = { missions: lookup(dir), now, homeDir: HOME, scan }
    // Two different draft missions: the second yes is not an identical repeat (row 71 step 3), so it is refused.
    const [a, b] = await Promise.all([settle(backfillAnswerSerialised(YES, chat(dir), deps)), settle(backfillAnswerSerialised({ ...YES, mission: MID2 }, chat(dir), deps))])
    expect(calls.scans).toBe(1)
    expect(a).toEqual({ kind: "ok", repeat: false })
    expect(b).toEqual({ kind: "refuse", code: "DATA_BACKFILL_PERSON_ONLY", reason: "answered" })
  })

  test("two parallel identical typed yes answers: one scan; the second waits and is the identical repeat (no scan)", async () => {
    const dir = project()
    const calls = { scans: 0 }
    const scan: typeof scanBackfill = async (d, o) => (calls.scans++, await tick(), scanBackfill(d, o))
    const deps = { missions: lookup(dir), now, homeDir: HOME, scan }
    const [a, b] = await Promise.all([settle(backfillAnswerSerialised(YES, chat(dir), deps)), settle(backfillAnswerSerialised(YES, chat(dir), deps))])
    expect(calls.scans).toBe(1)
    expect([a, b]).toEqual([
      { kind: "ok", repeat: false },
      { kind: "ok", repeat: true },
    ])
  })

  test("the turn is keyed by the resolved project root: `dir` and `dir/.` share one turn", async () => {
    const dir = project()
    const calls = { scans: 0 }
    const scan: typeof scanBackfill = async (d, o) => (calls.scans++, await tick(), scanBackfill(d, o))
    const deps = { missions: lookup(dir), now, homeDir: HOME, scan }
    const results = await Promise.all([settle(backfillAnswerSerialised(YES, chat(dir), deps)), settle(backfillAnswerSerialised({ ...YES, mission: MID2 }, chat(`${dir}${path.sep}.`), deps))])
    expect(calls.scans).toBe(1)
    expect(results).toEqual([
      { kind: "ok", repeat: false },
      { kind: "refuse", code: "DATA_BACKFILL_PERSON_ONLY", reason: "answered" },
    ])
  })

  test("a turn on one project does not wait for a turn on another project", async () => {
    const slow = project()
    const fast = project()
    let release!: () => void
    const gate = new Promise<void>((r) => (release = r))
    const slowScan: typeof scanBackfill = async (d, o) => (await gate, scanBackfill(d, o))
    const first = backfillAnswerSerialised(YES, chat(slow), { missions: lookup(slow), now, homeDir: HOME, scan: slowScan })
    // The fast project's answer completes while the slow project's turn is still held by its gated scan.
    const second = await backfillAnswerSerialised(YES, chat(fast), { missions: lookup(fast), now, homeDir: HOME })
    expect(second.repeat).toBe(false)
    release()
    expect((await first).repeat).toBe(false)
  })

  test("a turn that throws releases the next turn on the same project (finally, no deadlock)", async () => {
    const dir = project()
    const boom: typeof scanBackfill = async () => {
      await tick()
      throw new Error("scan failed")
    }
    const failing = backfillAnswerSerialised(YES, chat(dir), { missions: lookup(dir), now, homeDir: HOME, scan: boom })
    const next = backfillAnswerSerialised(YES, chat(dir), { missions: lookup(dir), now, homeDir: HOME })
    await expect(failing).rejects.toThrow("scan failed")
    expect((await next).repeat).toBe(false)
  })

  test("R5: a valid record written between the verdict and the record lock is refused `answered`, one log line", async () => {
    const dir = project()
    const lines: { level: string; source: string; context: Record<string, unknown> }[] = []
    const log: DataLogger = (level, source, _err, context) => void lines.push({ level, source, context })
    // The scan stub runs after the pre-scan verdict passed and before backfillAnswer: it records a no (attested, no log).
    const scan: typeof scanBackfill = async (d, o) => {
      backfillAnswer({ action: "answer", answer: "no" }, attested(dir), { missions: lookup(dir), now })
      return scanBackfill(d, o)
    }
    const r = await settle(backfillAnswerSerialised(YES, chat(dir), { missions: lookup(dir), now, homeDir: HOME, scan, log }))
    expect(r).toEqual({ kind: "refuse", code: "DATA_BACKFILL_PERSON_ONLY", reason: "answered" })
    const refusals = lines.filter((l) => l.context.refused === "DATA_BACKFILL_PERSON_ONLY")
    expect(refusals).toEqual([{ level: "warn", source: "backfillAnswer", context: { refused: "DATA_BACKFILL_PERSON_ONLY", reason: "answered", answer: "yes" } }])
  })
})
