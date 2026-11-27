// 1.3.5 row 38: Word edits with tracked changes (AC-W-1..4, AC-W-7, AC-TRK-1..2, AC-VER-1,
// AC-SEC-04, AC-SEC-43, AC-SEC-44). Every case runs twice: through the Office.js executor
// (`wordWriteActions`) against a fake Word object model that applies edits by its own rules,
// and through the in-memory twin (`memoryWordEditActions`). Both results, and both documents
// afterwards (text, tracking mode, revision count), must be equal.
import { afterEach, describe, expect, test } from "bun:test"
import { OFFICE_VERIFY_EXCERPT_MAX_CHARS, OFFICE_WORD_FIND_MAX_CHARS } from "../constants"
import { memoryWordEditActions } from "../host/memory"
import { wordWriteActions, type WordActionOutcome, type WordTrackingMode, type WordWriteActions } from "./word"

// ---------- fixture ----------

type OfficeMode = "Off" | "TrackAll" | "TrackMineOnly"
type Fault = "modeIgnored" | "modeThrows" | "untracked" | "drift" | "write"

type Fixture = {
  // Current (reviewed) text of each paragraph; a heading carries its level.
  paragraphs: { text: string; level?: number }[]
  mode?: OfficeMode
  revisions?: number
  styles?: string[]
  readOnly?: boolean
  protection?: string
  fault?: Fault
}

const ALL_SETS = ["1.1", "1.3", "1.4", "1.5", "1.6"]
const MODES: Record<OfficeMode, WordTrackingMode> = { Off: "off", TrackAll: "trackAll", TrackMineOnly: "trackMineOnly" }
const styleOf = (level?: number) => (level ? `Heading ${level}` : "Normal")

// Non-read carriers (SEC-4): each holds a canary that must never reach a result.
const CANARY = "CANARY-NONREAD-7f3a"

// ---------- fake Word object model ----------

type Para = { text: string; style: string; level?: number }
type FakeState = {
  paragraphs: Para[]
  mode: OfficeMode
  revisions: number
  calls: { method: string; text?: string; location?: string }[]
  loads: string[]
  searches: { find: string; options: unknown }[]
  touched: string[]
}

