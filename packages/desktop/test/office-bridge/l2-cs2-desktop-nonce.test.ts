// 1.3.5 F-14 (C57): CS-2 end to end. The sidecar runs in desktop mode holding a desktop nonce (l2-desktop-sidecar.ts,
// the desktop's own listenWithNonce), and the bridge gets the same nonce in its `start` command, as main hands it over.
// A result posted straight to the sidecar with the server password but without the nonce (an agent's curl, a forger) is
// refused with the unknown-id 404 and leaves the entry pending; the pane's answer through the bridge's P9, which adds
// `x-swarm-desktop-nonce` (BK-B2 + F-14 routes.ts), is accepted. Serve-mode L2 cannot show this: `serve` holds no nonce.
//
// Run with SWARM_OFFICE_IT=1 and the ports moved off the installed Swarm's (SWARM_OFFICE_IT_*_PORT), one L2 run at a time.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { randomBytes } from "node:crypto"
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
  type TestTls,
} from "./l2-harness"
import { startScriptedLlm, type ScriptedLlm } from "./l2-scripted-llm"

const REQUESTED = "office.action.requested"
const NONCE = randomBytes(32).toString("base64url")
const MARKER = "L2 F-14 cs2 word read"

let run: RunDir | undefined
let llm: ScriptedLlm | undefined
let sidecar: Sidecar | undefined
let bridge: Bridge | undefined
let tls: TestTls
let password = ""
let token = ""
const streams: { close(): void }[] = []

const call = (request: ClientRequest) => bridgeRequest(tls, request)
const q = (directory: string) => `directory=${encodeURIComponent(directory)}`

async function pairWord() {
  const requested = await call({ method: "POST", path: "/pair/request", body: { host: "Word" } })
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

/** A result posted straight to the sidecar with the server password (Basic auth), as an agent's curl would. */
function directResult(session: string, requestID: string, result: unknown, headers: Record<string, string> = {}) {
  return sidecar!.call(`/session/${session}/office/action/${requestID}?${q(bridge!.workspace)}`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify({ result }),
  })
}

describe.skipIf(!L2_ENABLED)(
  `CS-2 desktop nonce L2 (SWARM_OFFICE_IT=1; ports ${L2_BRIDGE_PORT}, ${L2_SIDECAR_PORT}, ${L2_LLM_PORT})`,
  () => {
    beforeAll(async () => {
      await assertPortsFree()
      run = await createRunDir()
      password = runPassword()
      tls = await createTestTls(run)
      llm = startScriptedLlm()
      sidecar = await startSidecar({ run, password, llmUrl: llm.url, desktopNonce: NONCE })
      bridge = await startBridge({ run, tls, password, desktopNonce: NONCE })
      token = await pairWord()
    }, 150_000)

    afterAll(async () => {
      streams.splice(0).forEach((stream) => stream.close())
      await bridge?.stop().catch(() => {})
      await sidecar?.stop().catch(() => {})
      await llm?.stop().catch(() => {})
      await removeRunDir(run)
      for (const host of ["127.0.0.1", "::1"]) expect(await probePort(host, L2_BRIDGE_PORT)).toBe("ECONNREFUSED")
      expect(await probePort("127.0.0.1", L2_SIDECAR_PORT)).toBe("ECONNREFUSED")
    }, 60_000)

    test("a forged result without the nonce is refused (404, same body as an unknown id, entry still pending); the bridge's P9 with the nonce is accepted", async () => {
      const created = await call({ method: "POST", path: "/swarm/session", token, body: { title: "L2 F-14", host: "Word" } })
      expect(created.status).toBe(200)
      const session = (created.json() as { id: string }).id

      const pane = await openEvents(tls, { token })
      streams.push(pane)
      expect(pane.status).toBe(200)
      await pane.waitFor((frame) => eventType(frame) === "server.connected", 10_000, "server.connected")

      llm!.queue.push({
        chunks: ["Working."],
        delayMs: 5,
        match: MARKER,
        toolCalls: [{ name: "office_word_read", arguments: { from: 0, to: 1 } }],
      })
      llm!.queue.push({ chunks: ["Read."], delayMs: 5, match: MARKER })

      const prompted = await call({
        method: "POST",
        path: `/swarm/session/${session}/prompt_async`,
        token,
        body: { parts: [{ type: "text", text: MARKER }] },
      })
      expect(prompted.status).toBe(204)

      const event = await pane.waitFor(
        (frame: SseFrame) => eventType(frame) === REQUESTED && eventProps(frame).sessionID === session,
        30_000,
        "office.action.requested",
      )
      const props = eventProps(event)
      const requestID = String(props.requestID)
      const answer = {
        ok: true,
        action: props.action,
        requestID,
        callID: props.callID,
        data: { paragraphs: [{ index: 0, text: "Real pane text" }] },
      }
      const forgery = { ...answer, data: { paragraphs: [{ index: 0, text: "FORGED-PANE-ANSWER" }] } }

      // The reference: an id that was never pending.
      const unknown = await directResult(session, `ofa_${"Z".repeat(26)}`, { ...forgery, requestID: `ofa_${"Z".repeat(26)}` })
      expect(unknown.status).toBe(404)
      const unknownBody = await unknown.text()
      expect(unknownBody).toContain("OFFICE_REQUEST_NOT_PENDING")

      // Forged posts with the server password: no header, a wrong nonce, a malformed one. All byte-equal to unknown-id.
      const forgedHeaders: Record<string, string>[] = [
        {},
        { "x-swarm-desktop-nonce": randomBytes(32).toString("base64url") },
        { "x-swarm-desktop-nonce": "short" },
      ]
      for (const headers of forgedHeaders) {
        const forged = await directResult(session, requestID, forgery, headers)
        expect(forged.status).toBe(404)
        expect(await forged.text()).toBe(unknownBody)
      }

      // The pane's answer through the bridge (P9 adds the nonce upstream): accepted, so the entry was still pending.
      const posted = await call({
        method: "POST",
        path: `/swarm/session/${session}/office/action/${requestID}`,
        token,
        body: { result: answer },
      })
      expect(posted.status).toBe(204)
      await pane.waitFor(isIdle(session), 30_000, "idle after the read")

      const stored = await sidecar!.call(`/session/${session}/message?${q(bridge!.workspace)}`)
      expect(stored.status).toBe(200)
      const text = await stored.text()
      expect(text).toContain("Real pane text")
      expect(text).not.toContain("FORGED-PANE-ANSWER")

      // The nonce is never logged by the bridge.
      expect(JSON.stringify(bridge!.logs)).not.toContain(NONCE)
      pane.close()
    }, 90_000)
  },
)
