// Swarm 1.3.5 CS-7b (spec 03_comm_spec §4.2, §4.8; register §13.2): port of the GSP checkers, lexicon rules.
// C-A4 daftar hitam batas kata, C-16.6 tujuh kelas kata terlarang (classes 3 and 7): report only (limit "lapor").
// Recall (AC-LNT-3) and precision (AC-LNT-4) over the derived fixtures run in cs7a-structural-rules.test.ts for
// every live ported id; this file covers the registry rows, AC-LNT-2 (release safety), AC-LNT-5 (language and
// P11-23), AC-LNT-7 (no catastrophic backtracking), the lexicon file pins and the pure core.
import { describe, expect, test } from "bun:test"
import { readFileSync, statSync } from "node:fs"
import path from "node:path"
import { lintLanguage } from "../../vendor/src/lib/studio/engine/lint/language"
import { buildContext, LANGUAGE_SCANNERS } from "../../vendor/src/lib/studio/engine/lint/language/checks"
import { findLexiconHits } from "../../vendor/src/lib/studio/engine/lint/language/comm-lexicon"
import { extractLayers } from "../../vendor/src/lib/studio/engine/lint/language/prose"
import { getLintDef, isLintImplemented } from "../../vendor/src/lib/studio/registry/lint"
import { defaultEnforcement } from "../../vendor/src/lib/studio/engine/lint/structure/enforcement"
import { releaseFor } from "../../vendor/src/lib/studio/services/render/lint"
import { checkLint } from "../../src/mcp-host/verify/static-checks"
import { loadBenchmarkDoc, makeDoc, snapshotOf } from "../ported/engine-core/fixtures"
import { markdownSnapshot } from "./fixture-doc"

const OWN = ["C-A4", "C-16.6"] as const
const LEXICON = path.join(import.meta.dir, "../../vendor/src/lib/studio/engine/lint/language/comm-lexicon.json")
const findings = (out: ReturnType<typeof lintLanguage>, id: string) => out.filter((i) => i.checkId === id && i.status !== "PASS")
const lint = (text: string, lang: "ID" | "EN", params: Record<string, unknown> = {}) =>
  lintLanguage(markdownSnapshot(text, lang) as never, params as never)
const hits = (text: string, lang: "ID" | "EN", rule: "C-A4" | "C-16.6") => findLexiconHits(text, lang, rule).map((h) => text.slice(h.start, h.end))

const ID_BAD = "Hal ini terjadi karena analisa resiko yg belum selesai. Kalau kamu cek, kapasitasnya masih banget cukup dan sistemnya komprehensif."
const EN_BAD = "It is worth noting that the robust platform stores all informations, in order to leverage the ecosystem."

describe("CS-7b registry rows", () => {
  test("C-A4 and C-16.6: group C, module language, limit lapor -> report, TERBIT/SERAH, implemented, paramRef kept, never block", () => {
    for (const id of OWN) {
      const d = getLintDef(id)!
      expect([id, d.group, d.module, d.limit, defaultEnforcement(d), [...d.tiers], d.blocksIngest, isLintImplemented(d)]).toEqual([
        id, "C", "language", "lapor", "report", ["TERBIT", "SERAH"], false, true,
      ])
    }
    expect(getLintDef("C-A4")!.paramRef).toBe("lexicon.blacklistA4.wordBoundary")
    expect(getLintDef("C-16.6")!.paramRef).toBe("lexicon.forbiddenClasses")
  })
})

describe("AC-LNT-2 release safety", () => {
  const trigger = [
    { type: "paragraph", text: "Hal ini terjadi karena analisa resiko belum selesai dalam rangka untuk pengujian." },
    { type: "paragraph", text: "Pendekatan ini komprehensif dan holistik, sehingga hasil uji tetap PASS." },
  ]
  for (const tier of ["TERBIT", "SERAH"] as const) {
    test(`${tier}: each of C-A4, C-16.6 reports, release PASS, LINT verify PASS`, () => {
      const out = lintLanguage(snapshotOf(makeDoc({ tier, blocks: trigger }) as never), {})
      for (const id of OWN) {
        expect([id, findings(out, id).length > 0, findings(out, id).every((i) => i.status === "REPORT")]).toEqual([id, true, true])
      }
      const mine = out.filter((i) => (OWN as readonly string[]).includes(i.checkId))
      expect(releaseFor(mine, tier)).toBe("PASS")
      const v = checkLint({ format: "html", lintReport: { checks: mine, tier }, lintVerdict: "PASS", tier } as never)
      expect(v.status).toBe("PASS")
    })
  }
  test("bundled benchmark document: the two rules give PASS or REPORT only (never FAIL)", () => {
    const out = lintLanguage(snapshotOf(loadBenchmarkDoc() as never), {})
    const mine = out.filter((i) => (OWN as readonly string[]).includes(i.checkId))
    console.log(`cs7b benchmark: ${OWN.map((id) => `${id} ${mine.filter((i) => i.checkId === id).map((i) => i.status).join("/")}`).join("; ")}`)
    expect(mine.length).toBeGreaterThanOrEqual(2)
    expect(mine.filter((i) => i.status !== "PASS" && i.status !== "REPORT")).toEqual([])
  })
})

