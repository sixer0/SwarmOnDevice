// 1.3.7 row 44 (spec A §4.3/§4.5, RC-6): the pure merge check MC-1..MC-4 and its CHAPTER_INCOMPLETE refusal.
// Case (a) reproduces audit T8: in matang-v2 the merge of 78 fragments broke chapter 5's title and lost the
// orientation paragraphs of chapters 5 and 6. Cases (b)-(d) are spec A §4.5 item 2; the rest pins the edges.
import { describe, expect, test } from "bun:test"
import {
  assertMergeCheck,
  chapterIncompleteError,
  chapterTerm,
  checksTokens,
  mergeCheck,
  mergeCheckTrigger,
} from "../../src/mcp-host/verify/merge-check.ts"
import { isStoreError, StoreError } from "../../src/store/errors.ts"

const para = (text: string) => ({ type: "paragraph", text })
const figure = (caption: string, label?: string, blockId?: string) => ({
  type: "diagram",
  ...(blockId ? { blockId } : {}),
  caption: { inline: { text: caption }, ...(label !== undefined ? { label } : {}) },
  source: { inline: { text: "Sumber: analisis tim" } },
  widthMm: 166,
  lines: [],
  spec: { artifactId: "a1" },
})
const section = (title: string, blocks: unknown[]) => ({ title: { text: title }, blocks })
const chapter = (key: string, title: string, intro: unknown[], sections: unknown[] = []) => ({
  key,
  title: { text: title },
  intro,
  sections,
})

/** A clean seven-chapter proposal with the two closing chapters and one annex. */
function cleanDoc() {
  return {
    $schema: "studio.doc/v1",
    template: { slug: "laporan" },
    meta: { language: "ID" },
    chapters: [
      chapter("1", "PENDAHULUAN", [para("Bab ini menjelaskan latar belakang.")], [section("Latar Belakang", [para("Isi.")])]),
      chapter("2", "ANALISIS KEBUTUHAN", [para("Bab ini memetakan kebutuhan.")], [section("Kebutuhan", [figure("Peta kebutuhan")])]),
      chapter("3", "ARSITEKTUR", [para("Bab ini menyajikan arsitektur.")], [section("Lapisan", [para("Isi.")])]),
      chapter("4", "KEAMANAN", [{ type: "spacer", format: {} }, para("Bab ini membahas keamanan.")]),
      chapter("5", "INTEGRASI SISTEM", [para("Bab ini menjelaskan integrasi.")], [section("Antarmuka", [figure("Alur data", "Gambar 5.1")])]),
      chapter("6", "RENCANA IMPLEMENTASI", [para("Bab ini menyusun tahapan.")]),
      chapter("7", "SPESIFIKASI", [para("Bab ini merinci spesifikasi.")]),
    ],
    appendices: [chapter("A", "LAMPIRAN A DAFTAR PERANGKAT", [{ type: "table", rows: [] }])],
  }
}

/** matang-v2 after the merge wave (T8): chapter 5's title is a merge leftover and chapters 5-6 open with a sub-heading. */
function matangV2Doc() {
  const d = cleanDoc()
  d.chapters[4] = chapter("5", "## 5", [], [section("5.1 Antarmuka", [para("Isi fragmen F-B03.")])])
  d.chapters[5] = chapter("6", "RENCANA IMPLEMENTASI", [], [section("6.1 Tahap 1", [para("Isi fragmen F-B07.")])])
  return d
}

