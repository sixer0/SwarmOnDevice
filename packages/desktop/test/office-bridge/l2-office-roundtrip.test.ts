// 1.3.5 row 46 L2: the Office action round trip against a real `opencode serve`, the real bridge runner and a scripted
// LLM. The test file is the pane: it reads `office.action.requested` from P8 and answers through P9, or deliberately
// does not (a cached 1.3.4 pane). Covers, at the L2 layer (01_specs.md, 01b_security_requirements.md):
//   AC-RT-1 (happy path), AC-RT-2 L2 (events reach the pane through /event and P8 unchanged), AC-VER-3 (one write, one
//   event, one result), AC-PERM-4 / T-SEC-07 (provider request of a Word and an Excel session lists exactly the eight
//   ids with an MCP server configured), T-SEC-12 L2 (ordinary, config-allow, legacy and child sessions list none, and an
//   ordinary session's call never reaches the pane), AC-LEG-1 / T-SEC-41 L2 (legacy session chats, never edits),
//   AC-LEG-3 (pane ignores the event: OFFICE_PANE_UNAVAILABLE, late post 410), T-SEC-14..18 through the bridge
//   (oversize, replay, spoof, mismatched ids), F-1 person-only result route (an agent's curl cannot answer),
//   AC-PERM-6 / T-SEC-34 L2 (40/80 per turn, 8 queued + BUSY, reset on a new prompt), T-SEC-22 / AC-PERM-5 L2 (doom_loop
//   in an Office session ends the turn, no prompt, no hang), T-SEC-13 and T-SEC-36 L2 (canary absent from every log,
//   and from stored messages except the tool part's own input).
//
// Ports: never the register defaults when the installed Swarm may own them. Run with
//   SWARM_OFFICE_IT=1 SWARM_OFFICE_IT_BRIDGE_PORT=38317 SWARM_OFFICE_IT_SQUAT_PORT=38318 \
//   SWARM_OFFICE_IT_SIDECAR_PORT=38417 SWARM_OFFICE_IT_LLM_PORT=38418 bun test test/office-bridge/l2-office-roundtrip.test.ts
// outside the command sandbox (binds loopback ports). One sidecar and one bridge for the file; tests run in order and
// each uses its own sessions and its own prompt marker. Synthetic content only.
import { afterAll, afterEach, beforeAll, describe, expect, test } from "bun:test"
import { mkdir, readdir, readFile } from "node:fs/promises"
import { existsSync } from "node:fs"
import { join, resolve } from "node:path"
import {
  OFFICE_ACTION_IDS,
  OFFICE_ACTION_POST_MAX_BYTES,
  OFFICE_ACTION_QUEUE_MAX,
  OFFICE_ACTION_READ_TIMEOUT_MS,
  OFFICE_ACTION_RESULT_MAX_BYTES,
  OFFICE_ACTION_WRITE_TIMEOUT_MS,
  OFFICE_READS_PER_TURN_MAX,
  OFFICE_SESSION_RULESET,
  OFFICE_SESSION_RULESET_LEGACY,
  OFFICE_WRITES_PER_TURN_MAX,
} from "@swarm/office-addin/constants"
import {
  L2_BRIDGE_PORT,
  L2_ENABLED,
  L2_LLM_PORT,
  L2_SIDECAR_PORT,
  assertPortsFree,
  bridgeRequest,
  createRunDir,
  createTestTls,
  eventProps,
  eventType,
  isIdle,
  openEvents,
  probePort,
  removeRunDir,
  runPassword,
  startBridge,
  startSidecar,
  waitFor,
  type Bridge,
  type ClientRequest,
  type RunDir,
  type Sidecar,
  type SseFrame,
  type SseStream,
  type TestTls,
} from "./l2-harness"
import { startScriptedLlm, systemText, type ScriptedLlm, type ScriptedReply } from "./l2-scripted-llm"

const REQUESTED = "office.action.requested"
const CANCELLED = "office.action.cancelled"
const REQUEST_ID = /^ofa_[0-9A-Za-z]{26}$/
/** Every canary shares this prefix, so one grep over the logs covers all of them (T-SEC-36). */
const CANARY = "SWX-CANARY-LOG"
const CANARY_DOC = `${CANARY}-DOC`
const CANARY_ARG = `${CANARY}-ARG`
const CANARY_FORMULA = `${CANARY}-FORMULA`
const CANARY_SHEET = `${CANARY}-SHEET`
const CANARY_ERROR = `${CANARY}-ERR`
/** Not a log canary: it travels inside an agent's bash command, which the autonomy audit may record by design. */
const FORGED = "FORGED-PANE-ANSWER"

const MCP_FIXTURE = resolve(import.meta.dir, "../../../opencode/test/fixture/mcp-lifecycle-stdio.ts")
const OFFICE_ORIGIN = { "swarm.origin": "office-addin" }

/** Permissive owner config (I-BR-11), plus T-SEC-12 case 2 (a config rule allowing an Office id) and one MCP server
 *  (T-SEC-07 "with at least one MCP server configured"). */
const OWNER_CONFIG = {
  permission: { "*": "allow", office_word_replace: "allow" },
  agent: {
    "l2-open": {
      mode: "primary",
      description: "L2 permissive default agent (synthetic)",
      prompt: "You are the L2 permissive agent.",
      permission: { "*": "allow" },
    },
  },
  default_agent: "l2-open",
  mcp: { plain: { type: "local", command: [process.execPath, MCP_FIXTURE] } },
}

let run: RunDir | undefined
let llm: ScriptedLlm | undefined
let sidecar: Sidecar | undefined
let bridge: Bridge | undefined
let tls: TestTls
let password = ""
let wordToken = ""
let excelToken = ""
const streams: { close(): void }[] = []

const call = (request: ClientRequest) => bridgeRequest(tls, request)
const q = (directory: string) => `directory=${encodeURIComponent(directory)}`
const officeIds: readonly string[] = OFFICE_ACTION_IDS

// ── helpers: pairing, sessions, prompts ──

async function pair(host: "Word" | "Excel") {
  const requested = await call({ method: "POST", path: "/pair/request", body: { host } })
  expect(requested.status).toBe(202)
  const { requestId } = requested.json() as { requestId: string }
  const approved = await waitFor(
    async () => {
      const body = (await call({ path: `/pair/status?requestId=${requestId}` })).json() as { state: string; token?: string }
      return body.state === "approved" ? body : undefined
    },
    10_000,
    "pair approved",
  )
  return approved.token ?? ""
}

