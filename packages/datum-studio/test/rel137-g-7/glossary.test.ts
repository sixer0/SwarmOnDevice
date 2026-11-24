/**
 * Swarm 1.3.7 group G row G-7: glossary render and glossaryBlock (spec G 3.8, acceptance 6; register rev 2 sections
 * 4 and 6; delta abbreviation 6; security R-G5).
 *
 * Runs under bun (`bun test`, bun:sqlite) and under Node (`node --experimental-strip-types`, node:sqlite through the
 * `#sqlite` seam and the store's test harness). Each case opens a real data file (G-1a, create) and applies D0001
 * (G-1b), then writes dictionary rows directly, as the data tools will.
 */
import { createHash } from "node:crypto"
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, symlinkSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { SqliteDb } from "../../src/store/driver-types.ts"
import { openDataFile } from "../../src/data-store/data-file.ts"
import { resolveDataPath, type DataPath } from "../../src/data-store/data-path.ts"
import { applySystemMigrations } from "../../src/data-store/system-migrations.ts"
import {
  GLOSSARY_BLOCK_X_KEY,
  GLOSSARY_MARKER,
  GLOSSARY_REL,
  currentGlossary,
  escapeCellStart,
  glossaryBlockOf,
  glossaryBlockSha,
  glossaryFilePath,
  readGlossaryModel,
  renderGlossaryMarkdown,
  writeGlossary,
} from "../../src/data-store/glossary.ts"

const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== "undefined"
const T = (isBun ? await import("bun:test") : await import("../../src/store/test-harness.node.ts")) as unknown as typeof import("../../src/store/test-harness.node.ts")
const { describe, test, expect } = T

const BASE = realpathSync(mkdtempSync(join(tmpdir(), `g7-${isBun ? "bun" : "node"}-`)))
let n = 0
const AT = "2026-11-24T10:00:00.000Z"
const SHA = "b".repeat(64)
const M = "2026-11-24_m"

interface Fixture {
  db: SqliteDb
  p: DataPath
  file: string
}

function fresh(): Fixture {
  const root = join(BASE, `s${++n}`)
  const project = join(root, "proj")
  mkdirSync(project, { recursive: true })
  const p = resolveDataPath(project, root)
  const r = openDataFile(p, { create: true })
  if ("missing" in r) throw new Error("expected a file")
  applySystemMigrations(r.db, { release: "1.3.7-test", now: () => 1_764_000_000_000 })
  return { db: r.db, p, file: glossaryFilePath(p) }
}