describe("rel137 merge check (row 44)", () => {
  test("(a) matang-v2 chapter 5 title broken and chapters 5-6 without opening paragraph -> CHAPTER_INCOMPLETE", () => {
    const r = mergeCheck(matangV2Doc())
    expect(r.ok).toBe(false)
    if (r.ok) return
    expect(r.code).toBe("CHAPTER_INCOMPLETE")
    expect(r.chapters).toEqual([
      { chapter: "5", rule: "MC-1" },
      { chapter: "5", rule: "MC-2" },
      { chapter: "6", rule: "MC-2" },
    ])
  })

  test("(a) the same through the done-gate helper throws StoreError CHAPTER_INCOMPLETE with details.chapters", () => {
    let caught: unknown
    try {
      assertMergeCheck(matangV2Doc(), "merge-check")
    } catch (e) {
      caught = e
    }
    expect(isStoreError(caught, "CHAPTER_INCOMPLETE")).toBe(true)
    const details = (caught as StoreError).details as { chapters: { chapter: string; rule: string }[] }
    expect(details.chapters.map((c) => c.chapter)).toEqual(["5", "5", "6"])
    expect(details.chapters.map((c) => c.rule)).toEqual(["MC-1", "MC-2", "MC-2"])
    // Document text is never echoed into the refusal.
    expect(JSON.stringify(details)).not.toContain("##")
  })

  test("(b) a clean document passes, with and without closing-chapters", () => {
    expect(mergeCheck(cleanDoc())).toEqual({ ok: true, chapters: [] })
    expect(mergeCheck(cleanDoc(), { closingChapters: true })).toEqual({ ok: true, chapters: [] })
    expect(() => assertMergeCheck(cleanDoc(), "merge-check closing-chapters")).not.toThrow()
  })

  test("(c) a figure without a number gives MC-3; a figure without a caption too", () => {
    const d = cleanDoc()
    d.chapters[1]!.sections = [section("Kebutuhan", [figure("Peta kebutuhan", "Gambar")])]
    expect(mergeCheck(d)).toEqual({ ok: false, code: "CHAPTER_INCOMPLETE", chapters: [{ chapter: "2", rule: "MC-3" }] })

    const e = cleanDoc()
    e.chapters[2]!.sections = [section("Lapisan", [figure("   ")])]
    expect(mergeCheck(e)).toEqual({ ok: false, code: "CHAPTER_INCOMPLETE", chapters: [{ chapter: "3", rule: "MC-3" }] })
  })

  test("(c) a snapshot numbering entry counts as the number", () => {
    const d = cleanDoc()
    d.chapters[1]!.sections = [section("Kebutuhan", [figure("Peta kebutuhan", "", "blk-fig-1")])]
    expect(mergeCheck(d).ok).toBe(false)
    expect(mergeCheck({ schema: "studio.norm/v1", doc: d, numbering: { "blk-fig-1": "Gambar 2.1" } }).ok).toBe(true)
  })

  test("(d) closing-chapters with SPESIFIKASI missing gives MC-4; without the token MC-4 is not applied", () => {
    const d = cleanDoc()
    d.chapters.pop()
    expect(mergeCheck(d, { closingChapters: true })).toEqual({
      ok: false,
      code: "CHAPTER_INCOMPLETE",
      chapters: [{ chapter: "SPESIFIKASI", rule: "MC-4" }],
    })
    expect(mergeCheck(d)).toEqual({ ok: true, chapters: [] })
    expect(() => assertMergeCheck(d, "merge-check")).not.toThrow()
    expect(() => assertMergeCheck(d, "merge-check, closing-chapters")).toThrow(StoreError)
  })

  test("(d) a closing chapter that is not among the last two before the annexes gives MC-4 on its key", () => {
    const d = cleanDoc()
    const ri = d.chapters.splice(5, 1)[0]!
    d.chapters.splice(2, 0, ri) // RENCANA IMPLEMENTASI moved to position 3
    const r = mergeCheck(d, { closingChapters: true })
    expect(r.ok).toBe(false)
    if (!r.ok) expect(r.chapters).toEqual([{ chapter: "6", rule: "MC-4" }])
  })

  test("(d) numbered titles and trailing LAMPIRAN chapters are read as the spec says", () => {
    const d = cleanDoc()
    d.chapters[5]!.title = { text: "BAB 6 Rencana  Implementasi" }
    d.chapters[6]!.title = { text: "7. Spesifikasi" }
    d.chapters.push(chapter("8", "LAMPIRAN TEKNIS", [para("Lampiran ini memuat data.")]))
    expect(mergeCheck(d, { closingChapters: true })).toEqual({ ok: true, chapters: [] })
  })

  test("MC-1: an empty, number-only or multi-line title is broken; runs are read", () => {
    for (const title of [{ text: "" }, { text: "5." }, { text: "BAB V" }, { text: "INTEGRASI\nBab ini..." }, null]) {
      const d = cleanDoc()
      ;(d.chapters[4] as { title: unknown }).title = title
      const r = mergeCheck(d)
      expect(r.ok ? [] : r.chapters).toEqual([{ chapter: "5", rule: "MC-1" }])
    }
    const ok = cleanDoc()
    ;(ok.chapters[4] as { title: unknown }).title = { runs: [{ t: "INTEGRASI " }, { t: "SISTEM" }] }
    expect(mergeCheck(ok).ok).toBe(true)
  })

  test("MC-2: the first content block must be a non-empty paragraph; layout primitives are skipped; annexes exempt", () => {
    const d = cleanDoc()
    d.chapters[0]!.intro = [figure("Konteks", "Gambar 1.1")]
    d.chapters[2]!.intro = [para("  ")]
    const r = mergeCheck(d)
    expect(r.ok ? [] : r.chapters).toEqual([
      { chapter: "1", rule: "MC-2" },
      { chapter: "3", rule: "MC-2" },
    ])
  })

  test("chapters without keys are named by position; malformed input never throws", () => {
    const d = cleanDoc()
    for (const c of d.chapters) delete (c as { key?: string }).key
    d.chapters[3]!.intro = []
    const r = mergeCheck(d)
    expect(r.ok ? [] : r.chapters).toEqual([{ chapter: "4", rule: "MC-2" }])
    expect(mergeCheck(null).ok).toBe(true)
    expect(mergeCheck({ chapters: [null, 42] }).ok).toBe(false)
  })

  test("trigger tokens come from the row checks field (RC-6)", () => {
    expect(mergeCheckTrigger(undefined)).toEqual({ mergeCheck: false, closingChapters: false })
    expect(mergeCheckTrigger("labels_verified")).toEqual({ mergeCheck: false, closingChapters: false })
    expect(mergeCheckTrigger("Merge-Check; closing-chapters")).toEqual({ mergeCheck: true, closingChapters: true })
    expect(checksTokens("a, b|c  d").size).toBe(4)
    expect(() => assertMergeCheck(matangV2Doc(), "labels_verified")).not.toThrow()
    expect(chapterTerm("BAB 6 Rencana  Implementasi")).toBe("RENCANA IMPLEMENTASI")
    expect(chapterTerm("VII. SPESIFIKASI")).toBe("SPESIFIKASI")
    expect(chapterTerm("CIVIL WORKS")).toBe("CIVIL WORKS")
    expect(chapterIncompleteError([{ chapter: "5", rule: "MC-1" }]).code).toBe("CHAPTER_INCOMPLETE")
  })
})
