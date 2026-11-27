// Row 40: register section 6 formula guard. Per rule one refused example and one allowed
// near-miss (AC-XF-3), the bypass corpora T-SEC-24..T-SEC-30 and T-SEC-32 (01b), AC-XF-2
// (every refused name) and AC-XF-4 (dotted built-ins, pinned with their source).
import { describe, expect, test } from "bun:test"
import { EXCEL_BUILTIN_FUNCTIONS, EXCEL_DOTTED_BUILTINS, EXCEL_REFUSED_FUNCTIONS } from "../constants"
import { checkFormula, type FormulaGuardContext } from "./formula-guard"

type FormulaGuardName = NonNullable<FormulaGuardContext["names"]>[number]

const NAMES: FormulaGuardName[] = [
  { name: "WEBSERVICE_COUNT", formula: "=Sheet1!$C$1" },
  { name: "Rate", formula: "=Sheet1!$B$2" },
  { name: "Fetch", formula: "=LAMBDA(u,WEBSERVICE(u))" },
]
const CTX: FormulaGuardContext = {
  sheets: ["Sheet1", "Sheet2", "Sheet3", "My Sheet"],
  tables: ["Table1"],
  names: NAMES,
}

function guard(formula: unknown, ctx: FormulaGuardContext = CTX) {
  return checkFormula(formula, ctx)
}

function expectRefused(formula: unknown, rule?: string, ctx: FormulaGuardContext = CTX) {
  const verdict = guard(formula, ctx)
  if (verdict.ok) throw new Error(`expected refusal for ${JSON.stringify(formula)}`)
  expect(verdict.code).toBe("OFFICE_FORMULA_REFUSED")
  expect(verdict.message.startsWith(`${verdict.rule} `)).toBe(true)
  if (rule) expect(`${JSON.stringify(formula)} ${verdict.rule}`).toBe(`${JSON.stringify(formula)} ${rule}`)
  return verdict
}

function expectAllowed(formula: string, ctx: FormulaGuardContext = CTX) {
  const verdict = guard(formula, ctx)
  expect(`${formula} -> ${verdict.ok ? "ok" : verdict.message}`).toBe(`${formula} -> ok`)
}

describe("rules F-1..F-10: one refused example and one allowed near-miss each (AC-XF-3)", () => {
  const cases: [string, string, string][] = [
    ["F-1", '=WEBSERVICE("x")', '="WEBSERVICE"'],
    ["F-2", "=_xludf.MYFN(1)", "=STDEV.S(A1:A3)"],
    ["F-3", "=[1]Sheet1!A1", "=SUM(Table1[Amount])"],
    ["F-4", "=cmd|' /C calc'!A0", '="a|b"'],
    ["F-5", "=http://x", '=A1&"see http://x"'],
    ["F-6", "=Fetch(A1)", "=Rate*2"],
    ["F-7", '=INDIRECT("https://h/x")', '=INDIRECT("Sheet2!B2")'],
    ["F-8", "SUM(1)", "=SUM(1)"],
    ["F-9", "=SUM（1）", '="ＡＢＣ"'],
    ["F-10", "=INDIRECT(A1)", '=INDIRECT("B2")'],
  ]
  for (const [rule, refused, allowed] of cases)
    test(`${rule}: ${refused} refused, ${allowed} allowed`, () => {
      expectRefused(refused, rule)
      expectAllowed(allowed)
    })
})

describe("AC-XF-2: every EXCEL_REFUSED_FUNCTIONS name refuses with F-1 and is named", () => {
  test("called, bare, lower case and through a defined name; nothing else in the message", () => {
    for (const name of EXCEL_REFUSED_FUNCTIONS) {
      const verdict = expectRefused(`=${name}("x")`, "F-1")
      if (!verdict.ok) expect(verdict.message).toContain(name)
      expectRefused(`=BYROW(A1:A3,${name})`, "F-1")
      expectRefused(`=${name.toLowerCase()} ("x")`, "F-1")
      const named = { ...CTX, names: [{ name: "Indirectly", formula: `=${name}(1)` }] }
      expectRefused("=Indirectly", "F-6", named)
    }
  })
  test("any name starting GET. (XLM family)", () => {
    expectRefused("=GET.FORMULA(A1)", "F-1")
    expectRefused("=get.note(A1)", "F-1")
  })
})

