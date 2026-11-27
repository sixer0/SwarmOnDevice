/**
 * Swarm 1.3.7 group G row G-6b1: the entry of the child_process stand-in for the `datum-query` utility process
 * (delta query process 3.5). Forked under Node (never bun: no node:sqlite) by `childProcessTransport`
 * (`query-child-transport.ts`) and killed by it at the timeout. It speaks the main <-> query messages of delta Q 3.2:
 * it sends `{type: "ready"}` once, answers each `{type: "run", ...request}` with `{type: "result", ...payload}`.
 * Production does not load this file: the Electron entry (DT/src/main/datum-query.ts) wires `process.parentPort` to
 * `runQueryRequest` instead.
 */
import { runQueryRequest } from "./query-process.ts"

const send = process.send?.bind(process)
if (!send) throw new Error("query-child must be forked with an IPC channel")

process.on("message", (message: unknown) => {
  const m = message as { type?: unknown } | null
  if (!m || typeof m !== "object" || m.type !== "run") return
  const request = { ...(m as Record<string, unknown>) }
  delete request.type
  const result = runQueryRequest(request as unknown as Parameters<typeof runQueryRequest>[0])
  send({ type: "result", ...result })
})
// The parent's channel closing ends this process (no orphan when the host dies).
process.on("disconnect", () => process.exit(0))
send({ type: "ready" })