function installWord(fixture: Fixture, sets = ALL_SETS) {
  const state: FakeState = {
    paragraphs: fixture.paragraphs.map((p) => ({ text: p.text, style: styleOf(p.level), level: p.level })),
    mode: fixture.mode ?? "Off",
    revisions: fixture.revisions ?? 0,
    calls: [],
    loads: [],
    searches: [],
    touched: [],
  }
  const queue: (() => void)[] = []
  const later = (step: () => void) => queue.push(step)
  const tracked = () => state.mode === "TrackAll" && fixture.fault !== "untracked"
  const revise = (count: number) => {
    if (tracked()) state.revisions += count
  }
  const drift = (index: number) => {
    if (fixture.fault === "drift" && state.paragraphs[index]) state.paragraphs[index]!.text += " (autocorrected)"
  }
  const mutate = (step: () => void) =>
    later(() => {
      if (fixture.fault === "write") throw Object.assign(new Error(`write failed near ${CANARY}`), { code: "GeneralException" })
      step()
    })
  const forbidden = (name: string) => () => {
    state.calls.push({ method: name })
    throw new Error(`forbidden ${name}`)
  }
  // The k-th (0-based) non-overlapping hit of `find` in paragraph `index`.
  const hitAt = (index: number, find: string, k: number) => {
    let at = -1
    for (let n = 0; n <= k; n++) at = state.paragraphs[index]!.text.indexOf(find, at < 0 ? 0 : at + find.length)
    return at
  }
  // Splits paragraph `index` on "\n" into paragraphs of the same style (Word's paragraph break).
  const split = (index: number) => {
    const p = state.paragraphs[index]!
    const parts = p.text.split("\n")
    state.paragraphs.splice(index, 1, ...parts.map((text) => ({ ...p, text })))
  }
  const range = (index: number, find: string, k: number) => ({
    text: find,
    insertText: (text: string, location: string) => {
      state.calls.push({ method: "insertText", text, location })
      mutate(() => {
        const p = state.paragraphs[index]!
        const at = hitAt(index, find, k)
        p.text = p.text.slice(0, at) + text + p.text.slice(at + find.length)
        revise(text === "" ? 1 : 2)
        drift(index)
      })
      return {}
    },
    delete: () => {
      state.calls.push({ method: "delete" })
      mutate(() => {
        const p = state.paragraphs[index]!
        const at = hitAt(index, find, k)
        p.text = p.text.slice(0, at) + p.text.slice(at + find.length)
        revise(1)
        drift(index)
      })
    },
    insertHtml: forbidden("insertHtml"),
    insertOoxml: forbidden("insertOoxml"),
    insertField: forbidden("insertField"),
  })
  const paragraph = (index: number) => {
    const snapshot = state.paragraphs[index]!
    const target = {
      text: snapshot.text,
      styleBuiltIn: snapshot.level ? `Heading${snapshot.level}` : "Normal",
      tableNestingLevel: 0,
      getReviewedText: (version: string) => {
        const result = { value: "" }
        later(() => (result.value = version === "Current" ? `${state.paragraphs[index]?.text ?? ""}\r` : "ORIGINAL"))
        return result
      },
      search: (find: string, options: unknown) => {
        state.searches.push({ find, options })
        const literal = find.replaceAll("^^", "^")
        const collection = {
          items: [] as object[],
          load: (value?: string) => {
            state.loads.push(`search:${value}`)
            later(() => {
              const count = state.paragraphs[index]!.text.split(literal).length - 1
              collection.items = Array.from({ length: count }, (_, k) => range(index, literal, k))
            })
          },
        }
        return collection
      },
      insertText: (text: string, location: string) => {
        state.calls.push({ method: "insertText", text, location })
        mutate(() => {
          const p = state.paragraphs[index]!
          const before = p.text
          if (location === "Replace") {
            p.text = text
            revise((before === "" ? 0 : 1) + (text === "" ? 0 : 1))
            drift(index)
            return
          }
          p.text = location === "End" ? before + text : text + before
          split(index)
          revise(1)
          drift(location === "End" ? index + 1 : index)
        })
        return {}
      },
      delete: () => {
        state.calls.push({ method: "delete" })
        mutate(() => {
          state.paragraphs.splice(index, 1)
          revise(1)
        })
      },
      getRange: (where: string) => ({
        delete: () => {
          state.calls.push({ method: `delete:${where}` })
          mutate(() => {
            const before = state.paragraphs[index]!.text
            state.paragraphs[index]!.text = ""
            revise(before === "" ? 0 : 1)
          })
        },
      }),
      insertHtml: forbidden("insertHtml"),
      insertOoxml: forbidden("insertOoxml"),
      insertParagraph: forbidden("insertParagraph"),
      insertField: forbidden("insertField"),
      insertContentControl: forbidden("insertContentControl"),
    }
    Object.defineProperty(target, "style", {
      get: () => snapshot.style,
      set: (value: string) => {
        state.calls.push({ method: "style", text: value })
        later(() => {
          state.paragraphs[index]!.style = value
          state.paragraphs[index]!.level = undefined
        })
      },
      enumerable: true,
    })
    return target
  }
  const carrier = (name: string) => ({
    get: () => {
      state.touched.push(name)
      return { items: [{ text: CANARY }], load: () => undefined, text: CANARY }
    },
  })
  const body = {
    get paragraphs() {
      const collection = {
        items: [] as object[],
        load: (value?: string) => {
          state.loads.push(`paragraphs:${value}`)
          later(() => (collection.items = state.paragraphs.map((_, index) => paragraph(index))))
        },
      }
      return collection
    },
    getTrackedChanges: () => {
      const changes = {
        items: [] as object[],
        load: (value?: string) => {
          state.loads.push(`trackedChanges:${value}`)
          later(() => (changes.items = Array.from({ length: state.revisions }, () => ({ type: "Added" }))))
        },
      }
      return changes
    },
  }
  for (const name of ["comments", "footnotes", "endnotes", "shapes", "contentControls", "fields", "inlinePictures"])
    Object.defineProperty(body, name, carrier(`body.${name}`))
  const document = {
    body,
    protectionType: fixture.protection ?? "NoProtection",
    load: (value?: string) => state.loads.push(`document:${value}`),
    getStyles: () => ({
      getByNameOrNullObject: (name: string) => {
        const style = { isNullObject: true, load: (value?: string) => state.loads.push(`style:${value}`) }
        later(() => (style.isNullObject = !(fixture.styles ?? []).includes(name)))
        return style
      },
    }),
  }
  Object.defineProperty(document, "changeTrackingMode", {
    get: () => state.mode,
    set: (value: OfficeMode) => {
      state.calls.push({ method: "changeTrackingMode", text: value })
      later(() => {
        if (fixture.fault === "modeThrows") throw Object.assign(new Error("mode"), { code: "GeneralException" })
        if (fixture.fault !== "modeIgnored") state.mode = value
      })
    },
  })
  for (const name of ["sections", "properties", "customXmlParts", "settings"]) Object.defineProperty(document, name, carrier(`document.${name}`))
  const context = {
    document,
    sync: async () => {
      // A failed step drops the rest of the batch, as a failed Office.js sync does.
      const steps = queue.splice(0)
      for (const step of steps) step()
    },
  }
  Object.assign(globalThis, {
    Office: {
      DocumentMode: { ReadOnly: 0, ReadWrite: 1 },
      context: {
        document: { mode: fixture.readOnly ? 0 : 1 },
        requirements: {
          isSetSupported: (name: string, version: string) =>
            (name === "WordApi" && sets.includes(version)) || (name === "WordApiDesktop" && version === "1.4"),
        },
      },
    },
    Word: { run: (batch: (ctx: typeof context) => Promise<unknown>) => batch(context) },
  })
  return state
}

