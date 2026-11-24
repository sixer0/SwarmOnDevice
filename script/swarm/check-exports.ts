#!/usr/bin/env bun
/**
 * check-exports.ts — A03 export guard (Swarm 1.2.9 row 64; register N9-084, baseline N9-085).
 *
 * Lists every top-level export in git-tracked source that has no production reader outside its own file: either no
 * reader at all outside the file ("file-local") or readers in test files only ("test-only"). Such an export is
 * EXPLAINED when
 *   (a) it carries the test-seam marker N9-071: the exact line `/** @internal test seam *\/` directly above, or
 *       `@internal test seam` inside the export's own doc block (C91 OP-60-3, both forms accepted);
 *   (b) it is listed in the shrink-only baseline `check-exports.baseline.json` (N9-085; pre-1.2.9 names only);
 *   (c) it lives in the generated SDK `packages/sdk/js/src/v2/gen/**` (C10(g)) or, since 1.3.7 (G4-10), in the client's
 *       generated `packages/client/src/generated{,-effect}/**` (guarded by its `check:generated` script);
 *   (d) since 1.3.7 (G4-10), after (b): it is a framework entry, read by a runner by convention: a named export of a
 *       Storybook `*.stories.ts(x)` file, or `activate` / `deactivate` of `sdks/vscode/src/extension.ts`.
 * Everything else is UNEXPLAINED. A baseline entry is STALE and must be deleted (`--prune-stale` deletes stale entries;
 * nothing ever adds one) when it is no longer an unmarked export of its file, or when a production file reads it through
 * an import binding (1.2.10 row 71, B10-09: a same-named local elsewhere no longer makes an entry stale).
 *
 * Method (01b / row 60 `exports.cjs`): TypeScript compiler API; a reader is an identifier token with the export's name
 * in another tracked file (comments and strings do not count). Matching is by name, not by resolved import, so the
 * check can only under-report. Test files are readers, never declarers.
 *
 * Name-only readers (1.2.10 row 68, B10-05, N10-115): each file's import bindings are collected too (`import { A }`,
 * `import { A as B }` counts A, `import type { A }`, `export { A } from`, and `ns.A` / `ns["A"]` after
 * `import * as ns`, after `export * as ns` + `import { ns }`, and after `import ns = require()`; no module resolution,
 * so barrels count by name). Dynamic `import()` / `require()` bind when destructured, assigned to a namespace local or
 * read by one property; a file with any other dynamic shape (or a bare `typeof import("…")`) keeps name matching: all
 * its identifiers count as bindings. An unmarked, non-generated, non-baselined export whose production readers are by
 * name only is listed in `nameOnly`. Report-only in 1.2.10 (C19 D-1): it does not change the classification above or
 * the exit code.
 *
 * Property names (1.3.7 G4-10): an identifier in a property-name position (interface / type property or method
 * signature, object-literal key, class member name, property access `x.A`, qualified type name `X.A`) is not a reader:
 * it names a member, not the export. It still reads the export when the file reads it through a module binding (`ns.A`
 * / type `ns.A` after `import * as ns`, after `export * as ns` + `import { ns }`, after `import ns = require()`, and
 * the dynamic reads above), and a file that keeps name matching still counts its property accesses. A shorthand
 * property `{ A }` reads the value A and stays a reader. `const E = ns` makes E read like ns. A module local used whole
 * (`Object.values(ns)`, `typeof ns`, `create({ mod })`, `ns as Record<…>`) reads every export of the file it stands
 * for: a namespace import by its resolved specifier, a named import X by the target of the `export * as X from` in the
 * file its specifier resolves to. Package specifiers are not resolved, so such a whole read is not seen.
 *
 * Harness imports (1.2.10 row 77, B10-13, S10-40, N10-117): every specifier a production file loads (static imports and
 * re-exports, `import x = require()`, `import("…")` types, `import()` / `require()` with a string-literal argument) is
 * resolved, relative or through a package's `@/` alias from its tracked `tsconfig.json`, to a `git ls-files` path (as
 * written, with an extension, `.js` -> `.ts`, or `index`). One that lands on a harness (`isHarness`: anything
 * `readsAsTest` accepts, `test-harness*`, `*.mock.*`, `*.fake.*`, `*.stub.*`, `mocks/`, `__mocks__/`, `fakes/`,
 * `stubs/`) is listed in `harnessImports` and fails the guard. `packages/storybook/` is neither importer nor target.
 * Unresolved and non-literal specifiers are counted, never guessed; package specifiers are not repo paths.
 *
 * Usage: `bun script/swarm/check-exports.ts [--json] [--prune-stale]`. Exit 0 = no unexplained export, no stale
 * baseline entry and no harness import; exit 1 otherwise. Deterministic output order; no clock, no network.
 */

import ts from "typescript"
import { spawnSync } from "node:child_process"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import path from "node:path"

