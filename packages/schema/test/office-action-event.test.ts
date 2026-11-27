// 1.3.5 row 32s: office.action.requested / office.action.cancelled (register §3.2, AC-RT-2 unit part, H-6, SEC-13).
import { describe, expect, test } from "bun:test"
import { Schema } from "effect"
import { EventManifest } from "../src/event-manifest"
import { OfficeActionEvent } from "../src/office-action-event"

const requested = {
  sessionID: "ses_01JZ0000000000000000000000",
  requestID: "ofa_01JZ0000000000000000000000",
  callID: "call_1",
  action: "office_word_replace",
  args: { find: "a", replace: "b" },
  deadline: 1_800_000_000_000,
}

describe("office action events", () => {
  test("define the family with the register's exact types and fields", () => {
    expect(OfficeActionEvent.Definitions).toEqual([OfficeActionEvent.Requested, OfficeActionEvent.Cancelled])
    expect(OfficeActionEvent.Requested.type).toBe("office.action.requested")
    expect(OfficeActionEvent.Cancelled.type).toBe("office.action.cancelled")
    expect(Object.keys(OfficeActionEvent.Requested.data.fields).sort()).toEqual(
      ["action", "args", "callID", "deadline", "requestID", "sessionID"].sort(),
    )
    expect(Object.keys(OfficeActionEvent.Cancelled.data.fields).sort()).toEqual(["reason", "requestID", "sessionID"])
  })

  test("are live only, never durable (SEC-13: args may hold document text)", () => {
    for (const definition of OfficeActionEvent.Definitions) {
      expect(definition.durable).toBeUndefined()
      expect([...EventManifest.Durable.values()]).not.toContain(definition)
    }
  })

  test("decode valid data and refuse a wrong reason or deadline type", () => {
    expect(Schema.decodeUnknownSync(OfficeActionEvent.Requested.data)(requested)).toEqual(requested)
    const decodeCancelled = Schema.decodeUnknownSync(OfficeActionEvent.Cancelled.data)
    for (const reason of ["aborted", "deadline"] as const)
      expect(decodeCancelled({ sessionID: "s", requestID: "r", reason })).toEqual({ sessionID: "s", requestID: "r", reason })
    expect(() => decodeCancelled({ sessionID: "s", requestID: "r", reason: "done" })).toThrow()
    expect(() => Schema.decodeUnknownSync(OfficeActionEvent.Requested.data)({ ...requested, deadline: "soon" })).toThrow()
  })

  test("are registered in the public manifest so /event can carry them (H-6)", () => {
    expect(EventManifest.Latest.get("office.action.requested")).toBe(OfficeActionEvent.Requested)
    expect(EventManifest.Latest.get("office.action.cancelled")).toBe(OfficeActionEvent.Cancelled)
    expect(EventManifest.Definitions).toContain(OfficeActionEvent.Requested)
    expect(EventManifest.Definitions).toContain(OfficeActionEvent.Cancelled)
  })
})
