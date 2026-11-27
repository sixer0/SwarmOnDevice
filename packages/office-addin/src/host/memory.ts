// In-memory host adapters for component tests (M8-03). Same contract as word.ts and
// excel.ts and the same pure plans (planWordWrite, ../excel prepareWrite/completeWrite);
// the document is a string (Word) or a cell map (Excel), and every executor call is
// recorded in `calls` so a test can assert what would reach Office.js.
import { OFFICE_CONTEXT_WHOLE } from "../constants"
import { address, completeWrite, prepareWrite, type ExcelValue, type Refusal, type WriteAction } from "../excel"
import { selectionCap, type ContextScope } from "../state/prompt"
import { refusedTarget, unsupported, type ExcelChanged, type ExcelHost, type HostFailure, type WordAnchor, type WordHost } from "./types"
import { planWordWrite, sameAnchor, samePlan } from "./word"
import { buildWordRead, wordOutlineOutcome, type WordActions, type WordSnapshot } from "../actions/word"
import { wordEditOutcome, type WordEdit, type WordEditIO, type WordWriteActions } from "../actions/word"
import { apiError, excelActions, type ExcelActions, type ExcelArea, type ExcelVisibility } from "../actions/excel"

type MemoryFault = "read" | "write"

// ---------- Word ----------

type WordCall = { method: "insertText"; text: string; location: "After" | "Replace" }

type MemoryWordDoc = {
  body: string
  // Selection text as Word returns it ("" = collapsed; a whole paragraph ends with "\r").
  selection: string
  // Location identity of the selection (M8-03c). A test moves the caret or picks another
  // range with the same text by changing it; the preview anchor records it.
  position: number
  supported: boolean
  fault?: MemoryFault
  calls: WordCall[]
  // M8-03d: every anchor released, by `release` or consumed by `write` (as word.ts does).
  releases: WordAnchor[]
}

const fault = (code: HostFailure["code"]): HostFailure => ({
  ok: false,
  code,
  detail: { name: "MemoryFault", message: "simulated Office.js error" },
})

export function memoryWordHost(
  input: Partial<Omit<MemoryWordDoc, "calls" | "releases">> = {},
): WordHost & { doc: MemoryWordDoc } {
  const doc: MemoryWordDoc = { body: "", selection: "", position: 0, supported: true, ...input, calls: [], releases: [] }
  return {
    host: "Word",
    doc,
    supported: () => doc.supported,
    read: async (scope: ContextScope) => {
      if (!doc.supported) return unsupported
      if (doc.fault === "read") return fault("office.error.readFailed")
      return { ok: true, host: "Word", scope, text: scope === OFFICE_CONTEXT_WHOLE ? doc.body : doc.selection }
    },
    preview: async (action, reply) => {
      if (!doc.supported) return unsupported
      if (doc.fault === "read") return fault("office.error.readFailed")
      return { ...planWordWrite(action, reply, doc.selection), anchor: { kind: "memory" as const, position: doc.position } }
    },
    write: async (action, reply, expected) => {
      if (!doc.supported) return unsupported
      // Like word.ts, a write consumes the previewed anchor on every path.
      if (expected?.anchor) doc.releases.push(expected.anchor)
      if (doc.fault) return fault("office.error.writeFailed")
      const anchor = { kind: "memory" as const, position: doc.position }
      const plan = planWordWrite(action, reply, doc.selection)
      const moved = expected?.anchor !== undefined && !sameAnchor(expected.anchor, anchor)
      if (expected && (moved || !samePlan(plan, expected))) return { ok: false, changed: true, plan: { ...plan, anchor } }
      doc.calls.push({ method: "insertText", text: plan.text, location: plan.location })
      return { ok: true, host: "Word", plan }
    },
    release: async (plan) => {
      if (plan.anchor) doc.releases.push(plan.anchor)
    },
  }
}

// ---------- Word agent read actions (1.3.5 row 33) ----------

