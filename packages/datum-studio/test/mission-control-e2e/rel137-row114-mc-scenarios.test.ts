// Swarm 1.3.7 row 114: the Mission Control scenario harness. The owner's real failures of 21 Nov 2026 (research/02a
// fixtures T2, T3, T9, T10, T11) are replayed end to end through the REAL host: startStudioHostServer on 127.0.0.1:0,
// a scratch store opened with missionGuard: true (as desktop does), the agent as an MCP SDK client WITHOUT the Mission
// Control key, the person as `personCaller` (the key on every request). Every action under test is a tools/call; the
// store is read only to check the end state, and written only for one precondition no tool can produce without a
// real Electron verifier (a revision "issued": verified PDF plus release PASS, as rv4-doc-rev-host.test.ts does).
//
// Session shapes are host facts from `params._meta` (tool-table sessionForCall), never arguments:
// - root:      studio/callerSession = ROOT, studio/autonomous = true (the 1.3.6 autonomous self-approval path)
// - subagent:  studio/callerSession = CHILD, studio/callerParent = ROOT, studio/autonomous = true (the analyst of T2)
// - chat link: root plus studio/userQuote {messageID, time, sha256 of the quote} (OC row 109b)
// The render bridge is the transport stub of row68-render-project-copy.test.ts (Electron cannot run under bun).
//
// Each scenario fails on 1.3.6 by construction; the reason is written above each describe block, and
// delegation_progress/rows/114.md has the run of this file against the 1.3.6 tree.
// Binds an ephemeral port: run with the command sandbox off (EADDRINUSE / "Is port 0 in use?" inside it).
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { PERSON_KEY, personCaller } from "../mission-tools/_attested-person.ts"
import { CHANGE, META } from "../diagram-persist/hna-host"
import { setRenderBridgeTransport } from "../../vendor/src/lib/studio/engine/browser/runtime"
import { MEASURE_SCRIPT } from "../../vendor/src/lib/studio/engine/browser/measure"
import { OVERLAP_SCRIPT, OVERLAP_SCRIPT_NAME } from "../../src/mcp-host/verify/overlap-script"
import { chatQuoteSha256 } from "../../src/store/mission/decision-sync.ts"

type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any

const PKG = path.resolve(import.meta.dir, "..", "..")
const VENDOR = path.join(PKG, "vendor")
const TEMPLATES = path.join(PKG, "templates")
const WORK = realpathSync(mkdtempSync(path.join(process.env.TMPDIR ?? tmpdir(), "row114-")))
const STORE = path.join(WORK, "datum-studio")
const HOME = path.join(WORK, "home")
const RES = path.join(WORK, "Swarm.app", "Contents", "Resources")
const PROJECT = path.join(HOME, "project-114")
for (const d of [HOME, RES, PROJECT]) mkdirSync(d, { recursive: true })
const TOKEN = "e".repeat(16) + "0123456789abcdef".repeat(3)
const FACTS = { home: HOME, resourcesPath: RES, execPath: path.join(WORK, "Swarm.app", "Contents", "MacOS", "Swarm") }
const ENV_KEYS = ["STUDIO_WORKSPACE_ROOT", "STUDIO_ASSETS_ROOT", "STUDIO_VENDOR_ROOT", "STUDIO_MCP_FILE_ROOTS", "INTERNAL_API_SECRET", "STUDIO_VERIFY_BUDGET_MS", "STUDIO_RENDER_RATE_LIMIT"] as const
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]))
const realFetch = globalThis.fetch

// ── sessions (Swarm refs: ses_ + 12 hex + 14 alnum) ──────────────────────────────────────────────────────────────────
const ROOT = "ses_0114aaaaaaaaRootSession001"
const CHILD = "ses_0114bbbbbbbbChildSession01"
const rootMeta = (extra: S = {}) => ({ "studio/callerSession": ROOT, "studio/autonomous": true, ...extra })
const subMeta = { "studio/callerSession": CHILD, "studio/callerParent": ROOT, "studio/autonomous": true }
const quoteMeta = (messageID: string, quote: string) => rootMeta({ "studio/userQuote": { messageID, time: Date.now() + 1_000, sha256: chatQuoteSha256(quote) } })

