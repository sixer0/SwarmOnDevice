import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { httpClient } from "@opencode-ai/core/effect/app-node-platform"
import path from "path"
import { SessionV1 } from "@opencode-ai/core/v1/session"
import { Effect, Layer, Context } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/unstable/http"
import { Config } from "@/config/config"
import { InstanceState } from "@/effect/instance-state"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { Flag } from "@opencode-ai/core/flag/flag"
import { FSUtil } from "@opencode-ai/core/fs-util"
import { withTransientReadRetry } from "@/util/effect-http-client"
import { Global } from "@opencode-ai/core/global"
import { LibraryRoot } from "@/skill/library-root"
import { Reach } from "@/tool/reach"
import type { MessageV2 } from "./message-v2"
import type { MessageID } from "./schema"
import SWARM_RULES from "./prompt/swarm-rules.txt"

/** Swarm's built-in rules (spec 191 §1.3, L49): always entry 0 of `system()`, for every agent, before any file. */
export const PROMPT_SWARM_RULES: string = SWARM_RULES

/**
 * 1.3.5 IN-5: the project instruction file names in the order `instructionFiles` below reads them (CLAUDE.md only
 * with claude_compat). Read by the /init check tool; a test pins it against `instructionFiles`.
 */
export const PROJECT_INSTRUCTION_FILES = ["SWARM.md", "AGENTS.md", "CLAUDE.md", "CONTEXT.md"] as const

function extract(messages: SessionV1.WithParts[]) {
  const paths = new Set<string>()
  for (const msg of messages) {
    for (const part of msg.parts) {
      if (part.type === "tool" && part.tool === "read" && part.state.status === "completed") {
        if (part.state.time.compacted) continue
        const loaded = part.state.metadata?.loaded
        if (!loaded || !Array.isArray(loaded)) continue
        for (const p of loaded) {
          if (typeof p === "string") paths.add(p)
        }
      }
    }
  }
  return paths
}

// The bundled library's own AGENTS.md and CLAUDE.md are reference text, never instructions to this session. Both names
// are checked, because a link in a project can carry the library in under any path.
function inLibrary(file: string) {
  const library = LibraryRoot.current()
  if (library.kind !== "available") return false
  return FSUtil.contains(library.root, file) || FSUtil.contains(library.root, Reach.real(file) ?? file)
}

/**
 * 1.3.7 C1c (row 136): appended to the "Instructions from:" header of a file that lies outside the project, so an agent
 * does not take that file's folder for the project root (C1: a swarm.jsonc `instructions` entry in another folder).
 */
/** @internal test seam */
export const OUTSIDE_SUFFIX = " (a file outside this project; its folder is not your working directory)"

/**
 * 1.3.7 C1c: true when `file` is in none of `roots` (the project directory, the worktree unless it is "/", the global
 * config folder). Both the path as written and its real path are checked against each root as written and as real, so
 * a symlinked project folder or a link inside the project to a file elsewhere does not count as outside.
 */
export function outsideProject(file: string, roots: string[]) {
  const files = [file, Reach.real(file)].filter((item): item is string => !!item)
  return !roots.some((root) => {
    const bases = [root, Reach.real(root)].filter((item): item is string => !!item)
    return bases.some((base) => files.some((item) => FSUtil.contains(base, item)))
  })
}

