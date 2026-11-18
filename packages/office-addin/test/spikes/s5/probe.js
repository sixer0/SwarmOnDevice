// @ts-check
// Spike S5 probe page (1.3.5 row S5a; spec masterplan/01_specs.md §1, AC-S5-1..11).
// Throwaway probe code, not the product pane; nothing in src/ imports it.
//
// Runs against the synthetic files of make-probe-files.ts only (s5-word-probe.docx,
// s5-excel-probe.xlsx). Every probe stores one result under its id:
//   status "ok"           the call ran; `value` holds what Office returned
//   status "error"        Office refused the call; `error.code` is the recorded value
//   status "unavailable"  Office.js absent, no Office host, or the other host (dry run case)
//   status "waiting-owner" the probe needs an owner action (Cmd+Z, author check)
// Results show in a table and as copyable JSON, and are POSTed to /s5/log (same origin).
// Privacy: no document URL, no user name. The revision author (AC-S5-4) is classified,
// never stored: "fixture", "empty", "generic:<builtin>", or "named (redacted)".

const PAGE_VERSION = "S5a-1"

// Literals shared with make-probe-files.ts (keep both in step).
const FIXTURE_AUTHOR = "S5 Fixture Author"
const P = { p1: "S5-P1", p2: "S5-P2", p3: "S5-P3", p4: "S5-P4", p5: "S5-P5" }
const P2_EXPECTED_CURRENT = "S5-P2 Bravo base INSERTED-S5 end."
const P2_EXPECTED_ORIGINAL = "S5-P2 Bravo base DELETED-S5 end."
const HIDDEN_MARK = "HIDDEN-S5"
const DELTEXT_MARK = "DELTEXT-S5"
const TRACKED_INSERT = " S5-TRACKED-INSERT"
const URL_TEXT = "http://x.example/a"
/** 279 characters of letters, digits and spaces (no Word find special characters). */
const SEARCH_BASE = Array.from({ length: 40 }, (_, i) => `s5w${String(i).padStart(3, "0")}`).join(" ")
const PROBE_SHEET = "Probe"
const UNDO_RANGE = "D1:E2"
const UNDO_ORIGINAL = [
  ["orig-D1", "orig-E1"],
  ["orig-D2", "orig-E2"],
]
const GENERIC_AUTHORS = ["Author", "Unknown", "Microsoft Office User", "Office User", "User"]

/** Probe catalogue: id, host it runs in, what the spec records. */
const PROBES = [
  { id: "AC-S5-1", host: "Word", records: "isSetSupported WordApi 1.4 and 1.6" },
  { id: "AC-S5-2", host: "Word", records: "getReviewedText('Current') on a tracked paragraph; call exists" },
  { id: "AC-S5-3", host: "Word", records: "changeTrackingMode before/after; revision count increment; post-change read-back" },
  { id: "AC-S5-4", host: "Word", records: "revision author (signed-in user / other)" },
  { id: "AC-S5-5", host: "Word", records: "search() 255 and 256 characters accepted/refused" },
  { id: "AC-S5-6", host: "Word", records: "paragraph.text shows hidden and deleted text" },
  { id: "AC-S5-7", host: "Excel", records: "mergeUndoGroup accepted; 4 cells restored by one Cmd+Z" },
  { id: "AC-S5-8", host: "Excel", records: "null in Range.values leaves the cell unchanged" },
  { id: "AC-S5-9", host: "Excel", records: "workbook.names lists a hidden name" },
  { id: "AC-S5-10", host: "Excel", records: "getSpillingToRangeOrNullObject after =SEQUENCE(5)" },
  { id: "AC-S5-11w", host: "Word", records: "insertText URL creates a hyperlink (Word)" },
  { id: "AC-S5-11x", host: "Excel", records: "URL value creates a hyperlink (Excel)" },
  { id: "X-W-UNDO", host: "Word", records: "extra: one Cmd+Z after the AC-S5-3 batch (undo grouping)" },
  { id: "X-X-FORMULA", host: "Excel", records: "extra: Range.formulas write and read-back" },
  { id: "X-X-USED", host: "Excel", records: "extra: used range of every sheet incl. hidden and very hidden" },
]

