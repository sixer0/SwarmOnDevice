// Swarm 1.3.8 row 109 (H138-15; owner U28 Q1 = D1-c; spec DIAG 3.2): a figure on a framed A3/A1 sheet is
// enlarged only as far as the sheet text floor (GD-06-17: 2.5 mm A3, 3.5 mm A1) needs, never to fill the sheet:
// s = min(fit, max(SHEET_SCALE_MAX = 1.0, floor / minText)). Shrink-to-fit is unchanged; the refusal stays when
// even the floor factor does not fit. Fixtures from spec DIAG 3.2 (row 109 list).
import { describe, expect, test } from "bun:test"
import {
  SHEET_OVERFLOW_CHECK,
  SHEET_SCALE_MAX,
  SHEET_TEXT_MIN_MM,
  buildSheetFrame,
  placeFigureOnSheet,
  type SheetFrame,
} from "@/lib/studio/engine/diagram/sheet/frame"
import { DiagramDefect } from "@/lib/studio/engine/diagram/core/defect"

const A3 = buildSheetFrame("A3")
const A1 = buildSheetFrame("A1")
const fitOf = (s: SheetFrame, w: number, h: number) => Math.min(s.drawingArea.width / w, s.drawingArea.height / h)

const refusal = (fn: () => unknown): DiagramDefect => {
  try {
    fn()
  } catch (e) {
    return e as DiagramDefect
  }
  throw new Error("expected a refusal")
}

describe("row 109: growth to fill is gone", () => {
  test("SHEET_SCALE_MAX is 1.0 on both sizes (N-35)", () => {
    expect(SHEET_SCALE_MAX).toEqual({ A3: 1.0, A1: 1.0 })
  })

  test("text already at or above the floor: scale 1.0 although the sheet has room", () => {
    const pl = placeFigureOnSheet(A3, { widthMm: 166, heightMm: 120, minTextMm: 2.6 })
    expect(fitOf(A3, 166, 120)).toBeGreaterThan(2)
    expect(pl.scale).toBe(1.0)
    expect(pl.width).toBe(166)
    expect(pl.height).toBe(120)
  })

  test("a figure with no text (minText Infinity) is placed at 1.0, not grown", () => {
    expect(placeFigureOnSheet(A1, { widthMm: 128, heightMm: 80, minTextMm: Number.POSITIVE_INFINITY }).scale).toBe(1.0)
  })
})

describe("row 109: enlarged only to the text floor (D1-c)", () => {
  test("A3, 166 x 120, minText 2.08: scale = 2.5 / 2.08 = 1.2019, far under fit", () => {
    const pl = placeFigureOnSheet(A3, { widthMm: 166, heightMm: 120, minTextMm: 2.08 })
    expect(pl.scale).toBeCloseTo(2.5 / 2.08, 12)
    expect(pl.scale).toBeCloseTo(1.2019, 4)
    expect(pl.scale).toBeLessThan(fitOf(A3, 166, 120))
    expect(2.08 * pl.scale).toBeCloseTo(SHEET_TEXT_MIN_MM.A3, 12)
  })

  test("A1, same figure: scale = 3.5 / 2.08 = 1.6827 (1.3.7 gave 2.0)", () => {
    const pl = placeFigureOnSheet(A1, { widthMm: 166, heightMm: 120, minTextMm: 2.08 })
    expect(pl.scale).toBeCloseTo(1.6827, 4)
    expect(pl.scale).toBeLessThan(2.0)
  })

  test("A1, minText 1.7: needs 2.0588, fits, passes (1.3.7 refused it at the 2.0 cap)", () => {
    const pl = placeFigureOnSheet(A1, { widthMm: 166, heightMm: 120, minTextMm: 1.7 })
    expect(pl.scale).toBeCloseTo(3.5 / 1.7, 12)
    expect(pl.scale).toBeCloseTo(2.0588, 4)
  })

  test("the SUMBER line (6.6 pt = 2.33 mm) is lifted exactly to the floor, never past it", () => {
    const sumber = (6.6 * 25.4) / 72
    for (const s of [A3, A1]) {
      const pl = placeFigureOnSheet(s, { widthMm: 128, heightMm: 90, minTextMm: sumber })
      expect(sumber * pl.scale).toBeCloseTo(SHEET_TEXT_MIN_MM[s.size], 12)
      expect(pl.width).toBeLessThan(s.drawingArea.width)
      expect(pl.height).toBeLessThan(s.drawingArea.height)
    }
  })

  test("a smaller drawing area (row 107 title block reserve) does not change the floor factor while it fits", () => {
    const reserved = buildSheetFrame("A3", { reserveBottomMm: 60 })
    expect(placeFigureOnSheet(reserved, { widthMm: 166, heightMm: 120, minTextMm: 2.08 }).scale).toBeCloseTo(2.5 / 2.08, 12)
  })
})

describe("row 109: shrink and refusal unchanged", () => {
  test("a figure larger than the area shrinks to fit (text stays above the floor)", () => {
    const pl = placeFigureOnSheet(A3, { widthMm: 800, heightMm: 500, minTextMm: 10 })
    expect(pl.scale).toBeCloseTo(fitOf(A3, 800, 500), 12)
    expect(pl.scale).toBeLessThan(1)
    expect(pl.width).toBeLessThanOrEqual(A3.drawingArea.width + 1e-9)
    expect(pl.height).toBeLessThanOrEqual(A3.drawingArea.height + 1e-9)
  })

  test("the floor factor is capped by fit: a tall figure grows only to fit, and is refused when that is short of the floor", () => {
    // A3 166 x 250, minText 2.08: floor factor 1.2019 > fit ~1.13, so the scaled text 2.36 mm < 2.5 mm
    const fit = fitOf(A3, 166, 250)
    expect(fit).toBeLessThan(2.5 / 2.08)
    const e = refusal(() => placeFigureOnSheet(A3, { widthMm: 166, heightMm: 250, minTextMm: 2.08 }))
    expect(e).toBeInstanceOf(DiagramDefect)
    expect(e.code).toBe("FIGURE_OVER_CAPACITY")
    expect(e.checkId).toBe(SHEET_OVERFLOW_CHECK)
  })

  test("a tall figure whose floor factor is under fit grows to the floor factor, not to fit", () => {
    // minText 2.4: factor 1.0417 < fit ~1.13 (1.3.7 grew it to fit)
    const pl = placeFigureOnSheet(A3, { widthMm: 166, heightMm: 250, minTextMm: 2.4 })
    expect(pl.scale).toBeCloseTo(2.5 / 2.4, 12)
    expect(pl.scale).toBeLessThan(fitOf(A3, 166, 250))
  })

  test("a big figure with small text is refused, never enlarged past fit", () => {
    expect(() => placeFigureOnSheet(A3, { widthMm: 500, heightMm: 300, minTextMm: 2.08 })).toThrow(DiagramDefect)
  })
})
