// 1.3.5 row 33: Word outline and chunked read (AC-RD-1, AC-RD-2, AC-CTX-2 Word,
// AC-CTX-3 Word). Every fixture runs twice: through the Office.js executor
// (`wordActions`) against a fake Word object model, and through the in-memory twin
// (`memoryWordActions`); both must give the same result.
import { afterEach, describe, expect, test } from "bun:test"
import {
  OFFICE_OUTLINE_HEADING_MAX_CHARS,
  OFFICE_OUTLINE_MAX_BYTES,
  OFFICE_WORD_FULLTEXT_MAX_CHARS,
  OFFICE_WORD_READ_MAX_CHARS,
  OFFICE_WORD_READ_MAX_PARAGRAPHS,
} from "../constants"
import { memoryWordActions } from "../host/memory"
import { wordActions, type WordActionOutcome, type WordSnapshot, type WordTrackingMode } from "./word"

// ---------- fixture ----------

type FixtureParagraph = {
  text: string
  // What getReviewedText("Current") returns; defaults to `text` (no deleted revision).
  reviewed?: string
  level?: number
  style?: string
  tableLevel?: number
}

type Fixture = {
  paragraphs: FixtureParagraph[]
  // cellCount per row of each top-level table
  tables?: number[][]
  tracked?: number
  mode?: "Off" | "TrackAll" | "TrackMineOnly"
  readOnly?: boolean
}

const ALL_SETS = ["1.1", "1.3", "1.4", "1.6"]
const MODES: Record<string, WordTrackingMode> = { Off: "off", TrackAll: "trackAll", TrackMineOnly: "trackMineOnly" }

// The snapshot the executor should load, built from the fixture by hand.
function snapshotOf(fixture: Fixture, sets = ALL_SETS): WordSnapshot {
  const has = (version: string) => sets.includes(version)
  return {
    paragraphs: fixture.paragraphs.map((paragraph) => ({
      text: has("1.4") ? (paragraph.reviewed ?? paragraph.text) : paragraph.text,
      style: paragraph.style ?? (paragraph.level ? `Heading ${paragraph.level}` : "Normal"),
      level: paragraph.level ?? null,
      tableLevel: has("1.3") ? (paragraph.tableLevel ?? 0) : 0,
    })),
    tables: has("1.3") ? (fixture.tables ?? []).map((rows) => ({ rows: rows.length, cols: Math.max(0, ...rows)})) : [],
    trackedChangeCount: has("1.6") ? (fixture.tracked ?? 0) : null,
    trackingMode: has("1.4") ? MODES[fixture.mode ?? "Off"]! : null,
    readOnly: fixture.readOnly ?? false,
  }
}

// ---------- fake Word object model ----------

type Loaded = { what: string; value: string | undefined }

