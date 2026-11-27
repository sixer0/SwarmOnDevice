// Swarm 1.3.7 row 91 (C4b, spec C 5.2; reconciliation: wait/jobId, RENDER_JOB_UNKNOWN, RENDER_JOB_LIMIT; SEC 3.14).
// studio_render with `wait: false` starts the render in the wrapper's own job table and answers at once with a jobId;
// a later call with `jobId` waits (bounded) and returns the finished reply exactly as the sync call would have, once.
// A job is bound to the file root that started it: a poll from another project reads as unknown (no existence oracle).
// `wait` and `jobId` are wrapper-only arguments (RENDER_WRAPPER_ONLY_ARGS) and never reach the vendored tool.
// The vendored tool is a stub `next`; the store is a narrow in-memory stand-in (no output rows), so the sync path still
// runs verification and the project-copy decision and the two replies can be compared. No port, no render engine.
import { describe, expect, test } from "bun:test"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { McpToolError } from "../../vendor/scripts/studio/mcp/safety"
import { TOOLS } from "../../vendor/scripts/studio/mcp/tools"
import {
  RENDER_JOB_ID_PATTERN,
  RENDER_JOB_KEEP_MS,
  RENDER_JOBS_MAX,
  RENDER_POLL_WAIT_MS,
  RENDER_VERIFY_DESCRIPTION_SUFFIX,
  RENDER_VERIFY_TOOL,
  RENDER_WRAPPER_ONLY_ARGS,
  renderVerifyWrapper,
  type RenderVerifyOptions,
} from "../../src/mcp-host/verify/render-wrapper.ts"

type Rec = Record<string, unknown>
const logs: Array<{ level: string; source: string; message: string; context?: Rec }> = []
const log = (level: "info" | "warn" | "error", source: string, message: string, context?: Rec) => void logs.push({ level, source, message, context })

/** Narrow store: no output rows are found, so verification runs over no files and the copy is skipped (not verified). */
const store = {
  rootDir: "/rel137-c4-store",
  transaction: async <T,>(fn: (tx: never) => Promise<T>) => fn({ get: () => undefined, run: () => undefined, all: () => [] } as never),
  getOutput: async () => null,
  readOutputVerified: async () => new Uint8Array(),
  getDocument: async () => null,
  getRevision: async () => null,
  getTemplateVersion: async () => null,
  putOutputVerification: async () => undefined,
  revisionVerification: async () => ({ outputs: [] }),
}

const ROOT_A = "/rel137-c4/project-a"
const ROOT_B = "/rel137-c4/project-b"
const sessionA = { sessionId: "sa", agentId: "swarm", fileRoot: ROOT_A }
const sessionA2 = { sessionId: "sa2", agentId: "claude", fileRoot: ROOT_A } // another session, same project
const sessionB = { sessionId: "sb", agentId: "swarm", fileRoot: ROOT_B }

/** A vendored render reply with outputs (the shape `runVendored` returns). */
const renderReply = (doc: string): CallToolResult => ({
  content: [{ type: "text", text: `render ${doc} ok` }],
  structuredContent: { job: { id: `job-${doc}`, status: "succeeded" }, outputs: [{ id: `out-${doc}`, format: "PDF", role: "PRIMARY", sha256: "a".repeat(64) }], untrustedFields: ["outputs[].fileName"] },
})

/** A stub `next` whose calls stay pending until `release` (or resolve at once when `instant`). */
function stubNext(o: { instant?: boolean; reply?: (a: Rec) => CallToolResult; reject?: unknown } = {}) {
  const seen: Rec[] = []
  const pending: Array<() => void> = []
  const fn = (a: Rec) => {
    seen.push(structuredClone(a))
    if (o.reject !== undefined) return Promise.reject(o.reject)
    const out = (o.reply ?? ((x: Rec) => renderReply(String(x.documentId))))(a)
    if (o.instant) return Promise.resolve(out)
    return new Promise<CallToolResult>((resolve) => pending.push(() => resolve(out)))
  }
  const next = Object.assign(fn, { basis: { get: () => null, restore: () => undefined } })
  return { next, seen, release: () => pending.splice(0).forEach((r) => r()) }
}

