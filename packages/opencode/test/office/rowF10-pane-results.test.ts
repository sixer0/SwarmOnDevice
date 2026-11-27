// Swarm 1.3.5 row F-10 (review 47 T1, closes B2 and N2): every result the REAL pane produces must pass the sidecar's
// SEC-18 result check (`src/office/pending.ts` `checkResult`). The results come from the add-in's own code, run here:
// the action runner (`office-addin/src/actions/runner.ts`, which adds the echoes and makes the runner refusals) over the
// in-memory twins (`office-addin/src/host/memory.ts`), which feed the same pure builders as the Office.js executors.
//
// Why live modules and not golden JSON: a golden file is a copy, and a copy drifts the same way register 2.3 drifted
// from the pane (B2). Running the pane's code means a new field or a new refusal on the pane side fails here at once.
// Why `import()` with a computed path: `packages/opencode` never imports the add-in in production, and its typecheck
// must not follow into add-in files typed against the Office.js globals; a computed specifier keeps them out of tsc.
import { describe, expect, test } from "bun:test"
import path from "node:path"
import { checkResult } from "../../src/office/pending"
import type { OfficeActionId } from "../../src/office/contract"

const ADDIN = path.join(import.meta.dir, "../../../office-addin/src")
const load = (file: string): Promise<any> => import(path.join(ADDIN, file))
const runnerModule = await load("actions/runner.ts")
const memory = await load("host/memory.ts")
const constants = await load("constants.ts")

const SESSION = "ses_f10"
const URL = "https://example.invalid/doc.docx"
let counter = 0
const requestID = () => "ofa_" + String(++counter).padStart(26, "0")

type Posted = { action: OfficeActionId; result: any }

/** Runs requests through a real pane runner and returns every result it posts, in order. */
async function run(
  executors: Record<string, unknown>,
  requests: { action: OfficeActionId; args: Record<string, unknown>; deadline?: number }[],
  options: { url?: string } = {},
): Promise<Posted[]> {
  const posted: Posted[] = []
  const runner = runnerModule.createActionRunner({
    executors,
    documentUrl: () => URL,
    post: async (_session: string, _request: string, result: any) => {
      posted.push({ action: result.action, result })
      return { status: 200 }
    },
  })
  runner.bind(SESSION)
  if (options.url !== undefined) {
    // A pane rebound to another document: the runner refuses with OFFICE_DOCUMENT_MISMATCH.
    const rebound = runnerModule.createActionRunner({
      executors,
      documentUrl: (() => {
        let first = true
        return () => {
          if (first) {
            first = false
            return URL
          }
          return options.url
        }
      })(),
      post: async (_session: string, _request: string, result: any) => {
        posted.push({ action: result.action, result })
        return { status: 200 }
      },
    })
    rebound.bind(SESSION)
    for (const item of requests)
      rebound.request({ sessionID: SESSION, requestID: requestID(), callID: "call_f10", deadline: Date.now() + 60_000, ...item })
    await rebound.idle()
    return posted
  }
  for (const item of requests)
    runner.request({ sessionID: SESSION, requestID: requestID(), callID: "call_f10", deadline: Date.now() + 60_000, ...item })
  await runner.idle()
  // ACTION_BUSY refusals are answered without the queue; give their posts a turn.
  await new Promise((resolve) => setTimeout(resolve, 0))
  return posted
}

function expectAccepted(posted: Posted[], expected: { ok: boolean; code?: string }[]) {
  expect(posted.map((item) => ({ ok: item.result.ok, code: item.result.code }))).toEqual(
    expected.map((item) => ({ ok: item.ok, code: item.code })),
  )
  for (const item of posted) {
    const check = checkResult(item.result, item.action)
    expect({ action: item.action, code: item.result.code, check: check.ok ? "accepted" : check }).toEqual({
      action: item.action,
      code: item.result.code,
      check: "accepted",
    })
  }
}