function installWord(fixture: Fixture, sets = ALL_SETS, fail?: Error) {
  const loads: Loaded[] = []
  const pending: (() => void)[] = []
  const later = <T extends object>(target: T, fill: (target: T) => void) => {
    pending.push(() => fill(target))
    return target
  }
  const paragraphs = {
    items: [] as object[],
    load: (value?: string) => {
      loads.push({ what: "paragraphs", value })
      later(paragraphs, (collection) => {
        collection.items = fixture.paragraphs.map((paragraph) => ({
          text: paragraph.text,
          style: paragraph.style ?? (paragraph.level ? `Heading ${paragraph.level}` : "Normal"),
          styleBuiltIn: paragraph.level ? `Heading${paragraph.level}` : "Normal",
          tableNestingLevel: paragraph.tableLevel ?? 0,
          getReviewedText: (version: string) =>
            later({ value: "" }, (result) => (result.value = version === "Current" ? (paragraph.reviewed ?? paragraph.text) : "")),
        }))
      })
    },
  }
  const tables = {
    items: [] as object[],
    load: (value?: string) => {
      loads.push({ what: "tables", value })
      later(tables, (collection) => {
        collection.items = (fixture.tables ?? []).map((rows) => {
          const table = {
            rowCount: rows.length,
            rows: {
              items: [] as { cellCount: number }[],
              load: (inner?: string) => {
                loads.push({ what: "rows", value: inner })
                later(table.rows, (collection) => (collection.items = rows.map((cellCount) => ({ cellCount }))))
              },
            },
          }
          return table
        })
      })
    },
  }
  const document = {
    changeTrackingMode: "",
    load: (value?: string) => {
      loads.push({ what: "document", value })
      later(document, (target) => (target.changeTrackingMode = fixture.mode ?? "Off"))
    },
    body: {
      paragraphs,
      tables,
      getTrackedChanges: () => {
        const changes = {
          items: [] as object[],
          load: (value?: string) => {
            loads.push({ what: "trackedChanges", value })
            later(changes, (collection) => (collection.items = Array.from({ length: fixture.tracked ?? 0 }, () => ({}))))
          },
        }
        return changes
      },
    },
  }
  const context = {
    document,
    sync: async () => {
      if (fail) throw fail
      pending.splice(0).forEach((fill) => fill())
    },
  }
  Object.assign(globalThis, {
    Office: {
      // Office.DocumentMode is a numeric enum (ReadOnly 0, ReadWrite 1).
      DocumentMode: { ReadOnly: 0, ReadWrite: 1 },
      context: {
        document: { mode: fixture.readOnly ? 0 : 1 },
        requirements: { isSetSupported: (name: string, version: string) => name === "WordApi" && sets.includes(version) },
      },
    },
    Word: { run: (batch: (ctx: typeof context) => Promise<unknown>) => batch(context) },
  })
  return loads
}

afterEach(() => {
  Object.assign(globalThis, { Office: undefined, Word: undefined })
})

// Runs one action on both twins and asserts they agree.
async function twin(
  fixture: Fixture,
  call: (actions: ReturnType<typeof wordActions>) => Promise<WordActionOutcome>,
  sets = ALL_SETS,
) {
  installWord(fixture, sets)
  const real = await call(wordActions())
  const memory = await call(memoryWordActions(snapshotOf(fixture, sets)))
  expect(memory).toEqual(real)
  return real
}

const outlineBytes = (data: Record<string, unknown>) => {
  const { fullText: _, ...outline } = data
  return new TextEncoder().encode(JSON.stringify(outline)).length
}

const plain = (count: number, size: number, prefix = "p"): FixtureParagraph[] =>
  Array.from({ length: count }, (_, index) => ({ text: `${prefix}${index}:`.padEnd(size, "x").slice(0, size) }))

// ---------- AC-RD-1 ----------

