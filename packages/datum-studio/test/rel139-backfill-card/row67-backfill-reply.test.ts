// Swarm 1.3.9 row 67 (spec MC B2 and acceptance 11; reconciliation section 1 step 8, 3.2 S5, 4.2 race line, 8.3;
// spec DATA B5 step 7 sentence clause): the text of the studio_data_backfill answer reply.
//   MC 11   each of the five card outcomes gives exactly the B2 sentence and the B2 third line; structuredContent.card
//           carries outcome, id, option or code; every yes variant contains "tidak menyetujui misi"
//   race    not-draft with a finding: the 4.2 third line
//   DATA    the registered-source clause follows the MC sentence; omitted on a repeat (8.3), as is the register: line
//   S5      a recorded no gets the final-no third line
// Pure: backfillAnswerResult on built replies; no store, no port.
import { describe, expect, test } from "bun:test"
import { backfillAnswerResult } from "../../src/mcp-host/data/backfill-tool.ts"
import type { BackfillApprovalOutcome } from "../../src/store/mission/types.ts"

type Reply = Parameters<typeof backfillAnswerResult>[0]
type S = Record<string, any> // eslint-disable-line @typescript-eslint/no-explicit-any
const MID = "2026-11-26_backfill-67"
const AT = "2026-11-26T08:00:00Z"

function yes(card: BackfillApprovalOutcome | undefined, extra: Partial<Reply> = {}): Reply {
  return {
    answer: "yes",
    answeredAt: AT,
    mission: { id: MID, status: "draft" },
    record: "valid",
    replaced: "absent",
    bak: false,
    history: 0,
    proof: "chat",
    repeat: false,
    sentence: "placeholder",
    ...(card ? { card } : {}),
    ...extra,
  } as Reply
}
const lines = (r: Reply) => (backfillAnswerResult(r).content[0] as { text: string }).text.split("\n")
const sc = (r: Reply) => backfillAnswerResult(r).structuredContent as S
const HEAD = `studio_data_backfill: Jawaban ya sudah dicatat untuk misi ${MID}`

const FIVE: Array<[string, BackfillApprovalOutcome, string, string]> = [
  [
    "opened",
    { outcome: "opened", request: "D-1", superseded: [] },
    `${HEAD} (status draft). Swarm membuka kartu persetujuan D-1 di Mission Control; jawaban ini tidak menyetujui misi: hanya pengguna yang menyetujuinya di kartu itu.`,
    "card: D-1 opened by Swarm (options approve and decline); only the person's approve on it approves the mission: tell the person, then wait for their answer",
  ],
  [
    "open",
    { outcome: "open", request: "D-4" },
    `${HEAD} (status draft). Kartu persetujuan D-4 sudah terbuka di Mission Control; jawaban ini tidak menyetujui misi: hanya pengguna yang menyetujuinya di kartu itu.`,
    "card: D-4 is already open; no second card opened: tell the person, then wait for their answer",
  ],
  [
    "answered",
    { outcome: "answered", request: "D-1", option: "decline" },
    `${HEAD} (status draft). Kartu persetujuan D-1 sudah dijawab, jadi tidak ada kartu baru; jawaban ini tidak menyetujui misi.`,
    "card: D-1 was already answered (decline); no new card opened: read it with studio_mission_get {include: [requests]}",
  ],
  [
    "not-draft",
    { outcome: "not-draft", status: "approved" },
    `${HEAD} (status approved); misi ini tidak lagi draf, jadi tidak ada kartu persetujuan yang dibuka, dan jawaban ini tidak menyetujui misi.`,
    "card: none (the mission is approved; a card opens only for a draft mission)",
  ],
  [
    "not-opened",
    { outcome: "not-opened", code: "MISSION_HELD" },
    `${HEAD} (status draft); kartu persetujuan belum terbuka. Jawaban ini tidak menyetujui misi: pengguna menyetujuinya di kartu misi.`,
    "card: not opened (MISSION_HELD): open it yourself with studio_mission_request_decision (options approve and decline) and wait for the person's answer",
  ],
]