const MARKER = "@internal test seam"
// 1.3.7 G4-10: the client's generated folders join the SDK; `packages/client` script `check:generated` re-runs the
// generator and fails on any diff, so a hand edit (an un-export or a marker) there cannot hold.
const GENERATED = /^packages\/(sdk\/js\/src\/v2\/gen|client\/src\/generated|client\/src\/generated-effect)\//
// 1.3.7 G4-10: framework entries, read by a runner through a convention, never through an import: every named export
// of a Storybook story file (CSF; the indexer loads `*.stories.*` by glob) and the VS Code extension's
// `activate` / `deactivate` (loaded through `main` in sdks/vscode/package.json).
const FRAMEWORK_FILE = /\.stories\.(ts|tsx)$/
const FRAMEWORK_EXPORTS: Readonly<Record<string, readonly string[]>> = {
  "sdks/vscode/src/extension.ts": ["activate", "deactivate"],
}
const SOURCE = /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/
const BASELINE_FILE = "script/swarm/check-exports.baseline.json"

/**
 * True when a tracked path is a test file: its readers never make an export production-read, and it never declares one.
 * Named so it shares no identifier with a baselined export (this file is scanned too: a shared name would read as a
 * production reader of that export and make its baseline entry stale).
 * Row 74a (C104, review F1): browser harnesses are tests too: `test-browser/`, `*.render.*` (the render half of an app
 * browser test) and `*.fixture.*` (their data). Before, a reader there made a test-only export look production-read.
 * @internal test seam
 */
export function readsAsTest(file: string): boolean {
  return (
    /(^|\/)(test|tests|__tests__|e2e|test-fixtures|fixtures|test-browser)\//.test(file) ||
    /\.(test|spec|render|fixture)\.[a-z]+$/.test(file) ||
    /\/(test-utils?|testing)\.[a-z]+$/.test(file)
  )
}

// B10-13 (row 77, N10-117, S10-40): what a production file must not import. Every test file `readsAsTest` accepts, plus
// test harnesses that do not read as tests for the export scan (kept apart so the export classification is unchanged).
function isHarness(file: string): boolean {
  return (
    readsAsTest(file) ||
    /(^|\/)test-harness[^/]*$/.test(file) ||
    /\.(mock|fake|stub)\.[a-z]+$/.test(file) ||
    /(^|\/)(mocks|__mocks__|fakes|stubs)\//.test(file)
  )
}

/** Storybook files are neither production importers nor reported harnesses (its `mocks/` replace app modules). */
const STORYBOOK = /^packages\/storybook\//
// C92 (row 77 PROBE ruling R1): the one allowed production -> harness import, exact file and exact specifier only.
// `packages/opencode/script/httpapi-exercise.ts` is the dev-only launcher of the package script `test:httpapi`; it is
// not shipped in the app bundle. Any other import from that file, or this import from any other file, still fails.
const HARNESS_IMPORT_EXCEPTION = {
  file: "packages/opencode/script/httpapi-exercise.ts",
  specifier: "../test/server/httpapi-exercise/index",
}
const RESOLVE_EXT =[".ts", ".tsx", ".mts", ".cts", ".js", ".jsx", ".mjs", ".cjs", ".d.ts", ".json"]

interface Declared {
  readonly name: string
  readonly line: number
  readonly marked: boolean
}

interface ExportRow extends Declared {
  readonly file: string
  /** Other tracked non-test files holding the name as an identifier. */
  readonly prodReaders: number
  /** Other tracked test files holding the name as an identifier. */
  readonly testReaders: number
  /** Other tracked non-test files reading the name through an import binding (or keeping name matching). */
  readonly prodBindings: number
  readonly generated: boolean
}

interface BaselineEntry {
  readonly file: string
  readonly name: string
}

interface Unexplained {
  readonly file: string
  readonly line: number
  readonly name: string
  readonly testReaders: number
}

interface NameOnly {
  readonly file: string
  readonly line: number
  readonly name: string
  /** Other tracked non-test files holding the name as an identifier (none of them through an import binding). */
  readonly prodReaders: number
}

interface CheckResult {
  readonly files: number
  readonly exports: number
  /** Exports without a production reader outside their file, generated SDK included. */
  readonly withoutProdReader: number
  readonly explainedByMarker: number
  readonly explainedByBaseline: number
  readonly explainedByGenerated: number
  /** 1.3.7 G4-10: Storybook story exports and the VS Code extension entry points (`FRAMEWORK_FILE`, `FRAMEWORK_EXPORTS`). */
  readonly explainedByFramework: number
  readonly unexplained: Unexplained[]
  readonly stale: BaselineEntry[]
  /** N10-115: unmarked, non-generated, non-baselined exports read in production by name only. Report-only (C19 D-1). */
  readonly nameOnly: NameOnly[]
  /** N10-117: production files importing a harness (`isHarness`), by specifier as written. Any entry fails the guard. */
  readonly harnessImports: HarnessImport[]
}

interface HarnessImport {
  readonly file: string
  readonly specifier: string
}

function scriptKind(file: string): ts.ScriptKind {
  return /x$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS
}

function hasExportKeyword(node: ts.Node): boolean {
  const mods = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined
  return mods?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword) ?? false
}

function hasDefaultKeyword(node: ts.Node): boolean {
  const mods = ts.canHaveModifiers(node) ? ts.getModifiers(node) : undefined
  return mods?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword) ?? false
}

