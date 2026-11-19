// Swarm 1.3.5 row RV-3 (U14, C53; spec 04 §1.5, AC-REV-2, AC-REV-6): the app's copy of the revision label formatter
// equals Studio's vendored one (packages/datum-studio/vendor/src/lib/studio/contract/revision-label.ts), and the panel
// chip prints the one label `Rev D.256` instead of `Rev D · rev 256`.
import { describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { deliverableLinks, formatRevisionCode, formatRevisionLabel } from "./mission-deliverables-model"

// Loaded by a computed path: the app's tsconfig project does not include datum-studio sources (TS6307), and the app
// never imports datum-studio at run time; only this pin test reads the vendored module.
const VENDORED = new URL("../../../../../datum-studio/vendor/src/lib/studio/contract/revision-label.ts", import.meta.url).pathname
const vendored = (await import(VENDORED)) as {
  formatRevisionCode: (letter: string, revisionNo?: number) => string
  formatRevisionLabel: (letter: string, revisionNo?: number) => string
}

const LETTERS = ["A", "C", "Z", "AA", "RevC", "rev C"]
const NUMBERS = [undefined, 0, 1, 12, 999, 1000, 999999]
const REFUSED: Array<[string, number | undefined]> = [
  ["c", 1],
  ["ABC", 1],
  ["", 1],
  ["C1", 1],
  ["C", 1000000],
  ["C", -1],
  ["C", 1.5],
  ["C", Number.NaN],
]

function outcome(fn: (l: string, n?: number) => string, letter: string, no?: number) {
  try {
    return { value: fn(letter, no) }
  } catch (error) {
    return { code: (error as { code?: string }).code }
  }
}

describe("RV-3: app copy of the revision label formatter", () => {
  test("the copy gives the vendored outputs on the fixed case table (letters x numbers)", () => {
    for (const letter of LETTERS)
      for (const no of NUMBERS) {
        const want = { letter, no, code: outcome(vendored.formatRevisionCode, letter, no), label: outcome(vendored.formatRevisionLabel, letter, no) }
        const got = { letter, no, code: outcome(formatRevisionCode, letter, no), label: outcome(formatRevisionLabel, letter, no) }
        expect(got).toEqual(want)
      }
  })

  test("the copy refuses what the vendored formatter refuses, with REV_LABEL_INVALID", () => {
    for (const [letter, no] of REFUSED) {
      const got = outcome(formatRevisionLabel, letter, no)
      expect({ letter, no, got }).toEqual({ letter, no, got: outcome(vendored.formatRevisionLabel, letter, no) })
      expect({ letter, no, got }).toEqual({ letter, no, got: { code: "REV_LABEL_INVALID" } })
    }
  })

  test("spot values: Rev C.012, Rev C.1000, Rev C, Rev AA.007, Rev D.256", () => {
    expect(formatRevisionLabel("C", 12)).toBe("Rev C.012")
    expect(formatRevisionLabel("C", 1000)).toBe("Rev C.1000")
    expect(formatRevisionLabel("C")).toBe("Rev C")
    expect(formatRevisionLabel("AA", 7)).toBe("Rev AA.007")
    expect(formatRevisionLabel("D", 256)).toBe("Rev D.256")
  })

  test("the vendored file is the one the copy names (source text still exports both functions)", () => {
    const src = readFileSync(VENDORED, "utf8")
    expect(src).toContain("export function formatRevisionCode(letter: string, revisionNo?: number): string")
    expect(src).toContain("export function formatRevisionLabel(letter: string, revisionNo?: number): string")
    expect(src).toContain('export const REV_LETTER_PATTERN = "^[A-Z]{1,2}$"')
  })
})

describe("RV-3: panel chip (AC-REV-6)", () => {
  const DIR = "/work/proj-rv3"
  const M = "2026-11-19_rv3"
  const chip = (docRev: unknown, revisionNo: unknown) => {
    const name = "012-GSP-KT-XI-2026 Rev D.256.pdf"
    const links = deliverableLinks(
      [
        {
          path: `deliverables/${M}/${name}`,
          absolutePath: `${DIR}/deliverables/${M}/${name}`,
          format: "PDF",
          docRev,
          revisionNo,
          sha256: "a".repeat(64),
          latest: true,
          present: true,
        } as never,
      ],
      DIR,
    )
    return links[0]?.revision
  }

  test("letter and number: one label Rev D.256", () => {
    expect(chip("D", 256)).toBe("Rev D.256")
    expect(chip("C", 12)).toBe("Rev C.012")
    expect(chip("C", 1000)).toBe("Rev C.1000")
    expect(chip("AA", 7)).toBe("Rev AA.007")
  })

  test("letter only: Rev C; number only: legacy rev 12; neither: empty", () => {
    expect(chip("C", undefined)).toBe("Rev C")
    expect(chip(undefined, 12)).toBe("rev 12")
    expect(chip(undefined, undefined)).toBe("")
    expect(chip("C", -1)).toBe("Rev C")
    expect(chip("C", 1.5)).toBe("Rev C")
  })

  test("a wire letter outside ^[A-Z]{1,2}$ but inside the wire rule prints the legacy Rev X · rev N", () => {
    expect(chip("x1", 256)).toBe("Rev x1 · rev 256")
    expect(chip("ABC", 3)).toBe("Rev ABC · rev 3")
    expect(chip("ABC", undefined)).toBe("Rev ABC")
  })

  test("a letter outside the wire rule is dropped (no change from 1.3.4)", () => {
    expect(chip("Rev D", 256)).toBe("rev 256")
    expect(chip("<b>", 256)).toBe("rev 256")
  })
})
