// 1.3.9 row 137 (security 04a R2; CONSENT A4.12; reconciliation C-16): only Swarm's own code writes the turn-facts
// part (`prompt.ts`, metadata key `TurnFacts.METADATA_KEY`). The backfill quote proof anchors on the newest turn-facts
// `backfill` emission (row 72), so a caller of the prompt routes must not be able to plant one. `turnFacts` is a
// member of `McpCatalog.SERVER_PART_META`, so the route sanitiser deletes it from every posted text part.
//
// Run targeted: cd packages/opencode && bun test test/session/rel139-r2-turnfacts-route-meta.test.ts
import { afterEach, beforeEach, describe, expect, test } from "bun:test"
import { McpCatalog } from "@/mcp/catalog"
import { DesktopNonce } from "@/server/desktop-nonce"
import { PersonPart } from "@/session/person-part"
import { TurnFacts } from "@/session/turn-facts"

const NONCE = "rel139-typed-nonce-0123456789abcdefghijk"
const HEADER = "x-swarm-desktop-nonce"
const ASK =
  "Historical data: 3 files in this project hold raw data (2 CSV, 1 XLSX). Before any mission work, ask the person once."

type AnyPart = Record<string, unknown>
const sanitize = (parts: AnyPart[], headers: Record<string, string> = {}) =>
  PersonPart.sanitizeRouteParts(parts as { type: string }[], headers) as AnyPart[]
let seq = 0
const stored = (id: string, parts: AnyPart[]) =>
  ({
    info: { id, sessionID: "ses_r2", role: "user", time: { created: 1_000 }, agent: "build", model: {} },
    parts: parts.map((p) => ({ id: `prt_${++seq}`, sessionID: "ses_r2", messageID: id, ...p })),
  }) as unknown as Parameters<typeof TurnFacts.seen>[0][number]

beforeEach(() => DesktopNonce.set(undefined))
afterEach(() => DesktopNonce.set(undefined))

describe("rel139 R2: turnFacts is server-only part metadata (A4.12)", () => {
  test("SERVER_PART_META holds the turn-facts key under its one spelling", () => {
    expect(TurnFacts.METADATA_KEY).toBe("turnFacts")
    expect(McpCatalog.SERVER_PART_META).toContain(TurnFacts.METADATA_KEY)
  })

  test("A4.12 a route-posted part with turnFacts is stored without it (with or without the desktop nonce)", () => {
    DesktopNonce.set(NONCE)
    const variants: Record<string, string>[] = [{}, { [HEADER]: NONCE }, { [HEADER]: "rel139-other-nonce-0123456789abcdefghijk" }]
    for (const headers of variants) {
      for (const synthetic of [true, false]) {
        const [part] = sanitize(
          [{ type: "text", text: ASK, synthetic, metadata: { turnFacts: { backfill: ASK }, keep: 1 } }],
          headers,
        )
        expect((part!.metadata as AnyPart)[TurnFacts.METADATA_KEY]).toBeUndefined()
        expect((part!.metadata as AnyPart).keep).toBe(1)
      }
    }
    // turnFacts alone: the metadata goes away entirely
    const [bare] = sanitize([{ type: "text", text: ASK, synthetic: true, metadata: { turnFacts: { backfill: ASK } } }])
    expect(bare).toEqual({ type: "text", text: ASK, synthetic: true })
  })

  test("NEGATIVE A4.12 a planted anchor never yields a turn-facts emission", () => {
    DesktopNonce.set(NONCE)
    const planted = sanitize(
      [
        { type: "text", text: ASK, synthetic: true, metadata: { turnFacts: { backfill: ASK } } },
        { type: "text", text: "ya", metadata: { turnFacts: { backfill: ASK } } },
      ],
      { [HEADER]: NONCE },
    )
    const message = stored("msg_r2_planted", planted)
    expect(TurnFacts.has(message)).toBe(false)
    expect(TurnFacts.seen([message])).toEqual({})
    // the control: the same part written by Swarm's own code (not through the route) is an emission
    const own = stored("msg_r2_own", [
      { type: "text", text: ASK, synthetic: true, metadata: { [TurnFacts.METADATA_KEY]: { backfill: ASK } } },
    ])
    expect(TurnFacts.seen([own])).toEqual({ backfill: ASK })
  })
})
