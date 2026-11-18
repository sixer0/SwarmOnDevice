// 1.3.5 row F-7 (finding F46-1; SEC-22, T-SEC-22, AC-PERM-5): every Office tool output carries a fresh envelope `n`
// and the per-call `requestID` / `callID` echoes, so identical Office calls never compared equal and the doom_loop
// guard never fired for them. The comparison now ignores those per-call values for Office tools only.
import { SessionV1 } from "@opencode-ai/core/v1/session"
import { describe, expect, test } from "bun:test"
import { SessionProcessor } from "../../src/session/processor"
import { OfficeTool } from "../../src/tool/office"

const outline = (index: number, data: Record<string, unknown> = { paragraphs: 3 }) =>
  OfficeTool.toOutput(
    { ok: true, action: "office_read_outline", data, requestID: `ofa_${index}`, callID: `call_${index}` },
    "word",
  ).output
const refused = (index: number, code: "OFFICE_ACTION_LIMIT" | "OFFICE_PANE_UNAVAILABLE" = "OFFICE_ACTION_LIMIT") =>
  OfficeTool.toOutput({ ok: false, action: "office_read_outline", code, callID: `call_${index}` }, "word").output

const part = (index: number, tool: string, output: string, input: Record<string, unknown> = {}) =>
  ({
    id: `prt_${index}`,
    type: "tool",
    tool,
    callID: `call_${index}`,
    messageID: `msg_${index}`,
    sessionID: "ses",
    state: { status: "completed", input, output, title: "", metadata: {}, time: { start: 0, end: 1 } },
  }) as unknown as SessionV1.ToolPart
const step = (index: number, tool: SessionV1.ToolPart) =>
  ({ info: { id: `msg_${index}`, role: "assistant" }, parts: [tool] }) as unknown as SessionV1.WithParts
const steps = (outputs: string[], tool = "office_read_outline") =>
  outputs.map((output, index) => step(index, part(index, tool, output)))

describe("identicalCalls with Office envelopes (F46-1)", () => {
  test("precondition: two identical Office results differ as text (fresh n, requestID, callID)", () => {
    expect(outline(0)).not.toBe(outline(1))
  })

  test("identical Office calls with identical results count as a loop", () => {
    const run = steps([0, 1, 2, 3, 4].map((index) => outline(index)))
    expect(SessionProcessor.identicalCalls(run).count).toBe(SessionProcessor.DOOM_LOOP_THRESHOLD)
  })

  test("identical Office refusals count as a loop", () => {
    const run = steps([0, 1, 2].map((index) => refused(index)))
    expect(SessionProcessor.identicalCalls(run).count).toBe(3)
  })

  test("an Office result that changes is still polling, not a loop", () => {
    const run = steps([outline(0), outline(1), outline(2, { paragraphs: 4 })])
    expect(SessionProcessor.identicalCalls(run).count).toBe(1)
  })

  test("a different refusal code breaks the streak", () => {
    const run = steps([refused(0), refused(1), refused(2, "OFFICE_PANE_UNAVAILABLE")])
    expect(SessionProcessor.identicalCalls(run).count).toBe(1)
  })

  test("a different Office input breaks the streak", () => {
    const run = [
      step(0, part(0, "office_word_read", outline(0), { scope: "body" })),
      step(1, part(1, "office_word_read", outline(1), { scope: "selection" })),
    ]
    expect(SessionProcessor.identicalCalls(run).count).toBe(1)
  })

  test("other tools are compared on their exact output, envelope-shaped text included", () => {
    const run = steps([outline(0), outline(1), outline(2)], "bash")
    expect(SessionProcessor.identicalCalls(run).count).toBe(1)
    expect(SessionProcessor.identicalCalls(steps(["FAIL", "FAIL", "FAIL"], "bash")).count).toBe(3)
  })
})
