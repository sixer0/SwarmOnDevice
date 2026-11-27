/**
 * Swarm 1.3.7 row G-V5 V5-B: import hardening after the G-V3 security review (verification/06_g_security.md M-1) and the
 * G-V4 senior review (verification/07_g_senior_review.md G4-6, G4-4 raw-table half).
 *
 * M-1 (R-G4 hostile files): the XLSX attribute reader was a backtracking regex, quadratic in a tag body with a long run
 * of name characters (80 000 chars took 3.5 s on the DS host thread). Named negatives, written first and run red
 * before the fix (delegation_progress/rows/g_v5b.md has the before/after timings):
 *   v5b_attr_scan_linear            parseAttrs over 80 000 name chars, < 200 ms
 *   v5b_xlsx_long_attribute_fast    the 80 000-char attribute workbook is read or refused in < 200 ms
 *   v5b_xlsx_merge_tail_fast        `<mergeCell` many times without `>` after `</sheetData>`, < 200 ms
 *   v5b_date_format_brackets_fast   a number format of 50 000 `[`, < 200 ms
 *   v5b_import_time_budget          a read past its deadline is refused DATA_IMPORT_TOO_LARGE `time`, every format,
 *                                   and the check runs inside the read loop (a large CSV stops near its budget)
 * G4-6: the DATA_RAW_IN_MARKDOWN counter and the Markdown importer now share one table scanner, so the warning counts
 * the rows an import would load (fenced code, a fence line holding a pipe, a pipe inside inline code, CR line ends).
 *
 * Runs under bun (`bun test test/rel137-g-v5b`). Fixtures are built in memory.
 */
import { describe, expect, test } from "bun:test"
import { deflateSync, strToU8 } from "fflate"
import { IMPORT_CAPS, readTable, type ReadCaps } from "../../src/data-store/import-readers.ts"
import { isDateFormatCode, parseAttrs } from "../../src/data-store/import-xlsx.ts"
import { markdownTableRows } from "../../src/data-store/raw-table.ts"

// ---- a minimal ZIP writer (stored directory, deflated entries) ----

function le(n: number, w: 2 | 4): number[] {
  const out: number[] = []
  for (let i = 0; i < w; i++) out.push(Math.floor(n / 2 ** (8 * i)) & 0xff)
  return out
}

function zip(files: Record<string, string>): Uint8Array {
  const central: number[] = []
  const pieces: Uint8Array[] = []
  let offset = 0
  let count = 0
  for (const [n, body] of Object.entries(files)) {
    const raw = strToU8(body)
    const data = deflateSync(raw, { level: 6 })
    const name = strToU8(n)
    const local = [...le(0x04034b50, 4), ...le(20, 2), 0, 0, ...le(8, 2), 0, 0, 0, 0, 0, 0, 0, 0, ...le(data.length, 4), ...le(raw.length, 4), ...le(name.length, 2), 0, 0]
    pieces.push(new Uint8Array(local), name, data)
    central.push(...le(0x02014b50, 4), 20, 0, ...le(20, 2), 0, 0, ...le(8, 2), 0, 0, 0, 0, 0, 0, 0, 0, ...le(data.length, 4), ...le(raw.length, 4), ...le(name.length, 2), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, ...le(offset, 4), ...Array.from(name))
    offset += local.length + name.length + data.length
    count++
  }
  const eocd = [...le(0x06054b50, 4), 0, 0, 0, 0, ...le(count, 2), ...le(count, 2), ...le(central.length, 4), ...le(offset, 4), 0, 0]
  pieces.push(new Uint8Array(central), new Uint8Array(eocd))
  const out = new Uint8Array(pieces.reduce((s, x) => s + x.length, 0))
  let k = 0
  for (const x of pieces) {
    out.set(x, k)
    k += x.length
  }
  return out
}

const NS = `xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"`
const REL = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"

function workbook(sheet: string, styles?: string): Uint8Array {
  const files: Record<string, string> = {
    "xl/workbook.xml": `<?xml version="1.0"?><workbook ${NS}><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels": `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/worksheet" Target="worksheets/sheet1.xml"/>${styles ? `<Relationship Id="rId2" Type="${REL}/styles" Target="styles.xml"/>` : ""}</Relationships>`,
    "xl/worksheets/sheet1.xml": sheet,
  }
  if (styles) files["xl/styles.xml"] = styles
  return zip(files)
}

const sheetOf = (data: string, tail = "") => `<?xml version="1.0"?><worksheet ${NS}><sheetData>${data}</sheetData>${tail}</worksheet>`

/** Random a-z0-9 text: incompressible enough to stay far under the 100x ratio cap (as the M-1 probe). */
function noise(n: number, seed = 7): string {
  const abc = "abcdefghijklmnopqrstuvwxyz0123456789"
  let s = seed
  let out = ""
  for (let i = 0; i < n; i++) {
    s = (s * 1103515245 + 12345) & 0x7fffffff
    out += abc[s % abc.length]
  }
  return out
}

const XLSX = { format: "xlsx" as const, encoding: "utf-8" as const, headerRow: 1, tableIndex: 1, jsonPointer: "" }

