// 1.3.7 row 93 (B10, spec B sync-revision 4.2 and 4.3; SEC R-13, R-01; register RC-15): who may raise the issue-letter
// request (`doc_rev_issue`) of a document, and the `docRevIssue` shorthand that builds it.
//
// 1.3.6 refused a request from any mission but the document's owner (doc-rev-issue.ts request time and apply time). Row
// 93 widens both to `docRevAuthority` (owner, linked through mission_document, or a child of the owner through
// mission.parent_id) and keeps the person-only rule: only an attested `by: user` approve writes the letter; a controller
// answer and a chat answer never do. The shorthand (`fileDocRevAsk`) files the fixed-template request and sets the
// mission's target letter in the same tx, only when a request was filed or reused (R-13).
//
// Named negatives (R-17, red first): b10_unrelated_mission_refused_at_request, b10_unrelated_mission_shorthand_refused,
// b10_unrelated_mission_refused_at_apply, b10_controller_answer_cannot_change_letter, b10_chat_answer_cannot_change_letter,
// b10_document_ambiguous_sets_no_target, b10_replayed_message_reuses_request.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { newId, type SqliteStudioStore } from "../../src/store/index.ts"
import { revTargetRefusalOf } from "../../src/store/mission/rev-target.ts"
import * as line from "../../src/store/mission/doc-rev-line.ts"
import {
  checkDocRevIssueRequest,
  docRevAskText,
  docRevAuthority,
  docRevIssueContext,
  docRevIssueOf,
  expandDocRevAsk,
  fileDocRevAsk,
  withDocRevIssue,
  type DocRevIssueDeps,
  type DocRevWriter,
} from "../../src/mcp-host/mission/doc-rev-issue.ts"
import { MissionToolError } from "../../src/mcp-host/mission/tool-result.ts"
import { closeStores, mission, openStore, PASS, seedDocument, seedOutput, seedRecord, type Tx } from "../mc5-row-close-gate/_seed.ts"

const OWNER = "2026-11-23_b10-owner"
const CHILD = "2026-11-23_b10-owner-rev-b"
const LINKED = "2026-11-23_b10-linked"
const OTHER = "2026-11-23_b10-unrelated"
const OPTIONS = [
  { id: "approve", label: "Setujui Rev B", consequence: "huruf terbit naik ke B" },
  { id: "decline", label: "Tetap Rev A", consequence: "huruf tetap A" },
]
let store: SqliteStudioStore
let dseq = 0
let useq = 100
let dreq = 0

/** One revision of `letter` appended as the current one; Final + PASS when `issued`. */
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

/** A document of `owner` with letter A issued (Final, release PASS) at revision 104 unless `issued: false`. */
async function docA(owner = OWNER, o: { issued?: boolean; contractKind?: string } = {}): Promise<string> {
  return store.transaction(async (t) => {
    const d = seedDocument(t, { mission: owner, docKey: `row-1-kajian-${++dseq}`, revs: 1, revisionNo: 103, contractKind: o.contractKind })
    appendRevision(t, d.documentId, "A", o.issued !== false)
    return d.documentId
  })
}
const link = (m: string, documentId: string) =>
  store.transaction(async (t) => {
    const n = Number(t.get<{ n: number }>("SELECT current_revision_no AS n FROM document WHERE id = ?", [documentId])!.n)
    t.run("INSERT INTO mission_document (mission_id, document_id, revision_no, time_linked) VALUES (?, ?, ?, ?)", [m, documentId, n, Date.now()])
  })
async function newMission(id: string, parent?: string) {
  await mission(store, id, ["1"])
  if (parent) await store.transaction(async (t) => void t.run("UPDATE mission SET parent_id = ? WHERE id = ?", [parent, id]))
}
const targetOf = (m: string) => store.transaction(async (t) => t.get<{ target_rev: string | null }>("SELECT target_rev FROM mission WHERE id = ?", [m])?.target_rev ?? null)
const openIssueRequests = (m: string) =>
  store.transaction(async (t) => t.all<{ request_id: string }>("SELECT request_id FROM mission_decision_request WHERE mission_id = ? AND status = 'open' AND context LIKE 'doc\\_rev\\_issue%' ESCAPE '\\'", [m]).map((r) => r.request_id))
