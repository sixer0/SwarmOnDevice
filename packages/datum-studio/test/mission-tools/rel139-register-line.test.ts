// 1.3.9 row 128 (spec DATA B3, W7, O-5): the studio_mission_create and reopen register line says what studio_data_open
// says (row 60): `, no "## Sources" heading` when the register has no such heading, `, ignored lines N` when source-like
// lines sit outside it. The 1.3.7 prefix (rel137-row106-mcp-wiring.test.ts:254) stays unchanged.
//
// Driven through the TOOL surface (missionTools().call), as rel137-row106-mcp-wiring.test.ts does. No server, no port.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { StoreTx } from "../../src/store/types.ts"
import type { MissionWriteOptions } from "../../src/store/mission/types.ts"
import { chatQuoteSha256 } from "../../src/store/mission/decision-sync.ts"
import { missionTools } from "../../src/mcp-host/mission/mission-tools.ts"
import { USER_QUOTE_META, type HostToolSession } from "../../src/mcp-host/tool-table.ts"
import { provenSession } from "../_rel138-caller-proof.ts"
import { seedDocument } from "../mc5-row-close-gate/_seed.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel139-row128-"))
let tick = 1_850_000_000_000
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.9", log: () => {}, agentClock: () => (tick += 10) })
afterAll(async () => {
  await store.close()
  rmSync(RUN, { recursive: true, force: true })
})
const M = store.missions

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const tools = missionTools(store, { log: () => {} })
const tool = (name: string) => tools.find((t) => t.name === name)!
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))
const ROOT_REF = "ses_0123456789abRow128Root0001"
const PERSON: MissionWriteOptions = { attested: true }
const AUTO: MissionWriteOptions = { autonomousMode: true }
const row = (m: string, id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `docs/${m}/05_implementation/${id}.md`, verification: "tests pass" })

/** One project per case, each with its own register text. */
function project(name: string, register: string[]): { dir: string; session: (meta?: S) => HostToolSession } {
  const dir = path.join(RUN, "work", "projects", "acme", name)
  mkdirSync(path.join(dir, "docs", "00_register"), { recursive: true })
  writeFileSync(path.join(dir, "docs", "00_register", "sources.md"), register.join("\n"))
  const base: HostToolSession = { sessionId: `mcp-128-${name}`, agentId: "swarm", fileRoot: dir, callerSession: ROOT_REF }
  return { dir, session: (meta: S = {}) => provenSession(base, { "studio/autonomous": true, ...meta }) }
}
const call = async (name: string, args: S, s: HostToolSession) => {
  const r = (await tool(name).call(args, s)) as { structuredContent: S; content: Array<{ text: string }>; isError?: boolean }
  return { sc: r.structuredContent, text: r.content[0]!.text, isError: r.isError === true }
}

async function doneMission(id: string, dir: string): Promise<void> {
  await tx((t) => {
    M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir }, sessions: [{ client: "swarm", ref: ROOT_REF }], rows: [row(id, "1")], decisions: [{ id: "U1", by: "user", date: "2026-11-26", text: "approve the plan" }] } as never, PERSON)
    M.approve(t, id, "U1", PERSON)
    seedDocument(t as never, { mission: id, docKey: "kajian" })
  })
  await tx((t) => M.updateRows(t, id, [{ id: "1", status: "running" as const }], {}, AUTO))
  const out = path.join(dir, "docs", id, "05_implementation", "1.md")
  mkdirSync(path.dirname(out), { recursive: true })
  writeFileSync(out, "row 1 output\n")
  utimesSync(out, 2_000_000_000, 2_000_000_000)
  await tx((t) => M.updateRows(t, id, [{ id: "1", status: "done" as const, note: "tests pass: 3 of 3" }], {}, AUTO))
  await tx((t) => M.setStatus(t, id, "done", {}, AUTO))
}
const createChild = (parent: string, child: string, s: HostToolSession) =>
  call("studio_mission_create", { mission: { id: child, title: "Follow-up", type: "feature-release", owner: "master-controller", parent, rows: [row(child, "1")] } }, s)

const TABLE = ["| id | path | sha256 | bytes | digest | mission | date |", "|---|---|---|---|---|---|---|"]
const PREFIX = "register docs/00_register/sources.md: changed 0, missing 0, new 0, unchanged 0"

describe("row 128 W7: the mission register line warns like studio_data_open", () => {
  test("A3.1 create with a list register and no heading: the line says no heading and counts the ignored lines", async () => {
    const p = project("list", ["# Source register", "", "- SRC-001 docs/a.csv", "- SRC-002 docs/b.csv", ""])
    await doneMission("2026-11-26_row128-list-parent", p.dir)
    const r = await createChild("2026-11-26_row128-list-parent", "2026-11-26_row128-list-child", p.session())
    expect(r.isError).toBe(false)
    expect(r.sc.register.sourcesSection).toBe(false)
    expect(r.sc.register.ignored).toEqual([3, 4])
    expect(r.text).toContain(`${PREFIX}, no "## Sources" heading, ignored lines 2`)
  })

  test("valid section plus lines under another heading: ignored lines only, no heading warning", async () => {
    const p = project("extra", ["# Source register", "", "## Sources", ...TABLE, "", "## Catatan", "- docs/x.csv", "- docs/y.csv", ""])
    await doneMission("2026-11-26_row128-extra-parent", p.dir)
    const r = await createChild("2026-11-26_row128-extra-parent", "2026-11-26_row128-extra-child", p.session())
    expect(r.isError).toBe(false)
    expect(r.text).toContain(`${PREFIX}, ignored lines 2`)
    expect(r.text).not.toContain("no \"## Sources\" heading")
  })

  test("valid register: the 1.3.7 line, no warning piece", async () => {
    const p = project("valid", ["# Source register", "roots: sources", "", "A short intro paragraph.", "", "## Sources", ...TABLE, "", "## Results", "| a | b |", ""])
    await doneMission("2026-11-26_row128-valid-parent", p.dir)
    const r = await createChild("2026-11-26_row128-valid-parent", "2026-11-26_row128-valid-child", p.session())
    expect(r.isError).toBe(false)
    const line = r.text.split("\n").find((l) => l.startsWith("register "))
    expect(line).toBe(PREFIX)
  })

  test("reopen through set_status carries the same warning", async () => {
    const p = project("reopen", ["# Source register", "", "| id | path |", "|---|---|", "| SRC-001 | docs/a.csv |", ""])
    const m = "2026-11-26_row128-reopen"
    await doneMission(m, p.dir)
    const ask = "Tolong revisi laporannya, bab 3 harus ditulis ulang untuk klien"
    const reader = (M as unknown as { r(): { get<T>(sql: string, p: unknown[]): T | undefined } }).r()
    const closedAt = Number(reader.get<S>("SELECT time_closed FROM mission WHERE id = ?", [m])!.time_closed)
    const meta = { [USER_QUOTE_META]: { messageID: "msg_row128_1", time: closedAt + 5, sha256: chatQuoteSha256(ask) } }
    const r = await call("studio_mission_set_status", { mission: m, to: "draft", extend: { kind: "revise", reason: "the person asked again" }, quote: ask }, p.session(meta))
    expect(r.isError).toBe(false)
    expect(r.text).toContain(`${PREFIX}, no "## Sources" heading, ignored lines 2`)
  })
})