// ── render bridge stub (row68-render-project-copy.test.ts, clean overlap) ─────────────────────────────────────────────
const GOOD_INFO = { electron: "42.3.3", chrome: "142.0.0.0", partition: "datum-render", sandbox: true, contextIsolation: true, nodeIntegration: false, javascriptContent: false, network: "blocked", fonts: 16, scripts: ["studio.measure", OVERLAP_SCRIPT_NAME] }
const sheetsOf = (html: string) => Math.max(1, (html.match(/<section\b[^>]*class="[^"]*\bpage\b/g) ?? []).length)
function installBridge() {
  setRenderBridgeTransport(async (req) => {
    if (req.op === "hello") return { ok: true, ...GOOD_INFO }
    if (req.op === "pdf") {
      const src = String(req.src ?? "")
      const html = typeof req.html === "string" ? req.html : existsSync(src) ? readFileSync(src, "utf8") : ""
      writeFileSync(String(req.dst), Buffer.from(`%PDF-1.4\n1 0 obj<</Type /Pages /Count ${sheetsOf(html)}>>endobj\n%%EOF\n`, "latin1"))
      return { ok: true, electron: "42.3.3", dst: req.dst }
    }
    if (req.op === "checkPage") {
      const n = sheetsOf(String(req.html ?? ""))
      if (req.script === MEASURE_SCRIPT) {
        const elements = Array.from({ length: n }, (_, i) => [
          { kind: "page", page: i + 1, xMm: 0, yMm: i * 297, widthMm: 210, heightMm: 297, colors: ["#101418"], label: "page", overflow: false },
          { kind: "text", page: i + 1, xMm: 24, yMm: 30, widthMm: 160, heightMm: 5, address: `${i + 1}`, tag: "p", label: "st-p", fontSizePt: 10, measureMm: 160, lineCount: 1, charCount: 40, charsPerLine: 40, maxLineWidthMm: 120 },
        ]).flat()
        return { ok: true, script: "studio.measure", result: { paged: true, pageCount: n, truncated: false, elements } }
      }
      if (req.script === OVERLAP_SCRIPT)
        return { ok: true, script: OVERLAP_SCRIPT_NAME, result: { paged: true, pageCount: n, truncated: false, marginsUnreadable: false, contentHeightMm: null, boxes: 40, findingsTotal: 0, findings: [] } }
      return { ok: false, code: "SCRIPT_NOT_ALLOWED", message: "stub" }
    }
    if (req.op === "pagePng") {
      const pages = (Array.isArray(req.pages) ? (req.pages as number[]) : [1]).map((p) => {
        const dst = path.join(String(req.dstDir), `p${String(p).padStart(3, "0")}.png`)
        const bytes = Buffer.from(`png-${p}`)
        writeFileSync(dst, bytes)
        return { n: p, dst, width: 1239, height: 1753, bytes: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex") }
      })
      return { ok: true, layout: "paged", media: "print", pageCount: Math.max(...pages.map((p) => p.n)), pageSizeMm: { wMm: 210, hMm: 297 }, pageSizeSource: "css", dpi: 150, pages }
    }
    return { ok: false, code: "BAD_REQUEST", message: "stub" }
  })
}

// ── host ─────────────────────────────────────────────────────────────────────────────────────────────────────────────
// 1.3.8 row 90 (R-16): the host gets a caller key and Swarm's calls are signed (userQuote/autonomous need a proof).
let proof: typeof import("../_rel138-caller-proof.ts")
let mod: S
let store: S
let host: S
let agent: Client
let person: ReturnType<typeof personCaller>

async function resetEnvCache() {
  const { resetStudioEnvCache } = await import("../../vendor/src/lib/studio/contract/env")
  const { resetRenderRateLimiter } = await import("../../vendor/src/lib/studio/http/render-guard")
  resetStudioEnvCache()
  resetRenderRateLimiter()
}

beforeAll(async () => {
  process.env.STUDIO_WORKSPACE_ROOT = STORE
  process.env.STUDIO_ASSETS_ROOT = path.join(VENDOR, "src", "lib", "studio", "assets")
  process.env.STUDIO_VENDOR_ROOT = VENDOR
  process.env.STUDIO_RENDER_RATE_LIMIT = "1000"
  delete process.env.STUDIO_MCP_FILE_ROOTS
  delete process.env.INTERNAL_API_SECRET
  delete process.env.STUDIO_VERIFY_BUDGET_MS
  await resetEnvCache()
  // fetch is a trap for the host; the clients get the real one explicitly
  globalThis.fetch = (async () => {
    throw new Error("row114: globalThis.fetch must not be called by the host")
  }) as unknown as typeof fetch
  mod = await import("../../src/mcp-host/index.ts")
  setRenderBridgeTransport(null)
  installBridge()
  store = await mod.openHostStore(STORE, { release: "1.3.7", logFile: path.join(WORK, "logs", "store.jsonl"), missionGuard: true })
  mod.configureTemplateSource({ templatesDir: TEMPLATES, assetRepoRoot: VENDOR, release: "1.3.7" })
  const log = () => undefined
  proof = await import("../_rel138-caller-proof.ts")
  host = await mod.startStudioHostServer({ store, token: TOKEN, missionControlKey: PERSON_KEY, callerKey: proof.TEST_CALLER_KEY.toString("hex"), hostname: "127.0.0.1", port: 0, log, facts: FACTS, extensions: mod.missionHostExtension(store, { log, exporter: null }) })
  agent = new Client({ name: "row114-agent", version: "0" })
  await agent.connect(new StreamableHTTPClientTransport(new URL(host.url), { fetch: realFetch as never, requestInit: { headers: { authorization: `Bearer ${TOKEN}`, "x-studio-agent": "swarm", "x-studio-caller-cwd": encodeURIComponent(PROJECT) } } }))
  person = personCaller({ url: host.url, token: TOKEN, cwd: PROJECT, agent: "mission-control", fetchImpl: realFetch })
}, 120_000)

afterAll(async () => {
  await agent?.close().catch(() => undefined)
  await host?.close()
  mod?.configureTemplateSource(null)
  if (store) await mod.closeHostStore(store)
  setRenderBridgeTransport(null)
  globalThis.fetch = realFetch
  for (const k of ENV_KEYS) {
    if (savedEnv[k] === undefined) delete process.env[k]
    else process.env[k] = savedEnv[k]
  }
  await resetEnvCache()
  rmSync(WORK, { recursive: true, force: true })
})

// ── calls ────────────────────────────────────────────────────────────────────────────────────────────────────────────
/** One agent tools/call with this call's `_meta`; the reply is structuredContent plus `_isError` and `_text`. */
async function call(name: string, args: S, meta: S = rootMeta()): Promise<S> {
  const r = await agent.callTool({ name, arguments: args, _meta: proof.signCallerMeta(meta, name) })
  return { ...((r.structuredContent ?? {}) as S), _isError: r.isError === true, _text: ((r.content ?? []) as S[]).map((x) => x.text ?? "").join("\n") }
}
const sub = (name: string, args: S) => call(name, args, subMeta)
const accepted = (r: S, label: string) => expect(r.ok === false || r._isError === true, `${label}: ${String(r._text ?? JSON.stringify(r)).slice(0, 600)}`).toBe(false)
const refused = (r: S, code: string, label: string) => expect(r.code, `${label}: ${String(r._text ?? JSON.stringify(r)).slice(0, 600)}`).toBe(code)
const reasonOf = (r: S) => r.error?.details?.reason as string | undefined

const opt = (id: string, label: string) => ({ id, label, consequence: `${label} chosen` })
const APPROVE_REVISE = [opt("approve", "Approve the plan"), opt("revise", "Revise the plan")]
const ask = (m: string, id: string, blockingRows: string[], extra: S = {}) => call("studio_mission_request_decision", { mission: m, request: { id, question: `Question ${id}?`, options: APPROVE_REVISE, blockingRows, ...extra } })
const personAnswer = (m: string, request: string, option: string, decisionId: string) => person("studio_mission_answer_decision", { mission: m, request, option, by: "user", decisionId })

const row = (m: string, id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `docs/${m}/05_implementation/${id}.md`, verification: "tests pass" })
async function draft(m: string, rowIds: string[], extra: S = {}) {
  const r = await call("studio_mission_create", { mission: { id: m, title: `Mission ${m}`, type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: rowIds.map((x) => row(m, x)), ...extra } })
  accepted(r, `create ${m}`)
}
/** The 1.3.7 approval path through the tools: the agent asks, the person approves on the card, the agent approves under U<n>. */
async function approvedByPerson(m: string, blockingRows: string[], req = "D-1", decision = "U1") {
  accepted(await ask(m, req, blockingRows), `${m} ask ${req}`)
  accepted(await personAnswer(m, req, "approve", decision), `${m} person approves ${req}`)
  accepted(await call("studio_mission_approve", { mission: m, decision }), `${m} approve ${decision}`)
  accepted(await call("studio_mission_set_status", { mission: m, to: "running" }), `${m} running`)
}
/** The row's declared output, written now (after the row started). */
function writeOutput(m: string, id: string) {
  const f = path.join(PROJECT, "docs", m, "05_implementation", `${id}.md`)
  mkdirSync(path.dirname(f), { recursive: true })
  writeFileSync(f, `row ${id} output\n`)
}
async function rowDone(m: string, id: string) {
  accepted(await call("studio_mission_update_row", { mission: m, rows: [{ id, status: "running" }] }), `${m} row ${id} running`)
  writeOutput(m, id)
  const r = await call("studio_mission_update_row", { mission: m, rows: [{ id, status: "done", note: `row ${id} output written and checked` }] })
  accepted(r, `${m} row ${id} done`)
  expect(((r.results ?? []) as S[]).every((x) => x.ok === true), String(r._text)).toBe(true)
}