// Twin of actions/word.ts `wordActions`: the document is the snapshot the executor would
// load from Office.js, fed to the same builders. `fault: "read"` simulates a failed Word.run.
/** @internal test seam */
export function memoryWordActions(
  input: Partial<WordSnapshot> & { fault?: MemoryFault } = {},
): WordActions & { doc: WordSnapshot & { fault?: MemoryFault } } {
  const doc = { paragraphs: [], tables: [], trackedChangeCount: null, trackingMode: null, readOnly: false, ...input }
  const failed = (action: "office_read_outline" | "office_word_read") => ({
    ok: false as const,
    action,
    code: "OFFICE_API_ERROR" as const,
    message: "Word could not run the action (MemoryFault).",
  })
  return {
    doc,
    readOutline: async (args) => (doc.fault === "read" ? failed("office_read_outline") : wordOutlineOutcome(doc, args)),
    read: async (args) => (doc.fault === "read" ? failed("office_word_read") : buildWordRead(doc.paragraphs, args)),
  }
}

// ---------- Word agent write actions (1.3.5 row 38) ----------

// `editFault`: "modeIgnored" (setting the tracking mode has no effect), "modeThrows" (setting
// it fails), "untracked" (writes make no revision), "drift" (the written paragraph reads back
// with " (autocorrected)" appended), "write" (the write itself fails).
type MemoryWordEditFault = "modeIgnored" | "modeThrows" | "untracked" | "drift" | "write"

type MemoryWordEditDoc = WordSnapshot & {
  // Paragraph styles that exist in the document (getStyles), and document protection.
  styles: string[]
  protected: boolean
  editFault?: MemoryWordEditFault
}

const officeError = (code: string) => Object.assign(new Error("simulated Office.js error"), { code })

// Revisions one tracked write makes: a deletion and/or an insertion.
function revisionsOf(edit: WordEdit, before: string) {
  if (edit.kind === "replace") return 1 + (edit.replace === "" ? 0 : 1)
  if (edit.kind === "replaceWhole") return (before === "" ? 0 : 1) + (edit.replace === "" ? 0 : 1)
  return 1
}

// Twin of actions/word.ts `officeEditIO`: the paragraphs are the reviewed "Current" view; a
// tracked deletion leaves that view, as Word's reviewed text does.
function memoryEditIO(doc: MemoryWordEditDoc): WordEditIO {
  const texts = () => doc.paragraphs.map((paragraph) => paragraph.text.replace(/\r$/, ""))
  const undo: { paragraphs?: WordSnapshot["paragraphs"]; revisions?: number | null } = {}
  return {
    facts: async () => ({
      paragraphs: doc.paragraphs.map((paragraph) => ({ ...paragraph })),
      readOnly: doc.readOnly || doc.protected,
      mode: doc.trackedChangeCount === null ? null : doc.trackingMode,
      revisionCount: doc.trackingMode === null ? null : doc.trackedChangeCount,
    }),
    hits: async (index, find) => texts()[index]!.split(find).length - 1,
    styleExists: async (name) => doc.styles.includes(name),
    setMode: async (mode) => {
      if (doc.editFault === "modeThrows") throw officeError("GeneralException")
      if (doc.editFault !== "modeIgnored") doc.trackingMode = mode
      return doc.trackingMode
    },
    apply: async (edit) => {
      if (doc.editFault === "write") throw officeError("GeneralException")
      undo.paragraphs = doc.paragraphs.map((paragraph) => ({ ...paragraph }))
      undo.revisions = doc.trackedChangeCount
      const all = texts()
      const index = edit.kind === "insert" ? edit.after + 1 : edit.paragraph
      const drift = (value: string) => (doc.editFault === "drift" ? `${value} (autocorrected)` : value)
      const before = all[index] ?? ""
      if (edit.kind === "insert") {
        const like = doc.paragraphs[Math.max(edit.after, 0)]!
        doc.paragraphs.splice(index, 0, { text: drift(edit.text), style: edit.style ?? like.style, level: edit.style ? null : like.level, tableLevel: 0 })
      } else if (edit.kind === "deleteWhole") doc.paragraphs.splice(index, 1)
      else {
        const at = edit.kind === "replaceWhole" ? 0 : before.split(edit.find, edit.occurrence).join(edit.find).length
        const next =
          edit.kind === "replaceWhole"
            ? edit.replace
            : before.slice(0, at) + (edit.kind === "replace" ? edit.replace : "") + before.slice(at + edit.find.length)
        doc.paragraphs[index] = { ...doc.paragraphs[index]!, text: drift(next) }
      }
      if (doc.trackingMode === "trackAll" && doc.editFault !== "untracked" && doc.trackedChangeCount !== null)
        doc.trackedChangeCount += revisionsOf(edit, before)
    },
    revert: async () => {
      if (undo.paragraphs) doc.paragraphs = undo.paragraphs
      if (undo.revisions !== undefined) doc.trackedChangeCount = undo.revisions
    },
    readBack: async (index) => ({
      text: texts()[index] ?? "",
      paragraphCount: doc.paragraphs.length,
      revisionCount: doc.trackedChangeCount,
    }),
  }
}

