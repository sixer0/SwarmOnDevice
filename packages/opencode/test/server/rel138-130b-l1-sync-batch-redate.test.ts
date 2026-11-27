// 1.3.8 row 130b (security re-review L-1, decision C41): with the experimental workspaces flag on, `/sync/replay` compared
// only the FIRST `message.updated` time per message id with the stored `time_created` column. A batch of two events for
// the person's stored typed message (true time, then a later time) passed the check, and the projector applied both, so
// the stored `data.time.created` moved past a newly opened decision request (F-1 again). Every `message.updated` time in
// a batch now counts: a stored message keeps its time, and one batch may not give a message two times.
//
// Run targeted: cd packages/opencode && bun test test/server/rel138-130b-l1-sync-batch-redate.test.ts
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { eq } from "drizzle-orm"
import { Flag } from "@opencode-ai/core/flag/flag"
import { MessageTable } from "@opencode-ai/core/session/sql"
import { AppRuntime } from "@/effect/app-runtime"
import { Database } from "@opencode-ai/core/database/database"
import { DesktopNonce } from "@/server/desktop-nonce"
import { MessageID } from "@/session/schema"
import { Server } from "@/server/server"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"
import { testProviderConfig } from "../lib/test-provider"

const NONCE = "rel138-130b-nonce-0123456789abcdefghijklm"
const HEADER = "x-swarm-desktop-nonce"
const PERSON = "Ya, lanjutkan dengan opsi revisi bab tiga."

const originalWorkspaces = Flag.OPENCODE_EXPERIMENTAL_WORKSPACES
const app = () => Server.Default().app
const post = (url: string, directory: string, body: unknown, headers: Record<string, string> = {}) =>
  app().request(url, {
    method: "POST",
    headers: { "x-opencode-directory": directory, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  })
type Info = { id: string; sessionID: string; role: string; time: { created: number } } & Record<string, unknown>
const stored = async (directory: string, sessionID: string) =>
  (await (await app().request(`/session/${sessionID}/message`, { headers: { "x-opencode-directory": directory } })).json()) as {
    info: Info
    parts: Record<string, unknown>[]
  }[]
const row = (id: string) =>
  AppRuntime.runPromise(
    Effect.gen(function* () {
      const { db } = yield* Database.Service
      const r = yield* db
        .select({ time_created: MessageTable.time_created, data: MessageTable.data })
        .from(MessageTable)
        .where(eq(MessageTable.id, id as never))
        .get()
        .pipe(Effect.orDie)
      return r ? { time_created: r.time_created, data: r.data as unknown as Record<string, any> } : undefined
    }),
  )
const nextSeq = async (directory: string, aggregate: string) => {
  const rows = (await (await post("/sync/history", directory, {})).json()) as { aggregate_id: string; seq: number }[]
  const seqs = rows.filter((r) => r.aggregate_id === aggregate).map((r) => r.seq)
  return seqs.length === 0 ? 0 : Math.max(...seqs) + 1
}
let evt = 0
const eventID = () => `evt_rel138l1${String(++evt).padStart(14, "0")}`
const replay = (directory: string, aggregate: string, seq: number, events: { type: string; data: unknown }[]) =>
  post("/sync/replay", directory, {
    directory,
    events: events.map((e, i) => ({ id: eventID(), aggregateID: aggregate, seq: seq + i, ...e })),
  })
const updated = (sessionID: string, info: Info) => ({ type: "message.updated.1", data: { sessionID, info } })
const config = { config: { ...testProviderConfig("http://127.0.0.1:9/v1"), model: "test/test-model" } }

beforeEach(() => {
  DesktopNonce.set(NONCE)
  Flag.OPENCODE_EXPERIMENTAL_WORKSPACES = true
})
afterEach(async () => {
  Flag.OPENCODE_EXPERIMENTAL_WORKSPACES = originalWorkspaces
  DesktopNonce.set(undefined)
  await disposeAllInstances()
  await resetDatabase()
})

describe("rel138 130b L-1: a /sync/replay batch cannot re-date a message through a second event (flag on, no port)", () => {
  test("rel138_l1_two_event_batch_redate_refused: true time first, later time second, is refused and the row keeps its time", async () => {
    await using tmp = await tmpdir(config)
    const s = (await (await post("/session", tmp.path, {})).json()) as { id: string }
    const res0 = await post(`/session/${s.id}/message`, tmp.path, { agent: "build", noReply: true, parts: [{ type: "text", text: PERSON }] }, { [HEADER]: NONCE })
    expect(res0.status).toBe(200)
    const real = (await stored(tmp.path, s.id)).at(-1)!
    const before = (await row(real.info.id))!
    const later = { ...real.info, time: { created: real.info.time.created + 3_600_000 } }

    const res = await replay(tmp.path, s.id, await nextSeq(tmp.path, s.id), [updated(s.id, real.info), updated(s.id, later)])
    expect(res.status).toBe(400)
    const after = (await row(real.info.id))!
    expect(after.time_created).toBe(before.time_created)
    expect(after.data.time.created).toBe(before.data.time.created)
    expect((await stored(tmp.path, s.id)).at(-1)!.info.time.created).toBe(real.info.time.created)

    // The order reversed (later first, true second) is refused as well.
    const rev = await replay(tmp.path, s.id, await nextSeq(tmp.path, s.id), [updated(s.id, later), updated(s.id, real.info)])
    expect(rev.status).toBe(400)
    expect((await row(real.info.id))!.data.time.created).toBe(before.data.time.created)
  })

  test("rel138_l1_new_message_two_times_refused: one batch may not create a message and then move its time", async () => {
    await using tmp = await tmpdir(config)
    const s = (await (await post("/session", tmp.path, {})).json()) as { id: string }
    const res0 = await post(`/session/${s.id}/message`, tmp.path, { agent: "build", noReply: true, parts: [{ type: "text", text: PERSON }] }, { [HEADER]: NONCE })
    expect(res0.status).toBe(200)
    const real = (await stored(tmp.path, s.id)).at(-1)!
    const id = MessageID.ascending()
    const first = { ...real.info, id, time: { created: Date.now() } }
    const second = { ...first, time: { created: first.time.created + 3_600_000 } }
    const res = await replay(tmp.path, s.id, await nextSeq(tmp.path, s.id), [updated(s.id, first), updated(s.id, second)])
    expect(res.status).toBe(400)
    expect(await row(id)).toBeUndefined()
  })

  test("rel138_l1_repeated_same_time_still_replays: two updates of one message with its true time are accepted", async () => {
    await using tmp = await tmpdir(config)
    const s = (await (await post("/session", tmp.path, {})).json()) as { id: string }
    const res0 = await post(`/session/${s.id}/message`, tmp.path, { agent: "build", noReply: true, parts: [{ type: "text", text: PERSON }] }, { [HEADER]: NONCE })
    expect(res0.status).toBe(200)
    const real = (await stored(tmp.path, s.id)).at(-1)!
    const res = await replay(tmp.path, s.id, await nextSeq(tmp.path, s.id), [updated(s.id, real.info), updated(s.id, real.info)])
    expect(res.status).toBe(200)
  })
})
