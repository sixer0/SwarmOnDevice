// Swarm 1.3.9 row 138 (R4, CONSENT B7, reconciliation C-13 and 8.4). The file tools (`write`, `edit`, `apply_patch`)
// refuse to write, create or delete `docs/00_register/backfill.json`, `backfill.proof.json`, their temp names
// (`.backfill*.json.*.tmp`) and `backfill.json.bak`, before any prompt, so with autonomous mode on or off and for every
// agent. The given name and the real landing are both judged, with case folded and `..` and duplicate slashes tidied, so a
// case variant, a `..` spelling and a linked folder name the same file. `sources.md` and the other register files stay
// writable. Every file is synthetic, in mkdtemp folders. The guard module is loaded by a dynamic import, so this file loads
// before the module exists and fails by its assertions (red first).
import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Cause, Effect, Exit } from "effect"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { FSUtil } from "@opencode-ai/core/fs-util"
import { WriteTool } from "../../src/tool/write"
import { EditTool } from "../../src/tool/edit"
import { ApplyPatchTool } from "../../src/tool/apply_patch"
import { LSP } from "@/lsp/lsp"
import { Format } from "../../src/format"
import { Agent } from "../../src/agent/agent"
import { EventV2Bridge } from "../../src/event-v2-bridge"
import { Truncate } from "@/tool/truncate"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import { MessageID, SessionID } from "../../src/session/schema"
import { disposeAllInstances, TestInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const guard: Record<string, any> = await import("../../src/permission/backfill-files").catch(() => ({}))
const BackfillFiles: Record<string, any> = guard.BackfillFiles ?? {}

// Reconciliation 8.4, verbatim.
const DENY_TEXT =
  "docs/00_register/backfill.json and backfill.proof.json are written only by studio_data_backfill; only the person changes them, by hand"
const caseFolding = process.platform === "darwin" || process.platform === "win32"

const failure = (exit: Exit.Exit<unknown, unknown>) => {
  if (!Exit.isFailure(exit)) return "succeeded"
  const error = Cause.squash(exit.cause)
  return error instanceof Error ? error.message : String(error)
}

describe("R4 names and text", () => {
  test("BACKFILL_FILE_DENY_TEXT equals reconciliation 8.4", () => {
    expect(BackfillFiles.BACKFILL_FILE_DENY_TEXT).toBe(DENY_TEXT)
  })
  test("BACKFILL_PROTECTED_RELS are the four paths of C-13", () => {
    expect(BackfillFiles.BACKFILL_PROTECTED_RELS).toEqual([
      "docs/00_register/backfill.json",
      "docs/00_register/backfill.proof.json",
      "docs/00_register/.backfill*.json.*.tmp",
      "docs/00_register/backfill.json.bak",
    ])
  })
})

describe("R4 BackfillFiles.protectedFile", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "r4bf-"))
  const register = path.join(root, "docs", "00_register")
  mkdirSync(register, { recursive: true })
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  const judge = (file: string) => BackfillFiles.protectedFile?.(file, root) === true

  test("the record, the proof, their temp names and the .bak are protected", () => {
    for (const name of [
      "backfill.json",
      "backfill.proof.json",
      "backfill.json.bak",
      ".backfill.json.4242.a1b2c3d4e5f6.tmp",
      ".backfill.proof.json.4242.a1b2c3d4e5f6.tmp",
      ".backfill.json.bak.4242.a1b2c3d4e5f6.tmp",
    ])
      expect(judge(path.join(register, name))).toBe(true)
    expect(judge("docs/00_register/backfill.json")).toBe(true)
  })
  test("`..` and duplicate slashes name the same file", () => {
    expect(judge(path.join(root, "docs", "x", "..", "00_register", "backfill.json"))).toBe(true)
    expect(judge(`${root}//docs///00_register//backfill.proof.json`)).toBe(true)
    expect(judge("docs/./00_register/../00_register/backfill.json")).toBe(true)
  })
  test("case variants name the same file on a case-folding disk", () => {
    if (!caseFolding) return
    expect(judge(path.join(root, "Docs/00_Register/Backfill.json"))).toBe(true)
    expect(judge(path.join(root, "DOCS/00_REGISTER/BACKFILL.PROOF.JSON"))).toBe(true)
  })
  // Row 109c (ISSUE-106-1): APFS opens compatibility spellings as the plain name (measured on this host: U+017F -> s,
  // U+212A -> k, U+FB01 -> fi, U+FB05/U+FB06 -> st are the only non-ASCII code points that land on a protected name).
  // The record and the proof are absent here, so only the spelling check can refuse them.
  test("Unicode compatibility spellings name the same file on a case-folding disk, target absent", () => {
    if (!caseFolding) return
    expect(existsSync(path.join(register, "backfill.json"))).toBe(false)
    expect(existsSync(path.join(register, "backfill.proof.json"))).toBe(false)
    for (const name of ["backfill.jſon", "backﬁll.json", "backfill.proof.jſon", "bacKfill.json", "backfill.json.baK"])
      expect(judge(path.join(register, name))).toBe(true)
    expect(judge("docs/00_register/backﬁll.proof.json")).toBe(true)
  })
  // Row 109c (ISSUE-106-2): Win32 aliases. A trailing dot or space and a `:stream` suffix open the same file on NTFS, and
  // an 8.3 short name opens the long one. Refused on every platform: the check cannot see which file system the
  // project folder is on (FAT, exFAT, NTFS or SMB volumes mount on macOS and Linux too), and no tool needs these names.
  test("a trailing dot or space names the same file", () => {
    for (const name of ["backfill.json.", "backfill.json ", "backfill.json. .", "backfill.proof.json...", "backfill.json.bak "])
      expect(judge(path.join(register, name))).toBe(true)
    expect(judge(path.join(root, "docs.", "00_register ", "backfill.json"))).toBe(true)
  })
  test("the ::$DATA stream and any other stream suffix name the same file", () => {
    for (const name of ["backfill.json::$DATA", "backfill.proof.json::$DATA", "backfill.json:x", "backfill.json:x:$DATA", "backfill.json::$DATA."])
      expect(judge(path.join(register, name))).toBe(true)
  })
  // Row 109r (ISSUE-106R-4): the stream strip must not hide a temp name that holds a colon. On macOS and Linux
  // `.backfill:x.json.1.2.tmp` is its own file and matches the temp glob as spelled, so the spelled name and the stripped
  // name are both judged.
  test("a temp name that holds a colon is still a temp name", () => {
    for (const name of [
      ".backfill:x.json.1.2.tmp",
      ".backfill.json.1:2.tmp",
      ".backfill.proof:x.json.1.2.tmp",
      ".backfill.proof.json.1:2.tmp",
      ".backfill.json.bak:x.1.2.tmp",
      ".backfill.json.bak.1:2.tmp",
    ])
      expect(judge(path.join(register, name))).toBe(true)
    for (const name of ["sources.md:x", "BACKFI~1.MD:x", "backfill.json.txt:x", "glossary.md:$DATA"])
      expect(judge(path.join(register, name))).toBe(false)
  })
  test("8.3 short names of the protected files and folder name the same file", () => {
    for (const name of ["BACKFI~1.JSO", "backfi~2.jso", "BACKFI~1.BAK", "BACKFI~3.TMP", "BACKF~12.JSO", "BA1F2E~1.JSO"])
      expect(judge(path.join(register, name))).toBe(true)
    expect(judge(path.join(root, "docs", "00_REG~1", "backfill.json"))).toBe(true)
    expect(judge(path.join(root, "DOCS", "00_REG~1", "BACKFI~1.JSO"))).toBe(true)
    // Not a short name of a protected file.
    for (const name of ["BACKFI~1.MD", "SOURCE~1.JSO", "backfill~1.json", "BACKFI~X.JSO", "BACKFI~1.JSON"])
      expect(judge(path.join(register, name))).toBe(false)
  })
  test("a linked folder and a linked file are judged where they land", () => {
    symlinkSync(register, path.join(root, "reg-link"))
    symlinkSync(path.join(register, "backfill.json"), path.join(root, "record-link.json"))
    expect(judge(path.join(root, "reg-link", "backfill.json"))).toBe(true)
    expect(judge(path.join(root, "record-link.json"))).toBe(true)
  })
  test("sources.md and the other register files are not protected", () => {
    for (const name of ["sources.md", "glossary.md", "backfill.md", "backfill.json.txt", "backfill.jsonl", "my-backfill.json"])
      expect(judge(path.join(register, name))).toBe(false)
    expect(judge(path.join(root, "docs", "backfill.json"))).toBe(false)
    expect(judge(path.join(root, "backfill.json"))).toBe(false)
    expect(typeof BackfillFiles.protectedFile).toBe("function")
  })
})