// Twin of actions/word.ts `wordWriteActions`, over the same document as the read twin so a
// read after a write sees the change.
/** @internal test seam */
export function memoryWordEditActions(
  input: Partial<MemoryWordEditDoc> = {},
): WordWriteActions & WordActions & { doc: MemoryWordEditDoc } {
  const doc: MemoryWordEditDoc = {
    paragraphs: [],
    tables: [],
    trackedChangeCount: 0,
    trackingMode: "off",
    readOnly: false,
    styles: [],
    protected: false,
    ...input,
  }
  return {
    doc,
    readOutline: async (args) => wordOutlineOutcome(doc, args),
    read: async (args) => buildWordRead(doc.paragraphs, args),
    replace: (args) => wordEditOutcome(memoryEditIO(doc), "office_word_replace", args),
    insertParagraph: (args) => wordEditOutcome(memoryEditIO(doc), "office_word_insert_paragraph", args),
    delete: (args) => wordEditOutcome(memoryEditIO(doc), "office_word_delete", args),
  }
}

// ---------- Excel ----------

type ExcelCall =
  | { method: "numberFormat" | "values"; address: string; value: (string | number | null)[][] }
  | { method: "select"; address: string }

type MemorySelection = { rowIndex: number; columnIndex: number; rowCount: number; columnCount: number }

type MemoryWorkbook = {
  // Cell values keyed by A1 address ("B2"); a missing key is an empty cell "".
  cells: Map<string, ExcelValue>
  formats: Map<string, string>
  // Active worksheet name; a test switches sheets by changing it (M8-03a). The cell map
  // is per workbook, so a switch only changes the identity, not the cells.
  sheet: string
  // "multi" simulates a multi-area selection (FR-19).
  selection: MemorySelection | "multi"
  supported: boolean
  fault?: MemoryFault
  calls: ExcelCall[]
}

function grid(book: MemoryWorkbook, area: MemorySelection) {
  return Array.from({ length: area.rowCount }, (_, r) =>
    Array.from(
      { length: area.columnCount },
      (_, c) => book.cells.get(address(area.rowIndex + r, area.columnIndex + c, 1, 1)) ?? "",
    ),
  )
}

function capped(area: MemorySelection) {
  const cap = selectionCap(area.rowCount, area.columnCount)
  return { rowCount: cap.rows, columnCount: cap.columns }
}

function used(book: MemoryWorkbook): MemorySelection {
  const filled = [...book.cells.entries()]
    .filter((entry) => entry[1] !== "" && entry[1] !== null && entry[1] !== undefined)
    .map((entry) => /^([A-Z]+)(\d+)$/.exec(entry[0]))
    .filter((match) => match !== null)
    .map((match) => ({
      row: Number(match[2]) - 1,
      column: [...match[1]].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1,
    }))
  if (filled.length === 0) return { rowIndex: 0, columnIndex: 0, rowCount: 1, columnCount: 1 }
  const top = Math.min(...filled.map((cell) => cell.row))
  const left = Math.min(...filled.map((cell) => cell.column))
  return {
    rowIndex: top,
    columnIndex: left,
    rowCount: Math.max(...filled.map((cell) => cell.row)) - top + 1,
    columnCount: Math.max(...filled.map((cell) => cell.column)) - left + 1,
  }
}

