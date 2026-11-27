// Row 41 (1.3.5): office_excel_set_formula (register §2.4 A8, §2.6 Excel formulas, §6 guard and
// F-R, SEC-31 spill). U-pane twin tests: every scenario runs on the Office.js executor
// (`officeExcelActions` over a fake ExcelApi object model) and on the in-memory twin
// (`memoryExcelWorkbook`); outcomes, cells and assignment order must be identical.
// AC-XF-1, AC-XF-5, AC-XF-6, AC-XF-7, AC-SEC-31 (T-SEC-31), AC-SEC-33 (T-SEC-33).
import { afterEach, describe, expect, test } from "bun:test"
import { OFFICE_EXCEL_WRITE_CELLS_MAX, type OfficeActionResult } from "../constants"
import { address } from "../excel"
import { memoryExcelAssign, memoryExcelWorkbook } from "../host/memory"
import { createTranslate } from "../i18n/translate"
import type { OfficeActionRequest } from "../state/stream"
import "../views/solid-test"
import { officeExcelActions, type ExcelActionOutcome, type ExcelActions, type ExcelArea } from "./excel"
import { checkActionResult, createSnapshotStore, type SnapshotStore } from "./runner"

// After the Solid test plugin: activity.tsx (K07, K27, K28 lines) must compile as Solid JSX.
const { activityLines } = await import("../views/activity")

type Book = Parameters<typeof memoryExcelWorkbook>[0]
type Cell = Book["sheets"][number]["cells"][string]
type Assigned = { property: "numberFormat" | "values" | "formula"; a1: string }

const ALL_SETS = ["ExcelApi 1.1", "ExcelApi 1.4", "ExcelApi 1.7", "ExcelApi 1.9", "ExcelApi 1.12", "ExcelApi 1.20"]
const ACTION = "office_excel_set_formula"

const parts = (cell: Cell | undefined) =>
  typeof cell === "object" && cell !== null
    ? cell
    : { value: cell, formula: undefined, numberFormat: undefined, spillParent: undefined, spill: undefined }

const toIndex = (letters: string) => [...letters].reduce((t, l) => t * 26 + l.charCodeAt(0) - 64, 0) - 1

function used(cells: Record<string, Cell>): ExcelArea | null {
  const keys = Object.entries(cells)
    .filter(([, cell]) => {
      const { value, formula } = parts(cell)
      return (value !== "" && value !== null && value !== undefined) || formula !== undefined
    })
    .map(([key]) => /^([A-Z]+)(\d+)$/.exec(key)!)
    .map((m) => ({ row: Number(m[2]) - 1, col: toIndex(m[1]) }))
  if (keys.length === 0) return null
  const rows = keys.map((k) => k.row)
  const cols = keys.map((k) => k.col)
  const top = Math.min(...rows)
  const left = Math.min(...cols)
  return { rowIndex: top, columnIndex: left, rowCount: Math.max(...rows) - top + 1, columnCount: Math.max(...cols) - left + 1 }
}

// ---------- fake ExcelApi object model (formulas, spill, names, tables, protection, run options) ----------

type FakeOptions = { sets?: string[]; undo?: "accept" | "reject" }