describe("AC-RD-1 office_read_outline (Word)", () => {
  const fixture: Fixture = {
    paragraphs: [
      { text: "Report", level: 1 },
      { text: "Intro text." },
      { text: "Scope", level: 2 },
      { text: "Cell A", tableLevel: 1 },
      { text: "Cell B", tableLevel: 1 },
      { text: "Cell C", tableLevel: 1 },
      { text: "Cell D", tableLevel: 1 },
      { text: "After the table." },
      { text: "Results", level: 2 },
      { text: "Old new text.", reviewed: "New text." },
    ],
    tables: [[2, 2]],
    tracked: 2,
    mode: "Off",
  }

  test("3 headings, 1 table, 2 tracked changes, tracking off: exact data, plus fullText", async () => {
    const result = await twin(fixture, (actions) => actions.readOutline({}))
    const fullText = "Report\nIntro text.\nScope\nCell A\nCell B\nCell C\nCell D\nAfter the table.\nResults\nNew text."
    expect(result).toEqual({
      ok: true,
      action: "office_read_outline",
      data: {
        paragraphCount: 10,
        charCount: fullText.length,
        headings: [
          { index: 0, level: 1, text: "Report" },
          { index: 2, level: 2, text: "Scope" },
          { index: 8, level: 2, text: "Results" },
        ],
        tables: [{ index: 0, rows: 2, cols: 2, firstParagraph: 3 }],
        trackedChangeCount: 2,
        trackingMode: "off",
        readOnly: false,
        truncated: false,
        fullText,
      },
    })
  })

  test("trackAll and trackMineOnly map to the register's names; readOnly comes from the document mode", async () => {
    const all = await twin({ ...fixture, mode: "TrackAll", readOnly: true }, (actions) => actions.readOutline({}))
    expect(all.data).toMatchObject({ trackingMode: "trackAll", readOnly: true })
    const mine = await twin({ ...fixture, mode: "TrackMineOnly" }, (actions) => actions.readOutline({}))
    expect(mine.data).toMatchObject({ trackingMode: "trackMineOnly", readOnly: false })
  })

  test("SEC-5 b: with WordApi 1.4 the reviewed Current text is read, not the deleted-revision text", async () => {
    const result = await twin(fixture, (actions) => actions.readOutline({}))
    expect(result.data?.fullText).not.toContain("Old new")
    const old = await twin(fixture, (actions) => actions.readOutline({}), ["1.1", "1.3"])
    expect(old.data?.fullText).toContain("Old new text.")
  })

  test("API sets missing: no tracked-change count without 1.6, no mode without 1.4, no tables without 1.3", async () => {
    const r16 = await twin(fixture, (actions) => actions.readOutline({}), ["1.1", "1.3", "1.4"])
    expect(r16.data).toMatchObject({ trackedChangeCount: null, trackingMode: "off" })
    const r11 = await twin(fixture, (actions) => actions.readOutline({}), ["1.1"])
    expect(r11.data).toMatchObject({ trackedChangeCount: null, trackingMode: null, tables: [] })
    // 1.1 fallback finds headings by the (English) style name.
    expect((r11.data?.headings as unknown[]).length).toBe(3)
  })

  test("SEC-4: only the paragraph, table-shape, mode and change-type properties are loaded", async () => {
    const loads = installWord(fixture)
    await wordActions().readOutline({})
    expect(loads).toEqual([
      { what: "paragraphs", value: "items/text,items/style,items/styleBuiltIn,items/tableNestingLevel" },
      { what: "tables", value: "items/rowCount" },
      { what: "document", value: "changeTrackingMode" },
      { what: "trackedChanges", value: "items/type" },
      { what: "rows", value: "items/cellCount" },
    ])
  })

  test("arguments are refused; an Office failure returns only the error code name", async () => {
    expect(await twin(fixture, (actions) => actions.readOutline({ x: 1 }))).toMatchObject({
      ok: false,
      code: "OFFICE_INVALID_ARGS",
    })
    installWord(fixture, ALL_SETS, Object.assign(new Error("SECRET-CONTENT"), { code: "GeneralException" }))
    const failed = await wordActions().readOutline({})
    expect(failed).toEqual({
      ok: false,
      action: "office_read_outline",
      code: "OFFICE_API_ERROR",
      message: "Word could not run the action (GeneralException).",
    })
    expect(await memoryWordActions({ fault: "read" }).readOutline({})).toMatchObject({ code: "OFFICE_API_ERROR" })
  })
})

// ---------- AC-CTX-2 (Word) ----------

describe("AC-CTX-2 small-file bound at the edge (Word)", () => {
  // 24 paragraphs joined by "\n": 23 separators, the rest is text.
  const sized = (total: number): Fixture => {
    const lines = plain(24, 999)
    const used = lines.reduce((sum, line) => sum + line.text.length, 0) + lines.length - 1
    lines[23] = { text: lines[23]!.text + "y".repeat(total - used) }
    return { paragraphs: lines }
  }

  test(`exactly ${OFFICE_WORD_FULLTEXT_MAX_CHARS} characters carries fullText`, async () => {
    const result = await twin(sized(OFFICE_WORD_FULLTEXT_MAX_CHARS), (actions) => actions.readOutline({}))
    expect(result.data?.charCount).toBe(OFFICE_WORD_FULLTEXT_MAX_CHARS)
    expect((result.data?.fullText as string).length).toBe(OFFICE_WORD_FULLTEXT_MAX_CHARS)
  })

  test(`${OFFICE_WORD_FULLTEXT_MAX_CHARS + 1} characters is outline only`, async () => {
    const result = await twin(sized(OFFICE_WORD_FULLTEXT_MAX_CHARS + 1), (actions) => actions.readOutline({}))
    expect(result.data?.charCount).toBe(OFFICE_WORD_FULLTEXT_MAX_CHARS + 1)
    expect(result.data).not.toHaveProperty("fullText")
    expect(result.data?.paragraphCount).toBe(24)
  })
})