function planFor(book: MemoryWorkbook, action: WriteAction, reply: string, selection: MemorySelection) {
  const prepared = prepareWrite(action, reply, selection)
  const refused = (refusal: Refusal) => ({
    ok: false as const,
    host: "Excel" as const,
    refusal,
    target: refusedTarget(action, reply, refusal, book.sheet, selection),
  })
  if (!prepared.ok) return refused(prepared.refusal)
  const target = prepared.target
  const values =
    target.check === "none"
      ? undefined
      : grid(book, {
          rowIndex: target.rowIndex ?? 0,
          columnIndex: target.columnIndex ?? 0,
          rowCount: target.rows,
          columnCount: target.columns,
        })
  const complete = completeWrite(prepared, values)
  if (!complete.ok) return refused(complete.refusal)
  return { ok: true as const, host: "Excel" as const, action, target: `${book.sheet}!${complete.target.address}`, plan: complete }
}

export function memoryExcelHost(
  input: Partial<Omit<MemoryWorkbook, "calls" | "cells" | "formats">> & { cells?: Record<string, ExcelValue> } = {},
): ExcelHost & { book: MemoryWorkbook } {
  const book: MemoryWorkbook = {
    selection: { rowIndex: 0, columnIndex: 0, rowCount: 1, columnCount: 1 },
    sheet: "Sheet1",
    supported: true,
    ...input,
    cells: new Map(Object.entries(input.cells ?? {})),
    formats: new Map(),
    calls: [],
  }
  return {
    host: "Excel",
    book,
    supported: () => book.supported,
    read: async (scope: ContextScope) => {
      if (!book.supported) return unsupported
      if (scope !== OFFICE_CONTEXT_WHOLE && book.selection === "multi")
        return fault("office.error.selectionUnsupported")
      if (book.fault === "read") return fault("office.error.readFailed")
      const area = scope === OFFICE_CONTEXT_WHOLE || book.selection === "multi" ? used(book) : book.selection
      return {
        ok: true,
        host: "Excel",
        scope,
        address: `${book.sheet}!` + address(area.rowIndex, area.columnIndex, area.rowCount, area.columnCount),
        rowCount: area.rowCount,
        columnCount: area.columnCount,
        // C22 (1.3.5 BK-D2): like excel.ts, a selection returns only the capped block.
        values: grid(book, scope === OFFICE_CONTEXT_WHOLE ? area : { ...area, ...capped(area) }),
      }
    },
    preview: async (action, reply) => {
      if (!book.supported) return unsupported
      if (book.selection === "multi") return fault("office.error.selectionUnsupported")
      if (book.fault === "read") return fault("office.error.readFailed")
      return planFor(book, action, reply, book.selection)
    },
    write: async (action, reply, expected) => {
      if (!book.supported) return unsupported
      if (book.selection === "multi") return fault("office.error.selectionUnsupported")
      if (book.fault) return fault("office.error.writeFailed")
      const result = planFor(book, action, reply, book.selection)
      const target = result.ok ? result.target : undefined
      if (expected !== undefined && target !== expected) {
        const changed: ExcelChanged = { ok: false, changed: true, plan: result }
        return changed
      }
      if (!result.ok) return result
      const plan = result.plan
      const at = plan.target.address ?? ""
      const origin = { row: plan.target.rowIndex ?? 0, column: plan.target.columnIndex ?? 0 }
      const key = (r: number, c: number) => address(origin.row + r, origin.column + c, 1, 1)
      plan.assignments.forEach((assignment) => {
        book.calls.push({ method: assignment.property, address: at, value: assignment.value })
        if (assignment.property === "values") {
          assignment.value.forEach((row, r) => row.forEach((value, c) => book.cells.set(key(r, c), value)))
          return
        }
        assignment.value.forEach((row, r) =>
          row.forEach((value, c) => {
            if (value !== null) book.formats.set(key(r, c), value)
          }),
        )
      })
      book.calls.push({ method: "select", address: at })
      book.selection = {
        rowIndex: origin.row,
        columnIndex: origin.column,
        rowCount: plan.target.rows,
        columnCount: plan.target.columns,
      }
      return { ok: true, host: "Excel", plan, selected: true }
    },
  }
}

