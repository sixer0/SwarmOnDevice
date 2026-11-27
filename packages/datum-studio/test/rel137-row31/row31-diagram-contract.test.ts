// Swarm 1.3.7 row 31 (spec F sections 4, 6.1, 10, 11; reconciliation register 1.6, BC-16; OQ-6, OQ-7 defaults, U7).
// The diagram spec contract, shape only:
// (a) `legend[]` items: plain string (1.3.6) or `{ symbol, label }` (corpus form); malformed objects refused.
// (b) DiagramSpecV2 `title` (optional, last with `sheet`); v1 `title` stays required.
// (c) `tiers[].note` (<= 32), `sheet { size, titleBlock?, register? }` (judul <= 25, register <= 6 x 20).
// (d) nodes: 25 accepted, 26 refused (FIGURE_BOUNDS.diagramNodes 24 -> 25).
// (e) refusal hint: `title` is no longer an alias of the caption; `name` still is.
// (f) back-compat: every diagram spec found in the package's JSON fixtures that the 1.3.6 contract accepts is still
//     accepted. The 1.3.6 contract is rebuilt in this test by reverting the row 31 edits on a deep clone of the schemas.
// Engine semantics (sheet frame, tier note layout, key samples, title line) belong to rows 69-99 and are not tested here.
import { describe, expect, test } from "bun:test"
import { useStudioEnv } from "../ported/_env"
useStudioEnv()
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs"
import path from "node:path"
import Ajv2020 from "ajv/dist/2020"
import { BLOCK_AT, probeDoc, setAt } from "../ported/structure/_kit"

const V = path.resolve(import.meta.dir, "..", "..", "vendor", "src", "lib", "studio")
const { validateV2Against, validateAgainst } = await import(path.join(V, "services", "ingest", "validate.ts"))
const diagram = await import(path.join(V, "contract", "schema", "diagram.schema.ts"))
const common = await import(path.join(V, "contract", "schema", "v2", "common.schema.ts"))
const bounds = await import(path.join(V, "contract", "schema", "figure-bounds.ts"))
const hints = await import(path.join(V, "contract", "schema", "v2", "refusal-hints.ts"))
const types = await import(path.join(V, "contract", "types", "diagram.ts"))
const contract = await import(path.join(V, "contract", "index.ts"))

type Rec = Record<string, any>
type Issue = { pointer: string; keyword?: string; message: string }
const DIAGRAM = BLOCK_AT(9)
const B = bounds.FIGURE_BOUNDS as Rec

const nodesOf = (n: number): Rec[] => Array.from({ length: n }, (_, i) => ({ id: `n${i}`, label: `Simpul ${i}`, class: { tier: i % 5 } }))
const v1 = (extra: Rec = {}): Rec => ({
  $schema: "studio.diagram/v1",
  family: "layered",
  id: "Gambar 2.1",
  title: "Arsitektur.",
  classification: "INTERNAL",
  width_mm: 128,
  sources: ["Dokumen desain"],
  nodes: nodesOf(1),
  ...extra,
})
const v1Issues = (spec: Rec) => validateAgainst("studio.diagram/v1", spec) as Issue[]
const v2Spec = (extra: Rec = {}): Rec => ({ family: "layered", nodes: nodesOf(1), ...extra })
function v2Issues(spec: Rec): Issue[] {
  const doc = probeDoc()
  setAt(doc, `${DIAGRAM}/spec`, spec)
  return validateV2Against("studio.doc/v2", doc) as Issue[]
}
/** Both contracts: v1 spec and DiagramSpecV2 inside a studio.doc/v2 document. */
const both = (extra: Rec) => ({ v1: v1Issues(v1(extra)), v2: v2Issues(v2Spec(extra)) })
const ok = (extra: Rec) => expect(both(extra)).toEqual({ v1: [], v2: [] })
function refused(extra: Rec) {
  const r = both(extra)
  expect(r.v1.length).toBeGreaterThan(0)
  expect(r.v2.length).toBeGreaterThan(0)
}

const SHEET: Rec = {
  size: "A3",
  titleBlock: {
    judul: "Riser Sistem Keamanan",
    nomor: "GSP-DWG-012",
    revisi: "B",
    tanggal: "2026-11-23",
    skala: "tanpa skala",
    pembuat: "Div. Engineering",
    pemeriksa: "ENG-01",
    klasifikasi: "TERBATAS",
  },
  register: { columns: ["Kode", "Perangkat", "Jumlah"], rows: [["K-01", "Kamera", "12"], ["S-01", "Sakelar", "2"]], source: "Register perangkat Rev B" },
}

