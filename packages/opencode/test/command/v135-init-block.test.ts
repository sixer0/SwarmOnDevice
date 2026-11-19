// 1.3.5 row IN-1 (spec 05 §2.2-2.3, U20): the /init managed block and its write guard, rules G1-G9, without a model.
// AC-INI-2, -3 (block part), -4, -5, -6, -15.
import { describe, expect, test } from "bun:test"
import { createHash } from "node:crypto"
import { InitBlock } from "../../src/command/init-block"

const START = "<!-- swarm:init:start v1 -->"
const END = "<!-- swarm:init:end -->"
const block = (...body: string[]) => [START, ...body, END].join("\n")
const sha = (text: string) => createHash("sha256").update(text).digest("hex")

const PERSONA = "# Our team\n\nAlways answer in Indonesian.\n  Keep this indented line.  \n"

function ok(before: string | undefined, after: string) {
  const result = InitBlock.checkWrite(before, after)
  if (!result.ok) throw new Error(`expected allowed, got ${result.code}: ${result.message}`)
  return result.text
}

function refused(before: string | undefined, after: string) {
  const result = InitBlock.checkWrite(before, after)
  if (result.ok) throw new Error("expected a refusal")
  return result
}

/** The outside text of a file holding one block. */
function outside(text: string) {
  const start = text.indexOf("<!-- swarm:init:start")
  const end = text.indexOf(END) + END.length
  return text.slice(0, start) + "\u0000" + text.slice(end)
}

