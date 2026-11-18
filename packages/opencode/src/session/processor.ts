import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { PermissionV1 } from "@opencode-ai/core/v1/permission"
import { Image } from "@/image/image"
import { Memory } from "@/memory/memory"
import { ToolID as ShellToolID } from "@/tool/shell/id"
import { SessionV1 } from "@opencode-ai/core/v1/session"
import { Cause, Deferred, Effect, Exit, Layer, Context, Option, Scope, Schema } from "effect"
import * as Stream from "effect/Stream"
import { Agent } from "@/agent/agent"
import { Config } from "@/config/config"
import { Permission } from "@/permission"
import { Plugin } from "@/plugin"
import { Snapshot } from "@/snapshot"
import { Session } from "./session"
import { LLM } from "./llm"
import { MessageV2 } from "./message-v2"
import { isOverflow } from "./overflow"
import { ModelWindow } from "@/provider/model-window"
import { PartID } from "./schema"
import type { SessionID } from "./schema"
import { SessionRetry } from "./retry"
import { SessionStatus } from "./status"
import { SessionSummary } from "./summary"
import type { Provider } from "@/provider/provider"
import { Question } from "@/question"
import { OfficeTool } from "@/tool/office"
import { errorMessage } from "@/util/error"
import { isRecord } from "@/util/record"
import { EventV2Bridge } from "@/event-v2-bridge"
import { Database } from "@opencode-ai/core/database/database"
import { Usage, type LLMEvent } from "@opencode-ai/llm"

// Identical calls with identical results before the model gets told so, and before a person gets asked. The model
// gets the first chance because a person may be asleep; the question is what stops the spending if it does not listen.
export const DOOM_LOOP_NOTICE = 3
export const DOOM_LOOP_THRESHOLD = 5
const DOOM_LOOP_WINDOW = DOOM_LOOP_THRESHOLD * 2 + 2

/**
 * How many tool calls in a row, newest first, match the newest one exactly: same tool, same input, same result. Runs
 * across messages because each step of a run is its own message. Stops at the person's last prompt, because a new
 * instruction is new information, and on any different result, because polling that changes is not a loop.
 */
export function identicalCalls(messages: SessionV1.WithParts[], skipCallID?: string) {
  const newestFirst = messages.toReversed().flatMap((message) => {
    if (message.info.role === "user" && message.parts.some((part) => part.type === "text" && !part.synthetic)) return [null]
    return message.parts.filter((part): part is SessionV1.ToolPart => part.type === "tool" && part.callID !== skipCallID).toReversed()
  })
  const end = newestFirst.indexOf(null)
  const calls = (end === -1 ? newestFirst : newestFirst.slice(0, end)).filter((part) => part !== null)
  const finished = calls.filter((part) => part.state.status === "completed" || part.state.status === "error")
  const newest = finished[0]
  if (!newest) return { count: 0 }
  const key = callKey(newest)
  const mismatch = finished.findIndex((part) => callKey(part) !== key)
  return { count: mismatch === -1 ? finished.length : mismatch, tool: newest.tool, input: newest.state.input, part: newest }
}

function callKey(part: SessionV1.ToolPart) {
  const state = part.state
  const result = state.status === "completed" ? state.output : state.status === "error" ? state.error : ""
  return JSON.stringify([
    part.tool,
    state.input,
    // 1.3.5 row F-7 (finding F46-1, SEC-22): an Office result's envelope `n`, `requestID` and `callID` are fresh per
    // call, so they are left out of the comparison (row F-10, review 47 N4: the parser lives beside `envelope()`).
    OfficeTool.OFFICE_TOOL_IDS.has(part.tool) ? OfficeTool.withoutCallEchoes(result) : result,
  ])
}

export type Result = "compact" | "stop" | "continue"

// MC-2: a turn that ends without doing work says why. The reason is stored in the assistant message's existing
// `finish` string (no schema change); the provider's own reason stays on the `step-finish` part. `error` is left
// unset: these turns are not failures of the run, and an error would change the loop result, the error event and the
// "failed" lane. Every other `finish` value is untouched.
/** @internal test seam */
export const TURN_END_REASONS = ["text-tool-call", "tools-unavailable", "empty-step"] as const
export type TurnEndReason = (typeof TURN_END_REASONS)[number]
const TURN_END_LOG = "turn ended without work"

