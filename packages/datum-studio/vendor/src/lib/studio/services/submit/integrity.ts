/**
 * Cek rekonstruksi revisi v2 di DALAM transaksi sebelum commit (D-258, F-070; FIX-S).
 *
 * Satu fungsi untuk SEMUA jalur tulis v2: kiriman dokumen/bab/slot (SR-13
 * `applyInLock`) dan sunting R14/R16/R06 (SR-14 `commitV2Revision`). Sesudah baris
 * M14-M17 ditulis, baris DIBACA BALIK (`readRows`), konten v2 dibangun ulang
 * (`rebuildSource`, aturan sama dengan `verifyReconstruction` SR-10) lalu dikomposisi
 * ulang oleh recomposer compose (prevRows = baris tersimpan, sama dengan pembaca
 * revisi). sha256 hasilnya wajib = `snapshotSha256` yang akan disimpan, dan pid/alamat/
 * label blok bab wajib sama. Tidak cocok = `StructureIntegrityError` (500, transaksi
 * dibatalkan): revisi yang tidak dapat direkonstruksi (mis. pid `F:cover` snapshot
 * `slot-cover` vs baris `b-…`) tidak pernah tercatat.
 */
import type { NormDocSnapshotV2, StudioDocV2Resolved } from "../../contract";
import { composeRecomposer } from "../compose/register";
import { canonicalSha256 } from "../revisions/canonical";
import { readRows, rebuildSource, StructureIntegrityError, type StructureDb, type StructureRows } from "../structure";

export interface ReconstructionGuardInput {
  revisionId: string;
  /** Snapshot yang ditulis ke `StudioRevision.snapshot`. */
  snapshot: NormDocSnapshotV2;
  /** `StudioRevision.snapshotSha256` yang ditulis. */
  snapshotSha256: string;
}

export interface ReconstructionGuardContext {
  correlationId: string;
  documentId: string;
  revisionNo: number;
  /** Asal tulis (`submit chapter`, `revision pid:…`), untuk detail galat. */
  origin: string;
}

function blockMismatches(stored: NormDocSnapshotV2, rows: StructureRows): string[] {
  const out: string[] = [];
  const byPid = new Map(stored.blocks.map((b) => [b.pid ?? b.blockId, b]));
  for (const r of rows.blocks) {
    if (r.chapterKey === null) continue;
    const b = byPid.get(r.pid);
    if (!b) out.push(`pid ${r.pid} (${r.address}) absent from snapshot.blocks`);
    else if (b.address !== r.address) out.push(`pid ${r.pid}: address ${r.address} != snapshot ${b.address}`);
    else if ((b.artifactLabel ?? null) !== r.artifactLabel) out.push(`pid ${r.pid}: label ${r.artifactLabel ?? "-"} != snapshot ${b.artifactLabel ?? "-"}`);
  }
  return out;
}

/** Swarm 1.3.5 row 26 (T-14): at most this many differing blocks are reported. */
const DIFFERING_BLOCKS_MAX = 20;

interface DifferingBlock {
  pid: string;
  address: string | null;
  type: string;
  slotKey: string | null;
}

/**
 * Swarm 1.3.5 row 26 (T-14): blocks (front blocks included) whose `contentSha256` differs between the snapshot being
 * stored and the recomposed one, or that exist on one side only, in snapshot order then rebuilt-only ones. Names
 * only (pid, address, type, slotKey): no content, so the list is safe in a response body and a log line.
 */
function differingBlocks(stored: NormDocSnapshotV2, rebuilt: NormDocSnapshotV2): DifferingBlock[] {
  const key = (b: NormDocSnapshotV2["blocks"][number]) => b.pid ?? b.blockId;
  const named = (b: NormDocSnapshotV2["blocks"][number]): DifferingBlock => ({ pid: key(b), address: b.address, type: b.type, slotKey: b.slotKey ?? null });
  const after = new Map(rebuilt.blocks.map((b) => [key(b), b]));
  const out: DifferingBlock[] = [];
  for (const b of stored.blocks) {
    const r = after.get(key(b));
    if (!r || r.contentSha256 !== b.contentSha256) out.push(named(b));
    after.delete(key(b));
  }
  for (const r of after.values()) out.push(named(r));
  return out.slice(0, DIFFERING_BLOCKS_MAX);
}

/** Lempar `StructureIntegrityError` bila revisi yang baru ditulis tidak terekonstruksi persis dari barisnya. */
export async function assertRevisionReconstructs(db: StructureDb, input: ReconstructionGuardInput, ctx: ReconstructionGuardContext): Promise<void> {
  const rows = await readRows(input.revisionId, db);
  const envelope = { ...input.snapshot.source } as StudioDocV2Resolved;
  const emptySections = envelope.sections !== undefined ? "object" : "omit";
  delete (envelope as { sections?: unknown }).sections;
  const source = rebuildSource(envelope, rows, { emptySections });
  // Row 26: resolved per call (cheap: builds a closure) so a recomposer wrapped after first import reaches the guard.
  const rebuilt = await composeRecomposer()({ revisionId: input.revisionId, source, stored: input.snapshot, rows });
  const actualSha256 = canonicalSha256(rebuilt);
  const mismatches = blockMismatches(input.snapshot, rows);
  if (actualSha256 === input.snapshotSha256 && mismatches.length === 0) return;
  const differing = differingBlocks(input.snapshot, rebuilt);
  const first = differing[0];
  const named = first ? `: block ${first.address} (${first.type}) differs` : "";
  throw new StructureIntegrityError(`new revision does not reconstruct from its structure rows; write refused (D-258)${named}`, {
    origin: ctx.origin,
    documentId: ctx.documentId,
    revisionId: input.revisionId,
    revisionNo: ctx.revisionNo,
    expectedSha256: input.snapshotSha256,
    actualSha256,
    blockMismatches: mismatches.slice(0, 20),
    differingBlocks: differing,
    correlationId: ctx.correlationId,
  });
}
