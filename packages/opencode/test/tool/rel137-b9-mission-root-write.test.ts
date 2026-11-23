// Swarm 1.3.7 row 65 (B9, SD-10, spec D 3.12 W-01..W-06; security 04 R-17 `w07_symlink_into_11_deliverables_refused`).
// The edit tools (`write`, `edit`, `apply_patch`) refuse, before any prompt, a file written directly into a mission folder
// `docs/<mission-id>/` other than README.md, status_tasks.md and delegation_progress_report.md, and any file under
// `docs/<mission-id>/11_deliverables/` (only datum-studio_studio_render puts final files there). Phase folders stay
// writable; a `docs/<name>` that is not a mission id is not judged. The given name and the real landing are both judged,
// as for the vault inbox, so a link into 11_deliverables/ is refused (w07). The mission id pattern is a copy of the
// datum-studio one (OC does not import DS); a pin test keeps the two strings equal. Every file is synthetic, in mkdtemp
// folders. Namespace access only, so the file loads before the guard exists and fails by its assertions (R-17).
import { afterAll, afterEach, describe, expect, test } from "bun:test"
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs"
import os from "node:os"
import path from "node:path"
import { Cause, Effect, Exit } from "effect"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { FSUtil } from "@opencode-ai/core/fs-util"
import * as ReachModule from "../../src/tool/reach"
import type { InstanceContext } from "../../src/project/instance-context"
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

const Reach = ReachModule.Reach as typeof ReachModule.Reach & Record<string, any>
const M = "2026-11-23_example-mission"

const failure = (exit: Exit.Exit<unknown, unknown>) => {
  if (!Exit.isFailure(exit)) return "succeeded"
  const error = Cause.squash(exit.cause)
  return error instanceof Error ? error.message : String(error)
}
const refusedClass = (exit: Exit.Exit<unknown, unknown>) => {
  if (!Exit.isFailure(exit)) return undefined
  const error = Cause.squash(exit.cause) as { editClass?: string; code?: string }
  return [error.editClass, error.code]
}

describe("B9 mission id pattern equals datum-studio's", () => {
  test("Reach.MISSION_ID_PATTERN is the DS MISSION_ID_PATTERN string", () => {
    const source = readFileSync(
      path.join(import.meta.dir, "../../../datum-studio/src/mcp-host/mission/schemas.ts"),
      "utf8",
    )
    const literal = source.match(/export const MISSION_ID_PATTERN = ("(?:[^"\\]|\\.)*")/)?.[1]
    expect(literal).toBeDefined()
    expect(Reach.MISSION_ID_PATTERN).toBe(JSON.parse(literal!))
  })
})