afterEach(() => {
  Object.assign(globalThis, { Office: undefined, Word: undefined })
})

function memoryOf(fixture: Fixture, sets = ALL_SETS) {
  const tracking = sets.includes("1.4") && sets.includes("1.6")
  return memoryWordEditActions({
    paragraphs: fixture.paragraphs.map((p) => ({ text: p.text, style: styleOf(p.level), level: p.level ?? null, tableLevel: 0 })),
    trackingMode: tracking ? MODES[fixture.mode ?? "Off"] : null,
    trackedChangeCount: tracking ? (fixture.revisions ?? 0) : null,
    readOnly: fixture.readOnly ?? false,
    protected: (fixture.protection ?? "NoProtection") !== "NoProtection",
    styles: sets.includes("1.5") ? (fixture.styles ?? []) : [],
    editFault: fixture.fault,
  })
}

type Outcome = { result: WordActionOutcome; texts: string[]; mode: WordTrackingMode; revisions: number; fake: FakeState }

// Runs one action on both twins; asserts equal results and equal documents afterwards.
async function twin(fixture: Fixture, call: (actions: WordWriteActions) => Promise<WordActionOutcome>, sets = ALL_SETS): Promise<Outcome> {
  const fake = installWord(fixture, sets)
  const result = await call(wordWriteActions())
  const memory = memoryOf(fixture, sets)
  expect(await call(memory)).toEqual(result)
  const texts = fake.paragraphs.map((p) => p.text)
  expect(memory.doc.paragraphs.map((p) => p.text)).toEqual(texts)
  const tracking = sets.includes("1.4") && sets.includes("1.6")
  if (tracking) {
    expect(memory.doc.trackingMode).toBe(MODES[fake.mode])
    expect(memory.doc.trackedChangeCount).toBe(fake.revisions)
  }
  return { result, texts, mode: MODES[fake.mode], revisions: fake.revisions, fake }
}

const DOC: Fixture = {
  paragraphs: [
    { text: "Annual report", level: 1 },
    { text: "Sales rose by 5 percent in 2025." },
    { text: "Costs", level: 2 },
    { text: "The cost was low, the cost was stable." },
    { text: "Closing words." },
  ],
  mode: "Off",
  revisions: 2,
  styles: ["Normal", "Heading 2", "Quote"],
}
const TEXTS = DOC.paragraphs.map((p) => p.text)

// A refusal leaves the text, the tracking mode and the revision count as they were.
function unchanged(outcome: Outcome, fixture = DOC) {
  expect(outcome.texts).toEqual(fixture.paragraphs.map((p) => p.text))
  expect(outcome.mode).toBe(MODES[fixture.mode ?? "Off"])
  expect(outcome.revisions).toBe(fixture.revisions ?? 0)
}