/** True when a `/** ... *\/` comment directly attached to the statement holds the marker (both N9-071 forms). */
function statementMarked(src: string, st: ts.Statement): boolean {
  const ranges = ts.getLeadingCommentRanges(src, st.pos) ?? []
  return ranges.some((r) => {
    const text = src.slice(r.pos, r.end)
    return text.startsWith("/**") && text.includes(MARKER)
  })
}

/** Top-level named exports declared by one source (no `export default`, no re-export `from`), as row 60 counted them. */
function declaredExports(file: string, src: string): { sf: ts.SourceFile; exports: Declared[] } {
  const sf = ts.createSourceFile(file, src, ts.ScriptTarget.Latest, true, scriptKind(file))
  const line = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1
  const out: Declared[] = []
  for (const st of sf.statements) {
    if (ts.isExportDeclaration(st)) {
      if (st.moduleSpecifier || !st.exportClause || !ts.isNamedExports(st.exportClause)) continue
      const marked = statementMarked(src, st)
      for (const e of st.exportClause.elements) out.push({ name: e.name.text, line: line(e), marked })
      continue
    }
    if (!hasExportKeyword(st) || hasDefaultKeyword(st)) continue
    const marked = statementMarked(src, st)
    if (ts.isVariableStatement(st)) {
      for (const d of st.declarationList.declarations)
        if (ts.isIdentifier(d.name)) out.push({ name: d.name.text, line: line(d), marked })
      continue
    }
    const name = (st as { name?: ts.Node }).name
    if (name && ts.isIdentifier(name)) out.push({ name: name.text, line: line(st), marked })
  }
  return { sf, exports: out }
}

/**
 * Names a source exports (the same rule as the scan). Used by N9-102 to prove baseline entries pre-date 1.2.9.
 * @internal test seam
 */
export function exportedNames(file: string, src: string): Set<string> {
  return new Set(declaredExports(file, src).exports.map((e) => e.name))
}

/**
 * Export names one source reads through an import binding (B10-05): `import { A }` / `import { A as B }` /
 * `import type { A }` (A), `export { A } from` / `export { A as B } from` (A), and `ns.A`, `ns["A"]` or the type
 * `ns.A` after `import * as ns`. The self-namespace form (`export * as Ns from "./mod"` in one file, `import { Ns }`
 * and `Ns.A` in another) is the same read: `members` lists every `X.A` on a named import X, and the scan counts it
 * when some file declares `export * as X` (`namespaceExports`). `keepsNameMatching` is true when the file has a
 * dynamic `import()`, an import type `import("…")`, a `require()` call or `import x = require()`: such a file can read
 * any export without a static binding, so its identifiers keep counting by name.
 */
