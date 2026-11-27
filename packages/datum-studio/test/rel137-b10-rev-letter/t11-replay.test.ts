// 1.3.7 rows 83 + 93 (B10, 02a T11, fixture t11_rev_letter; SB2 4.5 acceptance 1-4): the replay of the T11 case at
// the doc-rev-issue.ts seam (the MCP wiring of request.docRevIssue into studio_mission_request_decision is row 107, the
// close guard inside setStatus done is row 103; both are asserted here through the functions they will call).
//
// T11 (1.3.6): document 058 belongs to the closed mission `matang` (letter A issued at revision 104). The follow-up
// mission `rev-b` (parent: matang) edited it, was refused DOC_REV_PERSON_ONLY on setMeta {rev: B}, could not file the
// issue-letter request (owner-only rule) and closed at Rev A. 1.3.7: rev-b files Rev B through its parent authority,
// the person approves on the card, the letter becomes B, and rev-b closes once letter B is issued.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { newId, type SqliteStudioStore } from "../../src/store/index.ts"
import { revTargetRefusalOf } from "../../src/store/mission/rev-target.ts"
import { docRevAskText, docRevAuthority, fileDocRevAsk, withDocRevIssue, type DocRevIssueDeps, type DocRevWriter } from "../../src/mcp-host/mission/doc-rev-issue.ts"
import { closeStores, mission, openStore, PASS, seedDocument, seedOutput, seedRecord, type Tx } from "../mc5-row-close-gate/_seed.ts"

const MATANG = "2026-11-21_kajian-sa-gsp-matang"
const REV_B = "2026-11-21_kajian-sa-gsp-matang-rev-b"
let store: SqliteStudioStore
let d058 = ""
let useq = 40

function appendRevision(t: Tx, documentId: string, letter: string, issued: boolean): number {
  const cur = Number(t.get<{ n: number }>("SELECT current_revision_no AS n FROM document WHERE id = ?", [documentId])!.n)
  const v = String(t.get<{ v: string }>("SELECT template_version_id AS v FROM revision WHERE document_id = ? AND revision_no = ?", [documentId, cur])!.v)
  const id = newId()
  t.run(
    `INSERT INTO revision (id, document_id, revision_no, parent_revision_no, template_version_id, snapshot, snapshot_sha256, input_sha256, doc_rev, change_what, change_why, change_impact, release_status, created_by, time_created)
     VALUES (?, ?, ?, ?, ?, '{}', ?, ?, ?, 'w', 'y', 'i', ?, 'swarm', ?)`,
    [id, documentId, cur + 1, cur, v, "d".repeat(64), "e".repeat(64), letter, issued ? "PASS" : "PENDING", Date.now() + cur],
  )
  t.run("UPDATE document SET current_revision_no = ? WHERE id = ?", [cur + 1, documentId])
  if (issued) seedRecord(t, seedOutput(t, "/nonexistent", { documentId, revisionId: id }, { format: "PDF", file: false }), { revisionId: id }, PASS)
  return cur + 1
}
const letterOf = (documentId: string) =>
  store.transaction(async (t) => t.get<{ l: string }>("SELECT r.doc_rev AS l FROM document d JOIN revision r ON r.document_id = d.id AND r.revision_no = d.current_revision_no WHERE d.id = ?", [documentId])!.l)
const guard = (m: string) => store.transaction(async (t) => revTargetRefusalOf(t, m))
const ask = (letter: string) => store.transaction(async (t) => fileDocRevAsk(t, store.missions, REV_B, { letter }))

const logs: Array<{ level: string; message: string }> = []
const log: DocRevIssueDeps["log"] = (level, _s, message) => void logs.push({ level, message })
const calls: Array<Parameters<DocRevWriter>[0]> = []
/** Stands in for the person's structure write (rv4-doc-rev-host.test.ts runs the real one): one revision of the new letter. */
const write: DocRevWriter = async (input) => {
  calls.push(input)
  return { revisionNo: await store.transaction(async (t) => appendRevision(t, input.documentId, input.to, false)) }
}
function answer(request: string, a: { option: string; by: "user" | "controller"; attested: boolean; via?: string }) {
  const decisionId = a.by === "user" ? `U${++useq}` : `C${++useq}`
  const session = a.attested ? { agentId: "mission-control", attested: true } : { agentId: "swarm" }
  return withDocRevIssue({ store, log, write }, { mission: REV_B, request, by: a.by, via: a.via, session, dryRun: false }, async () =>
    store.transaction(async (t) => store.missions.answerDecision(t, REV_B, request, { option: a.option, by: a.by, decisionId, via: a.via ?? session.agentId, attested: a.attested }, { attested: a.attested })),
  )
}
async function refusalCode(p: Promise<unknown>): Promise<string> {
  try {
    await p
  } catch (e) {
    return String((e as { code?: unknown }).code)
  }
  throw new Error("expected a refusal")
}

