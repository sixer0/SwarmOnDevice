import { describe, expect, test } from "bun:test"
import { SessionV1 } from "@opencode-ai/core/v1/session"
import nodeFs from "node:fs"
import path from "path"
import { Effect, FileSystem, Layer } from "effect"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"

import { Instruction } from "../../src/session/instruction"
import { LibraryRoot } from "../../src/skill/library-root"
import type { MessageV2 } from "../../src/session/message-v2"
import { MessageID, PartID, SessionID } from "../../src/session/schema"
import { Global } from "@opencode-ai/core/global"
import { RuntimeFlags } from "../../src/effect/runtime-flags"
import { provideInstance, provideTmpdirInstance, tmpdir, tmpdirScoped } from "../fixture/fixture"
import { testEffect } from "../lib/effect"
import { TestConfig } from "../fixture/config"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { ModelV2 } from "@opencode-ai/core/model"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { LayerNodePlatform } from "@opencode-ai/core/effect/app-node-platform"
import { InstanceStore } from "@/project/instance-store"
import { InstanceBootstrap } from "@/project/bootstrap"
import { Config } from "@/config/config"

const it = testEffect(
  AppNodeBuilder.build(LayerNode.group([CrossSpawnSpawner.node, LayerNodePlatform.filesystem, InstanceStore.node]), [
    [
      InstanceBootstrap.node,
      Layer.succeed(InstanceBootstrap.Service, InstanceBootstrap.Service.of({ run: Effect.void })),
    ],
  ]),
)

const configLayer = Layer.succeed(Config.Service, TestConfig.make())

const instructionLayer = (
  global: Partial<Global.Interface>,
  flags: Partial<RuntimeFlags.Info> = {},
  config: Layer.Layer<Config.Service> = configLayer,
) =>
  AppNodeBuilder.build(Instruction.node, [
    [Config.node, config],
    [Global.node, Global.layerWith(global)],
    [RuntimeFlags.node, RuntimeFlags.layer(flags)],
  ])

const provideInstruction =
  (global: Partial<Global.Interface>, flags?: Partial<RuntimeFlags.Info>, config?: Layer.Layer<Config.Service>) =>
  <A, E, R>(self: Effect.Effect<A, E, R>) =>
    self.pipe(Effect.provide(instructionLayer(global, flags, config)))

/** Row 192: a Config whose GLOBAL part is `global` and whose merged (project) part is `merged`. */
const compatConfig = (global: Record<string, unknown>, merged: Record<string, unknown> = {}) =>
  Layer.succeed(
    Config.Service,
    TestConfig.make({ getGlobal: () => Effect.succeed(global as never), get: () => Effect.succeed(merged as never) }),
  )
const RULES = Instruction.PROMPT_SWARM_RULES

const write = (filepath: string, content: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem
    yield* fs.makeDirectory(path.dirname(filepath), { recursive: true })
    yield* fs.writeFileString(filepath, content)
  })

const writeFiles = (dir: string, files: Record<string, string>) =>
  Effect.all(
    Object.entries(files).map(([file, content]) => write(path.join(dir, file), content)),
    { discard: true },
  )

const withFiles = <A, E, R>(files: Record<string, string>, self: (dir: string) => Effect.Effect<A, E, R>) =>
  provideTmpdirInstance((dir) =>
    Effect.gen(function* () {
      yield* writeFiles(dir, files)
      return yield* self(dir).pipe(provideInstruction({ home: dir, config: dir }))
    }),
  )

const tmpWithFiles = (files: Record<string, string>) =>
  Effect.gen(function* () {
    const dir = yield* tmpdirScoped()
    yield* writeFiles(dir, files)
    return dir
  })