describe("row 67 MC 11: the five card outcomes, exact sentence and third line", () => {
  for (const [name, card, sentence, line] of FIVE) {
    test(name, () => {
      const r = yes(card)
      const t = lines(r)
      expect(t.length).toBe(3)
      expect(t[0]).toBe(sentence)
      expect(t[1]).toBe(`answer: yes; answeredAt: ${AT}; mission: ${MID} (draft); replaced: absent`)
      expect(t[2]).toBe(line)
      expect(t[0]).toContain("tidak menyetujui misi")
      expect(sc(r).card).toEqual(card)
      expect(sc(r).sentence).toBe(sentence.slice("studio_data_backfill: ".length))
    })
  }
})

describe("row 67 race and repeat (reconciliation 4.2, 8.3)", () => {
  test("not-draft with a finding: the race line names the finding", () => {
    const t = lines(yes({ outcome: "not-draft", status: "approved", finding: "F-3" }))
    expect(t[2]).toBe("card: none (the mission is approved; a card opens only for a draft mission); finding F-3 recorded: approved before the person's yes, without the card")
    expect(t[0]).toContain("tidak menyetujui misi")
  })

  test("repeat: the outcome sentence and card line unchanged, no source clause, no register line, repeat true", () => {
    const r = yes({ outcome: "open", request: "D-1" }, { repeat: true, replaced: "valid" })
    const t = lines(r)
    expect(t.length).toBe(3)
    expect(t[0]).toBe(FIVE[1]![2].replace("D-4", "D-1"))
    expect(t[2]).toBe("card: D-1 is already open; no second card opened: tell the person, then wait for their answer")
    expect(sc(r).repeat).toBe(true)
  })

  test("a yes reply without a card step (direct caller) still says it does not approve the mission", () => {
    const t = lines(yes(undefined, { sentence: "Jawaban ya sudah dicatat untuk misi X (status draft); jawaban ini tidak menyetujui misi: pengguna menyetujuinya di kartu misi." }))
    expect(t.some((l) => l.startsWith("card:"))).toBe(false)
    expect(t[0]).toContain("tidak menyetujui misi")
  })
})

describe("row 67 DATA B5 step 7: the registered-source clause and the register line", () => {
  const card: BackfillApprovalOutcome = { outcome: "opened", request: "D-1", superseded: [] }
  const zero = { tooLarge: 0, alreadyListed: 0, unsafePath: 0, registerFull: 0, secretName: 0 }

  test("registered and skipped: both clauses after the MC sentence; register line before the card line", () => {
    const t = lines(yes(card, { registered: 7, skipped: { ...zero, tooLarge: 1, secretName: 2 }, idRange: { first: "SRC-014", last: "SRC-020" } }))
    expect(t.length).toBe(4)
    expect(t[0]).toBe(`${FIVE[0]![2]} 7 berkas sumber sudah didaftarkan di sources.md (SRC-014 sampai SRC-020). 3 berkas tidak didaftarkan; rinciannya ada di skipped.`)
    expect(t[2]!.startsWith("register: 7 added to docs/00_register/sources.md (SRC-014..SRC-020)")).toBe(true)
    expect(t[3]!.startsWith("card: D-1 opened by Swarm")).toBe(true)
  })

  test("register failure: the failure clause only", () => {
    const t = lines(yes(card, { registered: 0, skipped: zero, registerReason: "register-changed" }))
    expect(t[0]).toBe(`${FIVE[0]![2]} sources.md tidak diubah (register-changed); tulis baris sumbernya sendiri di bawah "## Sources".`)
    expect(t[2]).toBe("register: not written (register-changed)")
  })

  test("nothing registered, nothing skipped: no clause", () => {
    expect(lines(yes(card, { registered: 0, skipped: zero }))[0]).toBe(FIVE[0]![2])
  })
})

describe("row 67 S5: a recorded no", () => {
  test("the no sentence stays; the third line says the answer is final and how the person undoes it; no card line", () => {
    const r = { ...yes(undefined), answer: "no", mission: undefined, sentence: "Jawaban tidak sudah dicatat; tidak ada basis data, misi atau sumber yang dibuat, dan proyek ini tidak akan ditanya lagi." } as Reply
    const t = lines(r)
    expect(t.length).toBe(3)
    expect(t[0]).toBe("studio_data_backfill: Jawaban tidak sudah dicatat; tidak ada basis data, misi atau sumber yang dibuat, dan proyek ini tidak akan ditanya lagi.")
    expect(t[2]).toBe("the answer is final: only the person can change it, by deleting docs/00_register/backfill.json themselves; the question is then asked again")
  })
})