/** @type {{ probe: string, pageVersion: string, startedAt: string, updatedAt: string, env: Record<string, unknown>, results: Record<string, any> }} */
const state = {
  probe: "S5",
  pageVersion: PAGE_VERSION,
  startedAt: new Date().toISOString(),
  updatedAt: new Date().toISOString(),
  env: {},
  results: {},
}

/** @param {string} id */
const el = (id) => {
  const node = document.getElementById(id)
  if (!node) throw new Error(`missing #${id}`)
  return node
}

/** @param {unknown} error */
const describe = (error) => {
  const OE = /** @type {any} */ (globalThis).OfficeExtension
  if (OE && error instanceof OE.Error) {
    const e = /** @type {any} */ (error)
    return { name: e.name, code: e.code, message: e.message, errorLocation: e.debugInfo?.errorLocation ?? null }
  }
  if (error instanceof Error) return { name: error.name, message: error.message }
  return { message: String(error) }
}

const headline = (/** @type {any} */ r) => {
  if (r.status === "unavailable") return `unavailable: ${r.reason}`
  if (r.status === "error") return `error ${r.error?.code ?? r.error?.name ?? ""}: ${r.error?.message ?? ""}`
  if (r.status === "waiting-owner") return `waiting for owner: ${r.ownerStep}`
  return r.record ? JSON.stringify(r.record) : "ok"
}

const render = () => {
  state.updatedAt = new Date().toISOString()
  const table = el("summary")
  table.textContent = ""
  for (const p of PROBES) {
    const r = state.results[p.id]
    const row = document.createElement("tr")
    for (const text of [p.id, r ? r.status : "not run", r ? headline(r) : p.records]) {
      const cell = document.createElement("td")
      cell.textContent = text
      row.append(cell)
    }
    table.append(row)
  }
  const json = JSON.stringify(state, null, 2)
  const area = /** @type {HTMLTextAreaElement} */ (el("json"))
  area.value = json
  // Backup channel: the same JSON lands in the server's access.log (synthetic data only).
  fetch("/s5/log", { method: "POST", body: json }).catch(() => undefined)
}

/** @param {string} id @param {Record<string, unknown>} result */
const put = (id, result) => {
  state.results[id] = { ...result, at: new Date().toISOString() }
  console.log("[S5]", id, JSON.stringify(state.results[id]))
}

/**
 * Runs one probe; never rejects. The probe returns { record, value } or { status, ... }.
 * @param {string} id @param {() => Promise<Record<string, unknown>>} run
 */
const runProbe = async (id, run) => {
  try {
    const out = await run()
    put(id, { status: "ok", ...out })
  } catch (error) {
    put(id, { status: "error", error: describe(error) })
  }
  render()
}

/** @param {string} reason @param {(p: { host: string }) => boolean} [filter] */
const markUnavailable = (reason, filter) => {
  for (const p of PROBES) if (!filter || filter(p)) put(p.id, { status: "unavailable", reason })
  render()
}

/** @param {string} name @param {string[]} versions */
const sets = (name, versions) => {
  /** @type {Record<string, boolean | null>} */
  const out = {}
  for (const v of versions) {
    try {
      out[`${name} ${v}`] = Office.context.requirements.isSetSupported(name, v)
    } catch {
      out[`${name} ${v}`] = null
    }
  }
  return out
}

/** @param {string} author */
const classifyAuthor = (author) => {
  if (author === FIXTURE_AUTHOR) return "fixture"
  if (author.trim() === "") return "empty"
  if (GENERIC_AUTHORS.includes(author.trim())) return `generic:${author.trim()}`
  return "named (redacted)"
}

// ---------------------------------------------------------------- Word

/** @param {Word.RequestContext} ctx */
const paragraphs = async (ctx) => {
  const list = ctx.document.body.paragraphs.load("items/text")
  await ctx.sync()
  /** @param {string} marker */
  const find = (marker) => {
    const hit = list.items.find((p) => p.text.startsWith(marker))
    if (!hit) throw new Error(`paragraph ${marker} not found: open s5-word-probe.docx`)
    return hit
  }
  return find
}

