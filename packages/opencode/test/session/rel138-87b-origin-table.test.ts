// 1.3.8 row 87b (H138-11 R-08 / R-16; spec SEC 5.1-5.3 and 9 "Row 87"; sources research/01e S1-S18): one table row
// per app-made or other message source. Each row says how the source writes its parts (through a prompt route, with or
// without this launch's desktop nonce, or in-process), what it writes, and where in the code it writes it (a source
// pin, so the table breaks when a writer changes). The check: only S17 (the person typing in the Swarm window) is
// typed-capable, i.e. accepted by the chat-quote proof; every other source is excluded. S12 (compaction replay) only
// carries a typed mark it copied from an S17 part, and then names the original message. The sync replay route (row 86c)
// is an extra row: it passes the route sanitiser with no headers, so it never types.
//
// Run targeted: cd packages/opencode && bun test test/session/rel138-87b-origin-table.test.ts
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import path from "node:path"
import { McpCatalog } from "@/mcp/catalog"
import { DesktopNonce } from "@/server/desktop-nonce"
import { PersonPart } from "@/session/person-part"
import { SessionTools } from "@/session/tools"

const NONCE = "rel138-87b-nonce-0123456789abcdefghijklm"
const HEADER = DesktopNonce.HEADER
const TYPED = McpCatalog.PERSON_TYPED_META
const ROOT = path.resolve(import.meta.dir, "../../..") // packages/

type AnyPart = Record<string, unknown>
// how the source's parts reach storage
type Path =
  | "route+nonce" // APP funnel (server-compat.ts prompt/command): sanitiser with the launch's nonce
  | "route" // a prompt route without the nonce (Office P6, CLI/ACP/GitHub, a shell holding the password)
  | "in-process" // OC code writing parts directly: never passes the sanitiser
type Pin = { file: string; has?: RegExp | string; lacks?: string[] }
type Row = { id: string; name: string; path: Path; parts: AnyPart[]; typed: boolean; pins: Pin[] }

// The person's words; every row quotes them so a row passes only when the proof accepts the part, not the text.
const WORDS = "Setujui opsi revisi untuk bab tiga sekarang."
const QUOTE = "opsi revisi untuk bab tiga"
const text = (extra: AnyPart = {}) => ({ type: "text", text: WORDS, ...extra })