const ask = (m: string, a: { letter: string; document?: string }) => store.transaction(async (t) => fileDocRevAsk(t, store.missions, m, a))
const check = (m: string, documentId: string) => checkDocRevIssueRequest({ store }, m, { context: docRevIssueContext({ documentId, from: "A", to: "B" }), options: OPTIONS })
/** Files a well-formed request straight through the store (bypassing the request-time check), as a 1.3.6 store held it. */
const rawRequest = (m: string, documentId: string) =>
  store.transaction(async (t) => store.missions.requestDecision(t, m, { id: `D-${900 + ++dreq}`, question: "Naikkan huruf?", context: docRevIssueContext({ documentId, from: "A", to: "B" }), options: OPTIONS }).id)

async function refusalOf(p: Promise<unknown>): Promise<{ code: string; message: string; details: Record<string, unknown> }> {
  try {
    await p
  } catch (e) {
    const m = e as { code: string; message: string; details?: Record<string, unknown> }
    expect(typeof m.code).toBe("string")
    return { code: m.code, message: m.message, details: m.details ?? {} }
  }
  throw new Error("expected a refusal")
}

const logs: Array<{ level: string; message: string }> = []
const log: DocRevIssueDeps["log"] = (level, _s, message) => void logs.push({ level, message })
function writer() {
  const calls: Array<Parameters<DocRevWriter>[0]> = []
  const write: DocRevWriter = async (input) => {
    calls.push(input)
    const revisionNo = await store.transaction(async (t) => appendRevision(t, input.documentId, input.to, false))
    return { revisionNo }
  }
  return { calls, write }
}
const PERSON = { agentId: "mission-control", attested: true }
const AGENT = { agentId: "swarm" }
function answer(w: ReturnType<typeof writer>, m: string, request: string, a: { option: string; by: "user" | "controller"; session: { agentId: string; attested?: boolean }; via?: string }) {
  const decisionId = a.by === "user" ? `U${++useq}` : `C${++useq}`
  const via = a.via ?? a.session.agentId
  return withDocRevIssue({ store, log, write: w.write }, { mission: m, request, by: a.by, via: a.via, session: a.session, dryRun: false }, async () =>
    store.transaction(async (t) => store.missions.answerDecision(t, m, request, { option: a.option, by: a.by, decisionId, via, attested: a.session.attested === true }, { attested: a.session.attested === true })),
  )
}
const letterOf = (documentId: string) =>
  store.transaction(async (t) => t.get<{ l: string }>("SELECT r.doc_rev AS l FROM document d JOIN revision r ON r.document_id = d.id AND r.revision_no = d.current_revision_no WHERE d.id = ?", [documentId])!.l)

beforeAll(async () => {
  store = await openStore("rel137-b10-doc-rev-cross", false)
  await newMission(OWNER)
  await newMission(CHILD, OWNER)
  await newMission(LINKED)
  await newMission(OTHER)
})
afterAll(async () => {
  await closeStores()
})

