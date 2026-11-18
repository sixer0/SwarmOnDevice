// AC-PERM-2 (Swarm 1.3.5 row 31): the sidecar contract `src/office/contract.ts` is a literal mirror of the add-in's
// `packages/office-addin/src/constants.ts` (register section 12.3 item 4). `packages/opencode` never imports
// `@swarm/office-addin` in production; this test reads the add-in source file from disk (the module is import-free)
// and compares every mirrored value.
import { describe, expect, test } from "bun:test"
import path from "node:path"
import * as Contract from "../../src/office/contract"

const ADDIN_CONSTANTS = path.join(import.meta.dir, "../../../office-addin/src/constants.ts")
const CONTRACT_SOURCE = path.join(import.meta.dir, "../../src/office/contract.ts")

// Every value the contract mirrors (register 2.1, 4, 5.1, 7 sidecar-enforced caps, 8.2).
const MIRRORED = [
  "OFFICE_ACTION_IDS",
  "OFFICE_READ_ACTION_IDS",
  "OFFICE_WRITE_ACTION_IDS",
  "OFFICE_HOST_METADATA_KEY",
  "OFFICE_HOST_WORD",
  "OFFICE_HOST_EXCEL",
  "OFFICE_SESSION_RULESET",
  "OFFICE_ACTION_ERROR_CODES",
  "OFFICE_DATA_TAG",
  "OFFICE_DATA_ID_HEX_CHARS",
  "OFFICE_ACTION_RESULT_MAX_BYTES",
  "OFFICE_ACTION_POST_MAX_BYTES",
  "OFFICE_WORD_FIND_MAX_CHARS",
  "OFFICE_WORD_EDIT_TEXT_MAX_CHARS",
  "OFFICE_WRITES_PER_TURN_MAX",
  "OFFICE_READS_PER_TURN_MAX",
  "OFFICE_ACTION_READ_TIMEOUT_MS",
  "OFFICE_ACTION_WRITE_TIMEOUT_MS",
  "OFFICE_PANE_UNAVAILABLE_GRACE_MS",
  "OFFICE_ACTION_QUEUE_MAX",
  // 1.3.5 row F-1 (C17): register 7 pane caps the sidecar result check applies too (+5).
  "OFFICE_VERIFY_EXCERPT_MAX_CHARS",
  "OFFICE_WORD_READ_MAX_PARAGRAPHS",
  "OFFICE_EXCEL_READ_MAX_CELLS",
  "OFFICE_EXCEL_FULLTEXT_MAX_CELLS",
  "OFFICE_EXCEL_WRITE_CELLS_MAX",
  // 1.3.5 row F-10 (review 47 N11, F-11 constants): register 2.1 host partition (+3).
  "OFFICE_WORD_ONLY_ACTION_IDS",
  "OFFICE_EXCEL_ONLY_ACTION_IDS",
  "OFFICE_EXCEL_WRITE_ACTION_IDS",
] as const

async function addin(): Promise<Record<string, unknown>> {
  return (await import(ADDIN_CONSTANTS)) as Record<string, unknown>
}

/** Field names of `export type OfficeActionResult = { ... }` in a source file, in order, with optionality. */
function resultFields(source: string) {
  const start = source.indexOf("export type OfficeActionResult = {")
  expect(start).toBeGreaterThanOrEqual(0)
  const body = source.slice(start, source.indexOf("\n}", start))
  return [...body.matchAll(/^\s+([A-Za-z]+)(\??):\s*([^\n]+)$/gm)].map((m) => `${m[1]}${m[2]}: ${m[3].trim()}`)
}

describe("Office contract literal mirror (AC-PERM-2)", () => {
  test("every mirrored name is a top-level export in both files", async () => {
    const sources = [await Bun.file(ADDIN_CONSTANTS).text(), await Bun.file(CONTRACT_SOURCE).text()]
    for (const source of sources)
      for (const name of MIRRORED) expect(source).toMatch(new RegExp(`^export const ${name}\\b`, "m"))
  })

  test("mirrored values are equal", async () => {
    const pane = await addin()
    const sidecar = Contract as unknown as Record<string, unknown>
    for (const name of MIRRORED) {
      expect(sidecar[name], name).toBeDefined()
      expect(JSON.stringify(sidecar[name]), name).toBe(JSON.stringify(pane[name]))
    }
  })

  test("OfficeActionResult has the same fields and types in both files", async () => {
    const pane = resultFields(await Bun.file(ADDIN_CONSTANTS).text())
    const sidecar = resultFields(await Bun.file(CONTRACT_SOURCE).text())
    expect(pane.map((f) => f.split(":")[0])).toEqual([
      "ok",
      "action",
      "code?",
      "message?",
      "verified?",
      "location?",
      "data?",
      "undoGroup?",
      "snapshotID?",
      "requestID",
      "callID",
      "spilled?",
    ])
    expect(sidecar).toEqual(pane)
  })

  test("the session ruleset ends with one exact allow per action id, no wildcard (register 4)", () => {
    const rules = Contract.OFFICE_SESSION_RULESET
    expect(rules).toHaveLength(15)
    expect(rules.slice(7).map((rule) => rule.permission)).toEqual([...Contract.OFFICE_ACTION_IDS])
    for (const rule of rules.slice(7)) expect<object>(rule).toEqual({ permission: rule.permission, pattern: "*", action: "allow" })
    for (const rule of rules.slice(0, 7)) expect(rule.action).toBe("deny")
    expect(rules.filter((rule) => rule.permission.includes("*") && rule.permission !== "*")).toEqual([])
  })

  test("OFFICE_ACTION_ERROR_TEXT has one fixed sentence per code and nothing else (register 8.4)", () => {
    expect(Object.keys(Contract.OFFICE_ACTION_ERROR_TEXT).sort()).toEqual([...Contract.OFFICE_ACTION_ERROR_CODES].sort())
    for (const code of Contract.OFFICE_ACTION_ERROR_CODES) {
      const text = Contract.OFFICE_ACTION_ERROR_TEXT[code]
      expect(text.length, code).toBeGreaterThan(0)
      expect(text, code).not.toContain("\n")
      expect(text, code).not.toContain(Contract.OFFICE_DATA_TAG)
    }
    expect(Contract.OFFICE_ACTION_ERROR_TEXT.OFFICE_PANE_UNAVAILABLE).toBe(
      "no answer from the document pane within {seconds} s. The action may still have been applied; read the location back before you retry.",
    )
  })
})