function installBook(book: Book, options: FakeOptions = {}) {
  const sets = options.sets ?? ALL_SETS
  const assigned: Assigned[] = []
  const runs: unknown[] = []
  const load = () => undefined
  const sheetOf = (name: string) => {
    const sheet = book.sheets.find((item) => item.name.toLowerCase() === name.toLowerCase())
    if (!sheet) throw Object.assign(new Error("ItemNotFound"), { code: "ItemNotFound" })
    return sheet
  }
  const range = (sheet: Book["sheets"][number], rowIndex: number, columnIndex: number, rowCount: number, columnCount: number) => {
    const grid = <T,>(pick: (cell: ReturnType<typeof parts>) => T) =>
      Array.from({ length: rowCount }, (_, r) =>
        Array.from({ length: columnCount }, (_, c) => pick(parts(sheet.cells[address(rowIndex + r, columnIndex + c, 1, 1)]))),
      )
    const first = address(rowIndex, columnIndex, 1, 1)
    return {
      load,
      get values() {
        return grid((cell) => cell.value ?? "")
      },
      get formulas() {
        return grid((cell) => cell.formula ?? cell.value ?? "")
      },
      // Excel stores what is assigned like typed input; a formula is computed (twin evaluate).
      set formulas(input: unknown[][]) {
        if (book.fault === "write") throw Object.assign(new Error("simulated Office.js error"), { code: "GeneralException" })
        assigned.push({ property: "formula", a1: first })
        input.forEach((row, r) =>
          row.forEach((value, c) => {
            const a1 = address(rowIndex + r, columnIndex + c, 1, 1)
            memoryExcelAssign(sheet.cells, a1, value as string, book.evaluate)
            if (book.afterWrite) sheet.cells[a1] = book.afterWrite(sheet.name, a1, sheet.cells[a1])
          }),
        )
      },
      get numberFormat() {
        return grid((cell) => cell.numberFormat ?? "General")
      },
      set numberFormat(input: unknown[][]) {
        assigned.push({ property: "numberFormat", a1: first })
        input.forEach((row, r) =>
          row.forEach((value, c) => {
            const a1 = address(rowIndex + r, columnIndex + c, 1, 1)
            sheet.cells[a1] = { ...parts(sheet.cells[a1]), numberFormat: value as string }
          }),
        )
      },
      getSpillingToRangeOrNullObject: () => {
        const spill = parts(sheet.cells[first]).spill
        return {
          load,
          isNullObject: spill === undefined,
          address: spill ? `${sheet.name}!${address(rowIndex, columnIndex, spill.rows, spill.columns).replace(/([A-Z]+)(\d+)/g, "$$$1$$$2")}` : "",
        }
      },
      // Office.js returns the sheet-qualified absolute address of the anchor ("Sheet1!$B$1").
      getSpillParentOrNullObject: () => {
        const parent = parts(sheet.cells[first]).spillParent
        return { load, isNullObject: parent === undefined, address: parent ? `${sheet.name}!${parent.replace(/([A-Z]+)(\d+)/, "$$$1$$$2")}` : "" }
      },
    }
  }
  const namedItems = (scope: string | undefined) => ({
    load,
    get items() {
      if (book.namesFault) throw Object.assign(new Error("simulated Office.js error"), { code: "GeneralException" })
      return (book.names ?? []).filter((item) => item.sheet === scope).map((item) => ({ name: item.name, formula: item.refersTo, value: "" }))
    },
  })
  const worksheet = (sheet: Book["sheets"][number]) => ({
    name: sheet.name,
    visibility: sheet.visibility ?? "Visible",
    load,
    names: namedItems(sheet.name),
    protection: { protected: sheet.protected === true, load },
    getUsedRangeOrNullObject: () => {
      const area = used(sheet.cells)
      return { isNullObject: area === null, ...(area ?? {}), load }
    },
    getRangeByIndexes: (rowIndex: number, columnIndex: number, rowCount: number, columnCount: number) =>
      range(sheet, rowIndex, columnIndex, rowCount, columnCount),
  })
  const context = {
    workbook: {
      worksheets: {
        get items() {
          return book.sheets.map(worksheet)
        },
        load,
        getItem: (name: string) => worksheet(sheetOf(name)),
        getActiveWorksheet: () => {
          throw new Error("active sheet used")
        },
      },
      names: namedItems(undefined),
      tables: {
        load,
        get items() {
          return (book.tables ?? []).map((table) => ({
            name: table.name,
            worksheet: { name: table.sheet, load },
            getRange: () => ({ load, address: `${table.sheet}!${table.address}` }),
          }))
        },
      },
      getSelectedRange: () => {
        throw new Error("selection used")
      },
    },
    sync: async () => {
      if (book.fault === "read") throw Object.assign(new Error("simulated Office.js error"), { code: "GeneralException" })
    },
  }
  Object.assign(globalThis, {
    Office: {
      context: {
        requirements: { isSetSupported: (name: string, version: string) => sets.includes(`${name} ${version}`) },
        document: { mode: book.readOnly ? "readOnly" : "readWrite" },
      },
    },
    Excel: {
      run: (first: unknown, second?: (ctx: typeof context) => Promise<unknown>) => {
        runs.push(second ? first : "none")
        if (!second) return (first as (ctx: typeof context) => Promise<unknown>)(context)
        if (options.undo === "reject") return Promise.reject(Object.assign(new Error("x"), { code: "InvalidArgument" }))
        return second(context)
      },
    },
  })
  return { assigned, runs }
}