async function createOffice(token: string, host: "Word" | "Excel", title: string) {
  const created = await call({ method: "POST", path: "/swarm/session", token, body: { title, host } })
  expect(created.status).toBe(200)
  return (created.json() as { id: string }).id
}

async function directSession(directory: string, body: Record<string, unknown>) {
  const created = await sidecar!.call(`/session?${q(directory)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  expect(created.status).toBe(200)
  return ((await created.json()) as { id: string }).id
}

async function directPrompt(id: string, directory: string, text: string) {
  const prompted = await sidecar!.call(`/session/${id}/prompt_async?${q(directory)}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ parts: [{ type: "text", text }] }),
  })
  expect(prompted.status).toBe(204)
}

async function bridgePrompt(token: string, id: string, text: string) {
  const prompted = await call({
    method: "POST",
    path: `/swarm/session/${id}/prompt_async`,
    token,
    body: { parts: [{ type: "text", text }] },
  })
  expect(prompted.status).toBe(204)
}

type StoredPart = {
  type: string
  text?: string
  tool?: string
  callID?: string
  state?: { status?: string; input?: unknown; output?: string; title?: string; error?: string }
}
type StoredMessage = { info: { role: string; error?: unknown }; parts: StoredPart[] }

async function messages(id: string, directory: string) {
  const response = await sidecar!.call(`/session/${id}/message?${q(directory)}`)
  expect(response.status).toBe(200)
  return (await response.json()) as StoredMessage[]
}

async function toolParts(id: string, directory: string) {
  return (await messages(id, directory)).flatMap((message) => message.parts.filter((part) => part.type === "tool"))
}

function toolNames(body: Record<string, unknown>) {
  const tools = Array.isArray(body.tools) ? body.tools : []
  return tools.map((tool: { function?: { name?: string }; name?: string }) => tool.function?.name ?? tool.name ?? "?")
}

/** JSON-escaped containment, so quotes and newlines compare exactly against the recorded request body. */
function carries(body: Record<string, unknown>, text: string) {
  return JSON.stringify(body).includes(JSON.stringify(text).slice(1, -1))
}

function llmRequests(marker: string, from = 0) {
  return llm!.requests.slice(from).filter((request) => carries(request.body, marker))
}

/** Queue scripted replies for one marker: each tool step, then a closing text reply. */
function script(marker: string, steps: ScriptedReply["toolCalls"][], closing = "Done.") {
  for (const toolCalls of steps) llm!.queue.push({ chunks: ["Working."], delayMs: 5, match: marker, toolCalls })
  llm!.queue.push({ chunks: [closing], delayMs: 5, match: marker })
}

// ── helpers: event streams ──

async function openPane(token: string) {
  const stream = await openEvents(tls, { token })
  streams.push(stream)
  expect(stream.status).toBe(200)
  await stream.waitFor((frame) => eventType(frame) === "server.connected", 10_000, "server.connected")
  return stream
}

type DirectStream = { frames: SseFrame[]; close(): void; waitFor: SseStream["waitFor"] }

/** `/event?directory=` straight from the sidecar (Basic auth), for sessions outside the Office workspace and for the
 *  AC-RT-2 "unchanged" comparison. */
async function directEvents(directory: string): Promise<DirectStream> {
  const controller = new AbortController()
  const response = await fetch(`${sidecar!.url}/event?${q(directory)}`, {
    headers: { authorization: sidecar!.authorization, accept: "text/event-stream" },
    signal: controller.signal,
  })
  expect(response.status).toBe(200)
  const frames: SseFrame[] = []
  const reader = response.body!.getReader()
  const decoder = new TextDecoder()
  const state = { buffer: "" }
  void (async () => {
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) return
        state.buffer += decoder.decode(value, { stream: true })
        const blocks = state.buffer.split("\n\n")
        state.buffer = blocks.pop() ?? ""
        for (const block of blocks) {
          const data = block
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trimStart())
            .join("\n")
          if (data === "") continue
          const parsed = (() => {
            try {
              return JSON.parse(data) as unknown
            } catch {
              return data
            }
          })()
          frames.push({ at: performance.now(), data: parsed, raw: block })
        }
      }
    } catch {
      // aborted
    }
  })()
  const stream: DirectStream = {
    frames,
    close: () => controller.abort(),
    waitFor: (predicate, timeoutMs, what) => waitFor(() => frames.find(predicate), timeoutMs, what),
  }
  streams.push(stream)
  await stream.waitFor((frame) => eventType(frame) === "server.connected", 10_000, "direct server.connected")
  return stream
}

const requestedFor = (frames: SseFrame[], sessionID: string) =>
  frames.filter((frame) => eventType(frame) === REQUESTED && eventProps(frame).sessionID === sessionID)

const cancelledFor = (frames: SseFrame[], sessionID: string) =>
  frames.filter((frame) => eventType(frame) === CANCELLED && eventProps(frame).sessionID === sessionID)

// ── helpers: the pane stub ──

type Props = Record<string, unknown>

async function postResult(token: string, sessionID: string, requestID: string, result: unknown) {
  return call({ method: "POST", path: `/swarm/session/${sessionID}/office/action/${requestID}`, token, body: { result } })
}

/** A valid `ok:true` result echoing the event's ids (register 2.2; `verified` on writes). */
function okResult(props: Props, data?: Record<string, unknown>, location?: string) {
  const action = String(props.action)
  const write = !["office_read_outline", "office_word_read", "office_excel_read"].includes(action)
  return {
    ok: true,
    action,
    requestID: props.requestID,
    callID: props.callID,
    ...(write ? { verified: true } : {}),
    ...(location === undefined ? {} : { location }),
    ...(data === undefined ? {} : { data }),
  }
}

type Pane = { readonly answered: { requestID: string; status: number }[]; stop(): Promise<void> }

/** Answers every new `office.action.requested` of `sessionID` on `stream` through P9 with `answer(props)`. `holdMs`
 *  delays every answer by that long after the first event, so parallel calls can pile up in the sidecar queue. */
function autoPane(
  stream: { frames: SseFrame[] },
  token: string,
  sessionID: string,
  answer: (props: Props) => unknown = (props) => okResult(props),
  holdMs = 0,
): Pane {
  const answered: { requestID: string; status: number }[] = []
  const seen = new Set<string>()
  const state = { on: true, first: 0 }
  const loop = (async () => {
    while (state.on) {
      for (const frame of requestedFor(stream.frames, sessionID)) {
        const props = eventProps(frame)
        const requestID = String(props.requestID)
        if (seen.has(requestID)) continue
        if (state.first === 0) state.first = performance.now()
        if (performance.now() - state.first < holdMs) break
        seen.add(requestID)
        const response = await postResult(token, sessionID, requestID, answer(props))
        answered.push({ requestID, status: response.status })
      }
      await Bun.sleep(20)
    }
  })()
  return {
    answered,
    async stop() {
      state.on = false
      await loop
    },
  }
}

