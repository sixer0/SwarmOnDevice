// Swarm 1.3.5 CS-7a (spec 03_comm_spec §4; register §13.2): port of the GSP checkers, structural rules.
// C-30 identifier skema dalam prosa, C-33 konvensi numerik, C-38 panjang kalimat: report only (limit "lapor").
// AC-LNT-1 pins live in row67 / rel127-t18 / lint-structure-language / lint-registry-133; this file covers
// AC-LNT-2 (release safety), AC-LNT-3 (recall), AC-LNT-4 (precision) and the pure cores the free-text tool reads.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { lintLanguage } from "../../vendor/src/lib/studio/engine/lint/language"
import { findSchemaIdentifiers } from "../../vendor/src/lib/studio/engine/lint/language/comm-kitchen"
import { findNumberFormats, numberVariants } from "../../vendor/src/lib/studio/engine/lint/language/comm-numbers"
import { findLongSentences, meanSentenceLength, sentenceSpans } from "../../vendor/src/lib/studio/engine/lint/language/sentence-length"
import { getLintDef, isLintImplemented } from "../../vendor/src/lib/studio/registry/lint"
import { defaultEnforcement } from "../../vendor/src/lib/studio/engine/lint/structure/enforcement"
import { releaseFor } from "../../vendor/src/lib/studio/services/render/lint"
import { checkLint } from "../../src/mcp-host/verify/static-checks"
import { loadBenchmarkDoc, makeDoc, snapshotOf } from "../ported/engine-core/fixtures"
import { listFixtures, lintFixture, readFixture } from "./fixture-doc"

const OWN = ["C-30", "C-33", "C-38"] as const
/** The five ported rules (spec §4.2); ids whose scanner is not yet landed are skipped (CS-7b adds C-A4, C-16.6). */
const PORTED = ["C-30", "C-33", "C-38", "C-A4", "C-16.6"]
const live = (id: string) => isLintImplemented(getLintDef(id)!)
/** AC-LNT-4 justified exceptions, each with its reason in FIXTURES.md (at most 2 per rule). */
const EXCEPTIONS: Record<string, string[]> = {
  // BK-G2 (C42): the C-38 exception for en/good/G03 is gone; "Profile S." now ends a sentence
  // CS-7b: manual-mode fixtures whose wrong example sits in a lint-off region (Studio has no lint-off marker)
  "C-A4": ["id/good/G11_manual_lint_off.md"],
  "C-16.6": ["en/good/G09_manual_excerpt.md", "id/good/G11_manual_lint_off.md"],
}

const findings = (out: ReturnType<typeof lintLanguage>, id: string) => out.filter((i) => i.checkId === id && i.status !== "PASS")

describe("CS-7a registry rows", () => {
  test("C-30, C-33 and C-38: group C, module language, limit lapor -> report, TERBIT/SERAH, implemented, never block", () => {
    for (const id of OWN) {
      const d = getLintDef(id)!
      expect([id, d.group, d.module, d.limit, defaultEnforcement(d), [...d.tiers], d.blocksIngest, isLintImplemented(d)]).toEqual([
        id, "C", "language", "lapor", "report", ["TERBIT", "SERAH"], false, true,
      ])
    }
    expect(getLintDef("C-38")!.ruleRef).toBe("I-01, I-03, S-01")
    expect(getLintDef("C-38")!.paramRef).toBeUndefined() // spec S-5
  })
})

describe("AC-LNT-3 recall and AC-LNT-4 precision on the derived fixtures", () => {
  const files = listFixtures()
  test("fixture set: 11 ID good, 43 EN good, and the bad fixtures of FIXTURES.md", () => {
    expect(files.filter((f) => f.startsWith("id/good/")).length).toBe(11)
    expect(files.filter((f) => f.startsWith("en/good/")).length).toBe(43)
    const listed = readFileSync(path.join(import.meta.dir, "FIXTURES.md"), "utf8")
    for (const f of files) expect([f, listed.includes(`| ${f} |`)]).toEqual([f, true])
  })
  for (const f of files.filter((x) => x.includes("/bad/"))) {
    test(`recall ${f}`, () => {
      const fx = readFixture(f)
      const out = lintFixture(fx)
      for (const id of fx.expect.filter((x) => PORTED.includes(x) && live(x))) {
        expect([id, findings(out, id).length > 0]).toEqual([id, true])
        expect(findings(out, id).every((i) => i.status === "REPORT")).toBe(true)
      }
    })
  }
  test("precision: every good fixture gives 0 findings for the live ported rules, apart from the listed exceptions", () => {
    const hits: string[] = []
    for (const f of files.filter((x) => x.includes("/good/"))) {
      const out = lintFixture(readFixture(f))
      for (const id of PORTED.filter(live)) if (findings(out, id).length && !(EXCEPTIONS[id] ?? []).includes(f)) hits.push(`${id} ${f}`)
    }
    expect(hits).toEqual([])
    for (const [id, list] of Object.entries(EXCEPTIONS)) expect([id, list.length <= 2]).toEqual([id, true])
  })
})

