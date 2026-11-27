import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { PermissionV1 } from "@opencode-ai/core/v1/permission"
import path from "path"
import { SessionV1 } from "@opencode-ai/core/v1/session"
import os from "os"
import { SessionID, MessageID, PartID } from "./schema"
import { MessageV2 } from "./message-v2"
import { SessionRevert } from "./revert"
import { Session } from "./session"
import { Agent } from "../agent/agent"
import { Provider } from "@/provider/provider"

import { type Tool as AITool, tool, jsonSchema, asSchema } from "ai"
import type { JSONSchema7 } from "@ai-sdk/provider"
import { SessionCompaction } from "./compaction"
import { SessionSpend } from "./spend"
import { SystemPrompt } from "./system"
import { Instruction } from "./instruction"
import { Memory } from "@/memory/memory"
import { Plugin } from "../plugin"
import { MAX_STEPS_PROMPT } from "@opencode-ai/core/session/runner/max-steps"
import { ToolRegistry } from "@/tool/registry"
import { MCP } from "../mcp"
import { McpCatalog } from "@/mcp/catalog"
import { LSP } from "@/lsp/lsp"
import { ulid } from "ulid"
import { ChildProcess, ChildProcessSpawner } from "effect/unstable/process"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import * as Stream from "effect/Stream"
import { Command } from "../command"
import { Skill } from "../skill"
import { pathToFileURL, fileURLToPath } from "url"
import { Config } from "@/config/config"
import { ConfigMarkdown } from "@/config/markdown"
import { SessionSummary } from "./summary"
import { NamedError } from "@opencode-ai/core/util/error"
import { SessionProcessor } from "./processor"
import { Tool } from "@/tool/tool"
import { Permission } from "@/permission"
import { SessionStatus } from "./status"
import { LLM } from "./llm"
import { Shell } from "@opencode-ai/core/shell"
import { ShellID } from "@/tool/shell/id"
import { FSUtil } from "@opencode-ai/core/fs-util"
import { Truncate } from "@/tool/truncate"
import { Image } from "@/image/image"
import { decodeDataUrl } from "@/util/data-url"
import { Process } from "@/util/process"
import { Cause, Effect, Exit, Latch, Layer, Option, Scope, Context, Schema, Types } from "effect"
import { InstanceState } from "@/effect/instance-state"
import { TaskTool, type TaskPromptOps } from "@/tool/task"
import { SessionRunState } from "./run-state"
import { RunLease } from "./run-lease"
import { RuntimeFlags } from "@/effect/runtime-flags"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Database } from "@opencode-ai/core/database/database"
import { ModelV2 } from "@opencode-ai/core/model"
import { ProviderV2 } from "@opencode-ai/core/provider"
import { eq, inArray } from "drizzle-orm"
import { MessageTable, PartTable, SessionTable } from "@opencode-ai/core/session/sql"
import { SessionReminders } from "./reminders"
import { SessionTools } from "./tools"
import { detectTextCall, type TextCallTool } from "./text-call"
import { MissionBinding } from "./mission-binding"
import { OfficeProfile } from "./office-profile"
import { TurnFacts } from "./turn-facts"
import { MissionFacts } from "./mission-facts"
import { LLMEvent } from "@opencode-ai/llm"

// @ts-ignore
globalThis.AI_SDK_LOG_WARNINGS = false

const decodeMessageInfo = Schema.decodeUnknownExit(SessionV1.Info)
const decodeMessagePart = Schema.decodeUnknownExit(SessionV1.Part)
const MAX_MCP_RESOURCE_BLOB_BYTES = 10 * 1024 * 1024
const SUPPORTED_MCP_RESOURCE_ATTACHMENT_MIMES = new Set([
  "application/pdf",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
])

const STRUCTURED_OUTPUT_DESCRIPTION = `Use this tool to return your final response in the requested structured format.

IMPORTANT:
- You MUST call this tool exactly once at the end of your response
- The input must be valid JSON matching the required schema
- Complete all necessary research and tool calls BEFORE calling this tool
- This tool provides your final answer - no further actions are taken after calling it`

const STRUCTURED_OUTPUT_SYSTEM_PROMPT = `IMPORTANT: The user has requested structured output. You MUST use the StructuredOutput tool to provide your final response. Do NOT respond with plain text - you MUST call the StructuredOutput tool with your answer formatted according to the schema.`

function mcpResourceBase64Size(value: string) {
  const trimmed = value.replace(/\s/g, "")
  const padding = trimmed.endsWith("==") ? 2 : trimmed.endsWith("=") ? 1 : 0
  return Math.max(0, Math.floor((trimmed.length * 3) / 4) - padding)
}

function formatMcpResourceBytes(value: number) {
  if (value < 1024) return `${value} B`
  if (value < 1024 * 1024) return `${Math.ceil(value / 1024)} KB`
  return `${Math.ceil(value / (1024 * 1024))} MB`
}

// MC-1 (1.3.3 row 11): the fence at the loop exit. A final step that wrote a tool call as text, or that is empty while
// the session has a running mission row, does not end the turn: the model gets one synthetic user message and the loop
// goes on. Names, texts and the limit are from the 1.3.3 register (section 4). The call is never run from the text.
/** Corrections and continues in a row per turn; a step with a real tool call resets the count, the next one ends the turn. */
const MAX_TURN_CORRECTIONS = 2
const TEXT_CALL_CORRECTION_MARK = "text_call_correction"
const EMPTY_STEP_CONTINUE_MARK = "empty_step_continue"
const textCallCorrection = (tool: string) =>
  `Your last message wrote a tool call as text (${tool}). Nothing ran. Call the tool itself now with the same arguments; never write a call in your answer.`
const emptyStepContinue = (mission: string, rows: readonly string[]) =>
  `Your last step was empty and mission ${mission} still has a running row (${rows.join(", ")}). Continue with a tool call, or set the row's status with its note.`
/** One log line per final step the fence acted on or recognised (`action`: correction, continue, end, none). */
const LOOP_GUARD_LOG = "loop exit guard"

function isOrphanedInterruptedTool(part: SessionV1.ToolPart) {
  // cleanup() marks abandoned tool_use blocks this way after retries/aborts.
  // They are not pending work and must not trigger an assistant-prefill request.
  return part.state.status === "error" && part.state.metadata?.interrupted === true
}

/** Tells the model, in the result it is about to read, that it has been getting this same answer. Sent only, not saved. */
function noteRepeatedCalls(messages: SessionV1.WithParts[]) {
  const repeated = SessionProcessor.identicalCalls(messages)
  if (repeated.count < SessionProcessor.DOOM_LOOP_NOTICE || !repeated.part) return
  const note = `\n\n<system-reminder>You have now made this exact call ${repeated.count} times in a row and got this exact result each time. Repeating it will not change anything. Do something different, or stop and report what is blocking you.</system-reminder>`
  const state = repeated.part.state
  if (state.status === "completed") state.output += note
  if (state.status === "error") state.error += note
}

export interface Interface {
  readonly cancel: (sessionID: SessionID) => Effect.Effect<void>
  readonly prompt: (input: PromptInput) => Effect.Effect<SessionV1.WithParts, Image.Error>
  readonly loop: (input: LoopInput) => Effect.Effect<SessionV1.WithParts>
  /** Continues a run a dead process left behind. `prepare` runs first, inside the run, so stopping the session stops it too. */
  readonly resume: (sessionID: SessionID, prepare: Effect.Effect<void>) => Effect.Effect<SessionV1.WithParts>
  readonly shell: (input: ShellInput) => Effect.Effect<SessionV1.WithParts, Session.BusyError>
  readonly command: (input: CommandInput) => Effect.Effect<SessionV1.WithParts, Image.Error>
  readonly resolvePromptParts: (template: string) => Effect.Effect<PromptInput["parts"]>
}