describe("B9 Reach.missionRootWrite W-01..W-06 and w07", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "b9mr-"))
  const instance = { directory: root, worktree: root, project: { vcs: "git" } } as InstanceContext
  const mission = path.join(root, "docs", M)
  mkdirSync(path.join(mission, "03_masterplan"), { recursive: true })
  mkdirSync(path.join(mission, "11_deliverables"), { recursive: true })
  const judge = (file: string) => Reach.missionRootWrite?.(file, instance)
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  test("W-01 README.md, status_tasks.md, delegation_progress_report.md in the mission folder: allowed", () => {
    for (const name of ["README.md", "status_tasks.md", "delegation_progress_report.md"])
      expect(judge(path.join(mission, name))).toBeUndefined()
    expect(typeof Reach.missionRootWrite).toBe("function")
  })
  test("W-02 any phase subfolder (numbered or not) except 11_deliverables: allowed", () => {
    for (const rel of ["03_masterplan/bab-3.md", "01_identification/a/b.md", "delegation_progress/rows/65.md"])
      expect(judge(path.join(mission, rel))).toBeUndefined()
    expect(typeof Reach.missionRootWrite).toBe("function")
  })
  test("W-03 any other file directly in the mission folder: refused as root", () => {
    expect(judge(path.join(mission, "bab-3.md"))).toBe("root")
    expect(judge(`docs/${M}/bab-3.md`)).toBe("root")
  })
  test("W-04 anything under 11_deliverables (and the folder name itself): refused as deliverables", () => {
    expect(judge(path.join(mission, "11_deliverables/x.pdf"))).toBe("deliverables")
    expect(judge(path.join(mission, "11_deliverables/sub/x.pdf"))).toBe("deliverables")
    expect(judge(path.join(mission, "11_deliverables"))).toBe("deliverables")
  })
  test("W-05 docs/<name> that is not a mission id is not judged", () => {
    expect(judge(path.join(root, "docs/notes/bab-3.md"))).toBeUndefined()
    expect(judge(path.join(root, "docs/bab-3.md"))).toBeUndefined()
    expect(judge(path.join(root, "docs/2026-11-23/bab-3.md"))).toBeUndefined()
    expect(judge(path.join(root, "other/2026-11-23_x/bab-3.md"))).toBeUndefined()
    expect(typeof Reach.missionRootWrite).toBe("function")
  })
  test("W-06 a manual-workflow task folder has the same shape and the same rule", () => {
    const task = path.join(root, "docs/2026-11-23_swarm_1_3_7_patch")
    expect(judge(path.join(task, "notes.md"))).toBe("root")
    expect(judge(path.join(task, "delegation_progress/file_claims.md"))).toBeUndefined()
  })
  test("`..` in the name is resolved first", () => {
    expect(judge(path.join(mission, "03_masterplan/../bab-3.md"))).toBe("root")
    expect(judge(path.join(mission, "03_masterplan/../11_deliverables/x.pdf"))).toBe("deliverables")
  })
  test("w07_symlink_into_11_deliverables_refused: the real landing is judged", () => {
    symlinkSync(path.join(mission, "11_deliverables"), path.join(mission, "03_masterplan/out"))
    symlinkSync(path.join(mission, "11_deliverables/final.pdf"), path.join(mission, "03_masterplan/final.pdf"))
    symlinkSync(path.join(mission, "stray.md"), path.join(mission, "03_masterplan/stray-link.md"))
    expect(judge(path.join(mission, "03_masterplan/out/x.pdf"))).toBe("deliverables")
    expect(judge(path.join(mission, "03_masterplan/final.pdf"))).toBe("deliverables")
    expect(judge(path.join(mission, "03_masterplan/stray-link.md"))).toBe("root")
  })
  test("case-insensitive file systems: a case variant names the same folder", () => {
    if (process.platform !== "darwin" && process.platform !== "win32") return
    expect(judge(path.join(root, "Docs", M, "11_Deliverables/x.pdf"))).toBe("deliverables")
    expect(judge(path.join(mission, "readme.md"))).toBeUndefined()
  })
})

