// 1.3.5 row IN-2 (spec 05 §2.4, SI-4, SI-5; U19 item 4, U20, C68): memory notes of kind "init", written by /init,
// replaced by key, at most 8, line <= 300, body <= 4000; a note the person edited is never replaced or removed, and
// ordinary notes, index entries and roll-ups are never read for replacement nor written. Red at BASE 47a4b2d2ee: the
// schema has no INIT_LIMITS / INIT_TEXT_PATTERN, the store refuses kind "init" (index_format) and the remember tool
// decodes kind "index" only. Synthetic inputs only; HOME is a mkdtemp folder and os.homedir is stubbed for the file.
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { Effect, Layer, Schema } from "effect"
import { AppNodeBuilder } from "@opencode-ai/core/effect/app-node-builder"
import { LayerNode } from "@opencode-ai/core/effect/layer-node"
import { LayerNodePlatform } from "@opencode-ai/core/effect/app-node-platform"
import { CrossSpawnSpawner } from "@opencode-ai/core/cross-spawn-spawner"
import { Global } from "@opencode-ai/core/global"
import { ProjectMemory } from "@opencode-ai/schema/project-memory"
import { Memory } from "../../src/memory/memory"
import { VaultMirror } from "../../src/memory/vault-mirror"
import { Provider } from "../../src/provider/provider"
import { Parameters, RememberTool } from "../../src/tool/remember"
import * as Truncate from "../../src/tool/truncate"
import { Agent } from "@/agent/agent"
import type { Tool } from "@/tool/tool"
import { InstanceStore } from "@/project/instance-store"
import { InstanceBootstrap } from "@/project/bootstrap"
import { provideTmpdirInstance } from "../fixture/fixture"
import { testEffect } from "../lib/effect"

const realHomedir = os.homedir
let home = ""
let homeSpy: ReturnType<typeof spyOn> | undefined
beforeAll(async () => {
  home = await fs.mkdtemp(path.join(os.tmpdir(), "v135in2-"))
  homeSpy = spyOn(os, "homedir").mockReturnValue(home)
})
afterAll(async () => {
  homeSpy?.mockRestore()
  await fs.rm(home, { recursive: true, force: true })
})

const providerLayer = Layer.succeed(
  Provider.Service,
  Provider.Service.of({ getProvider: () => Effect.succeed({ options: {} }) } as unknown as Provider.Interface),
)

const it = testEffect(
  AppNodeBuilder.build(
    LayerNode.group([Memory.node, CrossSpawnSpawner.node, LayerNodePlatform.filesystem, InstanceStore.node]),
    [
      [Provider.node, providerLayer],
      [
        InstanceBootstrap.node,
        Layer.succeed(InstanceBootstrap.Service, InstanceBootstrap.Service.of({ run: Effect.void })),
      ],
    ],
  ),
)

type Item = Memory.Item

/** The six v1 keys of spec 05 §2.1. */
const KEYS = ["L1", "L2-alur", "L2-infra", "L2-daya", "L2-sipil", "L2-mutu"] as const

/** One /init run: six `init` notes, the body carrying `run` so a second run is visibly new content. */
const initRun = (run: number) =>
  KEYS.map((key) => ({
    text: `[swarm-init ${key}] indeks pustaka ${key}: penunjuk jalur relatif, putaran ${run}`,
    body: `${key} | kartu 05_DOMAIN-KNOWLEDGE/X/KARTU.md | rantai RANTAI-JAMINAN.md | rumus bagian ${run} baris 10 | pemicu a, b`,
    source: "agent" as const,
    kind: "init",
  }))

/** A valid mission index entry (N8-005), as in rel128-mem-b. */
function indexEntry(n: number, date: string): Item {
  const missionId = `${date}_syn-i${String(n).padStart(2, "0")}`
  const report = `docs/${missionId}/report/report.md`
  const text = `${date} ${missionId} | hasil sintetis ${n} | triggers: k${n}, uji | ${report}`
  expect(ProjectMemory.INDEX_TEXT_PATTERN.test(text)).toBe(true)
  return {
    id: `x${String(n).padStart(5, "0")}`,
    text,
    source: "agent",
    deviceOnly: false,
    time: Date.UTC(2026, 0, 1) + n,
    body: `keputusan ${n}`,
    refs: [{ path: report }],
    kind: "index",
    missionId,
  }
}

const liveIndex = (item: Item) =>
  item.rolledInto === undefined && (item.kind === "index" || item.kind === "index_rollup")