afterEach(() => {
  Object.assign(globalThis, { Office: undefined, Excel: undefined })
})

type Twin = { actions: ExcelActions; book: Book; assigned: Assigned[]; snapshots: SnapshotStore }

const twins: [string, (book: Book, options?: FakeOptions) => Twin][] = [
  [
    "office executor",
    (book, options) => ({ actions: officeExcelActions(), book, snapshots: createSnapshotStore(), ...installBook(book, options) }),
  ],
  [
    "memory twin",
    (book, options) => {
      const memory = memoryExcelWorkbook({ ...book, ...(options?.undo === "reject" ? { mergeUndoGroup: false } : {}) })
      return { actions: memory, book: memory.book, assigned: memory.assigned, snapshots: createSnapshotStore() }
    },
  ],
]

// Runs `scenario` on both twins (fresh book each) and requires identical outcomes, cells and assignments.
async function both<T>(book: () => Book, scenario: (twin: Twin) => Promise<T>, options?: FakeOptions) {
  const results: { outcome: T; cells: unknown; assigned: Assigned[] }[] = []
  for (const [, make] of twins) {
    const twin = make(book(), options)
    const outcome = await scenario(twin)
    results.push({ outcome, cells: structuredClone(twin.book.sheets), assigned: twin.assigned })
  }
  expect(results[1]).toEqual(results[0])
  return results[0]
}

const cellsOf = (result: { cells: unknown }) => (result.cells as Book["sheets"])[0].cells

// A tiny evaluator: SUM over the B column of the base book, case normalisation, errors, SEQUENCE spill.
const evaluate: NonNullable<Book["evaluate"]> = (formula) => {
  const upper = formula.toUpperCase()
  if (upper === "=SUM(B2:B5)") return { value: 10, formula: "=SUM(B2:B5)" }
  if (upper === "=1/0") return { value: "#DIV/0!", formula: "=1/0" }
  // A listed built-in the running build lacks (BK-D2: an unknown name is refused before the write).
  if (upper === "=GROUPBY(1)") return { value: "#NAME?", formula: "=GROUPBY(1)" }
  // T-SEC-33 simulated divergence: Excel stores a name the pre-check never saw (BK-D2: the sent
  // name must be a built-in to reach the write, so the twin rewrites ENCODEURL).
  if (upper === "=ENCODEURL(A1)") return { value: "#NAME?", formula: "=_xlfn.WEBSERVICE(A1)" }
  const sequence = /^=SEQUENCE\((\d+)(?:,(\d+))?\)$/.exec(upper)
  if (sequence) return { value: 1, formula: upper, spill: { rows: Number(sequence[1]), columns: Number(sequence[2] ?? 1) } }
  return { value: 0, formula }
}

const base = (extra: Partial<Book> = {}): Book => ({
  sheets: [{ name: "Sheet1", cells: { B2: 1, B3: 2, B4: 3, B5: 4, C6: 7, A10: "keep" } }],
  tables: [{ name: "Table1", sheet: "Sheet1", address: "B1:B5" }],
  names: [{ name: "Rate", refersTo: "=Sheet1!$B$2" }],
  evaluate,
  ...extra,
})

const set = (twin: Twin, args: unknown) => twin.actions.setFormula(args, twin.snapshots)

const request = (args: Record<string, unknown>): OfficeActionRequest =>
  ({ requestID: `ofa_${"A".repeat(26)}`, callID: "call-1", action: ACTION, args, sessionID: "ses_x", deadline: 0 }) as unknown as OfficeActionRequest

const lines = (args: Record<string, unknown>, outcome: ExcelActionOutcome) =>
  activityLines(
    [{ type: "result", request: request(args), result: { ...outcome, requestID: `ofa_${"A".repeat(26)}`, callID: "call-1" } as OfficeActionResult, status: 200 }],
    createTranslate("en"),
  )

