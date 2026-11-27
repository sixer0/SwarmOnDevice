// Row PU-1 (Swarm 1.3.5; decisions U12, U16, C55; spec 04 §2.1, §2.2, §2.5, §2.6, AC-PUS-1..4): the fifth provenance
// mark PUSTAKA (◫, EN PUBLISHED) for figures and statements from a source published to the public, the one print
// predicate `isPrintedMark` (PEMASOK, PUSTAKA), the typed maps, DATUM-22 / D20 / C-31, and the markdown alias
// [PUBLIC-SOURCE] -> PUSTAKA. Nothing stored changes: no ParamDef, no template hash, no lint verdict of a stored
// document moves (base values saved by this row before editing: fixtures/pu1-base-*.json).
import { useStudioEnv } from "../ported/_env"
useStudioEnv()
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import type { NormDocSnapshot, StudioDocV1 } from "../../vendor/src/lib/studio/contract"

const PKG = path.resolve(import.meta.dir, "..", "..")
const E = await import("../../vendor/src/lib/studio/contract/enums")
const { PROVENANCE_MARK_TEXT, provenanceMarkLabelText } = await import("../../vendor/src/lib/studio/engine/front/texts")
const { MARK_COLOUR_TOKENS } = await import("../../vendor/src/lib/studio/engine/diagram/core/svg")
const { DIAGRAM_TOKENS } = await import("../../vendor/src/lib/studio/engine/diagram/core/tokens")
const HS = await import("../../vendor/src/lib/studio/engine/html/tables/style")
const DS = await import("../../vendor/src/lib/studio/engine/docx/tables/style")
const { GLYPH_MARK } = await import("../../vendor/src/lib/studio/engine/docx/blocks/semantic")
const { normalizeRegisterEntry } = await import("../../vendor/src/lib/studio/engine/bind")
const { lintStructure } = await import("../../vendor/src/lib/studio/engine/lint/structure")
const { lintLanguage } = await import("../../vendor/src/lib/studio/engine/lint/language")
const { importMarkdownChapter } = await import("../../vendor/src/lib/studio/services/import/markdown")
const { ALL_PARAMS, ALL_PARAM_COUNT } = await import("../../vendor/src/lib/studio/params")
const K = await import("../ported/renderers/_kit")
const C = await import("./_corpus")

const clone = <T,>(x: T): T => JSON.parse(JSON.stringify(x))

// ── AC-PUS-1 ─────────────────────────────────────────────────────────────────────────────────────────────────────

