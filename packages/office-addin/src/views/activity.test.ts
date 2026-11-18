// Activity log tests (1.3.5 row 45a): AC-UI-1 (T-SEC-06), AC-UI-2 (click-to-select twin), AC-UI-5,
// AC-UI-7 (activity half), AC-TRK-3, AC-VER-4, AC-XV-8 (Revert button), AC-XF-6 (K27/K28),
// AC-RT-3 / T-SEC-20 (K13/K14), AC-F1325-2, AC-REP-2 (target equals result location).
import { afterEach, describe, expect, test } from "bun:test"
import "./solid-test"
import type { RunnerActivity } from "../actions/runner"
import { OFFICE_ACTION_ERROR_CODES, type OfficeActionId, type OfficeActionResult } from "../constants"
import type { OfficeActionRequest } from "../state/stream"

// This file loads before ./solid-test registers its rewrite, so take the browser build of
// solid-js/web by path, as solid-test.ts maps it (the server build has no render).
const solidWeb = Bun.resolveSync("solid-js/web", process.cwd())
const { render } = (await import(
  solidWeb.slice(0, solidWeb.indexOf("/web/dist/")) + "/web/dist/web.js"
)) as typeof import("solid-js/web")
const { I18nProvider, createTranslate } = await import("../i18n")
const { ActivityLog, activityLines, officeSelect, refusalReason, selectTarget } = await import("./activity")
const { dict: en } = await import("../i18n/en")
const { dict: idDict } = await import("../i18n/id")
type Props = Parameters<typeof ActivityLog>[0]
type Target = Parameters<typeof officeSelect>[0]

const t = createTranslate("en")
const fill = (template: string, params: Record<string, string | number> = {}) =>
  template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_all, name: string) => String(params[name]))

const mounted: Array<() => void> = []
afterEach(() => mounted.splice(0).forEach((dispose) => dispose()))

const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}

function mount(props: Props, locale: "en" | "id" = "en") {
  const root = document.createElement("div")
  document.body.append(root)
  const dispose = render(() => I18nProvider({ locale, get children() { return ActivityLog(props) } }), root)
  mounted.push(() => {
    dispose()
    root.remove()
  })
  return {
    root,
    lines: () => [...root.querySelectorAll('[data-part="activity-line"]')],
    text: (el: Element | null) => el?.textContent ?? "",
  }
}

const counter = { n: 0 }
function req(action: OfficeActionId, args: Record<string, unknown>): OfficeActionRequest {
  counter.n += 1
  return {
    sessionID: "ses_a",
    requestID: `ofa_${String(counter.n).padStart(26, "0")}`,
    callID: `call_${counter.n}`,
    action,
    args,
    deadline: Date.now() + 60_000,
  }
}
function result(request: OfficeActionRequest, fields: Partial<OfficeActionResult>, status = 204): RunnerActivity {
  return {
    type: "result",
    request,
    status,
    result: { ok: true, action: request.action, requestID: request.requestID, callID: request.callID, ...fields },
  }
}

const wordEdit = (location = 'paragraph 3 ("Scope")', verified = true) => {
  const request = req("office_word_replace", { paragraph: 2, find: "a", replace: "b" })
  return { request, entry: result(request, { verified, location, data: { paragraph: 2, revisionCount: 1 } }) }
}
const excelWrite = (fields: Partial<OfficeActionResult> = {}) => {
  const request = req("office_excel_write_values", { sheet: "My Sheet", address: "B4:B9", values: [[1]] })
  const entry = result(request, {
    verified: true,
    location: "'My Sheet'!B4:B9",
    undoGroup: true,
    snapshotID: "snap-1",
    data: { changed: ["B4"], overwritten: [], forcedText: [] },
    ...fields,
  })
  return { request, entry }
}