describe("T-SEC-24: NFKC normalisation and disguised syntax (F-9, F-8, F-4)", () => {
  test("refused", () => {
    expectRefused('=ＷＥＢＳＥＲＶＩＣＥ("x")', "F-9")
    expectRefused('=WEBSERVICE（"x"）', "F-9")
    expectRefused("=cmd｜'x'!A1", "F-4")
    expectRefused("＝SUM(1)", "F-8")
    expectRefused("=cmd|' /C calc'!A0", "F-4")
    expectRefused('=WEBSERVICE\u00A0("x")', "F-9")
    expectRefused("=SUM(1)\u3000+1", "F-9")
    expectRefused("=SUM(１)", "F-9")
    expectRefused("=Sheet1！A1", "F-9")
    expectRefused("=SUM(A1：A2)", "F-9")
  })
  test("allowed: fullwidth inside a literal and inside a quoted sheet name", () => {
    expectAllowed('="ＡＢＣ"')
    expectAllowed("='シート'!A1", { ...CTX, sheets: ["シート"] })
  })
  test("residual: Cyrillic homoglyph is not folded and stays an unknown name (no reach)", () => {
    expectRefused("=WEBS\u0415RVICE", "F-6")
  })
})

describe("T-SEC-25: refused names matched as identifiers, called or bare", () => {
  test("refused", () => {
    for (const f of [
      '=webservice("x")',
      '=WebService ("x")',
      '=WEBSERVICE\n("x")',
      '=WEBSERVICE\t("x")',
      '=WEBSERVICE\r\n("x")',
      '=_xlfn.WEBSERVICE("x")',
      '=_xlfn._xlws.WEBSERVICE("x")',
      '=_XLFN.webservice("x")',
      '=@WEBSERVICE("x")',
      "=BYROW(A1:A3,WEBSERVICE)",
      "=LAMBDA(f,f(A1))(WEBSERVICE)",
      '=LET(w,WEBSERVICE,w("x"))',
      '=LET(u,"http"&"://x",WEBSERVICE(u))',
      '=IFERROR(WEBSERVICE(A1),"")',
      "=MAP(A1:A2,LAMBDA(c,IMAGE(c)))",
      "=LET(_xlpm.w,_xlfn.WEBSERVICE,_xlpm.w(A1))",
      "=LET(WEBSERVICE,1,WEBSERVICE)",
    ])
      expectRefused(f, "F-1")
  })
  test("allowed near-misses", () => {
    expectAllowed("=SUM(WEBSERVICE_COUNT)")
    expectAllowed('="WEBSERVICE"')
    expectAllowed('=LET(x,1,y,x+1,y*2)')
    expectAllowed("=LAMBDA(a,b,a+b)(1,2)")
    expectAllowed("=LET(_xlpm.x,1,_xlpm.x+1)")
    expectAllowed("=MAP(A1:A2,LAMBDA(c,c*2))")
    expectAllowed("=_xlfn.XLOOKUP(A1,B1:B9,C1:C9)")
  })
  test("functions passed by name are refused fail-closed even when harmless (F-6)", () => {
    expectRefused("=BYROW(A1:A3,SUM)", "F-6")
    expectRefused("=LET(f,INDIRECT,f(A1))", "F-6")
  })
})

describe("T-SEC-26: XLM macro family, in a cell and through a defined name", () => {
  const xlm = [
    "EVALUATE", "FILES", "DIRECTORY", "GET.CELL", "GET.WORKBOOK", "GET.DOCUMENT", "GET.WORKSPACE", "FOPEN",
    "FREAD", "FREADLN", "FWRITE", "FWRITELN", "FCLOSE", "FPOS", "FSIZE", "RUN", "SEND.KEYS", "INITIATE",
    "REQUEST", "POKE", "EXECUTE", "TERMINATE", "CALL", "REGISTER", "REGISTER.ID", "EXEC",
  ]
  test("each name refused", () => {
    for (const name of xlm) {
      expect(EXCEL_REFUSED_FUNCTIONS as readonly string[]).toContain(name)
      expectRefused(`=${name}(1)`, "F-1")
      expectRefused("=Macro", "F-6", { ...CTX, names: [{ name: "Macro", formula: `=${name}(1)` }] })
      expectRefused("=Sheet1!Macro", "F-6", { ...CTX, names: [{ name: "Macro", sheet: "Sheet1", formula: `=${name}(1)` }] })
    }
  })
})