export class Service extends Context.Service<Service, Interface>()("@opencode/SessionPrompt") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const status = yield* SessionStatus.Service
    const sessions = yield* Session.Service
    const agents = yield* Agent.Service
    const provider = yield* Provider.Service
    const processor = yield* SessionProcessor.Service
    const compaction = yield* SessionCompaction.Service
    const plugin = yield* Plugin.Service
    const commands = yield* Command.Service
    const skill = yield* Skill.Service
    const config = yield* Config.Service
    const permission = yield* Permission.Service
    const fsys = yield* FSUtil.Service
    const mcp = yield* MCP.Service
    const lsp = yield* LSP.Service
    const registry = yield* ToolRegistry.Service
    const truncate = yield* Truncate.Service
    const image = yield* Image.Service
    const spawner = yield* ChildProcessSpawner.ChildProcessSpawner
    const scope = yield* Scope.Scope

    /** The `<agent_routing>` and `<auto_workflow>` blocks for `agent` (spec 161 §7, §13). Empty for every agent but
     *  build. Read once per person message, inside the frozen system prefix. */
    const delegationBlocks = Effect.fn("SessionPrompt.delegationBlocks")(function* (agent: Agent.Info) {
      if (agent.name !== "build") return [] as string[]
      const canTask = (name: string) => Permission.evaluate("task", name, agent.permission).action !== "deny"
      const available = Permission.disabled(["skill"], agent.permission).has("skill")
        ? []
        : yield* skill.available(agent)
      const taskOn = !Permission.disabled(["task"], agent.permission).has("task")
      return [
        // SB-2 (row 112): lines that need a connected MCP server are left out here (`routingNow` carries them in the
        // turn facts block), so a server connecting mid-session does not rewrite the cached prefix.
        ...SystemPrompt.routing(agent.name, yield* agents.list(), canTask, []),
        ...SystemPrompt.autoWorkflow(agent.name, available, taskOn),
      ]
    })

    /** The routing lines that depend on an MCP server connected right now (the researcher line), or undefined. */
    const routingNow = Effect.fn("SessionPrompt.routingNow")(function* (agent: Agent.Info) {
      if (agent.name !== "build") return undefined
      const canTask = (name: string) => Permission.evaluate("task", name, agent.permission).action !== "deny"
      const connected = Object.entries(yield* mcp.status())
        .filter(([, entry]) => entry.status === "connected")
        .map(([key]) => key)
      const list = yield* agents.list()
      const lines = (block: string[]) => (block[0] ?? "").split("\n")
      const full = lines(SystemPrompt.routing(agent.name, list, canTask, connected))
      const fixed = new Set(lines(SystemPrompt.routing(agent.name, list, canTask, [])))
      const extra = full.filter((line) => line.startsWith("- ") && !fixed.has(line))
      return extra.length === 0 ? undefined : extra.join("\n")
    })

    const instruction = yield* Instruction.Service
    const memory = yield* Memory.Service
    const state = yield* SessionRunState.Service
    const revert = yield* SessionRevert.Service
    const summary = yield* SessionSummary.Service
    const sys = yield* SystemPrompt.Service
    const llm = yield* LLM.Service
    const events = yield* EventV2Bridge.Service
    const flags = yield* RuntimeFlags.Service
    const database = yield* Database.Service
    const { db } = database
    // 1.3.8 row 86b (RC-1): second layer under the routes' BadRequest pre-check, for every writer of a caller-chosen id
    // (createUserMessage, shellImpl, command). Runs before the first write; a hit is a defect, nothing is stored.
    const refuseReused = (input: { readonly messageID?: string; readonly parts?: readonly object[] }) =>
      reusedId(input).pipe(
        Effect.provideService(Database.Service, database),
        Effect.flatMap((kind) =>
          kind
            ? Effect.die(new NamedError.Unknown({ message: `Refused: this ${kind} id is already stored (RC-1).` }))
            : Effect.void,
        ),
      )
    const ops = Effect.fn("SessionPrompt.ops")(function* () {
      return {
        cancel: (sessionID: SessionID) => cancel(sessionID),
        resolvePromptParts: (template: string) => resolvePromptParts(template),
        prompt: (input: PromptInput) => prompt(input).pipe(Effect.catch(Effect.die)),
      } satisfies TaskPromptOps
    })

    const cancel = Effect.fn("SessionPrompt.cancel")(function* (sessionID: SessionID) {
      yield* Effect.logInfo("cancel", { "session.id": sessionID })
      yield* state.cancel(sessionID)
    })

    const resolvePromptParts = Effect.fn("SessionPrompt.resolvePromptParts")(function* (template: string) {
      const ctx = yield* InstanceState.context
      const parts: Types.DeepMutable<PromptInput["parts"]> = [{ type: "text", text: template }]
      const files = ConfigMarkdown.files(template)
      const seen = new Set<string>()
      yield* Effect.forEach(
        files,
        Effect.fnUntraced(function* (match) {
          const name = match[1]
          if (!name) return
          if (seen.has(name)) return
          seen.add(name)

          const filepath = name.startsWith("~/")
            ? path.join(os.homedir(), name.slice(2))
            : path.resolve(ctx.worktree, name)

          const info = yield* fsys.stat(filepath).pipe(Effect.option)
          if (Option.isNone(info)) {
            const found = yield* agents.get(name)
            if (found) parts.push({ type: "agent", name: found.name })
            return
          }
          const stat = info.value
          parts.push({
            type: "file",
            url: pathToFileURL(filepath).href,
            filename: name,
            mime: stat.type === "Directory" ? "application/x-directory" : "text/plain",
          })
        }),
        { concurrency: "unbounded", discard: true },
      )
      return parts
    })

    const title = Effect.fn("SessionPrompt.ensureTitle")(function* (input: {
      session: Session.Info
      history: SessionV1.WithParts[]
      providerID: ProviderV2.ID
      modelID: ModelV2.ID
    }) {
      if (input.session.parentID) return
      if (!Session.isDefaultTitle(input.session.title)) return

      const real = (m: SessionV1.WithParts) =>
        m.info.role === "user" && !m.parts.every((p) => "synthetic" in p && p.synthetic)
      const idx = input.history.findIndex(real)
      if (idx === -1) return
      if (input.history.filter(real).length !== 1) return

      const context = input.history.slice(0, idx + 1)
      const firstUser = context[idx]
      if (!firstUser || firstUser.info.role !== "user") return
      const firstInfo = firstUser.info

      const subtasks = firstUser.parts.filter((p): p is SessionV1.SubtaskPart => p.type === "subtask")
      const onlySubtasks = subtasks.length > 0 && firstUser.parts.every((p) => p.type === "subtask")

      const ag = yield* agents.get("title")
      if (!ag) return
      const mdl = ag.model
        ? yield* provider.getModel(ag.model.providerID, ag.model.modelID)
        : ((yield* provider.getSmallModel(input.providerID)) ??
          (yield* provider.getModel(input.providerID, input.modelID)))
      const msgs = onlySubtasks
        ? [{ role: "user" as const, content: subtasks.map((p) => p.prompt).join("\n") }]
        : yield* MessageV2.toModelMessagesEffect(context, mdl)
      const text = yield* llm
        .stream({
          // M6-01c (C64): an Office session's title call keeps the shipped title prompt, never a configured one.
          agent: OfficeProfile.isOfficeSession(input.session) ? OfficeProfile.agent(ag) : ag,
          user: firstInfo,
          system: [],
          small: true,
          tools: {},
          model: mdl,
          sessionID: input.session.id,
          retries: 2,
          messages: [{ role: "user", content: "Generate a title for this conversation:\n" }, ...msgs],
        })
        .pipe(
          Stream.filter(LLMEvent.is.textDelta),
          Stream.map((e) => e.text),
          Stream.mkString,
          Effect.orDie,
        )
      const cleaned = text
        .replace(/<think>[\s\S]*?<\/think>\s*/g, "")
        .split("\n")
        .map((line) => line.trim())
        .find((line) => line.length > 0)
      if (!cleaned) return
      const t = cleaned.length > 100 ? cleaned.substring(0, 97) + "..." : cleaned
      yield* sessions
        .setTitle({ sessionID: input.session.id, title: t })
        .pipe(Effect.catchCause((cause) => Effect.logError("failed to generate title", { error: Cause.squash(cause) })))
    })

    const handleSubtask = Effect.fn("SessionPrompt.handleSubtask")(function* (input: {
      task: SessionV1.SubtaskPart
      model: Provider.Model
      lastUser: SessionV1.User
      sessionID: SessionID
      session: Session.Info
      msgs: SessionV1.WithParts[]
    }) {
      const { task, model, lastUser, sessionID, session, msgs } = input
      const ctx = yield* InstanceState.context
      const promptOps = yield* ops()
      const { task: taskTool } = yield* registry.named()
      const taskModel = task.model ? yield* getModel(task.model.providerID, task.model.modelID, sessionID) : model
      const assistantMessage: SessionV1.Assistant = yield* sessions.updateMessage({
        id: MessageID.ascending(),
        role: "assistant",
        parentID: lastUser.id,
        sessionID,
        mode: task.agent,
        agent: task.agent,
        variant: lastUser.model.variant,
        path: { cwd: ctx.directory, root: ctx.worktree },
        cost: 0,
        tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
        modelID: taskModel.id,
        providerID: taskModel.providerID,
        time: { created: Date.now() },
      })
      let part: SessionV1.ToolPart = yield* sessions.updatePart({
        id: PartID.ascending(),
        messageID: assistantMessage.id,
        sessionID: assistantMessage.sessionID,
        type: "tool",
        callID: ulid(),
        tool: TaskTool.id,
        state: {
          status: "running",
          input: {
            prompt: task.prompt,
            description: task.description,
            subagent_type: task.agent,
            command: task.command,
          },
          time: { start: Date.now() },
        },
      })
      const taskArgs = {
        prompt: task.prompt,
        description: task.description,
        subagent_type: task.agent,
        command: task.command,
      }
      yield* plugin.trigger(
        "tool.execute.before",
        { tool: TaskTool.id, sessionID, callID: part.id },
        { args: taskArgs },
      )

      const taskAgent = yield* agents.get(task.agent)
      if (!taskAgent) {
        const available = (yield* agents.list()).filter((a) => !a.hidden).map((a) => a.name)
        const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
        const error = new NamedError.Unknown({ message: `Agent not found: "${task.agent}".${hint}` })
        yield* events.publish(Session.Event.Error, { sessionID, error: error.toObject() })
        throw error
      }

      let error: Error | undefined
      const taskAbort = new AbortController()
      const result = yield* taskTool
        .execute(taskArgs, {
          agent: task.agent,
          messageID: assistantMessage.id,
          sessionID,
          abort: taskAbort.signal,
          callID: part.callID,
          extra: { bypassAgentCheck: true, promptOps },
          messages: msgs,
          metadata: (val: { title?: string; metadata?: Record<string, any> }) =>
            Effect.gen(function* () {
              part = yield* sessions.updatePart({
                ...part,
                type: "tool",
                state: { ...part.state, ...val },
              } satisfies SessionV1.ToolPart)
            }),
          ask: (req: any) =>
            permission
              .ask({
                ...req,
                sessionID,
                ruleset: Permission.merge(taskAgent.permission, session.permission ?? []),
              })
              .pipe(Effect.orDie),
        })
        .pipe(
          Effect.catchCause((cause) => {
            const defect = Cause.squash(cause)
            error = defect instanceof Error ? defect : new Error(String(defect))
            return Effect.logError("subtask execution failed", {
              error,
              agent: task.agent,
              description: task.description,
            })
          }),
          Effect.onInterrupt(() =>
            Effect.gen(function* () {
              taskAbort.abort()
              assistantMessage.finish = "tool-calls"
              assistantMessage.time.completed = Date.now()
              yield* sessions.updateMessage(assistantMessage)
              if (part.state.status === "running") {
                yield* sessions.updatePart({
                  ...part,
                  state: {
                    status: "error",
                    error: "Cancelled",
                    time: { start: part.state.time.start, end: Date.now() },
                    metadata: part.state.metadata,
                    input: part.state.input,
                  },
                } satisfies SessionV1.ToolPart)
              }
            }),
          ),
        )

      const attachments = result?.attachments?.map((attachment) => ({
        ...attachment,
        id: PartID.ascending(),
        sessionID,
        messageID: assistantMessage.id,
      }))

      yield* plugin.trigger(
        "tool.execute.after",
        { tool: TaskTool.id, sessionID, callID: part.id, args: taskArgs },
        result,
      )

      assistantMessage.finish = "tool-calls"
      assistantMessage.time.completed = Date.now()
      yield* sessions.updateMessage(assistantMessage)

      if (result && part.state.status === "running") {
        yield* sessions.updatePart({
          ...part,
          state: {
            status: "completed",
            input: part.state.input,
            title: result.title,
            metadata: result.metadata,
            output: result.output,
            attachments,
            time: { ...part.state.time, end: Date.now() },
          },
        } satisfies SessionV1.ToolPart)
      }

      if (!result) {
        yield* sessions.updatePart({
          ...part,
          state: {
            status: "error",
            error: error ? `Tool execution failed: ${error.message}` : "Tool execution failed",
            time: {
              start: part.state.status === "running" ? part.state.time.start : Date.now(),
              end: Date.now(),
            },
            metadata: part.state.status === "pending" ? undefined : part.state.metadata,
            input: part.state.input,
          },
        } satisfies SessionV1.ToolPart)
      }

      if (!task.command) return

      const summaryUserMsg: SessionV1.User = {
        id: MessageID.ascending(),
        sessionID,
        role: "user",
        time: { created: Date.now() },
        agent: lastUser.agent,
        model: lastUser.model,
      }
      yield* sessions.updateMessage(summaryUserMsg)
      yield* sessions.updatePart({
        id: PartID.ascending(),
        messageID: summaryUserMsg.id,
        sessionID,
        type: "text",
        text: "Summarize the task tool output above and continue with your task.",
        synthetic: true,
      } satisfies SessionV1.TextPart)
    })

    const shellImpl = Effect.fn("SessionPrompt.shellImpl")(function* (input: ShellInput, ready?: Latch.Latch) {
      return yield* Effect.uninterruptibleMask((restore) =>
        Effect.gen(function* () {
          const markReady = ready ? ready.open.pipe(Effect.asVoid) : Effect.void
          const { msg, part, cwd } = yield* Effect.gen(function* () {
            yield* refuseReused({ messageID: input.messageID })
            const ctx = yield* InstanceState.context
            const session = yield* sessions.get(input.sessionID).pipe(Effect.orDie)
            if (session.revert) {
              yield* revert.cleanup(session)
            }
            const agent = yield* agents.get(input.agent)
            if (!agent) {
              const available = (yield* agents.list()).filter((a) => !a.hidden).map((a) => a.name)
              const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
              const error = new NamedError.Unknown({ message: `Agent not found: "${input.agent}".${hint}` })
              yield* events.publish(Session.Event.Error, { sessionID: input.sessionID, error: error.toObject() })
              throw error
            }
            const model = input.model ?? agent.model ?? (yield* currentModel(input.sessionID))
            const userMsg: SessionV1.User = {
              id: input.messageID ?? MessageID.ascending(),
              sessionID: input.sessionID,
              time: { created: Date.now() },
              role: "user",
              agent: input.agent,
              model: { providerID: model.providerID, modelID: model.modelID },
            }
            yield* sessions.updateMessage(userMsg)
            const userPart: SessionV1.Part = {
              type: "text",
              id: PartID.ascending(),
              messageID: userMsg.id,
              sessionID: input.sessionID,
              text: "The following tool was executed by the user",
              synthetic: true,
            }
            yield* sessions.updatePart(userPart)

            const msg: SessionV1.Assistant = {
              id: MessageID.ascending(),
              sessionID: input.sessionID,
              parentID: userMsg.id,
              mode: input.agent,
              agent: input.agent,
              cost: 0,
              path: { cwd: ctx.directory, root: ctx.worktree },
              time: { created: Date.now() },
              role: "assistant",
              tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
              modelID: model.modelID,
              providerID: model.providerID,
            }
            yield* sessions.updateMessage(msg)
            const started = Date.now()
            const part: SessionV1.ToolPart = {
              type: "tool",
              id: PartID.ascending(),
              messageID: msg.id,
              sessionID: input.sessionID,
              tool: ShellID.ToolID,
              callID: ulid(),
              state: {
                status: "running",
                time: { start: started },
                input: { command: input.command },
              },
            }
            yield* sessions.updatePart(part)
            return { msg, part, cwd: ctx.directory }
          }).pipe(Effect.ensuring(markReady))

          const cfg = yield* config.get()
          const sh = Shell.preferred(cfg.shell)
          const args = Shell.args(sh, input.command, cwd)
          let output = ""
          let aborted = false
          let exitCode: number | undefined

          const finish = Effect.uninterruptible(
            Effect.gen(function* () {
              if (aborted) {
                output += "\n\n" + ["<metadata>", "User aborted the command", "</metadata>"].join("\n")
              }
              const completed = Date.now()
              if (!msg.time.completed) {
                msg.time.completed = completed
                yield* sessions.updateMessage(msg)
              }
              if (part.state.status === "running") {
                part.state = {
                  status: "completed",
                  time: { ...part.state.time, end: completed },
                  input: part.state.input,
                  title: "",
                  // The agent's shell tool records its exit code too. Without it a failing command reads as a pass.
                  metadata: exitCode === undefined ? { output } : { output, exit: exitCode },
                  output,
                }
                yield* sessions.updatePart(part)
              }
            }),
          )

          const exit = yield* restore(
            Effect.gen(function* () {
              const shellEnv = yield* plugin.trigger(
                "shell.env",
                { cwd, sessionID: input.sessionID, callID: part.callID },
                { env: {} },
              )
              const cmd = ChildProcess.make(sh, args, {
                cwd,
                extendEnv: true,
                env: { ...shellEnv.env, TERM: "dumb" },
                stdin: "ignore",
                forceKillAfter: "3 seconds",
              })
              const handle = yield* spawner.spawn(cmd)
              yield* Stream.runForEach(Stream.decodeText(handle.all), (chunk) =>
                Effect.gen(function* () {
                  output += chunk
                  if (part.state.status === "running") {
                    part.state.metadata = { output }
                    yield* sessions.updatePart(part)
                  }
                }),
              )
              exitCode = yield* handle.exitCode
            }).pipe(Effect.scoped, Effect.orDie),
          ).pipe(Effect.exit)

          if (Exit.isFailure(exit) && Cause.hasInterrupts(exit.cause) && !Cause.hasDies(exit.cause)) {
            aborted = true
          }
          yield* finish

          if (Exit.isFailure(exit) && !aborted && !Cause.hasInterruptsOnly(exit.cause)) {
            return yield* Effect.failCause(exit.cause)
          }

          return { info: msg, parts: [part] }
        }),
      )
    })

    const getModel = Effect.fn("SessionPrompt.getModel")(function* (
      providerID: ProviderV2.ID,
      modelID: ModelV2.ID,
      sessionID: SessionID,
    ) {
      const exit = yield* provider.getModel(providerID, modelID).pipe(Effect.exit)
      if (Exit.isSuccess(exit)) return exit.value
      const err = Cause.squash(exit.cause)
      if (Provider.ModelNotFoundError.isInstance(err)) {
        const hint = err.suggestions?.length ? ` Did you mean: ${err.suggestions.join(", ")}?` : ""
        yield* events.publish(Session.Event.Error, {
          sessionID,
          error: new NamedError.Unknown({
            message: `Model not found: ${err.providerID}/${err.modelID}.${hint}`,
          }).toObject(),
        })
      }
      return yield* Effect.die(err)
    })

    const currentModel = Effect.fnUntraced(function* (sessionID: SessionID) {
      const current = yield* db
        .select({ model: SessionTable.model })
        .from(SessionTable)
        .where(eq(SessionTable.id, sessionID))
        .get()
        .pipe(Effect.orDie)
      if (current?.model) {
        return {
          providerID: ProviderV2.ID.make(current.model.providerID),
          modelID: ModelV2.ID.make(current.model.id),
          ...(current.model.variant && current.model.variant !== "default" ? { variant: current.model.variant } : {}),
        }
      }
      const match = yield* sessions
        .findMessage(sessionID, (m) => m.info.role === "user" && !!m.info.model)
        .pipe(Effect.orDie)
      if (Option.isSome(match) && match.value.info.role === "user") return match.value.info.model
      return yield* provider.defaultModel().pipe(Effect.orDie)
    })

    const createUserMessage = Effect.fn("SessionPrompt.createUserMessage")(function* (input: PromptInput) {
      yield* refuseReused(input)
      const agentName = input.agent
      const ag = agentName ? yield* agents.get(agentName) : yield* agents.defaultInfo()
      if (!ag) {
        const available = (yield* agents.list()).filter((a) => !a.hidden).map((a) => a.name)
        const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
        const error = new NamedError.Unknown({ message: `Agent not found: "${agentName}".${hint}` })
        yield* events.publish(Session.Event.Error, { sessionID: input.sessionID, error: error.toObject() })
        throw error
      }

      const model = input.model ?? ag.model ?? (yield* currentModel(input.sessionID))
      const same = ag.model && model.providerID === ag.model.providerID && model.modelID === ag.model.modelID
      const full =
        !input.variant && ag.variant && same
          ? yield* provider
              .getModel(model.providerID, model.modelID)
              .pipe(Effect.catchIf(Provider.ModelNotFoundError.isInstance, () => Effect.succeed(undefined)))
          : undefined
      const variant = input.variant ?? (ag.variant && full?.variants?.[ag.variant] ? ag.variant : undefined)

      const info: SessionV1.User = {
        id: input.messageID ?? MessageID.ascending(),
        role: "user",
        sessionID: input.sessionID,
        time: { created: Date.now() },
        tools: input.tools,
        agent: ag.name,
        model: {
          providerID: model.providerID,
          modelID: model.modelID,
          variant,
        },
        system: input.system,
        format: input.format,
      }

      const current = yield* sessions.get(input.sessionID).pipe(Effect.orDie)
      if (
        current.agent !== info.agent ||
        current.model?.providerID !== info.model.providerID ||
        current.model?.id !== info.model.modelID ||
        (current.model?.variant === "default" ? undefined : current.model?.variant) !== info.model.variant
      ) {
        yield* sessions.setAgentModel({
          sessionID: input.sessionID,
          agent: info.agent,
          model: {
            id: info.model.modelID,
            providerID: info.model.providerID,
            variant: info.model.variant ?? "default",
          },
          time: info.time.created,
        })
      }

      yield* Effect.addFinalizer(() => instruction.clear(info.id))

      type Draft<T> = T extends SessionV1.Part ? Omit<T, "id"> & { id?: string } : never
      const assign = (part: Draft<SessionV1.Part>): SessionV1.Part => ({
        ...part,
        id: part.id ? PartID.make(part.id) : PartID.ascending(),
      })

      const resolvePart: (part: PromptInput["parts"][number]) => Effect.Effect<Draft<SessionV1.Part>[]> = Effect.fn(
        "SessionPrompt.resolveUserPart",
      )(function* (part) {
        if (part.type === "file") {
          if (part.source?.type === "resource") {
            const { clientName, uri } = part.source
            yield* Effect.logInfo("mcp resource", { clientName, uri, mime: part.mime })
            const pieces: Draft<SessionV1.Part>[] = [
              {
                messageID: info.id,
                sessionID: input.sessionID,
                type: "text",
                synthetic: true,
                text: `Reading MCP resource: ${part.filename} (${uri})`,
              },
            ]
            const exit = yield* mcp.readResource(clientName, uri).pipe(Effect.exit)
            if (Exit.isSuccess(exit)) {
              const content = exit.value
              if (!content) throw new Error(`Resource not found: ${clientName}/${uri}`)
              const items = Array.isArray(content.contents) ? content.contents : [content.contents]
              for (const c of items) {
                if (!c || typeof c !== "object") continue
                if ("text" in c && typeof c.text === "string" && c.text) {
                  pieces.push({
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: c.text,
                  })
                } else if ("blob" in c && typeof c.blob === "string" && c.blob) {
                  const mime = "mimeType" in c && typeof c.mimeType === "string" ? c.mimeType : part.mime
                  const filename = "uri" in c && typeof c.uri === "string" ? c.uri : part.filename
                  const size = mcpResourceBase64Size(c.blob)
                  if (!SUPPORTED_MCP_RESOURCE_ATTACHMENT_MIMES.has(mime)) {
                    pieces.push({
                      messageID: info.id,
                      sessionID: input.sessionID,
                      type: "text",
                      synthetic: true,
                      text: `[Binary MCP resource omitted: ${filename ?? uri} (${mime}, ${formatMcpResourceBytes(size)}) is not a supported attachment type]`,
                    })
                    continue
                  }
                  if (size > MAX_MCP_RESOURCE_BLOB_BYTES) {
                    pieces.push({
                      messageID: info.id,
                      sessionID: input.sessionID,
                      type: "text",
                      synthetic: true,
                      text: `[Binary MCP resource omitted: ${filename ?? uri} (${mime}, ${formatMcpResourceBytes(size)}) exceeds ${formatMcpResourceBytes(MAX_MCP_RESOURCE_BLOB_BYTES)}]`,
                    })
                    continue
                  }
                  pieces.push({
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `[Binary MCP resource attached: ${filename ?? uri} (${mime})]`,
                  })
                  pieces.push({
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "file",
                    mime,
                    filename,
                    url: `data:${mime};base64,${c.blob}`,
                  })
                }
              }
            } else {
              const error = Cause.squash(exit.cause)
              yield* Effect.logError("failed to read MCP resource", { error, clientName, uri })
              const message = error instanceof Error ? error.message : String(error)
              pieces.push({
                messageID: info.id,
                sessionID: input.sessionID,
                type: "text",
                synthetic: true,
                text: `Failed to read MCP resource ${part.filename}: ${message}`,
              })
            }
            return pieces
          }
          const url = new URL(part.url)
          switch (url.protocol) {
            case "data:":
              if (part.mime === "text/plain") {
                return [
                  {
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `Called the Read tool with the following input: ${JSON.stringify({ filePath: part.filename })}`,
                  },
                  {
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: decodeDataUrl(part.url),
                  },
                  { ...part, messageID: info.id, sessionID: input.sessionID },
                ]
              }
              break
            case "file:": {
              yield* Effect.logInfo("file", { mime: part.mime })
              const filepath = fileURLToPath(part.url)
              const mime = (yield* fsys.isDir(filepath)) ? "application/x-directory" : part.mime

              const { read } = yield* registry.named()
              const execRead = (args: Parameters<typeof read.execute>[0], extra?: Tool.Context["extra"]) => {
                const controller = new AbortController()
                return read
                  .execute(args, {
                    sessionID: input.sessionID,
                    abort: controller.signal,
                    agent: input.agent!,
                    messageID: info.id,
                    extra: { bypassCwdCheck: true, ...extra },
                    messages: [],
                    metadata: () => Effect.void,
                    ask: () => Effect.void,
                  })
                  .pipe(Effect.onInterrupt(() => Effect.sync(() => controller.abort())))
              }

              if (mime === "text/plain") {
                let offset: number | undefined
                let limit: number | undefined
                const range = { start: url.searchParams.get("start"), end: url.searchParams.get("end") }
                if (range.start != null) {
                  const filePathURI = part.url.split("?")[0]
                  let start = parseInt(range.start)
                  let end = range.end ? parseInt(range.end) : undefined
                  if (start === end) {
                    const symbols = yield* lsp.documentSymbol(filePathURI).pipe(Effect.catch(() => Effect.succeed([])))
                    for (const symbol of symbols) {
                      let r: LSP.Range | undefined
                      if ("range" in symbol) r = symbol.range
                      else if ("location" in symbol) r = symbol.location.range
                      if (r?.start?.line && r?.start?.line === start) {
                        start = r.start.line
                        end = r?.end?.line ?? start
                        break
                      }
                    }
                  }
                  offset = Math.max(start, 1)
                  if (end) limit = end - (offset - 1)
                }
                const args = { filePath: filepath, offset, limit }
                const pieces: Draft<SessionV1.Part>[] = [
                  {
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `Called the Read tool with the following input: ${JSON.stringify(args)}`,
                  },
                ]
                const exit = yield* provider.getModel(info.model.providerID, info.model.modelID).pipe(
                  Effect.flatMap((mdl) => execRead(args, { model: mdl })),
                  Effect.exit,
                )
                if (Exit.isSuccess(exit)) {
                  const result = exit.value
                  pieces.push({
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: result.output,
                  })
                  if (result.attachments?.length) {
                    pieces.push(
                      ...result.attachments.map((a) => ({
                        ...a,
                        synthetic: true,
                        filename: a.filename ?? part.filename,
                        messageID: info.id,
                        sessionID: input.sessionID,
                      })),
                    )
                  } else {
                    pieces.push({ ...part, mime, messageID: info.id, sessionID: input.sessionID })
                  }
                } else {
                  const error = Cause.squash(exit.cause)
                  yield* Effect.logError("failed to read file", { error, filepath })
                  const message = error instanceof Error ? error.message : String(error)
                  yield* events.publish(Session.Event.Error, {
                    sessionID: input.sessionID,
                    error: new NamedError.Unknown({ message }).toObject(),
                  })
                  pieces.push({
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `Read tool failed to read ${filepath} with the following error: ${message}`,
                  })
                }
                return pieces
              }

              if (mime === "application/x-directory") {
                const args = { filePath: filepath }
                const exit = yield* execRead(args).pipe(Effect.exit)
                if (Exit.isFailure(exit)) {
                  const error = Cause.squash(exit.cause)
                  yield* Effect.logError("failed to read directory", { error, filepath })
                  const message = error instanceof Error ? error.message : String(error)
                  yield* events.publish(Session.Event.Error, {
                    sessionID: input.sessionID,
                    error: new NamedError.Unknown({ message }).toObject(),
                  })
                  return [
                    {
                      messageID: info.id,
                      sessionID: input.sessionID,
                      type: "text",
                      synthetic: true,
                      text: `Read tool failed to read ${filepath} with the following error: ${message}`,
                    },
                  ]
                }
                return [
                  {
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: `Called the Read tool with the following input: ${JSON.stringify(args)}`,
                  },
                  {
                    messageID: info.id,
                    sessionID: input.sessionID,
                    type: "text",
                    synthetic: true,
                    text: exit.value.output,
                  },
                  { ...part, mime, messageID: info.id, sessionID: input.sessionID },
                ]
              }

              return [
                {
                  messageID: info.id,
                  sessionID: input.sessionID,
                  type: "text",
                  synthetic: true,
                  text: `Called the Read tool with the following input: {"filePath":"${filepath}"}`,
                },
                {
                  id: part.id,
                  messageID: info.id,
                  sessionID: input.sessionID,
                  type: "file",
                  url:
                    `data:${mime};base64,` +
                    Buffer.from(yield* fsys.readFile(filepath).pipe(Effect.catch(Effect.die))).toString("base64"),
                  mime,
                  filename: part.filename!,
                  source: part.source,
                },
              ]
            }
          }
        }

        if (part.type === "agent") {
          const perm = Permission.evaluate("task", part.name, ag.permission)
          const hint = perm.action === "deny" ? " . Invoked by user; guaranteed to exist." : ""
          return [
            { ...part, messageID: info.id, sessionID: input.sessionID },
            {
              messageID: info.id,
              sessionID: input.sessionID,
              type: "text",
              synthetic: true,
              text:
                " Use the above message and context to generate a prompt and call the task tool with subagent: " +
                part.name +
                hint,
            },
          ]
        }

        return [{ ...part, messageID: info.id, sessionID: input.sessionID }]
      })

      const resolvedParts = yield* Effect.forEach(input.parts, resolvePart, { concurrency: "unbounded" }).pipe(
        Effect.map((x) => x.flat().map(assign)),
      )

      yield* plugin.trigger(
        "chat.message",
        {
          sessionID: input.sessionID,
          agent: input.agent,
          model: input.model,
          messageID: input.messageID,
          variant: input.variant,
        },
        { message: info, parts: resolvedParts },
      )

      const parts = yield* Effect.forEach(resolvedParts, (part) =>
        part.type === "file" && part.mime.startsWith("image/")
          ? image.normalize(part).pipe(
              Effect.catchIf(
                (error) => error instanceof Image.ResizerUnavailableError,
                () => Effect.succeed(part),
              ),
            )
          : Effect.succeed(part),
      )

      const parsed = decodeMessageInfo(info, { errors: "all", propertyOrder: "original" })
      if (Exit.isFailure(parsed)) {
        yield* Effect.logError("invalid user message before save", {
          sessionID: input.sessionID,
          messageID: info.id,
          agent: info.agent,
          model: info.model,
          cause: Cause.pretty(parsed.cause),
        })
      }
      for (const [index, part] of parts.entries()) {
        const p = decodeMessagePart(part, { errors: "all", propertyOrder: "original" })
        if (Exit.isSuccess(p)) continue
        yield* Effect.logError("invalid user part before save", {
          sessionID: input.sessionID,
          messageID: info.id,
          partID: part.id,
          partType: part.type,
          index,
          cause: Cause.pretty(p.cause),
          part,
        })
      }

      yield* sessions.updateMessage(info)
      for (const part of parts) yield* sessions.updatePart(part)

      return { info, parts }
    }, Effect.scoped)

    const prompt: (input: PromptInput) => Effect.Effect<SessionV1.WithParts, Image.Error> = Effect.fn(
      "SessionPrompt.prompt",
    )(function* (input: PromptInput) {
      const session = yield* sessions.get(input.sessionID).pipe(Effect.orDie)
      yield* revert.cleanup(session)
      const message = yield* createUserMessage(input)
      yield* sessions.touch(input.sessionID)

      const permissions: PermissionV1.Rule[] = []
      for (const [t, enabled] of Object.entries(input.tools ?? {})) {
        permissions.push({ permission: t, action: enabled ? "allow" : "deny", pattern: "*" })
      }
      if (permissions.length > 0) {
        session.permission = permissions
        yield* sessions.setPermission({ sessionID: session.id, permission: permissions })
      }

      if (input.noReply === true) return message
      return yield* loop({ sessionID: input.sessionID })
    })

    const lastAssistant = Effect.fnUntraced(function* (sessionID: SessionID) {
      const match = yield* sessions.findMessage(sessionID, (m) => m.info.role !== "user").pipe(Effect.orDie)
      if (Option.isSome(match)) return match.value
      const msgs = yield* sessions.messages({ sessionID, limit: 1 }).pipe(Effect.orDie)
      if (msgs.length > 0) return msgs[0]
      throw new Error("Impossible")
    })

    const leased = <A>(sessionID: SessionID, work: Effect.Effect<A>) =>
      Effect.gen(function* () {
        const ctx = yield* InstanceState.context
        const session = yield* sessions.get(sessionID).pipe(Effect.orDie)
        RunLease.begin({ sessionID, directory: ctx.directory, parentID: session.parentID })
        return yield* work
      }).pipe(Effect.ensuring(Effect.sync(() => RunLease.end(sessionID))))

    // MC-1 (1.3.3 row 11): looked at once per finished step that made no error, before the loop exit can end the turn.
    //   "work"   the step has a tool part: not a final answer, nothing to do
    //   "exit"   an ordinary answer (or an empty step of a session without a running mission row): exits as before
    //   "again"  one correction or continue message was inserted: the loop goes on with it as the newest user message
    //   "ended"  the turn was ended through `endWithoutWork` (the reason is in `finish`); the loop exit then ends it
    // The detector's `args` are only reported, never passed to a tool: the model has to repeat the call itself.
    const guardExit = Effect.fnUntraced(function* (input: {
      sessionID: SessionID
      handle: SessionProcessor.Handle
      tools: Record<string, AITool>
      agent: Agent.Info
      session: Session.Info
      user: SessionV1.User
      corrections: number
    }) {
      const { sessionID, handle, corrections } = input
      const parts = yield* MessageV2.parts(handle.message.id).pipe(Effect.provideService(Database.Service, database))
      if (parts.some((part) => part.type === "tool")) return "work" as const
      const text = parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n")
      const fields = { "session.id": sessionID, messageID: handle.message.id, corrections }

      const nudge = Effect.fnUntraced(function* (mark: string, body: string) {
        const now = Date.now()
        // Same agent, model, format, system and tool switches as the message it continues: it is the same turn.
        const msg = yield* sessions.updateMessage({
          id: MessageID.ascending(),
          role: "user",
          sessionID,
          time: { created: now },
          agent: input.user.agent,
          model: input.user.model,
          ...(input.user.format ? { format: input.user.format } : {}),
          ...(input.user.system !== undefined ? { system: input.user.system } : {}),
          ...(input.user.tools ? { tools: input.user.tools } : {}),
        } satisfies SessionV1.User)
        yield* sessions.updatePart({
          id: PartID.ascending(),
          messageID: msg.id,
          sessionID,
          type: "text",
          // Internal mark, as `compaction_continue` (compaction.ts): not a stable plugin contract.
          metadata: { [mark]: true },
          synthetic: true,
          text: body,
          time: { start: now, end: now },
        })
      })

      if (text.trim() === "") {
        const binding = MissionBinding.get(sessionID)
        if (!binding || binding.runningRows.length === 0) return "exit" as const
        const seen = { ...fields, kind: "empty-step", mission: binding.missionID, rows: binding.runningRows.join(",") }
        if (corrections >= MAX_TURN_CORRECTIONS) {
          yield* Effect.logWarning(LOOP_GUARD_LOG, { ...seen, action: "end" })
          yield* handle.endWithoutWork({ reason: "empty-step", corrections })
          return "ended" as const
        }
        yield* nudge(EMPTY_STEP_CONTINUE_MARK, emptyStepContinue(binding.missionID, binding.runningRows))
        yield* Effect.logWarning(LOOP_GUARD_LOG, { ...seen, action: "continue" })
        return "again" as const
      }

      // Every form the detector knows has a brace or an angle bracket; most answers stop here.
      if (!text.includes("{") && !text.includes("<")) return "exit" as const

      // The set the model was offered: `LLMRequestPrep.resolveTools` (llm/request.ts) drops the same keys.
      const disabled = Permission.disabled(
        Object.keys(input.tools),
        Permission.merge(input.agent.permission, input.session.permission ?? []),
      )
      const active: TextCallTool[] = []
      for (const [name, item] of Object.entries(input.tools)) {
        if (input.user.tools?.[name] === false || disabled.has(name)) continue
        // A schema that cannot be read leaves the tool known by name; the detector then only asks for an object.
        const schema = yield* Effect.tryPromise(() => Promise.resolve(asSchema(item.inputSchema).jsonSchema)).pipe(
          Effect.catch(() => Effect.succeed(undefined)),
        )
        active.push({ name, schema })
      }
      const servers = Object.entries((yield* config.get()).mcp ?? {}).flatMap(([key, entry]) =>
        entry?.enabled === false ? [] : [key],
      )
      const found = detectTextCall({ text, tools: active, hasToolCalls: false, servers })
      if (found.kind === "none") return "exit" as const
      const seen = {
        ...fields,
        kind: found.kind,
        form: found.form,
        ...(found.tool ? { tool: found.tool } : {}),
        ...(found.registered !== undefined ? { registered: found.registered } : {}),
        ...(found.server ? { server: found.server } : {}),
        ...(found.kind === "damaged" ? { cause: found.cause } : {}),
      }
      // Damaged markup that names no tool: nothing to tell the model to repeat. Logged, and the turn ends as before.
      if (!found.tool) {
        yield* Effect.logWarning(LOOP_GUARD_LOG, { ...seen, action: "none" })
        return "exit" as const
      }
      if (found.registered === true) {
        if (corrections >= MAX_TURN_CORRECTIONS) {
          yield* Effect.logWarning(LOOP_GUARD_LOG, { ...seen, action: "end" })
          yield* handle.endWithoutWork({ reason: "text-tool-call", corrections })
          return "ended" as const
        }
        yield* nudge(TEXT_CALL_CORRECTION_MARK, textCallCorrection(found.tool))
        yield* Effect.logWarning(LOOP_GUARD_LOG, { ...seen, action: "correction" })
        return "again" as const
      }
      // The model cannot call this tool, so a correction cannot succeed: none is sent. When no tool of the tool's
      // server is in the active set the reason names the server; otherwise it is a text call like any other.
      const prefix = found.server ? `${McpCatalog.sanitize(found.server)}_` : undefined
      const lost = prefix !== undefined && !active.some((item) => item.name.startsWith(prefix))
      yield* Effect.logWarning(LOOP_GUARD_LOG, { ...seen, action: "end" })
      yield* handle.endWithoutWork(
        lost && found.server
          ? { reason: "tools-unavailable", server: found.server, corrections }
          : { reason: "text-tool-call", corrections },
      )
      return "ended" as const
    })

    const runLoop: (sessionID: SessionID) => Effect.Effect<SessionV1.WithParts> = Effect.fn("SessionPrompt.run")(
      function* (sessionID: SessionID) {
        const ctx = yield* InstanceState.context
        let structured: unknown
        // MC-1: corrections and continues sent in a row in this turn (MAX_TURN_CORRECTIONS).
        let corrections = 0
        let step = 0
        let coldChecked = false
        let compactedForPriceAt: number | undefined
        let priceTargetOff = false
        let frozenSystem: { key: string; parts: string[] } | undefined
        const session = yield* sessions.get(sessionID).pipe(Effect.orDie)

        while (true) {
          RunLease.touch(sessionID)
          yield* status.set(sessionID, { type: "busy" })
          yield* Effect.logInfo("loop", { "session.id": sessionID, step })

          let msgs = yield* MessageV2.filterCompactedEffect(sessionID).pipe(
            Effect.provideService(Database.Service, database),
          )

          const { user: lastUser, assistant: lastAssistant, finished: lastFinished, tasks } = MessageV2.latest(msgs)

          if (!lastUser) throw new Error("No user message found in stream. This should never happen.")

          const lastAssistantMsg = msgs.findLast(
            (msg) => msg.info.role === "assistant" && msg.info.id === lastAssistant?.id,
          )
          // Some providers return "stop" even when the assistant message contains
          // tool calls. Keep the loop running so tool results can be sent back to
          // the model, but ignore cleanup-marked interrupted orphans.
          const hasToolCalls =
            lastAssistantMsg?.parts.some(
              (part) => part.type === "tool" && !part.metadata?.providerExecuted && !isOrphanedInterruptedTool(part),
            ) ?? false

          if (
            lastAssistant?.finish &&
            !["tool-calls", "unknown"].includes(lastAssistant.finish) &&
            !hasToolCalls &&
            lastAssistant.parentID === lastUser.id
          ) {
            const orphan = lastAssistantMsg?.parts.find(
              (part): part is SessionV1.ToolPart => part.type === "tool" && isOrphanedInterruptedTool(part),
            )
            if (orphan) {
              yield* Effect.logWarning("loop exit with orphaned interrupted tool", {
                "session.id": sessionID,
                messageID: lastAssistant.id,
                tool: orphan.tool,
                callID: orphan.callID,
              })
            }
            yield* Effect.logInfo("exiting loop", { "session.id": sessionID })
            break
          }

          if (!coldChecked) {
            coldChecked = true
            if (
              lastFinished?.time.completed &&
              Date.now() - lastFinished.time.completed >= SessionCompaction.cacheColdAfter()
            ) {
              yield* compaction.prune({ sessionID }).pipe(Effect.ignore)
              continue
            }
          }

          const model = yield* getModel(lastUser.model.providerID, lastUser.model.modelID, sessionID)
          const stoppedAt = yield* SessionSpend.check({
            session,
            sessions,
            permission,
            model,
            limit: (yield* config.get()).spend_limit,
          })
          if (stoppedAt !== undefined) {
            const now = Date.now()
            const stopped = yield* sessions.updateMessage({
              id: MessageID.ascending(),
              sessionID,
              parentID: lastUser.id,
              role: "assistant",
              mode: lastUser.agent,
              agent: lastUser.agent,
              variant: lastUser.model.variant,
              path: { cwd: ctx.directory, root: ctx.worktree },
              cost: 0,
              tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
              modelID: lastUser.model.modelID,
              providerID: lastUser.model.providerID,
              finish: "stop",
              time: { created: now, completed: now },
            } satisfies SessionV1.Assistant)
            yield* sessions.updatePart({
              id: PartID.ascending(),
              messageID: stopped.id,
              sessionID,
              type: "text",
              text: SessionSpend.stopMessage(stoppedAt),
              time: { start: now, end: now },
            })
            break
          }

          step++
          if (step === 1)
            yield* title({
              session,
              modelID: lastUser.model.modelID,
              providerID: lastUser.model.providerID,
              history: msgs,
            }).pipe(Effect.ignore, Effect.forkIn(scope))

          const task = tasks.pop()

          if (task?.type === "subtask") {
            yield* handleSubtask({ task, model, lastUser, sessionID, session, msgs })
            continue
          }

          if (task?.type === "compaction") {
            const result = yield* compaction.process({
              messages: msgs,
              parentID: lastUser.id,
              sessionID,
              auto: task.auto,
              overflow: task.overflow,
            })
            if (result === "stop") break
            continue
          }

          if (lastFinished && lastFinished.summary !== true) {
            const full = yield* compaction.isOverflow({ tokens: lastFinished.tokens, model })
            const costly = !priceTargetOff && (yield* compaction.isOverPriceTarget({ tokens: lastFinished.tokens, model }))
            // Still over right after compacting means instructions alone are this large. Compacting again would only
            // add cost on every step, so leave it to the model's real limit for the rest of the run.
            if (costly && compactedForPriceAt !== undefined && step - compactedForPriceAt <= 3) priceTargetOff = true
            if (full || (costly && !priceTargetOff)) {
              if (!full) compactedForPriceAt = step
              yield* compaction.create({ sessionID, agent: lastUser.agent, model: lastUser.model, auto: true })
              continue
            }
          }

          const agent = yield* agents.get(lastUser.agent)
          if (!agent) {
            const available = (yield* agents.list()).filter((a) => !a.hidden).map((a) => a.name)
            const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
            const error = new NamedError.Unknown({ message: `Agent not found: "${lastUser.agent}".${hint}` })
            yield* events.publish(Session.Event.Error, { sessionID, error: error.toObject() })
            throw error
          }
          const maxSteps = agent.steps ?? Infinity
          const isLastStep = step >= maxSteps
          // SB-2 + MC-6 (rows 112, 105): once per person message, the facts that change during a session (date, the
          // routing line and installed tools that need a connected server, MCP instructions) and the context fact
          // line go into one synthetic part saved on that message, after the cached prefix. Later steps and turns
          // repeat it byte for byte; a fact is written again only when it changed. Office sessions keep their own
          // one-line prefix (SD-1) and get no block.
          const newestUser = msgs.findLast((item) => item.info.id === lastUser.id)
          if (newestUser && !OfficeProfile.isOfficeSession(session) && !TurnFacts.has(newestUser)) {
            const [routing, tools, mcpText, openRequests, revAsk, backfill] = yield* Effect.all(
              [
                routingNow(agent),
                sys.installed(),
                sys.mcp(agent, session.permission),
                // Row 109 (SB2 2.5, B8): root sessions only, one Studio list call over the root and its children
                // (STUDIO_FACTS_TIMEOUT_MS); a failure or timeout gives no line. Ids only, no agent-written text.
                session.parentID
                  ? Effect.succeed(undefined)
                  : Effect.gen(function* () {
                      const children = yield* sessions.children(session.id)
                      return yield* MissionFacts.openDecisionsFact({
                        rootID: session.id,
                        childIDs: children.map((child) => child.id),
                        call: (name, args) =>
                          MissionFacts.studioCall(name, args).pipe(
                            Effect.provideService(MCP.Service, mcp),
                            Effect.provideService(Config.Service, config),
                          ),
                      })
                    }),
                // Row 110 (SB2 4.1, B10): the person's newest message asks for Rev B/C -> the host files ONE
                // issue-letter request through request.docRevIssue (DS builds it; a repeat reuses it; the person still
                // answers it on the card). Root sessions only, the person's own non-synthetic text only.
                session.parentID
                  ? Effect.succeed(undefined)
                  : Effect.gen(function* () {
                      const text = MissionFacts.personTextOf(newestUser)
                      if (!text || !MissionFacts.revAskOf(text)) return undefined
                      const children = yield* sessions.children(session.id)
                      return yield* MissionFacts.revAskFact({
                        text,
                        rootID: session.id,
                        childIDs: children.map((child) => child.id),
                        boundMission: MissionBinding.get(session.id)?.missionID,
                        call: (name, args, meta, timeoutMs) =>
                          MissionFacts.studioCall(name, args, meta, timeoutMs).pipe(
                            Effect.provideService(MCP.Service, mcp),
                            Effect.provideService(Config.Service, config),
                          ),
                      })
                    }),
                // 1.3.8 row 82 (H138-09, U23): the session-start historical-data check, a Volatile key (written once,
                // again only on change). Root sessions only; one quick status call (BACKFILL_FACT_TIMEOUT_MS).
                session.parentID
                  ? Effect.succeed(undefined)
                  : MissionFacts.backfillFact({
                      sessionID: session.id,
                      seen: TurnFacts.seen(msgs).backfill,
                      call: (name, args, meta, timeoutMs) =>
                        MissionFacts.studioCall(name, args, meta, timeoutMs).pipe(
                          Effect.provideService(MCP.Service, mcp),
                          Effect.provideService(Config.Service, config),
                        ),
                    }),
              ],
              { concurrency: "unbounded" },
            )
            // Per-message lines after the context line: open requests (row 109), then the rev-ask outcome (row 110).
            const decisions = [openRequests, revAsk].filter((line): line is string => !!line).join("\n")
            const facts = TurnFacts.render({
              seen: TurnFacts.seen(msgs),
              // Row 35 (C1a): the session directory, the same value memory uses below.
              now: { date: new Date().toDateString(), folder: session.directory, routing, tools, mcp: mcpText, backfill },
              line: TurnFacts.contextLine(
                TurnFacts.context({
                  cfg: yield* config.get(),
                  model,
                  // The same step the overflow check above reads; a summary step is skipped there and here.
                  tokens: lastFinished && lastFinished.summary !== true ? lastFinished.tokens : undefined,
                  outputTokenMax: flags.outputTokenMax,
                  priceTargetOff,
                }),
              ),
              extra: decisions ? [decisions] : undefined,
            })
            const part = yield* sessions.updatePart({
              id: PartID.ascending(),
              messageID: lastUser.id,
              sessionID,
              type: "text",
              text: facts.text,
              synthetic: true,
              metadata: { [TurnFacts.METADATA_KEY]: facts.emitted },
            })
            // A new message object, so the title fiber forked on step 1 keeps the history it was given.
            msgs = msgs.map((item) => (item === newestUser ? { ...item, parts: [...item.parts, part] } : item))
          }
          // SD-1 (M6-01b): no plan-mode or build-switch reminders for an Office add-in session; they can carry the
          // plan file path, which holds the user's home folder.
          msgs = OfficeProfile.isOfficeSession(session)
            ? msgs
            : yield* SessionReminders.apply({ messages: msgs, agent, session }).pipe(
                Effect.provideService(RuntimeFlags.Service, flags),
                Effect.provideService(FSUtil.Service, fsys),
                Effect.provideService(Session.Service, sessions),
              )
          noteRepeatedCalls(msgs)

          const msg: SessionV1.Assistant = {
            id: MessageID.ascending(),
            parentID: lastUser.id,
            role: "assistant",
            mode: agent.name,
            agent: agent.name,
            variant: lastUser.model.variant,
            path: { cwd: ctx.directory, root: ctx.worktree },
            cost: 0,
            tokens: { input: 0, output: 0, reasoning: 0, cache: { read: 0, write: 0 } },
            modelID: model.id,
            providerID: model.providerID,
            time: { created: Date.now() },
            sessionID,
          }
          yield* sessions.updateMessage(msg)

          const finalizeInterruptedAssistant = Effect.gen(function* () {
            if (msg.time.completed) return
            msg.error ??= MessageV2.fromError(new DOMException("Aborted", "AbortError"), {
              providerID: msg.providerID,
              aborted: true,
            })
            msg.time.completed = Date.now()
            yield* sessions.updateMessage(msg)
          })

          const handle = yield* processor
            .create({
              assistantMessage: msg,
              sessionID,
              model,
            })
            .pipe(Effect.onInterrupt(() => finalizeInterruptedAssistant))

          const outcome: "break" | "continue" = yield* Effect.gen(function* () {
            const lastUserMsg = msgs.findLast((m) => m.info.role === "user")
            // An @-mention approves starting that agent only, not every task call of the turn (S163-03).
            const bypassAgentCheck = (lastUserMsg?.parts ?? []).flatMap((p) => (p.type === "agent" ? [p.name] : []))
            const promptOps = yield* ops()

            const resolved = yield* SessionTools.resolve({
              agent,
              session,
              model,
              processor: handle,
              bypassAgentCheck,
              messages: msgs,
              promptOps,
              canUndo: (yield* InstanceState.context).project.vcs === "git" && (yield* config.get()).snapshot !== false,
              library: yield* SessionTools.library({ agent, config }),
            }).pipe(
              Effect.provideService(Plugin.Service, plugin),
              Effect.provideService(Permission.Service, permission),
              Effect.provideService(ToolRegistry.Service, registry),
              Effect.provideService(MCP.Service, mcp),
              Effect.provideService(Truncate.Service, truncate),
              Effect.provideService(RuntimeFlags.Service, flags),
              // SK-g: the mission-type suggestion line on `studio_mission_create` (N8-048) reads the agent's skills.
              Effect.provideService(Skill.Service, skill),
              // 1.3.8 row 130b (SEC L-3): the chat-quote proof reads the stored `time_created` column; without the
              // database it gives no proof (tools.ts chatQuoteMeta), so it is provided here, not left to the caller.
              Effect.provideService(Database.Service, database),
              // MC-2 (rows 7, 11): a server that had tools has none now. `mcp.tools()` raises it as a defect; it comes
              // back as a value here so the step ends with the named reason. Every other cause is re-raised unchanged.
              Effect.catchCause((cause) => {
                const lost = MCP.toolsUnavailable(cause)
                return lost ? Effect.succeed(lost) : Effect.failCause(cause)
              }),
            )
            if (resolved instanceof MCP.ToolsUnavailableError) {
              // No model request is made without the tools. `finish` becomes `tools-unavailable:<server>`, `error`
              // stays unset, and the loop exit ends the turn on the next pass (it writes the "exiting loop" line).
              yield* handle.endWithoutWork({ reason: "tools-unavailable", server: resolved.server, corrections })
              corrections = 0
              return "continue" as const
            }
            const tools = resolved

            if (lastUser.format?.type === "json_schema") {
              tools["StructuredOutput"] = createStructuredOutputTool({
                schema: lastUser.format.schema,
                onSuccess(output) {
                  structured = output
                },
              })
            }

            if (step === 1)
              yield* summary.summarize({ sessionID, messageID: lastUser.id }).pipe(Effect.ignore, Effect.forkIn(scope))

            yield* plugin.trigger("experimental.chat.messages.transform", {}, { messages: msgs })

            const modelMsgs = yield* MessageV2.toModelMessagesEffect(msgs, model)
            // The system prompt comes before the whole conversation in a prompt cache, so one changed byte makes every
            // token re-bill at the write rate and discards signed thinking. It stays as it was for the rest of this
            // turn: a note remembered or an AGENTS.md edited mid-run takes effect at the person's next message.
            const systemKey = `${lastUser.id}:${agent.name}:${model.providerID}/${model.id}`
            if (frozenSystem?.key !== systemKey) {
              // The session's first message, fixed for the session (prompt cache, P-05): memory ranks on its text and
              // `<suggested_skills>` matches its text and file parts (SK-g, R20-C08).
              const firstParts = msgs.find((msg) => msg.info.role === "user")?.parts ?? []
              // SD-1: an Office add-in session gets a date line plus OFFICE_INSTRUCTIONS (1.3.5 row 44) and none of the
              // producers below run (no files read, no remote instruction URLs fetched).
              // SB-2 (row 112): MCP instructions are in the turn facts block now; the Office prefix never had them.
              const [skills, env, instructions, remembered, , delegation] =
                OfficeProfile.isOfficeSession(session)
                  ? OfficeProfile.prefix()
                  : yield* Effect.all([
                      sys.skills(agent, SystemPrompt.skillFocus(firstParts)),
                      sys.environment(model),
                      instruction.system().pipe(Effect.orDie),
                      // Ranked on the session's first message and folder, fixed for the session (prompt cache, P-05).
                      memory.prompt(model, {
                        sessionID,
                        query: firstParts
                          .flatMap((part) => (part.type === "text" && !part.synthetic ? [part.text] : []))
                          .join("\n"),
                        directory: session.directory,
                      }),
                      Effect.succeed(undefined),
                      delegationBlocks(agent),
                    ])
              frozenSystem = {
                key: systemKey,
                parts: [
                  // First, so they land right after <gsp_workflow> (request.ts): routing, then auto workflow (spec 161 D8, D12).
                  ...delegation,
                  ...env,
                  ...instructions,
                  ...(remembered ? [remembered] : []),
                  ...(skills ? [skills] : []),
                ],
              }
            }
            const system = [...frozenSystem.parts]
            const format = lastUser.format ?? { type: "text" as const }
            if (format.type === "json_schema") system.push(STRUCTURED_OUTPUT_SYSTEM_PROMPT)
            // SD-1 (M6-01b): an Office session never gets a configured agent prompt, only the built-in one.
            const stepAgent = OfficeProfile.isOfficeSession(session) ? OfficeProfile.agent(agent) : agent
            const result = yield* handle.process({
              user: lastUser,
              agent: stepAgent,
              permission: session.permission,
              sessionID,
              parentSessionID: session.parentID,
              system,
              messages: [
                ...modelMsgs,
                ...(isLastStep ? [{ role: "assistant" as const, content: MAX_STEPS_PROMPT }] : []),
              ],
              tools,
              model,
              toolChoice: format.type === "json_schema" ? "required" : undefined,
              officeProfile: OfficeProfile.isOfficeSession(session),
            })

            if (structured !== undefined) {
              handle.message.structured = structured
              handle.message.finish = handle.message.finish ?? "stop"
              yield* sessions.updateMessage(handle.message)
              return "break" as const
            }

            const finished = handle.message.finish && !["tool-calls", "unknown"].includes(handle.message.finish)
            if (finished && !handle.message.error) {
              // Surface any content-filter finish (e.g. Anthropic stop_reason:
              // refusal) as an error. These turns may have produced no visible
              // output at all — previously the session went idle silently — or
              // partial text that was cut off by the provider's filter.
              if (handle.message.finish === "content-filter") {
                handle.message.error = new SessionV1.ContentFilterError({
                  message: "The response was blocked by the provider's content filter",
                }).toObject()
                yield* sessions.updateMessage(handle.message)
                yield* events.publish(Session.Event.Error, { sessionID, error: handle.message.error })
                return "break" as const
              }
              if (format.type === "json_schema") {
                handle.message.error = new SessionV1.StructuredOutputError({
                  message: "Model did not produce structured output",
                  retries: 0,
                }).toObject()
                yield* sessions.updateMessage(handle.message)
                return "break" as const
              }
            }

            // MC-1 (row 11): the fence before the loop exit. It looks only at a step that finished without an error,
            // was not stopped or sent to compaction, and is not the agent's last allowed step (there the model was
            // told to answer in text). A structured-output turn never reaches this line with a finished step.
            if (handle.message.finish === "tool-calls") corrections = 0
            if (result === "continue" && finished && !handle.message.error && !isLastStep) {
              const verdict = yield* guardExit({
                sessionID,
                handle,
                tools,
                agent: stepAgent,
                session,
                user: lastUser,
                corrections,
              })
              corrections = verdict === "again" ? corrections + 1 : 0
            }

            if (result === "stop") return "break" as const
            if (result === "compact") {
              yield* compaction.create({
                sessionID,
                agent: lastUser.agent,
                model: lastUser.model,
                auto: true,
                overflow: !handle.message.finish,
              })
            }
            return "continue" as const
          }).pipe(
            Effect.ensuring(instruction.clear(handle.message.id)),
            Effect.onInterrupt(() => finalizeInterruptedAssistant),
          )
          if (outcome === "break") break
          continue
        }

        return yield* lastAssistant(sessionID)
      },
    )

    const loop: (input: LoopInput) => Effect.Effect<SessionV1.WithParts> = Effect.fn("SessionPrompt.loop")(function* (
      input: LoopInput,
    ) {
      return yield* state.ensureRunning(
        input.sessionID,
        lastAssistant(input.sessionID),
        leased(input.sessionID, runLoop(input.sessionID)),
      )
    })

    const resume: Interface["resume"] = Effect.fn("SessionPrompt.resume")(function* (sessionID, prepare) {
      return yield* state.ensureRunning(
        sessionID,
        lastAssistant(sessionID),
        // A parent can spend a long time in prepare waiting on its subagents, and that is still the run working.
        leased(sessionID, status.set(sessionID, { type: "busy" }).pipe(Effect.andThen(prepare), Effect.andThen(runLoop(sessionID)))),
      )
    })

    const shell: (input: ShellInput) => Effect.Effect<SessionV1.WithParts, Session.BusyError> = Effect.fn(
      "SessionPrompt.shell",
    )(function* (input: ShellInput) {
      const ready = yield* Latch.make()
      return yield* state.startShell(input.sessionID, lastAssistant(input.sessionID), shellImpl(input, ready), ready)
    })

    const command = Effect.fn("SessionPrompt.command")(function* (input: CommandInput) {
      yield* refuseReused(input)
      yield* Effect.logInfo("command", {
        "session.id": input.sessionID,
        command: input.command,
        agent: input.agent,
      })
      const cmd = yield* commands.get(input.command)
      if (!cmd) {
        const available = (yield* commands.list()).map((c) => c.name)
        const hint = available.length ? ` Available commands: ${available.join(", ")}` : ""
        const reason = yield* skill
          .require(input.command)
          .pipe(Effect.match({ onSuccess: () => undefined, onFailure: (missing) => missing.reason }))
        const error = new NamedError.Unknown({ message: reason ?? `Command not found: "${input.command}".${hint}` })
        yield* events.publish(Session.Event.Error, { sessionID: input.sessionID, error: error.toObject() })
        throw error
      }
      const agentName = cmd.agent ?? input.agent

      const raw = input.arguments.match(argsRegex) ?? []
      const args = raw.map((arg) => arg.replace(quoteTrimRegex, ""))
      const templateCommand = yield* Effect.promise(async () => cmd.template)

      const placeholders = templateCommand.match(placeholderRegex) ?? []
      let last = 0
      for (const item of placeholders) {
        const value = Number(item.slice(1))
        if (value > last) last = value
      }

      const withArgs = templateCommand.replaceAll(placeholderRegex, (_, index) => {
        const position = Number(index)
        const argIndex = position - 1
        if (argIndex >= args.length) return ""
        if (position === last) return args.slice(argIndex).join(" ")
        return args[argIndex]
      })
      const usesArgumentsPlaceholder = templateCommand.includes("$ARGUMENTS")
      let template = withArgs.replaceAll("$ARGUMENTS", input.arguments)

      if (placeholders.length === 0 && !usesArgumentsPlaceholder && input.arguments.trim()) {
        template = template + "\n\n" + input.arguments
      }

      const shellMatches = ConfigMarkdown.shell(template)
      if (shellMatches.length > 0) {
        const cfg = yield* config.get()
        const sh = Shell.preferred(cfg.shell)
        const instance = yield* InstanceState.context
        const results = yield* Effect.promise(() =>
          Promise.all(
            shellMatches.map(async ([, cmd]) => (await Process.text([cmd], { shell: sh, cwd: instance.directory, nothrow: true })).text),
          ),
        )
        let index = 0
        template = template.replace(bashRegex, () => results[index++])
      }
      template = template.trim()

      const taskModel = yield* Effect.gen(function* () {
        if (cmd.model) return Provider.parseModel(cmd.model)
        if (cmd.agent) {
          const cmdAgent = yield* agents.get(cmd.agent)
          if (cmdAgent?.model) return cmdAgent.model
        }
        if (input.model) return Provider.parseModel(input.model)
        return yield* currentModel(input.sessionID)
      })

      yield* getModel(taskModel.providerID, taskModel.modelID, input.sessionID)

      const agent = agentName ? yield* agents.get(agentName) : yield* agents.defaultInfo()
      if (!agent) {
        const available = (yield* agents.list()).filter((a) => !a.hidden).map((a) => a.name)
        const hint = available.length ? ` Available agents: ${available.join(", ")}` : ""
        const error = new NamedError.Unknown({ message: `Agent not found: "${agentName}".${hint}` })
        yield* events.publish(Session.Event.Error, { sessionID: input.sessionID, error: error.toObject() })
        throw error
      }

      const templateParts = yield* resolvePromptParts(template)
      const inputFiles = new Set(
        input.parts?.filter((part) => new URL(part.url).protocol === "file:").map((part) => fileURLToPath(part.url)),
      )
      // The template is the repo's text, not the person's: the mark lets the mission window keep only their arguments.
      const uniqueTemplateParts = templateParts
        .filter((part) => part.type !== "file" || !inputFiles.has(fileURLToPath(part.url)))
        .map((part) =>
          part.type === "text"
            ? { ...part, metadata: { ...part.metadata, command: input.command, arguments: input.arguments } }
            : part,
        )
      const isSubtask = (agent.mode === "subagent" && cmd.subtask !== false) || cmd.subtask === true
      const parts = isSubtask
        ? [
            {
              type: "subtask" as const,
              agent: agent.name,
              description: cmd.description ?? "",
              command: input.command,
              model: { providerID: taskModel.providerID, modelID: taskModel.modelID },
              prompt: templateParts.find((y) => y.type === "text")?.text ?? "",
            },
          ]
        : [...uniqueTemplateParts, ...(input.parts ?? [])]

      const userAgent = isSubtask ? (input.agent ?? (yield* agents.defaultInfo()).name) : agent.name
      const userModel = isSubtask
        ? input.model
          ? Provider.parseModel(input.model)
          : yield* currentModel(input.sessionID)
        : taskModel

      yield* plugin.trigger(
        "command.execute.before",
        { command: input.command, sessionID: input.sessionID, arguments: input.arguments },
        { parts },
      )

      const result = yield* prompt({
        sessionID: input.sessionID,
        messageID: input.messageID,
        model: userModel,
        agent: userAgent,
        parts,
        variant: input.variant,
      })
      yield* events.publish(Command.Event.Executed, {
        name: input.command,
        sessionID: input.sessionID,
        arguments: input.arguments,
        messageID: result.info.id,
      })
      return result
    })

    return Service.of({
      cancel,
      prompt,
      loop,
      resume,
      shell,
      command,
      resolvePromptParts,
    })
  }),
)

