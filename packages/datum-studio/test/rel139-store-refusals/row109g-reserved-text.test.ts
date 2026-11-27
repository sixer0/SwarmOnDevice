// Swarm 1.3.9 row 109g (verification/02_security.md ISSUE-106-3, RC-B): the reserved host text is judged after the
// caller context loses its invisible and format characters (U+200B-U+200F, U+2060-U+2064, U+FEFF, the bidi controls
// U+202A-U+202E and U+2066-U+2069) and is NFKC folded. Before row 109g only `trimStart` ran, so a context that starts
// with U+200B and then shows Swarm's sentence was accepted. A context that only resembles the host text stays accepted.
//
// Driven through the REAL MissionStore of a SqliteStudioStore.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import { StoreError } from "../../src/store/errors.ts"
import { BACKFILL_APPROVAL_CONTEXT } from "../../src/store/mission/approve-guard.ts"
import type { MissionWriteOptions } from "../../src/store/mission/types.ts"
import type { StoreTx } from "../../src/store/types.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel139-109g-"))
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.9", log: () => {}, agentClock: () => Date.now() })
afterAll(async () => {
  await store.close()
  rmSync(RUN, { recursive: true, force: true })
})
const M = store.missions

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const ROOT: MissionWriteOptions = { autonomousMode: true }

let seq = 0
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
async function draft(): Promise<string> {
  const dir = path.join(RUN, `p${++seq}`, "work", "client", "proj")
  mkdirSync(dir, { recursive: true })
  const id = `2026-11-26_reserved-109g-${seq}`
  await tx((t) => M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir }, rows: [row("1")] } as never, ROOT))
  return id
}
const OPTS = ["approve", "revise"].map((o) => ({ id: o, label: o, consequence: `choose ${o}` }))
const request = (m: string, context: string) => tx((t) => M.requestDecision(t, m, { id: "D-1", question: "Lanjutkan migrasi?", options: OPTS, context } as never))

async function outcome(p: Promise<unknown>): Promise<{ code: string; details: S }> {
  try {
    await p
    return { code: "ok", details: {} }
  } catch (e) {
    if (e instanceof StoreError) return { code: e.code, details: (e.details ?? {}) as S }
    throw e
  }
}
const RESERVED = { code: "SCHEMA_INVALID", details: { field: "/context", reason: "reserved" } }

describe("row 109g ISSUE-106-3: invisible and format characters do not hide the reserved host text", () => {
  test("an agent card whose context starts with U+200B and then the reserved wording is refused", async () => {
    const m = await draft()
    expect(await outcome(request(m, `​${BACKFILL_APPROVAL_CONTEXT}`))).toMatchObject(RESERVED)
    expect(M.listDecisionRequests(m)).toEqual([])
  })

  test("every listed invisible, format and bidi character, before or inside the text, is stripped first", async () => {
    const m = await draft()
    const chars = ["​", "‌", "‍", "‎", "‏", "⁠", "⁡", "⁢", "⁣", "⁤", "﻿", "‪", "‫", "‬", "‭", "‮", "⁦", "⁧", "⁨", "⁩"]
    for (const c of chars) {
      expect(await outcome(request(m, `${c}${BACKFILL_APPROVAL_CONTEXT}`))).toMatchObject(RESERVED)
      expect(await outcome(request(m, ` ${c} ${BACKFILL_APPROVAL_CONTEXT}`))).toMatchObject(RESERVED)
      expect(await outcome(request(m, `Dibuka${c} oleh Swarm${BACKFILL_APPROVAL_CONTEXT.slice("Dibuka oleh Swarm".length)}`))).toMatchObject(RESERVED)
    }
    expect(M.listDecisionRequests(m)).toEqual([])
  })

  // Row 109m (02b ISSUE-106R-2, 03b R2): every Cf or Default_Ignorable character is stripped, not a hand-written list.
  // Soft hyphen, Mongolian vowel separator, inhibit symmetric swapping, a tag letter and a variation selector.
  test("row 109m: other format and default-ignorable characters, before or inside the text, are stripped first", async () => {
    const m = await draft()
    for (const cp of [0x00ad, 0x180e, 0x206a, 0xe0041, 0xfe0f, 0x034f, 0xe0020]) {
      const c = String.fromCodePoint(cp)
      expect(await outcome(request(m, `${c}${BACKFILL_APPROVAL_CONTEXT}`))).toMatchObject(RESERVED)
      expect(await outcome(request(m, `Dibu${c}ka oleh Swarm${BACKFILL_APPROVAL_CONTEXT.slice("Dibuka oleh Swarm".length)}`))).toMatchObject(RESERVED)
    }
    expect(M.listDecisionRequests(m)).toEqual([])
  })

  test("an NFKC look-alike (fullwidth letters) of the reserved wording is refused", async () => {
    const m = await draft()
    const fullwidth = [...BACKFILL_APPROVAL_CONTEXT.slice(0, 6)].map((c) => String.fromCodePoint(c.codePointAt(0)! + 0xfee0)).join("") + BACKFILL_APPROVAL_CONTEXT.slice(6)
    expect(fullwidth.startsWith(BACKFILL_APPROVAL_CONTEXT)).toBe(false)
    expect(await outcome(request(m, fullwidth))).toMatchObject(RESERVED)
  })

  test("control: a context that only resembles the host text is still accepted, and so is one with an invisible character", async () => {
    const m = await draft()
    expect((await outcome(request(m, "​Dibuka oleh agen: setujui migrasi data (backfill)?"))).code).toBe("ok")
  })
})
