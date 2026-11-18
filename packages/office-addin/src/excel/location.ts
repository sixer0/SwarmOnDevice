// 1.3.5 register section 8.3: the sheet part of an Excel location, quoted as Excel does
// ('My Sheet'!B4:B9). The one rule for the executor's `location` (actions/excel.ts) and the
// runner's `{{target}}` of an action that did not run (actions/runner.ts), so the reply, the
// result and the pane log cite identical locations (F-11, review 47 N3, AC-REP-2).
// A name is plain when it is a letter or `_` followed by letters, digits, `_` or `.`, and does
// not read as an A1 (`xfd12`) or R1C1 (`R1C1`, `rc`) reference; anything else is quoted, with
// `'` doubled.
export function sheetRef(name: string) {
  const plain = /^[\p{L}_][\p{L}\p{N}_.]*$/u.test(name) && !/^[a-z]{1,3}\d+$/i.test(name) && !/^r\d*c\d*$/i.test(name)
  return plain ? name : `'${name.replaceAll("'", "''")}'`
}
