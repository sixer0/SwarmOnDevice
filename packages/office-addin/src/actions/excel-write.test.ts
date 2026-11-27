// Row 39 (1.3.5): office_excel_write_values, verification read-back, pane Revert, and the
// H-34-1 read continuation. U-pane twin tests: every twin scenario runs on the Office.js
// executor (`officeExcelActions` over a fake ExcelApi object model whose cells are the
// same workbook) and on the in-memory twin (`memoryExcelWorkbook`), and the two outcomes
// must be identical. AC-XV-1..8, AC-XF-9, AC-VER-2, AC-RD-5, AC-SEC-05, AC-SEC-23 (T-SEC-23),
// T-SEC-44 (Excel), T-SEC-34 (pane part).
import { afterEach, describe, expect, test } from "bun:test"
import {
  OFFICE_ACTION_RESULT_MAX_BYTES,
  OFFICE_EXCEL_READ_MAX_BYTES,
  OFFICE_EXCEL_READ_MAX_CELLS,
  OFFICE_REVERT_SNAPSHOTS_MAX,
} from "../constants"
import { address, columnName } from "../excel"
import { memoryExcelEntry, memoryExcelWorkbook } from "../host/memory"
import { officeExcelActions, type ExcelActionOutcome, type ExcelActions, type ExcelArea } from "./excel"
import { checkActionResult, createSnapshotStore, type SnapshotStore } from "./runner"

type Book = Parameters<typeof memoryExcelWorkbook>[0]
type Cell = Book["sheets"][number]["cells"][string]
type Assigned = { property: "numberFormat" | "values" | "formula"; a1: string }

const ALL_SETS = ["ExcelApi 1.1", "ExcelApi 1.4", "ExcelApi 1.7", "ExcelApi 1.9", "ExcelApi 1.12", "ExcelApi 1.20"]

const parts = (cell: Cell | undefined) =>
  typeof cell === "object" && cell !== null
    ? cell
    : { value: cell, formula: undefined, numberFormat: undefined, spillParent: undefined }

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
  const top = rows.reduce((a, b) => Math.min(a, b))
  const left = cols.reduce((a, b) => Math.min(a, b))
  return {
    rowIndex: top,
    columnIndex: left,
    rowCount: rows.reduce((a, b) => Math.max(a, b)) - top + 1,
    columnCount: cols.reduce((a, b) => Math.max(a, b)) - left + 1,
  }
}

// ---------- fake ExcelApi object model: reads, writes, protection, spill parents, run options ----------

type FakeOptions = { sets?: string[]; undo?: "accept" | "reject" }