const ModelRef = Schema.Struct({
  providerID: ProviderV2.ID,
  modelID: ModelV2.ID,
})

export const PromptInput = Schema.Struct({
  sessionID: SessionID,
  messageID: Schema.optional(MessageID),
  model: Schema.optional(ModelRef),
  agent: Schema.optional(Schema.String),
  noReply: Schema.optional(Schema.Boolean),
  tools: Schema.optional(Schema.Record(Schema.String, Schema.Boolean)).annotate({
    description:
      "@deprecated tools and permissions have been merged, you can set permissions on the session itself now",
  }),
  format: Schema.optional(SessionV1.Format),
  system: Schema.optional(Schema.String),
  variant: Schema.optional(Schema.String),
  parts: Schema.Array(
    Schema.Union([
      SessionV1.TextPartInput,
      SessionV1.FilePartInput,
      SessionV1.AgentPartInput,
      SessionV1.SubtaskPartInput,
    ]).annotate({ discriminator: "type" }),
  ),
})
export type PromptInput = Schema.Schema.Type<typeof PromptInput>

/**
 * 1.3.8 row 86b (RC-1, finding F-1 "re-date door"): which caller-chosen id is already stored, or undefined. The message
 * and part stores upsert on the id alone (CORE session/projector.ts:260-271, 316-320), so a caller that names an
 * existing message id rewrites that message's stored data, `time.created` included, in any session, and an existing
 * part id rewrites that part. A message id that is already stored, a part id that is already stored, or the same part id
 * twice in one request is refused before anything is written. Ids the caller leaves out are made fresh and never hit.
 */
