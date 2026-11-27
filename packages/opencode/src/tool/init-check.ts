// 1.3.5 row IN-5 (U21, C71): the /init check as a tool, offered to the read-only `init-check` subagent only
// (registry.ts). It reads the instruction file and the memory store and returns the findings of `InitCheck`; it writes
// nothing, so the person's content can only ever be read here (U20).
import fs from "node:fs/promises"
import path from "node:path"
import { Effect, Schema } from "effect"
import * as Tool from "./tool"
import DESCRIPTION from "./init-check.txt"
import { InstanceState } from "@/effect/instance-state"
import { Memory } from "@/memory/memory"
import type { Provider } from "@/provider/provider"
import { InitBlock } from "@/command/init-block"
import { InitCheck } from "@/command/init-check"
import { PROJECT_INSTRUCTION_FILES } from "@/session/instruction"

/** @internal test seam */
export const Parameters = Schema.Struct({
  kept: Schema.optional(Schema.Array(Schema.String)).annotate({
    description: "Lines of the person that /init kept inside its block (exact text); they count as the person's",
  }),
})

// The project instruction files in the order Swarm reads them.
const FILES = PROJECT_INSTRUCTION_FILES

type Metadata = { file?: string; drop: number; report: number }

export const InitCheckTool = Tool.define<typeof Parameters, Metadata, Memory.Service>(
  "init_check",
  Effect.gen(function* () {
    const memory = yield* Memory.Service
    return {
      description: DESCRIPTION,
      parameters: Parameters,
      execute: (params: Schema.Schema.Type<typeof Parameters>, ctx: Tool.Context<Metadata>) =>
        Effect.gen(function* () {
          const instance = yield* InstanceState.context
          const root = instance.worktree === "/" ? instance.directory : instance.worktree
          const found: { name: string; text: string }[] = []
          for (const name of FILES) {
            const text = yield* Effect.promise(() => fs.readFile(path.join(root, name), "utf8").catch(() => undefined))
            if (text !== undefined) found.push({ name, text: text.replace(/^﻿/, "") })
          }
          // The file /init wrote its block in; without a block, the first file Swarm would read.
          const file = found.find((item) => InitBlock.split(item.text)) ?? found[0]

          const info = yield* memory.get()
          const model = ctx.extra?.model as Provider.Model | undefined
          const local = model ? yield* memory.onDevice(model) : false
          // A device-only note never reaches a model off this device, the check included (as recall).
          const hidden = info.items.filter((item) => item.deviceOnly && !local).length
          const notes = info.enabled ? info.items.filter((item) => local || !item.deviceOnly) : []

          const findings = InitCheck.compare(InitCheck.collect(file, notes, params.kept ?? []))
          const head = [
            file
              ? `File: ${file.name} (${InitBlock.split(file.text) ? "has the /init block" : "no /init block"})`
              : `File: none of ${FILES.join(", ")} exists`,
            info.enabled ? `Memory: ${notes.length} notes read` : "Memory: off, notes not compared",
            ...(info.enabled && hidden > 0 ? [`${hidden} device-only notes were not compared (this model runs off this device)`] : []),
          ]
          const drop = findings.filter((item) => item.action === "drop").length
          return {
            title: `init check: ${drop} to drop, ${findings.length - drop} to report`,
            output: InitCheck.render(findings, head),
            metadata: { file: file?.name, drop, report: findings.length - drop },
          }
        }),
    } satisfies Tool.DefWithoutID<typeof Parameters, Metadata>
  }),
)
