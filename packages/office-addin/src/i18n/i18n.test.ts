// U-I18N-01..U-I18N-03 (AC-45; REG rev 5 §8.3; FS FR-52, D16).
import { describe, expect, test } from "bun:test"
import { Glob } from "bun"
import { createTranslate, detectLocale, dictionary } from "./translate"
import { dict as en } from "./en"
import { dict as id } from "./id"
import { REVISION_4_KEYS } from "./register-rev4.fixture"

const params = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map((match) => match[1]).toSorted()
const src = `${import.meta.dir}/..`

async function sources() {
  const files = await Array.fromAsync(new Glob("**/*.{ts,tsx}").scan({ cwd: src }))
  return files.filter((file) => !/\.test\.tsx?$|\.fixture\.ts$|^i18n\/(en|id)\.ts$/.test(file))
}

describe("U-I18N-01 key parity", () => {
  test("en and id hold the same keys with the same {{params}}", () => {
    expect(Object.keys(id).toSorted()).toEqual(Object.keys(en).toSorted())
    for (const key of Object.keys(en) as (keyof typeof en)[]) expect(params(id[key])).toEqual(params(en[key]))
  })

  // 1.3.5 register §3.2: event type names share the office.* shape but are not translation
  // keys (row 36 request, routed to row 37). Only these exact names are skipped.
  const EVENT_NAMES = new Set(["office.action.requested", "office.action.cancelled"])

  test("every office.* key referenced in src exists in en.ts", async () => {
    const used = new Set<string>()
    for (const file of await sources()) {
      const text = await Bun.file(`${src}/${file}`).text()
      for (const match of text.matchAll(/["'`](office\.[a-z]+(?:\.[A-Za-z]+)*)["'`]/g))
        if (!EVENT_NAMES.has(match[1]!)) used.add(match[1]!)
    }
    expect(used.size).toBeGreaterThan(40)
    expect([...used].filter((key) => !(key in en))).toEqual([])
  })
})

describe("U-I18N-02 detection", () => {
  test("displayLanguage first, then navigator.language, then en; id* maps to id", () => {
    expect(detectLocale({ displayLanguage: "id-ID" })).toBe("id")
    expect(detectLocale({ displayLanguage: "id" })).toBe("id")
    expect(detectLocale({ displayLanguage: "en-US" })).toBe("en")
    expect(detectLocale({ displayLanguage: "fr-FR" })).toBe("en")
    expect(detectLocale({})).toBe("en")
    expect(detectLocale({ navigatorLanguage: "id-ID" })).toBe("id")
    expect(detectLocale({ displayLanguage: "en-US", navigatorLanguage: "id-ID" })).toBe("en")
    expect(detectLocale({ displayLanguage: "ida" })).toBe("en")
  })

  test("contentLanguage is never read for the UI language (D16)", async () => {
    for (const file of await sources()) {
      const text = await Bun.file(`${src}/${file}`).text()
      const code = text.replace(/\/\/.*$/gm, "")
      expect({ file, uses: code.includes("contentLanguage") }).toEqual({ file, uses: false })
    }
  })

  test("a key missing from id falls back to en; params are filled", () => {
    expect(dictionary("id")["office.title"]).toBe("Swarm")
    const t = createTranslate("id")
    expect(t("office.reply.insert")).toBe("Sisipkan")
    expect(t("office.context.tagChars", { scope: "Pilihan", count: 1204 })).toBe("Pilihan · 1.204 karakter")
    expect(createTranslate("en")("office.context.tagChars", { scope: "Selection", count: 1204 })).toBe(
      "Selection · 1,204 characters",
    )
  })
})

// Rev 4 values replaced by register section 9.2 (1.3.5); the rev 4 fixture keeps the old text.
const RELEASE_135_CHANGED_KEYS = ["office.thread.empty", "office.doc.readOnly"]

describe("U-I18N-03 register rev 4 + rev 6 + rev 7 + 1.3.5 (117 keys)", () => {
  test("en.ts and id.ts each hold exactly 117 office.* keys (81 rev 4 + 3 rev 6, C70 + 5 rev 7, C93 + 28 release 1.3.5, AC-UI-6)", () => {
    expect(Object.keys(en).length).toBe(117)
    expect(Object.keys(en).every((key) => key.startsWith("office."))).toBe(true)
    expect(Object.keys(id).length).toBe(117)
    expect(params(en["office.reply.preview"])).toEqual(["action"])
  })

  test("the 47 revision 4 keys equal the register table character for character", () => {
    expect(REVISION_4_KEYS.length).toBe(47)
    for (const [key, english, indonesian] of REVISION_4_KEYS) {
      if (RELEASE_135_CHANGED_KEYS.includes(key)) continue // value changed in 1.3.5, pinned below
      const actual: { key: string; en: string; id: string } = {
        key,
        en: en[key as keyof typeof en],
        id: id[key as keyof typeof id],
      }
      expect(actual).toEqual({
        key,
        en: english,
        id: indonesian,
      })
    }
  })
})

describe("register rev 6 (C70, M8-07b)", () => {
  const REVISION_6_KEYS = [
    ["office.preview.invisible", "{{count}} hidden characters will be written. They are shown as markers below. Click Write again to confirm.", "{{count}} karakter tersembunyi akan ikut ditulis. Karakter itu ditampilkan sebagai penanda di bawah. Klik Tulis sekali lagi untuk mengonfirmasi."],
    ["office.preview.showAll", "Show all", "Tampilkan semua"],
    ["office.preview.fullText", "Full text that will be written", "Teks lengkap yang akan ditulis"],
  ] as const
  test("the 3 revision 6 keys equal the register text; id uses the Write button verb", () => {
    for (const [key, english, indonesian] of REVISION_6_KEYS) {
      expect(en[key]).toBe(english)
      expect(id[key]).toBe(indonesian)
    }
    expect(params(en["office.preview.invisible"])).toEqual(["count"])
    expect(params(id["office.preview.invisible"])).toEqual(["count"])
    expect(id["office.preview.invisible"]).toContain(id["office.reply.confirm"].split(" ")[0]!)
  })
})

describe("register rev 7 (C93, M8-07c): singular forms", () => {
  const en1 = createTranslate("en")
  const id1 = createTranslate("id")
  test("en: count 1 is singular, count 2 (and 0) plural", () => {
    expect(en1("office.preview.paragraphs", { count: 1 })).toBe("1 paragraph")
    expect(en1("office.preview.paragraphs", { count: 2 })).toBe("2 paragraphs")
    expect(en1("office.preview.paragraphs", { count: 0 })).toBe("0 paragraphs")
    expect(en1("office.preview.chars", { count: 1 })).toBe("1 character")
    expect(en1("office.preview.chars", { count: 2 })).toBe("2 characters")
    expect(en1("office.context.tagChars", { scope: "Selection", count: 1 })).toBe("Selection · 1 character")
    expect(en1("office.context.tagChars", { scope: "Selection", count: 2 })).toBe("Selection · 2 characters")
    expect(en1("office.preview.formulaAsText", { count: 1 })).toBe(
      "1 cell looks like a formula. It is written as text and will not calculate.",
    )
    expect(en1("office.preview.formulaAsText", { count: 2 })).toBe(
      "2 cells look like formulas. They are written as text and will not calculate.",
    )
    expect(en1("office.preview.invisible", { count: 1 })).toBe(
      "1 hidden character will be written. It is shown as a marker below. Click Write again to confirm.",
    )
    expect(en1("office.preview.invisible", { count: 2 })).toBe(
      "2 hidden characters will be written. They are shown as markers below. Click Write again to confirm.",
    )
  })

  test("id: no plural inflection; the .one keys equal the base keys", () => {
    const singular = Object.keys(id).filter((key) => key.endsWith(".one"))
    expect(singular.length).toBe(6)
    for (const key of singular) expect(id[key as keyof typeof id]).toBe(id[key.slice(0, -4) as keyof typeof id])
    expect(id1("office.preview.paragraphs", { count: 1 })).toBe("1 paragraf")
    expect(id1("office.preview.paragraphs", { count: 2 })).toBe("2 paragraf")
    expect(id1("office.preview.formulaAsText", { count: 1 })).toBe(
      "1 sel tampak seperti rumus. Sel tersebut ditulis sebagai teks dan tidak akan dihitung.",
    )
  })

  test("every .one key has a base key with the same params", () => {
    for (const key of Object.keys(en).filter((name) => name.endsWith(".one"))) {
      const base = key.slice(0, -4) as keyof typeof en
      expect(en[base]).toBeDefined()
      expect(params(en[key as keyof typeof en])).toEqual(params(en[base]))
    }
  })
})

describe("release 1.3.5 (AC-UI-6): 28 new keys and 3 changed values", () => {
  const NEW_KEYS = [
    "office.context.tagFile", "office.context.tagFileSelection", "office.activity.label", "office.activity.read",
    "office.activity.wordEdited", "office.activity.excelWritten", "office.activity.formulaSet", "office.activity.verified",
    "office.activity.notVerified", "office.activity.overwritten", "office.activity.overwritten.one", "office.activity.refused",
    "office.activity.appliedAfterStop", "office.activity.cancelled", "office.activity.revert", "office.activity.reverted",
    "office.activity.revertStale", "office.reply.empty", "office.session.legacy", "office.reason.formulaRefused",
    "office.reason.wouldOverwriteFormula", "office.reason.anchorNotFound", "office.reason.anchorAmbiguous",
    "office.reason.trackingUnavailable", "office.reason.readOnly", "office.reason.other", "office.activity.spilled",
    "office.activity.spillUnknown",
  ]
  test("the 28 register keys exist in en and id with matching params", () => {
    expect(NEW_KEYS.length).toBe(28)
    for (const key of NEW_KEYS) {
      expect(key in en).toBe(true)
      expect(key in id).toBe(true)
      expect(params(id[key as keyof typeof id])).toEqual(params(en[key as keyof typeof en]))
    }
  })

  test("changed values: thread.empty, doc.readOnly and the pinned disclosure phrases", () => {
    expect(en["office.thread.empty"]).toBe(
      "Ask about this document or ask Swarm to change it. Swarm reads the whole file. Word edits appear as tracked changes; Excel edits can be undone.",
    )
    expect(id["office.thread.empty"]).toBe(
      "Tanyakan tentang dokumen ini atau minta Swarm mengubahnya. Swarm membaca seluruh file. Perubahan di Word tampil sebagai perubahan terlacak; perubahan di Excel dapat dibatalkan.",
    )
    expect(en["office.doc.readOnly"]).toBe(
      "This document is read-only. You can chat, but Swarm cannot edit it, and Insert and Replace are off.",
    )
    expect(id["office.doc.readOnly"]).toBe(
      "Dokumen ini hanya-baca. Anda tetap dapat mengobrol, tetapi Swarm tidak dapat mengubahnya, dan Sisipkan serta Ganti tidak aktif.",
    )
    expect(en["office.disclosure.body"]).toContain("reads the open document")
    expect(id["office.disclosure.body"]).toContain("membaca dokumen yang terbuka")
    expect(en["office.disclosure.body"]).toContain("Each reply names the provider that answered.")
  })

  test("overwritten: count 1 picks the singular form", () => {
    expect(createTranslate("en")("office.activity.overwritten", { count: 1 })).toBe("1 formula overwritten")
    expect(createTranslate("en")("office.activity.overwritten", { count: 3 })).toBe("3 formulas overwritten")
  })
})