const para = (text: string, level: number | null = null, style = level ? `Heading ${level}` : "Normal") => ({
  text: text + "\r",
  style,
  level,
  tableLevel: 0,
})

function wordSources(read: unknown, write?: unknown) {
  return runnerModule.officeExecutors({ host: "Word", read, write: write ?? read })
}

describe("F-10 T1: real Word pane results pass the sidecar check", () => {
  test("B2: outline with WordApi >= 1.6, < 1.6 (count null) and < 1.4 (count and mode null)", async () => {
    const doc = { paragraphs: [para("Title", 1), para("Body")], tables: [], readOnly: false }
    const results = [
      ...(await run(wordSources(memory.memoryWordActions({ ...doc, trackedChangeCount: 2, trackingMode: "trackAll" })), [
        { action: "office_read_outline", args: {} },
      ])),
      ...(await run(wordSources(memory.memoryWordActions({ ...doc, trackedChangeCount: null, trackingMode: "off" })), [
        { action: "office_read_outline", args: {} },
      ])),
      ...(await run(wordSources(memory.memoryWordActions({ ...doc, trackedChangeCount: null, trackingMode: null })), [
        { action: "office_read_outline", args: {} },
      ])),
    ]
    expect(results.map((item) => [item.result.data.trackedChangeCount, item.result.data.trackingMode])).toEqual([
      [2, "trackAll"],
      [null, "off"],
      [null, null],
    ])
    expectAccepted(results, [{ ok: true }, { ok: true }, { ok: true }])
  })

  test("outline with a heading cut (truncated) and a table; refusals for bad args and a failed Word.run", async () => {
    const long = "H".repeat(constants.OFFICE_OUTLINE_HEADING_MAX_CHARS + 10)
    const actions = memory.memoryWordActions({
      paragraphs: [para(long, 1), { text: "cell\r", style: "Normal", level: null, tableLevel: 1 }],
      tables: [{ rows: 1, cols: 1 }],
      trackedChangeCount: 0,
      trackingMode: "off",
    })
    const posted = await run(wordSources(actions), [
      { action: "office_read_outline", args: {} },
      { action: "office_read_outline", args: { extra: 1 } },
    ])
    expect(posted[0]!.result.data.truncated).toBe(true)
    const failed = await run(wordSources(memory.memoryWordActions({ fault: "read" })), [
      { action: "office_read_outline", args: {} },
      { action: "office_word_read", args: { from: 0, to: 0 } },
    ])
    expectAccepted(
      [...posted, ...failed],
      [{ ok: true }, { ok: false, code: "OFFICE_INVALID_ARGS" }, { ok: false, code: "OFFICE_API_ERROR" }, { ok: false, code: "OFFICE_API_ERROR" }],
    )
  })

  test("B2: word_read plain, chained (nextFrom), one over-long paragraph (truncated) and its refusals", async () => {
    const max = constants.OFFICE_WORD_READ_MAX_CHARS as number
    const actions = memory.memoryWordActions({
      paragraphs: [para("x".repeat(max + 5)), para("y".repeat(max - 10)), para("z".repeat(20)), para("end")],
    })
    const posted = await run(wordSources(actions), [
      { action: "office_word_read", args: { from: 3, to: 3 } },
      { action: "office_word_read", args: { from: 0, to: 3 } },
      { action: "office_word_read", args: { from: 1, to: 3 } },
      { action: "office_word_read", args: { from: 9, to: 9 } },
      { action: "office_word_read", args: { from: 2, to: 1 } },
    ])
    expect(posted[1]!.result.data).toMatchObject({ truncated: true, nextFrom: 1 })
    expect(posted[2]!.result.data.nextFrom).toBe(2)
    expectAccepted(posted, [
      { ok: true },
      { ok: true },
      { ok: true },
      { ok: false, code: "OFFICE_PARAGRAPH_OUT_OF_RANGE" },
      { ok: false, code: "OFFICE_INVALID_ARGS" },
    ])
  })

  test("word writes: ok, unverified, every refusal the executor makes", async () => {
    const fresh = (extra: Record<string, unknown> = {}) =>
      memory.memoryWordEditActions({
        paragraphs: [para("Alpha beta beta"), para("Gamma")],
        styles: ["Normal", "Quote"],
        ...extra,
      })
    const ok = fresh()
    const posted = await run(wordSources(ok), [
      { action: "office_word_replace", args: { paragraph: 0, find: "Alpha", replace: "Omega" } },
      { action: "office_word_replace", args: { paragraph: 1, whole: true, expect: "Gamma", replace: "Delta" } },
      { action: "office_word_insert_paragraph", args: { after: 0, text: "New", style: "Quote" } },
      { action: "office_word_delete", args: { paragraph: 0, find: "beta", occurrence: 2 } },
      { action: "office_word_delete", args: { paragraph: 1, whole: true, expect: "New" } },
    ])
    // A fresh document for the refusals (the writes above changed the text), in a batch within the pane queue cap.
    const refused = await run(wordSources(fresh()), [
      { action: "office_word_replace", args: { paragraph: 0, find: "nope", replace: "x" } },
      { action: "office_word_replace", args: { paragraph: 0, find: "beta", replace: "x" } },
      { action: "office_word_replace", args: { paragraph: 99, find: "a", replace: "x" } },
      { action: "office_word_insert_paragraph", args: { after: 0, text: "x", style: "Missing" } },
      { action: "office_word_insert_paragraph", args: { after: 0 } },
    ])
    const drift = await run(wordSources(fresh({ editFault: "drift" })), [
      { action: "office_word_replace", args: { paragraph: 0, find: "Alpha", replace: "Omega" } },
    ])
    expect(drift[0]!.result).toMatchObject({ ok: true, verified: false })
    const untracked = await run(wordSources(fresh({ editFault: "untracked" })), [
      { action: "office_word_replace", args: { paragraph: 0, find: "Alpha", replace: "Omega" } },
    ])
    const noApi = await run(wordSources(fresh({ trackedChangeCount: null, trackingMode: null })), [
      { action: "office_word_delete", args: { paragraph: 0, find: "Alpha" } },
    ])
    const readOnly = await run(wordSources(fresh({ readOnly: true })), [
      { action: "office_word_insert_paragraph", args: { after: -1, text: "x" } },
    ])
    const thrown = await run(wordSources(fresh({ editFault: "write" })), [
      { action: "office_word_replace", args: { paragraph: 0, find: "Alpha", replace: "Omega" } },
    ])
    expectAccepted(
      [...posted, ...refused, ...drift, ...untracked, ...noApi, ...readOnly, ...thrown],
      [
        { ok: true },
        { ok: true },
        { ok: true },
        { ok: true },
        { ok: true },
        { ok: false, code: "OFFICE_ANCHOR_NOT_FOUND" },
        { ok: false, code: "OFFICE_ANCHOR_AMBIGUOUS" },
        { ok: false, code: "OFFICE_PARAGRAPH_OUT_OF_RANGE" },
        { ok: false, code: "OFFICE_STYLE_NOT_FOUND" },
        { ok: false, code: "OFFICE_INVALID_ARGS" },
        { ok: true },
        { ok: false, code: "OFFICE_TRACKING_UNAVAILABLE" },
        { ok: false, code: "OFFICE_TRACKING_UNAVAILABLE" },
        { ok: false, code: "OFFICE_DOCUMENT_READ_ONLY" },
        { ok: false, code: "OFFICE_API_ERROR" },
      ],
    )
  })
})