export type TurnEnd =
  | { reason: "text-tool-call" | "empty-step"; corrections: number }
  | { reason: "tools-unavailable"; server: string; corrections: number }

/** The value stored in `finish`: the reason, and for `tools-unavailable` the server after a colon. */
/** @internal test seam */
export function turnEndFinish(end: TurnEnd): string {
  if (end.reason !== "tools-unavailable") return end.reason
  const server = end.server.trim()
  return server ? `${end.reason}:${server}` : end.reason
}

/** Reads a stored `finish`. Undefined for every value that is not one of the three end reasons. */
/** @internal test seam */
export function parseTurnEnd(finish: string | undefined): { reason: TurnEndReason; server?: string } | undefined {
  if (!finish) return undefined
  if (finish === "text-tool-call" || finish === "empty-step" || finish === "tools-unavailable") return { reason: finish }
  const prefix = "tools-unavailable:"
  if (finish.startsWith(prefix) && finish.length > prefix.length)
    return { reason: "tools-unavailable", server: finish.slice(prefix.length) }
  return undefined
}

export interface Handle {
  readonly message: SessionV1.Assistant
  readonly updateToolCall: (
    toolCallID: string,
    update: (part: SessionV1.ToolPart) => SessionV1.ToolPart,
  ) => Effect.Effect<SessionV1.ToolPart | undefined>
  readonly completeToolCall: (
    toolCallID: string,
    output: {
      title: string
      metadata: Record<string, any>
      output: string
      attachments?: SessionV1.FilePart[]
    },
  ) => Effect.Effect<void>
  readonly process: (streamInput: LLM.StreamInput) => Effect.Effect<Result>
  /**
   * Ends the turn without work: stores the reason in `finish`, saves the message and writes one log line. Called by
   * the session loop after `process` returned, never during a step. `error` is not set.
   */
  readonly endWithoutWork: (end: TurnEnd) => Effect.Effect<void>
}

type Input = {
  assistantMessage: SessionV1.Assistant
  sessionID: SessionID
  model: Provider.Model
}

export interface Interface {
  readonly create: (input: Input) => Effect.Effect<Handle>
}

type ToolCall = {
  partID: SessionV1.ToolPart["id"]
  messageID: SessionV1.ToolPart["messageID"]
  sessionID: SessionV1.ToolPart["sessionID"]
  done: Deferred.Deferred<void>
}

interface ProcessorContext extends Input {
  toolcalls: Record<string, ToolCall>
  shouldBreak: boolean
  snapshot: string | undefined
  blocked: boolean
  needsCompaction: boolean
  currentText: SessionV1.TextPart | undefined
  reasoningMap: Record<string, SessionV1.ReasoningPart>
  /** Saved by the attempt in progress. A retry removes them, or the user and the model see them once per attempt. */
  attemptParts: { sessionID: SessionID; messageID: SessionV1.Assistant["id"]; partID: PartID }[]
}

type StreamEvent = LLMEvent

export class Service extends Context.Service<Service, Interface>()("@opencode/SessionProcessor") {}