// ---------- Excel agent read actions (1.3.5 row 34) ----------

// Twin of actions/excel.ts `officeExcelActions`: the same action logic (`excelActions`)
// over a multi-sheet cell model instead of Office.js. A cell is a constant, or
// `{ value, formula?, numberFormat? }` where `value` is the computed result of `formula`.
// Row 39: `spillParent` (A1 of the anchor) marks a cell another formula spills into.
// Row 41: `spill` (rows x columns from the anchor) marks an anchor whose formula spills.
type MemoryCell =
  | ExcelValue
  | { value: ExcelValue; formula?: string; numberFormat?: string; spillParent?: string; spill?: { rows: number; columns: number } }

type MemoryBook = {
  sheets: { name: string; visibility?: ExcelVisibility; protected?: boolean; cells: Record<string, MemoryCell> }[]
  tables?: { name: string; sheet: string; address: string }[]
  // `sheet` set = a sheet-scoped name (Office.js lists them per sheet, ExcelApi 1.4).
  names?: { name: string; refersTo: string; sheet?: string }[]
  readOnly?: boolean
  // false = special cells (ExcelApi 1.9) missing: large sheets report formulaCount null.
  specialCells?: boolean
  fault?: MemoryFault
  // Row 39: false = the host refuses mergeUndoGroup (writes run without, undoGroup false).
  mergeUndoGroup?: boolean
  // Row 39: false = no spill API (ExcelApi 1.12).
  spillApi?: boolean
  // Row 39: changes the read-back of one cell after a write (verification twin, AC-VER-2).
  afterWrite?: (sheet: string, a1: string, cell: MemoryCell) => MemoryCell
  // Row 41: how Excel computes and stores a formula: its value, the text Excel keeps
  // (normalisation, F-R twin) and a dynamic-array spill of rows x columns from the anchor.
  evaluate?: MemoryEvaluate
  // Row 41: true = reading the defined names fails (guard F-6, fail closed).
  namesFault?: boolean
}

type MemoryEvaluate = (formula: string) => {
  value?: ExcelValue
  formula?: string
  spill?: { rows: number; columns: number; value?: ExcelValue }
}

/**
 * Row 39: what a cell holds after `input` is assigned to it (values, or the Revert's formula
 * text) under `numberFormat`, the way Excel parses typed input: "@" keeps text; otherwise a
 * numeral is a number, TRUE/FALSE a boolean, a string led by = + - @ a formula (computed
 * value 0 in the twin), "" an empty cell. Shared with the Office.js fake of the tests.
 * @internal test seam
 */
export function memoryExcelEntry(input: ExcelValue, numberFormat: string): MemoryCell {
  const kept = numberFormat === "General" ? {} : { numberFormat }
  if (typeof input !== "string" || numberFormat === "@") return { value: input ?? "", ...kept }
  if (/^-?\d+(\.\d+)?$/.test(input)) return { value: Number(input), ...kept }
  if (/^(true|false)$/i.test(input)) return { value: input.toUpperCase() === "TRUE", ...kept }
  if (/^[=+\-@]./.test(input)) return { value: 0, formula: input.startsWith("=") ? input : `=${input}`, ...kept }
  return { value: input, ...kept }
}

/**
 * Row 41: assigns `input` to `cells[a1]` as Excel stores it (`memoryExcelEntry`), then, for a
 * formula and an `evaluate`, applies its value, stored text and spill. A new assignment to an
 * anchor clears its old spill; a spill over a non-empty cell leaves the anchor at #SPILL!.
 * Shared with the Office.js fake of the tests.
 * @internal test seam
 */