describe("AC-PUS-1: the fifth mark, its labels, glyph and the print predicate", () => {
  test("enum has five values in stored order, PUSTAKA last; glyphs ■ ◈ ◇ △ ◫", () => {
    expect([...E.PROVENANCE_MARKS]).toEqual(["TERUKUR", "DITURUNKAN", "PEMASOK", "ASUMSI", "PUSTAKA"])
    expect(E.PROVENANCE_GLYPHS).toEqual({ TERUKUR: "■", DITURUNKAN: "◈", PEMASOK: "◇", ASUMSI: "△", PUSTAKA: "◫" })
    expect(E.PROVENANCE_GLYPHS.PUSTAKA.codePointAt(0)).toBe(0x25eb)
  })

  test("PROVENANCE_MARK_TEXT keys equal the enum; PUSTAKA = ID PUSTAKA, EN PUBLISHED", () => {
    expect(Object.keys(PROVENANCE_MARK_TEXT)).toEqual([...E.PROVENANCE_MARKS])
    expect(provenanceMarkLabelText("PUSTAKA", "ID")).toBe("PUSTAKA")
    expect(provenanceMarkLabelText("PUSTAKA", "EN")).toBe("PUBLISHED")
    expect(provenanceMarkLabelText("PEMASOK", "EN")).toBe("VENDOR")
  })

  test("isPrintedMark is true for PEMASOK and PUSTAKA only", () => {
    expect([...E.PRINTED_PROVENANCE_MARKS]).toEqual(["PEMASOK", "PUSTAKA"])
    expect(E.PROVENANCE_MARKS.filter((m) => E.isPrintedMark(m))).toEqual(["PEMASOK", "PUSTAKA"])
    for (const v of ["TERUKUR", "DITURUNKAN", "ASUMSI", "pustaka", "PUBLISHED", "", undefined, null, 5]) expect(E.isPrintedMark(v)).toBe(false)
  })

  test("typed maps: diagram glyph and colour token, HTML and DOCX colour fallbacks = the external grey of PEMASOK", async () => {
    expect(DIAGRAM_TOKENS.marks.PUSTAKA).toBe("◫")
    expect(MARK_COLOUR_TOKENS.PUSTAKA).toBe("ink400")
    expect(MARK_COLOUR_TOKENS.PUSTAKA).toBe(MARK_COLOUR_TOKENS.PEMASOK)
    const tpl = await K.canonicalTemplate()
    // No `marks.pustaka.*` param exists (S4-8): the glyph and colour come from the code fallbacks.
    expect(Object.keys(tpl.params).filter((k) => k.startsWith("marks.pustaka"))).toEqual([])
    expect(HS.markGlyph(tpl.params, "PUSTAKA")).toBe("◫")
    expect(HS.markColor(tpl, "PUSTAKA")).toBe(HS.markColor(tpl, "PEMASOK"))
    expect(HS.markColor(tpl, "PEMASOK")).toBe("#6B7783")
    expect(DS.markGlyph(tpl, "PUSTAKA")).toBe("◫")
    const run = DS.markGlyphRun(tpl, "PUSTAKA", undefined)
    expect(run).toEqual({ faceRole: "symbolGlyph", color: DS.markGlyphRun(tpl, "PEMASOK", undefined).color })
    expect(run.color?.toUpperCase()).toBe("6B7783")
    // The four original marks keep their template colours (the fallback is reached only without a param).
    for (const m of ["TERUKUR", "DITURUNKAN", "ASUMSI"] as const) expect(DS.markGlyphRun(tpl, m, undefined).color).toBeDefined()
  })

  test("DOCX import map turns ◫ back into PUSTAKA; register normaliser accepts PUSTAKA", () => {
    expect(GLYPH_MARK.get("◫")).toBe("PUSTAKA")
    expect([...GLYPH_MARK.values()]).toEqual([...E.PROVENANCE_MARKS])
    expect(normalizeRegisterEntry("k", { v: 1, dec: 0, unit: "%", mark: "PUSTAKA", src: "Penulis, Judul, 2021 [B2]" }).mark).toBe("PUSTAKA")
    expect(normalizeRegisterEntry("k", { v: 1, dec: 0, unit: "%", mark: "◫ pustaka", src: "x" }).mark).toBe("PUSTAKA")
  })

  test("font check: the symbol face (DejaVu Sans, faceRole symbolGlyph) has a glyph for U+25EB", () => {
    for (const file of ["DejaVuSans.ttf", "DejaVuSans-Bold.ttf"]) {
      const bytes = readFileSync(path.join(PKG, "vendor", "src", "lib", "studio", "assets", "fonts", file))
      const f = ttf(bytes)
      const gid = f.glyphOf(0x25eb)
      const adv = gid ? f.advance(gid) : 0
      console.log(`[AC-PUS-1 font] ${file}: face "${f.fullName}", U+25EB gid ${gid}, advance ${adv}/${f.unitsPerEm} em; U+25C7 advance ${f.advance(f.glyphOf(0x25c7))}`)
      expect(gid).toBeGreaterThan(0)
      expect(adv).toBeGreaterThan(0)
    }
  })
})

// ── AC-PUS-2 ─────────────────────────────────────────────────────────────────────────────────────────────────────

