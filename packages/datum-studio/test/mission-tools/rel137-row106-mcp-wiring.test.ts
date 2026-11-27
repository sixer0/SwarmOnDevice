// 1.3.7 row 106 (MCP wiring 3 of 3, mission-tools.ts writer 5 of 6): B3 reopen through studio_mission_set_status
// {to: draft, extend, quote}, B3 create `mission.parent`, B4 `studio_mission_record_finding {item}` and the open items in
// the approve / approval-request / done replies, and the A6 `register` reply computed AFTER the write commits (RC-14).
//
// Driven through the TOOL surface (missionTools().call) with sessions built by tool-table `sessionForCall` from the
// call's `_meta`, as mcp-server.ts builds them. No server, no port.
//
// Negatives first (R-17; rows/106.md has the red run): reopen without extend / quote / link, a short or replayed quote,
// an unlinked session, a quote already used for a reopen of the same mission (row 56 / controller request l.39), a
// subagent, a forged meta; and a register for a project outside the session's file root gives no hash (SEC R-14 a).
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { tmpdir } from "node:os"
import path from "node:path"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { StoreTx } from "../../src/store/types.ts"
import type { MissionWriteOptions } from "../../src/store/mission/types.ts"
import { chatQuoteSha256 } from "../../src/store/mission/decision-sync.ts"
import { missionTools } from "../../src/mcp-host/mission/mission-tools.ts"
import { MISSION_TOOL_SCHEMAS } from "../../src/mcp-host/mission/schemas.ts"
import { sessionForCall, USER_QUOTE_META, type HostToolSession } from "../../src/mcp-host/tool-table.ts"
import { provenSession } from "../_rel138-caller-proof.ts"
import { seedDocument } from "../mc5-row-close-gate/_seed.ts"

const RUN = mkdtempSync(path.join(realpathSync(tmpdir()), "rel137-row106-"))
const PROJECT = path.join(RUN, "work", "projects", "acme", "kajian")
const OTHER = path.join(RUN, "work", "projects", "other", "elsewhere")
mkdirSync(PROJECT, { recursive: true })
mkdirSync(OTHER, { recursive: true })
let tick = 1_850_000_000_000
const store = new SqliteStudioStore()
await store.open(path.join(RUN, "store"), { release: "1.3.7", log: () => {}, agentClock: () => (tick += 10) })
afterAll(async () => {
  await store.close()
  rmSync(RUN, { recursive: true, force: true })
})
const M = store.missions

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const tools = missionTools(store, { log: () => {} })
const tool = (name: string) => tools.find((t) => t.name === name)!
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))

const ROOT_REF = "ses_0123456789abRow106Root0001"
/** The Swarm root that ran the mission (linked through `sessions` at create); its file root holds the project. */
const BASE: HostToolSession = { sessionId: "mcp-106-root", agentId: "swarm", fileRoot: PROJECT, callerSession: ROOT_REF }
// 1.3.8 row 90 (R-16): userQuote and the autonomous mark are read only on a proven call; Swarm's calls are signed here.
const swarm = (meta: S = {}, base: HostToolSession = BASE) => provenSession(base, { "studio/autonomous": true, ...meta })
/** Mission Control in the Swarm app (attested). */
const MC: HostToolSession = { sessionId: "mcp-106-mc", agentId: "mission-control", fileRoot: PROJECT, attested: true }
const quoteMeta = (messageID: string, time: number, quote: string) => ({ [USER_QUOTE_META]: { messageID, time, sha256: chatQuoteSha256(quote) } })