describe("F-10 T1: real Excel pane results pass the sidecar check", () => {
  const book = (extra: Record<string, unknown> = {}) =>
    memory.memoryExcelWorkbook({
      sheets: [
        { name: "S", cells: { A1: 1, B1: { value: 3, formula: "=1+2" }, A2: "text" } },
        { name: "H", visibility: "Hidden", cells: { A1: "x" } },
        { name: "P", protected: true, cells: {} },
      ],
      tables: [{ name: "T1", sheet: "S", address: "A1:B2" }],
      names: [{ name: "Rate", refersTo: "=S!$A$1" }],
      evaluate: (formula: string) =>
        formula.startsWith("=SEQUENCE")
          ? { value: 1, spill: { rows: 3, columns: 1 } }
          : formula === "=1/0"
            ? { value: "#DIV/0!" }
            : { value: 1 },
      ...extra,
    })
  const excel = (actions: unknown) => runnerModule.officeExecutors({ host: "Excel", excel: actions })

  test("outline, reads (plain, hidden, chained) and read refusals", async () => {
    const big: Record<string, number> = {}
    const rows = Math.ceil((constants.OFFICE_EXCEL_READ_MAX_CELLS as number) / 2) + 10
    for (let row = 1; row <= rows; row++) {
      big[`A${row}`] = row
      big[`B${row}`] = row
    }
    const posted = await run(excel(book()), [
      { action: "office_read_outline", args: {} },
      { action: "office_excel_read", args: { sheet: "S", address: "A1:B2" } },
      { action: "office_excel_read", args: { sheet: "S", address: "A1:B2", include: ["values", "numberFormat"] } },
      { action: "office_excel_read", args: { sheet: "H", address: "A1" } },
      { action: "office_excel_read", args: { sheet: "Nope", address: "A1" } },
      { action: "office_excel_read", args: { sheet: "S", address: "A1,B2" } },
      { action: "office_read_outline", args: { x: 1 } },
    ])
    expect(posted[3]!.result.data.hidden).toBe(true)
    const chained = await run(excel(memory.memoryExcelWorkbook({ sheets: [{ name: "Big", cells: big }] })), [
      { action: "office_read_outline", args: {} },
      { action: "office_excel_read", args: { sheet: "Big", address: `A1:B${rows}` } },
    ])
    expect(typeof chained[1]!.result.data.nextAddress).toBe("string")
    const failed = await run(excel(book({ fault: "read" })), [{ action: "office_excel_read", args: { sheet: "S", address: "A1" } }])
    expectAccepted(
      [...posted, ...chained, ...failed],
      [
        { ok: true },
        { ok: true },
        { ok: true },
        { ok: true },
        { ok: false, code: "OFFICE_SHEET_NOT_FOUND" },
        { ok: false, code: "OFFICE_ADDRESS_INVALID" },
        { ok: false, code: "OFFICE_INVALID_ARGS" },
        { ok: true },
        { ok: true },
        { ok: false, code: "OFFICE_API_ERROR" },
      ],
    )
  })

  test("value writes: ok, forced text, overwrite, unverified and every refusal", async () => {
    const posted = await run(excel(book()), [
      { action: "office_excel_write_values", args: { sheet: "S", address: "C1:D1", values: [[5, "=evil"]] } },
      { action: "office_excel_write_values", args: { sheet: "S", address: "B1", values: [[2]] } },
      { action: "office_excel_write_values", args: { sheet: "S", address: "B1", values: [[2]], overwriteFormulas: true } },
      { action: "office_excel_write_values", args: { sheet: "S", address: "A1:B1", values: [[1]] } },
      { action: "office_excel_write_values", args: { sheet: "P", address: "A1", values: [[1]] } },
      { action: "office_excel_write_values", args: { sheet: "S", address: "A1:Z100", values: Array.from({ length: 100 }, () => Array(26).fill(1)) } },
      { action: "office_excel_write_values", args: { sheet: "S", address: "A:A", values: [[1]] } },
    ])
    const drift = await run(excel(book({ afterWrite: (_s: string, _a: string, cell: unknown) => ({ ...(cell as object), value: "other" }) })), [
      { action: "office_excel_write_values", args: { sheet: "S", address: "E1", values: [[7]] } },
    ])
    expect(drift[0]!.result).toMatchObject({ ok: true, verified: false })
    const noUndo = await run(excel(book({ mergeUndoGroup: false })), [
      { action: "office_excel_write_values", args: { sheet: "S", address: "E2", values: [[7]] } },
    ])
    expect(noUndo[0]!.result.undoGroup).toBe(false)
    const thrown = await run(excel(book({ fault: "write" })), [
      { action: "office_excel_write_values", args: { sheet: "S", address: "E3", values: [[7]] } },
    ])
    const readOnly = await run(excel(book({ readOnly: true })), [
      { action: "office_excel_write_values", args: { sheet: "S", address: "E4", values: [[7]] } },
    ])
    expectAccepted(
      [...posted, ...drift, ...noUndo, ...thrown, ...readOnly],
      [
        { ok: true },
        { ok: false, code: "OFFICE_WOULD_OVERWRITE_FORMULA" },
        { ok: true },
        { ok: false, code: "OFFICE_SHAPE_MISMATCH" },
        { ok: false, code: "OFFICE_DOCUMENT_READ_ONLY" },
        { ok: false, code: "OFFICE_RANGE_TOO_LARGE" },
        { ok: false, code: "OFFICE_ADDRESS_INVALID" },
        { ok: true },
        { ok: true },
        { ok: false, code: "OFFICE_API_ERROR" },
        { ok: false, code: "OFFICE_DOCUMENT_READ_ONLY" },
      ],
    )
  })

  test("set formula: ok, spill, spill API missing (spilled null), error values and guard refusals", async () => {
    const posted = await run(excel(book()), [
      { action: "office_excel_set_formula", args: { sheet: "S", address: "D1", formulas: [["=1+2"]] } },
      { action: "office_excel_set_formula", args: { sheet: "S", address: "F1", formulas: [["=SEQUENCE(3)"]] } },
      { action: "office_excel_set_formula", args: { sheet: "S", address: "G1", formulas: [["=1/0"]] } },
      { action: "office_excel_set_formula", args: { sheet: "S", address: "G2", formulas: [['=WEBSERVICE("http://x")']] } },
      // N6: the pane's answer to a fullwidth ＝ (F-8). The sidecar now refuses the same input with the same code.
      { action: "office_excel_set_formula", args: { sheet: "S", address: "G3", formulas: [["＝1+2"]] } },
      { action: "office_excel_set_formula", args: { sheet: "S", address: "G4", formulas: [[1]] } },
    ])
    expect(posted[1]!.result.spilled).toEqual(expect.any(Array))
    expect(posted[2]!.result.data.errors.length).toBe(1)
    expect(posted[4]!.result.message).toContain("F-8")
    const noSpill = await run(excel(book({ spillApi: false })), [
      { action: "office_excel_set_formula", args: { sheet: "S", address: "H1", formulas: [["=1+2"]] } },
    ])
    expect(noSpill[0]!.result.spilled).toBeNull()
    const noNames = await run(excel(book({ namesFault: true })), [
      { action: "office_excel_set_formula", args: { sheet: "S", address: "H2", formulas: [["=1+2"]] } },
    ])
    expectAccepted(
      [...posted, ...noSpill, ...noNames],
      [
        { ok: true },
        { ok: true },
        { ok: true },
        { ok: false, code: "OFFICE_FORMULA_REFUSED" },
        { ok: false, code: "OFFICE_FORMULA_REFUSED" },
        { ok: false, code: "OFFICE_INVALID_ARGS" },
        { ok: true },
        { ok: false, code: "OFFICE_FORMULA_REFUSED" },
      ],
    )
  })
})

