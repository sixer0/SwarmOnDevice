// 1.3.7 row 83 (B10, spec B sync-revision 4.4 and 10.4; SEC R-13; register 1.2 DOC_REV_TARGET_OPEN reasons).
//
// The store half of the T11 replay (02a T11, fixture t11_rev_letter): document 058 owned by `matang`, letter A issued
// (Final, release PASS) at revision 104; a follow-up mission `rev-b` (parent: matang) targets Rev B. Tested at the
// seam of the NEW store modules rev-target.ts (setTargetRev, revTargetRefusal) and doc-rev-line.ts (the carrier
// parser moved out of mcp-host). Real SqliteStudioStore through test/mc5-row-close-gate/_seed.ts; requests and answers
// go through the public MissionStore methods; the letter writer is replaced by a plain revision insert of letter B
// (the person path itself is rv4's). Wiring into setStatus done (row 103), the docRevIssue shorthand and the
// non-owner request-time check (row 93, doc-rev-issue.ts:159/:230) and the full MCP replay t11-replay.test.ts (rows
// 83 + 93) are later rows.
//
// Named negative (SEC R-13, red first): b10_target_without_request_refused.
import { afterAll, beforeAll, describe, expect, test } from "bun:test"
import { newId, type SqliteStudioStore } from "../../src/store/index.ts"
import { isStoreError, type StoreError } from "../../src/store/errors.ts"
import { DOC_REV_TARGET_OPEN_REASONS } from "../../src/store/errors.ts"
import { docRevAuthority } from "../../src/store/mission/doc-authority.ts"
import * as line from "../../src/store/mission/doc-rev-line.ts"
import { revIssueRequests, revTargetRefusal, revTargetRefusalOf, setTargetRev, TARGET_REV_RE } from "../../src/store/mission/rev-target.ts"
import * as host from "../../src/mcp-host/mission/doc-rev-issue.ts"
import { closeStores, mission, openStore, PASS, seedDocument, seedOutput, seedRecord, type Tx } from "../mc5-row-close-gate/_seed.ts"

const MATANG = "2026-11-21_kajian-sa-gsp-matang"
const REV_B = "2026-11-21_kajian-sa-gsp-matang-rev-b"
const OTHER = "2026-11-21_unrelated"
const OPTIONS = [
  { id: "approve", label: "Setujui Rev B", consequence: "huruf terbit naik ke B" },
  { id: "decline", label: "Tetap Rev A", consequence: "huruf tetap A" },
]
let store: SqliteStudioStore
let useq = 10
let dseq = 0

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

/** Document "058" of `owner`: letter A issued (Final, release PASS) at revision 104. */
async function doc058(owner = MATANG): Promise<string> {
  return store.transaction(async (t) => {
    const d = seedDocument(t, { mission: owner, docKey: `row-1-kajian-${++dseq}`, revs: 1, revisionNo: 103 })
    appendRevision(t, d.documentId, "A", true)
    return d.documentId
  })
}

const fileRequest = (m: string, id: string, documentId: string, from = "A", to = "B") =>
  store.transaction(async (t) =>
    store.missions.requestDecision(t, m, {
      id,
      question: `Naikkan huruf terbit dokumen dari Rev ${from} ke Rev ${to}?`,
      context: line.docRevIssueContext({ documentId, from, to, revisionNo: 104 }),
      options: OPTIONS,
    }),
  )
const answer = (m: string, request: string, option: "approve" | "decline", person = true) =>
  store.transaction(async (t) =>
    store.missions.answerDecision(
      t,
      m,
      request,
      person ? { option, by: "user", decisionId: `U${++useq}`, via: "mission-control", attested: true } : { option, by: "controller", decisionId: `C${++useq}`, via: "build", attested: false },
      { attested: person },
    ),
  )
const target = (m: string, letter: string) => store.transaction(async (t) => setTargetRev(t, m, letter))
const guard = (m: string) => store.transaction(async (t) => revTargetRefusalOf(t, m))
const view = (e: StoreError | null) => (e ? { code: e.code, details: e.details } : null)
async function refusalOf(p: Promise<unknown>): Promise<StoreError> {
  try {
    await p
  } catch (e) {
    expect(isStoreError(e)).toBe(true)
    return e as StoreError
  }
  throw new Error("expected a refusal")
}

/** A running mission; `parent` set the way B3 create stores it (`mission.parent_id`). */
async function newMission(id: string, parent?: string) {
  await mission(store, id, ["1"])
  if (parent) await store.transaction(async (t) => void t.run("UPDATE mission SET parent_id = ? WHERE id = ?", [parent, id]))
}

beforeAll(async () => {
  store = await openStore("rel137-b10-rev-target", false)
  await newMission(MATANG)
  await newMission(OTHER)
})
afterAll(async () => {
  await closeStores()
})

