// 1.3.5 F-11 (review 47 N3, AC-REP-2, register 8.3): the runner's `{{target}}` for an action that did
// not run names an Excel location exactly as the executor's `location` does, for every sheet name.
import { describe, expect, test } from "bun:test"
import { requestTarget } from "../actions/runner"
import { sheetRef } from "./location"

// Expected forms follow the executor (actions/excel.ts): Unicode letters are plain; names that read
// as an A1 or R1C1 reference, or hold spaces/quotes/leading digits, are quoted with '' escaping.
const CASES: [string, string][] = [
  ["Sheet1", "Sheet1!B4"],
  ["Résumé", "Résumé!B4"],
  ["Données_2026", "Données_2026!B4"],
  ["A1", "'A1'!B4"],
  ["xfd12", "'xfd12'!B4"],
  ["R1C1", "'R1C1'!B4"],
  ["rc", "'rc'!B4"],
  ["My Sheet", "'My Sheet'!B4"],
  ["Bob's data", "'Bob''s data'!B4"],
  ["2026", "'2026'!B4"],
]

describe("F-11 N3: one sheet-reference rule for runner and executor (register 8.3)", () => {
  for (const [sheet, expected] of CASES)
    test(`requestTarget quotes ${JSON.stringify(sheet)} as the executor does`, () => {
      expect(requestTarget({ action: "office_excel_write_values", args: { sheet, address: "B4" } })).toBe(expected)
      // The executor builds its `location` as `${sheetRef(sheet.name)}!${area}` (actions/excel.ts).
      expect(`${sheetRef(sheet)}!B4`).toBe(expected)
    })
})
