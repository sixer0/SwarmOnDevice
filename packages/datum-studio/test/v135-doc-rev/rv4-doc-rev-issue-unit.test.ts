// Swarm 1.3.5 row RV-4 (spec 04 §1.6.2, §1.6.3; AC-REV-8, AC-REV-9; U17): the person path of the issue letter.
// Real SqliteStudioStore (missions, decision requests, answers, documents, revisions, outputs, verification records)
// over a temp folder, seeded with plain SQL (test/mc5-row-close-gate/_seed.ts). The writer is injected and records its
// calls; the real writer (structure setMeta as the person) runs in rv4-doc-rev-host.test.ts.
import { describe, expect, test, afterAll, beforeAll } from "bun:test"
import { newId, sha256Hex, type SqliteStudioStore } from "../../src/store/index.ts"
import type { MissionRowInput, NewMission } from "../../src/store/mission/index.ts"
import { issuedRevisionOf } from "../../src/store/mission/output-gate.ts"
import {
  checkDocRevIssueRequest,
  DOC_REV_ISSUE_MARK,
  DOC_REV_PERSON,
  docRevIssueContext,
  docRevIssueOf,
  docRevIssueText,
  withDocRevIssue,
  type DocRevIssueDeps,
  type DocRevWriter,
} from "../../src/mcp-host/mission/doc-rev-issue.ts"
import { nextCall } from "../../src/mcp-host/mission/next-call.ts"
import { PERSON_CALLER, USER_DECISION_ID_RE } from "../../src/mcp-host/local-api/labels-verified-raise.ts"
import { MissionToolError } from "../../src/mcp-host/mission/tool-result.ts"
import { closeStores, openStore, PASS, seedOutput, seedRecord, type Tx } from "../mc5-row-close-gate/_seed.ts"

const MID = "2026-11-19_rv4"
const OTHER = "2026-11-19_rv4-other"
let store: SqliteStudioStore
let tick = 1_900_000_000_000

const row = (id: string): MissionRowInput => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const mission = (id: string): NewMission => ({ id, title: "RV-4", type: "feature-release", owner: "master-controller", project: { dir: "/tmp/rv4-project" }, rows: [row("1")], decisions: [{ id: "U1", by: "user", date: "2026-11-19", text: "ok" }] })

beforeAll(async () => {
  store = await openStore("rv4-unit", false)
  await store.transaction(async (t) => {
    store.missions.create(t, mission(MID), { attested: true })
    store.missions.create(t, mission(OTHER), { attested: true })
  })
})
afterAll(async () => {
  await closeStores()
})