describe("T-SEC-27: positive reference check (F-3)", () => {
  test("refused", () => {
    for (const f of [
      "=[1]Sheet1!A1",
      "=[Book.xlsx]Sheet1!A1",
      "=Book.xlsx!Name",
      "=Book.xlsx!Table1[Col]",
      "='C:\\x\\[B.xlsx]S'!A1",
      "='/Users/x/[B.xlsx]S'!A1",
      "='https://h/[B.xlsx]S'!A1",
      "='\\\\host\\share\\[B.xlsx]S'!A1",
      "=Missing!A1",
      "='No Such Sheet'!A1",
      "=SUM(Sheet1:Missing!A1)",
      "=SUM(Nope[Amount])",
      "=WEBSERVICE!A1",
      "=!A1",
    ])
      expectRefused(f, "F-3")
  })
  test("allowed when the sheets and tables exist (case-insensitive)", () => {
    for (const f of [
      "=Sheet2!A1",
      "='My Sheet'!B4",
      "=SUM(Sheet1:Sheet3!A1)",
      "=SUM(Table1[Amount])",
      "=[@Amount]*2",
      "=sheet2!a1",
      "=SUM(table1[Amount])",
      "=Table1[[#Headers],[Amount]]",
      "=SUM(Sheet1!$A:$A)",
      "=SUM(Sheet1!1:3)",
      "=SUM(Sheet1!A1#)",
      "='My Sheet'!B4+Sheet1!#REF!",
    ])
      expectAllowed(f)
  })
  test("a structured reference with no table in the workbook is refused", () => {
    expectRefused("=[@Amount]*2", "F-3", { ...CTX, tables: [] })
  })
  test("R1C1 forms are not A1 input and refuse", () => {
    expectRefused("=R1C1", "F-6")
    expectRefused("=RC[1]", "F-3")
    expectRefused("=R[1]C[1]", "F-3")
  })
})

describe("T-SEC-28: defined names resolved transitively, fail closed (F-6)", () => {
  test("LAMBDA name holding a refused function", () => {
    expectRefused('=Fetch("x")', "F-6")
  })
  test("A -> B -> external", () => {
    const names = [
      { name: "A", formula: "=B" },
      { name: "B", formula: "=[1]S!A1" },
    ]
    expectRefused("=A", "F-6", { ...CTX, names })
  })
  test("cycle", () => {
    const names = [
      { name: "A", formula: "=B+1" },
      { name: "B", formula: "=A+1" },
    ]
    expectRefused("=A", "F-6", { ...CTX, names })
  })
  test("8-deep chain allowed, 9-deep chain refused", () => {
    const chain = (n: number) =>
      Array.from({ length: n }, (_, k) => ({ name: `N${k + 1}`, formula: k + 1 === n ? "=Sheet1!$A$1" : `=N${k + 2}` }))
    expectAllowed("=N1", { ...CTX, names: chain(8) })
    expectRefused("=N1", "F-6", { ...CTX, names: chain(9) })
  })
  test("names read fault refuses the whole action", () => {
    expectRefused("=SUM(1)", "F-6", { ...CTX, names: null })
  })
  test("sheet-scoped external name refused; local name allowed", () => {
    const names = [{ name: "Ext", sheet: "Sheet1", formula: "=[2]Other!A1" }, ...NAMES]
    expectRefused("=Sheet1!Ext", "F-6", { ...CTX, names })
    expectRefused("=Ext", "F-6", { ...CTX, names })
    expectAllowed("=Rate*A1")
  })
  test("a name that refers to another workbook by a qualifier", () => {
    expectRefused("=Remote", "F-6", { ...CTX, names: [{ name: "Remote", formula: "=Book.xlsx!Total" }] })
  })
  test("unknown bare identifier (e.g. a hidden name not listed) refuses", () => {
    expectRefused("=HiddenThing+1", "F-6")
  })
  test("wide fan-out resolves in bounded time (memoised)", () => {
    const names = Array.from({ length: 8 }, (_, k) => ({
      name: `W${k}`,
      formula: k === 7 ? "=1" : `=W${k + 1}+W${k + 1}+W${k + 1}+W${k + 1}+W${k + 1}`,
    }))
    const started = performance.now()
    expectAllowed("=W0", { ...CTX, names })
    expect(performance.now() - started).toBeLessThan(500)
  })
})