describe("row 93 named negatives (SEC R-13, R-01)", () => {
  test("b10_unrelated_mission_refused_at_request: a mission with no authority over the document is refused", async () => {
    const d = await docA()
    const r = await refusalOf(check(OTHER, d))
    expect(r.code).toBe("SCHEMA_INVALID")
    expect(JSON.stringify(r.details)).toContain("is not owned by, linked to, or the parent's document of this mission")
  })

  test("b10_unrelated_mission_shorthand_refused: the shorthand naming a foreign document files nothing and sets no target", async () => {
    const d = await docA()
    const r = await refusalOf(ask(OTHER, { letter: "B", document: d }))
    expect(r.code).toBe("SCHEMA_INVALID")
    expect(JSON.stringify(r.details)).toContain("is not owned by, linked to, or the parent's document of this mission")
    expect(await openIssueRequests(OTHER)).toEqual([])
    expect(await targetOf(OTHER)).toBeNull()
  })

  test("b10_unrelated_mission_refused_at_apply: a stored request of an unrelated mission writes nothing on a person's approve", async () => {
    const d = await docA()
    const req = await rawRequest(OTHER, d)
    const w = writer()
    const out = await answer(w, OTHER, req, { option: "approve", by: "user", session: PERSON })
    expect(out.docRevIssue?.outcome).toBe("document-not-of-mission")
    expect(w.calls).toHaveLength(0)
    expect(await letterOf(d)).toBe("A")
  })

  test("b10_controller_answer_cannot_change_letter: a working mission's request answered by the controller is refused, nothing stored", async () => {
    const d = await docA()
    const filed = await ask(CHILD, { letter: "B", document: d })
    const w = writer()
    const r = await refusalOf(answer(w, CHILD, filed.request!.id, { option: "approve", by: "controller", session: AGENT }))
    expect(r.code).toBe("DOC_REV_PERSON_ONLY")
    expect(store.missions.getDecisionRequest(CHILD, filed.request!.id)?.status).toBe("open")
    expect(w.calls).toHaveLength(0)
    expect(await letterOf(d)).toBe("A")
    // withdraw it so later CHILD tests start clean
    await store.transaction(async (t) => store.missions.withdrawDecision(t, CHILD, filed.request!.id))
  })

  test("b10_chat_answer_cannot_change_letter: a chat answer (via chat) never writes the letter, attested or not", async () => {
    const d = await docA()
    const filed = await ask(CHILD, { letter: "B", document: d })
    const id = filed.request!.id
    const w = writer()
    for (const session of [AGENT, PERSON]) {
      const r = await refusalOf(answer(w, CHILD, id, { option: "approve", by: "user", session, via: "chat" }))
      expect(r.code).toBe("DOC_REV_PERSON_ONLY")
    }
    expect(store.missions.getDecisionRequest(CHILD, id)?.status).toBe("open")
    expect(w.calls).toHaveLength(0)
    expect(await letterOf(d)).toBe("A")
    await store.transaction(async (t) => store.missions.withdrawDecision(t, CHILD, id))
  })

  test("b10_document_ambiguous_sets_no_target: two candidate documents -> candidates returned, nothing filed, no target", async () => {
    const m = "2026-11-23_b10-ambiguous"
    await newMission(m)
    const d1 = await docA(m)
    const d2 = await docA(m)
    const r = await ask(m, { letter: "B" })
    expect(r).toMatchObject({ filed: false, reason: "document-ambiguous" })
    expect([...(r.candidates ?? [])].sort()).toEqual([d1, d2].sort())
    expect(r.targetRev).toBeUndefined()
    expect(await openIssueRequests(m)).toEqual([])
    expect(await targetOf(m)).toBeNull()
    expect(await store.transaction(async (t) => revTargetRefusalOf(t, m))).toBeNull()
  })

  test("b10_replayed_message_reuses_request: the same ask twice opens exactly one request; the second reuses it", async () => {
    const m = "2026-11-23_b10-replay"
    await newMission(m)
    const d = await docA(m)
    const first = await ask(m, { letter: "B" })
    expect(first).toMatchObject({ filed: true, documentId: d, from: "A", to: "B", targetRev: "B" })
    expect(first.reused).toBeUndefined()
    const again = await ask(m, { letter: "B" })
    expect(again).toMatchObject({ filed: true, reused: true, documentId: d, targetRev: "B" })
    expect(again.request?.id).toBe(first.request?.id)
    expect(await openIssueRequests(m)).toEqual([first.request!.id])
  })
})

describe("row 93: who may raise doc_rev_issue (SB2 4.2)", () => {
  test("owner, child of the owner (parent) and linked missions are accepted at request time", async () => {
    const d = await docA()
    await link(LINKED, d)
    expect(await store.transaction(async (t) => docRevAuthority(t, OWNER, d))).toBe("owner")
    expect(await store.transaction(async (t) => docRevAuthority(t, CHILD, d))).toBe("parent")
    expect(await store.transaction(async (t) => docRevAuthority(t, LINKED, d))).toBe("linked")
    expect(await store.transaction(async (t) => docRevAuthority(t, OTHER, d))).toBeNull()
    for (const m of [OWNER, CHILD, LINKED]) await check(m, d)
  })

  test("authority does not flow up: the owner's parent link does not give a parent authority over a child's document", async () => {
    const d = await docA(CHILD)
    expect((await refusalOf(check(OWNER, d))).code).toBe("SCHEMA_INVALID")
  })

  test("a linked mission's request is applied on the person's attested approve: the letter becomes B", async () => {
    const d = await docA()
    await link(LINKED, d)
    const filed = await ask(LINKED, { letter: "B", document: d })
    const w = writer()
    const out = await answer(w, LINKED, filed.request!.id, { option: "approve", by: "user", session: PERSON })
    expect(out.docRevIssue).toMatchObject({ outcome: "written", documentId: d, from: "A", to: "B" })
    expect(w.calls).toHaveLength(1)
    expect(await letterOf(d)).toBe("B")
  })

  test("the carrier parser is the store's (doc-rev-line.ts re-exported)", () => {
    expect(docRevIssueOf).toBe(line.docRevIssueOf)
    expect(docRevIssueContext).toBe(line.docRevIssueContext)
  })
})