/** 40 live index entries over three quarters plus ordinary notes and a person-edited init note. */
function personStore(): Item[] {
  const entries = Array.from({ length: 40 }, (_, i) =>
    indexEntry(i + 1, `2026-0${1 + Math.floor(i / 14)}-${String(10 + (i % 14)).padStart(2, "0")}`),
  )
  return [
    { id: "a00001", text: "selalu pakai bun, bukan npm", source: "user", deviceOnly: false, time: 1 },
    { id: "a00002", text: "folder generated jangan disentuh", source: "agent", deviceOnly: true, time: 2, body: "rinci" },
    // An ordinary note whose line looks like an init line: never read for replacement (it has no kind).
    { id: "a00003", text: "[swarm-init L1] catatan biasa milik orang", source: "user", deviceOnly: false, time: 3 },
    // The person rewrote /init's L2-daya note: it is theirs now.
    {
      id: "a00004",
      text: "[swarm-init L2-daya] versi saya sendiri",
      source: "user",
      deviceOnly: false,
      time: 4,
      kind: "init",
    },
    ...entries,
  ]
}

/** Puts `items` into the current instance's store file and returns its path (rel128-mem-b pattern). */
const seedStore = (items: readonly Item[]) =>
  Effect.gen(function* () {
    const memory = yield* Memory.Service
    const marker = `penanda-${Math.random().toString(36).slice(2)}`
    yield* memory.add({ text: marker, source: "user" })
    const dir = path.join(Global.Path.data, "memory")
    expect(dir.startsWith(realHomedir())).toBe(false)
    const target = yield* Effect.promise(async () => {
      for (const name of await fs.readdir(dir)) {
        const file = path.join(dir, name)
        if (name.endsWith(".json") && (await fs.readFile(file, "utf8")).includes(marker)) return file
      }
      throw new Error("store not found")
    })
    yield* Effect.promise(() =>
      fs.writeFile(target, JSON.stringify({ version: 2, enabled: true, items }, null, 2) + "\n", { mode: 0o600 }),
    )
    return target
  })

describe("IN-2 schema constants (SI-5)", () => {
  test("INIT_LIMITS and INIT_TEXT_PATTERN as register §15.2 fixes them", () => {
    expect(ProjectMemory.INIT_LIMITS).toEqual({ text: 300, body: 4000, entries: 8 })
    for (const key of KEYS) expect(ProjectMemory.INIT_TEXT_PATTERN.test(`[swarm-init ${key}] isi`)).toBe(true)
    for (const bad of [
      "[swarm-init L3] isi",
      "[swarm-init L2-] isi",
      "[swarm-init L2-a] isi",
      "[swarm-init L2-abcdefghijklm] isi",
      "[swarm-init L2-Daya] isi",
      "[swarm-init L1]  isi",
      "[swarm-init L1]",
      "swarm-init L1 isi",
      "x [swarm-init L1] isi",
    ])
      expect(ProjectMemory.INIT_TEXT_PATTERN.test(bad)).toBe(false)
  })

  test("no new Refusal literal and no schema annotation change (SDK unchanged)", () => {
    expect(ProjectMemory.Refusal.literals).toEqual([
      "empty",
      "long",
      "secret",
      "full",
      "body_long",
      "too_many_refs",
      "index_long",
      "index_body_long",
      "index_format",
      "index_full",
      "classified",
      "not_device_only",
      "archived",
    ])
  })
})