const layer = Layer.effect(
  Service,
  Effect.gen(function* () {
    const session = yield* Session.Service
    const config = yield* Config.Service
    const snapshot = yield* Snapshot.Service
    const agents = yield* Agent.Service
    const llm = yield* LLM.Service
    const permission = yield* Permission.Service
    const plugin = yield* Plugin.Service
    const summary = yield* SessionSummary.Service
    const scope = yield* Scope.Scope
    const status = yield* SessionStatus.Service
    const image = yield* Image.Service
    const memory = yield* Memory.Service
    const events = yield* EventV2Bridge.Service
    const database = yield* Database.Service

    const create = Effect.fn("SessionProcessor.create")(function* (input: Input) {
      // Pre-capture snapshot before the LLM stream starts. The AI SDK
      // may execute tools internally before emitting start-step events,
      // so capturing inside the event handler can be too late.
      const initialSnapshot = yield* snapshot.track()
      const ctx: ProcessorContext = {
        assistantMessage: input.assistantMessage,
        sessionID: input.sessionID,
        model: input.model,
        toolcalls: {},
        shouldBreak: false,
        snapshot: initialSnapshot,
        blocked: false,
        needsCompaction: false,
        currentText: undefined,
        reasoningMap: {},
        attemptParts: [],
      }
      let aborted = false

      const noteAttemptPart = (part: { id: PartID; messageID: SessionV1.Assistant["id"]; sessionID: SessionID }) =>
        ctx.attemptParts.push({ sessionID: part.sessionID, messageID: part.messageID, partID: part.id })

      const providerName = (yield* config.get()).provider?.[input.model.providerID]?.name ?? input.model.providerID
      const parse = (e: unknown) =>
        MessageV2.fromError(e, {
          providerID: input.model.providerID,
          providerName,
          aborted,
        })

      const settleToolCall = Effect.fn("SessionProcessor.settleToolCall")(function* (toolCallID: string) {
        const done = ctx.toolcalls[toolCallID]?.done
        delete ctx.toolcalls[toolCallID]
        if (done) yield* Deferred.succeed(done, undefined).pipe(Effect.ignore)
      })

      const readToolCall = Effect.fn("SessionProcessor.readToolCall")(function* (toolCallID: string) {
        const call = ctx.toolcalls[toolCallID]
        if (!call) return undefined
        const part = yield* session.getPart({
          partID: call.partID,
          messageID: call.messageID,
          sessionID: call.sessionID,
        })
        if (!part || part.type !== "tool") {
          delete ctx.toolcalls[toolCallID]
          return undefined
        }
        return { call, part }
      })

      const updateToolCall = Effect.fn("SessionProcessor.updateToolCall")(function* (
        toolCallID: string,
        update: (part: SessionV1.ToolPart) => SessionV1.ToolPart,
      ) {
        const match = yield* readToolCall(toolCallID)
        if (!match) return undefined
        const part = yield* session.updatePart(update(match.part))
        ctx.toolcalls[toolCallID] = {
          ...match.call,
          partID: part.id,
          messageID: part.messageID,
          sessionID: part.sessionID,
        }
        return part
      })

      const completeToolCall = Effect.fn("SessionProcessor.completeToolCall")(function* (
        toolCallID: string,
        output: {
          title: string
          metadata: Record<string, any>
          output: string
          attachments?: SessionV1.FilePart[]
        },
      ) {
        const match = yield* readToolCall(toolCallID)
        if (!match || match.part.state.status !== "running") return
        yield* session.updatePart({
          ...match.part,
          state: {
            status: "completed",
            input: match.part.state.input,
            output: output.output,
            metadata: output.metadata,
            title: output.title,
            time: { start: match.part.state.time.start, end: Date.now() },
            attachments: output.attachments,
          },
        })
        yield* settleToolCall(toolCallID)
        if (match.part.tool === ShellToolID)
          yield* memory
            .observeCommand({
              sessionID: match.part.sessionID,
              command: String(match.part.state.input.command ?? ""),
              workdir:
                typeof match.part.state.input.workdir === "string" ? match.part.state.input.workdir : undefined,
              exit: typeof output.metadata.exit === "number" ? output.metadata.exit : null,
              output: output.output,
              model: ctx.model,
            })
            .pipe(Effect.catchCause((cause) => Effect.logWarning("memory: could not observe command", { cause })))
      })

      const failToolCall = Effect.fn("SessionProcessor.failToolCall")(function* (toolCallID: string, error: unknown) {
        const match = yield* readToolCall(toolCallID)
        if (!match || match.part.state.status !== "running") return false
        yield* session.updatePart({
          ...match.part,
          state: {
            status: "error",
            input: match.part.state.input,
            error: errorMessage(error),
            // Keep metadata streamed while running so failures retain progress detail (e.g. execute's child calls).
            // A call stopped at the permission gate never ran. Everything that reports on a run has to be able to say so,
            // and the error text is written for the model.
            metadata: { ...match.part.state.metadata, ...notRunMetadata(error) },
            time: { start: match.part.state.time.start, end: Date.now() },
          },
        })
        if (error instanceof PermissionV1.RejectedError || error instanceof Question.RejectedError) {
          ctx.blocked = ctx.shouldBreak
        }
        yield* settleToolCall(toolCallID)
        return true
      })

      const finishReasoning = Effect.fn("SessionProcessor.finishReasoning")(function* (reasoningID: string) {
        if (!(reasoningID in ctx.reasoningMap)) return
        // oxlint-disable-next-line no-self-assign -- reactivity trigger
        ctx.reasoningMap[reasoningID].text = ctx.reasoningMap[reasoningID].text
        ctx.reasoningMap[reasoningID].time = { ...ctx.reasoningMap[reasoningID].time, end: Date.now() }
        yield* session.updatePart(ctx.reasoningMap[reasoningID])
        delete ctx.reasoningMap[reasoningID]
      })

      const ensureToolCall = Effect.fn("SessionProcessor.ensureToolCall")(function* (input: {
        id: string
        name: string
        providerExecuted?: boolean
      }) {
        const existing = yield* readToolCall(input.id)
        if (existing) {
          if (!input.providerExecuted || existing.part.metadata?.providerExecuted) return existing
          const part = yield* session.updatePart({
            ...existing.part,
            metadata: { ...existing.part.metadata, providerExecuted: true },
          })
          ctx.toolcalls[input.id] = {
            ...existing.call,
            partID: part.id,
            messageID: part.messageID,
            sessionID: part.sessionID,
          }
          return { call: ctx.toolcalls[input.id], part }
        }
        const part = yield* session.updatePart({
          id: PartID.ascending(),
          messageID: ctx.assistantMessage.id,
          sessionID: ctx.assistantMessage.sessionID,
          type: "tool",
          tool: input.name,
          callID: input.id,
          state: { status: "pending", input: {}, raw: "" },
          metadata: input.providerExecuted ? { providerExecuted: true } : undefined,
        } satisfies SessionV1.ToolPart)
        ctx.toolcalls[input.id] = {
          done: yield* Deferred.make<void>(),
          partID: part.id,
          messageID: part.messageID,
          sessionID: part.sessionID,
        }
        return { call: ctx.toolcalls[input.id], part }
      })

      const isFilePart = (value: unknown): value is SessionV1.FilePart => Schema.is(SessionV1.FilePart)(value)

      const toolResultOutput = (
        value: Extract<StreamEvent, { type: "tool-result" }>,
      ): { title: string; metadata: Record<string, any>; output: string; attachments?: SessionV1.FilePart[] } => {
        if (isRecord(value.result.value) && typeof value.result.value.output === "string") {
          return {
            title: typeof value.result.value.title === "string" ? value.result.value.title : value.name,
            metadata: isRecord(value.result.value.metadata) ? value.result.value.metadata : {},
            output: value.result.value.output,
            attachments: Array.isArray(value.result.value.attachments)
              ? value.result.value.attachments.filter(isFilePart)
              : undefined,
          }
        }
        return {
          title: value.name,
          metadata: value.result.type === "json" && isRecord(value.result.value) ? value.result.value : {},
          output:
            typeof value.result.value === "string" ? value.result.value : (JSON.stringify(value.result.value) ?? ""),
        }
      }

      const handleEvent = Effect.fnUntraced(function* (value: StreamEvent) {
        switch (value.type) {
          case "reasoning-start":
            if (value.id in ctx.reasoningMap) return
            ctx.reasoningMap[value.id] = {
              id: PartID.ascending(),
              messageID: ctx.assistantMessage.id,
              sessionID: ctx.assistantMessage.sessionID,
              type: "reasoning",
              text: "",
              time: { start: Date.now() },
              metadata: value.providerMetadata,
            }
            noteAttemptPart(yield* session.updatePart(ctx.reasoningMap[value.id]))
            return

          case "reasoning-delta":
            // Match dev: silently drop orphan deltas (no preceding reasoning-start).
            if (!(value.id in ctx.reasoningMap)) return
            ctx.reasoningMap[value.id].text += value.text
            if (value.providerMetadata) ctx.reasoningMap[value.id].metadata = value.providerMetadata
            yield* session.updatePartDelta({
              sessionID: ctx.reasoningMap[value.id].sessionID,
              messageID: ctx.reasoningMap[value.id].messageID,
              partID: ctx.reasoningMap[value.id].id,
              field: "text",
              delta: value.text,
            })
            return

          case "reasoning-end":
            if (value.providerMetadata && value.id in ctx.reasoningMap) {
              ctx.reasoningMap[value.id].metadata = value.providerMetadata
            }
            yield* finishReasoning(value.id)
            return

          case "tool-input-start":
            if (ctx.assistantMessage.summary) {
              throw new Error(`Tool call not allowed while generating summary: ${value.name}`)
            }
            yield* ensureToolCall(value)
            return

          case "tool-input-delta":
            yield* ensureToolCall(value)
            return

          case "tool-input-end": {
            yield* ensureToolCall(value)
            return
          }

          case "tool-call": {
            if (ctx.assistantMessage.summary) {
              throw new Error(`Tool call not allowed while generating summary: ${value.name}`)
            }
            yield* ensureToolCall(value)
            const input = isRecord(value.input) ? value.input : { value: value.input }
            yield* updateToolCall(value.id, (match) => ({
              ...match,
              tool: value.name,
              state:
                match.state.status === "running"
                  ? { ...match.state, input }
                  : {
                      status: "running",
                      input,
                      time: { start: Date.now() },
                    },
              metadata: match.metadata?.providerExecuted
                ? { ...value.providerMetadata, providerExecuted: true }
                : value.providerMetadata,
            }))

            const recent = yield* session
              .messages({ sessionID: ctx.sessionID, limit: DOOM_LOOP_WINDOW })
              .pipe(Effect.orDie)
            const repeated = identicalCalls(recent, value.id)
            if (
              repeated.count < DOOM_LOOP_THRESHOLD ||
              repeated.tool !== value.name ||
              JSON.stringify(repeated.input) !== JSON.stringify(input)
            ) {
              return
            }

            const agent = yield* agents.get(ctx.assistantMessage.agent)
            // 1.3.5 row F-2 (H-8, SEC-22, AC-PERM-5): nobody can answer a prompt in an Office session, so there the ask
            // runs under the session's own ruleset too. Its "*" deny settles doom_loop before any prompt exists: the ask
            // fails, halt() ends the turn with session.error, and the pane shows its error line. Other sessions unchanged.
            const owner = yield* session.get(ctx.sessionID).pipe(Effect.option)
            const officeSession = Option.isSome(owner) && OfficeTool.officeGate(owner.value)
            yield* permission.ask({
              permission: "doom_loop",
              patterns: [value.name],
              sessionID: ctx.assistantMessage.sessionID,
              metadata: { tool: value.name, input },
              always: [value.name],
              ruleset: officeSession
                ? Permission.merge(agent.permission, owner.value.permission ?? [])
                : agent.permission,
            })
            return
          }

          case "tool-result": {
            const toolCall = yield* readToolCall(value.id)
            if (!toolCall && value.result.type === "error") return
            if (value.result.type === "error") {
              yield* failToolCall(value.id, value.result.value)
              return
            }
            const rawOutput = toolResultOutput(value)
            const normalized = yield* Effect.forEach(rawOutput.attachments ?? [], (attachment) =>
              attachment.mime.startsWith("image/")
                ? image.normalize(attachment).pipe(
                    Effect.catchIf(
                      (error) => error instanceof Image.ResizerUnavailableError,
                      () => Effect.succeed(attachment),
                    ),
                    Effect.exit,
                  )
                : Effect.succeed(Exit.succeed<SessionV1.FilePart>(attachment)),
            )
            const omitted = normalized.filter(Exit.isFailure).length
            const attachments = normalized.filter(Exit.isSuccess).map((item) => item.value)
            const output = {
              ...rawOutput,
              output:
                omitted === 0
                  ? rawOutput.output
                  : `${rawOutput.output}\n\n[${omitted} image${omitted === 1 ? "" : "s"} omitted: could not be resized below the image size limit.]`,
              attachments: attachments.length ? attachments : undefined,
            }
            yield* completeToolCall(value.id, output)
            return
          }

          case "tool-error": {
            yield* failToolCall(value.id, value.error ?? new Error(value.message))
            return
          }

          case "provider-error":
            throw new Error(value.message)

          case "step-start":
            if (!ctx.snapshot) ctx.snapshot = yield* snapshot.track()
            noteAttemptPart(
              yield* session.updatePart({
                id: PartID.ascending(),
                messageID: ctx.assistantMessage.id,
                sessionID: ctx.sessionID,
                snapshot: ctx.snapshot,
                type: "step-start",
              }),
            )
            return

          case "step-finish": {
            const completedSnapshot = yield* snapshot.track()
            yield* Effect.forEach(Object.keys(ctx.reasoningMap), finishReasoning)
            // Anthropic reports thinking blocks it removed before the model saw the
            // prompt. Prefix mismatches mean opencode changed history behind a signed
            // block; log them so the churn can be tracked down.
            const dropped = isRecord(value.providerMetadata?.anthropic)
              ? value.providerMetadata.anthropic.inputTransformations
              : undefined
            if (Array.isArray(dropped) && dropped.length > 0) {
              yield* Effect.logWarning("thinking blocks dropped by provider", {
                sessionID: ctx.sessionID,
                messageID: ctx.assistantMessage.id,
                model: ctx.model.id,
                transformations: JSON.stringify(dropped),
              })
            }
            const usage = Session.getUsage({
              model: ctx.model,
              usage: value.usage ?? new Usage({}),
              metadata: value.providerMetadata,
            })
            ctx.assistantMessage.finish = value.reason
            ctx.assistantMessage.cost += usage.cost
            ctx.assistantMessage.tokens = usage.tokens
            // 1.3.3 row 113 (SB-2): one line per step so cache hits can be read from the log, not only the stored part.
            yield* Effect.logInfo("step finish", {
              "session.id": ctx.sessionID,
              messageID: ctx.assistantMessage.id,
              reason: value.reason,
              "tokens.input": usage.tokens.input,
              "tokens.output": usage.tokens.output,
              "tokens.cache.read": usage.tokens.cache.read,
              "tokens.cache.write": usage.tokens.cache.write,
            })
            noteAttemptPart(
              yield* session.updatePart({
                id: PartID.ascending(),
                reason: value.reason,
                snapshot: completedSnapshot,
                messageID: ctx.assistantMessage.id,
                sessionID: ctx.assistantMessage.sessionID,
                type: "step-finish",
                tokens: usage.tokens,
                cost: usage.cost,
              }),
            )
            yield* session.updateMessage(ctx.assistantMessage)
            if (ctx.snapshot) {
              const patch = yield* snapshot.patch(ctx.snapshot)
              if (patch.files.length) {
                yield* session.updatePart({
                  id: PartID.ascending(),
                  messageID: ctx.assistantMessage.id,
                  sessionID: ctx.sessionID,
                  type: "patch",
                  hash: patch.hash,
                  files: patch.files,
                })
              }
              ctx.snapshot = undefined
            }
            yield* summary
              .summarize({
                sessionID: ctx.sessionID,
                messageID: ctx.assistantMessage.parentID,
              })
              .pipe(Effect.ignore, Effect.forkIn(scope))
            if (
              !ctx.assistantMessage.summary &&
              isOverflow({ cfg: yield* config.get(), tokens: usage.tokens, model: ctx.model })
            ) {
              ctx.needsCompaction = true
            }
            return
          }

          case "text-start":
            ctx.currentText = {
              id: PartID.ascending(),
              messageID: ctx.assistantMessage.id,
              sessionID: ctx.assistantMessage.sessionID,
              type: "text",
              text: "",
              time: { start: Date.now() },
              metadata: value.providerMetadata,
            }
            noteAttemptPart(yield* session.updatePart(ctx.currentText))
            return

          case "text-delta":
            if (!ctx.currentText) return
            ctx.currentText.text += value.text
            if (value.providerMetadata) ctx.currentText.metadata = value.providerMetadata
            yield* session.updatePartDelta({
              sessionID: ctx.currentText.sessionID,
              messageID: ctx.currentText.messageID,
              partID: ctx.currentText.id,
              field: "text",
              delta: value.text,
            })
            return

          case "text-end":
            if (!ctx.currentText) return
            // oxlint-disable-next-line no-self-assign -- reactivity trigger
            ctx.currentText.text = ctx.currentText.text
            ctx.currentText.text = (yield* plugin.trigger(
              "experimental.text.complete",
              {
                sessionID: ctx.sessionID,
                messageID: ctx.assistantMessage.id,
                partID: ctx.currentText.id,
              },
              { text: ctx.currentText.text },
            )).text
            {
              const end = Date.now()
              ctx.currentText.time = { start: ctx.currentText.time?.start ?? end, end }
            }
            if (value.providerMetadata) ctx.currentText.metadata = value.providerMetadata
            yield* session.updatePart(ctx.currentText)
            ctx.currentText = undefined
            return

          case "finish":
            return
        }
      })

      const cleanup = Effect.fn("SessionProcessor.cleanup")(function* () {
        if (ctx.snapshot) {
          const patch = yield* snapshot.patch(ctx.snapshot)
          if (patch.files.length) {
            yield* session.updatePart({
              id: PartID.ascending(),
              messageID: ctx.assistantMessage.id,
              sessionID: ctx.sessionID,
              type: "patch",
              hash: patch.hash,
              files: patch.files,
            })
          }
          ctx.snapshot = undefined
        }

        if (ctx.currentText) {
          const end = Date.now()
          ctx.currentText.time = { start: ctx.currentText.time?.start ?? end, end }
          yield* session.updatePart(ctx.currentText)
          ctx.currentText = undefined
        }

        for (const part of Object.values(ctx.reasoningMap)) {
          const end = Date.now()
          yield* session.updatePart({
            ...part,
            time: { start: part.time.start ?? end, end },
          })
        }
        ctx.reasoningMap = {}

        yield* Effect.forEach(
          Object.values(ctx.toolcalls),
          (call) => Deferred.await(call.done).pipe(Effect.timeout("250 millis"), Effect.ignore),
          { concurrency: "unbounded" },
        )

        for (const toolCallID of Object.keys(ctx.toolcalls)) {
          const match = yield* readToolCall(toolCallID)
          if (!match) continue
          const part = match.part
          const end = Date.now()
          const metadata = "metadata" in part.state && isRecord(part.state.metadata) ? part.state.metadata : {}
          yield* session.updatePart({
            ...part,
            state: {
              ...part.state,
              status: "error",
              error: "Tool execution aborted",
              metadata: { ...metadata, interrupted: true },
              time: { start: "time" in part.state ? part.state.time.start : end, end },
            },
          })
        }
        ctx.toolcalls = {}
        ctx.assistantMessage.time.completed = Date.now()
        yield* session.updateMessage(ctx.assistantMessage)
      })

      const halt = Effect.fn("SessionProcessor.halt")(function* (e: unknown) {
        yield* Effect.logError("process", {
          "session.id": input.sessionID,
          messageID: input.assistantMessage.id,
          error: errorMessage(e),
          stack: e instanceof Error ? e.stack : undefined,
        })
        const error = parse(e)
        if (SessionV1.ContextOverflowError.isInstance(error)) {
          // The refused prompt is the current one, so what the server last accepted comes from the steps before it.
          let accepted = 0
          if (ModelWindow.undeclared(input.model)) {
            const previous = yield* session
              .findMessage(ctx.sessionID, (message) => message.info.role === "assistant" && message.info.tokens.input > 0)
              .pipe(Effect.orDie)
            if (previous._tag === "Some" && previous.value.info.role === "assistant") accepted = previous.value.info.tokens.input
          }
          ModelWindow.learnFromRefusal(input.model, `${error.data.message} ${error.data.responseBody ?? ""}`, accepted)
          if ((yield* config.get()).compaction?.auto === false && !ctx.assistantMessage.summary) {
            ctx.assistantMessage.error = error
            ctx.assistantMessage.finish = "error"
            yield* events.publish(Session.Event.Error, { sessionID: ctx.sessionID, error })
            yield* status.set(ctx.sessionID, { type: "idle" })
            return
          }
          // Handled: the run compacts and carries on, so nobody should be told something went wrong. If compacting
          // cannot save it, that is reported then.
          ctx.needsCompaction = true
          return
        }
        ctx.assistantMessage.error = error
        yield* events.publish(Session.Event.Error, {
          sessionID: ctx.assistantMessage.sessionID,
          error: ctx.assistantMessage.error,
        })
        yield* status.set(ctx.sessionID, { type: "idle" })
      })

      let retrying = false

      const process = Effect.fn("SessionProcessor.process")(function* (streamInput: LLM.StreamInput) {
        yield* Effect.logInfo("process", {
          "session.id": input.sessionID,
          messageID: input.assistantMessage.id,
        })
        ctx.needsCompaction = false
        ctx.shouldBreak = (yield* config.get()).experimental?.continue_loop_on_deny !== true

        return yield* Effect.gen(function* () {
          yield* Effect.gen(function* () {
            yield* Effect.forEach(ctx.attemptParts, session.removePart, { discard: true })
            ctx.attemptParts = []
            ctx.currentText = undefined
            ctx.reasoningMap = {}
            // While retrying, the reason stays on screen until the provider really answers. Connecting to one that is
            // down can take seconds, and the message would otherwise blink off and on with every attempt.
            if (!retrying) yield* status.set(ctx.sessionID, { type: "busy" })
            const stream = llm.stream(streamInput)

            yield* stream.pipe(
              Stream.tap((event) =>
                Effect.gen(function* () {
                  if (retrying) {
                    retrying = false
                    yield* status.set(ctx.sessionID, { type: "busy" })
                  }
                  yield* handleEvent(event)
                }),
              ),
              Stream.takeUntil(() => ctx.needsCompaction),
              Stream.runDrain,
            )

            // A connection that closes cleanly mid-answer raises no error: the step just ends with no finish reason and
            // no tool call. The loop reads that as "keep going" and asks again at once, with no backoff and with no
            // limit, and every one of those requests is paid for. It is a failed attempt, so treat it as one.
            const finish = ctx.assistantMessage.finish
            if (
              !ctx.needsCompaction &&
              (!finish || finish === "unknown") &&
              Object.keys(ctx.toolcalls).length === 0 &&
              !(yield* MessageV2.parts(ctx.assistantMessage.id).pipe(
                Effect.provideService(Database.Service, database),
              )).some((part) => part.type === "tool")
            ) {
              ctx.assistantMessage.finish = undefined
              return yield* Effect.fail(new Error(SessionRetry.STREAM_CUT_MESSAGE))
            }
          }).pipe(
            Effect.onInterrupt(() =>
              Effect.gen(function* () {
                aborted = true
                if (!ctx.assistantMessage.error) {
                  yield* halt(new DOMException("Aborted", "AbortError"))
                }
              }),
            ),
            Effect.catchCauseIf(
              (cause) => !Cause.hasInterruptsOnly(cause),
              (cause) => Effect.fail(Cause.squash(cause)),
            ),
            Effect.retry(
              SessionRetry.policy({
                provider: input.model.providerID,
                parse,
                set: (info) => {
                  retrying = true
                  return status.set(ctx.sessionID, {
                    type: "retry",
                    attempt: info.attempt,
                    message: info.message,
                    action: info.action,
                    next: info.next,
                  })
                },
              }),
            ),
            Effect.catch(halt),
            Effect.ensuring(cleanup()),
          )

          if (ctx.needsCompaction) return "compact"
          if (ctx.blocked || ctx.assistantMessage.error) return "stop"
          return "continue"
        })
      })

      const endWithoutWork = Effect.fn("SessionProcessor.endWithoutWork")(function* (end: TurnEnd) {
        ctx.assistantMessage.finish = turnEndFinish(end)
        ctx.assistantMessage.time.completed ??= Date.now()
        yield* session.updateMessage(ctx.assistantMessage)
        yield* Effect.logWarning(TURN_END_LOG, {
          "session.id": ctx.sessionID,
          messageID: ctx.assistantMessage.id,
          reason: end.reason,
          ...(end.reason === "tools-unavailable" && end.server.trim() ? { server: end.server.trim() } : {}),
          corrections: end.corrections,
        })
      })

      return {
        get message() {
          return ctx.assistantMessage
        },
        updateToolCall,
        completeToolCall,
        process,
        endWithoutWork,
      } satisfies Handle
    })

    return Service.of({ create })
  }),
)

export const node = LayerNode.make({
  service: Service,
  layer: layer,
  deps: [
    Session.node,
    Config.node,
    Snapshot.node,
    Agent.node,
    LLM.node,
    Permission.node,
    Plugin.node,
    SessionSummary.node,
    SessionStatus.node,
    Memory.node,
    Image.node,
    EventV2Bridge.node,
    Database.node,
  ],
})

export * as SessionProcessor from "./processor"

export function notRunMetadata(error: unknown) {
  if (error instanceof PermissionV1.AwayError) return { notRun: "away" as const }
  if (error instanceof PermissionV1.DeferredError) return { notRun: "deferred" as const }
  if (
    error instanceof PermissionV1.RejectedError ||
    error instanceof PermissionV1.CorrectedError ||
    error instanceof PermissionV1.DeniedError
  )
    return { notRun: "declined" as const }
  return undefined
}