describe("v135 init block: guard rules", () => {
  test("files without a block are not touched by the guard", () => {
    expect(ok(undefined, "hello")).toBe("hello")
    expect(ok("a", "b")).toBe("b")
    // A marker quoted inside a sentence (as the /init template does) is plain text.
    const quoted = "Put it between `<!-- swarm:init:start v1 -->` and `<!-- swarm:init:end -->`.\n"
    expect(ok(quoted, quoted + "more")).toBe(quoted + "more")
  })

  test("AC-INI-2 (G3, G9): no instruction file, the block alone is allowed and stamped", () => {
    const text = ok(undefined, block("## Swarm (managed by /init)", "- facts") + "\n")
    const stamped = InitBlock.checksum("## Swarm (managed by /init)\n- facts\n")
    expect(text).toBe(
      [InitBlock.INIT_BLOCK_START(stamped), "## Swarm (managed by /init)", "- facts", END].join("\n") + "\n",
    )
    expect(stamped).toMatch(/^[0-9a-f]{16}$/)
    // A new file whose block is not last is refused.
    expect(refused(undefined, block("x") + "\nafter").code).toBe("INIT_BLOCK_NOT_APPENDED")
  })

  test("AC-INI-6 (G4): appending to a persona file is allowed; any change to the old bytes is refused", () => {
    for (const sep of ["", "\n"]) {
      const text = ok(PERSONA, PERSONA + sep + block("- a") + "\n")
      expect(text.startsWith(PERSONA)).toBe(true)
      expect(InitBlock.holds(text)).toBe(true)
    }
    // One changed byte in the old text.
    expect(refused(PERSONA, PERSONA.replace("Indonesian", "indonesian") + "\n" + block("- a")).code).toBe(
      "INIT_BLOCK_NOT_APPENDED",
    )
    // Trailing spaces of the person's line removed.
    expect(refused(PERSONA, PERSONA.replace("line.  ", "line.") + "\n" + block("- a")).code).toBe(
      "INIT_BLOCK_NOT_APPENDED",
    )
    // Inserted at the top instead of appended.
    expect(refused(PERSONA, block("- a") + "\n" + PERSONA).code).toBe("INIT_BLOCK_NOT_APPENDED")
  })

  test("AC-INI-3 (block part, G8): re-run with identical content is byte-identical; new content changes only the block", () => {
    const first = ok(PERSONA, PERSONA + "\n" + block("- a", "- b") + "\n")
    // The model writes the start marker without the checksum: the old start line is kept.
    expect(ok(first, PERSONA + "\n" + block("- a", "- b") + "\n")).toBe(first)
    expect(ok(first, first)).toBe(first)
    const second = ok(first, PERSONA + "\n" + block("- a", "- c") + "\n")
    expect(second).not.toBe(first)
    expect(outside(second)).toBe(outside(first))
    expect(InitBlock.editedByPerson({ body: "- a\n- c\n", sha: second.match(/sha256=([0-9a-f]{16})/)![1] })).toBe(false)
  })

  test("AC-INI-4 (G5): a block write that also changes one outside byte is refused; an allowed one keeps outside bytes", () => {
    const first = ok(PERSONA, PERSONA + "\n" + block("- a") + "\n")
    // The person edits outside the block after the first run.
    const edited = first.replace("# Our team", "# Our team (2026)") + "Person's footer.\n"
    const changedOutside = edited.replace("Always", "Usually").replace("- a", "- a2")
    const refusal = refused(edited, changedOutside)
    expect(refusal.code).toBe("INIT_BLOCK_OUTSIDE_CHANGED")
    // Even one byte after the block.
    expect(refused(edited, edited.replace("- a", "- a2").replace("footer.", "footer!")).code).toBe(
      "INIT_BLOCK_OUTSIDE_CHANGED",
    )
    const allowed = ok(edited, edited.replace("- a", "- a2"))
    expect(sha(outside(allowed))).toBe(sha(outside(edited)))
    expect(allowed).toContain("- a2")
  })

  test("AC-INI-5 (G6, G7): the person's lines inside the block are kept; an edited block is not removed", () => {
    const first = ok(PERSONA, PERSONA + "\n" + block("- swarm line", "- second swarm line") + "\n")
    // The person adds a line inside the block by hand: the checksum no longer matches.
    const handEdited = first.replace("- second swarm line", "- second swarm line\n- MY OWN RULE: cite sources")
    const dropped = refused(handEdited, PERSONA + "\n" + block("- new swarm line") + "\n")
    expect(dropped.code).toBe("INIT_BLOCK_USER_LINES")
    expect(dropped.lines).toContain("- MY OWN RULE: cite sources")
    expect(dropped.message).toContain("- MY OWN RULE: cite sources")
    // Keeping all of their lines, in any order, and adding new ones is allowed.
    const kept = ok(
      handEdited,
      PERSONA + "\n" + block("- MY OWN RULE: cite sources", "- swarm line", "- second swarm line", "- added") + "\n",
    )
    expect(kept).toContain("- added")
    // Removing the edited block is refused, even with the outside text intact.
    expect(refused(handEdited, PERSONA).code).toBe("INIT_BLOCK_USER_LINES")
    // Removing Swarm's own unedited block with the outside intact is allowed; with an outside change it is refused.
    expect(ok(first, PERSONA)).toBe(PERSONA)
    expect(refused(first, PERSONA + "extra\n").code).toBe("INIT_BLOCK_OUTSIDE_CHANGED")
    // At most ten missing lines are listed.
    const many = Array.from({ length: 14 }, (_, i) => `- person ${i}`)
    const manyBefore = PERSONA + "\n" + block(...many) + "\n"
    expect(refused(manyBefore, PERSONA + "\n" + block("- x") + "\n").lines).toHaveLength(10)
  })

  test("F-20 (U20, C68): the person's lines in the block survive every later run, not only the next one", () => {
    const startLine = (text: string) => text.split("\n").find((line) => line.startsWith("<!-- swarm:init:start"))!
    const MINE = ["- MY OWN RULE: cite sources", "  - my sub-rule, indented"]
    // Run 1: /init writes the block; Swarm stamps it.
    const run1 = ok(PERSONA, PERSONA + "\n" + block("- swarm line", "- second swarm line") + "\n")
    expect(InitBlock.split(run1)?.edited).toBe(false)
    // The person adds their own lines inside the block by hand.
    const handEdited = run1.replace("- second swarm line", ["- second swarm line", ...MINE].join("\n"))
    expect(InitBlock.split(handEdited)?.edited).toBe(true)
    // Run 2: a write G6 allows (every line of theirs kept, one added). The block stays marked as the person's: the old
    // start line is kept, no new checksum.
    const run2 = ok(handEdited, PERSONA + "\n" + block("- swarm line", "- second swarm line", ...MINE, "- added by run 2") + "\n")
    expect(startLine(run2)).toBe(startLine(handEdited))
    expect(InitBlock.split(run2)?.edited).toBe(true)
    // Run 3: /init writes again and leaves out one of the person's lines. Still refused, naming it (at H'' this write was
    // allowed, because run 2 had restamped the block as Swarm's).
    const kept = ["- swarm line", "- second swarm line", "- added by run 2"]
    const dropped = refused(run2, PERSONA + "\n" + block(...kept, MINE[1], "- run 3 line") + "\n")
    expect(dropped.code).toBe("INIT_BLOCK_USER_LINES")
    expect(dropped.lines).toEqual([MINE[0]])
    // Keeping them is allowed, and their lines come out byte-identical; the outside text is untouched.
    const run3 = ok(run2, PERSONA + "\n" + block(...kept, ...MINE, "- run 3 line") + "\n")
    expect(run3).toContain("\n" + MINE.join("\n") + "\n")
    expect(outside(run3)).toBe(outside(run1))
    expect(InitBlock.split(run3)?.edited).toBe(true)
    // Removing the block is still the person's call.
    expect(refused(run3, PERSONA).code).toBe("INIT_BLOCK_USER_LINES")
  })

  test("F-20 (IN-S1): run 2 as an ordinary /init re-run (adding its lines, or nothing new) keeps the block the person's", () => {
    const startLine = (text: string) => text.split("\n").find((line) => line.startsWith("<!-- swarm:init:start"))!
    const MINE = "- MY OWN RULE: cite sources"
    const run1 = ok(PERSONA, PERSONA + "\n" + block("- swarm line", "- second swarm line") + "\n")
    const handEdited = run1.replace("- swarm line\n", "- swarm line\n" + MINE + "\n")
    // Run 2a: /init re-runs, keeps every line of the edited block as template step 2 says, and adds its new lines.
    const run2 = ok(handEdited, PERSONA + "\n" + block("- swarm line", MINE, "- second swarm line", "- swarm line v2") + "\n")
    expect(startLine(run2)).toBe(startLine(handEdited))
    // Run 2b: /init re-runs with nothing new; the file is byte-identical (G8).
    expect(ok(run2, run2.replace(startLine(run2), START))).toBe(run2)
    // Run 3: /init "rewrites only its own lines" again; the person's line is not one of them.
    const own = ["- swarm line", "- second swarm line", "- swarm line v2"]
    expect(refused(run2, PERSONA + "\n" + block(...own, "- swarm line v3") + "\n").lines).toEqual([MINE])
    const run3 = ok(run2, PERSONA + "\n" + block(...own, MINE, "- swarm line v3") + "\n")
    expect(run3.split("\n")).toContain(MINE)
    expect(InitBlock.split(run3)?.edited).toBe(true)
  })

  test("AC-INI-15: a hand edit inside a stamped block is detected; a block without a checksum counts as edited", () => {
    const first = ok(undefined, block("- a") + "\n")
    const body = "- a\n"
    const stamp = first.match(/sha256=([0-9a-f]{16})/)![1]
    expect(InitBlock.editedByPerson({ body, sha: stamp })).toBe(false)
    expect(InitBlock.editedByPerson({ body: "- a changed\n", sha: stamp })).toBe(true)
    expect(InitBlock.editedByPerson({ body, sha: undefined })).toBe(true)
    // CRLF and trailing spaces do not change the checksum.
    expect(InitBlock.checksum("- a  \r\n")).toBe(InitBlock.checksum("- a\n"))
    // Through the rules: an unstamped existing block protects its lines.
    const unstamped = PERSONA + "\n" + block("- written by an older build") + "\n"
    expect(refused(unstamped, PERSONA + "\n" + block("- replaced") + "\n").code).toBe("INIT_BLOCK_USER_LINES")
  })

  test("G1, G2: malformed markers and an oversized block are refused", () => {
    expect(refused(undefined, block("a") + "\n" + block("b")).code).toBe("INIT_BLOCK_MALFORMED")
    expect(refused(undefined, END + "\n" + START).code).toBe("INIT_BLOCK_MALFORMED")
    expect(refused(undefined, START + "\nno end\n").code).toBe("INIT_BLOCK_MALFORMED")
    expect(refused(PERSONA + START + "\n", PERSONA).code).toBe("INIT_BLOCK_MALFORMED")
    const big = "x".repeat(InitBlock.INIT_BLOCK_MAX_BYTES)
    expect(refused(undefined, block(big)).code).toBe("INIT_BLOCK_TOO_LARGE")
    expect(ok(undefined, START + "\n" + "x".repeat(InitBlock.INIT_BLOCK_MAX_BYTES - 1) + "\n" + END)).toContain("sha256=")
  })

  test("CRLF files: outside bytes and line endings are kept", () => {
    const crlf = "# Team\r\nRule one.\r\n"
    const first = ok(crlf, crlf + "\r\n" + [START, "- a", END].join("\r\n") + "\r\n")
    expect(first.startsWith(crlf)).toBe(true)
    expect(first).toContain(" -->\r\n- a\r\n")
    const second = ok(first, first.replace("- a", "- b"))
    expect(outside(second)).toBe(outside(first))
  })
})