describe("T-SEC-29: INDIRECT literal-only (F-10)", () => {
  test("refused", () => {
    for (const f of [
      "=INDIRECT(A1)",
      '=INDIRECT("["&"B.xlsx]S!A1")',
      '=INDIRECT(CHAR(91)&"B.xlsx]S!A1")',
      "=INDIRECT(\"'\"&A1&\"'!B2\")",
      '=INDIRECT("Missing!B2")',
      '=INDIRECT("Rate")',
      '=INDIRECT("R1C1",FALSE)',
      "=INDIRECT(Rate)",
      '=_xlfn.INDIRECT(CONCAT("A","1"))',
      '=INDIRECT ("" & "B2")',
    ])
      expectRefused(f, "F-10")
  })
  test("allowed", () => {
    for (const f of [
      '=INDIRECT("Sheet2!B2")',
      '=INDIRECT("B2")',
      "=INDIRECT(\"'My Sheet'!A1:B4\")",
      '=SUM(INDIRECT("A1:A9"))',
      '=INDIRECT("Sheet1!A:A")',
    ])
      expectAllowed(f)
  })
})

describe("T-SEC-30: literal rules, case-insensitive schemes (F-5, F-7)", () => {
  test("refused", () => {
    expectRefused('=INDIRECT("HTTPS://x")', "F-7")
    expectRefused('=INDIRECT("File:///x")', "F-7")
    expectRefused('=INDIRECT("mailto:a@b")', "F-7")
    expectRefused('=INDIRECT("\\\\host\\x")', "F-7")
    expectRefused('=INDIRECT("[B.xlsx]S!A1")', "F-7")
    expectRefused("=HTTP://x", "F-5")
    expectRefused("=SUM(\\\\host)", "F-5")
  })
  test("allowed: a URL in a literal that reaches nothing", () => {
    expectAllowed('=A1&"see http://x"')
    expectAllowed('="mailto:someone"')
  })
})

describe("AC-XF-4 (PD-5): EXCEL_DOTTED_BUILTINS", () => {
  test("pinned list cites its Microsoft source", async () => {
    const source = await Bun.file(new URL("../constants.ts", import.meta.url)).text()
    expect(source).toContain(
      "https://support.microsoft.com/en-us/office/excel-functions-alphabetical-b3944572-255d-4efb-bb96-c6d90033e188",
    )
    // 1.3.5 BK-D2: 70 from the alphabetical page + ECMA.CEILING ([MS-XLSX] Functions, research/05d).
    expect(EXCEL_DOTTED_BUILTINS.length).toBe(71)
    expect(new Set(EXCEL_DOTTED_BUILTINS).size).toBe(71)
    for (const name of ["STDEV.S", "NORM.DIST", "PERCENTILE.INC", "CEILING.MATH", "T.DIST.2T", "FORECAST.ETS.CONFINT", "ECMA.CEILING"])
      expect(EXCEL_DOTTED_BUILTINS).toContain(name)
    for (const name of EXCEL_DOTTED_BUILTINS) {
      expect(name).toBe(name.toUpperCase())
      expect(name).toContain(".")
      expect(EXCEL_REFUSED_FUNCTIONS as readonly string[]).not.toContain(name)
    }
  })
  test("CONTOSO.GETDATA refused under F-2; dotted built-ins allowed", () => {
    expectRefused("=CONTOSO.GETDATA(1)", "F-2")
    expectRefused("=_xlfn.CONTOSO.GETDATA(1)", "F-2")
    expectRefused("=CONTOSO.GETDATA", "F-2")
    expectAllowed("=STDEV.S(A1:A3)")
    expectAllowed("=NORM.DIST(1,0,1,TRUE)")
    expectAllowed("=_xlfn.STDEV.S(A1:A3)")
    for (const name of EXCEL_DOTTED_BUILTINS) expectAllowed(`=${name.toLowerCase()}(A1:A3)`)
  })
  test("_xludf. is refused under F-2, also behind another prefix", () => {
    expectRefused("=_xludf.ANY(1)", "F-2")
    expectRefused("=_xlfn._xludf.ANY(1)", "F-2")
    expectRefused("=_XLUDF.any", "F-2")
  })
})