describe("IN-2 store: kind init", () => {
  it.live("AC-INI-3: two runs on an empty store give the same 6 ids and count 6; the second run's text wins", () =>
    provideTmpdirInstance(() =>
      Effect.gen(function* () {
        const memory = yield* Memory.Service
        const first: string[] = []
        for (const note of initRun(1)) {
          const result = yield* memory.add(note)
          expect(result.refused).toBeUndefined()
          expect(result.kept).toBeUndefined()
          first.push(result.item!.id)
        }
        const second: string[] = []
        for (const note of initRun(2)) second.push((yield* memory.add(note)).item!.id)
        expect(second).toEqual(first)
        const items = (yield* memory.get()).items
        expect(items).toHaveLength(6)
        expect(items.every((item) => item.kind === "init" && item.source === "agent")).toBe(true)
        expect(items.map((item) => item.text)).toEqual(initRun(2).map((note) => note.text))
        expect(items.map((item) => item.body)).toEqual(initRun(2).map((note) => note.body))
      }),
    ),
  )

  it.live("AC-INI-7: after two runs every ordinary note, index entry and person-edited init note is deep-equal", () =>
    provideTmpdirInstance(() =>
      Effect.gen(function* () {
        const memory = yield* Memory.Service
        const before = personStore()
        yield* seedStore(before)
        let kept: Memory.Item | undefined
        for (const run of [1, 2])
          for (const note of initRun(run)) {
            const result = yield* memory.add(note)
            expect(result.refused).toBeUndefined()
            if (note.text.startsWith("[swarm-init L2-daya]")) {
              expect(result.kept).toBe(true)
              kept = result.item
            } else expect(result.kept).toBeUndefined()
          }
        expect(kept).toEqual(before.find((item) => item.id === "a00004"))
        const items = (yield* memory.get()).items
        for (const item of before) expect(items.find((next) => next.id === item.id)).toEqual(item)
        // 5 new agent notes (L2-daya kept as the person's), no roll-up although 40 index entries are live.
        const init = items.filter((item) => item.kind === "init")
        expect(init).toHaveLength(6)
        expect(init.filter((item) => item.source === "agent")).toHaveLength(5)
        expect(items.filter(liveIndex)).toHaveLength(40)
        expect(items.some((item) => item.kind === "index_rollup")).toBe(false)
        expect(items).toHaveLength(before.length + 5)
      }),
    ),
  )

  it.live("AC-INI-7: a note the person edits in the memory view is kept on the next run", () =>
    provideTmpdirInstance(() =>
      Effect.gen(function* () {
        const memory = yield* Memory.Service
        const ids: string[] = []
        for (const note of initRun(1)) ids.push((yield* memory.add(note)).item!.id)
        const edited = yield* memory.update(ids[0]!, { text: "[swarm-init L1] peta saya, jangan diganti" })
        expect(edited.item?.source).toBe("user")
        expect(edited.item?.kind).toBe("init")
        const again = yield* memory.add(initRun(2)[0]!)
        expect(again.kept).toBe(true)
        expect(again.item).toEqual(edited.item)
        const items = (yield* memory.get()).items
        expect(items.find((item) => item.id === ids[0])).toEqual(edited.item)
        expect(items.filter((item) => item.kind === "init")).toHaveLength(6)
      }),
    ),
  )

  it.live("AC-INI-8: 9th key full, line 301 long, body 4001 body_long, no prefix index_format; store byte-equal", () =>
    provideTmpdirInstance(() =>
      Effect.gen(function* () {
        const memory = yield* Memory.Service
        for (const note of initRun(1)) expect((yield* memory.add(note)).refused).toBeUndefined()
        // Exactly at the limits is accepted (keys 7 and 8).
        const head = "[swarm-init L2-tujuh] "
        const atText = head + "t".repeat(ProjectMemory.INIT_LIMITS.text - head.length)
        expect(atText.length).toBe(300)
        expect((yield* memory.add({ text: atText, source: "agent", kind: "init" })).refused).toBeUndefined()
        const atBody = yield* memory.add({
          text: "[swarm-init L2-delapan] isi",
          body: "b".repeat(ProjectMemory.INIT_LIMITS.body),
          source: "agent",
          kind: "init",
        })
        expect(atBody.refused).toBeUndefined()
        const target = yield* Effect.promise(async () => {
          const dir = path.join(Global.Path.data, "memory")
          return path.join(dir, (await fs.readdir(dir)).find((name) => name.endsWith(".json"))!)
        })
        const snapshot = yield* Effect.promise(() => fs.readFile(target))
        const cases: [Parameters<Memory.Interface["add"]>[0], string][] = [
          [{ text: "[swarm-init L2-sembilan] isi", source: "agent", kind: "init" }, "full"],
          [{ text: "[swarm-init L1] " + "t".repeat(285), source: "agent", kind: "init" }, "long"],
          [{ text: "[swarm-init L1] isi", body: "b".repeat(4001), source: "agent", kind: "init" }, "body_long"],
          [{ text: "peta pustaka tanpa awalan", source: "agent", kind: "init" }, "index_format"],
          [{ text: "[swarm-init L3] isi", source: "agent", kind: "init" }, "index_format"],
          [{ text: "[swarm-init L1] isi", body: "api_key=sk-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", source: "agent", kind: "init" }, "secret"],
        ]
        expect(cases[1]![0].text.length).toBe(301)
        for (const [input, code] of cases) expect({ text: input.text.slice(0, 30), ...(yield* memory.add(input)) }).toEqual({
          text: input.text.slice(0, 30),
          refused: code,
        } as never)
        expect((yield* Effect.promise(() => fs.readFile(target))).equals(snapshot)).toBe(true)
        // A replacement at 8 live notes is no new note: it is accepted.
        expect((yield* memory.add({ text: "[swarm-init L2-tujuh] lebih pendek", source: "agent", kind: "init" })).refused).toBeUndefined()
        expect((yield* memory.get()).items.filter((item) => item.kind === "init")).toHaveLength(8)
      }),
    ),
  )

  it.live("AC-INI-8: with 40 live index entries plus 8 init notes no roll-up; the 41st index entry still rolls up", () =>
    provideTmpdirInstance(() =>
      Effect.gen(function* () {
        const memory = yield* Memory.Service
        const before = personStore().filter((item) => item.kind !== "init")
        yield* seedStore(before)
        const keys = [...KEYS, "L2-cadang", "L2-lagi"]
        for (const key of keys)
          expect((yield* memory.add({ text: `[swarm-init ${key}] isi`, source: "agent", kind: "init" })).refused).toBeUndefined()
        let items = (yield* memory.get()).items
        expect(items.filter((item) => item.kind === "init")).toHaveLength(8)
        expect(items.filter(liveIndex)).toHaveLength(40)
        expect(items.some((item) => item.kind === "index_rollup")).toBe(false)
        const next = indexEntry(90, "2026-11-14")
        const added = yield* memory.add({
          text: next.text,
          source: "agent",
          kind: "index",
          missionId: next.missionId,
        })
        expect(added.refused).toBeUndefined()
        items = (yield* memory.get()).items
        const rollups = items.filter((item) => item.kind === "index_rollup")
        expect(rollups).toHaveLength(1)
        expect(rollups[0]!.text.startsWith("2026-Q1 roll-up | ")).toBe(true)
        // The init notes are untouched by the roll-up.
        expect(items.filter((item) => item.kind === "init" && item.rolledInto === undefined)).toHaveLength(8)
      }),
    ),
  )

  it.live("a replacement is agent text: same id, fresh time, export flag dropped, deviceOnly OR-ed, kind kept", () =>
    provideTmpdirInstance(() =>
      Effect.gen(function* () {
        const memory = yield* Memory.Service
        const seeded: Item = {
          id: "b00001",
          text: "[swarm-init L1] lama",
          source: "agent",
          deviceOnly: true,
          vaultAllowed: true,
          time: 5,
          body: "lama",
          kind: "init",
        }
        yield* seedStore([seeded])
        const result = yield* memory.add({ text: "[swarm-init L1] baru", source: "agent", kind: "init", untrusted: true })
        expect(result.item).toMatchObject({
          id: "b00001",
          text: "[swarm-init L1] baru",
          source: "agent",
          deviceOnly: true,
          untrusted: true,
          kind: "init",
        })
        expect(result.item!.time).toBeGreaterThan(5)
        expect(result.item!.vaultAllowed).toBeUndefined()
        expect(result.item!.body).toBeUndefined()
        expect(result.item!.missionId).toBeUndefined()
      }),
    ),
  )
})