export function memoryExcelAssign(cells: Record<string, MemoryCell>, a1: string, input: ExcelValue, evaluate?: MemoryEvaluate) {
  const old = cellOf(cells[a1])
  if (old.spill)
    Object.entries(cells)
      .filter(([, cell]) => cellOf(cell).spillParent === a1)
      .forEach(([key]) => delete cells[key])
  const entry = cellOf(memoryExcelEntry(input, old.numberFormat ?? "General"))
  if (entry.formula === undefined || !evaluate) {
    cells[a1] = entry
    return
  }
  const result = evaluate(entry.formula)
  const formula = result.formula ?? entry.formula
  const spill = result.spill
  const match = /^([A-Z]+)(\d+)$/.exec(a1)!
  const row = Number(match[2]) - 1
  const column = [...match[1]].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1
  const targets = spill
    ? Array.from({ length: spill.rows * spill.columns }, (_, index) =>
        address(row + Math.floor(index / spill.columns), column + (index % spill.columns), 1, 1),
      ).slice(1)
    : []
  const blocked = targets.some((key) => {
    const cell = cellOf(cells[key])
    return (cell.value !== "" && cell.value !== null && cell.value !== undefined) || cell.formula !== undefined
  })
  if (blocked) {
    cells[a1] = { ...entry, value: "#SPILL!", formula }
    return
  }
  cells[a1] = { ...entry, value: result.value ?? 0, formula, ...(spill ? { spill: { rows: spill.rows, columns: spill.columns } } : {}) }
  targets.forEach((key) => {
    cells[key] = { value: spill?.value ?? 0, spillParent: a1 }
  })
}

const cellOf = (cell: MemoryCell | undefined) =>
  typeof cell === "object" && cell !== null ? cell : { value: cell, formula: undefined, numberFormat: undefined }

function usedArea(cells: Record<string, MemoryCell>): ExcelArea | null {
  const filled = Object.entries(cells)
    .filter(([, cell]) => {
      const { value, formula } = cellOf(cell)
      return (value !== "" && value !== null && value !== undefined) || formula !== undefined
    })
    .map(([key]) => /^([A-Z]+)(\d+)$/.exec(key))
    .filter((match) => match !== null)
    .map((match) => ({
      row: Number(match[2]) - 1,
      column: [...match[1]].reduce((total, letter) => total * 26 + letter.charCodeAt(0) - 64, 0) - 1,
    }))
  if (filled.length === 0) return null
  let top = Infinity
  let left = Infinity
  let bottom = -1
  let right = -1
  for (const cell of filled) {
    top = Math.min(top, cell.row)
    left = Math.min(left, cell.column)
    bottom = Math.max(bottom, cell.row)
    right = Math.max(right, cell.column)
  }
  return { rowIndex: top, columnIndex: left, rowCount: bottom - top + 1, columnCount: right - left + 1 }
}

