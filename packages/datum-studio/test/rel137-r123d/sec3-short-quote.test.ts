// Swarm 1.3.7 row 123-D (C67 SEC-3, SEC R-05, verification/02_security.md section 3): a short chat quote bound to an
// option by substring, so "ya" bound option `a` and "ok" bound option `o`. Now an option is named only by its id as a
// whole token or its label as whole words (case-insensitive). A quote naming exactly one option binds that option
// only; a quote naming two or more binds nothing; a quote naming none keeps the old rule (the recommended option).
import { describe, expect, test } from "bun:test"
import { CHAT_QUOTE_SHORT_CHARS, shortQuoteBinds } from "../../src/store/mission/decision-sync.ts"

const A = { id: "a", label: "Lanjut" }
const B = { id: "b", label: "Tunda" }
const C = { id: "c", label: "Batal" }
const OPTS = [A, B, C]

describe("SEC-3: short quote binds by whole option token or label words", () => {
  test("sec3_ya_does_not_bind_option_a_when_b_is_recommended", () => {
    expect("ya".length).toBeLessThan(CHAT_QUOTE_SHORT_CHARS)
    expect(shortQuoteBinds("ya", A, "b", OPTS)).toBe(false)
    expect(shortQuoteBinds("Ya", A, "b", OPTS)).toBe(false)
    // "ya" names no option: the recommended option keeps binding, as before
    expect(shortQuoteBinds("ya", B, "b", OPTS)).toBe(true)
  })

  test("sec3_ok_does_not_bind_option_o", () => {
    const O = { id: "o", label: "Opsi lain" }
    expect(shortQuoteBinds("ok", O, "b", [O, B])).toBe(false)
  })

  test("sec3_whole_token_or_label_words_bind_case_insensitive", () => {
    expect(shortQuoteBinds("a", A, "b", OPTS)).toBe(true)
    expect(shortQuoteBinds("A saja", A, "b", OPTS)).toBe(true)
    expect(shortQuoteBinds("opsi A.", A, "b", OPTS)).toBe(true)
    expect(shortQuoteBinds("LANJUT", A, "b", OPTS)).toBe(true)
    // hyphenated ids are one token: "approve-b" is not named by "b", and "b" is not named by "approve-b"
    const AB = { id: "approve-b", label: "Option B" }
    const AA = { id: "approve-a", label: "Option A" }
    expect(shortQuoteBinds("approve-b", AB, "approve-a", [AA, AB])).toBe(true)
    expect(shortQuoteBinds("option b", AB, "approve-a", [AA, AB])).toBe(true)
    expect(shortQuoteBinds("B saja", AB, "approve-a", [AA, AB])).toBe(false)
  })

  test("sec3_quote_naming_another_option_never_binds_the_recommended_one", () => {
    // "c" names option c only: the recommended option b is not bound by it
    expect(shortQuoteBinds("c", B, "b", OPTS)).toBe(false)
    expect(shortQuoteBinds("c", C, "b", OPTS)).toBe(true)
  })

  test("sec3_ambiguous_short_quote_binds_nothing", () => {
    expect(shortQuoteBinds("a atau c", A, "b", OPTS)).toBe(false)
    expect(shortQuoteBinds("a atau c", C, "b", OPTS)).toBe(false)
    expect(shortQuoteBinds("a atau c", B, "b", OPTS)).toBe(false)
  })

  test("sec3_long_quote_is_unchanged", () => {
    expect(shortQuoteBinds("ya, saya setuju dengan rencana ini", A, "b", OPTS)).toBe(true)
  })
})