describe("AC-XF-1 set-formula writes the formula", () => {
  test("=SUM(B2:B5) in Sheet1!C6: formula stored, changed listed, verified, K07 activity line", async () => {
    const args = { sheet: "Sheet1", address: "C6", formulas: [["=SUM(B2:B5)"]] }
    const result = await both(base, (twin) => set(twin, args))
    expect(result.outcome).toEqual({
      ok: true,
      action: ACTION,
      location: "Sheet1!C6",
      verified: true,
      undoGroup: true,
      snapshotID: "snap-1",
      spilled: [],
      data: { changed: ["C6"], errors: [] },
    })
    expect(cellsOf(result).C6).toEqual({ value: 10, formula: "=SUM(B2:B5)" })
    expect(result.assigned).toEqual([{ property: "formula", a1: "C6" }])
    expect(lines(args, result.outcome)[0].text).toBe("Set formula in Sheet1!C6")
    expect(checkActionResult({ ...result.outcome, requestID: `ofa_${"A".repeat(26)}`, callID: "call-1" })).toBeUndefined()
  })

  test("Excel case normalisation is accepted (=sum(b2:b5) stored as =SUM(B2:B5) is verified)", async () => {
    const result = await both(base, (twin) => set(twin, { sheet: "sheet1", address: "c6", formulas: [["=sum(b2:b5)"]] }))
    expect(result.outcome.ok).toBe(true)
    expect(result.outcome.verified).toBe(true)
    expect(cellsOf(result).C6).toEqual({ value: 10, formula: "=SUM(B2:B5)" })
  })

  test("a 2 x 2 block: one formulas assignment, every cell listed in changed", async () => {
    const result = await both(base, (twin) =>
      set(twin, { sheet: "Sheet1", address: "D2:E3", formulas: [["=B2*2", "=B3*2"], ["=Rate+1", "=SUM(Table1[Col])"]] }),
    )
    expect(result.outcome.ok).toBe(true)
    expect(result.outcome.data).toEqual({ changed: ["D2", "E2", "D3", "E3"], errors: [] })
    expect(result.assigned).toEqual([{ property: "formula", a1: "D2" }])
  })

  test("a text-formatted (@) cell keeps the formula as text: verified false with excerpts", async () => {
    const book = () => base({ sheets: [{ name: "Sheet1", cells: { C6: { value: "", numberFormat: "@" } } }] })
    const result = await both(book, (twin) => set(twin, { sheet: "Sheet1", address: "C6", formulas: [["=1+1"]] }))
    expect(result.outcome).toMatchObject({ ok: true, verified: false, data: { changed: ["C6"], errors: [], expected: 'C6: "=1+1"', actual: 'C6: "=1+1"' } })
  })

  test("undo group: accepted (true), rejected by the host (false, the write still runs)", async () => {
    const args = { sheet: "Sheet1", address: "C6", formulas: [["=SUM(B2:B5)"]] }
    const rejected = await both(base, (twin) => set(twin, args), { undo: "reject" })
    expect(rejected.outcome).toMatchObject({ ok: true, undoGroup: false })
    expect(cellsOf(rejected).C6).toEqual({ value: 10, formula: "=SUM(B2:B5)" })
  })
})

describe("AC-XF-5 error values", () => {
  test("=1/0 returns ok, verified false, errors [{a1, error}]", async () => {
    const result = await both(base, (twin) => set(twin, { sheet: "Sheet1", address: "D1:D2", formulas: [["=1/0"], ["=GROUPBY(1)"]] }))
    expect(result.outcome).toMatchObject({
      ok: true,
      verified: false,
      data: {
        changed: ["D1", "D2"],
        errors: [
          { a1: "D1", error: "#DIV/0!" },
          { a1: "D2", error: "#NAME?" },
        ],
      },
    })
    expect(result.outcome.data).not.toHaveProperty("expected")
  })
})