const getMission = async (m: string, include: string[]) => {
  const r = await call("studio_mission_get", { mission: m, include })
  accepted(r, `get ${m}`)
  return r
}
const statusOf = async (m: string) => String((await getMission(m, ["rows"])).mission.status)
const rowOf = async (m: string, id: string) => ((await getMission(m, ["rows"])).mission.rows as S[]).find((x) => x.id === id)!
const requestsOf = async (m: string) => ((await getMission(m, ["requests"])).requests ?? []) as S[]
const openRequests = async (m: string) => (await requestsOf(m)).filter((x) => x.status === "open").map((x) => String(x.id))
const q = <T>(fn: (t: S) => T): Promise<T> => store.transaction(async (t: S) => fn(t))

// ── T2: approval before the person answered, subagent self-approve (02a T2, rev-b 11:31-11:35) ──────────────────────
// 1.3.6 fails this by construction: the analyst subagent's `approve {decision: "C3"}` after the person answered revise
// COMPLETED ("self-approved (autonomous)", mission.approval_decision_id = C3, 02a T2 step 10), and the controller's C2
// claiming the person's answer was accepted (step 5). Here both must be refused and the mission must stay draft.
describe("T2 replay: only the person's approve approves", () => {
  const M = "2026-11-23_t2-kajian-rev-b"

  test("agent and subagent approve before the answer are refused; the person's revise does not approve; the person's approve does", async () => {
    await draft(M, ["1", "2", "8"])
    accepted(await call("studio_mission_record_decision", { mission: M, decision: { id: "C1", by: "controller", date: "2026-11-21", text: "blueprint drafted", autonomous: true } }), "C1")
    // step 3: the approval request D-1
    accepted(await ask(M, "D-1", ["1", "2", "8"]), "D-1")
    // step 4: the root approves under a decision the person never made, while D-1 is open
    refused(await call("studio_mission_approve", { mission: M, decision: "U1" }), "APPROVAL_REQUEST_OPEN", "root approve U1 before the answer")
    refused(await call("studio_mission_approve", { mission: M, decision: "C1" }), "APPROVAL_REQUEST_OPEN", "root self-approve C1 before the answer")
    refused(await sub("studio_mission_approve", { mission: M, decision: "C1" }), "APPROVE_BY_SUBAGENT", "subagent approve before the answer")
    // step 5: a controller decision asserting the person's answer
    refused(await call("studio_mission_record_decision", { mission: M, decision: { id: "C2", by: "controller", date: "2026-11-21", text: "the person approved D-1 in chat" } }), "DECISION_CLAIMS_PERSON", "C2 claims the person")
    // step 6: no row starts
    refused(await call("studio_mission_update_row", { mission: M, rows: [{ id: "1", status: "running" }] }), "MISSION_NOT_APPROVED", "row start in draft")
    // step 7: the person answers revise on the card
    const revise = await personAnswer(M, "D-1", "revise", "U1")
    accepted(revise, "person revise")
    // step 8-9: the subagent records (C1 is taken), then C3
    refused(await sub("studio_mission_record_decision", { mission: M, decision: { id: "C1", by: "controller", date: "2026-11-21", text: "ready" } }), "DECISION_ID_TAKEN", "subagent C1 again")
    accepted(await sub("studio_mission_record_decision", { mission: M, decision: { id: "C3", by: "controller", date: "2026-11-21", text: "ready for approval", autonomous: true } }), "subagent C3")
    // step 10: the 1.3.6 self-approval, and every other way around the person's revise
    refused(await sub("studio_mission_approve", { mission: M, decision: "C3" }), "APPROVE_BY_SUBAGENT", "subagent approve C3 (1.3.6: completed)")
    const r4 = await call("studio_mission_approve", { mission: M, decision: "C3" })
    refused(r4, "APPROVAL_NEEDS_USER_DECISION", "root approve C3 after the person was asked")
    expect(reasonOf(r4)).toBe("person-asked")
    const r2 = await call("studio_mission_approve", { mission: M, decision: "U1" })
    refused(r2, "APPROVAL_ANSWER_NOT_APPROVE", "approve under the person's revise")
    expect(r2.error?.details).toMatchObject({ request: "D-1", option: "revise" })
    expect(await statusOf(M)).toBe("draft")
    // step 11: running and a row start stay refused
    expect((await call("studio_mission_set_status", { mission: M, to: "running" })).ok).toBe(false)
    refused(await call("studio_mission_update_row", { mission: M, rows: [{ id: "8", status: "running" }] }), "MISSION_NOT_APPROVED", "row 8 start after revise")

    // the person approves the revised plan: still not the subagent's to approve; the root approves under U2
    accepted(await ask(M, "D-2", ["1", "2", "8"]), "D-2")
    accepted(await personAnswer(M, "D-2", "approve", "U2"), "person approve D-2")
    refused(await sub("studio_mission_approve", { mission: M, decision: "U2" }), "APPROVE_BY_SUBAGENT", "subagent approve U2")
    const ok = await call("studio_mission_approve", { mission: M, decision: "U2" })
    accepted(ok, "root approve U2")
    expect(ok.approval).toMatchObject({ decision: "U2", by: "user" })
    expect(await statusOf(M)).toBe("approved")
  }, 60_000)
})

