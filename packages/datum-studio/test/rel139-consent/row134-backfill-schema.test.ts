import { describe, expect, test } from "bun:test"
import { DATA_DESCRIPTION_MAX_CHARS, DATA_TOOL_LISTING } from "../../src/mcp-host/data/tool-schemas.ts"

// 1.3.9 row 134 (CONSENT section 2 and T7): quote 1-500 on studio_data_backfill, and the T7 description clause.
const T7 =
  "Historical raw data kept only in Markdown tables, CSV, XLSX or JSON. status (no mission, no database needed) lists files not in the project database and the person's recorded answer; answer records the person's typed yes or no once per project, with quote: their exact words (yes needs the drafted mission and approves nothing); record notes what a source moved (needs a running row). Guide: studio://guide/data."

describe("studio_data_backfill schema (row 134)", () => {
  const listing = DATA_TOOL_LISTING.studio_data_backfill
  test("quote is a string of 1 to 500 characters and the schema stays closed", () => {
    const schema = listing.inputSchema as { additionalProperties: boolean; properties: Record<string, unknown> }
    expect(schema.properties.quote).toEqual({ type: "string", minLength: 1, maxLength: 500 })
    expect(schema.additionalProperties).toBe(false)
  })
  test("T7 description is equal and within the description cap", () => {
    expect(listing.description).toBe(T7)
    expect(listing.description.length).toBeLessThanOrEqual(DATA_DESCRIPTION_MAX_CHARS)
  })
})
