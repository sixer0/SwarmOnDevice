// Swarm 1.3.5 row 20 (T-15, AC-T15-1..4, register 10.2): a draft row of a `document` mission gets the default output
// `documentOutputDefault(id)`, which names its own docKey `row-<id>-doc`. With the output gate on, a row whose `output`
// names its own key `row-<id>-<name>` and that has no document of this mission bound to it is refused at needs-review
// and done with DELIVERABLE_NOT_BOUND. Once a document carries the key, the existing gate (DELIVERABLE_NOT_IN_PROJECT)
// takes over. A row without such a key (review row, OUTPUT_DEFAULT, `implementation/<id>.md` fixtures) is not gated (C129).
//
// Real SqliteStudioStore with missionGuard: true (row 66's seeding helper, read-only); the create arguments go through
// the host's own `fillMissionDefaults` first, as studio_mission_create does. No port, no render engine. The document of
// AC-T15-3 is seeded with SQL (the `seedDocument` of row 66: what studio_write without render leaves in the store: a
// document with mission_folder and mission_doc_key, a revision, no output).
// New symbols are read through the module objects so the file loads at base and the red run fails on assertions.
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { isStoreError, type StoreErrorCode } from "../../src/store/index.ts"
import type { NewMission } from "../../src/store/mission/index.ts"
import { BUILTIN_MISSION_TYPES } from "../../src/store/mission/builtin-types.ts"
import * as RD from "../../src/mcp-host/mission/row-defaults.ts"
import { nextCall, MISSION_SKILL } from "../../src/mcp-host/mission/next-call.ts"
import { closeStores, openStore, PASS, RUN, row, seedDocument, seedOutput, seedRecord, U1, type Rec, type Tx } from "../mc5-row-close-gate/_seed.ts"

type S = Record<string, any>
const documentOutputDefault = (RD as S).documentOutputDefault as ((id: string) => string) | undefined
const lookup: RD.MissionTypeLookup = { type: (id) => BUILTIN_MISSION_TYPES.find((t) => t.id === id) ?? null, typeOfMission: () => null }

const store = await openStore("row20")
afterAll(async () => {
  await closeStores()
})
const tx = <R>(fn: (t: Tx) => R) => store.transaction(async (t) => fn(t))
let n = 0

/** A `document` mission created from the create-tool arguments after the host defaults, approved, given rows running. */
async function created(rows: S[], running: string[]): Promise<string> {
  const id = `2026-11-18_row20-m${++n}`
  const dir = join(RUN, `project-row20-${n}`)
  mkdirSync(dir, { recursive: true })
  const args: S = { mission: { id, title: `Mission ${id}`, type: "document", project: { dir }, rows, decisions: [U1] } }
  RD.fillMissionDefaults("studio_mission_create", args, lookup)
  await store.transaction(async (t) => store.missions.create(t, args.mission as NewMission, { attested: true }))
  await store.transaction(async (t) => store.missions.approve(t, id, "U1"))
  if (running.length > 0) await store.transaction(async (t) => store.missions.updateRows(t, id, running.map((r) => ({ id: r, status: "running" as const }))))
  return id
}
const T15_ROWS = () => [
  { title: "Brief", phase: "brief" },
  { title: "Draft", phase: "draft" },
  { title: "Review", phase: "review" },
]
const rowOf = (m: string, id: string) => store.missions.get(m)!.mission.rows.find((r) => r.id === id)! as unknown as S
const move = (m: string, id: string, status: "done" | "needs-review", note = "checked: the draft is written") => tx((t) => store.missions.updateRows(t, m, [{ id, status, note }]))
async function refused(label: string, p: Promise<unknown>, code: StoreErrorCode): Promise<Rec> {
  try {
    await p
  } catch (e) {
    if (!isStoreError(e, code)) throw new Error(`${label}: expected ${code}, got ${e instanceof Error ? `${(e as { code?: string }).code} ${e.message}` : String(e)}`)
    console.log(`[row20] ${label}: ${(e as Error).message} ${JSON.stringify((e as { details?: Rec }).details ?? {})}`)
    return { ...((e as { details?: Rec }).details ?? {}), message: (e as Error).message }
  }
  throw new Error(`${label}: expected ${code}, nothing thrown`)
}
const FIX = "studio_write or studio_document_create with mission and docKey, then studio_render"

