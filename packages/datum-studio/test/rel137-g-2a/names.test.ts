// Swarm 1.3.7 group G row G-2a: the names module (register revision 2 section 4; spec G 4.2, 3.2, 3.3; delta
// abbreviation 3 and 5).
// R-G1 (SQL injection through names): every crafted name is refused DATA_NAME_INVALID before it can reach SQL, every
// crafted source header slugs to a safe snake_case ASCII identifier, and quoteIdentifier refuses anything that is not
// a tool-built identifier. These negatives were run red first against a guard-less stub (row note g_2a.md).
import { describe, expect, test } from "bun:test"
import { DataToolError } from "../../src/data-store/codes.ts"
import {
  ABBREVIATION_EXPANSIONS,
  ABBREVIATION_PATTERN,
  EXPANSION_MAX_LENGTH,
  EXPANSION_PATTERN,
  NAME_MAX_LENGTH,
  NAME_PATTERN,
  RAW_COLUMN_SLUG_MAX_LENGTH,
  RAW_TABLE_SYSTEM_COLUMNS,
  RELEASE_ABBREVIATION_EXPANSIONS,
  RELEASE_ABBREVIATIONS,
  SQLITE_KEYWORDS,
  SQLITE_RESERVED_COLUMN_NAMES,
  UNIT_ALIASES,
  UNIT_NAME_TOKENS,
  checkAbbreviationName,
  checkExpansion,
  checkName,
  checkNameForType,
  classifyToken,
  isSqliteKeyword,
  normaliseUnit,
  parseConceptId,
  quoteIdentifier,
  slugHeader,
  slugHeaders,
} from "../../src/data-store/names.ts"

function refusal(fn: () => unknown): DataToolError {
  try {
    fn()
  } catch (e) {
    if (e instanceof DataToolError) return e
    throw e
  }
  throw new Error("expected a DataToolError, the call returned")
}

const NONE: ReadonlySet<string> = new Set()

describe("R-G1 names injection: crafted names are refused DATA_NAME_INVALID", () => {
  const crafted = [
    `vendor"; DROP TABLE ent_vendor; --`,
    `vendor"`,
    "vendor;",
    "vendor--",
    "vendor name",
    "vendor\n",
    "vendor\u0000",
    "вendor", // Cyrillic ve lookalike
    "véndor", // accented e
    "Vendor",
    "VENDOR",
    "1vendor",
    "_vendor",
    "vendor_",
    "vendor__name",
    "vendor.name",
    "vendor-name",
    "vendor`",
    "vendor'",
    "vendor[0]",
    "",
    "a".repeat(NAME_MAX_LENGTH + 1),
  ]
  for (const name of crafted) {
    test(`refused: ${JSON.stringify(name)}`, () => {
      const e = refusal(() => checkName(name, NONE))
      expect(e.code).toBe("DATA_NAME_INVALID")
      expect(e.details.name).toBe(name)
      expect(["pattern", "length"]).toContain(e.details.reason as string)
    })
  }

  test("a non-string name is refused, not thrown as a TypeError", () => {
    const e = refusal(() => checkName(42 as unknown as string, NONE))
    expect(e.code).toBe("DATA_NAME_INVALID")
  })

  for (const kw of ["select", "table", "order", "group", "index", "where", "drop", "values", "no", "rowid", "oid"]) {
    test(`SQLite keyword or reserved column refused: ${kw}`, () => {
      const e = refusal(() => checkName(kw, NONE))
      expect(e.code).toBe("DATA_NAME_INVALID")
      expect(e.details.reason).toBe("keyword")
    })
  }

  test("a keyword inside a longer name is fine (names are always double-quoted)", () => {
    expect(() => checkName("order_date", NONE)).not.toThrow()
    expect(() => checkName("group_size", NONE)).not.toThrow()
  })

  test("the refusal message names a fix and never echoes control characters", () => {
    const e = refusal(() => checkName("vendor\u0000\n", NONE))
    expect(e.message).not.toMatch(/[\u0000-\u001f]/)
    expect(e.message).toMatch(/lower-case/i)
  })
})

