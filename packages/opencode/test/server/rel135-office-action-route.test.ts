// 1.3.5 row 32a (register 3.3, 5.2; 01b T-SEC-16, T-SEC-17, T-SEC-18 U-side; AC-RT-3 sidecar, AC-RT-7): the HTTP face of
// the pending-call service, `POST /session/:sessionID/office/action/:requestID` (operation `session.officeActionResult`).
// 204 accepted; 404 OFFICE_REQUEST_NOT_PENDING with one identical body for an unknown id, another session's id and an
// answered id; 410 OFFICE_REQUEST_CLOSED after Stop; 400 OFFICE_INVALID_RESULT for a malformed body or an echo mismatch,
// without consuming the entry; 413 BODY_TOO_LARGE over OFFICE_ACTION_POST_MAX_BYTES or a result over
// OFFICE_ACTION_RESULT_MAX_BYTES. Service rules themselves (queue, deadline, check table) are in test/office/pending.test.ts.
//
// Binds a loopback port: run outside the sandbox.
// Run targeted: cd packages/opencode && bun test test/server/rel135-office-action-route.test.ts

import { NodeServices } from "@effect/platform-node"
import { expect } from "bun:test"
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

const send = (sessionID: string, requestID: string, body: string) =>
  Effect.gen(function* () {
    const test = yield* TestInstance
    const request = HttpClientRequest.post(url(sessionID, requestID)).pipe(
      HttpClientRequest.setHeader("x-opencode-directory", test.directory),
      HttpClientRequest.bodyText(body, "application/json"),
    )
    const response = yield* HttpClient.execute(request)
    return { status: response.status, text: yield* response.text }
  })
const postResult = (sessionID: string, requestID: string, result: unknown) =>
  send(sessionID, requestID, JSON.stringify({ result }))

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

it.instance("204 for the bound result, and the waiting tool receives it", () =>
  Effect.gen(function* () {
    yield* serve
    const { event, fiber } = yield* pendingOne()
    const answer = yield* postResult(SESSION, event.requestID, goodWrite(event))
    expect(answer).toEqual({ status: 204, text: "" })
    expect(yield* Fiber.join(fiber)).toEqual(goodWrite(event) as never)
  }),
)

it.instance("T-SEC-16/17: one identical 404 body for unknown id, another session's id and an answered id", () =>
  Effect.gen(function* () {
    yield* serve
    const { event, fiber } = yield* pendingOne()
    const unknown = yield* postResult(SESSION, Identifier.ascending("officeAction"), goodWrite(event))
    const otherSession = yield* postResult(OTHER, event.requestID, goodWrite(event))
    expect(unknown.status).toBe(404)
    expect(JSON.parse(unknown.text)).toEqual({
      name: "OfficeRequestNotPendingError",
      data: { code: "OFFICE_REQUEST_NOT_PENDING", message: "No Office action is pending under this id in this session." },
    })
    expect(otherSession).toEqual(unknown)
    expect((yield* postResult(SESSION, event.requestID, goodWrite(event))).status).toBe(204)
    const replay = yield* postResult(SESSION, event.requestID, goodWrite(event))
    expect(replay).toEqual(unknown)
    yield* Fiber.join(fiber)
  }),
)

it.instance("T-SEC-16: echo mismatch and malformed bodies are 400 and do not consume the entry", () =>
  Effect.gen(function* () {
    yield* serve
    const { event, fiber } = yield* pendingOne()
    const invalid = {
      name: "OfficeInvalidResultError",
      data: { code: "OFFICE_INVALID_RESULT", message: "The result does not match the pending Office action or its schema." },
    }
    for (const body of [
      JSON.stringify({ result: goodWrite(event, { callID: "call_other" }) }),
      JSON.stringify({ result: goodWrite(event, { requestID: Identifier.ascending("officeAction") }) }),
      JSON.stringify({ result: goodWrite(event, { extra: 1 }) }),
      JSON.stringify({ result: goodWrite(event), extra: 1 }),
      JSON.stringify({}),
      JSON.stringify([goodWrite(event)]),
      "not json SWX-CANARY-LOG",
    ]) {
      const answer = yield* send(SESSION, event.requestID, body)
      expect({ body: body.slice(0, 40), status: answer.status, json: JSON.parse(answer.text) }).toEqual({
        body: body.slice(0, 40),
        status: 400,
        json: invalid,
      })
    }
    expect((yield* postResult(SESSION, event.requestID, goodWrite(event))).status).toBe(204)
    yield* Fiber.join(fiber)
  }),
)

it.instance("T-SEC-17: a post after Stop is 410 OFFICE_REQUEST_CLOSED (another session still 404)", () =>
  Effect.gen(function* () {
    yield* serve
    const { event, fiber } = yield* pendingOne()
    yield* Fiber.interrupt(fiber)
    const late = yield* postResult(SESSION, event.requestID, goodWrite(event))
    expect(late.status).toBe(410)
    expect(JSON.parse(late.text)).toEqual({
      name: "OfficeRequestClosedError",
      data: { code: "OFFICE_REQUEST_CLOSED", message: "The Office action was cancelled or passed its deadline." },
    })
    expect((yield* postResult(OTHER, event.requestID, goodWrite(event))).status).toBe(404)
  }),
)

it.instance("T-SEC-18: 413 BODY_TOO_LARGE over the post and the result caps; the entry stays pending", () =>
  Effect.gen(function* () {
    yield* serve
    const { event, fiber } = yield* pendingOne()
    const overPost = JSON.stringify({ result: goodWrite(event, { location: "l".repeat(OFFICE_ACTION_POST_MAX_BYTES) }) })
    const body = yield* send(SESSION, event.requestID, overPost)
    expect(body.status).toBe(413)
    expect(JSON.parse(body.text).data.code).toBe("BODY_TOO_LARGE")
    // Result over its own cap, body still under the post cap.
    const result = goodWrite(event, { location: "" })
    result.location = "l".repeat(OFFICE_ACTION_RESULT_MAX_BYTES + 1 - Buffer.byteLength(JSON.stringify(result)))
    expect(Buffer.byteLength(JSON.stringify({ result }))).toBeLessThanOrEqual(OFFICE_ACTION_POST_MAX_BYTES)
    expect((yield* postResult(SESSION, event.requestID, result)).status).toBe(413)
    expect((yield* postResult(SESSION, event.requestID, goodWrite(event))).status).toBe(204)
    yield* Fiber.join(fiber)
  }),
)