const wordSet16 = () => Office.context.requirements.isSetSupported("WordApi", "1.6")

const acS5_1 = async () => {
  const all = sets("WordApi", ["1.1", "1.2", "1.3", "1.4", "1.5", "1.6", "1.7", "1.8", "1.9"])
  const desktop = sets("WordApiDesktop", ["1.1", "1.2", "1.3", "1.4"])
  return {
    record: { "WordApi 1.4": all["WordApi 1.4"], "WordApi 1.6": all["WordApi 1.6"] },
    value: { ...all, ...desktop },
  }
}

const acS5_2 = () =>
  Word.run(async (ctx) => {
    const find = await paragraphs(ctx)
    const p2 = find(P.p2)
    const callExists = typeof (/** @type {any} */ (p2).getReviewedText) === "function"
    if (!callExists) return { record: { callExists, current: null }, value: { text: p2.text } }
    const current = p2.getReviewedText("Current")
    const original = p2.getReviewedText("Original")
    await ctx.sync()
    return {
      record: { callExists, current: current.value, matchesExpected: current.value.replace(/\r$/, "") === P2_EXPECTED_CURRENT },
      value: { paragraphText: p2.text, current: current.value, original: original.value, expectedCurrent: P2_EXPECTED_CURRENT, expectedOriginal: P2_EXPECTED_ORIGINAL },
    }
  })

/**
 * Product tracking sequence (C4): read mode, set TrackAll, write, restore, one Word.run.
 * @param {Word.RequestContext} ctx @param {(ctx: Word.RequestContext) => Promise<Record<string, unknown>>} write
 */
const underTracking = async (ctx, write) => {
  const doc = ctx.document
  doc.load("changeTrackingMode")
  await ctx.sync()
  const modeBefore = doc.changeTrackingMode
  /** @type {Record<string, unknown>} */
  const out = { modeBefore }
  try {
    doc.changeTrackingMode = "TrackAll"
    await ctx.sync()
    doc.load("changeTrackingMode")
    await ctx.sync()
    out.modeDuring = doc.changeTrackingMode
  } catch (error) {
    out.setModeError = describe(error)
    out.insertSkipped = "tracking could not be set (product refuses, AC-TRK-2)"
    return out
  }
  if (out.modeDuring !== "TrackAll") {
    out.insertSkipped = "mode did not become TrackAll"
    return out
  }
  Object.assign(out, await write(ctx))
  doc.changeTrackingMode = modeBefore
  await ctx.sync()
  doc.load("changeTrackingMode")
  await ctx.sync()
  out.modeAfter = doc.changeTrackingMode
  return out
}

/** @param {Word.RequestContext} ctx */
const trackedCount = async (ctx) => {
  if (!wordSet16()) return null
  const tc = ctx.document.body.getTrackedChanges().load("items")
  await ctx.sync()
  return tc.items.length
}

const acS5_3 = () =>
  Word.run(async (ctx) => {
    const find = await paragraphs(ctx)
    const p1 = find(P.p1)
    const countBefore = await trackedCount(ctx)
    const seq = await underTracking(ctx, async (c) => {
      p1.insertText(TRACKED_INSERT, "End")
      await c.sync()
      return { inserted: TRACKED_INSERT }
    })
    const countAfter = await trackedCount(ctx)
    p1.load("text")
    await ctx.sync()
    /** @type {Record<string, unknown>} */
    const readBack = { paragraphText: p1.text, textHasInsert: p1.text.includes(TRACKED_INSERT.trim()) }
    try {
      const current = p1.getReviewedText("Current")
      const original = p1.getReviewedText("Original")
      await ctx.sync()
      Object.assign(readBack, {
        reviewedCurrent: current.value,
        reviewedOriginal: original.value,
        currentHasInsert: current.value.includes(TRACKED_INSERT.trim()),
        originalHasInsert: original.value.includes(TRACKED_INSERT.trim()),
      })
    } catch (error) {
      readBack.reviewedTextError = describe(error)
    }
    return {
      record: {
        modeBefore: seq.modeBefore,
        modeAfter: seq.modeAfter ?? null,
        revisionCountBefore: countBefore,
        revisionCountAfter: countAfter,
        increment: countBefore === null || countAfter === null ? "unavailable (WordApi 1.6)" : countAfter - countBefore,
        insertSkipped: seq.insertSkipped ?? null,
      },
      value: { sequence: seq, readBack, revisionCountNote: "body.getTrackedChanges() needs WordApi 1.6" },
    }
  })