describe("R-G1 header slugger: crafted source headers become safe identifiers", () => {
  const SAFE = /^[a-z][a-z0-9]*(_[a-z0-9]+)*$/
  const headers = [
    `name"; DROP TABLE x; --`,
    "Robert'); DROP TABLE students;--",
    "`id`",
    "[price]",
    "\u0000\u0001",
    "../../etc/passwd",
    "SELECT * FROM meta_source",
    "‮evil",
    "😀",
    "",
    "   ",
    "x".repeat(500),
  ]
  for (const h of headers) {
    test(`slug is safe: ${JSON.stringify(h.slice(0, 40))}`, () => {
      const s = slugHeader(h)
      expect(s).toMatch(SAFE)
      expect(s.length).toBeLessThanOrEqual(RAW_COLUMN_SLUG_MAX_LENGTH)
      expect(() => quoteIdentifier(s)).not.toThrow()
    })
  }

  test("quoteIdentifier refuses anything not tool-built", () => {
    for (const bad of [`a"b`, "a b", "A", "", "a;", "1a", "a\n", "в", "a".repeat(129)]) {
      const e = refusal(() => quoteIdentifier(bad))
      expect(e.code).toBe("DATA_NAME_INVALID")
    }
    expect(quoteIdentifier("src_src013_vendor_list")).toBe(`"src_src013_vendor_list"`)
    expect(quoteIdentifier("ent_vendor")).toBe(`"ent_vendor"`)
  })
})

describe("name rule (spec 4.2)", () => {
  test("pattern and cap are the register's", () => {
    expect(NAME_PATTERN.source).toBe("^[a-z][a-z0-9]*(_[a-z0-9]+)*$")
    expect(NAME_MAX_LENGTH).toBe(30)
  })

  for (const ok of ["vendor", "unit_price", "product", "is_certified", "published_on", "vendor_id", "invoice_no", "a".repeat(30), "price2", "iso_code", "npwp"]) {
    test(`accepted: ${ok}`, () => {
      expect(() => checkName(ok, NONE)).not.toThrow()
    })
  }

  test("a unit in the name is refused (spec 3.3: the unit is never part of the name)", () => {
    for (const n of ["price_idr", "price_rp", "rupiah_price", "weight_kg", "length_mm", "price_usd", "power_kwh"]) {
      const e = refusal(() => checkName(n, NONE))
      expect(e.code).toBe("DATA_NAME_INVALID")
      expect(e.details.reason).toBe("unit")
    }
  })
})