const call = async (name: string, args: S, s: HostToolSession = swarm()) => {
  const r = (await tool(name).call(args, s)) as { structuredContent: S; content: Array<{ text: string }>; isError?: boolean }
  return { sc: r.structuredContent, text: r.content[0]!.text, isError: r.isError === true }
}
const refusal = (r: { sc: S }) => ({ code: r.sc.code as string, reason: r.sc.error?.details?.reason as string | undefined })
const pointers = (r: { sc: S }) => ((r.sc.error?.details?.issues ?? []) as Array<{ pointer: string }>).map((i) => i.pointer)
const reader = () => (M as unknown as { r(): { get<T>(sql: string, p: unknown[]): T | undefined; all<T>(sql: string, p: unknown[]): T[] } }).r()
const one = (sql: string, p: unknown[]) => reader().get<S>(sql, p)!
const fingerprint = (m: string) =>
  JSON.stringify([
    reader().get("SELECT status, time_closed, time_approved, approval_decision_id, target_rev FROM mission WHERE id = ?", [m]),
    reader().all("SELECT * FROM mission_extension WHERE mission_id = ? ORDER BY seq", [m]),
    reader().all("SELECT * FROM mission_decision WHERE mission_id = ? ORDER BY decision_id", [m]),
    reader().all("SELECT * FROM mission_session WHERE mission_id = ? ORDER BY session_ref", [m]),
    reader().all("SELECT * FROM mission_open_item WHERE mission_id = ? ORDER BY item_id", [m]),
    reader().get("SELECT count(*) AS n FROM mission_event WHERE mission_id = ?", [m]),
  ])

const PERSON: MissionWriteOptions = { attested: true }
const AUTO: MissionWriteOptions = { autonomousMode: true }
const row = (m: string, id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `docs/${m}/05_implementation/${id}.md`, verification: "tests pass" })

/** Rows run and close in separate jobs (B2 DONE_WITHOUT_START); each writes its F1 output after its start (B2 output gate). */
async function finishRows(m: string, ids: string[]): Promise<void> {
  await tx((t) => M.updateRows(t, m, ids.map((id) => ({ id, status: "running" as const })), {}, AUTO))
  for (const id of ids) {
    const out = path.join(PROJECT, "docs", m, "05_implementation", `${id}.md`)
    mkdirSync(path.dirname(out), { recursive: true })
    writeFileSync(out, `row ${id} output\n`)
    utimesSync(out, 2_000_000_000, 2_000_000_000)
  }
  await tx((t) => M.updateRows(t, m, ids.map((id) => ({ id, status: "done" as const, note: "tests pass: 3 of 3" })), {}, AUTO))
}

/** A done mission approved by the person's U1, row 1 done, linked to the root session, one document in its folder. */
async function doneMission(id: string, extra: S = {}): Promise<void> {
  await tx((t) => {
    M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, sessions: [{ client: "swarm", ref: ROOT_REF }], rows: [row(id, "1")], decisions: [{ id: "U1", by: "user", date: "2026-11-23", text: "approve the plan" }], ...extra } as never, PERSON)
    M.approve(t, id, "U1", PERSON)
    seedDocument(t as never, { mission: id, docKey: "kajian" })
  })
  await finishRows(id, ["1"])
  await tx((t) => M.setStatus(t, id, "done", {}, AUTO))
}
const closedAt = (m: string) => Number(one("SELECT time_closed FROM mission WHERE id = ?", [m]).time_closed)
const ASK = "Tolong revisi laporannya, bab 3 harus ditulis ulang untuk klien"
const EXTEND = { kind: "revise", reason: "the person asked for chapter 3 again" }
const reopenArgs = (m: string, extra: S = {}) => ({ mission: m, to: "draft", extend: EXTEND, quote: ASK, ...extra })
/** The person's chat words with a verified meta of a message written after the close (OC row 109b). */
const chatReopen = (m: string, messageID: string, extra: S = {}, base: HostToolSession = BASE, quote = ASK, time = closedAt(m) + 5) =>
  call("studio_mission_set_status", reopenArgs(m, { quote, ...extra }), swarm(quoteMeta(messageID, time, quote), base))