// ---------- AC-CTX-3 (Word) ----------

describe("AC-CTX-3 outline caps (Word)", () => {
  test("a heading is cut at the heading cap and marks truncated", async () => {
    const result = await twin(
      { paragraphs: [{ text: "H".repeat(500), level: 1 }, { text: "body" }] },
      (actions) => actions.readOutline({}),
    )
    const headings = result.data?.headings as { text: string }[]
    expect(headings[0]!.text).toBe("H".repeat(OFFICE_OUTLINE_HEADING_MAX_CHARS))
    expect(result.data?.truncated).toBe(true)
  })

  test("many long multibyte headings and tables: serialised outline within the byte cap, truncated", async () => {
    const paragraphs: FixtureParagraph[] = Array.from({ length: 2_000 }, (_, index) => ({
      text: `${index} ` + "é漢".repeat(150),
      level: (index % 9) + 1,
    }))
    const result = await twin({ paragraphs }, (actions) => actions.readOutline({}))
    const data = result.data!
    expect(outlineBytes(data)).toBeLessThanOrEqual(OFFICE_OUTLINE_MAX_BYTES)
    expect(data.truncated).toBe(true)
    const headings = data.headings as { index: number }[]
    expect(headings.length).toBeGreaterThan(0)
    expect(headings.length).toBeLessThan(2_000)
    // Document order, no gaps: the cap drops the tail.
    expect(headings.map((heading) => heading.index)).toEqual(headings.map((_, index) => index))
    expect(data.paragraphCount).toBe(2_000)
  })

  test("tables past the byte cap are dropped with truncated; a small outline is not truncated", async () => {
    const paragraphs: FixtureParagraph[] = []
    const tables: number[][] = []
    for (let index = 0; index < 1_500; index++) {
      paragraphs.push({ text: `t${index}`, tableLevel: 1 }, { text: "" })
      tables.push([3, 3])
    }
    const big = await twin({ paragraphs, tables }, (actions) => actions.readOutline({}))
    expect(outlineBytes(big.data!)).toBeLessThanOrEqual(OFFICE_OUTLINE_MAX_BYTES)
    expect(big.data?.truncated).toBe(true)
    const kept = big.data?.tables as { index: number; rows: number; cols: number; firstParagraph: number }[]
    expect(kept.length).toBeLessThan(1_500)
    expect(kept[5]).toEqual({ index: 5, rows: 2, cols: 3, firstParagraph: 10 })
    const small = await twin({ paragraphs: paragraphs.slice(0, 4), tables: tables.slice(0, 2) }, (actions) =>
      actions.readOutline({}),
    )
    expect(small.data?.truncated).toBe(false)
  })
})

// ---------- AC-RD-2 ----------