describe("abbreviations (spec 4.2 line 245; delta abbreviation 5)", () => {
  test("the release list is the register's 15, in order, then the 21 owner-domain terms of C95", () => {
    expect([...RELEASE_ABBREVIATIONS]).toEqual([
      "id", "ref", "url", "qty", "pct", "avg", "min", "max", "no", "sku", "iso", "api", "gps", "nib", "npwp",
      "pids", "vms", "cctv", "nvr", "dvr", "lpr", "anpr", "acs", "ptz", "poe", "ups",
      "boq", "rab", "hps", "ppn", "pph", "spk", "po", "rfq", "rfp", "sla",
    ])
    expect(new Set(RELEASE_ABBREVIATIONS).size).toBe(36)
    expect(Object.keys(RELEASE_ABBREVIATION_EXPANSIONS).sort()).toEqual([...RELEASE_ABBREVIATIONS].sort())
    expect(RELEASE_ABBREVIATION_EXPANSIONS.qty).toBe("quantity")
    expect(RELEASE_ABBREVIATION_EXPANSIONS.cctv).toBe("closed circuit television")
    for (const a of RELEASE_ABBREVIATIONS) {
      expect(a).toMatch(ABBREVIATION_PATTERN)
      expect(Object.hasOwn(ABBREVIATION_EXPANSIONS, a)).toBe(false)
      expect(UNIT_NAME_TOKENS.has(a)).toBe(false)
    }
  })

  test("DATA_NAME_ABBREVIATION on an unlisted abbreviation from the compiled list, with the spelled-out word", () => {
    const e = refusal(() => checkName("total_amt", NONE))
    expect(e.code).toBe("DATA_NAME_ABBREVIATION")
    expect(e.details.token).toBe("amt")
    expect(e.details.suggestion).toBe("amount")
    expect(e.message).toContain("amount")
    expect(e.message).toContain("decision")
  })

  for (const [token, suggestion] of [
    ["desc", "description"],
    ["num", "number"],
    ["nbr", "number"],
    ["addr", "address"],
    ["cnt", "count"],
    ["dt", "date"],
    ["prc", "price"],
  ] as const) {
    test(`delta example refused: ${token} -> ${suggestion}`, () => {
      const e = refusal(() => checkName(`vendor_${token}`, NONE))
      expect(e.code).toBe("DATA_NAME_ABBREVIATION")
      expect(e.details.suggestion).toBe(suggestion)
    })
  }

  test("C95: owner domain abbreviations are release-listed, accepted without a project decision", () => {
    for (const t of ["pids", "vms", "cctv", "boq", "rab", "ups", "nvr", "lpr", "anpr", "acs", "ptz", "poe", "dvr", "hps", "ppn", "pph", "spk", "po", "rfq", "rfp", "sla"]) {
      expect(() => checkName(`${t}_zone`, NONE)).not.toThrow()
      expect(classifyToken(t, NONE)).toBe("release")
    }
    expect(() => checkName("cctv_camera", NONE)).not.toThrow()
    expect(() => checkName("boq_item", NONE)).not.toThrow()
    // the recognition list still refuses everything else
    expect(refusal(() => checkName("cctv_amt", NONE)).details.token).toBe("amt")
  })

  test("a 2-5 letter token with no vowel is refused without a suggestion; with a project entry it is accepted", () => {
    const e = refusal(() => checkName("supplier_xq", NONE))
    expect(e.code).toBe("DATA_NAME_ABBREVIATION")
    expect(e.details.token).toBe("xq")
    expect(e.details.suggestion).toBeUndefined()
    expect(() => checkName("supplier_xq", new Set(["xq"]))).not.toThrow()
    expect(() => checkName("supplier_nm", new Set(["nm"]))).not.toThrow() // project list wins over the compiled list
    expect(() => checkName("rhythm_bcd", NONE)).toThrow() // bcd: 3 letters, no vowel
    expect(() => checkName("rhythm_xyz", NONE)).not.toThrow() // y counts as a vowel
    expect(() => checkName("rhythm", NONE)).not.toThrow() // y counts as a vowel
    expect(() => checkName("strngths", NONE)).not.toThrow() // 8 letters: past the heuristic
  })

  test("release-listed tokens win over the heuristic (gps, npwp have no vowel)", () => {
    expect(classifyToken("gps", NONE)).toBe("release")
    expect(classifyToken("npwp", NONE)).toBe("release")
    expect(classifyToken("nm", new Set(["nm"]))).toBe("project")
    expect(classifyToken("amt", NONE)).toBe("expansion")
    expect(classifyToken("nm", NONE)).toBe("expansion")
    expect(classifyToken("xq", NONE)).toBe("no-vowel")
    expect(classifyToken("bcdfgh", NONE)).toBe("word") // 6 letters: past the heuristic
    expect(classifyToken("price", NONE)).toBe("word")
    expect(classifyToken("2024", NONE)).toBe("word")
  })

  test("the compiled list is well formed", () => {
    for (const [a, exp] of Object.entries(ABBREVIATION_EXPANSIONS)) {
      expect(a).toMatch(ABBREVIATION_PATTERN)
      expect(exp).toMatch(EXPANSION_PATTERN)
      expect(exp.length).toBeLessThanOrEqual(EXPANSION_MAX_LENGTH)
      expect(RELEASE_ABBREVIATIONS as readonly string[]).not.toContain(a)
      expect(UNIT_NAME_TOKENS.has(a)).toBe(false)
      expect(() => checkExpansion(exp, NONE)).not.toThrow()
    }
    for (const u of UNIT_NAME_TOKENS) expect(RELEASE_ABBREVIATIONS as readonly string[]).not.toContain(u)
  })

  test("prototype keys are words, not compiled-list hits", () => {
    expect(classifyToken("constructor", NONE)).toBe("word")
    expect(() => checkName("constructor", NONE)).not.toThrow()
    expect(normaliseUnit("constructor")).toBe("constructor")
  })

  test("abbreviation input pattern (delta 3)", () => {
    expect(ABBREVIATION_PATTERN.source).toBe("^[a-z][a-z0-9]{1,9}$")
    expect(() => checkAbbreviationName("nm")).not.toThrow()
    expect(() => checkAbbreviationName("cctv")).not.toThrow()
    for (const bad of ["n", "a_b", "Nm", "1nm", "abcdefghijk", `nm"`, "nm;"]) {
      expect(refusal(() => checkAbbreviationName(bad)).code).toBe("DATA_NAME_INVALID")
    }
    const kw = refusal(() => checkAbbreviationName("set"))
    expect(kw.details.reason).toBe("keyword")
  })

  test("expansion input pattern; no word of it is itself an abbreviation (delta 3)", () => {
    expect(EXPANSION_PATTERN.source).toBe("^[a-z]+( [a-z]+){0,5}$")
    expect(EXPANSION_MAX_LENGTH).toBe(60)
    expect(() => checkExpansion("network video recorder", NONE)).not.toThrow()
    for (const bad of ["Name", "a  b", "one two three four five six seven", "x".repeat(61), "name;", "name\n"]) {
      expect(refusal(() => checkExpansion(bad, NONE)).code).toBe("DATA_NAME_INVALID")
    }
    const e = refusal(() => checkExpansion("total amt", NONE))
    expect(e.details.reason).toBe("abbreviation")
    expect(e.details.token).toBe("amt")
  })
})

