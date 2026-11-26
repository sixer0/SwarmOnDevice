/**
 * Swarm 1.3.9 row 61 (single writer of data-guide.ts, reconciliation C-03): the five guide lines equal their spec texts.
 * H7 = DATA A4.3, H8 and H10 = DATA A6.5, T5 = CONSENT A6.1 as amended by C-15 (R7: says where to type), T6 = CONSENT T6.
 * Pure text test, no host. Run: bun test test/rel139-data-guide/guide-lines.test.ts
 */
import { describe, expect, test } from "bun:test"
import { DATA_FIX_LINES, dataGuideText } from "../../src/mcp-host/data/data-guide.ts"

const text = dataGuideText()
const H = "| id | path | sha256 | bytes | digest | mission | date |"

describe("1.3.9 row 61 data-guide lines", () => {
  test("H7 DATA_SOURCE_UNKNOWN names the ## Sources heading and the 7-cell row (DATA A4.3)", () => {
    expect(DATA_FIX_LINES.DATA_SOURCE_UNKNOWN).toBe(
      `add a row under "## Sources" in docs/00_register/sources.md (${H}), run studio_data_open with scanRoots to sync, then import.`,
    )
  })

  test("H8 DATA_MAP_TYPE says ISO dates need no dateFormat (DATA A6.5)", () => {
    expect(DATA_FIX_LINES.DATA_MAP_TYPE).toBe(
      "pick the concept type the values have, or add `transform` (`dateFormat`, `enumMap`); ISO 8601 dates and date-times need no dateFormat.",
    )
  })

  test("H10 DATA_CONCEPT_UNKNOWN covers the distinctFrom and natural-key variants (DATA A6.5, O-4)", () => {
    expect(DATA_FIX_LINES.DATA_CONCEPT_UNKNOWN).toBe(
      "register the concept first (`register`), then map, migrate or upsert; `distinctFrom` names only the listed candidates; a natural key uses its own entity's concepts.",
    )
  })

  test("T5 DATA_BACKFILL_PERSON_ONLY line, C-15 wording, 346 B with its newline", () => {
    const line =
      "- DATA_BACKFILL_PERSON_ONLY: only the person answers the historical-data question. Ask in your reply, end your turn, then send answer with quote (their exact words, typed in the Swarm chat window) from the root session. details.reason: subagent, no-person-proof, quote-mismatch, quote-too-short, answered (their answer stands; do not ask again)."
    expect(text.split("\n").filter((l) => l === line).length).toBe(1)
    expect(Buffer.byteLength(line + "\n", "utf8")).toBe(346)
  })

  test("T6 historical-data line asks in the reply and records the typed words with quote", () => {
    expect(text).toContain(
      "- Historical data: studio_data_backfill status needs no mission and no database. Ask in your reply and end your turn; record the person's typed yes or no once with answer and quote (their exact words); a yes needs the drafted mission and approves nothing. Record each source as moved, partial or not moved, with the refusal code for not moved.",
    )
    expect(text).not.toContain("Record the person's yes or no once with answer;")
  })
})