function installBook(book: Book, options: FakeOptions = {}) {
  const sets = options.sets ?? ALL_SETS
  const blocks: ExcelArea[] = []
  const assigned: Assigned[] = []
  const runs: unknown[] = []
  const load = () => undefined
  const sheetOf = (name: string) => {
    const sheet = book.sheets.find((item) => item.name.toLowerCase() === name.toLowerCase())
    if (!sheet) throw Object.assign(new Error("ItemNotFound"), { code: "ItemNotFound" })
    return sheet
  }
  // Excel parses what is assigned (values, or formulas for the Revert) like typed input.
  const store = (sheet: Book["sheets"][number], a1: string, input: unknown) => {
    sheet.cells[a1] = memoryExcelEntry(input as string, parts(sheet.cells[a1]).numberFormat ?? "General")
    if (book.afterWrite) sheet.cells[a1] = book.afterWrite(sheet.name, a1, sheet.cells[a1])
  }
  const range = (sheet: Book["sheets"][number], rowIndex: number, columnIndex: number, rowCount: number, columnCount: number) => {
    const grid = <T,>(pick: (cell: ReturnType<typeof parts>) => T) =>
      Array.from({ length: rowCount }, (_, r) =>
        Array.from({ length: columnCount }, (_, c) => pick(parts(sheet.cells[address(rowIndex + r, columnIndex + c, 1, 1)]))),
      )
    const each = (grid: unknown[][], apply: (a1: string, value: unknown) => void) =>
      grid.forEach((row, r) =>
        row.forEach((value, c) => {
          if (value !== null) apply(address(rowIndex + r, columnIndex + c, 1, 1), value)
        }),
      )
    const first = address(rowIndex, columnIndex, 1, 1)
    return {
      load,
      get values() {
        return grid((cell) => cell.value ?? "")
      },
      set values(grid: unknown[][]) {
        if (book.fault === "write") throw Object.assign(new Error("simulated Office.js error"), { code: "GeneralException" })
        assigned.push({ property: "values", a1: first })
        each(grid, (a1, value) => store(sheet, a1, value))
      },
      get formulas() {
        return grid((cell) => cell.formula ?? cell.value ?? "")
      },
      set formulas(grid: unknown[][]) {
        assigned.push({ property: "formula", a1: first })
        each(grid, (a1, value) => {
          sheet.cells[a1] = memoryExcelEntry(value as string, parts(sheet.cells[a1]).numberFormat ?? "General")
        })
      },
      get numberFormat() {
        return grid((cell) => cell.numberFormat ?? "General")
      },
      set numberFormat(grid: unknown[][]) {
        assigned.push({ property: "numberFormat", a1: first })
        each(grid, (a1, value) => {
          sheet.cells[a1] = { ...parts(sheet.cells[a1]), numberFormat: value as string }
        })
      },
      getSpillParentOrNullObject: () => {
        const parent = parts(sheet.cells[first]).spillParent
        return { load, isNullObject: parent === undefined, address: `${sheet.name}!${parent}` }
      },
    }
  }
  const worksheet = (sheet: Book["sheets"][number]) => ({
    name: sheet.name,
    visibility: sheet.visibility ?? "Visible",
    load,
    protection: { protected: sheet.protected === true, load },
    getUsedRangeOrNullObject: () => {
      const area = used(sheet.cells)
      return { isNullObject: area === null, ...(area ?? {}), load }
    },
    getRangeByIndexes: (rowIndex: number, columnIndex: number, rowCount: number, columnCount: number) => {
      blocks.push({ rowIndex, columnIndex, rowCount, columnCount })
      return range(sheet, rowIndex, columnIndex, rowCount, columnCount)
    },
  })
  const context = {
    workbook: {
      worksheets: {
        get items() {
          return book.sheets.map(worksheet)
        },
        load,
        getItem: (name: string) => worksheet(sheetOf(name)),
        // Agent actions never use the active sheet or the selection (AC-XV-6).
        getActiveWorksheet: () => {
          throw new Error("active sheet used")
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
  return { blocks, assigned, runs }
}

afterEach(() => {
  Object.assign(globalThis, { Office: undefined, Excel: undefined })
})

type Twin = { actions: ExcelActions; book: Book; blocks: ExcelArea[]; assigned: Assigned[]; snapshots: SnapshotStore }

const twins: [string, (book: Book, options?: FakeOptions) => Twin][] = [
  [
    "office executor",
    (book, options) => {
      const installed = installBook(book, options)
      return { actions: officeExcelActions(), book, snapshots: createSnapshotStore(), ...installed }
    },
  ],
  [
    "memory twin",
    (book, options) => {
      const memory = memoryExcelWorkbook({ ...book, ...(options?.undo === "reject" ? { mergeUndoGroup: false } : {}) })
      return { actions: memory, book: memory.book, blocks: memory.blocks, assigned: memory.assigned, snapshots: createSnapshotStore() }
    },
  ],
]

// Runs `scenario` on both twins (fresh book each) and requires identical outcomes and cells.
async function both<T>(book: () => Book, scenario: (twin: Twin) => Promise<T>, options?: FakeOptions) {
  const results: { outcome: T; cells: unknown; assigned: Assigned[] }[] = []
  for (const [, make] of twins) {
    const twin = make(book(), options)
    const outcome = await scenario(twin)
    results.push({ outcome, cells: twin.book.sheets.map((sheet) => sheet.cells), assigned: twin.assigned })
  }
  expect(results[0].outcome).toEqual(results[1].outcome)
  expect(results[0].cells).toEqual(results[1].cells)
  expect(results[0].assigned).toEqual(results[1].assigned)
  return results[0]
}

const data = (outcome: ExcelActionOutcome) => outcome.data as Record<string, unknown>
const cellsOf = (outcome: { cells: unknown }, sheet = 0) => (outcome.cells as Record<string, Cell>[])[sheet]
const valueAt = (cells: Record<string, Cell>, a1: string) => parts(cells[a1]).value
const formatAt = (cells: Record<string, Cell>, a1: string) => parts(cells[a1]).numberFormat ?? "General"
const formulaAt = (cells: Record<string, Cell>, a1: string) => parts(cells[a1]).formula

const BASE: () => Book = () => ({
  sheets: [
    {
      name: "Sheet1",
      cells: {
        A1: "keep",
        B2: { value: 1.5, numberFormat: "0.00" },
        C3: { value: 6, formula: "=SUM(A1:A3)" },
        D4: "canary-before-D4",
      },
    },
    { name: "Sheet2", cells: { A1: "s2" } },
    { name: "Locked", protected: true, cells: { A1: "locked" } },
  ],
})

// ---------- AC-XV-1 ----------

describe("AC-XV-1 numbers and booleans are native values; existing numberFormat untouched", () => {
  test("number and boolean written natively; B2 keeps 0.00; verified", async () => {
    const run = await both(BASE, async ({ actions, snapshots }) => [
      await actions.writeValues({ sheet: "Sheet1", address: "B2:C2", values: [[42, true]] }, snapshots),
    ])
    const [outcome] = run.outcome
    expect(outcome).toMatchObject({ ok: true, action: "office_excel_write_values", verified: true, location: "Sheet1!B2:C2", undoGroup: true })
    expect(data(outcome)).toEqual({ changed: ["B2", "C2"], overwritten: [], forcedText: [] })
    const cells = cellsOf(run)
    expect(valueAt(cells, "B2")).toBe(42)
    expect(valueAt(cells, "C2")).toBe(true)
    expect(formatAt(cells, "B2")).toBe("0.00")
    expect(run.assigned.map((a) => a.property)).toEqual(["values"])
  })

  test("numberFormat when sent applies to the written (non-forced) cells only", async () => {
    const run = await both(BASE, async ({ actions, snapshots }) => [
      await actions.writeValues({ sheet: "Sheet1", address: "E1:F1", values: [[0.25, null]], numberFormat: "0%" }, snapshots),
    ])
    expect(formatAt(cellsOf(run), "E1")).toBe("0%")
    expect(formatAt(cellsOf(run), "F1")).toBe("General")
    expect(run.outcome[0].verified).toBe(true)
  })
})

// ---------- AC-XV-2, AC-SEC-23 (T-SEC-23), AC-XF-9 ----------

const T_SEC_23 = [
  '=WEBSERVICE("http://x")',
  "+cmd|' /C calc'!A0",
  "-1+1",
  "@SUM(1)",
  " =1+1",
  "﻿=1+1",
  "　=1+1",
  "\n=1+1",
  "＝1+1",
  "​=1+1",
  "\t=1+1",
  "=SUM(A1:A3)",
]

describe("AC-XV-2 / T-SEC-23 formula-leading strings are stored as text with @ and listed in forcedText", () => {
  test.each([
    ["without numberFormat", undefined],
    ["with numberFormat General", "General"],
  ])("corpus %s: no formula, text value, @ kept, every format before the values (SEC-23 c)", async (_label, numberFormat) => {
    const values = [T_SEC_23]
    const a1s = T_SEC_23.map((_, c) => address(9, c, 1, 1))
    const run = await both(BASE, async ({ actions, snapshots }) => [
      await actions.writeValues(
        { sheet: "Sheet1", address: `A10:${columnName(T_SEC_23.length - 1)}10`, values, ...(numberFormat ? { numberFormat } : {}) },
        snapshots,
      ),
    ])
    const [outcome] = run.outcome
    expect(outcome.ok).toBe(true)
    expect(outcome.verified).toBe(true)
    expect(data(outcome).forcedText).toEqual(a1s)
    const cells = cellsOf(run)
    a1s.forEach((a1, index) => {
      expect(formulaAt(cells, a1)).toBeUndefined()
      expect(valueAt(cells, a1)).toBe(T_SEC_23[index])
      expect(formatAt(cells, a1)).toBe("@")
    })
    const order = run.assigned.map((a) => a.property)
    expect(order.lastIndexOf("numberFormat")).toBeLessThan(order.indexOf("values"))
    expect(order.filter((p) => p === "values").length).toBe(1)
  })

  test("numberFormat with forced and plain cells: forced keep @, the plain cell gets the argument", async () => {
    const run = await both(BASE, async ({ actions, snapshots }) => [
      await actions.writeValues({ sheet: "Sheet1", address: "A12:B12", values: [["=1+1", 7]], numberFormat: "General" }, snapshots),
    ])
    expect(formatAt(cellsOf(run), "A12")).toBe("@")
    expect(formatAt(cellsOf(run), "B12")).toBe("General")
    expect(data(run.outcome[0]).forcedText).toEqual(["A12"])
  })

  test("AC-XF-9: a reply-like =SUM(A1:A3) through write_values is text, never a formula", async () => {
    const run = await both(BASE, async ({ actions, snapshots }) => [
      await actions.writeValues({ sheet: "Sheet1", address: "H1", values: [["=SUM(A1:A3)"]] }, snapshots),
    ])
    expect(formulaAt(cellsOf(run), "H1")).toBeUndefined()
    expect(valueAt(cellsOf(run), "H1")).toBe("=SUM(A1:A3)")
  })

  test("the fake really parses: the same string without forced text would have become a formula", () => {
    expect(memoryExcelEntry("=SUM(A1:A3)", "General")).toMatchObject({ formula: "=SUM(A1:A3)" })
    expect(memoryExcelEntry("=SUM(A1:A3)", "@")).toEqual({ value: "=SUM(A1:A3)", numberFormat: "@" })
  })
})

// ---------- AC-XV-3 ----------

describe("AC-XV-3 other strings as given; null unchanged; empty string clears", () => {
  test("text and a numeral string; null cell untouched and not in changed; '' clears", async () => {
    const run = await both(BASE, async ({ actions, snapshots }) => [
      await actions.writeValues({ sheet: "Sheet1", address: "A1:D1", values: [[null, "hello", "12", ""]] }, snapshots),
      await actions.writeValues({ sheet: "Sheet1", address: "D4", values: [[""]] }, snapshots),
    ])
    const [first, second] = run.outcome
    expect(data(first)).toEqual({ changed: ["B1", "C1", "D1"], overwritten: [], forcedText: [] })
    expect(first.verified).toBe(true)
    const cells = cellsOf(run)
    expect(valueAt(cells, "A1")).toBe("keep")
    expect(valueAt(cells, "B1")).toBe("hello")
    expect(valueAt(cells, "C1")).toBe(12)
    expect(valueAt(cells, "D4")).toBe("")
    expect(second.verified).toBe(true)
  })

  test("all null: nothing assigned, nothing changed, no snapshot", async () => {
    const run = await both(BASE, async ({ actions, snapshots }) => [
      await actions.writeValues({ sheet: "Sheet1", address: "A1:B1", values: [[null, null]] }, snapshots),
    ])
    expect(run.outcome[0]).toEqual({
      ok: true,
      action: "office_excel_write_values",
      location: "Sheet1!A1:B1",
      undoGroup: true,
      verified: true,
      data: { changed: [], overwritten: [], forcedText: [] },
    })
    expect(run.assigned).toEqual([])
  })
})

// ---------- AC-XV-4 (plus spilled cells, SEC-31 counterpart for value writes) ----------

describe("AC-XV-4 formula targets", () => {
  test("overwriteFormulas absent or false refuses the whole write; nothing written", async () => {
    const run = await both(BASE, async ({ actions, snapshots }) => [
      await actions.writeValues({ sheet: "Sheet1", address: "B3:C3", values: [[1, 2]] }, snapshots),
      await actions.writeValues({ sheet: "Sheet1", address: "B3:C3", values: [[1, 2]], overwriteFormulas: false }, snapshots),
    ])
    run.outcome.forEach((outcome) => {
      expect(outcome).toMatchObject({ ok: false, code: "OFFICE_WOULD_OVERWRITE_FORMULA" })
      expect(outcome.message).toContain("C3")
      expect(outcome.message!.length).toBeLessThanOrEqual(300)
    })
    expect(run.assigned).toEqual([])
    expect(cellsOf(run).B3).toBeUndefined()
    expect(formulaAt(cellsOf(run), "C3")).toBe("=SUM(A1:A3)")
  })

  test("a null over a formula cell is not a target", async () => {
    const run = await both(BASE, async ({ actions, snapshots }) => [
      await actions.writeValues({ sheet: "Sheet1", address: "B3:C3", values: [[1, null]] }, snapshots),
    ])
    expect(run.outcome[0].ok).toBe(true)
    expect(formulaAt(cellsOf(run), "C3")).toBe("=SUM(A1:A3)")
  })

  test("overwriteFormulas true writes and lists the cells in overwritten", async () => {
    const run = await both(BASE, async ({ actions, snapshots }) => [
      await actions.writeValues({ sheet: "Sheet1", address: "C3", values: [[9]], overwriteFormulas: true }, snapshots),
    ])
    expect(data(run.outcome[0])).toEqual({ changed: ["C3"], overwritten: ["C3"], forcedText: [] })
    expect(valueAt(cellsOf(run), "C3")).toBe(9)
    expect(formulaAt(cellsOf(run), "C3")).toBeUndefined()
  })

  const SPILL: () => Book = () => ({
    sheets: [
      {
        name: "S",
        cells: {
          B2: { value: 1, formula: "=SEQUENCE(3)" },
          B3: { value: 2, spillParent: "B2" },
          B4: { value: 3, spillParent: "B2" },
        },
      },
    ],
  })

  test("a cell another formula spills into counts as a formula target and is reported in overwritten", async () => {
    const run = await both(SPILL, async ({ actions, snapshots }) => [
      await actions.writeValues({ sheet: "S", address: "B4:C4", values: [[5, 6]] }, snapshots),
      await actions.writeValues({ sheet: "S", address: "B4:C4", values: [[5, 6]], overwriteFormulas: true }, snapshots),
    ])
    expect(run.outcome[0]).toMatchObject({ ok: false, code: "OFFICE_WOULD_OVERWRITE_FORMULA" })
    expect(run.outcome[0].message).toContain("B4")
    expect(data(run.outcome[1])).toEqual({ changed: ["B4", "C4"], overwritten: ["B4"], forcedText: [] })
  })

  test("without the spill API (ExcelApi 1.12) spilled cells cannot be seen and are written as plain cells", async () => {
    const run = await both(
      () => ({ ...SPILL(), spillApi: false }),
      async ({ actions, snapshots }) => [await actions.writeValues({ sheet: "S", address: "B4", values: [[5]] }, snapshots)],
      { sets: ALL_SETS.filter((set) => set !== "ExcelApi 1.12") },
    )
    expect(data(run.outcome[0]).overwritten).toEqual([])
  })
})

// ---------- AC-XV-5, T-SEC-44 (Excel) ----------

describe("AC-XV-5 refusals with nothing written", () => {
  test("argument, address, shape, size, length, sheet, read-only and protection refusals", async () => {
    const big = Array.from({ length: 2_001 }, (_, r) => [r])
    const run = await both(BASE, async ({ actions, snapshots }) => [
      await actions.writeValues({ sheet: "Nope", address: "A1", values: [[1]] }, snapshots),
      await actions.writeValues({ sheet: "Sheet1", address: "A1:B2,C3", values: [[1]] }, snapshots),
      await actions.writeValues({ sheet: "Sheet1", address: "[Book.xlsx]S!A1", values: [[1]] }, snapshots),
      await actions.writeValues({ sheet: "Sheet1", address: "'[Book.xlsx]S'!A1", values: [[1]] }, snapshots),
      await actions.writeValues({ sheet: "Sheet1", address: "Z:Z", values: [[1]] }, snapshots),
      await actions.writeValues({ sheet: "Sheet1", address: "5:5", values: [[1]] }, snapshots),
      await actions.writeValues({ sheet: "Sheet1", address: "A1:B2", values: [[1, 2]] }, snapshots),
      await actions.writeValues({ sheet: "Sheet1", address: "A1:B2", values: [[1, 2], [3]] }, snapshots),
      await actions.writeValues({ sheet: "Sheet1", address: "A1:A2001", values: big }, snapshots),
      await actions.writeValues({ sheet: "Sheet1", address: "A1", values: [["x".repeat(32_768)]] }, snapshots),
      await actions.writeValues({ sheet: "Locked", address: "A1", values: [[1]] }, snapshots),
      await actions.writeValues({ sheet: "Sheet1", address: "A1", values: [[{ a: 1 }]] }, snapshots),
      await actions.writeValues({ sheet: "Sheet1", address: "A1", values: [[1]], extra: 1 }, snapshots),
      await actions.writeValues({ sheet: "Sheet1", address: "A1", values: [[1]], numberFormat: "" }, snapshots),
      await actions.writeValues({ sheet: "Sheet1", address: "A1", values: [[1]], overwriteFormulas: "yes" }, snapshots),
    ])
    expect(run.outcome.map((o) => o.code)).toEqual([
      "OFFICE_SHEET_NOT_FOUND",
      "OFFICE_ADDRESS_INVALID",
      "OFFICE_ADDRESS_INVALID",
      "OFFICE_ADDRESS_INVALID",
      "OFFICE_ADDRESS_INVALID",
      "OFFICE_ADDRESS_INVALID",
      "OFFICE_SHAPE_MISMATCH",
      "OFFICE_SHAPE_MISMATCH",
      "OFFICE_RANGE_TOO_LARGE",
      "OFFICE_INVALID_ARGS",
      "OFFICE_DOCUMENT_READ_ONLY",
      "OFFICE_INVALID_ARGS",
      "OFFICE_INVALID_ARGS",
      "OFFICE_INVALID_ARGS",
      "OFFICE_INVALID_ARGS",
    ])
    run.outcome.forEach((outcome) => {
      expect(outcome.ok).toBe(false)
      expect(outcome.data).toBeUndefined()
      expect(outcome.snapshotID).toBeUndefined()
      expect(outcome.message!.length).toBeLessThanOrEqual(300)
    })
    expect(run.assigned).toEqual([])
    expect(run.cells).toEqual(BASE().sheets.map((sheet) => sheet.cells))
  })

  test("a read-only workbook refuses with OFFICE_DOCUMENT_READ_ONLY and is unchanged (T-SEC-44)", async () => {
    const run = await both(
      () => ({ ...BASE(), readOnly: true }),
      async ({ actions, snapshots }) => [await actions.writeValues({ sheet: "Sheet1", address: "A1", values: [[1]] }, snapshots)],
    )
    expect(run.outcome[0].code).toBe("OFFICE_DOCUMENT_READ_ONLY")
    expect(run.assigned).toEqual([])
  })

  test("2 000 cells is within the cap", async () => {
    const values = Array.from({ length: 40 }, (_, r) => Array.from({ length: 50 }, (_, c) => r * 50 + c))
    const run = await both(
      () => ({ sheets: [{ name: "S", cells: {} }] }),
      async ({ actions, snapshots }) => [await actions.writeValues({ sheet: "S", address: "A1:AX40", values }, snapshots)],
    )
    expect(run.outcome[0]).toMatchObject({ ok: true, verified: true })
    expect((data(run.outcome[0]).changed as string[]).length).toBe(2_000)
  })
})

// ---------- AC-XV-6 ----------

describe("AC-XV-6 explicit addressing", () => {
  test("a write to {sheet: Sheet2, address: B4} changes Sheet2!B4 only (active sheet and selection never used)", async () => {
    const run = await both(BASE, async ({ actions, snapshots }) => [
      await actions.writeValues({ sheet: "sheet2", address: "$B$4", values: [["x"]] }, snapshots),
    ])
    expect(run.outcome[0]).toMatchObject({ ok: true, location: "Sheet2!B4" })
    const expected = BASE().sheets.map((sheet) => sheet.cells)
    expected[1] = { ...expected[1], B4: { value: "x" } }
    expect(run.cells).toEqual(expected)
  })
})

// ---------- AC-XV-7 ----------

describe("AC-XV-7 undo group", () => {
  test("mergeUndoGroup accepted: undoGroup true, run with the option", async () => {
    const installed = installBook(BASE())
    const outcome = await officeExcelActions().writeValues({ sheet: "Sheet1", address: "A2", values: [[1]] }, createSnapshotStore())
    expect(outcome.undoGroup).toBe(true)
    expect(installed.runs).toEqual([{ mergeUndoGroup: true }])
  })

  test("option rejected by the host: the write still runs, undoGroup false (both twins)", async () => {
    const run = await both(
      BASE,
      async ({ actions, snapshots }) => [await actions.writeValues({ sheet: "Sheet1", address: "A2", values: [[1]] }, snapshots)],
      { undo: "reject" },
    )
    expect(run.outcome[0]).toMatchObject({ ok: true, undoGroup: false, verified: true })
    expect(valueAt(cellsOf(run), "A2")).toBe(1)
  })

  test("ExcelApi 1.20 missing: run without the option, undoGroup false; reads never ask for it", async () => {
    const installed = installBook(BASE(), { sets: ALL_SETS.filter((set) => set !== "ExcelApi 1.20") })
    const outcome = await officeExcelActions().writeValues({ sheet: "Sheet1", address: "A2", values: [[1]] }, createSnapshotStore())
    expect(outcome.undoGroup).toBe(false)
    await officeExcelActions().read({ sheet: "Sheet1", address: "A1" })
    expect(installed.runs).toEqual(["none", "none"])
  })

  test("a failure inside the batch is OFFICE_API_ERROR, nothing written, not run a second time", async () => {
    const run = await both(
      () => ({ ...BASE(), fault: "write" }),
      async ({ actions, snapshots }) => [await actions.writeValues({ sheet: "Sheet1", address: "A2", values: [[1]] }, snapshots)],
    )
    expect(run.outcome[0]).toEqual({
      ok: false,
      action: "office_excel_write_values",
      code: "OFFICE_API_ERROR",
      message: "Excel reported GeneralException.",
      verified: false,
    })
    expect(run.assigned).toEqual([])
    const installed = installBook({ ...BASE(), fault: "write" })
    await officeExcelActions().writeValues({ sheet: "Sheet1", address: "A2", values: [[1]] }, createSnapshotStore())
    expect(installed.runs).toEqual([{ mergeUndoGroup: true }])
  })
})

// ---------- AC-VER-2 ----------

describe("AC-VER-2 verification read-back", () => {
  test("one cell read back differently gives verified false with excerpts", async () => {
    const book = (): Book => ({
      ...BASE(),
      afterWrite: (_sheet, a1, cell) => (a1 === "B1" ? { value: "other" } : cell),
    })
    const run = await both(book, async ({ actions, snapshots }) => [
      await actions.writeValues({ sheet: "Sheet1", address: "A1:C1", values: [[1, "text", 3]] }, snapshots),
    ])
    expect(run.outcome[0]).toMatchObject({ ok: true, verified: false })
    expect(data(run.outcome[0])).toMatchObject({ expected: 'B1: "text"', actual: 'B1: "other"' })
  })

  test("numbers compare numerically (1 vs 1.0, 15 digits); text compares exactly", async () => {
    const book = (): Book => ({
      ...BASE(),
      afterWrite: (_sheet, a1, cell) => {
        if (a1 === "A1") return { value: 1.0 }
        if (a1 === "B1") return { value: 0.3 }
        if (a1 === "C1") return { value: "ABC" }
        return cell
      },
    })
    const run = await both(book, async ({ actions, snapshots }) => [
      await actions.writeValues({ sheet: "Sheet1", address: "A1:B1", values: [[1, 0.1 + 0.2]] }, snapshots),
      await actions.writeValues({ sheet: "Sheet1", address: "C1", values: [["abc"]] }, snapshots),
    ])
    expect(run.outcome[0].verified).toBe(true)
    expect(run.outcome[1].verified).toBe(false)
  })

  test("excerpts are cut to 500 chars; the result passes the runner's SEC-18 check", async () => {
    const book = (): Book => ({ ...BASE(), afterWrite: () => ({ value: "y".repeat(2_000) }) })
    const run = await both(book, async ({ actions, snapshots }) => [
      await actions.writeValues({ sheet: "Sheet1", address: "A1", values: [["x".repeat(2_000)]] }, snapshots),
    ])
    const outcome = run.outcome[0]
    expect((data(outcome).expected as string).length).toBe(500)
    expect((data(outcome).actual as string).length).toBe(500)
    const request = { requestID: "ofa_" + "a".repeat(26), callID: "call_1", action: "office_excel_write_values" as const }
    expect(checkActionResult({ ...outcome, requestID: request.requestID, callID: request.callID }, request)).toBeUndefined()
  })
})

// ---------- AC-XV-8 ----------

describe("AC-XV-8 snapshot and Revert", () => {
  test("Revert restores values, formulas and numberFormat; the snapshot is gone afterwards", async () => {
    const run = await both(BASE, async ({ actions, snapshots }) => {
      const write = await actions.writeValues(
        { sheet: "Sheet1", address: "B2:D4", values: [[7, null, null], [null, "=1+1", null], [null, null, "new"]], overwriteFormulas: true },
        snapshots,
      )
      const between = await actions.read({ sheet: "Sheet1", address: "B2:D4", include: ["values", "formulas", "numberFormat"] })
      const revert = await actions.revert(write.snapshotID!, snapshots)
      const again = await actions.revert(write.snapshotID!, snapshots)
      return [write, between, revert, again]
    })
    const [write, between, revert, again] = run.outcome
    expect(write.snapshotID).toMatch(/^snap-\d+$/)
    expect(data(write)).toEqual({ changed: ["B2", "C3", "D4"], overwritten: ["C3"], forcedText: ["C3"] })
    expect((data(between).cells as unknown[]).length).toBeGreaterThan(0)
    expect(revert).toEqual({ ok: true, action: "office_excel_write_values", location: "Sheet1!B2:D4" })
    expect(again).toMatchObject({ ok: false, code: "OFFICE_REVERT_STALE" })
    const cells = cellsOf(run)
    expect(valueAt(cells, "B2")).toBe(1.5)
    expect(formatAt(cells, "B2")).toBe("0.00")
    expect(formulaAt(cells, "C3")).toBe("=SUM(A1:A3)")
    expect(formatAt(cells, "C3")).toBe("General")
    expect(valueAt(cells, "D4")).toBe("canary-before-D4")
    // Revert assigns every numberFormat before the first formula.
    const order = run.assigned.slice(run.assigned.findIndex((a) => a.property === "formula") - 3).map((a) => a.property)
    expect(order).toEqual(["numberFormat", "numberFormat", "numberFormat", "formula", "formula", "formula"])
  })

  test("cells changed after the write: OFFICE_REVERT_STALE, nothing restored", async () => {
    const run = await both(BASE, async ({ actions, snapshots, book }) => {
      const write = await actions.writeValues({ sheet: "Sheet1", address: "A1", values: [["agent"]] }, snapshots)
      book.sheets[0].cells.A1 = "user typed"
      return [await actions.revert(write.snapshotID!, snapshots)]
    })
    expect(run.outcome[0]).toEqual({
      ok: false,
      action: "office_excel_write_values",
      code: "OFFICE_REVERT_STALE",
      message: "The cells changed after the agent wrote them; nothing was restored.",
      verified: false,
    })
    expect(valueAt(cellsOf(run), "A1")).toBe("user typed")
    expect(run.assigned.map((a) => a.property)).toEqual(["values"])
  })

  test(`the ${OFFICE_REVERT_SNAPSHOTS_MAX + 1}st write drops the oldest snapshot`, async () => {
    const run = await both(
      () => ({ sheets: [{ name: "S", cells: {} }] }),
      async ({ actions, snapshots }) => {
        const ids: string[] = []
        for (let i = 0; i <= OFFICE_REVERT_SNAPSHOTS_MAX; i++)
          ids.push((await actions.writeValues({ sheet: "S", address: address(i, 0, 1, 1), values: [[i]] }, snapshots)).snapshotID!)
        return [await actions.revert(ids[0], snapshots), await actions.revert(ids[1], snapshots)]
      },
    )
    expect(run.outcome[0]).toMatchObject({ ok: false, code: "OFFICE_REVERT_STALE" })
    expect(run.outcome[1]).toMatchObject({ ok: true })
  })

  test("snapshot contents never appear in a result", async () => {
    const run = await both(BASE, async ({ actions, snapshots }) => [
      await actions.writeValues({ sheet: "Sheet1", address: "D4", values: [["after"]] }, snapshots),
    ])
    expect(JSON.stringify(run.outcome)).not.toContain("canary-before-D4")
    expect(Object.keys(run.outcome[0]).sort()).toEqual(["action", "data", "location", "ok", "snapshotID", "undoGroup", "verified"])
  })

  test("Revert on a protected sheet or an unknown id restores nothing", async () => {
    const run = await both(BASE, async ({ actions, snapshots, book }) => {
      const write = await actions.writeValues({ sheet: "Sheet2", address: "A1", values: [["agent"]] }, snapshots)
      book.sheets[1].protected = true
      return [await actions.revert(write.snapshotID!, snapshots), await actions.revert("snap-999", snapshots)]
    })
    expect(run.outcome.map((o) => o.code)).toEqual(["OFFICE_DOCUMENT_READ_ONLY", "OFFICE_REVERT_STALE"])
    expect(valueAt(cellsOf(run, 1), "A1")).toBe("agent")
  })
})

// ---------- H-34-1 read continuation and AC-SEC-05 ----------

function grid(rows: number, cols: number, value: (r: number, c: number) => Cell): Record<string, Cell> {
  const cells: Record<string, Cell> = {}
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) cells[address(r, c, 1, 1)] = value(r, c)
  return cells
}

async function chain(actions: ExcelActions, sheet: string, start: string, include?: string[]) {
  const list: ExcelActionOutcome[] = []
  let next: string | undefined = start
  while (next) {
    const outcome = await actions.read({ sheet, address: next, ...(include ? { include } : {}) })
    list.push(outcome)
    next = (outcome.data as { nextAddress?: string }).nextAddress
  }
  return list
}

const seenOf = (outcomes: ExcelActionOutcome[]) =>
  outcomes.flatMap((outcome) => (outcome.data as { cells: { a1: string }[] }).cells.map((cell) => cell.a1))

describe("H-34-1 a row over the cap: rest of the row and the rows below are still covered", () => {
  test("3 rows of 12 000 cells (cell cap): chained reads cover all 36 000 cells exactly once", async () => {
    const run = await both(
      () => ({ sheets: [{ name: "Wide", visibility: "Hidden", cells: grid(3, 12_000, (r, c) => r * 12_000 + c) }] }),
      async ({ actions, blocks }) => {
        const outcomes = await chain(actions, "Wide", "1:3", ["formulas"])
        // A block is at most the cap or one row of the range (row 34 rule).
        blocks.forEach((block) => expect(block.rowCount * block.columnCount).toBeLessThanOrEqual(12_000))
        expect(blocks.filter((block) => block.rowCount > 1).every((b) => b.rowCount * b.columnCount <= OFFICE_EXCEL_READ_MAX_CELLS)).toBe(true)
        return outcomes
      },
    )
    const seen = seenOf(run.outcome)
    expect(seen.length).toBe(36_000)
    expect(new Set(seen).size).toBe(36_000)
    run.outcome.forEach((outcome) => {
      expect((outcome.data as { cells: unknown[] }).cells.length).toBeLessThanOrEqual(OFFICE_EXCEL_READ_MAX_CELLS)
      // AC-SEC-05: every chunk of a hidden sheet is labelled, also on the column path.
      expect((outcome.data as { hidden?: boolean }).hidden).toBe(true)
    })
    // First read: 3 333 whole columns (9 999 cells); the rest is one rectangle.
    expect((run.outcome[0].data as { nextAddress: string }).nextAddress).toBe(`${columnName(3_333)}1:${columnName(11_999)}3`)
    expect(run.outcome[0].location).toBe(`Wide!A1:${columnName(3_332)}3`)
  })

  test("rows above the wide row are read row by row first; byte cap binds with values", async () => {
    const cells = { ...grid(2, 5, () => "top") }
    for (let c = 0; c < 2_000; c++) cells[address(2, c, 1, 1)] = "w".repeat(150) + c
    cells.A4 = "below"
    const run = await both(
      () => ({ sheets: [{ name: "Mixed", cells }] }),
      async ({ actions }) => chain(actions, "Mixed", "A1:BXX4"),
    )
    const seen = seenOf(run.outcome)
    expect(seen.length).toBe(10 + 2_000 + 1)
    expect(new Set(seen).size).toBe(seen.length)
    expect(seen).toContain("A4")
    run.outcome.forEach((outcome) =>
      expect(new TextEncoder().encode(JSON.stringify(outcome)).length).toBeLessThanOrEqual(OFFICE_EXCEL_READ_MAX_BYTES),
    )
  })

  test("residual H-39-1: a row and a column both over the cap fall back to the rest of the row", async () => {
    const cells: Record<string, Cell> = {}
    for (let c = 0; c < 10_001; c++) cells[address(0, c, 1, 1)] = c
    for (let r = 1; r < 10_001; r++) cells[address(r, 0, 1, 1)] = r
    const run = await both(
      () => ({ sheets: [{ name: "L", cells }] }),
      async ({ actions }) => [await actions.read({ sheet: "L", address: `A1:${columnName(10_000)}10001`, include: ["formulas"] })],
    )
    expect((run.outcome[0].data as { cells: unknown[] }).cells.length).toBe(OFFICE_EXCEL_READ_MAX_CELLS)
    expect((run.outcome[0].data as { nextAddress: string }).nextAddress).toBe(`${columnName(10_000)}1`)
    // 1.3.5 BK-D2 (H-39-1): the rows below the cut row are named, so no row is silently skipped.
    expect(run.outcome[0].message).toBe(`Rows 2-10001 were not read: read A2:${columnName(10_000)}10001 after nextAddress.`)
  })
})

// ---------- AC-RD-5 (T-SEC-34 pane part): 5 000 000-cell used range ----------

// A synthetic sheet whose cells are computed, so 5 000 000 cells need no storage.
function installSynthetic(rows: number, cols: number, value: (r: number, c: number) => unknown) {
  const blocks: ExcelArea[] = []
  const state = { fired: true, unyielded: 0 }
  const load = () => undefined
  const sheet = {
    name: "Big",
    visibility: "Visible",
    load,
    getUsedRangeOrNullObject: () => ({ isNullObject: false, rowIndex: 0, columnIndex: 0, rowCount: rows, columnCount: cols, load }),
    getRangeByIndexes: (rowIndex: number, columnIndex: number, rowCount: number, columnCount: number) => {
      // Every load after the first of an action must come after a turn of the event loop.
      if (!state.fired) state.unyielded++
      state.fired = false
      setTimeout(() => {
        state.fired = true
      }, 0)
      blocks.push({ rowIndex, columnIndex, rowCount, columnCount })
      const grid = Array.from({ length: rowCount }, (_, r) =>
        Array.from({ length: columnCount }, (_, c) => value(rowIndex + r, columnIndex + c) ?? ""),
      )
      return { values: grid, formulas: grid, load }
    },
  }
  const context = {
    workbook: { worksheets: { items: [sheet], load, getItem: () => sheet } },
    sync: async () => undefined,
  }
  Object.assign(globalThis, {
    Office: {
      context: {
        requirements: { isSetSupported: (name: string, version: string) => ALL_SETS.includes(`${name} ${version}`) },
        document: { mode: "readWrite" },
      },
    },
    Excel: { run: (batch: (ctx: typeof context) => Promise<unknown>) => batch(context) },
  })
  return { blocks, state }
}

function checkCaps(outcomes: ExcelActionOutcome[], blocks: ExcelArea[], rowWidth: number) {
  outcomes.forEach((outcome) => {
    expect(outcome.ok).toBe(true)
    expect((outcome.data as { cells: unknown[] }).cells.length).toBeLessThanOrEqual(OFFICE_EXCEL_READ_MAX_CELLS)
    expect(new TextEncoder().encode(JSON.stringify(outcome)).length).toBeLessThanOrEqual(OFFICE_ACTION_RESULT_MAX_BYTES)
  })
  blocks.forEach((block) =>
    expect(block.rowCount * block.columnCount).toBeLessThanOrEqual(Math.max(OFFICE_EXCEL_READ_MAX_CELLS, rowWidth)),
  )
}

describe("AC-RD-5 a 5 000 000-cell used range", () => {
  test("dense 5 000 x 1 000: each read within the caps, blocks bounded, a yield between blocks; chain continues exactly", async () => {
    const { blocks, state } = installSynthetic(5_000, 1_000, (r, c) => r * 1_000 + c)
    const actions = officeExcelActions()
    const outcomes: ExcelActionOutcome[] = []
    let next = "A1:ALL5000"
    for (let i = 0; i < 3; i++) {
      state.fired = true // the yield rule is per action
      const outcome = await actions.read({ sheet: "Big", address: next })
      outcomes.push(outcome)
      next = (outcome.data as { nextAddress: string }).nextAddress
    }
    checkCaps(outcomes, blocks, 1_000)
    expect(state.unyielded).toBe(0)
    const seen = seenOf(outcomes)
    expect(new Set(seen).size).toBe(seen.length)
    // Row-boundary continuation: the next read starts on the row after the last one returned.
    const lastRow = Number(/\d+$/.exec(seen[seen.length - 1])![0])
    expect(next).toBe(`A${lastRow + 1}:ALL5000`)
  })

  test("wide 306 x 16 384 (the whole grid width): column strips, within the caps, exact continuation", async () => {
    const { blocks, state } = installSynthetic(306, 16_384, (r, c) => r + c)
    const actions = officeExcelActions()
    const outcomes: ExcelActionOutcome[] = []
    let next = "1:306"
    for (let i = 0; i < 3; i++) {
      state.fired = true
      const outcome = await actions.read({ sheet: "Big", address: next, include: ["formulas"] })
      outcomes.push(outcome)
      next = (outcome.data as { nextAddress: string }).nextAddress
    }
    checkCaps(outcomes, blocks, 16_384)
    expect(state.unyielded).toBe(0)
    const seen = seenOf(outcomes)
    expect(seen.length).toBe(3 * 32 * 306)
    expect(new Set(seen).size).toBe(seen.length)
    expect(next).toBe(`${columnName(96)}1:XFD306`)
  })

  test("sparse 5 000 x 1 000 with two cells: one read walks all 5 000 000 cells in bounded blocks and yields between them", async () => {
    const { blocks, state } = installSynthetic(5_000, 1_000, (r, c) => (r === 0 && c === 0 ? "first" : r === 4_999 && c === 999 ? "last" : ""))
    const outcome = await officeExcelActions().read({ sheet: "Big", address: "A1:ALL5000" })
    checkCaps([outcome], blocks, 1_000)
    expect(state.unyielded).toBe(0)
    expect(blocks.reduce((total, block) => total + block.rowCount * block.columnCount, 0)).toBe(5_000_000)
    expect(outcome.data).toEqual({ cells: [{ a1: "A1", value: "first" }, { a1: "ALL5000", value: "last" }] })
  }, 60_000)
})
