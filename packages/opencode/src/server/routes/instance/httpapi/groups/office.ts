import { SessionID } from "@/session/schema"
import { Schema } from "effect"
import { HttpApi, HttpApiEndpoint, HttpApiGroup, HttpApiSchema, OpenApi } from "effect/unstable/httpapi"
import { Authorization } from "../middleware/authorization"
import { InstanceContextMiddleware } from "../middleware/instance-context"
import { WorkspaceRoutingMiddleware, WorkspaceRoutingQuery } from "../middleware/workspace-routing"
import { DesktopNonceHeaders } from "./autonomy"
import { described } from "./metadata"

// 1.3.5 row 32a (register 3.3, 5.2; 01b SEC-16..18): the Office pane's answer to one `office.action.requested` event.
// The pane reaches it only through the bridge's P9 (`POST /swarm/session/:id/office/action/:requestID`), which checks
// the pairing token, the session's ownership and the paired host first. A group of its own keeps `groups/session.ts`
// untouched. The handler reads the raw body (`handleRaw`): the result is checked by `OfficePending.checkResult`, never by
// the framework's payload decoder, whose rejection log would quote document text (SEC-36).

/** @internal test seam */
export const OfficePaths = {
  actionResult: "/session/:sessionID/office/action/:requestID",
} as const

// One error per status; `data.code` is the register code (register 5.2; 413 reuses the bridge's `BODY_TOO_LARGE`).
const errorData = <const C extends string>(code: C) => Schema.Struct({ code: Schema.Literal(code), message: Schema.String })

export class ApiOfficeRequestNotPendingError extends Schema.ErrorClass<ApiOfficeRequestNotPendingError>(
  "OfficeRequestNotPendingError",
)(
  { name: Schema.Literal("OfficeRequestNotPendingError"), data: errorData("OFFICE_REQUEST_NOT_PENDING") },
  { httpApiStatus: 404 },
) {}

export class ApiOfficeRequestClosedError extends Schema.ErrorClass<ApiOfficeRequestClosedError>(
  "OfficeRequestClosedError",
)(
  { name: Schema.Literal("OfficeRequestClosedError"), data: errorData("OFFICE_REQUEST_CLOSED") },
  { httpApiStatus: 410 },
) {}

export class ApiOfficeInvalidResultError extends Schema.ErrorClass<ApiOfficeInvalidResultError>(
  "OfficeInvalidResultError",
)(
  { name: Schema.Literal("OfficeInvalidResultError"), data: errorData("OFFICE_INVALID_RESULT") },
  { httpApiStatus: 400 },
) {}

export class ApiOfficeResultTooLargeError extends Schema.ErrorClass<ApiOfficeResultTooLargeError>(
  "OfficeResultTooLargeError",
)(
  { name: Schema.Literal("OfficeResultTooLargeError"), data: errorData("BODY_TOO_LARGE") },
  { httpApiStatus: 413 },
) {}

/** Register 2.2, documentation of the body only (the handler checks it strictly, SEC-18). */
const OfficeActionResult = Schema.Struct({
  ok: Schema.Boolean,
  action: Schema.String,
  code: Schema.optional(Schema.String),
  message: Schema.optional(Schema.String),
  verified: Schema.optional(Schema.Boolean),
  location: Schema.optional(Schema.String),
  data: Schema.optional(Schema.Record(Schema.String, Schema.Json)),
  undoGroup: Schema.optional(Schema.Boolean),
  snapshotID: Schema.optional(Schema.String),
  requestID: Schema.String,
  callID: Schema.String,
  spilled: Schema.optional(Schema.NullOr(Schema.Array(Schema.String))),
}).annotate({ identifier: "OfficeActionResult" })

const ActionResultPayload = Schema.Struct({ result: OfficeActionResult })

export const OfficeApi = HttpApi.make("office")
  .add(
    HttpApiGroup.make("office")
      .add(
        HttpApiEndpoint.post("actionResult", OfficePaths.actionResult, {
          params: { sessionID: SessionID, requestID: Schema.String },
          query: WorkspaceRoutingQuery,
          // 1.3.5 row BK-B1 (CS-2): bridge-only. The desktop bridge adds the per-launch nonce on P9 (row BK-B2).
          headers: DesktopNonceHeaders,
          payload: ActionResultPayload,
          success: described(HttpApiSchema.NoContent, "Result accepted"),
          error: [
            ApiOfficeInvalidResultError,
            ApiOfficeRequestNotPendingError,
            ApiOfficeRequestClosedError,
            ApiOfficeResultTooLargeError,
          ],
        }).annotateMerge(
          OpenApi.annotations({
            identifier: "session.officeActionResult",
            summary: "Answer an Office action",
            description:
              "The Office pane's result for one pending office.action.requested event, bridge-only: on a server the desktop app started, taken only with the desktop nonce the bridge adds, else 404 as for an unknown id. Accepted once, only for its own session; 404 when nothing is pending under this id in this session, 410 after Stop or the deadline.",
          }),
        ),
      )
      .annotateMerge(
        OpenApi.annotations({
          title: "office",
          description: "Office add-in round-trip routes.",
        }),
      )
      .middleware(InstanceContextMiddleware)
      .middleware(WorkspaceRoutingMiddleware)
      .middleware(Authorization),
  )
  .annotateMerge(
    OpenApi.annotations({
      title: "swarm HttpApi",
      version: "0.0.1",
      description: "Effect HttpApi surface for instance routes.",
    }),
  )