function loaded(filepath: string): SessionV1.WithParts[] {
  const sessionID = SessionID.make("session-loaded-1")
  const messageID = MessageID.make("msg_message-loaded-1")

  return [
    {
      info: {
        id: messageID,
        sessionID,
        role: "user",
        time: { created: 0 },
        agent: "build",
        model: {
          providerID: ProviderV2.ID.make("anthropic"),
          modelID: ModelV2.ID.make("claude-sonnet-4-20250514"),
        },
      },
      parts: [
        {
          id: PartID.make("prt_part-loaded-1"),
          messageID,
          sessionID,
          type: "tool",
          callID: "call-loaded-1",
          tool: "read",
          state: {
            status: "completed",
            input: {},
            output: "done",
            title: "Read",
            metadata: { loaded: [filepath] },
            time: { start: 0, end: 1 },
          },
        },
      ],
    },
  ]
}

describe("Instruction.resolve", () => {
  it.live("returns empty when AGENTS.md is at project root (already in systemPaths)", () =>
    withFiles({ "AGENTS.md": "# Root Instructions", "src/file.ts": "const x = 1" }, (dir) =>
      Effect.gen(function* () {
        const svc = yield* Instruction.Service
        const system = yield* svc.systemPaths()
        expect(system.has(path.join(dir, "AGENTS.md"))).toBe(true)

        const results = yield* svc.resolve([], path.join(dir, "src", "file.ts"), MessageID.make("msg_message-test-1"))
        expect(results).toEqual([])
      }),
    ),
  )

  it.live("returns AGENTS.md from subdirectory (not in systemPaths)", () =>
    withFiles({ "subdir/AGENTS.md": "# Subdir Instructions", "subdir/nested/file.ts": "const x = 1" }, (dir) =>
      Effect.gen(function* () {
        const svc = yield* Instruction.Service
        const system = yield* svc.systemPaths()
        expect(system.has(path.join(dir, "subdir", "AGENTS.md"))).toBe(false)

        const results = yield* svc.resolve(
          [],
          path.join(dir, "subdir", "nested", "file.ts"),
          MessageID.make("msg_message-test-2"),
        )
        expect(results.length).toBe(1)
        expect(results[0].filepath).toBe(path.join(dir, "subdir", "AGENTS.md"))
      }),
    ),
  )

  it.live("doesn't reload AGENTS.md when reading it directly", () =>
    withFiles({ "subdir/AGENTS.md": "# Subdir Instructions", "subdir/nested/file.ts": "const x = 1" }, (dir) =>
      Effect.gen(function* () {
        const svc = yield* Instruction.Service
        const filepath = path.join(dir, "subdir", "AGENTS.md")
        const system = yield* svc.systemPaths()
        expect(system.has(filepath)).toBe(false)

        const results = yield* svc.resolve([], filepath, MessageID.make("msg_message-test-3"))
        expect(results).toEqual([])
      }),
    ),
  )

  it.live("does not reattach the same nearby instructions twice for one message", () =>
    withFiles({ "subdir/AGENTS.md": "# Subdir Instructions", "subdir/nested/file.ts": "const x = 1" }, (dir) =>
      Effect.gen(function* () {
        const svc = yield* Instruction.Service
        const filepath = path.join(dir, "subdir", "nested", "file.ts")
        const id = MessageID.make("msg_message-claim-1")

        const first = yield* svc.resolve([], filepath, id)
        const second = yield* svc.resolve([], filepath, id)

        expect(first).toHaveLength(1)
        expect(first[0].filepath).toBe(path.join(dir, "subdir", "AGENTS.md"))
        expect(second).toEqual([])
      }),
    ),
  )

  it.live("clear allows nearby instructions to be attached again for the same message", () =>
    withFiles({ "subdir/AGENTS.md": "# Subdir Instructions", "subdir/nested/file.ts": "const x = 1" }, (dir) =>
      Effect.gen(function* () {
        const svc = yield* Instruction.Service
        const filepath = path.join(dir, "subdir", "nested", "file.ts")
        const id = MessageID.make("msg_message-claim-2")

        const first = yield* svc.resolve([], filepath, id)
        yield* svc.clear(id)
        const second = yield* svc.resolve([], filepath, id)

        expect(first).toHaveLength(1)
        expect(second).toHaveLength(1)
        expect(second[0].filepath).toBe(path.join(dir, "subdir", "AGENTS.md"))
      }),
    ),
  )

  it.live("skips instructions already reported by prior read metadata", () =>
    withFiles({ "subdir/AGENTS.md": "# Subdir Instructions", "subdir/nested/file.ts": "const x = 1" }, (dir) =>
      Effect.gen(function* () {
        const svc = yield* Instruction.Service
        const agents = path.join(dir, "subdir", "AGENTS.md")
        const filepath = path.join(dir, "subdir", "nested", "file.ts")
        const id = MessageID.make("msg_message-claim-3")

        const results = yield* svc.resolve(loaded(agents), filepath, id)
        expect(results).toEqual([])
      }),
    ),
  )

  it.live("does not take a folder that only shares the session directory's name for part of it", () =>
    Effect.gen(function* () {
      const base = yield* tmpWithFiles({
        "Swarm/keep.txt": "",
        "Swarm.app/AGENTS.md": "# Neighbour Instructions",
        "Swarm.app/Contents/note.md": "text",
      })

      yield* Effect.gen(function* () {
        const svc = yield* Instruction.Service
        const results = yield* svc.resolve(
          [],
          path.join(base, "Swarm.app", "Contents", "note.md"),
          MessageID.make("msg_message-boundary-1"),
        )
        expect(results).toEqual([])
      }).pipe(provideInstance(path.join(base, "Swarm")), provideInstruction({ home: base, config: base }))
    }),
  )

  test.todo("fetches remote instructions from config URLs via HttpClient", () => {})
})