const TABLE: Row[] = [
  {
    id: "S1",
    name: "MC answer prompt",
    path: "route+nonce",
    parts: [text({ metadata: { swarmAppOrigin: "mc-answer" } })],
    typed: false,
    pins: [
      { file: "app/src/pages/session/swarm/mission-command-model.ts", has: '.prompt(text, "mc-answer")' },
      { file: "app/src/pages/session/swarm/mission-command-model.ts", has: "metadata: { [APP_ORIGIN_META]: origin }" },
    ],
  },
  {
    id: "S2",
    name: "MC instruction prompt",
    path: "route+nonce",
    parts: [text({ text: `Mission control instruction for mission m1: ${WORDS}`, metadata: { swarmAppOrigin: "mc-instruction" } })],
    typed: false,
    pins: [{ file: "app/src/pages/session/swarm/mission-command-model.ts", has: '"mc-instruction")' }],
  },
  {
    id: "S3",
    name: "Shell re-run (one synthetic text part)",
    path: "in-process",
    parts: [text({ synthetic: true })],
    typed: false,
    pins: [{ file: "opencode/src/session/prompt.ts", has: /The following tool was executed by the user",\s*synthetic: true/ }],
  },
  {
    id: "S4",
    name: "Late answer",
    path: "in-process",
    parts: [text({ metadata: { lateAnswer: true } })],
    typed: false,
    pins: [{ file: "opencode/src/session/late-answer.ts", has: "metadata: { lateAnswer: true }" }],
  },
  {
    id: "S5",
    name: "Autonomy run report",
    path: "in-process",
    parts: [text({ ignored: true, metadata: { autonomyReport: true } })],
    typed: false,
    pins: [{ file: "opencode/src/session/autonomy-report.ts", has: /ignored: true,\s*metadata: \{ autonomyReport: true \}/ }],
  },
  {
    id: "S6",
    name: "Background-task result injected into parent",
    path: "in-process",
    parts: [text({ synthetic: true })],
    typed: false,
    pins: [{ file: "opencode/src/tool/task.ts", has: /type: "text",\s*synthetic: true,\s*text: renderTaskOutput/ }],
  },
  {
    id: "S7",
    name: "Subagent brief (child session, agent-written, no mark)",
    path: "in-process",
    parts: [text({ text: `The person said: ${WORDS}` })],
    typed: false,
    // the brief has no mark; the quote reader also refuses any session with a parent
    pins: [{ file: "opencode/src/session/tools.ts", has: "input.session.parentID ||" }],
  },
  {
    id: "S8",
    name: "Plan approval switch",
    path: "in-process",
    parts: [text({ synthetic: true })],
    typed: false,
    pins: [{ file: "opencode/src/tool/plan.ts", has: /Execute the plan`,\s*synthetic: true/ }],
  },
  {
    id: "S9",
    name: "Task-command summary",
    path: "in-process",
    parts: [text({ synthetic: true })],
    typed: false,
    pins: [{ file: "opencode/src/session/prompt.ts", has: /continue with your task\.",\s*synthetic: true/ }],
  },
  {
    id: "S10",
    name: "Loop-guard nudges",
    path: "in-process",
    parts: [text({ synthetic: true, metadata: { empty_step_continue: true } }), text({ synthetic: true, metadata: { text_call_correction: true } })],
    typed: false,
    pins: [{ file: "opencode/src/session/prompt.ts", has: /metadata: \{ \[mark\]: true \},\s*synthetic: true/ }],
  },
  {
    id: "S11",
    name: "Auto-compaction continue",
    path: "in-process",
    parts: [text({ synthetic: true, metadata: { compaction_continue: true } })],
    typed: false,
    pins: [{ file: "opencode/src/session/compaction.ts", has: /metadata: \{ compaction_continue: true \},\s*synthetic: true/ }],
  },
  {
    id: "S12",
    name: "Compaction replay of an unmarked (pre-1.3.8 or untyped) person message",
    path: "in-process",
    parts: [text({ metadata: { swarmReplayOf: { messageID: "msg_orig", time: 1_000 } } })],
    typed: false,
    pins: [
      { file: "opencode/src/session/compaction.ts", has: "...part.metadata," },
      { file: "opencode/src/session/compaction.ts", has: "[McpCatalog.CHAT_QUOTE_REPLAY_OF]: part.metadata?.[McpCatalog.CHAT_QUOTE_REPLAY_OF] ??" },
    ],
  },
  {
    id: "S13",
    name: "Plan-mode / build-switch reminders",
    path: "in-process",
    parts: [text({ synthetic: true })],
    typed: false,
    pins: [{ file: "opencode/src/session/reminders.ts", has: "synthetic: true" }],
  },
  {
    id: "S14",
    name: "Slash command template (server marks it after the sanitiser)",
    path: "in-process",
    parts: [text({ metadata: { command: "review", arguments: "bab tiga" } })],
    typed: false,
    pins: [
      { file: "opencode/src/session/prompt.ts", has: "metadata: { ...part.metadata, command: input.command, arguments: input.arguments }" },
    ],
  },
  {
    id: "S15",
    name: "Comment note appended to the person's send",
    path: "route+nonce",
    parts: [text({ synthetic: true, metadata: { comment: "c" } })],
    typed: false,
    pins: [{ file: "app/src/components/prompt-input/build-request-parts.ts", has: /formatCommentNote\([^)]*\),\s*synthetic: true/ }],
  },
  {
    id: "S16",
    name: "Office add-in turn (P6: context part + typed instruction, no nonce)",
    path: "route",
    parts: [text({ metadata: { swarmAppOrigin: "office-context" } }), text()],
    typed: false,
    pins: [
      { file: "desktop/src/main/office-bridge/upstream.ts", has: 'const OFFICE_CONTEXT_ORIGIN = "office-context"' },
      { file: "desktop/src/main/office-bridge/upstream.ts", has: "index === 0 && admission.parts.length === 2" },
    ],
  },
  {
    id: "S17",
    name: "Person typing in the Swarm window (composer, follow-up, tell)",
    path: "route+nonce",
    parts: [text()],
    typed: true,
    pins: [{ file: "app/src/utils/server-compat.ts", has: "{ headers: nonceHeader(await desktopNonce()) }" }],
  },
  {
    id: "S18",
    name: "Other clients of the routes (CLI run, ACP, GitHub, v2 server)",
    path: "route",
    parts: [text()],
    typed: false,
    pins: ["opencode/src/cli/cmd/run.ts", "opencode/src/acp/service.ts", "opencode/src/cli/cmd/github.handler.ts", "server/src/handlers/session.ts"].map(
      (file) => ({ file, lacks: [HEADER, "DesktopNonce", TYPED, "PERSON_TYPED_META"] }),
    ),
  },
]

const read = (file: string) => readFileSync(path.join(ROOT, file), "utf8")
const store = (row: Row) =>
  row.path === "in-process"
    ? row.parts
    : (PersonPart.sanitizeRouteParts(row.parts as { type: string }[], row.path === "route+nonce" ? { [HEADER]: NONCE } : {}) as AnyPart[])
const message = (id: string, time: number, parts: AnyPart[]) => ({
  info: { id, sessionID: "ses_87b", role: "user", time: { created: time }, agent: "build", model: {} },
  parts: parts.map((p, i): AnyPart => ({ id: `prt_${id}_${i}`, sessionID: "ses_87b", messageID: id, ...p })),
})
const proof = (msgs: unknown[]) => SessionTools.chatQuoteProof(msgs as Parameters<typeof SessionTools.chatQuoteProof>[0], QUOTE)
const personPart = (part: AnyPart) =>
  PersonPart.personPart({ id: "prt_x", sessionID: "ses_87b", messageID: "msg_x", ...part } as Parameters<typeof PersonPart.personPart>[0], {
    requireTyped: true,
  })

beforeEach(() => DesktopNonce.set(NONCE))
afterEach(() => DesktopNonce.set(undefined))

describe("rel138 87b: per-source origin table (01e S1-S18)", () => {
  test("the table has exactly one row per source S1-S18, and S17 is the only typed-capable source", () => {
    expect(TABLE.map((r) => r.id)).toEqual(Array.from({ length: 18 }, (_, i) => `S${i + 1}`))
    expect(TABLE.filter((r) => r.typed).map((r) => r.id)).toEqual(["S17"])
  })

  for (const row of TABLE) {
    test(`${row.id} ${row.name}: ${row.typed ? "typed-capable" : "excluded"} (${row.path})`, () => {
      // the writer still writes what the row says
      for (const pin of row.pins) {
        const src = read(pin.file)
        if (typeof pin.has === "string") expect(src.includes(pin.has)).toBe(true)
        else if (pin.has) expect(src).toMatch(pin.has)
        for (const word of pin.lacks ?? []) expect(src.includes(word)).toBe(false)
      }
      const stored = store(row)
      const typedParts = stored.filter((p) => (p.metadata as AnyPart | undefined)?.[TYPED] === true)
      expect(typedParts.length > 0).toBe(row.typed)
      expect(stored.some(personPart)).toBe(row.typed)
      const got = proof([message(`msg_${row.id}`, 5_000, stored)])
      if (row.typed) expect(got).toMatchObject({ messageID: `msg_${row.id}`, time: 5_000 })
      else expect(got).toBeUndefined()
    })
  }

  test("an excluded source stays excluded even when it forges the typed mark (route strips it; in-process marks win)", () => {
    for (const row of TABLE.filter((r) => !r.typed)) {
      const forged: Row = { ...row, parts: row.parts.map((p) => ({ ...p, metadata: { ...(p.metadata as AnyPart), [TYPED]: true } })) }
      const stored = store(forged)
      // a route without the nonce drops the mark; app origin, synthetic, ignored, lateAnswer, command still exclude
      const excludedByMark = row.parts.every(
        (p) =>
          p.synthetic === true ||
          p.ignored === true ||
          (p.metadata as AnyPart | undefined)?.lateAnswer === true ||
          (p.metadata as AnyPart | undefined)?.command !== undefined ||
          typeof (p.metadata as AnyPart | undefined)?.swarmAppOrigin === "string",
      )
      if (row.path !== "in-process" || excludedByMark) expect(proof([message(`msg_f${row.id}`, 6_000, stored)])).toBeUndefined()
    }
  })

  test("S12 carries the typed mark only when copied from an S17 part, and the proof names the original message", () => {
    const original = message("msg_s17", 1_000, store(TABLE.find((r) => r.id === "S17")!))
    const copied = original.parts[0]!.metadata as AnyPart
    expect(copied).toEqual({ [TYPED]: true })
    const replay = message("msg_s12", 9_000, [text({ metadata: { ...copied, swarmReplayOf: { messageID: "msg_s17", time: 1_000 } } })])
    expect(proof([replay])).toMatchObject({ messageID: "msg_s17", time: 1_000 })
  })

  test("sync replay (row 86c) passes the route sanitiser with no headers: never typed, forged marks stripped", () => {
    const src = read("opencode/src/server/routes/instance/httpapi/handlers/sync.ts")
    expect(src.includes("PersonPart.sanitizeRouteParts([part as { readonly type: string }], {})")).toBe(true)
    const [clean] = PersonPart.sanitizeRouteParts(
      [text({ metadata: { [TYPED]: true, swarmReplayOf: { messageID: "msg_x", time: 1 }, swarmAppOrigin: "nope" } })] as { type: string }[],
      {},
    ) as AnyPart[]
    expect(clean!.metadata).toBeUndefined()
    expect(proof([message("msg_sync", 7_000, [clean!])])).toBeUndefined()
  })
})