beforeAll(async () => {
  store = await openStore("rel137-b10-t11-replay", false)
  await mission(store, MATANG, ["1"])
  d058 = await store.transaction(async (t) => {
    const d = seedDocument(t, { mission: MATANG, docKey: "row-1-kajian-sa-gsp", revs: 1, revisionNo: 103 })
    appendRevision(t, d.documentId, "A", true)
    return d.documentId
  })
  // matang closes at Rev A, as in T11
  await store.transaction(async (t) => void store.missions.updateRows(t, MATANG, [{ id: "1", status: "done" as const, note: "kajian rendered and verified at Rev A" }]))
  await store.transaction(async (t) => void store.missions.setStatus(t, MATANG, "done"))
  // the follow-up mission of the same document (B3 create with parent)
  await mission(store, REV_B, ["1"])
  await store.transaction(async (t) => void t.run("UPDATE mission SET parent_id = ? WHERE id = ?", [MATANG, REV_B]))
})
afterAll(async () => {
  await closeStores()
})

describe("T11 replay (rows 83 + 93)", () => {
  test("extension mission rev-b files Rev B, the person approves, the letter becomes B, rev-b closes once B is issued", async () => {
    expect(await letterOf(d058)).toBe("A")
    expect(await store.transaction(async (t) => docRevAuthority(t, REV_B, d058))).toBe("parent")

    // 1. "naikkan ke Rev B": the shorthand finds 058 through the parent link, files A -> B, target B (one tx)
    const filed = await ask("B")
    expect(filed).toMatchObject({ filed: true, documentId: d058, from: "A", to: "B", targetRev: "B" })
    const req = filed.request!.id
    expect(docRevAskText(filed)).toBe(`Revision letter B asked: opened ${req} (document ${d058}, A -> B); the person answers it on the card; target Rev B`)
    // a replayed message reuses it
    expect(await ask("B")).toMatchObject({ filed: true, reused: true, request: { id: req } })

    // 2. close refused while the request is open
    expect((await guard(REV_B))?.details).toMatchObject({ reason: "request-open", request: req, document: d058 })

    // 3. neither the controller nor a chat answer changes the letter
    expect(await refusalCode(answer(req, { option: "approve", by: "controller", attested: false }))).toBe("DOC_REV_PERSON_ONLY")
    expect(await refusalCode(answer(req, { option: "approve", by: "user", attested: false, via: "chat" }))).toBe("DOC_REV_PERSON_ONLY")
    expect(await letterOf(d058)).toBe("A")
    expect(calls).toHaveLength(0)

    // 4. the person approves on the card (attested Mission Control session): letter B is written from rev-b's request
    const out = await answer(req, { option: "approve", by: "user", attested: true })
    expect(out.docRevIssue).toMatchObject({ outcome: "written", documentId: d058, from: "A", to: "B" })
    expect(calls).toEqual([expect.objectContaining({ documentId: d058, from: "A", to: "B", mission: REV_B })])
    expect(await letterOf(d058)).toBe("B")

    // 5. not closable until letter B is issued (Final, release PASS); then it closes
    expect((await guard(REV_B))?.details).toMatchObject({ reason: "not-issued" })
    await store.transaction(async (t) => void appendRevision(t, d058, "B", true))
    expect(await guard(REV_B)).toBeNull()
    await store.transaction(async (t) => void store.missions.updateRows(t, REV_B, [{ id: "1", status: "done" as const, note: "Rev B rendered and verified, release PASS" }]))
    const closed = await store.transaction(async (t) => store.missions.setStatus(t, REV_B, "done"))
    expect(closed.to).toBe("done")
  })
})