describe("row 31 baseline", () => {
  test("the specs used here are valid without the new fields", () => ok({}))
})

describe("row 31 (a) legend: string or { symbol, label }", () => {
  test("plain strings (1.3.6 form) accepted", () => ok({ legend: ["garis penuh = data", "garis putus = kendali"] }))
  test("{ symbol, label } accepted", () => ok({ legend: [{ symbol: "data", label: "video dan data IP" }, { symbol: "control", label: "kendali" }] }))
  test("both forms in one legend accepted", () => ok({ legend: ["catatan bebas", { symbol: "sync", label: "sinkron waktu" }] }))
  test("object without label refused", () => refused({ legend: [{ symbol: "data" }] }))
  test("object without symbol refused", () => refused({ legend: [{ label: "data" }] }))
  test("object with an extra field refused", () => refused({ legend: [{ symbol: "data", label: "data", colour: "red" }] }))
  test("empty symbol or label refused", () => {
    refused({ legend: [{ symbol: "", label: "data" }] })
    refused({ legend: [{ symbol: "data", label: "" }] })
  })
  test("number, null and array items refused", () => {
    refused({ legend: [3] })
    refused({ legend: [null] })
    refused({ legend: [["data", "label"]] })
  })
  test("bounds: symbol <= diagramLegendSymbol (64), entries <= 24", () => {
    ok({ legend: [{ symbol: "s".repeat(B.diagramLegendSymbol), label: "x" }] })
    refused({ legend: [{ symbol: "s".repeat(B.diagramLegendSymbol + 1), label: "x" }] })
    expect(B.diagramLegend).toBe(24)
    refused({ legend: Array.from({ length: 25 }, () => "x") })
  })
  test("DiagramSpecV2 inherits the v1 legend definition", () => {
    expect((common.commonV2Schema as Rec).$defs.DiagramSpecV2.properties.legend).toBe((diagram.diagramSchema as Rec).properties.legend)
  })
  test("diagramLegendText / diagramLegendTexts give the printed text", () => {
    expect(types.diagramLegendTexts(["a", { symbol: "data", label: "b" }])).toEqual(["a", "b"])
    expect(types.diagramLegendTexts(undefined)).toEqual([])
    expect(types.diagramLegendText({ symbol: "x" })).toBe("")
    expect(types.diagramLegendText(7)).toBe("")
  })
})

describe("row 31 (b) title", () => {
  test("DiagramSpecV2 accepts an optional title", () => {
    expect(v2Issues(v2Spec({ title: "Riser memisahkan lapangan dari ruang kendali." }))).toEqual([])
    expect(v2Issues(v2Spec())).toEqual([])
  })
  test("v2 title: empty refused, over 300 characters refused", () => {
    expect(v2Issues(v2Spec({ title: "" })).length).toBeGreaterThan(0)
    expect(v2Issues(v2Spec({ title: "t".repeat(B.diagramText.title) }))).toEqual([])
    expect(v2Issues(v2Spec({ title: "t".repeat(B.diagramText.title + 1) })).length).toBeGreaterThan(0)
  })
  test("v1 title stays required", () => {
    const s = v1()
    delete s.title
    expect(v1Issues(s).some((i) => i.keyword === "required")).toBe(true)
  })
  test("tiers, title, sheet keep their order; the 1.3.8 F11 fields follow sheet", () => {
    const keys = Object.keys((common.commonV2Schema as Rec).$defs.DiagramSpecV2.properties)
    // 1.3.8 row 54b (F11-A N-F4, F11-B C6): the F11 fields come after `sheet`
    const i = keys.indexOf("sheet")
    expect(keys.indexOf("title")).toBe(i - 1)
    expect(keys.indexOf("tiers")).toBe(i - 2)
    expect(keys.slice(i + 1)).toEqual(["interlocks", "number_messages", "fragments", "units", "rack_face", "cells", "time_axis", "status_at", "scale_denominator", "extent_m", "view", "north_deg", "north_ref", "crs", "grid_m"])
  })
})

