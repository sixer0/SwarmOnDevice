// Swarm 1.3.7 row 123-D (C68 SR-10): one shared title-block input for the framed sheet. The export
// (V/services/render/figures.ts) and the preview (DS figure-preview-figure.ts) both call `sheetTitleInput`; neither keeps
// its own copy of the fallbacks. The tier follows the render's rule: explicit tier, else the document tier, else NOTA.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { sheetTitleInput } from "../../vendor/src/lib/studio/engine/diagram/sheet/title-input"

const ROOT = path.join(import.meta.dir, "..", "..")

describe("SR-10: one sheet title-block input", () => {
  test("sr10_fallbacks_from_document_meta_never_invented", () => {
    expect(sheetTitleInput("2.1", { rev: "B", issueDate: "2026-11-24", classification: "TERBATAS", tier: "TERBIT" })).toEqual({
      // FX-6: owner = org.shortName catalogue default, sheet = 1/1 (one stand-alone sheet)
      meta: { owner: "GSP", number: "2.1", revision: "B", date: "2026-11-24", classification: "TERBATAS", sheet: "1/1" },
      tier: "TERBIT",
    })
    // blank or non-string values stay absent (the title block reports SHEET_FIELD_MISSING)
    expect(sheetTitleInput("3", { rev: " ", issueDate: 5, classification: null })).toEqual({
      meta: { owner: "GSP", number: "3", revision: undefined, date: undefined, classification: undefined, sheet: "1/1" },
      tier: "NOTA",
    })
    // FX-6: the template's org.shortName wins over the catalogue default; a blank one does not
    expect(sheetTitleInput("3", {}, undefined, "ACME").meta.owner).toBe("ACME")
    expect(sheetTitleInput("3", {}, undefined, "  ").meta.owner).toBe("GSP")
    expect(sheetTitleInput("4", undefined).tier).toBe("NOTA")
  })

  // 1.3.8 row 107 (DIAG 3.3, N-40; P-D13 adds a case): the document docNumber becomes parentNumber (DOKUMEN INDUK)
  test("sr10_doc_number_is_the_parent_number", () => {
    expect(sheetTitleInput("2.1", { docNumber: "ARSIP-001" }).meta.parentNumber).toBe("ARSIP-001")
    expect(sheetTitleInput("2.1", {}).meta.parentNumber).toBeUndefined()
    expect(sheetTitleInput("2.1", { docNumber: "  " }).meta.parentNumber).toBeUndefined()
  })

  test("sr10_tier_rule_is_the_render_rule", () => {
    // explicit (render job) tier wins over the document tier
    expect(sheetTitleInput("1", { tier: "NOTA" }, "SERAH").tier).toBe("SERAH")
    // no explicit tier: the document tier when it is a Studio tier
    expect(sheetTitleInput("1", { tier: "SERAH" }).tier).toBe("SERAH")
    // an unknown tier string is not a tier
    expect(sheetTitleInput("1", { tier: "RAHASIA" }).tier).toBe("NOTA")
  })

  test("sr10_export_and_preview_share_the_helper", () => {
    const exportSrc = readFileSync(path.join(ROOT, "vendor/src/lib/studio/services/render/figures.ts"), "utf8")
    const previewSrc = readFileSync(path.join(ROOT, "src/mcp-host/local-api/routes/figure-preview-figure.ts"), "utf8")
    for (const src of [exportSrc, previewSrc]) {
      expect(src).toContain("sheetTitleInput(solo.id, ")
      // the copied fallback block is gone from both
      expect(src).not.toMatch(/revision: str\(m\.rev\)/)
    }
  })
})
