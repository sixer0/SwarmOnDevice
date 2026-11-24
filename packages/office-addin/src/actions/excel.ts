// Excel read actions (1.3.5 row 34; register 00_register.md §2.4 A1 (Excel) and A6, §7
// caps, §8.3 location form; SEC-5). Two layers:
// - the action logic (`excelActions`): argument checks, the outline with its caps, the
//   sparse chunked read with its caps and `nextAddress`. It talks to the workbook only
//   through `ExcelSource`, so the Office.js executor below and the in-memory twin
//   (`../host/memory.ts`, `memoryExcelWorkbook`) run the same code;
// - the Office.js source (`officeExcelActions`): one `Excel.run` per action, ExcelApi 1.4
//   (`getUsedRangeOrNullObject`, `getRangeByIndexes`, `Worksheet.names`), with optional
//   1.7 (`NamedItem.formula`) and 1.9 (special cells for `formulaCount` on large sheets).
// Row 39 adds A7 `office_excel_write_values` (register §2.4 V-1..V-7, §2.6 Excel values
// verification) and the pane Revert of §2.5 over the same source. Values and numberFormat
// are assigned only through `../host/excel.ts` `assignAgentRange` (U-LINT-02); the formula
// assignments of this file are the Revert restore and, row 41, A8 `office_excel_set_formula`
// (V-8, SEC-23 a; guard `../excel/formula-guard.ts` before the write and F-R after it). Failures are
// returned, never thrown (`../host/types.ts` contract); `message` never carries document
// content beyond cell addresses.
import {
  EXCEL_EXTERNAL_REF_PATTERN,
  EXCEL_FORMULA_LEADING,
  EXCEL_TEXT_NUMBER_FORMAT,
  EXCEL_URL_PATTERN,
  OFFICE_EXCEL_CELL_MAX_CHARS,
  OFFICE_EXCEL_FULLTEXT_MAX_CELLS,
  OFFICE_EXCEL_READ_MAX_BYTES,
  OFFICE_EXCEL_READ_MAX_CELLS,
  OFFICE_EXCEL_WRITE_CELLS_MAX,
  OFFICE_OUTLINE_MAX_BYTES,
  OFFICE_OUTLINE_NAME_MAX_CHARS,
  OFFICE_OUTLINE_REFERS_TO_MAX_CHARS,
  OFFICE_VERIFY_EXCERPT_MAX_CHARS,
  OFFICE_WRITE_ACTION_IDS,
  type OfficeActionErrorCode,
  type OfficeActionId,
  type OfficeActionResult,
} from "../constants"
import { address, columnName, EXCEL_MAX_COLUMNS, EXCEL_MAX_ROWS, type ExcelValue } from "../excel"
import { checkFormula, type FormulaGuardContext } from "../excel/formula-guard"
import { sheetRef } from "../excel/location"
import { assignAgentRange } from "../host/excel"
import type { SnapshotStore } from "./runner"

// ---------- source contract ----------

// Office.js `Excel.SheetVisibility` values, reported as is in the outline's `visible`
// (decision row 34: a boolean would merge `Hidden` and `VeryHidden`, SEC-5 names both).
export type ExcelVisibility = "Visible" | "Hidden" | "VeryHidden"

/** Zero-based rectangle on one sheet. */
export type ExcelArea = { rowIndex: number; columnIndex: number; rowCount: number; columnCount: number }

type ExcelSheetInfo = { name: string; visibility: ExcelVisibility; used: ExcelArea | null }

/** One loaded block. `formula` is Office.js `Range.formulas`: the formula ("=...") of a
 * formula cell, the constant of any other cell, "" for an empty cell. */
type ExcelBlock = { value: ExcelValue[][]; formula: ExcelValue[][]; numberFormat?: string[][] }

type ExcelSource = {
  readOnly(): boolean
  sheets(): Promise<ExcelSheetInfo[]>
  /** `address` without the sheet part ("A1:C4"). */
  tables(): Promise<{ name: string; sheet: string; address: string }[]>
  /** Workbook-scoped names, then sheet-scoped ones (`sheet` set); `refersTo` as Excel shows it ("=..."). */
  names(): Promise<{ name: string; refersTo: string; sheet?: string }[]>
  block(sheet: string, area: ExcelArea, numberFormat: boolean): Promise<ExcelBlock>
  /** Formula cells in the used range without loading it (special cells); null when the API is missing. */
  formulaCount(sheet: string): Promise<number | null>
  // ---- row 39 (writes and Revert) ----
  /** true when this run merges its syncs into one undo group (`mergeUndoGroup`, ExcelApi 1.20). */
  undoGroup: boolean
  /** Worksheet protection (ExcelApi 1.2). */
  protected(sheet: string): Promise<boolean>
  /** Spill anchor ("B2", no sheet part) of each cell, null for a cell that is not spilled into;
   * null for the whole list when the spill API (ExcelApi 1.12) is missing. */
  spillParents(sheet: string, cells: ExcelCellRef[]): Promise<(string | null)[] | null>
  /** One write, synced: every `formats` entry first (SEC-23 c), then `values` over `area`
   * (null leaves a cell unchanged, S5 AC-S5-8). */
  write(sheet: string, area: ExcelArea, formats: (ExcelCellRef & { numberFormat: string })[], values: (ExcelValue | null)[][]): Promise<void>
  /** Revert, synced: per cell the numberFormat, then the formula text (a constant for a constant cell). */
  restore(sheet: string, cells: (ExcelCellRef & { numberFormat: string; formula: ExcelValue })[]): Promise<void>
  // ---- row 41 (set-formula) ----
  /** One write, synced: en-US A1 `formulas` over `area` (V-8). */
  writeFormula(sheet: string, area: ExcelArea, grid: string[][]): Promise<void>
  /** Spill range ("B2:B6", no sheet part, anchor included) of each cell, null for a cell that
   * does not spill; null for the whole list when the spill API (ExcelApi 1.12) is missing. */
  spillRanges(sheet: string, cells: ExcelCellRef[]): Promise<(string | null)[] | null>
}

/** Absolute zero-based cell position. */
type ExcelCellRef = { rowIndex: number; columnIndex: number }

/** The pane's part of `OfficeActionResult`; the runner adds the `requestID` and `callID` echo. */
export type ExcelActionOutcome = Omit<OfficeActionResult, "requestID" | "callID">

export type ExcelActions = {
  readOutline(args: unknown): Promise<ExcelActionOutcome>
  read(args: unknown): Promise<ExcelActionOutcome>
  /** A7; the revert snapshot goes to `snapshots` (runner `ActionContext.snapshots`). */
  writeValues(args: unknown, snapshots: SnapshotStore): Promise<ExcelActionOutcome>
  /** Pane-only Revert (register §2.5, K15): `ok`, `location`, or `OFFICE_REVERT_STALE`. Never a tool result. */
  revert(snapshotID: string, snapshots: SnapshotStore): Promise<ExcelActionOutcome>
  /** A8 (row 41); the revert snapshot goes to `snapshots`. */
  setFormula(args: unknown, snapshots: SnapshotStore): Promise<ExcelActionOutcome>
}

// ---------- local bounds (not register names; derived from register §7) ----------

// Cells loaded per sync. A block never exceeds max(this, one row = 16 384 cells), far
// below the 5 000 000-cell get limit (02a: `values` may be null beyond it).
const BLOCK_CELLS = OFFICE_EXCEL_READ_MAX_CELLS
// The outline loads every used range only when their total area is at most this; above
// it the workbook is not "small" (no `cells`) and `formulaCount` comes from special cells.
const OUTLINE_SCAN_MAX_CELLS = OFFICE_EXCEL_READ_MAX_CELLS
// Room left in a read result for `action`, `location` and the runner's id echo, so the
// whole result stays within OFFICE_ACTION_RESULT_MAX_BYTES (= OFFICE_EXCEL_READ_MAX_BYTES).
const RESULT_RESERVE_BYTES = 1_024

