// 1.3.5 row BK-B1 (CS-2, server side; review 02_security CS-2, decisions U13/C49): the Office result route is
// bridge-only. On a server the desktop app started (it holds the per-launch desktop nonce, N-147) a result is taken only
// with the matching `x-swarm-desktop-nonce`; the desktop bridge adds it on P9 (row BK-B2). The server password alone is
// readable by an agent's program (`tool/secrets.ts`), the nonce is not, so a forged result posted by a computed URL or
// interpreter code no longer lands. A missing or wrong nonce reads exactly like an unknown id (404
// OFFICE_REQUEST_NOT_PENDING, same body: no oracle, no new error class) and the entry stays pending. A server holding no
// nonce (`swarm serve`, every L2 run) is unchanged, the precedent of handlers/config.ts.
//
// Binds a loopback port: run outside the sandbox.
// Run targeted: cd packages/opencode && bun test test/server/rel135-cs2-office-result-bridge-only.test.ts

import { NodeServices } from "@effect/platform-node"
import { afterEach, beforeEach, expect } from "bun:test"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { OfficeActionEvent } from "@opencode-ai/schema/office-action-event"
import { Effect, Fiber, Layer, Queue } from "effect"
import { HttpClient, HttpClientRequest, HttpRouter } from "effect/unstable/http"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import * as Socket from "effect/unstable/socket/Socket"
import { EventV2Bridge } from "../../src/event-v2-bridge"
import { Identifier } from "../../src/id/id"
import { OFFICE_ACTION_POST_MAX_BYTES, OFFICE_ACTION_RESULT_MAX_BYTES } from "../../src/office/contract"
import { OfficePending } from "../../src/office/pending"
import { InstanceBootstrap } from "../../src/project/bootstrap"
import { InstanceStore } from "../../src/project/instance-store"
import { ServerAuth } from "../../src/server/auth"
import { DesktopNonce } from "../../src/server/desktop-nonce"
import { OfficeApi, OfficePaths } from "../../src/server/routes/instance/httpapi/groups/office"
import { officeHandlers } from "../../src/server/routes/instance/httpapi/handlers/office"
import { authorizationLayer } from "../../src/server/routes/instance/httpapi/middleware/authorization"
import { instanceContextLayer } from "../../src/server/routes/instance/httpapi/middleware/instance-context"
import { schemaErrorLayer } from "../../src/server/routes/instance/httpapi/middleware/schema-error"
import { workspaceRoutingLayer } from "../../src/server/routes/instance/httpapi/middleware/workspace-routing"
import { TestInstance } from "../fixture/fixture"
import { workspaceLayerWithRuntimeFlags } from "../fixture/workspace"
import { testEffect } from "../lib/effect"
import { loopbackServer } from "../permission/loopback-server"

const it = testEffect(
  Layer.mergeAll(
    AppNodeBuilder.build(
      LayerNode.group([OfficePending.node, EventV2Bridge.node, CrossSpawnSpawner.node, InstanceStore.node]),
      [
        [
          InstanceStore.bootstrapNode,
          Layer.succeed(InstanceBootstrap.Service, InstanceBootstrap.Service.of({ run: Effect.void })),
        ],
      ],
    ),
    loopbackServer,
    NodeServices.layer,
    workspaceLayerWithRuntimeFlags({}),
  ),
)

const middleware = [
  authorizationLayer.pipe(Layer.provide(ServerAuth.Config.layer)),
  workspaceRoutingLayer.pipe(Layer.provide(Socket.layerWebSocketConstructorGlobal)),
  instanceContextLayer,
  schemaErrorLayer,
]
const serve = HttpApiBuilder.layer(OfficeApi).pipe(
  Layer.provide(officeHandlers as never),
  Layer.provide(middleware as never),
  HttpRouter.serve,
  Layer.build,
) as unknown as Effect.Effect<unknown>

const SESSION = "ses_0000000000000000000000000A"
const OTHER = "ses_0000000000000000000000000B"
type Requested = (typeof OfficeActionEvent.Requested.Type)["data"]

const url = (sessionID: string, requestID: string) =>
  OfficePaths.actionResult.replace(":sessionID", sessionID).replace(":requestID", requestID)

const send = (sessionID: string, requestID: string, body: string, headers: Record<string, string> = {}) =>
  Effect.gen(function* () {
    const test = yield* TestInstance
    const request = HttpClientRequest.post(url(sessionID, requestID)).pipe(
      HttpClientRequest.setHeader("x-opencode-directory", test.directory),
      HttpClientRequest.setHeaders(headers),
      HttpClientRequest.bodyText(body, "application/json"),
    )
    const response = yield* HttpClient.execute(request)
    return { status: response.status, text: yield* response.text }
  })
