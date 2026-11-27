// Swarm 1.3.7 row 135 (contract CP, DS half; spec B1 3.1; SEC 04 section 3.1, F-0): the host reads
// `_meta["studio/callerParent"]` into HostToolSession.callerParent per call, from agent `swarm` only, and only when the
// value has the caller-session shape. Anything else is absent, never refused. The value is an honest-client signal:
// a forged one reaches the field and nothing else (the store may use it only to refuse more, never to grant).
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import * as T from "../../src/mcp-host/tool-table.ts"
import type { HostToolSession } from "../../src/mcp-host/tool-table.ts"

const OC_CATALOG = path.resolve(import.meta.dir, "..", "..", "..", "opencode", "src", "mcp", "catalog.ts")
const KEY = "studio/callerParent"
const swarm: HostToolSession = { sessionId: "mcp-1", agentId: "swarm", fileRoot: "/tmp/work" }
const claude: HostToolSession = { sessionId: "mcp-2", agentId: "claude", fileRoot: "/tmp/work" }

describe("rel137 CP DS half: studio/callerParent", () => {
  test("constant equals the REC literal and the OC constant (OC src/mcp/catalog.ts)", () => {
    expect(T.CALLER_PARENT_META).toBe(KEY)
    const oc = readFileSync(OC_CATALOG, "utf8").match(/export const CALLER_PARENT_META = "([^"]+)"/)
    expect(oc?.[1]).toBe(T.CALLER_PARENT_META)
  })

  test("a swarm child call carries its direct parent", () => {
    const s = T.sessionForCall(swarm, { [KEY]: "ses_ROOT01", "studio/callerSession": "ses_CHILD01" })
    expect(s.callerParent).toBe("ses_ROOT01")
    expect(s.callerSession).toBe("ses_CHILD01")
  })

  test("absent: a root call (no key, no _meta, null _meta) has no callerParent", () => {
    for (const meta of [{}, undefined, null, "x", { "studio/callerSession": "ses_ROOT01" }]) {
      const s = T.sessionForCall(swarm, meta)
      expect("callerParent" in s).toBe(false)
    }
  })

  test("malformed values are ignored, never refused", () => {
    for (const bad of [42, true, null, {}, ["ses_A"], { id: "ses_A" }, "", " ", "ses A", "ses/../A", "ses_A\n", "sés_A", "ses_A;rm"]) {
      const s = T.sessionForCall(swarm, { [KEY]: bad })
      expect("callerParent" in s, JSON.stringify(bad)).toBe(false)
    }
  })

  test("overlong value (129 chars) is ignored; 128 chars is kept", () => {
    expect(T.sessionForCall(swarm, { [KEY]: "a".repeat(129) }).callerParent).toBeUndefined()
    expect(T.sessionForCall(swarm, { [KEY]: "a".repeat(128) }).callerParent).toBe("a".repeat(128))
  })

  test("b1_callerParent_from_claude_agent_ignored", () => {
    for (const agentId of ["claude", "Swarm", "swarm ", "", "opencode"]) {
      const s = T.sessionForCall({ ...claude, agentId }, { [KEY]: "ses_ROOT01" })
      expect("callerParent" in s, agentId).toBe(false)
    }
  })

  test("b1_callerParent_not_carried_from_initialize", () => {
    // A base session never carries it into a call: it is judged per call, like autonomousMode.
    const base = { ...swarm, callerParent: "ses_FROM_INIT" } as HostToolSession
    expect("callerParent" in T.sessionForCall(base, {})).toBe(false)
    expect("callerParent" in T.sessionForCall(base, undefined)).toBe(false)
    expect(T.sessionForCall(base, { [KEY]: "ses_THIS_CALL" }).callerParent).toBe("ses_THIS_CALL")
    // A malformed per-call value does not fall back to the base one either.
    expect("callerParent" in T.sessionForCall(base, { [KEY]: "bad value" })).toBe(false)
    // One call's value does not leak into the next call on the same base.
    T.sessionForCall(swarm, { [KEY]: "ses_ONE" })
    expect("callerParent" in T.sessionForCall(swarm, {})).toBe(false)
  })

  test("forged value only reaches the field; it never grants (F-0)", () => {
    const plain = T.sessionForCall(swarm, {})
    const forged = T.sessionForCall(swarm, { [KEY]: "ses_FORGED", "studio/callerSession": "ses_ME" })
    expect(forged.callerParent).toBe("ses_FORGED")
    // No other field changes: no attestation, no autonomous mark, no memory index, same caller session rules.
    const { callerParent: _cp, ...rest } = forged
    expect(rest).toEqual({ ...plain, callerSession: "ses_ME" })
    expect(forged.attested).toBeUndefined()
    expect(forged.autonomousMode).toBeUndefined()
    // A forged value equal to the caller's own session id is still just the field.
    expect(T.sessionForCall(swarm, { [KEY]: "ses_ME", "studio/callerSession": "ses_ME" }).callerParent).toBe("ses_ME")
  })

  test("callerParentOption: the MissionWriteOptions fragment (spread by writeOptions)", () => {
    expect(T.callerParentOption(T.sessionForCall(swarm, { [KEY]: "ses_ROOT01" }))).toEqual({ callerParent: "ses_ROOT01" })
    expect(T.callerParentOption(T.sessionForCall(swarm, {}))).toEqual({})
    expect(T.callerParentOption(T.sessionForCall(claude, { [KEY]: "ses_ROOT01" }))).toEqual({})
  })
})