function importBindings(sf: ts.SourceFile): {
  names: Set<string>
  members: Map<string, Set<string>>
  namespaceExports: string[]
  /** `export * as X from "spec"` of this file, with the specifier (G4-10 whole reads). */
  namespaceSpecs: { name: string; spec: string }[]
  /** G4-10: module locals used as a whole value or type (`Object.values(ns)`, `typeof ns`, `const E = ns`). */
  wholeUses: { spec: string; name?: string }[]
  keepsNameMatching: boolean
} {
  const names = new Set<string>()
  const namespaces = new Set<string>()
  const namedLocals = new Map<string, string>() // local name -> imported export name
  const members = new Map<string, Set<string>>() // imported export name -> members read on it
  const namespaceExports: string[] = []
  const namespaceSpecs: { name: string; spec: string }[] = []
  const nsSpec = new Map<string, string>() // namespace local -> specifier (literal only)
  const namedSpec = new Map<string, { name: string; spec: string }>() // named-import local -> export name, specifier
  const bindingNodes = new Set<ts.Node>() // the identifiers that declare those locals
  let keepsNameMatching = false
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) {
      const bound = st.importClause?.namedBindings
      const from = ts.isStringLiteralLike(st.moduleSpecifier) ? st.moduleSpecifier.text : undefined
      if (bound && ts.isNamespaceImport(bound)) {
        namespaces.add(bound.name.text)
        bindingNodes.add(bound.name)
        if (from !== undefined) nsSpec.set(bound.name.text, from)
      } else if (bound)
        for (const spec of bound.elements) {
          names.add((spec.propertyName ?? spec.name).text)
          namedLocals.set(spec.name.text, (spec.propertyName ?? spec.name).text)
          if (from !== undefined) namedSpec.set(spec.name.text, { name: (spec.propertyName ?? spec.name).text, spec: from })
          bindingNodes.add(spec.name)
        }
    } else if (ts.isExportDeclaration(st) && st.moduleSpecifier && st.exportClause) {
      if (ts.isNamespaceExport(st.exportClause)) {
        namespaceExports.push(st.exportClause.name.text)
        if (ts.isStringLiteralLike(st.moduleSpecifier))
          namespaceSpecs.push({ name: st.exportClause.name.text, spec: st.moduleSpecifier.text })
      }
      else for (const spec of st.exportClause.elements) names.add((spec.propertyName ?? spec.name).text)
    }
  }
  // `X.A` / `X["A"]` / type `X.A`: A is bound when X is a namespace import; recorded as a member when X is a named one.
  const read = (target: ts.Node, member: string) => {
    if (!ts.isIdentifier(target)) return
    if (namespaces.has(target.text)) names.add(member)
    const from = namedLocals.get(target.text)
    if (from === undefined) return
    const set = members.get(from)
    if (set) set.add(member)
    else members.set(from, new Set([member]))
  }
  // First pass: dynamic module reads. The common shapes bind like their static forms; any other shape keeps name
  // matching for the whole file.
  const dynamic = (n: ts.Node): void => {
    if (ts.isCallExpression(n)) {
      const callee = n.expression
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === "require"))
        if (!dynamicRead(n)) keepsNameMatching = true
    } else if (ts.isImportTypeNode(n)) {
      // `import("…").A.B` reads A; a bare `typeof import("…")` can read anything.
      let q = n.qualifier
      while (q && ts.isQualifiedName(q)) q = q.left
      if (q) names.add(q.text)
      else keepsNameMatching = true
    } else if (ts.isExternalModuleReference(n)) {
      // `import ns = require("…")`: ns reads like a namespace import.
      if (ts.isImportEqualsDeclaration(n.parent)) {
        namespaces.add(n.parent.name.text)
        bindingNodes.add(n.parent.name)
        if (ts.isStringLiteralLike(n.expression)) nsSpec.set(n.parent.name.text, n.expression.text)
      } else keepsNameMatching = true
    }
    ts.forEachChild(n, dynamic)
  }
  /** `const { A, B: c } = await import(…)`, `const ns = await import(…)`, `(await import(…)).A`, the same for `require(…)`, or a bare side-effect call. */
  const dynamicRead = (call: ts.CallExpression): boolean => {
    let at: ts.Node = ts.isAwaitExpression(call.parent) ? call.parent : call
    while (ts.isParenthesizedExpression(at.parent)) at = at.parent
    const use = at.parent
    if (ts.isExpressionStatement(use)) return true
    // An un-awaited `import()` is a promise: `.then(…)` and friends read nothing by name here.
    if (call.expression.kind === ts.SyntaxKind.ImportKeyword && !ts.isAwaitExpression(call.parent)) return false
    if (ts.isPropertyAccessExpression(use) && use.expression === at) return !!names.add(use.name.text)
    if (ts.isElementAccessExpression(use) && use.expression === at && ts.isStringLiteralLike(use.argumentExpression))
      return !!names.add(use.argumentExpression.text)
    if (!ts.isVariableDeclaration(use) || use.initializer !== at) return false
    if (ts.isIdentifier(use.name)) {
      bindingNodes.add(use.name)
      const arg = call.arguments[0]
      if (arg && ts.isStringLiteralLike(arg)) nsSpec.set(use.name.text, arg.text)
      return !!namespaces.add(use.name.text)
    }
    if (!ts.isObjectBindingPattern(use.name)) return false
    for (const el of use.name.elements) {
      const prop = el.propertyName ?? el.name
      if (el.dotDotDotToken || !(ts.isIdentifier(prop) || ts.isStringLiteralLike(prop))) return false
      names.add(prop.text)
    }
    return true
  }
  const wholeUses: { spec: string; name?: string }[] = []
  const whole = new Set<string>()
  const walk = (n: ts.Node): void => {
    if (ts.isPropertyAccessExpression(n)) read(n.expression, n.name.text)
    else if (ts.isQualifiedName(n)) read(n.left, n.right.text)
    else if (ts.isElementAccessExpression(n) && ts.isStringLiteralLike(n.argumentExpression))
      read(n.expression, n.argumentExpression.text)
    else if (ts.isIdentifier(n) && !bindingNodes.has(n) && !whole.has(n.text) && wholeUse(n)) {
      whole.add(n.text)
      const spec = nsSpec.get(n.text)
      if (spec !== undefined) wholeUses.push({ spec })
      const named = namedSpec.get(n.text)
      if (named !== undefined) wholeUses.push(named)
    }
    ts.forEachChild(n, walk)
  }
  /** A module local used other than as the target of one member read (`ns.A`, `ns["A"]`, type `ns.A`). */
  const wholeUse = (id: ts.Identifier): boolean => {
    if (!nsSpec.has(id.text) && !namedSpec.has(id.text)) return false
    const p = id.parent
    if (ts.isPropertyAccessExpression(p) || ts.isQualifiedName(p)) return false
    if (ts.isElementAccessExpression(p) && p.expression === id) return !ts.isStringLiteralLike(p.argumentExpression)
    if (ts.isExportSpecifier(p)) return !p.parent.parent.moduleSpecifier
    if (ts.isImportSpecifier(p) || ts.isNamespaceImport(p) || ts.isImportClause(p)) return false
    if (propertyPosition(id) !== undefined) return false
    return true
  }
  // G4-10: `const E = ns` (or a named import X) makes E read like ns, so `E.A` still reads A.
  const alias = (n: ts.Node): void => {
    if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isIdentifier(n.initializer)) {
      const from = n.initializer.text
      if (namespaces.has(from)) namespaces.add(n.name.text)
      const named = namedLocals.get(from)
      if (named !== undefined && !namedLocals.has(n.name.text)) namedLocals.set(n.name.text, named)
    }
    ts.forEachChild(n, alias)
  }
  dynamic(sf)
  alias(sf)
  walk(sf)
  return { names, members, namespaceExports, namespaceSpecs, wholeUses, keepsNameMatching }
}

