/**
 * Swarm 1.3.7 group G row G-2d: project abbreviations with a recorded decision (delta abbreviation G-S2 sections 2-5
 * and 7; register rev 2 rows 2.1 #1-3, 3.1 #11, 5 #31; owner U14 (3), U15 PD-1; C95).
 *
 * R-G14 negatives N-1..N-7 (an abbreviation added without a valid decision) plus the accepted paths: a decision the
 * controller (an agent) recorded, an autonomous one and a chat-provenance one count; the decision id, who decided and
 * whether it was autonomous are stored with the abbreviation; the name check and the normaliser use it.
 *
 * Decisions come from a real mission store (SqliteStudioStore on a temp folder, `MissionStore.get`); the project
 * database is opened by G-1a's `openDataFile` and migrated by G-1b's D0001, and every add runs inside one
 * `BEGIN IMMEDIATE ... COMMIT` as the host's write queue does (rolled back on a refusal).
 */
import { afterAll, describe, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, realpathSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import { SqliteStudioStore } from "../../src/store/index.ts"
import type { MissionDecision } from "../../src/store/mission/types.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { resolveDataPath } from "../../src/data-store/data-path.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import { checkName } from "../../src/data-store/names.ts"
import { guardConcept, normaliseTokens } from "../../src/data-store/concept-guard.ts"
import { ABBREVIATION_MAX_PER_PROJECT } from "../../src/data-store/constants.ts"
import {
  addProjectAbbreviations,
  checkAbbreviationDecision,
  decisionNamesAbbreviation,
  listProjectAbbreviations,
  projectAbbreviationSet,
  readProjectAbbreviations,
  type AbbreviationDecisionSource,
  type AbbreviationAddContext,
} from "../../src/data-store/abbreviations.ts"

const BASE = realpathSync(mkdtempSync(join(tmpdir(), "g2d-bun-")))
let tick = 1_800_000_000_000
const store = new SqliteStudioStore()
await store.open(join(BASE, "store"), { release: "1.3.7-test", log: () => {}, agentClock: () => ++tick })
afterAll(async () => {
  await store.close()
})
const M = store.missions
const PERSON = { attested: true }
const NOW = () => 1_764_000_000_000
const AT = new Date(NOW()).toISOString()

const row = (id: string) => ({ id, phase: "implementation", kind: "implementation", title: `Row ${id}`, agent: "coder-execution", model: { tier: "thinker" }, deps: [], size: "S", status: "pending", output: `implementation/${id}.md`, verification: "tests pass" })
const DESC = "Tingkat komponen dalam negeri, persentase kandungan lokal barang"

let missions = 0
/** A mission with the approval decision U1 by the person, plus the given caller decisions (by: controller). */
async function missionWith(decisions: MissionDecision[], project = "proj-a"): Promise<string> {
  const id = `2026-11-24_g2d-m${++missions}`
  await store.transaction(async (t) => M.create(t, { id, title: `Mission ${id}`, type: "feature-release", owner: "master-controller", project: { dir: join(BASE, project) }, rows: [row("1")], decisions: [{ id: "U1", by: "user", date: "2026-11-24", text: "User approves the blueprint" }] } as never, PERSON))
  for (const d of decisions) await store.transaction(async (t) => M.recordDecision(t, id, d as never))
  return id
}
const ctrl = (id: string, text: string, extra: Partial<MissionDecision> = {}): MissionDecision => ({ id, by: "controller", date: "2026-11-24", text, ...extra })

let dbs = 0
function projectDb(): SqliteDb {
  const root = join(BASE, `data${++dbs}`)
  const project = join(root, "proj")
  mkdirSync(project, { recursive: true })
  const r = openDataFile(resolveDataPath(project, root), { create: true })
  if ("missing" in r) throw new Error("expected a file")
  applySystemMigrations(r.db, { release: "1.3.7-test", now: NOW })
  return r.db
}

/** One write job as the host runs it: BEGIN IMMEDIATE, job, COMMIT; ROLLBACK and rethrow on any error. */
function inWrite<T>(db: SqliteDb, job: () => T): T {
  db.exec("BEGIN IMMEDIATE")
  try {
    const v = job()
    db.exec("COMMIT")
    return v
  } catch (e) {
    db.exec("ROLLBACK")
    throw e
  }
}

function ctx(mission: string, source: AbbreviationDecisionSource = M): AbbreviationAddContext {
  return { mission, row: "1", now: NOW, decisions: source }
}

function refusal(fn: () => unknown): { code?: string; message: string; details?: Record<string, unknown> } {
  try {
    fn()
  } catch (e) {
    return e as { code?: string; message: string; details?: Record<string, unknown> }
  }
  throw new Error("expected a refusal")
}

const count = (db: SqliteDb) => db.get<{ n: number }>("SELECT count(*) AS n FROM meta_abbreviation")!.n

describe("G-2d R-G14: an abbreviation without a valid decision is refused (red first)", () => {
  test("N-1: a decision id that does not exist in the mission -> DATA_ABBREVIATION_DECISION unknown", async () => {
    const mi = await missionWith([ctrl("C1", "Project abbreviation tkdn means domestic component level")])
    const db = projectDb()
    const e = refusal(() => inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: "tkdn", expansion: "domestic component level", description: DESC, decision: "C9" }], ctx(mi))))
    expect(e.code).toBe("DATA_ABBREVIATION_DECISION")
    expect(e.details).toMatchObject({ reason: "unknown", abbreviation: "tkdn", decision: "C9", mission: mi })
    expect(count(db)).toBe(0)
  })

  test("N-1b: the call's mission does not exist in the store -> unknown", () => {
    const db = projectDb()
    const e = refusal(() => inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: "tkdn", expansion: "domestic component level", description: DESC, decision: "C1" }], ctx("2026-11-24_g2d-nowhere"))))
    expect(e.code).toBe("DATA_ABBREVIATION_DECISION")
    expect(e.details?.reason).toBe("unknown")
    expect(count(db)).toBe(0)
  })

  test("N-2: the id exists only in another mission of the same project -> unknown", async () => {
    const other = await missionWith([ctrl("C1", "Project abbreviation tkdn means domestic component level")], "proj-shared")
    const mine = await missionWith([], "proj-shared")
    expect(M.get(other)!.mission.decisions?.some((d) => d.id === "C1")).toBe(true)
    const db = projectDb()
    const e = refusal(() => inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: "tkdn", expansion: "domestic component level", description: DESC, decision: "C1" }], ctx(mine))))
    expect(e.code).toBe("DATA_ABBREVIATION_DECISION")
    expect(e.details).toMatchObject({ reason: "unknown", mission: mine })
    expect(count(db)).toBe(0)
  })

  test("N-3: a superseded decision -> superseded", async () => {
    const mi = await missionWith([
      ctrl("C1", "Project abbreviation tkdn means domestic component level"),
      ctrl("C2", "Correction of C1: tkdn is spelled out in names after all", { supersedes: ["C1"] }),
    ])
    const db = projectDb()
    const e = refusal(() => inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: "tkdn", expansion: "domestic component level", description: DESC, decision: "C1" }], ctx(mi))))
    expect(e.code).toBe("DATA_ABBREVIATION_DECISION")
    expect(e.details).toMatchObject({ reason: "superseded", decision: "C1", supersededBy: ["C2"] })
    expect(count(db)).toBe(0)
  })

  test("N-4: the decision text does not name the abbreviation -> not_named", async () => {
    const mi = await missionWith([ctrl("C1", "Use the release abbreviation list for the vendor study")])
    const db = projectDb()
    const e = refusal(() => inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: "tkdn", expansion: "domestic component level", description: DESC, decision: "C1" }], ctx(mi))))
    expect(e.code).toBe("DATA_ABBREVIATION_DECISION")
    expect(e.details).toMatchObject({ reason: "not_named", abbreviation: "tkdn", decision: "C1" })
    expect(count(db)).toBe(0)
  })

  test("N-4b: a word that only contains the abbreviation does not name it (whole word)", async () => {
    const mi = await missionWith([ctrl("C1", "The tkdnx score and supplier_tkdn column stay as they are")])
    const db = projectDb()
    const e = refusal(() => inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: "tkdn", expansion: "domestic component level", description: DESC, decision: "C1" }], ctx(mi))))
    expect(e.details?.reason).toBe("not_named")
  })

  test("N-5: a decision id that breaks the id pattern is never found (defence behind the schema)", async () => {
    const mi = await missionWith([ctrl("C1", "Project abbreviation tkdn means domestic component level")])
    const db = projectDb()
    for (const bad of ["c1", "C0", "X1", "C1; DROP TABLE meta_abbreviation", "", "C12345"]) {
      const e = refusal(() => inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: "tkdn", expansion: "domestic component level", description: DESC, decision: bad }], ctx(mi))))
      expect(e.code).toBe("DATA_ABBREVIATION_DECISION")
      expect(e.details?.reason).toBe("unknown")
    }
    expect(count(db)).toBe(0)
  })

  test("N-6: one valid and one unnamed abbreviation -> refused as a whole, not_named for xy, nothing written", async () => {
    const mi = await missionWith([ctrl("C1", "Project abbreviation nm stands for name in source headers")])
    const db = projectDb()
    const e = refusal(() =>
      inWrite(db, () =>
        addProjectAbbreviations(
          db,
          [
            { abbreviation: "nm", expansion: "name", description: "Singkatan nama yang dipakai di kepala kolom sumber", decision: "C1" },
            { abbreviation: "xy", expansion: "coordinate pair", description: "Pasangan koordinat titik pada denah lokasi", decision: "C1" },
          ],
          ctx(mi),
        ),
      ),
    )
    expect(e.code).toBe("DATA_ABBREVIATION_DECISION")
    expect(e.details).toMatchObject({ reason: "not_named", abbreviation: "xy" })
    expect(count(db)).toBe(0)
  })

  test("N-6b: validation is complete before the first insert (no partial write even outside a transaction)", async () => {
    const mi = await missionWith([ctrl("C1", "Project abbreviation nm stands for name in source headers")])
    const db = projectDb()
    refusal(() =>
      addProjectAbbreviations(
        db,
        [
          { abbreviation: "nm", expansion: "name", description: "Singkatan nama yang dipakai di kepala kolom sumber", decision: "C1" },
          { abbreviation: "xy", expansion: "coordinate pair", description: "Pasangan koordinat titik pada denah lokasi", decision: "C1" },
        ],
        ctx(mi),
      ),
    )
    expect(count(db)).toBe(0)
  })

  test(`N-7: the ${ABBREVIATION_MAX_PER_PROJECT + 1}st abbreviation -> DATA_ABBREVIATION_LIMIT`, async () => {
    const names = Array.from({ length: ABBREVIATION_MAX_PER_PROJECT + 1 }, (_, i) => `zq${i}`)
    const mi = await missionWith([ctrl("C1", `Project abbreviations ${names.join(" ")} for the survey grid`)])
    const db = projectDb()
    for (let i = 0; i < ABBREVIATION_MAX_PER_PROJECT; i += 10) {
      inWrite(db, () =>
        addProjectAbbreviations(
          db,
          names.slice(i, i + 10).map((a) => ({ abbreviation: a, expansion: "survey grid cell", description: "Sel kisi survei lapangan pada peta lokasi", decision: "C1" })),
          ctx(mi),
        ),
      )
    }
    expect(count(db)).toBe(ABBREVIATION_MAX_PER_PROJECT)
    const e = refusal(() => inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: names[ABBREVIATION_MAX_PER_PROJECT]!, expansion: "survey grid cell", description: "Sel kisi survei lapangan pada peta lokasi", decision: "C1" }], ctx(mi))))
    expect(e.code).toBe("DATA_ABBREVIATION_LIMIT")
    expect(e.details).toMatchObject({ max: ABBREVIATION_MAX_PER_PROJECT, current: ABBREVIATION_MAX_PER_PROJECT, adding: 1 })
    expect(count(db)).toBe(ABBREVIATION_MAX_PER_PROJECT)
  })

  test("the raw table refuses DELETE (no removal in 1.3.7)", async () => {
    const mi = await missionWith([ctrl("C1", "Project abbreviation tkdn means domestic component level")])
    const db = projectDb()
    inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: "tkdn", expansion: "domestic component level", description: DESC, decision: "C1" }], ctx(mi)))
    expect(() => db.run("DELETE FROM meta_abbreviation")).toThrow()
    expect(count(db)).toBe(1)
  })
})