describe("AC-LNT-2 release safety", () => {
  const trigger = [
    { type: "paragraph", text: "Skrip hitung_daya.py di /srv/kajian/data membaca nilai ■ dari register sebelum laporan dikirim." },
    { type: "paragraph", text: "Nilai kontrak Rp. 1,250,000,000 dan cadangan Rp24.500.000 dibayar dalam dua tahap pekerjaan." },
    {
      type: "paragraph",
      text:
        "Sistem pemantauan perimeter yang diusulkan untuk kompleks kantor akan dipasang pada pagar sepanjang seribu meter dengan sensor getar dan kamera termal yang terhubung ke ruang kendali utama melalui jaringan serat optik yang disediakan oleh pihak penyedia jasa tanpa tambahan biaya.",
    },
  ]
  for (const tier of ["TERBIT", "SERAH"] as const) {
    test(`${tier}: each of C-30, C-33, C-38 reports, release PASS, LINT verify PASS`, () => {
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
  test("bundled benchmark document: the three rules give PASS or REPORT only (never FAIL)", () => {
    const out = lintLanguage(snapshotOf(loadBenchmarkDoc() as never), {})
    const mine = out.filter((i) => (OWN as readonly string[]).includes(i.checkId))
    console.log(`cs7a benchmark: ${OWN.map((id) => `${id} ${mine.filter((i) => i.checkId === id).map((i) => i.status).join("/")}`).join("; ")}`)
    expect(mine.length).toBeGreaterThanOrEqual(3)
    expect(mine.filter((i) => i.status !== "PASS" && i.status !== "REPORT")).toEqual([])
  })
})

describe("pure cores (offsets for studio_text_check)", () => {
  test("C-30: offsets point at the token; URLs, e-mail, .docx titles, Node.js and source brackets stay quiet", () => {
    const t = "Lihat calc_storage.py:12 dan /home/tim/data. Hash 9a03ee5c5a3bb174 dan § 4 serta [TERUKUR, B2]."
    const hits = findSchemaIdentifiers(t)
    expect(hits.map((h) => t.slice(h.start, h.end))).toEqual(["calc_storage.py:12", "/home/tim/data", "9a03ee5c5a3bb174", "§ 4", "[TERUKUR, B2]"]) // BK-G2 (spec 04 §2.4): a printed mark's digraph [PEMASOK, B2] is no longer reported
    expect(findSchemaIdentifiers("Unduh https://contoh.id/a_b, kirim ke nama_tim@contoh.id, baca Laporan_Akhir.docx dan pakai Node.js [Datasheet C3].")).toEqual([])
    expect(findSchemaIdentifiers("Key: ■ diukur, ◈ diturunkan.")).toEqual([])
    expect(findSchemaIdentifiers("Angka 1234567890123 bukan hash.")).toEqual([])
  })
  test("C-33: classes, variants and wrong forms per language", () => {
    const id = findNumberFormats("Biaya Rp. 1,250,000 dan 12.5 juta, 18% dan 20 persen.", "ID")
    expect(id.filter((h) => h.wrong).length).toBe(2)
    expect(numberVariants([{ where: "p1", text: "Rp 5.000 dan Rp6.000; 18 % dan 18%." }], "ID", 1).map((v) => v.cls).sort()).toEqual(["Rupiah", "persen"])
    expect(numberVariants([{ where: "p1", text: "Rp 5.000 dan Rp 6.000; 18 % dan 19 %." }], "ID", 1)).toEqual([])
    const en = findNumberFormats("The budget is Rp 1.250.000 and 12.5 TB, version 2.1 GB.", "EN")
    expect(en.filter((h) => h.wrong).length).toBe(2) // Rp, and Indonesian thousands
    expect(findNumberFormats("Versi 2.5 MB dan pukul 14.00 jam.", "ID").filter((h) => h.cls === "desimal")).toEqual([])
  })
  test("C-38: caps 32 ID / 35 EN, mean over 20 from 5 sentences, label-value lines excluded, offsets map back", () => {
    const words = (n: number) => "Kata " + Array.from({ length: n - 1 }, (_, i) => `kata${i}`).join(" ") + "."
    expect(findLongSentences(words(33), "ID").length).toBe(1)
    expect(findLongSentences(words(33), "EN").length).toBe(0)
    expect(findLongSentences(words(36), "EN").length).toBe(1)
    const para = `Pendek  sekali   di sini.\n${words(33)}`
    const s = sentenceSpans(para)
    expect(para.slice(s[1].start, s[1].end)).toBe(words(33))
    expect(meanSentenceLength(Array.from({ length: 5 }, () => words(21))).over).toBe(true)
    expect(meanSentenceLength(Array.from({ length: 4 }, () => words(21))).over).toBe(false)
    expect(meanSentenceLength(["Lokasi: gudang timur lantai dua.", "Satu dua tiga empat."]).sentences).toBe(1)
  })
})
