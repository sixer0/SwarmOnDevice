// Source lints U-LINT-01..U-LINT-03 (AC-02, AC-33, AC-36, AC-37, AC-39, AC-42), the 1.3.5
// pane action lint T-SEC-09 (row 41, sole writer of this file for 1.3.5) and the
// rendered-tree half of U-I18N-02 ("no ^office\. string on screen").
import { afterEach, describe, expect, test } from "bun:test"
import { Glob } from "bun"
import { OFFICE_JS_URL, OFFICE_PANE_CSP } from "../constants"
import "./solid-test"

const { mount, settle } = await import("./harness")

const pkg = `${import.meta.dir}/../..`
const src = `${pkg}/src`

// Product source only: tests, fixtures and the test harness are excluded.
async function product() {
  const files = await Array.fromAsync(new Glob("**/*.{ts,tsx}").scan({ cwd: src }))
  const kept = files.filter((file) => !/\.test\.tsx?$|\.fixture\.ts$|views\/(harness\.tsx|solid-test\.ts)$|api\/fake-bridge\.ts$|state\/test-store\.ts$/.test(file))
  return Promise.all(
    kept.map(async (file) => ({ file, code: (await Bun.file(`${src}/${file}`).text()).replace(/^\s*\/\/.*$/gm, "") })),
  )
}

const offenders = (files: { file: string; code: string }[], pattern: RegExp, allowed: string[] = []) =>
  files.filter((entry) => pattern.test(entry.code) && !allowed.includes(entry.file)).map((entry) => entry.file)

// ---------- 1.3.5 row 41 pane action rules (SEC-9, V-8, AC-XF-8, AC-W-8, AC-UI-7) ----------