// Rewritten by row 192 (spec 191 §1, SW-05): system() now opens with Swarm's built-in rules, so the first test expects
// them as entry 0 (was: exactly the two files); the CLAUDE.md test now covers both the default (off) and the env flag
// forcing it off with claude_compat on (was: only the env flag).
describe("Instruction.system", () => {
  it.live("loads both project and global AGENTS.md when both exist, after the built-in rules", () =>
    Effect.gen(function* () {
      const globalTmp = yield* tmpWithFiles({ "AGENTS.md": "# Global Instructions" })
      const projectTmp = yield* tmpWithFiles({ "AGENTS.md": "# Project Instructions" })

      yield* Effect.gen(function* () {
        const svc = yield* Instruction.Service
        const paths = yield* svc.systemPaths()
        expect(paths.has(path.join(projectTmp, "AGENTS.md"))).toBe(true)
        expect(paths.has(path.join(globalTmp, "AGENTS.md"))).toBe(true)

        const rules = yield* svc.system()
        expect(rules).toHaveLength(3)
        expect(rules[0]).toBe(RULES)
        expect(rules[1]).toBe(`Instructions from: ${path.join(globalTmp, "AGENTS.md")}\n# Global Instructions`)
        expect(rules[2]).toBe(`Instructions from: ${path.join(projectTmp, "AGENTS.md")}\n# Project Instructions`)
      }).pipe(provideInstance(projectTmp), provideInstruction({ home: globalTmp, config: globalTmp }))
    }),
  )

  for (const [name, flags, global] of [
    ["by default", {}, {}],
    ["with the Claude Code prompt disabled, even with claude_compat on", { disableClaudeCodePrompt: true }, { claude_compat: true }],
  ] as const)
    it.live(`skips project and global CLAUDE.md ${name}`, () =>
      Effect.gen(function* () {
        const globalTmp = yield* tmpWithFiles({ ".claude/CLAUDE.md": "# Global Claude" })
        const projectTmp = yield* tmpWithFiles({ "CLAUDE.md": "# Project Claude" })

        yield* Effect.gen(function* () {
          const svc = yield* Instruction.Service
          const paths = yield* svc.systemPaths()
          expect(paths.has(path.join(globalTmp, ".claude", "CLAUDE.md"))).toBe(false)
          expect(paths.has(path.join(projectTmp, "CLAUDE.md"))).toBe(false)
          expect(yield* svc.system()).toEqual([RULES])
        }).pipe(
          provideInstance(projectTmp),
          provideInstruction({ home: globalTmp, config: globalTmp }, flags, compatConfig(global)),
        )
      }),
    )
})

