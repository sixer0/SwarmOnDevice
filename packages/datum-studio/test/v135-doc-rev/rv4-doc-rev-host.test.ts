// Swarm 1.3.5 row RV-4 (spec 04 §1.6; AC-REV-7 route part, AC-REV-8, AC-REV-9; U17), end to end through the REAL
// tools of the REAL host (binds an ephemeral port: run with the command sandbox off). The agent is an MCP SDK client
// without the Mission Control key; the person is `personCaller` (the key on every request). Synthetic data only.
// "Issued" needs a verified PDF and release PASS; no render bridge verifies here, so those rows are seeded with the
// row-close-gate helpers (the rule itself, issuedRevisionOf, is covered in rv4-doc-rev-issue-unit.test.ts).
import { mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { Client } from "@modelcontextprotocol/sdk/client/index.js"
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js"
import { CHANGE, META, type S } from "../diagram-persist/hna-host"
import { PERSON_KEY, personCaller } from "../mission-tools/_attested-person.ts"
import { PASS, seedOutput, seedRecord } from "../mc5-row-close-gate/_seed.ts"
import type { MissionRowInput, NewMission } from "../../src/store/mission/index.ts"

const PKG = path.resolve(import.meta.dir, "..", "..")
const VENDOR = path.join(PKG, "vendor")
const TEMPLATES = path.join(PKG, "templates")
const WORK = realpathSync(mkdtempSync(path.join(process.env.TMPDIR ?? tmpdir(), "rv4-host-")))
const STORE = path.join(WORK, "datum-studio")
const HOME = path.join(WORK, "home")
const RES = path.join(WORK, "Swarm.app", "Contents", "Resources")
const PROJECT = path.join(HOME, "project-rv4")
for (const d of [HOME, RES, PROJECT]) mkdirSync(d, { recursive: true })
const TOKEN = "c".repeat(16) + "0123456789abcdef".repeat(3)
const MISSION = "2026-11-19_rv4h"
const CODE = "DOC_REV_PERSON_ONLY"

let mod: S
let store: S
let host: S
let agent: Client
let person: ReturnType<typeof personCaller>
const realFetch = globalThis.fetch

beforeAll(async () => {
  process.env.STUDIO_WORKSPACE_ROOT = STORE
  process.env.STUDIO_ASSETS_ROOT = path.join(VENDOR, "src", "lib", "studio", "assets")
  process.env.STUDIO_VENDOR_ROOT = VENDOR
  process.env.STUDIO_RENDER_RATE_LIMIT = "1000"
  delete process.env.STUDIO_MCP_FILE_ROOTS
  delete process.env.INTERNAL_API_SECRET
  const { resetStudioEnvCache } = await import("../../vendor/src/lib/studio/contract/env")
  resetStudioEnvCache()
  mod = await import("../../src/mcp-host/index.ts")
  store = await mod.openHostStore(STORE, { release: "1.3.5", logFile: path.join(WORK, "logs", "store.jsonl") })
  mod.configureTemplateSource({ templatesDir: TEMPLATES, assetRepoRoot: VENDOR, release: "1.3.5" })
  const log = () => undefined
  const facts = { home: HOME, resourcesPath: RES, execPath: path.join(WORK, "Swarm.app", "Contents", "MacOS", "Swarm") }
  host = await mod.startStudioHostServer({ store, token: TOKEN, missionControlKey: PERSON_KEY, hostname: "127.0.0.1", port: 0, log, facts } as never)
  agent = new Client({ name: "rv4-agent", version: "0" })
  await agent.connect(new StreamableHTTPClientTransport(new URL(host.url), { fetch: realFetch as never, requestInit: { headers: { authorization: `Bearer ${TOKEN}`, "x-studio-agent": "swarm", "x-studio-caller-cwd": encodeURIComponent(PROJECT) } } }))
  person = personCaller({ url: host.url, token: TOKEN, cwd: PROJECT, agent: "mission-control", fetchImpl: realFetch })
}, 120_000)
afterAll(async () => {
  await agent?.close().catch(() => undefined)
  await host?.close()
  mod?.configureTemplateSource(null)
  if (store) await mod.closeHostStore(store)
  // Drop the cached STUDIO_WORKSPACE_ROOT so a later file in the same process (row197) does not see this store's root.
  const { resetStudioEnvCache } = await import("../../vendor/src/lib/studio/contract/env")
  resetStudioEnvCache()
  rmSync(WORK, { recursive: true, force: true })
})

const call = async (name: string, args: unknown): Promise<S> => {
  const r = await agent.callTool({ name, arguments: args as Record<string, unknown> })
  const text = ((r.content ?? []) as Array<{ type: string; text?: string }>).map((x) => x.text ?? "").join("\n")
  return { ...((r.structuredContent ?? {}) as S), _isError: r.isError === true, _text: text }
}
const brief = (r: S) => String(r._text ?? JSON.stringify(r)).slice(0, 400).replace(/\n/g, " / ")
const q = <T>(fn: (t: S) => T): Promise<T> => store.transaction(async (t: S) => fn(t))
const revisions = (id: string) => q((t) => t.all("SELECT revision_no, doc_rev, created_by, change_what FROM revision WHERE document_id = ? ORDER BY revision_no", [id]) as Array<{ revision_no: number; doc_rev: string; created_by: string; change_what: string }>)
const docsWithKey = (docKey: string) => q((t) => Number((t.get("SELECT count(*) AS n FROM document WHERE mission_folder = ? AND mission_doc_key = ?", [MISSION, docKey]) as { n: number }).n))
const sections = [{ heading: "Pendahuluan", blocks: ["Paragraf pembuka sintetis alfa bravo charlie."] }]
const row = (id: string): MissionRowInput => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const OPTIONS = [
  { id: "approve", label: "Setuju", consequence: "Huruf terbit naik satu" },
  { id: "decline", label: "Tidak", consequence: "Huruf terbit tetap" },
]
const ask = (id: string, context: string) => call("studio_mission_request_decision", { mission: MISSION, request: { id, question: "Naikkan huruf terbit dokumen ini?", context, options: OPTIONS } })

function expectRefused(r: S, label: string) {
  const all = JSON.stringify(r)
  console.log(`[rv4-host] ${label}: ok=${r.ok} code=${r.code ?? "-"} ${brief(r)}`)
  expect(r.ok, `${label}: ${r._text}`).toBe(false)
  expect(all, label).toContain(CODE)
}

let doc = ""
let base = 0

describe("RV-4 (real tools): the issue letter is the person's", () => {
  test("setup: an agent writes a mission document (letter A)", async () => {
    const w = await call("studio_write", { mission: MISSION, docKey: "row-1-nota", template: "datum-nota", meta: META, sections })
    expect(w.ok, w._text).not.toBe(false)
    doc = String(w.documentId)
    const mission: NewMission = { id: MISSION, title: "RV-4 host", type: "feature-release", owner: "master-controller", project: { dir: PROJECT }, rows: [row("1")], decisions: [{ id: "U1", by: "user", date: "2026-11-19", text: "ok" }] }
    await store.transaction(async (t: S) => store.missions.create(t, mission, { attested: true }))
    const revs = await revisions(doc)
    expect(revs.map((r) => r.doc_rev)).toEqual(revs.map(() => "A"))
    base = revs.at(-1)!.revision_no
  }, 180_000)

  test("AC-REV-7: setMeta {rev: B}, a rewrite with meta.rev B, a create with rev C are refused 422 DOC_REV_PERSON_ONLY; nothing stored", async () => {
    const before = await revisions(doc)
    const set = await call("studio_document_structure", { documentId: doc, op: "setMeta", baseRevisionNo: base, meta: { rev: "B" }, change: CHANGE })
    expectRefused(set, "setMeta rev B")
    expect(set._text).toContain("the issue letter of a document is changed by the person only; nothing was stored")
    expect(JSON.stringify(set)).toContain("422")
    expectRefused(await call("studio_write", { mission: MISSION, docKey: "row-1-nota", template: "datum-nota", meta: { ...META, rev: "B" }, sections }), "studio_write rewrite rev B")
    expect(await revisions(doc)).toEqual(before)

    expectRefused(await call("studio_document_create", { template: "datum-nota", mission: MISSION, docKey: "row-1-baru", title: "Nota baru", meta: { rev: "C" } }), "studio_document_create rev C")
    expect(await docsWithKey("row-1-baru")).toBe(0)
    expectRefused(await call("studio_write", { mission: MISSION, docKey: "row-1-baru2", template: "datum-nota", meta: { ...META, rev: "C" }, sections }), "studio_write new rev C")
    expect(await docsWithKey("row-1-baru2")).toBe(0)
  }, 180_000)

  test("AC-REV-7: a write that keeps the letter passes (setMeta title; rewrite with rev A)", async () => {
    const t = await call("studio_document_structure", { documentId: doc, op: "setMeta", baseRevisionNo: base, meta: { title: "Nota uji huruf terbit" }, change: CHANGE })
    expect(t.ok, t._text).not.toBe(false)
    const keep = await call("studio_write", { mission: MISSION, docKey: "row-1-nota", template: "datum-nota", meta: { ...META, title: "Nota uji huruf terbit", rev: "A" }, sections: [{ heading: "Pendahuluan", blocks: ["Paragraf pembuka sintetis alfa bravo charlie delta."] }] })
    expect(keep.ok, keep._text).not.toBe(false)
    const revs = await revisions(doc)
    expect(revs.length).toBeGreaterThan(1)
    expect(revs.every((r) => r.doc_rev === "A")).toBe(true)
    base = revs.at(-1)!.revision_no
  }, 180_000)

  test("AC-REV-8: not issued -> DOC_REV_NOT_ISSUED; once issued, to=C -> SCHEMA_INVALID and to=B is accepted", async () => {
    const n = await ask("D-1", `doc_rev_issue document=${doc} from=A to=B`)
    console.log(`[rv4-host] not issued: ${brief(n)}`)
    expect(n.ok).toBe(false)
    expect(n.code).toBe("DOC_REV_NOT_ISSUED")
    // Issue revision `base`: a verified PRIMARY PDF and release PASS (what a render + verification + lint PASS store).
    await store.transaction(async (t: S) => {
      const r = t.get("SELECT id FROM revision WHERE document_id = ? AND revision_no = ?", [doc, base]) as { id: string }
      const out = seedOutput(t as never, STORE, { documentId: doc, revisionId: r.id }, { format: "PDF", file: false })
      seedRecord(t as never, out, { revisionId: r.id }, PASS)
      // studio_write already rendered a DOCX of this revision (no verification without the render bridge): verified here.
      for (const o of t.all("SELECT o.id, o.sha256 FROM output_file o LEFT JOIN output_verification v ON v.output_file_id = o.id WHERE o.revision_id = ? AND v.output_file_id IS NULL", [r.id]) as Array<{ id: string; sha256: string }>)
        seedRecord(t as never, o, { revisionId: r.id }, PASS)
      t.run("UPDATE revision SET release_status = 'PASS' WHERE id = ?", [r.id])
    })
    const c = await ask("D-2", `doc_rev_issue document=${doc} from=A to=C`)
    expect(String(c.code), String(c._text)).toBe("SCHEMA_INVALID")
    const ok = await ask("D-3", `doc_rev_issue document=${doc} from=A to=B revision=${base}`)
    console.log(`[rv4-host] request: ${brief(ok)}`)
    expect(ok.ok, ok._text).not.toBe(false)
  }, 120_000)

  test("AC-REV-9: the agent's answers are refused and store nothing; the person's approve writes one revision B", async () => {
    const before = await revisions(doc)
    expectRefused(await call("studio_mission_answer_decision", { mission: MISSION, request: "D-3", option: "approve", by: "controller", decisionId: "C7" }), "agent answers by controller")
    const u = await call("studio_mission_answer_decision", { mission: MISSION, request: "D-3", option: "approve", by: "user", decisionId: "U7" })
    console.log(`[rv4-host] agent as user: ${brief(u)}`)
    expect(u.ok).toBe(false)
    expect(u.code).toBe("SESSION_NOT_ATTESTED")
    expect(await revisions(doc)).toEqual(before)

    const p = await person("studio_mission_answer_decision", { mission: MISSION, request: "D-3", option: "approve", by: "user", decisionId: "U2" })
    console.log(`[rv4-host] person approve: ${JSON.stringify(p.docRevIssue ?? p).slice(0, 400)}`)
    expect(p.ok, JSON.stringify(p)).not.toBe(false)
    const after = await revisions(doc)
    expect(after).toHaveLength(before.length + 1)
    const last = after.at(-1)!
    expect(last.doc_rev).toBe("B")
    expect(last.created_by).toBe("user:mission-control")
    expect(last.change_what).toBe("Huruf terbit A -> B (keputusan U2)")
    const label = `Rev B.${String(last.revision_no).padStart(3, "0")}`
    expect(p.docRevIssue).toMatchObject({ outcome: "written", decision: "U2", documentId: doc, from: "A", to: "B", revisionNo: last.revision_no, label })
  }, 180_000)

  test("after the person's change the agent keeps B: a title edit passes, going back to A is refused", async () => {
    const cur = (await revisions(doc)).at(-1)!.revision_no
    const t = await call("studio_document_structure", { documentId: doc, op: "setMeta", baseRevisionNo: cur, meta: { title: "Nota uji huruf B" }, change: CHANGE })
    expect(t.ok, t._text).not.toBe(false)
    const back = await call("studio_document_structure", { documentId: doc, op: "setMeta", baseRevisionNo: cur + 1, meta: { rev: "A" }, change: CHANGE })
    expectRefused(back, "setMeta back to A")
    expect((await revisions(doc)).at(-1)!.doc_rev).toBe("B")
  }, 120_000)
})
