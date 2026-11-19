// 1.3.5 register section 6: the Excel formula guard for office_excel_set_formula (rules F-1..F-10).
// Pure: a function of (formula, sheet list, table list, defined names), no Office.js (SEC-32).
// Input is the en-US A1 `formulas` string, never `formulasLocal` or R1C1. Fail closed: a parse
// error, an unknown token, a names-read failure or an exception refuses. A refusal names the rule
// id and the offending function or reference, never the content of a string literal.
import {
  EXCEL_BUILTIN_FUNCTIONS,
  EXCEL_DOTTED_BUILTINS,
  EXCEL_EXTERNAL_REF_PATTERN,
  EXCEL_FORMULA_MAX_CHARS,
  EXCEL_NAME_RESOLVE_MAX_DEPTH,
  EXCEL_REFUSED_FUNCTIONS,
  EXCEL_UDF_PREFIX,
  EXCEL_URL_PATTERN,
} from "../constants"

type FormulaGuardRule = "F-1" | "F-2" | "F-3" | "F-4" | "F-5" | "F-6" | "F-7" | "F-8" | "F-9" | "F-10"

/** A defined name read in the same Excel.run: `sheet` is the scope sheet, absent for workbook scope. */
type FormulaGuardName = { name: string; formula: string; sheet?: string }

/** `names: null` means the names collection could not be read; the guard then refuses (F-6). */
export type FormulaGuardContext = {
  sheets: readonly string[]
  tables: readonly string[]
  names: readonly FormulaGuardName[] | null
}

type FormulaGuardVerdict =
  | { ok: true }
  | { ok: false; code: "OFFICE_FORMULA_REFUSED"; rule: FormulaGuardRule; subject: string; message: string }

export function checkFormula(formula: unknown, context: FormulaGuardContext): FormulaGuardVerdict {
  try {
    if (context.names === null) return refuse("F-6", "names", "the defined names could not be read")
    return check(formula, { ...context, names: context.names, memo: new Map() }, 0, [])
  } catch {
    return refuse("F-9", "formula", "the formula could not be parsed")
  }
}

type Context = FormulaGuardContext & { names: readonly FormulaGuardName[]; memo: Map<string, FormulaGuardVerdict> }
type Kind =
  | "str"
  | "quoted"
  | "bracket"
  | "ident"
  | "num"
  | "err"
  | "bar"
  | "op"
  | "#"
  | "("
  | ")"
  | ","
  | ";"
  | "{"
  | "}"
  | "!"
  | ":"
  | "@"
  | "bad"
type Token = { kind: Kind; text: string; value: string; ws: boolean }

const REFUSED = new Set<string>(EXCEL_REFUSED_FUNCTIONS)
const DOTTED = new Set(EXCEL_DOTTED_BUILTINS)
const BUILTIN = new Set(EXCEL_BUILTIN_FUNCTIONS)
// Register 6.2: any name starting `GET.` is refused with the XLM family.
const XLM_GET_PREFIX = "GET."
const OK: FormulaGuardVerdict = { ok: true }
const SUBJECT_MAX_CHARS = 64