function timed<T>(fn: () => T): { ms: number; value?: T; error?: { code?: string; details?: Record<string, unknown> } } {
  const t0 = performance.now()
  try {
    const value = fn()
    return { ms: performance.now() - t0, value }
  } catch (e) {
    return { ms: performance.now() - t0, error: e as never }
  }
}

// ---- M-1: linear attribute scan and tag cap ----

describe("M-1 hostile XLSX tags are read in linear time (R-G4)", () => {
  test("v5b_attr_scan_linear: parseAttrs over 80 000 name characters", () => {
    const r = timed(() => parseAttrs(" " + "a".repeat(80_000)))
    console.log(`v5b parseAttrs 80000: ${r.ms.toFixed(1)} ms`)
    expect(r.ms).toBeLessThan(200)
    expect(r.value?.size).toBe(0)
  }, 30_000)

  test("parseAttrs keeps what the regex read: both quotes, entities, garbage skipped, unclosed quote", () => {
    const a = parseAttrs(` r="A1"  t = 's' x:y="a&amp;b" junk 9z="no" s="3"`)
    expect([...a]).toEqual([
      ["r", "A1"],
      ["t", "s"],
      ["x:y", "a&b"],
      ["z", "no"],
      ["s", "3"],
    ])
    // an unclosed value does not swallow the attributes after it (as the regex: retried from the next character)
    expect([...parseAttrs(` a="open b='1'`)]).toEqual([["b", "1"]])
    expect([...parseAttrs(` a= b="2"`)]).toEqual([["b", "2"]])
    expect(parseAttrs("").size).toBe(0)
  })

  test("v5b_xlsx_long_attribute_fast: the 80 000-char attribute workbook is read or refused in < 200 ms", () => {
    const sheet = sheetOf(`<row r="1"><c r="A1" t="inlineStr" x${noise(80_000)}><is><t>h</t></is></c></row>`)
    const bytes = workbook(sheet)
    const r = timed(() => readTable(bytes, XLSX))
    console.log(`v5b xlsx attr 80000 (file ${bytes.length} B): ${r.ms.toFixed(1)} ms, ${r.error ? `${r.error.code} ${String(r.error.details?.limit)}` : "read"}`)
    expect(r.ms).toBeLessThan(200)
    expect(r.error?.code).toBe("DATA_IMPORT_TOO_LARGE")
    expect(r.error?.details?.limit).toBe("xlsx-tag")
  }, 60_000)

  test("a long but ordinary tag under the cap still reads (20 000-char attribute value)", () => {
    const sheet = sheetOf(`<row r="1"><c r="A1" t="inlineStr" note="${noise(20_000)}"><is><t>head</t></is></c></row><row r="2"><c r="A2"><v>1</v></c></row>`)
    const r = timed(() => readTable(workbook(sheet), XLSX))
    expect(r.error).toBeUndefined()
    expect(r.value?.header).toEqual(["head"])
    expect(r.value?.rows.map((x) => x.cells)).toEqual([["1"]])
    expect(r.ms).toBeLessThan(200)
  })

  test("v5b_xlsx_merge_tail_fast: `<mergeCell` without `>` many times after `</sheetData>`", () => {
    let tail = ""
    for (let i = 0; i < 12_000; i++) tail += `<mergeCell ${noise(8, i + 1)} `
    // no `>` anywhere after the tail: the old lazy `[^>]*?` scanned to the end of the part from every `<mergeCell`
    const bytes = workbook(`<?xml version="1.0"?><worksheet ${NS}><sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>h</t></is></c></row></sheetData>${tail}`)
    const r = timed(() => readTable(bytes, XLSX))
    console.log(`v5b xlsx merge tail ${tail.length} chars: ${r.ms.toFixed(1)} ms, ${r.error ? `${r.error.code} ${String(r.error.details?.limit ?? r.error.details?.reason)}` : "read"}`)
    expect(r.ms).toBeLessThan(200)
    expect(r.error?.code).toBeDefined()
  }, 120_000)

  test("merged ranges after sheetData still read (prefixed and plain), comments ignored", () => {
    // a commented-out merge B2:C2 would blank the Qty label (the old regex read merges inside comments too)
    const tail = `<mergeCells count="2"><mergeCell ref="B1:C1"/><!-- <mergeCell ref="B2:C2"/> --><x:mergeCell ref="A2:A3" /></mergeCells>`
    const is = (r: string, t: string) => `<c r="${r}" t="inlineStr"><is><t>${t}</t></is></c>`
    const data = `<row r="1">${is("B1", "Group")}</row><row r="2">${is("A2", "No")}${is("B2", "Item")}${is("C2", "Qty")}</row><row r="4"><c r="A4"><v>1</v></c>${is("B4", "x")}<c r="C4"><v>2</v></c></row>`
    const t = readTable(workbook(sheetOf(data, tail)), { ...XLSX, headerRow: 2 })
    expect(t.header).toEqual(["No", "Group / Item", "Group / Qty"])
    expect(t.rows.map((x) => x.cells)).toEqual([["1", "x", "2"]])
  })

  test("v5b_date_format_brackets_fast: a number format of 50 000 `[`", () => {
    const r = timed(() => isDateFormatCode("[".repeat(50_000) + "0"))
    console.log(`v5b isDateFormatCode 50000 '[': ${r.ms.toFixed(1)} ms`)
    expect(r.ms).toBeLessThan(200)
    expect(r.value).toBe(false)
    // unchanged meaning
    expect(["[h]:mm", "[$-421]dd mmmm yyyy", "[Red]#,##0", "0 [unclosed h"].map(isDateFormatCode)).toEqual([true, true, false, true])
  }, 120_000)
})