const refused = (outcome: Outcome, action: string, code: string) => {
  expect(outcome.result).toMatchObject({ ok: false, action, code, verified: false })
  expect(outcome.result.message!.length).toBeLessThanOrEqual(300)
  expect(outcome.result.data).toBeUndefined()
}

// ---------- AC-W-1 ----------

describe("AC-W-1 office_word_replace", () => {
  test("one hit: ok, verified, excerpts, post-edit paragraph, revisionCount; only that paragraph changes", async () => {
    const outcome = await twin(DOC, (a) => a.replace({ paragraph: 1, find: "5 percent", replace: "7 percent" }))
    expect(outcome.result).toEqual({
      ok: true,
      action: "office_word_replace",
      verified: true,
      location: 'paragraph 2 ("Annual report")',
      data: {
        before: "Sales rose by 5 percent in 2025.",
        after: "Sales rose by 7 percent in 2025.",
        paragraph: 1,
        revisionCount: 4,
      },
    })
    expect(outcome.texts).toEqual(TEXTS.with(1, "Sales rose by 7 percent in 2025."))
    expect(outcome.fake.calls.filter((c) => c.method === "insertText")).toEqual([
      { method: "insertText", text: "7 percent", location: "Replace" },
    ])
  })

  test("whole: true with an exact expect replaces the paragraph", async () => {
    const outcome = await twin(DOC, (a) =>
      a.replace({ paragraph: 4, whole: true, expect: "Closing words.", replace: "Final words." }),
    )
    expect(outcome.result).toMatchObject({ ok: true, verified: true, data: { before: "Closing words.", after: "Final words.", paragraph: 4 } })
    expect(outcome.texts).toEqual(TEXTS.with(4, "Final words."))
  })

  test("an empty replace deletes the hit (a tracked deletion)", async () => {
    const outcome = await twin(DOC, (a) => a.replace({ paragraph: 1, find: " in 2025", replace: "" }))
    expect(outcome.result).toMatchObject({ ok: true, verified: true, data: { after: "Sales rose by 5 percent.", revisionCount: 3 } })
  })
})

// ---------- AC-W-2 ----------

describe("AC-W-2 anchor refusals leave the document unchanged", () => {
  test("0 hits: OFFICE_ANCHOR_NOT_FOUND", async () => {
    const outcome = await twin(DOC, (a) => a.replace({ paragraph: 1, find: "9 percent", replace: "x" }))
    refused(outcome, "office_word_replace", "OFFICE_ANCHOR_NOT_FOUND")
    unchanged(outcome)
  })

  test("2 hits without occurrence: OFFICE_ANCHOR_AMBIGUOUS", async () => {
    const outcome = await twin(DOC, (a) => a.replace({ paragraph: 3, find: "cost", replace: "price" }))
    refused(outcome, "office_word_replace", "OFFICE_ANCHOR_AMBIGUOUS")
    unchanged(outcome)
  })

  test("occurrence 2 replaces the second hit only", async () => {
    const outcome = await twin(DOC, (a) => a.replace({ paragraph: 3, find: "cost", replace: "price", occurrence: 2 }))
    expect(outcome.result).toMatchObject({ ok: true, verified: true })
    expect(outcome.texts[3]).toBe("The cost was low, the price was stable.")
  })

  test("occurrence past the hits: OFFICE_ANCHOR_NOT_FOUND", async () => {
    const outcome = await twin(DOC, (a) => a.replace({ paragraph: 3, find: "cost", replace: "price", occurrence: 3 }))
    refused(outcome, "office_word_replace", "OFFICE_ANCHOR_NOT_FOUND")
    unchanged(outcome)
  })

  test("whole: true with a wrong expect: OFFICE_ANCHOR_NOT_FOUND", async () => {
    for (const call of [
      (a: WordWriteActions) => a.replace({ paragraph: 4, whole: true, expect: "Closing words", replace: "x" }),
      (a: WordWriteActions) => a.delete({ paragraph: 4, whole: true, expect: "closing words." }),
    ]) {
      const outcome = await twin(DOC, call)
      expect(outcome.result).toMatchObject({ ok: false, code: "OFFICE_ANCHOR_NOT_FOUND", verified: false })
      unchanged(outcome)
    }
  })

  test("index outside 0..paragraphCount-1, or after outside -1..: OFFICE_PARAGRAPH_OUT_OF_RANGE", async () => {
    for (const call of [
      (a: WordWriteActions) => a.replace({ paragraph: 5, find: "x", replace: "y" }),
      (a: WordWriteActions) => a.delete({ paragraph: 9, find: "x" }),
      (a: WordWriteActions) => a.insertParagraph({ after: 5, text: "x" }),
    ]) {
      const outcome = await twin(DOC, call)
      expect(outcome.result).toMatchObject({ ok: false, code: "OFFICE_PARAGRAPH_OUT_OF_RANGE", verified: false })
      unchanged(outcome)
    }
  })

  test("a caret in find is searched literally (^^), so Word codes such as ^p are never used", async () => {
    const fixture: Fixture = { ...DOC, paragraphs: [{ text: "Use 2^p here." }] }
    const outcome = await twin(fixture, (a) => a.replace({ paragraph: 0, find: "2^p", replace: "2 to the p" }))
    expect(outcome.result).toMatchObject({ ok: true, verified: true })
    expect(outcome.fake.searches).toEqual([{ find: "2^^p", options: { matchCase: true, matchWildcards: false } }])
  })
})