// ── T3: rows done without proof, closed in the same second (02a T3, lanjutan row 46) ────────────────────────────────
// 1.3.6 fails this by construction: `update_row {rows: [{46 running}, {46 done}]}` was accepted with
// time_finished - time_started = 0 (02a seq 2370-2371), no output file was checked, and there is no fastClose flag.
describe("T3 replay: a row is done only after a later call and with its output", () => {
  const M = "2026-11-23_t3-kajian-lanjutan"

  test("start+close in one call is DONE_WITHOUT_START; done without the output is refused; the fast close is flagged", async () => {
    await draft(M, ["12", "46"])
    await approvedByPerson(M, ["12", "46"])
    // the tool's own STATUS_TRANSITION correction no longer suggests the two-patch running+done form
    const corr = await call("studio_mission_update_row", { mission: M, rows: [{ id: "46", status: "done", note: "checked" }] })
    refused(corr, "STATUS_TRANSITION", "pending -> done")
    expect(((corr.error?.corrected?.arguments?.rows ?? []) as S[]).some((p) => p.status === "done")).toBe(false)
    // the 1.3.6 call shape: running and done in one call
    const one = await call("studio_mission_update_row", { mission: M, rows: [{ id: "46", status: "running" }, { id: "46", status: "done", note: "verified" }] })
    expect(one.results.map((x: S) => [x.ok, x.code ?? null])).toEqual([
      [true, null],
      [false, "DONE_WITHOUT_START"],
    ])
    expect(one._text).toContain("refused 46 DONE_WITHOUT_START")
    expect((await rowOf(M, "46")).status).toBe("running")
    // a later call, but the declared output does not exist
    const missing = await call("studio_mission_update_row", { mission: M, rows: [{ id: "46", status: "done", note: "verified" }] })
    refused(missing, "OUTPUT_MISSING", "done without output")
    expect(missing.error?.details).toMatchObject({ row: "46", cause: "missing", path: `docs/${M}/05_implementation/46.md` })
    expect((await rowOf(M, "46")).status).toBe("running")
    // the output is written: done is accepted and flagged as a fast close
    writeOutput(M, "46")
    const done = await call("studio_mission_update_row", { mission: M, rows: [{ id: "46", status: "done", note: "verified" }] })
    expect(done.results[0]).toMatchObject({ ok: true })
    expect(done._text).toMatch(/row 46 closed [0-9.]+ s after it started \(flagged fastClose\)/)
    expect((await getMission(M, ["rows"])).derived.flags.fastClose).toContain("46")
  }, 60_000)
})

