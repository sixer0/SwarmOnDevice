// 1.3.7 IP-2 (row 68 request, controller ruling C19e): refusal() passes the raw details to nextCall(), so a refusal
// with a details.reason (or details.cause) that has a NEXT_BY_REASON clause shows that clause in `next`.
import { describe, expect, test } from "bun:test"
import { nextCall } from "../../src/mcp-host/mission/next-call.ts"
import { refusal } from "../../src/mcp-host/mission/tool-result.ts"

const TOOL = "studio_mission_approve"
const CODE = "APPROVAL_ANSWER_NOT_APPROVE"
type Sc = { next: string; error: { next: string } }

describe("IP-2: refusal hint carries the reason clause", () => {
  test("a refusal with a known reason gets its reason clause in next (text and structuredContent)", () => {
    const details = { request: "D-3", option: "approve", mission: "2026-11-23_syn137-ip2", decision: "U1", reason: "not-an-approval-request" }
    const r = refusal(TOOL, CODE, "the answer is not an approval", details)
    const sc = r.structuredContent as unknown as Sc
    expect(sc.next).toBe(nextCall(CODE, TOOL, details))
    expect(sc.next).toStartWith("rincian.reason not-an-approval-request: ")
    expect(sc.next).toContain("studio_mission_request_decision")
    expect(sc.error.next).toBe(sc.next)
    const text = (r.content[0] as { text: string }).text
    expect(text).toContain(`next: ${sc.next}`)
  })

  test("the same refusal without a reason keeps the code hint alone", () => {
    const r = refusal(TOOL, CODE, "the answer is not an approval", { request: "D-3", option: "approve" })
    const sc = r.structuredContent as unknown as Sc
    expect(sc.next).toBe(nextCall(CODE, TOOL))
    expect(sc.next).not.toContain("rincian.reason")
  })

  test("an unknown reason gives the code hint alone", () => {
    const r = refusal(TOOL, CODE, "x", { request: "D-3", option: "approve", reason: "no-such-reason" })
    expect((r.structuredContent as unknown as Sc).next).toBe(nextCall(CODE, TOOL))
  })
})