export const reusedId = Effect.fn("SessionPrompt.reusedId")(function* (input: {
  readonly messageID?: string
  readonly parts?: readonly object[]
}) {
  const partIDs = (input.parts ?? []).flatMap((part) =>
    "id" in part && typeof part.id === "string" && part.id !== "" ? [part.id] : [],
  )
  if (new Set(partIDs).size !== partIDs.length) return "part" as const
  const { db } = yield* Database.Service
  if (input.messageID) {
    const row = yield* db
      .select({ id: MessageTable.id })
      .from(MessageTable)
      .where(eq(MessageTable.id, MessageID.make(input.messageID)))
      .get()
      .pipe(Effect.orDie)
    if (row) return "message" as const
  }
  if (partIDs.length === 0) return undefined
  const row = yield* db
    .select({ id: PartTable.id })
    .from(PartTable)
    .where(inArray(PartTable.id, partIDs.map((id) => PartID.make(id))))
    .get()
    .pipe(Effect.orDie)
  return row ? ("part" as const) : undefined
})

export class LoopInput extends Schema.Class<LoopInput>("SessionPrompt.LoopInput")({
  sessionID: SessionID,
}) {}

export const ShellInput = Schema.Struct({
  sessionID: SessionID,
  messageID: Schema.optional(MessageID),
  agent: Schema.String,
  model: Schema.optional(ModelRef),
  command: Schema.String,
})
export type ShellInput = Schema.Schema.Type<typeof ShellInput>