describe("IN-2 vault mirror (H-2)", () => {
  test("an init note is mirrored as an ordinary note under notes/ with the note tag", () => {
    const item: Item = {
      id: "c0ffee",
      text: "[swarm-init L1] indeks pustaka: tahap kerja ke catatan L2",
      source: "agent",
      deviceOnly: false,
      time: 1,
      kind: "init",
    }
    const out = VaultMirror.render({ key: "k", folder: "proyek", projectName: "Proyek", items: [item] })
    expect(out.notCopied).toBe(0)
    const note = out.files.find((file) => file.path.startsWith("notes/"))
    expect(note?.path).toMatch(/^notes\/swarm-init-l1-indeks-pustaka.*-c0ffee\.md$/)
    expect(note?.content).toContain("swarm-memory/note")
    expect(out.files.some((file) => file.path.startsWith("missions/"))).toBe(false)
  })
})

// ---------------------------------------------------------------------------------------------------------------------
// remember tool

const build = (tool: typeof RememberTool) =>
  Effect.gen(function* () {
    const info = yield* tool.pipe(
      Effect.provideService(
        Truncate.Service,
        Truncate.Service.of({
          output: (text: string) => Effect.succeed({ content: text, truncated: false }),
        } as unknown as Truncate.Interface),
      ),
      Effect.provideService(
        Agent.Service,
        Agent.Service.of({ get: () => Effect.succeed(undefined) } as unknown as Agent.Interface),
      ),
    )
    return yield* info.init()
  })
const ctx = () =>
  ({
    sessionID: "v135-in2-session",
    messageID: "v135-in2-message",
    callID: "",
    agent: "build",
    abort: AbortSignal.any([]),
    messages: [],
    metadata: () => Effect.void,
    ask: () => Effect.void,
    extra: {},
  }) as unknown as Tool.Context