describe("G-2d: other refusals of the abbreviation input", () => {
  test("release abbreviation -> DATA_ABBREVIATION_TAKEN (cctv, qty)", async () => {
    const mi = await missionWith([ctrl("C1", "Project abbreviations cctv and qty")])
    const db = projectDb()
    for (const a of ["cctv", "qty"]) {
      const e = refusal(() => inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: a, expansion: "closed circuit television", description: DESC, decision: "C1" }], ctx(mi))))
      expect(e.code).toBe("DATA_ABBREVIATION_TAKEN")
      expect(e.details).toMatchObject({ abbreviation: a, list: "release" })
    }
  })

  test("same abbreviation with a different expansion -> TAKEN; same expansion -> unchanged (no-op)", async () => {
    const mi = await missionWith([ctrl("C1", "Project abbreviation tkdn means domestic component level")])
    const db = projectDb()
    const first = inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: "tkdn", expansion: "domestic component level", description: DESC, decision: "C1" }], ctx(mi)))
    expect(first).toMatchObject({ added: ["tkdn"], unchanged: [] })
    const again = inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: "tkdn", expansion: "domestic component level", description: DESC, decision: "C1" }], ctx(mi)))
    expect(again).toMatchObject({ added: [], unchanged: ["tkdn"] })
    const e = refusal(() => inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: "tkdn", expansion: "local content level", description: DESC, decision: "C1" }], ctx(mi))))
    expect(e.code).toBe("DATA_ABBREVIATION_TAKEN")
    expect(e.details).toMatchObject({ abbreviation: "tkdn", list: "project", expansion: "domestic component level" })
    expect(count(db)).toBe(1)
  })

  test("the same abbreviation twice in one call with different expansions -> TAKEN", async () => {
    const mi = await missionWith([ctrl("C1", "Project abbreviation tkdn means domestic component level")])
    const db = projectDb()
    const e = refusal(() =>
      inWrite(db, () =>
        addProjectAbbreviations(
          db,
          [
            { abbreviation: "tkdn", expansion: "domestic component level", description: DESC, decision: "C1" },
            { abbreviation: "tkdn", expansion: "local content level", description: DESC, decision: "C1" },
          ],
          ctx(mi),
        ),
      ),
    )
    expect(e.code).toBe("DATA_ABBREVIATION_TAKEN")
    expect(count(db)).toBe(0)
  })

  test("pattern, keyword and expansion failures -> DATA_NAME_INVALID; description outside 20-500 -> DATA_DESCRIPTION_MISSING", async () => {
    const mi = await missionWith([ctrl("C1", "Project abbreviations tkdn, select, t and Tk")])
    const db = projectDb()
    const one = (a: string, exp: string, desc = DESC) => refusal(() => inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: a, expansion: exp, description: desc, decision: "C1" }], ctx(mi))))
    expect(one("t", "time").code).toBe("DATA_NAME_INVALID")
    expect(one("Tk", "time").code).toBe("DATA_NAME_INVALID")
    expect(one("tk_dn", "time").code).toBe("DATA_NAME_INVALID")
    expect(one("select", "chosen value").details?.reason).toBe("keyword")
    expect(one("tkdn", "Domestic Component").code).toBe("DATA_NAME_INVALID")
    // a word of the expansion is itself an abbreviation (compiled list, release list, or the abbreviation itself)
    expect(one("tkdn", "domestic component amt").details?.reason).toBe("abbreviation")
    expect(one("tkdn", "tkdn level").details?.reason).toBe("abbreviation")
    expect(one("tkdn", "domestic component level", "terlalu pendek").code).toBe("DATA_DESCRIPTION_MISSING")
    expect(one("tkdn", "domestic component level", "x".repeat(501)).code).toBe("DATA_DESCRIPTION_MISSING")
    expect(count(db)).toBe(0)
  })
})