type Cell = { a1: string; value?: ExcelValue; formula?: string; numberFormat?: string }

const encoder = new TextEncoder()
const bytes = (value: unknown) => encoder.encode(JSON.stringify(value)).length

// Lets Office and the pane breathe between chunks (register §7 "Yielding", TH-11).
const yieldToLoop = () => new Promise<void>((resolve) => setTimeout(resolve, 0))

// The one failed-result builder of this file (refusals, Revert, `apiError`). Register §2.2: a
// write result always carries `verified`, false when nothing was written or kept (the shape of
// actions/word.ts `writeRefusal`); a read result never does. No `data` on a failure (F-6, F-46a-1).
const refuse = (action: OfficeActionId, code: OfficeActionErrorCode, message: string): ExcelActionOutcome => ({
  ok: false,
  action,
  code,
  message: message.slice(0, 300),
  ...((OFFICE_WRITE_ACTION_IDS as readonly string[]).includes(action) ? { verified: false } : {}),
})

// ---------- addresses ----------

const columnIndex = (letters: string) =>
  [...letters.toUpperCase()].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1

type Parsed = { rows?: [number, number]; columns?: [number, number] }

// One contiguous A1 range on the named sheet: `B4`, `B4:D9`, `B:D` (columns), `4:9` (rows),
// `$` allowed. Anything else (`,`, `!`, `[Book]`, quotes, names, R1C1) is refused.
function parseAddress(text: string): Parsed | undefined {
  if (text.length > 32) return undefined
  const cell = /^\$?([A-Za-z]{1,3})\$?(\d{1,7})$/
  const column = /^\$?([A-Za-z]{1,3})$/
  const row = /^\$?(\d{1,7})$/
  const parts = text.split(":")
  if (parts.length > 2) return undefined
  const [first, last = first] = parts
  const ordered = (a: number, b: number): [number, number] => (a <= b ? [a, b] : [b, a])
  const a = cell.exec(first)
  const b = cell.exec(last)
  if (a && b) {
    const rows = ordered(Number(a[2]) - 1, Number(b[2]) - 1)
    const columns = ordered(columnIndex(a[1]), columnIndex(b[1]))
    return inGrid(rows, columns) ? { rows, columns } : undefined
  }
  if (parts.length !== 2) return undefined
  const ca = column.exec(first)
  const cb = column.exec(last)
  if (ca && cb) {
    const columns = ordered(columnIndex(ca[1]), columnIndex(cb[1]))
    return inGrid([0, 0], columns) ? { columns } : undefined
  }
  const ra = row.exec(first)
  const rb = row.exec(last)
  if (ra && rb) {
    const rows = ordered(Number(ra[1]) - 1, Number(rb[1]) - 1)
    return inGrid(rows, [0, 0]) ? { rows } : undefined
  }
  return undefined
}

function inGrid(rows: [number, number], columns: [number, number]) {
  return rows[0] >= 0 && rows[1] < EXCEL_MAX_ROWS && columns[0] >= 0 && columns[1] < EXCEL_MAX_COLUMNS
}

// The requested range clipped to the used range (no read beyond it, register §2.4).
function clip(parsed: Parsed, used: ExcelArea | null): ExcelArea | null {
  if (!used) return null
  const rows = parsed.rows ?? [used.rowIndex, used.rowIndex + used.rowCount - 1]
  const columns = parsed.columns ?? [used.columnIndex, used.columnIndex + used.columnCount - 1]
  const top = Math.max(rows[0], used.rowIndex)
  const bottom = Math.min(rows[1], used.rowIndex + used.rowCount - 1)
  const left = Math.max(columns[0], used.columnIndex)
  const right = Math.min(columns[1], used.columnIndex + used.columnCount - 1)
  if (top > bottom || left > right) return null
  return { rowIndex: top, columnIndex: left, rowCount: bottom - top + 1, columnCount: right - left + 1 }
}

const areaAddress = (area: ExcelArea) => address(area.rowIndex, area.columnIndex, area.rowCount, area.columnCount)

function requestedAddress(parsed: Parsed) {
  const rows = parsed.rows
  const columns = parsed.columns
  if (rows && columns) return address(rows[0], columns[0], rows[1] - rows[0] + 1, columns[1] - columns[0] + 1)
  if (columns) return `${columnName(columns[0])}:${columnName(columns[1])}`
  return `${rows![0] + 1}:${rows![1] + 1}`
}

// ---------- cells ----------

// A formula cell: `formulas` starts with "=" and differs from the value. A text cell that
// starts with "=" (written as forced text, V-2) shows the same string in both (row 39).
const isFormula = (formula: ExcelValue, value: ExcelValue): formula is string =>
  typeof formula === "string" && formula.startsWith("=") && formula !== value

function cellAt(block: ExcelBlock, r: number, c: number, a1: string, include: Include): Cell | undefined {
  const value = block.value[r]?.[c]
  const formula = block.formula[r]?.[c]
  const empty = (value === "" || value === null || value === undefined) && !isFormula(formula, value)
  if (empty) return undefined
  // Built by spreading: this file never assigns a property named like a Range member
  // (U-LINT-02 pattern), even on a plain object.
  return {
    a1,
    ...(include.values ? { value: value ?? "" } : {}),
    ...(include.formulas && isFormula(formula, value) ? { formula } : {}),
    ...(include.numberFormat ? { numberFormat: block.numberFormat?.[r]?.[c] ?? "General" } : {}),
  }
}

type Include = { values: boolean; formulas: boolean; numberFormat: boolean }

// ---------- arguments ----------

const plainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const INCLUDE_KEYS = ["values", "formulas", "numberFormat"] as const

function readArgs(args: unknown) {
  if (!plainObject(args)) return undefined
  if (Object.keys(args).some((key) => key !== "sheet" && key !== "address" && key !== "include")) return undefined
  const { sheet, address: text, include } = args
  if (typeof sheet !== "string" || sheet.length === 0 || sheet.length > 31) return undefined
  if (typeof text !== "string" || text.length === 0) return undefined
  const list = include === undefined ? ["values", "formulas"] : include
  if (!Array.isArray(list) || list.length === 0 || list.length > INCLUDE_KEYS.length) return undefined
  if (list.some((item) => !INCLUDE_KEYS.includes(item)) || new Set(list).size !== list.length) return undefined
  return {
    sheet,
    text,
    include: {
      values: list.includes("values"),
      formulas: list.includes("formulas"),
      numberFormat: list.includes("numberFormat"),
    },
  }
}

// ---------- actions ----------

/** Runs one action in one batch (one `Excel.run`); a thrown error becomes `OFFICE_API_ERROR` for `action`.
 * `write` asks for one undo group (`source.undoGroup` says whether the host gave it). */
type ExcelOpen = (
  action: OfficeActionId,
  work: (source: ExcelSource) => Promise<ExcelActionOutcome>,
  write?: boolean,
) => Promise<ExcelActionOutcome>