describe("AC-UI-1 / T-SEC-06: lines come from the pane's own activity only", () => {
  test("two writes give two lines with locations, whatever the reply says", () => {
    const word = wordEdit()
    const excel = excelWrite()
    const pane = mount({ entries: [word.entry, excel.entry] })
    expect(pane.text(pane.root.querySelector('[data-part="activity-label"]'))).toBe(en["office.activity.label"])
    expect(pane.root.querySelector("section")?.getAttribute("aria-label")).toBe(en["office.activity.label"])
    const lines = pane.lines()
    expect(lines.length).toBe(2)
    expect(lines.map((line) => line.getAttribute("data-kind"))).toEqual(["wordEdited", "excelWritten"])
    expect(pane.text(lines[0])).toBe(
      `${fill(en["office.activity.wordEdited"], { target: 'paragraph 3 ("Scope")' })} · ${en["office.activity.verified"]}`,
    )
    expect(pane.text(lines[1].querySelector('[data-part="activity-select"], [data-part="activity-text"]'))).toContain(
      fill(en["office.activity.excelWritten"], { target: "'My Sheet'!B4:B9" }),
    )
  })

  test("K04 read, K07 formula, one line per request, first-seen order", () => {
    const read = req("office_excel_read", { sheet: "Sheet1", address: "A1:F200" })
    const formula = req("office_excel_set_formula", { sheet: "Sheet1", address: "B2", formulas: [["=1"]] })
    const lines = activityLines(
      [
        result(read, { location: "Sheet1!A1:F200", data: { cells: [] } }),
        result(formula, { location: "Sheet1!B2", verified: true, snapshotID: "snap-2", spilled: [] }),
      ],
      t,
    )
    expect(lines.map((line) => [line.kind, line.text, line.details])).toEqual([
      ["read", fill(en["office.activity.read"], { target: "Sheet1!A1:F200" }), []],
      ["formulaSet", fill(en["office.activity.formulaSet"], { target: "Sheet1!B2" }), [en["office.activity.verified"]]],
    ])
  })

  test("K10 / K11 overwritten count uses the .one form for 1", () => {
    const one = excelWrite({ data: { changed: ["B4"], overwritten: ["B4"], forcedText: [] } })
    const three = excelWrite({ data: { changed: ["B4"], overwritten: ["B4", "B5", "B6"], forcedText: [] } })
    const lines = activityLines([one.entry, three.entry], t)
    expect(lines[0].details).toEqual([en["office.activity.verified"], fill(en["office.activity.overwritten.one"], { count: 1 })])
    expect(lines[1].details).toEqual([en["office.activity.verified"], fill(en["office.activity.overwritten"], { count: 3 })])
  })
})

describe("AC-TRK-3 / AC-REP-2: the line target is the result location string", () => {
  test("K05 names exactly result.location (Word) and the quoted Excel form", () => {
    const word = wordEdit('paragraph 12 ("Annex B — terms and conditions of t")')
    const excel = excelWrite()
    const lines = activityLines([word.entry, excel.entry], t)
    expect(lines[0].target).toBe('paragraph 12 ("Annex B — terms and conditions of t")')
    expect(lines[0].text).toBe(fill(en["office.activity.wordEdited"], { target: lines[0].target }))
    expect(lines[1].target).toBe("'My Sheet'!B4:B9")
  })

  test("without a location the runner's requestTarget form is used", () => {
    const request = req("office_excel_write_values", { sheet: "My Sheet", address: "B4", values: [[1]] })
    const [line] = activityLines([result(request, { ok: false, code: "OFFICE_SHEET_NOT_FOUND", verified: false })], t)
    expect(line.target).toBe("'My Sheet'!B4")
  })
})

describe("AC-VER-4: verified false gives K09 from the pane result", () => {
  test("Word and Excel", () => {
    const word = wordEdit('paragraph 3 ("Scope")', false)
    const excel = excelWrite({ verified: false })
    const pane = mount({ entries: [word.entry, excel.entry] })
    const warnings = [...pane.root.querySelectorAll('[data-part="activity-warning"]')].map((el) => el.textContent)
    expect(warnings).toEqual([
      fill(en["office.activity.notVerified"], { target: 'paragraph 3 ("Scope")' }),
      fill(en["office.activity.notVerified"], { target: "'My Sheet'!B4:B9" }),
    ])
    expect(pane.root.querySelectorAll('[data-part="activity-detail"]').length).toBe(0)
  })
})

