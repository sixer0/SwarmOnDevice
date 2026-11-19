// 1.3.5 row IN-1 (spec 05 §2.3, U20, AC-INI-2 and AC-INI-4): the /init block guard through the three agent write paths.
// A write that changes text outside the block is refused and leaves the file as it was; an allowed write is stamped
// (before the consent prompt, G9) and keeps every outside byte; a file holding a block is not run through the formatter
// (G10).
import { afterEach, describe, expect } from "bun:test"
import path from "path"
import fs from "fs/promises"
import { createHash } from "node:crypto"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { Cause, Effect, Exit } from "effect"
import { EditTool } from "../../src/tool/edit"
import { WriteTool } from "../../src/tool/write"
import { ApplyPatchTool } from "../../src/tool/apply_patch"
import { LSP } from "@/lsp/lsp"
import { FSUtil } from "@opencode-ai/core/fs-util"
import { Format } from "../../src/format"
import { Agent } from "../../src/agent/agent"
import { EventV2Bridge } from "../../src/event-v2-bridge"
import { Truncate } from "@/tool/truncate"
import { SessionID, MessageID } from "../../src/session/schema"
import * as Tool from "../../src/tool/tool"
import { disposeAllInstances, TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const asked: Array<{ diff: string }> = []
const ctx: Tool.Context = {
  sessionID: SessionID.make("ses_test-init-block-guard"),
  messageID: MessageID.make("msg_test"),
  callID: "",
  agent: "build",
  abort: AbortSignal.any([]),
  messages: [],
  metadata: () => Effect.void,
  ask: (input: { metadata: { diff?: string } }) =>
    Effect.sync(() => {
      asked.push({ diff: input.metadata.diff ?? "" })
    }),
} as unknown as Tool.Context

afterEach(async () => {
  asked.length = 0
  await disposeAllInstances()
})

const it = testEffect(
  LayerNode.compile(LayerNode.group([LSP.node, FSUtil.node, Format.node, EventV2Bridge.node, Truncate.node, Agent.node])),
)

const edit = Effect.fn("InitGuard.edit")(function* (args: Tool.InferParameters<typeof EditTool>) {
  const tool = yield* (yield* EditTool).init()
  return yield* tool.execute(args, ctx)
})
const write = Effect.fn("InitGuard.write")(function* (args: Tool.InferParameters<typeof WriteTool>) {
  const tool = yield* (yield* WriteTool).init()
  return yield* tool.execute(args, ctx)
})
const patch = Effect.fn("InitGuard.patch")(function* (patchText: string) {
  const tool = yield* (yield* ApplyPatchTool).init()
  return yield* tool.execute({ patchText }, ctx)
})

const failure = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const exit = yield* Effect.exit(effect)
    if (!Exit.isFailure(exit)) throw new Error("expected the write to be refused")
    return Cause.pretty(exit.cause)
  })

const read = (file: string) => Effect.promise(() => fs.readFile(file, "utf-8"))
const put = (file: string, text: string) => Effect.promise(() => fs.writeFile(file, text, "utf-8"))
const sha = (text: string) => createHash("sha256").update(text).digest("hex")

const START = "<!-- swarm:init:start v1 -->"
const END = "<!-- swarm:init:end -->"
const PERSONA = "# Team rules\n\n    Indented person line.\nAnswer in Indonesian.  \n"
const BLOCK = [START, "## Swarm (managed by /init)", "- old swarm line", END].join("\n")

function outside(text: string) {
  return text.slice(0, text.indexOf("<!-- swarm:init:start")) + "\u0000" + text.slice(text.indexOf(END) + END.length)
}

/** A persona file with a stamped block, written through the write tool as /init's first run would. */
const seeded = Effect.fn("InitGuard.seeded")(function* (dir: string) {
  const file = path.join(dir, "AGENTS.md")
  yield* put(file, PERSONA)
  yield* write({ filePath: file, content: PERSONA + "\n" + BLOCK + "\n" })
  return file
})