describe("AC-XF-6 / T-SEC-31 spill", () => {
  test("=SEQUENCE(5) in B2 reports spilled [B3:B6] and activity K27", async () => {
    const book = () => base({ sheets: [{ name: "Sheet1", cells: { A1: 1 } }] })
    const args = { sheet: "Sheet1", address: "B2", formulas: [["=SEQUENCE(5)"]] }
    const result = await both(book, (twin) => set(twin, args))
    expect(result.outcome).toMatchObject({ ok: true, verified: true, spilled: ["B3:B6"], data: { changed: ["B2"], errors: [] } })
    expect(cellsOf(result).B6).toEqual({ value: 0, spillParent: "B2" })
    expect(lines(args, result.outcome)[0].details).toContain("Spilled into B3:B6")
  })

  test("a 3 x 3 spill from a one-cell address lists the side and the rows below", async () => {
    const result = await both(base, (twin) => set(twin, { sheet: "Sheet1", address: "F1", formulas: [["=SEQUENCE(3,3)"]] }))
    expect(result.outcome.spilled).toEqual(["G1:H1", "F2:H3"])
  })

  test("a spill blocked by a non-empty cell: #SPILL! in errors, nothing spilled", async () => {
    const result = await both(base, (twin) => set(twin, { sheet: "Sheet1", address: "B1", formulas: [["=SEQUENCE(3)"]] }))
    // B2 holds a value, so the anchor shows #SPILL! and nothing spills.
    expect(result.outcome).toMatchObject({ ok: true, verified: false, spilled: [], data: { errors: [{ a1: "B1", error: "#SPILL!" }] } })
    expect(cellsOf(result).B2).toBe(1)
  })

  test("=SEQUENCE(5000) is restored in the same run and refused with OFFICE_RANGE_TOO_LARGE", async () => {
    const book = () => base({ sheets: [{ name: "Sheet1", cells: { B2: { value: 5, formula: "=2+3", numberFormat: "0.00" } } }] })
    const result = await both(book, (twin) => set(twin, { sheet: "Sheet1", address: "B2", formulas: [["=SEQUENCE(5000)"]] }))
    expect(result.outcome).toMatchObject({ ok: false, action: ACTION, code: "OFFICE_RANGE_TOO_LARGE" })
    expect(result.outcome.message).toContain(`${OFFICE_EXCEL_WRITE_CELLS_MAX}`)
    // Restored: the old formula and format, no spilled cells left.
    expect(Object.keys(cellsOf(result))).toEqual(["B2"])
    expect(cellsOf(result).B2).toMatchObject({ formula: "=2+3", numberFormat: "0.00" })
    expect(result.assigned.map((item) => item.property)).toEqual(["formula", "numberFormat", "formula"])
  })

  test("exactly at the cap is kept: 1 written + 1 999 spilled", async () => {
    const result = await both(base, (twin) => set(twin, { sheet: "Sheet1", address: "J1", formulas: [["=SEQUENCE(2000)"]] }))
    expect(result.outcome).toMatchObject({ ok: true, spilled: ["J2:J2000"] })
  })

  test("no spill API: spilled null and activity K28", async () => {
    const args = { sheet: "Sheet1", address: "F1", formulas: [["=SEQUENCE(5)"]] }
    const run = async (twin: Twin) => set(twin, args)
    const office = installBook(base(), { sets: ALL_SETS.filter((set) => set !== "ExcelApi 1.12") })
    const fromOffice = await officeExcelActions().setFormula(args, createSnapshotStore())
    expect(office.assigned.length).toBe(1)
    const memory = memoryExcelWorkbook(base({ spillApi: false }))
    const fromMemory = await run({ actions: memory, book: memory.book, assigned: memory.assigned, snapshots: createSnapshotStore() })
    expect(fromMemory).toEqual(fromOffice)
    expect(fromOffice).toMatchObject({ ok: true, spilled: null })
    expect(lines(args, fromOffice)[0].details).toContain("Spilled cells could not be listed")
  })
})