// ---- M-1: the import time budget ----

describe("M-1 import time budget (R-G4 'time budget')", () => {
  const past = (): ReadCaps => ({ ...IMPORT_CAPS, deadline: performance.now() - 1 })
  const opts = (format: "csv" | "md" | "json") => ({ format, encoding: "utf-8" as const, headerRow: 1, tableIndex: 1, jsonPointer: "" })

  test("v5b_import_time_budget: a read past its deadline is refused DATA_IMPORT_TOO_LARGE time, every format", () => {
    const cases: [string, Uint8Array, Parameters<typeof readTable>[1]][] = [
      ["csv", strToU8("a,b\n1,2\n"), opts("csv")],
      ["md", strToU8("| a | b |\n|---|---|\n| 1 | 2 |\n"), opts("md")],
      ["json", strToU8(`[{"a":1}]`), opts("json")],
      ["xlsx", workbook(sheetOf(`<row r="1"><c r="A1" t="inlineStr"><is><t>a</t></is></c></row>`)), XLSX],
    ]
    for (const [name, bytes, o] of cases) {
      const r = timed(() => readTable(bytes, o, past()))
      expect({ name, code: r.error?.code, limit: r.error?.details?.limit }).toEqual({ name, code: "DATA_IMPORT_TOO_LARGE", limit: "time" })
    }
    // the same files read under the default budget
    for (const [name, bytes, o] of cases) expect({ name, error: timed(() => readTable(bytes, o)).error }).toEqual({ name, error: undefined })
  })

  test("the budget is checked inside the read loop: a large CSV stops near its budget", () => {
    let csv = "id,name,city,value\n"
    for (let i = 0; i < 150_000; i++) csv += `${i},vendor ${i},Jakarta,${i * 3}\n`
    const bytes = strToU8(csv)
    const full = timed(() => readTable(bytes, opts("csv")))
    expect(full.error).toBeUndefined()
    const budget = Math.max(5, Math.floor(full.ms / 10))
    const r = timed(() => readTable(bytes, opts("csv"), { ...IMPORT_CAPS, timeBudgetMs: budget }))
    console.log(`v5b csv 150000 rows: full ${full.ms.toFixed(1)} ms; budget ${budget} ms -> ${r.ms.toFixed(1)} ms ${r.error?.code} ${String(r.error?.details?.limit)}`)
    expect(r.error?.code).toBe("DATA_IMPORT_TOO_LARGE")
    expect(r.error?.details).toMatchObject({ limit: "time", max: budget })
    expect(r.ms).toBeLessThan(full.ms)
  }, 60_000)
})

// ---- G4-6: one Markdown table scanner ----

/** Body rows an import would load, summed over every table of the text. */
function importedRows(text: string): number {
  let sum = 0
  for (let k = 1; ; k++) {
    try {
      sum += readTable(strToU8(text), { format: "md", encoding: "utf-8", headerRow: 1, tableIndex: k, jsonPointer: "" }).rows.length
    } catch (e) {
      if ((e as { details?: { reason?: string } }).details?.reason === "table-not-found") return sum
      throw e
    }
  }
}

describe("G4-6 the DATA_RAW_IN_MARKDOWN counter counts what an import loads", () => {
  const table = (n: number) => ["| a | b |", "|---|---|", ...Array.from({ length: n }, (_, i) => `| ${i} | x |`)].join("\n")
  const cases: [string, string, number][] = [
    ["fenced-code table then a real table", "```md\n" + table(30) + "\n```\n\n" + table(3), 3],
    ["tilde fence, longer closer", "~~~\n" + table(5) + "\n~~~~\n" + table(2), 2],
    ["a fence line holding a pipe ends the table", table(2) + "\n``` a|b\n| x | y |\n```\n", 2],
    ["pipe inside inline code splits the cell as GFM does", "| a | b |\n|---|---|\n| `x\\|y` | 1 |\n| 2 | 3 |", 2],
    ["CR line ends", table(4).replace(/\n/g, "\r"), 4],
    ["CRLF line ends", table(3).replace(/\n/g, "\r\n"), 3],
    ["one-column table", "| a |\n| --- |\n| x |\n| y |", 2],
    ["prose with pipes is no table", "choose a | b, then c | d\nmore prose | here", 0],
  ]
  for (const [name, text, rows] of cases) {
    test(name, () => {
      expect({ counter: markdownTableRows(text), imported: importedRows(text) }).toEqual({ counter: rows, imported: rows })
    })
  }
})