// V-8: the one file allowed to assign `Range.formulas` (en-US A1).
const FORMULAS_ALLOWED = ["actions/excel.ts"]
const FORMULAS_ASSIGNMENT = /\.formulas\s*=[^=]/
// Never assigned or called anywhere (AC-XF-8, SEC-23 a).
const FORMULAS_LOCALISED = /\.formulas(Local|R1C1)\s*=[^=]|\bsetArrayFormula\b/
// SEC-9: tokens the pane action code and the formula guard never contain (no other document,
// no file, no network, no dialog, no field or link, no persisted setting).
const ACTION_FORBIDDEN: [string, RegExp][] = [
  ["insertHtml", /\binsertHtml\b/],
  ["insertOoxml", /\binsertOoxml\b/],
  ["insertFileFromBase64", /\binsertFileFromBase64\b/],
  ["insertWorksheetsFromBase64", /\binsertWorksheetsFromBase64\b/],
  ["createDocument", /\bcreateDocument\b/],
  ["getFileAsync", /\bgetFileAsync\b/],
  ["hyperlink assignment", /\.hyperlink\s*=[^=]/],
  ["insertField", /\binsertField\b/],
  ["formulasLocal", /\bformulasLocal\b/],
  ["formulasR1C1", /\bformulasR1C1\b/],
  ["setArrayFormula", /\bsetArrayFormula\b/],
  [".save(", /\.save\s*\(/],
  ["settings.", /\bsettings\./],
  ["fetch(", /\bfetch\s*\(/],
  ["XMLHttpRequest", /\bXMLHttpRequest\b/],
  ["WebSocket", /\bWebSocket\b/],
  ["sendBeacon", /\bsendBeacon\b/],
  ["window.open", /\bwindow\.open\b/],
  ["openBrowserWindow", /\bopenBrowserWindow\b/],
  ["displayDialogAsync", /\bdisplayDialogAsync\b/],
]
const isActionCode = (file: string) => file.startsWith("actions/") || file === "excel/formula-guard.ts"
const actionOffenders = (files: { file: string; code: string }[]) =>
  ACTION_FORBIDDEN.flatMap(([token, pattern]) =>
    files.filter((entry) => isActionCode(entry.file) && pattern.test(entry.code)).map((entry) => `${entry.file}: ${token}`),
  )
// AC-UI-7: the activity log and the thread render text only.
const TEXT_ONLY_VIEWS = ["views/activity.tsx", "views/thread.tsx"]
const HTML_SINK = /innerHTML|outerHTML|insertAdjacentHTML/

describe("U-LINT-01 no HTML sinks (SC-40)", () => {
  test("no innerHTML, outerHTML, insertAdjacentHTML, document.write or Solid innerHTML prop", async () => {
    const files = await product()
    expect(files.length).toBeGreaterThan(20)
    expect(offenders(files, /innerHTML|outerHTML|insertAdjacentHTML|document\.write\b|textContent=\{|\binnerText=/)).toEqual([])
  })
})

describe("U-LINT-02 source rules", () => {
  test("no history routing, no formulas assignment, no document.settings", async () => {
    const files = await product()
    expect(offenders(files, /history\.(pushState|replaceState)/)).toEqual([])
    // 1.3.5 row 41 (register V-8, SEC-23 a, AC-XF-8): `Range.formulas` is assigned only in
    // actions/excel.ts (set-formula and the Revert restore); the localised forms nowhere.
    expect(offenders(files, FORMULAS_ASSIGNMENT, FORMULAS_ALLOWED)).toEqual([])
    expect(offenders(files, FORMULAS_LOCALISED)).toEqual([])
    expect(offenders(files, /document\.settings/)).toEqual([])
  })

  test("insertText and values/numberFormat assignments only in the adapter files", async () => {
    const files = await product()
    expect(offenders(files, /\binsertText\s*\(/, ["host/word.ts", "host/memory.ts"])).toEqual([])
    expect(offenders(files, /\.(values|numberFormat)\s*=[^=]/, ["host/excel.ts", "host/memory.ts"])).toEqual([])
  })

  test("index.html loads Office.js from exactly the RC-1 URL", async () => {
    const html = await Bun.file(`${pkg}/index.html`).text()
    const scripts = [...html.matchAll(/<script[^>]*src="([^"]+)"/g)].map((match) => match[1])
    expect(scripts.filter((url) => url!.startsWith("http"))).toEqual([OFFICE_JS_URL])
  })
})

describe("T-SEC-09 pane action lint (1.3.5 row 41: AC-SEC-09, AC-XF-8, AC-W-8, AC-UI-7 lint part)", () => {
  test("actions/** and excel/formula-guard.ts hold none of the SEC-9 tokens", async () => {
    const files = await product()
    expect(files.filter((entry) => isActionCode(entry.file)).length).toBeGreaterThanOrEqual(4)
    expect(actionOffenders(files)).toEqual([])
  })

  test("AC-XF-8: the Range.formulas allow-list names exactly actions/excel.ts, which assigns it", async () => {
    expect(FORMULAS_ALLOWED).toEqual(["actions/excel.ts"])
    const files = await product()
    expect(files.filter((entry) => FORMULAS_ASSIGNMENT.test(entry.code)).map((entry) => entry.file)).toEqual(FORMULAS_ALLOWED)
  })

  test("AC-W-8: Word writes use insertText in host/word.ts only; actions/word.ts holds no insertText or HTML insert", async () => {
    const files = await product()
    const word = files.find((entry) => entry.file === "actions/word.ts")
    expect(word).toBeDefined()
    expect(/\binsertText\s*\(|\binsertHtml\b|\binsertOoxml\b/.test(word!.code)).toBe(false)
  })

  test("AC-UI-7: views/activity.tsx and views/thread.tsx exist and use no innerHTML", async () => {
    const files = await product()
    const views = files.filter((entry) => TEXT_ONLY_VIEWS.includes(entry.file))
    expect(views.map((entry) => entry.file).sort()).toEqual([...TEXT_ONLY_VIEWS].sort())
    expect(offenders(views, HTML_SINK)).toEqual([])
  })

  test("pane CSP unchanged from base 85648d380c (SEC-9)", () => {
    expect(OFFICE_PANE_CSP).toBe(
      "default-src 'self'; script-src 'self' https://officeapis.public.onecdn.static.microsoft; connect-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
    )
  })

  test("every rule fails on a planted offender", () => {
    const planted = (file: string, code: string) => [{ file, code }]
    // SEC-9: each token planted in an action file is found; the same text outside actions/** is not this rule's.
    for (const [token, pattern] of ACTION_FORBIDDEN) {
      const sample =
        token === "hyperlink assignment" ? "range.hyperlink = x" : token.endsWith("(") ? `x ${token}1)` : `x.${token}(1)`
      expect(pattern.test(sample), token).toBe(true)
      expect(actionOffenders(planted("actions/word.ts", sample)), token).toEqual([`actions/word.ts: ${token}`])
      expect(actionOffenders(planted("excel/formula-guard.ts", sample)), token).toEqual([`excel/formula-guard.ts: ${token}`])
      expect(actionOffenders(planted("views/thread.tsx", sample)), token).toEqual([])
    }
    // AC-W-8: an insertHtml planted in actions/word.ts.
    expect(actionOffenders(planted("actions/word.ts", 'p.insertHtml("<b>x</b>", "End")'))).toEqual(["actions/word.ts: insertHtml"])
    // AC-XF-8: formulas assigned outside the allowed file; localised forms anywhere, even in it.
    expect(offenders(planted("actions/runner.ts", "range.formulas = [[f]]"), FORMULAS_ASSIGNMENT, FORMULAS_ALLOWED)).toEqual([
      "actions/runner.ts",
    ])
    expect(offenders(planted("actions/excel.ts", "range.formulas = [[f]]"), FORMULAS_ASSIGNMENT, FORMULAS_ALLOWED)).toEqual([])
    expect(offenders(planted("actions/excel.ts", "range.formulas == x"), FORMULAS_ASSIGNMENT)).toEqual([])
    for (const code of ["range.formulasLocal = x", "range.formulasR1C1 =x", "range.setArrayFormula(f)"])
      expect(offenders(planted("actions/excel.ts", code), FORMULAS_LOCALISED), code).toEqual(["actions/excel.ts"])
    // AC-UI-7: innerHTML in either view.
    for (const file of TEXT_ONLY_VIEWS)
      expect(offenders(planted(file, "<div innerHTML={reply} />"), HTML_SINK)).toEqual([file])
  })
})

describe("U-LINT-03 no secrets in the built pane (AC-39)", () => {
  // Runs over dist/pane after `vite build`; without a build the lint fails (F-6).
  // Secret VALUES are refused. Three NAMES appear by construction and are allowed only in their
  // known non-secret form (M8-05 report, finding F-1): the `swo1_` prefix constant (token format
  // check), the hey-api client's default auth header name, and the generated SDK's header-parameter
  // descriptors `key:"x-swarm-desktop-nonce"` (the pane never sets that header; the bridge strips it).
  // F-6 (C66): a missing or stale dist/pane fails instead of passing with nothing scanned. Stale means older than any
  // pane build input (the list of desktop scripts/check-office-addin-stage.ts PANE_SOURCES).
  test("dist/pane exists and is not older than the pane sources (F-6)", async () => {
    const built = Bun.file(`${pkg}/dist/pane/index.html`)
    expect(await built.exists(), "dist/pane missing: run `bun run build` in packages/office-addin").toBe(true)
    const inputs = [
      ...(await Array.fromAsync(new Glob("{src,public}/**/*").scan({ cwd: pkg }))),
      "index.html",
      "vite.config.ts",
      "package.json",
    ]
    // Test files are not build inputs.
    const stale = inputs
      .filter((file) => !/\.test\.tsx?$/.test(file))
      .filter((file) => Bun.file(`${pkg}/${file}`).lastModified > built.lastModified)
    expect(stale, "dist/pane is older than these sources: run `bun run build` in packages/office-addin").toEqual([])
  })

  test("dist/pane holds no token, Authorization header, desktop nonce or Basic-auth user", async () => {
    const dist = `${pkg}/dist/pane`
    const files = await Array.fromAsync(new Glob("**/*").scan({ cwd: dist })).catch(() => [] as string[])
    expect(files.length, "dist/pane is empty: run `bun run build` in packages/office-addin").toBeGreaterThan(0)
    const found = await Promise.all(
      files.map(async (file) => {
        const text = await Bun.file(`${dist}/${file}`).text()
        // Source maps carry the SDK's source text (types, doc comments); only values are checked there.
        const code = !file.endsWith(".map")
        return [
          // A token value (prefix plus 43 base64url characters), not the prefix constant itself.
          /swo1_[A-Za-z0-9_-]{43}/.test(text) ? `${file}: token` : "",
          /\bBasic [A-Za-z0-9+/=]{8,}/.test(text) ? `${file}: Basic credential` : "",
          /opencode:/.test(text) ? `${file}: basic-auth user` : "",
          code && /x-swarm-desktop-nonce/i.test(text.replaceAll('key:"x-swarm-desktop-nonce"', "")) ? `${file}: nonce` : "",
          code && /Authorization/.test(text.replaceAll('??"Authorization"', "")) ? `${file}: Authorization` : "",
        ].filter(Boolean)
      }),
    )
    expect(found.flat()).toEqual([])
  })
})

describe("U-I18N-02 rendered tree", () => {
  const open: Awaited<ReturnType<typeof mount>>[] = []
  afterEach(() => open.splice(0).forEach((pane) => pane.unmount()))

  test("no rendered text or accessible name is a raw office.* key, in en and id", async () => {
    for (const locale of ["en", "id"] as const) {
      for (const options of [{ noOffice: true }, {}, { token: true }, { token: true, acknowledged: true, readOnly: true }]) {
        const pane = await mount({ ...options, locale })
        open.push(pane)
        await settle()
        const texts = [...pane.container.querySelectorAll("*")].flatMap((el) => [
          ...[...el.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent ?? ""),
          el.getAttribute("aria-label") ?? "",
          el.getAttribute("placeholder") ?? "",
          el.getAttribute("title") ?? "",
        ])
        expect(texts.filter((text) => /^office\./.test(text.trim()))).toEqual([])
      }
    }
  })
})
