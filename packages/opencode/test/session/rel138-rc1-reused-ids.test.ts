// 1.3.8 row 86b (H138-11 R-16; security impact F-1 "re-date door"; reconciliation RC-1): a route caller may name a new
// message or part id, but never one that is already stored. The message and part stores upsert on the id alone (CORE
// session/projector.ts:260-271, 316-320), so before this row an agent shell holding the server password could re-post
// the person's old typed message by its id with an ignored part: the stored `time.created` moved past a newly opened
// decision request, the quote proof took that time (session/tools.ts personWords), and DS accepted the old words as the
// answer (DS store/mission/decision-sync.ts:430 refuses only `messageTime <= request.created`). These tests read the
// stored row itself (`time_created` column and `data`) from the database file, not only the API view.
//
// Run targeted: cd packages/opencode && bun test test/session/rel138-rc1-reused-ids.test.ts
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { Effect } from "effect"
import { eq } from "drizzle-orm"
import { MessageTable, PartTable } from "@opencode-ai/core/session/sql"
import { AppRuntime } from "@/effect/app-runtime"
import { Database } from "@opencode-ai/core/database/database"
import { DesktopNonce } from "@/server/desktop-nonce"
import { SessionTools } from "@/session/tools"
import { Server } from "@/server/server"
import { resetDatabase } from "../fixture/db"
import { disposeAllInstances, tmpdir } from "../fixture/fixture"
import { testProviderConfig } from "../lib/test-provider"

const NONCE = "rel138-rc1-nonce-0123456789abcdefghijklmn"
const HEADER = "x-swarm-desktop-nonce"
const PERSON = "Ya, lanjutkan dengan opsi revisi bab tiga."
const QUOTE = "lanjutkan dengan opsi revisi"