/** The action logic over any source. */
export function excelActions(open: ExcelOpen): ExcelActions {
  return {
    writeValues: (args, snapshots) => {
      const parsed = writeArgs(args)
      if ("ok" in parsed) return Promise.resolve(parsed)
      return open("office_excel_write_values", (source) => writeValues(source, parsed, snapshots), true)
    },
    revert: (snapshotID, snapshots) => {
      const snapshot = snapshots.get(snapshotID)
      // A dropped (51st write, OFFICE_REVERT_SNAPSHOTS_MAX) or already reverted snapshot.
      if (!isExcelSnapshot(snapshot))
        return Promise.resolve(refuse("office_excel_write_values", "OFFICE_REVERT_STALE", "This change can no longer be reverted."))
      return open(snapshot.action, (source) => revertSnapshot(source, snapshot, snapshotID, snapshots), true)
    },
    setFormula: (args, snapshots) => {
      const parsed = formulaArgs(args)
      if ("ok" in parsed) return Promise.resolve(parsed)
      return open(FORMULA_ACTION, (source) => setFormula(source, parsed, snapshots), true)
    },
    readOutline: (args) => {
      if (!plainObject(args) || Object.keys(args).length > 0)
        return Promise.resolve(refuse("office_read_outline", "OFFICE_INVALID_ARGS", "office_read_outline takes no arguments."))
      return open("office_read_outline", outline)
    },
    read: (args) => {
      const parsed = readArgs(args)
      if (!parsed)
        return Promise.resolve(
          refuse("office_excel_read", "OFFICE_INVALID_ARGS", "Expected {sheet, address, include?} with include drawn from values, formulas, numberFormat."),
        )
      const area = parseAddress(parsed.text)
      if (!area)
        return Promise.resolve(
          refuse("office_excel_read", "OFFICE_ADDRESS_INVALID", "The address must be one contiguous A1 range on the named sheet."),
        )
      return open("office_excel_read", (source) => readExcelRange(source, parsed.sheet, area, parsed.include))
    },
  }
}

async function outline(source: ExcelSource): Promise<ExcelActionOutcome> {
  const sheets = await source.sheets()
  const tables = await source.tables()
  const names = await source.names()
  const area = sheets.reduce((total, sheet) => total + (sheet.used ? sheet.used.rowCount * sheet.used.columnCount : 0), 0)
  const scan = area <= OUTLINE_SCAN_MAX_CELLS
  const all = { values: true, formulas: true, numberFormat: false }
  let truncated = false
  let filled = 0
  // Inline cells come from visible sheets only: hidden content reaches the model only
  // through office_excel_read, whose result is labelled hidden (SEC-5, decision row 34).
  const cells: Cell[] = []
  const rows = []
  for (const sheet of sheets) {
    const name = cut(sheet.name, OFFICE_OUTLINE_NAME_MAX_CHARS)
    if (name !== sheet.name) truncated = true
    const used = sheet.used
    if (!used) {
      rows.push({ name, usedRange: null, rows: 0, cols: 0, formulaCount: 0, visible: sheet.visibility })
      continue
    }
    let formulaCount: number | null = 0
    if (scan) {
      const block = await source.block(sheet.name, used, false)
      for (let r = 0; r < used.rowCount; r++)
        for (let c = 0; c < used.columnCount; c++) {
          const a1 = address(used.rowIndex + r, used.columnIndex + c, 1, 1)
          const cell = cellAt(block, r, c, `${sheetRef(sheet.name)}!${a1}`, all)
          if (!cell) continue
          filled++
          if (cell.formula !== undefined) formulaCount++
          if (sheet.visibility === "Visible") cells.push(cell)
        }
    } else formulaCount = await source.formulaCount(sheet.name)
    rows.push({
      name,
      usedRange: areaAddress(used),
      rows: used.rowCount,
      cols: used.columnCount,
      formulaCount,
      visible: sheet.visibility,
    })
    await yieldToLoop()
  }
  const tableRows = tables.map((table) => {
    const name = cut(table.name, OFFICE_OUTLINE_NAME_MAX_CHARS)
    if (name !== table.name) truncated = true
    return { name, sheet: table.sheet, address: table.address }
  })
  const nameRows = names.map((item) => {
    // A sheet-scoped name is shown the way a formula would cite it: Sheet!Name.
    const full = item.sheet === undefined ? item.name : `${sheetRef(item.sheet)}!${item.name}`
    const name = cut(full, OFFICE_OUTLINE_NAME_MAX_CHARS + (full.length - item.name.length))
    const refersTo = cut(item.refersTo, OFFICE_OUTLINE_REFERS_TO_MAX_CHARS)
    if (name !== full || refersTo !== item.refersTo) truncated = true
    // `external` is judged on the whole refersTo, before the cut.
    const external = EXCEL_EXTERNAL_REF_PATTERN.test(item.refersTo) || EXCEL_URL_PATTERN.test(item.refersTo)
    return { name, refersTo, external }
  })
  // AC-CTX-3: the serialised outline (without `cells`) fits OFFICE_OUTLINE_MAX_BYTES.
  // Sheets are kept first, then tables, then names; anything dropped sets `truncated`.
  const fitted = fit(
    { sheets: [] as typeof rows, tables: [] as typeof tableRows, names: [] as typeof nameRows, readOnly: source.readOnly(), truncated: true },
    [rows, tableRows, nameRows],
  )
  const result = { ...fitted.outline, truncated: truncated || fitted.dropped }
  const small =
    scan &&
    filled <= OFFICE_EXCEL_FULLTEXT_MAX_CELLS &&
    bytes(result) + bytes(cells) + RESULT_RESERVE_BYTES <= OFFICE_EXCEL_READ_MAX_BYTES
  return { ok: true, action: "office_read_outline", data: small ? { ...result, cells } : result }
}

function cut(text: string, max: number) {
  return text.length > max ? text.slice(0, max) : text
}

function fit<T extends { sheets: unknown[]; tables: unknown[]; names: unknown[] }>(outline: T, lists: [unknown[], unknown[], unknown[]]) {
  // The skeleton is measured with `truncated: true` (the longer literal), so the result
  // is within the cap whatever the final flag is.
  let budget = OFFICE_OUTLINE_MAX_BYTES - bytes(outline)
  let dropped = false
  const targets = [outline.sheets, outline.tables, outline.names]
  lists.forEach((list, index) => {
    for (const item of list) {
      const cost = bytes(item) + (targets[index].length > 0 ? 1 : 0)
      if (dropped || cost > budget) {
        dropped = true
        return
      }
      targets[index].push(item)
      budget -= cost
    }
  })
  return { outline, dropped }
}

