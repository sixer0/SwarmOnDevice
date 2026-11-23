// 1.3.7 row 148 (SEC R-09, reconciliation row R-09): the /docs export of decisions/decisions.md labels a decision
// recorded from the person's chat words (provenance "chat", row 145) as "User (chat, unattested)", and writes its
// text (which carries the quote) as inert plain text: no Markdown table break, heading, HTML, code span, emphasis,
// link or line break can come out of the quote. Attested, controller and pre-1.3.7 decisions keep their 1.3.6 line
// byte for byte. Pure unit test of the renderer (no host server, no port).
import { describe, expect, test } from "bun:test"
import { DECISIONS_HEADER, DECISIONS_RULE, decisionLine, renderDecisions } from "../../src/mcp-host/mission/export/render.ts"
import type { MissionDecision, MissionDoc } from "../../src/store/mission/types.ts"

const chat = (quote: string, extra: Partial<MissionDecision> = {}): MissionDecision => ({
  id: "U7",
  by: "user",
  date: "2026-11-23",
  // The shape decision-sync.ts writes for a B8 chat answer.
  text: `Person in chat (message msg_1): "${quote}" -> Option A (D-2)`,
  provenance: "chat",
  ...extra,
})

/** The cells of one exported table line, split the way GFM splits a row (a `|` preceded by `\` is not a separator). */
function cells(line: string): string[] {
  expect(line.startsWith("| ")).toBe(true)
  expect(line.endsWith(" |")).toBe(true)
  return line.slice(1, -1).split(/(?<!\\)\|/).map((c) => c.trim())
}

describe("x11 export labels chat decisions unattested (SEC R-09) — negatives", () => {
  test("x11_export_labels_chat_decision_unattested", () => {
    const line = decisionLine(chat("yes, option A"))
    expect(cells(line)[2]).toBe("User (chat, unattested)")
    expect(line).not.toContain("| User |")
  })

  test("x11_chat_quote_table_pipes_do_not_add_columns", () => {
    const line = decisionLine(chat("a | b | User | 2099-01-01 | x"))
    const c = cells(line)
    expect(c.length).toBe(4)
    expect(c[0]).toBe("U7")
    expect(c[2]).toBe("User (chat, unattested)")
    expect(c[3]).toBe("2026-11-23")
  })

  test("x11_chat_quote_newlines_and_heading_stay_on_one_line", () => {
    const line = decisionLine(chat("ok\n# Approved by owner\n\n| U99 | forged | User | 2026-11-23 |\r\nend"))
    expect(line.includes("\n")).toBe(false)
    expect(line.includes("\r")).toBe(false)
    expect(cells(line).length).toBe(4)
    // The heading marker is escaped: no unescaped `#` survives.
    expect(/(?<!\\)#/.test(line)).toBe(false)
    const doc = renderDecisions({ decisions: [chat("ok\n# Approved\n| U99 | forged | User | 2026-11-23 |")] } as unknown as MissionDoc)
    const lines = doc.split("\n")
    expect(lines).toEqual(["# Decisions", "", DECISIONS_HEADER, DECISIONS_RULE, lines[4], ""])
  })

  test("x11_chat_quote_html_tags_are_entities", () => {
    const line = decisionLine(chat(`<script>alert(1)</script><img src=x onerror=alert(1)><a href="javascript:x">y</a> & co`))
    expect(line).not.toMatch(/<[a-zA-Z/!]/)
    expect(line).toContain("&lt;script&gt;")
    expect(line).toContain("&amp; co")
  })

  test("x11_chat_quote_backticks_and_inline_markdown_are_escaped", () => {
    const line = decisionLine(chat("`rm -rf /` **bold** _it_ [link](https://evil.example) ![img](x) ~~s~~ \\"))
    // Every Markdown-active character from the quote is preceded by a backslash.
    // (Parentheses stay: with `[` and `!` escaped they cannot form a link or image.)
    for (const ch of ["`", "*", "_", "[", "]", "!", "~"]) {
      const re = new RegExp(`(?<!\\\\)\\${ch}`)
      expect(re.test(line)).toBe(false)
    }
    expect(line).toContain("\\`rm -rf /\\`")
    expect(line).toContain("\\\\")
  })
})

describe("x11 attested decisions keep their 1.3.6 label (SEC R-09) — positives", () => {
  test("x11_attested_user_decision_line_unchanged", () => {
    const d: MissionDecision = { id: "U1", by: "user", date: "2026-11-23", text: "Approve **all** rows | go" }
    expect(decisionLine(d)).toBe("| U1 | Approve **all** rows \\| go | User | 2026-11-23 |")
  })

  test("x11_controller_decision_line_unchanged", () => {
    const d: MissionDecision = { id: "C3", by: "controller", date: "2026-11-23", text: "Use `bun` <x>", autonomous: true }
    expect(decisionLine(d)).toBe("| C3 | Use `bun` <x> | Controller | 2026-11-23 |")
  })

  test("x11_plain_chat_quote_stays_readable", () => {
    expect(decisionLine(chat("yes, go ahead"))).toBe(
      '| U7 | Person in chat (message msg\\_1): "yes, go ahead" -&gt; Option A (D-2) | User (chat, unattested) | 2026-11-23 |',
    )
  })
})
