// 1.3.5 row F-6 (decision C28): the two pane defects row 46a found.
// F-46a-1: every Excel write refusal is a valid failed write result (register §2.2: ok:false,
//   verified:false, an error code, no data), so the runner's SEC-18 check passes and the
//   sidecar gets the real code instead of OFFICE_API_ERROR "InvalidResult".
// F-46a-2: a malformed office.action.requested frame (requestID not `ofa_<26>`, empty callID,
//   unknown action, args not an object) never reaches an executor: the stream drops it and the
//   runner refuses it again before queueing (defence in depth, SEC-18 request side).
import { describe, expect, test } from "bun:test"
import { OFFICE_ACTION_ERROR_CODES, OFFICE_EXCEL_WRITE_CELLS_MAX, type OfficeActionResult } from "../constants"
import { memoryExcelWorkbook } from "../host/memory"
import { initialStream, reduceStream, type OfficeActionRequest } from "../state/stream"
import type { ExcelActionOutcome } from "./excel"
import { checkActionResult, createActionRunner, createSnapshotStore, officeExecutors, type ActionExecutor } from "./runner"

type Book = Parameters<typeof memoryExcelWorkbook>[0]

const SES = "ses_ffffffffffffffffffffffffff"
const rid = (n: number) => "ofa_" + String(n).padStart(26, "0")

const evaluate: NonNullable<Book["evaluate"]> = (formula) => {
  const upper = formula.toUpperCase()
  if (upper === "=WEBSERVICEX(A1)") return { value: "#NAME?", formula: "=_xlfn.WEBSERVICE(A1)" }
  const sequence = /^=SEQUENCE\((\d+)\)$/.exec(upper)
  if (sequence) return { value: 1, formula: upper, spill: { rows: Number(sequence[1]), columns: 1 } }
  return { value: 0, formula }
}

const book = (extra: Partial<Book> = {}) =>
  memoryExcelWorkbook({
    sheets: [{ name: "Sheet1", cells: { A1: "Item", B2: 1, B3: 2, C2: { value: 3, formula: "=B2+B3" } } }],
    evaluate,
    ...extra,
  })

const BIG = Array.from({ length: OFFICE_EXCEL_WRITE_CELLS_MAX + 1 }, () => [1])
const BIG_F = Array.from({ length: OFFICE_EXCEL_WRITE_CELLS_MAX + 1 }, () => ["=1"])

// [name, expected code, run]
type Case = [string, string, () => Promise<ExcelActionOutcome>]
const snapshots = () => createSnapshotStore()
const values = (args: unknown, extra?: Partial<Book>) => () => book(extra).writeValues(args, snapshots())
const formula = (args: unknown, extra?: Partial<Book>) => () => book(extra).setFormula(args, snapshots())