function check(formula: unknown, ctx: Context, depth: number, stack: readonly string[]): FormulaGuardVerdict {
  if (typeof formula !== "string" || formula.length > EXCEL_FORMULA_MAX_CHARS)
    return refuse("F-8", "formula", `a formula is a string of at most ${EXCEL_FORMULA_MAX_CHARS} characters`)
  if (formula[0] !== "=") return refuse("F-8", "formula", "a formula must start with an ASCII =")
  const tokens = lex(formula.slice(1))
  if (!tokens) return refuse("F-9", "formula", "unterminated string, sheet name or bracket")

  // F-4: DDE `app|topic!item`. A bar inside '...' counts as outside literals (SEC-24).
  if (tokens.some((t) => t.kind !== "str" && /[|｜]/.test(t.text))) return refuse("F-4", "|", "DDE-style reference")
  // F-9 (N-0): outside literals and quoted sheet names, any character NFKC folding changes.
  const disguised = tokens.find((t) => t.kind !== "str" && t.kind !== "quoted" && t.text.normalize("NFKC") !== t.text)
  if (disguised) return refuse("F-9", codePoint(disguised.text), "disguised syntax (character changed by NFKC)")
  // F-5: URL or path scheme outside literals. Quoted sheet names are left to the positive F-3 check.
  const outside = tokens
    .filter((t) => t.kind !== "str" && t.kind !== "quoted")
    .map((t) => (t.ws ? " " : "") + t.text)
    .join("")
  if (EXCEL_URL_PATTERN.test(outside)) return refuse("F-5", "scheme", "URL or path outside a string literal")
  const bad = tokens.find((t) => t.kind === "bad")
  if (bad) return refuse("F-9", codePoint(bad.text), "unknown character")
  if (tokens.length === 0 || !balanced(tokens)) return refuse("F-9", "formula", "unbalanced or empty formula")
  const params = collectParams(tokens)

  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]
    const next = tokens[i + 1]
    const adj = next && !next.ws ? next : undefined
    if (t.kind === "quoted") {
      if (adj?.kind !== "!") return refuse("F-9", "'", "a quoted name must be a sheet qualifier")
      const qualifier = checkQualifier(t.value, ctx)
      if (qualifier) return qualifier
      i += 1
      continue
    }
    if (t.kind === "!") return refuse("F-3", "!", "reference qualifier is not a worksheet of this workbook")
    if (t.kind === "#") {
      const prev = !t.ws ? tokens[i - 1] : undefined
      if (prev && (prev.kind === "ident" || prev.kind === "bracket")) continue
      return refuse("F-9", "#", "misplaced #")
    }
    if (t.kind === "bracket") {
      if (adj && (adj.kind === "ident" || adj.kind === "quoted"))
        return refuse("F-3", `[${t.value}]`, "link to another workbook")
      if (params.has(t.value.toUpperCase())) continue
      if (ctx.tables.length === 0) return refuse("F-3", `[${t.value}]`, "structured reference without a table")
      const structured = checkStructured(t.value)
      if (structured) return structured
      continue
    }
    if (t.kind !== "ident") continue

    if (adj?.kind === "!") {
      const qualifier = checkQualifier(t.text, ctx)
      if (qualifier) return qualifier
      i += 1
      continue
    }
    const third = tokens[i + 2]
    const fourth = tokens[i + 3]
    if (adj?.kind === ":" && third?.kind === "ident" && !third.ws && fourth?.kind === "!" && !fourth.ws) {
      const qualifier = checkQualifier(`${t.text}:${third.text}`, ctx)
      if (qualifier) return qualifier
      i += 3
      continue
    }
    const name = stripPrefixes(t.text)
    if (name === undefined) return refuse("F-2", t.text.toUpperCase(), "user-defined function (_xludf.)")
    const upper = name.toUpperCase()
    if (adj?.kind === "bracket") {
      if (!ctx.tables.some((table) => table.toUpperCase() === upper))
        return refuse("F-3", t.text, "structured reference to a table that does not exist")
      const structured = checkStructured(adj.value)
      if (structured) return structured
      i += 1
      continue
    }
    if (REFUSED.has(upper) || upper.startsWith(XLM_GET_PREFIX))
      return refuse("F-1", upper, "function reaches outside the workbook")
    const listed = ctx.names.filter((n) => n.name.toUpperCase() === upper)
    if (listed.length > 0) {
      const resolved = resolveNames(upper, listed, ctx, depth, stack)
      if (resolved) return resolved
      continue
    }
    const dottedUnknown = upper.includes(".") && !DOTTED.has(upper)
    // N-3: a call is an identifier followed by `(` after optional whitespace.
    if (next?.kind === "(") {
      if (params.has(upper)) continue
      if (upper === "INDIRECT") {
        const indirect = checkIndirect(tokens, i + 1, ctx)
        if (indirect) return indirect
        continue
      }
      if (dottedUnknown) return refuse("F-2", upper, "add-in or user-defined function")
      // 1.3.5 BK-D2 (CS-4): a call is no longer presumed built-in. A name Office.js could not
      // list (for example on an Excel 4.0 macro sheet) is refused, fail closed.
      if (!BUILTIN.has(upper)) return refuse("F-6", upper, "not a known Excel function or defined name")
      continue
    }
    if (params.has(upper) || upper === "TRUE" || upper === "FALSE" || isCell(t.text)) continue
    const prev = !t.ws ? tokens[i - 1] : undefined
    if ((adj?.kind === ":" || prev?.kind === ":") && isColumnOrRow(t.text)) continue
    if (dottedUnknown) return refuse("F-2", upper, "add-in or user-defined function")
    // SEC-28 fail closed: a bare identifier that is no cell, parameter or listed name (an
    // unlisted hidden name, an R1C1 form, or a function passed by name) refuses.
    return refuse("F-6", upper, "identifier is not a cell, a LET/LAMBDA parameter or a defined name")
  }
  return OK
}