/** @internal test seam */
export function memoryExcelWorkbook(
  input: MemoryBook,
): ExcelActions & { book: MemoryBook; blocks: ExcelArea[]; assigned: { property: "numberFormat" | "values" | "formula"; a1: string }[] } {
  const book = input
  // Every block the action loaded, in order (asserts chunk sizes and coverage).
  const blocks: ExcelArea[] = []
  // Row 39: every assignment a write or Revert made, in order (a1 = first cell of the range).
  const assigned: { property: "numberFormat" | "values" | "formula"; a1: string }[] = []
  const sheet = (name: string) => {
    const found = book.sheets.find((item) => item.name === name)
    if (!found) throw Object.assign(new Error("ItemNotFound"), { code: "ItemNotFound" })
    return found
  }
  const at = (cell: { rowIndex: number; columnIndex: number }) => address(cell.rowIndex, cell.columnIndex, 1, 1)
  const put = (name: string, a1: string, input: ExcelValue) => {
    const cells = sheet(name).cells
    memoryExcelAssign(cells, a1, input, book.evaluate)
  }
  const actions = excelActions(async (action, work, write) => {
    try {
      if (book.fault === "read") throw Object.assign(new Error("simulated Office.js error"), { code: "GeneralException" })
      return await work({
        undoGroup: write === true && book.mergeUndoGroup !== false,
        protected: async (name) => sheet(name).protected === true,
        spillParents: async (name, cells) =>
          book.spillApi === false ? null : cells.map((cell) => cellOf(sheet(name).cells[at(cell)]).spillParent ?? null),
        write: async (name, area, formats, values) => {
          if (book.fault === "write") throw Object.assign(new Error("simulated Office.js error"), { code: "GeneralException" })
          const cells = sheet(name).cells
          formats.forEach((cell) => {
            assigned.push({ property: "numberFormat", a1: at(cell) })
            cells[at(cell)] = { ...cellOf(cells[at(cell)]), numberFormat: cell.numberFormat }
          })
          assigned.push({ property: "values", a1: address(area.rowIndex, area.columnIndex, 1, 1) })
          values.forEach((row, r) =>
            row.forEach((value, c) => {
              if (value === null) return // S5 AC-S5-8
              const a1 = address(area.rowIndex + r, area.columnIndex + c, 1, 1)
              put(name, a1, value)
              if (book.afterWrite) cells[a1] = book.afterWrite(name, a1, cells[a1])
            }),
          )
        },
        writeFormula: async (name, area, grid) => {
          if (book.fault === "write") throw Object.assign(new Error("simulated Office.js error"), { code: "GeneralException" })
          const cells = sheet(name).cells
          assigned.push({ property: "formula", a1: address(area.rowIndex, area.columnIndex, 1, 1) })
          grid.forEach((row, r) =>
            row.forEach((formula, c) => {
              const a1 = address(area.rowIndex + r, area.columnIndex + c, 1, 1)
              put(name, a1, formula)
              if (book.afterWrite) cells[a1] = book.afterWrite(name, a1, cells[a1])
            }),
          )
        },
        spillRanges: async (name, cells) =>
          book.spillApi === false
            ? null
            : cells.map((cell) => {
                const spill = cellOf(sheet(name).cells[at(cell)]).spill
                return spill ? address(cell.rowIndex, cell.columnIndex, spill.rows, spill.columns) : null
              }),
        restore: async (name, cells) => {
          const sheetCells = sheet(name).cells
          cells.forEach((cell) => {
            assigned.push({ property: "numberFormat", a1: at(cell) })
            sheetCells[at(cell)] = { ...cellOf(sheetCells[at(cell)]), numberFormat: cell.numberFormat }
          })
          cells.forEach((cell) => {
            assigned.push({ property: "formula", a1: at(cell) })
            put(name, at(cell), cell.formula)
          })
        },
        readOnly: () => book.readOnly ?? false,
        sheets: async () =>
          book.sheets.map((item) => ({ name: item.name, visibility: item.visibility ?? "Visible", used: usedArea(item.cells) })),
        tables: async () => book.tables ?? [],
        names: async () => {
          if (book.namesFault) throw Object.assign(new Error("simulated Office.js error"), { code: "GeneralException" })
          return [
            ...(book.names ?? []).filter((item) => item.sheet === undefined),
            ...(book.names ?? []).filter((item) => item.sheet !== undefined),
          ]
        },
        block: async (name, area, numberFormat) => {
          blocks.push(area)
          const cells = sheet(name).cells
          const grid = <T,>(pick: (cell: ReturnType<typeof cellOf>) => T) =>
            Array.from({ length: area.rowCount }, (_, r) =>
              Array.from({ length: area.columnCount }, (_, c) =>
                pick(cellOf(cells[address(area.rowIndex + r, area.columnIndex + c, 1, 1)])),
              ),
            )
          return {
            value: grid((cell) => cell.value ?? ""),
            formula: grid((cell) => cell.formula ?? cell.value ?? ""),
            ...(numberFormat ? { numberFormat: grid((cell) => cell.numberFormat ?? "General") } : {}),
          }
        },
        formulaCount: async (name) =>
          book.specialCells === false
            ? null
            : Object.values(sheet(name).cells).filter((cell) => cellOf(cell).formula !== undefined).length,
      })
    } catch (error) {
      return apiError(action, error)
    }
  })
  return { ...actions, book, blocks, assigned }
}