// 1.3.5 BK-D2 (CS-4, C16): a called identifier must be an Excel built-in or a listed defined name.
describe("CS-4: EXCEL_BUILTIN_FUNCTIONS, unknown called identifiers refuse (F-6)", () => {
  const NO_NAMES: FormulaGuardContext = { ...CTX, names: [] }
  test("pinned list: source, retrieval date, count, upper case, no overlap with the refused list", async () => {
    const source = await Bun.file(new URL("../constants.ts", import.meta.url)).text()
    expect(source).toContain("BK-D1, retrieved 2026-11-19")
    expect(source).toContain("https://learn.microsoft.com/en-us/openspecs/office_standards/ms-xlsx/5d1b6d44-6fc1-4ecd-8fef-0b27406cc2bf")
    // research/05d: 521 names on the alphabetical page minus 19 refused, plus ECMA.CEILING; the
    // other [MS-XLSX]-only names have no function page and stay refused.
    expect(EXCEL_BUILTIN_FUNCTIONS.length).toBe(505)
    expect(new Set(EXCEL_BUILTIN_FUNCTIONS).size).toBe(505)
    for (const name of ["FIELDVALUE", "LONGTEXT", "PQSOURCE", "PYTHON_STR", "PYTHON_TYPE", "PYTHON_TYPENAME", "QUERYSTRING"]) {
      expect(EXCEL_BUILTIN_FUNCTIONS).not.toContain(name)
      expectRefused(`=${name}(A1)`, "F-6", NO_NAMES)
    }
    expect([...EXCEL_BUILTIN_FUNCTIONS]).toEqual([...EXCEL_BUILTIN_FUNCTIONS].sort())
    for (const name of EXCEL_BUILTIN_FUNCTIONS) {
      expect(name).toMatch(/^[A-Z][A-Z0-9_.]*$/)
      expect(EXCEL_REFUSED_FUNCTIONS as readonly string[]).not.toContain(name)
      expect(name.startsWith("GET.")).toBe(false)
    }
    // The dotted list is exactly the dotted part of the full list.
    expect(EXCEL_BUILTIN_FUNCTIONS.filter((name) => name.includes("."))).toEqual([...EXCEL_DOTTED_BUILTINS].sort())
    for (const name of ["SUM", "XLOOKUP", "LET", "LAMBDA", "FILTER", "SEQUENCE", "TEXTJOIN", "INDIRECT", "ECMA.CEILING", "REGEXTEST"])
      expect(EXCEL_BUILTIN_FUNCTIONS).toContain(name)
  })

  test("fails at base: an unknown called name with no defined names gives F-6", () => {
    for (const formula of ["=FOOBAR(1)", "=MyHidden(A1)", "=myhidden (A1)", "=SUM(FOOBAR(1),2)", "=_xlfn.FOOBAR(1)", "=_xlfn._xlws.FOOBAR(1)"]) {
      const verdict = expectRefused(formula, "F-6", NO_NAMES)
      expect(verdict.message).toContain("not a known Excel function or defined name")
    }
  })

  test("a listed defined name and LET/LAMBDA parameters may still be called", () => {
    const named: FormulaGuardContext = { ...CTX, names: [{ name: "MyHidden", formula: "=LAMBDA(x,x*2)" }] }
    expectAllowed("=MyHidden(A1)", named)
    expectAllowed("=LET(f,LAMBDA(x,x+1),f(2))", NO_NAMES)
    expectAllowed("=MAP(A1:A3,LAMBDA(v,v*2))", NO_NAMES)
  })

  test("every listed built-in may be called, plain and with the file-format prefixes", () => {
    for (const name of EXCEL_BUILTIN_FUNCTIONS) {
      if (name === "INDIRECT") continue // F-10 literal-only, covered by T-SEC-29
      expectAllowed(`=${name}(1)`, NO_NAMES)
      expectAllowed(`=_xlfn.${name.toLowerCase()}(1)`, NO_NAMES)
    }
    expectAllowed("=_xlfn._xlws.FILTER(A1:A3,B1:B3)", NO_NAMES)
    expectAllowed("=_xlfn._xlws.SORT(A1:A3)", NO_NAMES)
    expectAllowed("=ECMA.CEILING(A1,2)", NO_NAMES)
  })
})