function refuse(rule: FormulaGuardRule, subject: string, reason: string): FormulaGuardVerdict {
  const shown = subject.length > SUBJECT_MAX_CHARS ? `${subject.slice(0, SUBJECT_MAX_CHARS)}...` : subject
  return { ok: false, code: "OFFICE_FORMULA_REFUSED", rule, subject: shown, message: `${rule} ${shown}: ${reason}` }
}

function codePoint(text: string) {
  const changed = [...text].find((ch) => ch.normalize("NFKC") !== ch) ?? text.charAt(0)
  return `U+${(changed.codePointAt(0) ?? 0).toString(16).toUpperCase().padStart(4, "0")}`
}

// N-2: strip `_xl<letters>.` prefixes repeatedly; `_xludf.` is refused (undefined).
function stripPrefixes(text: string): string | undefined {
  const prefix = /^_xl([a-z]+)\./i.exec(text)
  if (!prefix) return text
  if (prefix[0].toLowerCase() === EXCEL_UDF_PREFIX) return undefined
  return stripPrefixes(text.slice(prefix[0].length))
}

function resolveNames(
  upper: string,
  listed: readonly FormulaGuardName[],
  ctx: Context,
  depth: number,
  stack: readonly string[],
): FormulaGuardVerdict | undefined {
  if (stack.includes(upper)) return refuse("F-6", upper, "defined names refer to each other in a cycle")
  if (depth + 1 > EXCEL_NAME_RESOLVE_MAX_DEPTH)
    return refuse("F-6", upper, `defined names nest deeper than ${EXCEL_NAME_RESOLVE_MAX_DEPTH}`)
  const key = `${upper}@${depth}`
  const cached = ctx.memo.get(key)
  const verdict =
    cached ??
    listed
      .map((n) => check(n.formula, ctx, depth + 1, [...stack, upper]))
      .find((v): v is Exclude<FormulaGuardVerdict, { ok: true }> => !v.ok) ??
    OK
  ctx.memo.set(key, verdict)
  if (verdict.ok) return undefined
  if (verdict.rule === "F-6") return verdict
  return refuse("F-6", upper, `defined name fails ${verdict.rule} ${verdict.subject}`)
}

// F-3 (SEC-27): a qualifier must name existing worksheets of this workbook (or a 3-D S1:S3).
function checkQualifier(text: string, ctx: Context): FormulaGuardVerdict | undefined {
  const parts = text.split(":")
  const sheets = new Set(ctx.sheets.map((s) => s.toUpperCase()))
  if (text.includes("[") || parts.length > 2 || parts.some((p) => !sheets.has(p.toUpperCase())))
    return refuse("F-3", text, "reference qualifier is not a worksheet of this workbook")
  return undefined
}

function checkStructured(content: string): FormulaGuardVerdict | undefined {
  if (content.includes("!") || EXCEL_URL_PATTERN.test(content) || EXCEL_EXTERNAL_REF_PATTERN.test(content))
    return refuse("F-3", "[...]", "structured reference holds an external form")
  return undefined
}

// F-10 (SEC-29, C6 PD-1): INDIRECT only with a single string literal that is an in-workbook
// A1 reference with no `[`. F-7: that literal must not hold a URL or external reference form.
function checkIndirect(tokens: readonly Token[], open: number, ctx: Context): FormulaGuardVerdict | undefined {
  const arg = firstArgument(tokens, open)
  if (arg.length !== 1 || arg[0].kind !== "str")
    return refuse("F-10", "INDIRECT", "the reference must be a single string literal")
  const folded = arg[0].value.normalize("NFKC")
  if (EXCEL_URL_PATTERN.test(folded) || EXCEL_EXTERNAL_REF_PATTERN.test(folded))
    return refuse("F-7", "INDIRECT", "string literal holds a URL or an external reference")
  const text = arg[0].value
  if (text.includes("[")) return refuse("F-10", "INDIRECT", "the reference literal contains [")
  const bang = text.lastIndexOf("!")
  const body = bang < 0 ? text : text.slice(bang + 1)
  const qualifier = bang < 0 ? undefined : text.slice(0, bang)
  const quoted = qualifier !== undefined && /^'(?:[^']|'')+'$/.test(qualifier)
  const sheet = quoted ? qualifier.slice(1, -1).replaceAll("''", "'") : qualifier
  if (qualifier !== undefined && ((!quoted && qualifier.includes("'")) || checkQualifier(sheet ?? "", ctx)))
    return refuse("F-10", "INDIRECT", "the reference literal names no worksheet of this workbook")
  if (!isReference(body)) return refuse("F-10", "INDIRECT", "the literal is not an A1 reference")
  return undefined
}