const postResult = (sessionID: string, requestID: string, result: unknown, headers: Record<string, string> = {}) =>
  send(sessionID, requestID, JSON.stringify({ result }), headers)

/** One published Office action in `SESSION`, with its waiting tool fiber. */
const pendingOne = (action: "office_word_replace" | "office_read_outline" = "office_word_replace") =>
  Effect.gen(function* () {
    const events = yield* EventV2Bridge.Service
    const seen = yield* Queue.unbounded<Requested>()
    const off = yield* events.listen((event) =>
      Effect.sync(() => {
        if (event.type === OfficeActionEvent.Requested.type) Queue.offerUnsafe(seen, event.data as Requested)
      }),
    )
    yield* Effect.addFinalizer(() => off)
    const fiber = yield* OfficePending.Service.use((svc) =>
      svc.request({ sessionID: SESSION, callID: "call_1", action, args: {} }),
    ).pipe(Effect.forkChild)
    const event = yield* Queue.take(seen)
    return { event, fiber }
  })

const goodWrite = (event: Requested, extra: Record<string, unknown> = {}) => ({
  ok: true,
  action: event.action,
  requestID: event.requestID,
  callID: event.callID,
  verified: true,
  location: "paragraph 2",
  data: { before: "a", after: "b", paragraph: 1, revisionCount: 1 },
  ...extra,
})


// What the desktop sends: 32 random bytes as base64url. Fixed here so a failure names it.
const NONCE = "cs2-nonce-0123456789abcdefghijklmnopqrstuv"
const WRONG = "cs2-other-0123456789abcdefghijklmnopqrstuv"
const HEADER = DesktopNonce.HEADER
const NOT_PENDING = {
  name: "OfficeRequestNotPendingError",
  data: { code: "OFFICE_REQUEST_NOT_PENDING", message: "No Office action is pending under this id in this session." },
}

beforeEach(() => DesktopNonce.set(undefined))
afterEach(() => DesktopNonce.set(undefined))

it.instance("CS-2: with a desktop nonce held, a result without it or with another value is 404 and stays pending", () =>
  Effect.gen(function* () {
    yield* serve
    DesktopNonce.set(NONCE)
    const { event, fiber } = yield* pendingOne()
    const unknown = yield* postResult(SESSION, Identifier.ascending("officeAction"), goodWrite(event), { [HEADER]: NONCE })
    expect(unknown.status).toBe(404)
    expect(JSON.parse(unknown.text)).toEqual(NOT_PENDING)
    for (const headers of [{}, { [HEADER]: WRONG }, { [HEADER]: "" }, { [HEADER]: "short" }] as Record<string, string>[]) {
      const forged = yield* postResult(SESSION, event.requestID, goodWrite(event), headers)
      // The same body as an unknown id: the caller learns nothing about what is pending.
      expect({ headers, answer: forged }).toEqual({ headers, answer: unknown })
    }
    // Still pending: the bridge's post with the nonce is the one taken, and the tool receives it.
    expect(yield* postResult(SESSION, event.requestID, goodWrite(event), { [HEADER]: NONCE })).toEqual({
      status: 204,
      text: "",
    })
    expect(yield* Fiber.join(fiber)).toEqual(goodWrite(event) as never)
  }),
)

it.instance("CS-2: the nonce is checked before the body, so an oversized or malformed forged post reads the same", () =>
  Effect.gen(function* () {
    yield* serve
    DesktopNonce.set(NONCE)
    const { event, fiber } = yield* pendingOne()
    for (const body of ["not json", JSON.stringify({}), JSON.stringify({ result: goodWrite(event), extra: 1 })]) {
      const answer = yield* send(SESSION, event.requestID, body)
      expect({ body, status: answer.status, json: JSON.parse(answer.text) }).toEqual({ body, status: 404, json: NOT_PENDING })
    }
    expect((yield* postResult(SESSION, event.requestID, goodWrite(event), { [HEADER]: NONCE })).status).toBe(204)
    yield* Fiber.join(fiber)
  }),
)

it.instance("CS-2: a server holding no nonce (swarm serve, L2) takes the result as before", () =>
  Effect.gen(function* () {
    yield* serve
    const { event, fiber } = yield* pendingOne()
    expect(yield* postResult(SESSION, event.requestID, goodWrite(event))).toEqual({ status: 204, text: "" })
    yield* Fiber.join(fiber)
  }),
)
