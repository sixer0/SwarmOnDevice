export * as OfficeActionEvent from "./office-action-event"

import { Schema } from "effect"
import { Event } from "./event"

/**
 * 1.3.5 row 32s (register §3.2): the sidecar asks the Office pane bound to `sessionID` to run one action.
 * `action` is an `OFFICE_ACTION_IDS` value; the sidecar validates it and `args` before it publishes (AC-W-5), so the
 * schema documents `action` as an arbitrary string rather than holding a third, unpinned copy of the id list. `args` is
 * JSON (it crosses SSE and P8 byte for byte). `deadline` is absolute epoch milliseconds.
 *
 * `args` can hold document text (for example `replace`). The event is live only (no `durable`), so it is never written
 * to the durable event store; it must not be logged or rendered by the main UI (SEC-13, accepted residual RR-7).
 */
export const Requested = Event.define({
  type: "office.action.requested",
  schema: {
    sessionID: Schema.String,
    requestID: Schema.String,
    callID: Schema.String,
    action: Schema.String,
    args: Schema.Record(Schema.String, Schema.Json),
    deadline: Schema.Int,
  },
})

/** The pending action ended without a result: the user stopped the session (`aborted`) or its deadline passed. Ids only. */
export const Cancelled = Event.define({
  type: "office.action.cancelled",
  schema: {
    sessionID: Schema.String,
    requestID: Schema.String,
    reason: Schema.Literals(["aborted", "deadline"]),
  },
})

export const Definitions = Event.inventory(Requested, Cancelled)