/**
 * Module specifiers one source loads (B10-13): static imports (type-only included) and re-exports, `import x =
 * require()`, `import("…")` types, and `import()` / `require()` calls whose argument is a string literal. A call with
 * any other argument is only counted (`nonLiteral`); its target is never guessed.
 */
function moduleSpecifiers(sf: ts.SourceFile): { literal: string[]; nonLiteral: number } {
  const literal: string[] = []
  let nonLiteral = 0
  const visit = (n: ts.Node): void => {
    if ((ts.isImportDeclaration(n) || ts.isExportDeclaration(n)) && n.moduleSpecifier) {
      if (ts.isStringLiteralLike(n.moduleSpecifier)) literal.push(n.moduleSpecifier.text)
    } else if (ts.isExternalModuleReference(n)) {
      if (ts.isStringLiteralLike(n.expression)) literal.push(n.expression.text)
      else nonLiteral++
    } else if (ts.isImportTypeNode(n)) {
      if (ts.isLiteralTypeNode(n.argument) && ts.isStringLiteralLike(n.argument.literal)) literal.push(n.argument.literal.text)
    } else if (ts.isCallExpression(n)) {
      const callee = n.expression
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === "require")) {
        const arg = n.arguments[0]
        if (arg && ts.isStringLiteralLike(arg)) literal.push(arg.text)
        else if (arg) nonLiteral++
      }
    }
    ts.forEachChild(n, visit)
  }
  visit(sf)
  return { literal, nonLiteral }
}

/** `@/*` path aliases of tracked `tsconfig.json` files: the folder they apply to and the folder `@/` stands for. */
function pathAliases(repo: string, tracked: readonly string[]): { dir: string; target: string }[] {
  const out: { dir: string; target: string }[] = []
  for (const file of tracked) {
    if (path.posix.basename(file) !== "tsconfig.json" || !existsSync(path.join(repo, file))) continue
    const parsed = ts.parseConfigFileTextToJson(file, readFileSync(path.join(repo, file), "utf8")).config as
      | { compilerOptions?: { baseUrl?: string; paths?: Record<string, string[]> } }
      | undefined
    const first = parsed?.compilerOptions?.paths?.["@/*"]?.[0]
    if (!first?.endsWith("/*")) continue
    const dir = path.posix.dirname(file)
    const base = path.posix.join(dir, parsed?.compilerOptions?.baseUrl ?? ".")
    out.push({ dir: dir === "." ? "" : `${dir}/`, target: path.posix.join(base, first.slice(0, -1)) })
  }
  // The deepest folder wins for nested packages.
  return out.sort((a, b) => b.dir.length - a.dir.length)
}

/**
 * The tracked file a specifier of `from` loads: relative or `@/` alias, as written, with an added extension, a `.js`
 * family extension swapped for its TypeScript one, or an `index` file. `"bare"` for a package specifier (not a repo
 * path, not checked); `undefined` when nothing tracked matches (counted, never guessed).
 */