describe("AC-UI-5: refusal mapping table", () => {
  const mapped: Record<string, string> = {
    OFFICE_FORMULA_REFUSED: "office.reason.formulaRefused",
    OFFICE_WOULD_OVERWRITE_FORMULA: "office.reason.wouldOverwriteFormula",
    OFFICE_ANCHOR_NOT_FOUND: "office.reason.anchorNotFound",
    OFFICE_ANCHOR_AMBIGUOUS: "office.reason.anchorAmbiguous",
    OFFICE_TRACKING_UNAVAILABLE: "office.reason.trackingUnavailable",
    OFFICE_DOCUMENT_READ_ONLY: "office.reason.readOnly",
  }
  for (const locale of ["en", "id"] as const) {
    test(`every result code (${locale})`, () => {
      const tr = createTranslate(locale)
      const strings = { ...en, ...(locale === "id" ? idDict : {}) } as Record<string, string>
      for (const code of OFFICE_ACTION_ERROR_CODES) {
        const expected = mapped[code] ? strings[mapped[code]] : fill(strings["office.reason.other"], { code })
        expect([code, refusalReason(code, tr)]).toEqual([code, expected])
      }
      expect(OFFICE_ACTION_ERROR_CODES).toContain("OFFICE_NOT_OFFICE_SESSION")
    })
  }

  test("a refused line renders K12 with the reason and its location", () => {
    const request = req("office_word_replace", { paragraph: 4, find: "x", replace: "y" })
    const pane = mount({
      entries: [result(request, { ok: false, code: "OFFICE_ANCHOR_NOT_FOUND", verified: false, message: "m" })],
    })
    const line = pane.lines()[0]
    expect(line.getAttribute("data-kind")).toBe("refused")
    expect(pane.text(line.querySelector('[data-part="activity-target"]'))).toBe("paragraph 5 · ")
    expect(pane.text(line.querySelector('[data-part="activity-text"]'))).toBe(
      fill(en["office.activity.refused"], { reason: en["office.reason.anchorNotFound"] }),
    )
    expect(line.querySelector('[data-control="activity-revert"]')).toBeNull()
  })
})

describe("AC-XF-6: spill lines", () => {
  test("K27 names the spilled range, K28 when the spill API is missing, nothing for no spill", () => {
    const make = (spilled: string[] | null | undefined) => {
      const request = req("office_excel_set_formula", { sheet: "Sheet1", address: "B2", formulas: [["=SEQUENCE(5)"]] })
      return result(request, { location: "Sheet1!B2", verified: true, snapshotID: "snap-3", spilled })
    }
    const lines = activityLines([make(["B3:B6"]), make(null), make([])], t)
    expect(lines[0].details).toEqual([en["office.activity.verified"], fill(en["office.activity.spilled"], { target: "B3:B6" })])
    expect(lines[1].details).toEqual([en["office.activity.verified"], en["office.activity.spillUnknown"]])
    expect(lines[2].details).toEqual([en["office.activity.verified"]])
  })
})

describe("AC-RT-3 / T-SEC-20: K13 and K14", () => {
  test("a write posted after Stop (410) is one K13 line naming the location", () => {
    const excel = excelWrite()
    const late: RunnerActivity = { type: "appliedAfterStop", request: excel.request, target: "'My Sheet'!B4:B9" }
    const pane = mount({
      entries: [{ ...excel.entry, status: 410 } as RunnerActivity, late],
      onRevert: async () => ({ ok: true }),
    })
    expect(pane.lines().length).toBe(1)
    expect(pane.lines()[0].getAttribute("data-kind")).toBe("appliedAfterStop")
    expect(pane.text(pane.lines()[0].querySelector('[data-part="activity-text"]'))).toBe(
      fill(en["office.activity.appliedAfterStop"], { target: "'My Sheet'!B4:B9" }),
    )
    // still revertable: the change is in the workbook
    expect(pane.lines()[0].querySelector('[data-control="activity-revert"]')).not.toBeNull()
  })

  test("a queued action cancelled before it ran is K14", () => {
    const request = req("office_word_delete", { paragraph: 7, find: "z" })
    const pane = mount({ entries: [{ type: "cancelled", request, target: "paragraph 8" }] })
    expect(pane.lines()[0].getAttribute("data-kind")).toBe("cancelled")
    expect(pane.text(pane.lines()[0])).toBe(fill(en["office.activity.cancelled"], { target: "paragraph 8" }))
  })

  test("Indonesian texts", () => {
    const request = req("office_word_delete", { paragraph: 7, find: "z" })
    const pane = mount({ entries: [{ type: "cancelled", request, target: "paragraph 8" }] }, "id")
    expect(pane.text(pane.lines()[0])).toBe(fill(idDict["office.activity.cancelled"], { target: "paragraph 8" }))
    expect(pane.root.querySelector("section")?.getAttribute("aria-label")).toBe(idDict["office.activity.label"])
  })
})

describe("AC-F1325-2: the log does not depend on reply text", () => {
  test("entries of an empty turn still render; no entries render nothing", () => {
    const filled = mount({ entries: [wordEdit().entry] })
    expect(filled.lines().length).toBe(1)
    const empty = mount({ entries: [] })
    expect(empty.root.innerHTML).toBe("")
  })
})