describe("Instruction.systemPaths global config", () => {
  it.live("uses Global.Service config AGENTS.md", () =>
    Effect.gen(function* () {
      const globalTmp = yield* tmpWithFiles({ "AGENTS.md": "# Global Instructions" })
      const projectTmp = yield* tmpdirScoped()

      yield* Effect.gen(function* () {
        const svc = yield* Instruction.Service
        const paths = yield* svc.systemPaths()
        expect(paths.has(path.join(globalTmp, "AGENTS.md"))).toBe(true)
      }).pipe(provideInstance(projectTmp), provideInstruction({ home: globalTmp, config: globalTmp }))
    }),
  )
})

// 1.3.7 C1c (row 136): an instruction file outside the project carries OUTSIDE_SUFFIX in its header; the project, the
// worktree (when not "/") and the global config folder do not. Remote URLs are untouched by the change (instruction.ts).
describe("Instruction.system outside-project suffix (C1c)", () => {
  const OUT = Instruction.OUTSIDE_SUFFIX
  const header = (file: string, outside: boolean) => `Instructions from: ${file}${outside ? OUT : ""}\n`
  const headers = (rules: string[]) => rules.slice(1).map((item) => item.slice(0, item.indexOf("\n") + 1))

  it.live("marks a config instructions entry in another folder, not the project AGENTS.md or the global one", () =>
    Effect.gen(function* () {
      const globalTmp = yield* tmpWithFiles({ "AGENTS.md": "# Global" })
      const elsewhere = yield* tmpWithFiles({ "docs/core-rules.md": "# Core" })
      const projectTmp = yield* tmpWithFiles({ "AGENTS.md": "# Project" })
      const outside = path.join(elsewhere, "docs", "core-rules.md")

      yield* Effect.gen(function* () {
        const svc = yield* Instruction.Service
        expect(headers(yield* svc.system())).toEqual([
          header(path.join(globalTmp, "AGENTS.md"), false),
          header(path.join(projectTmp, "AGENTS.md"), false),
          header(outside, true),
        ])
      }).pipe(
        provideInstance(projectTmp),
        provideInstruction({ home: globalTmp, config: globalTmp }, {}, compatConfig({}, { instructions: [outside] })),
      )
    }),
  )

  it.live("non-git project (worktree '/'): a file in the project directory is not marked, a file elsewhere is", () =>
    Effect.gen(function* () {
      const globalTmp = yield* tmpdirScoped()
      const elsewhere = yield* tmpWithFiles({ "rules.md": "# Elsewhere" })
      const projectTmp = yield* tmpWithFiles({ "team/rules.md": "# Team" })
      const inside = path.join(projectTmp, "team", "rules.md")
      const outside = path.join(elsewhere, "rules.md")

      yield* Effect.gen(function* () {
        const svc = yield* Instruction.Service
        expect(headers(yield* svc.system())).toEqual([header(inside, false), header(outside, true)])
      }).pipe(
        provideInstance(projectTmp),
        provideInstruction(
          { home: globalTmp, config: globalTmp },
          {},
          compatConfig({}, { instructions: [inside, outside] }),
        ),
      )
    }),
  )

  it.live("git project opened in a subfolder: a file at the worktree root is not marked", () =>
    Effect.gen(function* () {
      const globalTmp = yield* tmpdirScoped()
      const repo = yield* tmpdirScoped({ git: true })
      yield* writeFiles(repo, { "AGENTS.md": "# Repo", "app/keep.txt": "" })

      yield* Effect.gen(function* () {
        const svc = yield* Instruction.Service
        expect(headers(yield* svc.system())).toEqual([header(path.join(repo, "AGENTS.md"), false)])
      }).pipe(provideInstance(path.join(repo, "app")), provideInstruction({ home: globalTmp, config: globalTmp }))
    }),
  )

  it.live("symlinks: a link into the project is not marked, a link to a file elsewhere is", () =>
    Effect.gen(function* () {
      const globalTmp = yield* tmpdirScoped()
      const elsewhere = yield* tmpWithFiles({ "far.md": "# Far" })
      const projectTmp = yield* tmpWithFiles({ "near.md": "# Near" })
      const links = yield* tmpdirScoped()
      // A folder elsewhere that is a link to the project, and a link elsewhere to a file elsewhere.
      nodeFs.symlinkSync(projectTmp, path.join(links, "project-link"))
      nodeFs.symlinkSync(path.join(elsewhere, "far.md"), path.join(links, "far-link.md"))
      const viaLink = path.join(links, "project-link", "near.md")
      const farLink = path.join(links, "far-link.md")

      yield* Effect.gen(function* () {
        const svc = yield* Instruction.Service
        expect(headers(yield* svc.system())).toEqual([header(viaLink, false), header(farLink, true)])
      }).pipe(
        provideInstance(projectTmp),
        provideInstruction(
          { home: globalTmp, config: globalTmp },
          {},
          compatConfig({}, { instructions: [viaLink, farLink] }),
        ),
      )
    }),
  )

  test("outsideProject checks the path as written and its real path against each root", () => {
    expect(Instruction.outsideProject("/a/project/x.md", ["/a/project"])).toBe(false)
    expect(Instruction.outsideProject("/a/other/x.md", ["/a/project", "/c/config"])).toBe(true)
    expect(Instruction.outsideProject("/c/config/AGENTS.md", ["/a/project", "/c/config"])).toBe(false)
  })
})