interface RevSeed {
  letter: string
  release?: "PENDING" | "PASS" | "FAIL" | "NOT_RUN"
  /** Final = a verified PRIMARY PDF; "unverified" = a PDF without a record; absent = no output. */
  output?: "final" | "unverified"
}
/** A document of `missionFolder` with revisions 1..n as given; returns its id. */
function seedDoc(t: Tx, missionFolder: string, revs: RevSeed[], tier: "NOTA" | "TERBIT" = "TERBIT"): string {
  const t0 = ++tick
  const tId = newId()
  const vId = newId()
  t.run("INSERT INTO template (id, slug, origin, name, kind, latest_version_no, created_by, time_created, time_updated) VALUES (?, ?, 'user', ?, 'DOCUMENT', 1, 'swarm', ?, ?)", [tId, `user-rv4-${tId}`, `Tpl ${tId}`, t0, t0])
  t.run(
    `INSERT INTO template_version (id, template_id, version_no, definition, definition_sha256, overrides, resolved_params, params_sha256, role_formats, section_plan, assets, provenance, change_note, created_by, time_created)
     VALUES (?, ?, 1, '{}', ?, '{}', '{}', ?, '{}', '[]', '[]', '{"origin":"test"}', 'v1', 'swarm', ?)`,
    [vId, tId, sha256Hex("{}"), sha256Hex("{}"), t0],
  )
  const documentId = newId()
  t.run(
    "INSERT INTO document (id, doc_number, doc_number_safe, number_source, title, type_code, classification, tier, template_id, current_revision_no, mission_folder, mission_doc_key, created_by, time_created, time_updated) VALUES (?, ?, ?, 'AGENT', 'Dokumen RV-4', 'KT', 'TERBATAS', ?, ?, ?, ?, ?, 'swarm', ?, ?)",
    [documentId, `1/GSP/KT/XI/2026-${documentId}`, `1-GSP-KT-XI-2026-${documentId}`, tier, tId, revs.length, missionFolder, `row-1-dok${t0}`, t0, t0],
  )
  revs.forEach((r, i) => {
    const id = newId()
    t.run(
      `INSERT INTO revision (id, document_id, revision_no, parent_revision_no, template_version_id, snapshot, snapshot_sha256, input_sha256, doc_rev, change_what, change_why, change_impact, release_status, created_by, time_created)
       VALUES (?, ?, ?, ?, ?, '{}', ?, ?, ?, 'w', 'y', 'i', ?, 'swarm', ?)`,
      [id, documentId, i + 1, i === 0 ? null : i, vId, "d".repeat(64), "e".repeat(64), r.letter, r.release ?? "PENDING", t0 + i],
    )
    if (r.output) {
      const out = seedOutput(t, "/nonexistent", { documentId, revisionId: id }, { format: "PDF", file: false })
      if (r.output === "final") seedRecord(t, out, { revisionId: id }, PASS)
    }
  })
  return documentId
}
const doc = (revs: RevSeed[], o: { mission?: string; tier?: "NOTA" | "TERBIT" } = {}) => store.transaction(async (t) => seedDoc(t, o.mission ?? MID, revs, o.tier))
/** Appends a revision (as another writer would) and moves the document's current revision to it. */
const append = (documentId: string, r: RevSeed) =>
  store.transaction(async (t) => {
    const cur = Number(t.get<{ n: number }>("SELECT current_revision_no AS n FROM document WHERE id = ?", [documentId])!.n)
    const v = String(t.get<{ v: string }>("SELECT template_version_id AS v FROM revision WHERE document_id = ? AND revision_no = ?", [documentId, cur])!.v)
    t.run(
      `INSERT INTO revision (id, document_id, revision_no, parent_revision_no, template_version_id, snapshot, snapshot_sha256, input_sha256, doc_rev, change_what, change_why, change_impact, release_status, created_by, time_created)
       VALUES (?, ?, ?, ?, ?, '{}', ?, ?, ?, 'w', 'y', 'i', ?, 'swarm', ?)`,
      [newId(), documentId, cur + 1, cur, v, "d".repeat(64), "e".repeat(64), r.letter, r.release ?? "PENDING", ++tick],
    )
    t.run("UPDATE document SET current_revision_no = ? WHERE id = ?", [cur + 1, documentId])
  })

const logs: Array<{ level: string; message: string; context?: Record<string, unknown> }> = []
const log: DocRevIssueDeps["log"] = (level, _s, message, context) => void logs.push({ level, message, context })

async function refusalOf(p: Promise<unknown>): Promise<{ code: string; message: string; details: Record<string, unknown> }> {
  try {
    await p
  } catch (e) {
    expect(e).toBeInstanceOf(MissionToolError)
    const m = e as MissionToolError
    return { code: m.code, message: m.message, details: m.details }
  }
  throw new Error("expected a refusal")
}
const APPROVE_DECLINE = [
  { id: "approve", label: "Setuju", consequence: "huruf terbit naik" },
  { id: "decline", label: "Tidak", consequence: "huruf tetap" },
]
const check = (context: string, options: unknown = APPROVE_DECLINE, m = MID) => checkDocRevIssueRequest({ store }, m, { context, options })

describe("RV-4: issued (spec 04 §1.6.2)", () => {
  test("issuedRevisionOf: Final and PASS; NOTA also when not FAIL; FAIL or not Final never; newest wins", async () => {
    const read = (id: string, l: string) => store.transaction(async (t) => issuedRevisionOf(t, id, l))
    expect(await read(await doc([{ letter: "A", release: "PASS", output: "final" }]), "A")).toEqual({ revisionNo: 1 })
    expect(await read(await doc([{ letter: "A", release: "PENDING", output: "final" }]), "A")).toBeNull()
    expect(await read(await doc([{ letter: "A", release: "PASS", output: "unverified" }]), "A")).toBeNull()
    expect(await read(await doc([{ letter: "A", release: "PASS" }]), "A")).toBeNull()
    expect(await read(await doc([{ letter: "A", release: "PENDING", output: "final" }], { tier: "NOTA" }), "A")).toEqual({ revisionNo: 1 })
    expect(await read(await doc([{ letter: "A", release: "FAIL", output: "final" }], { tier: "NOTA" }), "A")).toBeNull()
    const two = await doc([{ letter: "A", release: "PASS", output: "final" }, { letter: "A" }, { letter: "A", release: "PASS", output: "final" }, { letter: "A", release: "PASS" }])
    expect(await read(two, "A")).toEqual({ revisionNo: 3 })
    expect(await read(two, "B")).toBeNull()
    expect(await read("docunknown", "A")).toBeNull()
  })
})