async function readExcelRange(source: ExcelSource, name: string, parsed: Parsed, include: Include): Promise<ExcelActionOutcome> {
  const sheets = await source.sheets()
  // Excel sheet names are case-insensitive.
  const sheet = sheets.find((item) => item.name.toLowerCase() === name.toLowerCase())
  if (!sheet) return refuse("office_excel_read", "OFFICE_SHEET_NOT_FOUND", "No worksheet with that name.")
  const prefix = `${sheetRef(sheet.name)}!`
  const hidden = sheet.visibility !== "Visible" ? { hidden: true } : {}
  const target = clip(parsed, sheet.used)
  if (!target)
    return { ok: true, action: "office_excel_read", location: prefix + requestedAddress(parsed), data: { cells: [], ...hidden } }

  const budget = OFFICE_EXCEL_READ_MAX_BYTES - RESULT_RESERVE_BYTES
  const cells: Cell[] = []
  let used = 2 // "[]"
  let next: ExcelArea | undefined
  let belowMessage: string | undefined
  let lastRow = target.rowIndex
  const end = target.rowIndex + target.rowCount
  const perBlock = Math.max(1, Math.floor(BLOCK_CELLS / target.columnCount))

  scan: for (let top = target.rowIndex; top < end; top += perBlock) {
    const rowCount = Math.min(perBlock, end - top)
    const block = await source.block(sheet.name, { ...target, rowIndex: top, rowCount }, include.numberFormat)
    for (let r = 0; r < rowCount; r++) {
      const row: Cell[] = []
      let size = 0
      for (let c = 0; c < target.columnCount; c++) {
        const cell = cellAt(block, r, c, address(top + r, target.columnIndex + c, 1, 1), include)
        if (!cell) continue
        row.push(cell)
        size += bytes(cell) + 1
      }
      const fits = cells.length + row.length <= OFFICE_EXCEL_READ_MAX_CELLS && used + size <= budget
      if (fits) {
        cells.push(...row)
        used += size
        lastRow = top + r
        continue
      }
      if (cells.length > 0) {
        // Stop at the row boundary: the rest is one rectangle, so chained reads cover the
        // range exactly once.
        next = { ...target, rowIndex: top + r, rowCount: end - (top + r) }
        break scan
      }
      // H-34-1 (row 39): this row alone is over a cap, so a row boundary never comes. Read
      // the rest of the range (this row and every row below) column by column instead and
      // stop at a column boundary: the rest is again one rectangle, so chained reads still
      // cover the range exactly once.
      const rest = { ...target, rowIndex: top + r, rowCount: end - (top + r) }
      await yieldToLoop()
      const strips = await readColumns(source, sheet.name, rest, include, budget)
      if (strips) {
        const last = strips.next ?? rest.columnIndex + rest.columnCount
        return {
          ok: true,
          action: "office_excel_read",
          location: prefix + areaAddress({ ...target, columnCount: last - target.columnIndex }),
          data: {
            cells: strips.cells,
            ...(strips.next !== undefined
              ? { nextAddress: areaAddress({ ...rest, columnIndex: strips.next, columnCount: rest.columnIndex + rest.columnCount - strips.next }) }
              : {}),
            ...hidden,
          },
        }
      }
      // A column of the rest is over a cap as well, so no single rectangle can name what is
      // left. Return this row up to the cap; nextAddress names the rest of that row and the
      // rows below need a read of their own (residual H-39-1: needs both a row and a column
      // holding more than OFFICE_EXCEL_READ_MAX_CELLS cells or the byte cap).
      let taken = 0
      for (const cell of row) {
        const cost = bytes(cell) + 1
        if (taken > 0 && (cells.length + 1 > OFFICE_EXCEL_READ_MAX_CELLS || used + cost > budget)) break
        cells.push(cell)
        used += cost
        taken++
      }
      lastRow = top + r
      if (taken < row.length) {
        const from = columnIndex(/^[A-Z]+/.exec(row[taken].a1)![0])
        next = {
          rowIndex: top + r,
          columnIndex: from,
          rowCount: 1,
          columnCount: target.columnIndex + target.columnCount - from,
        }
        // 1.3.5 BK-D2 (H-39-1): nextAddress names only the rest of this row, so the rows below
        // are named in `message` (allowed on an ok result, at most 300 characters). Only reached
        // when a column of the rest is over a cap, so more than one row is always left below.
        if (top + r + 1 < end) {
          const below = { ...target, rowIndex: top + r + 1, rowCount: end - (top + r + 1) }
          belowMessage = `Rows ${below.rowIndex + 1}-${end} were not read: read ${areaAddress(below)} after nextAddress.`
        }
        break scan
      }
    }
    await yieldToLoop()
  }

  const read = { ...target, rowCount: lastRow - target.rowIndex + 1 }
  return {
    ok: true,
    action: "office_excel_read",
    location: prefix + areaAddress(read),
    ...(belowMessage ? { message: belowMessage } : {}),
    data: { cells, ...(next ? { nextAddress: areaAddress(next) } : {}), ...hidden },
  }
}

// Column-major read of `area` (H-34-1): whole columns are taken while they fit the caps.
// `next` = the first column left out; undefined when the whole area fits. Returns undefined
// when the first non-empty column alone is over a cap. Blocks stay within BLOCK_CELLS and
// the loop yields after each block (TH-11).
async function readColumns(source: ExcelSource, sheet: string, area: ExcelArea, include: Include, budget: number) {
  const cells: Cell[] = []
  let used = 2 // "[]"
  const right = area.columnIndex + area.columnCount
  const bottom = area.rowIndex + area.rowCount
  // Several whole columns per block when they fit; otherwise one column in row chunks.
  const width = Math.max(1, Math.floor(BLOCK_CELLS / area.rowCount))
  const height = width > 1 ? area.rowCount : BLOCK_CELLS
  for (let left = area.columnIndex; left < right; left += width) {
    const columnCount = Math.min(width, right - left)
    const pending = Array.from({ length: columnCount }, () => ({ cells: [] as Cell[], size: 0 }))
    for (let top = area.rowIndex; top < bottom; top += height) {
      const rowCount = Math.min(height, bottom - top)
      const block = await source.block(sheet, { rowIndex: top, columnIndex: left, rowCount, columnCount }, include.numberFormat)
      for (let c = 0; c < columnCount; c++)
        for (let r = 0; r < rowCount; r++) {
          const cell = cellAt(block, r, c, address(top + r, left + c, 1, 1), include)
          if (!cell) continue
          pending[c].cells.push(cell)
          pending[c].size += bytes(cell) + 1
        }
      await yieldToLoop()
      // One tall column already past what is left: the rest of it would not fit either.
      if (columnCount === 1 && !fitsWith(cells.length, used, pending[0], budget)) break
    }
    for (const [index, column] of pending.entries()) {
      if (fitsWith(cells.length, used, column, budget)) {
        cells.push(...column.cells)
        used += column.size
        continue
      }
      if (cells.length === 0) return undefined
      return { cells, next: left + index }
    }
  }
  return { cells, next: undefined }
}

const fitsWith = (count: number, used: number, column: { cells: Cell[]; size: number }, budget: number) =>
  count + column.cells.length <= OFFICE_EXCEL_READ_MAX_CELLS && used + column.size <= budget

// ---------- A7 office_excel_write_values (register §2.4 V-1..V-7, §2.6) ----------

const WRITE_ACTION = "office_excel_write_values" as const
const WRITE_KEYS = ["sheet", "address", "values", "overwriteFormulas", "numberFormat"]
// Excel's limit on a number format code (local bound, not a register name).
const NUMBER_FORMAT_MAX_CHARS = 255
// V-2 (rev 2, SEC-23 b): skipped before the first character is tested.
const V2_SKIPPED = /^[\t\n\r  　﻿​-‍]+/
// Cells named in a refusal message (it stays within 300 chars).
const MESSAGE_CELLS_MAX = 12

type WriteValue = string | number | boolean | null
type WriteArgs = {
  sheet: string
  area: ExcelArea
  values: WriteValue[][]
  overwriteFormulas: boolean
  numberFormat: string | undefined
}

// V-2: a string written as text with "@" (the formula-leading test after the skipped characters).
function isForcedText(value: unknown) {
  if (typeof value !== "string") return false
  const first = value.replace(V2_SKIPPED, "").charAt(0)
  return first !== "" && (EXCEL_FORMULA_LEADING as readonly string[]).includes(first)
}