describe("row 20 AC-T15-1: the draft row of a document mission names its docKey", () => {
  test("documentOutputDefault: register 10.2 text, row-<id>-doc, folder named (T-05)", () => {
    expect(typeof documentOutputDefault).toBe("function")
    const text = documentOutputDefault!("2")
    expect(text).toBe("Studio document, docKey row-2-doc: write it with mission and this docKey, then studio_render (it copies the verified file into docs/<mission>/11_deliverables/)")
    // 1.3.7 row 147 (SD T-05): the text now names the folder, so it has slashes; the path words must not read as a target.
    expect(text).toContain("docs/<mission>/11_deliverables/")
    expect(documentOutputDefault!("2a")).toContain("row-2a-doc")
  })

  test("stored row 2 output is documentOutputDefault(\"2\"); rows 1 and 3 keep OUTPUT_DEFAULT", async () => {
    const m = await created(T15_ROWS(), [])
    expect(typeof documentOutputDefault).toBe("function")
    expect(rowOf(m, "2").kind).toBe("draft")
    expect(rowOf(m, "2").output).toBe(documentOutputDefault!("2"))
    expect(rowOf(m, "2").output).toContain("row-2-doc")
    expect(rowOf(m, "2").output).toContain("docs/<mission>/11_deliverables/") // 1.3.7 row 147 (T-05): was not.toContain("/")
    expect(rowOf(m, "1").output).toBe(RD.OUTPUT_DEFAULT)
    expect(rowOf(m, "3").output).toBe(RD.OUTPUT_DEFAULT)
  })

  test("only an absent output on a draft-kind row of a document mission is filled with the docKey default", () => {
    const fill = (type: string, rows: S[]) => {
      const args: S = { mission: { id: "2026-11-18_u", title: "U", type, rows } }
      RD.fillMissionDefaults("studio_mission_create", args, lookup)
      return (args.mission.rows as S[]).map((r) => r.output)
    }
    // sent output kept; draft phase with a non-draft kind (research) keeps OUTPUT_DEFAULT
    expect(fill("document", [{ title: "a", phase: "draft", output: "my.md" }, { title: "b", phase: "draft", kind: "research" }])).toEqual(["my.md", RD.OUTPUT_DEFAULT])
    // a kind sent alone that lands in the draft phase gets the default too
    expect(typeof documentOutputDefault).toBe("function")
    expect(fill("document", [{ title: "a", kind: "draft" }])).toEqual([documentOutputDefault!("1")])
    // another type never gets it, even for a draft-kind row
    for (const type of BUILTIN_MISSION_TYPES.filter((t) => t.id !== "document")) {
      const phases = [...type.phases].sort((a, b) => a.order - b.order)
      const draft = phases.find((p) => p.kinds.includes("draft"))
      const rows = draft ? [{ title: "a", phase: draft.id, kind: "draft" }] : [{ title: "a" }]
      expect(fill(type.id, rows)).toEqual([RD.OUTPUT_DEFAULT])
    }
  })

  test("a row added later to a document mission (update_row add) follows the same rule", () => {
    const args: S = { mission: "m", rows: [{ id: "4", add: { title: "Draft 2", phase: "draft" } }, { id: "5", add: { title: "Review 2", phase: "review" } }] }
    RD.fillMissionDefaults("studio_mission_update_row", args, { type: () => null, typeOfMission: () => BUILTIN_MISSION_TYPES.find((t) => t.id === "document")! })
    expect(typeof documentOutputDefault).toBe("function")
    expect(args.rows[0].add.output).toBe(documentOutputDefault!("4"))
    expect(args.rows[1].add.output).toBe(RD.OUTPUT_DEFAULT)
  })
})