const writeCases: Case[] = [
  ["values: args not an object", "OFFICE_INVALID_ARGS", values("x")],
  ["values: unknown key", "OFFICE_INVALID_ARGS", values({ sheet: "Sheet1", address: "D1", values: [[1]], extra: 1 })],
  ["values: external workbook address", "OFFICE_ADDRESS_INVALID", values({ sheet: "Sheet1", address: "[Other.xlsx]Sheet1!A1", values: [[1]] })],
  ["values: whole column", "OFFICE_ADDRESS_INVALID", values({ sheet: "Sheet1", address: "D:D", values: [[1]] })],
  ["values: over the cell cap", "OFFICE_RANGE_TOO_LARGE", values({ sheet: "Sheet1", address: `D1:D${BIG.length}`, values: BIG })],
  ["values: shape mismatch", "OFFICE_SHAPE_MISMATCH", values({ sheet: "Sheet1", address: "D1:D2", values: [[1]] })],
  ["values: unknown sheet", "OFFICE_SHEET_NOT_FOUND", values({ sheet: "Nope", address: "D1", values: [[1]] })],
  ["values: read-only workbook", "OFFICE_DOCUMENT_READ_ONLY", values({ sheet: "Sheet1", address: "D1", values: [[1]] }, { readOnly: true })],
  ["values: over a formula", "OFFICE_WOULD_OVERWRITE_FORMULA", values({ sheet: "Sheet1", address: "C2", values: [[9]] })],
  ["values: thrown host error", "OFFICE_API_ERROR", values({ sheet: "Sheet1", address: "D1", values: [[1]] }, { fault: "write" })],
  ["formula: args not an object", "OFFICE_INVALID_ARGS", formula([1])],
  ["formula: external workbook address", "OFFICE_ADDRESS_INVALID", formula({ sheet: "Sheet1", address: "[Other.xlsx]Sheet1!A1", formulas: [["=1"]] })],
  ["formula: over the cell cap", "OFFICE_RANGE_TOO_LARGE", formula({ sheet: "Sheet1", address: `F1:F${BIG_F.length}`, formulas: BIG_F })],
  ["formula: shape mismatch", "OFFICE_SHAPE_MISMATCH", formula({ sheet: "Sheet1", address: "F1:F2", formulas: [["=1"]] })],
  ["formula: unknown sheet", "OFFICE_SHEET_NOT_FOUND", formula({ sheet: "Nope", address: "F1", formulas: [["=1"]] })],
  ["formula: read-only workbook", "OFFICE_DOCUMENT_READ_ONLY", formula({ sheet: "Sheet1", address: "F1", formulas: [["=1"]] }, { readOnly: true })],
  ["formula: guard refusal (WEBSERVICE)", "OFFICE_FORMULA_REFUSED", formula({ sheet: "Sheet1", address: "F1", formulas: [['=WEBSERVICE("https://x.test")']] })],
  ["formula: F-R refusal after the write", "OFFICE_FORMULA_REFUSED", formula({ sheet: "Sheet1", address: "F1", formulas: [["=WEBSERVICEX(A1)"]] })],
  ["formula: spill over the cell cap", "OFFICE_RANGE_TOO_LARGE", formula({ sheet: "Sheet1", address: "F1", formulas: [["=SEQUENCE(5000)"]] })],
  ["formula: thrown host error", "OFFICE_API_ERROR", formula({ sheet: "Sheet1", address: "F1", formulas: [["=1"]] }, { fault: "write" })],
]

describe("F-46a-1: every Excel write refusal is a valid failed write result", () => {
  for (const [name, code, run] of writeCases) {
    test(name, async () => {
      const outcome = await run()
      expect(outcome).toMatchObject({ ok: false, verified: false, code })
      expect(OFFICE_ACTION_ERROR_CODES as readonly string[]).toContain(outcome.code!)
      expect(outcome.data).toBeUndefined()
      const request = { requestID: rid(1), callID: "call_1", action: outcome.action }
      expect(checkActionResult({ ...outcome, ...request }, request)).toBeUndefined()
    })
  }

  test("read refusals still carry no verified (register §2.2: verified on writes only)", async () => {
    const reads = [
      await book().read({ sheet: "Sheet1" }),
      await book().read({ sheet: "Sheet1", address: "A1,B2" }),
      await book().read({ sheet: "Nope", address: "A1" }),
      await book().readOutline({ extra: 1 }),
      await book({ fault: "read" }).read({ sheet: "Sheet1", address: "A1" }),
    ]
    for (const outcome of reads) {
      expect(outcome.ok).toBe(false)
      expect("verified" in outcome).toBe(false)
      const request = { requestID: rid(2), callID: "call_2", action: outcome.action }
      expect(checkActionResult({ ...outcome, ...request }, request)).toBeUndefined()
    }
  })

  test("through the runner the sidecar gets the real code, never InvalidResult", async () => {
    const posted: OfficeActionResult[] = []
    const twin = book()
    const runner = createActionRunner({
      executors: officeExecutors({ host: "Excel", excel: twin }),
      post: async (_sessionID, _requestID, result) => {
        posted.push(result)
        return { status: 204 }
      },
      documentUrl: () => "/Users/x/book.xlsx",
      now: () => 1_000,
    })
    runner.bind(SES)
    const base = { sessionID: SES, deadline: 1_000 + 30_000 }
    runner.request({ ...base, requestID: rid(1), callID: "c1", action: "office_excel_set_formula", args: { sheet: "Sheet1", address: "F1", formulas: [["=HYPERLINK(\"https://x.test\")"]] } })
    runner.request({ ...base, requestID: rid(2), callID: "c2", action: "office_excel_write_values", args: { sheet: "Sheet1", address: "C2", values: [[9]] } })
    runner.request({ ...base, requestID: rid(3), callID: "c3", action: "office_excel_write_values", args: { sheet: "Nope", address: "A1", values: [[9]] } })
    await runner.idle()
    expect(posted.map((result) => [result.requestID, result.ok, result.verified, result.code])).toEqual([
      [rid(1), false, false, "OFFICE_FORMULA_REFUSED"],
      [rid(2), false, false, "OFFICE_WOULD_OVERWRITE_FORMULA"],
      [rid(3), false, false, "OFFICE_SHEET_NOT_FOUND"],
    ])
    expect(posted.every((result) => result.message !== "InvalidResult" && result.data === undefined)).toBe(true)
    expect(twin.book.sheets[0]!.cells.F1).toBeUndefined()
    expect(twin.book.sheets[0]!.cells.C2).toMatchObject({ formula: "=B2+B3" })
  })
})

