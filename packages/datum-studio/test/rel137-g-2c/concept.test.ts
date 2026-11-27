/**
 * Swarm 1.3.7 group G row G-2c: the `studio_data_concept` handler (spec G 3.3 lines 139-155; register rev 2 sections
 * 2.1, 3.1 rows 7-11, 5 rows 22-30; delta abbreviation 3).
 *
 * Verification (blueprint rev 3b): map refusals DATA_MAP_TYPE and DATA_MAP_UNIT; the glossary changes in the same call
 * (acceptance 6); the reply names the glossary path. Acceptance 2 complete: vendor.supplier_name after vendor.name with
 * synonym "supplier name" is refused DATA_CONCEPT_DUPLICATE with the candidate; with distinctFrom and a reason it is
 * stored and the reason shows in glossary.md. Abbreviations wired to G-2d (schema refuses malformed decision ids and an
 * 11th entry with SCHEMA_INVALID). A refused call stores nothing (one write turn).
 *
 * Runs under bun (`bun test`) and Node (`node --experimental-strip-types`). Fixtures live in the OS temp folder only.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { DataStoreHost } from "../../src/data-store/data-host.ts"
import type { MissionPathDeps } from "../../src/data-store/data-path.ts"
import { GLOSSARY_MARKER, GLOSSARY_REL } from "../../src/data-store/glossary.ts"
import { importData } from "../../src/data-store/import-core.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import type { DataConceptInput, DataConceptRegisterInput } from "../../src/data-store/types.ts"
import type { MissionDecision } from "../../src/store/mission/types.ts"
import { assertConceptInput, conceptData, DATA_CONCEPT_INPUT_SCHEMA, type ConceptDeps } from "../../src/mcp-host/data/concept.ts"
import { parseDateText, parseNumberBody, parseNumberText, readConceptValue, unitOfLabel } from "../../src/data-store/concept-values.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect } = T

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `g2c-${isBun ? "bun" : "node"}-`)))
const M = "2026-11-24_g2c"
const ROW = "3"
const AT = "2026-11-24T10:00:00.000Z"
let n = 0

const DECISIONS: MissionDecision[] = [
  { id: "U1", by: "user", date: "2026-11-24", text: "Approve the mission." },
  { id: "C1", by: "controller", date: "2026-11-24", text: "Use lkpp as the project abbreviation for the procurement agency." },
]

const CSV =
  [
    "Vendor Name,Price (Rp),City,Berat (ton),Aktif,Tanggal Gabung,Status,Website,Harga USD,Biaya",
    'PT Alfa,15.000,Jakarta,2,ya,24/11/2026,Lunas,https://alfa.example,100,"Rp 10.000"',
    'PT Beta,"1.250.000",Bandung,3,tidak,01/02/2025,Belum,https://beta.example,200,Rp 20.000',
  ].join("\n") + "\n"

interface Fx {
  root: string
  proj: string
  deps: MissionPathDeps
  host: DataStoreHost
  logs: { level: string; context: Record<string, unknown> }[]
  call: (i: Partial<DataConceptInput>, extra?: Partial<ConceptDeps>) => ReturnType<typeof conceptData>
  q: <R = Record<string, unknown>>(sql: string, p?: (string | number)[]) => R[]
  glossary: () => string
  glossaryPath: string
}

async function fixture(o: { db?: boolean; dataset?: boolean } = {}): Promise<Fx> {
  const root = join(BASE, `s${++n}`)
  const proj = join(root, "proj")
  mkdirSync(proj, { recursive: true })
  const deps: MissionPathDeps = { projectDirOf: (m) => (m === M ? proj : undefined), fileRoot: root }
  const host = new DataStoreHost()
  if (o.db !== false) {
    host.openMission(M, deps, { create: true })
    host.readMission(M, deps, (db) => applySystemMigrations(db, { release: "1.3.7-test", now: () => 1_764_000_000_000 }))
    await host.writeMission(M, deps, (db) => {
      db.run(`INSERT INTO "meta_source" ("id", "path", "sha256", "register_line", "status", "mission", "mission_row", "created_at", "updated_at") VALUES (?, ?, ?, ?, 'active', ?, NULL, ?, ?)`, [
        "SRC-013",
        "sources/SRC-013.csv",
        "b".repeat(64),
        3,
        M,
        AT,
        AT,
      ])
    })
    if (o.dataset !== false) {
      writeFileSync(join(proj, "vendors.csv"), CSV)
      await importData({ mission: M, row: ROW, source: "SRC-013", dataset: "vendor_list", path: "vendors.csv" }, { host, paths: deps, now: () => new Date(AT) })
    }
  }
  const logs: Fx["logs"] = []
  const call: Fx["call"] = (i, extra = {}) =>
    conceptData({ mission: M, row: ROW, ...i } as DataConceptInput, {
      host,
      paths: deps,
      decisions: { get: (m) => (m === M ? { mission: { decisions: DECISIONS } } : null) },
      now: () => new Date(AT),
      log: (level, _s, _e, context) => logs.push({ level, context }),
      ...extra,
    })
  const q: Fx["q"] = (sql, p = []) => host.readMission(M, deps, (db) => db.all(sql, p)) as never
  const glossaryPath = join(proj, "docs", "00_register", "glossary.md")
  const glossary = () => (existsSync(glossaryPath) ? readFileSync(glossaryPath, "utf8") : "")
  return { root, proj, deps, host, logs, call, q, glossary, glossaryPath }
}

async function errorOf(fn: () => unknown): Promise<{ code?: string; details?: Record<string, unknown>; message?: string }> {
  try {
    await fn()
  } catch (e) {
    return e as never
  }
  return {}
}

const count = (fx: Fx, table: string, where = "1") => fx.q<{ n: number }>(`SELECT count(*) AS n FROM "${table}" WHERE ${where}`)[0]!.n

const DESC = (s: string) => `${s} sebagaimana tercatat dalam sumber data proyek.`

const NAME: DataConceptRegisterInput = { id: "vendor.name", term: "Nama vendor", type: "text", description: DESC("Nama resmi perusahaan vendor"), synonyms: ["supplier name"] }
const SUPPLIER: DataConceptRegisterInput = {
  id: "vendor.supplier_name",
  term: "Nama pemasok induk",
  type: "text",
  description: DESC("Nama perusahaan induk yang memasok barang ke vendor"),
}
const REASON = "Pemasok induk adalah perusahaan lain di hulu rantai pasok, bukan vendor itu sendiri."
const PRICE: DataConceptRegisterInput = { id: "vendor.unit_price", term: "Harga satuan", type: "money", unit: "Rp", description: DESC("Harga satu unit barang dari vendor") }

// ---------------------------------------------------------------------------------------------------------------
describe("G-2c acceptance 2: duplicate meaning, distinctFrom reason stored and shown in glossary.md", () => {
  test("vendor.supplier_name after vendor.name (synonym 'supplier name') -> DATA_CONCEPT_DUPLICATE with the candidate; nothing stored", async () => {
    const fx = await fixture()
    await fx.call({ register: [NAME] })
    const before = fx.glossary()
    const e = await errorOf(() => fx.call({ register: [SUPPLIER] }))
    expect(e.code).toBe("DATA_CONCEPT_DUPLICATE")
    expect((e.details!.candidates as { id: string }[])[0]!.id).toBe("vendor.name")
    expect(e.details!.overridable).toBe(true)
    expect(count(fx, "meta_concept")).toBe(1)
    expect(fx.glossary()).toBe(before)
  })

  test("with distinctFrom and a reason it is stored; the reason is in meta_concept_distinction and glossary.md", async () => {
    const fx = await fixture()
    await fx.call({ register: [NAME] })
    const r = await fx.call({ register: [{ ...SUPPLIER, distinctFrom: [{ concept: "vendor.name", reason: REASON }] }] })
    expect(r.registered.added).toEqual(["vendor.supplier_name"])
    expect(fx.q(`SELECT "concept_id", "distinct_from", "reason" FROM "meta_concept_distinction"`)).toEqual([
      { concept_id: "vendor.supplier_name", distinct_from: "vendor.name", reason: REASON },
    ])
    const g = fx.glossary()
    expect(g).toContain("### Nama pemasok induk")
    expect(g).toContain("- Berbeda dari:")
    expect(g).toContain(`  - \`vendor.name\`: ${REASON}`)
    expect(r.glossary.terms).toBe(2)
  })

  test("a reason under 20 characters does not count: still DATA_CONCEPT_DUPLICATE, nothing stored", async () => {
    const fx = await fixture()
    await fx.call({ register: [NAME] })
    const e = await errorOf(() => fx.call({ register: [{ ...SUPPLIER, distinctFrom: [{ concept: "vendor.name", reason: "lain" }] }] }))
    expect(e.code).toBe("DATA_CONCEPT_DUPLICATE")
    expect(count(fx, "meta_concept_distinction")).toBe(0)
  })

  test("distinctFrom naming a concept outside the entity -> DATA_CONCEPT_UNKNOWN", async () => {
    const fx = await fixture()
    await fx.call({ register: [NAME] })
    const e = await errorOf(() => fx.call({ register: [{ ...SUPPLIER, distinctFrom: [{ concept: "product.name", reason: REASON }] }] }))
    expect(e.code).toBe("DATA_CONCEPT_UNKNOWN")
  })
})

describe("G-2c acceptance 6: glossary in the same call, byte-identical, reply names the path", () => {
  test("register writes glossary.md in the same call; reply glossary {path, terms}; sentence names the path", async () => {
    const fx = await fixture()
    expect(fx.glossary()).toBe("")
    const r = await fx.call({ register: [NAME, PRICE] })
    expect(r.glossary).toEqual({ path: GLOSSARY_REL, terms: 2 })
    expect(r.glossary.path).toBe("docs/00_register/glossary.md")
    expect(r.sentence).toContain("glosarium docs/00_register/glossary.md (2 istilah)")
    expect(r.sentence).toContain("2 konsep baru")
    const g = fx.glossary()
    expect(g.split("\n")[0]).toBe(GLOSSARY_MARKER)
    expect(g).toContain("### Harga satuan")
    expect(g).toContain("satuan: IDR")
  })

  test("the same call twice: nothing added, glossary.md byte-identical", async () => {
    const fx = await fixture()
    await fx.call({ register: [NAME, PRICE] })
    const first = readFileSync(fx.glossaryPath)
    const r = await fx.call({ register: [NAME, PRICE] })
    expect(r.registered).toEqual({ added: [], updated: [] })
    expect(r.sentence).toContain("Kamus tidak berubah")
    expect(Buffer.compare(first, readFileSync(fx.glossaryPath))).toBe(0)
  })

  test("a map changes the glossary in the same call (where used)", async () => {
    const fx = await fixture()
    await fx.call({ register: [PRICE] })
    const before = fx.glossary()
    const r = await fx.call({ map: [{ dataset: "vendor_list", column: "price_rp", concept: "vendor.unit_price" }] })
    expect(r.mapped).toBe(1)
    const after = fx.glossary()
    expect(after === before).toBe(false)
    expect(after).toContain("`src_src013_vendor_list.price_rp`")
  })

  test("hand-written glossary.md -> DATA_GLOSSARY_HANDWRITTEN, the dictionary change is rolled back", async () => {
    const fx = await fixture()
    mkdirSync(join(fx.proj, "docs", "00_register"), { recursive: true })
    writeFileSync(fx.glossaryPath, "# Glosarium saya\n")
    const e = await errorOf(() => fx.call({ register: [NAME] }))
    expect(e.code).toBe("DATA_GLOSSARY_HANDWRITTEN")
    expect(count(fx, "meta_concept")).toBe(0)
    expect(fx.glossary()).toBe("# Glosarium saya\n")
  })
})

describe("G-2c map refusals: DATA_MAP_TYPE", () => {
  test("text values mapped to a money concept -> DATA_MAP_TYPE with source rows; nothing stored", async () => {
    const fx = await fixture()
    await fx.call({ register: [PRICE] })
    const e = await errorOf(() => fx.call({ map: [{ dataset: "vendor_list", column: "city", concept: "vendor.unit_price" }] }))
    expect(e.code).toBe("DATA_MAP_TYPE")
    expect(e.details!.reason).toBe("value")
    expect(e.details!.sampled).toBe(2)
    expect(e.details!.failed).toBe(2)
    expect((e.details!.samples as { sourceRow: number }[]).map((s) => s.sourceRow)).toEqual([2, 3])
    expect(e.message).toContain("source rows 2, 3")
    expect(e.message!.includes("Jakarta")).toBe(false)
    expect(count(fx, "meta_mapping")).toBe(0)
  })

  test("date without dateFormat -> DATA_MAP_TYPE; with DD/MM/YYYY accepted", async () => {
    const fx = await fixture()
    await fx.call({ register: [{ id: "vendor.joined_on", term: "Tanggal bergabung", type: "date", description: DESC("Tanggal vendor terdaftar") }] })
    const e = await errorOf(() => fx.call({ map: [{ dataset: "vendor_list", column: "tanggal_gabung", concept: "vendor.joined_on" }] }))
    expect(e.code).toBe("DATA_MAP_TYPE")
    const r = await fx.call({ map: [{ dataset: "vendor_list", column: "tanggal_gabung", concept: "vendor.joined_on", transform: { dateFormat: "DD/MM/YYYY" } }] })
    expect(r.mapped).toBe(1)
    expect(fx.q(`SELECT "transform" FROM "meta_mapping"`)).toEqual([{ transform: '{"dateFormat":"DD/MM/YYYY"}' }])
  })

  test("enum: source text outside the enum -> DATA_MAP_TYPE; enumMap to the enum accepted; enumMap to a foreign value -> reason enumMap", async () => {
    const fx = await fixture()
    await fx.call({ register: [{ id: "vendor.payment_status", term: "Status pembayaran", type: "enum:paid|unpaid", description: DESC("Status pembayaran tagihan vendor") }] })
    // "status" is a raw-table system column, so the import named the source column status_2 (G-2a slugger)
    const base = { dataset: "vendor_list", column: "status_2", concept: "vendor.payment_status" }
    expect((await errorOf(() => fx.call({ map: [base] }))).code).toBe("DATA_MAP_TYPE")
    const bad = await errorOf(() => fx.call({ map: [{ ...base, transform: { enumMap: { Lunas: "paid", Belum: "open" } } }] }))
    expect(bad.code).toBe("DATA_MAP_TYPE")
    expect(bad.details!.reason).toBe("enumMap")
    const r = await fx.call({ map: [{ ...base, transform: { enumMap: { Lunas: "paid", Belum: "unpaid" } } }] })
    expect(r.mapped).toBe(1)
  })

  test("a transform that does not fit the type -> DATA_MAP_TYPE reason transform", async () => {
    const fx = await fixture()
    await fx.call({ register: [{ id: "vendor.city", term: "Kota", type: "text", description: DESC("Kota kantor pusat vendor") }] })
    const e = await errorOf(() => fx.call({ map: [{ dataset: "vendor_list", column: "city", concept: "vendor.city", transform: { factor: 2 } }] }))
    expect(e.code).toBe("DATA_MAP_TYPE")
    expect(e.details!.reason).toBe("transform")
  })

  test("boolean (ya/tidak), url and text map", async () => {
    const fx = await fixture()
    await fx.call({
      register: [
        { id: "vendor.is_active", term: "Vendor aktif", type: "boolean", description: DESC("Penanda vendor masih aktif bekerja sama") },
        { id: "vendor.website", term: "Situs web", type: "url", description: DESC("Alamat situs web resmi vendor") },
        { id: "vendor.city", term: "Kota", type: "text", description: DESC("Kota kantor pusat vendor") },
      ],
    })
    const r = await fx.call({
      map: [
        { dataset: "vendor_list", column: "aktif", concept: "vendor.is_active" },
        { dataset: "vendor_list", column: "website", concept: "vendor.website" },
        { dataset: "vendor_list", column: "city", concept: "vendor.city" },
      ],
    })
    expect(r.mapped).toBe(3)
    expect(count(fx, "meta_mapping")).toBe(3)
  })
})

describe("G-2c map refusals: DATA_MAP_UNIT", () => {
  test("label unit ton, concept unit kg, no factor -> DATA_MAP_UNIT; factor 1000 accepted", async () => {
    const fx = await fixture()
    await fx.call({ register: [{ id: "vendor.weight", term: "Berat kiriman", type: "number", unit: "kg", description: DESC("Berat kiriman per pesanan") }] })
    const base = { dataset: "vendor_list", column: "berat_ton", concept: "vendor.weight" }
    const e = await errorOf(() => fx.call({ map: [base] }))
    expect(e.code).toBe("DATA_MAP_UNIT")
    expect(e.details!.where).toBe("label")
    expect(e.details!.sourceUnits).toEqual(["ton"])
    expect(e.details!.unit).toBe("kg")
    expect(count(fx, "meta_mapping")).toBe(0)
    const r = await fx.call({ map: [{ ...base, transform: { factor: 1000 } }] })
    expect(r.mapped).toBe(1)
  })

  test("label unit USD against an IDR concept -> DATA_MAP_UNIT; Rp label against IDR accepted (alias)", async () => {
    const fx = await fixture()
    await fx.call({ register: [PRICE] })
    const e = await errorOf(() => fx.call({ map: [{ dataset: "vendor_list", column: "harga_usd", concept: "vendor.unit_price" }] }))
    expect(e.code).toBe("DATA_MAP_UNIT")
    expect(e.details!.sourceUnits).toEqual(["USD"])
    const r = await fx.call({ map: [{ dataset: "vendor_list", column: "price_rp", concept: "vendor.unit_price" }] })
    expect(r.mapped).toBe(1)
  })

  test("unit written in the values (Rp 10.000) against a USD concept -> DATA_MAP_UNIT where values", async () => {
    const fx = await fixture()
    await fx.call({ register: [{ id: "vendor.fee", term: "Biaya layanan", type: "money", unit: "USD", description: DESC("Biaya layanan tahunan vendor") }] })
    const e = await errorOf(() => fx.call({ map: [{ dataset: "vendor_list", column: "biaya", concept: "vendor.fee" }] }))
    expect(e.code).toBe("DATA_MAP_UNIT")
    expect(e.details!.where).toBe("values")
    expect(e.details!.sourceUnits).toEqual(["IDR"])
  })
})

describe("G-2c map refusals: DATA_CONCEPT_UNKNOWN, DATA_COLUMN_UNKNOWN", () => {
  test("map to an unregistered concept -> DATA_CONCEPT_UNKNOWN", async () => {
    const fx = await fixture()
    const e = await errorOf(() => fx.call({ map: [{ dataset: "vendor_list", column: "city", concept: "vendor.city" }] }))
    expect(e.code).toBe("DATA_CONCEPT_UNKNOWN")
  })

  test("unknown column -> DATA_COLUMN_UNKNOWN with the columns; the source label names the column as suggestion", async () => {
    const fx = await fixture()
    await fx.call({ register: [PRICE] })
    const e = await errorOf(() => fx.call({ map: [{ dataset: "vendor_list", column: "Price (Rp)", concept: "vendor.unit_price" }] }))
    expect(e.code).toBe("DATA_COLUMN_UNKNOWN")
    expect(e.details!.suggestion).toBe("price_rp")
    expect(e.details!.columns as string[]).toContain("price_rp")
  })

  test("unknown dataset -> DATA_COLUMN_UNKNOWN reason dataset", async () => {
    const fx = await fixture()
    await fx.call({ register: [PRICE] })
    const e = await errorOf(() => fx.call({ map: [{ dataset: "price_list", column: "price", concept: "vendor.unit_price" }] }))
    expect(e.code).toBe("DATA_COLUMN_UNKNOWN")
    expect(e.details!.reason).toBe("dataset")
  })
})

describe("G-2c register and map in one call; one write turn", () => {
  test("a concept registered in the call is mapped in the same call", async () => {
    const fx = await fixture()
    const r = await fx.call({ register: [PRICE], map: [{ dataset: "vendor_list", column: "price_rp", concept: "vendor.unit_price" }] })
    expect(r.registered.added).toEqual(["vendor.unit_price"])
    expect(r.mapped).toBe(1)
    expect(r.sentence).toContain("1 konsep baru, 1 kolom sumber dipetakan")
  })

  test("a refused map rolls back the registered concepts of the same call", async () => {
    const fx = await fixture()
    const e = await errorOf(() => fx.call({ register: [PRICE], map: [{ dataset: "vendor_list", column: "city", concept: "vendor.unit_price" }] }))
    expect(e.code).toBe("DATA_MAP_TYPE")
    expect(count(fx, "meta_concept")).toBe(0)
    expect(fx.glossary()).toBe("")
  })

  test("remapping a column replaces its concept (one mapping per raw column)", async () => {
    const fx = await fixture()
    await fx.call({
      register: [
        { id: "vendor.city", term: "Kota", type: "text", description: DESC("Kota kantor pusat vendor") },
        {
          id: "vendor.branch_city",
          term: "Kota cabang",
          type: "text",
          description: DESC("Kota cabang utama vendor yang melayani proyek"),
          distinctFrom: [{ concept: "vendor.city", reason: "Kota cabang yang melayani proyek, bukan kota kantor pusat." }],
        },
      ],
    })
    await fx.call({ map: [{ dataset: "vendor_list", column: "city", concept: "vendor.city" }] })
    await fx.call({ map: [{ dataset: "vendor_list", column: "city", concept: "vendor.branch_city" }] })
    expect(fx.q(`SELECT "concept_id" FROM "meta_mapping"`)).toEqual([{ concept_id: "vendor.branch_city" }])
  })

  test("DATA_DB_MISSING without a project database", async () => {
    const fx = await fixture({ db: false })
    expect((await errorOf(() => fx.call({ register: [NAME] }))).code).toBe("DATA_DB_MISSING")
  })
})

describe("G-2c register rules", () => {
  test("unit alias Rp stored as IDR; description under 20 characters -> DATA_DESCRIPTION_MISSING", async () => {
    const fx = await fixture()
    await fx.call({ register: [PRICE] })
    expect(fx.q(`SELECT "unit" FROM "meta_concept"`)).toEqual([{ unit: "IDR" }])
    const e = await errorOf(() => fx.call({ register: [{ ...NAME, description: "Nama vendor." }] }))
    expect(e.code).toBe("DATA_DESCRIPTION_MISSING")
  })

  test("name rules: unlisted abbreviation and unit in the name are refused; type conventions apply", async () => {
    const fx = await fixture()
    expect((await errorOf(() => fx.call({ register: [{ ...NAME, id: "vendor.nm" }] }))).code).toBe("DATA_NAME_ABBREVIATION")
    expect((await errorOf(() => fx.call({ register: [{ ...PRICE, id: "vendor.price_idr" }] }))).code).toBe("DATA_NAME_INVALID")
    expect((await errorOf(() => fx.call({ register: [{ id: "vendor.active", term: "Aktif", type: "boolean", description: DESC("Penanda vendor aktif") }] }))).code).toBe("DATA_NAME_INVALID")
  })

  test("an update adds synonyms (never removes) and is listed as updated", async () => {
    const fx = await fixture()
    await fx.call({ register: [NAME] })
    const r = await fx.call({ register: [{ ...NAME, synonyms: ["nama perusahaan"] }] })
    expect(r.registered).toEqual({ added: [], updated: ["vendor.name"] })
    expect(fx.q(`SELECT "synonym" FROM "meta_synonym" ORDER BY "synonym"`)).toEqual([{ synonym: "nama perusahaan" }, { synonym: "supplier name" }])
  })

  test("type change: allowed while unmapped; refused DATA_MAP_TYPE reason in-use once mapped", async () => {
    const fx = await fixture()
    const city: DataConceptRegisterInput = { id: "vendor.city", term: "Kota", type: "text", description: DESC("Kota kantor pusat vendor") }
    await fx.call({ register: [city] })
    const r = await fx.call({ register: [{ ...city, type: "enum:Jakarta|Bandung" }] })
    expect(r.registered.updated).toEqual(["vendor.city"])
    await fx.call({ map: [{ dataset: "vendor_list", column: "city", concept: "vendor.city" }] })
    const e = await errorOf(() => fx.call({ register: [city] }))
    expect(e.code).toBe("DATA_MAP_TYPE")
    expect(e.details!.reason).toBe("in-use")
  })
})

describe("G-2c abbreviations wired to G-2d", () => {
  const LKPP = { abbreviation: "lkpp", expansion: "procurement agency", description: "Lembaga Kebijakan Pengadaan Barang/Jasa Pemerintah.", decision: "C1" }
  const CODE: DataConceptRegisterInput = { id: "vendor.lkpp_code", term: "Kode LKPP", type: "text", description: DESC("Kode registrasi vendor di LKPP") }

  test("an unlisted abbreviation in a name is refused until the same call adds it with a decision", async () => {
    const fx = await fixture()
    expect((await errorOf(() => fx.call({ register: [CODE] }))).code).toBe("DATA_NAME_ABBREVIATION")
    const r = await fx.call({ abbreviations: [LKPP], register: [CODE] })
    expect(r.abbreviations).toEqual({ added: ["lkpp"], unchanged: [] })
    expect(r.registered.added).toEqual(["vendor.lkpp_code"])
    expect(r.sentence).toContain("1 singkatan proyek baru")
    expect(fx.q(`SELECT "abbreviation", "decision_id", "decision_by", "mission", "mission_row" FROM "meta_abbreviation"`)).toEqual([
      { abbreviation: "lkpp", decision_id: "C1", decision_by: "controller", mission: M, mission_row: ROW },
    ])
    const g = fx.glossary()
    expect(g).toContain("## Singkatan")
    expect(g).toContain("| lkpp | procurement agency |")
  })

  test("R-G14: a decision not in this mission -> DATA_ABBREVIATION_DECISION; the register of the call is not stored", async () => {
    const fx = await fixture()
    const e = await errorOf(() => fx.call({ abbreviations: [{ ...LKPP, decision: "C9" }], register: [CODE] }))
    expect(e.code).toBe("DATA_ABBREVIATION_DECISION")
    expect(e.details!.reason).toBe("unknown")
    expect(count(fx, "meta_abbreviation")).toBe(0)
    expect(count(fx, "meta_concept")).toBe(0)
  })

  test("a decision that does not name the abbreviation -> DATA_ABBREVIATION_DECISION not_named", async () => {
    const fx = await fixture()
    const e = await errorOf(() => fx.call({ abbreviations: [{ ...LKPP, decision: "U1" }] }))
    expect(e.code).toBe("DATA_ABBREVIATION_DECISION")
    expect(e.details!.reason).toBe("not_named")
  })
})

describe("G-2c closed schema: SCHEMA_INVALID before anything is opened", () => {
  const cases: [string, Record<string, unknown>][] = [
    ["malformed decision id X1", { abbreviations: [{ abbreviation: "lkpp", expansion: "procurement agency", description: "x".repeat(25), decision: "X1" }] }],
    ["malformed decision id C01", { abbreviations: [{ abbreviation: "lkpp", expansion: "procurement agency", description: "x".repeat(25), decision: "C01" }] }],
    ["request id D-1 is not a decision", { abbreviations: [{ abbreviation: "lkpp", expansion: "procurement agency", description: "x".repeat(25), decision: "D-1" }] }],
    [
      "11 abbreviations in one call",
      { abbreviations: Array.from({ length: 11 }, (_, i) => ({ abbreviation: `abc${String.fromCharCode(97 + i)}`, expansion: "some words", description: "x".repeat(25), decision: "C1" })) },
    ],
    ["money without unit", { register: [{ id: "vendor.unit_price", term: "Harga", type: "money", description: "x".repeat(25) }] }],
    ["unknown type", { register: [{ id: "vendor.unit_price", term: "Harga", type: "decimal", description: "x".repeat(25) }] }],
    ["51 register entries", { register: Array.from({ length: 51 }, (_, i) => ({ id: `vendor.a${i}`, term: "t", type: "text", description: "x".repeat(25) })) }],
    ["201 map entries", { map: Array.from({ length: 201 }, () => ({ dataset: "vendor_list", column: "city", concept: "vendor.city" })) }],
    ["extra property", { register: [{ ...NAME, colour: "red" }] }],
    ["nothing to do", {}],
    ["factor 0", { map: [{ dataset: "vendor_list", column: "city", concept: "vendor.city", transform: { factor: 0 } }] }],
    ["bad row id", { row: "S1-3", register: [NAME] }],
  ]
  for (const [name, args] of cases) {
    test(name, async () => {
      const fx = await fixture()
      const e = await errorOf(() => fx.call(args as Partial<DataConceptInput>))
      expect(e.code).toBe("SCHEMA_INVALID")
      expect(count(fx, "meta_abbreviation") + count(fx, "meta_concept") + count(fx, "meta_mapping")).toBe(0)
    })
  }

  test("10 abbreviations pass the schema; the schema is closed (additionalProperties false at every level)", () => {
    assertConceptInput({
      mission: M,
      row: ROW,
      abbreviations: Array.from({ length: 10 }, (_, i) => ({ abbreviation: `abc${String.fromCharCode(97 + i)}`, expansion: "some words", description: "x".repeat(25), decision: "C1" })),
    })
    const s = DATA_CONCEPT_INPUT_SCHEMA
    expect(s.additionalProperties).toBe(false)
    expect(s.properties.abbreviations.items.additionalProperties).toBe(false)
    expect(s.properties.register.items.additionalProperties).toBe(false)
    expect(s.properties.register.items.properties.distinctFrom.items.additionalProperties).toBe(false)
    expect(s.properties.map.items.additionalProperties).toBe(false)
    expect(s.properties.map.items.properties.transform.additionalProperties).toBe(false)
  })
})

describe("G-2c handler and log", () => {
  // 1.3.7 G-V5E (G4-3): the extension calls `conceptData` directly; the test-only handler factory is gone.
  test("conceptData, as the extension calls it, gives the reply", async () => {
    const fx = await fixture()
    const r = await conceptData({ mission: M, row: ROW, register: [NAME] }, { host: fx.host, paths: fx.deps, decisions: { get: () => null }, now: () => new Date(AT) })
    expect(r.registered.added).toEqual(["vendor.name"])
    expect(r.glossary.path).toBe(GLOSSARY_REL)
  })

  test("R-G11: log lines carry ids, codes and counts, never descriptions, terms or values", async () => {
    const fx = await fixture()
    await fx.call({ register: [NAME, PRICE], map: [{ dataset: "vendor_list", column: "price_rp", concept: "vendor.unit_price" }] })
    await errorOf(() => fx.call({ map: [{ dataset: "vendor_list", column: "city", concept: "vendor.unit_price" }] }))
    const text = JSON.stringify(fx.logs)
    expect(text.includes("Nama resmi")).toBe(false)
    expect(text.includes("Nama vendor")).toBe(false)
    expect(text.includes("Jakarta")).toBe(false)
    expect(fx.logs.some((l) => l.level === "warn" && l.context.code === "DATA_MAP_TYPE")).toBe(true)
    expect(fx.logs.some((l) => l.level === "info" && l.context.mapped === 1)).toBe(true)
  })
})

describe("G-2c value readers (shared with G-5a)", () => {
  test("numbers: Indonesian and English grouping, decimal mark, units", () => {
    expect(parseNumberBody("15.000")).toBe(15000)
    expect(parseNumberBody("1.250.000")).toBe(1250000)
    expect(parseNumberBody("1,000")).toBe(1000)
    expect(parseNumberBody("2,5")).toBe(2.5)
    expect(parseNumberBody("1.5")).toBe(1.5)
    expect(parseNumberBody("0.125")).toBe(0.125)
    expect(parseNumberBody("1.234.567,89")).toBe(1234567.89)
    expect(parseNumberBody("1,234,567.89")).toBe(1234567.89)
    expect(parseNumberBody("1 420")).toBe(1420)
    expect(parseNumberBody("-3")).toBe(-3)
    expect(parseNumberBody("1.2.3")).toBeNull()
    expect(parseNumberBody("abc")).toBeNull()
    expect(parseNumberText("Rp 15.000")).toEqual({ value: 15000, unit: "Rp" })
    expect(parseNumberText("Rp. 15.000")).toEqual({ value: 15000, unit: "Rp" })
    expect(parseNumberText("$100")).toEqual({ value: 100, unit: "$" })
    expect(parseNumberText("12 kg")).toEqual({ value: 12, unit: "kg" })
    expect(parseNumberText("12%")).toEqual({ value: 12, unit: "%" })
    expect(parseNumberText("12 apel")).toBeNull()
  })

  test("labels: unit in brackets or as last word; non-units ignored", () => {
    expect(unitOfLabel("Harga Satuan (Rp)", "IDR")).toBe("Rp")
    expect(unitOfLabel("Berat [ton]", "kg")).toBe("ton")
    expect(unitOfLabel("Harga USD", "IDR")).toBe("USD")
    expect(unitOfLabel("Catatan (opsional)", null)).toBe(undefined)
    expect(unitOfLabel("Harga", "IDR")).toBe(undefined)
  })

  test("dates, booleans, integers", () => {
    expect(parseDateText("2026-11-24", "date")).toBe("2026-11-24")
    expect(parseDateText("2026-02-30", "date")).toBeNull()
    expect(parseDateText("24/11/2026", "date", "DD/MM/YYYY")).toBe("2026-11-24")
    expect(parseDateText("2026-11-24 13:05", "datetime")).toBe("2026-11-24T13:05:00Z")
    expect(readConceptValue("tidak", "boolean", undefined, null)).toEqual({ ok: true, text: "0" })
    expect(readConceptValue("2,5", "integer", undefined, null).ok).toBe(false)
    expect(readConceptValue("2,5", "integer", { factor: 2 }, null)).toEqual({ ok: true, num: 5 })
  })
})
