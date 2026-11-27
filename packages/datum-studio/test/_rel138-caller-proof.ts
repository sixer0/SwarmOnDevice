// 1.3.8 row 90 (R-16, SEC 5.5): test signer for `studio/callerProof`. It plays Swarm's OC side (OC server/caller-key.ts
// `withProof`) so a test can build the session of a PROVEN Swarm call the way mcp-server.ts does. The canonical string
// comes from the host (`callerProofCanonical`), and its equality with OC is pinned by the shared vector in
// test/rel138-r16-caller-proof.test.ts; the MAC is computed here with node:crypto.
import { createHmac, randomBytes } from "node:crypto"
import { CALLER_PROOF_META, callerProofCanonical, sessionForCall, type HostToolSession } from "../src/mcp-host/tool-table.ts"

/** One random caller key per test process (never a value from the machine). */
export const TEST_CALLER_KEY = randomBytes(32)
/** The tool name a session helper signs for when the tool itself does not matter (the session is passed directly). */
export const TEST_PROOF_TOOL = "studio_test_call"

type Meta = Record<string, unknown>

/** `meta` with a valid `studio/callerProof` for `toolName`, made with `key` at `iat`. */
export function signCallerMeta(meta: Meta, toolName = TEST_PROOF_TOOL, key: Buffer = TEST_CALLER_KEY, iat = Date.now()): Meta {
  const { [CALLER_PROOF_META]: _drop, ...rest } = meta
  const mac = createHmac("sha256", key).update(callerProofCanonical(iat, toolName, rest), "utf8").digest("hex")
  return { ...rest, [CALLER_PROOF_META]: { v: 1, iat, mac } }
}

/** The session of a proven call: `meta` signed with the test key and checked by `sessionForCall` as the host does. */
export function provenSession(base: HostToolSession, meta: Meta = {}, toolName = TEST_PROOF_TOOL): HostToolSession {
  return sessionForCall(base, signCallerMeta(meta, toolName), { toolName, callerKey: TEST_CALLER_KEY })
}