describe("RV-4: the person's caller", () => {
  test("the copied person caller and decision id form equal the row 61 raise module's", () => {
    expect(DOC_REV_PERSON.caller).toEqual(PERSON_CALLER)
    expect(DOC_REV_PERSON.decisionId.source).toBe(USER_DECISION_ID_RE.source)
  })
})

describe("RV-4: the request line", () => {
  test("round trip; revision optional; other requests are not issue-letter requests", () => {
    const n = { documentId: "doc1", from: "A", to: "B", revisionNo: 12 }
    expect(docRevIssueContext(n)).toBe("doc_rev_issue document=doc1 from=A to=B revision=12")
    expect(docRevIssueOf({ context: docRevIssueContext(n) })).toEqual({ naming: n })
    expect(docRevIssueOf({ context: "doc_rev_issue document=doc1 from=A to=B" })).toEqual({ naming: { documentId: "doc1", from: "A", to: "B" } })
    expect(docRevIssueOf({ context: "doc_rev_issue document=doc1 from=a to=b" })?.malformed).toContain("the line must be")
    expect(docRevIssueOf({ context: DOC_REV_ISSUE_MARK })?.malformed).toBeDefined()
    expect(docRevIssueOf({})).toBeNull()
    expect(docRevIssueOf({ context: "labels_verified row=1 document=x revision=1 figures=p" })).toBeNull()
  })
})

describe("RV-4: request time (AC-REV-8)", () => {
  test("no issued revision: DOC_REV_NOT_ISSUED with the plain message", async () => {
    const id = await doc([{ letter: "A", release: "PENDING", output: "final" }])
    const r = await refusalOf(check(`doc_rev_issue document=${id} from=A to=B`))
    expect(r.code).toBe("DOC_REV_NOT_ISSUED")
    expect(r.message).toBe("letter A of this document has not been issued yet: render and verify a revision of letter A first; its release status must be PASS")
  })

  test("from=Z (and a two-letter value): DOC_REV_LETTER_EXHAUSTED", async () => {
    const z = await doc([{ letter: "Z", release: "PASS", output: "final" }])
    expect((await refusalOf(check(`doc_rev_issue document=${z} from=Z to=A`))).code).toBe("DOC_REV_LETTER_EXHAUSTED")
    const aa = await doc([{ letter: "AA", release: "PASS", output: "final" }])
    expect((await refusalOf(check(`doc_rev_issue document=${aa} from=AA to=AB`))).code).toBe("DOC_REV_LETTER_EXHAUSTED")
  })

  test("to is not the next letter, from is not the current letter, foreign or unknown document, wrong revision, bad options, malformed: SCHEMA_INVALID", async () => {
    const id = await doc([{ letter: "A", release: "PASS", output: "final" }, { letter: "A" }])
    const foreign = await doc([{ letter: "A", release: "PASS", output: "final" }], { mission: OTHER })
    const cases: Array<[string, unknown, string]> = [
      [`doc_rev_issue document=${id} from=A to=C`, APPROVE_DECLINE, "is not the next letter after A (next: B)"],
      [`doc_rev_issue document=${id} from=B to=C`, APPROVE_DECLINE, "is not the current letter"],
      [`doc_rev_issue document=${foreign} from=A to=B`, APPROVE_DECLINE, "does not belong to this mission"],
      ["doc_rev_issue document=docunknown000 from=A to=B", APPROVE_DECLINE, "is not in the store"],
      [`doc_rev_issue document=${id} from=A to=B revision=2`, APPROVE_DECLINE, "is not the newest issued revision of letter A (issued: 1)"],
      [`doc_rev_issue document=${id} from=A to=B`, [{ id: "ya", label: "Ya", consequence: "a" }, { id: "tidak", label: "Tidak", consequence: "b" }], "exactly the options approve, decline"],
      [`doc_rev_issue document=${id} A B`, APPROVE_DECLINE, "the line must be"],
    ]
    for (const [context, options, words] of cases) {
      const r = await refusalOf(check(context, options))
      expect(r.code, context).toBe("SCHEMA_INVALID")
      expect(JSON.stringify(r.details), context).toContain(words)
    }
  })

  test("an issued letter is accepted (with and without revision=); another request is not read at all", async () => {
    const id = await doc([{ letter: "A", release: "PASS", output: "final" }, { letter: "A" }])
    await check(`doc_rev_issue document=${id} from=A to=B`)
    await check(`doc_rev_issue document=${id} from=A to=B revision=1`)
    await check("Pilih vendor untuk baris 4", [{ id: "x", label: "x", consequence: "x" }])
  })

  test("next-call hints: own text, no by: user, no way to write as the person", () => {
    for (const code of ["DOC_REV_PERSON_ONLY", "DOC_REV_NOT_ISSUED", "DOC_REV_LETTER_EXHAUSTED"]) {
      const hint = nextCall(code)
      expect(hint, code).not.toContain("read the mission with studio_mission_get and fix what rincian names")
      expect(hint, code).not.toMatch(/by: user|PERSON_CALLER|user:mission-control/)
    }
    expect(nextCall("DOC_REV_PERSON_ONLY")).toContain("doc_rev_issue document=<id> from=<letter> to=<next letter>")
  })
})