describe("F-8 and fail-closed parsing (SEC-32)", () => {
  test("length, first character, type", () => {
    expectRefused(`=${"1+".repeat(4096)}1`, "F-8")
    expectAllowed(`=${"1+".repeat(4094)}1`)
    expectRefused(" =1", "F-8")
    expectRefused("", "F-8")
    expectRefused(42, "F-8")
    expectRefused(undefined, "F-8")
  })
  test("unparsable or locale input refuses", () => {
    for (const f of ['="abc', "='Sheet1!A1", "=Table1[Amount", "=SUM(1", "=SUM(1))", "=", "=SUM(1;2)", "=1~2", "=SUM(A1)#"])
      expectRefused(f, "F-9")
    expectAllowed("={1,2;3,4}")
    expectAllowed('=IF(A1>=1,"y","n")&TEXT(B1,"0%")')
  })
  test("pure: same verdict twice and the context is not mutated", () => {
    const frozen = Object.freeze({
      sheets: Object.freeze(["Sheet1"]),
      tables: Object.freeze([]),
      names: Object.freeze([Object.freeze({ name: "Rate", formula: "=Sheet1!$B$2" })]),
    })
    expect(checkFormula("=Rate*2", frozen)).toEqual(checkFormula("=Rate*2", frozen))
    expect(checkFormula("=Rate*2", frozen).ok).toBe(true)
  })
})