describe("F-10 T1 + N2: the runner's own refusals pass the sidecar check", () => {
  test("OFFICE_WRONG_HOST, OFFICE_DEADLINE_TOO_SHORT, OFFICE_API_ERROR (thrown) and OFFICE_DOCUMENT_MISMATCH", async () => {
    const word = memory.memoryWordEditActions({ paragraphs: [para("Alpha")], styles: ["Normal"] })
    const executors = {
      ...wordSources(word),
      office_word_read: async () => {
        throw Object.assign(new Error("boom"), { code: "GeneralException" })
      },
    }
    const posted = await run(executors, [
      { action: "office_excel_read", args: { sheet: "S", address: "A1" } },
      { action: "office_excel_write_values", args: { sheet: "S", address: "A1", values: [[1]] } },
      { action: "office_word_replace", args: { paragraph: 0, find: "Alpha", replace: "x" }, deadline: Date.now() + 10 },
      { action: "office_word_read", args: { from: 0, to: 0 } },
    ])
    const mismatch = await run(wordSources(word), [{ action: "office_word_delete", args: { paragraph: 0, find: "Alpha" } }], {
      url: "https://example.invalid/other.docx",
    })
    expectAccepted(
      [...posted, ...mismatch],
      [
        { ok: false, code: "OFFICE_WRONG_HOST" },
        { ok: false, code: "OFFICE_WRONG_HOST" },
        { ok: false, code: "OFFICE_DEADLINE_TOO_SHORT" },
        { ok: false, code: "OFFICE_API_ERROR" },
        { ok: false, code: "OFFICE_DOCUMENT_MISMATCH" },
      ],
    )
  })

  test("OFFICE_ACTION_BUSY when the pane queue is full", async () => {
    const gate: { open?: () => void } = {}
    const opened = new Promise<void>((resolve) => (gate.open = resolve))
    const word = memory.memoryWordActions({ paragraphs: [para("Alpha")] })
    const executors = {
      ...wordSources(word),
      office_word_read: async (args: unknown) => {
        await opened
        return word.read(args)
      },
    }
    const total = (constants.OFFICE_ACTION_QUEUE_MAX as number) + 2
    const pending = run(
      executors,
      Array.from({ length: total }, () => ({ action: "office_word_read" as const, args: { from: 0, to: 0 } })),
    )
    await new Promise((resolve) => setTimeout(resolve, 10))
    gate.open!()
    const posted = await pending
    const busy = posted.filter((item) => item.result.code === "OFFICE_ACTION_BUSY")
    expect(busy.length).toBe(1)
    expectAccepted(
      busy,
      busy.map(() => ({ ok: false, code: "OFFICE_ACTION_BUSY" })),
    )
    expectAccepted(
      posted.filter((item) => item.result.ok),
      posted.filter((item) => item.result.ok).map(() => ({ ok: true })),
    )
  })
})