describe("row 31 (c) tiers note and sheet", () => {
  test("tiers[].note accepted up to 32 characters", () => {
    ok({ tiers: [{ tier: 0, label: "1 · LAPANGAN", note: "perangkat ujung" }] })
    ok({ tiers: [{ tier: 0, label: "LAPANGAN", note: "n".repeat(32) }] })
  })
  test("tiers[].note over 32 characters or empty refused", () => {
    refused({ tiers: [{ tier: 0, label: "LAPANGAN", note: "n".repeat(33) }] })
    refused({ tiers: [{ tier: 0, label: "LAPANGAN", note: "" }] })
  })
  test("sheet accepted: size only, and with every titleBlock field and a register", () => {
    ok({ sheet: { size: "A1" } })
    ok({ sheet: SHEET })
  })
  test("sheet refused: no size, size A4, judul over 25, unknown field", () => {
    refused({ sheet: { titleBlock: { judul: "x" } } })
    refused({ sheet: { size: "A4" } })
    refused({ sheet: { size: "A3", titleBlock: { judul: "j".repeat(26) } } })
    ok({ sheet: { size: "A3", titleBlock: { judul: "j".repeat(25) } } })
    refused({ sheet: { size: "A3", frame: true } })
    refused({ sheet: { size: "A3", titleBlock: { judul: "x", logo: "y" } } })
  })
  test("sheet.register: required parts, at most 6 columns and 20 rows", () => {
    const reg = (r: Rec) => ({ sheet: { size: "A3", register: r } })
    refused(reg({ columns: ["a"], rows: [["1"]] }))
    refused(reg({ columns: [], rows: [["1"]], source: "R" }))
    refused(reg({ columns: Array.from({ length: 7 }, (_, i) => `c${i}`), rows: [["1"]], source: "R" }))
    ok(reg({ columns: ["a"], rows: Array.from({ length: 20 }, () => ["1"]), source: "R" }))
    refused(reg({ columns: ["a"], rows: Array.from({ length: 21 }, () => ["1"]), source: "R" }))
    refused(reg({ columns: ["a"], rows: [Array.from({ length: 7 }, () => "1")], source: "R" }))
  })
})

describe("row 31 (d) node bound 25 (BC-16)", () => {
  test("FIGURE_BOUNDS.diagramNodes is 25", () => expect(B.diagramNodes).toBe(25))
  test("25 nodes accepted, 26 refused (v1 and v2)", () => {
    ok({ nodes: nodesOf(25) })
    const r = both({ nodes: nodesOf(26) })
    expect(r.v1.some((i) => i.keyword === "maxItems" && /nodes/.test(i.pointer))).toBe(true)
    expect(r.v2.length).toBeGreaterThan(0)
  })
})

describe("row 31 (e) refusal hint", () => {
  test("title is not an alias any more; name still points at the caption", () => {
    expect((hints.DIAGRAM_ALIASES as Rec).spec.title).toBeUndefined()
    expect((hints.DIAGRAM_ALIASES as Rec).spec.name).toBe("caption")
  })
  test("a v2 spec with `name` is refused with the caption-and-title hint", () => {
    const issues = v2Issues(v2Spec({ name: "Riser" }))
    const text = issues.map((i) => i.message).join(" | ")
    expect(text).toContain('"name" is not a diagram field')
    expect(text).toContain('"title"')
  })
})

// ── (f) back-compat over the fixtures ──────────────────────────────────────────────────────────────────────────

/** The 1.3.6 contract: deep clones of the loaded schemas with the row 31 edits reverted. */
function oldContract(): { v1: (s: unknown) => boolean; v2: (s: unknown) => boolean } {
  const revert = (props: Rec) => {
    props.legend = { type: "array", maxItems: 24, items: { type: "string", maxLength: B.diagramText.item } }
    props.nodes.maxItems = 24
    props.tiers.maxItems = 24
    delete props.tiers.items.properties.note
    delete props.sheet
    delete props.title
  }
  const ajv = new Ajv2020({ ...contract.STUDIO_AJV_OPTIONS })
  for (const s of contract.STUDIO_SCHEMA_LOAD_ORDER as Rec[]) {
    const c = structuredClone(s)
    if (c.$id === diagram.DIAGRAM_SCHEMA_ID) {
      const title = c.properties.title
      revert(c.properties)
      c.properties.title = title
    }
    if (c.$id === common.COMMON_V2_SCHEMA_ID) revert(c.$defs.DiagramSpecV2.properties)
    ajv.addSchema(c)
  }
  const v1v = ajv.getSchema(diagram.DIAGRAM_SCHEMA_ID)!
  const v2v = ajv.compile({ $ref: `${common.COMMON_V2_SCHEMA_ID}#/$defs/DiagramSpecV2` })
  return { v1: (s) => v1v(s) as boolean, v2: (s) => v2v(s) as boolean }
}
function newContract(): { v1: (s: unknown) => boolean; v2: (s: unknown) => boolean } {
  const ajv = new Ajv2020({ ...contract.STUDIO_AJV_OPTIONS })
  for (const s of contract.STUDIO_SCHEMA_LOAD_ORDER as Rec[]) ajv.addSchema(s)
  const v1v = ajv.getSchema(diagram.DIAGRAM_SCHEMA_ID)!
  const v2v = ajv.compile({ $ref: `${common.COMMON_V2_SCHEMA_ID}#/$defs/DiagramSpecV2` })
  return { v1: (s) => v1v(s) as boolean, v2: (s) => v2v(s) as boolean }
}