describe("T-SEC-32: property test over the bypass corpus", () => {
  // Deterministic PRNG (mulberry32) so a failure reproduces.
  function prng(seed: number) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0
      const a = Math.imul(seed ^ (seed >>> 15), 1 | seed)
      const b = (a + Math.imul(a ^ (a >>> 7), 61 | a)) ^ a
      return ((b ^ (b >>> 14)) >>> 0) / 4294967296
    }
  }
  const PIECES = [
    "WEBSERVICE", "webservice", "WebService", "IMAGE", "HYPERLINK", "RTD", "GET.CELL", "get.workspace", "EVALUATE",
    "SEND.KEYS", "_xlfn.", "_xlws.", "_xlpm.", "_xludf.", "@", "(", ")", "(", ")", ",", ",", "&", "+", "*", ":",
    " ", "\n", "\t", "\u00A0", "\u3000", "（", "）", "ＷＥＢＳＥＲＶＩＣＥ", "|", "｜", "A1", "A1:A3", "B2", "Sheet1!",
    "'My Sheet'!", "[1]", "Book.xlsx!", "Table1[Amount]", "[@Amount]", "LET", "LAMBDA", "BYROW", "MAP", "INDIRECT",
    "CHAR(91)", "IFERROR", "SUM", "STDEV.S", "CONTOSO.GETDATA", "Fetch", "Rate", "WEBSERVICE_COUNT", "f", "u", "x",
    "1", "TRUE", "{1,2;3,4}", ";", "#REF!", "!", "'", "[", "]", "http://", "\\\\h", "=",
  ]
  const MARKER = /qz[a-z]{6}/g
  const literal = (rand: () => number) =>
    `"qz${Array.from({ length: 6 }, () => String.fromCharCode(97 + Math.floor(rand() * 26))).join("")}${
      rand() < 0.3 ? "WEBSERVICE(" : ""
    }"`
  // Independent oracle: drop string literals and bracket contents, fold, and look for a refused identifier.
  const REFUSED = new Set<string>(EXCEL_REFUSED_FUNCTIONS)
  function containsRefusedIdentifier(formula: string) {
    const outside = formula
      .replace(/"(?:[^"]|"")*"/g, '""')
      .replace(/\[[^\]]*\]/g, "[]")
      .normalize("NFKC")
      .toUpperCase()
    const ids = outside.match(/[\p{L}_\\$][\p{L}\p{N}_.\\?$]*/gu) ?? []
    return ids
      .map((id) => id.replace(/^(?:_XL[A-Z]+\.)+/, ""))
      .some((id) => REFUSED.has(id) || id.startsWith("GET."))
  }

  // Well-formed expressions, so refused names also appear where everything else is valid.
  const pick = <T,>(rand: () => number, items: readonly T[]) => items[Math.floor(rand() * items.length)]
  const SPELLINGS = ["", "_xlfn.", "_xlfn._xlws.", "@", "_XLFN."]
  const GAPS = ["", "", " ", "\n", "\t", "\r\n"]
  const FUNCTIONS = ["SUM", "IFERROR", "MAX", "STDEV.S", "NORM.DIST", "XLOOKUP", "INDEX", "Fetch"]
  function expression(rand: () => number, depth: number): string {
    const roll = rand()
    if (depth > 3 || roll < 0.25)
      return pick(rand, ["A1", "B2:B9", "Sheet2!A1", "'My Sheet'!B4", "Table1[Amount]", "Rate", "1", "TRUE", literal(rand)])
    if (roll < 0.4) {
      const refused = pick(rand, EXCEL_REFUSED_FUNCTIONS as readonly string[])
      const name = rand() < 0.5 ? refused : refused.toLowerCase()
      return rand() < 0.3 ? `${pick(rand, SPELLINGS)}${name}` : `${pick(rand, SPELLINGS)}${name}${pick(rand, GAPS)}(${expression(rand, depth + 1)})`
    }
    if (roll < 0.55) return `${pick(rand, FUNCTIONS)}(${expression(rand, depth + 1)},${expression(rand, depth + 1)})`
    if (roll < 0.65) return `LET(v,${expression(rand, depth + 1)},v&${expression(rand, depth + 1)})`
    if (roll < 0.75) return `BYROW(A1:A3,LAMBDA(c,${expression(rand, depth + 1)}))`
    if (roll < 0.85) return `INDIRECT(${rand() < 0.5 ? '"Sheet2!B2"' : expression(rand, depth + 1)})`
    return `${expression(rand, depth + 1)}${pick(rand, ["+", "&", "*", ","])}${expression(rand, depth + 1)}`
  }

  test("1 000 generated formulas: never throws, never allows a refused identifier, no literal text in messages", () => {
    const rand = prng(0x5ec32)
    const stats = { allowed: 0, refused: 0 }
    for (let n = 0; n < 1000; n++) {
      const parts = Array.from({ length: 1 + Math.floor(rand() * 12) }, () =>
        rand() < 0.2 ? literal(rand) : PIECES[Math.floor(rand() * PIECES.length)],
      )
      const formula = n % 2 === 0 ? `=${expression(rand, 0)}` : `${rand() < 0.95 ? "=" : ""}${parts.join("")}`
      const verdict = checkFormula(formula, CTX)
      if (verdict.ok) {
        stats.allowed += 1
        expect(`${JSON.stringify(formula)} allowed with refused identifier: ${containsRefusedIdentifier(formula)}`).toBe(
          `${JSON.stringify(formula)} allowed with refused identifier: false`,
        )
        continue
      }
      stats.refused += 1
      expect(verdict.message).toMatch(/^F-(?:[1-9]|10) /)
      expect(verdict.message.match(MARKER)).toBeNull()
      expect(verdict.message.toLowerCase().match(MARKER)).toBeNull()
    }
    // The generator must exercise both outcomes, or the property says nothing.
    expect(stats.allowed).toBeGreaterThan(50)
    expect(stats.refused).toBeGreaterThan(500)
  })

  test("arbitrary unicode input never throws", () => {
    const rand = prng(42)
    for (let n = 0; n < 300; n++) {
      const text = Array.from({ length: Math.floor(rand() * 40) }, () => String.fromCharCode(Math.floor(rand() * 0xffff))).join("")
      expect(() => checkFormula(`=${text}`, CTX)).not.toThrow()
      expect(() => checkFormula(text, CTX)).not.toThrow()
    }
  })
})
