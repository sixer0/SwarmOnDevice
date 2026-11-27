/**
 * 1.3.7 row 123 (C73): the done-gate merge check, moved out of mission-tools.ts so that deliverables.ts (mayClose,
 * SR-9) and mission-tools.ts (update_row) share it without importing each other (the cycle broke module init order:
 * next-call.ts AUTONOMOUS_DECISION_SHAPE TDZ).
 */
import type { MissionStore, StoreError, StoreTx } from "../../store/index.ts"
import type { RowPatch } from "../../store/mission/types.ts"
import { ROW_TRANSITIONS, WORK_REPORT_CONTRACT_KIND } from "../../store/mission/mission-store.ts"
import { ROW_DELIVERABLE_KEY } from "../../store/mission/output-gate.ts"
import { parseRowOutput } from "../../store/mission/output-target.ts"
import { docRevAuthority, resolveMissionDocKey } from "../../store/mission/doc-authority.ts"
import { chapterIncompleteError, mergeCheck, mergeCheckTrigger } from "../verify/merge-check.ts"

/**
 * 1.3.7 row 146 (spec A 4.3 as amended by RC-6, gap G-1): the merge check (row 44) at the done gate. The store cannot
 * import mcp-host (SB1 2.1 layering), so the check runs here, in the same write transaction, just before
 * `M.updateRows`. `update_row` is the only path that moves a mission row to `done` (a work report moves a row at most
 * to needs-review, `applyReport`; children close their own status only), so this is the hook.
 *
 * Applies to a patch with `status: "done"` whose row may go done now (running or needs-review; other moves are left to
 * the store's STATUS_TRANSITION) and whose `checks` (the patch's `set.checks` when given, else the stored field) hold the
 * token `merge-check`. The documents checked are those bound to the row: docKey `row-<R>-<name>` of this mission
 * (output-gate.ts §7.1) and the F2/F3 document targets of its `output` that resolve under this mission's authority;
 * each at its current revision snapshot (`{doc, numbering}`; a v2 snapshot carries the composed v1 `doc`). A row
 * with no bound document is not checked. Returns the refusal per patch (CHAPTER_INCOMPLETE, details.chapters).
 */
export function mergeCheckRefusals(tx: StoreTx, M: MissionStore, mission: string, patches: readonly RowPatch[]): Map<RowPatch, StoreError> {
  const out = new Map<RowPatch, StoreError>()
  const done = patches.filter((p) => p?.status === "done")
  if (done.length === 0) return out
  const got = M.get(mission, tx)
  if (!got) return out
  for (const p of done) {
    const row = (got.mission.rows ?? []).find((r) => r.id === p.id)
    if (!row || !ROW_TRANSITIONS[row.status].includes("done")) continue
    const set = (p.set ?? {}) as { checks?: string; output?: string }
    const trigger = mergeCheckTrigger(set.checks ?? row.checks)
    if (!trigger.mergeCheck) continue
    for (const snapshot of rowDocumentSnapshots(tx, mission, row.id, set.output ?? row.output)) {
      const r = mergeCheck(snapshot, { closingChapters: trigger.closingChapters })
      if (r.ok) continue
      out.set(p, chapterIncompleteError(r.chapters))
      break
    }
  }
  return out
}

/** Current revision snapshots of the documents bound to a row (row 146), parsed; an unreadable snapshot is skipped. */
function rowDocumentSnapshots(tx: StoreTx, mission: string, rowId: string, output: string | undefined): unknown[] {
  const ids = tx
    .all<{ id: string; mission_doc_key: string }>(
      "SELECT id, mission_doc_key FROM document WHERE mission_folder = ? AND archived = 0 AND (contract_kind IS NULL OR contract_kind <> ?) AND mission_doc_key LIKE 'row-%' ORDER BY mission_doc_key, id",
      [mission, WORK_REPORT_CONTRACT_KIND],
    )
    .filter((d) => ROW_DELIVERABLE_KEY.exec(d.mission_doc_key)?.[1] === rowId)
    .map((d) => d.id)
  // Paths (F1) are not documents, so the absolute-path form (projectDir) is not needed here.
  const targets = typeof output === "string" ? parseRowOutput(output, mission, rowId) : []
  for (const t of targets) {
    // 1.3.9 row 139 (PV09 B3): an F2W target is the row's own work report, not a delivered document; not merge-checked.
    if (t.kind !== "document" || t.form === "F2W") continue
    const id = typeof t.docKey === "string" ? resolveMissionDocKey(tx, mission, t.docKey)?.documentId : typeof t.documentId === "string" && docRevAuthority(tx, mission, t.documentId) !== null ? t.documentId : undefined
    if (id !== undefined && !ids.includes(id)) ids.push(id)
  }
  return ids.flatMap((id) => {
    const rev = tx.get<{ snapshot: string }>("SELECT r.snapshot FROM document d JOIN revision r ON r.document_id = d.id AND r.revision_no = d.current_revision_no WHERE d.id = ?", [id])
    if (!rev) return []
    try {
      return [JSON.parse(rev.snapshot) as unknown]
    } catch {
      return []
    }
  })
}