describe("R4 the file tools refuse before any prompt; other register files still write", () => {
  afterEach(async () => {
    await disposeAllInstances()
  })
  const it = testEffect(
    LayerNode.compile(
      LayerNode.group([LSP.node, FSUtil.node, EventV2Bridge.node, Format.node, CrossSpawnSpawner.node, Truncate.node, Agent.node]),
    ),
  )
  const context = (asked: string[]) => ({
    sessionID: SessionID.make("ses_test-r4bf"),
    messageID: MessageID.make("msg_test"),
    callID: "",
    agent: "build",
    abort: AbortSignal.any([]),
    messages: [],
    metadata: () => Effect.void,
    trust: { canUndo: true },
    ask: (input: { permission: string }) => Effect.sync(() => void asked.push(input.permission)),
  })
  const RECORD = '{"version":1,"answer":"no"}\n'
  const PROOF = '{"version":1,"answer":"no"}\n'
  const seed = (directory: string) => {
    const register = path.join(directory, "docs", "00_register")
    mkdirSync(register, { recursive: true })
    writeFileSync(path.join(register, "backfill.json"), RECORD)
    writeFileSync(path.join(register, "backfill.proof.json"), PROOF)
    writeFileSync(path.join(register, "sources.md"), "# Sources\n")
    return register
  }
  const unchanged = (register: string) => {
    expect(readFileSync(path.join(register, "backfill.json"), "utf8")).toBe(RECORD)
    expect(readFileSync(path.join(register, "backfill.proof.json"), "utf8")).toBe(PROOF)
    expect(existsSync(path.join(register, "backfill.json.bak"))).toBe(false)
  }

  it.instance("exact, `..`, case-folded and linked spellings: write, edit and apply_patch refused, nothing asked or written", () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const register = seed(directory)
      symlinkSync(register, path.join(directory, "reg-link"))
      const asked: string[] = []
      const ctx = context(asked) as never
      const write = yield* (yield* WriteTool).init()
      const edit = yield* (yield* EditTool).init()
      const patch = yield* (yield* ApplyPatchTool).init()
      const spellings = [
        path.join(register, "backfill.json"),
        path.join(directory, "docs", "x", "..", "00_register", "backfill.json"),
        path.join(directory, "reg-link", "backfill.json"),
        ...(caseFolding ? [path.join(directory, "Docs/00_Register/Backfill.json")] : []),
      ]
      const results: Exit.Exit<unknown, unknown>[] = []
      for (const file of spellings) {
        results.push(yield* write.execute({ filePath: file, content: "{}\n" }, ctx).pipe(Effect.exit))
        results.push(yield* edit.execute({ filePath: file, oldString: '"no"', newString: '"yes"' }, ctx).pipe(Effect.exit))
        results.push(
          yield* patch
            .execute({ patchText: `*** Begin Patch\n*** Update File: ${file}\n@@\n-{"version":1,"answer":"no"}\n+{}\n*** End Patch` }, ctx)
            .pipe(Effect.exit),
        )
      }
      for (const exit of results) expect(failure(exit)).toContain(DENY_TEXT)
      expect(asked).toEqual([])
      unchanged(register)
    }),
  )

  it.instance("create, delete and move: the proof, the .bak and a temp name refused through all three tools", () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const register = seed(directory)
      const asked: string[] = []
      const ctx = context(asked) as never
      const write = yield* (yield* WriteTool).init()
      const edit = yield* (yield* EditTool).init()
      const patch = yield* (yield* ApplyPatchTool).init()
      const elsewhere = path.join(directory, "notes.md")
      writeFileSync(elsewhere, "synthetic\n")
      const run = (patchText: string) => patch.execute({ patchText }, ctx).pipe(Effect.exit)
      const results: Exit.Exit<unknown, unknown>[] = [
        yield* write.execute({ filePath: path.join(register, "backfill.json.bak"), content: "{}\n" }, ctx).pipe(Effect.exit),
        yield* write
          .execute({ filePath: path.join(register, ".backfill.json.1.abcdef012345.tmp"), content: "{}\n" }, ctx)
          .pipe(Effect.exit),
        yield* edit.execute({ filePath: path.join(register, "backfill.proof.json"), oldString: "", newString: "{}" }, ctx).pipe(Effect.exit),
        yield* run(`*** Begin Patch\n*** Delete File: docs/00_register/backfill.proof.json\n*** End Patch`),
        yield* run(`*** Begin Patch\n*** Delete File: docs/00_register/backfill.json\n*** End Patch`),
        yield* run(`*** Begin Patch\n*** Add File: docs/00_register/backfill.json.bak\n+{}\n*** End Patch`),
        yield* run(`*** Begin Patch\n*** Add File: docs/00_register/.backfill.proof.json.9.abcdef012345.tmp\n+{}\n*** End Patch`),
        // A move whose destination is the record, and one whose source is the record.
        yield* run(`*** Begin Patch\n*** Update File: notes.md\n*** Move to: docs/00_register/backfill.json\n@@\n-synthetic\n+{}\n*** End Patch`),
        yield* run(
          `*** Begin Patch\n*** Update File: docs/00_register/backfill.json\n*** Move to: docs/elsewhere.json\n@@\n-{"version":1,"answer":"no"}\n+{}\n*** End Patch`,
        ),
      ]
      for (const exit of results) expect(failure(exit)).toContain(DENY_TEXT)
      expect(asked).toEqual([])
      unchanged(register)
      expect(readdirSync(register).sort()).toEqual(["backfill.json", "backfill.proof.json", "sources.md"])
      expect(readFileSync(elsewhere, "utf8")).toBe("synthetic\n")
      expect(existsSync(path.join(directory, "docs", "elsewhere.json"))).toBe(false)
    }),
  )

  // Row 109c (ISSUE-106-1, ISSUE-106-2): with the record and the proof absent, a compatibility spelling, a trailing dot and
  // a short name are refused by all three tools and nothing is created.
  it.instance("target absent: Unicode, trailing-dot and short-name spellings refused through all three tools, nothing created", () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const register = path.join(directory, "docs", "00_register")
      mkdirSync(register, { recursive: true })
      const asked: string[] = []
      const ctx = context(asked) as never
      const write = yield* (yield* WriteTool).init()
      const edit = yield* (yield* EditTool).init()
      const patch = yield* (yield* ApplyPatchTool).init()
      const names = [...(caseFolding ? ["backfill.jſon", "backﬁll.proof.json"] : []), "backfill.json.", "BACKFI~1.JSO"]
      const results: Exit.Exit<unknown, unknown>[] = []
      for (const name of names) {
        results.push(yield* write.execute({ filePath: path.join(register, name), content: "{}\n" }, ctx).pipe(Effect.exit))
        results.push(yield* edit.execute({ filePath: path.join(register, name), oldString: "", newString: "{}" }, ctx).pipe(Effect.exit))
        results.push(
          yield* patch.execute({ patchText: `*** Begin Patch\n*** Add File: docs/00_register/${name}\n+{}\n*** End Patch` }, ctx).pipe(Effect.exit),
        )
      }
      for (const exit of results) expect(failure(exit)).toContain(DENY_TEXT)
      expect(asked).toEqual([])
      expect(readdirSync(register)).toEqual([])
    }),
  )

  it.instance("sources.md and a new register file still write through all three tools", () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const register = seed(directory)
      const asked: string[] = []
      const ctx = context(asked) as never
      const write = yield* (yield* WriteTool).init()
      const edit = yield* (yield* EditTool).init()
      const patch = yield* (yield* ApplyPatchTool).init()
      const results: Exit.Exit<unknown, unknown>[] = [
        yield* edit
          .execute({ filePath: path.join(register, "sources.md"), oldString: "# Sources", newString: "# Sources\n\n- a" }, ctx)
          .pipe(Effect.exit),
        yield* write.execute({ filePath: path.join(register, "glossary.md"), content: "# Glossary\n" }, ctx).pipe(Effect.exit),
        yield* patch
          .execute({ patchText: `*** Begin Patch\n*** Add File: docs/00_register/backfill-notes.md\n+notes\n*** End Patch` }, ctx)
          .pipe(Effect.exit),
      ]
      for (const exit of results) expect(failure(exit)).not.toContain(DENY_TEXT)
      for (const exit of results) expect(Exit.isSuccess(exit)).toBe(true)
      expect(readFileSync(path.join(register, "sources.md"), "utf8")).toContain("- a")
      expect(existsSync(path.join(register, "glossary.md"))).toBe(true)
      expect(existsSync(path.join(register, "backfill-notes.md"))).toBe(true)
      unchanged(register)
    }),
  )
})