const acS5_4 = () =>
  Word.run(async (ctx) => {
    if (!wordSet16()) return { record: { author: "unavailable (WordApi 1.6)" }, value: {}, ownerStep: "author check" }
    const find = await paragraphs(ctx)
    const p1 = find(P.p1)
    const p2 = find(P.p2)
    const mine = p1.getRange("Whole").getTrackedChanges().load("items/author,items/type,items/text")
    const fixture = p2.getRange("Whole").getTrackedChanges().load("items/author,items/type")
    await ctx.sync()
    const probe = mine.items.find((t) => t.text.includes(TRACKED_INSERT.trim()))
    return {
      record: { author: probe ? classifyAuthor(probe.author) : "no probe revision found (run AC-S5-3 first)" },
      value: {
        probeRevisionType: probe ? probe.type : null,
        fixtureControl: fixture.items.map((t) => ({ type: t.type, author: classifyAuthor(t.author) })),
      },
    }
  })

const acS5_5 = () =>
  Word.run(async (ctx) => {
    const body = ctx.document.body
    /** @param {number} n */
    const attempt = async (n) => {
      try {
        const hits = body.search(SEARCH_BASE.slice(0, n), { matchCase: true }).load("items")
        await ctx.sync()
        return { accepted: true, matches: hits.items.length }
      } catch (error) {
        return { accepted: false, error: describe(error) }
      }
    }
    const r255 = await attempt(255)
    const r256 = await attempt(256)
    return {
      record: { "255": r255.accepted ? "accepted" : "refused", "256": r256.accepted ? "accepted" : "refused" },
      value: { r255, r256, note: "the probe paragraph holds the full 279-character string, so an accepted search finds 1 match" },
    }
  })

const acS5_6 = () =>
  Word.run(async (ctx) => {
    const find = await paragraphs(ctx)
    const p3 = find(P.p3)
    // getReviewedText may be refused (WordApi 1.4); paragraph.text is the AC-S5-6 record either way.
    /** @type {string | null} */
    let reviewed = null
    try {
      const current = p3.getReviewedText("Current")
      await ctx.sync()
      reviewed = current.value
    } catch {
      reviewed = null
    }
    return {
      record: { hiddenTextInText: p3.text.includes(HIDDEN_MARK), deletedTextInText: p3.text.includes(DELTEXT_MARK) },
      value: {
        paragraphText: p3.text,
        reviewedCurrent: reviewed,
        reviewedCurrentHasHidden: reviewed === null ? null : reviewed.includes(HIDDEN_MARK),
        reviewedCurrentHasDeleted: reviewed === null ? null : reviewed.includes(DELTEXT_MARK),
      },
    }
  })

const acS5_11w = () =>
  Word.run(async (ctx) => {
    const find = await paragraphs(ctx)
    const p5 = find(P.p5)
    const before = p5.getRange("Whole").getHyperlinkRanges().load("items")
    await ctx.sync()
    const countBefore = before.items.length
    /** @type {Word.Range | null} */
    let inserted = null
    const seq = await underTracking(ctx, async (c) => {
      inserted = p5.insertText(` ${URL_TEXT}`, "End")
      await c.sync()
      return {}
    })
    const after = p5.getRange("Whole").getHyperlinkRanges().load("items/text")
    const insertedRange = /** @type {Word.Range | null} */ (inserted)
    if (insertedRange) insertedRange.load("hyperlink")
    await ctx.sync()
    const link = insertedRange ? insertedRange.hyperlink : null
    return {
      record: {
        autoHyperlink: after.items.length > countBefore || Boolean(link),
        insertSkipped: seq.insertSkipped ?? null,
      },
      value: { sequence: seq, hyperlinkRangesBefore: countBefore, hyperlinkRangesAfter: after.items.length, insertedRangeHyperlink: link ?? null },
    }
  })