// Every check that needs no workbook, before anything is opened (nothing written on refusal).
function writeArgs(args: unknown): WriteArgs | ExcelActionOutcome {
  const invalid = (text: string) => refuse(WRITE_ACTION, "OFFICE_INVALID_ARGS", text)
  if (!plainObject(args) || Object.keys(args).some((key) => !WRITE_KEYS.includes(key)))
    return invalid("Expected {sheet, address, values, overwriteFormulas?, numberFormat?}.")
  if (typeof args.sheet !== "string" || args.sheet.length === 0 || args.sheet.length > 31)
    return invalid("sheet must be a worksheet name.")
  if (typeof args.address !== "string" || args.address.length === 0) return invalid("address must be an A1 range.")
  if (args.overwriteFormulas !== undefined && typeof args.overwriteFormulas !== "boolean")
    return invalid("overwriteFormulas must be true or false.")
  const format = args.numberFormat
  if (format !== undefined && (typeof format !== "string" || format.length === 0 || format.length > NUMBER_FORMAT_MAX_CHARS))
    return invalid(`numberFormat must be a format code of 1 to ${NUMBER_FORMAT_MAX_CHARS} characters.`)
  const values = args.values
  if (!Array.isArray(values) || values.length === 0 || !values.every((row) => Array.isArray(row)))
    return invalid("values must be a 2-D array.")
  const rows = values as unknown[][]
  const allowed = (value: unknown) =>
    value === null || typeof value === "boolean" || typeof value === "string" || (typeof value === "number" && Number.isFinite(value))
  if (!rows.every((row) => row.every(allowed))) return invalid("Each value must be a number, a boolean, a string or null.")
  // V-7
  if (rows.some((row) => row.some((value) => typeof value === "string" && value.length > OFFICE_EXCEL_CELL_MAX_CHARS)))
    return invalid(`A value is longer than ${OFFICE_EXCEL_CELL_MAX_CHARS} characters.`)
  // Writes name cells only: a whole column or row (`B:B`, `4:9`) is refused, never clipped.
  const parsed = parseAddress(args.address)
  if (!parsed?.rows || !parsed.columns)
    return refuse(WRITE_ACTION, "OFFICE_ADDRESS_INVALID", "The address must be one contiguous A1 range of cells on the named sheet.")
  const area = {
    rowIndex: parsed.rows[0],
    columnIndex: parsed.columns[0],
    rowCount: parsed.rows[1] - parsed.rows[0] + 1,
    columnCount: parsed.columns[1] - parsed.columns[0] + 1,
  }
  if (area.rowCount * area.columnCount > OFFICE_EXCEL_WRITE_CELLS_MAX)
    return refuse(WRITE_ACTION, "OFFICE_RANGE_TOO_LARGE", `One write changes at most ${OFFICE_EXCEL_WRITE_CELLS_MAX} cells.`)
  if (rows.length !== area.rowCount || rows.some((row) => row.length !== area.columnCount))
    return refuse(WRITE_ACTION, "OFFICE_SHAPE_MISMATCH", `values must have ${area.rowCount} rows of ${area.columnCount} values to match the address.`)
  return { sheet: args.sheet, area, values: rows as WriteValue[][], overwriteFormulas: args.overwriteFormulas === true, numberFormat: format }
}

type Target = ExcelCellRef & { r: number; c: number; a1: string; value: Exclude<WriteValue, null> }

async function writeValues(source: ExcelSource, args: WriteArgs, snapshots: SnapshotStore): Promise<ExcelActionOutcome> {
  const sheets = await source.sheets()
  const sheet = sheets.find((item) => item.name.toLowerCase() === args.sheet.toLowerCase())
  if (!sheet) return refuse(WRITE_ACTION, "OFFICE_SHEET_NOT_FOUND", "No worksheet with that name.")
  if (source.readOnly() || (await source.protected(sheet.name)))
    return refuse(WRITE_ACTION, "OFFICE_DOCUMENT_READ_ONLY", "The workbook is read-only or the sheet is protected; nothing was written.")
  const area = args.area
  const location = `${sheetRef(sheet.name)}!${areaAddress(area)}`
  const targets: Target[] = args.values.flatMap((row, r) =>
    row.flatMap((value, c) => {
      if (value === null) return [] // V-4
      const rowIndex = area.rowIndex + r
      const columnIndex = area.columnIndex + c
      return [{ r, c, rowIndex, columnIndex, value, a1: address(rowIndex, columnIndex, 1, 1) }]
    }),
  )
  const before = await source.block(sheet.name, area, true)

  // V-6: formula cells, and cells another formula spills into (writing there turns the
  // anchor into #SPILL!), are overwritten only on request; otherwise the whole write is refused.
  const plain = targets.filter((target) => !isFormula(before.formula[target.r]?.[target.c], before.value[target.r]?.[target.c]))
  const parents = plain.length > 0 ? await source.spillParents(sheet.name, plain) : null
  const spilled = new Set(plain.filter((_, index) => parents?.[index]).map((target) => target.a1))
  const plainSet = new Set(plain)
  const overwritten = targets.filter((target) => !plainSet.has(target) || spilled.has(target.a1)).map((target) => target.a1)
  if (overwritten.length > 0 && !args.overwriteFormulas) {
    const shown = overwritten.slice(0, MESSAGE_CELLS_MAX).join(", ") + (overwritten.length > MESSAGE_CELLS_MAX ? ", ..." : "")
    return refuse(
      WRITE_ACTION,
      "OFFICE_WOULD_OVERWRITE_FORMULA",
      `Nothing was written: these cells hold a formula or its spilled result: ${shown}. Send overwriteFormulas: true only when the user asked to replace them.`,
    )
  }

  const forced = new Set(targets.filter((target) => isForcedText(target.value)))
  const result = {
    ok: true as const,
    action: WRITE_ACTION,
    location,
    undoGroup: source.undoGroup,
  }
  const lists = { changed: targets.map((target) => target.a1), overwritten, forcedText: [...forced].map((target) => target.a1) }
  if (targets.length === 0) return { ...result, verified: true, data: lists }

  // V-2 and SEC-23 c: forced cells get "@" even when numberFormat is sent; the argument
  // applies to the other written cells; every format is assigned before the values.
  const formats = targets.flatMap((target) => {
    if (forced.has(target)) return [{ ...target, numberFormat: EXCEL_TEXT_NUMBER_FORMAT }]
    if (args.numberFormat !== undefined) return [{ ...target, numberFormat: args.numberFormat }]
    return []
  })
  await source.write(sheet.name, area, formats, args.values)

  // §2.6: read back in the same run; numbers numerically, text exactly.
  const after = await source.block(sheet.name, area, true)
  const mismatch = targets.find((target) => !sameValue(target.value, after.value[target.r]?.[target.c], forced.has(target)))
  const snapshot: ExcelSnapshot = {
    kind: "excel-revert",
    action: WRITE_ACTION,
    sheet: sheet.name,
    area,
    cells: targets.map((target) => ({
      rowIndex: target.rowIndex,
      columnIndex: target.columnIndex,
      before: cellState(before, target),
      after: cellState(after, target),
    })),
  }
  const excerpt = (value: ExcelValue) => `${mismatch!.a1}: ${JSON.stringify(value ?? "")}`.slice(0, OFFICE_VERIFY_EXCERPT_MAX_CHARS)
  return {
    ...result,
    verified: mismatch === undefined,
    snapshotID: snapshots.put(snapshot),
    data: mismatch ? { ...lists, expected: excerpt(mismatch.value), actual: excerpt(after.value[mismatch.r]?.[mismatch.c]) } : lists,
  }
}

const cellState = (block: ExcelBlock, target: { r: number; c: number }) => ({
  formula: block.formula[target.r]?.[target.c] ?? "",
  numberFormat: block.numberFormat?.[target.r]?.[target.c] ?? "General",
})

// Excel keeps 15 significant digits.
const sameNumber = (a: number, b: number) => a === b || Number(a.toPrecision(15)) === Number(b.toPrecision(15))

// §2.6 Excel values: numbers numerically (1 and 1.0, or a numeral Excel parsed or kept as
// text), booleans as Excel shows them, text exactly. Forced text compares exactly.
function sameValue(expected: Exclude<WriteValue, null>, actual: ExcelValue, forced: boolean) {
  if (actual === expected) return true
  if (forced || actual === null || actual === undefined) return false
  const numeral = (text: string) => (text.trim() === "" ? Number.NaN : Number(text))
  if (typeof expected === "number")
    return typeof actual === "string" ? sameNumber(expected, numeral(actual)) : typeof actual === "number" && sameNumber(expected, actual)
  if (typeof expected === "boolean") return typeof actual === "string" && actual.toUpperCase() === String(expected).toUpperCase()
  if (typeof actual === "number") return sameNumber(numeral(expected), actual)
  if (typeof actual === "boolean") return expected.trim().toUpperCase() === String(actual).toUpperCase()
  return false
}

// ---------- pane Revert (register §2.5, AC-XV-8) ----------