const sha = (s: string) => createHash("sha256").update(s).digest("hex")
/** A project register (spec A 6.1) with one unchanged source, one changed and one missing; `sources/new.md` is new. */
function writeRegister(dir: string): void {
  mkdirSync(path.join(dir, "sources"), { recursive: true })
  mkdirSync(path.join(dir, "docs", "00_register"), { recursive: true })
  writeFileSync(path.join(dir, "sources", "same.md"), "same text\n")
  writeFileSync(path.join(dir, "sources", "changed.md"), "changed text, version 2\n")
  writeFileSync(path.join(dir, "sources", "new.md"), "a new source\n")
  const src = (id: string, p: string, hex: string) => `| ${id} | ${p} | ${hex} | 10 | docs/00_register/digests/${id}.md | 2026-11-23_m | 2026-11-23 |`
  writeFileSync(
    path.join(dir, "docs", "00_register", "sources.md"),
    [
      "# Source register",
      "roots: sources",
      "",
      "## Sources",
      "| id | path | sha256 | bytes | digest | mission | date |",
      "|---|---|---|---|---|---|---|",
      src("SRC-001", "sources/same.md", sha("same text\n")),
      src("SRC-002", "sources/changed.md", sha("changed text, version 1\n")),
      src("SRC-003", "sources/gone.md", sha("gone\n")),
      "",
    ].join("\n"),
  )
}
writeRegister(PROJECT)

// ── negatives (R-17) ────────────────────────────────────────────────────────────────────────────────────────────────