describe("AC-LNT-5 language and parameters", () => {
  test("an EN document gets no ID-lexicon findings, and the reverse", () => {
    for (const id of OWN) {
      expect([id, "ID text as EN", findings(lint(ID_BAD, "EN"), id)]).toEqual([id, "ID text as EN", []])
      expect([id, "EN text as ID", findings(lint(EN_BAD, "ID"), id)]).toEqual([id, "EN text as ID", []])
      expect([id, "ID", findings(lint(ID_BAD, "ID"), id).length > 0]).toEqual([id, "ID", true])
      expect([id, "EN", findings(lint(EN_BAD, "EN"), id).length > 0]).toEqual([id, "EN", true])
    }
  })
  test("P11-23 false: C-A4 is NOT_RUN and names the key; C-16.6 still runs", () => {
    const out = lint(ID_BAD, "ID", { "lexicon.blacklistA4.wordBoundary": false })
    const a4 = out.filter((i) => i.checkId === "C-A4")
    expect(a4.map((i) => i.status)).toEqual(["NOT_RUN"])
    expect(a4[0].detail).toContain("lexicon.blacklistA4.wordBoundary")
    expect(findings(out, "C-16.6").length).toBeGreaterThan(0)
  })
  test("a bad parameter type gives NOT_RUN naming the key, never a false PASS", () => {
    const a4 = lint(ID_BAD, "ID", { "lexicon.blacklistA4.wordBoundary": "ya" }).filter((i) => i.checkId === "C-A4")
    expect(a4.map((i) => [i.status, (i.detail ?? "").includes("lexicon.blacklistA4.wordBoundary")])).toEqual([["NOT_RUN", true]])
    const c166 = lint(ID_BAD, "ID", { "lexicon.forbiddenClasses": 7 }).filter((i) => i.checkId === "C-16.6")
    expect(c166.map((i) => [i.status, (i.detail ?? "").includes("lexicon.forbiddenClasses")])).toEqual([["NOT_RUN", true]])
  })
  test("C-16.6 runs only the ported classes named in P11-22, and the detail names them", () => {
    const all = findings(lint(ID_BAD, "ID"), "C-16.6")
    expect(all[0].detail).toContain("kelas dijalankan (ID): status mesin kapital, kata peremeh dan kasar-metaforis")
    expect(all[0].detail).toContain("belum diport: riwayat edisi di badan, stempel korporat keliru")
    const only3 = lint(ID_BAD, "ID", { "lexicon.forbiddenClasses": ["status mesin kapital"] }).filter((i) => i.checkId === "C-16.6")
    expect(only3.map((i) => i.status)).toEqual(["PASS"])
    expect(only3[0].detail).toContain("kelas dijalankan (ID): status mesin kapital")
    const none = lint(ID_BAD, "ID", { "lexicon.forbiddenClasses": ["kode mentah dan sidik jari"] }).filter((i) => i.checkId === "C-16.6")
    expect(none.map((i) => [i.status, (i.detail ?? "").includes("C-30")])).toEqual([["PASS", true]])
  })
})

describe("AC-LNT-7 no catastrophic backtracking", () => {
  const SIZE = 64 * 1024
  const fill = (unit: string) => unit.repeat(Math.ceil(SIZE / unit.length)).slice(0, SIZE)
  const inputs: Record<string, string> = {
    "a_": fill("a_"),
    slashes: fill("/"),
    digits: fill("1234567890"),
    punctuation: fill(".,;:!?…-"),
    "dots and spaces": fill(". "),
    "one long word": fill("a"),
    "gap pattern": fill("tekanan "),
    "comma words": fill(", sehingga "),
    "near misses": fill("in order t analis dalam rangka unt "),
    "spaces": "x" + " ".repeat(SIZE - 2) + "y",
  }
  test("each rule finishes a 64 KiB adversarial text in under 200 ms (core and scanner)", () => {
    findLexiconHits("warm-up kompilasi leksikon.", "ID", "C-A4")
    const slow: string[] = []
    const times: string[] = []
    for (const [name, text] of Object.entries(inputs)) {
      for (const lang of ["ID", "EN"] as const) {
        for (const rule of OWN) {
          const t0 = performance.now()
          findLexiconHits(text, lang, rule)
          const ms = performance.now() - t0
          times.push(`${name}/${lang}/${rule} ${ms.toFixed(1)}`)
          if (ms >= 200) slow.push(`${name}/${lang}/${rule} ${ms.toFixed(1)} ms`)
        }
      }
      // Scanner adapter over a one-paragraph document (the shared context is built first and not timed).
      for (const lang of ["ID", "EN"] as const) {
        const snap = markdownSnapshot(text, lang) as never
        const ctx = buildContext(extractLayers(snap), {}, lang, snap)
        for (const rule of OWN) {
          const t0 = performance.now()
          LANGUAGE_SCANNERS[rule](ctx)
          const ms = performance.now() - t0
          times.push(`${name}/${lang}/${rule}/scanner ${ms.toFixed(1)}`)
          if (ms >= 200) slow.push(`${name}/${lang}/${rule} scanner ${ms.toFixed(1)} ms`)
        }
      }
    }
    console.log(`cs7b timing (ms, max): ${Math.max(...times.map((t) => Number(t.split(" ").pop()))).toFixed(1)}`)
    expect(slow).toEqual([])
  })
})