const xWordUndoCheck = () =>
  Word.run(async (ctx) => {
    const find = await paragraphs(ctx)
    const p1 = find(P.p1)
    const doc = ctx.document
    doc.load("changeTrackingMode")
    await ctx.sync()
    const count = await trackedCount(ctx)
    const prior = state.results["AC-S5-3"]?.record ?? {}
    const insertGone = !p1.text.includes(TRACKED_INSERT.trim())
    return {
      record: { insertUndoneByOneCmdZ: insertGone ? "yes" : "no", modeNow: doc.changeTrackingMode, modeBeforeProbe: prior.modeBefore ?? null },
      value: { paragraphText: p1.text, revisionCountNow: count, revisionCountAfterProbe: prior.revisionCountAfter ?? null },
    }
  })

const runWord = async () => {
  const button = /** @type {HTMLButtonElement} */ (el("word-run"))
  button.disabled = true
  await runProbe("AC-S5-1", acS5_1)
  await runProbe("AC-S5-2", acS5_2)
  await runProbe("AC-S5-5", acS5_5)
  await runProbe("AC-S5-6", acS5_6)
  await runProbe("AC-S5-11w", acS5_11w)
  // AC-S5-3 is the last write, so the owner's single Cmd+Z targets its batch (X-W-UNDO).
  await runProbe("AC-S5-3", acS5_3)
  await runProbe("AC-S5-4", acS5_4)
  const r4 = state.results["AC-S5-4"]
  if (r4) r4.ownerConfirmation = "pending"
  put("X-W-UNDO", { status: "waiting-owner", ownerStep: "click in the document, Cmd+Z once, press 'Check after Cmd+Z'" })
  render()
  el("word-undo-step").hidden = false
  el("word-author-step").hidden = false
}

/** @param {string} answer */
const ownerAuthor = (answer) => {
  const r4 = state.results["AC-S5-4"]
  if (!r4) return
  r4.ownerConfirmation = answer
  render()
}

// ---------------------------------------------------------------- Excel

/** @param {Excel.RequestContext} ctx */
const probeSheet = (ctx) => ctx.workbook.worksheets.getItem(PROBE_SHEET)

const acS5_9 = () =>
  Excel.run(async (ctx) => {
    const names = ctx.workbook.names.load("items/name,items/visible,items/type")
    await ctx.sync()
    const list = names.items.map((n) => ({ name: n.name, visible: n.visible, type: n.type }))
    return { record: { hiddenNameListed: list.some((n) => n.name === "S5HiddenName") }, value: { names: list } }
  })

const xUsed = () =>
  Excel.run(async (ctx) => {
    const sheets = ctx.workbook.worksheets.load("items/name,items/visibility")
    await ctx.sync()
    const used = sheets.items.map((ws) => ws.getUsedRangeOrNullObject(true).load("address,values"))
    await ctx.sync()
    const list = sheets.items.map((ws, i) => ({
      name: ws.name,
      visibility: ws.visibility,
      usedRange: used[i].isNullObject ? null : used[i].address,
      values: used[i].isNullObject ? null : used[i].values,
    }))
    return {
      record: { sheets: list.map((s) => `${s.name}:${s.visibility}:${s.usedRange ?? "empty"}`) },
      value: { sheets: list },
    }
  })

const acS5_8 = () =>
  Excel.run(async (ctx) => {
    const range = probeSheet(ctx).getRange("G1:G3")
    range.values = [["S5-NEW-G1"], [/** @type {any} */ (null)], ["S5-NEW-G3"]]
    await ctx.sync()
    range.load("values")
    await ctx.sync()
    return { record: { g2Unchanged: range.values[1][0] === "keep-G2" }, value: { after: range.values, before: [["keep-G1"], ["keep-G2"], ["keep-G3"]] } }
  })