describe("row 106 negatives: reopen needs extend, the person's own fresh words and a linked session", () => {
  const NEG = "2026-11-23_row106-negatives"

  test("b3_reopen_without_extend_or_quote_refused: draft without extend, extend or quote with another target, no quote", async () => {
    await doneMission(NEG)
    const before = fingerprint(NEG)
    const noExtend = await call("studio_mission_set_status", { mission: NEG, to: "draft", quote: ASK }, swarm(quoteMeta("msg_neg_1", closedAt(NEG) + 5, ASK)))
    expect(noExtend.sc.code).toBe("SCHEMA_INVALID")
    expect(pointers(noExtend)).toEqual(["/extend"])
    const otherTo = await call("studio_mission_set_status", { mission: NEG, to: "running", extend: EXTEND })
    expect(otherTo.sc.code).toBe("SCHEMA_INVALID")
    expect(pointers(otherTo)).toEqual(["/extend"])
    const quoteAlone = await call("studio_mission_set_status", { mission: NEG, to: "cancelled", decision: "U1", quote: ASK })
    expect(quoteAlone.sc.code).toBe("SCHEMA_INVALID")
    expect(pointers(quoteAlone)).toEqual(["/quote"])
    const badKind = await call("studio_mission_set_status", { mission: NEG, to: "draft", extend: { kind: "rewrite", reason: "x" }, quote: ASK })
    expect(badKind.sc.code).toBe("SCHEMA_INVALID")
    expect(pointers(badKind)).toEqual(["/extend/kind"])
    // the person's words are not there: no quote, or a quote with no verified meta
    expect(refusal(await call("studio_mission_set_status", { mission: NEG, to: "draft", extend: EXTEND }))).toEqual({ code: "EXTEND_NEEDS_USER_DECISION", reason: "no-person-proof" })
    expect(refusal(await call("studio_mission_set_status", reopenArgs(NEG)))).toEqual({ code: "EXTEND_NEEDS_USER_DECISION", reason: "no-person-proof" })
    // a paraphrase of the verified words
    expect(refusal(await call("studio_mission_set_status", reopenArgs(NEG, { quote: "please revise chapter 3 of the report" }), swarm(quoteMeta("msg_neg_2", closedAt(NEG) + 5, ASK))))).toEqual({ code: "EXTEND_NEEDS_USER_DECISION", reason: "quote-mismatch" })
    expect(fingerprint(NEG)).toBe(before)
  })

  test("b3_reopen_short_quote_refused: a terse message never reopens (R-05)", async () => {
    const before = fingerprint(NEG)
    for (const q of ["ok", "ya, buka", "yes reopen"]) expect(refusal(await chatReopen(NEG, "msg_neg_short", {}, BASE, q))).toEqual({ code: "EXTEND_NEEDS_USER_DECISION", reason: "quote-too-short" })
    expect(fingerprint(NEG)).toBe(before)
  })

  test("b3_reopen_quote_before_close_refused_after_replay: a replayed message keeps its original time (R-07)", async () => {
    const before = fingerprint(NEG)
    expect(refusal(await chatReopen(NEG, "msg_neg_old", {}, BASE, ASK, closedAt(NEG) - 60_000))).toEqual({ code: "EXTEND_NEEDS_USER_DECISION", reason: "quote-before-close" })
    expect(fingerprint(NEG)).toBe(before)
  })

  test("b3_reopen_unlinked_session_refused: another root session whose folder does not hold the project (R-10)", async () => {
    const before = fingerprint(NEG)
    const stranger: HostToolSession = { sessionId: "mcp-106-stranger", agentId: "swarm", fileRoot: OTHER, callerSession: "ses_0123456789abRow106Other001" }
    expect(refusal(await chatReopen(NEG, "msg_neg_stranger", {}, stranger))).toEqual({ code: "EXTEND_NEEDS_USER_DECISION", reason: "not-linked" })
    // the refused attempt did not link the stranger's session either
    expect(fingerprint(NEG)).toBe(before)
  })

  test("b3_reopen_subagent_and_forged_meta_refused", async () => {
    const before = fingerprint(NEG)
    const child = await call("studio_mission_set_status", reopenArgs(NEG), swarm({ ...quoteMeta("msg_neg_child", closedAt(NEG) + 5, ASK), "studio/callerParent": ROOT_REF }))
    expect(refusal(child)).toEqual({ code: "EXTEND_NEEDS_USER_DECISION", reason: "subagent" })
    // a userQuote from another client is never read (row 107 userQuoteOf), so there is no person proof
    const claude = sessionForCall({ sessionId: "mcp-106-claude", agentId: "claude", fileRoot: PROJECT }, quoteMeta("msg_neg_claude", closedAt(NEG) + 5, ASK))
    expect(refusal(await call("studio_mission_set_status", reopenArgs(NEG), claude))).toEqual({ code: "EXTEND_NEEDS_USER_DECISION", reason: "no-person-proof" })
    expect(fingerprint(NEG)).toBe(before)
  })

  test("b3_reopen_quote_reused_refused: the message that opened an abandoned extension cannot reopen the mission again", async () => {
    const m = "2026-11-23_row106-reuse"
    await doneMission(m)
    const first = await chatReopen(m, "msg_reuse_1")
    expect(first.isError).toBe(false)
    expect(first.sc.extension).toBe(1)
    // abandon: rows all done, so set_status done restores the earlier close time (prev_time_closed)
    const abandoned = await call("studio_mission_set_status", { mission: m, to: "done", note: "nothing to change after all" })
    expect(abandoned.sc.outcome).toBe("abandoned")
    const before = fingerprint(m)
    // the same message is still "after the close" (the restored time), so only the reuse rule stops it
    const again = await chatReopen(m, "msg_reuse_1")
    expect(refusal(again)).toEqual({ code: "EXTEND_NEEDS_USER_DECISION", reason: "quote-reused" })
    expect(again.sc.error?.details?.extension).toBe(1)
    // another fragment of the same message is the same message: refused as well
    const fragment = "bab 3 harus ditulis ulang untuk klien"
    expect(refusal(await chatReopen(m, "msg_reuse_1", {}, BASE, fragment))).toEqual({ code: "EXTEND_NEEDS_USER_DECISION", reason: "quote-reused" })
    expect(fingerprint(m)).toBe(before)
    // a new message of the person reopens it (extension 2)
    const fresh = await chatReopen(m, "msg_reuse_2")
    expect(fresh.isError).toBe(false)
    expect(fresh.sc.extension).toBe(2)
  })

  test("reg_reopen_project_outside_root_no_hash: a linked session whose folder does not hold the project gets register null (R-14 a)", async () => {
    const m = "2026-11-23_row106-reg-outside"
    await doneMission(m)
    // linked by its session ref (R-10 passes), but the file root of this call is another folder
    const moved: HostToolSession = { ...BASE, sessionId: "mcp-106-moved", fileRoot: OTHER }
    const r = await chatReopen(m, "msg_reg_outside", {}, moved)
    expect(r.isError).toBe(false)
    expect(r.sc.to).toBe("draft")
    expect(r.sc.register).toBeNull()
    expect(r.sc.registerReason).toBe("project-outside-root")
    expect(r.text).toContain("register: not read (project-outside-root)")
    expect(r.text).not.toMatch(/[0-9a-f]{64}/)
  })
})