function firstArgument(tokens: readonly Token[], open: number) {
  const arg: Token[] = []
  let level = 0
  for (const t of tokens.slice(open + 1)) {
    if (level === 0 && (t.kind === "," || t.kind === ")")) return arg
    if (t.kind === "(" || t.kind === "{") level += 1
    if (t.kind === ")" || t.kind === "}") level -= 1
    arg.push(t)
  }
  return arg
}

function isReference(text: string) {
  const parts = text.split(":")
  if (parts.length === 1) return isCell(parts[0])
  if (parts.length !== 2) return false
  if (isCell(parts[0]) && isCell(parts[1])) return true
  return parts.every((p) => /^\$?[A-Za-z]{1,3}$/.test(p) && isColumnOrRow(p)) || parts.every((p) => /^\$?\d+$/.test(p) && isColumnOrRow(p))
}

const MAX_COLUMN = 16_384
const MAX_ROW = 1_048_576

function columnNumber(letters: string) {
  return [...letters.toUpperCase()].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0)
}

function isCell(text: string) {
  const m = /^\$?([A-Za-z]{1,3})\$?([1-9]\d{0,6})$/.exec(text)
  return !!m && columnNumber(m[1]) <= MAX_COLUMN && Number(m[2]) <= MAX_ROW
}

function isColumnOrRow(text: string) {
  const column = /^\$?([A-Za-z]{1,3})$/.exec(text)
  if (column) return columnNumber(column[1]) <= MAX_COLUMN
  const row = /^\$?([1-9]\d{0,6})$/.exec(text)
  return !!row && Number(row[1]) <= MAX_ROW
}

// Parentheses and braces balance; `;` (array row separator) only inside braces, so a
// locale formula with `;` argument separators refuses (input must be en-US `formulas`).
function balanced(tokens: readonly Token[]) {
  const end = tokens.reduce(
    (s, t) => {
      if (s.paren < 0 || s.brace < 0 || s.broken) return { ...s, broken: true }
      if (t.kind === ";" && s.brace === 0) return { ...s, broken: true }
      if (t.kind === "(") return { ...s, paren: s.paren + 1 }
      if (t.kind === ")") return { ...s, paren: s.paren - 1 }
      if (t.kind === "{") return { ...s, brace: s.brace + 1 }
      if (t.kind === "}") return { ...s, brace: s.brace - 1 }
      return s
    },
    { paren: 0, brace: 0, broken: false },
  )
  return !end.broken && end.paren === 0 && end.brace === 0
}

// LET(name, value, ..., calc) and LAMBDA(p1, ..., body): parameter names, upper-cased with
// prefixes stripped. Scope is not tracked: a parameter name is a parameter anywhere, but a
// listed defined name is always resolved first, so this cannot hide a name.
function collectParams(tokens: readonly Token[]) {
  const params = new Set<string>()
  tokens.forEach((t, i) => {
    if (t.kind !== "ident" || tokens[i + 1]?.kind !== "(") return
    const fn = stripPrefixes(t.text)?.toUpperCase()
    if (fn !== "LET" && fn !== "LAMBDA") return
    const args = splitArguments(tokens, i + 1)
    args.slice(0, -1).forEach((arg, k) => {
      if (fn === "LET" && k % 2 === 1) return
      if (arg.length !== 1) return
      if (arg[0].kind === "ident") params.add((stripPrefixes(arg[0].text) ?? "").toUpperCase())
      if (fn === "LAMBDA" && arg[0].kind === "bracket") params.add(arg[0].value.toUpperCase())
    })
  })
  params.delete("")
  return params
}