// Kept only in the pane's snapshot store: never in a result, a P9 body or the log.
type ExcelSnapshot = {
  kind: "excel-revert"
  action: OfficeActionId
  sheet: string
  area: ExcelArea
  cells: (ExcelCellRef & { before: CellState; after: CellState })[]
}
type CellState = { formula: ExcelValue; numberFormat: string }

const isExcelSnapshot = (value: unknown): value is ExcelSnapshot =>
  plainObject(value) && value.kind === "excel-revert" && Array.isArray(value.cells)

async function revertSnapshot(source: ExcelSource, snapshot: ExcelSnapshot, snapshotID: string, snapshots: SnapshotStore) {
  const stale = refuse(snapshot.action, "OFFICE_REVERT_STALE", "The cells changed after the agent wrote them; nothing was restored.")
  const sheets = await source.sheets()
  const sheet = sheets.find((item) => item.name === snapshot.sheet)
  if (!sheet) return stale
  if (source.readOnly() || (await source.protected(sheet.name)))
    return refuse(snapshot.action, "OFFICE_DOCUMENT_READ_ONLY", "The workbook is read-only or the sheet is protected; nothing was restored.")
  const area = snapshot.area
  const now = await source.block(sheet.name, area, true)
  const changed = snapshot.cells.some((cell) => {
    const state = cellState(now, { r: cell.rowIndex - area.rowIndex, c: cell.columnIndex - area.columnIndex })
    return state.formula !== cell.after.formula || state.numberFormat !== cell.after.numberFormat
  })
  if (changed) return stale
  await source.restore(
    sheet.name,
    snapshot.cells.map((cell) => ({
      rowIndex: cell.rowIndex,
      columnIndex: cell.columnIndex,
      numberFormat: cell.before.numberFormat,
      formula: cell.before.formula,
    })),
  )
  snapshots.drop(snapshotID)
  return { ok: true, action: snapshot.action, location: `${sheetRef(sheet.name)}!${areaAddress(area)}` } satisfies ExcelActionOutcome
}

// ---------- A8 office_excel_set_formula (register §2.4, §2.6, §6; SEC-31, SEC-32, SEC-33) ----------

const FORMULA_ACTION = "office_excel_set_formula" as const
// Register §2.6 Excel formulas: a read-back value that is one of these is an Excel error
// (Office.js `values` shows an error cell as its error text). Row 41 completeness check adds
// #GETTING_DATA (cube functions while they load) and #PYTHON! (Python in Excel); listing a
// value a build never returns is harmless.
const EXCEL_ERROR_VALUES: ReadonlySet<string> = new Set([
  "#NAME?",
  "#REF!",
  "#VALUE!",
  "#SPILL!",
  "#CALC!",
  "#N/A",
  "#DIV/0!",
  "#NUM!",
  "#NULL!",
  "#BLOCKED!",
  "#CONNECT!",
  "#BUSY!",
  "#FIELD!",
  "#UNKNOWN!",
  "#GETTING_DATA",
  "#PYTHON!",
])

type FormulaArgs = { sheet: string; area: ExcelArea; formulas: string[][] }
type FormulaCell = ExcelCellRef & { r: number; c: number; a1: string; formula: ExcelValue }

// Every check that needs no workbook. The formula text itself is judged by the guard (F-8:
// a string not led by ASCII "=" is refused), so reply-like text never becomes a formula.
function formulaArgs(args: unknown): FormulaArgs | ExcelActionOutcome {
  const invalid = (text: string) => refuse(FORMULA_ACTION, "OFFICE_INVALID_ARGS", text)
  if (!plainObject(args) || Object.keys(args).some((key) => key !== "sheet" && key !== "address" && key !== "formulas"))
    return invalid("Expected {sheet, address, formulas}.")
  if (typeof args.sheet !== "string" || args.sheet.length === 0 || args.sheet.length > 31)
    return invalid("sheet must be a worksheet name.")
  if (typeof args.address !== "string" || args.address.length === 0) return invalid("address must be an A1 range.")
  const formulas = args.formulas
  if (
    !Array.isArray(formulas) ||
    formulas.length === 0 ||
    !formulas.every((row) => Array.isArray(row) && row.every((item) => typeof item === "string"))
  )
    return invalid("formulas must be a 2-D array of formula strings, each starting with =.")
  const parsed = parseAddress(args.address)
  if (!parsed?.rows || !parsed.columns)
    return refuse(FORMULA_ACTION, "OFFICE_ADDRESS_INVALID", "The address must be one contiguous A1 range of cells on the named sheet.")
  const area = {
    rowIndex: parsed.rows[0],
    columnIndex: parsed.columns[0],
    rowCount: parsed.rows[1] - parsed.rows[0] + 1,
    columnCount: parsed.columns[1] - parsed.columns[0] + 1,
  }
  if (area.rowCount * area.columnCount > OFFICE_EXCEL_WRITE_CELLS_MAX)
    return refuse(FORMULA_ACTION, "OFFICE_RANGE_TOO_LARGE", `One write changes at most ${OFFICE_EXCEL_WRITE_CELLS_MAX} cells.`)
  const rows = formulas as string[][]
  if (rows.length !== area.rowCount || rows.some((row) => row.length !== area.columnCount))
    return refuse(FORMULA_ACTION, "OFFICE_SHAPE_MISMATCH", `formulas must have ${area.rowCount} rows of ${area.columnCount} formulas to match the address.`)
  return { sheet: args.sheet, area, formulas: rows }
}