// ── reopen, abandon, close ────────────────────────────────────────────────────────────────────────────────────────

describe("row 106 reopen through the tool keeps the id and the document; the register reply follows the commit", () => {
  const M1 = "2026-11-23_row106-reopen"

  test("chat reopen: same id and documents, draft, the person's U2 from chat, carried items, the register delta", async () => {
    await doneMission(M1, { findings: [{ id: "F-1", severity: "high", title: "chapter 3 thin", sourceRow: "1", ownerRow: "1", status: "open" }] })
    const docs = reader().all<S>("SELECT id, mission_doc_key FROM document WHERE mission_folder = ? ORDER BY id", [M1])
    expect(docs.length).toBe(1)
    const r = await chatReopen(M1, "msg_reopen_1")
    expect(r.isError).toBe(false)
    expect(r.sc).toMatchObject({ id: M1, from: "done", to: "draft", extension: 1, decision: "U2", proof: "chat" })
    expect(r.sc.carried.findings.map((f: S) => f.id)).toEqual(["F-1"])
    expect(r.sc.carried.openItems.map((i: S) => i.id)).toEqual(["I-1"])
    expect(r.text).toContain(`mission ${M1}: done -> draft (reopened: extension 1, revise, decision U2 from chat)`)
    expect(r.text).toContain("carried findings: F-1 (high, open)")
    expect(r.text).toContain("open items: I-1 (row 1)")
    // A6 register reply (RC-14): one changed, one missing, one new, one unchanged
    expect(r.sc.register.path).toBe("docs/00_register/sources.md")
    expect(r.sc.register.changed.map((c: S) => c.id)).toEqual(["SRC-002"])
    expect(r.sc.register.missing.map((c: S) => c.id)).toEqual(["SRC-003"])
    expect(r.sc.register.new.map((c: S) => c.path)).toEqual(["sources/new.md"])
    expect(r.sc.register.unchanged).toBe(1)
    expect(r.sc.registerReason).toBeUndefined()
    expect(r.text).toContain("register docs/00_register/sources.md: changed 1, missing 1, new 1, unchanged 1")
    // same id and the same document table rows
    expect(reader().all<S>("SELECT id, mission_doc_key FROM document WHERE mission_folder = ? ORDER BY id", [M1])).toEqual(docs)
    expect(one("SELECT status FROM mission WHERE id = ?", [M1]).status).toBe("draft")
    expect(one("SELECT provenance FROM mission_decision WHERE mission_id = ? AND decision_id = 'U2'", [M1]).provenance).toBe("chat")
    const got = await call("studio_mission_get", { mission: M1 })
    expect(got.sc.mission.extensions.map((e: S) => e.outcome)).toEqual(["open"])
  })

  test("dryRun reopen stores nothing and reads no register", async () => {
    const m = "2026-11-23_row106-dry"
    await doneMission(m)
    const before = fingerprint(m)
    const r = await chatReopen(m, "msg_dry_1", { dryRun: true })
    expect(r.isError).toBe(false)
    expect(r.sc.dryRun).toBe(true)
    expect("register" in r.sc).toBe(false)
    expect(fingerprint(m)).toBe(before)
  })

  test("an attested reopen from Mission Control with targetRev; a reopen of a draft is STATUS_TRANSITION", async () => {
    const m = "2026-11-23_row106-attested"
    await doneMission(m)
    const r = await call("studio_mission_set_status", { mission: m, to: "draft", extend: { kind: "revise", reason: "Rev B for the client", targetRev: "B" } }, MC)
    expect(r.isError).toBe(false)
    expect(r.sc).toMatchObject({ to: "draft", proof: "attested", targetRev: "B" })
    expect(r.text).toContain("target Rev B")
    const again = await call("studio_mission_set_status", { mission: m, to: "draft", extend: EXTEND }, MC)
    expect(again.sc.code).toBe("STATUS_TRANSITION")
  })
})

// ── B4 open items through the tools ──────────────────────────────────────────────────────────────────────────────