// ---------- AC-W-3 ----------

describe("AC-W-3 office_word_insert_paragraph", () => {
  test("after N inserts one paragraph at N+1 and returns it", async () => {
    const outcome = await twin(DOC, (a) => a.insertParagraph({ after: 1, text: "Margins held." }))
    expect(outcome.result).toEqual({
      ok: true,
      action: "office_word_insert_paragraph",
      verified: true,
      location: 'paragraph 3 ("Annual report")',
      data: { paragraph: 2, revisionCount: 3 },
    })
    expect(outcome.texts).toEqual([...TEXTS.slice(0, 2), "Margins held.", ...TEXTS.slice(2)])
  })

  test("after -1 inserts at the start of the body", async () => {
    const outcome = await twin(DOC, (a) => a.insertParagraph({ after: -1, text: "Draft" }))
    expect(outcome.result).toMatchObject({ ok: true, verified: true, location: "paragraph 1", data: { paragraph: 0 } })
    expect(outcome.texts).toEqual(["Draft", ...TEXTS])
  })

  test("an existing style is applied to the new paragraph", async () => {
    const outcome = await twin(DOC, (a) => a.insertParagraph({ after: 4, text: "A quote.", style: "Quote" }))
    expect(outcome.result).toMatchObject({ ok: true, verified: true, data: { paragraph: 5 } })
    expect(outcome.fake.paragraphs[5]).toMatchObject({ text: "A quote.", style: "Quote" })
  })

  test("a style not in the document: OFFICE_STYLE_NOT_FOUND, nothing inserted", async () => {
    const outcome = await twin(DOC, (a) => a.insertParagraph({ after: 1, text: "x", style: "Fancy" }))
    refused(outcome, "office_word_insert_paragraph", "OFFICE_STYLE_NOT_FOUND")
    unchanged(outcome)
  })
})

// ---------- AC-W-4 ----------

describe("AC-W-4 office_word_delete", () => {
  test("removes the find substring", async () => {
    const outcome = await twin(DOC, (a) => a.delete({ paragraph: 1, find: " by 5 percent" }))
    expect(outcome.result).toEqual({
      ok: true,
      action: "office_word_delete",
      verified: true,
      location: 'paragraph 2 ("Annual report")',
      data: { before: "Sales rose by 5 percent in 2025.", paragraph: 1, revisionCount: 3 },
    })
    expect(outcome.texts[1]).toBe("Sales rose in 2025.")
  })

  test("whole: true with an exact expect removes exactly one paragraph", async () => {
    const outcome = await twin(DOC, (a) => a.delete({ paragraph: 1, whole: true, expect: "Sales rose by 5 percent in 2025." }))
    expect(outcome.result).toMatchObject({ ok: true, verified: true, data: { paragraph: 1, revisionCount: 3 } })
    expect(outcome.texts).toEqual(TEXTS.toSpliced(1, 1))
  })
})

// ---------- AC-W-7 / AC-SEC-44 ----------

