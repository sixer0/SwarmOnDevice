/**
 * Swarm 1.3.7 row G-FIX2 (C118, ISSUE G-9a-2): the import reply carries `reusedFrom` (C104/C110: an unchanged
 * re-import names the import that holds the rows) and `formulas` (C110/R-G5: XLSX formula cells read, and those
 * without a cached value). The fields are on DataImportOutput and passed through by the host tool (G-9a); import-core.ts
 * must fill them. Harness: G-9a's host tool table on a scratch store (one DataStoreHost, raw tool arguments).
 *
 * Run: bun test test/rel137-g-fix2/
 */
import { afterAll, describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import { strToU8, zipSync } from "fflate"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import { queryClient } from "../../src/data-store/query-client.ts"
import { dataHostExtension, type DataExtensionStore } from "../../src/mcp-host/data/extension.ts"
import { missionTools } from "../../src/mcp-host/mission/mission-tools.ts"
import type { HostToolExtension, HostToolSession } from "../../src/mcp-host/tool-table.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { StoreTx } from "../../src/store/types.ts"

const BASE = realpathSync(mkdtempSync(path.join(tmpdir(), "rel137-gfix2-")))
const ROOT = path.join(BASE, "root")
const PROJ = path.join(ROOT, "proj")
mkdirSync(PROJ, { recursive: true })
const M = "2026-11-24_gfix2"

const store = new SqliteStudioStore()
await store.open(path.join(BASE, "store"), { release: "1.3.7", log: () => {}, agentClock: () => Date.now() })
const host = new DataStoreHost()
const log = () => {}
afterAll(async () => {
  await host.settled()
  host.closeAll()
  await store.close()
  rmSync(BASE, { recursive: true, force: true })
})
const tx = <T>(fn: (t: StoreTx) => T): Promise<T> => store.transaction(async (t) => fn(t))

const dataStore: DataExtensionStore = {
  missions: store.missions,
  transaction: (fn) => store.transaction(fn),
  getDocument: (id) => store.getDocument(id),
  getRevision: async (_id, n) => ({ revision: { revision_no: n, snapshot: { schema: "studio.norm/v2", register: {}, blocks: [] } } }),
}
const data = dataHostExtension(dataStore, { host, query: queryClient(null), log, release: "1.3.7-test" })
const mission = missionTools(store as never, { log, dataStore: host } as never)
const table = new Map<string, HostToolExtension>([...mission, ...data].map((e) => [e.name, e]))
const session: HostToolSession = { sessionId: "mcp-gfix2", agentId: "swarm", fileRoot: ROOT }

type S = Record<string, any>
async function call(name: string, args: Record<string, unknown>): Promise<S & { _text: string }> {
  const r: CallToolResult = await table.get(name)!.call(args, session)
  const text = (r.content as Array<{ text?: string }>).map((c) => c.text ?? "").join("\n")
  return { ...(r.structuredContent as S), _text: text }
}

// ---- a small XLSX: inline strings, formula cells with and without a cached value ----
const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
const IS = (ref: string, t: string) => `<c r="${ref}" t="inlineStr"><is><t>${t}</t></is></c>`
const F = (ref: string, f: string, v?: string) => `<c r="${ref}"><f>${f}</f>${v === undefined ? "" : `<v>${v}</v>`}</c>`
function workbook(rows: string[]): Uint8Array {
  const sheet = `<?xml version="1.0" encoding="UTF-8"?><worksheet ${NS}><sheetData>${rows.map((r, i) => `<row r="${i + 1}">${r}</row>`).join("")}</sheetData></worksheet>`
  const rels = (inner: string) => `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${inner}</Relationships>`
  return zipSync({
    "[Content_Types].xml": strToU8(`<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>`),
    "_rels/.rels": strToU8(rels(`<Relationship Id="rId1" Type="${REL}/officeDocument" Target="xl/workbook.xml"/>`)),
    "xl/workbook.xml": strToU8(`<?xml version="1.0"?><workbook ${NS}><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`),
    "xl/_rels/workbook.xml.rels": strToU8(rels(`<Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${REL}/sharedStrings" Target="sharedStrings.xml"/><Relationship Id="rId3" Type="${REL}/styles" Target="styles.xml"/>`)),
    "xl/sharedStrings.xml": strToU8(`<?xml version="1.0"?><sst ${NS} count="0" uniqueCount="0"/>`),
    "xl/styles.xml": strToU8(`<?xml version="1.0"?><styleSheet ${NS}><cellXfs count="1"><xf numFmtId="0"/></cellXfs></styleSheet>`),
    "xl/worksheets/sheet1.xml": strToU8(sheet),
  })
}
const withFormulas = workbook([
  IS("A1", "Item") + IS("B1", "Nilai"),
  IS("A2", "satu") + F("B2", "1+1", "5"),
  IS("A3", "dua") + F("B3", "SUM(B2:B2)"),
  IS("A4", "tiga") + F("B4", "B2*2", "10"),
])
const plain = workbook([IS("A1", "Item") + IS("B1", "Nilai"), IS("A2", "satu") + IS("B2", "5")])
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex")

function put(rel: string, bytes: Uint8Array): void {
  const abs = path.join(PROJ, rel)
  mkdirSync(path.dirname(abs), { recursive: true })
  writeFileSync(abs, bytes)
}
put("sources/SRC-001.xlsx", withFormulas)
put("sources/SRC-002.xlsx", plain)
mkdirSync(path.join(PROJ, "docs/00_register"), { recursive: true })
writeFileSync(
  path.join(PROJ, "docs/00_register/sources.md"),
  [
    "# Register",
    "roots: sources",
    "",
    "## Sources",
    "",
    "| id | path | sha256 | bytes | digest | mission | date |",
    "|---|---|---|---|---|---|---|",
    `| SRC-001 | sources/SRC-001.xlsx | ${sha(withFormulas)} | ${withFormulas.length} | digests/SRC-001.md | ${M} | 2026-11-24 |`,
    `| SRC-002 | sources/SRC-002.xlsx | ${sha(plain)} | ${plain.length} | digests/SRC-002.md | ${M} | 2026-11-24 |`,
    "",
  ].join("\n"),
)
const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
await tx((t) => {
  store.missions.create(t, { id: M, title: "G-FIX2", type: "feature-release", owner: "master-controller", project: { dir: PROJ }, rows: [row("1"), row("2")], decisions: [{ id: "U1", by: "user", date: "2026-11-24", text: "approve the plan" }] } as never, { attested: true })
  store.missions.approve(t, M, "U1")
  store.missions.updateRows(t, M, [{ id: "1", status: "running" }, { id: "2", status: "running" }])
})

describe("G-FIX2 import reply through the host tool: reusedFrom and formulas", () => {
  test("fresh XLSX import shows the formula counts; no reusedFrom", async () => {
    expect((await call("studio_data_open", { mission: M, row: "1", create: true })).ok).toBe(true)
    const a = await call("studio_data_import", { mission: M, row: "1", path: "sources/SRC-001.xlsx", source: "SRC-001", dataset: "rab" })
    expect(a.ok).toBe(true)
    expect(a.unchanged).toBe(false)
    expect(a.reusedFrom).toBeUndefined()
    expect(a.formulas).toEqual({ count: 3, withoutValue: 1 })
    expect(a._text).toContain("formulas: 3 (without cached value: 1)")
    expect(a._text).not.toContain("reusedFrom")
  })

  test("unchanged re-import names the import that holds the rows and still reports the formulas", async () => {
    const first = await call("studio_data_import", { mission: M, row: "1", path: "sources/SRC-001.xlsx", source: "SRC-001", dataset: "rab" })
    expect(first.unchanged).toBe(true)
    const again = await call("studio_data_import", { mission: M, row: "2", path: "sources/SRC-001.xlsx", source: "SRC-001", dataset: "rab" })
    expect(again.unchanged).toBe(true)
    expect(again.importId).not.toBe("I-000001")
    expect(again.reusedFrom).toBe("I-000001")
    expect(again.formulas).toEqual({ count: 3, withoutValue: 1 })
    expect(again._text).toContain("reusedFrom: I-000001")
    expect(again._text).toContain("formulas: 3 (without cached value: 1)")
  })

  test("an XLSX without formula cells carries no formulas field", async () => {
    const p = await call("studio_data_import", { mission: M, row: "1", path: "sources/SRC-002.xlsx", source: "SRC-002", dataset: "plain" })
    expect(p.ok).toBe(true)
    expect(p.formulas).toBeUndefined()
    expect(p.reusedFrom).toBeUndefined()
  })
})