// 1.3.5 BK-D2 (CS-5, C26): a set-formula into a cell another formula spills into would turn that
// anchor into #SPILL! outside `address`; it is refused before anything is written.
describe("CS-5: set-formula into another formula's spill", () => {
  const spilling = (extra: Partial<Book> = {}) =>
    base({
      sheets: [
        {
          name: "Sheet1",
          cells: {
            B1: { value: 1, formula: "=SEQUENCE(3)", spill: { rows: 3, columns: 1 } },
            B2: { value: 0, spillParent: "B1" },
            B3: { value: 0, spillParent: "B1" },
          },
        },
      ],
      ...extra,
    })

  test("fails at base: B1 spills to B1:B3, set_formula on B2 is refused and nothing is written", async () => {
    const result = await both(spilling, (twin) => set(twin, { sheet: "Sheet1", address: "B2", formulas: [["=1+1"]] }))
    expect(result.outcome).toMatchObject({ ok: false, action: ACTION, code: "OFFICE_WOULD_OVERWRITE_FORMULA", verified: false })
    expect(result.outcome.message).toBe(
      "Nothing was written: B2 is filled by the spill of the formula in B1, and writing there would turn it into #SPILL!. Clear or change B1 first, or include B1 in address.",
    )
    expect(result.assigned).toEqual([])
    expect(cellsOf(result).B2).toEqual({ value: 0, spillParent: "B1" })
    expect(result.outcome.data).toBeUndefined()
  })

  test("several cells and two anchors are named; the message stays within 300 characters", async () => {
    const book = () =>
      base({
        sheets: [
          {
            name: "Sheet1",
            cells: {
              A1: { value: 1, formula: "=SEQUENCE(1,3)", spill: { rows: 1, columns: 3 } },
              B1: { value: 0, spillParent: "A1" },
              C1: { value: 0, spillParent: "A1" },
              D1: { value: 1, formula: "=SEQUENCE(3)", spill: { rows: 3, columns: 1 } },
              D2: { value: 0, spillParent: "D1" },
              D3: { value: 0, spillParent: "D1" },
            },
          },
        ],
      })
    const result = await both(book, (twin) =>
      set(twin, { sheet: "Sheet1", address: "B1:D2", formulas: [["=1", "=2", "=3"], ["=4", "=5", "=6"]] }),
    )
    expect(result.outcome).toMatchObject({ ok: false, code: "OFFICE_WOULD_OVERWRITE_FORMULA" })
    // D1 is inside the address (its formula is replaced), so only A1's spill blocks: B1 and C1.
    expect(result.outcome.message).toContain("B1, C1 are filled by the spill of the formula in A1")
    expect(result.outcome.message).not.toContain("D2")
    expect(result.outcome.message!.length).toBeLessThanOrEqual(300)
    expect(result.assigned).toEqual([])
  })

  test("the anchor itself inside the address: written, the replaced formula listed in changed only", async () => {
    const result = await both(spilling, (twin) =>
      set(twin, { sheet: "Sheet1", address: "B1:B2", formulas: [["=1+1"], ["=2+2"]] }),
    )
    expect(result.outcome).toMatchObject({ ok: true, data: { changed: ["B1", "B2"], errors: [] } })
    expect(cellsOf(result).B3).toBeUndefined()
  })

  test("without the spill API (ExcelApi 1.12) the write runs as before", async () => {
    const args = { sheet: "Sheet1", address: "B2", formulas: [["=1+1"]] }
    installBook(spilling(), { sets: ALL_SETS.filter((set) => set !== "ExcelApi 1.12") })
    const fromOffice = await officeExcelActions().setFormula(args, createSnapshotStore())
    const memory = memoryExcelWorkbook(spilling({ spillApi: false }))
    const fromMemory = await memory.setFormula(args, createSnapshotStore())
    expect(fromMemory).toEqual(fromOffice)
    expect(fromOffice).toMatchObject({ ok: true, spilled: null, data: { changed: ["B2"] } })
  })

  test("an unknown called name is refused before the write (CS-4), not after it", async () => {
    const result = await both(base, (twin) => set(twin, { sheet: "Sheet1", address: "C6", formulas: [["=WEBSERVICEX(A1)"]] }))
    expect(result.outcome).toMatchObject({ ok: false, code: "OFFICE_FORMULA_REFUSED" })
    expect(result.outcome.message).toStartWith("Nothing was written: C6 F-6 WEBSERVICEX")
    expect(result.assigned).toEqual([])
  })
})