describe("lexicon file (comm-lexicon.json)", () => {
  const raw = JSON.parse(readFileSync(LEXICON, "utf8"))
  const count = (rule: string, lang: string, cls: string) =>
    raw[rule][lang].filter((g: { cls: string }) => g.cls === cls).reduce((a: number, g: { entries: unknown[] }) => a + g.entries.length, 0)
  test("size <= 24 KB (spec 4.4) and the shipped list caps (spec 4.2)", () => {
    const bytes = statSync(LEXICON).size
    console.log(`comm-lexicon.json ${bytes} B`)
    expect(bytes).toBeLessThanOrEqual(24 * 1024)
    expect(count("C-A4", "ID", "kata tidak baku")).toBeLessThanOrEqual(40)
    expect(count("C-A4", "EN", "mass-noun plural")).toBeLessThanOrEqual(9)
    expect(count("C-A4", "EN", "calque")).toBeLessThanOrEqual(25)
  })
  test("W-06 terms-of-art risk words are not in the EN figurative nouns (spec 4.2)", () => {
    const nouns = raw["C-16.6"].EN.filter((g: { kind?: string }) => g.kind === "figurative noun").flatMap((g: { entries: string[] }) => g.entries)
    for (const w of ["spine", "seam", "fabric", "heartbeat", "posture", "layer"]) expect([w, nouns.includes(w)]).toEqual([w, false])
  })
  test("general usage only: every entry outside the class-3 status list is lower case, so no name can hide in it", () => {
    const groups = ["C-A4", "C-16.6"].flatMap((r) => ["ID", "EN"].flatMap((l) => raw[r][l]))
    const entries = groups
      .filter((g: { exact?: boolean }) => g.exact !== true)
      .flatMap((g: { entries: Array<string | { pattern: string }> }) => g.entries.map((e) => (typeof e === "string" ? e : e.pattern)))
    expect(entries.filter((e: string) => e !== e.toLowerCase())).toEqual([])
    expect(groups.filter((g: { exact?: boolean }) => g.exact === true).map((g: { cls: string }) => g.cls)).toEqual(["status mesin kapital", "status mesin kapital"])
  })
})

describe("pure core (offsets for studio_text_check)", () => {
  test("offsets point at the matched text; whole words only; one hit per place", () => {
    const t = "Tim menyusun analisa resiko; sistimatis dan praktek-praktek tidak dihitung, analisanya juga tidak."
    expect(hits(t, "ID", "C-A4")).toEqual(["analisa", "resiko"])
    expect(hits("Jaringan menjadi garda terdepan.", "ID", "C-16.6")).toEqual(["garda terdepan"])
    expect(hits("Tekanan terberat jatuh di tahap uji.", "ID", "C-16.6")).toEqual(["Tekanan terberat jatuh"])
  })
  test("noDigit: promo and quality words only in a sentence without a digit", () => {
    expect(hits("Kinerja sistem meningkat secara signifikan.", "ID", "C-16.6")).toEqual(["secara signifikan"])
    expect(hits("Kinerja meningkat signifikan, dari 40 % menjadi 70 %.", "ID", "C-16.6")).toEqual([])
    expect(hits("The design is robust. It survived 3 drops.", "EN", "C-16.6")).toEqual(["robust"])
    expect(hits("The mount is robust to 3 g of vibration.", "EN", "C-16.6")).toEqual([])
  })
  test("start: openers and summary flourishes only at the start of a sentence", () => {
    expect(hits("Berikut adalah ringkasan. Daftar berikut adalah lampiran.", "ID", "C-16.6")).toEqual(["Berikut adalah"])
    expect(hits("Ultimately, the agency decides. The cost is ultimately borne by the buyer.", "EN", "C-16.6")).toEqual(["Ultimately"])
  })
  test("trailing clauses after a comma; terms of art are neutralised; class 3 needs full capitals", () => {
    expect(hits("The log is kept, ensuring traceability. Ensuring traceability needs a log.", "EN", "C-16.6")).toEqual([", ensuring"])
    expect(hits("Print the plan in landscape orientation. The threat landscape changes.", "EN", "C-16.6")).toEqual(["landscape"])
    expect(hits("The test result is PASS. Every pass is logged.", "EN", "C-16.6")).toEqual(["PASS"])
    expect(hits("Hasil uji LULUS.", "ID", "C-16.6")).toEqual(["LULUS"])
  })
})