describe("AC-PUS-2: no ParamDef, no template hash moves", () => {
  test("registry param count unchanged (806) and no marks.pustaka.* key", () => {
    expect(ALL_PARAM_COUNT).toBe(806)
    expect(ALL_PARAMS).toHaveLength(806)
    expect(ALL_PARAMS.filter((d: { key: string }) => /pustaka/i.test(d.key))).toEqual([])
  })

  test("paramsSha256 of every built-in template equals base", async () => {
    const base = JSON.parse(readFileSync(path.join(import.meta.dir, "fixtures", "pu1-base-params-sha.json"), "utf8"))
    const now = await C.builtinParamsSha()
    console.log(`[AC-PUS-2] ${Object.keys(now).length} built-ins:\n${Object.entries(now).map(([s, h]) => `  ${s} ${h}`).join("\n")}`)
    expect(Object.keys(now)).toHaveLength(16)
    expect(now).toEqual(base)
  }, 120_000)
})

// ── AC-PUS-3 ─────────────────────────────────────────────────────────────────────────────────────────────────────

/** A stored v1 fixture (terbit_rev_a: two PEMASOK entries without grade) with extra register entries. */
async function withRegister(extra: Record<string, unknown>, mutate?: (d: any) => void): Promise<{ snap: NormDocSnapshot; tpl: any }> {
  const doc = clone(JSON.parse(readFileSync(path.join(PKG, "test/engine-rev-a/docx/fixtures/terbit_rev_a.json"), "utf8"))) as any
  for (const e of Object.values(doc.register ?? {}) as any[]) if (e.mark === "PEMASOK") e.src = `${e.src} [C3]`
  Object.assign(doc.register, extra)
  mutate?.(doc)
  return { snap: K.snapshotOf(doc as StudioDocV1), tpl: await K.canonicalTemplate() }
}
const statusOf = (issues: Array<{ checkId: string; status: string; detail?: string }>, id: string) => issues.filter((i) => i.checkId === id)