const acS5_10 = () =>
  Excel.run(async (ctx) => {
    const anchor = probeSheet(ctx).getRange("I1")
    anchor.formulas = [["=SEQUENCE(5)"]]
    await ctx.sync()
    const callExists = typeof (/** @type {any} */ (anchor).getSpillingToRangeOrNullObject) === "function"
    if (!callExists) return { record: { available: false, address: null }, value: { callExists } }
    const spill = anchor.getSpillingToRangeOrNullObject().load("address")
    await ctx.sync()
    return {
      record: { available: true, address: spill.isNullObject ? null : spill.address },
      value: { callExists, isNullObject: spill.isNullObject, excelApi112: Office.context.requirements.isSetSupported("ExcelApi", "1.12") },
    }
  })

const acS5_11x = () =>
  Excel.run(async (ctx) => {
    const cell = probeSheet(ctx).getRange("K1")
    cell.values = [[URL_TEXT]]
    await ctx.sync()
    cell.load("values,valueTypes,hyperlink")
    await ctx.sync()
    const link = cell.hyperlink
    return { record: { autoHyperlink: Boolean(link && (link.address || link.documentReference)) }, value: { values: cell.values, valueTypes: cell.valueTypes, hyperlink: link ?? null } }
  })

const xFormula = () =>
  Excel.run(async (ctx) => {
    const cell = probeSheet(ctx).getRange("L1")
    cell.formulas = [["=SUM(1,2)"]]
    await ctx.sync()
    cell.load("values,formulas,valueTypes")
    await ctx.sync()
    return { record: { formula: cell.formulas[0][0], value: cell.values[0][0] }, value: { valueTypes: cell.valueTypes } }
  })

const acS5_7Write = async () => {
  /** @type {Record<string, unknown>} */
  const out = { mergeUndoGroupSet: Office.context.requirements.isSetSupported("ExcelApi", "1.20") }
  // Two syncs of two cells each: one Cmd+Z restoring all four shows the merge worked.
  const twoSyncs = async (/** @type {Excel.RequestContext} */ ctx) => {
    const ws = probeSheet(ctx)
    ws.getRange("D1:E1").values = [["S5-U1", "S5-U2"]]
    await ctx.sync()
    ws.getRange("D2:E2").values = [["S5-U3", "S5-U4"]]
    await ctx.sync()
    ws.activate()
    await ctx.sync()
  }
  try {
    await Excel.run(/** @type {Excel.RunOptions} */ ({ mergeUndoGroup: true }), twoSyncs)
    out.optionAccepted = true
  } catch (error) {
    out.optionAccepted = false
    out.optionError = describe(error)
    // Fallback so the Cmd+Z question is still answered: one sync, no option.
    await Excel.run(async (ctx) => {
      const ws = probeSheet(ctx)
      ws.getRange(UNDO_RANGE).values = [
        ["S5-U1", "S5-U2"],
        ["S5-U3", "S5-U4"],
      ]
      ws.activate()
      await ctx.sync()
    })
    out.fallback = "single sync without mergeUndoGroup"
  }
  return out
}

const acS5_7Check = () =>
  Excel.run(async (ctx) => {
    const range = probeSheet(ctx).getRange(UNDO_RANGE).load("values")
    await ctx.sync()
    const restored = range.values.flat().map((v, i) => v === UNDO_ORIGINAL.flat()[i])
    const verdict = restored.every(Boolean) ? "yes" : restored.some(Boolean) ? "partial" : "no"
    return { values: range.values, restoredCells: restored, verdict }
  })

const runExcel = async () => {
  const button = /** @type {HTMLButtonElement} */ (el("excel-run"))
  button.disabled = true
  await runProbe("AC-S5-9", acS5_9)
  await runProbe("X-X-USED", xUsed)
  await runProbe("AC-S5-8", acS5_8)
  await runProbe("AC-S5-10", acS5_10)
  await runProbe("AC-S5-11x", acS5_11x)
  await runProbe("X-X-FORMULA", xFormula)
  // AC-S5-7 is the last write, so the owner's single Cmd+Z targets it.
  try {
    const w = await acS5_7Write()
    put("AC-S5-7", {
      status: "waiting-owner",
      ownerStep: "click A10, Cmd+Z once, press 'Check after Cmd+Z'",
      record: { optionAccepted: w.optionAccepted, restoredByOneCmdZ: "pending" },
      value: { write: w },
    })
  } catch (error) {
    put("AC-S5-7", { status: "error", error: describe(error) })
  }
  render()
  el("excel-undo-step").hidden = false
}