function jsonFiles(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === "node_modules") continue
    const p = path.join(dir, name)
    const st = statSync(p)
    if (st.isDirectory()) jsonFiles(p, out)
    else if (name.endsWith(".json") && st.size < 8 * 1024 * 1024) out.push(p)
  }
  return out
}
/** Every v1 diagram spec (`$schema: studio.diagram/v1`) and every v2 diagram block spec in a JSON tree. */
function collect(v: unknown, v1s: Rec[], v2s: Rec[]): void {
  if (Array.isArray(v)) return v.forEach((x) => collect(x, v1s, v2s))
  if (v === null || typeof v !== "object") return
  const o = v as Rec
  if (o.$schema === "studio.diagram/v1") v1s.push(o)
  else if (o.type === "diagram" && o.spec !== null && typeof o.spec === "object" && !Array.isArray(o.spec) && o.spec.$schema === undefined) v2s.push(o.spec)
  for (const x of Object.values(o)) collect(x, v1s, v2s)
}

describe("row 31 (f) back-compat: 1.3.6 fixture specs", () => {
  const TEST_ROOT = path.resolve(import.meta.dir, "..")
  const v1s: Rec[] = []
  const v2s: Rec[] = []
  for (const f of jsonFiles(TEST_ROOT)) {
    let data: unknown
    try {
      data = JSON.parse(readFileSync(f, "utf8"))
    } catch {
      continue
    }
    collect(data, v1s, v2s)
  }
  const oldC = oldContract()
  const newC = newContract()

  test("fixtures were found (v1 and v2 diagram specs)", () => {
    expect(v1s.length).toBeGreaterThan(40)
    expect(v2s.length).toBeGreaterThan(20)
  })
  test("the reverted contract really is the 1.3.6 one (new fields refused there)", () => {
    expect(oldC.v1(v1({ legend: [{ symbol: "data", label: "x" }] }))).toBe(false)
    expect(oldC.v2(v2Spec({ title: "T." }))).toBe(false)
    expect(oldC.v1(v1({ nodes: nodesOf(25) }))).toBe(false)
    expect(newC.v1(v1({ legend: [{ symbol: "data", label: "x" }] }))).toBe(true)
  })
  test("every v1 fixture spec valid under 1.3.6 stays valid", () => {
    const valid = v1s.filter((s) => oldC.v1(s))
    expect(valid.length).toBeGreaterThan(0)
    const lost = valid.filter((s) => !newC.v1(s)).map((s) => s.id)
    expect(lost).toEqual([])
    // and nothing that 1.3.6 refused is a different verdict except by the new fields (none in 1.3.6 fixtures)
    expect(v1s.filter((s) => !oldC.v1(s) && newC.v1(s)).map((s) => s.id)).toEqual([])
  })
  test("every v2 fixture spec valid under 1.3.6 stays valid", () => {
    const valid = v2s.filter((s) => oldC.v2(s))
    expect(valid.length).toBeGreaterThan(0)
    expect(valid.filter((s) => !newC.v2(s)).length).toBe(0)
  })
})

// ── corpus legend objects (02b section 2: 139 entries in 53 specs) ──────────────────────────────────────────────
const CORPUS = path.resolve(import.meta.dir, "..", "..", "..", "..", "..", "..", "Reference Skill", "Panduan Diagram", "Korpus AI Panduan Diagram", "Gambar")
describe.skipIf(!existsSync(CORPUS))("row 31 corpus legends (read-only, skipped when the corpus is absent)", () => {
  test("every corpus legend entry validates in a v1 and a v2 spec", () => {
    let entries = 0
    const bad: string[] = []
    for (const name of readdirSync(CORPUS).filter((n) => n.startsWith("Gambar ") && n.endsWith(".json"))) {
      const spec = JSON.parse(readFileSync(path.join(CORPUS, name), "utf8")) as Rec
      if (spec.family === undefined || !Array.isArray(spec.legend)) continue
      entries += spec.legend.length
      const r = both({ legend: spec.legend })
      if (r.v1.length + r.v2.length > 0) bad.push(name)
    }
    expect(bad).toEqual([])
    expect(entries).toBe(139)
  })
})