describe("row 20 AC-T15-2..4: DELIVERABLE_NOT_BOUND, then the existing gate", () => {
  test("AC-T15-2: needs-review and done with no bound document are refused, with message, details and one hint", async () => {
    const m = await created(T15_ROWS(), ["2"])
    const det = await refused("needs-review", move(m, "2", "needs-review"), "DELIVERABLE_NOT_BOUND" as StoreErrorCode)
    expect(String(det.message)).toBe("DELIVERABLE_NOT_BOUND: row 2 names document docKey row-2-doc but no document of this mission carries it")
    expect(det.row).toBe("2")
    expect(det.expected).toEqual(["row-2-doc"])
    expect(det.fix).toBe(FIX)
    const hint = nextCall("DELIVERABLE_NOT_BOUND")
    expect(hint.endsWith(`(skill: ${MISSION_SKILL})`)).toBe(true)
    expect(hint.split("(skill:").length).toBe(2)
    expect(hint).toContain("row-<id>-")
    expect(hint).toContain("studio_render")
    const done = await refused("done", move(m, "2", "done"), "DELIVERABLE_NOT_BOUND" as StoreErrorCode)
    expect(String(done.message)).toContain("row 2 names document docKey row-2-doc")
    expect(store.missions.closeRefusal(m, "2")).toBe("DELIVERABLE_NOT_BOUND")
    expect(rowOf(m, "2").status).toBe("running")
  })

  test("AC-T15-3: once a document of this mission carries row-2-doc and a checked render of it exists, DELIVERABLE_NOT_IN_PROJECT takes over", async () => {
    const m = await created(T15_ROWS(), ["2"])
    await tx((t) => {
      const d = seedDocument(t, { mission: m, docKey: "row-2-doc" })
      seedRecord(t, seedOutput(t, store.rootDir, d, { format: "PDF" }), d, PASS)
    })
    const det = await refused("bound", move(m, "2", "needs-review"), "DELIVERABLE_NOT_IN_PROJECT")
    expect(det.row).toBe("2")
  })

  test("1.3.7 FX-7 (C77): written, not rendered: no project copy is due before the render gate", async () => {
    const m = await created(T15_ROWS(), ["2"])
    await tx((t) => seedDocument(t, { mission: m, docKey: "row-2-doc" }))
    await move(m, "2", "needs-review")
    expect(rowOf(m, "2").status).toBe("needs-review")
  })

  test("a document of ANOTHER mission with the same docKey does not bind the row", async () => {
    const m = await created(T15_ROWS(), ["2"])
    await tx((t) => seedDocument(t, { mission: "2026-11-18_some-other-mission", docKey: "row-2-doc" }))
    await refused("other mission", move(m, "2", "needs-review"), "DELIVERABLE_NOT_BOUND" as StoreErrorCode)
  })

  test("AC-T15-4: row 3 (review, OUTPUT_DEFAULT) and rows naming no own key move freely (C129 kept)", async () => {
    const m = await created(
      [
        ...T15_ROWS(),
        { title: "names another row's key", phase: "draft", output: "uses docKey row-2-doc of row 2" },
        // 1.3.9 row 139 (PV09 B1-4, risk R2): " and row-5 alone" dropped; a bare own row-5 is now row 5's work report
        // key (F2W) and done asks for that report (rel139-pv09-done-gate.test.ts B3-2). The in-word intent is kept.
        { title: "key inside a word", phase: "draft", output: "see xrow-5-doc alone" },
        { title: "fixture path", phase: "draft", output: "implementation/6.md" },
      ],
      ["3", "4", "5", "6"],
    )
    expect(rowOf(m, "3").output).toBe(RD.OUTPUT_DEFAULT)
    const r = await move(m, "3", "needs-review")
    expect(r.changed).toEqual(["3"])
    // 1.3.7 (TM-1a, pin_debt l.116): row 4 is planned under 1.3.7, so the document its output names (row 2's key) is
    // now checked to exist (F3, else OUTPUT_MISSING). Bind row 2's document to the mission, as studio_write does; row 4
    // still names no key of its own, so it still moves without DELIVERABLE_NOT_BOUND, which is what this test proves.
    await tx((t) => seedDocument(t, { mission: m, docKey: "row-2-doc" }))
    for (const id of ["4", "5", "6"]) expect((await move(m, id, "done")).changed).toEqual([id])
  })

  // F-3 (review 30 B1, C27): a file path or file name that contains `row-<own id>-<name>` is not a docKey. Only a bare
  // key (a word of its own, as in documentOutputDefault: "docKey row-2-doc:") counts, so these rows move freely.
  test("F-3 B1: an output naming a file path with the row's own key-shaped name is not refused", async () => {
    const outputs = [
      "implementation/row-1-report.md",
      "docs/row-2-notes.md and docs/row-2-notes",
      "row-3-report.md",
      "C:\\work\\row-4-draft.docx",
      "./row-5-plan",
      "see implementation/row-6-summary.md, then deliverables/x/row-6-summary.pdf",
    ]
    // row ids are given in order (1..6), so each output names its OWN row's key-shaped name
    const m = await created(
      outputs.map((output) => ({ title: `path ${output}`, phase: "draft", output })),
      outputs.map((_, i) => String(i + 1)),
    )
    for (const [i, output] of outputs.entries()) {
      const id = String(i + 1)
      expect(rowOf(m, id).output).toBe(output)
      expect((await move(m, id, "needs-review")).changed).toEqual([id])
      expect((await move(m, id, "done")).changed).toEqual([id])
    }
  })

  test("F-3 B1: a bare own key next to a path, or at a sentence end, is still refused DELIVERABLE_NOT_BOUND", async () => {
    const id = `2026-11-18_row20-m${++n}`
    const dir = join(RUN, `project-row20-${n}`)
    mkdirSync(dir, { recursive: true })
    const rows = [
      row("8", { output: "docKey row-8-laporan, exported to implementation/row-8-laporan.md" }),
      row("9", { output: "Studio document row-9-doc." }),
      row("10", { output: "(docKey \"row-10-memo\")" }),
    ]
    const doc: NewMission = { id, title: `Mission ${id}`, type: "document", owner: "master-controller", project: { dir }, rows, decisions: [U1] }
    await store.transaction(async (t) => store.missions.create(t, doc, { attested: true }))
    await store.transaction(async (t) => store.missions.approve(t, id, "U1"))
    await store.transaction(async (t) => store.missions.updateRows(t, id, ["8", "9", "10"].map((r) => ({ id: r, status: "running" as const }))))
    expect((await refused("bare+path", move(id, "8", "needs-review"), "DELIVERABLE_NOT_BOUND" as StoreErrorCode)).expected).toEqual(["row-8-laporan"])
    expect((await refused("sentence end", move(id, "9", "done"), "DELIVERABLE_NOT_BOUND" as StoreErrorCode)).expected).toEqual(["row-9-doc"])
    expect((await refused("quoted", move(id, "10", "needs-review"), "DELIVERABLE_NOT_BOUND" as StoreErrorCode)).expected).toEqual(["row-10-memo"])
  })

  test("a seed row with its own key in a custom output is gated too; a key sent explicitly lists every own key", async () => {
    const id = `2026-11-18_row20-m${++n}`
    const dir = join(RUN, `project-row20-${n}`)
    mkdirSync(dir, { recursive: true })
    const doc: NewMission = { id, title: `Mission ${id}`, type: "document", owner: "master-controller", project: { dir }, rows: [row("7", { output: "two documents: row-7-laporan and row-7-lampiran-a" })], decisions: [U1] }
    await store.transaction(async (t) => store.missions.create(t, doc, { attested: true }))
    await store.transaction(async (t) => store.missions.approve(t, id, "U1"))
    await store.transaction(async (t) => store.missions.updateRows(t, id, [{ id: "7", status: "running" }]))
    const det = await refused("custom", move(id, "7", "needs-review"), "DELIVERABLE_NOT_BOUND" as StoreErrorCode)
    expect(det.expected).toEqual(["row-7-laporan", "row-7-lampiran-a"])
    expect(String(det.message)).toContain("row 7 names document docKey row-7-laporan, row-7-lampiran-a")
  })
})