describe("B9 the edit tools refuse before any prompt (W-03, W-04, w07); W-01, W-02, W-05 still write", () => {
  afterEach(async () => {
    await disposeAllInstances()
  })
  const it = testEffect(
    LayerNode.compile(
      LayerNode.group([LSP.node, FSUtil.node, EventV2Bridge.node, Format.node, CrossSpawnSpawner.node, Truncate.node, Agent.node]),
    ),
  )
  const context = (asked: string[]) => ({
    sessionID: SessionID.make("ses_test-b9mr"),
    messageID: MessageID.make("msg_test"),
    callID: "",
    agent: "build",
    abort: AbortSignal.any([]),
    messages: [],
    metadata: () => Effect.void,
    trust: { canUndo: true },
    ask: (input: { permission: string }) => Effect.sync(() => void asked.push(input.permission)),
  })
  const seed = (directory: string) => {
    const mission = path.join(directory, "docs", M)
    mkdirSync(path.join(mission, "03_masterplan"), { recursive: true })
    mkdirSync(path.join(mission, "11_deliverables"), { recursive: true })
    writeFileSync(path.join(mission, "11_deliverables/final.pdf"), "synthetic pdf\n")
    writeFileSync(path.join(mission, "stray.md"), "synthetic stray\n")
    writeFileSync(path.join(mission, "README.md"), "synthetic readme\n")
    return mission
  }

  it.instance("write, edit and apply_patch into the mission root: refused MISSION_ROOT_WRITE, nothing asked or written", () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const mission = seed(directory)
      const asked: string[] = []
      const ctx = context(asked) as never
      const write = yield* (yield* WriteTool).init()
      const edit = yield* (yield* EditTool).init()
      const patch = yield* (yield* ApplyPatchTool).init()
      const results = [
        yield* write.execute({ filePath: path.join(mission, "bab-3.md"), content: "new\n" }, ctx).pipe(Effect.exit),
        yield* edit.execute({ filePath: path.join(mission, "stray.md"), oldString: "synthetic", newString: "new" }, ctx).pipe(Effect.exit),
        yield* patch
          .execute({ patchText: `*** Begin Patch\n*** Add File: docs/${M}/bab-4.md\n+new\n*** End Patch` }, ctx)
          .pipe(Effect.exit),
      ]
      for (const exit of results) {
        expect(failure(exit)).toContain("MISSION_ROOT_WRITE")
        expect(failure(exit)).toContain(`docs/${M}/03_masterplan/`)
        expect(refusedClass(exit)).toEqual(["mission_root", "MISSION_ROOT_WRITE"])
      }
      expect(asked).toEqual([])
      expect(existsSync(path.join(mission, "bab-3.md"))).toBe(false)
      expect(existsSync(path.join(mission, "bab-4.md"))).toBe(false)
      expect(readFileSync(path.join(mission, "stray.md"), "utf8")).toBe("synthetic stray\n")
    }),
  )

  it.instance("write, edit and apply_patch into 11_deliverables: refused, naming studio_render, nothing written", () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const mission = seed(directory)
      const asked: string[] = []
      const ctx = context(asked) as never
      const write = yield* (yield* WriteTool).init()
      const edit = yield* (yield* EditTool).init()
      const patch = yield* (yield* ApplyPatchTool).init()
      const final = path.join(mission, "11_deliverables/final.pdf")
      const results = [
        yield* write.execute({ filePath: path.join(mission, "11_deliverables/new.pdf"), content: "x\n" }, ctx).pipe(Effect.exit),
        yield* edit.execute({ filePath: final, oldString: "synthetic", newString: "new" }, ctx).pipe(Effect.exit),
        yield* patch
          .execute({ patchText: `*** Begin Patch\n*** Delete File: ${final}\n*** End Patch` }, ctx)
          .pipe(Effect.exit),
        yield* patch
          .execute(
            { patchText: `*** Begin Patch\n*** Update File: ${final}\n*** Move to: ${path.join(mission, "03_masterplan/f.pdf")}\n@@\n-synthetic pdf\n+moved\n*** End Patch` },
            ctx,
          )
          .pipe(Effect.exit),
        yield* patch
          .execute({ patchText: `*** Begin Patch\n*** Add File: docs/${M}/11_deliverables/sub/a.md\n+new\n*** End Patch` }, ctx)
          .pipe(Effect.exit),
      ]
      for (const exit of results) {
        expect(failure(exit)).toContain("MISSION_ROOT_WRITE")
        expect(failure(exit)).toContain("datum-studio_studio_render")
      }
      expect(asked).toEqual([])
      expect(existsSync(path.join(mission, "11_deliverables/new.pdf"))).toBe(false)
      expect(existsSync(path.join(mission, "11_deliverables/sub"))).toBe(false)
      expect(readFileSync(final, "utf8")).toBe("synthetic pdf\n")
    }),
  )

  it.instance("w07_symlink_into_11_deliverables_refused: a link in a phase folder into 11_deliverables, all three tools", () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const mission = seed(directory)
      symlinkSync(path.join(mission, "11_deliverables"), path.join(mission, "03_masterplan/out"))
      symlinkSync(path.join(mission, "11_deliverables/final.pdf"), path.join(mission, "03_masterplan/final.pdf"))
      const asked: string[] = []
      const ctx = context(asked) as never
      const write = yield* (yield* WriteTool).init()
      const edit = yield* (yield* EditTool).init()
      const patch = yield* (yield* ApplyPatchTool).init()
      const results = [
        yield* write.execute({ filePath: path.join(mission, "03_masterplan/out/x.pdf"), content: "x\n" }, ctx).pipe(Effect.exit),
        yield* write.execute({ filePath: path.join(mission, "03_masterplan/final.pdf"), content: "x\n" }, ctx).pipe(Effect.exit),
        yield* edit
          .execute({ filePath: path.join(mission, "03_masterplan/final.pdf"), oldString: "synthetic", newString: "new" }, ctx)
          .pipe(Effect.exit),
        yield* patch
          .execute({ patchText: `*** Begin Patch\n*** Add File: docs/${M}/03_masterplan/out/y.pdf\n+new\n*** End Patch` }, ctx)
          .pipe(Effect.exit),
      ]
      for (const exit of results) expect(failure(exit)).toContain("MISSION_ROOT_WRITE")
      expect(asked).toEqual([])
      expect(existsSync(path.join(mission, "11_deliverables/x.pdf"))).toBe(false)
      expect(existsSync(path.join(mission, "11_deliverables/y.pdf"))).toBe(false)
      expect(readFileSync(path.join(mission, "11_deliverables/final.pdf"), "utf8")).toBe("synthetic pdf\n")
    }),
  )

  it.instance("W-01, W-02, W-05 write through all three tools; a stray root file can be moved into a phase folder or deleted", () =>
    Effect.gen(function* () {
      const { directory } = yield* TestInstance
      const mission = seed(directory)
      const asked: string[] = []
      const ctx = context(asked) as never
      const write = yield* (yield* WriteTool).init()
      const edit = yield* (yield* EditTool).init()
      const patch = yield* (yield* ApplyPatchTool).init()
      const results = [
        yield* write.execute({ filePath: path.join(mission, "status_tasks.md"), content: "s\n" }, ctx).pipe(Effect.exit),
        yield* write.execute({ filePath: path.join(mission, "03_masterplan/bab-3.md"), content: "b\n" }, ctx).pipe(Effect.exit),
        yield* write.execute({ filePath: path.join(directory, "docs/notes/n.md"), content: "n\n" }, ctx).pipe(Effect.exit),
        yield* edit
          .execute({ filePath: path.join(mission, "README.md"), oldString: "synthetic", newString: "edited" }, ctx)
          .pipe(Effect.exit),
        yield* patch
          .execute({ patchText: `*** Begin Patch\n*** Add File: docs/${M}/02_research/r.md\n+r\n*** End Patch` }, ctx)
          .pipe(Effect.exit),
        yield* patch
          .execute(
            { patchText: `*** Begin Patch\n*** Update File: docs/${M}/stray.md\n*** Move to: docs/${M}/03_masterplan/stray.md\n@@\n-synthetic stray\n+moved stray\n*** End Patch` },
            ctx,
          )
          .pipe(Effect.exit),
      ]
      for (const exit of results) expect(failure(exit)).toBe("succeeded")
      expect(readFileSync(path.join(mission, "status_tasks.md"), "utf8")).toBe("s\n")
      expect(readFileSync(path.join(mission, "03_masterplan/bab-3.md"), "utf8")).toBe("b\n")
      expect(readFileSync(path.join(mission, "README.md"), "utf8")).toBe("edited readme\n")
      expect(existsSync(path.join(mission, "02_research/r.md"))).toBe(true)
      expect(existsSync(path.join(mission, "stray.md"))).toBe(false)
      expect(readFileSync(path.join(mission, "03_masterplan/stray.md"), "utf8")).toBe("moved stray\n")
      writeFileSync(path.join(mission, "stray2.md"), "synthetic\n")
      const removed = yield* patch
        .execute({ patchText: `*** Begin Patch\n*** Delete File: docs/${M}/stray2.md\n*** End Patch` }, ctx)
        .pipe(Effect.exit)
      expect(failure(removed)).toBe("succeeded")
      expect(existsSync(path.join(mission, "stray2.md"))).toBe(false)
    }),
  )
})