describe("F-10 N4: the envelope writer and its only parser stay in step", () => {
  test("two calls with the same result compare equal; a different result does not", async () => {
    const { OfficeTool } = await import("../../src/tool/office")
    const cases = [
      { ok: true, action: "office_excel_read", location: "S!A1", data: { cells: [], hidden: true } },
      { ok: true, action: "office_word_read", location: "paragraph 1", data: { paragraphs: [], truncated: true } },
      { ok: false, action: "office_excel_set_formula", code: "OFFICE_FORMULA_REFUSED", message: "F-8" },
    ] as const
    for (const result of cases) {
      const host = result.action.startsWith("office_excel") ? "excel" : "word"
      const first = OfficeTool.toOutput({ ...result, requestID: requestID(), callID: "call_a" } as never, host).output
      const second = OfficeTool.toOutput({ ...result, requestID: requestID(), callID: "call_b" } as never, host).output
      expect(first).not.toBe(second)
      expect(OfficeTool.withoutCallEchoes(first)).toBe(OfficeTool.withoutCallEchoes(second))
      expect(OfficeTool.withoutCallEchoes(first)).not.toContain("call_a")
      const other = OfficeTool.toOutput({ ...result, location: "elsewhere", requestID: requestID(), callID: "call_a" } as never, host)
      expect(OfficeTool.withoutCallEchoes(other.output)).not.toBe(OfficeTool.withoutCallEchoes(first))
    }
  })
})