// ---------- F-46a-2 ----------

const MALFORMED: [string, Record<string, unknown>][] = [
  ["requestID too short", { requestID: "ofa_short" }],
  ["requestID too long", { requestID: "ofa_" + "0".repeat(27) }],
  ["requestID wrong prefix", { requestID: "req_" + "0".repeat(26) }],
  ["requestID with a non-alphanumeric", { requestID: "ofa_" + "0".repeat(25) + "-" }],
  ["requestID with a trailing newline", { requestID: rid(1) + "\n" }],
  ["callID empty", { callID: "" }],
  ["action unknown", { action: "office_bash" }],
  ["args an array", { args: [1] }],
]

describe("F-46a-2: a malformed request frame never reaches an executor", () => {
  const frame = (properties: Record<string, unknown>) => ({ type: "office.action.requested", properties })
  const valid = {
    sessionID: SES,
    requestID: rid(1),
    callID: "call_1",
    action: "office_word_delete",
    args: { paragraph: 0, whole: true, expect: "Alpha." },
    deadline: 1_000 + 30_000,
  }
  const known = () => reduceStream(initialStream(), { type: "sessionKnown", sessionID: SES }).state

  test("the stream turns the well-formed frame into one officeAction effect (control)", () => {
    expect(reduceStream(known(), { type: "frame", frame: frame(valid) }).effects).toHaveLength(1)
  })

  for (const [name, extra] of MALFORMED) {
    test(`stream drops: ${name}`, () => {
      expect(reduceStream(known(), { type: "frame", frame: frame({ ...valid, ...extra }) }).effects).toEqual([])
    })
  }

  test("stream drops a cancel whose requestID is not the register shape", () => {
    for (const requestID of ["ofa_short", "x", rid(1) + " "]) {
      const cancel = { type: "office.action.cancelled", properties: { sessionID: SES, requestID, reason: "aborted" } }
      expect(reduceStream(known(), { type: "frame", frame: cancel }).effects).toEqual([])
    }
  })

  test("runner.request refuses a malformed request before queueing: nothing runs, nothing is posted", async () => {
    const ran: unknown[] = []
    const posted: unknown[] = []
    const executor: ActionExecutor = async (args) => {
      ran.push(args)
      return { ok: true, verified: true, location: "paragraph 1" }
    }
    const runner = createActionRunner({
      executors: { office_word_delete: executor, office_word_read: executor },
      post: async (_s, _r, result) => {
        posted.push(result)
        return { status: 204 }
      },
      documentUrl: () => "/Users/x/report.docx",
      now: () => 1_000,
    })
    runner.bind(SES)
    for (const [, extra] of MALFORMED) runner.request({ ...valid, ...extra } as unknown as OfficeActionRequest)
    runner.request({ ...valid, requestID: rid(2), args: "x" } as unknown as OfficeActionRequest)
    await runner.idle()
    expect(ran).toEqual([])
    expect(posted).toEqual([])
    // control: the same request well formed runs once and is answered.
    runner.request(valid as OfficeActionRequest)
    await runner.idle()
    expect(ran).toHaveLength(1)
    expect(posted).toHaveLength(1)
  })
})