describe("G-2d: an agent-recorded decision is accepted (U15 PD-1); stored with the abbreviation", () => {
  test("controller decision: stored with decision id, by, autonomous 0, mission, row, created_at", async () => {
    const mi = await missionWith([ctrl("C7", "Project abbreviation TKDN (tingkat komponen dalam negeri) is allowed in names")])
    const db = projectDb()
    const r = inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: "tkdn", expansion: "domestic component level", description: DESC, decision: "C7" }], ctx(mi)))
    expect(r.added).toEqual(["tkdn"])
    expect(r.abbreviations.get("tkdn")).toBe("domestic component level")
    const stored = db.get<Record<string, unknown>>("SELECT * FROM meta_abbreviation WHERE abbreviation = 'tkdn'")
    expect(stored).toEqual({
      abbreviation: "tkdn",
      expansion: "domestic component level",
      description: DESC,
      decision_id: "C7",
      decision_by: "controller",
      decision_autonomous: 0,
      mission: mi,
      mission_row: "1",
      created_at: AT,
    })
    expect(listProjectAbbreviations(db)).toEqual([
      { abbreviation: "tkdn", expansion: "domestic component level", description: DESC, decisionId: "C7", decisionBy: "controller", decisionAutonomous: false, mission: mi, missionRow: "1", createdAt: AT },
    ])
  })

  test("autonomous controller decision: accepted, decision_autonomous 1", async () => {
    const mi = await missionWith([ctrl("C3", "Autonomous: abbreviation nm for name in the vendor headers", { autonomous: true })])
    const db = projectDb()
    inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: "nm", expansion: "name", description: "Singkatan nama yang dipakai di kepala kolom sumber", decision: "C3" }], ctx(mi)))
    expect(db.get<{ decision_by: string; decision_autonomous: number }>("SELECT decision_by, decision_autonomous FROM meta_abbreviation")).toEqual({ decision_by: "controller", decision_autonomous: 1 })
  })

  test("person decision (U) and chat-provenance decision are accepted too", async () => {
    const mi = await missionWith([])
    await store.transaction(async (t) => M.recordDecision(t, mi, { id: "U2", by: "user", date: "2026-11-24", text: "Allow mgr as manager" } as never, PERSON))
    const db = projectDb()
    inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: "mgr", expansion: "manager", description: "Pengelola atau manajer yang bertanggung jawab atas lokasi", decision: "U2" }], ctx(mi)))
    expect(db.get<{ decision_by: string }>("SELECT decision_by FROM meta_abbreviation")!.decision_by).toBe("user")
    // chat provenance is written by the host's chat path only; the check reads it as any recorded decision
    const chat: MissionDecision = { id: "U3", by: "user", date: "2026-11-24", text: "ok pakai singkatan tkdn", provenance: "chat" }
    expect(checkAbbreviationDecision([chat], "U3", "tkdn", "m").id).toBe("U3")
  })

  test("one decision may name several abbreviations; case-insensitive whole word", () => {
    const d: MissionDecision = { id: "C1", by: "controller", date: "2026-11-24", text: "Allow NM, mgr and Tkdn." }
    for (const a of ["nm", "mgr", "tkdn"]) expect(decisionNamesAbbreviation(d.text, a)).toBe(true)
    expect(decisionNamesAbbreviation(d.text, "mg")).toBe(false)
    expect(checkAbbreviationDecision([d], "C1", "mgr", "m").id).toBe("C1")
  })
})