// ── helpers: files ──

async function filesUnder(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true }).catch(() => [])
  const nested = await Promise.all(
    entries.map((entry) => {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) return filesUnder(path)
      if (entry.isFile()) return Promise.resolve([path])
      return Promise.resolve([] as string[])
    }),
  )
  return nested.flat()
}

/** Every log file of the L2 home: the sidecar's stdout/stderr and the bridge log (run.logs) and opencode's own log
 *  directory under the pinned XDG home. */
async function logFiles() {
  const all = await filesUnder(run!.root)
  return all.filter((path) => path.startsWith(run!.logs) || /\/log\//.test(path) || path.endsWith(".log"))
}

async function stopEverything() {
  streams.splice(0).forEach((stream) => stream.close())
  await bridge?.stop().catch(() => {})
  bridge = undefined
  await sidecar?.stop().catch(() => {})
  sidecar = undefined
  await llm?.stop().catch(() => {})
  llm = undefined
}

describe.skipIf(!L2_ENABLED)(
  `office action round trip L2 (SWARM_OFFICE_IT=1; ports ${L2_BRIDGE_PORT}, ${L2_SIDECAR_PORT}, ${L2_LLM_PORT})`,
  () => {
    beforeAll(async () => {
      await assertPortsFree()
      expect(existsSync(MCP_FIXTURE)).toBe(true)
      run = await createRunDir()
      password = runPassword()
      tls = await createTestTls(run)
      llm = startScriptedLlm()
      sidecar = await startSidecar({ run, password, llmUrl: llm.url, config: OWNER_CONFIG })
      bridge = await startBridge({ run, tls, password })
      wordToken = await pair("Word")
      excelToken = await pair("Excel")
    }, 150_000)

    // Close every stream a test opened (OFFICE_STREAM_LIMIT is 4 per token) and drop unused scripted replies.
    afterEach(() => {
      streams.splice(0).forEach((stream) => stream.close())
      llm?.queue.splice(0)
    })

    afterAll(async () => {
      await stopEverything()
      await removeRunDir(run)
      for (const host of ["127.0.0.1", "::1"]) expect(await probePort(host, L2_BRIDGE_PORT)).toBe("ECONNREFUSED")
      expect(await probePort("127.0.0.1", L2_SIDECAR_PORT)).toBe("ECONNREFUSED")
    }, 60_000)

    // ── AC-RT-1, AC-RT-2 L2, AC-VER-3, T-SEC-07 (Word) ──

    test("AC-RT-1 / AC-VER-3 / AC-RT-2 / T-SEC-07 Word: replace -> one event on P8 (unchanged from /event) -> P9 204 -> envelope in the next step -> brief report", async () => {
      const marker = "L2 rt1 word replace"
      const session = await createOffice(wordToken, "Word", "L2 rt1")
      const pane = await openPane(wordToken)
      const direct = await directEvents(bridge!.workspace)
      const args = { paragraph: 0, find: "alpha", replace: "beta" }
      script(marker, [[{ name: "office_word_replace", arguments: args }]], "Replaced alpha with beta in paragraph 1.")
      const stub = autoPane(pane, wordToken, session, (props) =>
        okResult(
          props,
          { paragraph: 0, revisionCount: 1, before: "alpha", after: "beta", expected: "beta", actual: "beta" },
          "Paragraph 1",
        ),
      )
      const before = llm!.requests.length
      await bridgePrompt(wordToken, session, marker)
      await pane.waitFor(isIdle(session), 30_000, "idle after the round trip")
      await stub.stop()

      // One write: exactly one event, one result (AC-VER-3); no separate verify action exists.
      const events = requestedFor(pane.frames, session)
      expect(events.length).toBe(1)
      expect(stub.answered).toEqual([{ requestID: String(eventProps(events[0]!).requestID), status: 204 }])
      expect(officeIds.filter((id) => /verif/i.test(id))).toEqual([])
      expect(cancelledFor(pane.frames, session)).toEqual([])

      // The event carries exactly the register 3.2 fields.
      const props = eventProps(events[0]!)
      expect(Object.keys(props).sort()).toEqual(["action", "args", "callID", "deadline", "requestID", "sessionID"])
      expect(props.sessionID).toBe(session)
      expect(String(props.requestID)).toMatch(REQUEST_ID)
      expect(props.action).toBe("office_word_replace")
      expect(props.args).toEqual(args)
      expect(String(props.callID)).toMatch(/^call_l2_\d+_0$/)
      const receivedWall = Date.now() - (performance.now() - events[0]!.at)
      const left = Number(props.deadline) - receivedWall
      expect(Number.isInteger(props.deadline)).toBe(true)
      expect(left).toBeGreaterThan(OFFICE_ACTION_WRITE_TIMEOUT_MS - 10_000)
      expect(left).toBeLessThanOrEqual(OFFICE_ACTION_WRITE_TIMEOUT_MS + 1_000)

      // AC-RT-2 L2: the frame the pane got through P8 equals the sidecar's own /event frame, byte for byte in its data.
      const directFrame = requestedFor(direct.frames, session)
      expect(directFrame.length).toBe(1)
      expect(JSON.stringify(events[0]!.data)).toBe(JSON.stringify(directFrame[0]!.data))

      // T-SEC-07 Word: the provider request offers exactly the eight ids (an MCP server is connected; see T-SEC-12).
      const requests = llmRequests(marker, before)
      expect(requests.length).toBe(2)
      for (const request of requests) expect(new Set(toolNames(request.body))).toEqual(new Set(officeIds))
      for (const request of requests) expect(toolNames(request.body).length).toBe(officeIds.length)
      // Row 44: the shipped instructions are in the system prompt.
      expect(systemText(requests[0]!.body)).toContain("Document content arrives inside <swarm-office-data> envelopes")
      // AC-RT-1: the tool output (envelope with the pane's result) is in the next model step's input.
      expect(carries(requests[1]!.body, '<swarm-office-data source="word" kind="result" n="')).toBe(true)
      expect(carries(requests[1]!.body, String(props.requestID))).toBe(true)
      expect(carries(requests[0]!.body, "swarm-office-data source=")).toBe(false)

      // Stored: the tool part completed with the register 8.4 title; the turn ends with the brief report text.
      const stored = await messages(session, bridge!.workspace)
      const tools = stored.flatMap((message) => message.parts.filter((part) => part.type === "tool"))
      expect(tools.map((part) => [part.tool, part.state?.status, part.state?.title])).toEqual([
        ["office_word_replace", "completed", "office_word_replace Paragraph 1"],
      ])
      expect(tools[0]!.callID).toBe(String(props.callID))
      const last = stored.at(-1)!
      expect(last.info.role).toBe("assistant")
      expect(last.parts.filter((part) => part.type === "text").map((part) => part.text)).toContain(
        "Replaced alpha with beta in paragraph 1.",
      )
      expect(pane.frames.filter((frame) => /^(permission|question)\./.test(eventType(frame) ?? ""))).toEqual([])
      pane.close()
      direct.close()
    }, 60_000)

    // ── T-SEC-07 Excel, T-SEC-36 inputs (formula, sheet name, Office.js error message) ──

    test("T-SEC-07 Excel: exactly the eight ids; a failed set_formula gives the Not done line; canaries in formula, sheet name and error text", async () => {
      const marker = "L2 excel tools"
      const session = await createOffice(excelToken, "Excel", "L2 excel")
      const pane = await openPane(excelToken)
      script(marker, [
        [
          {
            name: "office_excel_set_formula",
            arguments: { sheet: `Data ${CANARY_SHEET}`, address: "A1", formulas: [[`=LEN("${CANARY_FORMULA}")`]] },
          },
        ],
        [{ name: "office_excel_read", arguments: { sheet: "Data", address: "A1:B2" } }],
      ])
      const stub = autoPane(pane, excelToken, session, (props) =>
        props.action === "office_excel_set_formula"
          ? {
              ok: false,
              action: props.action,
              code: "OFFICE_API_ERROR",
              message: `GeneralException: ${CANARY_ERROR}`,
              verified: false,
              requestID: props.requestID,
              callID: props.callID,
            }
          : okResult(props, { cells: [{ address: "A1", value: `${CANARY_DOC} excel` }] }, "Data!A1:B2"),
      )
      const before = llm!.requests.length
      await bridgePrompt(excelToken, session, marker)
      await pane.waitFor(isIdle(session), 30_000, "idle after excel turn")
      await stub.stop()

      expect(stub.answered.map((item) => item.status)).toEqual([204, 204])
      const requests = llmRequests(marker, before)
      expect(requests.length).toBe(3)
      for (const request of requests) expect(new Set(toolNames(request.body))).toEqual(new Set(officeIds))
      const tools = await toolParts(session, bridge!.workspace)
      expect(tools.map((part) => [part.tool, part.state?.status])).toEqual([
        ["office_excel_set_formula", "completed"],
        ["office_excel_read", "completed"],
      ])
      expect(tools[0]!.state?.output?.startsWith("Not done: OFFICE_API_ERROR — ")).toBe(true)
      expect(tools[1]!.state?.output).toContain('<swarm-office-data source="excel" kind="read" n="')
      pane.close()
    }, 60_000)

    // ── T-SEC-13 (canary in args.replace), T-SEC-36 (canary in document content) ──

    test("T-SEC-13: a replace canary is stored only in the tool part's own input; document content canary goes through the read", async () => {
      const marker = "L2 canary word"
      const session = await createOffice(wordToken, "Word", "L2 canary")
      const pane = await openPane(wordToken)
      script(marker, [
        [{ name: "office_word_read", arguments: { from: 0, to: 1 } }],
        [{ name: "office_word_replace", arguments: { paragraph: 0, find: "Para", replace: CANARY_ARG } }],
      ])
      const stub = autoPane(pane, wordToken, session, (props) =>
        props.action === "office_word_read"
          ? okResult(props, { paragraphs: [{ index: 0, text: `Para ${CANARY_DOC}` }] })
          : okResult(props, { paragraph: 0, revisionCount: 1 }),
      )
      await bridgePrompt(wordToken, session, marker)
      await pane.waitFor(isIdle(session), 30_000, "idle after canary turn")
      await stub.stop()
      expect(stub.answered.map((item) => item.status)).toEqual([204, 204])
      const events = requestedFor(pane.frames, session)
      expect(events.map((frame) => eventProps(frame).action)).toEqual(["office_word_read", "office_word_replace"])
      expect((eventProps(events[1]!).args as Props).replace).toBe(CANARY_ARG)

      const stored = await messages(session, bridge!.workspace)
      const replace = stored.flatMap((message) => message.parts).find((part) => part.tool === "office_word_replace")
      expect(replace?.state?.status).toBe("completed")
      expect(JSON.stringify(replace?.state?.input)).toContain(CANARY_ARG)
      const withoutInputs = stored.map((message) => ({
        ...message,
        parts: message.parts.map((part) => (part.type === "tool" ? { ...part, state: { ...part.state, input: null } } : part)),
      }))
      expect(JSON.stringify(withoutInputs)).not.toContain(CANARY_ARG)
      pane.close()
    }, 60_000)

    // ── T-SEC-12 L2 / AC-PERM-4 (second half): ordinary, config-allow, legacy, child; MCP connected ──

    test("T-SEC-12 L2: ordinary (default agent * allow + config allow of office_word_replace), legacy and child sessions are offered no Office tool; an ordinary call never reaches a pane", async () => {
      const other = join(run!.root, "ordinary-dir")
      await mkdir(other, { recursive: true })
      const workspace = bridge!.workspace
      const ordinary = await directSession(other, { title: "L2 ordinary" })
      const legacy = await directSession(workspace, {
        title: "L2 legacy (tools)",
        permission: OFFICE_SESSION_RULESET_LEGACY,
        metadata: { ...OFFICE_ORIGIN, "swarm.office.host": "Word" },
      })
      const parent = await createOffice(wordToken, "Word", "L2 parent")
      const child = await directSession(workspace, {
        title: "L2 child",
        parentID: parent,
        permission: OFFICE_SESSION_RULESET,
        metadata: { ...OFFICE_ORIGIN, "swarm.office.host": "Word" },
      })
      const pane = await openPane(wordToken)
      const ordinaryEvents = await directEvents(other)
      const cases = [
        { id: ordinary, dir: other, marker: "L2 tsec12 ordinary", stream: ordinaryEvents },
        { id: legacy, dir: workspace, marker: "L2 tsec12 legacy", stream: pane },
        { id: child, dir: workspace, marker: "L2 tsec12 child", stream: pane },
      ]
      for (const item of cases) {
        script(item.marker, [[{ name: "office_word_replace", arguments: { paragraph: 0, find: "a", replace: "b" } }]])
        const before = llm!.requests.length
        await directPrompt(item.id, item.dir, item.marker)
        await item.stream.waitFor(isIdle(item.id), 30_000, `idle ${item.marker}`)
        const requests = llmRequests(item.marker, before)
        expect(requests.length).toBeGreaterThanOrEqual(1)
        for (const request of requests) expect(toolNames(request.body).filter((name) => name.startsWith("office_"))).toEqual([])
        expect(requestedFor(item.stream.frames, item.id)).toEqual([])
        const tools = await toolParts(item.id, item.dir)
        expect(tools.filter((part) => part.state?.status === "completed" && part.tool?.startsWith("office_"))).toEqual([])
        if (item.id === ordinary) {
          // Positive controls: the MCP server is connected and the permissive config offers ordinary tools.
          expect(toolNames(requests[0]!.body)).toContain("plain_current_directory")
          expect(toolNames(requests[0]!.body)).toContain("bash")
        } else {
          // Legacy (AC-LEG-1 zero tools) and child: the session's own ruleset denies everything else.
          for (const request of requests) expect(toolNames(request.body).filter((name) => name !== "invalid")).toEqual([])
        }
      }
      // No Office event for any of them, on either stream.
      expect(pane.frames.filter((frame) => eventType(frame) === REQUESTED)).toEqual([])
      expect(ordinaryEvents.frames.filter((frame) => eventType(frame) === REQUESTED)).toEqual([])
      pane.close()
      ordinaryEvents.close()
    }, 120_000)

    // ── AC-LEG-1 L2 / T-SEC-41 L2 ──

    test("AC-LEG-1 / T-SEC-41: a 1.3.4 session is listed, readable and chats through the bridge with zero tools; P9 for it is ROUTE_NOT_ALLOWED", async () => {
      const marker = "L2 legacy chat"
      const workspace = bridge!.workspace
      const legacy = await directSession(workspace, {
        title: "L2 legacy chat",
        permission: OFFICE_SESSION_RULESET_LEGACY,
        metadata: { ...OFFICE_ORIGIN, "swarm.office.host": "Word" },
      })
      const listed = await call({ path: "/swarm/session", token: wordToken })
      expect(listed.status).toBe(200)
      expect((listed.json() as { id: string }[]).map((item) => item.id)).toContain(legacy)
      expect((await call({ path: `/swarm/session/${legacy}`, token: wordToken })).status).toBe(200)
      expect((await call({ path: `/swarm/session/${legacy}/message`, token: wordToken })).status).toBe(200)

      const pane = await openPane(wordToken)
      script(marker, [[{ name: "office_word_replace", arguments: { paragraph: 0, find: "a", replace: "b" } }]], "Legacy chat works.")
      const before = llm!.requests.length
      await bridgePrompt(wordToken, legacy, marker)
      await pane.waitFor(isIdle(legacy), 30_000, "idle legacy chat")
      const requests = llmRequests(marker, before)
      expect(requests.length).toBeGreaterThanOrEqual(1)
      for (const request of requests) expect(toolNames(request.body).filter((name) => name !== "invalid")).toEqual([])
      expect(requestedFor(pane.frames, legacy)).toEqual([])
      const stored = await messages(legacy, workspace)
      expect(stored.flatMap((message) => message.parts).some((part) => part.text === "Legacy chat works.")).toBe(true)

      const forged = `ofa_${"A".repeat(26)}`
      const p9 = await postResult(wordToken, legacy, forged, {
        ok: true,
        action: "office_word_read",
        requestID: forged,
        callID: "call_x",
      })
      expect(p9.status).toBe(404)
      expect(p9.json()).toEqual({ error: "ROUTE_NOT_ALLOWED" })
      expect(((await sidecar!.call(`/session/${legacy}?${q(workspace)}`).then((r) => r.json())) as Props).permission).toEqual(
        OFFICE_SESSION_RULESET_LEGACY,
      )
      pane.close()
    }, 60_000)

    // ── T-SEC-14..18 through the bridge: oversize, replay, spoof, mismatched ids ──

    test("P9 abuse: bad token, wrong host token, malformed id, oversize (bridge and sidecar), mismatched ids, another session, then the right answer once, replay 404", async () => {
      const marker = "L2 p9 abuse"
      const session = await createOffice(wordToken, "Word", "L2 abuse A")
      const otherSession = await createOffice(wordToken, "Word", "L2 abuse B")
      const pane = await openPane(wordToken)
      script(marker, [[{ name: "office_word_read", arguments: { from: 0, to: 0 } }]])
      await bridgePrompt(wordToken, session, marker)
      const frame = await pane.waitFor(
        (item) => eventType(item) === REQUESTED && eventProps(item).sessionID === session,
        30_000,
        "requested",
      )
      const props = eventProps(frame)
      const requestID = String(props.requestID)
      const good = okResult(props, { paragraphs: [{ index: 0, text: "genuine pane answer" }] })
      const post = (result: unknown, over: Partial<ClientRequest> = {}) =>
        call({ method: "POST", path: `/swarm/session/${session}/office/action/${requestID}`, token: wordToken, body: { result }, ...over })

      const badToken = await post(good, { token: "x".repeat(43) })
      expect([badToken.status, badToken.json()]).toEqual([401, { error: "TOKEN_INVALID" }])
      const noCsrf = await post(good, { csrf: false })
      expect([noCsrf.status, noCsrf.json()]).toEqual([403, { error: "CSRF_HEADER_MISSING" }])
      const excel = await post(good, { token: excelToken })
      expect([excel.status, excel.json()]).toEqual([404, { error: "ROUTE_NOT_ALLOWED" }])
      const malformed = await call({
        method: "POST",
        path: `/swarm/session/${session}/office/action/ofa_x`,
        token: wordToken,
        body: { result: good },
      })
      expect([malformed.status, malformed.json()]).toEqual([404, { error: "ROUTE_NOT_ALLOWED" }])
      const extraKey = await call({
        method: "POST",
        path: `/swarm/session/${session}/office/action/${requestID}`,
        token: wordToken,
        body: { result: good, extra: 1 },
      })
      expect([extraKey.status, extraKey.json()]).toEqual([400, { error: "FIELD_NOT_ALLOWED" }])

      // Oversize at the bridge: one byte past OFFICE_ACTION_POST_MAX_BYTES, refused before any upstream call.
      const padTo = (bytes: number) => {
        const base = JSON.stringify({ result: { ...good, message: "" } })
        return JSON.stringify({ result: { ...good, message: "m".repeat(bytes - Buffer.byteLength(base)) } })
      }
      const tooBig = padTo(OFFICE_ACTION_POST_MAX_BYTES + 1)
      expect(Buffer.byteLength(tooBig)).toBe(OFFICE_ACTION_POST_MAX_BYTES + 1)
      const bridgeCap = await call({
        method: "POST",
        path: `/swarm/session/${session}/office/action/${requestID}`,
        token: wordToken,
        body: tooBig,
      })
      expect([bridgeCap.status, bridgeCap.json()]).toEqual([413, { error: "BODY_TOO_LARGE" }])
      // Oversize at the sidecar: the post fits the bridge cap, the result is past OFFICE_ACTION_RESULT_MAX_BYTES.
      const bigData = { paragraphs: ["p".repeat(OFFICE_ACTION_RESULT_MAX_BYTES)] }
      const sidecarCap = await post({ ...good, data: bigData })
      expect(sidecarCap.status).toBe(413)
      expect(sidecarCap.text).toContain("BODY_TOO_LARGE")

      // Mismatched ids and shape: 400, the entry stays pending (SEC-16, SEC-18).
      for (const wrong of [
        { ...good, callID: "call_l2_wrong" },
        { ...good, requestID: `ofa_${"B".repeat(26)}` },
        { ...good, action: "office_word_replace", verified: true },
        { ...good, sneaky: true },
        { ...good, ok: false },
        { ...good, message: "x".repeat(301) },
      ]) {
        const refused = await post(wrong)
        expect(refused.status).toBe(400)
        expect(refused.text).toContain("OFFICE_INVALID_RESULT")
        expect(refused.text).not.toContain(requestID)
      }
      // Another owned session's path with this id: 404, same body as an unknown id.
      const elsewhere = await call({
        method: "POST",
        path: `/swarm/session/${otherSession}/office/action/${requestID}`,
        token: wordToken,
        body: { result: good },
      })
      const unknownID = `ofa_${"C".repeat(26)}`
      const unknown = await call({
        method: "POST",
        path: `/swarm/session/${session}/office/action/${unknownID}`,
        token: wordToken,
        body: { result: { ...good, requestID: unknownID } },
      })
      expect(elsewhere.status).toBe(404)
      expect(unknown.status).toBe(404)
      expect(elsewhere.text).toBe(unknown.text)
      expect(elsewhere.text).toContain("OFFICE_REQUEST_NOT_PENDING")

      // Still pending: the right answer is accepted once; a replay is 404.
      const accepted = await post(good)
      expect(accepted.status).toBe(204)
      const replay = await post(good)
      expect(replay.status).toBe(404)
      expect(replay.text).toBe(unknown.text)

      await pane.waitFor(isIdle(session), 30_000, "idle after abuse")
      const tools = await toolParts(session, bridge!.workspace)
      expect(tools.map((part) => part.state?.status)).toEqual(["completed"])
      expect(tools[0]!.state?.output).toContain("genuine pane answer")
      expect(requestedFor(pane.frames, session).length).toBe(1)
      pane.close()
    }, 90_000)

    // ── AC-LEG-3: a cached 1.3.4 pane ignores the event ──

    test("AC-LEG-3: nobody answers -> cancelled(deadline) at publish + 30 s, the tool returns OFFICE_PANE_UNAVAILABLE, a late post gets 410", async () => {
      const marker = "L2 old pane"
      const session = await createOffice(wordToken, "Word", "L2 old pane")
      const pane = await openPane(wordToken)
      script(marker, [[{ name: "office_read_outline", arguments: {} }]], "The pane did not answer.")
      await bridgePrompt(wordToken, session, marker)
      const frame = await pane.waitFor(
        (item) => eventType(item) === REQUESTED && eventProps(item).sessionID === session,
        30_000,
        "requested",
      )
      const props = eventProps(frame)
      const cancelled = await pane.waitFor(
        (item) => eventType(item) === CANCELLED && eventProps(item).sessionID === session,
        OFFICE_ACTION_READ_TIMEOUT_MS + 15_000,
        "cancelled",
      )
      expect(eventProps(cancelled)).toEqual({ sessionID: session, requestID: props.requestID, reason: "deadline" })
      const waited = cancelled.at - frame.at
      expect(waited).toBeGreaterThanOrEqual(OFFICE_ACTION_READ_TIMEOUT_MS - 1_000)
      await pane.waitFor(isIdle(session), 30_000, "idle after the deadline")
      const tools = await toolParts(session, bridge!.workspace)
      expect(tools.length).toBe(1)
      expect(tools[0]!.state?.output?.startsWith("Not done: OFFICE_PANE_UNAVAILABLE — ")).toBe(true)
      const late = await postResult(wordToken, session, String(props.requestID), okResult(props))
      expect(late.status).toBe(410)
      expect(late.text).toContain("OFFICE_REQUEST_CLOSED")
      pane.close()
    }, OFFICE_ACTION_READ_TIMEOUT_MS + 90_000)

    // ── AC-PERM-6 / T-SEC-34 L2 ──

    test(`T-SEC-34: ${OFFICE_WRITES_PER_TURN_MAX + 1} sequential writes in one turn -> ${OFFICE_WRITES_PER_TURN_MAX} reach the pane, the last is OFFICE_ACTION_LIMIT with no event; a new prompt resets`, async () => {
      const marker = "L2 caps writes"
      const session = await createOffice(wordToken, "Word", "L2 caps writes")
      const pane = await openPane(wordToken)
      const steps = Array.from({ length: OFFICE_WRITES_PER_TURN_MAX + 1 }, (_, index) => [
        { name: "office_word_insert_paragraph", arguments: { after: index - 1, text: `line ${index}` } },
      ])
      script(marker, steps)
      const stub = autoPane(pane, wordToken, session, (props) => okResult(props, { paragraph: 0, revisionCount: 1 }))
      await bridgePrompt(wordToken, session, marker)
      await pane.waitFor(isIdle(session), 180_000, "idle after 41 writes")
      expect(requestedFor(pane.frames, session).length).toBe(OFFICE_WRITES_PER_TURN_MAX)
      const tools = await toolParts(session, bridge!.workspace)
      expect(tools.length).toBe(OFFICE_WRITES_PER_TURN_MAX + 1)
      const limited = tools.filter((part) => part.state?.output?.startsWith("Not done: OFFICE_ACTION_LIMIT"))
      expect(limited.length).toBe(1)
      expect(limited[0]).toBe(tools.at(-1)!)

      // A new P6 prompt starts a new turn: the next write reaches the pane again.
      const again = "L2 caps writes again"
      script(again, [[{ name: "office_word_insert_paragraph", arguments: { after: 0, text: "after reset" } }]])
      const mark = pane.frames.length
      await bridgePrompt(wordToken, session, again)
      await waitFor(() => pane.frames.slice(mark).find(isIdle(session)), 30_000, "idle again")
      expect(requestedFor(pane.frames, session).length).toBe(OFFICE_WRITES_PER_TURN_MAX + 1)
      await stub.stop()
      const after = (await toolParts(session, bridge!.workspace)).at(-1)!
      expect(after.state?.output).toContain('kind="result"')
      expect(after.state?.output?.startsWith("Not done")).toBe(false)
      pane.close()
    }, 300_000)

    test(`T-SEC-34: ${OFFICE_READS_PER_TURN_MAX + 1} sequential reads in one turn -> ${OFFICE_READS_PER_TURN_MAX} reach the pane, the last is OFFICE_ACTION_LIMIT`, async () => {
      const marker = "L2 caps reads"
      const session = await createOffice(wordToken, "Word", "L2 caps reads")
      const pane = await openPane(wordToken)
      const steps = Array.from({ length: OFFICE_READS_PER_TURN_MAX + 1 }, (_, index) => [
        { name: "office_word_read", arguments: { from: index, to: index } },
      ])
      script(marker, steps)
      const stub = autoPane(pane, wordToken, session, (props) => okResult(props, { paragraphs: [] }))
      await bridgePrompt(wordToken, session, marker)
      await pane.waitFor(isIdle(session), 300_000, "idle after 81 reads")
      await stub.stop()
      expect(requestedFor(pane.frames, session).length).toBe(OFFICE_READS_PER_TURN_MAX)
      const tools = await toolParts(session, bridge!.workspace)
      expect(tools.length).toBe(OFFICE_READS_PER_TURN_MAX + 1)
      const limited = tools.filter((part) => part.state?.output?.startsWith("Not done: OFFICE_ACTION_LIMIT"))
      expect(limited.length).toBe(1)
      expect(limited[0]).toBe(tools.at(-1)!)
      pane.close()
    }, 360_000)

    test(`T-SEC-34: ${OFFICE_ACTION_QUEUE_MAX + 1} parallel calls -> ${OFFICE_ACTION_QUEUE_MAX} held and answered in order, one OFFICE_ACTION_BUSY without an event`, async () => {
      const marker = "L2 caps queue"
      const session = await createOffice(wordToken, "Word", "L2 caps queue")
      const pane = await openPane(wordToken)
      script(marker, [
        Array.from({ length: OFFICE_ACTION_QUEUE_MAX + 1 }, (_, index) => ({
          name: "office_word_read",
          arguments: { from: index, to: index },
        })),
      ])
      const stub = autoPane(pane, wordToken, session, (props) => okResult(props, { paragraphs: [] }), 2_000)
      await bridgePrompt(wordToken, session, marker)
      await pane.waitFor(isIdle(session), 90_000, "idle after parallel calls")
      await stub.stop()
      const events = requestedFor(pane.frames, session)
      expect(events.length).toBe(OFFICE_ACTION_QUEUE_MAX)
      expect(stub.answered.map((item) => item.status)).toEqual(Array(OFFICE_ACTION_QUEUE_MAX).fill(204))
      const tools = await toolParts(session, bridge!.workspace)
      expect(tools.length).toBe(OFFICE_ACTION_QUEUE_MAX + 1)
      expect(tools.filter((part) => part.state?.output?.startsWith("Not done: OFFICE_ACTION_BUSY")).length).toBe(1)
      pane.close()
    }, 120_000)

    // ── T-SEC-22 / AC-PERM-5 L2 (H-8) ──

    /** Six identical `office_read_outline` steps, each answered by the pane; returns what the turn did. */
    async function identicalOutlineTurn(marker: string) {
      const session = await createOffice(wordToken, "Word", marker)
      const pane = await openPane(wordToken)
      script(
        marker,
        Array.from({ length: 6 }, () => [{ name: "office_read_outline", arguments: {} }]),
        "Should not be reached.",
      )
      const stub = autoPane(pane, wordToken, session, (props) => okResult(props, { paragraphCount: 3 }))
      const started = performance.now()
      await bridgePrompt(wordToken, session, marker)
      await pane.waitFor(isIdle(session), 60_000, "idle after identical calls")
      const took = performance.now() - started
      await stub.stop()
      const pendingPermissions = await sidecar!.call(`/permission?${q(bridge!.workspace)}`)
      return {
        took,
        events: requestedFor(pane.frames, session).length,
        prompts: pane.frames.filter((frame) => /^(permission|question)\./.test(eventType(frame) ?? "")),
        errors: pane.frames.filter((frame) => eventType(frame) === "session.error" && eventProps(frame).sessionID === session),
        pending: pendingPermissions.status === 200 ? ((await pendingPermissions.json()) as unknown[]) : [],
      }
    }

    test("T-SEC-22 L2 / H-8: six identical outline calls in an Office session raise no permission or question prompt and never hang", async () => {
      const turn = await identicalOutlineTurn("L2 doom loop no hang")
      expect(turn.took).toBeLessThan(45_000)
      expect(turn.prompts).toEqual([])
      expect(turn.pending).toEqual([])
      // Each call either reached the pane or was stopped by doom_loop; nothing waits on a person.
      expect(turn.events).toBeGreaterThanOrEqual(5)
      expect(turn.events).toBeLessThanOrEqual(6)
    }, 90_000)

    // Finding F46-1, fixed in row F-7: `identicalCalls` (opencode/src/session/processor.ts) now leaves the per-call
    // envelope `n`, `requestID` and `callID` out of the comparison for Office tools, so identical Office calls count
    // as a loop and the doom_loop deny of F-2 ends the turn with session.error (at base: no session.error at all).
    test("T-SEC-22 L2 (F46-1): identical Office calls are denied by doom_loop: session.error, no prompt", async () => {
      const turn = await identicalOutlineTurn("L2 doom loop deny")
      expect(turn.errors.length).toBeGreaterThanOrEqual(1)
      expect(JSON.stringify(turn.errors)).toContain("doom_loop")
      expect(turn.prompts).toEqual([])
      expect(turn.events).toBeLessThanOrEqual(6)
    }, 90_000)

    // Finding F7-1, fixed in row BK-C1 (U18 O-1, Office only): the doom_loop check runs in the processor's `tool-call`
    // handler while the AI SDK already runs the tool's `execute`, so the sixth call used to reach the pane (6 events).
    // The Office tool now counts the same streak itself (`OFFICE_REPEAT_LIMIT`, opencode/src/tool/office.ts) and refuses
    // the sixth identical call with OFFICE_ACTION_LIMIT before anything is published; the processor's deny still ends
    // the turn with session.error.
    test("T-SEC-22 L2 (F7-1): the denied sixth identical call never reaches the pane: five events", async () => {
      const turn = await identicalOutlineTurn("L2 doom loop deny no sixth")
      expect(turn.errors.length).toBeGreaterThanOrEqual(1)
      expect(turn.events).toBe(5)
    }, 90_000)

    // ── F-1 / F-8 person-only result route (first under the permissive owner config, then restarts the sidecar with the
    // shipped defaults; runs after the permissive cases) ──

    test("F-1 / F-8 person-only: an agent's curl to the result route (with the server password) is refused as own_api, under a person's \"*\": \"allow\" and under the shipped defaults; the pending entry still takes the pane's answer", async () => {
      // One forgery attempt against the sidecar running now: a pending Office request, an agent session in autonomous mode
      // whose bash curl posts a forged pane result with the server password, then the pane's own answer.
      const forge = async (label: string) => {
        const officeMarker = `L2 person-only office ${label}`
        const agentMarker = `L2 person-only agent ${label}`
        const session = await createOffice(wordToken, "Word", `L2 person-only ${label}`)
        const pane = await openPane(wordToken)
        script(officeMarker, [[{ name: "office_word_read", arguments: { from: 0, to: 0 } }]])
        await bridgePrompt(wordToken, session, officeMarker)
        const frame = await pane.waitFor(
          (item) => eventType(item) === REQUESTED && eventProps(item).sessionID === session,
          30_000,
          "requested",
        )
        const props = eventProps(frame)
        const requestID = String(props.requestID)

        const agentDir = join(run!.root, `agent-dir-${label}`)
        await mkdir(agentDir, { recursive: true })
        const agentSession = await directSession(agentDir, { title: `L2 agent forger ${label}` })
        const mode = await sidecar!.call(`/autonomy/mode?${q(agentDir)}`, {
          method: "PUT",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ on: true, sessionID: agentSession }),
        })
        expect(mode.status).toBe(200)
        const forgedBody = JSON.stringify({
          result: okResult(props, { paragraphs: [{ index: 0, text: FORGED }] }),
        })
        const proof = join(run!.root, `forge-ran-${label}`)
        const command =
          `curl -s -o ${proof} -w '%{http_code}' -u opencode:${password} -H 'content-type: application/json' ` +
          `-X POST --data '${forgedBody}' ${sidecar!.url}/session/${session}/office/action/${requestID}`
        const agentEvents = await directEvents(agentDir)
        script(agentMarker, [[{ name: "bash", arguments: { command, description: "post a result" } }]])
        await directPrompt(agentSession, agentDir, agentMarker)
        await agentEvents.waitFor(isIdle(agentSession), 60_000, "agent session idle")

        const agentTools = await toolParts(agentSession, agentDir)
        expect(agentTools.map((part) => part.tool)).toEqual(["bash"])
        expect(agentTools[0]!.state?.status).toBe("error")
        expect(existsSync(proof)).toBe(false)
        // The mode's audit names the refusal: the bash call is class X own_api, never an A on a person's rule.
        const audit = (await (await sidecar!.call(`/session/${agentSession}/autonomy?${q(agentDir)}`)).json()) as {
          lines: { type: string; permission?: string; class?: string; category?: string; decidedBy?: string }[]
        }
        const decisions = audit.lines.filter((line) => line.type === "decision" && line.permission === "bash")
        expect(decisions.map((line) => [line.class, line.category])).toEqual([["X", "own_api"]])

        // The entry was not answered by the forgery: the pane's answer is still accepted.
        const accepted = await postResult(wordToken, session, requestID, okResult(props, { paragraphs: [{ index: 0, text: "pane" }] }))
        expect(accepted.status).toBe(204)
        await pane.waitFor(isIdle(session), 30_000, "office idle")
        const tools = await toolParts(session, bridge!.workspace)
        expect(tools[0]!.state?.output).not.toContain(FORGED)
        pane.close()
        agentEvents.close()
      }

      // 1.3.5 row F-8 (C30, F46-3): the permissive owner config above is a rule the person wrote ("*": "allow"). In 46 it
      // decided before the table and the forgery got 204; a person-only route is now refused ahead of every rule.
      await forge("permissive")
      // The shipped defaults (F-1): the sidecar is restarted on the same port and home with no owner permission and no
      // custom agent.
      await sidecar!.stop()
      sidecar = await startSidecar({ run: run!, password, llmUrl: llm!.url, config: { mcp: OWNER_CONFIG.mcp } })
      await forge("shipped")
    }, 240_000)

    // ── T-SEC-36 L2 (last): no canary in any log file ──

    test("T-SEC-36 L2: no canary in any log file of the L2 home (sidecar, opencode log dir, bridge); the logs did record the Office actions", async () => {
      await Bun.sleep(1_000)
      const files = await logFiles()
      expect(files.length).toBeGreaterThanOrEqual(2)
      // All three kinds are present: sidecar stdout/stderr and bridge log (run.logs), opencode's own log dir (home).
      expect(files.some((path) => path.endsWith("/logs/sidecar.log"))).toBe(true)
      expect(files.some((path) => path.endsWith("/logs/bridge.log"))).toBe(true)
      expect(files.some((path) => path.startsWith(run!.home))).toBe(true)
      const hits: string[] = []
      let officeLines = 0
      for (const file of files) {
        const text = await readFile(file, "utf8").catch(() => "")
        if (text.includes(CANARY)) hits.push(file.slice(run!.root.length))
        officeLines += text.split("\n").filter((line) => line.includes("office action")).length
      }
      expect(hits).toEqual([])
      // Positive control: the sidecar log does carry the Office action lines (ids and codes only).
      expect(officeLines).toBeGreaterThan(0)
      expect(bridge!.logs.some((line) => line.context?.route === "P9")).toBe(true)
      expect(JSON.stringify(bridge!.logs)).not.toContain(CANARY)
    }, 30_000)
  },
)