describe("AC-W-7 / AC-SEC-44 read-only or protected documents are never written", () => {
  const calls = [
    (a: WordWriteActions) => a.replace({ paragraph: 1, find: "by 5", replace: "by 6" }),
    (a: WordWriteActions) => a.insertParagraph({ after: 0, text: "x" }),
    (a: WordWriteActions) => a.delete({ paragraph: 1, find: "by 5" }),
  ]
  for (const [label, fixture] of [
    ["read-only", { ...DOC, readOnly: true }],
    ["protected (AllowOnlyComments)", { ...DOC, protection: "AllowOnlyComments" }],
    ["protected (AllowOnlyReading)", { ...DOC, protection: "AllowOnlyReading" }],
  ] as const)
    test(`${label}: every write returns OFFICE_DOCUMENT_READ_ONLY`, async () => {
      for (const call of calls) {
        const outcome = await twin(fixture, call)
        expect(outcome.result).toMatchObject({ ok: false, code: "OFFICE_DOCUMENT_READ_ONLY", verified: false })
        unchanged(outcome, fixture)
        expect(outcome.fake.calls).toEqual([])
      }
    })
})

// ---------- AC-TRK-1 ----------

describe("AC-TRK-1 every write is tracked and the prior mode restored", () => {
  for (const mode of ["Off", "TrackAll", "TrackMineOnly"] as const)
    test(`prior mode ${mode}: set to TrackAll for the write, restored after, revision count grows`, async () => {
      const fixture = { ...DOC, mode }
      for (const call of [
        (a: WordWriteActions) => a.replace({ paragraph: 1, find: "by 5", replace: "by 6" }),
        (a: WordWriteActions) => a.insertParagraph({ after: 2, text: "New." }),
        (a: WordWriteActions) => a.delete({ paragraph: 3, find: "low, " }),
      ]) {
        const outcome = await twin(fixture, call)
        expect(outcome.result).toMatchObject({ ok: true, verified: true })
        expect(outcome.mode).toBe(MODES[mode])
        expect(outcome.revisions).toBeGreaterThan(2)
        expect(outcome.result.message).toBeUndefined()
        const modes = outcome.fake.calls.filter((c) => c.method === "changeTrackingMode").map((c) => c.text)
        expect(modes).toEqual(["TrackAll", mode])
        // The write sits between the two mode changes, in the same Word.run.
        const order = outcome.fake.calls.map((c) => c.method)
        expect(order.indexOf("changeTrackingMode")).toBeLessThan(order.findIndex((m) => m === "insertText" || m === "delete"))
      }
    })
})

// ---------- AC-TRK-2 ----------

describe("AC-TRK-2 refuse, never degrade: no untracked edit", () => {
  const calls = [
    (a: WordWriteActions) => a.replace({ paragraph: 1, find: "by 5", replace: "by 6" }),
    (a: WordWriteActions) => a.insertParagraph({ after: 0, text: "x" }),
    (a: WordWriteActions) => a.delete({ paragraph: 1, whole: true, expect: "Sales rose by 5 percent in 2025." }),
  ]

  test("WordApi 1.4 unsupported: OFFICE_TRACKING_UNAVAILABLE, nothing written", async () => {
    for (const call of calls) {
      const outcome = await twin(DOC, call, ["1.1", "1.3", "1.5", "1.6"])
      refused(outcome, outcome.result.action, "OFFICE_TRACKING_UNAVAILABLE")
      expect(outcome.texts).toEqual(TEXTS)
      expect(outcome.fake.calls).toEqual([])
    }
  })

  test("WordApi 1.6 (revision count) unsupported: OFFICE_TRACKING_UNAVAILABLE, nothing written", async () => {
    const outcome = await twin(DOC, calls[0]!, ["1.1", "1.3", "1.4", "1.5"])
    refused(outcome, "office_word_replace", "OFFICE_TRACKING_UNAVAILABLE")
    expect(outcome.texts).toEqual(TEXTS)
  })

  for (const fault of ["modeIgnored", "modeThrows"] as const)
    test(`setting the mode fails (${fault}): OFFICE_TRACKING_UNAVAILABLE, nothing written`, async () => {
      for (const call of calls) {
        const outcome = await twin({ ...DOC, fault }, call)
        refused(outcome, outcome.result.action, "OFFICE_TRACKING_UNAVAILABLE")
        unchanged(outcome)
        expect(outcome.fake.calls.filter((c) => c.method !== "changeTrackingMode")).toEqual([])
      }
    })

  test("no new revision after the write: the edit is undone, OFFICE_TRACKING_UNAVAILABLE", async () => {
    for (const call of calls) {
      const outcome = await twin({ ...DOC, fault: "untracked" }, call)
      refused(outcome, outcome.result.action, "OFFICE_TRACKING_UNAVAILABLE")
      unchanged(outcome)
    }
  })
})