describe("row 106 open items: record_finding item, approve, approval request and done replies", () => {
  const OI = "2026-11-23_row106-items"

  test("record_finding takes exactly one of finding or item; item opens and closes; an owner item needs the person", async () => {
    await tx((t) => void M.create(t, { id: OI, title: "items", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row(OI, "1"), row(OI, "2")] } as never, AUTO))
    const both = await call("studio_mission_record_finding", { mission: OI, finding: { id: "F-1" }, item: { text: "x", owner: "owner" } })
    expect(both.sc.code).toBe("SCHEMA_INVALID")
    const neither = await call("studio_mission_record_finding", { mission: OI })
    expect(neither.sc.code).toBe("SCHEMA_INVALID")
    const noOwner = await call("studio_mission_record_finding", { mission: OI, item: { text: "sign the cover letter" } })
    expect(noOwner.sc.code).toBe("SCHEMA_INVALID")
    expect(pointers(noOwner)).toEqual(["/item/owner"])
    const mixed = await call("studio_mission_record_finding", { mission: OI, item: { id: "I-1", status: "closed", note: "done", text: "x" } })
    expect(mixed.sc.code).toBe("SCHEMA_INVALID")
    expect(pointers(mixed)).toEqual(["/item/text"])

    const owner = await call("studio_mission_record_finding", { mission: OI, item: { text: "the person signs the cover letter", owner: "owner" } })
    expect(owner.isError).toBe(false)
    expect(owner.sc.item).toMatchObject({ id: "I-1", owner: "owner", status: "open" })
    expect(owner.text).toBe(`open item I-1 opened (owner) in ${OI}`)
    const rowItem = await call("studio_mission_record_finding", { mission: OI, item: { text: "re-run the export", owner: "row", row: "2" } })
    expect(rowItem.sc.item).toMatchObject({ id: "I-2", owner: "row", row: "2" })
    // SEC R-03: the agent cannot close the person's to-do
    const agentClose = await call("studio_mission_record_finding", { mission: OI, item: { id: "I-1", status: "closed", note: "signed" } })
    expect(agentClose.sc.code).toBe("SESSION_NOT_ATTESTED")
    const rowClose = await call("studio_mission_record_finding", { mission: OI, item: { id: "I-2", status: "closed", note: "export re-run, sha256 checked" } })
    expect(rowClose.sc.item).toMatchObject({ id: "I-2", status: "closed" })
    expect(rowClose.text).toBe(`open item I-2 closed in ${OI}`)
  })

  test("an approval request and the approve reply list the open items; set_status done says owner to-do", async () => {
    // the request is an approval request (draft, no topic): the reply lists I-1 so the question can name it
    const req = await call("studio_mission_request_decision", { mission: OI, request: { id: "D-1", question: "Approve the plan?", options: [{ id: "approve", label: "Approve", consequence: "rows start" }, { id: "revise", label: "Revise", consequence: "plan changes" }], recommended: "approve" } })
    expect(req.isError).toBe(false)
    expect(req.sc.openItems.map((i: S) => i.id)).toEqual(["I-1"])
    expect(req.text).toContain("open items: I-1 (owner)")
    const answered = await call("studio_mission_answer_decision", { mission: OI, request: "D-1", option: "approve", by: "user", decisionId: "U1" }, MC)
    expect(answered.isError).toBe(false)
    const ok = await call("studio_mission_approve", { mission: OI, decision: "U1" }, MC)
    expect(ok.isError).toBe(false)
    expect(ok.sc.openItems.map((i: S) => i.id)).toEqual(["I-1"])
    expect(ok.text).toContain("open items: I-1 (owner)")
    await finishRows(OI, ["1", "2"])
    const done = await call("studio_mission_set_status", { mission: OI, to: "done" })
    expect(done.isError).toBe(false)
    expect(done.sc.openItems.map((i: S) => i.id)).toEqual(["I-1"])
    expect(done.text).toContain("owner to-do: 1")
    // the person closes the owner item on the done mission from Mission Control
    const closed = await call("studio_mission_record_finding", { mission: OI, item: { id: "I-1", status: "closed", note: "signed on paper" } }, MC)
    expect(closed.sc.item).toMatchObject({ id: "I-1", status: "closed" })
  })

  test("a mission without open items keeps the 1.3.6 replies (no openItems key, no line)", async () => {
    const m = "2026-11-23_row106-plain"
    await tx((t) => void M.create(t, { id: m, title: "plain", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row(m, "1")], decisions: [{ id: "U1", by: "user", date: "2026-11-23", text: "approve" }] } as never, PERSON))
    const ok = await call("studio_mission_approve", { mission: m, decision: "U1" }, MC)
    expect(ok.isError).toBe(false)
    expect("openItems" in ok.sc).toBe(false)
    expect(ok.text).not.toContain("open items")
    await finishRows(m, ["1"])
    const done = await call("studio_mission_set_status", { mission: m, to: "done" })
    expect("openItems" in done.sc).toBe(false)
    expect(done.text).not.toContain("owner to-do")
  })
})