export const CommandInput = Schema.Struct({
  messageID: Schema.optional(MessageID),
  sessionID: SessionID,
  agent: Schema.optional(Schema.String),
  model: Schema.optional(Schema.String),
  arguments: Schema.String,
  command: Schema.String,
  variant: Schema.optional(Schema.String),
  // Inlined (no identifier annotation) to keep the original SDK output — the
  // PromptInput call site below references FilePartInput by ref via the
  // Schema export in message-v2.ts.
  parts: Schema.optional(
    Schema.Array(
      Schema.Union([
        Schema.Struct({
          id: Schema.optional(PartID),
          type: Schema.Literal("file"),
          mime: Schema.String,
          filename: Schema.optional(Schema.String),
          url: Schema.String,
          source: Schema.optional(SessionV1.FilePartSource),
        }),
      ]).annotate({ discriminator: "type" }),
    ),
  ),
})
export type CommandInput = Schema.Schema.Type<typeof CommandInput>

/** @internal Exported for testing */
export function createStructuredOutputTool(input: {
  schema: Record<string, any>
  onSuccess: (output: unknown) => void
}): AITool {
  // Remove $schema property if present (not needed for tool input)
  const { $schema: _, ...toolSchema } = input.schema

  return tool({
    description: STRUCTURED_OUTPUT_DESCRIPTION,
    inputSchema: jsonSchema(toolSchema as JSONSchema7),
    async execute(args) {
      // AI SDK validates args against inputSchema before calling execute()
      input.onSuccess(args)
      return {
        output: "Structured output captured successfully.",
        title: "Structured Output",
        metadata: { valid: true },
      }
    },
    toModelOutput({ output }) {
      return {
        type: "text",
        value: output.output,
      }
    },
  })
}
const bashRegex = /!`([^`]+)`/g
// Match [Image N] as single token, quoted strings, or non-space sequences
const argsRegex = /(?:\[Image\s+\d+\]|"[^"]*"|'[^']*'|[^\s"']+)/gi
const placeholderRegex = /\$(\d+)/g
const quoteTrimRegex = /^["']|["']$/g

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [
    SessionStatus.node,
    Session.node,
    Agent.node,
    Provider.node,
    SessionProcessor.node,
    SessionCompaction.node,
    Plugin.node,
    Command.node,
    Skill.node,
    Config.node,
    Permission.node,
    FSUtil.node,
    MCP.node,
    LSP.node,
    ToolRegistry.node,
    Truncate.node,
    Image.node,
    CrossSpawnSpawner.node,
    Instruction.node,
    Memory.node,
    SessionRunState.node,
    SessionRevert.node,
    SessionSummary.node,
    SystemPrompt.node,
    LLM.node,
    EventV2Bridge.node,
    RuntimeFlags.node,
    Database.node,
  ],
})

export * as SessionPrompt from "./prompt"
