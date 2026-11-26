/**
 * Swarm 1.3.9 row 109h (code review 107 ISSUE 19): the reply builders of `studio_data_backfill {action: "answer"}`,
 * moved unchanged out of backfill-tool.ts (rows 59, 67, 71). They read the reply only and import nothing from
 * backfill-tool.ts, which re-exports `backfillAnswerResult` for its existing importers. Counts, the answer and a
 * pattern-checked mission id only, never a path (MIG 12.3).
 */
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js"
import type { RegisterWriteReason } from "../../data-store/register-write.ts"
import type { BackfillApprovalOutcome } from "../../store/mission/types.ts"

/** The reply of `backfillAnswer` (backfill-tool.ts), read by the builders below. */
export interface BackfillAnswerReply {
  answer: "yes" | "no"
  answeredAt: string
  mission?: { id: string; status: string }
  record: "valid"
  /** What the file held before this answer. */
  replaced: "absent" | "valid" | "invalid"
  /** `true` when the old (invalid) file was kept as `backfill.json.bak`. */
  bak: boolean
  history: number
  /** 1.3.9 (CONSENT B1): how the person's answer was proven. */
  proof: "chat" | "attested"
  /** 1.3.9 (RC-G, reconciliation section 1 step 3): an identical repeat yes that wrote nothing. */
  repeat: boolean
  /** 1.3.9 row 59 (DATA B5 step 7, W8): present on a first yes that carried `registerCandidates`. */
  registered?: number
  skipped?: { tooLarge: number; alreadyListed: number; unsafePath: number; registerFull: number; secretName: number }
  idRange?: { first: string; last: string }
  registerReason?: RegisterWriteReason
  scanTruncated?: true
  /** 1.3.9 row 67 (MC B2): the card step's outcome (row 68 sets it after `backfillAnswer`, yes only). */
  card?: BackfillApprovalOutcome
  sentence: string
}

/** The tool reply of `answer`: counts, the answer and a pattern-checked mission id only (no project text). */
export function backfillAnswerResult(out: BackfillAnswerReply): CallToolResult {
  // Reconciliation section 1 step 8: MC B2 sentence for the card outcome, then DATA's source clause (not on a repeat,
  // 8.3), then `answer:`, `register:` (not on a repeat) and `card:`; a recorded no gets the S5 line (3.2).
  const card = out.answer === "yes" && out.mission ? out.card : undefined
  const sentence = (card ? backfillYesSentence(out.mission!.id, card) : out.sentence) + (out.repeat ? "" : sourceClause(out))
  const text = [
    `studio_data_backfill: ${sentence}`,
    `answer: ${out.answer}; answeredAt: ${out.answeredAt}${out.mission ? `; mission: ${out.mission.id} (${out.mission.status})` : ""}; replaced: ${out.replaced}${out.bak ? "; old file kept as docs/00_register/backfill.json.bak" : ""}`,
    ...(out.registered !== undefined && !out.repeat ? [registerLine(out)] : []),
    ...(card ? [cardLine(card)] : []),
    ...(out.answer === "no" ? ["the answer is final: only the person can change it, by deleting docs/00_register/backfill.json themselves; the question is then asked again"] : []),
  ].join("\n")
  return { content: [{ type: "text", text }], structuredContent: { ok: true, tool: "studio_data_backfill", action: "answer", ...(out as unknown as Record<string, unknown>), sentence } }
}

/** MC B2 (register H5 `BACKFILL_YES_SENTENCE`): every variant keeps "tidak menyetujui misi". */
function backfillYesSentence(id: string, card: BackfillApprovalOutcome): string {
  const head = `Jawaban ya sudah dicatat untuk misi ${id}`
  const onCard = "jawaban ini tidak menyetujui misi: hanya pengguna yang menyetujuinya di kartu itu."
  switch (card.outcome) {
    case "opened":
      return `${head} (status draft). Swarm membuka kartu persetujuan ${card.request} di Mission Control; ${onCard}`
    case "open":
      return `${head} (status draft). Kartu persetujuan ${card.request} sudah terbuka di Mission Control; ${onCard}`
    case "answered":
      return `${head} (status draft). Kartu persetujuan ${card.request} sudah dijawab, jadi tidak ada kartu baru; jawaban ini tidak menyetujui misi.`
    case "not-draft":
      return `${head} (status ${card.status}); misi ini tidak lagi draf, jadi tidak ada kartu persetujuan yang dibuka, dan jawaban ini tidak menyetujui misi.`
    case "not-opened":
      return `${head} (status draft); kartu persetujuan belum terbuka. Jawaban ini tidak menyetujui misi: pengguna menyetujuinya di kartu misi.`
  }
}

/** MC B2 third line; `not-draft` with a finding is the RC-A race line (reconciliation 4.2). */
function cardLine(card: BackfillApprovalOutcome): string {
  switch (card.outcome) {
    case "opened":
      return `card: ${card.request} opened by Swarm (options approve and decline); only the person's approve on it approves the mission: tell the person, then wait for their answer`
    case "open":
      return `card: ${card.request} is already open; no second card opened: tell the person, then wait for their answer`
    case "answered":
      return `card: ${card.request} was already answered (${card.option}); no new card opened: read it with studio_mission_get {include: [requests]}`
    case "not-draft":
      return `card: none (the mission is ${card.status}; a card opens only for a draft mission)${card.finding ? `; finding ${card.finding} recorded: approved before the person's yes, without the card` : ""}`
    case "not-opened":
      return `card: not opened (${card.code}): open it yourself with studio_mission_request_decision (options approve and decline) and wait for the person's answer`
  }
}

/** DATA B5 step 7: the registered-source clause (counts and host-made ids only); empty without register fields. */
function sourceClause(out: BackfillAnswerReply): string {
  if (out.registered === undefined) return ""
  if (out.registerReason) return ` sources.md tidak diubah (${out.registerReason}); tulis baris sumbernya sendiri di bawah "## Sources".`
  const s = out.skipped
  const skipped = s ? s.tooLarge + s.alreadyListed + s.unsafePath + s.registerFull + s.secretName : 0
  return (
    (out.registered > 0 && out.idRange ? ` ${out.registered} berkas sumber sudah didaftarkan di sources.md (${out.idRange.first} sampai ${out.idRange.last}).` : "") +
    (skipped > 0 ? ` ${skipped} berkas tidak didaftarkan; rinciannya ada di skipped.` : "")
  )
}

/** DATA B5 step 7 (W8): counts and host-made ids only, never a path (MIG 12.3). */
function registerLine(out: BackfillAnswerReply): string {
  if (out.registerReason) return `register: not written (${out.registerReason})`
  const s = out.skipped!
  const range = out.idRange ? ` (${out.idRange.first}..${out.idRange.last})` : ""
  return `register: ${out.registered} added to docs/00_register/sources.md${range}; skipped: tooLarge ${s.tooLarge}, alreadyListed ${s.alreadyListed}, unsafePath ${s.unsafePath}, registerFull ${s.registerFull}, secretName ${s.secretName}${out.scanTruncated ? "; scan cut by a cap" : ""}`
}
