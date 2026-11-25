// Swarm 1.3.8 row 130a (security M-1, decision C41): the work-report write paths go through the lease like every other
// mission write. Before the fix the report wrappers passed `{ actor?, session? }` to recordReport / applyReport, so lease
// rule 1 ("trusted code", callerProven undefined) accepted any MCP caller on a Swarm-held mission.
// `lease_report_write_on_held_mission_refused`: a claude caller, an unproven Swarm call and another proven root are
// refused MISSION_HELD on studio_report_submit, studio_report_update and studio_document_create (guard-writes, new and
// existing report); the holder, its proven child and an attested person call are accepted.
// `lease_report_write_options_source`: every report write under DS mcp-host passes writeOptions(...).
// No server, no port: the wrappers are called in-process with a stand-in for the vendored tool that writes the document
// row in the same job; synthetic session refs only.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs"
import os from "node:os"
import { join } from "node:path"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { buildWorkReport } from "../../vendor/scripts/studio/mcp/write-content"
import { getContractKindDef } from "../../vendor/src/lib/studio/registry/contracts"
import { activeTx } from "../../src/store-bridge/index.ts"
import { setStudioStore, SqliteStudioStore } from "../../src/store/index.ts"
import { WORK_REPORT_CONTRACT_KIND, type SessionLink } from "../../src/store/mission/index.ts"
import { reportWrappers } from "../../src/mcp-host/mission/report-tools.ts"
import { guardWriteWrappers } from "../../src/mcp-host/mission/guard-writes.ts"
import type { HostToolNext, HostToolSession } from "../../src/mcp-host/tool-table.ts"

const BASE = join(os.tmpdir(), "rel138-lease-report-write")
mkdirSync(BASE, { recursive: true })
const RUN = mkdtempSync(join(BASE, "run-"))
let now = 1_900_000_000_000
const ROOT = join(RUN, "project")

const HOLDER = "ses_0123456789abSYN138HOLDER01"
const CHILD = "ses_0123456789abSYN138CHILD001"
const OTHER = "ses_0123456789abSYN138OTHER001"
const TEMPLATE_ID = "tpl_rel138_report"
const REPORT_SLUG = getContractKindDef(WORK_REPORT_CONTRACT_KIND)?.templateSlug ?? "laporan-kerja-agen"

type S = Record<string, any>
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const swarmCall = (ref: string, extra: Record<string, unknown> = {}) => ({ sessionId: `mcp-${ref.slice(-6)}`, agentId: "swarm", callerSession: ref, fileRoot: ROOT, ...extra }) as unknown as HostToolSession
const proven = (ref: string, parent?: string) => swarmCall(ref, { callerProven: true, ...(parent ? { callerParent: parent } : {}) })

/** The callers of the matrix: refused ones with the lease reason, accepted ones with the lease effect. */
const REFUSED: Array<[string, () => HostToolSession, string]> = [
  ["claude caller", () => ({ sessionId: "mcp-claude", agentId: "claude", callerSession: "claude-session-syn138", fileRoot: ROOT }) as unknown as HostToolSession, "caller-unproven"],
  ["unproven swarm call naming the holder", () => swarmCall(HOLDER, { callerProven: false }), "caller-unproven"],
  ["swarm call with no proof flag", () => swarmCall(HOLDER), "caller-unproven"],
  ["proven other root", () => proven(OTHER), "other-root-session"],
]
const ACCEPTED: Array<[string, () => HostToolSession]> = [
  ["holder (proven)", () => proven(HOLDER)],
  ["proven child of the holder", () => proven(CHILD, HOLDER)],
  ["attested person call", () => ({ sessionId: "mcp-person", agentId: "swarm", attested: true, callerProven: false, fileRoot: ROOT }) as unknown as HostToolSession],
]

let store: SqliteStudioStore
const log = () => {}
const tool = (name: string) => [...reportWrappers(store, { log }), ...guardWriteWrappers(store, { log })].find((t) => t.name === name)!
const tx = <T>(fn: (t: Parameters<Parameters<SqliteStudioStore["transaction"]>[0]>[0]) => T) => store.transaction(async (t) => fn(t))