function splitArguments(tokens: readonly Token[], open: number) {
  const args: Token[][] = [[]]
  let level = 0
  for (const t of tokens.slice(open + 1)) {
    if (level === 0 && t.kind === ")") return args
    if (level === 0 && t.kind === ",") {
      args.push([])
      continue
    }
    if (t.kind === "(" || t.kind === "{") level += 1
    if (t.kind === ")" || t.kind === "}") level -= 1
    args[args.length - 1].push(t)
  }
  return args
}

const ERROR_LITERAL =
  /#(?:NULL!|DIV\/0!|VALUE!|REF!|NAME\?|NUM!|N\/A|GETTING_DATA|SPILL!|CALC!|FIELD!|BLOCKED!|CONNECT!|BUSY!|UNKNOWN!|PYTHON!)/iy
const NUMBER = /(?:\d+\.?\d*|\.\d+)(?:E[+-]?\d+)?/iy
const IDENT = /[\p{L}_\\$][\p{L}\p{N}_.\\?$]*/uy
const OPERATOR = /<>|<=|>=|[-+*/^&=<>%]/y
const PUNCTUATION = new Set(["(", ")", ",", ";", "{", "}", "!", ":", "@"])

// Tokens with their raw text; whitespace (space, tab, CR, LF) is a flag on the next token.
// Returns undefined for an unterminated string, quoted sheet name or bracket.
function lex(body: string): Token[] | undefined {
  const tokens: Token[] = []
  let i = 0
  let ws = false
  const sticky = (re: RegExp) => {
    re.lastIndex = i
    return re.exec(body)?.[0]
  }
  while (i < body.length) {
    const ch = body[i]
    if (ch === " " || ch === "\t" || ch === "\r" || ch === "\n") {
      ws = true
      i += 1
      continue
    }
    const end =
      ch === '"' || ch === "'" ? closeQuoted(body, i, ch) : ch === "[" ? closeBracket(body, i) : i + 1
    if (end < 0) return undefined
    const matched =
      ch === '"'
        ? { kind: "str" as const, end, value: body.slice(i + 1, end - 1).replaceAll('""', '"') }
        : ch === "'"
          ? { kind: "quoted" as const, end, value: body.slice(i + 1, end - 1).replaceAll("''", "'") }
          : ch === "["
            ? { kind: "bracket" as const, end, value: body.slice(i + 1, end - 1) }
            : classify(ch, sticky, i)
    tokens.push({ kind: matched.kind, text: body.slice(i, matched.end), value: matched.value, ws })
    ws = false
    i = matched.end
  }
  return tokens
}

function classify(ch: string, sticky: (re: RegExp) => string | undefined, i: number): { kind: Kind; end: number; value: string } {
  if (ch === "|" || ch === "｜") return { kind: "bar", end: i + 1, value: ch }
  if (ch === "#") {
    const error = sticky(ERROR_LITERAL)
    return error ? { kind: "err", end: i + error.length, value: error } : { kind: "#", end: i + 1, value: ch }
  }
  const number = /[0-9.]/.test(ch) ? sticky(NUMBER) : undefined
  if (number) return { kind: "num", end: i + number.length, value: number }
  const ident = sticky(IDENT)
  if (ident) return { kind: "ident", end: i + ident.length, value: ident }
  const operator = sticky(OPERATOR)
  if (operator) return { kind: "op", end: i + operator.length, value: operator }
  if (PUNCTUATION.has(ch)) return { kind: ch as Kind, end: i + 1, value: ch }
  return { kind: "bad", end: i + 1, value: ch }
}

function closeQuoted(body: string, start: number, quote: string) {
  for (let j = start + 1; j < body.length; j++) {
    if (body[j] !== quote) continue
    if (body[j + 1] === quote) {
      j += 1
      continue
    }
    return j + 1
  }
  return -1
}

// Structured references nest one level (`Table1[[#Headers],[Col]]`); `'` escapes the next character.
function closeBracket(body: string, start: number) {
  let level = 0
  for (let j = start; j < body.length; j++) {
    if (body[j] === "'") {
      j += 1
      continue
    }
    if (body[j] === "[") level += 1
    if (body[j] === "]") level -= 1
    if (level === 0) return j + 1
  }
  return -1
}