describe("AC-RD-2 office_word_read chunks", () => {
  type Chunk = { paragraphs: { index: number; style: string; text: string }[]; nextFrom?: number; truncated?: true }

  async function chain(fixture: Fixture, to: number) {
    const chunks: Chunk[] = []
    let from: number | undefined = 0
    while (from !== undefined) {
      const at: number = from
      const result = await twin(fixture, (actions) => actions.read({ from: at, to }))
      expect(result.ok).toBe(true)
      const chunk = result.data as Chunk
      chunks.push(chunk)
      from = chunk.nextFrom
      expect(chunks.length).toBeLessThan(200)
    }
    return chunks
  }

  test("chained reads of a 1 000-paragraph fixture return every paragraph exactly once (paragraph cap)", async () => {
    const fixture: Fixture = { paragraphs: plain(1_000, 20) }
    const chunks = await chain(fixture, 999)
    expect(chunks.length).toBe(5)
    chunks.forEach((chunk) => expect(chunk.paragraphs.length).toBe(OFFICE_WORD_READ_MAX_PARAGRAPHS))
    const indexes = chunks.flatMap((chunk) => chunk.paragraphs.map((paragraph) => paragraph.index))
    expect(indexes).toEqual(Array.from({ length: 1_000 }, (_, index) => index))
    expect(chunks.at(-1)).not.toHaveProperty("nextFrom")
    expect(chunks[0]!.paragraphs[7]).toEqual({ index: 7, style: "Normal", text: fixture.paragraphs[7]!.text })
  })

  test("the character cap stops a chunk first when paragraphs are long, still exactly once", async () => {
    const fixture: Fixture = { paragraphs: plain(1_000, 1_000) }
    const chunks = await chain(fixture, 999)
    chunks.forEach((chunk) => {
      const chars = chunk.paragraphs.reduce((sum, paragraph) => sum + paragraph.text.length, 0)
      expect(chars).toBeLessThanOrEqual(OFFICE_WORD_READ_MAX_CHARS)
    })
    expect(chunks[0]!.paragraphs.length).toBe(OFFICE_WORD_READ_MAX_CHARS / 1_000)
    const indexes = chunks.flatMap((chunk) => chunk.paragraphs.map((paragraph) => paragraph.index))
    expect(indexes).toEqual(Array.from({ length: 1_000 }, (_, index) => index))
  })

  test("to is inclusive, to past the end reads to the end, location names the nearest heading", async () => {
    const fixture: Fixture = {
      paragraphs: [{ text: "Introduction to a rather long heading over forty chars", level: 1 }, ...plain(5, 4)],
    }
    const inner = await twin(fixture, (actions) => actions.read({ from: 2, to: 3 }))
    expect((inner.data as Chunk).paragraphs.map((paragraph) => paragraph.index)).toEqual([2, 3])
    expect(inner.location).toBe('paragraph 3 ("Introduction to a rather long heading ov")')
    const tail = await twin(fixture, (actions) => actions.read({ from: 4, to: 99 }))
    expect(tail.data).toEqual({
      paragraphs: [
        { index: 4, style: "Normal", text: "p3:x" },
        { index: 5, style: "Normal", text: "p4:x" },
      ],
    })
    const none = await twin({ paragraphs: plain(2, 3) }, (actions) => actions.read({ from: 1, to: 1 }))
    expect(none.location).toBe("paragraph 2")
  })

  test("one paragraph over the character cap is cut to the cap, marked, and the read moves on", async () => {
    const fixture: Fixture = { paragraphs: [{ text: "z".repeat(OFFICE_WORD_READ_MAX_CHARS + 10) }, { text: "next" }] }
    const first = await twin(fixture, (actions) => actions.read({ from: 0, to: 1 }))
    const chunk = first.data as Chunk
    expect(chunk.paragraphs[0]!.text.length).toBe(OFFICE_WORD_READ_MAX_CHARS)
    expect(chunk).toMatchObject({ nextFrom: 1, truncated: true })
    const second = await twin(fixture, (actions) => actions.read({ from: 1, to: 1 }))
    expect(second.data).toEqual({ paragraphs: [{ index: 1, style: "Normal", text: "next" }] })
  })

  test("bad arguments and out-of-range starts are refused without reading", async () => {
    const fixture: Fixture = { paragraphs: plain(3, 3) }
    for (const args of [{}, { from: -1, to: 2 }, { from: 2, to: 1 }, { from: 0.5, to: 1 }, { from: 0, to: 1, x: 1 }, null, "0-1"]) {
      expect(await twin(fixture, (actions) => actions.read(args))).toMatchObject({
        ok: false,
        action: "office_word_read",
        code: "OFFICE_INVALID_ARGS",
      })
    }
    expect(await twin(fixture, (actions) => actions.read({ from: 3, to: 5 }))).toEqual({
      ok: false,
      action: "office_word_read",
      code: "OFFICE_PARAGRAPH_OUT_OF_RANGE",
      message: "The document has 3 paragraphs (indexes 0 to 2).",
    })
  })
})