describe("SQLite keyword list", () => {
  test("147 keywords of sqlite.org/lang_keywords, lower case, unique", () => {
    expect(SQLITE_KEYWORDS.size).toBe(147)
    for (const k of SQLITE_KEYWORDS) expect(k).toMatch(/^[a-z_]+$/)
    for (const k of ["abort", "autoincrement", "current_timestamp", "materialized", "returning", "without", "window"]) expect(isSqliteKeyword(k)).toBe(true)
    expect(isSqliteKeyword("SELECT")).toBe(true)
    expect(isSqliteKeyword("vendor")).toBe(false)
  })

  test("reserved column names", () => {
    expect([...SQLITE_RESERVED_COLUMN_NAMES].sort()).toEqual(["_rowid_", "oid", "rowid"])
  })
})

describe("concept id and typed-name conventions (spec 4.2)", () => {
  test("parseConceptId", () => {
    expect(parseConceptId("product.unit_price", NONE)).toEqual({ entity: "product", attribute: "unit_price" })
    for (const bad of ["product", "product.", ".price", "a.b.c", `product.price"`, "Product.price"]) {
      expect(refusal(() => parseConceptId(bad, NONE)).code).toBe("DATA_NAME_INVALID")
    }
    expect(refusal(() => parseConceptId("product.total_amt", NONE)).code).toBe("DATA_NAME_ABBREVIATION")
  })

  test("boolean is_/has_, datetime _at, date _on, ref:<entity> <entity>_id", () => {
    expect(() => checkNameForType("is_certified", "boolean")).not.toThrow()
    expect(() => checkNameForType("has_warranty", "boolean")).not.toThrow()
    expect(() => checkNameForType("published_at", "datetime")).not.toThrow()
    expect(() => checkNameForType("published_on", "date")).not.toThrow()
    expect(() => checkNameForType("vendor_id", "ref:vendor")).not.toThrow()
    expect(() => checkNameForType("supplier_vendor_id", "ref:vendor")).not.toThrow()
    expect(() => checkNameForType("unit_price", "money")).not.toThrow()
    for (const [n, t] of [["certified", "boolean"], ["published", "datetime"], ["published_at", "date"], ["vendor", "ref:vendor"], ["vendorx_id", "ref:vendor"]] as const) {
      const e = refusal(() => checkNameForType(n, t))
      expect(e.code).toBe("DATA_NAME_INVALID")
      expect(e.details.reason).toBe("convention")
    }
  })
})