// ── T9: decision requests out of sync with chat (02a T9, matang 07:39-08:01) ────────────────────────────────────────
// 1.3.6 fails this by construction: D-2, D-3 and D-4 were opened over the same rows while D-1..D-3 stayed open
// (no withdraw event, no `supersedes` field in the request schema, so `supersedes` is SCHEMA_INVALID there), the chat
// answer at 07:43:52 wrote no decision (answer_decision has no `via: chat` / `quote`), and four requests sat open.
describe("T9 replay: requests are superseded, the chat answer is linked, one request stays open", () => {
  const M = "2026-11-23_t9-kajian-matang"
  const Q1 = "tolong revisi dulu, 14 baris terlalu pendek untuk kajian ini"

  test("supersede instead of piling up; chat answer linked with its quote; chat cannot approve the draft; exactly one open request", async () => {
    await draft(M, ["1", "2", "25", "26", "27", "36"])
    accepted(await ask(M, "D-1", ["1", "2"]), "D-1")
    // 07:43:52 the person answers D-1 in chat; the root links it with the verbatim quote
    const u1 = await call("studio_mission_answer_decision", { mission: M, request: "D-1", option: "revise", by: "user", via: "chat", quote: Q1 }, quoteMeta("msg_0743520001", Q1))
    accepted(u1, "chat answer D-1")
    expect(u1.decision).toMatchObject({ id: "U1", by: "user" })
    expect(u1.request).toMatchObject({ status: "answered", answer: { option: "revise", via: "chat", attested: false, message: "msg_0743520001" } })
    const decisions = (await getMission(M, ["decisions"])).mission.decisions as S[]
    const d1 = decisions.find((d) => d.id === "U1")!
    expect(d1.provenance).toBe("chat")
    expect(String(d1.text)).toContain(Q1)
    // 07:46:02 D-2; 07:53:02 D-3 over the same rows without supersedes is refused
    accepted(await ask(M, "D-2", ["1", "2"]), "D-2")
    const pile = await ask(M, "D-3", ["1", "2", "25", "26", "27", "36"])
    refused(pile, "DECISION_REQUEST_OVERLAP", "D-3 piled on D-2")
    expect(pile.error?.details).toMatchObject({ overlap: ["D-2"], fix: "supersedes" })
    // with supersedes the old request is withdrawn in the same call
    const d3 = await ask(M, "D-3", ["1", "2", "25", "26", "27", "36"], { supersedes: ["D-2"] })
    accepted(d3, "D-3 supersedes D-2")
    expect(d3.superseded).toEqual(["D-2"])
    // 08:00:28 D-4 replaces D-3
    accepted(await ask(M, "D-4", ["1", "2", "25", "26", "27", "36"], { supersedes: ["D-3"] }), "D-4 supersedes D-3")
    expect(await openRequests(M)).toEqual(["D-4"])
    // a chat "approve" cannot approve the draft
    const qa = "ok approve the plan as it stands now"
    const chatApprove = await call("studio_mission_answer_decision", { mission: M, request: "D-4", option: "approve", by: "user", via: "chat", quote: qa }, quoteMeta("msg_0800590001", qa))
    refused(chatApprove, "CHAT_ANSWER_REFUSED", "chat approve of the draft")
    expect(reasonOf(chatApprove)).toBe("approval-by-chat")
    refused(await call("studio_mission_approve", { mission: M, decision: "U1" }), "APPROVAL_REQUEST_OPEN", "approve while D-4 is open")
    expect(await statusOf(M)).toBe("draft")
    // the end state: D-1 answered from chat, D-2 and D-3 withdrawn (superseded), exactly one open request
    const all = (await requestsOf(M)).map((x) => [x.id, x.status])
    expect(all).toEqual([
      ["D-1", "answered"],
      ["D-2", "withdrawn"],
      ["D-3", "withdrawn"],
      ["D-4", "open"],
    ])
    expect(await openRequests(M)).toEqual(["D-4"])
  }, 60_000)
})

