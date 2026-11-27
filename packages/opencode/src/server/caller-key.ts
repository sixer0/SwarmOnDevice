// 1.3.8 row 89 (H138-11 R-16, spec SEC 5.4-5.5, names N-19, N-21, N-22): the per-launch caller key. The desktop app
// makes it once per launch in Electron main and hands it to this server only in the sidecar's start message
// (DT sidecar-start.ts `CallerKey?.set`, before Server.listen), never through a file, argv or the environment. It is
// held here as bytes in module scope and never exported, never written to process.env, never logged. Every child
// (agent shell, local MCP server) inherits process.env only, so none of them can read it.
//
// With it this server signs each call of the global datum-studio entry (session/tools.ts studio meta builder): an
// HMAC-SHA256 over the call's identity-bearing `_meta`, the tool name and a time, carried as `studio/callerProof`
// {v, iat, mac}. The DS host verifies it (row 90) and only then believes `studio/userQuote` and `studio/autonomous`.
// The proof never carries the key, and it binds `studio/callerSession`, so a proof cannot be moved to another session.
// A server started any other way (`swarm serve`, `swarm run`) holds no key and signs nothing: every call is unproven.

import { createHmac } from "node:crypto"

/** The `_meta` key of the proof (N-21). The DS host mirror is pinned equal (row 90). @internal test seam */
export const CALLER_PROOF_META = "studio/callerProof"
/** The proof format version (N-22). @internal test seam */
export const CALLER_PROOF_VERSION = 1
/** First element of the canonical list, so a MAC made for anything else can never verify as a caller proof. */
const CALLER_PROOF_DOMAIN = "swarm-caller-proof"

// What the desktop sends: 32 random bytes as 64 lowercase hex (N-19, DS CALLER_KEY_RE N-20).
const FORMAT = /^[0-9a-f]{64}$/

let held: Buffer | undefined

/** Takes the caller key of this launch, or forgets it with `undefined`. A value that is not a key is refused, not held. */
export function set(key: string | undefined) {
  if (key === undefined) {
    held = undefined
    return
  }
  if (typeof key !== "string" || !FORMAT.test(key)) throw new Error("The caller key is not in the expected form")
  held = Buffer.from(key, "hex")
}

/** Whether this server was given a caller key at all. */
export function present() {
  return held !== undefined
}

/** HMAC-SHA256 of the canonical string as 64 lowercase hex, or undefined without a key. */
export function sign(canonical: string): string | undefined {
  if (!held) return undefined
  return createHmac("sha256", held).update(canonical, "utf8").digest("hex")
}

/** The proof shape in `_meta` (N-21, N-22). */
type Proof = { v: typeof CALLER_PROOF_VERSION; iat: number; mac: string }

const record = (value: unknown): Record<string, unknown> | undefined =>
  value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined

/**
 * The canonical string the MAC covers (spec SEC 5.5): UTF-8 of `JSON.stringify` of a fixed-order list. Objects are
 * rewritten as arrays so key order cannot differ between OC and DS. Other `_meta` keys (the SDK progress token) are
 * not covered. The DS host builds the same list from the `_meta` it receives and `req.params.name`.
 */
export function canonical(iat: number, toolName: string, meta: Record<string, unknown>): string {
  const memoryIndex = record(meta["studio/memoryIndex"])
  const userQuote = record(meta["studio/userQuote"])
  return JSON.stringify([
    CALLER_PROOF_DOMAIN,
    CALLER_PROOF_VERSION,
    iat,
    toolName,
    meta["studio/callerSession"] ?? null,
    meta["studio/callerParent"] ?? null,
    meta["studio/autonomous"] === true,
    memoryIndex ? [memoryIndex.missionId, memoryIndex.present] : null,
    userQuote ? [userQuote.messageID, userQuote.time, userQuote.sha256] : null,
  ])
}

/** The proof for one call, or undefined without a key. `now` is for tests; a call uses the clock. */
export function proof(toolName: string, meta: Record<string, unknown>, now: number = Date.now()): Proof | undefined {
  const iat = Math.trunc(now)
  const mac = sign(canonical(iat, toolName, meta))
  return mac === undefined ? undefined : { v: CALLER_PROOF_VERSION, iat, mac }
}

/**
 * The call's `_meta` with `studio/callerProof` added last, over every other key already assembled. Without a key the
 * meta is returned unchanged (no proof key at all). Any proof already in the meta is dropped first, so only this
 * server's own signature can ever reach the host.
 */
export function withProof(toolName: string, meta: Record<string, unknown>, now?: number): Record<string, unknown> {
  const { [CALLER_PROOF_META]: _dropped, ...rest } = meta
  const signed = proof(toolName, rest, now)
  return signed ? { ...rest, [CALLER_PROOF_META]: signed } : rest
}

export * as CallerKey from "./caller-key"