function resolveSpecifier(
  from: string,
  specifier: string,
  tracked: ReadonlySet<string>,
  aliases: readonly { dir: string; target: string }[],
): string | undefined {
  const spec = specifier.replace(/[?#].*$/, "")
  const alias = spec.startsWith("@/") ? aliases.find((a) => from.startsWith(a.dir)) : undefined
  const relative = spec === "." || spec === ".." || spec.startsWith("./") || spec.startsWith("../")
  if (!relative && !spec.startsWith("@/")) return "bare"
  if (!relative && !alias) return undefined
  const base = alias ? path.posix.join(alias.target, spec.slice(2)) : path.posix.join(path.posix.dirname(from), spec)
  if (base.startsWith("../")) return undefined
  const swapped = /\.(js|jsx|mjs|cjs)$/.test(base)
    ? [base.replace(/\.js$/, ".ts").replace(/\.jsx$/, ".tsx").replace(/\.mjs$/, ".mts").replace(/\.cjs$/, ".cts")]
    : []
  if (base.endsWith(".js")) swapped.push(base.replace(/\.js$/, ".tsx"))
  const candidates = [
    base,
    ...swapped,
    ...RESOLVE_EXT.map((ext) => `${base}${ext}`),
    ...RESOLVE_EXT.map((ext) => `${base}/index${ext}`),
  ]
  return candidates.find((c) => tracked.has(c))
}

/**
 * 1.3.7 G4-10: whether an identifier sits in a property-name position, where it names a member, not a binding: an
 * interface / type-literal property or method signature, an object-literal key (`{ a: 1 }`, method, accessor), a class
 * member name, a property access `x.a`, or the right side of a qualified type name `X.a`. `"access"` for the two
 * access forms, `"name"` for a declared member name, `undefined` otherwise. A shorthand property `{ a }` reads the
 * value `a`, so it is not a property-name position. Such an identifier is no reader by itself: `scan` counts it only
 * when the file reads it through a module binding (`ns.a` after `import * as ns` and the other `importBindings` forms).
 */
function propertyPosition(n: ts.Identifier | ts.PrivateIdentifier): "access" | "name" | undefined {
  const p = n.parent
  if (!p) return undefined
  if (ts.isPropertyAccessExpression(p) && p.name === n) return "access"
  if (ts.isQualifiedName(p) && p.right === n) return "access"
  if (
    (ts.isPropertySignature(p) ||
      ts.isMethodSignature(p) ||
      ts.isPropertyAssignment(p) ||
      ts.isPropertyDeclaration(p) ||
      ts.isMethodDeclaration(p) ||
      ts.isGetAccessorDeclaration(p) ||
      ts.isSetAccessorDeclaration(p)) &&
    p.name === n
  )
    return "name"
  return undefined
}

function trackedFiles(repo: string): string[] {
  const out = spawnSync("git", ["ls-files", "-z"], { cwd: repo, encoding: "utf8", maxBuffer: 1 << 28 })
  if (out.status !== 0) throw new Error(`git ls-files failed (${out.status}): ${out.stderr}`)
  return out.stdout
    .split("\0")
    .filter((f) => f !== "" && !/(^|\/)node_modules\//.test(f))
    .sort()
}

function scan(
  repo: string,
  replace: Readonly<Record<string, string>>,
): { files: number; rows: ExportRow[]; keptByName: number; harnessImports: HarnessImport[]; unresolved: number } {
  const tracked = trackedFiles(repo)
  const files = tracked.filter((f) => SOURCE.test(f))
  // B10-13: only `git ls-files` candidates count, so nothing outside the repo is read or loaded.
  const trackedSet = new Set(tracked)
  const aliases = pathAliases(repo, tracked)
  // G4-10: whole reads of a module (`Object.values(ns)`, `typeof ns`, `const E = ns`) read every export of the file the
  // namespace stands for: by resolved specifier, or, for a named import X, every target of an `export * as X from`.
  // A named import X reads whole only the target of the `export * as X from` its own specifier resolves to.
  const wholeBySpec: { file: string; target: string; name?: string }[] = []
  const nsTargets = new Map<string, Set<string>>() // `${file}\0${X}` of an `export * as X from` -> resolved targets
  const loads: { file: string; specifiers: string[] }[] = [] // production importers only (B10-13)
  let unresolved = 0
  const readers = new Map<string, string[]>() // identifier -> files holding it (each file once)
  const binders = new Map<string, Set<string>>() // export name -> production files binding it
  const bind = (id: string, file: string) => {
    const set = binders.get(id)
    if (set) set.add(file)
    else binders.set(id, new Set([file]))
  }
  const namespaceExports = new Set<string>() // `export * as X from` names, any production file
  const memberReads: { file: string; members: Map<string, Set<string>> }[] = []
  const namespaceExportsAny = new Set<string>() // the same, any file (test files included), for the reader count
  const memberReadsAny: { file: string; members: Map<string, Set<string>>; seen: Set<string> }[] = []
  const declared: { file: string; exports: Declared[] }[] = []
  let scanned = 0
  let keptByName = 0
  for (const file of files) {
    let src: string
    try {
      src = readFileSync(replace[file] ?? path.join(repo, file), "utf8")
    } catch {
      continue // tracked but deleted in the working tree
    }
    scanned++
    const { sf, exports } = declaredExports(file, src)
    const seen = new Set<string>()
    // 1.3.7 G4-10: identifiers in a property-name position are kept apart; they read an export only through a module
    // binding (namespace member, dynamic read) or, for a file that keeps name matching, as a property access.
    const props = new Set<string>()
    const accesses = new Set<string>()
    const walk = (n: ts.Node): void => {
      if (ts.isIdentifier(n) || ts.isPrivateIdentifier(n)) {
        const position = propertyPosition(n)
        if (position === undefined) seen.add(n.text)
        else {
          props.add(n.text)
          if (position === "access") accesses.add(n.text)
        }
      }
      ts.forEachChild(n, walk)
    }
    walk(sf)
    const bound = importBindings(sf)
    for (const use of bound.wholeUses) {
      const target = resolveSpecifier(file, use.spec, trackedSet, aliases)
      if (target !== undefined && target !== "bare") wholeBySpec.push({ file, target, name: use.name })
    }
    for (const { name, spec } of bound.namespaceSpecs) {
      const target = resolveSpecifier(file, spec, trackedSet, aliases)
      if (target === undefined || target === "bare") continue
      const set = nsTargets.get(key(file, name))
      if (set) set.add(target)
      else nsTargets.set(key(file, name), new Set([target]))
    }
    for (const id of props) if (bound.names.has(id) || (bound.keepsNameMatching && accesses.has(id))) seen.add(id)
    for (const ns of bound.namespaceExports) namespaceExportsAny.add(ns)
    if (bound.members.size > 0) memberReadsAny.push({ file, members: bound.members, seen })
    for (const id of seen) {
      const list = readers.get(id)
      if (list) list.push(file)
      else readers.set(id, [file])
    }
    if (!readsAsTest(file)) {
      // Only production bindings matter for `nameOnly`; test files never make an export production-read.
      if (bound.keepsNameMatching) keptByName++
      for (const id of bound.keepsNameMatching ? seen : bound.names) bind(id, file)
      for (const ns of bound.namespaceExports) namespaceExports.add(ns)
      if (bound.members.size > 0) memberReads.push({ file, members: bound.members })
    }
    if (!isHarness(file) && !STORYBOOK.test(file)) {
      const specs = moduleSpecifiers(sf)
      unresolved += specs.nonLiteral
      if (specs.literal.length > 0) loads.push({ file, specifiers: specs.literal })
    }
    if (!readsAsTest(file) && exports.length > 0) declared.push({ file, exports })
  }
  // G4-10: `X.A` on a named import X reads A when any file declares `export * as X` (the self-namespace form).
  for (const { file, members, seen } of memberReadsAny)
    for (const [ns, set] of members)
      if (namespaceExportsAny.has(ns))
        for (const member of set) {
          if (seen.has(member)) continue
          seen.add(member)
          const list = readers.get(member)
          if (list) list.push(file)
          else readers.set(member, [file])
        }
  // No module resolution: `X.A` on a named import X binds A when any file declares `export * as X`.
  for (const { file, members } of memberReads)
    for (const [ns, set] of members) if (namespaceExports.has(ns)) for (const member of set) bind(member, file)
  const wholeReaders = new Map<string, Set<string>>() // declaring file -> files reading it whole
  const addWhole = (target: string, file: string) => {
    const set = wholeReaders.get(target)
    if (set) set.add(file)
    else wholeReaders.set(target, new Set([file]))
  }
  for (const { file, target, name } of wholeBySpec)
    if (name === undefined) addWhole(target, file)
    else for (const ns of nsTargets.get(key(target, name)) ?? []) addWhole(ns, file)
  const rows: ExportRow[] = []
  for (const { file, exports } of declared) {
    const wholes = [...(wholeReaders.get(file) ?? [])].filter((other) => other !== file)
    const once = new Set<string>()
    for (const e of exports) {
      if (once.has(e.name)) continue // overloads and declaration merging: one export per (file, name)
      once.add(e.name)
      let prodReaders = 0
      let testReaders = 0
      const named = readers.get(e.name) ?? []
      for (const other of new Set([...named, ...wholes])) {
        if (other === file) continue
        if (readsAsTest(other)) testReaders++
        else prodReaders++
      }
      const prodBindings = [
        ...new Set([...(binders.get(e.name) ?? []), ...wholes.filter((other) => !readsAsTest(other))]),
      ].filter((other) => other !== file).length
      rows.push({
        ...e,
        marked: exports.some((x) => x.name === e.name && x.marked),
        file,
        prodReaders,
        testReaders,
        prodBindings,
        generated: GENERATED.test(file),
      })
    }
  }
  const harness = new Map<string, HarnessImport>()
  for (const { file, specifiers } of loads)
    for (const specifier of specifiers) {
      if (file === HARNESS_IMPORT_EXCEPTION.file && specifier === HARNESS_IMPORT_EXCEPTION.specifier) continue
      const target = resolveSpecifier(file, specifier, trackedSet, aliases)
      if (target === undefined) unresolved++
      else if (target !== "bare" && isHarness(target) && !STORYBOOK.test(target))
        harness.set(key(file, specifier), { file, specifier })
    }
  const harnessImports = [...harness.values()].sort((a, b) =>
    a.file === b.file ? (a.specifier < b.specifier ? -1 : 1) : a.file < b.file ? -1 : 1,
  )
  return { files: scanned, rows, keptByName, harnessImports, unresolved }
}

const key = (file: string, name: string) => `${file}\0${name}`

/**
 * Read N9-085. Entries are `{ file, name }`, sorted by file then name.
 * @internal test seam
 */
export function loadBaseline(repo: string): BaselineEntry[] {
  const parsed = JSON.parse(readFileSync(path.join(repo, BASELINE_FILE), "utf8")) as { entries: BaselineEntry[] }
  return parsed.entries
}

/**
 * Run the guard. `replace` maps a tracked path to another file read in its place (N9-102's mutation case uses a
 * temp copy of one source file, so the working tree is never edited).
 * @internal test seam
 */
export function checkExports(opts: {
  repo: string
  baseline: readonly BaselineEntry[]
  replace?: Readonly<Record<string, string>>
}): CheckResult {
  return runGuard(opts).result
}

/**
 * `checkExports` plus the number of production files that keep name matching (console line of N10-115) and the number
 * of import specifiers the harness check could not resolve (console line of N10-117).
 */
function runGuard(opts: {
  repo: string
  baseline: readonly BaselineEntry[]
  replace?: Readonly<Record<string, string>>
}): { result: CheckResult; keptByName: number; unresolved: number } {
  const { files, rows, keptByName, harnessImports, unresolved } = scan(opts.repo, opts.replace ?? {})
  const listed = new Set(opts.baseline.map((b) => key(b.file, b.name)))
  const open = rows.filter((r) => r.prodReaders === 0)
  let byMarker = 0
  let byBaseline = 0
  let byGenerated = 0
  let byFramework = 0
  const unexplained: Unexplained[] = []
  const unmarkedOpen = new Set<string>()
  for (const r of open) {
    if (r.generated) {
      byGenerated++
      continue
    }
    if (r.marked) {
      byMarker++
      continue
    }
    unmarkedOpen.add(key(r.file, r.name))
    if (listed.has(key(r.file, r.name))) {
      byBaseline++
      continue
    }
    if (FRAMEWORK_FILE.test(r.file) || FRAMEWORK_EXPORTS[r.file]?.includes(r.name)) {
      byFramework++
      continue
    }
    unexplained.push({ file: r.file, line: r.line, name: r.name, testReaders: r.testReaders })
  }
  // B10-09 (row 71, N10-115): a baseline entry stays held while it is an unmarked export that no production file binds
  // by import, so a same-named local in an unrelated file no longer makes it stale. It is stale when it is no longer an
  // unmarked export of its file, or when it gained an import-binding production reader. An entry with no production
  // reader at all stays held (`unmarkedOpen`), so pruning a stale entry never turns it into an unexplained export.
  const held = new Set(unmarkedOpen)
  for (const r of rows) if (!r.generated && !r.marked && r.prodBindings === 0) held.add(key(r.file, r.name))
  const stale = opts.baseline.filter((b) => !held.has(key(b.file, b.name)))
  unexplained.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.name.localeCompare(b.name))
  // B10-05 (report-only, C19 D-1): production readers exist, but none of them binds the export by import.
  const nameOnly: NameOnly[] = rows
    .filter((r) => r.prodReaders > 0 && r.prodBindings === 0 && !r.generated && !r.marked)
    .filter((r) => !listed.has(key(r.file, r.name)))
    .map((r) => ({ file: r.file, line: r.line, name: r.name, prodReaders: r.prodReaders }))
    .sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line || a.name.localeCompare(b.name))
  return {
    result: {
      files,
      exports: rows.length,
      withoutProdReader: open.length,
      explainedByMarker: byMarker,
      explainedByBaseline: byBaseline,
      explainedByGenerated: byGenerated,
      explainedByFramework: byFramework,
      unexplained,
      stale,
      nameOnly,
      harnessImports,
    },
    keptByName,
    unresolved,
  }
}

function serializeBaseline(entries: readonly BaselineEntry[], note: string): string {
  const lines = entries.map((e) => `    ${JSON.stringify({ file: e.file, name: e.name })}`)
  return `{\n  "note": ${JSON.stringify(note)},\n  "entries": [\n${lines.join(",\n")}\n  ]\n}\n`
}

if (import.meta.main) {
  const repo = path.resolve(import.meta.dir, "../..")
  const args = new Set(process.argv.slice(2))
  const baseline = loadBaseline(repo)
  const { result, keptByName, unresolved } = runGuard({ repo, baseline })
  if (args.has("--prune-stale") && result.stale.length > 0) {
    // Shrink only: the kept entries are a subset of the file's own entries, in the file's own order.
    const drop = new Set(result.stale.map((s) => key(s.file, s.name)))
    const note = (JSON.parse(readFileSync(path.join(repo, BASELINE_FILE), "utf8")) as { note: string }).note
    writeFileSync(path.join(repo, BASELINE_FILE), serializeBaseline(baseline.filter((b) => !drop.has(key(b.file, b.name))), note))
    console.log(`pruned ${result.stale.length} stale baseline entries`)
  }
  if (args.has("--json")) console.log(JSON.stringify(result, null, 2))
  else {
    console.log(
      `files ${result.files}, exports ${result.exports}, without a production reader ${result.withoutProdReader}: ` +
        `marker ${result.explainedByMarker}, baseline ${result.explainedByBaseline}, generated ${result.explainedByGenerated}, ` +
        `framework entry ${result.explainedByFramework}, ` +
        `unexplained ${result.unexplained.length}; stale baseline entries ${result.stale.length}`,
    )
    console.log(
      `read by name only ${result.nameOnly.length} exports (reported, not failing; ` +
        `name matching kept for ${keptByName} files with dynamic import or require)`,
    )
    for (const n of result.nameOnly) console.log(`read by name only ${n.file}:${n.line} ${n.name}`)
    for (const u of result.unexplained)
      console.log(`unexplained ${u.file}:${u.line} ${u.name} (${u.testReaders ? `test readers ${u.testReaders}` : "no outside reader"})`)
    for (const s of result.stale) console.log(`stale ${s.file} ${s.name}`)
    // N10-116 (row 71): only after at least one stale line.
    if (result.stale.length > 0) console.log("--prune-stale removes these stale entries (the baseline only shrinks).")
    // N10-117 (row 77, B10-13).
    for (const h of result.harnessImports) console.log(`production file imports a harness ${h.file} -> ${h.specifier}`)
    console.log(`import specifiers not resolved ${unresolved} (not checked)`)
  }
  const pruned = args.has("--prune-stale") ? 0 : result.stale.length
  process.exit(result.unexplained.length > 0 || pruned > 0 || result.harnessImports.length > 0 ? 1 : 0)
}