const wrapper = (jobLimits: RenderVerifyOptions["jobLimits"] = { pollWaitMs: 40 }) => renderVerifyWrapper(store as never, { log, jobLimits })
const sc = (r: CallToolResult) => (r.structuredContent ?? {}) as Rec
const text = (r: CallToolResult) => (r.content ?? []).map((c) => (c.type === "text" ? c.text : "")).join("\n")
const settle = () => new Promise((r) => setTimeout(r, 5))
/** The verification report minus its wall-clock field. */
const withoutMs = (r: CallToolResult) => {
  const s = structuredClone(sc(r))
  delete (s.verification as Rec).ms
  delete s.jobId
  return s
}

describe("row 91 C4b: async studio_render with a job id", () => {
  test("constants and schema: wait boolean, jobId patterned; the vendored schema is unchanged", () => {
    expect(RENDER_JOBS_MAX).toBe(4)
    expect(RENDER_POLL_WAIT_MS).toBe(120_000)
    expect(RENDER_JOB_KEEP_MS).toBe(1_800_000)
    expect(RENDER_JOB_ID_PATTERN).toBe("^rj_[0-9a-f]{32}$")
    expect([...RENDER_WRAPPER_ONLY_ARGS]).toEqual(["mission", "row", "wait", "jobId"])
    const w = wrapper()
    const props = (w.inputSchema as { properties: Record<string, Rec>; required?: string[] }).properties
    expect(props.wait).toEqual({ type: "boolean", default: true })
    expect(props.jobId).toEqual({ type: "string", pattern: RENDER_JOB_ID_PATTERN })
    const vendored = TOOLS.find((t) => t.name === RENDER_VERIFY_TOOL)!
    expect(Object.keys((vendored.inputSchema as unknown as { properties: Rec }).properties)).not.toContain("wait")
    expect(Object.keys((vendored.inputSchema as unknown as { properties: Rec }).properties)).not.toContain("jobId")
    // spec C 5.1's gates sentence is not in the host description: it would pass the 450-character host cap
    // (rel129-a13 HOST_DESCRIPTION_MAX); the guide (row 94) and skill (row 28) carry it, the wait:false reply says how to poll
    expect(w.description).toBe(`${vendored.description} ${RENDER_VERIFY_DESCRIPTION_SUFFIX}`)
    expect(w.description.length).toBeLessThanOrEqual(450)
  })

  test("1. wait:false returns a jobId at once while the vendored render is still pending", async () => {
    const w = wrapper()
    const s = stubNext()
    const t0 = Date.now()
    const r = await w.call({ documentId: "doc1", wait: false }, sessionA as never, s.next as never)
    expect(Date.now() - t0).toBeLessThan(1000)
    expect(r.isError).toBeUndefined()
    expect(sc(r)).toMatchObject({ state: "running", documentId: "doc1", pollAfterS: 30 })
    expect(String(sc(r).jobId)).toMatch(new RegExp(RENDER_JOB_ID_PATTERN))
    expect(text(r)).toContain(String(sc(r).jobId))
    expect(s.seen).toHaveLength(1) // started, not awaited
    s.release()
    await settle()
  })

  test("2. the poll after next resolves returns the sync reply (verification, project copy) with jobId, once", async () => {
    const w = wrapper()
    const sync = await w.call({ documentId: "doc2", formats: ["pdf"] }, sessionA as never, stubNext({ instant: true }).next as never)
    expect(sc(sync).verification).toBeDefined()
    expect(sc(sync).projectCopy).toBeDefined()

    const s = stubNext()
    const started = await w.call({ documentId: "doc2", formats: ["pdf"], wait: false }, sessionA as never, s.next as never)
    const jobId = String(sc(started).jobId)
    s.release()
    await settle()
    const done = await w.call({ documentId: "doc2", jobId }, sessionA as never, s.next as never)
    expect(done.isError).toBeUndefined()
    expect(sc(done).jobId).toBe(jobId)
    expect(withoutMs(done)).toEqual(withoutMs(sync))
    expect(text(done)).toBe(text(sync))
    expect(done.content).toHaveLength(sync.content!.length)
    // the poll itself did not render again
    expect(s.seen).toHaveLength(1)
  })

  test("3. a poll while the render runs waits the (shortened) poll time and says running; the next poll gets the result", async () => {
    const w = wrapper({ pollWaitMs: 30 })
    const s = stubNext()
    const started = await w.call({ documentId: "doc3", wait: false }, sessionA as never, s.next as never)
    const jobId = String(sc(started).jobId)
    const t0 = Date.now()
    const running = await w.call({ jobId }, sessionA as never, s.next as never)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(25)
    expect(running.isError).toBeUndefined()
    expect(sc(running)).toMatchObject({ jobId, state: "running", documentId: "doc3" })
    expect(typeof sc(running).elapsedS).toBe("number")
    expect(text(running)).toContain("still rendering; poll again with jobId")
    // a poll that is waiting returns as soon as the render finishes, not after the full wait
    const w2 = wrapper({ pollWaitMs: 5_000 })
    const s2 = stubNext()
    const j2 = String(sc(await w2.call({ documentId: "doc3b", wait: false }, sessionA as never, s2.next as never)).jobId)
    const p = w2.call({ jobId: j2 }, sessionA as never, s2.next as never)
    const t1 = Date.now()
    setTimeout(() => s2.release(), 20)
    const fin = await p
    expect(Date.now() - t1).toBeLessThan(2_000)
    expect(sc(fin).jobId).toBe(j2)
    expect(sc(fin).verification).toBeDefined()
    // another session of the SAME project may read it (SEC 3.14: same project, acceptable)
    s.release()
    await settle()
    const other = await w.call({ jobId }, sessionA2 as never, s.next as never)
    expect(sc(other).jobId).toBe(jobId)
    expect(sc(other).verification).toBeDefined()
  })

  test("c4_job_poll_other_fileRoot_unknown: a job of project A polled from project B reads exactly as an unknown id", async () => {
    const w = wrapper()
    const s = stubNext()
    const jobId = String(sc(await w.call({ documentId: "doc4", wait: false }, sessionA as never, s.next as never)).jobId)
    const fromB = await w.call({ jobId }, sessionB as never, s.next as never)
    const unknownId = `rj_${"0".repeat(32)}`
    const unknown = await w.call({ jobId: unknownId }, sessionB as never, s.next as never)
    expect(fromB.isError).toBe(true)
    expect(text(fromB)).toStartWith(`RENDER_JOB_UNKNOWN: job ${jobId} is not known here`)
    // same reply shape, only the echoed id differs: no existence oracle
    expect(text(fromB).replace(jobId, "<id>")).toBe(text(unknown).replace(unknownId, "<id>"))
    expect(JSON.stringify(sc(fromB)).replace(jobId, "<id>")).toBe(JSON.stringify(sc(unknown)).replace(unknownId, "<id>"))
    expect(JSON.stringify(sc(fromB))).not.toContain("doc4")
    // ... and also after it finished: B still cannot read it, and A's later read is not spent by B's attempt
    s.release()
    await settle()
    expect(text(await w.call({ jobId }, sessionB as never, s.next as never))).toStartWith("RENDER_JOB_UNKNOWN")
    expect(sc(await w.call({ jobId }, sessionA as never, s.next as never)).jobId).toBe(jobId)
  })

  test("4. unknown id, malformed id, and an id read twice: RENDER_JOB_UNKNOWN (malformed ids are never echoed)", async () => {
    const w = wrapper()
    const unknown = await w.call({ jobId: `rj_${"f".repeat(32)}` }, sessionA as never, stubNext().next as never)
    expect(unknown.isError).toBe(true)
    expect(text(unknown)).toBe(
      `RENDER_JOB_UNKNOWN: job rj_${"f".repeat(32)} is not known here (unknown, another project, or lost when Studio restarted). Check studio_document_status, then studio_file_verify; do not render again blind.`,
    )
    for (const bad of ["../etc/passwd", "rj_XYZ", `rj_${"A".repeat(32)}`, 42, null, { a: 1 }, "", `rj_${"0".repeat(32)}\n`]) {
      const r = await w.call({ jobId: bad } as Rec, sessionA as never, stubNext().next as never)
      expect(r.isError).toBe(true)
      expect(text(r)).toStartWith("RENDER_JOB_UNKNOWN: job ? is not known here")
      if (typeof bad === "string" && bad.length > 0) expect(text(r)).not.toContain(bad.trim())
    }
    const s = stubNext({ instant: true })
    const jobId = String(sc(await w.call({ documentId: "doc5", wait: false }, sessionA as never, s.next as never)).jobId)
    await settle()
    expect(sc(await w.call({ jobId }, sessionA as never, s.next as never)).jobId).toBe(jobId)
    expect(text(await w.call({ jobId }, sessionA as never, s.next as never))).toStartWith("RENDER_JOB_UNKNOWN")
    // the poll never calls the vendored tool
    expect(s.seen).toHaveLength(1)
  })

  test("4b. a finished job not read within the keep time is dropped", async () => {
    const w = wrapper({ keepMs: 20 })
    const s = stubNext({ instant: true })
    const jobId = String(sc(await w.call({ documentId: "doc6", wait: false }, sessionA as never, s.next as never)).jobId)
    await new Promise((r) => setTimeout(r, 60))
    expect(text(await w.call({ jobId }, sessionA as never, s.next as never))).toStartWith("RENDER_JOB_UNKNOWN")
  })

  test("5. a fifth concurrent job is refused with RENDER_JOB_LIMIT; a second start for one document returns the first jobId", async () => {
    const w = wrapper()
    const s = stubNext()
    const ids: string[] = []
    for (const d of ["l1", "l2", "l3", "l4"]) ids.push(String(sc(await w.call({ documentId: d, wait: false }, sessionA as never, s.next as never)).jobId))
    expect(new Set(ids).size).toBe(4)
    const again = await w.call({ documentId: "l2", wait: false }, sessionA as never, s.next as never)
    expect(again.isError).toBeUndefined()
    expect(sc(again)).toMatchObject({ jobId: ids[1], state: "running", documentId: "l2" })
    expect(s.seen).toHaveLength(4) // no second start
    const fifth = await w.call({ documentId: "l5", wait: false }, sessionA as never, s.next as never)
    expect(fifth.isError).toBe(true)
    expect(text(fifth)).toStartWith("RENDER_JOB_LIMIT:")
    expect(sc(fifth)).toMatchObject({ code: "RENDER_JOB_LIMIT", max: 4 })
    expect(s.seen).toHaveLength(4)
    // the same document id from ANOTHER project is not joined to project A's job (no cross-project id leak)
    const fromB = await w.call({ documentId: "l2", wait: false }, sessionB as never, s.next as never)
    expect(sc(fromB).jobId).not.toBe(ids[1])
    // the sync path is not limited by the job table
    const sync = await w.call({ documentId: "l6" }, sessionA as never, stubNext({ instant: true }).next as never)
    expect(sync.isError).toBeUndefined()
    expect(sc(sync).verification).toBeDefined()
    s.release()
    await settle()
    // after they finished, a new job starts again
    const after = await w.call({ documentId: "l7", wait: false }, sessionA as never, stubNext({ instant: true }).next as never)
    expect(after.isError).toBeUndefined()
    expect(sc(after).state).toBe("running")
  })

  test("6. render_wrapper_only_args_never_reach_next (wait, jobId, with mission and row)", async () => {
    const w = wrapper()
    const vendoredKeys = Object.keys((TOOLS.find((t) => t.name === RENDER_VERIFY_TOOL)!.inputSchema as unknown as { properties: Rec }).properties)
    const s = stubNext({ instant: true })
    const args = { documentId: "doc7", formats: ["pdf"], wait: false, mission: "2026-11-23_x", row: "1" }
    const jobId = String(sc(await w.call(args, sessionA as never, s.next as never)).jobId)
    await w.call({ documentId: "doc7b", wait: true, revisionNo: 2 }, sessionA as never, s.next as never)
    await w.call({ documentId: "doc7c" }, sessionA as never, s.next as never)
    await settle()
    await w.call({ documentId: "doc7", jobId, wait: false }, sessionA as never, s.next as never) // a poll: no render
    expect(s.seen).toHaveLength(3)
    for (const a of s.seen) {
      for (const k of RENDER_WRAPPER_ONLY_ARGS) expect(Object.keys(a)).not.toContain(k)
      for (const k of Object.keys(a)) expect(vendoredKeys).toContain(k)
    }
    expect(s.seen[0]).toMatchObject({ documentId: "doc7" })
    expect(args.wait).toBe(false) // the caller's object is not changed
  })

  test("7. without wait (or wait:true) the reply is the 1.3.6 sync reply, with no job fields", async () => {
    const w = wrapper()
    const a = await w.call({ documentId: "doc8" }, sessionA as never, stubNext({ instant: true }).next as never)
    const b = await w.call({ documentId: "doc8", wait: true }, sessionA as never, stubNext({ instant: true }).next as never)
    expect(sc(a).jobId).toBeUndefined()
    expect(sc(a).state).toBeUndefined()
    expect(withoutMs(a)).toEqual(withoutMs(b))
    expect(text(a)).toBe(text(b))
    // an error reply of the vendored tool is returned unchanged on the sync path
    const err: CallToolResult = { isError: true, content: [{ type: "text", text: "DOCUMENT_INCOMPLETE" }], structuredContent: { code: "DOCUMENT_INCOMPLETE" } }
    expect(await w.call({ documentId: "doc8" }, sessionA as never, stubNext({ instant: true, reply: () => err }).next as never)).toEqual(err)
  })

  test("8. a render that runs out of the 540 s budget: the job result carries the vendored timeout hint", async () => {
    const w = wrapper()
    // (a) as in production: the vendored call answers with the hinted isError reply; the job keeps it unchanged
    const hinted: CallToolResult = { isError: true, content: [{ type: "text", text: "render doc9 (R17) tidak menjawab dalam 540 detik (STUDIO_RENDER_CALL_TIMEOUT_MS); render mungkin masih selesai, cek studio_document_status sebelum mengulang studio_render" }] }
    const sA = stubNext({ instant: true, reply: () => hinted })
    const jA = String(sc(await w.call({ documentId: "doc9", wait: false }, sessionA as never, sA.next as never)).jobId)
    await settle()
    const rA = await w.call({ jobId: jA }, sessionA as never, sA.next as never)
    expect(rA.isError).toBe(true)
    expect(text(rA)).toBe(hinted.content![0]!.type === "text" ? (hinted.content![0] as { text: string }).text : "")
    expect(sc(rA).jobId).toBe(jA)
    // (b) the vendored call throws the timeout error: the job result is an error with the 540 s hint, never a crash
    const timeout = new McpToolError("REMOTE_UNREACHABLE", "fetch timed out", { details: undefined })
    ;(timeout.extra as Rec).timedOut = true
    const sB = stubNext({ reject: timeout })
    const jB = String(sc(await w.call({ documentId: "doc9b", wait: false }, sessionA as never, sB.next as never)).jobId)
    await settle()
    const rB = await w.call({ jobId: jB }, sessionA as never, sB.next as never)
    expect(rB.isError).toBe(true)
    expect(text(rB)).toContain("540 detik")
    expect(text(rB)).toContain("studio_document_status")
    expect(sc(rB).jobId).toBe(jB)
    // (c) any other throw: "galat internal" (as the sync path's host error), logged with its stack
    const sC = stubNext({ reject: new Error("boom-secret-detail") })
    const jC = String(sc(await w.call({ documentId: "doc9c", wait: false }, sessionA as never, sC.next as never)).jobId)
    await settle()
    const rC = await w.call({ jobId: jC }, sessionA as never, sC.next as never)
    expect(rC.isError).toBe(true)
    expect(text(rC)).toBe("galat internal")
    expect(text(rC)).not.toContain("boom-secret-detail")
    expect(logs.some((l) => l.level === "error" && l.source === "studio_render.job" && typeof l.context?.stack_trace === "string")).toBe(true)
  })
})
