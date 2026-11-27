// Row 35 (1.3.7 C1a): the turn-facts block states the session directory as `Project folder: <dir>` (REC 1.1), once,
// and again only when it is no longer in view or has changed. The real prompt loop is exercised by
// row112-stable-prefix.test.ts and prompt.test.ts; this file holds the pure render rules and the call-site wiring.
import { describe, expect, test } from "bun:test"
import path from "node:path"
import type { SessionV1 } from "@opencode-ai/core/v1/session"
import { TurnFacts } from "../../src/session/turn-facts"

const dir = "/Users/example/Projects/alpha"
const line = "Context: 0 of 100000 tokens used; compaction at 90000."
const now = (patch: Partial<TurnFacts.Volatile> = {}): TurnFacts.Volatile => ({
  date: "Mon Nov 23 2026",
  folder: dir,
  ...patch,
})
const userWith = (id: string, emitted?: Record<string, unknown>) =>
  ({
    info: { id, role: "user" },
    parts: [
      { id: `${id}_a`, type: "text", text: "person text" },
      ...(emitted ? [{ id: `${id}_b`, type: "text", text: "x", synthetic: true, metadata: { turnFacts: emitted } }] : []),
    ],
  }) as unknown as SessionV1.WithParts

describe("rel137 C1a: Project folder turn fact", () => {
  test("first turn: the line equals REC 1.1, right after the date, and the metadata records the folder", () => {
    const out = TurnFacts.render({ seen: {}, now: now(), line })
    expect(out.text).toBe(
      ["<turn_facts>", "Today's date: Mon Nov 23 2026", `Project folder: ${dir}`, line, "</turn_facts>"].join("\n"),
    )
    expect(out.emitted).toEqual({ date: "Mon Nov 23 2026", folder: dir })
  })

  test("second turn, same folder: not stated again", () => {
    const first = TurnFacts.render({ seen: {}, now: now(), line })
    const out = TurnFacts.render({ seen: TurnFacts.seen([userWith("msg_1", first.emitted)]), now: now(), line })
    expect(out.text).not.toContain("Project folder:")
    expect(out.emitted).toEqual({})
  })

  test("after compaction hides the first block: stated again", () => {
    const out = TurnFacts.render({ seen: TurnFacts.seen([userWith("msg_9", {})]), now: now(), line })
    expect(out.text).toContain(`Project folder: ${dir}`)
    expect(out.emitted.folder).toBe(dir)
  })

  test("folder changed: stated again with the new value", () => {
    const moved = "/Users/example/Projects/beta"
    const seen = TurnFacts.seen([userWith("msg_1", { date: "Mon Nov 23 2026", folder: dir })])
    const out = TurnFacts.render({ seen, now: now({ folder: moved }), line })
    expect(out.text).toBe(["<turn_facts>", `Project folder: ${moved}`, line, "</turn_facts>"].join("\n"))
    expect(out.emitted).toEqual({ folder: moved })
  })

  test("a 1.3.6 message whose block has no folder key still loads; the folder is stated on the next turn", () => {
    const old = userWith("msg_old", { date: "Mon Nov 23 2026", tools: "<installed_tools>\n  rtk\n</installed_tools>" })
    const seen = TurnFacts.seen([old])
    expect(seen.folder).toBeUndefined()
    expect(TurnFacts.has(old)).toBe(true)
    const out = TurnFacts.render({
      seen,
      now: now({ tools: "<installed_tools>\n  rtk\n</installed_tools>" }),
      line,
    })
    expect(out.text).toBe(["<turn_facts>", `Project folder: ${dir}`, line, "</turn_facts>"].join("\n"))
  })

  test("no folder known: nothing is said, and a folder seen before is never stated as gone", () => {
    expect(TurnFacts.render({ seen: {}, now: now({ folder: undefined }), line }).text).not.toContain("Project folder")
    const out = TurnFacts.render({ seen: { date: "Mon Nov 23 2026", folder: dir }, now: now({ folder: undefined }), line })
    expect(out.text).toBe(["<turn_facts>", line, "</turn_facts>"].join("\n"))
    expect(out.emitted).toEqual({})
  })

  test("prompt.ts passes the session directory, behind the Office guard (SD-1: Office sessions get no block)", async () => {
    const source = await Bun.file(path.join(import.meta.dir, "../../src/session/prompt.ts")).text()
    const guard = source.indexOf("!OfficeProfile.isOfficeSession(session) && !TurnFacts.has(newestUser)")
    const call = source.indexOf("folder: session.directory")
    expect(guard).toBeGreaterThan(-1)
    expect(call).toBeGreaterThan(guard)
    // the call sits inside the guarded block, before the part is saved
    expect(call).toBeLessThan(source.indexOf("metadata: { [TurnFacts.METADATA_KEY]: facts.emitted }", guard))
  })
})