// ---------- AC-VER-1 ----------

describe("AC-VER-1 read-back inside the write", () => {
  test("reviewed text differs from intent: ok true, verified false, expected/actual excerpts", async () => {
    const outcome = await twin({ ...DOC, fault: "drift" }, (a) => a.replace({ paragraph: 1, find: "by 5", replace: "by 6" }))
    expect(outcome.result).toEqual({
      ok: true,
      action: "office_word_replace",
      verified: false,
      location: 'paragraph 2 ("Annual report")',
      data: {
        before: "Sales rose by 5 percent in 2025.",
        after: "Sales rose by 6 percent in 2025. (autocorrected)",
        paragraph: 1,
        revisionCount: 4,
        expected: "Sales rose by 6 percent in 2025.",
        actual: "Sales rose by 6 percent in 2025. (autocorrected)",
      },
    })
  })

  test("an inserted paragraph that reads back differently is verified false", async () => {
    const outcome = await twin({ ...DOC, fault: "drift" }, (a) => a.insertParagraph({ after: 0, text: "New." }))
    expect(outcome.result).toMatchObject({ ok: true, verified: false, data: { expected: "New.", actual: "New. (autocorrected)" } })
  })

  test("the comparison drops the paragraph mark and U+0002 (state/prompt.ts rule)", async () => {
    const fixture: Fixture = { ...DOC, paragraphs: [{ text: "Total\u0002 is 10." }] }
    const outcome = await twin(fixture, (a) => a.replace({ paragraph: 0, find: "10", replace: "12" }))
    expect(outcome.result).toMatchObject({ ok: true, verified: true, data: { before: "Total is 10.", after: "Total is 12." } })
    expect(outcome.texts).toEqual(["Total\u0002 is 12."])
  })

  test("excerpts stay within OFFICE_VERIFY_EXCERPT_MAX_CHARS and show the change", async () => {
    const long = `${"a".repeat(3_000)} TARGET ${"b".repeat(3_000)}`
    const outcome = await twin({ ...DOC, paragraphs: [{ text: long }], fault: "drift" }, (a) =>
      a.replace({ paragraph: 0, find: "TARGET", replace: "DONE" }),
    )
    const data = outcome.result.data as Record<string, string>
    for (const key of ["before", "after", "expected", "actual"]) expect(data[key]!.length).toBeLessThanOrEqual(OFFICE_VERIFY_EXCERPT_MAX_CHARS)
    expect(data.before).toContain("TARGET")
    expect(data.after).toContain("DONE")
  })
})

// ---------- args, errors, SEC-4, SEC-43 ----------