describe("AC-XF-7 / T-SEC-33 post-write re-check F-R", () => {
  test("a twin that normalises ENCODEURL( to _xlfn.WEBSERVICE( restores the snapshot and returns F-R", async () => {
    const result = await both(base, (twin) => set(twin, { sheet: "Sheet1", address: "C6", formulas: [["=ENCODEURL(A1)"]] }))
    expect(result.outcome).toMatchObject({ ok: false, action: ACTION, code: "OFFICE_FORMULA_REFUSED" })
    expect(result.outcome.message).toContain("F-R")
    expect(result.outcome.message).toContain("F-1 WEBSERVICE")
    expect(cellsOf(result).C6).toEqual({ value: 7 })
    expect(result.assigned.map((item) => item.property)).toEqual(["formula", "numberFormat", "formula"])
  })

  test("a name that changes to a refused target between the pre-check and the re-check is caught (names re-read)", async () => {
    let flipped = false
    const result = await both(base, async (twin) => {
      const original = twin.book.evaluate!
      twin.book.evaluate = (formula) => {
        // Excel resolving the write redefines Rate (simulates a name Office.js lists only after the write).
        twin.book.names = [{ name: "Rate", refersTo: '=WEBSERVICE("http://x")' }]
        flipped = true
        return original(formula)
      }
      return set(twin, { sheet: "Sheet1", address: "C6", formulas: [["=Rate*2"]] })
    })
    expect(flipped).toBe(true)
    expect(result.outcome).toMatchObject({ ok: false, code: "OFFICE_FORMULA_REFUSED" })
    expect(result.outcome.message).toContain("F-R")
    expect(cellsOf(result).C6).toEqual({ value: 7 })
  })
})

describe("guard before the write (U2, C16)", () => {
  const refusedCases: [string, unknown, string][] = [
    ["F-1 WEBSERVICE", [['=WEBSERVICE("https://x")']], "F-1"],
    ["reply text without = (F-8)", [["SUM(A1:A3)"]], "F-8"],
    ["a sentence (F-8)", [["The total is 10"]], "F-8"],
    ["fullwidth equals (F-8)", [["＝SUM(A1)"]], "F-8"],
    ["external workbook (F-3)", [["=[Book.xlsx]Sheet1!A1"]], "F-"],
    ["HYPERLINK (F-1)", [['=HYPERLINK("http://x")']], "F-1"],
  ]
  for (const [name, formulas, rule] of refusedCases)
    test(`${name}: refused, nothing assigned`, async () => {
      const result = await both(base, (twin) => set(twin, { sheet: "Sheet1", address: "C6", formulas }))
      expect(result.outcome).toMatchObject({ ok: false, action: ACTION, code: "OFFICE_FORMULA_REFUSED" })
      expect(result.outcome.message).toContain(rule)
      expect(result.outcome.message).toStartWith("Nothing was written: C6 ")
      expect(result.assigned).toEqual([])
      expect(cellsOf(result).C6).toBe(7)
    })

  test("a ; separator is F-9 and the message asks for en-US syntax with commas (C16)", async () => {
    const result = await both(base, (twin) => set(twin, { sheet: "Sheet1", address: "C6", formulas: [["=SUM(B2;B3)"]] }))
    expect(result.outcome).toMatchObject({ ok: false, code: "OFFICE_FORMULA_REFUSED" })
    expect(result.outcome.message).toContain("F-9")
    expect(result.outcome.message).toContain("comma separators")
    expect(result.assigned).toEqual([])
  })

  test("one refused formula in a block refuses the whole write", async () => {
    const result = await both(base, (twin) =>
      set(twin, { sheet: "Sheet1", address: "D1:D2", formulas: [["=1+1"], ['=IMAGE("http://x")']] }),
    )
    expect(result.outcome).toMatchObject({ ok: false, code: "OFFICE_FORMULA_REFUSED" })
    expect(result.outcome.message).toContain("D2")
    expect(result.assigned).toEqual([])
  })

  test("a names-read failure refuses under F-6 (fail closed), nothing written", async () => {
    const result = await both(
      () => base({ namesFault: true }),
      (twin) => set(twin, { sheet: "Sheet1", address: "C6", formulas: [["=1+1"]] }),
    )
    expect(result.outcome).toMatchObject({ ok: false, code: "OFFICE_FORMULA_REFUSED" })
    expect(result.outcome.message).toContain("F-6")
    expect(result.assigned).toEqual([])
  })

  test("refusal messages carry no string-literal content", async () => {
    const result = await both(base, (twin) =>
      set(twin, { sheet: "Sheet1", address: "C6", formulas: [['=WEBSERVICE("https://secret.example/canary-123")']] }),
    )
    expect(result.outcome.message).not.toContain("canary")
  })
})

