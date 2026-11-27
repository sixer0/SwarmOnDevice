import { OfficePending } from "@/office/pending"
import { DesktopNonce } from "@/server/desktop-nonce"
import { OFFICE_ACTION_POST_MAX_BYTES } from "@/office/contract"
import type { SessionID } from "@/session/schema"
import { Effect } from "effect"
import type { HttpServerRequest } from "effect/unstable/http"
import { HttpApiBuilder } from "effect/unstable/httpapi"
import { InstanceHttpApi } from "../api"
import {
  ApiOfficeInvalidResultError,
  ApiOfficeRequestClosedError,
  ApiOfficeRequestNotPendingError,
  ApiOfficeResultTooLargeError,
} from "../groups/office"

// 1.3.5 row 32a (register 3.3, 5.2; 01b SEC-16..18, SEC-36). Fixed messages only: no id, no field value and no part of
// the body is echoed, so the three 404 cases (unknown id, another session's id, answered id) read the same.
const NOT_PENDING = "No Office action is pending under this id in this session."
const CLOSED = "The Office action was cancelled or passed its deadline."
const INVALID = "The result does not match the pending Office action or its schema."
const TOO_LARGE = "The result is larger than an Office action result may be."

const notPending = () =>
  new ApiOfficeRequestNotPendingError({
    name: "OfficeRequestNotPendingError",
    data: { code: "OFFICE_REQUEST_NOT_PENDING", message: NOT_PENDING },
  })
const closed = () =>
  new ApiOfficeRequestClosedError({
    name: "OfficeRequestClosedError",
    data: { code: "OFFICE_REQUEST_CLOSED", message: CLOSED },
  })
const invalid = () =>
  new ApiOfficeInvalidResultError({
    name: "OfficeInvalidResultError",
    data: { code: "OFFICE_INVALID_RESULT", message: INVALID },
  })
const tooLarge = () =>
  new ApiOfficeResultTooLargeError({
    name: "OfficeResultTooLargeError",
    data: { code: "BODY_TOO_LARGE", message: TOO_LARGE },
  })

type Refusal =
  | ApiOfficeRequestNotPendingError
  | ApiOfficeRequestClosedError
  | ApiOfficeInvalidResultError
  | ApiOfficeResultTooLargeError

function refusal(reason: OfficePending.ResultRefused["reason"]): Refusal {
  switch (reason) {
    case "notPending":
      return notPending()
    case "closed":
      return closed()
    case "tooLarge":
      return tooLarge()
    case "invalid":
      return invalid()
  }
}

/** The body's `result` member, or undefined when the body is not exactly `{ result }` (register 3.3 exact keys). */
function resultOf(text: string): { result: unknown } | undefined {
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    return undefined
  }
  if (typeof body !== "object" || body === null || Array.isArray(body)) return undefined
  const keys = Object.keys(body)
  if (keys.length !== 1 || keys[0] !== "result") return undefined
  return { result: (body as { result: unknown }).result }
}

export const officeHandlers = HttpApiBuilder.group(InstanceHttpApi, "office", (handlers) =>
  Effect.gen(function* () {
    const pending = yield* OfficePending.Service

    const actionResult = Effect.fn("OfficeHttpApi.actionResult")(function* (ctx: {
      params: { sessionID: SessionID; requestID: string }
      request: HttpServerRequest.HttpServerRequest
    }) {
      // 1.3.5 row BK-B1 (CS-2): bridge-only. On a server the desktop app started, a result is taken only with the nonce
      // the bridge adds on P9; the password alone is readable by an agent's program. Checked before the body is read, and
      // refused with the same 404 as an unknown id, so a forged post learns nothing and the entry stays pending. A server
      // holding no nonce (`swarm serve`) is unchanged, as for handlers/config.ts.
      if (DesktopNonce.present() && !DesktopNonce.matches(ctx.request.headers[DesktopNonce.HEADER])) {
        yield* Effect.logWarning("office result refused: no desktop nonce")
        return yield* notPending()
      }
      const declared = Number(ctx.request.headers["content-length"])
      if (Number.isFinite(declared) && declared > OFFICE_ACTION_POST_MAX_BYTES) return yield* tooLarge()
      const text = yield* Effect.orDie(ctx.request.text)
      if (Buffer.byteLength(text, "utf8") > OFFICE_ACTION_POST_MAX_BYTES) return yield* tooLarge()
      const body = resultOf(text)
      if (!body) return yield* invalid()
      yield* pending
        .resolve({ sessionID: ctx.params.sessionID, requestID: ctx.params.requestID, result: body.result })
        .pipe(
          Effect.catchTag("OfficePending.ResultRefused", (error) => Effect.fail(refusal(error.reason))),
        )
    })

    return handlers.handleRaw("actionResult", actionResult)
  }),
)