describe("row 93: the docRevIssue shorthand (SB2 4.3)", () => {
  test("no document under any authority -> no-document, nothing filed, no target", async () => {
    const m = "2026-11-23_b10-nodoc"
    await newMission(m)
    expect(await ask(m, { letter: "B" })).toMatchObject({ filed: false, reason: "no-document" })
    expect(await targetOf(m)).toBeNull()
  })

  test("work reports are not candidates; the child of the owner finds the owner's document", async () => {
    const m = "2026-11-23_b10-cand"
    const c = "2026-11-23_b10-cand-child"
    await newMission(m)
    await newMission(c, m)
    const d = await docA(m)
    await docA(m, { contractKind: "agentWorkReport" })
    const r = await ask(c, { letter: "B" })
    expect(r).toMatchObject({ filed: true, documentId: d, from: "A", to: "B", targetRev: "B" })
    const req = r.request!
    expect(req.context).toBe(docRevIssueContext({ documentId: d, from: "A", to: "B", revisionNo: 104 }))
    expect(req.options.map((o) => o.id)).toEqual(["approve", "decline"])
    expect(req.question).toContain("dari Rev A ke Rev B")
    // the built request passes the request-time check unchanged
    await checkDocRevIssueRequest({ store }, c, req)
  })

  test("already at the letter, letter not issued: filed false, no target (R-13)", async () => {
    const m2 = "2026-11-23_b10-noop2"
    await newMission(m2)
    const notIssued = await docA(m2, { issued: false })
    expect(await ask(m2, { letter: "B", document: notIssued })).toMatchObject({ filed: false, reason: "DOC_REV_NOT_ISSUED" })
    expect(await targetOf(m2)).toBeNull()
    const m3 = "2026-11-23_b10-noop3"
    await newMission(m3)
    const atB = await docA(m3)
    await store.transaction(async (t) => void appendRevision(t, atB, "B", true))
    expect(await ask(m3, { letter: "B", document: atB })).toMatchObject({ filed: false, reason: "already-at-letter" })
    expect(await targetOf(m3)).toBeNull()
  })

  test("two letters ahead: request A -> B, target C; the reply says B must be issued first", async () => {
    const m = "2026-11-23_b10-twoahead"
    await newMission(m)
    const d = await docA(m)
    const r = await ask(m, { letter: "C" })
    expect(r).toMatchObject({ filed: true, documentId: d, from: "A", to: "B", targetRev: "C" })
    expect(docRevAskText(r)).toContain("C needs B issued first")
  })

  test("letter form: one letter B-Z", async () => {
    for (const bad of ["A", "b", "BB", ""]) expect((await refusalOf(ask(OWNER, { letter: bad }))).code).toBe("SCHEMA_INVALID")
  })

  test("expandDocRevAsk is read-only", async () => {
    const m = "2026-11-23_b10-expand"
    await newMission(m)
    await docA(m)
    const plan = await store.transaction(async (t) => expandDocRevAsk(t, m, { letter: "B" }))
    expect(plan.kind).toBe("build")
    expect(await openIssueRequests(m)).toEqual([])
    expect(await targetOf(m)).toBeNull()
  })

  test("the thrown refusals are MissionToolError (tool-shaped)", async () => {
    const d = await docA()
    const e = await ask(OTHER, { letter: "B", document: d }).then(
      () => null,
      (x: unknown) => x,
    )
    expect(e).toBeInstanceOf(MissionToolError)
  })
})