const excelUndoCheck = async () => {
  const r7 = state.results["AC-S5-7"]
  try {
    const check = await acS5_7Check()
    put("AC-S5-7", {
      status: "ok",
      record: { optionAccepted: r7?.record?.optionAccepted ?? null, restoredByOneCmdZ: check.verdict },
      value: { ...(r7?.value ?? {}), afterCmdZ: check },
    })
  } catch (error) {
    put("AC-S5-7", { ...(r7 ?? {}), status: "error", error: describe(error) })
  }
  render()
}

// ---------------------------------------------------------------- page

const copy = async () => {
  const area = /** @type {HTMLTextAreaElement} */ (el("json"))
  try {
    await navigator.clipboard.writeText(area.value)
    el("copy-state").textContent = "copied"
  } catch {
    area.focus()
    area.select()
    const ok = document.execCommand("copy")
    el("copy-state").textContent = ok ? "copied" : "press Cmd+C now (text is selected)"
  }
}

el("copy").addEventListener("click", () => void copy())
el("select").addEventListener("click", () => {
  const area = /** @type {HTMLTextAreaElement} */ (el("json"))
  area.focus()
  area.select()
})
el("word-run").addEventListener("click", () => void runWord())
el("word-undo-check").addEventListener("click", () => void runProbe("X-W-UNDO", xWordUndoCheck))
el("author-me").addEventListener("click", () => ownerAuthor("signed-in user"))
el("author-other").addEventListener("click", () => ownerAuthor("other"))
el("author-none").addEventListener("click", () => ownerAuthor("none shown"))
el("excel-run").addEventListener("click", () => void runExcel())
el("excel-undo-check").addEventListener("click", () => void excelUndoCheck())

const READY_TIMEOUT_MS = 10_000

const start = async () => {
  const status = el("status")
  if (typeof Office === "undefined") {
    status.textContent = "Office.js not loaded"
    state.env = { office: "absent", ua: navigator.userAgent }
    markUnavailable("Office.js not loaded")
    return
  }
  const info = await Promise.race([
    Office.onReady(),
    new Promise((resolve) => setTimeout(() => resolve(null), READY_TIMEOUT_MS)),
  ])
  const host = info && /** @type {any} */ (info).host ? String(/** @type {any} */ (info).host) : null
  if (!host) {
    status.textContent = info ? "no Office host" : "Office.onReady timed out"
    state.env = { office: "loaded", host: null, ua: navigator.userAgent }
    markUnavailable(info ? "no Office host (page opened outside Word/Excel)" : "Office.onReady timed out")
    return
  }
  const diag = Office.context.diagnostics
  state.env = {
    host,
    platform: /** @type {any} */ (info).platform ? String(/** @type {any} */ (info).platform) : null,
    officeVersion: diag ? diag.version : null,
    displayLanguage: Office.context.displayLanguage,
    sets:
      host === "Word"
        ? { ...sets("WordApi", ["1.3", "1.4", "1.5", "1.6", "1.7", "1.8", "1.9"]), ...sets("WordApiDesktop", ["1.1", "1.2", "1.3", "1.4"]) }
        : sets("ExcelApi", ["1.1", "1.7", "1.9", "1.12", "1.17", "1.18", "1.19", "1.20"]),
  }
  status.textContent = "ready"
  el("host-line").textContent = `host: ${host} ${state.env.platform ?? ""} ${state.env.officeVersion ?? ""}`
  if (host === "Word") el("word").hidden = false
  if (host === "Excel") el("excel").hidden = false
  markUnavailable(`other host (this pane runs in ${host})`, (p) => p.host !== host)
}

void start()