describe("AC-PUS-3: DATUM-22, D20, C-31 and the stored corpus", () => {
  test("DATUM-22: a PUSTAKA register entry without a grade gives a finding naming PUSTAKA", async () => {
    const { snap, tpl } = await withRegister({ kurva_buku: { v: 12, dec: 0, unit: "%", mark: "PUSTAKA", src: "Penulis, Judul Buku, edisi 2, 2021, hlm. 12" } })
    const d22 = statusOf(lintStructure(snap, tpl, "TERBIT"), "DATUM-22")
    expect(d22.map((i) => i.status)).toEqual(["FAIL"])
    expect(d22[0].detail).toContain(`besaran pustaka (PUSTAKA) "kurva_buku" tanpa nilai Admiralty`)
  })

  test("DATUM-22: the same entry with [B2] passes; internal marks need no grade", async () => {
    const { snap, tpl } = await withRegister({
      kurva_buku: { v: 12, dec: 0, unit: "%", mark: "PUSTAKA", src: "Penulis, Judul Buku, edisi 2, 2021, hlm. 12 [B2]" },
      ukur_tim: { v: 3, dec: 0, unit: "kW", mark: "TERUKUR", src: "log meter tim" },
    })
    const d22 = statusOf(lintStructure(snap, tpl, "TERBIT"), "DATUM-22")
    expect(d22.map((i) => i.status)).toEqual(["PASS"])
    expect(d22[0].detail).toMatch(/klaim eksternal bernilai Admiralty/)
  })

  test("DATUM-22: the PEMASOK finding text is unchanged (byte for byte)", async () => {
    const { snap, tpl } = await withRegister({}, (d) => {
      for (const e of Object.values(d.register) as any[]) if (e.mark === "PEMASOK") e.src = e.src.replace(" [C3]", "")
    })
    const d22 = statusOf(lintStructure(snap, tpl, "TERBIT"), "DATUM-22")
    expect(d22.map((i) => i.detail)).toEqual([
      `besaran pemasok "beban_sensor_w" tanpa nilai Admiralty di sumbernya (DT-25)`,
      `besaran pemasok "beban_server_w" tanpa nilai Admiralty di sumbernya (DT-25)`,
    ])
  })

  test("D20: a PUSTAKA entry alone makes the Admiralty scale 'used'", async () => {
    const { snap, tpl } = await withRegister({ kurva_buku: { v: 12, dec: 0, unit: "%", mark: "PUSTAKA", src: "Penulis, Judul, 2021 [B2]" } }, (d) => {
      for (const e of Object.values(d.register) as any[]) if (e.mark === "PEMASOK") e.mark = "TERUKUR"
    })
    const d20 = statusOf(lintStructure(snap, tpl, "TERBIT"), "D20")
    expect(d20.length).toBeGreaterThan(0)
    expect(d20.map((i) => i.detail ?? "").join(" ")).not.toContain("tidak berlaku")
    const { snap: s0 } = await withRegister({}, (d) => {
      for (const e of Object.values(d.register) as any[]) if (e.mark === "PEMASOK") e.mark = "TERUKUR"
    })
    const d20none = statusOf(lintStructure(s0, tpl, "TERBIT"), "D20")
    expect(d20none.map((i) => i.detail ?? "").join(" ")).toContain("tidak berlaku")
  })

  test("C-31: counts the ◫ glyph, not the word PUSTAKA (DAFTAR PUSTAKA heading)", async () => {
    const para = (text: string) => (d: any) => {
      const blocks = d.chapters[0].sections[0].blocks
      blocks.unshift({ type: "paragraph", text })
    }
    const words = "Daftar ini memuat rujukan yang dipakai dalam kajian dan dibaca oleh tim penilai."
    const count = async (text: string) => {
      const { snap, tpl } = await withRegister({}, para(text))
      const c31 = statusOf(lintLanguage(snap, tpl.params), "C-31")
      return Number(/^(\d+) tanda/.exec(c31[0].detail ?? "")?.[1])
    }
    const base = await count(words)
    expect(await count(`DAFTAR PUSTAKA. ${words}`)).toBe(base)
    expect(await count(`Nilai ◫ dari buku. ${words}`)).toBe(base + 1)
    expect(await count(`Nilai PEMASOK dari lembar data. ${words}`)).toBe(base + 1)
  })

  test("stored corpus: release verdict per tier, every check status, DATUM-11 text and DATUM-22/C-31 statuses equal base", async () => {
    const base = JSON.parse(readFileSync(path.join(import.meta.dir, "fixtures", "pu1-base-lint.json"), "utf8")) as Awaited<ReturnType<typeof C.lintCorpus>>
    const now = await C.lintCorpus()
    expect(now.map((v) => v.name)).toEqual(base.map((v) => v.name))
    const st = (xs: string[]) => xs.map((x) => x.split(" ")[0])
    for (const [i, v] of now.entries()) {
      const b = base[i]
      console.log(`[AC-PUS-3] ${v.name}: NOTA ${v.release.NOTA}/${b.release.NOTA}, TERBIT ${v.release.TERBIT}/${b.release.TERBIT}, DATUM-22 ${st(v.checks["DATUM-22"])}, C-31 ${st(v.checks["C-31"])}`)
      // 1.3.5 BK-G2 (spec 04 §2.4, AC-PUS-7): C-30 no longer reports the printed marks (◇ ◫ PEMASOK PUSTAKA, their and bare
      // digraphs), so the benchmark loses one C-30 REPORT per tier (a bare "◇"). C-30 is report-only: it is compared apart,
      // statuses PASS/REPORT only and never more REPORT lines than base; every other check id:status is still equal.
      const noC30 = (all: Record<string, string[]>) => Object.fromEntries(Object.entries(all).map(([t, xs]) => [t, xs.filter((x) => !x.startsWith("C-30:"))]))
      // 1.3.7 row 123-A: DATUM-40 (row 89) and DATUM-41 (row 97) are new checks the 1.3.5 base cannot hold. They are
      // pinned exactly here (NOTA: NOT_RUN, TERBIT: PASS on every corpus entry) and removed before the base comparison,
      // so every pre-1.3.7 check id:status and the release verdict still equal base.
      const NEW_137 = /^DATUM-4[01]:/
      expect(Object.fromEntries(Object.entries(v.all).map(([t, xs]) => [t, xs.filter((x) => NEW_137.test(x))]))).toEqual({
        NOTA: ["DATUM-40:NOT_RUN", "DATUM-41:NOT_RUN"],
        TERBIT: ["DATUM-40:PASS", "DATUM-41:PASS"],
      })
      // 1.3.8 row 123b: DATUM-42..49 (row 54c, F11 kind codes) are new checks the base cannot hold either; measured per tier
      // on every corpus entry (NOTA: NOT_RUN, TERBIT: PASS, as DATUM-40/41), removed before the base comparison.
      const NEW_138 = /^DATUM-4[2-9]:/
      const D138 = ["42", "43", "44", "45", "46", "47", "48", "49"]
      expect(Object.fromEntries(Object.entries(v.all).map(([t, xs]) => [t, xs.filter((x) => NEW_138.test(x))]))).toEqual({
        NOTA: D138.map((n) => `DATUM-${n}:NOT_RUN`),
        TERBIT: D138.map((n) => `DATUM-${n}:PASS`),
      })
      const no137 = (all: Record<string, string[]>) => Object.fromEntries(Object.entries(all).map(([t, xs]) => [t, xs.filter((x) => !NEW_137.test(x) && !NEW_138.test(x))]))
      expect(Object.values(b.all).flat().filter((x) => NEW_137.test(x) || NEW_138.test(x))).toEqual([])
      expect({ name: v.name, release: v.release, all: noC30(no137(v.all)) }).toEqual({ name: b.name, release: b.release, all: noC30(b.all) })
      for (const [t, xs] of Object.entries(v.all)) {
        const c30 = (ys: string[]) => ys.filter((x) => x.startsWith("C-30:"))
        expect(c30(xs).filter((x) => x !== "C-30:PASS" && x !== "C-30:REPORT")).toEqual([])
        expect(c30(xs).filter((x) => x === "C-30:REPORT").length).toBeLessThanOrEqual(c30(b.all[t as "NOTA"]).filter((x) => x === "C-30:REPORT").length)
      }
      expect(v.checks["DATUM-11"]).toEqual(b.checks["DATUM-11"])
      expect(st(v.checks["DATUM-22"])).toEqual(st(b.checks["DATUM-22"]))
      expect(st(v.checks["C-31"])).toEqual(st(b.checks["C-31"]))
      // DATUM-22 findings (PEMASOK) keep their text; only the no-claim summary names PUSTAKA now.
      expect(v.checks["DATUM-22"].filter((x) => x.startsWith("FAIL"))).toEqual(b.checks["DATUM-22"].filter((x) => x.startsWith("FAIL")))
    }
  }, 120_000)
})