const LIBRARY_SUITE = "Instruction with a library root"
const library = LibraryRoot.current()

// Runs only in the process the test below starts, where the real resolver has found the synthetic bundle.
describe.skipIf(library.kind !== "available")(LIBRARY_SUITE, () => {
  const root = library.kind === "available" ? library.root : ""
  const resources = path.dirname(root)
  const app = path.dirname(path.dirname(resources))
  const base = path.dirname(app)
  const note = path.join(root, "topic", "note.md")

  const session = <A, E, R>(directory: string, self: Effect.Effect<A, E, R>, global = base) =>
    self.pipe(provideInstance(directory), provideInstruction({ home: base, config: global }))

  for (const [name, directory] of [
    ["the folder holding the app", base],
    ["the app", app],
    ["the folder holding the copy", resources],
  ] as const) {
    it.live(`attaches nothing from the copy when the session directory is ${name}`, () =>
      session(
        directory,
        Effect.gen(function* () {
          const svc = yield* Instruction.Service
          expect(yield* svc.resolve([], note, MessageID.make("msg_message-library-1"))).toEqual([])
        }),
      ),
    )
  }

  it.live("still attaches instructions outside the copy", () =>
    session(
      base,
      Effect.gen(function* () {
        const svc = yield* Instruction.Service
        const results = yield* svc.resolve(
          [],
          path.join(base, "elsewhere", "note.md"),
          MessageID.make("msg_message-library-2"),
        )
        expect(results.map((item) => item.filepath)).toEqual([path.join(base, "elsewhere", "AGENTS.md")])
      }),
    ),
  )

  it.live("attaches nothing from the copy when a link in the project leads to it", () =>
    session(
      path.join(base, "project"),
      Effect.gen(function* () {
        const svc = yield* Instruction.Service
        const results = yield* svc.resolve(
          [],
          path.join(base, "project", "shelf", "topic", "note.md"),
          MessageID.make("msg_message-library-3"),
        )
        expect(results).toEqual([])
      }),
    ),
  )

  for (const [name, directory] of [
    ["inside the copy", path.join(root, "topic")],
    ["a link to the copy", path.join(base, "project", "shelf")],
  ] as const) {
    it.live(`leaves the copy out of the system prompt when the session directory is ${name}`, () =>
      session(
        directory,
        Effect.gen(function* () {
          const svc = yield* Instruction.Service
          const paths = yield* svc.systemPaths()
          expect(Array.from(paths).filter((item) => nodeFs.realpathSync(item).startsWith(root + path.sep))).toEqual([])
          expect((yield* svc.system()).filter((item) => item.includes("LIBRARY TEXT"))).toEqual([])
        }),
      ),
    )
  }

  it.live("leaves the copy out when the global config folder is inside it", () =>
    session(
      base,
      Effect.gen(function* () {
        const svc = yield* Instruction.Service
        expect((yield* svc.systemPaths()).has(path.join(root, "AGENTS.md"))).toBe(false)
      }),
      root,
    ),
  )

  it.live("leaves the copy out when the config names a file in it", () =>
    Effect.gen(function* () {
      const svc = yield* Instruction.Service
      const paths = yield* svc.systemPaths()
      expect(paths.has(path.join(root, "AGENTS.md"))).toBe(false)
      expect(paths.has(path.join(base, "elsewhere", "AGENTS.md"))).toBe(true)
    }).pipe(
      provideInstance(base),
      Effect.provide(
        AppNodeBuilder.build(Instruction.node, [
          [
            Config.node,
            TestConfig.layer({
              get: () =>
                Effect.succeed({
                  instructions: [path.join(root, "AGENTS.md"), path.join(base, "elsewhere", "AGENTS.md")],
                }),
            }),
          ],
          [Global.node, Global.layerWith({ home: base, config: base })],
          [RuntimeFlags.node, RuntimeFlags.layer({})],
        ]),
      ),
    ),
  )
})

