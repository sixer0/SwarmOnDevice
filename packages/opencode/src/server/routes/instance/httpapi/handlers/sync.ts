import { Workspace } from "@/control-plane/workspace"
import * as InstanceState from "@/effect/instance-state"
import { Session } from "@/session/session"
import { Database } from "@opencode-ai/core/database/database"
import { EventV2 } from "@opencode-ai/core/event"
import { EventV2Bridge } from "@/event-v2-bridge"
import { EventTable } from "@opencode-ai/core/event/sql"
import { Flag } from "@opencode-ai/core/flag/flag"
import { MessageTable, PartTable } from "@opencode-ai/core/session/sql"
import { PersonPart } from "@/session/person-part"
import { inArray } from "drizzle-orm"
import { asc } from "drizzle-orm"
import { and } from "drizzle-orm"
import { eq } from "drizzle-orm"
import { lte } from "drizzle-orm"
import { not } from "drizzle-orm"
import { or } from "drizzle-orm"
import { Effect, Scope } from "effect"
import { HttpApiBuilder, HttpApiError } from "effect/unstable/httpapi"
import { InstanceHttpApi } from "../api"
import { HistoryPayload, ReplayPayload, SessionPayload } from "../groups/sync"

export const syncHandlers = HttpApiBuilder.group(InstanceHttpApi, "sync", (handlers) =>
  Effect.gen(function* () {
    const workspace = yield* Workspace.Service
    const session = yield* Session.Service
    const scope = yield* Scope.Scope
    const events = yield* EventV2Bridge.Service
    const { db } = yield* Database.Service

    const start = Effect.fn("SyncHttpApi.start")(function* () {
      yield* workspace
        .startWorkspaceSyncing((yield* InstanceState.context).project.id)
        .pipe(Effect.ignore, Effect.forkIn(scope))
      return true
    })

    const replay = Effect.fn("SyncHttpApi.replay")(function* (ctx: { payload: typeof ReplayPayload.Type }) {
      const payload: EventV2.SerializedEvent[] = ctx.payload.events.map((event) => ({
        id: event.id,
        aggregateID: event.aggregateID,
        seq: event.seq,
        type: event.type,
        data: { ...event.data },
      }))
      const source = payload[0].aggregateID
      // 1.3.8 row 86c (S-1, C18): replay is the warp push to a remote workspace server (control-plane/workspace.ts),
      // experimental and never called by the desktop. With workspaces off it is refused before anything is decoded.
      if (!Flag.OPENCODE_EXPERIMENTAL_WORKSPACES) {
        yield* Effect.logWarning("sync replay refused", { sessionID: source, events: payload.length, reason: "workspaces_off" })
        return yield* new HttpApiError.BadRequest({})
      }
      const refused = yield* replayRefusal(payload, source)
      if (refused) {
        yield* Effect.logWarning("sync replay refused", { sessionID: source, events: payload.length, reason: refused })
        return yield* new HttpApiError.BadRequest({})
      }
      const sanitized = payload.map(stripPartMarks)
      yield* Effect.logInfo("sync replay requested", {
        sessionID: source,
        events: payload.length,
        first: payload[0]?.seq,
        last: payload.at(-1)?.seq,
        directory: ctx.payload.directory,
      })
      const ownerID = yield* InstanceState.workspaceID
      yield* events.replayAll(sanitized, { ownerID, strictOwner: true })
      yield* Effect.logInfo("sync replay complete", {
        sessionID: source,
        events: payload.length,
        first: payload[0]?.seq,
        last: payload.at(-1)?.seq,
      })
      return { sessionID: source }
    })

    // 1.3.8 row 86c (S-1 Fix-1 step 2): why a replay batch is refused, or undefined. The projectors write the session
    // named inside the payload (CORE session/projector.ts:260-273, 310-327), not the aggregate the event store checked,
    // and upsert on the id alone. So every payload session must be the aggregate; a stored message or part id, or a
    // part's message, must already belong to it; and a stored message keeps its creation time (no re-date, F-1).
    const replayRefusal = Effect.fn("SyncHttpApi.replayRefusal")(function* (
      batch: readonly EventV2.SerializedEvent[],
      source: string,
    ) {
      // 1.3.8 row 130b (SEC L-1): every `message.updated` time in the batch counts, not only the first per id; the
      // projector applies them all, so a second event could re-date the message after the first passed the check.
      const messages = new Map<string, unknown>()
      const parts: string[] = []
      const partMessages: string[] = []
      for (const event of batch) {
        const data = event.data as Record<string, any>
        const info = data.info
        const part = data.part
        if (typeof data.sessionID === "string" && data.sessionID !== source) return "session_mismatch"
        if (info && typeof info === "object") {
          if (event.type.startsWith("session.created.") && info.id !== source) return "session_mismatch"
          if (info.sessionID !== undefined && info.sessionID !== source) return "session_mismatch"
          if (event.type.startsWith("message.updated.") && typeof info.id === "string") {
            if (messages.has(info.id) && messages.get(info.id) !== info.time?.created) return "redate"
            messages.set(info.id, info.time?.created)
          }
        }
        if (part && typeof part === "object") {
          if (part.sessionID !== source) return "session_mismatch"
          if (typeof part.id === "string") parts.push(part.id)
          if (typeof part.messageID === "string") partMessages.push(part.messageID)
        }
      }
      const messageIDs = [...new Set([...messages.keys(), ...partMessages])]
      if (messageIDs.length > 0) {
        const rows = yield* db
          .select({ id: MessageTable.id, session_id: MessageTable.session_id, time_created: MessageTable.time_created })
          .from(MessageTable)
          .where(inArray(MessageTable.id, messageIDs as never[]))
          .all()
          .pipe(Effect.orDie)
        for (const row of rows) {
          if (row.session_id !== source) return "reused_id"
          if (messages.has(row.id) && messages.get(row.id) !== row.time_created) return "redate"
        }
      }
      if (parts.length > 0) {
        const rows = yield* db
          .select({ session_id: PartTable.session_id })
          .from(PartTable)
          .where(inArray(PartTable.id, [...new Set(parts)] as never[]))
          .all()
          .pipe(Effect.orDie)
        if (rows.some((row) => row.session_id !== source)) return "reused_id"
      }
      return undefined
    })

    const steal = Effect.fn("SyncHttpApi.steal")(function* (ctx: { payload: typeof SessionPayload.Type }) {
      const workspaceID = yield* InstanceState.workspaceID
      if (!workspaceID) return yield* new HttpApiError.BadRequest({})

      yield* session.setWorkspace({ sessionID: ctx.payload.sessionID, workspaceID })

      yield* Effect.logInfo("sync session stolen", { sessionID: ctx.payload.sessionID, workspaceID })

      return { sessionID: ctx.payload.sessionID }
    })

    const history = Effect.fn("SyncHttpApi.history")(function* (ctx: { payload: typeof HistoryPayload.Type }) {
      const exclude = Object.entries(ctx.payload)
      return yield* db
        .select()
        .from(EventTable)
        .where(
          exclude.length > 0
            ? not(or(...exclude.map(([id, seq]) => and(eq(EventTable.aggregate_id, id), lte(EventTable.seq, seq))))!)
            : undefined,
        )
        .orderBy(asc(EventTable.seq))
        .all()
        .pipe(Effect.orDie)
    })

    return handlers.handle("start", start).handle("replay", replay).handle("steal", steal).handle("history", history)
  }),
)

// 1.3.8 row 86c (S-1 Fix-1 step 2b): a replayed text part loses every server-only mark (typed mark, replay origin, ...)
// and an app origin outside the closed list, through the prompt routes' own sanitiser with no headers: replay never
// carries the desktop nonce, so it never writes the typed mark.
function stripPartMarks(event: EventV2.SerializedEvent): EventV2.SerializedEvent {
  const part = (event.data as Record<string, unknown>).part
  if (!event.type.startsWith("message.part.updated.") || !part || typeof part !== "object") return event
  const [clean] = PersonPart.sanitizeRouteParts([part as { readonly type: string }], {})
  return { ...event, data: { ...event.data, part: clean } }
}