describe("row 83 named negative (SEC R-13)", () => {
  test("b10_target_without_request_refused: no open issue-letter request -> no target written", async () => {
    const m = "2026-11-23_r13"
    await newMission(m)
    const e = await refusalOf(target(m, "B"))
    expect(e.code).toBe("SCHEMA_INVALID")
    expect(e.details).toMatchObject({ mission: m, reason: "no-request" })
    const row = await store.transaction(async (t) => t.get<{ target_rev: string | null }>("SELECT target_rev FROM mission WHERE id = ?", [m]))
    expect(row?.target_rev).toBeNull()
    // an answered (closed) request is not "filed or reused" either
    const d = await doc058(m)
    await fileRequest(m, "D-1", d)
    await answer(m, "D-1", "decline")
    expect((await refusalOf(target(m, "B"))).details).toMatchObject({ reason: "no-request" })
  })
})

describe("row 83: setTargetRev", () => {
  test("letter form, unknown and closed missions are refused", async () => {
    for (const bad of ["A", "b", "BB", "", "1"]) expect((await refusalOf(target(MATANG, bad))).code).toBe("SCHEMA_INVALID")
    expect((await refusalOf(target("2026-11-23_none", "B"))).code).toBe("MISSION_NOT_FOUND")
    expect(TARGET_REV_RE.test("Z")).toBe(true)
  })

  test("target = max(current, letter); returns the stored target", async () => {
    const m = "2026-11-23_max"
    await newMission(m)
    const d = await doc058(m)
    await fileRequest(m, "D-1", d)
    expect(await target(m, "C")).toBe("C")
    expect(await target(m, "B")).toBe("C")
    expect(await target(m, "D")).toBe("D")
    const row = await store.transaction(async (t) => t.get<{ target_rev: string }>("SELECT target_rev FROM mission WHERE id = ?", [m]))
    expect(row?.target_rev).toBe("D")
  })
})

describe("row 83: T11 replay, store half (02a T11, SB2 10.4)", () => {
  test("rev-b (parent: matang) has authority over 058 and files A -> B; close refused request-open, not-issued, then passes once B is issued", async () => {
    const d058 = await doc058()
    await newMission(REV_B, MATANG)
    // a non-owner working mission with authority (B10 H-B10): parent link; the unrelated one has none
    expect(await store.transaction(async (t) => docRevAuthority(t, REV_B, d058))).toBe("parent")
    expect(await store.transaction(async (t) => docRevAuthority(t, OTHER, d058))).toBeNull()

    // no target: nothing to guard (a 1.3.6 mission, or no ask)
    expect(await guard(REV_B)).toBeNull()

    // filed by the working mission (row 93 shorthand: request then setTargetRev in the same write job)
    await store.transaction(async (t) => {
      store.missions.requestDecision(t, REV_B, { id: "D-1", question: "Naikkan huruf terbit dokumen 058 dari Rev A ke Rev B?", context: line.docRevIssueContext({ documentId: d058, from: "A", to: "B", revisionNo: 104 }), options: OPTIONS })
      expect(setTargetRev(t, REV_B, "B")).toBe("B")
    })
    expect(view(await guard(REV_B))).toEqual({ code: "DOC_REV_TARGET_OPEN", details: { mission: REV_B, target: "B", document: d058, letter: "B", request: "D-1", reason: "request-open" } })

    // the person approves on the card; the letter writer has not run (or ran and wrote B, not yet Final)
    await answer(REV_B, "D-1", "approve")
    expect(view(await guard(REV_B))?.details).toMatchObject({ reason: "not-issued", request: "D-1" })
    await store.transaction(async (t) => void appendRevision(t, d058, "B", false))
    expect(view(await guard(REV_B))?.details).toMatchObject({ reason: "not-issued" })

    // a Final revision of letter B with release PASS: the close passes
    await store.transaction(async (t) => void appendRevision(t, d058, "B", true))
    expect(await guard(REV_B)).toBeNull()
  })

  test("variant: the person declines -> close passes; a controller decline does not count", async () => {
    const m = "2026-11-21_rev-b-decline"
    const d = await doc058()
    await newMission(m, MATANG)
    await fileRequest(m, "D-1", d)
    await target(m, "B")
    await answer(m, "D-1", "decline")
    expect(await guard(m)).toBeNull()

    const c = "2026-11-21_rev-b-ctl-decline"
    const d2 = await doc058()
    await newMission(c, MATANG)
    await fileRequest(c, "D-1", d2)
    await target(c, "B")
    await answer(c, "D-1", "decline", false)
    expect(view(await guard(c))?.details).toMatchObject({ reason: "not-issued", request: "D-1" })
  })

  test("variant: the owner reopened with extend.targetRev B and no request -> no-request; after filing, request-open", async () => {
    const m = "2026-11-21_matang-reopened"
    await newMission(m)
    const d = await doc058(m)
    // the B3 reopen writes target_rev directly (mission-extend.ts reopen), without a request
    await store.transaction(async (t) => void t.run("UPDATE mission SET target_rev = 'B' WHERE id = ?", [m]))
    expect(view(await guard(m))).toEqual({ code: "DOC_REV_TARGET_OPEN", details: { mission: m, target: "B", reason: "no-request" } })
    expect(await store.transaction(async (t) => docRevAuthority(t, m, d))).toBe("owner")
    await fileRequest(m, "D-1", d)
    expect(view(await guard(m))?.details).toMatchObject({ reason: "request-open", document: d })
  })

  test("two letters ahead: target C with A -> B approved and B issued is still not-issued; C issued passes", async () => {
    const m = "2026-11-21_rev-c"
    const d = await doc058()
    await newMission(m, MATANG)
    await fileRequest(m, "D-1", d)
    await target(m, "C")
    await answer(m, "D-1", "approve")
    await store.transaction(async (t) => void appendRevision(t, d, "B", true))
    expect(view(await guard(m))?.details).toMatchObject({ target: "C", letter: "B", reason: "not-issued" })
    // the next step B -> C is filed and stays open
    await fileRequest(m, "D-2", d, "B", "C")
    expect(view(await guard(m))?.details).toMatchObject({ target: "C", letter: "C", request: "D-2", reason: "request-open" })
    await answer(m, "D-2", "approve")
    await store.transaction(async (t) => void appendRevision(t, d, "C", true))
    expect(await guard(m)).toBeNull()
  })

  test("newest request decides: a withdrawn newest request is not-issued; malformed and other requests are ignored", async () => {
    const m = "2026-11-21_newest"
    const d = await doc058()
    await newMission(m, MATANG)
    await store.transaction(async (t) => {
      store.missions.requestDecision(t, m, { id: "D-1", question: "Pilih vendor?", options: OPTIONS })
      store.missions.requestDecision(t, m, { id: "D-2", question: "Huruf?", context: "doc_rev_issue document=?? from=A", options: OPTIONS })
    })
    expect(await store.transaction(async (t) => revIssueRequests(t, m))).toEqual([])
    await fileRequest(m, "D-3", d)
    await target(m, "B")
    await store.transaction(async (t) => void store.missions.withdrawDecision(t, m, "D-3"))
    expect(view(await guard(m))?.details).toMatchObject({ reason: "not-issued", request: "D-3" })
    const facts = await store.transaction(async (t) => revIssueRequests(t, m))
    expect(facts.map((f) => [f.id, f.status])).toEqual([["D-3", "withdrawn"]])
  })

  test("revTargetRefusal takes the caller's row; reasons are the register's", async () => {
    expect(await store.transaction(async (t) => revTargetRefusal(t, { id: OTHER, target_rev: null }))).toBeNull()
    const e = await store.transaction(async (t) => revTargetRefusal(t, { id: OTHER, target_rev: "B" }))
    expect(view(e)).toEqual({ code: "DOC_REV_TARGET_OPEN", details: { mission: OTHER, target: "B", reason: "no-request" } })
    expect(e?.message).toStartWith("DOC_REV_TARGET_OPEN: ")
    expect([...DOC_REV_TARGET_OPEN_REASONS]).toEqual(["no-request", "request-open", "not-issued"])
  })
})