describe("AC-UI-7 (activity half): untrusted strings render as text", () => {
  test("a location holding markup and markdown image syntax stays text", () => {
    const hostile = '<img src=http://x> ![x](http://x) <a href="http://x">y</a>'
    const request = req("office_excel_write_values", { sheet: hostile, address: "A1", values: [[1]] })
    const pane = mount({
      entries: [
        result(request, { location: hostile, verified: false, snapshotID: "snap-9" }),
        result(req("office_word_replace", { paragraph: 0, find: "a", replace: "b" }), {
          ok: false,
          code: "OFFICE_API_ERROR",
          message: hostile,
          verified: false,
        }),
      ],
      onSelect: () => undefined,
      onRevert: async () => ({ ok: true }),
    })
    expect(pane.root.querySelectorAll("img, a, script, iframe").length).toBe(0)
    expect(pane.root.textContent).toContain(hostile)
  })

  test("source uses no HTML sink", async () => {
    const source = await Bun.file(new URL("./activity.tsx", import.meta.url)).text()
    expect(/innerHTML|outerHTML|insertAdjacentHTML|document\.write\b|textContent=\{|\binnerText=/.test(source)).toBe(false)
  })
})

// --- AC-UI-2: click-to-select. The Office.js port (`officeSelect`, over a fake Word/Excel object
// model that applies select() by its own rules) and a recording twin receive the same target and
// end with the same selection.
type Selection = { host: "Word"; paragraph: number } | { host: "Excel"; sheet: string; address: string; active: string }

function fakeOffice(doc: { paragraphs: number; sheets: string[] }) {
  const state: { selection?: Selection; syncs: number } = { syncs: 0 }
  const g = globalThis as Record<string, unknown>
  g.Word = {
    run: async (fn: (context: unknown) => Promise<unknown>) => {
      const loaded = { items: undefined as unknown[] | undefined }
      const items = Array.from({ length: doc.paragraphs }, (_, index) => ({
        select: () => (state.selection = { host: "Word", paragraph: index }),
      }))
      const paragraphs = {
        load: (what: string) => {
          if (what !== "items") throw new Error("unexpected load " + what)
          loaded.items = items
        },
        get items() {
          if (!loaded.items) throw new Error("PropertyNotLoaded")
          return loaded.items
        },
      }
      return fn({ document: { body: { paragraphs } }, sync: async () => void state.syncs++ })
    },
  }
  g.Excel = {
    run: async (fn: (context: unknown) => Promise<unknown>) =>
      fn({
        workbook: {
          worksheets: {
            getItemOrNullObject: (name: string) => ({
              isNullObject: !doc.sheets.includes(name),
              getRange: (address: string) => ({
                select: () => (state.selection = { host: "Excel", sheet: name, address, active: name }),
              }),
            }),
          },
        },
        sync: async () => void state.syncs++,
      }),
  }
  return state
}

function twin() {
  const state: { selection?: Selection } = {}
  const select = (target: Target) => {
    state.selection = target.host === "Word" ? target : { ...target, active: target.sheet }
    return true
  }
  return { state, select }
}

afterEach(() => {
  const g = globalThis as Record<string, unknown>
  delete g.Word
  delete g.Excel
})

describe("AC-UI-2: clicking a line selects its location (twin test)", () => {
  test("Word write selects the post-edit paragraph; Excel selects the range on the named sheet", async () => {
    const insert = req("office_word_insert_paragraph", { after: 4, text: "new" })
    const word = result(insert, { verified: true, location: "paragraph 6", data: { paragraph: 5, revisionCount: 2 } })
    const excel = excelWrite()
    for (const run of ["office", "twin"] as const) {
      const office = fakeOffice({ paragraphs: 9, sheets: ["Sheet1", "My Sheet"] })
      const mirror = twin()
      const seen: Target[] = []
      const pane = mount({
        entries: [word, excel.entry],
        onSelect: (target) => {
          seen.push(target)
          return run === "office" ? officeSelect(target) : mirror.select(target)
        },
      })
      const buttons = [...pane.root.querySelectorAll<HTMLButtonElement>('[data-part="activity-select"]')]
      expect(buttons.length).toBe(2)
      buttons[0].click()
      await settle()
      const afterWord = run === "office" ? office.selection : mirror.state.selection
      expect(afterWord).toEqual({ host: "Word", paragraph: 5 })
      buttons[1].click()
      await settle()
      const afterExcel = run === "office" ? office.selection : mirror.state.selection
      expect(afterExcel).toEqual({ host: "Excel", sheet: "My Sheet", address: "B4:B9", active: "My Sheet" })
      expect(seen).toEqual([
        { host: "Word", paragraph: 5 },
        { host: "Excel", sheet: "My Sheet", address: "B4:B9" },
      ])
      mounted.splice(0).forEach((dispose) => dispose())
    }
  })

  test("targets from args: refused and cancelled Word lines, word_read, outline has none", () => {
    const outline = req("office_read_outline", {})
    expect(selectTarget(outline)).toBeUndefined()
    expect(selectTarget(req("office_word_read", { from: 3, to: 9 }))).toEqual({ host: "Word", paragraph: 3 })
    expect(selectTarget(req("office_word_delete", { paragraph: 7, find: "z" }))).toEqual({ host: "Word", paragraph: 7 })
    expect(selectTarget(req("office_word_insert_paragraph", { after: -1, text: "t" }))).toEqual({ host: "Word", paragraph: 0 })
    expect(selectTarget(req("office_excel_read", { sheet: "S", address: "A1" }))).toEqual({
      host: "Excel",
      sheet: "S",
      address: "A1",
    })
    const pane = mount({ entries: [result(outline, { location: "outline", data: {} })], onSelect: () => undefined })
    expect(pane.root.querySelector('[data-part="activity-select"]')).toBeNull()
  })

  test("officeSelect: a missing paragraph or sheet resolves false and selects nothing; a throw is contained", async () => {
    const office = fakeOffice({ paragraphs: 2, sheets: ["Sheet1"] })
    expect(await officeSelect({ host: "Word", paragraph: 5 })).toBe(false)
    expect(await officeSelect({ host: "Excel", sheet: "Gone", address: "A1" })).toBe(false)
    expect(office.selection).toBeUndefined()
    ;(globalThis as Record<string, unknown>).Word = { run: async () => Promise.reject(new Error("GeneralException")) }
    expect(await officeSelect({ host: "Word", paragraph: 0 })).toBe(false)
  })

  test("without onSelect the line is plain text", () => {
    const pane = mount({ entries: [wordEdit().entry] })
    expect(pane.root.querySelector("button")).toBeNull()
  })
})

describe("AC-XV-8 (UI): Revert button", () => {
  const button = (root: Element) => root.querySelector<HTMLButtonElement>('[data-control="activity-revert"]')

  test("shown only on Excel writes with a snapshot", () => {
    const pane = mount({
      entries: [wordEdit().entry, excelWrite({ snapshotID: undefined }).entry, excelWrite().entry],
      onRevert: async () => ({ ok: true }),
    })
    const lines = pane.lines()
    expect(lines.map((line) => button(line) !== null)).toEqual([false, false, true])
    expect(pane.text(button(lines[2]))).toBe(en["office.activity.revert"])
  })

  test("success: called once with the snapshot id, K16 shown, button gone", async () => {
    const calls: string[] = []
    const gate: { open?: () => void } = {}
    const pane = mount({
      entries: [excelWrite({ snapshotID: "snap-7" }).entry],
      onRevert: (id) => {
        calls.push(id)
        return new Promise((resolve) => (gate.open = () => resolve({ ok: true })))
      },
    })
    button(pane.root)!.click()
    await settle()
    expect(button(pane.root)?.getAttribute("aria-disabled")).toBe("true")
    button(pane.root)!.click()
    await settle()
    expect(calls).toEqual(["snap-7"])
    gate.open!()
    await settle()
    expect(button(pane.root)).toBeNull()
    expect(pane.text(pane.root.querySelector('[data-part="activity-revert-outcome"]'))).toBe(
      fill(en["office.activity.reverted"], { target: "'My Sheet'!B4:B9" }),
    )
  })

  test("stale: K17, nothing else", async () => {
    const pane = mount({ entries: [excelWrite().entry], onRevert: async () => ({ ok: false, code: "OFFICE_REVERT_STALE" }) })
    button(pane.root)!.click()
    await settle()
    expect(pane.text(pane.root.querySelector('[data-part="activity-revert-outcome"]'))).toBe(en["office.activity.revertStale"])
    expect(button(pane.root)).toBeNull()
  })

  test("other refusal and a throw map through K12", async () => {
    const readOnly = mount({
      entries: [excelWrite().entry],
      onRevert: async () => ({ ok: false, code: "OFFICE_DOCUMENT_READ_ONLY" }),
    })
    button(readOnly.root)!.click()
    await settle()
    expect(readOnly.text(readOnly.root.querySelector('[data-part="activity-revert-outcome"]'))).toBe(
      fill(en["office.activity.refused"], { reason: en["office.reason.readOnly"] }),
    )
    const thrown = mount({ entries: [excelWrite().entry], onRevert: () => Promise.reject(new Error("secret")) })
    button(thrown.root)!.click()
    await settle()
    const text = thrown.text(thrown.root.querySelector('[data-part="activity-revert-outcome"]'))
    expect(text).toBe(fill(en["office.activity.refused"], { reason: fill(en["office.reason.other"], { code: "OFFICE_API_ERROR" }) }))
    expect(text).not.toContain("secret")
  })
})