let docN = 0
/** Stand-in for the vendored tool: writes (or revises) the report's document row in the wrapper's own job. */
function vendored(kind: "insert" | "revise", d: { mission: string; docKey: string; documentId?: string }): HostToolNext {
  const fn = (async () => {
    const t = activeTx()!
    let id = d.documentId
    if (kind === "insert") {
      id = `doc_rel138_${++docN}`
      t.run(
        "INSERT INTO document (id, doc_number, doc_number_safe, number_source, title, type_code, classification, tier, template_id, current_revision_no, mission_folder, mission_doc_key, created_by, contract_kind, contract_status, contract_task_ref, time_created, time_updated) VALUES (?, ?, ?, 'SEQUENCE', 'Laporan', 'LAP', 'INTERNAL', 'NOTA', ?, 1, ?, ?, 'test', ?, 'complete', '1', ?, ?)",
        [id, `N-${docN}`, `N-${docN}`, TEMPLATE_ID, d.mission, d.docKey, WORK_REPORT_CONTRACT_KIND, now, now],
      )
    } else {
      t.run("UPDATE document SET current_revision_no = current_revision_no + 1, contract_status = 'complete' WHERE id = ?", [id!])
    }
    return { content: [{ type: "text", text: "ok" }], structuredContent: { ok: true, documentId: id } } as CallToolResult
  }) as unknown as HostToolNext
  fn.basis = { get: () => null, restore: () => {} }
  return fn
}

let n = 0
/** An approved mission held by HOLDER (Swarm root controller), with row 1 pending. */
const held = async (): Promise<string> => {
  const id = `2026-11-25_lease-rep${++n}`
  const holder: SessionLink = { client: "swarm", ref: HOLDER, role: "controller" }
  await tx((t) => store.missions.create(t, { id, title: "M-1 report lease", type: "feature-release", owner: "master-controller", project: { dir: ROOT }, rows: [row("1")] } as never, { session: holder }))
  await tx((t) => store.missions.recordDecision(t, id, { id: "U1", by: "user", date: "2026-11-25", text: "User approves the blueprint" } as never, { attested: true }))
  await tx((t) => store.missions.approve(t, id, "U1"))
  now += 1000
  return id
}
/** A held mission whose row-1 report is already linked (trusted code), for the update paths. */
const heldWithReport = async (): Promise<{ m: string; documentId: string }> => {
  const m = await held()
  const documentId = `doc_rel138_${++docN}`
  await tx((t) => {
    t.run(
      "INSERT INTO document (id, doc_number, doc_number_safe, number_source, title, type_code, classification, tier, template_id, current_revision_no, mission_folder, mission_doc_key, created_by, contract_kind, contract_status, contract_task_ref, time_created, time_updated) VALUES (?, ?, ?, 'SEQUENCE', 'Laporan', 'LAP', 'INTERNAL', 'NOTA', ?, 1, ?, 'row-1', 'test', ?, 'draft', '1', ?, ?)",
      [documentId, `N-${docN}`, `N-${docN}`, TEMPLATE_ID, m, WORK_REPORT_CONTRACT_KIND, now, now],
    )
    store.missions.linkReport(t, { documentId, mission: m, kind: "row", row: "1", docKey: "row-1" })
  })
  return { m, documentId }
}
const footprint = (m: string) =>
  tx((t) => ({
    events: t.get<{ n: number }>("SELECT count(*) AS n FROM mission_event WHERE mission_id = ?", [m])!.n,
    reports: t.all("SELECT document_id FROM mission_report WHERE mission_id = ? ORDER BY document_id", [m]),
    documents: t.all("SELECT id, current_revision_no FROM document WHERE mission_folder = ? ORDER BY id", [m]),
    rows: t.all("SELECT row_id, status FROM mission_row WHERE mission_id = ? ORDER BY row_id", [m]),
    status: t.get<{ s: string }>("SELECT status AS s FROM mission WHERE id = ?", [m])!.s,
  }))

const reportMarkdown = (m: string) =>
  buildWorkReport({
    mission: m,
    docKey: "row-1",
    title: "Laporan baris 1",
    meta: { taskRef: "1", status: "complete" },
    sections: [
      { heading: "Ringkasan", blocks: ["Pekerjaan baris selesai."] },
      { heading: "Bukti", blocks: ["Uji lulus."] },
    ] as never,
    agentId: "swarm",
    now,
  }).markdown

/** The four report write sites, each as one call on a fresh mission. */
const PATHS: Array<[string, () => Promise<{ m: string; run: (s: HostToolSession) => Promise<CallToolResult> }>]> = [
  [
    "studio_report_submit (recordReport, report-tools)",
    async () => {
      const m = await held()
      return { m, run: (s) => tool("studio_report_submit").call({ mission: m, docKey: "row-1", markdown: reportMarkdown(m) }, s, vendored("insert", { mission: m, docKey: "row-1" })) }
    },
  ],
  [
    "studio_report_update (applyReport, report-tools)",
    async () => {
      const { m, documentId } = await heldWithReport()
      return { m, run: (s) => tool("studio_report_update").call({ documentId, markdown: "x" }, s, vendored("revise", { mission: m, docKey: "row-1", documentId })) }
    },
  ],
  [
    "studio_document_create new report (recordReport, guard-writes)",
    async () => {
      const m = await held()
      return { m, run: (s) => tool("studio_document_create").call({ template: REPORT_SLUG, mission: m, docKey: "row-1" }, s, vendored("insert", { mission: m, docKey: "row-1" })) }
    },
  ],
  [
    "studio_document_create existing report (applyReport, guard-writes)",
    async () => {
      const { m, documentId } = await heldWithReport()
      return { m, run: (s) => tool("studio_document_create").call({ template: REPORT_SLUG, mission: m, docKey: "row-1" }, s, vendored("revise", { mission: m, docKey: "row-1", documentId })) }
    },
  ],
]