describe("IN-2 remember tool", () => {
  test('kind accepts "index" and "init" and nothing else', () => {
    const decode = Schema.decodeUnknownSync(Parameters)
    expect(decode({ kind: "init", text: "[swarm-init L1] x" })).toEqual({ kind: "init", text: "[swarm-init L1] x" })
    expect(() => decode({ kind: "index_rollup", text: "x" })).toThrow()
    expect(() => decode({ kind: "note", text: "x" })).toThrow()
  })

  test("remember.txt says kind init is only for /init, names the line, limits, replace-by-key and kept", async () => {
    const text = await Bun.file(path.join(import.meta.dir, "../../src/tool/remember.txt")).text()
    expect(text).toContain('kind "init" only when the person ran /init')
    expect(text).toContain("[swarm-init <key>]")
    expect(text).toContain("at most 300 characters")
    expect(text).toContain("at most 8 such notes")
    expect(text).toContain("the same key replaces its note")
    expect(text).toContain("a note the person edited is kept")
    // V5-4: remember.txt grows by at most 400 B over base (2570 B at 47a4b2d2ee).
    expect(Buffer.byteLength(text)).toBeLessThanOrEqual(2570 + 400)
    for (const shape of [/\/Users\//, /ses_[0-9A-Za-z]/, /[\w.+-]+@[\w-]+\.[\w.]+/]) expect(text).not.toMatch(shape)
  })

  it.live("kind init needs no missionId, replaces by key and reports a kept note", () =>
    provideTmpdirInstance(() =>
      Effect.gen(function* () {
        const tool = yield* build(RememberTool)
        const memory = yield* Memory.Service
        const first = yield* tool.execute({ kind: "init", text: "[swarm-init L1] peta satu", body: "a" }, ctx())
        expect(first.metadata.refused).toBeUndefined()
        expect(first.output).toStartWith("Saved as note ")
        const id = first.metadata.id!
        const second = yield* tool.execute({ kind: "init", text: "[swarm-init L1] peta dua", missionId: "x" }, ctx())
        expect(second.metadata.id).toBe(id)
        let items = (yield* memory.get()).items
        expect(items).toHaveLength(1)
        expect(items[0]).toMatchObject({ id, kind: "init", text: "[swarm-init L1] peta dua", source: "agent" })
        expect(items[0]!.missionId).toBeUndefined()
        yield* memory.update(id, { text: "[swarm-init L1] punya saya" })
        const third = yield* tool.execute({ kind: "init", text: "[swarm-init L1] peta tiga" }, ctx())
        expect(third.metadata.id).toBe(id)
        expect(third.output).toStartWith("kept: the person edited this note")
        items = (yield* memory.get()).items
        expect(items[0]).toMatchObject({ id, text: "[swarm-init L1] punya saya", source: "user" })
      }),
    ),
  )

  it.live("init refusals carry init wording and store nothing; kind index still needs missionId", () =>
    provideTmpdirInstance(() =>
      Effect.gen(function* () {
        const tool = yield* build(RememberTool)
        const cases: [Record<string, unknown>, string, string][] = [
          [{ kind: "init", text: "no prefix" }, "index_format", "[swarm-init <key>]"],
          [{ kind: "init" }, "index_format", "[swarm-init <key>]"],
          [{ kind: "init", text: "[swarm-init L1] " + "x".repeat(300) }, "long", "300 characters"],
          [{ kind: "init", text: "[swarm-init L1] x", body: "b".repeat(4001) }, "body_long", "4000 characters"],
          [{ kind: "index", text: "[swarm-init L1] x" }, "index_format", "YYYY-MM-DD <mission-id>"],
        ]
        for (const [params, code, words] of cases) {
          const result = yield* tool.execute(params as never, ctx())
          expect({ params, refused: result.metadata.refused }).toEqual({ params, refused: code })
          expect(result.output).toContain(words)
        }
        expect((yield* (yield* Memory.Service).get()).items).toEqual([])
      }),
    ),
  )

  it.live("full from the store gets the init text, not the bare 'Not saved.'", () =>
    provideTmpdirInstance(() =>
      Effect.gen(function* () {
        const full = Memory.Service.of({
          add: () => Effect.succeed({ refused: "full" }),
          onDevice: () => Effect.succeed(false),
        } as unknown as Memory.Interface)
        const tool = yield* build(RememberTool.pipe(Effect.provideService(Memory.Service, full)) as typeof RememberTool)
        const result = yield* tool.execute({ kind: "init", text: "[swarm-init L2-baru] x" }, ctx())
        expect(result.metadata.refused).toBe("full")
        expect(result.output).toContain("8 init notes")
      }),
    ),
  )
})