// ── T10: render copies recorded only on the owner mission (02a T10, document 058) ──────────────────────────────────
// 1.3.6 fails this by construction: the vendored studio_render schema is additionalProperties: false with no
// `mission`/`row`, so the working mission cannot be named (SCHEMA_INVALID), and the copy was resolved from the
// document's owner only (matang row 12 got 26 entries; v2, rev-b, rev-c rows stayed `[]`, 02a T10 table).
describe("T10 replay: a render by working mission B of A's document is recorded on B", () => {
  const A = "2026-11-23_t10-kajian-matang"
  const B = "2026-11-23_t10-kajian-matang-v2"
  const MARKDOWN = ["# Kajian uji", "", "Pengukuran titik uji dicatat tiap bulan oleh tim lapangan.", "", "| Titik | Nilai |", "| --- | --- |", "| A | 1.250 |", ""].join("\n")
  let doc = ""
  const meta = (documentId: string) =>
    q((t) => {
      const r = t.get("SELECT d.doc_number, r.doc_rev, r.revision_no FROM document d JOIN revision r ON r.document_id = d.id AND r.revision_no = d.current_revision_no WHERE d.id = ?", [documentId]) as S
      return { docNumber: String(r.doc_number).replaceAll("/", "-"), docRev: String(r.doc_rev), revisionNo: Number(r.revision_no) }
    })
  const render = async (formats: string[], extra: S, m: S) => {
    const revisionNo = (await meta(doc)).revisionNo
    return call("studio_render", { documentId: doc, revisionNo, formats, ...extra }, m)
  }
  const deliverablesOf = async (m: string, id: string) => ((await rowOf(m, id)).deliverables ?? []) as S[]
  const filesIn = (dir: string) => (existsSync(dir) ? readdirSync(dir).sort() : [])

  test("A owns and renders; B (linked to the same root) edits and renders with mission B: the copy lands in docs/B/11_deliverables and on B's running row", async () => {
    // A: the owner mission creates the document and renders it; the copy is A's
    await draft(A, ["1"])
    await approvedByPerson(A, ["1"])
    accepted(await call("studio_mission_update_row", { mission: A, rows: [{ id: "1", status: "running" }] }), "A row 1 running")
    const created = await call("studio_document_create", { template: "datum-nota", mission: A, docKey: "row-1-kajian-sa-gsp", title: "Kajian SA" })
    accepted(created, "document_create by A")
    doc = String(created.documentId)
    accepted(await call("studio_chapter_import_markdown", { documentId: doc, chapterKey: "1", markdown: MARKDOWN, submit: true, baseRevisionNo: 1 }), "A import")
    const ra = await render(["docx", "pdf", "html"], {}, rootMeta())
    accepted(ra, "A render")
    expect(ra.verification?.overall).toBe("verified")
    expect(ra.projectCopy).toMatchObject({ ok: true, row: "1", recorded: true })
    const aFiles = await deliverablesOf(A, "1")
    expect(aFiles).toHaveLength(3)
    // A closes at this revision (T10: matang closed, the work moved to v2)
    writeOutput(A, "1")
    accepted(await call("studio_mission_update_row", { mission: A, rows: [{ id: "1", status: "done", note: "kajian rendered and verified" }] }), "A row 1 done")
    accepted(await call("studio_mission_set_status", { mission: A, to: "done" }), "A done")

    // B: another mission, linked to the same root session, works on A's document through a subagent
    await draft(B, ["1", "2", "3"])
    await approvedByPerson(B, ["1", "2", "3"])
    accepted(await call("studio_mission_update_row", { mission: B, rows: [{ id: "3", status: "running" }] }), "B row 3 running")
    const before = (await meta(doc)).revisionNo
    accepted(await sub("studio_chapter_import_markdown", { documentId: doc, chapterKey: "1", markdown: MARKDOWN.replace("1.250", "1.251"), submit: true, baseRevisionNo: before }), "B edits A's document")
    const second = await meta(doc)
    expect(second.revisionNo).toBeGreaterThan(before)
    const rb = await render(["docx", "pdf", "html"], { mission: B }, subMeta)
    accepted(rb, "B render with mission B")
    expect(rb.verification?.overall).toBe("verified")
    expect(rb.projectCopy).toMatchObject({ ok: true, mission: B, row: "3", recorded: true })
    const dest = path.join(PROJECT, "docs", B, "11_deliverables")
    const names = ["docx", "html", "pdf"].map((e) => `${second.docNumber} Rev ${second.docRev}.${String(second.revisionNo).padStart(3, "0")}.${e}`)
    expect(filesIn(dest)).toEqual(names)
    const bFiles = await deliverablesOf(B, "3")
    expect(bFiles.map((f) => f.path).sort()).toEqual(names.map((n) => `docs/${B}/11_deliverables/${n}`))
    for (const f of bFiles) expect(createHash("sha256").update(readFileSync(path.join(PROJECT, f.path))).digest("hex")).toBe(f.sha256)
    expect(rb._text).toContain(`  mission: ${B} row 3`)
    // the link row the 1.3.6 store never had for a non-owner mission
    const link = await q((t) => t.all("SELECT mission_id, row_id, revision_no FROM mission_document WHERE document_id = ? AND mission_id = ?", [doc, B]) as S[])
    expect(link).toEqual([{ mission_id: B, row_id: "3", revision_no: second.revisionNo }])
    // A's row and A's folder are untouched by B's render
    expect(await deliverablesOf(A, "1")).toEqual(aFiles)
    expect(filesIn(path.join(PROJECT, "docs", A, "11_deliverables"))).toHaveLength(3)
    // the root renders again without naming a mission: the owner A is done, so the linked running mission B gets it
    const again = await render(["docx", "pdf", "html"], {}, rootMeta())
    expect(again.projectCopy).toMatchObject({ ok: true, mission: B, recorded: true })
    expect(await deliverablesOf(A, "1")).toEqual(aFiles)
  }, 240_000)

  // Row 66 (D1 finalFiles, spec D 3.7): B's mission head names the copy of the latest revision, one per format, by
  // absolute path; A's older copies are not B's final files. (Row 66 landed finalFilesOf while this row ran.)
  test("finalFiles: B's studio_mission_get names the latest copy by absolute path, one per format (row 66)", async () => {
    const got = await getMission(B, ["rows", "deliverables"])
    const second = await meta(doc)
    const name = `${second.docNumber} Rev ${second.docRev}.${String(second.revisionNo).padStart(3, "0")}`
    const finals = ((got.finalFiles ?? []) as S[]).map((f) => [f.format, f.revisionNo, f.path, f.absolutePath]).sort()
    expect(finals).toEqual(
      ["DOCX", "HTML", "PDF"].map((fmt) => {
        const rel = `docs/${B}/11_deliverables/${name}.${fmt.toLowerCase()}`
        return [fmt, second.revisionNo, rel, path.join(PROJECT, rel)]
      }),
    )
    for (const f of got.finalFiles as S[]) expect(existsSync(f.absolutePath)).toBe(true)
  })
})