beforeAll(async () => {
  mkdirSync(ROOT, { recursive: true })
  store = new SqliteStudioStore()
  await store.open(join(RUN, "store"), { release: "1.3.8", log: () => {}, agentClock: () => now, missionGuard: true })
  setStudioStore(store)
  await tx((t) => {
    if (!t.get("SELECT id FROM template WHERE slug = ?", [REPORT_SLUG])) {
      t.run("INSERT INTO template (id, slug, origin, name, kind, contract_kind, created_by, time_created, time_updated) VALUES (?, ?, 'builtin', 'Laporan kerja', 'DOCUMENT', ?, 'test', ?, ?)", [TEMPLATE_ID, REPORT_SLUG, WORK_REPORT_CONTRACT_KIND, now, now])
    } else {
      t.run("INSERT INTO template (id, slug, origin, name, kind, contract_kind, created_by, time_created, time_updated) VALUES (?, 'rel138-report-fixture', 'builtin', 'Laporan kerja', 'DOCUMENT', ?, 'test', ?, ?)", [TEMPLATE_ID, WORK_REPORT_CONTRACT_KIND, now, now])
    }
  })
}, 30_000)
afterAll(async () => {
  setStudioStore(null)
  await store.close()
})

describe("lease_report_write_on_held_mission_refused (M-1)", () => {
  for (const [path, setup] of PATHS) {
    for (const [who, session, reason] of REFUSED) {
      test(`${path}: ${who} is refused MISSION_HELD ${reason}; nothing is stored`, async () => {
        const { m, run } = await setup()
        const before = await footprint(m)
        const res = await run(session())
        const sc = (res.structuredContent ?? {}) as S
        expect(res.isError).toBe(true)
        expect(sc.code).toBe("MISSION_HELD")
        expect(sc.error.details).toMatchObject({ mission: m, reason, holder: { session: HOLDER } })
        expect(await footprint(m)).toEqual(before)
      })
    }
    for (const [who, session] of ACCEPTED) {
      test(`${path}: ${who} is accepted and the report lands`, async () => {
        const { m, run } = await setup()
        const res = await run(session())
        const sc = (res.structuredContent ?? {}) as S
        expect(sc.code).toBeUndefined()
        expect(res.isError).not.toBe(true)
        expect(sc.mission).toMatchObject({ id: m, reportStatus: "complete", missionStatus: "running" })
        const after = await footprint(m)
        expect(after.status).toBe("running")
        expect(after.reports.length).toBe(1)
      })
    }
  }
})

describe("lease_report_write_options_source (M-1)", () => {
  test("every recordReport / applyReport / linkReport call under DS mcp-host passes writeOptions(...)", () => {
    const dir = join(import.meta.dir, "..", "..", "src", "mcp-host")
    const files: string[] = []
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(join(d, e.name))
        else if (e.name.endsWith(".ts")) files.push(join(d, e.name))
      }
    }
    walk(dir)
    const calls: Array<{ file: string; call: string }> = []
    for (const f of files) {
      const src = readFileSync(f, "utf8")
      const re = /\.(recordReport|applyReport|linkReport)\(/g
      for (let m = re.exec(src); m; m = re.exec(src)) {
        // the argument list of this call (balanced parentheses)
        let depth = 0
        let i = m.index + m[0].length - 1
        const start = i
        for (; i < src.length; i++) {
          if (src[i] === "(") depth++
          else if (src[i] === ")" && --depth === 0) break
        }
        calls.push({ file: f.slice(dir.length + 1), call: src.slice(start, i + 1) })
      }
    }
    expect(calls.length).toBeGreaterThanOrEqual(5)
    const bad = calls.filter((c) => !/,\s*(writeOptions\([^)]*\)|wopts)\s*,?\s*\)$/.test(c.call)).map((c) => `${c.file}: ${c.call.slice(0, 120)}`)
    expect(bad).toEqual([])
    // the wopts locals are writeOptions(...) too
    for (const f of files) {
      for (const m of readFileSync(f, "utf8").matchAll(/const wopts = (.*)$/gm)) expect(m[1]).toMatch(/^writeOptions\(/)
    }
  })
})