function concept(db: SqliteDb, id: string, term: string, type: string, unit: string | null, description: string, status = "active", promoted = 0) {
  const [entity, attribute] = id.split(".")
  db.run(
    `INSERT INTO "meta_concept" ("id","entity","attribute","term","type","unit","description","promoted","status","mission","mission_row","created_at","updated_at") VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, entity, attribute, term, type, unit, description, promoted, status, M, "S1", AT, AT],
  )
}
function synonym(db: SqliteDb, id: string, s: string) {
  db.run(`INSERT INTO "meta_synonym" ("concept_id","synonym","mission","mission_row","created_at") VALUES (?,?,?,?,?)`, [id, s, M, "S1", AT])
}
function distinct(db: SqliteDb, id: string, other: string, reason: string) {
  db.run(`INSERT INTO "meta_concept_distinction" ("concept_id","distinct_from","reason","mission","mission_row","created_at") VALUES (?,?,?,?,?,?)`, [id, other, reason, M, "S1", AT])
}
function abbreviation(db: SqliteDb, a: string, expansion: string, description: string, decision: string, by: "user" | "controller") {
  db.run(
    `INSERT INTO "meta_abbreviation" ("abbreviation","expansion","description","decision_id","decision_by","decision_autonomous","mission","mission_row","created_at") VALUES (?,?,?,?,?,?,?,?,?)`,
    [a, expansion, description, decision, by, 0, M, "S1", AT],
  )
}
function mapping(db: SqliteDb, dataset: string, table: string, column: string, conceptId: string) {
  if (!db.get(`SELECT 1 FROM "meta_source" WHERE "id" = 'SRC-001'`)) {
    db.run(`INSERT INTO "meta_source" ("id","path","sha256","register_line","mission","mission_row","created_at","updated_at") VALUES (?,?,?,?,?,?,?,?)`, ["SRC-001", "docs/x.csv", SHA, 1, M, "S1", AT, AT])
  }
  if (!db.get(`SELECT 1 FROM "meta_dataset" WHERE "name" = ?`, [dataset])) {
    db.run(`INSERT INTO "meta_dataset" ("name","source","table_name","format","path","mission","mission_row","created_at","updated_at") VALUES (?,?,?,?,?,?,?,?,?)`, [dataset, "SRC-001", table, "csv", "docs/x.csv", M, "S1", AT, AT])
  }
  db.run(`INSERT INTO "meta_column" ("dataset","column_name","source_label","position","mission","mission_row","created_at") VALUES (?,?,?,?,?,?,?)`, [dataset, column, column, 1, M, "S1", AT])
  db.run(`INSERT INTO "meta_mapping" ("dataset","column_name","concept_id","mission","mission_row","created_at","updated_at") VALUES (?,?,?,?,?,?,?)`, [dataset, column, conceptId, M, "S1", AT, AT])
}

const DESC_NAME = "Nama resmi pemasok sebagaimana tertulis pada dokumen pengadaan."
const DESC_SUPPLIER = "Nama pemasok pada daftar harga, bisa berupa nama dagang yang berbeda."
const DESC_PRICE = "Harga satuan barang sebelum pajak menurut daftar harga pemasok."

/** The acceptance-2/6 dictionary: two vendor concepts with a distinction, a money concept, an abbreviation. */
function seed(db: SqliteDb) {
  concept(db, "vendor.name", "Nama pemasok", "text", null, DESC_NAME)
  concept(db, "vendor.supplier_name", "Nama dagang pemasok", "text", null, DESC_SUPPLIER)
  concept(db, "product.unit_price", "Harga satuan", "money", "IDR", DESC_PRICE)
  synonym(db, "vendor.name", "nama vendor")
  synonym(db, "vendor.name", "penyedia")
  distinct(db, "vendor.supplier_name", "vendor.name", "Nama dagang pada daftar harga, bukan nama badan hukum pada kontrak.")
  abbreviation(db, "nm", "name", "Singkatan nama dari sistem ERP lama.", "U3", "user")
  mapping(db, "price_list", "src_src001_price_list", "unit_price", "product.unit_price")
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn()
  } catch (e) {
    return (e as { code?: string }).code
  }
  return undefined
}

const sha256 = (b: Buffer | string) => createHash("sha256").update(b).digest("hex")

describe("G-7 render: deterministic (acceptance 6)", () => {
  test("two renders and two writes are byte-identical; the second write does not touch the file", () => {
    const f = fresh()
    seed(f.db)
    const a = renderGlossaryMarkdown(readGlossaryModel(f.db))
    const b = renderGlossaryMarkdown(readGlossaryModel(f.db))
    expect(a).toBe(b)
    const w1 = writeGlossary(f.p, f.db)
    const bytes1 = readFileSync(f.file)
    const w2 = writeGlossary(f.p, f.db)
    const bytes2 = readFileSync(f.file)
    expect(w1.written).toBe(true)
    expect(w2.written).toBe(false)
    expect(sha256(bytes1)).toBe(sha256(bytes2))
    expect(bytes1.toString("utf8")).toBe(a)
    expect(w1.sha256).toBe(sha256(bytes1))
    expect(w1.path).toBe(GLOSSARY_REL)
    expect(w1.terms).toBe(3)
    expect(w1.abbreviations).toBe(1)
    expect(w1.bytes).toBe(bytes1.length)
  })

  test("insertion order does not change the bytes", () => {
    const f1 = fresh()
    seed(f1.db)
    const f2 = fresh()
    abbreviation(f2.db, "nm", "name", "Singkatan nama dari sistem ERP lama.", "U3", "user")
    concept(f2.db, "product.unit_price", "Harga satuan", "money", "IDR", DESC_PRICE)
    concept(f2.db, "vendor.supplier_name", "Nama dagang pemasok", "text", null, DESC_SUPPLIER)
    concept(f2.db, "vendor.name", "Nama pemasok", "text", null, DESC_NAME)
    distinct(f2.db, "vendor.supplier_name", "vendor.name", "Nama dagang pada daftar harga, bukan nama badan hukum pada kontrak.")
    synonym(f2.db, "vendor.name", "penyedia")
    synonym(f2.db, "vendor.name", "nama vendor")
    mapping(f2.db, "price_list", "src_src001_price_list", "unit_price", "product.unit_price")
    expect(currentGlossary(f2.db).text).toBe(currentGlossary(f1.db).text)
  })

  test("a dictionary change changes the file and its sha256 in the next write", () => {
    const f = fresh()
    seed(f.db)
    const w1 = writeGlossary(f.p, f.db)
    synonym(f.db, "product.unit_price", "harga per unit")
    const w2 = writeGlossary(f.p, f.db)
    expect(w2.written).toBe(true)
    expect(w2.sha256 === w1.sha256).toBe(false)
    expect(readFileSync(f.file, "utf8")).toContain("- Sinonim: harga per unit")
  })

  test("an empty dictionary renders the marker, both sections and zero counts", () => {
    const f = fresh()
    const w = writeGlossary(f.p, f.db)
    const text = readFileSync(f.file, "utf8")
    expect(text.split("\n")[0]).toBe(GLOSSARY_MARKER)
    expect(text).toContain("Belum ada istilah.")
    expect(text).toContain("## Singkatan")
    expect(w.terms).toBe(0)
  })
})

describe("G-7 render: content", () => {
  test("marker first; terms sorted by term; concept id, meaning, type and unit, synonyms, distinct-from reason, where used", () => {
    const f = fresh()
    seed(f.db)
    writeGlossary(f.p, f.db)
    const text = readFileSync(f.file, "utf8")
    const lines = text.split("\n")
    expect(lines[0]).toBe(GLOSSARY_MARKER)
    const heads = lines.filter((l) => l.startsWith("### "))
    expect(heads).toEqual(["### Harga satuan", "### Nama dagang pemasok", "### Nama pemasok"])
    expect(text).toContain("- Konsep: `product.unit_price`")
    expect(text).toContain(`- Arti: ${DESC_PRICE}`)
    expect(text).toContain("- Tipe: money; satuan: IDR")
    expect(text).toContain("- Sinonim: nama vendor; penyedia")
    expect(text).toContain("  - `vendor.name`: Nama dagang pada daftar harga, bukan nama badan hukum pada kontrak.")
    expect(text).toContain("- Dipakai di: `attr_value`; `src_src001_price_list.unit_price`")
  })

  test("Singkatan section after the terms: abbreviation, expansion, description, decision (delta abbreviation 6)", () => {
    const f = fresh()
    seed(f.db)
    abbreviation(f.db, "ae", "account executive", "Petugas penjualan pemasok yang menangani akun kami.", "C7", "controller")
    const text = currentGlossary(f.db).text
    expect(text.indexOf("## Singkatan")).toBeGreaterThan(text.indexOf("### Nama pemasok"))
    expect(text).toContain("| nm | name | Singkatan nama dari sistem ERP lama. | keputusan 2026-11-24_m U3 (orang) |")
    expect(text).toContain("| ae | account executive | Petugas penjualan pemasok yang menangani akun kami. | keputusan 2026-11-24_m C7 (agen) |")
    expect(text.indexOf("| ae |")).toBeLessThan(text.indexOf("| nm |"))
  })

  test("obsolete concepts are left out; a promoted concept with its entity table is used at ent_<entity>.<attribute>", () => {
    const f = fresh()
    seed(f.db)
    concept(f.db, "vendor.old_code", "Kode lama pemasok", "text", null, "Kode pemasok dari sistem lama yang sudah tidak dipakai.", "obsolete")
    f.db.run(`UPDATE "meta_concept" SET "promoted" = 1 WHERE "id" = 'vendor.name'`)
    f.db.run(
      `INSERT INTO "meta_table" ("name","kind","description","migration_id","mission","mission_row","created_at","updated_at") VALUES (?,?,?,?,?,?,?,?)`,
      ["ent_vendor", "entity", "Pemasok barang dan jasa yang tercatat dalam proyek.", "P0001_vendor", M, "S1", AT, AT],
    )
    const text = currentGlossary(f.db).text
    expect(text.includes("Kode lama pemasok")).toBe(false)
    expect(text).toContain("- Dipakai di: `ent_vendor.name`")
  })
})

describe("G-7 hand-written refusal (DATA_GLOSSARY_HANDWRITTEN)", () => {
  test("a file without the marker is refused and left byte-for-byte as it was", () => {
    const f = fresh()
    seed(f.db)
    writeFileSync(f.file, "# Glosarium kami\n\nDitulis tangan.\n")
    const before = readFileSync(f.file)
    expect(codeOf(() => writeGlossary(f.p, f.db))).toBe("DATA_GLOSSARY_HANDWRITTEN")
    expect(sha256(readFileSync(f.file))).toBe(sha256(before))
  })

  test("the marker not on the first line is refused", () => {
    const f = fresh()
    writeFileSync(f.file, `\n${GLOSSARY_MARKER}\n`)
    expect(codeOf(() => writeGlossary(f.p, f.db))).toBe("DATA_GLOSSARY_HANDWRITTEN")
  })

  test("an empty file is refused", () => {
    const f = fresh()
    writeFileSync(f.file, "")
    expect(codeOf(() => writeGlossary(f.p, f.db))).toBe("DATA_GLOSSARY_HANDWRITTEN")
  })

  test("a link is refused and its target is not written, even when the target carries the marker", () => {
    const f = fresh()
    seed(f.db)
    const target = join(f.p.projectDir, "elsewhere.md")
    writeFileSync(target, `${GLOSSARY_MARKER}\nlama\n`)
    symlinkSync(target, f.file)
    expect(codeOf(() => writeGlossary(f.p, f.db))).toBe("DATA_GLOSSARY_HANDWRITTEN")
    expect(readFileSync(target, "utf8")).toBe(`${GLOSSARY_MARKER}\nlama\n`)
    expect(lstatSync(f.file).isSymbolicLink()).toBe(true)
  })

  test("a folder at the path is refused", () => {
    const f = fresh()
    mkdirSync(f.file)
    expect(codeOf(() => writeGlossary(f.p, f.db))).toBe("DATA_GLOSSARY_HANDWRITTEN")
  })

  test("the refusal names the path and tells the agent not to add the marker", () => {
    const f = fresh()
    writeFileSync(f.file, "x\n")
    let msg = ""
    let details: Record<string, unknown> = {}
    try {
      writeGlossary(f.p, f.db)
    } catch (e) {
      msg = (e as Error).message
      details = (e as { details: Record<string, unknown> }).details
    }
    expect(details).toEqual({ path: GLOSSARY_REL })
    expect(msg).toContain("Do not add the marker line")
  })

  test("a file the tools wrote (marker first) is replaced atomically and no temporary file is left", () => {
    const f = fresh()
    writeFileSync(f.file, `${GLOSSARY_MARKER}\nversi lama\n`)
    seed(f.db)
    const w = writeGlossary(f.p, f.db)
    expect(w.written).toBe(true)
    expect(readFileSync(f.file, "utf8")).toBe(currentGlossary(f.db).text)
    const left = readdirSync(join(f.p.projectDir, "docs", "00_register")).filter((x) => x.endsWith(".tmp"))
    expect(left).toEqual([])
  })
})

describe("G-7 R-G5: values starting = + - @ are escaped in glossary.md and in the block", () => {
  test("escapeCellStart prefixes an apostrophe only for = + - @", () => {
    expect(escapeCellStart("=1+1")).toBe("'=1+1")
    expect(escapeCellStart("+62 21")).toBe("'+62 21")
    expect(escapeCellStart("-5")).toBe("'-5")
    expect(escapeCellStart("@SUM(A1)")).toBe("'@SUM(A1)")
    expect(escapeCellStart("Harga")).toBe("Harga")
    expect(escapeCellStart("a=b")).toBe("a=b")
  })

  test("a crafted term, meaning, synonym and reason never start a line or cell with a formula character", () => {
    const f = fresh()
    concept(f.db, "vendor.name", "=HYPERLINK(\"http://x\")", "text", null, "+cmd|' /C calc'!A0 deskripsi yang cukup panjang")
    concept(f.db, "vendor.code", "Kode pemasok", "text", null, "Kode pemasok internal yang dipakai pada sistem pengadaan.")
    synonym(f.db, "vendor.name", "@SUM(1+1)")
    distinct(f.db, "vendor.code", "vendor.name", "-2+3 alasan yang cukup panjang untuk lolos")
    abbreviation(f.db, "nm", "name", "=1+1 keterangan singkatan", "U3", "user")
    const text = currentGlossary(f.db).text
    expect(text).toContain("### '=HYPERLINK(\"http://x\")")
    expect(text).toContain("- Arti: '+cmd|' /C calc'!A0 deskripsi yang cukup panjang")
    expect(text).toContain("- Sinonim: '@SUM(1+1)")
    expect(text).toContain("  - `vendor.name`: '-2+3 alasan yang cukup panjang untuk lolos")
    expect(text).toContain("| nm | name | '=1+1 keterangan singkatan |")
    const block = glossaryBlockOf(f.db)
    for (const row of block.rows) for (const cell of row.cells) expect(/^[=+\-@]/.test(cell.text)).toBe(false)
    const termCell = block.rows.find((r) => r.cells[2]?.text === "vendor.name")!.cells
    expect(termCell[0]!.text).toBe("'=HYPERLINK(\"http://x\")")
    expect(termCell[1]!.text).toBe("'+cmd|' /C calc'!A0 deskripsi yang cukup panjang")
  })

  test("a newline or a pipe in a value cannot open a line or a column", () => {
    const f = fresh()
    concept(f.db, "vendor.name", "Nama\n## palsu", "text", null, "Baris satu\n- Konsep: `palsu.id`\nbaris tiga yang panjang")
    abbreviation(f.db, "nm", "name", "Kolom | palsu | lagi", "U3", "user")
    const text = currentGlossary(f.db).text
    expect(text).toContain("### Nama ## palsu")
    expect(text).toContain("- Arti: Baris satu - Konsep: `palsu.id` baris tiga yang panjang")
    expect(text.split("\n").filter((l) => l.startsWith("- Konsep:")).length).toBe(1)
    expect(text).toContain("| nm | name | Kolom \\| palsu \\| lagi |")
  })
})

describe("G-7 glossaryBlock (spec 3.8; delta abbreviation 6)", () => {
  test("Studio glossary table: heads ISTILAH, ARTI, RUMAH; one row per term then per abbreviation; the source line carries the file sha256", () => {
    const f = fresh()
    seed(f.db)
    const w = writeGlossary(f.p, f.db)
    const block = glossaryBlockOf(f.db)
    expect(block.type).toBe("glossary")
    expect(block.columns).toEqual([{ role: "text" }, { role: "text" }, { role: "id" }])
    expect(block.rows[0]).toEqual({ kind: "header", cells: [{ text: "ISTILAH" }, { text: "ARTI" }, { text: "RUMAH" }] })
    expect(block.rows.slice(1).map((r) => r.cells[2]!.text)).toEqual(["product.unit_price", "vendor.supplier_name", "vendor.name", "abbr:nm"])
    expect(block.rows[1]!.cells[1]!.text).toBe(`${DESC_PRICE} (satuan: IDR)`)
    expect(block.rows[3]!.cells).toEqual([{ text: "Nama pemasok" }, { text: DESC_NAME }, { text: "vendor.name" }])
    expect(block.rows[4]!.cells).toEqual([{ text: "nm" }, { text: "Singkatan nama dari sistem ERP lama. (singkatan dari name)" }, { text: "abbr:nm" }])
    expect(w.sha256).toBe(sha256(readFileSync(f.file)))
    expect(block.source.text).toBe(`Sumber: kamus makna basis data proyek, ${GLOSSARY_REL}, sha256 ${w.sha256.slice(0, 16)}.`)
    expect(glossaryBlockSha(block)).toBe(w.sha256.slice(0, 16))
    expect(block.caption).toEqual({ text: "Glosarium proyek." })
    expect("x" in block).toBe(false)
  })

  test("glossaryBlockSha reads x (register 6 form), a source line in text or runs, and null otherwise", () => {
    const full = "c".repeat(64)
    expect(glossaryBlockSha({ x: { [GLOSSARY_BLOCK_X_KEY]: { sha256: full } } })).toBe(full)
    expect(glossaryBlockSha({ source: { runs: [{ text: "Sumber: kamus, sha256 " }, { text: "0123456789abcdef." }] } })).toBe("0123456789abcdef")
    expect(glossaryBlockSha({ source: { text: "Sumber: tulisan tangan." } })).toBeNull()
    expect(glossaryBlockSha(null)).toBeNull()
  })

  test("the block passes the Studio studio.chapter/v2 schema unchanged (pasteable into a chapter or appendix slot)", async () => {
    // The vendored validator imports `ajv/dist/2020` without an extension, which only bun resolves; the host runs
    // the block through the same schema in the bun-built bundle. Under the Node harness this case is a no-op.
    if (!isBun) return
    const { validateV2Against } = await import("../../vendor/src/lib/studio/services/ingest/validate.ts")
    const f = fresh()
    seed(f.db)
    const payload = { $schema: "studio.chapter/v2", target: { documentId: "d" }, chapter: { key: "A", title: { text: "Glosarium" }, sections: [{ title: { text: "Istilah" }, blocks: [glossaryBlockOf(f.db)] }] } }
    expect(validateV2Against("studio.chapter/v2", payload)).toEqual([])
    const withX = { ...glossaryBlockOf(f.db), x: { [GLOSSARY_BLOCK_X_KEY]: { sha256: "a".repeat(64) } } }
    const refused = validateV2Against("studio.chapter/v2", { ...payload, chapter: { ...payload.chapter, sections: [{ title: { text: "Istilah" }, blocks: [withX] }] } })
    expect(refused.map((i: { pointer: string }) => i.pointer)).toEqual(["/chapter/sections/0/blocks/0/x"])
  })

  test("the block is byte-identical when built twice", () => {
    const f = fresh()
    seed(f.db)
    expect(JSON.stringify(glossaryBlockOf(f.db))).toBe(JSON.stringify(glossaryBlockOf(f.db)))
  })
})