describe("row 83: carrier-line parser (doc-rev-line.ts)", () => {
  const cases: unknown[] = [
    "doc_rev_issue document=doc1 from=A to=B revision=12",
    "doc_rev_issue document=doc_1-x from=A to=B",
    "doc_rev_issue document=doc1 from=AB to=AC revision=999999999",
    "doc_rev_issue",
    "doc_rev_issue document=doc1",
    "doc_rev_issue document=doc 1 from=A to=B",
    "doc_rev_issue document=doc1 from=a to=b",
    "doc_rev_issue document=doc1 from=A to=B revision=0",
    "doc_rev_issue document=doc1 from=A to=B revision=12 ",
    "doc_rev_issuex document=doc1 from=A to=B",
    " doc_rev_issue document=doc1 from=A to=B",
    "labels_check figure=1",
    "",
    undefined,
    42,
  ]

  test("round trip; revision optional; other requests are not issue-letter requests", () => {
    const n = { documentId: "doc1", from: "A", to: "B", revisionNo: 12 }
    expect(line.docRevIssueContext(n)).toBe("doc_rev_issue document=doc1 from=A to=B revision=12")
    expect(line.docRevIssueOf({ context: line.docRevIssueContext(n) })).toEqual({ naming: n })
    expect(line.docRevIssueOf({ context: "doc_rev_issue document=doc1 from=A to=B" })).toEqual({ naming: { documentId: "doc1", from: "A", to: "B" } })
    expect(line.docRevIssueOf({ context: "doc_rev_issue document=doc1" })).toEqual({ malformed: line.LINE_FORM })
    expect(line.docRevIssueOf({ context: "labels_check figure=1" })).toBeNull()
    expect(line.docRevIssueOf({})).toBeNull()
    expect(line.DOC_REV_ISSUE_MARK).toBe("doc_rev_issue")
  })

  test("parity with the mcp-host copy (doc-rev-issue.ts) until row 93 re-exports it", () => {
    expect(line.DOC_REV_ISSUE_MARK).toBe(host.DOC_REV_ISSUE_MARK)
    for (const c of cases) expect(line.docRevIssueOf({ context: c })).toEqual(host.docRevIssueOf({ context: c }))
    for (const n of [{ documentId: "d", from: "A", to: "B" }, { documentId: "d-1_x", from: "Y", to: "Z", revisionNo: 7 }]) expect(line.docRevIssueContext(n)).toBe(host.docRevIssueContext(n))
  })
})