describe("unit aliases (spec 3.3)", () => {
  test("C95: %, percent, persen and pct are unit aliases of percent; pct stays an allowed abbreviation in names", () => {
    for (const u of ["%", "percent", "Percent", "persen", "PERSEN", "pct", " Pct "]) expect(normaliseUnit(u)).toBe("percent")
    expect(classifyToken("pct", NONE)).toBe("release")
    expect(() => checkName("discount_pct", NONE)).not.toThrow()
    expect(() => checkName("discount_percent", NONE)).not.toThrow()
    for (const u of ["percent", "persen", "pct"]) expect(UNIT_NAME_TOKENS.has(u)).toBe(false)
  })

  test("Rp and rupiah -> IDR, % -> percent; anything else passes trimmed", () => {
    expect(UNIT_ALIASES).toEqual({ rp: "IDR", rupiah: "IDR", "%": "percent", percent: "percent", persen: "percent", pct: "percent" })
    expect(normaliseUnit("Rp")).toBe("IDR")
    expect(normaliseUnit(" rupiah ")).toBe("IDR")
    expect(normaliseUnit("RUPIAH")).toBe("IDR")
    expect(normaliseUnit("%")).toBe("percent")
    expect(normaliseUnit("IDR")).toBe("IDR")
    expect(normaliseUnit("kg")).toBe("kg")
  })

  test("unit tokens cover the alias targets", () => {
    for (const u of ["idr", "rp", "rupiah"]) expect(UNIT_NAME_TOKENS.has(u)).toBe(true)
  })
})

describe("header slugger (spec 3.2): deterministic snake_case ASCII, max 40, collisions _2", () => {
  test("examples", () => {
    expect(slugHeader("Unit Price (Rp)")).toBe("unit_price_rp")
    expect(slugHeader("Nama Perusahaan")).toBe("nama_perusahaan")
    expect(slugHeader("Café Owner")).toBe("cafe_owner")
    expect(slugHeader("  ---  ")).toBe("column")
    expect(slugHeader("2024 Total")).toBe("col_2024_total")
    expect(slugHeader("camelCaseHeader")).toBe("camel_case_header")
    expect(slugHeader("x".repeat(100)).length).toBe(40)
    expect(slugHeader("Unit Price (Rp)")).toBe(slugHeader("Unit Price (Rp)"))
  })

  test("collisions get _2, _3 in header order; system and reserved columns count as taken", () => {
    expect(slugHeaders(["Price", "price", "PRICE", "Name"])).toEqual(["price", "price_2", "price_3", "name"])
    expect(RAW_TABLE_SYSTEM_COLUMNS).toEqual(["source_row", "import_id", "status"])
    expect(slugHeaders(["Status", "Source Row", "rowid", "OID"])).toEqual(["status_2", "source_row_2", "rowid_2", "oid_2"])
    expect(slugHeaders(["a", "a_2", "a"])).toEqual(["a", "a_2", "a_3"])
    expect(slugHeaders(["", ""])).toEqual(["column", "column_2"])
  })

  test("a suffixed long slug stays within 40 and unique", () => {
    const long = "y".repeat(60)
    const out = slugHeaders([long, long, long])
    expect(new Set(out).size).toBe(3)
    for (const s of out) expect(s.length).toBeLessThanOrEqual(40)
    expect(out[1]!.endsWith("_2")).toBe(true)
  })
})