// ── AC-PUS-4 ─────────────────────────────────────────────────────────────────────────────────────────────────────

describe("AC-PUS-4: markdown import", () => {
  const railMarks = (md: string) => {
    const r = importMarkdownChapter(md, { chapterKey: "1" }) as any
    const out: string[] = []
    JSON.stringify(r, (k, v) => {
      if (k === "rail" && Array.isArray(v)) for (const l of v) if (l?.kind === "mark") out.push(l.mark)
      if (k === "provenance" && Array.isArray(v)) for (const m of v) out.push(`src:${m}`)
      return v
    })
    return { marks: out, warnings: JSON.stringify(r) }
  }

  test("[PUBLIC-SOURCE] imports as PUSTAKA (since 1.3.5; before TERUKUR), with the alias warning", () => {
    const r = railMarks("# Bab\n\n[PUBLIC-SOURCE] Angka ini diambil dari buku terbitan umum.\n")
    expect(r.marks).toEqual(["PUSTAKA"])
    expect(r.warnings).toContain("mapped to provenance PUSTAKA")
  })

  test("[PUSTAKA] imports directly; [VENDOR] is still PEMASOK", () => {
    expect(railMarks("# Bab\n\n[PUSTAKA] Angka dari standar terbit.\n").marks).toEqual(["PUSTAKA"])
    expect(railMarks("# Bab\n\n[VENDOR] Angka dari lembar data.\n").marks).toEqual(["PEMASOK"])
  })

  test("a SOURCE line carries [PUSTAKA] and [PUBLIC-SOURCE] as PUSTAKA", () => {
    const md = "# Bab\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\nSumber: Penulis, Judul, 2021 [PUSTAKA] [VENDOR]\n"
    expect(railMarks(md).marks.filter((m) => m.startsWith("src:"))).toEqual(["src:PUSTAKA", "src:PEMASOK"])
    const md2 = "# Bab\n\n| A | B |\n|---|---|\n| 1 | 2 |\n\nSumber: Penulis, Judul, 2021 [PUBLIC-SOURCE]\n"
    expect(railMarks(md2).marks.filter((m) => m.startsWith("src:"))).toEqual(["src:PUSTAKA"])
  })
})