describe("v135 init block guard through the tools", () => {
  it.instance("AC-INI-2: write creates AGENTS.md holding the block, stamped before the prompt", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const file = path.join(test.directory, "AGENTS.md")
      yield* write({ filePath: file, content: BLOCK + "\n" })
      const text = yield* read(file)
      expect(text).toMatch(/^<!-- swarm:init:start v1 sha256=[0-9a-f]{16} -->\n/)
      expect(asked.at(-1)!.diff).toMatch(/sha256=[0-9a-f]{16}/)
    }),
  )

  it.instance("AC-INI-6 through write: appending keeps the persona; a changed old byte is refused", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const file = path.join(test.directory, "AGENTS.md")
      yield* put(file, PERSONA)
      const message = yield* failure(
        write({ filePath: file, content: PERSONA.replace("Indonesian", "English") + "\n" + BLOCK + "\n" }),
      )
      expect(message).toContain("INIT_BLOCK_NOT_APPENDED")
      expect(yield* read(file)).toBe(PERSONA)
      yield* write({ filePath: file, content: PERSONA + "\n" + BLOCK + "\n" })
      expect((yield* read(file)).startsWith(PERSONA)).toBe(true)
    }),
  )

  it.instance("AC-INI-4 through write: an outside change is refused; the allowed write keeps outside bytes", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const file = yield* seeded(test.directory)
      const before = yield* read(file)
      const message = yield* failure(
        write({ filePath: file, content: before.replace("Answer", "Reply").replace("- old swarm line", "- new") }),
      )
      expect(message).toContain("INIT_BLOCK_OUTSIDE_CHANGED")
      expect(yield* read(file)).toBe(before)
      yield* write({ filePath: file, content: PERSONA + "\n" + BLOCK.replace("- old swarm line", "- new") + "\n" })
      const after = yield* read(file)
      expect(after).toContain("- new")
      expect(sha(outside(after))).toBe(sha(outside(before)))
    }),
  )

  it.instance("AC-INI-4 through edit: a fuzzy match that changes an outside byte is refused", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const file = yield* seeded(test.directory)
      const before = yield* read(file)
      const startLine = before.split("\n").find((line) => line.startsWith("<!-- swarm:init:start"))!
      // Without the trailing spaces of the person's line: the exact match fails and a trimmed-line replacer takes the
      // span, which would write the person's line without them.
      const message = yield* failure(
        edit({
          filePath: file,
          oldString: `Answer in Indonesian.\n\n${startLine}\n## Swarm (managed by /init)\n- old swarm line`,
          newString: `Answer in Indonesian.\n\n${startLine}\n## Swarm (managed by /init)\n- new swarm line`,
        }),
      )
      expect(message).toContain("INIT_BLOCK_OUTSIDE_CHANGED")
      expect(yield* read(file)).toBe(before)
      // The exact edit inside the block is allowed, stamped, and leaves the outside bytes.
      yield* edit({ filePath: file, oldString: "- old swarm line", newString: "- new swarm line" })
      const after = yield* read(file)
      expect(after).toContain("- new swarm line")
      expect(after).not.toContain(startLine)
      expect(sha(outside(after))).toBe(sha(outside(before)))
    }),
  )

  it.instance("AC-INI-5 through edit: a line the person added inside the block cannot be dropped", () =>
    Effect.gen(function* () {
      const test = yield* TestInstance
      const file = yield* seeded(test.directory)
      // The person's hand edit (outside the tools).
      yield* put(file, (yield* read(file)).replace("- old swarm line", "- old swarm line\n- PERSON: cite sources"))
      const before = yield* read(file)
      const message = yield* failure(edit({ filePath: file, oldString: "- PERSON: cite sources\n", newString: "" }))
      expect(message).toContain("INIT_BLOCK_USER_LINES")
      expect(message).toContain("- PERSON: cite sources")
      expect(yield* read(file)).toBe(before)
    }),
  )

  it.instance(
    "AC-INI-4 through apply_patch: an outside change is refused; the block-only change is allowed",
    () =>
      Effect.gen(function* () {
        const test = yield* TestInstance
        const file = yield* seeded(test.directory)
        const before = yield* read(file)
        const message = yield* failure(
          patch(
            "*** Begin Patch\n*** Update File: AGENTS.md\n@@\n-Answer in Indonesian.\n+Answer in English.\n@@\n-- old swarm line\n+- new swarm line\n*** End Patch",
          ),
        )
        expect(message).toContain("INIT_BLOCK_OUTSIDE_CHANGED")
        expect(yield* read(file)).toBe(before)
        yield* patch("*** Begin Patch\n*** Update File: AGENTS.md\n@@\n-- old swarm line\n+- new swarm line\n*** End Patch")
        const after = yield* read(file)
        expect(after).toContain("- new swarm line")
        expect(after).toMatch(/sha256=[0-9a-f]{16}/)
        expect(sha(outside(after))).toBe(sha(outside(before)))
        // A move onto an existing persona file must append, not replace it.
        yield* put(path.join(test.directory, "CLAUDE.md"), PERSONA)
        yield* put(path.join(test.directory, "draft.md"), BLOCK + "\n")
        const moved = yield* failure(
          patch("*** Begin Patch\n*** Update File: draft.md\n*** Move to: CLAUDE.md\n@@\n-- old swarm line\n+- x\n*** End Patch"),
        )
        expect(moved).toContain("INIT_BLOCK_NOT_APPENDED")
        expect(yield* read(path.join(test.directory, "CLAUDE.md"))).toBe(PERSONA)
      }),
    { git: true },
  )
})