describe("RV-4: the answer (AC-REV-9)", () => {
  const PERSON = { agentId: "mission-control", attested: true }
  const AGENT = { agentId: "swarm" }
  let seq = 0
  let useq = 1
  async function open(context: string): Promise<string> {
    const id = `D-${++seq}`
    await store.transaction(async (t) => store.missions.requestDecision(t, MID, { id, question: "Naikkan huruf terbit?", context, options: APPROVE_DECLINE }))
    return id
  }
  function writer() {
    const calls: Array<Parameters<DocRevWriter>[0]> = []
    const write: DocRevWriter = async (input) => {
      calls.push(input)
      await append(input.documentId, { letter: input.to })
      return { revisionNo: input.baseRevisionNo + 1 }
    }
    return { calls, write }
  }
  function answer(w: ReturnType<typeof writer>, request: string, a: { option: string; by: "user" | "controller"; session: { agentId: string; attested?: boolean }; dryRun?: boolean }) {
    const decisionId = a.by === "user" ? `U${++useq}` : `C${++useq}`
    let called = 0
    const run = withDocRevIssue({ store, log, write: w.write }, { mission: MID, request, by: a.by, session: a.session, dryRun: a.dryRun === true }, async () => {
      called += 1
      return store.transaction(async (t) => store.missions.answerDecision(t, MID, request, { option: a.option, by: a.by, decisionId, via: a.session.agentId, attested: a.session.attested === true }, { attested: a.session.attested === true }))
    })
    return { run, decisionId, called: () => called }
  }
  const status = (request: string) => store.missions.getDecisionRequest(MID, request)?.status
  const revisions = (id: string) => store.transaction(async (t) => Number(t.get<{ n: number }>("SELECT count(*) AS n FROM revision WHERE document_id = ?", [id])!.n))

  test("by: controller and an unattested by: user are refused DOC_REV_PERSON_ONLY; nothing stored, request stays open", async () => {
    const id = await doc([{ letter: "A", release: "PASS", output: "final" }])
    const req = await open(`doc_rev_issue document=${id} from=A to=B`)
    const w = writer()
    for (const a of [{ option: "approve", by: "controller" as const, session: AGENT }, { option: "approve", by: "user" as const, session: AGENT }, { option: "approve", by: "controller" as const, session: PERSON }]) {
      const call = answer(w, req, a)
      const r = await refusalOf(call.run)
      expect(r.code).toBe("DOC_REV_PERSON_ONLY")
      expect(r.details).toMatchObject({ field: "meta.rev", pointer: "/by", request: req })
      expect(call.called()).toBe(0)
    }
    expect(status(req)).toBe("open")
    expect(w.calls).toHaveLength(0)
    expect(await revisions(id)).toBe(1)
    expect(logs.some((l) => l.level === "warn" && l.message === "DOC_REV_PERSON_ONLY")).toBe(true)
  })

  test("an attested approve writes exactly one revision with the next letter; the reply names decision, revision and label", async () => {
    const id = await doc([{ letter: "A", release: "PASS", output: "final" }, { letter: "A" }])
    const req = await open(`doc_rev_issue document=${id} from=A to=B revision=1`)
    const w = writer()
    const call = answer(w, req, { option: "approve", by: "user", session: PERSON })
    const out = await call.run
    expect(w.calls).toEqual([{ documentId: id, from: "A", to: "B", baseRevisionNo: 2, decisionId: call.decisionId, mission: MID }])
    expect(out.docRevIssue).toEqual({ outcome: "written", decision: call.decisionId, documentId: id, from: "A", to: "B", revisionNo: 3, label: "Rev B.003" })
    expect(docRevIssueText(out.docRevIssue)).toBe(`\ndoc_rev_issue (${call.decisionId}): issue letter A -> B of document ${id} written as revision 3 (Rev B.003)`)
    expect(await revisions(id)).toBe(3)
  })

  test("decline writes nothing; a dry run writes nothing", async () => {
    const id = await doc([{ letter: "A", release: "PASS", output: "final" }])
    const w = writer()
    const d = await answer(w, await open(`doc_rev_issue document=${id} from=A to=B`), { option: "decline", by: "user", session: PERSON }).run
    expect(d.docRevIssue?.outcome).toBe("declined")
    const dry = await answer(w, await open(`doc_rev_issue document=${id} from=A to=B`), { option: "approve", by: "user", session: PERSON, dryRun: true }).run
    expect(dry.docRevIssue).toBeUndefined()
    expect(w.calls).toHaveLength(0)
    expect(await revisions(id)).toBe(1)
  })

  test("a letter changed between request and answer writes nothing and says why", async () => {
    const id = await doc([{ letter: "A", release: "PASS", output: "final" }])
    const req = await open(`doc_rev_issue document=${id} from=A to=B`)
    await append(id, { letter: "B" })
    const w = writer()
    const out = await answer(w, req, { option: "approve", by: "user", session: PERSON }).run
    expect(out.docRevIssue).toMatchObject({ outcome: "letter-changed", current: "B" })
    expect(docRevIssueText(out.docRevIssue)).toContain("the document's letter changed since the request, nothing written")
    expect(w.calls).toHaveLength(0)
    expect(await revisions(id)).toBe(2)
  })

  test("a writer that fails: the decision stays stored, the reply says the letter is unchanged, the error is logged", async () => {
    const id = await doc([{ letter: "A", release: "PASS", output: "final" }])
    const req = await open(`doc_rev_issue document=${id} from=A to=B`)
    const failing: DocRevWriter = async () => {
      throw Object.assign(new Error("store busy"), { code: "STORE_BUSY" })
    }
    const call = withDocRevIssue({ store, log, write: failing }, { mission: MID, request: req, by: "user", session: PERSON, dryRun: false }, () =>
      store.transaction(async (t) => store.missions.answerDecision(t, MID, req, { option: "approve", by: "user", decisionId: `U${++useq}`, via: "mission-control", attested: true }, { attested: true })),
    )
    const out = await call
    expect(out.docRevIssue).toMatchObject({ outcome: "write-failed", code: "STORE_BUSY" })
    expect(status(req)).toBe("answered")
    expect(logs.some((l) => l.level === "error" && l.message === "issue letter not written after a user decision" && typeof l.context?.stack_trace === "string")).toBe(true)
  })

  test("a request that is not an issue-letter request passes through unchanged", async () => {
    await store.transaction(async (t) => store.missions.requestDecision(t, MID, { id: "D-500", question: "Pilih vendor?", options: APPROVE_DECLINE }))
    const w = writer()
    const out = await answer(w, "D-500", { option: "approve", by: "controller", session: AGENT }).run
    expect(out.docRevIssue).toBeUndefined()
    expect(w.calls).toHaveLength(0)
  })
})