// ── T11: the revision letter stays A (02a T11, document 058, rev-b 13:08) ───────────────────────────────────────────
// 1.3.6 fails this by construction: the request tool has no `docRevIssue` shorthand (SCHEMA_INVALID), a doc_rev_issue
// context line from rev-b was refused because the document belongs to matang (owner-only rule, doc-rev-issue.ts:159),
// nothing kept rev-b open while the letter stayed A (it closed 13:20:34 at Rev A; 110 of 110 revisions are letter A).
describe("T11 replay: Rev B is asked from the working mission, issued by the person, and the mission closes after it", () => {
  const MATANG = "2026-11-23_t11-kajian-matang"
  const REV_B = "2026-11-23_t11-kajian-matang-rev-b"
  const sections = [{ heading: "Pendahuluan", blocks: ["Paragraf pembuka sintetis alfa bravo charlie."] }]
  let doc = ""
  const current = (documentId: string) =>
    q((t) => t.get("SELECT r.id, r.doc_rev, r.revision_no FROM document d JOIN revision r ON r.document_id = d.id AND r.revision_no = d.current_revision_no WHERE d.id = ?", [documentId]) as { id: string; doc_rev: string; revision_no: number })
  /**
   * "Issued" = a verified PDF and release PASS. The verified render goes through studio_render (bridge stub); release
   * PASS is the one precondition written to the store, because no host tool sets it without the real release lint.
   */
  async function issueCurrent(documentId: string, m: S) {
    const cur = await current(documentId)
    const r = await call("studio_render", { documentId, revisionNo: cur.revision_no, formats: ["docx", "pdf", "html"] }, m)
    accepted(r, `render ${cur.doc_rev}.${cur.revision_no}`)
    expect(r.verification?.overall).toBe("verified")
    await q((t) => t.run("UPDATE revision SET release_status = 'PASS' WHERE id = ?", [cur.id]))
  }

  test("rev-b files Rev B; chat and controller approvals are refused; the person's approve writes B; rev-b closes only after B is issued", async () => {
    // matang owns document 058 at Rev A (issued) and closes
    await draft(MATANG, ["1"])
    await approvedByPerson(MATANG, ["1"])
    accepted(await call("studio_mission_update_row", { mission: MATANG, rows: [{ id: "1", status: "running" }] }), "matang row 1 running")
    const w = await call("studio_write", { mission: MATANG, docKey: "row-1-kajian-sa-gsp", template: "datum-nota", meta: META, sections })
    accepted(w, "studio_write by matang")
    doc = String(w.documentId)
    expect((await current(doc)).doc_rev).toBe("A")
    await issueCurrent(doc, rootMeta())
    writeOutput(MATANG, "1")
    accepted(await call("studio_mission_update_row", { mission: MATANG, rows: [{ id: "1", status: "done", note: "kajian issued at Rev A" }] }), "matang row 1 done")
    accepted(await call("studio_mission_set_status", { mission: MATANG, to: "done" }), "matang done")

    // rev-b: the follow-up mission of the same document (parent matang), approved by the person, its row done
    await draft(REV_B, ["1"], { parent: MATANG })
    await approvedByPerson(REV_B, ["1"])
    await rowDone(REV_B, "1")
    // 13:08:11 the 1.3.6 path: setting the letter directly is the person's only
    const set = await sub("studio_document_structure", { documentId: doc, op: "setMeta", baseRevisionNo: (await current(doc)).revision_no, meta: { rev: "B" }, change: CHANGE })
    expect(JSON.stringify(set)).toContain("DOC_REV_PERSON_ONLY")
    // the 1.3.7 path: the working mission files the issue-letter request itself
    const filed = await call("studio_mission_request_decision", { mission: REV_B, request: { docRevIssue: { letter: "B" } } })
    accepted(filed, "rev-b files Rev B")
    expect(filed.docRevIssue).toMatchObject({ filed: true, documentId: doc, from: "A", to: "B", targetRev: "B" })
    const req = String(filed.docRevIssue.request.id)
    // rev-b cannot close while the request is open
    const early = await call("studio_mission_set_status", { mission: REV_B, to: "done" })
    refused(early, "DOC_REV_TARGET_OPEN", "close with Rev B asked")
    expect(early.error?.details).toMatchObject({ target: "B", reason: "request-open", request: req })
    // a chat answer and a controller answer never change the letter
    const qb = "ya naikkan ke Rev B sekarang juga"
    refused(await call("studio_mission_answer_decision", { mission: REV_B, request: req, option: "approve", by: "user", via: "chat", quote: qb }, quoteMeta("msg_1308110001", qb)), "DOC_REV_PERSON_ONLY", "chat approve of Rev B")
    refused(await call("studio_mission_answer_decision", { mission: REV_B, request: req, option: "approve", by: "controller", decisionId: "C9" }), "DOC_REV_PERSON_ONLY", "controller approve of Rev B")
    expect((await current(doc)).doc_rev).toBe("A")
    expect(await openRequests(REV_B)).toEqual([req])
    // the person approves on the card: letter B is written from rev-b's request
    const p = await personAnswer(REV_B, req, "approve", "U2")
    accepted(p, "person approves Rev B")
    expect(p.docRevIssue).toMatchObject({ outcome: "written", documentId: doc, from: "A", to: "B" })
    expect((await current(doc)).doc_rev).toBe("B")
    // letter B exists but is not issued yet: still not closable
    const notIssued = await call("studio_mission_set_status", { mission: REV_B, to: "done" })
    refused(notIssued, "DOC_REV_TARGET_OPEN", "close before B is issued")
    expect(reasonOf(notIssued)).toBe("not-issued")
    expect(await statusOf(REV_B)).toBe("running")
    // B is issued (Final, release PASS): rev-b closes
    await issueCurrent(doc, rootMeta())
    accepted(await call("studio_mission_set_status", { mission: REV_B, to: "done" }), "rev-b done after B issued")
    expect(await statusOf(REV_B)).toBe("done")
  }, 240_000)
})