// ── create with parent ────────────────────────────────────────────────────────────────────────────────────────────

describe("row 106 create with parent: carried items and the register", () => {
  test("a follow-up mission names its parent; the parent's open items are copied, its findings listed; register read after commit", async () => {
    const parent = "2026-11-23_row106-parent"
    await doneMission(parent, { findings: [{ id: "F-1", severity: "low", title: "table 4 caption", sourceRow: "1", ownerRow: "1", status: "deferred", decision: "U1" }] })
    const child = "2026-11-23_row106-child"
    const r = await call("studio_mission_create", { mission: { id: child, title: "Follow-up", type: "feature-release", owner: "master-controller", parent, rows: [row(child, "1")] } })
    expect(r.isError).toBe(false)
    expect(r.sc.carried.parent).toBe(parent)
    expect(r.sc.carried.findings.map((f: S) => f.id)).toEqual(["F-1"])
    expect(r.sc.carried.openItems.map((i: S) => i.carriedFrom)).toEqual([`${parent}/I-1`])
    expect(r.text).toContain(`parent ${parent}: carried findings: F-1 (low, deferred)`)
    expect(r.text).toContain("open items: I-1 (row 1)")
    expect(r.sc.register.changed.map((c: S) => c.id)).toEqual(["SRC-002"])
    const got = await call("studio_mission_get", { mission: child })
    expect(got.sc.mission.parent).toBe(parent)
    const unknown = await call("studio_mission_create", { mission: { id: "2026-11-23_row106-orphan", title: "Orphan", type: "feature-release", owner: "master-controller", parent: "2026-11-23_row106-none", rows: [row("2026-11-23_row106-orphan", "1")] } })
    expect(unknown.sc.code).toBe("MISSION_NOT_FOUND")
    // a create without parent has no register or carried key (1.3.6 shape)
    const plain = await call("studio_mission_create", { mission: { id: "2026-11-23_row106-noparent", title: "No parent", type: "feature-release", owner: "master-controller", rows: [row("2026-11-23_row106-noparent", "1")] } })
    expect(plain.isError).toBe(false)
    expect("register" in plain.sc).toBe(false)
    expect("carried" in plain.sc).toBe(false)
  })
})

// ── schema ────────────────────────────────────────────────────────────────────────────────────────────────────────

describe("row 106 schemas", () => {
  test("set_status takes to: draft, extend and quote; record_finding takes item; descriptions stay within 450", () => {
    const ss = MISSION_TOOL_SCHEMAS.studio_mission_set_status as S
    expect(ss.properties.to.enum).toContain("draft")
    expect(ss.properties.extend.properties.kind.enum).toEqual(["revise", "extend", "heal"])
    expect(ss.properties.extend.required).toEqual(["kind", "reason"])
    expect(ss.properties.quote).toMatchObject({ type: "string", minLength: 1, maxLength: 500 })
    const rf = MISSION_TOOL_SCHEMAS.studio_mission_record_finding as S
    expect(rf.required).toEqual(["mission"])
    expect(Object.keys(rf.properties)).toContain("item")
    for (const name of ["studio_mission_set_status", "studio_mission_record_finding", "studio_mission_create"]) expect(tool(name).description.length).toBeLessThanOrEqual(450)
    expect(tool("studio_mission_set_status").description).toContain("Reopen a done mission")
  })
})