async function setFormula(source: ExcelSource, args: FormulaArgs, snapshots: SnapshotStore): Promise<ExcelActionOutcome> {
  const sheets = await source.sheets()
  const sheet = sheets.find((item) => item.name.toLowerCase() === args.sheet.toLowerCase())
  if (!sheet) return refuse(FORMULA_ACTION, "OFFICE_SHEET_NOT_FOUND", "No worksheet with that name.")
  if (source.readOnly() || (await source.protected(sheet.name)))
    return refuse(FORMULA_ACTION, "OFFICE_DOCUMENT_READ_ONLY", "The workbook is read-only or the sheet is protected; nothing was written.")
  const area = args.area
  const location = `${sheetRef(sheet.name)}!${areaAddress(area)}`
  const cells: FormulaCell[] = args.formulas.flatMap((row, r) =>
    row.map((formula, c) => {
      const rowIndex = area.rowIndex + r
      const columnIndex = area.columnIndex + c
      return { r, c, rowIndex, columnIndex, formula, a1: address(rowIndex, columnIndex, 1, 1) }
    }),
  )

  // §6 guard before anything is written, against the sheets, tables and names of this run (SEC-32).
  const early = firstRefusal(cells, await guardContext(source, sheets))
  if (early) {
    // C16: the guard reads en-US A1 syntax only; a `;` separator or a localised form is F-9.
    const hint = early.rule === "F-9" ? " Write en-US formulas: comma separators, A1 references." : ""
    return refuse(FORMULA_ACTION, "OFFICE_FORMULA_REFUSED", `Nothing was written: ${early.a1} ${early.message}.${hint}`)
  }

  const before = await source.block(sheet.name, area, true)

  // 1.3.5 BK-D2 (CS-5, C26): a target another formula spills into, with that formula's anchor
  // outside `address`, would turn the anchor into #SPILL! outside the change report; refused
  // before anything is written. An anchor inside `address` is replaced by this write, so its old
  // spill goes away (the replaced formula is listed in `changed` only). Without the spill API
  // (ExcelApi 1.12, `null`) such cells cannot be seen and the write runs as before.
  const plain = cells.filter((cell) => !isFormula(before.formula[cell.r]?.[cell.c], before.value[cell.r]?.[cell.c]))
  const parents = plain.length > 0 ? await source.spillParents(sheet.name, plain) : null
  const blocked = plain.flatMap((cell, index) => {
    const anchor = parents?.[index]?.replaceAll("$", "").toUpperCase()
    const at = anchor ? parseAddress(anchor) : undefined
    const inside =
      at?.rows !== undefined &&
      at.columns !== undefined &&
      at.rows[0] >= area.rowIndex &&
      at.rows[0] < area.rowIndex + area.rowCount &&
      at.columns[0] >= area.columnIndex &&
      at.columns[0] < area.columnIndex + area.columnCount
    return anchor && !inside ? [{ a1: cell.a1, anchor }] : []
  })
  if (blocked.length > 0) return refuse(FORMULA_ACTION, "OFFICE_WOULD_OVERWRITE_FORMULA", spillMessage(blocked))

  await source.writeFormula(sheet.name, area, args.formulas)
  const after = await source.block(sheet.name, area, true)
  const restore = () =>
    source.restore(
      sheet.name,
      cells.map((cell) => ({ rowIndex: cell.rowIndex, columnIndex: cell.columnIndex, ...cellState(before, cell) })),
    )

  // F-R (SEC-33): the guard again on what Excel stored (it may add `_xlfn.` or rewrite a
  // name), with the names read again after the write. A refusal restores in the same run.
  const stored = cells.map((cell) => ({ ...cell, formula: after.formula[cell.r]?.[cell.c] ?? "" }))
  const late = firstRefusal(
    stored.filter((cell) => typeof cell.formula === "string" && cell.formula.startsWith("=")),
    await guardContext(source, await source.sheets()),
  )
  if (late) {
    await restore()
    return refuse(
      FORMULA_ACTION,
      "OFFICE_FORMULA_REFUSED",
      `Nothing was kept: F-R ${late.a1} as Excel stored it fails ${late.rule} ${late.subject}; the cells were restored.`,
    )
  }

  // SEC-31: cells filled by spill outside `address` count toward the write cap.
  const ranges = await source.spillRanges(sheet.name, cells)
  const pieces = ranges?.map((text) => beyond(text, area))
  // An unreadable spill address makes the spill unknown (null), never silently empty.
  const spilled = pieces === undefined || pieces.some((item) => item === undefined) ? null : pieces.flatMap((item) => item ?? [])
  const spilledCells = (spilled ?? []).reduce((total, piece) => total + piece.rowCount * piece.columnCount, 0)
  if (cells.length + spilledCells > OFFICE_EXCEL_WRITE_CELLS_MAX) {
    await restore()
    return refuse(
      FORMULA_ACTION,
      "OFFICE_RANGE_TOO_LARGE",
      `Nothing was kept: the formulas spill into ${spilledCells} more cells and one write changes at most ${OFFICE_EXCEL_WRITE_CELLS_MAX} cells; the cells were restored.`,
    )
  }

  // §2.6 Excel formulas: the stored formula equals the sent one up to Excel's case
  // normalisation, and no written cell shows an Excel error value.
  const errors = cells.flatMap((cell) => {
    const value = after.value[cell.r]?.[cell.c]
    return typeof value === "string" && EXCEL_ERROR_VALUES.has(value) ? [{ a1: cell.a1, error: value }] : []
  })
  const mismatch = stored.find((cell, index) => {
    const value = after.value[cell.r]?.[cell.c]
    return !isFormula(cell.formula, value) || cell.formula.toUpperCase() !== String(cells[index].formula).toUpperCase()
  })
  const snapshot: ExcelSnapshot = {
    kind: "excel-revert",
    action: FORMULA_ACTION,
    sheet: sheet.name,
    area,
    cells: cells.map((cell) => ({
      rowIndex: cell.rowIndex,
      columnIndex: cell.columnIndex,
      before: cellState(before, cell),
      after: cellState(after, cell),
    })),
  }
  const excerpt = (value: ExcelValue) => `${mismatch!.a1}: ${JSON.stringify(value ?? "")}`.slice(0, OFFICE_VERIFY_EXCERPT_MAX_CHARS)
  const lists = { changed: cells.map((cell) => cell.a1), errors }
  return {
    ok: true,
    action: FORMULA_ACTION,
    location,
    verified: errors.length === 0 && mismatch === undefined,
    undoGroup: source.undoGroup,
    snapshotID: snapshots.put(snapshot),
    spilled: spilled === null ? null : spilled.map(areaAddress),
    data: mismatch
      ? { ...lists, expected: excerpt(cells.find((cell) => cell.a1 === mismatch.a1)!.formula), actual: excerpt(mismatch.formula) }
      : lists,
  }
}

// CS-5 refusal text: cells grouped by the anchor whose spill fills them, at most
// MESSAGE_CELLS_MAX cells, fewer when the message would pass 300 characters.
function spillMessage(blocked: { a1: string; anchor: string }[]) {
  const build = (shown: number) => {
    const kept = blocked.slice(0, shown)
    const anchors = [...new Set(kept.map((item) => item.anchor))]
    const groups = anchors.map((anchor) => {
      const list = kept.filter((item) => item.anchor === anchor).map((item) => item.a1)
      return `${list.join(", ")} ${list.length === 1 ? "is" : "are"} filled by the spill of the formula in ${anchor}`
    })
    const more = shown < blocked.length ? " (and more)" : ""
    const named = anchors.join(", ")
    return (
      `Nothing was written: ${groups.join("; ")}${more}, and writing there would turn ${anchors.length === 1 ? "it" : "them"} ` +
      `into #SPILL!. Clear or change ${named} first, or include ${named} in address.`
    )
  }
  let shown = Math.min(blocked.length, MESSAGE_CELLS_MAX)
  while (shown > 1 && build(shown).length > 300) shown--
  return build(shown)
}

// The guard's view of this workbook. A names-read failure is `names: null`, which the guard
// refuses under F-6 (fail closed), not an API error.
async function guardContext(source: ExcelSource, sheets: ExcelSheetInfo[]): Promise<FormulaGuardContext> {
  const tables = await source.tables()
  const names = await source.names().catch(() => null)
  return {
    sheets: sheets.map((item) => item.name),
    tables: tables.map((item) => item.name),
    names: names
      ? names.map((item) => ({ name: item.name, formula: item.refersTo, ...(item.sheet !== undefined ? { sheet: item.sheet } : {}) }))
      : null,
  }
}

function firstRefusal(cells: { a1: string; formula: ExcelValue }[], context: FormulaGuardContext) {
  for (const cell of cells) {
    const verdict = checkFormula(cell.formula, context)
    if (!verdict.ok) return { a1: cell.a1, rule: verdict.rule, subject: verdict.subject, message: verdict.message }
  }
  return undefined
}

// The part of a spill range (anchor inside `area`) that lies outside `area`: at most the
// columns right of it over its rows, and the rows below it. null = the cell does not spill;
// undefined = the address could not be parsed.
function beyond(text: string | null, area: ExcelArea): ExcelArea[] | undefined {
  if (text === null) return []
  const parsed = parseAddress(text)
  if (!parsed?.rows || !parsed.columns) return undefined
  const spill = {
    rowIndex: parsed.rows[0],
    columnIndex: parsed.columns[0],
    rowCount: parsed.rows[1] - parsed.rows[0] + 1,
    columnCount: parsed.columns[1] - parsed.columns[0] + 1,
  }
  const bottom = area.rowIndex + area.rowCount
  const right = area.columnIndex + area.columnCount
  const spillBottom = spill.rowIndex + spill.rowCount
  const spillRight = spill.columnIndex + spill.columnCount
  const side = {
    rowIndex: spill.rowIndex,
    columnIndex: Math.max(spill.columnIndex, right),
    rowCount: Math.min(spillBottom, bottom) - spill.rowIndex,
    columnCount: spillRight - Math.max(spill.columnIndex, right),
  }
  const below = {
    rowIndex: Math.max(spill.rowIndex, bottom),
    columnIndex: spill.columnIndex,
    rowCount: spillBottom - Math.max(spill.rowIndex, bottom),
    columnCount: spill.columnCount,
  }
  return [side, below].filter((piece) => piece.rowCount > 0 && piece.columnCount > 0)
}