// ── minimal TrueType reader (cmap format 4, hmtx, name) for the font check ─────────────────────────────────────

function ttf(d: Uint8Array) {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength)
  const tables: Record<string, number> = {}
  for (let i = 0; i < v.getUint16(4); i++) {
    const at = 12 + 16 * i
    tables[String.fromCharCode(...d.subarray(at, at + 4))] = v.getUint32(at + 8)
  }
  const unitsPerEm = v.getUint16(tables.head + 18)
  const numHMetrics = v.getUint16(tables.hhea + 34)
  const glyphOf = (cp: number): number => {
    const off = tables.cmap
    for (let i = 0; i < v.getUint16(off + 2); i++) {
      const o = off + v.getUint32(off + 4 + 8 * i + 4)
      if (v.getUint16(o) !== 4) continue
      const seg = v.getUint16(o + 6) / 2
      for (let s = 0; s < seg; s++) {
        const end = v.getUint16(o + 14 + 2 * s)
        const start = v.getUint16(o + 16 + 2 * seg + 2 * s)
        if (cp < start || cp > end) continue
        const delta = v.getInt16(o + 16 + 4 * seg + 2 * s)
        const ro = o + 16 + 6 * seg + 2 * s
        const rangeOffset = v.getUint16(ro)
        if (rangeOffset === 0) return (cp + delta) & 0xffff
        const g = v.getUint16(ro + rangeOffset + 2 * (cp - start))
        return g === 0 ? 0 : (g + delta) & 0xffff
      }
    }
    return 0
  }
  const advance = (gid: number) => v.getUint16(tables.hmtx + 4 * Math.min(gid, numHMetrics - 1))
  let fullName = ""
  const n = tables.name
  const strings = n + v.getUint16(n + 4)
  for (let i = 0; i < v.getUint16(n + 2); i++) {
    const r = n + 6 + 12 * i
    if (v.getUint16(r + 6) !== 4) continue
    const len = v.getUint16(r + 8)
    const so = strings + v.getUint16(r + 10)
    const plat = v.getUint16(r)
    fullName = plat === 3 || plat === 0
      ? String.fromCharCode(...Array.from({ length: len / 2 }, (_, k) => v.getUint16(so + 2 * k)))
      : String.fromCharCode(...d.subarray(so, so + len))
    if (plat === 3) break
  }
  return { unitsPerEm, glyphOf, advance, fullName }
}