describe("G-2d: the accepted abbreviation is used by the name check and the normaliser", () => {
  test("checkName refuses tkdn_value before, accepts it after the add", async () => {
    const mi = await missionWith([ctrl("C1", "Project abbreviation tkdn means domestic component level")])
    const db = projectDb()
    expect(() => checkName("tkdn_value", projectAbbreviationSet(readProjectAbbreviations(db)))).toThrow()
    inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: "tkdn", expansion: "domestic component level", description: DESC, decision: "C1" }], ctx(mi)))
    expect(() => checkName("tkdn_value", projectAbbreviationSet(readProjectAbbreviations(db)))).not.toThrow()
  })

  test("normaliser: tkdn_value meets domestic_component_level_value; the duplicate guard sees it", async () => {
    const mi = await missionWith([ctrl("C1", "Project abbreviation tkdn means domestic component level")])
    const db = projectDb()
    const before = readProjectAbbreviations(db)
    expect(normaliseTokens("tkdn_value", before)).not.toEqual(normaliseTokens("domestic_component_level_value", before))
    inWrite(db, () => addProjectAbbreviations(db, [{ abbreviation: "tkdn", expansion: "domestic component level", description: DESC, decision: "C1" }], ctx(mi)))
    const after = readProjectAbbreviations(db)
    expect(normaliseTokens("tkdn_value", after)).toEqual(normaliseTokens("domestic_component_level_value", after))
    const existing = [{ id: "product.domestic_component_level", term: "TKDN", type: "number", unit: "percent", description: "Persentase komponen dalam negeri produk" }]
    const e = refusal(() => guardConcept({ id: "product.tkdn", term: "Tingkat TKDN", type: "number", unit: "percent", description: "Nilai tingkat komponen dalam negeri" }, existing, after))
    expect(e.code).toBe("DATA_CONCEPT_DUPLICATE")
  })

  test("a later abbreviation of the same call may use none of the earlier ones in its expansion", async () => {
    const mi = await missionWith([ctrl("C1", "Project abbreviations tkdn and lvl")])
    const db = projectDb()
    const e = refusal(() =>
      inWrite(db, () =>
        addProjectAbbreviations(
          db,
          [
            { abbreviation: "lvl", expansion: "level", description: "Singkatan tingkat yang dipakai di kepala kolom", decision: "C1" },
            { abbreviation: "tkdn", expansion: "domestic component lvl", description: DESC, decision: "C1" },
          ],
          ctx(mi),
        ),
      ),
    )
    expect(e.details?.reason).toBe("abbreviation")
  })
})