// ---------- Office.js source ----------

class BlockOverLimit extends Error {
  override name = "RequestPayloadSizeLimitExceeded"
}

function officeSource(context: Excel.RequestContext, undoGroup: boolean): ExcelSource {
  const supported = (version: string) => Office.context.requirements.isSetSupported("ExcelApi", version)
  const cell = (sheet: string, at: ExcelCellRef) =>
    context.workbook.worksheets.getItem(sheet).getRangeByIndexes(at.rowIndex, at.columnIndex, 1, 1)
  return {
    undoGroup,
    protected: async (sheet) => {
      const protection = context.workbook.worksheets.getItem(sheet).protection
      protection.load("protected")
      await context.sync()
      return protection.protected
    },
    spillParents: async (sheet, cells) => {
      if (!supported("1.12")) return null
      const parents = cells.map((at) => {
        const parent = cell(sheet, at).getSpillParentOrNullObject()
        parent.load("address")
        return parent
      })
      await context.sync()
      return parents.map((parent) => (parent.isNullObject ? null : parent.address.slice(parent.address.lastIndexOf("!") + 1)))
    },
    write: async (sheet, area, formats, values) => {
      formats.forEach((at) => assignAgentRange(cell(sheet, at), { property: "numberFormat", value: at.numberFormat }))
      const range = context.workbook.worksheets
        .getItem(sheet)
        .getRangeByIndexes(area.rowIndex, area.columnIndex, area.rowCount, area.columnCount)
      assignAgentRange(range, { property: "values", value: values })
      await context.sync()
    },
    restore: async (sheet, cells) => {
      cells.forEach((at) => assignAgentRange(cell(sheet, at), { property: "numberFormat", value: at.numberFormat }))
      // V-8 / SEC-23 a: the Revert path is one of the two places that assign formulas (en-US A1).
      cells.forEach((at) => {
        cell(sheet, at).formulas = [[at.formula]]
      })
      await context.sync()
    },
    writeFormula: async (sheet, area, formulas) => {
      const range = context.workbook.worksheets
        .getItem(sheet)
        .getRangeByIndexes(area.rowIndex, area.columnIndex, area.rowCount, area.columnCount)
      // V-8: the set-formula assignment, en-US A1 (C16), never formulasLocal or R1C1.
      range.formulas = formulas
      await context.sync()
    },
    spillRanges: async (sheet, cells) => {
      if (!supported("1.12")) return null
      const ranges = cells.map((at) => {
        const range = cell(sheet, at).getSpillingToRangeOrNullObject()
        range.load("address")
        return range
      })
      await context.sync()
      return ranges.map((range) => (range.isNullObject ? null : range.address.slice(range.address.lastIndexOf("!") + 1)))
    },
    // Office.DocumentMode.ReadOnly is "readOnly"; compared as text so no enum object is needed.
    readOnly: () => String(Office.context.document?.mode) === "readOnly",
    sheets: async () => {
      const sheets = context.workbook.worksheets
      sheets.load("items/name,items/visibility")
      await context.sync()
      const used = sheets.items.map((sheet) => {
        const range = sheet.getUsedRangeOrNullObject(true)
        range.load("rowIndex,columnIndex,rowCount,columnCount")
        return range
      })
      await context.sync()
      return sheets.items.map((sheet, index) => ({
        name: sheet.name,
        visibility: sheet.visibility as ExcelVisibility,
        used: used[index].isNullObject
          ? null
          : {
              rowIndex: used[index].rowIndex,
              columnIndex: used[index].columnIndex,
              rowCount: used[index].rowCount,
              columnCount: used[index].columnCount,
            },
      }))
    },
    tables: async () => {
      const tables = context.workbook.tables
      tables.load("items/name")
      await context.sync()
      const parts = tables.items.map((table) => {
        const range = table.getRange()
        range.load("address")
        table.worksheet.load("name")
        return { table, range }
      })
      await context.sync()
      return parts.map(({ table, range }) => ({
        name: table.name,
        sheet: table.worksheet.name,
        address: range.address.slice(range.address.lastIndexOf("!") + 1),
      }))
    },
    names: async () => {
      const withFormula = supported("1.7")
      const fields = withFormula ? "items/name,items/value,items/formula" : "items/name,items/value"
      const book = context.workbook.names
      book.load(fields)
      const sheets = context.workbook.worksheets
      sheets.load("items/name")
      await context.sync()
      const scoped = sheets.items.map((sheet) => {
        const names = sheet.names
        names.load(fields)
        return { sheet: sheet.name, names }
      })
      await context.sync()
      const refers = (item: Excel.NamedItem) =>
        withFormula && typeof item.formula === "string" ? item.formula : `=${String(item.value ?? "")}`
      return [
        ...book.items.map((item) => ({ name: item.name, refersTo: refers(item) })),
        ...scoped.flatMap(({ sheet, names }) =>
          names.items.map((item) => ({ name: item.name, refersTo: refers(item), sheet })),
        ),
      ]
    },
    block: async (sheet, area, numberFormat) => {
      const range = context.workbook.worksheets
        .getItem(sheet)
        .getRangeByIndexes(area.rowIndex, area.columnIndex, area.rowCount, area.columnCount)
      range.load(numberFormat ? "values,formulas,numberFormat" : "values,formulas")
      await context.sync()
      // 02a: over the 5 000 000-cell get limit Excel may return null instead of throwing.
      if (!range.values || !range.formulas) throw new BlockOverLimit("range values not returned")
      return {
        value: range.values,
        formula: range.formulas,
        ...(numberFormat ? { numberFormat: range.numberFormat as string[][] } : {}),
      }
    },
    formulaCount: async (sheet) => {
      if (!supported("1.9")) return null
      const special = context.workbook.worksheets
        .getItem(sheet)
        .getUsedRange(true)
        .getSpecialCellsOrNullObject(Excel.SpecialCellType.formulas)
      special.load("cellCount")
      await context.sync()
      return special.isNullObject ? 0 : special.cellCount
    },
  }
}

/** A thrown Office.js (or twin) error as a result: the error code name only, no content. */
export function apiError(action: OfficeActionId, error: unknown): ExcelActionOutcome {
  const code = error instanceof Error && "code" in error && typeof error.code === "string" ? error.code : undefined
  const name = code ?? (error instanceof Error ? error.name : "Error")
  return refuse(action, "OFFICE_API_ERROR", `Excel reported ${name.slice(0, 80)}.`)
}

/** The Office.js executor: each action is one `Excel.run` (FR-02), ExcelApi 1.4 required. */
export function officeExcelActions(): ExcelActions {
  return excelActions(async (action, work, write) => {
    if (!Office.context.requirements.isSetSupported("ExcelApi", "1.4"))
      return refuse(action, "OFFICE_API_ERROR", "ExcelApi 1.4 is not available.")
    const plain = () => Excel.run((context) => work(officeSource(context, false))).catch((error: unknown) => apiError(action, error))
    // AC-XV-7: writes ask for one undo group (ExcelApi 1.20; S5 AC-S5-7: one Cmd+Z restores).
    // A host that refuses the option before the batch starts runs it without, undoGroup false.
    if (!write || !Office.context.requirements.isSetSupported("ExcelApi", "1.20")) return plain()
    const started = { value: false }
    return Promise.resolve()
      .then(() =>
        Excel.run({ mergeUndoGroup: true }, (context) => {
          started.value = true
          return work(officeSource(context, true))
        }),
      )
      .catch((error: unknown) => (started.value ? apiError(action, error) : plain()))
  })
}