describe("Instruction library guard", () => {
  // A process of its own, because the root is decided once as the module loads and nothing can set it afterwards.
  test.skipIf(library.kind === "available")("holds in a process the bundled library is really found in", async () => {
    await using tmp = await tmpdir()
    const resources = path.join(tmp.path, "Swarm.app", "Contents", "Resources")
    const copy = path.join(resources, "knowledge-library")
    await Promise.all(
      Object.entries({
        [path.join(copy, "library.json")]: JSON.stringify({ edition: { id: "edisi-umum" } }),
        [path.join(copy, "AGENTS.md")]: "LIBRARY TEXT",
        [path.join(copy, "CLAUDE.md")]: "LIBRARY TEXT",
        [path.join(copy, "topic", "AGENTS.md")]: "LIBRARY TEXT",
        [path.join(copy, "topic", "note.md")]: "text",
        [path.join(tmp.path, "elsewhere", "AGENTS.md")]: "# Elsewhere",
        [path.join(tmp.path, "elsewhere", "note.md")]: "text",
        [path.join(tmp.path, "project", "keep.txt")]: "",
      }).map(([file, content]) => Bun.write(file, content)),
    )
    nodeFs.symlinkSync(copy, path.join(tmp.path, "project", "shelf"))
    const preload = path.join(tmp.path, "pose.ts")
    await Bun.write(
      preload,
      `Object.defineProperty(process, "type", { value: "utility", configurable: true, writable: true })
       Object.defineProperty(process, "resourcesPath", { value: ${JSON.stringify(resources)}, configurable: true, writable: true })`,
    )

    const child = Bun.spawnSync(
      [process.execPath, "test", "--preload", preload, "test/session/instruction.test.ts", "-t", LIBRARY_SUITE],
      { cwd: path.join(import.meta.dir, "../.."), env: process.env, stdout: "pipe", stderr: "pipe" },
    )
    const output = child.stdout.toString() + child.stderr.toString()
    // The count is what proves the suite ran here: if the root were not found it would skip and exit 0.
    expect(output).toMatch(/\b9 pass\b/)
    expect(output).toMatch(/\b0 fail\b/)
    expect(child.exitCode).toBe(0)
  }, 60_000)
})