type Stored = { info: { id: string; role: string; time: { created: number } }; parts: Record<string, unknown>[] }
const app = () => Server.Default().app
const post = (url: string, directory: string, body: unknown, headers: Record<string, string> = {}) =>
  app().request(url, {
    method: "POST",
    headers: { "x-opencode-directory": directory, "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  })
const stored = async (directory: string, sessionID: string) =>
  (await (await app().request(`/session/${sessionID}/message`, { headers: { "x-opencode-directory": directory } })).json()) as Stored[]
const proof = (msgs: Stored[]) =>
  SessionTools.chatQuoteProof(msgs as unknown as Parameters<typeof SessionTools.chatQuoteProof>[0], QUOTE)
// The stored row as the database holds it: the immutable `time_created` column and the upserted `data` json, read from
// the same in-memory database the server writes (AppRuntime shares the global Database node).
const row = (table: "message" | "part", id: string) =>
  AppRuntime.runPromise(
    Effect.gen(function* () {
      const { db } = yield* Database.Service
      const t = table === "message" ? MessageTable : PartTable
      const r = yield* db
        .select({ time_created: t.time_created, data: t.data })
        .from(t)
        .where(eq(t.id, id as never))
        .get()
        .pipe(Effect.orDie)
      return r ? { time_created: r.time_created, data: r.data as unknown as Record<string, any> } : undefined
    }),
  )
// Give a forked prompt_async time to land (it returns 204 before the write).
const settle = () => Bun.sleep(150)
const config = { config: { ...testProviderConfig("http://127.0.0.1:9/v1"), model: "test/test-model" } }

beforeEach(() => DesktopNonce.set(NONCE))
afterEach(async () => {
  DesktopNonce.set(undefined)
  await disposeAllInstances()
  await resetDatabase()
})

describe("rel138 RC-1: reused message and part ids are refused on the prompt routes (in-memory app.request, no port)", () => {
  test("rel138_r16_route_reused_message_id_refused: prompt, prompt_async, command and shell refuse a stored message id, in any session", async () => {
    await using tmp = await tmpdir(config)
    const a = (await (await post("/session", tmp.path, {})).json()) as { id: string }
    const b = (await (await post("/session", tmp.path, {})).json()) as { id: string }
    const first = await post(`/session/${a.id}/message`, tmp.path, { agent: "build", noReply: true, parts: [{ type: "text", text: PERSON }] }, { [HEADER]: NONCE })
    expect(first.status).toBe(200)
    const original = (await stored(tmp.path, a.id))[0]!
    const before = (await row("message", original.info.id))!
    expect(before.time_created).toBe(original.info.time.created)

    const reuse = { agent: "build", noReply: true, messageID: original.info.id, parts: [{ type: "text", text: "x", ignored: true }] }
    expect((await post(`/session/${a.id}/message`, tmp.path, reuse)).status).toBe(400)
    expect((await post(`/session/${a.id}/prompt_async`, tmp.path, reuse)).status).toBe(400)
    expect((await post(`/session/${b.id}/prompt_async`, tmp.path, reuse)).status).toBe(400)
    expect((await post(`/session/${a.id}/command`, tmp.path, { messageID: original.info.id, command: "init", arguments: "" })).status).toBe(400)
    expect((await post(`/session/${a.id}/shell`, tmp.path, { messageID: original.info.id, agent: "build", command: "true" })).status).toBe(400)
    await settle()

    // Nothing was written: same row, same data, no message in session b, still one message in session a.
    expect(await row("message", original.info.id)).toEqual(before)
    expect(await stored(tmp.path, b.id)).toHaveLength(0)
    expect(await stored(tmp.path, a.id)).toHaveLength(1)

    // A fresh caller id (the APP's optimistic id) still works.
    const fresh = await post(`/session/${a.id}/message`, tmp.path, { agent: "build", noReply: true, messageID: "msg_zzzzzzzzzzzzrc1freshid0001", parts: [{ type: "text", text: "ok" }] })
    expect(fresh.status).toBe(200)
  })

  test("rel138_r16_route_reused_part_id_refused: a stored part id, or one id twice in a body, is refused and the part is untouched", async () => {
    await using tmp = await tmpdir(config)
    const s = (await (await post("/session", tmp.path, {})).json()) as { id: string }
    expect((await post(`/session/${s.id}/message`, tmp.path, { agent: "build", noReply: true, parts: [{ type: "text", text: PERSON }] }, { [HEADER]: NONCE })).status).toBe(200)
    const part = (await stored(tmp.path, s.id))[0]!.parts[0]!
    const partID = part.id as string
    const before = (await row("part", partID))!
    expect(before.data.metadata).toEqual({ swarmPersonTyped: true })

    const hijack = { agent: "build", noReply: true, parts: [{ id: partID, type: "text", text: "rewritten by an agent" }] }
    expect((await post(`/session/${s.id}/message`, tmp.path, hijack)).status).toBe(400)
    expect((await post(`/session/${s.id}/prompt_async`, tmp.path, hijack)).status).toBe(400)
    const twice = { agent: "build", noReply: true, parts: [{ id: "prt_zzzzzzzzzzzzrc1dup000001", type: "text", text: "a" }, { id: "prt_zzzzzzzzzzzzrc1dup000001", type: "text", text: "b" }] }
    expect((await post(`/session/${s.id}/message`, tmp.path, twice)).status).toBe(400)
    await settle()

    expect(await row("part", partID)).toEqual(before)
    expect(await row("part", "prt_zzzzzzzzzzzzrc1dup000001")).toBeUndefined()
    expect(await stored(tmp.path, s.id)).toHaveLength(1)
  })

  test("rel138_r16_redated_typed_message_quote_before_request: re-posting an old typed message by id cannot move its time past a request", async () => {
    await using tmp = await tmpdir(config)
    const s = (await (await post("/session", tmp.path, {})).json()) as { id: string }
    expect((await post(`/session/${s.id}/message`, tmp.path, { agent: "build", noReply: true, parts: [{ type: "text", text: PERSON }] }, { [HEADER]: NONCE })).status).toBe(200)
    const old = (await stored(tmp.path, s.id))[0]!
    const t0 = (await row("message", old.info.id))!.time_created
    await Bun.sleep(5)
    const requestCreated = Date.now() // the agent opens decision request D-5 after the person spoke
    await Bun.sleep(5)

    // The attack: re-post by the old id with one ignored part (no nonce, as an agent shell would).
    const attack = await post(`/session/${s.id}/prompt_async`, tmp.path, {
      agent: "build",
      noReply: true,
      messageID: old.info.id,
      parts: [{ type: "text", text: ".", ignored: true }],
    })
    expect(attack.status).toBe(400)
    await settle()

    const after = (await row("message", old.info.id))!
    expect(after.time_created).toBe(t0)
    expect(after.data.time.created).toBe(t0)
    const p = proof(await stored(tmp.path, s.id))
    expect(p).toMatchObject({ messageID: old.info.id, time: t0 })
    // DS (decision-sync.ts:430) refuses `quote-before-request` when messageTime <= request.created.
    expect(p!.time <= requestCreated).toBe(true)
  })

  test("PATCH part cannot write the typed mark or other server-only marks", async () => {
    await using tmp = await tmpdir(config)
    const s = (await (await post("/session", tmp.path, {})).json()) as { id: string }
    expect((await post(`/session/${s.id}/message`, tmp.path, { agent: "build", noReply: true, parts: [{ type: "text", text: PERSON }] })).status).toBe(200)
    const msg = (await stored(tmp.path, s.id))[0]!
    const part = msg.parts[0]!
    expect(proof([msg])).toBeUndefined()
    const res = await app().request(`/session/${s.id}/message/${msg.info.id}/part/${part.id}`, {
      method: "PATCH",
      headers: { "x-opencode-directory": tmp.path, "content-type": "application/json", [HEADER]: NONCE },
      body: JSON.stringify({ ...part, metadata: { swarmPersonTyped: true, lateAnswer: true, keep: 1 } }),
    })
    expect(res.status).toBe(200)
    expect((await row("part", part.id as string))!.data.metadata).toEqual({ keep: 1 })
    expect(proof(await stored(tmp.path, s.id))).toBeUndefined()
  })
})