describe("args and errors", () => {
  test("exact keys and caps: OFFICE_INVALID_ARGS before anything is read", async () => {
    for (const call of [
      (a: WordWriteActions) => a.replace({ paragraph: 1, replace: "x" }),
      (a: WordWriteActions) => a.replace({ find: "by 5", replace: "x" }),
      (a: WordWriteActions) => a.replace({ paragraph: 1, find: "by 5", replace: "x", extra: 1 }),
      (a: WordWriteActions) => a.replace({ paragraph: 1, find: "x".repeat(OFFICE_WORD_FIND_MAX_CHARS + 1), replace: "y" }),
      (a: WordWriteActions) => a.replace({ paragraph: 1, find: "5", replace: "two\nparagraphs" }),
      (a: WordWriteActions) => a.replace({ paragraph: 1, find: "by 5", whole: true, expect: "x", replace: "y" }),
      (a: WordWriteActions) => a.replace({ paragraph: 1, find: "by 5", replace: "by 6", occurrence: 0 }),
      (a: WordWriteActions) => a.insertParagraph({ after: -2, text: "x" }),
      (a: WordWriteActions) => a.insertParagraph({ after: 0, text: "" }),
      (a: WordWriteActions) => a.delete({ paragraph: 1, whole: false, expect: "x" }),
      (a: WordWriteActions) => a.delete({ paragraph: -1, find: "by 5" }),
    ]) {
      const outcome = await twin(DOC, call)
      expect(outcome.result).toMatchObject({ ok: false, code: "OFFICE_INVALID_ARGS", verified: false })
      expect(outcome.fake.loads).toEqual([])
    }
  })

  test("a failing write: OFFICE_API_ERROR with the Office code name only, mode restored", async () => {
    const outcome = await twin({ ...DOC, mode: "TrackMineOnly", fault: "write" }, (a) => a.replace({ paragraph: 1, find: "by 5", replace: "by 6" }))
    refused(outcome, "office_word_replace", "OFFICE_API_ERROR")
    expect(outcome.result.message).toContain("GeneralException")
    expect(JSON.stringify(outcome.result)).not.toContain(CANARY)
    unchanged(outcome, { ...DOC, mode: "TrackMineOnly" })
  })

  test("refusal messages carry the location, never document text", async () => {
    const secret = "Confidential merger terms"
    const fixture: Fixture = { ...DOC, paragraphs: [{ text: secret, level: 1 }, { text: `${secret} twice ${secret}` }] }
    for (const call of [
      (a: WordWriteActions) => a.replace({ paragraph: 1, find: "Nope", replace: "x" }),
      (a: WordWriteActions) => a.replace({ paragraph: 1, find: secret, replace: "x" }),
      (a: WordWriteActions) => a.delete({ paragraph: 0, whole: true, expect: "x" }),
    ]) {
      const outcome = await twin(fixture, call)
      expect(outcome.result.ok).toBe(false)
      expect(outcome.result.message).not.toContain("Confidential")
    }
  })
})

describe("AC-SEC-04 a write reads only body paragraphs, the mode, protection and the revision COUNT", () => {
  test("no non-read carrier is touched and no canary reaches a result", async () => {
    for (const call of [
      (a: WordWriteActions) => a.replace({ paragraph: 1, find: "by 5", replace: "by 6" }),
      (a: WordWriteActions) => a.insertParagraph({ after: 1, text: "x", style: "Quote" }),
      (a: WordWriteActions) => a.delete({ paragraph: 3, whole: true, expect: TEXTS[3]! }),
    ]) {
      const outcome = await twin(DOC, call)
      expect(outcome.fake.touched).toEqual([])
      expect(JSON.stringify(outcome.result)).not.toContain(CANARY)
      const allowed = new Set([
        "paragraphs:items/text,items/style,items/styleBuiltIn,items/tableNestingLevel",
        "trackedChanges:items/type",
        "document:changeTrackingMode,protectionType",
        "document:changeTrackingMode",
        "search:items/text",
        "style:nameLocal",
      ])
      expect(outcome.fake.loads.filter((load) => !allowed.has(load))).toEqual([])
    }
  })
})

describe("AC-SEC-43 Word writes are plain tracked text", () => {
  test("field, URL and OOXML look-alikes are inserted as text through insertText only", async () => {
    for (const text of ['{ INCLUDEPICTURE "http://x" }', "http://x.example/a", '<w:fldSimple w:instr="HYPERLINK"/>']) {
      const outcome = await twin(DOC, (a) => a.insertParagraph({ after: 0, text }))
      expect(outcome.result).toMatchObject({ ok: true, verified: true })
      expect(outcome.texts[1]).toBe(text)
      const writes = outcome.fake.calls.filter((c) => c.method !== "changeTrackingMode")
      expect(writes).toEqual([{ method: "insertText", text: `\n${text}`, location: "End" }])
    }
  })

  test("the Word write source names no HTML, OOXML, field, hyperlink or content-control API", async () => {
    const source = (await Bun.file(`${import.meta.dir}/word.ts`).text()).replace(/^\s*\/\/.*$/gm, "")
    const host = (await Bun.file(`${import.meta.dir}/../host/word.ts`).text()).replace(/^\s*\/\/.*$/gm, "")
    for (const code of [source, host])
      expect(code).not.toMatch(/\.(insertHtml|insertOoxml|insertField|insertParagraph|insertContentControl|insertFileFromBase64)\s*\(|hyperlink\s*=|fetch\(/)
  })
})