describe("arguments and workbook state", () => {
  const cases: [string, unknown, string][] = [
    ["not an object", "x", "OFFICE_INVALID_ARGS"],
    ["extra key", { sheet: "Sheet1", address: "C6", formulas: [["=1"]], values: [[1]] }, "OFFICE_INVALID_ARGS"],
    ["number in formulas", { sheet: "Sheet1", address: "C6", formulas: [[1]] }, "OFFICE_INVALID_ARGS"],
    ["null in formulas", { sheet: "Sheet1", address: "C6", formulas: [[null]] }, "OFFICE_INVALID_ARGS"],
    ["flat array", { sheet: "Sheet1", address: "C6", formulas: ["=1"] }, "OFFICE_INVALID_ARGS"],
    ["missing sheet", { address: "C6", formulas: [["=1"]] }, "OFFICE_INVALID_ARGS"],
    ["whole column", { sheet: "Sheet1", address: "C:C", formulas: [["=1"]] }, "OFFICE_ADDRESS_INVALID"],
    ["multi-area", { sheet: "Sheet1", address: "C6,D6", formulas: [["=1"]] }, "OFFICE_ADDRESS_INVALID"],
    ["sheet in address", { sheet: "Sheet1", address: "Sheet2!C6", formulas: [["=1"]] }, "OFFICE_ADDRESS_INVALID"],
    ["over 2 000 cells", { sheet: "Sheet1", address: "A1:A2001", formulas: Array.from({ length: 2001 }, () => ["=1"]) }, "OFFICE_RANGE_TOO_LARGE"],
    ["shape mismatch", { sheet: "Sheet1", address: "C6:C7", formulas: [["=1"]] }, "OFFICE_SHAPE_MISMATCH"],
  ]
  for (const [name, args, code] of cases)
    test(`${name}: ${code}, nothing assigned`, async () => {
      const result = await both(base, (twin) => set(twin, args))
      expect(result.outcome).toMatchObject({ ok: false, action: ACTION, code })
      expect(result.assigned).toEqual([])
    })

  test("unknown sheet, read-only workbook, protected sheet", async () => {
    const missing = await both(base, (twin) => set(twin, { sheet: "Nope", address: "C6", formulas: [["=1"]] }))
    expect(missing.outcome).toMatchObject({ ok: false, code: "OFFICE_SHEET_NOT_FOUND" })
    const readOnly = await both(
      () => base({ readOnly: true }),
      (twin) => set(twin, { sheet: "Sheet1", address: "C6", formulas: [["=1"]] }),
    )
    expect(readOnly.outcome).toMatchObject({ ok: false, code: "OFFICE_DOCUMENT_READ_ONLY" })
    const locked = await both(
      () => base({ sheets: [{ name: "Sheet1", protected: true, cells: {} }] }),
      (twin) => set(twin, { sheet: "Sheet1", address: "C6", formulas: [["=1"]] }),
    )
    expect(locked.outcome).toMatchObject({ ok: false, code: "OFFICE_DOCUMENT_READ_ONLY" })
    expect(locked.assigned).toEqual([])
  })

  test("a write failure is OFFICE_API_ERROR with the code name only", async () => {
    const result = await both(
      () => base({ fault: "write" }),
      (twin) => set(twin, { sheet: "Sheet1", address: "C6", formulas: [["=1"]] }),
    )
    expect(result.outcome).toEqual({
      ok: false,
      action: ACTION,
      code: "OFFICE_API_ERROR",
      message: "Excel reported GeneralException.",
      verified: false,
    })
  })
})

describe("Revert after set-formula (register §2.5)", () => {
  test("restores the old cell and clears the spill", async () => {
    const result = await both(base, async (twin) => {
      const written = await set(twin, { sheet: "Sheet1", address: "C6", formulas: [["=SEQUENCE(3)"]] })
      const reverted = await twin.actions.revert(written.snapshotID!, twin.snapshots)
      return { written: written.spilled, reverted }
    })
    expect(result.outcome).toEqual({ written: ["C7:C8"], reverted: { ok: true, action: ACTION, location: "Sheet1!C6" } })
    expect(cellsOf(result).C6).toEqual({ value: 7 })
    expect(cellsOf(result).C7).toBeUndefined()
  })
})