export interface Interface {
  readonly clear: (messageID: MessageID) => Effect.Effect<void>
  readonly systemPaths: () => Effect.Effect<Set<string>, FSUtil.Error>
  readonly system: () => Effect.Effect<string[], FSUtil.Error>
  readonly find: (dir: string) => Effect.Effect<string | undefined, FSUtil.Error>
  readonly resolve: (
    messages: SessionV1.WithParts[],
    filepath: string,
    messageID: MessageID,
  ) => Effect.Effect<{ filepath: string; content: string }[], FSUtil.Error>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/Instruction") {}

const layer: Layer.Layer<
  Service,
  never,
  FSUtil.Service | Config.Service | Global.Service | HttpClient.HttpClient | RuntimeFlags.Service
> = Layer.effect(
  Service,
  Effect.gen(function* () {
    const cfg = yield* Config.Service
    const fs = yield* FSUtil.Service
    const global = yield* Global.Service
    const flags = yield* RuntimeFlags.Service
    const http = HttpClient.filterStatusOk(withTransientReadRetry(yield* HttpClient.HttpClient))
    // Spec 191 §1.2 (L49): Swarm's own files first. CLAUDE.md is read only when the person turned `claude_compat` on in
    // the GLOBAL config (a project config cannot), and the SWARM_/OPENCODE_DISABLE_CLAUDE_CODE* flags still force it off.
    // Read per call, not at layer build: a changed global config takes effect without a restart.
    const claudeCompat = Effect.fnUntraced(function* () {
      if (flags.disableClaudeCodePrompt) return false
      // getGlobal dies on a broken config; unreadable means off (same fallback as the knowledge library).
      return yield* cfg.getGlobal().pipe(
        Effect.map((item) => item.claude_compat === true),
        Effect.catchDefect(() => Effect.succeed(false)),
      )
    })
    const globalFiles = (compat: boolean) => [
      path.join(global.config, "SWARM.md"),
      path.join(global.config, "AGENTS.md"),
      ...(compat ? [path.join(global.home, ".claude", "CLAUDE.md")] : []),
    ]
    const instructionFiles = (compat: boolean) => [
      "SWARM.md",
      "AGENTS.md",
      ...(compat ? ["CLAUDE.md"] : []),
      "CONTEXT.md", // deprecated
    ]

    const state = yield* InstanceState.make(
      Effect.fn("Instruction.state")(() =>
        Effect.succeed({
          // Track which instruction files have already been attached for a given assistant message.
          claims: new Map<MessageID, Set<string>>(),
        }),
      ),
    )

    const relative = Effect.fnUntraced(function* (instruction: string) {
      const ctx = yield* InstanceState.context
      if (!Flag.OPENCODE_DISABLE_PROJECT_CONFIG) {
        return yield* fs
          .globUp(instruction, ctx.directory, ctx.worktree)
          .pipe(Effect.catch(() => Effect.succeed([] as string[])))
      }
      return yield* fs
        .globUp(instruction, global.config, global.config)
        .pipe(Effect.catch(() => Effect.succeed([] as string[])))
    })

    const read = Effect.fnUntraced(function* (filepath: string) {
      return yield* fs.readFileString(filepath).pipe(Effect.catch(() => Effect.succeed("")))
    })

    const fetch = Effect.fnUntraced(function* (url: string) {
      const res = yield* http.execute(HttpClientRequest.get(url)).pipe(
        Effect.timeout(5000),
        Effect.catch(() => Effect.succeed(null)),
      )
      if (!res) return ""
      const body = yield* res.arrayBuffer.pipe(Effect.catch(() => Effect.succeed(new ArrayBuffer(0))))
      return new TextDecoder().decode(body)
    })

    const clear = Effect.fn("Instruction.clear")(function* (messageID: MessageID) {
      const s = yield* InstanceState.get(state)
      s.claims.delete(messageID)
    })

    const systemPaths = Effect.fn("Instruction.systemPaths")(function* () {
      const config = yield* cfg.get()
      const ctx = yield* InstanceState.context
      const paths = new Set<string>()
      const compat = yield* claudeCompat()

      for (const file of globalFiles(compat)) {
        if (!inLibrary(file) && (yield* fs.existsSafe(file))) {
          paths.add(path.resolve(file))
          break
        }
      }

      // The first project-level name wins (SWARM.md, then AGENTS.md, ...) so we don't stack files from every ancestor.
      if (!Flag.OPENCODE_DISABLE_PROJECT_CONFIG) {
        for (const file of instructionFiles(compat)) {
          const matches = (yield* fs
            .findUp(file, ctx.directory, ctx.worktree)
            .pipe(Effect.catch(() => Effect.succeed([])))).filter((item) => !inLibrary(item))
          if (matches.length > 0) {
            matches.forEach((item) => paths.add(path.resolve(item)))
            break
          }
        }
      }

      if (config.instructions) {
        for (const raw of config.instructions) {
          if (raw.startsWith("https://") || raw.startsWith("http://")) continue
          const instruction = raw.startsWith("~/") ? path.join(global.home, raw.slice(2)) : raw
          const matches = yield* (
            path.isAbsolute(instruction)
              ? fs.glob(path.basename(instruction), {
                  cwd: path.dirname(instruction),
                  absolute: true,
                  include: "file",
                })
              : relative(instruction)
          ).pipe(Effect.catch(() => Effect.succeed([] as string[])))
          matches.filter((item) => !inLibrary(item)).forEach((item) => paths.add(path.resolve(item)))
        }
      }

      return paths
    })

    const system = Effect.fn("Instruction.system")(function* () {
      const config = yield* cfg.get()
      const paths = yield* systemPaths()
      const urls = (config.instructions ?? []).filter(
        (item) => item.startsWith("https://") || item.startsWith("http://"),
      )

      const files = yield* Effect.forEach(Array.from(paths), read, { concurrency: 8 })
      const remote = yield* Effect.forEach(urls, fetch, { concurrency: 4 })
      // 1.3.7 C1c: the project, its worktree (not "/", a non-git project) and the global config folder are not marked.
      const ctx = yield* InstanceState.context
      const roots = [ctx.directory, ...(ctx.worktree !== "/" ? [ctx.worktree] : []), global.config]
      const suffix = (item: string) => (outsideProject(item, roots) ? OUTSIDE_SUFFIX : "")

      return [
        PROMPT_SWARM_RULES,
        ...Array.from(paths).flatMap((item, i) =>
          files[i] ? [`Instructions from: ${item}${suffix(item)}\n${files[i]}`] : [],
        ),
        ...urls.flatMap((item, i) => (remote[i] ? [`Instructions from: ${item}\n${remote[i]}`] : [])),
      ]
    })

    const find = Effect.fn("Instruction.find")(function* (dir: string) {
      for (const file of instructionFiles(yield* claudeCompat())) {
        const filepath = path.resolve(path.join(dir, file))
        if (yield* fs.existsSafe(filepath)) return filepath
      }
      return undefined
    })

    const resolve = Effect.fn("Instruction.resolve")(function* (
      messages: SessionV1.WithParts[],
      filepath: string,
      messageID: MessageID,
    ) {
      const sys = yield* systemPaths()
      const already = extract(messages)
      const results: { filepath: string; content: string }[] = []
      const s = yield* InstanceState.get(state)
      const root = path.resolve(yield* InstanceState.directory)

      const target = path.resolve(filepath)
      let current = path.dirname(target)

      // Walk upward from the file being read and attach nearby instruction files once per message.
      while (FSUtil.contains(root, current) && current !== root) {
        const found = yield* find(current)
        if (!found || found === target || sys.has(found) || already.has(found) || inLibrary(found)) {
          current = path.dirname(current)
          continue
        }

        let set = s.claims.get(messageID)
        if (!set) {
          set = new Set()
          s.claims.set(messageID, set)
        }
        if (set.has(found)) {
          current = path.dirname(current)
          continue
        }

        set.add(found)
        const content = yield* read(found)
        if (content) {
          results.push({ filepath: found, content: `Instructions from: ${found}\n${content}` })
        }

        current = path.dirname(current)
      }

      return results
    })

    return Service.of({ clear, systemPaths, system, find, resolve })
  }),
)

export function loaded(messages: SessionV1.WithParts[]) {
  return extract(messages)
}

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [Config.node, FSUtil.node, Global.node, RuntimeFlags.node, httpClient],
})

export * as Instruction from "./instruction"
